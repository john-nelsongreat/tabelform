#!/usr/bin/env python3
"""Streaming XML verification for Excel's maximum worksheet row boundary."""
from __future__ import annotations

import json
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

NS = {"main": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def count_rows(archive: zipfile.ZipFile, part: str) -> tuple[int, str | None, str | None]:
    count = 0
    first = last = None
    with archive.open(part) as xml:
        for _, element in ET.iterparse(xml, events=("end",)):
            if element.tag.endswith("}row"):
                count += 1
                cells = element.findall("main:c", NS)
                if cells:
                    value = cells[0].findtext("main:v", namespaces=NS)
                    if value is None:
                        value = cells[0].findtext(".//main:t", namespaces=NS)
                    if count == 1:
                        first = value
                    last = value
                element.clear()
    return count, first, last


def verify(path: Path) -> dict:
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        workbook = ET.fromstring(archive.read("xl/workbook.xml"))
        sheets = [node.attrib["name"] for node in workbook.findall("main:sheets/main:sheet", NS)]
        first = count_rows(archive, "xl/worksheets/sheet1.xml")
        second = count_rows(archive, "xl/worksheets/sheet2.xml")
        crc = archive.testzip() is None
    return {
        "zipCrcTest": crc,
        "sheetNames": sheets,
        "firstSheet": {"rowCount": first[0], "firstValue": first[1], "lastValue": first[2]},
        "secondSheet": {"rowCount": second[0], "firstValue": second[1], "lastValue": second[2]},
        "pass": crc and sheets == ["Data", "Data_2"] and first == (1_048_576, "ID", "1048575") and second == (3, "ID", "1048577")
    }


if __name__ == "__main__":
    import sys
    report = verify(Path(sys.argv[1]))
    print(json.dumps(report, indent=2))
    raise SystemExit(0 if report["pass"] else 1)
