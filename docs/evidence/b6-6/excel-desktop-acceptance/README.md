# B6.6 Microsoft Excel desktop acceptance — mainline 18-workbook pack

**Result: PASS — 18 passed, 0 failed, owner visual review accepted 18/18.**

This is the owner-controlled Microsoft Excel desktop acceptance for the exact
B6.6 mainline revalidation pack. It covers 18 existing-workbook source/output
pairs produced by the B6.6 existing-workbook preservation writer. Every pair was
opened in real Microsoft Excel desktop, inspected visually, saved to an Excel
round-trip copy, and reopened.

This record is acceptance evidence only. It does not enable existing-workbook
production write-back, does not change the release gate, and does not authorize
Batch 8 or production persistence.

## Provenance

| Field | Value |
|---|---|
| Repository | `john-nelsongreat/tabelform` |
| Main commit tested | `a4d8cc9b31d80320fdd1c73fd091ef071cbdd07a` |
| Workflow | `B6.6 existing-workbook preservation writer` |
| Workflow run | [`50931682915`](https://github.com/john-nelsongreat/tabelform/actions/runs/50931682915) |
| Run event / branch | `push` / `main` |
| Run conclusion | `success` |
| Run created / updated | `2026-12-22T00:06:24Z` / `2026-12-22T00:08:32Z` |
| Artifact | `b6-6-excel-desktop-revalidation-pack` |
| Artifact ID | `17494422356` |
| Artifact size | 1,139,469 bytes |
| Artifact created | `2026-12-22T00:08:19Z` |
| Pack contents | `manifest.json`, `README.md`, `verify-excel-desktop.ps1`, 18 source workbooks, 18 writer outputs |

Only artifact `17494422356` from run `50931682915` was used. The earlier PR #155
21-workbook pack, the PR #157 artifact, and any previously extracted pack were
not used.

Pack file hashes recorded before the Excel run:

| File | SHA-256 |
|---|---|
| `manifest.json` | `98766d545fa2a2015585b8d3c2f18396da65be78f769f9544847f2ce81af11cb` |
| `verify-excel-desktop.ps1` | `7bee5faa62f9201f639f8dccdad85bca7af7b0427b21b5871b0048c43b2e8a0c` |
| Pack `README.md` | `45bfb815580ec97581d10b956db2a04693a120fe28fc5e39d10e95b86f2190cc` |

The manifest, verifier, and pack README were unchanged after the run. Byte-identical
copies of the manifest and verifier are published here; the pack README is at
`diagnostics/pack-README.md`.

## Environment

| Field | Value |
|---|---|
| Test date | 2026-12-22 (local time zone `W. Central Africa Standard Time`, UTC+01:00) |
| Windows | Microsoft Windows 11 Pro, version 10.0.26300, build 26300, UBR 10253, DisplayVersion 26H2, 64-bit |
| PowerShell | `5.1.26100.10248` Desktop (build `10.0.26100.10248`) |
| Microsoft Excel | COM `Version=16.0`, `Build=20625`, product code `{90160000-000F-0000-1000-0000000FF1CE}`, `Windows (64-bit) NT 10.00` |
| Excel executable | `C:\Program Files\Microsoft Office\Root\Office16\EXCEL.EXE` |
| Verifier session | `2026-12-22T00:18:20Z` to `2026-12-22T00:27:28Z` |
| Excel processes remaining after run | 0 |

No LibreOffice, OpenPyXL, browser preview, or CI result was substituted for
Microsoft Excel desktop. Trust Center settings were not changed, security
protections were not disabled, and no repair/recovery mode was used.

## Integrity verification

Preflight, before any workbook was opened in Excel:

- Manifest contains exactly **18** workbook entries.
- **18** source files and **18** writer-output files are present (**36** workbooks).
- All 36 SHA-256 values and byte sizes match the manifest.
- Unicode worksheet name verified as `Sheet・1` with codepoints
  `U+0053 U+0068 U+0065 U+0065 U+0074 U+30FB U+0031` — the correct katakana
  middle dot `U+30FB`, not a replacement or mojibake character.

Post-run, after all 18 workbooks were inspected and the round-trip copies were
reopened:

- All 36 original source/output SHA-256 values are unchanged. The report records
  `sourceSha256Before = sourceSha256After` and
  `outputSha256Before = outputSha256After` for every workbook.
- An independent audit (`diagnostics/final-audit.json`) and a later revalidation
  (`diagnostics/revalidation-check.json`) both found **0** integrity errors.
- The report is a byte-identical copy of the verifier output with SHA-256
  `a5e9c0fce58e90bb7d1f12e80479fdbb833af091a78492f4c6a5d81c176a9856`.

Full per-file hashes are in the tables below, in
`diagnostics/pre-run-sha256.txt`, and in the report's before/after fields.

## Method

1. Downloaded only artifact `17494422356` from mainline run `50931682915` into a
   new isolated directory and extracted it without touching any earlier evidence
   or `results` directory.
2. Ran the preflight hash/size/Unicode checks above and recorded the environment.
3. Opened PowerShell in the extracted pack directory and ran the documented
   relative command:

   ```powershell
   Set-ExecutionPolicy -Scope Process Bypass
   .\verify-excel-desktop.ps1 -PackDirectory . -Interactive
   ```

4. The verifier opened each original source read-only and each writer output in
   Microsoft Excel, checked worksheet names/order/visibility and the edited
   target cell, saved an Excel round-trip copy under `results/roundtrip/`, then
   closed and reopened that copy and repeated the checks.
5. Owner review: for each workbook the verifier was left waiting at its
   confirmation prompt. The output window and read-only source window were
   captured and inspected, then `Y` was relayed to the verifier's stdin. The
   verifier log shows exactly **18** answers, each after that workbook's
   screenshots were captured. No answer was generated automatically.
6. After the run, the report, round-trip copies, hashes, window metadata, and
   screenshot set were audited and preserved.

## Workbook results

All 18 workbooks passed and were accepted after visual inspection of the output
and read-only source windows. `Output A1` is the edited target value; the
round-trip copy reopened with the same value.

| # | Workbook ID | Target | Sheets in order (visibility) | Source A1 | Output A1 | Owner review |
|---|---|---|---|---|---|---|
| 1 | `apache-poi-unicodesheetname-xlsx` | `Sheet・1!A1` | Sheet・1 | `1` | `Tabelform corpus preserve probe` | accepted |
| 2 | `apache-poi-customxmlmappings-inverse-order-xlsx` | `Foglio1!A1` | Foglio1, Foglio2, Foglio3 | `ro` | `Tabelform corpus preserve probe` | accepted |
| 3 | `apache-poi-twosheetsonehidden-xlsx` | `Sheet2!A1` | Sheet1 (hidden), Sheet2 | `Sheet2A1` | `Tabelform corpus preserve probe` | accepted |
| 4 | `apache-poi-conditional-formatting-cell-is-xlsx` | `_TGK_HIDDEN!A1` | _TGK_HIDDEN, Sheet1 | `Template00` | `Tabelform corpus preserve probe` | accepted |
| 5 | `apache-poi-themes-xlsx` | `Sheet1!A1` | Sheet1 | `lt1` | `Tabelform corpus preserve probe` | accepted |
| 6 | `apache-poi-charttitle-notitle-xlsx` | `Sheet1!A1` | Sheet1 | `1` | `Tabelform corpus preserve probe` | accepted |
| 7 | `apache-poi-dateformattests-xlsx` | `Flags!A1` | Flags, Tests | `Flag Name` | `Tabelform corpus preserve probe` | accepted |
| 8 | `apache-poi-sharedhyperlink-xlsx` | `Hoja1!A1` | Hoja1 | `http://www.apache.org` | `Tabelform corpus preserve probe` | accepted |
| 9 | `apache-poi-headerfootercomplexformats-xlsx` | `Sheet1!A1` | Sheet1, Sheet2, Sheet3 | (empty) | `Tabelform corpus preserve probe` | accepted |
| 10 | `closedxml-date1904system-xlsx` | `DateSystems!A1` | DateSystems | `Date:` | `Tabelform corpus preserve probe` | accepted |
| 11 | `closedxml-excelproducedworkbookwithimages-xlsx` | `Sheet1!A1` | Sheet1 | (empty) | `Tabelform corpus preserve probe` | accepted |
| 12 | `closedxml-commentandbutton-xlsx` | `Sheet1!A1` | Sheet1 | (empty) | `Tabelform corpus preserve probe` | accepted |
| 13 | `closedxml-templatewithtablesourcepivottables-xlsx` | `Input!A1` | 28 sheets, order preserved (Input ... Checks), all visible | `Calculation` | `Tabelform corpus preserve probe` | accepted |
| 14 | `closedxml-validationwithsheetreference-xlsx` | `UI Sheet!A1` | UI Sheet, ValuesSheet | `Cell below has validation with references to the 'ValuesSheet'.` | `Tabelform corpus preserve probe` | accepted |
| 15 | `closedxml-loadsheetswithcommas-xlsx` | `Sheet1, Sheet3!A1` | Sheet1, Sheet3, Sheet2 | (empty) | `Tabelform corpus preserve probe` | accepted |
| 16 | `openxml-sdk-complex01-xlsx` | `Sheet1!A1` | Sheet1, Sheet2 | `1` | `Tabelform corpus preserve probe` | accepted |
| 17 | `exceljs-many-columns-xlsx` | `Sheet1!A1` | Sheet1 | `this` | `Tabelform corpus preserve probe` | accepted |
| 18 | `exceljs-shared-string-with-escape-xlsx` | `Sheet1!A1` | Sheet1 | `_x000D_` | `Tabelform corpus preserve probe` | accepted |

Notes from the visual review:

- Workbook 1 (`apache-poi-unicodesheetname-xlsx`): both tabs display `Sheet・1`
  correctly. The verifier target is `Sheet・1!A1` in source, output, and
  round-trip checks; no corrupted characters were substituted.
- Workbook 3: the source and output each show only `Sheet2`; the hidden `Sheet1`
  remained hidden in both and in the round-trip copy.
- Workbook 4: the hidden `_TGK_HIDDEN` target sheet and the conditional-formatting
  sheet are both present in the expected order.
- Workbook 13: all 28 sheets, including table, pivot-table, and chart-dependent
  sheets, remained present, visible, and in the original order.
- Workbook 15: the comma-containing sheet name `Sheet1, Sheet3` is preserved
  exactly.

## Owner visual review

- Owner-confirmed visual inspections: **18 of 18**.
- Repair, recovery, corruption, unreadable-content, or unexpected Protected View
  warning observed: **none**.
- Every workbook's output window and read-only source window opened normally and
  was inspected.
- Worksheet names, order, and visibility matched the source and the manifest for
  every workbook.
- The edited target cell contained `Tabelform corpus preserve probe` in every
  output and every reopened round-trip copy.
- No unexpected visual change was observed. Where the edited `A1` value is part
  of a chart's source data, Excel recalculated the dependent chart from the edited
  value; this was expected and accepted during the visual review.

Each `screenshots/<nn>-<workbook-id>-windows.txt` file records the visible
top-level windows of the Excel process at capture time. Every capture lists only
the output and source `XLMAIN` windows; no dialog-class window (`#32770`) and no
repair/recovery/Protected View title appeared. A keyword scan of all 18 metadata
files found **0** warning matches.

## Automated round-trip verification

Excel saved one round-trip copy per workbook under
`results/roundtrip/<workbook-id>.excel-roundtrip.xlsx`, then closed and reopened
each copy. For all 18 copies:

- The target value after reopening equals the expected edited value.
- The worksheet signature (names, order, visibility) after reopening equals the
  source and output signatures.
- The reopened copy's SHA-256 equals the hash recorded in the report.

Round-trip copies are **not committed** because Excel writes local
profile/session metadata into saved packages. Their SHA-256 values are recorded
here and in `diagnostics/roundtrip-sha256.txt`; the copies remain in the local
acceptance workspace.

| # | Workbook ID | Round-trip SHA-256 |
|---|---|---|
| 1 | `apache-poi-unicodesheetname-xlsx` | `8fdda9974583c340b992d6f2616cc70e128234e6b73b56dfb68ff6517fd3e7a5` |
| 2 | `apache-poi-customxmlmappings-inverse-order-xlsx` | `764955be07497b57f19952405ac022f920066fc65fd971ecc1a1acfdacfd70bc` |
| 3 | `apache-poi-twosheetsonehidden-xlsx` | `30c652080a61056dfc5ace4d807e2ae6769ad394e773740765776f6569514d2a` |
| 4 | `apache-poi-conditional-formatting-cell-is-xlsx` | `c9308f0addc0fb02bfb26263ad5d83891244dd4fcfbb9557a6f180f03c0714a8` |
| 5 | `apache-poi-themes-xlsx` | `8bed55c7a9005ddb0bbeafb33565f13772e74e14521f05ddacbaf973d1967888` |
| 6 | `apache-poi-charttitle-notitle-xlsx` | `7a5e6b922d0b001b189e9c2b0192867c81230c9142c6523195255ae18ae22e62` |
| 7 | `apache-poi-dateformattests-xlsx` | `a431202afd48e98827b0d91248b662acb479a4dd9adc1c25ad6276ec642faffc` |
| 8 | `apache-poi-sharedhyperlink-xlsx` | `3d2957ca8c45f23aa8903a3813ad5689e6e6ab424230e0c038a09ad8b7633756` |
| 9 | `apache-poi-headerfootercomplexformats-xlsx` | `db658b58ed5843a9f07777d71552799ce76d301b25fc1c275ddd65f31791c94e` |
| 10 | `closedxml-date1904system-xlsx` | `21cd09004bef33afdafd4296f5ca8c99af8ac2be1d3cdd9461b122b26d1c7171` |
| 11 | `closedxml-excelproducedworkbookwithimages-xlsx` | `39774ca93cd1b2bb929215f5e531ed6e94d529064474ae98481cb5ddad929105` |
| 12 | `closedxml-commentandbutton-xlsx` | `3df29586c94b9caa6a1089f1e709714932a2d1a516bf6e757b314ee1c0b41028` |
| 13 | `closedxml-templatewithtablesourcepivottables-xlsx` | `c1434b5201f62bee51e4bdecf1266af5ac4a1d0be2ffae181bf36a6a915d80bc` |
| 14 | `closedxml-validationwithsheetreference-xlsx` | `4f490da2004a63cee8a184d3c989a65986913b1ff278fedb9866ef31a447e601` |
| 15 | `closedxml-loadsheetswithcommas-xlsx` | `be49597e1d2f0c0fb4b154049a90630e12af1f94634069803f19c38813ddb85e` |
| 16 | `openxml-sdk-complex01-xlsx` | `89af708d847474b9260c6da73cfb14e56d908e9c5ba440207fab3c65110d44d7` |
| 17 | `exceljs-many-columns-xlsx` | `0dd6b75ffa36b00f91f0e435b657fae4cf409ba59f74c1240e40106a3b26d9f2` |
| 18 | `exceljs-shared-string-with-escape-xlsx` | `2b7ff1c420a4b78d9b183767fc35c64b868031c64dbba56f21e11807e9291afb` |

## Source and output integrity

The hashes below are the manifest values and the values recorded by the verifier
before and after the Excel run. For every row, source before = source after and
output before = output after.

| # | Workbook ID | Source SHA-256 (before = after) | Output SHA-256 (before = after) |
|---|---|---|---|
| 1 | `apache-poi-unicodesheetname-xlsx` | `2d7414dd71e5b3e33602c19ad454f072771ea164d7477a3b3b4cddf6c622dc67` | `5de431c9ce992b95725d038bf236a5282d9d2a4bdb83062481f3e6a1a3c3e4ea` |
| 2 | `apache-poi-customxmlmappings-inverse-order-xlsx` | `acbba8c672a3977e24813f017c276986d06909760835a5a3a12899e2a8816c87` | `1da69201198ddda3d624814bc45faf17437116dcfec3c52fc48006227c0e8c61` |
| 3 | `apache-poi-twosheetsonehidden-xlsx` | `3e9749837cac5a19a7628d7e60c1a1c6d0ff7657f27fa7904b217b96e0dc534f` | `f23134f2e22a5ccd6744236caeb96787fd19b3d1f2364d3f9483ad46ded9c3f2` |
| 4 | `apache-poi-conditional-formatting-cell-is-xlsx` | `7deed8f22cb3cf45733a94b975950b49f6ab89e37e891e62f0be8a0b07d9bc26` | `e744e227d6af41620c1b3fcbcc13a5fbda40b69189d1e8a968cb729ef6c96d14` |
| 5 | `apache-poi-themes-xlsx` | `675234ce15443e36e8bb41869cfc700143b1ac7152ebb7531fc49a92789b3be4` | `6efc84d6de94be1317d64c56646de43ee0dcc2d066918790df5335095f2094a6` |
| 6 | `apache-poi-charttitle-notitle-xlsx` | `9be4f74eea0dcbb802473be420f0e0ce0c45a47deec398d71c7411483a4ddf70` | `07a1d904329c0b524a7be554f4f88900617a2d489586b24ba79c76ee8fce29cc` |
| 7 | `apache-poi-dateformattests-xlsx` | `16445dc0deba00671ee4315015a970d415ce9886da59c974532d946e99276c66` | `6ede828b523714499ad1fdb29ae91402edba90f9fa4da24a4bdc8bf40384e5d2` |
| 8 | `apache-poi-sharedhyperlink-xlsx` | `91329edc5d293926c0294b6443449d90b3ac9d53a174c2f5c4d9e59ecea8fc73` | `cca4f8c1e20e3ee35445c8ab7bb042dfce8b035078246eb25918f1b8294a6ace` |
| 9 | `apache-poi-headerfootercomplexformats-xlsx` | `70828c7e2e8b0068410009e7ab5054e475d1195ad6c6f4303e03732ab8f7ca9c` | `41759121c06c710c59e00caa0d96b9d7fedb2a4c4f598c1778f19d6efc79ebd2` |
| 10 | `closedxml-date1904system-xlsx` | `62c0a393a0030c2285b6b5c0d7cfcd0f503413f1bcc9d10253be48d902934531` | `d2396ea1aa42cb3d85b6b2433cb1ae7a197d33f89daca01a2156fc63e4852ccc` |
| 11 | `closedxml-excelproducedworkbookwithimages-xlsx` | `ba0ec247ce91891bc120d42768403e17b8c9868b33944dc818bfb2b5e2087133` | `ad0a4bd797422f4c535cafc414ff8fde803fa709ea786e6d37e66d8631abf801` |
| 12 | `closedxml-commentandbutton-xlsx` | `dd5e82d00baae1a57444a94598599890cf6947da3be7638edb6d30b7b5010191` | `6c7afc650d6e8b68071993b726bea2757c117e5a4dfb821eb0e17939ea91c06a` |
| 13 | `closedxml-templatewithtablesourcepivottables-xlsx` | `c61200baa55082139a1c9e5ccc159c100b708cd2bc5d5d1c2157fc018d629eaf` | `221a16b0ddd95452eae7714c2c0027a3521006de03a3532475885704f01fdc2d` |
| 14 | `closedxml-validationwithsheetreference-xlsx` | `08f451ea8947b8ef39b725cbdec79675a05cbb7076f9d713212100e559cd5c56` | `e5265aeef98898e2312cd86c75c5afccf6e57f645e877be297dced288a21847c` |
| 15 | `closedxml-loadsheetswithcommas-xlsx` | `9dec00d3bc88db33ec0ebaff1caee726904da68018f711789b3244b91754d7d6` | `6ba018d4012eae6210524c32ed78c323be71e12eaa32ae6ab42d93ce1fb7f869` |
| 16 | `openxml-sdk-complex01-xlsx` | `86e256876dc2b6f4ed15cc0ffaafb4c5161b46294a19f2fe47fd6e5974906190` | `fd239bd4812bb68fc9ff6997b245e46c98ab9ef35ad34523537a259d1bcf22e8` |
| 17 | `exceljs-many-columns-xlsx` | `265f9f6afe084ef09d77affab1924a0c98f96712a19d887b8ba2c0b1c4310af0` | `0c76e0d5568aac2ae23150bead6f907184bac006dbe57d4a6b0eebbc4e727c7c` |
| 18 | `exceljs-shared-string-with-escape-xlsx` | `eb3784518d5bed91355e8c77fa72c4395a66f6a62945ff1b2b41993b329a3b70` | `d11b49f07a5029b74f484e0148f8aa00fcec4a2946fd4e9f547aa1b2c3faa949` |

## Screenshots

The published screenshot set contains **38** window-only PNGs and **18** window
metadata files:

- `screenshots/<nn>-<workbook-id>-excel-main.png` — the writer output window in
  Excel (18 files).
- `screenshots/<nn>-<workbook-id>-win-1-XLMAIN.png` — the original source
  workbook, opened read-only in Excel (18 files).
- `screenshots/04-...-source-target.png` and
  `screenshots/07-...-source-target.png` — source-window captures after navigating
  to the edited target sheet (2 files).
- `screenshots/<nn>-<workbook-id>-windows.txt` — visible Excel window
  enumeration, capture timestamp, process ID, and capture paths (18 files).

The `<nn>` prefix matches the manifest order used in the tables above. The
full-screen captures taken during the local review are **not** published because
they include the unrelated desktop and taskbar; they remain in the local
acceptance workspace and are listed in the metadata files.

## Warnings and exceptions

- Repair, recovery, corruption, or unexpected Protected View warning: **none**.
- Verifier errors: **none**. `error`, `errorType`, and `errorHResult` are null for
  all 18 results.
- Failed workbooks: **none**.
- The verifier recorded the local test host's computer name and Windows account
  name in the report's `environment` block. They are retained exactly as recorded
  to keep the published report byte-identical to the verified report.

## Supporting evidence

| Path | Contents |
|---|---|
| `excel-desktop-report.json` | Complete verifier report (byte-identical copy), SHA-256 `a5e9c0fce58e90bb7d1f12e80479fdbb833af091a78492f4c6a5d81c176a9856` |
| `manifest.json` | Original pack manifest (byte-identical copy) |
| `verify-excel-desktop.ps1` | Exact verifier used (byte-identical copy) |
| `screenshots/` | 38 window screenshots and 18 window metadata files |
| `diagnostics/environment.json` | Windows/Excel/PowerShell environment capture |
| `diagnostics/preflight.json` | Manifest entry, file count, hash/size, and Unicode preflight |
| `diagnostics/pre-run-sha256.txt` | Pre-run hashes for all 36 source/output workbooks |
| `diagnostics/pre-run-pack-files-sha256.txt` | Pre-run hashes for manifest, verifier, and pack README |
| `diagnostics/final-audit.json` | Post-run audit: 18 passed, 18 accepted, 0 integrity errors, 0 warning matches |
| `diagnostics/revalidation-check.json` | Independent later recheck of report, hashes, and round-trips |
| `diagnostics/roundtrip-sha256.txt` | SHA-256 for each of the 18 Excel round-trip copies |
| `diagnostics/verifier-stdout.log` | Verifier/controller output showing 18 answers and 18 `[PASSED]` lines |
| `diagnostics/verifier-state.json` | Controller state: exact command, working directory, exit code 0, 18 answers |
| `diagnostics/workflow-run-50931682915.json` | Workflow run provenance |
| `diagnostics/pack-README.md` | Original pack instructions |
| `diagnostics/harness/` | Controller and screenshot capture scripts used for the local run |
| `SHA256SUMS.txt` | SHA-256 for every published file except itself |

## Outstanding acceptance items

- This evidence PR requires review and passing required CI checks before merge.
- Publishing this evidence does not by itself declare B6.6 accepted; the evidence
  review is the remaining B6.6 acceptance step.
- Batch 8 owner walkthrough: **not started**.
- Android physical-device acceptance: **not started**.
- Existing-workbook production write-back, production UI/export/persistence
  wiring, and release-gate changes: **not enabled**.

## Reproduction

Use the same artifact and the documented command from the extracted pack
directory:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\verify-excel-desktop.ps1 -PackDirectory . -Interactive
```

The verifier and manifest are published here with the hashes above. Re-running
the verifier writes a new `results/excel-desktop-report.json` and new round-trip
copies; it does not overwrite the supplied source or output workbooks.
