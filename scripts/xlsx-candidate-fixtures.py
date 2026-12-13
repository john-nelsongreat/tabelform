#!/usr/bin/env python3
"""Build independent OOXML fixtures and compare package-level round-trip fidelity.

Uses openpyxl only to author/inspect fixtures. Candidate parsing/writing is performed
by the JavaScript harness, not by openpyxl. No workbook is opened in Excel or macros run.
"""
from __future__ import annotations

import hashlib
import json
import os
import random
import sys
import zipfile
from datetime import date
from io import BytesIO
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.chart import BarChart, Reference
from openpyxl.comments import Comment
from openpyxl.drawing.image import Image as XLImage
from openpyxl.styles import Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.table import Table, TableStyleInfo
from openpyxl.workbook.defined_name import DefinedName
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(os.environ.get("XLSX_PROBE_DIR", "/tmp/tabelform-xlsx-probes"))
OUT.mkdir(parents=True, exist_ok=True)


def make_png() -> bytes:
    image = Image.new("RGB", (2, 2), (20, 120, 60))
    stream = BytesIO()
    image.save(stream, format="PNG")
    return stream.getvalue()


def write_feature_fixture(path: Path, include_drawings: bool = False, include_comments: bool = False, worker_payload_bytes: int = 0) -> None:
    wb = Workbook()
    ws = wb.active
    ws.title = "Data"
    ws.append(["ID", "Amount", "Formula", "Date"])
    ws.append(["00123", 123.45, "=SUM(B2:B3)", date(2024, 1, 2)])
    ws.append(["00007", 67.89, "=B2+B3", date(2024, 1, 3)])
    ws["A1"].font = Font(bold=True, color="FFFFFF")
    ws["A1"].fill = PatternFill("solid", fgColor="166534")
    ws["B2"].number_format = "#,##0.00"
    ws["D2"].number_format = "yyyy-mm-dd"
    if include_comments:
        ws["A2"].comment = Comment("Harmless note payload: __proto__ constructor prototype", "Tabelform")
    ws["A2"].hyperlink = "https://example.invalid/no-network"
    ws.merge_cells("A5:B5")
    ws["A5"] = "Merged heading"
    if worker_payload_bytes:
        ws["E2"] = "".join(chr(65 + (value & 0x0F)) for value in random.Random(12345).randbytes(worker_payload_bytes))
    table = Table(displayName="SalesTable", ref="A1:D3")
    table.tableStyleInfo = TableStyleInfo(name="TableStyleMedium2", showRowStripes=True)
    ws.add_table(table)
    validation = DataValidation(type="whole", operator="greaterThan", formula1="0")
    validation.error = "Enter a positive whole number"
    ws.add_data_validation(validation)
    validation.add(ws["B2"])
    if include_drawings:
        chart = BarChart()
        chart.title = "Amounts"
        chart.add_data(Reference(ws, min_col=2, min_row=1, max_row=3), titles_from_data=True)
        chart.set_categories(Reference(ws, min_col=1, min_row=2, max_row=3))
        ws.add_chart(chart, "F2")
        ws.add_image(XLImage(BytesIO(make_png())), "F18")

    hidden = wb.create_sheet("Hidden")
    hidden.sheet_state = "hidden"
    hidden["A1"] = "hidden-value"
    very_hidden = wb.create_sheet("VeryHidden")
    very_hidden.sheet_state = "veryHidden"
    very_hidden["A1"] = "very-hidden-value"
    wb.create_sheet("Empty")
    wb.defined_names.add(DefinedName("DataRange", attr_text="'Data'!$A$1:$D$3"))
    wb.calculation.fullCalcOnLoad = True
    wb.calculation.forceFullCalc = True
    wb.save(path)

    # openpyxl does not write cached formula results. Patch only the <v> values in the
    # authored fixture so candidates can be checked for formula/cached-value separation.
    tmp = path.with_suffix(".patched.xlsx")
    with zipfile.ZipFile(path, "r") as source, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as target:
        for item in source.infolist():
            data = source.read(item.filename)
            if item.filename == "xl/worksheets/sheet1.xml":
                xml = data.decode("utf-8")
                import re
                xml = re.sub(
                    r'(<c[^>]*r="C2"[^>]*>.*?<f>.*?</f>).*?</c>',
                    r'\1<v>191.34</v></c>',
                    xml,
                    count=1,
                    flags=re.DOTALL,
                )
                xml = re.sub(
                    r'(<c[^>]*r="C3"[^>]*>.*?<f>.*?</f>).*?</c>',
                    r'\1<v>191.34</v></c>',
                    xml,
                    count=1,
                    flags=re.DOTALL,
                )
                data = xml.encode("utf-8")
            target.writestr(item, data)
    tmp.replace(path)


