# Batch 5 and Batch 6 — status reconciliation and owner-verification register

**Audit baseline:** `main` at `9af1cb2c9c33a44afe3dfcb129c2a639d9f93a74`; B6.6 preservation branch at `e9c0a726c65c4a535e6ca889f76969993aa66d0e`.

**Purpose:** Reconcile roadmap status with merged PRs, implementation records, exact-head CI and the explicit owner-approved writer boundary. This is a technical evidence audit; it does not fabricate a manual owner walkthrough.

## 1. Batch 5 reconciliation

| Task | Repository evidence | Correct technical status | Owner verification |
|---|---|---|---|
| B5.1 | Domain model and architecture tests; implementation docs | Implemented | Manual product acceptance not recorded in the current evidence reviewed |
| B5.2 | Full archive preflight, CRC/size/DTD checks and security fixtures | Implemented | Manual product acceptance not recorded |
| B5.3 | OOXML metadata reader; fidelity records; real-workbook tests | Implemented | Manual product acceptance not recorded |
| B5.4 | PR #36 merged as `2c499bfd726f86539e95dd86e70ed7165bfef86e`; 1,073 unit tests and 198 Chromium E2E passed on the documented head | Implemented | Manual product acceptance not recorded |
| B5.5 | PR #39 merged as `6e2b4da13c99e168c1ff79e653c30c90c7a06914`; hardened DatasetView contract; exact-head CI run 49262380217 passed | Implemented | PR explicitly said pending owner acceptance; manual product acceptance not recorded |
| B5.6 | PR #41 merged as `ed7279f63c28c35aea5c8e8ce93295e98d99b4d2`; IndexedDB v4 workbook store, reopen, backup v3 and migration compatibility documented in `docs/B5.6-WORKBOOK-PERSISTENCE.md` | Implemented; roadmap's `[ ] NOT STARTED` is stale | Manual project import/reopen/backup acceptance not recorded in the current evidence reviewed |

**Correction:** B5.6 is not unstarted. PR #41 is merged and its implementation record documents persistence, reopen, backup/restore and CI evidence. The roadmap status must be corrected to implemented-awaiting-owner-verification, not left as not started.

## 2. Batch 6 reconciliation

| Task | Repository evidence | Correct technical status | Owner verification |
|---|---|---|---|
| B6.1 | PR implementation and `docs/B6.1-WORKSHEET-OPERATIONS.md` | Implemented | Awaiting owner walkthrough |
| B6.2 | `docs/B6.2-MISSING-VALUES-DUPLICATES.md`; formula/empty-string indexes and operation tests | Implemented | Awaiting owner walkthrough |
| B6.3 | `docs/B6.3-TYPE-VALUE-CONVERSIONS.md`; locale/precision/date/boolean tests | Implemented | Awaiting owner walkthrough |
| B6.4 | `docs/B6.4-TEXT-CONDITIONAL-TRANSFORMATIONS.md`; Unicode, conditional and split/combine tests | Implemented | Awaiting owner walkthrough |
| B6.5 | PR #48 merged as `bc30977d3cad85b11066a6038b60c0fc1ac33de2`; preview/confirm/history/undo/redo tests; exact-head CI run 49540551321 passed | Implemented; history remains session-only and previews execute on the main thread | Awaiting owner walkthrough |
| B6.6 | New-workbook writer adapter was implemented separately; existing-workbook preservation research/prototype is on PR #80, exact head `e9c0a726c65c4a535e6ca889f76969993aa66d0e`; dedicated B6.6 and ordinary CI passed per exact-head run evidence | Research and isolated preservation prototype complete; production existing-workbook export integration is not approved or enabled | Owner's prior instruction keeps PR #80 draft/unmerged and write-back disabled |
| B6.7 | PR #81, branch `batch6-7-workbook-integrity-corpus`; exact head `2a9f28c1fed30b9e59484f5dd4b44825a77f49b8`; CI run 50429135614 passed full unit suite, build, guards, Chromium E2E 198/198, and independent 500,000-row XLSX Worker/OpenPyXL verification | Implemented; exact-head technical verification passed | Awaiting owner acceptance |

**B6.6 distinction:** The completed B6.6 work is the writer research, architecture, isolated preservation implementation and verification milestone. It is not a production XLSX export release. PR #80 remains Draft and unmerged; production existing-workbook write-back remains disabled. The original roadmap wording that describes B6.6 as a user-facing export implementation must not be used to imply that such a feature is available.

## 3. B6.7 corpus reuse and new coverage

The 38-file pinned corpus already has source commits, licenses, byte lengths, SHA-256 hashes, feature labels, inspect/refuse expectations and two quarantined files. CI already downloads and verifies it before the test suite. Duplicating those binaries would add unnecessary repository weight.

B6.7 adds a dedicated test for:
- manifest provenance and path integrity;
- exact bytes/hash before inspection;
- source-byte immutability;
- expected inspect/refuse outcomes;
- OPC required parts and unique worksheet/package identities;
- complete fidelity-record inventory;
- feature labels tied to actual OOXML part evidence;
- 1904 date system, hidden worksheets and tables;
- quarantine separation.

The B6.7 test and report are on branch `batch6-7-workbook-integrity-corpus`. Exact-head CI passed on `2a9f28c1fed30b9e59484f5dd4b44825a77f49b8` (run 50429135614). The corpus test asserts all 20 fidelity categories, feature-specific OOXML evidence, source-byte immutability and explicit quarantine. B6.7 is technically implemented and awaits owner acceptance.

