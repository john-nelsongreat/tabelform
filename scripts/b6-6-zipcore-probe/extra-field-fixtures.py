#!/usr/bin/env python3
"""Create and inspect deliberately different local/central ZIP extra fields."""
import json, struct, sys, zipfile
from pathlib import Path
TARGET = "customXml/tabelform-writer-research.xml"
PAYLOAD = b"TABELFORM"
CENTRAL_ID, LOCAL_ID = 0xFECA, 0xBEEF

def local_extra(data, info):
    off = info.header_offset
    if data[off:off+4] != b"PK\\x03\\x04": raise ValueError("invalid local header")
    name_len, extra_len = struct.unpack_from("<HH", data, off+26)
    start = off+30+name_len
    return data[start:start+extra_len]

def inspect(path):
    data = Path(path).read_bytes()
    with zipfile.ZipFile(path) as z:
        info = z.getinfo(TARGET)
        local, central = local_extra(data, info), info.extra
    return {"file":Path(path).name,"localExtraHex":local.hex(),"centralExtraHex":central.hex(),
            "localId":struct.unpack_from("<H",local)[0] if len(local)>=4 else None,
            "centralId":struct.unpack_from("<H",central)[0] if len(central)>=4 else None,
            "localCentralDistinct":local != central}

def create(source,target):
    marker=struct.pack("<HH",CENTRAL_ID,len(PAYLOAD))+PAYLOAD
    with zipfile.ZipFile(source) as zin, zipfile.ZipFile(target,"w",zipfile.ZIP_DEFLATED) as zout:
        for old in zin.infolist():
            info=zipfile.ZipInfo(old.filename,old.date_time)
            info.compress_type=old.compress_type; info.external_attr=old.external_attr
            info.create_system=old.create_system; info.flag_bits=old.flag_bits
            info.extra=(old.extra or b"")+(marker if old.filename==TARGET else b"")
            zout.writestr(info,zin.read(old.filename))
    data=bytearray(Path(target).read_bytes())
    with zipfile.ZipFile(target) as z:
        info=z.getinfo(TARGET); off=info.header_offset
        name_len,extra_len=struct.unpack_from("<HH",data,off+26)
        if extra_len<4: raise ValueError("local extra field missing")
        struct.pack_into("<H",data,off+30+name_len,LOCAL_ID)
    Path(target).write_bytes(data)
    report=inspect(target)
    if report["localId"]!=LOCAL_ID or report["centralId"]!=CENTRAL_ID: raise AssertionError(report)
    print(json.dumps({"status":"created",**report},indent=2))

def verify(source,outputs):
    before=inspect(source); results=[]
    for output in outputs:
        after=inspect(output)
        local=after["localExtraHex"]==before["localExtraHex"]
        central=after["centralExtraHex"]==before["centralExtraHex"]
        results.append({**after,"localExtraPreserved":local,"centralExtraPreserved":central,
                        "bothPreserved":local and central})
    print(json.dumps({"source":before,"outputs":results,
      "note":"Reports local and central extra fields independently; normalization is not lossless preservation."},indent=2))

if __name__=="__main__":
    mode,*args=sys.argv[1:]
    if mode=="create" and len(args)==2: create(*args)
    elif mode=="verify" and len(args)>=2: verify(args[0],args[1:])
    else: raise SystemExit("usage: extra-field-fixtures.py create SOURCE TARGET | verify SOURCE OUTPUT...")
