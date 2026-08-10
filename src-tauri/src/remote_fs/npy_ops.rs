use std::io::Cursor;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::Arc;

use npyz::{DType, Deserialize, NpyFile, NpyHeader, Order, TypeChar};
use russh_sftp::client::SftpSession;

use crate::app::errors::CommandError;
use crate::remote_fs::russh_backend::{read_remote_byte_range, stat_path};
use crate::remote_fs::types::{
    RemoteByteRangeRequest, RemoteMetadata, RemoteNpyPreviewRequest, RemoteNpyPreviewResult,
};

const MAX_NPY_FILE_BYTES: u64 = 4 * 1024 * 1024 * 1024;
const MAX_NPY_HEADER_BYTES: u64 = 1024 * 1024;
const MAX_NPY_PAGE_BYTES: u64 = 1024 * 1024;
const MAX_NPY_RANK: usize = 8;
const MAX_NPY_DIMENSION: u64 = 100_000_000;
const MAX_NPY_ROWS: usize = 512;
const MAX_NPY_COLUMNS: usize = 256;

pub async fn read_npy_preview(
    sftp: &Arc<SftpSession>,
    request: RemoteNpyPreviewRequest,
) -> Result<RemoteNpyPreviewResult, CommandError> {
    let path = request.path.raw.clone();
    let metadata = stat_path(sftp, &path).await?;
    validate_snapshot(&path, &metadata, &request)?;

    let max_file_bytes = request.max_file_bytes.min(MAX_NPY_FILE_BYTES);
    let prefix = read_remote_byte_range(
        sftp,
        RemoteByteRangeRequest {
            path: request.path.clone(),
            offset: 0,
            max_bytes: MAX_NPY_HEADER_BYTES,
            expected_size: metadata.size,
            expected_mtime_ms: metadata.mtime_ms,
            max_file_bytes,
        },
    )
    .await?;
    let parsed = parse_npy_header(&prefix)?;
    validate_shape(parsed.header.shape())?;

    if parsed.header.uses_pickled_array() {
        return Err(npy_error(
            "Object arrays require pickle and are not supported",
        ));
    }
    let dtype = parsed.header.dtype();
    let scalar = match &dtype {
        DType::Plain(scalar) => scalar,
        DType::Array(_, _) | DType::Record(_) => {
            return Err(npy_error("Structured dtypes are not supported"));
        }
    };
    let item_size = u64::try_from(
        dtype
            .num_bytes()
            .ok_or_else(|| npy_error("The dtype has no fixed byte width"))?,
    )
    .map_err(|_| npy_error("The dtype byte width is too large"))?;
    validate_supported_dtype(scalar.type_char(), scalar.size_field())?;

    let shape = parsed.header.shape().to_vec();
    let total_elements = checked_element_count(&shape)?;
    let data_bytes = total_elements
        .checked_mul(item_size)
        .ok_or_else(|| npy_error("The array byte size overflows the safety budget"))?;
    let expected_end = parsed
        .data_offset
        .checked_add(data_bytes)
        .ok_or_else(|| npy_error("The array data offset is invalid"))?;
    if expected_end > metadata.size {
        return Err(npy_error("The file ends before the declared array data"));
    }

    let (total_rows, total_columns) = preview_dimensions(&shape)?;
    if parsed.header.order() == Order::Fortran && shape.len() > 1 {
        return Err(npy_error(
            "Fortran-order multidimensional arrays are not yet supported",
        ));
    }

    let start_row = request.start_row.min(total_rows);
    let requested_rows = request.max_rows.clamp(1, MAX_NPY_ROWS) as u64;
    let display_columns = total_columns.min(request.max_columns.clamp(1, MAX_NPY_COLUMNS) as u64);
    let row_bytes = total_columns
        .checked_mul(item_size)
        .ok_or_else(|| npy_error("The array row byte width is invalid"))?;
    if row_bytes > MAX_NPY_PAGE_BYTES {
        return Err(npy_error(
            "A single array row exceeds the 1 MiB preview page limit",
        ));
    }

    let remaining_rows = total_rows.saturating_sub(start_row);
    let rows_by_bytes = if row_bytes == 0 {
        requested_rows
    } else {
        (MAX_NPY_PAGE_BYTES / row_bytes).max(1)
    };
    let row_count = remaining_rows.min(requested_rows).min(rows_by_bytes);
    let page_bytes = row_count
        .checked_mul(row_bytes)
        .ok_or_else(|| npy_error("The requested array page is too large"))?;
    let page_offset = parsed
        .data_offset
        .checked_add(
            start_row
                .checked_mul(row_bytes)
                .ok_or_else(|| npy_error("The requested array row offset is invalid"))?,
        )
        .ok_or_else(|| npy_error("The requested array byte offset is invalid"))?;

    let values = if page_bytes == 0 {
        Vec::new()
    } else {
        let data = read_remote_byte_range(
            sftp,
            RemoteByteRangeRequest {
                path: request.path,
                offset: page_offset,
                max_bytes: page_bytes,
                expected_size: metadata.size,
                expected_mtime_ms: metadata.mtime_ms,
                max_file_bytes,
            },
        )
        .await?;
        let value_count = row_count
            .checked_mul(total_columns)
            .ok_or_else(|| npy_error("The requested array element count is invalid"))?;
        decode_values(&parsed.header_bytes, &data, &dtype, value_count)?
    };

    let rows = build_rows(values, row_count, total_columns, display_columns);
    let next_row = start_row.saturating_add(row_count);
    Ok(RemoteNpyPreviewResult {
        dtype: scalar.to_string(),
        shape,
        fortran_order: parsed.header.order() == Order::Fortran,
        data_offset: parsed.data_offset,
        columns: array_columns(shape_rank(&parsed.header), display_columns),
        rows,
        start_row,
        next_row,
        total_rows,
        total_columns,
        has_next: next_row < total_rows,
        truncated: display_columns < total_columns,
    })
}

