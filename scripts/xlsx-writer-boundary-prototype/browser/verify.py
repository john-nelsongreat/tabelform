#!/usr/bin/env python3
"""Independent validation of the maximum-length workbook downloaded from Chromium."""
from __future__ import annotations

import json
import sys
import zipfile
from pathlib import Path

from openpyxl import load_workbook

path = Path(sys.argv[1])
with zipfile.ZipFile(path) as archive:
    crc = archive.testzip() is None
workbook = load_workbook(path, read_only=True, data_only=True)
value = workbook["Cell Limit"]["A2"].value
workbook.close()
report = {
    "zipCrcTest": crc,
    "cellTextLength": len(value or ""),
    "pass": crc and len(value or "") == 32767
}
print(json.dumps(report, indent=2))
raise SystemExit(0 if report["pass"] else 1)
