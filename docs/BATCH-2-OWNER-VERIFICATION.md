# Batch 2 Owner Verification Report

**Verification date:** 2026-12-11
**Branch:** `batch2-owner-verification-closure`
**Base commit:** `1ebe6ec9e2ac358bd21226e4b151e7464b0a444f` (`origin/main`)
**Branch tip before this report:** `7f28b80` (previous report + E2E files)
**Verification commit:** the commit that contains this report; its exact SHA is reported in the PR and the final hand-off. All results below were produced from the working tree committed there.

## 1. Executive result

Batch 2 — persistent project foundation and multi-dataset workspace — is verified against the B2.1–B2.6 roadmap criteria. All eight required gates pass, the complete Playwright suite passes with no failures, and the checks previously listed as deferrals were actually performed:

- Real browser-enforced IndexedDB quota exhaustion produced a genuine `QuotaExceededError`, not a simulated application error.
- A real Chromium browser process was killed mid-transaction; the same on-disk profile was relaunched and showed zero partial records, then accepted new writes.
- Keyboard-only operation, focus visibility, Enter/Space activation, native-confirm cancel/accept and focus return, mobile-navigation focus/Escape, and validation/error announcements are covered by automated browser tests.
- Responsive checks cover 320, 375, 640, 768, 1024 and 1440 px for the projects list and overview in empty, populated and error states.
- Axe checks cover the projects list and overview in light and dark themes in empty, populated and error states, with no serious or critical violations.

| Gate | Command | Result |
|------|---------|--------|
| Typecheck | `npm run typecheck` | **PASS** |
| Lint | `npm run lint` | **PASS** (0 errors, 0 warnings) |
| Unit tests | `npm run test` | **953 passed / 71 files / 0 failed** |
| Build | `npm run build` | **PASS** |
| Scope guard | `npm run check:scope` | **PASS** — 81 files, 0 banned patterns |
| Dist guard | `npm run check:dist` | **PASS** — 0 findings |
| Dev server smoke | `npm run dev:check` | **PASS** — HTTP 200 |
| E2E | `npm run test:e2e` | **181 passed / 181 total / 0 failed** (19 files, 7.0 min) |

The earlier report's "166/167 with one pre-existing failure" result is superseded. The line-438 failure was an order-dependent race in the test, not a product defect and not a reason to accept a failing test. It is fixed and the full suite passes.

## 2. Corrections to the previous report

The previous report contained three incorrect or incomplete claims. They are corrected here:

1. **Line 438 was not a pre-existing product/test mismatch.** The test asserted `ALPHA-ONLY-VALUE` immediately after choosing the file, before the asynchronous `Table preview` heading had rendered. The assertion now waits for the preview heading; the test passed 3/3 with `--repeat-each 3`, and the full suite passed 181/181.
2. **Quota exhaustion was not blocked by the Chromium build.** The previous test only asserted `true` after documenting a CDP limitation. This branch uses `Storage.overrideQuotaForOrigin` before the app first touches storage and keeps the CDP session attached for the whole test; the browser then enforces a real 4 MiB quota.
3. **Interrupted-write recovery was not physically induced.** The previous test attempted `Page.crash`, which tears down the shared Playwright browser connection in this harness. This branch launches an isolated Chromium with a persistent profile and kills the real browser process mid-transaction.

The previous report's statement that these checks were "accepted by the owner" is withdrawn. They were executed for this report. The one check not performed is a manual screen-reader review, which remains explicitly outstanding and is not claimed as complete.

## 3. B2.1–B2.6 verification

Each task was checked individually against its roadmap wording. Passing a related test was not treated as sufficient by itself.

### B2.1 — Project domain model and validation — PASS

