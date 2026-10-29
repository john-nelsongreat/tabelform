# fixtures

Read-only reference CSV data. **Nothing arrives here in P0** — these files are created
in P1 (import), when parsing lands. P0 deliberately contains no fixture data, so any
test that expects one will fail until P1.

Planned fixtures (P1): small hand-checked files with ragged rows, duplicate and empty
headers, BOM, quoted fields, embedded newlines, leading zeros, long IDs, and a 100k-row
file for the performance threshold in docs/BEHAVIOR.md § 2.

Rules (CONVENTIONS.md): this directory is read-only for every test and script. Tests
that need to write files use the OS temp directory instead.
