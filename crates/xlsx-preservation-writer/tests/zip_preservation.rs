mod common;

use std::cell::Cell;
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use common::{
    Descriptor, EntrySpec, ZipOptions, base_entries, build_workbook, build_workbook_with,
    build_zip, central_extra_for, central_records, central_sizes_and_offset, extra_field,
    local_extra_for, local_record_bytes, minimal_sheet_xml, read_entry_bytes, unicode_path_extra,
};
use tabelform_xlsx_preservation_writer::{
    AtomicCancellation, CellValue, EditRequest, ErrorCode, Limits, NeverCancelled,
    edit_workbook_cell, edit_workbook_cell_file, inspect_workbook,
};

fn edit_b2(source: &[u8]) -> tabelform_xlsx_preservation_writer::EditOutput {
    let request = EditRequest::new("Data", "B2", CellValue::Text("updated value".to_owned()));
    edit_workbook_cell(source, &request, &Limits::default(), &NeverCancelled).expect("edit B2")
}

fn find_eocd(bytes: &[u8]) -> usize {
    bytes
        .windows(4)
        .rposition(|window| window == 0x0605_4B50_u32.to_le_bytes())
        .expect("EOCD")
}

fn temp_dir(label: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!(
        "tabelform-preservation-{label}-{}-{nanos}",
        std::process::id()
    ));
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn zip32_edit_preserves_untouched_records_and_outside_bytes() {
    let source = build_workbook(&minimal_sheet_xml());
    let original_source = source.clone();
    let summary = inspect_workbook(&source, &Limits::default(), &NeverCancelled).unwrap();
    assert_eq!(summary.entries, 5);
    assert!(!summary.zip64);
    assert_eq!(summary.workbook_part, "xl/workbook.xml");
    assert_eq!(summary.sheets.len(), 1);
    assert_eq!(summary.sheets[0].name, "Data");
    assert_eq!(summary.sheets[0].part, "xl/worksheets/sheet1.xml");

    let output = edit_b2(&source);
    assert_eq!(source, original_source, "source bytes must stay immutable");
    assert_eq!(output.report.source_entries, 5);
    assert_eq!(output.report.output_entries, 5);
    assert!(!output.report.source_zip64);
    assert!(!output.report.output_zip64);
    assert!(output.report.archive_comment_preserved);
    assert_eq!(output.report.untouched_local_records_byte_identical, 4);
    assert_eq!(
        output
            .report
            .untouched_central_records_preserved_except_offsets,
        4
    );
    assert!(output.report.edited_worksheet_outside_cell_byte_identical);
    assert_eq!(output.report.value_kind, "text");

    let edited_part = "xl/worksheets/sheet1.xml";
    let source_records = central_records(&source);
    let output_records = central_records(&output.bytes);
    assert_eq!(source_records.len(), output_records.len());
    for (before, after) in source_records.iter().zip(output_records.iter()) {
        assert_eq!(before.name, after.name);
        if before.name == edited_part {
            continue;
        }
        assert_eq!(
            local_record_bytes(&source, &before.name),
            local_record_bytes(&output.bytes, &after.name),
            "untouched local record {} changed",
            before.name
        );
    }

    let source_sheet = read_entry_bytes(&source, edited_part);
    let output_sheet = read_entry_bytes(&output.bytes, edited_part);
    let old_cell = br#"<c r="B2"><v>2</v></c>"#;
    let start = source_sheet
        .windows(old_cell.len())
        .position(|window| window == old_cell)
        .unwrap();
    let new_cell =
        br#"<c r="B2" t="inlineStr"><is><t xml:space="preserve">updated value</t></is></c>"#;
    assert_eq!(&output_sheet[..start], &source_sheet[..start]);
    assert_eq!(
        &output_sheet[start + new_cell.len()..],
        &source_sheet[start + old_cell.len()..]
    );

    // The changed entry is emitted as Stored and the other entries still round-trip.
    let changed_record = output_records
        .iter()
        .find(|record| record.name == edited_part)
        .unwrap();
    let local = common::local_header_offset(&output.bytes, edited_part);
    assert_eq!(
        u16::from_le_bytes(output.bytes[local + 8..local + 10].try_into().unwrap()),
        0
    );
    let name_len =
        u16::from_le_bytes(output.bytes[local + 26..local + 28].try_into().unwrap()) as usize;
    let extra_len =
        u16::from_le_bytes(output.bytes[local + 28..local + 30].try_into().unwrap()) as usize;
    assert_eq!(name_len, edited_part.len());
    assert_eq!(extra_len, 0);
    let data_start = local + 30 + name_len + extra_len;
    assert_eq!(
        u32::from_le_bytes(output.bytes[local + 14..local + 18].try_into().unwrap()),
        common::crc32(&output_sheet)
    );
    assert_eq!(
        u32::from_le_bytes(output.bytes[local + 18..local + 22].try_into().unwrap()) as usize,
        output_sheet.len()
    );
    assert_eq!(
        u32::from_le_bytes(output.bytes[local + 22..local + 26].try_into().unwrap()) as usize,
        output_sheet.len()
    );
    assert_eq!(
        &output.bytes[data_start..data_start + output_sheet.len()],
        output_sheet.as_slice()
    );
    assert_eq!(
        local_record_bytes(&output.bytes, edited_part),
        output.bytes[local..data_start + output_sheet.len()]
    );
    let (uncompressed, compressed, _) = central_sizes_and_offset(&output.bytes, changed_record);
    assert_eq!(uncompressed as usize, output_sheet.len());
    assert_eq!(compressed as usize, output_sheet.len());
}

