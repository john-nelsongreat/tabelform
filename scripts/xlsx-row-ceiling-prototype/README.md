# Excel worksheet row-ceiling prototype

This test writes 1,048,577 rows, one beyond Excel's 1,048,576-row worksheet
limit. Hucre's streaming writer is expected to roll the final row onto a
second sheet automatically. XlsxFlow is expected to refuse the 1,048,577th
row with an explicit error instead of emitting a workbook with an invalid
worksheet dimension.

The Hucre output is checked with ZIP CRC and streaming XML parsing to verify
exactly 1,048,576 rows in the first sheet and one row in the second. The
XlsxFlow failure is checked for the exact Excel row-boundary refusal.

Both candidates remain research-only and isolated from the Tabelform app.