- `src/core/projects/model.ts` defines `PROJECT_SCHEMA_VERSION`, a strict Zod project schema, project/dataset/version/activity/source-file records, stable string IDs (default `crypto.randomUUID`), timestamps, `archivedAt`, `datasetIds` and `sourceFileIds`.
- Dataset rows cannot be embedded: the project schema is `.strict()` and a unit test proves a `rows` field is rejected. `createProjectRecord` serializes only metadata.
- `tests/core/projects/model.test.ts` covers valid creation/serialization, name limits, malformed stored records, unsupported schema versions, unknown fields, legacy activity-sequence defaulting, source-file hash metadata, dataset-version shape rules, and (new in this branch) 100 default-generated IDs being unique.
- Malformed stored projects are rejected by `validateProject` and reported by the repository rather than silently overwritten (`e2e/projects.spec.ts:324`).

### B2.2 — Project persistence repository — PASS

- `src/core/projects/repository.ts` implements create, read, update, list, archive, restore, delete, source-file storage, dataset/version operations and activity in IndexedDB. Multi-record operations use real transactions and abort on failure.
- Project metadata, source bytes and datasets are stored in IndexedDB, never `localStorage`. Source originals are Blobs with SHA-256 hashes.
- Verified against real browser storage: reload persistence (`e2e/projects.spec.ts:11`), multiple imported Blobs and hashes (`:49`), malformed records (`:324`), unavailable storage (`:345`), late-write rollback (`:355`), permanent-delete isolation (`:482`), stale-tab schema upgrades (`:1051`), and backup-restore rollback (`:1005`).
- Real quota exhaustion, transaction rollback and recovery: `e2e/quota.spec.ts` (details in §4.1).
- Real browser-process termination during an in-flight write: `e2e/interrupted-write.spec.ts` (details in §4.2).
- Large-file measurement at the current 50 MiB limit: §4.3.
- Unit coverage for quota/security/cross-realm/invalid-state error mapping: `tests/core/projects/repository-errors.test.ts`.

### B2.3 — Project list and creation flow — PASS

- `src/ui/ProjectsPage.tsx` supports create, open, rename, archive, restore and confirmation-gated permanent deletion. The native confirmation states that files, datasets and activity are deleted and that the action cannot be undone.
- Empty (`No projects yet.`), loading (`Loading projects…`, `role="status"`), error (`role="alert"`) and populated states are implemented.
- Component tests (`tests/ui/projects.test.tsx`) cover create, rename with stable identity, archive/restore and the honest empty state.
- Keyboard-only tests cover the full create/archive/restore/delete flow, tab order, visible focus, Enter/Space activation, confirm cancel/accept, focus return and absence of traps (`e2e/projects-keyboard.spec.ts`).
- Responsive and reload persistence are covered by `e2e/projects-responsive.spec.ts` and `e2e/projects.spec.ts:11`.
- Manual screen-reader review was not performed; it is an outstanding manual check, not represented as complete.

### B2.4 — Project overview workspace — PASS

- `src/ui/ProjectOverviewPage.tsx` shows project metadata, datasets, version history/provenance, recent activity and honest empty cards for saved analyses, dashboards, reports and workflows. It displays no fabricated metrics or sample user data.
- Empty, populated and missing-project error states are covered through the UI; the error state offers `Return to projects`.
- Project scoping and navigation are covered by `e2e/projects.spec.ts:438` (recent projects and cross-project isolation) and `:1076` (archive refreshes activity and disables imports).
- Accessibility: the route heading receives focus after the asynchronous project load, landmarks/headings are present, and axe checks pass in both themes for empty, populated and error states (12 tests in `e2e/projects-a11y.spec.ts`).
- Manual screen-reader review remains outstanding.

### B2.5 — Multi-dataset project relationships — PASS

- `ProjectRepository.addImportedDataset` writes the source file, dataset and first version to one transaction with stable references. `sourceFileIds`/`datasetIds` use set semantics.
- Two reviewed CSV imports remain distinct datasets with matching source hashes; original Blobs are retained after dataset unlinking (`e2e/projects.spec.ts:49`, `:171`).
- Derived-child orphan prevention is enforced in `removeDatasetReference`: a parent with any child whose `parentDatasetId` matches is rejected with "Remove derived datasets before removing their parent dataset." The explicit browser test seeds a parent and child and verifies the rejection after reload (`e2e/projects.spec.ts:218`).
- Project isolation is verified by the recent-projects test and permanent-deletion test (`e2e/projects.spec.ts:438`, `:482`).

