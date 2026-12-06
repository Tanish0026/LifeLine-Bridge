import { defineConfig, devices } from '@playwright/test';

/**
 * One end-to-end journey against the real server and the built SPA.
 *
 * The web server is the project's own entrypoint (`scripts/e2e-server.ts`) on a
 * dedicated port with a throwaway database, so the run cannot read or write the
 * developer's data and needs no cloud credentials.
 */
export default defineConfig({
  testDir: './e2e',
  // `.e2e.ts` keeps these out of `bun test`, which owns the *.test/*.spec files.
  testMatch: '**/*.e2e.ts',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? 'line' : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4317',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'bun run build && bun run e2e:serve',
    url: 'http://127.0.0.1:4317/api/health',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
