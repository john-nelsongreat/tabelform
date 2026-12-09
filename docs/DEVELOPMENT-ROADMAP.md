# Tabelform — Product and Development Roadmap

**Status:** Approved planning baseline; implementation has not been authorized merely by publishing this document.  
**Product:** Tabelform  
**Repository:** https://github.com/john-nelsongreat/tabelform  
**Audience:** General users, from beginners to experienced data practitioners.  
**Last product decision update:** 2026-12-09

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

The repository's current README describes a browser-only CSV application with import, cleaning, export, recipe and replay functionality. It documents milestones P0–P17. It also states that the application currently has no persistent projects, no XLSX support, no backend/cloud synchronization, no analytics or dashboards, and that the imported file and working dataset are page-memory state.

The README's test census and historical CI notes are useful evidence, but they are not a substitute for checking the current branch and running the current commands. In particular, a test collection count is not proof that all tests pass. OpenCode must independently establish a fresh baseline in Batch 0.

The old README roadmap mentions F1, A1/F2, F3, F4 and E0. This approved roadmap supersedes the *future direction* of that old list, but does not mean those items were implemented or should be deleted without review. Batch 0 must map each relevant old item into this roadmap, identify still-useful work and report any conflicts. Do not implement the old F1 export changes unless their behavior is reconciled with the approved product requirements and existing behavior documentation.

**Known repository rules from `CONVENTIONS.md` must be read and followed.** The current documented rules include: do not commit directly to `main`; use one branch per development prompt/batch; verify before committing; do not weaken tests merely to make them pass; preserve functionality; avoid unnecessary rewrites; and provide detailed reports. If the current file differs, the actual current file takes precedence and the discrepancy must be reported.

---


## 2A. Pre-expansion stabilization — takeover report and legacy release queue

**Purpose:** Protect the already-working CSV product and reconcile its outstanding engineering queue before expansion work begins.

**Evidence received:** The product owner supplied an OpenCode read-only takeover report dated 2026-12-09 for the local Tabelform repository. It reports a clean worktree at main commit 2b9e4a8 (tag baseline-26), successful CI run 47694148318, successful Pages deployment run 47694457924, 848 Vitest tests and 137 Playwright tests passing on that verified main CI run, and a live-site HTTP 200. It also reports an unmerged branch r6c-status-selectors at 6166267, seven conditional live-region concerns, release-readiness gaps, and stale audit/documentation records.

**Evidence status:** This is a user-provided agent report, not a fresh GitHub verification performed by this roadmap. Treat its details as a strong starting hypothesis, not unquestionable current state. Recheck remote refs, branch ancestry, CI run details, current source and current deployment before acting. The report's statement that current main is 2b9e4a8 is historical as of its audit date and must not be assumed to remain true.

**Important authorization boundary:** Publishing this plan authorizes planning and repository documentation updates only. It does not authorize OpenCode to merge branches, change GitHub settings, tag/release, deploy, or make product-owner-controlled behavior decisions. Those actions require separate explicit owner approval.

### Stabilization task S0.1 — Re-establish remote repository state and R6c evidence
[P] **IMPLEMENTED — AWAITING OWNER VERIFICATION**

Inspect the current local worktree, current branch, remote main, all relevant remote branches/tags, and the exact ancestry of r6c-status-selectors. Confirm whether commit 6166267 is still available and whether it is still one commit ahead of the current main. Inspect the branch diff and its workflow history. Trigger or request CI only if repository policy and available permissions allow it; do not merge, rebase, cherry-pick, force-push or delete branches.

**Required verification:** Record exact SHAs, branch ancestry, PR status, CI run IDs and actual executed test results. Distinguish a workflow that is absent from one that ran and failed. If CI cannot be triggered, report the exact blocker and stop this task at [!] or [~].

**Evidence (2026-12-09):** `origin/main = d312b8da940c6a5507e38e73809e2ff07185352f`, four docs-only commits after `2b9e4a8` (tag `baseline-26`). `origin/r6c-status-selectors = 61662676d50a4136f2c6c50ea4749c3c0f4d388e`, parent `2b9e4a8`, ancestry `4 1`, no PR. R6c diff is test-only: 6 e2e files, +28/−16, 12 name-qualified status locators, no `src/`/docs/package changes. R6c CI `48297489599` passed (62 files / 848 Vitest; 137 Playwright; scope 71/0; dist 0 findings; dev-check HTTP 200). Main CI `48292088851` at `d312b8d` passed with the same counts; Pages `48292586082` passed. R6c Pages `48297951544` was skipped by design (non-main dispatch), not failed. Live JS/CSS/worker SHA-256 match local `dist`. Details: [`docs/BATCH-0-RECOVERY-REPORT.md`](BATCH-0-RECOVERY-REPORT.md) §2.

### Stabilization task S0.2 — Obtain owner ruling on R6c and the R6d accessibility scope
[P] **IMPLEMENTED — AWAITING OWNER VERIFICATION**

Review the R6c changes and the reported accessibility findings against current source and docs/BEHAVIOR.md §21. Identify the seven reported conditional live regions and re-check whether each still violates the documented requirement. Preserve the reported ImportPage.tsx:275 exception as an explicit owner decision point. Do not implement R6d or change behavior documentation until the owner has approved the precise scope and the ImportPage ruling.

