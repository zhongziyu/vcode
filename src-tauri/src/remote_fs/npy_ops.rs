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
const MAX_NPY_SPARSE_ROWS: u64 = 64;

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

    let selection = build_selection(&shape, parsed.header.order(), &request)?;
    let total_rows = selection.total_rows;
    let total_columns = selection.total_columns;
    let start_row = request.start_row.min(total_rows);
    let requested_rows = request.max_rows.clamp(1, MAX_NPY_ROWS) as u64;
    let display_columns = total_columns.min(request.max_columns.clamp(1, MAX_NPY_COLUMNS) as u64);
    let row_span_elements = selection
        .column_stride
        .checked_mul(display_columns.saturating_sub(1))
        .and_then(|span| span.checked_add(1))
        .ok_or_else(|| npy_error("The selected array columns are too far apart"))?;
    let row_span_bytes = row_span_elements
        .checked_mul(item_size)
        .ok_or_else(|| npy_error("The selected array row byte width is invalid"))?;
    if row_span_bytes > MAX_NPY_PAGE_BYTES {
        return Err(npy_error(
            "The selected array columns are too sparse for a 1 MiB preview page",
        ));
    }

    let remaining_rows = total_rows.saturating_sub(start_row);
    let row_count = fit_row_count(
        remaining_rows.min(requested_rows),
        start_row,
        &selection,
        display_columns,
        item_size,
    )?;
    let values = read_selected_values(
        sftp,
        &request,
        &parsed,
        &dtype,
        &selection,
        start_row,
        row_count,
        display_columns,
        item_size,
        metadata.size,
        max_file_bytes,
    )
    .await?;

    let rows = build_rows(values, row_count, display_columns, display_columns);
    let next_row = start_row.saturating_add(row_count);
    Ok(RemoteNpyPreviewResult {
        dtype: scalar.to_string(),
        shape,
        fortran_order: parsed.header.order() == Order::Fortran,
        data_offset: parsed.data_offset,
        row_axis: selection.row_axis,
        column_axis: selection.column_axis,
        fixed_indices: selection.fixed_indices,
        columns: array_columns(selection.column_axis, display_columns),
        rows,
        start_row,
        next_row,
        total_rows,
        total_columns,
        has_next: next_row < total_rows,
        truncated: display_columns < total_columns,
    })
}

struct ArraySelection {
    row_axis: usize,
    column_axis: Option<usize>,
    fixed_indices: Vec<u64>,
    base_element: u64,
    row_stride: u64,
    column_stride: u64,
    total_rows: u64,
    total_columns: u64,
}

fn build_selection(
    shape: &[u64],
    order: Order,
    request: &RemoteNpyPreviewRequest,
) -> Result<ArraySelection, CommandError> {
    let rank = shape.len();
    let row_axis = if rank == 0 { 0 } else { request.row_axis };
    if rank > 0 && row_axis >= rank {
        return Err(npy_error("The selected row dimension is out of bounds"));
    }

    let column_axis = match rank {
        0 | 1 => None,
        _ => Some(
            request
                .column_axis
                .unwrap_or(if row_axis == 0 { 1 } else { 0 }),
        ),
    };
    if let Some(axis) = column_axis {
        if axis >= rank || axis == row_axis {
            return Err(npy_error("The selected array dimensions must be distinct"));
        }
    }

    let mut fixed_indices = if request.fixed_indices.is_empty() {
        vec![0; rank]
    } else {
        if request.fixed_indices.len() != rank {
            return Err(npy_error("Fixed indices must match the array rank"));
        }
        request.fixed_indices.clone()
    };
    for (axis, (&index, &dimension)) in fixed_indices.iter().zip(shape.iter()).enumerate() {
        if dimension > 0 && index >= dimension {
            return Err(npy_error(format!(
                "Fixed index {index} is out of bounds for dimension {axis}"
            )));
        }
    }
    if rank > 0 {
        fixed_indices[row_axis] = 0;
    }
    if let Some(axis) = column_axis {
        fixed_indices[axis] = 0;
    }

    let strides = element_strides(shape, order)?;
    let base_element =
        fixed_indices
            .iter()
            .zip(strides.iter())
            .try_fold(0u64, |base, (index, stride)| {
                base.checked_add(index.checked_mul(*stride).ok_or_else(|| {
                    npy_error("The selected array offset overflows the element count")
                })?)
                .ok_or_else(|| npy_error("The selected array offset overflows the element count"))
            })?;

    Ok(ArraySelection {
        row_axis,
        column_axis,
        fixed_indices,
        base_element,
        row_stride: if rank == 0 { 0 } else { strides[row_axis] },
        column_stride: column_axis.map_or(0, |axis| strides[axis]),
        total_rows: if rank == 0 { 1 } else { shape[row_axis] },
        total_columns: column_axis.map_or(1, |axis| shape[axis]),
    })
}