struct ParsedNpyHeader {
    header: NpyHeader,
    data_offset: u64,
    header_bytes: Vec<u8>,
}

fn parse_npy_header(prefix: &[u8]) -> Result<ParsedNpyHeader, CommandError> {
    let data_offset = declared_data_offset(prefix)?;
    if data_offset > MAX_NPY_HEADER_BYTES {
        return Err(npy_error("The NPY header exceeds the 1 MiB safety limit"));
    }
    let data_offset_usize = usize::try_from(data_offset)
        .map_err(|_| npy_error("The NPY header offset is too large"))?;
    if data_offset_usize > prefix.len() {
        return Err(npy_error("The NPY header is truncated"));
    }
    let header_bytes = prefix[..data_offset_usize].to_vec();
    let parsed = catch_unwind(AssertUnwindSafe(|| {
        NpyHeader::from_reader(Cursor::new(&header_bytes))
    }))
    .map_err(|_| npy_error("The NPY header dimensions overflowed"))?
    .map_err(|error| npy_error(format!("Invalid NPY header: {error}")))?;

    Ok(ParsedNpyHeader {
        header: parsed,
        data_offset,
        header_bytes,
    })
}

fn declared_data_offset(prefix: &[u8]) -> Result<u64, CommandError> {
    if prefix.get(..6) != Some(b"\x93NUMPY") {
        return Err(npy_error("The file does not have an NPY signature"));
    }
    let major = *prefix
        .get(6)
        .ok_or_else(|| npy_error("The NPY version is missing"))?;
    match major {
        1 => {
            let bytes: [u8; 2] = prefix
                .get(8..10)
                .ok_or_else(|| npy_error("The NPY v1 header length is missing"))?
                .try_into()
                .expect("checked NPY v1 header length slice");
            Ok(10 + u64::from(u16::from_le_bytes(bytes)))
        }
        2 | 3 => {
            let bytes: [u8; 4] = prefix
                .get(8..12)
                .ok_or_else(|| npy_error("The NPY header length is missing"))?
                .try_into()
                .expect("checked NPY header length slice");
            Ok(12 + u64::from(u32::from_le_bytes(bytes)))
        }
        _ => Err(npy_error(format!("Unsupported NPY version {major}"))),
    }
}

fn validate_snapshot(
    path: &str,
    metadata: &RemoteMetadata,
    request: &RemoteNpyPreviewRequest,
) -> Result<(), CommandError> {
    let max_file_bytes = request.max_file_bytes.min(MAX_NPY_FILE_BYTES);
    if metadata.size > max_file_bytes {
        return Err(npy_error(format!(
            "{path} exceeds the {max_file_bytes}-byte NPY preview limit"
        )));
    }
    if metadata.size != request.expected_size
        || request
            .expected_mtime_ms
            .is_some_and(|mtime| metadata.mtime_ms != Some(mtime))
    {
        return Err(npy_error(format!(
            "{path} changed before its NPY preview could be read"
        )));
    }
    Ok(())
}