## 4. Owner-verification boundary

Automated CI, merged PRs, source review and corpus checks establish technical evidence. They do not prove that the product owner manually used the application.

The owner walkthrough still required for Batch 5:
1. Import a workbook containing multiple sheets, including hidden/very-hidden sheets.
2. Select separate sheets and verify independent previews/header rows.
3. Save the workbook into a project, reload the browser and reopen it.
4. Verify selected sheets/header rows restore, original source hash remains unchanged, and workbook/project backup restore retains workbook relationships.

The owner walkthrough still required for Batch 6:
1. Exercise row/column selection, removal, rename and reorder.
2. Exercise blank/empty-string/whitespace handling and duplicate policies.
3. Exercise explicit numeric/date/boolean/identifier conversions, including leading zeros and invalid-value policy.
4. Exercise text normalization, find/replace, conditional rules, split and combine.
5. Verify preview is separate from the active projection until Apply; test cancel, undo, redo and redo-branch truncation.
6. Confirm source workbook bytes and formulas remain unchanged. Do not attempt production write-back through PR #80.

Do not record these as owner-verified until the owner reports the walkthrough complete. The remaining owner session can be consolidated into one browser session; Excel desktop testing is only required if a production export route is separately approved.

## 5. Batch closure rule

Batch 5 can be technically closed after the B5.1–B5.6 owner walkthrough and the B5.6 status correction are recorded.

Batch 6 can be closed for the cleaning/integrity milestone after B6.1–B6.5 owner walkthrough, B6.7 exact-head CI and owner acceptance. B6.6 is recorded as a completed isolated research/prototype milestone, with production integration explicitly held outside this closure. This closure must not claim user-facing existing-workbook export or write-back.

## 6. Safety and release boundaries

- PR #80 remains Draft and unmerged.
- No production existing-workbook write-back or export route is enabled by this reconciliation.
- No writer feature is claimed for unsupported workbook content.
- Original XLSX source bytes remain immutable.
- No deployment, release or tag is authorized by this report.

---

## Current owner-acceptance and closure addendum — 2026-12-21

This addendum supersedes the historical pending-owner-verification labels in the original audit tables above. The tables are retained as the audit snapshot from their original baseline; they are not the current status register.

### Batch 5 — CLOSED / OWNER ACCEPTED

The owner confirms the combined Batch 5–6 walkthrough was accepted. B5.1–B5.6 are closed. The B5.6 reopen-workbook defect discovered during the walkthrough was fixed in PR #83, merged as `2ecd005b2b8a02978cac655cef0e6e45d160b4f7`; the follow-up verification recorded 9/9 reopen checks passing. The original source-workbook immutability guarantee remains unchanged.

### Batch 6 — CLOSED / OWNER ACCEPTED, WITH B6.6 PRODUCTION EXCEPTION

B6.1–B6.5 and B6.7 are accepted and closed. B6.6's isolated preservation writer is implemented, verified and merged through PR #80 as `58976584ea81d0c70b34c1e040529cca8385554c`. Dedicated verification run `50606606211` passed all four jobs and ordinary CI run `50606606212` passed.

**B6.6 is not abandoned or permanently deferred.** Its production-readiness/integration work is reopened as a separate active workstream to run alongside Batch 8. Production write-back remains disabled until the production UI/export/persistence integration, expanded workbook compatibility and physical-device Worker reliability gates are satisfied and the owner explicitly approves activation. Unsupported structures remain fail-closed.

### Batch 7 — CLOSED / OWNER ACCEPTED

The owner accepted Batch 7 following the actual Chromium walkthrough on `main` at `5a9215e06d97b6f6a3e8ec16342f2bfd6f24839f`. All seven areas and integrated scenarios A–D passed. The 38 Chromium screenshots, logs and 54-entry SHA-256 manifest were published in commit `f2714e6a08e7125c7d99724bcf783f8bdf385f2a`; the manifest had zero mismatches. Targeted Batch 7 tests passed 81/81. The full monolithic Vitest/jsdom navigation limitation remains documented and does not erase the actual browser walkthrough.

### Why the execution sequence was Batch 5 → Batch 6 → Batch 7

This follows the approved roadmap's dependency order:
1. Batch 5 built the independent Excel workbook model, safe inspection/preflight, worksheet extraction and project persistence.
2. Batch 6 built worksheet-scoped cleaning/transformation operations and workbook-integrity verification on top of that engine.
3. Batch 7 added shared profiling, measurable quality, issue detection, smart type/pattern detection, recommendations and the unified import/quality experience across CSV and Excel.

Batches 0–4 established the earlier architecture, persistence, CSV/project, lineage and cleaning foundations. The move into Batches 5–7 was the planned Excel-and-quality expansion sequence, not evidence that the earlier batches were skipped or left unfinished.

### B1.6 and Batch 8

B1.6 remains **IN PROGRESS**, not closed and not reopened. Its analytics/visualization research exists, but chart accessibility evaluation and repository-local reproducibility of the original research remain outstanding. It does not block Batch 8; it is a dependency to resolve before Batch 9's analytics engine.

Batch 8 is now the active workstream, beginning with B8.1. B6.6 production-readiness work runs in parallel as a separately scoped branch/PR and must not activate write-back prematurely.

### Superseded draft

Draft PR #84 is an outdated acceptance-record attempt based on the pre-B6.6-merge state. This addendum and the new consolidated closure record supersede its stale statements (including that PR #80 was unmerged).
