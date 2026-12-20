use std::borrow::Cow;

use crate::error::{ErrorCode, PreservationError, Result, err};

#[derive(Clone, Debug)]
pub struct XmlAttr<'a> {
    pub name: &'a str,
    pub value: Cow<'a, str>,
}

#[derive(Clone, Debug)]
pub enum XmlEvent<'a> {
    XmlDecl,
    StartTag {
        name: &'a str,
        attrs_raw: &'a str,
        self_closing: bool,
        start: usize,
        end: usize,
    },
    EndTag {
        end: usize,
    },
    Text {
        raw: &'a str,
    },
    CData {
        raw: &'a str,
    },
    Comment,
}

pub struct XmlScanner<'a> {
    xml: &'a [u8],
    text: &'a str,
    pos: usize,
    start: usize,
    stack: Vec<&'a str>,
    attr_names: Vec<&'a str>,
    root_seen: bool,
    root_closed: bool,
    seen_decl: bool,
    seen_content: bool,
}

impl<'a> XmlScanner<'a> {
    pub fn new(xml: &'a [u8]) -> Result<Self> {
        let text = std::str::from_utf8(xml)
            .map_err(|_| PreservationError::new(ErrorCode::XmlSyntax, "XML is not valid UTF-8"))?;
        let start = if xml.starts_with(&[0xEF, 0xBB, 0xBF]) {
            3
        } else {
            0
        };
        Ok(Self {
            xml,
            text,
            pos: start,
            start,
            stack: Vec::new(),
            attr_names: Vec::new(),
            root_seen: false,
            root_closed: false,
            seen_decl: false,
            seen_content: false,
        })
    }

