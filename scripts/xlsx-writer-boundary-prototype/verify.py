#!/usr/bin/env python3
"""Independent Excel text-limit and Hucre rollover checks."""
from __future__ import annotations

import json
import sys
import zipfile
from pathlib import Path

from openpyxl import load_workbook


def verify_max_text(path: Path) -> dict:
    with zipfile.ZipFile(path) as archive:
        crc = archive.testzip() is None
    wb = load_workbook(path, read_only=True, data_only=True)
    value = wb["Cell Limit"]["A2"].value
    wb.close()
    return {"zipCrcTest": crc, "cellTextLength": len(value or ""), "pass": crc and len(value or "") == 32767}


def verify_rollover(path: Path) -> dict:
    with zipfile.ZipFile(path) as archive:
        crc = archive.testzip() is None
    wb = load_workbook(path, read_only=True, data_only=True)
    names = wb.sheetnames
    rows = []
    for name in names:
        ws = wb[name]
        rows.append([row for row in ws.iter_rows(values_only=True)])
    wb.close()
    expected = ["Data", "Data_2", "Data_3"]
    valid = (
        names == expected
        and [len(sheet) for sheet in rows] == [3, 3, 2]
        and rows[0][0] == ("ID", "Label")
        and rows[1][0] == ("ID", "Label")
        and rows[2][0] == ("ID", "Label")
        and rows[0][1] == (1, "Row 1")
        and rows[1][1] == (3, "Row 3")
        and rows[2][1] == (5, "Row 5")
    )
    return {"zipCrcTest": crc, "sheetNames": names, "rowsPerSheet": [len(x) for x in rows], "pass": crc and valid}


if __name__ == "__main__":
    root = Path(sys.argv[1])
    report = {
        "hucreMaxText": verify_max_text(root / "hucre-max-cell.xlsx"),
        "xlsxflowMaxText": verify_max_text(root / "xlsxflow-max-cell.xlsx"),
        "hucreRollover": verify_rollover(root / "hucre-row-rollover.xlsx"),
    }
    report["pass"] = all(item["pass"] for item in report.values())
    print(json.dumps(report, indent=2))
    raise SystemExit(0 if report["pass"] else 1)
