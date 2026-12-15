#!/usr/bin/env python3
"""Compare raw ZIP local records and worksheet XML outside one edited cell."""
from __future__ import annotations

import argparse
import json
import re
import struct
import zipfile
from pathlib import Path


def local_record(data: bytes, info: zipfile.ZipInfo) -> bytes:
    offset = info.header_offset
    if data[offset:offset + 4] != b"PK\\x03\\x04":
        raise ValueError(f"invalid local header for {info.filename}")
    fields = struct.unpack_from("<IHHHHHIIIHH", data, offset)
    _, version, flags, _, _, _, _, _, _, name_len, extra_len = fields
    end = offset + 30 + name_len + extra_len + info.compress_size
    if flags & 0x08:
        zip64_descriptor = version >= 45 and (
            info.compress_size > 0xFFFFFFFF or info.file_size > 0xFFFFFFFF
        )
        if data[end:end + 4] == b"PK\\x07\\x08":
            end += 24 if zip64_descriptor else 16
        else:
            end += 20 if zip64_descriptor else 12
    return data[offset:end]


def remove_cell(xml: bytes, cell_ref: str) -> bytes:
    escaped = re.escape(cell_ref.encode())
    pattern = re.compile(
        rb"<c\\b(?=[^>]*\\br=\"" + escaped + rb"\")[^>]*(?:/>|>.*?</c>)",
        re.DOTALL,
    )
    match = pattern.search(xml)
    if match is None:
        raise ValueError(f"cell {cell_ref} not found in worksheet XML")
    return xml[:match.start()] + xml[match.end():]


def verify(source: Path, output: Path, edited_part: str, cell_ref: str) -> dict:
    source_bytes = source.read_bytes()
    output_bytes = output.read_bytes()
    with zipfile.ZipFile(source) as source_zip, zipfile.ZipFile(output) as output_zip:
        source_infos = {info.filename: info for info in source_zip.infolist()}
        output_infos = {info.filename: info for info in output_zip.infolist()}
        missing = sorted(set(source_infos) - set(output_infos))
        added = sorted(set(output_infos) - set(source_infos))
        same_records = []
        changed_records = []
        for name, info in source_infos.items():
            if name == edited_part or name not in output_infos:
                continue
            if local_record(source_bytes, info) == local_record(output_bytes, output_infos[name]):
                same_records.append(name)
            else:
                changed_records.append(name)
        source_sheet = source_zip.read(edited_part)
        output_sheet = output_zip.read(edited_part)
        worksheet_outside_cell = remove_cell(source_sheet, cell_ref) == remove_cell(output_sheet, cell_ref)
        report = {
            "source": str(source),
            "output": str(output),
            "sourceEntries": len(source_infos),
            "outputEntries": len(output_infos),
            "missingEntries": missing,
            "addedEntries": added,
            "untouchedLocalRecordsByteForByte": len(same_records),
            "untouchedLocalRecordsCompared": len(source_infos) - (1 if edited_part in source_infos else 0),
            "changedUntouchedLocalRecords": changed_records,
            "worksheetOutsideEditedCellByteForByte": worksheet_outside_cell,
            "editedWorksheetPart": edited_part,
            "editedCell": cell_ref,
            "pass": not missing and not added and not changed_records and worksheet_outside_cell,
        }
        return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--edited-part", default="xl/worksheets/sheet1.xml")
    parser.add_argument("--cell", default="B2")
    args = parser.parse_args()
    print(json.dumps(verify(args.source, args.output, args.edited_part, args.cell), indent=2))
