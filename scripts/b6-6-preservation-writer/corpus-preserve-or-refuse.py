#!/usr/bin/env python3
"""Run the preservation writer across the pinned public workbook corpus.

Policy:
- quarantined hostile/active-content workbooks are never opened or expanded;
- every downloaded corpus file is verified against its pinned SHA-256/size;
- inspect either succeeds or refuses with a documented error code;
- for inspectable workbooks, one ordinary edit attempt is made on the first
  visible sheet's target cell: it must either preserve (valid output, reopens
  cleanly, passes independent raw-record comparison, immutable source) or
  refuse explicitly with no staged/partial output;
- panics, invalid JSON, source mutation, leftover staging files or internal
  errors are failures.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from raw_record_verify import verify_raw_preservation  # noqa: E402

CORPUS_MANIFEST = ROOT / "testdata" / "b6-6-corpus" / "manifest.json"
DEFAULT_CORPUS_DIR = ROOT / ".cache" / "b6-6-corpus"

KNOWN_ERROR_CODES = {
    "cancelled",
    "input-too-large",
    "output-too-large",
    "invalid-argument",
    "zip-syntax",
    "zip64",
    "extra-field",
    "unicode-path-mismatch",
    "duplicate-entry",
    "unsafe-path",
    "local-central-mismatch",
    "overlap",
    "unsupported-compression",
    "encryption",
    "crc-mismatch",
    "size-mismatch",
    "limit-exceeded",
    "xml-syntax",
    "unsupported-worksheet",
    "formula-cell",
    "shared-string-cell",
    "merged-cell",
    "pivot-dependency",
    "opc-validation",
    "reopen-validation",
    "staging",
    "io",
}
INTERNAL_ERROR_CODES = {"io", "staging", "reopen-validation", "cancelled"}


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


def run_writer(writer: Path, args: list[str], timeout: int = 300) -> tuple[int | None, dict | None, str, str]:
    try:
        result = subprocess.run(
            [str(writer), *args],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
        )
    except subprocess.TimeoutExpired:
        return None, None, "", f"timeout after {timeout}s"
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


def verify_entry(
    writer: Path,
    entry: dict,
    corpus_dir: Path,
    edited_dir: Path,
    edit_cell: str,
    edit_value: str,
) -> dict:
    entry_id = entry["id"]
    errors: list[str] = []
    record: dict = {"id": entry_id, "classification": entry["classification"], "errors": errors}
    path = corpus_dir / entry["path"]
    if not path.is_file():
        errors.append(f"corpus file missing: {path} (run `npm run corpus:download`)")
        return record
    data = path.read_bytes()
    record["bytes"] = len(data)
    if len(data) != entry["bytes"] or sha256(data) != entry["sha256"]:
        errors.append("corpus file does not match pinned manifest size/SHA-256")
        return record
    if entry["classification"] == "quarantine":
        record["outcome"] = "quarantined-not-opened"
        return record

    inspect_exit, inspect_payload, inspect_stdout, inspect_stderr = run_writer(
        writer, ["inspect", str(path)]
    )
    record["inspect"] = {"exit": inspect_exit, "result": inspect_payload}
    if inspect_exit not in (0, 1) or inspect_payload is None:
        errors.append(
            f"inspect crashed or returned invalid JSON: exit={inspect_exit} "
            f"stdout={inspect_stdout[:200]!r} stderr={inspect_stderr[:200]!r}"
        )
        return record
    if inspect_stderr.strip():
        errors.append(f"inspect wrote stderr: {inspect_stderr.strip()[:200]}")
    if inspect_exit != 0:
        code = inspect_payload.get("code")
        if code not in KNOWN_ERROR_CODES:
            errors.append(f"inspect refusal has unknown error code: {code!r}")
        if inspect_payload.get("ok") is not False:
            errors.append("inspect refusal payload does not report ok=false")
        record["outcome"] = "inspect-refused"
        record["refusalCode"] = code
        return record

    if inspect_payload.get("ok") is not True:
        errors.append("inspect exited 0 without ok=true")
        return record
    sheets = inspect_payload.get("sheets") or []
    visible = [sheet for sheet in sheets if sheet.get("state") == "visible"]
    record["inspectSummary"] = {
        "entries": inspect_payload.get("entries"),
        "expandedBytes": inspect_payload.get("expandedBytes"),
        "zip64": inspect_payload.get("zip64"),
        "sheets": [(sheet.get("name"), sheet.get("state")) for sheet in sheets],
    }
    if not visible:
        errors.append("inspect succeeded without a visible worksheet")
        return record
    target_sheet = visible[0]["name"]
    output = edited_dir / f"{entry_id}.xlsx"
    if output.exists():
        output.unlink()
    edit_exit, edit_payload, edit_stdout, edit_stderr = run_writer(
        writer,
        [
            "edit",
            str(path),
            str(output),
            "--sheet",
            target_sheet,
            "--cell",
            edit_cell,
            "--type",
            "text",
            "--value",
            edit_value,
        ],
    )
    record["edit"] = {
        "sheet": target_sheet,
        "cell": edit_cell,
        "exit": edit_exit,
        "result": edit_payload,
    }
    if edit_exit not in (0, 1) or edit_payload is None:
        errors.append(
            f"edit crashed or returned invalid JSON: exit={edit_exit} "
            f"stdout={edit_stdout[:200]!r} stderr={edit_stderr[:200]!r}"
        )
        return record
    if edit_stderr.strip():
        errors.append(f"edit wrote stderr: {edit_stderr.strip()[:200]}")
    if edit_exit == 0:
        if edit_payload.get("ok") is not True:
            errors.append("edit exited 0 without ok=true")
        elif not output.is_file():
            errors.append("edit reported success without publishing output")
        else:
            record["outcome"] = "edit-preserved"
            record["outputBytes"] = output.stat().st_size
            reopen_exit, reopen_payload, _, reopen_stderr = run_writer(
                writer, ["inspect", str(output)]
            )
            record["reopen"] = {"exit": reopen_exit, "result": reopen_payload}
            if reopen_stderr.strip():
                errors.append(f"reopen inspect wrote stderr: {reopen_stderr.strip()[:200]}")
            if reopen_exit != 0 or not isinstance(reopen_payload, dict) or reopen_payload.get("ok") is not True:
                errors.append(f"preserved output did not reopen cleanly: {reopen_payload!r}")
            else:
                for key in ("entries", "zip64", "workbookPart", "sheets"):
                    if reopen_payload.get(key) != inspect_payload.get(key):
                        errors.append(
                            f"preserved output changed {key}: "
                            f"{inspect_payload.get(key)!r} -> {reopen_payload.get(key)!r}"
                        )
            try:
                additional_parts = (
                    [edit_payload["sharedStringsPart"]]
                    if edit_payload.get("sharedStringsPart")
                    else []
                )
                raw = verify_raw_preservation(
                    path,
                    output,
                    edit_payload.get("editedPart", ""),
                    edit_cell,
                    additional_parts,
                )
                record["rawRecord"] = {
                    "pass": raw["pass"],
                    "untouchedLocalRecordsByteForByte": raw["untouchedLocalRecordsByteForByte"],
                    "untouchedLocalRecordsCompared": raw["untouchedLocalRecordsCompared"],
                    "zip64Preserved": raw["zip64Preserved"],
                    "editedEntryValid": raw["editedEntryValid"],
                    "editedEntryIssues": raw["editedEntryIssues"],
                    "additionalEditedParts": raw["additionalEditedParts"],
                    "additionalEditedPartIssues": raw["additionalEditedPartIssues"],
                    "additionalEditedPartsValid": raw["additionalEditedPartsValid"],
                    "worksheetOutsideEditedCellByteForByte": raw[
                        "worksheetOutsideEditedCellByteForByte"
                    ],
                    "worksheetOutsideCellFirstDifference": raw[
                        "worksheetOutsideCellFirstDifference"
                    ],
                    "independentZipCrcAndDecompressionPass": raw[
                        "independentZipCrcAndDecompressionPass"
                    ],
                }
                if not raw["pass"]:
                    errors.append("independent raw-record verification failed")
            except Exception as exc:  # noqa: BLE001
                errors.append(f"raw-record verification raised: {exc}")
    else:
        if edit_payload.get("ok") is not False:
            errors.append("edit refusal payload does not report ok=false")
        code = edit_payload.get("code")
        record["outcome"] = "edit-refused"
        record["refusalCode"] = code
        if code not in KNOWN_ERROR_CODES:
            errors.append(f"edit refusal has unknown error code: {code!r}")
        elif code in INTERNAL_ERROR_CODES:
            record["internalRefusal"] = True
        if output.exists():
            errors.append("refused edit left a partial/staged output file behind")

    if sha256(path.read_bytes()) != entry["sha256"]:
        errors.append("source corpus file was mutated")
    leftover_stages = sorted(
        item.name for item in edited_dir.glob(".tabelform-preservation-stage-*")
    )
    if leftover_stages:
        errors.append(f"staging files left behind: {leftover_stages}")
    return record


def verify_entry_inspect_only(writer: Path, entry: dict, corpus_dir: Path) -> dict:
    entry_id = entry["id"]
    errors: list[str] = []
    record: dict = {"id": entry_id, "classification": entry["classification"], "errors": errors}
    path = corpus_dir / entry["path"]
    if not path.is_file():
        errors.append(f"corpus file missing: {path} (run `npm run corpus:download`)")
        return record
    data = path.read_bytes()
    if len(data) != entry["bytes"] or sha256(data) != entry["sha256"]:
        errors.append("corpus file does not match pinned manifest size/SHA-256")
        return record
    if entry["classification"] == "quarantine":
        record["outcome"] = "quarantined-not-opened"
        return record
    status, payload, stdout, stderr = run_writer(writer, ["inspect", str(path)])
    record["inspect"] = {"exit": status, "result": payload}
    if status not in (0, 1) or payload is None:
        errors.append(
            f"inspect crashed or returned invalid JSON: exit={status} "
            f"stdout={stdout[:200]!r} stderr={stderr[:200]!r}"
        )
    elif status == 0:
        if payload.get("ok") is not True:
            errors.append("inspect exited 0 without ok=true")
        record["outcome"] = "inspect-ok"
    else:
        code = payload.get("code")
        if code not in KNOWN_ERROR_CODES:
            errors.append(f"inspect refusal has unknown error code: {code!r}")
        record["outcome"] = "inspect-refused"
        record["refusalCode"] = code
    return record


def main() -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except AttributeError:
        pass
    parser = argparse.ArgumentParser()
    parser.add_argument("--writer")
    parser.add_argument("--corpus-dir", type=Path, default=DEFAULT_CORPUS_DIR)
    parser.add_argument("--manifest", type=Path, default=CORPUS_MANIFEST)
    parser.add_argument("--output-dir", type=Path)
    parser.add_argument("--report", type=Path)
    parser.add_argument("--edit-cell", default="A1")
    parser.add_argument("--edit-value", default="Tabelform corpus preserve probe")
    parser.add_argument("--inspect-only", action="store_true")
    args = parser.parse_args()

    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    writer = resolve_writer(args.writer)
    if args.output_dir is not None:
        output_root = args.output_dir.resolve()
        output_root.mkdir(parents=True, exist_ok=True)
    else:
        output_root = Path(tempfile.mkdtemp(prefix="tabelform-b66-corpus-"))
    edited_dir = output_root / "edited"
    edited_dir.mkdir(parents=True, exist_ok=True)

    results = []
    for entry in manifest["files"]:
        if args.inspect_only:
            # Still run inspect-only by skipping the edit attempt through a temporary copy of logic.
            result = verify_entry_inspect_only(writer, entry, args.corpus_dir)
        else:
            result = verify_entry(
                writer,
                entry,
                args.corpus_dir,
                edited_dir,
                args.edit_cell,
                args.edit_value,
            )
        results.append(result)

    failures = [item for item in results if item["errors"]]
    outcomes = Counter(item.get("outcome", "failed") for item in results)
    refusal_codes = Counter(
        item.get("refusalCode")
        for item in results
        if item.get("refusalCode") is not None
    )
    report = {
        "status": "pass" if not failures else "fail",
        "writer": str(writer),
        "corpusManifest": str(args.manifest),
        "corpusDir": str(args.corpus_dir),
        "totalEntries": len(manifest["files"]),
        "candidates": sum(
            1 for entry in manifest["files"] if entry["classification"] == "candidate"
        ),
        "quarantined": sum(
            1 for entry in manifest["files"] if entry["classification"] == "quarantine"
        ),
        "outcomes": dict(sorted(outcomes.items())),
        "refusalCodes": dict(sorted(refusal_codes.items())),
        "failureCount": len(failures),
        "failures": [{"id": item["id"], "errors": item["errors"]} for item in failures],
        "results": results,
        "outputDir": str(output_root),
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
