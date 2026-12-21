#!/usr/bin/env python3
"""Independently compare raw ZIP records and worksheet bytes outside one edited or inserted cell.

This verifier parses ZIP central-directory/local headers itself (including ZIP64,
independent extra fields and signed/signature-less 32/64-bit data descriptors) and
also runs Python zipfile CRC/decompression checks. It never uses the Rust writer's
parser.
"""
from __future__ import annotations

import argparse
import json
import re
import struct
import sys
import zipfile
from pathlib import Path

LOCAL_SIGNATURE = 0x04034B50
CENTRAL_SIGNATURE = 0x02014B50
EOCD_SIGNATURE = 0x06054B50
ZIP64_EOCD_SIGNATURE = 0x06064B50
ZIP64_LOCATOR_SIGNATURE = 0x07064B50
DESCRIPTOR_SIGNATURE = 0x08074B50


def find_eocd(data: bytes) -> int:
    if len(data) < 22:
        raise ValueError("ZIP is too short for an EOCD record")
    minimum = max(len(data) - 22 - 65_535, 0)
    for position in range(len(data) - 22, minimum - 1, -1):
        if data[position : position + 4] == struct.pack("<I", EOCD_SIGNATURE):
            comment_len = struct.unpack_from("<H", data, position + 20)[0]
            if position + 22 + comment_len == len(data):
                return position
    raise ValueError("EOCD record not found")


def parse_extra(raw: bytes) -> list[tuple[int, int, int]]:
    """Return (id, data_offset_relative_to_extra, length) tuples."""
    fields = []
    position = 0
    while position < len(raw):
        if position + 4 > len(raw):
            raise ValueError("truncated extra-field header")
        identifier, length = struct.unpack_from("<HH", raw, position)
        start = position + 4
        end = start + length
        if end > len(raw):
            raise ValueError("truncated extra-field body")
        fields.append((identifier, start, length))
        position = end
    return fields


def parse_data_descriptor(
    data: bytes,
    start: int,
    expected_crc: int,
    expected_compressed: int,
    expected_uncompressed: int,
) -> int:
    matches: list[int] = []
    for zip64 in (False, True):
        for signed in (True, False):
            position = start
            if signed:
                if data[position : position + 4] != struct.pack(
                    "<I", DESCRIPTOR_SIGNATURE
                ):
                    continue
                position += 4
            if position + 4 > len(data):
                continue
            crc = struct.unpack_from("<I", data, position)[0]
            position += 4
            if crc != expected_crc:
                continue
            size_format = "<QQ" if zip64 else "<II"
            size_length = 16 if zip64 else 8
            if position + size_length > len(data):
                continue
            compressed, uncompressed = struct.unpack_from(size_format, data, position)
            end = position + size_length
            if compressed == expected_compressed and uncompressed == expected_uncompressed:
                matches.append(end)
    matches = sorted(set(matches))
    if len(matches) != 1:
        raise ValueError(
            f"data descriptor at {start} did not match uniquely (matches={matches})"
        )
    return matches[0]


