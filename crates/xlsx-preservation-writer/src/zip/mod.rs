mod extra;
mod parse;
mod write;

pub(crate) use extra::Zip64Layout;
pub(crate) use parse::{expand_entry, parse_and_validate};
pub(crate) use write::rebuild_with_replacements;

use crate::error::{ErrorCode, PreservationError, Result, err};

pub(crate) const EOCD_SIGNATURE: u32 = 0x0605_4B50;
pub(crate) const ZIP64_LOCATOR_SIGNATURE: u32 = 0x0706_4B50;
pub(crate) const ZIP64_EOCD_SIGNATURE: u32 = 0x0606_4B50;
pub(crate) const CENTRAL_SIGNATURE: u32 = 0x0201_4B50;
pub(crate) const LOCAL_SIGNATURE: u32 = 0x0403_4B50;
pub(crate) const DATA_DESCRIPTOR_SIGNATURE: u32 = 0x0807_4B50;

#[derive(Clone, Debug)]
pub(crate) struct Zip64End {
    pub offset: usize,
    pub version_made_by: u16,
    pub version_needed: u16,
    pub entries: u64,
    pub cd_size: u64,
    pub cd_offset: u64,
    pub extensible: Vec<u8>,
}

#[derive(Clone, Debug)]
pub(crate) struct EocdStyle {
    pub entries_disk_sentinel: bool,
    pub entries_total_sentinel: bool,
    pub cd_size_sentinel: bool,
    pub cd_offset_sentinel: bool,
}

#[derive(Clone, Debug)]
pub(crate) struct EocdInfo {
    pub offset: usize,
    pub comment: Vec<u8>,
    pub had_zip64: bool,
    pub zip64: Option<Zip64End>,
    pub style: EocdStyle,
}

#[derive(Clone, Debug)]
pub(crate) struct LocalRecord {
    pub offset: usize,
    pub data_start: usize,
    pub data_end: usize,
    pub record_end: usize,
    pub version_needed: u16,
    pub flags: u16,
    pub method: u16,
    pub mod_time: u16,
    pub mod_date: u16,
    pub fixed_compressed_size: u32,
    pub fixed_uncompressed_size: u32,
    pub extra: Vec<u8>,
    pub has_descriptor: bool,
    pub zip64: Option<Zip64Layout>,
}

#[derive(Clone, Debug)]
pub(crate) struct CentralEntry {
    pub index: usize,
    pub record_offset: usize,
    pub record_len: usize,
    pub flags: u16,
    pub method: u16,
    pub crc32: u32,
    pub fixed_compressed_size: u32,
    pub fixed_uncompressed_size: u32,
    pub fixed_local_offset: u32,
    pub compressed_size: u64,
    pub uncompressed_size: u64,
    pub name: Vec<u8>,
    pub name_str: String,
    pub canonical_name: String,
    pub zip64: Option<Zip64Layout>,
    pub local: LocalRecord,
}

#[derive(Clone, Debug)]
pub(crate) struct ParsedArchive<'a> {
    pub source: &'a [u8],
    pub eocd: EocdInfo,
    pub entries: Vec<CentralEntry>,
    pub total_expanded: u64,
}

impl ParsedArchive<'_> {
    pub(crate) fn entry_by_canonical_name(&self, canonical: &str) -> Option<&CentralEntry> {
        self.entries
            .iter()
            .find(|entry| entry.canonical_name == canonical)
    }
}

pub(crate) fn read_u16(bytes: &[u8], offset: usize) -> Result<u16> {
    let end = offset
        .checked_add(2)
        .ok_or_else(|| PreservationError::new(ErrorCode::ZipSyntax, "ZIP offset overflow"))?;
    let raw = bytes.get(offset..end).ok_or_else(|| {
        PreservationError::new(ErrorCode::ZipSyntax, "truncated ZIP 16-bit field")
    })?;
    Ok(u16::from_le_bytes([raw[0], raw[1]]))
}

pub(crate) fn read_u32(bytes: &[u8], offset: usize) -> Result<u32> {
    let end = offset
        .checked_add(4)
        .ok_or_else(|| PreservationError::new(ErrorCode::ZipSyntax, "ZIP offset overflow"))?;
    let raw = bytes.get(offset..end).ok_or_else(|| {
        PreservationError::new(ErrorCode::ZipSyntax, "truncated ZIP 32-bit field")
    })?;
    Ok(u32::from_le_bytes([raw[0], raw[1], raw[2], raw[3]]))
}

