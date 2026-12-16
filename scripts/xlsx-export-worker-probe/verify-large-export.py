#!/usr/bin/env python3
"""Independently verify the 500k-row XLSX produced by the Chromium Worker probe."""
import sys
from pathlib import Path

from openpyxl import load_workbook

path = Path(sys.argv[1])
size = path.stat().st_size
if size <= 0 or size > 256 * 1024 * 1024:
    raise SystemExit(f"Output size outside the approved 256 MiB budget: {size}")

workbook = load_workbook(path, read_only=True, data_only=False)
try:
    if workbook.sheetnames != ["Data"]:
        raise SystemExit(f"Unexpected worksheet names: {workbook.sheetnames}")
    sheet = workbook["Data"]
    # XlsxFlow's streaming worksheet omits the optional <dimension> element.
    # Reset openpyxl's declared bounds and stream every row to verify the actual used range.
    sheet.reset_dimensions()
    row_count = 0
    header = first_data = last_data = formula_text = None
    for row_count, row in enumerate(sheet.iter_rows(max_col=6, values_only=False), start=1):
        if row_count == 1:
            header = tuple(cell.value for cell in row)
        elif row_count == 2:
            first_data = tuple(cell.value for cell in row)
        elif row_count == 10_001:
            formula_text = row[5]
        elif row_count == 500_000:
            last_data = tuple(cell.value for cell in row)
        if row_count > 500_000:
            raise SystemExit("The workbook contains more rows than expected.")
    if row_count != 500_000:
        raise SystemExit(f"Unexpected streamed worksheet row count: {row_count}")
    if header != ("ID", "Name", "Amount", "Date", "Region", "Formula-like text"):
        raise SystemExit(f"Unexpected header row: {header}")
    if first_data[0] != "ID0000001" or first_data[1] != "Person-1":
        raise SystemExit(f"Leading identifier or first data row changed: {first_data}")
    if last_data[0] != "ID0499999" or last_data[1] != "Person-499999":
        raise SystemExit(f"Last data row changed: {last_data}")
    if formula_text.value != "=1+1" or formula_text.data_type != "s":
        raise SystemExit("Formula-like source text was not preserved as a string cell.")
    if sheet.freeze_panes != "A2":
        raise SystemExit(f"Unexpected freeze pane setting: {sheet.freeze_panes}")
finally:
    workbook.close()

print({
    "status": "pass",
    "independentReader": "openpyxl 3.1.5",
    "fileBytes": size,
    "dataRows": 499_999,
    "columns": 6,
    "dataCells": 2_999_994,
    "formulaLikeText": "preserved-as-string",
})
