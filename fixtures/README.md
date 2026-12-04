# fixtures

Read-only reference CSV data for tests. Tests never write here; a test that needs to write
files uses the OS temp directory. The only writer is `scripts/build-fixtures.mjs`, which
regenerates the byte-sensitive fixtures deterministically. Fixtures were authored by hand,
and that script writes the encoding- or byte-sensitive ones so their bytes are exact and
reproducible. No fixture is generated from parser output.

Expected values below are part of the test contract: tests assert them, and any change to a
fixture must update this table in the same commit. Data records are counted after the
header (and after any ignored records above it); indexes are 1-based data record indexes.
Headers are display names, which are unique inside one dataset: a repeated header shows its
occurrence (`Name (2)`), an empty header reads `Column N` by its position, and a column that
was added because some record was wider than the header reads `Extra k`. Where a generated
name would repeat a literal header, it takes the next free numeric suffix instead.

| File | Purpose | Expected headers | Data records | Expected warnings / errors |
| --- | --- | --- | --- | --- |
| `customers-clean.csv` | Baseline well-formed customer list | `id`, `name`, `email`, `city` | 3 | none |
| `customers-messy.csv` | Untrimmed header and cells, empty fields, duplicate row, blank line | `id`, `name`, `email`, `city` | 5 | short-row-padded at data record 4 |
| `inventory-messy.csv` | Padded cells, missing qty and warehouse, leading-zero SKUs | `sku`, `item`, `qty`, `price`, `warehouse` | 4 | none |
| `customers-messy-renamed-column.csv` | Replay compatibility: `name` renamed to `full_name` | `id`, `full_name`, `email`, `city` | 2 | none |
| `customers-messy-missing-column.csv` | Replay compatibility: `city` absent | `id`, `name`, `email` | 2 | none |
| `customers-messy-extra-column.csv` | Replay compatibility: extra `notes` column | `id`, `name`, `email`, `city`, `notes` | 2 | none |
| `quoted-delimiters-newlines.csv` | Quoted comma, embedded LF, escaped quotes | `id`, `note`, `tag` | 3 | none |
| `leading-zeros-long-ids.csv` | Leading zeros and 21/30-digit identifiers | `id`, `account`, `amount` | 3 | none |
| `unicode.csv` | Non-ASCII UTF-8 text (accented and CJK) | `id`, `name`, `city` | 3 | none |
| `utf8-bom.csv` | UTF-8 BOM before the first header | `id`, `name` | 1 | none (BOM stripped silently) |
| `windows-1252.csv` | Windows-1252 bytes 0xFC and 0xE9 | `id`, `city` | 2 | UTF-8 default: decode-replacement-characters; windows-1252 override: none |
| `semicolon.csv` | Semicolon delimiter detection | `id`, `name`, `city` | 2 | none |
| `tab.csv` | Tab delimiter detection | `id`, `name`, `city` | 2 | none |
| `pipe.csv` | Pipe delimiter detection | `id`, `name`, `city` | 2 | none |
| `lf.csv` | LF line endings throughout | `id`, `name` | 2 | none |
| `crlf.csv` | CRLF line endings throughout | `id`, `name` | 2 | none |
| `no-trailing-newline.csv` | Final record has no line terminator | `id`, `name` | 2 | none |
| `ragged.csv` | One short row and one long row | `id`, `name`, `city`, `Extra 1` | 4 | short-row-padded at record 2; extra-columns-added (1 column) at record 3 |
| `ragged-long-only.csv` | Records wider than the header, none shorter | `id`, `name`, `city`, `Extra 1`, `Extra 2` | 3 | extra-columns-added (2 columns) at records 1 and 2 |
| `header-collisions.csv` | Literal headers that collide with generated display names | `Name`, `Name (3)`, `Name (2)`, `Column 4 (2)`, `Column 4`, `Column 2` | 3 | duplicate-header; empty-header |
| `duplicate-headers.csv` | Repeated `Name` header | `id`, `Name`, `Name (2)`, `city` | 2 | duplicate-header |
| `empty-header.csv` | Empty second header cell | `id`, `Column 2`, `city` | 2 | empty-header |
| `header-on-row-3.csv` | Two blank records above the header; use headerRecordIndex 3 | `id`, `name` | 2 | none (2 ignored records) |
| `malformed-unterminated-quote.csv` | Unterminated quoted field | none (import rejected) | none | parse-error MissingQuotes at record 2 |
| `empty-file.csv` | Zero-byte file | none (import rejected) | none | empty-file |
| `headers-only.csv` | Header with no data records | `id`, `name`, `city` | 0 | none |
| `single-column.csv` | No delimiter character present | `id` | 3 | none (the comma fallback is silent when nothing could be split anyway) |
| `delimiter-preamble-semicolon.csv` | Known limitation: a single-column preamble keeps detection from deciding, so semicolon text is never split | default `headerRecordIndex` 1: `Report export`; with delimiter `;` and `headerRecordIndex` 3: `id`, `name` | default: 4; override: 2 | default: delimiter-undetectable (comma fallback); override: none |
| `html-like-cells.csv` | Cells shaped like HTML, a script, a javascript: URL and a markdown link, which must stay plain text | `id`, `note`, `tag` | 5 | none |
| `formula-like.csv` | Cells starting with =, @, -, + for later export safety work | `id`, `value` | 4 | none on import |
| `blank-lines.csv` | Blank lines between records | `id`, `name` | 4 | short-row-padded at records 1 and 3 |
| `whitespace-variants.csv` | Leading/trailing spaces, tabs, NBSP, a quoted field with an embedded newline, and a zero-width space | `id`, `name`, `note` | 7 | none. Trim all: 9 values changed in records 1–4; leading zeros and the zero-width space survive. Remove empty rows: 0 removed. |
| `empty-rows-variants.csv` | Blank lines, an all-comma row, a whitespace-only row, a quoted empty short row, and rows with data | `id`, `name`, `note` | 7 | short-row-padded at records 1 and 4. Trim all: 3 values changed in record 3. Remove empty rows: 4 removed (records 1–4); after a trim the cumulative values changed is 0 because record 3 is removed. |
| `duplicates-variants.csv` | Duplicate detection: exact duplicates, case and whitespace variants, the same key with different other cells, a comma-join collision trap, all-empty keys, leading-zero IDs | `id`, `name`, `city`, `left`, `right` | 11 | none |
| `missing-variants.csv` | Missing-value handling: exactly empty cells in several columns, whitespace-only cells, all-selected missing rows, leading-zero IDs | `id`, `name`, `email`, `note` | 10 | none |
| `all-empty-column.csv` | Replay compatibility: `notes` exists but every value is empty | `id`, `name`, `notes` | 3 | none |
| `duplicate-header-target.csv` | Replay compatibility: `Name` gains a second occurrence in the new file | `id`, `Name`, `Name (2)`, `city` | 2 | duplicate-header |
| `export-edge-cases.csv` | Export quoting and detection: commas, semicolons, quoted quotes, embedded LF and CRLF, leading/trailing spaces, Unicode, leading-zero IDs, empty cells, formula-like values beside legitimate negatives and phones | `id`, `note`, `detail`, `value` | 8 | none |
| `semicolon-embedded.csv` | Export delimiter inheritance: a cell holding the file's own `;` delimiter, a foreign comma, and an inner double quote | `id`, `note` | 2 | none (delimiter `;`, detected) |
| `pipe-embedded.csv` | Export delimiter inheritance: a cell holding the file's own `|` delimiter, a foreign semicolon, and an inner double quote | `id`, `note` | 2 | none (delimiter `|`, detected) |
| `tab-embedded.csv` | Export delimiter inheritance: a cell holding the file's own TAB delimiter, a foreign comma, and an inner double quote | `id`, `note` | 2 | none (delimiter TAB, detected) |

