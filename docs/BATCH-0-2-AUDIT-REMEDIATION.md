# Batch 0–2 audit and remediation

**Audit date:** 2026-12-10  
**Scope:** merged Batch 0/1 work on `main`, Batch 2 implementation and the PR branch, project lifecycle, import limits, IndexedDB behavior, tests, dependency lockfile, and roadmap evidence.

## Executive result

The audit found several implementation gaps that could be corrected without changing the approved product scope. Corrections are included in this branch. Final verification passed on commit `a5b4674763a718734aa9bdd01693abe6012bdf43` in CI run `48605011280`.

Batch 0/1 corrections are already merged in PR #7 at merge commit `305f4d197bc920edb54cd0bc41d143b573692710`. Its final head `640326e302dcf0bd18184579314fc063a27fe101` passed CI run `48572390540` with 902 unit tests and 137/137 Playwright tests; post-merge CI `48574572699` passed.

The previous Batch 2 PR #8 is superseded by this audit-verification PR because the original PR's workflow queue became stuck behind a dependency-remediation run. PR #8 is to be closed only after this replacement PR passes.

## Findings and corrections

| Area | Finding | Correction |
|---|---|---|
| CSV import resource guard | The UI promised to reject files over 50 MiB before reading, but the file was first copied into an ArrayBuffer and rejected later. A file could also be replaced while its project save was pending. | Added a reusable pre-read size guard, invalid-size handling, read-error reporting, protection against out-of-order asynchronous file selections, and disabled replacement while saving. |
| IndexedDB connection lifecycle | A version-change event closed the connection while the repository continued caching the closed connection. | Stale connections now close and the old app tab is required to refresh; an older app version is not allowed to reopen a newer database version. |
| Blocked database opens | A blocked open could later succeed after its promise had already been rejected, leaking a connection. | Late success closes the connection instead of leaving it open. |
| Transaction failures | Transaction-completion rejection could be unobserved when an earlier request or validation error exited the operation; a queued write could otherwise commit despite a later repository-level failure. | The completion promise is observed immediately, and repository-level failures abort the active IndexedDB transaction. A browser test injects a late write failure and verifies atomic rollback. |
| Stored references | Some source/dataset/parent checks trusted unchecked casts rather than validating stored records. | Source-file and dataset references are parsed and checked before they are used or removed. |
| Activity ordering | Events created in the same millisecond could be returned in arbitrary order. | Added a backward-compatible per-project sequence number and deterministic ordering. |
| Activity navigation | Removed datasets could retain dead links in the activity feed. | Only extant dataset references are linked. |
| Project navigation | The home screen lacked recent-project navigation. | Added links to the three most recently updated active projects. |
| Archive behavior | Overview-page archiving did not refresh the activity feed, and archived projects still exposed an import link. | Archive refreshes activity immediately; archived projects no longer offer project import. |
| Project lifecycle verification | Cross-project isolation, deletion cascade, archive behavior, activity privacy/order, stale-tab behavior and atomic rollback lacked focused E2E coverage. | Added Playwright coverage for those behaviors, retained parent/child orphan prevention, and added rollback coverage after a queued write fails. |
| Project import race | A new file could be selected while the project save was in progress, or a failed replacement selection could leave the previous valid import actionable. | File selection is disabled during project save; import progress/errors now disable Continue to cleaning and are rechecked by the handler. |

## Dependency security

The remediation updated the committed lockfile, including ESLint/TypeScript-ESLint transitive packages, PapaParse, Vite and Undici. The final CI workflow is intentionally **read-only** with respect to dependency resolution: it runs `npm ci` against the committed lockfile, then `npm audit --audit-level=low`. It does not run `npm install` or `npm audit fix` during CI and does not mutate the lockfile.

