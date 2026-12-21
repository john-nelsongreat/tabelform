use std::borrow::Cow;
use std::ops::Range;

use crate::error::{ErrorCode, PreservationError, Result, err};
use crate::limits::Limits;
use crate::xml::{AttrIter, XmlEvent, escape_xml_text, scan_xml};

pub const MAIN_NS: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL_NS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

#[derive(Clone, Debug, PartialEq)]
pub enum CellValue {
    Blank,
    Number(f64),
    Boolean(bool),
    Text(String),
}

impl CellValue {
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Blank => "blank",
            Self::Number(_) => "number",
            Self::Boolean(_) => "boolean",
            Self::Text(_) => "text",
        }
    }

    pub fn parse(kind: &str, raw: &str) -> Result<Self> {
        match kind {
            "blank" | "empty" => Ok(Self::Blank),
            "text" | "string" | "inlineStr" => Ok(Self::Text(raw.to_owned())),
            "number" | "numeric" => {
                let number = raw.parse::<f64>().map_err(|_| {
                    PreservationError::new(
                        ErrorCode::InvalidArgument,
                        format!("invalid numeric cell value {raw:?}"),
                    )
                })?;
                if !number.is_finite() {
                    return err(ErrorCode::InvalidArgument, "cell number must be finite");
                }
                Ok(Self::Number(number))
            }
            "boolean" | "bool" => match raw.to_ascii_lowercase().as_str() {
                "true" | "1" => Ok(Self::Boolean(true)),
                "false" | "0" => Ok(Self::Boolean(false)),
                _ => err(
                    ErrorCode::InvalidArgument,
                    format!("invalid boolean cell value {raw:?}; expected true or false"),
                ),
            },
            other => err(
                ErrorCode::InvalidArgument,
                format!("unsupported cell value type {other:?}"),
            ),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct CellRef {
    row: u32,
    col: u32,
}

impl CellRef {
    fn canonical(self) -> String {
        let mut col = self.col;
        let mut letters = Vec::new();
        while col > 0 {
            let remainder = (col - 1) % 26;
            letters.push((b'A' + remainder as u8) as char);
            col = (col - 1) / 26;
        }
        letters.reverse();
        let mut out: String = letters.into_iter().collect();
        out.push_str(&self.row.to_string());
        out
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct CellRange {
    start: CellRef,
    end: CellRef,
}

impl CellRange {
    fn contains(self, cell: CellRef) -> bool {
        cell.row >= self.start.row
            && cell.row <= self.end.row
            && cell.col >= self.start.col
            && cell.col <= self.end.col
    }
}

fn parse_cell_ref(raw: &str) -> Result<CellRef> {
    if raw.is_empty() || raw.contains('$') {
        return err(
            ErrorCode::InvalidArgument,
            format!("invalid cell reference {raw:?}"),
        );
    }
    let bytes = raw.as_bytes();
    let mut pos = 0;
    while pos < bytes.len() && bytes[pos].is_ascii_alphabetic() {
        pos += 1;
    }
    if pos == 0 || pos > 3 || pos == bytes.len() {
        return err(
            ErrorCode::InvalidArgument,
            format!("invalid cell reference {raw:?}"),
        );
    }
    let mut col = 0_u32;
    for &byte in &bytes[..pos] {
        let upper = byte.to_ascii_uppercase();
        if !upper.is_ascii_uppercase() {
            return err(
                ErrorCode::InvalidArgument,
                format!("invalid cell reference {raw:?}"),
            );
        }
        col = col
            .checked_mul(26)
            .and_then(|value| value.checked_add(u32::from(upper - b'A' + 1)))
            .ok_or_else(|| {
                PreservationError::new(ErrorCode::InvalidArgument, "cell column overflow")
            })?;
    }
    if col == 0 || col > 16_384 {
        return err(
            ErrorCode::InvalidArgument,
            format!("cell column out of range in {raw:?}"),
        );
    }
    let row_text = &raw[pos..];
    if !row_text.bytes().all(|byte| byte.is_ascii_digit()) {
        return err(
            ErrorCode::InvalidArgument,
            format!("invalid cell row in {raw:?}"),
        );
    }
    let row = row_text.parse::<u32>().map_err(|_| {
        PreservationError::new(
            ErrorCode::InvalidArgument,
            format!("invalid cell row in {raw:?}"),
        )
    })?;
    if row == 0 || row > 1_048_576 {
        return err(
            ErrorCode::InvalidArgument,
            format!("cell row out of range in {raw:?}"),
        );
    }
    Ok(CellRef { row, col })
}

pub(crate) fn canonical_cell_ref(raw: &str) -> Result<String> {
    Ok(parse_cell_ref(raw)?.canonical())
}

fn row_has_only_reference_and_spans(attrs_raw: &str) -> bool {
    let mut remaining = attrs_raw.trim();
    while !remaining.is_empty() {
        let name_end = remaining
            .find(|character: char| character.is_whitespace() || character == '=')
            .unwrap_or(remaining.len());
        let name = &remaining[..name_end];
        if name != "r" && name != "spans" {
            return false;
        }
        remaining = remaining[name_end..].trim_start();
        let Some(after_equals) = remaining.strip_prefix('=') else {
            return false;
        };
        remaining = after_equals.trim_start();
        let Some(quote) = remaining.chars().next() else {
            return false;
        };
        if quote != '"' && quote != '\'' {
            return false;
        }
        let Some(value_end) = remaining[quote.len_utf8()..].find(quote) else {
            return false;
        };
        remaining = remaining[quote.len_utf8() + value_end + quote.len_utf8()..].trim_start();
    }
    true
}

pub(crate) fn cell_ref_in_range(cell_ref: &str, range_ref: &str) -> Result<bool> {
    let cell = parse_cell_ref(cell_ref)?;
    let without_sheet = range_ref
        .rsplit_once('!')
        .map(|(_, reference)| reference)
        .unwrap_or(range_ref);
    let normalized = without_sheet.replace(char::from(36), "");
    let range = parse_range(&normalized)?;
    Ok(range.contains(cell))
}

fn parse_range(raw: &str) -> Result<CellRange> {
    let mut split = raw.split(':');
    let start = split.next().ok_or_else(|| {
        PreservationError::new(ErrorCode::InvalidArgument, "empty range reference")
    })?;
    let end = split.next().unwrap_or(start);
    if split.next().is_some() {
        return err(
            ErrorCode::InvalidArgument,
            format!("malformed range reference {raw:?}"),
        );
    }
    let start = parse_cell_ref(start)?;
    let end = parse_cell_ref(end)?;
    if start.row > end.row || start.col > end.col {
        return err(
            ErrorCode::InvalidArgument,
            format!("reversed range reference {raw:?}"),
        );
    }
    Ok(CellRange { start, end })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum NodeKind {
    Worksheet,
    SheetData,
    Dimension,
    Cols,
    Col,
    Row,
    Cell,
    Is,
    T,
    V,
    F,
    MergeCells,
    MergeCell,
    Other,
}

fn map_element(name: &str) -> Option<NodeKind> {
    if name.contains(':') {
        return None;
    }
    Some(match name {
        "worksheet" => NodeKind::Worksheet,
        "sheetData" => NodeKind::SheetData,
        "row" => NodeKind::Row,
        "c" => NodeKind::Cell,
        "is" => NodeKind::Is,
        "t" => NodeKind::T,
        "v" => NodeKind::V,
        "f" => NodeKind::F,
        "mergeCells" => NodeKind::MergeCells,
        "mergeCell" => NodeKind::MergeCell,
        "dimension" => NodeKind::Dimension,
        "cols" => NodeKind::Cols,
        "col" => NodeKind::Col,
        "sheetPr"
        | "tabColor"
        | "outlinePr"
        | "pageSetUpPr"
        | "sheetViews"
        | "sheetView"
        | "pane"
        | "selection"
        | "pivotSelection"
        | "sheetFormatPr"
        | "sheetCalcPr"
        | "sheetProtection"
        | "protectedRanges"
        | "protectedRange"
        | "scenarios"
        | "scenario"
        | "inputCells"
        | "autoFilter"
        | "filterColumn"
        | "customFilters"
        | "customFilter"
        | "dynamicFilter"
        | "top10"
        | "colorFilter"
        | "iconFilter"
        | "sortState"
        | "sortCondition"
        | "dataConsolidate"
        | "dataRefs"
        | "dataRef"
        | "customSheetViews"
        | "customSheetView"
        | "phoneticPr"
        | "conditionalFormatting"
        | "cfRule"
        | "formula"
        | "colorScale"
        | "cfvo"
        | "dataBar"
        | "iconSet"
        | "dataValidations"
        | "dataValidation"
        | "formula1"
        | "formula2"
        | "hyperlinks"
        | "hyperlink"
        | "printOptions"
        | "pageMargins"
        | "pageSetup"
        | "headerFooter"
        | "oddHeader"
        | "oddFooter"
        | "evenHeader"
        | "evenFooter"
        | "firstHeader"
        | "firstFooter"
        | "rowBreaks"
        | "brk"
        | "colBreaks"
        | "customProperties"
        | "customProperty"
        | "cellWatches"
        | "cellWatch"
        | "ignoredErrors"
        | "ignoredError"
        | "smartTags"
        | "smartTag"
        | "smartTagPr"
        | "smartTagType"
        | "drawing"
        | "legacyDrawing"
        | "legacyDrawingHF"
        | "picture"
        | "oleObjects"
        | "oleObject"
        | "controls"
        | "control"
        | "webPublishItems"
        | "webPublishItem"
        | "tableParts"
        | "tablePart" => NodeKind::Other,
        _ => return None,
    })
}

#[derive(Clone, Debug)]
struct TargetInfo {
    span: Range<usize>,
    style: Option<String>,
    shared_string_index: Option<u32>,
    row_inserted: bool,
    sheet_data_replaced: bool,
    row_replaced: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum TargetType {
    NumericOrBlank,
    Boolean,
    InlineStr,
    SharedString,
}

#[derive(Clone, Debug)]
struct TargetState {
    start: usize,
    style: Option<String>,
    existing_type: TargetType,
    has_v: bool,
    has_is: bool,
    value_text: Option<String>,
}

impl TargetState {
    fn finish(self, end: usize) -> Result<TargetInfo> {
        match self.existing_type {
            TargetType::InlineStr => {
                if self.has_v {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "inline-string cell also contains <v>",
                    );
                }
            }
            TargetType::NumericOrBlank | TargetType::Boolean => {
                if self.has_is {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "non-inline-string cell contains <is>",
                    );
                }
            }
            TargetType::SharedString => {
                if self.has_is || !self.has_v {
                    return err(
                        ErrorCode::SharedStringCell,
                        "shared-string target must contain exactly one <v> index",
                    );
                }
            }
        }
        let shared_string_index = if self.existing_type == TargetType::SharedString {
            let raw = self.value_text.as_deref().unwrap_or("").trim();
            if raw.is_empty() || !raw.bytes().all(|byte| byte.is_ascii_digit()) {
                return err(
                    ErrorCode::SharedStringCell,
                    "shared-string target has an invalid index value",
                );
            }
            Some(raw.parse::<u32>().map_err(|_| {
                PreservationError::new(
                    ErrorCode::SharedStringCell,
                    "shared-string target index overflows",
                )
            })?)
        } else {
            None
        };
        Ok(TargetInfo {
            span: self.start..end,
            style: self.style,
            shared_string_index,
            row_inserted: false,
            sheet_data_replaced: false,
            row_replaced: false,
        })
    }
}

struct Analyzer {
    target: CellRef,
    stack: Vec<NodeKind>,
    sheet_data_seen: bool,
    sheet_data_depth: usize,
    sheet_data_open_end: Option<usize>,
    sheet_data_span: Option<Range<usize>>,
    sheet_data_self_closing: bool,
    sheet_data_has_attributes: bool,
    sheet_data_tag_supported: bool,
    sheet_data_last_row_index: Option<u32>,
    sheet_data_last_row_end: Option<usize>,
    sheet_data_insert_before: Option<usize>,
    sheet_data_rows_ordered: bool,
    current_row: Option<u32>,
    current_row_open_end: Option<usize>,
    current_row_insert_before: Option<usize>,
    current_row_last_cell_end: Option<usize>,
    current_row_last_col: Option<u32>,
    current_row_ordered: bool,
    current_row_insert_allowed: bool,
    target_row_count: usize,
    dimension: Option<CellRange>,
    target_column_has_explicit_style: bool,
    target_in_merged_range: bool,
    current_cell: Option<CellRef>,
    target_state: Option<TargetState>,
    target_info: Option<TargetInfo>,
    is_state: Option<u8>,
    saw_worksheet: bool,
    opaque_depth: usize,
    namespace_stack: Vec<Vec<String>>,
    opaque_namespace_stack: Vec<Vec<String>>,
}

impl Analyzer {
    fn new(target: CellRef) -> Self {
        Self {
            target,
            stack: Vec::new(),
            sheet_data_seen: false,
            sheet_data_depth: 0,
            sheet_data_open_end: None,
            sheet_data_span: None,
            sheet_data_self_closing: false,
            sheet_data_has_attributes: false,
            sheet_data_tag_supported: false,
            sheet_data_last_row_index: None,
            sheet_data_last_row_end: None,
            sheet_data_insert_before: None,
            sheet_data_rows_ordered: true,
            current_row: None,
            current_row_open_end: None,
            current_row_insert_before: None,
            current_row_last_cell_end: None,
            current_row_last_col: None,
            current_row_ordered: true,
            current_row_insert_allowed: true,
            target_row_count: 0,
            dimension: None,
            target_column_has_explicit_style: false,
            target_in_merged_range: false,
            current_cell: None,
            target_state: None,
            target_info: None,
            is_state: None,
            saw_worksheet: false,
            opaque_depth: 0,
            namespace_stack: Vec::new(),
            opaque_namespace_stack: Vec::new(),
        }
    }

    fn handle(&mut self, event: XmlEvent<'_>) -> Result<()> {
        if self.opaque_depth > 0 {
            match event {
                XmlEvent::StartTag {
                    name,
                    attrs_raw,
                    self_closing,
                    ..
                } => {
                    let parent_scope = self
                        .opaque_namespace_stack
                        .last()
                        .cloned()
                        .unwrap_or_default();
                    let scope = extend_namespace_scope(&parent_scope, name, attrs_raw)?;
                    if !self_closing {
                        self.opaque_depth += 1;
                        self.opaque_namespace_stack.push(scope);
                    }
                }
                XmlEvent::EndTag { .. } => {
                    self.opaque_depth = self.opaque_depth.saturating_sub(1);
                    self.opaque_namespace_stack.pop();
                }
                XmlEvent::XmlDecl
                | XmlEvent::Comment
                | XmlEvent::Text { .. }
                | XmlEvent::CData { .. } => {}
            }
            return Ok(());
        }
        match event {
            XmlEvent::XmlDecl | XmlEvent::Comment => Ok(()),
            XmlEvent::Text { raw } => {
                if self.stack.last() == Some(&NodeKind::V)
                    && self.current_cell == Some(self.target)
                    && self
                        .target_state
                        .as_ref()
                        .is_some_and(|state| state.existing_type == TargetType::SharedString)
                    && !raw.trim().is_empty()
                {
                    let state = self.target_state.as_mut().ok_or_else(|| {
                        PreservationError::new(
                            ErrorCode::SharedStringCell,
                            "shared-string value has no target cell state",
                        )
                    })?;
                    if state.value_text.replace(raw.trim().to_owned()).is_some() {
                        return err(
                            ErrorCode::SharedStringCell,
                            "shared-string target contains multiple index text segments",
                        );
                    }
                    return Ok(());
                }
                if !raw.trim().is_empty()
                    && matches!(
                        self.stack.last(),
                        Some(NodeKind::Is | NodeKind::Cell | NodeKind::Row | NodeKind::SheetData)
                    )
                {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "unexpected character data inside worksheet structural element",
                    );
                }
                Ok(())
            }
            XmlEvent::CData { raw } => {
                if self.stack.last() == Some(&NodeKind::V)
                    && self.current_cell == Some(self.target)
                    && self
                        .target_state
                        .as_ref()
                        .is_some_and(|state| state.existing_type == TargetType::SharedString)
                    && !raw.trim().is_empty()
                {
                    return err(
                        ErrorCode::SharedStringCell,
                        "shared-string index must not use CDATA",
                    );
                }
                if !raw.trim().is_empty()
                    && matches!(
                        self.stack.last(),
                        Some(NodeKind::Is | NodeKind::Cell | NodeKind::Row | NodeKind::SheetData)
                    )
                {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "unexpected CDATA inside worksheet structural element",
                    );
                }
                Ok(())
            }
            XmlEvent::StartTag {
                name,
                attrs_raw,
                self_closing,
                start,
                end,
            } => self.start_tag(name, attrs_raw, self_closing, start, end),
            XmlEvent::EndTag { end } => self.end_tag(end),
        }
    }

    fn start_tag(
        &mut self,
        name: &str,
        attrs_raw: &str,
        self_closing: bool,
        start: usize,
        end: usize,
    ) -> Result<()> {
        let parent = self.stack.last().copied();
        let Some(kind) = map_element(name) else {
            let non_target_rich_text_run = parent == Some(NodeKind::Is)
                && self.current_cell.is_some_and(|cell| cell != self.target);
            if self.current_cell == Some(self.target)
                || (self.sheet_data_depth > 0 && !non_target_rich_text_run)
            {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    format!("unsupported markup <{name}> inside worksheet data or edited cell"),
                );
            }
            let parent_scope = self.namespace_stack.last().cloned().unwrap_or_default();
            let scope = extend_namespace_scope(&parent_scope, name, attrs_raw)?;
            if !self_closing {
                self.opaque_depth = 1;
                self.opaque_namespace_stack.push(scope);
            }
            return Ok(());
        };
        let namespace_scope = if kind == NodeKind::Worksheet {
            validate_root_attrs(attrs_raw)?
        } else {
            let parent_scope = self.namespace_stack.last().cloned().unwrap_or_default();
            extend_namespace_scope(&parent_scope, name, attrs_raw)?
        };
        if kind == NodeKind::Other
            && (self.current_cell == Some(self.target)
                || (self.sheet_data_depth > 0 && self.current_cell.is_none()))
        {
            return err(
                ErrorCode::UnsupportedWorksheet,
                format!("unsupported worksheet structure <{name}> inside sheetData or edited cell"),
            );
        }
        if parent == Some(NodeKind::Is) && name != "t" && self.current_cell == Some(self.target) {
            return err(
                ErrorCode::UnsupportedWorksheet,
                format!("rich text or inline markup element <{name}> is not supported"),
            );
        }
        if parent == Some(NodeKind::T) && self.current_cell == Some(self.target) {
            return err(
                ErrorCode::UnsupportedWorksheet,
                "nested markup inside edited inline-string text",
            );
        }
        if parent == Some(NodeKind::V) && self.current_cell == Some(self.target) {
            return err(
                ErrorCode::UnsupportedWorksheet,
                "nested markup inside edited cell value",
            );
        }
        if kind == NodeKind::Worksheet {
            if parent.is_some() || self.saw_worksheet {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "multiple or nested worksheet roots",
                );
            }
            self.saw_worksheet = true;
        }

        match kind {
            NodeKind::Worksheet => {}
            NodeKind::Dimension => {
                if parent != Some(NodeKind::Worksheet) || self.dimension.is_some() {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "dimension is not a unique worksheet child",
                    );
                }
                let reference = find_attr_owned(attrs_raw, "ref")?.ok_or_else(|| {
                    PreservationError::new(
                        ErrorCode::UnsupportedWorksheet,
                        "worksheet dimension is missing ref",
                    )
                })?;
                self.dimension = Some(parse_range(&reference)?);
            }
            NodeKind::Cols => {
                if parent != Some(NodeKind::Worksheet) {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "cols is not a worksheet child",
                    );
                }
            }
            NodeKind::Col => {
                if parent != Some(NodeKind::Cols) || !self_closing {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "column definitions must be empty children of cols",
                    );
                }
                if let Some(style_raw) = find_attr_owned(attrs_raw, "style")? {
                    let style = style_raw.parse::<u32>().map_err(|_| {
                        PreservationError::new(
                            ErrorCode::UnsupportedWorksheet,
                            "column style index is invalid",
                        )
                    })?;
                    if style > 0 {
                        let min_raw = find_attr_owned(attrs_raw, "min")?.ok_or_else(|| {
                            PreservationError::new(
                                ErrorCode::UnsupportedWorksheet,
                                "styled column definition is missing min",
                            )
                        })?;
                        let max_raw = find_attr_owned(attrs_raw, "max")?.ok_or_else(|| {
                            PreservationError::new(
                                ErrorCode::UnsupportedWorksheet,
                                "styled column definition is missing max",
                            )
                        })?;
                        let min = min_raw.parse::<u32>().map_err(|_| {
                            PreservationError::new(
                                ErrorCode::UnsupportedWorksheet,
                                "styled column min is invalid",
                            )
                        })?;
                        let max = max_raw.parse::<u32>().map_err(|_| {
                            PreservationError::new(
                                ErrorCode::UnsupportedWorksheet,
                                "styled column max is invalid",
                            )
                        })?;
                        if min == 0 || min > max || max > 16_384 {
                            return err(
                                ErrorCode::UnsupportedWorksheet,
                                "styled column range is invalid",
                            );
                        }
                        if self.target.col >= min && self.target.col <= max {
                            self.target_column_has_explicit_style = true;
                        }
                    }
                }
            }
            NodeKind::SheetData => {
                if parent != Some(NodeKind::Worksheet) {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "sheetData is not a worksheet child",
                    );
                }
                if self.sheet_data_seen {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "duplicate sheetData element",
                    );
                }
                self.sheet_data_seen = true;
                self.sheet_data_open_end = Some(end);
                self.sheet_data_span = Some(start..end);
                self.sheet_data_self_closing = self_closing;
                self.sheet_data_has_attributes = !attrs_raw.trim().is_empty();
                self.sheet_data_tag_supported = name == "sheetData";
                if !self_closing {
                    self.sheet_data_depth += 1;
                }
            }
            NodeKind::Row => {
                if parent != Some(NodeKind::SheetData) {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "row is not inside sheetData",
                    );
                }
                let row_attr = find_attr_owned(attrs_raw, "r")?;
                self.current_row = match row_attr.as_deref() {
                    Some(value) => Some(parse_row_index(value)?),
                    None => None,
                };
                match self.current_row {
                    Some(row) => {
                        if self
                            .sheet_data_last_row_index
                            .is_some_and(|previous| row <= previous)
                        {
                            self.sheet_data_rows_ordered = false;
                        }
                        self.sheet_data_last_row_index = Some(row);
                        if row > self.target.row && self.sheet_data_insert_before.is_none() {
                            self.sheet_data_insert_before = Some(start);
                        }
                    }
                    None => self.sheet_data_rows_ordered = false,
                }
                if self_closing {
                    self.sheet_data_last_row_end = Some(end);
                }
                self.current_row_open_end = Some(end);
                self.current_row_insert_before = None;
                self.current_row_last_cell_end = None;
                self.current_row_last_col = None;
                self.current_row_ordered = true;
                let row_style = find_attr_owned(attrs_raw, "s")?.is_some();
                let custom_format =
                    find_attr_owned(attrs_raw, "customFormat")?.is_some_and(|value| value != "0");
                self.current_row_insert_allowed = !row_style && !custom_format && !self_closing;
                if self.current_row == Some(self.target.row) {
                    self.target_row_count += 1;
                    if self.target_row_count > 1 {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            format!("worksheet contains duplicate row {}", self.target.row),
                        );
                    }
                    if self_closing {
                        if !row_has_only_reference_and_spans(attrs_raw)
                            || row_style
                            || custom_format
                        {
                            return err(
                                ErrorCode::UnsupportedWorksheet,
                                "cannot insert a target cell into a self-closing row with unsupported attributes or formatting",
                            );
                        }
                        if let Some(spans) = find_attr_owned(attrs_raw, "spans")? {
                            let (min_raw, max_raw) = spans.split_once(':').ok_or_else(|| {
                                PreservationError::new(
                                    ErrorCode::UnsupportedWorksheet,
                                    "self-closing row spans attribute is invalid",
                                )
                            })?;
                            let min = min_raw.parse::<u32>().map_err(|_| {
                                PreservationError::new(
                                    ErrorCode::UnsupportedWorksheet,
                                    "self-closing row spans minimum is invalid",
                                )
                            })?;
                            let max = max_raw.parse::<u32>().map_err(|_| {
                                PreservationError::new(
                                    ErrorCode::UnsupportedWorksheet,
                                    "self-closing row spans maximum is invalid",
                                )
                            })?;
                            if min == 0
                                || min > max
                                || max > 16_384
                                || self.target.col < min
                                || self.target.col > max
                            {
                                return err(
                                    ErrorCode::UnsupportedWorksheet,
                                    "self-closing row spans do not contain the target column",
                                );
                            }
                        }
                        self.target_info = Some(TargetInfo {
                            span: start..end,
                            style: None,
                            shared_string_index: None,
                            row_inserted: false,
                            sheet_data_replaced: false,
                            row_replaced: true,
                        });
                    }
                }
            }
            NodeKind::Cell => {
                if parent != Some(NodeKind::Row) {
                    return err(ErrorCode::UnsupportedWorksheet, "cell is not inside a row");
                }
                let attrs = parse_cell_attrs(attrs_raw)?;
                let raw_ref = attrs.r.as_deref().ok_or_else(|| {
                    PreservationError::new(
                        ErrorCode::UnsupportedWorksheet,
                        "cell is missing r attribute",
                    )
                })?;
                let cell_ref = parse_cell_ref(raw_ref)?;
                if let Some(row) = self.current_row
                    && row != cell_ref.row
                {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        format!("cell {raw_ref} is in row {row}"),
                    );
                }
                if self.current_row == Some(self.target.row) {
                    if let Some(previous_col) = self.current_row_last_col
                        && cell_ref.col <= previous_col
                    {
                        self.current_row_ordered = false;
                    }
                    if cell_ref.col > self.target.col && self.current_row_insert_before.is_none() {
                        self.current_row_insert_before = Some(start);
                    }
                    if self_closing {
                        self.current_row_last_col = Some(cell_ref.col);
                        self.current_row_last_cell_end = Some(end);
                    }
                }
                let is_target = cell_ref == self.target;
                if is_target {
                    if attrs.has_cm_or_vm || attrs.has_ph {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            "cell metadata/spill/phonetic attributes are not supported on the edited cell",
                        );
                    }
                    if attrs.has_unknown {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            "unknown attribute on edited cell",
                        );
                    }
                    if let Some(style) = attrs.s.as_deref()
                        && (style.is_empty() || !style.bytes().all(|byte| byte.is_ascii_digit()))
                    {
                        return err(ErrorCode::UnsupportedWorksheet, "invalid cell style index");
                    }
                    let target_type = match attrs.t.as_deref() {
                        None | Some("n") => TargetType::NumericOrBlank,
                        Some("b") => TargetType::Boolean,
                        Some("inlineStr") => TargetType::InlineStr,
                        Some("s") => TargetType::SharedString,
                        Some("str") | Some("e") | Some("d") => {
                            return err(
                                ErrorCode::UnsupportedWorksheet,
                                format!(
                                    "cell type {:?} is not supported for the edited cell",
                                    attrs.t
                                ),
                            );
                        }
                        Some(other) => {
                            return err(
                                ErrorCode::UnsupportedWorksheet,
                                format!("unknown cell type {other:?}"),
                            );
                        }
                    };
                    if self.target_info.is_some() || self.target_state.is_some() {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            "duplicate target cell reference",
                        );
                    }
                    if self_closing {
                        self.target_info = Some(
                            TargetState {
                                start,
                                style: attrs.s.map(Cow::into_owned),
                                existing_type: target_type,
                                has_v: false,
                                has_is: false,
                                value_text: None,
                            }
                            .finish(end)?,
                        );
                    } else {
                        self.current_cell = Some(cell_ref);
                        self.target_state = Some(TargetState {
                            start,
                            style: attrs.s.map(Cow::into_owned),
                            existing_type: target_type,
                            has_v: false,
                            has_is: false,
                            value_text: None,
                        });
                    }
                } else if !self_closing {
                    self.current_cell = Some(cell_ref);
                }
            }
            NodeKind::Is => {
                if parent != Some(NodeKind::Cell) {
                    return err(ErrorCode::UnsupportedWorksheet, "<is> is not inside a cell");
                }
                if self.current_cell == Some(self.target) && !attrs_raw.trim().is_empty() {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "<is> must not have attributes on the edited cell",
                    );
                }
                if let Some(cell_ref) = self.current_cell
                    && cell_ref == self.target
                {
                    let state = self.target_state.as_mut().ok_or_else(|| {
                        PreservationError::new(
                            ErrorCode::UnsupportedWorksheet,
                            "missing target cell state",
                        )
                    })?;
                    if state.has_v || state.has_is {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            "cell contains multiple value representations",
                        );
                    }
                    state.has_is = true;
                }
                if !self_closing {
                    self.is_state = Some(0);
                }
            }
            NodeKind::T => {
                if parent != Some(NodeKind::Is) {
                    return err(ErrorCode::UnsupportedWorksheet, "<t> is not inside <is>");
                }
                if self.current_cell == Some(self.target) {
                    validate_t_attrs(attrs_raw)?;
                }
                let Some(count) = self.is_state.as_mut() else {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "inline-string text outside <is>",
                    );
                };
                if *count >= 1 {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "multiple inline-string text runs",
                    );
                }
                *count += 1;
            }
            NodeKind::V => {
                if parent != Some(NodeKind::Cell) {
                    return err(ErrorCode::UnsupportedWorksheet, "<v> is not inside a cell");
                }
                if self.current_cell == Some(self.target) && !attrs_raw.trim().is_empty() {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "<v> must not have attributes on the edited cell",
                    );
                }
                if let Some(cell_ref) = self.current_cell
                    && cell_ref == self.target
                {
                    let state = self.target_state.as_mut().ok_or_else(|| {
                        PreservationError::new(
                            ErrorCode::UnsupportedWorksheet,
                            "missing target cell state",
                        )
                    })?;
                    if state.has_v || state.has_is {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            "cell contains multiple value representations",
                        );
                    }
                    state.has_v = true;
                }
            }
            NodeKind::F => {
                if parent != Some(NodeKind::Cell) {
                    return err(ErrorCode::UnsupportedWorksheet, "<f> is not inside a cell");
                }
                if let Some(cell_ref) = self.current_cell
                    && cell_ref == self.target
                {
                    return err(
                        ErrorCode::FormulaCell,
                        "formula cells and shared/array/spill formula intersections are not supported",
                    );
                }
                if let Some(cell_ref) = self.current_cell {
                    self.validate_formula(attrs_raw, cell_ref)?;
                }
            }
            NodeKind::MergeCells => {
                if parent != Some(NodeKind::Worksheet) {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "mergeCells is not a worksheet child",
                    );
                }
            }
            NodeKind::MergeCell => {
                if parent != Some(NodeKind::MergeCells) {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "mergeCell is not inside mergeCells",
                    );
                }
                let reference = find_attr_owned(attrs_raw, "ref")?.ok_or_else(|| {
                    PreservationError::new(
                        ErrorCode::UnsupportedWorksheet,
                        "mergeCell is missing ref",
                    )
                })?;
                let range = parse_range(&reference)?;
                if range.contains(self.target) {
                    self.target_in_merged_range = true;
                }
                if range.contains(self.target) && range.start != self.target {
                    return err(
                        ErrorCode::MergedCell,
                        format!(
                            "target cell {} is a non-anchor cell inside merged range {reference}",
                            self.target.canonical()
                        ),
                    );
                }

                if self
                    .target_info
                    .as_ref()
                    .is_some_and(|info| info.row_inserted)
                    && range.contains(self.target)
                {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "cannot insert a missing worksheet row inside a merged range",
                    );
                }
            }
            NodeKind::Other => {}
        }
        if !self_closing {
            self.stack.push(kind);
            self.namespace_stack.push(namespace_scope);
        }
        Ok(())
    }

    fn validate_formula(&self, attrs_raw: &str, cell_ref: CellRef) -> Result<()> {
        let mut formula_type: Option<String> = None;
        let mut reference: Option<String> = None;
        for attr in AttrIter::new(attrs_raw) {
            let attr = attr?;
            if attr.name.contains(':') && attr.name != "xml:space" && !attr.name.starts_with("r:") {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "unsupported attribute on <f>",
                );
            }
            match attr.name {
                "t" => formula_type = Some(attr.value.into_owned()),
                "ref" => reference = Some(attr.value.into_owned()),
                "si" | "ca" | "aca" | "dt2D" | "dtr" | "del1" | "del2" | "r1" | "r2" => {}
                _ if attr.name.starts_with("r:") => {}
                other => {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        format!("unsupported attribute {other:?} on formula element"),
                    );
                }
            }
        }
        match formula_type.as_deref() {
            None | Some("normal") => Ok(()),
            Some("shared") => {
                if let Some(reference) = reference {
                    let range = parse_range(&reference)?;
                    if range.contains(self.target) {
                        return err(
                            ErrorCode::FormulaCell,
                            format!("target cell is inside shared formula range {reference}"),
                        );
                    }
                }
                Ok(())
            }
            Some("array") => {
                let reference = reference.ok_or_else(|| {
                    PreservationError::new(
                        ErrorCode::UnsupportedWorksheet,
                        "array formula is missing ref range",
                    )
                })?;
                let range = parse_range(&reference)?;
                if range.contains(self.target) {
                    return err(
                        ErrorCode::FormulaCell,
                        format!("target cell is inside array/spill formula range {reference}"),
                    );
                }
                Ok(())
            }
            Some("dataTable") => {
                if cell_ref == self.target {
                    return err(
                        ErrorCode::FormulaCell,
                        "data-table formula cell is not supported",
                    );
                }
                Ok(())
            }
            Some(other) => err(
                ErrorCode::UnsupportedWorksheet,
                format!("unsupported formula type {other:?}"),
            ),
        }
    }

    fn end_tag(&mut self, end: usize) -> Result<()> {
        let Some(kind) = self.stack.pop() else {
            return err(
                ErrorCode::UnsupportedWorksheet,
                "unexpected worksheet end tag",
            );
        };
        self.namespace_stack.pop();
        match kind {
            NodeKind::Cell => {
                if let Some(cell_ref) = self.current_cell.take() {
                    if self.current_row == Some(self.target.row) && cell_ref.row == self.target.row
                    {
                        if let Some(previous_col) = self.current_row_last_col
                            && cell_ref.col <= previous_col
                        {
                            self.current_row_ordered = false;
                        }
                        self.current_row_last_col = Some(cell_ref.col);
                        self.current_row_last_cell_end = Some(end);
                    }
                    if cell_ref == self.target {
                        let state = self.target_state.take().ok_or_else(|| {
                            PreservationError::new(
                                ErrorCode::UnsupportedWorksheet,
                                "missing target cell state",
                            )
                        })?;
                        self.target_info = Some(state.finish(end)?);
                    }
                }
            }
            NodeKind::Is => {
                self.is_state = None;
            }
            NodeKind::Row => {
                if self.current_row.is_some() {
                    self.sheet_data_last_row_end = Some(end);
                }
                if self.current_row == Some(self.target.row) && self.target_info.is_none() {
                    if !self.current_row_insert_allowed {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            "cannot insert a missing target cell into a row with explicit row formatting",
                        );
                    }
                    if !self.current_row_ordered {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            "cannot insert a missing target cell into a row with non-ascending cell references",
                        );
                    }
                    if self.target_column_has_explicit_style {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            "cannot insert a missing target cell into a column with explicit column formatting",
                        );
                    }
                    if self.target_row_count != 1 {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            "cannot insert a target cell into an ambiguous worksheet row",
                        );
                    }
                    if !self
                        .dimension
                        .is_some_and(|range| range.contains(self.target))
                    {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            "cannot insert a missing target cell outside the declared worksheet dimension",
                        );
                    }
                    let offset = self
                        .current_row_insert_before
                        .or(self.current_row_last_cell_end)
                        .or(self.current_row_open_end)
                        .ok_or_else(|| {
                            PreservationError::new(
                                ErrorCode::UnsupportedWorksheet,
                                "cannot determine a safe target-cell insertion point",
                            )
                        })?;
                    self.target_info = Some(TargetInfo {
                        span: offset..offset,
                        style: None,
                        shared_string_index: None,
                        row_inserted: false,
                        sheet_data_replaced: false,
                        row_replaced: false,
                    });
                }
                self.current_row = None;
                self.current_row_open_end = None;
                self.current_row_insert_before = None;
                self.current_row_last_cell_end = None;
                self.current_row_last_col = None;
                self.current_row_ordered = true;
                self.current_row_insert_allowed = true;
            }
            NodeKind::SheetData => {
                self.sheet_data_depth = self.sheet_data_depth.saturating_sub(1);
            }
            _ => {}
        }
        Ok(())
    }

    fn finish(self) -> Result<TargetInfo> {
        if self.opaque_depth != 0
            || !self.opaque_namespace_stack.is_empty()
            || !self.namespace_stack.is_empty()
            || !self.stack.is_empty()
            || self.sheet_data_depth != 0
            || !self.sheet_data_seen
        {
            return err(
                ErrorCode::UnsupportedWorksheet,
                "worksheet has no recognized sheetData",
            );
        }
        if self.current_cell.is_some() || self.target_state.is_some() {
            return err(
                ErrorCode::UnsupportedWorksheet,
                "unterminated worksheet cell",
            );
        }
        if self
            .target_info
            .as_ref()
            .is_some_and(|info| info.row_replaced)
        {
            if !self.sheet_data_rows_ordered {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "cannot insert into a self-closing row when row references are not unique and ascending",
                );
            }
            if self.target_column_has_explicit_style {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "cannot insert into a self-closing row when the target column has explicit formatting",
                );
            }
            if self.target_in_merged_range {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "cannot insert into a self-closing row inside a merged range",
                );
            }
            if !self
                .dimension
                .is_some_and(|range| range.contains(self.target))
            {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "cannot insert into a self-closing row outside the declared worksheet dimension",
                );
            }
        }
        if self.target_info.is_none() && self.target_row_count == 0 {
            if self.sheet_data_self_closing {
                if self.sheet_data_has_attributes || !self.sheet_data_tag_supported {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "cannot replace self-closing sheetData with attributes or a non-standard qualified name",
                    );
                }
                if self.target_column_has_explicit_style {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "cannot insert into self-closing sheetData when the target column has explicit formatting",
                    );
                }
                if self.target_in_merged_range {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "cannot insert into self-closing sheetData inside a merged range",
                    );
                }
                if !self
                    .dimension
                    .is_some_and(|range| range.contains(self.target))
                {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "cannot insert into self-closing sheetData outside the declared worksheet dimension",
                    );
                }
                let span = self.sheet_data_span.clone().ok_or_else(|| {
                    PreservationError::new(
                        ErrorCode::UnsupportedWorksheet,
                        "cannot locate self-closing sheetData for safe replacement",
                    )
                })?;
                return Ok(TargetInfo {
                    span,
                    style: None,
                    shared_string_index: None,
                    row_inserted: true,
                    sheet_data_replaced: true,
                    row_replaced: false,
                });
            }
            if !self.sheet_data_rows_ordered {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "cannot insert a missing worksheet row when existing row references are not unique and ascending",
                );
            }
            if self.target_column_has_explicit_style {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "cannot insert a missing worksheet row into a column with explicit formatting",
                );
            }
            if self.target_in_merged_range {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "cannot insert a missing worksheet row inside a merged range",
                );
            }
            if !self
                .dimension
                .is_some_and(|range| range.contains(self.target))
            {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "cannot insert a missing worksheet row outside the declared worksheet dimension",
                );
            }
            let offset = self
                .sheet_data_insert_before
                .or(self.sheet_data_last_row_end)
                .or(self.sheet_data_open_end)
                .ok_or_else(|| {
                    PreservationError::new(
                        ErrorCode::UnsupportedWorksheet,
                        "cannot determine a safe missing-row insertion point",
                    )
                })?;
            return Ok(TargetInfo {
                span: offset..offset,
                style: None,
                shared_string_index: None,
                row_inserted: true,
                sheet_data_replaced: false,
                row_replaced: false,
            });
        }
        self.target_info.ok_or_else(|| {
            PreservationError::new(
                ErrorCode::UnsupportedWorksheet,
                format!(
                    "target cell {} was not found in the worksheet",
                    self.target.canonical()
                ),
            )
        })
    }
}

