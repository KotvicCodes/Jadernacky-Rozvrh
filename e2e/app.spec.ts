import { readFile } from 'node:fs/promises';
import { expect, test as base, type Page } from '@playwright/test';

/** Official timetables served to the app instead of the ones a deployment generates. */
const lesson = (day: number, start: number, subject: string, room: string) => ({ day, start, duration: 2, subject, room, lecturer: 'I. Jex', color: 'green' });
const FJFI: Record<string, unknown> = {
  'manifest.json': {
    version: 2, generatedAt: '2026-12-01T05:00:00Z', source: 'https://rozvrh.fjfi.cvut.cz/', rooms: 'rooms-1.json',
    years: [{ id: 'bs1', label: '1. ročník Bc.', programs: [{ code: 'JCF', name: 'Jaderná a částicová fyzika', kruhs: [
      { kruh: 1, id: 'Bc1JCF1', file: 'Bc1JCF1-1.json' }, { kruh: 2, id: 'Bc1JCF2', file: 'Bc1JCF2-1.json' },
    ] }] }],
  },
  'Bc1JCF1-1.json': { version: 1, id: 'Bc1JCF1', specId: 'JCF1', lessons: [lesson(0, 8, 'MAN1cv', 'T-201'), lesson(1, 10, 'LAL1', 'B-103')] },
  'Bc1JCF2-1.json': { version: 1, id: 'Bc1JCF2', specId: 'JCF2', lessons: [lesson(2, 12, 'MAN1cv', 'T-201')] },
  'rooms-1.json': { version: 1, rooms: [{ code: 'T-201', lessons: [lesson(0, 8, 'MAN1cv', 'T-201')] }] },
};

const test = base.extend<{ page: Page }>({
  page: async ({ page, baseURL }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    // Nothing may leave this computer: only the app itself and the timetables above are served.
    await page.context().route((url) => !url.href.startsWith(baseURL!) && url.protocol.startsWith('http'), (route) => route.abort());
    await page.context().route('**/fjfi/*.json', (route) => {
      const data = FJFI[new URL(route.request().url()).pathname.split('/').pop()!];
      return data ? route.fulfill({ json: data }) : route.fulfill({ status: 404 });
    });
    await page.goto('./');
    await use(page);
    expect(errors).toEqual([]);
  },
});

const tabs = (page: Page) => page.getByRole('tab');
const titles = (page: Page) => page.locator('.lesson-title');
const status = (page: Page) => page.locator('.status-line .status');

async function addLesson(page: Page, subject: string, slot = 0): Promise<void> {
  await page.locator('.slot').nth(slot).click();
  await page.getByLabel('Předmět').fill(subject);
  await page.getByRole('button', { name: 'Uložit' }).click();
  await expect(titles(page).filter({ hasText: subject })).toBeVisible();
}

test('adds, edits, deletes and restores a lesson, and keeps it after a reload @phone', async ({ page }) => {
  await addLesson(page, 'MAN');
  await expect(page.locator('.lesson')).toBeFocused();
  await page.locator('.lesson').click();
  await page.getByLabel('Předmět').fill('MAN2');
  await page.getByRole('button', { name: 'Uložit' }).click();
  await expect(titles(page)).toHaveText(['MAN2']);
  await expect(page.locator('.lesson')).toBeFocused();

  await page.locator('.lesson').click();
  await page.getByRole('button', { name: 'Smazat' }).click();
  await expect(titles(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Vrátit' }).click();
  await page.reload();
  await expect(titles(page)).toHaveText(['MAN2']);
});

test('drags a lesson to another day and off the timetable', async ({ page }) => {
  await addLesson(page, 'MAN');
  const drag = async (x: number, y: number) => {
    const box = (await page.locator('.lesson').boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 8 });
    await page.mouse.up();
  };
  const target = (await page.locator('.slot[data-day="2"][data-hour="12"]').boundingBox())!;
  await drag(target.x + 10, target.y + 10);
  await expect(page.locator('.lesson')).toHaveAttribute('title', /Středa 12:00–14:00/);
  await drag(1260, 300);
  await expect(page.locator('.lesson')).toHaveCount(0);
  await expect(status(page)).toHaveText('Smazáno: MAN');
});

test('a click that ends renaming or typing an ID still counts', async ({ page }) => {
  await tabs(page).first().dblclick();
  await page.getByLabel('Název rozvrhu').fill('ZS 2026');
  await page.getByRole('button', { name: 'Nový rozvrh' }).click();
  await expect(tabs(page)).toHaveText(['ZS 2026', 'Rozvrh 2']);
  // A much shorter name pulls "+" away from under the pointer, but not before the click.
  const width = async () => (await tabs(page).first().boundingBox())!.width;
  const before = await width();
  await tabs(page).first().dblclick();
  await page.getByLabel('Název rozvrhu').fill('Z');
  await page.getByRole('button', { name: 'Nový rozvrh' }).click();
  await expect(tabs(page)).toHaveText(['Z', 'Rozvrh 2', 'Rozvrh 3']);
  expect(await width()).toBeLessThan(before - 10);

  await page.locator('.corner-edit').click();
  await page.getByRole('textbox', { name: 'ID rozvrhu' }).fill('jcf1');
  await page.locator('.slot').nth(5).click();
  await expect(page.getByRole('dialog', { name: 'Přidat hodinu' })).toBeVisible();
  await expect(page.locator('.corner-edit')).toHaveText('JCF1');
});

test('programs can be browsed with the arrow keys', async ({ page }) => {
  const obor = page.getByLabel('Obor');
  await obor.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  await expect(obor).toBeFocused();
  expect(await obor.evaluate((select: HTMLSelectElement) => select.selectedIndex)).toBe(3);
});

test('two browser tabs do not overwrite each other', async ({ page, context }) => {
  const second = await context.newPage();
  await second.goto('./');
  await addLesson(page, 'FIRST');
  await expect(titles(second)).toHaveText(['FIRST']);
  await addLesson(second, 'SECOND', 20);
  await expect(titles(page)).toHaveText(['FIRST', 'SECOND']);
  await page.reload();
  await expect(titles(page)).toHaveText(['FIRST', 'SECOND']);
});

for (const kind of ['PDF', 'PNG'] as const) {
  test(`a ${kind} export can be imported back`, async ({ page }) => {
    await addLesson(page, 'Čeština');
    await page.getByRole('button', { name: 'Stáhnout' }).click();
    const downloading = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: kind }).click();
    const download = await downloading;
    await expect(status(page)).toHaveText(`${kind} staženo.`);
    await page.locator('input[type=file]').setInputFiles({
      name: download.suggestedFilename(), mimeType: kind === 'PDF' ? 'application/pdf' : 'image/png', buffer: await readFile(await download.path()),
    });
    await expect(status(page)).toHaveText('Importováno: 1 hodina.');
    await expect(tabs(page)).toHaveCount(2);
    await expect(titles(page)).toHaveText(['Čeština']);
  });
}

