use std::collections::HashMap;
use std::io::Read;
use std::sync::Arc;

use flate2::read::DeflateDecoder;
use russh_sftp::client::SftpSession;

use crate::app::errors::CommandError;
use crate::remote_fs::russh_backend::{read_remote_byte_range, read_remote_file_window, stat_path};
use crate::remote_fs::torch_pickle::parse_pickle_tree;
use crate::remote_fs::types::{
    RemoteByteRangeRequest, RemoteMetadata, RemotePath, RemoteTorchPreviewRequest,
    RemoteTorchPreviewResult, RemoteTorchTensorPreviewRequest, RemoteTorchTensorPreviewResult,
};

pub(crate) const MAX_TORCH_FILE_BYTES: u64 = 1024 * 1024 * 1024 * 1024;
const MAX_PREFIX_BYTES: u64 = 64 * 1024;
const MAX_ZIP_TAIL_BYTES: u64 = 1024 * 1024;
const MAX_CENTRAL_DIRECTORY_BYTES: u64 = 16 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES: u64 = 10_000;
const MAX_ENTRY_NAME_BYTES: usize = 4096;
const ZIP_RANGE_BYTES: u64 = 1024 * 1024;
const MAX_PICKLE_COMPRESSED_BYTES: u64 = 64 * 1024 * 1024;
const MAX_PICKLE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_TENSOR_PAGE_BYTES: u64 = 1024 * 1024;
const MAX_TENSOR_ROWS: u64 = 512;
const MAX_TENSOR_COLUMNS: u64 = 256;
const MAX_TENSOR_RANK: usize = 32;

const ZIP_LOCAL_HEADER: &[u8; 4] = b"PK\x03\x04";
const ZIP_CENTRAL_HEADER: &[u8; 4] = b"PK\x01\x02";
const ZIP_END_OF_CENTRAL_DIRECTORY: &[u8; 4] = b"PK\x05\x06";
const ZIP64_END_OF_CENTRAL_DIRECTORY: &[u8; 4] = b"PK\x06\x06";
const ZIP64_END_OF_CENTRAL_DIRECTORY_LOCATOR: &[u8; 4] = b"PK\x06\x07";

pub struct TorchPreviewLoad {
    pub result: RemoteTorchPreviewResult,
    pub snapshot: Option<TorchPreviewSnapshot>,
}

pub struct TorchPreviewSnapshot {
    path: String,
    expected_size: u64,
    expected_mtime_ms: i64,
    directory: ZipDirectory,
    value_nodes: Vec<crate::remote_fs::types::RemoteTorchValueNode>,
    storage_data_offsets: tokio::sync::RwLock<HashMap<String, u64>>,
}

impl TorchPreviewSnapshot {
    pub fn matches(&self, path: &str, expected_size: u64, expected_mtime_ms: Option<i64>) -> bool {
        self.path == path
            && self.expected_size == expected_size
            && expected_mtime_ms == Some(self.expected_mtime_ms)
    }

    #[cfg(test)]
    pub(crate) fn for_test(path: &str, expected_size: u64, expected_mtime_ms: i64) -> Self {
        Self {
            path: path.to_string(),
            expected_size,
            expected_mtime_ms,
            directory: ZipDirectory {
                storage_count: 0,
                storage_bytes: 0,
                has_data_pickle: true,
                archive_root: None,
                pickle_member: None,
                storage_members: HashMap::new(),
                truncated: false,
            },
            value_nodes: Vec::new(),
            storage_data_offsets: tokio::sync::RwLock::new(HashMap::new()),
        }
    }
}

pub async fn read_torch_preview(
    sftp: &Arc<SftpSession>,
    request: RemoteTorchPreviewRequest,
) -> Result<TorchPreviewLoad, CommandError> {
    let path = request.path.raw.clone();
    let metadata = stat_path(sftp, &path).await?;
    validate_snapshot(&path, &metadata, &request)?;
    let max_file_bytes = request.max_file_bytes.min(MAX_TORCH_FILE_BYTES);

    let prefix = read_range(
        sftp,
        &request.path,
        0,
        metadata.size.min(MAX_PREFIX_BYTES),
        &metadata,
        max_file_bytes,
    )
    .await?;

    if prefix.starts_with(ZIP_LOCAL_HEADER)
        || prefix.starts_with(ZIP_END_OF_CENTRAL_DIRECTORY)
        || prefix.starts_with(ZIP_CENTRAL_HEADER)
    {
        let directory = read_zip_directory(sftp, &request, &metadata, max_file_bytes).await?;
        let value_result = if let Some(member) = directory.pickle_member.as_ref() {
            match read_zip_member(sftp, &request.path, member, &metadata, max_file_bytes).await {
                Ok(data) => match parse_pickle_tree(&data) {
                    Ok(tree) => (tree.nodes, tree.truncated, None),
                    Err(error) => (
                        Vec::new(),
                        false,
                        Some(format!("Safe dictionary parser: {error}")),
                    ),
                },
                Err(error) => (Vec::new(), false, Some(error.to_string())),
            }
        } else {
            (Vec::new(), false, None)
        };
        let snapshot = request.expected_mtime_ms.and_then(|expected_mtime_ms| {
            (directory.has_data_pickle && value_result.2.is_none()).then(|| TorchPreviewSnapshot {
                path: path.clone(),
                expected_size: request.expected_size,
                expected_mtime_ms,
                directory: directory.clone(),
                value_nodes: value_result.0.clone(),
                storage_data_offsets: tokio::sync::RwLock::new(HashMap::new()),
            })
        });
        return Ok(TorchPreviewLoad {
            result: summarize_zip(metadata.size, directory, value_result),
            snapshot,
        });
    }

    if is_pickle_prefix(&prefix) {
        return Ok(TorchPreviewLoad {
            result: RemoteTorchPreviewResult {
                format: "legacyPickle".to_string(),
                file_size: metadata.size,
                archive_root: None,
                storage_count: 0,
                storage_bytes: 0,
                has_data_pickle: false,
                value_nodes: Vec::new(),
                value_truncated: false,
                value_error: Some(
                    "Legacy pickle dictionary parsing is not enabled in this version".to_string(),
                ),
                truncated: false,
                message:
                    "Legacy PyTorch serialization uses pickle and is not deserialized by vcode"
                        .to_string(),
            },
            snapshot: None,
        });
    }

    Ok(TorchPreviewLoad {
        result: RemoteTorchPreviewResult {
            format: "unknown".to_string(),
            file_size: metadata.size,
            archive_root: None,
            storage_count: 0,
            storage_bytes: 0,
            has_data_pickle: false,
            value_nodes: Vec::new(),
            value_truncated: false,
            value_error: Some("No supported PyTorch dictionary was found".to_string()),
            truncated: false,
            message:
                "The file is not a recognized PyTorch ZIP archive or legacy pickle serialization"
                    .to_string(),
        },
        snapshot: None,
    })
}

