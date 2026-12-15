#!/usr/bin/env python3
"""Reopen candidate XLSX outputs with LibreOffice and independently inspect them."""
import json, os, subprocess, sys, zipfile
from pathlib import Path
import openpyxl
root,out=Path(sys.argv[1]),Path(sys.argv[2]); out.mkdir(parents=True,exist_ok=True)
version=subprocess.check_output(["soffice","--version"],text=True).strip()
sources=[]
for p in sorted(root.glob("*.xlsx")):
    n=p.name
    if n.startswith("large-") or n.endswith("-large-roundtrip.xlsx"): continue
    if n.startswith("feature-rich") or n.endswith("-opaque-roundtrip.xlsx") or n.endswith("-new-workbook.xlsx"): sources.append(p)
reports=[]
for i,source in enumerate(sources):
    profile=(Path("/tmp")/f"tabelform-lo-profile-{os.getpid()}-{i}").as_uri()
    cmd=["soffice","--headless",f"-env:UserInstallation={profile}","--convert-to","xlsx","--outdir",str(out),str(source)]
    log=out/(source.name+".log")
    try:
        result=subprocess.run(cmd,text=True,capture_output=True,timeout=120)
        log.write_text(result.stdout+result.stderr,encoding="utf-8")
        reopened=out/source.name
        if result.returncode or not reopened.is_file() or not reopened.stat().st_size:
            reports.append({"source":source.name,"status":"reopen-failed","returncode":result.returncode,"log":log.name}); continue
        with zipfile.ZipFile(reopened) as z:
            bad=z.testzip()
        if bad: raise ValueError(f"ZIP CRC failure: {bad}")
        w=openpyxl.load_workbook(reopened,data_only=False,read_only=False)
        item={"source":source.name,"status":"opened","sheetNames":w.sheetnames,"zipCrcsValid":True}
        if "Data" in w.sheetnames:
            s=w["Data"]; item.update(editedCell=s["B2"].value,formula=s["C2"].value,
                tables=list(s.tables.keys()),veryHiddenStateAfterLibreOffice=w["VeryHidden"].sheet_state if "VeryHidden" in w.sheetnames else None)
            if source.name.endswith("-opaque-roundtrip.xlsx"):
                item.update(editedCellPresent=s["B2"].value=="TABELFORM_B66_EDITED_CELL_20261215",
                    formulaPreserved=s["C2"].value=="=SUM(B2:B3)",salesTablePreserved="SalesTable" in s.tables)
        reports.append(item)
    except Exception as e: reports.append({"source":source.name,"status":"reopen-failed","error":str(e)})
baseline_names={"feature-rich.xlsx","feature-rich-opaque.xlsx"}
baseline_failures=[x for x in reports if x["source"] in baseline_names and x["status"]!="opened"]
candidate_failures=[x for x in reports if x["source"] not in baseline_names and x["status"]!="opened"]
summary={"libreOfficeVersion":version,"tested":len(reports),
 "opened":sum(x["status"]=="opened" for x in reports),
 "baselineReopenFailures":baseline_failures,
 "candidateReopenFailures":candidate_failures,
 "reopenFailures":baseline_failures+candidate_failures,
 "semanticDegradations":[x for x in reports if x["status"]=="opened" and (
    x.get("editedCellPresent") is False or x.get("formulaPreserved") is False or
    x.get("salesTablePreserved") is False or x.get("veryHiddenStateAfterLibreOffice")=="hidden")],
 "reports":reports,
 "note":"Independent LibreOffice reopen/interoperability oracle, not an Excel fidelity oracle. Baseline fixture failures fail the stage; candidate failures are retained as candidate-specific incompatibility findings. LibreOffice normalizes veryHidden to hidden in this fixture."}
(out/"reopen-summary.json").write_text(json.dumps(summary,indent=2),encoding="utf-8")
print(json.dumps(summary,indent=2))
if baseline_failures: raise SystemExit("baseline feature-rich workbook failed LibreOffice reopen")
