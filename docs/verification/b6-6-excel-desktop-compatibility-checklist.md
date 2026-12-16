# B6.6 Microsoft Excel desktop compatibility checklist

**Gate status:** Pending local Windows/Microsoft Excel desktop execution.

This checklist validates the new-workbook XlsxFlow adapter outputs from the CI artifact `b6-6-xlsxflow-worker-desktop-check`. It does not validate existing-workbook write-back; that path remains disabled and is not represented by these files.

## Test artifacts

Download both files from the GitHub Actions run for the B6.6 adapter PR:

- `tabelform-worker-export.xlsx` — small semantic/text fixture.
- `tabelform-worker-export-500k.xlsx` — 499,999 data rows × 6 columns (2,999,994 data cells; 500,000 CSV records including header).

Record the SHA-256 of each downloaded file before opening it. Do not edit the originals; make test copies.

## Environment record

| Field | Value |
|---|---|
| Windows edition/build | |
| Microsoft Excel product / channel | |
| Exact Excel version and build | |
| 32-bit or 64-bit Office | |
| Locale / date settings | |
| Test date | |
| Small workbook SHA-256 | |
| 500k workbook SHA-256 | |

## Small workbook checks

1. Open the small workbook directly in Excel desktop.
2. Confirm Excel does not display a repair, corruption, unreadable content or removed-feature warning.
3. Confirm the worksheet is named `Data` and contains the expected three rows and two columns.
4. Confirm `00123` and `00007` retain their leading zeroes.
5. Confirm `=1+1` is displayed as literal text, not evaluated as a formula.
6. Confirm leading/trailing spaces in the final text cell remain present.
7. Confirm the first row remains frozen.
8. Save a copy, close Excel completely, reopen the saved copy and repeat checks 3–7.

## 500,000-row workbook checks

1. Open the 500k workbook directly in Excel desktop. Record open time and any warnings.
2. Confirm Excel does not repair the workbook or remove content.
3. Confirm the `Data` sheet contains 500,000 rows including the header and six columns. Use Ctrl+End or the Name Box to verify Excel recognizes the used range through column F of the final row; do not rely only on a third-party reader's declared dimension metadata.
4. Confirm first data identifier is `ID0000001` and last data identifier is `ID0499999`.
5. Confirm `=1+1` at the first periodic formula-like text row is literal text, not a formula.
6. Confirm the first row remains frozen and filtering/navigation works normally.
7. Scroll to the final rows, save a copy, close Excel completely and reopen it.
8. Repeat the dimension and first/last-row checks after reopening.
9. Record any slowdown, memory pressure, crash, repair prompt or changed values.

## Package comparison

For each saved copy, compare its ZIP/OPC package with the pre-open CI artifact. Excel may legitimately normalize XML on save, so record:
- added, removed and renamed package parts;
- changed content types and relationships;
- changes to workbook/sheet metadata and date system;
- any formulas or values changed;
- any warnings or repaired parts reported by Excel.

Do not require byte-identical output after Excel saves; require semantic correctness and no unexplained loss.

## Acceptance record

| Check | Small workbook | 500k workbook |
|---|---|---|
| Opens without repair warning | | |
| Values and text preserved | | |
| Leading zeroes preserved | | |
| Formula-like text remains text | | |
| Freeze panes correct | | |
| Save / close / reopen passes | | |
| No unexplained part loss | | |
| Performance acceptable | | |

**Outcome:** PASS / FAIL / BLOCKED

**Evidence:** Attach screenshots of the opened sheets and any warning dialogs, record the exact Excel build, and attach before/after package-diff reports.

## Release boundary

A pass here validates only the new-workbook XlsxFlow adapter. It does not authorize existing-workbook write-back. That still requires the purpose-built ZIP/OPC preservation writer, the full preservation/refusal corpus, independent reopen verification and a separate Excel desktop round-trip of patched existing workbooks. Production write-back remains disabled until every gate passes and the owner authorizes release.
