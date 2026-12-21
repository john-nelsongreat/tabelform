#!/usr/bin/env python3
"""Independently reopen every accepted public-corpus output with LibreOffice.

This complements the OpenPyXL-before-LibreOffice oracle. It opens both the
pinned source and writer output in isolated throwaway LibreOffice profiles,
then compares their normalized semantics after LibreOffice has reopened them.
A source that LibreOffice itself cannot open is reported as skipped, not
misclassified as a writer regression. This is not Microsoft Excel evidence.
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

EDIT_VALUE = "Tabelform corpus preserve probe"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def normalize(value: Any) -> Any:
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    if type(value).__module__ == "openpyxl.worksheet.formula":
        return (
            type(value).__name__,
            tuple(sorted(vars(value).items())),
        )
    if hasattr(value, "attr_text") and hasattr(value, "ref"):
        return ("data-table-formula", value.ref, value.attr_text)
    return repr(value)


def convert(
    soffice: str,
    source: Path,
    outdir: Path,
    profile: Path,
    log: Path,
) -> dict[str, Any]:
    outdir.mkdir(parents=True, exist_ok=True)
    profile.parent.mkdir(parents=True, exist_ok=True)
    command = [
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
            command,
            capture_output=True,
            text=True,
            timeout=180,
            encoding="utf-8",
            errors="replace",
        )
        log.parent.mkdir(parents=True, exist_ok=True)
        log.write_text(
            f"command: {command}\nreturncode: {result.returncode}\n"
            f"stdout:\n{result.stdout}\nstderr:\n{result.stderr}\n",
            encoding="utf-8",
        )
        reopened = outdir / source.name
        return {
            "returncode": result.returncode,
            "exists": reopened.is_file(),
            "path": str(reopened),
            "bytes": reopened.stat().st_size if reopened.is_file() else 0,
            "log": str(log),
        }
    except Exception as error:  # noqa: BLE001
        log.parent.mkdir(parents=True, exist_ok=True)
        log.write_text(f"command: {command}\nerror: {error}\n", encoding="utf-8")
        return {"returncode": None, "exists": False, "error": str(error), "log": str(log)}


def verify_one(
    soffice: str,
    record: dict[str, Any],
    manifest_entry: dict[str, Any],
    corpus_dir: Path,
    probe_dir: Path,
    work_dir: Path,
) -> dict[str, Any]:
    identifier = record["id"]
    sheet_name = record["edit"]["sheet"]
    coordinate = record["edit"]["cell"].upper()
    source = corpus_dir / manifest_entry["path"]
    output = probe_dir / "edited" / f"{identifier}.xlsx"
    result: dict[str, Any] = {
        "id": identifier,
        "target": f"{sheet_name}!{coordinate}",
        "status": "failed",
        "errors": [],
    }
    errors: list[str] = result["errors"]

    if not source.is_file() or sha256(source) != manifest_entry["sha256"]:
        errors.append("pinned source is missing or its SHA-256 differs from the manifest")
        return result
    if not output.is_file():
        errors.append("accepted writer output is missing")
        return result

    result["sourceSha256"] = manifest_entry["sha256"]
    result["outputSha256"] = sha256(output)
    source_out = work_dir / "reopened" / identifier / "source"
    output_out = work_dir / "reopened" / identifier / "output"
    profiles = work_dir / "profiles"
    logs = work_dir / "logs"

    source_conversion = convert(
        soffice,
        source,
        source_out,
        profiles / f"{identifier}-source",
        logs / f"{identifier}-source.log",
    )
    output_conversion = convert(
        soffice,
        output,
        output_out,
        profiles / f"{identifier}-output",
        logs / f"{identifier}-output.log",
    )
    result["sourceConversion"] = source_conversion
    result["outputConversion"] = output_conversion

    if source_conversion.get("returncode") != 0 or not source_conversion.get("exists"):
        result["status"] = "skipped"
        result["skipReason"] = (
            "LibreOffice could not reopen the unmodified source; writer output "
            "comparison is inconclusive for this secondary oracle."
        )
        return result
    if output_conversion.get("returncode") != 0 or not output_conversion.get("exists"):
        errors.append("LibreOffice failed to reopen the accepted writer output")
        return result

    reopened_source = Path(source_conversion["path"])
    reopened_output = Path(output_conversion["path"])
    for label, path in (("source", reopened_source), ("output", reopened_output)):
        try:
            with zipfile.ZipFile(path) as archive:
                bad = archive.testzip()
                if bad is not None:
                    errors.append(f"LibreOffice {label} output failed ZIP CRC at {bad}")
                if not archive.namelist():
                    errors.append(f"LibreOffice {label} output has no package entries")
        except Exception as error:  # noqa: BLE001
            errors.append(f"LibreOffice {label} output is not a valid XLSX ZIP: {error}")
    if errors:
        return result

    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        try:
            source_book = openpyxl.load_workbook(reopened_source, data_only=False)
        except Exception as error:  # noqa: BLE001
            result["status"] = "skipped"
            result["skipReason"] = (
                "LibreOffice reopened the source, but OpenPyXL could not parse "
                f"that normalized baseline: {type(error).__name__}: {error}"
            )
            result["warnings"] = sorted({str(item.message) for item in caught})
            return result
        try:
            output_book = openpyxl.load_workbook(reopened_output, data_only=False)
        except Exception as error:  # noqa: BLE001
            errors.append(
                "OpenPyXL could not parse LibreOffice's output although it parsed "
                f"the source baseline: {type(error).__name__}: {error}"
            )
            result["warnings"] = sorted({str(item.message) for item in caught})
            return result
    result["warnings"] = sorted({str(item.message) for item in caught})

    if source_book.sheetnames != output_book.sheetnames:
        errors.append("worksheet names/order changed after LibreOffice reopen")
        return result
    if sorted(
        (name, item.attr_text)
        for name, item in source_book.defined_names.items()
    ) != sorted(
        (name, item.attr_text)
        for name, item in output_book.defined_names.items()
    ):
        errors.append("defined names changed after LibreOffice reopen")

    if sheet_name not in source_book.sheetnames:
        errors.append("target worksheet is absent after LibreOffice reopen")
        return result
    source_target = source_book[sheet_name][coordinate]
    output_target = output_book[sheet_name][coordinate]
    result["editedCell"] = {
        "coordinate": f"{sheet_name}!{coordinate}",
        "value": normalize(output_target.value),
        "expected": EDIT_VALUE,
        "sourceTargetCellPresent": source_target.value is not None,
    }
    if output_target.value != EDIT_VALUE:
        errors.append("edited target value did not survive LibreOffice reopen")
    if source_target.number_format != output_target.number_format:
        errors.append("target number format changed after LibreOffice reopen")

    compared_cells = 0
    for name in source_book.sheetnames:
        left, right = source_book[name], output_book[name]
        if left.sheet_state != right.sheet_state:
            errors.append(f"{name}: worksheet visibility changed")
        if sorted(str(item) for item in left.merged_cells.ranges) != sorted(
            str(item) for item in right.merged_cells.ranges
        ):
            errors.append(f"{name}: merged ranges changed")
        if sorted((key, left.tables[key].ref) for key in left.tables) != sorted(
            (key, right.tables[key].ref) for key in right.tables
        ):
            errors.append(f"{name}: table names/ranges changed")
        left_validations = sorted(
            (item.type, str(item.sqref), item.formula1)
            for item in left.data_validations.dataValidation
        )
        right_validations = sorted(
            (item.type, str(item.sqref), item.formula1)
            for item in right.data_validations.dataValidation
        )
        if left_validations != right_validations:
            errors.append(f"{name}: data validations changed")
        left_conditional = sorted(
            (str(item.sqref), tuple(rule.type for rule in item.rules))
            for item in left.conditional_formatting
        )
        right_conditional = sorted(
            (str(item.sqref), tuple(rule.type for rule in item.rules))
            for item in right.conditional_formatting
        )
        if left_conditional != right_conditional:
            errors.append(f"{name}: conditional formatting changed")
        if left.freeze_panes != right.freeze_panes:
            errors.append(f"{name}: frozen panes changed")
        if left.auto_filter.ref != right.auto_filter.ref:
            errors.append(f"{name}: auto-filter range changed")

        left_cells = {
            cell.coordinate: normalize(cell.value)
            for row in left.iter_rows()
            for cell in row
            if cell.value is not None
        }
        right_cells = {
            cell.coordinate: normalize(cell.value)
            for row in right.iter_rows()
            for cell in row
            if cell.value is not None
        }
        if name == sheet_name:
            left_cells.pop(coordinate, None)
            right_cells.pop(coordinate, None)
        if left_cells.keys() != right_cells.keys():
            errors.append(f"{name}: populated cell coordinates changed outside target")
        for cell_ref in left_cells.keys() & right_cells.keys():
            compared_cells += 1
            if left_cells[cell_ref] != right_cells[cell_ref]:
                errors.append(f"{name}!{cell_ref}: value/formula changed after reopen")

    result["untouchedCellsCompared"] = compared_cells
    result["status"] = "verified" if not errors else "failed"
    return result


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--corpus-dir", type=Path, required=True)
    parser.add_argument("--probe-dir", type=Path, required=True)
    parser.add_argument("--work-dir", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()

    soffice = shutil.which("soffice") or shutil.which("libreoffice")
    if soffice is None:
        print(json.dumps({"status": "failed", "error": "LibreOffice not found"}))
        return 1
    version_result = subprocess.run(
        [soffice, "--version"], capture_output=True, text=True, timeout=60
    )
    version = version_result.stdout.strip()

    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    entries = {item["id"]: item for item in manifest.get("files", [])}
    probe = json.loads((args.probe_dir / "report.json").read_text(encoding="utf-8"))
    accepted = [item for item in probe.get("results", []) if item.get("outcome") == "edit-preserved"]
    results = []
    for record in accepted:
        entry = entries.get(record["id"])
        if entry is None:
            results.append({"id": record["id"], "status": "failed", "errors": ["missing manifest entry"]})
            continue
        results.append(
            verify_one(
                soffice,
                record,
                entry,
                args.corpus_dir,
                args.probe_dir,
                args.work_dir,
            )
        )

    failures = [
        {"id": item["id"], "errors": item.get("errors", [])}
        for item in results
        if item.get("status") == "failed"
    ]
    skipped = [
        {"id": item["id"], "reason": item.get("skipReason", "baseline unsupported")}
        for item in results
        if item.get("status") == "skipped"
    ]
    verified = sum(item.get("status") == "verified" for item in results)
    report = {
        "status": "fail" if failures else ("pass_with_skips" if skipped else "pass"),
        "oracle": "LibreOffice",
        "libreOfficeVersion": version,
        "acceptedPublicWorkbooksAttempted": len(accepted),
        "acceptedPublicWorkbooksVerified": verified,
        "acceptedPublicWorkbooksSkipped": len(skipped),
        "skipped": skipped,
        "failures": failures,
        "results": results,
        "note": (
            "Independent LibreOffice reopen plus OpenPyXL semantic comparison. "
            "This is not Microsoft Excel desktop compatibility evidence."
        ),
    }
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({key: value for key, value in report.items() if key != "results"}, indent=2))
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
