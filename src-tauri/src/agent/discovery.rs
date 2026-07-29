use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

use serde::Serialize;

const DISCOVERY_COMMAND_TIMEOUT: Duration = Duration::from_secs(12);
const PROBE_FOUND: &str = "__VCODE_CODEX_FOUND__";
const PROBE_PATH: &str = "__VCODE_CODEX_PATH__";
const PROBE_SOURCE: &str = "__VCODE_CODEX_SOURCE__";
const PROBE_VERSION: &str = "__VCODE_CODEX_VERSION__";
const PROBE_APP_SERVER: &str = "__VCODE_CODEX_APP_SERVER__";
const PROBE_ERROR: &str = "__VCODE_CODEX_ERROR__";
const REMOTE_CODEX_PROBE: &str = r#"
unsetopt nomatch 2>/dev/null || true

vcode_codex_found_path=""
vcode_codex_found_source=""
vcode_codex_found_version=""
vcode_codex_found_app_server_error=""
vcode_codex_path=""
vcode_codex_source=""
vcode_codex_version=""
vcode_codex_app_server_error=""

vcode_try_codex_candidate() {
  vcode_candidate=$1
  vcode_candidate_source=$2
  if [ -z "$vcode_candidate" ] || [ ! -x "$vcode_candidate" ]; then
    return 1
  fi

  vcode_candidate_version_output=$("$vcode_candidate" --version 2>&1)
  vcode_candidate_version=$(printf "%s\n" "$vcode_candidate_version_output" | sed -n '1p')
  if [ -z "$vcode_codex_found_path" ]; then
    vcode_codex_found_path=$vcode_candidate
    vcode_codex_found_source=$vcode_candidate_source
    vcode_codex_found_version=$vcode_candidate_version
  fi

  vcode_candidate_app_server_output=$("$vcode_candidate" app-server --help 2>&1)
  vcode_candidate_app_server_status=$?
  if [ "$vcode_candidate_app_server_status" -eq 0 ]; then
    vcode_codex_path=$vcode_candidate
    vcode_codex_source=$vcode_candidate_source
    vcode_codex_version=$vcode_candidate_version
    return 0
  fi

  vcode_candidate_app_server_message=$(printf "%s\n" "$vcode_candidate_app_server_output" | sed -n '1p')
  if [ -n "$vcode_candidate_app_server_message" ]; then
    vcode_codex_app_server_error=$vcode_candidate_app_server_message
  else
    vcode_codex_app_server_error="codex app-server --help exited with $vcode_candidate_app_server_status"
  fi
  if [ "$vcode_codex_found_path" = "$vcode_candidate" ]; then
    vcode_codex_found_app_server_error=$vcode_codex_app_server_error
  fi
  return 1
}

vcode_path_candidate=$(command -v codex 2>/dev/null || true)
if vcode_try_codex_candidate "$vcode_path_candidate" "path"; then
  :
else
  for vcode_candidate in \
    "$HOME"/.vscode-server/extensions/openai.chatgpt-*/bin/linux-*/codex \
    "$HOME"/.vscode-server/extensions/openai.codex-*/bin/linux-*/codex
  do
    if vcode_try_codex_candidate "$vcode_candidate" "vscode-server"; then
      break
    fi
  done
fi

if [ -z "$vcode_codex_path" ]; then
  for vcode_candidate in \
    "$HOME"/.vscode-server-insiders/extensions/openai.chatgpt-*/bin/linux-*/codex \
    "$HOME"/.vscode-server-insiders/extensions/openai.codex-*/bin/linux-*/codex
  do
    if vcode_try_codex_candidate "$vcode_candidate" "vscode-server-insiders"; then
      break
    fi
  done
fi

if [ -z "$vcode_codex_path" ] && [ -n "$vcode_codex_found_path" ]; then
  vcode_codex_path=$vcode_codex_found_path
  vcode_codex_source=$vcode_codex_found_source
  vcode_codex_version=$vcode_codex_found_version
  vcode_codex_app_server_error=$vcode_codex_found_app_server_error
fi

if [ -z "$vcode_codex_path" ]; then
  printf "__VCODE_CODEX_FOUND__=0\n"
  exit 0
fi

printf "__VCODE_CODEX_FOUND__=1\n"
printf "__VCODE_CODEX_PATH__=%s\n" "$vcode_codex_path"
printf "__VCODE_CODEX_SOURCE__=%s\n" "$vcode_codex_source"
printf "__VCODE_CODEX_VERSION__=%s\n" "$vcode_codex_version"