fn validate_shape(shape: &[u64]) -> Result<(), CommandError> {
    if shape.len() > MAX_NPY_RANK {
        return Err(npy_error(format!(
            "Array rank {} exceeds the supported rank of {MAX_NPY_RANK}",
            shape.len()
        )));
    }
    if shape.iter().any(|dimension| *dimension > MAX_NPY_DIMENSION) {
        return Err(npy_error("An array dimension exceeds the safety limit"));
    }
    checked_element_count(shape)?;
    Ok(())
}

fn checked_element_count(shape: &[u64]) -> Result<u64, CommandError> {
    shape.iter().try_fold(1u64, |count, dimension| {
        count
            .checked_mul(*dimension)
            .ok_or_else(|| npy_error("The array shape overflows the element count"))
    })
}

fn preview_dimensions(shape: &[u64]) -> Result<(u64, u64), CommandError> {
    match shape {
        [] => Ok((1, 1)),
        [rows] => Ok((*rows, 1)),
        [rows, columns] => Ok((*rows, *columns)),
        _ => Err(npy_error(
            "Array Preview currently supports scalar, 1D, and 2D arrays",
        )),
    }
}

fn validate_supported_dtype(type_char: TypeChar, size: u64) -> Result<(), CommandError> {
    let supported = match type_char {
        TypeChar::Bool => size == 1,
        TypeChar::Int | TypeChar::Uint => matches!(size, 1 | 2 | 4 | 8),
        TypeChar::Float => matches!(size, 2 | 4 | 8),
        TypeChar::Complex => matches!(size, 8 | 16),
        _ => false,
    };
    if supported {
        Ok(())
    } else {
        Err(npy_error("The NPY dtype is not supported by Array Preview"))
    }
}

fn decode_values(
    header_bytes: &[u8],
    data: &[u8],
    dtype: &DType,
    value_count: u64,
) -> Result<Vec<String>, CommandError> {
    let scalar = match dtype {
        DType::Plain(scalar) => scalar,
        _ => return Err(npy_error("Structured dtypes are not supported")),
    };
    match (scalar.type_char(), scalar.size_field()) {
        (TypeChar::Bool, 1) => {
            decode_typed::<bool, _>(header_bytes, data, value_count, |v| v.to_string())
        }
        (TypeChar::Int, 1) => {
            decode_typed::<i8, _>(header_bytes, data, value_count, |v| v.to_string())
        }
        (TypeChar::Int, 2) => {
            decode_typed::<i16, _>(header_bytes, data, value_count, |v| v.to_string())
        }
        (TypeChar::Int, 4) => {
            decode_typed::<i32, _>(header_bytes, data, value_count, |v| v.to_string())
        }
        (TypeChar::Int, 8) => {
            decode_typed::<i64, _>(header_bytes, data, value_count, |v| v.to_string())
        }
        (TypeChar::Uint, 1) => {
            decode_typed::<u8, _>(header_bytes, data, value_count, |v| v.to_string())
        }
        (TypeChar::Uint, 2) => {
            decode_typed::<u16, _>(header_bytes, data, value_count, |v| v.to_string())
        }
        (TypeChar::Uint, 4) => {
            decode_typed::<u32, _>(header_bytes, data, value_count, |v| v.to_string())
        }
        (TypeChar::Uint, 8) => {
            decode_typed::<u64, _>(header_bytes, data, value_count, |v| v.to_string())
        }
        (TypeChar::Float, 2) => {
            decode_typed::<npyz::half::f16, _>(header_bytes, data, value_count, |v| {
                v.to_f32().to_string()
            })
        }
        (TypeChar::Float, 4) => {
            decode_typed::<f32, _>(header_bytes, data, value_count, |v| v.to_string())
        }
        (TypeChar::Float, 8) => {
            decode_typed::<f64, _>(header_bytes, data, value_count, |v| v.to_string())
        }
        (TypeChar::Complex, 8) => {
            decode_typed::<npyz::num_complex::Complex32, _>(header_bytes, data, value_count, |v| {
                format_complex(v.re, v.im)
            })
        }
        (TypeChar::Complex, 16) => {
            decode_typed::<npyz::num_complex::Complex64, _>(header_bytes, data, value_count, |v| {
                format_complex(v.re, v.im)
            })
        }
        _ => Err(npy_error("The NPY dtype is not supported by Array Preview")),
    }
}

