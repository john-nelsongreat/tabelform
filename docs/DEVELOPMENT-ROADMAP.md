# Development roadmap

Status markers: `[P]` implementation/evidence is present and awaits owner verification; `[x]` is reserved for owner-verified work; `[ ]` not started; `[!]` open risk or an owner decision. The agent must not change a task to `[x]`.

## Stabilization and integration

- `[P]` **R6c route-qualified E2E selectors:** PR #2 (`r6c-status-selectors` → `main`) changes only six E2E specs and the twelve intended `/clean` role locators. Verified diff: `e2e/a11y.spec.ts`, `clean.spec.ts`, `export.spec.ts`, `recipes.spec.ts`, `replay.spec.ts`, `sample.spec.ts`; no source/docs/config changes. PR CI `48309775327` passed; PR is open, not merged. Awaiting owner review/merge.
- `[P]` **R6d always-mounted status regions:** `5dee5a996051cc1bdf0373e0d959beed65fe2711` on `s0.3-r6d-live-regions`. CI run `48314169201` succeeded: 62 Vitest files / 852 tests, 137/137 Playwright, typecheck, lint, build, scope, dist, dev-server smoke. R6d PR #3 targets `r6c-status-selectors` to preserve the dependency; do not merge either PR without owner approval.
- `[P]` **Layout assertion synchronization:** `e2e/clean-layout.spec.ts` uses async layout-state waits; assertions are preserved. Focused run 6/6 passed and R6d CI E2E passed 137/137. Keep the historical local 136/137 timing failure as a separate intermittent-test risk; no assertion was weakened.
- `[P]` **S0.4 release-readiness evidence:** `docs/S0.4-RELEASE-READINESS.md`; no GitHub settings, release metadata, deployment configuration or live deployment changed. v1.0 identity and platform hardening are deferred, not prerequisites for expansion.
- `[P]` **S0.5 documentation reconciliation:** fixture count 41, schema README corrected, local E2E baseline distinguished from CI, external audit ledger annotated. `PRODUCT_BRIEF.md` and `BEHAVIOR.md` remain untouched. Follow-up summary: `docs/S0-FOLLOWUP-REPORT.md`.

## Separate follow-ups (not Batch 1 blockers)

- `[ ]` **Manual screen-reader verification:** verify announcement timing and region names for the converted live regions with supported assistive technology; record browser/AT versions and observed results. Automated axe is not a substitute.
- `[ ]` **Local E2E variability:** investigate the prior local-only 136/137 `clean-layout.spec.ts` failure and rerun history. Preserve all assertions and report local outcomes separately from CI.

## Batch 1 — Excel/XLSX foundation

**Plan prepared; implementation not started.** See `docs/BATCH-1-EXECUTION-PLAN.md` for ordered tasks, dependencies, acceptance criteria, focused tests, full verification, and no-touch boundaries. Reuse the existing 2026-11-13 Excel architecture/security research; do not repeat the library survey. The E0 measurement spike remains unrun and is the first gate. No user-facing Excel support is promised by this planning entry.

Batch 1's planned sequence: B1.1 E0 feasibility gate → B1.2 bounded ZIP reader → B1.3 OOXML raw-grid decoder → B1.4 fidelity/security/refusal semantics → B1.5 isolated on-demand worker. Excel UI and integration with CSV cleaning, recipes, and export remain dependent follow-on work.
