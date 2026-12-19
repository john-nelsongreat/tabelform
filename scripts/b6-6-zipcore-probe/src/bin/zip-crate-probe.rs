use std::collections::HashSet;
use std::env;
use std::fs;
use std::io::{self, Cursor, Read};
use zip::{ZipArchive, ZipWriter};

const MAX_ENTRIES: usize = 5_000;
const MAX_PART_BYTES: u64 = 128 * 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 512 * 1024 * 1024;

fn main() {
    if let Err(error) = run() {
        eprintln!("{error}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = env::args().skip(1);
    let input = args.next().ok_or("usage: zip-crate-probe <input.xlsx> <output.xlsx>")?;
    let output = args.next().ok_or("missing output path")?;
    let bytes = fs::read(&input)?;
    tabelform_opc_preflight::validate(&bytes)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
    let mut source = ZipArchive::new(Cursor::new(bytes))?;
    if source.len() > MAX_ENTRIES {
        return Err(format!("entry count exceeds {MAX_ENTRIES}").into());
    }
    if source.has_duplicate_names() {
        return Err("duplicate ZIP member names".into());
    }
    if source.has_overlapping_entries()? {
        return Err("overlapping ZIP records".into());
    }
    source.validate_header_consistency()?;

    let mut names = HashSet::with_capacity(source.len());
    let mut total = 0_u64;
    for index in 0..source.len() {
        let mut file = source.by_index(index)?;
        let name = file.name()?.into_owned();
        if file.enclosed_name().is_none() {
            return Err(format!("unsafe ZIP member path: {name}").into());
        }
        let normalized = name.replace('\\', "/").to_ascii_lowercase();
        if normalized.split('/').any(|part| part == ".." || part == ".") {
            return Err(format!("non-canonical ZIP member path: {name}").into());
        }
        if !names.insert(normalized.clone()) {
            return Err(format!("duplicate normalized ZIP path: {normalized}").into());
        }
        if file.size() > MAX_PART_BYTES {
            return Err(format!("part {name} exceeds {MAX_PART_BYTES} bytes").into());
        }
        total = total.checked_add(file.size()).ok_or("expanded size overflow")?;
        if total > MAX_TOTAL_BYTES {
            return Err(format!("archive expands beyond {MAX_TOTAL_BYTES} bytes").into());
        }
        io::copy(&mut file, &mut io::sink())?;
    }

    let archive_comment = source.comment().to_vec();
    let zip64_sector = source.raw_zip64_extensible_data_sector().map(|data| data.to_vec());
    let entry_count = source.len();
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    writer.set_raw_comment(archive_comment.clone().into_boxed_slice())?;
    if let Some(data) = zip64_sector.clone() {
        writer.set_raw_zip64_extensible_data_sector(data.into_boxed_slice());
    }
    for index in 0..entry_count {
        let file = source.by_index(index)?;
        writer.raw_copy_file(file)?;
    }
    let output_bytes = writer.finish()?.into_inner();

    let mut reopened = ZipArchive::new(Cursor::new(output_bytes.clone()))?;
    if reopened.len() != entry_count {
        return Err("entry count changed after raw copy".into());
    }
    if reopened.has_duplicate_names() || reopened.has_overlapping_entries()? {
        return Err("output contains duplicate or overlapping entries".into());
    }
    reopened.validate_header_consistency()?;
    if reopened.comment() != archive_comment.as_slice() {
        return Err("archive comment changed".into());
    }
    if reopened.raw_zip64_extensible_data_sector().map(|data| data.to_vec()) != zip64_sector {
        return Err("ZIP64 extensible data sector changed".into());
    }

    let mut extra_field_count = 0_usize;
    for index in 0..entry_count {
        let mut before = source.by_index(index)?;
        let mut after = reopened.by_index(index)?;
        if before.name_raw() != after.name_raw()
            || before.crc32() != after.crc32()
            || before.size() != after.size()
            || before.compressed_size() != after.compressed_size()
            || before.compression() != after.compression()
            || before.comment_raw() != after.comment_raw()
            || before.external_attributes() != after.external_attributes()
        {
            return Err(format!("entry metadata changed: {}", before.name()?).into());
        }
        let before_extras: Vec<String> = before.extra_data_fields().map(|field| format!("{field:?}")).collect();
        let after_extras: Vec<String> = after.extra_data_fields().map(|field| format!("{field:?}")).collect();
        if before_extras != after_extras {
            return Err(format!("extra fields changed: {}", before.name()?).into());
        }
        extra_field_count += before_extras.len();

        if !readers_equal(&mut before, &mut after)? {
            return Err(format!("uncompressed package part changed: {}", before.name()?).into());
        }
    }
    fs::write(&output, &output_bytes)?;
    println!(
        "{{\"status\":\"pass\",\"entries\":{},\"expandedBytes\":{},\"inputBytes\":{},\"outputBytes\":{},\"archiveCommentPreserved\":true,\"zip64ExtensibleDataPreserved\":{},\"extraFieldsPreserved\":{},\"allPayloadsAndCrcsVerified\":true}}",
        entry_count,
        total,
        fs::metadata(&input)?.len(),
        output_bytes.len(),
        zip64_sector.is_some(),
        extra_field_count
    );
    Ok(())
}

fn readers_equal(left: &mut impl Read, right: &mut impl Read) -> io::Result<bool> {
    let mut left_buffer = [0_u8; 64 * 1024];
    let mut right_buffer = [0_u8; 64 * 1024];
    loop {
        let left_count = left.read(&mut left_buffer)?;
        let right_count = right.read(&mut right_buffer)?;
        if left_count != right_count || left_buffer[..left_count] != right_buffer[..right_count] {
            return Ok(false);
        }
        if left_count == 0 {
            return Ok(true);
        }
    }
}
