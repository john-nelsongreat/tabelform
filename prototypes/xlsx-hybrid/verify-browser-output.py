#!/usr/bin/env python3
"""Independently verify the XLSX returned by the Chromium Worker."""
from __future__ import annotations
import sys
from pathlib import Path
from zipfile import ZipFile
import xml.etree.ElementTree as ET

MAIN = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"

def cell_text(root: ET.Element, address: str) -> str:
    cell = root.find(f".//{MAIN}c[@r='{address}']")
    if cell is None:
        raise AssertionError(f"missing cell {address}")
    inline = cell.find(f"{MAIN}is/{MAIN}t")
    if inline is not None:
        return inline.text or ""
    value = cell.find(f"{MAIN}v")
    return value.text if value is not None and value.text else ""

def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("usage: verify-output.py SOURCE.xlsx OUTPUT.xlsx")
    source_path, output_path = map(Path, sys.argv[1:])
    with ZipFile(source_path) as source, ZipFile(output_path) as output:
        assert output.testzip() is None, "output ZIP CRC validation failed"
        source_names = source.namelist()
        output_names = output.namelist()
        assert output_names == source_names, "package part inventory changed"
        for name in source_names:
            if name != "xl/worksheets/sheet1.xml":
                assert source.read(name) == output.read(name), f"untouched package part changed: {name}"
        original = ET.fromstring(source.read("xl/worksheets/sheet1.xml"))
        patched = ET.fromstring(output.read("xl/worksheets/sheet1.xml"))
        assert cell_text(original, "A1") == "before"
        assert cell_text(patched, "A1") == "browser worker verified"
        original_formula = original.find(f".//{MAIN}c[@r='C1']/{MAIN}f")
        patched_formula = patched.find(f".//{MAIN}c[@r='C1']/{MAIN}f")
        assert original_formula is not None and patched_formula is not None
        assert original_formula.text == patched_formula.text == "1+1"
        opaque = b"tabelform-browser-worker-opaque-part\x00\x01\xff"
        assert output.read("customXml/tabelform-sentinel.bin") == opaque
    print("independent XLSX verification passed: CRCs, part inventory, untouched parts, edited cell and formula")
if __name__ == "__main__":
    main()
