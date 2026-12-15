#!/usr/bin/env python3
"""Independent ZIP/XML/OpenPyXL oracle for XlsxFlow new-workbook output."""
from __future__ import annotations

import json
import sys
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

from openpyxl import load_workbook

MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
NS = {"main": MAIN, "rel": REL}


def verify(path: Path, expected_rows: int = 100_000, profile: str = "browser") -> dict:
    result = {"candidate": "@xlsxflow/core@1.2.1", "path": str(path), "profile": profile}
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        result["zipCrcTest"] = archive.testzip() is None
        result["duplicateEntryNames"] = len(names) != len(set(names))
        raw = path.read_bytes()
        result["zip64Eocd"] = b"PK\x06\x06" in raw
        malformed_xml = []
        for name in names:
            if name.endswith((".xml", ".rels")):
                try:
                    ET.fromstring(archive.read(name))
                except Exception as error:
                    malformed_xml.append({"part": name, "error": str(error)})
        result["malformedXmlParts"] = malformed_xml

        workbook_root = ET.fromstring(archive.read("xl/workbook.xml"))
        audit_sheet = next(
            (sheet for sheet in workbook_root.findall(".//main:sheet", NS) if sheet.attrib.get("name") == "Audit"),
            None
        )
        result["auditState"] = audit_sheet.attrib.get("state", "visible") if audit_sheet is not None else None

        sheet_root = ET.fromstring(archive.read("xl/worksheets/sheet1.xml"))
        pane = sheet_root.find(".//main:pane", NS)
        validations = sheet_root.find(".//main:dataValidations/main:dataValidation", NS)
        result["freezePane"] = pane.attrib if pane is not None else None
        result["dataValidation"] = validations.attrib if validations is not None else None
        if validations is not None:
            formula = validations.find("main:formula1", NS)
            result["dataValidationFormula"] = formula.text if formula is not None else None

        table_names = [name for name in names if name.startswith("xl/tables/") and name.endswith(".xml")]
        result["tableCount"] = len(table_names)
        table = ET.fromstring(archive.read(table_names[0])) if table_names else None
        result["table"] = table.attrib if table is not None else None
        result["tableAutoFilter"] = (
            table.find("main:autoFilter", NS).attrib
            if table is not None and table.find("main:autoFilter", NS) is not None
            else None
        )
        result["sharedStringsPartPresent"] = "xl/sharedStrings.xml" in names
        result["sharedStringCellReferences"] = len(sheet_root.findall(".//main:c[@t='s']", NS))
        result["inlineStrings"] = result["sharedStringCellReferences"] == 0

    workbook = load_workbook(path, read_only=True, data_only=True)
    result["sheetNames"] = workbook.sheetnames
    result["auditSheetState"] = workbook["Audit"].sheet_state
    data = workbook["Data"]
    row_count = 0
    first = None
    last = None
    for row in data.iter_rows(values_only=True):
        row_count += 1
        if row_count == 2:
            first = row
        last = row
    result["dataRowCountIncludingHeader"] = row_count
    result["firstDataRow"] = first
    result["lastDataRow"] = last
    result["auditMessage"] = workbook["Audit"]["A1"].value
    workbook.close()
    content_checks = (
        result["zipCrcTest"]
        and not result["duplicateEntryNames"]
        and not result["malformedXmlParts"]
        and result["sheetNames"] == ["Data", "Audit"]
        and row_count == expected_rows + 1
        and first is not None
        and first[0] == 1
        and first[1] == "ACCT-000001"
        and first[2] == "South"
        and first[3] == 1
        and abs(first[4] - 1.17) < 1e-9
        and last is not None
        and last[0] == expected_rows
        and last[1] == "ACCT-" + str(expected_rows).zfill(6)
        and last[2] == "North"
        and result["auditMessage"] == "Created by XlsxFlow streaming writer"
    )
    advanced_checks = (
        result["freezePane"] is not None
        and result["freezePane"].get("ySplit") == "1"
        and result["freezePane"].get("topLeftCell") == "A2"
        and result["tableCount"] == 1
        and result["table"] is not None
        and result["table"].get("name") == "AccountTable"
        and result["table"].get("ref") == "A1:F" + str(expected_rows + 1)
        and result["tableAutoFilter"] is not None
        and result["tableAutoFilter"].get("ref") == "A1:F" + str(expected_rows + 1)
        and result["dataValidation"] is not None
        and result["dataValidation"].get("sqref") == "D2:D" + str(expected_rows + 1)
        and result["dataValidation"].get("type") == "whole"
        and result["dataValidation"].get("operator") == "greaterThan"
        and result["dataValidationFormula"] == "0"
        and result["auditSheetState"] == "veryHidden"
        and result["inlineStrings"]
    )
    result["roundTripWarnings"] = (
        [
            warning for warning, condition in [
                ("LibreOffice normalized the Audit sheet state from veryHidden.", result["auditSheetState"] != "veryHidden"),
                ("LibreOffice did not preserve the XlsxFlow table definition.", result["tableCount"] != 1),
                ("LibreOffice did not preserve the table auto-filter.", result["tableAutoFilter"] is None),
                ("LibreOffice did not preserve the data validation.", result["dataValidation"] is None),
            ] if condition
        ] if profile == "libreoffice" else []
    )
    result["pass"] = content_checks and (advanced_checks if profile == "browser" else True)
    return result


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3, 4):
        raise SystemExit("usage: verify.py WORKBOOK.xlsx [EXPECTED_DATA_ROWS] [browser|libreoffice]")
    expected_rows = int(sys.argv[2]) if len(sys.argv) >= 3 else 100_000
    profile = sys.argv[3] if len(sys.argv) == 4 else "browser"
    if len(sys.argv) == 3 and sys.argv[2] in ("browser", "libreoffice"):
        profile = sys.argv[2]
        expected_rows = 100_000
    if profile not in ("browser", "libreoffice"):
        raise SystemExit("profile must be browser or libreoffice")
    report = verify(Path(sys.argv[1]), expected_rows, profile)
    print(json.dumps(report, indent=2))
    raise SystemExit(0 if report["pass"] else 1)
