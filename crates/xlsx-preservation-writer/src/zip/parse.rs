use std::collections::HashSet;
use std::io::Read;

use flate2::bufread::DeflateDecoder;

use super::extra::{parse_extra_fields, parse_zip64_values, validate_unicode_path};
use super::{
    CENTRAL_SIGNATURE, CentralEntry, DATA_DESCRIPTOR_SIGNATURE, EOCD_SIGNATURE, EocdInfo,
    EocdStyle, LOCAL_SIGNATURE, LocalRecord, ParsedArchive, ZIP64_EOCD_SIGNATURE,
    ZIP64_LOCATOR_SIGNATURE, Zip64End, canonical_part_name, read_u16, read_u32, read_u64,
};
use crate::cancel::{Cancellation, check_cancel};
use crate::crc32::{Crc32, crc32};
use crate::error::{ErrorCode, PreservationError, Result, err};
use crate::limits::Limits;

fn has_signature(bytes: &[u8], offset: usize, signature: u32) -> bool {
    bytes
        .get(offset..offset.saturating_add(4))
        .is_some_and(|slice| slice == signature.to_le_bytes())
}

pub(crate) fn parse_and_validate<'a>(
    source: &'a [u8],
    limits: &Limits,
    cancel: &dyn Cancellation,
) -> Result<ParsedArchive<'a>> {
    limits.check_input(source.len(), cancel)?;
    let eocd = parse_eocd(source)?;
    let (entries_count, cd_size, cd_offset, cd_limit) = match &eocd.zip64 {
        Some(zip64) => {
            let entries = zip64.entries;
            let cd_end = zip64.cd_offset.checked_add(zip64.cd_size).ok_or_else(|| {
                PreservationError::new(ErrorCode::Zip64, "ZIP64 central directory range overflow")
            })?;
            if cd_end != zip64.offset as u64 {
                return err(
                    ErrorCode::Zip64,
                    "ZIP64 central directory does not end at its ZIP64 EOCD record",
                );
            }
            (entries, zip64.cd_size, zip64.cd_offset, zip64.offset as u64)
        }
        None => {
            let cd_size = u64::from(read_u32(source, eocd.offset + 12)?);
            let cd_offset = u64::from(read_u32(source, eocd.offset + 16)?);
            let cd_end = cd_offset.checked_add(cd_size).ok_or_else(|| {
                PreservationError::new(ErrorCode::ZipSyntax, "central-directory range overflow")
            })?;
            if cd_end != eocd.offset as u64 {
                return err(
                    ErrorCode::ZipSyntax,
                    "central directory does not end at the EOCD record",
                );
            }
            let entries = u64::from(read_u16(source, eocd.offset + 10)?);
            (entries, cd_size, cd_offset, eocd.offset as u64)
        }
    };

    if entries_count > limits.max_entries as u64 {
        return err(
            ErrorCode::LimitExceeded,
            format!(
                "ZIP contains {entries_count} entries; limit is {}",
                limits.max_entries
            ),
        );
    }
    if cd_size > limits.max_central_directory_bytes {
        return err(
            ErrorCode::LimitExceeded,
            format!(
                "central directory is {cd_size} bytes; limit is {} bytes",
                limits.max_central_directory_bytes
            ),
        );
    }
    let cd_offset_usize = usize::try_from(cd_offset).map_err(|_| {
        PreservationError::new(ErrorCode::ZipSyntax, "central-directory offset overflow")
    })?;
    let cd_size_usize = usize::try_from(cd_size).map_err(|_| {
        PreservationError::new(ErrorCode::ZipSyntax, "central-directory size overflow")
    })?;
    let cd_end = cd_offset_usize.checked_add(cd_size_usize).ok_or_else(|| {
        PreservationError::new(ErrorCode::ZipSyntax, "central-directory end overflow")
    })?;
    if cd_end > source.len() || cd_end as u64 > cd_limit {
        return err(
            ErrorCode::ZipSyntax,
            "central directory extends beyond its end record",
        );
    }

    let entries_len = usize::try_from(entries_count).map_err(|_| {
        PreservationError::new(
            ErrorCode::LimitExceeded,
            "entry count does not fit in memory",
        )
    })?;
    let mut entries = Vec::with_capacity(entries_len.min(1024));
    let mut seen_names = HashSet::with_capacity(entries_len.min(1024));
    let mut total_declared = 0_u64;
    let mut pos = cd_offset_usize;

    for index in 0..entries_len {
        if index % 256 == 0 {
            check_cancel(cancel)?;
        }
        if pos.checked_add(46).is_none_or(|end| end > cd_end) {
            return err(
                ErrorCode::ZipSyntax,
                "truncated central-directory entry header",
            );
        }
        if !has_signature(source, pos, CENTRAL_SIGNATURE) {
            return err(
                ErrorCode::ZipSyntax,
                "invalid central-directory entry signature",
            );
        }
        let flags = read_u16(source, pos + 8)?;
        let method = read_u16(source, pos + 10)?;
        let directory_crc = read_u32(source, pos + 16)?;
        let fixed_compressed_size = read_u32(source, pos + 20)?;
        let fixed_uncompressed_size = read_u32(source, pos + 24)?;
        let name_len = usize::from(read_u16(source, pos + 28)?);
        let extra_len = usize::from(read_u16(source, pos + 30)?);
        let comment_len = usize::from(read_u16(source, pos + 32)?);
        let disk_start_fixed = read_u16(source, pos + 34)?;
        let fixed_local_offset = read_u32(source, pos + 42)?;

        let name_start = pos + 46;
        let name_end = name_start.checked_add(name_len).ok_or_else(|| {
            PreservationError::new(ErrorCode::ZipSyntax, "central name range overflow")
        })?;
        let extra_end = name_end.checked_add(extra_len).ok_or_else(|| {
            PreservationError::new(ErrorCode::ZipSyntax, "central extra range overflow")
        })?;
        let next = extra_end.checked_add(comment_len).ok_or_else(|| {
            PreservationError::new(ErrorCode::ZipSyntax, "central comment range overflow")
        })?;
        if next > cd_end {
            return err(ErrorCode::ZipSyntax, "truncated central-directory entry");
        }
        let name = &source[name_start..name_end];
        let extra = &source[name_end..extra_end];
        if flags & (0x0001 | 0x0040 | 0x2000) != 0 {
            return err(
                ErrorCode::Encryption,
                "encrypted ZIP entries are not supported",
            );
        }
        if flags & !0x080E != 0 {
            return err(
                ErrorCode::ZipSyntax,
                format!(
                    "unsupported ZIP general-purpose flag bits 0x{:04x}",
                    flags & !0x080E
                ),
            );
        }
        if method != 0 && method != 8 {
            if method == 99 {
                return err(
                    ErrorCode::Encryption,
                    "AES-encrypted ZIP entries are not supported",
                );
            }
            return err(
                ErrorCode::UnsupportedCompression,
                format!("unsupported ZIP compression method {method}"),
            );
        }
        for field in parse_extra_fields(extra)? {
            if field.id == 0x9901 {
                return err(
                    ErrorCode::Encryption,
                    "AES ZIP extra field is not supported",
                );
            }
        }
        if flags & 0x0008 != 0 && method == 0 {
            // Stored entries may carry a data descriptor; the flag remains supported.
        }
        let utf8 = flags & 0x0800 != 0;
        if !utf8 && name.iter().any(|byte| !byte.is_ascii()) {
            return err(
                ErrorCode::UnsafePath,
                "non-ASCII ZIP entry name without the UTF-8 flag is not supported",
            );
        }
        let name_str = std::str::from_utf8(name)
            .map_err(|_| {
                PreservationError::new(ErrorCode::UnsafePath, "ZIP entry name is not valid UTF-8")
            })?
            .to_owned();
        let context = format!("central directory entry {name_str:?}");
        validate_unicode_path(extra, &name_str, &context)?;

        let expect_uncompressed = fixed_uncompressed_size == 0xFFFF_FFFF;
        let expect_compressed = fixed_compressed_size == 0xFFFF_FFFF;
        let expect_offset = fixed_local_offset == 0xFFFF_FFFF;
        let expect_disk = disk_start_fixed == 0xFFFF;
        let zip64_values = parse_zip64_values(
            extra,
            expect_uncompressed,
            expect_compressed,
            expect_offset,
            expect_disk,
            &context,
        )?;
        let uncompressed_size = zip64_values
            .uncompressed
            .unwrap_or(u64::from(fixed_uncompressed_size));
        let compressed_size = zip64_values
            .compressed
            .unwrap_or(u64::from(fixed_compressed_size));
        let local_header_offset = zip64_values.offset.unwrap_or(u64::from(fixed_local_offset));
        let disk_start = zip64_values.disk.unwrap_or(u32::from(disk_start_fixed));
        if disk_start != 0 {
            return err(
                ErrorCode::ZipSyntax,
                "multi-disk ZIP entries are not supported",
            );
        }
        if method == 0 && compressed_size != uncompressed_size {
            return err(
                ErrorCode::SizeMismatch,
                format!(
                    "stored entry {name_str:?} has compressed size {compressed_size} and uncompressed size {uncompressed_size}"
                ),
            );
        }
        if uncompressed_size > limits.max_part_expanded_bytes {
            return err(
                ErrorCode::LimitExceeded,
                format!(
                    "entry {name_str:?} declares {uncompressed_size} expanded bytes; limit is {} bytes",
                    limits.max_part_expanded_bytes
                ),
            );
        }
        if compressed_size == 0 {
            if uncompressed_size > 0 {
                return err(
                    ErrorCode::LimitExceeded,
                    format!(
                        "entry {name_str:?} has nonzero expanded size with zero compressed size"
                    ),
                );
            }
        } else if compressed_size
            .checked_mul(limits.max_compression_ratio)
            .is_none_or(|limit| uncompressed_size > limit)
        {
            return err(
                ErrorCode::LimitExceeded,
                format!(
                    "entry {name_str:?} exceeds compression ratio limit {}:1 ({uncompressed_size}/{compressed_size})",
                    limits.max_compression_ratio
                ),
            );
        }
        total_declared = total_declared
            .checked_add(uncompressed_size)
            .ok_or_else(|| {
                PreservationError::new(ErrorCode::LimitExceeded, "expanded byte count overflow")
            })?;
        if total_declared > limits.max_total_expanded_bytes {
            return err(
                ErrorCode::LimitExceeded,
                format!(
                    "archive declares {total_declared} expanded bytes; limit is {} bytes",
                    limits.max_total_expanded_bytes
                ),
            );
        }

        let canonical_name = canonical_part_name(&name_str, &context)?;
        if !seen_names.insert(canonical_name.clone()) {
            return err(
                ErrorCode::DuplicateEntry,
                format!("duplicate or normalized-duplicate ZIP entry path: {canonical_name}"),
            );
        }

        let expect = LocalExpectations {
            flags,
            method,
            crc32: directory_crc,
            compressed_size,
            uncompressed_size,
            name: name.to_vec(),
            name_str: name_str.clone(),
            local_header_offset,
        };
        let local = parse_local_record(source, &expect)?;

        entries.push(CentralEntry {
            index,
            record_offset: pos,
            record_len: next - pos,
            flags,
            method,
            crc32: directory_crc,
            fixed_compressed_size,
            fixed_uncompressed_size,
            fixed_local_offset,
            compressed_size,
            uncompressed_size,
            name: name.to_vec(),
            name_str,
            canonical_name,
            zip64: zip64_values.layout,
            local,
        });
        pos = next;
    }
    if pos != cd_end {
        return err(
            ErrorCode::ZipSyntax,
            "central-directory size does not match its entries",
        );
    }

    validate_record_layout(&entries, cd_offset_usize)?;
    validate_expanded_content(source, &entries, limits, cancel)?;

    Ok(ParsedArchive {
        source,
        eocd,
        entries,
        total_expanded: total_declared,
    })
}