#[test]
fn zip64_eocd_extensible_sector_sentinels_comments_and_extras_are_preserved() {
    let ext = vec![0x11, 0x22, 0x33, 0x44, 0x55, 0x66];
    let archive_comment = b"archive comment preserved exactly".to_vec();
    let source = build_workbook_with(&minimal_sheet_xml(), |entries, options| {
        options.zip64_eocd = true;
        options.zip64_eocd_sentinels = true;
        options.zip64_extensible = ext.clone();
        options.archive_comment = archive_comment.clone();
        for entry in entries.iter_mut() {
            let marker = entry.name.as_bytes();
            entry.local_extra = [
                extra_field(0xFECA, b"local-only"),
                extra_field(0xCAFE, marker),
            ]
            .concat();
            entry.central_extra = [
                extra_field(0xFECA, b"central-only"),
                extra_field(0xCAFE, marker),
            ]
            .concat();
            entry.comment = format!("comment:{}", entry.name).into_bytes();
            if entry.name == "xl/worksheets/sheet1.xml" || entry.name == "xl/workbook.xml" {
                entry.zip64_entry = true;
            }
        }
    });
    let summary = inspect_workbook(&source, &Limits::default(), &NeverCancelled).unwrap();
    assert!(summary.zip64);
    assert!(summary.archive_comment_present);
    assert_eq!(summary.archive_comment_len, archive_comment.len());

    let output = edit_b2(&source);
    assert!(output.report.source_zip64);
    assert!(output.report.output_zip64);
    assert!(output.report.archive_comment_preserved);
    assert_eq!(output.report.untouched_local_records_byte_identical, 4);

    let reopened = inspect_workbook(&output.bytes, &Limits::default(), &NeverCancelled).unwrap();
    assert!(reopened.zip64);
    assert_eq!(reopened.archive_comment_len, archive_comment.len());
    let eocd = find_eocd(&output.bytes);
    assert_eq!(eocd + 22 + archive_comment.len(), output.bytes.len());
    assert_eq!(&output.bytes[eocd + 22..], archive_comment.as_slice());
    // ZIP64 sentinel style is retained in the standard EOCD.
    assert_eq!(
        u16::from_le_bytes(output.bytes[eocd + 8..eocd + 10].try_into().unwrap()),
        0xFFFF
    );
    assert_eq!(
        u16::from_le_bytes(output.bytes[eocd + 10..eocd + 12].try_into().unwrap()),
        0xFFFF
    );
    assert_eq!(
        u32::from_le_bytes(output.bytes[eocd + 12..eocd + 16].try_into().unwrap()),
        0xFFFF_FFFF
    );
    assert_eq!(
        u32::from_le_bytes(output.bytes[eocd + 16..eocd + 20].try_into().unwrap()),
        0xFFFF_FFFF
    );
    let locator = eocd - 20;
    assert_eq!(
        &output.bytes[locator..locator + 4],
        &0x0706_4B50_u32.to_le_bytes()
    );
    let zip64_offset =
        u64::from_le_bytes(output.bytes[locator + 8..locator + 16].try_into().unwrap()) as usize;
    assert_eq!(
        &output.bytes[zip64_offset..zip64_offset + 4],
        &0x0606_4B50_u32.to_le_bytes()
    );
    let record_size = u64::from_le_bytes(
        output.bytes[zip64_offset + 4..zip64_offset + 12]
            .try_into()
            .unwrap(),
    );
    assert_eq!(record_size as usize, 44 + ext.len());
    assert_eq!(
        &output.bytes[zip64_offset + 56..zip64_offset + 56 + ext.len()],
        ext.as_slice()
    );

    // Every entry keeps its per-entry comment, its independent local/central extras,
    // and its ZIP64 sentinel routing.
    for name in central_records(&source)
        .iter()
        .map(|record| record.name.clone())
    {
        let source_local_extra = local_extra_for(&source, &name);
        let output_local_extra = local_extra_for(&output.bytes, &name);
        if name == "xl/worksheets/sheet1.xml" {
            // ZIP64 size slots are rewritten; everything else in local extra is byte-identical.
            assert_eq!(output_local_extra.len(), source_local_extra.len());
            let source_local_fields = common::parse_extra_fields(&source_local_extra);
            let output_local_fields = common::parse_extra_fields(&output_local_extra);
            let source_local_ids: Vec<u16> =
                source_local_fields.iter().map(|(id, _)| *id).collect();
            let output_local_ids: Vec<u16> =
                output_local_fields.iter().map(|(id, _)| *id).collect();
            assert_eq!(source_local_ids, output_local_ids);
            assert!(
                output_local_fields
                    .iter()
                    .any(|(id, data)| *id == 0xCAFE && *data == name.as_bytes())
            );
            assert!(
                output_local_fields
                    .iter()
                    .any(|(id, data)| *id == 0xFECA && *data == b"local-only")
            );
            let updated_len = read_entry_bytes(&output.bytes, &name).len() as u64;
            for ((source_id, source_data), (output_id, output_data)) in
                source_local_fields.iter().zip(output_local_fields.iter())
            {
                assert_eq!(source_id, output_id);
                if *source_id == 0x0001 {
                    assert_eq!(source_data.len(), 16);
                    assert_eq!(output_data.len(), 16);
                    assert_eq!(
                        u64::from_le_bytes(output_data[..8].try_into().unwrap()),
                        updated_len
                    );
                    assert_eq!(
                        u64::from_le_bytes(output_data[8..16].try_into().unwrap()),
                        updated_len
                    );
                } else {
                    assert_eq!(source_data, output_data);
                }
            }
            let source_central_extra = central_extra_for(&source, &name);
            let output_central_extra = central_extra_for(&output.bytes, &name);
            assert_eq!(source_central_extra.len(), output_central_extra.len());
            let source_central_fields = common::parse_extra_fields(&source_central_extra);
            let output_central_fields = common::parse_extra_fields(&output_central_extra);
            let source_central_ids: Vec<u16> =
                source_central_fields.iter().map(|(id, _)| *id).collect();
            let output_central_ids: Vec<u16> =
                output_central_fields.iter().map(|(id, _)| *id).collect();
            assert_eq!(source_central_ids, output_central_ids);
            assert!(
                output_central_fields
                    .iter()
                    .any(|(id, data)| *id == 0xCAFE && *data == name.as_bytes())
            );
            assert!(
                output_central_fields
                    .iter()
                    .any(|(id, data)| *id == 0xFECA && *data == b"central-only")
            );
            let central = central_records(&output.bytes)
                .into_iter()
                .find(|record| record.name == name)
                .unwrap();
            // The unchanged fields match byte for byte; ZIP64 data slots hold the new sizes.
            for ((source_id, source_data), (output_id, output_data)) in source_central_fields
                .iter()
                .zip(output_central_fields.iter())
            {
                assert_eq!(source_id, output_id);
                if *source_id == 0x0001 {
                    assert_eq!(source_data.len(), 24);
                    assert_eq!(output_data.len(), 24);
                    assert_eq!(
                        u64::from_le_bytes(output_data[..8].try_into().unwrap()),
                        updated_len
                    );
                    assert_eq!(
                        u64::from_le_bytes(output_data[8..16].try_into().unwrap()),
                        updated_len
                    );
                } else {
                    assert_eq!(source_data, output_data);
                }
            }
            // All size and offset sentinels remain; ZIP64 extra slot values changed in place.
            assert_eq!(
                u32::from_le_bytes(
                    output.bytes[central.offset + 20..central.offset + 24]
                        .try_into()
                        .unwrap()
                ),
                0xFFFF_FFFF
            );
            assert_eq!(
                u32::from_le_bytes(
                    output.bytes[central.offset + 24..central.offset + 28]
                        .try_into()
                        .unwrap()
                ),
                0xFFFF_FFFF
            );
            assert_eq!(
                u32::from_le_bytes(
                    output.bytes[central.offset + 42..central.offset + 46]
                        .try_into()
                        .unwrap()
                ),
                0xFFFF_FFFF
            );
        } else {
            assert_eq!(output_local_extra, source_local_extra, "local extra {name}");
            let source_central_extra = central_extra_for(&source, &name);
            let output_central_extra = central_extra_for(&output.bytes, &name);
            if name == "xl/workbook.xml" {
                // The ZIP64 offset slot moves to the new local-record offset; every
                // other field and byte in the independent central extra is retained.
                assert_eq!(source_central_extra.len(), output_central_extra.len());
                let source_fields = common::parse_extra_fields(&source_central_extra);
                let output_fields = common::parse_extra_fields(&output_central_extra);
                let source_ids: Vec<u16> = source_fields.iter().map(|(id, _)| *id).collect();
                let output_ids: Vec<u16> = output_fields.iter().map(|(id, _)| *id).collect();
                assert_eq!(source_ids, output_ids);
                assert!(
                    output_fields
                        .iter()
                        .any(|(id, data)| *id == 0xCAFE && *data == name.as_bytes())
                );
                assert!(
                    output_fields
                        .iter()
                        .any(|(id, data)| *id == 0xFECA && *data == b"central-only")
                );
                for ((source_id, source_data), (output_id, output_data)) in
                    source_fields.iter().zip(output_fields.iter())
                {
                    assert_eq!(source_id, output_id);
                    if *source_id == 0x0001 {
                        assert_eq!(&source_data[..16], &output_data[..16]);
                        assert_eq!(source_data.len(), 24);
                        assert_eq!(output_data.len(), 24);
                    } else {
                        assert_eq!(source_data, output_data);
                    }
                }
            } else {
                assert_eq!(
                    output_central_extra, source_central_extra,
                    "central extra {name}"
                );
            }
        }
        let output_central = central_records(&output.bytes)
            .into_iter()
            .find(|record| record.name == name)
            .unwrap();
        let expected_comment = format!("comment:{name}");
        assert_eq!(
            u16::from_le_bytes(
                output.bytes[output_central.offset + 32..output_central.offset + 34]
                    .try_into()
                    .unwrap()
            ) as usize,
            expected_comment.len()
        );
        assert_eq!(
            &output.bytes[output_central.comment_offset
                ..output_central.comment_offset + expected_comment.len()],
            expected_comment.as_bytes()
        );
        if name != "xl/worksheets/sheet1.xml" {
            assert_eq!(
                local_record_bytes(&source, &name),
                local_record_bytes(&output.bytes, &name),
                "untouched local record {name}"
            );
        }
    }
}

