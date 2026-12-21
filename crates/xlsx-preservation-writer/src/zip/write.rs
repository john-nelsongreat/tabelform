use super::{
    CENTRAL_SIGNATURE, CentralEntry, EOCD_SIGNATURE, LOCAL_SIGNATURE, ParsedArchive,
    ZIP64_EOCD_SIGNATURE, ZIP64_LOCATOR_SIGNATURE, read_u16, read_u32,
};
use crate::cancel::{Cancellation, check_cancel};
use crate::crc32::crc32;
use crate::error::{ErrorCode, PreservationError, Result, err};
use crate::limits::Limits;

pub(crate) fn rebuild_with_replacement(
    archive: &ParsedArchive<'_>,
    replacement_canonical: &str,
    new_part_bytes: &[u8],
    limits: &Limits,
    cancel: &dyn Cancellation,
) -> Result<Vec<u8>> {
    rebuild_with_replacements(
        archive,
        &[(replacement_canonical, new_part_bytes)],
        limits,
        cancel,
    )
}

pub(crate) fn rebuild_with_replacements(
    archive: &ParsedArchive<'_>,
    replacements: &[(&str, &[u8])],
    limits: &Limits,
    cancel: &dyn Cancellation,
) -> Result<Vec<u8>> {
    check_cancel(cancel)?;
    if replacements.is_empty() {
        return err(
            ErrorCode::InvalidArgument,
            "package rebuild requires at least one replacement part",
        );
    }

    let mut replacement_by_index: Vec<Option<&[u8]>> = vec![None; archive.entries.len()];
    for (canonical, bytes) in replacements {
        let index = archive
            .entries
            .iter()
            .position(|entry| entry.canonical_name == *canonical)
            .ok_or_else(|| {
                PreservationError::new(
                    ErrorCode::OpcValidation,
                    format!("requested package part not found: {canonical}"),
                )
            })?;
        if replacement_by_index[index].is_some() {
            return err(
                ErrorCode::InvalidArgument,
                format!("package part appears more than once in replacement set: {canonical}"),
            );
        }
        if bytes.len() as u64 > limits.max_part_expanded_bytes {
            return err(
                ErrorCode::LimitExceeded,
                format!(
                    "edited part expands to {} bytes; limit is {} bytes",
                    bytes.len(),
                    limits.max_part_expanded_bytes
                ),
            );
        }
        replacement_by_index[index] = Some(*bytes);
    }

    let mut changed_locals: Vec<Option<Vec<u8>>> =
        (0..archive.entries.len()).map(|_| None).collect();
    for (index, new_part_bytes) in replacement_by_index.iter().enumerate() {
        if let Some(new_part_bytes) = new_part_bytes {
            changed_locals[index] = Some(build_changed_local_record(
                &archive.entries[index],
                new_part_bytes,
                limits,
            )?);
        }
    }

    let mut physical_order: Vec<usize> = (0..archive.entries.len()).collect();
    physical_order.sort_unstable_by_key(|&index| archive.entries[index].local.offset);

    let mut new_offsets = vec![0_u64; archive.entries.len()];
    let mut local_total = 0_u64;
    for &index in &physical_order {
        new_offsets[index] = local_total;
        let record_len = if let Some(changed_local) = &changed_locals[index] {
            changed_local.len() as u64
        } else {
            let local = &archive.entries[index].local;
            (local.record_end - local.offset) as u64
        };
        local_total = local_total.checked_add(record_len).ok_or_else(|| {
            PreservationError::new(
                ErrorCode::OutputTooLarge,
                "output local-record size overflow",
            )
        })?;
    }

    let central_offset = local_total;
    let mut central_records: Vec<Vec<u8>> = Vec::with_capacity(archive.entries.len());
    let mut central_total = 0_u64;
    for (index, entry) in archive.entries.iter().enumerate() {
        if index % 256 == 0 {
            check_cancel(cancel)?;
        }
        let record = build_central_record(
            archive,
            index,
            entry,
            replacement_by_index[index],
            new_offsets[index],
            limits,
        )?;
        if record.len() != entry.record_len {
            return err(
                ErrorCode::ReopenValidation,
                "rebuilt central-directory record changed length unexpectedly",
            );
        }
        central_total = central_total
            .checked_add(record.len() as u64)
            .ok_or_else(|| {
                PreservationError::new(ErrorCode::OutputTooLarge, "central-directory size overflow")
            })?;
        central_records.push(record);
    }

    let entries_count = archive.entries.len() as u64;
    let mut tail_total = 0_u64;
    if let Some(zip64) = &archive.eocd.zip64 {
        let zip64_len = 12_u64
            .checked_add(44)
            .and_then(|value| value.checked_add(zip64.extensible.len() as u64))
            .ok_or_else(|| {
                PreservationError::new(ErrorCode::OutputTooLarge, "ZIP64 EOCD size overflow")
            })?;
        tail_total = tail_total
            .checked_add(zip64_len)
            .and_then(|value| value.checked_add(20))
            .ok_or_else(|| {
                PreservationError::new(ErrorCode::OutputTooLarge, "ZIP64 tail size overflow")
            })?;
    }
    let eocd_len = 22_u64
        .checked_add(archive.eocd.comment.len() as u64)
        .ok_or_else(|| PreservationError::new(ErrorCode::OutputTooLarge, "EOCD size overflow"))?;
    tail_total = tail_total
        .checked_add(eocd_len)
        .ok_or_else(|| PreservationError::new(ErrorCode::OutputTooLarge, "output size overflow"))?;

    let total = local_total
        .checked_add(central_total)
        .and_then(|value| value.checked_add(tail_total))
        .ok_or_else(|| PreservationError::new(ErrorCode::OutputTooLarge, "output size overflow"))?;
    limits.check_output(total)?;
    let total_usize = usize::try_from(total).map_err(|_| {
        PreservationError::new(ErrorCode::OutputTooLarge, "output does not fit in memory")
    })?;

    let mut output = Vec::with_capacity(total_usize);
    for &index in &physical_order {
        check_cancel(cancel)?;
        if let Some(changed_local) = &changed_locals[index] {
            output.extend_from_slice(changed_local);
        } else {
            let local = &archive.entries[index].local;
            output.extend_from_slice(&archive.source[local.offset..local.record_end]);
        }
    }
    if output.len() as u64 != central_offset {
        return err(
            ErrorCode::ReopenValidation,
            "rebuilt local-record length mismatch",
        );
    }
    for record in &central_records {
        output.extend_from_slice(record);
    }
    if output.len() as u64 != central_offset + central_total {
        return err(
            ErrorCode::ReopenValidation,
            "rebuilt central-directory length mismatch",
        );
    }

    if let Some(zip64) = &archive.eocd.zip64 {
        let zip64_offset = output.len() as u64;
        output.extend_from_slice(&ZIP64_EOCD_SIGNATURE.to_le_bytes());
        let record_size = 44_u64 + zip64.extensible.len() as u64;
        output.extend_from_slice(&record_size.to_le_bytes());
        output.extend_from_slice(&zip64.version_made_by.to_le_bytes());
        output.extend_from_slice(&zip64.version_needed.to_le_bytes());
        output.extend_from_slice(&0_u32.to_le_bytes());
        output.extend_from_slice(&0_u32.to_le_bytes());
        output.extend_from_slice(&entries_count.to_le_bytes());
        output.extend_from_slice(&entries_count.to_le_bytes());
        output.extend_from_slice(&central_total.to_le_bytes());
        output.extend_from_slice(&central_offset.to_le_bytes());
        output.extend_from_slice(&zip64.extensible);
        output.extend_from_slice(&ZIP64_LOCATOR_SIGNATURE.to_le_bytes());
        output.extend_from_slice(&0_u32.to_le_bytes());
        output.extend_from_slice(&zip64_offset.to_le_bytes());
        output.extend_from_slice(&1_u32.to_le_bytes());
    }

    let style = &archive.eocd.style;
    let has_zip64 = archive.eocd.had_zip64;
    let entries_u16 = if style.entries_total_sentinel || entries_count > u64::from(u16::MAX) {
        if !has_zip64 {
            return err(
                ErrorCode::Zip64,
                "entry count requires ZIP64 but input was ZIP32",
            );
        }
        0xFFFF_u16
    } else {
        entries_count as u16
    };
    let entries_disk_u16 = if style.entries_disk_sentinel || entries_count > u64::from(u16::MAX) {
        if !has_zip64 {
            return err(
                ErrorCode::Zip64,
                "entry count requires ZIP64 but input was ZIP32",
            );
        }
        0xFFFF_u16
    } else {
        entries_count as u16
    };
    let cd_size_u32 = if style.cd_size_sentinel || central_total > u64::from(u32::MAX) {
        if !has_zip64 {
            return err(
                ErrorCode::Zip64,
                "central-directory size requires ZIP64 but input was ZIP32",
            );
        }
        0xFFFF_FFFF_u32
    } else {
        central_total as u32
    };
    let cd_offset_u32 = if style.cd_offset_sentinel || central_offset > u64::from(u32::MAX) {
        if !has_zip64 {
            return err(
                ErrorCode::Zip64,
                "central-directory offset requires ZIP64 but input was ZIP32",
            );
        }
        0xFFFF_FFFF_u32
    } else {
        central_offset as u32
    };
    output.extend_from_slice(&EOCD_SIGNATURE.to_le_bytes());
    output.extend_from_slice(&0_u16.to_le_bytes());
    output.extend_from_slice(&0_u16.to_le_bytes());
    output.extend_from_slice(&entries_disk_u16.to_le_bytes());
    output.extend_from_slice(&entries_u16.to_le_bytes());
    output.extend_from_slice(&cd_size_u32.to_le_bytes());
    output.extend_from_slice(&cd_offset_u32.to_le_bytes());
    output.extend_from_slice(&(archive.eocd.comment.len() as u16).to_le_bytes());
    output.extend_from_slice(&archive.eocd.comment);

    if output.len() as u64 != total {
        return err(
            ErrorCode::ReopenValidation,
            "rebuilt output size does not match planned layout",
        );
    }
    check_cancel(cancel)?;
    Ok(output)
}

