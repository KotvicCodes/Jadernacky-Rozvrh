/** Building blocks shared by every dialog: opening, closing and the common fields. */
import { DAYS } from './config';
import { h } from './dom';
import { formatHour, maxDuration, startHours, type Slot } from './model';

export interface ModalOptions {
  /** Accessible name of the dialog. */
  label: string;
  /** Classes added to the common "lesson-dialog". */
  className?: string;
  /** Called once the dialog has closed, however that happened, and left the page. */
  onClose(): void;
}

/** Shows `form` as a modal dialog. It closes with Escape, a click outside it, or `close()` on the result. */
export function openModal(form: HTMLFormElement, { label, className = '', onClose }: ModalOptions): HTMLDialogElement {
  const dialog = h('dialog', { class: `lesson-dialog ${className}`.trim(), 'aria-label': label }, form);
  closeOnBackdropClick(dialog);
  dialog.addEventListener('close', () => {
    dialog.remove();
    onClose();
  });
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

/**
 * Closes a modal dialog (as a cancel) when the user clicks outside it, on
 * the backdrop. The press must also start outside, so selecting text in a
 * field and releasing the mouse past the edge does not close it.
 */
function closeOnBackdropClick(dialog: HTMLDialogElement): void {
  const outside = (e: MouseEvent) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  dialog.addEventListener('pointerdown', (e) => {
    pressedOutside = e.target === dialog && outside(e);
  });
  dialog.addEventListener('click', (e) => {
    if (pressedOutside && e.target === dialog && outside(e)) dialog.close();
    pressedOutside = false;
  });
}

/** A form control under its label. */
export function field(label: string, control: HTMLElement): HTMLLabelElement {
  return h('label', { class: 'field' }, h('span', {}, label), control);
}

export interface SlotFields {
  /** The Den, Začátek and Délka fields in one row. */
  element: HTMLElement;
  day: HTMLSelectElement;
  value(): Slot;
}

/** Day, start and length pickers that only offer times inside the timetable. */
export function slotFields(initial: Slot, onChange?: () => void): SlotFields {
  const day = h('select', { name: 'day' }, ...DAYS.map((d, i) => h('option', { value: i, selected: i === initial.day }, d)));
  const start = h(
    'select',
    { name: 'start' },
    ...startHours().map((hour) => h('option', { value: hour, selected: hour === initial.start }, formatHour(hour))),
  );
  const duration = h('select', { name: 'duration' });
  const fillDurations = (selected: number) => {
    const max = maxDuration(Number(start.value));
    duration.replaceChildren();
    for (let d = 1; d <= max; d++) duration.append(h('option', { value: d, selected: d === Math.min(selected, max) }, `${d} h`));
  };
  // Late starts leave less room; the chosen length comes back with an earlier one.
  let wanted = initial.duration;
  fillDurations(wanted);
  start.addEventListener('change', () => fillDurations(wanted));
  duration.addEventListener('change', () => { wanted = Number(duration.value); });
  for (const select of [day, start, duration]) select.addEventListener('change', () => onChange?.());
  return {
    element: h('div', { class: 'field-row field-row--3' }, field('Den', day), field('Začátek', start), field('Délka', duration)),
    day,
    value: () => ({ day: Number(day.value), start: Number(start.value), duration: Number(duration.value) }),
  };
}
