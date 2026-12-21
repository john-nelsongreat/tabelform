use std::collections::{HashMap, HashSet};

use crate::cancel::{Cancellation, check_cancel};
use crate::error::{ErrorCode, PreservationError, Result, err};
use crate::limits::Limits;
use crate::worksheet;
use crate::xml::{XmlEvent, XmlScanner, parse_attrs, scan_xml};
use crate::zip::{CentralEntry, ParsedArchive, canonical_part_name, expand_entry};

pub(crate) const MAIN_NS: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
pub(crate) const REL_SECRET_NS: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
pub(crate) const PACKAGE_RELS_NS: &str =
    "http://schemas.openxmlformats.org/package/2006/relationships";
pub(crate) const CONTENT_TYPES_NS: &str =
    "http://schemas.openxmlformats.org/package/2006/content-types";
pub(crate) const OFFICE_DOCUMENT_REL: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument";
pub(crate) const WORKSHEET_REL: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet";
pub(crate) const SHARED_STRINGS_REL: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings";
pub(crate) const WORKBOOK_CONTENT_TYPE: &str =
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
pub(crate) const WORKSHEET_CONTENT_TYPE: &str =
    "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";
pub(crate) const SHARED_STRINGS_CONTENT_TYPE: &str =
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml";
pub(crate) const CONTENT_TYPES_PART: &str = "[content_types].xml";
pub(crate) const ROOT_RELS_PART: &str = "_rels/.rels";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SheetInfo {
    pub name: String,
    pub sheet_id: u32,
    pub state: String,
    pub relationship_id: String,
    pub part: String,
}

#[derive(Clone, Debug)]
pub(crate) struct PackageInfo {
    pub workbook_part: String,
    pub sheets: Vec<SheetInfo>,
    pub shared_strings_part: Option<String>,
}

impl PackageInfo {
    pub(crate) fn find_sheet(&self, name: &str) -> Result<&SheetInfo> {
        if let Some(sheet) = self.sheets.iter().find(|sheet| sheet.name == name) {
            return Ok(sheet);
        }
        let folded = name.to_lowercase();
        let mut matches = self
            .sheets
            .iter()
            .filter(|sheet| sheet.name.to_lowercase() == folded);
        let first = matches.next();
        if let Some(sheet) = first
            && matches.next().is_none()
        {
            return Ok(sheet);
        }
        err(
            ErrorCode::OpcValidation,
            format!("worksheet {name:?} was not found in the workbook"),
        )
    }
}

#[derive(Clone, Debug)]
struct Relationship {
    id: String,
    rel_type: String,
    target: String,
    external: bool,
}

#[derive(Clone, Debug, Default)]
struct ContentTypes {
    defaults: HashMap<String, String>,
    overrides: HashMap<String, String>,
}

impl ContentTypes {
    fn for_part(&self, canonical_part: &str) -> Option<&str> {
        if let Some(value) = self.overrides.get(canonical_part) {
            return Some(value.as_str());
        }
        let filename = canonical_part.rsplit('/').next().unwrap_or(canonical_part);
        let (_, extension) = filename.rsplit_once('.')?;
        if extension.is_empty() {
            return None;
        }
        self.defaults
            .get(&extension.to_ascii_lowercase())
            .map(String::as_str)
    }
}

fn blocked_content_type(content_type: &str) -> bool {
    let lower = content_type.to_ascii_lowercase();
    lower.contains("macroenabled")
        || lower.contains("vbaproject")
        || lower.contains("vbadata")
        || lower.contains("activex")
}

fn blocked_part_name(canonical: &str) -> bool {
    canonical == "vbaproject.bin"
        || canonical.ends_with("/vbaproject.bin")
        || canonical.contains("/activex/")
        || canonical.starts_with("activex/")
}

