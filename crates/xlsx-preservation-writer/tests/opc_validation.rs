mod common;

use common::{
    EntrySpec, build_workbook_with, local_record_bytes, minimal_sheet_xml, patch_content_types,
    remove_entry, replace_entry_data,
};
use tabelform_xlsx_preservation_writer::{
    CellValue, EditRequest, ErrorCode, Limits, NeverCancelled, edit_workbook_cell, inspect_workbook,
};

fn build(patch: impl FnOnce(&mut Vec<EntrySpec>)) -> Vec<u8> {
    build_workbook_with(&minimal_sheet_xml(), |entries, _options| patch(entries))
}

fn inspect_code(source: &[u8]) -> ErrorCode {
    inspect_workbook(source, &Limits::default(), &NeverCancelled)
        .expect_err("expected OPC refusal")
        .code()
}

#[test]
fn missing_or_malformed_package_parts_are_refused() {
    let source = build(|entries| remove_entry(entries, "[Content_Types].xml"));
    assert_eq!(inspect_code(&source), ErrorCode::OpcValidation);

    let source = build(|entries| remove_entry(entries, "_rels/.rels"));
    assert_eq!(inspect_code(&source), ErrorCode::OpcValidation);

    let source = build(|entries| remove_entry(entries, "xl/_rels/workbook.xml.rels"));
    assert_eq!(inspect_code(&source), ErrorCode::OpcValidation);

    let source = build(|entries| remove_entry(entries, "xl/workbook.xml"));
    assert_eq!(inspect_code(&source), ErrorCode::OpcValidation);

    let source = build(|entries| remove_entry(entries, "xl/worksheets/sheet1.xml"));
    assert_eq!(inspect_code(&source), ErrorCode::OpcValidation);

    let source = build(|entries| {
        entries.push(EntrySpec::deflated(
            "customXml/no-type.bin",
            b"opaque".to_vec(),
        ));
    });
    assert_eq!(inspect_code(&source), ErrorCode::OpcValidation);

    let source = build(|entries| {
        replace_entry_data(
            entries,
            "xl/workbook.xml",
            b"<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><sheets><sheet name=\"Data\" sheetId=\"1\" r:id=\"rId1\"/></sheets>".to_vec(),
        );
    });
    assert_eq!(inspect_code(&source), ErrorCode::XmlSyntax);

    let source = build(|entries| {
        entries.push(EntrySpec::deflated(
            "customXml/bad.xml",
            b"<!DOCTYPE x [<!ENTITY probe \"boom\">]><x>&probe;</x>".to_vec(),
        ));
    });
    assert_eq!(inspect_code(&source), ErrorCode::XmlSyntax);

    let source = build(|entries| {
        entries.push(EntrySpec::deflated(
            "customXml/entity.xml",
            b"<!DOCTYPE x [<!ENTITY probe SYSTEM \"file:///etc/passwd\">]><x>&probe;</x>".to_vec(),
        ));
    });
    assert_eq!(inspect_code(&source), ErrorCode::XmlSyntax);

    let source = build(|entries| {
        entries.push(EntrySpec::deflated(
            "xl/sharedStrings.xml",
            b"<sst xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><si><t>unterminated</si></sst>".to_vec(),
        ));
    });
    assert_eq!(inspect_code(&source), ErrorCode::XmlSyntax);

    let source = build(|entries| {
        patch_content_types(entries, |xml| {
            xml.replace(
                "</Types>",
                "<Override PartName=\"/xl/missing.xml\" ContentType=\"application/xml\"/></Types>",
            )
        });
    });
    assert_eq!(inspect_code(&source), ErrorCode::OpcValidation);

    let source = build(|entries| {
        patch_content_types(entries, |xml| {
            xml.replace(
                "<Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>",
                "<Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"application/xml\"/>",
            )
        });
    });
    assert_eq!(inspect_code(&source), ErrorCode::OpcValidation);

    let source = build(|entries| {
        patch_content_types(entries, |xml| xml.replace("</Types>", "<Unknown/></Types>"));
    });
    assert_eq!(inspect_code(&source), ErrorCode::OpcValidation);
}