pub(crate) fn expand_entry(
    archive: &ParsedArchive<'_>,
    entry: &CentralEntry,
    limits: &Limits,
    cancel: &dyn Cancellation,
) -> Result<Vec<u8>> {
    check_cancel(cancel)?;
    if entry.uncompressed_size > limits.max_part_expanded_bytes {
        return err(
            ErrorCode::LimitExceeded,
            format!(
                "entry {:?} expands beyond the {} byte part limit",
                entry.name_str, limits.max_part_expanded_bytes
            ),
        );
    }
    let capacity = usize::try_from(entry.uncompressed_size).map_err(|_| {
        PreservationError::new(ErrorCode::LimitExceeded, "part size does not fit in memory")
    })?;
    let compressed = &archive.source[entry.local.data_start..entry.local.data_end];
    let mut expanded = Vec::with_capacity(capacity);
    match entry.method {
        0 => {
            if compressed.len() as u64 != entry.uncompressed_size {
                return err(
                    ErrorCode::SizeMismatch,
                    "stored entry payload length mismatch",
                );
            }
            expanded.extend_from_slice(compressed);
        }
        8 => {
            let mut decoder = DeflateDecoder::new(compressed);
            let mut crc = Crc32::new();
            let mut buffer = [0_u8; 64 * 1024];
            loop {
                check_cancel(cancel)?;
                let count = decoder.read(&mut buffer).map_err(|error| {
                    PreservationError::new(
                        ErrorCode::ZipSyntax,
                        format!(
                            "deflate stream for {:?} is invalid: {error}",
                            entry.name_str
                        ),
                    )
                })?;
                if count == 0 {
                    break;
                }
                if expanded
                    .len()
                    .checked_add(count)
                    .is_none_or(|next| next as u64 > entry.uncompressed_size)
                {
                    return err(
                        ErrorCode::SizeMismatch,
                        format!(
                            "entry {:?} expands beyond its declared size",
                            entry.name_str
                        ),
                    );
                }
                crc.update(&buffer[..count]);
                expanded.extend_from_slice(&buffer[..count]);
            }
            if expanded.len() as u64 != entry.uncompressed_size {
                return err(ErrorCode::SizeMismatch, "entry expansion size mismatch");
            }
            if decoder.total_in() != entry.compressed_size {
                return err(ErrorCode::SizeMismatch, "deflate stream has trailing bytes");
            }
            if crc.finalize() != entry.crc32 {
                return err(ErrorCode::CrcMismatch, "entry CRC-32 mismatch on expansion");
            }
        }
        _ => unreachable!("compression method validated during archive parsing"),
    }
    check_cancel(cancel)?;
    Ok(expanded)
}

