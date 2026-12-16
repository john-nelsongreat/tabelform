# B6.6 Microsoft Excel desktop compatibility verification

**Outcome: PASS**

Verified on 2026-12-16 against Microsoft Excel desktop on Windows 11 using the CI
artifact `b6-6-xlsxflow-worker-desktop-check` from GitHub Actions run
[`49770750833`](https://github.com/john-nelsongreat/tabelform/actions/runs/49770750833)
(repository `john-nelsongreat/tabelform`).

This verification covers only the new-workbook outputs of the B6.6 XlsxFlow Worker
adapter. It does not enable, exercise or authorize existing-workbook production
write-back; that path remains disabled. No production code, write-back setting or
original test artifact was modified. Microsoft Excel desktop was used directly; no
LibreOffice, WPS or Excel Online result was substituted.

## Summary of results

| Area | Result | Key evidence |
|---|---|---|
| Excel desktop environment captured | PASS | Excel `16.0.20625.20206` (build `20625`), 64-bit, Windows 11 Pro 26H2 `10.0.26300.10253`, locale `en-US` |
| Small workbook opens without repair/corruption warning | PASS | Original and saved-copy reopen: no warning windows |
| Small workbook values/text | PASS | `Data!A1:B3`, `00123`/`00007`, literal `=1+1`, whitespace preserved, frozen row 1 |
| Small save / close Excel / reopen | PASS | Saved copy SHA-256 unchanged after reopen; all checks pass |
| 500k workbook opens without repair/corruption warning | PASS | Original and saved-copy reopen: no warning windows |
| 500k row/column extent recognized by Excel | PASS | UsedRange `A1:F500000`; SpecialCells last cell `$F$500000`; End(xlUp)=500000; End(xlToRight)=column 6 |
| 500k identifiers and literal formula-like text | PASS | First `ID0000001`, last `ID0499999`; `F10001` is text `=1+1`, `HasFormula=false` |
| 500k freeze panes and navigation | PASS | Frozen row 1 before/after navigation; navigation reached `F500000` |
| 500k save / close Excel / reopen | PASS | Reopened saved copy passes every check; SHA-256 unchanged after reopen |
| Package before/after comparison | PASS | No part removed/renamed; all cells canonical-identical; only standard Excel normalizations |
| Performance acceptable | PASS | Small < 1 s to open; 500k 26.233 s first open, 16.33 s saved-copy reopen, about 291-296 MiB working set after open on 3.81 GB RAM host |

Full structured evidence: [excel-desktop-results.json](excel-desktop-results.json).
Environment capture: [environment.json](environment.json).
Package diffs: [package-compare-small.md](package-compare-small.md),
[package-compare-large.md](package-compare-large.md).

## Environment record

| Field | Value |
|---|---|
| Test date and local session window | 2026-12-16, 23:10:18 to 23:12:10 (`W. Central Africa Standard Time`, UTC+01:00) |
| Windows edition/build | Microsoft Windows 11 Pro, version 26H2, OS version 10.0.26300.10253 (build 26300, UBR 10253), 64-bit AMD64 |
| Host resources | 3.81 GB total RAM, 2 logical processors |
| Microsoft Excel product / channel | Excel desktop from `O365ProPlusRetail`, update channel `Production::CC`, AudienceId `492350f6-3a01-4f97-b9c0-c7c6ddf67d60`, ClientCulture `en-us`, UI language ID `1033` |
| Excel executable | `C:\Program Files\Microsoft Office\Root\Office16\EXCEL.EXE` |
| Exact Excel version and build | File/Product version `16.0.20625.20206`; COM `Version=16.0`, `Build=20625`; package `fileVersion rupBuild=30625` |
| 32-bit or 64-bit Office | 64-bit: PE machine `0x8664` (x64 AMD64), Click-to-Run platform `x64`, Excel process 64-bit on 64-bit Windows |
| Locale / date settings | System, user and regional locale `en-US`; short date `M/d/yyyy`; long date `dddd, MMMM d, yyyy`; time `H:mm:ss`; timezone `W. Central Africa Standard Time` (UTC+01:00) |
| Small workbook SHA-256 | `43e2d1e34883214c18aeb62b2a922bc33baf904a741b0fdaf35d5981ac5e33a1` (2,663 bytes) |
| 500k workbook SHA-256 | `067779bad0336dc14c3caa73792bbef6cf2321c82709a62177c852c7dc3032be` (16,009,954 bytes) |

## Test artifacts and saved copies

The originals downloaded from the CI artifact were opened read-only. Neither the
original files nor any repository production code was edited. Their SHA-256 values
were identical before and after the test.

| File | Role | Bytes | SHA-256 |
|---|---|---:|---|
| `tabelform-worker-export.xlsx` | Original small CI artifact | 2,663 | `43e2d1e34883214c18aeb62b2a922bc33baf904a741b0fdaf35d5981ac5e33a1` |
| `tabelform-worker-export-saved-by-excel.xlsx` | Small copy saved by Excel desktop (save took 0.302 s) | 8,592 | `79c2e61d78ab818f081e43a4b5ceb889d202aa64601f6fa432cc77f98600a45e` |
| `tabelform-worker-export-500k.xlsx` | Original 500k CI artifact | 16,009,954 | `067779bad0336dc14c3caa73792bbef6cf2321c82709a62177c852c7dc3032be` |
| `tabelform-worker-export-500k-saved-by-excel.xlsx` | 500k copy saved by Excel desktop (save took 6.83 s) | 20,400,723 | `d014ae1e71134204fb598f72035b968828ffb2f27431a778b1ac829d6cc32e53` |

Both saved-copy hashes were unchanged after the copies were reopened and checked.
The saved copies themselves are local temporary test outputs and are not committed
in this evidence directory: the 500k copy is about 20 MB and Excel writes local
profile/session metadata (including a local `x15ac:absPath`) into saved packages.
The source files remain recoverable from the CI artifact using the original hashes
above.

## Method

1. Captured Windows, Office, Excel executable/PE and Excel COM metadata; downloaded
   and hashed the two CI artifacts; confirmed no alternate data streams or
   Mark-of-the-Web were involved.
2. Launched real Microsoft Excel desktop via COM (a fresh process per stage),
   opened each original read-only, and recorded open time and memory.
3. Checked workbook/sheet names, used range, exact cell values (`Value2`, `Text`,
   `Formula`, `HasFormula`, `NumberFormat`), leading/trailing spaces, freeze panes,
   navigation and Excel's own last-cell query (`SpecialCells(11)`, `End(xlUp)`,
   `End(xlToRight)`). Captured all visible top-level windows; an `XLMAIN` Excel
   window and no warning dialogs were present in every session.