fn element_strides(shape: &[u64], order: Order) -> Result<Vec<u64>, CommandError> {
    let mut strides = vec![1u64; shape.len()];
    match order {
        Order::C => {
            for axis in (0..shape.len().saturating_sub(1)).rev() {
                strides[axis] = strides[axis + 1]
                    .checked_mul(shape[axis + 1])
                    .ok_or_else(|| npy_error("The array stride overflows the safety budget"))?;
            }
        }
        Order::Fortran => {
            for axis in 1..shape.len() {
                strides[axis] = strides[axis - 1]
                    .checked_mul(shape[axis - 1])
                    .ok_or_else(|| npy_error("The array stride overflows the safety budget"))?;
            }
        }
    }
    Ok(strides)
}

fn fit_row_count(
    requested_rows: u64,
    start_row: u64,
    selection: &ArraySelection,
    display_columns: u64,
    item_size: u64,
) -> Result<u64, CommandError> {
    if requested_rows == 0 || display_columns == 0 {
        return Ok(requested_rows);
    }
    if page_span_bytes(
        start_row,
        requested_rows,
        selection,
        display_columns,
        item_size,
    )? <= MAX_NPY_PAGE_BYTES
    {
        return Ok(requested_rows);
    }
    let row_span = row_span_bytes(selection, display_columns, item_size)?;
    if row_span > MAX_NPY_PAGE_BYTES {
        return Err(npy_error(
            "The selected array columns are too sparse for a 1 MiB preview page",
        ));
    }
    Ok(requested_rows
        .min(MAX_NPY_SPARSE_ROWS)
        .min((MAX_NPY_PAGE_BYTES / row_span).max(1)))
}

fn row_span_bytes(
    selection: &ArraySelection,
    display_columns: u64,
    item_size: u64,
) -> Result<u64, CommandError> {
    selection
        .column_stride
        .checked_mul(display_columns.saturating_sub(1))
        .and_then(|span| span.checked_add(1))
        .and_then(|span| span.checked_mul(item_size))
        .ok_or_else(|| npy_error("The selected array row byte width is invalid"))
}

fn page_span_bytes(
    start_row: u64,
    row_count: u64,
    selection: &ArraySelection,
    display_columns: u64,
    item_size: u64,
) -> Result<u64, CommandError> {
    if row_count == 0 || display_columns == 0 {
        return Ok(0);
    }
    let last_element = selection
        .base_element
        .checked_add(
            start_row
                .checked_mul(selection.row_stride)
                .ok_or_else(|| npy_error("The selected array row offset is invalid"))?,
        )
        .and_then(|base| base.checked_add((row_count - 1).checked_mul(selection.row_stride)?))
        .and_then(|base| {
            base.checked_add((display_columns - 1).checked_mul(selection.column_stride)?)
        })
        .ok_or_else(|| npy_error("The selected array page offset is invalid"))?;
    let first_element = selection
        .base_element
        .checked_add(
            start_row
                .checked_mul(selection.row_stride)
                .ok_or_else(|| npy_error("The selected array row offset is invalid"))?,
        )
        .ok_or_else(|| npy_error("The selected array page offset is invalid"))?;
    last_element
        .checked_sub(first_element)
        .and_then(|span| span.checked_add(1))
        .and_then(|span| span.checked_mul(item_size))
        .ok_or_else(|| npy_error("The selected array page byte span is invalid"))
}

