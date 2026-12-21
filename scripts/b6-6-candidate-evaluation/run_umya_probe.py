#!/usr/bin/env python3
"""Research-only umya-spreadsheet probe. No candidate output is ever published."""
from __future__ import annotations

import argparse
import hashlib
import json
import posixpath
import subprocess
import tempfile
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "testdata" / "b6-6-corpus" / "manifest.json"
CORPUS = ROOT / ".cache" / "b6-6-corpus"
TARGETS = {
    "apache-poi-booleans-xlsx",
    "apache-poi-withtable-xlsx",
    "apache-poi-customxmlmappings-inverse-order-xlsx",
    "apache-poi-testsharedformulassetblank-xlsx",
    "apache-poi-twosheetsonehidden-xlsx",
    "closedxml-tablewithcustomtheme-xlsx",
    "closedxml-validationwithsheetreference-xlsx",
    "openxml-sdk-extlst-xlsx",
    "exceljs-formulas-xlsx",
    "exceljs-shared-string-with-escape-xlsx",
}
PROBE_VALUE = "B66-UMYA-PROBE"


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def style_signature(cell):
    return (
        cell.number_format,
        cell.font.name, cell.font.sz, cell.font.bold, cell.font.italic,
        cell.font.underline, cell.font.color.type if cell.font.color else None,
        cell.font.color.rgb if cell.font.color and cell.font.color.type == "rgb" else None,
        cell.fill.fill_type, cell.fill.fgColor.type, cell.fill.fgColor.rgb,
        cell.border.left.style, cell.border.right.style,
        cell.border.top.style, cell.border.bottom.style,
        cell.alignment.horizontal, cell.alignment.vertical,
        cell.alignment.wrap_text, cell.protection.locked, cell.protection.hidden,
    )



def worksheet_part_for(workbook_path: Path, sheet_name: str) -> str:
    """Resolve a worksheet's real OPC part through workbook.xml relationships."""
    with zipfile.ZipFile(workbook_path) as archive:
        workbook_xml = ET.fromstring(archive.read("xl/workbook.xml"))
        rels_xml = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
    rel_ns = "http://schemas.openxmlformats.org/package/2006/relationships"
    sheet_ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    office_rel_ns = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    relationships = {item.attrib["Id"]: item.attrib["Target"] for item in rels_xml.findall(f"{{{rel_ns}}}Relationship")}
    for sheet in workbook_xml.findall(f"{{{sheet_ns}}}sheets/{{{sheet_ns}}}sheet"):
        if sheet.attrib.get("name") != sheet_name:
            continue
        rel_id = sheet.attrib.get(f"{{{office_rel_ns}}}id")
        target = relationships.get(rel_id)
        if not target:
            raise ValueError(f"worksheet relationship missing for {sheet_name}")
        if target.startswith("/"):
            return target.lstrip("/")
        return posixpath.normpath(posixpath.join("xl", target))
    raise ValueError(f"worksheet not found in workbook.xml: {sheet_name}")


def compare_semantics(source_path: Path, output_path: Path, sheet_name: str, target: str):
    source = load_workbook(source_path, data_only=False, read_only=False, keep_links=True)
    output = load_workbook(output_path, data_only=False, read_only=False, keep_links=True)
    errors = []
    if source.sheetnames != output.sheetnames:
        errors.append("worksheet names/order changed")
    for name in source.sheetnames:
        if name not in output.sheetnames:
            continue
        left, right = source[name], output[name]
        if left.sheet_state != right.sheet_state:
            errors.append(f"{name}: visibility changed")
        if list(map(str, left.merged_cells.ranges)) != list(map(str, right.merged_cells.ranges)):
            errors.append(f"{name}: merged ranges changed")
        if set(left.tables) != set(right.tables):
            errors.append(f"{name}: table names changed")
        for table_name in left.tables:
            if table_name in right.tables and left.tables[table_name].ref != right.tables[table_name].ref:
                errors.append(f"{name}: table {table_name} range changed")
        if left.auto_filter.ref != right.auto_filter.ref:
            errors.append(f"{name}: auto-filter changed")
        if left.freeze_panes != right.freeze_panes:
            errors.append(f"{name}: freeze panes changed")
        coords = set(left._cells) | set(right._cells)
        for coord in coords:
            a, b = left._cells.get(coord), right._cells.get(coord)
            if a is None or b is None:
                errors.append(f"{name}: cell coordinate inventory changed at {coord}")
                continue
            address = a.coordinate
            if not (name == sheet_name and address == target) and a.value != b.value:
                errors.append(f"{name}!{address}: value/formula changed")
            if style_signature(a) != style_signature(b):
                errors.append(f"{name}!{address}: style changed")
            ah = a.hyperlink.target if a.hyperlink else None
            bh = b.hyperlink.target if b.hyperlink else None
            if ah != bh:
                errors.append(f"{name}!{address}: hyperlink changed")
            ac = a.comment.text if a.comment else None
            bc = b.comment.text if b.comment else None
            if ac != bc:
                errors.append(f"{name}!{address}: comment changed")
    target_cell = output[sheet_name][target]
    if target_cell.value != PROBE_VALUE:
        errors.append("requested target value missing after reopen")
    source.close()
    output.close()
    return errors


