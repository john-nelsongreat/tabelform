#!/usr/bin/env python3
"""Assert Excel-incompatible table-header/chart targets fail closed."""
from __future__ import annotations

import argparse
import json
from pathlib import Path

EXPECTED = {
    "apache-poi-withtable-xlsx": "unsupported-worksheet",
    "apache-poi-123233-charts-xlsx": "unsupported-worksheet",
    "closedxml-tablewithcustomtheme-xlsx": "unsupported-worksheet",
}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    report = json.loads(args.report.read_text(encoding="utf-8"))
    by_id = {item.get("id"): item for item in report.get("results", [])}
    failures = []
    for identifier, expected_code in EXPECTED.items():
        item = by_id.get(identifier)
        if item is None:
            failures.append(f"{identifier}: missing from public corpus report")
            continue
        result = (item.get("edit") or {}).get("result") or {}
        actual_code = item.get("refusalCode") or result.get("code")
        if item.get("outcome") != "edit-refused" or actual_code != expected_code:
            failures.append(
                f"{identifier}: expected edit-refused/{expected_code}, "
                f"got {item.get('outcome')}/{actual_code}"
            )
    payload = {
        "status": "fail" if failures else "pass",
        "expectedExcelSafetyRefusals": EXPECTED,
        "failures": failures,
    }
    print(json.dumps(payload, indent=2))
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
