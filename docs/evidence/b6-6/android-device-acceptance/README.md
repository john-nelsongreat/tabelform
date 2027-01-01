# B6.6 physical Android-device acceptance — Samsung SM-G986U

**Result: PASS — physical-device browser/Web Worker acceptance completed on
2026-12-22.**

This is the physical Android-device acceptance record for the isolated B6.6
existing-workbook preservation writer. The acceptance ran in real Chrome on a
physical Samsung SM-G986U handset (Android 13 / SDK 33, arm64-v8a) over USB ADB,
Chrome DevTools Protocol, and the browser/Web Worker harness. No emulator or
desktop browser was substituted.

This record is acceptance evidence only. It does not modify Tabelform source,
production release gates, application integration, UI, export, or persistence.
`EXISTING_WORKBOOK_WRITEBACK_RELEASE_APPROVED` remains hard `false`, and the
Batch 8 owner walkthrough was not started.

## Provenance

| Field | Value |
|---|---|
| Repository | `john-nelsongreat/tabelform` |
| Main commit tested | `2c873045d425a532bbd8a4ff5591c461f9d80c43` |
| Main tree | `d1e6ab016f5a21181eba6ddf9461d73b584fe686` |
| Commit date / subject | `2026-12-22T13:05:53+01:00` / docs(b6.6): record Excel acceptance and Android handoff |
| Tested checkout clean | `True` (source and fixtures unmodified during acceptance) |
| Acceptance date (local, UTC+01:00) | `2026-12-22` |
| Fixture manifest | `testdata/b6-6-preservation-writer/manifest.json` — 56 fixtures, 144,892 bytes, SHA-256 `beb6e274796afffe8899d97bf279a52c3729608c46cc6e87f6db10337889aa50` |
| Fixture integrity | 56/56 fixture sizes and SHA-256 values matched; failures: `[]` |
| Run harness | `diagnostics/harness/browser-smoke-android.mjs` — 40,844 bytes, SHA-256 `4fd8e9d62d4888f7a330b7c63123fa0ea4380042338e1d1c49c92d7d77519800` |
| WASM binary | `pkg/preservation_writer_bg.wasm` — 476,207 bytes, SHA-256 `9f142b7fa071931de78f0d07774a4c16ab1bc4e9b997901982a3484f961d1dc1` |
| Repo browser worker | `scripts/b6-6-preservation-writer/browser-worker.mjs` — SHA-256 `6f9f333486dc2d3dbfd9441a2352a4c2a43f7e1162edf3ff4fe03dc7e22b5ba6` |
| Repo production worker source | `src/worker/existing-workbook-writer.worker.mjs` — SHA-256 `68dd39d1209815e9e2e65b65e1e06cb075c04dfaf7c830513d9ab5c7f0fb2c5b` (isolated, not wired into production) |
| Production release gate | `EXISTING_WORKBOOK_WRITEBACK_RELEASE_APPROVED=false` (unchanged) |

The run began with the first environment capture at
`2026-12-22T15:29:57.237Z`, the browser suite completed and wrote
its report at `2026-12-22T15:43:49.599509Z`, the memory sampler ran
from `2026-12-22T15:41:52.103Z` to
`2026-12-22T15:43:52.619Z`, the post-run environment was captured at
`2026-12-22T15:44:24.782Z`, and logcat capture ended at
`2026-12-22T15:47:07.101799Z`.

The report was assembled later from the already-completed run without restarting
it or overwriting its evidence. At assembly time ADB showed no attached physical
device, so no new device probes or reruns were performed; the completed
2026-12-22 run evidence was used unchanged. See
`finalizationRecoveryAudit` in `android-device-report.json`.

## Device and browser

