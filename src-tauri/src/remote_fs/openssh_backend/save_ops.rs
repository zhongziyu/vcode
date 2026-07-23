use std::path::{Path, PathBuf};
use std::sync::Arc;

use openssh_sftp_client::metadata::Permissions;
use openssh_sftp_client::Sftp;

use crate::app::errors::CommandError;
use crate::remote_fs::types::{
    ConflictPolicy, LineEnding, RemoteFileKind, RemoteMetadata, SaveRequest, SaveResult,
    TextEncoding,
};

use super::errors::remote_fs_error;
use super::metadata_to_remote;

pub async fn save_file(sftp: &Arc<Sftp>, request: SaveRequest) -> Result<SaveResult, CommandError> {
    let path = request.path.raw;
    let mut fs = sftp.fs();
    let current_metadata = metadata_to_remote(fs.metadata(Path::new(&path)).await?);

    if !matches!(current_metadata.kind, RemoteFileKind::File) {
        return Err(remote_fs_error(format!("{path} is not a regular file")));
    }

    if matches!(request.conflict_policy, ConflictPolicy::Stop)
        && metadata_changed(&current_metadata, &request.expected_metadata)
    {
        return Err(CommandError::Conflict {
            message: format!("{path} changed on the remote host; reload before saving"),
            details: crate::remote_fs::types::SaveConflictDetails {
                expected_metadata: request.expected_metadata.clone(),
                current_metadata: current_metadata.clone(),
            },
        });
    }

    let bytes = encode_text(&request.text, &request.encoding, &request.line_ending)?;
    let temp_path = temporary_path_for(&path)?;
    if let Err(error) = fs.write(temp_path.as_path(), &bytes).await {
        let _ = fs.remove_file(temp_path.as_path()).await;
        return Err(error.into());
    }

    if let Some(permissions) = request.expected_metadata.permissions {
        if let Err(error) = fs
            .set_permissions(
                temp_path.as_path(),
                Permissions::from((permissions & 0o7777) as u16),
            )
            .await
        {
            let _ = fs.remove_file(temp_path.as_path()).await;
            return Err(error.into());
        }
    }

    if let Err(error) = fs.rename(temp_path.as_path(), Path::new(&path)).await {
        let _ = fs.remove_file(temp_path.as_path()).await;
        return Err(error.into());
    }

    let metadata = metadata_to_remote(fs.metadata(Path::new(&path)).await?);
    Ok(SaveResult { metadata })
}

fn metadata_changed(current: &RemoteMetadata, expected: &RemoteMetadata) -> bool {
    current.size != expected.size
        || expected
            .mtime_ms
            .is_some_and(|expected_mtime| current.mtime_ms != Some(expected_mtime))
}

fn encode_text(
    text: &str,
    encoding: &TextEncoding,
    line_ending: &LineEnding,
) -> Result<Vec<u8>, CommandError> {
    let text = match line_ending {
        LineEnding::Lf => normalize_to_lf(text),
        LineEnding::Crlf => normalize_to_lf(text).replace('\n', "\r\n"),
        LineEnding::Cr => normalize_to_lf(text).replace('\n', "\r"),
        LineEnding::Mixed => text.to_string(),
    };

    let mut bytes = Vec::with_capacity(text.len() + 3);
    match encoding {
        TextEncoding::Utf8 => {}
        TextEncoding::Utf8Bom => bytes.extend_from_slice(&[0xEF, 0xBB, 0xBF]),
        TextEncoding::Other { label } => {
            return Err(remote_fs_error(format!(
                "saving {label} encoded files is not supported in the MVP"
            )));
        }
    }
    bytes.extend_from_slice(text.as_bytes());
    Ok(bytes)
}

fn normalize_to_lf(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n")
}

fn temporary_path_for(path: &str) -> Result<PathBuf, CommandError> {
    let path = Path::new(path);
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| {
            remote_fs_error("cannot save a path without a valid file name".to_string())
        })?;
    let temp_name = format!(".{file_name}.vcode-{}.tmp", uuid::Uuid::new_v4().simple());

    Ok(match path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.join(temp_name),
        _ => PathBuf::from(temp_name),
    })
}

#[cfg(test)]
mod tests {
    use super::{metadata_changed, normalize_to_lf};
    use crate::remote_fs::types::{RemoteFileKind, RemoteMetadata};

    fn test_metadata(size: u64, mtime_ms: Option<i64>) -> RemoteMetadata {
        RemoteMetadata {
            kind: RemoteFileKind::File,
            size,
            mtime_ms,
            permissions: None,
            uid: None,
            gid: None,
        }
    }

    #[test]
    fn normalizes_to_lf() {
        assert_eq!(normalize_to_lf("a\r\nb\rc\n"), "a\nb\nc\n");
    }

    #[test]
    fn detects_metadata_changes_for_save_conflicts() {
        assert!(!metadata_changed(
            &test_metadata(10, Some(1000)),
            &test_metadata(10, Some(1000)),
        ));
        assert!(metadata_changed(
            &test_metadata(11, Some(1000)),
            &test_metadata(10, Some(1000)),
        ));
        assert!(metadata_changed(
            &test_metadata(10, Some(2000)),
            &test_metadata(10, Some(1000)),
        ));
        assert!(!metadata_changed(
            &test_metadata(10, Some(2000)),
            &test_metadata(10, None),
        ));
    }
}
