# QODER_PROJECT_HANDOFF — Tabelform

**Prepared:** 2026-11-11
**Intended location in the repository:** `docs/handoff/QODER_PROJECT_HANDOFF.md` (added by the human as a docs commit on `main`; implementation prompts do not edit `docs/`).
**Audience:** Qoder Desktop Agent, taking over (or re-entering) an ongoing project.
**Status of this document:** a structured transfer of project intelligence. It is context and direction, **not proof**. Verify important claims yourself (Sections 14 and 18).

## Evidence labels used throughout

| Label | Meaning |
|---|---|
| **[LOCAL]** | Seen in terminal output that the human pasted from their own machine. |
| **[REPORTED]** | Stated in an implementation report supplied for review. Not independently confirmed by the planning workflow. |
| **[DECISION]** | An explicit decision by the user, or by the planning workflow under the user's delegation. |
| **[UNVERIFIED]** | Believed but not confirmed. |
| **[UNKNOWN]** | Could not be established from the available material. |

## Limits of this handoff (read first)

- The repository, its Git history and the file system were **not inspected** while preparing this document. Everything about files, branches, commits and counts comes from conversation history, supplied documents and implementation reports.
- The most recent facts that are confirmed are the outputs of Prompt 13b (see Section 8). Whether Prompt 13b has been merged, whether the Section 22 docs amendment has been committed, and whether Prompt 14 has been started are **[UNKNOWN]**.
- Test counts, bundle sizes and timings are point-in-time figures taken from reports. Re-measure before relying on them.

## Reading order and authority

1. `CONVENTIONS.md` — working rules for every implementation prompt. **Read first, before any other action.**
2. `docs/BEHAVIOR.md` — the behavior specification. Sections are cumulative; **a later section supersedes earlier text where they conflict.**
3. `docs/PRODUCT_BRIEF.md` and `docs/PRODUCT_ADDENDUM.md` — original product direction, scope and exclusions. (The original files were named "CleanSheet — Product Brief.md" and "CleanSheet — Product Outline Addendum.md" and were renamed.)
4. `README.md` — what is implemented, how to run it, measured numbers and limitations.
5. `verification/spreadsheets.md` — evidence of what Excel and LibreOffice did with exported files.
6. This handoff.

If these disagree, report the disagreement; do not silently pick a winner (Section 13).

---

# 1. Project identity and description

- **Name:** Tabelform, adopted on 2026-12-04 in place of the working codename `CleanSheet`. A collision check of GitHub, PyPI, npm and the `tabelform.com` domain was completed the same day; no trademark register was searched, so the name is **not legally cleared**. **[DECISION]**
- **Type:** browser-based single-page web application, no backend. React + TypeScript + Vite.
- **What it is:** a CSV cleaning tool. Central workflow: **Import → Inspect → Clean → Preview → Save Recipe → Replay → Export**.
- **Central promise:** *clean a CSV, save the steps, and preview what will happen when you reuse them on another file before applying the changes.*
- **Problem solved:** people who repeatedly prepare messy CSV data (the provisional demonstration workflow is customer and inventory import preparation) need predictable, repeatable cleaning without code or spreadsheet expertise. The demonstration workflow is provisional and is **not** a validated target market.
- **Two equal goals:** (1) a credible software portfolio project; (2) something real people can use. Neither outranks the other. A successful demo does not prove market demand.
- **Not** a spreadsheet editor, not an Excel replacement, not an analytics platform.
- **Constraints:** budget ₦0; free tools and free hosting only; no required paid API, AI service, backend, account system or cloud storage; CSV only; all processing local in the browser; **no execution of imported code or formulas**; no silent data transformations; no claims of universal spreadsheet or formula-injection safety.
- **Success criteria (Brief section 12):** a user can import a CSV, clean it, save a recipe, replay it against another compatible file, understand incompatibility warnings, cancel without unwanted changes and export the result; backed by meaningful automated tests, a production build, documented limitations and a reproducible demonstration.
- **Final principle (Brief):** *Tabelform should earn trust by showing users what it will do, preserving what it can genuinely preserve, and being explicit about what it cannot guarantee.*

# 2. Project history and evolution

## 2.1 Planning phase

- A Product Brief and a Product Outline Addendum were written. Plan: about **20 focused working days in four sprints** (Sprint 1 foundation and import; Sprint 2 cleaning; Sprint 3 recipes and replay; Sprint 4 export, safety, polish and release). A planning estimate, not a deadline.
- The planning workflow reviewed the documents and issued numbered implementation prompts (P0, P1, …), reviewed each implementation report, and prescribed corrections in the next prompt. Optimization gets its own prompt.
- **Google Stitch** was tried for UI design and **abandoned** by the user (confusing workflow). The UI is built directly in the workspace by the implementation agent following the sprint timeline. The Stitch export was reviewed: its visual language (slate with a restrained teal accent, Inter plus a monospace face, hairline borders) was usable as reference only; its mock screens contradicted the MVP (persisted sessions in IndexedDB, preset cleaning routines, "100 MB" and Web Worker claims, a Preferences screen, unprovable "0 bytes transmitted" claims). **[DECISION: reference only, never a spec.]**
- **UI direction (user):** clean, modern, professional; no neon, heavy gradients, clutter or excess dashboard cards; clear hierarchy, readable type, polished data table; do not force dark mode; no fake functionality; staged milestones.

## 2.2 Implementation timeline

All branches were named after the prompt; one commit per verified prompt; merged to `main` by the human with a `baseline-N` tag.

