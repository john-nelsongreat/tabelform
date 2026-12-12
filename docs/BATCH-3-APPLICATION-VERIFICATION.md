# Batch 3 application-level verification report

**Repository:** `john-nelsongreat/tabelform`  
**Original verification/closure branch:** `batch3-owner-verification-closure`  
**Publication branch:** `batch4-cross-batch-audit` (based on the integrated Batch 2 merge commit)  
**Verification base:** `1ebe6ec9e2ac358bd21226e4b151e7464b0a444f` (the then-current `main`)  
**Verification evidence commit:** `a8bbb95c39c297cb3749ab3e3b4a1a6ccedbfbf2` (documentation-only report commit; no application code changes)  
**Current change:** documentation-only correction and owner-sign-off record; no application code changes  
**Date:** 2026-12-11  
**Environment:** Windows 11 Pro 10.0.26300, Node v24.21.0, npm 11.19.0, Vitest 5.0.5, Playwright 1.64.1 (Chromium), Vite 8.4.2

---

## 1. Executive result

All Batch 3 tasks (B3.1–B3.6) are implemented and verified at the application level. Every verification gate is green:

| Gate | Result |
|------|--------|
| Typecheck (`tsc --noEmit`) | PASS |
| Lint (ESLint) | PASS |
| Unit tests (Vitest) | **952 passed / 71 files / 0 failed** |
| Build (Vite production) | PASS |
| Scope guard | PASS (81 files, 0 banned patterns) |
| Dist guard | PASS (0 findings) |
| Dev server smoke | PASS (HTTP 200) |
| E2E (Playwright Chromium) | **154 passed / 0 failed** |

All 17 project-level e2e tests (covering B3.1–B3.6) pass through the actual browser UI. No defects were found during this verification. No application code changes were made.

**Owner disposition (2026-12-11):** Following review of this report and the roadmap evidence, the owner explicitly approved B3.1–B3.6 as verified and authorized their roadmap status update. This is an owner approval based on the documented application-level verification; it does not claim that the owner personally reran the test suite. The known validation deferrals and scope limits in sections 9–10 remain in force.

---

## 2. Starting commit and branch

- The application verification was run from a branch created at the then-current `origin/main` commit `1ebe6ec9e2ac358bd21226e4b151e7464b0a444f`.
- The original verification branch, `batch3-application-verification`, was pushed with documentation-only commit `a8bbb95c39c297cb3749ab3e3b4a1a6ccedbfbf2`.
- The original report incorrectly said no commit was made and nothing was pushed. GitHub confirms the report-only commit and pushed branch; those statements are corrected in this revision.
- This closure branch, `batch3-owner-verification-closure`, is based on that report commit. It contains the corrected report and roadmap owner-sign-off updates only.
- No application code, tags or `main` branch were modified directly.

## 3. Application routes and workflows inspected

The following routes and screens were inspected through the running application (production bundle served by `vite preview` on port 4173):

| Route | Purpose | Batch 3 relevance |
|-------|---------|-------------------|
| `/` (Home) | Entry point; links to Projects and Import CSV | Project creation entry point |
| `/import` | CSV file import; stores original bytes and creates dataset version v1 | B3.1 source-file storage entry point |
| `/clean` | Cleaning workspace (preview + apply operations) | Cleaning runs in-session; version creation via `createDatasetVersion` is **B4.3**, not yet connected |
| `/projects` | ProjectsPage: create, rename, archive, restore, delete projects | B3.1 project CRUD; B3.4 project lifecycle |
| `/projects/:projectId` | ProjectOverviewPage: view datasets/versions/activity, export/import backup, open saved versions, restore versions, branch versions, remove datasets | B3.1–B3.6 full surface |

The `src/ui/App.tsx` router confirms these are the only application routes. There is no Excel engine UI in Batch 3 (confirmed by roadmap and source inspection). The Batch 3 provenance implementation is engine-neutral and verified for the existing CSV project/version path. It does not yet carry Excel workbook, worksheet, cell or range references; those Excel-specific lineage fields are deferred to the Excel workbook model and worksheet adapter work in B5.1/B5.3/B5.5 and must be verified there before any Excel-lineage claim.