pub async fn read_torch_tensor_preview(
    sftp: &Arc<SftpSession>,
    request: RemoteTorchTensorPreviewRequest,
    snapshot: &TorchPreviewSnapshot,
) -> Result<RemoteTorchTensorPreviewResult, CommandError> {
    let path = request.path.raw.clone();
    let metadata = stat_path(sftp, &path).await?;
    let preview_request = RemoteTorchPreviewRequest {
        path: request.path.clone(),
        expected_size: request.expected_size,
        expected_mtime_ms: request.expected_mtime_ms,
        max_file_bytes: MAX_TORCH_FILE_BYTES,
    };
    validate_snapshot(&path, &metadata, &preview_request)?;
    if !snapshot.matches(
        &request.path.raw,
        request.expected_size,
        request.expected_mtime_ms,
    ) {
        return Err(torch_error(
            "cached checkpoint snapshot does not match the request",
        ));
    }
    let node = snapshot
        .value_nodes
        .iter()
        .find(|node| node.id == request.node_id && node.kind == "tensor")
        .ok_or_else(|| torch_error("the selected tensor node is not available"))?;
    let dtype = node
        .dtype
        .as_deref()
        .ok_or_else(|| torch_error("the selected tensor dtype is missing"))?;
    let storage_key = node
        .storage_key
        .as_deref()
        .ok_or_else(|| torch_error("the selected tensor storage key is missing"))?;
    let storage_size = node
        .storage_size
        .ok_or_else(|| torch_error("the selected tensor storage size is missing"))?;
    let storage_offset = node
        .storage_offset
        .ok_or_else(|| torch_error("the selected tensor storage offset is missing"))?;
    let member = snapshot
        .directory
        .storage_members
        .get(storage_key)
        .ok_or_else(|| torch_error("the selected tensor storage member was not found"))?;
    if member.compression_method != 0 {
        return Err(torch_error(
            "compressed tensor storages do not support range preview",
        ));
    }
    if member.compressed_size != member.uncompressed_size {
        return Err(torch_error(
            "uncompressed tensor storage has inconsistent ZIP sizes",
        ));
    }

    let item_size = torch_dtype_size(dtype)?;
    let expected_storage_bytes = storage_size
        .checked_mul(item_size)
        .ok_or_else(|| torch_error("tensor storage byte size overflowed"))?;
    if member.uncompressed_size < expected_storage_bytes {
        return Err(torch_error(
            "tensor storage is shorter than data.pkl declares",
        ));
    }
    let selection = build_tensor_selection(
        &node.shape,
        &node.stride,
        storage_offset,
        &request,
        storage_size,
    )?;
    let page = tensor_page_plan(&selection, &request, item_size)?;
    let bytes = if page.byte_count == 0 {
        Vec::new()
    } else {
        let cached_data_offset = snapshot
            .storage_data_offsets
            .read()
            .await
            .get(storage_key)
            .copied();
        let storage_data_offset = if let Some(offset) = cached_data_offset {
            offset
        } else {
            let local_header = read_snapshot_window(
                sftp,
                &request.path,
                member.local_header_offset,
                30,
                &metadata,
            )
            .await?;
            let offset = zip_member_data_offset_from_header(member, &metadata, &local_header)?;
            snapshot
                .storage_data_offsets
                .write()
                .await
                .insert(storage_key.to_string(), offset);
            offset
        };
        read_snapshot_window(
            sftp,
            &request.path,
            storage_data_offset
                .checked_add(
                    page.first_element
                        .checked_mul(item_size)
                        .ok_or_else(|| torch_error("tensor page byte offset overflowed"))?,
                )
                .ok_or_else(|| torch_error("tensor page byte offset overflowed"))?,
            page.byte_count,
            &metadata,
        )
        .await?
    };
    let current_metadata = stat_path(sftp, &path).await?;
    validate_snapshot(&path, &current_metadata, &preview_request)?;
    let rows = decode_tensor_page(&bytes, dtype, &selection, &page, item_size)?;
    Ok(RemoteTorchTensorPreviewResult {
        node_id: request.node_id,
        dtype: dtype.to_string(),
        shape: node.shape.clone(),
        row_axis: selection.row_axis,
        column_axis: selection.column_axis,
        fixed_indices: selection.fixed_indices,
        columns: (0..page.column_count)
            .map(|column| column.to_string())
            .collect(),
        rows,
        start_row: page.start_row,
        next_row: page.start_row + page.row_count,
        total_rows: selection.total_rows,
        total_columns: selection.total_columns,
        has_next: page.start_row + page.row_count < selection.total_rows,
        truncated: page.column_count < selection.total_columns,
    })
}

#[derive(Debug)]
struct ZipDirectoryLocation {
    offset: u64,
    size: u64,
    entries: u64,
}