def write_variant(source: Path, destination: Path, kind: str) -> None:
    with zipfile.ZipFile(source, "r") as src, zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as dst:
        for item in src.infolist():
            dst.writestr(item, src.read(item.filename))
        if kind == "ratio":
            dst.writestr("xl/media/ratio-probe.bin", b"\0" * (5 * 1024 * 1024))
        elif kind == "traversal":
            dst.writestr("xl/worksheets/../../outside-probe.xml", b"<probe/>")
        elif kind == "external":
            # A harmless external relationship target. Parsers must not fetch it.
            rels = src.read("xl/worksheets/_rels/sheet1.xml.rels").decode("utf-8")
            rels = rels.replace(
                "</Relationships>",
                '<Relationship Id="rId999" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="http://127.0.0.1:8765/never" TargetMode="External"/></Relationships>',
            )
            # Replace the just-copied relationship part in a second pass below.
            entries = [(x, src.read(x)) for x in src.namelist() if x != "xl/worksheets/_rels/sheet1.xml.rels"]
            dst.close()
            with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as rebuilt:
                for name, data in entries:
                    rebuilt.writestr(name, data)
                rebuilt.writestr("xl/worksheets/_rels/sheet1.xml.rels", rels.encode("utf-8"))
        elif kind in ("dtd", "external-entity"):
            entries = [(x, src.read(x)) for x in src.namelist()]
            dst.close()
            marker_file = OUT / "external-entity-marker.txt"
            marker_file.write_text("TABELFORM_EXTERNAL_ENTITY_SHOULD_NOT_BE_READ", encoding="utf-8")
            with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as rebuilt:
                for name, data in entries:
                    if name == "xl/worksheets/sheet1.xml":
                        xml = data.decode("utf-8")
                        marker = "<worksheet"
                        if kind == "dtd":
                            declaration = '<!DOCTYPE worksheet [<!ENTITY probe "TABELFORM_DTD_SENTINEL">]>'
                        else:
                            declaration = '<!DOCTYPE worksheet [<!ENTITY probe SYSTEM "file://' + str(marker_file) + '">]>'
                        xml = xml.replace(marker, declaration + marker, 1)
                        xml = xml.replace("Merged heading", "&probe;")
                        data = xml.encode("utf-8")
                    rebuilt.writestr(name, data)
        elif kind == "oversized":
            # A large, incompressible part. It is intentionally unreferenced; the
            # application preflight must reject its declared size before any parser.
            import random
            rng = random.Random(20261212)
            payload = rng.randbytes(51 * 1024 * 1024)
            dst.writestr("xl/media/oversized-probe.bin", payload)
        elif kind == "underdeclared":
            # The local and central headers agree with each other but understate the
            # actual decompressed worksheet size. This probes whether the parser
            # enforces actual expansion, not merely declared central-directory sizes.
            import struct
            entries = [(x, src.read(x)) for x in src.namelist()]
            dst.close()
            with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as rebuilt:
                for name, data in entries:
                    if name == "xl/worksheets/sheet1.xml":
                        data = data.replace(b"Merged heading", b"Merged heading" + (b" " * (51 * 1024 * 1024)), 1)
                    rebuilt.writestr(name, data)
            raw = bytearray(destination.read_bytes())
            target = b"xl/worksheets/sheet1.xml"
            cursor = 0
            while True:
                offset = raw.find(b"PK\x03\x04", cursor)
                if offset < 0:
                    break
                name_length = struct.unpack_from("<H", raw, offset + 26)[0]
                extra_length = struct.unpack_from("<H", raw, offset + 28)[0]
                name_start = offset + 30
                name = bytes(raw[name_start:name_start + name_length])
                if name == target:
                    struct.pack_into("<I", raw, offset + 22, 1024)
                cursor = name_start + name_length + extra_length
            cursor = 0
            while True:
                offset = raw.find(b"PK\x01\x02", cursor)
                if offset < 0:
                    break
                name_length = struct.unpack_from("<H", raw, offset + 28)[0]
                extra_length = struct.unpack_from("<H", raw, offset + 30)[0]
                comment_length = struct.unpack_from("<H", raw, offset + 32)[0]
                name_start = offset + 46
                name = bytes(raw[name_start:name_start + name_length])
                if name == target:
                    struct.pack_into("<I", raw, offset + 24, 1024)
                cursor = name_start + name_length + extra_length + comment_length
            destination.write_bytes(raw)
        elif kind == "shared-strings-dtd":
            # A DTD in a non-metadata XML part must still be rejected before the
            # cell-data parser is invoked.
            dst.writestr(
                "xl/sharedStrings.xml",
                b'<!DOCTYPE sst [<!ENTITY probe "TABELFORM_SHARED_STRING_DTD">]><sst>&probe;</sst>',
            )
        elif kind == "aggregate-underdeclared":
            # Five individually valid 45 MiB parts exceed the 200 MiB aggregate
            # expansion ceiling. Local and central headers understate each part,
            # so metadata-only preflight cannot trust the declared aggregate size.
            import random
            import struct
            targets = []
            for index in range(5):
                name = f"xl/media/aggregate-{index}.bin"
                targets.append(name.encode("utf-8"))
                incompressible = random.Random(20261212 + index).randbytes(8 * 1024 * 1024)
                payload = incompressible + bytes(37 * 1024 * 1024)
                dst.writestr(name, payload)
            dst.close()
            raw = bytearray(destination.read_bytes())
            for signature, name_length_offset, extra_length_offset, name_start_offset, size_offset, extra_comment_offset in [
                (b"PK\x03\x04", 26, 28, 30, 22, None),
                (b"PK\x01\x02", 28, 30, 46, 24, 32),
            ]:
                cursor = 0
                while True:
                    offset = raw.find(signature, cursor)
                    if offset < 0:
                        break
                    name_length = struct.unpack_from("<H", raw, offset + name_length_offset)[0]
                    extra_length = struct.unpack_from("<H", raw, offset + extra_length_offset)[0]
                    name_start = offset + name_start_offset
                    name = bytes(raw[name_start:name_start + name_length])
                    if name in targets:
                        struct.pack_into("<I", raw, offset + size_offset, 1024)
                    if extra_comment_offset is None:
                        cursor = name_start + name_length + extra_length
                    else:
                        comment_length = struct.unpack_from("<H", raw, offset + extra_comment_offset)[0]
                        cursor = name_start + name_length + extra_length + comment_length
            destination.write_bytes(raw)
        elif kind == "entries":
            # More than the application's 10,000-entry ceiling, while retaining
            # the complete valid workbook package.
            for index in range(10_001):
                dst.writestr("customXml/probe-" + str(index) + ".xml", b"<probe/>")


