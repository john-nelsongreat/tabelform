mod common;

use common::{
    Descriptor, EntrySpec, ZipOptions, add_archive_eocd, build_workbook, build_workbook_with,
    build_zip, central_records, central_sizes_and_offset, crc32, extra_field, make_central_stored,
    make_local_stored, minimal_sheet_xml, mutate_central,
};
use tabelform_xlsx_preservation_writer::{
    CellValue, EditRequest, ErrorCode, Limits, NeverCancelled, edit_workbook_cell, inspect_workbook,
};

fn inspect_error(source: &[u8]) -> ErrorCode {
    inspect_workbook(source, &Limits::default(), &NeverCancelled)
        .expect_err("expected archive refusal")
        .code()
}

fn inspect_error_with(source: &[u8], limits: &Limits) -> ErrorCode {
    inspect_workbook(source, limits, &NeverCancelled)
        .expect_err("expected archive refusal")
        .code()
}

fn local_header_offset(bytes: &[u8], name: &str) -> usize {
    let records = central_records(bytes);
    let record = records.iter().find(|record| record.name == name).unwrap();
    let (_, _, offset) = central_sizes_and_offset(bytes, record);
    offset as usize
}

#[test]
fn truncated_and_corrupt_archives_are_refused() {
    assert_eq!(inspect_error(b""), ErrorCode::ZipSyntax);
    assert_eq!(inspect_error(b"PK\x03\x04"), ErrorCode::ZipSyntax);

    let valid = build_workbook(&minimal_sheet_xml());
    let mut truncated = valid.clone();
    truncated.truncate(valid.len() - 7);
    assert_eq!(inspect_error(&truncated), ErrorCode::ZipSyntax);

    let mut bad_central_len = valid.clone();
    mutate_central(&mut bad_central_len, "xl/workbook.xml", |record, _| {
        record[28..30].copy_from_slice(&0xFFFF_u16.to_le_bytes());
    });
    assert_eq!(inspect_error(&bad_central_len), ErrorCode::ZipSyntax);

    let mut bad_local_len = valid.clone();
    let local = local_header_offset(&valid, "xl/workbook.xml");
    bad_local_len[local + 26..local + 28].copy_from_slice(&0xFFFF_u16.to_le_bytes());
    assert_eq!(inspect_error(&bad_local_len), ErrorCode::ZipSyntax);

    let mut bad_signature = valid.clone();
    mutate_central(&mut bad_signature, "xl/workbook.xml", |record, _| {
        record[0] = 0;
    });
    assert_eq!(inspect_error(&bad_signature), ErrorCode::ZipSyntax);

    let mut extra_entry = valid.clone();
    let eocd = extra_entry
        .windows(4)
        .rposition(|window| window == 0x0605_4B50_u32.to_le_bytes())
        .unwrap();
    let count = u16::from_le_bytes(extra_entry[eocd + 10..eocd + 12].try_into().unwrap());
    extra_entry[eocd + 10..eocd + 12].copy_from_slice(&(count + 1).to_le_bytes());
    assert_eq!(inspect_error(&extra_entry), ErrorCode::ZipSyntax);

    let mut bad_cd_size = valid.clone();
    let cd_size = u32::from_le_bytes(bad_cd_size[eocd + 12..eocd + 16].try_into().unwrap());
    bad_cd_size[eocd + 12..eocd + 16].copy_from_slice(&(cd_size - 1).to_le_bytes());
    assert_eq!(inspect_error(&bad_cd_size), ErrorCode::ZipSyntax);
}

