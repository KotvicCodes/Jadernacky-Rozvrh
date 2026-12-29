import { applyCorrections } from './corrections';
import { createSchedule, normalizeSchedule, type Schedule } from './model';

const STORAGE_KEY = 'jaderka-rozvrh:v1';

export interface AppState {
  schedules: Schedule[];
  activeId: string;
}

export function initialState(): AppState {
  const schedule = createSchedule();
  return { schedules: [schedule], activeId: schedule.id };
}

/** Parses stored state, dropping anything malformed. Starts over with an empty timetable when nothing is left. */
export function parseState(raw: string | null): AppState {
  return (raw && readState(raw)) || initialState();
}

/** Parses stored state, dropping anything malformed; null when no timetable is left. */
function readState(raw: string): AppState | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const obj = data as Record<string, unknown>;
  const schedules = Array.isArray(obj.schedules)
    ? obj.schedules.map(normalizeSchedule).filter((s): s is Schedule => s !== null)
      // Codes misread in earlier official data are fixed when saved timetables load.
      .map((s) => ({ ...s, lessons: applyCorrections(s.lessons) }))
    : [];
  if (schedules.length === 0) return null;
  const activeId =
    typeof obj.activeId === 'string' && schedules.some((s) => s.id === obj.activeId)
      ? obj.activeId
      : schedules[0]!.id;
  return { schedules, activeId };
}

export function loadState(storage: Storage | undefined = safeStorage()): AppState {
  if (!storage) return initialState();
  try {
    return parseState(storage.getItem(STORAGE_KEY));
  } catch {
    return initialState();
  }
}

/** Persists state; returns false when the browser refuses (private mode, quota). */
export function saveState(state: AppState, storage: Storage | undefined = safeStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

/** Whether this browser holds saved timetables, that is, whether the user has worked here before. */
export function hasSavedState(storage: Storage | undefined = safeStorage()): boolean {
  try {
    return Boolean(storage?.getItem(STORAGE_KEY));
  } catch {
    return false;
  }
}

/** The saved state as this browser tab knows it, and changes other tabs made to it. */
export class SavedState {
  /** What the storage held when this tab last read or wrote it. */
  private known: string | null = null;

  constructor(private readonly storage: Storage | undefined = safeStorage()) {}

  load(): AppState {
    this.known = this.read();
    return parseState(this.known);
  }

  /** Persists state; returns false when the browser refuses (private mode, quota). */
  save(state: AppState): boolean {
    const ok = saveState(state, this.storage);
    // What was written, not what is there now: another tab may already have saved again.
    if (ok) this.known = JSON.stringify(state);
    return ok;
  }

  /** What another tab saved since this one last read or wrote; null when nothing did, or it was cleared or damaged. */
  external(): AppState | null {
    const raw = this.read();
    if (raw === null || raw === this.known) return null;
    this.known = raw;
    return readState(raw);
  }

  private read(): string | null {
    try {
      return this.storage?.getItem(STORAGE_KEY) ?? null;
    } catch {
      return null;
    }
  }
}

function safeStorage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}
