# New-workbook writer scaling and memory stress prototype

This compares the pinned Hucre@1.4.0 and @xlsxflow/core@1.2.1 streaming
candidates with the same 500,000-row, six-column, high-cardinality dataset.
Both write two sheets and use inline strings to avoid an unbounded shared-string
table. Each writer is measured in a separate Node process with an external
peak-RSS measurement and a proposed 256 MiB process-memory gate.

A streaming ZIP/XML verifier checks CRCs, unique package part names, worksheet
names, exact row count, and representative first and last data rows without
loading the full workbook object model.

The candidates remain isolated from the Tabelform application. The experiment
does not edit existing workbooks, prove Excel desktop compatibility, or approve
either package for production.
