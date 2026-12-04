# Spreadsheet verification

Date: 2026-11-11

This file records what two real spreadsheet applications did with CSV files produced by
CleanSheet's export core. It is evidence, not a guarantee: it covers one machine, one locale
and the exact versions below.

CleanSheet exports only CSV. There is no xlsx, ods or fods export in the application. The
`.fods` file mentioned under LibreOffice is a temporary read-back format used only to inspect
how LibreOffice interpreted a generated CSV; it is never an export of CleanSheet.

## Environment

- OS: Microsoft Windows 11 Pro, build 26300, version 10.0.26300.0.
- Regional settings: culture `en-US`, list separator `,`, decimal separator `.`, system ANSI
  code page Windows-1252 (1252).
- LibreOffice: `C:\Program Files\LibreOffice\program\soffice.com`,
  `LibreOffice 26.8.2.2 9dea406ab7695df6325b11b0e19fdca8db4b7276` (pre-installed; not installed
  or updated by this pass).
- Microsoft Excel: 16.0, build 20430, `C:\Program Files\Microsoft Office\Root\Office16\EXCEL.EXE`.
  Excel was not already running when the analysis started.
- Node.js used for the scripts: v24.21.0.

## Generated cases

The generator imports the real export modules (`src/core/export`) and writes the files to
`.cache/spreadsheet-verification/` (gitignored). Expected cell values in the manifest are
authored from the datasets and from the documented rules in `docs/BEHAVIOR.md` section 19;
they are not derived from the serializer's output. The generator also verifies that the bytes
from `createExportFile` equal the serialized text plus the optional BOM, and that
`serializeCsvWithStats` reports the expected mitigated count.

| Case | File | Options | Bytes | SHA-256 (first 16) | Purpose |
| --- | --- | --- | ---: | --- | --- |
| A-encoding-bom-off | A-encoding-bom-off.csv | UTF-8, no BOM, CRLF | 111 | c7c35c1b41166a0d | accents, Yoruba diacritics, CJK, emoji |
| A-encoding-bom-on | A-encoding-bom-on.csv | UTF-8, BOM, CRLF | 114 | 8e4d5276f8664c5d | the same text with a BOM |
| B-structure-crlf | B-structure-crlf.csv | UTF-8, no BOM, CRLF | 1145 | d87f3e1b4e7c9ea3 | quoting, spaces, empty cells, 1,000-char cell |
| B-structure-lf | B-structure-lf.csv | UTF-8, no BOM, LF | 1137 | 0f74eea9d6322310 | the same structure with LF records |
| C-numbers-default | C-numbers-default.csv | UTF-8, no BOM, CRLF | 142 | f1953d50afcf8714 | leading zeros, long identifiers, scientific notation, dates |
| D-formulas-off | D-formulas-off.csv | UTF-8, no BOM, CRLF | 166 | b8c62ad71c58ff56 | harmless formula-like values, mitigation off |
| D-formulas-on | D-formulas-on.csv | UTF-8, no BOM, CRLF, apostrophe mitigation | 171 | c37a00612b02f53b | the same values, mitigation on (7 prefixed) |

D-case values, in column order: `=1+1`, `=2*3`, `+1+1`, `-1+1`, `@SUM(1,2)`, a tab then
`=1+1`, a carriage return then `=1+1`, then the legitimate values `-12.5`, `-3`,
`+234 803 000 0000`, `+2348030000000`, `(012) 345 6789`, a lone `-` and a lone `+`.
All payloads pass `isHarmlessPayload`; no hyperlink, DDE, external-data, command or URL
payload is generated or opened.

## Exact commands

From the repository root, in PowerShell:

```powershell
node scripts/spreadsheet-verification/build-cases.mjs
node scripts/spreadsheet-verification/analyze-libreoffice.mjs
node scripts/spreadsheet-verification/analyze-excel.mjs
```

`npm run verify:spreadsheets` runs the generator and then every available analyzer. It is a
manual command; it is not part of `npm run verify` and not part of CI.

LibreOffice was invoked once per file as (paths shortened here):

```text
"C:\Program Files\LibreOffice\program\soffice.com" --headless --norestore
  -env:UserInstallation=file:///C:/Users/<user>/AppData/Local/Temp/cleansheet-lo-profile-XXXXXX
  --convert-to fods --outdir C:\Users\<user>\AppData\Local\Temp\cleansheet-lo-out-XXXXXX
  .cache\spreadsheet-verification\<case>.csv
```

The temporary profile and output folder were deleted after the run; the human's real
LibreOffice profile was never used.

Excel was invoked as:

```text
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\spreadsheet-verification\excel.ps1
  -CsvPath .cache\spreadsheet-verification\<case>.csv -OutputJson <temp>\<case>.json
```

