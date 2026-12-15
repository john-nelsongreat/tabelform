#!/usr/bin/env python3
"""Generate adversarial ZIP/XLSX inputs for the production preflight Worker test."""
from __future__ import annotations
import io
import random
import struct
import sys
import warnings
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

CONTENT_TYPES = b'''<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="bin" ContentType="application/octet-stream"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>'''
ROOT_RELS = b'''<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>'''
WORKBOOK = b'''<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets>
</workbook>'''
WORKBOOK_RELS = b'''<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>'''
WORKSHEET = b'''<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>before</t></is></c><c r="C1"><f>1+1</f><v>2</v></c></row></sheetData></worksheet>'''
OPAQUE = b"tabelform-browser-worker-opaque-part\x00\x01\xff"

def write_base(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(path, "w", compression=ZIP_DEFLATED, compresslevel=6) as archive:
        for name, data in (
            ("[Content_Types].xml", CONTENT_TYPES),
            ("_rels/.rels", ROOT_RELS),
            ("xl/workbook.xml", WORKBOOK),
            ("xl/_rels/workbook.xml.rels", WORKBOOK_RELS),
            ("xl/worksheets/sheet1.xml", WORKSHEET),
            ("customXml/tabelform-sentinel.bin", OPAQUE),
        ):
            archive.writestr(name, data)

def set_compression_method(path: Path, target: str, method: int) -> None:
    data = bytearray(path.read_bytes())
    position = 0
    local_found = False
    while position + 30 <= len(data) and data[position:position + 4] == bytes((0x50, 0x4B, 0x03, 0x04)):
        name_length, extra_length = struct.unpack_from("<HH", data, position + 26)
        name_start = position + 30
        name = bytes(data[name_start:name_start + name_length]).decode("utf-8")
        if name == target:
            struct.pack_into("<H", data, position + 8, method)
            local_found = True
            break
        compressed_size = struct.unpack_from("<I", data, position + 18)[0]
        position += 30 + name_length + extra_length + compressed_size

    eocd = data.rfind(bytes((0x50, 0x4B, 0x05, 0x06)))
    if eocd < 0:
        raise RuntimeError("end-of-central-directory record not found")
    entry_count = struct.unpack_from("<H", data, eocd + 10)[0]
    position = struct.unpack_from("<I", data, eocd + 16)[0]
    central_found = False
    for _ in range(entry_count):
        if data[position:position + 4] != bytes((0x50, 0x4B, 0x01, 0x02)):
            raise RuntimeError("invalid central-directory entry signature")
        name_length, extra_length, comment_length = struct.unpack_from("<HHH", data, position + 28)
        name_start = position + 46
        name = bytes(data[name_start:name_start + name_length]).decode("utf-8")
        if name == target:
            struct.pack_into("<H", data, position + 10, method)
            central_found = True
            break
        position += 46 + name_length + extra_length + comment_length
    if not local_found or not central_found:
        raise RuntimeError(f"could not find local and central entries for {target}")
    path.write_bytes(data)


def alter_central_crc(path: Path, target: str) -> None:
    data = bytearray(path.read_bytes())
    eocd = data.rfind(bytes((0x50, 0x4B, 0x05, 0x06)))
    if eocd < 0:
        raise RuntimeError("end-of-central-directory record not found")
    entry_count = struct.unpack_from("<H", data, eocd + 10)[0]
    position = struct.unpack_from("<I", data, eocd + 16)[0]
    for _ in range(entry_count):
        if data[position:position + 4] != bytes((0x50, 0x4B, 0x01, 0x02)):
            raise RuntimeError("invalid central-directory entry signature")
        name_length, extra_length, comment_length = struct.unpack_from("<HHH", data, position + 28)
        name_start = position + 46
        name = bytes(data[name_start:name_start + name_length]).decode("utf-8")
        if name == target:
            crc = struct.unpack_from("<I", data, position + 16)[0]
            struct.pack_into("<I", data, position + 16, crc ^ 0x01010101)
            path.write_bytes(data)
            return
        position += 46 + name_length + extra_length + comment_length
    raise RuntimeError(f"central directory entry not found: {target}")

def central_entries(data: bytearray) -> list[tuple[str, int, int]]:
    eocd = data.rfind(bytes((0x50, 0x4B, 0x05, 0x06)))
    if eocd < 0:
        raise RuntimeError("end-of-central-directory record not found")
    count = struct.unpack_from("<H", data, eocd + 10)[0]
    position = struct.unpack_from("<I", data, eocd + 16)[0]
    entries = []
    for _ in range(count):
        if data[position:position + 4] != bytes((0x50, 0x4B, 0x01, 0x02)):
            raise RuntimeError("invalid central-directory entry signature")
        name_length, extra_length, comment_length = struct.unpack_from("<HHH", data, position + 28)
        name = bytes(data[position + 46:position + 46 + name_length]).decode("utf-8")
        local_offset = struct.unpack_from("<I", data, position + 42)[0]
        entries.append((name, position, local_offset))
        position += 46 + name_length + extra_length + comment_length
    return entries


def mutate_local_field(path: Path, target: str, field_offset: int, value: int, width: int = 2) -> None:
    data = bytearray(path.read_bytes())
    entry = next((item for item in central_entries(data) if item[0] == target), None)
    if entry is None:
        raise RuntimeError(f"central directory entry not found: {target}")
    local_offset = entry[2]
    if width == 2:
        struct.pack_into("<H", data, local_offset + field_offset, value)
    else:
        struct.pack_into("<I", data, local_offset + field_offset, value)
    path.write_bytes(data)


def mutate_local_filename(path: Path, target: str) -> None:
    data = bytearray(path.read_bytes())
    entry = next((item for item in central_entries(data) if item[0] == target), None)
    if entry is None:
        raise RuntimeError(f"central directory entry not found: {target}")
    local_offset = entry[2]
    data[local_offset + 30] ^= 0x01
    path.write_bytes(data)


def duplicate_local_offset(path: Path) -> None:
    data = bytearray(path.read_bytes())
    entries = central_entries(data)
    if len(entries) < 2:
        raise RuntimeError("fixture needs at least two central-directory entries")
    struct.pack_into("<I", data, entries[1][1] + 42, entries[0][2])
    path.write_bytes(data)


def mismatch_eocd_count(path: Path) -> None:
    data = bytearray(path.read_bytes())
    eocd = data.rfind(bytes((0x50, 0x4B, 0x05, 0x06)))
    if eocd < 0:
        raise RuntimeError("end-of-central-directory record not found")
    count = struct.unpack_from("<H", data, eocd + 10)[0]
    if count < 1:
        raise RuntimeError("fixture has no entries")
    struct.pack_into("<H", data, eocd + 10, count - 1)
    path.write_bytes(data)


class NonSeekableBuffer(io.BytesIO):
    def seekable(self) -> bool:
        return False

    def seek(self, *args, **kwargs):
        raise io.UnsupportedOperation("non-seekable ZIP output")


def write_descriptor_budget_fixture(
    path: Path,
    base_path: Path,
    block: bytes,
    entries: list[tuple[str, int]],
) -> None:
    buffer = NonSeekableBuffer()
    with ZipFile(base_path, "r") as source:
        with ZipFile(buffer, "w", compression=ZIP_DEFLATED, compresslevel=6) as archive:
            for name in source.namelist():
                archive.writestr(name, source.read(name))
            for name, repeats in entries:
                info = ZipInfo(name)
                info.compress_type = ZIP_DEFLATED
                with archive.open(info, "w") as output:
                    for _ in range(repeats):
                        output.write(block)

    data = bytearray(buffer.getvalue())
    for name, _ in entries:
        item = next((entry for entry in central_entries(data) if entry[0] == name), None)
        if item is None:
            raise RuntimeError(f"central directory entry not found: {name}")
        _, central_offset, local_offset = item
        name_length, extra_length = struct.unpack_from("<HH", data, local_offset + 26)
        data_start = local_offset + 30 + name_length + extra_length
        compressed_size = struct.unpack_from("<I", data, central_offset + 20)[0]
        data_end = data_start + compressed_size
        descriptor_start = data_end
        if data[descriptor_start:descriptor_start + 4] == bytes((0x50, 0x4B, 0x07, 0x08)):
            descriptor_start += 4
        else:
            raise RuntimeError(f"ZIP data descriptor signature missing: {name}")
        # Keep CRC and compressed size truthful, but understate uncompressed
        # size consistently in the descriptor and central directory.
        struct.pack_into("<I", data, descriptor_start + 8, 1)
        struct.pack_into("<I", data, central_offset + 24, 1)
    path.write_bytes(data)


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("usage: create-security-fixtures.py OUTPUT_DIRECTORY")
    out = Path(sys.argv[1])
    write_base(out / "valid.xlsx")

    duplicate = out / "duplicate.xlsx"
    write_base(duplicate)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)
        with ZipFile(duplicate, "a", compression=ZIP_DEFLATED) as archive:
            archive.writestr("customXml/tabelform-sentinel.bin", OPAQUE)

    traversal = out / "traversal.xlsx"
    write_base(traversal)
    with ZipFile(traversal, "a", compression=ZIP_DEFLATED) as archive:
        archive.writestr("../tabelform-escape.bin", b"must never be extracted")

    corrupt_crc = out / "corrupt-crc.xlsx"
    write_base(corrupt_crc)
    alter_central_crc(corrupt_crc, "customXml/tabelform-sentinel.bin")

    high_ratio = out / "high-ratio.xlsx"
    write_base(high_ratio)
    with ZipFile(high_ratio, "a", compression=ZIP_DEFLATED, compresslevel=9) as archive:
        archive.writestr("customXml/high-ratio.bin", b"0" * (1024 * 1024))

    (out / "macro.xlsm").write_bytes((out / "valid.xlsx").read_bytes())

    dtd = out / "dtd.xlsx"
    write_base(dtd)
    with ZipFile(dtd, "a", compression=ZIP_DEFLATED) as archive:
        archive.writestr(
            "customXml/dtd.xml",
            b'<?xml version="1.0"?><!DOCTYPE payload [<!ENTITY x "blocked">]><payload>&x;</payload>',
        )

    unsupported = out / "unsupported-compression.xlsx"
    write_base(unsupported)
    with ZipFile(unsupported, "a", compression=ZIP_DEFLATED) as archive:
        archive.writestr("customXml/unsupported.bin", b"unsupported compression", compress_type=0)
    set_compression_method(unsupported, "customXml/unsupported.bin", 99)

    zip64 = out / "zip64.xlsx"
    write_base(zip64)
    with ZipFile(zip64, "a", compression=ZIP_DEFLATED) as archive:
        with archive.open("customXml/zip64.bin", "w", force_zip64=True) as entry:
            entry.write(b"ZIP64 local record must be refused")

    too_many = out / "too-many-entries.xlsx"
    write_base(too_many)
    with ZipFile(too_many, "a", compression=ZIP_DEFLATED) as archive:
        for index in range(9995):
            archive.writestr(f"customXml/entry-{index:05d}.bin", b"x")

    local_method = out / "local-method-mismatch.xlsx"
    write_base(local_method)
    mutate_local_field(local_method, "xl/workbook.xml", 8, 99)

    local_crc = out / "local-crc-mismatch.xlsx"
    write_base(local_crc)
    mutate_local_field(local_crc, "xl/workbook.xml", 14, 0x12345678, width=4)

    local_size = out / "local-size-mismatch.xlsx"
    write_base(local_size)
    mutate_local_field(local_size, "xl/workbook.xml", 22, 1, width=4)

    local_name = out / "local-name-mismatch.xlsx"
    write_base(local_name)
    mutate_local_filename(local_name, "xl/workbook.xml")

    duplicate_offset = out / "duplicate-local-offset.xlsx"
    write_base(duplicate_offset)
    duplicate_local_offset(duplicate_offset)

    eocd_count = out / "eocd-count-mismatch.xlsx"
    write_base(eocd_count)
    mismatch_eocd_count(eocd_count)

    # A 16 KiB deterministic random block is repeated so DEFLATE compresses
    # well below the 200:1 ratio gate while expanding beyond the byte budgets.
    block = random.Random(0x7ABEF0).randbytes(16 * 1024)

    entry_limit = out / "entry-size-limit.xlsx"
    write_base(entry_limit)
    with ZipFile(entry_limit, "a", compression=ZIP_DEFLATED, compresslevel=6) as archive:
        with archive.open("customXml/oversized-entry.bin", "w") as entry:
            for _ in range(3201):
                entry.write(block)

    aggregate_limit = out / "aggregate-size-limit.xlsx"
    write_base(aggregate_limit)
    with ZipFile(aggregate_limit, "a", compression=ZIP_DEFLATED, compresslevel=6) as archive:
        for index in range(5):
            with archive.open(f"customXml/aggregate-{index}.bin", "w") as entry:
                for _ in range(2624):
                    entry.write(block)

    descriptor_entry = out / "descriptor-entry-underreported.xlsx"
    write_descriptor_budget_fixture(
        descriptor_entry,
        out / "valid.xlsx",
        block,
        [("customXml/descriptor-oversized.bin", 3201)],
    )

    descriptor_aggregate = out / "descriptor-aggregate-underreported.xlsx"
    write_descriptor_budget_fixture(
        descriptor_aggregate,
        out / "valid.xlsx",
        block,
        [(f"customXml/descriptor-aggregate-{index}.bin", 2624) for index in range(5)],
    )

    utf16le = out / "dtd-utf16le.xlsx"
    write_base(utf16le)
    utf16_text = '<?xml version="1.0" encoding="UTF-16"?><!DOCTYPE payload [<!ENTITY x "blocked">]><payload>&x;</payload>'
    with ZipFile(utf16le, "a", compression=ZIP_DEFLATED) as archive:
        archive.writestr("customXml/utf16le.xml", b"\xff\xfe" + utf16_text.encode("utf-16le"))

    utf16be = out / "dtd-utf16be.xlsx"
    write_base(utf16be)
    with ZipFile(utf16be, "a", compression=ZIP_DEFLATED) as archive:
        archive.writestr("customXml/utf16be.xml", b"\xfe\xff" + utf16_text.encode("utf-16be"))

    lowercase_dtd = out / "dtd-lowercase.xlsx"
    write_base(lowercase_dtd)
    with ZipFile(lowercase_dtd, "a", compression=ZIP_DEFLATED) as archive:
        archive.writestr(
            "customXml/lowercase.xml",
            b'<?xml version="1.0"?><!doctype payload [<!entity x "blocked">]><payload>&x;</payload>',
        )

    boundary_dtd = out / "dtd-chunk-boundary.xlsx"
    write_base(boundary_dtd)
    alphabet = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
    rng = random.Random(0xD7D7)
    prefix = b'<?xml version="1.0"?>\n<!--'
    marker_offset = 65_532
    filler = bytes(rng.choice(alphabet) for _ in range(marker_offset - len(prefix) - len(b'-->\n')))
    boundary_xml = prefix + filler + b'-->\n<!DOCTYPE payload [<!ENTITY x "blocked">]><payload>&x;</payload>'
    if boundary_xml.find(b"<!DOCTYPE") != marker_offset:
        raise RuntimeError("DTD marker was not placed at the intended chunk boundary")
    with ZipFile(boundary_dtd, "a", compression=ZIP_DEFLATED) as archive:
        archive.writestr("customXml/boundary.xml", boundary_xml)

    encoded_paths = [
        ("encoded-traversal", "%2e%2e/encoded-escape.bin"),
        ("encoded-backslash", "safe%5c..%5cescape.bin"),
        ("encoded-absolute", "%2frooted.bin"),
        ("encoded-null", "customXml/%00nul.bin"),
        ("double-encoded-traversal", "%252e%252e/double-escape.bin"),
        ("encoded-drive", "C%3a/drive-escape.bin"),
        ("encoded-scheme", "http%3a%2f%2fevil/remote.bin"),
    ]
    for fixture_name, package_path in encoded_paths:
        fixture = out / f"{fixture_name}.xlsx"
        write_base(fixture)
        with ZipFile(fixture, "a", compression=ZIP_DEFLATED) as archive:
            archive.writestr(package_path, b"unsafe path must be refused")

    print(f"created thirty-one security fixtures in {out}")

if __name__ == "__main__":
    main()
