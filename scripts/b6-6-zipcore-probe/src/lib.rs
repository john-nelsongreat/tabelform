use std::collections::HashSet;
use std::io::{self, Cursor, Read};
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::wasm_bindgen;
use zipcore::{Archive, ZipWriter};

const MAX_ENTRIES: usize = 5_000;
const MAX_PART_BYTES: u64 = 128 * 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 512 * 1024 * 1024;

/// Validate a package, verify every member's CRC/size, and rebuild it by copying
/// compressed payloads without inflating or recompressing untouched parts.
/// This is a research-only browser/WASM probe, not a production writer.
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen]
pub fn zipcore_copy_xlsx(bytes: &[u8]) -> Result<Vec<u8>, wasm_bindgen::JsValue> {
    copy_xlsx(bytes).map_err(|error| wasm_bindgen::JsValue::from_str(&error))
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
        {
            let mut member = reopened.by_index(index).map_err(|error| error.to_string())?;
            io::copy(&mut member, &mut io::sink()).map_err(|error| error.to_string())?;
        }
        let expected_compressed_size = reopened.entries()[index].compressed_size();
        let mut raw = reopened.raw_reader(index).map_err(|error| error.to_string())?;
        let mut compressed = Vec::new();
        raw.read_to_end(&mut compressed).map_err(|error| error.to_string())?;
        if compressed.len() as u64 != expected_compressed_size {
            return Err("compressed payload length changed after copy".into());
        }
    }
    Ok(output)
}

/// Validate and raw-copy an XLSX with the mature zip crate. This remains a
/// research-only browser probe; the Tabelform preflight runs before ZipArchive.
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen]
pub fn zip_crate_copy_xlsx(bytes: &[u8]) -> Result<Vec<u8>, wasm_bindgen::JsValue> {
    copy_with_zip_crate(bytes).map_err(|error| wasm_bindgen::JsValue::from_str(&error))
}

fn copy_with_zip_crate(bytes: &[u8]) -> Result<Vec<u8>, String> {
    use std::collections::HashSet;
    use zip::{ZipArchive as MatureArchive, ZipWriter as MatureWriter};

    tabelform_opc_preflight::validate(bytes)?;
    let mut source = MatureArchive::new(Cursor::new(bytes))
        .map_err(|error| error.to_string())?;
    if source.len() > MAX_ENTRIES {
        return Err(format!("entry count exceeds {MAX_ENTRIES}"));
    }
    if source.has_duplicate_names() {
        return Err("duplicate ZIP member names".into());
    }
    if source.has_overlapping_entries().map_err(|error| error.to_string())? {
        return Err("overlapping ZIP records".into());
    }
    source.validate_header_consistency().map_err(|error| error.to_string())?;

    let mut names = HashSet::with_capacity(source.len());
    let mut total = 0_u64;
    for index in 0..source.len() {
        let mut file = source.by_index(index).map_err(|error| error.to_string())?;
        let name = file.name().map_err(|error| error.to_string())?.into_owned();
        if file.enclosed_name().is_none() {
            return Err(format!("unsafe ZIP member path: {name}"));
        }
        let normalized = name.replace('\\', "/").to_ascii_lowercase();
        if normalized.split('/').any(|part| part == ".." || part == ".") {
            return Err(format!("non-canonical ZIP member path: {name}"));
        }
        if !names.insert(normalized.clone()) {
            return Err(format!("duplicate normalized ZIP path: {normalized}"));
        }
        if file.size() > MAX_PART_BYTES {
            return Err(format!("part {name} exceeds {MAX_PART_BYTES} bytes"));
        }
        total = total.checked_add(file.size()).ok_or("expanded size overflow")?;
        if total > MAX_TOTAL_BYTES {
            return Err(format!("archive expands beyond {MAX_TOTAL_BYTES} bytes"));
        }
        io::copy(&mut file, &mut io::sink()).map_err(|error| error.to_string())?;
    }

    let archive_comment = source.comment().to_vec();
    let zip64_sector = source.raw_zip64_extensible_data_sector().map(|data| data.to_vec());
    let entry_count = source.len();
    let mut writer = MatureWriter::new(Cursor::new(Vec::new()));
    writer.set_raw_comment(archive_comment.clone().into_boxed_slice())
        .map_err(|error| error.to_string())?;
    if let Some(data) = zip64_sector.clone() {
        writer.set_raw_zip64_extensible_data_sector(data.into_boxed_slice());
    }
    for index in 0..entry_count {
        let file = source.by_index(index).map_err(|error| error.to_string())?;
        writer.raw_copy_file(file).map_err(|error| error.to_string())?;
    }
    let output = writer.finish().map_err(|error| error.to_string())?.into_inner();

    let mut reopened = MatureArchive::new(Cursor::new(output.clone()))
        .map_err(|error| error.to_string())?;
    if reopened.len() != entry_count
        || reopened.has_duplicate_names()
        || reopened.has_overlapping_entries().map_err(|error| error.to_string())?
    {
        return Err("output ZIP structure changed or is ambiguous".into());
    }
    reopened.validate_header_consistency().map_err(|error| error.to_string())?;
    if reopened.comment() != archive_comment.as_slice()
        || reopened.raw_zip64_extensible_data_sector().map(|data| data.to_vec()) != zip64_sector
    {
        return Err("archive-level metadata changed".into());
    }
    for index in 0..entry_count {
        let mut file = reopened.by_index(index).map_err(|error| error.to_string())?;
        io::copy(&mut file, &mut io::sink()).map_err(|error| error.to_string())?;
    }
    Ok(output)
}