pub(crate) fn validate_package(
    archive: &ParsedArchive<'_>,
    limits: &Limits,
    cancel: &dyn Cancellation,
) -> Result<PackageInfo> {
    check_cancel(cancel)?;
    for entry in &archive.entries {
        if blocked_part_name(&entry.canonical_name) {
            return err(
                ErrorCode::OpcValidation,
                format!(
                    "active/macro package part is not accepted: {:?}",
                    entry.name_str
                ),
            );
        }
    }

    let content_types = read_content_types(archive, limits, cancel)?;
    for entry in &archive.entries {
        if entry.canonical_name == CONTENT_TYPES_PART {
            continue;
        }
        let Some(content_type) = content_types.for_part(&entry.canonical_name) else {
            return err(
                ErrorCode::OpcValidation,
                format!("package part has no OPC content type: {:?}", entry.name_str),
            );
        };
        if blocked_content_type(content_type) {
            return err(
                ErrorCode::OpcValidation,
                format!(
                    "macro-enabled or active content type is not accepted for {:?}: {content_type}",
                    entry.name_str
                ),
            );
        }
    }
    for (part, content_type) in &content_types.overrides {
        if archive.entry_by_canonical_name(part).is_none() {
            return err(
                ErrorCode::OpcValidation,
                format!("content-type override points to a missing part: /{part} ({content_type})"),
            );
        }
    }

    // Every XML/relationship part must be well-formed, bounded and free of DTDs/entities.
    // Only genuine XML media types are scanned: OOXML content types share the
    // "openxmlformats" prefix, which must not cause binary parts (printer settings,
    // VML drawings, ActiveX-free opaque payloads) to be decoded as XML text.
    for entry in &archive.entries {
        check_cancel(cancel)?;
        let is_xml = entry.canonical_name.ends_with(".xml")
            || entry.canonical_name.ends_with(".rels")
            || content_types
                .for_part(&entry.canonical_name)
                .is_some_and(is_xml_content_type);
        if !is_xml {
            continue;
        }
        let bytes = expand_entry(archive, entry, limits, cancel)?;
        scan_xml(&bytes, |_| Ok(()))?;
    }

    let root_rels = validate_all_relationships(archive, limits, cancel)?;
    let office_document = root_rels
        .iter()
        .filter(|relationship| relationship.rel_type == OFFICE_DOCUMENT_REL)
        .collect::<Vec<_>>();
    if office_document.len() != 1 {
        return err(
            ErrorCode::OpcValidation,
            format!(
                "package root relationships must contain exactly one officeDocument relationship; found {}",
                office_document.len()
            ),
        );
    }
    let office_rel = office_document[0];
    if office_rel.external {
        return err(
            ErrorCode::OpcValidation,
            "officeDocument relationship must not be external",
        );
    }
    let workbook_part =
        resolve_part_target(None, &office_rel.target, "officeDocument relationship")?;
    let workbook_entry = archive
        .entry_by_canonical_name(&workbook_part)
        .ok_or_else(|| {
            PreservationError::new(
                ErrorCode::OpcValidation,
                format!("officeDocument relationship points to a missing part: /{workbook_part}"),
            )
        })?;
    let workbook_content_type = content_types.for_part(&workbook_part).ok_or_else(|| {
        PreservationError::new(
            ErrorCode::OpcValidation,
            "workbook part has no content type",
        )
    })?;
    if !workbook_content_type.eq_ignore_ascii_case(WORKBOOK_CONTENT_TYPE) {
        return err(
            ErrorCode::OpcValidation,
            format!(
                "workbook content type {workbook_content_type:?} is not a supported macro-free XLSX workbook"
            ),
        );
    }
    let workbook_bytes = expand_entry(archive, workbook_entry, limits, cancel)?;
    let raw_sheets = parse_workbook_xml(&workbook_bytes)?;
    if raw_sheets.is_empty() {
        return err(ErrorCode::OpcValidation, "workbook contains no worksheets");
    }
    let has_visible = raw_sheets.iter().any(|sheet| sheet.state == "visible");
    if !has_visible {
        return err(
            ErrorCode::OpcValidation,
            "workbook has no visible worksheet; refusing a package Excel cannot open normally",
        );
    }

    let workbook_rels_part = relationship_part_for(&workbook_part)?;
    let workbook_rels_entry = archive
        .entry_by_canonical_name(&workbook_rels_part)
        .ok_or_else(|| {
            PreservationError::new(
                ErrorCode::OpcValidation,
                format!("workbook relationship part is missing: {workbook_rels_part}"),
            )
        })?;
    let workbook_rels_bytes = expand_entry(archive, workbook_rels_entry, limits, cancel)?;
    let workbook_rels = parse_relationships(&workbook_rels_bytes, "workbook relationships")?;
    let mut rel_by_id: HashMap<&str, &Relationship> = HashMap::new();
    for relation in &workbook_rels {
        if rel_by_id.insert(relation.id.as_str(), relation).is_some() {
            return err(
                ErrorCode::OpcValidation,
                format!(
                    "duplicate relationship id {:?} in {workbook_rels_part}",
                    relation.id
                ),
            );
        }
    }

    let shared_string_relations = workbook_rels
        .iter()
        .filter(|relationship| relationship.rel_type == SHARED_STRINGS_REL)
        .collect::<Vec<_>>();
    if shared_string_relations.len() > 1 {
        return err(
            ErrorCode::OpcValidation,
            "workbook has multiple sharedStrings relationships",
        );
    }
    let shared_strings_part = if let Some(relation) = shared_string_relations.first() {
        if relation.external {
            return err(
                ErrorCode::OpcValidation,
                "sharedStrings relationship must not be external",
            );
        }
        let part = resolve_part_target(
            Some(&workbook_part),
            &relation.target,
            "sharedStrings relationship",
        )?;
        if archive.entry_by_canonical_name(&part).is_none() {
            return err(
                ErrorCode::OpcValidation,
                format!("sharedStrings relationship points to missing part /{part}"),
            );
        }
        if content_types.for_part(&part).is_none_or(|content_type| {
            !content_type.eq_ignore_ascii_case(SHARED_STRINGS_CONTENT_TYPE)
        }) {
            return err(
                ErrorCode::OpcValidation,
                format!("sharedStrings part /{part} has an unexpected content type"),
            );
        }
        Some(part)
    } else {
        None
    };

    let mut sheets = Vec::with_capacity(raw_sheets.len());
    let mut seen_parts = HashSet::new();
    for raw in raw_sheets {
        let relation = rel_by_id.get(raw.relationship_id.as_str()).ok_or_else(|| {
            PreservationError::new(
                ErrorCode::OpcValidation,
                format!(
                    "worksheet {:?} references missing relationship {:?}",
                    raw.name, raw.relationship_id
                ),
            )
        })?;
        if relation.external {
            return err(
                ErrorCode::OpcValidation,
                format!("worksheet {:?} relationship must not be external", raw.name),
            );
        }
        if relation.rel_type != WORKSHEET_REL {
            return err(
                ErrorCode::OpcValidation,
                format!(
                    "worksheet {:?} relationship has unexpected type {:?}",
                    raw.name, relation.rel_type
                ),
            );
        }
        let part = resolve_part_target(
            Some(&workbook_part),
            &relation.target,
            "worksheet relationship",
        )?;
        if archive.entry_by_canonical_name(&part).is_none() {
            return err(
                ErrorCode::OpcValidation,
                format!("worksheet {:?} points to a missing part: /{part}", raw.name),
            );
        }
        let Some(content_type) = content_types.for_part(&part) else {
            return err(
                ErrorCode::OpcValidation,
                format!("worksheet part /{part} has no content type"),
            );
        };
        if !content_type.eq_ignore_ascii_case(WORKSHEET_CONTENT_TYPE) {
            return err(
                ErrorCode::OpcValidation,
                format!("worksheet part /{part} has unexpected content type {content_type:?}"),
            );
        }
        if !seen_parts.insert(part.clone()) {
            return err(
                ErrorCode::OpcValidation,
                format!("multiple worksheets reference the same package part /{part}"),
            );
        }
        sheets.push(SheetInfo {
            name: raw.name,
            sheet_id: raw.sheet_id,
            state: raw.state,
            relationship_id: raw.relationship_id,
            part,
        });
    }

    Ok(PackageInfo {
        workbook_part,
        sheets,
        shared_strings_part,
    })
}

fn is_xml_content_type(content_type: &str) -> bool {
    let lower = content_type.to_ascii_lowercase();
    lower == "application/xml" || lower == "text/xml" || lower.ends_with("+xml")
}