| Field | Value |
|---|---|
| Manufacturer / model | `samsung` / `SM-G986U` |
| Device / product codename | `y2q` / `y2qsqw` |
| Android release / SDK | `13` / `33` |
| Build | `TP1A.220624.014.G986USQSCHXL1` (`G986USQSCHXL1`) |
| Build fingerprint | `samsung/y2qsqw/y2q:13/TP1A.220624.014/G986USQSCHXL1:user/release-keys` |
| CPU ABI | `arm64-v8a` |
| Browser | `com.android.chrome` 159.0.8154.107 (versionCode 815410704) |
| CDP browser / JS version | `Chrome/159.0.8154.107` / `15.9.128.73` |
| CDP protocol version | `1.3` |
| User-Agent (reduced) | `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36` |
| Connection | USB ADB forward `9222 -> localabstract:chrome_devtools_remote`, reverse device `4173 -> host 4173`; CDP `http://127.0.0.1:9222`, harness `http://127.0.0.1:4173/` |
| Device state before/after | Awake, Chrome foreground, no lockscreen; device/browser/connection identity identical pre/post |

Chrome's reduced User-Agent reports `Android 10; K`; the device properties report
Android 13 / SDK 33. The device-property values are authoritative here. The ADB
device serial is a hardware identifier and is omitted from the published report;
it was used only to target the device during the run.

## Privacy review and published subset

The full raw acceptance workspace remains in the owner's private local evidence
archive. Its complete evidence ZIP is `b66-android-evidence.zip`
(6,018,613 bytes, 49 entries, SHA-256
`9318a29f89b6a1b229f12a98afc1bac28c285b739b26ed99c3e0116629d7dc19`);
the unredacted local report is 81,491 bytes with SHA-256
`deb51afa2a7d947126e04cab00546cd09984e7b75a6434ccb8d10cf44fd32a89`.

This public directory is a privacy-reviewed subset:

- Local account/workstation paths in the public report copies are replaced with
  placeholders such as `<LOCAL_ACCEPTANCE_WORKSPACE>` and
  `<LOCAL_MAIN_CHECKOUT>`. The machine-readable public copies are therefore not
  byte-identical to the raw reports; the raw hashes remain in the private local
  archive and are summarized in `android-device-report.json`.
- Raw `logcat` (45,820,962 bytes, 331,062 lines), raw crash buffers, raw
  Chrome-exit logs, raw harness console output, and raw stderr logs are **not**
  published because they contain unrelated system/application entries. Only the
  derived analysis and SHA-256 observations in `android-device-report.json` are
  published.
- The two full-screen physical-device screenshots are **not** published because
  they include the device status bar and notification icons. Their sizes, hashes,
  capture times, and observations are recorded in `android-device-report.json`;
  both remain in the local archive and show Chrome on `about:blank`.
- The generated load-fixture **source** workbook is not republished; it is
  Tabelform-owned deterministic data reproducible from the exact main commit's
  `scripts/b6-6-preservation-writer/build-load-fixture.py` with `--rows 15000`
  (source 3,035,226 bytes, SHA-256
  `bbfadd714f155f62a561b871b30c56ef81226ec3f7698ae7ef6ffe68a66ec3d2`). The resulting edited output is
  published under `outputs/`.
- Some internal fields in `android-device-report.json` retain paths relative to
  the local acceptance workspace layout (for example `keyEvidenceDigests` and
  `reportFile`). Their raw targets are preserved in the local ZIP; this public
  directory organizes the equivalent sanitized artifacts under `verification/`,
  `diagnostics/`, and `outputs/`.

## Summary of results

### Fixture suite — 56 fixtures, PASS

`browser-report.json` (public sanitized copy; raw SHA-256
`1e36fd75cf02fc4f0bcc08b7cf1c1c4d238b2b4c68838371bca3740f349d88c5`) reports `status: "pass"` and `errors: []`.

- **Inspection:** 56/56 expectations matched — 18 inspections expected `ok` and
  38 expected refusals; every refusal error code matched the manifest.
- **Edit:** 7 accepted edits produced persisted outputs with recorded sizes and
  SHA-256 hashes; 49 edit refusals matched the expected error codes. Total
  accepted source bytes: 29,824; total output bytes:
  30,209.
- **Fixture immutability:** all 56 committed source fixtures matched manifest
  sizes and SHA-256 values after the run.

Accepted outputs (also published under `outputs/`):