    pub fn next_event(&mut self) -> Result<Option<XmlEvent<'a>>> {
        if self.pos >= self.xml.len() {
            if !self.stack.is_empty() || !self.root_seen || !self.root_closed {
                return err(
                    ErrorCode::XmlSyntax,
                    "XML document is incomplete or has an unclosed root element",
                );
            }
            return Ok(None);
        }
        if self.xml[self.pos] != b'<' {
            return self.scan_text();
        }
        if self.starts_with(b"<!--") {
            return self.scan_comment();
        }
        if self.starts_with(b"<![CDATA[") {
            return self.scan_cdata();
        }
        if self.starts_with(b"<!") {
            return err(
                ErrorCode::XmlSyntax,
                "DOCTYPE, ENTITY and markup declarations are not supported",
            );
        }
        if self.starts_with(b"<?") {
            return self.scan_processing_instruction();
        }
        if self.starts_with(b"</") {
            return self.scan_end_tag();
        }
        self.scan_start_tag()
    }

    fn starts_with(&self, needle: &[u8]) -> bool {
        self.xml
            .get(self.pos..self.pos.saturating_add(needle.len()))
            .is_some_and(|slice| slice == needle)
    }

    fn scan_text(&mut self) -> Result<Option<XmlEvent<'a>>> {
        let start = self.pos;
        let end = self.xml[start..]
            .iter()
            .position(|&byte| byte == b'<')
            .map_or(self.xml.len(), |offset| start + offset);
        let raw = &self.text[start..end];
        if raw.contains("]]>") {
            return err(ErrorCode::XmlSyntax, "']]>' is not allowed in XML text");
        }
        validate_xml_chars(raw)?;
        validate_entities(raw)?;
        if self.stack.is_empty() && raw.chars().any(|c| !c.is_whitespace()) {
            return err(
                ErrorCode::XmlSyntax,
                "non-whitespace text outside the root element",
            );
        }
        self.pos = end;
        if self.root_seen {
            self.seen_content = true;
        }
        Ok(Some(XmlEvent::Text { raw }))
    }

    fn scan_comment(&mut self) -> Result<Option<XmlEvent<'a>>> {
        let start = self.pos;
        let content_start = start + 4;
        let Some(rel_end) = self.xml[content_start..]
            .windows(3)
            .position(|w| w == b"-->")
        else {
            return err(ErrorCode::XmlSyntax, "unterminated XML comment");
        };
        let content_end = content_start + rel_end;
        let content = &self.text[content_start..content_end];
        if content.contains("--") || content.ends_with('-') {
            return err(
                ErrorCode::XmlSyntax,
                "XML comment contains an invalid '--' sequence",
            );
        }
        validate_xml_chars(content)?;
        self.pos = content_end + 3;
        Ok(Some(XmlEvent::Comment))
    }

    fn scan_cdata(&mut self) -> Result<Option<XmlEvent<'a>>> {
        if self.stack.is_empty() {
            return err(
                ErrorCode::XmlSyntax,
                "CDATA section outside the root element",
            );
        }
        let start = self.pos;
        let content_start = start + 9;
        let Some(rel_end) = self.xml[content_start..]
            .windows(3)
            .position(|w| w == b"]]>")
        else {
            return err(ErrorCode::XmlSyntax, "unterminated CDATA section");
        };
        let content_end = content_start + rel_end;
        let raw = &self.text[content_start..content_end];
        validate_xml_chars(raw)?;
        self.pos = content_end + 3;
        self.seen_content = true;
        Ok(Some(XmlEvent::CData { raw }))
    }

    fn scan_processing_instruction(&mut self) -> Result<Option<XmlEvent<'a>>> {
        let start = self.pos;
        if start != self.start || self.seen_decl || self.root_seen {
            return err(
                ErrorCode::XmlSyntax,
                "processing instructions other than the XML declaration are not supported",
            );
        }
        let Some(rel_end) = self.xml[start + 2..].windows(2).position(|w| w == b"?>") else {
            return err(ErrorCode::XmlSyntax, "unterminated XML declaration");
        };
        let end = start + 2 + rel_end + 2;
        let inner = &self.text[start + 2..end - 2];
        if !inner.starts_with("xml")
            || inner
                .as_bytes()
                .get(3)
                .is_none_or(|b| !b.is_ascii_whitespace())
        {
            return err(
                ErrorCode::XmlSyntax,
                "processing instructions are not supported",
            );
        }
        if inner.contains('<') || inner.contains('&') {
            return err(ErrorCode::XmlSyntax, "malformed XML declaration");
        }
        if let Some(encoding) = declaration_encoding(inner)?
            && !encoding.eq_ignore_ascii_case("utf-8")
            && !encoding.eq_ignore_ascii_case("utf8")
        {
            return err(
                ErrorCode::XmlSyntax,
                format!("unsupported XML encoding {encoding:?}"),
            );
        }
        self.pos = end;
        self.seen_decl = true;
        Ok(Some(XmlEvent::XmlDecl))
    }

    fn scan_end_tag(&mut self) -> Result<Option<XmlEvent<'a>>> {
        let start = self.pos;
        let mut pos = start + 2;
        let name_start = pos;
        while pos < self.xml.len() && is_name_byte(self.xml[pos]) {
            pos += 1;
        }
        if pos == name_start {
            return err(ErrorCode::XmlSyntax, "empty XML end-tag name");
        }
        let name = &self.text[name_start..pos];
        while pos < self.xml.len() && self.xml[pos].is_ascii_whitespace() {
            pos += 1;
        }
        if self.xml.get(pos) != Some(&b'>') {
            return err(ErrorCode::XmlSyntax, "malformed XML end tag");
        }
        let end = pos + 1;
        let Some(open) = self.stack.pop() else {
            return err(ErrorCode::XmlSyntax, "unexpected XML end tag");
        };
        if open != name {
            return err(
                ErrorCode::XmlSyntax,
                format!("mismatched XML end tag: expected </{open}>, found </{name}>"),
            );
        }
        self.pos = end;
        if self.stack.is_empty() {
            self.root_closed = true;
        }
        Ok(Some(XmlEvent::EndTag { end }))
    }

    fn scan_start_tag(&mut self) -> Result<Option<XmlEvent<'a>>> {
        let start = self.pos;
        let mut pos = start + 1;
        let name_start = pos;
        while pos < self.xml.len() && is_name_byte(self.xml[pos]) {
            pos += 1;
        }
        if pos == name_start {
            return err(ErrorCode::XmlSyntax, "empty XML start-tag name");
        }
        let name = &self.text[name_start..pos];
        if !is_valid_name(name) {
            return err(
                ErrorCode::XmlSyntax,
                format!("invalid XML element name {name:?}"),
            );
        }
        if self.root_closed {
            return err(
                ErrorCode::XmlSyntax,
                "multiple root elements are not allowed",
            );
        }
        let attrs_start = pos;
        self.attr_names.clear();
        let mut self_closing = false;
        loop {
            let had_whitespace = self.skip_whitespace(&mut pos);
            if self.xml.get(pos) == Some(&b'>') {
                break;
            }
            if self.xml.get(pos) == Some(&b'/') && self.xml.get(pos + 1) == Some(&b'>') {
                self_closing = true;
                break;
            }
            if !had_whitespace {
                return err(
                    ErrorCode::XmlSyntax,
                    "XML attributes must be separated by whitespace",
                );
            }
            let attr_name_start = pos;
            while pos < self.xml.len() && is_name_byte(self.xml[pos]) {
                pos += 1;
            }
            if pos == attr_name_start {
                return err(ErrorCode::XmlSyntax, "malformed XML attribute name");
            }
            let attr_name = &self.text[attr_name_start..pos];
            if !is_valid_name(attr_name) {
                return err(
                    ErrorCode::XmlSyntax,
                    format!("invalid XML attribute name {attr_name:?}"),
                );
            }
            if self.attr_names.contains(&attr_name) {
                return err(
                    ErrorCode::XmlSyntax,
                    format!("duplicate XML attribute {attr_name:?}"),
                );
            }
            self.attr_names.push(attr_name);
            self.skip_whitespace(&mut pos);
            if self.xml.get(pos) != Some(&b'=') {
                return err(ErrorCode::XmlSyntax, "XML attribute is missing '='");
            }
            pos += 1;
            self.skip_whitespace(&mut pos);
            let Some(&quote) = self.xml.get(pos) else {
                return err(ErrorCode::XmlSyntax, "truncated XML attribute value");
            };
            if quote != b'"' && quote != b'\'' {
                return err(ErrorCode::XmlSyntax, "XML attribute value must be quoted");
            }
            pos += 1;
            let value_start = pos;
            while pos < self.xml.len() && self.xml[pos] != quote {
                if self.xml[pos] == b'<' {
                    return err(
                        ErrorCode::XmlSyntax,
                        "'<' is not allowed in an XML attribute value",
                    );
                }
                pos += 1;
            }
            if pos >= self.xml.len() {
                return err(ErrorCode::XmlSyntax, "unterminated XML attribute value");
            }
            let raw_value = &self.text[value_start..pos];
            validate_xml_chars(raw_value)?;
            validate_entities(raw_value)?;
            pos += 1;
        }
        let attrs_raw_end = pos;
        let end = if self_closing { pos + 2 } else { pos + 1 };
        if end > self.xml.len() {
            return err(ErrorCode::XmlSyntax, "truncated XML start tag");
        }
        let attrs_raw = &self.text[attrs_start..attrs_raw_end];
        self.pos = end;
        if self.stack.is_empty() {
            self.root_seen = true;
            if self_closing {
                self.root_closed = true;
            } else {
                self.stack.push(name);
            }
        } else {
            self.seen_content = true;
            if !self_closing {
                self.stack.push(name);
            }
        }
        Ok(Some(XmlEvent::StartTag {
            name,
            attrs_raw,
            self_closing,
            start,
            end,
        }))
    }

    fn skip_whitespace(&self, pos: &mut usize) -> bool {
        let start = *pos;
        while *pos < self.xml.len() && self.xml[*pos].is_ascii_whitespace() {
            *pos += 1;
        }
        *pos > start
    }
}

