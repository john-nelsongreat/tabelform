#!/usr/bin/env python3
"""Create malformed/hostile XLSX ZIP variants for B6.6 fail-closed tests."""
from __future__ import annotations
import json, struct, sys, warnings, zipfile
from pathlib import Path

PART = "customXml/tabelform-writer-research.xml"
MiB = 1024 * 1024

def write_entries(source: Path, target: Path, extra=None, replace_part=None):
    with zipfile.ZipFile(source) as zin:
        entries = [(i, zin.read(i.filename)) for i in zin.infolist() if not (replace_part and i.filename == replace_part[0])]
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zout:
        for info, data in entries:
            zout.writestr(info, data)
        if extra:
            for name, data in extra:
                zout.writestr(name, data)

def build(source: Path, target: Path, kind: str):
    if kind == "crc":
        data = bytearray(source.read_bytes())
        wanted = PART.encode()
        pos = 0
        changed = False
        while True:
            pos = data.find(b"PK\x01\x02", pos)
            if pos < 0: break
            name_len, extra_len, comment_len = struct.unpack_from("<HHH", data, pos + 28)
            name = bytes(data[pos + 46:pos + 46 + name_len])
            if name == wanted:
                crc = struct.unpack_from("<I", data, pos + 16)[0]
                struct.pack_into("<I", data, pos + 16, crc ^ 0x01020304)
                changed = True
                break
            pos += 46 + name_len + extra_len + comment_len
        if not changed: raise RuntimeError("central-directory entry not found for CRC corruption")
        target.write_bytes(data)
    elif kind == "duplicate":
        warnings.simplefilter("ignore", UserWarning)
        write_entries(source, target, extra=[(PART, b"<duplicate>second-entry</duplicate>")])
    elif kind == "duplicate-critical":
        write_entries(source, target, extra=[("xl/workbook.xml", b"<duplicateWorkbookPart/>")])
    elif kind == "traversal":
        write_entries(source, target, extra=[("../tabelform-escape.xml", b"<escape/>")])
    elif kind in ("zip64", "zip64-eocd-flood"):
        raw = bytearray(source.read_bytes())
        eocd = raw.rfind(b"PK\x05\x06")
        if eocd < 0: raise RuntimeError("EOCD not found")
        disk_entries, total_entries, cd_size, cd_offset = struct.unpack_from("<HHII", raw, eocd + 8)
        if disk_entries != total_entries: raise RuntimeError("multi-disk source fixture")
        zip64_record_offset = eocd
        zip64_eocd = struct.pack(
            "<4sQHHIIQQQQ", b"PK\x06\x06", 44, 45, 45, 0, 0,
            total_entries, total_entries, cd_size, cd_offset
        )
        locator = struct.pack("<4sIQI", b"PK\x06\x07", 0, zip64_record_offset, 1)
        standard_eocd = bytearray(raw[eocd:])
        struct.pack_into("<HHII", standard_eocd, 8, 0xFFFF, 0xFFFF, 0xFFFFFFFF, 0xFFFFFFFF)
        if kind == "zip64-eocd-flood":
            comment = b"PK\\x06\\x06" * 15_000
            struct.pack_into("<H", standard_eocd, 20, len(comment))
            standard_eocd = standard_eocd[:22] + comment
        target.write_bytes(raw[:eocd] + zip64_eocd + locator + standard_eocd)
    elif kind == "oversized":
        with zipfile.ZipFile(source) as zin:
            entries = [(i, zin.read(i.filename)) for i in zin.infolist() if i.filename != PART]
        with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zout:
            for info, data in entries: zout.writestr(info, data)
            info = zipfile.ZipInfo(PART)
            info.compress_type = zipfile.ZIP_DEFLATED
            with zout.open(info, "w") as stream:
                block = bytes(MiB)
                for _ in range(513): stream.write(block)
    else:
        raise ValueError(kind)
    with zipfile.ZipFile(target) as z:
        print(json.dumps({
            "kind": kind, "path": str(target), "compressedBytes": target.stat().st_size,
            "entryCount": len(z.infolist()),
            "declaredUncompressedBytes": sum(i.file_size for i in z.infolist()),
            "testzip": None if kind == "oversized" else z.testzip()
        }, default=str))

if __name__ == "__main__":
    if len(sys.argv) != 4: raise SystemExit("usage: xlsx-writer-security-fixtures.py SOURCE TARGET KIND")
    build(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3])