fn read_content_types(
    archive: &ParsedArchive<'_>,
    limits: &Limits,
    cancel: &dyn Cancellation,
) -> Result<ContentTypes> {
    let entry = archive
        .entry_by_canonical_name(CONTENT_TYPES_PART)
        .ok_or_else(|| {
            PreservationError::new(
                ErrorCode::OpcValidation,
                "package is missing [Content_Types].xml",
            )
        })?;
    let bytes = expand_entry(archive, entry, limits, cancel)?;
    let mut scanner = XmlScanner::new(&bytes)?;
    let mut depth = 0_usize;
    let mut root_seen = false;
    let mut content_types = ContentTypes::default();
    while let Some(event) = scanner.next_event()? {
        match event {
            XmlEvent::XmlDecl | XmlEvent::Comment => {}
            XmlEvent::Text { raw } => {
                if !raw.trim().is_empty() {
                    return err(
                        ErrorCode::OpcValidation,
                        "character data in [Content_Types].xml",
                    );
                }
            }
            XmlEvent::CData { .. } => {
                return err(ErrorCode::OpcValidation, "CDATA in [Content_Types].xml");
            }
            XmlEvent::StartTag {
                name,
                attrs_raw,
                self_closing,
                ..
            } => {
                if depth == 0 {
                    if root_seen || name != "Types" {
                        return err(
                            ErrorCode::OpcValidation,
                            "[Content_Types].xml must have a single <Types> root element",
                        );
                    }
                    root_seen = true;
                    validate_root_namespace(attrs_raw, CONTENT_TYPES_NS, "[Content_Types].xml")?;
                    if self_closing {
                        return err(
                            ErrorCode::OpcValidation,
                            "[Content_Types].xml has no declarations",
                        );
                    }
                } else if depth == 1 {
                    if !self_closing {
                        return err(
                            ErrorCode::OpcValidation,
                            "content-type declarations must be empty elements",
                        );
                    }
                    let attrs = parse_simple_attrs(attrs_raw, "content-type declaration")?;
                    match name {
                        "Default" => {
                            if attrs.len() != 2 {
                                return err(
                                    ErrorCode::OpcValidation,
                                    "Default content-type declaration requires Extension and ContentType",
                                );
                            }
                            let extension =
                                required_attr(&attrs, "Extension", "Default content type")?;
                            let content_type =
                                required_attr(&attrs, "ContentType", "Default content type")?;
                            if extension.is_empty()
                                || extension.starts_with('.')
                                || extension.contains('/')
                                || !extension.bytes().all(|byte| {
                                    byte.is_ascii_alphanumeric()
                                        || matches!(byte, b'-' | b'_' | b'+' | b'.')
                                })
                            {
                                return err(
                                    ErrorCode::OpcValidation,
                                    format!("invalid Default content-type extension {extension:?}"),
                                );
                            }
                            if content_type.is_empty() {
                                return err(ErrorCode::OpcValidation, "empty Default content type");
                            }
                            let key = extension.to_ascii_lowercase();
                            if content_types
                                .defaults
                                .insert(key, content_type.to_owned())
                                .is_some()
                            {
                                return err(
                                    ErrorCode::OpcValidation,
                                    format!(
                                        "duplicate Default content type for extension {extension:?}"
                                    ),
                                );
                            }
                        }
                        "Override" => {
                            if attrs.len() != 2 {
                                return err(
                                    ErrorCode::OpcValidation,
                                    "Override content-type declaration requires PartName and ContentType",
                                );
                            }
                            let part_name =
                                required_attr(&attrs, "PartName", "Override content type")?;
                            let content_type =
                                required_attr(&attrs, "ContentType", "Override content type")?;
                            let Some(stripped) = part_name.strip_prefix('/') else {
                                return err(
                                    ErrorCode::OpcValidation,
                                    format!("Override PartName must be absolute: {part_name:?}"),
                                );
                            };
                            let canonical = canonical_part_name(stripped, "content-type override")?;
                            if canonical == CONTENT_TYPES_PART {
                                return err(
                                    ErrorCode::OpcValidation,
                                    "content-type override must not target [Content_Types].xml",
                                );
                            }
                            if content_type.is_empty() {
                                return err(
                                    ErrorCode::OpcValidation,
                                    "empty Override content type",
                                );
                            }
                            if content_types
                                .overrides
                                .insert(canonical, content_type.to_owned())
                                .is_some()
                            {
                                return err(
                                    ErrorCode::OpcValidation,
                                    format!("duplicate Override content type for {part_name:?}"),
                                );
                            }
                        }
                        other => {
                            return err(
                                ErrorCode::OpcValidation,
                                format!("unsupported element <{other}> in [Content_Types].xml"),
                            );
                        }
                    }
                } else {
                    return err(
                        ErrorCode::OpcValidation,
                        "unexpected nested element in [Content_Types].xml",
                    );
                }
                if !self_closing {
                    depth = depth.checked_add(1).ok_or_else(|| {
                        PreservationError::new(ErrorCode::XmlSyntax, "XML depth overflow")
                    })?;
                }
            }
            XmlEvent::EndTag { .. } => {
                depth = depth.checked_sub(1).ok_or_else(|| {
                    PreservationError::new(
                        ErrorCode::OpcValidation,
                        "unexpected end tag in [Content_Types].xml",
                    )
                })?;
            }
        }
    }
    if !root_seen || depth != 0 {
        return err(ErrorCode::OpcValidation, "incomplete [Content_Types].xml");
    }
    Ok(content_types)
}

fn validate_root_namespace(attrs_raw: &str, expected: &str, context: &str) -> Result<()> {
    let attrs = parse_attrs(attrs_raw)?;
    let mut default_ns = None;
    for attr in attrs {
        if attr.name == "xmlns" {
            default_ns = Some(attr.value.into_owned());
        } else if attr.name.starts_with("xmlns:") {
            return err(
                ErrorCode::OpcValidation,
                format!(
                    "unexpected namespace declaration {attr_name:?} on {context}",
                    attr_name = attr.name
                ),
            );
        } else {
            return err(
                ErrorCode::OpcValidation,
                format!("unexpected attribute {:?} on {context}", attr.name),
            );
        }
    }
    if default_ns.as_deref() != Some(expected) {
        return err(
            ErrorCode::OpcValidation,
            format!("{context} root has the wrong default namespace"),
        );
    }
    Ok(())
}

fn parse_simple_attrs(attrs_raw: &str, context: &str) -> Result<Vec<(String, String)>> {
    let mut attrs = Vec::new();
    for attr in parse_attrs(attrs_raw)? {
        if attr.name == "xmlns" || attr.name.starts_with("xmlns:") {
            return err(
                ErrorCode::OpcValidation,
                format!(
                    "unexpected namespace declaration {:?} in {context}",
                    attr.name
                ),
            );
        }
        attrs.push((attr.name.to_owned(), attr.value.into_owned()));
    }
    Ok(attrs)
}

fn required_attr(attrs: &[(String, String)], name: &str, context: &str) -> Result<String> {
    attrs
        .iter()
        .find(|(key, _)| key == name)
        .map(|(_, value)| value.clone())
        .ok_or_else(|| {
            PreservationError::new(
                ErrorCode::OpcValidation,
                format!("{context} is missing {name}"),
            )
        })
}

