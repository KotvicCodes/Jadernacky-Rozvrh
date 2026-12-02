// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { createWorker, OEM, PSM } from 'tesseract.js';
import { createOcrReader } from '../src/import/ocr-reader';
import { dominantColor, inkBounds, luma, pixel, prepareForOcr, type Raster } from '../src/import/raster';
import { readRegion } from '../src/import/recognize';

/**
 * Title areas of two lessons as `npm run preprocess-fjfi` renders the official
 * PDFs (3200 px wide, template scale 4): black text with a white outline.
 * Counting the outline as ink made OCR read YDIM1 as "D" and UOP as "0".
 */
const TITLES = [
  { file: 'title-YDIM1', expected: 'YDIM1', department: '01' },
  { file: 'title-UOP', expected: 'UOP', department: '01' },
];
const SCALE = 4;

function fixture(name: string): Raster {
  const png = PNG.sync.read(readFileSync(join(process.cwd(), 'tests/fixtures', `${name}.png`)));
  return { width: png.width, height: png.height, data: png.data };
}

describe('outlined title crops', () => {
  it.each(TITLES)('keeps only the black letters of $expected, not their white outline', ({ file }) => {
    const r = fixture(file);
    const bg = dominantColor(r, { x: 0, y: 0, w: r.width, h: r.height });
    const text = inkBounds(r, { x: 0, y: 0, w: r.width, h: r.height }, SCALE)!;
    // Scale 1 without a margin maps every output pixel to the same source pixel.
    const out = prepareForOcr(r, text, 1, bg, 0);
    let outline = 0;
    let letters = 0;
    for (let y = 0; y < text.h; y++) {
      for (let x = 0; x < text.w; x++) {
        const source = luma(pixel(r, text.x + x, text.y + y));
        const value = out.data[(y * out.width + x) * 4]!;
        if (source > 245) {
          outline++;
          expect(value).toBe(255);
        } else if (source < 40) {
          letters++;
          expect(value).toBeLessThan(40);
        }
      }
    }
    expect(outline).toBeGreaterThan(500);
    expect(letters).toBeGreaterThan(500);
  });
});

// The deploy workflow caches the OCR model before running the tests; without it, this is skipped
// rather than downloading the model.
const MODEL = join(process.cwd(), '.cache', 'fjfi', 'tesseract');
const hasModel = existsSync(join(MODEL, 'eng.traineddata'));

describe.skipIf(!hasModel)('title OCR with the deploy model', () => {
  it('reads the outlined titles YDIM1 and UOP', async () => {
    const worker = await createWorker('eng', OEM.LSTM_ONLY, { cachePath: MODEL });
    try {
      const read = createOcrReader(worker, PSM);
      const engine = {
        read: (image: Raster, kind: Parameters<typeof read>[1]) => {
          const png = new PNG({ width: image.width, height: image.height });
          png.data = Buffer.from(image.data);
          return read(PNG.sync.write(png), kind);
        },
      };
      for (const { file, expected, department } of TITLES) {
        const r = fixture(file);
        expect(await readRegion(r, { x: 0, y: 0, w: r.width, h: r.height }, SCALE, engine, 'title', department)).toBe(expected);
      }
    } finally {
      await worker.terminate();
    }
  }, 120_000);
});