#[test]
fn crc_and_size_mismatches_are_refused() {
    let source = build_workbook_with(&minimal_sheet_xml(), |entries, _options| {
        entries.push(EntrySpec::stored(
            "customXml/stored.xml",
            b"<stored/>".to_vec(),
        ));
        entries.push(EntrySpec::deflated("customXml/repeat.xml", {
            let mut state = 0x1234_5678_u32;
            (0..9000)
                .map(|_| {
                    state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                    (state >> 24) as u8
                })
                .collect::<Vec<u8>>()
        }));
    });

    // Stored entry with matching local/central but incorrect CRC-32.
    let mut bad_crc = source.clone();
    let wrong_crc = crc32(b"<stored/>") ^ 0x1234_5678;
    let local = local_header_offset(&source, "customXml/stored.xml");
    bad_crc[local + 14..local + 18].copy_from_slice(&wrong_crc.to_le_bytes());
    mutate_central(&mut bad_crc, "customXml/stored.xml", |record, _| {
        record[16..20].copy_from_slice(&wrong_crc.to_le_bytes());
    });
    assert_eq!(inspect_error(&bad_crc), ErrorCode::CrcMismatch);

    // Stored entry with compressed and uncompressed sizes disagreeing.
    let mut stored_size = source.clone();
    let uncompressed = 9_u32;
    stored_size[local + 22..local + 26].copy_from_slice(&(uncompressed + 1).to_le_bytes());
    mutate_central(&mut stored_size, "customXml/stored.xml", |record, _| {
        record[24..28].copy_from_slice(&(uncompressed + 1).to_le_bytes());
    });
    assert_eq!(inspect_error(&stored_size), ErrorCode::SizeMismatch);

    // Deflate stream that expands beyond its declared size (local and central agree).
    for declared in [8_u32, 200_000_u32] {
        let mut bad_size = source.clone();
        let local = local_header_offset(&source, "customXml/repeat.xml");
        bad_size[local + 22..local + 26].copy_from_slice(&declared.to_le_bytes());
        mutate_central(&mut bad_size, "customXml/repeat.xml", |record, _| {
            record[24..28].copy_from_slice(&declared.to_le_bytes());
        });
        assert_eq!(inspect_error(&bad_size), ErrorCode::SizeMismatch);
    }

    // Corrupt deflate payload without changing headers.
    let mut bad_payload = source.clone();
    let local = local_header_offset(&source, "customXml/repeat.xml");
    let name_len =
        u16::from_le_bytes(bad_payload[local + 26..local + 28].try_into().unwrap()) as usize;
    let extra_len =
        u16::from_le_bytes(bad_payload[local + 28..local + 30].try_into().unwrap()) as usize;
    let data_start = local + 30 + name_len + extra_len;
    bad_payload[data_start + 2] ^= 0xFF;
    let code = inspect_error(&bad_payload);
    assert!(
        matches!(
            code,
            ErrorCode::ZipSyntax | ErrorCode::CrcMismatch | ErrorCode::SizeMismatch
        ),
        "unexpected error for corrupt payload: {code:?}"
    );
}

#[test]
fn local_central_mismatches_and_unsupported_zip_features_are_refused() {
    let valid = build_workbook(&minimal_sheet_xml());

    let mut crc_mismatch = valid.clone();
    mutate_central(&mut crc_mismatch, "xl/workbook.xml", |record, _| {
        record[16] ^= 0xFF;
    });
    assert_eq!(
        inspect_error(&crc_mismatch),
        ErrorCode::LocalCentralMismatch
    );

    let mut name_mismatch = valid.clone();
    let local = local_header_offset(&valid, "xl/workbook.xml");
    let name_start = local + 30;
    name_mismatch[name_start] = b'X';
    assert_eq!(
        inspect_error(&name_mismatch),
        ErrorCode::LocalCentralMismatch
    );

    let mut flag_mismatch = valid.clone();
    let local = local_header_offset(&valid, "xl/workbook.xml");
    flag_mismatch[local + 6..local + 8].copy_from_slice(&0x0000_u16.to_le_bytes());
    assert_eq!(
        inspect_error(&flag_mismatch),
        ErrorCode::LocalCentralMismatch
    );

    let mut unsupported = valid.clone();
    mutate_central(&mut unsupported, "xl/workbook.xml", |record, _| {
        record[10..12].copy_from_slice(&12_u16.to_le_bytes());
    });
    assert_eq!(
        inspect_error(&unsupported),
        ErrorCode::UnsupportedCompression
    );

    let mut aes_method = valid.clone();
    mutate_central(&mut aes_method, "xl/workbook.xml", |record, _| {
        record[10..12].copy_from_slice(&99_u16.to_le_bytes());
    });
    assert_eq!(inspect_error(&aes_method), ErrorCode::Encryption);

    let mut encrypted = valid.clone();
    mutate_central(&mut encrypted, "xl/workbook.xml", |record, _| {
        record[8..10].copy_from_slice(&0x0001_u16.to_le_bytes());
    });
    assert_eq!(inspect_error(&encrypted), ErrorCode::Encryption);

    let aes_extra = build_workbook_with(&minimal_sheet_xml(), |entries, _options| {
        let entry = entries
            .iter_mut()
            .find(|entry| entry.name == "xl/workbook.xml")
            .unwrap();
        entry.central_extra = extra_field(
            0x9901,
            b"AE\x01\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00",
        );
    });
    assert_eq!(inspect_error(&aes_extra), ErrorCode::Encryption);
}

