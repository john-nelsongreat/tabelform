# S0 follow-up implementation report

Date: 2026-12-09

## R6d live-region conversion

Implemented on branch `s0.3-r6d-live-regions`, stacked over R6c commit `6166267`.

Converted regions:

- `CleanPage.tsx`: always-mounted applied-recipe notice and a persistent cleared-session notice.
- `RecipesPage.tsx`: always-mounted recipe-list status.
- `ReplayPage.tsx`: always-mounted replay status.
- `ClearedNotice.tsx`: nullable content with a persistent outer status region.
- `ExportPanel.tsx`: separate persistent preparation and result status regions.
- `SaveRecipePanel.tsx`: persistent recipe-save status outside the open/closed form branch.
- `ImportPage.tsx`: separate transient progress status and persistent summary labelled region.

Vitest locators were name-qualified on the affected routes. The `/import` summary assertions now use `region name="Import summary"`; the transient reading message uses `status name="Import progress status"`.

Evidence:

- Focused Vitest: 8 files passed, 137 tests passed.
- Full `npm run verify`: 62 Vitest files / 852 tests passed; build, scope, dist and dev-check passed.
- Typecheck: passed.
- Lint: passed.
- Route attribution: `/clean` 12 name-qualified, `/recipes` 2 name-qualified, `/replay/:id` 1 name-qualified, unresolved 0, at-risk 0.
- `docs/BEHAVIOR.md` was not edited.

## Layout synchronization

Updated `e2e/clean-layout.spec.ts` so viewport changes wait for the CSS layout state with `expect.poll`. The 1199/1200/1440 assertions and the table/control layout assertion values are unchanged.

Focused Playwright run: 6/6 passed.

The accepted local baseline remains 136 passed / 1 failed at `e2e/clean-layout.spec.ts:94`. It is not presented as fully green.

## S0.4 release readiness

Read-only matrix created at `docs/S0.4-RELEASE-READINESS.md`.

Findings:

- No `v*` tag or GitHub release was found and `package.json` remains `0.0.0`.
- `main` is not protected.
- Dependabot security updates and alerts are disabled.
- Secret scanning and push protection are disabled.
- GitHub Actions use major tags rather than full SHAs.
- Pages is enabled; no deployment configuration or live bytes were changed.

These are recommendations requiring owner approval. v1.0 is not a prerequisite for expansion.

## S0.5 reconciliation

- README fixture count corrected from 38 to 41.
- README records R6d and the accepted 136/137 local Playwright baseline.
- `src/core/schemas/README.md` now reflects that operations and recipes have Zod schemas.
- External audit ledger `C:\Users\great\Music\cleanshit\audit-2026-12-core\FINDINGS.md` was annotated with the 2026-12-09 R6c/R6d/layout/release-state.
- `PRODUCT_BRIEF.md` and `docs/BEHAVIOR.md` were not changed.

## PR and branch state

- R6c PR #2 remains open and is not merged.
- R6d commit `5dee5a996051cc1bdf0373e0d959beed65fe2711` is pushed on the dedicated branch. Its successful CI run is `48314169201` (https://github.com/john-nelsongreat/tabelform/actions/runs/48314169201).
- PR #3 is prepared against `r6c-status-selectors`, preserving the dependency on PR #2. Neither PR was merged.
- Manual screen-reader verification and local-only E2E variability are separate follow-ups, not release or Batch 1 blockers.
- No GitHub setting, release metadata or deployment change was made.
