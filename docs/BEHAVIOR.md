# Tabelform — Behavior Spec (Addendum 2)

Authority: this file defines intended behavior. Tests assert it. Changing it requires planner approval.
Companion to the Product Brief and Product Outline Addendum. Nothing here removes or replaces them.

## 1. Data model decisions
- D1: Every cell is a string. Missing value = "" (empty string). No null. No type inference.
  Papa Parse must run with dynamicTyping false. Leading zeros and long identifiers must survive.
- D2: Parse with header:false. Headers are built by Tabelform. Each column gets a stable internal id.
  Display names for duplicate headers: "Name", "Name (2)", "Name (3)".
- D3: Recipes reference columns by header name, exact and case-sensitive, after trimming the header.
  Duplicate names are referenced as name plus occurrence number (1-based). No fuzzy matching in MVP.
- Record numbers are record indexes (1-based, data records only), never physical line numbers.

## 2. Import
- Delimiter: auto-detect, with manual override (comma, semicolon, tab, pipe).
- Encoding: UTF-8 default, with manual override (UTF-8, Windows-1252, ISO-8859-1). Strip a leading BOM from the first header.
- Header row: user selects which record is the header; records above it are ignored and shown as ignored.
- Ragged rows: short rows are padded with ""; long rows keep extra cells and trigger a warning.
  Never silently drop cells or rows. Warning lists record indexes.
- Duplicate or empty header names: warning; empty header gets "Column N".
- Malformed CSV (e.g. unterminated quote): show parser errors with record index; do not guess.
- Limits: warn above 20 MB or 200,000 rows; hard stop above 50 MB or 500,000 rows with a clear message. (Revisit after performance tests.)
- Move parsing/preview to a Web Worker only if the main thread blocks over about 200 ms on the 100k-row fixture.

## 3. Operations (applied in recipe order; each takes explicit column scope)
- Trim: JS String.prototype.trim semantics on cells in scope (all columns by default). Zero-width spaces are not trimmed (documented limitation).
- Remove empty rows: a row is empty if every cell is "" after trimming (comparison only; cells are not modified by this operation).
- Remove duplicates: options = key columns (default: all columns), keep first or keep last, case-sensitive (default) or insensitive,
  compare-after-trim (default off). Surviving rows keep their original relative order and original values.
- Handle missing values: modes = (a) drop rows where any/all selected columns are "", (b) fill "" in selected columns with a user-entered literal.
  Scope must be explicit; no default of "all columns" for fill.
- Case conversion: deferred, not in MVP.
- Invalid parameters (unknown column, empty key list where one is required, etc.) are rejected before running. No partial application.

## 4. Change counts (per step and cumulative)
- Rows removed (step) = rows entering the step minus rows leaving it.
- Values changed (step) = cells in surviving rows whose string differs from the step input. Cells in removed rows are not counted as changed.
- Columns affected = columns with at least one changed value, plus key columns for dedupe/removal rules that removed rows.
- Cumulative figures compare the final result to the dataset at the start of the recipe, not the sum of steps.
- Preview counts always describe the complete ordered recipe, never only the visible sample rows.

## 5. Recipe compatibility (replay preflight)
- Blocking: an operation references a column that does not exist in the new file. Replay cannot be confirmed.
  The user can cancel or import a different file. No partial replay, no auto-skipping in MVP.
- Harmless (listed, not blocking): extra columns (left untouched and kept in output), different column order.
- Warning: import settings differ from the recipe's saved settings (delimiter, header row, encoding); the recipe's settings are shown and used.
- Recipe invalid (fails Zod) or unsupported schemaVersion: rejected with an explanation; the app keeps working.
- Cancel never changes the current working dataset. Preview never mutates it.
- Same recipe + same input = identical output (deterministic).

## 6. Recipe storage
- localStorage, namespaced keys, one key per recipe, plus a small index key. Each recipe has schemaVersion (start at 1), name, importSettings, operations, createdAt, updatedAt.
- A corrupted recipe is isolated and reported; other recipes still load.
- Handle quota-exceeded and unavailable-storage errors with a clear message. Never store CSV data in localStorage.
- Include a migration stub for future schema versions.