#[test]
fn duplicate_names_and_unsafe_paths_are_refused() {
    let duplicate = build_workbook_with(&minimal_sheet_xml(), |entries, _options| {
        entries.push(EntrySpec::deflated(
            "customXml/opaque.xml",
            b"<a/>".to_vec(),
        ));
        entries.push(EntrySpec::deflated(
            "customXml/opaque.xml",
            b"<b/>".to_vec(),
        ));
    });
    assert_eq!(inspect_error(&duplicate), ErrorCode::DuplicateEntry);

    let case_duplicate = build_workbook_with(&minimal_sheet_xml(), |entries, _options| {
        entries.push(EntrySpec::deflated("xl/WorkBook.xml", b"<x/>".to_vec()));
    });
    assert_eq!(inspect_error(&case_duplicate), ErrorCode::DuplicateEntry);

    let normalized_duplicate = build_workbook_with(&minimal_sheet_xml(), |entries, _options| {
        entries.push(EntrySpec::deflated("customXml/a%20b.xml", b"<a/>".to_vec()));
        entries.push(EntrySpec::deflated("customXml/a b.xml", b"<b/>".to_vec()));
    });
    assert_eq!(
        inspect_error(&normalized_duplicate),
        ErrorCode::DuplicateEntry
    );

    for bad_name in [
        "../escape.xml",
        "/absolute.xml",
        "customXml\\backslash.xml",
        "customXml//double.xml",
        "customXml/./dot.xml",
        "customXml/%2e%2e/encoded.xml",
        "customXml/dir/",
        "customXml/colon:name.xml",
    ] {
        let unsafe_archive = build_workbook_with(&minimal_sheet_xml(), |entries, _options| {
            entries.push(EntrySpec::deflated(bad_name, b"<x/>".to_vec()));
        });
        assert_eq!(
            inspect_error(&unsafe_archive),
            ErrorCode::UnsafePath,
            "path {bad_name:?}"
        );
    }
}