| Fixture | Target | Source bytes | Output bytes | Output SHA-256 |
|---|---|---:|---:|---|
| `positive-zip32-minimal` | `Data!B2` | 2,372 | 2,432 | `e05bed0111ab03465573a49b0287ae7d9dfbdb61de096d6fc023ecb3715a1fa6` |
| `positive-zip32-deflated` | `Data!A1` | 2,382 | 2,414 | `1ee1e6ba1685ff2151cd0de00fc73f3164cb75191c04fed88baa8e05a9a60225` |
| `positive-zip32-comments-extras-descriptors` | `Data!B2` | 2,982 | 3,047 | `c84fafe51078e3cbd6f25f290442c0b945cae49252f126745a12d55589560365` |
| `positive-zip64-features` | `Data!B2` | 3,108 | 3,168 | `4eb3506dbcbe13bf660d77e6541849b5ee2e80ee1ece02c99d55caf8ec70fad5` |
| `positive-feature-rich` | `Data!B2` | 13,839 | 13,888 | `dc5c381d9e177d3bbfaf2720068f3ca1bceec00704c47ece9ecbbb98fbe7f6dd` |
| `positive-unicode-opaque` | `Données!B2` | 2,873 | 2,932 | `42feb73efd0082f9e22a68ebd74201b32dd58828c46a65a900cae129f92950ca` |
| `positive-worksheet-extension-list` | `Data!A1` | 2,268 | 2,328 | `0096ad2830328653be707f933412be52895fb3220e63c3577b81da211d151ac9` |

Edit refusal codes across the 49 verified refusals:

| Error code | Count |
|---|---:|
| `crc-mismatch` | 1 |
| `duplicate-entry` | 2 |
| `encryption` | 2 |
| `extra-field` | 3 |
| `formula-cell` | 4 |
| `limit-exceeded` | 3 |
| `local-central-mismatch` | 2 |
| `merged-cell` | 1 |
| `opc-validation` | 7 |
| `overlap` | 1 |
| `shared-string-cell` | 1 |
| `size-mismatch` | 1 |
| `unicode-path-mismatch` | 1 |
| `unsafe-path` | 2 |
| `unsupported-compression` | 1 |
| `unsupported-worksheet` | 5 |
| `xml-syntax` | 2 |
| `zip-syntax` | 4 |
| `zip64` | 6 |

### Worker lifecycle — cancellation, termination, stability

`workerLifecycle` in `android-device-report.json` records:

- **Cancellation:** `cancel-edit`, `cancel-batch-edit`, and `cancel-inspect` each
  returned `ok: false`, `cancelled: true`, `errorCode: "cancelled"`, and no output
  field; staged output was discarded. A subsequent edit after cancellation
  succeeded with the expected 2,432-byte output.
  WASM linear memory before/after each cancelled action stayed at
  1,245,184 bytes.
- **Worker termination and fresh-worker recovery:** a worker was terminated during
  an in-flight edit. No result surfaced after termination
  (`receivedResultAfterTerminate: false`), and a fresh Worker initialized and
  successfully inspected `positive-zip32-minimal`
  (`freshWorkerInspectOk: true`).
- **20 repeated edits:** all 20 edits of `positive-feature-rich` produced
  byte-identical 13,888-byte outputs,
  SHA-256 `dc5c381d9e177d3bbfaf2720068f3ca1bceec00704c47ece9ecbbb98fbe7f6dd`.
  WASM linear memory was constant at
  1,245,184 bytes
  (min = max = first = last). Page-level
  `performance.measureUserAgentSpecificMemory` was available with
  `crossOriginIsolated: true` (780,648
  bytes before, 1,381,545
  bytes after). **Worker-context JS heap metrics were unavailable and recorded as
  `null`** (`workerJsHeapUsedFirstBytes`, `workerJsHeapUsedLastBytes`,
  `workerJsHeapUsedMaxBytes`, and `cancelWorkerJsHeapBefore`).
- **Batch Worker edit:** `positive-feature-rich` ->
  `outputs/batch-multicell.xlsx`, 13,839
  -> 14,021 bytes, SHA-256
  `95cd5ed3b4b201cd21aeae639cb109341202f41257c6ccd165bbc3147d9672a6`. Independent verification
  passed: 5 targets,
  32 non-target cells,
  and 4 formula cells
  compared; sheet visibility preserved (`Data` visible, `Hidden` hidden,
  `VeryHidden` veryHidden); errors `[]`.

### Large load fixture — PASS

