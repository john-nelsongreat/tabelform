use std::{env, fs, process};

fn main() {
    let path = env::args().nth(1).unwrap_or_else(|| {
        eprintln!("usage: tabelform-opc-preflight FILE.xlsx");
        process::exit(64);
    });
    let bytes = fs::read(&path).unwrap_or_else(|error| {
        eprintln!("cannot read {path}: {error}");
        process::exit(66);
    });
    match tabelform_opc_preflight::validate(&bytes) {
        Ok((parts, expanded)) => println!(
            "{{\"valid\":true,\"parts\":{parts},\"expandedBytes\":{expanded}}}"
        ),
        Err(error) => {
            eprintln!("{{\"valid\":false,\"error\":{}}}", serde_escape(&error));
            process::exit(2);
        }
    }
}

fn serde_escape(value: &str) -> String {
    format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\""))
}
