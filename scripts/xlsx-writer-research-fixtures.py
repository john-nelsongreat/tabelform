#!/usr/bin/env python3
"""Build and verify B6.6 opaque-part / XML-extension XLSX research fixtures."""
from __future__ import annotations
import hashlib, json, posixpath, sys, zipfile
from pathlib import Path
import xml.etree.ElementTree as ET

MARKER = "TABELFORM_B66_OPAQUE_SENTINEL_20261215"
EDITED = "TABELFORM_B66_EDITED_CELL_20261215"

def inject(source: Path, target: Path) -> None:
    with zipfile.ZipFile(source, "r") as zin:
        entries = [(info, zin.read(info.filename)) for info in zin.infolist()]
    out, seen = [], set()
    for info, data in entries:
        name = info.filename
        if name == "[Content_Types].xml":
            text = data.decode("utf-8")
            if "tabelform-writer-research.xml" not in text:
                text = text.replace("</Types>", '<Override PartName="/customXml/tabelform-writer-research.xml" ContentType="application/vnd.tabelform.research+xml"/></Types>')
            if "/xl/sharedStrings.xml" not in text:
                text = text.replace("</Types>", '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>')
            data = text.encode()
        elif name == "xl/_rels/workbook.xml.rels":
            text = data.decode("utf-8")
            if "urn:tabelform:writer-research:opaque-part" not in text:
                text = text.replace("</Relationships>", '<Relationship Id="rId98765" Type="urn:tabelform:writer-research:opaque-part" Target="../customXml/tabelform-writer-research.xml"/></Relationships>')
            if "relationships/sharedStrings" not in text:
                text = text.replace("</Relationships>", '<Relationship Id="rId98764" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>')
            data = text.encode()
        elif name == "xl/workbook.xml":
            text = data.decode("utf-8")
            if "TABELFORM_B66_WORKBOOK_EXTENSION" not in text:
                text = text.replace("</workbook>", '<extLst><ext uri="{01234567-89AB-CDEF-0123-456789ABCDEF}"><tf:opaqueWorkbook xmlns:tf="urn:tabelform:writer-research" marker="TABELFORM_B66_WORKBOOK_EXTENSION"/></ext></extLst></workbook>')
            data = text.encode()
        elif name == "xl/worksheets/sheet1.xml":
            text = data.decode("utf-8")
            if "TABELFORM_B66_WORKSHEET_EXTENSION" not in text:
                text = text.replace("</worksheet>", '<extLst><ext uri="{FEDCBA98-7654-3210-FEDC-BA9876543210}"><tf:opaqueWorksheet xmlns:tf="urn:tabelform:writer-research" marker="TABELFORM_B66_WORKSHEET_EXTENSION"/></ext></extLst></worksheet>')
            if "WRAPPED_ONLY_SHARED_STRING" not in text:
                wrapper = '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><mc:Choice Requires="x14"><c r="E1" t="s"><v>0</v></c></mc:Choice><mc:Fallback><c r="E1" t="s"><v>0</v></c></mc:Fallback></mc:AlternateContent>'
                text = text.replace("</row>", wrapper + "</row>", 1)
            data = text.encode()
        out.append((info, data))
        seen.add(name)
    opaque = (f'<?xml version="1.0" encoding="UTF-8"?><tf:opaquePackage xmlns:tf="urn:tabelform:writer-research" marker="{MARKER}"><tf:payload>KEEP-EXACT</tf:payload></tf:opaquePackage>').encode()
    if "customXml/tabelform-writer-research.xml" not in seen:
        out.append((zipfile.ZipInfo("customXml/tabelform-writer-research.xml"), opaque))
    if "xl/sharedStrings.xml" not in seen:
        shared = b'<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="1" uniqueCount="1"><si><t>WRAPPED_ONLY_SHARED_STRING</t></si></sst>'
        out.append((zipfile.ZipInfo("xl/sharedStrings.xml"), shared))
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zout:
        for info, data in out:
            zout.writestr(info, data)
    print(json.dumps({"source": str(source), "output": str(target), "opaquePartSha256": hashlib.sha256(opaque).hexdigest(), "marker": MARKER}))

