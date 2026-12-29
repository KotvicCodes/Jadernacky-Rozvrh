/**
 * Loads every official timetable listed in public/fjfi/manifest.json, for
 * the lesson replacement and free-room finders. The JSON files are content-hashed, so a copy kept
 * in the browser's Cache Storage stays valid until the deploy publishes a new
 * name; entries the current manifest no longer lists are removed.
 */
import { UserError } from '../errors';
import type { CatalogTimetable } from '../replacements';
import { parseOfficialTimetable, parseRoomTimetables, type RoomTimetable } from './official-data';
import { loadManifest, manifestUrl, programShortCode, timetableLabel, type FjfiManifest } from './manifest';

export const CATALOG_CACHE = 'jaderka-rozvrh:fjfi-timetables';
const CONCURRENCY = 6;

export interface Catalog {
  generatedAt: Date;
  timetables: CatalogTimetable[];
  /** Timetables that could not be downloaded or were invalid. */
  failed: number;
}

export interface RoomCatalog extends Catalog {
  /** The official timetable of each room that has one. */
  rooms: RoomTimetable[];
}

/** Loaded timetables of this page visit, by file URL. */
const memory = new Map<string, CatalogTimetable>();
const roomMemory = new Map<string, RoomTimetable[]>();

async function openCache(): Promise<Cache | null> {
  try {
    return typeof caches === 'undefined' ? null : await caches.open(CATALOG_CACHE);
  } catch {
    return null; // Not a secure context, or storage blocked.
  }
}

async function readJson(url: string, cache: Cache | null, signal?: AbortSignal): Promise<unknown> {
  const hit = await cache?.match(url).catch(() => undefined);
  if (hit) {
    try {
      return await hit.json();
    } catch {
      await cache?.delete(url).catch(() => false);
    }
  }
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const copy = res.clone();
  const json: unknown = await res.json();
  await cache?.put(url, copy).catch(() => undefined);
  return json;
}

interface Entry {
  url: string;
  id: string;
  short: string;
  label: string;
}

function entries(manifest: FjfiManifest): Entry[] {
  const base = manifestUrl();
  return manifest.years.flatMap((year) => year.programs.flatMap((program) => program.kruhs.map((kruh) => ({
    url: new URL(kruh.file, base).href,
    id: kruh.id,
    short: programShortCode(program, kruh),
    label: timetableLabel(year, program, kruh),
  }))));
}

/**
 * Downloads (or reads from the cache) every timetable of every year.
 * `onProgress` reports finished and total counts. Throws a UserError
 * when the list itself is unavailable or no timetable loaded.
 */
export async function loadCatalog(onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<Catalog> {
  return loadTimetables(await loadManifest(signal), onProgress, signal);
}

/**
 * Like loadCatalog, plus the room timetables. Those are required: without
 * them, rooms used by lessons no program timetable has would look free.
 */
export async function loadRoomCatalog(onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<RoomCatalog> {
  const manifest = await loadManifest(signal);
  const rooms = await loadRooms(manifest, signal);
  return { ...await loadTimetables(manifest, onProgress, signal), rooms };
}

async function loadRooms(manifest: FjfiManifest, signal?: AbortSignal): Promise<RoomTimetable[]> {
  const url = manifest.rooms && new URL(manifest.rooms, manifestUrl()).href;
  const cache = await openCache();
  try {
    if (!url) throw new Error('No room timetables in the manifest');
    let rooms = roomMemory.get(url);
    if (!rooms) {
      rooms = parseRoomTimetables(await readJson(url, cache, signal));
      roomMemory.set(url, rooms);
    }
    return rooms;
  } catch {
    if (signal?.aborted) throw signal.reason;
    if (url) await cache?.delete(url).catch(() => false);
    throw new UserError('Rozvrhy učeben se nepodařilo načíst, takže nejde poznat, které jsou volné. Zkus to prosím znovu.');
  }
}

async function loadTimetables(manifest: FjfiManifest, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<Catalog> {
  const list = entries(manifest);
  const cache = await openCache();
  const timetables: (CatalogTimetable | null)[] = new Array(list.length).fill(null);
  let done = 0;
  let next = 0;
  onProgress?.(0, list.length);

  const worker = async () => {
    while (next < list.length) {
      const index = next++;
      const entry = list[index]!;
      try {
        let timetable = memory.get(entry.url);
        if (!timetable) {
          const data = parseOfficialTimetable(await readJson(entry.url, cache, signal), entry.id);
          timetable = { id: entry.id, short: entry.short, label: entry.label, lessons: data.lessons };
          memory.set(entry.url, timetable);
        }
        timetables[index] = timetable;
      } catch {
        if (signal?.aborted) throw signal.reason;
        await cache?.delete(entry.url).catch(() => false);
      }
      onProgress?.(++done, list.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, list.length) }, worker));
  if (signal?.aborted) throw signal.reason;

  const loaded = timetables.filter((t): t is CatalogTimetable => t !== null);
  if (!loaded.length) throw new UserError('Rozvrhy z webu FJFI se nepodařilo stáhnout. Zkontroluj připojení k internetu a zkus to znovu.');
  const keep = list.map((e) => e.url);
  if (manifest.rooms) keep.push(new URL(manifest.rooms, manifestUrl()).href);
  void pruneCache(cache, new Set(keep));
  return { generatedAt: manifest.generatedAt, timetables: loaded, failed: list.length - loaded.length };
}

async function pruneCache(cache: Cache | null, keep: Set<string>): Promise<void> {
  if (!cache) return;
  try {
    for (const request of await cache.keys()) {
      if (!keep.has(request.url)) await cache.delete(request);
    }
  } catch {
    // Best effort: a stale entry only takes a little space.
  }
}
