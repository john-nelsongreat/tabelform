#!/usr/bin/env python3
"""Verify all 100k rows in a large-workbook edit without materializing the sheet."""
from __future__ import annotations
import json, sys, zipfile
from pathlib import Path
from openpyxl import load_workbook

path = Path(sys.argv[1])
with zipfile.ZipFile(path) as archive:
    crc = archive.testzip()
    names = archive.namelist()
wb = load_workbook(path, read_only=True, data_only=False)
ws = wb["Data"]
row_count = 0
first_id = last_id = first_account = last_account = None
for record_id, account in ws.iter_rows(min_col=1, max_col=2, values_only=True):
    row_count += 1
    if row_count == 2:
        first_id, first_account = record_id, account
    last_id, last_account = record_id, account
result = {
    "path": str(path),
    "zipCrcTest": crc,
    "duplicateEntryNames": len(names) != len(set(names)),
    "sheetNames": wb.sheetnames,
    "rowCount": row_count,
    "firstId": first_id,
    "firstAccount": first_account,
    "lastId": last_id,
    "lastAccount": last_account,
    "auditState": wb["Audit"].sheet_state
}
result["pass"] = (
    result["zipCrcTest"] is None
    and result["duplicateEntryNames"] is False
    and result["rowCount"] == 100001
    and result["firstId"] == 1
    and result["firstAccount"] == "TABELFORM_B66_EDITED_CELL_20261215"
    and result["lastId"] == 100000
    and result["lastAccount"] == "ACCT-100000"
    and result["auditState"] == "veryHidden"
)
print(json.dumps(result, indent=2))
raise SystemExit(0 if result["pass"] else 1)
