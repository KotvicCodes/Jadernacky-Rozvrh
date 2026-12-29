type Attrs = Record<string, string | number | boolean | undefined | null>;
type Child = Node | string | null | undefined | false;

/** Tiny element factory; text is always inserted as text nodes (never HTML). */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = String(value);
    else if (key === 'style') el.setAttribute('style', String(value));
    else if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, String(value));
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child);
  }
  return el;
}

/** Focuses the control under `root` marked with this data-focus key, if there is one. */
export function focusByKey(root: HTMLElement, key: string): void {
  const el = [...root.querySelectorAll<HTMLElement>('[data-focus]')].find((candidate) => candidate.dataset.focus === key);
  if (el && el !== document.activeElement) el.focus({ preventScroll: true });
}

/**
 * Runs `update`, which may rebuild parts of `root`. If that removed the
 * focused control, focus moves to the new one with the same data-focus key,
 * so keyboard users are not thrown back to the top of the page.
 */
export function keepFocus(root: HTMLElement, update: () => void): void {
  const focused = document.activeElement;
  const key = focused instanceof HTMLElement && root.contains(focused) ? focused.dataset.focus : undefined;
  update();
  if (key !== undefined) focusByKey(root, key);
}
