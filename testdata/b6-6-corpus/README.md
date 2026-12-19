# B6.6 public workbook corpus

This is a pinned public regression corpus for B6.6 preservation and writer validation. It contains 38 files (16,123,105 bytes) from four upstream open-source test repositories:

- Apache POI `test-data/spreadsheet` — Apache-2.0
- ClosedXML `ClosedXML.Tests/Resource` — MIT
- Open XML SDK test assets — MIT
- ExcelJS integration fixtures — MIT

Every file is pinned to an upstream commit and SHA-256. The workbook files are downloaded into `.cache/b6-6-corpus/` and are not committed to this repository. This keeps binary fixtures reproducible without copying upstream assets into Tabelform.

## Commands

```bash
npm run corpus:download
npm run corpus:verify
```

The downloader verifies exact byte size and SHA-256 before accepting a file. The verifier checks pinned byte sizes, SHA-256 hashes and ZIP signatures without expanding archive contents. The metadata corpus test then applies Tabelform's bounded ZIP preflight before extracting OOXML parts. This intake stage does **not** prove workbook fidelity or write-back compatibility; those are separate acceptance tests.

## Feature coverage

The curated set includes formulas/cached values, shared formulas, booleans, Unicode sheet names, 1904 date systems, tables, validation, conditional formatting, themes/styles, charts, images/drawings, comments, hyperlinks, external workbook relationships, custom XML, extension lists, dialog/chart sheets, hidden sheets, wide sheets and a 14.7 MB workbook.

Two files are quarantined and must not be used as ordinary writer fixtures: an XML-bomb proof-of-concept and an ActiveX-containing workbook. They are downloaded only for explicit security-boundary tests; no macros, ActiveX or external relationships are executed or resolved.

The upstream projects retain their own licenses. The manifest records the exact source repository, commit, path, license, size and checksum for each file. Do not remove that provenance.