4. Used `SaveCopyAs` to write each Excel-saved copy to a local temporary folder,
   re-hashed originals, exited Excel fully and verified no `EXCEL.EXE` process
   remained.
5. Reopened each saved copy read-write (without saving it again), repeated all
   checks, re-hashed it and closed Excel fully again.
6. Streamed and canonicalized every row/cell in the original and saved ZIP/OPC
   packages (including all 3,000,000 cells of the 500k workbook) and diffed package
   parts, content types, relationships, workbook/sheet metadata, date system,
   values and formulas.
7. Captured screenshots of the actual Excel desktop window (Win32 `PrintWindow`
   on the Excel `XLMAIN` window; `printWindowOk=true` for all eight captures). No
   warning dialog appeared to photograph.

## Small workbook checks

Result for the original and for the reopened Excel-saved copy: **PASS** on every
check.

- `Data` is the only worksheet and the active sheet; `UsedRange` is `A1:B3`
  (`$A$1:$B$3`), 3 rows by 2 columns.
- Cells:

| Cell | Value / Text / Formula | HasFormula | Notes |
|---|---|---|---|
| `A1` | `ID` | false | header |
| `B1` | `Formula-like text` | false | header |
| `A2` | `00123` | false | leading zeroes preserved |
| `B2` | `=1+1` | false | literal text, General format, not evaluated |
| `A3` | `00007` | false | leading zeroes preserved |
| `B3` | ` leading and trailing ` | false | 22 characters; leading and trailing spaces preserved |

- Freeze panes: `FreezePanes=true`, `SplitRow=1`, `SplitColumn=0` on original and
  reopened copy.
- Open times: original 0.952 s; saved copy reopen 0.722 s.
- Repair/corruption/unreadable-content/removed-feature warnings: **none**.
- Active cell after checks: `B2`; screenshots:
  [01-small-original-open.png](screenshots/01-small-original-open.png) and
  [02-small-reopened-saved-copy.png](screenshots/02-small-reopened-saved-copy.png).