| Prompt | Branch | Tag after merge | Content | Status |
|---|---|---|---|---|
| P0 | `p0-foundation` | `baseline-1` | Vite/React/TS scaffold, tooling, CI, scope guards, smoke e2e | merged, verified **[LOCAL]** |
| P1 | `p1-import-core` | `baseline-2` | 27 fixtures, CSV import core (decode, delimiter detection, Papa Parse wrapper, dataset building, limits) | merged, verified **[LOCAL]** |
| P2 | `p2-core-refinements` | `baseline-3` | synthetic columns for long rows, unique display names, single-column fallback rule, 3 fixtures | merged **[REPORTED]** |
| P3 | `p3-import-screen` | `baseline-4` | `/import` screen, session state, preview table, hidden-characters toggle, original download, perf measurement | merged **[LOCAL]** with 11/12 e2e (download test failing) |
| P3.1 | `p3-1-hardening` | `baseline-5` | download race fix (delayed anchor removal), reading state, status line, a11y fixes | merged **[REPORTED]** |
| P4 | `p4-cleaning-workspace` | `baseline-6` | `/clean`, `applyOperations`, Trim, Remove empty rows, paging, steps list, undo by removing a step | merged, verified **[LOCAL]** |
| P5 | `p5-duplicates-missing` | `baseline-7` | Remove duplicates, Handle missing values, component extraction | merged, verified **[LOCAL]** |
| P6 | `p6-web-worker` | `baseline-8` | Web Worker for parsing/cleaning, engine abstraction, preview freshness | merged **[REPORTED]** |
| P7 | `p7-recipe-core` | `baseline-9` | recipe schema, localStorage store layer, compatibility check (no UI) | merged **[REPORTED]** |
| P8 | `p8-recipe-screens` | `baseline-10` | save recipes from the workspace, `/recipes` page | merged **[REPORTED]** |
| P9 | `p9-replay-engine` | `baseline-11` | two-slot staged import in the worker, all-columns warning, flake hunt | merged **[REPORTED]** |
| P10 | `p10-replay-screen` | `baseline-12` | `/replay/:recipeId`, confirm/cancel, e2e served from the production build | merged **[REPORTED]** |
| P11 | `p11-export-core` | `baseline-13` | export core (serializer, formula-like detection), worker export requests, test-config fixes | merged **[REPORTED]** |
| P12 | `p12-export-screen` | `baseline-14` | export screen, downloads, protocol normalization | merged; local verification partly interrupted then reported good by the user **[LOCAL/DECISION]** |
| P13 | `p13-a11y` | `baseline-15` (commit `9a37213`) | download-flake investigation, accessibility pass, axe checks | merged **[REPORTED]** |
| P13b | `p13b-spreadsheet-verification` | `baseline-16` (**merge not confirmed**) | Excel and LibreOffice verification scripts and evidence | branch pushed at `30d78f8` **[REPORTED]**; merge **[UNKNOWN]** |
| P14 | `p14-sample-and-trust` | — | evidence-driven export copy, non-ASCII hint, sample dataset, error boundary | prompt **issued**; execution **[UNKNOWN]** |

Supplementary history that matters:

- At the start the human created the repository and the first commit on `main` by hand (the only commit ever made directly on `main` by that rule). Later docs commits (amendments to `docs/BEHAVIOR.md`, `CONVENTIONS.md`) are also made by the human on `main` before the prompt that depends on them, followed by a `pre-PN` tag and a push.
- A downloaded file test failure `download.path: canceled` recurred across P3, P3.1, P9, P10 (dev server) and P12 (production build). Investigation in P13 did not prove a root cause (see I-01).
- Intermittent unit-test timeouts on a loaded machine recurred across P7 to P10; mitigated in P11 and P13 (see I-02).
- P9 was once merged late; the following prompt stopped correctly because its baseline check failed. Lesson: a prompt's baseline check is a real gate.
- The user once merged P12 before local verification had finished because of a network failure during `npm ci` and a leftover server on port 4173; it was re-verified afterwards. Lesson: run verification commands **one at a time**, and stop on any failure.

## 2.3 Rejected and superseded approaches

See Section 12.

# 3. Project rules and governance

## 3.1 Standing rules for every implementation prompt (user-defined) **[DECISION]**

1. Every prompt starts with a **recovery section** that checks existing progress before any work, so an interrupted run (network drop, dead battery, sleep) can be re-run as-is. Its output is a **DONE / PARTIAL / TODO** status table per task with detection hints. Do only PARTIAL and TODO. **Never rewrite a DONE file.** If everything is DONE, skip to verification.
2. Prompts are **copy-paste ready, in a single block**.
3. **Mandatory first step:** read `CONVENTIONS.md` before anything else.
4. **Reports** say in detail what was done and what the planner needs to know, and include: how to run, how to stop, and (with Git) how to revert and how to push; deviations and decisions; files touched; anything not verifiable and why; a README delta; and "found but not fixed" items for the planner's decision.
5. **Backup before every major prompt:** a Git branch and a `pre-PN` tag; a zip is kept for milestones.
6. The **planner reads the report and fixes gaps in the next prompt**. Optimization gets its own prompt.
7. **Git per prompt:** one branch per prompt, one commit per verified prompt, **never commit to `main`**, never merge, tag a baseline after each merge. The human merges. From Prompt 4 onward the agent pushes **only its own prompt branch** automatically after a fully green run (never `main`, never tags, never force).
8. **Feature freeze:** each prompt states what must not be touched.
9. **Secrets:** never print, log or commit them; report only presence (yes/no). The human generates secrets and puts them in `.env` themselves, never in chat or to the agent. (Tabelform currently has no secrets and no `.env`.)
10. **Verify list** at the end of every prompt (adapted to this project, see 3.3).
11. **Test honesty:** never weaken, skip, delete or loosen a test or check to make it pass; never derive expectations from the implementation's own output; report deviations explicitly.
12. **Build rule:** stop the dev server, then build, then restart it (the scripts do this themselves).
13. **Safety around data:** never run destructive test teardowns against non-disposable data. Never delete or overwrite `docs/` or existing fixtures.
14. The user is on **Windows with PowerShell**. Instructions to the human must be PowerShell-correct (never use `<placeholder>` angle brackets in commands, and give commands one at a time).

## 3.2 Content of `CONVENTIONS.md` (as authored by the human; verify against the file)

- **Product guardrails:** browser-only CSV tool; no backend, database, accounts, paid or AI services; no new dependencies without approval; never execute imported data (no `eval`, `new Function`, `innerHTML`, `dangerouslySetInnerHTML`, no network calls); cells are strings, missing is `""`, no type inference, leading zeros and long IDs must survive; no silent transformations; preview never mutates the working dataset; the original file stays separate; never claim universal formula-injection safety or byte-identical export; extra cells in long rows become synthetic columns.
- **Architecture:** `src/core/` is pure TypeScript with no React or DOM; `src/ui/` only calls core; `fixtures/` is read-only reference data; `docs/BEHAVIOR.md` defines behavior and tests assert it.
- **Workflow:** branch per prompt; tag `pre-<id>`; one commit; never commit to `main`; never merge; the **push rule** (push only the prompt branch with `GIT_TERMINAL_PROMPT=0` set for that command; never `main`, never tags, never force; retry once then report; skip and report if there is no `origin`; never print a remote URL containing credentials; if verification is red do not commit and do not push); the human merges, pushes `main` and tags, and creates baseline tags. If the branch or partial work exists, inspect it, do not recreate or reset it.
- **Run-time rules:** no command longer than 25 minutes; never wrap a command in a retry loop; a failed command may be retried **once**, then stop and report; dirty `main` at the start of a prompt means STOP and ask the human; state which input method a test actually used.
- **Testing honesty and verification commands:** see 3.3. `npm run test:e2e` builds the production bundle and serves it with `vite preview` on strict port 4173, never against the dev server; a failing e2e test is never accepted as "flaky" without a reproduction attempt (repeat run with traces) and a documented root cause or an explicit planner decision.

