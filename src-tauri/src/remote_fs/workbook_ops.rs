use std::io::{BufReader, Cursor, Read};

use calamine::{open_workbook_from_rs, Data, DataType, Reader, Xls, Xlsx};
use quick_xml::events::Event;
use quick_xml::Reader as XmlReader;
use zip::read::ZipArchive;

use crate::app::errors::CommandError;
use crate::remote_fs::types::{RemoteWorkbookPreviewRequest, RemoteWorkbookPreviewResult};

const MAX_ZIP_ENTRIES: usize = 4_096;
const MAX_ZIP_ENTRY_BYTES: u64 = 64 * 1024 * 1024;
const MAX_ZIP_EXPANDED_BYTES: u64 = 256 * 1024 * 1024;
const MAX_WORKSHEET_ROWS: u32 = 200_000;
const MAX_WORKSHEET_COLUMNS: u32 = 4_096;
const MAX_WORKSHEET_CELLS: u64 = 2_000_000;
const MAX_PREVIEW_ROWS: usize = 512;
const MAX_PREVIEW_COLUMNS: usize = 128;

pub fn parse_workbook_preview(
    bytes: Vec<u8>,
    request: RemoteWorkbookPreviewRequest,
    extension: &str,
) -> Result<RemoteWorkbookPreviewResult, CommandError> {
    match extension {
        "xls" => {
            let workbook =
                open_workbook_from_rs::<Xls<Cursor<Vec<u8>>>, Cursor<Vec<u8>>>(Cursor::new(bytes))
                    .map_err(|error| workbook_error(format!("{error:?}")))?;
            read_workbook_page(workbook, request)
        }
        "xlsx" => {
            validate_xlsx_container(&bytes).map_err(workbook_error)?;
            let workbook =
                open_workbook_from_rs::<Xlsx<Cursor<Vec<u8>>>, Cursor<Vec<u8>>>(Cursor::new(bytes))
                    .map_err(|error| workbook_error(format!("{error:?}")))?;
            read_workbook_page(workbook, request)
        }
        _ => Err(workbook_error(
            "Only .xls and .xlsx workbooks are supported",
        )),
    }
}

fn read_workbook_page<R>(
    mut workbook: R,
    request: RemoteWorkbookPreviewRequest,
) -> Result<RemoteWorkbookPreviewResult, CommandError>
where
    R: Reader<Cursor<Vec<u8>>>,
    R::Error: std::fmt::Debug,
{
    let sheet_names = workbook.sheet_names().to_owned();
    if sheet_names.is_empty() {
        return Err(workbook_error("The workbook has no worksheets"));
    }

    let sheet_index = request.sheet_index.min(sheet_names.len() - 1);
    let sheet_name = sheet_names[sheet_index].clone();
    let range: calamine::Range<Data> = workbook
        .worksheet_range(&sheet_name)
        .map_err(|error| workbook_error(format!("{error:?}")))?;
    let (total_rows, total_columns) = range.get_size();
    validate_range_dimensions(total_rows, total_columns).map_err(workbook_error)?;
    let max_columns = request.max_columns.clamp(1, MAX_PREVIEW_COLUMNS);
    let start_row = request.start_row.min(total_rows);
    let max_rows = request.max_rows.clamp(1, MAX_PREVIEW_ROWS);
    let row_offset = range.start().map(|(row, _)| row as usize).unwrap_or(0);
    let relative_start = start_row.saturating_sub(row_offset);
    let columns = (0..total_columns.min(max_columns))
        .map(column_name)
        .collect::<Vec<_>>();
    let rows = range
        .rows()
        .skip(relative_start)
        .take(max_rows)
        .map(|row| {
            (0..total_columns.min(max_columns))
                .map(|column| row.get(column).map(cell_to_text).unwrap_or_default())
                .collect::<Vec<_>>()
        })
        .collect::<Vec<_>>();
    let next_row = start_row.saturating_add(rows.len());

    Ok(RemoteWorkbookPreviewResult {
        sheet_names,
        sheet_index,
        sheet_name,
        columns,
        rows,
        start_row,
        next_row,
        total_rows,
        total_columns,
        has_next: next_row < total_rows,
        truncated: total_columns > max_columns,
    })
}

fn validate_range_dimensions(rows: usize, columns: usize) -> Result<(), String> {
    if rows > MAX_WORKSHEET_ROWS as usize || columns > MAX_WORKSHEET_COLUMNS as usize {
        return Err("The worksheet dimensions exceed the safety limit".to_string());
    }
    if (rows as u64)
        .checked_mul(columns as u64)
        .unwrap_or(u64::MAX)
        > MAX_WORKSHEET_CELLS
    {
        return Err("The worksheet cell range exceeds the safety limit".to_string());
    }
    Ok(())
}

fn validate_xlsx_container(bytes: &[u8]) -> Result<(), String> {
    let mut archive = ZipArchive::new(Cursor::new(bytes)).map_err(|error| error.to_string())?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err("The workbook has too many archive entries".to_string());
    }

    let mut expanded_bytes = 0u64;
    for index in 0..archive.len() {
        let mut file = archive.by_index(index).map_err(|error| error.to_string())?;
        let size = file.size();
        if size > MAX_ZIP_ENTRY_BYTES {
            return Err("A workbook archive entry is too large".to_string());
        }
        expanded_bytes = expanded_bytes
            .checked_add(size)
            .ok_or_else(|| "The workbook archive size is invalid".to_string())?;
        if expanded_bytes > MAX_ZIP_EXPANDED_BYTES {
            return Err("The workbook expands beyond the safety limit".to_string());
        }

        if file.name().starts_with("xl/worksheets/") && file.name().ends_with(".xml") {
            validate_worksheet_xml(&mut file)?;
        }
    }
    Ok(())
}