pub fn scan_xml<'a, F>(xml: &'a [u8], mut on_event: F) -> Result<()>
where
    F: FnMut(XmlEvent<'a>) -> Result<()>,
{
    let mut scanner = XmlScanner::new(xml)?;
    while let Some(event) = scanner.next_event()? {
        on_event(event)?;
    }
    Ok(())
}

pub fn parse_attrs<'a>(attrs_raw: &'a str) -> Result<Vec<XmlAttr<'a>>> {
    AttrIter::new(attrs_raw).collect()
}

pub struct AttrIter<'a> {
    raw: &'a str,
    pos: usize,
    done: bool,
}

impl<'a> AttrIter<'a> {
    pub fn new(raw: &'a str) -> Self {
        Self {
            raw,
            pos: 0,
            done: false,
        }
    }
}

impl<'a> Iterator for AttrIter<'a> {
    type Item = Result<XmlAttr<'a>>;

    fn next(&mut self) -> Option<Self::Item> {
        if self.done {
            return None;
        }
        let bytes = self.raw.as_bytes();
        while self.pos < bytes.len() && bytes[self.pos].is_ascii_whitespace() {
            self.pos += 1;
        }
        if self.pos >= bytes.len() {
            self.done = true;
            return None;
        }
        let name_start = self.pos;
        while self.pos < bytes.len() && is_name_byte(bytes[self.pos]) {
            self.pos += 1;
        }
        if self.pos == name_start {
            self.done = true;
            return Some(err(ErrorCode::XmlSyntax, "malformed attribute list"));
        }
        let name = &self.raw[name_start..self.pos];
        while self.pos < bytes.len() && bytes[self.pos].is_ascii_whitespace() {
            self.pos += 1;
        }
        if bytes.get(self.pos) != Some(&b'=') {
            self.done = true;
            return Some(err(ErrorCode::XmlSyntax, "attribute is missing '='"));
        }
        self.pos += 1;
        while self.pos < bytes.len() && bytes[self.pos].is_ascii_whitespace() {
            self.pos += 1;
        }
        let Some(&quote) = bytes.get(self.pos) else {
            self.done = true;
            return Some(err(ErrorCode::XmlSyntax, "truncated attribute value"));
        };
        self.pos += 1;
        let value_start = self.pos;
        while self.pos < bytes.len() && bytes[self.pos] != quote {
            self.pos += 1;
        }
        if self.pos >= bytes.len() {
            self.done = true;
            return Some(err(ErrorCode::XmlSyntax, "unterminated attribute value"));
        }
        let raw_value = &self.raw[value_start..self.pos];
        self.pos += 1;
        match unescape_xml(raw_value) {
            Ok(value) => Some(Ok(XmlAttr { name, value })),
            Err(error) => {
                self.done = true;
                Some(Err(error))
            }
        }
    }
}