## 3.3 Verification list for this project (replaces the generic "price-literal grep / database counts")

`npm run typecheck`, `npm run lint` (0 errors, 0 warnings), `npm run test` (skipped must be 0), `npm run build`, `npm run check:scope` (scans `src/` for banned patterns), `npm run check:dist` (scans `dist/`: `.env` values, localhost references, debug leftovers; exactly two react-router localhost allowances pinned to `react-router@7.18.5`), `npm run dev:check` (starts a dev server, expects HTTP 200, stops it), and **`npm run test:e2e` twice in a row, both fully green**. Report real counts: tests passed/failed/skipped, fixtures on disk versus manifest rows, bundle sizes.

## 3.4 Amendment and change-management rules **[DECISION]**

- Behavior changes enter the project as **numbered sections appended to `docs/BEHAVIOR.md` by the human**, committed on `main` as a docs commit, followed by a `pre-PN` tag and a push, **before** the prompt that depends on them. Later sections supersede earlier text.
- Implementation prompts **never edit `docs/*.md` or `CONVENTIONS.md`**. If a prompt conflicts with those files, the files win and the conflict is reported.
- New dependencies require explicit approval. The only dependency added since the original stack was approved explicitly: `@axe-core/playwright` (dev dependency, Prompt 13).
- Approval-gated or deferred items (never add without approval): case conversion, recipe JSON export/import, column remapping on replay, XLSX, accounts, AI, batch processing, public recipe sharing.
- A prompt may correct a test expectation only when the expectation contradicts the written specification (and must say so); it may never change an expectation to match the implementation's behavior.
- The planning workflow, not the implementation agent, decides the next phase (see Section 19).

# 4. Git audit

## 4.1 What is known (from reports and pasted output; **not** from inspecting the repository)

- Remote `origin` points at the GitHub repository `john-nelsongreat/cleansheet`, which is renamed to `tabelform` as part of publication. **[LOCAL]**
- Tags: `baseline-0` (initial commit with conventions and behavior spec) and `baseline-1` … `baseline-15` mapped as in the table in 2.2; `pre-P0` … `pre-P13b` mark the base of each prompt. `baseline-16` is expected only after Prompt 13b is merged **[UNKNOWN]**.
- `main` at `baseline-15` is commit `9a37213` "Merge P13 accessibility pass" (pushed). **[REPORTED]**
- `p13b-spreadsheet-verification` at `30d78f8` is pushed to `origin`; its parent is `9a37213`. **[REPORTED]**
- The tag `pre-P13` points one commit **before** the docs commit that precedes P13 (harmless; the P13 branch was created from the correct `main`). **[REPORTED]**
- GitHub Actions runs #1 to #6 (through the docs commit for Section 13) were green. **[LOCAL: screenshot]** CI runs for later merges are **[UNKNOWN]**.
- CI triggers on `main` pushes (branch pushes appeared not to trigger runs). **[UNVERIFIED]**
- `.cache/` is gitignored (generated large fixtures, spreadsheet verification cases, scratch). No `.env` exists.

## 4.2 What Qoder must verify (read-only)

Current branch and commit; `git status` (modified, staged, untracked); `git log --oneline --decorate --graph -30`; all branches (local and remote) and tags; whether `p13b-spreadsheet-verification` is merged; whether `baseline-16`, a Section 22 docs commit and `pre-P14` exist; whether `p14-sample-and-trust` exists and what it contains; any stashes; whether `main` is ahead of or behind `origin/main`. **Do not** commit, push, reset, rebase, stash, delete branches or tags, or switch branches without authorization. If the working tree is dirty with work you did not make, **stop and tell the human**.

# 5. Project structure (as reported; verify)

```
tabelform/                      (the repository root)
  CONVENTIONS.md                 working rules (human-edited)
  README.md                      status, run instructions, measured numbers, limitations
  docs/BEHAVIOR.md               behavior spec, sections 1..23 (human-appended)
  docs/PRODUCT_BRIEF.md          original product brief
  docs/PRODUCT_ADDENDUM.md       original product outline addendum
  docs/handoff/                  (this document, if added)
  verification/spreadsheets.md   Excel/LibreOffice evidence (P13b)
  fixtures/                      38 CSV fixtures + README manifest (frozen; append-only)
  fixtures/recipes/              8 recipe fixtures + their own manifest section
  src/
    core/
      import/                    decode, parse (delimiter detection), dataset building, limits, importCsv
      operations/                trim, removeEmptyRows, removeDuplicates, handleMissingValues, applyOperations, types
      schemas/                   Zod: operations.ts, recipe.ts
      recipes/                   store.ts (localStorage over an injected storage), compatibility.ts
      export/                    formula-like.ts, serialize.ts, filename.ts, result.ts
      types.ts
    compute/                     protocol.ts, compute-engine.ts, MainThreadEngine.ts, WorkerEngine.ts, revisions.ts
    worker/                      compute.worker.ts, handle-message.ts (pure), post-response.ts
    ui/                          App.tsx, Home, ImportPage, CleanPage, RecipesPage, NotFound, FileChooser, PagedTable,
                                 PreviewTable, download.ts, hidden-characters.ts, import-session*, cleaning-session*,
                                 clean/ (workspace components), export/ (ExportPanel, use-export-analysis),
                                 recipes/ (store provider, SaveRecipePanel), replay/ (ReplayPage, replay-session)
  tests/                         core/, compute/, worker/, ui/, scripts/, setup.ts   (Vitest; node default, jsdom opt-in)
  e2e/                           Playwright specs (smoke, import, clean, clean-p5, replay, recipes, export, worker, a11y, ...)
  e2e-perf/                      browser perf measurement specs (not part of the e2e gate)
  scripts/                       check-scope.mjs, check-dist.mjs, dev-check.mjs, build-fixtures.mjs, gen-large-fixture.mjs,
                                 perf-import.mjs, perf-ops.mjs, perf-export.mjs, spreadsheet-verification/*
  .github/workflows/ci.yml       install, typecheck, lint, test, build, check:scope, check:dist, Playwright, e2e
  playwright.config.ts, playwright.perf.config.ts, vite.config.ts (Vitest config inside), tsconfig.json, eslint.config.js
```

# 6. Technical architecture

## 6.1 Stack **[REPORTED]**

