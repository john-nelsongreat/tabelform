#!/usr/bin/env python3
"""Collect sanitized B6.6 Android device environment and memory samples."""
from __future__ import annotations

import json
import re
import subprocess
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ADB = r"C:\tools\platform-tools\adb.exe"
CDP_VERSION_URL = "http://127.0.0.1:9222/json/version"


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def adb(args: list[str], timeout: int = 30) -> str:
    result = subprocess.run(
        [ADB, *args], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout
    )
    if result.returncode != 0:
        raise RuntimeError(f"adb {' '.join(args[:2])} failed: {result.stderr.strip()}")
    return result.stdout


def parse_meminfo() -> dict[str, int]:
    text = adb(["shell", "cat", "/proc/meminfo"])
    values: dict[str, int] = {}
    for line in text.splitlines():
        match = re.match(r"^([A-Za-z0-9_()]+):\s+(\d+)\s+kB$", line.strip())
        if match:
            values[match.group(1)] = int(match.group(2)) * 1024
    return values


def parse_overall_meminfo() -> dict[str, int | str | None]:
    text = adb(["shell", "dumpsys", "meminfo"], timeout=45)
    fields: dict[str, int | str | None] = {}
    patterns = {
        "totalRamKb": r"^\s*Total RAM:\s*([\d,]+)K",
        "freeRamKb": r"^\s*Free RAM:\s*([\d,]+)K",
        "usedRamKb": r"^\s*Used RAM:\s*([\d,]+)K",
        "lostRamKb": r"^\s*Lost RAM:\s*([\d,]+)K",
        "zramPhysicalUsedKb": r"^\s*ZRAM:\s*([\d,]+)K",
    }
    for key, pattern in patterns.items():
        match = re.search(pattern, text, re.MULTILINE)
        fields[key] = int(match.group(1).replace(",", "")) if match else None
    match = re.search(r"^\s*Total RAM:.*?\(status ([^)]+)\)", text, re.MULTILINE)
    fields["memoryStatus"] = match.group(1) if match else None
    match = re.search(r"^\s*Free RAM:.*?\((\d+,?\d*)K cached pss.*?(\d+,?\d*)K cached kernel.*?(\d+,?\d*)K free\)", text, re.MULTILINE)
    if match:
        fields["cachedPssKb"] = int(match.group(1).replace(",", ""))
        fields["cachedKernelKb"] = int(match.group(2).replace(",", ""))
        fields["freeKb"] = int(match.group(3).replace(",", ""))
    match = re.search(r"^\s*Used RAM:.*?\((\d+,?\d*)K used pss.*?(\d+,?\d*)K kernel\)", text, re.MULTILINE)
    if match:
        fields["usedPssKb"] = int(match.group(1).replace(",", ""))
        fields["usedKernelKb"] = int(match.group(2).replace(",", ""))
    return fields


def parse_chrome_meminfo() -> dict[str, int | None]:
    text = adb(["shell", "dumpsys", "meminfo", "com.android.chrome"], timeout=45)
    result: dict[str, int | None] = {
        "totalPssKb": None,
        "totalRssKb": None,
        "totalSwapPssKb": None,
        "javaHeapPssKb": None,
        "nativeHeapPssKb": None,
        "graphicsPssKb": None,
        "codePssKb": None,
    }
    match = re.search(r"TOTAL PSS:\s*(\d+)\s+TOTAL RSS:\s*(\d+)\s+TOTAL SWAP PSS:\s*(\d+)", text)
    if match:
        result["totalPssKb"] = int(match.group(1))
        result["totalRssKb"] = int(match.group(2))
        result["totalSwapPssKb"] = int(match.group(3))
    for key, label in (
        ("javaHeapPssKb", "Java Heap"),
        ("nativeHeapPssKb", "Native Heap"),
        ("graphicsPssKb", "Graphics"),
        ("codePssKb", "Code"),
    ):
        section = re.search(r"App Summary(.*?)(?:TOTAL PSS|Objects|\Z)", text, re.DOTALL)
        if section:
            line = re.search(rf"^\s*{re.escape(label)}:\s*(\d+)", section.group(1), re.MULTILINE)
            if not line:
                line = re.search(rf"^\s*{re.escape(label)}:\s*(\d+)", text, re.MULTILINE)
            if line:
                result[key] = int(line.group(1))
    return result


def parse_device_props() -> dict[str, str]:
    names = [
        "ro.product.manufacturer",
        "ro.product.model",
        "ro.product.device",
        "ro.product.name",
        "ro.build.version.release",
        "ro.build.version.sdk",
        "ro.build.display.id",
        "ro.build.version.incremental",
        "ro.build.fingerprint",
        "ro.product.cpu.abi",
    ]
    props: dict[str, str] = {}
    for name in names:
        props[name] = adb(["shell", "getprop", name]).strip()
    return props


def chrome_package_info() -> dict[str, str | int | None]:
    text = adb(["shell", "dumpsys", "package", "com.android.chrome"], timeout=45)
    match = re.search(r"(?ms)^\s*Package \[com\.android\.chrome\].*?(?=^\s*Package \[|\Z)", text)
    block = match.group(0) if match else ""
    version_name = re.search(r"^\s*versionName=(\S+)", block, re.MULTILINE)
    version_code = re.search(r"^\s*versionCode=(\d+)", block, re.MULTILINE)
    return {
        "package": "com.android.chrome",
        "versionName": version_name.group(1) if version_name else None,
        "versionCode": int(version_code.group(1)) if version_code else None,
    }