## 7. Export and safety
- Export cleaned CSV: UTF-8, optional BOM (for Excel), choice of CRLF or LF (default CRLF).
- Original-file download is separate from cleaned export.
- Explain that export may change quoting, encoding, BOM, and line endings. No byte-identical claim.
- Formula-like detection (documented, tested): a cell is flagged if it starts with "=" or "@", or a tab or carriage return,
  or starts with "+" or "-" and is NOT a plain number and NOT phone-like (digits, spaces, hyphens, parentheses after the sign; e.g. +234 803 000 0000).
- Default: warn only, with flagged counts and examples. Mitigation (prefixing flagged cells so spreadsheets read them as text) is an explicit user choice,
  with the change shown and counted. Never automatic.
- Never claim universal formula-injection protection. State what was tested (Excel, LibreOffice) and what was not.

## 8. Schedule changes (supersede Addendum section 6 where they conflict)
- Day 0: Prompt 0 foundation (repo tooling, CI, smoke e2e, scope guards).
- Each sprint: 4 build days plus 1 buffer/verification day; accessibility basics in every sprint's definition of done.
- Playwright and GitHub Actions CI exist from Day 0.

## 9. Deferred or awaiting approval
- Case conversion; recipe JSON file export/import (needs approval); column rename mapping; Web Worker (only if measured).

## 10. Amendments after P2 (supersede earlier text where they conflict)
- Long rows: extra cells beyond the header width become synthetic columns (name "", rawHeader "", synthetic true, display "Extra 1", "Extra 2", ...). All rows are padded to the same width. One warning (extra-columns-added) is emitted. Nothing is ever dropped.
- Short rows are padded with "" and warned about relative to the header width. Padding that only reaches a synthetic column is silent.
- Column identity: Column.name is the trimmed header; recipes reference (name, occurrence). An empty header has name "" and display "Column N" (N = 1-based position). Empty and synthetic columns share one occurrence counter.
- Display names are always unique, computed left to right by columnDisplayNames(columns). A header column always keeps its own literal text; collisions get the next free numeric suffix (e.g. headers Name, Name, Name (2) display as Name, Name (3), Name (2)).
- Unnamed and synthetic columns cannot be selected by name as an operation scope in the MVP (shown greyed). "All columns" scopes include them.
- Limits: MB means MiB (20 MiB warn, 50 MiB hard stop). Row limits count all parsed records including the header (500,000 hard stop triggers at 500,001 records).
- Delimiter: detection samples the first 50 records. The comma-fallback warning is suppressed only when none of the candidate delimiter characters (comma, semicolon, tab, pipe) occurs anywhere in the decoded text. Known limitations: a single-column preamble above the header can mask the real delimiter (user must override); a candidate character only inside quoted fields still triggers the warning.
- UTF-8 replacement warning is hedged ("may contain invalid bytes") and suggests Windows-1252.
- Warnings carry structured data: columnPositions (1-based) and columnsAdded where relevant; recordIndexes are capped at 100 with recordCount giving the true total.
- UI: the table preview shows the first 100 rows with the total row count; the header row picker offers the first 20 records; limits are shown before a file is chosen.
- Web Worker: deferred until measured in a real browser. Trigger stays at about 200 ms main-thread blocking on the 100k-row fixture.
- Fixtures: existing fixtures are frozen; new ones are append-only and must be listed in the manifest.

## 11. Amendments after P3
- The session keeps the imported dataset immutable. The working dataset is derived by a pure function applyOperations(dataset, operations), which also returns per-step reports.
- A row is empty if every cell is "" after trimming (this includes padded short rows).
- Import warnings keep imported-file record indexes and are labelled as such. They are never renumbered after row removal.
- The preview shows 100 rows per page with page controls and the exact total row count. This replaces "first 100 rows" in section 10.
- The Home status line reads: "In development — CSV import works; cleaning, recipes and export are not built yet."
- End-to-end test timeouts: webServer timeout 120 s, per-test timeout 60 s. Assertions are never relaxed.

