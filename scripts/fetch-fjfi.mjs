#!/usr/bin/env node
/**
 * Mirrors the official bachelor/master student timetables and the room
 * timetables (for "Volné učebny") of rozvrh.fjfi.cvut.cz into
 * .cache/fjfi/source/ for build-time recognition. preprocess-fjfi.mjs publishes
 * validated JSON for the "Importovat z webu FJFI" dialog. Source PDFs are not
 * copied into the deployed website.
 *
 *   npm run fetch-fjfi                    # manifest.json + one PDF per kruh and room
 *   npm run sync-fjfi                     # also refresh bachelor program choices
 *   npm run fetch-fjfi -- --check-programs # only compare src/config.ts PROGRAMS with the site
 *
 * The degree-year pages are read from the site's navigation, so new years and
 * programs appear without changes here. Exits non-zero when the pages
 * cannot be parsed or nothing is found, so a redesign fails the deploy
 * instead of publishing an empty list.
 *
 * Downloads are sequential and conditional (ETag / Last-Modified from the
 * previous manifest), so a run with a restored cache transfers almost
 * nothing when the timetables have not changed.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { get } from './fjfi-fetch.mjs';
import { parseRooms, updateProgramSource } from './fjfi-metadata.mjs';
import { MANIFEST_VERSION, SITE, bachelorCodes, buildYears, configProgramCodes, parseNav, parsePage, parseRoomPage, programDrift, isDegreeYear } from './fjfi-site.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = join(ROOT, '.cache', 'fjfi', 'source');
const SAFE_FILE = /^[A-Za-z0-9_-]+\.(pdf|png)$/;
// PDFs OCR much better than the PNGs. They remain in the build cache.
const PREFER = process.env.FJFI_FORMAT === 'png' ? 'png' : 'pdf';

const checkOnly = process.argv.includes('--check-programs');
const updatePrograms = process.argv.includes('--update-programs');

class FatalError extends Error {}

async function text(url) {
  return (await get(url)).data.toString('utf8');
}

async function crawl() {
  const nav = parseNav(await text(`${SITE}/`)).filter((page) => isDegreeYear(page.title));
  if (!nav.length) throw new FatalError('No bachelor/master timetable pages found in the site navigation (redesign?).');
  const pages = [];
  for (const page of nav) {
    const entries = parsePage(await text(`${SITE}/rozvrh/studenti/${page.slug}`));
    console.log(`${page.slug.padEnd(12)} ${String(entries.length).padStart(3)} timetables  ${page.title}`);
    if (!entries.length && /ročník/i.test(page.title)) {
      throw new FatalError(`No timetables found on /rozvrh/studenti/${page.slug} (redesign?).`);
    }
    pages.push({ ...page, entries });
  }
  const years = buildYears(pages, (entry) => {
    const url = (PREFER === 'pdf' ? entry.pdf ?? entry.png : entry.png ?? entry.pdf) ?? null;
    if (!url) return null;
    const file = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
    if (!SAFE_FILE.test(file)) {
      console.warn(`  skipping ${entry.id}: unexpected file name ${file}`);
      return null;
    }
    return { file, url };
  });
  const count = years.reduce((n, y) => n + y.programs.reduce((m, p) => m + p.kruhs.length, 0), 0);
  if (!count) throw new FatalError('No timetables found on any page (redesign?).');
  return { years, count };
}

/** Timetables of the rooms "Volné učebny" offers: FJFI rooms (with a KOS code) outside Děčín. */
async function crawlRooms() {
  const offered = new Set(parseRooms(await text(`${SITE}/seznam-uceben`))
    .filter((room) => room.kos && !/děčín/i.test(room.building))
    .map((room) => room.code));
  const rooms = parseRoomPage(await text(`${SITE}/rozvrh/ucebny`))
    .filter((room) => offered.has(room.code))
    .map(({ code, pdf, png }) => {
      const url = PREFER === 'pdf' ? pdf ?? png : png ?? pdf;
      const file = `room-${decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '')}`;
      // Leaving a room out would make it look free, so stop instead.
      if (!SAFE_FILE.test(file)) throw new FatalError(`Unexpected room timetable file name: ${file}`);
      return { code, file, url };
    });
  if (!rooms.length) throw new FatalError('No timetables found for the offered rooms (redesign?).');
  const published = new Set(rooms.map((room) => room.code));
  const missing = [...offered].filter((code) => !published.has(code));
  console.log(`ucebny       ${String(rooms.length).padStart(3)} timetables  Rooms${missing.length ? ` (none published for ${missing.join(', ')})` : ''}`);
  return rooms;
}