fn parse_eocd(source: &[u8]) -> Result<EocdInfo> {
    if source.len() < 22 {
        return err(
            ErrorCode::ZipSyntax,
            "ZIP is too short to contain an EOCD record",
        );
    }
    let minimum = source.len().saturating_sub(22 + 65_535);
    let mut eocd_pos = None;
    for pos in (minimum..=source.len() - 22).rev() {
        if has_signature(source, pos, EOCD_SIGNATURE) {
            let comment_len = usize::from(read_u16(source, pos + 20)?);
            if pos + 22 + comment_len == source.len() {
                eocd_pos = Some(pos);
                break;
            }
        }
    }
    let eocd_pos = eocd_pos
        .ok_or_else(|| PreservationError::new(ErrorCode::ZipSyntax, "EOCD record not found"))?;
    let disk = read_u16(source, eocd_pos + 4)?;
    let cd_disk = read_u16(source, eocd_pos + 6)?;
    if disk != 0 || cd_disk != 0 {
        return err(
            ErrorCode::ZipSyntax,
            "multi-disk ZIP archives are not supported",
        );
    }
    let entries_disk_16 = read_u16(source, eocd_pos + 8)?;
    let entries_total_16 = read_u16(source, eocd_pos + 10)?;
    let cd_size_32 = read_u32(source, eocd_pos + 12)?;
    let cd_offset_32 = read_u32(source, eocd_pos + 16)?;
    let comment_start = eocd_pos + 22;
    let comment = source[comment_start..source.len()].to_vec();
    for signature in [
        EOCD_SIGNATURE,
        ZIP64_LOCATOR_SIGNATURE,
        ZIP64_EOCD_SIGNATURE,
    ] {
        if comment
            .windows(4)
            .any(|window| window == signature.to_le_bytes())
        {
            return err(
                ErrorCode::ZipSyntax,
                "archive comment contains a structural ZIP signature",
            );
        }
    }

    let locator_pos = eocd_pos
        .checked_sub(20)
        .filter(|&pos| has_signature(source, pos, ZIP64_LOCATOR_SIGNATURE));
    if let Some(locator_pos) = locator_pos {
        let zip64_disk = read_u32(source, locator_pos + 4)?;
        let zip64_offset = read_u64(source, locator_pos + 8)?;
        let total_disks = read_u32(source, locator_pos + 16)?;
        if zip64_disk != 0 || total_disks != 1 {
            return err(
                ErrorCode::Zip64,
                "multi-disk ZIP64 archives are not supported",
            );
        }
        let zip64_offset_usize = usize::try_from(zip64_offset)
            .map_err(|_| PreservationError::new(ErrorCode::Zip64, "ZIP64 EOCD offset overflow"))?;
        if zip64_offset_usize > locator_pos
            || !has_signature(source, zip64_offset_usize, ZIP64_EOCD_SIGNATURE)
        {
            return err(ErrorCode::Zip64, "invalid ZIP64 EOCD record location");
        }
        let record_size = read_u64(source, zip64_offset_usize + 4)?;
        if record_size < 44 {
            return err(
                ErrorCode::Zip64,
                "ZIP64 EOCD record is shorter than 44 bytes",
            );
        }
        let record_size_usize = usize::try_from(record_size)
            .map_err(|_| PreservationError::new(ErrorCode::Zip64, "ZIP64 EOCD size overflow"))?;
        let record_end = zip64_offset_usize
            .checked_add(12)
            .and_then(|value| value.checked_add(record_size_usize))
            .ok_or_else(|| PreservationError::new(ErrorCode::Zip64, "ZIP64 EOCD end overflow"))?;
        if record_end != locator_pos {
            return err(
                ErrorCode::Zip64,
                "ZIP64 EOCD record is not immediately followed by its locator",
            );
        }
        let version_made_by = read_u16(source, zip64_offset_usize + 12)?;
        let version_needed = read_u16(source, zip64_offset_usize + 14)?;
        let z64_disk = read_u32(source, zip64_offset_usize + 16)?;
        let z64_cd_disk = read_u32(source, zip64_offset_usize + 20)?;
        let entries_disk = read_u64(source, zip64_offset_usize + 24)?;
        let entries_total = read_u64(source, zip64_offset_usize + 32)?;
        let cd_size = read_u64(source, zip64_offset_usize + 40)?;
        let cd_offset = read_u64(source, zip64_offset_usize + 48)?;
        if z64_disk != 0 || z64_cd_disk != 0 || entries_disk != entries_total {
            return err(
                ErrorCode::Zip64,
                "multi-disk ZIP64 archives are not supported",
            );
        }
        if entries_total_16 != 0xFFFF && u64::from(entries_total_16) != entries_total {
            return err(
                ErrorCode::Zip64,
                "EOCD and ZIP64 EOCD entry totals disagree",
            );
        }
        if entries_disk_16 != 0xFFFF && u64::from(entries_disk_16) != entries_disk {
            return err(
                ErrorCode::Zip64,
                "EOCD and ZIP64 EOCD entry counts disagree",
            );
        }
        if cd_size_32 != 0xFFFF_FFFF && u64::from(cd_size_32) != cd_size {
            return err(
                ErrorCode::Zip64,
                "EOCD and ZIP64 EOCD central-directory sizes disagree",
            );
        }
        if cd_offset_32 != 0xFFFF_FFFF && u64::from(cd_offset_32) != cd_offset {
            return err(
                ErrorCode::Zip64,
                "EOCD and ZIP64 EOCD central-directory offsets disagree",
            );
        }
        let extensible = source[zip64_offset_usize + 56..record_end].to_vec();
        Ok(EocdInfo {
            offset: eocd_pos,
            comment,
            had_zip64: true,
            zip64: Some(Zip64End {
                offset: zip64_offset_usize,
                version_made_by,
                version_needed,
                entries: entries_total,
                cd_size,
                cd_offset,
                extensible,
            }),
            style: EocdStyle {
                entries_disk_sentinel: entries_disk_16 == 0xFFFF,
                entries_total_sentinel: entries_total_16 == 0xFFFF,
                cd_size_sentinel: cd_size_32 == 0xFFFF_FFFF,
                cd_offset_sentinel: cd_offset_32 == 0xFFFF_FFFF,
            },
        })
    } else {
        if entries_disk_16 != entries_total_16 {
            return err(
                ErrorCode::ZipSyntax,
                "multi-disk ZIP archives are not supported",
            );
        }
        if entries_total_16 == 0xFFFF || cd_size_32 == 0xFFFF_FFFF || cd_offset_32 == 0xFFFF_FFFF {
            return err(
                ErrorCode::Zip64,
                "ZIP64 sentinel present without a ZIP64 EOCD record",
            );
        }
        Ok(EocdInfo {
            offset: eocd_pos,
            comment,
            had_zip64: false,
            zip64: None,
            style: EocdStyle {
                entries_disk_sentinel: false,
                entries_total_sentinel: false,
                cd_size_sentinel: false,
                cd_offset_sentinel: false,
            },
        })
    }
}