### B2.6 — Project activity and recent-item navigation — PASS

- Activity kinds cover project creation/rename/archive/restore, source import, dataset creation/removal and later-batch events. Each project gets a monotonically increasing sequence via `nextActivitySequence`.
- Summaries are fixed strings; no cell values or filenames are placed in activity text. The multiple-import test asserts the sequence `[5,4,3,2,1]`, fixed kinds, and that summaries contain neither `Ada` nor `A-001` (`e2e/projects.spec.ts:160-168`).
- `listActivity` orders events; the overview only links activity to datasets that still exist; archive updates activity immediately.
- The home screen lists the three most recently updated active projects (`src/ui/Home.tsx`), backed by `listProjects` sorting on `updatedAt`. Recent-project navigation and isolation are covered by `e2e/projects.spec.ts:438`.
- Operation-applied/analysis/dashboard events remain for later batches where those features exist; no placeholder events are fabricated.

## 4. Real storage stress evidence

### 4.1 Browser-enforced quota exhaustion — genuinely induced

`e2e/quota.spec.ts`:

- Opens a CDP session before the first app navigation and calls `Storage.overrideQuotaForOrigin` with a **4 MiB** quota (`4,194,304` bytes). The session stays attached because detaching removes the override.
- Creates one project, then fills a separate `quota-fill` IndexedDB database with real writes: 256 KiB chunks until failure, then smaller chunks (64/16/4/1/0.25 KiB). Result: **15 records, 3,932,160 bytes written**, then the next 256 KiB write produced a genuine `DOMException` named **`QuotaExceededError`**.
- Attempts a second project. The app shows `role="alert"` containing **"Browser storage is full"**.
- Inspects IndexedDB: only the original project remains, with exactly one `project-created` activity; the failed transaction left no partial project or activity record.
- Confirms the original project still opens.
- Deletes the project through the UI, resets the quota override by omitting `quotaSize`, verifies `overrideActive` is false, and successfully creates a new project.

This is a real browser-enforced quota error, not a mocked `QuotaExceededError`. It is also not a claim of physical disk exhaustion: the quota was imposed through Chromium's test control. The existing simulated-error tests in `e2e/projects.spec.ts` (~355 and ~1010) remain separate and are not presented as physical quota evidence.

### 4.2 Interrupted write — real browser process kill

`e2e/interrupted-write.spec.ts`:

- Launches an isolated Chromium with a persistent `user-data-dir` and the production preview URL.
- Instruments only observation plus a same-transaction blocker: a 30 MiB CSV is imported, and a 96 MiB Blob is queued in the same real `sourceFiles` readwrite transaction so the transaction cannot commit before the kill. The instrumented wrapper does not change the app's transaction boundaries.
- Clicks `Continue to cleaning`, waits until the app's source-file add is queued, and asserts the transaction has **not** completed.
- Reads the real browser PID through the browser-level CDP `SystemInfo.getProcessInfo`, kills that process, and waits until Playwright reports the browser disconnected. This is a process termination, **not** a reload, route change or graceful context close.
- Relaunches the same on-disk profile in a new browser process. After recovery:
  - `projects: 1`, `sourceFiles: 0`, `datasets: 0`, `datasetVersions: 0`, `activity: 1`;
  - the only activity is project creation; no source-import or dataset-created event exists;
  - the project's `sourceFileIds` and `datasetIds` are empty;
  - a subsequent normal CSV import succeeds and appears on the overview.

Limitation: this exercises Chromium on Windows in this repository's test harness. It proves transaction atomicity across a forced process death; it is not a power-loss or filesystem-corruption test.

