import json
import os
import subprocess
import threading
import time
from pathlib import Path

ROOT = Path(r"C:\Users\great\Music\BUGPILOT-2\B66-EXCEL-MAINLINE-20261222")
PACK = ROOT / "pack"
CTRL = ROOT / "controller"
LOG = CTRL / "verifier-stdout.log"
STATE = CTRL / "state.json"
ANSWER = CTRL / "answer.txt"
DONE = CTRL / "done.flag"

for p in (ANSWER, DONE):
    if p.exists():
        p.unlink()

log_handle = open(LOG, "w", encoding="utf-8", newline="")

# Exact documented command, run with the pack directory as the working directory.
PS_COMMAND = r"Set-ExecutionPolicy -Scope Process Bypass; .\verify-excel-desktop.ps1 -PackDirectory . -Interactive"
state = {
    "alive": True,
    "startedAt": time.time(),
    "startedAtUtc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    "endedAt": None,
    "lastOutputAt": None,
    "exitCode": None,
    "cwd": str(PACK),
    "command": [
        r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe",
        "-NoProfile",
        "-Command",
        PS_COMMAND,
    ],
    "documentedCommand": [
        "Set-ExecutionPolicy -Scope Process Bypass",
        r".\verify-excel-desktop.ps1 -PackDirectory . -Interactive",
    ],
    "answersSent": 0,
}
lock = threading.RLock()


def write_state():
    with lock:
        tmp = STATE.with_suffix(".tmp")
        tmp.write_text(json.dumps(state, indent=2), encoding="utf-8")
        os.replace(tmp, STATE)


def reader(stream):
    try:
        for line in iter(stream.readline, ""):
            ts = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime())
            with lock:
                log_handle.write(f"{ts}Z {line}")
                log_handle.flush()
                state["lastOutputAt"] = time.time()
                write_state()
    finally:
        try:
            stream.close()
        except Exception:
            pass


write_state()
proc = subprocess.Popen(
    state["command"],
    cwd=str(PACK),
    stdin=subprocess.PIPE,
    stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT,
    text=True,
    bufsize=1,
    encoding="utf-8",
    errors="replace",
)
state["childPid"] = proc.pid
write_state()
t = threading.Thread(target=reader, args=(proc.stdout,), daemon=True)
t.start()

while True:
    if ANSWER.exists():
        try:
            answer = ANSWER.read_text(encoding="utf-8").strip()
        except Exception:
            answer = ""
        if answer:
            proc.stdin.write(answer + "\n")
            proc.stdin.flush()
            with lock:
                log_handle.write(
                    f"{time.strftime('%Y-%m-%dT%H:%M:%S', time.gmtime())}Z "
                    f"[CONTROLLER] SENT ANSWER: {answer!r}\n"
                )
                log_handle.flush()
                state["answersSent"] += 1
                state["lastAnswerAt"] = time.time()
                write_state()
        ANSWER.unlink(missing_ok=True)
    rc = proc.poll()
    if rc is not None:
        break
    time.sleep(0.1)

t.join(timeout=2)
state["alive"] = False
state["endedAt"] = time.time()
state["endedAtUtc"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
state["exitCode"] = rc
write_state()
log_handle.close()
DONE.write_text(str(rc), encoding="ascii")
