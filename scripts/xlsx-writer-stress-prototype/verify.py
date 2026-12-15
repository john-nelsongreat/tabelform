#!/usr/bin/env python3
"""Streaming ZIP/XML verifier for large new-workbook writer stress outputs."""
from __future__ import annotations

import json
import sys
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

NS = {"main": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def cell_value(cell: ET.Element):
    value = cell.find("main:v", NS)
    if value is not None:
        return value.text
    text = cell.find(".//main:t", NS)
    return text.text if text is not None else None


def verify(path: Path, candidate: str, expected_rows: int) -> dict:
    result = {"candidate": candidate, "path": str(path), "expectedRows": expected_rows}
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        result["zipCrcTest"] = archive.testzip() is None
        result["duplicateParts"] = len(names) != len(set(names))
        workbook = ET.fromstring(archive.read("xl/workbook.xml"))
        result["sheetNames"] = [node.attrib["name"] for node in workbook.findall("main:sheets/main:sheet", NS)]
        first = None
        last = None
        count = 0
        with archive.open("xl/worksheets/sheet1.xml") as xml:
            for event, element in ET.iterparse(xml, events=("end",)):
                if element.tag.endswith("}row"):
                    count += 1
                    if count == 2:
                        first = [cell_value(c) for c in element.findall("main:c", NS)]
                    last = [cell_value(c) for c in element.findall("main:c", NS)]
                    element.clear()
        result["dataRowsIncludingHeader"] = count
        result["firstDataRow"] = first
        result["lastDataRow"] = last
        result["pass"] = (
            result["zipCrcTest"]
            and not result["duplicateParts"]
            and result["sheetNames"] == ["Data", "Audit"]
            and count == expected_rows + 1
            and first is not None
            and first[0] == "1"
            and first[1] == "ACCT-0000001"
            and first[2] == "Unique customer label 1"
            and last is not None
            and last[0] == str(expected_rows)
            and last[1] == "ACCT-" + str(expected_rows).zfill(7)
            and last[2] == "Unique customer label " + str(expected_rows)
        )
    return result


if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit("usage: verify.py WORKBOOK.xlsx CANDIDATE EXPECTED_ROWS")
    report = verify(Path(sys.argv[1]), sys.argv[2], int(sys.argv[3]))
    print(json.dumps(report, indent=2))
    raise SystemExit(0 if report["pass"] else 1)