**Required verification:** Produce an evidence-backed decision brief listing each current finding, source location, existing test, proposed correction and owner decision required. No source changes in this task.

**Evidence (2026-12-09):** Census found 10 `role="status"` sites: 2 already always-mounted (R6a), 7 conditional (R6d list), 1 ImportPage exception. Decision brief records each source line, current mount condition, existing tests, proposed correction and owner decision: [`docs/S0.2-R6C-R6D-DECISION-BRIEF.md`](S0.2-R6C-R6D-DECISION-BRIEF.md). Additional impact found: 21 page-wide status queries in `tests/ui/clean-page.test.tsx` will need name qualification in R6d. No source or behavior-document changes were made.

### Stabilization task S0.3 — Implement approved R6c/R6d accessibility work only after authorization
[!] **BLOCKED**

This task is conditional. It may begin only after the owner explicitly approves the R6c integration decision, R6d scope and ImportPage exception ruling. Follow CONVENTIONS.md: work on a dedicated branch, test first, do not commit to main, do not merge, and do not weaken tests. Keep the change limited to the approved accessibility work.

**Required verification:** Assert live-region presence at rest and stable node identity across content updates; run focused tests, full Vitest, typecheck, lint, build and full Playwright suite in CI. Record executed counts and evidence. If R6c has not passed CI and been owner-approved for merge, do not base R6d on it.

**Blocker (2026-12-09):** R6c has passed CI but is not merged; R6d scope and the ImportPage exception are not approved. Owner decisions are listed in [`docs/S0.2-R6C-R6D-DECISION-BRIEF.md`](S0.2-R6C-R6D-DECISION-BRIEF.md) §8 and [`docs/BATCH-0-RECOVERY-REPORT.md`](BATCH-0-RECOVERY-REPORT.md) §9. No work may start until those rulings are recorded.

### Stabilization task S0.4 — Reconcile release-readiness findings without assuming a v1.0 release
[ ] **NOT STARTED**

Recheck the reported package version, tags/releases/changelog/build-SHA status, branch protection, Dependabot, secret scanning, Actions pinning and deployment security headers. Classify each as: required before any further development, required only before a public v1.0 release, optional hardening, platform limitation, or owner decision. Do not change repository settings, dependency versions, release metadata or deployment configuration in this task.

**Required verification:** Evidence-backed release-readiness matrix with exact current settings and recommended owner decisions. Do not assume that a v1.0 release must precede product expansion.

### Stabilization task S0.5 — Reconcile stale audit records and repository documentation
[ ] **NOT STARTED**

Inspect audit-2026-12-core/FINDINGS.md, README roadmap/status text, docs/BEHAVIOR.md, and other referenced audit records against the current source and commit history. Correct factual drift only where the evidence is clear and document ownership permits it. Do not delete historical findings or silently close items. Product behavior documents remain owner-controlled; propose changes separately where approval is needed.

**Required verification:** A finding-by-finding reconciliation table with current status, source/commit evidence, proposed disposition and files that need owner approval. Documentation checks and link/path checks must pass for any edits.

**Stabilization exit criteria:** The owner has reviewed the R6c/R6d decision brief and release-readiness matrix; any explicitly authorized accessibility work is complete and tested; stale records have a documented disposition. This milestone does not require cutting v1.0. Do not start feature expansion merely because the investigation tasks are finished.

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
10. Stop at the end of the batch and provide the report. Do not automatically start the next batch.

For documentation/design-only tasks, the required test is a documentation consistency/link/structure review plus any repository documentation checks that exist. Do not invent application tests where no application behavior changed.

### Batch execution rules

- One OpenCode development prompt corresponds to one batch and one dedicated branch, following repository conventions.
- Tasks inside a batch are performed sequentially unless the task explicitly identifies safe parallel work and separate file ownership.
- Run task-level tests after every task. Do not wait until all tasks are complete to discover a failure.
- Do not start dependent batches until the owner has verified the prerequisite batch/tasks, unless the owner explicitly authorizes an exception.
- Never merge to `main`, deploy, or change release configuration without the owner's explicit instruction and repository policy.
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

### B0.1 — Read project rules and recover product behavior
[P] **IMPLEMENTED — AWAITING OWNER VERIFICATION**

Read `CONVENTIONS.md`, `docs/BEHAVIOR.md`, `docs/PRODUCT_BRIEF.md`, `docs/PRODUCT_ADDENDUM.md`, `README.md`, package scripts and relevant architecture/source documentation. Compare the documents for contradictions. Extract current behavior, invariants, deferred features and rules that future work must preserve. Explicitly compare current files with the 2026-12-09 takeover report and this approved roadmap. Verify existing evidence rather than repeating investigations where evidence is sufficient. Do not edit application code.

**Required verification:** Produce a source-linked behavior inventory; verify every referenced path exists; run any documentation checks available. Identify contradictions rather than resolving them silently.

