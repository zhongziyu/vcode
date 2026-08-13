use std::path::PathBuf;
use std::sync::Arc;

use russh::client;
use russh::keys::known_hosts::learn_known_hosts_path;
use russh::keys::{check_known_hosts_path, load_secret_key, PrivateKeyWithHashAlg};
use russh_sftp::client::{Config as SftpConfig, SftpSession};

use crate::ssh::config::resolve_ssh_host;

use crate::app::errors::CommandError;

// A single SFTP request can legitimately take longer on a high-latency link
// when reading large preview files or enumerating a large remote directory.
// Keep a finite deadline so a broken connection still recovers.
const SFTP_REQUEST_TIMEOUT_SECS: u64 = 120;

struct ClientHandler {
    hostname: String,
    port: u16,
    known_hosts: PathBuf,
}

impl client::Handler for ClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &russh::keys::ssh_key::PublicKey,
    ) -> Result<bool, Self::Error> {
        match check_known_hosts_path(
            &self.hostname,
            self.port,
            server_public_key,
            &self.known_hosts,
        ) {
            Ok(true) => Ok(true),
            Ok(false) => {
                learn_known_hosts_path(
                    &self.hostname,
                    self.port,
                    server_public_key,
                    &self.known_hosts,
                )
                .map_err(russh::Error::from)?;
                Ok(true)
            }
            Err(error) => Err(russh::Error::from(error)),
        }
    }
}

pub async fn connect_sftp(host_alias: &str) -> Result<SftpSession, CommandError> {
    let options = resolve_ssh_host(host_alias)?;
    let handler = ClientHandler {
        hostname: options.hostname.clone(),
        port: options.port,
        known_hosts: options.known_hosts,
    };
    let mut client_config = client::Config::default();
    // Keep long-lived SFTP connections detectable and reduce latency for the
    // small metadata requests that drive the file tree and saves.
    client_config.keepalive_interval = Some(std::time::Duration::from_secs(30));
    client_config.keepalive_max = 3;
    client_config.nodelay = true;
    let config = Arc::new(client_config);
    let mut session = client::connect(config, (options.hostname.as_str(), options.port), handler)
        .await
        .map_err(|error| CommandError::Ssh(error.to_string()))?;

    let mut authenticated = authenticate_with_agent(&mut session, &options.username).await?;
    let mut last_error = None;
    for identity_file in options.identity_files {
        if !identity_file.is_file() {
            continue;
        }

        let key = match load_secret_key(&identity_file, None) {
            Ok(key) => key,
            Err(error) => {
                last_error = Some(error.to_string());
                continue;
            }
        };

        let result = session
            .authenticate_publickey(
                options.username.clone(),
                PrivateKeyWithHashAlg::new(
                    Arc::new(key),
                    session.best_supported_rsa_hash().await?.flatten(),
                ),
            )
            .await
            .map_err(|error| CommandError::Ssh(error.to_string()))?;
        if result.success() {
            authenticated = true;
            break;
        }
    }

    if !authenticated {
        let detail = last_error.unwrap_or_else(|| "no usable identity file".to_string());
        return Err(CommandError::Ssh(format!(
            "SSH authentication failed for {}: {detail}",
            options.username
        )));
    }

    let channel = session
        .channel_open_session()
        .await
        .map_err(|error| CommandError::Ssh(error.to_string()))?;
    channel
        .request_subsystem(true, "sftp")
        .await
        .map_err(|error| CommandError::Ssh(error.to_string()))?;
    let mut sftp_config = SftpConfig::default();
    sftp_config.request_timeout_secs = SFTP_REQUEST_TIMEOUT_SECS;
    SftpSession::new_with_config(channel.into_stream(), sftp_config)
        .await
        .map_err(CommandError::from)
}

async fn authenticate_with_agent(
    session: &mut client::Handle<ClientHandler>,
    username: &str,
) -> Result<bool, CommandError> {
    use russh::keys::agent::client::AgentClient;

    #[cfg(windows)]
    let agent = match AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent").await {
        Ok(agent) => agent,
        Err(_) => return Ok(false),
    };

    #[cfg(not(windows))]
    let agent = match AgentClient::connect_env().await {
        Ok(agent) => agent,
        Err(_) => return Ok(false),
    };

    authenticate_agent_identities(session, username, agent).await
}

async fn authenticate_agent_identities<S>(
    session: &mut client::Handle<ClientHandler>,
    username: &str,
    mut agent: russh::keys::agent::client::AgentClient<S>,
) -> Result<bool, CommandError>
where
    S: russh::keys::agent::client::AgentStream + Send + Unpin,
{
    use russh::keys::agent::AgentIdentity;

    let identities = agent
        .request_identities()
        .await
        .map_err(|error| CommandError::Ssh(error.to_string()))?;

    for identity in identities {
        let hash = session.best_supported_rsa_hash().await?.flatten();
        let result = match identity {
            AgentIdentity::PublicKey { key, .. } => {
                session
                    .authenticate_publickey_with(username, key, hash, &mut agent)
                    .await
            }
            AgentIdentity::Certificate { certificate, .. } => {
                session
                    .authenticate_certificate_with(username, certificate, hash, &mut agent)
                    .await
            }
        }
        .map_err(|error| CommandError::Ssh(error.to_string()))?;

        if result.success() {
            return Ok(true);
        }
    }

    Ok(false)
}
