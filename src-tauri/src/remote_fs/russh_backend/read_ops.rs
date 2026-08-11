use std::sync::Arc;

use russh_sftp::client::SftpSession;
use tokio::io::{AsyncReadExt, AsyncSeekExt};

use crate::app::errors::CommandError;
use crate::remote_fs::types::{
    FileWindowAnchor, FileWindowEncoding, FileWindowRequest, FileWindowResult, LineEnding,
    OpenFileResult, RemoteByteRangeRequest, RemoteFileKind, RemoteMetadata, RemoteSnapshotRequest,
    TextEncoding,
};

use super::errors::remote_fs_error;
use super::metadata_to_remote;

const BINARY_SAMPLE_BYTES: usize = 8 * 1024;
const MAX_FILE_WINDOW_BYTES: u64 = 512 * 1024;
const MAX_REMOTE_SNAPSHOT_BYTES: u64 = 64 * 1024 * 1024;
const MAX_REMOTE_RANGE_BYTES: u64 = 1024 * 1024;
const MAX_REMOTE_RANGE_FILE_BYTES: u64 = 1024 * 1024 * 1024 * 1024;

pub async fn open_file(
    sftp: &Arc<SftpSession>,
    path: &str,
) -> Result<OpenFileResult, CommandError> {
    let metadata = metadata_to_remote(sftp.metadata(path).await?);

    if !matches!(metadata.kind, RemoteFileKind::File) {
        return Err(remote_fs_error(format!("{path} is not a regular file")));
    }

    // Read the size observed by stat instead of waiting for the file's live EOF.
    // Append-only files such as logs may otherwise keep this request open forever.
    let bytes = read_remote_file_window(sftp, path, 0, metadata.size).await?;

    if looks_binary(&bytes) {
        return Err(CommandError::BinaryFile {
            path: path.to_string(),
        });
    }

    let (encoding, text_bytes) = if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        (TextEncoding::Utf8Bom, &bytes[3..])
    } else {
        (TextEncoding::Utf8, bytes.as_slice())
    };

    let text =
        String::from_utf8(text_bytes.to_vec()).map_err(|_| CommandError::UnsupportedEncoding {
            path: path.to_string(),
        })?;
    let line_ending = detect_line_ending(&text);

    Ok(OpenFileResult {
        path: path.to_string(),
        text,
        metadata,
        encoding,
        line_ending,
    })
}

pub async fn stat_path(
    sftp: &Arc<SftpSession>,
    path: &str,
) -> Result<RemoteMetadata, CommandError> {
    let metadata = metadata_to_remote(sftp.metadata(path).await?);

    if !matches!(metadata.kind, RemoteFileKind::File) {
        return Err(remote_fs_error(format!("{path} is not a regular file")));
    }

    Ok(metadata)
}

pub async fn read_remote_snapshot(
    sftp: &Arc<SftpSession>,
    request: RemoteSnapshotRequest,
) -> Result<Vec<u8>, CommandError> {
    let path = request.path.raw;
    let metadata = metadata_to_remote(sftp.metadata(&path).await?);

    if !matches!(metadata.kind, RemoteFileKind::File) {
        return Err(remote_fs_error(format!("{path} is not a regular file")));
    }
    if !snapshot_matches_expected(&metadata, request.expected_size, request.expected_mtime_ms) {
        return Err(remote_fs_error(format!(
            "{path} changed before its preview could be read"
        )));
    }

    let max_bytes = request.max_bytes.min(MAX_REMOTE_SNAPSHOT_BYTES);
    if metadata.size > max_bytes {
        return Err(remote_fs_error(format!(
            "Preview is limited to {max_bytes} bytes"
        )));
    }

    let bytes = read_remote_file_window(sftp, &path, 0, metadata.size).await?;
    let current_metadata = metadata_to_remote(sftp.metadata(&path).await?);
    if bytes.len() as u64 != metadata.size
        || !snapshot_matches_expected(&current_metadata, metadata.size, metadata.mtime_ms)
    {
        return Err(remote_fs_error(format!(
            "{path} changed while its preview was being read"
        )));
    }

    Ok(bytes)
}

