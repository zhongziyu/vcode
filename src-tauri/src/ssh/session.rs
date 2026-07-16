use openssh::{KnownHosts, Session};
use openssh_sftp_client::{Sftp, SftpOptions};

use crate::app::errors::CommandError;

pub async fn connect_sftp(host_alias: &str) -> Result<Sftp, CommandError> {
    let session = Session::connect_mux(host_alias, KnownHosts::Add).await?;
    Sftp::from_session(session, SftpOptions::default())
        .await
        .map_err(CommandError::from)
}