fn parse_relationships(xml: &[u8], context: &str) -> Result<Vec<Relationship>> {
    let mut scanner = XmlScanner::new(xml)?;
    let mut depth = 0_usize;
    let mut root_seen = false;
    let mut relationships = Vec::new();
    let mut ids = HashSet::new();
    while let Some(event) = scanner.next_event()? {
        match event {
            XmlEvent::XmlDecl | XmlEvent::Comment => {}
            XmlEvent::Text { raw } => {
                if !raw.trim().is_empty() {
                    return err(
                        ErrorCode::OpcValidation,
                        format!("character data in {context}"),
                    );
                }
            }
            XmlEvent::CData { .. } => {
                return err(ErrorCode::OpcValidation, format!("CDATA in {context}"));
            }
            XmlEvent::StartTag {
                name,
                attrs_raw,
                self_closing,
                ..
            } => {
                if depth == 0 {
                    if root_seen || name != "Relationships" {
                        return err(
                            ErrorCode::OpcValidation,
                            format!("{context} must have a single <Relationships> root element"),
                        );
                    }
                    root_seen = true;
                    validate_root_namespace(attrs_raw, PACKAGE_RELS_NS, context)?;
                    if self_closing {
                        continue;
                    }
                } else if depth == 1 {
                    if !self_closing {
                        return err(
                            ErrorCode::OpcValidation,
                            format!("Relationship elements in {context} must be empty"),
                        );
                    }
                    if name != "Relationship" {
                        return err(
                            ErrorCode::OpcValidation,
                            format!("unexpected element <{name}> in {context}"),
                        );
                    }
                    let attrs = parse_simple_attrs(attrs_raw, "Relationship")?;
                    let mut id = None;
                    let mut rel_type = None;
                    let mut target = None;
                    let mut target_mode = None;
                    for (key, value) in attrs {
                        match key.as_str() {
                            "Id" => id = Some(value),
                            "Type" => rel_type = Some(value),
                            "Target" => target = Some(value),
                            "TargetMode" => target_mode = Some(value),
                            other => {
                                return err(
                                    ErrorCode::OpcValidation,
                                    format!(
                                        "unexpected Relationship attribute {other:?} in {context}"
                                    ),
                                );
                            }
                        }
                    }
                    let id = id.filter(|value| !value.is_empty()).ok_or_else(|| {
                        PreservationError::new(
                            ErrorCode::OpcValidation,
                            format!("Relationship is missing Id in {context}"),
                        )
                    })?;
                    let rel_type = rel_type.filter(|value| !value.is_empty()).ok_or_else(|| {
                        PreservationError::new(
                            ErrorCode::OpcValidation,
                            format!("Relationship is missing Type in {context}"),
                        )
                    })?;
                    let target = target.filter(|value| !value.is_empty()).ok_or_else(|| {
                        PreservationError::new(
                            ErrorCode::OpcValidation,
                            format!("Relationship is missing Target in {context}"),
                        )
                    })?;
                    let external = match target_mode.as_deref() {
                        None | Some("Internal") => false,
                        Some("External") => true,
                        Some(other) => {
                            return err(
                                ErrorCode::OpcValidation,
                                format!("invalid TargetMode {other:?} in {context}"),
                            );
                        }
                    };
                    if target.chars().any(char::is_control) {
                        return err(
                            ErrorCode::OpcValidation,
                            format!(
                                "Relationship target contains a control character in {context}"
                            ),
                        );
                    }
                    if !ids.insert(id.clone()) {
                        return err(
                            ErrorCode::OpcValidation,
                            format!("duplicate relationship id {id:?} in {context}"),
                        );
                    }
                    relationships.push(Relationship {
                        id,
                        rel_type,
                        target,
                        external,
                    });
                } else {
                    return err(
                        ErrorCode::OpcValidation,
                        format!("unexpected nested element in {context}"),
                    );
                }
                if !self_closing {
                    depth = depth.checked_add(1).ok_or_else(|| {
                        PreservationError::new(ErrorCode::XmlSyntax, "XML depth overflow")
                    })?;
                }
            }
            XmlEvent::EndTag { .. } => {
                depth = depth.checked_sub(1).ok_or_else(|| {
                    PreservationError::new(
                        ErrorCode::OpcValidation,
                        format!("unexpected end tag in {context}"),
                    )
                })?;
            }
        }
    }
    if !root_seen || depth != 0 {
        return err(
            ErrorCode::OpcValidation,
            format!("incomplete relationship part {context}"),
        );
    }
    Ok(relationships)
}

fn validate_all_relationships(
    archive: &ParsedArchive<'_>,
    limits: &Limits,
    cancel: &dyn Cancellation,
) -> Result<Vec<Relationship>> {
    if archive.entry_by_canonical_name(ROOT_RELS_PART).is_none() {
        return err(ErrorCode::OpcValidation, "package is missing _rels/.rels");
    }
    let mut root_rels = Vec::new();
    for entry in &archive.entries {
        if !entry.canonical_name.ends_with(".rels") {
            continue;
        }
        check_cancel(cancel)?;
        let source_part = relationship_source_part(&entry.canonical_name)?;
        if let Some(source) = &source_part
            && archive.entry_by_canonical_name(source).is_none()
        {
            return err(
                ErrorCode::OpcValidation,
                format!(
                    "relationship part {:?} has no source part /{source}",
                    entry.name_str
                ),
            );
        }
        let bytes = expand_entry(archive, entry, limits, cancel)?;
        let relationships = parse_relationships(&bytes, &entry.name_str)?;
        for relationship in &relationships {
            if relationship.external {
                continue;
            }
            let target = resolve_part_target(
                source_part.as_deref(),
                &relationship.target,
                &format!("relationship {:?} in {:?}", relationship.id, entry.name_str),
            )?;
            if archive.entry_by_canonical_name(&target).is_none() {
                return err(
                    ErrorCode::OpcValidation,
                    format!(
                        "internal relationship {:?} in {:?} points to missing part /{target}",
                        relationship.id, entry.name_str
                    ),
                );
            }
        }
        if entry.canonical_name == ROOT_RELS_PART {
            root_rels = relationships;
        }
    }
    Ok(root_rels)
}

struct RawSheet {
    name: String,
    sheet_id: u32,
    state: String,
    relationship_id: String,
}