**Evidence (2026-12-09):** Read all 1,158 roadmap lines plus `CONVENTIONS.md`, `BEHAVIOR.md`, `PRODUCT_BRIEF.md`, `PRODUCT_ADDENDUM.md`, package scripts, CI/deploy workflows and the relevant README sections. Source-linked invariants and contradictions are recorded in [`docs/BATCH-0-RECOVERY-REPORT.md`](BATCH-0-RECOVERY-REPORT.md) §4.2 and §7. Confirmed drift: README conflicting baselines (lines 186/195/215), dead "sequence below" (1225), stale E0 claim (1087), `PRODUCT_BRIEF.md:82` null vs `BEHAVIOR.md` D1 empty string, and stale audit status-site list. No application code or owner-controlled behavior document was edited.

### B0.2 — Map the implemented application from source
[P] **IMPLEMENTED — AWAITING OWNER VERIFICATION**

Inspect routes, screens, state/session providers, import/clean/export cores, recipe/replay logic, compute engine, worker protocol, storage use, fixtures and tests. Trace the real user journeys from import through export and recipe replay. Specifically verify the takeover report's P0–P17 reconciliation, post-P17 R1–R7 work, R6a/R6b/R6c status, seven conditional live-region findings, F1a/F1b distinction and reported architecture boundaries. Classify each capability as implemented and verified, partially implemented, documented only, absent or broken. Do not treat README claims or the takeover report alone as proof.

**Required verification:** For every claimed feature, cite the source modules and tests that establish it. Identify missing test coverage and any behavior that differs from documentation.

**Evidence (2026-12-09):** Feature matrix in [`docs/BATCH-0-RECOVERY-REPORT.md`](BATCH-0-RECOVERY-REPORT.md) §4.1 cites source and test evidence per capability. Journey traced `/import` → `/clean` → export/recipe → `/recipes` → `/replay/:recipeId`. P0–P17 all landed; R1–R3/R5/R6a/R6b/R7 landed; R4 never landed; R6c unmerged but CI-green; R6d absent; F1a landed, F1b prompt-only. Seven conditional status regions re-verified against current source, plus the ImportPage exception. No broken core feature found; the only local red is the documented layout-test race.

### B0.3 — Establish a clean automated baseline
[P] **IMPLEMENTED — AWAITING OWNER VERIFICATION**

Inspect the lockfile, Node/npm requirements and package scripts. On a clean working tree, install using the repository-prescribed package manager and run the current verification commands. Capture exact versions, command output, counts, failures and environment constraints. Run unit tests, typecheck, lint, build, scope/dist guards, dev smoke and Playwright where the environment permits.

**Required verification:** Record the exact baseline, including any pre-existing failures, flaky/time-dependent tests, port conflicts or unavailable browser dependencies. Do not fix unrelated failures in this task. Distinguish test collection from test execution.

**Evidence (2026-12-09):** Windows, 2 logical CPUs / 3.8 GB RAM, Node v24.21.0, npm 11.19.0, Playwright 1.64.1. `npm ci` completed; `npm audit` = 9 moderate + 1 critical, all dev-only; `npm audit --omit=dev` = 0. `npm run verify` passed: typecheck, lint, **62 Vitest files / 848 tests**, build, scope 71 files / 0 banned, dist 0 findings, dev-check HTTP 200 (Vitest 493.90 s). Full `npm run test:e2e`: **136 passed / 1 failed** in 7.0 min at `e2e/clean-layout.spec.ts:94`; isolated repeat 1 failed / 1 passed; trace-enabled repeat 3/3 passed. Root cause: controls height changed 809→1187 px when async export analysis inserted content between the two bounding-box measurements. Pre-existing test race, not a product regression; no fix made. Two later full reruns were cancelled by harness restarts, not test failures. Details: [`docs/BATCH-0-RECOVERY-REPORT.md`](BATCH-0-RECOVERY-REPORT.md) §3.

### B0.4 — Audit data safety, persistence and performance constraints
[P] **IMPLEMENTED — AWAITING OWNER VERIFICATION**

Trace where original file bytes, parsed data, working data, recipes and preferences live; identify what survives reload, what is lost, what can be overwritten and what is origin/browser-specific. Inspect worker cancellation, large-file behavior, memory copies, export lifecycle and browser limits. Do not add persistence yet.

**Required verification:** Produce a data lifecycle diagram or table and a risk register covering data loss, memory pressure, worker lifecycle, storage limits, privacy and recovery. Support findings with source references and tests.

**Evidence (2026-12-09):** Data lifecycle table and 12-item risk register in [`docs/BATCH-0-RECOVERY-REPORT.md`](BATCH-0-RECOVERY-REPORT.md) §5, with source references. Confirmed: imported bytes/parsed data/working data are page-memory only and lost on reload; recipes persist under `tabelform:recipes:v1:*` (max 50, 100 KiB each, not encrypted); theme under `tabelform:theme:v1`; deep-link path in one-shot `sessionStorage`; 50 MiB / 500k-row caps; worker retained bytes and no cancellation; export recomputes an unread summary and peak memory is unmeasured. No persistence was added.

### B0.5 — Reconcile legacy roadmap items and publish the baseline report
[P] **IMPLEMENTED — AWAITING OWNER VERIFICATION**

Map P0–P17, post-P17 R1–R7, old F1, A1/F2, F3, F4, E0, R6c/R6d and release-preparation items into the approved roadmap and stabilization milestone. Identify which items are already done, still relevant, superseded, blocked or need owner decisions. Treat the 2026-12-09 takeover report as supplied evidence and reconcile every material claim against the current repository. Do not assume the report itself is stored in GitHub. Do not delete historical milestones.

