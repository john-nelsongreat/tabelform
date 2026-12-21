use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::cancel::{Cancellation, check_cancel};
use crate::crc32::crc32;
use crate::error::{ErrorCode, PreservationError, Result, err};
use crate::limits::Limits;
use crate::opc::{self, PackageInfo, SheetInfo};
use crate::worksheet::{self, CellValue, WorksheetPatch};
use crate::zip::{self, CentralEntry, ParsedArchive};

static STAGE_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Debug)]
pub struct EditRequest {
    pub sheet_name: String,
    pub cell_ref: String,
    pub value: CellValue,
}

impl EditRequest {
    pub fn new(
        sheet_name: impl Into<String>,
        cell_ref: impl Into<String>,
        value: CellValue,
    ) -> Self {
        Self {
            sheet_name: sheet_name.into(),
            cell_ref: cell_ref.into(),
            value,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SheetSummary {
    pub name: String,
    pub sheet_id: u32,
    pub state: String,
    pub relationship_id: String,
    pub part: String,
}

impl From<SheetInfo> for SheetSummary {
    fn from(value: SheetInfo) -> Self {
        Self {
            name: value.name,
            sheet_id: value.sheet_id,
            state: value.state,
            relationship_id: value.relationship_id,
            part: value.part,
        }
    }
}

#[derive(Clone, Debug)]
pub struct WorkbookSummary {
    pub entries: usize,
    pub expanded_bytes: u64,
    pub zip64: bool,
    pub archive_comment_present: bool,
    pub archive_comment_len: usize,
    pub workbook_part: String,
    pub sheets: Vec<SheetSummary>,
}

#[derive(Clone, Debug)]
pub struct EditReport {
    pub source_bytes: u64,
    pub output_bytes: u64,
    pub source_entries: usize,
    pub output_entries: usize,
    pub source_zip64: bool,
    pub output_zip64: bool,
    pub archive_comment_preserved: bool,
    pub edited_sheet: String,
    pub edited_sheet_id: u32,
    pub edited_sheet_state: String,
    pub edited_part: String,
    pub shared_strings_part: Option<String>,
    pub edited_cell: String,
    pub value_kind: &'static str,
    pub untouched_local_records_byte_identical: usize,
    pub untouched_central_records_preserved_except_offsets: usize,
    pub edited_worksheet_outside_cell_byte_identical: bool,
    pub patched_worksheet_expanded_bytes: u64,
}

#[derive(Clone, Debug)]
pub struct EditOutput {
    pub bytes: Vec<u8>,
    pub report: EditReport,
}

impl EditReport {
    pub fn to_json(&self) -> String {
        format!(
            "{{\"ok\":true,\"sourceBytes\":{},\"outputBytes\":{},\"sourceEntries\":{},\"outputEntries\":{},\"sourceZip64\":{},\"outputZip64\":{},\"archiveCommentPreserved\":{},\"editedSheet\":\"{}\",\"editedSheetId\":{},\"editedSheetState\":\"{}\",\"editedPart\":\"{}\",\"sharedStringsPart\":\"{}\",\"editedCell\":\"{}\",\"valueKind\":\"{}\",\"untouchedLocalRecordsByteIdentical\":{},\"untouchedCentralRecordsPreservedExceptOffsets\":{},\"editedWorksheetOutsideCellByteIdentical\":{},\"patchedWorksheetExpandedBytes\":{}}}",
            self.source_bytes,
            self.output_bytes,
            self.source_entries,
            self.output_entries,
            self.source_zip64,
            self.output_zip64,
            self.archive_comment_preserved,
            json_escape(&self.edited_sheet),
            self.edited_sheet_id,
            json_escape(&self.edited_sheet_state),
            json_escape(&self.edited_part),
            json_escape(self.shared_strings_part.as_deref().unwrap_or("")),
            json_escape(&self.edited_cell),
            json_escape(self.value_kind),
            self.untouched_local_records_byte_identical,
            self.untouched_central_records_preserved_except_offsets,
            self.edited_worksheet_outside_cell_byte_identical,
            self.patched_worksheet_expanded_bytes
        )
    }
}

impl WorkbookSummary {
    pub fn to_json(&self) -> String {
        let sheets = self
            .sheets
            .iter()
            .map(|sheet| {
                format!(
                    "{{\"name\":\"{}\",\"sheetId\":{},\"state\":\"{}\",\"relationshipId\":\"{}\",\"part\":\"{}\"}}",
                    json_escape(&sheet.name),
                    sheet.sheet_id,
                    json_escape(&sheet.state),
                    json_escape(&sheet.relationship_id),
                    json_escape(&sheet.part)
                )
            })
            .collect::<Vec<_>>()
            .join(",");
        format!(
            "{{\"ok\":true,\"entries\":{},\"expandedBytes\":{},\"zip64\":{},\"archiveCommentPresent\":{},\"archiveCommentLen\":{},\"workbookPart\":\"{}\",\"sheets\":[{}]}}",
            self.entries,
            self.expanded_bytes,
            self.zip64,
            self.archive_comment_present,
            self.archive_comment_len,
            json_escape(&self.workbook_part),
            sheets
        )
    }
}

pub(crate) fn json_escape(raw: &str) -> String {
    let mut output = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '"' => output.push_str("\\\""),
            '\\' => output.push_str("\\\\"),
            '\n' => output.push_str("\\n"),
            '\r' => output.push_str("\\r"),
            '\t' => output.push_str("\\t"),
            ch if (ch as u32) < 0x20 => output.push_str(&format!("\\u{:04x}", ch as u32)),
            ch => output.push(ch),
        }
    }
    output
}

pub fn inspect_workbook(
    source: &[u8],
    limits: &Limits,
    cancel: &dyn Cancellation,
) -> Result<WorkbookSummary> {
    limits.check_input(source.len(), cancel)?;
    let archive = zip::parse_and_validate(source, limits, cancel)?;
    let package = opc::validate_package(&archive, limits, cancel)?;
    Ok(WorkbookSummary {
        entries: archive.entries.len(),
        expanded_bytes: archive.total_expanded,
        zip64: archive.eocd.had_zip64,
        archive_comment_present: !archive.eocd.comment.is_empty(),
        archive_comment_len: archive.eocd.comment.len(),
        workbook_part: package.workbook_part,
        sheets: package.sheets.into_iter().map(SheetSummary::from).collect(),
    })
}

pub fn inspect_workbook_file(
    source_path: &Path,
    limits: &Limits,
    cancel: &dyn Cancellation,
) -> Result<WorkbookSummary> {
    let source = read_bounded_file(source_path, limits, cancel)?;
    inspect_workbook(&source, limits, cancel)
}

pub fn edit_workbook_cell(
    source: &[u8],
    request: &EditRequest,
    limits: &Limits,
    cancel: &dyn Cancellation,
) -> Result<EditOutput> {
    let mut batch = edit_workbook_cells(source, std::slice::from_ref(request), limits, cancel)?;
    let report = batch.reports.pop().ok_or_else(|| {
        PreservationError::new(
            ErrorCode::ReopenValidation,
            "single-cell transaction returned no edit report",
        )
    })?;
    Ok(EditOutput {
        bytes: batch.bytes,
        report,
    })
}

/// A validated, externally atomic batch of existing-workbook cell edits.
///
/// All requested worksheet and sharedStrings replacements are staged in memory
/// and written through one ZIP package rebuild. The source workbook is parsed
/// once, no intermediate workbook is exposed, and output is returned only after
/// the combined package reopens and every changed/untouched record is verified.
#[derive(Clone, Debug)]
pub struct BatchEditOutput {
    pub bytes: Vec<u8>,
    pub reports: Vec<EditReport>,
}

struct WorksheetBatch {
    sheet: SheetInfo,
    original_xml: Vec<u8>,
    current_xml: Vec<u8>,
    edits: Vec<(String, CellValue)>,
}

struct BatchCellMetadata {
    worksheet_index: usize,
    cell_ref: String,
    value_kind: &'static str,
    changed_shared_strings: bool,
}

pub fn edit_workbook_cells(
    source: &[u8],
    requests: &[EditRequest],
    limits: &Limits,
    cancel: &dyn Cancellation,
) -> Result<BatchEditOutput> {
    limits.check_input(source.len(), cancel)?;
    if requests.is_empty() {
        return err(
            ErrorCode::InvalidArgument,
            "batch edit requires at least one cell request",
        );
    }

    let mut seen = std::collections::HashSet::with_capacity(requests.len());
    let mut canonical_cells = Vec::with_capacity(requests.len());
    for request in requests {
        let cell = worksheet::canonical_cell_ref(&request.cell_ref)?;
        let key = (request.sheet_name.to_lowercase(), cell.clone());
        if !seen.insert(key) {
            return err(
                ErrorCode::InvalidArgument,
                format!(
                    "duplicate cell target in batch: {}!{cell}",
                    request.sheet_name
                ),
            );
        }
        canonical_cells.push(cell);
    }

    let archive = zip::parse_and_validate(source, limits, cancel)?;
    let package_before = opc::validate_package(&archive, limits, cancel)?;
    let mut worksheets: Vec<WorksheetBatch> = Vec::new();
    let mut cell_metadata = Vec::with_capacity(requests.len());
    let mut shared_string_indices = Vec::new();

    for (request_index, request) in requests.iter().enumerate() {
        check_cancel(cancel)?;
        let sheet = package_before.find_sheet(&request.sheet_name)?.clone();
        let worksheet_index = if let Some(index) = worksheets
            .iter()
            .position(|batch| batch.sheet.part == sheet.part)
        {
            index
        } else {
            let entry = archive
                .entry_by_canonical_name(&sheet.part)
                .ok_or_else(|| {
                    PreservationError::new(
                        ErrorCode::OpcValidation,
                        format!("resolved worksheet part is missing: {}", sheet.part),
                    )
                })?;
            let original_xml = zip::expand_entry(&archive, entry, limits, cancel)?;
            worksheets.push(WorksheetBatch {
                sheet,
                original_xml: original_xml.clone(),
                current_xml: original_xml,
                edits: Vec::new(),
            });
            worksheets.len() - 1
        };

        let patch = worksheet::patch_worksheet(
            &worksheets[worksheet_index].current_xml,
            &request.cell_ref,
            &request.value,
            limits,
        )?;
        if patch.new_xml.len() as u64 > limits.max_part_expanded_bytes {
            return err(
                ErrorCode::LimitExceeded,
                format!(
                    "patched worksheet expands to {} bytes; limit is {} bytes",
                    patch.new_xml.len(),
                    limits.max_part_expanded_bytes
                ),
            );
        }
        if let Some(index) = patch.shared_string_index {
            shared_string_indices.push(index);
        }
        worksheets[worksheet_index].current_xml = patch.new_xml;
        worksheets[worksheet_index]
            .edits
            .push((canonical_cells[request_index].clone(), request.value.clone()));
        cell_metadata.push(BatchCellMetadata {
            worksheet_index,
            cell_ref: canonical_cells[request_index].clone(),
            value_kind: request.value.kind(),
            changed_shared_strings: patch.shared_string_index.is_some(),
        });
    }

    let updated_shared_strings = if shared_string_indices.is_empty() {
        None
    } else {
        let shared_part = package_before.shared_strings_part.as_ref().ok_or_else(|| {
            PreservationError::new(
                ErrorCode::SharedStringCell,
                "shared-string target has no workbook sharedStrings relationship",
            )
        })?;
        let shared_entry = archive
            .entry_by_canonical_name(shared_part)
            .ok_or_else(|| {
                PreservationError::new(
                    ErrorCode::SharedStringCell,
                    "sharedStrings relationship points to a missing package part",
                )
            })?;
        let mut shared_xml = zip::expand_entry(&archive, shared_entry, limits, cancel)?;
        for index in shared_string_indices {
            check_cancel(cancel)?;
            shared_xml = crate::shared_strings::decrement_reference_count(&shared_xml, index)?;
        }
        if shared_xml.len() as u64 > limits.max_part_expanded_bytes {
            return err(
                ErrorCode::LimitExceeded,
                "updated sharedStrings part exceeds the expanded-part limit",
            );
        }
        Some((shared_part.clone(), shared_xml))
    };

    let mut replacements: Vec<(String, Vec<u8>)> = worksheets
        .iter()
        .map(|batch| (batch.sheet.part.clone(), batch.current_xml.clone()))
        .collect();
    if let Some((part, bytes)) = &updated_shared_strings {
        replacements.push((part.clone(), bytes.clone()));
    }
    let replacement_refs: Vec<(&str, &[u8])> = replacements
        .iter()
        .map(|(part, bytes)| (part.as_str(), bytes.as_slice()))
        .collect();
    let output = zip::rebuild_with_replacements(&archive, &replacement_refs, limits, cancel)?;

    let reopened = zip::parse_and_validate(&output, limits, cancel)?;
    let package_after = opc::validate_package(&reopened, limits, cancel)?;
    let verified = verify_reopened_batch(
        &archive,
        &reopened,
        &package_before,
        &package_after,
        &worksheets,
        updated_shared_strings
            .as_ref()
            .map(|(part, bytes)| (part.as_str(), bytes.as_slice())),
        limits,
        cancel,
    )?;

    let mut reports = Vec::with_capacity(requests.len());
    for metadata in cell_metadata {
        let batch = &worksheets[metadata.worksheet_index];
        reports.push(EditReport {
            source_bytes: source.len() as u64,
            output_bytes: output.len() as u64,
            source_entries: archive.entries.len(),
            output_entries: reopened.entries.len(),
            source_zip64: archive.eocd.had_zip64,
            output_zip64: reopened.eocd.had_zip64,
            archive_comment_preserved: verified.archive_comment_preserved,
            edited_sheet: batch.sheet.name.clone(),
            edited_sheet_id: batch.sheet.sheet_id,
            edited_sheet_state: batch.sheet.state.clone(),
            edited_part: batch.sheet.part.clone(),
            shared_strings_part: if metadata.changed_shared_strings {
                updated_shared_strings.as_ref().map(|(part, _)| part.clone())
            } else {
                None
            },
            edited_cell: metadata.cell_ref,
            value_kind: metadata.value_kind,
            untouched_local_records_byte_identical: verified.untouched_local_records,
            untouched_central_records_preserved_except_offsets: verified.untouched_central_records,
            edited_worksheet_outside_cell_byte_identical: verified.worksheet_outside_cell,
            patched_worksheet_expanded_bytes: batch.current_xml.len() as u64,
        });
    }

    check_cancel(cancel)?;
    Ok(BatchEditOutput {
        bytes: output,
        reports,
    })
}

pub fn edit_workbook_cell_file(
    source_path: &Path,
    output_path: &Path,
    request: &EditRequest,
    limits: &Limits,
    cancel: &dyn Cancellation,
) -> Result<EditReport> {
    if output_path.exists() {
        return err(
            ErrorCode::InvalidArgument,
            format!(
                "output path already exists; refusing to overwrite: {}",
                output_path.display()
            ),
        );
    }
    let source = read_bounded_file(source_path, limits, cancel)?;
    let output = edit_workbook_cell(&source, request, limits, cancel)?;
    let expected_bytes = output.bytes;
    let report = output.report;

    let parent = output_path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    if !parent.is_dir() {
        return err(
            ErrorCode::Staging,
            format!("output directory does not exist: {}", parent.display()),
        );
    }
    let (mut file, stage_path, stage_guard) = create_stage_file(parent)?;
    let stage_result: Result<()> = (|| {
        let mut offset = 0_usize;
        while offset < expected_bytes.len() {
            check_cancel(cancel)?;
            let end = (offset + 64 * 1024).min(expected_bytes.len());
            file.write_all(&expected_bytes[offset..end])?;
            offset = end;
        }
        file.flush()?;
        file.sync_all()?;
        drop(file);
        check_cancel(cancel)?;

        let staged_bytes = read_bounded_file(&stage_path, limits, cancel)?;
        if staged_bytes != expected_bytes {
            return err(
                ErrorCode::ReopenValidation,
                "staged output bytes differ from the validated output",
            );
        }
        let reopened = zip::parse_and_validate(&staged_bytes, limits, cancel)?;
        let package = opc::validate_package(&reopened, limits, cancel)?;
        let sheet = package.find_sheet(&request.sheet_name)?;
        let entry = reopened
            .entry_by_canonical_name(&sheet.part)
            .ok_or_else(|| {
                PreservationError::new(
                    ErrorCode::ReopenValidation,
                    "staged output lost the edited worksheet part",
                )
            })?;
        let xml = zip::expand_entry(&reopened, entry, limits, cancel)?;
        let idempotent =
            worksheet::patch_worksheet(&xml, &request.cell_ref, &request.value, limits)?;
        if idempotent.new_xml != xml {
            return err(
                ErrorCode::ReopenValidation,
                "staged output does not contain the requested cell value",
            );
        }
        check_cancel(cancel)?;
        if output_path.exists() {
            return err(
                ErrorCode::InvalidArgument,
                format!(
                    "output path appeared during staging; refusing to overwrite: {}",
                    output_path.display()
                ),
            );
        }
        fs::rename(&stage_path, output_path).map_err(|error| {
            PreservationError::new(
                ErrorCode::Staging,
                format!(
                    "cannot publish staged output to {}: {error}",
                    output_path.display()
                ),
            )
        })?;
        stage_guard.disarm();
        Ok(())
    })();
    stage_result?;
    Ok(report)
}

struct StageGuard {
    path: Option<PathBuf>,
}

impl StageGuard {
    fn disarm(mut self) {
        self.path = None;
    }
}

impl Drop for StageGuard {
    fn drop(&mut self) {
        if let Some(path) = self.path.take() {
            let _ = fs::remove_file(path);
        }
    }
}

fn create_stage_file(parent: &Path) -> Result<(File, PathBuf, StageGuard)> {
    for _ in 0..32 {
        let counter = STAGE_COUNTER.fetch_add(1, Ordering::Relaxed);
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |duration| duration.as_nanos());
        let candidate = parent.join(format!(
            ".tabelform-preservation-stage-{}-{nanos}-{counter}.tmp",
            std::process::id()
        ));
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&candidate)
        {
            Ok(file) => {
                let guard = StageGuard {
                    path: Some(candidate.clone()),
                };
                return Ok((file, candidate, guard));
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => {
                return err(
                    ErrorCode::Staging,
                    format!(
                        "cannot create staged output in {}: {error}",
                        parent.display()
                    ),
                );
            }
        }
    }
    err(
        ErrorCode::Staging,
        format!(
            "cannot allocate a unique staged output name in {}",
            parent.display()
        ),
    )
}