fn build_changed_local_record(
    entry: &CentralEntry,
    new_part_bytes: &[u8],
    _limits: &Limits,
) -> Result<Vec<u8>> {
    let new_len = new_part_bytes.len() as u64;
    let new_crc = crc32(new_part_bytes);
    let flags = entry.flags & 0x0800;
    let fixed_crc = new_crc;
    let mut extra = entry.local.extra.clone();
    let local_raw_comp = entry.local.fixed_compressed_size;
    let local_raw_uncomp = entry.local.fixed_uncompressed_size;

    let (fixed_comp, fixed_uncomp) = if local_raw_comp == 0xFFFF_FFFF
        || local_raw_uncomp == 0xFFFF_FFFF
    {
        let layout = entry.local.zip64.as_ref().ok_or_else(|| {
            PreservationError::new(ErrorCode::Zip64, "local ZIP64 extra field missing")
        })?;
        if local_raw_uncomp == 0xFFFF_FFFF {
            let offset = layout.uncompressed.ok_or_else(|| {
                PreservationError::new(ErrorCode::Zip64, "local ZIP64 uncompressed size missing")
            })?;
            write_u64_at(&mut extra, offset, new_len)?;
        }
        if local_raw_comp == 0xFFFF_FFFF {
            let offset = layout.compressed.ok_or_else(|| {
                PreservationError::new(ErrorCode::Zip64, "local ZIP64 compressed size missing")
            })?;
            write_u64_at(&mut extra, offset, new_len)?;
        }
        let fixed_comp = if local_raw_comp == 0xFFFF_FFFF {
            0xFFFF_FFFF_u32
        } else {
            u32::try_from(new_len).map_err(|_| {
                PreservationError::new(
                    ErrorCode::Zip64,
                    "compressed size requires ZIP64 entry extra field",
                )
            })?
        };
        let fixed_uncomp = if local_raw_uncomp == 0xFFFF_FFFF {
            0xFFFF_FFFF_u32
        } else {
            u32::try_from(new_len).map_err(|_| {
                PreservationError::new(
                    ErrorCode::Zip64,
                    "uncompressed size requires ZIP64 entry extra field",
                )
            })?
        };
        (fixed_comp, fixed_uncomp)
    } else {
        let size = u32::try_from(new_len).map_err(|_| {
            PreservationError::new(
                ErrorCode::Zip64,
                "edited part requires a ZIP64 local size extra field",
            )
        })?;
        (size, size)
    };

    let name_len = u16::try_from(entry.name.len()).map_err(|_| {
        PreservationError::new(ErrorCode::ZipSyntax, "local filename length overflow")
    })?;
    let extra_len = u16::try_from(extra.len()).map_err(|_| {
        PreservationError::new(ErrorCode::ExtraField, "local extra-field length overflow")
    })?;
    let mut record = Vec::with_capacity(30 + entry.name.len() + extra.len() + new_part_bytes.len());
    record.extend_from_slice(&LOCAL_SIGNATURE.to_le_bytes());
    record.extend_from_slice(&entry.local.version_needed.to_le_bytes());
    record.extend_from_slice(&flags.to_le_bytes());
    record.extend_from_slice(&0_u16.to_le_bytes());
    record.extend_from_slice(&entry.local.mod_time.to_le_bytes());
    record.extend_from_slice(&entry.local.mod_date.to_le_bytes());
    record.extend_from_slice(&fixed_crc.to_le_bytes());
    record.extend_from_slice(&fixed_comp.to_le_bytes());
    record.extend_from_slice(&fixed_uncomp.to_le_bytes());
    record.extend_from_slice(&name_len.to_le_bytes());
    record.extend_from_slice(&extra_len.to_le_bytes());
    record.extend_from_slice(&entry.name);
    record.extend_from_slice(&extra);
    record.extend_from_slice(new_part_bytes);
    Ok(record)
}