struct LocalExpectations {
    flags: u16,
    method: u16,
    crc32: u32,
    compressed_size: u64,
    uncompressed_size: u64,
    name: Vec<u8>,
    name_str: String,
    local_header_offset: u64,
}

fn parse_local_record(source: &[u8], expect: &LocalExpectations) -> Result<LocalRecord> {
    let offset = usize::try_from(expect.local_header_offset).map_err(|_| {
        PreservationError::new(ErrorCode::ZipSyntax, "local header offset overflow")
    })?;
    if offset.checked_add(30).is_none_or(|end| end > source.len()) {
        return err(ErrorCode::ZipSyntax, "truncated local file header");
    }
    if !has_signature(source, offset, LOCAL_SIGNATURE) {
        return err(ErrorCode::ZipSyntax, "invalid local file header signature");
    }
    let version_needed = read_u16(source, offset + 4)?;
    let flags = read_u16(source, offset + 6)?;
    let method = read_u16(source, offset + 8)?;
    let mod_time = read_u16(source, offset + 10)?;
    let mod_date = read_u16(source, offset + 12)?;
    let fixed_crc32 = read_u32(source, offset + 14)?;
    let fixed_compressed_size = read_u32(source, offset + 18)?;
    let fixed_uncompressed_size = read_u32(source, offset + 22)?;
    let name_len = usize::from(read_u16(source, offset + 26)?);
    let extra_len = usize::from(read_u16(source, offset + 28)?);
    let name_start = offset + 30;
    let name_end = name_start
        .checked_add(name_len)
        .ok_or_else(|| PreservationError::new(ErrorCode::ZipSyntax, "local name range overflow"))?;
    let extra_end = name_end.checked_add(extra_len).ok_or_else(|| {
        PreservationError::new(ErrorCode::ZipSyntax, "local extra range overflow")
    })?;
    if extra_end > source.len() {
        return err(ErrorCode::ZipSyntax, "truncated local file header");
    }
    if flags != expect.flags {
        return err(
            ErrorCode::LocalCentralMismatch,
            "local and central ZIP flags differ",
        );
    }
    if method != expect.method {
        return err(
            ErrorCode::LocalCentralMismatch,
            "local and central ZIP compression methods differ",
        );
    }
    let name = &source[name_start..name_end];
    if name != expect.name.as_slice() {
        return err(
            ErrorCode::LocalCentralMismatch,
            "local and central ZIP filenames differ",
        );
    }
    let extra = &source[name_end..extra_end];
    validate_unicode_path(extra, &expect.name_str, "local file header")?;
    let expect_uncompressed = fixed_uncompressed_size == 0xFFFF_FFFF;
    let expect_compressed = fixed_compressed_size == 0xFFFF_FFFF;
    let zip64_values = parse_zip64_values(
        extra,
        expect_uncompressed,
        expect_compressed,
        false,
        false,
        "local file header",
    )?;
    let local_uncompressed = zip64_values
        .uncompressed
        .unwrap_or(u64::from(fixed_uncompressed_size));
    let local_compressed = zip64_values
        .compressed
        .unwrap_or(u64::from(fixed_compressed_size));

    let data_start = extra_end;
    let data_len = usize::try_from(expect.compressed_size)
        .map_err(|_| PreservationError::new(ErrorCode::ZipSyntax, "compressed size overflow"))?;
    let data_end = data_start.checked_add(data_len).ok_or_else(|| {
        PreservationError::new(ErrorCode::ZipSyntax, "compressed data range overflow")
    })?;
    if data_end > source.len() {
        return err(
            ErrorCode::ZipSyntax,
            "truncated compressed ZIP entry payload",
        );
    }
    let has_descriptor = flags & 0x0008 != 0;
    let record_end = if has_descriptor {
        if fixed_crc32 != 0 && fixed_crc32 != expect.crc32 {
            return err(
                ErrorCode::LocalCentralMismatch,
                "local and central CRC-32 values differ",
            );
        }
        if local_compressed != 0 && local_compressed != expect.compressed_size {
            return err(
                ErrorCode::LocalCentralMismatch,
                "local and central compressed sizes differ",
            );
        }
        if local_uncompressed != 0 && local_uncompressed != expect.uncompressed_size {
            return err(
                ErrorCode::LocalCentralMismatch,
                "local and central uncompressed sizes differ",
            );
        }
        parse_data_descriptor(
            source,
            data_end,
            expect.crc32,
            expect.compressed_size,
            expect.uncompressed_size,
        )?
    } else {
        if fixed_crc32 != expect.crc32 {
            return err(
                ErrorCode::LocalCentralMismatch,
                "local and central CRC-32 values differ",
            );
        }
        if local_compressed != expect.compressed_size
            || local_uncompressed != expect.uncompressed_size
        {
            return err(
                ErrorCode::LocalCentralMismatch,
                "local and central uncompressed or compressed sizes differ",
            );
        }
        data_end
    };

    Ok(LocalRecord {
        offset,
        data_start,
        data_end,
        record_end,
        version_needed,
        flags,
        method,
        mod_time,
        mod_date,
        fixed_compressed_size,
        fixed_uncompressed_size,
        extra: extra.to_vec(),
        has_descriptor,
        zip64: zip64_values.layout,
    })
}

