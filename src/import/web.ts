/**
 * "Importovat z webu FJFI": picks an official timetable from the copy of
 * rozvrh.fjfi.cvut.cz that scripts/preprocess-fjfi.mjs puts next to the app
 * (public/fjfi/). The site itself sends no CORS headers, so the app cannot
 * fetch from it directly.
 */
import { h } from '../dom';
import { field, openModal } from '../modal';
import { createSchedule, normalizeLesson, type Schedule } from '../model';
import {
  ManifestError, loadManifest, manifestUrl, timetableShortLabel,
  type FjfiKruh, type FjfiManifest, type FjfiProgram, type FjfiYear,
} from './manifest';
import { isObject, parseOfficialTimetable } from './official-data';
import '../web-import.css';

export interface FjfiProgramGroup {
  name: string;
  programs: FjfiProgram[];
}

/** Split the faculty's labels without guessing relationships from program codes. */
export function splitProgramName(name: string): { program: string; specialization: string | null } {
  const parts = /^(.*?),\s*(?:spec\.|specializace)\s+(.+)$/i.exec(name);
  return parts
    ? { program: parts[1]!.trim(), specialization: parts[2]!.trim() }
    : { program: name, specialization: null };
}

/** Keep the individual timetable entries under their shared program name. */
export function groupPrograms(programs: FjfiProgram[]): FjfiProgramGroup[] {
  const groups = new Map<string, FjfiProgramGroup>();
  for (const program of programs) {
    const { program: name } = splitProgramName(program.name);
    let group = groups.get(name);
    if (!group) {
      group = { name, programs: [] };
      groups.set(name, group);
    }
    group.programs.push(program);
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'cs'));
}

/** Kruh choice for a program: hidden when it has a single timetable that year. */
export function kruhChoices(program: FjfiProgram): { visible: boolean; options: { value: string; label: string }[] } {
  const options = program.kruhs.map((k, i) => ({ value: String(i), label: k.kruh === null ? 'jediný kruh' : `${k.kruh}. kruh` }));
  return { visible: program.kruhs.length > 1, options };
}

/** "21. 11. 2026 5:17" */
export function formatSyncDate(date: Date): string {
  return new Intl.DateTimeFormat('cs-CZ', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Prague' }).format(date);
}

const LAST_CHOICE_KEY = 'jaderka-rozvrh:fjfi-import';

function readLastChoice(): { year?: string; program?: string; kruh?: number | null } {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(LAST_CHOICE_KEY) ?? 'null');
    return isObject(v) ? (v as { year?: string; program?: string; kruh?: number | null }) : {};
  } catch {
    return {};
  }
}

function saveLastChoice(year: FjfiYear, program: FjfiProgram, kruh: FjfiKruh): void {
  try {
    localStorage.setItem(LAST_CHOICE_KEY, JSON.stringify({ year: year.id, program: program.code, kruh: kruh.kruh }));
  } catch {
    // Storage unavailable (private mode): just don't remember.
  }
}

