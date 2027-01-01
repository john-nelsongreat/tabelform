#!/usr/bin/env python3
"""Continuously append sanitized Android memory samples until a stop file appears."""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import device_probe  # noqa: E402


def main() -> int:
    if len(sys.argv) != 5:
        print("usage: memory_sampler.py STOP_FILE OUTPUT_JSONL INTERVAL_SECONDS MAX_SAMPLES", file=sys.stderr)
        return 2
    stop_file = Path(sys.argv[1])
    output = Path(sys.argv[2])
    interval = float(sys.argv[3])
    max_samples = int(sys.argv[4])
    output.parent.mkdir(parents=True, exist_ok=True)
    count = 0
    with output.open("w", encoding="utf-8") as handle:
        while count < max_samples and not stop_file.exists():
            try:
                sample = device_probe.memory_sample("during")
                handle.write(json.dumps(sample) + "\n")
                handle.flush()
                count += 1
            except Exception as error:
                handle.write(json.dumps({"phase": "during", "error": f"{type(error).__name__}: {error}"}) + "\n")
                handle.flush()
            deadline = time.monotonic() + interval
            while time.monotonic() < deadline and not stop_file.exists():
                time.sleep(0.2)
    print(f"samples={count}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
