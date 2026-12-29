/** The pickers and buttons above the timetable. Built once; `update` only changes what differs, so controls keep focus. */
import { KRUH_OPTIONS, PROGRAMS, formatSpecId, parseSpecId } from './config';
import { h } from './dom';
import { renderMenu } from './menu';

export interface ToolbarHandlers {
  /** The program or kruh was changed; '' when no program is chosen. */
  onSpecChange(specId: string): void;
  onExport(kind: 'pdf' | 'png'): void;
  onImportFile(file: File): void;
  onImportFromWeb(): void;
  onFindReplacement(): void;
  onFindRoom(): void;
}

export interface ToolbarState {
  specId: string;
  /** Whether the results of Nahradit hodinu are shown. */
  finding: boolean;
  /** Whether a file is being prepared for download. */
  exporting: boolean;
}

export interface Toolbar {
  element: HTMLElement;
  update(state: ToolbarState): void;
}

/** Value of the Obor option holding an ID that matches no known program. */
const CUSTOM_SPEC = '__custom__';

/** Keeps one option after the fixed ones for a value outside the list, or none. */
function setExtraOption(select: HTMLSelectElement, extra: { value: string; label: string } | null): void {
  select.querySelector('[data-extra]')?.remove();
  if (extra) select.append(h('option', { value: extra.value, 'data-extra': true }, extra.label));
}

export function createToolbar(handlers: ToolbarHandlers): Toolbar {
  let specId = '';

  // Obor + kruh build the ID shown on the timetable ("JCF1"). An ID that
  // matches no known program (older or OCR-read) is kept as its own option.
  const program = h('select', {}, h('option', { value: '' }, '— vyber obor —'), ...PROGRAMS.map((p) => h('option', { value: p.code }, p.name)));
  // Kruh is the same choice for every program (counts change by year);
  // "–" leaves the number out. A kruh outside the list (e.g. an older
  // "JI_JR4") is kept as an extra option.
  const group = h('select', {}, ...KRUH_OPTIONS.map((k) => h('option', { value: k ?? '' }, k === null ? '–' : String(k))));

  program.addEventListener('change', () => {
    if (program.value === CUSTOM_SPEC) return;
    const chosen = PROGRAMS.find((p) => p.code === program.value);
    handlers.onSpecChange(chosen ? formatSpecId(chosen, parseSpecId(specId)?.group ?? null) : '');
  });
  group.addEventListener('change', () => {
    const parsed = parseSpecId(specId);
    if (parsed) handlers.onSpecChange(formatSpecId(parsed.program, group.value ? Number(group.value) : null));
  });

  const download = renderMenu('Stáhnout', [
    { label: 'PDF', onSelect: () => handlers.onExport('pdf') },
    { label: 'PNG', onSelect: () => handlers.onExport('png') },
  ]);
  const fileInput = h('input', { type: 'file', accept: 'application/pdf,image/*', hidden: true });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) handlers.onImportFile(file);
    fileInput.value = '';
  });
  const importMenu = renderMenu('Importovat', [
    { label: 'Ze zařízení', onSelect: () => fileInput.click() },
    { label: 'Z webu FJFI', onSelect: handlers.onImportFromWeb },
  ]);
  const find = h('button', { type: 'button', class: 'btn btn-find', 'aria-pressed': 'false' }, 'Nahradit hodinu');
  find.addEventListener('click', handlers.onFindReplacement);
  const rooms = h('button', { type: 'button', class: 'btn btn-rooms' }, 'Volné učebny');
  rooms.addEventListener('click', handlers.onFindRoom);

  // Two rows: the pickers, then all buttons in one row below them (it only
  // wraps when the screen is too narrow).
  const element = h(
    'div',
    { class: 'toolbar' },
    h(
      'div',
      { class: 'toolbar-row' },
      h('label', { class: 'toolbar-field' }, h('span', {}, 'Obor'), program),
      h('label', { class: 'toolbar-field toolbar-field--narrow' }, h('span', {}, 'Kruh'), group),
    ),
    h('div', { class: 'toolbar-row toolbar-actions' }, download.element, importMenu.element, fileInput, find, rooms),
  );

  return {
    element,
    update(state) {
      specId = state.specId;
      const parsed = parseSpecId(specId);
      setExtraOption(program, specId && !parsed ? { value: CUSTOM_SPEC, label: specId } : null);
      program.value = parsed?.program.code ?? (specId ? CUSTOM_SPEC : '');
      const kruh = parsed?.group ?? null;
      setExtraOption(group, KRUH_OPTIONS.includes(kruh) ? null : { value: String(kruh), label: String(kruh) });
      group.value = String(kruh ?? '');
      group.disabled = !parsed;
      find.setAttribute('aria-pressed', String(state.finding));
      if (download.button.disabled !== state.exporting) {
        download.button.disabled = state.exporting;
        // Disabling the button dropped its focus; give it back unless the user has moved on.
        if (!state.exporting && document.activeElement === document.body) download.button.focus({ preventScroll: true });
      }
    },
  };
}