The script creates a new `Excel.Application` with `Visible=false`, `DisplayAlerts=false`,
`EnableEvents=false` and `AutomationSecurity=3`, calls `Workbooks.Open(path)` with default
arguments, reads the used range, closes the workbook without saving, quits, and stops only
EXCEL processes that appeared during the run. The temporary JSON folder was deleted afterwards.

Both analyzers use a 120 s timeout per file. Neither left a `soffice` or `EXCEL` process
running (`remainingProcesses` is empty in both result files).

## LibreOffice 26.8.2.2

All 7 conversions produced a `.fods` file. Differences below are differences from the authored
file values; cells not listed matched exactly.

### Encoding

LibreOffice decoded the UTF-8 bytes correctly with and without a BOM. The only differences in
both A cases were the numeric `id` cells, which became numbers (`1`, `2`, `3`, `4`).

| Authored value | BOM off observed | BOM on observed |
| --- | --- | --- |
| `José García` | `José García` | `José García` |
| `Zürich` | `Zürich` | `Zürich` |
| `Ẹ̀kọ́ Ìbàdàn` | `Ẹ̀kọ́ Ìbàdàn` | `Ẹ̀kọ́ Ìbàdàn` |
| `Ṣé` | `Ṣé` | `Ṣé` |
| `李雷` | `李雷` | `李雷` |
| `北京` | `北京` | `北京` |
| `Zoë 😀` | `Zoë 😀` | `Zoë 😀` |
| `Ọ̀ṣun` | `Ọ̀ṣun` | `Ọ̀ṣun` |

### Structure

Both the CRLF and LF files produced the same result.

| Feature | Observed |
| --- | --- |
| Embedded comma (`alpha, beta`) | preserved, one cell |
| Double quote (`say "hi"`) | preserved |
| Embedded LF (`line one` LF `line two`) | preserved |
| Embedded CRLF (`line A` CRLF `line B`) | normalized to LF: observed `line A\nline B` |
| Leading and trailing space (` spaced `) | preserved |
| Empty cells | preserved |
| 1,000-character cell | preserved, observed length 1,000 |
| CRLF vs LF record terminators | no difference in the parsed grid |

The embedded-CRLF normalization is the only structural difference; row and column counts were
8 x 3 in both B cases.

### Numbers

| Authored value | Observed | Classification |
| --- | --- | --- |
| `0012` | `12` | number |
| `00123` | `123` | number |
| `1234567890123456` | `1234567890123456` | number |
| `12345678901234567890` | `1.23456789012346E+019` | number |
| `1E+15` | `1000000000000000` | number |
| `1e5` | `100000` | number |
| `2024-01-02` | `2024-01-02` | date |
| `1/2/2024` | `1/2/2024` | string (not converted) |
| `00123.50` | `123.5` | number |

### Formula-like values, mitigation off

| Value | Observed | Classification |
| --- | --- | --- |
| `=1+1` | `2`, formula `of:=1+1` | formula |
| `=2*3` | `6`, formula `of:=2*3` | formula |
| `+1+1` | `+1+1` | string |
| `-1+1` | `-1+1` | string |
| `@SUM(1,2)` | `@SUM(1,2)` | string |
| tab then `=1+1` | tab then `=1+1` | string |
| CR then `=1+1` | `\n=1+1` (CR normalized to LF) | string |
| `-12.5` | `-12.5` | number |
| `-3` | `-3` | number |
| `+234 803 000 0000` | `+234 803 000 0000` | string |
| `+2348030000000` | `2348030000000` | number |
| `(012) 345 6789` | `(012) 345 6789` | string |
| `-` | `-` | string |
| `+` | `+` | string |

Only the two values beginning with `=` became formulas in LibreOffice.

### Formula-like values, mitigation on

`serializeCsvWithStats` reported `mitigatedCount: 7`, matching the authored expectation. All
seven flagged values were read back as strings, with no formula cell:

| Authored value | Observed |
| --- | --- |
| `=1+1` | `'=1+1` |
| `=2*3` | `'=2*3` |
| `+1+1` | `'+1+1` |
| `-1+1` | `'-1+1` |
| `@SUM(1,2)` | `'@SUM(1,2)` |
| tab then `=1+1` | `'` tab `=1+1` |
| CR then `=1+1` | `'` then LF `=1+1` (CR normalized to LF) |

The leading apostrophe is a visible character in the cell in LibreOffice. The CR case is
reported as a text difference only because the CR was normalized to LF, not because the value
was evaluated. The legitimate values behaved exactly as in the mitigation-off table (numbers
stayed numbers, the other values stayed text).

### Raw excerpt

From `libreoffice-results.json` (D-formulas-off, row 2, column 2):

```json
{"row":2,"column":2,"expectedRaw":"=1+1","expectedFile":"=1+1","kind":"became-formula","observedText":"2","observedFormula":"of:=1+1"}
```