fn parse_workbook_xml(xml: &[u8]) -> Result<Vec<RawSheet>> {
    let mut scanner = XmlScanner::new(xml)?;
    let mut stack: Vec<String> = Vec::new();
    let mut root_seen = false;
    let mut sheets_seen = false;
    let mut namespaces: HashMap<String, String> = HashMap::new();
    let mut sheets = Vec::new();
    let mut names = HashSet::new();
    let mut sheet_ids = HashSet::new();
    let mut rel_ids = HashSet::new();
    while let Some(event) = scanner.next_event()? {
        match event {
            XmlEvent::XmlDecl | XmlEvent::Comment => {}
            XmlEvent::Text { .. } | XmlEvent::CData { .. } => {
                // Workbook text appears in elements such as definedName; the scanner has
                // already validated XML characters and entity references.
            }
            XmlEvent::StartTag {
                name,
                attrs_raw,
                self_closing,
                ..
            } => {
                let parent = stack.last().map(String::as_str);
                if parent.is_none() {
                    if root_seen || name != "workbook" {
                        return err(
                            ErrorCode::OpcValidation,
                            "workbook part must have a single <workbook> root element",
                        );
                    }
                    root_seen = true;
                    let attrs = parse_attrs(attrs_raw)?;
                    let mut default_ns = None;
                    for attr in attrs {
                        if attr.name == "xmlns" {
                            default_ns = Some(attr.value.into_owned());
                        } else if let Some(prefix) = attr.name.strip_prefix("xmlns:") {
                            namespaces.insert(prefix.to_owned(), attr.value.into_owned());
                        }
                    }
                    if default_ns.as_deref() != Some(MAIN_NS) {
                        return err(
                            ErrorCode::OpcValidation,
                            "workbook.xml root has the wrong SpreadsheetML namespace",
                        );
                    }
                } else if parent == Some("workbook") && name == "sheets" {
                    if sheets_seen {
                        return err(
                            ErrorCode::OpcValidation,
                            "duplicate <sheets> element in workbook.xml",
                        );
                    }
                    sheets_seen = true;
                } else if parent == Some("sheets") && name == "sheet" {
                    if !self_closing {
                        return err(ErrorCode::OpcValidation, "sheet element must be empty");
                    }
                    let attrs = parse_attrs(attrs_raw)?;
                    for attr in &attrs {
                        if let Some(prefix) = attr.name.strip_prefix("xmlns:") {
                            namespaces.insert(prefix.to_owned(), attr.value.as_ref().to_owned());
                        }
                    }
                    let mut sheet_name = None;
                    let mut sheet_id_text = None;
                    let mut state = None;
                    let mut relationship_id = None;
                    for attr in attrs {
                        if attr.name == "xmlns" || attr.name.starts_with("xmlns:") {
                            continue;
                        }
                        let attr_value = attr.value.into_owned();
                        match attr.name {
                            "name" => sheet_name = Some(attr_value),
                            "sheetId" => sheet_id_text = Some(attr_value),
                            "state" => state = Some(attr_value),
                            _ => {
                                if let Some((prefix, local)) = attr.name.split_once(':')
                                    && local == "id"
                                    && namespaces.get(prefix).is_some_and(|ns| ns == REL_SECRET_NS)
                                {
                                    if relationship_id.replace(attr_value).is_some() {
                                        return err(
                                            ErrorCode::OpcValidation,
                                            "sheet has multiple relationship-id attributes",
                                        );
                                    }
                                    continue;
                                }
                                return err(
                                    ErrorCode::OpcValidation,
                                    format!(
                                        "unexpected sheet attribute {:?} in workbook.xml",
                                        attr.name
                                    ),
                                );
                            }
                        }
                    }
                    let sheet_name =
                        sheet_name
                            .filter(|value| !value.is_empty())
                            .ok_or_else(|| {
                                PreservationError::new(
                                    ErrorCode::OpcValidation,
                                    "sheet is missing a name",
                                )
                            })?;
                    if sheet_name.chars().count() > 31
                        || sheet_name
                            .chars()
                            .any(|ch| ch.is_control() || "[]:*?/\\".contains(ch))
                    {
                        return err(
                            ErrorCode::OpcValidation,
                            format!("invalid worksheet name {sheet_name:?}"),
                        );
                    }
                    let folded = sheet_name.to_lowercase();
                    if !names.insert(folded) {
                        return err(
                            ErrorCode::OpcValidation,
                            format!("duplicate worksheet name {sheet_name:?}"),
                        );
                    }
                    let sheet_id_text = sheet_id_text.ok_or_else(|| {
                        PreservationError::new(ErrorCode::OpcValidation, "sheet is missing sheetId")
                    })?;
                    if sheet_id_text.is_empty()
                        || !sheet_id_text.bytes().all(|byte| byte.is_ascii_digit())
                    {
                        return err(ErrorCode::OpcValidation, "invalid sheetId in workbook.xml");
                    }
                    let sheet_id = sheet_id_text.parse::<u32>().map_err(|_| {
                        PreservationError::new(ErrorCode::OpcValidation, "sheetId overflow")
                    })?;
                    if sheet_id == 0 {
                        return err(ErrorCode::OpcValidation, "sheetId must be positive");
                    }
                    if !sheet_ids.insert(sheet_id) {
                        return err(
                            ErrorCode::OpcValidation,
                            format!("duplicate sheetId {sheet_id}"),
                        );
                    }
                    let state = state.unwrap_or_else(|| "visible".to_owned());
                    if !matches!(state.as_str(), "visible" | "hidden" | "veryHidden") {
                        return err(
                            ErrorCode::OpcValidation,
                            format!("invalid sheet state {state:?} for {sheet_name:?}"),
                        );
                    }
                    let relationship_id = relationship_id.ok_or_else(|| {
                        PreservationError::new(
                            ErrorCode::OpcValidation,
                            format!("sheet {sheet_name:?} is missing its relationship id"),
                        )
                    })?;
                    if relationship_id.is_empty() || !rel_ids.insert(relationship_id.clone()) {
                        return err(
                            ErrorCode::OpcValidation,
                            format!("invalid or duplicate relationship id on sheet {sheet_name:?}"),
                        );
                    }
                    sheets.push(RawSheet {
                        name: sheet_name,
                        sheet_id,
                        state,
                        relationship_id,
                    });
                }
                if !self_closing {
                    stack.push(name.to_owned());
                }
            }
            XmlEvent::EndTag { .. } => {
                stack.pop().ok_or_else(|| {
                    PreservationError::new(
                        ErrorCode::OpcValidation,
                        "unexpected end tag in workbook.xml",
                    )
                })?;
            }
        }
    }
    if !root_seen || !stack.is_empty() || !sheets_seen {
        return err(
            ErrorCode::OpcValidation,
            "workbook.xml is incomplete or has no <sheets> element",
        );
    }
    Ok(sheets)
}

#[derive(Clone)]
struct PivotTableRange {
    sheet_name: String,
    table_name: String,
    display_name: String,
    reference: String,
    header_range: Option<String>,
}

fn pivot_dependency(message: impl Into<String>) -> PreservationError {
    PreservationError::new(ErrorCode::PivotDependency, message)
}

fn part_xml(
    archive: &ParsedArchive<'_>,
    part: &str,
    limits: &Limits,
    cancel: &dyn Cancellation,
    context: &str,
) -> Result<Vec<u8>> {
    let entry = archive
        .entry_by_canonical_name(part)
        .ok_or_else(|| pivot_dependency(format!("{context} part is missing: {part}")))?;
    expand_entry(archive, entry, limits, cancel)
}

fn relationships_for_part(
    archive: &ParsedArchive<'_>,
    part: &str,
    limits: &Limits,
    cancel: &dyn Cancellation,
) -> Result<Vec<Relationship>> {
    let rels_part = relationship_part_for(part)?;
    let Some(entry) = archive.entry_by_canonical_name(&rels_part) else {
        return Ok(Vec::new());
    };
    let bytes = expand_entry(archive, entry, limits, cancel)?;
    parse_relationships(&bytes, &format!("relationships for {part}"))
}

