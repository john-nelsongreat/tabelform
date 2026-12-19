# Batch 4 owner acceptance — evidence manifest

- **Owner acceptance date:** 2026-12-12
- **Verified implementation commit:** `966a1b27a33f086b2236186772f7cb38c6900ba7`
- **Verification branch:** `batch4-b44-b45-verification`
- **Verification worktree:** `C:\Users\great\AppData\Local\Temp\opencode\tabelform-b4-verification-d31f2ee`
- **Application origin:** `http://localhost:5173/tabelform/`
- **Browser:** OpenCode built-in Chromium, same profile and origin throughout
- **Permanent evidence directory:** `docs/verification/batch-4-owner-acceptance/`

The walkthrough was performed against an unmodified working tree. No application code, Git branch, commit, roadmap status or sign-off record was edited during the walkthrough itself. The owner subsequently accepted the review and authorized the status and evidence updates. The worktree was clean before and after the walkthrough.

The consolidated report is [`BATCH-4-OWNER-ACCEPTANCE-REPORT.md`](BATCH-4-OWNER-ACCEPTANCE-REPORT.md).

## Preserved test fixtures and downloads

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `artifacts/b4-owner-acceptance-b45.csv` | 23 | `DF983ABEA4E535E0F0BB2B777CB2B83A1D4DAAB53FCA00073E510C92E5B58895` |
| `artifacts/b4-owner-acceptance-replay.csv` | 32 | `EA4C389797C401A66D655966429E53195A2CEFE72E74576D3B1C9BA52238276C` |
| `artifacts/b4-owner-acceptance-replay-target.csv` | 37 | `4981DB55C1A718F9F16855B9A1439961CF7D0CBEE5D3470B326D1CFEA2D2C182` |
| `artifacts/b4-owner-acceptance-empty.csv` | 0 | `E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855` |
| `artifacts/b4-acceptance-2026-12-12-primary.tfbackup` | 8,158 | `F1C831205098F3963D6F4AA738EE93F2C0B266672654F7A78D9554C818A2CC16` |
| `artifacts/b45-original-import-download.csv` | 23 | `DF983ABEA4E535E0F0BB2B777CB2B83A1D4DAAB53FCA00073E510C92E5B58895` |
| `artifacts/b45-original-cleaning-download.csv` | 23 | `DF983ABEA4E535E0F0BB2B777CB2B83A1D4DAAB53FCA00073E510C92E5B58895` |
| `artifacts/b45-cleaned-download.csv` | 24 | `DF7F9BD6E8E27877123AC5CB0D0FC375A64FB8A73F9CCCCC8AF9C56E0CF68EC9` |
| `indexeddb/b4-owner-acceptance-indexeddb-records.json` | 23,268 | `4F700D7DDE6E5F58FB12988F235B27157CD2796B3D92D2491519742E07D631DB` |

The B4.5 source bytes are exactly `id,name\n1, Ada \n2,=1+1\n` (LF, trailing space after `Ada` preserved). Hex: `69 64 2C 6E 61 6D 65 0A 31 2C 20 41 64 61 20 0A 32 2C 3D 31 2B 31 0A`.

The cleaned download bytes are exactly `id,name\r\n1,Ada\r\n2,=1+1\r\n`. Hex: `69 64 2C 6E 61 6D 65 0D 0A 31 2C 41 64 61 0D 0A 32 2C 3D 31 2B 31 0D 0A`. Program checks: no UTF-8 BOM, 3 CRLF endings, 0 bare LF, comma delimiter, no leading/trailing space around `Ada`.

## Temporary projects and IDs