## 12. Amendments for the cleaning workspace
- Route /clean is the cleaning workspace. With no imported data it shows an empty state linking to /import.
- Trim changes data cells only. Header names are not modified (Column.name is already the trimmed reference name; rawHeader is retained).
- Core function applyOperations(dataset, operations) is pure and deterministic. It never mutates its input. It returns either { ok:true, dataset, rowSources, steps, cumulative } or { ok:false, errors } with the failing step index. Never partial application. All results are plain data (no classes or functions) so they can later cross a Worker boundary.
- rowSources[i] is the 1-based imported data-record index of working row i. Removed rows are reported by imported-file record index.
- Step reports contain exact counts for the complete result: rowsIn, rowsOut, rowsRemoved, valuesChanged, columnsAffected, plus capped examples (at most 20 changed values and 20 removed rows).
- Cumulative figures compare the final working dataset with the imported dataset (not the sum of steps), using rowSources.
- Steps are a user-built ordered list kept in memory. Removing a step recomputes the working dataset from the imported dataset; this is the undo. Reordering and saving as a recipe are not part of this milestone.
- Previewing a step never changes the working dataset or the step list. Cancelling leaves them unchanged.
- Steps are cleared, with a visible notice, when the imported data changes (new file, or changed import settings).
- Unnamed and synthetic columns cannot be chosen by name as a Trim scope; they are shown greyed with the reason. "All columns" includes them.
- The table in both Imported and Cleaned views shows 100 rows per page with page controls and the exact total row count.
- Zod is used for operation parameter schemas (src/core/schemas); recipe schemas come later.

## 13. Amendments for duplicates and missing values
- Remove duplicates: options are key scope (all columns, or selected named columns), keepFirst/keepLast, caseSensitive (default true), compareAfterTrim (default false). Trim and case apply to comparison only; cells are never modified by this operation. Surviving rows keep original relative order. Keys are built collision-free (no ambiguity between ["a,b","c"] and ["a","b,c"]). Case-insensitive comparison uses toLowerCase (not locale-aware; documented limitation). Rows whose key cells are all "" are equal to each other.
- Duplicate report: rowsRemoved; examples (max 20) of removed rows with their imported record index and keptRowSource; valuesChanged 0; columnsAffected = key columns when rows were removed.
- Handle missing values: missing means "" only. Whitespace-only is not missing unless trimmed first; the preview notes how many whitespace-only cells exist in scope. Modes: dropRows (match any or all selected columns) and fill (literal value). Scope is explicit named columns only. Fill value is a string of 1 to 1000 characters.
- Missing-value report: fill -> valuesChanged = cells filled, columnsAffected = columns with at least one fill; dropRows -> rowsRemoved, columnsAffected = scope columns.
- Pagination (100 rows per page) is implemented as of P4 and applies to the import preview and the cleaning workspace.
- The Home status line reads: "In development — CSV import and cleaning (trim, empty rows, duplicates, missing values) work; recipes and export are not built yet." Strings elsewhere that say cleaning is not built are updated to match.
- A Web Worker for parsing and cleaning (with progress and cancellation) is planned after the four operations exist and before recipe replay is built.

## 14. Amendments for the Web Worker
- Parsing, cleaning and previews run in one long-lived module Web Worker, created lazily and reused. The worker is stateful: it caches the imported dataset for the current import revision, so apply and preview requests send only the operations and the revision.
- The original bytes stay on the main thread (the download must return the exact original). The worker receives a copy of the bytes.
- Requests carry an id; the main thread ignores results of superseded requests. Cooperative cancellation is not possible during synchronous work; this limitation is documented. There is no progress bar: the UI shows the same indeterminate status messages ("Reading and parsing…", "Applying steps…").
- If the worker has no cached dataset for a revision (for example after a worker restart), it answers needImport and the main thread resends the bytes and repeats the request.
- Results and errors are plain data, identical to the main-thread results.
- If Web Workers are unavailable or the worker fails to start, the application falls back to running the same core functions on the main thread and shows a notice. It keeps working.
- Preview freshness: "Add step" must add exactly the configuration that was previewed. If the form changes after a preview, the preview is marked out of date and "Add step" is disabled until the user previews again.
- The worker does no network access and no code execution from imported data.

