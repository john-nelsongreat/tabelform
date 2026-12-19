use std::collections::HashSet;

const EOCD: &[u8; 4] = b"PK\x05\x06";
const ZIP64_LOCATOR: &[u8; 4] = b"PK\x06\x07";
const ZIP64_EOCD: &[u8; 4] = b"PK\x06\x06";
const CENTRAL: &[u8; 4] = b"PK\x01\x02";
const MAX_ENTRIES: u64 = 5_000;
const MAX_CENTRAL_DIRECTORY_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Debug)]
pub struct DirectorySummary {
    pub entries: u64,
    pub zip64: bool,
}

/// Walk the raw central directory rather than relying only on ZipArchive's
/// name lookup. Some ZIP APIs collapse duplicate names before exposing them.
pub fn validate_central_directory(bytes: &[u8]) -> Result<DirectorySummary, String> {
    let eocd = find_eocd(bytes)?;
    let comment_len = usize::from(u16_at(bytes, eocd + 20)?);
    let comment_start = eocd.checked_add(22).ok_or("EOCD comment offset overflow")?;
    let comment_end = comment_start.checked_add(comment_len).ok_or("EOCD comment length overflow")?;
    if comment_end != bytes.len() {
        return Err("EOCD comment does not terminate at end of ZIP".into());
    }
    let comment = &bytes[comment_start..comment_end];
    if comment.windows(4).any(|window| window == &EOCD[..] || window == &ZIP64_LOCATOR[..] || window == &ZIP64_EOCD[..]) {
        return Err("ZIP archive comment contains structural ZIP signatures".into());
    }
    let disk = u16_at(bytes, eocd + 4)?;
    let cd_disk = u16_at(bytes, eocd + 6)?;
    let entries_disk_16 = u16_at(bytes, eocd + 8)?;
    let entries_total_16 = u16_at(bytes, eocd + 10)?;
    let cd_size_32 = u32_at(bytes, eocd + 12)?;
    let cd_offset_32 = u32_at(bytes, eocd + 16)?;
    if disk != 0 || cd_disk != 0 {
        return Err("multi-disk ZIP archives are not supported".into());
    }

    let locator = eocd.checked_sub(20).filter(|p| bytes.get(*p..*p + 4) == Some(ZIP64_LOCATOR));
    let (entries, cd_size, cd_offset) = if let Some(locator_pos) = locator {
        let zip64_disk = u32_at(bytes, locator_pos + 4)?;
        let zip64_offset = u64_at(bytes, locator_pos + 8)?;
        let disks = u32_at(bytes, locator_pos + 16)?;
        if zip64_disk != 0 || disks != 1 {
            return Err("multi-disk ZIP64 archives are not supported".into());
        }
        let z64 = usize::try_from(zip64_offset).map_err(|_| "ZIP64 directory offset overflow")?;
        let fixed_end = z64.checked_add(56).ok_or("ZIP64 record offset overflow")?;
        if fixed_end > bytes.len() || bytes.get(z64..z64 + 4) != Some(ZIP64_EOCD) {
            return Err("invalid ZIP64 end-of-central-directory record".into());
        }
        let record_size = u64_at(bytes, z64 + 4)?;
        if record_size != 44 {
            return Err("ZIP64 extensible data sectors are not supported for XLSX preflight".into());
        }
        let full_record_end = z64.checked_add(12)
            .and_then(|v| v.checked_add(usize::try_from(record_size).ok()?))
            .ok_or("ZIP64 record size overflow")?;
        let locator_pos = eocd.checked_sub(20).ok_or("ZIP64 locator position underflow")?;
        if full_record_end != locator_pos {
            return Err("ZIP64 end record is not immediately followed by its locator".into());
        }
        let z64_disk = u32_at(bytes, z64 + 16)?;
        let z64_cd_disk = u32_at(bytes, z64 + 20)?;
        let entries_disk = u64_at(bytes, z64 + 24)?;
        let entries_total = u64_at(bytes, z64 + 32)?;
        if z64_disk != 0 || z64_cd_disk != 0 || entries_disk != entries_total {
            return Err("multi-disk ZIP64 archives are not supported".into());
        }
        let cd_size = u64_at(bytes, z64 + 40)?;
        let cd_offset = u64_at(bytes, z64 + 48)?;
        let cd_end = cd_offset.checked_add(cd_size).ok_or("ZIP64 central-directory range overflow")?;
        if cd_end != zip64_offset {
            return Err("ZIP64 central directory does not end at its end record".into());
        }
        (entries_total, cd_size, cd_offset)
    } else {
        if entries_disk_16 != entries_total_16 {
            return Err("multi-disk ZIP archives are not supported".into());
        }
        if entries_total_16 == u16::MAX || cd_size_32 == u32::MAX || cd_offset_32 == u32::MAX {
            return Err("ZIP64 end record is missing".into());
        }
        let cd_end = u64::from(cd_offset_32).checked_add(u64::from(cd_size_32))
            .ok_or("central-directory range overflow")?;
        if cd_end != eocd as u64 {
            return Err("central directory does not end at the EOCD record".into());
        }
        (u64::from(entries_total_16), u64::from(cd_size_32), u64::from(cd_offset_32))
    };

    if entries > MAX_ENTRIES {
        return Err(format!("ZIP contains {entries} entries; limit is {MAX_ENTRIES}"));
    }
    if cd_size > MAX_CENTRAL_DIRECTORY_BYTES {
        return Err(format!("central directory exceeds {MAX_CENTRAL_DIRECTORY_BYTES} bytes"));
    }
    let start = usize::try_from(cd_offset).map_err(|_| "central-directory offset overflow")?;
    let size = usize::try_from(cd_size).map_err(|_| "central-directory size overflow")?;
    let end = start.checked_add(size).ok_or("central-directory range overflow")?;
    if end > bytes.len() || start > end {
        return Err("central directory extends beyond the ZIP file".into());
    }

    let mut seen = HashSet::with_capacity(entries as usize);
    let mut pos = start;
    for _ in 0..entries {
        if bytes.get(pos..pos + 4) != Some(CENTRAL) {
            return Err("invalid central-directory entry signature".into());
        }
        let flags = u16_at(bytes, pos + 8)?;
        let name_len = usize::from(u16_at(bytes, pos + 28)?);
        let extra_len = usize::from(u16_at(bytes, pos + 30)?);
        let comment_len = usize::from(u16_at(bytes, pos + 32)?);
        let disk_start = u16_at(bytes, pos + 34)?;
        if flags & (0x0001 | 0x0040 | 0x2000) != 0 {
            return Err("encrypted ZIP entries are not supported".into());
        }
        let method = u16_at(bytes, pos + 10)?;
        if method != 0 && method != 8 {
            return Err("only Stored and Deflate ZIP entries are supported".into());
        }
        if disk_start != 0 {
            return Err("multi-disk ZIP entries are not supported".into());
        }
        if name_len == 0 {
            return Err("empty ZIP entry name".into());
        }
        let name_start = pos.checked_add(46).ok_or("central-directory position overflow")?;
        let name_end = name_start.checked_add(name_len).ok_or("ZIP name range overflow")?;
        let next = name_end.checked_add(extra_len).and_then(|v| v.checked_add(comment_len))
            .ok_or("central-directory record overflow")?;
        if next > end {
            return Err("truncated central-directory entry".into());
        }
        let raw_name = std::str::from_utf8(&bytes[name_start..name_end])
            .map_err(|_| "ZIP entry name is not valid UTF-8")?;
        if bytes[name_start..next].windows(4).any(|window| window == &EOCD[..] || window == &ZIP64_LOCATOR[..] || window == &ZIP64_EOCD[..]) {
            return Err("central-directory metadata contains structural ZIP signatures".into());
        }
        let extra_start = name_end;
        let extra_end = extra_start.checked_add(extra_len).ok_or("ZIP extra-field range overflow")?;
        let mut extra_pos = extra_start;
        let mut saw_zip64 = false;
        while extra_pos < extra_end {
            if extra_pos + 4 > extra_end {
                return Err("truncated ZIP extra-field header".into());
            }
            let extra_id = u16_at(bytes, extra_pos)?;
            let extra_size = usize::from(u16_at(bytes, extra_pos + 2)?);
            let extra_next = extra_pos.checked_add(4).and_then(|v| v.checked_add(extra_size))
                .ok_or("ZIP extra-field range overflow")?;
            if extra_next > extra_end {
                return Err("ZIP extra field extends beyond its entry".into());
            }
            if extra_id == 0x7075 {
                return Err("Unicode Path extra fields are not allowed for OPC part names".into());
            }
            if extra_id == 0x0001 {
                if saw_zip64 {
                    return Err("duplicate ZIP64 extra field".into());
                }
                saw_zip64 = true;
            }
            extra_pos = extra_next;
        }
        let normalized = normalize_name(raw_name)?;
        if !seen.insert(normalized.clone()) {
            return Err(format!("duplicate normalized ZIP entry path: {normalized}"));
        }
        pos = next;
    }
    if pos != end {
        return Err("central-directory size does not match its entries".into());
    }
    Ok(DirectorySummary { entries, zip64: locator.is_some() })
}

