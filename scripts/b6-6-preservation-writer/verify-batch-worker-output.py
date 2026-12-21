#!/usr/bin/env python3
"""Independent OpenPyXL verification of the Chromium multi-cell WASM output."""
from __future__ import annotations

import argparse
import hashlib
import json
import zipfile
from pathlib import Path

import openpyxl

TARGETS = {
    ("Data", "A1"): "batch text replacement",
    ("Data", "B2"): 77.25,
    ("Data", "G2"): "batch text",
    ("Data", "C3"): "new row text",
    ("Hidden", "A1"): "hidden batch",
    ("Blank", "A1"): "self-closing sheetData",
}


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def style_signature(cell):
    style = tuple(cell._style) if cell._style is not None else None
    if style is not None and not any(style):
        style = None
    return (
        style,
        cell.number_format,
        repr(cell.font),
        repr(cell.fill),
        repr(cell.border),
        repr(cell.alignment),
        repr(cell.protection),
    )


def verify(source: Path, output: Path) -> dict:
    errors: list[str] = []
    source_bytes = source.read_bytes()
    source_hash = sha256(source_bytes)
    if not output.is_file():
        raise SystemExit(f"batch output missing: {output}")
    output_bytes = output.read_bytes()
    if source_hash == sha256(output_bytes):
        errors.append("batch output is byte-identical to source")

    for label, path in (("source", source), ("output", output)):
        try:
            with zipfile.ZipFile(path) as archive:
                bad = archive.testzip()
                if bad is not None:
                    errors.append(f"{label} ZIP CRC/decompression failed at {bad}")
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{label} ZIP reopen failed: {exc}")

    source_book = openpyxl.load_workbook(source, data_only=False)
    output_book = openpyxl.load_workbook(output, data_only=False)
    source_cached = openpyxl.load_workbook(source, data_only=True)
    output_cached = openpyxl.load_workbook(output, data_only=True)

    if source_book.sheetnames != output_book.sheetnames:
        errors.append(f"sheet names changed: {source_book.sheetnames} -> {output_book.sheetnames}")
    source_states = [(ws.title, ws.sheet_state) for ws in source_book.worksheets]
    output_states = [(ws.title, ws.sheet_state) for ws in output_book.worksheets]
    if source_states != output_states:
        errors.append(f"sheet visibility changed: {source_states} -> {output_states}")

    compared = 0
    formula_compared = 0
    for sheet_name in source_book.sheetnames:
        before = source_book[sheet_name]
        after = output_book[sheet_name]
        before_cached = source_cached[sheet_name]
        after_cached = output_cached[sheet_name]
        max_row = max(before.max_row, after.max_row)
        max_column = max(before.max_column, after.max_column)
        for row in range(1, max_row + 1):
            for column in range(1, max_column + 1):
                old = before.cell(row, column)
                new = after.cell(row, column)
                key = (sheet_name, old.coordinate)
                if style_signature(old) != style_signature(new):
                    errors.append(f"{sheet_name}!{old.coordinate}: style changed")
                if key in TARGETS:
                    if new.value != TARGETS[key]:
                        errors.append(
                            f"{sheet_name}!{old.coordinate}: {new.value!r} != {TARGETS[key]!r}"
                        )
                    if before_cached.cell(row, column).value == new.value:
                        errors.append(f"{sheet_name}!{old.coordinate}: target value did not change")
                    continue
                compared += 1
                if old.value != new.value:
                    errors.append(
                        f"{sheet_name}!{old.coordinate}: non-target value changed "
                        f"{old.value!r} -> {new.value!r}"
                    )
                if isinstance(old.value, str) and old.value.startswith("="):
                    formula_compared += 1
                    if before_cached.cell(row, column).value != after_cached.cell(row, column).value:
                        errors.append(f"{sheet_name}!{old.coordinate}: cached formula value changed")

    # The batch fixture uses inline strings and numeric cells, not a shared-string
    # target. Assert that any sharedStrings part already present is retained exactly;
    # shared-string reference-count mutation has its own dedicated Rust regression.
    with zipfile.ZipFile(source) as source_archive, zipfile.ZipFile(output) as output_archive:
        source_sst_parts = sorted(
            name for name in source_archive.namelist()
            if name.lower().endswith("sharedstrings.xml")
        )
        output_sst_parts = sorted(
            name for name in output_archive.namelist()
            if name.lower().endswith("sharedstrings.xml")
        )
        if source_sst_parts != output_sst_parts:
            errors.append(
                f"sharedStrings package parts changed: {source_sst_parts} -> {output_sst_parts}"
            )
        for part in source_sst_parts:
            if source_archive.read(part) != output_archive.read(part):
                errors.append(f"untargeted sharedStrings part changed: {part}")

    if sha256(source.read_bytes()) != source_hash:
        errors.append("source fixture was mutated")

    return {
        "status": "pass" if not errors else "fail",
        "sourceSha256": source_hash,
        "outputSha256": sha256(output_bytes),
        "sourceBytes": len(source_bytes),
        "outputBytes": len(output_bytes),
        "targetsVerified": len(TARGETS),
        "nonTargetCellsCompared": compared,
        "formulaCellsCompared": formula_compared,
        "sheetStates": output_states,
        "errors": errors,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    report = verify(args.source, args.output)
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0 if report["status"] == "pass" else 1


if __name__ == "__main__":
    raise SystemExit(main())