#[derive(Debug, Clone)]
struct ZipDirectory {
    storage_count: u64,
    storage_bytes: u64,
    has_data_pickle: bool,
    archive_root: Option<String>,
    pickle_member: Option<ZipMember>,
    storage_members: HashMap<String, ZipMember>,
    truncated: bool,
}

#[derive(Debug, Clone)]
struct ZipMember {
    compression_method: u16,
    compressed_size: u64,
    uncompressed_size: u64,
    local_header_offset: u64,
}

async fn read_zip_directory(
    sftp: &Arc<SftpSession>,
    request: &RemoteTorchPreviewRequest,
    metadata: &RemoteMetadata,
    max_file_bytes: u64,
) -> Result<ZipDirectory, CommandError> {
    let tail_size = metadata.size.min(MAX_ZIP_TAIL_BYTES);
    let tail_offset = metadata.size.saturating_sub(tail_size);
    let tail = read_range(
        sftp,
        &request.path,
        tail_offset,
        tail_size,
        metadata,
        max_file_bytes,
    )
    .await?;
    let location = locate_central_directory(
        sftp,
        &request.path,
        metadata,
        max_file_bytes,
        &tail,
        tail_offset,
    )
    .await?;
    if location.size > MAX_CENTRAL_DIRECTORY_BYTES {
        return Err(torch_error(
            "The ZIP central directory exceeds the 16 MiB safety limit",
        ));
    }
    if location
        .offset
        .checked_add(location.size)
        .is_none_or(|end| end > metadata.size)
    {
        return Err(torch_error("The ZIP central directory is outside the file"));
    }

    let central_directory = read_range_chunked(
        sftp,
        &request.path,
        location.offset,
        location.size,
        metadata,
        max_file_bytes,
    )
    .await?;
    parse_central_directory(&central_directory, location.entries)
}

async fn locate_central_directory(
    sftp: &Arc<SftpSession>,
    path: &RemotePath,
    metadata: &RemoteMetadata,
    max_file_bytes: u64,
    tail: &[u8],
    tail_offset: u64,
) -> Result<ZipDirectoryLocation, CommandError> {
    let eocd_relative = find_end_of_central_directory(tail)
        .ok_or_else(|| torch_error("The ZIP end-of-central-directory record is missing"))?;
    let eocd = &tail[eocd_relative..];
    if eocd.len() < 22 {
        return Err(torch_error(
            "The ZIP end-of-central-directory record is truncated",
        ));
    }
    if read_u16(eocd, 4)? != 0 || read_u16(eocd, 6)? != 0 {
        return Err(torch_error("Multi-disk ZIP archives are not supported"));
    }
    let entries_on_disk = read_u16(eocd, 8)? as u64;
    let entries = read_u16(eocd, 10)? as u64;
    let size = read_u32(eocd, 12)? as u64;
    let offset = read_u32(eocd, 16)? as u64;
    if entries_on_disk != entries {
        return Err(torch_error("Multi-disk ZIP archives are not supported"));
    }
    if entries == u16::MAX as u64 || size == u32::MAX as u64 || offset == u32::MAX as u64 {
        return locate_zip64_central_directory(
            sftp,
            path,
            metadata,
            max_file_bytes,
            tail,
            tail_offset,
            eocd_relative,
        )
        .await;
    }
    Ok(ZipDirectoryLocation {
        offset,
        size,
        entries,
    })
}

async fn locate_zip64_central_directory(
    sftp: &Arc<SftpSession>,
    path: &RemotePath,
    metadata: &RemoteMetadata,
    max_file_bytes: u64,
    tail: &[u8],
    tail_offset: u64,
    eocd_relative: usize,
) -> Result<ZipDirectoryLocation, CommandError> {
    let locator_relative = find_last_signature(
        &tail[..eocd_relative],
        ZIP64_END_OF_CENTRAL_DIRECTORY_LOCATOR,
    )
    .ok_or_else(|| torch_error("The ZIP64 locator is missing"))?;
    let locator = &tail[locator_relative..];
    if locator.len() < 20 {
        return Err(torch_error("The ZIP64 locator is truncated"));
    }
    if read_u32(locator, 4)? != 0 {
        return Err(torch_error("Multi-disk ZIP64 archives are not supported"));
    }
    let zip64_offset = read_u64(locator, 8)?;
    let zip64_size = 56u64;
    let zip64 = if zip64_offset >= tail_offset
        && zip64_offset
            .checked_add(zip64_size)
            .is_some_and(|end| end <= metadata.size)
    {
        let start = usize::try_from(zip64_offset - tail_offset)
            .map_err(|_| torch_error("The ZIP64 offset is too large"))?;
        let end = start + usize::try_from(zip64_size).unwrap();
        if end <= tail.len() {
            tail[start..end].to_vec()
        } else {
            read_range(
                sftp,
                path,
                zip64_offset,
                zip64_size,
                metadata,
                max_file_bytes,
            )
            .await?
        }
    } else {
        read_range(
            sftp,
            path,
            zip64_offset,
            zip64_size,
            metadata,
            max_file_bytes,
        )
        .await?
    };
    if zip64.len() < 56 || &zip64[..4] != ZIP64_END_OF_CENTRAL_DIRECTORY {
        return Err(torch_error(
            "The ZIP64 end-of-central-directory record is invalid",
        ));
    }
    if read_u64(&zip64, 16)? != 0 {
        return Err(torch_error("Multi-disk ZIP64 archives are not supported"));
    }
    Ok(ZipDirectoryLocation {
        entries: read_u64(&zip64, 32)?,
        size: read_u64(&zip64, 40)?,
        offset: read_u64(&zip64, 48)?,
    })
}

