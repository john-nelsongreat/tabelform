# Development roadmap

Status markers: `[ ]` not started, `[P]` passed/proposed evidence, `[!]` blocked or needs owner review.

## S0 follow-up and release readiness

- `[P]` **S0.1 Recovery evidence:** origin/main, local branch state, R6c evidence and baseline record captured in `docs/BATCH-0-RECOVERY-REPORT.md`.
- `[P]` **S0.2 R6c/R6d decision brief:** source-region census and owner decisions recorded in `docs/S0.2-R6C-R6D-DECISION-BRIEF.md`.
- `[P]` **S0.3 R6d live-region conversion:** seven confirmed conditional live-region families converted to persistent named regions; `/import` progress remains transient and the summary is a persistent named region. Branch `s0.3-r6d-live-regions`; 137 focused Vitest tests passed and typecheck/lint passed. Full `npm run verify`: 62 Vitest files / 852 tests passed, scope 71/0, dist 0, dev-check HTTP 200.
- `[P]` **Layout-test synchronization:** `e2e/clean-layout.spec.ts` now waits for media-query layout state with `expect.poll`; the assertion and fixture behavior are unchanged. Focused run: 6/6 passed.
- `[P]` **S0.4 Release-readiness matrix:** see `docs/S0.4-RELEASE-READINESS.md`. Evidence-only; no settings, releases, tags or deployment changes made.
- `[P]` **S0.5 Documentation reconciliation:** README fixture count corrected from 38 to 41, local Playwright baseline and R6d state reconciled, schema README corrected, external audit ledger annotated. `PRODUCT_BRIEF.md` and `BEHAVIOR.md` are unchanged.

## Evidence notes

- R6c branch: `6166267`; PR #2: https://github.com/john-nelsongreat/tabelform/pull/2. Open; do not merge.
- R6d is stacked from R6c on `s0.3-r6d-live-regions` until PR #2 is merged.
- Route-attribution follow-up: 15 remaining bare Vitest/e2e queries; `/clean` 12 name-qualified, `/recipes` 2 name-qualified, `/replay/:id` 1 name-qualified, `AT_RISK=0`.
- Local Playwright accepted baseline: 136 passed / 1 failed at `e2e/clean-layout.spec.ts:94`; the layout race is test synchronization work, not an assertion weakened or a fully-green claim.
- v1.0 release identity is optional before expansion. Platform settings remain owner approval only.