/** Opens the "Import from FJFI website" dialog. Resolves with the chosen preprocessed schedule, or null if cancelled. */
export function pickFjfiTimetable(): Promise<Schedule | null> {
  return new Promise((resolve) => {
    const abort = new AbortController();
    let result: Schedule | null = null;

    const yearSelect = h('select', { name: 'year' });
    const programSelect = h('select', { name: 'program' });
    const specializationSelect = h('select', { name: 'specialization' });
    const kruhSelect = h('select', { name: 'kruh' });
    const specializationField = field('Specializace', specializationSelect);
    const kruhField = field('Kruh', kruhSelect);
    const fields = h(
      'div',
      { class: 'web-import-fields', hidden: true },
      field('Ročník', yearSelect),
      field('Obor', programSelect),
      specializationField,
      kruhField,
    );
    const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' }, 'Načítám seznam rozvrhů…');
    const synced = h('p', { class: 'hint web-import-synced', hidden: true });
    const cancelBtn = h('button', { type: 'button', class: 'btn' }, 'Zrušit');
    const submitBtn = h('button', { type: 'submit', class: 'btn btn-primary', disabled: true }, 'Importovat');

    const form = h(
      'form',
      { method: 'dialog', class: 'lesson-form web-import-form' },
      h('h2', {}, 'Importovat z webu FJFI'),
      h('p', { class: 'hint' }, 'Web může dělat mírné chyby v rozpoznání textu'),
      fields,
      synced,
      status,
      h('div', { class: 'dialog-actions' }, h('span', { class: 'spacer' }), cancelBtn, submitBtn),
    );

    let manifest: FjfiManifest | null = null;
    // Keep identities from the displayed choices: indices refer to different
    // programs/kruhs as soon as a parent select changes.
    let selectedProgram: string | undefined;
    let selectedKruh: number | null | undefined;
    let groups: FjfiProgramGroup[] = [];
    const currentYear = () => manifest?.years[Number(yearSelect.value)];
    const currentGroup = () => groups.find((group) => group.name === programSelect.value);
    const currentProgram = () => currentGroup()?.programs.find((program) => program.code === specializationSelect.value);
    const currentKruh = () => currentProgram()?.kruhs[Number(kruhSelect.value)];

    const fillKruhs = (wanted: number | null | undefined) => {
      const program = currentProgram();
      if (!program) return;
      const { visible, options } = kruhChoices(program);
      const index = Math.max(0, program.kruhs.findIndex((k) => k.kruh === wanted));
      kruhSelect.replaceChildren(...options.map((o, i) => h('option', { value: o.value, selected: i === index }, o.label)));
      kruhField.hidden = !visible;
      kruhSelect.disabled = !visible;
      selectedProgram = program.code;
      selectedKruh = program.kruhs[index]?.kruh;
    };
    const fillSpecializations = (wantedCode: string | undefined, wantedKruh: number | null | undefined) => {
      const group = currentGroup();
      if (!group) return;
      const chosen = group.programs.find((program) => program.code === wantedCode) ?? group.programs[0]!;
      specializationSelect.replaceChildren(...group.programs.map((program) => h('option', {
        value: program.code,
        selected: program === chosen,
      }, splitProgramName(program.name).specialization ?? 'Bez specializace')));
      specializationField.hidden = group.programs.every((program) => splitProgramName(program.name).specialization === null);
      specializationSelect.disabled = specializationField.hidden;
      fillKruhs(wantedKruh);
    };
    const fillPrograms = (wantedCode: string | undefined, wantedKruh: number | null | undefined) => {
      const year = currentYear();
      if (!year) return;
      groups = groupPrograms(year.programs);
      const chosen = groups.find((group) => group.programs.some((program) => program.code === wantedCode))
        ?? groups.find((group) => group.name === programSelect.value) ?? groups[0]!;
      programSelect.replaceChildren(...groups.map((group) => h('option', {
        value: group.name,
        selected: group === chosen,
      }, group.name)));
      fillSpecializations(wantedCode, wantedKruh);
    };
    yearSelect.addEventListener('change', () => fillPrograms(selectedProgram, selectedKruh));
    programSelect.addEventListener('change', () => fillSpecializations(selectedProgram, selectedKruh));
    specializationSelect.addEventListener('change', () => fillKruhs(selectedKruh));
    kruhSelect.addEventListener('change', () => {
      selectedKruh = currentKruh()?.kruh;
    });

    const busy = (on: boolean) => {
      for (const el of [yearSelect, programSelect, submitBtn]) el.disabled = on;
      specializationSelect.disabled = on || specializationField.hidden !== false;
      kruhSelect.disabled = on || kruhField.hidden !== false;
    };

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const year = currentYear();
      const program = currentProgram();
      const kruh = currentKruh();
      if (!manifest || !year || !program || !kruh) return;
      busy(true);
      status.textContent = 'Stahuji rozvrh…';
      void (async () => {
        try {
          const res = await fetch(new URL(kruh.file, manifestUrl()), { signal: abort.signal });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = parseOfficialTimetable(await res.json(), kruh.id);
          const schedule = createSchedule(data.specId, timetableShortLabel(year, program, kruh));
          schedule.lessons = data.lessons.map((lesson) => normalizeLesson(lesson));
          saveLastChoice(year, program, kruh);
          result = schedule;
          dialog.close();
        } catch {
          if (abort.signal.aborted) return;
          status.textContent = 'Rozvrh se nepodařilo stáhnout. Zkontroluj připojení k internetu a zkus to znovu.';
          busy(false);
        }
      })();
    });
    cancelBtn.addEventListener('click', () => dialog.close());
    const dialog = openModal(form, {
      label: 'Importovat z webu FJFI',
      className: 'web-import-dialog',
      onClose: () => {
        abort.abort();
        resolve(result);
      },
    });

    loadManifest(abort.signal).then(
      (loaded) => {
        manifest = loaded;
        const last = readLastChoice();
        const yearIndex = Math.max(0, loaded.years.findIndex((y) => y.id === last.year));
        yearSelect.replaceChildren(...loaded.years.map((y, i) => h('option', { value: i, selected: i === yearIndex }, y.label)));
        fillPrograms(last.program, last.kruh);
        synced.textContent = `Aktualizováno: ${formatSyncDate(loaded.generatedAt)}`;
        synced.hidden = false;
        fields.hidden = false;
        status.textContent = '';
        submitBtn.disabled = false;
        yearSelect.focus();
      },
      (err: unknown) => {
        if (abort.signal.aborted) return;
        status.textContent = err instanceof ManifestError ? err.message : 'Seznam rozvrhů se nepodařilo načíst.';
        status.classList.add('web-import-error');
        submitBtn.hidden = true;
        cancelBtn.textContent = 'Zavřít';
        cancelBtn.focus();
      },
    );
  });
}