TypeScript (strict), React (19-compatible), Vite 8, Vitest 5 with React Testing Library, Playwright (chromium only), Tailwind CSS v4 (`@tailwindcss/vite`), React Router (7.18.5), Papa Parse, Zod, ESLint. npm (lockfile v3). Node `engines`: `^22.13.0 || >=24.0.0` (CI uses Node 24). Lucide React is declared but unused in `src/` (dropped for build cost in P3). `@axe-core/playwright` is a dev dependency. `npm audit`: 10 to 12 moderate advisories, **all dev-only** (`minimatch` via the ESLint toolchain), 0 in production dependencies (see I-04).

## 6.2 Layers and data flow

```
File (bytes, retained on the main thread)
  -> ComputeEngine (WorkerEngine by default; MainThreadEngine fallback)
       -> worker handler (pure) -> src/core (importCsv, applyOperations, previewStep, export functions)
  <- plain-data results (structured-clone-safe)
UI sessions (import-session, cleaning-session, replay-session) hold state; UI components render plain text only
```

- `src/core` is pure, deterministic and free of React, DOM and network. Every result is plain data (no classes, Maps, Sets or functions) so it can cross the worker boundary.
- **Imported dataset is immutable.** The working dataset is always derived: `applyOperations(imported, operations)`. Removing a step recomputes from the imported dataset (this is the undo).
- **The original uploaded bytes are retained untouched** on the main thread and are what "Download original file" returns (exact bytes).

## 6.3 Compute engine and worker **[REPORTED]**

- One long-lived module Web Worker, created lazily; **two dataset slots (current, staged)**.
- Requests: `import`, `apply`, `preview`, `stageImport`, `projectReplay`, `commitStaged`, `discardStaged`, `analyzeExport`, `exportCsv`. Responses wrap payloads in `result` (`{ id, type, revision, result }`); `needImport` / `needStagedImport` make the engine resend the retained bytes once.
- The worker caches the **last apply result** keyed by revision plus a canonical serialization of the operations; the cache is cleared when the current dataset changes (import, `commitStaged`). Exported bytes are posted with transfer.
- Revisions come from one monotonic allocator (`nextRevision()`), never reused; every response is compared with the revision captured at request time; superseded results are ignored (running jobs cannot be cancelled).
- **Fallback:** if `Worker` is unavailable or fails to start, the same core functions run on the main thread and a notice is shown.

## 6.4 UI routes

`/` (Home), `/import`, `/clean` (workspace + export section), `/recipes`, `/replay/:recipeId`, `*` (NotFound). All routes are client-side (relevant to deployment: a static host needs a single-page-app rewrite).

## 6.5 Testing architecture

- **Unit/integration (Vitest):** default environment `node`; DOM suites opt into jsdom with a `// @vitest-environment jsdom` docblock; global `testTimeout`/`hookTimeout` 15 s; Testing Library `asyncUtilTimeout` 10 s (set in `tests/setup.ts`).
- **e2e (Playwright, chromium):** the webServer builds the production bundle and serves `vite preview` on strict port 4173; **`reuseExistingServer` is false** (a leftover server on 4173 makes the run fail immediately, by design; stop it first). Downloads in tests read the Blob that the page creates (captured via `page.addInitScript`) for byte assertions, plus one test per flow that only asserts a real download event with the right `suggestedFilename()`.
- **axe:** `e2e/a11y.spec.ts` runs axe (WCAG 2.1 A/AA) on every route and key state at 1440 px and 375 px; serious/critical violations fail; no exclusions.
- **Perf scripts (manual):** `perf:import`, `perf:ops`, `perf:export` (Node), `perf:ui` (browser, `PERF_TARGET=preview` for the production build). No timing assertions.
- **Spreadsheet verification (manual):** `npm run verify:spreadsheets` (needs LibreOffice and/or Excel on Windows; not part of `verify` or CI).
- **Fixtures:** 38 CSV files with a manifest table (the manifest test checks both directions); expectations are derived by inspection, never from parser output.

# 7. Requirements and behavior (condensed; the authority is `docs/BEHAVIOR.md`)

## 7.1 Mandatory product requirements

- Original file kept separate and downloadable; destructive changes to originals never happen.
- Cells are strings; missing is `""`; no type inference; leading zeros and long identifiers survive; embedded newlines handled; record indexes, never physical line numbers.
- Preview computes the **complete** ordered result (not a visible sample) with the same code path as apply; cancel never mutates the working dataset.
- Replay is validated first; incompatible files must never be disguised as successful replays.
- Honest messaging: detection of formula-like values is not mitigation; no universal safety claims; no byte-identical export claim; unknown or unsupported conditions reported honestly.

## 7.2 Import (sections 2, 10 of BEHAVIOR)

Delimiter auto-detect over `, ; tab |` (samples first 50 records; manual override wins; comma fallback with a warning unless no candidate character appears anywhere); encodings UTF-8, Windows-1252, ISO-8859-1 (decodes as Windows-1252); leading BOM stripped; exactly one final line terminator removed; `headerRecordIndex` is 1-based over all parsed records (picker offers the first 20); records above the header are returned as ignored records; short rows padded with `""` and warned; long rows become **synthetic columns** (`Extra 1`, …); empty headers display as `Column N`; display names are always unique (`columnDisplayNames`); warning record indexes are 1-based data-record indexes, capped at 100 with `recordCount`. Limits: warn above 20 MiB or 200,000 records; hard stop above 50 MiB or 500,000 records (counts include the header). Malformed CSV returns explicit errors.

## 7.3 Columns and recipes identity

`Column { id, name (trimmed; "" for empty/synthetic), occurrence (1-based; shared counter for ""), rawHeader, synthetic }`. Recipes reference columns by **(name, occurrence)**. Unnamed and synthetic columns cannot be selected by name (shown greyed with a reason); "all columns" scopes include them.

## 7.4 Operations (sections 3, 12, 13)

- **Trim:** `String.prototype.trim` on data cells (headers unchanged); scope all or selected named columns; zero-width spaces are not trimmed.
- **Remove empty rows:** a row is empty when every cell is `""` after trimming; cells are not modified.
- **Remove duplicates:** keys all or selected named columns; keep first or last (survivor stays at its own position); case-sensitive by default; optional compare-after-trim (comparison only); collision-free key construction; rows with all-empty keys are equal to each other; report includes the kept record.
- **Handle missing values:** missing means exactly `""` (whitespace-only is not missing; a note tells the user to trim first); drop rows (any/all of selected columns) or fill with a literal (1 to 1000 characters); explicit named column scope required.
- `applyOperations` is pure and never partially applies; it returns `{ ok:true, dataset, rowSources, steps, cumulative }` or `{ ok:false, errors }`. `rowSources[i]` is the 1-based imported record index of working row `i`. Step reports: `rowsIn, rowsOut, rowsRemoved, valuesChanged, columnsAffected`, capped examples (20); cumulative compares final with imported via `rowSources`. `previewStep` uses the same code path.
- Case conversion is **deferred** (not in MVP).

