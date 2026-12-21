# Batch 8 — Combined Owner Walkthrough Checklist

**Status:** NOT RUN — owner acceptance pending. This document is the acceptance checklist, not evidence that the walkthrough has happened.

**Scope:** B8.1 through B8.7, exercised together against the current integrated application. All seven implementation tracks and their follow-up fixes are merged and have recorded exact-head automated verification. Batch 8 must remain open until the owner reviews the actual application behavior and accepts the evidence.

## 1. Walkthrough rules

- Start from the latest `main` commit and record the exact SHA. Confirm the working tree is clean.
- Read this checklist, the B8.2–B8.7 boundary documents, and the relevant Playwright specs before testing. Use the repository's existing fixtures where possible; do not invent fixture paths.
- Run the standard local checks and start the application using the repository's documented development command. Open the app at its configured base path.
- Exercise the UI in Chromium, not just unit tests or mocked components. Capture screenshots for every scenario and record the actual route and visible result.
- Use copies of input files. Keep source datasets/files unchanged throughout the walkthrough.
- Do not enable or attempt existing-workbook XLSX write-back. B6.6 remains a separate, default-disabled boundary.
- If a scenario fails, record the exact steps, console/network evidence and reproduction. Fix it on a focused branch, pass exact-head CI, and repeat the affected scenario before acceptance. Do not mark a partial pass as a pass.

## 2. Scenario A — B8.1 advanced filtering, sorting and conditional transformations

**Workspace:** Cleaning.

- Import a representative CSV with mixed numeric, text, blank and repeated values.
- Build a typed filter using nested AND/OR groups. Confirm grouping changes the result as expected; test blank/null behavior and invalid values.
- Apply a stable multi-key sort. Use duplicate values in the primary key and verify the secondary key controls their order deterministically.
- Configure a conditional transformation and inspect the before/after preview, affected-row count and warnings.
- Cancel one preview and confirm the active dataset and operation sequence remain unchanged.
- Explicitly apply a preview and verify only the intended rows/columns change. Confirm the source import remains recoverable through the existing undo/history behavior.
- Repeat the relevant filtering/preview behavior on an Excel worksheet. Confirm CSV and Excel use their independent operation engines and formula-aware Excel behavior is visible.

**Pass evidence:** screenshots of filter groups, sorted result, conditional preview, cancel/no-mutation and applied result.

## 3. Scenario B — B8.2 calculated columns and expressions

**Workspaces:** Cleaning for CSV; Excel worksheet cleaning for XLSX.

- Create a calculated column using explicit column references and conversion, for example `NUMBER(COL("Amount")) * 2`.
- Preview the result, then add the step explicitly. Create a second calculated column that references the first to verify dependency ordering.
- Test a duplicate header using the explicit occurrence argument (for example `COL("Amount", 2)`) where a suitable fixture exists.
- Confirm blank/invalid conversions yield null, date normalization is deterministic, and divide-by-zero or non-finite arithmetic is reported as bounded row-level errors.
- Try an unknown column, unknown function, malformed expression and a JavaScript/property-access expression such as `window.alert(1)`. Each must be rejected before a step is applied; no code executes.
- On Excel, test the formula-cell policy with the default exclusion behavior and, separately, the explicit cached-value option. Confirm the warning and source-row/worksheet lineage.
- Cancel a preview and verify no step is added. Add the valid preview and verify the derived column appears in the expected position.

**Pass evidence:** expression and dependency previews, invalid-expression refusal, formula-policy warning, and proof that no source workbook bytes were modified.

## 4. Scenario C — B8.3 dataset comparison

**Workspace:** Compare (`/compare`).

- Load two CSV datasets containing unchanged, changed, added and removed records.
- Map a single key explicitly and verify changed/added/removed/unchanged counts and sample row references.
- Repeat with a composite key and different left/right header names.
- Test exact matching, then explicitly enable trim/case-insensitive normalization. Confirm normalization affects key matching only, not ordinary cell-value comparison.
- Include duplicate keys on either side and rows with missing/whitespace-only key components. Confirm they are reported as ambiguous and are not silently paired or classified as ordinary added/removed records.
- Verify added/removed columns and duplicate-header occurrence handling.
- Confirm both source datasets remain unchanged.

**Pass evidence:** key mapping, composite mapping, changed-cell sample, duplicate/missing-key ambiguity, schema differences and source immutability.

## 5. Scenario D — B8.4 dataset append/union

**Workspace:** Append (`/append`).

- Select at least two CSV files with reordered headers and a sparse union of columns.
- Review the suggested exact-header mappings. Explicitly map or exclude every source column; change at least one suggested mapping.
- Exercise both missing-column policies: fill with empty values and reject.
- Confirm incompatible logical kinds and duplicate/invalid mappings are blocked with clear explanations.
- Review the bounded preview, schema, row counts and per-row source lineage.
- Download the appended CSV and companion lineage JSON. Confirm the output rows and lineage match the chosen mapping.
- Verify the original input files and datasets are unchanged.