**Required verification:** Deliver a concise current-state report, feature matrix, risk register, test baseline and recommended batch order. The owner must be able to distinguish verified facts from documentation claims and assumptions.

**Evidence (2026-12-09):** [`docs/BATCH-0-RECOVERY-REPORT.md`](BATCH-0-RECOVERY-REPORT.md) publishes the verified state (§2), baseline (§3), feature matrix (§4), data lifecycle and risk register (§5), P0–P17/R1–R7/F1–F4/E0 reconciliation (§6), documentation drift (§7), recommended order (§8) and owner decisions (§9). Every takeover claim was re-checked against current refs/CI/source; `[V]`/`[D]`/`[A]` labels separate verified facts from documentation claims. R4 is confirmed never landed; E0 is superseded; F1a is landed and F1b remains an owner decision.

**Batch exit criteria:** The owner has reviewed the recovery report, feature matrix, risk register, baseline and stabilization findings, and approved any necessary corrections to the plan. No new application behavior is implemented in Batch 0. Batch 0 completion does not automatically authorize Batch 1; outstanding stabilization gates and owner decisions must also be resolved.

---

## Batch 1 — Target architecture, module contracts and technical feasibility

**Purpose:** Design the architecture before introducing new engines or persistence.

**Dependencies:** Batch 0 owner verification.

### B1.1 — Define application/module boundaries
[ ] **NOT STARTED**

Design the shared application shell and independent modules for project management, CSV, Excel, data quality, transformation, analytics, visualization, workflows, reports and optional AI. Specify ownership boundaries, allowed dependencies and which modules must not import or mutate another engine's internals. Reuse existing code where sound; do not perform a speculative rewrite.

**Required verification:** Architecture diagram plus module responsibility/dependency table. Review for cycles, duplicated ownership and accidental coupling. No application code unless a separately approved architecture spike is necessary.

### B1.2 — Define the canonical tabular exchange contract
[ ] **NOT STARTED**

Specify the minimum common interface through which analytics, quality and visualization can consume data from either engine. Include stable column identifiers, display names, logical types, row access/streaming strategy, null representation, provenance and source references. Ensure the contract does not flatten away Excel workbook/sheet/cell metadata; Excel retains ownership of workbook-specific information and maps changes back through its own engine.

**Required verification:** Contract examples for CSV and multi-sheet XLSX, schema/type tests or executable contract tests, and a review showing how source lineage and workbook metadata survive exchange.

### B1.3 — Define file detection and import routing
[ ] **NOT STARTED**

Specify reliable detection using file signatures/content where possible, with extension and MIME type treated as hints rather than unquestioned truth. Define behavior for mislabeled files, unsupported formats, encrypted/corrupt workbooks, ambiguous formats and oversized files. Route CSV to the existing CSV engine and XLSX to the independent Excel engine.

**Required verification:** Detection decision table and tests for supported, mislabeled, malformed and unsupported examples. Do not route XLSX through CSV parsing.

### B1.4 — Research Excel libraries and workbook fidelity
[ ] **NOT STARTED**

Compare viable browser-compatible XLSX libraries and, if relevant, calculation engines. Evaluate active maintenance, license compatibility with this MIT project, security advisories, formula preservation vs recalculation, styles, merged cells, hidden sheets, tables, charts, validations, comments, names, macros, external links, file size, memory use and round-trip fidelity. Do not select based only on popularity or a simple read/write demo.

**Required verification:** Reproducible comparison using representative workbooks and a written recommendation with limitations, license references, bundle/performance measurements and a fallback. No production dependency is added until the owner approves the choice.

### B1.5 — Research persistence and local database options
[ ] **NOT STARTED**

Compare IndexedDB and other appropriate browser-local storage approaches for project metadata, dataset versions, binary source files, operation history and derived artifacts. Consider quota behavior, transactions, migration, browser support, backup/export and large files. Do not store large datasets in localStorage.

**Required verification:** Decision record with schema proposal, quota/error handling, migration strategy, backup/restore design and tests/prototype evidence where useful. Owner approval required before committing to a persistence technology.

### B1.6 — Research analytics and visualization technologies
[ ] **NOT STARTED**

Benchmark realistic options such as TypeScript implementations, DuckDB-Wasm and Python/Pyodide where appropriate. Evaluate analytical coverage, statistical correctness, browser compatibility, offline use, worker integration, memory, package size, licensing, maintainability and cost. Separately compare chart/dashboard libraries and export options. Treat Python as an option to prove, not a requirement.

**Required verification:** Reproducible benchmark plan/results and a recommendation by workload. Identify which computations remain deterministic and local. No production dependency until owner approval.

### B1.7 — Define architecture decision records and implementation boundaries
[ ] **NOT STARTED**

Record approved decisions, rejected alternatives, reasons, trade-offs, dependencies and migration implications. Identify which decisions are reversible. Define how new connectors can be added in the future through an import/source adapter contract, but do not implement connector functionality.

**Required verification:** Decision records are internally consistent with approved product decisions and the repository's MIT/license/privacy constraints. Owner reviews decisions before Batch 2.