## 7.5 Recipes and replay (sections 5, 6, 15 to 18)

- Recipe v1: `id, name (trimmed, 1 to 80, unique case-insensitively), schemaVersion 1, importSettings {delimiter "auto"|literal, encoding, headerRecordIndex 1..20}, operations (1 to 50), sourceColumns (informational, ≤500, named columns only), createdAt, updatedAt`. Strict schema. Never stores file data or file names.
- Storage: localStorage via an injected `KeyValueStorage`; keys `tabelform:recipes:v1:index` and `tabelform:recipes:v1:item:<id>`; max 50 recipes and 100 KiB each; corrupted items isolated and reported (never auto-deleted); index rebuilt if corrupt; quota and storage-unavailable errors are typed, never thrown; item-then-index writes with rollback.
- Compatibility (pure): a referenced `(name, occurrence)` missing in the new file **blocks the whole replay** (no partial replay, no remapping); extra columns, reordered columns and absent unreferenced source columns are harmless info; warnings: forwarded import warnings, `column-all-empty`, `all-columns-scope-column-count-changed`, `duplicate-header-occurrences-changed`.
- Replay screen: choose a recipe, choose a file (recipe's saved settings used; override per file allowed), staged import in the worker, compatibility check, projection, cumulative and per-step reports, paged projected table, **Confirm** (adopts the staged file and the recipe steps without re-importing, no "steps cleared" notice; warns when a workspace file exists) or **Cancel / leaving the page** (discards staged data, workspace untouched). **Confirm cannot be undone.**

## 7.6 Export (sections 7, 19, 20, 22)

- Defaults: UTF-8, **BOM off**, CRLF, comma. Options: BOM checkbox (inside an "Export options" disclosure), LF. Quoting when the field contains a comma, double quote, CR, LF, or has leading/trailing whitespace; every record ends with the terminator; zero rows export the header line only.
- Headers: raw header text; synthetic columns use generated names; empty and duplicate headers kept; the export panel counts them.
- File name: original name without extension + `-cleaned.csv` (invalid Windows characters replaced).
- **Formula-like detection** (on the final exported values, headers included): flagged if the first character is `=` or `@`, tab or CR; or `+`/`-` and the value is not a plain number, not phone-like (`^\+[\d\s().-]{5,}$`) and not a lone `+` or `-`. **Default is warn only.** Mitigation is an explicit user option that prefixes **only flagged values** with an apostrophe, shows the count, and never changes the data inside Tabelform.
- Separate "Download original file (unchanged)" returns the exact retained bytes.
- Evidence (one machine, en-US, Excel 16.0 build 20430, LibreOffice 26.8.2.2, see `verification/spreadsheets.md`): Excel garbles all non-ASCII text without a BOM; Excel evaluates `=`, `+`, `-`, `@` shapes without mitigation, LibreOffice only `=`; with mitigation all seven flagged shapes stayed text in both, **but the apostrophe is visible in the cell**; both programs reformat leading zeros, long numbers and date-like text on open.

## 7.7 Accessibility and quality requirements (section 21)

Skip link first; landmarks (header, nav "Main", main, footer); exactly one h1 per page; per-route document titles (Home exactly `Tabelform`; others `<Page> - Tabelform`); focus moves to the new h1 after navigation (`tabindex="-1"`); scroll regions are focusable with `role="region"` and a name; live regions exist before their content changes; do not add extra `role="status"` landmarks (several tests use a singular `getByRole('status')`); safety-relevant choices (the mitigation checkbox) are never hidden behind a disclosure; axe must stay at zero serious/critical findings.

## 7.8 Explicit exclusions for the MVP (Brief section 9 and Addendum section 9)

XLSX support; automatic date and number conversion; batch processing of multiple files; accounts or cloud synchronization; paid APIs or AI cleaning; charts, dashboards, statistics; public recipe library or sharing; manual cell editing; execution of imported code or formulas; claims of universal spreadsheet safety; paid integrations; anything that turns Tabelform into a general spreadsheet editor.

# 8. Current implementation status

## 8.1 Completed work

Everything in the table in 2.2 through P13b. Evidence level per prompt is shown there. Latest known measurements **[REPORTED]**:

- Unit tests: **738 passed, 0 skipped, 51 files** (P13b); P13 had 678 in 48 files. e2e: **80 tests in 9 files** (P13). Lint 0 warnings. `check:scope`: 64 files, 0 banned patterns. `check:dist`: 0 findings.
- Bundle (P13): main JS 505.51 kB (gzip 145.86), CSS 16.64 kB (gzip 4.27), worker chunk 130.45 kB.
- Performance (production preview, 100,000 rows × 6 columns, 6.3 MB): import longest main-thread block about 97 to 135 ms (was 512 ms before the worker); replay about 2.3 s wall with about 158 ms total blocked; export 0 long tasks (download event at about 405 ms). Node core import about 0.5 s. Single runs on a load-sensitive machine.
- **Distinguish:** unit/e2e/axe results above are agent-reported unless marked **[LOCAL]** in 2.2. Spreadsheet behavior is evidenced only for the one machine and versions listed.

## 8.2 Currently in progress

- **Prompt 13b merge** (`p13b-spreadsheet-verification`): branch pushed; merge and `baseline-16` tag **[UNKNOWN]**.
- **Prompt 14** (`p14-sample-and-trust`) has been written and issued to the human; execution status **[UNKNOWN]**. Scope: (1) a `nonAsciiCellCount` in the export summary and evidence-driven export copy (BOM sentence broadened to "any non-ASCII text", apostrophe stays visible, spreadsheet reformatting note, a data-aware non-ASCII sentence; BOM default stays off); (2) a bundled labelled **sample dataset** ("Sample data (fictional)", `src/assets/sample-customers.csv`, loaded through the normal import path as `sample-customers.csv`, "Try the sample file" on Home and the import empty state); (3) a top-level **error boundary**. It requires the human's BEHAVIOR **Section 22** docs commit and a `pre-P14` tag first (**[UNKNOWN]** whether done).

## 8.3 Upcoming work (approved direction)

- **P15:** a real responsive and visual review (programmatic checks such as tap targets and overflow, plus screenshots), committed screenshots for the README (via a manual script), and a README restructure aimed at readers (overview, features, screenshots, architecture, quick start, scripts, quality numbers, privacy and security, limitations, verification evidence, roadmap, licence placeholder, working-name notice).
- **P16:** deployment to a free static host with a single-page-app rewrite (all routes are client-side), correct MIME type for the hashed worker asset, no environment variables needed; recommendation **[recommendation, not a decision]**: Vercel (the user already has an account), after the human reads the current free-plan terms. Optional: security headers (a restrictive Content-Security-Policy such as `connect-src 'none'` would make "no network" enforceable) only if tested against the production build.
- Release housekeeping: naming and trademark check before any public promotion, repository visibility decision, licence choice (**[UNKNOWN]**, see Section 16), final README accuracy pass, a demonstration script.

## 8.4 Deferred work

| Item | Why deferred | Condition to resume |
|---|---|---|
| Case conversion | optional in the Brief; must not displace core operations | planner approval |
| Recipe JSON export/import | needs approval; would re-enter only through `parseRecipe` plus store limits | user approval after release |
| Column remapping on replay | replay is all-or-nothing by design | user decision |
| Progress bar / cancellation for long jobs | synchronous core work cannot be cancelled; documented limitation | measured need |
| Transferable/chunked row formats, paging protocol from the worker | clone cost was not dominant at 100k rows | measured need |
| Selecting unnamed/synthetic columns by name | opaque references | user decision |
| Spreadsheet checks in other locales/versions, Google Sheets, Numbers | out of scope for one machine | volunteer machines |
| Real screen-reader session, real-device testing | not available so far | human testing |
| `isolate: false` for Node test project (~47 s saving) | optional, risk of shared state | planner decision |
| Dependency advisory fix (dev-only `minimatch` chain) | requires a breaking `typescript-eslint` change | maintenance prompt after release |

## 8.5 Cancelled or rejected work

See Section 12.

# 9. Documentation and amendment status

## 9.1 `docs/BEHAVIOR.md` sections (cumulative; later supersedes earlier)

| § | Topic | Added |
|---|---|---|
| 1 to 9 | data model, import, operations, change counts, recipe compatibility, recipe storage, export and safety, schedule, deferred (Addendum 2) | start |
| 10 | amendments after P2: synthetic columns, unique display names, limits as MiB, delimiter fallback rule, UTF-8 warning wording, Worker deferral | after P1/P2 |
| 11 | after P3: immutable import, empty-row definition, warning indexes, paging, status line, e2e timeouts | after P3 |
| 12 | cleaning workspace: `/clean`, `applyOperations` contract, rowSources, steps = undo | before P4 |
| 13 | duplicates and missing values semantics | before P5 |
| 14 | Web Worker design, preview freshness | before P6 |
| 15 | recipes (Sprint 3): schema, storage, compatibility, replay concept | before P7 |
| 16 | recipe screens | before P8 |
| 17 | recipe replay: two worker slots, flow, new warning, determinism | before P9 |
| 18 | replay screen | before P10 |
| 19 | export | before P11 |
| 20 | export screen | before P12 |
| 21 | accessibility pass | before P13 |
| 22 | evidence-driven copy, sample dataset, error boundary, `nonAsciiCellCount` | **before P14; commit [UNKNOWN]** |
| 23 | export delimiter follows the imported delimiter, superseding 7 and 19 where they conflict | before the F1 prompt; commit be0544a (no `pre-F1` tag) |

Each amendment's status: authored by the planning workflow, appended and committed by the human, implemented by the matching prompt. Implementation/verification evidence is in 2.2. No amendment is known to have been rejected.

## 9.2 Known documentation discrepancies to check

- `README.md` still describes some items as pending that later prompts completed; each prompt updated it (the P13b report corrected the "never opened in Excel" sentence). Verify the README against the code, especially the status paragraph, test counts and the Home status line.
- The Home status line is asserted by two tests (`tests/app-shell.test.tsx`, `e2e/smoke.spec.ts`). Current expected text (after P12): "In development — CSV import, cleaning, recipes and export work; polish and deployment are still in progress." It must be updated, through the planner, once the project is released.
- `package.json` description was changed in P4; confirm it is accurate.
- `docs/handoff/` does not exist until the human adds this file.

# 10. Known issues register

| ID | Issue | Severity | Status | Evidence / notes |
|---|---|---|---|---|
| I-01 | `download.path: canceled` in e2e download tests | medium (test reliability) | **root cause unproven** | Failures only seen in export-flow tests under the measurements (control: 2/160 idle, 6/160 under CPU load); variants tried: anchor 10 s + URL 300 s (1/160, 1/160), anchor never removed (0/160, 6/160), `rel="noopener"` (1/160, 0/160), `target="_self"` (0/160, 4/160). Import-flow runs: 0/40 everywhere. Mitigation adopted: byte assertions read the captured Blob; one real-download event test per flow. If it recurs: repeat runs with traces and `download.failure()`; do not accept as "flaky" without a documented decision. `rel="noopener"` looked best (not proven; not adopted). |
| I-02 | Unit test timeouts under heavy machine load | low to medium | mitigated | node default environment, 15 s timeouts, `asyncUtilTimeout` 10 s. One full run took 443 s on a stressed machine (normal 90 to 110 s). |
| I-03 | `e2e/worker.spec.ts` "supersede" test has a thin 5 s status budget | low | open (planner decision) | one non-reproducible failure in 26 runs. |
| I-04 | 10 to 12 moderate `npm audit` advisories | low | open, deferred | all dev-only (`minimatch` via ESLint toolchain); 0 production; the forced fix is a breaking `typescript-eslint` change. Never run `npm audit fix --force` without approval. |
| I-05 | No cancellation or progress for long worker jobs; a worker that never answers would leave the status reading (hypothesis, never reproduced) | low | documented limitation | error boundary (P14) covers only render errors. |
| I-06 | Worker keeps one full result in memory (export cache) | low | by design | cleared on import/commit. |
| I-07 | Replay **Confirm** cannot be undone | low | by design | the confirm area warns. |
| I-08 | Spreadsheet programs reformat leading zeros, long numbers, dates; Excel loses digits beyond 15; LibreOffice normalizes CRLF inside a quoted field | info | documented | not Tabelform bugs; user copy to be updated in P14. |
| I-09 | `eslint.config.js` line-ending warning (CRLF to LF) | cosmetic | open | |
| I-10 | `pre-P13` tag points one commit early | cosmetic | open | harmless. |
| I-11 | CI status after the latest merges unknown; first Linux runs were green | unknown | **[UNKNOWN]** | check the Actions tab. |
| I-12 | Leftover preview server on port 4173 makes `npm run test:e2e` fail immediately | operational | by design | `Get-NetTCPConnection -LocalPort 4173 -State Listen`, then stop that process. |
| I-13 | Single-machine, single-locale spreadsheet evidence | info | documented | |
| I-14 | Two agent sessions working in the same working tree at once can corrupt branch state | operational | **rule** | only ONE session may work in the repository at a time. |
| I-15 | Vitest suite is slow to start on the user's machine (about 17 jsdom environments, many workers) | low | open | optional isolation change deferred. |

# 11. Development roadmap

**Immediate priorities:** reconcile state (Section 18 and 19); merge/verify Prompt 13b (human); append Section 22 and run Prompt 14.

**Short term:** P14 (sample dataset, export copy from evidence, non-ASCII hint, error boundary); P15 (responsive/visual review, screenshots, README restructure); P16 (deployment).

**Medium term (post-release maintenance):** dependency/advisory update prompt; test-infrastructure tuning (worker supersede budget, optional `isolate: false`); broader spreadsheet evidence if volunteers exist.

**Long term / optional (approval required):** recipe JSON exchange; column remapping; case conversion; progress and cancellation; other file formats are **excluded** unless the scope is formally reopened.

Acceptance of a prompt means: all verification gates green (including the e2e suite twice in a row), the report complete with real numbers, no frozen file touched, and the human's local confirmation before merge.

# 12. Cancelled, rejected or superseded decisions (do not reintroduce silently)

- Google Stitch UI workflow (abandoned by the user).
- Stitch mock-screen content: persisted sessions/IndexedDB, preset cleaning routines, Preferences screen, "100 MB" capacity claim, unverified "0 bytes transmitted" claims.
- Any backend, database, accounts, paid or AI service, analytics, telemetry.
- XLSX/ODS export or import. (A Qoder session once aimed at "an xlsx export" by mistake: **Tabelform exports only CSV**; fods/xlsx conversions in the verification scripts are read-back tools only.)
- Fuzzy column matching or partial replay (replaced by all-or-nothing blocking).
- Automatic formula mitigation (replaced by warn-only default plus explicit opt-in).
- Papa Parse's `escapeFormulae` option (too broad; it would corrupt legitimate negative numbers and phone numbers).
- Using the Vite dev server for end-to-end tests (replaced by the production build).
- Reusing a running server in e2e (`reuseExistingServer` is false).
- Lucide icons in `src/` (dropped for build-cost reasons; dependency still declared).
- Adopting `isolate: false` for tests (not adopted).
- Deleting or rewriting the P3.1/P13 download lifecycle without evidence (control behavior kept).

# 13. Outstanding questions for the user (do not guess)

1. Has Prompt 13b been merged and tagged `baseline-16`? Has the Section 22 docs commit been made, and does `pre-P14` exist?
2. Has Prompt 14 been started or completed? What is on `p14-sample-and-trust`?
3. What do the GitHub Actions runs show for recent `main` pushes?
4. **Licence:** none chosen yet; the README should say so until the user decides.
5. **Hosting:** confirm the free static host (Vercel recommended) and whether to enable security headers.
6. **Repository visibility and naming:** the repo is private; making it public requires the name check described in the Brief (section 11).
7. Screen-reader and real-device testing: who performs it, if anyone?
8. Are other-locale or other-version spreadsheet checks wanted?
9. Is a demonstration script or portfolio write-up wanted beyond the README?

# 14. Qoder operating instructions

## 14.1 Principles

- **Preserve existing work.** Do not rewrite working components, duplicate functionality, discard unfinished work or refactor without a prompt that asks for it.
- **Inspect before modifying.** Read `CONVENTIONS.md` first, then the relevant `docs/BEHAVIOR.md` sections, then the code you will touch.
- **Follow the numbered prompt you are given exactly.** Recovery check first (status table DONE/PARTIAL/TODO); do only PARTIAL/TODO; never rewrite DONE files; obey the feature freeze; stop on baseline failures (dirty `main`, missing tags, wrong base) and report instead of improvising.
- **Report deviations.** If a prompt is ambiguous or contradicts the written specification, follow the specification and say so; never silently decide a consequential question.
- **Evidence before claims:** run the gates, quote real numbers, state what could not be verified. A feature is complete only when its behavior is documented, success and failure states exist, edge cases are tested, the UI communicates errors and limits, it works in the surrounding workflow and the production build succeeds.
- **Security and safety:** no secrets in output, logs or commits; never open spreadsheet applications with anything other than harmless generated files; never install, update or download software without explicit approval; no destructive Git operations; no network calls from `src/`.
- **One agent session at a time** in the repository. If `git status` shows changes you did not make, stop and tell the human.
- **Communication:** be accurate and direct; ask for clarification only when necessary; do not ask for information already established here.

## 14.2 Standard prompt skeleton (the planner writes prompts in this shape; follow it)

```
STEP 0  read CONVENTIONS.md first (and the named BEHAVIOR sections); confirm repo root; STOP conditions
RUN-TIME RULES, KNOWN FACTS (do not rediscover)
STEP 1  RECOVERY CHECK: status table with detection hints; branch/tag setup (T0); tasks T1..Tn
STEP 2  FEATURE FREEZE (what must not be touched) and "assertions that must keep passing unchanged"
STEP 3  SECRETS AND SAFETY
STEP 4  BUILD RULE
STEP 5  VERIFY (typecheck, lint 0 warnings, test with 0 skipped, build, check:scope, check:dist, dev:check, e2e twice in a row)
STEP 6  COMMIT (one commit) AND PUSH (branch only), only if everything is green
STEP 7  REPORT (mandatory sections, "none" where empty)
```

## 14.3 Environment facts

- The user's machine: Windows (PowerShell), Node 24.x. The agent's shell is sometimes Git Bash; give PowerShell-correct commands for the human.
- The machine can be slow (a very slow `npm ci`; unit runs of 90 to 450 s under load). Do not mistake load for defects, but do not accept unexplained failures either.
- Ports: dev 5173, preview 4173 (both strict).
- `npm ci` can fail on network resets; then `node_modules` is incomplete: reinstall (`npm ci --prefer-offline`) before running checks.
- PowerShell treats `<text>` as an operator: never put angle-bracket placeholders in commands.

# 15. Mandatory audit-prompt generation (do this before any new implementation)

Before starting **any** substantial implementation, construct a **project-specific, read-only audit prompt** for your own use, then execute it. It must not modify files, commit, push, reset, delete, install or run anything outside the project's standard read-only commands.

## 15.1 What the audit prompt must cover

1. **Project integrity:** directory structure versus Section 5; missing or duplicate files; configuration files; presence of `CONVENTIONS.md`, `docs/BEHAVIOR.md` (confirm which sections 1 to 23 exist, especially 23), `docs/PRODUCT_BRIEF.md`, `docs/PRODUCT_ADDENDUM.md`, `verification/spreadsheets.md`, fixtures and manifests.
2. **Git integrity:** the items in 4.2; branches that contain relevant unmerged work (`p13b-spreadsheet-verification`, `p14-sample-and-trust`); tag inventory versus 2.2; whether `main` equals `origin/main`.
3. **Implementation integrity:** what exists versus Section 6 to 8 (core modules, engine, worker requests, routes, export, recipes, replay); code quality and architectural consistency (core free of React/DOM/network; UI calling only core and the engine); dependency list versus 6.1; any `TODO` or dead code; banned patterns (`npm run check:scope`).
4. **Documentation integrity:** `README.md` versus reality (status paragraph, counts, scripts), `BEHAVIOR.md` versus tests, Home status line versus tests, discrepancies listed in 9.2.
5. **Testing integrity:** run the standard read-only gates one at a time and record real results: typecheck, lint, unit tests (skipped must be 0), build, `check:scope`, `check:dist`, `dev:check`; run `npm run test:e2e` only if nothing is listening on port 4173 and only once for the audit; count fixtures versus manifests; note anything untested.
6. **Project continuity:** completed, current, outstanding and deferred work versus Section 8; blockers; the immediate priorities.

## 15.2 Required output of the audit: a reconciliation

A table that compares, for each item: **what this handoff reports**, **what the repository actually contains**, and a status (**confirmed**, **missing**, **outdated**, **inconsistent**, **needs clarification**). Include the git state, gate results and any discrepancy with the numbers in Section 8. Do not "fix" discrepancies during the audit; list them.

# 16. Implementation reporting and progress reconciliation

## 16.1 The reporting workflow (important)

- The project uses a **human-mediated** workflow: you execute a numbered prompt, produce a report, the user copies it into the project's **planning and review workflow**, which evaluates it against the specification and prior phases, then issues corrections or the next prompt.
- Reports therefore are not necessarily files in the repository; do not assume a missing report means missing work, and do not assume reports exist on disk.
- **Authority:** the planning and review workflow decides the next phase and writes the next prompt. You may *propose* the next step; you must **not** start implementing a new phase on your own, and must not skip outstanding mandatory work to advance.

## 16.2 Mandatory report request (after your audit)

After completing the audit, ask the user for the **latest implementation report** (or, if there is none, a description of the current position). Establish: the last prompt/milestone issued; what the agent reported as completed; what remains; whether corrections were requested and implemented; whether the last prompt was accepted and merged; the next prompt the user intends to run. Do not ask for anything already established in this handoff or by your audit.

## 16.3 Analysing a supplied report

Extract: prompt identifier, objective, work completed, files created/modified, decisions, tests and their results, errors, outstanding and deferred items, limitations, recommendations. Compare with the repository and classify each claim as: (1) reported and independently verified; (2) reported but unverified; (3) implemented but not mentioned; (4) reported complete but apparently incomplete; (5) ongoing; (6) not implemented; (7) needs clarification. Do not accept completion on faith, and do not conclude work is missing only because it is not on the current branch (check unmerged branches).

## 16.4 Report format for every prompt you execute

Every report must be self-contained and include: project name; prompt identifier and the original objective; **recovery table at start and end**; what was done per task; how to run, stop, test and measure (PowerShell); how to revert and how the human merges, tags the next baseline and pushes, plus the result of your automatic branch push (success or exact error; remote name only); **verification results with real numbers** (including both e2e runs); deviations and decisions; files created and changed, and changed existing tests with reasons; what was not verifiable and why; README delta; found-but-not-fixed items; `.env` present yes/no; questions and facts the planner needs for the next prompt. Distinguish implemented, tested and verified. Say "none" where a section is empty. Never claim completion without evidence.

# 17. Immediate next actions for Qoder

1. Read this document completely, then read `CONVENTIONS.md`, `docs/BEHAVIOR.md`, `README.md` and `verification/spreadsheets.md` in the repository.
2. Confirm you are the only agent session working in the repository.
3. Generate your read-only audit prompt (Section 15) and execute it; do not modify anything.
4. Produce the reconciliation (15.2) and present it to the user.
5. Ask the user for the latest implementation report or current position (16.2); analyse it (16.3).
6. **Wait** for the next numbered prompt from the planning workflow. Do **not** begin Prompt 14, 15 or 16 or any other implementation on your own initiative. If the user pastes a prompt, follow its recovery section first.
7. Expected next items (recommendations, in order, subject to the planner): merge and tag Prompt 13b; the human appends BEHAVIOR Section 22, tags `pre-P14` and pushes; Prompt 14; Prompt 15; Prompt 16.

---

## Appendix A — Command notes for the human (PowerShell)

```powershell
cd <the clone directory>
git status
git log --oneline --decorate -10
git tag --list "baseline-*"
npm run verify          # typecheck, lint, test, build, check:scope, check:dist, dev:check
npm run test:e2e        # builds, serves the production bundle on 4173, never reuses a server
```

- Run commands **one at a time**; stop on the first failure.
- If port 4173 is occupied: `Get-NetTCPConnection -LocalPort 4173 -State Listen | Select-Object OwningProcess`, inspect with `Get-Process -Id 1234` (use the real number), then `Stop-Process -Id 1234 -Force` only if it is a leftover node process.
- Merge after verification (never before): `git switch main`, `git merge --no-ff <branch> -m "Merge <title>"`, `git tag baseline-N`, `git push origin main --tags`.

## Appendix B — Key numbers and tools (point-in-time)

| Item | Value | Source |
|---|---|---|
| Unit tests | 738 passed, 0 skipped, 51 files | P13b report |
| e2e tests | 80 (9 files), two consecutive green runs at P13 | P13 report |
| axe | 21 tests, zero findings of any impact, no exclusions | P13 report |
| Fixtures | 38 CSV + 8 recipe fixtures | P11 and P7 reports |
| Bundle (P13) | JS 505.51 kB (gzip 145.86), CSS 16.64 kB, worker 130.45 kB | P13 report |
| Spreadsheet evidence | Excel 16.0 build 20430, LibreOffice 26.8.2.2, en-US, 2026-11-11 | P13b report |

## Appendix C — Glossary

**Recipe:** an ordered, saved list of cleaning steps plus import settings. **Replay:** applying a recipe to a freshly imported file through a staged import, with a compatibility preflight, a projected full result, and confirm or cancel. **Staged import:** an imported file held in the worker's second slot, not yet part of the workspace. **Synthetic column:** a column Tabelform adds for cells beyond the header width. **Formula-like value:** a value whose first character (or shape) a spreadsheet program may interpret as a formula. **Baseline tag:** `baseline-N`, created by the human on the merge commit of a verified prompt. **pre-PN tag:** the base of prompt N, created before the prompt starts.
