use std::collections::HashSet;
use std::io::{self, Cursor, Read};
use wasm_bindgen::prelude::*;
use zipcore::{Archive, ZipWriter};

const MAX_ENTRIES: usize = 5_000;
const MAX_PART_BYTES: u64 = 128 * 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 512 * 1024 * 1024;

/// Validate a package, verify every member's CRC/size, and rebuild it by copying
/// compressed payloads without inflating or recompressing untouched parts.
/// This is a research-only browser/WASM probe, not a production writer.
#[wasm_bindgen]
pub fn zipcore_copy_xlsx(bytes: &[u8]) -> Result<Vec<u8>, JsValue> {
    copy_xlsx(bytes).map_err(|error| JsValue::from_str(&error))
}

fn copy_xlsx(bytes: &[u8]) -> Result<Vec<u8>, String> {
    tabelform_opc_preflight::validate(bytes)?;
    let mut source = Archive::new(Cursor::new(bytes))
        .map_err(|error| error.to_string())?;
    if source.len() > MAX_ENTRIES {
        return Err(format!("entry count exceeds {MAX_ENTRIES}"));
    }

    let mut names = HashSet::with_capacity(source.len());
    let mut total = 0_u64;
    for index in 0..source.len() {
        let entry = &source.entries()[index];
        entry.safe_path().map_err(|error| error.to_string())?;
        let normalized = entry.name().replace('\\', "/").to_ascii_lowercase();
        if !names.insert(normalized.clone()) {
            return Err(format!("duplicate normalized ZIP path: {normalized}"));
        }
        let size = entry.uncompressed_size();
        if size > MAX_PART_BYTES {
            return Err(format!("part {} exceeds {MAX_PART_BYTES} bytes", entry.name()));
        }
        total = total.checked_add(size).ok_or("expanded size overflow")?;
        if total > MAX_TOTAL_BYTES {
            return Err(format!("archive expands beyond {MAX_TOTAL_BYTES} bytes"));
        }
        let mut member = source.by_index(index).map_err(|error| error.to_string())?;
        io::copy(&mut member, &mut io::sink()).map_err(|error| error.to_string())?;
    }

    let entry_count = source.len();
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()))
        .map_err(|error| error.to_string())?;
    for index in 0..entry_count {
        let entry = source.entries()[index].clone();
        let mut raw = source.raw_reader(index).map_err(|error| error.to_string())?;
        writer.add_preserved(&entry, &mut raw).map_err(|error| error.to_string())?;
    }
    let output = writer.finish().map_err(|error| error.to_string())?.into_inner();

    let mut reopened = Archive::new(Cursor::new(output.clone()))
        .map_err(|error| error.to_string())?;
    if reopened.len() != entry_count {
        return Err("entry count changed after raw copy".into());
    }
    for index in 0..entry_count {
        let mut member = reopened.by_index(index).map_err(|error| error.to_string())?;
        io::copy(&mut member, &mut io::sink()).map_err(|error| error.to_string())?;
        let mut raw = reopened.raw_reader(index).map_err(|error| error.to_string())?;
        let mut compressed = Vec::new();
        raw.read_to_end(&mut compressed).map_err(|error| error.to_string())?;
        if compressed.len() as u64 != reopened.entries()[index].compressed_size() {
            return Err("compressed payload length changed after copy".into());
        }
    }
    Ok(output)
}