**Batch exit criteria:** Owner-approved architecture and technology decisions; no broad application rewrite.

---

## Batch 2 — Persistent project foundation and multi-dataset workspace

**Purpose:** Make projects the main organizational unit before adding advanced engines.

**Dependencies:** Batches 0 and 1 owner verified.

### B2.1 — Implement project domain model and validation
[ ] **NOT STARTED**

Define project identity, name, description, creation/update timestamps, archive/deletion state, schema version and references to child resources. Use stable IDs, explicit validation and migration-ready schemas. Do not embed entire dataset contents in project metadata.

**Required verification:** Unit tests for valid/invalid records, ID uniqueness, schema version handling, serialization and malformed stored records.

### B2.2 — Implement project persistence repository
[ ] **NOT STARTED**

Implement the owner-approved local database adapter and repository operations for create, read, update, list, archive and delete. Use transactions where multiple records must change together. Handle quota exceeded, unavailable storage, corruption and interrupted writes with actionable errors. Do not use localStorage for file bytes or large datasets.

**Required verification:** Repository tests against the real browser storage implementation or a faithful test adapter; transaction, quota/error, reload-persistence and corruption tests.

### B2.3 — Build project list and project creation flow
[ ] **NOT STARTED**

Create a project home/list screen that supports creating, opening, renaming, archiving and safely deleting projects. Explain destructive actions and require confirmation. Include empty, loading, error and populated states. Follow the existing design tokens, responsive behavior and accessibility conventions.

**Required verification:** Component tests and Playwright coverage for the full project lifecycle, keyboard access, responsive layouts and persistence after reload.

### B2.4 — Build the project overview workspace
[ ] **NOT STARTED**

Create a project overview showing its datasets, recent activity, saved analyses, dashboards, reports and workflows. Empty states should guide the next useful action without implying nonexistent features. Do not display fabricated metrics or sample content as user data.

**Required verification:** UI tests for empty/populated/error states, correct project scoping and navigation. Accessibility checks for headings, landmarks and controls.

### B2.5 — Implement multi-dataset project relationships
[ ] **NOT STARTED**

Allow one project to contain multiple source files and multiple datasets derived from them. Define explicit relationships and stable references. Prevent one dataset's changes from silently replacing another dataset. Support removing a project reference without accidentally deleting shared/original content unless the user explicitly chooses permanent deletion.

**Required verification:** Domain/repository tests for multiple datasets, relationships, deletion semantics, orphan prevention and project isolation.

### B2.6 — Implement project activity and recent-item navigation
[ ] **NOT STARTED**

Record meaningful project events (import, derived dataset created, operation applied, analysis saved, dashboard changed) with timestamps and references. Avoid storing sensitive cell values in activity text. Provide recent projects/items navigation.

**Required verification:** Event creation/order, privacy-safe event payloads, project scoping and UI tests.

**Batch exit criteria:** Users can create, reopen and organize persistent projects containing multiple related datasets. Existing CSV functionality remains available.

---

## Batch 3 — Dataset storage, versioning, lineage and recovery

**Purpose:** Make persistent work safe and reproducible.

**Dependencies:** Batch 2 owner verified.

### B3.1 — Implement immutable source-file storage
[ ] **NOT STARTED**

Store original imported bytes separately from project metadata and derived datasets. Record filename, detected format, size, import timestamp, content hash and project relationship. Treat originals as read-only. Handle duplicate imports deliberately without confusing identity and content equality.

**Required verification:** Binary integrity/hash tests, reload/reopen tests, duplicate-file behavior, quota failure tests and proof that transformations never mutate original bytes.

### B3.2 — Implement dataset version model
[ ] **NOT STARTED**

Represent imported and transformed datasets as identifiable versions with parent/source references, schema, engine type, creation metadata and transformation provenance. Define retention and deletion semantics. Avoid copying full datasets unnecessarily where a safe operation log or storage strategy is more efficient, but never trade away recoverability.

**Required verification:** Version graph tests, branching tests, stable identity tests and recovery tests for a previous version.

### B3.3 — Implement transformation provenance and data lineage
[ ] **NOT STARTED**

Record the source dataset/version and ordered operations that produced a derived dataset. Track operation parameters and software/schema version without storing secrets. Ensure lineage works for both CSV and Excel while retaining Excel-specific workbook references.

**Required verification:** Deterministic lineage reconstruction tests and UI/domain tests proving a user can trace a derived dataset back to its source and operations.

### B3.4 — Implement autosave and safe project reopening
[ ] **NOT STARTED**

Persist project changes at safe transaction boundaries. Restore the last consistent project state after reload or browser restart. Detect incomplete writes and present recovery choices where needed. Do not autosave destructive operations before preview/approval.

**Required verification:** Reload/restart tests, simulated interrupted-write tests, recovery tests and proof that unapproved previews are not committed.

### B3.5 — Implement version comparison and restoration foundation
[ ] **NOT STARTED**

Allow users to inspect available dataset versions and restore or branch from a prior version without destroying newer work. Clearly distinguish restore, duplicate/branch and permanent deletion.

**Required verification:** Version transition tests, restore correctness, branch independence and UI confirmation tests.