#[test]
fn macro_active_content_and_wrong_content_types_are_refused() {
    let macro_workbook = build(|entries| {
        patch_content_types(entries, |xml| {
            xml.replace(
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
                "application/vnd.ms-excel.sheet.macroEnabled.main+xml",
            )
        });
    });
    assert_eq!(inspect_code(&macro_workbook), ErrorCode::OpcValidation);

    let plain_workbook = build(|entries| {
        patch_content_types(entries, |xml| {
            xml.replace(
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
                "application/xml",
            )
        });
    });
    assert_eq!(inspect_code(&plain_workbook), ErrorCode::OpcValidation);

    let wrong_sheet_type = build(|entries| {
        patch_content_types(entries, |xml| {
            xml.replace(
                "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml",
                "application/xml",
            )
        });
    });
    assert_eq!(inspect_code(&wrong_sheet_type), ErrorCode::OpcValidation);

    let vba_part = build(|entries| {
        patch_content_types(entries, |xml| {
            xml.replace(
                "</Types>",
                "<Default Extension=\"bin\" ContentType=\"application/octet-stream\"/></Types>",
            )
        });
        entries.push(EntrySpec::deflated("xl/vbaProject.bin", b"vba".to_vec()));
    });
    assert_eq!(inspect_code(&vba_part), ErrorCode::OpcValidation);

    let activex_part = build(|entries| {
        patch_content_types(entries, |xml| {
            xml.replace(
                "</Types>",
                "<Default Extension=\"bin\" ContentType=\"application/octet-stream\"/></Types>",
            )
        });
        entries.push(EntrySpec::deflated(
            "xl/activeX/activeX1.bin",
            b"activex".to_vec(),
        ));
    });
    assert_eq!(inspect_code(&activex_part), ErrorCode::OpcValidation);

    let activex_content_type = build(|entries| {
        entries.push(EntrySpec::deflated(
            "customXml/macro.xml",
            b"<macro/>".to_vec(),
        ));
        patch_content_types(entries, |xml| {
            xml.replace(
                "</Types>",
                "<Override PartName=\"/customXml/macro.xml\" ContentType=\"application/vnd.ms-office.vbaProject\"/></Types>",
            )
        });
    });
    assert_eq!(
        inspect_code(&activex_content_type),
        ErrorCode::OpcValidation
    );
}

#[test]
fn workbook_sheet_graph_is_validated() {
    let _workbook_template = |_inner: &str| -> Vec<EntrySpec> { Vec::new() };
    let _ = _workbook_template;

    let duplicate_sheet = build(|entries| {
        replace_entry_data(
            entries,
            "xl/workbook.xml",
            "<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets><sheet name=\"Data\" sheetId=\"1\" state=\"visible\" r:id=\"rId1\"/><sheet name=\"data\" sheetId=\"2\" state=\"visible\" r:id=\"rId1\"/></sheets></workbook>".as_bytes().to_vec(),
        );
    });
    assert_eq!(inspect_code(&duplicate_sheet), ErrorCode::OpcValidation);

    let invalid_sheet_name = build(|entries| {
        replace_entry_data(
            entries,
            "xl/workbook.xml",
            "<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets><sheet name=\"Bad/Name\" sheetId=\"1\" state=\"visible\" r:id=\"rId1\"/></sheets></workbook>".as_bytes().to_vec(),
        );
    });
    assert_eq!(inspect_code(&invalid_sheet_name), ErrorCode::OpcValidation);

    let all_hidden = build(|entries| {
        replace_entry_data(
            entries,
            "xl/workbook.xml",
            "<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets><sheet name=\"Data\" sheetId=\"1\" state=\"hidden\" r:id=\"rId1\"/></sheets></workbook>".as_bytes().to_vec(),
        );
    });
    assert_eq!(inspect_code(&all_hidden), ErrorCode::OpcValidation);

    let no_sheets = build(|entries| {
        replace_entry_data(
            entries,
            "xl/workbook.xml",
            "<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets/></workbook>".as_bytes().to_vec(),
        );
    });
    assert_eq!(inspect_code(&no_sheets), ErrorCode::OpcValidation);

    let bad_sheet_id = build(|entries| {
        replace_entry_data(
            entries,
            "xl/workbook.xml",
            "<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets><sheet name=\"Data\" sheetId=\"0\" state=\"visible\" r:id=\"rId1\"/></sheets></workbook>".as_bytes().to_vec(),
        );
    });
    assert_eq!(inspect_code(&bad_sheet_id), ErrorCode::OpcValidation);

    let missing_sheet_rel = build(|entries| {
        replace_entry_data(
            entries,
            "xl/_rels/workbook.xml.rels",
            "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"></Relationships>".as_bytes().to_vec(),
        );
    });
    assert_eq!(inspect_code(&missing_sheet_rel), ErrorCode::OpcValidation);

    let wrong_sheet_rel_type = build(|entries| {
        replace_entry_data(
            entries,
            "xl/_rels/workbook.xml.rels",
            "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/chartsheet\" Target=\"worksheets/sheet1.xml\"/></Relationships>".as_bytes().to_vec(),
        );
    });
    assert_eq!(
        inspect_code(&wrong_sheet_rel_type),
        ErrorCode::OpcValidation
    );

    let external_sheet_rel = build(|entries| {
        replace_entry_data(
            entries,
            "xl/_rels/workbook.xml.rels",
            "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\" TargetMode=\"External\"/></Relationships>".as_bytes().to_vec(),
        );
    });
    assert_eq!(inspect_code(&external_sheet_rel), ErrorCode::OpcValidation);

    let duplicate_rel_id = build(|entries| {
        replace_entry_data(
            entries,
            "xl/_rels/workbook.xml.rels",
            "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/></Relationships>".as_bytes().to_vec(),
        );
    });
    assert_eq!(inspect_code(&duplicate_rel_id), ErrorCode::OpcValidation);

    let two_office_documents = build(|entries| {
        replace_entry_data(
            entries,
            "_rels/.rels",
            "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>".as_bytes().to_vec(),
        );
    });
    assert_eq!(
        inspect_code(&two_office_documents),
        ErrorCode::OpcValidation
    );

    let external_office_document = build(|entries| {
        replace_entry_data(
            entries,
            "_rels/.rels",
            "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\" TargetMode=\"External\"/></Relationships>".as_bytes().to_vec(),
        );
    });
    assert_eq!(
        inspect_code(&external_office_document),
        ErrorCode::OpcValidation
    );

    let escaping_target = build(|entries| {
        replace_entry_data(
            entries,
            "_rels/.rels",
            "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"../outside.xml\"/></Relationships>".as_bytes().to_vec(),
        );
    });
    assert_eq!(inspect_code(&escaping_target), ErrorCode::OpcValidation);

    let missing_target = build(|entries| {
        replace_entry_data(
            entries,
            "_rels/.rels",
            "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/missing.xml\"/></Relationships>".as_bytes().to_vec(),
        );
    });
    assert_eq!(inspect_code(&missing_target), ErrorCode::OpcValidation);

    let orphan_rels = build(|entries| {
        entries.push(EntrySpec::deflated(
            "customXml/_rels/missing.xml.rels",
            "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"/>".as_bytes().to_vec(),
        ));
    });
    assert_eq!(inspect_code(&orphan_rels), ErrorCode::OpcValidation);
}

