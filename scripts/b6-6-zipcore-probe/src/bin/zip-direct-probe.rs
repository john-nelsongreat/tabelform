use std::env;
use std::fs;
use std::io::Cursor;
use zip::ZipArchive;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = env::args().nth(1).ok_or("usage: zip-direct-probe <archive.zip>")?;
    let bytes = fs::read(path)?;
    let mut archive = ZipArchive::new(Cursor::new(bytes))?;
    archive.validate_header_consistency()?;
    let mut names = Vec::with_capacity(archive.len());
    for index in 0..archive.len() {
        let file = archive.by_index(index)?;
        names.push(file.name()?.into_owned());
    }
    println!(
        "{{\"status\":\"pass\",\"entries\":{},\"names\":{:?}}}",
        archive.len(),
        names
    );
    Ok(())
}
