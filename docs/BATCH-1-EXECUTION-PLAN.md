# Batch 1 — Architecture, module contracts and technical feasibility

**Purpose:** Establish a verified architecture and technology direction before project persistence, Excel integration or other feature implementation. This plan is subordinate to the Batch 1 tasks and acceptance criteria in `docs/DEVELOPMENT-ROADMAP.md`; it does not replace or renumber them.

**Current position (2026-12-10):** Batch 0 (B0.1–B0.5) and Batch 1 (B1.1–B1.7, plus E0.2 integration) are documented as evidence deliverables. Tasks remain `[~]` IN PROGRESS or `[P]` IMPLEMENTED — AWAITING OWNER VERIFICATION; none are `[x]` because only the owner may verify them. Batch 2 audit replacement PR #9 passed CI run `48605011280` (68 files / 918 unit tests, 148 Playwright tests, npm audit 0 vulnerabilities); merge is pending. PR #8 is superseded. No production Excel parser, ZIP reader, Excel engine, deployment or release has been started. Post-merge Batch 0/1 CI `48574572699` passed on `main` merge commit `305f4d1`.

## Research to reuse

Do not repeat completed library/security research. Start from:
- `research/2026-11-13/03-excel-workspace.md` — original E0 routes, constraints, security model and performance budgets.
- `research/2026-11-13/02-expansion-architecture-and-contracts.md` — proposed engine boundaries and contracts.
- `research/2026-11-13/00-INDEX.md` and `09-implementation-handoff-prompts.md` — research state and original sequencing.
- `docs/E0.1-XLSX-FEASIBILITY-RESULTS.md` — actual Route A measurements, worker incompatibility and security observations.

The original no-install restriction applied to E0.1. A separate, explicit E0.2 scope authorization is required before any temporary package installation.

## Completed gate: E0.1 — Route A feasibility

**Status:** [P] IMPLEMENTED — AWAITING OWNER VERIFICATION; **NO-GO for the current Route A design**.

- Dedicated Workers in tested Chromium, Firefox and WebKit did not provide `DOMParser`.
- The main-thread diagnostic exceeded the 10k×10 performance budget and produced a 36.41-second main-thread stall on the 100k×10 case.
- Route B (`read-excel-file`) runtime, worker behavior and bundle impact were not measured under E0.1's no-install rule.
- Security probes and raw measurements are documented in `docs/E0.1-XLSX-FEASIBILITY-RESULTS.md`.
- PR #4 merged at `8925cc90aad3ffd9d403e0eba83fcaa29345ecfd`; post-merge main CI `48330907603` green.

Do not revive the current Route A design or start its ZIP/XML parser implementation.

## Proposed follow-up gate: E0.2 — Route B feasibility comparison

**Purpose:** Resolve the one material unknown left by E0.1: whether the existing candidate library can satisfy worker, performance, bundle, browser and security constraints. **Result:** Route B is feasible on the explicit worker path, subject to the conditions below.

**Status:** [P] IMPLEMENTED — AWAITING OWNER VERIFICATION; **RECOMMENDATION: CONDITIONAL GO FOR ROUTE B**.

**Authorization/evidence:** Owner authorized the scratch-only evaluation on 2026-12-09. Implementation/evaluation is complete, documented in `docs/E0.2-ROUTE-B-FEASIBILITY-RESULTS.md`, committed as `7e3e53a3c8e7d65098dfe6683b7af0630bd3f877` on `batch1-e0.2-route-b`, and submitted in PR #5. CI run `48363934146` succeeded (typecheck, lint, unit tests, build, scope guard, dist guard, dev-server smoke and Playwright smoke). PR #5 **merged** at `487082082b56f77a0a35d956fcdb67de92f7bf62`; PR #4 merged at `8925cc90aad3ffd9d403e0eba83fcaa29345ecfd`. PR #6 (`batch0-1-recovery-architecture`, original Batch 0 + Batch 1 completion) **merged** at `59e3b3b`; post-merge main CI `48526567454` green (typecheck, lint, unit tests, build, scope guard, dist guard, dev-server smoke, Playwright e2e smoke — all green in 2m26s). PR #7 (`batch0-1-corrections`) **merged** at `305f4d197bc920edb54cd0bc41d143b573692710`; final PR head `640326e302dcf0bd18184579314fc063a27fe101` passed CI run `48572390540` (64 Vitest files / 902 tests; 42 ZIP detection tests; 137/137 Playwright; typecheck, lint, build, scope guard, dist guard and dev-server smoke all pass). Post-merge CI run `48574572699` also passed.