pub async fn read_remote_byte_range(
    sftp: &Arc<SftpSession>,
    request: RemoteByteRangeRequest,
) -> Result<Vec<u8>, CommandError> {
    let path = request.path.raw;
    let metadata = metadata_to_remote(sftp.metadata(&path).await?);

    if !matches!(metadata.kind, RemoteFileKind::File) {
        return Err(remote_fs_error(format!("{path} is not a regular file")));
    }
    let max_file_bytes = request.max_file_bytes.min(MAX_REMOTE_RANGE_FILE_BYTES);
    if metadata.size > max_file_bytes {
        return Err(remote_fs_error(format!(
            "Remote range preview is limited to {} bytes",
            max_file_bytes
        )));
    }
    if !snapshot_matches_expected(&metadata, request.expected_size, request.expected_mtime_ms) {
        return Err(remote_fs_error(format!(
            "{path} changed before the remote range could be read"
        )));
    }
    if request.offset > metadata.size {
        return Err(remote_fs_error(format!(
            "Invalid remote range offset for {path}"
        )));
    }

    let max_bytes = request.max_bytes.min(MAX_REMOTE_RANGE_BYTES);
    let bytes_to_read = metadata.size.saturating_sub(request.offset).min(max_bytes);
    let bytes = read_remote_file_window(sftp, &path, request.offset, bytes_to_read).await?;
    let current_metadata = metadata_to_remote(sftp.metadata(&path).await?);
    if bytes.len() as u64 != bytes_to_read
        || !snapshot_matches_expected(&current_metadata, metadata.size, metadata.mtime_ms)
    {
        return Err(remote_fs_error(format!(
            "{path} changed while the remote range was being read"
        )));
    }

    Ok(bytes)
}

pub async fn read_file_window(
    sftp: &Arc<SftpSession>,
    request: FileWindowRequest,
) -> Result<FileWindowResult, CommandError> {
    let path = request.path.raw;
    let metadata = metadata_to_remote(sftp.metadata(&path).await?);

    if !matches!(metadata.kind, RemoteFileKind::File) {
        return Err(remote_fs_error(format!("{path} is not a regular file")));
    }

    let max_bytes = request.max_bytes.clamp(1, MAX_FILE_WINDOW_BYTES);
    let start_offset = file_window_start_offset(
        &request.anchor,
        request.offset.unwrap_or(0),
        metadata.size,
        max_bytes,
    );
    let bytes_to_read = metadata.size.saturating_sub(start_offset).min(max_bytes);
    let bytes = read_remote_file_window(sftp, &path, start_offset, bytes_to_read).await?;
    let end_offset = start_offset.saturating_add(bytes.len() as u64);
    let has_next = end_offset < metadata.size;

    if looks_binary(&bytes) {
        return Err(CommandError::BinaryFile { path });
    }

    let (text, encoding) = match String::from_utf8(bytes) {
        Ok(text) => (text, FileWindowEncoding::Utf8),
        Err(error) => (
            String::from_utf8_lossy(error.as_bytes()).into_owned(),
            FileWindowEncoding::Utf8Lossy,
        ),
    };

    Ok(FileWindowResult {
        path,
        text,
        metadata,
        start_offset,
        end_offset,
        encoding,
        has_previous: start_offset > 0,
        has_next,
    })
}

fn file_window_start_offset(
    anchor: &FileWindowAnchor,
    offset: u64,
    file_size: u64,
    max_bytes: u64,
) -> u64 {
    match anchor {
        FileWindowAnchor::Head => 0,
        FileWindowAnchor::Tail => file_size.saturating_sub(max_bytes),
        FileWindowAnchor::Offset => offset.min(file_size),
    }
}

pub(crate) async fn read_remote_file_window(
    sftp: &Arc<SftpSession>,
    path: &str,
    start_offset: u64,
    bytes_to_read: u64,
) -> Result<Vec<u8>, CommandError> {
    let read_len = usize::try_from(bytes_to_read).unwrap_or(usize::MAX);
    let mut file = sftp.open(path).await?;

    file.seek(std::io::SeekFrom::Start(start_offset)).await?;
    let mut bytes = Vec::with_capacity(read_len);
    file.take(bytes_to_read).read_to_end(&mut bytes).await?;
    Ok(bytes)
}

