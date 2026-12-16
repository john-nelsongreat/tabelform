#!/usr/bin/env python3
import json
import sys
import zipfile

source_path, output_path = sys.argv[1:3]
def snapshot(path):
    with zipfile.ZipFile(path) as archive:
        return {
            "names": archive.namelist(),
            "parts": {info.filename: (archive.read(info.filename), info.CRC, info.file_size, info.compress_type)
                      for info in archive.infolist()},
            "extras": {info.filename: info.extra for info in archive.infolist()},
            "archive_comment": archive.comment,
        }

source = snapshot(source_path)
output = snapshot(output_path)
source_names = source["names"]
output_names = output["names"]
payload_exact = source_names == output_names and all(
    source["parts"][name] == output["parts"].get(name) for name in source_names
)
extra_changes = [
    name for name in source_names
    if source["extras"].get(name, b"") != output["extras"].get(name, b"")
]
report = {
    "status": "pass" if payload_exact else "fail",
    "entries": len(source_names),
    "namesAndOrderExact": source_names == output_names,
    "allUncompressedPartsAndCRCExact": payload_exact,
    "extraFieldsChanged": extra_changes,
    "archiveCommentExact": source["archive_comment"] == output["archive_comment"],
    "sourceBytes": __import__("os").path.getsize(source_path),
    "outputBytes": __import__("os").path.getsize(output_path),
}
print(json.dumps(report, indent=2))
if not payload_exact:
    raise SystemExit("raw-copy changed package part payloads or entry order")
