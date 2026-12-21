mod common;

use common::{
    EntrySpec, MAIN_NS, REL_NS, build_workbook, build_workbook_with, local_record_bytes,
    minimal_sheet_xml, read_entry_bytes,
};
use tabelform_xlsx_preservation_writer::{
    CellValue, EditOutput, EditRequest, ErrorCode, Limits, NeverCancelled, PreservationError,
    edit_workbook_cell, edit_workbook_cells, inspect_workbook,
};

const DATA_SHEET_XML: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><tabColor rgb="FF166534"/></sheetPr><dimension ref="A1:G2"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="B2" sqref="B2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="4" width="12" customWidth="1"/></cols><sheetData><row r="1" spans="1:7"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>Amount</t></is></c><c r="C1"><f>SUM(B2:B3)</f><v>191.34</v></c><c r="D1"><f t="shared" ref="D1:D2" si="0">B2*2</f><v>246.9</v></c><c r="E1" t="b"><v>1</v></c><c r="F1"><f t="array" ref="F1:F2">B2:B3</f><v>0</v></c><c r="G1"><v>5</v></c></row><row r="2" spans="1:7"><c r="A2" t="inlineStr"><is><t>00123</t></is></c><c r="B2" s="2"><v>123.45</v></c><c r="D2"><f t="shared" si="0"/><v>134.78</v></c><c r="F2"><v>0</v></c><c r="G2" s="1"/></row></sheetData><autoFilter ref="B1:D2"/><mergeCells count="1"><mergeCell ref="A5:B5"/></mergeCells><conditionalFormatting sqref="B2:B3"><cfRule type="cellIs" priority="1" operator="greaterThan"><formula>0</formula></cfRule></conditionalFormatting><dataValidations count="1"><dataValidation type="whole" operator="greaterThan" allowBlank="1" sqref="B2"><formula1>0</formula1></dataValidation></dataValidations><hyperlinks><hyperlink ref="A2" r:id="rId2"/></hyperlinks><tableParts count="1"><tablePart r:id="rId3"/></tableParts><legacyDrawing r:id="rId5"/></worksheet>"#;

fn simple_sheet(inner: &str) -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><worksheet xmlns=\"{MAIN_NS}\">{inner}</worksheet>"
    )
}

fn feature_workbook() -> Vec<u8> {
    let entries = vec![
        EntrySpec::deflated(
            "[Content_Types].xml",
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Default Extension=\"vml\" ContentType=\"application/vnd.openxmlformats-officedocument.vmlDrawing\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/><Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/><Override PartName=\"/xl/worksheets/sheet2.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/><Override PartName=\"/xl/worksheets/sheet3.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/><Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/><Override PartName=\"/xl/sharedStrings.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml\"/><Override PartName=\"/xl/tables/table1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml\"/><Override PartName=\"/xl/comments1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml\"/></Types>"
                .to_owned(),
        ),
        EntrySpec::deflated(
            "_rels/.rels",
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>"
                .to_owned(),
        ),
        EntrySpec::deflated(
            "xl/workbook.xml",
            format!(
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?><workbook xmlns=\"{MAIN_NS}\" xmlns:r=\"{REL_NS}\"><sheets><sheet name=\"Data\" sheetId=\"1\" state=\"visible\" r:id=\"rId1\"/><sheet name=\"Hidden\" sheetId=\"2\" state=\"hidden\" r:id=\"rId2\"/><sheet name=\"VeryHidden\" sheetId=\"3\" state=\"veryHidden\" r:id=\"rId3\"/></sheets><definedNames><definedName name=\"DataRange\">'Data'!$A$1:$D$3</definedName></definedNames></workbook>"
            ),
        ),
        EntrySpec::deflated(
            "xl/_rels/workbook.xml.rels",
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet2.xml\"/><Relationship Id=\"rId3\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet3.xml\"/><Relationship Id=\"rId4\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/><Relationship Id=\"rId5\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings\" Target=\"sharedStrings.xml\"/></Relationships>"
                .to_owned(),
        ),
        EntrySpec::deflated("xl/worksheets/sheet1.xml", DATA_SHEET_XML.as_bytes().to_vec()),
        EntrySpec::deflated(
            "xl/worksheets/sheet2.xml",
            format!(
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?><worksheet xmlns=\"{MAIN_NS}\"><sheetData><row r=\"1\"><c r=\"A1\" t=\"inlineStr\"><is><t>hidden-value</t></is></c></row></sheetData></worksheet>"
            ),
        ),
        EntrySpec::deflated(
            "xl/worksheets/sheet3.xml",
            format!(
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?><worksheet xmlns=\"{MAIN_NS}\"><sheetData><row r=\"1\"><c r=\"A1\" t=\"inlineStr\"><is><t>very-hidden-value</t></is></c></row></sheetData></worksheet>"
            ),
        ),
        EntrySpec::deflated(
            "xl/worksheets/_rels/sheet1.xml.rels",
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink\" Target=\"https://example.invalid/never-fetched\" TargetMode=\"External\"/><Relationship Id=\"rId3\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/table\" Target=\"../tables/table1.xml\"/><Relationship Id=\"rId4\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments\" Target=\"../comments1.xml\"/><Relationship Id=\"rId5\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/vmlDrawing\" Target=\"../drawings/vmlDrawing1.vml\"/></Relationships>"
                .to_owned(),
        ),
        EntrySpec::deflated(
            "xl/styles.xml",
            format!(
                "<styleSheet xmlns=\"{MAIN_NS}\"><numFmts count=\"1\"><numFmt numFmtId=\"164\" formatCode=\"#,##0.00\"/></numFmts><cellXfs count=\"3\"><xf numFmtId=\"0\"/><xf numFmtId=\"0\"/><xf numFmtId=\"164\" applyNumberFormat=\"1\"/></cellXfs></styleSheet>"
            ),
        ),
        EntrySpec::deflated(
            "xl/sharedStrings.xml",
            format!(
                "<sst xmlns=\"{MAIN_NS}\" count=\"1\" uniqueCount=\"1\"><si><t>WRAPPED_ONLY_SHARED_STRING</t></si></sst>"
            ),
        ),
        EntrySpec::deflated(
            "xl/tables/table1.xml",
            format!(
                "<table xmlns=\"{MAIN_NS}\" id=\"1\" name=\"SalesTable\" displayName=\"SalesTable\" ref=\"B1:D2\"/>"
            ),
        ),
        EntrySpec::deflated(
            "xl/comments1.xml",
            format!(
                "<comments xmlns=\"{MAIN_NS}\"><authors><author>Tabelform</author></authors><commentList><comment ref=\"B2\" authorId=\"0\"><text><t>note payload</t></text></comment></commentList></comments>"
            ),
        ),
        EntrySpec::stored(
            "xl/drawings/vmlDrawing1.vml",
            b"<xml xmlns:v=\"urn:schemas-microsoft-com:vml\"><v:shape id=\"_x0000_s1025\"/></xml>"
                .to_vec(),
        ),
    ];
    common::build_zip(&entries, &common::ZipOptions::default())
}

