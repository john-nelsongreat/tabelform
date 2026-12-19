// One source of truth for the subpath the site is mounted under. vite.config.ts turns this
// into Vite's `base`, src/main.tsx reads that back through import.meta.env.BASE_URL for the
// router basename, and both Playwright suites navigate the same prefix so CI grades the
// deployed URL shape rather than a root-mounted variant of it. public/404.html repeats the
// value as a literal because that page runs before any bundle is loaded.
export const MOUNT_PATH = '/tabelform'

export function at(route: string): string {
  return MOUNT_PATH + route
}
