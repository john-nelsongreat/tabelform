#![allow(dead_code)]

use std::io::Write;

use flate2::Compression;
use flate2::write::DeflateEncoder;

pub const MAIN_NS: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
pub const REL_NS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

pub fn crc32(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFF_u32;
    for &byte in data {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            crc = if crc & 1 != 0 {
                0xEDB8_8320 ^ (crc >> 1)
            } else {
                crc >> 1
            };
        }
    }
    !crc
}

pub fn deflate(data: &[u8]) -> Vec<u8> {
    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(data).unwrap();
    encoder.finish().unwrap()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Descriptor {
    Signed32,
    Unsigned32,
    Signed64,
    Unsigned64,
}

impl Descriptor {
    fn signed(self) -> bool {
        matches!(self, Self::Signed32 | Self::Signed64)
    }

    fn zip64(self) -> bool {
        matches!(self, Self::Signed64 | Self::Unsigned64)
    }
}

#[derive(Clone, Debug)]
pub struct EntrySpec {
    pub name: String,
    pub data: Vec<u8>,
    pub method: u16,
    pub flags: u16,
    pub local_extra: Vec<u8>,
    pub central_extra: Vec<u8>,
    pub comment: Vec<u8>,
    pub descriptor: Option<Descriptor>,
    pub zip64_entry: bool,
}

impl EntrySpec {
    pub fn stored(name: impl Into<String>, data: impl Into<Vec<u8>>) -> Self {
        Self {
            name: name.into(),
            data: data.into(),
            method: 0,
            flags: 0x0800,
            local_extra: Vec::new(),
            central_extra: Vec::new(),
            comment: Vec::new(),
            descriptor: None,
            zip64_entry: false,
        }
    }

    pub fn deflated(name: impl Into<String>, data: impl Into<Vec<u8>>) -> Self {
        let mut spec = Self::stored(name, data);
        spec.method = 8;
        spec
    }

    pub fn local_extra(mut self, extra: impl Into<Vec<u8>>) -> Self {
        self.local_extra = extra.into();
        self
    }

    pub fn central_extra(mut self, extra: impl Into<Vec<u8>>) -> Self {
        self.central_extra = extra.into();
        self
    }

    pub fn comment(mut self, comment: impl Into<Vec<u8>>) -> Self {
        self.comment = comment.into();
        self
    }

    pub fn descriptor(mut self, descriptor: Descriptor) -> Self {
        self.descriptor = Some(descriptor);
        self
    }

    pub fn zip64_entry(mut self) -> Self {
        self.zip64_entry = true;
        self
    }
}

#[derive(Clone, Debug)]
pub struct ZipOptions {
    pub archive_comment: Vec<u8>,
    pub zip64_eocd: bool,
    pub zip64_eocd_sentinels: bool,
    pub zip64_extensible: Vec<u8>,
}

impl Default for ZipOptions {
    fn default() -> Self {
        Self {
            archive_comment: Vec::new(),
            zip64_eocd: false,
            zip64_eocd_sentinels: true,
            zip64_extensible: Vec::new(),
        }
    }
}

pub fn extra_field(id: u16, data: &[u8]) -> Vec<u8> {
    let mut output = Vec::with_capacity(4 + data.len());
    output.extend_from_slice(&id.to_le_bytes());
    output.extend_from_slice(&(data.len() as u16).to_le_bytes());
    output.extend_from_slice(data);
    output
}

pub fn unicode_path_extra(raw_name: &str, unicode_name: &str) -> Vec<u8> {
    let mut data = Vec::new();
    data.push(1);
    data.extend_from_slice(&crc32(raw_name.as_bytes()).to_le_bytes());
    data.extend_from_slice(unicode_name.as_bytes());
    extra_field(0x7075, &data)
}

pub fn build_zip(entries: &[EntrySpec], options: &ZipOptions) -> Vec<u8> {
    let mut local_records: Vec<Vec<u8>> = Vec::with_capacity(entries.len());
    let mut local_offsets: Vec<u64> = Vec::with_capacity(entries.len());
    let mut compressed_payloads: Vec<Vec<u8>> = Vec::with_capacity(entries.len());
    let mut current_offset = 0_u64;

    for entry in entries {
        local_offsets.push(current_offset);
        let compressed = match entry.method {
            0 => entry.data.clone(),
            8 => deflate(&entry.data),
            _ => vec![0, 1, 2, 3],
        };
        compressed_payloads.push(compressed.clone());
        let actual_crc = crc32(&entry.data);
        let compressed_len = compressed.len() as u64;
        let uncompressed_len = entry.data.len() as u64;
        let descriptor = entry.descriptor;
        let flags = entry.flags | if descriptor.is_some() { 0x0008 } else { 0 };
        let use_zip64_local = entry.zip64_entry;
        let local_extra = if use_zip64_local {
            let mut extra = entry.local_extra.clone();
            let (uncompressed, compressed_value) = if descriptor.is_some() {
                (0_u64, 0_u64)
            } else {
                (uncompressed_len, compressed_len)
            };
            let mut value = Vec::with_capacity(16);
            value.extend_from_slice(&uncompressed.to_le_bytes());
            value.extend_from_slice(&compressed_value.to_le_bytes());
            extra.extend_from_slice(&extra_field(0x0001, &value));
            extra
        } else {
            entry.local_extra.clone()
        };
        let (fixed_crc, fixed_compressed, fixed_uncompressed) = if descriptor.is_some() {
            (0, 0, 0)
        } else if use_zip64_local {
            (actual_crc, 0xFFFF_FFFF, 0xFFFF_FFFF)
        } else {
            (actual_crc, compressed_len as u32, uncompressed_len as u32)
        };
        let version_needed = if use_zip64_local || descriptor.is_some_and(Descriptor::zip64) {
            45_u16
        } else {
            20_u16
        };
        let mut record = Vec::new();
        record.extend_from_slice(&0x0403_4B50_u32.to_le_bytes());
        record.extend_from_slice(&version_needed.to_le_bytes());
        record.extend_from_slice(&flags.to_le_bytes());
        record.extend_from_slice(&entry.method.to_le_bytes());
        record.extend_from_slice(&0_u16.to_le_bytes());
        record.extend_from_slice(&0_u16.to_le_bytes());
        record.extend_from_slice(&fixed_crc.to_le_bytes());
        record.extend_from_slice(&fixed_compressed.to_le_bytes());
        record.extend_from_slice(&fixed_uncompressed.to_le_bytes());
        record.extend_from_slice(&(entry.name.len() as u16).to_le_bytes());
        record.extend_from_slice(&(local_extra.len() as u16).to_le_bytes());
        record.extend_from_slice(entry.name.as_bytes());
        record.extend_from_slice(&local_extra);
        record.extend_from_slice(&compressed);
        if let Some(descriptor_format) = descriptor {
            if descriptor_format.signed() {
                record.extend_from_slice(&0x0807_4B50_u32.to_le_bytes());
            }
            record.extend_from_slice(&actual_crc.to_le_bytes());
            if descriptor_format.zip64() {
                record.extend_from_slice(&compressed_len.to_le_bytes());
                record.extend_from_slice(&uncompressed_len.to_le_bytes());
            } else {
                record.extend_from_slice(&(compressed_len as u32).to_le_bytes());
                record.extend_from_slice(&(uncompressed_len as u32).to_le_bytes());
            }
        }
        current_offset = current_offset.checked_add(record.len() as u64).unwrap();
        local_records.push(record);
    }

    let cd_offset = current_offset;
    let mut central_records: Vec<Vec<u8>> = Vec::with_capacity(entries.len());
    for (index, entry) in entries.iter().enumerate() {
        let compressed = &compressed_payloads[index];
        let actual_crc = crc32(&entry.data);
        let compressed_len = compressed.len() as u64;
        let uncompressed_len = entry.data.len() as u64;
        let descriptor = entry.descriptor;
        let flags = entry.flags | if descriptor.is_some() { 0x0008 } else { 0 };
        let version_needed = if entry.zip64_entry || descriptor.is_some_and(Descriptor::zip64) {
            45_u16
        } else {
            20_u16
        };
        let extra = if entry.zip64_entry {
            let mut extra = entry.central_extra.clone();
            let mut value = Vec::with_capacity(24);
            value.extend_from_slice(&uncompressed_len.to_le_bytes());
            value.extend_from_slice(&compressed_len.to_le_bytes());
            value.extend_from_slice(&local_offsets[index].to_le_bytes());
            extra.extend_from_slice(&extra_field(0x0001, &value));
            extra
        } else {
            entry.central_extra.clone()
        };
        let mut record = Vec::new();
        record.extend_from_slice(&0x0201_4B50_u32.to_le_bytes());
        record
            .extend_from_slice(&(if version_needed >= 45 { 45_u16 } else { 20_u16 }).to_le_bytes());
        record.extend_from_slice(&version_needed.to_le_bytes());
        record.extend_from_slice(&flags.to_le_bytes());
        record.extend_from_slice(&entry.method.to_le_bytes());
        record.extend_from_slice(&0_u16.to_le_bytes());
        record.extend_from_slice(&0_u16.to_le_bytes());
        record.extend_from_slice(&actual_crc.to_le_bytes());
        let fixed_compressed = if entry.zip64_entry {
            0xFFFF_FFFF
        } else {
            compressed_len as u32
        };
        let fixed_uncompressed = if entry.zip64_entry {
            0xFFFF_FFFF
        } else {
            uncompressed_len as u32
        };
        let fixed_offset = if entry.zip64_entry {
            0xFFFF_FFFF
        } else {
            local_offsets[index] as u32
        };
        record.extend_from_slice(&fixed_compressed.to_le_bytes());
        record.extend_from_slice(&fixed_uncompressed.to_le_bytes());
        record.extend_from_slice(&(entry.name.len() as u16).to_le_bytes());
        record.extend_from_slice(&(extra.len() as u16).to_le_bytes());
        record.extend_from_slice(&(entry.comment.len() as u16).to_le_bytes());
        record.extend_from_slice(&0_u16.to_le_bytes());
        record.extend_from_slice(&0_u16.to_le_bytes());
        record.extend_from_slice(&0_u32.to_le_bytes());
        record.extend_from_slice(&fixed_offset.to_le_bytes());
        record.extend_from_slice(entry.name.as_bytes());
        record.extend_from_slice(&extra);
        record.extend_from_slice(&entry.comment);
        central_records.push(record);
    }
    let central_size = central_records.iter().map(Vec::len).sum::<usize>() as u64;
    let entries_count = entries.len() as u64;

    let mut output = Vec::new();
    for record in &local_records {
        output.extend_from_slice(record);
    }
    for record in &central_records {
        output.extend_from_slice(record);
    }
    if options.zip64_eocd {
        let zip64_offset = output.len() as u64;
        output.extend_from_slice(&0x0606_4B50_u32.to_le_bytes());
        output.extend_from_slice(&(44_u64 + options.zip64_extensible.len() as u64).to_le_bytes());
        output.extend_from_slice(&45_u16.to_le_bytes());
        output.extend_from_slice(&45_u16.to_le_bytes());
        output.extend_from_slice(&0_u32.to_le_bytes());
        output.extend_from_slice(&0_u32.to_le_bytes());
        output.extend_from_slice(&entries_count.to_le_bytes());
        output.extend_from_slice(&entries_count.to_le_bytes());
        output.extend_from_slice(&central_size.to_le_bytes());
        output.extend_from_slice(&cd_offset.to_le_bytes());
        output.extend_from_slice(&options.zip64_extensible);
        output.extend_from_slice(&0x0706_4B50_u32.to_le_bytes());
        output.extend_from_slice(&0_u32.to_le_bytes());
        output.extend_from_slice(&zip64_offset.to_le_bytes());
        output.extend_from_slice(&1_u32.to_le_bytes());
    }
    output.extend_from_slice(&0x0605_4B50_u32.to_le_bytes());
    output.extend_from_slice(&0_u16.to_le_bytes());
    output.extend_from_slice(&0_u16.to_le_bytes());
    let sentinels = options.zip64_eocd && options.zip64_eocd_sentinels;
    let entries16 = if sentinels || entries_count > u64::from(u16::MAX) {
        0xFFFF_u16
    } else {
        entries_count as u16
    };
    output.extend_from_slice(&entries16.to_le_bytes());
    output.extend_from_slice(&entries16.to_le_bytes());
    let cd_size32 = if sentinels || central_size > u64::from(u32::MAX) {
        0xFFFF_FFFF_u32
    } else {
        central_size as u32
    };
    let cd_offset32 = if sentinels || cd_offset > u64::from(u32::MAX) {
        0xFFFF_FFFF_u32
    } else {
        cd_offset as u32
    };
    output.extend_from_slice(&cd_size32.to_le_bytes());
    output.extend_from_slice(&cd_offset32.to_le_bytes());
    output.extend_from_slice(&(options.archive_comment.len() as u16).to_le_bytes());
    output.extend_from_slice(&options.archive_comment);
    output
}

pub fn minimal_sheet_xml() -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<worksheet xmlns=\"{MAIN_NS}\"><dimension ref=\"A1:C3\"/><sheetData><row r=\"1\"><c r=\"A1\" s=\"1\" t=\"inlineStr\"><is><t>Header</t></is></c><c r=\"B1\"><v>10</v></c><c r=\"C1\"><f>B1*2</f><v>20</v></c></row><row r=\"2\"><c r=\"A2\"><v>1</v></c><c r=\"B2\"><v>2</v></c><c r=\"C2\"/></row></sheetData></worksheet>"
    )
}