test('says in Czech why a file cannot be imported', async ({ page }) => {
  const choose = (name: string, mimeType: string, buffer: Buffer) => page.locator('input[type=file]').setInputFiles({ name, mimeType, buffer });
  await choose('x.pdf', 'application/pdf', Buffer.from('%PDF-1.4 broken'));
  await expect(status(page)).toHaveText(/^PDF se nepodařilo otevřít/);
  await choose('x.png', 'image/png', Buffer.from('not a picture'));
  await expect(status(page)).toHaveText(/^Obrázek se nepodařilo otevřít/);
  await choose('x.png', 'image/png', await readFile('tests/fixtures/title-UOP.png'));
  await expect(status(page)).toHaveText(/nepodařilo najít rozvrh/);
});

test('imports an official timetable and finds a replacement lesson', async ({ page }) => {
  await page.getByRole('button', { name: 'Importovat' }).click();
  await page.getByRole('menuitem', { name: 'Z webu FJFI' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Importovat' }).click();
  await expect(titles(page)).toHaveText(['MAN1cv', 'LAL1']);
  await page.getByRole('button', { name: 'Nahradit hodinu' }).click();
  await page.getByRole('button', { name: 'Hledat náhradu' }).click();
  await expect(page.locator('.alt--free')).toHaveCount(1);
  await page.locator('.alt--free').click();
  await expect(page.locator('.finder-item[aria-pressed=true]')).toContainText('JCF2');
  await page.keyboard.press('Escape');
  await expect(page.locator('.finder-panel')).toHaveCount(0);
});

test('Volné učebny scrolls as one page with its button in view @phone', async ({ page }) => {
  await page.getByRole('button', { name: 'Volné učebny' }).click();
  const dialog = page.getByRole('dialog', { name: 'Volné učebny' });
  await dialog.getByLabel('Den').selectOption('0');
  await dialog.getByLabel('Začátek').selectOption('8');
  await dialog.getByText(/obsazená učebna/).click();
  await expect(dialog.locator('.rooms-busy-list')).toContainText('T-201');
  const scrollers = await dialog.evaluate((el) => [el, ...el.querySelectorAll('*')]
    .filter((e) => e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)).map((e) => e.tagName));
  expect(scrollers).toEqual(['DIALOG']);
  await expect(dialog.getByRole('button', { name: 'Zavřít' })).toBeInViewport({ ratio: 1 });
  await dialog.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(dialog.locator('.rooms-busy-list li').last()).toBeInViewport({ ratio: 1 });
});

test('tells a returning user what is new, once @phone', async ({ page }) => {
  const news = page.getByRole('dialog', { name: 'Co je nového' });
  // A first visit has no news, and neither has the next one.
  await expect(news).toHaveCount(0);
  await addLesson(page, 'MAN');
  await page.reload();
  await expect(titles(page)).toHaveText(['MAN']);
  await expect(news).toHaveCount(0);

  // As left by a version from before the popup.
  await page.evaluate(() => localStorage.removeItem('jaderka-rozvrh:news-seen'));
  await page.reload();
  await expect(news.getByRole('listitem').first()).toBeInViewport({ ratio: 1 });
  await expect(news.getByRole('button', { name: 'Rozumím' })).toBeInViewport({ ratio: 1 });
  await news.getByRole('button', { name: 'Rozumím' }).click();
  await expect(news).toHaveCount(0);
  await expect(titles(page)).toHaveText(['MAN']);
  await page.reload();
  await expect(titles(page)).toHaveText(['MAN']);
  await expect(news).toHaveCount(0);
});

test('news too long for the window opens at the top', async ({ page }) => {
  await addLesson(page, 'MAN');
  await page.evaluate(() => localStorage.removeItem('jaderka-rozvrh:news-seen'));
  await page.setViewportSize({ width: 400, height: 300 });
  await page.reload();
  const news = page.getByRole('dialog', { name: 'Co je nového' });
  await expect(news.getByRole('heading')).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(news).toHaveCount(0);
});

test('the whole week fits a phone @phone', async ({ page }) => {
  const { page: pageWidth, board } = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    board: document.querySelector('.board-scroll')!.scrollWidth - document.querySelector('.board-scroll')!.clientWidth,
  }));
  expect(pageWidth).toBeLessThanOrEqual(0);
  expect(board).toBeLessThanOrEqual(1);
});