Export safety expectations, authored by inspection of the files:

- `formula-like.csv` — 2 flagged cells, 0 flagged headers, affected column `value` (column id
  `col2`), examples in record order: record 1 `=1+2`, record 2 `@SUM(A1)`. `-42` and
  `+234 803 000 0000` are not flagged.
- `export-edge-cases.csv` — 5 flagged cells, 0 flagged headers, affected columns `note`,
  `detail`, `value` (column ids `col2`–`col4`): record 4 has `=1+2` and `@SUM(A1)`, record 7
  has `-2+3`, `+1-1`, and `-A1`. The legitimate values `-12.5`, `-3`, `+5`, and
  `+234 803 000 0000` are not flagged. Export with mitigation adds five apostrophes; the
  fields holding commas, quotes, embedded LF/CRLF, or leading/trailing spaces are quoted.

Cleaning expectations for the cleaning fixtures (authored by inspection, asserted by
`tests/core/operations/`):

- `whitespace-variants.csv` — record 1 has spaces around all three cells; record 2 has tabs
  around the name and an internal tab in the note; record 3 has spaces around the ID and
  NBSP around the other cells; record 4 has quoted cells with an embedded newline and a
  trailing space; record 5 contains a single zero-width space (U+200B) as its name; record 6
  has only zero-width spaces; record 7 is already clean. `String.prototype.trim` removes the
  spaces, tabs, and NBSP but not U+200B. Trim in all columns changes exactly 9 values
  (records 1–4) and affects all three columns. Trim in `name` only changes exactly 4 values.
  Removing empty rows removes 0 rows: record 6 is not empty because U+200B is not
  whitespace for `trim`. Leading-zero IDs (`00123`, `00456`, `00789`, `00002`) survive.
