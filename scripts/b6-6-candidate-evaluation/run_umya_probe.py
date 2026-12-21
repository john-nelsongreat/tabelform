#!/usr/bin/env python3
"""Research-only umya-spreadsheet probe. No candidate output is ever published."""
from __future__ import annotations

import argparse
from collections import Counter
import hashlib
import json
import posixpath
import struct
import subprocess
import tempfile
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

from openpyxl import load_workbook
from openpyxl.utils.cell import coordinate_to_tuple

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "testdata" / "b6-6-corpus" / "manifest.json"
CORPUS = ROOT / ".cache" / "b6-6-corpus"
TARGETS = {
    "apache-poi-booleans-xlsx",
    "apache-poi-withtable-xlsx",
    "apache-poi-customxmlmappings-inverse-order-xlsx",
    "apache-poi-testsharedformulassetblank-xlsx",
    "apache-poi-twosheetsonehidden-xlsx",
    "closedxml-tablewithcustomtheme-xlsx",
    "closedxml-validationwithsheetreference-xlsx",
    "openxml-sdk-extlst-xlsx",
    "exceljs-formulas-xlsx",
    "exceljs-shared-string-with-escape-xlsx",
}
PROBE_VALUE = "B66-UMYA-PROBE"


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def style_signature(cell):
    return (
        cell.number_format,
        cell.font.name, cell.font.sz, cell.font.bold, cell.font.italic,
        cell.font.underline, cell.font.color.type if cell.font.color else None,
        cell.font.color.rgb if cell.font.color and cell.font.color.type == "rgb" else None,
        cell.fill.fill_type, cell.fill.fgColor.type, cell.fill.fgColor.rgb,
        cell.border.left.style, cell.border.right.style,
        cell.border.top.style, cell.border.bottom.style,
        cell.alignment.horizontal, cell.alignment.vertical,
        cell.alignment.wrap_text, cell.protection.locked, cell.protection.hidden,
    )

def data_validation_signature(ws):
    container = ws.data_validations
    rules = []
    for rule in container.dataValidation:
        rules.append((
            rule.type, rule.operator, str(rule.formula1), str(rule.formula2),
            bool(rule.allow_blank), bool(rule.showErrorMessage), bool(rule.showInputMessage),
            rule.errorTitle, rule.error, rule.promptTitle, rule.prompt,
            rule.errorStyle, rule.imeMode, bool(rule.showDropDown), str(rule.sqref),
        ))
    return (
        container.disablePrompts, container.xWindow, container.yWindow,
        tuple(sorted(rules, key=repr)),
    )


def conditional_formatting_signature(ws):
    rules = []
    for conditional_format in ws.conditional_formatting:
        sqref = str(conditional_format.sqref)
        for rule in ws.conditional_formatting[conditional_format]:
            rules.append((sqref, ET.tostring(rule.to_tree(), encoding="unicode")))
    return tuple(sorted(rules))



def worksheet_part_for(workbook_path: Path, sheet_name: str) -> str:
    """Resolve a worksheet's real OPC part through workbook.xml relationships."""
    with zipfile.ZipFile(workbook_path) as archive:
        workbook_xml = ET.fromstring(archive.read("xl/workbook.xml"))
        rels_xml = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
    rel_ns = "http://schemas.openxmlformats.org/package/2006/relationships"
    sheet_ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    office_rel_ns = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    relationships = {item.attrib["Id"]: item.attrib["Target"] for item in rels_xml.findall(f"{{{rel_ns}}}Relationship")}
    for sheet in workbook_xml.findall(f"{{{sheet_ns}}}sheets/{{{sheet_ns}}}sheet"):
        if sheet.attrib.get("name") != sheet_name:
            continue
        rel_id = sheet.attrib.get(f"{{{office_rel_ns}}}id")
        target = relationships.get(rel_id)
        if not target:
            raise ValueError(f"worksheet relationship missing for {sheet_name}")
        if target.startswith("/"):
            return target.lstrip("/")
        return posixpath.normpath(posixpath.join("xl", target))
    raise ValueError(f"worksheet not found in workbook.xml: {sheet_name}")


