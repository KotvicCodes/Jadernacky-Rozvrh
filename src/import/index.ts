import { canonicalSpecId, formatSpecId, parseSpecId } from '../config';
import { EMBED_KEY, decodePayload } from '../embed';
import { UserError } from '../errors';
import { createSchedule, type Schedule } from '../model';
import { isPdf, readPdfInfoValue } from '../pdf';
import { isPng, readTextChunk } from '../png';
import { detectTimetable, readTimetable } from './recognize';

export type ImportStatus = (message: string) => void;

/**
 * Reads data embedded by our own PDF/PNG export. Such files are restored
 * exactly, without OCR.
 */
export function readEmbeddedSchedule(bytes: Uint8Array): Schedule | null {
  const payload = isPng(bytes) ? readTextChunk(bytes, EMBED_KEY) : isPdf(bytes) ? readPdfInfoValue(bytes, EMBED_KEY) : null;
  return payload ? decodePayload(payload) : null;
}

/**
 * Picks the program/kruh ID: a known program in the file name wins (official
 * files are named e.g. "Bc2FI_IPL1.png"); otherwise the text read from the
 * image's corner is used. The corner decides the kruh when it names the
 * same program, because it is what the official timetable shows: "JCF1",
 * but just "FI_IPL" for a program with one kruh, although that file is named
 * "…FI_IPL1". Known IDs come back without the year.
 */
export function guessSpecId(fileName: string, cornerText: string): string {
  const corner = parseSpecId(cornerText);
  for (const m of fileName.matchAll(/bc[1-9][a-z_]+\d*/gi)) {
    const fromName = parseSpecId(m[0]);
    if (!fromName) continue;
    const group = corner?.program === fromName.program ? corner.group : fromName.group;
    return formatSpecId(fromName.program, group);
  }
  return canonicalSpecId(cornerText);
}

export interface ImportResult {
  schedule: Schedule;
  /** True when texts were read by OCR (and may need checking). */
  usedOcr: boolean;
}

/** Waits for `step`; if it fails, says `message` instead of the library's own error. */
async function orExplain<T>(step: Promise<T>, message: string): Promise<T> {
  try {
    return await step;
  } catch {
    throw new UserError(message);
  }
}

/** Imports a schedule from a PDF or image file (our export or an official one). */
export async function importSchedule(file: Blob, fileName: string, status: ImportStatus): Promise<ImportResult> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const embedded = readEmbeddedSchedule(bytes);
  if (embedded) return { schedule: embedded, usedOcr: false };

  const { imageToRaster, pdfToRaster } = await import('./raster-browser');
  status('Načítám soubor…');
  const raster = isPdf(bytes)
    ? await orExplain(pdfToRaster(bytes), 'PDF se nepodařilo otevřít. Možná je poškozené nebo chráněné heslem.')
    : await orExplain(imageToRaster(file), 'Obrázek se nepodařilo otevřít. Možná je poškozený, nebo prohlížeč jeho formát neumí. Zkus PNG nebo JPG.');
  // Before the OCR download, which would be wasted on any other picture.
  const image = detectTimetable(raster);
  if (!image) {
    throw new UserError(
      'V souboru se nepodařilo najít rozvrh. Podporované jsou exporty z této aplikace a rozvrhy z rozvrh.fjfi.cvut.cz (PDF, PNG nebo snímek obrazovky celé tabulky).',
    );
  }

  status('Připravuji rozpoznávání textu (poprvé stahuje ~4 MB)…');
  const { createBrowserOcr } = await import('./ocr-browser');
  const ocr = await orExplain(createBrowserOcr(), 'Rozpoznávání textu se nepodařilo stáhnout. Zkontroluj připojení k internetu a zkus to znovu.');
  try {
    const result = await readTimetable(image, ocr, (done, total) => status(`Rozpoznávám text… ${done}/${total}`));
    const schedule = createSchedule(guessSpecId(fileName, result.specText));
    schedule.lessons = result.lessons;
    return { schedule, usedOcr: true };
  } finally {
    await ocr.close();
  }
}
