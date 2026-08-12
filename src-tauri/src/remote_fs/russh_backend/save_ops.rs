use std::sync::Arc;

use russh_sftp::client::error::Error as SftpError;
use russh_sftp::client::SftpSession;
use russh_sftp::protocol::FileAttributes;
use russh_sftp::protocol::{OpenFlags, StatusCode};
use tokio::io::AsyncWriteExt;

use crate::app::errors::CommandError;
use crate::remote_fs::types::{
    ConflictPolicy, LineEnding, RemoteFileKind, RemoteMetadata, SaveRequest, SaveResult,
    TextEncoding,
};

use super::errors::{concise_sftp_error, remote_fs_error};
use super::metadata_to_remote;

pub async fn save_file(
    sftp: &Arc<SftpSession>,
    request: SaveRequest,
) -> Result<SaveResult, CommandError> {
    let path = request.path.raw.clone();
    let current_metadata = metadata_to_remote(sftp.metadata(&path).await?);

    if !matches!(current_metadata.kind, RemoteFileKind::File) {
        return Err(remote_fs_error(format!("{path} is not a regular file")));
    }

    if matches!(request.conflict_policy, ConflictPolicy::Stop)
        && metadata_changed(&current_metadata, &request.expected_metadata)
    {
        return Err(CommandError::Conflict {
            message: format!("{path} changed on the remote host; reload before saving"),
            details: Box::new(crate::remote_fs::types::SaveConflictDetails {
                expected_metadata: request.expected_metadata.clone(),
                current_metadata: current_metadata.clone(),
            }),
        });
    }

    let bytes = encode_text(&request.text, &request.encoding, &request.line_ending)?;
    let temp_path = temporary_path_for(&path)?;
    let mut temp_file = match sftp.create(&temp_path).await {
        Ok(file) => file,
        Err(error) => return Err(error.into()),
    };
    if let Err(error) = temp_file.write_all(&bytes).await {
        let _ = sftp.remove_file(&temp_path).await;
        return Err(error.into());
    }
    if let Err(error) = temp_file.shutdown().await {
        let _ = sftp.remove_file(&temp_path).await;
        return Err(error.into());
    }

    if let Some(permissions) = request.expected_metadata.permissions {
        let mut metadata = FileAttributes::empty();
        metadata.permissions = Some(permissions & 0o7777);
        if let Err(error) = sftp.set_metadata(&temp_path, metadata).await {
            let _ = sftp.remove_file(&temp_path).await;
            return Err(error.into());
        }
    }

    match sftp.rename(&temp_path, &path).await {
        Ok(()) => {}
        Err(error) if is_replace_rename_failure(&error) => {
            let result =
                overwrite_existing_file(sftp, &path, &bytes, &request, &current_metadata).await;
            let _ = sftp.remove_file(&temp_path).await;
            result?;
        }
        Err(error) => {
            let _ = sftp.remove_file(&temp_path).await;
            return Err(error.into());
        }
    }

    let metadata = metadata_to_remote(sftp.metadata(&path).await?);
    Ok(SaveResult { metadata })
}

fn is_replace_rename_failure(error: &SftpError) -> bool {
    matches!(error, SftpError::Status(status) if status.status_code == StatusCode::Failure)
}

async fn overwrite_existing_file(
    sftp: &Arc<SftpSession>,
    path: &str,
    bytes: &[u8],
    request: &SaveRequest,
    initial_metadata: &RemoteMetadata,
) -> Result<(), CommandError> {
    let latest_metadata = metadata_to_remote(sftp.metadata(path).await?);
    if !matches!(latest_metadata.kind, RemoteFileKind::File) {
        return Err(remote_fs_error(format!(
            "{path} changed type while saving; reload before saving"
        )));
    }
    if matches!(request.conflict_policy, ConflictPolicy::Stop)
        && metadata_changed(&latest_metadata, initial_metadata)
    {
        return Err(CommandError::Conflict {
            message: format!("{path} changed on the remote host; reload before saving"),
            details: Box::new(crate::remote_fs::types::SaveConflictDetails {
                expected_metadata: request.expected_metadata.clone(),
                current_metadata: latest_metadata,
            }),
        });
    }

    let mut file = sftp
        .open_with_flags(path, OpenFlags::WRITE | OpenFlags::TRUNCATE)
        .await
        .map_err(|error| {
            remote_fs_error(format!(
                "cannot replace {path}: {}",
                concise_sftp_error(&error)
            ))
        })?;
    file.write_all(bytes)
        .await
        .map_err(|error| remote_fs_error(format!("cannot write {path}: {error}")))?;
    file.shutdown()
        .await
        .map_err(|error| remote_fs_error(format!("cannot close {path}: {error}")))?;
    Ok(())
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

fn temporary_path_for(path: &str) -> Result<String, CommandError> {
    let (parent, file_name) = path.rsplit_once('/').unwrap_or(("", path));
    if file_name.is_empty() {
        return Err(remote_fs_error(
            "cannot save a path without a valid file name".to_string(),
        ));
    }
    let temp_name = format!(".{file_name}.vcode-{}.tmp", uuid::Uuid::new_v4().simple());

    Ok(if parent.is_empty() {
        if path.starts_with('/') {
            format!("/{temp_name}")
        } else {
            temp_name
        }
    } else {
        format!("{parent}/{temp_name}")
    })
}

#[cfg(test)]
mod tests {
    use super::{is_replace_rename_failure, metadata_changed, normalize_to_lf};
    use crate::remote_fs::types::{RemoteFileKind, RemoteMetadata};
    use russh_sftp::client::error::Error;
    use russh_sftp::protocol::{Status, StatusCode};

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

    #[test]
    fn identifies_server_failures_that_can_mean_rename_does_not_replace() {
        let failure = Error::Status(Status {
            id: 1,
            status_code: StatusCode::Failure,
            error_message: "".to_string(),
            language_tag: "".to_string(),
        });
        assert!(is_replace_rename_failure(&failure));
    }
}