pub fn base_entries(sheet_xml: &str) -> Vec<EntrySpec> {
    vec![
        EntrySpec::deflated(
            "[Content_Types].xml",
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/><Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/></Types>"
                .to_owned(),
        ),
        EntrySpec::deflated(
            "_rels/.rels",
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>"
                .to_owned(),
        ),
        EntrySpec::deflated(
            "xl/workbook.xml",
            format!(
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?><workbook xmlns=\"{MAIN_NS}\" xmlns:r=\"{REL_NS}\"><sheets><sheet name=\"Data\" sheetId=\"1\" state=\"visible\" r:id=\"rId1\"/></sheets></workbook>"
            ),
        ),
        EntrySpec::deflated(
            "xl/_rels/workbook.xml.rels",
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/></Relationships>",
        ),
        EntrySpec::deflated("xl/worksheets/sheet1.xml", sheet_xml.as_bytes().to_vec()),
    ]
}

pub fn build_workbook(sheet_xml: &str) -> Vec<u8> {
    build_zip(&base_entries(sheet_xml), &ZipOptions::default())
}

pub fn replace_entry_data(entries: &mut [EntrySpec], name: &str, data: impl Into<Vec<u8>>) {
    let entry = entries
        .iter_mut()
        .find(|entry| entry.name == name)
        .unwrap_or_else(|| panic!("entry {name} not found"));
    entry.data = data.into();
}

