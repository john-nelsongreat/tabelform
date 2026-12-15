#!/usr/bin/env python3
"""Verify a streamed 100k-row XlsxFlow workbook without materializing the sheet."""
from __future__ import annotations
import json, sys, zipfile
from pathlib import Path
from openpyxl import load_workbook

path = Path(sys.argv[1])
with zipfile.ZipFile(path) as z:
    names = z.namelist()
    crc = z.testzip()
    sheet_xml = z.read("xl/worksheets/sheet1.xml").decode("utf-8")
    table_xml = z.read("xl/tables/table1.xml").decode("utf-8") if "xl/tables/table1.xml" in names else ""
wb = load_workbook(path, read_only=True, data_only=True)
ws = wb["Data"]
result = {
    "path": str(path), "zipCrcTest": crc,
    "duplicateEntryNames": len(names) != len(set(names)),
    "rowCount": ws.max_row,
    "firstAccount": ws["B2"].value,
    "lastAccount": ws["B100001"].value,
    "auditState": wb["Audit"].sheet_state,
    "tablePartPresent": bool(table_xml),
    "dataValidationXmlPresent": "<dataValidations" in sheet_xml
}
result["pass"] = (
    crc is None and not result["duplicateEntryNames"]
    and result["rowCount"] == 100001
    and result["firstAccount"] == "ACCT-000001"
    and result["lastAccount"] == "ACCT-100000"
    and result["auditState"] == "veryHidden"
    and result["tablePartPresent"] and result["dataValidationXmlPresent"]
)
print(json.dumps(result, indent=2))
raise SystemExit(0 if result["pass"] else 1)
