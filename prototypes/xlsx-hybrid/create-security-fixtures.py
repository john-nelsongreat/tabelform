#!/usr/bin/env python3
"""Generate adversarial ZIP/XLSX inputs for the production preflight Worker test."""
from __future__ import annotations
import struct
import sys
import warnings
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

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

    print(f"created ten security fixtures in {out}")

if __name__ == "__main__":
    main()
