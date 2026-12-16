#!/usr/bin/env python3
"""Generate a deterministic 499,999-data-row, six-column CSV for the B6.6 Worker stress probe."""
import csv
from pathlib import Path

OUTPUT = Path(__file__).parent / "public" / "large-500k.csv"
ROW_COUNT = 499_999
MAX_BYTES = 50 * 1024 * 1024

OUTPUT.parent.mkdir(parents=True, exist_ok=True)
with OUTPUT.open("w", encoding="utf-8", newline="") as stream:
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerow(["ID", "Name", "Amount", "Date", "Region", "Formula-like text"])
    for index in range(1, ROW_COUNT + 1):
        writer.writerow([
            f"ID{index:07d}",
            f"Person-{index}",
            f"{(index % 100_000) / 100:.2f}",
            f"2026-12-{(index % 28) + 1:02d}",
            f"Region-{(index % 8) + 1}",
            "=1+1" if index % 10_000 == 0 else f"note-{index % 1_000}",
        ])

size = OUTPUT.stat().st_size
if size > MAX_BYTES:
    OUTPUT.unlink(missing_ok=True)
    raise SystemExit(f"Fixture exceeds the existing 50 MiB upload cap: {size} bytes")
print(f"Generated {ROW_COUNT:,} data rows × 6 columns ({size:,} bytes): {OUTPUT}")