fn parse_data_descriptor(
    source: &[u8],
    start: usize,
    expected_crc: u32,
    expected_compressed: u64,
    expected_uncompressed: u64,
) -> Result<usize> {
    let mut matches: Vec<usize> = Vec::new();
    for zip64 in [false, true] {
        for signed in [true, false] {
            let mut pos = start;
            if signed {
                if !has_signature(source, pos, DATA_DESCRIPTOR_SIGNATURE) {
                    continue;
                }
                pos += 4;
            }
            let Some(crc_end) = pos.checked_add(4) else {
                continue;
            };
            if crc_end > source.len() {
                continue;
            }
            let crc = read_u32(source, pos)?;
            if crc != expected_crc {
                continue;
            }
            pos = crc_end;
            let (Some(compressed), Some(uncompressed), Some(end)) = (
                read_size(source, pos, zip64),
                read_size(source, pos.saturating_add(if zip64 { 8 } else { 4 }), zip64),
                pos.checked_add(if zip64 { 16 } else { 8 }),
            ) else {
                continue;
            };
            if end > source.len() {
                continue;
            }
            if compressed == expected_compressed && uncompressed == expected_uncompressed {
                matches.push(end);
            }
        }
    }
    matches.sort_unstable();
    matches.dedup();
    match matches.as_slice() {
        [end] => Ok(*end),
        [] => err(
            ErrorCode::LocalCentralMismatch,
            "data descriptor does not match the central-directory CRC-32 and sizes",
        ),
        _ => err(
            ErrorCode::LocalCentralMismatch,
            "ambiguous ZIP data descriptor",
        ),
    }
}

