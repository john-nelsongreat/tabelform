# Batch 4 Owner Acceptance Report

**Status:** ACCEPTED — Batch 4 complete  
**Owner acceptance date:** 2026-12-12  
**Feature results:** B4.1 PASS · B4.2 PASS · B4.3 PASS (already owner-verified) · B4.4 PASS · B4.5 PASS  
**Verified implementation commit:** `966a1b27a33f086b2236186772f7cb38c6900ba7`  
**Verification branch:** `batch4-b44-b45-verification`  
**Verification worktree:** `C:\Users\great\AppData\Local\Temp\opencode\tabelform-b4-verification-d31f2ee`  
**Application origin:** `http://localhost:5173/tabelform/`  
**Evidence publication:** the commit that adds this report and its sibling evidence files; see the Git history for this directory.

This is the permanent, consolidated owner acceptance record. The walkthrough was performed manually in the OpenCode built-in Chromium browser against an unmodified working tree at the verified implementation commit. No application code, Git branch, commit, roadmap status or sign-off record was changed during the walkthrough itself. The product owner subsequently accepted the review and authorized the status and evidence updates recorded here.

## 1. Executive result

The owner formally accepted the complete Batch 4 owner acceptance review on 2026-12-12. The manual walkthrough covered the four features that were still awaiting owner workflow verification:

| Feature | Manual result | Owner decision | Roadmap status |
| --- | --- | --- | --- |
| B4.1 — Route CSV import into a selected project | PASS | Accepted | `[x]` owner verified / completed |
| B4.2 — Reopen a persisted CSV dataset | PASS | Accepted | `[x]` owner verified / completed |
| B4.3 — Adapt cleaning operations to create dataset versions | Previously accepted; not reopened | Retained as complete | `[x]` owner verified / completed |
| B4.4 — Project recipes, replay, backup/restore, archive | PASS | Accepted | `[x]` owner verified / completed |
| B4.5 — CSV export and original download in project context | PASS | Accepted | `[x]` owner verified / completed |

**Batch 4 is complete.** Batch 5 has not been started. No approval is recorded for Batch 5, deployment, release or any unrelated roadmap item.

## 2. Environment, scope and method

- **Repository:** `https://github.com/john-nelsongreat/tabelform.git`
- **Commit under test:** `966a1b27a33f086b2236186772f7cb38c6900ba7`
- **Branch/worktree:** `batch4-b44-b45-verification` at the verification worktree named above. The main worktree was left untouched.
- **Browser:** OpenCode built-in Chromium, using the same browser profile and localhost origin throughout.
- **Storage:** IndexedDB database `tabelform:projects`; final records were exported as JSON and are preserved in `indexeddb/b4-owner-acceptance-indexeddb-records.json`.
- **Persistence checks:** Full document navigations/reloads were used; saved datasets were reopened through the project overview, which is the application's supported reopen path. A direct `/clean?...` reload intentionally showed no in-memory session.
- **Test isolation:** Temporary projects were created from an empty acceptance state. Existing user projects and data were not deleted or overwritten.
- **Byte checks:** Local files and browser downloads were hashed with SHA-256 and compared byte-for-byte. The B4.5 source preserves the trailing space in `1, Ada ` and the formula-like text `=1+1`.
- **Worktree state:** Clean before and after the walkthrough; no application source files changed.

## 3. B4.1 — Route CSV import into a selected project

### Expected

A CSV imported through a project's **Import CSV to project** link must persist in that project with the original bytes and SHA-256, the chosen import settings, dimensions and an initial source-reference version. Invalid files must be rejected without creating project data.

### Actual

- Imported `b4-owner-acceptance-replay.csv` into **B4 ACCEPTANCE 2026-12-12 PRIMARY** (`abc5f45e-1e07-4e23-9ced-37bd632845c5`).
- The import banner identified the selected project before import.
- Persisted records:
  - Dataset `3bab82db-2e34-4009-997c-4cbe60e546fd`
  - Initial source-reference version `a312acde-0ea4-4b09-92a6-a0fa37534fa4`
  - Source file `b48d91ff-7d0e-4a0d-88a8-d407922e0e29`, 32 bytes
  - Source hash `sha256:ea4c389797c401a66d655966429e53195a2cefe72e74576d3b1c9ba52238276c`