if [ "$vcode_codex_path" = "$vcode_codex_found_path" ] && [ -n "$vcode_codex_app_server_error" ]; then
  printf "__VCODE_CODEX_APP_SERVER__=0\n"
  printf "__VCODE_CODEX_ERROR__=%s\n" "$vcode_codex_app_server_error"
else
  printf "__VCODE_CODEX_APP_SERVER__=1\n"
fi
"#;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteCodexDetection {
    pub found: bool,
    pub path: Option<String>,
    pub source: Option<String>,
    pub version: Option<String>,
    pub app_server_supported: bool,
    pub error: Option<String>,
}

#[derive(Debug)]
struct SshCommandOutput {
    status_code: Option<i32>,
    stdout: String,
    stderr: String,
    timed_out: bool,
}

#[derive(Debug, Clone, Copy)]
enum RemoteShellMode {
    Login,
    InteractiveLogin,
}

pub async fn detect_remote_codex(host_alias: String) -> RemoteCodexDetection {
    if let Err(message) = validate_ssh_host_alias(&host_alias) {
        return RemoteCodexDetection::unavailable(message);
    }

    match run_ssh_capture(
        host_alias.clone(),
        REMOTE_CODEX_PROBE,
        RemoteShellMode::Login,
    )
    .await
    {
        Ok(output) if output.succeeded() => {
            let detection = parse_detection_output(&output.stdout);
            if detection.app_server_supported {
                return detection;
            }

            detect_remote_codex_with_interactive_shell(host_alias, detection).await
        }
        Ok(output) => RemoteCodexDetection::unavailable(command_failure_message(
            "Remote Codex detection failed",
            &output,
        )),
        Err(message) => RemoteCodexDetection::unavailable(message),
    }
}

async fn detect_remote_codex_with_interactive_shell(
    host_alias: String,
    login_detection: RemoteCodexDetection,
) -> RemoteCodexDetection {
    match run_ssh_capture(
        host_alias,
        REMOTE_CODEX_PROBE,
        RemoteShellMode::InteractiveLogin,
    )
    .await
    {
        Ok(output) if output.succeeded() => {
            let detection = parse_detection_output(&output.stdout);
            if detection.app_server_supported {
                detection
            } else {
                login_detection
            }
        }
        _ => login_detection,
    }
}

fn parse_detection_output(stdout: &str) -> RemoteCodexDetection {
    let values = parse_probe_values(stdout);
    let found = values.get(PROBE_FOUND).is_some_and(|value| value == "1");

    if !found {
        return RemoteCodexDetection::unavailable(
            "Codex CLI was not found on the remote PATH".to_string(),
        );
    }

    let app_server_supported = values
        .get(PROBE_APP_SERVER)
        .is_some_and(|value| value == "1");
    let error = if app_server_supported {
        None
    } else {
        Some(
            values
                .get(PROBE_ERROR)
                .filter(|value| !value.is_empty())
                .cloned()
                .unwrap_or_else(|| {
                    "Codex CLI is installed, but app-server is unavailable".to_string()
                }),
        )
    };

    RemoteCodexDetection {
        found: true,
        path: values
            .get(PROBE_PATH)
            .filter(|value| !value.is_empty())
            .cloned(),
        source: values
            .get(PROBE_SOURCE)
            .filter(|value| !value.is_empty())
            .cloned(),
        version: values
            .get(PROBE_VERSION)
            .filter(|value| !value.is_empty())
            .cloned(),
        app_server_supported,
        error,
    }
}

fn parse_probe_values(stdout: &str) -> HashMap<&'static str, String> {
    let mut values = HashMap::new();

    for line in stdout.lines().map(str::trim) {
        for key in [
            PROBE_FOUND,
            PROBE_PATH,
            PROBE_SOURCE,
            PROBE_VERSION,
            PROBE_APP_SERVER,
            PROBE_ERROR,
        ] {
            let Some(value) = line
                .strip_prefix(key)
                .and_then(|line| line.strip_prefix('='))
            else {
                continue;
            };

            values.insert(key, value.to_string());
        }
    }

    values
}

async fn run_ssh_capture(
    host_alias: String,
    remote_command: &'static str,
    shell_mode: RemoteShellMode,
) -> Result<SshCommandOutput, String> {
    tauri::async_runtime::spawn_blocking(move || {
        run_ssh_capture_blocking(
            &host_alias,
            remote_command,
            shell_mode,
            DISCOVERY_COMMAND_TIMEOUT,
        )
    })
    .await
    .map_err(|error| format!("Remote Codex detection task failed: {error}"))?
}

