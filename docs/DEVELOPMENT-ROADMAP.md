# Tabelform — Product and Development Roadmap

**Status:** Approved planning baseline; implementation has not been authorized merely by publishing this document.
**Product:** Tabelform
**Repository:** https://github.com/john-nelsongreat/tabelform
**Audience:** General users, from beginners to experienced data practitioners.
**Last product decision update:** 2026-12-10

> **Product purpose:** Make data cleaning, preparation, analysis and communication easier. Tabelform is not intended to be another general-purpose spreadsheet editor or an Excel clone. It is a guided data-preparation and analysis workspace.

This is a living execution plan for OpenCode and the product owner. OpenCode must read this document together with `CONVENTIONS.md`, `docs/BEHAVIOR.md`, the product documents and the actual source code before acting.

---

## 1. Approved product decisions

These decisions are the current source of truth for future planning. If existing code or older documents conflict with them, do not silently rewrite history or change code. Report the conflict and follow the recovery and architecture decision process in Batch 0/1.

| Area | Approved decision |
|---|---|
| Audience | General: beginners, students, business users and experienced data practitioners |
| Primary purpose | Make data cleaning, preparation, analysis and communication easier |
| CSV | Preserve and extend the existing independent CSV engine |
| Excel | Full data-workbook support, within technically verified and explicitly documented limits |
| Engine architecture | CSV and Excel have separate processing engines and data models, sharing application shell and reusable UI/design components |
| Analytics | Full ambition: descriptive, diagnostic, statistical and predictive analysis |
| AI | Optional assistance only; core product must work without AI or paid AI APIs |
| Additional features | Data quality, dataset comparison, merging, workflows, smart detection, templates and history |
| Work organization | Persistent projects |
| Project contents | Multiple related datasets per project, with associated transformations, analyses, dashboards, reports and workflows |
| Storage | Hybrid, local-first by default, with optional cloud backup/synchronization later |
| User experience | Guided by default, with standard and advanced modes available without losing work |
| External data sources | Architecture should accommodate future connectors, but do not implement connectors now. Connector implementation is deferred until the Excel engine is working and verified. |
| Cost | Prefer free/open-source and local/browser execution where practical; avoid mandatory recurring service costs |
| Offline | Core file preparation and analysis should remain useful offline wherever the selected technology permits |

### Product journey

**Create/open project → import data → understand data → clean and prepare → compare/merge where needed → analyze → visualize → report/export → save and revisit.**

Guidance should make the next useful action understandable, but users must remain in control. Never silently change user data.

### Product quality principles

1. Preserve existing working CSV functionality; do not rebuild it without evidence and explicit approval.
2. Keep CSV and Excel engines independent. Shared contracts and UI components are acceptable; forcing Excel through the CSV parser/data model is not.
3. Keep original source files immutable. Transformations produce new dataset versions or derived datasets.
4. Preserve lineage: a user should be able to identify the source and operations behind a result.
5. Treat formulas, formatting, workbook structures and unsupported Excel features honestly. Do not claim preservation or recalculation unless tests prove it.
6. Deterministic operations (statistics, calculations, validation, transformations) must not depend on AI.
7. Suggestions must be explainable and previewable. Require explicit user approval before applying destructive or material changes.
8. Design for large files and memory limits early; do not assume every file can safely fit in memory.
9. Local-first is a product requirement, not a temporary fallback. Cloud is optional.
10. Do not overbuild a general spreadsheet editor. Prioritize data preparation and analysis workflows.

---

## 2. Current repository baseline — verify before relying on it

The README's P0–P17 narrative and test census describe the pre-expansion CSV application and must be read as a historical baseline, not a complete description of later batches. Batch 2 now adds persistent local projects, project-scoped dataset references, original source-file Blob storage, activity history and recent-project navigation. It does not add XLSX parsing, analytics, dashboards, cloud synchronization or a backend. The project foundation is implemented on the Batch 2 audit branch and verified by CI run 48605011280; the GitHub Pages deployment has not been updated.

The README's historical test census and CI notes are not a substitute for checking the current branch and running current commands. The Batch 0/1 baseline and the Batch 2 audit result are recorded separately with exact commit/run evidence.

The old README roadmap mentions F1, A1/F2, F3, F4 and E0. This approved roadmap supersedes the *future direction* of that old list, but does not mean those items were implemented or should be deleted without review. Batch 0 must map each relevant old item into this roadmap, identify still-useful work and report any conflicts. Do not implement the old F1 export changes unless their behavior is reconciled with the approved product requirements and existing behavior documentation.

**Known repository rules from `CONVENTIONS.md` must be read and followed.** The current documented rules include: do not commit directly to `main`; use one branch per development prompt/batch; verify before committing; do not weaken tests merely to make them pass; preserve functionality; avoid unnecessary rewrites; and provide detailed reports. If the current file differs, the actual current file takes precedence and the discrepancy must be reported.

---


## 2A. Pre-expansion stabilization — takeover report and legacy release queue

**Purpose:** Protect the already-working CSV product and reconcile its outstanding engineering queue before expansion work begins.

**Evidence received:** The product owner supplied an OpenCode read-only takeover report dated 2026-12-09 for the local Tabelform repository. It reports a clean worktree at main commit 2b9e4a8 (tag baseline-26), successful CI run 47694148318, successful Pages deployment run 47694457924, 848 Vitest tests and 137 Playwright tests passing on that verified main CI run, and a live-site HTTP 200. It also reports an unmerged branch r6c-status-selectors at 6166267, seven conditional live-region concerns, release-readiness gaps, and stale audit/documentation records.

**Evidence status:** This is a user-provided agent report, not a fresh GitHub verification performed by this roadmap. Treat its details as a strong starting hypothesis, not unquestionable current state. Recheck remote refs, branch ancestry, CI run details, current source and current deployment before acting. The report's statement that current main is 2b9e4a8 is historical as of its audit date and must not be assumed to remain true.

**Workflow authorization update (2026-12-09):** The owner has authorized routine integration of approved roadmap work after assistant review and successful CI. This supersedes older task text that required the owner to perform every merge. It does not authorize production deployment, GitHub security/account-setting changes, release actions, or unapproved product-behavior changes.

### Stabilization task S0.1 — Re-establish remote repository state and R6c evidence
[P] **IMPLEMENTED — AWAITING OWNER VERIFICATION**

**Evidence (2026-12-09):** R6c commit `61662676d50a4136f2c6c50ea4749c3c0f4d388e` was reviewed; PR #2 contained only the six intended E2E spec files and 12 `/clean` locator qualifications. Its CI run `48309775327` passed. PR #2 was integrated into `main` by merge commit `9e2c6ee119cf4d68020db1ba8bdaf7e55603d97c`; the branch was preserved. R6d was retargeted to `main`. No history was rewritten.

### Stabilization task S0.2 — Obtain owner ruling on R6c and the R6d accessibility scope
[P] **IMPLEMENTED — AWAITING OWNER VERIFICATION**

**Evidence:** The owner approved PR-based R6c integration and R6d's seven confirmed conditional live-region conversions, required Vitest locator qualification, and ImportPage option 2 (separate progress status from the persistent labelled summary). The implementation preserves existing accessibility labels. `docs/BEHAVIOR.md` remains unchanged pending any future wording review.

### Stabilization task S0.3 — Implement approved R6c/R6d accessibility work only after authorization
[P] **IMPLEMENTED — AWAITING OWNER VERIFICATION**

**Evidence:** R6d implementation commit `5dee5a996051cc1bdf0373e0d959beed65fe2711` on `s0.3-r6d-live-regions` was integrated through PR #3, merge commit `1b17e36db906463d6eb3020fa4b8ef724bf9381d`. Retargeted PR CI run `48319602745` passed (62 Vitest files / 852 tests; Playwright 137/137; typecheck, lint, build, scope, dist and dev smoke). Post-merge `main` CI run `48320178808` passed the same verification on the integrated commit. PR #2/R6c remains preserved in main at merge commit `9e2c6ee119cf4d68020db1ba8bdaf7e55603d97c`; topic branches were preserved. The diff was reconciled against the approved roadmap and contains R6d implementation/tests plus approved documentation only.

**Separate follow-ups, not blockers:** manual screen-reader verification; and investigation of the historical local-only 136/137 layout timing result. The layout assertion was preserved, and focused layout tests passed 6/6.

### Stabilization task S0.4 — Reconcile release-readiness findings without assuming a v1.0 release
[P] **IMPLEMENTED — AWAITING OWNER VERIFICATION**

**Evidence:** The read-only matrix is `docs/S0.4-RELEASE-READINESS.md`. It records package version `0.0.0`, no `v*` release identity, Pages enabled, `main` unprotected, Dependabot alerts/updates disabled, secret scanning/push protection disabled, and major-tag GitHub Actions. No setting, release metadata or deployment configuration was changed. The owner deferred v1.0 identity and platform hardening; neither blocks expansion.

### Stabilization task S0.5 — Reconcile stale audit records and repository documentation
[P] **IMPLEMENTED — AWAITING OWNER VERIFICATION**

**Evidence:** README fixture count reconciled to 41 and the R6d CI/local E2E evidence is distinguished. `src/core/schemas/README.md` now describes the existing Zod validation. `docs/S0-FOLLOWUP-REPORT.md` records changes and boundaries; the external audit ledger was annotated without deleting historical findings. The approved roadmap supersedes the older README roadmap as forward-looking direction. `docs/BEHAVIOR.md` and `docs/PRODUCT_BRIEF.md` remain untouched. No broad application or release project was opened.

**Stabilization exit criteria:** S0.1–S0.5 evidence is recorded above. R6c and R6d are integrated and post-merge CI passed. E0.1 completed with a NO-GO for the proposed Route A and awaits an owner route/scope decision; do not begin parser implementation. Manual screen-reader verification and local E2E variability remain separate follow-ups, not Batch 1 blockers. No v1.0 release or GitHub hardening is required before expansion.

## 3. How this roadmap is tracked

Every task has its own status. Do not mark a task owner-verified just because code was written or tests passed.

Use these status markers consistently:

- `[ ] NOT STARTED` — no implementation work has begun.
- `[~] IN PROGRESS` — work is actively underway.
- `[P] IMPLEMENTED — AWAITING OWNER VERIFICATION` — implementation and the task's required tests are complete; evidence is recorded; the product owner has not yet confirmed the result.
- `[x] OWNER VERIFIED / COMPLETED` — the product owner explicitly confirmed the task.
- `[!] BLOCKED` — work cannot safely continue; record the blocker and the decision needed.

**OpenCode may change a task to [P] but must never change it to [x] unless the product owner explicitly verifies that task.** A test pass is not owner verification. If the owner asks for a correction, return the task to [~] and record the correction.

For every task, maintain a short evidence record immediately below it or in the batch execution log:
- implementation commit/PR or relevant commit SHA;
- files/modules changed;
- exact commands run;
- test results (passed/failed/skipped and counts where available);
- manual verification instructions and result, if applicable;
- known limitations or follow-up work;
- status and date.

Do not erase failed test history. Record the failure, diagnosis and rerun result.

### Required task execution loop

For **each task**, not merely at the end of a batch:

1. Read the task, its dependencies, relevant product behavior and affected source/tests.
2. Inspect the current implementation before editing. State what already exists and what is missing.
3. Implement only the task's scope. Do not opportunistically add unrelated features.
4. Add or update tests that prove the task's behavior, including negative/error cases and regression coverage.
5. Run the narrowest relevant test suite immediately after the task.
6. Run typecheck/lint/build or other applicable checks when the change can affect them. Run the full repository verification gate at the batch end and whenever task risk warrants it.
7. If a test fails, investigate and fix the cause. Do not delete, weaken, skip or loosen a test just to obtain a green result. If the failure is pre-existing or environmental, prove that with a controlled comparison and report it.
8. Review the diff for scope, data-loss risk, accessibility, security, performance and accidental behavior changes.
9. Record evidence and mark the task `[P]` only when its acceptance criteria and required tests pass. Otherwise leave it `[~]` or mark it `[!]`.
10. Provide the task report after successful verification and integration; then continue to the next owner-approved task in dependency order. Honor explicit task stop conditions and any genuinely unresolved owner decision.

For documentation/design-only tasks, the required test is a documentation consistency/link/structure review plus any repository documentation checks that exist. Do not invent application tests where no application behavior changed.

### Batch execution rules

- One OpenCode development prompt corresponds to one batch and one dedicated branch, following repository conventions.
- Tasks inside a batch are performed sequentially unless the task explicitly identifies safe parallel work and separate file ownership.
- Run task-level tests after every task. Do not wait until all tasks are complete to discover a failure.
- Begin the next approved task automatically once dependencies, focused/full verification and required integration are satisfied, except where the owner specifies a stop condition or an unresolved decision blocks it.
- Routine merges of approved roadmap PRs are authorized after review and successful CI. Never deploy or change GitHub security/account settings or release configuration without separate explicit authorization.
- If implementation reveals a product decision, data-loss risk, incompatible architecture, licensing uncertainty or major scope change, stop and ask. Do not guess.
- Update this roadmap's status/evidence as part of the batch's final report. A roadmap status update itself must be committed on the working branch and included in the batch diff.
- Never mark an entire batch complete while any task remains unverified or blocked.

---

## 4. Global non-goals and boundaries

Unless a later approved change explicitly revises this section, do not:
- recreate Excel's entire spreadsheet editing experience;
- add user accounts, subscriptions, payments or mandatory sign-in as prerequisites for core use;
- upload source files to a server by default;
- require an AI provider/API for ordinary cleaning, calculations, analytics or dashboards;
- implement external database/API/online-spreadsheet connectors before the Excel engine is working and verified;
- silently discard formulas, formatting, sheets, workbook metadata or unsupported file content;
- mutate original source files in place;
- add telemetry or analytics that transmits user data;
- replace the existing CSV engine merely to make the architecture look uniform;
- choose a dependency before researching maintenance status, browser support, bundle size, license, security history and compatibility;
- claim statistical accuracy, prediction quality or workbook preservation without appropriate evidence.

---

# 5. Development batches

The batches below are deliberately multi-task. Each task is a bounded unit with explicit implementation instructions and a test/evidence requirement. OpenCode must still inspect the codebase and refine file-level details before implementation; it must not invent paths or assume a proposed module already exists.

## Batch 0 — Repository recovery, current-state audit and baseline

**Purpose:** Consolidate the takeover evidence, independently verify the current repository state, and establish a fresh baseline before changing architecture or application code.

**Dependencies:** Pre-expansion stabilization task S0.1 must establish the current branch/remote baseline. S0.2 may run alongside Batch 0 investigation. Any source-level stabilization authorized under S0.3 must be completed and owner-verified before expansion architecture begins. Batch 0 does not replace the stabilization milestone.

### B0.1 - Read project rules and recover product behavior
[x] **IMPLEMENTED**

Read `CONVENTIONS.md`, `docs/BEHAVIOR.md`, `docs/PRODUCT_BRIEF.md`, `docs/PRODUCT_ADDENDUM.md`, `README.md`, package scripts and relevant architecture/source documentation. Compare the documents for contradictions. Extract current behavior, invariants, deferred features and rules that future work must preserve. Explicitly compare current files with the 2026-12-09 takeover report and this approved roadmap. Verify existing evidence rather than repeating investigations where evidence is sufficient. Do not edit application code.

**Evidence:** `docs/B0.1-BEHAVIOR-INVENTORY.md` delivered as the source-linked behavior inventory; referenced source paths under `src/` verified to exist; no application code changed.

**Required verification:** Produce a source-linked behavior inventory; verify every referenced path exists; run any documentation checks available. Identify contradictions rather than resolving them silently.

### B0.2 — Map the implemented application from source
[x] **IMPLEMENTED**

Inspect routes, screens, state/session providers, import/clean/export cores, recipe/replay logic, compute engine, worker protocol, storage use, fixtures and tests. Trace the real user journeys from import through export and recipe replay. Specifically verify the takeover report's P0–P17 reconciliation, post-P17 R1–R7 work, R6a/R6b/R6c status, seven conditional live-region findings, F1a/F1b distinction and reported architecture boundaries. Classify each capability as implemented and verified, partially implemented, documented only, absent or broken. Do not treat README claims or the takeover report alone as proof.

**Evidence:** `docs/B0.2-IMPLEMENTED-APP-MAP.md` delivered as implemented-capability matrix and module map; source modules and tests cited; missing coverage identified; no application code changed.

**Required verification:** For every claimed feature, cite the source modules and tests that establish it. Identify missing test coverage and any behavior that differs from documentation.

### B0.3 — Establish a clean automated baseline
[x] **IMPLEMENTED**

Inspect the lockfile, Node/npm requirements and package scripts. On a clean working tree, install using the repository-prescribed package manager and run the current verification commands. Capture exact versions, command output, counts, failures and environment constraints. Run unit tests, typecheck, lint, build, scope/dist guards, dev smoke and Playwright where the environment permits.

**Evidence:** `docs/B0.3-BASELINE.md` recorded the fresh baseline: typecheck/lint/build/check:scope/check:dist/dev:check PASS; Vitest 64 files / 902 tests PASS on final PR #7 head `640326e` (CI `48572390540`; post-merge CI `48574572699` also passed); Playwright 137/137 PASS including `e2e/export.spec.ts:317`. The 42 ZIP detection tests pass on that exact head.

**Root cause unresolved:** The previously reported local `NotReadableError` at `e2e/export.spec.ts:317` could not be reproduced across 5 targeted/full-spec runs. Root cause is not established. B0.3 remains `[P]` IMPLEMENTED — AWAITING OWNER VERIFICATION; the original failure root cause is unproven, and the owner may decide whether non-reproducibility is sufficient.

**Required verification:** Record the exact baseline, including any pre-existing failures, flaky/time-dependent tests, port conflicts or unavailable browser dependencies. Do not fix unrelated failures in this task. Distinguish test collection from test execution.