fn snapshot_matches_expected(
    metadata: &RemoteMetadata,
    expected_size: u64,
    expected_mtime_ms: Option<i64>,
) -> bool {
    metadata.size == expected_size
        && expected_mtime_ms.is_none_or(|mtime_ms| metadata.mtime_ms == Some(mtime_ms))
}

fn looks_binary(bytes: &[u8]) -> bool {
    let sample = &bytes[..bytes.len().min(BINARY_SAMPLE_BYTES)];

    if sample.contains(&0) {
        return true;
    }

    let suspicious_control_bytes = sample
        .iter()
        .filter(
            |byte| matches!(**byte, 0x01..=0x08 | 0x0B | 0x0C | 0x0E..=0x1A | 0x1C..=0x1F | 0x7F),
        )
        .count();

    !sample.is_empty() && suspicious_control_bytes > sample.len() / 10
}

fn detect_line_ending(text: &str) -> LineEnding {
    let bytes = text.as_bytes();
    let mut index = 0;
    let mut has_lf = false;
    let mut has_crlf = false;
    let mut has_cr = false;

    while index < bytes.len() {
        match bytes[index] {
            b'\r' if bytes.get(index + 1) == Some(&b'\n') => {
                has_crlf = true;
                index += 2;
            }
            b'\r' => {
                has_cr = true;
                index += 1;
            }
            b'\n' => {
                has_lf = true;
                index += 1;
            }
            _ => index += 1,
        }
    }

    match [has_lf, has_crlf, has_cr]
        .iter()
        .filter(|present| **present)
        .count()
    {
        0 => LineEnding::Lf,
        1 if has_crlf => LineEnding::Crlf,
        1 if has_cr => LineEnding::Cr,
        1 => LineEnding::Lf,
        _ => LineEnding::Mixed,
    }
}

#[cfg(test)]
mod tests {
    use super::{
        detect_line_ending, file_window_start_offset, looks_binary, snapshot_matches_expected,
    };
    use crate::remote_fs::types::{FileWindowAnchor, LineEnding, RemoteFileKind, RemoteMetadata};

    #[test]
    fn detects_line_endings() {
        assert!(matches!(detect_line_ending("a\nb\n"), LineEnding::Lf));
        assert!(matches!(detect_line_ending("a\r\nb\r\n"), LineEnding::Crlf));
        assert!(matches!(detect_line_ending("a\rb\r"), LineEnding::Cr));
        assert!(matches!(detect_line_ending("a\r\nb\n"), LineEnding::Mixed));
        assert!(matches!(detect_line_ending("abc"), LineEnding::Lf));
    }

    #[test]
    fn detects_nul_binary_sample() {
        assert!(looks_binary(b"abc\0def"));
        assert!(!looks_binary(b"hello\tworld\n"));
    }

    #[test]
    fn calculates_file_window_offsets() {
        assert_eq!(
            file_window_start_offset(&FileWindowAnchor::Head, 80, 100, 20),
            0
        );
        assert_eq!(
            file_window_start_offset(&FileWindowAnchor::Tail, 0, 100, 20),
            80
        );
        assert_eq!(
            file_window_start_offset(&FileWindowAnchor::Tail, 0, 12, 20),
            0
        );
        assert_eq!(
            file_window_start_offset(&FileWindowAnchor::Offset, 40, 100, 20),
            40
        );
        assert_eq!(
            file_window_start_offset(&FileWindowAnchor::Offset, 140, 100, 20),
            100
        );
    }

    #[test]
    fn validates_snapshot_size_and_optional_mtime() {
        let metadata = RemoteMetadata {
            kind: RemoteFileKind::File,
            size: 1024,
            mtime_ms: Some(2_000),
            permissions: Some(0o644),
            uid: None,
            gid: None,
        };

        assert!(snapshot_matches_expected(&metadata, 1024, Some(2_000)));
        assert!(snapshot_matches_expected(&metadata, 1024, None));
        assert!(!snapshot_matches_expected(&metadata, 2048, Some(2_000)));
        assert!(!snapshot_matches_expected(&metadata, 1024, Some(3_000)));
    }
}
