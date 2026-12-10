# Batch 3 audit and remediation record

**Date:** 2026-12-11  
**Repository:** `john-nelsongreat/tabelform`  
**Disposition:** Batch 3 implementation merged in PR #15; follow-up audit hardening is under PR #18.

## Baseline and verification

PR #15 merged as commit `5d87a4ae56ea8e880e5039c8fccc932613ccf85c`. The merged tree is the tested implementation from PR head `e24840258177ed67cf118e4b8a3ef838f8b471af`.

GitHub Actions run [48668253394](https://github.com/john-nelsongreat/tabelform/actions/runs/48668253394) passed on that exact PR head:
- 940 unit tests across 71 test files.
- 154 Playwright tests.
- Dependency security audit: zero reported vulnerabilities.
- Typecheck, lint, production build, scope guard, distribution guard and development-server smoke test.
- Chromium E2E job completed successfully.

These results verify the merged baseline, not the later PR #18 changes. PR #18 requires fresh CI and independent code/security review on its final head.

## Additional findings and corrections in PR #18

### 1. Project resource indexes could duplicate one ID and omit another

The backup validator compared index-array lengths to resource counts but did not prove set equality or uniqueness within the project's `datasetIds` and `sourceFileIds`. A manifest could repeat one valid ID and omit another while preserving the same length.

**Correction:** Validate uniqueness and exact set equality for both project indexes, and reject duplicate activity IDs before restore can attempt conflicting primary-key writes. Regression tests cover duplicate-and-omit indexes and duplicate activity IDs.

### 2. Activity could retain an invalid dataset reference in an untrusted backup

The backup parser validated the activity's project ID but did not validate a non-null activity dataset ID against the datasets in the backup.

**Correction:** Reject imported manifests with foreign or missing activity dataset references. During export, preserve historical activity whose dataset has since been removed, but normalize only that stale dataset link to null. Tests cover both behaviors.

### 3. Restore-reference cycles were not included in version-cycle validation

Cycle detection followed `parentVersionId` but not `restoredFromVersionId`.

**Correction:** Validate both reference edges during graph traversal. Added a regression case that creates a cycle through a restored-from reference.

### 4. Branching was recorded as a restore

A branch already records its source through `parentVersionId` and its parent dataset. Setting `restoredFromVersionId` as well incorrectly represented branching as a restore.

**Correction:** Branch creation now leaves `restoredFromVersionId` null. Restore-as-new-version continues to populate that field. E2E and backup tests assert the distinction.

### 5. Version/source relationships and current-version metadata were not fully constrained

A backup could point a version at a different source file within the same project, even if the duplicate source had identical bytes. It could also contain duplicate version numbers for one dataset or a dataset whose current-version pointer referenced a version number different from the dataset's recorded version.

**Correction:** Require every version's source reference to match its owning dataset's source, reject duplicate per-dataset version numbers, and require the current-version pointer and dataset version number to agree with the highest recorded version. Regression tests cover all three cases.

### 6. Version provenance was stored but not sufficiently visible

The version history exposed only the number of recorded operations, making it difficult to inspect lineage and operation metadata.

**Correction:** Version history now shows parent version, branch/restore references and expandable operation details, including the redacted parameters and software/schema versions. E2E coverage verifies the visible provenance.

### 7. Untrusted backup provenance could bypass operation-parameter redaction



The normal version-write path redacts common secret-bearing parameter keys, but the backup manifest schema originally accepted arbitrary JSON strings for operation parameters. A crafted backup could therefore reintroduce values such as API tokens into the version history UI.



**Correction:** Apply the same bounded JSON parsing, depth limit and key-based redaction when backup manifests are exported and imported. Regression tests verify that secret-bearing keys are redacted in both directions.

## Existing Batch 3 capabilities retained

- Immutable source Blob storage and SHA-256 checks.
- Legacy source migration with recorded-size validation.
- Snapshot-backed dataset versions and stale-parent conflict detection.
- Ordered, bounded provenance with secret-key redaction.
- Snapshot reopen independent of the original source Blob.
- Restore-as-new-version and independent dataset branching.
- Bounded local project backup/restore with manifest validation, payload integrity checks and ID remapping.

## Explicit boundaries and deferred work

- B4.3 remains responsible for connecting approved CSV cleaning results to `createDatasetVersion()`. The API foundation does not mean that ordinary cleaning sessions are already persisted.
- Excel source bytes and engine/source references are preserved. No production Excel parser, sheet-level workbook model or Excel workspace is added in Batch 3.
- Version comparison is metadata-level, not a cell-by-cell diff.
- Version retention is explicit: versions remain while the dataset exists; removing a dataset removes its versions but keeps the original source Blob in the project; deleting the project removes all project sources. There is no automatic version pruning.
- Provenance redaction is key-name based, not a general PII detector. Callers must store operation settings only, never raw row values or secrets under innocuous keys; the Batch 4.3 integration must preserve that rule.
- No new dependencies, OPFS, cloud sync, deployment or release are included.

## Final verification and owner authorization

**Status:** Batch 3 implementation and remediation have passed the recorded CI checks. Owner application-level verification remains pending.

- **PR #15:** Merged Batch 3 versioning, recovery and backup foundation.
- **PR #18 final code head:** a084309616becadd8a8c78cbf6c34e17264311ec.
- **CI run:** 48672671011 passed on that exact head.
- **Unit tests:** 952 passed across 71 test files.
- **Browser tests:** 154/154 Playwright tests passed.
- **Security/dependency checks:** dependency audit reported 0 vulnerabilities; backup input has bounded size/manifest/resource limits, SHA-256 verification, graph/relationship checks, ID remapping and provenance redaction on both export and import.
- **Other checks:** typecheck, lint, production build, scope guard, dist guard and dev-server smoke passed.

The user authorized clearing the progression/approval gate and continuing through Batch 5 on 2026-12-10. That authorization does not equal task-level owner verification or sign-off without application-level checks. B3.1–B3.6 therefore remain `[P]` (implemented, awaiting owner verification). An earlier documentation update incorrectly interpreted the implementation authorization as owner sign-off; this correction removes that unsupported claim.

The independent Codex review request returned an "Unknown error"; no successful Codex review is claimed. A manual source review was performed across the backup parser, repository transactions, version graph validation, source/snapshot integrity and provenance UI.

### Accepted validation limits

- Actual browser quota exhaustion and forced process-kill/restart during an in-flight IndexedDB write were not physically induced. Quota/error mapping, simulated transaction abort/rollback and reload recovery are covered.
- Provenance redaction is key-name based, not a general PII detector. Operation parameters must contain settings only, never raw row values or secrets under innocuous keys.
- Version retention is explicit: versions remain while their dataset exists; unlinking a dataset removes its versions but retains the original source Blob in the project; deleting the project removes project sources. There is no automatic pruning.
- Version comparison is metadata-level, not a cell-by-cell diff.
- B4.3 remains responsible for connecting approved CSV cleaning results to the version API. Excel workbook parsing/sheet-level metadata, OPFS, cloud sync, deployment and release are outside Batch 3.