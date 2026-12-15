//! Isolated, non-production XLSX patch prototype.
//!
//! This first slice accepts an existing ZIP32 XLSX and applies exactly one
//! text-cell edit through the pinned SheetPatch 1.2.0 engine. The input byte
//! array is borrowed and copied into the engine; callers retain their source.
//! Unsupported structures are errors, never a signal to rebuild or downgrade.

use sheetpatch::Workbook;
use wasm_bindgen::prelude::*;

/// Patch one existing worksheet cell with a literal text value.
///
/// The value is always text, including strings beginning with '='. This
/// prototype deliberately exposes no formula evaluation, number coercion,
/// workbook creation, or fallback writer. SheetPatch refusals are surfaced
/// as errors and no output bytes are returned.
///
/// The caller must already have passed Tabelform's full XLSX preflight. This
/// wrapper is not itself a ZIP security boundary.
fn patch_text_cell_impl(
    source: &[u8],
    worksheet_name: &str,
    cell_address: &str,
    text_value: &str,
) -> Result<Vec<u8>, String> {
    if source.is_empty() {
        return Err("The source workbook is empty.".into());
    }
    let mut workbook = Workbook::from_bytes(source.to_vec())
        .map_err(|error| format!("Workbook refused: {error}"))?;
    workbook
        .set_cell(worksheet_name, cell_address, text_value)
        .map_err(|error| format!("Cell edit refused: {error}"))?;
    workbook
        .to_bytes()
        .map_err(|error| format!("Workbook serialization refused: {error}"))
}

#[wasm_bindgen]
pub fn patch_text_cell(
    source: &[u8],
    worksheet_name: &str,
    cell_address: &str,
    text_value: &str,
) -> Result<Vec<u8>, JsValue> {
    patch_text_cell_impl(source, worksheet_name, cell_address, text_value)
        .map_err(|message| JsValue::from_str(&message))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Cursor, Read, Write};
    use zip::write::SimpleFileOptions;
    use zip::{CompressionMethod, ZipArchive, ZipWriter};

    const CONTENT_TYPES: &str = r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="bin" ContentType="application/octet-stream"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>"#;
    const ROOT_RELS: &str = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#;
    const WORKBOOK: &str = r#"<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>"#;
    const WORKBOOK_RELS: &str = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>"#;
    const WORKSHEET: &str = r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>original</t></is></c></row></sheetData></worksheet>"#;
    const OPAQUE_PART: &[u8] = b"opaque-tabelform-sentinel\0\x01\xff";

    fn fixture() -> Vec<u8> {
        fixture_with_worksheet(WORKSHEET)
    }

    fn fixture_with_worksheet(worksheet: &str) -> Vec<u8> {
        let cursor = Cursor::new(Vec::new());
        let mut zip = ZipWriter::new(cursor);
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        for (name, bytes) in [
            ("[Content_Types].xml", CONTENT_TYPES.as_bytes()),
            ("_rels/.rels", ROOT_RELS.as_bytes()),
            ("xl/workbook.xml", WORKBOOK.as_bytes()),
            ("xl/_rels/workbook.xml.rels", WORKBOOK_RELS.as_bytes()),
            ("xl/worksheets/sheet1.xml", worksheet.as_bytes()),
            ("customXml/tabelform-sentinel.bin", OPAQUE_PART),
        ] {
            zip.start_file(name, options).expect("start fixture member");
            zip.write_all(bytes).expect("write fixture member");
        }
        zip.finish().expect("finish fixture archive").into_inner()
    }

    fn read_part(bytes: &[u8], name: &str) -> Vec<u8> {
        let mut archive = ZipArchive::new(Cursor::new(bytes)).expect("valid ZIP");
        let mut file = archive.by_name(name).expect("fixture part exists");
        let mut output = Vec::new();
        file.read_to_end(&mut output).expect("read fixture part");
        output
    }

    #[test]
    fn one_text_cell_patch_reopens_and_keeps_opaque_part_content() {
        let source = fixture();
        let source_copy = source.clone();
        let opaque_before = read_part(&source, "customXml/tabelform-sentinel.bin");

        let output = patch_text_cell_impl(&source, "Data", "A1", "prototype & verified")
            .expect("supported text edit succeeds");

        assert_eq!(
            source, source_copy,
            "the caller's original bytes stay immutable"
        );
        assert_eq!(opaque_before, OPAQUE_PART);
        assert_eq!(
            read_part(&output, "customXml/tabelform-sentinel.bin"),
            opaque_before,
            "untouched opaque package content remains unchanged"
        );

        let reopened = Workbook::from_bytes(output).expect("patched workbook reopens");
        let value = reopened.get_cell("Data", "A1").expect("patched cell reads");
        assert_eq!(value.value.to_string(), "prototype & verified");
    }

    #[test]
    fn no_op_serialization_is_byte_identical() {
        let source = fixture();
        let workbook = Workbook::from_bytes(source.clone()).expect("fixture opens");
        assert_eq!(workbook.to_bytes().expect("no-op save"), source);
    }

    #[test]
    fn unsupported_markup_is_refused_without_changing_the_source() {
        let unsupported_sheet = WORKSHEET.replace(
            "<sheetData>",
            r#"<sheetData><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:x="urn:tabelform:test"><mc:Choice Requires="x"><row r="2"><c r="A2" t="inlineStr"><is><t>branch</t></is></c></row></mc:Choice></mc:AlternateContent>"#,
        );
        let source = fixture_with_worksheet(&unsupported_sheet);
        let result = patch_text_cell_impl(&source, "Data", "A1", "must not write");
        assert!(
            result.is_err(),
            "unsupported worksheet markup must fail closed"
        );
        assert_eq!(
            read_part(&source, "xl/worksheets/sheet1.xml"),
            unsupported_sheet.as_bytes(),
            "the source worksheet remains untouched after refusal"
        );
    }
}
