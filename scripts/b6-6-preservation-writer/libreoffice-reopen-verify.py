#!/usr/bin/env python3
"""Independently reopen edited outputs with LibreOffice and verify semantics.

LibreOffice is an independent interoperability oracle, not proof of Microsoft
Excel desktop compatibility. For every accepted fixture this script:
- converts both the original fixture and the edited output headlessly to XLSX
  in isolated throwaway profile directories (originals are never modified);
- requires LibreOffice to open both and produce valid ZIP/CRC output;
- reopens both converted files with OpenPyXL and compares sheet names/states,
  cell values/formulas, merged ranges, tables, validations, conditional
  formatting, comments, hyperlinks, defined names and views;
- verifies the edited target cell value in the LibreOffice-reopened output.
Cached formula values are compared by OpenPyXL directly (not here), because
LibreOffice may legitimately recalculate formulas on open.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import warnings
import zipfile
from pathlib import Path
from typing import Any

import openpyxl
from openpyxl.worksheet.formula import ArrayFormula

ROOT = Path(__file__).resolve().parents[2]
DATA_ROOT = ROOT / "testdata" / "b6-6-preservation-writer"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def normalize_value(value: Any) -> Any:
    if isinstance(value, ArrayFormula):
        return ("array-formula", value.ref, value.text)
    if hasattr(value, "attr_text") and hasattr(value, "ref"):
        return ("data-table-formula", value.ref, value.attr_text)
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return repr(value)


def expected_edit_value(edit: dict) -> Any:
    value_type = edit["valueType"]
    raw = edit["value"]
    if value_type in ("blank", "empty"):
        return None
    if value_type == "number":
        parsed = float(raw)
        return int(parsed) if parsed.is_integer() else parsed
    if value_type == "boolean":
        return raw.lower() in ("true", "1", "yes")
    return raw


def convert(soffice: str, source: Path, outdir: Path, profile: Path, log: Path) -> dict:
    outdir.mkdir(parents=True, exist_ok=True)
    profile.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        soffice,
        "--headless",
        f"-env:UserInstallation={profile.resolve().as_uri()}",
        "--convert-to",
        "xlsx",
        "--outdir",
        str(outdir),
        str(source),
    ]
    try:
        result = subprocess.run(
            cmd, capture_output=True, text=True, timeout=180, encoding="utf-8", errors="replace"
        )
        log.parent.mkdir(parents=True, exist_ok=True)
        log.write_text(
            f"command: {cmd}\nreturncode: {result.returncode}\n"
            f"stdout:\n{result.stdout}\nstderr:\n{result.stderr}\n",
            encoding="utf-8",
        )
        reopened = outdir / source.name
        return {
            "returncode": result.returncode,
            "reopened": str(reopened),
            "exists": reopened.is_file(),
            "bytes": reopened.stat().st_size if reopened.is_file() else 0,
            "log": str(log),
        }
    except Exception as exc:  # noqa: BLE001
        log.parent.mkdir(parents=True, exist_ok=True)
        log.write_text(f"command: {cmd}\nerror: {exc}\n", encoding="utf-8")
        return {"returncode": None, "error": str(exc), "exists": False, "log": str(log)}


def sheet_semantics(worksheet: Any) -> dict:
    tables = {
        name: worksheet.tables[name].ref for name in worksheet.tables
    }
    validations = [
        (dv.type, str(dv.sqref), dv.formula1)
        for dv in worksheet.data_validations.dataValidation
    ]
    conditional = [
        (str(cf.sqref), tuple(rule.type for rule in cf.rules))
        for cf in worksheet.conditional_formatting
    ]
    merged = sorted(str(item) for item in worksheet.merged_cells.ranges)
    cells = {}
    for row in worksheet.iter_rows():
        for cell in row:
            if cell.value is not None:
                cells[cell.coordinate] = normalize_value(cell.value)
    return {
        "state": worksheet.sheet_state,
        "cells": cells,
        "merged": merged,
        "tables": tables,
        "validations": validations,
        "conditionalFormatting": conditional,
        "freezePanes": worksheet.freeze_panes,
        "autoFilter": worksheet.auto_filter.ref,
        "comments": {
            cell.coordinate: cell.comment.text
            for row in worksheet.iter_rows()
            for cell in row
            if cell.comment is not None
        },
        "hyperlinks": {
            cell.coordinate: cell.hyperlink.target
            for row in worksheet.iter_rows()
            for cell in row
            if cell.hyperlink is not None
        },
    }


def verify_fixture(
    soffice: str,
    entry: dict,
    fixtures_dir: Path,
    edited_dir: Path,
    work_dir: Path,
) -> dict:
    fixture_id = entry["id"]
    edit = entry["edit"]
    source = fixtures_dir / f"{fixture_id}.xlsx"
    output = edited_dir / f"{fixture_id}.xlsx"
    errors: list[str] = []
    record: dict[str, Any] = {"id": fixture_id, "errors": errors}
    if not source.is_file():
        errors.append(f"source fixture missing: {source}")
        return record
    if sha256(source.read_bytes()) != entry["sha256"]:
        errors.append("source fixture hash does not match manifest")
    if not output.is_file():
        errors.append(f"edited output missing: {output}")
        return record
    record["sourceSha256"] = entry["sha256"]
    record["outputSha256"] = sha256(output.read_bytes())

    source_out = work_dir / "reopened" / "source"
    output_out = work_dir / "reopened" / "output"
    logs = work_dir / "logs"
    profiles = work_dir / "profiles"
    source_conv = convert(
        soffice,
        source,
        source_out,
        profiles / f"{fixture_id}-source",
        logs / f"{fixture_id}-source.log",
    )
    output_conv = convert(
        soffice,
        output,
        output_out,
        profiles / f"{fixture_id}-output",
        logs / f"{fixture_id}-output.log",
    )
    record["sourceConversion"] = source_conv
    record["outputConversion"] = output_conv
    if source_conv.get("returncode") != 0 or not source_conv.get("exists"):
        # A secondary application may not support a valid Excel feature combination.
        # Do not treat an unopenable baseline as a writer regression or a pass.
        record["status"] = "skipped"
        record["skipReason"] = (
            "LibreOffice could not open the unmodified source fixture; "
            "output comparison was not attempted."
        )
        return record
    record["status"] = "verified"
    if output_conv.get("returncode") != 0 or not output_conv.get("exists"):
        errors.append(f"LibreOffice failed to open edited output: {output_conv}")
        return record
    if output_conv.get("bytes", 0) <= 0:
        errors.append("LibreOffice produced an empty reopened output")

    reopened_source_path = Path(source_conv["reopened"])
    reopened_output_path = Path(output_conv["reopened"])
    for label, path in (("source", reopened_source_path), ("output", reopened_output_path)):
        try:
            with zipfile.ZipFile(path) as archive:
                bad = archive.testzip()
                if bad is not None:
                    errors.append(f"LibreOffice {label} output failed ZIP CRC check at {bad}")
                names = archive.namelist()
                if not names:
                    errors.append(f"LibreOffice {label} output has no ZIP entries")
        except Exception as exc:  # noqa: BLE001
            errors.append(f"LibreOffice {label} output ZIP check failed: {exc}")

    # Establish whether the independent LibreOffice baseline can also be
    # consumed by OpenPyXL before attributing any parser failure to the edited
    # workbook. LibreOffice may legally normalize OOXML in ways that expose an
    # OpenPyXL limitation (for example, differential-style indices). If the
    # unmodified source conversion is not OpenPyXL-readable, this secondary
    # cross-parser comparison is inconclusive and must be reported as skipped,
    # not as a writer regression. The ZIP/CRC and LibreOffice-open checks above
    # still apply to both source and edited output.
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        try:
            source_book = openpyxl.load_workbook(reopened_source_path, data_only=False)
        except Exception as exc:  # noqa: BLE001
            record["status"] = "skipped"
            record["skipReason"] = (
                "LibreOffice successfully reopened the unmodified source, but "
                "OpenPyXL could not parse LibreOffice's normalized baseline: "
                f"{type(exc).__name__}: {exc}"
            )
            record["warnings"] = sorted({str(item.message) for item in caught})
            return record
        try:
            output_book = openpyxl.load_workbook(reopened_output_path, data_only=False)
        except Exception as exc:  # noqa: BLE001
            errors.append(
                "OpenPyXL could not reopen LibreOffice output although the "
                "unmodified LibreOffice baseline was OpenPyXL-readable: "
                f"{type(exc).__name__}: {exc}"
            )
            record["warnings"] = sorted({str(item.message) for item in caught})
            return record
    record["warnings"] = sorted({str(item.message) for item in caught})

    if not source_book.sheetnames:
        errors.append("LibreOffice source reopen has no worksheets")
    if source_book.sheetnames != output_book.sheetnames:
        errors.append(
            f"sheet names differ after LibreOffice reopen: "
            f"{source_book.sheetnames!r} -> {output_book.sheetnames!r}"
        )
        return record

    edited_sheet = edit["sheet"]
    edited_cell = edit["cell"].upper()
    expected_value = expected_edit_value(edit)
    if edited_sheet not in output_book.sheetnames:
        errors.append(f"edited sheet {edited_sheet!r} missing after LibreOffice reopen")
        return record
    actual_edited = normalize_value(output_book[edited_sheet][edited_cell].value)
    record["editedCell"] = {
        "coordinate": f"{edited_sheet}!{edited_cell}",
        "value": actual_edited,
        "expected": expected_value,
    }
    if actual_edited != expected_value:
        errors.append(
            f"LibreOffice reopened edited cell {edited_sheet}!{edited_cell} "
            f"= {actual_edited!r}; expected {expected_value!r}"
        )
    source_target = source_book[edited_sheet][edited_cell]
    output_target = output_book[edited_sheet][edited_cell]
    record["targetNumberFormat"] = {
        "sourceAfterLibreOffice": source_target.number_format,
        "outputAfterLibreOffice": output_target.number_format,
    }
    if source_target.number_format != output_target.number_format:
        errors.append(
            "edited target number format changed after LibreOffice reopen: "
            f"{source_target.number_format!r} -> {output_target.number_format!r}"
        )

    formula_cells_compared = 0
    cells_compared = 0
    semantics_compared: list[str] = []
    for sheet_name in source_book.sheetnames:
        source_sem = sheet_semantics(source_book[sheet_name])
        output_sem = sheet_semantics(output_book[sheet_name])
        semantics_compared.append(sheet_name)
        for key in (
            "state",
            "merged",
            "tables",
            "validations",
            "conditionalFormatting",
            "freezePanes",
            "autoFilter",
            "comments",
            "hyperlinks",
        ):
            if source_sem[key] != output_sem[key]:
                errors.append(
                    f"{sheet_name}: {key} differs after LibreOffice reopen: "
                    f"{source_sem[key]!r} -> {output_sem[key]!r}"
                )
        source_cells = source_sem["cells"]
        output_cells = output_sem["cells"]
        if set(source_cells) != set(output_cells):
            errors.append(
                f"{sheet_name}: populated cell set differs after LibreOffice reopen: "
                f"missing={sorted(set(source_cells) - set(output_cells))} "
                f"added={sorted(set(output_cells) - set(source_cells))}"
            )
        for coordinate in sorted(set(source_cells) & set(output_cells)):
            if sheet_name == edited_sheet and coordinate == edited_cell:
                continue
            cells_compared += 1
            if source_cells[coordinate] != output_cells[coordinate]:
                errors.append(
                    f"{sheet_name}!{coordinate}: value differs after LibreOffice reopen: "
                    f"{source_cells[coordinate]!r} -> {output_cells[coordinate]!r}"
                )
            value = source_cells[coordinate]
            if isinstance(value, str) and value.startswith("=") or isinstance(value, tuple):
                formula_cells_compared += 1

    source_defined = {
        name: defined.attr_text
        for name, defined in getattr(source_book, "defined_names", {}).items()
    }
    output_defined = {
        name: defined.attr_text
        for name, defined in getattr(output_book, "defined_names", {}).items()
    }
    if source_defined != output_defined:
        errors.append(
            "defined names differ after LibreOffice reopen: "
            f"{source_defined!r} -> {output_defined!r}"
        )
    record["features"] = {
        "sheetsCompared": semantics_compared,
        "cellsCompared": cells_compared,
        "formulaCellsCompared": formula_cells_compared,
        "definedNamesPresent": sorted(output_defined),
    }
    if "tables" in entry["features"]:
        source_tables = source_book["Data"].tables if "Data" in source_book.sheetnames else {}
        if "SalesTable" not in source_tables:
            record["features"]["note"] = "LibreOffice baseline dropped SalesTable from source"
    if "very-hidden-worksheet" in entry["features"] and "VeryHidden" in output_book.sheetnames:
        record["features"]["veryHiddenStateAfterLibreOffice"] = output_book[
            "VeryHidden"
        ].sheet_state
    return record


def main() -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except AttributeError:
        pass
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--fixtures-dir", type=Path, default=DATA_ROOT / "fixtures"
    )
    parser.add_argument("--edited-dir", type=Path, required=True)
    parser.add_argument("--work-dir", type=Path, required=True)
    parser.add_argument(
        "--manifest", type=Path, default=DATA_ROOT / "manifest.json"
    )
    parser.add_argument("--report", type=Path)
    parser.add_argument("--skip-if-missing", action="store_true")
    args = parser.parse_args()

    soffice = shutil.which("soffice") or shutil.which("libreoffice")
    if soffice is None:
        payload = {
            "status": "skipped",
            "oracle": "LibreOffice",
            "reason": "soffice/libreoffice was not found on PATH",
        }
        print(json.dumps(payload, indent=2))
        return 0 if args.skip_if_missing else 1
    try:
        version = subprocess.run(
            [soffice, "--version"], capture_output=True, text=True, timeout=60
        ).stdout.strip()
    except Exception as exc:  # noqa: BLE001
        version = f"unknown ({exc})"

    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    accepted = [
        entry for entry in manifest["fixtures"] if entry["edit"]["outcome"] == "accept"
    ]
    args.work_dir.mkdir(parents=True, exist_ok=True)
    results = [
        verify_fixture(soffice, entry, args.fixtures_dir, args.edited_dir, args.work_dir)
        for entry in accepted
    ]
    failures = [
        {"id": result["id"], "errors": result["errors"]}
        for result in results
        if result["errors"]
    ]
    skipped = [
        {"id": result["id"], "reason": result.get("skipReason", "baseline unsupported")}
        for result in results
        if result.get("status") == "skipped"
    ]
    verified = sum(1 for result in results if result.get("status") == "verified")
    report = {
        "status": "fail" if failures else ("pass_with_skips" if skipped else "pass"),
        "oracle": "LibreOffice",
        "libreOfficeVersion": version,
        "soffice": soffice,
        "fixturesAttempted": len(results),
        "fixturesVerified": verified,
        "fixturesSkipped": len(skipped),
        "skippedFixtures": skipped,
        "failures": failures,
        "results": results,
        "note": (
            "LibreOffice headless reopen/interoperability oracle only; not proof of "
            "Microsoft Excel desktop compatibility. Cached formula values are checked "
            "separately with OpenPyXL against the unmodified source workbook."
        ),
    }
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(
            json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )
    print(
        json.dumps(
            {key: value for key, value in report.items() if key != "results"},
            indent=2,
            ensure_ascii=False,
        )
    )
    return 0 if not failures else 1


if __name__ == "__main__":
    raise SystemExit(main())
