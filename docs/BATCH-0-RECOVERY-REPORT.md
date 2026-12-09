# Batch 0 recovery report — current state, baseline and legacy reconciliation

- Date: 2026-12-09
- Prepared on: `s0-batch0-recovery`, based on `origin/main` at `d312b8da940c6a5507e38e73809e2ff07185352f`
- Tasks covered: S0.1, S0.2, B0.1, B0.2, B0.3, B0.4, B0.5
- Application source changes: **none**
- Status: evidence complete, awaiting owner review

This report separates three kinds of statement:

- **[V] Verified** — observed in the current repository, GitHub API/CLI or a command run on
  2026-12-09.
- **[D] Documented** — stated by a repository document but not independently proven here.
- **[A] Assumption** — a working inference that still needs evidence.

## 1. Bottom line

1. **The takeover report's core state was accurate but already historical.** Current
   `origin/main` is `d312b8d`, four documentation commits after `2b9e4a8` (tag `baseline-26`).
   The R6a/R6b/R7/R5/R3/R2/R1 work described in the report is present in that ancestry.
2. **R6c is available and green.** `origin/r6c-status-selectors` is
   `61662676d50a4136f2c6c50ea4749c3c0f4d388e`, one test-only commit on top of `2b9e4a8`.
   It is four commits behind current main and has no pull request. Its dispatched CI run
   `48297489599` passed. The separate Pages run `48297951544` was skipped by design, not
   failed.
3. **The current tree verifies clean locally.** `npm ci` followed by `npm run verify` passed:
   62 Vitest files / 848 tests, build, scope guard, dist guard and dev smoke. The only local
   red is a known Playwright timing race in `e2e/clean-layout.spec.ts:94`, reproduced and
   diagnosed below; it is not a product regression.
4. **R6d is still needed and is larger than the R6c brief implied.** Seven conditional status
   regions remain, and converting them will make 21 page-wide status queries in
   `tests/ui/clean-page.test.tsx` ambiguous. R6d must include a locator-qualification pass.
5. **The import summary is the eighth conditional status site and needs an explicit owner
   ruling.** The full analysis and three options are in
   [`docs/S0.2-R6C-R6D-DECISION-BRIEF.md`](S0.2-R6C-R6D-DECISION-BRIEF.md).
6. **Documentation drift is real but bounded.** The README still presents conflicting test
   baselines, a dead "sequence below", and an E0 claim the current roadmap does not contain.
   One product document contradicts `BEHAVIOR.md` on missing-value representation.
7. **No source change is justified by Batch 0.** The recommended next act is owner review of
   this report and the S0.2 brief, then the R6c/R6d/ImportPage rulings. S0.3–S0.5 follow.

## 2. Verified repository state (S0.1)

### 2.1 Refs and ancestry

| Item | Verified value |
| --- | --- |
| `origin/main` / local HEAD | `d312b8da940c6a5507e38e73809e2ff07185352f` |
| Working branch | `s0-batch0-recovery`, tracking `origin/main` |
| Previous verified main | `2b9e4a88cce7882717cca51f58edec8cea9945bd`, tag `baseline-26` |
| Commits since `2b9e4a8` | 4, documentation only: `eb54829`, `c5420e4`, `f1aa56e`, `d312b8d` |
| Diff `2b9e4a8..d312b8d` | `README.md` +34/−20 lines; `docs/DEVELOPMENT-ROADMAP.md` +1,158 lines; 2 files |
| R6c branch | `origin/r6c-status-selectors` = `61662676d50a4136f2c6c50ea4749c3c0f4d388e` |
| R6c parent / merge base | `2b9e4a88cce7882717cca51f58edec8cea9945bd` |
| R6c relation to main | 4 commits behind, 1 ahead (`4 1`), divergent |
| R6c pull request | none (`gh pr list --head r6c-status-selectors --state all` → `[]`) |
| Tags | 48 tags; `baseline-20` … `baseline-26` cover the post-P17 queue |
| GitHub Releases | none |

The four commits on main are the roadmap publication and the takeover alignment. They do not
change `src/`, tests, fixtures, package files or the build.

### 2.2 R6c content

R6c changes six end-to-end test files only:

- 28 insertions, 16 deletions;
- 12 name-qualified `getByRole('status', { name: ... })` locators on `/clean`;
- no `src/`, `docs/`, `package.json`, lockfile or fixture change.

It is a prerequisite for R6d: without it, mounting the additional `/clean` status regions
would make the existing page-wide Playwright locators ambiguous.

### 2.3 CI and deployment evidence

| Run | Ref | Result |
| --- | --- | --- |
| `48292088851` | `d312b8d` (`push` to main) | success; 62 Vitest files / 848 tests; 137 Playwright passed; scope 71 files / 0 banned; dist 0 findings; dev-check HTTP 200 |
| `48292586082` | Pages deployment for `d312b8d` | success |
| `48297489599` | R6c `6166267` (`workflow_dispatch`) | success; same counts |
| `48297951544` | Pages after R6c dispatch | skipped by design; a `workflow_run` on a non-main ref is not a production deployment, not a failure |
| `47694148318` | historical main `2b9e4a8` | success; 848 Vitest / 137 Playwright — confirms the takeover report's historical claim |
| `47694457924` | historical Pages for `2b9e4a8` | success |

"Workflow absent" and "workflow failed" are distinct: the R6c branch has no push-triggered CI
by repository design; its verification came from the explicit dispatch above. The skipped Pages
run is a trigger-condition outcome, not a red build.

### 2.4 Deployed artifact identity

The live site at `https://john-nelsongreat.github.io/tabelform/` returned HTTP 200. Its shipped
JavaScript and CSS matched the local `dist` build byte-for-byte by SHA-256:

| Artifact | Match |
| --- | --- |
| `index-U-cBXLRS.js` | exact match |
| `index-Cuv2MsZA.css` | exact match |
| `compute.worker-DPqU8V5h.js` | exact match (`D1EB190D…94FA`) |

This confirms that the live site is the tree the current docs describe, not a stale deployment.

## 3. Clean automated baseline (B0.3)

### 3.1 Environment

| Item | Value |
| --- | --- |
| OS | Windows, 2 logical CPUs, 3.8 GB RAM |
| Node | v24.21.0 (meets `^22.13.0 || >=24.0.0`) |
| npm | 11.19.0 |
| Playwright | 1.64.1 |
| Package version | `0.0.0` |
| Install | `npm ci` |

### 3.2 Verification gate

`npm run verify` ran `typecheck`, `lint`, `test`, `build`, `check:scope`, `check:dist` and
`dev:check` in sequence and passed:

| Stage | Result |
| --- | --- |
| `tsc --noEmit` | pass |
| `eslint .` | pass |
| Vitest | **62 files / 848 tests passed**, 0 skipped; wall time 493.90 s on this host |
| `vite build` | pass |
| `check:scope` | 71 files scanned, 0 banned patterns |
| `check:dist` | 0 findings |
| `dev:check` | HTTP 200 |

### 3.3 Dependency audit

`npm audit` reported 10 advisories, all in the development dependency tree:

- 9 moderate;
- 1 critical (`cross-spawn`, development-only path).

`npm audit --omit=dev` reported **0** production advisories. These are recorded for S0.4 and
are not fixed in Batch 0: changing dependency versions is outside a docs-only baseline task.

### 3.4 Playwright baseline and the known local flake

| Run | Result |
| --- | --- |
| First full `npm run test:e2e` | **136 passed, 1 failed** in 7.0 min |
| Failure | `e2e/clean-layout.spec.ts:94` |
| Isolated repetition | 1 failed, 1 passed |
| Trace-enabled repetition | 3 passed (2.2 min) |
| Later full reruns | two attempts were cancelled by harness restarts, not by test failures; no additional red result was produced |

Observed assertion: the narrow controls bottom (`y + height = 1399`) exceeded the narrow data
top (`y = 1045`). A probe showed the controls block's height changing from **809 px to 1187 px**
between the two bounding-box measurements, because asynchronous export analysis inserts content
between them. The test measures two different layouts and then asserts they are compatible.

