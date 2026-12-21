#!/usr/bin/env python3
"""Independently verify edited outputs in a directory against accepted fixtures.

Used for outputs produced outside the CLI fixture loop (for example by the
Chromium Worker WASM harness). For every accepted manifest fixture this script
checks:
- source fixture hash still matches the manifest;
- the edited output exists and passes Python zipfile CRC/decompression checks;
- the output differs from the source;
- independent raw-record preservation (raw_record_verify.py) passes.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA_ROOT = ROOT / "testdata" / "b6-6-preservation-writer"
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from raw_record_verify import verify_raw_preservation  # noqa: E402


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def verify_entry(entry: dict, fixtures_dir: Path, edited_dir: Path) -> dict:
    fixture_id = entry["id"]
    edit = entry["edit"]
    source = fixtures_dir / f"{fixture_id}.xlsx"
    output = edited_dir / f"{fixture_id}.xlsx"
    errors: list[str] = []
    record: dict = {"id": fixture_id, "errors": errors}
    if not source.is_file():
        errors.append(f"source fixture missing: {source}")
        return record
    source_bytes = source.read_bytes()
    if sha256(source_bytes) != entry["sha256"] or len(source_bytes) != entry["bytes"]:
        errors.append("source fixture does not match manifest hash/size")
    if not output.is_file():
        errors.append(f"edited output missing: {output}")
        return record
    output_bytes = output.read_bytes()
    record["sourceBytes"] = len(source_bytes)
    record["outputBytes"] = len(output_bytes)
    record["outputSha256"] = sha256(output_bytes)
    if output_bytes == source_bytes:
        errors.append("edited output is byte-identical to unmodified source")
    try:
        with zipfile.ZipFile(output) as archive:
            bad = archive.testzip()
            if bad is not None:
                errors.append(f"output ZIP CRC/decompression failure at {bad}")
            record["zipEntries"] = len(archive.namelist())
    except Exception as exc:  # noqa: BLE001
        errors.append(f"output ZIP reopen failed: {exc}")
    try:
        additional_parts = (
            [edit["expectedAdditionalEditedPart"]]
            if edit.get("expectedAdditionalEditedPart")
            else []
        )
        raw = verify_raw_preservation(
            source, output, edit["expectedEditedPart"], edit["cell"], additional_parts
        )
        record["rawRecord"] = {
            key: raw[key]
            for key in (
                "pass",
                "untouchedLocalRecordsCompared",
                "untouchedLocalRecordsByteForByte",
                "untouchedCentralRecordsByteIdenticalExceptOffsets",
                "archiveCommentPreserved",
                "sourceZip64",
                "outputZip64",
                "zip64Preserved",
                "editedEntryValid",
                "editedEntryIssues",
                "additionalEditedParts",
                "additionalEditedPartIssues",
                "additionalEditedPartsValid",
                "worksheetOutsideEditedCellByteForByte",
                "independentZipCrcAndDecompressionPass",
            )
        }
        if not raw["pass"]:
            errors.append("independent raw-record verification failed")
        if raw["changedUntouchedLocalRecords"]:
            errors.append(
                f"untouched local records changed: {len(raw['changedUntouchedLocalRecords'])}"
            )
        if raw["changedUntouchedCentralRecords"]:
            errors.append(
                "untouched central records changed beyond allowed offsets: "
                f"{len(raw['changedUntouchedCentralRecords'])}"
            )
    except Exception as exc:  # noqa: BLE001
        errors.append(f"raw-record verification raised: {exc}")
    if sha256(source.read_bytes()) != entry["sha256"]:
        errors.append("source fixture mutated during verification")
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
        verify_entry(entry, args.fixtures_dir, args.edited_dir) for entry in accepted
    ]
    failures = [
        {"id": result["id"], "errors": result["errors"]}
        for result in results
        if result["errors"]
    ]
    report = {
        "status": "pass" if not failures else "fail",
        "editedDir": str(args.edited_dir),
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
