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
    fn raw_member_records(bytes: &[u8], wanted: &str) -> (Vec<u8>, Vec<u8>) {
        let eocd = bytes
            .windows(4)
            .rposition(|window| window == b"PK\x05\x06")
            .expect("ZIP end record");
        let entry_count = u16::from_le_bytes([bytes[eocd + 10], bytes[eocd + 11]]);
        let directory_offset = u32::from_le_bytes([
            bytes[eocd + 16],
            bytes[eocd + 17],
            bytes[eocd + 18],
            bytes[eocd + 19],
        ]) as usize;
        let mut cursor = directory_offset;
        for _ in 0..entry_count {
            assert_eq!(&bytes[cursor..cursor + 4], b"PK\x01\x02");
            let name_len = u16::from_le_bytes([bytes[cursor + 28], bytes[cursor + 29]]) as usize;
            let extra_len = u16::from_le_bytes([bytes[cursor + 30], bytes[cursor + 31]]) as usize;
            let comment_len = u16::from_le_bytes([bytes[cursor + 32], bytes[cursor + 33]]) as usize;
            let entry_end = cursor + 46 + name_len + extra_len + comment_len;
            let name = std::str::from_utf8(&bytes[cursor + 46..cursor + 46 + name_len])
                .expect("UTF-8 fixture member name");
            if name == wanted {
                let local_offset = u32::from_le_bytes([
                    bytes[cursor + 42],
                    bytes[cursor + 43],
                    bytes[cursor + 44],
                    bytes[cursor + 45],
                ]) as usize;
                assert_eq!(&bytes[local_offset..local_offset + 4], b"PK\x03\x04");
                let local_name_len =
                    u16::from_le_bytes([bytes[local_offset + 26], bytes[local_offset + 27]])
                        as usize;
                let local_extra_len =
                    u16::from_le_bytes([bytes[local_offset + 28], bytes[local_offset + 29]])
                        as usize;
                let compressed_size = u32::from_le_bytes([
                    bytes[cursor + 20],
                    bytes[cursor + 21],
                    bytes[cursor + 22],
                    bytes[cursor + 23],
                ]) as usize;
                let data_end =
                    local_offset + 30 + local_name_len + local_extra_len + compressed_size;
                let flags = u16::from_le_bytes([bytes[cursor + 8], bytes[cursor + 9]]);
                let descriptor_len = if flags & 0x0008 == 0 {
                    0
                } else if bytes.get(data_end..data_end + 4) == Some(b"PK\x07\x08") {
                    16
                } else {
                    12
                };
                let local_record = bytes[local_offset..data_end + descriptor_len].to_vec();
                let mut central_record = bytes[cursor..entry_end].to_vec();
                // The local-record offset is expected to move when an earlier
                // worksheet record grows; every other central-directory byte
                // for this untouched member must remain identical.
                central_record[42..46].fill(0);
                return (local_record, central_record);
            }
            cursor = entry_end;
        }
        panic!("ZIP member not found: {wanted}");
    }

    fn feature_rich_fixture() -> Vec<u8> {
        let content_types = CONTENT_TYPES.replace(
            "</Types>",
            r#"<Override PartName="/customXml/tabelform-research.xml" ContentType="application/vnd.tabelform.research+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>"#,
        );
        let workbook = WORKBOOK.replace(
            "</workbook>",
            r#"<extLst><ext uri="{01234567-89AB-CDEF-0123-456789ABCDEF}"><tf:opaqueWorkbook xmlns:tf="urn:tabelform:research" marker="KEEP_WORKBOOK_EXTENSION"/></ext></extLst></workbook>"#,
        );
        let workbook_rels = WORKBOOK_RELS.replace(
            "</Relationships>",
            r#"<Relationship Id="rId98765" Type="urn:tabelform:research:opaque-part" Target="../customXml/tabelform-research.xml"/><Relationship Id="rId98764" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>"#,
        );
        let worksheet = r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>original</t></is></c><c r="B1" t="s"><v>0</v></c><c r="C1"><f>1+1</f><v>2</v></c></row></sheetData><extLst><ext uri="{FEDCBA98-7654-3210-FEDC-BA9876543210}"><tf:opaqueWorksheet xmlns:tf="urn:tabelform:research" marker="KEEP_WORKSHEET_EXTENSION"/></ext></extLst></worksheet>"#;
        let shared_strings = r#"<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="1" uniqueCount="1"><si><t>WRAPPED_ONLY_SHARED_STRING</t></si></sst>"#;
        let opaque_part = b"<tf:opaquePackage xmlns:tf=\"urn:tabelform:research\">KEEP_OPAQUE_PART_EXACT</tf:opaquePackage>";
        let cursor = Cursor::new(Vec::new());
        let mut zip = ZipWriter::new(cursor);
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        for (name, bytes) in [
            ("[Content_Types].xml", content_types.as_bytes()),
            ("_rels/.rels", ROOT_RELS.as_bytes()),
            ("xl/workbook.xml", workbook.as_bytes()),
            ("xl/_rels/workbook.xml.rels", workbook_rels.as_bytes()),
            ("xl/worksheets/sheet1.xml", worksheet.as_bytes()),
            ("xl/sharedStrings.xml", shared_strings.as_bytes()),
            ("customXml/tabelform-research.xml", opaque_part.as_slice()),
        ] {
            zip.start_file(name, options).expect("start feature-rich fixture member");
            zip.write_all(bytes).expect("write feature-rich fixture member");
        }
        zip.finish().expect("finish feature-rich fixture archive").into_inner()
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
        let records_before = raw_member_records(&source, "customXml/tabelform-sentinel.bin");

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
        assert_eq!(
            raw_member_records(&output, "customXml/tabelform-sentinel.bin"),
            records_before,
            "untouched local record and central-directory metadata remain byte-identical"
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
    fn formula_cells_are_refused_without_changing_the_source() {
        let formula_sheet = WORKSHEET.replace(
            r#"<c r="A1" t="inlineStr"><is><t>original</t></is></c>"#,
            r#"<c r="A1"><f>1+1</f><v>2</v></c>"#,
        );
        let source = fixture_with_worksheet(&formula_sheet);
        let result = patch_text_cell_impl(&source, "Data", "A1", "must not overwrite formula");
        assert!(result.is_err(), "formula cells must be protected");
        assert_eq!(
            read_part(&source, "xl/worksheets/sheet1.xml"),
            formula_sheet.as_bytes(),
            "the original formula XML remains unchanged after refusal"
        );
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

    fn read_u16(bytes: &[u8], at: usize) -> usize {
        u16::from_le_bytes([bytes[at], bytes[at + 1]]) as usize
    }

    fn read_u32(bytes: &[u8], at: usize) -> usize {
        u32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]) as usize
    }

    fn write_u16(bytes: &mut [u8], at: usize, value: usize) {
        bytes[at..at + 2].copy_from_slice(&(value as u16).to_le_bytes());
    }

    fn write_u32(bytes: &mut [u8], at: usize, value: usize) {
        bytes[at..at + 4].copy_from_slice(&(value as u32).to_le_bytes());
    }

    // Add deliberately different valid extra fields to one member's local
    // header and central-directory record. ZIP permits these to differ.
    fn fixture_with_distinct_extra_fields() -> Vec<u8> {
        let mut bytes = fixture();
        let eocd = bytes.windows(4).rposition(|w| w == b"PK\x05\x06").unwrap();
        let count = read_u16(&bytes, eocd + 10);
        let mut central = read_u32(&bytes, eocd + 16);
        let wanted = "customXml/tabelform-sentinel.bin";
        let mut target = None;
        for _ in 0..count {
            assert_eq!(&bytes[central..central + 4], b"PK\x01\x02");
            let name_len = read_u16(&bytes, central + 28);
            let extra_len = read_u16(&bytes, central + 30);
            let comment_len = read_u16(&bytes, central + 32);
            let name = std::str::from_utf8(&bytes[central + 46..central + 46 + name_len])
                .unwrap();
            if name == wanted {
                target = Some((central, read_u32(&bytes, central + 42)));
                break;
            }
            central += 46 + name_len + extra_len + comment_len;
        }
        let (central_at, local_at) = target.expect("sentinel central entry");
        let local_name_len = read_u16(&bytes, local_at + 26);
        let local_extra_len = read_u16(&bytes, local_at + 28);
        assert_eq!(local_extra_len, 0);
        let local_insert_at = local_at + 30 + local_name_len;
        let local_extra = [0xef, 0xbe, 4, 0, 0x11, 0x22, 0x33, 0x44];
        bytes.splice(local_insert_at..local_insert_at, local_extra);
        write_u16(&mut bytes, local_at + 28, local_extra.len());
        let shifted_eocd = eocd + local_extra.len();
        let old_directory_offset = read_u32(&bytes, shifted_eocd + 16);
        write_u32(&mut bytes, shifted_eocd + 16, old_directory_offset + local_extra.len());

        let central_at = central_at + local_extra.len();
        let central_name_len = read_u16(&bytes, central_at + 28);
        let central_extra_len = read_u16(&bytes, central_at + 30);
        assert_eq!(central_extra_len, 0);
        let central_insert_at = central_at + 46 + central_name_len;
        let central_extra = [0xef, 0xbe, 4, 0, 0x55, 0x66, 0x77, 0x88];
        bytes.splice(central_insert_at..central_insert_at, central_extra);
        write_u16(&mut bytes, central_at + 30, central_extra.len());
        let final_eocd = shifted_eocd + central_extra.len();
        let old_directory_size = read_u32(&bytes, final_eocd + 12);
        write_u32(&mut bytes, final_eocd + 12, old_directory_size + central_extra.len());
        bytes
    }

    #[test]
    fn local_and_central_extra_fields_are_preserved_independently() {
        let source = fixture_with_distinct_extra_fields();
        let before = raw_member_records(&source, "customXml/tabelform-sentinel.bin");
        assert!(
            before.0
                .windows(8)
                .any(|w| w == [0xef, 0xbe, 4, 0, 0x11, 0x22, 0x33, 0x44])
        );
        assert!(
            before.1
                .windows(8)
                .any(|w| w == [0xef, 0xbe, 4, 0, 0x55, 0x66, 0x77, 0x88])
        );

        let output = patch_text_cell_impl(&source, "Data", "A1", "ZIP metadata probe")
            .expect("supported edit should succeed");
        let after = raw_member_records(&output, "customXml/tabelform-sentinel.bin");
        assert_eq!(
            after.0, before.0,
            "local header and local extra field must be byte-identical"
        );
        assert_eq!(
            after.1, before.1,
            "central entry and central extra field must be byte-identical"
        );
        assert_eq!(read_part(&source, "customXml/tabelform-sentinel.bin"), OPAQUE_PART);
        assert_eq!(read_part(&output, "customXml/tabelform-sentinel.bin"), OPAQUE_PART);
    }


    #[test]
    fn every_untouched_ooxml_package_member_keeps_its_raw_zip_records() {
        let source = fixture();
        let untouched = [
            "[Content_Types].xml",
            "_rels/.rels",
            "xl/workbook.xml",
            "xl/_rels/workbook.xml.rels",
            "customXml/tabelform-sentinel.bin",
        ];
        let before: Vec<_> = untouched
            .iter()
            .map(|name| (*name, raw_member_records(&source, name)))
            .collect();

        let output = patch_text_cell_impl(&source, "Data", "A1", "package-wide preservation")
            .expect("supported text edit succeeds");

        for (name, records) in before {
            assert_eq!(
                raw_member_records(&output, name),
                records,
                "untouched ZIP records must remain byte-identical for {name}"
            );
        }
    }

    #[test]
    fn empty_and_non_zip_inputs_fail_closed() {
        assert!(patch_text_cell_impl(&[], "Data", "A1", "value").is_err());
        assert!(patch_text_cell_impl(b"not a zip archive", "Data", "A1", "value").is_err());
    }

    #[test]
    fn formula_like_input_is_stored_as_literal_text() {
        let source = fixture();
        let output = patch_text_cell_impl(&source, "Data", "A1", "=SUM(1,1)")
            .expect("literal text edit succeeds");
        let reopened = Workbook::from_bytes(output).expect("patched workbook reopens");
        let value = reopened.get_cell("Data", "A1").expect("patched cell reads");
        assert_eq!(value.value.to_string(), "=SUM(1,1)");
    }

    #[test]
    fn workbook_and_worksheet_extensions_relationships_and_shared_strings_survive() {
        let source = feature_rich_fixture();
        let opaque_before = read_part(&source, "customXml/tabelform-research.xml");
        let source_names: Vec<String> = {
            let archive = ZipArchive::new(Cursor::new(&source)).expect("source ZIP opens");
            archive.file_names().map(|name| name.expect("valid fixture member name").into_owned()).collect()
        };

        let output = patch_text_cell_impl(&source, "Data", "A1", "feature-rich edit")
            .expect("supported edit with opaque package metadata succeeds");

        let output_names: Vec<String> = {
            let archive = ZipArchive::new(Cursor::new(&output)).expect("output ZIP reopens");
            archive.file_names().map(|name| name.expect("valid fixture member name").into_owned()).collect()
        };
        assert_eq!(output_names, source_names, "the package part inventory is unchanged");
        assert_eq!(
            read_part(&output, "customXml/tabelform-research.xml"),
            opaque_before,
            "the opaque custom XML part remains byte-identical"
        );

        let workbook_xml = read_part(&output, "xl/workbook.xml");
        assert!(String::from_utf8_lossy(&workbook_xml).contains("KEEP_WORKBOOK_EXTENSION"));
        let worksheet_xml = read_part(&output, "xl/worksheets/sheet1.xml");
        let worksheet_text = String::from_utf8_lossy(&worksheet_xml);
        assert!(worksheet_text.contains("KEEP_WORKSHEET_EXTENSION"));
        assert!(worksheet_text.contains("<f>1+1</f>"));
        assert!(worksheet_text.contains("<v>2</v>"));

        let relationships = read_part(&output, "xl/_rels/workbook.xml.rels");
        let relationships_text = String::from_utf8_lossy(&relationships);
        assert!(relationships_text.contains("urn:tabelform:research:opaque-part"));
        assert!(relationships_text.contains("sharedStrings.xml"));
        let content_types = read_part(&output, "[Content_Types].xml");
        let content_types_text = String::from_utf8_lossy(&content_types);
        assert!(content_types_text.contains("tabelform-research.xml"));
        assert!(content_types_text.contains("sharedStrings.xml"));
        let shared_strings = read_part(&output, "xl/sharedStrings.xml");
        assert!(String::from_utf8_lossy(&shared_strings).contains("WRAPPED_ONLY_SHARED_STRING"));

        let reopened = Workbook::from_bytes(output).expect("feature-rich output reopens");
        let edited = reopened.get_cell("Data", "A1").expect("edited cell reads");
        assert_eq!(edited.value.to_string(), "feature-rich edit");
    }


}
