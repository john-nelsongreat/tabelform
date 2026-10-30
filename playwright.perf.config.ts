import { defineConfig, devices } from '@playwright/test'

const PORT = 5173

// The measurement run is kept out of playwright.config.ts on purpose: `npm run test:e2e` must
// stay a fast assertion suite, and this spec prints numbers instead of asserting on them.
export default defineConfig({
  testDir: './e2e-perf',
  // The default pattern only sees *.spec.ts / *.test.ts; this run is named *.perf.ts.
  testMatch: '**/*.perf.ts',
  timeout: 300_000,
  expect: { timeout: 60_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: `npm run dev -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
})