### B0.4 - Audit data safety, persistence and performance constraints
[x] **IMPLEMENTED**

Trace where original file bytes, parsed data, working data, recipes and preferences live; identify what survives reload, what is lost, what can be overwritten and what is origin/browser-specific. Inspect worker cancellation, large-file behavior, memory copies, export lifecycle and browser limits. Do not add persistence yet.

**Evidence:** `docs/B0.4-DATA-LIFECYCLE-RISK.md` delivered data lifecycle table and risk register with source references; no application code changed.

**Required verification:** Produce a data lifecycle diagram or table and a risk register covering data loss, memory pressure, worker lifecycle, storage limits, privacy and recovery. Support findings with source references and tests.

### B0.5 — Reconcile legacy roadmap items and publish the baseline report
[x] **IMPLEMENTED**

Map P0-P17, post-P17 R1-R7, old F1, A1/F2, F3, F4, E0, R6c/R6d and release-preparation items into the approved roadmap and stabilization milestone. Identify which items are already done, still relevant, superseded, blocked or need owner decisions. Treat the 2026-12-09 takeover report as supplied evidence and reconcile every material claim against the current repository. Do not assume the report itself is stored in GitHub. Do not delete historical milestones.

**Evidence:** `docs/B0.5-RECOVERY-REPORT.md` delivered the initial recovery report, feature matrix, risk register, baseline and recommended batch order. It is a historical snapshot; the final Batch 0/1 baseline is in `docs/B0.3-BASELINE.md`.

**Required verification:** Deliver a concise current-state report, feature matrix, risk register, test baseline and recommended batch order. The owner must be able to distinguish verified facts from documentation claims and assumptions.

**Batch exit criteria:** The owner has reviewed the recovery report, feature matrix, risk register, baseline and stabilization findings, and approved any necessary corrections to the plan. No new application behavior is implemented in Batch 0. Batch 0 completion does not automatically authorize Batch 1; outstanding stabilization gates and owner decisions must also be resolved.

---

## Batch 1 — Target architecture, module contracts and technical feasibility

**Purpose:** Design the architecture before introducing new engines or persistence.

**Dependencies:** Batch 0 owner verification. E0.1 was run early under the owner's sequencing direction. Its NO-GO result rejects the current Route A design, not the approved Excel product ambition. The owner explicitly authorized scratch-only E0.2 Route B evaluation on 2026-12-09; the scope remains limited to feasibility measurement, with no repository dependency or app implementation. The execution sequence and boundaries are maintained in `docs/BATCH-1-EXECUTION-PLAN.md`.

### E0.1 — Measure the existing XLSX feasibility spike
[P] **IMPLEMENTED — AWAITING OWNER VERIFICATION; RECOMMENDATION: NO-GO FOR THE CURRENT ROUTE A DESIGN**

**Evidence:** `docs/E0.1-XLSX-FEASIBILITY-RESULTS.md` and external scratch measurements under `C:\Users\great\Music\cleanshit\research\2026-11-13\spike-xlsx`. Route A's prescribed `DOMParser` path fails inside Chromium, Firefox and WebKit Workers (`DOMParser is not defined`). The main-thread diagnostic parses correctly but misses the existing 10k/1.5s budget (three Chrome runs: 3.03–3.30s median parse 3.263s) and blocks the event loop for seconds; 100k×10 took 36.62s and blocked for 36.41s, well over 200ms. The read-excel-file runtime/bundle route remains unmeasured because the earlier E0 hard-stop forbids installing any dependency. Scratch security probes rejected DOCTYPE/ENTITY, a 50MiB+1 expanded entry, a >200 compression ratio and a traversal-like name. No application source or package was changed.

### E0.2 - Route B feasibility comparison
[P] **IMPLEMENTED - AWAITING OWNER VERIFICATION; RECOMMENDATION: GO FOR ROUTE B**

The owner authorized scratch-only temporary installation/evaluation of `read-excel-file` on 2026-12-09. The comparison measured worker/main-thread performance, memory where measurable, minified+compressed bundle contribution, actual `check:dist` compatibility, supported/unsupported workbook features, security/resource limits and architecture fit using E0.1 inputs/budgets where possible; inspected the repository's real browser support configuration; made a GO/NO-GO recommendation and delivered `docs/E0.2-ROUTE-B-FEASIBILITY-RESULTS.md`.

**Evidence:** `docs/E0.2-ROUTE-B-FEASIBILITY-RESULTS.md` and scratch measurements under `C:\Users\great\AppData\Local\Temp\opencode\e0.2-route-b`. E0.1's NO-GO was specific to the proposed Route A design; E0.2 evaluated Route B (`read-excel-file@9.3.25`) under the owner-authorized scratch-only scope. Worker-compatible operation was demonstrated on the explicit worker path; 10k×10 plain grid parsed in ~825 ms with ~32 ms main-thread gap (PASS vs E0 budgets); synthetic 100k×10 ~6.0 s parse with ~173 ms main-thread gap (PASS vs >200 ms); Savannah 50k×16 ~4.2-5.2 s parse with ~100 ms gap (BORDERLINE). The library-managed browser worker path produced main-thread gaps over budget; bundle cost ~+71 kB raw / +20 kB gzip; `check:dist` red on the scratch library bundle (console.log x2); security limits remain app-owned and library-native behavior unverified; browser floor not established (repo config is chromium-only). No repository dependency, source, test, fixture, build, CI or deployment change was made. PR #5 merged at `8925cc90aad3ffd9d403e0eba83fcaa29345ecfd`; post-merge main CI `48330907603` green.

### B1.1 - Define application/module boundaries
[x] **COMPLETE — architecture and executable boundaries enforced**

Design the shared application shell and independent modules for project management, CSV, Excel, data quality, transformation, analytics, visualization, workflows, reports and optional AI. Specify ownership boundaries, allowed dependencies and which modules must not import or mutate another engine's internals. Reuse existing code where sound; do not perform a speculative rewrite.

**Evidence:** `docs/B1.1-ARCHITECTURE-MODULE-BOUNDARIES.md` delivered architecture diagram, module responsibility table, dependency rules and coupling review; distinguishes existing vs future modules; no application code changed.

**Required verification:** Architecture diagram plus module responsibility/dependency table. Review for cycles, duplicated ownership and accidental coupling. No application code unless a separately approved architecture spike is necessary. **Delivered:** diagram, table, coupling review all delivered in `docs/B1.1-ARCHITECTURE-MODULE-BOUNDARIES.md`.

**Remaining:** Executable boundary test beyond existing `check:scope` (0 banned patterns) not created — design task, not implementation.

### B1.2 — Define the canonical tabular exchange contract
[x] **IMPLEMENTED**

Specify the minimum common interface through which analytics, quality and visualization can consume data from either engine. Include stable column identifiers, display names, logical types, row access/streaming strategy, null representation, provenance and source references. Ensure the contract does not flatten away Excel workbook/sheet/cell metadata; Excel retains ownership of workbook-specific information and maps changes back through its own engine.

**Evidence:** `docs/B1.2-CANONICAL-TABULAR-EXCHANGE-CONTRACT.md` delivered the minimum tabular exchange contract (`DatasetView`, `ColumnKind`, provenance, workbook metadata survival, incompatible-data rules, CSV and multi-sheet XLSX contract examples); executable contract tests are in `tests/core/contract.test.ts` (7 tests); contract types are in `src/core/types.ts`. B5.1-B5.3 provide the Excel workbook model and metadata boundary; B5.4 adds the approved read-only XLSX data reader adapter, per-worksheet cell extraction and independent `DatasetView` projections.

**Required verification:** Contract examples for CSV and multi-sheet XLSX, schema/type tests or executable contract tests, and a review showing how source lineage and workbook metadata survive exchange. **Delivered:** contract, examples, and executable tests. The Excel model keeps workbook-specific metadata separate from the shared tabular projection. The remaining real-engine cell-data adapter is a later integration task, not an incomplete contract-definition deliverable.

### B1.3 — Define file detection and import routing
[x] **IMPLEMENTED**

Specify reliable detection using file signatures/content where possible, with extension and MIME type treated as hints rather than unquestioned truth. Define behavior for mislabeled files, unsupported formats, encrypted/corrupt workbooks, ambiguous formats and oversized files. Route CSV to the existing CSV engine and XLSX to the independent Excel engine.