#[test]
fn malformed_extra_fields_and_zip64_records_are_refused() {
    let malformed_central_extra = build_workbook_with(&minimal_sheet_xml(), |entries, _options| {
        entries.push(
            EntrySpec::deflated("customXml/bad-extra.xml", b"<x/>".to_vec())
                .central_extra(vec![0xFE, 0xCA, 0x05, 0x00, 0x01]),
        );
    });
    assert_eq!(
        inspect_error(&malformed_central_extra),
        ErrorCode::ExtraField
    );

    let malformed_local_extra = build_workbook_with(&minimal_sheet_xml(), |entries, _options| {
        entries.push(
            EntrySpec::deflated("customXml/bad-local-extra.xml", b"<x/>".to_vec())
                .local_extra(vec![0x34, 0x12]),
        );
    });
    assert_eq!(inspect_error(&malformed_local_extra), ErrorCode::ExtraField);

    let duplicate_zip64_extra = build_workbook_with(&minimal_sheet_xml(), |entries, _options| {
        entries.push(
            EntrySpec::deflated("customXml/dup-zip64.xml", b"<x/>".to_vec())
                .central_extra([extra_field(0x0001, &[]), extra_field(0x0001, &[])].concat()),
        );
    });
    assert_eq!(inspect_error(&duplicate_zip64_extra), ErrorCode::ExtraField);

    let wrong_zip64_len = build_workbook_with(&minimal_sheet_xml(), |entries, _options| {
        entries.push(
            EntrySpec::deflated("customXml/bad-zip64.xml", b"<x/>".to_vec())
                .central_extra(extra_field(0x0001, &[0_u8; 8])),
        );
    });
    assert_eq!(inspect_error(&wrong_zip64_len), ErrorCode::ExtraField);

    let mut sentinel_without_extra = build_workbook(&minimal_sheet_xml());
    mutate_central(&mut sentinel_without_extra, "_rels/.rels", |record, _| {
        record[20..24].copy_from_slice(&0xFFFF_FFFF_u32.to_le_bytes());
    });
    assert_eq!(inspect_error(&sentinel_without_extra), ErrorCode::Zip64);

    let zip64 = build_zip(
        &common::base_entries(&minimal_sheet_xml()),
        &ZipOptions {
            zip64_eocd: true,
            zip64_eocd_sentinels: true,
            zip64_extensible: vec![1, 2, 3, 4],
            ..ZipOptions::default()
        },
    );
    let eocd = zip64
        .windows(4)
        .rposition(|window| window == 0x0605_4B50_u32.to_le_bytes())
        .unwrap();
    let locator = eocd - 20;
    let zip64_offset =
        u64::from_le_bytes(zip64[locator + 8..locator + 16].try_into().unwrap()) as usize;

    let mut bad_locator = zip64.clone();
    bad_locator[locator + 8..locator + 16].copy_from_slice(&0_u64.to_le_bytes());
    assert_eq!(inspect_error(&bad_locator), ErrorCode::Zip64);

    let mut short_zip64_record = zip64.clone();
    short_zip64_record[zip64_offset + 4..zip64_offset + 12].copy_from_slice(&40_u64.to_le_bytes());
    assert_eq!(inspect_error(&short_zip64_record), ErrorCode::Zip64);

    let mut multi_disk_locator = zip64.clone();
    multi_disk_locator[locator + 16..locator + 20].copy_from_slice(&2_u32.to_le_bytes());
    assert_eq!(inspect_error(&multi_disk_locator), ErrorCode::Zip64);

    let mut missing_locator = zip64.clone();
    missing_locator.drain(locator..eocd);
    assert_eq!(inspect_error(&missing_locator), ErrorCode::Zip64);

    let mut detached_locator = zip64.clone();
    detached_locator.insert(locator, 0_u8);
    assert_eq!(inspect_error(&detached_locator), ErrorCode::Zip64);

    let mut mismatch_entries = zip64.clone();
    mismatch_entries[zip64_offset + 32..zip64_offset + 40].copy_from_slice(&6_u64.to_le_bytes());
    assert_eq!(inspect_error(&mismatch_entries), ErrorCode::Zip64);

    let mut disk_field = build_workbook(&minimal_sheet_xml());
    let eocd = disk_field
        .windows(4)
        .rposition(|window| window == 0x0605_4B50_u32.to_le_bytes())
        .unwrap();
    disk_field[eocd + 4..eocd + 6].copy_from_slice(&1_u16.to_le_bytes());
    assert_eq!(inspect_error(&disk_field), ErrorCode::ZipSyntax);

    let mut entry_disk = build_workbook(&minimal_sheet_xml());
    mutate_central(&mut entry_disk, "xl/workbook.xml", |record, _| {
        record[34..36].copy_from_slice(&1_u16.to_le_bytes());
    });
    assert_eq!(inspect_error(&entry_disk), ErrorCode::ZipSyntax);

    let flood_comment = build_workbook_with(&minimal_sheet_xml(), |_entries, options| {
        options.archive_comment = [b"PK\x05\x06".as_slice(), b"012345678901234567890"].concat();
    });
    assert_eq!(inspect_error(&flood_comment), ErrorCode::ZipSyntax);
}

#[test]
fn malformed_data_descriptor_is_refused() {
    let source = build_workbook_with(&minimal_sheet_xml(), |entries, _options| {
        let entry = entries
            .iter_mut()
            .find(|entry| entry.name == "_rels/.rels")
            .unwrap();
        entry.descriptor = Some(Descriptor::Signed32);
    });
    let records = central_records(&source);
    let record = records
        .iter()
        .find(|record| record.name == "_rels/.rels")
        .unwrap();
    let (_, compressed, offset) = central_sizes_and_offset(&source, record);
    let local = offset as usize;
    let name_len = u16::from_le_bytes(source[local + 26..local + 28].try_into().unwrap()) as usize;
    let extra_len = u16::from_le_bytes(source[local + 28..local + 30].try_into().unwrap()) as usize;
    let descriptor_start = local + 30 + name_len + extra_len + compressed as usize;
    assert_eq!(
        &source[descriptor_start..descriptor_start + 4],
        &0x0807_4B50_u32.to_le_bytes()
    );
    let mut bad = source.clone();
    bad[descriptor_start + 4] ^= 0xFF; // corrupt descriptor CRC, leaving central unchanged
    assert_eq!(inspect_error(&bad), ErrorCode::LocalCentralMismatch);
}

