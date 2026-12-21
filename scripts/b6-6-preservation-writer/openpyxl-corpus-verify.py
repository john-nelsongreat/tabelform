#!/usr/bin/env python3
"""Independently reopen public-corpus preservation outputs with OpenPyXL.

This is intentionally read-only: it verifies the source hash, ZIP integrity,
worksheet values/formulas/styles and common workbook structures after the
writer's own reopen and raw-record checks have passed.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import warnings
import zipfile
from pathlib import Path

import openpyxl


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def cell_map(sheet):
    return {
        cell.coordinate: cell
        for row in sheet.iter_rows()
        for cell in row
        if cell.value is not None or cell.has_style
    }


def cell_value_signature(cell):
    """Compare formula objects structurally instead of by Python object identity."""
    value = cell.value
    if type(value).__module__ == "openpyxl.worksheet.formula":
        return (
            cell.data_type,
            type(value).__name__,
            tuple(sorted(vars(value).items())),
        )
    return cell.data_type, value


def table_signature(sheet):
    return sorted((name, getattr(table, "ref", table)) for name, table in sheet.tables.items())


def defined_name_signature(workbook):
    return sorted((name, item.attr_text) for name, item in workbook.defined_names.items())


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--corpus-dir", type=Path, required=True)
    parser.add_argument("--probe-dir", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--edit-value", default="Tabelform corpus preserve probe")
    args = parser.parse_args()

    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    by_id = {entry["id"]: entry for entry in manifest["files"]}
    probe = json.loads((args.probe_dir / "report.json").read_text(encoding="utf-8"))
    results = []
    for record in probe.get("results", []):
        if record.get("outcome") != "edit-preserved":
            continue
        entry = by_id[record["id"]]
        source = args.corpus_dir / entry["path"]
        output = args.probe_dir / "edited" / f"{record['id']}.xlsx"
        errors = []
        result = {"id": record["id"], "target": record["edit"]["sheet"] + "!" + record["edit"]["cell"], "errors": errors}
        if not source.is_file() or sha256(source) != entry["sha256"]:
            errors.append("source file missing or SHA-256 differs from pinned corpus manifest")
            results.append(result)
            continue
        if not output.is_file():
            errors.append("writer output is missing")
            results.append(result)
            continue
        for label, path in (("source", source), ("output", output)):
            try:
                with zipfile.ZipFile(path) as archive:
                    bad = archive.testzip()
                    if bad is not None:
                        errors.append(f"{label} ZIP CRC/decompression failed at {bad}")
            except Exception as exc:
                errors.append(f"{label} ZIP open failed: {exc}")
        if errors:
            results.append(result)
            continue

        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            try:
                source_book = openpyxl.load_workbook(source, data_only=False)
                output_book = openpyxl.load_workbook(output, data_only=False)
                source_cached = openpyxl.load_workbook(source, data_only=True)
                output_cached = openpyxl.load_workbook(output, data_only=True)
            except Exception as exc:
                errors.append(f"OpenPyXL reopen failed: {exc}")
                result["warnings"] = [str(item.message) for item in caught]
                results.append(result)
                continue
        result["warnings"] = sorted({str(item.message) for item in caught})
        if source_book.sheetnames != output_book.sheetnames:
            errors.append("worksheet names/order changed")
        if defined_name_signature(source_book) != defined_name_signature(output_book):
            errors.append("defined names changed")
        target_sheet = record["edit"]["sheet"]
        target_cell = record["edit"]["cell"].upper()
        if target_sheet not in source_book.sheetnames:
            errors.append("target worksheet missing from source")
            results.append(result)
            continue

        compared = 0
        for name in source_book.sheetnames:
            left, right = source_book[name], output_book[name]
            if left.sheet_state != right.sheet_state:
                errors.append(f"{name}: worksheet visibility state changed")
            if sorted(str(value) for value in left.merged_cells.ranges) != sorted(str(value) for value in right.merged_cells.ranges):
                errors.append(f"{name}: merged ranges changed")
            if table_signature(left) != table_signature(right):
                errors.append(f"{name}: table names/ranges changed")
            if left.freeze_panes != right.freeze_panes:
                errors.append(f"{name}: frozen panes changed")
            if left.auto_filter.ref != right.auto_filter.ref:
                errors.append(f"{name}: auto-filter range changed")
            left_cells, right_cells = cell_map(left), cell_map(right)
            left_coordinates, right_coordinates = set(left_cells), set(right_cells)
            if name == target_sheet:
                left_coordinates.discard(target_cell)
                right_coordinates.discard(target_cell)
                source_target_present = target_cell in left_cells
                source_target, output_target = left[target_cell], right[target_cell]
                result["sourceTargetCellPresent"] = source_target_present
                if output_target.value != args.edit_value:
                    errors.append(f"{name}!{target_cell}: edited value differs from requested value")
                if source_target_present:
                    if source_target._style != output_target._style:
                        errors.append(f"{name}!{target_cell}: target cell style changed")
                elif output_target._style is not None and any(output_target._style):
                    errors.append(f"{name}!{target_cell}: inserted target cell acquired a non-default style")
                if (source_target.hyperlink.target if source_target.hyperlink else None) != (output_target.hyperlink.target if output_target.hyperlink else None):
                    errors.append(f"{name}!{target_cell}: target hyperlink changed")
                if (source_target.comment.text if source_target.comment else None) != (output_target.comment.text if output_target.comment else None):
                    errors.append(f"{name}!{target_cell}: target comment changed")
            if left_coordinates != right_coordinates:
                errors.append(f"{name}: populated/styled cell coordinate set changed outside the edited target")
            left_cached, right_cached = source_cached[name], output_cached[name]
            for coordinate in sorted(left_coordinates & right_coordinates):
                old, new = left_cells[coordinate], right_cells[coordinate]
                if old._style != new._style:
                    errors.append(f"{name}!{coordinate}: style changed")
                if cell_value_signature(old) != cell_value_signature(new):
                    errors.append(f"{name}!{coordinate}: cell value/formula changed")
                if left_cached[coordinate].value != right_cached[coordinate].value:
                    errors.append(f"{name}!{coordinate}: cached value changed")
                if (old.hyperlink.target if old.hyperlink else None) != (new.hyperlink.target if new.hyperlink else None):
                    errors.append(f"{name}!{coordinate}: hyperlink changed")
                if (old.comment.text if old.comment else None) != (new.comment.text if new.comment else None):
                    errors.append(f"{name}!{coordinate}: comment changed")
                compared += 1
        result["untouchedCellsCompared"] = compared
        result["sourceSha256"] = entry["sha256"]
        result["outputSha256"] = sha256(output)
        result["outputBytes"] = output.stat().st_size
        results.append(result)

    failures = [{"id": item["id"], "errors": item["errors"]} for item in results if item["errors"]]
    report = {
        "status": "pass" if results and not failures else "fail",
        "oracle": "OpenPyXL",
        "python": sys.version.split()[0],
        "openpyxlVersion": openpyxl.__version__,
        "acceptedPublicWorkbooksVerified": len(results),
        "failures": failures,
        "results": results,
    }
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({key: value for key, value in report.items() if key != "results"}, indent=2))
    return 0 if report["status"] == "pass" else 1


if __name__ == "__main__":
    raise SystemExit(main())