def archive_summary(path: Path) -> dict:
    with zipfile.ZipFile(path, "r") as archive:
        entries = {}
        for info in archive.infolist():
            data = archive.read(info.filename)
            entries[info.filename] = {
                "sha256": hashlib.sha256(data).hexdigest(),
                "compressedBytes": info.compress_size,
                "expandedBytes": info.file_size,
            }
    return entries


def inspect_workbook(path: Path) -> dict:
    result = {"openpyxlRead": False}
    try:
        wb = load_workbook(path, data_only=False, keep_links=True)
        result.update({
            "openpyxlRead": True,
            "sheetNames": wb.sheetnames,
            "sheetStates": {sheet.title: sheet.sheet_state for sheet in wb.worksheets},
            "mergedRanges": [str(value) for value in wb["Data"].merged_cells.ranges],
            "tableNames": list(wb["Data"].tables.keys()),
            "validationCount": len(wb["Data"].data_validations.dataValidation),
            "commentPresent": wb["Data"]["A2"].comment is not None,
            "hyperlinkTarget": wb["Data"]["A2"].hyperlink.target if wb["Data"]["A2"].hyperlink else None,
            "definedNames": list(wb.defined_names.keys()),
            "chartCount": len(wb["Data"]._charts),
            "imageCount": len(wb["Data"]._images),
            "formulaC2": wb["Data"]["C2"].value,
            "leadingZeroId": wb["Data"]["A2"].value,
            "formulaCachedValueNote": "openpyxl data_only=False does not expose cached value; package XML is compared separately",
        })
    except Exception as exc:
        result["openpyxlError"] = f"{type(exc).__name__}: {exc}"
    return result