- The stored source hash matched the local 32-byte source exactly.
- A second import also persisted as dataset `622a14be-4280-401f-a2a8-e921af8a2d96`, initial version `907be8b5-7780-4816-950d-206b4fff6bab`, source `04793097-0249-408f-9c04-8589df4bd2c5` (37 bytes), with hash `sha256:4981db55c1a718f9f16855b9a1439961cf7d0cbee5d3470b326d1cfea2d2c182`, also matching the local file.
- Activity recorded `project-created`, `source-imported` and `dataset-created` events with fixed, privacy-safe summaries.
- Negative check: the zero-byte `b4-owner-acceptance-empty.csv` fixture was rejected with `The file could not be read as CSV.` and `The file contains no CSV records.` The total dataset count stayed at 5, so no project row was added.

### Result

**PASS.** Project-scoped import persisted exact source bytes/hash, settings, dimensions and the initial version; the invalid empty file was rejected without data creation.

## 4. B4.2 — Reopen a persisted CSV dataset

### Expected

After a full page load, a persisted dataset must be reopenable from the project overview with its saved import settings and source/snapshot data restored, without creating a duplicate dataset.

### Actual

- A full page load of the direct `/clean?projectId=...&datasetId=...&versionId=...` URL showed `No data is imported yet`. This is the expected boundary: a clean URL alone does not rebuild an in-memory session.
- Reopening through **Open saved dataset** from the project overview after a fresh load showed **Saved project dataset reopened** and restored delimiter `Comma`, encoding `UTF-8` and header record 1.
- Continuing reopened the same dataset/version without adding a duplicate.
- After saving a cleaned result, opening version 2 from the project's version history showed the **Saved project dataset reopened** banner again, restored the snapshot and displayed trimmed `Grace Hopper`.
- The reopened snapshot was 33 bytes of serialized cleaned content versus the 32-byte original source, confirming that the snapshot was used rather than the original source reference.
- Snapshot version ID: `82401c4a-4dee-4ecc-a46c-0785a672ae1d`, content hash `sha256:fe54051fabb502b12a1f70f2985dc32b4a878272eaa7f4836dc80fa63e72443a`.

### Result

**PASS.** Reopening from the project overview after a full load restored settings and source/snapshot data without duplication.

## 5. B4.3 — Adapt cleaning operations to create dataset versions

B4.3 was owner-verified before this walkthrough and was intentionally not reopened or re-scoped. Its accepted behavior remains the explicit **Save cleaned result as version** flow with immutable source-reference v1, snapshot lineage, ordered operation provenance and a required reopen of each committed snapshot before continuing. The detailed record is in [`docs/B4.3-CLEANING-VERSION-INTEGRATION.md`](../../B4.3-CLEANING-VERSION-INTEGRATION.md). B4.3 remains `[x]` owner verified / completed.

## 6. B4.4 — Project recipes, replay, backup/restore and archive

### Expected

A project-scoped recipe must survive reload, replay against a different CSV into a new project dataset, be included in a project backup, restore into a separate project with remapped IDs, and be read-only in an archived project. Global localStorage recipes must remain unchanged.

### Actual

#### 6.1 Recipe save and listing

- Saved **B4 ACCEPTANCE 2026-12-12 TRIM RECIPE** in the primary project.
- Recipe ID: `0fbee8ab-34de-4341-a920-743186654165`
- Project ID: `abc5f45e-1e07-4e23-9ced-37bd632845c5`
- Operations: `[{"type":"trim","scope":{"kind":"all"}}]`
- Source columns: `id`, `name`
- Import settings: comma / UTF-8 / header 1
- The recipe record contained no file name, source bytes or cell values.
- The project overview listed the recipe with **Replay recipe** and **Delete** actions.
- Saved the cleaned result as version 2 `82401c4a-4dee-4ecc-a46c-0785a672ae1d`, parent `a312acde-0ea4-4b09-92a6-a0fa37534fa4`, snapshot hash `sha256:fe54051fabb502b12a1f70f2985dc32b4a878272eaa7f4836dc80fa63e72443a`.

#### 6.2 Reload persistence

- After navigating away and reloading, the recipe and both versions were still listed in the project overview.

#### 6.3 Replay into a new project dataset

