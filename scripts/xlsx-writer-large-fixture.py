#!/usr/bin/env python3
"""Generate a 100k-row workbook for B6.6 memory/throughput comparison."""
from __future__ import annotations
import argparse, json
from pathlib import Path
from openpyxl import Workbook

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--rows", type=int, default=100_000)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    path = Path(args.output)
    path.parent.mkdir(parents=True, exist_ok=True)
    wb = Workbook(write_only=True)
    ws = wb.create_sheet("Data")
    ws.append(["ID", "Account", "Region", "Units", "UnitPrice", "Status"])
    regions = ("North", "South", "East", "West")
    for i in range(1, args.rows + 1):
        ws.append([i, f"ACCT-{i:06d}", regions[i % 4], i % 1000, round((i % 100) * 1.17, 2), "Open" if i % 3 else "Closed"])
    audit = wb.create_sheet("Audit")
    audit.sheet_state = "veryHidden"
    audit.append(["Large workbook performance fixture"])
    wb.save(path)
    print(json.dumps({"path": str(path), "rows": args.rows, "bytes": path.stat().st_size}))

if __name__ == "__main__":
    main()