fn element_attributes(
    xml: &[u8],
    wanted: &str,
    context: &str,
) -> Result<Option<Vec<(String, String)>>> {
    let mut scanner = XmlScanner::new(xml)?;
    while let Some(event) = scanner.next_event()? {
        if let XmlEvent::StartTag {
            name, attrs_raw, ..
        } = event
            && name == wanted
        {
            let attributes = parse_attrs(attrs_raw)?
                .into_iter()
                .map(|attribute| (attribute.name.to_owned(), attribute.value.into_owned()))
                .collect();
            return Ok(Some(attributes));
        }
    }
    let _ = context;
    Ok(None)
}

fn has_one_cell_chart_anchor(xml: &[u8]) -> Result<bool> {
    let mut scanner = XmlScanner::new(xml)?;
    let mut depth = 0usize;
    let mut one_cell_anchor_depth = None;
    while let Some(event) = scanner.next_event()? {
        match event {
            XmlEvent::StartTag {
                name,
                attrs_raw,
                self_closing,
                ..
            } => {
                let local_name = name.rsplit(':').next().unwrap_or(name);
                if local_name == "oneCellAnchor" {
                    one_cell_anchor_depth = Some(depth);
                } else if one_cell_anchor_depth.is_some() && local_name == "graphicData" {
                    let attributes = parse_attrs(attrs_raw)?;
                    if attributes.iter().any(|attribute| {
                        attribute.name == "uri"
                            && attribute.value.ends_with("/chart")
                    }) {
                        return Ok(true);
                    }
                }
                if !self_closing {
                    depth += 1;
                } else if local_name == "oneCellAnchor" {
                    one_cell_anchor_depth = None;
                }
            }
            XmlEvent::EndTag { .. } => {
                depth = depth.saturating_sub(1);
                if one_cell_anchor_depth == Some(depth) {
                    one_cell_anchor_depth = None;
                }
            }
            _ => {}
        }
    }
    Ok(false)
}

fn attr_value(attributes: &[(String, String)], name: &str) -> Option<String> {
    attributes
        .iter()
        .find(|(key, _)| key == name)
        .map(|(_, value)| value.clone())
}

fn table_ranges_for_package(
    archive: &ParsedArchive<'_>,
    package: &PackageInfo,
    limits: &Limits,
    cancel: &dyn Cancellation,
) -> Result<Vec<PivotTableRange>> {
    let mut tables = Vec::new();
    for sheet in &package.sheets {
        check_cancel(cancel)?;
        for relationship in relationships_for_part(archive, &sheet.part, limits, cancel)? {
            if !relationship.rel_type.ends_with("/table") {
                continue;
            }
            if relationship.external {
                return Err(pivot_dependency(format!(
                    "worksheet {} has an external table relationship; refusing to infer pivot dependencies",
                    sheet.name
                )));
            }
            let part = resolve_part_target(
                Some(&sheet.part),
                &relationship.target,
                "worksheet table relationship",
            )?;
            let xml = part_xml(archive, &part, limits, cancel, "table")?;
            let attributes =
                element_attributes(&xml, "table", "table definition")?.ok_or_else(|| {
                    pivot_dependency(format!("table definition {part} has no table root"))
                })?;
            let table_name = attr_value(&attributes, "name")
                .ok_or_else(|| pivot_dependency(format!("table definition {part} has no name")))?;
            let display_name =
                attr_value(&attributes, "displayName").unwrap_or_else(|| table_name.clone());
            let reference = attr_value(&attributes, "ref").ok_or_else(|| {
                pivot_dependency(format!("table definition {part} has no ref range"))
            })?;
            let header_row_count = attr_value(&attributes, "headerRowCount")
                .unwrap_or_else(|| "1".to_owned())
                .parse::<u32>()
                .map_err(|_| {
                    PreservationError::new(
                        ErrorCode::UnsupportedWorksheet,
                        format!("table definition {part} has an invalid headerRowCount"),
                    )
                })?;
            if header_row_count > 1 {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    format!(
                        "table definition {part} uses unsupported headerRowCount={header_row_count}"
                    ),
                );
            }
            let header_range = if header_row_count == 1 {
                Some(worksheet::first_row_range(&reference).map_err(|error| {
                    PreservationError::new(
                        ErrorCode::UnsupportedWorksheet,
                        format!("table definition {part} has an unsupported header range: {error}"),
                    )
                })?)
            } else {
                None
            };
            tables.push(PivotTableRange {
                sheet_name: sheet.name.clone(),
                table_name,
                display_name,
                reference,
                header_range,
            });
        }
    }
    Ok(tables)
}

struct PivotCacheWorksheetSource {
    source_type: String,
    attributes: Option<Vec<(String, String)>>,
}

fn pivot_cache_worksheet_source(xml: &[u8], part: &str) -> Result<PivotCacheWorksheetSource> {
    let mut scanner = XmlScanner::new(xml)?;
    let mut cache_source_type = None;
    while let Some(event) = scanner.next_event()? {
        match event {
            XmlEvent::StartTag {
                name: "cacheSource",
                attrs_raw,
                ..
            } => {
                let attributes = parse_attrs(attrs_raw)?
                    .into_iter()
                    .map(|attribute| (attribute.name.to_owned(), attribute.value.into_owned()))
                    .collect::<Vec<_>>();
                cache_source_type = attr_value(&attributes, "type");
            }
            XmlEvent::StartTag {
                name: "worksheetSource",
                attrs_raw,
                ..
            } => {
                let attributes = parse_attrs(attrs_raw)?
                    .into_iter()
                    .map(|attribute| (attribute.name.to_owned(), attribute.value.into_owned()))
                    .collect();
                return Ok(PivotCacheWorksheetSource {
                    source_type: cache_source_type.unwrap_or_else(|| "unknown".to_owned()),
                    attributes: Some(attributes),
                });
            }
            _ => {}
        }
    }
    if cache_source_type.is_none() {
        return Err(pivot_dependency(format!(
            "pivot cache definition {part} has no cacheSource"
        )));
    }
    Ok(PivotCacheWorksheetSource {
        source_type: cache_source_type.unwrap(),
        attributes: None,
    })
}

#[derive(Default)]
pub(crate) struct PivotDependencyIndex {
    source_ranges: Vec<(String, String, String)>,
    output_ranges: Vec<(String, String, String)>,
    table_header_ranges: Vec<(String, String, String)>,
    chart_sheets: Vec<(String, String)>,
    unresolved_drawing_sheets: Vec<(String, String)>,
    unresolved_global: Vec<String>,
    unresolved_sheets: Vec<(String, String)>,
}