### 4.3 Large-file measurement

A temporary probe (not committed) imported a **49 MiB** CSV (`51,380,233` bytes, one large quoted cell) through the real UI on local headless Chromium:

- preview ready: **95.35 s**
- project save: **6.12 s**
- total: **101.47 s**

The 50 MiB import limit remains unchanged. This clears the previous "unmeasured" item, but it is a warning for future large-payload work: near-limit files are slow in this environment and should be optimised or chunked before expanding dataset/version payloads.

## 5. Keyboard and focus evidence

`e2e/projects-keyboard.spec.ts` (3 tests, all passing):

1. **Tab order, visible focus, Enter/Space, confirm, no trap**
   - Exact 13-stop tab order from skip link through brand, documentation, theme, navigation, `Back to home`, name, description and `Show archived`.
   - `:focus-visible` is asserted with a real outline or shadow at the name field, submit button, archive action, delete action and mobile menu trigger.
   - Creates a project with typing + `Enter`; archives and restores with `Space`; navigates back with `Enter`.
   - Native `window.confirm`: dismiss leaves the project and focus on `Delete`; accept deletes the project.
   - Tab past the last control leaves the page rather than trapping focus.
2. **Mobile navigation**
   - Opens with `Enter` and `Space`, moves focus to the first link, closes on `Escape` and returns focus to the trigger.
   - Tab order inside the open navigation is correct, and tabbing past the last link enters page content rather than looping.
3. **Labels/validation/errors**
   - `Project name` and `Description (optional)` have accessible labels; the name field is `required` and invalid when empty.
   - Submitting the disabled empty form does not navigate or lose focus.
   - A storage failure produces a visible `role="alert"` with the actionable "Project storage is unavailable" message.

Two real accessibility defects were found and fixed while adding these tests:

- The mobile sidebar changed `visibility` as part of a CSS transition, so the first link could not receive focus in the same frame. `src/ui/App.tsx` now removes `visibility` from the transition and focuses the first link on the next animation frame.
- The project overview heading was not focused after asynchronous loading. `src/ui/ProjectOverviewPage.tsx` now focuses it once per loaded project.

## 6. Responsive evidence

`e2e/projects-responsive.spec.ts` (10 tests, all passing):

- Dedicated no-sideways-scroll checks at **320x568, 375x667, 768x1024, 1024x768 and 1440x900**.
- A full state loop at **320, 375, 640, 768, 1024 and 1440** covering:
  - empty overview,
  - populated overview after a real import,
  - populated projects list,
  - missing-project error state.
- Every state asserts `document.documentElement.scrollWidth <= clientWidth`; no state scrolls the page sideways.
- Project creation is additionally exercised at mobile small, desktop small and desktop large.

## 7. Accessibility evidence

`e2e/projects-a11y.spec.ts` (12 tests, all passing) runs axe with `wcag2a`, `wcag2aa`, `wcag21a` and `wcag21aa` against:

- projects list: empty, populated, storage-error;
- project overview: empty, populated, missing-project error;
- every state in **both light and dark themes**.

No serious or critical violations were found. Two real issues were fixed:

- The dataset remove button's accessible name was `Remove <name> from project`, which did not contain its visible text `Remove from project` (WCAG 2.5.3 Label in Name). It is now `Remove from project: <name>`.
- The focus fixes described in §5 (mobile navigation and overview heading).

Manual screen-reader testing (VoiceOver/NVDA) was **not** performed. Automated axe and keyboard tests do not replace it, and this report does not claim it.

## 8. Line 438 resolution

The failing test was:

`e2e/projects.spec.ts:438 — shows recent projects and keeps datasets and activity isolated by project`

Cause: after `setInputFiles`, the test immediately asserted the parsed cell text. The preview renders asynchronously after parsing, so on slower runs the assertion fired before the table existed. The prior report misdiagnosed this as an expectation that the cell should appear on the project overview page; the test actually asserts it on the import preview and later asserts it is **not** visible on the overview.