- Source: 3,035,226 bytes, SHA-256
  `bbfadd714f155f62a561b871b30c56ef81226ec3f7698ae7ef6ffe68a66ec3d2`.
- Edited output: 3,035,061 bytes, SHA-256
  `540006a1194b3bec30adb3923e16c512104cf9bd9a71877806bedd15d3a01661`; elapsed
  4,627 ms; reopened with
  5 ZIP entries
  (`reopenedOk: true`).
- WASM linear memory during the load-fixture edit:
  7,340,032 ->
  22,740,992 bytes.
- Independent raw-record verification passed: 5 entries preserved in order, 4/4
  untouched local records byte-for-byte, 4/4 untouched central records identical
  except allowed offsets/ZIP64 slots, edited worksheet
  `xl/worksheets/sheet1.xml` cell
  `B2` valid, bytes outside the edited
  cell unchanged, ZIP CRC/decompression pass.
- Independent OpenPyXL 3.1.5 verification passed: 60,000
  non-empty cells in both source and output; `Data!B2 =
  "Tabelform load fixture edit"`; 0 warnings, 0 errors.

### Memory telemetry and honest limitations

- Device `MemAvailable` (bytes): pre-run environment
  2,373,287,936; baseline
  2,373,079,040; during 12 samples min 2,301,775,872 / max
  2,342,912,000 / last 2,318,200,832; post
  2,338,680,832. The post `procMeminfo`
  snapshot recorded 2,337,939,456 bytes.
- Chrome aggregate total PSS (kB): baseline 214,786; during min
  230,649 / max 232,968 / last 232,096;
  post 232,096. Chrome main PID stayed `4579` across baseline, all 12
  during-run samples, and post; `dumpsys meminfo` overall status remained
  `normal`.
- Sampler window: 12 samples over
  120.516 seconds
  (`2026-12-22T15:41:52.103Z` to
  `2026-12-22T15:43:52.619Z`), with no sampler errors.
- **Unavailable metrics (not inferred):** Worker-context JS heap metrics were
  `null` on this Android Chrome; a per-Worker peak RSS was not available; no
  system-wide continuous peak-memory counter was captured. The 12 during-run
  samples are periodic observations, not a continuous peak sampler, and Chrome
  PSS/RSS are process aggregates.

### Logs and crash observations

- **Crash buffer:** byte-identical before and after the run — 39,021 bytes, 282
  lines, SHA-256 `9734429cbffc8697e6d05a83c7074ad2c3d812323043f4eadac5613150cab0a1`. Only pre-existing
  historical date tokens `12-19` and `12-21` were present; no `12-22` entries and
  no new run crashes.
- **Logcat:** raw capture was 45,820,962 bytes (SHA-256
  `a68f0c506e5c64ce4913736dafe0b2732523df2ab0fb0d2825db379aa348cb06`), 331,062 total lines from
  `2026-12-19T03:39:22.417Z` to `2026-12-22T15:47:04.441Z`.
  In the acceptance window there were 106,118
  lines, **0** `FATAL EXCEPTION`/`AndroidRuntime` lines, and **0** Chrome
  crash/kill/ANR signatures. Raw logcat is withheld from this public commit as
  noted above.
- **Chrome exit info:** all Chrome main-process exit entries are historical and
  outside the acceptance window. During the run only two sandboxed isolated
  processes were reclaimed (`OTHER KILLS BY SYSTEM` / `ISOLATED NOT NEEDED`),
  consistent with normal isolated-process cleanup; the Chrome main process stayed
  at PID 4579.

### Screenshots

Two physical-device screenshots were captured: before (72,901 bytes, SHA-256
`6b6a295473527f9d98ade94181d754c0bd29ffca16ffdcb84e037a27cce427ec`) and after
(74,397 bytes, SHA-256
`3ed0282dfd6f9630fc1c768efc5384995dde531dc50dbb6a56df89e50b444ec0`). Both show
Chrome foreground on the device's `about:blank` tab; the Worker suite itself ran
over CDP/Web Worker with no workbook UI rendering. They are retained in the
local archive and withheld from this public directory because they include the
device status bar and notification icons.

## Independent verification reports