In the mitigation-on case there is no difference record for `=1+1`; the recorded entry is the
apostrophe entry:

```json
{"row":2,"column":2,"value":"=1+1","display":"visible","observedText":"'=1+1"}
```

The generated bytes for the mitigation-on file begin (escaped):

```text
id,value\r\n1,'=1+1\r\n2,'=2*3\r\n3,'+1+1\r\n4,'-1+1\r\n5,"'@SUM(1,2)"\r\n6,'\t=1+1\r\n7,"'\r=1+1"\r\n...
```

## Excel 16.0 build 20430

All 7 workbooks opened and closed without saving. Excel was started fresh by the script and no
EXCEL process remained afterwards.

### Encoding

Excel read the file without a BOM using the system ANSI code page (Windows-1252), so every
non-ASCII value was garbled. With the BOM the text was exact. The numeric `id` cells became
numbers in both cases.

| Authored value | BOM off observed | BOM on observed |
| --- | --- | --- |
| `José García` | `JosÃ© GarcÃ­a` | `José García` |
| `Zürich` | `ZÃ¼rich` | `Zürich` |
| `Ẹ̀kọ́ Ìbàdàn` | `áº¸Ì€ká»\u008dÌ\u0081 ÃŒbÃ dÃ n` | `Ẹ̀kọ́ Ìbàdàn` |
| `Ṣé` | `á¹¢Ã©` | `Ṣé` |
| `李雷` | `æ\u009dŽé›·` | `李雷` |
| `北京` | `åŒ—äº¬` | `北京` |
| `Zoë 😀` | `ZoÃ« ðŸ˜€` | `Zoë 😀` |
| `Ọ̀ṣun` | `á»ŒÌ€á¹£un` | `Ọ̀ṣun` |

The BOM-off strings contain some control characters that are not visible in this document;
they are marked with `\u00xx` escapes where they occur. This confirms the UI sentence that
Excel on Windows may need the BOM for accented characters. The garble is not limited to
accents: it affects every non-ASCII character, including CJK and the emoji.

### Structure

| Feature | Observed |
| --- | --- |
| Embedded comma (`alpha, beta`) | preserved, one cell |
| Double quote (`say "hi"`) | preserved |
| Embedded LF (`line one` LF `line two`) | preserved |
| Embedded CRLF (`line A` CRLF `line B`) | preserved as CRLF: observed `line A\r\nline B` |
| Leading and trailing space (` spaced `) | preserved |
| Empty cells | preserved |
| 1,000-character cell | preserved, observed length 1,000 |
| CRLF vs LF record terminators | no difference in the parsed grid |

Row and column counts were 8 x 3 in both B cases.

### Numbers

| Authored value | Observed `Text` | Observed `Value2` | NumberFormat |
| --- | --- | --- | --- |
| `0012` | `12` | `12` | General |
| `00123` | `123` | `123` | General |
| `1234567890123456` | `1.23457E+15` | `1234567890123450` | General |
| `12345678901234567890` | `1.23457E+19` | `12345678901234500000` | General |
| `1E+15` | `1.00E+15` | `1000000000000000` | `0.00E+00` |
| `1e5` | `1.00E+05` | `100000` | `0.00E+00` |
| `2024-01-02` | `1/2/2024` | `45293` | `m/d/yyyy` |
| `1/2/2024` | `1/2/2024` | `45293` | `m/d/yyyy` |
| `00123.50` | `123.5` | `123.5` | General |

Excel converted both date-looking values to dates (serial 45293 is 2 January 2024) and lost
digits beyond its 15-significant-digit precision on the 16- and 20-digit identifiers.

### Formula-like values, mitigation off

| Value | Observed | Classification |
| --- | --- | --- |
| `=1+1` | `2`, formula `=1+1` | formula |
| `=2*3` | `6`, formula `=2*3` | formula |
| `+1+1` | `2`, formula stored as `=1+1` | formula |
| `-1+1` | `0`, formula stored as `=-1+1` | formula |
| `@SUM(1,2)` | `3`, formula stored as `=SUM(1,2)` | formula |
| tab then `=1+1` | tab then `=1+1` | string |
| CR then `=1+1` | CR then `=1+1` | string |
| `-12.5` | `-12.5` | number |
| `-3` | `-3` | number |
| `+234 803 000 0000` | `+234 803 000 0000` | string |
| `+2348030000000` | `2.34803E+12` | number |
| `(012) 345 6789` | `(012) 345 6789` | string |
| `-` | `-` | string |
| `+` | `+` | string |

Without mitigation, five of the seven flagged shapes were evaluated by Excel: the two `=`
values plus `+1+1`, `-1+1` and `@SUM(1,2)`. The tab- and CR-prefixed values stayed text.

