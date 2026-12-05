import { defineConfig, devices } from '@playwright/test'
import { MOUNT_PATH } from './mount-path'

// E2E runs against the production bundle: the dev server's on-demand transforms and
// dependency reloads caused e2e flakes that never reproduced against built output.
const PORT = 4173
const ORIGIN = `http://localhost:${PORT}${MOUNT_PATH}/`

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 5_000 },
  fullyParallel: true,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    // The mounted path, not the origin root: the bundle under test is the one GitHub Pages
    // will serve, and every navigation in the specs is built from mount-path.ts.
    baseURL: ORIGIN,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npm run build && npm run preview -- --port ${PORT} --strictPort`,
    url: ORIGIN,
    // A reused local preview server would test a build older than the one just made.
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
})
