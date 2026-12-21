//! Isolated B6.6 Tabelform-owned ZIP/OPC preservation writer.
//!
//! This crate is intentionally not imported by the production application. It implements
//! a narrow existing-workbook operation: replace one ordinary worksheet cell value while
//! preserving every untouched ZIP local record, independent local/central extra fields,
//! comments, ZIP64 structures and opaque OPC parts byte-for-byte, or refusing safely.

mod cancel;
mod crc32;
mod error;
mod limits;
mod opc;
mod package;
mod shared_strings;
mod worksheet;
mod xml;
mod zip;

pub use cancel::{AtomicCancellation, Cancellation, NeverCancelled};
pub use error::{ErrorCode, PreservationError, Result};
pub use limits::Limits;
pub use package::{
    BatchEditOutput, EditOutput, EditReport, EditRequest, SheetSummary, WorkbookSummary,
    edit_workbook_cell, edit_workbook_cell_file, edit_workbook_cells, inspect_workbook,
    inspect_workbook_file,
};
pub use worksheet::CellValue;

#[cfg(target_arch = "wasm32")]
mod wasm {
    use std::sync::atomic::{AtomicBool, Ordering};

    use wasm_bindgen::prelude::*;

    use crate::{
        CellValue, EditRequest, Limits, NeverCancelled, edit_workbook_cell, edit_workbook_cells,
        inspect_workbook,
    };

    static CANCEL_FLAG: AtomicBool = AtomicBool::new(false);

    fn js_error(error: crate::PreservationError) -> JsValue {
        JsValue::from_str(&error.to_string())
    }

    fn request(
        sheet: &str,
        cell: &str,
        value_type: &str,
        value: &str,
    ) -> Result<EditRequest, JsValue> {
        let parsed = CellValue::parse(value_type, value).map_err(js_error)?;
        Ok(EditRequest::new(sheet, cell, parsed))
    }

    #[wasm_bindgen(js_name = preserveEditCell)]
    pub fn preserve_edit_cell(
        bytes: &[u8],
        sheet: &str,
        cell: &str,
        value_type: &str,
        value: &str,
    ) -> Result<Vec<u8>, JsValue> {
        let request = request(sheet, cell, value_type, value)?;
        let cancel = || CANCEL_FLAG.load(Ordering::SeqCst);
        let output =
            edit_workbook_cell(bytes, &request, &Limits::default(), &cancel).map_err(js_error)?;
        Ok(output.bytes)
    }

    /// Applies a list of edits to a workbook and returns bytes only when all edits validate.
    /// The four arrays are positional and must have identical lengths.
    #[wasm_bindgen(js_name = preserveEditCells)]
    pub fn preserve_edit_cells(
        bytes: &[u8],
        sheets: Vec<String>,
        cells: Vec<String>,
        value_types: Vec<String>,
        values: Vec<String>,
    ) -> Result<Vec<u8>, JsValue> {
        let count = sheets.len();
        if cells.len() != count || value_types.len() != count || values.len() != count {
            return Err(JsValue::from_str(
                "batch edit arrays must have identical lengths",
            ));
        }
        let mut requests = Vec::with_capacity(count);
        for index in 0..count {
            let parsed = CellValue::parse(&value_types[index], &values[index]).map_err(js_error)?;
            requests.push(EditRequest::new(
                sheets[index].clone(),
                cells[index].clone(),
                parsed,
            ));
        }
        let cancel = || CANCEL_FLAG.load(Ordering::SeqCst);
        let output =
            edit_workbook_cells(bytes, &requests, &Limits::default(), &cancel).map_err(js_error)?;
        Ok(output.bytes)
    }

    #[wasm_bindgen(js_name = inspectWorkbook)]
    pub fn inspect_workbook_json(bytes: &[u8]) -> Result<String, JsValue> {
        let cancel = || CANCEL_FLAG.load(Ordering::SeqCst);
        let summary = inspect_workbook(bytes, &Limits::default(), &cancel).map_err(js_error)?;
        Ok(summary.to_json())
    }

    #[wasm_bindgen(js_name = validateWorkbook)]
    pub fn validate_workbook_json(bytes: &[u8]) -> Result<String, JsValue> {
        inspect_workbook_json(bytes)
    }

    #[wasm_bindgen(js_name = requestCancel)]
    pub fn request_cancel() {
        CANCEL_FLAG.store(true, Ordering::SeqCst);
    }

    #[wasm_bindgen(js_name = clearCancel)]
    pub fn clear_cancel() {
        CANCEL_FLAG.store(false, Ordering::SeqCst);
    }

    #[allow(dead_code)]
    fn _keep_never_cancelled_type_checked() {
        let _ = NeverCancelled;
    }
}
