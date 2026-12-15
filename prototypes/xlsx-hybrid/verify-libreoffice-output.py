#!/usr/bin/env python3
"""Verify the browser-produced XLSX after LibreOffice independently reopens and saves it."""
from __future__ import annotations
import subprocess
import sys
from pathlib import Path
from zipfile import ZipFile
import xml.etree.ElementTree as ET

MAIN = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"

def shared_strings(archive: ZipFile) -> list[str]:
    try:
        root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
    except KeyError:
        return []
    return [
        "".join(node.text or "" for node in item.findall(f".//{MAIN}t"))
        for item in root.findall(f"{MAIN}si")
    ]

def cell_value(root: ET.Element, address: str, strings: list[str]) -> str:
    cell = root.find(f".//{MAIN}c[@r='{address}']")
    if cell is None:
        raise AssertionError(f"missing cell {address}")
    if cell.get("t") == "inlineStr":
        return "".join(node.text or "" for node in cell.findall(f".//{MAIN}t"))
    value = cell.find(f"{MAIN}v")
    if value is None or value.text is None:
        return ""
    if cell.get("t") == "s":
        index = int(value.text)
        if not 0 <= index < len(strings):
            raise AssertionError(f"shared-string index out of range for {address}")
        return strings[index]
    return value.text

def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("usage: verify-libreoffice-output.py LIBREOFFICE-OUTPUT.xlsx")
    path = Path(sys.argv[1])
    assert path.is_file() and path.stat().st_size > 0, "LibreOffice did not produce a non-empty XLSX"
    version = subprocess.check_output(["soffice", "--version"], text=True).strip()
    with ZipFile(path) as archive:
        assert archive.testzip() is None, "LibreOffice output failed ZIP CRC verification"
        names = archive.namelist()
        assert len(names) == len(set(names)), "LibreOffice output contains duplicate ZIP part names"
        workbook = ET.fromstring(archive.read("xl/workbook.xml"))
        sheet_names = [
            item.get("name") for item in workbook.findall(f".//{MAIN}sheet")
        ]
        assert "Data" in sheet_names, f"Data worksheet missing after LibreOffice reopen: {sheet_names}"
        worksheet = ET.fromstring(archive.read("xl/worksheets/sheet1.xml"))
        strings = shared_strings(archive)
        edited = cell_value(worksheet, "A1", strings)
        formula_cell = worksheet.find(f".//{MAIN}c[@r='C1']")
        assert formula_cell is not None, "formula cell C1 missing after LibreOffice round-trip"
        formula = formula_cell.find(f"{MAIN}f")
        cached = formula_cell.find(f"{MAIN}v")
        assert formula is not None and formula.text == "1+1", "formula text changed after LibreOffice round-trip"
        assert cached is not None and cached.text == "2", "formula cached value changed after LibreOffice round-trip"
        assert edited == "browser worker verified", f"edited cell value changed: {edited!r}"
    print({
        "status": "pass",
        "libreOfficeVersion": version,
        "outputBytes": path.stat().st_size,
        "zipParts": len(names),
        "sheetNames": sheet_names,
        "editedCellA1": edited,
        "formulaC1": formula.text,
        "formulaCachedValue": cached.text,
        "zipCrcs": "valid",
    })

if __name__ == "__main__":
    main()
