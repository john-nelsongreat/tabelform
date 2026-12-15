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

Prototype 2 includes adversarial local/central extra fields, package-wide raw-record
comparisons for untouched OOXML parts, source immutability, literal formula-like text,
fail-closed invalid-input handling, formula protection, unsupported-markup refusal,
and no-op byte identity.

Prototype 3 adds a feature-rich OOXML fixture covering workbook and worksheet extension
markers, custom package relationships and content-type declarations, shared strings,
an untouched formula cell and cached value, unchanged package-part inventory, and
byte-exact opaque custom XML. The edited workbook is reopened through SheetPatch.

Prototype 4 executes the generated WebAssembly bindings in a real Chromium module Worker.
It patches a supported fixture, refuses a formula-cell target and an unsupported
`mc:AlternateContent` worksheet fixture, and checks that caller-owned input bytes remain
unchanged. A separate Python standard-library verifier reopens the output and checks ZIP
CRCs, package inventory, byte-identical untouched package parts, the edited cell, and an
untouched formula.

Prototype 5 takes the exact Chromium Worker output artifact, reopens and saves it with
LibreOffice Calc, then independently verifies the resulting XLSX. LibreOffice 24.2.7.2
passed: the output had valid ZIP CRCs and 10 unique parts; the `Data` sheet, edited A1
text, C1 formula (`1+1`), and cached result (`2`) all survived.

CI runs native tests, strict Clippy, Rust formatting, WebAssembly compilation, the
Chromium Worker round-trip, and the independent LibreOffice reopen/save gate. The
browser and LibreOffice jobs use a Playwright-supported Ubuntu 24.04 runner.

A browser Worker smoke test and independent LibreOffice reopen checks remain separate
integration gates; they are not claimed as completed by this isolated Rust CI.

## Known constraints inherited from the candidate

SheetPatch 1.2.0 refuses ZIP64 and unsupported worksheet markup including
`mc:AlternateContent`. It protects formula cells, merged non-anchor cells,
table headers and cells with relevant metadata. These refusals are expected
behavior; the prototype must preserve them.


Prototype 7 extends the real Chromium Worker preflight corpus with malformed
ZIP structural records: local/central compression-method, CRC, size, and filename
disagreement; duplicate local-header offsets; and an EOCD entry-count mismatch.
Each case must be rejected as corrupt before SheetPatch is called, and the
Worker harness verifies that caller-owned input bytes remain unchanged. This is
a deterministic adversarial regression corpus, not a substitute for fuzzing or
a formal proof of ZIP parser correctness.


Prototype 8 adds real compressed XLSX fixtures for the declared per-entry and
aggregate expanded-size budgets. The per-entry case expands just over 50 MiB
while remaining below the compressed-file and compression-ratio gates; the
aggregate case contains five individually permitted 41 MiB parts, exceeding
the 200 MiB archive budget in total. Both must be rejected before the writer.


Prototype 9 goes beyond declared metadata limits. It creates ZIP data-descriptor
entries whose CRC and compressed sizes remain truthful but whose uncompressed
size is understated consistently in both the descriptor and central directory.
The real Worker must still stop actual decompression at the 50 MiB per-entry
and 200 MiB aggregate ceilings, before any parser or writer is invoked.


Prototype 10 expands XML entity-declaration defenses with UTF-16LE and UTF-16BE
BOM-encoded parts, lowercase declaration spellings, and a DOCTYPE marker positioned
across a decompression chunk boundary. Each must be rejected as
`workbook-metadata-invalid` by the real Worker preflight before SheetPatch.


Prototype 11 adds percent-encoded package-path attacks: encoded dot segments,
backslashes, leading slashes, NUL bytes, double-encoded traversal, encoded
drive prefixes, and encoded URI schemes. Every path must be refused by the
production preflight before the writer is reached.
