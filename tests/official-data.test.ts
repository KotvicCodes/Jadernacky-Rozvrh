import { describe, expect, it } from 'vitest';
import { parseOfficialTimetable, parseRoomTimetables } from '../src/import/official-data';

const lesson = { day: 0, start: 8, duration: 2, subject: 'MAN.rez', lecturer: '', room: '', color: 'green' };
const data = () => ({ version: 1, id: 'Bc1JCF1', specId: 'JCF1', lessons: [{ ...lesson }] });

describe('preprocessed official timetable validation', () => {
  it('preserves empty teacher/room fields and removes persistent IDs', () => {
    const input = { ...data(), lessons: [{ ...lesson, id: 'shared-id' }] };
    expect(parseOfficialTimetable(input, input.id).lessons).toEqual([lesson]);
  });

  it.each([
    { version: 2 }, { id: 'Bc1JCF2' }, { specId: '' }, { lessons: [] },
    { lessons: [null] }, { lessons: [{ ...lesson, subject: '' }] },
    { lessons: [{ ...lesson, day: 5 }] }, { lessons: [{ ...lesson, start: 7 }] },
    { lessons: [{ ...lesson, start: 19, duration: 2 }] },
    { lessons: [{ ...lesson, duration: 1.5 }] }, { lessons: [{ ...lesson, color: 'bogus' }] },
    { lessons: [{ ...lesson, room: null }] }, { lessons: [{ ...lesson, subject: 'X'.repeat(81) }] },
  ])('rejects malformed or mismatched data: %j', (change) => {
    expect(() => parseOfficialTimetable({ ...data(), ...change }, 'Bc1JCF1')).toThrow();
  });

  it('rejects the whole timetable when a later lesson is invalid', () => {
    expect(() => parseOfficialTimetable({ ...data(), lessons: [lesson, { ...lesson, day: -1 }] }, 'Bc1JCF1')).toThrow();
  });
});

describe('room timetables validation', () => {
  const rooms = (...list: unknown[]) => ({ version: 1, rooms: list });
  const room = { code: 'T-211', lessons: [lesson] };

  it('accepts a room without lessons and lessons without a readable title', () => {
    const list = [{ code: 'T-211', lessons: [{ ...lesson, subject: '' }] }, { code: 'KMAT-L', lessons: [] }];
    expect(parseRoomTimetables(rooms(...list))).toEqual(list);
  });

  it.each([
    [null], [{ version: 2, rooms: [room] }], [rooms()], [rooms({ code: 'T-211', lessons: [] })],
    [rooms(room, room)], [rooms(room, { code: '', lessons: [] })], [rooms(room, { code: 'T-212' })],
    [rooms(room, { code: 'T-212', lessons: [{ ...lesson, day: 5 }] })],
  ])('rejects all rooms when any of the data is invalid: %j', (value) => {
    expect(() => parseRoomTimetables(value)).toThrow();
  });
});
