import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;
const BASE = '/Jadernacky-Rozvrh/';

/** Browser tests of the production build. Run `npm run build` first; see README. */
export default defineConfig({
  testDir: 'e2e',
  // Everything the tests write stays in ignored folders of this checkout.
  outputDir: '.cache/e2e',
  fullyParallel: true,
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? 'github' : 'list',
  timeout: 20_000,
  use: { baseURL: `http://localhost:${PORT}${BASE}`, locale: 'cs-CZ', timezoneId: 'Europe/Prague', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 720 } } },
    { name: 'phone', use: devices['Pixel 7'], grep: /@phone/ },
  ],
  webServer: {
    command: `npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}${BASE}`,
    reuseExistingServer: false,
  },
});
