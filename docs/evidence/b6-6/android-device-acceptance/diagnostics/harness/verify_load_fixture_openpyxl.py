import json, sys, warnings
from pathlib import Path
import openpyxl
run = Path(sys.argv[1])
source_path = run / "fixtures" / "load-fixture.xlsx"
edited_path = run / "evidence" / "edited" / "load-fixture-edited.xlsx"
report_path = run / "evidence" / "openpyxl" / "load-fixture-openpyxl-report.json"
with warnings.catch_warnings(record=True) as caught:
    warnings.simplefilter("always")
    source = openpyxl.load_workbook(source_path, data_only=False)
    edited = openpyxl.load_workbook(edited_path, data_only=False)
    source_cells = sum(1 for row in source["Data"].iter_rows() for cell in row if cell.value is not None)
    edited_cells = sum(1 for row in edited["Data"].iter_rows() for cell in row if cell.value is not None)
    errors = []
    if source.sheetnames != ["Data"] or edited.sheetnames != ["Data"]:
        errors.append("sheet names differ from expected ['Data']")
    if edited["Data"]["B2"].value != "Tabelform load fixture edit":
        errors.append(f"B2 value mismatch: {edited['Data']['B2'].value!r}")
    if source_cells != edited_cells:
        errors.append(f"non-empty cell count changed: {source_cells} -> {edited_cells}")
    report = {
        "schema": "b6-6-load-fixture-openpyxl/v1",
        "openpyxlVersion": openpyxl.__version__,
        "sourceMatches": str(source_path.name),
        "editedMatches": str(edited_path.name),
        "sourceSheetNames": source.sheetnames,
        "editedSheetNames": edited.sheetnames,
        "sourceNonEmptyCells": source_cells,
        "editedNonEmptyCells": edited_cells,
        "editedCell": {"sheet": "Data", "cell": "B2", "value": edited["Data"]["B2"].value},
        "sourceB2Value": source["Data"]["B2"].value,
        "warnings": [str(w.message) for w in caught],
        "errors": errors,
        "pass": not errors,
    }
report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
print(json.dumps({k: report[k] for k in ("pass", "sourceNonEmptyCells", "editedNonEmptyCells", "editedCell", "warnings", "errors")}, indent=2))
sys.exit(0 if not errors else 1)