- Replayed the recipe against a different file, `b4-owner-acceptance-replay-target.csv` (37 bytes).
- The replay preview showed 2 records in, 2 records after, 0 rows removed and 1 value changed (`" Katherine Johnson "` -> `"Katherine Johnson"`); nothing changed in the workspace before confirmation.
- Confirming created:
  - Dataset `622a14be-4280-401f-a2a8-e921af8a2d96`
  - Initial version `907be8b5-7780-4816-950d-206b4fff6bab`
  - Source `04793097-0249-408f-9c04-8589df4bd2c5`, hash `sha256:4981db55c1a718f9f16855b9a1439961cf7d0cbee5d3470b326d1cfea2d2c182`
- The recipe's Trim step was adopted in the cleaning workspace.
- Saved the replay result as child version `272bdd2e-d376-437c-84d4-f3cb4faaeac4`, parent `907be8b5-7780-4816-950d-206b4fff6bab`, snapshot hash `sha256:0565e5bc9bcc51b0d6ab5050d723cd385b0bf4a73403f6b23d7688c65de525a2`.

#### 6.4 Backup export

- Exported `b4-acceptance-2026-12-12-primary.tfbackup`.
- Size: 8,158 bytes
- SHA-256: `F1C831205098F3963D6F4AA738EE93F2C0B266672654F7A78D9554C818A2CC16`
- Header: `TABEFORM-PROJECT-BACKUP`
- Manifest schema version: **2**
- Contents: original project name and ID, 2 datasets, 4 versions, 2 source files and 1 project recipe.
- Source hashes in the manifest matched the stored source hashes.

#### 6.5 Restore into a separate project

- The restore confirmation read: `Restore "B4 ACCEPTANCE 2026-12-12 PRIMARY" as a separate project? Existing projects will not be overwritten.`
- Accepting created **Copy of B4 ACCEPTANCE 2026-12-12 PRIMARY** with project ID `b14eb783-95d3-4f2c-972d-f31972a4338e`, distinct from the source project.
- Remapped records:
  - Dataset `7c23cb46-d318-4dfe-ac66-88b40c4e60a0`: v1 `f9fe043a-fb45-4671-96d1-8ee3de08a620`, v2 `d106cb14-3a06-48f7-94d4-8965c2f383af`
  - Dataset `0af77004-8bba-4401-9d85-ad6089d6ef41`: v1 `b5ee1d36-547b-4752-9211-2cf3d717651e`, v2 `1e6ae3d5-804b-471d-8cf0-2d74810ef1c3`
  - Recipe `38ccf302-8c1c-4ed8-9171-5545733faa4c`
  - Source files `435de14b-9d05-408a-82d9-0e012b73218f` and `bda80f9b-f1e0-4cf9-96b2-a2673344610c`
- Source hashes, version content hashes, parent lineage, operation logs and recipe operations were preserved; only IDs and the project ID changed.
- Activity recorded `Project restored from backup`.

#### 6.6 Archived-project restrictions

Archived the restored copy (`b14eb783-95d3-4f2c-972d-f31972a4338e`). The UI showed `This project is archived.` and:

- **Import CSV to project** was removed;
- **Open saved dataset** was disabled for both datasets;
- **Remove from project** was disabled;
- **Replay recipe** was removed and recipe **Delete** was disabled with `Archived project`;
- Dataset opening was blocked, so cleaning, version and recipe writes could not be reached from the UI;
- **Restore project** remained available.

### Result

**PASS** for the owner-visible workflow. Project recipe save/list/replay, reload persistence, schema-v2 backup with recipe, separate-project restore with ID remapping and archived read-only restrictions all behaved as specified.

## 7. B4.5 — CSV export and original download in project context

### Expected

Both the import-preview original download and the cleaning-panel original download must return the exact retained source bytes. Formula-like detection must report the expected value, the mitigation must be off by default, the cleaned CSV must use the established defaults, and downloading must not create a project version.

### Actual

Project: **B4 ACCEPTANCE 2026-12-12 EXPORT** (`7b400f76-f300-4d62-9056-f8237f2e05aa`)  
Dataset: `6534d86f-b6b2-437f-8c5f-652d9a66717c`  
Initial version: `9407086d-dc19-4819-a79c-e424394f8117`  
Source: `d351fead-768d-4440-95a8-eb146adf827a`, 23 bytes, SHA-256 `DF983ABEA4E535E0F0BB2B777CB2B83A1D4DAAB53FCA00073E510C92E5B58895`

Source bytes were exactly `id,name\n1, Ada \n2,=1+1\n`; the trailing space after `Ada` was preserved. Hex: `69 64 2C 6E 61 6D 65 0A 31 2C 20 41 64 61 20 0A 32 2C 3D 31 2B 31 0A`.