Diagnosis: a pre-existing test race, not a product regression. It is not caused by R6c, R6d or
the docs-only commits. Recommended disposition: a separate test-stability task that fixes the
measurement (wait for the export analysis to settle, or measure a stable ancestor), with the
failure history preserved. Do not fold it into R6d.

### 3.5 Baseline verdict

The repository's own verification gate is green on `d312b8d`. CI on the same SHA is green, and
the deployed bundle is byte-identical. The only local exception is the documented layout-test
race, which also passes under trace and is not reproducible as a product fault.

## 4. What the product actually does (B0.1/B0.2)

### 4.1 Feature matrix

| Capability | Status | Source evidence | Test evidence |
| --- | --- | --- | --- |
| CSV decode, delimiter detection, parse, dataset build, limits | Implemented, verified | `src/core/import/{decode,parse,dataset,import-csv,limits}.ts` | `tests/core/import/*`, 41 fixtures |
| Import screen: file choose/drop, delimiter, encoding, header row, warnings, original download | Implemented, verified | `src/ui/ImportPage.tsx`, `src/ui/import/*` | `tests/ui/import-*.test.tsx`, `e2e/import.spec.ts`, `e2e/sample.spec.ts` |
| Cleaning: trim, remove empty rows, remove duplicates, missing-value drop/fill | Implemented, verified | `src/core/schemas/operations.ts`, `src/core/clean/*` | `tests/core/clean/*`, `tests/ui/clean-page.test.tsx` |
| Step preview, imported/cleaned views, 100-row pagination | Implemented, verified | `src/ui/clean/*` | `tests/ui/clean-*`, `e2e/clean*.spec.ts` |
| CSV export: formula-like analysis, BOM, line endings, apostrophe mitigation | Implemented, verified | `src/core/export/{result,serialize,formula-like,filename}.ts`, `src/ui/export/*` | `tests/compute/export-*`, `tests/ui/export-panel.test.tsx`, `e2e/export.spec.ts` |
| Original-file download lifecycle | Implemented, verified | import/export download helpers | `tests/ui/import-*`, `e2e/export.spec.ts:397` |
| Recipes: save, list, rename, view, delete, repair, duplicate-name handling | Implemented, verified | `src/core/recipes/store.ts`, `src/core/schemas/recipe.ts`, `src/ui/recipes/*` | `tests/core/recipes/*`, `tests/ui/recipes-page.test.tsx`, `e2e/recipes.spec.ts` |
| Replay: compatibility check, stage, project, apply/cancel | Implemented, verified | `src/core/replay/*`, `src/ui/replay/ReplayPage.tsx` | `tests/ui/replay-page.test.tsx`, `e2e/replay.spec.ts` |
| Module worker with main-thread fallback and visible notice | Implemented, verified | `src/compute/WorkerEngine.ts`, `src/worker/*` | `tests/compute/*`, `e2e/worker.spec.ts` |
| App shell, routes, theme tokens, light/dark preference | Implemented, verified | `src/ui/App.tsx`, `src/ui/theme/*` | `tests/app-shell.test.tsx`, `e2e/a11y.spec.ts` |
| Automated accessibility checks | Implemented for axe serious/critical | `e2e/a11y.spec.ts` | 137-test suite includes axe states |
| Live-region presence before content change | **Partial** | R6a fixed two regions; R6b named regions; seven conditional sites remain | `tests/ui/app-a11y.test.tsx`, R6c pending, R6d not started |
| Durable projects / multi-dataset workspace | Absent | no project store or route | — |
| XLSX import/export | Absent | CSV-only import core | — |
| Analytics, dashboards, reports | Absent | no engine or route | — |
| Cloud sync, accounts, telemetry | Absent; forbidden by scope guard and product boundaries | no network code in `src/` | `check:scope`, `check:dist` |
| Undo/redo beyond removing a cleaning step | Absent | no history document | — |

### 4.2 Behavior invariants future work must preserve

The following are owner-controlled and must not be reinterpreted by an implementation batch:

- **Missing values are the empty string, never null** (`docs/BEHAVIOR.md` D1). This directly
  contradicts `docs/PRODUCT_BRIEF.md:82`; see §7.
- **The export delimiter follows the delimiter the data was read with** (`BEHAVIOR.md` §23),
  except where the owner has explicitly scoped a later override. F1a is landed; UTF-16
  detection and manual override are not.
