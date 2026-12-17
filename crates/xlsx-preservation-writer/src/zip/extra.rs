use crate::crc32::crc32;
use crate::error::{ErrorCode, Result, err};

pub(crate) const ZIP64_EXTRA_ID: u16 = 0x0001;
pub(crate) const UNICODE_PATH_EXTRA_ID: u16 = 0x7075;

#[derive(Clone, Debug)]
pub(crate) struct ExtraField {
    pub id: u16,
    pub data_offset: usize,
    pub len: usize,
}

#[derive(Clone, Debug, Default)]
pub(crate) struct Zip64Layout {
    pub uncompressed: Option<usize>,
    pub compressed: Option<usize>,
    pub offset: Option<usize>,
    pub disk: Option<usize>,
}

#[derive(Clone, Debug, Default)]
pub(crate) struct Zip64Values {
    pub layout: Option<Zip64Layout>,
    pub uncompressed: Option<u64>,
    pub compressed: Option<u64>,
    pub offset: Option<u64>,
    pub disk: Option<u32>,
}

pub(crate) fn parse_extra_fields(extra: &[u8]) -> Result<Vec<ExtraField>> {
    let mut fields = Vec::new();
    let mut pos = 0_usize;
    while pos < extra.len() {
        let header_end = pos.checked_add(4).ok_or_else(|| {
            crate::error::PreservationError::new(
                ErrorCode::ExtraField,
                "extra-field offset overflow",
            )
        })?;
        if header_end > extra.len() {
            return err(ErrorCode::ExtraField, "truncated ZIP extra-field header");
        }
        let id = u16::from_le_bytes([extra[pos], extra[pos + 1]]);
        let len = usize::from(u16::from_le_bytes([extra[pos + 2], extra[pos + 3]]));
        let data_offset = header_end;
        let next = data_offset.checked_add(len).ok_or_else(|| {
            crate::error::PreservationError::new(
                ErrorCode::ExtraField,
                "extra-field length overflow",
            )
        })?;
        if next > extra.len() {
            return err(
                ErrorCode::ExtraField,
                format!("ZIP extra field 0x{id:04x} extends beyond the extra-field block"),
            );
        }
        fields.push(ExtraField {
            id,
            data_offset,
            len,
        });
        pos = next;
    }
    Ok(fields)
}

pub(crate) fn validate_unicode_path(extra: &[u8], raw_name: &str, context: &str) -> Result<()> {
    let fields = parse_extra_fields(extra)?;
    let mut seen = false;
    for field in fields {
        if field.id != UNICODE_PATH_EXTRA_ID {
            continue;
        }
        if seen {
            return err(
                ErrorCode::ExtraField,
                format!("duplicate Unicode Path extra field in {context}"),
            );
        }
        seen = true;
        if field.len < 5 {
            return err(
                ErrorCode::ExtraField,
                format!("truncated Unicode Path extra field in {context}"),
            );
        }
        let data = &extra[field.data_offset..field.data_offset + field.len];
        if data[0] != 1 {
            return err(
                ErrorCode::UnicodePathMismatch,
                format!(
                    "unsupported Unicode Path extra-field version {} in {context}",
                    data[0]
                ),
            );
        }
        let stored_crc = u32::from_le_bytes([data[1], data[2], data[3], data[4]]);
        let actual_crc = crc32(raw_name.as_bytes());
        if stored_crc != actual_crc {
            return err(
                ErrorCode::UnicodePathMismatch,
                format!(
                    "Unicode Path extra-field name CRC mismatch in {context}: expected {actual_crc:08x}, stored {stored_crc:08x}"
                ),
            );
        }
        let unicode_name = std::str::from_utf8(&data[5..]).map_err(|_| {
            crate::error::PreservationError::new(
                ErrorCode::UnicodePathMismatch,
                format!("Unicode Path extra field is not valid UTF-8 in {context}"),
            )
        })?;
        if unicode_name != raw_name {
            return err(
                ErrorCode::UnicodePathMismatch,
                format!(
                    "Unicode Path extra-field identity mismatch in {context}: name {raw_name:?}, extra {unicode_name:?}"
                ),
            );
        }
    }
    Ok(())
}

pub(crate) fn parse_zip64_values(
    extra: &[u8],
    expect_uncompressed: bool,
    expect_compressed: bool,
    expect_offset: bool,
    expect_disk: bool,
    context: &str,
) -> Result<Zip64Values> {
    let fields = parse_extra_fields(extra)?;
    let mut zip64_field: Option<&ExtraField> = None;
    for field in &fields {
        if field.id == ZIP64_EXTRA_ID {
            if zip64_field.is_some() {
                return err(
                    ErrorCode::ExtraField,
                    format!("duplicate ZIP64 extra field in {context}"),
                );
            }
            zip64_field = Some(field);
        }
    }

    let expected_len = usize::from(expect_uncompressed) * 8
        + usize::from(expect_compressed) * 8
        + usize::from(expect_offset) * 8
        + usize::from(expect_disk) * 4;

    let Some(field) = zip64_field else {
        if expected_len > 0 {
            return err(
                ErrorCode::Zip64,
                format!("ZIP64 sentinel present without a ZIP64 extra field in {context}"),
            );
        }
        return Ok(Zip64Values::default());
    };

    if field.len != expected_len {
        return err(
            ErrorCode::ExtraField,
            format!(
                "malformed ZIP64 extra field in {context}: length {} but fixed fields require {expected_len} bytes",
                field.len
            ),
        );
    }

    let mut layout = Zip64Layout::default();
    let mut values = Zip64Values {
        layout: Some(Zip64Layout::default()),
        ..Zip64Values::default()
    };
    let mut pos = field.data_offset;
    let mut read_u64 = |slot: &mut Option<usize>| -> Result<u64> {
        let value = u64::from_le_bytes(extra[pos..pos + 8].try_into().map_err(|_| {
            crate::error::PreservationError::new(
                ErrorCode::ExtraField,
                "truncated ZIP64 extra field",
            )
        })?);
        *slot = Some(pos);
        pos += 8;
        Ok(value)
    };
    if expect_uncompressed {
        values.uncompressed = Some(read_u64(&mut layout.uncompressed)?);
    }
    if expect_compressed {
        values.compressed = Some(read_u64(&mut layout.compressed)?);
    }
    if expect_offset {
        values.offset = Some(read_u64(&mut layout.offset)?);
    }
    if expect_disk {
        let value = u32::from_le_bytes(extra[pos..pos + 4].try_into().map_err(|_| {
            crate::error::PreservationError::new(
                ErrorCode::ExtraField,
                "truncated ZIP64 disk extra field",
            )
        })?);
        layout.disk = Some(pos);
        pos += 4;
        if value != 0 {
            return err(
                ErrorCode::Zip64,
                format!("multi-disk ZIP64 entry is not supported in {context}"),
            );
        }
        values.disk = Some(value);
    }
    debug_assert_eq!(pos, field.data_offset + field.len);
    values.layout = Some(layout);
    Ok(values)
}