#[test]
fn zip64_eocd_without_sentinels_is_preserved_and_not_downgraded() {
    let source = build_workbook_with(&minimal_sheet_xml(), |_entries, options| {
        options.zip64_eocd = true;
        options.zip64_eocd_sentinels = false;
        options.zip64_extensible = vec![0xAA, 0xBB, 0xCC];
    });
    let output = edit_b2(&source);
    assert!(output.report.source_zip64);
    assert!(output.report.output_zip64);
    let reopened = inspect_workbook(&output.bytes, &Limits::default(), &NeverCancelled).unwrap();
    assert!(reopened.zip64);
    let eocd = find_eocd(&output.bytes);
    assert_eq!(
        u16::from_le_bytes(output.bytes[eocd + 10..eocd + 12].try_into().unwrap()),
        5
    );
    assert_ne!(
        u16::from_le_bytes(output.bytes[eocd + 10..eocd + 12].try_into().unwrap()),
        0xFFFF
    );
    let locator = eocd - 20;
    assert_eq!(
        &output.bytes[locator..locator + 4],
        &0x0706_4B50_u32.to_le_bytes()
    );
}

#[test]
fn signed_and_unsigned_data_descriptors_are_accepted_preserved_and_cleared_when_edited() {
    let source = build_workbook_with(&minimal_sheet_xml(), |entries, _options| {
        for entry in entries.iter_mut() {
            match entry.name.as_str() {
                "_rels/.rels" => entry.descriptor = Some(Descriptor::Signed32),
                "xl/workbook.xml" => entry.descriptor = Some(Descriptor::Unsigned32),
                "xl/_rels/workbook.xml.rels" => entry.descriptor = Some(Descriptor::Signed64),
                "xl/worksheets/sheet1.xml" => entry.descriptor = Some(Descriptor::Signed32),
                _ => {}
            }
            entry
                .local_extra
                .extend_from_slice(&extra_field(0xFECA, b"local-descriptor-marker"));
            entry
                .central_extra
                .extend_from_slice(&extra_field(0xFECA, b"central-descriptor-marker"));
        }
        entries.push(
            EntrySpec::deflated("customXml/opaque.xml", b"<opaque/>".to_vec())
                .descriptor(Descriptor::Unsigned64)
                .local_extra(extra_field(0xFECA, b"opaque-local"))
                .central_extra(extra_field(0xFECA, b"opaque-central"))
                .comment(b"opaque comment".to_vec()),
        );
    });
    let summary = inspect_workbook(&source, &Limits::default(), &NeverCancelled).unwrap();
    assert_eq!(summary.entries, 6);

    let request = EditRequest::new("Data", "B2", CellValue::Boolean(true));
    let output =
        edit_workbook_cell(&source, &request, &Limits::default(), &NeverCancelled).unwrap();
    assert_eq!(output.report.untouched_local_records_byte_identical, 5);
    let edited_part = "xl/worksheets/sheet1.xml";
    for name in [
        "[Content_Types].xml",
        "_rels/.rels",
        "xl/workbook.xml",
        "xl/_rels/workbook.xml.rels",
        "customXml/opaque.xml",
    ] {
        assert_eq!(
            local_record_bytes(&source, name),
            local_record_bytes(&output.bytes, name),
            "descriptor local record {name} changed"
        );
    }
    // The edited entry no longer has a descriptor flag; its local header CRC/sizes are materialized.
    let output_records = central_records(&output.bytes);
    let changed = output_records
        .iter()
        .find(|record| record.name == edited_part)
        .unwrap();
    let local = common::local_header_offset(&output.bytes, edited_part);
    let flags = u16::from_le_bytes(output.bytes[local + 6..local + 8].try_into().unwrap());
    assert_eq!(flags & 0x0008, 0);
    assert_eq!(flags, 0x0800);
    let method = u16::from_le_bytes(output.bytes[local + 8..local + 10].try_into().unwrap());
    assert_eq!(method, 0);
    let central_flags = u16::from_le_bytes(
        output.bytes[changed.offset + 8..changed.offset + 10]
            .try_into()
            .unwrap(),
    );
    assert_eq!(central_flags, 0x0800);
    let payload = read_entry_bytes(&output.bytes, edited_part);
    let extra_len =
        u16::from_le_bytes(output.bytes[local + 28..local + 30].try_into().unwrap()) as usize;
    let name_len =
        u16::from_le_bytes(output.bytes[local + 26..local + 28].try_into().unwrap()) as usize;
    let cd_start = output_records
        .iter()
        .map(|record| record.offset)
        .min()
        .unwrap();
    let local_end = local + 30 + name_len + extra_len + payload.len();
    assert!(local_end <= cd_start);
    assert_eq!(
        &output.bytes[local + 30 + name_len + extra_len..local_end],
        payload.as_slice()
    );
    assert_eq!(
        local_record_bytes(&output.bytes, edited_part),
        output.bytes[local..local_end]
    );
    assert_eq!(&output.bytes[local_end..local_end + 4], b"PK\x03\x04");
    let source_central_extra = central_extra_for(&source, edited_part);
    let output_central_extra = central_extra_for(&output.bytes, edited_part);
    assert_eq!(source_central_extra, output_central_extra);
    let output_local_extra = local_extra_for(&output.bytes, edited_part);
    assert_eq!(output_local_extra, local_extra_for(&source, edited_part));
}

