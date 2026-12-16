#!/usr/bin/env python3
import struct
import sys
import zipfile
import zlib

path = sys.argv[1]
raw_name = b"readme.txt"
unicode_name = b"malware.exe"
data = b"safe payload"
extra_data = b"\x01" + struct.pack("<I", zlib.crc32(raw_name)) + unicode_name
extra = b"\x75\x70" + struct.pack("<H", len(extra_data)) + extra_data
info = zipfile.ZipInfo(raw_name.decode("ascii"))
info.compress_type = zipfile.ZIP_DEFLATED
info.extra = extra
with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
    archive.writestr(info, data)
print({"path": path, "rawName": raw_name.decode(), "unicodePath": unicode_name.decode(), "extraHex": extra.hex()})