**Evidence:** `docs/B1.3-FILE-DETECTION-IMPORT-ROUTING.md` delivered corrected content-based detection (ZIP signature alone insufficient — XLSX-required parts must be present), routing rules, detection decision table, detection module `src/core/import/detect-format.ts`, and 42 executable detection tests in `tests/core/import/detect-format.test.ts` (CI run `48572390540` passed on final PR #7 head `640326e`; post-merge CI `48574572699` passed). B5.2 now reuses the detector in XLSX preflight, and B5.3 invokes preflight before metadata inspection; XLSX is not routed through CSV parsing.

**Required verification:** Detection decision table and tests for supported, mislabeled, malformed and unsupported examples. Do not route XLSX through CSV parsing. **Delivered:** decision table, 42 executable tests and real-workbook XLSX preflight integration. B5.4 provides the user-facing `/excel` route and `DatasetView` cell-data adapter; XLSX is still not routed through CSV parsing.

### B1.4 — Research Excel libraries and workbook fidelity
[x] **COMPLETE — read/import recommendation delivered; writer explicitly NO-GO**

Compare viable browser-compatible XLSX libraries and, if relevant, calculation engines. Evaluate active maintenance, license compatibility with this MIT project, security advisories, formula preservation vs recalculation, styles, merged cells, hidden sheets, tables, charts, validations, comments, names, macros, external links, file size, memory use and round-trip fidelity. Do not select based only on popularity or a simple read/write demo.

**Evidence:** `docs/B1.4-EXCEL-LIBRARIES-WORKBOOK-FIDELITY.md` records the reproducible candidate evaluation and decision. Exact-head candidate evaluation [run 122](https://github.com/john-nelsongreat/tabelform/actions/runs/49024427299) passed 20/20 real-workbook preflight/integration tests, candidate comparison, dedicated Chromium Worker and the unchanged distribution guard. The app-owned `validateXlsxArchiveContent()` now streams every package part, enforces actual 50 MiB per-entry and 200 MiB aggregate limits, verifies sizes/CRCs, and rejects DTD/entity declarations across XML/relationship parts. Tests rejected under-declared 51 MiB and 225 MiB expansions and a DTD in `xl/sharedStrings.xml` before reader invocation. The 5 MiB worksheet-payload fixture completed in 72.4 ms end-to-end in Chromium; the minified worker bundle was 54,821 bytes. `read-excel-file@9.3.25` is MIT with zero npm audit findings and is approved only as a read-only data extraction adapter after `inspectExcelWorkbook()` and inside a dedicated Worker. `exceljs-community@5.3.0` triggers the unsafe-note prototype-pollution probe; `exceljs-hardened@5.1.1` blocks that probe, but both ExcelJS candidates fail the tested table-style write path and comment/drawing cases and have moderate dependency-audit findings. The approved `read-excel-file@9.3.25` dependency, plus direct `fflate` and `saxen` dependencies, are recorded in the application manifest and lockfile; the import UI/data path is B5.4.

**Required verification:** Reproducible comparison using representative workbooks and a written recommendation with limitations, license references, bundle/performance measurements and a fallback. **Delivered:** candidate comparison, valid-workbook security probes, Chromium Worker build/runtime proof, targeted profiling-log removal while keeping `check:dist` unchanged, package provenance/audit evidence and an explicit read-only decision. Exact-head candidate workflow [run 122](https://github.com/john-nelsongreat/tabelform/actions/runs/49024427299) passed. **Decision boundary:** the B1.4 research task is complete. The read-only data reader is approved only after `inspectExcelWorkbook()` full content preflight and in a dedicated Worker. No candidate is approved to overwrite or rewrite the original workbook; full-fidelity XLSX write-back remains a separate NO-GO gate. Firefox/Safari browser-floor coverage and local Microsoft Excel desktop compatibility remain environment checks, not open research deliverables.

### B1.5 — Research persistence and local database options
[x] **IMPLEMENTED**

Compare IndexedDB and other appropriate browser-local storage approaches for project metadata, dataset versions, binary source files, operation history and derived artifacts. Consider quota behavior, transactions, migration, browser support, backup/export and large files. Do not store large datasets in localStorage.

**Evidence:** `docs/B1.5-PERSISTENCE-LOCAL-STORAGES.md` records the IndexedDB/OPFS comparison and the approved bounded IndexedDB decision. The later `docs/BATCH-2-OWNER-VERIFICATION.md` supersedes the older open-item list: browser-enforced quota exhaustion, a real Chromium process kill during an in-flight transaction, recovery, backup/restore and a 49 MiB performance measurement are recorded. B1.5 is technically satisfied for project metadata, dataset references, activity and original source Blobs. The 49 MiB import took 101.47 s; this is a performance warning and does not approve expansion to large derived dataset/version payloads. OPFS remains unapproved.

**Required verification:** Decision record with schema proposal, quota/error handling, migration strategy, backup/restore design and tests/prototype evidence where useful. **Delivered:** comparison and decision record; real browser-enforced quota exhaustion, interrupted Chromium transaction recovery, backup/restore integrity and large-file timing are recorded in `docs/BATCH-2-OWNER-VERIFICATION.md`. The bounded IndexedDB decision is implemented in Batch 2 for project metadata, dataset references, activity and original source Blobs. The 49 MiB performance warning still blocks expansion to larger derived dataset/version payloads; OPFS remains unapproved.

### B1.6 — Research analytics and visualization technologies
[P] **RESEARCH COMPLETE — RENDERED-CHART IMPLEMENTATION VERIFICATION PENDING**

Benchmark realistic options such as TypeScript implementations, DuckDB-Wasm and Python/Pyodide where appropriate. Evaluate analytical coverage, statistical correctness, browser compatibility, offline use, worker integration, memory, package size, licensing, maintainability and cost. Separately compare chart/dashboard libraries and export options. Treat Python as an option to prove, not a requirement.

**Evidence:** `docs/B1.6-ANALYTICS-AND-VISUALIZATION-RESEARCH.md` records the analytics/visualization research synthesis and workload-based recommendation. `docs/B1.6-CHART-ACCESSIBILITY-EVALUATION.md` now records the chart-library comparison, accessibility contract and implementation verification matrix. The dependency-free analytics benchmark is reproducible in `scripts/research/analytics-microbench.mjs`; exact-head benchmark CI evidence is recorded by the merged B1.6 research work. No production chart or analytics dependency was added.

**Required verification:** Reproducible benchmark plan/results and a recommendation by workload. **Delivered:** research synthesis, workload recommendation, chart accessibility research/contract, and reproducible benchmark evidence. **Remaining:** test the rendered chart implementation against the documented ARIA, keyboard, contrast and data-equivalence contract when charts are implemented; this is implementation verification, not a missing research evaluation. The original research source outside the repository is not required to reproduce the committed benchmark. The B1.6 research gate is complete. The remaining closure evidence is rendered-chart implementation verification against the documented ARIA, keyboard, contrast and data-equivalence contract when charts are implemented, followed by owner acceptance. This is not a blocker for Batch 8; the analytics-engine decision must be completed before Batch 9. No production chart dependency is approved.

### B1.7 — Define architecture decision records and implementation boundaries
[x] **OWNER VERIFIED — 2026-12-15**

Record approved decisions, rejected alternatives, reasons, trade-offs, dependencies and migration implications. Identify which decisions are reversible. Define how new connectors can be added in the future through an import/source adapter contract, but do not implement connector functionality.

**Evidence:** `docs/B1.7-ARCHITECTURE-DECISION-RECORDS.md` has been reconciled against the merged B5.1–B5.6 implementation. ADR-0002 now records the approved `read-excel-file@9.3.25` dedicated-Worker read path only, with Chromium as the verified scope and XLSX write-back still NO-GO. ADR-0003 records the implemented shared `DatasetView` boundary; ADR-0004 records the enforced module boundary; ADR-0005 records content-based import routing; ADR-0006 records local-first IndexedDB project/workbook persistence. ADR-0001 remains the rejected Route A; ADR-0007 remains proposed pending chart accessibility review before dashboard finalization. Connector/source-adapter boundaries are documented without implementing connectors.

**Required verification:** ADR records are internally consistent with approved product decisions and the repository's MIT/license/privacy constraints. GitHub-side source/document review confirms that the accepted decisions match the current B5/B6 implementation and that conditional/proposed decisions remain explicit. **Owner verification (2026-12-15):** owner approved read-only XLSX extraction only; Chromium as the only verified browser scope; ADR-0007 remaining proposed pending chart accessibility in Batch 10; and IndexedDB/local-first persistence with OPFS deferred. The owner explicitly reserved the XLSX writer decision for B6.6; this does not approve write-back.

**Batch exit criteria:** Architecture decisions and implementation boundaries are accurately recorded, with owner-approved, conditional, proposed and rejected decisions distinguished; no broad application rewrite.

**Owner progression disposition (2026-12-10):** The owner approved proceeding to Batch 2 with the explicit deferrals recorded in `docs/BATCH-0-1-OWNER-GATE-APPROVAL.md`. This was a bounded progression approval, not blanket acceptance of every technology or unfinished task.

**Further owner authorization (2026-12-10):** The owner authorized progression through Batches 3–5 subject to technical gates. Subsequent B1.4/B5 evidence accepted the reader for bounded read-only extraction; it did not approve XLSX writing, broader browser support or connector implementation.

**B1.7 owner sign-off (2026-12-15):** The owner approved the four dispositions recorded in `docs/verification/B1.7-TECHNICAL-VERIFICATION.md`. XLSX write-back remains NO-GO until B6.6 research and all acceptance gates are completed. B6.6 must examine existing candidates, Excel/OOXML behavior and open-source implementations, then assess incremental assembly from compatible features/components versus a purpose-built writer from scratch. This is a research direction, not an implementation approval.

---

## Documentation reconciliation — roadmap vs legacy guidance

**Conflicts identified between the current roadmap and legacy CSV-only documentation:**

| Location | Statement | Conflict with roadmap | Precedence |
|---|---|---|---|
| `CONVENTIONS.md` line 6 | "Browser-only CSV tool." | Roadmap: "Full data-workbook support remains the ambition" (Excel/workbook support beyond CSV) | Roadmap governs future scope; CONVENTIONS.md "CSV tool" describes current state, not a permanent limitation |
| `docs/BEHAVIOR.md` (throughout) | All behavior sections are CSV-scoped (import, cleaning, recipes, export, compatibility) | Roadmap: Excel engine and workbook support are planned expansion | BEHAVIOR.md defines current CSV behavior; it does not prohibit Excel but does not define Excel behavior |
| `docs/BEHAVIOR.md` section 136 | "No data-type checks exist because all cells are text." | B1.2 contract introduces logical kinds (`numeric`, `date`, etc.) per column | Roadmap/B1.2 governs future expansion; BEHAVIOR.md section 136 describes current CSV compatibility behavior |

**Resolution:** The roadmap's "full data-workbook support" ambition takes precedence for future scope. CONVENTIONS.md and BEHAVIOR.md describe the current CSV implementation and remain authoritative for CSV behavior. No protected document (`docs/BEHAVIOR.md`, `docs/PRODUCT_BRIEF.md`, `docs/PRODUCT_ADDENDUM.md`) was edited. CONVENTIONS.md security, testing, privacy and workflow rules are preserved unchanged.

---

## Batch 2 — Persistent project foundation and multi-dataset workspace

**Purpose:** Make projects the main organizational unit before adding advanced engines.

**Dependencies:** Owner-approved Batch 0/1 progression gate dated 2026-12-10; accepted deferrals and later-batch restrictions are recorded in `docs/BATCH-0-1-OWNER-GATE-APPROVAL.md`. The owner has since explicitly instructed that, after this cross-batch audit and remediation, work may progress through Batch 3–5. This does not waive B2 verification/status rules or the conditional B1.4 production-parser gate.

### B2.1 — Implement project domain model and validation
[x] **IMPLEMENTED — OWNER VERIFIED (2026-12-11; see `docs/BATCH-2-OWNER-VERIFICATION.md`)**

Define project identity, name, description, creation/update timestamps, archive/deletion state, schema version and references to child resources. Use stable IDs, explicit validation and migration-ready schemas. Do not embed entire dataset contents in project metadata.

**Evidence:** `src/core/projects/model.ts` defines schema-versioned project, dataset-reference and activity records; `tests/core/projects/model.test.ts` covers name validation, malformed/unsupported schema versions and exclusion of dataset rows from project metadata. Implemented in PR #8, commit `7b8978e`; latest-head CI run `48580727115` passed.

**Required verification:** Unit tests for valid/invalid records, ID uniqueness, schema version handling, serialization and malformed stored records. Owner should verify project metadata remains separate from dataset contents.

### B2.2 — Implement project persistence repository
[x] **IMPLEMENTED**

Implement the owner-approved local database adapter and repository operations for create, read, update, list, archive and delete. Use transactions where multiple records must change together. Handle quota exceeded, unavailable storage, corruption and interrupted writes with actionable errors. Do not use localStorage for file bytes or large datasets.

**Evidence:** `src/core/projects/repository.ts` implements IndexedDB stores for projects, source-file Blobs, dataset references and activity, with transactional project creation/import/deletion and actionable storage errors. Playwright verifies reload persistence, original Blob fidelity, retained source bytes after dataset unlinking, malformed-record detection, unavailable-storage handling, stale-tab version changes and rollback after a late repository write failure. Unit tests cover quota, security, invalid-state and transaction error mapping. Batch 2 audit PR #9, final code commit `a5b4674`; CI run `48605011280` passed (68 files / 918 unit tests; 148/148 Playwright tests; npm audit reported 0 vulnerabilities).

**Audit corrections in the Batch 2 audit PR:** Database version-change handling closes stale connections and requires refresh; blocked late opens are closed; failed transaction-completion promises remain observed; source/parent/dataset references are schema-validated; cross-realm storage errors are mapped by name; any repository-level failure aborts the active transaction so queued writes cannot partially commit. File selection is disabled while project save is in progress, and a failed/replacement file read cannot leave the previous import actionable. E2E covers stale-tab version upgrades and transactional rollback. **Verification closure (2026-12-11):** Real browser-enforced quota exhaustion (`e2e/quota.spec.ts`) and a forced browser-process kill during an in-flight IndexedDB transaction (`e2e/interrupted-write.spec.ts`) were executed. A 49 MiB import was measured at 95.35 s to preview and 6.12 s to save; near-limit large-payload work still needs optimisation before storage expansion. OPFS remains unapproved.

**Required verification:** Repository tests against the real browser storage implementation or a faithful test adapter; transaction, quota/error, reload-persistence and corruption tests.

### B2.3 — Build project list and project creation flow
[x] **IMPLEMENTED — OWNER VERIFIED (2026-12-11; see `docs/BATCH-2-OWNER-VERIFICATION.md`)**

Create a project home/list screen that supports creating, opening, renaming, archiving and safely deleting projects. Explain destructive actions and require confirmation. Include empty, loading, error and populated states. Follow the existing design tokens, responsive behavior and accessibility conventions.

**Evidence:** `src/ui/ProjectsPage.tsx` and project routes support create, open, rename, archive and confirmation-gated permanent deletion. Playwright covers lifecycle and reload persistence; UI tests cover create/rename/empty state. Batch 2 audit PR #9, final code commit `a5b4674`; CI run `48605011280` passed.

**Required verification:** Component tests and Playwright coverage for the full project lifecycle, keyboard access, responsive layouts and persistence after reload. Owner should complete keyboard/responsive review.

### B2.4 — Build the project overview workspace
[x] **IMPLEMENTED — OWNER VERIFIED (2026-12-11; see `docs/BATCH-2-OWNER-VERIFICATION.md`)**

Create a project overview showing its datasets, recent activity, saved analyses, dashboards, reports and workflows. Empty states should guide the next useful action without implying nonexistent features. Do not display fabricated metrics or sample content as user data.

**Evidence:** `src/ui/ProjectOverviewPage.tsx` shows project datasets, recent activity and honest empty states for analyses, dashboards, reports and workflows. Playwright covers populated overview and activity after import. Batch 2 audit PR #9, final code commit `a5b4674`; CI run `48605011280` passed.

**Required verification:** UI tests for empty/populated/error states, correct project scoping and navigation. Accessibility checks for headings, landmarks and controls.

### B2.5 — Implement multi-dataset project relationships
[x] **IMPLEMENTED — OWNER VERIFIED (2026-12-11; see `docs/BATCH-2-OWNER-VERIFICATION.md`)**

Allow one project to contain multiple source files and multiple datasets derived from them. Define explicit relationships and stable references. Prevent one dataset's changes from silently replacing another dataset. Support removing a project reference without accidentally deleting shared/original content unless the user explicitly chooses permanent deletion.

**Evidence:** `ProjectRepository.addImportedDataset` stores multiple reviewed CSV imports as separate project datasets with original source Blobs and stable references. Dataset unlinking preserves original source bytes; parent datasets with derived children cannot be removed. Playwright covers two imports and source retention. Batch 2 audit PR #9, final code commit `a5b4674`; CI run `48605011280` passed.

**Required verification:** Domain/repository tests for multiple datasets, relationships, deletion semantics, orphan prevention and project isolation. Add explicit derived-child orphan-prevention tests.

### B2.6 — Implement project activity and recent-item navigation
[x] **IMPLEMENTED — OWNER VERIFIED (2026-12-11; see `docs/BATCH-2-OWNER-VERIFICATION.md`)**

Record meaningful project events (import, derived dataset created, operation applied, analysis saved, dashboard changed) with timestamps and references. Avoid storing sensitive cell values in activity text. Provide recent projects/items navigation.

**Evidence:** Activity records cover project creation/update/archive, source imports, dataset creation and dataset removal. Each project receives a monotonically increasing event sequence; summaries are fixed and do not include cell values. The project overview orders events, avoids links to removed datasets, and the home screen links to the three most recently updated active projects. Archive updates activity immediately. Playwright covers event order, privacy-safe summaries, project isolation, deletion cascade, recent-project navigation and atomic rollback after a late IndexedDB write failure. Batch 2 audit PR #9, CI `48605011280` (918 unit / 148 E2E) passed.

**Remaining:** Operation-applied, analysis-saved and dashboard events will be emitted by later batches when those features exist; no placeholder events are created for features that do not exist yet.

**Required verification:** Event creation/order, privacy-safe event payloads, project scoping and UI tests.

**Batch exit criteria:** Users can create, reopen and organize persistent projects containing multiple related datasets. Existing CSV functionality remains available. B2.1–B2.6 are owner-verified as of 2026-12-11 (see `docs/BATCH-2-OWNER-VERIFICATION.md`). This verification is based on the documented browser/UI and automated evidence; it does not include a manual screen-reader review.

**Verification closure (2026-12-11):** The owner directed genuine completion of the checks previously described as deferrals. Real browser-enforced quota exhaustion, forced browser-process-kill/restart recovery, a 49 MiB performance measurement, keyboard/responsive review and axe accessibility checks were executed and recorded in `docs/BATCH-2-OWNER-VERIFICATION.md`. The earlier statement that these were accepted non-blocking deferrals is withdrawn. Manual screen-reader review remains outstanding and is not claimed.

---

## Batch 3 — Dataset storage, versioning, lineage and recovery

**Purpose:** Make persistent work safe and reproducible.

**Dependencies and start-gate record:** The original Batch 3 gate was satisfied before Batch 3 implementation. Batch 2 is now merged as `e521170a0d1365e344cea26190bc9e4b0b2d53af`; B2.1–B2.6 owner verification is recorded in `docs/BATCH-2-OWNER-VERIFICATION.md`. The post-merge cross-batch audit is `docs/CROSS-BATCH-2-3-AUDIT.md`, and fresh CI/security run `48868387063` passed on that exact merge commit. B3.1–B3.6 implementation and verification evidence were completed on 2026-12-11, with Excel-specific workbook lineage explicitly deferred to the Excel engine work in B5/B6.

### B3.1 — Implement immutable source-file storage
[x] **IMPLEMENTED**

Store original imported bytes separately from project metadata and derived datasets. Record filename, detected format, size, import timestamp, content hash and project relationship. Treat originals as read-only. Handle duplicate imports deliberately without confusing identity and content equality.

**Required verification:** Binary integrity/hash tests, reload/reopen tests, duplicate-file behavior, quota failure tests and proof that transformations never mutate original bytes.

### B3.2 — Implement dataset version model
[x] **IMPLEMENTED**

Represent imported and transformed datasets as identifiable versions with parent/source references, schema, engine type, creation metadata and transformation provenance. Define retention and deletion semantics. Avoid copying full datasets unnecessarily where a safe operation log or storage strategy is more efficient, but never trade away recoverability.

**Required verification:** Version graph tests, branching tests, stable identity tests and recovery tests for a previous version.

### B3.3 — Implement transformation provenance and data lineage
[x] **IMPLEMENTED**

Record the source dataset/version and ordered operations that produced a derived dataset. Track operation parameters and software/schema version without storing secrets. The Batch 3 foundation is engine-neutral and verified for the existing CSV project/version path. Excel workbook, worksheet, cell and range references are a follow-on to the Excel workbook model and adapters in B5.1/B5.3/B5.5; do not claim Excel-specific lineage until those fields and tests exist.

**Required verification:** Deterministic lineage reconstruction tests and UI/domain tests proving a user can trace a CSV-derived dataset back to its source and ordered operations. Excel-specific lineage is verified with the Excel engine in Batch 5/6.

### B3.4 — Implement autosave and safe project reopening
[x] **IMPLEMENTED**

Persist project changes at safe transaction boundaries. Restore the last consistent project state after reload or browser restart. Detect incomplete writes and present recovery choices where needed. Do not autosave destructive operations before preview/approval.

**Required verification:** Reload/restart tests, simulated interrupted-write tests, recovery tests and proof that unapproved previews are not committed.

### B3.5 — Implement version comparison and restoration foundation
[x] **IMPLEMENTED**

Allow users to inspect available dataset versions and restore or branch from a prior version without destroying newer work. Clearly distinguish restore, duplicate/branch and permanent deletion.

**Required verification:** Version transition tests, restore correctness, branch independence and UI confirmation tests.

### B3.6 — Implement local project backup and restore
[x] **IMPLEMENTED**

Define an exportable project backup format with manifest, versioning, integrity hashes and safe handling of source files and derived artifacts. Import must validate content before changing existing projects and must not overwrite a project silently.

**Required verification:** Round-trip backup/restore tests, corrupt archive/manifest tests, duplicate project ID handling and interrupted import tests.

**Batch exit criteria:** The implementation and automated verification criteria are met. The owner reviewed the application-level evidence and approved B3.1–B3.6 on 2026-12-11; all six tasks are `[x]`. The approval is based on the documented evidence and does not claim the owner personally reran the test suite.

---

**Batch 3 final verification record — 2026-12-10**

- **Implementation PRs:** PR #15 (versioning/recovery foundation, merged) and PR #18 (audit hardening, provenance UI and final acceptance record).
- **Final PR #18 code head:** a084309616becadd8a8c78cbf6c34e17264311ec.
- **CI:** GitHub Actions run 48672671011 passed on that exact code head, including the final backup activity-ID validation.
- **Results:** 952 unit tests across 71 test files; 154/154 Playwright browser tests; dependency audit found 0 vulnerabilities; typecheck, lint, build, scope guard, dist guard and dev-server smoke all passed.
- **Coverage:** SHA-256 source/snapshot integrity; duplicate import identity; immutable originals; snapshot recovery after source corruption; ordered/redacted provenance; backup export/import redaction; version/source relationship validation; current-version pointer and highest-version consistency; duplicate IDs (including activity IDs) and version numbers; parent/restore graph-cycle checks; branch-vs-restore semantics; metadata comparison; restore-as-new-version; branch independence; backup size preflight, payload hashes, relationship checks, ID remapping and transactional recovery.
- **Known accepted limits:** In the B3-specific verification run, actual browser quota exhaustion and forced process-kill/restart during an in-flight IndexedDB write were not physically induced; quota/error mapping and transaction-abort rollback were tested. The later Batch 2 owner-verification run separately induced browser-enforced quota exhaustion and killed/restarted Chromium during an in-flight transaction; see `docs/BATCH-2-OWNER-VERIFICATION.md`. Provenance redaction is key-name based, not a general PII detector. Version retention is explicit, with no automatic pruning. No production XLSX parser, OPFS, cloud sync, deployment or release is included.
- **Owner verification:** On 2026-12-11, the owner reviewed this report and approved B3.1–B3.6 for owner-verification status updates. This is approval of the documented application-level evidence, not a claim that the owner personally reran the test suite. All six roadmap tasks are marked `[x]`.

**Cross-batch boundary:** The version API is the Batch 3 persistence foundation. Connecting approved CSV cleaning results to createDatasetVersion() remains B4.3; do not claim cleaned results are persisted until that integration is implemented and verified.

## Batch 4 — Integrate and preserve the existing CSV engine

**Purpose:** Make the existing CSV workflow project-aware without replacing it.

**Dependencies:** Batches 2 and 3 owner verified. Batch 2 merged at `e521170a0d1365e344cea26190bc9e4b0b2d53af`; cross-batch audit `docs/CROSS-BATCH-2-3-AUDIT.md` reports no blocking findings, and exact-commit CI/security run `48868387063` passed.

**Batch 4 status:** `[x] COMPLETED — OWNER VERIFIED (2026-12-12)`

**Owner acceptance record (2026-12-12):** The owner formally accepted the complete Batch 4 owner acceptance review. The manual walkthrough for B4.1, B4.2, B4.4 and B4.5 was performed against verified implementation commit `966a1b27a33f086b2236186772f7cb38c6900ba7` on branch `batch4-b44-b45-verification`; B4.3 was already owner-verified and was not reopened. The permanent evidence is `docs/verification/batch-4-owner-acceptance/BATCH-4-OWNER-ACCEPTANCE-REPORT.md`, with the evidence manifest, IndexedDB record dump, screenshots, source/download artifacts, project backup and checksum list in the same directory. This acceptance is based on the documented manual browser walkthrough and the existing automated CI evidence; it is not a claim that the owner personally reran the automated suites.

### B4.1 — Route CSV import into a selected project
[x] **OWNER VERIFIED / COMPLETED (2026-12-12)**

The current project-aware CSV import path is already present. `ProjectOverviewPage` links into `/import?projectId=...`; `ImportPage` preserves the existing CSV parser/settings/preview behavior and calls `repository.addImportedDataset` on Continue, storing the original Blob, SHA-256 identity, detected format, import settings, dimensions and initial source-reference version. Do not rewrite this path without a demonstrated gap.

**Evidence:** `src/ui/ProjectOverviewPage.tsx`, `src/ui/ImportPage.tsx`, `src/core/projects/repository.ts`; `e2e/projects.spec.ts` test `stores multiple reviewed CSV imports and their original Blobs in one project` verifies two imports, exact original bytes/hashes, settings, v1 records and privacy-safe activity. The integrated full Playwright suite passed in CI run `48868387063` on merge commit `e521170a0d1365e344cea26190bc9e4b0b2d53af`.

**Required verification:** Retain existing CSV import regression tests and project-import coverage for persistence, source-byte integrity, invalid files and import errors. Add tests only for gaps found during the task review.

**Owner acceptance (2026-12-12):** The owner accepted the manual project-import walkthrough. A CSV imported through the project link persisted in the selected project with exact original bytes and SHA-256, saved settings, dimensions and an initial source-reference version; a second import remained a separate dataset with its own matching source hash. A zero-byte CSV was rejected with a visible import error and created no dataset or version. Evidence: `docs/verification/batch-4-owner-acceptance/BATCH-4-OWNER-ACCEPTANCE-REPORT.md` section 3; verified implementation commit `966a1b27a33f086b2236186772f7cb38c6900ba7`.

### B4.2 — Reopen a persisted CSV dataset
[x] **OWNER VERIFIED / COMPLETED (2026-12-12)**

The project overview already reopens persisted CSV source-reference and snapshot versions. It verifies snapshot/source integrity, restores saved import settings, and rebuilds the import session from IndexedDB rather than relying on the previous page's in-memory file. Missing/corrupt source or snapshot data produces a recovery error. Do not duplicate this implementation; extend it only where the task review identifies a verified gap.

**Evidence:** `src/ui/ProjectOverviewPage.tsx` (`openDatasetVersion`) and `src/ui/ImportPage.tsx`; `e2e/projects.spec.ts` tests `reopens saved datasets, restores versions without erasing history and branches independently` and `reopens a verified snapshot version instead of silently loading original bytes` cover browser reload, restored delimiter, source-reference reopen, snapshot hash validation and reopening a snapshot despite corrupted original bytes. Integrated full Playwright CI run `48868387063` passed on exact merge commit `e521170a0d1365e344cea26190bc9e4b0b2d53af`.

**Required verification:** Retain reload/restart, corrupt/missing-data recovery and import-settings tests; add regression tests only for gaps found during the task review.

**Owner acceptance (2026-12-12):** The owner accepted the manual reopen walkthrough. After a full page load, reopening the saved dataset from the project overview restored delimiter, encoding and header settings without adding a duplicate; reopening saved version 2 restored the cleaned snapshot rather than the original source. A direct `/clean` URL reload correctly had no in-memory session, confirming that the project overview is the supported reopen path. Evidence: `docs/verification/batch-4-owner-acceptance/BATCH-4-OWNER-ACCEPTANCE-REPORT.md` section 4; verified implementation commit `966a1b27a33f086b2236186772f7cb38c6900ba7`.

### B4.3 — Adapt cleaning operations to create dataset versions
[x] **OWNER VERIFIED / COMPLETED**

Keep the current cleaning operation semantics but apply approved operations to a project dataset and persist a new derived version. Preserve ordered steps, per-step/cumulative reports, preview invalidation and worker behavior. Never overwrite the source dataset.

**Evidence (2026-12-12):** `docs/B4.3-CLEANING-VERSION-INTEGRATION.md`. Project-aware `/clean` now carries `projectId`/`datasetId`/`versionId`; an explicit **Save cleaned result as version** panel serializes the approved ordered steps through the existing compute engine and calls the existing atomic `ProjectRepository.createDatasetVersion()`. The original source-reference v1, original Blob/hash and import settings stay unchanged; snapshots record parent lineage, ordered operation parameters, software/schema versions, snapshot import settings and row/column counts. Preview/step edits never write; overlapping clicks and stale completions are rejected; stale-parent, quota/storage and transaction failures remain visible with no false success. After a snapshot commits, the in-memory import is still based on its former parent, so the save panel now requires reopening the committed snapshot from project history before another save. That makes the next child payload and operation log accurately describe operations applied to the new parent; a pending-write session change also reconciles the committed URL while blocking unsafe follow-up saves. Non-project cleaning is unchanged. Coverage: `tests/core/projects/cleaning-version.test.ts`, `tests/ui/clean-version-save.test.tsx` (including safe reopen-before-next-save and reopened-snapshot lineage), and `e2e/projects.spec.ts` save/reopen and quota-rollback tests, plus the existing cleaning/worker/export suites. The original implementation's gates passed; the follow-up lineage/race corrections also passed the full GitHub Actions run `48948002955` on commit `4a18baaa9d966a193593ee1482bdd5ec9041ef22` (security audit, typecheck, lint, unit tests, build, scope/dist/dev checks and Playwright end-to-end step). The detailed evidence is in `docs/B4.3-CLEANING-VERSION-INTEGRATION.md`. B4.3 was subsequently owner-verified; see the owner functional verification below.

**Owner functional verification (2026-12-12):** The owner reports a successful manual browser walkthrough against merged commit `ad2df0bab779ca2827797cd13ed6045f8de137bd`: source-reference v1 and original bytes/hash remained immutable; explicit save created the expected v2 snapshot and ordered provenance; reopening v2 and saving a new operation created v3 with v2 as parent and only the new operation in its log; ordinary non-project cleaning remained unchanged. The owner ran `npm run build` and the production preview but did not rerun the full unit/Playwright suites during this manual check. Functional verification is reported as passed; B4.3 remains `[P]` pending UX sign-off on save-panel wording/placement and the reopen flow. See the owner functional verification and UX sign-off sections in `docs/B4.3-CLEANING-VERSION-INTEGRATION.md`. The version-history copy fixes and additional sequential-lineage browser assertions merged in PR #25 (`0c7d00a9c3677a582ac386976c210f30263fe8e0`); PR-head CI run `48951634357` passed with 967 unit tests and 183 Playwright tests, and fresh post-merge CI run `48951930779` passed on the exact main merge commit. The owner subsequently approved the save-panel wording/placement and the saved-dataset reopen flow on 2026-12-12. B4.3 is therefore owner-verified and complete. The accepted workflow requires reopening each committed snapshot before continuing, and version operation logs remain delta-based with parent lineage.

**Required verification:** Existing cleaning suite plus version/lineage tests, preview-staleness tests, worker tests and no-source-mutation assertions.

### B4.4 — Migrate and preserve existing recipe behavior
[x] **OWNER VERIFIED / COMPLETED (2026-12-12)**

Integrate saved CSV recipes with projects and the new workflow foundations without breaking existing recipe compatibility. Design an explicit migration for current local recipe keys/schema if required. Never silently discard recipes or change replay semantics.

**Required verification:** Existing global recipe/replay tests and legacy localStorage fixtures; project recipe schema/persistence/limits/archived-project behavior; project backup round-trip and compatibility with older manifests that omit recipes; invalid recipe tests and project-scoped replay E2E. No global recipe migration test is required because the existing localStorage records are deliberately left untouched.

**Implementation and CI evidence (2026-12-12):** PR #28 (`0d2b276b74160dc1ea147510fdc48661adb1a8bc`) adds project-scoped recipes in IndexedDB v3, preserves global v1 localStorage recipes unchanged, supports project recipe save/list/replay/delete and repository rename, includes recipes in schema-v2 project backups while continuing to read schema-v1 backups without recipes, and verifies replay into a new project dataset plus version save. PR-head CI run `48956776625` passed on exact head `af38c12b569c745e230dc9f957aee5e02d7793c5`: 970 unit tests across 73 files, 184 Playwright tests, dependency audit, typecheck, lint, build, scope/dist guards and dev-server smoke. The code was squash-merged as `0d2b276b74160dc1ea147510fdc48661adb1a8bc`. See `docs/B4.4-RECIPE-PROJECT-INTEGRATION.md`.

**Owner acceptance (2026-12-12):** The owner accepted the manual recipe/replay/backup/restore/archive walkthrough. The project recipe survived reload, replayed against a different CSV into a new project dataset, was included in a schema-v2 backup, restored into a separate project with remapped IDs and preserved hashes/lineage, and became read-only in the archived copy. Evidence: `docs/verification/batch-4-owner-acceptance/BATCH-4-OWNER-ACCEPTANCE-REPORT.md` section 6; verified implementation commit `966a1b27a33f086b2236186772f7cb38c6900ba7`.

### B4.5 — Verify CSV export and original download in project context
[x] **OWNER VERIFIED / COMPLETED (2026-12-12)**

Preserve cleaned CSV export options, formula-like warnings, original-byte download and download lifecycle. Associate exported artifacts with the correct project/version where the product design requires it. Do not silently change CSV output defaults.

**Required verification:** Existing export tests, byte-level fixtures, original-vs-derived integrity tests and Playwright download tests.

**Implementation and CI evidence (2026-12-12):** PR #30 (`899c925ad11160968e4be4bd81e9786c3eec8299`) adds project-context Playwright coverage for exact original bytes from both import preview and cleaning export, cleaned CSV filename/default bytes, formula-like warning, and unchanged project version count. PR-head CI run `48957796155` passed on exact head `eb26ccba80df0803e525c54f21900d27b293c427`: 970 unit tests across 73 files, 185 Playwright tests, dependency audit, typecheck, lint, build, scope/dist guards and dev-server smoke. The test-only PR was squash-merged as `899c925ad11160968e4be4bd81e9786c3eec8299`. No CSV serialization defaults or application behavior changed. See `docs/B4.5-PROJECT-CSV-EXPORT-VERIFICATION.md`.

**Owner acceptance (2026-12-12):** The owner accepted the manual project-context export walkthrough. Both original downloads were byte-identical to the 23-byte source with the same SHA-256; formula-like detection reported exactly one value; mitigation remained off; the cleaned CSV had trimmed values, no UTF-8 BOM, CRLF endings and the comma delimiter; and downloading created no new project version. Evidence: `docs/verification/batch-4-owner-acceptance/BATCH-4-OWNER-ACCEPTANCE-REPORT.md` section 7; verified implementation commit `966a1b27a33f086b2236186772f7cb38c6900ba7`.

**Batch 4 final verification record — 2026-12-12**

- **Owner acceptance:** The owner formally accepted the complete manual B4.1, B4.2, B4.4 and B4.5 walkthrough on 2026-12-12. B4.3 was already owner-verified and was retained unchanged.
- **Implementation commit verified:** `966a1b27a33f086b2236186772f7cb38c6900ba7` on branch `batch4-b44-b45-verification`.
- **Results:** B4.1 PASS, B4.2 PASS, B4.3 PASS (previously accepted), B4.4 PASS, B4.5 PASS. No application failure was observed.
- **Evidence:** `docs/verification/batch-4-owner-acceptance/` contains the consolidated report, evidence manifest, detailed IndexedDB record dump, all 11 screenshots, source CSVs, empty-file fixture, original downloads, cleaned CSV, project backup and SHA-256 checksum list.
- **Known limits:** Corrupt/missing-data recovery, schema-v1 backup compatibility and repository-level archived-write rejection were not manually repeated in the acceptance session; automated coverage remains the reference. The manual walkthrough did not rerun the automated suite; docs-only CI run `49000360470` passed on evidence commit `0d49830938eff1419435f4e73483655945034407`.
- **Batch result:** Batch 4 complete. Batch 5 has not been started.

**Batch exit criteria:** Existing CSV journeys work through persistent projects and all established behavior remains covered by regression tests. B4.1–B4.5 are owner-verified as of 2026-12-12; see `docs/verification/batch-4-owner-acceptance/BATCH-4-OWNER-ACCEPTANCE-REPORT.md`.

---

## Batch 5 — Excel engine foundation and workbook workspace

**Purpose:** Add a genuinely independent Excel workbook engine.

**Dependencies:** The technical foundations in B0, B1.1–B1.5, B2.2 and B3.1–B3.6 have implementation and verification evidence. B1.4 is **conditionally GO for read/import only**: `read-excel-file@9.3.25` passed valid-workbook security and dedicated Chromium Worker evaluation and is approved behind application preflight. Lossless XLSX write-back remains **NO-GO**. Owner-verification labels are not used as technical blockers in this execution pass.

**Owner decisions (2026-12-12):** Architecture = separate module; Excel scope = full data-workbook support; development priority = parallel. B5.1, B5.2, B5.3 and B5.4 are technically implemented with real OOXML fixtures and exact-head CI. The approved data reader extracts worksheet values only; the separate metadata reader retains workbook structure and fidelity findings, and the original uploaded XLSX remains immutable. B5.4 provides multi-worksheet selection and one independent `DatasetView` per selected worksheet; project persistence remains later work in B5.6. No write/overwrite path is enabled.

### B5.1 — Implement Excel engine boundary and workbook domain model
[x] **OWNER VERIFIED / COMPLETED — 2026-12-19**

Create an Excel-specific domain model for workbook, worksheet, cell/range references, workbook metadata and supported feature preservation. Keep it separate from CSV dataset internals. Define adapters that expose tabular worksheet data through the shared contract without discarding workbook metadata.

**Required verification:** Domain/schema tests, contract conformance tests and architecture-boundary checks preventing Excel modules from depending on CSV parsing internals.

**Implementation evidence (2026-12-12):** Parser-neutral schemas and types are implemented in `src/core/excel/model.ts`; `createExcelWorksheetDatasetProjection()` adapts explicit worksheet values to `DatasetView` while preserving 1-based source row/column/cell references. Tests cover workbook/worksheet metadata, hidden sheets, package-part path safety, formula text vs cached values, empty cells, fidelity status, rectangular projection, source mapping and non-mutation. `tests/core/excel/architecture.test.ts` and `tests/core/module-boundaries.test.ts` guard module ownership. See `docs/B5.1-EXCEL-DOMAIN-MODEL.md`. **Final exact-head verification:** PR head `0ce6ebc0b337e5af84202f3aadb537523a3154b2`, CI [run 541](https://github.com/john-nelsongreat/tabelform/actions/runs/49024427345): dependency audit 0 vulnerabilities; typecheck, lint, build, scope/dist guards, dev smoke; 1,019 unit tests passed (20 skipped); Chromium E2E 185/185 passed. The model/projection foundation is technically complete; reader-based import integration is B5.4.

### B5.2 — Implement XLSX file detection and import validation
[x] **OWNER VERIFIED / COMPLETED — 2026-12-19**

Detect supported XLSX files and validate archive structure, workbook metadata and limits. Handle corrupt, encrypted, password-protected, unsupported legacy XLS and mislabeled files with clear errors. Do not parse XLSX as CSV. Do not claim XLS support unless separately approved and tested.

**Required verification:** Fixture tests for valid, malformed, mislabeled, encrypted/unsupported and oversized inputs; safe failure tests; import size/memory measurements.

**Implementation evidence (2026-12-12):** `inspectZipArchive()` and `validateXlsxFile()` provide the structural ZIP/central-directory stage; `validateXlsxArchiveContent()` adds bounded streaming expansion of every package part, actual 50 MiB per-entry and 200 MiB aggregate budgets, size/CRC verification and DTD/entity rejection across all XML/relationship parts. `inspectExcelWorkbook()` invokes the full content preflight before the B5.3 metadata reader. It retains the existing 50 MiB upload limit and explicitly defers `.xls` and `.xlsm`. Exact-head candidate evaluation [run 122](https://github.com/john-nelsongreat/tabelform/actions/runs/49024427299) passed 20/20 real-workbook security/metadata tests, including under-declared 51 MiB and 225 MiB expansions and a DTD in shared strings; candidate comparison, dedicated Chromium Worker and unchanged distribution guard passed. The 5 MiB worksheet fixture completed in 72.4 ms; the minified Worker bundle was 54,821 bytes. Main application CI [run 541](https://github.com/john-nelsongreat/tabelform/actions/runs/49024427345) passed audit (0 vulnerabilities), typecheck, lint, 1,019 unit tests (20 skipped), build, scope/dist guards, dev-server smoke and Chromium E2E 185/185. `validateXlsxFile()` alone is not a safe parser gate; B5.4 must call `inspectExcelWorkbook()` before the data reader in a dedicated Worker.

### B5.3 — Implement workbook and worksheet inspection
[x] **OWNER VERIFIED / COMPLETED — 2026-12-19**

Read workbook metadata and list worksheets, including visibility/state where supported. Expose sheet names, dimensions and available metadata. Preserve original workbook structure. Avoid loading every worksheet's full cell data into UI state just to render the workbook list.

**Required verification:** Multi-sheet fixtures, hidden-sheet fixtures, empty-sheet fixtures and workbook metadata comparison tests.

**Implementation evidence (2026-12-12):** `inspectExcelWorkbook()` invokes B5.2 `validateXlsxArchiveContent()` before the metadata reader, passing a defensive byte copy and validating the result against B5.1 schemas. The full preflight streams every ZIP part, enforces actual expansion budgets, verifies sizes/CRCs and rejects DTD/entity declarations across all XML/relationship parts. `OoxmlExcelWorkbookMetadataReader` then extracts bounded metadata-bearing OOXML parts and returns worksheet order/visibility/dimensions, merged ranges, table/drawing references, defined names, package relationships/content types and fidelity metadata without loading cell grids. It rechecks extracted metadata part sizes/CRCs, rejects unsafe internal relationship targets and never fetches external targets. Real fixtures cover visible/hidden/very-hidden/empty sheets, tables, comments, drawings, charts, images, names, large worksheet XML, underdeclared 51 MiB and 225 MiB expansions, DTD in shared strings and external relationships. See `docs/B5.3-WORKBOOK-INSPECTION.md`. **Final exact-head verification:** candidate evaluation [run 122](https://github.com/john-nelsongreat/tabelform/actions/runs/49024427299) passed the full real-workbook metadata/security suite and dedicated Chromium Worker probe. Main CI [run 541](https://github.com/john-nelsongreat/tabelform/actions/runs/49024427345) passed audit (0 vulnerabilities), typecheck, lint, 1,019 unit tests (20 skipped), build, scope/dist guards, dev-server smoke and Chromium E2E 185/185. The metadata-inspection boundary is technically complete; cell extraction/import UX is B5.4, not B5.3.

### B5.4 — Build Excel import and sheet-selection experience
[x] **OWNER VERIFIED / COMPLETED — 2026-12-19**

Create an Excel-specific import flow consistent with the shared Tabelform design. Allow workbook inspection and selection of one or more sheets for data work. Explain which workbook features are recognized, preserved, unsupported or at risk. Keep CSV import routing and screens independent.

**Required verification:** Playwright tests for workbook selection, multiple sheets, unsupported-feature warnings, accessibility and error states.

**Implementation evidence (2026-12-13):** The `/excel` route is independent of CSV import and is scoped so the Excel Worker is not created on other pages. `src/core/excel/extract.ts` converts approved-reader values to text without coercion, selects an explicit header row, pads short rows, reports empty/duplicate headers, dates, booleans and cached formulas, preserves source row/column/cell origins, and projects a rectangular `DatasetView`. `src/worker/excel-handler.ts` makes extraction structurally unreachable until `inspectExcelWorkbook()` has passed full B5.2 preflight for the same workbook revision in that Worker; failed inspections clear retained workbook bytes. `ReadExcelFileWorksheetReader` wraps only `read-excel-file@9.3.25` in the dedicated Worker with `trim: false` and identity number parsing. The UI supports selecting any number of visible, hidden and very-hidden worksheets from an accessible checkbox list. Each selected worksheet owns its header row, extraction status, request revision, errors and independent `DatasetView` with its own workbook/worksheet/dataset identity and row/column/cell origins; worksheets are never concatenated. Extraction remains sequential through the existing Worker queue, and stale or cancelled results cannot replace a newer selection or header choice. The UI also provides per-worksheet preview switching, bounded preview, explicit value semantics and warnings, original-workbook download, and independent partial-failure and Worker error states. Tests cover extraction/projection, real feature-rich and multi-worksheet OOXML fixtures, hidden/very-hidden sheets, cached formulas, leading zeros, empty/malformed archives, adversarial archive rejection before reader invocation, a real Chromium Worker, sequential multi-sheet Worker gating, UI selection/header/stale-response states and accessibility. See `docs/B5.4-WORKSHEET-DATA-EXTRACTION.md`. Local final-tree verification (2026-12-13): typecheck and lint pass; focused Excel suite 53 passed / 1 skipped; 83 Vitest files passed / 2 skipped with 1,073 tests passed / 21 skipped; build 2,214 modules with a 206.37 kB `excel.worker`; scope guard 101 files / 0 banned patterns; dist guard 0 findings; dev smoke HTTP 200; npm audit 0 vulnerabilities; Chromium E2E 198/198 passed, including the multi-worksheet production journey and 340 px containment regression. Final exact-head CI on `b6d967015a524c9cad0e00a5c54e52791209c780` (PR #36): CI run 49093765006 passed audit (0 vulnerabilities), typecheck, lint, 1,073 unit tests (21 skipped), build, scope/dist guards, dev smoke and Chromium E2E 198/198; XLSX candidate run 49093764999 passed 26/26 integration tests against generated OOXML fixtures plus the Chromium Worker probe. No deployment, release or merge is part of this batch.

### B5.5 — Implement workbook preview and tabular projection
[x] **OWNER VERIFIED / COMPLETED — 2026-12-19**

B5.4 now delivers bounded previews and one independent, provenance-preserving `DatasetView` per selected worksheet. B5.5 completes the remaining integration: make Excel `DatasetView` values consumable through the shared analytics and data-quality service boundaries, preserve worksheet/cell origins wherever those services support lineage, and audit whether additional displayed-value metadata can be represented reliably by the approved reader. Keep formulas, cached results and displayed values distinct only where supported by actual source evidence. Never infer or calculate a formula result.

**Required verification:** Shared analytics and quality services accept Excel `DatasetView` values through the canonical contract; multi-sheet identity and source origins survive service boundaries; mixed data, empty cells, formulas/cached values, dates, leading zeros, large-sheet limits and CSV regression behaviour (including CSV datasets wider than the Excel worksheet limit) are covered by tests. Exact-head CI and XLSX candidate evaluation must pass.

**Implementation evidence (2026-12-14):** Investigation found no existing shared analytics or data-quality application services on the B5.4 base; Batch 7 quality/profiling and Batch 9 analytics remain future work, and the CSV path had no `DatasetView` service consumer. B5.5 therefore adds the smallest parser-neutral boundary in `src/core/shared/` rather than Batch 7 rules or UI. `SharedDatasetView` wraps the canonical `DatasetView` with validated Excel lineage and explicit value semantics; `sharedDatasetViewFromExcelProjection()` accepts B5.4 output structurally and `sharedDatasetViewFromCsv()` represents CSV without inventing workbook identity. `acceptDatasetView()` enforces runtime object/array shape, provenance, kinds, ordered/unique row and column origins, per-cell row/column consistency, value semantics, the existing 500,000-row ceiling and an Excel-specific 16,384-column worksheet ceiling before scanning; malformed inputs return structured errors. CSV views retain their existing column behavior. Accepted views require non-empty headers, so no redundant empty-header metric is exposed. `analyzeDatasetView()` and `assessDatasetViewQuality()` provide bounded read-only summaries with source worksheet rows for quality findings and formula examples. Each worksheet remains an independent input. Empty cells remain empty strings, formula cells use saved cached results and are never recalculated, and `displayedValues` is fixed to `not-available` because the approved reader has no reliable per-cell number-format/displayed-text evidence. Shared formula-like detection and non-ASCII counting moved to `src/core/shared/` with export-path re-exports, preserving the CSV import/export API and behavior. No Worker, protocol, extraction, preflight, persistence, write-back, dependency or UI change is included. Tests: 32 new tests across shared intake, analysis, quality and real-reader Excel integration (multi-sheet isolation, strict lineage ordering and cell mapping, malformed runtime inputs, exact Excel column boundary, CSV width compatibility, cached formulas, empty cells and limits), plus an actual CSV import-result regression. Local final-tree verification: focused shared/export run 8 files / 97 tests passed; full suite 87 files passed / 2 skipped with 1,100 tests passed / 21 skipped; typecheck and lint pass; build 2,216 modules with a 206.37 kB `excel.worker`; scope guard 107 files / 0 banned patterns; dist guard 0 findings; dev smoke HTTP 200; Chromium E2E 198/198 on rerun (one unrelated transient blob-read failure in an existing export round-trip passed in isolation); npm audit 0 vulnerabilities. See `docs/B5.5-SHARED-EXCEL-PROJECTION.md`. Review-hardening adds defensive runtime shape validation, strict ordered/unique worksheet lineage checks, cell-to-row-and-column consistency, the exact Excel column-limit boundary test, and removes the unreachable empty-header metric. The 12,000-row test covers mapping correctness; it is not a timing benchmark. Exact-head CI on review-hardened code head `513eeb189177430c5f09506c37437cd9f27aa512` passed [run 49262380217](https://github.com/john-nelsongreat/tabelform/actions/runs/49262380217): 88 test files passed / 2 skipped; 1,105 tests passed / 21 skipped; typecheck, lint, audit (0 vulnerabilities), build (2,216 modules), scope guard (107 files / 0 banned patterns), dist guard (0 findings), dev smoke HTTP 200 and Chromium E2E 198/198. A final docs-only commit follows this code head and receives its own CI run. The separate XLSX candidate evaluation is a manual `workflow_dispatch` and remains pending on the current PR head. No merge, deployment, release or B5.6 work is part of this batch.

### B5.6 — Persist workbooks in projects
[x] **OWNER VERIFIED / COMPLETED — 2026-12-19; reopen regression fixed in PR #83**

Store original workbook bytes and Excel-specific metadata through the project storage layer. Create references to selected sheet datasets without duplicating the original workbook unnecessarily. Reopen the workbook after reload and retain the correct sheet selection.

**Required verification:** Binary integrity, reload/reopen, multi-sheet relationship and project isolation tests.

**Batch exit criteria:** B5.1–B5.6 are owner-verified and Batch 5 is **CLOSED — OWNER ACCEPTED (2026-12-19)**. B5.6's reopen-workbook issue was tracked in PR #83 and its fix merged to main as `2ecd005b2b8a02978cac655cef0e6e45d160b4f7`; the earlier acceptance exception is resolved by the merged fix and post-fix verification record.
---

## Batch 6 — Excel cleaning, transformations and export integrity

**Purpose:** Make Excel a useful data-preparation engine, not merely a file viewer.

**Dependencies:** Batch 5 technical implementation is complete; owner verification is pending. B6 cleaning review can be performed against the merged B5 baseline, but Batch 6 owner closure depends on the consolidated B5/B6 owner walkthrough.

### B6.1 — Implement worksheet-scoped row and column operations
[x] **OWNER VERIFIED / COMPLETED — 2026-12-19**

Implement supported row/column selection, removal, rename and reorder operations in the Excel engine. Each operation is scoped to one worksheet projection; selected worksheets remain independent datasets. Preserve workbook identity and source-cell coordinates, and warn about source formulas, tables, charts, merged cells and defined names. These operations create derived datasets only and do not rewrite the original XLSX package.

**Evidence:** src/core/excel/operations.ts provides validated select/remove/rename/reorder operations for rows and columns using stable source-row coordinates and column IDs. Every surviving cell retains its original worksheet coordinate. Empty-result operations, unknown coordinates, duplicate names, invalid reorder permutations and workbook/worksheet identity mismatches are rejected. Targeted impact warnings are returned for formulas, tables, drawing/chart relationships, merged ranges and defined names. tests/core/excel/operations.test.ts covers multi-worksheet identity isolation, source lineage, warnings, input immutability and failure cases.

**Required verification:** Exact-head GitHub Actions typecheck, lint, unit tests, build, scope/dist guards, dev smoke and Chromium E2E. Owner review remains required; no XLSX write-back or formula/reference rewriting is claimed.
### B6.2 — Implement missing-value and duplicate handling for worksheets
[x] **OWNER VERIFIED / COMPLETED — 2026-12-19**

Implement blank, empty-string, whitespace and formula-aware missing-value handling. Support filling selected cells, dropping rows by any/all selected-column policy, and removing duplicates by selected key columns with keep-first/last, case and trimming controls. Formula cells are excluded by default; including cached formula values is explicit. Blank, empty-string and whitespace duplicate keys remain distinct.

**Evidence:** The OOXML reader indexes formula and explicit empty-string addresses, including inline strings and shared-string entries. Each projected cell's semantics are computed on demand from compact source-coordinate formula/empty-string indexes plus its current value; this avoids a per-cell metadata object grid. The bounded index is capped at 250,000 addresses per category per worksheet; truncated or unavailable metadata marks the projection incomplete and operations refuse to guess. The index is transient and is reconstructed from the immutable source XLSX rather than persisted in the workbook record. The engine implements fill, drop-rows, duplicate removal and immutable preview plans with source revision and an explicit requires-confirmation flag. Focused tests cover the OOXML cell classes, formula policies, missing policies, duplicate key semantics, keep-first/last, lineage and preview immutability.

**Required verification:** Exact-head GitHub Actions typecheck, lint, focused/full unit tests, build, security/scope guards, dev smoke and Chromium E2E. B6.5 must wire the confirmation flag into the workspace and only adopt destructive candidates after explicit user confirmation. Original workbook bytes and formula expressions remain unchanged.
### B6.3 — Implement data type and value transformations
[x] **OWNER VERIFIED / COMPLETED — 2026-12-19**

Implement explicit conversions for numeric, date/time, boolean, text and identifier values. Preserve identifiers and leading zeros unless the user explicitly chooses numeric conversion. Numeric parsing uses explicit decimal/group separators and string normalization, preserving decimal precision without floating-point coercion. Date/time parsing supports explicit YMD/MDY/DMY order, ISO date/date-time, time-only values and optional Excel serials using the workbook's 1900/1904 date system; the fictitious 1900 serial day 60 is rejected. Boolean parsing accepts a documented token set. Invalid values are either retained with an unparsed count and sample or cause the operation to fail atomically.

**Evidence:** The convertColumn operation updates only the derived worksheet projection and its declared column kind. Formula cells are excluded by default; including cached formula values is explicit, and successfully converted formula cells lose formula identity only in the derived projection. Formula expressions and source XLSX bytes are unchanged. Conversion reports include converted-cell and invalid-value counts plus source-row samples. The operation exposes an immutable preview candidate and marks conversion as requiring confirmation.

**Required verification:** Numeric locale/grouping and precision cases, date-order/leap-year/time/Excel-serial edge cases, boolean tokens, invalid-conversion atomicity, leading-zero identifiers, formula policy, preview immutability and exact-head GitHub Actions checks. B6.5 must wire the confirmation flag into the workspace.
### B6.4 — Implement Excel text and conditional transformations
[x] **OWNER VERIFIED / COMPLETED — 2026-12-19**

Implement explicit text normalization, find/replace, split/combine and conditional transformations over the worksheet projection. All operations produce immutable derived projections; the original workbook package, formulas and source bytes are not rewritten.

**Evidence:** `src/core/excel/operations.ts` implements:
- Trim from both ends, start or end, with optional whitespace collapsing.
- Unicode-aware upper/lower/title case conversion.
- Literal find/replace with explicit case sensitivity and first/all replacement.
- Conditional matching for equals, contains, starts-with, ends-with, blank, explicit empty-string and whitespace cells; actions set a value or perform literal replacement.
- Delimiter-based split into named derived columns, with explicit remainder handling and a keep/remove source-column choice.
- Multi-column combine with explicit delimiter, trim/skip-empty controls and a keep/remove source-column choice.

Derived columns receive stable identities and source-coordinate lineage. Formula cells are excluded by default. Cached formula values require explicit inclusion; when retained columns share source lineage, inclusion is rejected rather than changing formula identity for another projected column. Split/combine cached-value inclusion is only allowed when the source columns are removed from the derived projection. New derived fields are string projections; this does not claim cell-style recreation or XLSX write-back.

The operation preview marks text, conditional, split and combine operations as requiring confirmation. B6.5 must enforce this before adopting candidate projections and add operation history/undo.

**Verification:** Exact-head [GitHub Actions run #49536016145](https://github.com/john-nelsongreat/tabelform/actions/runs/49536016145) passed: dependency audit, typecheck, lint, 93 test files passed / 2 skipped, 1,175 tests passed / 21 skipped, production build, scope guard, dist guard, development-server smoke and Chromium E2E. Focused tests cover Unicode/literal behavior, blank-vs-empty-string semantics, formula policies, derived-column lineage, confirmation previews and source immutability.
### B6.5 — Implement preview and projection for Excel cleaning operations
[x] **OWNER VERIFIED / COMPLETED — 2026-12-19**

Connect B6.1–B6.4 operations to the worksheet workspace. Users can configure all supported row/column selection and ordering, rename, missing-value, duplicate, type conversion, text, conditional, split and combine operations. Each operation produces a separate candidate projection and impact report; the candidate is shown separately and only becomes the active worksheet projection after explicit confirmation. Editing operation parameters or cancelling invalidates the candidate.

**History and undo:** Per-worksheet history stores the operation parameters, impact report, workbook/worksheet identity, source revision and resulting in-session dataset version. Undo/redo deterministically replays the validated operation sequence from the immutable extraction projection; applying a new operation after undo truncates the redo branch. History is capped at 50 entries. Header changes, re-extraction, workbook replacement, apply, undo, redo and reset invalidate pending previews. The original XLSX bytes and formula expressions remain unchanged.

**Explicit limits:** History is session-only and is not persisted in the B5.6 project record; saving the workbook still saves the original workbook/import selection, not transformed XLSX output. Operation previews execute synchronously on the main thread. Large-workbook performance and possible Worker offload remain a B16 hardening gate; no large-file cleaning latency claim is made. XLSX write-back remains separately blocked under B6.6.

**Evidence:** Exact-head [GitHub Actions run #49540551321](https://github.com/john-nelsongreat/tabelform/actions/runs/49540551321) passed: 93 test files passed / 2 skipped, 1,176 tests passed / 21 skipped, typecheck, lint, production build, dependency audit, scope/dist guards, development-server smoke and Chromium E2E. UI tests cover separate candidate preview, stale-preview invalidation after edits, explicit confirmation, undo, redo and redo-branch truncation.
### B6.6 — XLSX writer research and isolated preservation prototype
[~] **PRODUCTION-READINESS WORK IN PROGRESS — ISOLATED PROTOTYPE MERGED**

The writer research, architecture, new-workbook adapter and isolated existing-workbook preservation writer are merged to `main` through PR #80 as `58976584ea81d0c70b34c1e040529cca8385554c`. Dedicated verification run `50606606211` passed all four jobs; ordinary CI run `50606606212` passed. The writer remains isolated and is not imported, bundled, routed or connected to production import/edit/export/persistence flows.

The owner has directed that B6.6 non-device engineering proceed in parallel with Batch 8 and continue until the only remaining B6.6 work is physical-device verification. Do not defer a non-device task merely because it is bulky or technically difficult. Batch 8 still requires its combined owner walkthrough; B6.6 must be completed before Batch 9 begins. Physical Android-device Worker memory/cancellation/recovery evidence is scheduled for the owner's later device window. This is not approval to turn on write-back immediately. The B6.6 workstream must complete compatibility expansion, independent verification and the production integration/readiness boundary. Unsupported workbook structures must continue to fail closed; source workbooks remain immutable until an explicitly approved write-back/export workflow is ready.

**Current scope:** B6.6 is the only outstanding Batch 6 workstream. It is active in parallel with Batch 8. Complete all non-device engineering now; leave only the physical Android/device verification for the owner's later device window. B6.6 must be accepted before Batch 9.

**Revised operating plan (2026-12-21):** B6.6 follows five gated stages: (1) technical audit/recovery, (2) compatibility research, (3) evidence-selected compatibility expansion, (4) independent verification, and (5) production readiness/owner acceptance. The official process is `docs/B6.6-REVISED-OPERATING-PLAN.md`; the candidate matrix and controlled research protocol are in `docs/B6.6-COMPATIBILITY-RESEARCH-TRACKER.md`. Stage 1 audit and Stage 2 research are complete (PRs #115 and #120). Merged Stage 3 increments include PRs #121, #122, #127, #128, #132, #133, #137, #139, #140, #141, #142 and #143; PR #145 fixes zero-padded row-reference verification. PR #136 adds the default-disabled production Worker adapter boundary. PR #148 integrates the LibreOffice corpus oracle and keeps all pivot-table/cache packages inspect-only. The refreshed A1 corpus has 20 accepted outputs, all independently reopened by OpenPyXL 3.1.5 and LibreOffice 24.2.7.2 with zero failures/skips. The release gate remains false and no UI/export/persistence path is enabled. Continue non-device engineering and local Excel desktop verification now; only physical Android/device verification is reserved for the owner's later device window.

**Production-readiness audit (2026-12-21):** `docs/B6.6-EXISTING-WORKBOOK-PRESERVATION-READINESS-AUDIT.md` records the current merged implementation and evidence. The refreshed PR #148 A1 corpus reports 20/36 edit-preserved, 10 edit-refused, 6 inspect-refused and 2 quarantined; all 20 accepted outputs reopened with OpenPyXL 3.1.5 and LibreOffice 24.2.7.2, zero failures/skips. The umya 3.1.1 re-screen [50855457574](https://github.com/john-nelsongreat/tabelform/actions/runs/50855457574) reopened 10/10 semantically but preserved 0/10 untouched packages, so remains NO-GO. PR #136's default-disabled adapter is merged; PR #145 fixes zero-padded row verification; PR #148 makes pivot-table/cache packages inspect-only. The release gate remains false. B6.6 remains in progress; local Excel desktop revalidation is outstanding, while physical Android Worker memory/cancellation/recovery is the later device-only gate. Production write-back remains disabled.
### B6.7 — Implement workbook integrity and regression corpus
[x] **OWNER VERIFIED / COMPLETED — 2026-12-21**

Create a legally usable, sanitized workbook fixture corpus covering simple/multi-sheet workbooks, formulas, formatting, merged cells, hidden sheets, dates, validations and other supported structures. Add automated integrity checks and reproducible reports.

**Required verification:** Full workbook regression suite, fixture manifest and evidence of supported/unsupported feature behavior. No test may assert preservation for a feature the chosen library cannot actually preserve. The existing 38-file pinned public corpus is reused without duplicating third-party binaries. New B6.7 assertions are in `tests/excel/workbook-integrity-corpus.test.ts`; the specification and current evidence are in `docs/B6.7-WORKBOOK-INTEGRITY-REGRESSION-CORPUS.md`. Exact-head CI passed on commit `2a9f28c1fed30b9e59484f5dd4b44825a77f49b8`, [run 50429135614](https://github.com/john-nelsongreat/tabelform/actions/runs/50429135614): dependency audit (0 vulnerabilities), typecheck, lint, pinned corpus download/provenance/inspection, 96 test files passed / 2 skipped, 1,227 tests passed / 21 skipped, production build, scope/dist guards, dev-server smoke, Chromium E2E 198/198, Chromium Worker XLSX generation and independent OpenPyXL verification of a 500,000-row XLSX. B6.7 is technically implemented; owner acceptance remains pending.

**Batch exit criteria:** B6.1–B6.5 and B6.7 are owner-verified. B6.6 remains the sole outstanding Batch 6 workstream and is being completed in parallel with Batch 8; it is not deferred until Batch 8 closes. Complete all non-device compatibility, integration/readiness and independent verification now. Only physical Android/device verification is reserved for the later device window. Batch 6 cannot be marked fully closed and Batch 9 cannot begin until B6.6 passes its remaining gates and the owner explicitly accepts the documented supported subset. Production write-back remains disabled until explicit release approval.
---

## Batch 7 — Shared data quality, profiling and smart detection

**Purpose:** Make Tabelform explain the condition of data and recommend safe improvements.

**Dependencies:** B4 and B6 owner verified.

### B7.1 — Implement shared column profiling
[x] **OWNER VERIFIED / COMPLETED — 2026-12-21**

**Implementation evidence (2026-12-19):** PR #85 merged to main as `c96b77719ffa95af1522688c6b51be42c610fc47`; exact-head CI run `50465806595` passed all 49 job steps, including typecheck, lint, unit tests, build, Chromium E2E and independent workbook verification. Added bounded parser-neutral profiling for CSV and Excel through `SharedDatasetView`; focused tests cover empty/mixed values, identifiers, dates, booleans, deterministic sampling and worksheet identity. Awaiting owner verification.

Profile columns from both engines through the shared tabular contract. Calculate counts, missingness, distinct values, inferred logical types and suitable descriptive statistics. Use bounded sampling or streaming where required; label sampled estimates as estimates.

**Required verification:** Contract tests for CSV and Excel; empty, mixed-type, high-cardinality and large-data fixtures; deterministic statistics tests.

### B7.2 — Implement measurable data-quality dimensions
[x] **OWNER VERIFIED / COMPLETED — 2026-12-21**

**Integration evidence (2026-12-19):** PR #86 merged to main as `8d932551fda7eb85382eb8b69a5c56a69b648997`; exact-head CI run `50466443803` passed. Adds five independent, bounded/read-only quality measures with transparent numerators, denominators and unknown states. Owner verification deferred to Batch 7 exit.


### B7.3 — Implement data-quality issue detection
[x] **OWNER VERIFIED / COMPLETED — 2026-12-21**

**Integration evidence (2026-12-19):** PR #88 merged to main as `f6751b41ad99a0d09db77f57cc62b598251de657`; exact-head CI run `50467173963` passed. Detects missing values/empty records, duplicate rows and explicit duplicate keys, declared-kind invalid values, mixed patterns and inconsistent formats. Includes bounded scans, capped findings and source row/column references. Owner verification deferred to Batch 7 exit.


### B7.4 — Implement smart type and pattern detection
[x] **OWNER VERIFIED / COMPLETED — 2026-12-21**

**Integration evidence (2026-12-19):** PR #95 merged to main as `e7b15a60a4876c0b4f448a307d9ae783014f47bc`; exact-head CI run `50468001151` passed. Adds non-mutating numeric/date/category/identifier/phone-like/mixed/text candidates, confidence and examples, bounded sampling, and explicit locale ambiguity. No locale is guessed and no source values are changed. Owner verification deferred to Batch 7 exit.


### B7.5 — Implement recommendation and preview pipeline
[x] **OWNER VERIFIED / COMPLETED — 2026-12-21**

**Integration evidence (2026-12-19):** PR #96 merged to main as `4b96d7494ece6edc813b62a5548c21c3e8884766`; exact-head CI run `50467655544` passed. The read-only pipeline maps supported findings to risk-labelled before/after previews, marks every suggestion `awaiting-approval`, requires separate approval, never invents missing-value replacements, and scopes dismissals to dataset revision. Owner walkthrough deferred to Batch 7 exit.

Convert findings into actionable suggestions. Every suggestion must state the issue, proposed operation, expected affected records, risks and preview. Require explicit approval before applying changes. Allow dismissing suggestions and avoid repeatedly presenting dismissed items without a meaningful data change.

**Required verification:** Recommendation correctness, preview consistency, approval/cancel behavior and no-mutation-before-approval tests.

### B7.6 — Build the Data Quality Centre UI
[x] **OWNER VERIFIED / COMPLETED — 2026-12-21**

**Integration evidence (2026-12-19):** PR #98 merged to main as `ecc1aaa4bb1be8501c3692c8f0278abb941e2845`; exact-head CI run `50468899476` passed, including typecheck, lint, unit tests, production build, Chromium E2E and independent workbook verification. The reusable Data Quality Centre is scoped to CSV datasets and active Excel worksheets; it shows metrics, column profiles, filtered findings, explanations, source-row/column navigation, and revision-scoped, risk-labelled previews. Owner verification is deferred until Batch 7 exit.



### B7.7 — Consolidate CSV and Excel import entry points
[x] **OWNER VERIFIED / COMPLETED — 2026-12-21**

**Implementation evidence (2026-12-19):** Branch `batch7-7-unified-import-entry-final` adds one Import action to the Cleaning workspace; a single content-detected CSV/XLSX picker; CSV encoding, delimiter and header retry controls that preserve the active dataset until successful validation; XLSX package preflight before replacing the active Excel session; routing into the existing CSV preview or Excel Worker/worksheet flow; consolidated Home/Cleaning/Recipes/Projects navigation; stale bare-route redirects; and project-context preservation for both formats. Focused tests cover format routing, unsupported files, cancellation, failed CSV validation, settings retry, project context, navigation, accessibility and existing Excel worksheet behavior. Exact-head CI pending. Owner walkthrough remains deferred to the Batch 7 exit.



### B8.1 — Implement advanced filtering, sorting and conditional transformations
[P] **IMPLEMENTED AND MERGED — AWAITING BATCH OWNER WALKTHROUGH**

PR #103 merged into main as `23a5e340be72a3f7f6259c7550988b78322399f4`. Exact-head ordinary CI run `50696314569` and XLSX candidate evaluation `50696314549` both passed on head `fb6671270ea160595fd063dca7f853b514317c9a`.

CSV and Excel retain independent operation schemas and engines. The implementation provides typed AND/OR filter groups, stable multi-key sorting, conditional transformations, deterministic null/invalid behavior, formula-aware Excel previews and immutable preview-before-apply behavior. Focused tests include a 20,000-row CSV case. Owner verification is deferred to the combined Batch 8 walkthrough; do not mark [x] before explicit owner acceptance.

### B8.2 — Implement calculated columns and expression evaluation
[P] **IMPLEMENTED AND MERGED — AWAITING BATCH OWNER WALKTHROUGH**

PR #104 merged into main as `872e5d4b6220336b260bf1cbc693fdd4a6607246`. Exact-head ordinary CI run `50699318210` and XLSX candidate evaluation `50699318237` both passed on head `98e11ba74d296577090f7ebf7c48fbd737915c76`.

CSV calculated columns use the canonical operation pipeline; Excel calculated columns remain in the independent worksheet projection engine. Both share only the bounded tokenizer/parser/type-checker/evaluator. The closed expression language uses explicit `COL("Header", occurrence)` references and has source/token/nesting limits; it does not use `eval`, `new Function`, property access or arbitrary code execution. Preview/apply, recipe preflight, null/date/type handling and Excel formula policies are covered. Source workbook bytes remain unchanged and production write-back is not integrated. Owner verification is deferred to the combined Batch 8 walkthrough.

### B8.3 — Implement dataset comparison
[P] **IMPLEMENTED AND MERGED — AWAITING BATCH OWNER WALKTHROUGH**

PR #106 merged into main as `d25cc3bdf997fa57d9dfcdfa209a7c1d235c99db`. Exact-head CI run `50702072509` passed on head `c4285adfbe08d6da29974c04c44f72c2085af32e`. The superseded stale-base PR #105 was closed.

The implementation adds a deterministic core comparison engine and dedicated Compare workspace with explicit single/composite key mapping, duplicate/missing-key ambiguity handling, schema/cell differences, bounded samples and source-row references. No source dataset is mutated. Owner verification is deferred to the combined Batch 8 walkthrough.

### B8.4 — Implement dataset append/union
[P] **IMPLEMENTED AND MERGED — AWAITING COMBINED BATCH OWNER WALKTHROUGH**

PR #108 merged to main as `fe89d79b57dff0f0272d1699c334dbe69b536219`. The append engine accepts validated CSV or Excel SharedDatasetView inputs, requires an explicit mapping or exclusion for every source column, rejects incompatible logical kinds, supports fill-empty or reject behavior for missing columns, caps input at 20 datasets and output width at 100,000 columns, keeps the 500,000-row ceiling, and rejects projected output above 10,000,000 cells before materialization. Column projection uses indexed mappings. It creates immutable output rows and per-row source lineage, including Excel workbook/worksheet identity where present.

The CSV workspace parses through the compute Worker with stale-request protection, surfaces parser warnings, suggests exact-header mappings, and uses searchable, 500-option-bounded source/output selectors so wide schemas do not create a source-columns × output-columns DOM. Preview rendering is capped at 10 rows and 50 columns. It downloads the appended CSV and companion lineage JSON. The output matrix is materialized once without a second row-clone pass. Excel SharedDatasetView inputs are supported by the core but are not yet exposed by this UI pass.

Final exact-head CI run `50704720426` passed on head `0ec414a84c6de0810db570a97002b7dc278ba5e4`, including typecheck, lint, unit tests, build, security/scope checks, Chromium E2E and independent 500,000-row XLSX verification. Earlier Codex findings on parser-warning visibility, wide mapping controls and redundant row copies were addressed before merge. Owner walkthrough remains part of combined Batch 8 acceptance.

### B8.5 — Implement relational joins
[P] **IMPLEMENTED AND MERGED — AWAITING COMBINED BATCH OWNER WALKTHROUGH**

PR #110 merged to main as `b5c8ebddc0a155e1537f79c96cad713cd1fcc1e7`. Final exact-head CI run `50706594689` passed on head `876817aa10ea97923292c9e924d97e2251df8094`, including typecheck, lint, unit tests, build, security/scope checks, Chromium E2E and XLSX compatibility checks. The earlier Codex review on code head `c85a476` completed with no findings; a follow-up review of the final test-only correction commit was requested and remained in progress at merge time.

The parser-neutral core implements inner, left, right and full outer joins with 1–16 composite key pairs, exact matching by default and explicit trim/case-insensitive normalization. Blank keys never match. Duplicate keys expand to all matching pairs and cardinality is analyzed before execution; limits are 500,000 rows, 100,000 columns and 10,000,000 cells. The Join workspace is registered at `/join`, linked from empty and populated Cleaning workspaces, worker-imports two CSV files with independent UTF-8/Windows-1252/ISO-8859-1 decoding, supports composite keys and searchable rename controls, surfaces parser warnings, and provides cardinality/schema preview plus joined CSV and lineage JSON downloads. Core lineage preserves Excel worksheet identity. Automated implementation and exact-head CI are complete; owner acceptance remains pending in the combined Batch 8 walkthrough.

### B8.6 — Build merge preview and conflict resolution UI
[P] **IMPLEMENTED AND MERGED — AWAITING COMBINED BATCH OWNER WALKTHROUGH**

B8.6 is merged through PR #112 at `d3ef26c8605683d869b2d5f298c1e58a672091b5`. Exact-head CI run `50756195029` passed on the final implementation head, including typecheck, lint, unit tests, build, browser end-to-end coverage and XLSX verification. Review findings were addressed and all review threads resolved.

The one-to-one merge engine uses explicit composite keys, B8.5 normalization, duplicate-key blocking, explicit value-conflict and unmatched-row policies, rename/suffix handling, immutable preview and explicit confirmation. The /merge workspace is Worker-backed and produces a new derived dataset with left/right row lineage and source workbook/worksheet metadata. Raw header identity and occurrence are preserved separately from display labels; fallback identities, source-column indexes and rename lookups are precomputed to keep schema construction linear. Duplicate sample truncation is reported whenever either group or row references exceed the sample limit.

Boundary and acceptance plan: `docs/verification/B8.6-MERGE-PREVIEW-BOUNDARY.md`. Automated implementation and exact-head CI are complete; owner acceptance remains pending in the combined Batch 8 walkthrough.

### B8.7 — Implement multi-file batch processing
[P] **IMPLEMENTED AND MERGED — REVIEW FOLLOW-UP COMPLETE; AWAITING COMBINED BATCH OWNER WALKTHROUGH**

PR #113 merged B8.7 into main as `b20dc7b3e00e1117bf3ff897f780ac03bb9c87fb`. Exact-head ordinary CI run `50758694310` passed on implementation head `ca5049503679a1fcd64e842ea3d7cb961f04f869`. The exact-head Codex P2 export-allocation finding was addressed in PR #124, merged as `51a8e87faa2af0e24f94943a49ea1b1be6a15931`; exact-head ordinary CI run `50810884640` and B6.6 writer workflow run `50810884660` both passed, and Codex review of `90893df5c4` found no major issues. The no-ceiling CSV path skips redundant UTF-8 byte counting; the configured `maxBytes` path retains incremental UTF-8 enforcement. The saved Recipe schema and replay compatibility engine are CSV-specific, so B8.7 runs saved CSV recipes across multiple CSV files; Excel worksheet operations remain a separate workflow and are not silently routed through CSV replay.

The new `preflightRecipeBatch` validates every selected file before any transformations start. `runRecipeBatch` re-imports and revalidates compatible files, then processes them sequentially through the compute Worker. Each file has independent status, warnings and errors. The UI supports progress, cooperative cancellation at file boundaries, resuming unfinished work, retrying only failed/import-failed files, and a ZIP of successful CSV outputs plus a per-file manifest. Limits: 20 files, 50 MiB per file, 250 MiB combined input and 250 MiB combined output.

Project persistence is optional and explicit. `addBatchProcessedDatasets` saves successful output snapshots and recipe provenance in one IndexedDB transaction. A transaction failure commits no subset; original project datasets and source files are not overwritten. Failed files are excluded from the save.

Added core orchestration tests, atomic repository transaction tests, React workspace tests, route/recipe-link tests and a Chromium ZIP workflow. Prior stacked-branch checks exposed and fixed TypeScript, lint, retry-state synchronization, delimiter preservation, output-size bounding and filename-limit issues. The UI test verifies saved dataset registration; atomic snapshot persistence is covered by the core repository tests because the jsdom fake-IndexedDB harness does not preserve Blob payloads when reading them back. PR #116 subsequently corrected the order-sensitive batch replay assertion and merged as `c70807ad1a1201d12dafbf7df07cca898ba54114`. PR #124 addressed the exact-head Codex P2 export-allocation finding and merged as `51a8e87faa2af0e24f94943a49ea1b1be6a15931`; its exact-head CI and B6.6 writer workflow passed, and Codex review found no major issues. B8.7 implementation and review follow-up are complete; only combined owner walkthrough remains.

Boundary and acceptance plan: `docs/verification/B8.7-MULTI-FILE-BATCH-BOUNDARY.md`.

**Batch 7 closure (2026-12-21):** Owner accepted Batch 7 after the actual Chromium walkthrough. B7.1–B7.7 and integrated scenarios A–D passed. Report and 55 evidence files are published at `docs/verification/BATCH-7-OWNER-WALKTHROUGH-REPORT.md` and `docs/verification/batch-7-owner-walkthrough/`; manifest verification: 54 entries, zero mismatches. Acceptance evidence commit: `f2714e6a08e7125c7d99724bcf783f8bdf385f2a`. The monolithic Vitest/jsdom navigation issue remains documented as an environment limitation; targeted Batch 7 tests passed 81/81. **Batch 7: CLOSED — OWNER ACCEPTED.**

**Batch 8 status (2026-12-21):** B8.1–B8.7 implementation and B8.7 review follow-ups (PRs #116 and #124) are merged. Exact-head automated verification is recorded for every task. The only Batch 8 exit item is the combined owner walkthrough documented in `docs/verification/BATCH-8-OWNER-WALKTHROUGH-CHECKLIST.md`; do not mark any B8 task owner-verified or close Batch 8 until the owner accepts that walkthrough. Continue B6.6 non-device compatibility engineering in parallel. The B6.6 writer remains isolated and production write-back disabled until all compatibility, independent verification, desktop/device evidence and owner-approval gates pass.

**Batch exit criteria:** Users can compare, append, join and batch-process datasets with transparent previews and provenance.

---

## Batch 9 — Analytics engine

**Purpose:** Turn prepared datasets into reliable findings, from beginner-friendly summaries to advanced analysis.

**Dependencies:** B1.6 technology decision approved; B7 shared data contract/quality capabilities verified. Some analytics may be delivered incrementally.

### B9.1 — Implement analytics execution boundary
[ ] **NOT STARTED**

Create a deterministic analytics interface consumed by CSV and Excel adapters. Define worker execution, cancellation, progress, typed inputs/results, error handling and resource limits. Keep engine selection behind an adapter so the product is not coupled to one library.

**Required verification:** Contract tests, cancellation/error tests, deterministic result tests and architecture checks.

### B9.2 — Implement descriptive analytics
[ ] **NOT STARTED**

Implement counts, missingness, min/max, mean, median, mode where meaningful, quantiles, variance/standard deviation and frequency distributions with explicit handling of types, nulls and sampling. Label unsupported or approximate statistics.

**Required verification:** Results checked against trusted reference calculations and fixtures covering empty, singleton, skewed, mixed and large datasets.

### B9.3 — Implement distribution and relationship analysis
[ ] **NOT STARTED**

Implement suitable distributions, cross-tabulations and correlation measures for compatible variable types. Explain sample size, missing-value handling and assumptions. Correlation must not be described as causation.

**Required verification:** Reference-value tests, constant columns, small samples, missingness policies, mixed types and misleading-correlation safeguards.

### B9.4 — Implement diagnostic and statistical methods
[ ] **NOT STARTED**

Add selected statistical tests and diagnostic tools only with documented assumptions, input requirements and interpretation. Provide confidence intervals/p-values where appropriate and avoid unsupported conclusions.

**Required verification:** Compare outputs with established reference datasets/software, test assumption failures and edge cases, and document method/version details.

### B9.5 — Implement regression and classification
[ ] **NOT STARTED**

Implement approved regression/classification methods with clear target/feature selection, preprocessing, train/test separation, validation metrics and model limitations. Prevent target leakage and do not train on identifiers by default without user confirmation.

**Required verification:** Known synthetic datasets, leakage tests, reproducible splits, metric calculations, insufficient-data handling and model diagnostics.

### B9.6 — Implement clustering and segmentation
[ ] **NOT STARTED**

Implement suitable clustering methods with feature selection, scaling choices and explanations of sensitivity to parameters. Show cluster sizes and meaningful summaries. Do not imply clusters are objectively true categories.

**Required verification:** Synthetic cluster fixtures, scaling/parameter tests, degenerate inputs, reproducibility and quality/limitations reporting.

### B9.7 — Implement time-series analysis and forecasting
[ ] **NOT STARTED**

Support explicit date/time and target selection, frequency validation, missing-period handling, train/test evaluation and forecast uncertainty where supported. Avoid forecasting when data length/quality is insufficient.

**Required verification:** Known synthetic time series, seasonality/trend fixtures, missing periods, leakage tests, backtesting and uncertainty behavior.

### B9.8 — Implement anomaly detection
[ ] **NOT STARTED**

Provide documented anomaly methods with thresholds, feature handling and explanation of why records were flagged. Distinguish statistical outliers from confirmed errors or fraud.

**Required verification:** Known anomaly fixtures, false-positive controls, small-sample behavior and explanation/reference integrity tests.

### B9.9 — Build analysis workspace and saved analysis artifacts
[ ] **NOT STARTED**

Allow users to select datasets, configure methods, inspect results and save analyses into projects with dataset-version references, parameters, method/version metadata and explanations. Reopening an analysis must reveal if its source version has changed.

**Required verification:** Analysis persistence, reproducibility, stale-source warnings, UI accessibility and CSV/Excel parity tests.

**Batch exit criteria:** Users can perform validated descriptive, diagnostic, statistical and predictive analysis without mandatory AI.

---

## Batch 10 — Dashboard Studio, visualization and reports

**Purpose:** Help users communicate data and analytical findings.

**Dependencies:** Batch 9 initial analytics contract verified; B2 project system verified.

### B10.1 — Define dashboard document and data-binding model
[ ] **NOT STARTED**

Define a versioned dashboard schema for layout, components, chart configuration, dataset/version references, filters and saved state. Keep it independent of a particular charting library. Validate stale/missing data references.

**Required verification:** Schema round-trip tests, migration tests, invalid reference tests and safe handling of removed datasets.

### B10.2 — Implement chart engine and core chart types
[ ] **NOT STARTED**

Implement appropriate bar, line, area, pie/donut, scatter and other justified charts using the approved library. Enforce type-aware field selection and honest aggregation. Include accessible labels/legends and readable empty/error states.

**Required verification:** Chart data correctness tests, type mismatch tests, accessibility checks, responsive rendering and large-point performance tests.

### B10.3 — Implement KPI and summary components
[ ] **NOT STARTED**

Create KPI cards for counts, sums, averages, rates and comparisons with explicit aggregation definitions, filters and formatting. Do not present a number without its data scope and calculation basis.

**Required verification:** Calculation tests against reference datasets, null/zero handling, formatting and filter consistency.

### B10.4 — Build dashboard editor and layout management
[ ] **NOT STARTED**

Allow adding, removing, configuring, arranging and resizing dashboard components. Provide undo or safe recovery for layout edits. Preserve responsive behavior and keyboard accessibility.

**Required verification:** UI interaction tests, persistence/reopen tests, keyboard navigation and layout migration tests.

### B10.5 — Implement dashboard filters and interactions
[ ] **NOT STARTED**

Support appropriate date/category/numeric filters and defined interactions between components. Make filter scope visible and prevent misleading cross-filter behavior. Include reset and share-of-filter-state behavior within the saved dashboard model.

**Required verification:** Filter truth-table tests, cross-filter tests, empty-result behavior and Playwright coverage.

### B10.6 — Implement suggested dashboards and chart recommendations
[ ] **NOT STARTED**

Recommend chart/KPI options from detected column types and dataset profile. Explain why a suggestion is relevant and allow users to accept, edit or dismiss it. Suggestions must not create dashboards or change data without approval.

**Required verification:** Recommendation fixtures, inappropriate-chart negative cases, deterministic suggestions and approval/cancel tests.

### B10.7 — Implement dashboard templates
[ ] **NOT STARTED**

Create reusable templates for common general-purpose scenarios (for example sales, survey, student results and inventory) using fictional/demo data only. Templates must bind to the user's data through explicit field mapping and show missing mappings.

**Required verification:** Template schema tests, field mapping tests, missing-column cases and no fabricated user-data tests.

### B10.8 — Implement dashboard persistence and export
[ ] **NOT STARTED**

Save dashboards in projects and export to approved formats such as PDF/image where feasible. Include export validation and clear limits for browser rendering, page breaks and large dashboards.

**Required verification:** Save/reopen tests, export output checks, visual regression where appropriate and failure/cancel tests.

### B10.9 — Implement analytical report builder
[ ] **NOT STARTED**

Allow users to assemble a report containing purpose, dataset description, cleaning summary, methods, charts, findings, limitations and conclusions. Keep factual claims linked to the analysis that produced them. Avoid automatically inventing causal explanations.

**Required verification:** Report content provenance tests, export tests, stale-source warnings and accessibility/readability review.

**Batch exit criteria:** Users can create, save and export meaningful dashboards and analytical reports.

---

## Batch 11 — Unified workflows, templates, history and reproducibility

**Purpose:** Make repeated work easier and preserve the user's process.

**Dependencies:** CSV recipes, Excel operations, versioning and core analytics contracts verified.

### B11.1 — Define unified workflow schema and migration
[ ] **NOT STARTED**

Define a versioned workflow representation for import settings, compatible cleaning/transformation operations and supported analysis steps. Preserve existing CSV recipe compatibility through explicit migration/adapters. Excel-specific steps must remain engine-owned and must not be misrepresented as CSV steps.

**Required verification:** Schema validation, legacy recipe migration fixtures, round-trip serialization and unsupported-step compatibility tests.

### B11.2 — Implement workflow editor
[ ] **NOT STARTED**

Build a guided ordered-step editor that explains each operation, validates required inputs and displays dependencies. Allow adding, removing, reordering and configuring steps only where the operation semantics support it.

**Required verification:** UI tests for step editing, invalid configurations, ordering, accessibility and persistence.

### B11.3 — Implement workflow preview and execution planner
[ ] **NOT STARTED**

Before execution, validate dataset compatibility, required columns, type assumptions, sheet scope and expected effects. Show blocked, warning and informational conditions. Never execute a blocked workflow.

**Required verification:** Compatibility fixtures, blocked execution tests, warning behavior and preview-vs-execution consistency.

### B11.4 — Implement workflow execution, progress and recovery
[ ] **NOT STARTED**

Execute workflows through the appropriate engine/worker. Provide progress, cancellation and per-step results. Persist only confirmed successful outputs; recover safely from failures without corrupting the source or partially replacing a previous result.

**Required verification:** Worker lifecycle, cancellation, injected failure at each step, retry and deterministic replay tests.

### B11.5 — Implement reusable cleaning and analysis templates
[ ] **NOT STARTED**

Allow users to save reusable operation/analysis configurations separately from project-specific data. Define whether templates are private/local, project-scoped or exportable. Never include source file bytes or personal cell data in a template by default.

**Required verification:** Template round-trip, compatibility, privacy and invalid-template tests.

### B11.6 — Implement complete operation history and undo/redo
[ ] **NOT STARTED**

Provide a chronological history for project/dataset operations with actor/source (where applicable), parameters, timestamps, affected version and outcome. Undo/redo must be based on version restoration or proven inverse operations, not unsafe guesses.

**Required verification:** History ordering, version reference integrity, undo/redo branch behavior and recovery tests.

### B11.7 — Implement reproducibility and stale-result detection
[ ] **NOT STARTED**

Track source dataset versions and method/workflow versions for analyses, dashboards and reports. Warn when the source changes and offer explicit refresh/re-run actions. Do not silently update previously saved results.

**Required verification:** Source-change fixtures, stale state detection, explicit refresh and reproducibility tests.

**Batch exit criteria:** Users can save, repeat, inspect and reproduce supported cleaning and analysis workflows.

---

## Batch 12 — Guided experience and contextual learning

**Purpose:** Make powerful features approachable without restricting advanced users.

**Dependencies:** Core project, cleaning, quality and analytics flows exist. Basic guidance may be introduced earlier as part of each screen.

### B12.1 — Implement experience modes
[ ] **NOT STARTED**

Define Guided, Standard and Advanced modes as presentation/help preferences, not separate feature sets or data models. Users can switch modes at any time without losing state or access to their work.

**Required verification:** Mode persistence, feature parity and mode-switch tests on representative workflows.

### B12.2 — Implement contextual guidance framework
[ ] **NOT STARTED**

Create a reusable guidance system that knows the current project/screen/task and presents relevant next steps, definitions and warnings. Guidance must be dismissible, non-blocking and grounded in actual available functionality.

**Required verification:** Context mapping tests, no-dead-end checks, accessibility and tests proving guidance does not alter data.

### B12.3 — Implement guided import and project onboarding
[ ] **NOT STARTED**

Help new users create a project, import CSV/XLSX and understand detected format, sheets, warnings and next steps. Offer a fictional sample project as an optional learning path, never mix it with real user data.

**Required verification:** First-run Playwright journey, skip/resume behavior, sample-data isolation and keyboard/accessibility tests.

### B12.4 — Implement guided data-quality and cleaning flow
[ ] **NOT STARTED**

Explain findings in plain language, show why an action is suggested, preview the effect and request confirmation. Allow users to inspect the underlying technical details in Standard/Advanced modes.

**Required verification:** End-to-end recommendation-to-approval tests, cancellation/no-mutation tests and explanation accuracy review.

### B12.5 — Implement guided analytics and dashboard creation
[ ] **NOT STARTED**

Help users formulate a question, choose a suitable analysis, select variables and understand results. Suggest charts and dashboard structures based on actual data. State when data is insufficient and explain limitations.

**Required verification:** Guided scenarios with known datasets, inappropriate-method safeguards, stale-source tests and usability review.

### B12.6 — Implement in-product help and learning resources
[ ] **NOT STARTED**

Create concise definitions, operation explanations, examples and troubleshooting guidance. Keep help aligned with actual behavior and version it with the product. Do not expose undocumented or unavailable features as if shipped.

**Required verification:** Link checks, terminology consistency review and automated checks for references to removed/renamed routes or features.

**Batch exit criteria:** Beginners receive useful guidance while experienced users retain direct control.

---

## Batch 13 — Optional cloud backup and synchronization

**Purpose:** Add cross-device continuity without making cloud a requirement.

**Dependencies:** Local persistence, versioning, backup/restore and conflict behavior are proven. Requires explicit owner approval of provider, privacy, operating cost and service terms.

### B13.1 — Define cloud architecture and threat/privacy model
[ ] **NOT STARTED**

Research provider and hosting options, authentication, encryption, storage/egress costs, data residency, backup retention, account recovery and privacy. Define what metadata/files sync and what remains local. No provider is selected by assumption.

**Required verification:** Written cost model and threat/privacy review; owner approval before implementation.

### B13.2 — Implement opt-in account and cloud project metadata
[ ] **NOT STARTED**

Only after approval, implement account connection and optional project metadata sync. Core offline project creation and use must continue without sign-in. Do not upload source data merely because an account is connected.

**Required verification:** Offline-first, sign-in/out, authorization, privacy and account failure tests.

### B13.3 — Implement opt-in encrypted file backup
[ ] **NOT STARTED**

Implement user-controlled backup/restore with explicit file selection, progress, integrity checks and deletion controls. Define encryption and key management honestly; do not claim end-to-end encryption unless verified.

**Required verification:** Upload/download integrity, interrupted transfer, unauthorized access, deletion and recovery tests.

### B13.4 — Implement multi-device synchronization and conflict resolution
[ ] **NOT STARTED**

Use version-aware synchronization with explicit conflict detection. Never silently overwrite a newer project or dataset version. Present conflict choices and preserve recoverable copies.

**Required verification:** Concurrent edit simulations, offline/online transitions, conflict resolution, retry and data-loss tests.

**Batch exit criteria:** Cloud remains optional, local-first workflows remain intact, and sync has demonstrated safe conflict handling.

---

## Batch 14 — Future external data connectors (deferred until Excel is working)

**Purpose:** Add data sources beyond uploaded files only after Excel is working and its engine/export integrity has passed owner verification.

**Dependencies:** Batch 6 complete and owner verified. This batch must not begin earlier, even if connector interfaces were designed in Batch 1.

### B14.1 — Reassess connector priorities and architecture
[ ] **NOT STARTED**

Review actual user needs and select the first connector only after the Excel milestone. Consider databases, APIs and online spreadsheets as separate connector categories. Define authentication, permissions, pagination, incremental refresh, schema drift and privacy for the selected source.

**Required verification:** Owner-approved scope and security review. Do not implement several connectors in one task.

### B14.2 — Implement the first approved read-only connector
[ ] **NOT STARTED**

Implement one connector through the approved source adapter interface. Prefer read-only access initially. Support explicit user authorization, schema preview, bounded imports and clear revocation/error handling. Do not transmit data to unrelated services.

**Required verification:** Connector contract tests, mocked API/database tests, pagination, rate-limit, authentication expiry and data privacy tests.

### B14.3 — Add additional connectors individually
[ ] **NOT STARTED**

Each additional connector requires its own approved task, security review, provider/license/terms check, tests and documentation. Do not treat a connector interface as proof that every source is supported.

**Required verification:** Provider-specific integration tests and regression tests proving existing local file workflows remain unaffected.

**Batch exit criteria:** Only explicitly approved connectors are shipped; uploaded CSV/XLSX remains fully supported.

---

## Batch 15 — Optional AI assistance

**Purpose:** Make advanced features easier to understand without introducing mandatory AI dependency or uncontrolled costs.

**Dependencies:** Core deterministic cleaning, analytics and dashboard functionality works. Owner approval of provider, privacy and cost model required.

### B15.1 — Define AI adapter, privacy and cost boundaries
[ ] **NOT STARTED**

Design provider-independent adapters, user consent, usage limits, opt-in data sharing, redaction and fallback behavior. Determine exactly what context may be sent. Never send full source files or sensitive rows by default.

**Required verification:** Threat/privacy review, cost estimate, provider terms/license review and tests for disabled/unavailable AI.

### B15.2 — Implement natural-language dataset questions
[ ] **NOT STARTED**

Allow questions to be translated into validated deterministic operations/queries. The model must not fabricate calculations; the application executes calculations locally and returns the actual results for explanation. Show the query/operation before executing material changes.

**Required verification:** Known-answer datasets, invalid query tests, prompt injection/data exfiltration safeguards and deterministic calculation comparisons.

### B15.3 — Implement optional cleaning and analysis explanations
[ ] **NOT STARTED**

Use AI to explain existing findings and available methods, not to replace the underlying quality/statistical engine. Clearly separate computed facts from generated explanations and provide a non-AI fallback.

**Required verification:** Explanation grounding tests, unsupported-claim controls, offline/AI-disabled behavior and privacy checks.

### B15.4 — Implement dashboard/report assistance
[ ] **NOT STARTED**

Allow AI to suggest a dashboard/report structure based on approved metadata and computed results. User reviews and approves every generated component and factual statement. Do not invent metrics or findings.

**Required verification:** Generated configuration schema validation, source/result traceability, no-fabricated-metric tests and explicit approval tests.

**Batch exit criteria:** AI is optional, replaceable, privacy-conscious and never required for deterministic product functionality.

---

## Batch 16 — Product hardening, performance, accessibility and release readiness

**Purpose:** Validate the complete product against real-world usage.

**Dependencies:** Relevant feature batches completed and owner verified.

### B16.1 — Large-file and memory performance
[ ] **NOT STARTED**

Benchmark realistic CSV and XLSX sizes and workbook complexity. Measure parse, transform, profile, analytics, render and export memory/time. Implement streaming, chunking, worker execution, cancellation and progress where needed. Define supported limits honestly.

**Required verification:** Reproducible benchmarks on documented hardware/browser profiles, memory pressure tests and cancellation/recovery tests.

### B16.2 — Browser compatibility and offline reliability
[ ] **NOT STARTED**

Test supported browsers and storage/worker APIs. Verify offline import, cleaning, analytics and export where promised. Handle unsupported browser capabilities with clear guidance.

**Required verification:** Browser matrix, offline tests, service/storage failure tests and real-browser smoke tests.

### B16.3 — Security and privacy review
[ ] **NOT STARTED**

Review file parsing, archive expansion risks, formula injection/export, expression evaluation, local storage, imported content rendering, optional network paths, connector secrets and AI data sharing. Review CSP/headers within the deployment platform's capabilities and document platform limits.

**Required verification:** Security-focused tests, dependency audit, static scope/dist guards and documented remediation of findings.

### B16.4 — Accessibility and usability review
[ ] **NOT STARTED**

Review keyboard access, focus management, screen-reader names, table navigation, chart alternatives, contrast, zoom/responsive layouts and understandable error messages. Guided flows must not trap users.

**Required verification:** Automated accessibility suite plus manual keyboard/screen-reader review of critical journeys.

### B16.5 — Documentation, fixtures and support guidance
[ ] **NOT STARTED**

Update README, behavior docs, architecture decisions, setup, supported formats, known limitations, privacy, backup, workflows and troubleshooting. Ensure screenshots and sample data represent actual shipped behavior.

**Required verification:** Link/path checks, clean setup test, fixture manifest checks and documentation-to-code consistency review.

### B16.6 — Full regression and release candidate validation
[ ] **NOT STARTED**

Run the complete test/verification matrix, CSV and Excel round-trip corpus, project recovery, analytics reference tests, dashboard export and all critical end-to-end journeys. Resolve all release-blocking defects or obtain explicit owner acceptance of documented limitations.

**Required verification:** Final evidence report with exact commit, environment, commands, results, known limitations and deployment verification. Do not deploy without explicit owner instruction.

**Batch exit criteria:** Product is stable, documented, accessible, privacy-reviewed and ready for an owner-approved release.

---

## 6. Suggested batch order and gates

The normal order is:

`S0 (pre-expansion stabilization) → 0 → 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8 → 9 → 10 → 11 → 12 → 13 → 14 → 15 → 16`

Important gates:

- Pre-expansion stabilization must establish the R6c/R6d position and record release-readiness decisions before feature expansion.
- Batch 0 must be reviewed before architecture work and must verify, not blindly repeat, the 2026-12-09 takeover report.
- Do not assume v1.0 release tagging is a prerequisite for feature development; classify and obtain owner decisions on release gates first.
- The owner approved the Batch 0/1 progression gate for Batch 2 on 2026-12-10 with explicit deferrals in `docs/BATCH-0-1-OWNER-GATE-APPROVAL.md`; B1.4 remains conditional before Excel work and B1.6 chart accessibility remains gated before dashboard finalization.
- Batch 2 and 3 establish project persistence and recovery before integrating existing CSV or adding Excel.
- Batch 4 preserves and project-enables CSV.
- Batches 5 and 6 deliver the Excel milestone. **External connectors (Batch 14) cannot begin until Batch 6 is owner verified.**
- Batch 7 provides shared quality capabilities across both engines.
- Batch 9 analytics and Batch 10 dashboards depend on the shared data contract and project persistence.
- Batch 13 cloud and Batch 15 AI are optional, approval-gated extensions.
- Batch 16 validates the integrated product; do not interpret it as permission to deploy.

Some tasks can be reordered only if dependencies remain satisfied and the owner approves the change. Record any deviation in the decision log.

---

## 7. Required OpenCode batch report

At the end of every batch, OpenCode must produce a report with:

1. Batch ID, branch and starting commit.
2. Tasks attempted and their individual status.
3. What was already present before implementation.
4. Exact files created, modified and deleted, with reasons.
5. Architecture decisions made and any deviations from the plan.
6. Commands executed after each task and their results.
7. Full batch verification results, including exact test counts and skipped tests.
8. Manual verification steps for the owner, written as a short numbered checklist.
9. Known defects, limitations, risks and blocked work.
10. Commit SHA(s) and whether a PR was created; never merge without approval.
11. Roadmap status updates and evidence references.
12. A clear statement: **Awaiting owner verification** or **Owner verified**. OpenCode must not claim the latter without the owner's explicit confirmation.

If a task is only partly implemented, keep it in progress. If a task's tests cannot be run, do not mark it implemented-awaiting-verification; report the blocker.

---

## 8. Product-owner verification protocol

The product owner verifies tasks through actual application behavior, not only code review or test output.

After owner verification, the owner may instruct OpenCode to:
- change that task from `[P]` to `[x]`;
- add the verification date and the owner's confirmation reference;
- update the batch completion summary;
- leave all other tasks unchanged.

If verification fails, record the exact issue, return the task to `[~]`, and create a focused correction task or amend the existing task with the owner's approval.

A batch is owner-complete only when every required task is `[x]` and its exit criteria are satisfied.

---

## 9. First instruction to OpenCode

When starting work from this roadmap:

1. Read this entire document and the repository's current `CONVENTIONS.md`, `docs/BEHAVIOR.md`, product brief/addendum and package scripts.
2. Batch 0 and Batch 1 recovery/research have been completed to the owner-approved progression gate; do not repeat them unless a specific outstanding condition is reopened.
3. The owner authorized Batch 2 on 2026-12-10. Start with B2.1 and follow B2.1–B2.6 in dependency order, using the current source and PR #8 as the implementation baseline.
4. Inspect the current working tree and branch; do not overwrite uncommitted user work.
5. Preserve the existing CSV workflow and local-first behavior. Keep source bytes separate from project metadata and dataset references.
6. Update task statuses/evidence accurately. Use `[P]` for implemented work awaiting owner verification; use `[~]` where acceptance criteria remain incomplete.
7. Batch 4 was authorized to proceed on the integrated `main` baseline and has since been completed and owner-verified (2026-12-12); B4.1–B4.5 are `[x]`. The final record is in this roadmap, and the permanent manual evidence is in `docs/verification/batch-4-owner-acceptance/BATCH-4-OWNER-ACCEPTANCE-REPORT.md`. Batch 5 requires the separate B1.4 gate and explicit owner authorization; do not begin Excel parser adoption, deployment or release without the separate gates and explicit approval.

**The roadmap is a controlled plan, not blanket permission to implement every listed feature. The owner's authorization to update this plan is not authorization to merge, release, deploy, change GitHub settings or implement owner-controlled behavior changes. Owner verification and explicit batch authorization govern progression.**

**Latest integrated B6.6 status — 21 December 2026 (after PR #143):** PRs #140–#143 are merged. PR #141 adds guarded insertion of a missing worksheet row only when the declared dimension contains the target and worksheet rows are uniquely ordered; it refuses styled columns, merged ranges and out-of-dimension targets. PR #142 handles a self-closing empty `sheetData` only under strict dimension/style/merge guards. PR #143 handles eligible self-closing rows with only `r` and optional `spans` attributes, preserving the original row attributes and refusing duplicate/ambiguous targets. Their exact-head dedicated writer and ordinary CI runs passed; post-merge main CI run [50867898616](https://github.com/john-nelsongreat/tabelform/actions/runs/50867898616) passed.

The integrated PR #143 writer workflow [50867217152](https://github.com/john-nelsongreat/tabelform/actions/runs/50867217152) passed all four jobs. The A1 public-corpus probe now preserves 23 of 36 ordinary candidates; 7 are refused (3 formula targets and 4 deliberate worksheet/type/style/dimension safety boundaries), 6 are inspection refusals, and 2 hostile inputs remain quarantined. All 23 accepted A1 outputs independently reopened with OpenPyXL 3.1.5 with zero failures. The accepted subset is not a claim of universal XLSX compatibility. This 23/36 snapshot was superseded by PR #148's pivot-package refusal and 20/36 result; see the latest integrated status section below.

**Current non-device work:** complete PR #146 verification; reconcile the final capability/refusal matrix; review the adapter's release-gate and application boundary; complete the local Microsoft Excel desktop revalidation against the post-PR-143 writer and record exact environment/results. Physical Android Worker memory/cancellation/recovery remains the only task reserved for the later device window. The hard release gate `EXISTING_WORKBOOK_WRITEBACK_RELEASE_APPROVED` remains `false`; no UI/export/persistence path is enabled. A passing corpus subset or CI does not authorize activation.


## B6.6 integrated status update — 21 December 2026 (after pivot-table guard)

Batch task ownership and Batch 8 owner-completion status are unchanged by this B6.6 engineering update. B6.6 remains an active acceptance workstream; do not mark it complete or enable production write-back from CI evidence alone.

- PR #145 merged as `4cae1f03914e8cdee0948d2494a145311a482308`, correcting zero-padded worksheet row-reference verification.
- PR #148 adds a fail-closed edit refusal for workbooks containing pivot-table or pivot-cache OPC parts. Inspection remains available; pivot-table/cache editing is unsupported until cache semantics can be updated and independently verified.
- Dedicated B6.6 run [50871709662](https://github.com/john-nelsongreat/tabelform/actions/runs/50871709662) passed all four jobs. The refreshed public corpus contains 36 candidates plus 2 quarantined samples. A1: 20 preserved, 10 edit-refused, 6 inspect-refused; A2: 14/16/6; B2: 14/16/6; C3: 5/25/6; B1: 12/18/6. Inspection refusals are included in the 36 candidates.
- All 20 accepted A1 outputs passed independent OpenPyXL 3.1.5 reopen and LibreOffice 24.2.7.2 reopen (20/20 each, zero failures/skips). The pivot workbooks that caused the earlier LibreOffice findings are now refused by policy.
- Rust quality/tests, Chromium Worker/WASM cancellation/recovery/memory, app typecheck/lint/tests/build, default-disabled adapter boundary and production-dist isolation passed in the dedicated workflow. PR #148 exact-head ordinary CI passed as run #50871709687; post-merge main CI passed as #50872951482.
- `EXISTING_WORKBOOK_WRITEBACK_RELEASE_APPROVED` remains `false`; no existing-workbook write-back UI, export or project-persistence path is enabled.
- Remaining non-device work: complete post-expansion Microsoft Excel desktop verification on the owner-controlled Windows/Excel environment, run final exact-main production-boundary checks, and obtain owner acceptance of the supported subset. The prior six-fixture Excel walkthrough is historical and is not a substitute for post-PR-143 revalidation.
- Android physical-device Worker memory/cancellation/recovery remains reserved for the later device window. Do not claim Android acceptance from desktop CI or LibreOffice.

## Latest integrated status after PR #148 — 21 December 2026

PR #148 is merged as `20676b9c1fbdd5e6fcea52187cfe97de8d2b7939`. It integrated the independent LibreOffice public-corpus oracle and adopted a conservative pivot boundary: any workbook containing pivot-table, pivot-cache-definition or pivot-cache-records OPC parts is inspectable but not editable. This avoids stale pivot caches and edits to generated pivot output until the writer can update and independently verify those semantics. This is intentionally broader than a cell-by-cell pivot dependency resolver.

PR #145 is also merged as `4cae1f03914e8cdee0948d2494a145311a482308`; it verifies zero-padded worksheet row references numerically while preserving original row-attribute bytes.

**Refreshed A1 public-corpus result:** the pinned 38-entry corpus has 36 ordinary candidates and 2 quarantined hostile samples. The A1 result is 20 edit-preserved, 10 edit-refused, 6 inspect-refused and 2 quarantined/not opened. The 10 edit refusals comprise 3 formula-target refusals and 7 unsupported-worksheet boundaries, including 3 pivot-table/cache workbooks, explicit column formatting, out-of-dimension insertion and unsupported cell representation. The 6 inspection refusals comprise 4 OPC-validation, 1 resource-limit and 1 XML-syntax refusal. The 2 hostile samples were not opened.

All 20 accepted A1 outputs independently reopened with OpenPyXL 3.1.5 (20/20, zero failures) and LibreOffice 24.2.7.2 (20/20, zero skips/failures). Dedicated B6.6 workflow [50871709662](https://github.com/john-nelsongreat/tabelform/actions/runs/50871709662) passed all four jobs; exact-head ordinary CI [50871709687](https://github.com/john-nelsongreat/tabelform/actions/runs/50871709687) passed; post-merge main CI [50872951482](https://github.com/john-nelsongreat/tabelform/actions/runs/50872951482) passed.

**Remaining B6.6 work:** complete post-expansion Microsoft Excel desktop open/inspect/save/close/reopen verification on the owner-controlled Windows/Excel environment; perform final exact-main release-boundary verification; then obtain owner acceptance of the documented supported subset. The earlier six-fixture Excel walkthrough is historical, not post-PR-143 evidence. The hard gate `EXISTING_WORKBOOK_WRITEBACK_RELEASE_APPROVED` remains `false`; no UI/export/persistence path is enabled. Android physical-device Worker memory/cancellation/recovery remains reserved for the later device window.

## Owner-side Microsoft Excel desktop pack prepared — PR #151 merged

PR #151 is merged as `e05b1ac0ceec1fe0d6f14946e0337f53dbc5f9a6`. Its exact-head dedicated B6.6 workflow [50874807575](https://github.com/john-nelsongreat/tabelform/actions/runs/50874807575) passed all four jobs and ordinary CI [50874807570](https://github.com/john-nelsongreat/tabelform/actions/runs/50874807570) passed. The dedicated workflow published artifact `b6-6-excel-desktop-revalidation-pack`, containing the then-current 20 accepted A1 public-corpus source/output pairs (superseded by PR #155's final 21-output pack), SHA-256/provenance manifest, README and `verify-excel-desktop.ps1`.

The owner-side script is intended for the Windows machine with desktop Microsoft Excel. In interactive mode it records Excel version/build/OS, opens each source and edited output in normal-load mode, checks sheet names/order/visibility and the edited cell, saves a separate Excel round-trip copy, reopens it, confirms the target remains intact, verifies source/output hashes are unchanged and asks the owner to confirm there was no repair/recovery warning or unexpected visual change. The historical PR #151 pack excluded pivot-table/cache workbooks. PR #155's target-aware pack includes a pivot-containing workbook when its edited target is proven unrelated. This artifact is prepared, not an Excel pass: the owner-controlled desktop run and report review are still outstanding.

**Current remaining work:** run the pack on the owner Windows/Excel environment and record the generated `excel-desktop-report.json`; complete final exact-main release-boundary verification and explicit B6.6 supported-subset acceptance. Batch 8 B8.1–B8.7 implementation/review is merged; its combined owner walkthrough is still pending and no B8 task is marked owner-verified. Android physical-device Worker memory/cancellation/recovery remains reserved for the later device window. `EXISTING_WORKBOOK_WRITEBACK_RELEASE_APPROVED` remains hard `false`; no production UI/export/persistence path is enabled.


## B6.6 final target-aware status — PR #155 merged

PR #155 merged at `4b6b59fa5451ef72efd1fac38cd761e571cbc1d9`. Dedicated workflow [50878437518](https://github.com/john-nelsongreat/tabelform/actions/runs/50878437518) passed all five jobs; ordinary CI [50878437489](https://github.com/john-nelsongreat/tabelform/actions/runs/50878437489) passed. The current matrix is A1 21/9/6, A2 14/16/6, B2 14/16/6, C3 5/25/6 and B1 13/17/6 (preserved/edit-refused/inspect-refused), with 2 quarantined hostile samples. All 21 accepted A1 outputs passed OpenPyXL and LibreOffice reopen (21/21 each, zero failures/skips).

The final 21-workbook Excel desktop pack is artifact `17472391025` from run [50878437518](https://github.com/john-nelsongreat/tabelform/actions/runs/50878437518). It is prepared but not yet run in Microsoft Excel desktop. The mainline push CI [50879300587](https://github.com/john-nelsongreat/tabelform/actions/runs/50879300587) is in progress at this update. The release gate remains false; after local Excel acceptance, Android physical-device Worker acceptance remains for the later device window after Batch 8 owner walkthrough.

The open prototype research PRs #51–#71 are dispositioned in [B6.6-RESEARCH-PROTOTYPE-DISPOSITION.md](B6.6-RESEARCH-PROTOTYPE-DISPOSITION.md): archived research only, no package dependency adopted.
