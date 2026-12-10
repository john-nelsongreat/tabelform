import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { MOUNT_PATH } from './mount-path.ts'

export default defineConfig({
  // Served by GitHub Pages as john-nelsongreat.github.io/tabelform/, so every built URL
  // sits under that prefix. src/main.tsx reads the same value through import.meta.env.BASE_URL
  // for the router basename, and the e2e suites navigate the identical subpath.
  base: `${MOUNT_PATH}/`,
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
  },
  preview: {
    port: 4173,
    strictPort: true,
  },
  test: {
    environment: 'node',
    globals: false,
    setupFiles: ['tests/setup.ts'],
    include: ['tests/**/*.{test,spec}.{ts,tsx,mjs}'],
    css: false,
    // jsdom rendering under CPU load, not a race: condition waits still fail fast.
    testTimeout: 15_000,
    hookTimeout: 15_000,
  },
})