impl PivotDependencyIndex {
    pub(crate) fn build(
        archive: &ParsedArchive<'_>,
        package: &PackageInfo,
        limits: &Limits,
        cancel: &dyn Cancellation,
    ) -> Result<Self> {
        let mut index = Self::default();
        let tables = table_ranges_for_package(archive, package, limits, cancel)?;
        for table in &tables {
            if let Some(header_range) = &table.header_range {
                index.table_header_ranges.push((
                    table.sheet_name.clone(),
                    header_range.clone(),
                    table.display_name.clone(),
                ));
            }
        }

        // A worksheet with chart drawings has additional workbook semantics that this
        // cell patcher does not update. Refuse edits on that worksheet until its chart
        // anchor/reference interaction is covered by a dedicated compatibility proof.
        for sheet in &package.sheets {
            check_cancel(cancel)?;
            for relationship in relationships_for_part(archive, &sheet.part, limits, cancel)? {
                if !relationship.rel_type.ends_with("/drawing") {
                    continue;
                }
                if relationship.external {
                    index.unresolved_drawing_sheets.push((
                        sheet.name.clone(),
                        format!("worksheet {} has an external drawing relationship; refusing edits because drawing dependencies cannot be resolved", sheet.name),
                    ));
                    continue;
                }
                let drawing_part = resolve_part_target(
                    Some(&sheet.part),
                    &relationship.target,
                    "worksheet drawing relationship",
                )?;
                let drawing_relationships =
                    relationships_for_part(archive, &drawing_part, limits, cancel)?;
                let drawing_xml = part_xml(archive, &drawing_part, limits, cancel, "drawing")?;
                let has_one_cell_chart_anchor = has_one_cell_chart_anchor(&drawing_xml)?;
                if has_one_cell_chart_anchor
                    && drawing_relationships
                        .iter()
                        .any(|item| item.rel_type.ends_with("/chart"))
                {
                    index
                        .chart_sheets
                        .push((sheet.part.clone(), sheet.name.clone()));
                }
            }
        }

        // A pivot cache is a snapshot of its source. Build the dependency index
        // once per edit batch, then test each requested target against the
        // already-resolved ranges without reparsing package XML per cell.
        let workbook_rels_part = relationship_part_for(&package.workbook_part)?;
        let workbook_rels_xml = part_xml(
            archive,
            &workbook_rels_part,
            limits,
            cancel,
            "workbook relationships",
        )?;
        let workbook_rels = parse_relationships(&workbook_rels_xml, "workbook relationships")?;
        for relationship in workbook_rels
            .iter()
            .filter(|item| item.rel_type.ends_with("/pivotCacheDefinition"))
        {
            check_cancel(cancel)?;
            if relationship.external {
                continue;
            }
            let part = resolve_part_target(
                Some(&package.workbook_part),
                &relationship.target,
                "pivot cache definition relationship",
            )?;
            let xml = part_xml(archive, &part, limits, cancel, "pivot cache definition")?;
            let source = pivot_cache_worksheet_source(&xml, &part)?;
            if source.source_type == "external" {
                continue;
            }
            if source.source_type != "worksheet" {
                index.unresolved_global.push(format!(
                    "pivot cache {part} uses unsupported source type {:?}; refusing an edit whose dependency cannot be proven unrelated",
                    source.source_type
                ));
                continue;
            }
            let Some(attributes) = source.attributes else {
                index.unresolved_global.push(format!(
                    "worksheet pivot cache {part} has no worksheetSource; refusing an edit"
                ));
                continue;
            };
            let source_name = attr_value(&attributes, "name");
            let source_sheet = attr_value(&attributes, "sheet");
            let source_ref = attr_value(&attributes, "ref");

            if let Some(name) = source_name {
                let matching_tables = tables
                    .iter()
                    .filter(|table| {
                        table.table_name.eq_ignore_ascii_case(&name)
                            || table.display_name.eq_ignore_ascii_case(&name)
                    })
                    .collect::<Vec<_>>();
                if matching_tables.len() != 1 {
                    index.unresolved_global.push(format!(
                        "pivot cache {part} uses named source {name:?} that cannot be resolved to exactly one worksheet table; refusing the edit"
                    ));
                    continue;
                }
                let table = matching_tables[0];
                worksheet::cell_ref_in_range("A1", &table.reference).map_err(|error| {
                    pivot_dependency(format!(
                        "pivot source table range {:?} could not be evaluated: {error}",
                        table.reference
                    ))
                })?;
                index.source_ranges.push((
                    table.sheet_name.clone(),
                    table.reference.clone(),
                    format!("pivot-cache source table {name:?}"),
                ));
                continue;
            }

            match (source_sheet, source_ref) {
                (Some(sheet_name), Some(reference)) => {
                    worksheet::cell_ref_in_range("A1", &reference).map_err(|error| {
                        pivot_dependency(format!(
                            "pivot cache source range {sheet_name}!{reference} could not be evaluated: {error}"
                        ))
                    })?;
                    index.source_ranges.push((
                        sheet_name.clone(),
                        reference.clone(),
                        format!("pivot-cache source range {sheet_name}!{reference}"),
                    ));
                }
                (Some(sheet_name), None) => {
                    index.unresolved_sheets.push((
                        sheet_name.clone(),
                        format!(
                            "pivot cache {part} references the whole worksheet {sheet_name}; refusing an edit on that sheet"
                        ),
                    ));
                }
                _ => {
                    index.unresolved_global.push(format!(
                        "pivot cache {part} has an unresolved worksheet source; refusing an edit whose dependency cannot be proven unrelated"
                    ));
                }
            }
        }

        // Pivot output cells are generated from their cache and must not be
        // edited as ordinary worksheet cells. Resolve relationships once for
        // every sheet and retain the resulting output ranges in the index.
        for sheet in &package.sheets {
            check_cancel(cancel)?;
            for relationship in relationships_for_part(archive, &sheet.part, limits, cancel)?
                .into_iter()
                .filter(|item| item.rel_type.ends_with("/pivotTable"))
            {
                if relationship.external {
                    index.unresolved_global.push(format!(
                        "worksheet {} has an external pivotTable relationship; refusing an edit whose dependency cannot be proven unrelated",
                        sheet.name
                    ));
                    continue;
                }
                let part = resolve_part_target(
                    Some(&sheet.part),
                    &relationship.target,
                    "worksheet pivotTable relationship",
                )?;
                let xml = part_xml(archive, &part, limits, cancel, "pivot table")?;
                let Some(attributes) =
                    element_attributes(&xml, "location", "pivot table location")?
                else {
                    index.unresolved_global.push(format!(
                        "pivot table {part} has no location; refusing an edit whose dependency cannot be proven unrelated"
                    ));
                    continue;
                };
                let Some(reference) = attr_value(&attributes, "ref") else {
                    index.unresolved_global.push(format!(
                        "pivot table {part} location has no ref; refusing an edit whose dependency cannot be proven unrelated"
                    ));
                    continue;
                };
                worksheet::cell_ref_in_range("A1", &reference).map_err(|error| {
                    pivot_dependency(format!(
                        "pivot table output range {reference:?} could not be evaluated: {error}"
                    ))
                })?;
                index
                    .output_ranges
                    .push((sheet.part.clone(), sheet.name.clone(), reference));
            }
        }

        Ok(index)
    }