def parse_archive(data: bytes) -> dict:
    eocd_position = find_eocd(data)
    disk, cd_disk, entries_disk16, entries_total16, cd_size32, cd_offset32, comment_len = (
        struct.unpack_from("<HHHHIIH", data, eocd_position + 4)
    )
    comment = data[eocd_position + 22 : eocd_position + 22 + comment_len]
    locator_position = eocd_position - 20
    zip64 = None
    had_zip64 = False
    if locator_position >= 0 and data[locator_position : locator_position + 4] == struct.pack(
        "<I", ZIP64_LOCATOR_SIGNATURE
    ):
        had_zip64 = True
        _, locator_disk, zip64_offset, total_disks = struct.unpack_from(
            "<IIQI", data, locator_position
        )
        if data[zip64_offset : zip64_offset + 4] != struct.pack(
            "<I", ZIP64_EOCD_SIGNATURE
        ):
            raise ValueError("invalid ZIP64 EOCD signature")
        (
            _,
            record_size,
            version_made_by,
            version_needed,
            z64_disk,
            z64_cd_disk,
            entries_disk,
            entries_total,
            cd_size64,
            cd_offset64,
        ) = struct.unpack_from("<IQHHIIQQQQ", data, zip64_offset)
        record_end = zip64_offset + 12 + record_size
        if record_end != locator_position:
            raise ValueError("ZIP64 EOCD record does not end at its locator")
        extensible = data[zip64_offset + 56 : record_end]
        zip64 = {
            "versionMadeBy": version_made_by,
            "versionNeeded": version_needed,
            "entries": entries_total,
            "cdSize": cd_size64,
            "cdOffset": cd_offset64,
            "extensible": extensible,
            "locatorDisk": locator_disk,
            "totalDisks": total_disks,
        }
        entries_count = entries_total
        cd_size = cd_size64
        cd_offset = cd_offset64
    else:
        entries_count = entries_total16
        cd_size = cd_size32
        cd_offset = cd_offset32
    style = {
        "entriesDiskSentinel": entries_disk16 == 0xFFFF,
        "entriesTotalSentinel": entries_total16 == 0xFFFF,
        "cdSizeSentinel": cd_size32 == 0xFFFFFFFF,
        "cdOffsetSentinel": cd_offset32 == 0xFFFFFFFF,
    }
    if had_zip64:
        if entries_total16 != 0xFFFF and entries_total16 != entries_count:
            raise ValueError("EOCD/ZIP64 entry total mismatch")
        if entries_disk16 != 0xFFFF and entries_disk16 != entries_count:
            raise ValueError("EOCD/ZIP64 entries-on-disk mismatch")
        if cd_size32 != 0xFFFFFFFF and cd_size32 != cd_size:
            raise ValueError("EOCD/ZIP64 central size mismatch")
        if cd_offset32 != 0xFFFFFFFF and cd_offset32 != cd_offset:
            raise ValueError("EOCD/ZIP64 central offset mismatch")

    entries = []
    position = cd_offset
    end = cd_offset + cd_size
    while position < end:
        if data[position : position + 4] != struct.pack("<I", CENTRAL_SIGNATURE):
            raise ValueError("invalid central-directory signature")
        (
            _,
            _version_made,
            _version_needed,
            flags,
            method,
            _time,
            _date,
            crc,
            fixed_compressed,
            fixed_uncompressed,
            name_len,
            extra_len,
            entry_comment_len,
            disk_start,
            _internal_attr,
            _external_attr,
            fixed_offset,
        ) = struct.unpack_from("<IHHHHHHIIIHHHHHII", data, position)
        name_offset = position + 46
        extra_offset = name_offset + name_len
        comment_offset = extra_offset + extra_len
        record_len = 46 + name_len + extra_len + entry_comment_len
        if position + record_len > end:
            raise ValueError("central record extends past central directory")
        name_bytes = data[name_offset:extra_offset]
        name = name_bytes.decode("utf-8")
        extra = data[extra_offset:comment_offset]
        comment = data[comment_offset : comment_offset + entry_comment_len]
        fields = parse_extra(extra)
        uncompressed = fixed_uncompressed
        compressed = fixed_compressed
        local_offset = fixed_offset
        zip64_offset_slot = None
        if (
            fixed_uncompressed == 0xFFFFFFFF
            or fixed_compressed == 0xFFFFFFFF
            or fixed_offset == 0xFFFFFFFF
            or disk_start == 0xFFFF
        ):
            cursor = 0
            for identifier, field_start, length in fields:
                if identifier != 0x0001:
                    continue
                cursor = field_start
                if fixed_uncompressed == 0xFFFFFFFF:
                    uncompressed = struct.unpack_from("<Q", extra, cursor)[0]
                    cursor += 8
                if fixed_compressed == 0xFFFFFFFF:
                    compressed = struct.unpack_from("<Q", extra, cursor)[0]
                    cursor += 8
                if fixed_offset == 0xFFFFFFFF:
                    zip64_offset_slot = (extra_offset + cursor, extra_offset + cursor + 8)
                    local_offset = struct.unpack_from("<Q", extra, cursor)[0]
                    cursor += 8
                if disk_start == 0xFFFF:
                    cursor += 4
                break
            else:
                raise ValueError(f"ZIP64 sentinel without extra field for {name}")
        if flags & 0x0008:
            if flags & 0x0008 and method == 0:
                pass
        if local_offset + 30 > len(data):
            raise ValueError(f"truncated local header for {name}")
        if data[local_offset : local_offset + 4] != struct.pack("<I", LOCAL_SIGNATURE):
            raise ValueError(f"invalid local header signature for {name}")
        (
            _,
            _local_version,
            local_flags,
            local_method,
            _local_time,
            _local_date,
            _local_crc,
            _local_fixed_compressed,
            _local_fixed_uncompressed,
            local_name_len,
            local_extra_len,
        ) = struct.unpack_from("<IHHHHHIIIHH", data, local_offset)
        local_name_offset = local_offset + 30
        local_extra_offset = local_name_offset + local_name_len
        local_data_start = local_extra_offset + local_extra_len
        if local_data_start > len(data):
            raise ValueError(f"truncated local header body for {name}")
        if data[local_name_offset : local_name_offset + local_name_len] != name_bytes:
            raise ValueError(f"local and central names differ for {name}")
        local_data_end = local_data_start + compressed
        if local_data_end > len(data):
            raise ValueError(f"truncated payload for {name}")
        if flags & 0x0008:
            record_end = parse_data_descriptor(
                data,
                local_data_end,
                crc,
                compressed,
                uncompressed,
            )
        else:
            record_end = local_data_end
        if local_flags != flags:
            raise ValueError(f"local and central flags differ for {name}")
        if local_method != method:
            raise ValueError(f"local and central methods differ for {name}")
        if not (flags & 0x0008) and _local_crc != crc:
            raise ValueError(f"local and central CRC-32 differ for {name}")
        entries.append(
            {
                "name": name,
                "flags": flags,
                "method": method,
                "crc": crc,
                "compressed": compressed,
                "uncompressed": uncompressed,
                "fixedCompressed": fixed_compressed,
                "fixedUncompressed": fixed_uncompressed,
                "fixedOffset": fixed_offset,
                "diskStart": disk_start,
                "recordOffset": position,
                "recordLen": record_len,
                "recordBytes": data[position : position + record_len],
                "nameBytes": name_bytes,
                "extra": extra,
                "extraOffset": extra_offset,
                "comment": comment,
                "zip64OffsetSlot": zip64_offset_slot,
                "localOffset": local_offset,
                "localNameOffset": local_name_offset,
                "localExtraOffset": local_extra_offset,
                "localExtraLen": local_extra_len,
                "localExtra": data[local_extra_offset:local_data_start],
                "localDataStart": local_data_start,
                "localDataEnd": local_data_end,
                "localRecordEnd": record_end,
                "localBytes": data[local_offset:record_end],
                "localFlags": local_flags,
                "localMethod": local_method,
            }
        )
        position += record_len
    if position != end:
        raise ValueError("central-directory size mismatch")
    if len(entries) != entries_count:
        raise ValueError(
            f"central directory has {len(entries)} entries; EOCD declares {entries_count}"
        )
    ordered = sorted(entries, key=lambda entry: entry["localOffset"])
    expected_start = 0
    for entry in ordered:
        if entry["localOffset"] != expected_start:
            raise ValueError(
                f"local record layout gap or overlap before {entry['name']}: "
                f"expected {expected_start}, found {entry['localOffset']}"
            )
        expected_start = entry["localRecordEnd"]
    if expected_start != cd_offset:
        raise ValueError(
            f"local records end at {expected_start}; central directory starts at {cd_offset}"
        )
    return {
        "eocdPosition": eocd_position,
        "hadZip64": had_zip64,
        "zip64": zip64,
        "style": style,
        "comment": comment,
        "entries": entries,
    }


