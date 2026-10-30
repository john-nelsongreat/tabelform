# CleanSheet

Browser-only CSV cleaning tool: import a file, trim cells, drop empty and duplicate rows,
handle missing values, then export the cleaned result as a recipe you can replay.
No backend, no accounts, no uploads — the file never leaves the browser.

**Status: the import screen exists; cleaning does not.** P0 landed the tooling (Vite,
React, TypeScript, Tailwind, Vitest, Playwright, CI, scope guards) and an app shell with two
routes. P1 added read-only CSV fixtures and the pure-TypeScript import core (decode,
delimiter detection, parsing, dataset building, limits). P2 refined that core: columns
wider than the header become named synthetic columns, display names are unique per
dataset, and a genuinely single-column file no longer triggers a delimiter warning. P3 added
the `/import` screen: choose or drop a file, adjust delimiter, encoding and header row, see
the parsed table, its warnings and errors, and download the original bytes back. Cleaning
operations, recipes, and export do not exist yet.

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
npm run test:e2e    # Playwright specs (chromium only): app shell smoke + import screen
npm run typecheck   # tsc --noEmit
npm run lint        # ESLint
npm run verify      # typecheck, lint, test, build, check:scope, check:dist, dev:check
npm run perf:import # Node import-core timings only, not part of verify
npm run perf:ui     # browser import timings only, not part of verify
```

`npm run verify` is the gate that must be green before a prompt is committed.
`check:scope` fails the build if `src/` contains a dangerous pattern (`eval`,
`new Function`, `innerHTML`, `dangerouslySetInnerHTML`, network calls, ...).
`check:dist` fails if `dist/` leaks `.env` values, `localhost` URLs, or debug logging;
it prints counts and file names only, never the values.

## Fixtures

`fixtures/` holds 31 small, deterministic, read-only reference CSVs. Its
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

Not implemented yet: cleaning operations, Web Worker, recipe
storage, and export. Encoding is never auto-detected beyond the UTF-8 default; choose an
override in the import screen when the decode warning appears. Detection samples the first 50 records only, so a
file whose delimiter appears solely below a single-column preamble falls back to comma and
must be re-imported with an explicit delimiter and header row —
`fixtures/delimiter-preamble-semicolon.csv` documents exactly that.

`npm run perf:import` writes the 100,000-row file and prints decode, delimiter detection,
Papa parse, and dataset-build timings. It is a measurement, not a test: Node timings only
approximate browser main-thread blocking, and no timing assertion is part of `npm test`.

## Import screen

`/import` (link "Import a CSV" on the home page) is the preview of the core, in
`src/ui/ImportPage.tsx`, `src/ui/PreviewTable.tsx`, and `src/ui/import-session.tsx`.

- **The file never leaves the tab.** It is read with `file.arrayBuffer()` and kept in memory;
  there is no network call anywhere in `src/`, and `npm run check:scope` fails the build if
  one appears. Nothing is persisted, so reloading the page drops the file.
- **Settings re-import the retained bytes.** The session provider holds the original bytes,
  the file name, and the delimiter / encoding / header-row overrides, and calls
  `importCsv(bytes, settings)` again whenever an override changes. The bytes are never
  mutated: "Download original file" hands back a Blob of exactly the bytes that arrived,
  under the same file name. The override controls are delimiter (auto-detect, comma,
  semicolon, tab, pipe), encoding (UTF-8, Windows-1252, ISO-8859-1 — the last labelled as
  decoding as Windows-1252, per WHATWG), and header row (the first 20 records, default 1).
- **What you see after an import.** A `role="status"` summary names the file, its size, the
  record and column counts, and which delimiter and encoding were used — saying whether the
  delimiter was detected by CleanSheet, set by you, or a fallback. Warnings are grouped by
  code, one panel each, listing up to 10 affected record indexes and then "and N more", plus
  the added columns for a ragged file. A failed import shows a `role="alert"` panel with the
  parser's own message, the record it happened in, and recovery actions that move focus to
  the delimiter or encoding control, or open the file picker again. Records above the header
  row are listed in a collapsed disclosure.
- **The table is a preview, not an editor.** The first 100 data rows are rendered with
  headers from `columnDisplayNames(columns)`, `th scope="col"`, a caption, and a badge word
  ("Added", "No header") next to a synthetic or header-less column. It sits in its own
  horizontal scroll region so the page itself never scrolls sideways at 375 px. Cells are
  plain React text nodes: markup-shaped content such as `<script>alert(1)</script>` in
  `fixtures/html-like-cells.csv` stays readable text and creates no element and no dialog.
  "Show hidden characters" replaces spaces, tabs, and line breaks with visible marks in the
  preview only; the underlying data is untouched.

## Measuring in the browser

`npm run perf:ui` is a measurement, not a test: it asserts nothing about timing and is not
part of `npm run verify`.

```powershell
npm run perf:ui        # drives the real /import screen in chromium at 1440x900
```

It uploads `.cache/large-100k.csv` (100,000 data rows, 6,320,519 bytes, generated on demand
by `scripts/gen-large-fixture.mjs`), starts a `PerformanceObserver` for `longtask` before the
page runs any app code, and prints the wall time from Playwright's `setInputFiles` until the
preview table is visible, plus the long-task count, total and longest. Three runs on the
2-CPU machine it was written on; runs 1 and 2 overlapped with heavy background load (the Vite
dev server needed 55 s to answer a first request, and the e2e suite was hitting 30 s timeouts),
run 3 ran once the machine was quiet:

| run | `setInputFiles` → preview visible | long tasks | long-task total | longest |
| --- | --------------------------------- | ---------- | --------------- | ------- |
| 1   | 10,590 ms                         | 8          | 9,519 ms        | 7,887 ms |
| 2   | 13,882 ms                         | 6          | 11,140 ms       | 9,408 ms |
| 3   | 4,863 ms                          | 5          | 4,053 ms        | 2,694 ms |

Read these as an upper bound, not the shipped cost: the run goes against the Vite dev server
with an unminified React, and the wall time includes the Playwright round trip and the
visibility poll. Even so, almost all of the time is main-thread blocking, which is far past
the ~200 ms Web Worker trigger in [docs/BEHAVIOR.md](docs/BEHAVIOR.md). P3 measures only —
no worker was added and nothing was optimized. Re-measure against a production build before
deciding.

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
e2e-perf/           Playwright browser performance measurement (npm run perf:ui)
.cache/             generated synthetic files (gitignored)
```