- **Original bytes are never mutated.** The import screen can download the original bytes
  unchanged; cleaning and export operate on derived data.
- **Imported files and working data stay in page memory.** There is no upload, backend,
  analytics or telemetry; `check:scope` and `check:dist` enforce the network/dynamic-code
  classes.
- **Only recipes and theme persist in `localStorage`.** A one-shot deep-link path uses
  `sessionStorage`; it never contains file content.
- **File limits are 50 MiB and 500,000 records**, with warnings at 20 MiB and 200,000 records.
  `limits.ts` reads the documented MB limits as MiB, which is stricter.
- **The worker is an optimization, not a requirement.** A main-thread fallback with a visible
  notice must keep working.
- **A preview completion must not reset a newer session.** This was R1's stale-preview fix and
  remains covered by `tests/ui/clean-preview-stale-revision.test.tsx`.
- **Do not weaken tests to obtain green.** The local layout failure must be fixed at its cause,
  not skipped.

### 4.3 Routes and journey

The implemented journey is:

`/import` → choose/drop CSV → adjust settings → inspect table/warnings → `/clean` → add ordered
steps → preview → inspect cleaned view → save recipe or configure export → download cleaned or
original CSV. Saved recipes are available on `/recipes`; `/replay/:recipeId` stages a new file,
checks compatibility, projects the recipe, and applies or cancels.

There is no project selector, dataset library, workbook view or analysis route. The current
product is therefore a single-file, single-session CSV cleaner with browser-local recipes.

## 5. Data safety, persistence and performance (B0.4)

### 5.1 Data lifecycle

| Data | Where it lives | Survives reload? | Overwrite / loss path | Evidence |
| --- | --- | --- | --- | --- |
| Original file bytes | Page/worker memory; retained by `WorkerEngine` for retry | No | Tab close, reload, new import, worker restart | `WorkerEngine.ts` retained import/staged fields |
| Parsed dataset | Worker memory and main-thread fallback | No | Worker restart re-sends retained bytes; new import replaces it | `WorkerEngine.ts`, worker protocol |
| Working/cleaned dataset | Page memory | No | Reload or new import; no autosave | route state and providers |
| Export result | In-page generated `Blob`/bytes | No | Browser download lifecycle; where saved is the browser's choice | export panel and download helper |
| Saved recipes | `localStorage` keys `tabelform:recipes:v1:*` | Yes, same origin/profile | Clear site data, quota eviction, same-origin scripts; max 50 recipes, 100 KiB each | `src/core/recipes/store.ts:4-7` |
| Theme | `localStorage` key `tabelform:theme:v1` | Yes | Clear site data | `src/ui/theme/useTheme.ts:6` |
| Deep-link path | `sessionStorage` key `tabelform:deep-link:v1` | Current tab only, one-shot | Deleted on read | `public/404.html`, app boot |
| Imported/cleaned data | Never persisted | — | — | no storage call sites for data |

### 5.2 Risk register

