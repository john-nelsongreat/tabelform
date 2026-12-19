# Tabelform

Browser-only CSV cleaning tool: import a file, trim cells, drop empty and duplicate rows,
handle missing values, save the ordered steps as a recipe, replay that recipe on another
file, and download the cleaned file or the original bytes. No backend, no accounts, no
uploads — the file never leaves the browser.

Live at <https://john-nelsongreat.github.io/tabelform/> since 2026-12-05; see Deployment for what
that URL is verified to serve.

Tabelform was built under the working codename `CleanSheet` and renamed on 2026-12-04. The git
history still carries the old name because history was not rewritten. The rename also moved the
`localStorage` recipe keys from `cleansheet:recipes:v1:*` to `tabelform:recipes:v1:*`, so a
browser holding recipes from a pre-rename local build shows an empty recipe list. No migration was
written: the published build already used the `tabelform:` keys from its first deploy, so the only
browsers affected are ones that ran a pre-rename checkout locally.

**Status: the import screen, the cleaning workspace with its export section, the recipe screens and the replay screen exist.** P0 landed the tooling (Vite,
React, TypeScript, Tailwind, Vitest, Playwright, CI, scope guards) and an app shell with two
routes. P1 added read-only CSV fixtures and the pure-TypeScript import core (decode,
delimiter detection, parsing, dataset building, limits). P2 refined that core: columns
wider than the header become named synthetic columns, display names are unique per
dataset, and a genuinely single-column file no longer triggers a delimiter warning. P3 added
the `/import` screen: choose or drop a file, adjust delimiter, encoding and header row, see
the parsed table, its warnings and errors, and download the original bytes back. P3.1 hardened
that screen: the original-file download no longer gets cancelled when the browser starts it
late, imports run after a reading status instead of during render, Playwright has realistic
timeouts, the disclosure and drop zone are more accessible, and `PERF_TARGET=preview` measures
a production build. P4 added the `/clean` workspace: ordered trim and remove-empty-rows steps
applied by a pure core with per-step and cumulative reports, a step preview, imported/cleaned
views, and 100-rows-per-page pagination in both tables. P5 added duplicate removal and
missing-value handling (drop rows or fill empty cells), keeping first or last rows with
optional case and surrounding-space comparison, duplicate reports naming the kept imported
record, and a whitespace-only note. P6 moved parsing, cleaning and previews into a module Web
Worker with a main-thread fallback and a visible notice, and made a preview expire as soon as
the form changes. P7 added the recipe core: a strict v1 schema, a storage layer behind an
injected `localStorage`-shaped interface, and a replay compatibility check. P8 added the recipe
screens: save the ordered steps from the cleaning workspace as a named recipe in this browser,
then list, rename, view, delete and repair stored recipes on `/recipes`. P9 added the replay
engine behind the compute interface: the worker can stage an import, project a recipe onto
it, then commit or discard it, and the compatibility check warns when an all-columns step
meets a file with a different named-column count. P10 added the replay screen at
`/replay/:recipeId`: choose a file, stage it next to the workspace file, review the
compatibility result and the projected data, then apply it or cancel. P10 also moved the
Playwright suite onto the production build served by `vite preview`, after three runs against
the dev server flaked, and extended `perf:ui` to measure a replay. P11 fixed the test
infrastructure (Vitest's default environment, Playwright server reuse) and added the export
core: formula-like detection, the CSV serializer and filename helper, `analyzeExport` and
`exportCsv` on both compute engines, and transfer of exported bytes from the worker. P12 added
the export screen on `/clean`: automatic analysis of the working data (rows, columns, header
notes and formula-like values), BOM and line-ending options, opt-in apostrophe mitigation, the
cleaned download through a shared download lifecycle, and a separate original download. P12
also normalized every result response so its payload sits under `result`, matching `apply` and
`preview`.

P13 added the download-reliability evidence, the axe accessibility suite and the
`@axe-core/playwright` devDependency (the only dependency change in P13). P13b recorded what the
exported files actually do when opened in LibreOffice and Excel. P14 made the export copy
evidence-driven, counted non-ASCII cells, bundled the fictional sample dataset and wrapped the
routed pages in an error boundary. P15 introduced the design tokens, the light/dark theme system
and the app-shell navigation. P16 finished the cleaning-workspace layout, put the remaining
screens on tokens and removed the compatibility block; that was UI layout and token cleanup, not
a deployment. P17 changes no application behavior: it adds the MIT licence, this README guidance
and reproducible screenshots of the production build.

## Current expansion status (2026-12-10)

The P0–P17 history above describes the original CSV workflow. The subsequent Batch 0/1
architecture and feasibility work is recorded in `docs/DEVELOPMENT-ROADMAP.md`. Batch 2 adds
persistent local projects, IndexedDB project metadata and dataset references, original uploaded
file Blobs, project activity, recent-project navigation, project lifecycle controls and
project-scoped CSV imports. Original source bytes remain separate from project metadata and
dataset references; removing a dataset reference does not silently delete the source file. If IndexedDB quota is exhausted, permanently deleting an unused project (after exporting anything needed) removes that project's datasets, original source files and activity; unlinking a dataset alone does not reclaim its source Blob.

The Batch 2 audit branch passed CI run
[48605011280](https://github.com/john-nelsongreat/tabelform/actions/runs/48605011280):
68 Vitest files / 918 unit tests, 148 Playwright tests, and 0 npm audit vulnerabilities.
This is source-code verification, not a deployment claim. The hosted GitHub Pages site has not
been updated by this work. No production XLSX parser, Excel engine, analytics, dashboards,
cloud synchronization or backend has been added. Excel-library adoption remains blocked on the
explicit B1.4 fidelity/security/browser-floor decision.

Intended behavior is defined in [docs/BEHAVIOR.md](docs/BEHAVIOR.md); read it before
changing anything. [CONVENTIONS.md](CONVENTIONS.md) holds the working rules.

## Screenshots

Every image below was captured from a production build served by `vite preview`. Screens that show
data use only the fictional bundled sample dataset, and none of the images contains real customer
data. Desktop images are 1440×900 in the light and dark themes; mobile images are 375×812 in the
light theme.

| Screen | Light theme | Dark theme |
| --- | --- | --- |
| Home | ![Light home screen](docs/screenshots/light-home.png) | ![Dark home screen](docs/screenshots/dark-home.png) |
| Import | ![Light import screen with the sample dataset loaded](docs/screenshots/light-import.png) | ![Dark import screen with the sample dataset loaded](docs/screenshots/dark-import.png) |
| Cleaning | ![Light cleaning workspace with two steps and 28 of 30 rows](docs/screenshots/light-clean.png) | ![Dark cleaning workspace with two steps and 28 of 30 rows](docs/screenshots/dark-clean.png) |
| Recipes | ![Light recipes list showing the saved Sample cleanup recipe](docs/screenshots/light-recipes.png) | ![Dark recipes list showing the saved Sample cleanup recipe](docs/screenshots/dark-recipes.png) |
| Replay | ![Light replay screen showing a ready replay result](docs/screenshots/light-replay.png) | ![Dark replay screen showing a ready replay result](docs/screenshots/dark-replay.png) |
| Export | ![Light export section with the formula-like warning and the enabled download control](docs/screenshots/light-export.png) | ![Dark export section with the formula-like warning and the enabled download control](docs/screenshots/dark-export.png) |
| Not found | ![Light page-not-found screen](docs/screenshots/light-not-found.png) | ![Dark page-not-found screen](docs/screenshots/dark-not-found.png) |

Mobile (375×812, light theme):

| Screen | Image |
| --- | --- |
| Home | ![Mobile home screen](docs/screenshots/mobile-home.png) |
| Cleaning | ![Mobile cleaning workspace with two steps and no sideways page scroll](docs/screenshots/mobile-clean.png) |

Regenerate the images and their manifest with:

```bash
node docs/screenshots/capture-screenshots.mjs
```

The [capture script](docs/screenshots/capture-screenshots.mjs) runs a fresh `vite build`, serves
the bundle with its own `vite preview` child on the strict port 4173, drives the real UI with
headless Chromium at a fixed page time, tears the child down again, and writes
[manifest.json](docs/screenshots/manifest.json). The manifest records the application source
commit, the fixed browser time, the browser version and the viewport, and for each image its byte
size, its PNG dimensions and its SHA-256. The recorded commit is read from `HEAD` only after the
script has confirmed that the tracked tree is clean, so it names the tree the built bundle came
from. The same command runs unattended through the
[`capture-screenshots`](.github/workflows/capture-screenshots.yml) workflow, which is
dispatch-only and uploads the images and the manifest as an artifact.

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
npm run dev     # Vite dev server on http://localhost:5173/tabelform/ (strictPort)
npm run build   # production bundle into dist/
npm run preview # serve the built bundle on http://localhost:4173/tabelform/
```

Both servers answer under `/tabelform/` because the site is built for that subpath on GitHub Pages.

## Stop

`Ctrl+C` in the terminal running `npm run dev` or `npm run preview`.
`npm run dev:check` starts the dev server itself, follows the `/tabelform/` redirect until a request
answers HTTP 200, and always stops it again — including on failure. A bare redirect is not ready, and
a port that refuses the connection is never counted as serving. If a server ever survives a crash,
kill it by port:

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
npm run test        # Vitest unit/component tests (Node by default; DOM suites opt into jsdom)
npm run test:e2e    # Playwright specs (chromium only) against a fresh production build: app shell, import, cleaning, export, recipe, replay and project screens, project persistence/lifecycle, the sample-data journey, plus axe accessibility checks
npm run typecheck   # tsc --noEmit
npm run lint        # ESLint
npm run verify      # typecheck, lint, test, build, check:scope, check:dist, dev:check
npm run perf:import # Node import-core timings only, not part of verify
npm run perf:ops    # Node cleaning-operation timings only, not part of verify
npm run perf:export # Node export-core timings only, not part of verify
npm run perf:ui     # browser import, cleaning, export and replay timings, not part of verify
```

`npm run test:e2e` builds the app and serves the production bundle with `vite preview` on the
strict port 4173, mounted at `/tabelform/`. Every navigation is built from `mount-path.ts`, so the
suite drives the same URL shape the hosted site serves. At P10 three baseline runs against the dev server produced four failures in
three distinct shapes — a "Reading and parsing…" status that never completed, an error panel
that did not appear within 5 s, and a click that hit the 60 s test timeout — while three runs
against the built bundle passed 36/36 (1.2 m, 1.2 m, 56.4 s). The tests drive the real UI,
worker and `localStorage`, so the artifact users download is the honest target; the dev
server's on-demand transforms and unminified React made the timing budgets unreliable.

The Playwright config allows 60 s per e2e test and 120 s for the web server to start; the
perf config keeps its own 300 s budget for the 100,000-row measurements.

Those figures are history, not the current totals. At P10 the suite was 542 Vitest tests in 37
files and 46 Playwright tests; at P11 it was 631 Vitest tests in 44 files; at P12 it was 660 in 47
files and 57 Playwright tests in 8 files; at P13 it was 678 in 48 files and 80 Playwright tests in
9 files; at P13b it was 738 in 51 files (the 60 new tests cover the spreadsheet verification
scripts) and still 80 Playwright tests in 9 files; at P14 it was 778 in 55 files (the 40 new tests
cover the non-ASCII export count, the bundled sample dataset and the error boundary) and 89
Playwright tests in 10 files (the 9 new tests cover the sample journey and the sample-loaded
accessibility states).

The current verified baseline is the one measured on the clean `pre-P17` tree (`b409da3`) for
P17: 815 Vitest tests in 58 files with 0 skipped, and a Playwright collection of 132 tests in 12
files. Vitest's default environment is Node; the 22 suites that render components or use DOM APIs
opt in with a `// @vitest-environment jsdom` docblock, and the other 36 run in Node (31 declare
`node` explicitly, 5 rely on the configured default). Test and hook timeouts are 15 s,
which covers jsdom startup under CPU load. Testing Library's async utilities wait up to 10 s,
configured once in `tests/setup.ts`, so a slow machine does not fail a condition that would
have settled; explicit `{ timeout: ... }` arguments below 10 s were removed from `tests/ui/`
so every wait follows that one budget.
On 2026-12-05 the mounted tree measures 819 Vitest tests in 58 files with 0 skipped, and a Playwright
collection of 137 tests in 13 files; the four new tests are `e2e/deep-link.spec.ts`. That e2e run
reported 132 passed and 5 failed on a host with 2 logical CPUs, which caps Playwright at one worker
and put 137 tests at 20.9 m (~9 s per test). The five reds are `export.spec.ts:317`,
`recipes.spec.ts:274`, `replay.spec.ts:519`, `sample.spec.ts:79` and `worker.spec.ts:108`. Their
verbatim failures are the P10 shape and not a routing shape: a status still reading
"Reading and parsing…", a table and a region that had not rendered yet, and one Chromium
`NotReadableError` while the harness re-read a captured Blob. All five pass when re-run alone (46 s
total, 1.5-4.0 s each) on the same tree, and the full-run log contains no OOM-shaped line. Because
every other import, cleaning, replay and axe state passed in that run, the `/tabelform/` bundle and
its module worker load correctly; the whole-suite verdict belongs to CI, which has more cores.
CI took that verdict the same day: run 47489535463 on `eea2e08` logged `Running 137 tests using 2
workers` and `137 passed (43.6s)`, so none of the five reds reproduced there. The single-worker,
~9 s-per-test shape of the local run is the standing explanation for them, not a proven cause; what
is measured is that the suite is green on the runner that gates the published site.

On 2026-12-06 two suites were added on top of that baseline:
`tests/scripts/deploy-gate.test.mjs` (node environment, 2 tests) pins the Pages deploy gate, and
`tests/ui/clean-preview-stale-revision.test.tsx` (jsdom, 3 tests) covers a preview that completes
after a newer import. `tests/check-dist.test.mjs` (10 tests, no docblock) guards the guard that
grades the shipped bundle. The delivered tree therefore measures 848 Vitest tests in 62 files with
0 skipped. Vitest's own summary is the authority for both numbers: the last green pair was
`Test Files  62 passed (62)` and `Tests  846 passed (846)`, logged by CI at the previous tip, and
this tree adds two tests to that collection. The local whole-suite run on this tree collected 848 and
printed `Test Files  2 failed | 60 passed (62)` and `Tests  2 failed | 846 passed (848)` - both
failures read `Error: Test timed out in 15000ms` on a 2-CPU host, and both offended files pass when run
alone (2,788 ms and 2,687 ms), so the green pass figure belongs to CI. Of those 62 files, 23 carry a `// @vitest-environment jsdom` docblock and the other 39 run in Node
(33 declare `node` explicitly, 6 rely on the configured default).
No third suite was added here: this slice put 3 more tests into the existing `tests/ui/clean-page.test.tsx`, which is why the file count stayed 62 while the test count rose by three, and CI `run_id 47671839131` is the authority for both figures.
R6b added no file either: it put one route sweep into `tests/ui/app-a11y.test.tsx` and one named-region arm into `tests/ui/clean-page.test.tsx`, which is why the test count moved from 846 to 848 while the file count stayed 62.
R6d then added four tests in the existing UI test files. Retargeted PR CI run `48319602745` passed 62 Vitest files / 852 tests and 137/137 Playwright tests, with typecheck, lint, build, scope, dist and dev-server smoke also passing. PR #3 is merged into `main` at `1b17e36`; post-merge CI run `48320178808` also passed. The local historical Playwright result remains 136 passed / 1 failed at `e2e/clean-layout.spec.ts:94`; focused layout retries and CI are not being substituted for that local full-suite result.
Playwright collection is unchanged at 137 tests in 13 files, read from `playwright test --list`. The suite itself was not run on this tree locally: the preview port is held by an unrelated app, so `npm run test:e2e` exits before chromium starts and CI carries that verdict.

Playwright never reuses an already running server, so `npm run test:e2e` always measures the
bundle that run just built; the perf config starts its own target too.

CI and `verify` now check the same things. `.github/workflows/ci.yml` runs typecheck, lint, the
Vitest suite, the build, `check:scope`, `check:dist` and `dev:check` before it installs chromium and
runs Playwright, so nothing in `npm run verify` is graded only on a laptop. The `dev:check` step was
added on 2026-12-06 because it had been unsatisfiable since `eea2e08` mounted the app under
`/tabelform/`: Vite answers `GET /` with a 302, the script demanded a 200 at `/`, and no CI step ran
the script, so the red lived only in a command nobody executed.

`npm run verify` is the gate that must be green before a prompt is committed.
`check:scope` fails the build if `src/` contains a dangerous pattern (`eval`,
`new Function`, `innerHTML`, `dangerouslySetInnerHTML`, network calls, ...).
`check:dist` fails if `dist/` leaks `.env` values, `localhost` URLs, debug logging, or any
dynamic-code or network pattern that a dependency must not introduce (`eval`, `new Function`,
`document.write`, `insertAdjacentHTML`, `sendBeacon`, `WebSocket`, analytics); it also prints a
non-failing inventory of the vendor patterns that are legitimately in the bundle
(`innerHTML`, `dangerouslySetInnerHTML`, `fetch`, `XMLHttpRequest`, `localStorage`,
`console.warn`, `console.error`) and names every file it skipped because of its extension.
It prints counts and file names only, never the values.

## Latest verified CI

Batch 2 audit verification (2026-12-10): CI run
[48605011280](https://github.com/john-nelsongreat/tabelform/actions/runs/48605011280) passed
on the Batch 2 audit branch. The run reported 918 Vitest tests across 68 files, 148/148
Playwright tests, a clean typecheck/lint/build, passing scope and distribution guards, a passing
development-server smoke test, and `npm audit --audit-level=low` with 0 vulnerabilities.
The CI workflow uses a committed lockfile with read-only dependency installation/audit and a
pinned Ubuntu 24.04 runner for stable Playwright system dependencies.

## Fixtures

`fixtures/` holds 41 small, deterministic, read-only reference CSVs, plus
`fixtures/recipes/` for the recipe JSON fixtures and one deliberately corrupted file. The
CSV [manifest](fixtures/README.md) lists every CSV with its purpose,
expected display headers, data record count, and expected warnings or errors, and the
tests assert those values; the same file has a separate section for the recipe fixtures.
Tests never write to `fixtures/`; the only writer is the fixture generator described below.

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

Not implemented yet: recipe JSON import/export. The export screen is described under
"Export screen". Encoding is never auto-detected beyond the UTF-8 default; choose an
override in the import screen when the decode warning appears. Detection samples the first 50 records only, so a
file whose delimiter appears solely below a single-column preamble falls back to comma and
must be re-imported with an explicit delimiter and header row —
`fixtures/delimiter-preamble-semicolon.csv` documents exactly that.

`npm run perf:import` writes the 100,000-row file and prints decode, delimiter detection,
Papa parse, and dataset-build timings. It is a measurement, not a test: Node timings only
approximate browser main-thread blocking, and no timing assertion is part of `npm test`.

## Operations core

`src/core/schemas/operations.ts` defines the Zod schemas for the four implemented operations,
and `src/core/operations/` applies them. All of it is pure TypeScript: no React, no DOM, no
mutation, deterministic, and safe to `structuredClone`.

- **Operations.** `trim` takes `scope: { kind: "all" }` or
  `{ kind: "columns", columns: [{ name, occurrence }] }`; columns are referenced by header name
  plus occurrence, never by display name, and a selection must be non-empty with no duplicates.
  `removeEmptyRows` takes no parameters. `removeDuplicates` takes
  `keys: { kind: "all" } | { kind: "columns", columns: [...] }`,
  `keep: "first" | "last"`, and the comparison flags `caseSensitive` and `compareAfterTrim`.
  `handleMissingValues` takes `action:` either
  `{ kind: "dropRows", columns, match: "any" | "all" }` or
  `{ kind: "fill", columns, value }`, where `value` is 1 to 1,000 characters. Every column
  list follows the same non-empty, no-duplicates rule.
- **Validation before running.** `applyOperations(dataset, operations)` validates every step
  first — schema shape, then that each named column exists, then that it is not synthetic — and
  on any failure returns `{ ok: false, errors }` naming the step and the reason. No step runs,
  so a recipe is never partially applied. Unnamed and synthetic columns are never selectable by
  name; "all columns" still includes them.
- **Semantics.** Trim uses `String.prototype.trim`, so it removes the whitespace ECMAScript
  defines and leaves a zero-width space (U+200B) in place. Remove-empty-rows drops a row when
  every cell is empty after trimming; it changes no cell values. Duplicate keys are compared as
  whole arrays of strings (so joining cells with commas cannot collide), optionally trimmed and
  case-folded for the comparison only — cells are never rewritten. Keep-first keeps the earliest
  row of each key group and keep-last keeps the latest at its own position; survivors keep their
  order and values. Missing means exactly an empty cell: whitespace-only cells are not missing
  until a trim makes them empty. Dropping removes rows whose selected cells are any/all empty;
  filling writes the literal value only into exactly empty cells, and leading zeros and
  formula-like text stay plain strings.
- **Reports.** Each step reports `rowsIn`, `rowsOut`, `rowsRemoved`, `valuesChanged`, the
  affected column ids, and at most 20 changed-value and 20 removed-row examples. A duplicate
  removal names the kept imported record for each removed-row example, and a missing-value step
  adds a structured note when the selected columns contain whitespace-only cells, counting
  cells rather than rows. `valuesChanged` counts cells of surviving rows only. The cumulative
  report compares the final working dataset with the imported one through `rowSources` (1-based
  imported data-record indexes), so a removed row cannot be double-counted; it is not the sum of
  the step counts.
- **Preview.** `previewStep(dataset, existing, candidate)` runs the same code path with the
  candidate appended and returns the candidate's step report without changing anything.

## Export engine

`src/core/export/` implements the export core in pure TypeScript, with no React and no DOM
beyond `TextEncoder`:

- **Format.** `serializeCsv(dataset, options)` writes the working dataset with the delimiter the
  data was read with: `options.delimiter` is the resolved `settingsUsed.delimiter` of the current
  import, so a semicolon, TAB or pipe file exports with that character, and an import that fell
  back exports comma because comma is the fallback. Defaults are UTF-8 without a BOM and CRLF
  line endings; the options switch the BOM on and choose CRLF or LF, and there is no export
  delimiter control. A field is quoted when it contains the export delimiter, a double quote, CR
  or LF, or has leading or trailing whitespace; inner quotes are doubled and nothing else is
  escaped. Every record, including the last, ends with the chosen terminator. The serialized text
  never contains a BOM; `createExportFile` prepends the three UTF-8 BOM bytes when the option is
  on.
- **Headers.** An original column exports its raw imported header exactly — empty and
  duplicate headers are kept as they were — while a synthetic column exports its generated
  display name (`Extra 1`, ...). `describeHeaderNotes` counts empty, duplicate and generated
  headers so the screen can state them.
- **Formula-like values.** `isFormulaLike` flags a value only by its first character: `=`,
  `@`, a tab or a carriage return; `+` or `-` only when the value is not a plain number, not
  phone-like (`^\+[\d\s().-]{5,}$`) and not a lone sign. Values that merely contain those
  characters later are not flagged. `summarizeFormulaLike(headers, rows, columns, rowSources)`
  checks the final working values and the headers, and returns the counts, the affected column
  ids in dataset order, and at most 20 examples in row-major order then headers; each example
  carries the 1-based imported record index through `rowSources` (or `null` for headers and
  when no row sources are supplied).
- **Mitigation is opt-in.** `serializeCsvWithStats` counts and prefixes flagged fields with an
  apostrophe only when `mitigateFormulaLike` is true; nothing changes automatically.
  `createExportSummary` builds `{ rowCount, columnCount, headerNotes, nonAsciiCellCount, formula }`.
  `nonAsciiCellCount` counts cells and headers that contain a character above U+007F — each
  cell or header counted once, counting code points rather than UTF-16 units, on the final
  working data — and `createExportFile` builds the bytes plus `byteLength`, `rowCount`,
  `columnCount`, `mitigatedCount` and the same summary. `exportFileName` turns the original
  name into `<stem>-cleaned.csv`, replacing characters invalid in Windows file names with `-`
  and falling back to `cleaned.csv`.
- **Engine requests.** `analyzeExport` returns the summary without bytes; `exportCsv` returns
  the file result. Both compute the working dataset by applying the caller's operations to the
  engine's current dataset, so a failed apply returns plain errors and no bytes. The
  main-thread and worker engines share one contract and produce byte-identical output. The
  worker keeps the last apply result keyed by the dataset revision and a canonical JSON form of
  the operations, so the order of object keys does not matter; the cache is cleared by
  `import` and `commitStaged`, survives `stageImport` and `discardStaged`, and is not
  populated by `apply` or `preview`. A request for a revision the worker does not hold gets
  the usual `needImport` resend-once handling. A successful worker export transfers its byte
  buffer to the main thread; failed and unrelated responses transfer nothing.

The export screen uses this engine; see "Export screen". Formula detection is a
first-character heuristic, not a security guarantee, and no claim of universal spreadsheet
protection is made. There is no byte-identical export: quoting, line endings, encoding and BOM
may differ from the input, and no column remapping or case conversion is performed.

### Spreadsheet verification

`npm run verify:spreadsheets` generates seven small, harmless CSV cases with the real export
core, opens them in the spreadsheet applications installed on this Windows machine, and writes
the observed cell values to `.cache/spreadsheet-verification/`. The command is manual: it is
not part of `npm run verify` and not part of CI. It needs LibreOffice and/or Excel; an
application that is missing (or an Excel that is already running) is skipped. Only the
generated harmless files are opened; no fixture is ever opened in a spreadsheet application,
because a fixture may contain non-harmless formula-like payloads.

On 2026-11-11 the cases were checked in LibreOffice 26.8.2.2 and Excel 16.0 build 20430 on
Windows 11 Pro (en-US, comma list separator, Windows-1252 ANSI code page). The full evidence,
including observed strings for accented and Yoruba text, number and date changes, and the
apostrophe mitigation, is in [verification/spreadsheets.md](verification/spreadsheets.md).
In short: LibreOffice read UTF-8 with or without a BOM; Excel needed the BOM for non-ASCII
text. Both applications converted leading-zero and long numeric identifiers and date-looking
values. Without mitigation LibreOffice evaluated only `=`-prefixed values, while Excel also
evaluated `+`, `-` and `@` shapes; with the opt-in apostrophe prefix all seven flagged shapes
stayed text in both, with the apostrophe visible in the cell. Other applications, versions,
locales and security settings, and any hyperlink, DDE or external-data payloads, were not
tested. That evidence is from one machine and one locale; it does not change the statement
that Tabelform cannot guarantee a file is safe to open in every spreadsheet program.

## Recipes (core)

`src/core/schemas/recipe.ts` and `src/core/recipes/` implement the recipe core: a strict v1
schema, a storage layer over an injected key-value interface, and a replay compatibility
check. All of it is pure TypeScript — no React, no DOM, no `window` and no `localStorage`
in `src/core` — with no mutation and deterministic, structured-clone-safe results.

- **Schema.** A recipe has `schemaVersion: 1`, an `id` of 8–64 letters, digits and hyphens,
  a display `name` trimmed to 1–80 characters, `importSettings` (delimiter `auto` or one of
  comma, semicolon, tab, pipe; the three existing encodings; `headerRecordIndex` 1–20),
  1–50 operations from the existing operation schema, up to 500 `sourceColumns` recording
  the imported columns at save time, and ISO-8601 `createdAt`/`updatedAt`. Unknown keys are
  rejected at every level, so file data cannot ride along in a recipe. `parseRecipe`
  returns `{ ok: true, recipe }` or `{ ok: false, errors }` with a code and a path per
  error; a `schemaVersion` other than 1 is reported once as
  `unsupported-schema-version` instead of a field-by-field failure. `migrateRecipe` accepts
  v1 only (there is no older version to migrate). `createRecipe` and `renameRecipe` take an
  injected clock and id source, so tests never depend on the real time.
- **Storage.** `createRecipeStore(storage)` needs only the `localStorage`-shaped methods
  `getItem`, `setItem`, `removeItem`, `key` and `length`; the caller supplies the object.
  Keys are `tabelform:recipes:v1:index` (an array of ids) and
  `tabelform:recipes:v1:item:<id>`. A store holds at most 50 recipes and rejects a
  serialized recipe above 100 KiB, and recipe names are unique ignoring case — a
  conflicting save or rename returns a `duplicate-name` error instead of silently adding a
  suffix. Writes go item-first, then index, and a failed index write restores the previous
  item, so the index never points at a half-written recipe; a quota or blocked-storage
  failure comes back as a typed error and is never thrown. A corrupt item is isolated and
  reported by `list` but never deleted automatically; a missing or corrupt index is rebuilt
  by scanning the item keys, persisted when the storage allows it, and reported with an
  `index-rebuilt` problem. `discardProblem` is the only way to drop a broken entry, and
  `remove` on an absent id succeeds with `removed: false`.
- **Compatibility.** `checkCompatibility(recipe, targetDataset, importWarnings)` never
  mutates its inputs and never remaps a column. A referenced column that is missing from
  the new file blocks the whole replay — one entry per distinct `(name, occurrence)`
  reference naming every step that uses it, so there is no partial replay. Target columns
  that the recipe never referenced, reordered columns, and source columns that were never
  referenced and are absent are reported as harmless info. Warnings are the target's own
  import warnings (codes unchanged), `column-all-empty` for a referenced column whose every
  cell is exactly empty, `all-columns-scope-column-count-changed` when a step covers all
  columns and the new file's named-column count differs from `sourceColumns` (the message
  states both counts), and `duplicate-header-occurrences-changed` when a referenced name
  now has a different number of occurrences than `sourceColumns` recorded. Warnings keep
  that order, and all output is ordered deterministically. There are no data-type checks:
  every cell is a string.
  `preflightImport` returns `import-failed` when the new file could not be imported at all.

Not built yet: recipe JSON export/import, sharing, and column remapping.

Privacy: recipes live only in browser `localStorage`, under the keys above. A recipe
contains its name, the import settings, the operations (including any fill value) and the
column names and occurrences it references — never cell values, file contents or file
names, which stay in memory for the session only.

## Recipes (screens)

Saving lives in the cleaning workspace (`src/ui/recipes/SaveRecipePanel.tsx`). "Save steps as
a recipe" is disabled with the reason "Add at least one step to save a recipe." until a step
exists. It then opens an inline form (no modal, no dependency) with the next free suggested
name ("Cleaning recipe", then "Cleaning recipe (2)", ... compared ignoring case), the ordered
plain-language steps, the import settings as you chose them (an automatic delimiter stays
`auto`), how many column names will be recorded, and the explicit statement that the file
name and its data are not saved. `sourceColumns` records every named imported column as
`(name, occurrence)`; above 500 named columns an empty list is stored instead of a truncated
one. Inline `role="alert"` messages cover an empty name, more than 80 characters, a duplicate
name ignoring case (with a one-click suggested free name, never applied automatically), the
50-recipe limit (with a link to `/recipes`), a recipe above 100 KiB, unavailable storage and a
full quota. On success a `role="status"` line says "Recipe saved." with a link to `/recipes`;
saving never changes the steps or the working data.

The `/recipes` page (`src/ui/RecipesPage.tsx`) lists every stored recipe with its name, created
and updated dates (the date part of the stored timestamp), step count and a one-line arrow
summary. Each recipe can be renamed inline (same validation and messages as saving), viewed
read-only (every step in plain language, the saved import settings and the recorded column
names) and deleted only after a second "Confirm delete" step that "Keep" cancels. Damaged
stored items appear separately under "Problems" with the store's reason and can be discarded
after a second confirmation, while healthy recipes stay visible. The page states what is
stored: recipes live only in this browser, contain column names and step settings (including
fill values) but never file data or file names. Each healthy recipe has a Replay link to
`/replay/<id>`; entries under Problems have none. Replaying applies the saved settings and steps
to a file you choose without changing the recipe.

`RecipeStoreProvider` (`src/ui/recipes/RecipeStoreProvider.tsx`) is the only place that reads
`window.localStorage`, inside a try/catch, so blocked storage becomes the store's typed
`storage-unavailable` error instead of a crash. It keeps one `createRecipeStore` for the tab,
refreshes after every successful save, rename, remove or problem discard, and refreshes on the
browser `storage` event so another tab's changes appear. An injected storage can replace the
browser's, which the tests use. `src/core` still never touches `window` or `localStorage`.

The store's 50-recipe and 100 KiB limits, case-insensitive unique names, item-then-index
writes and typed errors are described under "Recipes (core)". Recipe names and step
descriptions render as plain text; nothing from a file is executed or inserted as HTML.


### Project recipes

Recipes saved while cleaning a project dataset belong to that project and appear in its **Project recipes** section. They remain separate from the existing browser-wide recipes, so the established global v1 localStorage keys and replay behavior are preserved. Replaying a project recipe previews the selected CSV first; confirming saves that original file as a new dataset in the project, then loads the recipe steps into the cleaning workspace. Saving the cleaned result as a new dataset version is still a separate explicit action. Project backups include project recipes, and restoring an older backup without a recipes section remains supported.

## Replay screen

`/replay/:recipeId` (`src/ui/replay/ReplayPage.tsx` and `src/ui/replay/replay-session.ts`)
opens from the Replay link on a healthy recipe card; an unknown id shows "Recipe not found"
with a link back to `/recipes`. The page names the recipe, lists its saved import settings and
ordered steps in plain language, and repeats that a recipe records column names and step
settings but never file data, file names or cell values.

- **Staging never touches the workspace.** Choosing or dropping a file sends a staged import
  to the compute engine while a `role="status"` line says `Reading and parsing <file>…` and
  then `Applying the recipe…`. The worker's staged slot holds the imported dataset; the
  workspace file and steps stay exactly as they were. The saved import settings are used
  unless changed here, and a change applies to this replay only — the recipe is never
  modified. Changing a setting re-stages the retained bytes, and a superseded import is
  rejected ("A newer staged import replaced this one.") rather than racing the newer one.
- **Preflight blocks before projecting.** `checkCompatibility` runs on the staged dataset. A
  referenced column missing from the new file blocks the replay, naming the column, its
  occurrence and every step that uses it; nothing is projected and nothing is applied. The
  panel says "This recipe cannot be applied to this file." and offers "Choose a different
  file" plus a link back to `/recipes`. An unreadable file gets the importer's own alert, and
  an engine failure gets an alert with "Try again".
- **The projected result is read-only.** A ready replay shows "Replay result" with records in,
  records after the recipe, rows removed, values changed and affected columns; the recipe's
  import warnings and every compatibility warning; extra, reordered and absent-but-unreferenced
  source columns as harmless info; the ordered steps; and Imported/Projected views of the
  staged data with the same 100-row pagination and hidden-character toggle as the rest of the
  app. The page says that nothing in the workspace has changed yet.
- **Confirm or cancel.** "Apply to my workspace" commits the staged dataset and adopts the
  recipe's steps without importing again or showing the "Steps were cleared…" notice, then
  opens `/clean` with the projected data and a notice: `Applied "<recipe name>" to <file
  name>. The recipe steps are in the cleaning workspace.` If the workspace already holds a
  file and steps, the page says applying replaces them and Cancel keeps them. Cancel discards
  the staged dataset and returns to `/recipes`; unmounting the screen also discards a staged
  slot it touched. The workspace is untouched either way.
- **Limits.** There is no column remapping: a missing referenced column always blocks instead
  of matching a similar name. Confirming cannot be undone — the workspace keeps the recipe's
  steps, so removing them recomputes the newly imported file, but the previous workspace file
  and steps are gone. Recipes cannot be exchanged as JSON. Staging and
  projection cannot be cancelled midway and show no progress bar.

At 375 px the page scrolls only inside its data table, not sideways as a whole; the e2e suite
asserts this for both the blocked and the ready state.

## Compute engine and Web Worker

`src/compute/protocol.ts` defines plain, structured-clone-safe requests (`import`, `apply`,
`preview`, plus the staged replay requests described under "Replay engine" and the export
requests described under "Export engine") and responses (`importResult`, `applyResult`,
`previewResult`, `stagedImportResult`, `projectResult`, `analyzeResult`, `exportResult`,
`committed`, `discarded`, `needImport`, `needStagedImport`, `failed`). Every result response
wraps its payload in `result`, so a successful and a discriminated failed result have one
shape; `needImport`, `needStagedImport`, `committed`, `discarded` and `failed` carry no
payload. `ComputeEngine`
is the async interface with two implementations:

- `MainThreadEngine` calls the existing pure core functions in the calling task. It is the
  default when a component tree has no provider, and the fallback when a worker cannot be used.
- `WorkerEngine` owns exactly one lazily created module worker
  (`src/worker/compute.worker.ts`, emitted as its own chunk), assigns a numeric id to every
  request, and resolves the matching promise. A response whose id matches no pending request is
  ignored. The worker entry only wires `onmessage` to `handle` and posts the response back; it
  makes no network request and executes no imported data.

`src/worker/handle-message.ts` is a pure function over `{ state, request }`: it imports through
`importCsv`, caches the dataset keyed by the import revision, and answers `apply`, `preview`,
`analyzeExport` and `exportCsv` from that cache. On a cache miss it replies `needImport`; the
engine then resends the retained import once — a fresh copy of the original bytes with the
current settings — and repeats the request once. A second `needImport` rejects instead of
looping.

The original bytes stay on the main thread and are never transferred. Each import transfers a
copy (`bytes.slice()`) to the worker; the retained bytes are the untouched original. Responses,
including whole datasets and step reports, cross back by structured clone; a successful export
is the one exception, because its byte buffer is transferred. Results are therefore identical
to the core functions, but an exported file is moved rather than copied, and an import or apply
cannot be cancelled midway.

`ComputeEngineProvider` supplies the engine through React context. If `Worker` is missing, the
worker constructor throws, or the worker fires `error`/`messageerror`, the engine rejects
in-flight work with a plain message, terminates the worker, reports the fallback once, and
serves every later call on the main thread. The app then shows the non-blocking notice:
"Background processing is unavailable; Tabelform is running on the main page, which may freeze
on large files." In-flight work is not retried automatically; the user can re-import or re-apply.
`check:scope` scans `src/worker/` like the rest of `src/`, and `check:dist` scans the emitted
worker chunk too.

## Replay engine

`src/worker/handle-message.ts` holds two independent dataset slots. `current` is the
workspace file: `import` writes it and `apply`/`preview` read it. `staged` is the replay
candidate: `stageImport` writes it and `projectReplay` reads it. `commitStaged` moves the
staged dataset into `current` and clears `staged`; `discardStaged` clears `staged` and is
safe to call when nothing is staged. A request never touches both slots, so projecting a
recipe cannot disturb the workspace before the user confirms.

The protocol adds four requests with one response each: `stageImport` →
`stagedImportResult` (the same `ImportResult` shape, `ok: false` also clears `staged`),
`projectReplay` → `projectResult` (an `ApplyOperationsResult` computed from the staged
dataset only), `commitStaged` → `committed`, and `discardStaged` → `discarded`. A staged
request for a revision the worker does not hold is answered with `needStagedImport`; the
engine resends the retained staged bytes once and repeats the request once, and a second
`needStagedImport` rejects with a plain error instead of looping. `apply` and `preview`
never read the staged slot, and importing a new workspace file leaves it alone.

`MainThreadEngine` implements the same two-slot semantics over the pure core functions, so
both engines satisfy one contract suite. `WorkerEngine` remembers the staged bytes by
reference to the caller's array — no extra copy — and releases that reference on commit,
discard, a failed staged import or a newer `stageImport`. Each `stageImport` still transfers
a copy to the worker exactly like `import`, so the caller's buffer is never transferred or
mutated. A newer staged import rejects the pending older one ("A newer staged import
replaced this one."), and its late response is ignored. A worker error or unreadable message
clears both slots' retained data and rejects pending staged work with a plain error.

The replay screen (`src/ui/replay/ReplayPage.tsx` and `src/ui/replay/replay-session.ts`) is the
only caller of the staged methods; see "Replay screen" below.

## Cleaning screen

`/clean` (button "Continue to cleaning" after a successful import) is the workspace in
`src/ui/CleanPage.tsx`, the components in `src/ui/clean/`, `src/ui/cleaning-session.tsx`,
`src/ui/cleaning-session-context.ts`, and `src/ui/PagedTable.tsx`.

- **Steps live in memory only.** The ordered step list is held by a cleaning session; adding,
  removing, or clearing a step recomputes the working dataset from the imported one with
  `applyOperations`, so removing a step is exact rather than an inverse operation. Steps are
  kept for the session only and can be saved as a recipe from this screen (see "Recipes
  (screens)"); reloading drops the file and the steps.
- **Applying is announced.** The workspace shows a `role="status"` line `Applying steps…` and
  sends the apply to the compute engine after a macrotask; a request token discards a result
  that belongs to a superseded step list. In the browser the engine is the Web Worker, so a
  large apply no longer blocks the page; see "Compute engine and Web Worker".
- **Four operation forms.** Trim (all columns or selected named columns), remove empty rows,
  remove duplicates, and handle missing values share one builder. Duplicates choose all or
  selected key columns, keep first or last, and whether the comparison is case-sensitive
  (default) or ignores leading/trailing spaces (default off); no cell is changed. Missing
  values choose an action: remove rows where any/all selected cells are exactly empty, or fill
  them with one literal value of 1–1,000 characters, validated as you type. A required column
  checklist disables unnamed and added columns with the reason shown, and states that spaces-only
  cells are not missing until a trim makes them empty.
- **A preview is separate from the step list.** "Preview effect" shows the candidate's counts,
  changed values with spaces/tabs/line breaks made visible, and removed rows, and changes
  nothing; "Cancel" closes it. Removed duplicate rows name the kept imported record, and a
  missing-value preview carries the whitespace-only note. Adding the previewed step produces
  the same report, which also appears in the step list. Any form change after a preview marks
  it "Preview is out of date — preview again" and disables Add step until Preview effect runs
  again; Add step adds the previewed configuration, or the current form when no preview is
  open.
- **A new import clears the steps with a visible notice.** The imported data is replaced, the
  step list resets, and the notice "Steps were cleared because the imported data changed."
  stays until dismissed. While nothing is imported the workspace links back to `/import`.
- **Two data views.** Imported shows the file as it arrived; Cleaned shows the working dataset.
  Changed cells carry the word "Changed", a coloured background, and a `data-changed` attribute;
  removed rows are counted ("N rows removed; removed rows are not shown."), not listed. The
  hidden-character toggle applies to both views, and the import warnings keep their
  imported-file record numbers after rows are removed.
- **Pagination.** Both views show 100 rows per page with Previous/Next and the exact total, and
  the import preview uses the same table. The builder only offers named, non-synthetic columns:
  unnamed and added columns are disabled with the reason visible, and "All columns" includes
  them.
- **The export section sits below the steps panel.** It analyzes the working data and downloads
  it; see "Export screen".
- **Not built yet:** undo beyond removing a step, reordering steps, editing individual
  cells, sorting or filtering the table, and multi-file sessions. There is no cancellation or
  progress bar: a superseded apply is ignored, not stopped in the worker, and each result is
  cloned back to the main thread in one piece. A confirmed replay replaces the workspace and
  its steps and cannot be undone; see "Replay screen".

## Export screen

The "Export cleaned CSV" section on `/clean` (`src/ui/export/ExportPanel.tsx` and
`src/ui/export/use-export-analysis.ts`) rebuilds the working dataset from the current steps and
downloads it. It is available with zero steps too, where it re-serializes the imported data and
says so.

- **Analysis follows the data and the steps.** The panel asks `analyzeExport` for the row and
  column counts, header notes and formula-like summary whenever the import revision or the step
  list changes, and ignores a late result that belongs to an older pair. The download button
  stays disabled until the analysis matches the current data and steps, with a visible reason
  (checking, a failed check, or why there is nothing to export yet). The transient
  "Checking the export…" status is only shown after 200 ms, so a fast analysis never flashes a
  status line.
- **Options.** "Export options" is a collapsed disclosure. It holds the UTF-8 BOM checkbox
  (default off, with the explanation that Excel on Windows needs a BOM to read any non-ASCII
  text) and the line-ending choice, Windows CRLF (default) or Unix LF. Changing an option does
  not re-run the analysis; it applies to the next download.
- **Formula-like warning.** When values or headers start with a formula character, an amber
  panel shows the counts, the affected columns by display name, and up to 20 examples as
  imported record number (or "Header"), column and value with spaces, tabs and line breaks made
  visible. It always states that the check covers common patterns only and that Tabelform
  cannot guarantee a file is safe to open in every spreadsheet program. An opt-in checkbox
  ("Prefix these values with an apostrophe so spreadsheets read them as text", default off)
  states how many values will change in the exported file and that the data in Tabelform is
  not changed, and adds that in spreadsheet programs the apostrophe stays visible in the cell
  and becomes part of the value if the file is imported into another system. With nothing
  found, the panel shows only the no-findings sentence.
- **Non-ASCII hint.** When `nonAsciiCellCount` is greater than zero, the export summary shows
  one sentence with the count (singular wording for one value) saying Excel on Windows shows
  those characters garbled unless the BOM option is on. It is visible without opening the
  export options, and nothing turns the BOM on automatically.
- **Header notes.** When empty, duplicate or generated headers exist, one line gives the counts;
  otherwise no line is shown.
- **Download.** "Download CSV" builds the file through `exportCsv`, shows "Preparing the file…"
  while it waits, then downloads the bytes under `exportFileName(fileName)` with the MIME type
  `text/csv;charset=utf-8`. The success line names the file, rows, columns, bytes and, when
  mitigation was applied, the number of prefixed values; a failed export or check uses an
  alert and downloads nothing. "Download original file (unchanged)" returns the retained
  original bytes under the original name, exactly like the import screen. A note next to the
  download button states that spreadsheet programs may reformat values when they open a CSV
  (leading zeros, long numbers and date-like text can change), that the file keeps the values
  as they are, and that the program's text import keeps them as text instead of opening the
  file directly.
- **One download lifecycle.** `src/ui/download.ts` is shared with the import screen: it makes a
  Blob from a copy of the bytes, clicks a temporary anchor, removes the anchor after 1 s and
  revokes the URL after 60 s, and releases both on unmount or the next download. Releasing them
  synchronously cancelled the download in Chromium when the browser started the transfer late.
- **Limits.** There is no progress bar and no cancellation: a superseded analysis or export is
  ignored, not stopped in the worker, and the worker keeps one full export result in memory.
  Exported files were opened in LibreOffice 26.8.2.2 and Excel 16.0 build 20430 on one Windows
  11 machine; [verification/spreadsheets.md](verification/spreadsheets.md) records what that
  covers and what it does not. At 375 px the page does not scroll sideways, including when the
  warning table is visible.

## Import screen

`/import` (link "Import a CSV" on the home page) is the preview of the core, in
`src/ui/ImportPage.tsx`, `src/ui/PreviewTable.tsx`, `src/ui/import-session.tsx`, and
`src/ui/import-session-context.ts`.

- **The file never leaves the tab.** It is read with `file.arrayBuffer()` and kept in memory;
  there is no network call anywhere in `src/`, and `npm run check:scope` fails the build if
  one appears. Nothing is persisted, so reloading the page drops the file.
- **Settings re-import the retained bytes.** The session provider holds the original bytes,
  the file name, and the delimiter / encoding / header-row overrides, and calls
  `importCsv(bytes, settings)` again whenever an override changes. The bytes are never
  mutated. The override controls are delimiter (auto-detect, comma,
  semicolon, tab, pipe), encoding (UTF-8, Windows-1252, ISO-8859-1 — the last labelled as
  decoding as Windows-1252, per WHATWG), and header row (the first 20 records, default 1).
- **Importing is announced and never stale.** Each import request (a newly read file or a
  settings change) clears the previous result immediately, shows `Reading and parsing <file name>…`
  inside the summary `role="status"`, and sends the import to the compute engine after a
  macrotask so the status can paint first. In the browser that engine is the Web Worker, so
  parsing no longer blocks the page; the result is cloned back. A per-change request token
  discards completions that belong to a superseded setting, and the importer runs exactly once
  per upload or change, including under React StrictMode. There is no cancellation and no
  progress percentage: a superseded import keeps running in the worker and its result is
  dropped.
- **Download hands back the original bytes.** "Download original file" creates a Blob of
  exactly the bytes that arrived, under the same file name. Its anchor and object URL are
  kept alive after the click (anchor removed after 1 s, URL revoked after 60 s, and both
  released on unmount or the next download). Releasing them synchronously cancelled the
  download in Chromium when the browser started the transfer late. The helper in
  `src/ui/download.ts` is shared with the export screen, and starting a download releases the
  previous one.
- **What you see after an import.** A `role="status"` summary names the file, its size, the
  record and column counts, and which delimiter and encoding were used — saying whether the
  delimiter was detected by Tabelform, set by you, or a fallback. Warnings are grouped by
  code, one panel each, listing up to 10 affected record indexes and then "and N more", plus
  the added columns for a ragged file. A failed import shows a `role="alert"` panel with the
  parser's own message, the record it happened in, and recovery actions that move focus to
  the delimiter or encoding control, or open the file picker again and focus the file input.
  Records above the header row are listed in a collapsed disclosure whose button carries
  `aria-controls`; the drop zone takes its accessible name from its visible text ("Drop a CSV
  file here, or press Enter to choose a file", plus the file name once one is open), so the
  name never drifts from what is shown.
- **The table is a preview, not an editor.** The first 100 data rows are rendered with
  headers from `columnDisplayNames(columns)`, `th scope="col"`, a caption, and a badge word
  ("Added", "No header") next to a synthetic or header-less column. It sits in its own
  horizontal scroll region so the page itself never scrolls sideways at 375 px. Cells are
  plain React text nodes: markup-shaped content such as `<script>alert(1)</script>` in
  `fixtures/html-like-cells.csv` stays readable text and creates no element and no dialog.
  "Show hidden characters" replaces spaces, tabs, and line breaks with visible marks in the
  preview only; the underlying data is untouched. The preview shows 100 rows per page with
  Previous/Next controls and the exact total, matching the cleaning workspace (BEHAVIOR
  section 11).

## Sample data

"Try the sample file" appears on the home page and in the import empty state under the
heading "Sample data (fictional)". It loads `src/assets/sample-customers.csv` — bundled by
the build, so it needs no network — through the same import path as an uploaded file: the
file name shown is "sample-customers.csv", the retained bytes are the bundled bytes, and
"Download original file" hands them back unchanged. The 30 records are fictional customers
with deliberately messy rows: extra spaces, blank rows, exact and case-variant duplicates,
missing values, leading-zero identifiers, a value containing a comma, non-ASCII names and
three harmless formula-like notes. Every email uses example.com/.org/.net and every phone
is an obviously fake 0800 000 00NN number, so nothing in the file looks like real personal
data. The block's helper text names what the sample supports: trimming, removing empty rows
and duplicates, filling missing values, saving a recipe, replaying the recipe on the sample,
and exporting. Tests in `tests/core/sample-data.test.ts`, `tests/ui/sample-data.test.tsx`
and `e2e/sample.spec.ts` pin the record, column, blank-row, duplicate, formula-like and
non-ASCII counts, the email and phone shapes, the byte-identical original download, the
trim + remove-duplicates journey down to 28 rows, the recipe replay on the same bundled
file, and the exported bytes.

## Error handling

A top-level React error boundary (`src/ui/ErrorBoundary.tsx`, `src/ui/ErrorScreen.tsx`)
wraps only the routed content: the skip link, header, navigation and footer stay outside it
and keep working when a page crashes. If a route throws while rendering, the boundary shows
a friendly screen — a focusable "Something went wrong" heading that receives focus, the line
"Tabelform could not show this page. Your files never left this device.", a "Reload the
page" button (`window.location.reload()`), a link back to Home, and the technical error
message inside a collapsed "Technical details" disclosure — while the document title becomes
"Error - Tabelform". The boundary sends nothing over the network, and it resets when the
route changes (it is keyed by pathname), so navigating away from a crashed page recovers
without a reload. It covers render crashes of routed pages only; the existing worker and
engine failure panels are unchanged. Tests: `tests/ui/error-boundary.test.tsx`.

## Download reliability

Playwright's `download.path()` sometimes failed with `download.path: canceled (browser
failure: canceled)` after the `download` event had already fired with the right blob URL and
the right suggested file name: the browser offered the file, then the save was cancelled, and
the root cause stayed unproven. P13 measured it with `--repeat-each=20 --workers=1`, twice per
condition (idle CPU and under a CPU burner), on the import "Download original" test (40 runs
per condition) and the eight export download tests (160 runs per condition):

| variant of `src/ui/download.ts` | import idle | import burner | export idle | export burner |
| --- | --- | --- | --- | --- |
| control (anchor removed after 1 s, URL after 60 s) | 0/40 | 0/40 | 2/160 | 6/160 |
| anchor 10 s, URL 300 s | 0/40 | 0/40 | 1/160 | 1/160 |
| anchor never removed, URL 300 s | 0/40 | 0/40 | 0/160 | 6/160 |
| anchor kept, `rel="noopener"` | 0/40 | 0/40 | 1/160 | 0/160 |
| anchor kept, `target="_self"` | 0/40 | 0/40 | 0/160 | 4/160 |

Every failure carried the same cancellation message. No variant removed the failure in both
conditions, so the helper keeps the control behaviour. Following BEHAVIOR section 21, the
download tests assert file contents by capturing the Blob the page hands to the anchor
(installed with `page.addInitScript`), keeping the byte-for-byte comparisons against the real
export path; one separate test per flow only asserts that a real `download` event fires with
the expected `suggestedFilename()`, without calling `download.path()`. One export measurement
was discarded because the laptop went to sleep mid-run (3,113 s, 3 cancelled); the clean
re-run is the 0/160 shown above. Under the burner, four workspace-opening waits also hit
their 5 s expect timeout while the import status still said "Reading and parsing…" — load
slowness on a different path, not the download cancellation.

## Accessibility

Every route shares one shell in `src/ui/App.tsx`:

- **Landmarks and skip link.** The page has a `header` banner with a navigation landmark named
  "Main", one `main` (id `main`, `tabindex="-1"`), and a `footer` contentinfo. The skip link
  "Skip to main content" is the first focusable element, visible only while it has focus, and
  targets `#main`.
- **Headings and titles.** Every route renders exactly one `h1`, and headings never skip a
  level. The document title is set per route: "Tabelform" on home and "Import - Tabelform",
  "Cleaning - Tabelform", "Recipes - Tabelform", "Replay - Tabelform" and
  "Not found - Tabelform" elsewhere; a `/replay/:id` address gets the Replay title before the
  recipe loads.
- **Focus follows navigation.** After a client-side route change, focus moves to the new `h1`
  (each `h1` has `tabindex="-1"`). The first page load does not steal focus, hash navigation
  does not move it, and programmatic focus targets show no focus ring while interactive
  controls keep theirs (`src/index.css`).
- **Scrollable tables are regions.** The paged data table and the formula-like warning table
  each sit in a `role="region"` with a name, `tabindex="0"` and a visible focus ring, so a
  keyboard user can scroll them.
- **Status is announced.** "Reading and parsing…", "Applying steps…" and "Preparing the
  file…" are `role="status"`; errors are `role="alert"`. "Checking the export…" is a polite
  live region that exists empty from the panel's first paint and changes text in place, so a
  screen reader announces the change instead of missing a region created with its message
  already inside.
- **Forms.** Every control has a label; the save-recipe name, the rename field and the fill
  value expose `aria-invalid` and point `aria-describedby` at their message, so the error is
  read with the field. Radio groups (trim scope, compare, keep, remove-a-row-when, export
  line endings) are `fieldset`/`legend` groups with unique ids per group.
- **The file drop zone** (`role="button"`) takes its accessible name from its visible text
  rather than an `aria-label`, so the name always matches what is shown — including the file
  name after a file is opened.
- **No colour-only meaning, no motion.** Warnings and errors carry words, not just colour.
  There are no animations or transitions, so `prefers-reduced-motion` needs no override.
- **No sideways page scroll at 375 px or 640 px** (a 200% zoom proxy) on any route; wide
  tables scroll inside their own region.

`npm run test:e2e` includes `e2e/a11y.spec.ts`, which runs axe-core
(`@axe-core/playwright`, the only dependency added in P13) with the WCAG 2.1 A and AA rule
tags on home, the import screen empty / loaded / with decode warnings / with the sample
loaded, the cleaning screen with a step and the export panel open showing formula-like
findings, the cleaning screen with the sample loaded and the non-ASCII hint visible, the
recipes screen empty and with a recipe saved through the UI, the replay screen blocked and
ready, and the not-found screen — each at 1440 px and 375 px — plus the 640 px
no-sideways-scroll check. It fails on serious or critical findings and prints moderate and
minor ones; at P13 it reports none of any impact, with no exclusions. Component tests for
the same behaviour live in `tests/ui/app-a11y.test.tsx`, `tests/ui/export-panel.test.tsx`,
`tests/ui/save-recipe.test.tsx`, `tests/ui/recipes-page.test.tsx`,
`tests/ui/import-page.test.tsx` and `tests/ui/sample-data.test.tsx`.

These checks do not prove that the app is fully accessible. P13 did not run a screen-reader
session, did not walk through the app keyboard-only beyond what the tests drive, and did not
test on a real mobile device or a second browser; axe only reports the rule violations it
knows about and cannot judge whether a name or an announcement makes sense to a person.

## Measuring in the browser

`npm run perf:ui` is a measurement, not a test: it asserts nothing about timing and is not
part of `npm run verify`.

```powershell
npm run perf:ui                              # dev server on http://localhost:5173/tabelform/
$env:PERF_TARGET="preview"; npm run perf:ui   # build, then vite preview on http://localhost:4173/tabelform/
```

It uploads `.cache/large-100k.csv` (100,000 data rows, 6,320,519 bytes, generated on demand
by `scripts/gen-large-fixture.mjs`), starts a `PerformanceObserver` for `longtask` before the
page runs any app code, and prints the wall time from Playwright's `setInputFiles` until the
preview table is visible, plus the long-task count, total and longest. It then continues to
`/clean` and resets the observer before each of two Add step clicks — trim all, then remove
duplicates with default settings — printing the wall time until the summary updates and the
same long-task numbers. A second measurement seeds a stored recipe with trim all and remove
duplicates on `email`, opens `/replay/<id>`, resets the observer, uploads the same file and
prints the wall time until "Replay result" is visible (staging, preflight and projection
together), the same long-task numbers, and the result summary. Confirming is not timed. A third
measurement opens the cleaning workspace, resets the observer and times the export analysis
until the summary is visible, then resets it again and times "Download CSV" until the browser
download event and the success status, printing the same long-task numbers and the downloaded
size. The
default target is the Vite dev server. `PERF_TARGET=preview` runs `npm run build` and then
`vite preview` on the fixed, strict port 4173; it does not reuse an existing server, so the
numbers always come from the bundle that run just built.

One run of each target back-to-back at the end of P10 on the same 2-CPU Windows machine:

| measurement | dev server (unminified React) | production preview (built bundle) |
| --- | --- | --- |
| import: `setInputFiles` → preview visible | 2,921 ms | 3,765 ms |
| import long tasks | 5 tasks, 1,172 ms total, 476 ms longest | 3 tasks, 723 ms total, 333 ms longest |
| trim: Add step → summary updated | 853 ms | 732 ms |
| trim long tasks | 2 tasks, 234 ms total, 123 ms longest | 1 task, 75 ms |
| duplicates: Add step → summary updated | 1,094 ms | 2,539 ms |
| duplicates long tasks | 2 tasks, 210 ms total, 117 ms longest | 1 task, 162 ms |
| replay: `setInputFiles` → result visible | 2,580 ms | 2,557 ms |
| replay long tasks | 3 tasks, 382 ms total, 160 ms longest | 2 tasks, 273 ms total, 197 ms longest |

Read these as a comparison, not a benchmark. The wall times include the Playwright round trip
and the visibility poll, and they move with machine load — this pair was measured while the
editor, a browser and the agent were also running, so it is slower than the P9 preview column
it replaces. The import observer is installed before navigation and is not reset before the
upload, so its long tasks include app boot and dev transforms as well as post-result work; the
trim, duplicates and replay rows are isolated to the upload or click and its result. The core
compute now runs in the worker, so the remaining main-thread long tasks are not parsing: they
are message deserialization (structured clone) and React rendering. The replay row adds the
staged import and the compatibility check before the projection, and it measures a recipe
whose trim and duplicate steps change no values (the fixture is already clean and unique), so
the numbers describe scanning and cloning work only. A later repeat of the preview target under
a lighter load measured 1,255 ms for the import, 557 ms for trim, 1,563 ms for duplicates and
2,266 ms for the replay, which shows the size of the load effect.

At the end of P12 the preview target measured 705 ms from Continue until the export summary is
visible (workspace mount, the initial apply and the export analysis, with 0 long tasks) and
405 ms from the Download CSV click until the browser download event, plus 20 ms until the
success status, again with 0 long tasks, writing 6,420,520 bytes. The first number is
cumulative work before the export screen can be used; the second is serialization, transfer
and the anchor click. Like the rows above, it was measured with the editor, a browser and the
agent running.

Before P6 the same import measurement was entirely main thread: dev 3,278 ms and 5 long tasks
(2,331 ms total, 1,192 ms longest), preview 3,328 ms and 3 long tasks (721 ms total, 512 ms
longest). In the P9 run the longest blocking import task was 292 ms on dev and 151 ms on
preview; under the heavier load of this P10 pair it was 476 ms and 333 ms. Machine load moves
these numbers a lot: an earlier pre-P6 dev run measured about 1.7 s wall time with 3 long
tasks totaling 1.47 s and a 1.15 s longest. Nothing was optimized beyond moving the compute
into the worker and, in P10, the replay screen on top of it.

## Measuring cleaning operations (Node)

`npm run perf:ops` builds the same 100,000-row dataset in memory and times each operation
family and a preview. It asserts nothing and is not part of `npm run verify`.

One run on the same 2-CPU Windows machine, with no other test suite running:

| measurement | time | result |
| --- | --- | --- |
| trim all, clean data (no changes) | 215 ms | 0 values changed, 0 rows removed |
| trim all, 600,000 padded cells | 1,069 ms | 600,000 values changed |
| remove empty rows, 10,000 whitespace-only rows | 146 ms | 10,000 rows removed |
| trim all then remove empty rows | 127 ms | 10,000 rows removed; cumulative 0 changed / 10,000 removed |
| remove duplicates, 110,000 rows with 10,000 exact duplicates, keep first | 618 ms | 10,000 rows removed, 0 values changed |
| remove duplicates, 110,000 rows with 10,000 exact duplicates, keep last | 551 ms | 10,000 rows removed, 0 values changed |
| fill all columns, 600,000 exactly empty cells | 183 ms | 600,000 values changed |
| preview remove empty rows after trim all | 241 ms | 0 values changed, 0 rows removed |

These are single-run Node numbers, not a benchmark; the two duplicate runs do the same amount
of scanning work. Machine load moves them a lot: an earlier run of the same script, while
other work was loading the CPU, measured 1,137 / 569 / 146 / 482 / 2,015 / 292 / 156 / 537 ms
for the same eight rows. This script still times the core functions synchronously in Node; in
the browser the app now runs the same operations in the Web Worker.

## Measuring export (Node)

`npm run perf:export` reads `.cache/large-100k.csv` (generating it first when missing),
imports it, applies trim all and remove empty rows, and times formula detection, CSV
serialization and file creation. It asserts nothing and is not part of `npm run verify`.

One run on the same 2-CPU Windows machine:

| measurement | time | result |
| --- | --- | --- |
| import (importCsv) | 454 ms | 100,000 rows, 6 columns |
| apply operations (trim all, remove empty rows) | 140 ms | no values changed, no rows removed |
| formula detection + export summary | 70 ms | 0 flagged cells, 0 flagged headers |
| serialize CSV, default (UTF-8, CRLF, no BOM) | 199 ms | 6,420,520 bytes |
| serialize CSV, mitigation on | 214 ms | 6,420,520 bytes, 0 mitigated cells |
| export file (serialize + encode + summary) | 284 ms | 6,420,520 bytes |

These are single-run Node numbers, not a benchmark, and this is the export core in Node rather
than the browser worker path. The fixture is already clean, so the mitigation run scans every
value without changing one; a file with flagged cells grows by one byte per mitigated field.
Machine load moves these numbers a lot.

## Dependency audit

Read-only on 2026-10-31 with the committed lockfile: `npm audit` reports 12 moderate
advisories and no low, high or critical ones. All 12 are the same dev-tooling chain —
`minimatch < 11.0.1` (GHSA-g3hv-75wg-m249, a potential denial of service in glob
expansion) reached through ESLint and typescript-eslint. `npm audit --omit=dev` reports
0 vulnerabilities, so nothing that ships in `dist/` is affected. No fix was applied:
npm's suggested `npm audit fix --force` would install typescript-eslint 8.14.0, a breaking
change, and changing dependencies was out of scope.

After P13 added `@axe-core/playwright` ^4.14.0 as a devDependency (the only dependency change
in P13), a fresh read-only audit on 2026-11-10 reports 10 moderate advisories in the same
dev-tooling chain and 0 for `npm audit --omit=dev`.

## Layout

```
src/core/           pure TypeScript, no React imports
src/core/import/    decode, delimiter detection, parse, dataset, limits, importCsv
src/core/schemas/   Zod schemas for cleaning operations and the recipe
src/core/operations/ trim, removeEmptyRows, removeDuplicates, handleMissingValues,
                    applyOperations, previewStep
src/core/export/    formula-like detection, CSV serialization, export filename and results
src/core/recipes/   recipe store over an injected key-value interface, replay compatibility
src/assets/         the bundled fictional sample dataset
src/compute/        engine interface, protocol, MainThreadEngine, WorkerEngine
src/worker/         module worker entry and its pure message handler
src/ui/             React components and session providers; only these call core
src/ui/clean/       cleaning workspace builder, preview, steps and data panels
src/ui/export/      export panel and its analysis hook
src/ui/recipes/     recipe store provider, save panel and shared recipe descriptions
src/ui/replay/      replay screen and its staged-import session
fixtures/           read-only reference CSVs plus the manifest README
fixtures/recipes/   recipe JSON fixtures and one deliberately corrupted file
scripts/            Node ESM guards, fixture generator, performance harnesses
tests/              Vitest tests (kept out of src/ so the scope guard does not scan them)
e2e/                Playwright specs
e2e-perf/           Playwright browser performance measurement (npm run perf:ui)
mount-path.ts       the single `/tabelform` prefix shared by vite.config.ts and both Playwright suites
public/404.html     static-host fallback that parks a deep link for src/main.tsx to restore
.cache/             generated synthetic files (gitignored)
LICENSE             MIT licence text (P17)
docs/screenshots/   screenshot evidence: capture-screenshots.mjs, manifest.json and 16 PNGs
                    (light-<screen> and dark-<screen> for home, import, clean, recipes, replay,
                    export and not-found at 1440×900, plus mobile-home and mobile-clean at
                    375×812)
```

## Limitations

- Tabelform is a local, single-session browser tool. The chosen file's bytes, the parsed dataset
  and the cleaning steps live in the current page's memory only, so a reload discards them. Saved
  recipes are the one thing that survives a reload, and only in the same browser.
- It handles CSV. It does not read or write XLS, XLSX or ODS; E0 is an XLSX feasibility spike on
  the roadmap, not shipped support.
- It never evaluates or recalculates a spreadsheet formula. Cell text is data, so the sample
  dataset's `@SUM(1,2)` is kept and exported character for character. The export screen warns about
  formula-like values because the spreadsheet program that opens the file may interpret them.
- It preserves text values as strings, including leading zeros and long identifiers, and infers no
  types. It is not a general-purpose spreadsheet editor and not a type-conversion engine: there is
  no cell editing, no sorting or filtering, and no formula bar.
- There is no backend, account system, cloud sync, automatic sharing, AI analysis, telemetry or
  analytics.
- A large import or export can use substantial memory, and neither offers progress reporting or
  cancellation. A superseded import or apply keeps running in the worker and its result is
  ignored, not stopped.
- Recipes are local to the browser and origin, carry no file bytes, and reference columns by
  trimmed name plus occurrence. They are not an automatic schema-migration system: a referenced
  column that is missing from the new file blocks the replay instead of matching a similar name.
  There is no recipe JSON import/export and no sharing flow.
- The automated evidence covers Chromium against a locally served build. The keyboard checks and
  the axe run are useful but do not replace target-browser testing, assistive-technology testing,
  or verification in the spreadsheet applications a user actually opens an export with.
- `Tabelform` is still a working name; naming and trademark review are not complete.

- The name `Tabelform` replaced the working codename `CleanSheet` on 2026-12-04 and was then
  collision-checked against GitHub repositories, PyPI, npm and the `tabelform.com` domain: no
  live product uses the name and all four were free of it on that date. That is a collision
  check, not legal clearance. No trademark register was searched - USPTO, TMview, WIPO and
  EUIPO each refused automated access, and no Nigerian APO search was attempted - so nothing
  in this repository may claim the name is cleared.

## Deployment

`.github/workflows/deploy-pages.yml` publishes `dist/` to GitHub Pages, and it runs only after the
CI workflow finishes green on `main`, so no commit reaches the site before the same gates
(typecheck, lint, unit tests, build, both guards, the dev-server smoke, the e2e suite) graded it. The deploy job also
re-runs `check:scope` and `check:dist` against the artifact it uploads, so the shipped tree is
guarded by the job that ships it rather than only by the sibling CI build.

The bundle is mounted under `/tabelform/`, the project-page path GitHub Pages serves for this
repository. `mount-path.ts` states that prefix once: `vite.config.ts` turns it into Vite's `base`,
`src/main.tsx` reads it back through `import.meta.env.BASE_URL` for the router `basename`, and both
Playwright suites build their navigations from it, so CI grades the URL shape visitors get instead
of a root-mounted variant.

Deep links depend on `public/404.html`. Pages has no SPA rewrite, so a direct visit to
`/tabelform/clean` is answered with that file at status 404. Its inline script parks the requested
route — path, query and hash — in the tab's `sessionStorage` under `tabelform:deep-link:v1`, then
reloads the mount point. `src/main.tsx` reads and removes the entry before the first render and
rewrites the address with `history.replaceState`, so the router opens the requested route and a
later visit to the mount point stays there. The fallback repeats the mount path as a literal because
it runs before any bundle loads, and `e2e/deep-link.spec.ts` grades the handoff by serving the built
`dist/404.html` bytes for unknown paths — a case `vite preview` never exercises on its own because it
rewrites unknown paths itself.

Publishing changes nothing about how the app handles data: it is the same static bundle described
under Privacy, with no backend, no accounts and no telemetry. It does not complete the naming review
described in Limitations, and GitHub Pages decides the response headers, not this repository.

### Verified live on 2026-12-05

The first deploy carried commit `eea2e08`. CI run 47489535463 finished green in 2m07s — its e2e step
logged `Running 137 tests using 2 workers` and `137 passed (43.6s)` — and `Deploy Pages` run
47489726847 was triggered by that completion and succeeded.

Unauthenticated `curl` against `https://john-nelsongreat.github.io/tabelform/`:

| path | status | bytes | sha256-16 |
| --- | --- | --- | --- |
| `/tabelform/` | 200 | 965 | `a95fcb2922793f9b` |
| `/tabelform/404.html` | 200 | 1355 | `f9ab30f580017ad6` |
| `/tabelform/assets/index-D5cikQaA.js` | 200 | 525740 | `535fc4000a0242e8` |
| `/tabelform/assets/index-BsGMz6le.css` | 200 | 24183 | `618f7ddfd61c0a83` |
| `/tabelform/assets/compute.worker-DPqU8V5h.js` | 200 | 130708 | `d1eb190d1769a016` |
| `/tabelform/clean` | 404 | 1355 | `f9ab30f580017ad6` |
| `/tabelform/recipes?tab=history#saved` | 404 | 1355 | `f9ab30f580017ad6` |
| `/tabelform/no-such-page` | 404 | 1355 | `f9ab30f580017ad6` |

Each digest equals the same-position digest of the locally certified `dist/` for `eea2e08`, so the
Linux build inside the deploy job and the local Windows build agreed byte-for-byte on all five files.
The three unknown routes return the `404.html` body exactly, which is the static-host behaviour the
handoff is built around; `/tabelform` without the trailing slash answers 301 to `/tabelform/`.
Re-measure with `curl -sS -o out URL` then `sha256sum out | cut -c1-16`.

In a real Chromium, rather than at the curl layer, the served bundle renders: `/tabelform/` shows the
`Tabelform` heading, `/tabelform/clean` shows `Cleaning workspace`, and the parked handoff restores
`/tabelform/recipes?tab=history#saved` under `Recipes` with its query and hash intact — zero
`pageerror` events on each. `/tabelform/no-such-page` reaches the in-app `Page not found`, and at a
375 px viewport `/tabelform/recipes` reports `scrollWidth == clientWidth == 375`. Two control arms show
that probe is not vacuous: the same `h1` wait times out against a served JS asset, and the
query-preserving assertion rejects a URL that lost `?tab=history#saved`.

The headers were read on the same date. The mount page answers `Server: GitHub.com`,
`Strict-Transport-Security: max-age=31556952`, `Cache-Control: max-age=600` and `Via: 1.1 varnish`,
and carries no `Content-Security-Policy`, `X-Frame-Options` or `X-Content-Type-Options`. Pages decides
all of that; a static project page has no way to declare its own headers from this repository, which is
why the missing CSP stays listed as open work under Roadmap instead of being reported as hardened.

A push to `main` runs the whole cycle again. The second deploy moved from `eea2e08` to a README-only
`e11ab5b` and returned the same five digests with the same hashed chunk names, so the served bundle did
not move.

## Privacy

- The bytes of the file you choose, the rows parsed from them and the steps you build stay in the
  current page's memory. Tabelform does not upload them.
- The application has no analytics, no telemetry, no backend and no account system.
- `npm run check:scope` is the repository-enforced static guard that fails the build when `src/`
  contains a listed network or dynamic-code pattern: `fetch`, `XMLHttpRequest`, `WebSocket`,
  `sendBeacon`, analytics, `eval`, `new Function`, `innerHTML` and `dangerouslySetInnerHTML`. It
  is a guardrail over those patterns, not a proof about every browser API that exists.
- `npm run check:dist` extends that guardrail to the built artifact: the same dynamic-code and
  network classes are forbidden in `dist/`, the vendor patterns that a bundler legitimately
  inlines are counted and reported instead of banned, and a file the scan does not read is
  named in the output rather than skipped in silence.
- The Documentation link in the app shell is ordinary user-initiated external navigation. It
  receives no imported data and opens nothing on your behalf.
- Two things persist in `localStorage`: saved recipes under `tabelform:recipes:v1:*` and the
  theme preference under `tabelform:theme:v1`.
- One thing persists in `sessionStorage`, for the current tab only: a route parked by
  `public/404.html` under `tabelform:deep-link:v1` so a static-host deep link can be restored. The
  app deletes the entry as it reads it, and it holds only a path with its query and hash — never
  file content.
- A saved recipe holds its name, the import settings, the ordered operations, the column names and
  occurrences it references, any fill value, and its timestamps. It never holds source file bytes,
  cell values or the source file name.
- Clearing the site's data removes saved recipes and the theme preference. `localStorage` is not
  encryption: other code on the same origin can read it, so recipe names and fill values must not
  contain secrets or personal data.
- Downloads are created in the page and handed to the browser; where the file is saved is the
  browser's decision, not the application's.
- The screenshots in this repository were captured from the fictional bundled sample dataset only.

## Roadmap

The approved product direction and controlled OpenCode execution plan now live in
[docs/DEVELOPMENT-ROADMAP.md](docs/DEVELOPMENT-ROADMAP.md). It defines the product decisions,
architecture direction, development batches, task-level testing requirements, owner-verification
statuses and implementation gates.

The older P17/F1/A1/F2/F3/F4/E0 sequence below has been superseded as the forward-looking plan.
It is retained here as historical context for the state of the project before the expanded
Tabelform direction was approved. Batch 0 of the new roadmap must reconcile those historical
items against the actual source code; their appearance here is not evidence that they are
implemented or still required.

No future feature is considered complete merely because it is described in the roadmap. Work
must be implemented in an approved batch, tested, reported and explicitly verified by the
product owner.

## Licence

Tabelform is released under the MIT licence; see [LICENSE](LICENSE).

Copyright (c) 2026 Tabelform contributors.

Third-party dependencies retain their own licences, and `package-lock.json` records the dependency
versions this repository builds with. The MIT licence covers the software in this repository: it
does not grant trademark rights and it is not naming or legal clearance.