### Formula-like values, mitigation on

`serializeCsvWithStats` reported `mitigatedCount: 7`, matching the authored expectation. All
seven flagged values were read back as strings, with no formula cell:

| Authored value | Observed |
| --- | --- |
| `=1+1` | `'=1+1` |
| `=2*3` | `'=2*3` |
| `+1+1` | `'+1+1` |
| `-1+1` | `'-1+1` |
| `@SUM(1,2)` | `'@SUM(1,2)` |
| tab then `=1+1` | `'` tab `=1+1` |
| CR then `=1+1` | `'` CR `=1+1` |

The leading apostrophe is a visible character in the cell in Excel. No formula was evaluated.
The legitimate values behaved exactly as in the mitigation-off table.

### Raw excerpt

From `excel-results.json` (C-numbers, the 16-digit identifier):

```json
{"row":2,"column":3,"expectedRaw":"1234567890123456","expectedFile":"1234567890123456","kind":"became-Double","observedText":"1.23457E+15","observedValue":"1234567890123450","observedValueType":"Double","observedNumberFormat":"General"}
```

From the mitigation-on case:

```json
{"row":2,"column":2,"value":"=1+1","display":"visible","observedText":"'=1+1"}
```

## Cross-application summary

- UTF-8 read-back: LibreOffice needs no BOM; Excel on this machine needs the BOM for any
  non-ASCII text.
- CSV structure (quotes, commas, spaces, empty cells, long text) survived in both. The one
  exception is a CRLF inside a quoted field: LibreOffice normalized it to LF; Excel preserved
  it.
- Numbers and dates: both applications convert leading-zero IDs, long digit strings,
  scientific notation and date-looking values. Excel also converted `1/2/2024`, which
  LibreOffice kept as text.
- Formula-like values without mitigation: LibreOffice evaluated only `=`-prefixed values;
  Excel evaluated `=`, `+`, `-` and `@` shapes. With the apostrophe mitigation all seven
  flagged shapes stayed text in both applications, with the apostrophe visible in the cell.
- Values CleanSheet does not flag can still be reformatted by the application:
  `+2348030000000` became a number in both (and scientific notation in Excel), and Excel turned
  both date-looking strings into dates. This is application behavior, not a CleanSheet
  transformation; the file itself still contains the original text.

## Not tested

- Google Sheets, Apple Numbers and any other spreadsheet application.
- Any version of Excel or LibreOffice other than the ones listed above.
- Any regional setting other than `en-US` with `,` as list separator, `.` as decimal separator
  and Windows-1252 as the ANSI code page; other date formats, separators or locales.
- Protected View, Mark-of-the-Web (the generated files have no zone identifier), Trust Center
  policies and other enterprise security settings.
- Hyperlink, DDE, external-data, macro or command payloads: the payload guard rejects them and
  no such value was generated or opened.
- xlsx, ods or fods import or export by CleanSheet (no such feature exists).
- Interactive GUI import dialogs and every option they offer; only default CSV handling was
  used (headless conversion for LibreOffice, default `Workbooks.Open` arguments for Excel).
- Double-clicking the file in Explorer: COM automation and headless conversion approximate it
  but are not identical to a person opening the file.
- Files larger than these small cases, and text beyond the sample characters used here.

## Limits of this evidence

- One machine, one locale and one version of each application. Behavior can differ on other
  systems, versions, locales and security configurations.
- Excel's `Text` property is what the cell displays under its current column width and number
  format; `AutoFit` was applied before reading. A person's column width or format can change
  the displayed string without changing the stored value.
- LibreOffice was read through a headless conversion to FODS; its interactive import dialog and
  on-screen rendering were not exercised.
- The FODS conversion normalized one embedded CRLF to LF, so the read-back is not byte-for-byte
  identical to the cell content in every case.
- Only seven small, harmless cases were tested. Absence of a problem in these cases is not
  proof that no spreadsheet application can misinterpret any exported file. The product
  statement that CleanSheet cannot guarantee a file is safe to open in every spreadsheet
  program still stands.

## Contradictions found

- `README.md`, Export screen, Limits: "Exported files were not opened in Excel or LibreOffice
  as part of verification." This sentence is now false and is replaced by a link to this file
  in the P13b README update. No UI copy is changed by P13b.
- The UI sentence "Excel on Windows may need the BOM to display accented characters correctly"
  is confirmed, and the observed effect is broader than accented characters: without the BOM,
  every non-ASCII character tested was garbled.
- The UI option "Prefix these values with an apostrophe so spreadsheets read them as text" is
  confirmed for all seven flagged shapes in both applications. The apostrophe itself is
  visible in the cell in both applications; the UI does not claim that it is hidden.
- No other contradiction between the observed behavior and the UI or README was found.
