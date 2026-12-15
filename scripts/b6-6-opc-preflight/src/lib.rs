use betteroffice_opc::{MAX_TOTAL_UNCOMPRESSED_BYTES, PackageBytes, RetainedPackage};

/// Validate the complete ZIP container before a writer sees untrusted XLSX bytes.
/// Checks every entry name and normalized duplicate, enforces an aggregate
/// expansion budget, then inflates each part one at a time so CRC and declared
/// size mismatches are detected without retaining the whole expanded package.
pub fn validate(bytes: &[u8]) -> Result<(usize, u64), String> {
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
    Ok((sizes.len(), total))
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn preflight_xlsx(bytes: &[u8]) -> Result<String, wasm_bindgen::JsValue> {
    validate(bytes)
        .map(|(parts, expanded)| format!(
            "{{\"valid\":true,\"parts\":{parts},\"expandedBytes\":{expanded}}}"
        ))
        .map_err(|error| wasm_bindgen::JsValue::from_str(&error))
}
