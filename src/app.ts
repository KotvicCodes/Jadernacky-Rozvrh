import { DEFAULT_COLOR_ID, canonicalSpecId } from './config';
import { openLessonDialog } from './dialog';
import { focusByKey, h, keepFocus } from './dom';
import { userMessage } from './errors';
import { downloadPdf, downloadPng } from './export';
import { listenForFiles } from './file-drop';
import { openFinderDialog, renderFinderPanel, type FinderSearch } from './finder';
import { lessonFocusKey, optionFocusKey, renderGrid, slotFocusKey, updateCorner, type GridOverlay } from './grid';
import { afterInlineEdit } from './inline-edit';
import { countLabel } from './labels';
import { cleanText, createSchedule, normalizeLesson, scheduleLabel, type Lesson, type Schedule } from './model';
import { findReplacements } from './replacements';
import { SavedState, type AppState } from './storage';
import { createTabs } from './tabs';
import { createToolbar } from './toolbar';
import { offerUndo, type UndoOffer } from './undo';

/** Author's GitHub profile (header credit) and this project's repository (bug link). */
const AUTHOR_URL = 'https://github.com/KotvicCodes';
const REPO_URL = 'https://github.com/KotvicCodes/Jadernacky-Rozvrh';

/** Width (px) the timetable needs; narrower screens get it zoomed out (.board in style.css). */
const BOARD_MIN_WIDTH = 756;

/** An open search for a replacement lesson. */
interface Finder {
  /** The timetable it belongs to. */
  scheduleId: string;
  search: FinderSearch;
  /** The highlighted option. */
  selectedKey: string | null;
  clashesOpen: boolean;
  /** Not drawn yet, so the options still animate in. */
  fresh: boolean;
}

/** Slow actions of which only one of each kind runs at a time. */
type Task = 'import' | 'export' | 'finder' | 'rooms';

const lessonName = (lesson: Lesson) => lesson.subject || 'Hodina';
const importedMessage = (schedule: Schedule) => `Importováno: ${countLabel(schedule.lessons.length, 'hodina', 'hodiny', 'hodin')}.`;

export class App {
  private readonly saved = new SavedState();
  private state: AppState = this.saved.load();
  private readonly boardHost = h('section', { class: 'board-host' });
  private readonly status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
  /** Holds "Vrátit" after a lesson is deleted; kept apart so progress messages don't clear it. */
  private readonly undoHost = h('span', { class: 'status-undo' });
  private undo: UndoOffer | null = null;
  private finder: Finder | null = null;
  /** Bumped whenever the user opens or ends a search, so a stale undo cannot revive an old one. */
  private finderVersion = 0;
  private readonly running = new Set<Task>();

  private readonly tabs = createTabs({
    onSelect: (id) => this.selectSchedule(id),
    onAdd: () => this.addSchedule(createSchedule(), 'Vytvořen nový rozvrh. Dvojklikem na záložku ho přejmenuješ.'),
    onClose: (id) => this.deleteSchedule(id),
    onRename: (id, name) => this.renameSchedule(id, name),
    onMove: (id, index) => this.moveSchedule(id, index),
  });

  private readonly toolbar = createToolbar({
    onSpecChange: (specId) => this.changeSpecId(this.active.id, specId, 'Obor uložen.'),
    onExport: (kind) => void this.exportFile(kind),
    onImportFile: (file) => void this.importFile(file),
    onImportFromWeb: () => void this.importFromWeb(),
    onFindReplacement: () => void this.openFinder(),
    onFindRoom: () => void this.openRoomFinder(),
  });