async fn read_selected_values(
    sftp: &Arc<SftpSession>,
    request: &RemoteNpyPreviewRequest,
    parsed: &ParsedNpyHeader,
    dtype: &DType,
    selection: &ArraySelection,
    start_row: u64,
    row_count: u64,
    display_columns: u64,
    item_size: u64,
    expected_size: u64,
    max_file_bytes: u64,
) -> Result<Vec<String>, CommandError> {
    if row_count == 0 || display_columns == 0 {
        return Ok(Vec::new());
    }
    let page_bytes = page_span_bytes(start_row, row_count, selection, display_columns, item_size)?;
    let first_offset = parsed
        .data_offset
        .checked_add(
            selection
                .base_element
                .checked_add(
                    start_row
                        .checked_mul(selection.row_stride)
                        .ok_or_else(|| npy_error("The selected array row offset is invalid"))?,
                )
                .and_then(|element| element.checked_mul(item_size))
                .ok_or_else(|| npy_error("The selected array byte offset is invalid"))?,
        )
        .ok_or_else(|| npy_error("The selected array byte offset is invalid"))?;

    if page_bytes <= MAX_NPY_PAGE_BYTES {
        let data = read_remote_byte_range(
            sftp,
            RemoteByteRangeRequest {
                path: request.path.clone(),
                offset: first_offset,
                max_bytes: page_bytes,
                expected_size,
                expected_mtime_ms: request.expected_mtime_ms,
                max_file_bytes,
            },
        )
        .await?;
        let values = decode_values(&parsed.header_bytes, &data, dtype, page_bytes / item_size)?;
        return select_values(
            values,
            row_count,
            display_columns,
            selection,
            first_offset,
            parsed.data_offset,
            item_size,
        );
    }

    let row_bytes = row_span_bytes(selection, display_columns, item_size)?;
    if row_bytes > MAX_NPY_PAGE_BYTES {
        return Err(npy_error(
            "The selected array columns are too sparse for a 1 MiB preview page",
        ));
    }
    let mut output = Vec::new();
    for row in 0..row_count {
        let row_element = selection
            .base_element
            .checked_add(
                (start_row + row)
                    .checked_mul(selection.row_stride)
                    .ok_or_else(|| npy_error("The selected array row offset is invalid"))?,
            )
            .ok_or_else(|| npy_error("The selected array row offset is invalid"))?;
        let row_offset = parsed
            .data_offset
            .checked_add(
                row_element
                    .checked_mul(item_size)
                    .ok_or_else(|| npy_error("The selected array byte offset is invalid"))?,
            )
            .ok_or_else(|| npy_error("The selected array byte offset is invalid"))?;
        let data = read_remote_byte_range(
            sftp,
            RemoteByteRangeRequest {
                path: request.path.clone(),
                offset: row_offset,
                max_bytes: row_bytes,
                expected_size,
                expected_mtime_ms: request.expected_mtime_ms,
                max_file_bytes,
            },
        )
        .await?;
        let values = decode_values(&parsed.header_bytes, &data, dtype, row_bytes / item_size)?;
        output.extend(select_row_values(
            values,
            display_columns,
            selection.column_stride,
        )?);
    }
    Ok(output)
}