def verify(source: Path, output: Path) -> dict:
    report = {"source": str(source), "output": str(output), "candidate": output.stem}
    try:
        with zipfile.ZipFile(source) as zin, zipfile.ZipFile(output) as zout:
            src_names, out_names = zin.namelist(), zout.namelist()
            src, dst = set(src_names), set(out_names)
            src_hash = {n: hashlib.sha256(zin.read(n)).hexdigest() for n in src}
            dst_hash = {n: hashlib.sha256(zout.read(n)).hexdigest() for n in dst}
            source_sheet = zin.read("xl/worksheets/sheet1.xml")
            output_sheet = zout.read("xl/worksheets/sheet1.xml")
            source_has_alternate = b"mc:AlternateContent" in source_sheet
            output_has_alternate = b"mc:AlternateContent" in output_sheet
            report.update({
                "zipCrcTest": zout.testzip() is None,
                "duplicateEntryNames": len(out_names) != len(dst),
                "missingParts": sorted(src - dst),
                "addedParts": sorted(dst - src),
                "modifiedParts": sorted(n for n in src & dst if src_hash[n] != dst_hash[n]),
                "opaquePartPreservedByteForByte": dst_hash.get("customXml/tabelform-writer-research.xml") == src_hash.get("customXml/tabelform-writer-research.xml"),
                "opaquePartPresent": "customXml/tabelform-writer-research.xml" in dst and MARKER.encode() in zout.read("customXml/tabelform-writer-research.xml"),
                "workbookExtensionPreserved": b"TABELFORM_B66_WORKBOOK_EXTENSION" in zout.read("xl/workbook.xml"),
                "worksheetExtensionPreserved": b"TABELFORM_B66_WORKSHEET_EXTENSION" in zout.read("xl/worksheets/sheet1.xml"),
                "workbookOpaqueRelationshipPreserved": b"urn:tabelform:writer-research:opaque-part" in zout.read("xl/_rels/workbook.xml.rels"),
                "opaqueContentTypePreserved": b"tabelform-writer-research.xml" in zout.read("[Content_Types].xml"),
                "alternateContentCellPreserved": source_has_alternate == output_has_alternate,
                "wrappedSharedStringPreserved": b"WRAPPED_ONLY_SHARED_STRING" in zout.read("xl/sharedStrings.xml"),
            })
            bad_xml = []
            for name in out_names:
                if name.endswith((".xml", ".rels")):
                    try: ET.fromstring(zout.read(name))
                    except Exception as exc: bad_xml.append({"part": name, "error": str(exc)})
            report["malformedXmlParts"] = bad_xml
            try:
                sst_root = ET.fromstring(zout.read("xl/sharedStrings.xml"))
                ns_main = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
                strings = ["".join(node.itertext()) for node in sst_root.findall(ns_main + "si")]
                sheet_root = ET.fromstring(zout.read("xl/worksheets/sheet1.xml"))
                mc_ac = sheet_root.find(".//{http://schemas.openxmlformats.org/markup-compatibility/2006}AlternateContent")
                if not source_has_alternate:
                    report["wrappedSharedStringIndexValid"] = True
                else:
                    choice_cell = mc_ac.find(".//" + ns_main + "c") if mc_ac is not None else None
                    value_node = choice_cell.find(ns_main + "v") if choice_cell is not None else None
                    string_index = int(value_node.text) if value_node is not None and value_node.text else -1
                    report["wrappedSharedStringIndexValid"] = 0 <= string_index < len(strings) and "WRAPPED_ONLY_SHARED_STRING" in strings[string_index]
            except Exception as exc:
                report["wrappedSharedStringIndexValid"] = False
                report["wrappedSharedStringIndexError"] = str(exc)
            bad_rels = []
            for name in out_names:
                if not name.endswith(".rels"): continue
                source_part = "" if name == "_rels/.rels" else name.rsplit("/_rels/", 1)[0] + "/" + name.rsplit("/", 1)[-1][:-5]
                root = ET.fromstring(zout.read(name))
                for rel in root:
                    if rel.attrib.get("TargetMode") == "External": continue
                    target = rel.attrib.get("Target", "")
                    resolved = target.lstrip("/") if target.startswith("/") else posixpath.normpath(posixpath.join(posixpath.dirname(source_part), target))
                    if resolved not in dst: bad_rels.append({"rels": name, "target": target, "resolved": resolved})
            report["brokenInternalRelationships"] = bad_rels
        try:
            import openpyxl
            wb = openpyxl.load_workbook(output, data_only=False, keep_vba=output.suffix.lower() == ".xlsm")
            ws = wb["Data"]
            report["editedCellValue"] = ws["B2"].value
            report["editedCellMatches"] = ws["B2"].value == EDITED
            report["sheetNames"] = wb.sheetnames
            report["sheetStates"] = {s.title: s.sheet_state for s in wb.worksheets}
            report["formulaC2"] = wb["Data"]["C2"].value
        except Exception as exc:
            report["independentReopenError"] = str(exc)
    except Exception as exc:
        report["verificationError"] = str(exc)
    checks = ["zipCrcTest", "noMissingParts", "opaquePartPreservedByteForByte", "alternateContentCellPreserved", "wrappedSharedStringPreserved", "wrappedSharedStringIndexValid", "opaquePartPresent", "workbookExtensionPreserved", "worksheetExtensionPreserved", "workbookOpaqueRelationshipPreserved", "opaqueContentTypePreserved", "editedCellMatches"]
    report["noMissingParts"] = not report.get("missingParts")
    report["requiredChecks"] = {k: report.get(k) is True for k in checks}
    report["researchPass"] = all(report["requiredChecks"].values()) and not report.get("malformedXmlParts") and not report.get("brokenInternalRelationships") and not report.get("duplicateEntryNames")
    return report

if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "inject":
        inject(Path(sys.argv[2]), Path(sys.argv[3]))
    elif len(sys.argv) == 4 and sys.argv[1] == "verify":
        result = verify(Path(sys.argv[2]), Path(sys.argv[3]))
        print(json.dumps(result, indent=2))
        raise SystemExit(0 if result.get("researchPass") else 1)
    else:
        raise SystemExit("usage: xlsx-writer-research-fixtures.py inject SOURCE TARGET | verify SOURCE OUTPUT")
