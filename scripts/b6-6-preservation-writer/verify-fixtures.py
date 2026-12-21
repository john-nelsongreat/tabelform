#!/usr/bin/env python3
"""Verify committed preservation-writer fixtures with the Rust CLI.

Checks:
- deterministic fixtures and manifest hashes/provenance/expected outcomes;
- inspect/edit outcomes and exact refusal error codes;
- source immutability;
- atomic staging (no output or temp stage file on refusal/failure);
- independent raw-record comparison and worksheet-span assertions for every
  accepted edit (using raw_record_verify.py, not the writer parser).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA_ROOT = ROOT / "testdata" / "b6-6-preservation-writer"
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from raw_record_verify import verify_raw_preservation  # noqa: E402


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def resolve_writer(explicit: str | None) -> Path:
    if explicit:
        path = Path(explicit)
        if not path.is_file():
            raise SystemExit(f"writer binary not found: {path}")
        return path
    suffix = ".exe" if sys.platform == "win32" else ""
    base = ROOT / "crates" / "xlsx-preservation-writer" / "target"
    for profile in ("release", "debug"):
        candidate = base / profile / f"tabelform-preservation-writer{suffix}"
        if candidate.is_file():
            return candidate
    raise SystemExit(
        "writer binary not found; build crates/xlsx-preservation-writer or pass --writer"
    )


def run_writer(writer: Path, args: list[str]) -> tuple[int, dict | None, str, str]:
    result = subprocess.run(
        [str(writer), *args], capture_output=True, text=True, encoding="utf-8"
    )
    payload = None
    for line in reversed(result.stdout.splitlines()):
        line = line.strip()
        if not line:
            continue
        try:
            parsed = json.loads(line)
        except json.JSONDecodeError:
            break
        if isinstance(parsed, dict):
            payload = parsed
        break
    return result.returncode, payload, result.stdout, result.stderr


def check_manifest(manifest: dict, fixture_root: Path) -> list[str]:
    errors: list[str] = []
    if manifest.get("schemaVersion") != 1:
        errors.append(f"unexpected manifest schemaVersion: {manifest.get('schemaVersion')}")
    fixtures = manifest.get("fixtures")
    if not isinstance(fixtures, list) or not fixtures:
        return ["manifest has no fixtures list"]
    if manifest.get("fixtureCount") != len(fixtures):
        errors.append("manifest fixtureCount does not match fixtures length")
    if manifest.get("totalBytes") != sum(item.get("bytes", 0) for item in fixtures):
        errors.append("manifest totalBytes does not match fixture sizes")
    if not isinstance(manifest.get("provenance"), str) or not manifest["provenance"].strip():
        errors.append("manifest provenance is missing")
    if not isinstance(manifest.get("license"), str) or not manifest["license"].strip():
        errors.append("manifest license is missing")
    seen_ids: set[str] = set()
    seen_paths: set[str] = set()
    listed_files: set[str] = set()
    for item in fixtures:
        fixture_id = item.get("id", "<missing>")
        if fixture_id in seen_ids:
            errors.append(f"duplicate fixture id: {fixture_id}")
        seen_ids.add(fixture_id)
        rel_path = item.get("path", "")
        if rel_path in seen_paths:
            errors.append(f"duplicate fixture path: {rel_path}")
        seen_paths.add(rel_path)
        for field in ("provenance", "license"):
            value = item.get(field)
            if not isinstance(value, str) or not value.strip():
                errors.append(f"{fixture_id}: missing {field}")
        features = item.get("features")
        if not isinstance(features, list) or not features:
            errors.append(f"{fixture_id}: missing feature coverage list")
        expected_inspection = item.get("expectedInspection")
        if expected_inspection not in ("inspect", "refuse"):
            errors.append(f"{fixture_id}: invalid expectedInspection {expected_inspection!r}")
        edit = item.get("edit")
        if not isinstance(edit, dict):
            errors.append(f"{fixture_id}: missing edit expectations")
            continue
        if edit.get("outcome") not in ("accept", "refuse"):
            errors.append(f"{fixture_id}: invalid edit outcome {edit.get('outcome')!r}")
        for key in ("sheet", "cell", "valueType", "value"):
            if not isinstance(edit.get(key), str):
                errors.append(f"{fixture_id}: edit.{key} must be a string")
        if expected_inspection == "refuse":
            if not item.get("expectedInspectionError"):
                errors.append(f"{fixture_id}: refusal lacks expectedInspectionError")
            if edit.get("outcome") != "refuse":
                errors.append(f"{fixture_id}: inspect refusal must also expect edit refusal")
        if edit.get("outcome") == "refuse":
            if not edit.get("expectedErrorCode"):
                errors.append(f"{fixture_id}: edit refusal lacks expectedErrorCode")
        if edit.get("outcome") == "accept":
            if not edit.get("expectedEditedPart"):
                errors.append(f"{fixture_id}: accepted edit lacks expectedEditedPart")
            if expected_inspection != "inspect":
                errors.append(f"{fixture_id}: accepted edit must be inspectable")
        path = DATA_ROOT / rel_path
        if not path.is_file():
            errors.append(f"{fixture_id}: fixture file missing: {rel_path}")
            continue
        listed_files.add(path.name)
        raw = path.read_bytes()
        if len(raw) != item.get("bytes"):
            errors.append(
                f"{fixture_id}: size {len(raw)} != manifest {item.get('bytes')}"
            )
        if sha256(raw) != item.get("sha256"):
            errors.append(f"{fixture_id}: sha256 mismatch")
    actual_files = {p.name for p in fixture_root.glob("*.xlsx")}
    if actual_files != listed_files:
        errors.append(
            "fixture directory file set differs from manifest: "
            f"extra={sorted(actual_files - listed_files)} missing={sorted(listed_files - actual_files)}"
        )
    return errors


def verify_fixture(
    writer: Path,
    manifest: dict,
    entry: dict,
    edited_dir: Path,
) -> dict:
    fixture_id = entry["id"]
    source = DATA_ROOT / entry["path"]
    source_bytes = source.read_bytes()
    source_hash_before = sha256(source_bytes)
    errors: list[str] = []
    record: dict = {"id": fixture_id, "errors": errors}

    if source_hash_before != entry["sha256"]:
        errors.append("source hash differs from manifest before run")
        return record

    inspect_status, inspect_payload, inspect_stdout, inspect_stderr = run_writer(
        writer, ["inspect", str(source)]
    )
    record["inspect"] = {"exit": inspect_status, "result": inspect_payload}
    if inspect_stderr.strip():
        errors.append(f"inspect wrote stderr: {inspect_stderr.strip()[:200]}")
    inspect_ok = (
        inspect_status == 0
        and isinstance(inspect_payload, dict)
        and inspect_payload.get("ok") is True
    )
    if entry["expectedInspection"] == "inspect":
        if not inspect_ok:
            errors.append(
                f"inspect expected success, got exit={inspect_status} payload={inspect_payload!r}"
            )
        else:
            if source_bytes == b"" or inspect_payload.get("entries", 0) < 1:
                errors.append("inspect reported no entries")
            if "expectedZip64" in entry and inspect_payload.get("zip64") != entry["expectedZip64"]:
                errors.append(
                    f"zip64 flag {inspect_payload.get('zip64')!r} != {entry['expectedZip64']!r}"
                )
            expected_comment = "archive-comment" in entry["features"]
            if bool(inspect_payload.get("archiveCommentPresent")) != expected_comment:
                errors.append(
                    f"archiveCommentPresent={inspect_payload.get('archiveCommentPresent')!r} "
                    f"expected {expected_comment}"
                )
            if entry["edit"]["outcome"] == "accept":
                sheet_names = [sheet.get("name") for sheet in inspect_payload.get("sheets", [])]
                if entry["edit"]["sheet"] not in sheet_names:
                    errors.append(
                        f"edit sheet {entry['edit']['sheet']!r} not in inspected sheets {sheet_names!r}"
                    )
    else:
        if inspect_status == 0 or inspect_ok:
            errors.append(f"inspect expected refusal, got exit={inspect_status} payload={inspect_payload!r}")
        elif not isinstance(inspect_payload, dict):
            errors.append(f"inspect refusal output is not JSON: {inspect_stdout[:200]!r}")
        elif inspect_payload.get("code") != entry["expectedInspectionError"]:
            errors.append(
                f"inspect refusal code {inspect_payload.get('code')!r} != {entry['expectedInspectionError']!r}"
            )

    edit = entry["edit"]
    output = edited_dir / f"{fixture_id}.xlsx"
    if output.exists():
        output.unlink()
    edit_args = [
        "edit",
        str(source),
        str(output),
        "--sheet",
        edit["sheet"],
        "--cell",
        edit["cell"],
        "--type",
        edit["valueType"],
        "--value",
        edit["value"],
    ]
    edit_status, edit_payload, edit_stdout, edit_stderr = run_writer(writer, edit_args)
    record["edit"] = {"exit": edit_status, "result": edit_payload}
    if edit_stderr.strip():
        errors.append(f"edit wrote stderr: {edit_stderr.strip()[:200]}")
    edit_ok = (
        edit_status == 0
        and isinstance(edit_payload, dict)
        and edit_payload.get("ok") is True
    )
    if edit["outcome"] == "accept":
        if not edit_ok:
            errors.append(
                f"edit expected success, got exit={edit_status} payload={edit_payload!r}"
            )
        else:
            if not output.is_file():
                errors.append("edit reported success but output file is missing")
            else:
                expected_part = edit["expectedEditedPart"]
                expected_cell = edit["cell"].upper()
                additional_parts = (
                    [edit_payload["sharedStringsPart"]]
                    if edit_payload.get("sharedStringsPart")
                    else []
                )
                expected_untouched_records = inspect_payload.get("entries", 0) - 1 - len(additional_parts)
                checks = {
                    "sourceBytes": len(source_bytes),
                    "outputBytes": output.stat().st_size,
                    "sourceEntries": inspect_payload.get("entries"),
                    "outputEntries": inspect_payload.get("entries"),
                    "sourceZip64": inspect_payload.get("zip64"),
                    "outputZip64": inspect_payload.get("zip64"),
                    "archiveCommentPreserved": True,
                    "editedSheet": edit["sheet"],
                    "editedPart": expected_part,
                    "editedCell": expected_cell,
                    "untouchedLocalRecordsByteIdentical": expected_untouched_records,
                    "untouchedCentralRecordsPreservedExceptOffsets": inspect_payload.get(
                        "entries", 0
                    )
                    - 1
                    - len(additional_parts),
                    "editedWorksheetOutsideCellByteIdentical": True,
                }
                for key, expected in checks.items():
                    if edit_payload.get(key) != expected:
                        errors.append(
                            f"edit report {key}={edit_payload.get(key)!r} expected {expected!r}"
                        )
                reopen_status, reopen_payload, _, reopen_stderr = run_writer(
                    writer, ["inspect", str(output)]
                )
                record["reopen"] = {"exit": reopen_status, "result": reopen_payload}
                if reopen_stderr.strip():
                    errors.append(f"reopen inspect wrote stderr: {reopen_stderr.strip()[:200]}")
                if (
                    reopen_status != 0
                    or not isinstance(reopen_payload, dict)
                    or reopen_payload.get("ok") is not True
                ):
                    errors.append(f"output did not reopen cleanly: {reopen_payload!r}")
                else:
                    # expandedBytes legitimately changes by the edited cell's length delta.
                    for key in (
                        "entries",
                        "zip64",
                        "archiveCommentPresent",
                        "archiveCommentLen",
                        "workbookPart",
                        "sheets",
                    ):
                        if reopen_payload.get(key) != inspect_payload.get(key):
                            errors.append(
                                f"reopened summary {key} changed: "
                                f"{inspect_payload.get(key)!r} -> {reopen_payload.get(key)!r}"
                            )
                try:
                    raw_report = verify_raw_preservation(
                        source, output, expected_part, expected_cell, additional_parts
                    )
                    record["rawRecord"] = {
                        key: raw_report[key]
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
                    if not raw_report["pass"]:
                        errors.append(
                            "independent raw-record verification failed: "
                            + json.dumps(record["rawRecord"], ensure_ascii=False)
                        )
                except Exception as exc:  # noqa: BLE001 - reported as fixture failure
                    errors.append(f"raw-record verification raised: {exc}")
    else:
        if edit_status == 0 or edit_ok:
            errors.append(f"edit expected refusal, got exit={edit_status} payload={edit_payload!r}")
        elif not isinstance(edit_payload, dict):
            errors.append(f"edit refusal output is not JSON: {edit_stdout[:200]!r}")
        elif edit_payload.get("code") != edit["expectedErrorCode"]:
            errors.append(
                f"edit refusal code {edit_payload.get('code')!r} != {edit['expectedErrorCode']!r}"
            )
        if output.exists():
            errors.append("refused edit left an output file behind")

    leftover_stages = sorted(
        p.name for p in edited_dir.glob(".tabelform-preservation-stage-*")
    )
    if leftover_stages:
        errors.append(f"staging files left behind: {leftover_stages}")
    if sha256(source.read_bytes()) != source_hash_before:
        errors.append("source bytes changed during verification")
    return record


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--writer", help="path to tabelform-preservation-writer binary")
    parser.add_argument(
        "--output-dir",
        type=Path,
        help="directory for accepted edit outputs (default: fresh temp directory)",
    )
    parser.add_argument("--report", type=Path, help="optional JSON report path")
    args = parser.parse_args()

    manifest_path = DATA_ROOT / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    fixture_root = DATA_ROOT / "fixtures"
    errors: list[str] = []

    rebuild = subprocess.run(
        [sys.executable, str(HERE / "build-fixtures.py"), "--check"],
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    if rebuild.returncode != 0:
        errors.append(
            "deterministic fixture rebuild check failed: "
            + (rebuild.stderr.strip() or rebuild.stdout.strip())[:500]
        )
    errors.extend(check_manifest(manifest, fixture_root))

    writer = resolve_writer(args.writer)
    if args.output_dir is not None:
        output_root = args.output_dir.resolve()
        output_root.mkdir(parents=True, exist_ok=True)
    else:
        output_root = Path(tempfile.mkdtemp(prefix="tabelform-b66-fixtures-"))
    edited_dir = output_root / "edited"
    edited_dir.mkdir(parents=True, exist_ok=True)

    results = []
    if not errors:
        for entry in manifest["fixtures"]:
            results.append(verify_fixture(writer, manifest, entry, edited_dir))
    failures = [
        {"id": result["id"], "errors": result["errors"]}
        for result in results
        if result["errors"]
    ]
    if not results and not errors:
        errors.append("no fixtures verified")

    report = {
        "status": "pass" if not errors and not failures else "fail",
        "writer": str(writer),
        "manifest": str(manifest_path.relative_to(ROOT)),
        "fixtureCount": manifest["fixtureCount"],
        "acceptedEdits": sum(
            1 for entry in manifest["fixtures"] if entry["edit"]["outcome"] == "accept"
        ),
        "refusedEdits": sum(
            1 for entry in manifest["fixtures"] if entry["edit"]["outcome"] == "refuse"
        ),
        "outputDir": str(output_root),
        "manifestErrors": errors,
        "fixtureFailures": failures,
        "fixtures": results,
    }
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(
            json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )
    print(
        json.dumps(
            {key: value for key, value in report.items() if key != "fixtures"},
            indent=2,
            ensure_ascii=False,
        )
    )
    return 0 if report["status"] == "pass" else 1


if __name__ == "__main__":
    raise SystemExit(main())