#[test]
fn opaque_parts_and_external_relationships_are_preserved_on_edit() {
    let source = build(|entries| {
        patch_content_types(entries, |xml| {
            xml.replace(
                "</Types>",
                "<Default Extension=\"png\" ContentType=\"image/png\"/><Override PartName=\"/xl/sharedStrings.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml\"/><Override PartName=\"/customXml/payload.bin\" ContentType=\"application/octet-stream\"/></Types>",
            )
        });
        entries.push(EntrySpec::deflated(
            "xl/styles.xml",
            b"<styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"/>"
                .to_vec(),
        ));
        entries.push(EntrySpec::deflated(
            "xl/sharedStrings.xml",
            b"<sst xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" count=\"1\" uniqueCount=\"1\"><si><t>Hello</t></si></sst>".to_vec(),
        ));
        entries.push(EntrySpec::deflated(
            "xl/drawings/drawing1.xml",
            b"<wsDr xmlns=\"http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing\"/>".to_vec(),
        ));
        entries.push(EntrySpec::deflated(
            "xl/tables/table1.xml",
            b"<table xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" id=\"1\" name=\"Table1\" displayName=\"Table1\" ref=\"A1:C3\"/>".to_vec(),
        ));
        entries.push(EntrySpec::stored(
            "xl/media/image1.png",
            b"\x89PNG\r\n\x1a\nnot-a-real-image".to_vec(),
        ));
        entries.push(EntrySpec::deflated(
            "customXml/item1.xml",
            b"<root><value>opaque</value></root>".to_vec(),
        ));
        entries.push(EntrySpec::stored(
            "customXml/payload.bin",
            vec![0_u8, 1, 2, 3, 255],
        ));
        entries.push(EntrySpec::deflated(
            "xl/worksheets/_rels/sheet1.xml.rels",
            b"<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink\" Target=\"https://example.invalid/never-fetched\" TargetMode=\"External\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing\" Target=\"../drawings/drawing1.xml\"/><Relationship Id=\"rId3\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/table\" Target=\"../tables/table1.xml\"/></Relationships>".to_vec(),
        ));
        replace_entry_data(
            entries,
            "xl/_rels/workbook.xml.rels",
            b"<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/><Relationship Id=\"rId3\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings\" Target=\"sharedStrings.xml\"/><Relationship Id=\"rId4\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/externalLink\" Target=\"https://example.invalid/external-link\" TargetMode=\"External\"/></Relationships>".to_vec(),
        );
    });
    let summary = inspect_workbook(&source, &Limits::default(), &NeverCancelled).unwrap();
    assert_eq!(summary.entries, 13);

    let request = EditRequest::new("Data", "B2", CellValue::Number(99.25));
    let output =
        edit_workbook_cell(&source, &request, &Limits::default(), &NeverCancelled).unwrap();
    assert_eq!(output.report.untouched_local_records_byte_identical, 12);
    assert_eq!(
        output
            .report
            .untouched_central_records_preserved_except_offsets,
        12
    );
    for name in [
        "xl/styles.xml",
        "xl/sharedStrings.xml",
        "xl/drawings/drawing1.xml",
        "xl/tables/table1.xml",
        "xl/media/image1.png",
        "customXml/item1.xml",
        "customXml/payload.bin",
        "xl/worksheets/_rels/sheet1.xml.rels",
        "xl/_rels/workbook.xml.rels",
        "customXml_should_not_exist",
    ] {
        if name == "customXml_should_not_exist" {
            continue;
        }
        assert_eq!(
            local_record_bytes(&source, name),
            local_record_bytes(&output.bytes, name),
            "opaque entry {name} changed"
        );
    }
    let reopened = inspect_workbook(&output.bytes, &Limits::default(), &NeverCancelled).unwrap();
    assert_eq!(reopened.entries, 13);
    assert_eq!(reopened.sheets[0].name, "Data");
}