#### 7.1 Original-byte downloads

- **Import preview download:** 23 bytes, SHA-256 `DF983ABEA4E535E0F0BB2B777CB2B83A1D4DAAB53FCA00073E510C92E5B58895`, byte-identical to the source.
- **Cleaning export original download:** the same 23 bytes and the same SHA-256, byte-identical to the source.
- Both downloads had the same hex as the source.
- Browser download IDs: `file_90b6bd83-af4a-4ca3-be40-c0eb12b270ef` (import preview) and `file_3555149a-8acc-4801-804d-263656143137` (cleaning panel).

#### 7.2 Formula-like warning

- After Trim, the warning read exactly: `Found 1 value and 0 headers that start with a formula character.`
- The affected value was `=1+1` in column `name`.
- The mitigation checkbox `Prefix these values with an apostrophe so spreadsheets read them as text` was **unchecked by default** and was left off.

#### 7.3 Cleaned CSV

- Applied Trim whitespace (all columns): 1 value changed, 0 rows removed.
- Downloaded `b4-owner-acceptance-b45-cleaned.csv`.
- Size: 24 bytes
- SHA-256: `DF7F9BD6E8E27877123AC5CB0D0FC375A64FB8A73F9CCCCC8AF9C56E0CF68EC9`
- No UTF-8 BOM (first byte `0x69`)
- 3 CRLF line endings, 0 bare LF
- Comma delimiter
- Exact content: `id,name\r\n1,Ada\r\n2,=1+1\r\n`
- `Ada` had no leading or trailing space; the formula text remained `=1+1`.

#### 7.4 Download lifecycle

- After both original downloads and the cleaned download, IndexedDB still contained exactly one version for the dataset (`9407086d-dc19-4819-a79c-e424394f8117`).
- The project overview showed `1 version record(s)` and `1 saved` dataset.
- No download created a recipe or a new version, and the saved source was not mutated.

### Result

**PASS.** Both original downloads were byte-identical, formula detection reported exactly one value, mitigation was off, the cleaned output matched the expected defaults and no version was created.

## 8. SHA-256 and byte integrity

| Artifact | Bytes | SHA-256 | Result |
| --- | ---: | --- | --- |
| B4.5 source `b4-owner-acceptance-b45.csv` | 23 | `DF983ABEA4E535E0F0BB2B777CB2B83A1D4DAAB53FCA00073E510C92E5B58895` | Reference |
| B4.5 import-preview original download | 23 | `DF983ABEA4E535E0F0BB2B777CB2B83A1D4DAAB53FCA00073E510C92E5B58895` | Exact match |
| B4.5 cleaning-export original download | 23 | `DF983ABEA4E535E0F0BB2B777CB2B83A1D4DAAB53FCA00073E510C92E5B58895` | Exact match |
| B4.5 cleaned download | 24 | `DF7F9BD6E8E27877123AC5CB0D0FC375A64FB8A73F9CCCCC8AF9C56E0CF68EC9` | Expected cleaned output |
| B4.4 backup | 8,158 | `F1C831205098F3963D6F4AA738EE93F2C0B266672654F7A78D9554C818A2CC16` | Schema v2, recipe included |
| B4.1 source `b4-owner-acceptance-replay.csv` | 32 | `EA4C389797C401A66D655966429E53195A2CEFE72E74576D3B1C9BA52238276C` | IndexedDB match |
| B4.4 replay-target source `b4-owner-acceptance-replay-target.csv` | 37 | `4981DB55C1A718F9F16855B9A1439961CF7D0CBEE5D3470B326D1CFEA2D2C182` | IndexedDB match |
| Empty-file negative fixture | 0 | `E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855` | Rejected without data creation |

The cleaned-byte program check reported `hasUtf8Bom=false`, `crlfCount=3`, `bareLfCount=0`, `exactText=true`. A complete checksum list for every preserved file is in [`SHA256SUMS.txt`](SHA256SUMS.txt).

## 9. IndexedDB evidence

Final acceptance-state counts captured at `2026-12-12T16:25:20.530Z`:

| Store | Count |
| --- | ---: |
| `projects` | 3 |
| `datasets` | 5 |
| `datasetVersions` | 9 |
| `sourceFiles` | 5 |
| `projectRecipes` | 2 |
| `activity` | 19 |

