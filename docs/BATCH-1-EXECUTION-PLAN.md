# Batch 1 — Excel/XLSX foundation execution plan

**State:** Plan prepared; implementation has not started. Batch tasks remain unstarted until owner authorizes execution. This plan moves the product toward read-only `.xlsx` import without changing the existing CSV application or promising a user-facing Excel feature before the foundation is verified.

**Prior research to reuse:** `C:\Users\great\Music\cleanshit\research\2026-11-13\03-excel-workspace.md` (E0–E6 sequence and security model) and `02-expansion-architecture-and-contracts.md` (module boundary and data contracts). These are detailed research/proposals, not completed E0 measurements or shipped code. Do not repeat their library survey or reopen settled CSV architecture. The E0 measurements below remain outstanding. If E0 or implementation requires one of the explicit owner decisions in the research, stop at that gate and request the decision; do not infer parser/library approval.

## Batch outcome and boundaries

Batch 1 establishes an isolated, testable `.xlsx` reading foundation. It does not add an Excel button, route, sheet picker, or user-facing import workflow; those are dependent work after this batch's foundation and fidelity gates are accepted.

**In scope:** complete the still-unrun E0 comparison; then, only on a recorded GO and any required owner decision, implement bounded ZIP/OOXML reading, explicit refusal/fidelity behavior, and an isolated on-demand Excel worker. Keep the output in a workbook-specific contract until an owner-approved adapter contract is available.

**No-touch boundaries:**

- Do not change the existing CSV import, dataset, cleaning, recipe, replay, export, or worker protocols/behavior. In particular, do not change `src/core/**`, `src/compute/**`, `src/worker/**`, CSV fixtures, or CSV user-facing copy.
- Do not add a runtime dependency or fetch packages from a non-registry URL without an E0 result and explicit owner approval.
- No `.xls`, `.xlsx` export, multiple-sheet/multiple-dataset import, formula evaluation, silent conversion of ambiguous dates, or silent flattening of merged cells.
- No backend, network fetch of workbook relationships, GitHub settings, deployment, release/version/tag, or unrelated roadmap work.
- Do not edit `docs/BEHAVIOR.md` or `docs/PRODUCT_BRIEF.md` as part of this plan without the required owner review.
- Never weaken, skip, or delete an assertion to make a task pass. Preserve the observed local E2E baseline separately from the CI verdict.

## Ordered tasks

### B1.1 — Finish E0 feasibility spike (gate; no application code)

**Dependency:** none. Reuse the existing research; this task performs only the still-missing measurements.

**Scope:** in a disposable scratch area, compare the two already-defined routes against the same three representative workbooks (plain grid; dates/merged cells/formulas; 50k-row). Measure fidelity, elapsed time, memory where available, bundle impact/`check:dist` implications, and the oldest supported Firefox/Safari behavior. Probe `DOMParser` handling of `DOCTYPE`/`ENTITY`. The candidate dependency is installed only in scratch, never in the app.

**Acceptance:** a dated GO/NO-GO report records inputs, environment, commands, measurements, limitations, and the selected route. It states whether the existing research's zero-dependency recommendation survives the measurements. Any remaining choice requiring owner judgment is presented explicitly. No app source or manifest changes.

**Focused verification:** rerun the spike against all three inputs and capture reproducible output; confirm `git diff` in the app repo is empty. No full code verification is required when the app repo is unchanged.

### B1.2 — Bounded ZIP container reader

**Dependency:** B1.1 GO and owner approval of the parser route if required.

**Scope:** isolated `src/excel/container/` modules for ZIP directory inspection and streaming inflate, with Excel-specific limits. Parse entries as data, never filesystem paths. Enforce entry count, per-entry and total expanded-byte budgets, and compression-ratio limits while inflating; abort on budget breach.