fn find_attr_owned(attrs_raw: &str, wanted: &str) -> Result<Option<String>> {
    for attr in AttrIter::new(attrs_raw) {
        let attr = attr?;
        if attr.name == wanted {
            return Ok(Some(attr.value.into_owned()));
        }
    }
    Ok(None)
}

fn parse_row_index(raw: &str) -> Result<u32> {
    if raw.is_empty() || !raw.bytes().all(|byte| byte.is_ascii_digit()) {
        return err(
            ErrorCode::UnsupportedWorksheet,
            "invalid worksheet row index",
        );
    }
    let row = raw.parse::<u32>().map_err(|_| {
        PreservationError::new(
            ErrorCode::UnsupportedWorksheet,
            "worksheet row index overflow",
        )
    })?;
    if row == 0 || row > 1_048_576 {
        return err(
            ErrorCode::UnsupportedWorksheet,
            "worksheet row index out of range",
        );
    }
    Ok(row)
}

fn is_valid_ncname(name: &str) -> bool {
    let mut bytes = name.bytes();
    let Some(first) = bytes.next() else {
        return false;
    };
    (first.is_ascii_alphabetic() || first == b'_')
        && bytes.all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.'))
}

fn is_valid_qname(name: &str) -> bool {
    match name.split_once(':') {
        Some((prefix, local)) => {
            is_valid_ncname(prefix) && is_valid_ncname(local) && !local.contains(':')
        }
        None => is_valid_ncname(name),
    }
}