#[allow(clippy::too_many_arguments)]
fn build_central_record(
    archive: &ParsedArchive<'_>,
    index: usize,
    entry: &CentralEntry,
    replacement: Option<&[u8]>,
    new_offset: u64,
    _limits: &Limits,
) -> Result<Vec<u8>> {
    let raw = &archive.source[entry.record_offset..entry.record_offset + entry.record_len];
    let mut record = raw.to_vec();
    if let Some(new_part_bytes) = replacement {
        let new_len = new_part_bytes.len() as u64;
        let new_crc = crc32(new_part_bytes);
        let flags = entry.flags & 0x0800;
        let layout = entry.zip64.clone();
        if entry.fixed_local_offset == 0xFFFF_FFFF {
            let offset = layout
                .as_ref()
                .and_then(|layout| layout.offset)
                .ok_or_else(|| {
                    PreservationError::new(ErrorCode::Zip64, "central ZIP64 offset field missing")
                })?;
            write_u64_in_record(&mut record, 46 + entry.name.len() + offset, new_offset)?;
        } else {
            let offset = u32::try_from(new_offset).map_err(|_| {
                PreservationError::new(
                    ErrorCode::Zip64,
                    "new offset requires ZIP64 central extra field",
                )
            })?;
            write_u32_in_record(&mut record, 42, offset)?;
        }
        if entry.fixed_compressed_size == 0xFFFF_FFFF {
            let offset = layout
                .as_ref()
                .and_then(|layout| layout.compressed)
                .ok_or_else(|| {
                    PreservationError::new(
                        ErrorCode::Zip64,
                        "central ZIP64 compressed size field missing",
                    )
                })?;
            write_u64_in_record(&mut record, 46 + entry.name.len() + offset, new_len)?;
            write_u32_in_record(&mut record, 20, 0xFFFF_FFFF)?;
        } else {
            let value = u32::try_from(new_len).map_err(|_| {
                PreservationError::new(
                    ErrorCode::Zip64,
                    "new compressed size requires ZIP64 central extra field",
                )
            })?;
            write_u32_in_record(&mut record, 20, value)?;
        }
        if entry.fixed_uncompressed_size == 0xFFFF_FFFF {
            let offset = layout
                .as_ref()
                .and_then(|layout| layout.uncompressed)
                .ok_or_else(|| {
                    PreservationError::new(
                        ErrorCode::Zip64,
                        "central ZIP64 uncompressed size field missing",
                    )
                })?;
            write_u64_in_record(&mut record, 46 + entry.name.len() + offset, new_len)?;
            write_u32_in_record(&mut record, 24, 0xFFFF_FFFF)?;
        } else {
            let value = u32::try_from(new_len).map_err(|_| {
                PreservationError::new(
                    ErrorCode::Zip64,
                    "new uncompressed size requires ZIP64 central extra field",
                )
            })?;
            write_u32_in_record(&mut record, 24, value)?;
        }
        write_u16_in_record(&mut record, 8, flags)?;
        write_u16_in_record(&mut record, 10, 0)?;
        write_u32_in_record(&mut record, 16, new_crc)?;
    } else if entry.fixed_local_offset == 0xFFFF_FFFF {
        let offset = entry
            .zip64
            .as_ref()
            .and_then(|layout| layout.offset)
            .ok_or_else(|| {
                PreservationError::new(ErrorCode::Zip64, "central ZIP64 offset field missing")
            })?;
        write_u64_in_record(&mut record, 46 + entry.name.len() + offset, new_offset)?;
    } else {
        let value = u32::try_from(new_offset).map_err(|_| {
            PreservationError::new(
                ErrorCode::Zip64,
                "new offset requires ZIP64 central extra field",
            )
        })?;
        write_u32_in_record(&mut record, 42, value)?;
    }

    // Keep the per-entry comment and all non-structural metadata byte-identical.
    let record_len = usize::from(read_u16(&record, 28)?)
        + usize::from(read_u16(&record, 30)?)
        + usize::from(read_u16(&record, 32)?)
        + 46;
    if record_len != record.len() {
        return err(
            ErrorCode::ReopenValidation,
            "central record length mismatch",
        );
    }
    if read_u32(&record, 0)? != CENTRAL_SIGNATURE {
        return err(
            ErrorCode::ReopenValidation,
            "central record signature corrupted during rebuild",
        );
    }
    let _ = index;
    Ok(record)
}

