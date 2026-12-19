# Tabelform — Product Brief

**Status:** Product direction settled; ready for implementation planning  
**Name:** Tabelform, from 2026-12-04; the working codename before that was `CleanSheet`  
**Primary goals:** Build a credible portfolio project and create a tool that real people can use  
**Development approach:** Build and validate incrementally  
**Budget:** ₦0; free tools and services only  
**Planning estimate:** Approximately 20 focused working days, subject to technical findings

## 1. Product vision

Tabelform is a browser-based CSV cleaning tool that helps users clean messy data, preview changes, and save reusable recipes for repeating the same workflow on future files.

The core promise is:

> Clean a CSV, save the steps, and preview what will happen when you reuse them on another file before applying the changes.

Tabelform should make data cleaning understandable and predictable without requiring users to write code or set up a complex data-processing environment.

The product's credibility will come from reliable behavior, transparent warnings, and tested guarantees—not from claiming to be revolutionary or offering a large number of features.

## 2. Goals and success criteria

Tabelform has two goals, neither of which is prioritized over the other at this stage.

### Portfolio goal

Demonstrate the ability to design, build, test, document, and deploy a useful software application.

Evidence should include:
- A working, polished application.
- A clear separation between data-processing logic and the user interface.
- Reliable CSV parsing and transformation behavior.
- Automated tests covering important edge cases.
- Documented limitations and security considerations.
- A reproducible setup and a convincing end-to-end demonstration.

### Real-world usefulness goal

Determine whether people can use Tabelform to complete a real CSV-cleaning task and understand what will happen when they reuse a recipe.

Evidence should include:
- Representative workflows tested during development.
- Feedback from actual use where feasible.
- Successful recipe replay on compatible files.
- Clear handling of incompatible files and unexpected input.
- A record of observed problems and changes made in response.

A successful demo alone does not prove market demand. Equally, inconclusive early user feedback does not invalidate Tabelform as a portfolio project.

## 3. Initial workflow

The provisional demonstration workflow is **customer and inventory import preparation**. This is a practical starting point, not a validated target market.

The intended workflow is:

1. Import a CSV file.
2. Inspect its columns and values.
3. Select the correct header row if necessary.
4. Apply cleaning operations.
5. Preview the resulting data and relevant change counts.
6. Save the operations as a recipe.
7. Load another CSV and replay the recipe.
8. Review compatibility warnings and the complete proposed result.
9. Confirm the replay or cancel it.
10. Export the cleaned data.

The application must not silently apply a recipe to a file whose structure is incompatible with its requirements.

Survey and research exports remain alternative workflows to explore if development feedback suggests the initial scenario is not compelling.

## 4. MVP scope

### A. CSV import and inspection

- Import CSV files locally in the browser.
- Parse quoted fields, delimiters, and embedded newlines correctly.
- Allow the user to choose the header row.
- Display a useful preview of the imported data.
- Handle duplicate column names transparently.
- Report parsing problems clearly rather than silently misreading data.
- Preserve cell contents as text where possible, using null for genuinely missing values where appropriate.
- Keep import settings available to recipe replay when they affect how a file is interpreted.

### B. Core cleaning operations

The initial MVP includes four operations:

1. Trim leading and trailing whitespace.
2. Remove empty rows.
3. Remove duplicate rows according to explicit, understandable rules.
4. Handle missing values using clearly defined user-selected behavior.

Case conversion is optional and should only be included if the core workflow remains within scope.

Operations must be deterministic, previewable, and testable. Their effects should be explained in ordinary language.

### C. Recipe management

- Save recipes locally without requiring an account.
- Load and validate saved recipes.
- Record the import settings and ordered operations required to reproduce the workflow.
- Identify missing columns referenced by operations.
- Distinguish incompatible changes from harmless extra columns.
- Warn about relevant data-type or structural differences where they can be detected reliably.
- Show the full proposed result before applying a replay.
- Allow cancellation without changing the current working result.
- Validate recipe structure before processing it.

A recipe is a sequence of transformations and settings, not a guarantee that every future file will be compatible.

### D. Preview and change reporting

Before applying a recipe, Tabelform should calculate the proposed operations against a separate working result and display meaningful consequences, including where applicable:

- Rows removed.
- Values changed.
- Columns affected.
- Missing or incompatible columns.
- Import or parsing issues.
- Warnings that require the user's attention.

Preview counts must describe the complete ordered recipe, not merely the first visible sample of rows.

The user must be able to cancel without modifying the current working table.

### E. Export

- Export the cleaned result as CSV.
- Keep the original uploaded file separate and available for download.
- Explain that CSV export may change quoting, encoding, byte-order marks, or line endings.
- Detect potentially dangerous spreadsheet formula-like values and explain the relevant risks.
- Make any safety-related export choice explicit.
- Avoid claiming universal formula-injection protection.

### F. Basic usability

- Provide a clear, responsive interface.
- Make import, inspection, cleaning, recipe replay, and export easy to follow.
- Provide understandable empty states, errors, warnings, and success messages.
- Include a small, clearly labelled sample dataset for demonstration.
- Keep the application useful without an account or paid service.

## 5. Technical direction

- **Application:** Browser-based web app.
- **Frontend:** React, TypeScript, and Vite.
- **Processing:** Local browser processing; no required backend or paid API.
- **Persistence:** Local storage for recipes and appropriate preferences.
- **Architecture:** Keep CSV processing, transformation rules, recipe validation, and export safety separate from React components.
- **Parsing performance:** Consider a Web Worker if testing shows that parsing or processing blocks the interface.
- **Testing:** Automated unit and integration tests, plus a small number of end-to-end tests.
- **Deployment:** Use a free deployment option if its terms and limits remain suitable.