fn read_bounded_file(path: &Path, limits: &Limits, cancel: &dyn Cancellation) -> Result<Vec<u8>> {
    check_cancel(cancel)?;
    let metadata = fs::metadata(path)?;
    if metadata.len() > limits.max_input_bytes {
        return err(
            ErrorCode::InputTooLarge,
            format!(
                "input file is {} bytes; limit is {} bytes",
                metadata.len(),
                limits.max_input_bytes
            ),
        );
    }
    let file = File::open(path)?;
    let mut limited = file.take(limits.max_input_bytes.saturating_add(1));
    let mut capacity = usize::try_from(metadata.len()).map_err(|_| {
        PreservationError::new(ErrorCode::InputTooLarge, "input does not fit in memory")
    })?;
    if capacity > 1024 * 1024 {
        capacity = 1024 * 1024;
    }
    let mut bytes = Vec::with_capacity(capacity);
    limited.read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limits.max_input_bytes {
        return err(
            ErrorCode::InputTooLarge,
            format!(
                "input file exceeds the {} byte limit",
                limits.max_input_bytes
            ),
        );
    }
    check_cancel(cancel)?;
    Ok(bytes)
}

struct VerifiedOutput {
    untouched_local_records: usize,
    untouched_central_records: usize,
    archive_comment_preserved: bool,
    worksheet_outside_cell: bool,
}