#[test]
fn unicode_path_variants_and_utf8_names_are_preserved_or_refused() {
    let name = "customXml/café.xml";
    let unicode_extra = unicode_path_extra(name, name);
    let marker = extra_field(0xCAFE, b"extra-marker");
    let valid = build_workbook_with(&minimal_sheet_xml(), |entries, options| {
        options.archive_comment = b"unicode archive comment".to_vec();
        entries.push(
            EntrySpec::deflated(name, b"<cafe/>".to_vec())
                .local_extra([unicode_extra.clone(), marker.clone()].concat())
                .central_extra([marker.clone(), unicode_extra.clone()].concat())
                .comment(b"unicode entry comment".to_vec()),
        );
    });
    let output = edit_b2(&valid);
    assert_eq!(
        local_record_bytes(&valid, name),
        local_record_bytes(&output.bytes, name)
    );
    assert_eq!(
        local_extra_for(&valid, name),
        local_extra_for(&output.bytes, name)
    );
    assert_eq!(
        central_extra_for(&valid, name),
        central_extra_for(&output.bytes, name)
    );

    let mismatch = build_workbook_with(&minimal_sheet_xml(), |entries, _options| {
        entries.push(
            EntrySpec::deflated(name, b"<cafe/>".to_vec())
                .local_extra(unicode_path_extra(name, "customXml/other.xml"))
                .central_extra(unicode_path_extra(name, "customXml/other.xml")),
        );
    });
    assert_eq!(
        inspect_workbook(&mismatch, &Limits::default(), &NeverCancelled)
            .unwrap_err()
            .code(),
        ErrorCode::UnicodePathMismatch
    );

    let bad_version = build_workbook_with(&minimal_sheet_xml(), |entries, _options| {
        let mut field_data = Vec::new();
        field_data.push(2);
        field_data.extend_from_slice(&common::crc32(name.as_bytes()).to_le_bytes());
        field_data.extend_from_slice(name.as_bytes());
        entries.push(
            EntrySpec::deflated(name, b"<cafe/>".to_vec())
                .central_extra(extra_field(0x7075, &field_data)),
        );
    });
    assert_eq!(
        inspect_workbook(&bad_version, &Limits::default(), &NeverCancelled)
            .unwrap_err()
            .code(),
        ErrorCode::UnicodePathMismatch
    );

    let truncated = build_workbook_with(&minimal_sheet_xml(), |entries, _options| {
        entries.push(
            EntrySpec::deflated("customXml/truncated.xml", b"<x/>".to_vec())
                .central_extra(extra_field(0x7075, &[1, 0, 0])),
        );
    });
    assert_eq!(
        inspect_workbook(&truncated, &Limits::default(), &NeverCancelled)
            .unwrap_err()
            .code(),
        ErrorCode::ExtraField
    );

    let no_utf8 = build_workbook_with(&minimal_sheet_xml(), |entries, _options| {
        let mut entry = EntrySpec::deflated(name, b"<cafe/>".to_vec());
        entry.flags = 0;
        entries.push(entry);
    });
    assert_eq!(
        inspect_workbook(&no_utf8, &Limits::default(), &NeverCancelled)
            .unwrap_err()
            .code(),
        ErrorCode::UnsafePath
    );
}