fn validate_ignorable_prefixes(value: &str, scope: &[String]) -> Result<()> {
    for prefix in value.split_whitespace() {
        if !is_valid_ncname(prefix) || !scope.iter().any(|existing| existing == prefix) {
            return err(
                ErrorCode::UnsupportedWorksheet,
                format!("mc:Ignorable references unbound or malformed prefix {prefix:?}"),
            );
        }
    }
    Ok(())
}

fn extend_namespace_scope(
    parent: &[String],
    element_name: &str,
    attrs_raw: &str,
) -> Result<Vec<String>> {
    let mut scope = parent.to_vec();
    let mut used_prefixes = Vec::new();
    let mut ignorable_values = Vec::new();

    if !is_valid_qname(element_name) {
        return err(
            ErrorCode::UnsupportedWorksheet,
            format!("malformed worksheet element QName {element_name:?}"),
        );
    }
    if let Some((prefix, local)) = element_name.split_once(':') {
        if prefix.is_empty() || local.is_empty() || local.contains(':') {
            return err(
                ErrorCode::UnsupportedWorksheet,
                format!("malformed prefixed worksheet element {element_name:?}"),
            );
        }
        used_prefixes.push(prefix.to_owned());
    }

    for attr in AttrIter::new(attrs_raw) {
        let attr = attr?;
        if attr.name == "xmlns" {
            if matches!(
                attr.value.as_ref(),
                "http://www.w3.org/XML/1998/namespace" | "http://www.w3.org/2000/xmlns/"
            ) {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "the default namespace cannot use a reserved XML namespace URI",
                );
            }
            continue;
        }
        if let Some(prefix) = attr.name.strip_prefix("xmlns:") {
            if !is_valid_ncname(prefix) || attr.value.is_empty() {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "worksheet extension namespace declaration is empty",
                );
            }
            if prefix == "xmlns" || attr.value.as_ref() == "http://www.w3.org/2000/xmlns/" {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "the xmlns prefix and namespace URI are reserved",
                );
            }
            if prefix == "xml" && attr.value.as_ref() != "http://www.w3.org/XML/1998/namespace" {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "the xml prefix has an invalid namespace binding",
                );
            }
            if prefix != "xml" && attr.value.as_ref() == "http://www.w3.org/XML/1998/namespace" {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "the XML namespace URI may only be bound to the xml prefix",
                );
            }
            if prefix == "r" && attr.value.as_ref() != REL_NS {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "the r prefix has an invalid relationships namespace binding",
                );
            }
            if !scope.iter().any(|existing| existing == prefix) {
                scope.push(prefix.to_owned());
            }
        } else if let Some((prefix, local)) = attr.name.split_once(':') {
            if !is_valid_qname(attr.name)
                || prefix.is_empty()
                || local.is_empty()
                || local.contains(':')
            {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    format!("malformed namespaced worksheet attribute {:?}", attr.name),
                );
            }
            if attr.name == "mc:Ignorable" {
                ignorable_values.push(attr.value.into_owned());
            }
            used_prefixes.push(prefix.to_owned());
        }
    }

    if let Some(prefix) = used_prefixes.iter().find(|prefix| !scope.contains(prefix)) {
        return err(
            ErrorCode::UnsupportedWorksheet,
            format!("worksheet markup uses undeclared namespace prefix {prefix:?}"),
        );
    }
    for value in ignorable_values {
        validate_ignorable_prefixes(&value, &scope)?;
    }
    Ok(scope)
}

fn validate_root_attrs(attrs_raw: &str) -> Result<Vec<String>> {
    let mut saw_default = false;
    let mut declared_prefixes = vec!["xml".to_owned()];
    let mut used_prefixes = Vec::new();
    let mut ignorable_values = Vec::new();
    for attr in AttrIter::new(attrs_raw) {
        let attr = attr?;
        match attr.name {
            "xmlns" => {
                if attr.value.as_ref() != MAIN_NS {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "worksheet default namespace is not SpreadsheetML",
                    );
                }
                saw_default = true;
            }
            "xmlns:r" => {
                if attr.value.as_ref() != REL_NS {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "worksheet relationships namespace is not recognized",
                    );
                }
                declared_prefixes.push("r".to_owned());
            }
            name if name.starts_with("xmlns:") => {
                let prefix = &name["xmlns:".len()..];
                if !is_valid_ncname(prefix) || attr.value.is_empty() {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "worksheet contains an empty extension namespace declaration",
                    );
                }
                if prefix == "xmlns" || attr.value.as_ref() == "http://www.w3.org/2000/xmlns/" {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "the xmlns prefix and namespace URI are reserved",
                    );
                }
                if prefix == "xml" && attr.value.as_ref() != "http://www.w3.org/XML/1998/namespace"
                {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "the xml prefix has an invalid namespace binding",
                    );
                }
                if prefix != "xml" && attr.value.as_ref() == "http://www.w3.org/XML/1998/namespace"
                {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "the XML namespace URI may only be bound to the xml prefix",
                    );
                }
                declared_prefixes.push(prefix.to_owned());
            }
            name if name.contains(':') => {
                if !is_valid_qname(name) {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "malformed namespaced worksheet root attribute QName",
                    );
                }
                let (prefix, _) = name.split_once(':').ok_or_else(|| {
                    PreservationError::new(
                        ErrorCode::UnsupportedWorksheet,
                        "malformed namespaced worksheet root attribute",
                    )
                })?;
                used_prefixes.push(prefix.to_owned());
                if name == "mc:Ignorable" {
                    ignorable_values.push(attr.value.into_owned());
                }
            }
            other => {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    format!("unsupported unqualified attribute {other:?} on worksheet root"),
                );
            }
        }
    }
    if !saw_default {
        return err(
            ErrorCode::UnsupportedWorksheet,
            "worksheet root is missing the SpreadsheetML namespace",
        );
    }
    if let Some(prefix) = used_prefixes
        .iter()
        .find(|prefix| !declared_prefixes.contains(prefix))
    {
        return err(
            ErrorCode::UnsupportedWorksheet,
            format!("worksheet root uses undeclared namespace prefix {prefix:?}"),
        );
    }
    for value in ignorable_values {
        validate_ignorable_prefixes(&value, &declared_prefixes)?;
    }
    Ok(declared_prefixes)
}

fn validate_t_attrs(attrs_raw: &str) -> Result<()> {
    for attr in AttrIter::new(attrs_raw) {
        let attr = attr?;
        if attr.name != "xml:space" || !matches!(attr.value.as_ref(), "preserve" | "default") {
            return err(
                ErrorCode::UnsupportedWorksheet,
                "unsupported attribute on inline-string <t>",
            );
        }
    }
    Ok(())
}

struct CellAttrSummary<'a> {
    r: Option<Cow<'a, str>>,
    s: Option<Cow<'a, str>>,
    t: Option<Cow<'a, str>>,
    has_cm_or_vm: bool,
    has_ph: bool,
    has_unknown: bool,
}

fn parse_cell_attrs<'a>(attrs_raw: &'a str) -> Result<CellAttrSummary<'a>> {
    let mut summary = CellAttrSummary {
        r: None,
        s: None,
        t: None,
        has_cm_or_vm: false,
        has_ph: false,
        has_unknown: false,
    };
    for attr in AttrIter::new(attrs_raw) {
        let attr = attr?;
        match attr.name {
            "r" => summary.r = Some(attr.value),
            "s" => summary.s = Some(attr.value),
            "t" => summary.t = Some(attr.value),
            "cm" | "vm" => summary.has_cm_or_vm = true,
            "ph" => summary.has_ph = true,
            _ => summary.has_unknown = true,
        }
    }
    Ok(summary)
}

fn analyze_worksheet(xml: &[u8], target: CellRef) -> Result<TargetInfo> {
    let mut analyzer = Analyzer::new(target);
    scan_xml(xml, |event| analyzer.handle(event))?;
    analyzer.finish()
}

#[derive(Debug)]
pub(crate) struct WorksheetPatch {
    pub new_xml: Vec<u8>,
    pub shared_string_index: Option<u32>,
}

pub(crate) fn patch_worksheet(
    xml: &[u8],
    cell_ref: &str,
    value: &CellValue,
    limits: &Limits,
) -> Result<WorksheetPatch> {
    let target = parse_cell_ref(cell_ref)?;
    let info = analyze_worksheet(xml, target)?;
    let cell_replacement = build_cell(&target.canonical(), info.style.as_deref(), value, limits)?;
    let old_span = info.span;
    let row_open = format!("<row r=\"{}\">", target.row);
    let row_close = b"</row>";
    let (replacement, expected_cell_span) = if info.sheet_data_replaced {
        let sheet_data_open = b"<sheetData>";
        let sheet_data_close = b"</sheetData>";
        let mut replacement = Vec::with_capacity(
            sheet_data_open.len()
                + row_open.len()
                + cell_replacement.len()
                + row_close.len()
                + sheet_data_close.len(),
        );
        replacement.extend_from_slice(sheet_data_open);
        replacement.extend_from_slice(row_open.as_bytes());
        let cell_start = old_span.start + sheet_data_open.len() + row_open.len();
        replacement.extend_from_slice(&cell_replacement);
        replacement.extend_from_slice(row_close);
        replacement.extend_from_slice(sheet_data_close);
        (replacement, cell_start..cell_start + cell_replacement.len())
    } else if info.row_replaced {
        let original_row_tag = xml.get(old_span.clone()).ok_or_else(|| {
            PreservationError::new(
                ErrorCode::ReopenValidation,
                "self-closing target row span is outside worksheet XML",
            )
        })?;
        if !original_row_tag.ends_with(b"/>") || original_row_tag.len() < 2 {
            return err(
                ErrorCode::ReopenValidation,
                "self-closing target row tag has an unexpected shape",
            );
        }
        let mut row_open = original_row_tag[..original_row_tag.len() - 2].to_vec();
        row_open.push(b'>');
        let mut replacement =
            Vec::with_capacity(row_open.len() + cell_replacement.len() + row_close.len());
        replacement.extend_from_slice(&row_open);
        let cell_start = old_span.start + row_open.len();
        replacement.extend_from_slice(&cell_replacement);
        replacement.extend_from_slice(row_close);
        (replacement, cell_start..cell_start + cell_replacement.len())
    } else if info.row_inserted {
        let mut replacement =
            Vec::with_capacity(row_open.len() + cell_replacement.len() + row_close.len());
        replacement.extend_from_slice(row_open.as_bytes());
        let cell_start = old_span.start + row_open.len();
        replacement.extend_from_slice(&cell_replacement);
        replacement.extend_from_slice(row_close);
        (replacement, cell_start..cell_start + cell_replacement.len())
    } else {
        (
            cell_replacement.clone(),
            old_span.start..old_span.start + cell_replacement.len(),
        )
    };
    let mut new_xml =
        Vec::with_capacity(xml.len() - (old_span.end - old_span.start) + replacement.len());
    new_xml.extend_from_slice(&xml[..old_span.start]);
    new_xml.extend_from_slice(&replacement);
    new_xml.extend_from_slice(&xml[old_span.end..]);

    let validated = analyze_worksheet(&new_xml, target)?;
    if validated.span != expected_cell_span
        || &new_xml[validated.span.clone()] != cell_replacement.as_slice()
    {
        return err(
            ErrorCode::ReopenValidation,
            "patched worksheet cell span changed unexpectedly",
        );
    }
    Ok(WorksheetPatch {
        new_xml,
        shared_string_index: info.shared_string_index,
    })
}

fn expand_created_row_span(xml: &[u8], row: u32, cell_span: &Range<usize>) -> Result<Range<usize>> {
    let opening = format!("<row r=\"{row}\">");
    let opening_bytes = opening.as_bytes();
    let opening_start = xml[..cell_span.start]
        .windows(opening_bytes.len())
        .rposition(|window| window == opening_bytes)
        .ok_or_else(|| {
            PreservationError::new(
                ErrorCode::ReopenValidation,
                format!("created row {row} opening tag was not found"),
            )
        })?;
    if opening_start + opening_bytes.len() != cell_span.start {
        return err(
            ErrorCode::ReopenValidation,
            format!("created row {row} contains unexpected bytes before its target cell"),
        );
    }
    let closing = b"</row>";
    let closing_end = cell_span.end + closing.len();
    if xml.get(cell_span.end..closing_end) != Some(closing.as_slice()) {
        return err(
            ErrorCode::ReopenValidation,
            format!("created row {row} contains unexpected bytes after its target cell"),
        );
    }
    Ok(opening_start..closing_end)
}

fn expand_replaced_row_span(
    xml: &[u8],
    row: u32,
    cell_span: &Range<usize>,
    original_row_tag: &[u8],
) -> Result<Range<usize>> {
    let row_open_start = xml[..cell_span.start]
        .windows(b"<row".len())
        .rposition(|window| window == b"<row")
        .ok_or_else(|| {
            PreservationError::new(
                ErrorCode::ReopenValidation,
                "replaced self-closing row opening tag was not found",
            )
        })?;
    let attributes_start = row_open_start + b"<row".len();
    if !xml
        .get(attributes_start)
        .is_some_and(|byte| byte.is_ascii_whitespace() || *byte == b'>')
    {
        return err(
            ErrorCode::ReopenValidation,
            "replaced row opening tag has an unexpected name",
        );
    }
    let row_open_end = xml[attributes_start..]
        .iter()
        .position(|byte| *byte == b'>')
        .map(|offset| attributes_start + offset + 1)
        .ok_or_else(|| {
            PreservationError::new(
                ErrorCode::ReopenValidation,
                "replaced row opening tag is unterminated",
            )
        })?;
    if row_open_end != cell_span.start {
        return err(
            ErrorCode::ReopenValidation,
            "replaced row contains unexpected bytes before its target cell",
        );
    }
    if !original_row_tag.ends_with(b"/>") || original_row_tag.len() < 2 {
        return err(
            ErrorCode::ReopenValidation,
            "source self-closing row tag has an unexpected shape",
        );
    }
    let mut expected_open = original_row_tag[..original_row_tag.len() - 2].to_vec();
    expected_open.push(b'>');
    if xml.get(row_open_start..row_open_end) != Some(expected_open.as_slice()) {
        return err(
            ErrorCode::ReopenValidation,
            "replaced row opening tag differs from the original row attributes",
        );
    }
    let attributes =
        std::str::from_utf8(&xml[attributes_start..row_open_end - 1]).map_err(|_| {
            PreservationError::new(
                ErrorCode::ReopenValidation,
                "replaced row attributes are not valid UTF-8",
            )
        })?;
    let expected_row = row.to_string();
    if !row_has_only_reference_and_spans(attributes)
        || find_attr_owned(attributes, "r")?.as_deref() != Some(expected_row.as_str())
    {
        return err(
            ErrorCode::ReopenValidation,
            "replaced row attributes differ from the validated source row",
        );
    }
    let closing = b"</row>";
    let closing_end = cell_span.end + closing.len();
    if xml.get(cell_span.end..closing_end) != Some(closing.as_slice()) {
        return err(
            ErrorCode::ReopenValidation,
            "replaced row closing tag was not found after its target cell",
        );
    }
    Ok(row_open_start..closing_end)
}

fn expand_created_sheet_data_span(
    xml: &[u8],
    row: u32,
    cell_span: &Range<usize>,
) -> Result<Range<usize>> {
    let row_span = expand_created_row_span(xml, row, cell_span)?;
    let opening = b"<sheetData>";
    let opening_start = xml[..row_span.start]
        .windows(opening.len())
        .rposition(|window| window == opening)
        .ok_or_else(|| {
            PreservationError::new(
                ErrorCode::ReopenValidation,
                "created sheetData opening tag was not found",
            )
        })?;
    if opening_start + opening.len() != row_span.start {
        return err(
            ErrorCode::ReopenValidation,
            "created sheetData contains unexpected bytes before its row",
        );
    }
    let closing = b"</sheetData>";
    let closing_end = row_span.end + closing.len();
    if xml.get(row_span.end..closing_end) != Some(closing.as_slice()) {
        return err(
            ErrorCode::ReopenValidation,
            "created sheetData contains unexpected bytes after its row",
        );
    }
    Ok(opening_start..closing_end)
}

pub(crate) fn verify_batch_patch(
    original_xml: &[u8],
    patched_xml: &[u8],
    edits: &[(String, CellValue)],
    limits: &Limits,
) -> Result<()> {
    if edits.is_empty() {
        return err(
            ErrorCode::InvalidArgument,
            "worksheet batch verification requires at least one edit",
        );
    }

    let mut self_closing_rows = Vec::new();
    for (cell_ref, _) in edits {
        let parsed_ref = parse_cell_ref(cell_ref)?;
        let original = analyze_worksheet(original_xml, parsed_ref)?;
        if original.row_replaced {
            if self_closing_rows.contains(&parsed_ref.row) {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "one worksheet batch may edit only one cell in a self-closing row",
                );
            }
            self_closing_rows.push(parsed_ref.row);
        }
    }

    let mut original_spans = Vec::with_capacity(edits.len());
    let mut patched_spans = Vec::with_capacity(edits.len());
    let mut created_row: Option<u32> = None;
    let mut replaced_rows: Vec<u32> = Vec::new();
    for (cell_ref, value) in edits {
        let parsed_ref = parse_cell_ref(cell_ref)?;
        let original = analyze_worksheet(original_xml, parsed_ref)?;
        let patched = analyze_worksheet(patched_xml, parsed_ref)?;
        if original.style != patched.style {
            return err(
                ErrorCode::ReopenValidation,
                format!("cell style changed during batch edit at {cell_ref}"),
            );
        }
        let idempotent = patch_worksheet(patched_xml, cell_ref, value, limits)?;
        if idempotent.new_xml.as_slice() != patched_xml {
            return err(
                ErrorCode::ReopenValidation,
                format!("batch output does not contain the requested value at {cell_ref}"),
            );
        }
        let patched_span = if original.sheet_data_replaced {
            if created_row.is_some() {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "one worksheet batch may create at most one missing row",
                );
            }
            created_row = Some(parsed_ref.row);
            expand_created_sheet_data_span(patched_xml, parsed_ref.row, &patched.span)?
        } else if original.row_replaced {
            if replaced_rows.contains(&parsed_ref.row) {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "one worksheet batch may edit only one cell in a self-closing row",
                );
            }
            replaced_rows.push(parsed_ref.row);
            let original_row_tag = original_xml.get(original.span.clone()).ok_or_else(|| {
                PreservationError::new(
                    ErrorCode::ReopenValidation,
                    "source self-closing row span is outside worksheet XML",
                )
            })?;
            expand_replaced_row_span(patched_xml, parsed_ref.row, &patched.span, original_row_tag)?
        } else if original.row_inserted {
            if created_row.is_some() {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "one worksheet batch may create at most one missing row",
                );
            }
            created_row = Some(parsed_ref.row);
            expand_created_row_span(patched_xml, parsed_ref.row, &patched.span)?
        } else {
            patched.span
        };
        original_spans.push((
            parsed_ref.row,
            parsed_ref.col,
            cell_ref.clone(),
            original.span,
        ));
        patched_spans.push((
            parsed_ref.row,
            parsed_ref.col,
            cell_ref.clone(),
            patched_span,
        ));
    }

    // Missing cells and a newly inserted row can share a zero-width insertion
    // offset in the source XML. Break those ties by numeric row/column order so
    // the source spans align with the actual output order, independent of request order.
    original_spans.sort_by_key(|(row, col, _, span)| (span.start, *row, *col));
    patched_spans.sort_by_key(|(row, col, _, span)| (span.start, *row, *col));
    if original_spans.len() != patched_spans.len() {
        return err(
            ErrorCode::ReopenValidation,
            "batch target count changed during worksheet verification",
        );
    }

    let mut original_cursor = 0_usize;
    let mut patched_cursor = 0_usize;
    for ((_, _, original_cell, original_span), (_, _, patched_cell, patched_span)) in
        original_spans.iter().zip(&patched_spans)
    {
        if original_cell != patched_cell
            || original_span.start < original_cursor
            || patched_span.start < patched_cursor
            || original_span.end > original_xml.len()
            || patched_span.end > patched_xml.len()
        {
            return err(
                ErrorCode::ReopenValidation,
                "batch target spans overlap or changed order",
            );
        }
        if original_xml[original_cursor..original_span.start]
            != patched_xml[patched_cursor..patched_span.start]
        {
            return err(
                ErrorCode::ReopenValidation,
                format!("worksheet bytes outside batch target {original_cell} changed"),
            );
        }
        original_cursor = original_span.end;
        patched_cursor = patched_span.end;
    }

    if original_xml[original_cursor..] != patched_xml[patched_cursor..] {
        return err(
            ErrorCode::ReopenValidation,
            "worksheet trailing bytes outside batch targets changed",
        );
    }
    Ok(())
}