**Acceptance:** no dependency is added unless separately approved; valid stored/deflated fixtures are read; malformed/truncated directories, unsupported compression, traversal-like names, entry-count overflow, high-ratio content, and expanded-byte overflow fail with stable typed errors; budget enforcement occurs before unbounded materialization.

**Focused tests:** `npx vitest run tests/excel/container` (test files added for directory parsing, inflate success, truncation, path/name rejection, and each limit). Include deterministic small crafted fixtures; do not commit large/binary customer data.

### B1.3 — OOXML metadata and raw-grid decoder

**Dependency:** B1.2.

**Scope:** parse only the required workbook relationships/parts, selected sheet metadata, styles, shared strings, and cell records into an isolated workbook grid. Build objects from explicit fields or null-prototype maps. Preserve cell text as strings at the boundary; retain raw format/formula metadata only in the Excel-specific model.

**Acceptance:** golden fixtures produce exact expected strings and sheet metadata; shared and inline strings, numeric/text/boolean cells, missing cells, duplicate headers, and malformed references have named tests. Formula text is never evaluated; cached values only. Date serials are not silently converted. External relationships are never fetched; unsupported content is refused or explicitly represented for the fidelity task.

**Focused tests:** `npx vitest run tests/excel/ooxml tests/excel/decode`. Use XML fixtures for namespace variation, entities, malformed XML, and formula-like string cells. No workbook-supplied string reaches HTML, URL, style, or script contexts.

### B1.4 — Fidelity report, refusal semantics, and resource limits

**Dependency:** B1.3.

**Scope:** workbook-specific fidelity/error report and explicit refusal rules, including merged cells, unresolved formula caches, unsupported parts, malformed relationships, and size/dimension limits. Trust observed rows over declared dimensions; apply the existing cell ceiling without changing CSV limits.

**Acceptance:** every refusal/loss/retained-raw condition has a typed report entry and count/address where available; no information is silently dropped or changed. A workbook above limits is rejected before oversized allocation. `DOCTYPE`/`ENTITY` payloads are rejected before `DOMParser`; network is not used. Formula-like text is passed as inert string data and covered by tests.

**Focused tests:** `npx vitest run tests/excel/fidelity tests/excel/security`. Add negative cases for XML entities, external relationships, formulas, merged ranges, malicious dimensions, and decompression limits.

### B1.5 — Isolated on-demand Excel worker

**Dependency:** B1.2–B1.4. The worker's output contract remains Excel-specific until the shared adapter/behavior decision is approved.

**Scope:** a separate worker lifecycle, created only for an Excel read and terminated on cancellation/disposal. Do not extend or alter the existing CSV worker protocol. Keep requests/results typed and bounded.

**Acceptance:** parsing does not run synchronously on the main thread; create-on-demand and termination are proven; stale/cancelled responses cannot replace a newer result; errors are actionable typed results; CSV worker tests and protocol remain unchanged. No UI route is added in Batch 1.

**Focused tests:** `npx vitest run tests/excel/worker` plus worker lifecycle/unit tests; add a browser-level responsiveness test only if the existing harness supports it without changing unrelated E2E infrastructure.

## Batch verification and completion gate

After each implementation task, run its focused Vitest command and then `npm run verify`. Before marking the batch evidence complete, run `npm run test:e2e` and the repository CI workflow; report every result verbatim. Current local history includes a 136/137 E2E baseline and an intermittent layout timing failure. Do not weaken assertions or call local E2E fully green based on focused retries; report local and CI results separately. Batch 1 is complete only when all five tasks meet their criteria, full verification passes in CI, the workbook-specific security/fidelity cases pass, and the owner has reviewed the GO/NO-GO and any required contract decision.

**Not included in Batch 1:** Excel UI/route, CSV adapter, sheet picker, cleaning/replay/export integration, analytics, declared column-kind behavior, recipes/schema migration, `.xlsx` export, and release/platform hardening. These are separate dependent tasks; schedule them only after the foundation and contract review.