fn edit_output(source: &[u8], sheet: &str, cell: &str, value: CellValue) -> EditOutput {
    let request = EditRequest::new(sheet, cell, value);
    edit_workbook_cell(source, &request, &Limits::default(), &NeverCancelled).expect("edit")
}

fn edit_error(source: &[u8], sheet: &str, cell: &str, value: CellValue) -> PreservationError {
    let request = EditRequest::new(sheet, cell, value);
    edit_workbook_cell(source, &request, &Limits::default(), &NeverCancelled)
        .expect_err("expected refusal")
}

fn sheet_refusal(inner: &str, cell: &str) -> ErrorCode {
    let source = build_workbook(&simple_sheet(inner));
    edit_error(
        &source,
        "Data",
        cell,
        CellValue::Text("replacement".to_owned()),
    )
    .code()
}

#[test]
fn positive_edits_preserve_feature_parts_formulas_and_hidden_sheets() {
    let source = feature_workbook();
    let summary = inspect_workbook(&source, &Limits::default(), &NeverCancelled).unwrap();
    assert_eq!(summary.entries, 13);
    assert_eq!(summary.sheets.len(), 3);
    assert_eq!(summary.sheets[1].state, "hidden");
    assert_eq!(summary.sheets[2].state, "veryHidden");

    // Case-insensitive sheet/cell lookup resolves to the canonical names.
    let output = edit_output(
        &source,
        "data",
        "b2",
        CellValue::Text("updated value".to_owned()),
    );
    assert_eq!(output.report.edited_sheet, "Data");
    assert_eq!(output.report.edited_cell, "B2");
    assert_eq!(output.report.edited_part, "xl/worksheets/sheet1.xml");
    assert_eq!(output.report.edited_sheet_state, "visible");
    assert_eq!(output.report.value_kind, "text");
    assert_eq!(output.report.untouched_local_records_byte_identical, 12);
    assert!(output.report.edited_worksheet_outside_cell_byte_identical);

    let edited_part = "xl/worksheets/sheet1.xml";
    for record in common::central_records(&source) {
        if record.name == edited_part {
            continue;
        }
        assert_eq!(
            local_record_bytes(&source, &record.name),
            local_record_bytes(&output.bytes, &record.name),
            "untouched record {} changed",
            record.name
        );
    }

    let before = read_entry_bytes(&source, edited_part);
    let after = read_entry_bytes(&output.bytes, edited_part);
    let old_cell = br#"<c r="B2" s="2"><v>123.45</v></c>"#;
    let start = before
        .windows(old_cell.len())
        .position(|window| window == old_cell)
        .unwrap();
    let new_cell =
        br#"<c r="B2" s="2" t="inlineStr"><is><t xml:space="preserve">updated value</t></is></c>"#;
    assert_eq!(&after[..start], &before[..start]);
    assert_eq!(
        &after[start + new_cell.len()..],
        &before[start + old_cell.len()..]
    );
    assert_eq!(&after[start..start + new_cell.len()], new_cell);

    let text = String::from_utf8(after).unwrap();
    for marker in [
        "<f>SUM(B2:B3)</f><v>191.34</v>",
        "<f t=\"shared\" ref=\"D1:D2\" si=\"0\">B2*2</f><v>246.9</v>",
        "<f t=\"shared\" si=\"0\"/><v>134.78</v>",
        "<f t=\"array\" ref=\"F1:F2\">B2:B3</f><v>0</v>",
        "<c r=\"A1\" t=\"s\"><v>0</v></c>",
        "<mergeCell ref=\"A5:B5\"/>",
        "<autoFilter ref=\"B1:D2\"/>",
        "<dataValidation type=\"whole\" operator=\"greaterThan\" allowBlank=\"1\" sqref=\"B2\"><formula1>0</formula1></dataValidation>",
        "<hyperlink ref=\"A2\" r:id=\"rId2\"/>",
        "<tablePart r:id=\"rId3\"/>",
        "<legacyDrawing r:id=\"rId5\"/>",
        "<pane ySplit=\"1\" topLeftCell=\"A2\" activePane=\"bottomLeft\" state=\"frozen\"/>",
    ] {
        assert!(text.contains(marker), "missing preserved marker {marker}");
    }

    let reopened = inspect_workbook(&output.bytes, &Limits::default(), &NeverCancelled).unwrap();
    assert_eq!(reopened.sheets, summary.sheets);

    // Numeric, boolean, blank and inline-string replacements preserve the style attribute.
    let numeric = edit_output(&source, "Data", "B2", CellValue::Number(99.25));
    let numeric_sheet = String::from_utf8(read_entry_bytes(&numeric.bytes, edited_part)).unwrap();
    assert!(numeric_sheet.contains(r#"<c r="B2" s="2"><v>99.25</v></c>"#));
    assert_eq!(numeric.report.value_kind, "number");

    let boolean = edit_output(&source, "Data", "B2", CellValue::Boolean(false));
    let boolean_sheet = String::from_utf8(read_entry_bytes(&boolean.bytes, edited_part)).unwrap();
    assert!(boolean_sheet.contains(r#"<c r="B2" s="2" t="b"><v>0</v></c>"#));

    let blank = edit_output(&source, "Data", "B2", CellValue::Blank);
    let blank_sheet = String::from_utf8(read_entry_bytes(&blank.bytes, edited_part)).unwrap();
    assert!(blank_sheet.contains(r#"<c r="B2" s="2"/>"#));

    // Self-closing target cells expand in place and retain their style.
    let self_closing = edit_output(&source, "Data", "G2", CellValue::Text("filled".to_owned()));
    let self_closing_sheet =
        String::from_utf8(read_entry_bytes(&self_closing.bytes, edited_part)).unwrap();
    assert!(self_closing_sheet.contains(
        r#"<c r="G2" s="1" t="inlineStr"><is><t xml:space="preserve">filled</t></is></c>"#
    ));
    assert!(
        self_closing
            .report
            .edited_worksheet_outside_cell_byte_identical
    );

    // Editing an existing inline-string target is supported.
    let inline = edit_output(&source, "Data", "A2", CellValue::Text("00999".to_owned()));
    let inline_sheet = String::from_utf8(read_entry_bytes(&inline.bytes, edited_part)).unwrap();
    assert!(
        inline_sheet
            .contains(r#"<c r="A2" t="inlineStr"><is><t xml:space="preserve">00999</t></is></c>"#)
    );

    // Editing another sheet preserves all hidden-sheet XML and workbook state bytes.
    let hidden_edit = edit_output(
        &source,
        "Hidden",
        "A1",
        CellValue::Text("still hidden".to_owned()),
    );
    assert_eq!(hidden_edit.report.edited_sheet_state, "hidden");
    assert_eq!(
        local_record_bytes(&source, "xl/worksheets/sheet3.xml"),
        local_record_bytes(&hidden_edit.bytes, "xl/worksheets/sheet3.xml")
    );
    let reopened_hidden =
        inspect_workbook(&hidden_edit.bytes, &Limits::default(), &NeverCancelled).unwrap();
    assert_eq!(reopened_hidden.sheets[1].state, "hidden");
    assert_eq!(reopened_hidden.sheets[2].state, "veryHidden");

    // A missing or ambiguous sheet name is refused.
    let missing = edit_error(&source, "Missing", "A1", CellValue::Text("x".to_owned()));
    assert_eq!(missing.code(), ErrorCode::OpcValidation);
}

#[test]
fn formula_and_spill_targets_are_refused() {
    assert_eq!(
        sheet_refusal(
            r#"<sheetData><row r="1"><c r="A1"><f>1+1</f><v>2</v></c></row></sheetData>"#,
            "A1"
        ),
        ErrorCode::FormulaCell
    );
    assert_eq!(
        sheet_refusal(
            r#"<sheetData><row r="1"><c r="A1"><f t="normal">1+1</f><v>2</v></c></row></sheetData>"#,
            "A1"
        ),
        ErrorCode::FormulaCell
    );
    // Shared formula master and follower cells.
    let shared_master = r#"<sheetData><row r="1"><c r="A1"><f t="shared" ref="A1:A3" si="0">B1</f><v>1</v></c></row><row r="2"><c r="A2"><v>1</v></c></row><row r="3"><c r="A3"><f t="shared" si="0"/><v>1</v></c></row></sheetData>"#;
    assert_eq!(sheet_refusal(shared_master, "A1"), ErrorCode::FormulaCell);
    assert_eq!(sheet_refusal(shared_master, "A3"), ErrorCode::FormulaCell);
    // Shared formula range intersecting an otherwise ordinary target cell.
    assert_eq!(sheet_refusal(shared_master, "A2"), ErrorCode::FormulaCell);
    // Array formula master and intersecting range cell (spill-style).
    let array_master = r#"<sheetData><row r="1"><c r="A1"><f t="array" ref="A1:B2">B1:B2</f><v>1</v></c><c r="B1"><v>1</v></c></row><row r="2"><c r="A2"><v>1</v></c><c r="B2"><v>1</v></c></row></sheetData>"#;
    assert_eq!(sheet_refusal(array_master, "A1"), ErrorCode::FormulaCell);
    assert_eq!(sheet_refusal(array_master, "B2"), ErrorCode::FormulaCell);
    // Data-table formula target.
    assert_eq!(
        sheet_refusal(
            r#"<sheetData><row r="1"><c r="A1"><f t="dataTable" ref="A1" dt2D="1" dtr="1" r1="B1"/><v>1</v></c></row></sheetData>"#,
            "A1"
        ),
        ErrorCode::FormulaCell
    );
    // Unknown formula type on a non-target cell is also refused.
    assert_eq!(
        sheet_refusal(
            r#"<sheetData><row r="1"><c r="A1"><f t="future">1</f><v>1</v></c><c r="B1"><v>1</v></c></row></sheetData>"#,
            "B1"
        ),
        ErrorCode::UnsupportedWorksheet
    );
    // Cell metadata (cm/vm/ph) on the target marks dynamic-array spill or phonetic data.
    for attr in ["cm=\"1\"", "vm=\"1\"", "ph=\"1\""] {
        let inner =
            format!("<sheetData><row r=\"1\"><c r=\"A1\" {attr}><v>1</v></c></row></sheetData>");
        assert_eq!(
            sheet_refusal(&inner, "A1"),
            ErrorCode::UnsupportedWorksheet,
            "attribute {attr}"
        );
    }
}

#[test]
fn shared_string_and_rich_or_unsupported_cell_representations_are_refused() {
    assert_eq!(
        sheet_refusal(
            r#"<sheetData><row r="1"><c r="A1" t="s"><v>9</v></c></row></sheetData>"#,
            "A1"
        ),
        ErrorCode::SharedStringCell
    );
    for cell_type in ["str", "e", "d", "future"] {
        let inner = format!(
            "<sheetData><row r=\"1\"><c r=\"A1\" t=\"{cell_type}\"><v>1</v></c></row></sheetData>"
        );
        assert_eq!(
            sheet_refusal(&inner, "A1"),
            ErrorCode::UnsupportedWorksheet,
            "cell type {cell_type}"
        );
    }
    // Rich text / inline markup inside the target inline string.
    assert_eq!(
        sheet_refusal(
            r#"<sheetData><row r="1"><c r="A1" t="inlineStr"><is><r><rPr><b/></rPr><t>bold</t></r></is></c></row></sheetData>"#,
            "A1"
        ),
        ErrorCode::UnsupportedWorksheet
    );
    // Multiple inline-string text runs.
    assert_eq!(
        sheet_refusal(
            r#"<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>a</t><t>b</t></is></c></row></sheetData>"#,
            "A1"
        ),
        ErrorCode::UnsupportedWorksheet
    );
    // Mixed inline-string and value representations.
    assert_eq!(
        sheet_refusal(
            r#"<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is><v>1</v></c></row></sheetData>"#,
            "A1"
        ),
        ErrorCode::UnsupportedWorksheet
    );
    assert_eq!(
        sheet_refusal(
            r#"<sheetData><row r="1"><c r="A1"><v>1</v><is><t>a</t></is></c></row></sheetData>"#,
            "A1"
        ),
        ErrorCode::UnsupportedWorksheet
    );
    // Unknown or namespaced attributes and invalid style indices on the target cell.
    for attrs in ["foo=\"1\"", "x14:foo=\"1\"", "s=\"abc\"", "s=\"\""] {
        let inner =
            format!("<sheetData><row r=\"1\"><c r=\"A1\" {attrs}><v>1</v></c></row></sheetData>");
        assert_eq!(
            sheet_refusal(&inner, "A1"),
            ErrorCode::UnsupportedWorksheet,
            "attributes {attrs}"
        );
    }
    // Rich text on a non-target inline string is preserved as an opaque subtree.
    let rich_text = r#"<c r="A1" t="inlineStr"><is><r><t>rich</t></r></is></c>"#;
    let source = build_workbook(&simple_sheet(
        r#"<sheetData><row r="1"><c r="A1" t="inlineStr"><is><r><t>rich</t></r></is></c><c r="B1"><v>1</v></c></row></sheetData>"#,
    ));
    let output = edit_output(&source, "Data", "B1", CellValue::Number(2.0));
    let edited =
        String::from_utf8(read_entry_bytes(&output.bytes, "xl/worksheets/sheet1.xml")).unwrap();
    assert!(edited.contains(rich_text));
    assert!(edited.contains(r#"<c r="B1"><v>2</v></c>"#));
}

#[test]
fn worksheet_extension_markup_is_preserved_outside_data_and_refused_inside_data() {
    // AlternateContent wrapping worksheet cells remains a refusal because it hides cell identity.
    let alternate = r#"<sheetData><row r="1"><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><mc:Choice Requires="x14"><c r="A1"><v>1</v></c></mc:Choice><mc:Fallback><c r="A1"><v>1</v></c></mc:Fallback></mc:AlternateContent></row></sheetData>"#;
    assert_eq!(
        sheet_refusal(alternate, "A1"),
        ErrorCode::UnsupportedWorksheet
    );

    // Worksheet-level extension lists and namespaced opaque nodes outside sheetData
    // are preserved byte-for-byte while the target cell is patched.
    let inner = r#"<sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData><extLst><ext uri="{01234567-89AB-CDEF-0123-456789ABCDEF}"/></extLst><x14:future/>"#;
    let worksheet = simple_sheet(inner).replace(
        r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">"#,
        r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:mc="urn:mc" xmlns:x14="urn:x14" mc:Ignorable="x14">"#,
    );
    let source = build_workbook(&worksheet);
    let output = edit_output(&source, "Data", "A1", CellValue::Number(3.0));
    let edited =
        String::from_utf8(read_entry_bytes(&output.bytes, "xl/worksheets/sheet1.xml")).unwrap();
    assert!(
        edited.contains(r#"<extLst><ext uri="{01234567-89AB-CDEF-0123-456789ABCDEF}"/></extLst>"#)
    );
    assert!(edited.contains(r#"<x14:future/>"#));
    assert!(edited.contains(r#"mc:Ignorable="x14""#));

    // Extension elements within sheetData remain fail-closed.
    assert_eq!(
        sheet_refusal(
            r#"<sheetData><row r="1"><c r="A1"><v>1</v></c></row><extLst/></sheetData>"#,
            "A1"
        ),
        ErrorCode::UnsupportedWorksheet
    );
    let markup = r#"<sheetData><row r="1"><c r="A1"><v>1</v></c><unknown/></row></sheetData>"#;
    assert_eq!(sheet_refusal(markup, "A1"), ErrorCode::UnsupportedWorksheet);

    // Reserved namespace bindings are rejected at the worksheet root.
    for declaration in [
        r#"xmlns:xml="urn:not-xml""#,
        r#"xmlns:xmlns="urn:xml-ns""#,
        r#"xmlns:x14="http://www.w3.org/2000/xmlns/""#,
        r#"xmlns:x14="http://www.w3.org/XML/1998/namespace""#,
        r#"xmlns:x14:future="urn:malformed-prefix""#,
    ] {
        let invalid = simple_sheet(
            r#"<sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData>"#,
        )
        .replace(
            r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">"#,
            &format!(
                r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" {declaration}>"#
            ),
        );
        let source = build_workbook(&invalid);
        assert_eq!(
            edit_error(&source, "Data", "A1", CellValue::Text("x".to_owned())).code(),
            ErrorCode::UnsupportedWorksheet,
            "declaration {declaration}"
        );
    }

    // Valid xml and inherited extension namespace declarations remain accepted.
    let valid = simple_sheet(
        r#"<sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData><x14:future/>"#,
    )
    .replace(
        r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">"#,
        r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:xml="http://www.w3.org/XML/1998/namespace" xmlns:x14="urn:x14">"#,
    );
    let source = build_workbook(&valid);
    let output = edit_output(&source, "Data", "A1", CellValue::Number(2.0));
    let edited =
        String::from_utf8(read_entry_bytes(&output.bytes, "xl/worksheets/sheet1.xml")).unwrap();
    assert!(edited.contains(r#"<x14:future/>"#));

    // Unknown unqualified root attributes and undeclared prefixes remain refusals.
    let unknown_root = simple_sheet(
        r#"<sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData>"#,
    )
    .replace(
        r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">"#,
        r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" unknown="x">"#,
    );
    let source = build_workbook(&unknown_root);
    assert_eq!(
        edit_error(&source, "Data", "A1", CellValue::Text("x".to_owned())).code(),
        ErrorCode::UnsupportedWorksheet
    );
}

#[test]
fn merged_duplicate_and_missing_target_cells_are_refused() {
    let merged = r#"<sheetData><row r="1"><c r="A1"><v>1</v></c></row><row r="2"><c r="B2"><v>2</v></c></row></sheetData><mergeCells count="1"><mergeCell ref="A1:B2"/></mergeCells>"#;
    let merged_source = build_workbook(&simple_sheet(merged));
    let anchor = edit_output(&merged_source, "Data", "A1", CellValue::Number(5.0));
    let anchor_sheet =
        String::from_utf8(read_entry_bytes(&anchor.bytes, "xl/worksheets/sheet1.xml")).unwrap();
    assert!(anchor_sheet.contains(r#"<c r="A1"><v>5</v></c>"#));
    assert!(anchor_sheet.contains(r#"<mergeCell ref="A1:B2"/>"#));
    assert_eq!(sheet_refusal(merged, "B2"), ErrorCode::MergedCell);
    // A merged-range target is refused even when no cell element exists for it yet.
    assert_eq!(
        sheet_refusal(
            r#"<sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData><mergeCells count="1"><mergeCell ref="A1:B2"/></mergeCells>"#,
            "B2"
        ),
        ErrorCode::MergedCell
    );
    assert_eq!(
        sheet_refusal(
            r#"<sheetData><row r="1"><c r="A1"><v>1</v></c><c r="A1"><v>2</v></c></row></sheetData>"#,
            "A1"
        ),
        ErrorCode::UnsupportedWorksheet
    );
    assert_eq!(
        sheet_refusal(
            r#"<sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData>"#,
            "B2"
        ),
        ErrorCode::UnsupportedWorksheet
    );
    assert_eq!(
        sheet_refusal(
            r#"<sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData><mergeCells><mergeCell/></mergeCells>"#,
            "A1"
        ),
        ErrorCode::UnsupportedWorksheet
    );
    // Worksheet without any sheetData is refused.
    assert_eq!(
        sheet_refusal(r#"<dimension ref="A1"/>"#, "A1"),
        ErrorCode::UnsupportedWorksheet
    );
    // Sheet lookup is refused when a sheet has no matching part or workbook is malformed.
    let source = build_workbook(&minimal_sheet_xml());
    assert_eq!(
        edit_error(&source, "Missing", "B2", CellValue::Text("x".to_owned())).code(),
        ErrorCode::OpcValidation
    );
}

#[test]
fn invalid_arguments_and_value_limits_are_reported_without_output() {
    let source = build_workbook(&minimal_sheet_xml());
    for cell in [
        "", "$A$1", "A0", "XFE1", "A1048577", "1A", "A1:B2", "AAAA1", "A", "A-1",
    ] {
        assert_eq!(
            edit_error(&source, "Data", cell, CellValue::Text("x".to_owned())).code(),
            ErrorCode::InvalidArgument,
            "cell ref {cell:?}"
        );
    }
    for (kind, raw) in [
        ("number", "not-a-number"),
        ("number", "NaN"),
        ("number", "inf"),
        ("number", "-inf"),
        ("boolean", "maybe"),
        ("unknown", "x"),
    ] {
        assert_eq!(
            CellValue::parse(kind, raw).unwrap_err().code(),
            ErrorCode::InvalidArgument,
            "value {kind}:{raw}"
        );
    }
    assert_eq!(CellValue::parse("blank", "").unwrap(), CellValue::Blank);
    assert_eq!(
        CellValue::parse("boolean", "TRUE").unwrap(),
        CellValue::Boolean(true)
    );
    assert_eq!(
        CellValue::parse("number", "42.5").unwrap(),
        CellValue::Number(42.5)
    );

    let request = EditRequest::new("Data", "B2", CellValue::Number(f64::NAN));
    assert_eq!(
        edit_workbook_cell(&source, &request, &Limits::default(), &NeverCancelled)
            .unwrap_err()
            .code(),
        ErrorCode::InvalidArgument
    );

    let request = EditRequest::new("Data", "B2", CellValue::Text("four".to_owned()));
    let limits = Limits {
        max_cell_text_chars: 3,
        ..Limits::default()
    };
    assert_eq!(
        edit_workbook_cell(&source, &request, &limits, &NeverCancelled)
            .unwrap_err()
            .code(),
        ErrorCode::LimitExceeded
    );

    // Escaping control characters or invalid XML text is refused by value validation.
    let request = EditRequest::new("Data", "B2", CellValue::Text("bad\u{0001}".to_owned()));
    assert_eq!(
        edit_workbook_cell(&source, &request, &Limits::default(), &NeverCancelled)
            .unwrap_err()
            .code(),
        ErrorCode::XmlSyntax
    );
}

#[test]
fn worksheet_feature_fixture_round_trips_through_public_helpers() {
    // Guard the fixture itself: a build helper accidentally dropping an entry is caught early.
    let source = feature_workbook();
    let records = common::central_records(&source);
    let names: Vec<&str> = records.iter().map(|record| record.name.as_str()).collect();
    assert!(names.contains(&"xl/worksheets/sheet1.xml"));
    assert!(names.contains(&"xl/worksheets/_rels/sheet1.xml.rels"));
    assert!(names.contains(&"xl/tables/table1.xml"));
    assert!(names.contains(&"xl/comments1.xml"));
    assert!(names.contains(&"xl/drawings/vmlDrawing1.vml"));
    let sheet = read_entry_bytes(&source, "xl/worksheets/sheet1.xml");
    assert!(sheet.starts_with(b"<?xml"));
    assert!(common::local_record_bytes(&source, "xl/styles.xml").len() > 30);

    // Build helper path with a custom extra part still preserves all untouched records.
    let custom = build_workbook_with(&minimal_sheet_xml(), |entries, options| {
        options.archive_comment = b"worksheet rules comment".to_vec();
        entries.push(EntrySpec::stored(
            "customXml/opaque.bin",
            b"opaque-bytes".to_vec(),
        ));
        common::patch_content_types(entries, |xml| {
            xml.replace(
                "</Types>",
                "<Default Extension=\"bin\" ContentType=\"application/octet-stream\"/></Types>",
            )
        });
    });
    let output = edit_output(&custom, "Data", "C2", CellValue::Number(12.5));
    assert_eq!(
        local_record_bytes(&custom, "customXml/opaque.bin"),
        local_record_bytes(&output.bytes, "customXml/opaque.bin")
    );
    assert!(output.report.archive_comment_preserved);
    let sheet_after =
        String::from_utf8(read_entry_bytes(&output.bytes, "xl/worksheets/sheet1.xml")).unwrap();
    assert!(sheet_after.contains(r#"<c r="C2"><v>12.5</v></c>"#));
    assert!(sheet_after.contains(r#"<c r="C1"><f>B1*2</f><v>20</v></c>"#));
}

#[test]
fn batch_edits_are_atomic_and_preserve_the_source_and_untouched_records() {
    let source = feature_workbook();
    let original = source.clone();
    let requests = [
        EditRequest::new("Data", "B2", CellValue::Number(77.25)),
        EditRequest::new("Data", "G2", CellValue::Text("batch text".to_owned())),
        EditRequest::new("Hidden", "A1", CellValue::Text("hidden batch".to_owned())),
    ];

    let output = edit_workbook_cells(&source, &requests, &Limits::default(), &NeverCancelled)
        .expect("batch edit");
    assert_eq!(source, original, "batch edit must not mutate source bytes");
    assert_eq!(output.reports.len(), 3);

    let summary = inspect_workbook(&output.bytes, &Limits::default(), &NeverCancelled)
        .expect("reopen batch output");
    assert_eq!(summary.sheets[1].state, "hidden");
    assert_eq!(summary.sheets[2].state, "veryHidden");

    let data_xml =
        String::from_utf8(read_entry_bytes(&output.bytes, "xl/worksheets/sheet1.xml")).unwrap();
    assert!(data_xml.contains(r#"<c r="B2" s="2"><v>77.25</v></c>"#));
    assert!(data_xml.contains(
        r#"<c r="G2" s="1" t="inlineStr"><is><t xml:space="preserve">batch text</t></is></c>"#
    ));

    let hidden_xml =
        String::from_utf8(read_entry_bytes(&output.bytes, "xl/worksheets/sheet2.xml")).unwrap();
    assert!(hidden_xml.contains("hidden batch"));

    // Package parts not edited by the batch remain byte-identical to the source.
    for name in [
        "[Content_Types].xml",
        "_rels/.rels",
        "xl/workbook.xml",
        "xl/_rels/workbook.xml.rels",
        "xl/worksheets/sheet3.xml",
        "xl/styles.xml",
        "xl/sharedStrings.xml",
        "xl/tables/table1.xml",
        "xl/comments1.xml",
        "xl/drawings/vmlDrawing1.vml",
    ] {
        assert_eq!(
            local_record_bytes(&source, name),
            local_record_bytes(&output.bytes, name),
            "untouched package record {name} changed"
        );
    }
}

#[test]
fn batch_edit_checks_input_limit_before_processing_requests() {
    let source = [0_u8; 2];
    let limits = Limits {
        max_input_bytes: 1,
        ..Limits::default()
    };
    let requests: [EditRequest; 0] = [];
    assert_eq!(
        edit_workbook_cells(&source, &requests, &limits, &NeverCancelled)
            .unwrap_err()
            .code(),
        ErrorCode::InputTooLarge
    );
}

#[test]
fn batch_edits_reject_duplicate_targets_and_publish_nothing_on_failure() {
    let source = feature_workbook();
    let duplicate = [
        EditRequest::new("Data", "B2", CellValue::Number(1.0)),
        EditRequest::new("data", "b02", CellValue::Number(2.0)),
    ];
    assert_eq!(
        edit_workbook_cells(&source, &duplicate, &Limits::default(), &NeverCancelled)
            .unwrap_err()
            .code(),
        ErrorCode::InvalidArgument
    );

    let empty: [EditRequest; 0] = [];
    assert_eq!(
        edit_workbook_cells(&source, &empty, &Limits::default(), &NeverCancelled)
            .unwrap_err()
            .code(),
        ErrorCode::InvalidArgument
    );

    // The first edit succeeds internally, but a later formula-cell refusal aborts
    // the entire call. No intermediate workbook bytes are returned to the caller.
    let failing = [
        EditRequest::new("Data", "B2", CellValue::Number(55.0)),
        EditRequest::new("Data", "D2", CellValue::Number(66.0)),
    ];
    assert_eq!(
        edit_workbook_cells(&source, &failing, &Limits::default(), &NeverCancelled)
            .unwrap_err()
            .code(),
        ErrorCode::FormulaCell
    );
    assert_eq!(
        source,
        feature_workbook(),
        "failed batch changed its source"
    );
}

#[test]
fn shared_string_target_edits_update_the_sst_count_and_preserve_other_parts() {
    let source = feature_workbook();
    let original = source.clone();
    let output = edit_output(
        &source,
        "Data",
        "A1",
        CellValue::Text("replacement shared value".to_owned()),
    );

    assert_eq!(
        source, original,
        "shared-string edit must not mutate source"
    );
    assert_eq!(
        output.report.shared_strings_part.as_deref(),
        Some("xl/sharedstrings.xml")
    );
    assert_eq!(output.report.untouched_local_records_byte_identical, 11);

    let worksheet =
        String::from_utf8(read_entry_bytes(&output.bytes, "xl/worksheets/sheet1.xml")).unwrap();
    assert!(worksheet.contains(
        r#"<c r="A1" t="inlineStr"><is><t xml:space="preserve">replacement shared value</t></is></c>"#
    ));

    let shared_strings =
        String::from_utf8(read_entry_bytes(&output.bytes, "xl/sharedStrings.xml")).unwrap();
    assert!(shared_strings.contains(r#"count="0" uniqueCount="1""#));
    assert!(shared_strings.contains("WRAPPED_ONLY_SHARED_STRING"));

    // Only the edited worksheet and its related sharedStrings table may change.
    for name in [
        "[Content_Types].xml",
        "_rels/.rels",
        "xl/workbook.xml",
        "xl/_rels/workbook.xml.rels",
        "xl/worksheets/sheet2.xml",
        "xl/worksheets/sheet3.xml",
        "xl/worksheets/_rels/sheet1.xml.rels",
        "xl/styles.xml",
        "xl/tables/table1.xml",
        "xl/comments1.xml",
        "xl/drawings/vmlDrawing1.vml",
    ] {
        assert_eq!(
            local_record_bytes(&source, name),
            local_record_bytes(&output.bytes, name),
            "untouched package record {name} changed"
        );
    }

    let reopened = inspect_workbook(&output.bytes, &Limits::default(), &NeverCancelled)
        .expect("shared-string output reopens");
    assert_eq!(
        reopened.sheets,
        inspect_workbook(&source, &Limits::default(), &NeverCancelled)
            .unwrap()
            .sheets
    );
}

#[test]
fn batch_shared_string_edits_decrement_repeated_and_distinct_indices_atomically() {
    let sheet = simple_sheet(
        r#"<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row></sheetData>"#,
    );
    let source = common::build_workbook_with(&sheet, |entries, _| {
        common::replace_entry_data(
            entries,
            "xl/_rels/workbook.xml.rels",
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>"#,
        );
        common::patch_content_types(entries, |xml| {
            xml.replace(
                "</Types>",
                r#"<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>"#,
            )
        });
        entries.push(EntrySpec::deflated(
            "xl/sharedStrings.xml",
            format!(
                r#"<sst xmlns="{MAIN_NS}" count="3" uniqueCount="2"><si><t>shared-zero</t></si><si><t>shared-one</t></si></sst>"#
            ),
        ));
    });

    let original = source.clone();
    let requests = [
        EditRequest::new(
            "Data",
            "A1",
            CellValue::Text("first replacement".to_owned()),
        ),
        EditRequest::new(
            "Data",
            "B1",
            CellValue::Text("second replacement".to_owned()),
        ),
        EditRequest::new(
            "Data",
            "C1",
            CellValue::Text("third replacement".to_owned()),
        ),
    ];
    let output = edit_workbook_cells(&source, &requests, &Limits::default(), &NeverCancelled)
        .expect("atomic multi-cell shared-string edit");

    assert_eq!(source, original, "batch shared-string edit mutated source");
    assert_eq!(output.reports.len(), 3);
    assert!(
        output.reports.iter().all(|report| {
            report.shared_strings_part.as_deref() == Some("xl/sharedstrings.xml")
        })
    );

    let worksheet =
        String::from_utf8(read_entry_bytes(&output.bytes, "xl/worksheets/sheet1.xml")).unwrap();
    for (cell, value) in [
        ("A1", "first replacement"),
        ("B1", "second replacement"),
        ("C1", "third replacement"),
    ] {
        assert!(worksheet.contains(&format!(
            r#"<c r="{cell}" t="inlineStr"><is><t xml:space="preserve">{value}</t></is></c>"#
        )));
    }

    let shared_strings =
        String::from_utf8(read_entry_bytes(&output.bytes, "xl/sharedStrings.xml")).unwrap();
    assert!(shared_strings.contains(r#"count="0" uniqueCount="2""#));
    assert!(shared_strings.contains("<t>shared-zero</t>"));
    assert!(shared_strings.contains("<t>shared-one</t>"));

    let reopened = inspect_workbook(&output.bytes, &Limits::default(), &NeverCancelled)
        .expect("reopen multi-cell shared-string output");
    assert_eq!(reopened.sheets.len(), 1);
    assert_eq!(reopened.sheets[0].name, "Data");
}

#[test]
fn mce_ignorable_prefixes_must_be_bound_in_scope() {
    let root = r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">"#;
    let data = r#"<sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData>"#;

    let unbound_root = simple_sheet(data).replace(
        root,
        r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="x14">"#,
    );
    let source = build_workbook(&unbound_root);
    assert_eq!(
        edit_error(&source, "Data", "A1", CellValue::Number(2.0)).code(),
        ErrorCode::UnsupportedWorksheet
    );

    let bound_root = simple_sheet(data).replace(
        root,
        r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:x14="urn:x14" mc:Ignorable="x14">"#,
    );
    let source = build_workbook(&bound_root);
    let output = edit_output(&source, "Data", "A1", CellValue::Number(2.0));
    let worksheet =
        String::from_utf8(read_entry_bytes(&output.bytes, "xl/worksheets/sheet1.xml")).unwrap();
    assert!(worksheet.contains(r#"mc:Ignorable="x14""#));

    let unbound_nested = simple_sheet(data).replace(
        "</worksheet>",
        r#"<extLst xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="x14"><ext uri="urn:test"/></extLst></worksheet>"#,
    );
    let source = build_workbook(&unbound_nested);
    assert_eq!(
        edit_error(&source, "Data", "A1", CellValue::Number(2.0)).code(),
        ErrorCode::UnsupportedWorksheet
    );
}

#[test]
fn table_header_targets_are_refused_but_table_body_targets_remain_eligible() {
    let sheet = simple_sheet(
        r#"<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Old name</t></is></c><c r="B1" t="inlineStr"><is><t>Value</t></is></c></row><row r="2"><c r="A2"><v>1</v></c><c r="B2"><v>2</v></c></row></sheetData><tableParts count="1"><tablePart r:id="rId2"/></tableParts>"#,
    )
    .replace(
        &format!(r#"<worksheet xmlns="{MAIN_NS}">"#),
        &format!(r#"<worksheet xmlns="{MAIN_NS}" xmlns:r="{REL_NS}">"#),
    );
    let source = build_workbook_with(&sheet, |entries, _| {
        entries.push(EntrySpec::deflated(
            "xl/worksheets/_rels/sheet1.xml.rels",
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/table1.xml"/></Relationships>"#,
        ));
        entries.push(EntrySpec::deflated(
            "xl/tables/table1.xml",
            format!(
                r#"<table xmlns="{MAIN_NS}" id="1" name="DataTable" displayName="DataTable" ref="A1:B2"><tableColumns count="2"><tableColumn id="1" name="Old name"/><tableColumn id="2" name="Value"/></tableColumns></table>"#
            ),
        ));
        common::patch_content_types(entries, |xml| {
            xml.replace(
                "</Types>",
                r#"<Override PartName="/xl/tables/table1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/></Types>"#,
            )
        });
    });

    let header_error = edit_error(
        &source,
        "Data",
        "A1",
        CellValue::Text("Renamed header".to_owned()),
    );
    assert_eq!(header_error.code(), ErrorCode::UnsupportedWorksheet);
    assert!(header_error.to_string().contains("tableColumn metadata"));

    let body_output = edit_output(&source, "Data", "A2", CellValue::Number(3.0));
    assert_eq!(
        inspect_workbook(&body_output.bytes, &Limits::default(), &NeverCancelled)
            .expect("table body edit remains valid")
            .sheets[0]
            .name,
        "Data"
    );
}

#[test]
fn worksheets_with_chart_drawings_are_refused_for_cell_edits() {
    let sheet = simple_sheet(
        r#"<sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData><drawing r:id="rId1"/>"#,
    )
    .replace(
        &format!(r#"<worksheet xmlns="{MAIN_NS}">"#),
        &format!(r#"<worksheet xmlns="{MAIN_NS}" xmlns:r="{REL_NS}">"#),
    );
    let source = build_workbook_with(&sheet, |entries, _| {
        entries.push(EntrySpec::deflated(
            "xl/worksheets/_rels/sheet1.xml.rels",
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>"#,
        ));
        entries.push(EntrySpec::deflated(
            "xl/drawings/drawing1.xml",
            r#"<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:row>1</xdr:row></xdr:from><xdr:ext cx="1" cy="1"/><xdr:graphicFrame><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></xdr:graphicFrame></xdr:oneCellAnchor></xdr:wsDr>"#,
        ));
        entries.push(EntrySpec::deflated(
            "xl/drawings/_rels/drawing1.xml.rels",
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/></Relationships>"#,
        ));
        entries.push(EntrySpec::deflated(
            "xl/charts/chart1.xml",
            r#"<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"/>"#,
        ));
    });

    let error = edit_error(&source, "Data", "A1", CellValue::Number(2.0));
    assert_eq!(error.code(), ErrorCode::UnsupportedWorksheet);
    assert!(error.to_string().contains("one-cell chart anchors"));
}

#[test]
fn worksheets_with_two_cell_chart_anchors_remain_eligible() {
    let sheet = simple_sheet(
        r#"<sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData><drawing r:id="rId1"/>"#,
    )
    .replace(
        &format!(r#"<worksheet xmlns="{MAIN_NS}">"#),
        &format!(r#"<worksheet xmlns="{MAIN_NS}" xmlns:r="{REL_NS}">"#),
    );
    let source = build_workbook_with(&sheet, |entries, _| {
        entries.push(EntrySpec::deflated(
            "xl/worksheets/_rels/sheet1.xml.rels",
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>"#,
        ));
        entries.push(EntrySpec::deflated(
            "xl/drawings/drawing1.xml",
            r#"<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:twoCellAnchor><xdr:from><xdr:col>2</xdr:col><xdr:row>4</xdr:row></xdr:from><xdr:to><xdr:col>5</xdr:col><xdr:row>10</xdr:row></xdr:to><xdr:graphicFrame><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></xdr:graphicFrame></xdr:twoCellAnchor></xdr:wsDr>"#,
        ));
        entries.push(EntrySpec::deflated(
            "xl/drawings/_rels/drawing1.xml.rels",
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/></Relationships>"#,
        ));
        entries.push(EntrySpec::deflated(
            "xl/charts/chart1.xml",
            r#"<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"/>"#,
        ));
    });

    let output = edit_output(&source, "Data", "A1", CellValue::Number(2.0));
    assert_eq!(
        inspect_workbook(&output.bytes, &Limits::default(), &NeverCancelled)
            .expect("two-cell chart anchor output remains valid")
            .sheets[0]
            .name,
        "Data"
    );
}
