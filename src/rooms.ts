/**
 * "Volné učebny": which FJFI rooms have no regular lesson at a given weekly
 * time, judged from the official room timetables and every program timetable.
 * Program timetables alone are not enough: the room timetables also have
 * courses missing from them. One-off bookings (exams, events) are not
 * published, so "free" means only "nothing on the official timetables".
 */
import { DAYS, FIRST_HOUR, LAST_HOUR } from './config';
import { KNOWN_ROOM_DETAILS, type KnownRoom } from './import/known-names';
import type { RoomTimetable } from './import/official-data';
import type { Lesson, LessonDraft } from './model';
import { overlaps, subjectKey, type CatalogTimetable } from './replacements';

export type { KnownRoom };

type Slot = Pick<LessonDraft, 'day' | 'start' | 'duration'>;

/**
 * Rooms the finder offers: FJFI rooms in Prague. The Děčín timetables are
 * not in the catalogue, so their rooms would always look free.
 */
export const FINDER_ROOMS: readonly KnownRoom[] = KNOWN_ROOM_DETAILS.filter((room) => !/děčín/i.test(room.building));

/** A lesson that occupies a room, merged when several timetables share it. */
export interface RoomUse {
  start: number;
  duration: number;
  subject: string;
  lecturer: string;
  /** Program timetables it is on, by abbreviation ("JCF1"), in catalogue order; none when only the room's timetable has it. */
  sources: string[];
}

export interface BusyRoom {
  room: KnownRoom;
  /** Overlapping lessons, by start time. */
  uses: RoomUse[];
}

export interface RoomSearch {
  /** Rooms with no overlapping lesson, in the classroom list's order. */
  free: KnownRoom[];
  busy: BusyRoom[];
}

/** Room code used for matching: case, spaces, dots and dashes ignored ("t 209" = "T-209"). */
export function roomKey(code: string): string {
  return code.normalize('NFC').replace(/[\s.\-–]+/g, '').toLowerCase();
}

/** Every reading of a lesson's room field that could name a room: "T-105, T-115" names two. */
function roomKeys(field: string): Set<string> {
  const keys = new Set<string>();
  for (const part of field.split(/[,;/+]/)) {
    keys.add(roomKey(part));
    for (const word of part.split(/\s+/)) keys.add(roomKey(word));
  }
  keys.delete('');
  return keys;
}

/**
 * Splits `rooms` into free and busy for `slot`. A room is busy when anything
 * on its own timetable, or any program's lesson held in it, overlaps any part
 * of the slot. Everything on a room's timetable counts, even when it prints
 * another room ("různé").
 */
export function findFreeRooms(
  slot: Slot,
  catalog: readonly CatalogTimetable[],
  roomTimetables: readonly RoomTimetable[],
  rooms: readonly KnownRoom[] = FINDER_ROOMS,
): RoomSearch {
  const byKey = new Map(rooms.map((room) => [roomKey(room.code), room]));
  const uses = new Map<KnownRoom, Map<string, RoomUse>>();
  const addUse = (key: string, lesson: LessonDraft, source?: string) => {
    const room = byKey.get(key);
    if (!room) return;
    let list = uses.get(room);
    if (!list) uses.set(room, (list = new Map()));
    // Not by lecturer: the room's and the programs' copies of a lesson are read separately and may differ.
    const id = [lesson.start, lesson.duration, subjectKey(lesson.subject)].join('|');
    let use = list.get(id);
    if (!use) list.set(id, (use = { start: lesson.start, duration: lesson.duration, subject: lesson.subject, lecturer: lesson.lecturer, sources: [] }));
    if (source && !use.sources.includes(source)) use.sources.push(source);
  };
  for (const { code, lessons } of roomTimetables) {
    for (const lesson of lessons) if (overlaps(lesson, slot)) addUse(roomKey(code), lesson);
  }
  for (const timetable of catalog) {
    for (const lesson of timetable.lessons) {
      if (!overlaps(lesson, slot)) continue;
      for (const key of roomKeys(lesson.room)) addUse(key, lesson, timetable.short);
    }
  }
  return {
    free: rooms.filter((room) => !uses.has(room)),
    busy: rooms.flatMap((room) => {
      const list = uses.get(room);
      return list ? [{ room, uses: [...list.values()].sort((a, b) => a.start - b.start || a.subject.localeCompare(b.subject, 'cs')) }] : [];
    }),
  };
}

/** Hours in a usual teaching block: 8:00–10:00, 10:00–12:00 and so on. */
const BLOCK_HOURS = 2;

/**
 * Time the dialog opens with: the two-hour block in progress, by the device's
 * clock (9:30 gives 8:00–10:00). Outside teaching hours it is the next block,
 * so evenings and weekends lead to 8:00 on the next weekday.
 */
export function currentSlot(now: Date): Slot {
  const duration = BLOCK_HOURS;
  const day = (now.getDay() + 6) % 7; // Monday = 0
  const hour = now.getHours();
  if (day >= DAYS.length) return { day: 0, start: FIRST_HOUR, duration };
  if (hour >= LAST_HOUR) return { day: (day + 1) % DAYS.length, start: FIRST_HOUR, duration };
  const block = Math.max(0, Math.floor((hour - FIRST_HOUR) / BLOCK_HOURS));
  return { day, start: FIRST_HOUR + block * BLOCK_HOURS, duration };
}

/** The user's own lessons at that time. */
export function ownClashes(own: readonly Lesson[], slot: Slot): Lesson[] {
  return own.filter((lesson) => overlaps(lesson, slot));
}

/**
 * The published description without the room number it repeats from the
 * code: "učebna 114" for B-114 becomes "učebna", "Aula reserva (učebna 115)"
 * for B-115 becomes "Aula reserva". Other numbers ("…, T-023") stay.
 */
export function roomDescription(room: Pick<KnownRoom, 'code' | 'description'>): string {
  const number = /\d+/.exec(room.code)?.[0];
  if (!number) return room.description;
  const repeats = (n: string) => Number(n) === Number(number);
  const text = room.description
    .replace(/\s*\((?:[^()\d]*\s)?(\d+)\)/g, (all, n: string) => (repeats(n) ? '' : all))
    .replace(/\s+(\d+)$/, (all, n: string) => (repeats(n) ? '' : all))
    .trim();
  return text || room.description;
}

/** "40 míst", "cca 20 míst"; other published forms ("20 míst, 16 PC") as they are. */
export function capacityLabel(capacity: string): string {
  const text = capacity.trim();
  return /^(cca\s*)?\d+(\s*-\s*\d+)?$/i.test(text) ? `${text} míst` : text;
}

/** Rooms grouped by building, buildings in order of their first room. */
export function groupByBuilding(rooms: readonly KnownRoom[]): Array<{ building: string; rooms: KnownRoom[] }> {
  const groups = new Map<string, KnownRoom[]>();
  for (const room of rooms) {
    const group = groups.get(room.building);
    if (group) group.push(room);
    else groups.set(room.building, [room]);
  }
  return [...groups].map(([building, list]) => ({ building, rooms: list }));
}