fn validate_worksheet_xml<R: Read>(reader: R) -> Result<(), String> {
    let mut xml = XmlReader::from_reader(BufReader::new(reader));
    xml.config_mut().trim_text(false);
    let decoder = xml.decoder();
    let mut buffer = Vec::new();
    let mut bounds: Option<(u32, u32, u32, u32)> = None;

    loop {
        match xml.read_event_into(&mut buffer) {
            Ok(Event::Start(element)) | Ok(Event::Empty(element))
                if element.name().as_ref() == b"c" =>
            {
                for attribute in element.attributes().with_checks(false) {
                    let attribute = attribute.map_err(|error| error.to_string())?;
                    if attribute.key.as_ref() != b"r" {
                        continue;
                    }
                    let reference = attribute
                        .decode_and_unescape_value(decoder)
                        .map_err(|error| error.to_string())?;
                    let (row, column) = parse_cell_reference(reference.as_bytes())?;
                    if row >= MAX_WORKSHEET_ROWS || column >= MAX_WORKSHEET_COLUMNS {
                        return Err("The worksheet dimensions exceed the safety limit".to_string());
                    }
                    bounds = Some(match bounds {
                        Some((min_row, max_row, min_column, max_column)) => (
                            min_row.min(row),
                            max_row.max(row),
                            min_column.min(column),
                            max_column.max(column),
                        ),
                        None => (row, row, column, column),
                    });
                    if let Some((min_row, max_row, min_column, max_column)) = bounds {
                        let height = u64::from(max_row - min_row + 1);
                        let width = u64::from(max_column - min_column + 1);
                        if height.checked_mul(width).unwrap_or(u64::MAX) > MAX_WORKSHEET_CELLS {
                            return Err(
                                "The worksheet cell range exceeds the safety limit".to_string()
                            );
                        }
                    }
                    break;
                }
            }
            Ok(Event::Eof) => break,
            Err(error) => return Err(error.to_string()),
            _ => {}
        }
        buffer.clear();
    }
    Ok(())
}

fn parse_cell_reference(reference: &[u8]) -> Result<(u32, u32), String> {
    let mut column = 0u32;
    let mut index = 0;
    while let Some(byte) = reference.get(index) {
        if !byte.is_ascii_alphabetic() {
            break;
        }
        column = column
            .checked_mul(26)
            .and_then(|value| value.checked_add(u32::from(byte.to_ascii_uppercase() - b'A' + 1)))
            .ok_or_else(|| "The worksheet cell reference is invalid".to_string())?;
        index += 1;
    }
    if index == 0 || index == reference.len() {
        return Err("The worksheet cell reference is invalid".to_string());
    }
    let row = std::str::from_utf8(&reference[index..])
        .map_err(|_| "The worksheet cell reference is invalid".to_string())?
        .parse::<u32>()
        .map_err(|_| "The worksheet cell reference is invalid".to_string())?;
    if row == 0 || column == 0 {
        return Err("The worksheet cell reference is invalid".to_string());
    }
    Ok((row - 1, column - 1))
}

fn column_name(index: usize) -> String {
    let mut value = index + 1;
    let mut name = String::new();
    while value > 0 {
        let remainder = (value - 1) % 26;
        name.insert(0, char::from(b'A' + remainder as u8));
        value = (value - 1) / 26;
    }
    name
}

fn cell_to_text(cell: &Data) -> String {
    match cell {
        Data::Empty => String::new(),
        Data::Bool(value) => value.to_string(),
        Data::DateTime(value) => value.to_string(),
        Data::DateTimeIso(value) | Data::DurationIso(value) => value.clone(),
        Data::Error(value) => value.to_string(),
        _ => cell.as_string().unwrap_or_default(),
    }
}

fn workbook_error(message: impl Into<String>) -> CommandError {
    CommandError::RemoteFs {
        message: format!("Workbook preview failed: {}", message.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::{
        column_name, parse_cell_reference, validate_range_dimensions, validate_worksheet_xml,
    };

    #[test]
    fn parses_excel_cell_references() {
        assert_eq!(parse_cell_reference(b"A1"), Ok((0, 0)));
        assert_eq!(parse_cell_reference(b"C12"), Ok((11, 2)));
        assert_eq!(parse_cell_reference(b"XFD1048576"), Ok((1_048_575, 16_383)));
    }

    #[test]
    fn rejects_invalid_excel_cell_references() {
        assert!(parse_cell_reference(b"A0").is_err());
        assert!(parse_cell_reference(b"1A").is_err());
        assert!(parse_cell_reference(b"A").is_err());
    }

    #[test]
    fn builds_column_names() {
        assert_eq!(column_name(0), "A");
        assert_eq!(column_name(25), "Z");
        assert_eq!(column_name(26), "AA");
        assert_eq!(column_name(701), "ZZ");
    }

    #[test]
    fn validates_worksheet_cell_bounds_before_range_allocation() {
        assert!(validate_worksheet_xml(
            &br#"<worksheet><sheetData><row><c r="A1"/></row></sheetData></worksheet>"#[..],
        )
        .is_ok());
        assert!(validate_worksheet_xml(
            &br#"<worksheet><sheetData><row><c r="A200001"/></row></sheetData></worksheet>"#[..],
        )
        .is_err());
        assert!(validate_worksheet_xml(
            &br#"<worksheet><sheetData><row><c r="XFD1"/></row></sheetData></worksheet>"#[..],
        )
        .is_err());
    }

    #[test]
    fn validates_legacy_workbook_dimensions() {
        assert!(validate_range_dimensions(100, 20).is_ok());
        assert!(validate_range_dimensions(200_001, 1).is_err());
        assert!(validate_range_dimensions(2_001, 1_001).is_err());
    }
}