pub fn remove_entry(entries: &mut Vec<EntrySpec>, name: &str) {
    let before = entries.len();
    entries.retain(|entry| entry.name != name);
    assert_eq!(entries.len() + 1, before, "entry {name} not found");
}

pub fn content_types_xml(entries: &[EntrySpec]) -> String {
    let entry = entries
        .iter()
        .find(|entry| entry.name == "[Content_Types].xml")
        .expect("[Content_Types].xml");
    String::from_utf8(entry.data.clone()).unwrap()
}

pub fn patch_content_types(entries: &mut [EntrySpec], patch: impl FnOnce(&str) -> String) {
    let current = content_types_xml(entries);
    let updated = patch(&current);
    replace_entry_data(entries, "[Content_Types].xml", updated.into_bytes());
}

pub fn local_header_offset(bytes: &[u8], name: &str) -> usize {
    let records = central_records(bytes);
    let record = records
        .iter()
        .find(|record| record.name == name)
        .expect("central record");
    let (_, _, offset) = central_sizes_and_offset(bytes, record);
    offset as usize
}

pub fn build_workbook_with(
    sheet_xml: &str,
    configure: impl FnOnce(&mut Vec<EntrySpec>, &mut ZipOptions),
) -> Vec<u8> {
    let mut entries = base_entries(sheet_xml);
    let mut options = ZipOptions::default();
    configure(&mut entries, &mut options);
    build_zip(&entries, &options)
}