def bytes_equal_except(
    left: bytes,
    right: bytes,
    relative_ranges: list[tuple[int, int]],
) -> bool:
    """Compare equal-length records allowing differences only at record-relative slots."""
    if len(left) != len(right):
        return False
    for index, (a, b) in enumerate(zip(left, right)):
        if a == b:
            continue
        if not any(start <= index < end for start, end in relative_ranges):
            return False
    return True


def slot_ranges_for_untouched(entry: dict) -> list[tuple[int, int]]:
    if entry["zip64OffsetSlot"] is not None:
        start, end = entry["zip64OffsetSlot"]
        return [(start - entry["recordOffset"], end - entry["recordOffset"])]
    return [(42, 46)]


def slot_ranges_for_edited(entry: dict) -> list[tuple[int, int]]:
    ranges = [(8, 12), (16, 28), (42, 46)]
    if entry["zip64OffsetSlot"] is not None:
        start, end = entry["zip64OffsetSlot"]
        ranges.append((start - entry["recordOffset"], end - entry["recordOffset"]))
    # ZIP64 size slots inside the central extra field.
    fixed_uncompressed = entry["fixedUncompressed"]
    fixed_compressed = entry["fixedCompressed"]
    if fixed_uncompressed == 0xFFFFFFFF or fixed_compressed == 0xFFFFFFFF:
        fields = parse_extra(entry["extra"])
        for identifier, field_start, _length in fields:
            if identifier != 0x0001:
                continue
            cursor = field_start
            if fixed_uncompressed == 0xFFFFFFFF:
                start = entry["extraOffset"] + cursor
                ranges.append(
                    (
                        start - entry["recordOffset"],
                        start + 8 - entry["recordOffset"],
                    )
                )
                cursor += 8
            if fixed_compressed == 0xFFFFFFFF:
                start = entry["extraOffset"] + cursor
                ranges.append(
                    (
                        start - entry["recordOffset"],
                        start + 8 - entry["recordOffset"],
                    )
                )
            break
    return ranges