pub(crate) fn read_u64(bytes: &[u8], offset: usize) -> Result<u64> {
    let end = offset
        .checked_add(8)
        .ok_or_else(|| PreservationError::new(ErrorCode::ZipSyntax, "ZIP offset overflow"))?;
    let raw = bytes.get(offset..end).ok_or_else(|| {
        PreservationError::new(ErrorCode::ZipSyntax, "truncated ZIP 64-bit field")
    })?;
    Ok(u64::from_le_bytes([
        raw[0], raw[1], raw[2], raw[3], raw[4], raw[5], raw[6], raw[7],
    ]))
}

pub(crate) fn canonical_part_name(raw: &str, context: &str) -> Result<String> {
    if raw.is_empty() {
        return err(
            ErrorCode::UnsafePath,
            format!("empty package part name in {context}"),
        );
    }
    if raw.starts_with('/') || raw.ends_with('/') {
        return err(
            ErrorCode::UnsafePath,
            format!("absolute or directory path is not allowed in {context}: {raw:?}"),
        );
    }
    if raw.contains('\\')
        || raw.contains('\0')
        || raw.contains(':')
        || raw.contains('?')
        || raw.contains('#')
    {
        return err(
            ErrorCode::UnsafePath,
            format!("unsafe character in package part name in {context}: {raw:?}"),
        );
    }
    if raw.chars().any(|c| c.is_control()) {
        return err(
            ErrorCode::UnsafePath,
            format!("control character in package part name in {context}: {raw:?}"),
        );
    }
    let bytes = raw.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut i = 0_usize;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return err(
                    ErrorCode::UnsafePath,
                    format!("malformed percent-encoding in {context}: {raw:?}"),
                );
            }
            let hi = hex_value(bytes[i + 1]).ok_or_else(|| {
                PreservationError::new(
                    ErrorCode::UnsafePath,
                    format!("malformed percent-encoding in {context}: {raw:?}"),
                )
            })?;
            let lo = hex_value(bytes[i + 2]).ok_or_else(|| {
                PreservationError::new(
                    ErrorCode::UnsafePath,
                    format!("malformed percent-encoding in {context}: {raw:?}"),
                )
            })?;
            let byte = (hi << 4) | lo;
            if matches!(byte, b'/' | b'\\' | b':' | b'?' | b'#' | 0) {
                return err(
                    ErrorCode::UnsafePath,
                    format!("encoded separator or unsafe character in {context}: {raw:?}"),
                );
            }
            decoded.push(byte);
            i += 3;
        } else {
            decoded.push(bytes[i]);
            i += 1;
        }
    }
    let decoded = std::str::from_utf8(&decoded).map_err(|_| {
        PreservationError::new(
            ErrorCode::UnsafePath,
            format!("percent-decoding is not UTF-8 in {context}: {raw:?}"),
        )
    })?;
    if decoded.contains('\\')
        || decoded.contains('\0')
        || decoded.contains(':')
        || decoded.contains('?')
        || decoded.contains('#')
    {
        return err(
            ErrorCode::UnsafePath,
            format!("unsafe decoded package part name in {context}: {raw:?}"),
        );
    }
    if decoded.chars().any(|c| c.is_control()) {
        return err(
            ErrorCode::UnsafePath,
            format!("decoded control character in {context}: {raw:?}"),
        );
    }
    let mut normalized = Vec::new();
    for segment in decoded.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." {
            return err(
                ErrorCode::UnsafePath,
                format!("non-canonical package path in {context}: {raw:?}"),
            );
        }
        if !normalized.is_empty() {
            normalized.push(b'/');
        }
        normalized.extend_from_slice(segment.as_bytes());
    }
    let normalized = String::from_utf8(normalized).map_err(|_| {
        PreservationError::new(
            ErrorCode::UnsafePath,
            format!("invalid normalized path in {context}: {raw:?}"),
        )
    })?;
    Ok(normalized.to_ascii_lowercase())
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}
