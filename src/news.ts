/** "Co je nového": tells returning users what changed since their last visit. */
import { h } from './dom';
import { openModal } from './modal';
import { hasSavedState } from './storage';

export interface Update {
  /** Never shown and never reused: the browser remembers the last one the user saw. Usually the version. */
  id: string;
  /** What users will notice, in Czech, one sentence each. */
  changes: readonly string[];
}

/** Newest first. Adding an update here is all it takes to show the popup again. */
export const UPDATES: readonly Update[] = [
  {
    id: '1.1.6',
    changes: [
      'Když máš aplikaci otevřenou ve více panelech prohlížeče, změny v rozvrzích se už navzájem nepřepisují.',
      'Hodinu smazanou v okně Upravit hodinu můžeš vzít zpět tlačítkem Vrátit.',
      'Okna Volné učebny a Nahradit hodinu se posouvají vcelku a tlačítka dole máš pořád po ruce.',
      'Když se import nepovede, dozvíš se česky proč.',
      'Kliknutí hned po přejmenování rozvrhu nebo napsání jeho ID se už neztratí.',
    ],
  },
];

/** Where the last seen update is remembered, in this browser only. */
const SEEN_KEY = 'jaderka-rozvrh:news-seen';

function lastSeen(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

function remember(id: string): void {
  try {
    localStorage.setItem(SEEN_KEY, id);
  } catch {
    // Private window or full storage: the popup may just come back next time.
  }
}

/** Updates newer than the last seen one. When that is unknown, only the newest, not the whole history. */
export function unseenUpdates(seen: string | null, updates: readonly Update[] = UPDATES): readonly Update[] {
  const index = updates.findIndex((update) => update.id === seen);
  return updates.slice(0, index < 0 ? 1 : index);
}

/** Opens the popup if there is something new. It counts as seen once the user closes it. */
export function showNews(updates: readonly Update[] = UPDATES): void {
  const newest = updates[0];
  const seen = lastSeen();
  if (!newest || seen === newest.id) return;
  // Without a saved timetable this is as good as a first visit: everything is new, so there is nothing to tell apart.
  if (!hasSavedState()) {
    remember(newest.id);
    return;
  }
  const closeBtn = h('button', { type: 'button', class: 'btn btn-primary' }, 'Rozumím');
  const heading = h('h2', { tabindex: -1 }, 'Co je nového');
  const form = h(
    'form',
    { method: 'dialog', class: 'lesson-form' },
    heading,
    h('ul', { class: 'news-list' }, ...unseenUpdates(seen, updates).flatMap((update) => update.changes.map((change) => h('li', {}, change)))),
    h('div', { class: 'dialog-actions' }, h('span', { class: 'spacer' }), closeBtn),
  );
  const onClose = () => {
    // Meanwhile another browser tab with a newer version may have shown newer news. Keep its mark.
    const now = lastSeen();
    if (now === seen || now === null || updates.some((update) => update.id === now)) remember(newest.id);
  };
  const dialog = openModal(form, { label: 'Co je nového', onClose });
  // Focusing the button would scroll a long list to its end.
  heading.focus();
  closeBtn.addEventListener('click', () => dialog.close());
}