def local_extra_ranges(entry: dict) -> list[tuple[int, int]]:
    ranges: list[tuple[int, int]] = []
    if entry.get("localZip64UncompressedSlot"):
        start, end = entry["localZip64UncompressedSlot"]
        ranges.append(
            (start - entry["localExtraOffset"], end - entry["localExtraOffset"])
        )
    if entry.get("localZip64CompressedSlot"):
        start, end = entry["localZip64CompressedSlot"]
        ranges.append(
            (start - entry["localExtraOffset"], end - entry["localExtraOffset"])
        )
    return ranges


def populate_local_zip64_slots(data: bytes, entry: dict) -> None:
    version, flags, method, mod_time, mod_date, crc, fixed_comp, fixed_uncomp, name_len, extra_len = (
        struct.unpack_from("<HHHHHIIIHH", data, entry["localOffset"] + 4)
    )
    entry["localVersionNeeded"] = version
    entry["localModTime"] = mod_time
    entry["localModDate"] = mod_date
    entry["localCrc"] = crc
    entry["localFixedCompressed"] = fixed_comp
    entry["localFixedUncompressed"] = fixed_uncomp
    entry["localZip64UncompressedSlot"] = None
    entry["localZip64CompressedSlot"] = None
    local_uncompressed = fixed_uncomp
    local_compressed = fixed_comp
    if fixed_comp == 0xFFFFFFFF or fixed_uncomp == 0xFFFFFFFF:
        extra = entry["localExtra"]
        found = False
        for identifier, field_start, length in parse_extra(extra):
            if identifier != 0x0001:
                continue
            found = True
            cursor = field_start
            field_end = field_start + length
            if fixed_uncomp == 0xFFFFFFFF:
                if cursor + 8 > field_end:
                    raise ValueError(f"truncated local ZIP64 extra for {entry['name']}")
                local_uncompressed = struct.unpack_from("<Q", extra, cursor)[0]
                entry["localZip64UncompressedSlot"] = (
                    entry["localExtraOffset"] + cursor,
                    entry["localExtraOffset"] + cursor + 8,
                )
                cursor += 8
            if fixed_comp == 0xFFFFFFFF:
                if cursor + 8 > field_end:
                    raise ValueError(f"truncated local ZIP64 extra for {entry['name']}")
                local_compressed = struct.unpack_from("<Q", extra, cursor)[0]
                entry["localZip64CompressedSlot"] = (
                    entry["localExtraOffset"] + cursor,
                    entry["localExtraOffset"] + cursor + 8,
                )
            break
        if not found:
            raise ValueError(f"local ZIP64 sentinel without extra field for {entry['name']}")
    has_descriptor = bool(entry["flags"] & 0x0008)
    if has_descriptor:
        if crc not in (0, entry["crc"]):
            raise ValueError(f"local/central CRC mismatch for {entry['name']}")
        if local_compressed not in (0, entry["compressed"]):
            raise ValueError(f"local/central compressed size mismatch for {entry['name']}")
        if local_uncompressed not in (0, entry["uncompressed"]):
            raise ValueError(f"local/central uncompressed size mismatch for {entry['name']}")
    else:
        if crc != entry["crc"]:
            raise ValueError(f"local/central CRC mismatch for {entry['name']}")
        if local_compressed != entry["compressed"] or local_uncompressed != entry["uncompressed"]:
            raise ValueError(f"local/central size mismatch for {entry['name']}")


def resolve_entry_name(entries: list[dict], requested: str) -> str | None:
    """Resolve an OPC part name case-insensitively, but reject ambiguous matches."""
    exact = [entry["name"] for entry in entries if entry["name"] == requested]
    if len(exact) == 1:
        return exact[0]
    matches = [
        entry["name"]
        for entry in entries
        if entry["name"].lower() == requested.lower()
    ]
    return matches[0] if len(matches) == 1 else None


def self_closing_sheet_data_tag(xml_bytes: bytes) -> bytes | None:
    """Return the exact unprefixed self-closing sheetData tag, if present."""
    matches = list(re.finditer(rb"<sheetData\b[^>]*/>", xml_bytes))
    if len(matches) > 1:
        raise ValueError("worksheet contains more than one self-closing sheetData tag")
    return matches[0].group(0) if matches else None


def self_closing_row_tag(xml_bytes: bytes, cell_ref: str) -> bytes | None:
    """Return the exact self-closing target row tag, if present."""
    row_number = re.search(r"([0-9]+)$", cell_ref)
    if row_number is None:
        raise ValueError(f"invalid cell reference {cell_ref!r}")
    escaped = re.escape(row_number.group(1).encode("ascii"))
    pattern = re.compile(
        rb"<row\b(?=[^>]*\br=(?:" + b'"' + escaped + b'"|' + b"'" + escaped + b"'))[^>]*/>"
    )
    matches = list(pattern.finditer(xml_bytes))
    if len(matches) > 1:
        raise ValueError(f"row {row_number.group(1)} occurs more than once in worksheet XML")
    return matches[0].group(0) if matches else None