## 500,000-row workbook checks

Result for the original and for the reopened Excel-saved copy: **PASS** on every
check.

- `Data` is the only worksheet and active sheet.
- Excel recognizes the used range as `A1:F500000` (`$A$1:$F$500000`), 500,000
  rows by 6 columns (header plus 499,999 data rows).
- Excel's `SpecialCells(11)` last cell is `$F$500000`; `End(xlUp)` row is 500000;
  `End(xlToRight)` column is 6. This is Excel's own range recognition, not just a
  reader's declared dimension.
- Header row: `ID`, `Name`, `Amount`, `Date`, `Region`, `Formula-like text`.
- First data row (row 2): `ID0000001`, `Person-1`, `0.01`, `2026-12-02`,
  `Region-2`, `note-1`.
- Last data row (row 500000): `ID0499999`, `Person-499999`, `999.99`,
  `2026-12-04`, `Region-8`, `note-999`.
- `F10001`: value/text/formula all display `=1+1` as literal text with
  `HasFormula=false` and General number format on both original and reopened copy.
- Freeze panes: `FreezePanes=true`, `SplitRow=1`, `SplitColumn=0` before and after
  navigation; navigation reached `F10001` and `F500000` (`scrollRow=499988`,
  visible range `A499988:U500013` at the bottom).
- Repair/corruption/unreadable-content/removed-feature warnings: **none**; only the
  Excel `XLMAIN` window was visible in every session.
- Screenshots:
  [03-large-original-first-rows.png](screenshots/03-large-original-first-rows.png),
  [04-large-original-F10001-literal-text.png](screenshots/04-large-original-F10001-literal-text.png),
  [05-large-original-used-range-F500000.png](screenshots/05-large-original-used-range-F500000.png),
  [06-large-reopened-first-rows.png](screenshots/06-large-reopened-first-rows.png),
  [07-large-reopened-F10001-literal-text.png](screenshots/07-large-reopened-F10001-literal-text.png),
  [08-large-reopened-used-range-F500000.png](screenshots/08-large-reopened-used-range-F500000.png).

### Open time, memory and process cleanup

| Stage | Open time | Working set after open | Private memory after open | Peak working set |
|---|---:|---:|---:|---:|
| Small original (baseline 154.55 MiB WS) | 0.952 s | 184.61 MiB | 87.15 MiB | 187.59 MiB |
| Small saved copy reopen (baseline 153.96 MiB) | 0.722 s | 182.27 MiB | 87.58 MiB | 182.27 MiB |
| 500k original (baseline 160.57 MiB WS / 74.75 MiB private) | 26.233 s | 290.72 MiB | 189.36 MiB | 294.28 MiB |
| 500k original after checks | - | 305.93 MiB | 198.50 MiB | 324.52 MiB |
| 500k saved copy reopen (baseline 156.02 MiB WS / 73.48 MiB private) | 16.33 s | 296.13 MiB | 191.24 MiB | 299.36 MiB |
| 500k saved copy after checks | - | 315.66 MiB | 208.58 MiB | 332.59 MiB |

No slowdowns beyond the recorded large-file open/save times, memory-pressure
failures, crashes, repair prompts or changed values were observed. Excel exited
cleanly after every stage with no remaining PIDs:

| Cleanup point | Exited | Elapsed | Remaining PIDs |
|---|---|---:|---|
| After small original | yes | 3.521 s | none |
| After small save | yes | 3.119 s | none |
| After small saved-copy reopen | yes | 3.098 s | none |
| After 500k original (including save) | yes | 2.660 s | none |
| After 500k saved-copy reopen | yes | 2.651 s | none |

## Package comparison summary

Detailed reports:
[package-compare-small.md](package-compare-small.md) and
[package-compare-large.md](package-compare-large.md). Raw JSON:
[package-compare-small.json](package-compare-small.json) and
[package-compare-large.json](package-compare-large.json).

Both workbooks show the same legitimate Excel-save normalization:

- ZIP integrity/CRC test passes before and after; no duplicate entry names.
- ZIP entry count: 7 -> 10. Three standard parts were added by Excel:
  `docProps/app.xml`, `docProps/core.xml` and `xl/theme/theme1.xml`, with matching
  content-type overrides and relationships.
