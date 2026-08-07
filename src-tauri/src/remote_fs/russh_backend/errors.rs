use russh_sftp::client::error::Error;
use russh_sftp::protocol::StatusCode;

use crate::app::errors::CommandError;
use crate::remote_fs::types::RemoteFileKind;

pub(super) use crate::app::errors::concise_sftp_error;

pub(super) fn remote_fs_error(message: String) -> CommandError {
    CommandError::RemoteFs { message }
}

pub(super) fn delete_sftp_error(action: &str, path: &str, error: Error) -> CommandError {
    remote_fs_error(format!(
        "Delete failed for {path}: {action}: {}",
        concise_sftp_error(&error)
    ))
}

pub(super) fn is_sftp_not_found(error: &Error) -> bool {
    matches!(
        error,
        Error::Status(status) if status.status_code == StatusCode::NoSuchFile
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
    use russh_sftp::client::error::Error;
    use russh_sftp::protocol::{Status, StatusCode};

    #[test]
    fn labels_entry_kinds_for_conflicts() {
        assert_eq!(entry_kind_label(&RemoteFileKind::Directory), "folder");
        assert_eq!(entry_kind_label(&RemoteFileKind::File), "file");
        assert_eq!(entry_kind_label(&RemoteFileKind::Symlink), "symlink");
        assert_eq!(entry_kind_label(&RemoteFileKind::Other), "entry");
    }

    #[test]
    fn identifies_sftp_not_found_errors() {
        let missing = status_error(StatusCode::NoSuchFile, "No such file");
        let failure = status_error(StatusCode::Failure, "Failure");

        assert!(is_sftp_not_found(&missing));
        assert!(!is_sftp_not_found(&failure));
    }

    #[test]
    fn shortens_noisy_sftp_failure_errors() {
        let error = status_error(StatusCode::Failure, "Failure");

        assert_eq!(concise_sftp_error(&error), "remote host returned Failure");
    }

    fn status_error(status_code: StatusCode, message: &str) -> Error {
        Error::Status(Status {
            id: 1,
            status_code,
            error_message: message.to_string(),
            language_tag: String::new(),
        })
    }
}
