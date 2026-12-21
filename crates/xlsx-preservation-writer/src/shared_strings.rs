use std::ops::Range;

use crate::error::{ErrorCode, PreservationError, Result, err};
use crate::xml::{XmlEvent, XmlScanner, parse_attrs};

const MAIN_NS: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

/// Validate the referenced shared-string index and decrement the SST's total
/// reference count after one cell stops referencing the table. Existing shared-string item
/// payloads, rich text, ordering, and all unrelated XML bytes remain untouched.
pub(crate) fn decrement_reference_count(xml: &[u8], index: u32) -> Result<Vec<u8>> {
    let mut scanner = XmlScanner::new(xml)?;
    let mut stack: Vec<&str> = Vec::new();
    let mut root_seen = false;
    let mut item_count = 0_usize;
    let mut count_value: Option<u64> = None;
    let mut count_span: Option<Range<usize>> = None;

    while let Some(event) = scanner.next_event()? {
        match event {
            XmlEvent::StartTag {
                name,
                attrs_raw,
                self_closing,
                start,
                ..
            } => {
                let parent = stack.last().copied();
                if parent.is_none() {
                    if root_seen || name != "sst" {
                        return err(
                            ErrorCode::SharedStringCell,
                            "sharedStrings part must have a single <sst> root",
                        );
                    }
                    root_seen = true;
                    let attrs = parse_attrs(attrs_raw)?;
                    let mut namespace_ok = false;
                    for attr in attrs {
                        match attr.name {
                            "xmlns" => namespace_ok = attr.value.as_ref() == MAIN_NS,
                            "count" => {
                                let raw = attr.value.as_ref();
                                if raw.is_empty() || !raw.bytes().all(|b| b.is_ascii_digit()) {
                                    return err(
                                        ErrorCode::SharedStringCell,
                                        "sharedStrings count attribute is not a non-negative integer",
                                    );
                                }
                                count_value = Some(raw.parse::<u64>().map_err(|_| {
                                    PreservationError::new(
                                        ErrorCode::SharedStringCell,
                                        "sharedStrings count attribute overflows",
                                    )
                                })?);
                                let relative = attribute_value_range(attrs_raw, "count")?
                                    .ok_or_else(|| {
                                        PreservationError::new(
                                            ErrorCode::SharedStringCell,
                                            "sharedStrings count attribute span is missing",
                                        )
                                    })?;
                                let base = start + 1 + name.len();
                                count_span = Some((base + relative.start)..(base + relative.end));
                            }
                            _ => {}
                        }
                    }
                    if !namespace_ok {
                        return err(
                            ErrorCode::SharedStringCell,
                            "sharedStrings root has an unexpected SpreadsheetML namespace",
                        );
                    }
                } else if parent == Some("sst") && name == "si" {
                    item_count = item_count.checked_add(1).ok_or_else(|| {
                        PreservationError::new(
                            ErrorCode::SharedStringCell,
                            "shared-string item count overflow",
                        )
                    })?;
                }
                if !self_closing {
                    stack.push(name);
                }
            }
            XmlEvent::EndTag { .. } => {
                stack.pop();
            }
            XmlEvent::XmlDecl
            | XmlEvent::Comment
            | XmlEvent::Text { .. }
            | XmlEvent::CData { .. } => {}
        }
    }

    if !root_seen {
        return err(
            ErrorCode::SharedStringCell,
            "sharedStrings root was not found",
        );
    }
    let index = usize::try_from(index).map_err(|_| {
        PreservationError::new(ErrorCode::SharedStringCell, "shared-string index overflow")
    })?;
    if index >= item_count {
        return err(
            ErrorCode::SharedStringCell,
            format!("shared-string index {index} is outside the table of {item_count} items"),
        );
    }

    let Some(count) = count_value else {
        // count is optional in SpreadsheetML. If omitted, leave it omitted.
        return Ok(xml.to_vec());
    };
    if count == 0 {
        return err(
            ErrorCode::SharedStringCell,
            "sharedStrings count is zero but the edited cell references the table",
        );
    }
    let span = count_span.ok_or_else(|| {
        PreservationError::new(
            ErrorCode::SharedStringCell,
            "sharedStrings count value span is missing",
        )
    })?;
    if !xml[span.clone()].iter().all(u8::is_ascii_digit) {
        return err(
            ErrorCode::SharedStringCell,
            "sharedStrings count must use literal decimal digits",
        );
    }
    let replacement = (count - 1).to_string();
    let mut output = Vec::with_capacity(xml.len() - (span.end - span.start) + replacement.len());
    output.extend_from_slice(&xml[..span.start]);
    output.extend_from_slice(replacement.as_bytes());
    output.extend_from_slice(&xml[span.end..]);
    Ok(output)
}