def row_present(xml_bytes: bytes, cell_ref: str) -> bool:
    """Return whether the worksheet contains the explicit row for a cell reference."""
    row_number = re.search(r"([0-9]+)$", cell_ref)
    if row_number is None:
        raise ValueError(f"invalid cell reference {cell_ref!r}")
    escaped = re.escape(row_number.group(1).encode("ascii"))
    pattern = re.compile(
        rb"<row\b(?=[^>]*\br=(?:" + b'"' + escaped + b'"|' + b"'" + escaped + b"'))"
        rb"[^>]*(?:/>|>)"
    )
    return pattern.search(xml_bytes) is not None


def remove_cell_if_present(
    xml_bytes: bytes,
    cell_ref: str,
    *,
    remove_empty_row: bool = False,
    restore_empty_row_tag: bytes | None = None,
    restore_empty_sheet_data: bytes | None = None,
) -> tuple[bytes, bool]:
    """Remove a target cell and optionally its newly created, now-empty row.

    The caller enables empty-row removal only when the source worksheet did not
    contain that row. This lets the raw-record oracle verify missing-row
    insertion without normalizing or deleting any pre-existing row bytes.
    """
    escaped = re.escape(cell_ref.encode("ascii"))
    pattern = re.compile(
        rb"<c\b(?=[^>]*\br=(?:" + b'"' + escaped + b'"|' + b"'" + escaped + b"'))"
        rb"[^>]*?(?:/>|>.*?</c>)",
        re.DOTALL,
    )
    matches = list(pattern.finditer(xml_bytes))
    if len(matches) > 1:
        raise ValueError(f"cell {cell_ref} occurs more than once in worksheet XML")
    if not matches:
        return xml_bytes, False
    match = matches[0]
    result = xml_bytes[: match.start()] + xml_bytes[match.end() :]
    if remove_empty_row:
        row_number = re.search(r"([0-9]+)$", cell_ref)
        if row_number is None:
            raise ValueError(f"invalid cell reference {cell_ref!r}")
        escaped_row = re.escape(row_number.group(1).encode("ascii"))
        row_pattern = re.compile(
            rb"<row\b(?=[^>]*\br=(?:" + b'"' + escaped_row + b'"|' + b"'" + escaped_row + b"'))[^>]*>(?P<body>.*?)</row>",
            re.DOTALL,
        )
        rows = list(row_pattern.finditer(result))
        if len(rows) > 1:
            raise ValueError(f"row {row_number.group(1)} occurs more than once in worksheet XML")
        if rows and not rows[0].group("body").strip():
            row = rows[0]
            result = result[: row.start()] + result[row.end() :]
    if restore_empty_row_tag is not None:
        row_number = re.search(r"([0-9]+)$", cell_ref)
        if row_number is None:
            raise ValueError(f"invalid cell reference {cell_ref!r}")
        escaped_row = re.escape(row_number.group(1).encode("ascii"))
        empty_row = re.compile(
            rb"<row\b(?=[^>]*\br=(?:" + b'"' + escaped_row + b'"|' + b"'" + escaped_row + b"'))[^>]*>\s*</row>"
        )
        matches = list(empty_row.finditer(result))
        if len(matches) != 1:
            raise ValueError("replaced self-closing row did not reduce to exactly one empty row")
        match = matches[0]
        result = result[: match.start()] + restore_empty_row_tag + result[match.end() :]
    if restore_empty_sheet_data is not None:
        empty_sheet_data = re.compile(rb"<sheetData\b[^>]*>\s*</sheetData>")
        matches = list(empty_sheet_data.finditer(result))
        if len(matches) != 1:
            raise ValueError("created sheetData did not reduce to exactly one empty element")
        match = matches[0]
        result = result[: match.start()] + restore_empty_sheet_data + result[match.end() :]
    return result, True


def remove_cell(xml_bytes: bytes, cell_ref: str) -> bytes:
    """Backward-compatible strict helper used by the focused unit tests."""
    result, found = remove_cell_if_present(xml_bytes, cell_ref)
    if not found:
        raise ValueError(f"cell {cell_ref} not found in worksheet XML")
    return result