pub fn unescape_xml(raw: &str) -> Result<Cow<'_, str>> {
    if !raw.contains('&') {
        return Ok(Cow::Borrowed(raw));
    }
    let mut output = String::with_capacity(raw.len());
    let bytes = raw.as_bytes();
    let mut pos = 0;
    while pos < bytes.len() {
        if bytes[pos] != b'&' {
            let start = pos;
            while pos < bytes.len() && bytes[pos] != b'&' {
                pos += 1;
            }
            output.push_str(&raw[start..pos]);
            continue;
        }
        let Some(rel_semi) = raw[pos..].find(';') else {
            return err(ErrorCode::XmlSyntax, "unterminated XML entity reference");
        };
        let semi = pos + rel_semi;
        let entity = &raw[pos + 1..semi];
        match entity {
            "amp" => output.push('&'),
            "lt" => output.push('<'),
            "gt" => output.push('>'),
            "quot" => output.push('"'),
            "apos" => output.push('\''),
            _ if entity.starts_with('#') => {
                let code = parse_character_reference(entity)?;
                output.push(code);
            }
            _ => {
                return err(
                    ErrorCode::XmlSyntax,
                    format!("unsupported XML entity &{entity};"),
                );
            }
        }
        pos = semi + 1;
    }
    Ok(Cow::Owned(output))
}

pub fn escape_xml_text(text: &str) -> Result<String> {
    validate_xml_chars(text)?;
    let mut output = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            '&' => output.push_str("&amp;"),
            '<' => output.push_str("&lt;"),
            '>' => output.push_str("&gt;"),
            _ => output.push(ch),
        }
    }
    Ok(output)
}

pub fn validate_xml_chars(text: &str) -> Result<()> {
    for ch in text.chars() {
        let code = ch as u32;
        let allowed = code == 0x9
            || code == 0xA
            || code == 0xD
            || (0x20..=0xD7FF).contains(&code)
            || (0xE000..=0xFFFD).contains(&code)
            || (0x10000..=0x10FFFF).contains(&code);
        if !allowed {
            return err(
                ErrorCode::XmlSyntax,
                format!("invalid XML character U+{code:04X}"),
            );
        }
    }
    Ok(())
}