#[test]
fn overlap_and_gap_archives_are_refused() {
    // Entry "a.txt" is Stored and its payload bytes are themselves a complete local
    // record for "b.txt". Both records parse individually, but their byte ranges overlap.
    let b_local = make_local_stored("b.txt", b"B");
    let a_local = make_local_stored("a.txt", &b_local);
    let b_offset = (30 + "a.txt".len()) as u32;
    assert_eq!(
        &a_local[b_offset as usize..b_offset as usize + 4],
        b"PK\x03\x04"
    );
    let central_a = make_central_stored("a.txt", 0, &b_local);
    let central_b = make_central_stored("b.txt", b_offset, b"B");
    let central_size = (central_a.len() + central_b.len()) as u32;
    let mut overlap = Vec::new();
    overlap.extend_from_slice(&a_local);
    let cd_offset = overlap.len() as u32;
    overlap.extend_from_slice(&central_a);
    overlap.extend_from_slice(&central_b);
    let overlap = add_archive_eocd(overlap, cd_offset, central_size, 2);
    assert_eq!(inspect_error(&overlap), ErrorCode::Overlap);

    let local = make_local_stored("a.txt", b"A");
    let central = make_central_stored("a.txt", 0, b"A");
    let mut gap = Vec::new();
    gap.extend_from_slice(&local);
    let cd_offset = (gap.len() + 1) as u32;
    gap.push(0);
    gap.extend_from_slice(&central);
    let gap = add_archive_eocd(gap, cd_offset, central.len() as u32, 1);
    assert_eq!(inspect_error(&gap), ErrorCode::ZipSyntax);
}

#[test]
fn resource_limits_are_enforced_with_checked_arithmetic() {
    let source = build_workbook(&minimal_sheet_xml());

    let limits = Limits {
        max_input_bytes: source.len() as u64 - 1,
        ..Limits::default()
    };
    assert_eq!(
        inspect_error_with(&source, &limits),
        ErrorCode::InputTooLarge
    );

    let limits = Limits {
        max_entries: 4,
        ..Limits::default()
    };
    assert_eq!(
        inspect_error_with(&source, &limits),
        ErrorCode::LimitExceeded
    );

    let limits = Limits {
        max_central_directory_bytes: 10,
        ..Limits::default()
    };
    assert_eq!(
        inspect_error_with(&source, &limits),
        ErrorCode::LimitExceeded
    );

    let limits = Limits {
        max_part_expanded_bytes: 10,
        ..Limits::default()
    };
    assert_eq!(
        inspect_error_with(&source, &limits),
        ErrorCode::LimitExceeded
    );

    let limits = Limits {
        max_total_expanded_bytes: 100,
        ..Limits::default()
    };
    assert_eq!(
        inspect_error_with(&source, &limits),
        ErrorCode::LimitExceeded
    );

    let limits = Limits {
        max_compression_ratio: 1,
        ..Limits::default()
    };
    assert_eq!(
        inspect_error_with(&source, &limits),
        ErrorCode::LimitExceeded
    );

    let bomb = build_workbook_with(&minimal_sheet_xml(), |entries, _options| {
        entries.push(EntrySpec::deflated(
            "customXml/bomb.xml",
            vec![b'0'; 300_000],
        ));
    });
    assert_eq!(inspect_error(&bomb), ErrorCode::LimitExceeded);

    let request = EditRequest::new("Data", "B2", CellValue::Text("x".to_owned()));
    let limits = Limits {
        max_output_bytes: 50,
        ..Limits::default()
    };
    assert_eq!(
        edit_workbook_cell(&source, &request, &limits, &NeverCancelled)
            .unwrap_err()
            .code(),
        ErrorCode::OutputTooLarge
    );
}
