#!/usr/bin/env python3
"""Build a deterministic source workbook with opaque package and XML-extension sentinels."""
from __future__ import annotations
import hashlib, json, sys, zipfile
from pathlib import Path

def inject(source: Path, target: Path) -> None:
    marker = "TABELFORM_B66_OPAQUE_SENTINEL_20261215"
    with zipfile.ZipFile(source, "r") as zin:
        entries = [(info, zin.read(info.filename)) for info in zin.infolist()]
    out = []
    seen = set()
    for info, data in entries:
        name = info.filename
        if name == "[Content_Types].xml":
            text = data.decode("utf-8")
            if "tabelform-writer-research.xml" not in text:
                text = text.replace("</Types>", '<Override PartName="/customXml/tabelform-writer-research.xml" ContentType="application/vnd.tabelform.research+xml"/></Types>')
            data = text.encode()
        elif name == "xl/_rels/workbook.xml.rels":
            text = data.decode("utf-8")
            if "urn:tabelform:writer-research:opaque-part" not in text:
                text = text.replace("</Relationships>", '<Relationship Id="rId98765" Type="urn:tabelform:writer-research:opaque-part" Target="../customXml/tabelform-writer-research.xml"/></Relationships>')
            data = text.encode()
        elif name == "xl/workbook.xml":
            text = data.decode("utf-8")
            if "TABELFORM_B66_WORKBOOK_EXTENSION" not in text:
                text = text.replace("</workbook>", '<extLst><ext uri="{B66-RESEARCH}"><tf:opaqueWorkbook xmlns:tf="urn:tabelform:writer-research" marker="TABELFORM_B66_WORKBOOK_EXTENSION"/></ext></extLst></workbook>')
            data = text.encode()
        elif name == "xl/worksheets/sheet1.xml":
            text = data.decode("utf-8")
            if "TABELFORM_B66_WORKSHEET_EXTENSION" not in text:
                text = text.replace("</worksheet>", '<extLst><ext uri="{B66-RESEARCH}"><tf:opaqueWorksheet xmlns:tf="urn:tabelform:writer-research" marker="TABELFORM_B66_WORKSHEET_EXTENSION"/></ext></extLst></worksheet>')
            data = text.encode()
        out.append((info, data))
        seen.add(name)
    opaque = f'<?xml version="1.0" encoding="UTF-8"?><tf:opaquePackage xmlns:tf="urn:tabelform:writer-research" marker="{marker}"><tf:payload>KEEP-EXACT</tf:payload></tf:opaquePackage>'.encode()
    if "customXml/tabelform-writer-research.xml" not in seen:
        out.append((zipfile.ZipInfo("customXml/tabelform-writer-research.xml"), opaque))
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zout:
        for info, data in out:
            zout.writestr(info, data)
    print(json.dumps({"source": str(source), "output": str(target), "opaquePartSha256": hashlib.sha256(opaque).hexdigest(), "marker": marker}))

if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("usage: xlsx-writer-research-fixtures.py SOURCE.xlsx TARGET.xlsx")
    inject(Path(sys.argv[1]), Path(sys.argv[2]))
