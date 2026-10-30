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
