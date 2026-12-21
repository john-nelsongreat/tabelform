use std::env;
use std::path::Path;

fn run() -> Result<(), String> {
    let args: Vec<String> = env::args().collect();
    if args.len() != 6 || args[1] != "edit" {
        return Err("usage: b66-umya-probe edit INPUT.xlsx OUTPUT.xlsx SHEET CELL VALUE".to_owned());
    }

    let input = Path::new(&args[2]);
    let output = Path::new(&args[3]);
    let sheet_name = &args[4];
    let cell_address = &args[5];
    let value = args.get(6).map(String::as_str).unwrap_or("B66-UMYA-PROBE");

    let mut workbook = umya_spreadsheet::reader::xlsx::read(input)
        .map_err(|error| format!("read failed: {error:?}"))?;
    let sheet = workbook.sheet_by_name_mut(sheet_name)
        .ok_or_else(|| format!("worksheet not found: {sheet_name}"))?;
    sheet.cell_mut(cell_address).set_value(value);
    umya_spreadsheet::writer::xlsx::write(&workbook, output)
        .map_err(|error| format!("write failed: {error:?}"))?;
    Ok(())
}

fn main() {
    if let Err(error) = run() {
        eprintln!("{error}");
        std::process::exit(1);
    }
}