#[allow(clippy::too_many_arguments)]
fn verify_reopened(
    original: &ParsedArchive<'_>,
    reopened: &ParsedArchive<'_>,
    package_before: &PackageInfo,
    package_after: &PackageInfo,
    edited_sheet: &SheetInfo,
    patch: &WorksheetPatch,
    request: &EditRequest,
    original_sheet_xml: &[u8],
    additional_changed: Option<(&str, &[u8])>,
    limits: &Limits,
    cancel: &dyn Cancellation,
) -> Result<VerifiedOutput> {
    check_cancel(cancel)?;
    if package_before.workbook_part != package_after.workbook_part
        || package_before.sheets != package_after.sheets
        || package_before.shared_strings_part != package_after.shared_strings_part
    {
        return err(
            ErrorCode::ReopenValidation,
            "reopened package workbook or worksheet graph changed unexpectedly",
        );
    }
    if original.entries.len() != reopened.entries.len() {
        return err(
            ErrorCode::ReopenValidation,
            "reopened archive entry count changed unexpectedly",
        );
    }
    if original.eocd.had_zip64 != reopened.eocd.had_zip64 {
        return err(
            ErrorCode::Zip64,
            "ZIP64 route changed during preservation rebuild",
        );
    }
    match (&original.eocd.zip64, &reopened.eocd.zip64) {
        (Some(before), Some(after)) => {
            if before.extensible != after.extensible
                || before.version_made_by != after.version_made_by
                || before.version_needed != after.version_needed
            {
                return err(
                    ErrorCode::ReopenValidation,
                    "ZIP64 extensible data sector or version fields changed during rebuild",
                );
            }
        }
        (None, None) => {}
        _ => {
            return err(
                ErrorCode::Zip64,
                "ZIP64 end structure presence changed during rebuild",
            );
        }
    }
    let archive_comment_preserved = original.eocd.comment == reopened.eocd.comment;
    if !archive_comment_preserved {
        return err(
            ErrorCode::ReopenValidation,
            "archive comment changed during rebuild",
        );
    }

    let mut edited_index = None;
    let mut additional_index = None;
    for index in 0..original.entries.len() {
        check_cancel(cancel)?;
        let before = &original.entries[index];
        let after = &reopened.entries[index];
        if before.canonical_name != after.canonical_name
            || before.name != after.name
            || before.index != after.index
        {
            return err(
                ErrorCode::ReopenValidation,
                format!("central-directory entry order or name changed at index {index}"),
            );
        }
        if before.canonical_name == edited_sheet.part {
            edited_index = Some(index);
            verify_changed_entry(original, reopened, before, after, patch, limits, cancel)?;
        } else if additional_changed.is_some_and(|(part, _)| before.canonical_name == part) {
            additional_index = Some(index);
            let (_, expected_bytes) = additional_changed.expect("additional part was matched");
            let additional_patch = WorksheetPatch {
                new_xml: expected_bytes.to_vec(),
                old_span: 0..0,
                replacement_len: expected_bytes.len(),
                shared_string_index: None,
            };
            verify_changed_entry(
                original,
                reopened,
                before,
                after,
                &additional_patch,
                limits,
                cancel,
            )?;
        } else {
            let before_local = &original.source[before.local.offset..before.local.record_end];
            let after_local = &reopened.source[after.local.offset..after.local.record_end];
            if before_local != after_local {
                return err(
                    ErrorCode::ReopenValidation,
                    format!(
                        "untouched local ZIP record changed for {:?}",
                        before.name_str
                    ),
                );
            }
            let before_central =
                &original.source[before.record_offset..before.record_offset + before.record_len];
            let after_central =
                &reopened.source[after.record_offset..after.record_offset + after.record_len];
            let ranges = allowed_central_ranges(before, false);
            if !bytes_equal_except(before_central, after_central, &ranges) {
                return err(
                    ErrorCode::ReopenValidation,
                    format!(
                        "untouched central-directory metadata changed for {:?}",
                        before.name_str
                    ),
                );
            }
        }
    }
    let edited_index = edited_index.ok_or_else(|| {
        PreservationError::new(
            ErrorCode::ReopenValidation,
            "edited worksheet part disappeared from the reopened archive",
        )
    })?;
    let _ = edited_index;
    if additional_changed.is_some() && additional_index.is_none() {
        return err(
            ErrorCode::ReopenValidation,
            "additional edited package part disappeared from the reopened archive",
        );
    }

    // Re-open the edited worksheet XML directly and assert that patching it again is byte-idempotent.
    let edited_after = reopened
        .entry_by_canonical_name(&edited_sheet.part)
        .ok_or_else(|| {
            PreservationError::new(
                ErrorCode::ReopenValidation,
                "edited part missing after reopen",
            )
        })?;
    let reopened_xml = zip::expand_entry(reopened, edited_after, limits, cancel)?;
    if reopened_xml != patch.new_xml {
        return err(
            ErrorCode::ReopenValidation,
            "reopened worksheet XML does not match the validated patched bytes",
        );
    }
    let idempotent =
        worksheet::patch_worksheet(&reopened_xml, &request.cell_ref, &request.value, limits)?;
    if idempotent.new_xml != reopened_xml {
        return err(
            ErrorCode::ReopenValidation,
            "reopened worksheet does not contain the requested cell value",
        );
    }

    let outside = patch.old_span.start <= original_sheet_xml.len()
        && patch.old_span.end <= original_sheet_xml.len()
        && reopened_xml.len()
            == original_sheet_xml.len() - patch.old_span.len() + patch.replacement_len
        && reopened_xml[..patch.old_span.start] == original_sheet_xml[..patch.old_span.start]
        && reopened_xml[patch.old_span.start + patch.replacement_len..]
            == original_sheet_xml[patch.old_span.end..];
    if !outside {
        return err(
            ErrorCode::ReopenValidation,
            "edited worksheet bytes outside the replacement span changed",
        );
    }

    let changed_part_count = if additional_changed.is_some() { 2 } else { 1 };
    Ok(VerifiedOutput {
        untouched_local_records: original.entries.len().saturating_sub(changed_part_count),
        untouched_central_records: original.entries.len().saturating_sub(changed_part_count),
        archive_comment_preserved,
        worksheet_outside_cell: outside,
    })
}