fn run_ssh_capture_blocking(
    host_alias: &str,
    remote_command: &str,
    shell_mode: RemoteShellMode,
    timeout: Duration,
) -> Result<SshCommandOutput, String> {
    let mut command = Command::new("ssh");
    if let Some(config_path) = user_ssh_config_path() {
        command.arg("-F");
        command.arg(config_path);
    }
    command
        .arg("-o")
        .arg("BatchMode=yes")
        .arg("-o")
        .arg("ConnectTimeout=8")
        .arg(host_alias)
        .arg(shell_remote_command(remote_command, shell_mode))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let child = command
        .spawn()
        .map_err(|error| format!("Failed to start ssh for Codex detection: {error}"))?;

    wait_with_timeout(child, timeout)
}

fn wait_with_timeout(
    mut child: std::process::Child,
    timeout: Duration,
) -> Result<SshCommandOutput, String> {
    let started_at = Instant::now();

    loop {
        match child.try_wait() {
            Ok(Some(_)) => {
                return child_output(child, false);
            }
            Ok(None) if started_at.elapsed() >= timeout => {
                let _ = child.kill();
                return child_output(child, true);
            }
            Ok(None) => {
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(error) => {
                let _ = child.kill();
                return Err(format!("Failed to wait for ssh Codex detection: {error}"));
            }
        }
    }
}

fn child_output(child: std::process::Child, timed_out: bool) -> Result<SshCommandOutput, String> {
    let output = child
        .wait_with_output()
        .map_err(|error| format!("Failed to read ssh Codex detection output: {error}"))?;

    Ok(SshCommandOutput {
        status_code: output.status.code(),
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
        timed_out,
    })
}

fn command_failure_message(prefix: &str, output: &SshCommandOutput) -> String {
    if output.timed_out {
        return format!("{prefix}: command timed out");
    }

    let detail = first_non_empty_line(&output.stderr)
        .or_else(|| first_non_empty_line(&output.stdout))
        .unwrap_or_else(|| {
            output
                .status_code
                .map(|code| format!("exit code {code}"))
                .unwrap_or_else(|| "remote command failed".to_string())
        });

    format!("{prefix}: {detail}")
}

fn first_non_empty_line(value: &str) -> Option<String> {
    value
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(ToOwned::to_owned)
}

fn shell_remote_command(command: &str, mode: RemoteShellMode) -> String {
    let flags = match mode {
        RemoteShellMode::Login => "-lc",
        RemoteShellMode::InteractiveLogin => "-ilc",
    };
    format!(
        "exec \"${{SHELL:-/bin/sh}}\" {flags} {}",
        shell_quote(command)
    )
}

fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

fn validate_ssh_host_alias(host_alias: &str) -> Result<(), String> {
    if host_alias.is_empty() {
        return Err("SSH host alias is empty".to_string());
    }

    if host_alias.starts_with('-') {
        return Err("SSH host alias cannot start with '-'".to_string());
    }

    if host_alias
        .chars()
        .any(|character| character.is_control() || character.is_whitespace())
    {
        return Err("SSH host alias contains invalid characters".to_string());
    }

    Ok(())
}

fn user_ssh_config_path() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from)?;
    let config_path = ssh_config_path_for_home(&home);
    config_path.is_file().then_some(config_path)
}

fn ssh_config_path_for_home(home: &Path) -> PathBuf {
    home.join(".ssh").join("config")
}

impl RemoteCodexDetection {
    fn unavailable(error: String) -> Self {
        Self {
            found: false,
            path: None,
            source: None,
            version: None,
            app_server_supported: false,
            error: Some(error),
        }
    }
}

