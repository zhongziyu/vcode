use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshHost {
    pub alias: String,
    pub source: String,
}

#[derive(Debug, Clone)]
pub struct SshConnectionOptions {
    pub hostname: String,
    pub port: u16,
    pub username: String,
    pub identity_files: Vec<PathBuf>,
    pub known_hosts: PathBuf,
}

pub fn read_ssh_hosts() -> std::io::Result<Vec<SshHost>> {
    let Some(home) = home_dir() else {
        return Ok(Vec::new());
    };

    let config_path = home.join(".ssh").join("config");
    read_ssh_hosts_from_file(&config_path)
}

pub fn resolve_ssh_host(alias: &str) -> std::io::Result<SshConnectionOptions> {
    validate_host_alias(alias)?;

    let mut command = Command::new("ssh");
    command.arg("-G");
    if let Some(config_path) = user_ssh_config_path() {
        command.arg("-F").arg(config_path);
    }
    let output = command.arg(alias).output()?;
    if !output.status.success() {
        return Err(std::io::Error::other(
            String::from_utf8_lossy(&output.stderr).trim().to_string(),
        ));
    }

    let mut hostname = None;
    let mut port = None;
    let mut username = None;
    let mut identity_files = Vec::new();
    let mut proxy = None;

    for line in String::from_utf8_lossy(&output.stdout).lines() {
        let mut fields = line.split_whitespace();
        let Some(key) = fields.next() else { continue };
        let Some(value) = fields.next() else { continue };
        match key {
            "hostname" => hostname = Some(value.to_string()),
            "port" => port = value.parse::<u16>().ok(),
            "user" => username = Some(value.to_string()),
            "identityfile" if value != "none" => {
                let path = expand_home_path(value);
                if !identity_files.contains(&path) {
                    identity_files.push(path);
                }
            }
            "proxycommand" if value != "none" => proxy = Some(value.to_string()),
            "proxyjump" if value != "none" => proxy = Some(value.to_string()),
            _ => {}
        }
    }

    if let Some(proxy) = proxy {
        return Err(std::io::Error::new(
            std::io::ErrorKind::Unsupported,
            format!("SSH proxy configuration is not supported yet: {proxy}"),
        ));
    }

    let home = home_dir().ok_or_else(|| {
        std::io::Error::new(
            std::io::ErrorKind::NotFound,
            "user home directory is unavailable",
        )
    })?;

    Ok(SshConnectionOptions {
        hostname: hostname.unwrap_or_else(|| alias.to_string()),
        port: port.unwrap_or(22),
        username: username.unwrap_or_else(|| {
            std::env::var("USERNAME")
                .or_else(|_| std::env::var("USER"))
                .unwrap_or_else(|_| "root".to_string())
        }),
        identity_files,
        known_hosts: home.join(".ssh").join("known_hosts"),
    })
}

fn read_ssh_hosts_from_file(path: &Path) -> std::io::Result<Vec<SshHost>> {
    if !path.exists() {
        return Ok(Vec::new());
    }

    let content = fs::read_to_string(path)?;
    let source = path.display().to_string();
    let mut hosts = Vec::new();

    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }

        let mut parts = trimmed.split_whitespace();
        let Some(keyword) = parts.next() else {
            continue;
        };

        if !keyword.eq_ignore_ascii_case("host") {
            continue;
        }

        for alias in parts {
            if alias.starts_with('#') {
                break;
            }

            if alias.contains('*')
                || alias.contains('?')
                || alias.starts_with('!')
                || alias.starts_with('-')
            {
                continue;
            }

            hosts.push(SshHost {
                alias: alias.to_string(),
                source: source.clone(),
            });
        }
    }

    hosts.sort_by(|left, right| left.alias.cmp(&right.alias));
    hosts.dedup_by(|left, right| left.alias == right.alias);
    Ok(hosts)
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

fn user_ssh_config_path() -> Option<PathBuf> {
    home_dir()
        .map(|home| home.join(".ssh").join("config"))
        .filter(|path| path.is_file())
}

fn validate_host_alias(alias: &str) -> std::io::Result<()> {
    if alias.is_empty() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "SSH host alias is empty",
        ));
    }

    if alias.starts_with('-') {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "SSH host alias cannot start with '-'",
        ));
    }

    if alias
        .chars()
        .any(|character| character.is_control() || character.is_whitespace())
    {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "SSH host alias contains invalid characters",
        ));
    }

    Ok(())
}

fn expand_home_path(value: &str) -> PathBuf {
    if value == "~" {
        return home_dir().unwrap_or_else(|| PathBuf::from(value));
    }

    if let Some(suffix) = value.strip_prefix("~/") {
        return home_dir()
            .map(|home| home.join(suffix))
            .unwrap_or_else(|| PathBuf::from(value));
    }

    PathBuf::from(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ignores_patterns_and_comments() {
        let temp = std::env::temp_dir().join("vcode-ssh-config-test");
        fs::write(
            &temp,
            "\n# comment\nHost prod dev *.internal !ignored # inline comment\n  User zzy\nHost test\n",
        )
        .unwrap();

        let hosts = read_ssh_hosts_from_file(&temp).unwrap();
        fs::remove_file(&temp).unwrap();

        let aliases = hosts.into_iter().map(|host| host.alias).collect::<Vec<_>>();
        assert_eq!(aliases, vec!["dev", "prod", "test"]);
    }

    #[test]
    fn rejects_aliases_that_can_be_parsed_as_ssh_options() {
        assert!(validate_host_alias("dev").is_ok());
        assert!(validate_host_alias("").is_err());
        assert!(validate_host_alias("-oProxyCommand=bad").is_err());
        assert!(validate_host_alias("dev prod").is_err());
    }
}
