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
    if sheet.max_row != 500_000 or sheet.max_column != 6:
        raise SystemExit(f"Unexpected worksheet dimensions: {sheet.max_row} × {sheet.max_column}")
    first = next(sheet.iter_rows(min_row=1, max_row=2, values_only=True))
    if first[0] != ("ID", "Name", "Amount", "Date", "Region", "Formula-like text"):
        raise SystemExit(f"Unexpected header row: {first[0]}")
    if first[1][0] != "ID0000001" or first[1][1] != "Person-1":
        raise SystemExit(f"Leading identifier or first data row changed: {first[1]}")
    last = next(sheet.iter_rows(min_row=500_001, max_row=500_001, values_only=True))
    if last[0] != "ID0499999" or last[1] != "Person-499999":
        raise SystemExit(f"Last data row changed: {last}")
    formula_text = next(sheet.iter_rows(min_row=10_001, max_row=10_001, min_col=6, max_col=6, values_only=False))[0]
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
