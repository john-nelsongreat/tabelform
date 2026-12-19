# B6.6 Microsoft Excel desktop compatibility checklist

**Gate status:** PASS - verified on 2026-12-16 in Microsoft Excel desktop `16.0.20625.20206` (64-bit) on Windows 11 Pro 26H2 build `10.0.26300.10253`. Evidence: [b6-6-excel-desktop/README.md](b6-6-excel-desktop/README.md).

This checklist validates the new-workbook XlsxFlow adapter outputs from the CI artifact `b6-6-xlsxflow-worker-desktop-check`. It does not validate existing-workbook write-back; that path remains disabled and is not represented by these files.

## Test artifacts

Download both files from the GitHub Actions run [`49770750833`](https://github.com/john-nelsongreat/tabelform/actions/runs/49770750833) artifact `b6-6-xlsxflow-worker-desktop-check` (repository `john-nelsongreat/tabelform`):

- `tabelform-worker-export.xlsx` - small semantic/text fixture.
- `tabelform-worker-export-500k.xlsx` - 499,999 data rows x 6 columns (2,999,994 data cells; 500,000 CSV records including header).

Record the SHA-256 of each downloaded file before opening it. Do not edit the originals; make test copies. **Recorded:** original files were opened read-only; SHA-256 was identical before and after all Excel sessions; no original file was modified. Original and Excel-saved copies were handled locally; saved-copy hashes are recorded below and in the evidence manifest.

## Environment record

| Field | Value |
|---|---|
| Windows edition/build | Microsoft Windows 11 Pro, version 26H2, OS version `10.0.26300.10253` (build 26300, UBR 10253), 64-bit AMD64 |
| Microsoft Excel product / channel | Microsoft Excel desktop, `O365ProPlusRetail`, update channel `Production::CC`, AudienceId `492350f6-3a01-4f97-b9c0-c7c6ddf67d60`, ClientCulture `en-us`; executable `C:\Program Files\Microsoft Office\Root\Office16\EXCEL.EXE` |
| Exact Excel version and build | File/Product version `16.0.20625.20206`; COM `Version=16.0`, `Build=20625`; package `fileVersion` `rupBuild=30625` |
| 32-bit or 64-bit Office | 64-bit: PE machine `0x8664` (x64 AMD64), Click-to-Run platform `x64`, Excel process 64-bit on 64-bit Windows |
| Locale / date settings | System, user and regional locale `en-US`; short date `M/d/yyyy`; long date `dddd, MMMM d, yyyy`; time `H:mm:ss`; timezone `W. Central Africa Standard Time` (UTC+01:00); Excel UI language ID `1033` |
| Test date | 2026-12-16 (local session window 23:10:18 to 23:12:10 UTC+01:00) |
| Small workbook SHA-256 | `43e2d1e34883214c18aeb62b2a922bc33baf904a741b0fdaf35d5981ac5e33a1` (2,663 bytes; unchanged after test) |
| 500k workbook SHA-256 | `067779bad0336dc14c3caa73792bbef6cf2321c82709a62177c852c7dc3032be` (16,009,954 bytes; unchanged after test) |
| Host resources | 3.81 GB total RAM, 2 logical processors |

## Small workbook checks

1. Open the small workbook directly in Excel desktop.
   - **PASS:** opened read-only in Microsoft Excel desktop in 0.952 s; one `Data` worksheet active; no repair, corruption, unreadable-content or removed-feature warning was shown (only the Excel `XLMAIN` window was present).
2. Confirm Excel does not display a repair, corruption, unreadable content or removed-feature warning.
   - **PASS:** no warning windows before or after checks, on the original or reopened saved copy.
3. Confirm the worksheet is named `Data` and contains the expected three rows and two columns.
   - **PASS:** worksheet `Data`; Excel `UsedRange` `A1:B3` (`$A$1:$B$3`), 3 rows x 2 columns; header `ID` | `Formula-like text`.
4. Confirm `00123` and `00007` retain their leading zeroes.
   - **PASS:** `A2` Value2/Text/Formula all `00123`; `A3` all `00007`; both General format.
5. Confirm `=1+1` is displayed as literal text, not evaluated as a formula.
   - **PASS:** `B2` displays `=1+1`, `HasFormula=false`, `NumberFormat=General`, not evaluated.
6. Confirm leading/trailing spaces in the final text cell remain present.
   - **PASS:** `B3` is ` leading and trailing ` (22 characters), leading and trailing spaces both preserved.
7. Confirm the first row remains frozen.
   - **PASS:** `FreezePanes=true`, `SplitRow=1`, `SplitColumn=0`.
8. Save a copy, close Excel completely, reopen the saved copy and repeat checks 3-7.
   - **PASS:** `SaveCopyAs` produced `tabelform-worker-export-saved-by-excel.xlsx` (8,592 bytes, 0.302 s, SHA-256 `79c2e61d78ab818f081e43a4b5ceb889d202aa64601f6fa432cc77f98600a45e`); Excel exited fully with no remaining PIDs; reopened copy passed every check above in 0.722 s, with SHA-256 unchanged after checks.
   - Screenshots: [01-small-original-open.png](b6-6-excel-desktop/screenshots/01-small-original-open.png), [02-small-reopened-saved-copy.png](b6-6-excel-desktop/screenshots/02-small-reopened-saved-copy.png).

## 500,000-row workbook checks

1. Open the 500k workbook directly in Excel desktop. Record open time and any warnings.
   - **PASS:** opened read-only in Microsoft Excel desktop in 26.233 s; no repair, corruption, unreadable-content or removed-feature warning; only the Excel `XLMAIN` window present.
2. Confirm Excel does not repair the workbook or remove content.
   - **PASS:** no warning dialogs; worksheet `Data` only; no part removed/renamed in package comparison.
3. Confirm the `Data` sheet contains 500,000 rows including the header and six columns. Use Ctrl+End or the Name Box to verify Excel recognizes the used range through column F of the final row; do not rely only on a third-party reader's declared dimension metadata.
   - **PASS:** Excel `UsedRange` `A1:F500000` (`$A$1:$F$500000`), 500,000 rows x 6 columns; `SpecialCells(11)` last cell `$F$500000`; `End(xlUp)` row 500000; `End(xlToRight)` column 6.
4. Confirm first data identifier is `ID0000001` and last data identifier is `ID0499999`.
   - **PASS:** row 2 `A2=ID0000001` (`B2=Person-1`, `C2=0.01`, `D2=2026-12-02`, `E2=Region-2`, `F2=note-1`); row 500000 `A500000=ID0499999` (`B500000=Person-499999`, `C500000=999.99`, `D500000=2026-12-04`, `E500000=Region-8`, `F500000=note-999`). Header: `ID` | `Name` | `Amount` | `Date` | `Region` | `Formula-like text`.
5. Confirm `=1+1` at the first periodic formula-like text row is literal text, not a formula.
   - **PASS:** `F10001` Value2/Text/Formula display `=1+1` with `HasFormula=false`, General format.
6. Confirm the first row remains frozen and filtering/navigation works normally.
   - **PASS:** `FreezePanes=true`, `SplitRow=1`, `SplitColumn=0` before and after navigation; navigation reached `F10001` and `F500000` (`scrollRow=499988`, visible range `A499988:U500013` at bottom).
7. Scroll to the final rows, save a copy, close Excel completely and reopen it.
   - **PASS:** `SaveCopyAs` produced `tabelform-worker-export-500k-saved-by-excel.xlsx` (20,400,723 bytes, 6.83 s, SHA-256 `d014ae1e71134204fb598f72035b968828ffb2f27431a778b1ac829d6cc32e53`); Excel exited fully with no remaining PIDs; reopened copy in 16.33 s.
8. Repeat the dimension and first/last-row checks after reopening.
   - **PASS:** reopened saved copy again reported `Data`, `UsedRange` `A1:F500000`, `SpecialCells(11)` `$F$500000`, `End(xlUp)=500000`, `End(xlToRight)=6`, first `ID0000001`, last `ID0499999`, `F10001` literal `=1+1` with `HasFormula=false`, frozen row 1 before/after navigation; saved-copy SHA-256 unchanged after reopen checks.
9. Record any slowdown, memory pressure, crash, repair prompt or changed values.
   - **PASS (acceptable):** first open 26.233 s and saved-copy reopen 16.33 s on a 3.81 GB RAM host; working set 290.72 MiB after original open (peak 294.28 MiB; 324.52 MiB after checks/save) and 296.13 MiB after saved-copy reopen (peak 299.36 MiB; 315.66 MiB after checks); private memory 189.36 MiB / 191.24 MiB after open. No crash, memory-pressure failure, repair prompt or changed value; process cleanup after every phase confirmed Excel exited with no remaining PIDs.
   - Screenshots: [03-large-original-first-rows.png](b6-6-excel-desktop/screenshots/03-large-original-first-rows.png), [04-large-original-F10001-literal-text.png](b6-6-excel-desktop/screenshots/04-large-original-F10001-literal-text.png), [05-large-original-used-range-F500000.png](b6-6-excel-desktop/screenshots/05-large-original-used-range-F500000.png), [06-large-reopened-first-rows.png](b6-6-excel-desktop/screenshots/06-large-reopened-first-rows.png), [07-large-reopened-F10001-literal-text.png](b6-6-excel-desktop/screenshots/07-large-reopened-F10001-literal-text.png), [08-large-reopened-used-range-F500000.png](b6-6-excel-desktop/screenshots/08-large-reopened-used-range-F500000.png).

## Package comparison

For each saved copy, compare its ZIP/OPC package with the pre-open CI artifact. Excel may legitimately normalize XML on save, so record added, removed and renamed package parts; changed content types and relationships; changes to workbook/sheet metadata and date system; any formulas or values changed; and any warnings or repaired parts reported by Excel. Do not require byte-identical output after Excel saves; require semantic correctness and no unexplained loss.

**Recorded result: PASS for both small and 500k workbooks.**

- Both ZIPs pass integrity/CRC checks before/after; no duplicate entries.
- Entry count 7 -> 10; added `docProps/app.xml` (764 bytes), `docProps/core.xml` (500 bytes), `xl/theme/theme1.xml` (8,721 bytes) with standard content-type overrides and relationships; **no parts removed, renamed or lost**.
- Content-type defaults unchanged; no override removed/changed; 3 added. Relationships added for extended/core properties and theme; `sharedStrings` relationship id renumbered `rId2` -> `rId4` with same target/type; none removed.
- Workbook `Data` sheet/order/state and 1900 date system unchanged (defined names empty both sides); Excel added standard workbook view/version/calc metadata and local `x15ac:absPath` (redacted from committed JSON).
- Cells normalized from `inlineStr` to shared strings (`t="s"`); worksheet dimension added (`A1:B3` small, `A1:F500000` 500k); frozen pane preserved (`state=frozen`, `ySplit=1`, normalized `xSplit=0`, `activePane=bottomLeft`). Small pane top-left stayed `A2`; 500k saved copy recorded top-left `A499988` because it was saved while scrolled to bottom, with frozen pane intact.
- Canonical all-row comparison: small 3 rows x 2 columns (6 cells) and 500k 500,000 rows x 6 columns (3,000,000 cells) have identical row hashes before/after; formula count 0 on both sides; no values, leading zeroes, whitespace, literal formula-like text or formulas changed or lost.
- Reports: [package-compare-small.md](b6-6-excel-desktop/package-compare-small.md) / [package-compare-small.json](b6-6-excel-desktop/package-compare-small.json); [package-compare-large.md](b6-6-excel-desktop/package-compare-large.md) / [package-compare-large.json](b6-6-excel-desktop/package-compare-large.json).

## Acceptance record

| Check | Small workbook | 500k workbook |
|---|---|---|
| Opens without repair warning | PASS | PASS |
| Values and text preserved | PASS | PASS |
| Leading zeroes preserved | PASS (`00123`, `00007`) | PASS (`ID0000001`, `ID0499999` identifiers preserved; all 3,000,000 cells canonical-identical) |
| Formula-like text remains text | PASS (`B2` `=1+1`, `HasFormula=false`) | PASS (`F10001` `=1+1`, `HasFormula=false`) |
| Freeze panes correct | PASS (`FreezePanes=true`, `SplitRow=1`, `SplitColumn=0`) | PASS before/after navigation and after reopen |
| Save / close / reopen passes | PASS | PASS |
| No unexplained part loss | PASS (0 removed/renamed; 3 standard parts added, normalizations explained) | PASS (0 removed/renamed; 3 standard parts added, normalizations explained) |
| Performance acceptable | PASS (open/reopen < 1 s, no warnings) | PASS (26.233 s open / 16.33 s reopen, about 291-296 MiB WS, no crash or pressure on 3.81 GB host) |

**Outcome:** PASS

**Evidence:** Attached screenshots of the opened sheets and warning-state captures (no warning dialogs appeared) are under [b6-6-excel-desktop/screenshots/](b6-6-excel-desktop/screenshots/); exact Excel build and environment are recorded above and in [environment.json](b6-6-excel-desktop/environment.json); full structured results are in [excel-desktop-results.json](b6-6-excel-desktop/excel-desktop-results.json); before/after package-diff reports are [package-compare-small.md](b6-6-excel-desktop/package-compare-small.md), [package-compare-small.json](b6-6-excel-desktop/package-compare-small.json), [package-compare-large.md](b6-6-excel-desktop/package-compare-large.md) and [package-compare-large.json](b6-6-excel-desktop/package-compare-large.json); hashes are listed in [SHA256SUMS.txt](b6-6-excel-desktop/SHA256SUMS.txt).

## Release boundary

A pass here validates only the new-workbook XlsxFlow adapter. It does not authorize existing-workbook write-back. That still requires the purpose-built ZIP/OPC preservation writer, the full preservation/refusal corpus, independent reopen verification and a separate Excel desktop round-trip of patched existing workbooks. Production write-back remains disabled until every gate passes and the owner authorizes release. This verification did not enable or modify production write-back.