impl SshCommandOutput {
    fn succeeded(&self) -> bool {
        self.status_code == Some(0) && !self.timed_out
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::{
        command_failure_message, first_non_empty_line, parse_detection_output,
        shell_remote_command, ssh_config_path_for_home, validate_ssh_host_alias,
        RemoteCodexDetection, RemoteShellMode, SshCommandOutput,
    };

    #[test]
    fn validates_ssh_host_aliases_before_running_detection() {
        assert!(validate_ssh_host_alias("dev").is_ok());
        assert!(validate_ssh_host_alias("zzy@dev").is_ok());
        assert!(validate_ssh_host_alias("").is_err());
        assert!(validate_ssh_host_alias("-oProxyCommand=bad").is_err());
        assert!(validate_ssh_host_alias("dev prod").is_err());
        assert!(validate_ssh_host_alias("dev\nprod").is_err());
    }

    #[test]
    fn takes_first_non_empty_output_line() {
        assert_eq!(
            first_non_empty_line("\n  codex 1.2.3\nextra\n"),
            Some("codex 1.2.3".to_string())
        );
        assert_eq!(first_non_empty_line("\n  \n"), None);
    }

    #[test]
    fn parses_codex_probe_output_with_extra_shell_noise() {
        let detection = parse_detection_output(
            "welcome\n__VCODE_CODEX_FOUND__=1\n__VCODE_CODEX_PATH__=/home/zzy/.local/bin/codex\n__VCODE_CODEX_SOURCE__=path\n__VCODE_CODEX_VERSION__=codex 1.2.3\n__VCODE_CODEX_APP_SERVER__=1\n",
        );

        assert_eq!(
            detection,
            RemoteCodexDetection {
                found: true,
                path: Some("/home/zzy/.local/bin/codex".to_string()),
                source: Some("path".to_string()),
                version: Some("codex 1.2.3".to_string()),
                app_server_supported: true,
                error: None,
            }
        );
    }

    #[test]
    fn parses_vscode_server_bundled_codex_probe_output() {
        let detection = parse_detection_output(
            "__VCODE_CODEX_FOUND__=1\n__VCODE_CODEX_PATH__=/home/ubuntu/.vscode-server/extensions/openai.chatgpt-26.721.41059-linux-x64/bin/linux-x86_64/codex\n__VCODE_CODEX_SOURCE__=vscode-server\n__VCODE_CODEX_VERSION__=codex-cli 0.144.5\n__VCODE_CODEX_APP_SERVER__=1\n",
        );

        assert_eq!(
            detection,
            RemoteCodexDetection {
                found: true,
                path: Some("/home/ubuntu/.vscode-server/extensions/openai.chatgpt-26.721.41059-linux-x64/bin/linux-x86_64/codex".to_string()),
                source: Some("vscode-server".to_string()),
                version: Some("codex-cli 0.144.5".to_string()),
                app_server_supported: true,
                error: None,
            }
        );
    }

    #[test]
    fn parses_missing_app_server_probe_output() {
        let detection = parse_detection_output(
            "__VCODE_CODEX_FOUND__=1\n__VCODE_CODEX_PATH__=/usr/bin/codex\n__VCODE_CODEX_APP_SERVER__=0\n__VCODE_CODEX_ERROR__=/usr/bin/env: node: No such file or directory\n",
        );

        assert_eq!(detection.found, true);
        assert_eq!(detection.app_server_supported, false);
        assert_eq!(
            detection.error,
            Some("/usr/bin/env: node: No such file or directory".to_string())
        );
    }

    #[test]
    fn builds_shell_remote_commands() {
        assert_eq!(
            shell_remote_command("printf 'hello'\n", RemoteShellMode::Login),
            "exec \"${SHELL:-/bin/sh}\" -lc 'printf '\\''hello'\\''\n'"
        );
        assert_eq!(
            shell_remote_command("printf 'hello'\n", RemoteShellMode::InteractiveLogin),
            "exec \"${SHELL:-/bin/sh}\" -ilc 'printf '\\''hello'\\''\n'"
        );
    }

    #[test]
    fn summarizes_failed_detection_output() {
        let output = SshCommandOutput {
            status_code: Some(127),
            stdout: String::new(),
            stderr: "codex: command not found\nmore details\n".to_string(),
            timed_out: false,
        };

        assert_eq!(
            command_failure_message("Codex CLI was not found", &output),
            "Codex CLI was not found: codex: command not found"
        );
    }

    #[test]
    fn summarizes_timeout_before_stderr() {
        let output = SshCommandOutput {
            status_code: None,
            stdout: String::new(),
            stderr: "ignored".to_string(),
            timed_out: true,
        };

        assert_eq!(
            command_failure_message("Codex CLI probe failed", &output),
            "Codex CLI probe failed: command timed out"
        );
    }

    #[test]
    fn resolves_user_ssh_config_path() {
        assert_eq!(
            ssh_config_path_for_home(Path::new("/home/zzy")),
            Path::new("/home/zzy").join(".ssh").join("config"),
        );
    }
}
