# Batch 5 & 6 Owner Walkthrough — Acceptance Record

**Decision:** ACCEPT WITH EXCEPTIONS  
**Owner decision date:** 2026-12-19  
**Application under test:** Tabelform  
**Tested commit:** `7b7ef57`  
**Tested branch:** `b66-existing-workbook-preservation`  
**Environment:** OpenCode desktop app, Chromium, local URL `http://localhost:5173/tabelform/`  
**Fixture:** `positive-feature-rich.xlsx`, 13,839 bytes  
**Fixture SHA-256:** `B74743FF1F986E0D725343C03ED73DE847D0135F68F4C6E0F243566525BB28E0`

This permanent record captures the product owner's supplied walkthrough summary and explicit acceptance. The separately produced `BATCH-5-6-OWNER-WALKTHROUGH-REPORT.md` was reported as 12,424 bytes, but its full contents were not attached to this GitHub update. This record therefore does not claim to reproduce screenshots or detailed logs that were not supplied here.

## Batch 5 — Workbook import and project persistence

| Walkthrough item | Result |
|---|---|
| Import multi-sheet XLSX | PASS |
| Visible, hidden and very-hidden worksheets listed and selectable | PASS |
| Multiple worksheets have independent previews and header rows | PASS |
| Changing one worksheet's header leaves the others unchanged | PASS |
| Save workbook to project | PASS |
| Reload browser and reopen project | PASS |
| Workbook and worksheet relationships reopen correctly in project view | PASS |
| Original workbook byte immutability | BLOCKED for UI-based reopen verification; filesystem SHA-256 unchanged |
| Backup and restore | PARTIAL — backup export works; full restore journey not established |

### Accepted exception — B5.6 workbook reopen action

Clicking **Reopen workbook** on the project page navigated to an Excel URL containing project/workbook identifiers, but no workbook content appeared after more than 20 seconds. No console errors were observed. This is a user-visible silent failure and is tracked in [GitHub issue #83](https://github.com/john-nelsongreat/tabelform/issues/83).

The unchanged fixture hash is evidence that the original file bytes were not modified during this walkthrough. It does not prove that the UI reopen journey works. The owner accepts the Batch 5 work with this explicit exception; the defect remains open and must be fixed before claiming the persisted workbook reopen journey fully verified or treating it as release-ready.

## Batch 6 — Excel cleaning operations

All eight reported walkthrough areas passed:

1. Row/column selection, removal, rename and reorder.
2. Blank cells, empty strings, whitespace and duplicates.
3. Numeric, date, Boolean and identifier conversions.
4. Text normalization, case conversion and find/replace.
5. Preview does not change the projection until Apply.
6. Cancel, apply, undo and redo.
7. Per-worksheet operation isolation.
8. Original workbook bytes and formulas remain unchanged.

The owner accepted these Batch 6 cleaning journeys.

## Scope and release boundaries

- This acceptance covers the B5.1–B5.6 and B6.1–B6.5 owner walkthrough journeys represented in the supplied summary.
- B5.6 is accepted with the reopen exception above; issue #83 remains open.
- Backup export passed, but restore verification was partial and is not represented as fully accepted.
- The fixture SHA-256 was unchanged before and after the walkthrough.
- This walkthrough does not approve production XLSX write-back or merge PR #80. The isolated B6.6 writer prototype and its separate production gates remain distinct.
- Automated CI evidence and this manual owner acceptance are separate evidence types. No claim is made that a later commit than the tested commit was manually walked through.

## Owner decision

**ACCEPT WITH EXCEPTIONS.** Batch 5 and Batch 6 owner walkthrough acceptance is recorded on 2026-12-19. The B5.6 reopen defect is explicitly excluded from the accepted behavior and remains tracked by issue #83.