def main() -> None:
    command = sys.argv[1]
    if command == "build":
        baseline = OUT / "feature-rich.xlsx"
        comments = OUT / "feature-rich-comments.xlsx"
        drawings = OUT / "feature-rich-drawings.xlsx"
        worker_fixture = OUT / "feature-rich-worker.xlsx"
        write_feature_fixture(baseline, include_drawings=False, include_comments=False)
        write_feature_fixture(comments, include_drawings=False, include_comments=True)
        write_feature_fixture(drawings, include_drawings=True, include_comments=False)
        write_feature_fixture(worker_fixture, include_drawings=False, include_comments=False, worker_payload_bytes=5 * 1024 * 1024)
        variants = {}
        for kind in ("ratio", "traversal", "external", "external-entity", "dtd", "shared-strings-dtd", "oversized", "underdeclared", "aggregate-underdeclared", "entries"):
            path = OUT / f"adversarial-{kind}.xlsx"
            write_variant(baseline, path, kind)
            variants[kind] = str(path)
        report = {
            "fixture": str(baseline),
            "commentsFixture": str(comments),
            "drawingsFixture": str(drawings),
            "workerFixture": str(worker_fixture),
            "workerFixtureInspection": inspect_workbook(worker_fixture),
            "variants": variants,
            "fixtureInspection": inspect_workbook(baseline),
            "commentsInspection": inspect_workbook(comments),
            "drawingsInspection": inspect_workbook(drawings),
            "fixtureEntries": archive_summary(baseline),
        }
        (OUT / "fixtures.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        print(json.dumps({"fixture": str(baseline), "variants": variants, "features": report["fixtureInspection"]}, indent=2))
    elif command == "compare":
        source = Path(sys.argv[2])
        destination = Path(sys.argv[3])
        original = archive_summary(source)
        output = archive_summary(destination)
        names_before, names_after = set(original), set(output)
        changed = sorted(name for name in names_before & names_after if original[name]["sha256"] != output[name]["sha256"])
        result = {
            "source": str(source),
            "output": str(destination),
            "sourceEntryCount": len(original),
            "outputEntryCount": len(output),
            "missingParts": sorted(names_before - names_after),
            "addedParts": sorted(names_after - names_before),
            "changedParts": changed,
            "unchangedParts": sorted(name for name in names_before & names_after if original[name]["sha256"] == output[name]["sha256"]),
            "sourceFeatures": inspect_workbook(source),
            "outputFeatures": inspect_workbook(destination),
        }
        print(json.dumps(result, indent=2))
    else:
        raise SystemExit(f"unknown command: {command}")


if __name__ == "__main__":
    main()