/** Every file entry of a manifest: one per kruh and one per room. */
function manifestFiles({ years, rooms }) {
  return [...(years ?? []).flatMap((y) => (y.programs ?? []).flatMap((p) => p.kruhs ?? [])), ...(rooms ?? [])];
}

function checkPrograms(years) {
  const app = configProgramCodes(readFileSync(join(ROOT, 'src', 'config.ts'), 'utf8'));
  const site = bachelorCodes(years);
  if (!site.length) throw new FatalError('No bachelor programs found on the site (redesign?).');
  const { added, removed } = programDrift(app, site);
  if (!added.length && !removed.length) {
    console.log(`\nPROGRAMS in src/config.ts match the ${site.length} bachelor programs on the website.`);
    return true;
  }
  const names = new Map(years.flatMap((y) => y.programs.map((p) => [p.code, p.name])));
  console.error('\nPROGRAMS in src/config.ts no longer match the bachelor programs on the website:');
  for (const c of added) console.error(`  + ${c}  (${names.get(c) ?? '?'}) — on the website, missing in the app`);
  for (const c of removed) console.error(`  - ${c}  — in the app, no longer on the website`);
  console.error('Update PROGRAMS in src/config.ts.');
  return false;
}

function previousFiles() {
  try {
    const old = JSON.parse(readFileSync(join(OUT, 'manifest.json'), 'utf8'));
    return new Map(manifestFiles(old).map((entry) => [entry.file, entry]));
  } catch {
    return new Map();
  }
}

const MAGIC = { pdf: '%PDF', png: '\x89PNG' };

async function download(files) {
  mkdirSync(OUT, { recursive: true });
  const old = previousFiles();
  let bytes = 0;
  let fetched = 0;
  let unchanged = 0;
  for (const k of files) {
    const path = join(OUT, k.file);
    const prev = old.get(k.file);
    const cached = prev && existsSync(path) && statSync(path).size === prev.size;
    const headers = {};
    if (cached && prev.etag) headers['If-None-Match'] = prev.etag;
    if (cached && prev.lastModified) headers['If-Modified-Since'] = prev.lastModified;
    const res = await get(k.url, headers);
    if (res.status === 304 && cached) {
      Object.assign(k, { size: prev.size, etag: prev.etag ?? null, lastModified: prev.lastModified ?? null });
      unchanged++;
    } else {
      const data = res.data;
      const ext = k.file.slice(-3);
      if (data.subarray(0, 4).toString('latin1') !== MAGIC[ext]) throw new FatalError(`${k.url}: not a ${ext.toUpperCase()} file`);
      writeFileSync(path, data);
      Object.assign(k, { size: data.length, etag: res.headers.get('etag'), lastModified: res.headers.get('last-modified') });
      fetched++;
    }
    bytes += k.size;
  }
  // Drop timetables that are no longer on the website.
  const keep = new Set(files.map((k) => k.file));
  for (const name of readdirSync(OUT)) {
    if (SAFE_FILE.test(name) && !keep.has(name)) rmSync(join(OUT, name));
  }
  return { bytes, fetched, unchanged };
}

try {
  const { years, count } = await crawl();
  if (checkOnly) {
    process.exitCode = checkPrograms(years) ? 0 : 1;
  } else {
    const rooms = await crawlRooms();
    const { bytes, fetched, unchanged } = await download(manifestFiles({ years, rooms }));
    const manifest = {
      version: MANIFEST_VERSION,
      generatedAt: new Date().toISOString(),
      source: `${SITE}/rozvrh/studenti/`,
      years,
      rooms,
    };
    const tmp = join(OUT, 'manifest.json.tmp');
    writeFileSync(tmp, `${JSON.stringify(manifest, null, 2)}\n`);
    renameSync(tmp, join(OUT, 'manifest.json'));
    if (updatePrograms) {
      const config = join(ROOT, 'src', 'config.ts');
      writeFileSync(config, updateProgramSource(readFileSync(config, 'utf8'), years));
      if (!checkPrograms(years)) throw new FatalError('Program choices did not sync correctly.');
    }
    const programs = years.reduce((n, y) => n + y.programs.length, 0);
    console.log(
      `\n${years.length} years, ${programs} programs, ${count} timetables, ${rooms.length} room timetables (${(bytes / 1e6).toFixed(1)} MB; ${fetched} downloaded, ${unchanged} unchanged) → .cache/fjfi/source/`,
    );
  }
} catch (err) {
  console.error(`\nfetch-fjfi: ${err instanceof FatalError ? err.message : err.stack ?? err}`);
  process.exitCode = 1;
}