**Verified result:** CI run [48605011280](https://github.com/john-nelsongreat/tabelform/actions/runs/48605011280) reported 0 vulnerabilities from both the `npm ci` audit and the explicit `npm audit --audit-level=low` step. The lockfile is reproducible and the audit gate remains enforced.

## Verification result

- Final audit branch CI: [48605011280](https://github.com/john-nelsongreat/tabelform/actions/runs/48605011280) — **SUCCESS** on `a5b4674763a718734aa9bdd01693abe6012bdf43`.
- Vitest: **68 test files passed**.
- Playwright: **148 passed**.
- Dependency audit: **0 vulnerabilities**.
- Typecheck, lint, build, scope guard, distribution guard, dev-server smoke and Chromium installation: all passed.
- CI runner is pinned to `ubuntu-24.04`. The earlier `ubuntu-latest` image had moved to an image whose apt repositories did not provide several Playwright font packages; the failure was environmental, not an application test failure.
- Earlier failures are retained: run `48602778465` had one archived-project locator timeout; run `48604052354` failed during Playwright system-dependency installation on the changing `ubuntu-latest` image. Both causes were corrected and the final run passed.

## Final verification

- Commit: `a5b4674763a718734aa9bdd01693abe6012bdf43`.
- CI run: `48605011280` — success.
- Unit tests: 68 files, 918 tests passed.
- Chromium Playwright: 148/148 passed.
- Dependency audit: 0 vulnerabilities.
- Typecheck, lint, build, scope guard, distribution guard and development-server smoke: passed.
- CI runner pinned to Ubuntu 24.04; checkout/setup actions updated to Node 24-compatible releases. Vite config import uses an explicit `.ts` extension.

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


## Follow-up review findings and closure corrections (2026-12-10)

A subsequent review of the final-verification PR identified two additional documentation/UX issues that were not included in the original 918-unit/148-E2E verification:

1. **Quota recovery guidance was ineffective.** The quota error suggested removing a dataset, but `removeDatasetReference` deliberately retains the original source Blob. The repository error now explains that unlinking a dataset does not reclaim its source file and directs the user to permanently delete an unused project from the Projects page. The existing delete flow explicitly confirms that all project files, datasets and activity will be deleted; the message also tells users to export needed work first. A focused unit assertion protects this guidance.
2. **Batch 3 start conditions were ambiguous.** The roadmap now states a single hard gate: Batch 3 implementation may begin only after the final Batch 2 remediation PR is merged, a fresh cross-batch audit is published against that exact merged commit with no unresolved blocking findings, and fresh CI/security checks pass. Prior owner sequencing authorization allows progression after those gates; it does not close Batch 2, merge a PR or convert `[P]` tasks to owner-verified `[x]`.

The original PRs #9 and #10 both referenced the same head commit `bf609fdb5268d4232f43863902ae44679bb53ce7` and both remained open at the time of this follow-up. They are not independent verification stages. This follow-up is isolated on `batch2-audit-closure` so the changes can receive a new, distinct CI run and review.

**Verification status for this follow-up:** Source and test changes are committed; fresh CI, dependency audit and independent review are pending. The historical 918-unit/148-Playwright/zero-vulnerability result remains attributed only to its original commit and CI run; it is not represented as evidence for this follow-up commit.


## Final Batch 2 audit closure — 2026-12-10

**Disposition:** The two findings raised by the final PR review are resolved, the remediation is merged, and fresh CI passed on the exact merge commit. No Batch 3/4/5 implementation has started.

### Finding closure

| Finding | Resolution | Verification |
|---|---|---|
| Quota recovery advice suggested removing a dataset even though the source Blob remains stored. | The quota error now explains that unlinking a dataset does not free its source file and directs users to permanently delete an unused project from the Projects page. The existing destructive confirmation states that all files, datasets and activity are deleted. The message instructs users to export anything they need first. | tests/core/projects/repository-errors.test.ts asserts the recovery explanation, project-deletion action and export warning. The full unit and E2E suites pass. |
| Batch 2 / Batch 3 sequencing language was ambiguous. | docs/DEVELOPMENT-ROADMAP.md now defines one hard start gate: Batch 2 remediation merged, cross-batch audit published against that commit, and fresh CI/security checks passed. Prior sequencing authorization does not itself close Batch 2 or owner-verify [P] tasks. | Roadmap text reviewed against the merged main branch and this closeout report. |

### Integration and final verification

- PR #11, Batch 2 — close final audit findings, merged to main.
- Exact merge commit: 7a6ea8948001e4009df76189d5715f23ce4c80b6.
- PR-head CI: https://github.com/john-nelsongreat/tabelform/actions/runs/48613486481 — success on 33d6d0b431e5601d5376ecb18b9119fcc38e6f3e.
- Post-merge CI: https://github.com/john-nelsongreat/tabelform/actions/runs/48614038966 — success on the exact merge commit 7a6ea8948001e4009df76189d5715f23ce4c80b6.
- Unit tests: 68 files / 920 tests passed.
- Playwright: 148/148 passed.
- Dependency audit: 0 vulnerabilities (both npm install audit and explicit npm audit --audit-level=low).
- Typecheck, lint, production build, scope guard, distribution guard, dev-server smoke, Chromium installation and E2E smoke: passed.
- Distribution guard: zero findings.

### Superseded pull requests

- PR #8 (initial Batch 2 implementation), PR #9 (audit remediation) and PR #10 (duplicate final-verification PR) are closed as superseded.
- PR #11 is the integrated, audited Batch 2 implementation and follow-up correction. Its merge is the canonical Batch 2 integration point.

### Cross-batch audit disposition and remaining limitations

- Batch 0/1 code and documentation remain in the merged main history. Their owner-verification labels are not changed by CI.
- Batch 2 implementation B2.1–B2.6 is present. The roadmap keeps [P] items awaiting owner verification; no [x] status is claimed.
- Actual browser quota-exhaustion/recovery behavior, interrupted-write/restart recovery and large-file performance benchmarking remain unmeasured. The current quota guidance gives users an effective existing action (permanent project deletion) but does not claim that browser quota exhaustion itself has been simulated end-to-end.
- The original CSV NotReadableError root cause remains unproven.
- No production XLSX parser, Excel engine, OPFS, cloud service, external connector, deployment or release was added.
- The separate Codex review automation remained in a running state without producing findings or a completed review receipt. This closeout relies on the exact-commit CI evidence and direct source/roadmap inspection; it does not represent that pending bot review as completed.

### Batch 3 start decision

The technical Batch 2 merge, cross-batch audit closeout and exact-merge-commit CI/security gates are satisfied. The owner previously authorized progression to Batch 3 after these conditions. This report is the required pre-Batch-3 audit report. Batch 3 may now begin; B2 [P] statuses remain pending owner verification and must not be silently converted to [x].


## Post-publication gate reconciliation — 2026-12-10

A final consistency review after publication of this closeout found that the older `docs/BATCH-0-1-OWNER-GATE-APPROVAL.md` still contained a default instruction requiring Batch 2 owner verification before Batch 3. That sentence contradicted the later explicit owner authorization and the technical Batch 3 gate in this roadmap and report. This reconciliation removes the contradiction while preserving the distinction between sequencing authorization and task-level owner verification. The owner has now explicitly authorized clearing remaining progression approvals through Batch 5. Task-level `[P]` statuses remain pending owner verification; no task is being marked `[x]`.

**Batch 3 timing correction:** The original closeout above was published on `main` commit `c0a323623b5ff7bc0485cba080d50b3b95e0d448` before Batch 3 implementation began. After that report was published, draft PR #12 (`batch3-storage-versioning-recovery`) was opened for B3.1 source-file integrity metadata. Its latest head at the time of this addendum is `95722e2727ba553bbf16710bc8b6597af401ce9c`; CI run [48623483889](https://github.com/john-nelsongreat/tabelform/actions/runs/48623483889) passed. PR #12 remains a draft and is not merged. The roadmap now records B3.1 as `[~] IN PROGRESS — DRAFT PR #12`; draft work counts as started but is not complete or merged. The PR remains subject to the same technical gates, review and CI. This addendum does not claim B3.1 is complete; it records that further progression/merge was held until this documentation reconciliation is merged and the final report is published.

**Scope of this addendum:** Documentation consistency only. It does not change application behavior, approve the conditional XLSX parser, approve OPFS, change owner-verification statuses, or authorize deployment/release. The original quota-recovery correction remains present in `src/core/projects/repository.ts` and is covered by `tests/core/projects/repository-errors.test.ts` as recorded above.

## Post-merge gate confirmation — 2026-12-10

PR #13 merged into main as commit 3f45a490c2c5a39b3298dd47d34e62d9fc4efcdc. A direct comparison of the prior audit baseline c0a323623b5ff7bc0485cba080d50b3b95e0d448 to the merge commit shows exactly three documentation files changed: this report, the owner-gate approval and the development roadmap. No application source, tests, dependencies, build configuration or CI files changed in that reconciliation.

The merge commit tree is ef489ee9b3a2b237e0c11a80a3db785d8fccb1e9, identical to the tested PR #13 head 90c828bd2963122215015150c06a2b802ae87cae. CI run [48661705237](https://github.com/john-nelsongreat/tabelform/actions/runs/48661705237) passed on that exact tree: dependency security audit, typecheck, lint, unit tests, build, scope guard, dist guard, development-server smoke and Playwright Chromium end-to-end smoke. Codex review of the same tree completed with no findings.

**Gate disposition:** The Batch 2 remediation is merged; the cross-batch audit remains applicable because the only intervening changes were documentation-only; and fresh CI/security checks passed on the exact merged tree. The pre-Batch-3 audit publication and technical start gate are therefore satisfied. Task-level Batch 2 [P] statuses remain awaiting owner verification and are not converted to [x]. This confirmation does not approve the conditional XLSX parser, OPFS, deployment or release.

## Batch 2 verification closure — 2026-12-11

The statements above that B2.1–B2.6 remain `[P]`, that actual browser quota exhaustion, interrupted-write/restart recovery and large-file performance are unmeasured, and that task-level Batch 2 statuses are not owner-verified are superseded for the Batch 2 scope by `docs/BATCH-2-OWNER-VERIFICATION.md` on branch `batch2-owner-verification-closure`. That report records browser-enforced quota exhaustion, a real browser-process kill during an in-flight IndexedDB transaction, a 49 MiB performance measurement, keyboard/responsive/axe checks, and the resulting `[x]` statuses. The historical audit text is retained unchanged; manual screen-reader review remains outstanding and is not claimed.