def compare_package_parts(source_path: Path, output_path: Path, edited_part: str):
    with zipfile.ZipFile(source_path) as source, zipfile.ZipFile(output_path) as output:
        left = {name: digest(source.read(name)) for name in source.namelist()}
        right = {name: digest(output.read(name)) for name in output.namelist()}
    names_left, names_right = set(left), set(right)
    common_untouched = (names_left & names_right) - {edited_part}
    unchanged = sorted(name for name in common_untouched if left[name] == right[name])
    changed = sorted(name for name in common_untouched if left[name] != right[name])
    missing = sorted(names_left - names_right)
    added = sorted(names_right - names_left)
    return {
        "sourcePartCount": len(names_left),
        "outputPartCount": len(names_right),
        "missingParts": missing,
        "addedParts": added,
        "unchangedUntouchedParts": len(unchanged),
        "changedUntouchedParts": changed,
        "comparedUntouchedParts": len(common_untouched),
        "editedWorksheetPart": edited_part,
        "packagePreservationPass": not missing and not added and not changed,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--candidate", required=True)
    parser.add_argument("--report", required=True)
    args = parser.parse_args()
    candidate = Path(args.candidate)
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    results = []
    with tempfile.TemporaryDirectory(prefix="b66-umya-") as temporary:
        temp = Path(temporary)
        for entry in manifest["files"]:
            if entry["id"] not in TARGETS:
                continue
            record = {"id": entry["id"], "classification": entry["classification"]}
            source_path = CORPUS / entry["path"]
            if entry["classification"] == "quarantine":
                record["outcome"] = "quarantined-not-opened"
                results.append(record)
                continue
            try:
                source_wb = load_workbook(source_path, data_only=False, read_only=False, keep_links=True)
                visible = [ws for ws in source_wb.worksheets if ws.sheet_state == "visible"]
                if not visible:
                    record["outcome"] = "no-visible-worksheet"
                    source_wb.close()
                    results.append(record)
                    continue
                sheet = visible[0]
                sheet_name = sheet.title
                edited_part = worksheet_part_for(source_path, sheet_name)
                source_wb.close()
            except Exception as error:
                record.update(outcome="independent-source-open-failed", error=repr(error))
                results.append(record)
                continue

            output_path = temp / f"{entry['id']}.xlsx"
            try:
                completed = subprocess.run(
                    [str(candidate), "edit", str(source_path), str(output_path), sheet_name, "A2", PROBE_VALUE],
                    capture_output=True, text=True, timeout=180, check=False,
                )
                record["candidateExit"] = completed.returncode
                if completed.returncode != 0 or not output_path.is_file():
                    record.update(outcome="candidate-refused-or-failed", error=(completed.stderr or completed.stdout)[-1200:])
                    results.append(record)
                    continue
                try:
                    record["semanticErrors"] = compare_semantics(source_path, output_path, sheet_name, "A2")
                    record["packageParts"] = compare_package_parts(source_path, output_path, edited_part)
                    if record["semanticErrors"]:
                        record["outcome"] = "semantic-difference"
                    elif record["packageParts"]["packagePreservationPass"]:
                        record["outcome"] = "independent-reopen-semantic-and-package-pass"
                    else:
                        record["outcome"] = "independent-reopen-semantic-pass-package-drift"
                except Exception as error:
                    record.update(outcome="independent-reopen-failed", error=repr(error))
            except subprocess.TimeoutExpired:
                record["outcome"] = "candidate-timeout"
            results.append(record)

    summary = {}
    for result in results:
        summary[result["outcome"]] = summary.get(result["outcome"], 0) + 1
    report = {
        "status": "complete",
        "candidate": "umya-spreadsheet 3.1.1",
        "target": "A2 on first visible worksheet",
        "selectedFixtures": sorted(TARGETS),
        "summary": summary,
        "results": results,
        "warning": "Exploratory scratch evidence only. Semantic reopen success is not package-preservation acceptance; package drift is reported separately. This is not production acceptance or an exhaustive Excel compatibility claim.",
    }
    Path(args.report).write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({"status": report["status"], "summary": summary, "report": args.report}, indent=2))


if __name__ == "__main__":
    main()
