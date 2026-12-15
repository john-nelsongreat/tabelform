mod zip_directory;

use ooxml_opc::{MAX_TOTAL_UNCOMPRESSED_BYTES, PackageBytes, RetainedPackage};

#[derive(Debug)]
pub struct ValidationReport {
    pub entries: usize,
    pub expanded_bytes: u64,
    pub zip64: bool,
}

/// Validate the complete ZIP container before a writer sees untrusted XLSX bytes.
/// A raw central-directory pass catches duplicate names that a ZIP name map can
/// collapse. BetterOffice's retained package then checks path safety, expansion
/// budgets and per-part CRC/declared-size integrity one part at a time.
pub fn validate(bytes: &[u8]) -> Result<ValidationReport, String> {
    let directory = zip_directory::validate_central_directory(bytes)?;
    let package = RetainedPackage::from_bytes(PackageBytes::from(bytes))?;
    let sizes: Vec<u64> = package.parts().map(|(_, size)| size).collect();
    let total = sizes.iter().try_fold(0_u64, |sum, size| {
        sum.checked_add(*size).ok_or_else(|| "expanded byte count overflow".to_owned())
    })?;
    if total > MAX_TOTAL_UNCOMPRESSED_BYTES {
        return Err(format!(
            "package expands to {total} bytes; limit is {MAX_TOTAL_UNCOMPRESSED_BYTES}"
        ));
    }
    for index in 0..sizes.len() {
        let part = package.read(index)?;
        drop(part);
    }
    Ok(ValidationReport {
        entries: directory.entries as usize,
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
