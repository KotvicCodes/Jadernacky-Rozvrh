/** Czech wording shared by the timetable, the dialogs and the finders. */
import { DAYS } from './config';
import { formatHour, type Slot } from './model';

export const SHORT_DAYS = ['Po', 'Út', 'St', 'Čt', 'Pá'] as const;

/** "8:00–10:00" */
export function timeRange(slot: Pick<Slot, 'start' | 'duration'>): string {
  return `${formatHour(slot.start)}–${formatHour(slot.start + slot.duration)}`;
}

/** "Pondělí 8:00–10:00", or "Po 8:00–10:00" when `short`. */
export function slotLabel(slot: Slot, short = false): string {
  return `${(short ? SHORT_DAYS : DAYS)[slot.day]} ${timeRange(slot)}`;
}

/** A count with the noun in the right form: 1 hodina, 2 hodiny, 5 hodin. */
export function countLabel(n: number, one: string, few: string, many: string): string {
  return `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : many}`;
}

/** "2 rozvrhy se nepodařilo načíst" */
export function failedLabel(n: number): string {
  return countLabel(n, 'rozvrh se nepodařilo načíst', 'rozvrhy se nepodařilo načíst', 'rozvrhů se nepodařilo načíst');
}
