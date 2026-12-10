# Batch 0–2 audit and remediation

**Audit date:** 2026-12-10  
**Scope:** merged Batch 0/1 work on `main`, Batch 2 implementation and the PR branch, project lifecycle, import limits, IndexedDB behavior, tests, dependency lockfile, and roadmap evidence.

## Executive result

The audit found several implementation gaps that could be corrected without changing the approved product scope. Corrections are included in this branch and are not considered verified until this PR's CI passes.

Batch 0/1 corrections are already merged in PR #7 at merge commit `305f4d197bc920edb54cd0bc41d143b573692710`. Its final head `640326e302dcf0bd18184579314fc063a27fe101` passed CI run `48572390540` with 902 unit tests and 137/137 Playwright tests; post-merge CI `48574572699` passed.

The previous Batch 2 PR #8 is superseded by this audit-verification PR because the original PR's workflow queue became stuck behind a dependency-remediation run. PR #8 is to be closed only after this replacement PR passes.

## Findings and corrections

| Area | Finding | Correction |
|---|---|---|
| CSV import resource guard | The UI promised to reject files over 50 MiB before reading, but the file was first copied into an ArrayBuffer and rejected later. | Added a reusable pre-read size guard, invalid-size handling, read-error reporting, and protection against out-of-order asynchronous file selections. |
| IndexedDB connection lifecycle | A version-change event closed the connection while the repository continued caching the closed connection. | Stale connections now close and the old app tab is required to refresh; an older app version is not allowed to reopen a newer database version. |
| Blocked database opens | A blocked open could later succeed after its promise had already been rejected, leaking a connection. | Late success closes the connection instead of leaving it open. |
| Transaction failures | Transaction-completion rejection could be unobserved when an earlier request or validation error exited the operation. | The completion promise is observed immediately while still propagating failures to callers that await it. |
| Stored references | Some source/dataset/parent checks trusted unchecked casts rather than validating stored records. | Source-file and dataset references are parsed and checked before they are used or removed. |
| Activity ordering | Events created in the same millisecond could be returned in arbitrary order. | Added a backward-compatible per-project sequence number and deterministic ordering. |
| Activity navigation | Removed datasets could retain dead links in the activity feed. | Only extant dataset references are linked. |
| Project navigation | The home screen lacked recent-project navigation. | Added links to the three most recently updated active projects. |
| Archive behavior | Overview-page archiving did not refresh the activity feed, and archived projects still exposed an import link. | Archive refreshes activity immediately; archived projects no longer offer project import. |
| Project lifecycle verification | Cross-project isolation, deletion cascade, archive behavior, activity privacy/order and stale-tab behavior lacked focused E2E coverage. | Added Playwright coverage for those behaviors and retained the parent/child orphan-prevention test. |

## Dependency security

The npm audit remediation pass updated 25 lockfile package entries, including ESLint, TypeScript-ESLint, minimatch, brace-expansion and cross-spawn. A follow-up dependency update moves PapaParse and Vite to patched compatible releases and applies an Undici override. The CI workflow regenerates the lockfile, prints the resulting dependency resolution, runs `npm audit --audit-level=low`, and then installs/tests that resolution.

**Do not treat the dependency work as complete until CI reports a clean audit.** If npm still reports advisories, the exact package, severity, fix availability and remaining remediation must be recorded here before merge.

## Historical evidence reconciliation

- The original B0.5 recovery report is a historical snapshot (852 unit tests, 136/137 E2E), not the current Batch 0/1 baseline. The final B0.3 baseline is 902 unit tests and 137/137 E2E on PR #7's final head.
- PR #7 is merged; PR #8 is open and superseded by this branch pending CI.
- The earlier phase branches were checked against `main`; they contain no unique commits ahead of `main` and do not represent unmerged work.
- Batch 1's shared `DatasetView` / `ColumnKind` types exist in `src/core/types.ts`; no Excel engine or production Excel parser was added in Batch 1.
- IndexedDB approval remains bounded to project metadata, dataset references, project activity and original uploaded-file Blobs. OPFS and large dataset/version payload storage are not approved by that decision.

## Known limitations retained intentionally

- Actual browser quota exhaustion, interrupted-write/restart recovery and large-file performance benchmarking remain required before expanding persistence to large dataset/version payloads.
- Live cross-tab synchronization is not implemented; an older app tab must refresh after a database schema upgrade.
- The original CSV `NotReadableError` root cause remains unproven; no unsupported root-cause claim is made.
- The Excel parser/library decision remains conditional on B1.4's distribution-guard output, valid-workbook security probes, fidelity review and supported-browser floor. This branch does not silently approve or add a production Excel parser.
- No deployment, release, OPFS adoption or changes to owner-controlled product/behavior documents are included.

## Owner progression authorization

On 2026-12-10 the owner explicitly instructed that, after this cross-batch audit and remediation, work should begin on Batch 3 and continue through Batch 5. This authorizes progression but does not let the assistant mark tasks owner-verified. Roadmap statuses remain `[P]` or `[~]` until the owner verifies them.