fn normalize_name(raw: &str) -> Result<String, String> {
    if raw.contains('\0') {
        return Err("ZIP entry name contains NUL".into());
    }
    let slashed = raw.replace('\\', "/");
    if slashed.starts_with('/') {
        return Err(format!("absolute ZIP entry path is not allowed: {raw}"));
    }
    let bytes = slashed.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err(format!("drive-qualified ZIP entry path is not allowed: {raw}"));
    }
    let mut parts = Vec::new();
    for part in slashed.split('/') {
        match part {
            "" | "." => {}
            ".." => return Err(format!("unsafe ZIP entry path: {raw}")),
            _ => parts.push(part),
        }
    }
    if parts.is_empty() {
        return Err("empty normalized ZIP entry path".into());
    }
    Ok(parts.join("/").to_ascii_lowercase())
}

fn find_eocd(bytes: &[u8]) -> Result<usize, String> {
    let minimum = bytes.len().saturating_sub(22 + 65_535);
    if bytes.len() < 22 {
        return Err("ZIP is too short to contain an end-of-central-directory record".into());
    }
    for pos in (minimum..=bytes.len() - 22).rev() {
        if bytes.get(pos..pos + 4) == Some(EOCD) {
            let comment_len = usize::from(u16_at(bytes, pos + 20)?);
            if pos + 22 + comment_len == bytes.len() {
                return Ok(pos);
            }
        }
    }
    Err("end-of-central-directory record not found".into())
}

fn u16_at(bytes: &[u8], offset: usize) -> Result<u16, String> {
    let raw: [u8; 2] = bytes.get(offset..offset + 2)
        .ok_or("truncated ZIP integer")?.try_into().map_err(|_| "invalid ZIP integer")?;
    Ok(u16::from_le_bytes(raw))
}
fn u32_at(bytes: &[u8], offset: usize) -> Result<u32, String> {
    let raw: [u8; 4] = bytes.get(offset..offset + 4)
        .ok_or("truncated ZIP integer")?.try_into().map_err(|_| "invalid ZIP integer")?;
    Ok(u32::from_le_bytes(raw))
}
fn u64_at(bytes: &[u8], offset: usize) -> Result<u64, String> {
    let raw: [u8; 8] = bytes.get(offset..offset + 8)
        .ok_or("truncated ZIP integer")?.try_into().map_err(|_| "invalid ZIP integer")?;
    Ok(u64::from_le_bytes(raw))
}
