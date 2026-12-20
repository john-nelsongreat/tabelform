use crate::cancel::{Cancellation, check_cancel};
use crate::error::{ErrorCode, Result, err};

#[derive(Clone, Debug)]
pub struct Limits {
    pub max_input_bytes: u64,
    pub max_output_bytes: u64,
    pub max_part_expanded_bytes: u64,
    pub max_total_expanded_bytes: u64,
    pub max_compression_ratio: u64,
    pub max_entries: usize,
    pub max_central_directory_bytes: u64,
    pub max_cell_text_chars: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_input_bytes: 50 * 1024 * 1024,
            max_output_bytes: 256 * 1024 * 1024,
            max_part_expanded_bytes: 50 * 1024 * 1024,
            max_total_expanded_bytes: 200 * 1024 * 1024,
            max_compression_ratio: 200,
            max_entries: 10_000,
            max_central_directory_bytes: 64 * 1024 * 1024,
            max_cell_text_chars: 32_767,
        }
    }
}

impl Limits {
    pub(crate) fn check_input(&self, len: usize, cancel: &dyn Cancellation) -> Result<()> {
        check_cancel(cancel)?;
        if len as u64 > self.max_input_bytes {
            return err(
                ErrorCode::InputTooLarge,
                format!(
                    "input is {len} bytes; limit is {} bytes",
                    self.max_input_bytes
                ),
            );
        }
        Ok(())
    }

    pub(crate) fn check_output(&self, len: u64) -> Result<()> {
        if len > self.max_output_bytes {
            return err(
                ErrorCode::OutputTooLarge,
                format!(
                    "output would be {len} bytes; hard cap is {} bytes",
                    self.max_output_bytes
                ),
            );
        }
        Ok(())
    }
}