A second export at `2026-12-12T16:37:16.277Z` confirmed the same counts. The complete record dump, including projects, datasets, versions, source metadata, recipes and activity, is preserved in [`indexeddb/b4-owner-acceptance-indexeddb-records.json`](indexeddb/b4-owner-acceptance-indexeddb-records.json).

Key records:

| Record | ID |
| --- | --- |
| Primary project | `abc5f45e-1e07-4e23-9ced-37bd632845c5` |
| Primary dataset 1 | `3bab82db-2e34-4009-997c-4cbe60e546fd` |
| Primary dataset 1 v1 | `a312acde-0ea4-4b09-92a6-a0fa37534fa4` |
| Primary dataset 1 v2 | `82401c4a-4dee-4ecc-a46c-0785a672ae1d` |
| Primary dataset 2 | `622a14be-4280-401f-a2a8-e921af8a2d96` |
| Primary dataset 2 v1 | `907be8b5-7780-4816-950d-206b4fff6bab` |
| Primary dataset 2 v2 | `272bdd2e-d376-437c-84d4-f3cb4faaeac4` |
| Primary recipe | `0fbee8ab-34de-4341-a920-743186654165` |
| Restored project | `b14eb783-95d3-4f2c-972d-f31972a4338e` |
| Restored dataset 1 | `7c23cb46-d318-4dfe-ac66-88b40c4e60a0` |
| Restored dataset 2 | `0af77004-8bba-4401-9d85-ad6089d6ef41` |
| Restored recipe | `38ccf302-8c1c-4ed8-9171-5545733faa4c` |
| Export project | `7b400f76-f300-4d62-9056-f8237f2e05aa` |
| Export dataset | `6534d86f-b6b2-437f-8c5f-652d9a66717c` |
| Export dataset v1 | `9407086d-dc19-4819-a79c-e424394f8117` |

All source SHA-256 values and version content hashes in IndexedDB matched the local source/snapshot checks above. No browser console warnings or errors were recorded in the final tab.

## 10. Screenshots and preserved artifacts

### Screenshots

| File | What it shows |
| --- | --- |
| [`shot-01-b41-project-created.jpg`](screenshots/shot-01-b41-project-created.jpg) | Primary acceptance project created |
| [`shot-02-b41-b45-import-preview.jpg`](screenshots/shot-02-b41-b45-import-preview.jpg) | Project-scoped import preview for the primary project |
| [`shot-03-b42-direct-clean-reload-empty-session.jpg`](screenshots/shot-03-b42-direct-clean-reload-empty-session.jpg) | Direct `/clean` reload has no in-memory session |
| [`shot-04-b42-project-overview-1-version.jpg`](screenshots/shot-04-b42-project-overview-1-version.jpg) | Project overview before reopen |
| [`shot-05-b42-reopened-source-v1.jpg`](screenshots/shot-05-b42-reopened-source-v1.jpg) | Saved dataset reopened with restored settings |
| [`shot-06-b44-project-overview-recipe-2-versions.jpg`](screenshots/shot-06-b44-project-overview-recipe-2-versions.jpg) | Saved recipe and version 2 in the project overview |
| [`shot-07-b44-replay-preview.jpg`](screenshots/shot-07-b44-replay-preview.jpg) | Replay preview showing one value changed before confirmation |
| [`shot-08-b44-archived-restrictions.jpg`](screenshots/shot-08-b44-archived-restrictions.jpg) | Archived project with import, open/remove and recipe actions restricted |
| [`shot-09-b45-trim-step.jpg`](screenshots/shot-09-b45-trim-step.jpg) | Trim step applied in the export project |
| [`shot-10-b45-formula-warning-default-off.jpg`](screenshots/shot-10-b45-formula-warning-default-off.jpg) | Formula-like warning with mitigation unchecked |
| [`shot-11-b45-project-1-version-after-downloads.jpg`](screenshots/shot-11-b45-project-1-version-after-downloads.jpg) | Export project still has one version after downloads |

### Preserved artifacts