| Published path | Result |
|---|---|
| `verification/verify-edited-outputs-report.json` | **pass** — 7/7 accepted outputs; raw-record/ZIP checks 7/7; failures `[]` (public sanitized copy) |
| `verification/openpyxl-reopen-verify-report.json` | **pass** — 7/7 reopened by OpenPyXL 3.1.5 / Python 3.13.15; failures `[]`; one OpenPyXL oracle warning on `positive-worksheet-extension-list` (see limitations) |
| `verification/verify-batch-worker-output-report.json` | **pass** — 5 targets, 32 non-target cells, 4 formula cells, sheet states preserved; errors `[]` |
| `verification/load-fixture-raw-record-report.json` | **pass** — 5 entries; 4/4 untouched local records byte-for-byte; worksheet outside cell unchanged; CRC/decompression pass (public sanitized copy) |
| `verification/load-fixture-openpyxl-report.json` | **pass** — 60,000 non-empty cells in source and output; `Data!B2 = "Tabelform load fixture edit"`; 0 warnings/errors |

Published output workbooks in `outputs/` are the 7 accepted fixture outputs,
`batch-multicell.xlsx`, and `load-fixture-edited.xlsx`; their hashes are listed
above or in `android-device-report.json` and `SHA256SUMS.txt`.

## Limitations

- Only one physical device/browser combination was exercised (Samsung SM-G986U,
  Android 13/SDK 33, Chrome 159.0.8154.107). No claim is made for other devices,
  Android versions, or browsers.
- Worker JS heap metrics were unavailable/null in this Android Chrome Worker
  context. Page-level `performance.measureUserAgentSpecificMemory` and
  `performance.memory` were available in the COOP/COEP-isolated page; OS-level
  memory came from ADB sampling.
- Peak memory is reported as observed sample ranges (baseline, 12 samples over
  120.516 seconds, post), not as a continuous per-Worker peak. Chrome PSS/RSS are
  process aggregates.
- The reduced browser User-Agent says `Android 10; K`; actual device properties
  say Android 13 / SDK 33.
- OpenPyXL emitted `"Unknown extension is not supported and will be removed"` for
  `positive-worksheet-extension-list`. That is an OpenPyXL oracle limitation, not
  a writer failure; the report status is pass with 0 errors, and extension-list
  preservation was verified byte-for-byte by the independent raw-record
  verifier.
- Screenshots show the physical device's Chrome foreground state on
  `about:blank`; the Worker suite ran via CDP/Web Worker with no workbook UI
  rendering.
- This acceptance covers the isolated B6.6 preservation writer WASM/Worker
  contract, not production UI, export, persistence, or release-gate activation.
- Raw logcat and crash/exit logs contain unrelated device system entries and were
  withheld from this public directory after privacy review; full raw evidence
  remains in the local archive whose ZIP SHA-256 is recorded above.

## Published files and checksum verification

- `android-device-report.json` — complete machine-readable report, sanitized of
  local paths.
- `browser-report.json` — full 56-fixture browser/Web Worker suite report,
  sanitized of local paths.
- `device-environment.json` — pre-run device/browser/CDP environment (the
  physical device serial is omitted).
- `verification/` — five independent raw-record/OpenPyXL/batch verification
  reports (two sanitized to UTF-8/public copies).
- `diagnostics/` — post-run environment, memory baseline/during/post samples,
  source-checkout metadata, and the four harness/probe/verifier scripts.
- `outputs/` — nine Tabelform-owned generated XLSX outputs.
- `SHA256SUMS.txt` — SHA-256 for every published file except itself, using
  repository-root-relative paths.
- `.gitattributes` — preserves all evidence files as exact bytes (`* -text`).

From the repository root, verify the published subset with:

```sh
sha256sum -c docs/evidence/b6-6/android-device-acceptance/SHA256SUMS.txt
```

## Release boundary and outstanding items

- This evidence PR requires review and passing required CI checks before merge.
- Publishing this evidence records the physical Android-device acceptance; it does
  not by itself update B6.6 status/readiness disposition or authorize production
  write-back. `EXISTING_WORKBOOK_WRITEBACK_RELEASE_APPROVED` remains **false**.
- Production UI, export, persistence wiring, and release-gate changes are **not**
  part of this evidence-only PR.
- Batch 8 owner walkthrough/sign-off: **not started**.
