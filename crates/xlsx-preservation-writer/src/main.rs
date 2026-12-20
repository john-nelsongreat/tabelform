use std::path::PathBuf;
use std::process::ExitCode;

use tabelform_xlsx_preservation_writer::{
    CellValue, EditRequest, ErrorCode, Limits, NeverCancelled, edit_workbook_cell_file,
    inspect_workbook_file,
};

const USAGE: &str = "usage:
  tabelform-preservation-writer inspect <input.xlsx>
  tabelform-preservation-writer edit <input.xlsx> <output.xlsx> --sheet <name> --cell <ref> [--type text|number|boolean|blank] [--value <value>]

Existing-workbook write-back is isolated from production and disabled in the application.";

fn main() -> ExitCode {
    match run() {
        Ok(output) => {
            println!("{output}");
            ExitCode::SUCCESS
        }
        Err(error) => {
            let code = error.code().as_str();
            let message = error.message().replace('"', "\\\"");
            println!("{{\"ok\":false,\"code\":\"{code}\",\"message\":\"{message}\"}}");
            ExitCode::from(1)
        }
    }
}

fn run() -> tabelform_xlsx_preservation_writer::Result<String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(command) = args.first().map(String::as_str) else {
        return Err(usage_error(USAGE));
    };
    match command {
        "inspect" => {
            if args.len() != 2 {
                return Err(usage_error(USAGE));
            }
            let limits = Limits::default();
            let summary =
                inspect_workbook_file(PathBuf::from(&args[1]).as_path(), &limits, &NeverCancelled)?;
            Ok(summary.to_json())
        }
        "edit" => {
            if args.len() < 4 {
                return Err(usage_error(USAGE));
            }
            let source = PathBuf::from(&args[1]);
            let output = PathBuf::from(&args[2]);
            let mut sheet: Option<String> = None;
            let mut cell: Option<String> = None;
            let mut value_type: Option<String> = None;
            let mut value: Option<String> = None;
            let mut index = 3_usize;
            while index < args.len() {
                let flag = args[index].as_str();
                let next = args
                    .get(index + 1)
                    .cloned()
                    .ok_or_else(|| usage_error(USAGE))?;
                match flag {
                    "--sheet" => sheet = Some(next),
                    "--cell" => cell = Some(next),
                    "--type" => value_type = Some(next),
                    "--value" => value = Some(next),
                    _ => return Err(usage_error(USAGE)),
                }
                index += 2;
            }
            let sheet = sheet.ok_or_else(|| usage_error(USAGE))?;
            let cell = cell.ok_or_else(|| usage_error(USAGE))?;
            let value_type = value_type.unwrap_or_else(|| "text".to_owned());
            let value = match value_type.as_str() {
                "blank" | "empty" => value.unwrap_or_default(),
                _ => value.ok_or_else(|| usage_error(USAGE))?,
            };
            let parsed = CellValue::parse(&value_type, &value)?;
            let request = EditRequest::new(sheet, cell, parsed);
            let limits = Limits::default();
            let report =
                edit_workbook_cell_file(&source, &output, &request, &limits, &NeverCancelled)?;
            Ok(report.to_json())
        }
        "--help" | "-h" | "help" => Ok(format!(
            "{{\"ok\":true,\"usage\":\"{}\"}}",
            USAGE.replace('\n', "\\n").replace('"', "\\\"")
        )),
        _ => Err(usage_error(USAGE)),
    }
}

fn usage_error(message: &str) -> tabelform_xlsx_preservation_writer::PreservationError {
    tabelform_xlsx_preservation_writer::PreservationError::new(ErrorCode::InvalidArgument, message)
}