| ID | Risk | Severity | Current control | Evidence / gap |
| --- | --- | --- | --- | --- |
| R-01 | Reload, tab close or crash loses the imported file and all cleaning work | High | None; page-memory by design | No persistence layer; README states this explicitly |
| R-02 | Large-file memory pressure | High | 50 MiB / 500k-row caps; worker offload; main-thread fallback | Multiple byte copies exist (input, worker transfer, retained import/staged); peak RSS is not measured (audit H-7) |
| R-03 | Long worker operation cannot be cancelled | Medium | Revision checks prevent stale results; worker can be terminated on engine disposal | No `AbortSignal`/cancel protocol; operation runs to completion |
| R-04 | Recipe loss or disclosure | Medium | Same-origin `localStorage`; 50-recipe and 100 KiB limits; duplicate-name and quota errors surfaced | Not encrypted; clear-site-data removes recipes; quota/eviction policy is browser-controlled |
| R-05 | Export cost is unmeasured and one summary is recomputed then discarded | Medium | Export analysis is async; UI exposes preparation state | `createExportFile` recomputes an `ExportSummary` no consumer reads; no peak-memory measurement at the 50 MiB ceiling |
| R-06 | Conditional live regions may not announce their text | High (accessibility) | R6a made two `/clean` regions always mounted; R6b named all current regions | Seven regions still mount with their text; R6c selectors pending; R6d not implemented |
| R-07 | Import summary is a whole-section `role="status"` | Medium (accessibility) | Named by `summary-heading` | Needs owner ruling: documented exception, split progress region, or always-mount |
| R-08 | Local layout e2e race | Medium (test stability) | Trace run passes; CI has more cores | `e2e/clean-layout.spec.ts:94` measures across an async content change |
| R-09 | Development dependency advisories | Low (production zero) | `npm audit --omit=dev` = 0 | 1 critical / 9 moderate in dev tree; owner decision on upgrade timing |
| R-10 | GitHub platform hardening absent | Medium (release) | CI and Pages gates exist | No branch protection, secret scanning, Dependabot alerts or SHA-pinned Actions; S0.4 |
| R-11 | No release identity | Medium (release) | MIT licence and README exist | Version `0.0.0`, no tag, no GitHub Release, no CHANGELOG, no build SHA in the bundle; S0.4 |
| R-12 | Documentation drift misstates the baseline | Medium | CI and this report provide current facts | README, PRODUCT_BRIEF and audit records; S0.5 |

### 5.3 Performance observations

- Import, cleaning, preview and replay are worker-backed with a main-thread fallback.
- The 50 MiB cap is enforced before parse; record count is enforced after parse.
- No cancellation exists, so a heavy operation occupies the worker until completion.
- The export path performs an O(rows × columns) summary recomputation whose result is not read,
  on both engines. Removing it is a candidate optimization, but it requires a contract test
  update and a memory measurement before claiming improvement.
- Local timing on this 2-CPU host is not representative of CI; the baseline records counts and
  outcomes, not performance claims.

## 6. Legacy reconciliation (B0.5)

### 6.1 P0–P17

All P0–P17 milestones are landed in the current ancestry. The current README describes them
correctly as history, apart from the stale baseline sentences identified in §7.

| Milestone | Delivered scope | State |
| --- | --- | --- |
| P0 | Tooling, app shell, CI, scope guards | Landed |
| P1–P2 | CSV fixtures, decode/parse/dataset core, delimiter/synthetic-column refinements | Landed |
| P3–P3.1 | Import screen, warnings, original download, accessibility/timeout hardening | Landed |
| P4–P5 | Cleaning workspace, trim/remove-empty-rows, duplicates, missing values | Landed |
| P6 | Module worker, main-thread fallback, preview invalidation | Landed |
| P7–P8 | Recipe schema, storage, compatibility, recipe screens | Landed |
| P9–P10 | Replay engine and replay screen | Landed |
| P11–P12 | Export core, export screen, BOM/line-ending options, original download | Landed |
| P13–P13b | Download reliability, axe suite, spreadsheet verification | Landed |
| P14 | Sample dataset, error boundary, export copy | Landed |
| P15–P16 | Design tokens, theme, app shell, cleaning layout | Landed |
| P17 | MIT licence, README guidance, screenshots | Landed |

### 6.2 Post-P17 release queue

| Item | Commit / tag | State | Disposition |
| --- | --- | --- | --- |
| R1 deploy gate + stale preview | `adde5f4` / `baseline-20` | Landed, verified | No action |
| R2 bundle grade | `d06f520` / `baseline-21` | Landed, verified | No action |
| R3 dev smoke + verify contract | `736b330` / `baseline-22` | Landed, verified | Lint-posture half remains open in audit #33 |
| R4 fixture truth | prompt only | **Not landed**; no branch, commits or `tests/scripts/fixtures-regeneration.test.mjs` | Relevant; maps to B16.5 / test integrity |
| R5 home copy | `add096b` / `baseline-23` | Landed, verified | No action |
| R6a `/clean` live regions | `904e4ac`, `d5a6a8a` / `baseline-25` | Landed; two regions always mounted | Remaining seven regions are R6d |
| R6b status-region names | `bcec358`, `2b9e4a8` / `baseline-26` | Landed; nine anonymous regions named | Naming alone does not satisfy presence-before-change |
| R6c `/clean` selectors | `6166267` | Unmerged, CI green, no PR | **Owner merge decision** |
| R6d remaining live regions | not started | Blocked | **Owner scope decision**; includes Vitest locator pass |
| R7 dev-check IPv6 | `1cd0e78` / `baseline-24` | Landed, verified | No action |