**Scope note:** The first Append UI pass accepts CSV files. The core service has format-neutral CSV/Excel `SharedDatasetView` coverage, but the UI does not yet expose saved Excel worksheet selection. Do not report Excel picker support as a walkthrough pass.

**Pass evidence:** mapping screen, invalid mapping refusal, both missing-column policies, preview, CSV/JSON downloads and source immutability.

## 6. Scenario E — B8.5 relational joins

**Workspace:** Join (`/join`).

- Load two CSV datasets and map one key pair explicitly; then test a composite key.
- Exercise inner, left, right and full outer joins.
- Include blank keys and duplicate keys. Confirm blank keys never match, duplicate keys expand to all matching pairs, and cardinality/fan-out is shown before materialization.
- Test exact matching and the explicit trim/case-insensitive option.
- Resolve non-key header collisions using side suffixes and an explicit rename.
- Review the schema/cardinality preview before executing. Download the joined CSV and lineage JSON.
- Verify left/right source row references and that neither input was mutated.

**Pass evidence:** join type results, duplicate-key cardinality, blank-key behavior, composite mapping, rename/suffix preview and output lineage.

## 7. Scenario F — B8.6 merge preview and conflict resolution

**Workspace:** Merge (`/merge`).

- Load two datasets with uniquely matched records, left-only/right-only records, conflicting values and non-common columns.
- Map composite keys and inspect the projected schema and conflict/unmatched counts.
- Test the reject, prefer-left and prefer-right value-conflict policies.
- Test each supported unmatched-row policy where practical.
- Include duplicate keys and confirm merge execution is blocked as ambiguous; no row may be silently selected or discarded.
- Cancel after preview and verify no derived dataset is created.
- Return to the preview, choose explicit policies, confirm, and verify the derived result and left/right row lineage.
- Confirm both source datasets remain unchanged.

**Pass evidence:** preview, conflict policies, unmatched policies, duplicate-key block, cancel/no-output and confirmed derived result.

## 8. Scenario G — B8.7 multi-file saved-recipe processing

**Workspace:** Recipes / batch processing.

- Create and save a CSV recipe with at least two deterministic operations.
- Select multiple CSV files containing compatible, incompatible/missing-column and malformed inputs. Stay within the documented 20-file, 50 MiB-per-file and 250 MiB combined-input/output limits.
- Confirm the complete preflight finishes before any recipe transformation begins.
- Verify compatible files proceed while incompatibility and import errors remain isolated to their own files.
- Observe sequential processing, per-file status, progress, warnings and errors.
- Cancel during an in-flight file and confirm that request settles before the next file starts. Resume unfinished work.
- Retry only failed/import-failed/cancelled files; compatibility-blocked files must not be blindly retried.
- Download the ZIP and inspect its manifest: successful CSVs, unique filenames, per-file statuses, warnings, row/column counts and failure details must agree.
- If project persistence is exercised, save successful outputs and verify all snapshots appear together or none do after a simulated transaction failure. Original project datasets and source files must remain unchanged.
- Confirm the saved CSV recipe is not silently applied to Excel worksheets; Excel remains a separate workflow.

**Pass evidence:** preflight state, mixed per-file outcomes, progress, cancellation/resume, retry selection, ZIP/manifest contents and optional atomic project-save evidence.

## 9. Cross-cutting checks

- [ ] No scenario mutates or overwrites an original input dataset or workbook.
- [ ] Every destructive transformation has a preview and explicit confirmation where specified.
- [ ] Duplicate/missing-key ambiguity is surfaced; no silent row pairing or deduplication.
- [ ] Limits and invalid-input errors are clear and do not crash or freeze the application.
- [ ] Cancellation leaves no partial result or project snapshot.
- [ ] The workspaces remain usable at desktop and narrow mobile widths; no unintended horizontal page overflow.
- [ ] Keyboard navigation, labels, focus visibility and accessible names work for the exercised controls.
- [ ] Browser console contains no application exceptions; network evidence shows no unexpected upload or external data transfer.
- [ ] Existing-workbook write-back remains disabled. The isolated B6.6 writer is not imported by production application code and is absent from the production bundle.

## 10. Acceptance record

Complete this section only after the real walkthrough.

| Field | Owner record |
|---|---|
| Tested main SHA | Pending |
| Browser / OS | Pending |
| Walkthrough date | Pending |
| Scenarios A–G | Pending |
| Cross-cutting checks | Pending |
| Evidence folder and manifest | Pending |
| Known limitations / failures | Pending |
| Owner decision | Pending |

**Exit rule:** Batch 8 may be marked owner-verified and closed only when scenarios A–G and the cross-cutting checks pass, evidence is saved and reviewed, and the owner explicitly accepts the result. A green CI run alone is not owner acceptance.