## 15. Amendments for recipes (Sprint 3)
- Recipe v1 fields: id, name (trimmed, 1 to 80 characters, unique case-insensitively), schemaVersion (1), importSettings (delimiter auto/comma/semicolon/tab/pipe, encoding, headerRecordIndex 1 to 20), operations (1 to 50, validated by the operation schemas), sourceColumns (names and occurrences only, informational), createdAt, updatedAt. Unknown fields are rejected. No file name and no data are ever stored.
- Storage: localStorage through an injected storage interface. Keys: tabelform:recipes:v1:index and tabelform:recipes:v1:item:<id>. Maximum 50 recipes and 100 KB per recipe. A corrupted or invalid item is isolated and reported; it never hides other recipes and is never deleted automatically. A missing or corrupt index is rebuilt by scanning keys. Quota-exceeded and storage-unavailable errors are reported clearly. Writes roll back if the index write fails.
- Recipes created by a newer schemaVersion are rejected with an explanation; the app keeps working. A migration stub exists for later versions.
- Replay target is a freshly imported file, imported with the recipe's saved import settings and staged separately. Cancel leaves the current session unchanged. Confirm replaces the working file and step list with the staged file and the recipe's steps.
- Compatibility (pure core function): blocking = any referenced column (name, occurrence) missing in the new file (listed with step index); the whole replay is blocked, with no partial replay and no remapping in the MVP. Harmless (listed) = extra columns, reordered columns, source columns that are absent but not referenced. Warnings = import warnings of the new file, a referenced column that is entirely empty, a changed occurrence count for a referenced duplicate header. No data-type checks exist because all cells are text.
- After a passing compatibility check, the full projected result and per-step and cumulative reports are computed by the worker before the user confirms.
- Recipe JSON export/import, remapping of renamed columns, and recipe sharing are not part of the MVP.

## 16. Amendments for the recipe screens
- Recipe importSettings store the user's choices: delimiter "auto" or the literal character (, ; tab |) as chosen, the encoding, and headerRecordIndex. Words like "comma" in section 15 are labels.
- A recipe is saved from the cleaning workspace ("Save steps as recipe", needs at least one step) and managed on /recipes (list, rename, delete, view steps, show problems with discard). There is no replay on these screens until the replay milestone.
- sourceColumns = all named columns (name, occurrence) of the imported dataset; if the dataset has more than 500 named columns it is stored as an empty list.
- When a name collides (case-insensitive) the UI may suggest a free name, but the user confirms it; the store never renames silently. At the 50-recipe limit saving is blocked with a message to delete one; nothing is evicted automatically.
- Deleting a recipe and discarding a corrupted item each require a two-step inline confirmation.
- The UI reads the store on load, after every change, and on the browser "storage" event (changes from other tabs). If browser storage is unavailable, the screens say so and the rest of the app keeps working.
- Steps whose scope is "all columns" (Trim all, Remove duplicates with all-columns keys) are not column references and never block. When a recipe containing such a step is replayed on a file with a different column count, the preflight shows a warning (code all-columns-scope-column-count-changed) because the result can differ.
- The Home status line after the recipe screens: "In development — CSV import, cleaning and saving recipes work; replaying recipes and export are not built yet."

