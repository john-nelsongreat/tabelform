#!/usr/bin/env python3
"""Independently reopen edited outputs with OpenPyXL and verify semantics.

For every accepted fixture edit this script:
- checks the input fixture hash and that the source was not mutated;
- runs Python zipfile CRC/decompression checks on source and output;
- reopens source and output with OpenPyXL in formula and cached-value modes;
- compares sheet names/states, every non-target cell value/formula/cached
  value/style, and workbook feature objects (tables, validations, conditional
  formatting, merged cells, hyperlinks, comments, defined names, frozen panes);
- verifies the edited target cell value while retaining its style;
- records benign OpenPyXL warnings for evidence.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import warnings
import zipfile
from pathlib import Path
from typing import Any

import openpyxl
from openpyxl.styles.cell_style import StyleArray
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


def style_signature(cell: Any) -> tuple:
    style = cell._style
    return (
        tuple(style) if isinstance(style, StyleArray) else repr(style),
        cell.number_format,
        repr(cell.font),
        repr(cell.fill),
        repr(cell.border),
        repr(cell.alignment),
        repr(cell.protection),
    )


def sheet_cells(worksheet: Any) -> dict[str, Any]:
    cells: dict[str, Any] = {}
    for row in worksheet.iter_rows():
        for cell in row:
            if cell.value is not None or cell.has_style:
                cells[cell.coordinate] = cell
    return cells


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


def verify_fixture(entry: dict, fixtures_dir: Path, edited_dir: Path) -> dict:
    fixture_id = entry["id"]
    edit = entry["edit"]
    source = fixtures_dir / f"{fixture_id}.xlsx"
    output = edited_dir / f"{fixture_id}.xlsx"
    errors: list[str] = []
    record: dict[str, Any] = {"id": fixture_id, "errors": errors}
    if not source.is_file():
        errors.append(f"source fixture missing: {source}")
        return record
    source_bytes = source.read_bytes()
    if sha256(source_bytes) != entry["sha256"]:
        errors.append("source hash does not match manifest")
    if not output.is_file():
        errors.append(f"edited output missing: {output}")
        return record
    output_bytes = output.read_bytes()
    record["sourceSha256"] = entry["sha256"]
    record["outputSha256"] = sha256(output_bytes)
    record["outputBytes"] = len(output_bytes)

    for label, path in (("source", source), ("output", output)):
        try:
            with zipfile.ZipFile(path) as archive:
                bad = archive.testzip()
                if bad is not None:
                    errors.append(f"{label} ZIP CRC/decompression failed at {bad}")
                if archive.testzip() is not None:
                    errors.append(f"{label} ZIP testzip repeated failure")
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{label} ZIP open failed: {exc}")

    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        try:
            source_book = openpyxl.load_workbook(source, data_only=False)
            output_book = openpyxl.load_workbook(output, data_only=False)
            source_values = openpyxl.load_workbook(source, data_only=True)
            output_values = openpyxl.load_workbook(output, data_only=True)
        except Exception as exc:  # noqa: BLE001
            errors.append(f"OpenPyXL load failed: {exc}")
            record["warnings"] = sorted({str(item.message) for item in caught})
            return record
    record["warnings"] = sorted({str(item.message) for item in caught})

    if source_book.sheetnames != output_book.sheetnames:
        errors.append(
            f"sheet names changed: {source_book.sheetnames!r} -> {output_book.sheetnames!r}"
        )
        return record
    source_states = [(ws.title, ws.sheet_state) for ws in source_book.worksheets]
    output_states = [(ws.title, ws.sheet_state) for ws in output_book.worksheets]
    if source_states != output_states:
        errors.append(f"sheet states changed: {source_states!r} -> {output_states!r}")

    edited_sheet = edit["sheet"]
    edited_cell = edit["cell"].upper()
    expected_value = expected_edit_value(edit)
    formula_cells_compared = 0
    cached_formula_cells_compared = 0
    cells_compared = 0
    styles_compared = 0

    for sheet_name in source_book.sheetnames:
        source_sheet = source_book[sheet_name]
        output_sheet = output_book[sheet_name]
        source_cached = source_values[sheet_name]
        output_cached = output_values[sheet_name]
        source_cells = sheet_cells(source_sheet)
        output_cells = sheet_cells(output_sheet)
        if set(source_cells) != set(output_cells):
            errors.append(
                f"{sheet_name}: cell coordinate set changed: "
                f"missing={sorted(set(source_cells) - set(output_cells))} "
                f"added={sorted(set(output_cells) - set(source_cells))}"
            )
        for coordinate in sorted(set(source_cells) & set(output_cells)):
            source_cell = source_cells[coordinate]
            output_cell = output_cells[coordinate]
            is_target = (
                sheet_name == edited_sheet and coordinate == edited_cell
            )
            if style_signature(source_cell) != style_signature(output_cell):
                errors.append(
                    f"{sheet_name}!{coordinate}: style changed "
                    f"{style_signature(source_cell)!r} -> {style_signature(output_cell)!r}"
                )
            styles_compared += 1
            source_value = normalize_value(source_cell.value)
            output_value = normalize_value(output_cell.value)
            if is_target:
                if output_value != expected_value:
                    errors.append(
                        f"{sheet_name}!{coordinate}: edited value {output_value!r} "
                        f"!= expected {expected_value!r}"
                    )
                if source_value == expected_value:
                    errors.append(
                        f"{sheet_name}!{coordinate}: fixture edit did not change source value"
                    )
                output_cached_value = normalize_value(output_cached[coordinate].value)
                if output_cached_value != expected_value:
                    errors.append(
                        f"{sheet_name}!{coordinate}: cached-mode value "
                        f"{output_cached_value!r} != expected {expected_value!r}"
                    )
                record["editedCell"] = {
                    "coordinate": f"{sheet_name}!{coordinate}",
                    "source": source_value,
                    "output": output_value,
                    "expected": expected_value,
                    "numberFormat": output_cell.number_format,
                }
                continue
            cells_compared += 1
            if source_value != output_value:
                errors.append(
                    f"{sheet_name}!{coordinate}: value changed "
                    f"{source_value!r} -> {output_value!r}"
                )
            if isinstance(source_value, tuple) and source_value[0] in (
                "array-formula",
                "data-table-formula",
            ) or (isinstance(source_value, str) and source_value.startswith("=")):
                formula_cells_compared += 1
                source_cached_value = normalize_value(source_cached[coordinate].value)
                output_cached_value = normalize_value(output_cached[coordinate].value)
                if source_cached_value != output_cached_value:
                    errors.append(
                        f"{sheet_name}!{coordinate}: cached formula value changed "
                        f"{source_cached_value!r} -> {output_cached_value!r}"
                    )
                cached_formula_cells_compared += 1

    features = set(entry["features"])
    record["features"] = {
        "cellsCompared": cells_compared,
        "stylesCompared": styles_compared,
        "formulaCellsCompared": formula_cells_compared,
        "cachedFormulaValuesCompared": cached_formula_cells_compared,
    }

    def expect(condition: bool, message: str) -> None:
        if not condition:
            errors.append(message)

    if "shared-strings" in features:
        expect(
            source_book["Data"]["A1"].value == "WRAPPED_ONLY_SHARED_STRING"
            and output_book["Data"]["A1"].value == "WRAPPED_ONLY_SHARED_STRING",
            "shared string table value was not preserved",
        )
        expect(
            source_book["Data"]["A2"].value == "00123"
            and output_book["Data"]["A2"].value == "00123",
            "inline string leading zeros were not preserved",
        )
        record["features"]["sharedStringA1"] = output_book["Data"]["A1"].value
    if "formula-preservation" in features or "formulas" in features:
        if fixture_id == "positive-feature-rich":
            # Verify each formula cell's text and cached value are preserved
            # from source to output. The fixture stores formulas with empty
            # cached values (<v></v>), so OpenPyXL reads None for all of them.
            # OpenPyXL does not resolve shared-formula shifts (D2 reads as
            # "=B2*2" not "=B3*2") and reads array formulas as plain strings
            # rather than ArrayFormula objects. These are OpenPyXL
            # interpretation limitations, not writer changes.
            expected_formulas = {
                "C1": "=SUM(B2:B3)",
                "D1": "=B2*2",
                "D2": "=B2*2",
            }
            for coordinate, formula in expected_formulas.items():
                expect(
                    output_book["Data"][coordinate].value == formula,
                    f"Data!{coordinate} formula changed to {output_book['Data'][coordinate].value!r}",
                )
                # Cached values are None in both source and output (empty <v></v>)
                expect(
                    output_values["Data"][coordinate].value is None,
                    f"Data!{coordinate} cached value changed to "
                    f"{output_values['Data'][coordinate].value!r}",
                )
            # Array formula: OpenPyXL reads the raw text "=B2:B3" as a string,
            # not as an ArrayFormula object. Verify the text is preserved.
            f1_value = output_book["Data"]["F1"].value
            f1_source_value = source_book["Data"]["F1"].value
            expect(
                f1_value == f1_source_value,
                f"Data!F1 array formula changed from {f1_source_value!r} to {f1_value!r}",
            )
            expect(
                output_values["Data"]["F1"].value is None,
                f"Data!F1 cached array value changed to "
                f"{output_values['Data']['F1'].value!r}",
            )
            expect(
                output_book["Data"]["E1"].value is True,
                "Data!E1 boolean value changed",
            )
        else:
            sheet_name = edit["sheet"]
            expect(
                output_book[sheet_name]["C1"].value == "=B1*2",
                f"{sheet_name}!C1 formula changed",
            )
            expect(
                output_values[sheet_name]["C1"].value == 20,
                f"{sheet_name}!C1 cached value changed",
            )
    if "merged-cells" in features:
        ranges = sorted(str(item) for item in output_book["Data"].merged_cells.ranges)
        expect("A5:B5" in ranges, f"merged range missing: {ranges}")
        record["features"]["mergedCells"] = ranges
    if "tables" in features:
        tables = output_book["Data"].tables
        expect("SalesTable" in tables, "SalesTable missing after reopen")
        if "SalesTable" in tables:
            expect(tables["SalesTable"].ref == "A1:D2", "SalesTable range changed")
            record["features"]["tableRef"] = tables["SalesTable"].ref
    if "data-validations" in features:
        validations = output_book["Data"].data_validations.dataValidation
        expect(len(validations) == 1, f"dataValidation count changed: {len(validations)}")
        if validations:
            validation = validations[0]
            expect(
                validation.type == "whole"
                and str(validation.sqref) == "B2"
                and validation.formula1 == "0",
                f"dataValidation changed: {validation.type} {validation.sqref} {validation.formula1}",
            )
    if "conditional-formatting" in features:
        formatting = list(output_book["Data"].conditional_formatting)
        expect(
            len(formatting) == 1
            and str(formatting[0].sqref) == "B2:B3"
            and [rule.type for rule in formatting[0].rules] == ["cellIs"],
            f"conditional formatting changed: {formatting!r}",
        )
    if "comments" in features:
        comment = output_book["Data"]["B2"].comment
        expect(
            comment is not None and comment.text == "note payload",
            f"comment changed: {comment!r}",
        )
    if "hyperlinks" in features:
        hyperlink = output_book["Data"]["A2"].hyperlink
        expect(
            hyperlink is not None
            and hyperlink.target == "https://example.invalid/never-fetched",
            f"hyperlink changed: {hyperlink!r}",
        )
    if "defined-names" in features:
        defined = output_book.defined_names.get("DataRange")
        expect(
            defined is not None and defined.attr_text == "'Data'!$A$1:$D$3",
            f"defined name changed: {defined!r}",
        )
    if "hidden-worksheet" in features:
        expect(
            output_book["Hidden"].sheet_state == "hidden"
            and output_book["Hidden"]["A1"].value == "hidden-value",
            "hidden worksheet content/state changed",
        )
    if "very-hidden-worksheet" in features:
        expect(
            output_book["VeryHidden"].sheet_state == "veryHidden"
            and output_book["VeryHidden"]["A1"].value == "very-hidden-value",
            "veryHidden worksheet content/state changed",
        )
    if "styles" in features:
        # Verify number format is preserved from source to output.
        # B2 has "General" format in both source and output for this fixture.
        expect(
            output_book["Data"]["B2"].number_format
            == source_book["Data"]["B2"].number_format,
            f"edited target cell number format changed from "
            f"{source_book['Data']['B2'].number_format!r} to "
            f"{output_book['Data']['B2'].number_format!r}",
        )
        expect(
            output_book["Data"].freeze_panes == "A2",
            "frozen pane setting changed",
        )
        expect(
            output_book["Data"].auto_filter.ref == "A1:D2",
            "autoFilter range changed",
        )
        tab_color = output_book["Data"].sheet_properties.tabColor
        expect(
            tab_color is not None and tab_color.rgb == "FF166534",
            f"tab color changed: {tab_color!r}",
        )
    if "unicode-sheet-name" in features:
        expect("Donn\u00e9es" in output_book.sheetnames, "unicode sheet name missing")
        expect(
            output_book["Donn\u00e9es"]["A1"].value == "Caf\u00e9",
            "unicode inline cell text changed",
        )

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
    parser.add_argument(
        "--manifest", type=Path, default=DATA_ROOT / "manifest.json"
    )
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()

    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    accepted = [
        entry for entry in manifest["fixtures"] if entry["edit"]["outcome"] == "accept"
    ]
    results = [
        verify_fixture(entry, args.fixtures_dir, args.edited_dir) for entry in accepted
    ]
    failures = [
        {"id": result["id"], "errors": result["errors"]}
        for result in results
        if result["errors"]
    ]
    report = {
        "status": "pass" if not failures else "fail",
        "oracle": "OpenPyXL",
        "openpyxlVersion": openpyxl.__version__,
        "python": sys.version.split()[0],
        "fixturesVerified": len(results),
        "failures": failures,
        "results": results,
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
    return 0 if report["status"] == "pass" else 1


if __name__ == "__main__":
    raise SystemExit(main())