def normalize_shared_strings_count(data: bytes) -> bytes:
    """Normalize only the SST root count value; all other XML bytes must match."""
    root_start = data.find(b"<sst")
    if root_start < 0:
        return data
    root_end = data.find(b">", root_start)
    if root_end < 0:
        return data
    tag = bytearray(data[root_start : root_end + 1])
    position = len(b"<sst")
    whitespace = (32, 9, 13, 10)
    while position < len(tag):
        while position < len(tag) and tag[position] in whitespace:
            position += 1
        if position >= len(tag) or tag[position] in (ord(">"), ord("/")):
            break
        name_start = position
        while position < len(tag) and tag[position] not in (32, 61, 9, 13, 10, 47, 62):
            position += 1
        name = bytes(tag[name_start:position])
        while position < len(tag) and tag[position] in whitespace:
            position += 1
        if position >= len(tag) or tag[position] != 61:
            return data
        position += 1
        while position < len(tag) and tag[position] in whitespace:
            position += 1
        if position >= len(tag) or tag[position] not in (34, 39):
            return data
        quote = tag[position]
        position += 1
        value_start = position
        while position < len(tag) and tag[position] != quote:
            position += 1
        if position >= len(tag):
            return data
        if name == b"count":
            if not tag[value_start:position].isdigit():
                return data
            tag[value_start:position] = b"<count>"
            return data[:root_start] + bytes(tag) + data[root_end + 1 :]
        position += 1
    return data

def verify_shared_strings_record(
    source_path: Path,
    output_path: Path,
    source_entry: dict,
    output_entry: dict,
) -> list[str]:
    """Verify an SST edit changed only its root count and valid ZIP metadata."""
    issues: list[str] = []
    name = source_entry["name"]
    with zipfile.ZipFile(source_path) as source_zip, zipfile.ZipFile(output_path) as output_zip:
        source_xml = source_zip.read(name)
        output_xml = output_zip.read(name)
    if normalize_shared_strings_count(source_xml) != normalize_shared_strings_count(output_xml):
        issues.append("sharedStrings XML changed outside its root count attribute")
    if output_entry["method"] != 0:
        issues.append(f"sharedStrings method is {output_entry['method']}, expected Stored")
    expected_flags = source_entry["flags"] & 0x0800
    if output_entry["flags"] != expected_flags:
        issues.append("sharedStrings flags changed unexpectedly")
    if output_entry["crc"] != (zipfile.crc32(output_xml) & 0xFFFFFFFF):
        issues.append("sharedStrings CRC does not match expanded content")
    if not (output_entry["compressed"] == output_entry["uncompressed"] == len(output_xml)):
        issues.append("sharedStrings sizes do not match expanded content")
    if output_entry["comment"] != source_entry["comment"]:
        issues.append("sharedStrings entry comment changed")
    if len(output_entry["localExtra"]) != len(source_entry["localExtra"]):
        issues.append("sharedStrings local extra length changed")
    elif not bytes_equal_except(
        source_entry["localExtra"],
        output_entry["localExtra"],
        local_extra_ranges(source_entry),
    ):
        issues.append("sharedStrings local extra changed outside ZIP64 size slots")
    if len(output_entry["recordBytes"]) != len(source_entry["recordBytes"]):
        issues.append("sharedStrings central record length changed")
    elif not bytes_equal_except(
        source_entry["recordBytes"],
        output_entry["recordBytes"],
        slot_ranges_for_edited(source_entry),
    ):
        issues.append("sharedStrings central record changed outside allowed fields")
    return issues

def first_difference(left: bytes, right: bytes) -> dict | None:
    limit = min(len(left), len(right))
    offset = next((index for index in range(limit) if left[index] != right[index]), limit)
    if offset == len(left) == len(right):
        return None
    start = max(0, offset - 32)
    end = offset + 32
    return {
        "offset": offset,
        "sourceLength": len(left),
        "outputLength": len(right),
        "sourceContextHex": left[start:end].hex(),
        "outputContextHex": right[start:end].hex(),
    }