**Allowed scope after authorization:**
1. Create an isolated scratch project outside the repository.
2. Temporarily install and evaluate `read-excel-file`; record exact version, license, transitive dependencies and package provenance.
3. Use the same safe synthetic workbook shapes and input hashes as E0.1 where available. Do not use personal-looking or proprietary workbooks.
4. Measure parsing in the intended worker context, including the representative 10k×10 and 100k×10 cases; report repetitions, variance, memory evidence where measurable, and main-thread responsiveness.
5. Measure minified and compressed bundle contribution and assess the existing `check:dist` constraints without changing the guard.
6. Inspect supported workbook features, fidelity limits, malformed-file behavior, archive/resource protections and browser compatibility.
7. Inspect the repository's actual browser support configuration and recommend a supported browser floor based on evidence, not assumptions.
8. Compare Route B directly with E0.1's Route A evidence and the original E0 performance budgets.

**No-touch boundaries:**
- No changes to repository source, tests, fixtures, package manifests/lockfiles, build configuration, CI, deployment or production dependencies.
- No application parser, ZIP reader, Excel worker or UI implementation.
- No change to the approved full data-workbook product ambition. Instead, document which parts can be supported safely and which require explicit fidelity limits or staged delivery.
- No release, GitHub setting or behavior-document changes.

**Deliverable:** `docs/E0.2-ROUTE-B-FEASIBILITY-RESULTS.md`, with exact commands, environment, package/version/license, workbook identities and hashes, raw measurements, bundle impact, worker/browser results, fidelity/security limitations, comparison against E0.1, and a GO/NO-GO recommendation.

**Measured result and conditions:** `read-excel-file@9.3.25` demonstrated explicit-worker parsing: 10k×10 in ~825 ms with ~32 ms main-thread gap; synthetic 100k×10 in ~6.0 s with ~173 ms gap; Savannah 50k×16 in ~4.2–5.2 s with ~100 ms gap (borderline). The library-managed browser-worker path exceeded main-thread-gap budgets. Bundle contribution was ~70.7 kB raw / ~20.4 kB gzip (explicit worker split ~72.2 kB / ~21.1 kB). Scratch `check:dist` found two emitted `console.log` occurrences. Security probes rejected the tested adversarial inputs, but application-owned limits remain mandatory and library-native security behavior is not fully verified. Repository browser configuration is Chromium-only; supported browser floor remains an owner decision. The report recommends **GO for Route B subject to**: resolving the dist-guard console output before adoption, retaining app-owned security/resource limits, rerunning library-specific security probes, deciding browser floor and confirming workbook scope. See `docs/E0.2-ROUTE-B-FEASIBILITY-RESULTS.md` for methodology and full evidence.

**Gate outcome:** Feasibility investigation passes sufficiently to continue Batch 1 architecture work; it does **not** authorize a production dependency, parser implementation, ZIP reader or application changes. Those require the remaining Batch 1 decisions and approvals.

## Batch 0 task status

