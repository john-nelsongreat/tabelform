#!/usr/bin/env python3
"""Build a deterministic larger supported workbook for Worker memory measurement.

The workbook is generated at run time (not committed) from the same
Tabelform-owned fixture primitives as the committed fixture set. It contains a
single visible sheet with ordinary inline-string and numeric cells so the
narrow cell patcher can edit B2 and emit a multi-megabyte Stored worksheet.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def load_builder():
    spec = importlib.util.spec_from_file_location(
        "b66_build_fixtures_module", HERE / "build-fixtures.py"
    )
    if spec is None or spec.loader is None:
        raise RuntimeError("could not load build-fixtures.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def build_sheet_xml(rows: int) -> str:
    parts: list[str] = [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
        f'<dimension ref="A1:D{rows}"/>',
        "<sheetData>",
        '<row r="1">'
        '<c r="A1" t="inlineStr"><is><t>Load label</t></is></c>'
        '<c r="B1"><v>10</v></c>'
        '<c r="C1"><v>20</v></c>'
        '<c r="D1" t="inlineStr"><is><t>Load payload</t></is></c>'
        "</row>",
    ]
    for row in range(2, rows + 1):
        parts.append(
            f'<row r="{row}">'
            f'<c r="A{row}" t="inlineStr"><is><t>row-{row:06d}-label</t></is></c>'
            f'<c r="B{row}"><v>{row}</v></c>'
            f'<c r="C{row}"><v>{row * 2}</v></c>'
            f'<c r="D{row}" t="inlineStr"><is><t>payload-{row:06d}</t></is></c>'
            "</row>"
        )
    parts.append("</sheetData></worksheet>")
    return "".join(parts)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--rows", type=int, default=15000)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.rows < 1000:
        parser.error("--rows must be at least 1000")
    builder = load_builder()
    sheet_xml = build_sheet_xml(args.rows)
    workbook = builder.build_simple_workbook(sheet_xml)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_bytes(workbook)
    print(
        json.dumps(
            {
                "status": "generated",
                "output": str(args.output),
                "rows": args.rows,
                "bytes": len(workbook),
                "sha256": hashlib.sha256(workbook).hexdigest(),
                "edit": {"sheet": "Data", "cell": "B2", "valueType": "text"},
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
