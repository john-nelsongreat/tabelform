# Hucre streaming fidelity and failure-propagation prototype

This follow-on prototype tests the cell-value semantics and failure behavior
that the 100k-row throughput test does not cover. It uses the same isolated,
pinned hucre@1.4.0 candidate and does not add it to the application dependency
graph.

Coverage includes XML-special characters, whitespace, Unicode, booleans,
numbers, dates under the 1904 date system, styled cells and number formats,
formula cells, rich-text runs, worksheet auto-filters, invalid and duplicate
sheet names, and exceptions raised by lazy sheet and row sources.

The output is independently checked with ZIP CRC validation, XML parsing,
and OpenPyXL. These tests evaluate new-workbook authoring only; they do not
test preservation of existing workbook parts or authorize production use.