## 17. Amendments for recipe replay
- The worker holds two dataset slots: current and staged. stageImport replaces the staged slot. projectReplay applies a recipe's operations to the staged dataset and never touches current. commitStaged makes the staged dataset the current one and clears staged. discardStaged clears staged (idempotent). apply and preview always use current. If a requested staged revision is missing (for example after a worker restart) the worker answers needStagedImport and the engine resends the staged bytes once.
- The replay screen retains the staged file's bytes; the engine only references them (no extra copy) until commit or discard.
- Replay flow (screen built in a later milestone): choose a recipe, choose a file, the file is imported with the recipe's saved import settings (the user may override them for this file; any difference is shown as a note), the pure compatibility check runs, and if nothing blocks, the worker projects the full result. The screen shows a cumulative summary, per-step reports, warnings, info and a paged projected table. A blocked replay can never be confirmed.
- Cancel, or leaving the page without confirming, discards the staged data and leaves the current workspace unchanged. Confirm replaces the workspace file, its settings and its steps with the staged file and the recipe's steps (steps stay editable and removable; no "steps cleared" notice).
- New non-blocking warning all-columns-scope-column-count-changed: the recipe contains a step with an "all columns" scope (Trim all, or Remove duplicates with all-columns keys), the recipe's sourceColumns is not empty, and the number of named columns in the new file differs from the number of named columns in sourceColumns.
- Determinism: the same recipe, the same file and the same settings always give identical reports.
- The Home status line after the replay screen: "In development — CSV import, cleaning and recipes (save and replay) work; export is not built yet."

## 18. Amendments for the replay screen
- Route /replay/:recipeId is entered from the "Replay" button on /recipes. An unknown or invalid recipe id shows a clear message with a link back to /recipes.
- Flow and states: choose a file; staging ("Reading and parsing <file>…", role=status); import failed (the normal import error panel with recovery: choose another file or change the import settings for this file); blocked (missing referenced columns listed with step numbers; no confirm control exists); projecting ("Applying the recipe…"); ready (cumulative summary, per-step reports, warnings, info, paged projected table with an Imported/Projected toggle and changed-cell markers, Confirm and Cancel); confirming.
- The file is imported with the recipe's saved import settings. The user may override delimiter, encoding and header row for this file; an override restages the file and is listed as a note.
- Revisions: one monotonically increasing integer is allocated for every import attempt (active or staged) and never reused. The import session and the replay session keep activeRevision and stagedRevision separately, and every response is compared with the revision captured when the request was made.
- Staged imports are serialized: a newer file or settings change supersedes the older one; the rejection of the superseded request is ignored.
- Confirm calls commitStaged, then the import session and cleaning session adopt the staged import result and the recipe's steps WITHOUT importing again and WITHOUT showing the "steps cleared" notice. The workspace is then shown on /clean with a status message naming the recipe and the file. If a workspace with a file already exists, the confirm area states that its file and steps will be replaced.
- Cancel, a route change or unmounting the screen calls discardStaged and leaves the current workspace untouched.
- If the worker is lost while a staged import is held, the screen restages once automatically from the retained bytes; if that fails it shows an error with a "Try again" control.
- The replay screen shows the same cumulative numbers and per-step reports that the workspace shows after confirming.
- The Home status line after the replay screen: "In development — CSV import, cleaning and recipes (save and replay) work; export is not built yet."

## 19. Amendments for export (Sprint 4)
- Export serializes the working dataset (after all steps) as CSV. Defaults: UTF-8 without BOM, CRLF line endings, comma delimiter. Options: BOM on/off (the UI explains that Excel on Windows may need it for accented characters), line ending CRLF or LF. Fields are quoted when they contain the delimiter, a double quote, CR or LF, or have leading or trailing spaces. Every record, including the last, ends with the chosen line terminator. The UI states that export may change quoting, encoding, BOM and line endings; there is no byte-identical claim.
- Headers: the raw header text of each original column is exported; synthetic columns use their generated display name (for example "Extra 1"); empty and duplicate headers are kept as they were. The export screen states how many columns have empty, duplicate or generated headers.
- File name: the original file name without its extension plus "-cleaned.csv"; characters invalid in Windows file names are replaced by "-"; fallback "cleaned.csv".
- The original-file download remains a separate control that returns the exact retained bytes.
- Formula-like detection runs on the final exported values, headers included. A value is flagged if its first character is "=" or "@", a tab or a carriage return; or if its first character is "+" or "-" and the value is not a plain number (^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$), not phone-like (^\+[\d\s().-]{5,}$) and not a lone "+" or "-". Values that merely contain those characters later are not flagged.
- Default behavior is warn only: counts, affected columns and up to 20 examples (imported record index, column, value). Mitigation is an explicit option: "Prefix flagged values with an apostrophe so spreadsheets read them as text". When chosen, the UI shows how many values will change; only flagged values are prefixed; nothing is ever changed automatically. No claim of universal protection is made; the documentation lists what was tested in Excel and LibreOffice and what was not.
- Export runs in the worker through two requests: analyzeExport (summary and flagged statistics) and exportCsv (bytes, transferred). The worker caches the last apply result keyed by revision and the operations; the cache is cleared when the current dataset changes. The main-thread fallback computes the same results. All results are plain data.
- The Home status line after the export screen: "In development — CSV import, cleaning, recipes and export work; polish and deployment are still in progress."

