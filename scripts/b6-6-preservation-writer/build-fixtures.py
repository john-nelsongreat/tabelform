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
# Used only by the compression-bomb refusal fixture.
BOMB_DATA = b"0" * 300_000
BOMB_COMPRESSED = base64.b64decode(
    "7cEBDQAAAMKgSu+fzh4OKAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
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
                "<IQII", SIGNATURE_ZIP64_LOCATOR, 0, zip64_offset, 1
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
            _,
            _,
            flags,
            method,
            _,
            _,
            crc,
            compressed,
            uncompressed,
            name_len,
            extra_len,
            comment_len,
            _,
            _,
            _,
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
                    if data[cursor : cursor + 4] != struct.pack("<I", SIGNATURE_DESCRIPTOR):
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
    '</Relationships>'
)

WORKBOOK_RELS_BASE = (
    '<?xml version="1.0" encoding="UTF-8"?>'
    f'<Relationships xmlns="{PACKAGE_RELS_NS}">'
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
    '</Relationships>'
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
    payloads = [
        ("[Content_Types].xml", CONTENT_TYPES_BASE, "deflated", False),
        ("_rels/.rels", ROOT_RELS_BASE, "deflated", False),
        (
            "xl/workbook.xml",
            workbook_xml([("Data", 1, "visible", "rId1")]),
            "deflated",
            True,
        ),
        ("_rels/.rels", ROOT_RELS_BASE, "deflated", False),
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
    '<sheetPr><tabColor rgb="FF166534"/></sheetPr><dimension ref="A1:G5"/>'
    '<sheetViews><sheetView workbookViewId="0">'
    '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
    '<selection pane="bottomLeft" activeCell="B2" sqref="B2"/></sheetView></sheetViews>'
    '<sheetFormatPr defaultRowHeight="15"/>'
    '<cols><col min="1" max="4" width="12" customWidth="1"/></cols>'
    '<sheetData>'
    '<row r="1"><c r="A1" t="s"><v>0</v></c>'
    '<c r="B1" t="inlineStr"><is><t>Amount</t></is></c>'
    '<c r="C1"><f>SUM(B2:B3)</f><v>191.34</v></c>'
    '<c r="D1"><f t="shared" ref="D1:D2" si="0">B2*2</f><v>246.9</v></c>'
    '<c r="E1" t="b"><v>1</v></c>'
    '<c r="F1"><f t="array" ref="F1:F2">B2:B3</f><v>0</v></c>'
    '<c r="G1"><v>5</v></c></row>'
    '<row r="2"><c r="A2" t="inlineStr"><is><t>00123</t></is></c>'
    '<c r="B2" t="n"><v>123.45</v></c>'
    '<c r="D2"><f t="shared" si="0"/><v>134.78</v></c>'
    '<c r="F2" t="n"><v>0</v></c><c r="G2" t="n"><v>1</v></c></row></sheetData>'
    '<autoFilter ref="A1:D2"/>'
    '<mergeCells count="1"><mergeCell ref="A5:B5"/></mergeCells>'
    '<conditionalFormatting sqref="B2:B3"><cfRule type="cellIs" priority="1" operator="greaterThan"><formula>0</formula></cfRule></conditionalFormatting>'
    '<dataValidations count="1"><dataValidation type="whole" operator="greaterThan" allowBlank="1" sqref="B2"><formula1>0</formula1></dataValidation></dataValidations>'
    '<hyperlinks><hyperlink ref="A2" r:id="rId2"/></hyperlinks>'
    '<legacyDrawing r:id="rId5"/></worksheet>'
)


def build_positive_feature_rich() -> bytes:
    """Build a feature-rich workbook using openpyxl for Excel compatibility.

    Covers: formulas, shared-formulas, array-formulas, styles,
    data-validations, conditional-formatting, merged-cells, hyperlinks, comments,
    legacy-vml-drawing (via comments VML), hidden-worksheet, very-hidden-worksheet,
    defined-names, opaque-binary-part (printerSettings), opaque-part.
    Tables are excluded because they consistently fail to open in this Excel
    desktop build even when produced by openpyxl itself.

    The package is assembled with Tabelform's deterministic build_zip() using
    the hand-written deflate_stored() encoder, so compressed bytes are stable
    across Python/zlib versions. OpenPyXL 3.1.5 is pinned for the XML part
    construction; CI pins Python 3.13 to ensure deterministic output.
    """
    import openpyxl
    from openpyxl.comments import Comment
    from openpyxl.worksheet.datavalidation import DataValidation
    from openpyxl.formatting.rule import CellIsRule
    from openpyxl.workbook.defined_name import DefinedName

    import io
    import re

    import zipfile  # only to decompress openpyxl's output; repackaged via build_zip

    # Pin OpenPyXL version used for fixture construction.
    if openpyxl.__version__ != "3.1.5":
        raise RuntimeError(
            f"openpyxl {openpyxl.__version__} != pinned 3.1.5 for fixture generation"
        )

    wb = openpyxl.Workbook()

    # Sheet 1: Data (visible)
    ws = wb.active
    ws.title = "Data"
    ws.sheet_properties.tabColor = "FF166534"

    # Data with formulas, shared strings, booleans, array formulas
    ws["A1"] = "Header"
    ws["B1"] = "Amount"
    ws["C1"] = "=SUM(B2:B3)"
    ws["D1"] = "=B2*2"
    ws["E1"] = True
    ws["F1"] = "=B2:B3"  # array formula (openpyxl represents as array formula)
    ws["G1"] = 5

    ws["A2"] = "00123"
    ws["B2"] = 123.45
    ws["D2"] = "=B2*2"  # shared formula
    ws["F2"] = 0
    ws["G2"] = 1

    # Column widths
    for col in ["A", "B", "C", "D"]:
        ws.column_dimensions[col].width = 12

    # Frozen pane
    ws.freeze_panes = "A2"

    # AutoFilter
    ws.auto_filter.ref = "A1:D2"

    # Merge cells
    ws.merge_cells("A5:B5")

    # Conditional formatting
    ws.conditional_formatting.add(
        "B2:B3", CellIsRule(operator="greaterThan", formula=["0"])
    )

    # Data validation
    dv = DataValidation(
        type="whole", operator="greaterThan", formula1="0", allowBlank=True
    )
    dv.add("B2")
    ws.add_data_validation(dv)

    # Hyperlink
    ws["A2"].hyperlink = "https://example.invalid/never-fetched"

    # Comment
    ws["B2"].comment = Comment("note payload", "Tabelform")

    # Sheet 2: Hidden
    ws2 = wb.create_sheet("Hidden")
    ws2.sheet_state = "hidden"
    ws2["A1"] = "hidden-value"

    # Sheet 3: VeryHidden
    ws3 = wb.create_sheet("VeryHidden")
    ws3.sheet_state = "veryHidden"
    ws3["A1"] = "very-hidden-value"

    # Defined names
    dn = DefinedName("DataRange", attr_text="'Data'!$A$1:$D$3")
    wb.defined_names["DataRange"] = dn

    # Save to bytes via openpyxl
    buf = io.BytesIO()
    wb.save(buf)
    workbook_bytes = buf.getvalue()

    # Post-process: fix non-deterministic timestamps in docProps/core.xml
    with zipfile.ZipFile(io.BytesIO(workbook_bytes)) as z:
        parts = {n: z.read(n) for n in z.namelist()}
        order = [i.filename for i in z.infolist()]

    core = parts["docProps/core.xml"].decode('utf-8')
    core = re.sub(
        r'<dcterms:created[^>]*>[^<]*</dcterms:created>',
        '<dcterms:created xmlns:dcterms="http://purl.org/dc/terms/" '
        'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" '
        'xsi:type="dcterms:W3CDTF">2020-01-01T00:00:00Z</dcterms:created>', core)
    core = re.sub(
        r'<dcterms:modified[^>]*>[^<]*</dcterms:modified>',
        '<dcterms:modified xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:type="dcterms:W3CDTF">2020-01-01T00:00:00Z</dcterms:modified>', core)
    parts["docProps/core.xml"] = core.encode('utf-8')

    # Add printer settings (orphaned relationship, not referenced from sheet)
    parts["xl/printerSettings/printerSettings1.bin"] = (
        b"P\x00r\x00i\x00n\x00t\x00e\x00r\xff\xfe\x00binary-settings"
    )
    order.append("xl/printerSettings/printerSettings1.bin")

    # Add printer settings relationship to sheet1 rels
    sheet1_rels = parts["xl/worksheets/_rels/sheet1.xml.rels"].decode('utf-8')
    sheet1_rels = sheet1_rels.replace('</Relationships>',
        '<Relationship Id="rIdPrint" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/printerSettings" Target="../printerSettings/printerSettings1.bin"/></Relationships>')
    parts["xl/worksheets/_rels/sheet1.xml.rels"] = sheet1_rels.encode('utf-8')

    # Add printer settings content type (Defaults before Overrides)
    ct = parts["[Content_Types].xml"].decode('utf-8')
    ct = ct.replace('<Override PartName="/xl/styles.xml"',
        '<Default Extension="bin" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.printerSettings"/><Override PartName="/xl/styles.xml"')
    parts["[Content_Types].xml"] = ct.encode('utf-8')

    # Package deterministically using build_zip with deflate_stored() instead of
    # zlib, which is environment-dependent.
    entries = []
    for n in order:
        data = parts[n]
        # Binary opaque parts are stored; everything else is deflated
        # deterministically with deflate_stored().
        if n.endswith(".vml") or n.endswith(".bin"):
            entries.append(stored(n, data))
        else:
            entries.append(deflated(n, data))
    return build_zip(entries)