| Project | ID | State | Datasets |
| --- | --- | --- | --- |
| `B4 ACCEPTANCE 2026-12-12 PRIMARY` | `abc5f45e-1e07-4e23-9ced-37bd632845c5` | Active | 2 (`3bab82db-2e34-4009-997c-4cbe60e546fd`, `622a14be-4280-401f-a2a8-e921af8a2d96`) |
| `Copy of B4 ACCEPTANCE 2026-12-12 PRIMARY` | `b14eb783-95d3-4f2c-972d-f31972a4338e` | Archived | 2 (`7c23cb46-d318-4dfe-ac66-88b40c4e60a0`, `0af77004-8bba-4401-9d85-ad6089d6ef41`) |
| `B4 ACCEPTANCE 2026-12-12 EXPORT` | `7b400f76-f300-4d62-9056-f8237f2e05aa` | Active | 1 (`6534d86f-b6b2-437f-8c5f-652d9a66717c`) |

## B4.1 — Route CSV import into a selected project

- Imported `b4-owner-acceptance-replay.csv` through **Import CSV to project**.
- The import banner identified `B4 ACCEPTANCE 2026-12-12 PRIMARY`.
- After Continue, IndexedDB contained:
  - dataset `3bab82db-2e34-4009-997c-4cbe60e546fd`
  - initial source-reference version `a312acde-0ea4-4b09-92a6-a0fa37534fa4`
  - source file `b48d91ff-7d0e-4a0d-88a8-d407922e0e29`
  - source hash `sha256:ea4c389797c401a66d655966429e53195a2cefe72e74576d3b1c9ba52238276c`
  - size 32 bytes, matching the local source SHA-256 exactly.
- Activity entries were `project-created`, `source-imported`, `dataset-created`.
- A second import (the replay target) also persisted as dataset `622a14be-4280-401f-a2a8-e921af8a2d96`, v1 `907be8b5-7780-4816-950d-206b4fff6bab`, source hash `sha256:4981db55c1a718f9f16855b9a1439961cf7d0cbee5d3470b326d1cfea2d2c182` (37 bytes), matching the local file.
- Negative import check: zero-byte `b4-owner-acceptance-empty.csv` was rejected with `The file could not be read as CSV.` / `The file contains no CSV records.`; total dataset count stayed at 5, so no project row was added.
- Result: **PASS**.

## B4.2 — Reopen a persisted CSV dataset

- A full page load of the direct `/clean?...` URL after import correctly had no in-memory session and showed `No data is imported yet` (expected: a clean URL alone is not the reopen path).
- Reopening from the project overview after a fresh load showed **Saved project dataset reopened** and preserved delimiter `Comma`, encoding UTF-8 and header record 1.
- Continuing reopened the same dataset/version without adding a duplicate: dataset count remained 1 and version count remained 1 at that point.
- After saving a cleaned version, opening version 2 from the project's version history showed the **Saved project dataset reopened** banner again, restored the snapshot, and displayed trimmed `Grace Hopper` and a 33-byte snapshot (versus the 32-byte source), which proves the snapshot was used rather than the original source reference. Version 2 ID: `82401c4a-4dee-4ecc-a46c-0785a672ae1d`.
- Result: **PASS**.

## B4.4 — Project recipes, replay, backup/restore, archive

### Save/list

- Added Trim whitespace (all columns) as step 1, then saved recipe **B4 ACCEPTANCE 2026-12-12 TRIM RECIPE**.
- Recipe ID `0fbee8ab-34de-4341-a920-743186654165`; project ID `abc5f45e-1e07-4e23-9ced-37bd632845c5`; operations `[{"type":"trim","scope":{"kind":"all"}}]`; source columns `id`, `name`; import settings comma/UTF-8/header 1. No file name or cell values in the recipe.
- Project overview listed the recipe with **Replay recipe** and **Delete** actions.
- Saved cleaned result as version 2 `82401c4a-4dee-4ecc-a46c-0785a672ae1d`, parent `a312acde-0ea4-4b09-92a6-a0fa37534fa4`, snapshot hash `sha256:fe54051fabb502b12a1f70f2985dc32b4a878272eaa7f4836dc80fa63e72443a`.
- Reload persistence: after navigating away/reloading, the recipe and both versions were still listed.

### Replay