The application must never execute imported data as code.

## 6. Data preservation and integrity

Tabelform must distinguish between preserving the original file, preserving parsed cell values, and preserving the exact bytes of an exported file.

### Original file

Keep the uploaded original unchanged and separate from working transformations. Provide an option to download that original.

### Parsed values

Preserve cell values as text unless the user explicitly requests a transformation that changes them. Test important cases such as leading zeros, long identifiers, empty values, Unicode text, quoted delimiters, and embedded newlines.

### Exported file

Do not promise that an ordinary CSV import-and-export cycle produces a byte-identical file. The serialization process may change formatting details even when the logical cell values remain the same.

Use record indexes rather than assuming that CSV record numbers always correspond to physical line numbers, because quoted fields can contain embedded newlines.

### Recipe replay

A replay must be validated before it is applied. The preview must represent the full ordered sequence of operations. Cancelling must leave the current working data unchanged.

## 7. CSV formula-injection safety

Spreadsheet software may interpret some imported text as formulas. Values beginning with characters such as `=`, `+`, `-`, `@`, or certain control characters can require special attention. Quoting and escaping alone do not provide a universal guarantee across spreadsheet applications.

The MVP should:
- Detect and report suspicious values using documented rules.
- Distinguish detection from actual mitigation.
- Avoid corrupting ordinary negative numbers and international phone numbers.
- Test dangerous-looking values alongside legitimate values.
- Document export behavior and limitations.
- Test representative outputs in Excel and LibreOffice where feasible, including save-and-reopen behavior.

Tabelform must not claim that its exports are universally safe against formula injection unless that claim is supported by appropriately scoped testing.

## 8. Testing and acceptance criteria

The MVP is not complete until the following behaviors have been tested.

### Import and transformation tests
- Correct handling of quoted fields, embedded delimiters, and embedded newlines.
- Clear handling of malformed or unsupported input.
- Correct results for each supported cleaning operation.
- Stable behavior with duplicate headers, missing values, and empty rows.
- Preservation of text identifiers and leading zeros during processing.

### Recipe tests
- Valid recipes can be saved, loaded, and replayed.
- Invalid recipe structures are rejected safely.
- Missing referenced columns are detected.
- Extra columns are handled according to documented compatibility rules.
- Preview results match the operations that would actually be applied.
- Cancelling a replay leaves the working data unchanged.
- Replaying the same recipe against the same compatible input produces deterministic results.

### Preservation and export tests
- The original file remains unchanged and can be downloaded.
- Tests distinguish cell-value preservation from byte-for-byte preservation.
- CSV quoting, line endings, encoding, and relevant edge cases are covered.
- Formula-like values and leading control characters are tested.
- Legitimate negative numbers and international phone numbers are not silently corrupted.
- Export warnings and choices behave as documented.

### End-to-end tests
At minimum, demonstrate one successful clean-save-replay-export workflow and one incompatible-recipe workflow in which the user can review the issue and cancel safely.

Test reports must reflect actual results. A successful build is not evidence that every feature or edge case has been verified.

## 9. Scope exclusions

The initial MVP will not include:

- XLSX import or export.
- Automatic date and number conversion.
- Batch processing of multiple files.
- User accounts or cloud synchronization.
- Paid APIs or AI-powered cleaning.
- Advanced statistics, charts, or dashboards.
- A public recipe library.
- Manual cell-by-cell editing.
- Execution of imported code or formulas.
- Claims of universal spreadsheet safety.

These features may be reconsidered after the core CSV workflow is reliable and user feedback justifies expansion.

## 10. Development and validation approach

Begin building without a separate, multi-day market-research phase. Validate the product as it develops.

Use representative CSV fixtures from the beginning. Include ordinary messy files and deliberately altered versions for recipe replay, such as renamed or missing columns, additional columns, unexpected values, and potentially dangerous spreadsheet content.

Compare relevant behavior in existing tools when a concrete design question arises. Record observed behavior rather than assuming Tabelform has a competitive advantage.

Seek feedback from real users when feasible. Treat limited traffic or a small number of responses as inconclusive rather than proof of success or failure.

### Planning estimate

Approximately 20 focused working days is the initial planning estimate, not a guarantee. At five or more focused hours per day, a four-week working schedule may be a reasonable planning target, provided the core scope remains controlled.

Build in stages, verify each stage, and revise the estimate when real implementation results reveal additional work. Do not cut essential data-integrity tests to meet a deadline.

## 11. Naming and public presentation

The project was renamed from the working codename `CleanSheet` to `Tabelform` on 2026-12-04, then checked for relevant existing products, repositories, package registries, domains and naming conflicts. What that check covered and what it did not is recorded in `README.md`.

The check reached no official trademark register, so the name is collision-checked and not trademark-cleared; public material must not claim legal clearance.

The public project presentation should accurately explain:
- The problem the application addresses.
- The supported workflow and operations.
- The recipe replay and preflight behavior.
- The architecture and testing approach.
- Known limitations and safety decisions.
- What has actually been implemented and verified.

## 12. Definition of done

The MVP is ready to present when a user can import a CSV, clean it, save a recipe, replay that recipe against another compatible file, understand incompatibility warnings, cancel without unwanted changes, and export the result.

The implementation must be supported by meaningful automated tests, a successful production build, documented limitations, and a reproducible demonstration.

**Final principle:** Tabelform should earn trust by showing users what it will do, preserving what it can genuinely preserve, and being explicit about what it cannot guarantee.