def verify_raw_preservation(
    source_path: Path | str,
    output_path: Path | str,
    edited_part: str = "xl/worksheets/sheet1.xml",
    cell_ref: str = "B2",
    additional_edited_parts: list[str] | None = None,
) -> dict:
    source_path = Path(source_path)
    output_path = Path(output_path)
    source_data = source_path.read_bytes()
    output_data = output_path.read_bytes()
    source = parse_archive(source_data)
    output = parse_archive(output_data)
    for entry in source["entries"]:
        populate_local_zip64_slots(source_data, entry)
    for entry in output["entries"]:
        populate_local_zip64_slots(output_data, entry)

    source_entries = source["entries"]
    output_entries = output["entries"]
    source_by_name = {entry["name"]: entry for entry in source_entries}
    output_by_name = {entry["name"]: entry for entry in output_entries}
    source_edited_name = resolve_entry_name(source_entries, edited_part)
    output_edited_name = resolve_entry_name(output_entries, edited_part)
    if (
        source_edited_name is not None
        and output_edited_name is not None
        and source_edited_name == output_edited_name
    ):
        edited_part = source_edited_name
    additional_actual: set[str] = set()
    additional_part_issues: list[str] = []
    for requested in additional_edited_parts or []:
        matches = [name for name in source_by_name if name.lower() == requested.lower()]
        if len(matches) != 1:
            additional_part_issues.append(
                f"additional edited part {requested!r} does not resolve uniquely in source"
            )
            continue
        actual = matches[0]
        if actual == edited_part:
            additional_part_issues.append("additional edited part duplicates the worksheet part")
            continue
        additional_actual.add(actual)
    missing = sorted(set(source_by_name) - set(output_by_name))
    added = sorted(set(output_by_name) - set(source_by_name))
    order_preserved = [entry["name"] for entry in source_entries] == [
        entry["name"] for entry in output_entries
    ]

    changed_local = []
    changed_central = []
    compared = 0
    for source_entry in source_entries:
        name = source_entry["name"]
        if name == edited_part or name in additional_actual or name not in output_by_name:
            continue
        compared += 1
        output_entry = output_by_name[name]
        if source_entry["localBytes"] != output_entry["localBytes"]:
            changed_local.append(name)
        central_left = source_entry["recordBytes"]
        central_right = output_entry["recordBytes"]
        if len(central_left) != len(central_right) or not bytes_equal_except(
            central_left,
            central_right,
            slot_ranges_for_untouched(source_entry),
        ):
            changed_central.append(name)

    source_edited = source_by_name.get(edited_part)
    output_edited = output_by_name.get(edited_part)
    edited_entry_ok = False
    edited_entry_issues: list[str] = []
    worksheet_outside_cell = False
    worksheet_diff = None
    independent_zip_pass = False
    source_target_present = None
    output_target_present = None
    source_row_was_present = None
    source_row_tag = None
    source_sheet_data_tag = None
    if source_edited is None:
        edited_entry_issues.append("edited part missing from source")
    if output_edited is None:
        edited_entry_issues.append("edited part missing from output")
    if source_edited is not None and output_edited is not None:
        with zipfile.ZipFile(source_path) as source_zip, zipfile.ZipFile(
            output_path
        ) as output_zip:
            if source_zip.testzip() is not None:
                edited_entry_issues.append("source ZIP failed independent CRC/decompression")
            if output_zip.testzip() is not None:
                edited_entry_issues.append("output ZIP failed independent CRC/decompression")
            independent_zip_pass = (
                source_zip.testzip() is None and output_zip.testzip() is None
            )
            source_sheet = source_zip.read(edited_part)
            output_sheet = output_zip.read(edited_part)
            with output_zip.open(edited_part) as handle:
                expanded = handle.read()
            if expanded != output_sheet:
                edited_entry_issues.append("output worksheet did not decompress consistently")
            if output_edited["method"] != 0:
                edited_entry_issues.append(
                    f"edited part method is {output_edited['method']}, expected Stored"
                )
            expected_flags = source_edited["flags"] & 0x0800
            if output_edited["flags"] != expected_flags:
                edited_entry_issues.append(
                    f"edited part flags 0x{output_edited['flags']:04x} != expected 0x{expected_flags:04x}"
                )
            if output_edited["crc"] != (zipfile.crc32(output_sheet) & 0xFFFFFFFF):
                edited_entry_issues.append("edited part CRC does not match expanded worksheet")
            if not (
                output_edited["compressed"]
                == output_edited["uncompressed"]
                == len(output_sheet)
            ):
                edited_entry_issues.append("edited part sizes do not match expanded worksheet")
            if output_edited["comment"] != source_edited["comment"]:
                edited_entry_issues.append("edited part comment changed")
            if len(output_edited["localExtra"]) != len(source_edited["localExtra"]):
                edited_entry_issues.append("edited part local extra length changed")
            elif not bytes_equal_except(
                source_edited["localExtra"],
                output_edited["localExtra"],
                local_extra_ranges(source_edited),
            ):
                edited_entry_issues.append("edited part local extra changed outside ZIP64 size slots")
            if len(output_edited["recordBytes"]) != len(source_edited["recordBytes"]):
                edited_entry_issues.append("edited part central record length changed")
            elif not bytes_equal_except(
                source_edited["recordBytes"],
                output_edited["recordBytes"],
                slot_ranges_for_edited(source_edited),
            ):
                edited_entry_issues.append("edited part central record changed outside allowed fields")
            try:
                source_row_was_present = row_present(source_sheet, cell_ref)
                source_row_tag = self_closing_row_tag(source_sheet, cell_ref)
                source_sheet_data_tag = self_closing_sheet_data_tag(source_sheet)
                source_without_target, source_target_present = remove_cell_if_present(
                    source_sheet, cell_ref
                )
                output_without_target, output_target_present = remove_cell_if_present(
                    output_sheet,
                    cell_ref,
                    remove_empty_row=not source_row_was_present,
                    restore_empty_row_tag=source_row_tag,
                    restore_empty_sheet_data=source_sheet_data_tag,
                )
                if not output_target_present:
                    raise ValueError(f"target cell {cell_ref} is missing from output worksheet")
                worksheet_outside_cell = source_without_target == output_without_target
                if not worksheet_outside_cell:
                    worksheet_diff = first_difference(
                        source_without_target, output_without_target
                    )
                    edited_entry_issues.append(
                        "worksheet bytes outside edited or inserted cell changed"
                    )
            except ValueError as error:
                edited_entry_issues.append(str(error))
        edited_entry_ok = not edited_entry_issues

    additional_entries_ok = not additional_part_issues
    for name in sorted(additional_actual):
        source_additional = source_by_name.get(name)
        output_additional = output_by_name.get(name)
        if source_additional is None or output_additional is None:
            additional_part_issues.append(f"additional edited part {name} is missing")
            additional_entries_ok = False
            continue
        if not name.lower().endswith("sharedstrings.xml"):
            additional_part_issues.append(f"unsupported additional edited part type: {name}")
            additional_entries_ok = False
            continue
        part_issues = verify_shared_strings_record(
            source_path, output_path, source_additional, output_additional
        )
        if part_issues:
            additional_entries_ok = False
            additional_part_issues.extend(f"{name}: {issue}" for issue in part_issues)

    archive_comment_preserved = source["comment"] == output["comment"]
    zip64_preserved = source["hadZip64"] == output["hadZip64"]
    if source["hadZip64"] and output["hadZip64"]:
        source_ext = source["zip64"]["extensible"]
        output_ext = output["zip64"]["extensible"]
        if source_ext != output_ext:
            zip64_preserved = False
        if source["zip64"]["versionMadeBy"] != output["zip64"]["versionMadeBy"] or (
            source["zip64"]["versionNeeded"] != output["zip64"]["versionNeeded"]
        ):
            zip64_preserved = False
        if source["style"] != output["style"]:
            zip64_preserved = False
    if source["hadZip64"] and not output["hadZip64"]:
        zip64_preserved = False

    pass_flag = (
        not missing
        and not added
        and order_preserved
        and not changed_local
        and not changed_central
        and archive_comment_preserved
        and zip64_preserved
        and edited_entry_ok
        and additional_entries_ok
        and worksheet_outside_cell
        and independent_zip_pass
    )
    return {
        "source": str(source_path),
        "output": str(output_path),
        "sourceEntries": len(source_entries),
        "outputEntries": len(output_entries),
        "missingEntries": missing,
        "addedEntries": added,
        "entryOrderPreserved": order_preserved,
        "untouchedLocalRecordsByteForByte": compared - len(changed_local),
        "untouchedLocalRecordsCompared": compared,
        "changedUntouchedLocalRecords": changed_local,
        "untouchedCentralRecordsByteIdenticalExceptOffsets": compared
        - len(changed_central),
        "changedUntouchedCentralRecords": changed_central,
        "archiveCommentPreserved": archive_comment_preserved,
        "sourceZip64": source["hadZip64"],
        "outputZip64": output["hadZip64"],
        "zip64Preserved": zip64_preserved,
        "editedWorksheetPart": edited_part,
        "editedCell": cell_ref,
        "sourceTargetCellPresent": source_target_present if source_edited is not None and output_edited is not None else None,
        "sourceTargetRowPresent": source_row_was_present if source_edited is not None and output_edited is not None else None,
        "sourceTargetRowSelfClosing": source_row_tag is not None if source_edited is not None and output_edited is not None else None,
        "sourceSheetDataSelfClosing": source_sheet_data_tag is not None if source_edited is not None and output_edited is not None else None,
        "additionalEditedParts": sorted(additional_actual),
        "additionalEditedPartIssues": additional_part_issues,
        "additionalEditedPartsValid": additional_entries_ok,
        "editedEntryValid": edited_entry_ok,
        "editedEntryIssues": edited_entry_issues,
        "worksheetOutsideEditedCellByteForByte": worksheet_outside_cell,
        "worksheetOutsideCellFirstDifference": worksheet_diff,
        "independentZipCrcAndDecompressionPass": independent_zip_pass,
        "pass": pass_flag,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--edited-part", default="xl/worksheets/sheet1.xml")
    parser.add_argument("--cell", default="B2")
    parser.add_argument("--additional-edited-part", action="append", default=[])
    args = parser.parse_args()
    report = verify_raw_preservation(
        args.source, args.output, args.edited_part, args.cell, args.additional_edited_part
    )
    print(json.dumps(report, indent=2))
    return 0 if report["pass"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