fn build_cell(
    canonical_ref: &str,
    style: Option<&str>,
    value: &CellValue,
    limits: &Limits,
) -> Result<Vec<u8>> {
    let mut out = String::new();
    out.push_str("<c r=\"");
    out.push_str(canonical_ref);
    out.push('"');
    if let Some(style) = style {
        out.push_str(" s=\"");
        out.push_str(style);
        out.push('"');
    }
    match value {
        CellValue::Blank => {
            out.push_str("/>");
        }
        CellValue::Number(number) => {
            if !number.is_finite() {
                return err(ErrorCode::InvalidArgument, "cell number must be finite");
            }
            out.push_str("><v>");
            out.push_str(&format_number(*number));
            out.push_str("</v></c>");
        }
        CellValue::Boolean(boolean) => {
            out.push_str(" t=\"b\"><v>");
            out.push_str(if *boolean { "1" } else { "0" });
            out.push_str("</v></c>");
        }
        CellValue::Text(text) => {
            if text.chars().count() > limits.max_cell_text_chars {
                return err(
                    ErrorCode::LimitExceeded,
                    format!(
                        "cell text exceeds {} characters",
                        limits.max_cell_text_chars
                    ),
                );
            }
            let escaped = escape_xml_text(text)?;
            out.push_str(" t=\"inlineStr\"><is><t xml:space=\"preserve\">");
            out.push_str(&escaped);
            out.push_str("</t></is></c>");
        }
    }
    Ok(out.into_bytes())
}