### 6.3 Older F/A/E items

| Item | What it was | Current disposition |
| --- | --- | --- |
| F1a export delimiter inheritance | Export the delimiter the data was read with | **Landed before R1** (`e64bbcd` merge; `BEHAVIOR.md` §23). Not a blocker. |
| F1b UTF-16 pre-research | Scope UTF-16 detection and manual override | **Prompt only** (`prompts/F1b-utf16-preresearch.md`, outside the repo). Unscoped, not implemented, owner decision. |
| A1/F2 profiling follow-up | Profiling work carried from the old plan | Still relevant; maps to B7 profiling and B16.1 performance. Proposed, not scheduled. |
| F3 recipe versioning | Version stored recipes and migrate them | Still relevant; maps to B4.4/B11.5. Not implemented. |
| F4 CI coverage for feature branches and PRs | Run CI on branch pushes/PRs | Partially addressed by dispatched CI and main push CI; full branch/PR coverage is a release-readiness decision (S0.4). |
| E0 XLSX feasibility spike | Early XLSX import research | Superseded as a name by Batch 1/B5 research. The README's "on the roadmap" wording is stale; the current roadmap has no E0 task. |

### 6.4 Audit findings still open

The 2026-12-06 ledger is historical and several coordinates have moved. The material open items
that remain relevant are:

- **H-5 / #30 live regions** — now ten `role="status"` sites; R6a/R6b changed the map. R6c/R6d
  are the current answer. The audit's eight-site list, including `ComputeEngineProvider.tsx`,
  is stale.
- **H-6 / #31 documentation truthfulness** — partly confirmed here; reconciliation belongs to
  S0.5.
- **H-7 / #32 export-path dead summary and unmeasured memory** — still credible from source;
  needs a dedicated optimization task.
- **M-9/M-11 / #34 fixture and test integrity** — R4 never landed; the generator still cannot
  write to a temp output directory without change. Still relevant.
- **H-3/H-4 / #29 platform settings** — unchanged; S0.4.
- **B-2 / #25 release identity** — unchanged; S0.4, and explicitly not required before product
  expansion.
- **#33 lint posture** — open; part of S0.4/release readiness.

## 7. Documentation drift (S0.5 input)

These are factual drifts, not resolved silently:

| Record | Drift | Evidence | Proposed disposition |
| --- | --- | --- | --- |
| `README.md:186` | Calls 815/58 the "current verified baseline" | Current executed baseline is 848/62 | Update to current counts with date and command; retain historical counts as history |
| `README.md:195` | Records 819/58 and 137 e2e as a mounted-tree measurement | Current is 848/62 | Keep as dated history; label it historical |
| `README.md:215` | Says delivered tree is 848/62 | Correct current figure | Keep; remove competing "current" claims |
| `README.md:1225` | Says the old P17/F1/… sequence is "below" but no sequence follows; next heading is Licence | Direct read | Either restore a short historical list or remove "below" |
| `README.md:1087` | Says E0 is an XLSX spike "on the roadmap" | Current roadmap has no E0 | Rephrase as historical/superseded, pointing to B1.4/B5 |
| `docs/PRODUCT_BRIEF.md:82` | Says use null for missing values | `docs/BEHAVIOR.md` D1 mandates `missing = ""`, no null | Owner-controlled correction; propose amendment, do not edit silently |
| `audit-2026-12-core/FINDINGS.md` #30 | Lists eight status sites including `ComputeEngineProvider.tsx` | Current source has ten `role="status"` sites; R6a/R6b/R6c moved the map | Annotate as historical and point to the S0.2 brief |
| `src/core/schemas/README.md` (reported) | Claimed "no schema or validation logic exists yet" while `operations.ts`/`recipe.ts` are the validation core | Audit H-6, not re-verified in this pass | Re-check and correct in S0.5 if still true |