#[derive(Clone, Debug)]
pub struct CentralRef {
    pub name: String,
    pub offset: usize,
    pub len: usize,
    pub name_offset: usize,
    pub extra_offset: usize,
    pub comment_offset: usize,
}

pub fn central_records(bytes: &[u8]) -> Vec<CentralRef> {
    let eocd = bytes
        .windows(4)
        .rposition(|window| window == 0x0605_4B50_u32.to_le_bytes())
        .expect("EOCD");
    let mut cd_size = u32::from_le_bytes(bytes[eocd + 12..eocd + 16].try_into().unwrap()) as u64;
    let mut cd_offset = u32::from_le_bytes(bytes[eocd + 16..eocd + 20].try_into().unwrap()) as u64;
    let locator = eocd.saturating_sub(20);
    if bytes.get(locator..locator + 4) == Some(0x0706_4B50_u32.to_le_bytes().as_slice()) {
        let zip64_offset =
            u64::from_le_bytes(bytes[locator + 8..locator + 16].try_into().unwrap()) as usize;
        cd_size = u64::from_le_bytes(
            bytes[zip64_offset + 40..zip64_offset + 48]
                .try_into()
                .unwrap(),
        );
        cd_offset = u64::from_le_bytes(
            bytes[zip64_offset + 48..zip64_offset + 56]
                .try_into()
                .unwrap(),
        );
    }
    let mut records = Vec::new();
    let mut pos = cd_offset as usize;
    let end = pos + cd_size as usize;
    while pos < end {
        assert_eq!(&bytes[pos..pos + 4], &0x0201_4B50_u32.to_le_bytes());
        let name_len = u16::from_le_bytes(bytes[pos + 28..pos + 30].try_into().unwrap()) as usize;
        let extra_len = u16::from_le_bytes(bytes[pos + 30..pos + 32].try_into().unwrap()) as usize;
        let comment_len =
            u16::from_le_bytes(bytes[pos + 32..pos + 34].try_into().unwrap()) as usize;
        let name_offset = pos + 46;
        let extra_offset = name_offset + name_len;
        let comment_offset = extra_offset + extra_len;
        let len = 46 + name_len + extra_len + comment_len;
        let name = String::from_utf8(bytes[name_offset..name_offset + name_len].to_vec()).unwrap();
        records.push(CentralRef {
            name,
            offset: pos,
            len,
            name_offset,
            extra_offset,
            comment_offset,
        });
        pos += len;
    }
    records
}

