#[cfg(feature = "rxls")]
use rxls::{Cell, EditCapability, Spreadsheet};
#[cfg(feature = "sheetpatch")]
use sheetpatch::Workbook as SheetPatchWorkbook;
use wasm_bindgen::prelude::*;

fn js_error(error: impl std::fmt::Display) -> JsValue {
    JsValue::from_str(&error.to_string())
}

/// Surgical ZIP32 cell edit through sheetpatch.
#[cfg(feature = "sheetpatch")]
#[wasm_bindgen]
pub fn sheetpatch_set_text(bytes: &[u8], sheet: &str, cell: &str, value: &str) -> Result<Vec<u8>, JsValue> {
    let mut workbook = SheetPatchWorkbook::from_bytes(bytes.to_vec()).map_err(js_error)?;
    workbook.set_cell(sheet, cell, value).map_err(js_error)?;
    workbook.to_bytes().map_err(js_error)
}

/// Preservation-aware XLSX/XLSM cell edit through rxls.
#[cfg(feature = "rxls")]
#[wasm_bindgen]
pub fn rxls_set_text(bytes: &[u8], sheet: &str, row: u32, col: u16, value: &str) -> Result<Vec<u8>, JsValue> {
    let mut spreadsheet = Spreadsheet::open(bytes).map_err(js_error)?;
    if spreadsheet.edit_capability() != &EditCapability::ReadWrite {
        return Err(JsValue::from_str("rxls package is read-only for preservation edits"));
    }
    spreadsheet.set_cell_value(sheet, row, col, Cell::Text(value.to_owned())).map_err(js_error)?;
    spreadsheet.save().map_err(js_error)
}
