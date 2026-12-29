import { h } from './dom';

export interface InlineEditOptions {
  value: string;
  /** Accessible name of the text field. */
  label: string;
  placeholder?: string;
  maxLength?: number;
  className?: string;
  /**
   * Start exactly as large as `target` (so nothing around it moves) and only
   * grow when the text no longer fits. For short labels such as tab names.
   */
  keepSize?: boolean;
  /** Called with the trimmed text on Enter or when the field loses focus. */
  onCommit(value: string): void;
}

/** The field being edited, and what waits for it to close. */
let editing: { input: HTMLInputElement; waiting: Set<() => void> } | null = null;

/**
 * Runs `action` now, or once the open inline edit is saved or cancelled. For
 * redraws, which would throw away the field and the text typed so far.
 */
export function afterInlineEdit(action: () => void): void {
  if (editing?.input.isConnected) editing.waiting.add(action);
  else action();
}

/**
 * Swaps `target` for a text field holding `value`. Enter or leaving the field
 * saves, Escape cancels; either way `target` is put back before the callback
 * runs.
 */
export function startInlineEdit(target: HTMLElement, options: InlineEditOptions): HTMLInputElement {
  const input = h('input', {
    type: 'text',
    class: `inline-edit ${options.className ?? ''}`.trim(),
    value: options.value,
    'aria-label': options.label,
    placeholder: options.placeholder,
    maxlength: options.maxLength ?? 80,
    autocomplete: 'off',
    spellcheck: false,
  });
  if (options.keepSize) {
    const box = target.getBoundingClientRect();
    input.style.width = `${box.width}px`;
    input.style.height = `${box.height}px`;
    const ctx = document.createElement('canvas').getContext('2d');
    const fit = () => {
      if (!ctx) return;
      const css = getComputedStyle(input);
      ctx.font = css.font;
      const chrome = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce(
        (sum, k) => sum + (parseFloat(css[k as keyof CSSStyleDeclaration] as string) || 0),
        0,
      );
      const needed = ctx.measureText(input.value).width + chrome;
      // Grow (with 2 px for the caret) only once the text no longer fits.
      input.style.width = `${needed > box.width + 0.5 ? Math.ceil(needed + 2) : box.width}px`;
    };
    input.addEventListener('input', fit);
    queueMicrotask(fit);
  }
  // Leaving the field by pressing something else must not move that thing away
  // (a shorter tab name pulls the next tabs in) before the press becomes a click.
  let pressed = false;
  const onPress = () => { pressed = true; };
  // The click follows mouseup synchronously.
  const afterPress = (action: () => void) => {
    if (pressed) document.addEventListener('mouseup', () => setTimeout(action, 0), { once: true, capture: true });
    else action();
  };
  document.addEventListener('mousedown', onPress, true);
  let done = false;
  const finish = (save: boolean, refocus: boolean) => {
    if (done) return;
    done = true;
    document.removeEventListener('mousedown', onPress, true);
    if (pressed && options.keepSize) {
      target.style.minWidth = `${input.getBoundingClientRect().width}px`;
      afterPress(() => { target.style.minWidth = ''; });
    }
    const waiting = editing?.input === input ? editing.waiting : null;
    if (waiting) editing = null;
    if (input.isConnected) input.replaceWith(target);
    // When the field lost focus by itself, the user is already elsewhere.
    if (refocus) target.focus();
    if (save) options.onCommit(input.value.trim());
    if (waiting?.size) afterPress(() => waiting.forEach((action) => action()));
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      finish(true, true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      finish(false, true);
    }
  });
  input.addEventListener('blur', () => finish(true, false));
  // Keep clicks inside the field from reaching handlers on the parent.
  input.addEventListener('mousedown', () => { pressed = false; });
  input.addEventListener('click', (e) => e.stopPropagation());
  input.addEventListener('dblclick', (e) => e.stopPropagation());
  target.replaceWith(input);
  editing = { input, waiting: new Set() };
  input.focus();
  input.select();
  return input;
}