pub fn mutate_central(bytes: &mut [u8], name: &str, mutate: impl FnOnce(&mut [u8], &CentralRef)) {
    let records = central_records(bytes);
    let record = records
        .iter()
        .find(|record| record.name == name)
        .expect("central record");
    mutate(
        &mut bytes[record.offset..record.offset + record.len],
        record,
    );
}

pub fn parse_extra_fields(extra: &[u8]) -> Vec<(u16, &[u8])> {
    let mut fields = Vec::new();
    let mut pos = 0;
    while pos + 4 <= extra.len() {
        let id = u16::from_le_bytes(extra[pos..pos + 2].try_into().unwrap());
        let len = u16::from_le_bytes(extra[pos + 2..pos + 4].try_into().unwrap()) as usize;
        let start = pos + 4;
        let end = start + len;
        assert!(end <= extra.len(), "malformed extra field in test fixture");
        fields.push((id, &extra[start..end]));
        pos = end;
    }
    fields
}

pub fn central_extra_for(bytes: &[u8], name: &str) -> Vec<u8> {
    let records = central_records(bytes);
    let record = records
        .iter()
        .find(|record| record.name == name)
        .expect("central record");
    let extra_len = u16::from_le_bytes(
        bytes[record.offset + 30..record.offset + 32]
            .try_into()
            .unwrap(),
    ) as usize;
    bytes[record.extra_offset..record.extra_offset + extra_len].to_vec()
}