#[test]
fn cancellation_and_staging_failures_discard_output() {
    let source = build_workbook(&minimal_sheet_xml());
    let request = EditRequest::new("Data", "B2", CellValue::Number(123.5));
    let limits = Limits::default();

    let cancelled = AtomicCancellation::new();
    cancelled.cancel();
    assert!(
        inspect_workbook(&source, &limits, &cancelled)
            .unwrap_err()
            .is_cancelled()
    );
    assert!(
        edit_workbook_cell(&source, &request, &limits, &cancelled)
            .unwrap_err()
            .is_cancelled()
    );

    let dir = temp_dir("staging");
    let source_path = dir.join("source.xlsx");
    fs::write(&source_path, &source).unwrap();
    let output_path = dir.join("output.xlsx");

    // Refusal must not create output or leave staging files behind.
    let formula_request = EditRequest::new("Data", "C1", CellValue::Number(1.0));
    let error = edit_workbook_cell_file(
        &source_path,
        &output_path,
        &formula_request,
        &limits,
        &NeverCancelled,
    )
    .unwrap_err();
    assert_eq!(error.code(), ErrorCode::FormulaCell);
    assert!(!output_path.exists());
    assert_eq!(fs::read(&source_path).unwrap(), source);

    // Existing output paths are never overwritten.
    fs::write(&output_path, b"keep-me").unwrap();
    let error = edit_workbook_cell_file(
        &source_path,
        &output_path,
        &request,
        &limits,
        &NeverCancelled,
    )
    .unwrap_err();
    assert_eq!(error.code(), ErrorCode::InvalidArgument);
    assert_eq!(fs::read(&output_path).unwrap(), b"keep-me");
    fs::remove_file(&output_path).unwrap();

    let count = Cell::new(0_usize);
    let counting = || {
        count.set(count.get() + 1);
        false
    };
    let report =
        edit_workbook_cell_file(&source_path, &output_path, &request, &limits, &counting).unwrap();
    assert_eq!(report.edited_cell, "B2");
    assert!(output_path.exists());
    let total_checks = count.get();
    assert!(total_checks > 10);
    assert_eq!(fs::read(&source_path).unwrap(), source);
    let leftover = fs::read_dir(&dir)
        .unwrap()
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| name.starts_with(".tabelform-preservation-stage-"))
        .count();
    assert_eq!(leftover, 0);
    fs::remove_file(&output_path).unwrap();

    // Count the checks performed by the in-memory edit, then cancel on the first
    // staged file write loop check so a stage file has been created and must be removed.
    let base_count = Cell::new(0_usize);
    let base_cancel = || {
        base_count.set(base_count.get() + 1);
        false
    };
    edit_workbook_cell(&source, &request, &limits, &base_cancel).unwrap();
    let staging_budget = 2 + base_count.get();
    let checks = Cell::new(0_usize);
    let cancel_during_staging = || {
        let current = checks.get();
        checks.set(current + 1);
        current >= staging_budget
    };
    let error = edit_workbook_cell_file(
        &source_path,
        &output_path,
        &request,
        &limits,
        &cancel_during_staging,
    )
    .unwrap_err();
    assert!(error.is_cancelled(), "unexpected error: {error}");
    assert!(!output_path.exists());
    let leftovers: Vec<String> = fs::read_dir(&dir)
        .unwrap()
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| name.starts_with(".tabelform-preservation-stage-"))
        .collect();
    assert!(leftovers.is_empty(), "leftover staged files: {leftovers:?}");
    assert_eq!(fs::read(&source_path).unwrap(), source);

    let missing_parent = dir.join("missing-subdir").join("output.xlsx");
    let error = edit_workbook_cell_file(
        &source_path,
        &missing_parent,
        &request,
        &limits,
        &NeverCancelled,
    )
    .unwrap_err();
    assert_eq!(error.code(), ErrorCode::Staging);
    assert!(!missing_parent.exists());

    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn raw_archive_helpers_are_consistent_with_zip64_parser() {
    // Sanity-check the test harness's ZIP64 writer before relying on it in security tests.
    let entries = base_entries(&minimal_sheet_xml());
    let archive = build_zip(
        &entries,
        &ZipOptions {
            zip64_eocd: true,
            zip64_extensible: vec![9, 8, 7],
            archive_comment: b"ok".to_vec(),
            ..ZipOptions::default()
        },
    );
    let summary = inspect_workbook(&archive, &Limits::default(), &NeverCancelled).unwrap();
    assert!(summary.zip64);
    assert_eq!(summary.entries, 5);
    assert!(summary.expanded_bytes > 0);
}