fn parse_central_directory(
    data: &[u8],
    declared_entries: u64,
) -> Result<ZipDirectory, CommandError> {
    let mut cursor = 0usize;
    let mut storage_count = 0u64;
    let mut storage_bytes = 0u64;
    let mut has_data_pickle = false;
    let mut archive_root = None;
    let mut pickle_member = None;
    let mut storage_members = HashMap::new();
    let entry_limit = declared_entries.min(MAX_ARCHIVE_ENTRIES);
    let mut parsed_entries = 0u64;
    while cursor < data.len() && parsed_entries < entry_limit {
        if data.len() - cursor < 46 || &data[cursor..cursor + 4] != ZIP_CENTRAL_HEADER {
            return Err(torch_error("The ZIP central directory entry is invalid"));
        }
        let name_len = read_u16(data, cursor + 28)? as usize;
        let extra_len = read_u16(data, cursor + 30)? as usize;
        let comment_len = read_u16(data, cursor + 32)? as usize;
        if name_len > MAX_ENTRY_NAME_BYTES {
            return Err(torch_error("A ZIP entry name exceeds the safety limit"));
        }
        let name_start = cursor + 46;
        let record_len = 46usize
            .checked_add(name_len)
            .and_then(|len| len.checked_add(extra_len))
            .and_then(|len| len.checked_add(comment_len))
            .ok_or_else(|| torch_error("The ZIP entry length overflows"))?;
        if record_len > data.len() - cursor {
            return Err(torch_error("The ZIP central directory is truncated"));
        }
        let name = sanitize_archive_name(&data[name_start..name_start + name_len]);
        let extra_start = name_start + name_len;
        let extra = &data[extra_start..extra_start + extra_len];
        let mut compressed_size = read_u32(data, cursor + 20)? as u64;
        let mut uncompressed_size = read_u32(data, cursor + 24)? as u64;
        let mut local_header_offset = read_u32(data, cursor + 42)? as u64;
        if compressed_size == u32::MAX as u64
            || uncompressed_size == u32::MAX as u64
            || local_header_offset == u32::MAX as u64
        {
            let (zip64_compressed, zip64_uncompressed, zip64_offset) = parse_zip64_values(
                extra,
                compressed_size == u32::MAX as u64,
                uncompressed_size == u32::MAX as u64,
                local_header_offset == u32::MAX as u64,
            )?;
            if let Some(value) = zip64_compressed {
                compressed_size = value;
            }
            if let Some(value) = zip64_uncompressed {
                uncompressed_size = value;
            }
            if let Some(value) = zip64_offset {
                local_header_offset = value;
            }
        }
        let compression_method = read_u16(data, cursor + 10)?;
        let kind = archive_entry_kind(&name);
        if kind == "storage" {
            storage_count = storage_count.saturating_add(1);
            storage_bytes = storage_bytes
                .checked_add(uncompressed_size)
                .ok_or_else(|| torch_error("PyTorch storage bytes overflow"))?;
            if let Some(key) = storage_key_for_entry(&name) {
                let previous = storage_members.insert(
                    key.to_string(),
                    ZipMember {
                        compression_method,
                        compressed_size,
                        uncompressed_size,
                        local_header_offset,
                    },
                );
                if previous.is_some() {
                    return Err(torch_error(
                        "duplicate tensor storage keys are not supported",
                    ));
                }
            }
        }
        if kind == "metadata" && is_data_pickle(&name) {
            if pickle_member.is_some() {
                return Err(torch_error("duplicate data.pkl entries are not supported"));
            }
            has_data_pickle = true;
            pickle_member = Some(ZipMember {
                compression_method,
                compressed_size,
                uncompressed_size,
                local_header_offset,
            });
        }
        if archive_root.is_none() {
            archive_root = archive_root_for_entry(&name);
        }
        parsed_entries += 1;
        cursor += record_len;
    }
    Ok(ZipDirectory {
        storage_count,
        storage_bytes,
        has_data_pickle,
        archive_root,
        pickle_member,
        storage_members,
        truncated: declared_entries > MAX_ARCHIVE_ENTRIES || parsed_entries < declared_entries,
    })
}

fn parse_zip64_values(
    extra: &[u8],
    needs_compressed: bool,
    needs_uncompressed: bool,
    needs_offset: bool,
) -> Result<(Option<u64>, Option<u64>, Option<u64>), CommandError> {
    let mut cursor = 0usize;
    while cursor + 4 <= extra.len() {
        let field_id = read_u16(extra, cursor)?;
        let field_len = read_u16(extra, cursor + 2)? as usize;
        let field_start = cursor + 4;
        if field_start + field_len > extra.len() {
            return Err(torch_error("The ZIP extra field is truncated"));
        }
        if field_id == 0x0001 {
            let field = &extra[field_start..field_start + field_len];
            let mut offset = 0usize;
            let uncompressed = if needs_uncompressed {
                let value = read_u64(field, offset)?;
                offset += 8;
                Some(value)
            } else {
                None
            };
            let compressed = if needs_compressed {
                let value = read_u64(field, offset)?;
                offset += 8;
                Some(value)
            } else {
                None
            };
            let local_offset = if needs_offset {
                Some(read_u64(field, offset)?)
            } else {
                None
            };
            return Ok((compressed, uncompressed, local_offset));
        }
        cursor = field_start + field_len;
    }
    Err(torch_error("The ZIP64 size extra field is missing"))
}

fn summarize_zip(
    file_size: u64,
    directory: ZipDirectory,
    value_result: (
        Vec<crate::remote_fs::types::RemoteTorchValueNode>,
        bool,
        Option<String>,
    ),
) -> RemoteTorchPreviewResult {
    let is_torch = directory.has_data_pickle;
    RemoteTorchPreviewResult {
        format: if is_torch { "torchZip" } else { "zip" }.to_string(),
        file_size,
        archive_root: directory.archive_root,
        storage_count: directory.storage_count,
        storage_bytes: directory.storage_bytes,
        has_data_pickle: directory.has_data_pickle,
        value_nodes: value_result.0,
        value_truncated: value_result.1,
        value_error: value_result.2,
        truncated: directory.truncated,
        message: if is_torch {
            "PyTorch dictionary parsed without executing pickle callables".to_string()
        } else {
            "ZIP archive detected, but its PyTorch tensor metadata was not recognized".to_string()
        },
    }
}

