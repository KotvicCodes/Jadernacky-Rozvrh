import { h } from './dom';

/** How long "Vrátit" stays available. */
const UNDO_MS = 8000;

export interface UndoOffer {
  /** Withdraws the offer without undoing anything. */
  cancel(): void;
}

/**
 * Shows a "Vrátit" button in `host` for a few seconds. Ctrl+Z (⌘Z) does the
 * same from anywhere, except where it edits text. `onUndo` runs at most once.
 */
export function offerUndo(host: HTMLElement, title: string, onUndo: () => void): UndoOffer {
  const button = h('button', { type: 'button', class: 'status-action', title: `${title} (Ctrl+Z, na Macu ⌘Z)`, 'aria-keyshortcuts': 'Control+Z Meta+Z' }, 'Vrátit');
  const cancel = () => {
    clearTimeout(timer);
    document.removeEventListener('keydown', onKey);
    button.remove();
  };
  const undo = () => {
    cancel();
    onUndo();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key.toLowerCase() !== 'z' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.defaultPrevented) return;
    if (document.querySelector('dialog[open]') || (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]'))) return;
    e.preventDefault();
    undo();
  };
  button.addEventListener('click', undo);
  document.addEventListener('keydown', onKey);
  host.replaceChildren(button);
  const timer = setTimeout(cancel, UNDO_MS);
  return { cancel };
}
