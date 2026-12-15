# XLSX hybrid prototype phase report (P1–P20)

**Status:** Prototype research gates passed; production integration is not approved.

This report consolidates the isolated preservation-first XLSX writer experiments. All prototype branches remain separate from main. No application dependency, import/export UI, persistence path, or production write-back was enabled by this phase.

## Executive result

The experiments support a split architecture:

1. **Existing workbook edits:** retain the read-only XLSX reader and use a narrowly scoped, fail-closed worksheet patcher only after Tabelform-owned ZIP/OPC preflight. The pinned SheetPatch 1.2.0 prototype is not a general-purpose workbook writer.
2. **New workbook creation:** both Hucre 1.4.0 and XlsxFlow 1.2.1 passed meaningful streaming tests, but they have different capability boundaries. Neither is approved as the production writer until the product's required workbook feature set and output-size ceiling are explicitly selected.
3. **Validation:** stage the complete output separately, validate/reopen it independently, and expose it only after the entire stream succeeds. Never mutate the source workbook or offer partial output.

## Existing-workbook patch path: P1–P11

| Prototype | Result |
|---|---|
| [P1 — PR #51](https://github.com/john-nelsongreat/tabelform/pull/51) | Pinned SheetPatch 1.2.0; one literal text-cell patch; source bytes immutable; no-op save byte-identical; formula-cell and unsupported-markup refusal. |
| [P2 — PR #52](https://github.com/john-nelsongreat/tabelform/pull/52) | Added adversarial ZIP-record checks, including distinct local-header and central-directory extra fields; opaque package parts and untouched raw records preserved for the tested fixtures. |
| [P3 — PR #53](https://github.com/john-nelsongreat/tabelform/pull/53) | Tested OPC package inventory, custom relationships/content types, workbook and worksheet extensions, shared strings, formulas and cached values. |
| [P4 — PR #54](https://github.com/john-nelsongreat/tabelform/pull/54) | Executed the WASM patcher in a real Chromium module Worker; valid edit, formula refusal, unsupported markup refusal and input immutability passed. |
| [P5 — PR #55](https://github.com/john-nelsongreat/tabelform/pull/55) | Independently reopened and saved the browser-produced output through LibreOffice; tested cell and formula content survived. |
| [P6 — PR #56](https://github.com/john-nelsongreat/tabelform/pull/56) | Composed production preflight before writer invocation; tested duplicate parts, traversal, CRC mismatch, compression ratio and macro-enabled refusal. |
| [P7 — PR #57](https://github.com/john-nelsongreat/tabelform/pull/57) | Added local/central ZIP structure mismatch and duplicate local-record-offset cases. |
| [P8 — PR #58](https://github.com/john-nelsongreat/tabelform/pull/58) | Tested declared per-entry and aggregate expanded-size budgets. |
| [P9 — PR #59](https://github.com/john-nelsongreat/tabelform/pull/59) | Tested actual streamed DEFLATE expansion against understated size metadata and data descriptors. |
| [P10 — PR #60](https://github.com/john-nelsongreat/tabelform/pull/60) | Tested UTF-16LE/BE DTD/entity declarations, case variants and a marker crossing a decompression chunk boundary. |
| [P11 — PR #61](https://github.com/john-nelsongreat/tabelform/pull/61) | Tested seven encoded package-path attack forms. The follow-up fixes closed the double-encoded traversal and encoded Windows-drive-prefix gaps; the expanded cases passed. |

### Existing-workbook path limitations

- SheetPatch is proven only for the narrow tested cell-patch scope; it is not a general OOXML editor.
- It refuses ZIP64 and the tested full worksheet mc:AlternateContent fixture.
- The fixture corpus is synthetic and deterministic, not a broad real-world workbook corpus or a general ZIP fuzzer.
- LibreOffice reopen is not Microsoft Excel desktop compatibility proof.
- Complex workbook features and relationships still require explicit preserve/refuse policies. No silent removal or downgrade is allowed.
- Do not enable production write-back based on these prototypes alone.

## New-workbook streaming candidates: P12–P20

### Candidate comparison

| Capability / measurement | Hucre 1.4.0 | XlsxFlow 1.2.1 |
|---|---|---|
| License / isolated audit | MIT; zero vulnerabilities | MIT; zero vulnerabilities |
| 100k-row Node generation | PASS; ~87,828 KiB peak RSS | PASS; ~92,488 KiB peak RSS |
| 100k-row Chromium Worker | PASS; real module Worker | PASS; real module Worker |
| 500k-row generation | PASS; 2.56 s; 131,712 KiB RSS | PASS; 1.99 s; 134,788 KiB RSS |
| 500k output size | ~16.73 MB | ~16.73 MB |
| ZIP64 | Supported and emitted | Not supported; ZIP32 only |
| 1904 date system | Tested and preserved | No writer option exposed in tested API |
| Formula, styles, rich text, Unicode, whitespace | PASS | PASS |
| Tables and data validation | Not demonstrated by the tested streaming API path | PASS in P13 feature-rich fixture |
| Very-hidden worksheet | Not demonstrated by the tested streaming API path | Emitted correctly; LibreOffice re-save normalized it to hidden |
| Worksheet auto-filter | Emitted; LibreOffice re-save removed it | Table filter survived LibreOffice re-save |
| Overlong 32,768-character cell | Direct API does not refuse; Tabelform adapter guard required | Direct API refuses |
| Excel row ceiling | Automatically rolls into a second sheet | Explicitly refuses row 1,048,577 |
| Consumer cancellation | PASS; source generator finalized | PASS; source generator finalized |

### Detailed prototype evidence

- [P12 — PR #62](https://github.com/john-nelsongreat/tabelform/pull/62): Hucre generated a two-sheet 100k-row workbook in Node and a Chromium Worker. ZIP64, CRC, XML, row content, freeze pane and independent LibreOffice reopen passed. LibreOffice removed the worksheet auto-filter on re-save.
- [P13 — PR #63](https://github.com/john-nelsongreat/tabelform/pull/63): XlsxFlow generated a feature-rich workbook with a table, table filter, whole-number validation and a very-hidden Audit sheet. LibreOffice retained the table and validation but normalized veryHidden to hidden.
- [P14 — PR #65](https://github.com/john-nelsongreat/tabelform/pull/65): Hucre passed typed-cell, 1904-date, style, formula, rich-text, invalid-sheet-name and source-error tests.
- [P15 — PR #66](https://github.com/john-nelsongreat/tabelform/pull/66): the 500k-row high-cardinality comparison passed for both candidates. XlsxFlow was faster in this run; Hucre used slightly less memory.
- [P16 — PR #67](https://github.com/john-nelsongreat/tabelform/pull/67): cancellation propagated to source cleanup. Hucre stopped after 1,688 rows and XlsxFlow after 2,707 rows, out of one million available.
- [P17 — PR #68](https://github.com/john-nelsongreat/tabelform/pull/68): XlsxFlow passed the mirrored typed-cell and failure-propagation checks. It has no tested 1904-date option and no ZIP64 support.
- [P18 — PR #69](https://github.com/john-nelsongreat/tabelform/pull/69): confirmed the 32,767-character Excel cell-text limit. Hucre's direct API accepts 32,768 characters, so a Tabelform-owned guard was added for cell values, rich-text runs and headers. Hucre's small-cap rollover and repeated headers passed.
- [P19 — PR #70](https://github.com/john-nelsongreat/tabelform/pull/70): at 1,048,577 data rows, Hucre rolled over with correct repeated headers. It generated a 7.94 MB file in ~1.45 s at 137,724 KiB peak RSS. XlsxFlow explicitly refused row 1,048,577.
- [P20 — PR #71](https://github.com/john-nelsongreat/tabelform/pull/71): the Hucre guard passed in a real Chromium Worker. Exactly 32,767 characters produced a valid 3,473-byte workbook; 32,768 characters were refused; only the valid workbook was offered for download; independent ZIP/OpenPyXL verification passed.

### New-workbook decision

**Do not approve either candidate for production yet.**

- Hucre is the stronger candidate where ZIP64, 1904 dates, automatic row rollover and lower measured memory are mandatory. It requires the Tabelform-owned cell-text guard and staged-output handling. The tested LibreOffice round-trip removes worksheet auto-filter metadata.
- XlsxFlow is the stronger feature-rich candidate in the tested API path: tables, validation and very-hidden sheet state are available, and it was faster in the 100k/500k runs. It requires a strict output ceiling below the ZIP32 limit, has no tested 1904 date-system switch, and refuses rather than rolls over at Excel's row ceiling.
- If Tabelform adopts a maximum output size comfortably below 4 GiB, XlsxFlow's ZIP32 limitation may be acceptable. If ZIP64 and automatic rollover are required, Hucre is the better base but needs the adapter guard and any missing workbook features implemented by Tabelform.
- The final choice must follow a signed-off feature matrix, not benchmark speed alone. No package has been added to the application dependency graph.

## Repository security baseline

The normal application CI exposed a pre-existing semver 6.3.1 ReDoS advisory (GHSA-rfgr-cjwv-66j6), unrelated to either XLSX writer. The lockfile-only remediation updates it to 6.3.2; isolated npm audit reports zero vulnerabilities and npm run verify passed.

- [Security fix — PR #72](https://github.com/john-nelsongreat/tabelform/pull/72) is draft and unmerged.
- Prototype-only workflows passed their relevant native, WASM, Chromium, LibreOffice, preflight, fidelity, boundary and stress gates.
- Standard CI runs on branches created before the lockfile patch may continue to show the old audit failure until the security fix is reviewed and merged.

## Merge and production gates

All prototype PRs #51–#71 remain draft and unmerged. PR #72 is a separate draft security fix. No experimental branch has been merged into main.

Before production integration:

1. Review and approve the security lockfile PR #72.
2. Approve the new-workbook feature matrix and choose Hucre, XlsxFlow, or a deliberately scoped dual-writer design.
3. Promote the tested cell-text guard and output staging into the actual application adapter if Hucre is selected.
4. Set explicit output-size, memory, compression-ratio, row/column and cell-text limits.
5. Expand the workbook corpus with real files covering charts, drawings, pivots, slicers, external links, comments, macros, custom XML, extensions and unusual ZIP layouts.
6. Run local Microsoft Excel desktop open/edit/save compatibility checks. GitHub CI and LibreOffice cannot establish this.
7. Keep existing-workbook write-back disabled until the real-world corpus and desktop compatibility gates are accepted.

**Phase conclusion:** the research prototypes establish viable technical paths and expose the remaining trade-offs. They do not constitute production approval or authorization to merge.
