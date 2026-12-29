/**
 * The list of official timetables that scripts/preprocess-fjfi.mjs puts next
 * to the app (public/fjfi/manifest.json): its shape, validation and loading.
 */
import { isObject } from './official-data';

export interface FjfiKruh {
  /** Kruh number, or null when the program has a single timetable that year. */
  kruh: number | null;
  /** Official ID, e.g. "Bc1JCF2". */
  id: string;
  /** Preprocessed JSON path relative to manifest.json. */
  file: string;
}

export interface FjfiProgram {
  code: string;
  name: string;
  kruhs: FjfiKruh[];
}

export interface FjfiYear {
  id: string;
  /** Short label, e.g. "1. ročník Bc.". */
  label: string;
  programs: FjfiProgram[];
}

export interface FjfiManifest {
  generatedAt: Date;
  source: string;
  /** JSON with the room timetables for Volné učebny; null when the copy has none. */
  rooms: string | null;
  years: FjfiYear[];
}

export const MANIFEST_PATH = 'fjfi/manifest.json';
const SAFE_FILE = /^[A-Za-z0-9_-]+\.json$/;

export class ManifestError extends Error {}

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** Validates manifest.json (written by scripts/preprocess-fjfi.mjs) and keeps only the fields the dialog uses. */
export function parseManifest(json: unknown): FjfiManifest {
  const fail = (what: string): never => {
    throw new ManifestError(`Neplatný seznam rozvrhů (${what}).`);
  };
  if (!isObject(json)) return fail('není objekt');
  if (json.version !== 2) fail(`neznámá verze ${String(json.version)}`);
  const generatedAt = new Date(typeof json.generatedAt === 'string' ? json.generatedAt : NaN);
  if (Number.isNaN(generatedAt.getTime())) fail('chybí datum');
  if (!Array.isArray(json.years) || json.years.length === 0) return fail('žádné ročníky');

  const years = json.years.map((y, yi): FjfiYear => {
    if (!isObject(y) || !nonEmpty(y.id) || !nonEmpty(y.label) || !Array.isArray(y.programs) || !y.programs.length) {
      return fail(`ročník ${yi + 1}`);
    }
    const programs = y.programs.map((p, pi): FjfiProgram => {
      if (!isObject(p) || !nonEmpty(p.code) || !nonEmpty(p.name) || !Array.isArray(p.kruhs) || !p.kruhs.length) {
        return fail(`${y.label}, obor ${pi + 1}`);
      }
      const kruhs = p.kruhs.map((k): FjfiKruh => {
        if (!isObject(k) || !nonEmpty(k.id) || typeof k.file !== 'string' || !SAFE_FILE.test(k.file)) return fail(`${p.name}: soubor`);
        const kruh = k.kruh === null ? null : Number.isInteger(k.kruh) && (k.kruh as number) >= 1 ? (k.kruh as number) : fail(`${p.name}: kruh`);
        return { kruh, id: k.id, file: k.file };
      });
      if (kruhs.length > 1 && kruhs.some((k) => k.kruh === null)) fail(`${p.name}: chybí číslo kruhu`);
      if (kruhs.length === 1 && kruhs[0]!.kruh !== null) kruhs[0]!.kruh = null;
      return { code: p.code, name: p.name, kruhs };
    });
    return { id: y.id, label: y.label, programs };
  });
  const rooms = json.rooms === undefined ? null : typeof json.rooms === 'string' && SAFE_FILE.test(json.rooms) ? json.rooms : fail('učebny');
  return { generatedAt, rooms, source: typeof json.source === 'string' ? json.source : 'https://rozvrh.fjfi.cvut.cz/', years };
}

/** Program and kruh as on the timetable, without the year: "JCF2", or "FI_IPL" for a single kruh. */
export function programShortCode(program: FjfiProgram, kruh: FjfiKruh): string {
  return `${program.code}${program.kruhs.length > 1 && kruh.kruh !== null ? kruh.kruh : ''}`;
}

/** "1. ročník Bc. – Jaderná a částicová fyzika, 2. kruh" (no kruh for single-kruh programs). */
export function timetableLabel(year: FjfiYear, program: FjfiProgram, kruh: FjfiKruh): string {
  const base = `${year.label} – ${program.name}`;
  return program.kruhs.length > 1 && kruh.kruh !== null ? `${base}, ${kruh.kruh}. kruh` : base;
}

/** Short name for the timetable's tab: "1. ročník Bc. – JCF2" ("… – FI_IPL" for a single kruh). */
export function timetableShortLabel(year: FjfiYear, program: FjfiProgram, kruh: FjfiKruh): string {
  return `${year.label} – ${programShortCode(program, kruh)}`;
}

export function manifestUrl(): URL {
  return new URL(import.meta.env.BASE_URL + MANIFEST_PATH, window.location.href);
}

/** Loads and validates the manifest. Throws ManifestError with a Czech, user-facing message. */
export async function loadManifest(signal?: AbortSignal): Promise<FjfiManifest> {
  let res: Response;
  try {
    res = await fetch(manifestUrl(), { cache: 'no-cache', signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ManifestError('Seznam rozvrhů se nepodařilo načíst. Zkontroluj připojení k internetu a zkus to znovu.');
  }
  if (res.status === 404) {
    throw new ManifestError(
      import.meta.env.DEV
        ? 'Seznam rozvrhů z webu FJFI tu zatím není. Spusť npm run sync-fjfi a npm run preprocess-fjfi a obnov stránku.'
        : 'Seznam rozvrhů z webu FJFI tu zatím není. Zkus to prosím později, nebo rozvrh stáhni z rozvrh.fjfi.cvut.cz a importuj ho ze zařízení.',
    );
  }
  if (!res.ok) throw new ManifestError(`Seznam rozvrhů se nepodařilo načíst (HTTP ${res.status}).`);
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new ManifestError('Seznam rozvrhů je poškozený.');
  }
  return parseManifest(json);
}
