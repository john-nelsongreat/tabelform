# Tabelform — Product Outline Addendum
**Append this to the existing Tabelform Product Brief. Do not replace or remove any section of the original brief.**

**Document purpose:** Give the prompt generator and future coding assistant enough product, architecture, technical, and scheduling context to plan implementation consistently.

**Current status:** Product planning approved. Implementation had not started when this document was written; what is actually built is described in `README.md` and `docs/BEHAVIOR.md`. The working codename `CleanSheet` was replaced by `Tabelform` on 2026-12-04.

## 1. Product at a glance

Tabelform is a browser-based CSV cleaning application for people who need to prepare spreadsheet data and repeat the same cleaning process on future files.

The core workflow is:

**Import → Inspect → Clean → Preview → Save Recipe → Replay → Export**

The product is not intended to be a full spreadsheet editor, a replacement for Excel, or a general-purpose analytics platform.

Its central promise is to make repeatable CSV cleaning more predictable by letting users inspect a proposed recipe replay before applying it.

### Primary goals
- Build a credible software portfolio project.
- Create something useful enough for real users to try.
- Demonstrate sound engineering, data integrity, testing, and user-centered design.

### Constraints
- ₦0 budget; prioritize free tools and free deployment options.
- No required paid APIs, AI services, or backend.
- CSV-only MVP.
- Local browser processing.
- No execution of imported code or formulas.
- No silent data transformations.
- No claims of universal spreadsheet or formula-injection safety.

## 2. Proposed technology stack

The following is the recommended stack for planning. It should be reviewed for compatibility during setup, but the prompt generator should not introduce additional technologies without a clear reason.

| Layer | Proposed technology | Purpose |
|---|---|---|
| Language | TypeScript | Type-safe application and data-processing logic |
| Frontend | React | User interface and interactive workflows |
| Build tooling | Vite | Development server and production builds |
| Routing | React Router | Navigation between major application screens |
| Styling | Tailwind CSS | Consistent, responsive UI styling |
| Icons | Lucide React | Consistent interface icons |
| CSV parsing | Papa Parse | Parsing CSV records and serializing output |
| Schema validation | Zod | Validate saved recipe structures and import settings |
| Local persistence | Browser localStorage | Recipes and lightweight preferences |
| Unit/integration tests | Vitest and React Testing Library | Test transformation logic and UI behavior |
| End-to-end tests | Playwright | Verify complete user workflows |
| Version control | Git and GitHub | Change history, repository and portfolio presentation |
| Deployment | Vercel or another suitable free static host | Publish the browser application |

**Important technical distinction:** localStorage is suitable for small recipe definitions and preferences, not for storing arbitrary large CSV files. Keep the original file and working dataset in memory during the session unless a separate persistence decision is made later.

A Web Worker may be added if performance tests show that CSV parsing or transformations block the interface. It is not mandatory from day one.

Do not introduce a backend, database, account system, state-management library, or paid service unless a demonstrated requirement justifies it.

## 3. Application architecture

Organize the application into clear responsibilities rather than placing all functionality inside React components.

### Presentation layer
- Application shell and navigation.
- Import screen and data preview.
- Cleaning workspace.
- Recipe management.
- Replay preflight and confirmation.
- Export and warning interfaces.

### Data-processing layer
- CSV parsing and import configuration.
- Column and row representation.
- Cleaning operations.
- Recipe execution.
- Compatibility checking.
- Preview calculations.
- CSV export and safety warnings.

### Validation layer
- Recipe schema validation.
- Import settings validation.
- Operation parameter validation.
- Column compatibility checks.
- Error reporting.

### Persistence layer
- Recipe storage and retrieval.
- Lightweight user preferences.
- Handling corrupted or invalid stored recipes without crashing the app.

### Testing layer
- Unit tests for individual transformations.
- Integration tests for import, recipe execution, preview and export.
- End-to-end tests for important user journeys.

Keep the original uploaded file separate from the mutable working dataset. Each operation should be explicit and deterministic, and recipe preview should not mutate the current working result.

## 4. Core data model

The prompt generator should plan around these conceptual entities before implementation.

**Imported file**
- File name and import settings.
- Selected header row.
- Parsed headers and rows.
- Import warnings and parsing errors.
- Reference to the original uploaded file while it remains available in the session.

**Working dataset**
- Current headers and rows.
- Applied operations.
- Relevant change information.
- Import and processing warnings.

**Cleaning operation**
- Operation type.
- Operation parameters.
- Required columns, if applicable.
- Validation rules.
- Expected effects and error conditions.

**Recipe**
- Recipe name.
- Recipe schema version.
- Import settings needed for replay.
- Ordered list of cleaning operations.
- Creation or modification metadata if useful.

Do not rely on row numbers as physical line numbers in the source file: quoted CSV fields may contain embedded newlines.

## 5. Main product workflow

### Workflow A — Clean a new file
1. User opens Tabelform.
2. User imports a CSV.
3. The application parses and previews the file.
4. User reviews headers and import warnings.
5. User adds cleaning operations.
6. User previews their effects.
7. User applies the operations.
8. User optionally saves the operation sequence as a recipe.
9. User exports the cleaned CSV.

### Workflow B — Replay a saved recipe
1. User selects a saved recipe.
2. User imports a new CSV.
3. Tabelform validates the recipe and checks required columns.
4. Tabelform computes the complete proposed result.
5. User reviews affected rows, columns, warnings and compatibility issues.
6. User confirms or cancels.
7. If confirmed, the proposed result becomes the working dataset.
8. User exports the result if desired.

