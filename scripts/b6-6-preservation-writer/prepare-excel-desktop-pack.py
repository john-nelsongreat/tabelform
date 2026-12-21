#!/usr/bin/env python3
"""Build a reproducible owner-side Microsoft Excel desktop verification pack."""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
from pathlib import Path
from typing import Any

EXPECTED_VALUE = "Tabelform corpus preserve probe"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--corpus-dir", type=Path, required=True)
    parser.add_argument("--probe-dir", type=Path, required=True)
    parser.add_argument("--openpyxl-report", type=Path, required=True)
    parser.add_argument("--libreoffice-report", type=Path, required=True)
    parser.add_argument("--script", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--expected-accepted", type=int, default=18, help="minimum accepted A1 outputs required; the pack includes every accepted output")
    args = parser.parse_args()

    manifest = load(args.manifest)
    corpus_report = load(args.probe_dir / "report.json")
    openpyxl_report = load(args.openpyxl_report)
    libreoffice_report = load(args.libreoffice_report)
    if corpus_report.get("status") != "pass":
        raise SystemExit("A1 corpus report is not passing")
    if openpyxl_report.get("status") != "pass":
        raise SystemExit("OpenPyXL public-corpus report is not passing")
    if libreoffice_report.get("status") != "pass":
        raise SystemExit("LibreOffice public-corpus report is not passing")

    accepted = [
        item for item in corpus_report.get("results", [])
        if item.get("outcome") == "edit-preserved"
    ]
    expected = args.expected_accepted
    accepted_count = len(accepted)
    if accepted_count < expected:
        raise SystemExit(
            f"expected at least {expected} accepted A1 outputs for this desktop pack, got {accepted_count}"
        )
    if openpyxl_report.get("acceptedPublicWorkbooksVerified") != accepted_count:
        raise SystemExit("OpenPyXL verification count does not match accepted corpus count")
    if libreoffice_report.get("acceptedPublicWorkbooksVerified") != accepted_count:
        raise SystemExit("LibreOffice verification count does not match accepted corpus count")
    if libreoffice_report.get("acceptedPublicWorkbooksSkipped") != 0:
        raise SystemExit("LibreOffice reported skips; refusing to prepare a complete desktop pack")

    manifest_by_id = {item["id"]: item for item in manifest.get("files", [])}
    openpyxl_by_id = {item["id"]: item for item in openpyxl_report.get("results", [])}
    libreoffice_by_id = {item["id"]: item for item in libreoffice_report.get("results", [])}

    source_dir = args.output_dir / "source"
    output_dir = args.output_dir / "output"
    source_dir.mkdir(parents=True, exist_ok=True)
    output_dir.mkdir(parents=True, exist_ok=True)
    pack_entries = []

    for record in accepted:
        identifier = record["id"]
        source_entry = manifest_by_id.get(identifier)
        openpyxl_entry = openpyxl_by_id.get(identifier)
        libreoffice_entry = libreoffice_by_id.get(identifier)
        if source_entry is None or openpyxl_entry is None or libreoffice_entry is None:
            raise SystemExit(f"{identifier}: missing source or independent-oracle record")
        if openpyxl_entry.get("errors"):
            raise SystemExit(f"{identifier}: OpenPyXL reported errors")
        if not openpyxl_entry.get("outputSha256"):
            raise SystemExit(f"{identifier}: OpenPyXL report is missing the output hash")
        if libreoffice_entry.get("status") != "verified":
            raise SystemExit(f"{identifier}: LibreOffice did not verify this output")

        source = args.corpus_dir / source_entry["path"]
        output = args.probe_dir / "edited" / f"{identifier}.xlsx"
        if not source.is_file() or sha256(source) != source_entry["sha256"]:
            raise SystemExit(f"{identifier}: pinned source missing or hash mismatch")
        if not output.is_file():
            raise SystemExit(f"{identifier}: accepted writer output missing")

        source_name = f"{identifier}.source.xlsx"
        output_name = f"{identifier}.edited.xlsx"
        source_copy = source_dir / source_name
        output_copy = output_dir / output_name
        shutil.copy2(source, source_copy)
        shutil.copy2(output, output_copy)
        source_hash = sha256(source_copy)
        output_hash = sha256(output_copy)
        if source_hash != source_entry["sha256"]:
            raise SystemExit(f"{identifier}: copied source hash mismatch")
        if output_hash != openpyxl_entry.get("outputSha256"):
            raise SystemExit(f"{identifier}: copied output hash differs from OpenPyXL evidence")

        pack_entries.append({
            "id": identifier,
            "sourceFile": f"source/{source_name}",
            "outputFile": f"output/{output_name}",
            "sourceSha256": source_hash,
            "outputSha256": output_hash,
            "sourceBytes": source_copy.stat().st_size,
            "outputBytes": output_copy.stat().st_size,
            "sheet": record["edit"]["sheet"],
            "cell": record["edit"]["cell"],
            "expectedValue": EXPECTED_VALUE,
            "sourceTargetCellPresent": openpyxl_entry.get("sourceTargetCellPresent"),
            "license": source_entry.get("license"),
            "repository": source_entry.get("repository"),
            "commit": source_entry.get("commit"),
            "upstreamPath": source_entry.get("upstreamPath"),
            "openpyxl": {
                "version": openpyxl_report.get("openpyxlVersion"),
                "status": "verified" if not openpyxl_entry.get("errors") else "failed",
            },
            "libreOffice": {
                "version": libreoffice_report.get("libreOfficeVersion"),
                "status": libreoffice_entry.get("status"),
            },
        })

    result_manifest = {
        "title": "Tabelform B6.6 Microsoft Excel desktop revalidation pack",
        "createdFrom": {
            "corpusManifest": "testdata/b6-6-corpus/manifest.json",
            "acceptedA1Candidates": len(pack_entries),
            "openpyxlVersion": openpyxl_report.get("openpyxlVersion"),
            "libreOfficeVersion": libreoffice_report.get("libreOfficeVersion"),
            "note": "This pack contains every A1 candidate accepted by the current writer and independently reopened by both oracles. Targets intersecting pivot-cache sources, pivot outputs, Excel table header rows, or unverified one-cell chart anchors are refused until their dependent workbook metadata is safely updated and independently verified.",
        },
        "expectedValue": EXPECTED_VALUE,
        "workbooks": pack_entries,
    }
    (args.output_dir / "manifest.json").write_text(
        json.dumps(result_manifest, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    shutil.copy2(args.script, args.output_dir / "verify-excel-desktop.ps1")
    readme = (
        "# B6.6 Microsoft Excel desktop revalidation pack\n\n"
        "This pack contains every A1 public-corpus source/output pair accepted by the current B6.6 writer. The exact count is recorded in manifest.json. "
        "Every pair has already passed OpenPyXL 3.1.5 and LibreOffice 24.2.7.2 reopen checks. "
        "This is for the separate owner-controlled Microsoft Excel desktop check; Excel verification has not yet happened.\n\n"
        "## Run on Windows with desktop Excel installed\n\n"
        "Open PowerShell in this directory and run:\n\n"
        "    Set-ExecutionPolicy -Scope Process Bypass\n"
        "    .\\verify-excel-desktop.ps1 -PackDirectory . -Interactive\n\n"
        "The script records Excel version/build/OS, checks source and output hashes, opens the original and edited files in Excel, "
        "checks worksheet names/visibility and the edited cell value, saves an Excel round-trip copy without overwriting either supplied file, "
        "reopens that copy, and asks for owner confirmation that no repair/recovery warning or unexpected visual change appeared.\n\n"
        "Review every workbook. If Excel displays a repair/recovery dialog, do not accept it as a pass; record the workbook ID and stop that sample. "
        "The script writes results/excel-desktop-report.json and round-trip copies under results/roundtrip/.\n\n"
        "Do not edit the supplied source/ or output/ files. This is a desktop interoperability check, not approval to enable production write-back. "
        "Targets that intersect pivot-cache source ranges, pivot-table output ranges, or Excel table header rows are refused. Edits to chart objects represented by one-cell chart anchors are also refused; two-cell chart anchors remain eligible when all other checks pass. A workbook may contain a pivot table and still appear in this pack when its edited target is proven unrelated to every pivot dependency.\n"
    )
    (args.output_dir / "README.md").write_text(readme, encoding="utf-8")
    print(json.dumps({
        "status": "pass",
        "workbooks": len(pack_entries),
        "outputDir": str(args.output_dir),
    }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