## 20. Amendments for the export screen
- The export screen is one section, "Export cleaned CSV", on /clean below the steps panel. It is available whenever the working data is ready (also with zero steps, where it re-serializes the imported data; the screen says so).
- The section automatically analyzes the final working data (rows and columns, header notes, formula-like summary) when the data or the steps change, shows "Checking the export…" while it runs, and ignores stale results. The download button is disabled until the analysis matches the current data and steps.
- Options: BOM checkbox (default off, with the Excel explanation); line ending radio (CRLF default, LF); when formula-like values were found, a checkbox "Prefix these values with an apostrophe so spreadsheets read them as text" (default off) that states how many values will change in the exported file and that the data in Tabelform is not changed.
- Formula-like warning copy: counts, the affected columns by display name, up to 20 examples (imported record number, column, value with hidden characters made visible), and the statements that this check covers common patterns only and that Tabelform cannot guarantee a file is safe to open in every spreadsheet program. When nothing was found the screen says only that no values starting with formula characters were found by this check.
- The screen states that the exported file is rebuilt from the cleaned data, that quoting, encoding, BOM and line endings may differ from the original, and that it will not be byte-identical to the original.
- Header notes: when empty, duplicate or generated headers exist, one line gives the counts.
- Download: the file name comes from exportFileName; messages: "Preparing the file…" (status), then success naming the file, rows, columns, bytes and the number of prefixed values; errors use an alert. A separate, clearly labelled "Download original file (unchanged)" button in the same section returns the exact retained bytes using the same download lifecycle as the import screen.
- Protocol: analyzeExport and exportCsv responses wrap their payload in "result" like apply and preview responses. The exported bytes are transferred.
- The Home status line after the export screen: "In development — CSV import, cleaning, recipes and export work; polish and deployment are still in progress."

## 21. Amendments for the accessibility pass
- Every page has a skip link to the main content, the landmarks header, nav, main and footer, exactly one h1 and no skipped heading levels. The document title includes the page name ("Import - Tabelform" and so on); the Home title stays "Tabelform".
- After a route change focus moves to the new page's h1.
- Every horizontally scrollable container (data tables, example tables, replay tables) is keyboard focusable (tabindex 0), has role "region" and an accessible name.
- Live regions that announce progress exist in the page before their content changes.
- Choices that affect safety are never hidden behind a disclosure: when formula-like values are found the apostrophe-prefix option and its count are visible without opening anything. Purely cosmetic options (BOM, line ending) may stay in a disclosure.
- Automated checks: axe-core runs in the end-to-end suite on every route and key state at 1440 px and 375 px and must report no serious or critical violations. Automated checks do not prove full accessibility; the README says so.
- Download flake rule: a download test that fails is investigated with repeated runs and traces; byte-level assertions may read the same bytes from the Blob the page creates, provided one separate test per flow proves that a real browser download event fires with the correct suggested file name.

