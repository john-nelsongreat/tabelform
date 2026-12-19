# Cross-batch integration audit — Batch 2 and Batch 3

**Audit date:** 2026-12-11  
**Repository:** `john-nelsongreat/tabelform`  
**Exact audit target:** `e521170a0d1365e344cea26190bc9e4b0b2d53af` (Batch 2 squash-merge commit on `main`)  
**Comparison base:** `1ebe6ec9e2ac358bd21226e4b151e7464b0a444f`  
**Batch 2 PR:** [#22](https://github.com/john-nelsongreat/tabelform/pull/22)  
**PR-head CI:** [48867771754](https://github.com/john-nelsongreat/tabelform/actions/runs/48867771754) — success  
**Exact post-merge CI/security:** [48868387063](https://github.com/john-nelsongreat/tabelform/actions/runs/48868387063) — success on the exact audit target

## 1. Executive disposition

**Result: PASS — no blocking cross-batch integration findings. Batch 4 may proceed.**

Batch 2's project persistence foundation and owner-verification changes integrate with the Batch 3 versioning, lineage, recovery and backup foundation without a schema conflict or regression identified in the reviewed seams. The exact merge commit received a fresh successful GitHub Actions run, including dependency security audit, typecheck, lint, unit tests, build, scope guard, distribution guard, development-server smoke and Playwright Chromium end-to-end smoke.

The main remaining product gap is not a Batch 2/3 conflict: the cleaning workspace still applies operations in session memory and does not call `ProjectRepository.createDatasetVersion()`. This is the explicit purpose of B4.3. Do not claim that cleaned results are persisted until B4.3 is implemented and verified.

## 2. Scope and evidence

Compared the integrated Batch 2 merge commit with its exact parent/base and reviewed the following implementation seams:

- Project model and IndexedDB repository: `src/core/projects/model.ts`, `src/core/projects/repository.ts`, `src/core/projects/hash.ts`, `src/core/projects/backup.ts`.
- Project UI and application shell: `src/ui/App.tsx`, `src/ui/ImportPage.tsx`, `src/ui/ProjectOverviewPage.tsx`, `src/ui/ProjectsPage.tsx`, `src/ui/projects/ProjectStoreProvider.tsx`.
- Import and cleaning lifecycle: `src/ui/import-session.tsx`, `src/ui/cleaning-session.tsx`, `src/ui/CleanPage.tsx`, `src/ui/clean/CleaningWorkspace.tsx`.
- Browser evidence: `e2e/projects.spec.ts`, new Batch 2 quota/interrupted-write/keyboard/responsive/axe specs, and the complete Playwright suite.

PR #22 changed 12 files. Its application changes are limited to the project navigation/accessibility fixes in `App.tsx` and `ProjectOverviewPage.tsx`, a project-model regression assertion, and additional/fixed E2E coverage. It did not alter the Batch 3 IndexedDB schema or the repository's version/backup algorithms.

## 3. Cross-batch integration checks

### 3.1 Project model and storage compatibility — PASS

The project store remains a single IndexedDB database with explicit stores for projects, datasets, source files, dataset versions and activity. The Batch 3 model provides validated project, dataset, source-file and version records; the version model retains an engine discriminator, source/version relationships, content hash, import settings, optional snapshot payload and ordered operation log.

The Batch 2 merge did not change the repository schema or weaken Batch 3 record validation, hash checks, transactional writes, version graph validation or backup validation. The added Batch 2 model test is additive. No schema migration or data rewrite was required for the integration.

### 3.2 CSV project import into the version foundation — PASS

The existing project-aware import path is already implemented:

1. The project overview routes a user to the CSV import screen with a project ID.
2. `ImportPage` preserves the existing CSV parsing and preview workflow.
3. On explicit Continue, it calls `repository.addImportedDataset()` with the original bytes, detected CSV format, selected import settings and dimensions.
4. The repository stores the original source Blob and its SHA-256 hash, creates the project dataset and initial source-reference version, and records project activity.

The E2E test **“stores multiple reviewed CSV imports and their original Blobs in one project”** verifies two imports in one project, exact original content, matching hashes, import settings, initial version records and privacy-safe ordered activity. Existing CSV import regression coverage remains in place.

### 3.3 Reopening project datasets and versions — PASS

The existing project overview can reopen both source-reference and snapshot versions. It validates the saved source/snapshot integrity, retrieves bytes from IndexedDB, restores the saved import settings and reconstructs the import session. Snapshot versions do not silently fall back to a potentially corrupted original source file.

The E2E tests **“reopens saved datasets, restores versions without erasing history and branches independently”** and **“reopens a verified snapshot version instead of silently loading original bytes”** cover reload/reopen, import-setting restoration, version history and a snapshot that remains usable when the original source Blob is corrupted.

### 3.4 Batch 2 accessibility and project UI changes — PASS

The Batch 2 UI fixes are compatible with the Batch 3 project screens. The mobile navigation now moves focus into the opened navigation and returns focus on Escape; the project dataset removal control has an accessible name containing its visible label. New keyboard, responsive and axe tests exercise the project list and overview. No changes were made to the version repository or its data contracts by these fixes.

### 3.5 Cleaning-to-version integration — NOT YET IMPLEMENTED; expected B4.3 work

The import creates the initial source-reference version, and the project overview can reopen saved versions. However, `CleaningSessionProvider` and `CleaningWorkspace` still calculate and apply cleaning steps in the current session. The cleaning flow does not call `createDatasetVersion()`, does not persist the resulting cleaned payload, and does not record the applied operation log as a new project version.

This is a known, explicitly scoped gap rather than a regression introduced by Batch 2. B4.3 must connect approved cleaning results to version creation while preserving preview invalidation, worker behavior, per-step/cumulative reports, transaction safety and immutable source data.

## 4. Batch 4 starting-point correction

The source review found that two Batch 4 capabilities were already present before this audit, despite their roadmap labels being “not started”:

- **B4.1 — Project-aware CSV import:** implemented in `ImportPage`, `ProjectOverviewPage` and `ProjectRepository.addImportedDataset`; covered by the multi-import/original-Blob/hash/settings E2E test.
- **B4.2 — Reopen persisted CSV datasets:** implemented in `ProjectOverviewPage.openDatasetVersion` and the import session; covered by the source-reference and snapshot reopen E2E tests.

The roadmap records these as **[P] IMPLEMENTED — AWAITING OWNER VERIFICATION**, not owner-verified. This is an evidence/status correction, not a claim that this audit added those features. Do not rewrite functioning code simply to make the batch history look sequential. Review the existing coverage and only make targeted corrections if a concrete acceptance gap is demonstrated.

**Next implementation task: B4.3 — Adapt cleaning operations to create dataset versions.**

## 5. Verification and retained limits

PR #22's verification report records:

- Unit tests: 953 passed / 71 files.
- Playwright: 181 passed / 181 total.
- Typecheck, lint, build, scope guard, distribution guard and dev-server smoke: pass.
- Real browser quota override produced a genuine `QuotaExceededError`; this was not physical disk exhaustion.
- An actual Chromium process was killed during an in-flight IndexedDB transaction and the same persistent profile was reopened; this is not a power-loss or filesystem-corruption test.
- A 49 MiB CSV preview took 95.35 seconds; large-file performance remains a follow-up.
- Manual VoiceOver/NVDA screen-reader review was not performed and is not claimed.

The post-merge CI run [48868387063](https://github.com/john-nelsongreat/tabelform/actions/runs/48868387063) completed successfully on exact commit `e521170a0d1365e344cea26190bc9e4b0b2d53af`. This is the fresh integrated-commit gate, not merely a PR-head result.

No production XLSX parser, Excel workbook UI, OPFS storage, cloud sync, external connectors, deployment or release is included. B3.3's verified Batch 3 provenance foundation covers the current CSV/version path; Excel workbook/worksheet/cell/range-specific lineage is deferred to the Excel model and adapters in B5/B6.

## 6. Final decision

- Batch 2 B2.1–B2.6: owner-verified; evidence in `docs/BATCH-2-OWNER-VERIFICATION.md`.
- Batch 3 B3.1–B3.6: owner-approved; evidence in `docs/BATCH-3-APPLICATION-VERIFICATION.md`.
- Exact Batch 2 merge commit: `e521170a0d1365e344cea26190bc9e4b0b2d53af`.
- Cross-batch integration: no unresolved blocking findings.
- Exact-commit CI/security: passed.
- Batch 4: **GO**. B4.1 and B4.2 are recorded as implemented/awaiting owner verification; begin with B4.3. Keep the existing CSV engine and source bytes intact.
