import { FIRST_HOUR, LAST_HOUR, PALETTE } from '../config';
import type { LessonDraft } from '../model';

export interface OfficialTimetable {
  version: 1;
  id: string;
  specId: string;
  lessons: LessonDraft[];
}

/** Everything the official timetable of one room lists, whatever room its lessons print. */
export interface RoomTimetable {
  /** Room code as on the classroom list, e.g. "T-211". */
  code: string;
  lessons: LessonDraft[];
}

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && value.length <= 80;

const fail = (): never => { throw new Error('Neplatná data rozvrhu z webu FJFI.'); };

function parseLesson(lesson: unknown): LessonDraft {
  if (!isObject(lesson)) return fail();
  const { day, start, duration, subject, lecturer, room, color } = lesson;
  if (typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day > 4
    || typeof start !== 'number' || !Number.isInteger(start) || start < FIRST_HOUR
    || typeof duration !== 'number' || !Number.isInteger(duration) || duration < 1 || start + duration > LAST_HOUR
    || !text(subject) || !text(lecturer) || !text(room) || typeof color !== 'string' || !PALETTE.some((p) => p.id === color)) return fail();
  return { day, start, duration, subject, lecturer, room, color };
}

/** Validate generated data strictly: malformed data must not become a partial timetable. */
export function parseOfficialTimetable(value: unknown, expectedId: string): OfficialTimetable {
  if (!isObject(value) || value.version !== 1 || value.id !== expectedId || !text(value.specId) || !value.specId.trim()
    || !Array.isArray(value.lessons) || !value.lessons.length || value.lessons.length > 500) return fail();
  const lessons = value.lessons.map(parseLesson);
  if (!lessons.some((lesson) => lesson.subject.trim())) return fail();
  return { version: 1, id: expectedId, specId: value.specId, lessons };
}

/** One room's timetable. It may be empty: some rooms have no lessons that semester. */
export function parseRoomTimetable(value: unknown): RoomTimetable {
  if (!isObject(value) || !text(value.code) || !value.code.trim() || !Array.isArray(value.lessons) || value.lessons.length > 500) return fail();
  return { code: value.code, lessons: value.lessons.map(parseLesson) };
}

/** The published file with every room. One invalid room rejects it all, as a missing one would look free. */
export function parseRoomTimetables(value: unknown): RoomTimetable[] {
  if (!isObject(value) || value.version !== 1 || !Array.isArray(value.rooms)) return fail();
  const rooms = value.rooms.map(parseRoomTimetable);
  if (new Set(rooms.map((room) => room.code)).size !== rooms.length || !rooms.some((room) => room.lessons.length)) return fail();
  return rooms;
}