fn format_number(number: f64) -> String {
    if number == 0.0 {
        return "0".to_owned();
    }
    number.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn minimal_sheet(sheet_data: &str) -> Vec<u8> {
        format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<worksheet xmlns=\"{MAIN_NS}\"><sheetData>{sheet_data}</sheetData></worksheet>"
        )
        .into_bytes()
    }

    #[test]
    fn checks_cell_membership_in_absolute_and_relative_ranges() {
        assert!(cell_ref_in_range("A1", "$A$1:$C$3").unwrap());
        assert!(cell_ref_in_range("C3", "A1:C3").unwrap());
        assert!(!cell_ref_in_range("D3", "A1:C3").unwrap());
        assert!(!cell_ref_in_range("A4", "A1:C3").unwrap());
    }

    #[test]
    fn inserts_missing_cell_in_sorted_position_within_existing_row() {
        let xml = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:C1\"/><sheetData><row r=\"1\"><c r=\"B1\"><v>2</v></c><c r=\"C1\"><v>3</v></c></row></sheetData></worksheet>"
        );
        let patch = patch_worksheet(
            xml.as_bytes(),
            "A1",
            &CellValue::Number(1.0),
            &Limits::default(),
        )
        .unwrap();
        let output = String::from_utf8(patch.new_xml).unwrap();
        assert!(output.contains(
            "<row r=\"1\"><c r=\"A1\"><v>1</v></c><c r=\"B1\"><v>2</v></c><c r=\"C1\"><v>3</v></c></row>"
        ));
        assert!(output.contains("<dimension ref=\"A1:C1\"/>"));
    }

    #[test]
    fn appends_missing_cell_and_inserts_into_empty_existing_row() {
        let append = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:C1\"/><sheetData><row r=\"1\"><c r=\"A1\"><v>1</v></c><c r=\"B1\"><v>2</v></c></row></sheetData></worksheet>"
        );
        let appended = patch_worksheet(
            append.as_bytes(),
            "C1",
            &CellValue::Text("tail".to_owned()),
            &Limits::default(),
        )
        .unwrap();
        assert!(String::from_utf8(appended.new_xml)
            .unwrap()
            .contains("<c r=\"B1\"><v>2</v></c><c r=\"C1\" t=\"inlineStr\"><is><t xml:space=\"preserve\">tail</t></is></c>"));

        let empty = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:A1\"/><sheetData><row r=\"1\"></row></sheetData></worksheet>"
        );
        let inserted = patch_worksheet(
            empty.as_bytes(),
            "A1",
            &CellValue::Boolean(true),
            &Limits::default(),
        )
        .unwrap();
        assert!(
            String::from_utf8(inserted.new_xml)
                .unwrap()
                .contains("<row r=\"1\"><c r=\"A1\" t=\"b\"><v>1</v></c></row>")
        );
    }

    #[test]
    fn refuses_unsafe_missing_cell_insertion_cases() {
        let missing_row = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B2\"/><sheetData><row r=\"2\"><c r=\"A2\"><v>1</v></c></row></sheetData></worksheet>"
        );
        let inserted = patch_worksheet(
            missing_row.as_bytes(),
            "A1",
            &CellValue::Number(1.0),
            &Limits::default(),
        )
        .unwrap();
        assert!(
            String::from_utf8(inserted.new_xml)
                .unwrap()
                .contains("<sheetData><row r=\"1\"><c r=\"A1\"><v>1</v></c></row><row r=\"2\">")
        );

        let no_dimension = minimal_sheet(r#"<row r="1"><c r="B1"><v>2</v></c></row>"#);
        assert_eq!(
            patch_worksheet(
                &no_dimension,
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let styled_row = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B1\"/><sheetData><row r=\"1\" s=\"2\" customFormat=\"1\"><c r=\"B1\"><v>2</v></c></row></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                &styled_row.into_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let unordered_row = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:C1\"/><sheetData><row r=\"1\"><c r=\"B1\"><v>2</v></c><c r=\"A1\"><v>1</v></c></row></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                &unordered_row.into_bytes(),
                "C1",
                &CellValue::Number(3.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let missing_row_outside_dimension = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A2:B2\"/><sheetData><row r=\"2\"><c r=\"B2\"><v>2</v></c></row></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                &missing_row_outside_dimension.into_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let missing_row_unordered = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B5\"/><sheetData><row r=\"4\"><c r=\"B4\"><v>4</v></c></row><row r=\"2\"><c r=\"B2\"><v>2</v></c></row></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                &missing_row_unordered.into_bytes(),
                "A3",
                &CellValue::Number(3.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let missing_row_styled_column = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B5\"/><cols><col min=\"1\" max=\"1\" style=\"2\"/></cols><sheetData><row r=\"1\"><c r=\"B1\"><v>1</v></c></row><row r=\"2\"><c r=\"B2\"><v>2</v></c></row><row r=\"4\"><c r=\"B4\"><v>4</v></c></row></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                &missing_row_styled_column.into_bytes(),
                "A3",
                &CellValue::Number(3.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let missing_row_merged_anchor = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:C5\"/><sheetData><row r=\"1\"><c r=\"A1\"><v>1</v></c></row><row r=\"2\"><c r=\"A2\"><v>2</v></c></row><row r=\"4\"><c r=\"A4\"><v>4</v></c></row></sheetData><mergeCells><mergeCell ref=\"A3:B3\"/></mergeCells></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                &missing_row_merged_anchor.into_bytes(),
                "A3",
                &CellValue::Number(3.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let outside_dimension = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"B1:C1\"/><sheetData><row r=\"1\"><c r=\"B1\"><v>2</v></c></row></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                &outside_dimension.into_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );
    }

    #[test]
    fn refuses_missing_cell_in_column_with_explicit_style() {
        let xml = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B1\"/><cols><col min=\"1\" max=\"1\" width=\"10\" style=\"1\"/></cols><sheetData><row r=\"1\"><c r=\"B1\"><v>2</v></c></row></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                &xml.into_bytes(),
                "A1",
                &CellValue::Text("new".to_owned()),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );
    }

    #[test]
    fn batch_verification_accepts_missing_cell_insertion() {
        let original = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B1\"/><sheetData><row r=\"1\"><c r=\"B1\"><v>2</v></c></row></sheetData></worksheet>"
        )
        .into_bytes();
        let value = CellValue::Number(1.0);
        let patch = patch_worksheet(&original, "A1", &value, &Limits::default()).unwrap();
        verify_batch_patch(
            &original,
            &patch.new_xml,
            &[(String::from("A1"), value)],
            &Limits::default(),
        )
        .unwrap();
    }

    #[test]
    fn inserts_missing_row_in_sorted_position_and_verifies_batch_output() {
        let original = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:C5\"/><sheetData><row r=\"1\"><c r=\"A1\"><v>1</v></c></row><row r=\"2\"><c r=\"A2\"><v>2</v></c></row><row r=\"4\"><c r=\"A4\"><v>4</v></c></row><row r=\"5\"><c r=\"A5\"><v>5</v></c></row></sheetData></worksheet>"
        )
        .into_bytes();
        let value = CellValue::Number(3.0);
        let patch = patch_worksheet(&original, "C3", &value, &Limits::default()).unwrap();
        let output = String::from_utf8(patch.new_xml.clone()).unwrap();
        assert!(output.contains(
            "<row r=\"2\"><c r=\"A2\"><v>2</v></c></row><row r=\"3\"><c r=\"C3\"><v>3</v></c></row><row r=\"4\">"
        ));
        verify_batch_patch(
            &original,
            &patch.new_xml,
            &[(String::from("C3"), value)],
            &Limits::default(),
        )
        .unwrap();
    }

    #[test]
    fn inserts_into_self_closing_sheet_data_when_dimension_contains_target() {
        let original = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1\"/><sheetData/></worksheet>"
        )
        .into_bytes();
        let value = CellValue::Text("new".to_owned());
        let patch = patch_worksheet(&original, "A1", &value, &Limits::default()).unwrap();
        let output = String::from_utf8(patch.new_xml.clone()).unwrap();
        assert!(output.contains(
            "<sheetData><row r=\"1\"><c r=\"A1\" t=\"inlineStr\"><is><t xml:space=\"preserve\">new</t></is></c></row></sheetData>"
        ));
        verify_batch_patch(
            &original,
            &patch.new_xml,
            &[(String::from("A1"), value)],
            &Limits::default(),
        )
        .unwrap();
    }

    #[test]
    fn inserts_target_cell_into_safe_self_closing_row() {
        let original = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1\"/><sheetData><row r=\"1\" spans=\"1:1\"/></sheetData></worksheet>"
        )
        .into_bytes();
        let value = CellValue::Text("new".to_owned());
        let patch = patch_worksheet(&original, "A1", &value, &Limits::default()).unwrap();
        let output = String::from_utf8(patch.new_xml.clone()).unwrap();
        assert!(output.contains(
            "<row r=\"1\" spans=\"1:1\"><c r=\"A1\" t=\"inlineStr\"><is><t xml:space=\"preserve\">new</t></is></c></row>"
        ));
        verify_batch_patch(
            &original,
            &patch.new_xml,
            &[(String::from("A1"), value)],
            &Limits::default(),
        )
        .unwrap();
    }

    #[test]
    fn batch_verification_refuses_two_targets_in_one_self_closing_row() {
        let original = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B1\"/><sheetData><row r=\"1\" spans=\"1:2\"/></sheetData></worksheet>"
        )
        .into_bytes();
        let first_value = CellValue::Text("first".to_owned());
        let second_value = CellValue::Text("second".to_owned());
        let first = patch_worksheet(&original, "A1", &first_value, &Limits::default()).unwrap();
        let second =
            patch_worksheet(&first.new_xml, "B1", &second_value, &Limits::default()).unwrap();
        assert_eq!(
            verify_batch_patch(
                &original,
                &second.new_xml,
                &[
                    (String::from("A1"), first_value),
                    (String::from("B1"), second_value),
                ],
                &Limits::default(),
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );
    }

    #[test]
    fn refuses_unsafe_self_closing_row_replacements() {
        let styled = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1\"/><sheetData><row r=\"1\" s=\"1\"/></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                styled.as_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let spans_exclude_target = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B1\"/><sheetData><row r=\"1\" spans=\"2:2\"/></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                spans_exclude_target.as_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let unknown_attribute = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1\"/><sheetData><row r=\"1\" hidden=\"1\"/></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                unknown_attribute.as_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let merged_anchor = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B1\"/><sheetData><row r=\"1\" spans=\"1:2\"/></sheetData><mergeCells><mergeCell ref=\"A1:B1\"/></mergeCells></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                merged_anchor.as_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let merged_non_anchor = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B1\"/><sheetData><row r=\"1\" spans=\"1:2\"/></sheetData><mergeCells><mergeCell ref=\"A1:B1\"/></mergeCells></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                merged_non_anchor.as_bytes(),
                "B1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::MergedCell
        );

        let outside_dimension = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"B1:B2\"/><sheetData><row r=\"1\" spans=\"1:1\"/></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                outside_dimension.as_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );
    }

    #[test]
    fn refuses_unsafe_self_closing_sheet_data_replacements() {
        let with_attributes = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1\"/><sheetData custom=\"1\"/></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                with_attributes.as_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let outside_dimension = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"B1:B2\"/><sheetData/></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                outside_dimension.as_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let styled_column = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1\"/><cols><col min=\"1\" max=\"1\" style=\"2\"/></cols><sheetData/></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                styled_column.as_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let merged_anchor = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B1\"/><sheetData/><mergeCells><mergeCell ref=\"A1:B1\"/></mergeCells></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                merged_anchor.as_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );
    }

    #[test]
    fn batch_verification_refuses_multiple_created_rows_atomically() {
        let original = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:C5\"/><sheetData><row r=\"1\"><c r=\"A1\"><v>1</v></c></row><row r=\"5\"><c r=\"A5\"><v>5</v></c></row></sheetData></worksheet>"
        )
        .into_bytes();
        let first_value = CellValue::Number(2.0);
        let second_value = CellValue::Number(3.0);
        let first = patch_worksheet(&original, "A2", &first_value, &Limits::default()).unwrap();
        let second =
            patch_worksheet(&first.new_xml, "B3", &second_value, &Limits::default()).unwrap();
        assert_eq!(
            verify_batch_patch(
                &original,
                &second.new_xml,
                &[
                    (String::from("A2"), first_value),
                    (String::from("B3"), second_value),
                ],
                &Limits::default(),
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );
    }

    #[test]
    fn batch_verification_accepts_multiple_missing_cells_in_one_row_in_any_request_order() {
        let original = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:C1\"/><sheetData><row r=\"1\"><c r=\"C1\"><v>3</v></c></row></sheetData></worksheet>"
        )
        .into_bytes();
        let value_b = CellValue::Text("b".to_owned());
        let value_a = CellValue::Text("a".to_owned());
        let first = patch_worksheet(&original, "B1", &value_b, &Limits::default()).unwrap();
        let second = patch_worksheet(&first.new_xml, "A1", &value_a, &Limits::default()).unwrap();
        verify_batch_patch(
            &original,
            &second.new_xml,
            &[(String::from("B1"), value_b), (String::from("A1"), value_a)],
            &Limits::default(),
        )
        .unwrap();
        let output = String::from_utf8(second.new_xml).unwrap();
        assert!(output.contains(
            "<row r=\"1\"><c r=\"A1\" t=\"inlineStr\"><is><t xml:space=\"preserve\">a</t></is></c><c r=\"B1\" t=\"inlineStr\"><is><t xml:space=\"preserve\">b</t></is></c><c r=\"C1\"><v>3</v></c></row>"
        ));
    }

    #[test]
    fn replaces_numeric_cell_and_preserves_surrounding_bytes() {
        let xml =
            minimal_sheet(r#"<row r="2"><c r="A2" s="1"><v>1</v></c><c r="B2"><v>7</v></c></row>"#);
        let patch =
            patch_worksheet(&xml, "B2", &CellValue::Number(42.5), &Limits::default()).unwrap();
        let original_span = analyze_worksheet(&xml, parse_cell_ref("B2").unwrap())
            .unwrap()
            .span;
        let patched_span = analyze_worksheet(&patch.new_xml, parse_cell_ref("B2").unwrap())
            .unwrap()
            .span;
        assert_eq!(
            &xml[..original_span.start],
            &patch.new_xml[..patched_span.start]
        );
        assert_eq!(
            &xml[original_span.end..],
            &patch.new_xml[patched_span.end..]
        );
        let text = String::from_utf8(patch.new_xml).unwrap();
        assert!(text.contains(r#"<c r="B2"><v>42.5</v></c>"#));
        assert!(text.contains(r#"<c r="A2" s="1"><v>1</v></c>"#));
    }

    #[test]
    fn writes_plain_text_as_inline_string() {
        let xml = minimal_sheet(r#"<row r="1"><c r="A1"><v>1</v></c></row>"#);
        let patch = patch_worksheet(
            &xml,
            "A1",
            &CellValue::Text("a & <b>".to_owned()),
            &Limits::default(),
        )
        .unwrap();
        assert!(String::from_utf8(patch.new_xml).unwrap().contains(
            r#"<c r="A1" t="inlineStr"><is><t xml:space="preserve">a &amp; &lt;b&gt;</t></is></c>"#
        ));
    }

    #[test]
    fn refuses_formula_shared_string_and_merged_targets() {
        let formula = minimal_sheet(r#"<row r="1"><c r="A1"><f>1+1</f><v>2</v></c></row>"#);
        assert_eq!(
            patch_worksheet(&formula, "A1", &CellValue::Number(3.0), &Limits::default())
                .unwrap_err()
                .code(),
            ErrorCode::FormulaCell
        );
        let shared = minimal_sheet(r#"<row r="1"><c r="A1" t="s"><v>0</v></c></row>"#);
        let shared_patch = patch_worksheet(
            &shared,
            "A1",
            &CellValue::Text("x".to_owned()),
            &Limits::default(),
        )
        .unwrap();
        assert_eq!(shared_patch.shared_string_index, Some(0));
        assert!(
            String::from_utf8(shared_patch.new_xml)
                .unwrap()
                .contains(r#"<c r="A1" t="inlineStr">"#)
        );
        let merged = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><sheetData><row r=\"1\"><c r=\"A1\" s=\"2\"><v>1</v></c><c r=\"B1\"><v>2</v></c></row></sheetData><mergeCells><mergeCell ref=\"A1:B1\"/></mergeCells></worksheet>"
        )
        .into_bytes();
        let anchor =
            patch_worksheet(&merged, "A1", &CellValue::Number(3.0), &Limits::default()).unwrap();
        let anchor_xml = String::from_utf8(anchor.new_xml).unwrap();
        assert!(anchor_xml.contains(r#"<c r="A1" s="2"><v>3</v></c>"#));
        assert!(anchor_xml.contains(r#"<mergeCell ref="A1:B1"/>"#));

        assert_eq!(
            patch_worksheet(&merged, "B1", &CellValue::Number(4.0), &Limits::default())
                .unwrap_err()
                .code(),
            ErrorCode::MergedCell
        );
    }

    #[test]
    fn preserves_opaque_extensions_outside_sheet_data_but_refuses_data_subtrees() {
        let alt = minimal_sheet(
            r#"<row r="1"><mc:AlternateContent xmlns:mc="urn:mc"><mc:Choice Requires="x"><c r="A1"><v>1</v></c></mc:Choice></mc:AlternateContent></row>"#,
        );
        assert_eq!(
            patch_worksheet(&alt, "A1", &CellValue::Number(3.0), &Limits::default())
                .unwrap_err()
                .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let ext = minimal_sheet(r#"<row r="1"><c r="A1"><v>1</v></c></row>"#);
        let ext = String::from_utf8(ext)
            .unwrap()
            .replace(
                r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">"#,
                r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:mc="urn:markup-compatibility" xmlns:x14ac="urn:excel-extension" mc:Ignorable="x14ac">"#,
            )
            .replace(
                "</worksheet>",
                r#"<extLst><ext uri="urn:example"><mc:AlternateContent/></ext></extLst></worksheet>"#,
            );
        let patch = patch_worksheet(
            ext.as_bytes(),
            "A1",
            &CellValue::Number(3.0),
            &Limits::default(),
        )
        .unwrap();
        let output = String::from_utf8(patch.new_xml).unwrap();
        assert!(
            output.contains(
                r#"<extLst><ext uri="urn:example"><mc:AlternateContent/></ext></extLst>"#
            )
        );
        assert!(output.contains(r#"mc:Ignorable="x14ac""#));

        let undeclared_prefix = minimal_sheet(r#"<row r="1"><c r="A1"><v>1</v></c></row>"#);
        let undeclared_prefix = String::from_utf8(undeclared_prefix)
            .unwrap()
            .replace("</worksheet>", "<x14:future/></worksheet>");
        assert_eq!(
            patch_worksheet(
                undeclared_prefix.as_bytes(),
                "A1",
                &CellValue::Number(3.0),
                &Limits::default(),
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let target_markup = minimal_sheet(r#"<row r="1"><c r="A1"><extLst/></c></row>"#);
        assert_eq!(
            patch_worksheet(
                &target_markup,
                "A1",
                &CellValue::Number(3.0),
                &Limits::default(),
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let sheet_data_markup =
            minimal_sheet(r#"<row r="1"><c r="A1"><v>1</v></c></row><unknownData/>"#);
        assert_eq!(
            patch_worksheet(
                &sheet_data_markup,
                "A1",
                &CellValue::Number(3.0),
                &Limits::default(),
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );
    }

    #[test]
    fn preserves_rich_text_runs_in_non_target_cells() {
        let xml = minimal_sheet(
            r#"<row r="1"><c r="A1"><v>1</v></c><c r="B1" t="inlineStr"><is><r><t>rich</t></r></is></c></row>"#,
        );
        let patch =
            patch_worksheet(&xml, "A1", &CellValue::Number(2.0), &Limits::default()).unwrap();
        let output = String::from_utf8(patch.new_xml).unwrap();
        assert!(output.contains(r#"<r><t>rich</t></r>"#));
    }
}
, "");
    let range = parse_range(&normalized)?;
    Ok(range.contains(cell))
}

fn parse_range(raw: &str) -> Result<CellRange> {
    let mut split = raw.split(':');
    let start = split.next().ok_or_else(|| {
        PreservationError::new(ErrorCode::InvalidArgument, "empty range reference")
    })?;
    let end = split.next().unwrap_or(start);
    if split.next().is_some() {
        return err(
            ErrorCode::InvalidArgument,
            format!("malformed range reference {raw:?}"),
        );
    }
    let start = parse_cell_ref(start)?;
    let end = parse_cell_ref(end)?;
    if start.row > end.row || start.col > end.col {
        return err(
            ErrorCode::InvalidArgument,
            format!("reversed range reference {raw:?}"),
        );
    }
    Ok(CellRange { start, end })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum NodeKind {
    Worksheet,
    SheetData,
    Dimension,
    Cols,
    Col,
    Row,
    Cell,
    Is,
    T,
    V,
    F,
    MergeCells,
    MergeCell,
    Other,
}

fn map_element(name: &str) -> Option<NodeKind> {
    if name.contains(':') {
        return None;
    }
    Some(match name {
        "worksheet" => NodeKind::Worksheet,
        "sheetData" => NodeKind::SheetData,
        "row" => NodeKind::Row,
        "c" => NodeKind::Cell,
        "is" => NodeKind::Is,
        "t" => NodeKind::T,
        "v" => NodeKind::V,
        "f" => NodeKind::F,
        "mergeCells" => NodeKind::MergeCells,
        "mergeCell" => NodeKind::MergeCell,
        "dimension" => NodeKind::Dimension,
        "cols" => NodeKind::Cols,
        "col" => NodeKind::Col,
        "sheetPr"
        | "tabColor"
        | "outlinePr"
        | "pageSetUpPr"
        | "sheetViews"
        | "sheetView"
        | "pane"
        | "selection"
        | "pivotSelection"
        | "sheetFormatPr"
        | "sheetCalcPr"
        | "sheetProtection"
        | "protectedRanges"
        | "protectedRange"
        | "scenarios"
        | "scenario"
        | "inputCells"
        | "autoFilter"
        | "filterColumn"
        | "customFilters"
        | "customFilter"
        | "dynamicFilter"
        | "top10"
        | "colorFilter"
        | "iconFilter"
        | "sortState"
        | "sortCondition"
        | "dataConsolidate"
        | "dataRefs"
        | "dataRef"
        | "customSheetViews"
        | "customSheetView"
        | "phoneticPr"
        | "conditionalFormatting"
        | "cfRule"
        | "formula"
        | "colorScale"
        | "cfvo"
        | "dataBar"
        | "iconSet"
        | "dataValidations"
        | "dataValidation"
        | "formula1"
        | "formula2"
        | "hyperlinks"
        | "hyperlink"
        | "printOptions"
        | "pageMargins"
        | "pageSetup"
        | "headerFooter"
        | "oddHeader"
        | "oddFooter"
        | "evenHeader"
        | "evenFooter"
        | "firstHeader"
        | "firstFooter"
        | "rowBreaks"
        | "brk"
        | "colBreaks"
        | "customProperties"
        | "customProperty"
        | "cellWatches"
        | "cellWatch"
        | "ignoredErrors"
        | "ignoredError"
        | "smartTags"
        | "smartTag"
        | "smartTagPr"
        | "smartTagType"
        | "drawing"
        | "legacyDrawing"
        | "legacyDrawingHF"
        | "picture"
        | "oleObjects"
        | "oleObject"
        | "controls"
        | "control"
        | "webPublishItems"
        | "webPublishItem"
        | "tableParts"
        | "tablePart" => NodeKind::Other,
        _ => return None,
    })
}

#[derive(Clone, Debug)]
struct TargetInfo {
    span: Range<usize>,
    style: Option<String>,
    shared_string_index: Option<u32>,
    row_inserted: bool,
    sheet_data_replaced: bool,
    row_replaced: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum TargetType {
    NumericOrBlank,
    Boolean,
    InlineStr,
    SharedString,
}

#[derive(Clone, Debug)]
struct TargetState {
    start: usize,
    style: Option<String>,
    existing_type: TargetType,
    has_v: bool,
    has_is: bool,
    value_text: Option<String>,
}

impl TargetState {
    fn finish(self, end: usize) -> Result<TargetInfo> {
        match self.existing_type {
            TargetType::InlineStr => {
                if self.has_v {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "inline-string cell also contains <v>",
                    );
                }
            }
            TargetType::NumericOrBlank | TargetType::Boolean => {
                if self.has_is {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "non-inline-string cell contains <is>",
                    );
                }
            }
            TargetType::SharedString => {
                if self.has_is || !self.has_v {
                    return err(
                        ErrorCode::SharedStringCell,
                        "shared-string target must contain exactly one <v> index",
                    );
                }
            }
        }
        let shared_string_index = if self.existing_type == TargetType::SharedString {
            let raw = self.value_text.as_deref().unwrap_or("").trim();
            if raw.is_empty() || !raw.bytes().all(|byte| byte.is_ascii_digit()) {
                return err(
                    ErrorCode::SharedStringCell,
                    "shared-string target has an invalid index value",
                );
            }
            Some(raw.parse::<u32>().map_err(|_| {
                PreservationError::new(
                    ErrorCode::SharedStringCell,
                    "shared-string target index overflows",
                )
            })?)
        } else {
            None
        };
        Ok(TargetInfo {
            span: self.start..end,
            style: self.style,
            shared_string_index,
            row_inserted: false,
            sheet_data_replaced: false,
            row_replaced: false,
        })
    }
}

struct Analyzer {
    target: CellRef,
    stack: Vec<NodeKind>,
    sheet_data_seen: bool,
    sheet_data_depth: usize,
    sheet_data_open_end: Option<usize>,
    sheet_data_span: Option<Range<usize>>,
    sheet_data_self_closing: bool,
    sheet_data_has_attributes: bool,
    sheet_data_tag_supported: bool,
    sheet_data_last_row_index: Option<u32>,
    sheet_data_last_row_end: Option<usize>,
    sheet_data_insert_before: Option<usize>,
    sheet_data_rows_ordered: bool,
    current_row: Option<u32>,
    current_row_open_end: Option<usize>,
    current_row_insert_before: Option<usize>,
    current_row_last_cell_end: Option<usize>,
    current_row_last_col: Option<u32>,
    current_row_ordered: bool,
    current_row_insert_allowed: bool,
    target_row_count: usize,
    dimension: Option<CellRange>,
    target_column_has_explicit_style: bool,
    target_in_merged_range: bool,
    current_cell: Option<CellRef>,
    target_state: Option<TargetState>,
    target_info: Option<TargetInfo>,
    is_state: Option<u8>,
    saw_worksheet: bool,
    opaque_depth: usize,
    namespace_stack: Vec<Vec<String>>,
    opaque_namespace_stack: Vec<Vec<String>>,
}

impl Analyzer {
    fn new(target: CellRef) -> Self {
        Self {
            target,
            stack: Vec::new(),
            sheet_data_seen: false,
            sheet_data_depth: 0,
            sheet_data_open_end: None,
            sheet_data_span: None,
            sheet_data_self_closing: false,
            sheet_data_has_attributes: false,
            sheet_data_tag_supported: false,
            sheet_data_last_row_index: None,
            sheet_data_last_row_end: None,
            sheet_data_insert_before: None,
            sheet_data_rows_ordered: true,
            current_row: None,
            current_row_open_end: None,
            current_row_insert_before: None,
            current_row_last_cell_end: None,
            current_row_last_col: None,
            current_row_ordered: true,
            current_row_insert_allowed: true,
            target_row_count: 0,
            dimension: None,
            target_column_has_explicit_style: false,
            target_in_merged_range: false,
            current_cell: None,
            target_state: None,
            target_info: None,
            is_state: None,
            saw_worksheet: false,
            opaque_depth: 0,
            namespace_stack: Vec::new(),
            opaque_namespace_stack: Vec::new(),
        }
    }

    fn handle(&mut self, event: XmlEvent<'_>) -> Result<()> {
        if self.opaque_depth > 0 {
            match event {
                XmlEvent::StartTag {
                    name,
                    attrs_raw,
                    self_closing,
                    ..
                } => {
                    let parent_scope = self
                        .opaque_namespace_stack
                        .last()
                        .cloned()
                        .unwrap_or_default();
                    let scope = extend_namespace_scope(&parent_scope, name, attrs_raw)?;
                    if !self_closing {
                        self.opaque_depth += 1;
                        self.opaque_namespace_stack.push(scope);
                    }
                }
                XmlEvent::EndTag { .. } => {
                    self.opaque_depth = self.opaque_depth.saturating_sub(1);
                    self.opaque_namespace_stack.pop();
                }
                XmlEvent::XmlDecl
                | XmlEvent::Comment
                | XmlEvent::Text { .. }
                | XmlEvent::CData { .. } => {}
            }
            return Ok(());
        }
        match event {
            XmlEvent::XmlDecl | XmlEvent::Comment => Ok(()),
            XmlEvent::Text { raw } => {
                if self.stack.last() == Some(&NodeKind::V)
                    && self.current_cell == Some(self.target)
                    && self
                        .target_state
                        .as_ref()
                        .is_some_and(|state| state.existing_type == TargetType::SharedString)
                    && !raw.trim().is_empty()
                {
                    let state = self.target_state.as_mut().ok_or_else(|| {
                        PreservationError::new(
                            ErrorCode::SharedStringCell,
                            "shared-string value has no target cell state",
                        )
                    })?;
                    if state.value_text.replace(raw.trim().to_owned()).is_some() {
                        return err(
                            ErrorCode::SharedStringCell,
                            "shared-string target contains multiple index text segments",
                        );
                    }
                    return Ok(());
                }
                if !raw.trim().is_empty()
                    && matches!(
                        self.stack.last(),
                        Some(NodeKind::Is | NodeKind::Cell | NodeKind::Row | NodeKind::SheetData)
                    )
                {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "unexpected character data inside worksheet structural element",
                    );
                }
                Ok(())
            }
            XmlEvent::CData { raw } => {
                if self.stack.last() == Some(&NodeKind::V)
                    && self.current_cell == Some(self.target)
                    && self
                        .target_state
                        .as_ref()
                        .is_some_and(|state| state.existing_type == TargetType::SharedString)
                    && !raw.trim().is_empty()
                {
                    return err(
                        ErrorCode::SharedStringCell,
                        "shared-string index must not use CDATA",
                    );
                }
                if !raw.trim().is_empty()
                    && matches!(
                        self.stack.last(),
                        Some(NodeKind::Is | NodeKind::Cell | NodeKind::Row | NodeKind::SheetData)
                    )
                {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "unexpected CDATA inside worksheet structural element",
                    );
                }
                Ok(())
            }
            XmlEvent::StartTag {
                name,
                attrs_raw,
                self_closing,
                start,
                end,
            } => self.start_tag(name, attrs_raw, self_closing, start, end),
            XmlEvent::EndTag { end } => self.end_tag(end),
        }
    }

    fn start_tag(
        &mut self,
        name: &str,
        attrs_raw: &str,
        self_closing: bool,
        start: usize,
        end: usize,
    ) -> Result<()> {
        let parent = self.stack.last().copied();
        let Some(kind) = map_element(name) else {
            let non_target_rich_text_run = parent == Some(NodeKind::Is)
                && self.current_cell.is_some_and(|cell| cell != self.target);
            if self.current_cell == Some(self.target)
                || (self.sheet_data_depth > 0 && !non_target_rich_text_run)
            {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    format!("unsupported markup <{name}> inside worksheet data or edited cell"),
                );
            }
            let parent_scope = self.namespace_stack.last().cloned().unwrap_or_default();
            let scope = extend_namespace_scope(&parent_scope, name, attrs_raw)?;
            if !self_closing {
                self.opaque_depth = 1;
                self.opaque_namespace_stack.push(scope);
            }
            return Ok(());
        };
        let namespace_scope = if kind == NodeKind::Worksheet {
            validate_root_attrs(attrs_raw)?
        } else {
            let parent_scope = self.namespace_stack.last().cloned().unwrap_or_default();
            extend_namespace_scope(&parent_scope, name, attrs_raw)?
        };
        if kind == NodeKind::Other
            && (self.current_cell == Some(self.target)
                || (self.sheet_data_depth > 0 && self.current_cell.is_none()))
        {
            return err(
                ErrorCode::UnsupportedWorksheet,
                format!("unsupported worksheet structure <{name}> inside sheetData or edited cell"),
            );
        }
        if parent == Some(NodeKind::Is) && name != "t" && self.current_cell == Some(self.target) {
            return err(
                ErrorCode::UnsupportedWorksheet,
                format!("rich text or inline markup element <{name}> is not supported"),
            );
        }
        if parent == Some(NodeKind::T) && self.current_cell == Some(self.target) {
            return err(
                ErrorCode::UnsupportedWorksheet,
                "nested markup inside edited inline-string text",
            );
        }
        if parent == Some(NodeKind::V) && self.current_cell == Some(self.target) {
            return err(
                ErrorCode::UnsupportedWorksheet,
                "nested markup inside edited cell value",
            );
        }
        if kind == NodeKind::Worksheet {
            if parent.is_some() || self.saw_worksheet {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "multiple or nested worksheet roots",
                );
            }
            self.saw_worksheet = true;
        }

        match kind {
            NodeKind::Worksheet => {}
            NodeKind::Dimension => {
                if parent != Some(NodeKind::Worksheet) || self.dimension.is_some() {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "dimension is not a unique worksheet child",
                    );
                }
                let reference = find_attr_owned(attrs_raw, "ref")?.ok_or_else(|| {
                    PreservationError::new(
                        ErrorCode::UnsupportedWorksheet,
                        "worksheet dimension is missing ref",
                    )
                })?;
                self.dimension = Some(parse_range(&reference)?);
            }
            NodeKind::Cols => {
                if parent != Some(NodeKind::Worksheet) {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "cols is not a worksheet child",
                    );
                }
            }
            NodeKind::Col => {
                if parent != Some(NodeKind::Cols) || !self_closing {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "column definitions must be empty children of cols",
                    );
                }
                if let Some(style_raw) = find_attr_owned(attrs_raw, "style")? {
                    let style = style_raw.parse::<u32>().map_err(|_| {
                        PreservationError::new(
                            ErrorCode::UnsupportedWorksheet,
                            "column style index is invalid",
                        )
                    })?;
                    if style > 0 {
                        let min_raw = find_attr_owned(attrs_raw, "min")?.ok_or_else(|| {
                            PreservationError::new(
                                ErrorCode::UnsupportedWorksheet,
                                "styled column definition is missing min",
                            )
                        })?;
                        let max_raw = find_attr_owned(attrs_raw, "max")?.ok_or_else(|| {
                            PreservationError::new(
                                ErrorCode::UnsupportedWorksheet,
                                "styled column definition is missing max",
                            )
                        })?;
                        let min = min_raw.parse::<u32>().map_err(|_| {
                            PreservationError::new(
                                ErrorCode::UnsupportedWorksheet,
                                "styled column min is invalid",
                            )
                        })?;
                        let max = max_raw.parse::<u32>().map_err(|_| {
                            PreservationError::new(
                                ErrorCode::UnsupportedWorksheet,
                                "styled column max is invalid",
                            )
                        })?;
                        if min == 0 || min > max || max > 16_384 {
                            return err(
                                ErrorCode::UnsupportedWorksheet,
                                "styled column range is invalid",
                            );
                        }
                        if self.target.col >= min && self.target.col <= max {
                            self.target_column_has_explicit_style = true;
                        }
                    }
                }
            }
            NodeKind::SheetData => {
                if parent != Some(NodeKind::Worksheet) {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "sheetData is not a worksheet child",
                    );
                }
                if self.sheet_data_seen {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "duplicate sheetData element",
                    );
                }
                self.sheet_data_seen = true;
                self.sheet_data_open_end = Some(end);
                self.sheet_data_span = Some(start..end);
                self.sheet_data_self_closing = self_closing;
                self.sheet_data_has_attributes = !attrs_raw.trim().is_empty();
                self.sheet_data_tag_supported = name == "sheetData";
                if !self_closing {
                    self.sheet_data_depth += 1;
                }
            }
            NodeKind::Row => {
                if parent != Some(NodeKind::SheetData) {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "row is not inside sheetData",
                    );
                }
                let row_attr = find_attr_owned(attrs_raw, "r")?;
                self.current_row = match row_attr.as_deref() {
                    Some(value) => Some(parse_row_index(value)?),
                    None => None,
                };
                match self.current_row {
                    Some(row) => {
                        if self
                            .sheet_data_last_row_index
                            .is_some_and(|previous| row <= previous)
                        {
                            self.sheet_data_rows_ordered = false;
                        }
                        self.sheet_data_last_row_index = Some(row);
                        if row > self.target.row && self.sheet_data_insert_before.is_none() {
                            self.sheet_data_insert_before = Some(start);
                        }
                    }
                    None => self.sheet_data_rows_ordered = false,
                }
                if self_closing {
                    self.sheet_data_last_row_end = Some(end);
                }
                self.current_row_open_end = Some(end);
                self.current_row_insert_before = None;
                self.current_row_last_cell_end = None;
                self.current_row_last_col = None;
                self.current_row_ordered = true;
                let row_style = find_attr_owned(attrs_raw, "s")?.is_some();
                let custom_format =
                    find_attr_owned(attrs_raw, "customFormat")?.is_some_and(|value| value != "0");
                self.current_row_insert_allowed = !row_style && !custom_format && !self_closing;
                if self.current_row == Some(self.target.row) {
                    self.target_row_count += 1;
                    if self.target_row_count > 1 {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            format!("worksheet contains duplicate row {}", self.target.row),
                        );
                    }
                    if self_closing {
                        if !row_has_only_reference_and_spans(attrs_raw)
                            || row_style
                            || custom_format
                        {
                            return err(
                                ErrorCode::UnsupportedWorksheet,
                                "cannot insert a target cell into a self-closing row with unsupported attributes or formatting",
                            );
                        }
                        if let Some(spans) = find_attr_owned(attrs_raw, "spans")? {
                            let (min_raw, max_raw) = spans.split_once(':').ok_or_else(|| {
                                PreservationError::new(
                                    ErrorCode::UnsupportedWorksheet,
                                    "self-closing row spans attribute is invalid",
                                )
                            })?;
                            let min = min_raw.parse::<u32>().map_err(|_| {
                                PreservationError::new(
                                    ErrorCode::UnsupportedWorksheet,
                                    "self-closing row spans minimum is invalid",
                                )
                            })?;
                            let max = max_raw.parse::<u32>().map_err(|_| {
                                PreservationError::new(
                                    ErrorCode::UnsupportedWorksheet,
                                    "self-closing row spans maximum is invalid",
                                )
                            })?;
                            if min == 0
                                || min > max
                                || max > 16_384
                                || self.target.col < min
                                || self.target.col > max
                            {
                                return err(
                                    ErrorCode::UnsupportedWorksheet,
                                    "self-closing row spans do not contain the target column",
                                );
                            }
                        }
                        self.target_info = Some(TargetInfo {
                            span: start..end,
                            style: None,
                            shared_string_index: None,
                            row_inserted: false,
                            sheet_data_replaced: false,
                            row_replaced: true,
                        });
                    }
                }
            }
            NodeKind::Cell => {
                if parent != Some(NodeKind::Row) {
                    return err(ErrorCode::UnsupportedWorksheet, "cell is not inside a row");
                }
                let attrs = parse_cell_attrs(attrs_raw)?;
                let raw_ref = attrs.r.as_deref().ok_or_else(|| {
                    PreservationError::new(
                        ErrorCode::UnsupportedWorksheet,
                        "cell is missing r attribute",
                    )
                })?;
                let cell_ref = parse_cell_ref(raw_ref)?;
                if let Some(row) = self.current_row
                    && row != cell_ref.row
                {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        format!("cell {raw_ref} is in row {row}"),
                    );
                }
                if self.current_row == Some(self.target.row) {
                    if let Some(previous_col) = self.current_row_last_col
                        && cell_ref.col <= previous_col
                    {
                        self.current_row_ordered = false;
                    }
                    if cell_ref.col > self.target.col && self.current_row_insert_before.is_none() {
                        self.current_row_insert_before = Some(start);
                    }
                    if self_closing {
                        self.current_row_last_col = Some(cell_ref.col);
                        self.current_row_last_cell_end = Some(end);
                    }
                }
                let is_target = cell_ref == self.target;
                if is_target {
                    if attrs.has_cm_or_vm || attrs.has_ph {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            "cell metadata/spill/phonetic attributes are not supported on the edited cell",
                        );
                    }
                    if attrs.has_unknown {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            "unknown attribute on edited cell",
                        );
                    }
                    if let Some(style) = attrs.s.as_deref()
                        && (style.is_empty() || !style.bytes().all(|byte| byte.is_ascii_digit()))
                    {
                        return err(ErrorCode::UnsupportedWorksheet, "invalid cell style index");
                    }
                    let target_type = match attrs.t.as_deref() {
                        None | Some("n") => TargetType::NumericOrBlank,
                        Some("b") => TargetType::Boolean,
                        Some("inlineStr") => TargetType::InlineStr,
                        Some("s") => TargetType::SharedString,
                        Some("str") | Some("e") | Some("d") => {
                            return err(
                                ErrorCode::UnsupportedWorksheet,
                                format!(
                                    "cell type {:?} is not supported for the edited cell",
                                    attrs.t
                                ),
                            );
                        }
                        Some(other) => {
                            return err(
                                ErrorCode::UnsupportedWorksheet,
                                format!("unknown cell type {other:?}"),
                            );
                        }
                    };
                    if self.target_info.is_some() || self.target_state.is_some() {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            "duplicate target cell reference",
                        );
                    }
                    if self_closing {
                        self.target_info = Some(
                            TargetState {
                                start,
                                style: attrs.s.map(Cow::into_owned),
                                existing_type: target_type,
                                has_v: false,
                                has_is: false,
                                value_text: None,
                            }
                            .finish(end)?,
                        );
                    } else {
                        self.current_cell = Some(cell_ref);
                        self.target_state = Some(TargetState {
                            start,
                            style: attrs.s.map(Cow::into_owned),
                            existing_type: target_type,
                            has_v: false,
                            has_is: false,
                            value_text: None,
                        });
                    }
                } else if !self_closing {
                    self.current_cell = Some(cell_ref);
                }
            }
            NodeKind::Is => {
                if parent != Some(NodeKind::Cell) {
                    return err(ErrorCode::UnsupportedWorksheet, "<is> is not inside a cell");
                }
                if self.current_cell == Some(self.target) && !attrs_raw.trim().is_empty() {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "<is> must not have attributes on the edited cell",
                    );
                }
                if let Some(cell_ref) = self.current_cell
                    && cell_ref == self.target
                {
                    let state = self.target_state.as_mut().ok_or_else(|| {
                        PreservationError::new(
                            ErrorCode::UnsupportedWorksheet,
                            "missing target cell state",
                        )
                    })?;
                    if state.has_v || state.has_is {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            "cell contains multiple value representations",
                        );
                    }
                    state.has_is = true;
                }
                if !self_closing {
                    self.is_state = Some(0);
                }
            }
            NodeKind::T => {
                if parent != Some(NodeKind::Is) {
                    return err(ErrorCode::UnsupportedWorksheet, "<t> is not inside <is>");
                }
                if self.current_cell == Some(self.target) {
                    validate_t_attrs(attrs_raw)?;
                }
                let Some(count) = self.is_state.as_mut() else {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "inline-string text outside <is>",
                    );
                };
                if *count >= 1 {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "multiple inline-string text runs",
                    );
                }
                *count += 1;
            }
            NodeKind::V => {
                if parent != Some(NodeKind::Cell) {
                    return err(ErrorCode::UnsupportedWorksheet, "<v> is not inside a cell");
                }
                if self.current_cell == Some(self.target) && !attrs_raw.trim().is_empty() {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "<v> must not have attributes on the edited cell",
                    );
                }
                if let Some(cell_ref) = self.current_cell
                    && cell_ref == self.target
                {
                    let state = self.target_state.as_mut().ok_or_else(|| {
                        PreservationError::new(
                            ErrorCode::UnsupportedWorksheet,
                            "missing target cell state",
                        )
                    })?;
                    if state.has_v || state.has_is {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            "cell contains multiple value representations",
                        );
                    }
                    state.has_v = true;
                }
            }
            NodeKind::F => {
                if parent != Some(NodeKind::Cell) {
                    return err(ErrorCode::UnsupportedWorksheet, "<f> is not inside a cell");
                }
                if let Some(cell_ref) = self.current_cell
                    && cell_ref == self.target
                {
                    return err(
                        ErrorCode::FormulaCell,
                        "formula cells and shared/array/spill formula intersections are not supported",
                    );
                }
                if let Some(cell_ref) = self.current_cell {
                    self.validate_formula(attrs_raw, cell_ref)?;
                }
            }
            NodeKind::MergeCells => {
                if parent != Some(NodeKind::Worksheet) {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "mergeCells is not a worksheet child",
                    );
                }
            }
            NodeKind::MergeCell => {
                if parent != Some(NodeKind::MergeCells) {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "mergeCell is not inside mergeCells",
                    );
                }
                let reference = find_attr_owned(attrs_raw, "ref")?.ok_or_else(|| {
                    PreservationError::new(
                        ErrorCode::UnsupportedWorksheet,
                        "mergeCell is missing ref",
                    )
                })?;
                let range = parse_range(&reference)?;
                if range.contains(self.target) {
                    self.target_in_merged_range = true;
                }
                if range.contains(self.target) && range.start != self.target {
                    return err(
                        ErrorCode::MergedCell,
                        format!(
                            "target cell {} is a non-anchor cell inside merged range {reference}",
                            self.target.canonical()
                        ),
                    );
                }

                if self
                    .target_info
                    .as_ref()
                    .is_some_and(|info| info.row_inserted)
                    && range.contains(self.target)
                {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "cannot insert a missing worksheet row inside a merged range",
                    );
                }
            }
            NodeKind::Other => {}
        }
        if !self_closing {
            self.stack.push(kind);
            self.namespace_stack.push(namespace_scope);
        }
        Ok(())
    }

    fn validate_formula(&self, attrs_raw: &str, cell_ref: CellRef) -> Result<()> {
        let mut formula_type: Option<String> = None;
        let mut reference: Option<String> = None;
        for attr in AttrIter::new(attrs_raw) {
            let attr = attr?;
            if attr.name.contains(':') && attr.name != "xml:space" && !attr.name.starts_with("r:") {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "unsupported attribute on <f>",
                );
            }
            match attr.name {
                "t" => formula_type = Some(attr.value.into_owned()),
                "ref" => reference = Some(attr.value.into_owned()),
                "si" | "ca" | "aca" | "dt2D" | "dtr" | "del1" | "del2" | "r1" | "r2" => {}
                _ if attr.name.starts_with("r:") => {}
                other => {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        format!("unsupported attribute {other:?} on formula element"),
                    );
                }
            }
        }
        match formula_type.as_deref() {
            None | Some("normal") => Ok(()),
            Some("shared") => {
                if let Some(reference) = reference {
                    let range = parse_range(&reference)?;
                    if range.contains(self.target) {
                        return err(
                            ErrorCode::FormulaCell,
                            format!("target cell is inside shared formula range {reference}"),
                        );
                    }
                }
                Ok(())
            }
            Some("array") => {
                let reference = reference.ok_or_else(|| {
                    PreservationError::new(
                        ErrorCode::UnsupportedWorksheet,
                        "array formula is missing ref range",
                    )
                })?;
                let range = parse_range(&reference)?;
                if range.contains(self.target) {
                    return err(
                        ErrorCode::FormulaCell,
                        format!("target cell is inside array/spill formula range {reference}"),
                    );
                }
                Ok(())
            }
            Some("dataTable") => {
                if cell_ref == self.target {
                    return err(
                        ErrorCode::FormulaCell,
                        "data-table formula cell is not supported",
                    );
                }
                Ok(())
            }
            Some(other) => err(
                ErrorCode::UnsupportedWorksheet,
                format!("unsupported formula type {other:?}"),
            ),
        }
    }

    fn end_tag(&mut self, end: usize) -> Result<()> {
        let Some(kind) = self.stack.pop() else {
            return err(
                ErrorCode::UnsupportedWorksheet,
                "unexpected worksheet end tag",
            );
        };
        self.namespace_stack.pop();
        match kind {
            NodeKind::Cell => {
                if let Some(cell_ref) = self.current_cell.take() {
                    if self.current_row == Some(self.target.row) && cell_ref.row == self.target.row
                    {
                        if let Some(previous_col) = self.current_row_last_col
                            && cell_ref.col <= previous_col
                        {
                            self.current_row_ordered = false;
                        }
                        self.current_row_last_col = Some(cell_ref.col);
                        self.current_row_last_cell_end = Some(end);
                    }
                    if cell_ref == self.target {
                        let state = self.target_state.take().ok_or_else(|| {
                            PreservationError::new(
                                ErrorCode::UnsupportedWorksheet,
                                "missing target cell state",
                            )
                        })?;
                        self.target_info = Some(state.finish(end)?);
                    }
                }
            }
            NodeKind::Is => {
                self.is_state = None;
            }
            NodeKind::Row => {
                if self.current_row.is_some() {
                    self.sheet_data_last_row_end = Some(end);
                }
                if self.current_row == Some(self.target.row) && self.target_info.is_none() {
                    if !self.current_row_insert_allowed {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            "cannot insert a missing target cell into a row with explicit row formatting",
                        );
                    }
                    if !self.current_row_ordered {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            "cannot insert a missing target cell into a row with non-ascending cell references",
                        );
                    }
                    if self.target_column_has_explicit_style {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            "cannot insert a missing target cell into a column with explicit column formatting",
                        );
                    }
                    if self.target_row_count != 1 {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            "cannot insert a target cell into an ambiguous worksheet row",
                        );
                    }
                    if !self
                        .dimension
                        .is_some_and(|range| range.contains(self.target))
                    {
                        return err(
                            ErrorCode::UnsupportedWorksheet,
                            "cannot insert a missing target cell outside the declared worksheet dimension",
                        );
                    }
                    let offset = self
                        .current_row_insert_before
                        .or(self.current_row_last_cell_end)
                        .or(self.current_row_open_end)
                        .ok_or_else(|| {
                            PreservationError::new(
                                ErrorCode::UnsupportedWorksheet,
                                "cannot determine a safe target-cell insertion point",
                            )
                        })?;
                    self.target_info = Some(TargetInfo {
                        span: offset..offset,
                        style: None,
                        shared_string_index: None,
                        row_inserted: false,
                        sheet_data_replaced: false,
                        row_replaced: false,
                    });
                }
                self.current_row = None;
                self.current_row_open_end = None;
                self.current_row_insert_before = None;
                self.current_row_last_cell_end = None;
                self.current_row_last_col = None;
                self.current_row_ordered = true;
                self.current_row_insert_allowed = true;
            }
            NodeKind::SheetData => {
                self.sheet_data_depth = self.sheet_data_depth.saturating_sub(1);
            }
            _ => {}
        }
        Ok(())
    }

    fn finish(self) -> Result<TargetInfo> {
        if self.opaque_depth != 0
            || !self.opaque_namespace_stack.is_empty()
            || !self.namespace_stack.is_empty()
            || !self.stack.is_empty()
            || self.sheet_data_depth != 0
            || !self.sheet_data_seen
        {
            return err(
                ErrorCode::UnsupportedWorksheet,
                "worksheet has no recognized sheetData",
            );
        }
        if self.current_cell.is_some() || self.target_state.is_some() {
            return err(
                ErrorCode::UnsupportedWorksheet,
                "unterminated worksheet cell",
            );
        }
        if self
            .target_info
            .as_ref()
            .is_some_and(|info| info.row_replaced)
        {
            if !self.sheet_data_rows_ordered {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "cannot insert into a self-closing row when row references are not unique and ascending",
                );
            }
            if self.target_column_has_explicit_style {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "cannot insert into a self-closing row when the target column has explicit formatting",
                );
            }
            if self.target_in_merged_range {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "cannot insert into a self-closing row inside a merged range",
                );
            }
            if !self
                .dimension
                .is_some_and(|range| range.contains(self.target))
            {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "cannot insert into a self-closing row outside the declared worksheet dimension",
                );
            }
        }
        if self.target_info.is_none() && self.target_row_count == 0 {
            if self.sheet_data_self_closing {
                if self.sheet_data_has_attributes || !self.sheet_data_tag_supported {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "cannot replace self-closing sheetData with attributes or a non-standard qualified name",
                    );
                }
                if self.target_column_has_explicit_style {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "cannot insert into self-closing sheetData when the target column has explicit formatting",
                    );
                }
                if self.target_in_merged_range {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "cannot insert into self-closing sheetData inside a merged range",
                    );
                }
                if !self
                    .dimension
                    .is_some_and(|range| range.contains(self.target))
                {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "cannot insert into self-closing sheetData outside the declared worksheet dimension",
                    );
                }
                let span = self.sheet_data_span.clone().ok_or_else(|| {
                    PreservationError::new(
                        ErrorCode::UnsupportedWorksheet,
                        "cannot locate self-closing sheetData for safe replacement",
                    )
                })?;
                return Ok(TargetInfo {
                    span,
                    style: None,
                    shared_string_index: None,
                    row_inserted: true,
                    sheet_data_replaced: true,
                    row_replaced: false,
                });
            }
            if !self.sheet_data_rows_ordered {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "cannot insert a missing worksheet row when existing row references are not unique and ascending",
                );
            }
            if self.target_column_has_explicit_style {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "cannot insert a missing worksheet row into a column with explicit formatting",
                );
            }
            if self.target_in_merged_range {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "cannot insert a missing worksheet row inside a merged range",
                );
            }
            if !self
                .dimension
                .is_some_and(|range| range.contains(self.target))
            {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "cannot insert a missing worksheet row outside the declared worksheet dimension",
                );
            }
            let offset = self
                .sheet_data_insert_before
                .or(self.sheet_data_last_row_end)
                .or(self.sheet_data_open_end)
                .ok_or_else(|| {
                    PreservationError::new(
                        ErrorCode::UnsupportedWorksheet,
                        "cannot determine a safe missing-row insertion point",
                    )
                })?;
            return Ok(TargetInfo {
                span: offset..offset,
                style: None,
                shared_string_index: None,
                row_inserted: true,
                sheet_data_replaced: false,
                row_replaced: false,
            });
        }
        self.target_info.ok_or_else(|| {
            PreservationError::new(
                ErrorCode::UnsupportedWorksheet,
                format!(
                    "target cell {} was not found in the worksheet",
                    self.target.canonical()
                ),
            )
        })
    }
}