fn decode_typed<T, F>(
    header_bytes: &[u8],
    data: &[u8],
    value_count: u64,
    format_value: F,
) -> Result<Vec<String>, CommandError>
where
    T: Deserialize,
    F: Fn(T) -> String,
{
    let mut payload = Vec::with_capacity(header_bytes.len().saturating_add(data.len()));
    payload.extend_from_slice(header_bytes);
    payload.extend_from_slice(data);
    let file = NpyFile::new(Cursor::new(payload))
        .map_err(|error| npy_error(format!("Could not reopen the NPY page: {error}")))?;
    let reader = file
        .data::<T>()
        .map_err(|error| npy_error(format!("The NPY dtype could not be decoded: {error}")))?;
    let count = usize::try_from(value_count)
        .map_err(|_| npy_error("The requested element count is too large"))?;
    let values = reader
        .take(count)
        .map(|value| {
            value
                .map(&format_value)
                .map_err(|error| npy_error(format!("The NPY data is truncated: {error}")))
        })
        .collect::<Result<Vec<_>, _>>()?;
    if values.len() != count {
        return Err(npy_error(
            "The NPY data page ended before all values were read",
        ));
    }
    Ok(values)
}

fn build_rows(
    values: Vec<String>,
    row_count: u64,
    total_columns: u64,
    display_columns: u64,
) -> Vec<Vec<String>> {
    let row_count = usize::try_from(row_count).unwrap_or(0);
    let total_columns = usize::try_from(total_columns).unwrap_or(0);
    let display_columns = usize::try_from(display_columns).unwrap_or(0);
    if total_columns == 0 {
        return vec![Vec::new(); row_count];
    }
    values
        .chunks(total_columns)
        .take(row_count)
        .map(|row| row.iter().take(display_columns).cloned().collect())
        .collect()
}

fn array_columns(rank: usize, count: u64) -> Vec<String> {
    if rank < 2 {
        return (count > 0)
            .then(|| "Value".to_string())
            .into_iter()
            .collect();
    }
    (0..count).map(|index| index.to_string()).collect()
}

fn shape_rank(header: &NpyHeader) -> usize {
    header.shape().len()
}

fn format_complex<T>(real: T, imaginary: T) -> String
where
    T: std::fmt::Display + PartialOrd + Default,
{
    if imaginary < T::default() {
        format!("{real}{imaginary}i")
    } else {
        format!("{real}+{imaginary}i")
    }
}

fn npy_error(message: impl Into<String>) -> CommandError {
    CommandError::RemoteFs {
        message: format!("NPY preview failed: {}", message.into()),
    }
}

#[cfg(test)]
mod tests {
    use std::mem::size_of;

    use npyz::WriterBuilder;

    use super::{
        build_rows, checked_element_count, declared_data_offset, decode_values, parse_npy_header,
        validate_shape,
    };

    fn npy_bytes<T: npyz::AutoSerialize + npyz::Serialize>(shape: &[u64], values: &[T]) -> Vec<u8> {
        let mut bytes = Vec::new();
        let mut writer = npyz::WriteOptions::new()
            .default_dtype()
            .shape(shape)
            .writer(&mut bytes)
            .begin_nd()
            .unwrap();
        writer.extend(values.iter()).unwrap();
        writer.finish().unwrap();
        bytes
    }

    #[test]
    fn parses_npy_header_with_npyz() {
        let bytes = npy_bytes(&[2, 2], &[1.0f32, 2.0, 3.0, 4.0]);
        let parsed = parse_npy_header(&bytes).unwrap();
        assert_eq!(parsed.header.shape(), &[2, 2]);
        assert_eq!(parsed.data_offset, declared_data_offset(&bytes).unwrap());
        assert_eq!(parsed.header.dtype().descr(), "'<f4'");
    }

    #[test]
    fn rejects_invalid_signatures_and_shape_overflow() {
        assert!(declared_data_offset(b"not-npy").is_err());
        assert!(checked_element_count(&[u64::MAX, 2]).is_err());
        assert!(validate_shape(&[100_000_001]).is_err());
    }

    #[test]
    fn builds_bounded_display_rows() {
        let rows = build_rows(
            vec!["1".into(), "2".into(), "3".into(), "4".into()],
            2,
            2,
            1,
        );
        assert_eq!(rows, vec![vec!["1"], vec!["3"]]);
    }

    #[test]
    fn decodes_a_page_from_the_middle_of_an_array() {
        let bytes = npy_bytes(&[2, 2], &[1.0f32, 2.0, 3.0, 4.0]);
        let parsed = parse_npy_header(&bytes).unwrap();
        let page_start = usize::try_from(parsed.data_offset).unwrap() + 2 * size_of::<f32>();
        let page_end = page_start + 2 * size_of::<f32>();

        let values = decode_values(
            &parsed.header_bytes,
            &bytes[page_start..page_end],
            &parsed.header.dtype(),
            2,
        )
        .unwrap();

        assert_eq!(values, vec!["3", "4"]);
    }
}