- Replayed the recipe against a different CSV, `b4-owner-acceptance-replay-target.csv`.
- Replay preview showed 2 records in, 2 after, 1 value changed (`" Katherine Johnson "` -> `"Katherine Johnson"`), with no workspace change before confirmation.
- Confirming created new dataset `622a14be-4280-401f-a2a8-e921af8a2d96`, initial version `907be8b5-7780-4816-950d-206b4fff6bab`, source `04793097-0249-408f-9c04-8589df4bd2c5`, hash matching the 37-byte target file. The recipe's Trim step was adopted in the cleaning workspace.
- Saved the replay result as child version `272bdd2e-d376-437c-84d4-f3cb4faaeac4`, parent `907be8b5-7780-4816-950d-206b4fff6bab`, snapshot hash `sha256:0565e5bc9bcc51b0d6ab5050d723cd385b0bf4a73403f6b23d7688c65de525a2`.

### Backup export

- Exported `b4-acceptance-2026-12-12-primary.tfbackup` (8,158 bytes, SHA-256 `F1C831205098F3963D6F4AA738EE93F2C0B266672654F7A78D9554C818A2CC16`).
- File header `TABEFORM-PROJECT-BACKUP\n`; manifest schema version **2**; project name and original project ID present; 2 datasets, 4 versions, 2 sources and the project recipe included; source hashes unchanged in the manifest.

### Restore into a separate project

- Restore confirm read: `Restore "B4 ACCEPTANCE 2026-12-12 PRIMARY" as a separate project? Existing projects will not be overwritten.`
- Accepting created `Copy of B4 ACCEPTANCE 2026-12-12 PRIMARY`, project ID `b14eb783-95d3-4f2c-972d-f31972a4338e` (distinct from the source project).
- Remapped IDs:
  - dataset `7c23cb46-d318-4dfe-ac66-88b40c4e60a0` (v1 `f9fe043a-fb45-4671-96d1-8ee3de08a620`, v2 `d106cb14-3a06-48f7-94d4-8965c2f383af`)
  - dataset `0af77004-8bba-4401-9d85-ad6089d6ef41` (v1 `b5ee1d36-547b-4752-9211-2cf3d717651e`, v2 `1e6ae3d5-804b-471d-8cf0-2d74810ef1c3`)
  - recipe `38ccf302-8c1c-4ed8-9171-5545733faa4c`
  - sources `435de14b-9d05-408a-82d9-0e012b73218f` and `bda80f9b-f1e0-4cf9-96b2-a2673344610c`
- Source hashes, version content hashes, parent lineage, operation log and recipe operations were preserved; only IDs and project ID changed.
- Activity showed `Project restored from backup`.

### Archived-project restrictions

- Archived the restored copy (`b14eb783-...`).
- UI showed `This project is archived.` (`Restore project` available) and:
  - `Import CSV to project` removed;
  - `Open saved dataset` disabled for both datasets;
  - `Remove from project` disabled;
  - recipe **Replay recipe** link removed and Delete disabled (`Archived project`);
  - dataset selection/opening blocked, so project cleaning/version/recipe writes cannot be reached.
- Result: **PASS** for the owner-visible workflow. Repository-level rejection of writes to archived projects is covered by automated tests; this session did not force a write through the repository API.

## B4.5 — CSV export and original download in project context

Project: `B4 ACCEPTANCE 2026-12-12 EXPORT` (`7b400f76-f300-4d62-9056-f8237f2e05aa`)  
Dataset: `6534d86f-b6b2-437f-8c5f-652d9a66717c`  
Initial version: `9407086d-dc19-4819-a79c-e424394f8117`  
Source: `d351fead-768d-4440-95a8-eb146adf827a` (23 bytes)