fn find_attr_owned(attrs_raw: &str, wanted: &str) -> Result<Option<String>> {
    for attr in AttrIter::new(attrs_raw) {
        let attr = attr?;
        if attr.name == wanted {
            return Ok(Some(attr.value.into_owned()));
        }
    }
    Ok(None)
}

fn parse_row_index(raw: &str) -> Result<u32> {
    if raw.is_empty() || !raw.bytes().all(|byte| byte.is_ascii_digit()) {
        return err(
            ErrorCode::UnsupportedWorksheet,
            "invalid worksheet row index",
        );
    }
    let row = raw.parse::<u32>().map_err(|_| {
        PreservationError::new(
            ErrorCode::UnsupportedWorksheet,
            "worksheet row index overflow",
        )
    })?;
    if row == 0 || row > 1_048_576 {
        return err(
            ErrorCode::UnsupportedWorksheet,
            "worksheet row index out of range",
        );
    }
    Ok(row)
}

fn is_valid_ncname(name: &str) -> bool {
    let mut bytes = name.bytes();
    let Some(first) = bytes.next() else {
        return false;
    };
    (first.is_ascii_alphabetic() || first == b'_')
        && bytes.all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.'))
}

fn is_valid_qname(name: &str) -> bool {
    match name.split_once(':') {
        Some((prefix, local)) => {
            is_valid_ncname(prefix) && is_valid_ncname(local) && !local.contains(':')
        }
        None => is_valid_ncname(name),
    }
}

fn validate_ignorable_prefixes(value: &str, scope: &[String]) -> Result<()> {
    for prefix in value.split_whitespace() {
        if !is_valid_ncname(prefix) || !scope.iter().any(|existing| existing == prefix) {
            return err(
                ErrorCode::UnsupportedWorksheet,
                format!("mc:Ignorable references unbound or malformed prefix {prefix:?}"),
            );
        }
    }
    Ok(())
}

