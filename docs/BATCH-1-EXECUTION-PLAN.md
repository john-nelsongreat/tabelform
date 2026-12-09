# Batch 1 — E0.1 XLSX feasibility measurements

**State:** E0.1 executed after R6d PR #3 integration and green post-merge CI. Results are in `docs/E0.1-XLSX-FEASIBILITY-RESULTS.md`; recommendation is NO-GO for the currently proposed Route A. No ZIP-reader or application implementation has started.

**Existing research to reuse:**

- `C:\Users\great\Music\cleanshit\research\2026-11-13\03-excel-workspace.md` — E0 two-route spike, constraints, security model and performance targets.
- `C:\Users\great\Music\cleanshit\research\2026-11-13\02-expansion-architecture-and-contracts.md` — proposed engine boundaries and contract decisions.
- `C:\Users\great\Music\cleanshit\research\2026-11-13\00-INDEX.md` and `09-implementation-handoff-prompts.md` — research state and sequence.

These are prior research/proposals, not completed E0 measurements. Do not repeat their package/library/security survey. Measure only the outstanding E0 questions and state when a decision depends on new evidence.

## E0.1 task

**Objective:** Determine whether a safe, bounded, browser-based read-only `.xlsx` foundation is feasible under the approved product direction while preserving the existing CSV application. Give a clear GO/NO-GO recommendation for moving to subsequent architecture/implementation tasks.

**Dependency:** PR #3 integrated into `main`; retargeted full CI green.

**Scope and method:**

1. The research specifies representative workbook shapes but does not provide named fixture files; the designated `research/2026-11-13/spike-xlsx/` directory is absent. Use only safe synthetic data: generate small plain-grid and dates+merged-cells+formulas `.xlsx` fixtures in the scratch spike folder, and use the existing `portfolio/retail-performance-analysis/workbook/savannah-mart-performance-2026.xlsx` as the 50k-row workbook (its README explicitly states the dataset is synthetic). Record generator/library version and SHA-256 for each workbook. Use identical input bytes across every route. Do not use the unrelated BMI, research-register or other personal-looking workbook files.
2. Compare only the two routes already specified in E0: (a) a scratch prototype using ZIP directory parsing, browser `DecompressionStream('deflate-raw')` and `DOMParser`; (b) `read-excel-file` in a worker. Follow the stricter E0 implementation-handoff constraint in `09-implementation-handoff-prompts.md`: do not install any dependency, including in scratch. For route (b), use already-recorded metadata/docs and size evidence, and explicitly label runtime fidelity/performance as `unmeasured-at-runtime`; do not present it as a completed two-route runtime comparison.
3. Record per-workbook fidelity observations, parse time, peak-memory evidence where measurable, output limits, and route-specific errors. Note exact browser/OS/runtime versions and repeat runs sufficiently to expose variability; report raw observations, not just averages.
4. Check the browser support question that remains open in the research: availability/behavior of `DecompressionStream('deflate-raw')` and the relevant DOM/XML features in the oldest intended Firefox and Safari versions. Record versions and actual observations; do not claim support for versions not tested.
5. Probe `DOMParser` behavior with `DOCTYPE`/`ENTITY` inputs. Regardless of observed browser behavior, treat pre-parse rejection of these declarations as a required defense unless evidence and a reviewed design prove otherwise.
6. Do not install or bundle route (b) under the existing E0 hard-stop constraint. Reuse the prior research's description of `check:dist` and record route (b)'s actual added bundle size/gate result as `unmeasured`; any scratch install/bundle step requires a separate owner-approved E0 scope change. Do not relax or change the guard.
7. Compare observations against the existing E0 performance budgets in `03-excel-workspace.md` §8 (10k×10 import <1.5 s; 100k×10 within limits and no synchronous frame >200 ms; peak JS heap ≤2.5× comparable CSV). Clearly mark any budget that the spike cannot measure reliably; do not manufacture a pass.

**No-touch boundaries:**

- No application source, tests, fixtures, package manifests/lockfiles, build config, CI, or deployment changes.
- Scratch prototypes, temporary dependencies and test inputs stay outside the repository and are removed or retained only in the approved scratch location.
- Do not use proprietary/user data without explicit authorization. Do not download benchmark workbooks unless the owner approves their source and terms.
- No parser/library selection is silently finalized, no production dependency added, and no user-facing Excel support promised.
- No changes to the CSV model, worker protocol, behavior docs, product brief, security settings, or releases.

**Deliverable:** `docs/E0.1-XLSX-FEASIBILITY-RESULTS.md`, containing the exact input identities/hashes and source/license, methodology, environment, commands, measurements by route and workbook, repetitions/variance, DOMParser/entity observations, bundle/gate impact, limits, assumptions, unsupported cases, and a concise GO/NO-GO table. The report must separate measured facts, existing sourced research, assumptions and unresolved questions.

**Pass recommendation:** Recommend GO only if at least one route demonstrates a maintainable way to read the explicitly bounded subset without violating the no-network, no-formula-execution, no-silent-data-change and resource-limit constraints; available browser support is adequate or has a clear refusal path; the existing performance budgets are met or any exception is explicitly justified; and the route's bundle/security maintenance cost is acceptable. Otherwise recommend NO-GO or a narrowly scoped follow-up measurement—do not begin parser implementation.

**Owner decisions to identify, not presume:**

- Whether to accept the proposed self-owned ZIP/OOXML parser maintenance burden if it is the only acceptable route.
- Whether to approve a production dependency if the library route is recommended.
- Confirmation of the supported browser floor if available browser measurements materially constrain the route.
- Confirmation that the user-facing promise is bounded “read Excel”/read-only import rather than broad workbook support, consistent with the approved roadmap's fidelity limits.
- Approval of any shared `DatasetView`/type metadata or behavior-document change. E0.1 must not make these changes.

**Focused verification:** Re-run each measured case and verify input hashes match across routes; archive raw logs/results; verify `git diff --name-only` contains only the E0.1 results report and roadmap evidence update. No application tests are expected because no app code changes.

**Stop condition:** After the results and roadmap update, stop. Do not automatically start ZIP reader, dependency addition, workbook UI, or any other Batch 1 task.
