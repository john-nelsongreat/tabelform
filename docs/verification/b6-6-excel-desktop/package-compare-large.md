# Package comparison - 500,000-row workbook

Before: CI artifact `tabelform-worker-export-500k.xlsx` (16,009,954 bytes). After: Excel-saved copy `tabelform-worker-export-500k-saved-by-excel.xlsx` (20,400,723 bytes). Raw machine-readable report: `package-compare-large.json`. The saved copy is not committed because of its size/local metadata; its SHA-256 is recorded below and in the manifest.

**Result: PASS** - All 500,000 rows x 6 columns (3,000,000 cells) are semantically identical, there are no formulas, the frozen first row is preserved and no package parts were removed or renamed.

Excel legitimately normalizes OOXML packaging when saving. Every changed or added part is accounted for; no original data part was dropped or renamed. All row values, cell types and formulas were streamed and canonicalized on both sides rather than relying on declared dimensions alone.

## Files

| Property | Before (CI artifact) | After (Excel desktop save) |
|---|---|---|
| File | `tabelform-worker-export-500k.xlsx` | `tabelform-worker-export-500k-saved-by-excel.xlsx` |
| Bytes | 16,009,954 | 20,400,723 |
| SHA-256 | `067779bad0336dc14c3caa73792bbef6cf2321c82709a62177c852c7dc3032be` | `d014ae1e71134204fb598f72035b968828ffb2f27431a778b1ac829d6cc32e53` |
| ZIP entries | 7 | 10 |
| ZIP integrity / CRC test | PASS | PASS |
| Duplicate entry names | none | none |
| Saved by | CI worker export | `Microsoft Excel` (AppVersion `16.0300`) |

## Package parts

- Added parts: `docProps/app.xml`, `docProps/core.xml`, `xl/theme/theme1.xml` (3)
- Removed parts: none (0)
- Renamed parts: 0
- Changed parts: 7; byte-identical parts: 0

| Part | Before bytes | After bytes | Status | Explanation |
|---|---:|---:|---|---|
| `[Content_Types].xml` | 838 | 1,168 | changed | Added `Override` entries for the three added parts; existing content types unchanged. |
| `_rels/.rels` | 300 | 588 | changed | Added `extended-properties` -> `docProps/app.xml` and `core-properties` -> `docProps/core.xml`; existing workbook relationship unchanged. |
| `docProps/app.xml` | n/a | 764 | added | Excel extended properties added (`Application=Microsoft Excel`, `AppVersion=16.0300`, `DocSecurity=0`). |
| `docProps/core.xml` | n/a | 500 | added | Excel core properties added (last modified timestamp/user). |
| `xl/_rels/workbook.xml.rels` | 575 | 698 | changed | Added `theme` -> `theme/theme1.xml` (`rId2`); `sharedStrings` relationship id moved `rId2` -> `rId4` with same target; worksheet and styles relationships unchanged. |
| `xl/sharedStrings.xml` | 159 | 29,102,978 | changed | All string cells normalized from inline strings into the shared-string table. |
| `xl/styles.xml` | 705 | 1,562 | changed | Excel expanded default style records; no formatting semantics changed. |
| `xl/theme/theme1.xml` | n/a | 8,721 | added | Default Office theme part added by Excel. |
| `xl/workbook.xml` | 302 | 1,579 | changed | Excel added standard workbook/view metadata; `Data` sheet, sheet order and 1900 date system preserved. |
| `xl/worksheets/sheet1.xml` | 186,501,462 | 136,621,411 | changed | Cells rewritten from `inlineStr` to shared-string references (`t="s"`); dimension, selection and default formatting metadata added; frozen pane preserved. |

No original part was removed or renamed (`parts.removed == []`, `parts.renamed == []`). Per-part SHA-256 and CRC-32 before/after values are in the JSON report.

## Content types and relationships

- Content-type defaults unchanged: `rels` = `application/vnd.openxmlformats-package.relationships+xml`, `xml` = `application/xml`.
- Content-type override additions: `/docProps/app.xml` (`application/vnd.openxmlformats-officedocument.extended-properties+xml`), `/docProps/core.xml` (`application/vnd.openxmlformats-package.core-properties+xml`), `/xl/theme/theme1.xml` (`application/vnd.openxmlformats-officedocument.theme+xml`).
- Content-type override removals: none; changes to existing overrides: none.

| Relationships part | Before count | After count | Added relationships | Removed relationships | Id changes |
|---|---:|---:|---|---|---|
| `_rels/.rels` | 1 | 3 | `extended-properties` -> `docProps/app.xml`, `core-properties` -> `docProps/core.xml` | none | none |
| `xl/_rels/workbook.xml.rels` | 3 | 4 | `theme` -> `theme/theme1.xml` | none | `sharedStrings` -> `sharedStrings.xml`: `rId2` -> `rId4` |