No product-behavior document was edited in Batch 0. Owner approval is required for
`BEHAVIOR.md` / `PRODUCT_BRIEF.md` changes.

## 8. Recommended order

1. **Owner review of this report and the S0.2 decision brief.** Decide R6c merge, R6d scope,
   and the ImportPage exception.
2. **Merge R6c** if approved. It is test-only, CI-green and a prerequisite for R6d's locator
   changes. If the owner requires a PR record, open one first; do not merge silently.
3. **Implement R6d** on a dedicated branch after R6c is in main, including:
   seven always-mounted named regions; node-identity and at-rest tests; the 21-query Vitest
   qualification pass; and only the owner-approved ImportPage option.
4. **S0.4 release-readiness matrix** — settings, version/tag/changelog/build identity, Actions
   pinning, headers, branch protection. No settings changes without per-act approval.
5. **S0.5 documentation reconciliation** — README baselines and dead references, audit ledger
   annotations, `src/core/schemas/README.md`, and owner-proposed `PRODUCT_BRIEF.md` correction.
6. **Separate test-stability task** for `e2e/clean-layout.spec.ts`; keep it out of R6d.
7. **Batch 1 only after the stabilization exit criteria are met.** Do not start architecture or
   product expansion because the investigation is finished.

## 9. Owner decisions required

1. **R6c:** merge `6166267` as-is, require a PR first, or leave unmerged.
2. **R6d scope:** approve the seven-region conversion plus the Vitest locator-qualification
   pass, or narrow it.
3. **ImportPage:** choose option 1 (documented exception), 2 (split progress and summary), or
   3 (always-mount summary). If option 1, approve the exact `BEHAVIOR.md` §21 wording.
4. **S0.4/S0.5:** authorize the release-readiness matrix and documentation reconciliation now,
   or defer them.
5. **Batch 0 exit:** accept the documented local layout flake as a separate stability item, or
   require a fully green local full e2e run before exit.
6. **Release identity:** confirm that cutting a version/tag/release is not a prerequisite for
   expansion, as the roadmap states.
7. **Platform settings:** defer the GitHub hardening acts to S0.4; each remains owner-approved.

## 10. Evidence appendix

### Commands run for the baseline

```text
npm ci
npm run verify
npm run test:e2e
npx playwright test e2e/clean-layout.spec.ts
npx playwright test e2e/clean-layout.spec.ts --trace on --repeat-each=3
npm audit
npm audit --omit=dev
```

### Exact results

- `npm run verify`: pass; 62 files / 848 tests; lint/typecheck/build/scope/dist/dev-check pass.
- `npm run test:e2e`: 136 passed, 1 failed (`e2e/clean-layout.spec.ts:94`); trace rerun 3/3
  passed.
- `npm audit`: 9 moderate + 1 critical, development tree only; `--omit=dev` = 0.

### Repository and CI references

- Main SHA: `d312b8da940c6a5507e38e73809e2ff07185352f`
- Previous baseline: `2b9e4a88cce7882717cca51f58edec8cea9945bd` (`baseline-26`)
- R6c SHA: `61662676d50a4136f2c6c50ea4749c3c0f4d388e`
- Main CI: `48292088851`; Pages: `48292586082`
- R6c CI: `48297489599`; R6c Pages: `48297951544` (skipped by design)
- Historical main CI: `47694148318`; historical Pages: `47694457924`
- Live bundle: `index-U-cBXLRS.js`, `index-Cuv2MsZA.css`, `compute.worker-DPqU8V5h.js` — all
  SHA-256 matches to local `dist`

### Related documents

- [`docs/S0.2-R6C-R6D-DECISION-BRIEF.md`](S0.2-R6C-R6D-DECISION-BRIEF.md) — per-region census,
  existing tests, correction options and owner decisions.
- [`docs/DEVELOPMENT-ROADMAP.md`](DEVELOPMENT-ROADMAP.md) — authoritative task status and gates.
- [`docs/BEHAVIOR.md`](BEHAVIOR.md) — owner-controlled behavior and accessibility rules.
- `audit-2026-12-core/FINDINGS.md` — historical audit ledger, not current state.
