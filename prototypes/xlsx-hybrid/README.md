# XLSX hybrid prototype — slice 1

**Status: experimental, isolated, not production-enabled.**

This first slice wraps the pinned SheetPatch 1.2.0 source snapshot
(`8a51f3d085a92726387f6bb9de0825d6e3f62ad3`) behind a narrow WebAssembly API.

## Current capability

- Accept an existing XLSX byte array.
- Apply one literal text value to one existing worksheet cell.
- Return a new XLSX byte array only after successful edit and serialization.
- Keep the caller's source bytes untouched.
- Surface unsupported structures as errors; there is no fallback writer.
- No-op serialization must be byte-identical.
- Untouched opaque package-part content must remain unchanged.\n- Untouched local ZIP records (header, compressed payload and descriptor) and central-directory entries must remain byte-identical apart from relocated local-record offsets.

## Explicit non-goals

No new workbook creation, numeric/date/formula editing, multi-cell transactions,
ZIP64 editing, macro-enabled editing, formula recalculation, package compaction,
UI integration, persistence integration, or production write-back.

The caller must first pass the existing `inspectExcelWorkbook()` full preflight.
This wrapper does not replace or weaken that security boundary.

## First verification gate

The isolated crate tests a minimal OOXML package, one text-cell edit, reopen/read,
source immutability, untouched opaque-part content, and byte-identical no-op save.
CI also checks compilation for `wasm32-unknown-unknown`.

The next iteration will add the adversarial package corpus and byte-level local
record / central-directory comparisons, then run a real browser Worker smoke test
and independent LibreOffice reopen checks before considering UI integration.

## Known constraints inherited from the candidate

SheetPatch 1.2.0 refuses ZIP64 and unsupported worksheet markup including
`mc:AlternateContent`. It protects formula cells, merged non-anchor cells,
table headers and cells with relevant metadata. These refusals are expected
behavior; the prototype must preserve them.
