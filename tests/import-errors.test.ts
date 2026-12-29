import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserError, userMessage } from '../src/errors';
import { importSchedule } from '../src/import';
import { createBrowserOcr } from '../src/import/ocr-browser';
import { imageToRaster, pdfToRaster } from '../src/import/raster-browser';
import { detectTimetable } from '../src/import/recognize';

vi.mock('../src/import/raster-browser', () => ({ imageToRaster: vi.fn(), pdfToRaster: vi.fn() }));
vi.mock('../src/import/ocr-browser', () => ({ createBrowserOcr: vi.fn() }));
vi.mock('../src/import/recognize', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/import/recognize')>()),
  detectTimetable: vi.fn(),
}));

const raster = { width: 1, height: 1, data: new Uint8Array(4) };
const importing = (content: string) => importSchedule(new Blob([content]), 'tajné jméno.pdf', () => {});

describe('failed imports', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(imageToRaster).mockResolvedValue(raster);
  });

  it('explains a broken PDF or picture in Czech instead of the library error', async () => {
    vi.mocked(pdfToRaster).mockRejectedValue(new Error('Invalid PDF structure.'));
    await expect(importing('%PDF-broken')).rejects.toThrow(/^PDF se nepodařilo otevřít/);
    vi.mocked(imageToRaster).mockRejectedValue(new Error('The source image could not be decoded.'));
    await expect(importing('nothing')).rejects.toThrow(/^Obrázek se nepodařilo otevřít/);
  });

  it('does not download the OCR engine for a picture without a timetable', async () => {
    vi.mocked(detectTimetable).mockReturnValue(null);
    await expect(importing('photo')).rejects.toThrow(/nepodařilo najít rozvrh/);
    expect(createBrowserOcr).not.toHaveBeenCalled();
  });

  it('says to check the connection when the OCR engine cannot be downloaded', async () => {
    vi.mocked(detectTimetable).mockReturnValue({ raster, geometry: { s: 1, left: 0, bottom: 0 }, blocks: [] });
    // Tesseract.js rejects with a plain string.
    vi.mocked(createBrowserOcr).mockRejectedValue('NetworkError: https://cdn.example/worker.js');
    await expect(importing('timetable')).rejects.toThrow(/^Rozpoznávání textu se nepodařilo stáhnout/);
  });

  it('shows only messages written for the user', () => {
    expect(userMessage(new UserError('Zkus to znovu.'), 'jiné')).toBe('Zkus to znovu.');
    expect(userMessage(new TypeError('Failed to fetch https://example.com/x.js'), 'Nepovedlo se.')).toBe('Nepovedlo se.');
    expect(userMessage('text', 'Nepovedlo se.')).toBe('Nepovedlo se.');
  });
});