def chrome_pid() -> int | None:
    try:
        text = adb(["shell", "pidof", "com.android.chrome"]).strip()
    except Exception:
        return None
    values = [int(value) for value in text.split() if value.isdigit()]
    return max(values) if values else None


def runtime_state() -> dict[str, object]:
    window = adb(["shell", "dumpsys", "window"])
    power = adb(["shell", "dumpsys", "power"])
    focus_match = re.search(r"mCurrentFocus=Window\{\S+\s+(?:u\d+\s+)?([^}]+)\}", window)
    focused_app = re.search(r"mFocusedApp=ActivityRecord\{\S+\s+(?:u\d+\s+)?([^ }]+)", window)
    wakefulness = re.search(r"mWakefulness=(\w+)", power)
    focus_component = focus_match.group(1) if focus_match else None
    return {
        "screenWakefulness": wakefulness.group(1) if wakefulness else None,
        "currentFocusComponent": focus_component,
        "focusedAppComponent": focused_app.group(1) if focused_app else None,
        "chromeForeground": bool(focus_component and focus_component.startswith("com.android.chrome/")),
        "dreamingLockscreen": "mDreamingLockscreen=true" in window,
        "showingLockscreen": "mShowingLockscreen=true" in window,
    }


def cdp_version() -> dict[str, str]:
    try:
        with urllib.request.urlopen(CDP_VERSION_URL, timeout=10) as response:
            data = json.loads(response.read().decode("utf-8"))
        return {
            "browser": data.get("Browser"),
            "androidPackage": data.get("Android-Package"),
            "userAgent": data.get("User-Agent"),
            "jsVersion": data.get("V8-Version"),
            "webKitVersion": data.get("WebKit-Version"),
            "protocolVersion": data.get("Protocol-Version"),
        }
    except Exception as error:
        return {"unavailable": f"{type(error).__name__}: {error}"}


def environment_report() -> dict[str, object]:
    props = parse_device_props()
    meminfo = parse_meminfo()
    chrome = chrome_package_info()
    cdp = cdp_version()
    state = runtime_state()
    return {
        "schema": "b6-6-android-device-environment/v1",
        "capturedAtUtc": utc_now(),
        "device": {
            "manufacturer": props["ro.product.manufacturer"],
            "model": props["ro.product.model"],
            "device": props["ro.product.device"],
            "product": props["ro.product.name"],
            "androidRelease": props["ro.build.version.release"],
            "sdk": int(props["ro.build.version.sdk"]),
            "buildDisplayId": props["ro.build.display.id"],
            "buildIncremental": props["ro.build.version.incremental"],
            "buildFingerprint": props["ro.build.fingerprint"],
            "cpuAbi": props["ro.product.cpu.abi"],
        },
        "availableMemory": {
            "memTotalBytes": meminfo.get("MemTotal"),
            "memFreeBytes": meminfo.get("MemFree"),
            "memAvailableBytes": meminfo.get("MemAvailable"),
            "swapTotalBytes": meminfo.get("SwapTotal"),
            "swapFreeBytes": meminfo.get("SwapFree"),
            "cachedBytes": meminfo.get("Cached"),
            "buffersBytes": meminfo.get("Buffers"),
        },
        "browser": {
            **chrome,
            "cdp": cdp,
        },
        "connection": {
            "transport": "USB ADB forward/reverse",
            "adbForwardLocalPort": 9222,
            "adbForwardDeviceSocket": "localabstract:chrome_devtools_remote",
            "adbReverseDevicePort": 4173,
            "adbReverseHostPort": 4173,
            "cdpEndpoint": "http://127.0.0.1:9222",
            "harnessUrlOnDevice": "http://127.0.0.1:4173/",
        },
        "stateAtCapture": state,
    }


def memory_sample(phase: str) -> dict[str, object]:
    meminfo = parse_meminfo()
    overall = parse_overall_meminfo()
    chrome_mem = parse_chrome_meminfo()
    state = runtime_state()
    return {
        "phase": phase,
        "capturedAtUtc": utc_now(),
        "monotonicSeconds": round(time.monotonic(), 3),
        "procMeminfoBytes": meminfo,
        "dumpsysMeminfoOverall": overall,
        "chromeMeminfo": chrome_mem,
        "chromeMainPid": chrome_pid(),
        "state": state,
    }


def main() -> int:
    if len(sys.argv) < 3:
        print("usage: device_probe.py env OUT | sample PHASE OUT | sample-json", file=sys.stderr)
        return 2
    command = sys.argv[1]
    if command == "env":
        output = environment_report()
        if len(sys.argv) >= 3:
            Path(sys.argv[2]).write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")
        print(json.dumps(output, indent=2))
        return 0
    if command == "sample":
        output = memory_sample(sys.argv[2])
        if len(sys.argv) >= 4:
            Path(sys.argv[3]).write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")
        print(json.dumps(output, indent=2))
        return 0
    if command == "sample-json":
        print(json.dumps(memory_sample(sys.argv[2])))
        return 0
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