  constructor(root: HTMLElement) {
    root.replaceChildren(
      h(
        'header',
        { class: 'topbar' },
        h('strong', {}, 'Jaderňácký Rozvrh'),
        h('a', { class: 'topbar-credit', href: AUTHOR_URL, target: '_blank', rel: 'noopener' }, 'Vytvořil Kotvič'),
      ),
      h(
        'main',
        { class: 'container' },
        this.tabs.element,
        this.toolbar.element,
        this.boardHost,
        h('div', { class: 'status-line' }, this.status, this.undoHost),
      ),
      h(
        'footer',
        { class: 'site-footer' },
        h('a', { href: REPO_URL, target: '_blank', rel: 'noopener' }, 'Našel/našla jsi bug? Oprav ho!'),
      ),
    );
    this.render();
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => this.fitBoard()).observe(this.boardHost);
    listenForFiles(
      (file) => void this.importFile(file),
      () => this.say('Tenhle soubor importovat nejde. Podporované jsou PDF a obrázky.'),
    );
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.finder || e.defaultPrevented) return;
      if (document.querySelector('dialog[open]') || (e.target instanceof Element && e.target.closest('input, textarea, select, .menu-wrap'))) return;
      this.closeFinder();
    });
    // Another browser tab may save too. A tab the browser had put to sleep
    // misses the event, so check again when it comes back.
    window.addEventListener('storage', () => this.syncFromOtherTabs());
    window.addEventListener('pageshow', () => this.syncFromOtherTabs());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.syncFromOtherTabs();
    });
  }

  // --- State -----------------------------------------------------------

  private get active(): Schedule {
    return this.schedule(this.state.activeId) ?? this.state.schedules[0]!;
  }

  /** Looked up by ID after every wait: the object may have been replaced by syncFromOtherTabs. */
  private schedule(id: string): Schedule | undefined {
    return this.state.schedules.find((s) => s.id === id);
  }

  private say(message: string): void {
    this.status.textContent = message;
  }

  /** Saves and redraws; returns whether the browser kept the change. */
  private commit(message: string, schedule = this.active, redraw = () => this.render()): boolean {
    // Any further edit ends the chance to undo a deleted lesson.
    this.undo?.cancel();
    this.undo = null;
    schedule.updatedAt = Date.now();
    const ok = this.saved.save(this.state);
    this.say(ok ? message : 'Rozvrh se nepodařilo uložit v prohlížeči (soukromé okno?).');
    redraw();
    return ok;
  }

  /** Takes over what another browser tab saved, so the two don't overwrite each other's timetables. */
  private syncFromOtherTabs(): void {
    const theirs = this.saved.external();
    if (!theirs) return;
    // Which timetable is open stays each browser tab's own choice, so a mere switch there changes nothing here.
    if (JSON.stringify(theirs.schedules) === JSON.stringify(this.state.schedules)) return;
    const activeId = theirs.schedules.some((s) => s.id === this.state.activeId) ? this.state.activeId : theirs.activeId;
    this.state = { schedules: theirs.schedules, activeId };
    this.render();
  }

  /** Runs a slow action unless the same kind is already running. */
  private async exclusively(task: Task, action: () => Promise<void>): Promise<void> {
    if (this.running.has(task)) return;
    this.running.add(task);
    this.updateToolbar();
    try {
      await action();
    } finally {
      this.running.delete(task);
      this.updateToolbar();
    }
  }

  // --- Drawing ---------------------------------------------------------

  private updateToolbar(): void {
    this.toolbar.update({ specId: this.active.specId, finding: this.finder !== null, exporting: this.running.has('export') });
  }

  /** Shows a changed name or ID in place. Redrawing would lose the click that ended the editing. */
  private updateLabels(): void {
    this.tabs.updateLabels(this.state.schedules);
    this.updateToolbar();
    updateCorner(this.boardHost, this.active);
  }

  /** Redraws everything, once an open rename or ID edit is finished. */
  private render(): void {
    afterInlineEdit(this.draw);
  }

  private readonly draw = (): void => {
    const scrollLeft = this.boardHost.querySelector('.board-scroll')?.scrollLeft ?? 0;
    const listScroll = [...this.boardHost.querySelectorAll('.finder-list')].map((el) => el.scrollTop);
    const finder = this.finderView();
    this.tabs.update(this.state.schedules, this.active.id);
    this.updateToolbar();
    const { id } = this.active;
    const grid = renderGrid(this.active, {
      onSlotClick: (day, hour) => void this.addLesson(day, hour),
      onLessonClick: (lesson) => void this.editLesson(lesson),
      onLessonMove: (lesson, day, start) => this.moveLesson(lesson, day, start),
      onLessonDelete: (lesson) => this.deleteLesson(id, lesson.id),
      onSpecIdEdit: (value) => {
        const specId = canonicalSpecId(cleanText(value));
        this.changeSpecId(id, specId, specId ? `ID rozvrhu: ${specId}` : 'ID rozvrhu smazáno.');
      },
    }, finder?.overlay);
    if (this.finder?.fresh) {
      grid.querySelector('.board')?.classList.add('board--finder-enter');
      this.finder.fresh = false;
    }
    keepFocus(this.boardHost, () => this.boardHost.replaceChildren(...(finder ? [finder.panel] : []), grid));
    this.fitBoard();
    grid.scrollLeft = scrollLeft;
    this.boardHost.querySelectorAll('.finder-list').forEach((el, i) => (el.scrollTop = listScroll[i] ?? 0));
  };

  /** Fit the complete desktop timetable on a phone, keeping its proportions.
   * Native pinch zoom remains available for reading/editing small lessons. */
  private fitBoard(): void {
    const host = this.boardHost.querySelector<HTMLElement>('.board-scroll');
    const board = host?.querySelector<HTMLElement>('.board');
    if (!host || !board || host.clientWidth === 0) return;
    const narrow = host.clientWidth < BOARD_MIN_WIDTH;
    board.style.width = narrow ? `${BOARD_MIN_WIDTH}px` : '';
    board.style.zoom = narrow ? String(host.clientWidth / BOARD_MIN_WIDTH) : '';
  }

  // --- Timetables ------------------------------------------------------

  private selectSchedule(id: string): void {
    if (id === this.state.activeId) return;
    this.state.activeId = id;
    this.saved.save(this.state);
    this.render();
  }

  private addSchedule(schedule: Schedule, message: string): void {
    this.state.schedules.push(schedule);
    this.state.activeId = schedule.id;
    this.commit(message);
  }

  private moveSchedule(id: string, index: number): void {
    const from = this.state.schedules.findIndex((s) => s.id === id);
    if (from < 0 || from === index) return;
    const [schedule] = this.state.schedules.splice(from, 1);
    this.state.schedules.splice(index, 0, schedule!);
    this.commit('Pořadí rozvrhů uloženo.', schedule);
    this.tabs.focus(id);
  }

  private renameSchedule(id: string, name: string): void {
    const schedule = this.schedule(id);
    if (!schedule) return;
    schedule.name = name;
    this.commit(name ? `Rozvrh přejmenován na „${name}“.` : 'Název rozvrhu smazán.', schedule, () => this.updateLabels());
  }

  private changeSpecId(id: string, specId: string, message: string): void {
    const schedule = this.schedule(id);
    if (!schedule) return;
    schedule.specId = specId;
    this.commit(message, schedule, () => this.updateLabels());
  }

  /**
   * Deletes a timetable after confirmation (the tab's ×, Delete
   * on a tab). Closing the active one switches to its neighbour; closing the
   * last one leaves a new empty timetable.
   */
  private deleteSchedule(id: string): void {
    const list = this.state.schedules;
    const index = list.findIndex((s) => s.id === id);
    if (index < 0) return;
    const label = scheduleLabel(list[index]!, index);
    if (!confirm(`Opravdu smazat rozvrh „${label}“?`)) return;
    const wasActive = this.active.id === id;
    const hadTabFocus = this.tabs.element.contains(document.activeElement);
    list.splice(index, 1);
    if (list.length === 0) list.push(createSchedule());
    if (wasActive) this.state.activeId = list[Math.min(index, list.length - 1)]!.id;
    this.commit(`Rozvrh „${label}“ smazán.`);
    if (hadTabFocus) this.tabs.focus(this.active.id);
  }

  // --- Lessons ---------------------------------------------------------

  private async addLesson(day: number, hour: number): Promise<void> {
    const { id } = this.active;
    const result = await openLessonDialog({ day, start: hour, duration: 2, subject: '', room: '', lecturer: '', color: DEFAULT_COLOR_ID });
    const schedule = this.schedule(id);
    if (result.action !== 'save' || !schedule) return;
    schedule.lessons.push(result.lesson);
    this.commit(`Přidáno: ${result.lesson.subject}`, schedule);
    focusByKey(this.boardHost, lessonFocusKey(result.lesson.id));
  }

  private async editLesson(lesson: Lesson): Promise<void> {
    const { id } = this.active;
    const result = await openLessonDialog(lesson, lesson);
    if (result.action === 'delete') this.deleteLesson(id, result.id);
    const schedule = this.schedule(id);
    if (result.action !== 'save' || !schedule) return;
    schedule.lessons = schedule.lessons.map((l) => (l.id === result.lesson.id ? result.lesson : l));
    this.commit(`Upraveno: ${result.lesson.subject}`, schedule);
  }

  private moveLesson(lesson: Lesson, day: number, start: number): void {
    this.active.lessons = this.active.lessons.map((l) => (l.id === lesson.id ? normalizeLesson({ ...l, day, start }) : l));
    this.commit(`Přesunuto: ${lessonName(lesson)}`);
  }

  /** Deletes a lesson and offers to undo it for a while: a drag can end outside by accident. */
  private deleteLesson(scheduleId: string, lessonId: string): void {
    const schedule = this.schedule(scheduleId);
    const index = schedule?.lessons.findIndex((l) => l.id === lessonId) ?? -1;
    if (!schedule || index < 0) return;
    const hadFocus = document.activeElement instanceof HTMLElement && document.activeElement.dataset.focus === lessonFocusKey(lessonId);
    // Deleting the lesson that Nahradit hodinu is replacing ends that search;
    // keep it so Vrátit can bring it back with the lesson.
    const finder = this.finder?.scheduleId === scheduleId && this.finder.search.skippedId === lessonId ? this.finder : null;
    const finderVersion = this.finderVersion;
    const removed = schedule.lessons.splice(index, 1)[0]!;
    const saved = this.commit(`Smazáno: ${lessonName(removed)}`, schedule);
    // Keyboard users stay where the lesson was.
    if (hadFocus) focusByKey(this.boardHost, slotFocusKey(removed.day, removed.start));
    if (!saved) return;
    this.undo = offerUndo(this.undoHost, 'Vrátit smazanou hodinu', () => {
      const target = this.schedule(scheduleId);
      if (!target || target.lessons.some((l) => l.id === lessonId)) return;
      target.lessons.splice(Math.min(index, target.lessons.length), 0, removed);
      // Only if the user has not opened or ended a search since.
      if (finder && !this.finder && this.finderVersion === finderVersion && this.active === target) this.finder = finder;
      this.commit(`Vráceno: ${lessonName(removed)}`, target);
      focusByKey(this.boardHost, lessonFocusKey(lessonId));
    });
  }

  // --- Import and export -----------------------------------------------

  private importFile(file: File): Promise<void> {
    return this.exclusively('import', async () => {
      document.body.classList.add('busy');
      try {
        const { importSchedule } = await import('./import');
        const { schedule, usedOcr } = await importSchedule(file, file.name, (message) => this.say(message));
        const check = usedOcr ? ' Texty byly rozpoznány z obrázku – zkontroluj je prosím (nejpřesnější je import z PDF).' : '';
        this.addSchedule(schedule, importedMessage(schedule) + check);
      } catch (err) {
        this.say(userMessage(err, 'Import se nepovedl. Zkus stránku načíst znovu.'));
      } finally {
        document.body.classList.remove('busy');
      }
    });
  }

  private importFromWeb(): Promise<void> {
    return this.exclusively('import', async () => {
      try {
        const { pickFjfiTimetable } = await import('./import/web');
        const schedule = await pickFjfiTimetable();
        if (schedule) this.addSchedule(schedule, importedMessage(schedule));
      } catch (err) {
        this.say(userMessage(err, 'Import se nepovedl. Zkus stránku načíst znovu.'));
      }
    });
  }

  /** Stáhnout → PDF / PNG. The Stáhnout button stays disabled until the file is ready. */
  private exportFile(kind: 'pdf' | 'png'): Promise<void> {
    return this.exclusively('export', async () => {
      this.say('Připravuji soubor…');
      try {
        await (kind === 'pdf' ? downloadPdf(this.active) : downloadPng(this.active));
        this.say(kind === 'pdf' ? 'PDF staženo.' : 'PNG staženo.');
      } catch (err) {
        this.say(userMessage(err, 'Export se nepovedl. Zkus to prosím znovu.'));
      }
    });
  }

  // --- Nahradit hodinu and Volné učebny --------------------------------

  /** "Nahradit hodinu": pick the lesson to skip, search every official timetable, then show the overlay. */
  private openFinder(): Promise<void> {
    return this.exclusively('finder', async () => {
      const { id, lessons } = this.active;
      const search = await openFinderDialog(lessons, this.finder?.scheduleId === id ? this.finder.search.skippedId : undefined);
      const schedule = this.active;
      const skipped = schedule.id === id ? schedule.lessons.find((l) => l.id === search?.skippedId) : undefined;
      if (!search || !skipped) return;
      this.finder = { scheduleId: id, search, selectedKey: null, clashesOpen: false, fresh: true };
      this.finderVersion++;
      const options = findReplacements(schedule.lessons, skipped, search.timetables);
      const free = options.filter((o) => !o.clashes.length).length;
      this.say(`${skipped.subject}: ${free} z ${options.length} termínů v ostatních rozvrzích ti vychází do volna.`);
      this.render();
      this.boardHost.querySelector<HTMLElement>('.finder-panel')?.scrollIntoView?.({ block: 'nearest' });
    });
  }

  /** "Volné učebny": rooms with no official lesson at a time the teacher picks. */
  private openRoomFinder(): Promise<void> {
    return this.exclusively('rooms', async () => {
      try {
        const { openRoomFinder } = await import('./room-finder');
        await openRoomFinder(this.active.lessons);
      } catch {
        this.say('Volné učebny se nepodařilo otevřít. Zkus stránku načíst znovu.');
      }
    });
  }

  private closeFinder(): void {
    if (!this.finder) return;
    this.finder = null;
    this.finderVersion++;
    this.say('Hledání náhrady ukončeno.');
    this.render();
  }

  private selectOption(key: string, from: 'grid' | 'list'): void {
    if (!this.finder) return;
    this.finder.selectedKey = this.finder.selectedKey === key ? null : key;
    this.render();
    focusByKey(this.boardHost, optionFocusKey(from, key));
    if (!this.finder.selectedKey) return;
    // Show the same option in the other place too.
    const other = optionFocusKey(from === 'grid' ? 'list' : 'grid', key);
    [...this.boardHost.querySelectorAll<HTMLElement>('[data-option-key]')].find((el) => el.dataset.focus === other)
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  /** The finder overlay for the active timetable, or null (and the finder closed) when it no longer applies. */
  private finderView(): { overlay: GridOverlay; panel: HTMLElement } | null {
    const finder = this.finder;
    const schedule = this.active;
    const skipped = finder && finder.scheduleId === schedule.id ? schedule.lessons.find((l) => l.id === finder.search.skippedId) : undefined;
    if (!finder || !skipped || !skipped.subject.trim()) {
      this.finder = null;
      return null;
    }
    // Recomputed on every render, so moving or editing lessons updates the clashes.
    const options = findReplacements(schedule.lessons, skipped, finder.search.timetables);
    if (finder.selectedKey && !options.some((o) => o.key === finder.selectedKey)) finder.selectedKey = null;
    const overlay: GridOverlay = {
      skippedId: skipped.id,
      options,
      selectedKey: finder.selectedKey,
      onSelect: (key) => this.selectOption(key, 'grid'),
    };
    const panel = renderFinderPanel({
      skipped,
      options,
      failed: finder.search.failed,
      selectedKey: finder.selectedKey,
      clashesOpen: finder.clashesOpen,
      onSelect: (key) => this.selectOption(key, 'list'),
      onToggleClashes: (open) => { finder.clashesOpen = open; },
      onClose: () => this.closeFinder(),
    });
    return { overlay, panel };
  }
}