fn verify_changed_entry(
    original: &ParsedArchive<'_>,
    reopened: &ParsedArchive<'_>,
    before: &CentralEntry,
    after: &CentralEntry,
    patch: &WorksheetPatch,
    limits: &Limits,
    cancel: &dyn Cancellation,
) -> Result<()> {
    let before_central =
        &original.source[before.record_offset..before.record_offset + before.record_len];
    let after_central =
        &reopened.source[after.record_offset..after.record_offset + after.record_len];
    let ranges = allowed_central_ranges(before, true);
    if !bytes_equal_except(before_central, after_central, &ranges) {
        return err(
            ErrorCode::ReopenValidation,
            "edited central-directory record changed fields outside the allowed update span",
        );
    }
    let expected_flags = before.flags & 0x0800;
    if after.method != 0
        || after.flags != expected_flags
        || after.crc32 != crc32(&patch.new_xml)
        || after.compressed_size != patch.new_xml.len() as u64
        || after.uncompressed_size != patch.new_xml.len() as u64
        || after.local.has_descriptor
        || after.local.method != 0
        || after.local.flags != expected_flags
    {
        return err(
            ErrorCode::ReopenValidation,
            "edited ZIP entry metadata does not match the rewritten worksheet",
        );
    }
    if before.zip64.is_some() != after.zip64.is_some() {
        return err(
            ErrorCode::Zip64,
            "edited entry ZIP64 extra-field routing changed unexpectedly",
        );
    }
    if before.local.extra.len() != after.local.extra.len() {
        return err(
            ErrorCode::ExtraField,
            "edited local extra-field length changed unexpectedly",
        );
    }
    // Local extra fields are preserved independently; only ZIP64 size slots may be rewritten.
    let before_local_extra = &original.source
        [before.local.data_start - before.local.extra.len()..before.local.data_start];
    let after_local_extra =
        &reopened.source[after.local.data_start - after.local.extra.len()..after.local.data_start];
    let before_local_extra_ranges = local_extra_relative_ranges(&before.local.zip64);
    let after_local_extra_ranges = local_extra_relative_ranges(&after.local.zip64);
    if before_local_extra_ranges != after_local_extra_ranges {
        return err(
            ErrorCode::ExtraField,
            "edited local ZIP64 extra-field layout changed unexpectedly",
        );
    }
    if !bytes_equal_except(
        before_local_extra,
        after_local_extra,
        &before_local_extra_ranges,
    ) {
        return err(
            ErrorCode::ReopenValidation,
            "edited local extra fields changed outside ZIP64 size slots",
        );
    }
    let expanded = zip::expand_entry(reopened, after, limits, cancel)?;
    if expanded != patch.new_xml {
        return err(
            ErrorCode::ReopenValidation,
            "edited worksheet payload does not round-trip exactly",
        );
    }
    if before_central.len() != after_central.len() {
        return err(
            ErrorCode::ReopenValidation,
            "edited central record length changed",
        );
    }
    Ok(())
}

