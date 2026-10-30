# CleanSheet

Browser-only CSV cleaning tool: import a file, trim cells, drop empty and duplicate rows,
handle missing values, then export the cleaned result as a recipe you can replay.
No backend, no accounts, no uploads — the file never leaves the browser.

**Status: scaffold only, no features implemented.** P0 landed the tooling (Vite, React,
TypeScript, Tailwind, Vitest, Playwright, CI, scope guards) and an app shell with two
routes. Nothing parses CSV yet.

Intended behavior is defined in [docs/BEHAVIOR.md](docs/BEHAVIOR.md); read it before
changing anything. [CONVENTIONS.md](CONVENTIONS.md) holds the working rules.

## Requirements

- Node.js `^22.13.0 || >=24.0.0` (P0 was built and verified on Node v24.21.0)
- npm (the lockfile is `package-lock.json`; do not use another package manager)

## Setup

```bash
npm ci
npx playwright install --with-deps chromium   # once, for the e2e smoke test
```

## Run

```bash
npm run dev     # Vite dev server on http://localhost:5173 (strictPort)
npm run build   # production bundle into dist/
npm run preview # serve the built bundle on http://localhost:4173
```

## Stop

`Ctrl+C` in the terminal running `npm run dev` or `npm run preview`.
`npm run dev:check` starts the dev server itself, waits for HTTP 200, and always stops it
again — including on failure. If a server ever survives a crash, kill it by port:

```bash
# Windows (Git Bash)
netstat -ano | grep 5173    # read the PID, then
taskkill //T //F //PID <pid>

# Linux / macOS
pkill -f "vite.*5173"
```

## Test

```bash
npm run test        # Vitest unit/component tests (jsdom)
npm run test:e2e    # Playwright smoke test (chromium only)
npm run typecheck   # tsc --noEmit
npm run lint        # ESLint
npm run verify      # typecheck, lint, test, build, check:scope, check:dist, dev:check
```

`npm run verify` is the gate that must be green before a prompt is committed.
`check:scope` fails the build if `src/` contains a dangerous pattern (`eval`,
`new Function`, `innerHTML`, `dangerouslySetInnerHTML`, network calls, ...).
`check:dist` fails if `dist/` leaks `.env` values, `localhost` URLs, or debug logging;
it prints counts and file names only, never the values.

## Layout

```
src/core/    pure TypeScript, no React imports (types only in P0)
src/core/schemas/  Zod schemas, landing in a later prompt
src/ui/      React components; only these call core
fixtures/    read-only reference CSVs — empty in P0 except its README
scripts/     Node ESM guard scripts (OS-neutral)
tests/       Vitest tests (kept out of src/ so the scope guard does not scan them)
e2e/         Playwright specs
```
