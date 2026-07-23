use openssh_sftp_client::error::SftpErrorKind;

use crate::app::errors::CommandError;
use crate::remote_fs::types::RemoteFileKind;

pub(super) fn remote_fs_error(message: String) -> CommandError {
    CommandError::RemoteFs { message }
}

pub(super) fn delete_sftp_error(
    action: &str,
    path: &str,
    error: openssh_sftp_client::Error,
) -> CommandError {
    remote_fs_error(format!(
        "Delete failed for {path}: {action}: {}",
        concise_sftp_error(&error)
    ))
}

pub(super) fn concise_sftp_error(error: &openssh_sftp_client::Error) -> String {
    match error {
        openssh_sftp_client::Error::SftpError(kind, message) => {
            let (server_message, _) = message.get();
            let reason = match kind {
                SftpErrorKind::NoSuchFile => "not found",
                SftpErrorKind::PermDenied => "permission denied",
                SftpErrorKind::Failure => "remote host returned Failure",
                SftpErrorKind::BadMessage => "bad SFTP message",
                SftpErrorKind::OpUnsupported => "operation unsupported by remote host",
                SftpErrorKind::Unknown => "unknown SFTP error",
                _ => "SFTP error",
            };

            let server_message = server_message.trim();
            if server_message.is_empty() || server_message.eq_ignore_ascii_case("failure") {
                reason.to_string()
            } else {
                format!("{reason}: {server_message}")
            }
        }
        _ => error.to_string(),
    }
}

pub(super) fn is_sftp_not_found(error: &openssh_sftp_client::Error) -> bool {
    matches!(
        error,
        openssh_sftp_client::Error::SftpError(SftpErrorKind::NoSuchFile, _)
    )
}

pub(super) fn entry_kind_label(kind: &RemoteFileKind) -> &'static str {
    match kind {
        RemoteFileKind::Directory => "folder",
        RemoteFileKind::File => "file",
        RemoteFileKind::Symlink => "symlink",
        RemoteFileKind::Other => "entry",
    }
}

#[cfg(test)]
mod tests {
    use super::{concise_sftp_error, entry_kind_label, is_sftp_not_found};
    use crate::remote_fs::types::RemoteFileKind;
    use openssh_sftp_client::error::{SftpErrMsg, SftpErrorKind};

    #[test]
    fn labels_entry_kinds_for_conflicts() {
        assert_eq!(entry_kind_label(&RemoteFileKind::Directory), "folder");
        assert_eq!(entry_kind_label(&RemoteFileKind::File), "file");
        assert_eq!(entry_kind_label(&RemoteFileKind::Symlink), "symlink");
        assert_eq!(entry_kind_label(&RemoteFileKind::Other), "entry");
    }

    #[test]
    fn identifies_sftp_not_found_errors() {
        let missing = openssh_sftp_client::Error::SftpError(
            SftpErrorKind::NoSuchFile,
            serde_json::from_str::<SftpErrMsg>(r#"["No such file", ""]"#).unwrap(),
        );
        let failure = openssh_sftp_client::Error::SftpError(
            SftpErrorKind::Failure,
            serde_json::from_str::<SftpErrMsg>(r#"["Failure", ""]"#).unwrap(),
        );

        assert!(is_sftp_not_found(&missing));
        assert!(!is_sftp_not_found(&failure));
    }

    #[test]
    fn shortens_noisy_sftp_failure_errors() {
        let error = openssh_sftp_client::Error::SftpError(
            SftpErrorKind::Failure,
            serde_json::from_str::<SftpErrMsg>(r#"["Failure", ""]"#).unwrap(),
        );

        assert_eq!(concise_sftp_error(&error), "remote host returned Failure");
    }
}
