#!/usr/bin/env python3
"""Explain public-corpus edit refusals using worksheet structure only.

This diagnostic reads pinned, non-quarantined public XLSX fixtures and the
preserve-or-refuse reports. It records dimensions, explicit row/cell presence,
row ordering/formatting, column styles and merged ranges without recording cell
values or opening quarantined samples.
"""
from __future__ import annotations

import argparse
import json
import posixpath
import re
import sys
import zipfile
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PKG_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships"


def tag(name: str) -> str:
    return f"{{{MAIN_NS}}}{name}"


def range_bounds(reference: str) -> tuple[int, int, int, int] | None:
    try:
        from openpyxl.utils.cell import range_boundaries

        bounds = range_boundaries(reference)
        if any(value is None for value in bounds):
            return None
        return tuple(int(value) for value in bounds)
    except Exception:
        return None


def contains(reference: str | None, cell: str) -> bool | None:
    if not reference:
        return None
    target = range_bounds(cell)
    if target is None:
        return None
    target_min_col, target_min_row, target_max_col, target_max_row = target
    for area in reference.split():
        bounds = range_bounds(area)
        if bounds is None:
            return None
        min_col, min_row, max_col, max_row = bounds
        if (
            min_col <= target_min_col <= max_col
            and min_row <= target_min_row <= max_row
        ):
            return True
    return False


def worksheet_parts(archive: zipfile.ZipFile) -> dict[str, str]:
    workbook_part = "xl/workbook.xml"
    workbook = ET.fromstring(archive.read(workbook_part))
    relationships = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
    targets: dict[str, str] = {}
    for relation in relationships.findall(f"{{{PKG_REL_NS}}}Relationship"):
        rel_id = relation.attrib.get("Id")
        target = relation.attrib.get("Target")
        if not rel_id or not target or relation.attrib.get("TargetMode") == "External":
            continue
        if target.startswith("/"):
            part = target.lstrip("/")
        else:
            part = posixpath.normpath(posixpath.join("xl", target))
        targets[rel_id] = part
    result: dict[str, str] = {}
    for sheet in workbook.findall(f".//{tag('sheet')}"):
        name = sheet.attrib.get("name")
        rel_id = sheet.attrib.get(f"{{{REL_NS}}}id")
        if name and rel_id in targets:
            result[name] = targets[rel_id]
    return result


