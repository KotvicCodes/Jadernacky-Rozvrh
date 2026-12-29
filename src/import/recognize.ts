import { normalizeLesson, type Lesson } from '../model';
import { PALETTE } from '../config';
import { courseMatcher, type CourseMatcher } from './courses';
import { detectBlocks, detectGeometry, specIdRect, splitMetaStrip, type DetectedBlock, type Geometry } from './fjfi';
import { dominantColor, inkBounds, prepareForOcr, type Raster, type Rect } from './raster';
import { snapLecturer, snapRoom } from './snap';

export type TextKind = 'title' | 'lecturer' | 'room' | 'spec';

export interface OcrResult {
  text: string;
  /** 0–100, as reported by the OCR engine. */
  confidence: number;
}

/** Reads one line of text from a prepared (dark on white) image. */
export interface OcrEngine {
  read(image: Raster, kind: TextKind): Promise<OcrResult>;
}

export interface Recognized {
  /** Text from the top-left corner, e.g. "JCF1" or "FI_FPTF". */
  specText: string;
  lessons: Lesson[];
}

/**
 * Zoom applied to text crops (relative to the 800 px official PNG). Small
 * print is read at three zooms, too. Bold titles are read at several zooms because no
 * single zoom reads every title correctly; the reading most zooms agree on
 * wins, otherwise the most confident one.
 */
const META_SCALES = [3, 4, 6];
const TITLE_SCALES = [2, 3, 4, 6];

/** Chooses among readings of the same text: majority first, then confidence. */
export function pickReading(readings: OcrResult[]): string {
  const tally = new Map<string, { count: number; confidence: number }>();
  for (const { text, confidence } of readings) {
    const key = text.trim();
    if (!key) continue;
    const t = tally.get(key) ?? { count: 0, confidence: 0 };
    tally.set(key, { count: t.count + 1, confidence: t.confidence + confidence });
  }
  let best = '';
  let bestScore = [-1, -1];
  for (const [text, { count, confidence }] of tally) {
    // A single reading is ranked by its own confidence; agreement beats it.
    const score = [count >= 2 ? count : 1, count >= 2 ? confidence / count : confidence];
    if (score[0]! > bestScore[0]! || (score[0] === bestScore[0] && score[1]! > bestScore[1]!)) {
      best = text;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Let nearby readings agree on a known course without overriding a valid
 * winner. A known code is written as the catalogue has it ("DIM1cv", not "DiM1cv").
 */
export function pickCourseReading(readings: OcrResult[], department?: string, matcher: CourseMatcher = courseMatcher): string {
  const winner = pickReading(readings);
  if (matcher.isKnown(winner)) return matcher.canonical(winner);
  return matcher.canonical(pickReading(readings.map((reading) => ({ ...reading, text: matcher.snap(reading.text, department) }))));
}

/** Cleans OCR output for a subject code such as "MAN.rez", "JAZ.3" or "LALcv". */
export function cleanTitle(text: string): string {
  const t = text.replace(/\s+/g, '').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}.)]+$/gu, '');
  // Exercise codes end in "cv" (cvičení), which OCR often misreads.
  const code = t.replace(/^([A-Za-z0-9.]{2,})(?:[ceoa][vVyYwW]|i[eE][wW]|CV|CY)$/, '$1cv');
  // Language lessons are labelled "JAZ.3"; the tiny dot is easily lost.
  return code.replace(/^JAZ(?=\d)/i, 'JAZ.');
}

/** Cleans OCR output for a lecturer name; "--" means none. */
export function cleanLecturer(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim().replace(/^[^\p{L}]+|[^\p{L}.]+$/gu, '');
  return /^[-–—.]*$/.test(t) ? '' : t;
}

/** Cleans OCR output for a room such as "B-103" or "KLFF-121"; "--" means none. */
export function cleanRoom(text: string): string {
  let t = text.replace(/\s+/g, '').replace(/[—–]/g, '-').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  if (/^[-.]*$/.test(t)) return '';
  t = t.toUpperCase();
  // FJFI buildings are letters (B-103, T-201, KLFF-121); small print often
  // reads "B" as "8" and "T" as "1", "7" or "I".
  return t.replace(/^8(?=-)/, 'B').replace(/^[17I](?=-)/, 'T');
}

/**
 * Reads the text in one region of a timetable drawn at template scale `s`.
 * Titles and the corner ID are read at TITLE_SCALES, small print at
 * META_SCALES; a course title is matched against the lesson's department.
 */
export async function readRegion(r: Raster, rect: Rect | null, s: number, engine: OcrEngine, kind: TextKind, department?: string): Promise<string> {
  if (!rect || rect.w < 2 || rect.h < 2) return '';
  const text = inkBounds(r, rect, Math.max(1, s));
  if (!text) return '';
  // The background comes from the whole area; the tight crop is mostly text.
  const bg = dominantColor(r, rect);
  // Lecturers and rooms are snapped to the official lists before voting,
  // so near-misses at different zooms agree on the same name.
  const clean = {
    title: cleanTitle,
    spec: cleanTitle,
    lecturer: (t: string) => snapLecturer(cleanLecturer(t)),
    room: (t: string) => snapRoom(cleanRoom(t)),
  }[kind];
  const readings: OcrResult[] = [];
  for (const scale of kind === 'title' || kind === 'spec' ? TITLE_SCALES : META_SCALES) {
    const result = await engine.read(prepareForOcr(r, text, scale / s, bg), kind);
    readings.push({ text: clean(result.text), confidence: result.confidence });
  }
  return kind === 'title' ? pickCourseReading(readings, department) : pickReading(readings);
}

/** An official timetable found in an image, with its texts not read yet. */
export interface TimetableImage {
  raster: Raster;
  geometry: Geometry;
  blocks: DetectedBlock[];
}

/** Finds the grid and lessons of an official FJFI timetable, or null when the image is not one. Needs no OCR. */
export function detectTimetable(raster: Raster): TimetableImage | null {
  const geometry = detectGeometry(raster);
  if (!geometry) return null;
  const blocks = detectBlocks(raster, geometry);
  return blocks.length ? { raster, geometry, blocks } : null;
}

/** Finds and reads an official FJFI timetable. Returns null when the image is not recognised as one. */
export async function recognizeOfficial(
  raster: Raster,
  engine: OcrEngine,
  onProgress?: (done: number, total: number) => void,
): Promise<Recognized | null> {
  const image = detectTimetable(raster);
  return image && readTimetable(image, engine, onProgress);
}

/** Reads the texts of a detected timetable. */
export async function readTimetable(
  { raster: r, geometry: g, blocks }: TimetableImage,
  engine: OcrEngine,
  onProgress?: (done: number, total: number) => void,
): Promise<Recognized> {
  const read = (rect: Rect | null, kind: TextKind, department?: string) => readRegion(r, rect, g.s, engine, kind, department);

  const total = blocks.length + 1;
  let done = 0;
  const specText = cleanTitle(await read(specIdRect(g), 'spec'));
  onProgress?.(++done, total);

  const lessons: Lesson[] = [];
  for (const b of blocks) {
    const parts = splitMetaStrip(r, b.metaRect, g.s);
    const [subject, lecturer, room] = [
      cleanTitle(await read(b.titleRect, 'title', PALETTE.find((color) => color.id === b.color)?.code)),
      await read(parts.lecturer, 'lecturer'),
      await read(parts.room, 'room'),
    ];
    lessons.push(normalizeLesson({ day: b.day, start: b.start, duration: b.duration, color: b.color, subject, lecturer, room }));
    onProgress?.(++done, total);
  }
  return { specText, lessons };
}
