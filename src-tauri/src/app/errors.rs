use serde::Serialize;
use thiserror::Error;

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
    pub message: String,
}

impl serde::Serialize for CommandError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        ErrorResponse {
            message: self.to_string(),
        }
        .serialize(serializer)
    }
}