    pub(crate) fn validate_target(
        &self,
        target_sheet: &SheetInfo,
        target_cell: &str,
    ) -> Result<()> {
        if let Some(reason) = self.unresolved_global.first() {
            return Err(pivot_dependency(reason.clone()));
        }
        if let Some((_, reason)) = self
            .unresolved_sheets
            .iter()
            .find(|(sheet_name, _)| sheet_name.eq_ignore_ascii_case(&target_sheet.name))
        {
            return Err(pivot_dependency(reason.clone()));
        }
        for (sheet_name, reference, context) in &self.source_ranges {
            if sheet_name.eq_ignore_ascii_case(&target_sheet.name)
                && worksheet::cell_ref_in_range(target_cell, reference).map_err(|error| {
                    pivot_dependency(format!(
                        "{context} range {reference:?} could not be evaluated: {error}"
                    ))
                })?
            {
                return Err(pivot_dependency(format!(
                    "target {}!{} intersects {context} range {reference}; editing it would leave the pivot cache stale",
                    target_sheet.name, target_cell
                )));
            }
        }
        for (sheet_part, sheet_name, reference) in &self.output_ranges {
            if sheet_part == &target_sheet.part
                && worksheet::cell_ref_in_range(target_cell, reference).map_err(|error| {
                    pivot_dependency(format!(
                        "pivot table output range {reference:?} could not be evaluated: {error}"
                    ))
                })?
            {
                return Err(pivot_dependency(format!(
                    "target {}!{} is inside pivot-table output range {reference}; pivot output cells cannot be edited as ordinary worksheet cells",
                    sheet_name, target_cell
                )));
            }
        }
        if let Some((_, reason)) = self
            .unresolved_drawing_sheets
            .iter()
            .find(|(sheet_name, _)| sheet_name.eq_ignore_ascii_case(&target_sheet.name))
        {
            return err(ErrorCode::UnsupportedWorksheet, reason.clone());
        }
        for (sheet_name, reference, table_name) in &self.table_header_ranges {
            if sheet_name.eq_ignore_ascii_case(&target_sheet.name)
                && worksheet::cell_ref_in_range(target_cell, reference).map_err(|error| {
                    PreservationError::new(
                        ErrorCode::UnsupportedWorksheet,
                        format!("table {table_name:?} header range {reference:?} could not be evaluated: {error}"),
                    )
                })?
            {
                return err(
                    ErrorCode::UnsupportedWorksheet,
                    format!(
                        "target {}!{} is in table {table_name:?} header range {reference}; tableColumn metadata is not updated by this writer",
                        target_sheet.name, target_cell
                    ),
                );
            }
        }
        if let Some((_, sheet_name)) = self
            .chart_sheets
            .iter()
            .find(|(part, _)| part == &target_sheet.part)
        {
            return err(
                ErrorCode::UnsupportedWorksheet,
                format!(
                    "worksheet {sheet_name:?} contains one-cell chart anchors; edits are refused until this anchor form is independently verified"
                ),
            );
        }
        Ok(())
    }
}

pub(crate) fn relationship_part_for(part: &str) -> Result<String> {
    let (directory, filename) = match part.rsplit_once('/') {
        Some((directory, filename)) => (Some(directory), filename),
        None => (None, part),
    };
    if filename.is_empty() {
        return err(
            ErrorCode::OpcValidation,
            format!("invalid part name for relationships: {part}"),
        );
    }
    let relative = match directory {
        Some(directory) => format!("{directory}/_rels/{filename}.rels"),
        None => format!("_rels/{filename}.rels"),
    };
    canonical_part_name(&relative, "relationship part name")
}

fn relationship_source_part(relationship_part: &str) -> Result<Option<String>> {
    if relationship_part == ROOT_RELS_PART {
        return Ok(None);
    }
    let Some((directory, filename)) = relationship_part.rsplit_once('/') else {
        return err(
            ErrorCode::OpcValidation,
            format!("relationship part is not in a _rels directory: {relationship_part}"),
        );
    };
    let Some(parent) = directory.strip_suffix("/_rels") else {
        return err(
            ErrorCode::OpcValidation,
            format!("relationship part is not in a _rels directory: {relationship_part}"),
        );
    };
    let Some(source_file) = filename.strip_suffix(".rels") else {
        return err(
            ErrorCode::OpcValidation,
            format!("relationship part has an invalid filename: {relationship_part}"),
        );
    };
    if source_file.is_empty() || source_file == "." || source_file == ".." {
        return err(
            ErrorCode::OpcValidation,
            format!("relationship part has an invalid source file: {relationship_part}"),
        );
    }
    let source = if parent.is_empty() {
        source_file.to_owned()
    } else {
        format!("{parent}/{source_file}")
    };
    Ok(Some(
        canonical_part_name(&source, "relationship source part").map_err(|error| {
            PreservationError::new(
                ErrorCode::OpcValidation,
                format!(
                    "invalid relationship source part derived from {relationship_part}: {error}"
                ),
            )
        })?,
    ))
}

fn resolve_part_target(source_part: Option<&str>, target: &str, context: &str) -> Result<String> {
    if target.is_empty()
        || target.contains('\\')
        || target.contains('\0')
        || target.contains('?')
        || target.contains('#')
        || target.chars().any(char::is_control)
    {
        return err(
            ErrorCode::OpcValidation,
            format!("unsafe internal relationship target {target:?} in {context}"),
        );
    }
    let absolute = target.starts_with('/');
    if target.starts_with("//") {
        return err(
            ErrorCode::OpcValidation,
            format!("unsafe network-style relationship target {target:?} in {context}"),
        );
    }
    let path = if absolute { &target[1..] } else { target };
    let mut segments: Vec<&str> = Vec::new();
    if !absolute
        && let Some(source) = source_part
        && let Some((directory, _)) = source.rsplit_once('/')
    {
        segments.extend(directory.split('/'));
    }
    for segment in path.split('/') {
        match segment {
            "" | "." => {
                return err(
                    ErrorCode::OpcValidation,
                    format!("non-canonical relationship target {target:?} in {context}"),
                );
            }
            ".." => {
                if segments.pop().is_none() {
                    return err(
                        ErrorCode::OpcValidation,
                        format!(
                            "relationship target escapes the package root: {target:?} in {context}"
                        ),
                    );
                }
            }
            value => segments.push(value),
        }
    }
    if segments.is_empty() {
        return err(
            ErrorCode::OpcValidation,
            format!("relationship target resolves to no package part: {target:?} in {context}"),
        );
    }
    let joined = segments.join("/");
    canonical_part_name(&joined, context).map_err(|error| {
        PreservationError::new(
            ErrorCode::OpcValidation,
            format!("unsafe relationship target {target:?} in {context}: {error}"),
        )
    })
}

#[allow(dead_code)]
fn _entry_name(entry: &CentralEntry) -> &str {
    &entry.name_str
}
