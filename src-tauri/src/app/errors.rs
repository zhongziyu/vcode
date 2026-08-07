use russh_sftp::client::error::Error as SftpError;
use russh_sftp::protocol::StatusCode;
use serde::Serialize;
use thiserror::Error;

use crate::remote_fs::types::SaveConflictDetails;

#[derive(Debug, Error)]
#[allow(dead_code)]
pub enum CommandError {
    #[error("{0}")]
    Io(#[from] std::io::Error),
    #[error("SSH error: {0}")]
    Ssh(String),
    #[error("SFTP error: {0}")]
    Sftp(String),
    #[error("{message}")]
    RemoteFs { message: String },
    #[error("{message}")]
    Conflict {
        message: String,
        details: Box<SaveConflictDetails>,
    },
    #[error("{path} looks like a binary file; vcode MVP only opens UTF-8 text")]
    BinaryFile { path: String },
    #[error("{path} is not valid UTF-8; vcode MVP will not guess encodings")]
    UnsupportedEncoding { path: String },
    #[error("No active connection for id: {0}")]
    MissingConnection(String),
}

impl From<russh::Error> for CommandError {
    fn from(value: russh::Error) -> Self {
        Self::Ssh(value.to_string())
    }
}

impl From<SftpError> for CommandError {
    fn from(value: SftpError) -> Self {
        Self::Sftp(concise_sftp_error(&value))
    }
}

pub(crate) fn concise_sftp_error(error: &SftpError) -> String {
    match error {
        SftpError::Status(status) => {
            let reason = match status.status_code {
                StatusCode::NoSuchFile => "not found",
                StatusCode::PermissionDenied => "permission denied",
                StatusCode::Failure => "remote host returned Failure",
                StatusCode::BadMessage => "bad SFTP message",
                StatusCode::OpUnsupported => "operation unsupported by remote host",
                StatusCode::NoConnection => "not connected",
                StatusCode::ConnectionLost => "connection lost",
                StatusCode::Eof => "end of file",
                StatusCode::Ok => "SFTP error",
            };

            let server_message = status.error_message.trim();
            if server_message.is_empty() || server_message.eq_ignore_ascii_case("failure") {
                reason.to_string()
            } else {
                format!("{reason}: {server_message}")
            }
        }
        _ => error.to_string(),
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorResponse {
    pub kind: &'static str,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<SaveConflictDetails>,
}

impl serde::Serialize for CommandError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        ErrorResponse {
            kind: self.kind(),
            message: self.to_string(),
            details: self.details(),
        }
        .serialize(serializer)
    }
}

impl CommandError {
    fn kind(&self) -> &'static str {
        match self {
            CommandError::Io(_) => "io",
            CommandError::Ssh(_) => "ssh",
            CommandError::Sftp(_) => "sftp",
            CommandError::RemoteFs { .. } => "remoteFs",
            CommandError::Conflict { .. } => "conflict",
            CommandError::BinaryFile { .. } => "binaryFile",
            CommandError::UnsupportedEncoding { .. } => "unsupportedEncoding",
            CommandError::MissingConnection(_) => "missingConnection",
        }
    }

    fn details(&self) -> Option<SaveConflictDetails> {
        match self {
            CommandError::Conflict { details, .. } => Some((**details).clone()),
            _ => None,
        }
    }
}