A failed compatibility check must never be disguised as a successful replay. The interface should explain the problem and allow the user to recover or cancel.

## 6. Production timeline and sprints

Planning estimate: **20 focused working days**, divided into four five-day sprints. At five or more focused hours per day, this is a reasonable initial plan, not a guaranteed deadline.

### Sprint 1 — Foundation and CSV import
**Target:** Days 1–5

Scope:
- Initialize the application and development tooling.
- Establish the folder structure and core types.
- Implement CSV import and parsing.
- Support header-row selection.
- Build the initial import screen and table preview.
- Handle malformed input and duplicate headers.
- Establish the first test fixtures.

Acceptance gate:
- Valid CSV files import correctly.
- Quoted delimiters and embedded newlines are handled correctly.
- Leading zeros and long identifiers remain text in the working dataset.
- Import failures are reported clearly.
- Automated tests pass and the production build succeeds.

### Sprint 2 — Cleaning workspace
**Target:** Days 6–10

Scope:
- Build the cleaning workspace.
- Implement trimming, empty-row removal, duplicate removal and missing-value handling.
- Add operation configuration and preview.
- Display useful row and value change counts.
- Keep the original and working data separate.
- Add transformation and integration tests.

Acceptance gate:
- Each operation produces the documented result.
- Preview matches the transformation that will actually be applied.
- Operations do not modify the retained original.
- Invalid parameters are rejected safely.
- The user can understand and inspect the proposed changes.

### Sprint 3 — Recipes and replay preflight
**Target:** Days 11–15

Scope:
- Save and load recipes locally.
- Validate recipe structures.
- Record the import settings and ordered operations needed for replay.
- Detect missing referenced columns.
- Handle additional columns and relevant structural differences.
- Compute the complete replay preview.
- Add confirmation and cancellation behavior.

Acceptance gate:
- A saved recipe can be replayed against a compatible file.
- Incompatible files produce actionable warnings.
- The preview reflects the full sequence of operations.
- Cancelling leaves the current working data unchanged.
- Corrupted or invalid recipes do not crash the app.

### Sprint 4 — Export, safety, polish and release
**Target:** Days 16–20

Scope:
- Implement CSV export.
- Keep original-file download separate from cleaned export.
- Add formula-like-value detection and clear warnings.
- Test quoting, encoding and line-ending behavior.
- Polish responsive layouts, accessibility and error states.
- Complete end-to-end tests.
- Write documentation and deploy a working demo.

Acceptance gate:
- Exported data matches the documented behavior.
- Preservation claims accurately distinguish original bytes from parsed values.
- Formula-injection warnings and export choices work as documented.
- Critical workflows pass end-to-end tests.
- The production build succeeds.
- Known limitations and setup instructions are documented.

### Sprint adjustment rules

- If CSV parsing takes longer than expected, reduce visual polish or optional case conversion rather than weakening import correctness.
- If recipe preflight proves more complex than expected, narrow compatibility behavior and document the limits rather than displaying unreliable assurances.
- If formula-injection mitigation cannot be validated adequately, retain detection and clear warnings without claiming complete protection.
- Do not mark a feature complete merely because its UI exists.
- Re-estimate the remaining schedule using actual test results after each sprint.

## 7. Definition of done by feature

A feature is complete only when:
1. Its behavior is documented.
2. Its success and failure states are implemented.
3. Relevant edge cases have automated tests.
4. The UI communicates errors and limitations clearly.
5. The feature works with the surrounding workflow.
6. The production build succeeds.

For safety-sensitive behavior, include regression tests before considering the feature complete.

## 8. Testing and validation throughout development

Validation happens alongside implementation rather than as a separate long research phase.

Maintain deterministic test fixtures covering:
- Ordinary messy customer and inventory CSVs.
- Missing and renamed columns.
- Additional columns.
- Duplicate and empty rows.
- Missing values.
- Leading zeros and long identifiers.
- Unicode, quoting, delimiters and embedded newlines.
- Formula-like values and control characters.
- Malformed CSV input.
- Invalid or corrupted recipes.

Compare existing tools only when a concrete product or technical question arises. Record what was actually observed; do not claim Tabelform has a unique competitive advantage without evidence.

Collect practical feedback where feasible. Small samples and low traffic are inconclusive, not automatic proof of success or failure.

## 9. Explicitly deferred features

Do not add these during the MVP unless the scope is formally reconsidered:
- XLSX support.
- Automatic date and number conversion.
- Batch processing.
- Accounts or cloud synchronization.
- AI-assisted cleaning.
- Charts and dashboards.
- Public recipe sharing.
- Manual cell editing.
- Paid integrations.

## 10. Instructions for the future prompt generator

Use this addendum alongside the original Product Brief.

Before generating implementation prompts:
- Preserve the existing product decisions and exclusions.
- Break work into small, verifiable milestones.
- State the objective, in-scope changes, constraints, acceptance criteria and required tests for each milestone.
- Require an audit of existing files before edits and avoid unnecessary rewrites.
- Require actual test output and production-build results before declaring success.
- Make assumptions and unresolved decisions explicit.
- Do not invent completed work, test results or validated user demand.
- Do not expand scope without approval.

This document defines the intended product and production plan. It does not authorize code generation or implementation by itself.