### B3.6 — Implement local project backup and restore
[ ] **NOT STARTED**

Define an exportable project backup format with manifest, versioning, integrity hashes and safe handling of source files and derived artifacts. Import must validate content before changing existing projects and must not overwrite a project silently.

**Required verification:** Round-trip backup/restore tests, corrupt archive/manifest tests, duplicate project ID handling and interrupted import tests.

**Batch exit criteria:** Projects and datasets survive reloads, versions can be traced/restored, and original data is protected.

---

## Batch 4 — Integrate and preserve the existing CSV engine

**Purpose:** Make the existing CSV workflow project-aware without replacing it.

**Dependencies:** Batches 2 and 3 owner verified.

### B4.1 — Route CSV import into a selected project
[ ] **NOT STARTED**

Adapt the existing CSV import flow so users can import into a new or existing project. Preserve delimiter, encoding, header, warning and original-byte behavior. Store the source file and imported dataset through the new persistence interfaces. Keep the current CSV parser and compute behavior unless a separately approved defect fix is required.

**Required verification:** Existing CSV import regression tests plus new project-import tests for reload persistence, source-byte integrity, invalid files and import errors.

### B4.2 — Reopen a persisted CSV dataset
[ ] **NOT STARTED**

Allow a user to reopen a CSV dataset from its project and restore the correct working version and settings. Do not depend on the original browser page session. Handle missing/corrupt stored data with recovery UI.

**Required verification:** Browser reload/restart tests, corrupted/missing dataset tests and proof that displayed data matches the saved version.

### B4.3 — Adapt cleaning operations to create dataset versions
[ ] **NOT STARTED**

Keep the current cleaning operation semantics but apply approved operations to a project dataset and persist a new derived version. Preserve ordered steps, per-step/cumulative reports, preview invalidation and worker behavior. Never overwrite the source dataset.

**Required verification:** Existing cleaning suite plus version/lineage tests, preview-staleness tests, worker tests and no-source-mutation assertions.

### B4.4 — Migrate and preserve existing recipe behavior
[ ] **NOT STARTED**

Integrate saved CSV recipes with projects and the new workflow foundations without breaking existing recipe compatibility. Design an explicit migration for current local recipe keys/schema if required. Never silently discard recipes or change replay semantics.

**Required verification:** Existing recipe/replay tests, migration tests from legacy storage fixtures, invalid recipe tests and project-scoped replay tests.

### B4.5 — Verify CSV export and original download in project context
[ ] **NOT STARTED**

Preserve cleaned CSV export options, formula-like warnings, original-byte download and download lifecycle. Associate exported artifacts with the correct project/version where the product design requires it. Do not silently change CSV output defaults.

**Required verification:** Existing export tests, byte-level fixtures, original-vs-derived integrity tests and Playwright download tests.

**Batch exit criteria:** Existing CSV journeys work through persistent projects and all established behavior remains covered by regression tests.

---

## Batch 5 — Excel engine foundation and workbook workspace

**Purpose:** Add a genuinely independent Excel workbook engine.

**Dependencies:** Batches 1–3 owner verified; B1.4 library decision approved.

### B5.1 — Implement Excel engine boundary and workbook domain model
[ ] **NOT STARTED**

Create an Excel-specific domain model for workbook, worksheet, cell/range references, workbook metadata and supported feature preservation. Keep it separate from CSV dataset internals. Define adapters that expose tabular worksheet data through the shared contract without discarding workbook metadata.

**Required verification:** Domain/schema tests, contract conformance tests and architecture-boundary checks preventing Excel modules from depending on CSV parsing internals.

### B5.2 — Implement XLSX file detection and import validation
[ ] **NOT STARTED**

Detect supported XLSX files and validate archive structure, workbook metadata and limits. Handle corrupt, encrypted, password-protected, unsupported legacy XLS and mislabeled files with clear errors. Do not parse XLSX as CSV. Do not claim XLS support unless separately approved and tested.

**Required verification:** Fixture tests for valid, malformed, mislabeled, encrypted/unsupported and oversized inputs; safe failure tests; import size/memory measurements.

### B5.3 — Implement workbook and worksheet inspection
[ ] **NOT STARTED**

Read workbook metadata and list worksheets, including visibility/state where supported. Expose sheet names, dimensions and available metadata. Preserve original workbook structure. Avoid loading every worksheet's full cell data into UI state just to render the workbook list.

**Required verification:** Multi-sheet fixtures, hidden-sheet fixtures, empty-sheet fixtures and workbook metadata comparison tests.

### B5.4 — Build Excel import and sheet-selection experience
[ ] **NOT STARTED**

Create an Excel-specific import flow consistent with the shared Tabelform design. Allow workbook inspection and selection of one or more sheets for data work. Explain which workbook features are recognized, preserved, unsupported or at risk. Keep CSV import routing and screens independent.

**Required verification:** Playwright tests for workbook selection, multiple sheets, unsupported-feature warnings, accessibility and error states.

### B5.5 — Implement workbook preview and tabular projection
[ ] **NOT STARTED**

Render a bounded preview of selected worksheets and expose normalized tabular views for shared analytics/quality services. Preserve sheet/cell origin references and distinguish empty cells, formulas, cached values and displayed values where the library permits. Do not infer a formula's recalculated result.