fn validate_entities(raw: &str) -> Result<()> {
    let bytes = raw.as_bytes();
    let mut pos = 0;
    while pos < bytes.len() {
        if bytes[pos] == b'&' {
            let Some(rel_semi) = raw[pos..].find(';') else {
                return err(ErrorCode::XmlSyntax, "unterminated XML entity reference");
            };
            let semi = pos + rel_semi;
            let entity = &raw[pos + 1..semi];
            match entity {
                "amp" | "lt" | "gt" | "quot" | "apos" => {}
                _ if entity.starts_with('#') => {
                    parse_character_reference(entity)?;
                }
                _ => {
                    return err(
                        ErrorCode::XmlSyntax,
                        format!("unsupported XML entity &{entity};"),
                    );
                }
            }
            pos = semi + 1;
        } else {
            pos += 1;
        }
    }
    Ok(())
}

fn parse_character_reference(entity: &str) -> Result<char> {
    let digits = &entity[1..];
    let value = if let Some(hex) = digits.strip_prefix('x') {
        if hex.is_empty() {
            return err(ErrorCode::XmlSyntax, "empty numeric character reference");
        }
        u32::from_str_radix(hex, 16).map_err(|_| {
            PreservationError::new(
                ErrorCode::XmlSyntax,
                "invalid hexadecimal character reference",
            )
        })?
    } else {
        if digits.is_empty() {
            return err(ErrorCode::XmlSyntax, "empty numeric character reference");
        }
        digits.parse::<u32>().map_err(|_| {
            PreservationError::new(ErrorCode::XmlSyntax, "invalid decimal character reference")
        })?
    };
    let allowed = value == 0x9
        || value == 0xA
        || value == 0xD
        || (0x20..=0xD7FF).contains(&value)
        || (0xE000..=0xFFFD).contains(&value)
        || (0x10000..=0x10FFFF).contains(&value);
    if !allowed {
        return err(
            ErrorCode::XmlSyntax,
            "numeric character reference is not a valid XML character",
        );
    }
    char::from_u32(value).ok_or_else(|| {
        PreservationError::new(ErrorCode::XmlSyntax, "invalid numeric character reference")
    })
}

fn declaration_encoding(inner: &str) -> Result<Option<String>> {
    let bytes = inner.as_bytes();
    let mut pos = 4;
    while pos < bytes.len() {
        while pos < bytes.len() && bytes[pos].is_ascii_whitespace() {
            pos += 1;
        }
        if pos >= bytes.len() {
            break;
        }
        let name_start = pos;
        while pos < bytes.len() && is_name_byte(bytes[pos]) {
            pos += 1;
        }
        if pos == name_start {
            return err(ErrorCode::XmlSyntax, "malformed XML declaration");
        }
        let name = &inner[name_start..pos];
        while pos < bytes.len() && bytes[pos].is_ascii_whitespace() {
            pos += 1;
        }
        if bytes.get(pos) != Some(&b'=') {
            return err(ErrorCode::XmlSyntax, "malformed XML declaration");
        }
        pos += 1;
        while pos < bytes.len() && bytes[pos].is_ascii_whitespace() {
            pos += 1;
        }
        let Some(&quote) = bytes.get(pos) else {
            return err(ErrorCode::XmlSyntax, "malformed XML declaration");
        };
        if quote != b'"' && quote != b'\'' {
            return err(ErrorCode::XmlSyntax, "malformed XML declaration");
        }
        pos += 1;
        let value_start = pos;
        while pos < bytes.len() && bytes[pos] != quote {
            pos += 1;
        }
        if pos >= bytes.len() {
            return err(ErrorCode::XmlSyntax, "malformed XML declaration");
        }
        let value = &inner[value_start..pos];
        pos += 1;
        if name == "encoding" {
            return Ok(Some(value.to_owned()));
        }
    }
    Ok(None)
}

fn is_name_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b':' | b'-' | b'.')
}

fn is_valid_name(name: &str) -> bool {
    let mut chars = name.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !(first.is_ascii_alphabetic() || first == '_' || first == ':') {
        return false;
    }
    chars.all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '_' | ':' | '-' | '.'))
}