pub fn central_sizes_and_offset(bytes: &[u8], record: &CentralRef) -> (u64, u64, u64) {
    let base = record.offset;
    let mut uncompressed =
        u32::from_le_bytes(bytes[base + 24..base + 28].try_into().unwrap()) as u64;
    let mut compressed = u32::from_le_bytes(bytes[base + 20..base + 24].try_into().unwrap()) as u64;
    let mut offset = u32::from_le_bytes(bytes[base + 42..base + 46].try_into().unwrap()) as u64;
    if uncompressed == u64::from(u32::MAX)
        || compressed == u64::from(u32::MAX)
        || offset == u64::from(u32::MAX)
    {
        let extra = central_extra_for(bytes, &record.name);
        let mut found = false;
        for (id, data) in parse_extra_fields(&extra) {
            if id != 0x0001 {
                continue;
            }
            found = true;
            let mut pos = 0;
            if uncompressed == u64::from(u32::MAX) {
                uncompressed = u64::from_le_bytes(data[pos..pos + 8].try_into().unwrap());
                pos += 8;
            }
            if compressed == u64::from(u32::MAX) {
                compressed = u64::from_le_bytes(data[pos..pos + 8].try_into().unwrap());
                pos += 8;
            }
            if offset == u64::from(u32::MAX) {
                offset = u64::from_le_bytes(data[pos..pos + 8].try_into().unwrap());
            }
        }
        assert!(found, "ZIP64 extra field missing from fixture");
    }
    (uncompressed, compressed, offset)
}

pub fn local_extra_for(bytes: &[u8], name: &str) -> Vec<u8> {
    let records = central_records(bytes);
    let record = records
        .iter()
        .find(|record| record.name == name)
        .expect("central record");
    let (_, _, local_offset) = central_sizes_and_offset(bytes, record);
    let local = local_offset as usize;
    assert_eq!(&bytes[local..local + 4], &0x0403_4B50_u32.to_le_bytes());
    let name_len = u16::from_le_bytes(bytes[local + 26..local + 28].try_into().unwrap()) as usize;
    let extra_len = u16::from_le_bytes(bytes[local + 28..local + 30].try_into().unwrap()) as usize;
    let start = local + 30 + name_len;
    bytes[start..start + extra_len].to_vec()
}

pub fn local_record_bytes(bytes: &[u8], name: &str) -> Vec<u8> {
    let records = central_records(bytes);
    let record = records
        .iter()
        .find(|record| record.name == name)
        .expect("central record");
    let (uncompressed, compressed, local_offset) = central_sizes_and_offset(bytes, record);
    let local = local_offset as usize;
    assert_eq!(&bytes[local..local + 4], &0x0403_4B50_u32.to_le_bytes());
    let version = u16::from_le_bytes(bytes[local + 4..local + 6].try_into().unwrap());
    let flags = u16::from_le_bytes(bytes[local + 6..local + 8].try_into().unwrap());
    let name_len = u16::from_le_bytes(bytes[local + 26..local + 28].try_into().unwrap()) as usize;
    let extra_len = u16::from_le_bytes(bytes[local + 28..local + 30].try_into().unwrap()) as usize;
    let data_start = local + 30 + name_len + extra_len;
    let data_end = data_start + compressed as usize;
    let record_end = if flags & 0x0008 != 0 {
        let zip64 =
            version >= 45 || compressed > u64::from(u32::MAX) || uncompressed > u64::from(u32::MAX);
        let signed =
            bytes.get(data_end..data_end + 4) == Some(0x0807_4B50_u32.to_le_bytes().as_slice());
        data_end + if zip64 { 4 } else { 0 } + if signed { 20 } else { 12 }
    } else {
        data_end
    };
    bytes[local..record_end].to_vec()
}