def compare_semantics(source_path: Path, output_path: Path, sheet_name: str, target: str):
    source = load_workbook(source_path, data_only=False, read_only=False, keep_links=True)
    output = load_workbook(output_path, data_only=False, read_only=False, keep_links=True)
    errors = []
    if source.sheetnames != output.sheetnames:
        errors.append("worksheet names/order changed")
    for name in source.sheetnames:
        if name not in output.sheetnames:
            continue
        left, right = source[name], output[name]
        if left.sheet_state != right.sheet_state:
            errors.append(f"{name}: visibility changed")
        if list(map(str, left.merged_cells.ranges)) != list(map(str, right.merged_cells.ranges)):
            errors.append(f"{name}: merged ranges changed")
        if set(left.tables) != set(right.tables):
            errors.append(f"{name}: table names changed")
        for table_name in left.tables:
            if table_name in right.tables and left.tables[table_name].ref != right.tables[table_name].ref:
                errors.append(f"{name}: table {table_name} range changed")
        if left.auto_filter.ref != right.auto_filter.ref:
            errors.append(f"{name}: auto-filter changed")
        if left.freeze_panes != right.freeze_panes:
            errors.append(f"{name}: freeze panes changed")
        if data_validation_signature(left) != data_validation_signature(right):
            errors.append(f"{name}: data-validation rules changed")
        if conditional_formatting_signature(left) != conditional_formatting_signature(right):
            errors.append(f"{name}: conditional-formatting rules changed")
        coords = set(left._cells) | set(right._cells)
        for coord in coords:
            a, b = left._cells.get(coord), right._cells.get(coord)
            if a is None or b is None:
                if name == sheet_name and coord == coordinate_to_tuple(target):
                    continue
                errors.append(f"{name}: cell coordinate inventory changed at {coord}")
                continue
            address = a.coordinate
            if not (name == sheet_name and address == target) and a.value != b.value:
                errors.append(f"{name}!{address}: value/formula changed")
            if style_signature(a) != style_signature(b):
                errors.append(f"{name}!{address}: style changed")
            ah = a.hyperlink.target if a.hyperlink else None
            bh = b.hyperlink.target if b.hyperlink else None
            if ah != bh:
                errors.append(f"{name}!{address}: hyperlink changed")
            ac = a.comment.text if a.comment else None
            bc = b.comment.text if b.comment else None
            if ac != bc:
                errors.append(f"{name}!{address}: comment changed")
    source_target = source[sheet_name][target]
    target_cell = output[sheet_name][target]
    if target_cell.value != PROBE_VALUE:
        errors.append("requested target value missing after reopen")
    if style_signature(source_target) != style_signature(target_cell):
        errors.append("requested target cell style changed")
    source.close()
    output.close()
    return errors


def zip_record_fingerprints(path: Path, edited_part: str):
    """Fingerprint untouched local ZIP records and central metadata, preserving duplicate counts."""
    records = Counter()
    duplicate_names = []
    with zipfile.ZipFile(path) as archive, path.open("rb") as raw:
        archive_comment = archive.comment.hex()
        infos = archive.infolist()
        counts = Counter(info.filename for info in infos)
        duplicate_names = sorted(name for name, count in counts.items() if count > 1)
        for info in infos:
            if info.filename == edited_part:
                continue
            raw.seek(info.header_offset)
            local_fixed = raw.read(30)
            if len(local_fixed) != 30 or local_fixed[:4] != b"PK\x03\x04":
                raise ValueError(f"invalid local ZIP header for {info.filename}")
            filename_len, extra_len = struct.unpack_from("<HH", local_fixed, 26)
            local_name_and_extra = raw.read(filename_len + extra_len)
            compressed_payload = raw.read(info.compress_size)
            local_extra = local_name_and_extra[filename_len:]
            cursor = 0
            zip64_local = info.file_size > 0xFFFFFFFF or info.compress_size > 0xFFFFFFFF
            while cursor + 4 <= len(local_extra):
                field_id, field_size = struct.unpack_from("<HH", local_extra, cursor)
                cursor += 4
                if field_id == 0x0001:
                    zip64_local = True
                cursor += field_size
            descriptor = b""
            if info.flag_bits & 0x08:
                descriptor_head = raw.read(4)
                if descriptor_head == b"PK\x07\x08":
                    descriptor = descriptor_head + raw.read(20 if zip64_local else 12)
                else:
                    descriptor = descriptor_head + raw.read(16 if zip64_local else 8)
            metadata = {
                "filename": info.filename,
                "crc": info.CRC,
                "compress_type": info.compress_type,
                "flag_bits": info.flag_bits,
                "compress_size": info.compress_size,
                "file_size": info.file_size,
                "date_time": info.date_time,
                "central_extra": info.extra.hex(),
                "comment": info.comment.hex(),
                "create_system": info.create_system,
                "create_version": info.create_version,
                "extract_version": info.extract_version,
                "internal_attr": info.internal_attr,
                "external_attr": info.external_attr,
                "volume": info.volume,
            }
            payload = local_fixed + local_name_and_extra + compressed_payload + descriptor
            fingerprint = hashlib.sha256(payload + json.dumps(metadata, sort_keys=True).encode()).hexdigest()
            records[(info.filename, fingerprint)] += 1
    return records, duplicate_names, archive_comment