fn attribute_value_range(raw: &str, wanted: &str) -> Result<Option<Range<usize>>> {
    let bytes = raw.as_bytes();
    let mut pos = 0_usize;
    while pos < bytes.len() {
        while pos < bytes.len() && bytes[pos].is_ascii_whitespace() {
            pos += 1;
        }
        if pos == bytes.len() {
            break;
        }
        let name_start = pos;
        while pos < bytes.len() && !bytes[pos].is_ascii_whitespace() && bytes[pos] != b'=' {
            pos += 1;
        }
        if pos == name_start {
            return err(
                ErrorCode::SharedStringCell,
                "malformed sharedStrings root attributes",
            );
        }
        let name = &raw[name_start..pos];
        while pos < bytes.len() && bytes[pos].is_ascii_whitespace() {
            pos += 1;
        }
        if bytes.get(pos) != Some(&b'=') {
            return err(
                ErrorCode::SharedStringCell,
                "sharedStrings attribute is missing '='",
            );
        }
        pos += 1;
        while pos < bytes.len() && bytes[pos].is_ascii_whitespace() {
            pos += 1;
        }
        let Some(&quote) = bytes.get(pos) else {
            return err(
                ErrorCode::SharedStringCell,
                "truncated sharedStrings attribute",
            );
        };
        if quote != b'\'' && quote != b'"' {
            return err(
                ErrorCode::SharedStringCell,
                "sharedStrings attribute is not quoted",
            );
        }
        pos += 1;
        let value_start = pos;
        while pos < bytes.len() && bytes[pos] != quote {
            pos += 1;
        }
        if pos >= bytes.len() {
            return err(
                ErrorCode::SharedStringCell,
                "unterminated sharedStrings attribute",
            );
        }
        if name == wanted {
            return Ok(Some(value_start..pos));
        }
        pos += 1;
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    const TABLE: &[u8] = br#"<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="2" uniqueCount="1"><si><t>same</t></si></sst>"#;

    #[test]
    fn decrements_only_the_reference_count_and_preserves_item_bytes() {
        let updated = decrement_reference_count(TABLE, 0).unwrap();
        let text = std::str::from_utf8(&updated).unwrap();
        assert!(text.contains(r#"count="1" uniqueCount="1""#));
        assert!(text.contains("<si><t>same</t></si>"));
        assert_eq!(
            text.replace(r#" count="1""#, r#" count="2""#),
            std::str::from_utf8(TABLE).unwrap()
        );
    }

    #[test]
    fn refuses_out_of_range_shared_string_indices() {
        assert_eq!(
            decrement_reference_count(TABLE, 1).unwrap_err().code(),
            ErrorCode::SharedStringCell
        );
    }

    #[test]
    fn refuses_zero_reference_count_for_a_referenced_cell() {
        let xml = TABLE
            .windows(b"count=\"2\"".len())
            .position(|window| window == b"count=\"2\"")
            .map(|start| {
                let mut changed = TABLE.to_vec();
                changed[start + 7] = b'0';
                changed
            })
            .unwrap();
        assert_eq!(
            decrement_reference_count(&xml, 0).unwrap_err().code(),
            ErrorCode::SharedStringCell
        );
    }

    #[test]
    fn preserves_rich_text_items_byte_for_byte() {
        let xml = br#"<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="4" uniqueCount="1"><si><r><t>rich</t></r><r><t> text</t></r></si></sst>"#;
        let updated = decrement_reference_count(xml, 0).unwrap();
        let text = std::str::from_utf8(&updated).unwrap();
        assert!(text.contains(r#"count="3" uniqueCount="1""#));
        assert!(text.contains("<si><r><t>rich</t></r><r><t> text</t></r></si>"));
    }

    #[test]
    fn accepts_optional_missing_count_without_reformatting_the_table() {
        let xml = br#"<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" uniqueCount="1"><si><t>same</t></si></sst>"#;
        assert_eq!(decrement_reference_count(xml, 0).unwrap(), xml);
    }
}