fn extend_namespace_scope(
    parent: &[String],
    element_name: &str,
    attrs_raw: &str,
) -> Result<Vec<String>> {
    let mut scope = parent.to_vec();
    let mut used_prefixes = Vec::new();
    let mut ignorable_values = Vec::new();

    if !is_valid_qname(element_name) {
        return err(
            ErrorCode::UnsupportedWorksheet,
            format!("malformed worksheet element QName {element_name:?}"),
        );
    }
    if let Some((prefix, local)) = element_name.split_once(':') {
        if prefix.is_empty() || local.is_empty() || local.contains(':') {
            return err(
                ErrorCode::UnsupportedWorksheet,
                format!("malformed prefixed worksheet element {element_name:?}"),
            );
        }
        used_prefixes.push(prefix.to_owned());
    }

    for attr in AttrIter::new(attrs_raw) {
        let attr = attr?;
        if attr.name == "xmlns" {
            if matches!(
                attr.value.as_ref(),
                "http://www.w3.org/XML/1998/namespace" | "http://www.w3.org/2000/xmlns/"
            ) {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "the default namespace cannot use a reserved XML namespace URI",
                );
            }
            continue;
        }
        if let Some(prefix) = attr.name.strip_prefix("xmlns:") {
            if !is_valid_ncname(prefix) || attr.value.is_empty() {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "worksheet extension namespace declaration is empty",
                );
            }
            if prefix == "xmlns" || attr.value.as_ref() == "http://www.w3.org/2000/xmlns/" {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "the xmlns prefix and namespace URI are reserved",
                );
            }
            if prefix == "xml" && attr.value.as_ref() != "http://www.w3.org/XML/1998/namespace" {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "the xml prefix has an invalid namespace binding",
                );
            }
            if prefix != "xml" && attr.value.as_ref() == "http://www.w3.org/XML/1998/namespace" {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "the XML namespace URI may only be bound to the xml prefix",
                );
            }
            if prefix == "r" && attr.value.as_ref() != REL_NS {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "the r prefix has an invalid relationships namespace binding",
                );
            }
            if !scope.iter().any(|existing| existing == prefix) {
                scope.push(prefix.to_owned());
            }
        } else if let Some((prefix, local)) = attr.name.split_once(':') {
            if !is_valid_qname(attr.name)
                || prefix.is_empty()
                || local.is_empty()
                || local.contains(':')
            {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    format!("malformed namespaced worksheet attribute {:?}", attr.name),
                );
            }
            if attr.name == "mc:Ignorable" {
                ignorable_values.push(attr.value.into_owned());
            }
            used_prefixes.push(prefix.to_owned());
        }
    }

    if let Some(prefix) = used_prefixes.iter().find(|prefix| !scope.contains(prefix)) {
        return err(
            ErrorCode::UnsupportedWorksheet,
            format!("worksheet markup uses undeclared namespace prefix {prefix:?}"),
        );
    }
    for value in ignorable_values {
        validate_ignorable_prefixes(&value, &scope)?;
    }
    Ok(scope)
}

fn validate_root_attrs(attrs_raw: &str) -> Result<Vec<String>> {
    let mut saw_default = false;
    let mut declared_prefixes = vec!["xml".to_owned()];
    let mut used_prefixes = Vec::new();
    let mut ignorable_values = Vec::new();
    for attr in AttrIter::new(attrs_raw) {
        let attr = attr?;
        match attr.name {
            "xmlns" => {
                if attr.value.as_ref() != MAIN_NS {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "worksheet default namespace is not SpreadsheetML",
                    );
                }
                saw_default = true;
            }
            "xmlns:r" => {
                if attr.value.as_ref() != REL_NS {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "worksheet relationships namespace is not recognized",
                    );
                }
                declared_prefixes.push("r".to_owned());
            }
            name if name.starts_with("xmlns:") => {
                let prefix = &name["xmlns:".len()..];
                if !is_valid_ncname(prefix) || attr.value.is_empty() {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "worksheet contains an empty extension namespace declaration",
                    );
                }
                if prefix == "xmlns" || attr.value.as_ref() == "http://www.w3.org/2000/xmlns/" {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "the xmlns prefix and namespace URI are reserved",
                    );
                }
                if prefix == "xml" && attr.value.as_ref() != "http://www.w3.org/XML/1998/namespace"
                {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "the xml prefix has an invalid namespace binding",
                    );
                }
                if prefix != "xml" && attr.value.as_ref() == "http://www.w3.org/XML/1998/namespace"
                {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "the XML namespace URI may only be bound to the xml prefix",
                    );
                }
                declared_prefixes.push(prefix.to_owned());
            }
            name if name.contains(':') => {
                if !is_valid_qname(name) {
                    return err(
                        ErrorCode::UnsupportedWorksheet,
                        "malformed namespaced worksheet root attribute QName",
                    );
                }
                let (prefix, _) = name.split_once(':').ok_or_else(|| {
                    PreservationError::new(
                        ErrorCode::UnsupportedWorksheet,
                        "malformed namespaced worksheet root attribute",
                    )
                })?;
                used_prefixes.push(prefix.to_owned());
                if name == "mc:Ignorable" {
                    ignorable_values.push(attr.value.into_owned());
                }
            }
            other => {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    format!("unsupported unqualified attribute {other:?} on worksheet root"),
                );
            }
        }
    }
    if !saw_default {
        return err(
            ErrorCode::UnsupportedWorksheet,
            "worksheet root is missing the SpreadsheetML namespace",
        );
    }
    if let Some(prefix) = used_prefixes
        .iter()
        .find(|prefix| !declared_prefixes.contains(prefix))
    {
        return err(
            ErrorCode::UnsupportedWorksheet,
            format!("worksheet root uses undeclared namespace prefix {prefix:?}"),
        );
    }
    for value in ignorable_values {
        validate_ignorable_prefixes(&value, &declared_prefixes)?;
    }
    Ok(declared_prefixes)
}

fn validate_t_attrs(attrs_raw: &str) -> Result<()> {
    for attr in AttrIter::new(attrs_raw) {
        let attr = attr?;
        if attr.name != "xml:space" || !matches!(attr.value.as_ref(), "preserve" | "default") {
            return err(
                ErrorCode::UnsupportedWorksheet,
                "unsupported attribute on inline-string <t>",
            );
        }
    }
    Ok(())
}

struct CellAttrSummary<'a> {
    r: Option<Cow<'a, str>>,
    s: Option<Cow<'a, str>>,
    t: Option<Cow<'a, str>>,
    has_cm_or_vm: bool,
    has_ph: bool,
    has_unknown: bool,
}

fn parse_cell_attrs<'a>(attrs_raw: &'a str) -> Result<CellAttrSummary<'a>> {
    let mut summary = CellAttrSummary {
        r: None,
        s: None,
        t: None,
        has_cm_or_vm: false,
        has_ph: false,
        has_unknown: false,
    };
    for attr in AttrIter::new(attrs_raw) {
        let attr = attr?;
        match attr.name {
            "r" => summary.r = Some(attr.value),
            "s" => summary.s = Some(attr.value),
            "t" => summary.t = Some(attr.value),
            "cm" | "vm" => summary.has_cm_or_vm = true,
            "ph" => summary.has_ph = true,
            _ => summary.has_unknown = true,
        }
    }
    Ok(summary)
}

fn analyze_worksheet(xml: &[u8], target: CellRef) -> Result<TargetInfo> {
    let mut analyzer = Analyzer::new(target);
    scan_xml(xml, |event| analyzer.handle(event))?;
    analyzer.finish()
}

#[derive(Debug)]
pub(crate) struct WorksheetPatch {
    pub new_xml: Vec<u8>,
    pub shared_string_index: Option<u32>,
}

pub(crate) fn patch_worksheet(
    xml: &[u8],
    cell_ref: &str,
    value: &CellValue,
    limits: &Limits,
) -> Result<WorksheetPatch> {
    let target = parse_cell_ref(cell_ref)?;
    let info = analyze_worksheet(xml, target)?;
    let cell_replacement = build_cell(&target.canonical(), info.style.as_deref(), value, limits)?;
    let old_span = info.span;
    let row_open = format!("<row r=\"{}\">", target.row);
    let row_close = b"</row>";
    let (replacement, expected_cell_span) = if info.sheet_data_replaced {
        let sheet_data_open = b"<sheetData>";
        let sheet_data_close = b"</sheetData>";
        let mut replacement = Vec::with_capacity(
            sheet_data_open.len()
                + row_open.len()
                + cell_replacement.len()
                + row_close.len()
                + sheet_data_close.len(),
        );
        replacement.extend_from_slice(sheet_data_open);
        replacement.extend_from_slice(row_open.as_bytes());
        let cell_start = old_span.start + sheet_data_open.len() + row_open.len();
        replacement.extend_from_slice(&cell_replacement);
        replacement.extend_from_slice(row_close);
        replacement.extend_from_slice(sheet_data_close);
        (replacement, cell_start..cell_start + cell_replacement.len())
    } else if info.row_replaced {
        let original_row_tag = xml.get(old_span.clone()).ok_or_else(|| {
            PreservationError::new(
                ErrorCode::ReopenValidation,
                "self-closing target row span is outside worksheet XML",
            )
        })?;
        if !original_row_tag.ends_with(b"/>") || original_row_tag.len() < 2 {
            return err(
                ErrorCode::ReopenValidation,
                "self-closing target row tag has an unexpected shape",
            );
        }
        let mut row_open = original_row_tag[..original_row_tag.len() - 2].to_vec();
        row_open.push(b'>');
        let mut replacement =
            Vec::with_capacity(row_open.len() + cell_replacement.len() + row_close.len());
        replacement.extend_from_slice(&row_open);
        let cell_start = old_span.start + row_open.len();
        replacement.extend_from_slice(&cell_replacement);
        replacement.extend_from_slice(row_close);
        (replacement, cell_start..cell_start + cell_replacement.len())
    } else if info.row_inserted {
        let mut replacement =
            Vec::with_capacity(row_open.len() + cell_replacement.len() + row_close.len());
        replacement.extend_from_slice(row_open.as_bytes());
        let cell_start = old_span.start + row_open.len();
        replacement.extend_from_slice(&cell_replacement);
        replacement.extend_from_slice(row_close);
        (replacement, cell_start..cell_start + cell_replacement.len())
    } else {
        (
            cell_replacement.clone(),
            old_span.start..old_span.start + cell_replacement.len(),
        )
    };
    let mut new_xml =
        Vec::with_capacity(xml.len() - (old_span.end - old_span.start) + replacement.len());
    new_xml.extend_from_slice(&xml[..old_span.start]);
    new_xml.extend_from_slice(&replacement);
    new_xml.extend_from_slice(&xml[old_span.end..]);

    let validated = analyze_worksheet(&new_xml, target)?;
    if validated.span != expected_cell_span
        || &new_xml[validated.span.clone()] != cell_replacement.as_slice()
    {
        return err(
            ErrorCode::ReopenValidation,
            "patched worksheet cell span changed unexpectedly",
        );
    }
    Ok(WorksheetPatch {
        new_xml,
        shared_string_index: info.shared_string_index,
    })
}

fn expand_created_row_span(xml: &[u8], row: u32, cell_span: &Range<usize>) -> Result<Range<usize>> {
    let opening = format!("<row r=\"{row}\">");
    let opening_bytes = opening.as_bytes();
    let opening_start = xml[..cell_span.start]
        .windows(opening_bytes.len())
        .rposition(|window| window == opening_bytes)
        .ok_or_else(|| {
            PreservationError::new(
                ErrorCode::ReopenValidation,
                format!("created row {row} opening tag was not found"),
            )
        })?;
    if opening_start + opening_bytes.len() != cell_span.start {
        return err(
            ErrorCode::ReopenValidation,
            format!("created row {row} contains unexpected bytes before its target cell"),
        );
    }
    let closing = b"</row>";
    let closing_end = cell_span.end + closing.len();
    if xml.get(cell_span.end..closing_end) != Some(closing.as_slice()) {
        return err(
            ErrorCode::ReopenValidation,
            format!("created row {row} contains unexpected bytes after its target cell"),
        );
    }
    Ok(opening_start..closing_end)
}

fn expand_replaced_row_span(
    xml: &[u8],
    row: u32,
    cell_span: &Range<usize>,
    original_row_tag: &[u8],
) -> Result<Range<usize>> {
    let row_open_start = xml[..cell_span.start]
        .windows(b"<row".len())
        .rposition(|window| window == b"<row")
        .ok_or_else(|| {
            PreservationError::new(
                ErrorCode::ReopenValidation,
                "replaced self-closing row opening tag was not found",
            )
        })?;
    let attributes_start = row_open_start + b"<row".len();
    if !xml
        .get(attributes_start)
        .is_some_and(|byte| byte.is_ascii_whitespace() || *byte == b'>')
    {
        return err(
            ErrorCode::ReopenValidation,
            "replaced row opening tag has an unexpected name",
        );
    }
    let row_open_end = xml[attributes_start..]
        .iter()
        .position(|byte| *byte == b'>')
        .map(|offset| attributes_start + offset + 1)
        .ok_or_else(|| {
            PreservationError::new(
                ErrorCode::ReopenValidation,
                "replaced row opening tag is unterminated",
            )
        })?;
    if row_open_end != cell_span.start {
        return err(
            ErrorCode::ReopenValidation,
            "replaced row contains unexpected bytes before its target cell",
        );
    }
    if !original_row_tag.ends_with(b"/>") || original_row_tag.len() < 2 {
        return err(
            ErrorCode::ReopenValidation,
            "source self-closing row tag has an unexpected shape",
        );
    }
    let mut expected_open = original_row_tag[..original_row_tag.len() - 2].to_vec();
    expected_open.push(b'>');
    if xml.get(row_open_start..row_open_end) != Some(expected_open.as_slice()) {
        return err(
            ErrorCode::ReopenValidation,
            "replaced row opening tag differs from the original row attributes",
        );
    }
    let attributes =
        std::str::from_utf8(&xml[attributes_start..row_open_end - 1]).map_err(|_| {
            PreservationError::new(
                ErrorCode::ReopenValidation,
                "replaced row attributes are not valid UTF-8",
            )
        })?;
    let expected_row = row.to_string();
    if !row_has_only_reference_and_spans(attributes)
        || find_attr_owned(attributes, "r")?.as_deref() != Some(expected_row.as_str())
    {
        return err(
            ErrorCode::ReopenValidation,
            "replaced row attributes differ from the validated source row",
        );
    }
    let closing = b"</row>";
    let closing_end = cell_span.end + closing.len();
    if xml.get(cell_span.end..closing_end) != Some(closing.as_slice()) {
        return err(
            ErrorCode::ReopenValidation,
            "replaced row closing tag was not found after its target cell",
        );
    }
    Ok(row_open_start..closing_end)
}

fn expand_created_sheet_data_span(
    xml: &[u8],
    row: u32,
    cell_span: &Range<usize>,
) -> Result<Range<usize>> {
    let row_span = expand_created_row_span(xml, row, cell_span)?;
    let opening = b"<sheetData>";
    let opening_start = xml[..row_span.start]
        .windows(opening.len())
        .rposition(|window| window == opening)
        .ok_or_else(|| {
            PreservationError::new(
                ErrorCode::ReopenValidation,
                "created sheetData opening tag was not found",
            )
        })?;
    if opening_start + opening.len() != row_span.start {
        return err(
            ErrorCode::ReopenValidation,
            "created sheetData contains unexpected bytes before its row",
        );
    }
    let closing = b"</sheetData>";
    let closing_end = row_span.end + closing.len();
    if xml.get(row_span.end..closing_end) != Some(closing.as_slice()) {
        return err(
            ErrorCode::ReopenValidation,
            "created sheetData contains unexpected bytes after its row",
        );
    }
    Ok(opening_start..closing_end)
}

pub(crate) fn verify_batch_patch(
    original_xml: &[u8],
    patched_xml: &[u8],
    edits: &[(String, CellValue)],
    limits: &Limits,
) -> Result<()> {
    if edits.is_empty() {
        return err(
            ErrorCode::InvalidArgument,
            "worksheet batch verification requires at least one edit",
        );
    }

    let mut self_closing_rows = Vec::new();
    for (cell_ref, _) in edits {
        let parsed_ref = parse_cell_ref(cell_ref)?;
        let original = analyze_worksheet(original_xml, parsed_ref)?;
        if original.row_replaced {
            if self_closing_rows.contains(&parsed_ref.row) {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "one worksheet batch may edit only one cell in a self-closing row",
                );
            }
            self_closing_rows.push(parsed_ref.row);
        }
    }

    let mut original_spans = Vec::with_capacity(edits.len());
    let mut patched_spans = Vec::with_capacity(edits.len());
    let mut created_row: Option<u32> = None;
    let mut replaced_rows: Vec<u32> = Vec::new();
    for (cell_ref, value) in edits {
        let parsed_ref = parse_cell_ref(cell_ref)?;
        let original = analyze_worksheet(original_xml, parsed_ref)?;
        let patched = analyze_worksheet(patched_xml, parsed_ref)?;
        if original.style != patched.style {
            return err(
                ErrorCode::ReopenValidation,
                format!("cell style changed during batch edit at {cell_ref}"),
            );
        }
        let idempotent = patch_worksheet(patched_xml, cell_ref, value, limits)?;
        if idempotent.new_xml.as_slice() != patched_xml {
            return err(
                ErrorCode::ReopenValidation,
                format!("batch output does not contain the requested value at {cell_ref}"),
            );
        }
        let patched_span = if original.sheet_data_replaced {
            if created_row.is_some() {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "one worksheet batch may create at most one missing row",
                );
            }
            created_row = Some(parsed_ref.row);
            expand_created_sheet_data_span(patched_xml, parsed_ref.row, &patched.span)?
        } else if original.row_replaced {
            if replaced_rows.contains(&parsed_ref.row) {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "one worksheet batch may edit only one cell in a self-closing row",
                );
            }
            replaced_rows.push(parsed_ref.row);
            let original_row_tag = original_xml.get(original.span.clone()).ok_or_else(|| {
                PreservationError::new(
                    ErrorCode::ReopenValidation,
                    "source self-closing row span is outside worksheet XML",
                )
            })?;
            expand_replaced_row_span(patched_xml, parsed_ref.row, &patched.span, original_row_tag)?
        } else if original.row_inserted {
            if created_row.is_some() {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    "one worksheet batch may create at most one missing row",
                );
            }
            created_row = Some(parsed_ref.row);
            expand_created_row_span(patched_xml, parsed_ref.row, &patched.span)?
        } else {
            patched.span
        };
        original_spans.push((
            parsed_ref.row,
            parsed_ref.col,
            cell_ref.clone(),
            original.span,
        ));
        patched_spans.push((
            parsed_ref.row,
            parsed_ref.col,
            cell_ref.clone(),
            patched_span,
        ));
    }

    // Missing cells and a newly inserted row can share a zero-width insertion
    // offset in the source XML. Break those ties by numeric row/column order so
    // the source spans align with the actual output order, independent of request order.
    original_spans.sort_by_key(|(row, col, _, span)| (span.start, *row, *col));
    patched_spans.sort_by_key(|(row, col, _, span)| (span.start, *row, *col));
    if original_spans.len() != patched_spans.len() {
        return err(
            ErrorCode::ReopenValidation,
            "batch target count changed during worksheet verification",
        );
    }

    let mut original_cursor = 0_usize;
    let mut patched_cursor = 0_usize;
    for ((_, _, original_cell, original_span), (_, _, patched_cell, patched_span)) in
        original_spans.iter().zip(&patched_spans)
    {
        if original_cell != patched_cell
            || original_span.start < original_cursor
            || patched_span.start < patched_cursor
            || original_span.end > original_xml.len()
            || patched_span.end > patched_xml.len()
        {
            return err(
                ErrorCode::ReopenValidation,
                "batch target spans overlap or changed order",
            );
        }
        if original_xml[original_cursor..original_span.start]
            != patched_xml[patched_cursor..patched_span.start]
        {
            return err(
                ErrorCode::ReopenValidation,
                format!("worksheet bytes outside batch target {original_cell} changed"),
            );
        }
        original_cursor = original_span.end;
        patched_cursor = patched_span.end;
    }

    if original_xml[original_cursor..] != patched_xml[patched_cursor..] {
        return err(
            ErrorCode::ReopenValidation,
            "worksheet trailing bytes outside batch targets changed",
        );
    }
    Ok(())
}

fn build_cell(
    canonical_ref: &str,
    style: Option<&str>,
    value: &CellValue,
    limits: &Limits,
) -> Result<Vec<u8>> {
    let mut out = String::new();
    out.push_str("<c r=\"");
    out.push_str(canonical_ref);
    out.push('"');
    if let Some(style) = style {
        out.push_str(" s=\"");
        out.push_str(style);
        out.push('"');
    }
    match value {
        CellValue::Blank => {
            out.push_str("/>");
        }
        CellValue::Number(number) => {
            if !number.is_finite() {
                return err(ErrorCode::InvalidArgument, "cell number must be finite");
            }
            out.push_str("><v>");
            out.push_str(&format_number(*number));
            out.push_str("</v></c>");
        }
        CellValue::Boolean(boolean) => {
            out.push_str(" t=\"b\"><v>");
            out.push_str(if *boolean { "1" } else { "0" });
            out.push_str("</v></c>");
        }
        CellValue::Text(text) => {
            if text.chars().count() > limits.max_cell_text_chars {
                return err(
                    ErrorCode::LimitExceeded,
                    format!(
                        "cell text exceeds {} characters",
                        limits.max_cell_text_chars
                    ),
                );
            }
            let escaped = escape_xml_text(text)?;
            out.push_str(" t=\"inlineStr\"><is><t xml:space=\"preserve\">");
            out.push_str(&escaped);
            out.push_str("</t></is></c>");
        }
    }
    Ok(out.into_bytes())
}

