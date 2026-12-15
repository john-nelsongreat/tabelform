# XLSX writer boundary and rollover prototype

This probe checks the Excel 32,767-character cell-text limit and Hucre's
streaming sheet rollover behavior. Both candidate writers must accept the
maximum valid 32,767-character cell and explicitly reject a 32,768-character
cell rather than emitting an invalid workbook.

Hucre is also tested with a deliberately small per-sheet row cap to verify
header repetition and rollover into uniquely named worksheets. XlsxFlow's
writer currently refuses rows beyond Excel's 1,048,576-row limit rather than
rolling them into new sheets; its hard-limit behavior is documented separately.

The tests are isolated from the Tabelform application and do not approve
production integration.