fn archive_entry_kind(name: &str) -> &'static str {
    if is_data_pickle(name) || name.ends_with("/version") || name.ends_with("/byteorder") {
        "metadata"
    } else if name.split('/').any(|part| part == "data") {
        "storage"
    } else {
        "other"
    }
}

fn is_data_pickle(name: &str) -> bool {
    name == "data.pkl" || name.ends_with("/data.pkl")
}

fn storage_key_for_entry(name: &str) -> Option<&str> {
    let (_, key) = name.rsplit_once("/data/")?;
    (!key.is_empty() && !key.contains('/')).then_some(key)
}

fn is_pickle_prefix(data: &[u8]) -> bool {
    matches!(data, [0x80, protocol, ..] if *protocol <= 5)
}

fn archive_root_for_entry(name: &str) -> Option<String> {
    name.split_once('/')
        .map(|(root, _)| root)
        .filter(|root| !root.is_empty())
        .map(str::to_string)
}

fn sanitize_archive_name(data: &[u8]) -> String {
    String::from_utf8_lossy(data)
        .chars()
        .map(|character| {
            if character.is_control() {
                '\u{fffd}'
            } else {
                character
            }
        })
        .collect()
}

fn find_last_signature(data: &[u8], signature: &[u8; 4]) -> Option<usize> {
    data.windows(signature.len())
        .rposition(|window| window == signature)
}

fn find_end_of_central_directory(data: &[u8]) -> Option<usize> {
    data.windows(ZIP_END_OF_CENTRAL_DIRECTORY.len())
        .enumerate()
        .rev()
        .find_map(|(offset, signature)| {
            if signature != ZIP_END_OF_CENTRAL_DIRECTORY || data.len().saturating_sub(offset) < 22 {
                return None;
            }
            let comment_length =
                u16::from_le_bytes([data[offset + 20], data[offset + 21]]) as usize;
            (offset.checked_add(22 + comment_length) == Some(data.len())).then_some(offset)
        })
}

#[derive(Debug)]
struct TensorSelection {
    row_axis: usize,
    column_axis: Option<usize>,
    fixed_indices: Vec<u64>,
    base_element: u64,
    row_stride: u64,
    column_stride: u64,
    total_rows: u64,
    total_columns: u64,
}

struct TensorPagePlan {
    start_row: u64,
    row_count: u64,
    column_count: u64,
    first_element: u64,
    byte_count: u64,
}

