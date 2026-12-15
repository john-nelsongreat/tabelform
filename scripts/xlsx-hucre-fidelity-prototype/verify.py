#!/usr/bin/env python3
"""Independent OOXML and OpenPyXL checks for Hucre streamed cell fidelity."""
from __future__ import annotations

import json
import sys
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

from openpyxl import load_workbook

NS = {"main": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def verify(path: Path) -> dict:
    report = {"candidate": "hucre@1.4.0", "path": str(path)}
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        report["zipCrcTest"] = archive.testzip() is None
        report["duplicateParts"] = len(names) != len(set(names))
        report["malformedXmlParts"] = []
        roots = {}
        for name in names:
            if name.endswith((".xml", ".rels")):
                try:
                    roots[name] = ET.fromstring(archive.read(name))
                except Exception as error:
                    report["malformedXmlParts"].append({"part": name, "error": str(error)})
        sheet = roots["xl/worksheets/sheet1.xml"]
        cells = {cell.attrib.get("r"): cell for cell in sheet.findall(".//main:c", NS)}
        report["formulaA2"] = cells.get("F2").findtext("main:f", namespaces=NS) if "F2" in cells else None
        report["formulaA3"] = cells.get("F3").findtext("main:f", namespaces=NS) if "F3" in cells else None
        report["richTextRuns"] = len(cells["G2"].findall(".//main:r", NS)) if "G2" in cells else 0
        report["inlineStringCells"] = sum(1 for cell in cells.values() if cell.attrib.get("t") == "inlineStr")
        report["autoFilter"] = sheet.find("main:autoFilter", NS).attrib if sheet.find("main:autoFilter", NS) is not None else None
        workbook_xml = roots["xl/workbook.xml"]
        workbook_properties = workbook_xml.find("main:workbookPr", NS)
        report["date1904"] = workbook_properties is not None and workbook_properties.attrib.get("date1904") in ("1", "true")

    workbook = load_workbook(path, data_only=False, rich_text=True)
    report["sheetNames"] = workbook.sheetnames
    sheet = workbook["Typed Values"]
    report["textEscaping"] = sheet["A2"].value == 'alpha & <beta> "quoted"'
    report["booleanTrue"] = sheet["B2"].value is True
    report["number"] = sheet["C2"].value == 123.45
    report["date1904Value"] = sheet["D2"].value.isoformat() if sheet["D2"].value else None
    report["styledNumber"] = sheet["E2"].value == 7.25
    report["styledNumberBold"] = sheet["E2"].font.bold is True
    report["styledNumberFormat"] = sheet["E2"].number_format == "0.00"
    report["formulaOne"] = sheet["F2"].value == "=1+2"
    report["formulaTwo"] = sheet["F3"].value == "=2*3"
    rich = sheet["G2"].value
    report["richTextValue"] = (
        "".join(getattr(run, "text", str(run)) for run in rich)
        if hasattr(rich, "__iter__") and not isinstance(rich, str)
        else rich
    )
    report["whitespace"] = sheet["H2"].value == " leading and trailing "
    report["unicode"] = sheet["A3"].value == "Unicode: Καλημέρα — 日本語 — العربية — 😀"
    report["secondDate"] = sheet["D3"].value.isoformat() if sheet["D3"].value else None
    date_sheet = workbook["Date System"]
    report["dateSystemSheetValue"] = date_sheet["A2"].value.isoformat() if date_sheet["A2"].value else None
    report["dateSystemMarker"] = date_sheet["B2"].value
    workbook.close()

    report["pass"] = (
        report["zipCrcTest"]
        and not report["duplicateParts"]
        and not report["malformedXmlParts"]
        and report["sheetNames"] == ["Typed Values", "Date System"]
        and report["textEscaping"]
        and report["booleanTrue"]
        and report["number"]
        and report["date1904"]
        and report["date1904Value"] == "2026-06-15T12:30:00"
        and report["styledNumber"]
        and report["styledNumberBold"]
        and report["styledNumberFormat"]
        and report["formulaOne"]
        and report["formulaTwo"]
        and report["richTextValue"] == "Bold and normal"
        and report["richTextRuns"] == 2
        and report["whitespace"]
        and report["unicode"]
        and report["secondDate"] == "1900-03-01T00:00:00"
        and report["dateSystemSheetValue"] == "2026-01-02T00:00:00"
        and report["dateSystemMarker"] == "1904 date-system marker"
        and report["autoFilter"] == {"ref": "A1:H3"}
    )
    return report


if __name__ == "__main__":
    result = verify(Path(sys.argv[1]))
    print(json.dumps(result, indent=2, ensure_ascii=False))
    raise SystemExit(0 if result["pass"] else 1)
