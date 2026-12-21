use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum ErrorCode {
    Cancelled,
    InputTooLarge,
    OutputTooLarge,
    InvalidArgument,
    ZipSyntax,
    Zip64,
    ExtraField,
    UnicodePathMismatch,
    DuplicateEntry,
    UnsafePath,
    LocalCentralMismatch,
    Overlap,
    UnsupportedCompression,
    Encryption,
    CrcMismatch,
    SizeMismatch,
    LimitExceeded,
    XmlSyntax,
    UnsupportedWorksheet,
    FormulaCell,
    SharedStringCell,
    MergedCell,
    PivotDependency,
    OpcValidation,
    ReopenValidation,
    Staging,
    Io,
}

impl ErrorCode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Cancelled => "cancelled",
            Self::InputTooLarge => "input-too-large",
            Self::OutputTooLarge => "output-too-large",
            Self::InvalidArgument => "invalid-argument",
            Self::ZipSyntax => "zip-syntax",
            Self::Zip64 => "zip64",
            Self::ExtraField => "extra-field",
            Self::UnicodePathMismatch => "unicode-path-mismatch",
            Self::DuplicateEntry => "duplicate-entry",
            Self::UnsafePath => "unsafe-path",
            Self::LocalCentralMismatch => "local-central-mismatch",
            Self::Overlap => "overlap",
            Self::UnsupportedCompression => "unsupported-compression",
            Self::Encryption => "encryption",
            Self::CrcMismatch => "crc-mismatch",
            Self::SizeMismatch => "size-mismatch",
            Self::LimitExceeded => "limit-exceeded",
            Self::XmlSyntax => "xml-syntax",
            Self::UnsupportedWorksheet => "unsupported-worksheet",
            Self::FormulaCell => "formula-cell",
            Self::SharedStringCell => "shared-string-cell",
            Self::MergedCell => "merged-cell",
            Self::PivotDependency => "pivot-dependency",
            Self::OpcValidation => "opc-validation",
            Self::ReopenValidation => "reopen-validation",
            Self::Staging => "staging",
            Self::Io => "io",
        }
    }
}

impl fmt::Display for ErrorCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PreservationError {
    code: ErrorCode,
    message: String,
}

impl PreservationError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    pub fn code(&self) -> ErrorCode {
        self.code
    }

    pub fn message(&self) -> &str {
        &self.message
    }

    pub fn is_cancelled(&self) -> bool {
        self.code == ErrorCode::Cancelled
    }
}

impl fmt::Display for PreservationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for PreservationError {}

impl From<std::io::Error> for PreservationError {
    fn from(error: std::io::Error) -> Self {
        Self::new(ErrorCode::Io, error.to_string())
    }
}

pub type Result<T> = std::result::Result<T, PreservationError>;

pub(crate) fn err<T>(code: ErrorCode, message: impl Into<String>) -> Result<T> {
    Err(PreservationError::new(code, message))
}