- Import preview retained exact source bytes; `Download original file` produced 23 bytes with SHA-256 `DF983ABE...B58895`, byte-identical to the source and to the import upload.
- After Continue, the export panel's `Download original file (unchanged)` produced the same 23 bytes and same SHA-256 `DF983ABE...B58895`. Both downloads had hex `69 64 2C 6E 61 6D 65 0A 31 2C 20 41 64 61 20 0A 32 2C 3D 31 2B 31 0A`.
- Formula-like warning after Trim: exactly `Found 1 value and 0 headers that start with a formula character.`; affected value `=1+1` in column `name`; the mitigation checkbox `Prefix these values with an apostrophe...` was **unchecked** by default and was left off.
- Applied Trim whitespace (all columns): 1 value changed, 0 rows removed.
- `Download CSV` produced filename `b4-owner-acceptance-b45-cleaned.csv`, 24 bytes, SHA-256 `DF7F9BD6E8E27877123AC5CB0D0FC375A64FB8A73F9CCCCC8AF9C56E0CF68EC9`.
- Cleaned byte checks:
  - UTF-8 BOM: **none** (first byte `0x69`);
  - line endings: 3 CRLF, 0 bare LF; ends with CRLF;
  - delimiter: comma;
  - exact content: `id,name\r\n1,Ada\r\n2,=1+1\r\n`;
  - `Ada` has no leading or trailing space;
  - formula text remains `=1+1`.
- After both original downloads and the cleaned download, IndexedDB still contained exactly **1 version** for the dataset/version `9407086d-...` and no new recipe; the project overview showed `1 version record(s)`. No download created a version or mutated the source.
- Result: **PASS**.

## Final IndexedDB state for the acceptance data

Captured at `2026-12-12T16:25:20.530Z`:

- projects: 3
- datasets: 5
- datasetVersions: 9
- sourceFiles: 5
- projectRecipes: 2
- activity: 19

A second export at `2026-12-12T16:37:16.277Z` confirmed the same counts. All source SHA-256 values and version content hashes in IndexedDB matched the local source/snapshot checks above. No console warnings or errors were recorded in the final tab. The full record dump is in `indexeddb/b4-owner-acceptance-indexeddb-records.json`.

## Screenshots

- `screenshots/shot-01-b41-project-created.jpg`
- `screenshots/shot-02-b41-b45-import-preview.jpg`
- `screenshots/shot-03-b42-direct-clean-reload-empty-session.jpg`
- `screenshots/shot-04-b42-project-overview-1-version.jpg`
- `screenshots/shot-05-b42-reopened-source-v1.jpg`
- `screenshots/shot-06-b44-project-overview-recipe-2-versions.jpg`
- `screenshots/shot-07-b44-replay-preview.jpg`
- `screenshots/shot-08-b44-archived-restrictions.jpg`
- `screenshots/shot-09-b45-trim-step.jpg`
- `screenshots/shot-10-b45-formula-warning-default-off.jpg`
- `screenshots/shot-11-b45-project-1-version-after-downloads.jpg`

## Limitations / not repeated in this session

- Corrupt/missing source and snapshot hash-failure recovery were not induced manually because doing so would corrupt temporary project data; those are covered by automated tests.
- Schema-v1 backup compatibility (a backup without recipes) was not hand-crafted in this session; automated tests cover it.
- Repository-level archived-project write rejection was not forced through the API to avoid side effects; the UI restrictions above were observed directly.
- The manual walkthrough did not rerun the automated suite; docs-only CI run `49000360470` passed on evidence commit `0d49830938eff1419435f4e73483655945034407`. Existing CI evidence remains the automated reference for application behavior.
- Browser download capture is limited to 5 MiB per file; all acceptance files were far below that limit.

## Cleanup status

The original temporary evidence folder and the three temporary projects are intentionally left in place pending owner confirmation that the GitHub evidence is complete:

- `C:\Users\great\AppData\Local\Temp\opencode\b4-owner-acceptance-2026-12-12`
- `abc5f45e-...` (`B4 ACCEPTANCE 2026-12-12 PRIMARY`)
- `b14eb783-...` (`Copy of B4 ACCEPTANCE 2026-12-12 PRIMARY`, archived)
- `7b400f76-...` (`B4 ACCEPTANCE 2026-12-12 EXPORT`)
- Browser download/screenshot cache artifacts for the same test files

No existing user project or data was deleted.
