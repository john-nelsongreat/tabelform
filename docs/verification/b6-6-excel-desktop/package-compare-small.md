# Package comparison - small workbook

Before: CI artifact `tabelform-worker-export.xlsx` (2,663 bytes). After: Excel-saved copy `tabelform-worker-export-saved-by-excel.xlsx` (8,592 bytes). Raw machine-readable report: `package-compare-small.json`. The saved copy is not committed because of its size/local metadata; its SHA-256 is recorded below and in the manifest.

**Result: PASS** - All 3 rows x 2 columns (6 cells) are semantically identical, there are no formulas, the frozen first row is preserved and no package parts were removed or renamed.

Excel legitimately normalizes OOXML packaging when saving. Every changed or added part is accounted for; no original data part was dropped or renamed. All row values, cell types and formulas were streamed and canonicalized on both sides rather than relying on declared dimensions alone.

## Files

| Property | Before (CI artifact) | After (Excel desktop save) |
|---|---|---|
| File | `tabelform-worker-export.xlsx` | `tabelform-worker-export-saved-by-excel.xlsx` |
| Bytes | 2,663 | 8,592 |
| SHA-256 | `43e2d1e34883214c18aeb62b2a922bc33baf904a741b0fdaf35d5981ac5e33a1` | `79c2e61d78ab818f081e43a4b5ceb889d202aa64601f6fa432cc77f98600a45e` |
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
| `xl/sharedStrings.xml` | 159 | 332 | changed | All string cells normalized from inline strings into the shared-string table. |
| `xl/styles.xml` | 705 | 1,562 | changed | Excel expanded default style records; no formatting semantics changed. |
| `xl/theme/theme1.xml` | n/a | 8,721 | added | Default Office theme part added by Excel. |
| `xl/workbook.xml` | 302 | 1,579 | changed | Excel added standard workbook/view metadata; `Data` sheet, sheet order and 1900 date system preserved. |
| `xl/worksheets/sheet1.xml` | 817 | 1,385 | changed | Cells rewritten from `inlineStr` to shared-string references (`t="s"`); dimension, selection and default formatting metadata added; frozen pane preserved. |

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
| Declared dimension | absent | `A1:B3` |
| Pane | state=`frozen`, ySplit=`1`, xSplit=`0`, topLeftCell=`A2`, activePane=`bottomLeft` | state=`frozen`, ySplit=`1`, xSplit=`absent (0)`, topLeftCell=`A2`, activePane=`bottomLeft` |
| Freeze structural match (frozen, ySplit=1, xSplit=0, activePane=bottomLeft) | n/a | `True` |
| `topLeftCell` changed | n/a | `False` |
| Sheet view attributes | `{'workbookViewId': '0'}` | `{'tabSelected': '1', 'workbookViewId': '0'}` |
| Selections | `[]` | `[{'pane': 'bottomLeft'}]` |
| `sheetFormatPr` | absent | `{'defaultRowHeight': '15', '{http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac}dyDescent': '0.25'}` |
| `cols` | none | none |
| `pageMargins` | absent | `<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>` |

The frozen first row (`state="frozen"`, `ySplit=1`, `topLeftCell="A2"`, `activePane="bottomLeft"`) is unchanged. Excel added `tabSelected`, a default selection and default format/page-margin metadata.

## Cell data (all rows streamed and canonicalized)

| Check | Before | After | Equal |
|---|---|---|---|
| Rows | 3 | 3 | True |
| Cells | 6 | 6 | True |
| Formulas | 0 | 0 | True |
| Row range / column range | 1..3 / 1..2 | 1..3 / 1..2 | True |
| Row number mismatches | 0 | 0 | yes |
| Canonical row SHA-256 | `8ea809182582419acab30c6861fbf1b424fc7e6cc7fdfe2dffdd3917ee437094` | `8ea809182582419acab30c6861fbf1b424fc7e6cc7fdfe2dffdd3917ee437094` | True |

- XML cell type counts before: `xml:inlineStr`=6; after: `xml:s`=6. Excel converted inline strings to shared-string cells; decoded values are unchanged.
- Values and formulas identical (all rows): **True**.

| Sample position | Before values | After values |
|---|---|---|
| Header row | `['ID', 'Formula-like text']` | `['ID', 'Formula-like text']` |
| Row 1 | `['ID', 'Formula-like text']` | `['ID', 'Formula-like text']` |
| Row 2 | `['00123', '=1+1']` | `['00123', '=1+1']` |
| Row 3 | `['00007', ' leading and trailing ']` | `['00007', ' leading and trailing ']` |

The canonical hash covers every row and cell in sheet order: row number, column index, decoded value, value length, formula presence and formula text. Identical hashes confirm no cell value or formula was changed, added or lost.

**Package comparison allChecksPassed:** `True`

