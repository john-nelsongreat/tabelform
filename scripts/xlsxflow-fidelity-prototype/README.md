# XlsxFlow streamed cell fidelity prototype

This follow-on probe mirrors the Hucre typed-cell test so the two candidate
writers can be compared on equivalent data semantics, not only throughput and
feature-specific workbook metadata.

It covers XML-special text, whitespace, Unicode, booleans, numbers, dates,
styled cells and number formats, formula cells, rich-text runs, invalid and
duplicate worksheet names, and row-source error propagation. It independently
checks ZIP CRC, XML well-formedness, package parts, and OpenPyXL cell values.

XlsxFlow's current writer options do not expose a 1904 date-system switch; this
probe verifies standard 1900-system dates. ZIP64 is separately known to be
unsupported by the candidate and is asserted absent in this output.

The package remains isolated from the Tabelform application. This tests new
workbook creation only and does not approve production integration.
