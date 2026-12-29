import { PALETTE, paletteLabel } from './config';
import { h } from './dom';
import { field, openModal, slotFields } from './modal';
import { normalizeLesson, type Lesson, type LessonDraft } from './model';

export type DialogResult =
  | { action: 'save'; lesson: Lesson }
  | { action: 'delete'; id: string }
  | { action: 'cancel' };

/**
 * Opens the add/edit lesson dialog. `existing` edits that lesson; otherwise
 * `draft` pre-fills a new one (e.g. the clicked day and hour).
 */
export function openLessonDialog(draft: LessonDraft, existing?: Lesson): Promise<DialogResult> {
  return new Promise((resolve) => {
    const initial = existing ?? draft;
    const isEdit = Boolean(existing);
    const heading = isEdit ? 'Upravit hodinu' : 'Přidat hodinu';

    const subject = h('input', { name: 'subject', required: true, maxlength: 80, autocomplete: 'off', value: initial.subject });
    const validateSubject = () => subject.setCustomValidity(subject.value.trim() ? '' : 'Vyplň název předmětu.');
    subject.addEventListener('input', validateSubject);
    const room = h('input', { name: 'room', maxlength: 80, autocomplete: 'off', value: initial.room });
    const lecturer = h('input', { name: 'lecturer', maxlength: 80, autocomplete: 'off', value: initial.lecturer });

    const time = slotFields(initial);

    const swatches = h(
      'div',
      { class: 'swatches', role: 'radiogroup', 'aria-label': 'Barva podle katedry' },
      ...PALETTE.map((c) =>
        h(
          'label',
          { class: 'swatch', title: paletteLabel(c), style: `--fill:${c.fill};--border:${c.border}` },
          h('input', { type: 'radio', name: 'color', value: c.id, checked: c.id === initial.color, 'aria-label': paletteLabel(c) }),
          h('span', { class: 'swatch-chip', 'aria-hidden': 'true' }, c.dept),
        ),
      ),
    );

    const deleteBtn = isEdit ? h('button', { type: 'button', class: 'btn btn-danger' }, 'Smazat') : null;
    const cancelBtn = h('button', { type: 'button', class: 'btn' }, 'Zrušit');

    const form = h(
      'form',
      { method: 'dialog', class: 'lesson-form' },
      h('h2', {}, heading),
      field('Předmět', subject),
      h('div', { class: 'field-row' }, field('Učebna', room), field('Vyučující', lecturer)),
      time.element,
      h('fieldset', { class: 'field' }, h('legend', {}, 'Barva (katedra)'), swatches),
      h('div', { class: 'dialog-actions' }, deleteBtn, h('span', { class: 'spacer' }), cancelBtn, h('button', { type: 'submit', class: 'btn btn-primary' }, 'Uložit')),
    );

    let result: DialogResult = { action: 'cancel' };

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      validateSubject();
      if (!form.reportValidity()) return;
      const color = form.querySelector<HTMLInputElement>('input[name="color"]:checked')?.value ?? initial.color;
      result = {
        action: 'save',
        lesson: normalizeLesson({
          id: existing?.id,
          ...time.value(),
          subject: subject.value,
          room: room.value,
          lecturer: lecturer.value,
          color,
        }),
      };
      dialog.close();
    });
    cancelBtn.addEventListener('click', () => dialog.close());
    deleteBtn?.addEventListener('click', () => {
      if (existing) result = { action: 'delete', id: existing.id };
      dialog.close();
    });
    const dialog = openModal(form, { label: heading, onClose: () => resolve(result) });
    subject.focus();
  });
}