- `empty-rows-variants.csv` — records 1 (blank line) and 4 (`""`) are short and padded to
  three empty cells, hence the two `short-row-padded` indexes; record 2 is `,,` and record 3
  is ` , , `. Remove empty rows removes records 1–4 (4 rows) and keeps records 5–7, whose
  row sources become 5, 6, and 7. Trim in all columns changes exactly 3 values, all in
  record 3. Trim followed by remove empty rows reports 3 values changed for the trim step but
  cumulative 0 values changed, because record 3 is removed; cumulative rows removed is 4.
- `duplicates-variants.csv` — records 1 and 2 are identical; records 8 and 9 are all-empty;
  records 10 and 11 have IDs `007` and `7` and stay distinct (no numeric coercion). Records
  3 (`ada`), 4 (` Ada `), and 5–11 reuse the `Ada` name in case or whitespace variants.
  Keys = all columns, keep first, case-sensitive, no trim comparison: records 2 and 9 are
  removed. Keys = `name`, keep first, case-sensitive, no trim: records 2, 5, 7, 9, 10, and
  11 are removed, keeping 1, 3, 4, 6, and 8. Adding trim comparison folds record 4 into
  record 1 (7 removed, keeping 1, 3, 6, 8); ignoring case as well folds record 3 too (8
  removed, keeping 1, 6, 8). Ignoring case without trim removes 2, 3, 5, 7, 9, 10, and 11
  (keeping 1, 4, 6, 8). Keys = `id`: records 2 and 9 are removed, and `007` never equals
  `7`. Keys = `left`, `right`: records 2, 9, 10, and 11 are removed; records 6 and 7 stay
  distinct even though joining their key cells with commas would produce `a,b,c` for both.
  Keys = all columns with keep last removes records 1 and 8 and keeps records 2 and 9 at
  their own positions.
- `missing-variants.csv` — missing means an exactly empty cell. Records 3 (note), 4 (name),
  8 (email), and 9 (note) hold whitespace-only cells, which are not missing. All three
  selected columns are missing at record 5. Dropping rows with an empty `email` removes
  records 2, 4, 5, 7, and 9 (5 rows). Dropping rows when `name` or `email` is empty removes
  records 1, 2, 4, 5, 7, 9, and 10 (7 rows); matching all selected columns removes only
  record 5. Filling `email` changes 5 values. Filling `name`, `email`, and `note` changes 13
  values; a fill value of `00` stays the text `00`, and the 4 whitespace-only cells in scope
  remain untouched and are reported in a whitespace-only note with count 4.

## Recipe fixtures

These files live in `fixtures/recipes/` and are read by
`tests/core/recipes/fixtures.test.ts`. The list is part of the test contract.

- `valid-minimal.json` — a valid v1 recipe with one trim step.
- `valid-four-operations.json` — a valid v1 recipe using all four operation types.
- `invalid-version.json` — schemaVersion 2, which this app rejects as unsupported.
- `invalid-extra-key.json` — a valid recipe plus an unknown `fileData` field.
- `invalid-empty-operations.json` — a recipe with no operations.
- `invalid-name.json` — a name that is empty after trimming.
- `invalid-unknown-operation.json` — an operation type that does not exist.
- `corrupted-not-json.txt` — a truncated JSON document that cannot be parsed.