fn write_u16_in_record(record: &mut [u8], offset: usize, value: u16) -> Result<()> {
    let slot = record.get_mut(offset..offset + 2).ok_or_else(|| {
        PreservationError::new(ErrorCode::ZipSyntax, "central record field out of bounds")
    })?;
    slot.copy_from_slice(&value.to_le_bytes());
    Ok(())
}

fn write_u32_in_record(record: &mut [u8], offset: usize, value: u32) -> Result<()> {
    let slot = record.get_mut(offset..offset + 4).ok_or_else(|| {
        PreservationError::new(ErrorCode::ZipSyntax, "central record field out of bounds")
    })?;
    slot.copy_from_slice(&value.to_le_bytes());
    Ok(())
}

fn write_u64_in_record(record: &mut [u8], offset: usize, value: u64) -> Result<()> {
    let slot = record.get_mut(offset..offset + 8).ok_or_else(|| {
        PreservationError::new(ErrorCode::ZipSyntax, "central record field out of bounds")
    })?;
    slot.copy_from_slice(&value.to_le_bytes());
    Ok(())
}

fn write_u64_at(extra: &mut [u8], offset: usize, value: u64) -> Result<()> {
    let slot = extra.get_mut(offset..offset + 8).ok_or_else(|| {
        PreservationError::new(
            ErrorCode::ExtraField,
            "ZIP64 extra-field slot out of bounds",
        )
    })?;
    slot.copy_from_slice(&value.to_le_bytes());
    Ok(())
}
