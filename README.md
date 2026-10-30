# CleanSheet

Browser-only CSV cleaning tool: import a file, trim cells, drop empty and duplicate rows,
handle missing values, then export the cleaned result as a recipe you can replay.
No backend, no accounts, no uploads — the file never leaves the browser.

**Status: no user interface for import yet.** P0 landed the tooling (Vite, React,
TypeScript, Tailwind, Vitest, Playwright, CI, scope guards) and an app shell with two
routes. P1 added read-only CSV fixtures and the pure-TypeScript import core (decode,
delimiter detection, parsing, dataset building, limits). P2 refined that core: columns
wider than the header become named synthetic columns, display names are unique per
dataset, and a genuinely single-column file no longer triggers a delimiter warning.
Cleaning operations, recipes, export, and the import UI do not exist yet.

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

```powershell
# Windows (PowerShell)
netstat -ano | findstr 5173   # read the PID from the last column, then
taskkill /T /F /PID <pid>
```

```bash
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
npm run perf:import # timing only, not part of verify (see Import core)
```

`npm run verify` is the gate that must be green before a prompt is committed.
`check:scope` fails the build if `src/` contains a dangerous pattern (`eval`,
`new Function`, `innerHTML`, `dangerouslySetInnerHTML`, network calls, ...).
`check:dist` fails if `dist/` leaks `.env` values, `localhost` URLs, or debug logging;
it prints counts and file names only, never the values.

## Fixtures

`fixtures/` holds 30 small, deterministic, read-only reference CSVs. Its
[README](fixtures/README.md) is the manifest: every file is listed with its purpose,
expected display headers, data record count, and expected warnings or errors, and the
tests assert those values. Tests never write to `fixtures/`; the only writer is the
fixture generator described below.

Most fixtures were hand-authored. The byte-sensitive ones (UTF-8 BOM, Windows-1252,
LF/CRLF variants, missing final newline, zero-byte file) are written by
`node scripts/build-fixtures.mjs` so their bytes are exact and reproducible. The script is
committed; running it again rewrites identical bytes.

The module tests in `tests/core/import/` run in the Node environment
(`// @vitest-environment node`) and read these files plus in-memory inputs. A synthetic
100,000-row file is generated into `.cache/` (gitignored) by the performance script, never
committed.

## Import core

Implemented and verified in `src/core/import/` (pure TypeScript, no React, no DOM beyond
`TextDecoder`, no network):

- **Decoding**: UTF-8 by default; Windows-1252 and ISO-8859-1 overrides. Per WHATWG, the
  ISO-8859-1 label decodes as Windows-1252, so the two overrides are identical. A leading
  UTF-8 BOM is stripped. When UTF-8 decoding yields replacement characters the warning says
  the file *may* contain invalid bytes and suggests trying Windows-1252 — it does not claim
  the file is not UTF-8, because other encodings can look valid too.
- **Delimiter detection**: Papa Parse's guesser restricted to comma, semicolon, tab, and
  pipe; an explicit override always wins. When no delimiter can be detected the importer
  falls back to comma and reports source `fallback`. The fallback is warned about only when
  the text actually contains a character that could have been the delimiter: a file with no
  comma, semicolon, tab, or pipe anywhere is genuinely one column, and there is nothing for
  the user to correct, so it stays silent.
- **Parsing**: Papa Parse with `header: false`, `dynamicTyping: false`, and
  `skipEmptyLines: false`. Exactly one final line terminator is removed before parsing, so
  a trailing newline never creates a phantom record while genuine blank lines are kept.
  Unterminated quotes and similar errors reject the import with a record index.
- **Dataset building**: stable column ids, trimmed header names with raw headers retained,
  records above the selected header returned as ignored, and warnings that list 1-based data
  record indexes. Rows are ragged-safe: short rows are padded with `""` (warned), and if any
  record is wider than the header, unnamed synthetic columns are appended up to the widest
  record so nothing is ever dropped — one `extra-columns-added` warning names the affected
  records and how many columns were added, and every row ends up exactly as wide as the
  column list. Columns carry `synthetic: true` when they were added this way.
  Recipes reference a column by `(name, occurrence)`; display names are a separate, always
  unique label from `columnDisplayNames(columns)`: the first `Name` stays `Name`, later ones
  read `Name (2)`, `Name (3)`, an empty header reads `Column N` by position, and a synthetic
  column reads `Extra k`. A generated name that would repeat a literal header or an assigned
  name takes the next free numeric suffix, so `Name`, `Name`, `Name (2)` displays as
  `Name`, `Name (3)`, `Name (2)`.
- **Limits**: warn above 20 MiB or 200,000 parsed records; hard stop above 50 MiB (checked
  before decoding) or 500,000 records, with a clear error. Limits are interpreted as MiB.
- **Orchestration**: `importCsv(bytes, partialSettings)` returns a discriminated result
  (`ok: true` with dataset, warnings, settings used, detection info, ignored records; or
  `ok: false` with errors). It never mutates the input bytes and is deterministic.

Not implemented yet: file input and preview UI, Web Worker, cleaning operations, recipe
storage, and export. Encoding is never auto-detected beyond the UTF-8 default; choose an
override when the decode warning appears. Detection samples the first 50 records only, so a
file whose delimiter appears solely below a single-column preamble falls back to comma and
must be re-imported with an explicit delimiter and header row —
`fixtures/delimiter-preamble-semicolon.csv` documents exactly that.

`npm run perf:import` writes the 100,000-row file and prints decode, delimiter detection,
Papa parse, and dataset-build timings. It is a measurement, not a test: Node timings only
approximate browser main-thread blocking, and no timing assertion is part of `npm test`.

## Layout

```
src/core/           pure TypeScript, no React imports
src/core/import/    decode, delimiter detection, parse, dataset, limits, importCsv
src/core/schemas/   Zod schemas, landing in a later prompt
src/ui/             React components; only these call core
fixtures/           read-only reference CSVs plus the manifest README
scripts/            Node ESM guards, fixture generator, performance harness
tests/              Vitest tests (kept out of src/ so the scope guard does not scan them)
e2e/                Playwright specs
.cache/             generated synthetic files (gitignored)
```
