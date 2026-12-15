# Hucre new-workbook streaming prototype

This is a research-only prototype of the separate new-workbook writer in the
preservation-first architecture. It evaluates the pinned hucre@1.4.0
writeXlsxStreamSheets API in both Node.js and a real Chromium module Worker.

The prototype writes a 100,000-row, six-column Data sheet and a separate Audit
sheet from async iterables. It requests ZIP64, inline strings, compression,
a frozen header row, and an auto-filter. The generated workbook is independently
checked with Python zipfile, XML parsing, and OpenPyXL, then reopened by
LibreOffice in CI.

No dependency is added to Tabelform's application package or lockfile. The
package is installed into a temporary CI prefix with lifecycle scripts disabled.
This does not authorize existing-workbook write-back and does not establish
Excel desktop compatibility. A successful result would support only a
new-workbook streaming candidate evaluation, not a production writer approval.