- Removed parts: **none**. Renamed parts: **none**.
- Content-type defaults unchanged; no override removed or changed; three overrides
  added for the added parts.
- Relationships: `_rels/.rels` added extended-properties/core-properties links;
  `xl/_rels/workbook.xml.rels` added the theme link and renumbered the existing
  sharedStrings relationship from `rId2` to `rId4` with the same target/type. No
  relationships removed.
- Workbook: `Data` sheet, order/visibility and 1900 date system unchanged; defined
  names empty both sides. Excel added standard workbook view/version/calc metadata
  and an `x15ac:absPath` local path (redacted from committed JSON).
- Sheet: cells converted from `inlineStr` to shared-string references (`t="s"`).
  The worksheet dimension was added (`A1:B3` for small, `A1:F500000` for 500k),
  default format/page margins added, and the frozen pane preserved
  (`state="frozen"`, `ySplit=1`, `xSplit` normalized from 0 to absent/0,
  `activePane="bottomLeft"`).
- Small workbook: top-left pane cell stayed `A2`; all 3 rows x 2 columns (6 cells)
  have an identical canonical row hash; 0 formulas on both sides.
- 500k workbook: the saved copy was written while scrolled to the bottom
  (`scrollRow=499988`), so the saved view records `topLeftCell="A499988"`; the
  frozen pane structure is unchanged and reopened Excel checks passed. All 500,000
  rows x 6 columns (3,000,000 cells) have an identical canonical row hash; 0
  formulas on both sides.
- No cell value, text, leading zero, whitespace, formula-like string or formula
  was changed, added or lost in either workbook.

## Evidence index

| File | Description |
|---|---|
| [excel-desktop-results.json](excel-desktop-results.json) | Full structured results: environment, checks, cell values, memory, timings, hashes, screenshots, process cleanup |
| [environment.json](environment.json) | Focused environment/version/locale record plus COM-observed Excel version/build/OS/product code/bitness |
| [package-compare-small.md](package-compare-small.md) | Human-readable small workbook OPC package diff |
| [package-compare-small.json](package-compare-small.json) | Machine-readable small workbook OPC package diff and per-part hashes |
| [package-compare-large.md](package-compare-large.md) | Human-readable 500k workbook OPC package diff |
| [package-compare-large.json](package-compare-large.json) | Machine-readable 500k workbook OPC package diff and per-part hashes |
| [screenshots/01-small-original-open.png](screenshots/01-small-original-open.png) | Excel desktop, small original opened read-only |
| [screenshots/02-small-reopened-saved-copy.png](screenshots/02-small-reopened-saved-copy.png) | Excel desktop, small Excel-saved copy reopened |
| [screenshots/03-large-original-first-rows.png](screenshots/03-large-original-first-rows.png) | Excel desktop, 500k original first rows |
| [screenshots/04-large-original-F10001-literal-text.png](screenshots/04-large-original-F10001-literal-text.png) | Excel desktop, 500k original `F10001` literal `=1+1` |
| [screenshots/05-large-original-used-range-F500000.png](screenshots/05-large-original-used-range-F500000.png) | Excel desktop, 500k original used range through `F500000` |
| [screenshots/06-large-reopened-first-rows.png](screenshots/06-large-reopened-first-rows.png) | Excel desktop, 500k saved copy reopened, first rows |
| [screenshots/07-large-reopened-F10001-literal-text.png](screenshots/07-large-reopened-F10001-literal-text.png) | Excel desktop, 500k saved copy reopened, `F10001` literal text |
| [screenshots/08-large-reopened-used-range-F500000.png](screenshots/08-large-reopened-used-range-F500000.png) | Excel desktop, 500k saved copy reopened, used range through `F500000` |
| [SHA256SUMS.txt](SHA256SUMS.txt) | SHA-256 manifest for committed evidence files and the updated checklist |

Related checklist:
[b6-6-excel-desktop-compatibility-checklist.md](../b6-6-excel-desktop-compatibility-checklist.md).

## Release boundary

A pass here validates only the new-workbook XlsxFlow adapter outputs from the CI
artifact. It does not authorize existing-workbook write-back. Production
write-back remains disabled until the purpose-built ZIP/OPC preservation writer,
the full preservation/refusal corpus, independent reopen verification and a
separate Excel desktop round-trip of patched existing workbooks all pass and the
owner authorizes release.
