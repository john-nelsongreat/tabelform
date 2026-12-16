#!/usr/bin/env python3
"""Independent oracle for B6.6 new-workbook writer probes."""
from __future__ import annotations
import json, posixpath, sys, zipfile
import xml.etree.ElementTree as ET
from pathlib import Path
import openpyxl

def verify(path: Path, profile: str = "standard") -> dict:
    report = {"candidate": path.stem, "output": str(path), "profile": profile}
    try:
        with zipfile.ZipFile(path) as z:
            names = z.namelist()
            report["zipCrcTest"] = z.testzip() is None
            report["duplicateEntryNames"] = len(names) != len(set(names))
            bad_xml = []
            for name in names:
                if name.endswith((".xml", ".rels")):
                    try: ET.fromstring(z.read(name))
                    except Exception as exc: bad_xml.append({"part": name, "error": str(exc)})
            report["malformedXmlParts"] = bad_xml
            bad_rels = []
            for name in names:
                if not name.endswith(".rels"): continue
                source_part = "" if name == "_rels/.rels" else name.rsplit("/_rels/", 1)[0] + "/" + name.rsplit("/", 1)[-1][:-5]
                root = ET.fromstring(z.read(name))
                for rel in root:
                    if rel.attrib.get("TargetMode") == "External": continue
                    target = rel.attrib.get("Target", "")
                    resolved = target.lstrip("/") if target.startswith("/") else posixpath.normpath(posixpath.join(posixpath.dirname(source_part), target))
                    if resolved not in set(names): bad_rels.append({"rels": name, "target": target, "resolved": resolved})
            report["brokenInternalRelationships"] = bad_rels
        wb = openpyxl.load_workbook(path, data_only=False)
        data = wb["Report"]
        report["sheetNames"] = wb.sheetnames
        report["A2"] = data["A2"].value
        report["A3"] = data["A3"].value
        report["B2"] = data["B2"].value
        report["formulaB4"] = data["B4"].value
        report["headerBold"] = bool(data["A1"].font.bold)
        report["headerFill"] = data["A1"].fill.fgColor.rgb
        report["freezePanes"] = data.freeze_panes
        report["tableNames"] = sorted(data.tables.keys())
        report["dataValidationCount"] = len(data.data_validations.dataValidation)
        cached = openpyxl.load_workbook(path, data_only=True)
        report["cachedB4"] = cached["Report"]["B4"].value
        report["auditState"] = wb["Audit"].sheet_state if "Audit" in wb.sheetnames else None
    except Exception as exc:
        report["verificationError"] = str(exc)
    checks = {
        "zipCrcTest": report.get("zipCrcTest") is True,
        "noDuplicateEntries": report.get("duplicateEntryNames") is False,
        "wellFormedXml": not report.get("malformedXmlParts"),
        "relationshipsValid": not report.get("brokenInternalRelationships"),
        "A2TextPreserved": report.get("A2") == "00123",
        "A3TextPreserved": report.get("A3") == "00007",
        "B2NumericPreserved": report.get("B2") == 12.34,
        "formulaPreserved": report.get("formulaB4") == "=SUM(B2:B3)",
        "headerBold": report.get("headerBold") is True,
        "tablePreserved": "ReportTable" in report.get("tableNames", []),
        "cachedFormulaCorrect": report.get("cachedB4") == 80.23,
    }
    if profile == "standard":
        checks["dataValidationPresent"] = report.get("dataValidationCount", 0) > 0
    elif profile == "wasm-writer":
        checks["freezePanes"] = report.get("freezePanes") == "A2"
        checks["auditHidden"] = report.get("auditState") == "hidden"
    else:
        raise ValueError("unknown verification profile: " + profile)
    report["requiredChecks"] = checks
    report["researchPass"] = all(checks.values())
    return report

if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        raise SystemExit("usage: xlsx-writer-new-verify.py OUTPUT.xlsx [standard|wasm-writer]")
    result = verify(Path(sys.argv[1]), sys.argv[2] if len(sys.argv) == 3 else "standard")
    print(json.dumps(result, indent=2))
    raise SystemExit(0 if result["researchPass"] else 1)