fn select_values(
    values: Vec<String>,
    row_count: u64,
    display_columns: u64,
    selection: &ArraySelection,
    first_offset: u64,
    data_offset: u64,
    item_size: u64,
) -> Result<Vec<String>, CommandError> {
    let first_element = first_offset
        .checked_sub(data_offset)
        .and_then(|bytes| bytes.checked_div(item_size))
        .ok_or_else(|| npy_error("The selected array page alignment is invalid"))?;
    let span_elements = u64::try_from(values.len())
        .map_err(|_| npy_error("The selected array page is too large"))?;
    let mut output = Vec::with_capacity((row_count * display_columns) as usize);
    for row in 0..row_count {
        for column in 0..display_columns {
            let relative = row
                .checked_mul(selection.row_stride)
                .and_then(|offset| offset.checked_add(column * selection.column_stride))
                .ok_or_else(|| npy_error("The selected array index is invalid"))?;
            let index = first_element
                .checked_add(relative)
                .and_then(|absolute| absolute.checked_sub(first_element))
                .ok_or_else(|| npy_error("The selected array index is invalid"))?;
            if index >= span_elements {
                return Err(npy_error(
                    "The selected array page did not contain all values",
                ));
            }
            output.push(values[index as usize].clone());
        }
    }
    Ok(output)
}

fn select_row_values(
    values: Vec<String>,
    display_columns: u64,
    column_stride: u64,
) -> Result<Vec<String>, CommandError> {
    let mut output = Vec::with_capacity(display_columns as usize);
    for column in 0..display_columns {
        let index = column
            .checked_mul(column_stride)
            .ok_or_else(|| npy_error("The selected array index is invalid"))?;
        let value = values
            .get(index as usize)
            .ok_or_else(|| npy_error("The selected array row did not contain all values"))?;
        output.push(value.clone());
    }
    Ok(output)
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

fn array_columns(column_axis: Option<usize>, count: u64) -> Vec<String> {
    if column_axis.is_none() {
        return (count > 0)
            .then(|| "Value".to_string())
            .into_iter()
            .collect();
    }
    (0..count).map(|index| index.to_string()).collect()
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

    use npyz::{Order, WriterBuilder};

    use crate::remote_fs::types::{RemoteNpyPreviewRequest, RemotePath};

    use super::{
        build_rows, build_selection, checked_element_count, declared_data_offset, decode_values,
        element_strides, parse_npy_header, select_values, validate_shape,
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

    #[test]
    fn builds_c_and_fortran_high_dimensional_selections() {
        let request = RemoteNpyPreviewRequest {
            path: RemotePath {
                raw: "/work/a.npy".into(),
            },
            expected_size: 1,
            expected_mtime_ms: None,
            max_file_bytes: 1,
            row_axis: 0,
            column_axis: Some(2),
            fixed_indices: vec![0, 1, 0],
            start_row: 0,
            max_rows: 8,
            max_columns: 8,
        };
        let c = build_selection(&[2, 3, 4], Order::C, &request).unwrap();
        assert_eq!(c.row_stride, 12);
        assert_eq!(c.column_stride, 1);
        assert_eq!(c.base_element, 4);
        assert_eq!(c.total_rows, 2);
        assert_eq!(c.total_columns, 4);

        let fortran = build_selection(&[2, 3, 4], Order::Fortran, &request).unwrap();
        assert_eq!(fortran.row_stride, 1);
        assert_eq!(fortran.column_stride, 6);
        assert_eq!(fortran.base_element, 2);
        assert_eq!(
            element_strides(&[2, 3, 4], Order::Fortran).unwrap(),
            vec![1, 2, 6]
        );

        let c_values = (4..20).map(|value| value.to_string()).collect();
        assert_eq!(
            select_values(c_values, 2, 4, &c, 4 * 4, 0, 1).unwrap(),
            vec!["4", "5", "6", "7", "16", "17", "18", "19"]
        );
        let fortran_values = (2..22).map(|value| value.to_string()).collect();
        assert_eq!(
            select_values(fortran_values, 2, 4, &fortran, 2 * 4, 0, 1).unwrap(),
            vec!["2", "8", "14", "20", "3", "9", "15", "21"]
        );
    }
}