fn read_size(source: &[u8], start: usize, zip64: bool) -> Option<u64> {
    if zip64 {
        read_u64(source, start).ok()
    } else {
        read_u32(source, start).ok().map(u64::from)
    }
}

fn validate_record_layout(entries: &[CentralEntry], cd_offset: usize) -> Result<()> {
    if entries.is_empty() {
        if cd_offset == 0 {
            return Ok(());
        }
        return err(
            ErrorCode::ZipSyntax,
            "empty archive has a non-empty local-record region",
        );
    }
    let mut intervals: Vec<(usize, usize, usize)> = entries
        .iter()
        .map(|entry| (entry.local.offset, entry.local.record_end, entry.index))
        .collect();
    intervals.sort_unstable_by_key(|interval| interval.0);
    let mut cursor = 0_usize;
    for (start, end, index) in intervals {
        if start < cursor {
            return err(
                ErrorCode::Overlap,
                format!("ZIP local record {index} overlaps an earlier local record"),
            );
        }
        if start > cursor {
            return err(
                ErrorCode::ZipSyntax,
                format!("unexpected gap before ZIP local record {index} at offset {start}"),
            );
        }
        if end < start {
            return err(ErrorCode::ZipSyntax, "invalid local record interval");
        }
        if end > cd_offset {
            return err(
                ErrorCode::Overlap,
                "ZIP local record overlaps the central directory",
            );
        }
        cursor = end;
    }
    if cursor != cd_offset {
        return err(
            ErrorCode::ZipSyntax,
            "gap between the last local record and the central directory",
        );
    }
    Ok(())
}

