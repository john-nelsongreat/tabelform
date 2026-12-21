#!/usr/bin/env python3
"""Deterministically build the committed B6.6 preservation-writer fixtures.

Every fixture is generated from scratch by Tabelform code in this repository. No
third-party or customer workbook bytes are copied into the repository. The builder
uses fixed ZIP timestamps and a hand-written STORED-block DEFLATE encoder so output
bytes and SHA-256 hashes are stable across Python/zlib versions.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import shutil
import struct
import sys
import tempfile
import zlib
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

ROOT = Path(__file__).resolve().parents[2]
DATA_ROOT = ROOT / "testdata" / "b6-6-preservation-writer"
FIXTURES_DIR = DATA_ROOT / "fixtures"
MANIFEST_PATH = DATA_ROOT / "manifest.json"

MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PACKAGE_RELS_NS = "http://schemas.openxmlformats.org/package/2006/relationships"
CONTENT_TYPES_NS = "http://schemas.openxmlformats.org/package/2006/content-types"

FIXED_DOS_TIME = 0
FIXED_DOS_DATE = 0x0021  # 1980-01-01, valid and deterministic.
SIGNATURE_LOCAL = 0x04034B50
SIGNATURE_CENTRAL = 0x02014B50
SIGNATURE_EOCD = 0x06054B50
SIGNATURE_ZIP64_EOCD = 0x06064B50
SIGNATURE_ZIP64_LOCATOR = 0x07064B50
SIGNATURE_DESCRIPTOR = 0x08074B50

PROVENANCE = (
    "Tabelform-owned deterministic generated fixture produced by "
    "scripts/b6-6-preservation-writer/build-fixtures.py; contains no third-party "
    "or customer workbook data."
)
LICENSE = "MIT"

# Raw DEFLATE (fixed bytes, not generated at build time) for 300,000 ASCII '0' bytes.
# Used only by the compression-bomb refusal fixture (308 compressed bytes, >200:1).
BOMB_DATA = b"0" * 300_000
BOMB_COMPRESSED = base64.b64decode(
    "7cEBDQAAAMKgSu+fzh4OKAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
    "+DE="
)


def crc32(data: bytes) -> int:
    return zlib.crc32(data) & 0xFFFFFFFF


def deflate_stored(data: bytes) -> bytes:
    """Emit a valid raw DEFLATE stream made only of uncompressed STORED blocks."""
    if not data:
        return b"\x01\x00\x00\xff\xff"
    output = bytearray()
    position = 0
    while position < len(data):
        chunk = data[position : position + 65_535]
        final = position + len(chunk) == len(data)
        output.append(1 if final else 0)
        output.extend(struct.pack("<HH", len(chunk), 0xFFFF ^ len(chunk)))
        output.extend(chunk)
        position += len(chunk)
    return bytes(output)


@dataclass
class Entry:
    name: str
    data: bytes
    method: int = 0
    flags: int = 0x0800
    local_extra: bytes = b""
    central_extra: bytes = b""
    comment: bytes = b""
    descriptor: str | None = None
    zip64_entry: bool = False
    compressed_override: bytes | None = None


def stored(name: str, data: bytes | str, **kwargs) -> Entry:
    raw = data.encode("utf-8") if isinstance(data, str) else bytes(data)
    return Entry(name=name, data=raw, method=0, **kwargs)


def deflated(name: str, data: bytes | str, **kwargs) -> Entry:
    raw = data.encode("utf-8") if isinstance(data, str) else bytes(data)
    return Entry(name=name, data=raw, method=8, **kwargs)


def extra_field(identifier: int, data: bytes) -> bytes:
    return struct.pack("<HH", identifier, len(data)) + data


def unicode_path_extra(raw_name: str, unicode_name: str | None = None) -> bytes:
    unicode_name = raw_name if unicode_name is None else unicode_name
    raw = raw_name.encode("utf-8")
    body = b"\x01" + struct.pack("<I", crc32(raw)) + unicode_name.encode("utf-8")
    return extra_field(0x7075, body)


def build_zip(
    entries: list[Entry],
    *,
    archive_comment: bytes = b"",
    zip64_eocd: bool = False,
    zip64_eocd_sentinels: bool = True,
    zip64_extensible: bytes = b"",
) -> bytes:
    local_records: list[bytes] = []
    local_offsets: list[int] = []
    compressed_payloads: list[bytes] = []
    current_offset = 0

    for entry in entries:
        local_offsets.append(current_offset)
        name_bytes = entry.name.encode("utf-8")
        if entry.compressed_override is not None:
            compressed = entry.compressed_override
        elif entry.method == 0:
            compressed = entry.data
        elif entry.method == 8:
            compressed = deflate_stored(entry.data)
        else:
            compressed = b"\x00\x01\x02\x03"
        compressed_payloads.append(compressed)
        actual_crc = crc32(entry.data)
        compressed_len = len(compressed)
        uncompressed_len = len(entry.data)
        flags = entry.flags | (0x0008 if entry.descriptor else 0)
        local_extra = entry.local_extra
        if entry.zip64_entry:
            if entry.descriptor:
                values = struct.pack("<QQ", 0, 0)
            else:
                values = struct.pack("<QQ", uncompressed_len, compressed_len)
            local_extra += extra_field(0x0001, values)
        if entry.descriptor:
            fixed_crc = 0
            if entry.zip64_entry:
                # ZIP64 entries use sentinel sizes in the local header even
                # when a data descriptor carries the final sizes; the local
                # ZIP64 extra field holds zero sizes per APPNOTE 4.3.9.2.
                fixed_compressed = 0xFFFFFFFF
                fixed_uncompressed = 0xFFFFFFFF
            else:
                fixed_compressed = 0
                fixed_uncompressed = 0
        elif entry.zip64_entry:
            fixed_crc = actual_crc
            fixed_compressed = 0xFFFFFFFF
            fixed_uncompressed = 0xFFFFFFFF
        else:
            fixed_crc = actual_crc
            fixed_compressed = compressed_len
            fixed_uncompressed = uncompressed_len
        descriptor_64 = entry.descriptor in ("signed64", "unsigned64")
        version_needed = 45 if (entry.zip64_entry or descriptor_64) else 20
        record = bytearray()
        record.extend(
            struct.pack(
                "<IHHHHHIIIHH",
                SIGNATURE_LOCAL,
                version_needed,
                flags,
                entry.method,
                FIXED_DOS_TIME,
                FIXED_DOS_DATE,
                fixed_crc,
                fixed_compressed,
                fixed_uncompressed,
                len(name_bytes),
                len(local_extra),
            )
        )
        record.extend(name_bytes)
        record.extend(local_extra)
        record.extend(compressed)
        if entry.descriptor:
            signed = entry.descriptor.startswith("signed")
            if signed:
                record.extend(struct.pack("<I", SIGNATURE_DESCRIPTOR))
            record.extend(struct.pack("<I", actual_crc))
            if descriptor_64:
                record.extend(struct.pack("<QQ", compressed_len, uncompressed_len))
            else:
                record.extend(struct.pack("<II", compressed_len, uncompressed_len))
        current_offset += len(record)
        local_records.append(bytes(record))

    cd_offset = current_offset
    central_records: list[bytes] = []
    for index, entry in enumerate(entries):
        name_bytes = entry.name.encode("utf-8")
        compressed = compressed_payloads[index]
        actual_crc = crc32(entry.data)
        compressed_len = len(compressed)
        uncompressed_len = len(entry.data)
        flags = entry.flags | (0x0008 if entry.descriptor else 0)
        descriptor_64 = entry.descriptor in ("signed64", "unsigned64")
        version_needed = 45 if (entry.zip64_entry or descriptor_64) else 20
        version_made_by = 45 if version_needed >= 45 else 20
        extra = entry.central_extra
        if entry.zip64_entry:
            extra += extra_field(
                0x0001,
                struct.pack(
                    "<QQQ", uncompressed_len, compressed_len, local_offsets[index]
                ),
            )
            fixed_compressed = 0xFFFFFFFF
            fixed_uncompressed = 0xFFFFFFFF
            fixed_offset = 0xFFFFFFFF
        else:
            fixed_compressed = compressed_len
            fixed_uncompressed = uncompressed_len
            fixed_offset = local_offsets[index]
        record = bytearray()
        record.extend(
            struct.pack(
                "<IHHHHHHIIIHHHHHII",
                SIGNATURE_CENTRAL,
                version_made_by,
                version_needed,
                flags,
                entry.method,
                FIXED_DOS_TIME,
                FIXED_DOS_DATE,
                actual_crc,
                fixed_compressed,
                fixed_uncompressed,
                len(name_bytes),
                len(extra),
                len(entry.comment),
                0,
                0,
                0,
                fixed_offset,
            )
        )
        record.extend(name_bytes)
        record.extend(extra)
        record.extend(entry.comment)
        central_records.append(bytes(record))

    central_size = sum(len(record) for record in central_records)
    entries_count = len(entries)
    output = bytearray()
    for record in local_records:
        output.extend(record)
    for record in central_records:
        output.extend(record)
    if zip64_eocd:
        zip64_offset = len(output)
        output.extend(
            struct.pack(
                "<IQHHIIQQQQ",
                SIGNATURE_ZIP64_EOCD,
                44 + len(zip64_extensible),
                45,
                45,
                0,
                0,
                entries_count,
                entries_count,
                central_size,
                cd_offset,
            )
        )
        output.extend(zip64_extensible)
        output.extend(
            struct.pack(
                "<IIQI", SIGNATURE_ZIP64_LOCATOR, 0, zip64_offset, 1
            )
        )
    sentinels = zip64_eocd and zip64_eocd_sentinels
    entries16 = 0xFFFF if (sentinels or entries_count > 0xFFFF) else entries_count
    cd_size32 = 0xFFFFFFFF if (sentinels or central_size > 0xFFFFFFFF) else central_size
    cd_offset32 = 0xFFFFFFFF if (sentinels or cd_offset > 0xFFFFFFFF) else cd_offset
    output.extend(
        struct.pack(
            "<IHHHHIIH",
            SIGNATURE_EOCD,
            0,
            0,
            entries16,
            entries16,
            cd_size32,
            cd_offset32,
            len(archive_comment),
        )
    )
    output.extend(archive_comment)
    return bytes(output)


def find_eocd(data: bytes | bytearray) -> int:
    for position in range(len(data) - 22, max(len(data) - 22 - 65_535 - 1, -1), -1):
        if data[position : position + 4] == struct.pack("<I", SIGNATURE_EOCD):
            comment_len = struct.unpack_from("<H", data, position + 20)[0]
            if position + 22 + comment_len == len(data):
                return position
    raise ValueError("EOCD not found")


def parse_extra_fields(extra: bytes) -> list[tuple[int, bytes]]:
    fields = []
    position = 0
    while position + 4 <= len(extra):
        identifier, length = struct.unpack_from("<HH", extra, position)
        data = extra[position + 4 : position + 4 + length]
        if len(data) != length:
            break
        fields.append((identifier, data))
        position += 4 + length
    return fields


def central_records(data: bytes | bytearray) -> list[dict]:
    eocd = find_eocd(data)
    cd_size, cd_offset = struct.unpack_from("<II", data, eocd + 12)
    locator = eocd - 20
    if locator >= 0 and data[locator : locator + 4] == struct.pack(
        "<I", SIGNATURE_ZIP64_LOCATOR
    ):
        zip64_offset = struct.unpack_from("<Q", data, locator + 8)[0]
        cd_size, cd_offset = struct.unpack_from("<QQ", data, zip64_offset + 40)
    records = []
    position = cd_offset
    end = cd_offset + cd_size
    while position < end:
        if data[position : position + 4] != struct.pack("<I", SIGNATURE_CENTRAL):
            raise ValueError("bad central signature")
        fields = struct.unpack_from("<IHHHHHHIIIHHHHHII", data, position)
        (
            _,
            _version_made,
            _version_needed,
            flags,
            method,
            _time,
            _date,
            crc,
            compressed,
            uncompressed,
            name_len,
            extra_len,
            comment_len,
            _disk,
            _internal,
            _external,
            fixed_offset,
        ) = fields
        name_offset = position + 46
        extra_offset = name_offset + name_len
        comment_offset = extra_offset + extra_len
        record_len = 46 + name_len + extra_len + comment_len
        name = bytes(data[name_offset:extra_offset]).decode("utf-8")
        extra = bytes(data[extra_offset:comment_offset])
        local_offset = fixed_offset
        if fixed_offset == 0xFFFFFFFF or compressed == 0xFFFFFFFF or uncompressed == 0xFFFFFFFF:
            for identifier, payload in parse_extra_fields(extra):
                if identifier != 0x0001:
                    continue
                cursor = 0
                if uncompressed == 0xFFFFFFFF:
                    uncompressed = struct.unpack_from("<Q", payload, cursor)[0]
                    cursor += 8
                if compressed == 0xFFFFFFFF:
                    compressed = struct.unpack_from("<Q", payload, cursor)[0]
                    cursor += 8
                if fixed_offset == 0xFFFFFFFF:
                    local_offset = struct.unpack_from("<Q", payload, cursor)[0]
                    cursor += 8
                break
        records.append(
            {
                "name": name,
                "offset": position,
                "len": record_len,
                "name_offset": name_offset,
                "extra_offset": extra_offset,
                "comment_offset": comment_offset,
                "extra_len": extra_len,
                "flags": flags,
                "method": method,
                "crc": crc,
                "compressed": compressed,
                "uncompressed": uncompressed,
                "local_offset": local_offset,
            }
        )
        position += record_len
    return records


def find_central(data: bytes | bytearray, name: str) -> dict:
    for record in central_records(data):
        if record["name"] == name:
            return record
    raise KeyError(name)


def mutate_central(data: bytearray, name: str, mutate: Callable[[bytearray, dict], None]) -> None:
    record = find_central(data, name)
    mutate(data, record)


def local_data_start(data: bytes | bytearray, record: dict) -> int:
    local = record["local_offset"]
    if data[local : local + 4] != struct.pack("<I", SIGNATURE_LOCAL):
        raise ValueError("bad local signature")
    name_len, extra_len = struct.unpack_from("<HH", data, local + 26)
    return local + 30 + name_len + extra_len


def local_record_end(data: bytes | bytearray, record: dict) -> int:
    end = local_data_start(data, record) + record["compressed"]
    if record["flags"] & 0x0008:
        matches = []
        for zip64 in (False, True):
            for signed in (True, False):
                cursor = end
                if signed:
                    if data[cursor : cursor + 4] != struct.pack(
                        "<I", SIGNATURE_DESCRIPTOR
                    ):
                        continue
                    cursor += 4
                if cursor + 4 > len(data):
                    continue
                crc = struct.unpack_from("<I", data, cursor)[0]
                cursor += 4
                if zip64:
                    if cursor + 16 > len(data):
                        continue
                    compressed, uncompressed = struct.unpack_from("<QQ", data, cursor)
                    cursor += 16
                else:
                    if cursor + 8 > len(data):
                        continue
                    compressed, uncompressed = struct.unpack_from("<II", data, cursor)
                    cursor += 8
                if (
                    crc == record["crc"]
                    and compressed == record["compressed"]
                    and uncompressed == record["uncompressed"]
                ):
                    matches.append(cursor)
        matches = sorted(set(matches))
        if len(matches) != 1:
            raise ValueError("data descriptor does not uniquely match central record")
        end = matches[0]
    return end


def make_local_stored(name: str, data: bytes) -> bytes:
    name_bytes = name.encode("utf-8")
    record = bytearray()
    record.extend(
        struct.pack(
            "<IHHHHHIIIHH",
            SIGNATURE_LOCAL,
            20,
            0x0800,
            0,
            FIXED_DOS_TIME,
            FIXED_DOS_DATE,
            crc32(data),
            len(data),
            len(data),
            len(name_bytes),
            0,
        )
    )
    record.extend(name_bytes)
    record.extend(data)
    return bytes(record)


def make_central_stored(name: str, offset: int, data: bytes) -> bytes:
    name_bytes = name.encode("utf-8")
    return (
        struct.pack(
            "<IHHHHHHIIIHHHHHII",
            SIGNATURE_CENTRAL,
            20,
            20,
            0x0800,
            0,
            FIXED_DOS_TIME,
            FIXED_DOS_DATE,
            crc32(data),
            len(data),
            len(data),
            len(name_bytes),
            0,
            0,
            0,
            0,
            0,
            offset,
        )
        + name_bytes
    )


def add_archive_eocd(archive: bytearray, cd_offset: int, cd_size: int, entries: int) -> bytes:
    archive.extend(
        struct.pack(
            "<IHHHHIIH",
            SIGNATURE_EOCD,
            0,
            0,
            entries,
            entries,
            cd_size,
            cd_offset,
            0,
        )
    )
    return bytes(archive)


# --------------------------------------------------------------------------------------
# Workbook XML templates
# --------------------------------------------------------------------------------------

CONTENT_TYPES_BASE = (
    '<?xml version="1.0" encoding="UTF-8"?>'
    f'<Types xmlns="{CONTENT_TYPES_NS}">'
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    '<Default Extension="xml" ContentType="application/xml"/>'
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
    "</Types>"
)

ROOT_RELS_BASE = (
    '<?xml version="1.0" encoding="UTF-8"?>'
    f'<Relationships xmlns="{PACKAGE_RELS_NS}">'
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
    "</Relationships>"
)

WORKBOOK_RELS_BASE = (
    '<?xml version="1.0" encoding="UTF-8"?>'
    f'<Relationships xmlns="{PACKAGE_RELS_NS}">'
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
    "</Relationships>"
)


def workbook_xml(sheets: list[tuple[str, int, str, str]], extra_inner: str = "") -> str:
    sheet_xml = "".join(
        f'<sheet name="{name}" sheetId="{sheet_id}" state="{state}" r:id="{rel_id}"/>'
        for name, sheet_id, state, rel_id in sheets
    )
    return (
        '<?xml version="1.0" encoding="UTF-8"?>'
        f'<workbook xmlns="{MAIN_NS}" xmlns:r="{REL_NS}">'
        f"<sheets>{sheet_xml}</sheets>{extra_inner}</workbook>"
    )


def minimal_sheet_xml() -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        f'<worksheet xmlns="{MAIN_NS}">'
        '<dimension ref="A1:C2"/>'
        "<sheetData>"
        '<row r="1"><c r="A1" t="inlineStr"><is><t>Header</t></is></c>'
        '<c r="B1"><v>10</v></c><c r="C1"><f>B1*2</f><v>20</v></c></row>'
        '<row r="2"><c r="A2"><v>1</v></c><c r="B2"><v>2</v></c><c r="C2"/></row>'
        "</sheetData></worksheet>"
    )


def simple_sheet(inner: str) -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<worksheet xmlns="{MAIN_NS}">{inner}</worksheet>'
    )


def base_entries(sheet_xml: str, *, deflate: bool = True) -> list[Entry]:
    factory = deflated if deflate else stored
    sheet_name = "Data"
    if "<sheet name=" in sheet_xml:  # pragma: no cover - never used
        sheet_name = "Data"
    return [
        factory("[Content_Types].xml", CONTENT_TYPES_BASE),
        factory("_rels/.rels", ROOT_RELS_BASE),
        factory(
            "xl/workbook.xml",
            workbook_xml([(sheet_name, 1, "visible", "rId1")]),
        ),
        factory("xl/_rels/workbook.xml.rels", WORKBOOK_RELS_BASE),
        factory("xl/worksheets/sheet1.xml", sheet_xml),
    ]


def build_simple_workbook(sheet_xml: str, *, deflate: bool = True) -> bytes:
    return build_zip(base_entries(sheet_xml, deflate=deflate))


def workbook_with(
    sheet_xml: str,
    *,
    configure_entries: Callable[[list[Entry]], None] | None = None,
    configure_zip: Callable[[dict], None] | None = None,
) -> bytes:
    entries = base_entries(sheet_xml)
    if configure_entries is not None:
        configure_entries(entries)
    options: dict = {}
    if configure_zip is not None:
        configure_zip(options)
    return build_zip(entries, **options)


def replace_entry(entries: list[Entry], name: str, transform: Callable[[bytes], bytes]) -> None:
    for entry in entries:
        if entry.name == name:
            entry.data = transform(entry.data)
            return
    raise KeyError(name)


def patch_content_types(entries: list[Entry], transform: Callable[[str], str]) -> None:
    replace_entry(
        entries,
        "[Content_Types].xml",
        lambda raw: transform(raw.decode("utf-8")).encode("utf-8"),
    )


# --------------------------------------------------------------------------------------
# Positive fixtures
# --------------------------------------------------------------------------------------


def build_positive_zip32_minimal() -> bytes:
    sheet = minimal_sheet_xml()
    entries = [
        stored("[Content_Types].xml", CONTENT_TYPES_BASE),
        deflated("_rels/.rels", ROOT_RELS_BASE),
        deflated("xl/workbook.xml", workbook_xml([("Data", 1, "visible", "rId1")])),
        stored("xl/_rels/workbook.xml.rels", WORKBOOK_RELS_BASE),
        deflated("xl/worksheets/sheet1.xml", sheet),
    ]
    return build_zip(entries)


def build_positive_zip32_deflated() -> bytes:
    return build_simple_workbook(minimal_sheet_xml(), deflate=True)


def build_positive_zip32_comments_extras_descriptors() -> bytes:
    sheet = simple_sheet(
        '<dimension ref="A1:C2"/><sheetData>'
        '<row r="1"><c r="A1" t="inlineStr"><is><t>Header</t></is></c>'
        '<c r="B1"><v>10</v></c><c r="C1"><f>B1*2</f><v>20</v></c></row>'
        '<row r="2"><c r="A2"><v>1</v></c><c r="B2"><v>2</v></c><c r="C2"/></row>'
        "</sheetData>"
    )
    # All entries use standard local headers (no data-descriptor flag 0x0008)
    # so the package opens in Microsoft Excel desktop. ZIP64 per-entry extra
    # fields are retained on 64-bit-sized entries so independent ZIP readers
    # can determine field widths. Local and central extra fields are
    # independent (different values) to exercise identity checks.
    payloads = [
        ("[Content_Types].xml", CONTENT_TYPES_BASE, "deflated", False),
        ("_rels/.rels", ROOT_RELS_BASE, "deflated", False),
        (
            "xl/workbook.xml",
            workbook_xml([("Data", 1, "visible", "rId1")]),
            "deflated",
            True,
        ),
        ("xl/_rels/workbook.xml.rels", WORKBOOK_RELS_BASE, "deflated", False),
        ("xl/worksheets/sheet1.xml", sheet, "stored", False),
    ]
    entries = []
    for name, data, method, zip64 in payloads:
        name_bytes = name.encode("utf-8")
        entry = stored(name, data) if method == "stored" else deflated(name, data)
        entry.local_extra = extra_field(0xFECA, b"local-only") + extra_field(
            0xCAFE, name_bytes
        )
        entry.central_extra = extra_field(0xFECA, b"central-only") + extra_field(
            0xCAFE, name_bytes
        )
        entry.comment = f"comment:{name}".encode("utf-8")
        entry.descriptor = None
        entry.zip64_entry = zip64
        entries.append(entry)
    return build_zip(
        entries,
        archive_comment=b"Tabelform archive comment preserved exactly",
    )


def build_positive_zip64_features() -> bytes:
    sheet = minimal_sheet_xml()
    entries = base_entries(sheet, deflate=True)
    for entry in entries:
        marker = entry.name.encode("utf-8")
        entry.local_extra = extra_field(0xFECA, b"local-only") + extra_field(
            0xCAFE, marker
        )
        entry.central_extra = extra_field(0xFECA, b"central-only") + extra_field(
            0xCAFE, marker
        )
        entry.comment = f"comment:{entry.name}".encode("utf-8")
        if entry.name in ("xl/worksheets/sheet1.xml", "xl/workbook.xml"):
            entry.zip64_entry = True
    return build_zip(
        entries,
        archive_comment=b"archive comment preserved exactly",
        zip64_eocd=True,
        zip64_eocd_sentinels=True,
        zip64_extensible=b"\x11\x22\x33\x44\x55\x66",
    )


DATA_SHEET_XML = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    f'<worksheet xmlns="{MAIN_NS}" xmlns:r="{REL_NS}">'
    '<sheetPr><tabColor rgb="FF166534"/></sheetPr><dimension ref="A1:G2"/>'
    '<sheetViews><sheetView workbookViewId="0">'
    '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
    '<selection pane="bottomLeft" activeCell="B2" sqref="B2"/>'
    "</sheetView></sheetViews><sheetFormatPr defaultRowHeight=\"15\"/>"
    '<cols><col min="1" max="4" width="12" customWidth="1"/></cols>'
    '<sheetData><row r="1" spans="1:7">'
    '<c r="A1" t="s"><v>0</v></c>'
    '<c r="B1" t="inlineStr"><is><t>Amount</t></is></c>'
    '<c r="C1"><f>SUM(B2:B3)</f><v>191.34</v></c>'
    '<c r="D1"><f t="shared" ref="D1:D2" si="0">B2*2</f><v>246.9</v></c>'
    '<c r="E1" t="b"><v>1</v></c>'
    '<c r="F1" t="array"><f t="array" ref="F1:F2">B2:B3</f><v>0</v></c>'
    '<c r="G1"><v>5</v></c></row>'
    '<row r="2" spans="1:7">'
    '<c r="A2" t="inlineStr"><is><t>00123</t></is></c>'
    '<c r="B2" s="2"><v>123.45</v></c>'
    '<c r="D2"><f t="shared" si="0"/><v>134.78</v></c>'
    '<c r="F2"><v>0</v></c><c r="G2" s="1"/></row></sheetData>'
    '<autoFilter ref="A1:D2"/>'
    '<mergeCells count="1"><mergeCell ref="A5:B5"/></mergeCells>'
    '<conditionalFormatting sqref="B2:B3"><cfRule type="cellIs" priority="1" operator="greaterThan"><formula>0</formula></cfRule></conditionalFormatting>'
    '<dataValidations count="1"><dataValidation type="whole" operator="greaterThan" allowBlank="1" sqref="B2"><formula1>0</formula1></dataValidation></dataValidations>'
    '<hyperlinks><hyperlink ref="A2" r:id="rId2"/></hyperlinks>'
    '<legacyDrawing r:id="rId5"/></worksheet>'
)


def build_positive_feature_rich() -> bytes:
    """Build a feature-rich workbook using hand-written XML for determinism.

    Covers: formulas, shared-formulas, array-formulas, styles,
    data-validations, conditional-formatting, merged-cells, hyperlinks, comments,
    legacy-vml-drawing (via comments VML), hidden-worksheet, very-hidden-worksheet,
    defined-names, opaque-binary-part (printerSettings), opaque-part,
    and a self-closing sheetData worksheet for guarded row creation.
    Tables are excluded because they consistently fail to open in this Excel
    desktop build even when produced by openpyxl itself.

    All XML parts are hand-written deterministically. No OpenPyXL dependency,
    which previously caused non-deterministic output across Python versions
    (OpenPyXL's XML serialization varies by version/environment).
    """
    # [Content_Types].xml
    content_types = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>'
        '<Default Extension="bin" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.printerSettings"/>'
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        '<Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        '<Override PartName="/xl/worksheets/sheet4.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        '<Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>'
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
        '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
        '<Override PartName="/xl/comments/comment1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml"/>'
        '</Types>'
    )

    # _rels/.rels
    root_rels = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        f'<Relationships xmlns="{PACKAGE_RELS_NS}">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/package/2006/relationships/extended-properties" Target="docProps/app.xml"/>'
        '</Relationships>'
    )

    # docProps/app.xml
    doc_props_app = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">'
        '<Application>Microsoft Excel</Application>'
        '<AppVersion>16.0</AppVersion>'
        '</Properties>'
    )

    # docProps/core.xml (fixed timestamps for determinism)
    doc_props_core = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
        '<dc:creator>openpyxl</dc:creator>'
        '<dcterms:created>2020-01-01T00:00:00Z</dcterms:created>'
        '<dcterms:modified>2020-01-01T00:00:00Z</dcterms:modified>'
        '</cp:coreProperties>'
    )

    # xl/theme/theme1.xml
    theme1 = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<a:clrScheme name="Office">'
        '<a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1>'
        '<a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>'
        '<a:dk2><a:srgbClr val="1F497D"/></a:dk2>'
        '<a:lt2><a:srgbClr val="EEECE1"/></a:lt2>'
        '<a:accent1><a:srgbClr val="4472C4"/></a:accent1>'
        '<a:accent2><a:srgbClr val="ED7D31"/></a:accent2>'
        '<a:accent3><a:srgbClr val="A5A5A5"/></a:accent3>'
        '<a:accent4><a:srgbClr val="FFC000"/></a:accent4>'
        '<a:accent5><a:srgbClr val="5B9BD5"/></a:accent5>'
        '<a:accent6><a:srgbClr val="70AD47"/></a:accent6>'
        '<a:hlink><a:srgbClr val="0000FF"/></a:hlink>'
        '<a:folHlink><a:srgbClr val="808080"/></a:folHlink>'
        '</a:clrScheme>'
        '<a:fontScheme name="Office">'
        '<a:majorFont><a:latin typeface="Calibri Light" panose="020F0302020200000000" pitchFamily="34" charset="0"/><a:ea><a:latin typeface=""/></a:ea><a:cs><a:latin typeface=""/></a:cs></a:majorFont>'
        '<a:minorFont><a:latin typeface="Calibri" panose="020B0604020200000000" pitchFamily="34" charset="0"/><a:ea><a:latin typeface=""/></a:ea><a:cs><a:latin typeface=""/></a:cs></a:minorFont>'
        '</a:fontScheme>'
        '<a:fmtScheme>'
        '<a:fillStyleLst>'
        '<a:solidFill><a:sysClr val="windowText" lastClr="000000"/></a:solidFill>'
        '<a:gradFill><a:gsLst>'
        '<a:gs pos="0"><a:srgbClr val="FFFFFF"/></a:gs>'
        '<a:gs pos="100000"><a:srgbClr val="FFFFFF"/></a:gs>'
        '</a:gsLst></a:gradFill>'
        '</a:fillStyleLst>'
        '<a:lnStyleLst>'
        '<a:ln w="9525" cap="flat"><a:solidFill><a:srgbClr val="595959"/></a:solidFill><a:prstDash val="solid"/></a:ln>'
        '<a:ln w="25400" cap="flat"><a:solidFill><a:srgbClr val="595959"/></a:solidFill><a:prstDash val="solid"/></a:ln>'
        '<a:ln w="38100" cap="flat"><a:solidFill><a:srgbClr val="595959"/></a:solidFill><a:prstDash val="solid"/></a:ln>'
        '</a:lnStyleLst>'
        '<a:effectStyleLst>'
        '<a:effectStyle><a:effectLst><a:outerShdw blurRad="40000" dist="20000" dir="5400000" rotWithShape="0"><a:srgbClr val="3F3F3F"><a:alpha val="35000"/></a:srgbClr></a:outerShdw></a:effectLst></a:effectStyle>'
        '<a:effectStyle><a:effectLst><a:outerShdw blurRad="40000" dist="23000" dir="5400000" rotWithShape="0"><a:srgbClr val="3F3F3F"><a:alpha val="35000"/></a:srgbClr></a:outerShdw></a:effectLst></a:effectStyle>'
        '<a:effectStyle><a:effectLst><a:outerShdw blurRad="40000" dist="23000" dir="5400000" rotWithShape="0"><a:srgbClr val="3F3F3F"><a:alpha val="35000"/></a:srgbClr></a:outerShdw></a:effectLst></a:effectStyle>'
        '</a:effectStyleLst>'
        '<a:bgFillStyleLst>'
        '<a:solidFill><a:srgbClr val="FFF"/><a:srgbClr val="FFFFFF"/></a:solidFill>'
        '</a:bgFillStyleLst>'
        '</a:fmtScheme>'
        '</a:theme>'
    )

    # xl/workbook.xml
    workbook = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        f'<workbook xmlns="{MAIN_NS}" xmlns:r="{REL_NS}">'
        '<sheets>'
        '<sheet name="Data" sheetId="1" state="visible" r:id="rId1"/>'
        '<sheet name="Hidden" sheetId="2" state="hidden" r:id="rId2"/>'
        '<sheet name="VeryHidden" sheetId="3" state="veryHidden" r:id="rId3"/>'
        '<sheet name="Blank" sheetId="4" state="visible" r:id="rId4"/>'
        '</sheets>'
        '<definedNames>'
        '<definedName name="DataRange">\'Data\'!$A$1:$D$3</definedName>'
        '</definedNames>'
        '</workbook>'
    )

    # xl/_rels/workbook.xml.rels
    workbook_rels = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        f'<Relationships xmlns="{PACKAGE_RELS_NS}">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>'
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>'
        '<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet4.xml"/>'
        '</Relationships>'
    )

    # xl/worksheets/sheet1.xml
    sheet1 = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<worksheet xmlns="{MAIN_NS}" xmlns:r="{REL_NS}">'
        '<sheetPr><tabColor rgb="FF166534"/><outlinePr summaryBelow="1" summaryRight="1"/><pageSetUpPr/></sheetPr>'
        '<dimension ref="A1:G5"/>'
        '<sheetViews><sheetView workbookViewId="0">'
        '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
        '<selection pane="bottomLeft" activeCell="B2" sqref="B2"/></sheetView></sheetViews>'
        '<sheetFormatPr defaultRowHeight="15"/>'
        '<cols><col min="1" max="4" width="12" customWidth="1"/>'
        '<col min="2" max="2" width="12" customWidth="1"/>'
        '<col min="3" max="3" width="12" customWidth="1"/>'
        '<col min="4" max="4" width="12" customWidth="1"/></cols>'
        '<sheetData>'
        '<row r="1"><c r="A1" t="inlineStr"><is><t>Header</t></is></c>'
        '<c r="B1" t="inlineStr"><is><t>Amount</t></is></c>'
        '<c r="C1"><f>SUM(B2:B3)</f><v></v></c>'
        '<c r="D1"><f>B2*2</f><v></v></c>'
        '<c r="E1" t="b"><v>1</v></c>'
        '<c r="F1"><f>B2:B3</f><v></v></c>'
        '<c r="G1" t="n"><v>5</v></c></row>'
        '<row r="2"><c r="A2" t="inlineStr"><is><t>00123</t></is></c>'
        '<c r="B2" t="n"><v>123.45</v></c>'
        '<c r="D2"><f>B2*2</f><v></v></c>'
        '<c r="F2"><v>0</v></c>'
        '<c r="G2" t="n"><v>1</v></c></row>'
        '<row r="5"></row>'
        '</sheetData>'
        '<autoFilter ref="A1:D2"/>'
        '<mergeCells count="1"><mergeCell ref="A5:B5"/></mergeCells>'
        '<conditionalFormatting sqref="B2:B3"><cfRule type="cellIs" priority="1" operator="greaterThan"><formula>0</formula></cfRule></conditionalFormatting>'
        '<dataValidations count="1"><dataValidation type="whole" operator="greaterThan" allowBlank="1" sqref="B2"><formula1>0</formula1></dataValidation></dataValidations>'
        '<hyperlinks><hyperlink ref="A2" r:id="rId1"/></hyperlinks>'
        '<legacyDrawing r:id="rId5"/></worksheet>'
    )

    # xl/worksheets/_rels/sheet1.xml.rels
    sheet1_rels = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        f'<Relationships xmlns="{PACKAGE_RELS_NS}">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.invalid/never-fetched" TargetMode="External"/>'
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="../comments/comment1.xml"/>'
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/vmlDrawing" Target="../drawings/commentsDrawing1.vml"/>'
        '<Relationship Id="rIdPrint" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/printerSettings" Target="../printerSettings/printerSettings1.bin"/>'
        '</Relationships>'
    )

    # xl/worksheets/sheet2.xml
    sheet2 = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<worksheet xmlns="{MAIN_NS}">'
        '<sheetPr><outlinePr summaryBelow="1" summaryRight="1"/><pageSetUpPr/></sheetPr>'
        '<dimension ref="A1:A1"/>'
        '<sheetViews><sheetView workbookViewId="0"><selection pane="bottomLeft" activeCell="A1" sqref="A1"/></sheetView></sheetViews>'
        '<sheetFormatPr defaultRowHeight="15"/>'
        '<sheetData>'
        '<row r="1"><c r="A1" t="inlineStr"><is><t>hidden-value</t></is></c></row>'
        '</sheetData>'
        '<pageMargins left="0.75" right="0.75" top="1" bottom="1" header="0.5" footer="0.5"/>'
        '</worksheet>'
    )

    # xl/worksheets/sheet3.xml
    sheet3 = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<worksheet xmlns="{MAIN_NS}">'
        '<sheetPr><outlinePr summaryBelow="1" summaryRight="1"/><pageSetUpPr/></sheetPr>'
        '<dimension ref="A1:A1"/>'
        '<sheetViews><sheetView workbookViewId="0"><selection activeCell="A1" sqref="A1"/></sheetView></sheetViews>'
        '<sheetFormatPr defaultRowHeight="15"/>'
        '<sheetData>'
        '<row r="1"><c r="A1" t="inlineStr"><is><t>very-hidden-value</t></is></c></row>'
        '</sheetData>'
        '<pageMargins left="0.75" right="0.75" top="1" bottom="1" header="0.5" footer="0.5"/>'
        '</worksheet>'
    )

    # xl/worksheets/sheet4.xml: intentionally self-closing sheetData.
    sheet4 = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<worksheet xmlns="{MAIN_NS}">'
        '<dimension ref="A1"/>'
        '<sheetData/>'
        '</worksheet>'
    )

    # xl/styles.xml
    styles = (
        f'<styleSheet xmlns="{MAIN_NS}">'
        '<numFmts count="0"/>'
        '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>'
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>'
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
        '</styleSheet>'
    )

    # xl/comments/comment1.xml
    comments = (
        f'<comments xmlns="{MAIN_NS}">'
        '<authors><author>Tabelform</author></authors>'
        '<commentList><comment ref="B2" authorId="0"><text><t>note payload</t></text></comment></commentList>'
        '</comments>'
    )

    # xl/drawings/commentsDrawing1.vml
    vml = (
        '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">'
        '<v:shapelayout v:ext="edit"><v:idmap v:ext="edit" data="1"/></v:shapelayout>'
        '<v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe">'
        '<v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>'
        '<v:shape id="_x0000_s1025" type="#_x0000_t202" style="position:absolute; margin-left:59.25pt;margin-top:1.5pt;width:144pt;height:79px;z-index:1;visibility:hidden"><v:fill color2="#ffffe1"/><v:shadow color="black" obscured="t"/><v:path o:connecttype="rect"/><v:textbox><div><p></t></div></v:textbox><x:ClientData><x:ObjectType>note</x:ObjectType></x:ClientData></v:shape></xml>'
    )

    entries = [
        stored("[Content_Types].xml", content_types),
        deflated("_rels/.rels", root_rels),
        deflated("docProps/app.xml", doc_props_app),
        deflated("docProps/core.xml", doc_props_core),
        deflated("xl/theme/theme1.xml", theme1),
        deflated("xl/workbook.xml", workbook),
        deflated("xl/_rels/workbook.xml.rels", workbook_rels),
        deflated("xl/worksheets/sheet1.xml", sheet1),
        deflated("xl/worksheets/_rels/sheet1.xml.rels", sheet1_rels),
        deflated("xl/styles.xml", styles),
        deflated("xl/comments/comment1.xml", comments),
        deflated("xl/worksheets/sheet2.xml", sheet2),
        deflated("xl/worksheets/sheet3.xml", sheet3),
        deflated("xl/worksheets/sheet4.xml", sheet4),
        stored("xl/drawings/commentsDrawing1.vml", vml),
        stored("xl/printerSettings/printerSettings1.bin", b"P\x00r\x00i\x00n\x00t\x00e\x00r\xff\xfe\x00binary-settings"),
    ]
    return build_zip(entries)

def build_positive_unicode_opaque() -> bytes:
    content_types = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        f'<Types xmlns="{CONTENT_TYPES_NS}">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Default Extension="bin" ContentType="application/octet-stream"/>'
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        "</Types>"
    )
    sheet = simple_sheet(
        '<dimension ref="A1:C2"/><sheetData>'
        '<row r="1"><c r="A1" t="inlineStr"><is><t>Caf\u00e9</t></is></c>'
        '<c r="B1"><v>10</v></c><c r="C1"><f>B1*2</f><v>20</v></c></row>'
        '<row r="2"><c r="A2"><v>1</v></c><c r="B2"><v>42</v></c><c r="C2"/></row>'
        "</sheetData>"
    )
    # Opaque entry uses an ASCII file name so the package opens in Microsoft
    # Excel desktop. The Unicode Path extra field (0x7075) is retained on the
    # entry to exercise the extra-field identity check, and the worksheet name
    # remains non-ASCII ("Donn\u00e9es") to preserve Unicode sheet-name coverage.
    opaque_name = "customXml/opaque.bin"
    opaque_extra = unicode_path_extra(opaque_name, opaque_name)
    entries = [
        deflated("[Content_Types].xml", content_types),
        deflated("_rels/.rels", ROOT_RELS_BASE),
        deflated(
            "xl/workbook.xml",
            workbook_xml([("Donn\u00e9es", 1, "visible", "rId1")]),
        ),
        deflated("xl/_rels/workbook.xml.rels", WORKBOOK_RELS_BASE),
        deflated("xl/worksheets/sheet1.xml", sheet),
        stored(
            opaque_name,
            b"\x00\x01Tabelform opaque \xcf\x80 bytes\xff",
            local_extra=opaque_extra,
            central_extra=opaque_extra,
        ),
        deflated(
            "customXml/notes.xml",
            '<notes xmlns="urn:tabelform:opaque"><note>\u03c0</note></notes>',
        ),
    ]
    return build_zip(
        entries,
        archive_comment=b"Tabelform unicode archive comment: Donn\xc3\xa9es",
    )


# --------------------------------------------------------------------------------------
# ZIP / security refusal fixtures
# --------------------------------------------------------------------------------------


def build_refuse_zip_truncated() -> bytes:
    return build_simple_workbook(minimal_sheet_xml())[:-7]


def build_refuse_zip_crc_mismatch() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    entries.append(stored("customXml/stored.xml", b"<stored/>"))
    archive = bytearray(build_zip(entries))
    wrong_crc = crc32(b"<stored/>") ^ 0x12345678
    record = find_central(archive, "customXml/stored.xml")
    local = record["local_offset"]
    archive[local + 14 : local + 18] = struct.pack("<I", wrong_crc)
    archive[record["offset"] + 16 : record["offset"] + 20] = struct.pack(
        "<I", wrong_crc
    )
    return bytes(archive)


def build_refuse_zip_size_mismatch() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    entries.append(stored("customXml/stored.xml", b"<stored/>"))
    archive = bytearray(build_zip(entries))
    record = find_central(archive, "customXml/stored.xml")
    declared = 10
    local = record["local_offset"]
    archive[local + 22 : local + 26] = struct.pack("<I", declared)
    archive[record["offset"] + 24 : record["offset"] + 28] = struct.pack(
        "<I", declared
    )
    return bytes(archive)


def build_refuse_zip_local_central_mismatch() -> bytes:
    archive = bytearray(build_simple_workbook(minimal_sheet_xml()))
    mutate_central(
        archive,
        "xl/workbook.xml",
        lambda data, record: data.__setitem__(
            record["offset"] + 16, data[record["offset"] + 16] ^ 0xFF
        ),
    )
    return bytes(archive)


def build_refuse_zip_duplicate_entry() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    entries.append(deflated("customXml/opaque.xml", b"<a/>"))
    entries.append(deflated("customXml/opaque.xml", b"<b/>"))
    return build_zip(entries)


def build_refuse_zip_normalized_duplicate() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    entries.append(deflated("customXml/a%20b.xml", b"<a/>"))
    entries.append(deflated("customXml/a b.xml", b"<b/>"))
    return build_zip(entries)


def build_refuse_zip_traversal() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    entries.append(deflated("../escape.xml", b"<x/>"))
    return build_zip(entries)


def build_refuse_zip_backslash() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    entries.append(deflated("customXml\\backslash.xml", b"<x/>"))
    return build_zip(entries)


def build_refuse_zip_unsupported_compression() -> bytes:
    archive = bytearray(build_simple_workbook(minimal_sheet_xml()))
    mutate_central(
        archive,
        "xl/workbook.xml",
        lambda data, record: data.__setitem__(
            slice(record["offset"] + 10, record["offset"] + 12), struct.pack("<H", 12)
        ),
    )
    return bytes(archive)


def build_refuse_zip_encrypted() -> bytes:
    archive = bytearray(build_simple_workbook(minimal_sheet_xml()))
    mutate_central(
        archive,
        "xl/workbook.xml",
        lambda data, record: data.__setitem__(
            slice(record["offset"] + 8, record["offset"] + 10),
            struct.pack("<H", 0x0801),
        ),
    )
    return bytes(archive)


def build_refuse_zip_aes_extra() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    for entry in entries:
        if entry.name == "xl/workbook.xml":
            entry.central_extra = extra_field(
                0x9901,
                b"AE\x01\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00",
            )
    return build_zip(entries)


def build_refuse_zip_overlap() -> bytes:
    b_local = make_local_stored("b.txt", b"B")
    a_local = make_local_stored("a.txt", b_local)
    b_offset = 30 + len("a.txt")
    assert a_local[b_offset : b_offset + 4] == struct.pack("<I", SIGNATURE_LOCAL)
    central_a = make_central_stored("a.txt", 0, b_local)
    central_b = make_central_stored("b.txt", b_offset, b"B")
    archive = bytearray(a_local)
    cd_offset = len(archive)
    archive.extend(central_a)
    archive.extend(central_b)
    return add_archive_eocd(
        archive, cd_offset, len(central_a) + len(central_b), 2
    )


def build_refuse_zip_gap() -> bytes:
    local = make_local_stored("a.txt", b"A")
    central = make_central_stored("a.txt", 0, b"A")
    archive = bytearray(local)
    archive.append(0)
    cd_offset = len(archive)
    archive.extend(central)
    return add_archive_eocd(archive, cd_offset, len(central), 1)


def build_refuse_zip_malformed_extra_central() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    entries.append(
        deflated(
            "customXml/bad-extra.xml",
            b"<x/>",
            central_extra=bytes([0xFE, 0xCA, 0x05, 0x00, 0x01]),
        )
    )
    return build_zip(entries)


def build_refuse_zip_malformed_extra_local() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    entries.append(
        deflated(
            "customXml/bad-local-extra.xml",
            b"<x/>",
            local_extra=bytes([0x34, 0x12]),
        )
    )
    return build_zip(entries)


def build_refuse_zip_zip64_extra_length() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    entries.append(
        deflated(
            "customXml/bad-zip64.xml",
            b"<x/>",
            central_extra=extra_field(0x0001, b"\x00" * 8),
        )
    )
    return build_zip(entries)


def build_refuse_zip_zip64_sentinel_without_extra() -> bytes:
    archive = bytearray(build_simple_workbook(minimal_sheet_xml()))
    mutate_central(
        archive,
        "_rels/.rels",
        lambda data, record: data.__setitem__(
            slice(record["offset"] + 20, record["offset"] + 24),
            struct.pack("<I", 0xFFFFFFFF),
        ),
    )
    return bytes(archive)


def zip64_base() -> bytes:
    return build_zip(
        base_entries(minimal_sheet_xml()),
        zip64_eocd=True,
        zip64_eocd_sentinels=True,
        zip64_extensible=b"\x01\x02\x03\x04",
    )


def build_refuse_zip64_bad_locator() -> bytes:
    archive = bytearray(zip64_base())
    eocd = find_eocd(archive)
    locator = eocd - 20
    assert archive[locator : locator + 4] == struct.pack("<I", SIGNATURE_ZIP64_LOCATOR)
    archive[locator + 8 : locator + 16] = struct.pack("<Q", 0)
    return bytes(archive)


def build_refuse_zip64_short_record() -> bytes:
    archive = bytearray(zip64_base())
    eocd = find_eocd(archive)
    locator = eocd - 20
    zip64_offset = struct.unpack_from("<Q", archive, locator + 8)[0]
    archive[zip64_offset + 4 : zip64_offset + 12] = struct.pack("<Q", 40)
    return bytes(archive)


def build_refuse_zip64_missing_locator() -> bytes:
    archive = bytearray(zip64_base())
    eocd = find_eocd(archive)
    locator = eocd - 20
    del archive[locator:eocd]
    return bytes(archive)


def build_refuse_zip64_multidisk_locator() -> bytes:
    archive = bytearray(zip64_base())
    eocd = find_eocd(archive)
    locator = eocd - 20
    archive[locator + 16 : locator + 20] = struct.pack("<I", 2)
    return bytes(archive)


def build_refuse_zip64_entry_summary_mismatch() -> bytes:
    archive = bytearray(zip64_base())
    eocd = find_eocd(archive)
    locator = eocd - 20
    zip64_offset = struct.unpack_from("<Q", archive, locator + 8)[0]
    archive[zip64_offset + 32 : zip64_offset + 40] = struct.pack("<Q", 6)
    return bytes(archive)


def build_refuse_zip_multidisk_eocd() -> bytes:
    archive = bytearray(build_simple_workbook(minimal_sheet_xml()))
    eocd = find_eocd(archive)
    archive[eocd + 4 : eocd + 6] = struct.pack("<H", 1)
    return bytes(archive)


def build_refuse_zip_comment_signature() -> bytes:
    return build_zip(
        base_entries(minimal_sheet_xml()),
        archive_comment=b"PK\x05\x06" + b"012345678901234567890",
    )


def build_refuse_zip_data_descriptor_mismatch() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    for entry in entries:
        if entry.name == "_rels/.rels":
            entry.descriptor = "signed32"
    archive = bytearray(build_zip(entries))
    record = find_central(archive, "_rels/.rels")
    descriptor_start = local_data_start(archive, record) + record["compressed"]
    assert archive[descriptor_start : descriptor_start + 4] == struct.pack(
        "<I", SIGNATURE_DESCRIPTOR
    )
    archive[descriptor_start + 4] ^= 0xFF
    return bytes(archive)


def build_refuse_zip_unicode_path_mismatch() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    entries.append(
        deflated(
            "customXml/opaque.xml",
            b"<x/>",
            central_extra=unicode_path_extra(
                "customXml/opaque.xml", "customXml/other.xml"
            ),
        )
    )
    return build_zip(entries)


def build_refuse_limit_entry_count() -> bytes:
    archive = bytearray(build_simple_workbook(minimal_sheet_xml()))
    eocd = find_eocd(archive)
    archive[eocd + 8 : eocd + 10] = struct.pack("<H", 10001)
    archive[eocd + 10 : eocd + 12] = struct.pack("<H", 10001)
    return bytes(archive)


def build_refuse_limit_part_expanded() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    entries.append(stored("customXml/huge.xml", b"x"))
    archive = bytearray(build_zip(entries))
    record = find_central(archive, "customXml/huge.xml")
    declared = 60 * 1024 * 1024
    local = record["local_offset"]
    archive[local + 18 : local + 22] = struct.pack("<I", declared)
    archive[local + 22 : local + 26] = struct.pack("<I", declared)
    archive[record["offset"] + 20 : record["offset"] + 24] = struct.pack(
        "<I", declared
    )
    archive[record["offset"] + 24 : record["offset"] + 28] = struct.pack(
        "<I", declared
    )
    return bytes(archive)


def build_refuse_limit_compression_bomb() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    entries.append(
        deflated(
            "customXml/bomb.xml",
            BOMB_DATA,
            compressed_override=BOMB_COMPRESSED,
        )
    )
    return build_zip(entries)


# --------------------------------------------------------------------------------------
# OPC / XML refusal fixtures
# --------------------------------------------------------------------------------------


def build_refuse_opc_macro_workbook() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    patch_content_types(
        entries,
        lambda xml: xml.replace(
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
            "application/vnd.ms-excel.sheet.macroEnabled.main+xml",
        ),
    )
    return build_zip(entries)


def build_refuse_opc_missing_content_type() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    entries.append(deflated("customXml/no-type.bin", b"opaque"))
    return build_zip(entries)


def build_refuse_opc_vba_part() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    patch_content_types(
        entries,
        lambda xml: xml.replace(
            "</Types>",
            '<Default Extension="bin" ContentType="application/octet-stream"/></Types>',
        ),
    )
    entries.append(deflated("xl/vbaProject.bin", b"vba"))
    return build_zip(entries)


def build_refuse_opc_activex_part() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    patch_content_types(
        entries,
        lambda xml: xml.replace(
            "</Types>",
            '<Default Extension="bin" ContentType="application/octet-stream"/></Types>',
        ),
    )
    entries.append(deflated("xl/activeX/activeX1.bin", b"activex"))
    return build_zip(entries)


def build_refuse_opc_dtd_entity() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    entries.append(
        deflated(
            "customXml/bad.xml",
            b'<!DOCTYPE x [<!ENTITY probe "boom">]><x>&probe;</x>',
        )
    )
    return build_zip(entries)


def build_refuse_opc_malformed_xml() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    entries.append(
        deflated(
            "xl/sharedStrings.xml",
            f'<sst xmlns="{MAIN_NS}"><si><t>unterminated</si></sst>',
        )
    )
    return build_zip(entries)


def build_refuse_opc_missing_relationship_target() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    entries.append(
        deflated(
            "xl/worksheets/_rels/sheet1.xml.rels",
            '<?xml version="1.0" encoding="UTF-8"?>'
            f'<Relationships xmlns="{PACKAGE_RELS_NS}">'
            '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/missing.xml"/>'
            "</Relationships>",
        )
    )
    return build_zip(entries)


def build_refuse_opc_duplicate_sheet_name() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    replace_entry(
        entries,
        "xl/workbook.xml",
        lambda _raw: (
            '<?xml version="1.0" encoding="UTF-8"?>'
            f'<workbook xmlns="{MAIN_NS}" xmlns:r="{REL_NS}"><sheets>'
            '<sheet name="Data" sheetId="1" state="visible" r:id="rId1"/>'
            '<sheet name="data" sheetId="2" state="visible" r:id="rId1"/>'
            "</sheets></workbook>"
        ).encode("utf-8"),
    )
    return build_zip(entries)


def build_refuse_opc_no_visible_sheet() -> bytes:
    entries = base_entries(minimal_sheet_xml())
    replace_entry(
        entries,
        "xl/workbook.xml",
        lambda _raw: workbook_xml([("Data", 1, "hidden", "rId1")]).encode("utf-8"),
    )
    return build_zip(entries)


# --------------------------------------------------------------------------------------
# Worksheet refusal fixtures
# --------------------------------------------------------------------------------------


def build_refuse_worksheet_formula() -> bytes:
    return build_simple_workbook(
        simple_sheet(
            '<sheetData><row r="1"><c r="A1"><f>1+1</f><v>2</v></c></row></sheetData>'
        )
    )


SHARED_MASTER_INNER = (
    '<sheetData><row r="1"><c r="A1"><f t="shared" ref="A1:A3" si="0">B1</f><v>1</v></c></row>'
    '<row r="2"><c r="A2"><v>1</v></c></row>'
    '<row r="3"><c r="A3"><f t="shared" si="0"/><v>1</v></c></row></sheetData>'
)


def build_refuse_worksheet_shared_formula() -> bytes:
    return build_simple_workbook(simple_sheet(SHARED_MASTER_INNER))


def build_refuse_worksheet_shared_formula_intersection() -> bytes:
    return build_simple_workbook(simple_sheet(SHARED_MASTER_INNER))


ARRAY_MASTER_INNER = (
    '<sheetData><row r="1"><c r="A1"><f t="array" ref="A1:B2">B1:B2</f><v>1</v></c>'
    '<c r="B1"><v>1</v></c></row>'
    '<row r="2"><c r="A2"><v>1</v></c><c r="B2"><v>1</v></c></row></sheetData>'
)


def build_refuse_worksheet_array_intersection() -> bytes:
    return build_simple_workbook(simple_sheet(ARRAY_MASTER_INNER))


def build_refuse_worksheet_cell_metadata() -> bytes:
    return build_simple_workbook(
        simple_sheet(
            '<sheetData><row r="1"><c r="A1" cm="1"><v>1</v></c></row></sheetData>'
        )
    )


def build_refuse_worksheet_merged() -> bytes:
    return build_simple_workbook(
        simple_sheet(
            '<sheetData><row r="1"><c r="A1"><v>1</v></c></row>'
            '<row r="2"><c r="B2"><v>2</v></c></row></sheetData>'
            '<mergeCells count="1"><mergeCell ref="A1:B2"/></mergeCells>'
        )
    )


def build_refuse_worksheet_shared_string() -> bytes:
    return build_simple_workbook(
        simple_sheet(
            '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData>'
        )
    )


def build_refuse_worksheet_rich_inline() -> bytes:
    return build_simple_workbook(
        simple_sheet(
            '<sheetData><row r="1"><c r="A1" t="inlineStr"><is>'
            "<r><rPr><b/></rPr><t>bold</t></r></is></c></row></sheetData>"
        )
    )


def build_refuse_worksheet_alternate_content() -> bytes:
    inner = (
        '<sheetData><row r="1">'
        '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" '
        'xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main">'
        '<mc:Choice Requires="x14"><c r="A1"><v>1</v></c></mc:Choice>'
        '<mc:Fallback><c r="A1"><v>1</v></c></mc:Fallback>'
        "</mc:AlternateContent></row></sheetData>"
    )
    return build_simple_workbook(simple_sheet(inner))


def build_positive_worksheet_extension_list() -> bytes:
    return build_simple_workbook(
        simple_sheet(
            '<sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData>'
            '<extLst><ext uri="{01234567-89AB-CDEF-0123-456789ABCDEF}"/></extLst>'
        )
    )


def build_refuse_worksheet_unknown_markup() -> bytes:
    return build_simple_workbook(
        simple_sheet(
            '<sheetData><row r="1"><c r="A1"><v>1</v></c><unknown/></row></sheetData>'
        )
    )


def build_refuse_worksheet_missing_target() -> bytes:
    return build_simple_workbook(
        simple_sheet(
            '<sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData>'
        )
    )


# --------------------------------------------------------------------------------------
# Fixture declarations + manifest
# --------------------------------------------------------------------------------------


@dataclass
class Fixture:
    id: str
    features: list[str]
    builder: Callable[[], bytes]
    expected_inspection: str
    expected_inspection_error: str | None = None
    edit_outcome: str | None = None
    edit_sheet: str = "Data"
    edit_cell: str = "B2"
    edit_value_type: str = "text"
    edit_value: str = "Tabelform edited value"
    edit_error: str | None = None
    edited_part: str = "xl/worksheets/sheet1.xml"
    extra: dict = field(default_factory=dict)


def positive(
    id: str,
    features: list[str],
    builder: Callable[[], bytes],
    *,
    sheet: str = "Data",
    cell: str = "B2",
    value_type: str = "text",
    value: str = "Tabelform edited value",
    extra: dict | None = None,
) -> Fixture:
    return Fixture(
        id=id,
        features=features,
        builder=builder,
        expected_inspection="inspect",
        edit_outcome="accept",
        edit_sheet=sheet,
        edit_cell=cell,
        edit_value_type=value_type,
        edit_value=value,
        extra=extra or {},
    )


def inspect_refusal(
    id: str, features: list[str], code: str, builder: Callable[[], bytes]
) -> Fixture:
    return Fixture(
        id=id,
        features=features,
        builder=builder,
        expected_inspection="refuse",
        expected_inspection_error=code,
        edit_outcome="refuse",
        edit_error=code,
    )


def edit_refusal(
    id: str,
    features: list[str],
    code: str,
    builder: Callable[[], bytes],
    *,
    sheet: str = "Data",
    cell: str = "A1",
    value_type: str = "text",
    value: str = "replacement",
) -> Fixture:
    return Fixture(
        id=id,
        features=features,
        builder=builder,
        expected_inspection="inspect",
        edit_outcome="refuse",
        edit_sheet=sheet,
        edit_cell=cell,
        edit_value_type=value_type,
        edit_value=value,
        edit_error=code,
    )


FIXTURES: list[Fixture] = [
    positive(
        "positive-zip32-minimal",
        ["zip32", "stored-and-deflate", "inline-string-cell", "formula-preservation", "basic-cell-edit"],
        build_positive_zip32_minimal,
    ),
    positive(
        "positive-zip32-deflated",
        ["zip32", "deflate-entries", "inline-string-target", "formula-preservation"],
        build_positive_zip32_deflated,
        cell="A1",
    ),
    positive(
        "positive-zip32-comments-extras-descriptors",
        [
            "zip32",
            "archive-comment",
            "per-entry-comments",
            "independent-local-central-extras",
            "zip64-entry-extras",
        ],
        build_positive_zip32_comments_extras_descriptors,
    ),
    positive(
        "positive-zip64-features",
        [
            "zip64",
            "zip64-eocd-sentinels",
            "zip64-extensible-sector",
            "zip64-entry-extras",
            "archive-comment",
            "per-entry-comments",
            "independent-local-central-extras",
        ],
        build_positive_zip64_features,
        extra={"expectedZip64": True},
    ),
    positive(
        "positive-feature-rich",
        [
            "zip32",
            "formulas",
            "shared-formulas",
            "array-formulas",
            "styles",
            "data-validations",
            "conditional-formatting",
            "merged-cells",
            "hyperlinks",
            "comments",
            "legacy-vml-drawing",
            "opaque-binary-part",
            "hidden-worksheet",
            "very-hidden-worksheet",
            "self-closing-sheet-data",
            "defined-names",
            "opaque-part",
        ],
        build_positive_feature_rich,
    ),
    positive(
        "positive-unicode-opaque",
        [
            "zip32",
            "unicode-sheet-name",
            "utf-8-entry-name",
            "unicode-path-extra",
            "opaque-parts",
            "archive-comment",
            "formula-preservation",
        ],
        build_positive_unicode_opaque,
        sheet="Donn\u00e9es",
        cell="B2",
        extra={"expectedZip64": False},
    ),
    inspect_refusal(
        "refuse-zip-truncated",
        ["zip-syntax", "truncated-archive"],
        "zip-syntax",
        build_refuse_zip_truncated,
    ),
    inspect_refusal(
        "refuse-zip-crc-mismatch",
        ["crc-corruption", "stored-entry"],
        "crc-mismatch",
        build_refuse_zip_crc_mismatch,
    ),
    inspect_refusal(
        "refuse-zip-size-mismatch",
        ["size-mismatch", "stored-entry"],
        "size-mismatch",
        build_refuse_zip_size_mismatch,
    ),
    inspect_refusal(
        "refuse-zip-local-central-mismatch",
        ["local-central-mismatch"],
        "local-central-mismatch",
        build_refuse_zip_local_central_mismatch,
    ),
    inspect_refusal(
        "refuse-zip-duplicate-entry",
        ["duplicate-entry"],
        "duplicate-entry",
        build_refuse_zip_duplicate_entry,
    ),
    inspect_refusal(
        "refuse-zip-normalized-duplicate",
        ["duplicate-normalized-name"],
        "duplicate-entry",
        build_refuse_zip_normalized_duplicate,
    ),
    inspect_refusal(
        "refuse-zip-traversal",
        ["path-traversal"],
        "unsafe-path",
        build_refuse_zip_traversal,
    ),
    inspect_refusal(
        "refuse-zip-backslash",
        ["unsafe-path-backslash"],
        "unsafe-path",
        build_refuse_zip_backslash,
    ),
    inspect_refusal(
        "refuse-zip-unsupported-compression",
        ["unsupported-compression-method"],
        "unsupported-compression",
        build_refuse_zip_unsupported_compression,
    ),
    inspect_refusal(
        "refuse-zip-encrypted",
        ["encrypted-flag"],
        "encryption",
        build_refuse_zip_encrypted,
    ),
    inspect_refusal(
        "refuse-zip-aes-extra",
        ["aes-extra-field"],
        "encryption",
        build_refuse_zip_aes_extra,
    ),
    inspect_refusal(
        "refuse-zip-overlap",
        ["overlapping-local-records"],
        "overlap",
        build_refuse_zip_overlap,
    ),
    inspect_refusal(
        "refuse-zip-gap",
        ["gap-before-central-directory"],
        "zip-syntax",
        build_refuse_zip_gap,
    ),
    inspect_refusal(
        "refuse-zip-malformed-extra-central",
        ["malformed-central-extra"],
        "extra-field",
        build_refuse_zip_malformed_extra_central,
    ),
    inspect_refusal(
        "refuse-zip-malformed-extra-local",
        ["malformed-local-extra"],
        "extra-field",
        build_refuse_zip_malformed_extra_local,
    ),
    inspect_refusal(
        "refuse-zip-zip64-extra-length",
        ["malformed-zip64-extra-length"],
        "extra-field",
        build_refuse_zip_zip64_extra_length,
    ),
    inspect_refusal(
        "refuse-zip-zip64-sentinel-without-extra",
        ["zip64-sentinel-without-extra"],
        "zip64",
        build_refuse_zip_zip64_sentinel_without_extra,
    ),
    inspect_refusal(
        "refuse-zip64-bad-locator",
        ["malformed-zip64-locator"],
        "zip64",
        build_refuse_zip64_bad_locator,
    ),
    inspect_refusal(
        "refuse-zip64-short-record",
        ["malformed-zip64-eocd-record"],
        "zip64",
        build_refuse_zip64_short_record,
    ),
    inspect_refusal(
        "refuse-zip64-missing-locator",
        ["zip64-missing-locator"],
        "zip64",
        build_refuse_zip64_missing_locator,
    ),
    inspect_refusal(
        "refuse-zip64-multidisk-locator",
        ["zip64-multi-disk-locator"],
        "zip64",
        build_refuse_zip64_multidisk_locator,
    ),
    inspect_refusal(
        "refuse-zip64-entry-summary-mismatch",
        ["zip64-entry-count-mismatch"],
        "zip64",
        build_refuse_zip64_entry_summary_mismatch,
    ),
    inspect_refusal(
        "refuse-zip-multidisk-eocd",
        ["multi-disk-eocd"],
        "zip-syntax",
        build_refuse_zip_multidisk_eocd,
    ),
    inspect_refusal(
        "refuse-zip-comment-signature",
        ["archive-comment-structural-signature"],
        "zip-syntax",
        build_refuse_zip_comment_signature,
    ),
    inspect_refusal(
        "refuse-zip-data-descriptor-mismatch",
        ["corrupt-data-descriptor"],
        "local-central-mismatch",
        build_refuse_zip_data_descriptor_mismatch,
    ),
    inspect_refusal(
        "refuse-zip-unicode-path-mismatch",
        ["unicode-path-identity-mismatch"],
        "unicode-path-mismatch",
        build_refuse_zip_unicode_path_mismatch,
    ),
    inspect_refusal(
        "refuse-limit-entry-count",
        ["limit-entry-count-10000"],
        "limit-exceeded",
        build_refuse_limit_entry_count,
    ),
    inspect_refusal(
        "refuse-limit-part-expanded",
        ["limit-part-expansion-50mib"],
        "limit-exceeded",
        build_refuse_limit_part_expanded,
    ),
    inspect_refusal(
        "refuse-limit-compression-bomb",
        ["limit-compression-ratio-200"],
        "limit-exceeded",
        build_refuse_limit_compression_bomb,
    ),
    inspect_refusal(
        "refuse-opc-macro-workbook",
        ["macro-enabled-workbook-content-type"],
        "opc-validation",
        build_refuse_opc_macro_workbook,
    ),
    inspect_refusal(
        "refuse-opc-missing-content-type",
        ["missing-part-content-type"],
        "opc-validation",
        build_refuse_opc_missing_content_type,
    ),
    inspect_refusal(
        "refuse-opc-vba-part",
        ["vba-project-part"],
        "opc-validation",
        build_refuse_opc_vba_part,
    ),
    inspect_refusal(
        "refuse-opc-activex-part",
        ["activex-part"],
        "opc-validation",
        build_refuse_opc_activex_part,
    ),
    inspect_refusal(
        "refuse-opc-dtd-entity",
        ["xml-dtd-entity"],
        "xml-syntax",
        build_refuse_opc_dtd_entity,
    ),
    inspect_refusal(
        "refuse-opc-malformed-xml",
        ["malformed-xml-part"],
        "xml-syntax",
        build_refuse_opc_malformed_xml,
    ),
    inspect_refusal(
        "refuse-opc-missing-relationship-target",
        ["missing-internal-relationship-target"],
        "opc-validation",
        build_refuse_opc_missing_relationship_target,
    ),
    inspect_refusal(
        "refuse-opc-duplicate-sheet-name",
        ["duplicate-sheet-name"],
        "opc-validation",
        build_refuse_opc_duplicate_sheet_name,
    ),
    inspect_refusal(
        "refuse-opc-no-visible-sheet",
        ["no-visible-worksheet"],
        "opc-validation",
        build_refuse_opc_no_visible_sheet,
    ),
    edit_refusal(
        "refuse-worksheet-formula",
        ["formula-cell-target"],
        "formula-cell",
        build_refuse_worksheet_formula,
        cell="A1",
    ),
    edit_refusal(
        "refuse-worksheet-shared-formula",
        ["shared-formula-master-target"],
        "formula-cell",
        build_refuse_worksheet_shared_formula,
        cell="A1",
    ),
    edit_refusal(
        "refuse-worksheet-shared-formula-intersection",
        ["shared-formula-range-intersection"],
        "formula-cell",
        build_refuse_worksheet_shared_formula_intersection,
        cell="A2",
    ),
    edit_refusal(
        "refuse-worksheet-array-intersection",
        ["array-formula-range-intersection"],
        "formula-cell",
        build_refuse_worksheet_array_intersection,
        cell="B2",
    ),
    edit_refusal(
        "refuse-worksheet-cell-metadata",
        ["dynamic-array-spill-metadata"],
        "unsupported-worksheet",
        build_refuse_worksheet_cell_metadata,
        cell="A1",
    ),
    edit_refusal(
        "refuse-worksheet-merged",
        ["merged-range-target"],
        "merged-cell",
        build_refuse_worksheet_merged,
        cell="B2",
    ),
    edit_refusal(
        "refuse-worksheet-shared-string",
        ["shared-string-target"],
        "shared-string-cell",
        build_refuse_worksheet_shared_string,
        cell="A1",
    ),
    edit_refusal(
        "refuse-worksheet-rich-inline",
        ["rich-text-inline-target"],
        "unsupported-worksheet",
        build_refuse_worksheet_rich_inline,
        cell="A1",
    ),
    edit_refusal(
        "refuse-worksheet-alternate-content",
        ["markup-compatibility-alternate-content"],
        "unsupported-worksheet",
        build_refuse_worksheet_alternate_content,
        cell="A1",
    ),
    positive(
        "positive-worksheet-extension-list",
        ["worksheet-extension-list-preserved", "opaque-extension-markup"],
        build_positive_worksheet_extension_list,
        cell="A1",
    ),
    edit_refusal(
        "refuse-worksheet-unknown-markup",
        ["unknown-worksheet-markup"],
        "unsupported-worksheet",
        build_refuse_worksheet_unknown_markup,
        cell="A1",
    ),
    edit_refusal(
        "refuse-worksheet-missing-target",
        ["missing-target-cell"],
        "unsupported-worksheet",
        build_refuse_worksheet_missing_target,
        cell="B2",
    ),
]


def manifest_entry(fixture: Fixture, data: bytes) -> dict:
    entry = {
        "id": fixture.id,
        "path": f"fixtures/{fixture.id}.xlsx",
        "provenance": PROVENANCE,
        "license": LICENSE,
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "features": fixture.features,
        "expectedInspection": fixture.expected_inspection,
        "expectedInspectionError": fixture.expected_inspection_error,
        "edit": {
            "outcome": fixture.edit_outcome,
            "sheet": fixture.edit_sheet,
            "cell": fixture.edit_cell,
            "valueType": fixture.edit_value_type,
            "value": fixture.edit_value,
            "expectedErrorCode": fixture.edit_error,
        },
    }
    if fixture.edit_outcome == "accept":
        entry["edit"]["expectedEditedPart"] = fixture.edited_part
    if fixture.extra:
        entry.update(fixture.extra)
    return entry


def build_manifest() -> tuple[dict, dict[str, bytes]]:
    built: dict[str, bytes] = {}
    entries = []
    for fixture in FIXTURES:
        if fixture.id in built:
            raise ValueError(f"duplicate fixture id: {fixture.id}")
        data = fixture.builder()
        built[fixture.id] = data
        entries.append(manifest_entry(fixture, data))
    manifest = {
        "schemaVersion": 1,
        "description": (
            "Tabelform-owned deterministic B6.6 existing-workbook preservation fixtures "
            "with provenance, license, SHA-256, feature coverage and expected inspect/edit outcomes."
        ),
        "generator": {
            "script": "scripts/b6-6-preservation-writer/build-fixtures.py",
            "version": 1,
            "deterministic": (
                "fixed DOS timestamps; hand-written STORED-block raw DEFLATE; embedded "
                "fixed bomb payload; no third-party workbook bytes"
            ),
        },
        "provenance": PROVENANCE,
        "license": LICENSE,
        "fixtureCount": len(entries),
        "totalBytes": sum(entry["bytes"] for entry in entries),
        "fixtures": entries,
    }
    return manifest, built


def write_outputs(manifest: dict, built: dict[str, bytes], fixture_dir: Path, manifest_path: Path) -> None:
    if fixture_dir.exists():
        shutil.rmtree(fixture_dir)
    fixture_dir.mkdir(parents=True)
    for fixture_id, data in built.items():
        (fixture_dir / f"{fixture_id}.xlsx").write_bytes(data)
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )


def check_outputs(manifest: dict, built: dict[str, bytes]) -> list[str]:
    errors: list[str] = []
    if not MANIFEST_PATH.is_file():
        return [f"missing manifest: {MANIFEST_PATH}"]
    committed = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    if committed != manifest:
        errors.append("committed manifest differs from deterministic rebuild")
    existing = {path.name for path in FIXTURES_DIR.glob("*.xlsx")} if FIXTURES_DIR.is_dir() else set()
    expected = {f"{fixture_id}.xlsx" for fixture_id in built}
    if existing != expected:
        errors.append(
            f"fixture file set differs: extra={sorted(existing - expected)} missing={sorted(expected - existing)}"
        )
    for fixture_id, data in built.items():
        path = FIXTURES_DIR / f"{fixture_id}.xlsx"
        if not path.is_file():
            errors.append(f"missing fixture file: {path}")
            continue
        if path.read_bytes() != data:
            errors.append(f"fixture bytes differ from deterministic rebuild: {fixture_id}")
    for entry in manifest["fixtures"]:
        path = DATA_ROOT / entry["path"]
        if not path.is_file():
            errors.append(f"manifest fixture missing: {entry['path']}")
            continue
        raw = path.read_bytes()
        if hashlib.sha256(raw).hexdigest() != entry["sha256"] or len(raw) != entry["bytes"]:
            errors.append(f"manifest hash/size mismatch: {entry['id']}")
    return errors


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--check",
        action="store_true",
        help="deterministically rebuild in memory and verify committed fixtures/manifest",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        help="write fixtures + manifest into an alternate root (default: committed testdata root)",
    )
    args = parser.parse_args()
    manifest, built = build_manifest()
    if args.check:
        errors = check_outputs(manifest, built)
        if errors:
            for error in errors:
                print(f"error: {error}", file=sys.stderr)
            return 1
        print(
            json.dumps(
                {
                    "status": "pass",
                    "fixtureCount": manifest["fixtureCount"],
                    "totalBytes": manifest["totalBytes"],
                    "manifest": str(MANIFEST_PATH.relative_to(ROOT)),
                },
                indent=2,
            )
        )
        return 0
    if args.output_dir is not None:
        target = args.output_dir.resolve()
        write_outputs(manifest, built, target / "fixtures", target / "manifest.json")
    else:
        write_outputs(manifest, built, FIXTURES_DIR, MANIFEST_PATH)
    print(
        json.dumps(
            {
                "status": "generated",
                "fixtureCount": manifest["fixtureCount"],
                "totalBytes": manifest["totalBytes"],
                "manifest": str(MANIFEST_PATH if args.output_dir is None else args.output_dir / "manifest.json"),
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