def compare_package_parts(source_path: Path, output_path: Path, edited_part: str):
    with zipfile.ZipFile(source_path) as source, zipfile.ZipFile(output_path) as output:
        left = {info.filename: digest(source.read(info)) for info in source.infolist()}
        right = {info.filename: digest(output.read(info)) for info in output.infolist()}
    names_left, names_right = set(left), set(right)
    common_untouched = (names_left & names_right) - {edited_part}
    unchanged = sorted(name for name in common_untouched if left[name] == right[name])
    changed = sorted(name for name in common_untouched if left[name] != right[name])
    missing = sorted(names_left - names_right)
    added = sorted(names_right - names_left)
    source_records, source_duplicates, source_archive_comment = zip_record_fingerprints(source_path, edited_part)
    output_records, output_duplicates, output_archive_comment = zip_record_fingerprints(output_path, edited_part)
    missing_records = sorted(name for name, fingerprint in source_records - output_records)
    added_records = sorted(name for name, fingerprint in output_records - source_records)
    changed_records = sorted(set(missing_records) & set(added_records))
    duplicate_names = sorted(set(source_duplicates) | set(output_duplicates))
    archive_comment_pass = source_archive_comment == output_archive_comment
    raw_record_pass = not missing_records and not added_records and not duplicate_names and archive_comment_pass
    return {
        "sourcePartCount": len(names_left),
        "outputPartCount": len(names_right),
        "missingParts": missing,
        "addedParts": added,
        "unchangedUntouchedParts": len(unchanged),
        "changedUntouchedParts": changed,
        "comparedUntouchedParts": len(common_untouched),
        "missingUntouchedZipRecords": missing_records,
        "addedUntouchedZipRecords": added_records,
        "changedUntouchedZipRecords": changed_records,
        "duplicateZipEntryNames": duplicate_names,
        "archiveCommentPass": archive_comment_pass,
        "rawUntouchedZipRecordPass": raw_record_pass,
        "editedWorksheetPart": edited_part,
        "packagePreservationPass": not missing and not added and not changed and raw_record_pass,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--candidate", required=True)
    parser.add_argument("--report", required=True)
    args = parser.parse_args()
    candidate = Path(args.candidate)
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    results = []
    with tempfile.TemporaryDirectory(prefix="b66-umya-") as temporary:
        temp = Path(temporary)
        for entry in manifest["files"]:
            if entry["id"] not in TARGETS:
                continue
            record = {"id": entry["id"], "classification": entry["classification"]}
            source_path = CORPUS / entry["path"]
            if entry["classification"] == "quarantine":
                record["outcome"] = "quarantined-not-opened"
                results.append(record)
                continue
            try:
                source_wb = load_workbook(source_path, data_only=False, read_only=False, keep_links=True)
                visible = [ws for ws in source_wb.worksheets if ws.sheet_state == "visible"]
                if not visible:
                    record["outcome"] = "no-visible-worksheet"
                    source_wb.close()
                    results.append(record)
                    continue
                sheet = visible[0]
                sheet_name = sheet.title
                edited_part = worksheet_part_for(source_path, sheet_name)
                source_wb.close()
            except Exception as error:
                record.update(outcome="independent-source-open-failed", error=repr(error))
                results.append(record)
                continue

            output_path = temp / f"{entry['id']}.xlsx"
            try:
                completed = subprocess.run(
                    [str(candidate), "edit", str(source_path), str(output_path), sheet_name, "A2", PROBE_VALUE],
                    capture_output=True, text=True, timeout=180, check=False,
                )
                record["candidateExit"] = completed.returncode
                if completed.returncode != 0 or not output_path.is_file():
                    record.update(outcome="candidate-refused-or-failed", error=(completed.stderr or completed.stdout)[-1200:])
                    results.append(record)
                    continue
                try:
                    record["semanticErrors"] = compare_semantics(source_path, output_path, sheet_name, "A2")
                    record["packageParts"] = compare_package_parts(source_path, output_path, edited_part)
                    if record["semanticErrors"]:
                        record["outcome"] = "semantic-difference"
                    elif record["packageParts"]["packagePreservationPass"]:
                        record["outcome"] = "independent-reopen-semantic-and-package-pass"
                    else:
                        record["outcome"] = "independent-reopen-semantic-pass-package-drift"
                except Exception as error:
                    record.update(outcome="independent-reopen-failed", error=repr(error))
            except subprocess.TimeoutExpired:
                record["outcome"] = "candidate-timeout"
            results.append(record)

    summary = {}
    for result in results:
        summary[result["outcome"]] = summary.get(result["outcome"], 0) + 1
    report = {
        "status": "complete",
        "candidate": "umya-spreadsheet 3.1.1",
        "target": "A2 on first visible worksheet",
        "selectedFixtures": sorted(TARGETS),
        "summary": summary,
        "results": results,
        "warning": "Exploratory scratch evidence only. Semantic reopen success is not package-preservation acceptance; package drift is reported separately. This is not production acceptance or an exhaustive Excel compatibility claim.",
    }
    Path(args.report).write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({"status": report["status"], "summary": summary, "report": args.report}, indent=2))


if __name__ == "__main__":
    main()
