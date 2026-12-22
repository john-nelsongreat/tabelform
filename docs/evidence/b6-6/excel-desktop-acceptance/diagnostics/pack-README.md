# B6.6 Microsoft Excel desktop revalidation pack

This pack contains every A1 public-corpus source/output pair accepted by the current B6.6 writer. The exact count is recorded in manifest.json. Every pair has already passed OpenPyXL 3.1.5 and LibreOffice 24.2.7.2 reopen checks. This is for the separate owner-controlled Microsoft Excel desktop check; Excel verification has not yet happened.

## Run on Windows with desktop Excel installed

Open PowerShell in this directory and run:

    Set-ExecutionPolicy -Scope Process Bypass
    .\verify-excel-desktop.ps1 -PackDirectory . -Interactive

The script records Excel version/build/OS, checks source and output hashes, opens the original and edited files in Excel, checks worksheet names/visibility and the edited cell value, saves an Excel round-trip copy without overwriting either supplied file, reopens that copy, and asks for owner confirmation that no repair/recovery warning or unexpected visual change appeared.

Review every workbook. If Excel displays a repair/recovery dialog, do not accept it as a pass; record the workbook ID and stop that sample. The script writes results/excel-desktop-report.json and round-trip copies under results/roundtrip/.

Do not edit the supplied source/ or output/ files. This is a desktop interoperability check, not approval to enable production write-back. Targets that intersect pivot-cache source ranges, pivot-table output ranges, or Excel table header rows are refused. Edits to chart objects represented by one-cell chart anchors are also refused; two-cell chart anchors remain eligible when all other checks pass. A workbook may contain a pivot table and still appear in this pack when its edited target is proven unrelated to every pivot dependency.
