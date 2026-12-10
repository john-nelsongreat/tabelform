# Batch 0/1 owner gate approval and accepted deferrals

**Approval date:** 2026-12-10  
**Repository:** `john-nelsongreat/tabelform`  
**Owner instruction:** The owner explicitly approved progression from Batch 0/1 to Batch 2, authorized merging the Batch 0/1 correction PR, and authorized beginning Batch 2.

## Integration

- PR #7: [Batch 0/1 review corrections](https://github.com/john-nelsongreat/tabelform/pull/7)
- Merge commit: `305f4d197bc920edb54cd0bc41d143b573692710`
- Final PR-head CI: run `48572390540` succeeded on the final PR head before merge.
- Batch 2 implementation branch: `batch2-project-foundation`
- Batch 2 implementation PR: [PR #8](https://github.com/john-nelsongreat/tabelform/pull/8)

## What the owner approved

1. Accept the Batch 0/1 work as the progression gate for Batch 2.
2. Merge PR #7 and start Batch 2.
3. Use IndexedDB for Batch 2 project metadata, source-file references, project activity and original source-file Blob storage. The owner explicitly reconfirmed this technology choice on 2026-12-10 after reviewing the bounded scope. OPFS remains excluded.
4. Carry the remaining research conditions forward to the batches that depend on them instead of blocking the project foundation.

This is a bounded progression approval. It is not blanket approval for future feature batches, production Excel parsing, new Excel dependencies, cloud services, connectors, deployment or release.

## Accepted deferrals and continuing restrictions

| Item | Disposition | Still required before |
|---|---|---|
| B0.3 original `NotReadableError` root cause | Root cause remains unproven; accepted as non-blocking for Batch 2. Keep the uncertainty in the risk register; do not claim a cause was established. | Reopening the baseline/storage diagnosis if the failure recurs or before a claim that the issue is resolved |
| B1.2 engine-level contract conformance | Contract/type tests exist; actual engine conformance is deferred until the relevant engines exist. | CSV/Excel engine integration |
| B1.3 full-path detection coverage | Content detection and structural ZIP tests exist; end-to-end XLSX routing is deferred. | Excel import work |
| B1.4 Route B / Excel fidelity | `read-excel-file` remains a conditional feasibility candidate only. Valid-workbook security probes, fidelity review, browser floor, dist-guard findings and Excel scope conditions remain open. No production dependency or parser is approved. | Batch 5/6 Excel implementation |
| B1.5 persistence evidence | IndexedDB is approved for Batch 2 project records and original source Blobs. Large-file benchmarks, quota/corruption recovery, interrupted-write, multi-tab, backup/restore and OPFS evidence remain open. OPFS is not approved. | B2.2 completion and later large-dataset/version storage |
| B1.6 analytics/visualization | Deterministic local analytics direction may guide research; chart accessibility is still open and no production chart library is approved. | Batch 9/10 implementation and dashboard finalization |
| B1.7 ADR set | Owner authorizes progression with the above conditional/accepted statuses; do not relabel unresolved ADRs as fully accepted. | Each dependent implementation gate |

## Status-register rule

This approval records the owner-approved progression gate. It does **not** automatically change every B0/B1 task to `[x]`. Keep task status evidence-based:

- `[P]` implemented and awaiting owner verification;
- `[~]` in progress where required evidence or implementation remains incomplete;
- `[x]` only after the owner verifies the specific task.

## Batch 2 boundary

Batch 2 may implement the persistent project foundation and multi-dataset project workspace. Preserve the existing CSV workflow, keep project metadata separate from dataset contents, and preserve original source bytes.

**Historical gate clarification:** The final sentence in the original approval ("do not start Batch 3 until Batch 2 has passed its exit criteria and owner verification") described the default gate before the later owner authorization below. It is superseded for this explicitly authorized cross-batch progression by the later instruction and the technical start gate recorded in `docs/DEVELOPMENT-ROADMAP.md` and `docs/BATCH-0-2-AUDIT-REMEDIATION.md`. Batch 3 may proceed only after the Batch 2 remediation is merged, a cross-batch audit is published against the exact merged commit with no unresolved blocking findings, and fresh CI/security checks pass. This sequencing authorization does not change task-level `[P]` statuses to owner-verified `[x]`; those still require explicit owner verification.


## Additional owner authorization — cross-batch audit and progression (2026-12-10)

The owner explicitly authorized clearing the remaining progression/approval gates and continuing implementation through Batch 5. This supersedes any earlier default requirement for a new owner approval at each batch boundary, subject to the technical hard gates, CI/security checks and documented scope restrictions. It does not mark individual tasks owner-verified and does not permit changing `[P]`/`[~]` to `[x]` without task-specific owner verification.

The authorization does not override these continuing boundaries:
- The owner-controlled behavior and product brief documents remain untouched.
- No deployment, release, GitHub account/security-setting changes, or Batch 6+ work.
- The Excel production dependency remains conditional until B1.4's distribution-guard output, valid-workbook security probes, fidelity review and supported-browser floor are resolved. Batch 5 must not silently adopt `read-excel-file` before that gate is satisfied.
- OPFS remains unapproved; IndexedDB approval remains limited to the previously stated scope until Batch 3 evidence and owner review.