fn local_extra_relative_ranges(zip64: &Option<zip::Zip64Layout>) -> Vec<(usize, usize)> {
    let mut ranges = Vec::new();
    if let Some(layout) = zip64 {
        if let Some(offset) = layout.uncompressed {
            ranges.push((offset, offset + 8));
        }
        if let Some(offset) = layout.compressed {
            ranges.push((offset, offset + 8));
        }
    }
    ranges.sort_unstable();
    ranges
}

fn allowed_central_ranges(entry: &CentralEntry, changed: bool) -> Vec<(usize, usize)> {
    let mut ranges = Vec::new();
    let extra_base = 46 + entry.name.len();
    if changed {
        ranges.push((8, 10));
        ranges.push((10, 12));
        ranges.push((16, 20));
        ranges.push((20, 24));
        ranges.push((24, 28));
        ranges.push((42, 46));
        if let Some(layout) = &entry.zip64 {
            if let Some(offset) = layout.uncompressed {
                ranges.push((extra_base + offset, extra_base + offset + 8));
            }
            if let Some(offset) = layout.compressed {
                ranges.push((extra_base + offset, extra_base + offset + 8));
            }
            if let Some(offset) = layout.offset {
                ranges.push((extra_base + offset, extra_base + offset + 8));
            }
        }
    } else if entry.fixed_local_offset == 0xFFFF_FFFF {
        if let Some(offset) = entry.zip64.as_ref().and_then(|layout| layout.offset) {
            ranges.push((extra_base + offset, extra_base + offset + 8));
        }
    } else {
        ranges.push((42, 46));
    }
    ranges.sort_unstable();
    ranges
}

fn bytes_equal_except(left: &[u8], right: &[u8], ranges: &[(usize, usize)]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    for (index, (a, b)) in left.iter().zip(right.iter()).enumerate() {
        if a != b
            && !ranges
                .iter()
                .any(|(start, end)| index >= *start && index < *end)
        {
            return false;
        }
    }
    true
}