## 22. Amendments for the evidence-driven copy, the sample dataset and the error boundary
- Evidence: verification/spreadsheets.md records what Excel 16.0 and LibreOffice 26.8 did with exported files on one machine. UI copy follows it and never claims that an export is safe.
- Export copy. BOM explanation: "Excel on Windows needs a BOM to read any non-ASCII text (accents, Yoruba and other scripts, emoji). Some other tools do not expect a BOM." Apostrophe option: it must also say that in spreadsheet programs the apostrophe stays visible in the cell and becomes part of the value if the file is imported into another system. General note near the download: spreadsheet programs may reformat values when they open a CSV (leading zeros, long numbers and date-like text can change); the file keeps the values as they are; to keep them as text use the program's text import instead of opening the file directly.
- Export summary gains nonAsciiCellCount: the number of cells and headers that contain a character above U+007F. When it is greater than zero the export screen shows one sentence with the count saying that Excel on Windows shows those characters garbled unless the BOM option is on. The BOM stays off by default.
- Sample dataset: a small fictional customers file bundled with the application (no network), labelled "Sample data (fictional)", containing deliberately messy rows: extra spaces, blank rows, exact and case-variant duplicates, missing values, leading-zero identifiers, a value with a comma, non-ASCII names, and a few harmless formula-like values. It uses only fictional values (example.com style addresses and obviously fake phone numbers). "Try the sample file" appears on Home and in the import empty state and loads through the normal import path with the file name "sample-customers.csv".
- Error boundary: a top-level boundary shows a friendly message (the files never left the device), a Reload button, a link to Home, the technical error text in a collapsed details element and moves focus to its heading. It sends nothing over the network.

## 23. Amendments for the export delimiter (supersede section 7 and section 19 where they conflict)
- The exported file uses the delimiter the data was read with. The resolved delimiter of the current
  import (`settingsUsed.delimiter`, one of `,` `;` TAB `|`) is the export delimiter; "auto" never reaches
  export because it is resolved during import. When the import fell back, the export uses `,`, which is the
  fallback itself, so nothing new is introduced.
- This supersedes the "comma delimiter" default in section 19. Section 19's quoting rule already reads
  "quoted when they contain the delimiter" and now has a delimiter to consult: a field is quoted when it
  contains the export delimiter, a double quote, CR or LF, or has leading or trailing whitespace. Comma is
  not a quoting trigger in a `;`, `|` or TAB export, and those characters are not triggers in a comma export.
- Quoting is decided per field against the export delimiter only, before the apostrophe mitigation prefix
  is added; a mitigated value is quoted because it now starts with `'` only if it meets the same rule. The
  mitigation never changes the delimiter.
- There is no export delimiter control. The export screen states which delimiter the downloaded file uses,
  in one sentence, next to the existing quoting/encoding/BOM/line-ending statement, and says it matches the
  one the file was read with. A manual override is not part of this behaviour and needs its own amendment.
- Round-trip requirement: re-importing an exported file with the delimiter it was exported with must give
  back the same cells, including cells that contain the delimiter, quotes, TAB or `|`. This is the testable
  core of the rule and needs a fixture pair per non-comma delimiter.
- Recipe compatibility is unchanged: a recipe still stores `importSettings.delimiter` and replay imports with
  it; export inherits whatever that replay resolved. No recipe field is added, so stored recipe schema
  version 1 keeps working and no migration is needed.