| File | Purpose |
| --- | --- |
| [`artifacts/b4-owner-acceptance-b45.csv`](artifacts/b4-owner-acceptance-b45.csv) | B4.5 source with trailing space and formula-like value |
| [`artifacts/b4-owner-acceptance-replay.csv`](artifacts/b4-owner-acceptance-replay.csv) | B4.1/B4.4 primary source |
| [`artifacts/b4-owner-acceptance-replay-target.csv`](artifacts/b4-owner-acceptance-replay-target.csv) | B4.4 replay target |
| [`artifacts/b4-owner-acceptance-empty.csv`](artifacts/b4-owner-acceptance-empty.csv) | Zero-byte negative-test fixture |
| [`artifacts/b45-original-import-download.csv`](artifacts/b45-original-import-download.csv) | Original download from the import preview |
| [`artifacts/b45-original-cleaning-download.csv`](artifacts/b45-original-cleaning-download.csv) | Original download from the cleaning export panel |
| [`artifacts/b45-cleaned-download.csv`](artifacts/b45-cleaned-download.csv) | Cleaned CSV export |
| [`artifacts/b4-acceptance-2026-12-12-primary.tfbackup`](artifacts/b4-acceptance-2026-12-12-primary.tfbackup) | Schema-v2 project backup with recipe |
| [`indexeddb/b4-owner-acceptance-indexeddb-records.json`](indexeddb/b4-owner-acceptance-indexeddb-records.json) | Detailed IndexedDB record evidence |
| [`EVIDENCE-MANIFEST.md`](EVIDENCE-MANIFEST.md) | Evidence manifest with IDs, hashes and limitations |
| [`SHA256SUMS.txt`](SHA256SUMS.txt) | Checksums for all preserved evidence files |

Original filenames were retained where practical. No browser cache, runtime temporary file, credential or unrelated personal data is included.

## 11. Failures, limitations and inconclusive checks

No application failure was observed during the walkthrough. No browser console warnings or errors were recorded.

The following checks were not manually repeated in this session:

- Corrupt or missing source/snapshot hash-failure recovery was not induced manually, because doing so would have required corrupting temporary acceptance data. Automated tests cover it.
- Schema-v1 backup compatibility for backups without recipes was not hand-crafted in this session. Automated tests cover it.
- Repository-level rejection of writes to archived projects was not forced through the API to avoid side effects. The owner-visible UI restrictions were observed directly; repository-level rejection is covered by automated tests.
- The manual acceptance walkthrough did not rerun the automated suite. A separate docs-only CI run (`49000360470`) passed on evidence commit `0d49830938eff1419435f4e73483655945034407`; the existing CI evidence for the implementation and test-only changes remains the automated reference for application behavior.
- Browser download capture is limited to 5 MiB per file. All acceptance files were far below that limit.

Automation note: a known Chromium mouse-click error (`DOM.getNodeForLocation failed: No node found at given location`) occurred on a few pages. Keyboard focus plus Enter succeeded each time. This was a browser automation quirk, not an application failure.

## 12. Owner decision and project records

On 2026-12-12 the owner formally accepted the Batch 4 owner acceptance review and authorized the relevant roadmap and owner-verification record updates.

Recorded updates:

- B4.1: owner verified / completed.
- B4.2: owner verified / completed.
- B4.3: retained as owner verified / completed; not reopened.
- B4.4: owner verified / completed.
- B4.5: owner verified / completed.
- Batch 4 overall: complete.
- Verified implementation commit recorded as `966a1b27a33f086b2236186772f7cb38c6900ba7`.
- Permanent acceptance evidence referenced from `docs/DEVELOPMENT-ROADMAP.md` and the B4.4/B4.5 records.
- CI: workflow-dispatch run `49000360470` passed on evidence commit `0d49830938eff1419435f4e73483655945034407` (dependency audit, typecheck, lint, unit tests, build, scope/dist guards, dev-server smoke and Playwright).

No Batch 5 task was started, and no approval was recorded for Batch 5, deployment or release.

## 13. Temporary data and cleanup status

The original temporary evidence folder and temporary browser projects are intentionally still present pending owner confirmation that the GitHub evidence is complete:

- `C:\Users\great\AppData\Local\Temp\opencode\b4-owner-acceptance-2026-12-12`
- Project `B4 ACCEPTANCE 2026-12-12 PRIMARY` (`abc5f45e-1e07-4e23-9ced-37bd632845c5`)
- Project `Copy of B4 ACCEPTANCE 2026-12-12 PRIMARY` (`b14eb783-95d3-4f2c-972d-f31972a4338e`, archived)
- Project `B4 ACCEPTANCE 2026-12-12 EXPORT` (`7b400f76-f300-4d62-9056-f8237f2e05aa`)
- Browser download/screenshot cache artifacts for these test files

No existing user project or data was deleted. Cleanup requires separate owner approval after the permanent GitHub evidence is confirmed complete.