fn validate_expanded_content(
    source: &[u8],
    entries: &[CentralEntry],
    limits: &Limits,
    cancel: &dyn Cancellation,
) -> Result<()> {
    let mut total_actual = 0_u64;
    for entry in entries {
        check_cancel(cancel)?;
        let compressed = &source[entry.local.data_start..entry.local.data_end];
        if compressed.len() as u64 != entry.compressed_size {
            return err(
                ErrorCode::SizeMismatch,
                "compressed payload length mismatch",
            );
        }
        let actual_crc = match entry.method {
            0 => {
                if entry.compressed_size != entry.uncompressed_size {
                    return err(ErrorCode::SizeMismatch, "stored entry sizes differ");
                }
                total_actual = total_actual
                    .checked_add(entry.uncompressed_size)
                    .ok_or_else(|| {
                        PreservationError::new(
                            ErrorCode::LimitExceeded,
                            "expanded byte count overflow",
                        )
                    })?;
                crc32(compressed)
            }
            8 => {
                let mut decoder = DeflateDecoder::new(compressed);
                let mut crc = Crc32::new();
                let mut expanded = 0_u64;
                let mut buffer = [0_u8; 64 * 1024];
                loop {
                    check_cancel(cancel)?;
                    let count = decoder.read(&mut buffer).map_err(|error| {
                        PreservationError::new(
                            ErrorCode::ZipSyntax,
                            format!(
                                "deflate stream for {:?} is invalid: {error}",
                                entry.name_str
                            ),
                        )
                    })?;
                    if count == 0 {
                        break;
                    }
                    expanded = expanded.checked_add(count as u64).ok_or_else(|| {
                        PreservationError::new(
                            ErrorCode::LimitExceeded,
                            "expanded byte count overflow",
                        )
                    })?;
                    if expanded > entry.uncompressed_size {
                        return err(
                            ErrorCode::SizeMismatch,
                            format!(
                                "entry {:?} expands beyond its declared size {}",
                                entry.name_str, entry.uncompressed_size
                            ),
                        );
                    }
                    if expanded > limits.max_part_expanded_bytes {
                        return err(
                            ErrorCode::LimitExceeded,
                            "expanded part size limit exceeded",
                        );
                    }
                    crc.update(&buffer[..count]);
                }
                if expanded != entry.uncompressed_size {
                    return err(
                        ErrorCode::SizeMismatch,
                        format!(
                            "entry {:?} expands to {expanded} bytes; expected {}",
                            entry.name_str, entry.uncompressed_size
                        ),
                    );
                }
                if decoder.total_in() != entry.compressed_size {
                    return err(
                        ErrorCode::SizeMismatch,
                        format!(
                            "entry {:?} has trailing bytes after the deflate stream ({} of {} consumed)",
                            entry.name_str,
                            decoder.total_in(),
                            entry.compressed_size
                        ),
                    );
                }
                total_actual = total_actual.checked_add(expanded).ok_or_else(|| {
                    PreservationError::new(ErrorCode::LimitExceeded, "expanded byte count overflow")
                })?;
                crc.finalize()
            }
            _ => unreachable!("compression method validated during central-directory parsing"),
        };
        if actual_crc != entry.crc32 {
            return err(
                ErrorCode::CrcMismatch,
                format!(
                    "CRC-32 mismatch for {:?}: central directory {:08x}, actual {actual_crc:08x}",
                    entry.name_str, entry.crc32
                ),
            );
        }
        if total_actual > limits.max_total_expanded_bytes {
            return err(
                ErrorCode::LimitExceeded,
                format!(
                    "archive expands to {total_actual} bytes; limit is {} bytes",
                    limits.max_total_expanded_bytes
                ),
            );
        }
    }
    Ok(())
}
