use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshHost {
    pub alias: String,
    pub source: String,
}

pub fn read_ssh_hosts() -> std::io::Result<Vec<SshHost>> {
    let Some(home) = home_dir() else {
        return Ok(Vec::new());
    };

    let config_path = home.join(".ssh").join("config");
    read_ssh_hosts_from_file(&config_path)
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
            if alias.contains('*') || alias.contains('?') || alias == "!" {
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
    std::env::var_os("HOME").map(PathBuf::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ignores_patterns_and_comments() {
        let temp = std::env::temp_dir().join("vcode-ssh-config-test");
        fs::write(
            &temp,
            "\n# comment\nHost prod dev *.internal\n  User zzy\nHost test\n",
        )
        .unwrap();

        let hosts = read_ssh_hosts_from_file(&temp).unwrap();
        fs::remove_file(&temp).unwrap();

        let aliases = hosts.into_iter().map(|host| host.alias).collect::<Vec<_>>();
        assert_eq!(aliases, vec!["dev", "prod", "test"]);
    }
}
