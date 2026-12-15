# XlsxFlow new-workbook streaming prototype

Research-only evaluation of @xlsxflow/core@1.2.1 as a separate streaming writer
for new workbooks. It generates a 100,000-row workbook in Node and a real
Chromium module Worker, using async row iterables.

The workbook includes a styled header, a table with a table style, whole-number
data validation, frozen header row, and a very-hidden Audit sheet. The generated
output is checked with Python zipfile, XML parsing, and OpenPyXL, then reopened
by LibreOffice in CI. The candidate is installed in a temporary prefix with
lifecycle scripts disabled; no dependency is added to Tabelform's app package.

This prototype does not edit or preserve existing workbooks and does not
establish Excel desktop compatibility or production approval.


The feature-rich output is intended to test table metadata, table filtering, data
validation, freeze panes, and a very-hidden audit sheet separately from Hucre's
inline-string and auto-filter workbook. LibreOffice may normalize the table,
validation, or sheet state; any such losses are reported explicitly in the
round-trip verification artifact.


XlsxFlow 1.2.1's bundled ZIP writer explicitly rejects values that exceed the
32-bit ZIP limits and reports that ZIP64 is unsupported. This prototype output
is ZIP32; a production integration would therefore need a conservative output
size ceiling below 4 GiB or a different writer for larger outputs. The browser
and Node feature checks do not imply ZIP64 capability.