fn format_number(number: f64) -> String {
    if number == 0.0 {
        return "0".to_owned();
    }
    number.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn minimal_sheet(sheet_data: &str) -> Vec<u8> {
        format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<worksheet xmlns=\"{MAIN_NS}\"><sheetData>{sheet_data}</sheetData></worksheet>"
        )
        .into_bytes()
    }

    #[test]
    fn inserts_missing_cell_in_sorted_position_within_existing_row() {
        let xml = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:C1\"/><sheetData><row r=\"1\"><c r=\"B1\"><v>2</v></c><c r=\"C1\"><v>3</v></c></row></sheetData></worksheet>"
        );
        let patch = patch_worksheet(
            xml.as_bytes(),
            "A1",
            &CellValue::Number(1.0),
            &Limits::default(),
        )
        .unwrap();
        let output = String::from_utf8(patch.new_xml).unwrap();
        assert!(output.contains(
            "<row r=\"1\"><c r=\"A1\"><v>1</v></c><c r=\"B1\"><v>2</v></c><c r=\"C1\"><v>3</v></c></row>"
        ));
        assert!(output.contains("<dimension ref=\"A1:C1\"/>"));
    }

    #[test]
    fn appends_missing_cell_and_inserts_into_empty_existing_row() {
        let append = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:C1\"/><sheetData><row r=\"1\"><c r=\"A1\"><v>1</v></c><c r=\"B1\"><v>2</v></c></row></sheetData></worksheet>"
        );
        let appended = patch_worksheet(
            append.as_bytes(),
            "C1",
            &CellValue::Text("tail".to_owned()),
            &Limits::default(),
        )
        .unwrap();
        assert!(String::from_utf8(appended.new_xml)
            .unwrap()
            .contains("<c r=\"B1\"><v>2</v></c><c r=\"C1\" t=\"inlineStr\"><is><t xml:space=\"preserve\">tail</t></is></c>"));

        let empty = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:A1\"/><sheetData><row r=\"1\"></row></sheetData></worksheet>"
        );
        let inserted = patch_worksheet(
            empty.as_bytes(),
            "A1",
            &CellValue::Boolean(true),
            &Limits::default(),
        )
        .unwrap();
        assert!(
            String::from_utf8(inserted.new_xml)
                .unwrap()
                .contains("<row r=\"1\"><c r=\"A1\" t=\"b\"><v>1</v></c></row>")
        );
    }

    #[test]
    fn refuses_unsafe_missing_cell_insertion_cases() {
        let missing_row = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B2\"/><sheetData><row r=\"2\"><c r=\"A2\"><v>1</v></c></row></sheetData></worksheet>"
        );
        let inserted = patch_worksheet(
            missing_row.as_bytes(),
            "A1",
            &CellValue::Number(1.0),
            &Limits::default(),
        )
        .unwrap();
        assert!(
            String::from_utf8(inserted.new_xml)
                .unwrap()
                .contains("<sheetData><row r=\"1\"><c r=\"A1\"><v>1</v></c></row><row r=\"2\">")
        );

        let no_dimension = minimal_sheet(r#"<row r="1"><c r="B1"><v>2</v></c></row>"#);
        assert_eq!(
            patch_worksheet(
                &no_dimension,
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let styled_row = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B1\"/><sheetData><row r=\"1\" s=\"2\" customFormat=\"1\"><c r=\"B1\"><v>2</v></c></row></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                &styled_row.into_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let unordered_row = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:C1\"/><sheetData><row r=\"1\"><c r=\"B1\"><v>2</v></c><c r=\"A1\"><v>1</v></c></row></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                &unordered_row.into_bytes(),
                "C1",
                &CellValue::Number(3.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let missing_row_outside_dimension = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A2:B2\"/><sheetData><row r=\"2\"><c r=\"B2\"><v>2</v></c></row></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                &missing_row_outside_dimension.into_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let missing_row_unordered = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B5\"/><sheetData><row r=\"4\"><c r=\"B4\"><v>4</v></c></row><row r=\"2\"><c r=\"B2\"><v>2</v></c></row></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                &missing_row_unordered.into_bytes(),
                "A3",
                &CellValue::Number(3.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let missing_row_styled_column = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B5\"/><cols><col min=\"1\" max=\"1\" style=\"2\"/></cols><sheetData><row r=\"1\"><c r=\"B1\"><v>1</v></c></row><row r=\"2\"><c r=\"B2\"><v>2</v></c></row><row r=\"4\"><c r=\"B4\"><v>4</v></c></row></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                &missing_row_styled_column.into_bytes(),
                "A3",
                &CellValue::Number(3.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let missing_row_merged_anchor = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:C5\"/><sheetData><row r=\"1\"><c r=\"A1\"><v>1</v></c></row><row r=\"2\"><c r=\"A2\"><v>2</v></c></row><row r=\"4\"><c r=\"A4\"><v>4</v></c></row></sheetData><mergeCells><mergeCell ref=\"A3:B3\"/></mergeCells></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                &missing_row_merged_anchor.into_bytes(),
                "A3",
                &CellValue::Number(3.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let outside_dimension = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"B1:C1\"/><sheetData><row r=\"1\"><c r=\"B1\"><v>2</v></c></row></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                &outside_dimension.into_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );
    }

    #[test]
    fn refuses_missing_cell_in_column_with_explicit_style() {
        let xml = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B1\"/><cols><col min=\"1\" max=\"1\" width=\"10\" style=\"1\"/></cols><sheetData><row r=\"1\"><c r=\"B1\"><v>2</v></c></row></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                &xml.into_bytes(),
                "A1",
                &CellValue::Text("new".to_owned()),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );
    }

    #[test]
    fn batch_verification_accepts_missing_cell_insertion() {
        let original = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B1\"/><sheetData><row r=\"1\"><c r=\"B1\"><v>2</v></c></row></sheetData></worksheet>"
        )
        .into_bytes();
        let value = CellValue::Number(1.0);
        let patch = patch_worksheet(&original, "A1", &value, &Limits::default()).unwrap();
        verify_batch_patch(
            &original,
            &patch.new_xml,
            &[(String::from("A1"), value)],
            &Limits::default(),
        )
        .unwrap();
    }

    #[test]
    fn inserts_missing_row_in_sorted_position_and_verifies_batch_output() {
        let original = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:C5\"/><sheetData><row r=\"1\"><c r=\"A1\"><v>1</v></c></row><row r=\"2\"><c r=\"A2\"><v>2</v></c></row><row r=\"4\"><c r=\"A4\"><v>4</v></c></row><row r=\"5\"><c r=\"A5\"><v>5</v></c></row></sheetData></worksheet>"
        )
        .into_bytes();
        let value = CellValue::Number(3.0);
        let patch = patch_worksheet(&original, "C3", &value, &Limits::default()).unwrap();
        let output = String::from_utf8(patch.new_xml.clone()).unwrap();
        assert!(output.contains(
            "<row r=\"2\"><c r=\"A2\"><v>2</v></c></row><row r=\"3\"><c r=\"C3\"><v>3</v></c></row><row r=\"4\">"
        ));
        verify_batch_patch(
            &original,
            &patch.new_xml,
            &[(String::from("C3"), value)],
            &Limits::default(),
        )
        .unwrap();
    }

    #[test]
    fn inserts_into_self_closing_sheet_data_when_dimension_contains_target() {
        let original = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1\"/><sheetData/></worksheet>"
        )
        .into_bytes();
        let value = CellValue::Text("new".to_owned());
        let patch = patch_worksheet(&original, "A1", &value, &Limits::default()).unwrap();
        let output = String::from_utf8(patch.new_xml.clone()).unwrap();
        assert!(output.contains(
            "<sheetData><row r=\"1\"><c r=\"A1\" t=\"inlineStr\"><is><t xml:space=\"preserve\">new</t></is></c></row></sheetData>"
        ));
        verify_batch_patch(
            &original,
            &patch.new_xml,
            &[(String::from("A1"), value)],
            &Limits::default(),
        )
        .unwrap();
    }

    #[test]
    fn inserts_target_cell_into_safe_self_closing_row() {
        let original = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1\"/><sheetData><row r=\"1\" spans=\"1:1\"/></sheetData></worksheet>"
        )
        .into_bytes();
        let value = CellValue::Text("new".to_owned());
        let patch = patch_worksheet(&original, "A1", &value, &Limits::default()).unwrap();
        let output = String::from_utf8(patch.new_xml.clone()).unwrap();
        assert!(output.contains(
            "<row r=\"1\" spans=\"1:1\"><c r=\"A1\" t=\"inlineStr\"><is><t xml:space=\"preserve\">new</t></is></c></row>"
        ));
        verify_batch_patch(
            &original,
            &patch.new_xml,
            &[(String::from("A1"), value)],
            &Limits::default(),
        )
        .unwrap();
    }

    #[test]
    fn batch_verification_refuses_two_targets_in_one_self_closing_row() {
        let original = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B1\"/><sheetData><row r=\"1\" spans=\"1:2\"/></sheetData></worksheet>"
        )
        .into_bytes();
        let first_value = CellValue::Text("first".to_owned());
        let second_value = CellValue::Text("second".to_owned());
        let first = patch_worksheet(&original, "A1", &first_value, &Limits::default()).unwrap();
        let second =
            patch_worksheet(&first.new_xml, "B1", &second_value, &Limits::default()).unwrap();
        assert_eq!(
            verify_batch_patch(
                &original,
                &second.new_xml,
                &[
                    (String::from("A1"), first_value),
                    (String::from("B1"), second_value),
                ],
                &Limits::default(),
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );
    }

    #[test]
    fn refuses_unsafe_self_closing_row_replacements() {
        let styled = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1\"/><sheetData><row r=\"1\" s=\"1\"/></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                styled.as_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let spans_exclude_target = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B1\"/><sheetData><row r=\"1\" spans=\"2:2\"/></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                spans_exclude_target.as_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let unknown_attribute = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1\"/><sheetData><row r=\"1\" hidden=\"1\"/></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                unknown_attribute.as_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let merged_anchor = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B1\"/><sheetData><row r=\"1\" spans=\"1:2\"/></sheetData><mergeCells><mergeCell ref=\"A1:B1\"/></mergeCells></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                merged_anchor.as_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let merged_non_anchor = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B1\"/><sheetData><row r=\"1\" spans=\"1:2\"/></sheetData><mergeCells><mergeCell ref=\"A1:B1\"/></mergeCells></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                merged_non_anchor.as_bytes(),
                "B1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::MergedCell
        );

        let outside_dimension = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"B1:B2\"/><sheetData><row r=\"1\" spans=\"1:1\"/></sheetData></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                outside_dimension.as_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );
    }

    #[test]
    fn refuses_unsafe_self_closing_sheet_data_replacements() {
        let with_attributes = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1\"/><sheetData custom=\"1\"/></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                with_attributes.as_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let outside_dimension = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"B1:B2\"/><sheetData/></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                outside_dimension.as_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let styled_column = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1\"/><cols><col min=\"1\" max=\"1\" style=\"2\"/></cols><sheetData/></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                styled_column.as_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let merged_anchor = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:B1\"/><sheetData/><mergeCells><mergeCell ref=\"A1:B1\"/></mergeCells></worksheet>"
        );
        assert_eq!(
            patch_worksheet(
                merged_anchor.as_bytes(),
                "A1",
                &CellValue::Number(1.0),
                &Limits::default()
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );
    }

    #[test]
    fn batch_verification_refuses_multiple_created_rows_atomically() {
        let original = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:C5\"/><sheetData><row r=\"1\"><c r=\"A1\"><v>1</v></c></row><row r=\"5\"><c r=\"A5\"><v>5</v></c></row></sheetData></worksheet>"
        )
        .into_bytes();
        let first_value = CellValue::Number(2.0);
        let second_value = CellValue::Number(3.0);
        let first = patch_worksheet(&original, "A2", &first_value, &Limits::default()).unwrap();
        let second =
            patch_worksheet(&first.new_xml, "B3", &second_value, &Limits::default()).unwrap();
        assert_eq!(
            verify_batch_patch(
                &original,
                &second.new_xml,
                &[
                    (String::from("A2"), first_value),
                    (String::from("B3"), second_value),
                ],
                &Limits::default(),
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );
    }

    #[test]
    fn batch_verification_accepts_multiple_missing_cells_in_one_row_in_any_request_order() {
        let original = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:C1\"/><sheetData><row r=\"1\"><c r=\"C1\"><v>3</v></c></row></sheetData></worksheet>"
        )
        .into_bytes();
        let value_b = CellValue::Text("b".to_owned());
        let value_a = CellValue::Text("a".to_owned());
        let first = patch_worksheet(&original, "B1", &value_b, &Limits::default()).unwrap();
        let second = patch_worksheet(&first.new_xml, "A1", &value_a, &Limits::default()).unwrap();
        verify_batch_patch(
            &original,
            &second.new_xml,
            &[(String::from("B1"), value_b), (String::from("A1"), value_a)],
            &Limits::default(),
        )
        .unwrap();
        let output = String::from_utf8(second.new_xml).unwrap();
        assert!(output.contains(
            "<row r=\"1\"><c r=\"A1\" t=\"inlineStr\"><is><t xml:space=\"preserve\">a</t></is></c><c r=\"B1\" t=\"inlineStr\"><is><t xml:space=\"preserve\">b</t></is></c><c r=\"C1\"><v>3</v></c></row>"
        ));
    }

    #[test]
    fn replaces_numeric_cell_and_preserves_surrounding_bytes() {
        let xml =
            minimal_sheet(r#"<row r="2"><c r="A2" s="1"><v>1</v></c><c r="B2"><v>7</v></c></row>"#);
        let patch =
            patch_worksheet(&xml, "B2", &CellValue::Number(42.5), &Limits::default()).unwrap();
        let original_span = analyze_worksheet(&xml, parse_cell_ref("B2").unwrap())
            .unwrap()
            .span;
        let patched_span = analyze_worksheet(&patch.new_xml, parse_cell_ref("B2").unwrap())
            .unwrap()
            .span;
        assert_eq!(
            &xml[..original_span.start],
            &patch.new_xml[..patched_span.start]
        );
        assert_eq!(
            &xml[original_span.end..],
            &patch.new_xml[patched_span.end..]
        );
        let text = String::from_utf8(patch.new_xml).unwrap();
        assert!(text.contains(r#"<c r="B2"><v>42.5</v></c>"#));
        assert!(text.contains(r#"<c r="A2" s="1"><v>1</v></c>"#));
    }

    #[test]
    fn writes_plain_text_as_inline_string() {
        let xml = minimal_sheet(r#"<row r="1"><c r="A1"><v>1</v></c></row>"#);
        let patch = patch_worksheet(
            &xml,
            "A1",
            &CellValue::Text("a & <b>".to_owned()),
            &Limits::default(),
        )
        .unwrap();
        assert!(String::from_utf8(patch.new_xml).unwrap().contains(
            r#"<c r="A1" t="inlineStr"><is><t xml:space="preserve">a &amp; &lt;b&gt;</t></is></c>"#
        ));
    }

    #[test]
    fn refuses_formula_shared_string_and_merged_targets() {
        let formula = minimal_sheet(r#"<row r="1"><c r="A1"><f>1+1</f><v>2</v></c></row>"#);
        assert_eq!(
            patch_worksheet(&formula, "A1", &CellValue::Number(3.0), &Limits::default())
                .unwrap_err()
                .code(),
            ErrorCode::FormulaCell
        );
        let shared = minimal_sheet(r#"<row r="1"><c r="A1" t="s"><v>0</v></c></row>"#);
        let shared_patch = patch_worksheet(
            &shared,
            "A1",
            &CellValue::Text("x".to_owned()),
            &Limits::default(),
        )
        .unwrap();
        assert_eq!(shared_patch.shared_string_index, Some(0));
        assert!(
            String::from_utf8(shared_patch.new_xml)
                .unwrap()
                .contains(r#"<c r="A1" t="inlineStr">"#)
        );
        let merged = format!(
            "<worksheet xmlns=\"{MAIN_NS}\"><sheetData><row r=\"1\"><c r=\"A1\" s=\"2\"><v>1</v></c><c r=\"B1\"><v>2</v></c></row></sheetData><mergeCells><mergeCell ref=\"A1:B1\"/></mergeCells></worksheet>"
        )
        .into_bytes();
        let anchor =
            patch_worksheet(&merged, "A1", &CellValue::Number(3.0), &Limits::default()).unwrap();
        let anchor_xml = String::from_utf8(anchor.new_xml).unwrap();
        assert!(anchor_xml.contains(r#"<c r="A1" s="2"><v>3</v></c>"#));
        assert!(anchor_xml.contains(r#"<mergeCell ref="A1:B1"/>"#));

        assert_eq!(
            patch_worksheet(&merged, "B1", &CellValue::Number(4.0), &Limits::default())
                .unwrap_err()
                .code(),
            ErrorCode::MergedCell
        );
    }

    #[test]
    fn preserves_opaque_extensions_outside_sheet_data_but_refuses_data_subtrees() {
        let alt = minimal_sheet(
            r#"<row r="1"><mc:AlternateContent xmlns:mc="urn:mc"><mc:Choice Requires="x"><c r="A1"><v>1</v></c></mc:Choice></mc:AlternateContent></row>"#,
        );
        assert_eq!(
            patch_worksheet(&alt, "A1", &CellValue::Number(3.0), &Limits::default())
                .unwrap_err()
                .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let ext = minimal_sheet(r#"<row r="1"><c r="A1"><v>1</v></c></row>"#);
        let ext = String::from_utf8(ext)
            .unwrap()
            .replace(
                r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">"#,
                r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:mc="urn:markup-compatibility" xmlns:x14ac="urn:excel-extension" mc:Ignorable="x14ac">"#,
            )
            .replace(
                "</worksheet>",
                r#"<extLst><ext uri="urn:example"><mc:AlternateContent/></ext></extLst></worksheet>"#,
            );
        let patch = patch_worksheet(
            ext.as_bytes(),
            "A1",
            &CellValue::Number(3.0),
            &Limits::default(),
        )
        .unwrap();
        let output = String::from_utf8(patch.new_xml).unwrap();
        assert!(
            output.contains(
                r#"<extLst><ext uri="urn:example"><mc:AlternateContent/></ext></extLst>"#
            )
        );
        assert!(output.contains(r#"mc:Ignorable="x14ac""#));

        let undeclared_prefix = minimal_sheet(r#"<row r="1"><c r="A1"><v>1</v></c></row>"#);
        let undeclared_prefix = String::from_utf8(undeclared_prefix)
            .unwrap()
            .replace("</worksheet>", "<x14:future/></worksheet>");
        assert_eq!(
            patch_worksheet(
                undeclared_prefix.as_bytes(),
                "A1",
                &CellValue::Number(3.0),
                &Limits::default(),
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let target_markup = minimal_sheet(r#"<row r="1"><c r="A1"><extLst/></c></row>"#);
        assert_eq!(
            patch_worksheet(
                &target_markup,
                "A1",
                &CellValue::Number(3.0),
                &Limits::default(),
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );

        let sheet_data_markup =
            minimal_sheet(r#"<row r="1"><c r="A1"><v>1</v></c></row><unknownData/>"#);
        assert_eq!(
            patch_worksheet(
                &sheet_data_markup,
                "A1",
                &CellValue::Number(3.0),
                &Limits::default(),
            )
            .unwrap_err()
            .code(),
            ErrorCode::UnsupportedWorksheet
        );
    }

    #[test]
    fn preserves_rich_text_runs_in_non_target_cells() {
        let xml = minimal_sheet(
            r#"<row r="1"><c r="A1"><v>1</v></c><c r="B1" t="inlineStr"><is><r><t>rich</t></r></is></c></row>"#,
        );
        let patch =
            patch_worksheet(&xml, "A1", &CellValue::Number(2.0), &Limits::default()).unwrap();
        let output = String::from_utf8(patch.new_xml).unwrap();
        assert!(output.contains(r#"<r><t>rich</t></r>"#));
    }
}
