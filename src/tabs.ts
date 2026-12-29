/** The tab bar: one tab per timetable. Click switches, double click (or F2) renames, "+" adds one. */
import { focusByKey, h, keepFocus } from './dom';
import { startInlineEdit } from './inline-edit';
import { cleanText, scheduleLabel, type Schedule } from './model';
import { enableTabDrag } from './tab-drag';

export interface TabHandlers {
  onSelect(id: string): void;
  onAdd(): void;
  onClose(id: string): void;
  onRename(id: string, name: string): void;
  onMove(id: string, index: number): void;
}

export interface Tabs {
  element: HTMLElement;
  update(schedules: readonly Schedule[], activeId: string): void;
  /** Rewrites the names in place, leaving the tabs themselves alone. */
  updateLabels(schedules: readonly Schedule[]): void;
  focus(id: string): void;
}

const DOUBLE_CLICK_MS = 500;
const focusKey = (id: string) => `tab:${id}`;

function setLabel(item: HTMLElement, label: string): void {
  const tab = item.querySelector<HTMLElement>('[role="tab"]');
  if (tab) {
    tab.textContent = label;
    tab.title = `${label} – dvojklikem přejmenuješ, přetažením nebo Alt+šipkou přesuneš, klávesou Delete zavřeš`;
  }
  const close = item.querySelector<HTMLElement>('.tab-close');
  if (close) close.title = `Zavřít rozvrh ${label}`;
}

export function createTabs(handlers: TabHandlers): Tabs {
  const element = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Rozvrhy' });
  let schedules: readonly Schedule[] = [];
  /** Last tab click, to spot a double click even if the tab was re-rendered in between. */
  let lastClick = { id: '', at: 0 };
  const forgetClick = () => { lastClick = { id: '', at: 0 }; };

  const items = () => [...element.querySelectorAll<HTMLElement>('.tab-item')];
  const tabFor = (id: string) => [...element.querySelectorAll<HTMLElement>('[data-schedule-id]')].find((el) => el.dataset.scheduleId === id);

  const rename = (id: string) => {
    const tab = tabFor(id);
    const index = schedules.findIndex((s) => s.id === id);
    const schedule = schedules[index];
    if (!tab || !schedule) return;
    const label = scheduleLabel(schedule, index);
    startInlineEdit(tab, {
      value: label,
      label: 'Název rozvrhu',
      placeholder: 'např. ZS 2026',
      className: 'tab-input',
      keepSize: true,
      onCommit: (value) => {
        const name = cleanText(value);
        // Leaving the default label as it was keeps the schedule unnamed.
        if (name !== schedule.name && name !== label) handlers.onRename(id, name);
      },
    });
  };

  const move = (id: string, index: number) => {
    forgetClick();
    handlers.onMove(id, index);
  };

  const renderTab = (schedule: Schedule, index: number, active: boolean): HTMLElement => {
    const { id } = schedule;
    const tab = h('button', {
      type: 'button',
      class: 'tab',
      role: 'tab',
      'data-schedule-id': id,
      'data-focus': focusKey(id),
      'aria-selected': active ? 'true' : 'false',
      tabindex: active ? 0 : -1,
      'aria-keyshortcuts': 'F2 Alt+ArrowLeft Alt+ArrowRight Delete',
    });
    // A sibling of the tab (buttons cannot nest), shown inside its right edge.
    // Keyboard and screen-reader users press Delete on the tab instead (it is
    // in the tab's aria-keyshortcuts), so the × stays out of the tab order and
    // out of the tablist's accessibility tree, which may only hold tabs.
    const close = h('button', { type: 'button', class: 'tab-close', tabindex: -1, 'aria-hidden': 'true' }, '×');
    close.addEventListener('mousedown', (e) => e.preventDefault()); // Hidden from assistive tech, so never focused.
    close.addEventListener('click', () => {
      forgetClick();
      handlers.onClose(id);
    });
    const item = h('div', { class: 'tab-item', role: 'presentation' }, tab, close);
    setLabel(item, scheduleLabel(schedule, index));

    enableTabDrag(item, tab, {
      bar: element,
      items,
      onStart: forgetClick,
      onDrop: (target) => {
        move(id, target);
        return tabFor(id)?.closest<HTMLElement>('.tab-item') ?? undefined;
      },
    });
    tab.addEventListener('click', (e) => {
      const now = Date.now();
      const isDouble = e.detail >= 2 || (lastClick.id === id && now - lastClick.at < DOUBLE_CLICK_MS);
      lastClick = { id, at: now };
      handlers.onSelect(id);
      if (isDouble) rename(id);
    });
    tab.addEventListener('keydown', (e) => {
      if (e.key === 'F2') {
        e.preventDefault();
        rename(id);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !e.altKey && !e.ctrlKey && !e.metaKey) {
        // ⌫ is the Delete key on a Mac keyboard.
        e.preventDefault();
        handlers.onClose(id);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const step = e.key === 'ArrowRight' ? 1 : -1;
        const { length } = schedules;
        if (e.altKey) {
          move(id, Math.max(0, Math.min(length - 1, index + step)));
          return;
        }
        const next = schedules[(index + step + length) % length]!;
        handlers.onSelect(next.id);
        focusByKey(element, focusKey(next.id));
      }
    });
    return item;
  };

  const add = h('button', { type: 'button', class: 'tab tab-add', title: 'Nový rozvrh', 'aria-label': 'Nový rozvrh' }, '+');
  add.addEventListener('click', handlers.onAdd);
  element.append(add);

  /** Scrolls the bar, never the page, until the tab is visible. */
  const reveal = (tab: HTMLElement) => {
    const rect = tab.getBoundingClientRect();
    const host = element.getBoundingClientRect();
    if (rect.left < host.left) element.scrollLeft -= host.left - rect.left;
    else if (rect.right > host.right) element.scrollLeft += rect.right - host.right;
  };

  return {
    element,
    update(next, activeId) {
      schedules = next;
      keepFocus(element, () => {
        items().forEach((item) => item.remove());
        add.before(...next.map((s, i) => renderTab(s, i, s.id === activeId)));
      });
      const selected = tabFor(activeId);
      if (selected) reveal(selected);
    },
    updateLabels(next) {
      schedules = next;
      items().forEach((item, i) => {
        const schedule = next[i];
        if (schedule) setLabel(item, scheduleLabel(schedule, i));
      });
    },
    focus: (id) => focusByKey(element, focusKey(id)),
  };
}
