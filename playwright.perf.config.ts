import { defineConfig, devices } from '@playwright/test'
import { MOUNT_PATH } from './mount-path'

// PERF_TARGET=preview measures the built bundle served by `vite preview` instead of the dev
// server, so the numbers are not inflated by unminified React and Vite's dev transforms.
const IS_PREVIEW = process.env.PERF_TARGET === 'preview'
const PORT = IS_PREVIEW ? 4173 : 5173
// Vite serves both modes under the same `base`, so the mounted path is the only root here.
const ORIGIN = `http://localhost:${PORT}${MOUNT_PATH}/`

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
    baseURL: ORIGIN,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: IS_PREVIEW
      ? `npm run build && npm run preview -- --port ${PORT} --strictPort`
      : `npm run dev -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    // A preview measurement must run against the bundle this command just built. Reusing a
    // server that happens to answer on the port could measure stale or unrelated output.
    reuseExistingServer: IS_PREVIEW ? false : !process.env.CI,
    timeout: 120_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
})