- The byte-level contract in section 19 ("every record, including the last, ends with the chosen line
  terminator") is unchanged, and the no-byte-identical-claim rule from section 7 still applies: the export is
  still rebuilt from cleaned data and may differ from the original in quoting, encoding, BOM and line endings.

## 24. Amendments for the subpath mount and the static-host deep link
- The site is built for one mount prefix, `/tabelform/`, stated once in `mount-path.ts`. Vite uses it as
  `base`, and the router's `basename` is that same value read back from `import.meta.env.BASE_URL`. Routes in
  this document keep their leading-slash form (`/clean`, `/replay/:recipeId`); the prefix is a hosting detail
  and never part of a route or of a recipe.
- A deep link the host cannot serve reaches the app through `public/404.html`. The fallback records the
  requested path with its query and hash in the tab's `sessionStorage` under `tabelform:deep-link:v1`, then
  reloads the mount point. Before the first render `src/main.tsx` reads that entry, deletes it and rewrites the
  address bar to the mounted route, so the router opens the requested route instead of Home. No screen's
  behavior changes once it is there.
- The handoff is single-use: after it is consumed, a later visit to the mount point opens Home. An unknown
  route still reaches the in-app not-found view; the fallback never invents a route and never redirects
  off-site.
- The parked value is only a path, query and hash, and it is validated before use: a value that is absent,
  longer than 512 characters, or does not begin with exactly one `/` is ignored, so the entry cannot become a
  protocol-relative or cross-origin target.
- A blocked `sessionStorage` costs only the deep link. The fallback writes inside a guard and the app still
  loads at the mount point.
- The fallback ships as a built file and is graded by `check:dist`, which scans the built HTML for debug
  leftovers, request targets and `.env` values. `check:scope` continues to cover `src/` only.

## 25. Amendments for the shipped-state home copy (supersede the status line in section 19 and section 20)

- The Home status line reads: "CSV import, cleaning, recipes and export all work. Everything runs in
  your browser — your files are never uploaded."
- Both earlier carriers of the old line, section 19 and section 20, are superseded here. The sentence is
  withdrawn because it has become false, not because it was ever wrong. Tabelform has been served from
  GitHub Pages at `/tabelform/` since 2026-12-05 and `deploy-pages.yml` publishes only a `main` commit
  whose CI run on a `push` event concluded `success`, so "polish and deployment are still in progress"
  describes a state the repository no longer has. A stale warning is not a conservative warning: it tells
  a reader that this document is not kept true.
- The new line makes two claims only. The capability claim is the one the old line already made, kept
  word for word in its first sentence. The privacy claim is the one this document's guards enforce: `src/`
  opens no network requests, `check:dist` scans the shipped bundle for request targets and dynamic code,
  and `check:scope` covers `src/` for banned patterns. Neither sentence is a promise about quality.
- The line states no version, no date and no completion percentage, and it does not enumerate what is
  missing. It is pinned verbatim by one unit test and one end-to-end test, so a digit inside it would have
  to be edited in three files at every release. Release identity belongs to the tag, the release page and
  the README; what is not built stays where it is already listed truthfully, in README Recipes (core) and
  Cleaning screen.
- Accessibility, browser coverage and export safety keep their own qualified wording in section 21 and
  section 22. Home claims none of them, and this amendment does not soften them.
- The wording moves in one commit across the three places that carry it: `src/ui/Home.tsx`,
  `tests/app-shell.test.tsx` and `e2e/smoke.spec.ts`. In the component the dash is written as the
  `&mdash;` entity and the text may wrap; the assertions grade the normalized text, as they do today.
  The assertions are replaced, never deleted, narrowed to a partial match, or loosened.


## 17. Amendments for project-scoped CSV recipes (B4.4)

- Global recipes keep the existing v1 localStorage keys, strict recipe schema, storage limits, corruption isolation, rename/delete behavior and replay semantics. They are not copied, renamed, rewritten or deleted by the project-recipe feature. No localStorage migration is required because the global recipe store remains in place.
- Recipes saved while cleaning a project dataset are stored as project-scoped records in the IndexedDB `projectRecipes` object store. The embedded recipe remains schema v1; the project association is an envelope (`id`, `projectId`, `recipe`) and does not change operation serialization or compatibility checks.
- Project recipe names are unique case-insensitively within a project. The existing limit of 50 recipes and 100 KiB per recipe applies per project. Project recipes store operation settings and source column names only, never file names or cell data.
- Replaying a project recipe stages and previews the selected CSV using the existing replay engine. On explicit confirmation, the chosen original file and its resolved import settings are committed as a new project dataset; the replayed steps are adopted into the cleaning workspace with that dataset's initial version as the parent. Saving the cleaned result remains a separate explicit B4.3 action.
- Project backups include project recipes. Restore remaps each recipe ID along with the new project ID. Older schema-v1 project backups without a `recipes` field remain valid and restore with no project recipes.
- Deleting a project deletes its project-scoped recipes in the same IndexedDB transaction. Archived projects remain readable, but project recipes cannot be saved, renamed or deleted while the project is archived.