**Required verification:** Preview tests for mixed data, empty cells, formulas, dates, leading zeros, large sheets and source-reference mapping.

### B5.6 — Persist workbooks in projects
[ ] **NOT STARTED**

Store original workbook bytes and Excel-specific metadata through the project storage layer. Create references to selected sheet datasets without duplicating the original workbook unnecessarily. Reopen the workbook after reload and retain the correct sheet selection.

**Required verification:** Binary integrity, reload/reopen, multi-sheet relationship and project isolation tests.

**Batch exit criteria:** Users can import, inspect, preview, select and persist real XLSX workbooks in a project using the independent Excel engine.

---

## Batch 6 — Excel cleaning, transformations and export integrity

**Purpose:** Make Excel a useful data-preparation engine, not merely a file viewer.

**Dependencies:** Batch 5 owner verified.

### B6.1 — Implement worksheet-scoped row and column operations
[ ] **NOT STARTED**

Implement supported row/column selection, removal, rename and reorder operations in the Excel engine. Define whether each operation affects one worksheet or multiple selected sheets. Preserve workbook references and warn about affected formulas, tables, charts or named ranges.

**Required verification:** Worksheet operation tests, multi-sheet isolation tests, formula/reference impact tests and undo/version tests.

### B6.2 — Implement missing-value and duplicate handling for worksheets
[ ] **NOT STARTED**

Implement explicit missing-value policies and duplicate detection with configurable comparison columns and keep-first/keep-last behavior where appropriate. Distinguish blank cells, empty strings, whitespace and formula cells. Require preview before applying destructive removal.

**Required verification:** Fixtures covering blanks, whitespace, formulas, duplicate keys, case/space rules and multi-sheet scope; regression and preview tests.

### B6.3 — Implement data type and value transformations
[ ] **NOT STARTED**

Implement explicit conversions for supported number, date/time, boolean and text values. Preserve identifiers and leading zeros unless the user chooses conversion. Report failed conversions and never silently coerce ambiguous values.

**Required verification:** Locale/date edge cases, invalid conversions, leading-zero identifiers, precision and round-trip tests.

### B6.4 — Implement Excel text and conditional transformations
[ ] **NOT STARTED**

Implement approved text normalization, find/replace, split/combine and rule-based transformations using the Excel engine's model. Preserve unaffected workbook structures and define behavior for formulas and formatted cells before implementation.

**Required verification:** Unit tests for every operation, boundary/Unicode cases, formula interaction tests and no-unintended-change assertions.

### B6.5 — Implement Excel operation preview, history and undo foundation
[ ] **NOT STARTED**

Show before/after previews and affected-cell/row counts. Record each operation with parameters and resulting dataset/workbook version. Support safe undo by restoring a previous version or reversing a proven reversible operation; do not promise undo for unsupported irreversible changes.

**Required verification:** Preview invalidation, undo/redo or restore tests, operation history integrity and cancellation tests.

### B6.6 — Implement XLSX export with explicit fidelity reporting
[ ] **NOT STARTED**

Export through the Excel-specific writer. Preserve supported workbook/sheet structure and metadata. Detect and report unsupported or lossy features before export. Do not silently remove formulas, formatting, merged cells, hidden sheets, validations, charts, tables, names or other workbook structures. Distinguish formula expression preservation from formula recalculation.

**Required verification:** Round-trip fixture suite comparing workbook structure and supported features; open exported workbooks in independent spreadsheet software where available; document every known loss/limitation.

### B6.7 — Implement workbook integrity and regression corpus
[ ] **NOT STARTED**

Create a legally usable, sanitized workbook fixture corpus covering simple/multi-sheet workbooks, formulas, formatting, merged cells, hidden sheets, dates, validations and other supported structures. Add automated integrity checks and reproducible reports.

**Required verification:** Full workbook regression suite, fixture manifest and evidence of supported/unsupported feature behavior. No test may assert preservation for a feature the chosen library cannot actually preserve.

**Batch exit criteria:** Excel cleaning and export work independently, with verified and honestly reported workbook integrity.

---

## Batch 7 — Shared data quality, profiling and smart detection

**Purpose:** Make Tabelform explain the condition of data and recommend safe improvements.

**Dependencies:** B4 and B6 owner verified.

### B7.1 — Implement shared column profiling
[ ] **NOT STARTED**

Profile columns from both engines through the shared tabular contract. Calculate counts, missingness, distinct values, inferred logical types and suitable descriptive statistics. Use bounded sampling or streaming where required; label sampled estimates as estimates.

**Required verification:** Contract tests for CSV and Excel; empty, mixed-type, high-cardinality and large-data fixtures; deterministic statistics tests.

### B7.2 — Implement measurable data-quality dimensions
[ ] **NOT STARTED**

Implement separate measurable indicators for completeness, uniqueness, validity, consistency and structural integrity. Define transparent formulas and explain what each score means. Do not claim real-world accuracy without an external source of truth.

**Required verification:** Metric calculation tests, edge cases, score explanations and tests proving scores do not misrepresent unknown accuracy.

### B7.3 — Implement data-quality issue detection
[ ] **NOT STARTED**