fn build_tensor_selection(
    shape: &[u64],
    strides: &[u64],
    storage_offset: u64,
    request: &RemoteTorchTensorPreviewRequest,
    storage_size: u64,
) -> Result<TensorSelection, CommandError> {
    if shape.len() > MAX_TENSOR_RANK || shape.len() != strides.len() {
        return Err(torch_error("tensor rank or stride metadata is invalid"));
    }
    let rank = shape.len();
    let row_axis = if rank == 0 { 0 } else { request.row_axis };
    if rank > 0 && row_axis >= rank {
        return Err(torch_error("selected tensor row axis is out of bounds"));
    }
    let column_axis = match rank {
        0 | 1 => None,
        _ => Some(
            request
                .column_axis
                .unwrap_or(if row_axis == 0 { 1 } else { 0 }),
        ),
    };
    if column_axis.is_some_and(|axis| axis >= rank || axis == row_axis) {
        return Err(torch_error("selected tensor axes must be distinct"));
    }
    let mut fixed_indices = if request.fixed_indices.is_empty() {
        vec![0; rank]
    } else if request.fixed_indices.len() == rank {
        request.fixed_indices.clone()
    } else {
        return Err(torch_error("fixed indices must match the tensor rank"));
    };
    for (axis, (&index, &dimension)) in fixed_indices.iter().zip(shape).enumerate() {
        if dimension > 0 && index >= dimension {
            return Err(torch_error(format!(
                "fixed index {index} is out of bounds for tensor axis {axis}"
            )));
        }
    }
    if rank > 0 {
        fixed_indices[row_axis] = 0;
    }
    if let Some(axis) = column_axis {
        fixed_indices[axis] = 0;
    }
    let base_element = fixed_indices
        .iter()
        .zip(strides)
        .try_fold(storage_offset, |base, (index, stride)| {
            base.checked_add(index.checked_mul(*stride)?)
        })
        .ok_or_else(|| torch_error("tensor selection offset overflowed"))?;
    if !shape.contains(&0) {
        let last_element = shape
            .iter()
            .zip(strides)
            .try_fold(storage_offset, |last, (dimension, stride)| {
                last.checked_add(dimension.saturating_sub(1).checked_mul(*stride)?)
            })
            .ok_or_else(|| torch_error("tensor layout exceeds the storage range"))?;
        if last_element >= storage_size {
            return Err(torch_error(
                "tensor layout exceeds the declared storage size",
            ));
        }
    } else if storage_offset > storage_size {
        return Err(torch_error(
            "empty tensor offset exceeds the declared storage size",
        ));
    }
    Ok(TensorSelection {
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

fn tensor_page_plan(
    selection: &TensorSelection,
    request: &RemoteTorchTensorPreviewRequest,
    item_size: u64,
) -> Result<TensorPagePlan, CommandError> {
    if request.start_row > selection.total_rows {
        return Err(torch_error("tensor page starts past the selected axis"));
    }
    let column_count = selection
        .total_columns
        .min(request.max_columns.max(1) as u64)
        .min(MAX_TENSOR_COLUMNS);
    let mut row_count = selection
        .total_rows
        .saturating_sub(request.start_row)
        .min(request.max_rows.max(1) as u64)
        .min(MAX_TENSOR_ROWS);
    if row_count == 0 || column_count == 0 {
        return Ok(TensorPagePlan {
            start_row: request.start_row,
            row_count,
            column_count,
            first_element: selection.base_element,
            byte_count: 0,
        });
    }
    let first_element = selection
        .base_element
        .checked_add(
            request
                .start_row
                .checked_mul(selection.row_stride)
                .ok_or_else(|| torch_error("tensor page row offset overflowed"))?,
        )
        .ok_or_else(|| torch_error("tensor page offset overflowed"))?;
    loop {
        let last_element = first_element
            .checked_add(
                (row_count - 1)
                    .checked_mul(selection.row_stride)
                    .ok_or_else(|| torch_error("tensor page row span overflowed"))?,
            )
            .and_then(|last| {
                last.checked_add((column_count - 1).checked_mul(selection.column_stride)?)
            })
            .ok_or_else(|| torch_error("tensor page span overflowed"))?;
        let byte_count = last_element
            .checked_sub(first_element)
            .and_then(|span| span.checked_add(1))
            .and_then(|span| span.checked_mul(item_size))
            .ok_or_else(|| torch_error("tensor page byte span overflowed"))?;
        if byte_count <= MAX_TENSOR_PAGE_BYTES {
            return Ok(TensorPagePlan {
                start_row: request.start_row,
                row_count,
                column_count,
                first_element,
                byte_count,
            });
        }
        if row_count == 1 {
            return Err(torch_error(
                "selected tensor columns are too sparse for a 1 MiB preview page",
            ));
        }
        row_count = (row_count / 2).max(1);
    }
}

fn torch_dtype_size(dtype: &str) -> Result<u64, CommandError> {
    match dtype {
        "bool" | "uint8" | "int8" => Ok(1),
        "float16" | "bfloat16" | "int16" => Ok(2),
        "float32" | "int32" => Ok(4),
        "float64" | "int64" | "complex64" => Ok(8),
        "complex128" => Ok(16),
        _ => Err(torch_error(format!(
            "tensor dtype {dtype} is not supported"
        ))),
    }
}

fn decode_tensor_page(
    bytes: &[u8],
    dtype: &str,
    selection: &TensorSelection,
    page: &TensorPagePlan,
    item_size: u64,
) -> Result<Vec<Vec<String>>, CommandError> {
    if page.row_count == 0 || page.column_count == 0 {
        return Ok(Vec::new());
    }
    if bytes.len() as u64 != page.byte_count {
        return Err(torch_error("tensor storage page ended early"));
    }
    let mut rows = Vec::with_capacity(page.row_count as usize);
    for row in 0..page.row_count {
        let mut values = Vec::with_capacity(page.column_count as usize);
        for column in 0..page.column_count {
            let relative_element = row
                .checked_mul(selection.row_stride)
                .and_then(|offset| offset.checked_add(column.checked_mul(selection.column_stride)?))
                .ok_or_else(|| torch_error("tensor value index overflowed"))?;
            let byte_offset = usize::try_from(
                relative_element
                    .checked_mul(item_size)
                    .ok_or_else(|| torch_error("tensor value byte offset overflowed"))?,
            )
            .map_err(|_| torch_error("tensor value offset is too large"))?;
            let byte_count = item_size as usize;
            let value = bytes
                .get(byte_offset..byte_offset + byte_count)
                .ok_or_else(|| torch_error("tensor page did not contain the selected value"))?;
            values.push(format_torch_value(dtype, value)?);
        }
        rows.push(values);
    }
    Ok(rows)
}

fn format_torch_value(dtype: &str, bytes: &[u8]) -> Result<String, CommandError> {
    let invalid = || torch_error("tensor value byte width is invalid");
    Ok(match dtype {
        "bool" => (bytes.first().copied().ok_or_else(invalid)? != 0).to_string(),
        "uint8" => bytes.first().copied().ok_or_else(invalid)?.to_string(),
        "int8" => (bytes.first().copied().ok_or_else(invalid)? as i8).to_string(),
        "int16" => i16::from_le_bytes(bytes.try_into().map_err(|_| invalid())?).to_string(),
        "int32" => i32::from_le_bytes(bytes.try_into().map_err(|_| invalid())?).to_string(),
        "int64" => i64::from_le_bytes(bytes.try_into().map_err(|_| invalid())?).to_string(),
        "float16" => {
            npyz::half::f16::from_bits(u16::from_le_bytes(bytes.try_into().map_err(|_| invalid())?))
                .to_f32()
                .to_string()
        }
        "bfloat16" => npyz::half::bf16::from_bits(u16::from_le_bytes(
            bytes.try_into().map_err(|_| invalid())?,
        ))
        .to_f32()
        .to_string(),
        "float32" => f32::from_le_bytes(bytes.try_into().map_err(|_| invalid())?).to_string(),
        "float64" => f64::from_le_bytes(bytes.try_into().map_err(|_| invalid())?).to_string(),
        "complex64" => {
            let real = f32::from_le_bytes(bytes[..4].try_into().map_err(|_| invalid())?);
            let imaginary = f32::from_le_bytes(bytes[4..].try_into().map_err(|_| invalid())?);
            format_complex_value(real as f64, imaginary as f64)
        }
        "complex128" => {
            let real = f64::from_le_bytes(bytes[..8].try_into().map_err(|_| invalid())?);
            let imaginary = f64::from_le_bytes(bytes[8..].try_into().map_err(|_| invalid())?);
            format_complex_value(real, imaginary)
        }
        _ => {
            return Err(torch_error(format!(
                "tensor dtype {dtype} is not supported"
            )))
        }
    })
}

fn format_complex_value(real: f64, imaginary: f64) -> String {
    if imaginary.is_sign_negative() {
        format!("{real}{imaginary}j")
    } else {
        format!("{real}+{imaginary}j")
    }
}

async fn read_zip_member(
    sftp: &Arc<SftpSession>,
    path: &RemotePath,
    member: &ZipMember,
    metadata: &RemoteMetadata,
    max_file_bytes: u64,
) -> Result<Vec<u8>, CommandError> {
    if member.compressed_size > MAX_PICKLE_COMPRESSED_BYTES {
        return Err(torch_error(
            "data.pkl compressed size exceeds the 64 MiB limit",
        ));
    }
    if member.uncompressed_size > MAX_PICKLE_BYTES {
        return Err(torch_error(
            "data.pkl expanded size exceeds the 64 MiB limit",
        ));
    }
    let data_offset = zip_member_data_offset(sftp, path, member, metadata, max_file_bytes).await?;
    let compressed = read_range_chunked(
        sftp,
        path,
        data_offset,
        member.compressed_size,
        metadata,
        max_file_bytes,
    )
    .await?;
    let data = match member.compression_method {
        0 => compressed,
        8 => {
            let mut decoder = DeflateDecoder::new(compressed.as_slice());
            let mut data = Vec::with_capacity(
                usize::try_from(member.uncompressed_size)
                    .map_err(|_| torch_error("data.pkl is too large"))?,
            );
            decoder
                .by_ref()
                .take(MAX_PICKLE_BYTES + 1)
                .read_to_end(&mut data)
                .map_err(|error| torch_error(format!("could not decompress data.pkl: {error}")))?;
            data
        }
        method => {
            return Err(torch_error(format!(
                "data.pkl ZIP compression method {method} is not supported"
            )));
        }
    };
    if data.len() as u64 != member.uncompressed_size {
        return Err(torch_error(
            "data.pkl expanded size does not match its ZIP metadata",
        ));
    }
    Ok(data)
}

async fn zip_member_data_offset(
    sftp: &Arc<SftpSession>,
    path: &RemotePath,
    member: &ZipMember,
    metadata: &RemoteMetadata,
    max_file_bytes: u64,
) -> Result<u64, CommandError> {
    let local_header = read_range(
        sftp,
        path,
        member.local_header_offset,
        30,
        metadata,
        max_file_bytes,
    )
    .await?;
    zip_member_data_offset_from_header(member, metadata, &local_header)
}

fn zip_member_data_offset_from_header(
    member: &ZipMember,
    metadata: &RemoteMetadata,
    local_header: &[u8],
) -> Result<u64, CommandError> {
    if local_header.len() != 30 || &local_header[..4] != ZIP_LOCAL_HEADER {
        return Err(torch_error("ZIP member local header is invalid"));
    }
    let flags = read_u16(&local_header, 6)?;
    if flags & 0x0001 != 0 {
        return Err(torch_error("encrypted ZIP members are not supported"));
    }
    if read_u16(&local_header, 8)? != member.compression_method {
        return Err(torch_error(
            "ZIP member compression metadata is inconsistent",
        ));
    }
    let name_length = read_u16(&local_header, 26)? as u64;
    let extra_length = read_u16(&local_header, 28)? as u64;
    let data_offset = member
        .local_header_offset
        .checked_add(30)
        .and_then(|offset| offset.checked_add(name_length))
        .and_then(|offset| offset.checked_add(extra_length))
        .ok_or_else(|| torch_error("ZIP member offset overflowed"))?;
    if data_offset
        .checked_add(member.compressed_size)
        .is_none_or(|end| end > metadata.size)
    {
        return Err(torch_error("ZIP member payload is outside the checkpoint"));
    }
    Ok(data_offset)
}

async fn read_snapshot_window(
    sftp: &Arc<SftpSession>,
    path: &RemotePath,
    offset: u64,
    size: u64,
    metadata: &RemoteMetadata,
) -> Result<Vec<u8>, CommandError> {
    if offset
        .checked_add(size)
        .is_none_or(|end| end > metadata.size)
    {
        return Err(torch_error(
            "tensor storage range is outside the checkpoint",
        ));
    }
    let bytes = read_remote_file_window(sftp, &path.raw, offset, size).await?;
    if bytes.len() as u64 != size {
        return Err(torch_error("tensor storage range ended early"));
    }
    Ok(bytes)
}

async fn read_range(
    sftp: &Arc<SftpSession>,
    path: &RemotePath,
    offset: u64,
    max_bytes: u64,
    metadata: &RemoteMetadata,
    max_file_bytes: u64,
) -> Result<Vec<u8>, CommandError> {
    if max_bytes == 0 {
        return Ok(Vec::new());
    }
    read_remote_byte_range(
        sftp,
        RemoteByteRangeRequest {
            path: path.clone(),
            offset,
            max_bytes,
            expected_size: metadata.size,
            expected_mtime_ms: metadata.mtime_ms,
            max_file_bytes,
        },
    )
    .await
}

async fn read_range_chunked(
    sftp: &Arc<SftpSession>,
    path: &RemotePath,
    offset: u64,
    size: u64,
    metadata: &RemoteMetadata,
    max_file_bytes: u64,
) -> Result<Vec<u8>, CommandError> {
    let capacity =
        usize::try_from(size).map_err(|_| torch_error("The ZIP directory is too large"))?;
    let mut data = Vec::with_capacity(capacity);
    let mut position = offset;
    let mut remaining = size;
    while remaining > 0 {
        let chunk_size = remaining.min(ZIP_RANGE_BYTES);
        let chunk = read_range(sftp, path, position, chunk_size, metadata, max_file_bytes).await?;
        if chunk.len() as u64 != chunk_size {
            return Err(torch_error("The ZIP directory range ended early"));
        }
        data.extend_from_slice(&chunk);
        position = position.saturating_add(chunk_size);
        remaining -= chunk_size;
    }
    Ok(data)
}

fn read_u16(data: &[u8], offset: usize) -> Result<u16, CommandError> {
    let bytes = data
        .get(offset..offset + 2)
        .ok_or_else(|| torch_error("The ZIP record is truncated"))?;
    Ok(u16::from_le_bytes([bytes[0], bytes[1]]))
}

fn read_u32(data: &[u8], offset: usize) -> Result<u32, CommandError> {
    let bytes = data
        .get(offset..offset + 4)
        .ok_or_else(|| torch_error("The ZIP record is truncated"))?;
    Ok(u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]))
}

fn read_u64(data: &[u8], offset: usize) -> Result<u64, CommandError> {
    let bytes = data
        .get(offset..offset + 8)
        .ok_or_else(|| torch_error("The ZIP64 record is truncated"))?;
    Ok(u64::from_le_bytes(bytes.try_into().unwrap()))
}

fn validate_snapshot(
    path: &str,
    metadata: &RemoteMetadata,
    request: &RemoteTorchPreviewRequest,
) -> Result<(), CommandError> {
    let max_file_bytes = request.max_file_bytes.min(MAX_TORCH_FILE_BYTES);
    if metadata.size > max_file_bytes {
        return Err(torch_error(format!(
            "{path} exceeds the {max_file_bytes}-byte PyTorch preview limit"
        )));
    }
    if metadata.size != request.expected_size
        || request
            .expected_mtime_ms
            .is_some_and(|mtime| metadata.mtime_ms != Some(mtime))
    {
        return Err(torch_error(format!(
            "{path} changed before its PyTorch preview could be read"
        )));
    }
    Ok(())
}

fn torch_error(message: impl Into<String>) -> CommandError {
    CommandError::RemoteFs {
        message: format!("PyTorch preview failed: {}", message.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::{
        archive_entry_kind, archive_root_for_entry, build_tensor_selection, decode_tensor_page,
        find_end_of_central_directory, find_last_signature, is_data_pickle, is_pickle_prefix,
        sanitize_archive_name, tensor_page_plan,
    };
    use crate::remote_fs::types::{RemotePath, RemoteTorchTensorPreviewRequest};

    fn tensor_request() -> RemoteTorchTensorPreviewRequest {
        RemoteTorchTensorPreviewRequest {
            path: RemotePath {
                raw: "/model.pt".to_string(),
            },
            expected_size: 1024,
            expected_mtime_ms: Some(1),
            node_id: 7,
            row_axis: 0,
            column_axis: Some(1),
            fixed_indices: vec![0, 0],
            start_row: 0,
            max_rows: 512,
            max_columns: 256,
        }
    }

    #[test]
    fn classifies_torch_zip_entries_without_reading_pickle() {
        assert_eq!(archive_entry_kind("archive/data.pkl"), "metadata");
        assert_eq!(archive_entry_kind("archive/data/0"), "storage");
        assert_eq!(archive_entry_kind("archive/version"), "metadata");
        assert!(is_data_pickle("data.pkl"));
        assert!(!is_data_pickle("archive/data/0"));
        assert_eq!(
            archive_root_for_entry("archive/data.pkl").as_deref(),
            Some("archive")
        );
        assert_eq!(archive_root_for_entry("data.pkl"), None);
        assert!(is_pickle_prefix(&[0x80, 5, 0x95]));
        assert!(!is_pickle_prefix(&[0x80, 0xff, 0x00]));
        assert_eq!(
            sanitize_archive_name(b"archive/data\0/0"),
            "archive/data\u{fffd}/0"
        );
    }

    #[test]
    fn finds_the_last_end_record_when_a_comment_contains_signatures() {
        let comment = b"oldPK\x05\x06new";
        let mut data = vec![0u8; 22];
        data[..4].copy_from_slice(b"PK\x05\x06");
        data[20..22].copy_from_slice(&(comment.len() as u16).to_le_bytes());
        data.extend_from_slice(comment);

        assert_eq!(find_last_signature(&data, b"PK\x05\x06"), Some(25));
        assert_eq!(find_end_of_central_directory(&data), Some(0));
    }

    #[test]
    fn plans_and_decodes_a_contiguous_tensor_page() {
        let request = tensor_request();
        let selection = build_tensor_selection(&[2, 3], &[3, 1], 0, &request, 6).unwrap();
        let page = tensor_page_plan(&selection, &request, 4).unwrap();
        let bytes = (1..=6)
            .flat_map(|value| (value as f32).to_le_bytes())
            .collect::<Vec<_>>();
        let rows = decode_tensor_page(&bytes, "float32", &selection, &page, 4).unwrap();

        assert_eq!(page.byte_count, 24);
        assert_eq!(rows, vec![vec!["1", "2", "3"], vec!["4", "5", "6"]]);
    }

    #[test]
    fn decodes_a_strided_tensor_view_from_one_bounded_span() {
        let mut request = tensor_request();
        request.row_axis = 1;
        request.column_axis = Some(0);
        let selection = build_tensor_selection(&[2, 3], &[3, 1], 0, &request, 6).unwrap();
        let page = tensor_page_plan(&selection, &request, 4).unwrap();
        let bytes = (1..=6)
            .flat_map(|value| (value as f32).to_le_bytes())
            .collect::<Vec<_>>();
        let rows = decode_tensor_page(&bytes, "float32", &selection, &page, 4).unwrap();

        assert_eq!(rows, vec![vec!["1", "4"], vec!["2", "5"], vec!["3", "6"]]);
    }

    #[test]
    fn rejects_tensor_layouts_outside_declared_storage() {
        let request = tensor_request();
        let error = build_tensor_selection(&[2, 3], &[4, 1], 0, &request, 6).unwrap_err();
        assert!(error.to_string().contains("storage size"));
    }
}