def inspect_target(archive: zipfile.ZipFile, sheet_name: str, cell_ref: str) -> dict[str, Any]:
    parts = worksheet_parts(archive)
    part = parts.get(sheet_name)
    if part is None:
        return {"sheetPart": None, "diagnosticError": "selected sheet has no internal worksheet relationship"}
    if part not in archive.namelist():
        return {"sheetPart": part, "diagnosticError": "resolved worksheet part is missing"}
    worksheet_xml = archive.read(part)
    root = ET.fromstring(worksheet_xml)
    dimension_node = root.find(tag("dimension"))
    dimension = dimension_node.attrib.get("ref") if dimension_node is not None else None
    dimension_contains = contains(dimension, cell_ref)

    sheet_data = root.find(tag("sheetData"))
    if sheet_data is None:
        return {
            "sheetPart": part,
            "dimension": dimension,
            "dimensionContainsTarget": dimension_contains,
            "diagnosticError": "sheetData is missing",
        }

    _, target_row, target_col, _ = range_bounds(cell_ref) or (None, None, None, None)
    rows = []
    target_row_node = None
    target_cell_node = None
    row_order_valid = True
    previous_row = 0
    for row in sheet_data.findall(tag("row")):
        raw_index = row.attrib.get("r")
        try:
            row_index = int(raw_index) if raw_index is not None else None
        except ValueError:
            row_index = None
        rows.append(row_index)
        if row_index is None or row_index <= previous_row:
            row_order_valid = False
        else:
            previous_row = row_index
        if row_index == target_row:
            target_row_node = row
            for cell in row.findall(tag("c")):
                if cell.attrib.get("r") == cell_ref:
                    target_cell_node = cell
                    break

    column_style = False
    cols = root.find(tag("cols"))
    if cols is not None and target_col is not None:
        for col in cols.findall(tag("col")):
            try:
                first = int(col.attrib.get("min", "0"))
                last = int(col.attrib.get("max", "0"))
                style = int(col.attrib.get("style", "0"))
            except ValueError:
                continue
            if first <= target_col <= last and style > 0:
                column_style = True
                break

    merged_range = None
    merge_cells = root.find(tag("mergeCells"))
    if merge_cells is not None:
        for merged in merge_cells.findall(tag("mergeCell")):
            reference = merged.attrib.get("ref")
            if reference and contains(reference, cell_ref):
                merged_range = reference
                break

    return {
        "sheetPart": part,
        "dimension": dimension,
        "dimensionContainsTarget": dimension_contains,
        "targetRow": target_row,
        "targetColumn": target_col,
        "rowPresent": target_row_node is not None,
        "targetCellPresent": target_cell_node is not None,
        "sheetDataSelfClosing": re.search(rb"<sheetData\b[^>]*/>", worksheet_xml) is not None,
        "sheetDataAttributes": dict(sheet_data.attrib),
        "sheetDataHasAttributes": bool(sheet_data.attrib),
        "rowAttributes": dict(target_row_node.attrib) if target_row_node is not None else None,
        "targetRowSelfClosing": re.search(
            rb"<row\b(?=[^>]*\br=(?:" + b'"' + str(target_row).encode("ascii") + b'"|' + b"'" + str(target_row).encode("ascii") + b"'))[^>]*/>",
            worksheet_xml,
        ) is not None,
        "rowOrderUniqueAscending": row_order_valid,
        "rowCount": len(rows),
        "targetColumnHasExplicitStyle": column_style,
        "mergedRangeContainingTarget": merged_range,
        "targetCellType": target_cell_node.attrib.get("t") if target_cell_node is not None else None,
        "targetCellHasFormula": target_cell_node is not None and target_cell_node.find(tag("f")) is not None,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--corpus-dir", required=True)
    parser.add_argument("--probe-dir", required=True)
    parser.add_argument("--report", required=True)
    args = parser.parse_args()

    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    files = {item["id"]: item for item in manifest.get("files", [])}
    output: dict[str, Any] = {
        "status": "pass",
        "manifestEntries": len(files),
        "targets": {},
        "errors": [],
    }

    for target in ("a1", "a2", "b2", "c3", "b1"):
        report_path = (
            Path(args.probe_dir).parent / "corpus-report.json"
            if target == "a1"
            else Path(args.probe_dir) / target / "report.json"
        )
        report = json.loads(report_path.read_text(encoding="utf-8"))
        target_results = []
        for item in report.get("results", []):
            if item.get("classification") == "quarantined":
                continue
            edit = item.get("edit") or {}
            result = edit.get("result") or {}
            if edit.get("exit") in (None, 0) or result.get("code") != "unsupported-worksheet":
                continue
            file_entry = files.get(item["id"])
            if file_entry is None:
                output["errors"].append(f"{item['id']}: missing manifest entry")
                continue
            workbook_path = Path(args.corpus_dir) / file_entry["path"]
            if not workbook_path.is_file():
                output["errors"].append(f"{item['id']}: downloaded workbook is missing")
                continue
            try:
                with zipfile.ZipFile(workbook_path) as archive:
                    details = inspect_target(archive, edit["sheet"], edit["cell"])
                target_results.append({
                    "id": item["id"],
                    "sheet": edit["sheet"],
                    "cell": edit["cell"],
                    "refusal": result.get("message"),
                    **details,
                })
            except Exception as error:
                output["errors"].append(f"{item['id']}: {type(error).__name__}: {error}")

        output["targets"][target] = {
            "refusedUnsupportedWorksheetCount": len(target_results),
            "results": target_results,
        }

    if output["errors"]:
        output["status"] = "failed"
    report_path = Path(args.report)
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "status": output["status"],
        "targetCounts": {
            key: value["refusedUnsupportedWorksheetCount"]
            for key, value in output["targets"].items()
        },
        "diagnosticErrors": len(output["errors"]),
        "report": str(report_path),
    }, indent=2))
    return 0 if output["status"] == "pass" else 1


if __name__ == "__main__":
    raise SystemExit(main())
