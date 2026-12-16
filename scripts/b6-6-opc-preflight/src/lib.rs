mod zip_directory;

use std::io::{self, Cursor, Read};
use zip::{CompressionMethod, ZipArchive};

const MAX_PART_BYTES: u64 = 128 * 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 512 * 1024 * 1024;

#[derive(Debug)]
pub struct ValidationReport {
    pub entries: usize,
    pub expanded_bytes: u64,
    pub zip64: bool,
}

/// Validate raw ZIP structure before invoking the general ZIP parser. Then use
/// the pinned ZIP parser for local/central consistency, overlap and CRC checks.
pub fn validate(bytes: &[u8]) -> Result<ValidationReport, String> {
    let directory = zip_directory::validate_central_directory(bytes)?;
    let mut archive = ZipArchive::new(Cursor::new(bytes))
        .map_err(|error| format!("ZIP parser rejected archive: {error}"))?;

    if archive.len() != directory.entries as usize {
        return Err("raw central-directory count differs from ZIP parser count".into());
    }
    if archive.has_duplicate_names() {
        return Err("ZIP parser reports duplicate member names".into());
    }
    if archive.has_overlapping_entries()
        .map_err(|error| format!("cannot validate ZIP record overlaps: {error}"))?
    {
        return Err("ZIP contains overlapping local records or compressed data".into());
    }
    archive.validate_header_consistency()
        .map_err(|error| format!("local/central header mismatch: {error}"))?;

    let mut total = 0_u64;
    for index in 0..archive.len() {
        let mut file = archive.by_index(index)
            .map_err(|error| format!("cannot read ZIP entry {index}: {error}"))?;
        let raw_name = std::str::from_utf8(file.name_raw())
            .map_err(|_| "ZIP entry name is not UTF-8")?
            .to_owned();
        let name = file.name()
            .map_err(|error| format!("invalid ZIP entry name: {error}"))?
            .into_owned();
        if name.as_bytes() != raw_name.as_bytes() {
            return Err(format!("Unicode Path extra field changes the package part name: {raw_name}"));
        }
        if file.enclosed_name().is_none() {
            return Err(format!("unsafe ZIP member path: {name}"));
        }
        if file.encrypted() {
            return Err(format!("encrypted ZIP member is not supported: {name}"));
        }
        if !matches!(file.compression(), CompressionMethod::Stored | CompressionMethod::Deflated) {
            return Err(format!("unsupported ZIP compression method for package part: {name}"));
        }
        if file.unix_mode().is_some_and(|mode| mode & 0o170000 == 0o120000) {
            return Err(format!("symbolic-link ZIP member is not valid in an XLSX package: {name}"));
        }

        let size = file.size();
        if size > MAX_PART_BYTES {
            return Err(format!("package part {name} expands beyond {MAX_PART_BYTES} bytes"));
        }
        total = total.checked_add(size)
            .ok_or_else(|| "expanded byte count overflow".to_owned())?;
        if total > MAX_TOTAL_BYTES {
            return Err(format!(
                "package expands to {total} bytes; limit is {MAX_TOTAL_BYTES}"
            ));
        }

        // Do not rely solely on the ZIP crate's optional CRC behavior. Compute
        // CRC-32 over the actual expanded bytes and compare it with the central
        // directory value, including for Stored entries and data-descriptor files.
        let expected_crc = file.crc32();
        let mut crc = crc32fast::Hasher::new();
        let mut expanded = 0_u64;
        let mut buffer = [0_u8; 64 * 1024];
        loop {
            let count = file.read(&mut buffer)
                .map_err(|error| format!("ZIP entry integrity check failed for {name}: {error}"))?;
            if count == 0 {
                break;
            }
            expanded = expanded.checked_add(count as u64)
                .ok_or_else(|| format!("expanded byte count overflow for {name}"))?;
            if expanded > size {
                return Err(format!("ZIP entry {name} expands beyond its declared size"));
            }
            crc.update(&buffer[..count]);
        }
        if expanded != size {
            return Err(format!("ZIP entry {name} expanded to {expanded} bytes; expected {size}"));
        }
        let actual_crc = crc.finalize();
        if actual_crc != expected_crc {
            return Err(format!(
                "ZIP CRC-32 mismatch for {name}: central directory {expected_crc:08x}, actual {actual_crc:08x}"
            ));
        }
    }

    Ok(ValidationReport {
        entries: archive.len(),
        expanded_bytes: total,
        zip64: directory.zip64,
    })
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn preflight_xlsx(bytes: &[u8]) -> Result<String, wasm_bindgen::JsValue> {
    validate(bytes)
        .map(|report| format!(
            "{{\"valid\":true,\"parts\":{},\"expandedBytes\":{},\"zip64\":{}}}",
            report.entries, report.expanded_bytes, report.zip64
        ))
        .map_err(|error| wasm_bindgen::JsValue::from_str(&error))
}
