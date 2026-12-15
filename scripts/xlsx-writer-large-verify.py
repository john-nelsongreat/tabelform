#!/usr/bin/env python3
"""Verify the edited cell and sheet state without loading the large sheet into memory."""
from __future__ import annotations
import json, sys, zipfile
from pathlib import Path
from openpyxl import load_workbook

def main():
    path = Path(sys.argv[1])
    with zipfile.ZipFile(path) as archive:
        crc = archive.testzip()
        names = archive.namelist()
    wb = load_workbook(path, read_only=True, data_only=False)
    result = {
        "path": str(path),
        "zipCrcTest": crc,
        "duplicateEntryNames": len(names) != len(set(names)),
        "sheetNames": wb.sheetnames,
        "editedCell": wb["Data"]["B2"].value,
        "auditState": wb["Audit"].sheet_state,
        "largeRowCount": wb["Data"].max_row
    }
    result["pass"] = (
        result["zipCrcTest"] is None
        and result["duplicateEntryNames"] is False
        and result["editedCell"] == "TABELFORM_B66_EDITED_CELL_20261215"
        and result["auditState"] == "veryHidden"
    )
    print(json.dumps(result, indent=2))
    raise SystemExit(0 if result["pass"] else 1)

if __name__ == "__main__":
    main()
