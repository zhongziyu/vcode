use std::io::Read;
use std::sync::Arc;

use flate2::read::DeflateDecoder;
use russh_sftp::client::SftpSession;

use crate::app::errors::CommandError;
use crate::remote_fs::russh_backend::{read_remote_byte_range, stat_path};
use crate::remote_fs::torch_pickle::parse_pickle_tree;
use crate::remote_fs::types::{
    RemoteByteRangeRequest, RemoteMetadata, RemotePath, RemoteTorchPreviewRequest,
    RemoteTorchPreviewResult,
};

const MAX_TORCH_FILE_BYTES: u64 = 1024 * 1024 * 1024 * 1024;
const MAX_PREFIX_BYTES: u64 = 64 * 1024;
const MAX_ZIP_TAIL_BYTES: u64 = 1024 * 1024;
const MAX_CENTRAL_DIRECTORY_BYTES: u64 = 16 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES: u64 = 10_000;
const MAX_ENTRY_NAME_BYTES: usize = 4096;
const ZIP_RANGE_BYTES: u64 = 1024 * 1024;
const MAX_PICKLE_COMPRESSED_BYTES: u64 = 64 * 1024 * 1024;
const MAX_PICKLE_BYTES: u64 = 64 * 1024 * 1024;

const ZIP_LOCAL_HEADER: &[u8; 4] = b"PK\x03\x04";
const ZIP_CENTRAL_HEADER: &[u8; 4] = b"PK\x01\x02";
const ZIP_END_OF_CENTRAL_DIRECTORY: &[u8; 4] = b"PK\x05\x06";
const ZIP64_END_OF_CENTRAL_DIRECTORY: &[u8; 4] = b"PK\x06\x06";
const ZIP64_END_OF_CENTRAL_DIRECTORY_LOCATOR: &[u8; 4] = b"PK\x06\x07";

pub async fn read_torch_preview(
    sftp: &Arc<SftpSession>,
    request: RemoteTorchPreviewRequest,
) -> Result<RemoteTorchPreviewResult, CommandError> {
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
        return Ok(summarize_zip(metadata.size, directory, value_result));
    }

    if is_pickle_prefix(&prefix) {
        return Ok(RemoteTorchPreviewResult {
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
            message: "Legacy PyTorch serialization uses pickle and is not deserialized by vcode"
                .to_string(),
        });
    }

    Ok(RemoteTorchPreviewResult {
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
        message: "The file is not a recognized PyTorch ZIP archive or legacy pickle serialization"
            .to_string(),
    })
}

#[derive(Debug)]
struct ZipDirectoryLocation {
    offset: u64,
    size: u64,
    entries: u64,
}

#[derive(Debug)]
struct ZipDirectory {
    storage_count: u64,
    storage_bytes: u64,
    has_data_pickle: bool,
    archive_root: Option<String>,
    pickle_member: Option<ZipMember>,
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
        }
        if kind == "metadata" && is_data_pickle(&name) {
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
    let local_header = read_range(
        sftp,
        path,
        member.local_header_offset,
        30,
        metadata,
        max_file_bytes,
    )
    .await?;
    if local_header.len() != 30 || &local_header[..4] != ZIP_LOCAL_HEADER {
        return Err(torch_error("data.pkl local ZIP header is invalid"));
    }
    let flags = read_u16(&local_header, 6)?;
    if flags & 0x0001 != 0 {
        return Err(torch_error("encrypted data.pkl entries are not supported"));
    }
    if read_u16(&local_header, 8)? != member.compression_method {
        return Err(torch_error(
            "data.pkl ZIP compression metadata is inconsistent",
        ));
    }
    let name_length = read_u16(&local_header, 26)? as u64;
    let extra_length = read_u16(&local_header, 28)? as u64;
    let data_offset = member
        .local_header_offset
        .checked_add(30)
        .and_then(|offset| offset.checked_add(name_length))
        .and_then(|offset| offset.checked_add(extra_length))
        .ok_or_else(|| torch_error("data.pkl ZIP offset overflowed"))?;
    if data_offset
        .checked_add(member.compressed_size)
        .is_none_or(|end| end > metadata.size)
    {
        return Err(torch_error(
            "data.pkl ZIP payload is outside the checkpoint",
        ));
    }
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
        archive_entry_kind, archive_root_for_entry, find_end_of_central_directory,
        find_last_signature, is_data_pickle, is_pickle_prefix, sanitize_archive_name,
    };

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
}