pub fn read_entry_bytes(bytes: &[u8], name: &str) -> Vec<u8> {
    let records = central_records(bytes);
    let record = records
        .iter()
        .find(|record| record.name == name)
        .expect("central record");
    let (_, compressed, local_offset) = central_sizes_and_offset(bytes, record);
    let local = local_offset as usize;
    let method = u16::from_le_bytes(bytes[local + 8..local + 10].try_into().unwrap());
    let name_len = u16::from_le_bytes(bytes[local + 26..local + 28].try_into().unwrap()) as usize;
    let extra_len = u16::from_le_bytes(bytes[local + 28..local + 30].try_into().unwrap()) as usize;
    let start = local + 30 + name_len + extra_len;
    let payload = &bytes[start..start + compressed as usize];
    match method {
        0 => payload.to_vec(),
        8 => {
            use std::io::Read;
            let mut decoder = flate2::read::DeflateDecoder::new(payload);
            let mut output = Vec::new();
            decoder.read_to_end(&mut output).unwrap();
            output
        }
        other => panic!("unexpected method {other}"),
    }
}

pub fn make_local_stored(name: &str, data: &[u8]) -> Vec<u8> {
    let mut record = Vec::new();
    record.extend_from_slice(&0x0403_4B50_u32.to_le_bytes());
    record.extend_from_slice(&20_u16.to_le_bytes());
    record.extend_from_slice(&0x0800_u16.to_le_bytes());
    record.extend_from_slice(&0_u16.to_le_bytes());
    record.extend_from_slice(&0_u16.to_le_bytes());
    record.extend_from_slice(&0_u16.to_le_bytes());
    record.extend_from_slice(&crc32(data).to_le_bytes());
    record.extend_from_slice(&(data.len() as u32).to_le_bytes());
    record.extend_from_slice(&(data.len() as u32).to_le_bytes());
    record.extend_from_slice(&(name.len() as u16).to_le_bytes());
    record.extend_from_slice(&0_u16.to_le_bytes());
    record.extend_from_slice(name.as_bytes());
    record.extend_from_slice(data);
    record
}

pub fn make_central_stored(name: &str, offset: u32, data: &[u8]) -> Vec<u8> {
    let mut record = Vec::new();
    record.extend_from_slice(&0x0201_4B50_u32.to_le_bytes());
    record.extend_from_slice(&20_u16.to_le_bytes());
    record.extend_from_slice(&20_u16.to_le_bytes());
    record.extend_from_slice(&0x0800_u16.to_le_bytes());
    record.extend_from_slice(&0_u16.to_le_bytes());
    record.extend_from_slice(&0_u16.to_le_bytes());
    record.extend_from_slice(&0_u16.to_le_bytes());
    record.extend_from_slice(&crc32(data).to_le_bytes());
    record.extend_from_slice(&(data.len() as u32).to_le_bytes());
    record.extend_from_slice(&(data.len() as u32).to_le_bytes());
    record.extend_from_slice(&(name.len() as u16).to_le_bytes());
    record.extend_from_slice(&0_u16.to_le_bytes());
    record.extend_from_slice(&0_u16.to_le_bytes());
    record.extend_from_slice(&0_u16.to_le_bytes());
    record.extend_from_slice(&0_u16.to_le_bytes());
    record.extend_from_slice(&0_u32.to_le_bytes());
    record.extend_from_slice(&offset.to_le_bytes());
    record.extend_from_slice(name.as_bytes());
    record
}

pub fn add_archive_eocd(
    mut archive: Vec<u8>,
    cd_offset: u32,
    cd_size: u32,
    entries: u16,
) -> Vec<u8> {
    archive.extend_from_slice(&0x0605_4B50_u32.to_le_bytes());
    archive.extend_from_slice(&0_u16.to_le_bytes());
    archive.extend_from_slice(&0_u16.to_le_bytes());
    archive.extend_from_slice(&entries.to_le_bytes());
    archive.extend_from_slice(&entries.to_le_bytes());
    archive.extend_from_slice(&cd_size.to_le_bytes());
    archive.extend_from_slice(&cd_offset.to_le_bytes());
    archive.extend_from_slice(&0_u16.to_le_bytes());
    archive
}
