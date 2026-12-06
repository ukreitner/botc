import { defineConfig, devices } from '@playwright/test';

// End-to-end tests drive the real built app (vite preview) on a phone and a
// tablet viewport. Run: npm run e2e   (npm run e2e -- --ui to debug)
const PORT = Number(process.env.E2E_PORT ?? 4321);
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  timeout: 60_000,
  expect: { timeout: 7_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}/`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'], browserName: 'chromium' } },
    { name: 'tablet', use: { viewport: { width: 1024, height: 1366 }, hasTouch: true, deviceScaleFactor: 2 } },
  ],
  webServer: {
    // CI tests the production bundle; locally the dev server picks up edits live.
    command: process.env.CI
      ? `npx vite build --logLevel error && npx vite preview --port ${PORT} --strictPort --bypass-lock`
      : `npx vite --port ${PORT} --strictPort --bypass-lock`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