Relationship parts added/removed: none. The sharedStrings relationship id change is a renumbering caused by inserting the theme relationship; its type and target are unchanged. All relationship targets resolve to parts present in the saved package.

## Workbook and sheet metadata

| Field | Before | After |
|---|---|---|
| Sheet list / order / visibility | `Data` (sheetId=1, state=visible, rId=rId1) | `Data` (sheetId=1, state=visible, rId=rId1) |
| Date system | 1900 (default) | 1900 (default) |
| `date1904` attribute | absent | absent |
| Defined names | [] | [] |
| `workbookPr` | None | {'defaultThemeVersion': '202300'} |
| `fileVersion` | None | {'appName': 'xl', 'lastEdited': '7', 'lowestEdited': '7', 'rupBuild': '30625'} |
| `calcPr` | None | {'calcId': '0'} |
| `bookViews` | [] | window bounds/view metadata added (1 view) |
| `x15ac:absPath` | absent | local save folder path written by Excel; redacted in committed JSON |

Workbook sheet list/order/state equal: **True**; date system equal: **True**; defined names equal: **True**.

| Sheet metadata (`xl/worksheets/sheet1.xml`) | Before | After |
|---|---|---|
| Root element | `worksheet` | `worksheet` |
| Declared dimension | absent | `A1:F500000` |
| Pane | state=`frozen`, ySplit=`1`, xSplit=`0`, topLeftCell=`A2`, activePane=`bottomLeft` | state=`frozen`, ySplit=`1`, xSplit=`absent (0)`, topLeftCell=`A499988`, activePane=`bottomLeft` |
| Freeze structural match (frozen, ySplit=1, xSplit=0, activePane=bottomLeft) | n/a | `True` |
| `topLeftCell` changed | n/a | `True` |
| Sheet view attributes | `{'workbookViewId': '0'}` | `{'tabSelected': '1', 'workbookViewId': '0'}` |
| Selections | `[]` | `[{'pane': 'bottomLeft', 'activeCell': 'F500000', 'sqref': 'F500000'}]` |
| `sheetFormatPr` | absent | `{'defaultRowHeight': '15', '{http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac}dyDescent': '0.25'}` |
| `cols` | none | none |
| `pageMargins` | absent | `<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>` |

The saved copy was written while the workbook was scrolled to the bottom (`scrollRow=499988`, active cell `F500000`), so Excel recorded `topLeftCell="A499988"` in the saved sheet view. The frozen pane itself is unchanged (`state="frozen"`, `ySplit=1`, `activePane="bottomLeft"`), and reopening/navigation checks in Excel confirmed the header row remains frozen.

## Cell data (all rows streamed and canonicalized)

| Check | Before | After | Equal |
|---|---|---|---|
| Rows | 500,000 | 500,000 | True |
| Cells | 3,000,000 | 3,000,000 | True |
| Formulas | 0 | 0 | True |
| Row range / column range | 1..500000 / 1..6 | 1..500000 / 1..6 | True |
| Row number mismatches | 0 | 0 | yes |
| Canonical row SHA-256 | `73903bdae373f61db28cca7ff99f0707d32707ab46560e2fb447ab010980c367` | `73903bdae373f61db28cca7ff99f0707d32707ab46560e2fb447ab010980c367` | True |

- XML cell type counts before: `xml:inlineStr`=3,000,000; after: `xml:s`=3,000,000. Excel converted inline strings to shared-string cells; decoded values are unchanged.
- Values and formulas identical (all rows): **True**.

| Sample position | Before values | After values |
|---|---|---|
| Header row | `['ID', 'Name', 'Amount', 'Date', 'Region', 'Formula-like text']` | `['ID', 'Name', 'Amount', 'Date', 'Region', 'Formula-like text']` |
| First data row (row 2) | `['ID0000001', 'Person-1', '0.01', '2026-12-02', 'Region-2', 'note-1']` | `['ID0000001', 'Person-1', '0.01', '2026-12-02', 'Region-2', 'note-1']` |
| `F10001` | type=`string`, value=`=1+1`, formula=`None` | type=`string`, value=`=1+1`, formula=`None` |
| Last data row (row 500000) | `['ID0499999', 'Person-499999', '999.99', '2026-12-04', 'Region-8', 'note-999']` | `['ID0499999', 'Person-499999', '999.99', '2026-12-04', 'Region-8', 'note-999']` |

The canonical hash covers every row and cell in sheet order: row number, column index, decoded value, value length, formula presence and formula text. Identical hashes confirm no cell value or formula was changed, added or lost.

**Package comparison allChecksPassed:** `True`