Fix: wait for the `Table preview` heading before asserting `ALPHA-ONLY-VALUE`. No assertion was weakened and no product code was changed for this test. Current evidence:

- targeted test with `--repeat-each 3`: **3/3 passed**;
- full E2E suite: **181/181 passed**.

## 9. Remaining limitations and outstanding checks

- **Manual screen-reader review is outstanding.** Automated axe and keyboard tests passed, but no VoiceOver/NVDA session was performed.
- **Large files are slow at the limit.** The 49 MiB measurement took 101.47 s total. The limit remains 50 MiB; expanding dataset/version payloads requires profiling and likely chunking/streaming work first.
- **Interrupted-write coverage is Chromium/Windows-specific.** It proves atomic rollback across a real browser-process kill in this harness; it does not test power loss, filesystem corruption or other browsers.
- **Quota is browser-enforced but test-controlled.** The 4 MiB limit was imposed through CDP. It is not physical disk exhaustion.
- **Existing simulated quota tests remain.** They are clearly distinct from the new real-quota test and are not evidence of physical exhaustion.
- No production XLSX parser, OPFS adoption, cloud sync, deployment or release is included. Batch 4 was not started.

## 10. PR #21 and ancestry

- PR #21 (`batch3-owner-verification-closure`, tip `9773ed1`) is open and based on the same `1ebe6ec` base. It contains four documentation commits: a Batch 3 application-verification report and Batch 3 roadmap status/exit-criteria changes.
- Its roadmap diff does not touch the Batch 2 section or B2 statuses. It does contain one sentence in the Batch 4 dependency note saying B2 remains `[P]`; after this branch's B2 verification, that sentence is stale and needs a one-line update when PR #21 is rebased. This branch does not edit it to avoid competing with PR #21's owned Batch 3 changes.
- No merge, rebase, force-push, main push, tag or deployment was performed. This branch is not based on PR #21 and does not overwrite its Batch 3 work.

## 11. Files changed on this branch

| File | Change |
|------|--------|
| `src/ui/App.tsx` | Mobile navigation focus fix: focus first link on the next frame; remove `visibility` from the slide transition. |
| `src/ui/ProjectOverviewPage.tsx` | Focus the overview heading once after async load; make the dataset remove label contain its visible text. |
| `tests/core/projects/model.test.ts` | Added default-ID uniqueness test (B2.1). |
| `e2e/projects.spec.ts` | Line-438 race fix; updated two remove-button accessible-name queries. |
| `e2e/quota.spec.ts` | Replaced placeholder with real browser-enforced quota exhaustion, rollback and recovery. |
| `e2e/interrupted-write.spec.ts` | Replaced `Page.crash` attempt with real browser-process kill, same-profile relaunch and recovery assertions. |
| `e2e/projects-keyboard.spec.ts` | New keyboard/focus/dialog/validation regression suite. |
| `e2e/projects-a11y.spec.ts` | Expanded to 12 axe tests across list/overview states and both themes. |
| `e2e/projects-responsive.spec.ts` | Added 640 px and all-state breakpoint coverage. |
| `docs/BATCH-2-OWNER-VERIFICATION.md` | This report. |
| `docs/DEVELOPMENT-ROADMAP.md` | B2.1–B2.6 marked `[x]` with date/report reference; verification closure recorded. |
| `docs/BATCH-0-2-AUDIT-REMEDIATION.md` | Dated addendum recording that its B2 "unmeasured" statements are superseded. |

No other application source, dependency or configuration changes were made.

## 12. Statement

**Batch 2's B2.1–B2.6 criteria pass individually and collectively. The full unit and E2E suites pass. The checks previously deferred were executed, with the exact methods and limitations recorded above. B2.1–B2.6 are therefore set to `[x] IMPLEMENTED — OWNER VERIFIED (2026-12-11)` with a reference to this report.**

This report does not claim a manual screen-reader review, physical disk exhaustion or large-payload performance readiness.