Detect missing values, duplicate records/keys, inconsistent formats, invalid values against known rules, suspicious type mixtures and structural anomalies. Each finding must identify the affected column/records and the rule that produced it.

**Required verification:** Positive and negative fixtures, false-positive controls, row/column reference tests and performance tests.

### B7.4 — Implement smart type and pattern detection
[ ] **NOT STARTED**

Suggest likely dates, numbers, categories, identifiers, phone-like values and inconsistent patterns without automatically changing stored values. Account for leading zeros, locale ambiguity and mixed values. Present confidence and examples where meaningful.

**Required verification:** Diverse locale/format fixtures, ambiguous cases, confidence calibration checks and proof that detection is non-mutating.

### B7.5 — Implement recommendation and preview pipeline
[ ] **NOT STARTED**

Convert findings into actionable suggestions. Every suggestion must state the issue, proposed operation, expected affected records, risks and preview. Require explicit approval before applying changes. Allow dismissing suggestions and avoid repeatedly presenting dismissed items without a meaningful data change.

**Required verification:** Recommendation correctness, preview consistency, approval/cancel behavior and no-mutation-before-approval tests.

### B7.6 — Build the Data Quality Centre UI
[ ] **NOT STARTED**

Build project/dataset quality overview, column-level findings, filters, issue details and before/after comparisons. Make technical explanations understandable to beginners while exposing the underlying rule for advanced users.

**Required verification:** Component and Playwright tests for empty/populated states, filtering, navigation, accessibility and correct project/dataset scoping.

**Batch exit criteria:** Both CSV and Excel datasets receive consistent, explainable quality assessments and safe recommendations.

---

## Batch 8 — Advanced preparation, comparison, merging and batch operations

**Purpose:** Expand beyond single-file cleaning into practical multi-dataset work.

**Dependencies:** Batch 7 owner verified.

### B8.1 — Implement advanced filtering, sorting and conditional transformations
[ ] **NOT STARTED**

Provide composable filter conditions with explicit AND/OR grouping, type-aware comparisons, null behavior and stable sorting. Define safe handling for large datasets and Excel sheet scope. Do not evaluate arbitrary user code.

**Required verification:** Condition truth-table tests, null/type/locale cases, stable sort tests, large-data tests and UI preview tests.

### B8.2 — Implement calculated columns and expression evaluation
[ ] **NOT STARTED**

Design a constrained, safe expression language for common calculations and derived columns. Support documented functions and type checking. Do not use eval/new Function or arbitrary code execution. Show errors by row/column and preview results before applying.

**Required verification:** Parser/type tests, invalid-expression tests, divide-by-zero/null behavior, security tests and deterministic calculation tests.

### B8.3 — Implement dataset comparison
[ ] **NOT STARTED**

Compare two dataset versions or files using user-selected key columns or a clearly explained row identity strategy. Report added, removed and changed records, changed columns and structural differences. Handle duplicate keys and ambiguous matching explicitly; do not silently pair incorrect records.

**Required verification:** Deterministic fixtures for every difference type, duplicate/missing key cases, large-data performance and correct source-row references.

### B8.4 — Implement dataset append/union
[ ] **NOT STARTED**

Allow users to append rows from multiple datasets with explicit column mapping, type compatibility checks and missing-column behavior. Preview the resulting schema and row counts. Preserve source lineage for every resulting record where feasible.

**Required verification:** Column mapping, reordered columns, extra/missing columns, type conflict, empty dataset and lineage tests.

### B8.5 — Implement relational joins
[ ] **NOT STARTED**

Implement inner, left, right and full outer joins with one or multiple key columns. Explain cardinality, duplicate keys, unmatched records and potential row multiplication before execution. Provide conflict suffix/rename controls.

**Required verification:** Join truth-table fixtures, one-to-many/many-to-many cases, null keys, duplicate keys, row-count estimates and performance tests.

### B8.6 — Build merge preview and conflict resolution UI
[ ] **NOT STARTED**

Provide a preview of mappings, join results, conflicts and unmatched rows before creating a derived dataset. Let users resolve column-name collisions and choose explicit policies. Never overwrite input datasets.

**Required verification:** Playwright tests for preview, confirmation, cancellation, conflicts and input immutability.

### B8.7 — Implement multi-file batch processing
[ ] **NOT STARTED**

Allow a saved, compatible workflow to run across multiple selected files. Validate compatibility first, isolate per-file errors and provide progress/cancel/retry. One failed file must not corrupt successful outputs or the project.

**Required verification:** Mixed-success batches, cancellation, retry, memory limits, partial failure recovery and output lineage tests.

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
- Batch 1 decisions must be approved before project/storage/Excel implementation.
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
2. Start with Batch 0 only.
3. Do not implement application features during Batch 0.
4. Inspect the current working tree and branch; do not overwrite uncommitted user work.
5. Run the baseline and produce the Batch 0 recovery report.
6. Update task statuses/evidence accurately.
7. Stop and wait for the product owner's review before Batch 1.

**The roadmap is a controlled plan, not blanket permission to implement every listed feature. The owner's authorization to update this plan is not authorization to merge, release, deploy, change GitHub settings or implement owner-controlled behavior changes. Owner verification and explicit batch authorization govern progression.**
