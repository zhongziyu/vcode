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
        details: SaveConflictDetails,
    },
    #[error("{path} looks like a binary file; vcode MVP only opens UTF-8 text")]
    BinaryFile { path: String },
    #[error("{path} is not valid UTF-8; vcode MVP will not guess encodings")]
    UnsupportedEncoding { path: String },
    #[error("No active connection for id: {0}")]
    MissingConnection(String),
}

impl From<openssh::Error> for CommandError {
    fn from(value: openssh::Error) -> Self {
        Self::Ssh(value.to_string())
    }
}

impl From<openssh_sftp_client::Error> for CommandError {
    fn from(value: openssh_sftp_client::Error) -> Self {
        Self::Sftp(value.to_string())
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
            CommandError::Conflict { details, .. } => Some(details.clone()),
            _ => None,
        }
    }
}