- **B0.1 - Read project rules and recover product behavior:** complete under the continuous Batch 0 + Batch 1 authorization; `[P]` IMPLEMENTED - AWAITING OWNER VERIFICATION; evidence in `docs/B0.1-BEHAVIOR-INVENTORY.md`; no application code changed.
- **B0.2 - Map the implemented application from source:** complete under the continuous Batch 0 + Batch 1 authorization; `[P]` IMPLEMENTED - AWAITING OWNER VERIFICATION; evidence in `docs/B0.2-IMPLEMENTED-APP-MAP.md`; no application code changed.
- **B0.3 - Establish a clean automated baseline:** `[P]` IMPLEMENTED - AWAITING OWNER VERIFICATION; baseline gates all pass (typecheck/lint/build/check:scope/check:dist/dev:check, Vitest 902/902 on final PR #7 head `640326e` (CI `48572390540`); E2E 137/137 including `e2e/export.spec.ts:317`); `NotReadableError` at `e2e/export.spec.ts:317` not reproducible across 5 runs plus full suite; root cause unproven because not reproducible; evidence in `docs/B0.3-BASELINE.md`.
- **B0.4 - Audit data safety, persistence and performance constraints:** complete under the continuous Batch 0 + Batch 1 authorization; `[P]` IMPLEMENTED - AWAITING OWNER VERIFICATION; evidence in `docs/B0.4-DATA-LIFECYCLE-RISK.md`.
- **B0.5 - Reconcile legacy roadmap items and publish the baseline report:** complete under the continuous Batch 0 + Batch 1 authorization; `[P]` IMPLEMENTED - AWAITING OWNER VERIFICATION; evidence in `docs/B0.5-RECOVERY-REPORT.md`.

## Batch 1 execution order

Follow the task definitions and acceptance criteria in `docs/DEVELOPMENT-ROADMAP.md`:

1. **B1.1 - Application/module boundaries.** — `[~]` IN PROGRESS; evidence in `docs/B1.1-ARCHITECTURE-MODULE-BOUNDARIES.md`; architecture diagram, module table, coupling review delivered; no application code changed.
2. **B1.2 — Canonical tabular exchange contract.** — `[~]` IN PROGRESS; evidence in `docs/B1.2-CANONICAL-TABULAR-EXCHANGE-CONTRACT.md`; contract types in `src/core/types.ts` and 7 executable tests in `tests/core/contract.test.ts`; engine conformance remains deferred.
3. **B1.3 — File detection and import routing.** — `[~]` IN PROGRESS; evidence in `docs/B1.3-FILE-DETECTION-IMPORT-ROUTING.md`; detection module `src/core/import/detect-format.ts` + 42 tests in `tests/core/import/detect-format.test.ts` (CI `48572390540` PASS on head `640326e`); no user-facing import feature added.
4. **B1.4 — Excel library/workbook-fidelity decision**, incorporating E0.1 and E0.2 evidence; no production dependency without approval. — `[~]` IN PROGRESS; evidence in `docs/B1.4-EXCEL-LIBRARIES-WORKBOOK-FIDELITY.md`; full data-workbook reassessment delivered; `console.log` findings unresolved; valid-workbook security probes not run.
5. **B1.5 — Persistence/local database options.** — `[~]` IN PROGRESS; evidence in `docs/B1.5-PERSISTENCE-LOCAL-STORAGES.md`; IndexedDB prototype delivered for approved Batch 2 project/source-Blob scope; large-file benchmarks and broader storage decisions remain open.
6. **B1.6 — Analytics and visualization technology research.** — `[~]` IN PROGRESS; evidence in `docs/B1.6-ANALYTICS-AND-VISUALIZATION-RESEARCH.md`; benchmark numbers reproduced; chart accessibility not evaluated.
7. **B1.7 — Architecture decision records and implementation boundaries.** — `[~]` IN PROGRESS; evidence in `docs/B1.7-ARCHITECTURE-DECISION-RECORDS.md`; ADRs reconciled; none are adopted production technology.

Tasks may be reordered only where the roadmap dependencies allow it and the reason is recorded. Complete each task's focused evidence and verification before moving to the next. Do not treat E0.2 as a replacement for B1.1–B1.7 or as permission to skip architecture decisions.

**Batch 1 exit / owner disposition (2026-12-10):** The owner approved progression to Batch 2 with explicit deferrals recorded in `docs/BATCH-0-1-OWNER-GATE-APPROVAL.md`. This is not a claim that every B1 subtask is fully verified. IndexedDB is approved for Batch 2 project metadata and original source Blobs only. Excel Route B remains conditional; no production parser/dependency is authorized. Chart accessibility remains open for the dashboard gate.

## Reporting and integration workflow

For each task, OpenCode must:
- implement or investigate only the assigned scope;
- run focused checks immediately;
- if a required CI run applies, wait for completion, diagnose/fix failures and rerun until green or genuinely blocked;
- push the branch and open/update the dependency-correct PR;
- provide one consolidated final report only after required CI is complete;
- include commit, PR, changed files, commands/results, CI run URL, risks and roadmap status.

After the assistant reviews the final report and deems the work fit, routine integration of approved roadmap work may proceed. Complete merge, dependent-PR retargeting, push/synchronization and post-merge CI before beginning the next task. Do not wait for a separate monitoring prompt.

Routine integration authority does not include production deployment, destructive operations, GitHub account/security-setting changes, release actions or unapproved changes to owner-controlled product behavior. Use `[P]` for implemented work awaiting owner verification; only the owner may set `[x]`.
