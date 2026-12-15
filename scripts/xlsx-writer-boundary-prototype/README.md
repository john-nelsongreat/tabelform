# XLSX writer boundary and rollover prototype

This probe checks the Excel 32,767-character cell-text limit and Hucre's
streaming sheet rollover behavior. Both candidates must accept the maximum
valid 32,767-character cell and refuse a 32,768-character cell.

The direct Hucre 1.4.0 stream writer does not enforce Excel's cell-text limit.
The prototype therefore includes a Tabelform-owned adapter guard that validates
cell values, rich-text runs, and column headers while rows are streamed. The
guard must reject overlong content before the stream can be completed and
offered as a workbook. XlsxFlow rejects overlong cell values itself.

Hucre is also tested with a deliberately small per-sheet row cap to verify
header repetition and rollover into uniquely named worksheets. XlsxFlow's
writer has a hard Excel row ceiling and refuses rows beyond 1,048,576 rather
than automatically rolling them into new sheets.

The tests are isolated from the Tabelform application and do not approve
production integration.