**Important boundary finding:** Batch 3 supplies the storage, versioning, provenance, and backup foundation. Batch 4.1–4.3 are responsible for integrating the ordinary CSV import and cleaning workflow with persistent projects and dataset versions. The cleaning workspace (`/clean`) operates in-session; applying cleaning steps does **not** persist a dataset version until B4.3 connects `createDatasetVersion()`. This was confirmed by inspecting `CleaningWorkspace.tsx` (operations are applied in-session via `applyOperations`, no call to the project repository) and `ImportPage.tsx` (import calls `repository.addImportedDataset` but there is no post-cleaning version creation in the UI flow). This limitation is explicitly recorded below.

---

## 4. B3.1–B3.6 verification matrix

| Task | Roadmap status | UI-tested? | Result | Key evidence |
|------|---------------|------------|--------|--------------|
| **B3.1** Immutable source-file storage | `[x]` (owner approved 2026-12-11) | Yes (UI + unit) | VERIFIED | `e2e/projects.spec.ts` tests 2, 960, 1002; unit tests `tests/core/projects/repository.test.ts`, `hash.test.ts`, `model.test.ts` |
| **B3.2** Dataset version model | `[x]` (owner approved 2026-12-11) | Yes (UI + unit) | VERIFIED | `e2e/projects.spec.ts` tests 537, 654, 820; unit tests `model.test.ts`, `provenance.test.ts` |
| **B3.3** Transformation provenance & lineage | `[x]` (owner approved; CSV/generic version lineage) | Yes (UI + unit) | VERIFIED within Batch 3 scope | `e2e/projects.spec.ts` tests 654, 820; `provenance.test.ts`; UI shows ordered operation log with redacted params. Excel workbook/sheet/cell-specific lineage is explicitly deferred to the Excel engine work in B5/B6. |
| **B3.4** Autosave & safe project reopening | `[x]` (owner approved 2026-12-11) | Yes (UI + unit) | VERIFIED | `e2e/projects.spec.ts` tests 11, 345, 355, 1048; unit tests `repository-errors.test.ts` |
| **B3.5** Version comparison & restoration | `[x]` (owner approved 2026-12-11) | Yes (UI + unit) | VERIFIED | `e2e/projects.spec.ts` tests 537, 654; UI version history with compare metadata |
| **B3.6** Local project backup & restore | `[x]` (owner approved 2026-12-11) | Yes (UI + unit) | VERIFIED | `e2e/projects.spec.ts` tests 918, 1002; unit tests `backup.test.ts` |

All 17 e2e project tests pass through the actual UI. All 952 unit tests pass, including 71 test files covering the project model, repository, backup, hash, and provenance code directly.

---

## 5. Actual UI tests vs harness-only tests

**All B3.1–B3.6 scenarios were tested through the actual UI.** No harness-only tests were needed. The e2e suite (`e2e/projects.spec.ts`, 17 tests) exercises the real running application:

- **B3.1:** Project creation, source-file storage, SHA-256 integrity, duplicate imports as distinct records, project deletion removing only that project's records, project isolation between projects
- **B3.2:** Dataset version creation, version numbers, parent/source references, lazy migration of legacy records, version persistence across reload
- **B3.3:** Ordered operation log with parameters, software/schema versions, key-based redaction (secret keys), UI display of provenance with expandable operation details
- **B3.4:** Transactional writes with rollback on failure, quota-exceeded handling, interrupted-write abort, reload recovery, unapproved previews not committed
- **B3.5:** Restore-as-new-version (creates new version, doesn't destroy newer work), branch independence, parent/restore references, version graph cycle detection, UI confirmation dialogs
- **B3.6:** Backup export/import as separate project, manifest validation, payload SHA-256 integrity, duplicate ID rejection, corrupted backup rejection, atomic restore (failed import leaves no partial records)

Additional unit-level coverage (881 tests total across the verification, including 952 after all files) exercises the domain model directly: `repository.test.ts`, `backup.test.ts`, `hash.test.ts`, `model.test.ts`, `provenance.test.ts`, `repository-errors.test.ts`, `read-file.test.ts`, `contract.test.ts`, `detect-format.test.ts`.

---

## 6. Exact test results

**Unit tests (Vitest):** 952 passed / 71 files / 0 failed / 0 skipped  
**E2E (Playwright Chromium):** 154 passed / 0 failed / 0 skipped  
   - Of which Batch 3 project tests: 17 passed / 0 failed

**Verification gate summary:**

| Command | Result |
|---------|--------|
| `npm run typecheck` | PASS |
| `npm run lint` | PASS |
| `npm run test` | 952 passed / 71 files |
| `npm run build` | PASS |
| `npm run check:scope` | PASS (81 files, 0 banned patterns) |
| `npm run check:dist` | PASS (0 findings) |
| `npm run dev:check` | PASS (HTTP 200) |
| `npm run test:e2e` | 154 passed |

---

## 7. Defects and remediation

**No defects were found during this verification.** All application-level scenarios behave as documented.

PR #18 (already merged into this commit) had previously corrected seven findings with regression tests:

1. Project resource indexes could duplicate one ID and omit another — fixed: uniqueness + exact set equality validation for both project indexes; duplicate activity IDs rejected before restore.
2. Activity could retain invalid dataset reference in untrusted backup — fixed: reject imported manifests with foreign/missing activity dataset IDs; export preserves stale activity with dataset link normalized to null.
3. Restore-reference cycles not in version-cycle validation — fixed: cycle detection now follows both `parentVersionId` and `restoredFromVersionId`.
4. Branching recorded as a restore — fixed: branch creation leaves `restoredFromVersionId` null; restore-as-new-version populates it.
5. Version/source relationships not fully constrained — fixed: version source must match owning dataset's source; duplicate per-dataset version numbers rejected; current-version pointer must agree with highest recorded version.
6. Version provenance not sufficiently visible — fixed: version history shows parent version, branch/restore references, expandable operation details with redacted parameters.
7. Untrusted backup provenance could bypass redaction — fixed: bounded JSON parsing, depth limit, key-based redaction applied on both export and import.

All seven have regression tests that pass. No new defects were introduced or found in this verification.

---

## 8. Screenshots/traces and evidence locations

No screenshots or Playwright traces were captured during this verification (Playwright trace/video/screenshot are disabled in `playwright.config.ts` by design). Evidence is instead captured in:

| Evidence | Location |
|----------|----------|
| Unit test results | `tests/core/projects/` (model, backup, hash, provenance, repository-errors), `tests/core/import/` (detect-format, read-file), `tests/core/contract.test.ts` |
| E2E project tests | `e2e/projects.spec.ts` (17 tests) |
| Batch 3 source implementation | `src/core/projects/model.ts`, `repository.ts`, `backup.ts`, `hash.ts` |
| Batch 3 UI | `src/ui/projects/ProjectStoreProvider.tsx`, `project-store-context.ts`, `ProjectOverviewPage.tsx`, `ProjectsPage.tsx` |
| Batch 3 audit record | `docs/BATCH-3-AUDIT-REMEDIATION.md` |
| Roadmap statuses | `docs/DEVELOPMENT-ROADMAP.md` (Batch 3 section, lines 402–480) |

---

## 9. Unperformed tests and reasons

The following limitations apply to the **Batch 3-specific verification run** on its recorded base commit. They are not a statement that the later Batch 2 owner-verification checks were also unperformed: the Batch 2 report separately records real browser quota exhaustion and forced Chromium process-kill/restart recovery.

| Test | Reason |
|------|--------|
| Physical browser quota exhaustion during the B3-specific verification run | Not induced in that run; quota/error mapping and transaction-abort/rollback were tested instead. The later Batch 2 owner-verification report records a genuine browser-enforced quota-exhaustion test. |
| Forced process-kill/restart during the B3-specific verification run | Not induced in that run; reload/reopen recovery was tested. The later Batch 2 owner-verification report records an actual Chromium process kill during an in-flight IndexedDB transaction and restart of the same persistent profile. |
| Provenance redaction as general PII detector | Redaction is explicitly key-name based (password, secret, token, apiKey, authorization, credential, privateKey), not a general PII detector. Documented as a known limit. |
| Cell-by-cell version diff | Version comparison is metadata-level only, as documented in the roadmap. |
| Automatic version pruning | Version retention is explicit; no automatic pruning. Documented as a known limit. |
| OPFS, cloud sync, deployment, release | Outside Batch 3 scope; no new dependencies added. |

---

## 10. Remaining Batch 4 dependencies

Batch 3 supplies the persistence foundation, but **Batch 4 is required to connect the ordinary CSV cleaning workflow to it**. As confirmed by inspecting `CleaningWorkspace.tsx` and `ImportPage.tsx`:

- Applying cleaning steps in `/clean` operates in-session via `applyOperations`; it does **not** call `repository.createDatasetVersion()`.
- Importing a CSV calls `repository.addImportedDataset` (creates dataset version v1), but there is no post-cleaning version creation in the UI flow.

The following Batch 4 tasks must be completed before cleaned results persist through projects:

| Batch 4 task | Status (2026-12-12) | Current evidence |
|--------------|--------------------|-----------------|
| B4.1 — Route CSV import into selected project | OWNER VERIFIED / COMPLETED | Project-scoped import, original Blob/hash and initial v1 persistence; owner accepted 2026-12-12. See the B4.1 section in `docs/DEVELOPMENT-ROADMAP.md` and `docs/verification/batch-4-owner-acceptance/BATCH-4-OWNER-ACCEPTANCE-REPORT.md`. |
| B4.2 — Reopen persisted CSV dataset | OWNER VERIFIED / COMPLETED | Source-reference and snapshot reopening, hash checks and import-settings restoration; owner accepted 2026-12-12. See the B4.2 section in `docs/DEVELOPMENT-ROADMAP.md` and the acceptance report. |
| B4.3 — Adapt cleaning operations to create dataset versions | OWNER VERIFIED / COMPLETED | Explicit save-as-version flow, lineage and source preservation; see `docs/B4.3-CLEANING-VERSION-INTEGRATION.md`. |
| B4.4 — Integrate saved CSV recipes with projects | OWNER VERIFIED / COMPLETED | Project-scoped recipes, replay into project datasets and backup compatibility; owner accepted 2026-12-12. See `docs/B4.4-RECIPE-PROJECT-INTEGRATION.md` and the acceptance report. |
| B4.5 — Verify CSV export and original download in project context | OWNER VERIFIED / COMPLETED | Byte-level original downloads and cleaned CSV defaults in project context; owner accepted 2026-12-12. See `docs/B4.5-PROJECT-CSV-EXPORT-VERIFICATION.md` and the acceptance report. |

**All five Batch 4 tasks are owner-verified as of 2026-12-12.** Batch 4 is complete. The authoritative task status and exit record are maintained in `docs/DEVELOPMENT-ROADMAP.md`; the permanent manual evidence is in `docs/verification/batch-4-owner-acceptance/`.

---

## 11. Commit/branch details

| Item | Value |
|------|-------|
| Original verification branch | `batch3-application-verification` |
| Original report commit | `a8bbb95c39c297cb3749ab3e3b4a1a6ccedbfbf2` |
| Closure branch | `batch3-owner-verification-closure` |
| Verification base | `1ebe6ec9e2ac358bd21226e4b151e7464b0a444f` |
| Closure commits | Documentation-only report correction and roadmap status/sign-off update |
| Application code changes | None |
| Direct changes to `main` | None |

The original verification branch was pushed. The earlier statements claiming that no commit was made and nothing was pushed were inaccurate and are replaced by the verified history above.

## 12. Owner disposition and remaining gate

1. **B3.1–B3.6 owner verification: APPROVED (2026-12-11).** The owner reviewed this report and explicitly authorized the six roadmap status changes. The approval is based on the documented application-level evidence; it does not claim the owner personally reran the tests.
2. **Batch 2 and Batch 3 owner verification are complete.** B2.1–B2.6 are owner-verified in `docs/BATCH-2-OWNER-VERIFICATION.md`; B3.1–B3.6 are owner-approved in this report. The former Batch 2 validation deferrals were executed and documented, with manual screen-reader review still outstanding and not claimed.
3. **Cleaned results are now persisted through B4.3.** At the time of this Batch 3 verification, the cleaning workflow (`/clean`) operated in-session only and `createDatasetVersion()` was not called from the UI. B4.3 subsequently added the explicit save-as-version flow and is owner-verified. The cross-batch audit on merge commit `e521170a0d1365e344cea26190bc9e4b0b2d53af` is published in `docs/CROSS-BATCH-2-3-AUDIT.md`; exact-commit CI run `48868387063` passed. B4.1 and B4.2 were subsequently owner-verified on 2026-12-12; see `docs/verification/batch-4-owner-acceptance/BATCH-4-OWNER-ACCEPTANCE-REPORT.md`.

## Verification command results (full)

```
npm run typecheck        → PASS
npm run lint             → PASS
npm run test             → 952 passed / 71 files / 0 failed
npm run build            → PASS
npm run check:scope      → PASS (81 files, 0 banned patterns)
npm run check:dist       → PASS (0 findings)
npm run dev:check        → PASS (HTTP 200)
npm run test:e2e         → 154 passed / 0 failed
```

The application verification was run against `1ebe6ec9`; the later closure branch changes documentation only. No application code or tags were changed, and `main` was not modified directly.
