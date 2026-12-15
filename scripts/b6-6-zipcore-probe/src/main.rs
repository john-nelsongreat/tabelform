use std::collections::HashSet;
use std::env;
use std::fs;
use std::io::{self, Cursor, Read};
use zipcore::{Archive, ZipWriter};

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
    let input = args.next().ok_or("usage: probe <input.xlsx> <output.xlsx>")?;
    let output = args.next().ok_or("missing output path")?;
    let bytes = fs::read(&input)?;
    tabelform_opc_preflight::validate(&bytes)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
    let mut source = Archive::new(Cursor::new(bytes))?;
    if source.len() > MAX_ENTRIES {
        return Err(format!("entry count exceeds {MAX_ENTRIES}").into());
    }

    let mut names = HashSet::with_capacity(source.len());
    let mut total = 0_u64;
    for index in 0..source.len() {
        let entry = &source.entries()[index];
        entry.safe_path()?;
        let normalized = entry.name().replace('\\', "/").to_ascii_lowercase();
        if !names.insert(normalized.clone()) {
            return Err(format!("duplicate normalized ZIP path: {normalized}").into());
        }
        let size = entry.uncompressed_size();
        if size > MAX_PART_BYTES {
            return Err(format!("part {} exceeds {MAX_PART_BYTES} bytes", entry.name()).into());
        }
        total = total.checked_add(size).ok_or("expanded size overflow")?;
        if total > MAX_TOTAL_BYTES {
            return Err(format!("archive expands beyond {MAX_TOTAL_BYTES} bytes").into());
        }
        let mut member = source.by_index(index)?;
        io::copy(&mut member, &mut io::sink())?;
    }

    let input_zip64 = source.is_zip64();
    let entry_count = source.len();
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()))?;
    for index in 0..entry_count {
        let entry = source.entries()[index].clone();
        let mut raw = source.raw_reader(index)?;
        writer.add_preserved(&entry, &mut raw)?;
    }
    let output_bytes = writer.finish()?.into_inner();

    let mut reopened = Archive::new(Cursor::new(output_bytes.clone()))?;
    if reopened.len() != entry_count {
        return Err("entry count changed after raw copy".into());
    }
    let mut payloads_exact = true;
    for index in 0..entry_count {
        let source_entry = source.entries()[index].clone();
        let output_entry = &reopened.entries()[index];
        if source_entry.name() != output_entry.name()
            || source_entry.crc32() != output_entry.crc32()
            || source_entry.compressed_size() != output_entry.compressed_size()
            || source_entry.uncompressed_size() != output_entry.uncompressed_size()
            || source_entry.method() != output_entry.method()
        {
            return Err(format!("entry metadata changed: {}", source_entry.name()).into());
        }
        let mut before = source.raw_reader(index)?;
        let mut after = reopened.raw_reader(index)?;
        if !readers_equal(&mut before, &mut after)? {
            payloads_exact = false;
            return Err(format!("compressed payload changed: {}", source_entry.name()).into());
        }
        let mut member = reopened.by_index(index)?;
        io::copy(&mut member, &mut io::sink())?;
    }
    if !payloads_exact {
        return Err("raw compressed payload copy was not exact".into());
    }
    fs::write(&output, &output_bytes)?;
    println!(
        "{{\"status\":\"pass\",\"inputZip64\":{},\"outputZip64\":{},\"entries\":{},\"expandedBytes\":{},\"inputBytes\":{},\"outputBytes\":{},\"compressedPayloadsByteExact\":true,\"allCrcsVerified\":true}}",
        input_zip64,
        reopened.is_zip64(),
        entry_count,
        total,
        fs::metadata(&input)?.len(),
        output_bytes.len()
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
