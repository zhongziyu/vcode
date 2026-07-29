use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{Arc, Mutex},
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

use tauri::{ipc::Channel, AppHandle, Emitter, Manager};

use crate::agent::types::{AgentExit, AgentOutput, AgentOutputStream};
use crate::app::state::AppState;

pub type AgentWriter = Arc<Mutex<ChildStdin>>;

const RUNTIME_PROBE_TIMEOUT: Duration = Duration::from_secs(12);
const RUNTIME_PATH_ENV: &str = "__VCODE_CODEX_PATH_ENV__";
const RUNTIME_CODEX_PATH: &str = "__VCODE_CODEX_PATH__";
const RUNTIME_CODEX_SOURCE: &str = "__VCODE_CODEX_SOURCE__";
const RUNTIME_CODEX_STDIO_ARG: &str = "__VCODE_CODEX_STDIO_ARG__";
const RUNTIME_CODEX_ERROR: &str = "__VCODE_CODEX_ERROR__";
const REMOTE_CODEX_RUNTIME_PROBE: &str = r#"
unsetopt nomatch 2>/dev/null || true

printf "__VCODE_CODEX_PATH_ENV__=%s\n" "$PATH"

vcode_codex_path=""
vcode_codex_source=""
vcode_codex_stdio_arg_supported="0"
vcode_codex_error=""

vcode_try_codex_candidate() {
  vcode_candidate=$1
  vcode_candidate_source=$2
  if [ -z "$vcode_candidate" ] || [ ! -x "$vcode_candidate" ]; then
    return 1
  fi

  vcode_candidate_app_server_output=$("$vcode_candidate" app-server --help 2>&1)
  vcode_candidate_app_server_status=$?
  if [ "$vcode_candidate_app_server_status" -eq 0 ]; then
    vcode_codex_path=$vcode_candidate
    vcode_codex_source=$vcode_candidate_source
    if printf "%s\n" "$vcode_candidate_app_server_output" | grep -q -- "--stdio"; then
      vcode_codex_stdio_arg_supported="1"
    else
      vcode_codex_stdio_arg_supported="0"
    fi
    return 0
  fi

  vcode_candidate_app_server_message=$(printf "%s\n" "$vcode_candidate_app_server_output" | sed -n '1p')
  if [ -n "$vcode_candidate_app_server_message" ]; then
    vcode_codex_error=$vcode_candidate_app_server_message
  else
    vcode_codex_error="codex app-server --help exited with $vcode_candidate_app_server_status"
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

printf "__VCODE_CODEX_PATH__=%s\n" "$vcode_codex_path"
printf "__VCODE_CODEX_SOURCE__=%s\n" "$vcode_codex_source"
printf "__VCODE_CODEX_STDIO_ARG__=%s\n" "$vcode_codex_stdio_arg_supported"
if [ -n "$vcode_codex_error" ]; then
  printf "__VCODE_CODEX_ERROR__=%s\n" "$vcode_codex_error"
fi
"#;

pub struct AgentProcess {
    child: Arc<Mutex<Child>>,
    writer: AgentWriter,
    _stdout_thread: JoinHandle<()>,
    _stderr_thread: JoinHandle<()>,
    _wait_thread: JoinHandle<()>,
}

impl std::fmt::Debug for AgentProcess {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("AgentProcess")
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct RemoteCodexRuntime {
    path_env: String,
    codex_path: String,
    source: String,
    stdio_arg_supported: bool,
}

#[derive(Debug)]
struct CapturedOutput {
    status_code: Option<i32>,
    stdout: String,
    stderr: String,
    timed_out: bool,
}

impl AgentProcess {
    pub fn spawn_remote_codex(
        agent_id: String,
        host_alias: String,
        cwd: String,
        app: AppHandle,
        output_channel: Channel<AgentOutput>,
    ) -> Result<Self, String> {
        validate_agent_host_alias(&host_alias)?;
        validate_agent_cwd(&cwd)?;
        let runtime = detect_remote_codex_runtime(&host_alias)?;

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
            .arg(&host_alias)
            .arg(remote_codex_app_server_command(&cwd, &runtime))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let mut child = command
            .spawn()
            .map_err(|error| format!("Failed to start remote Codex app-server: {error}"))?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Failed to capture Codex app-server stdin".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Failed to capture Codex app-server stdout".to_string())?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| "Failed to capture Codex app-server stderr".to_string())?;
        let child = Arc::new(Mutex::new(child));

        let stdout_thread = spawn_output_reader(
            app.clone(),
            agent_id.clone(),
            AgentOutputStream::Stdout,
            stdout,
            output_channel.clone(),
        );
        let stderr_thread = spawn_output_reader(
            app.clone(),
            agent_id.clone(),
            AgentOutputStream::Stderr,
            stderr,
            output_channel,
        );
        let wait_thread = spawn_waiter(app, agent_id, Arc::clone(&child));

        Ok(Self {
            child,
            writer: Arc::new(Mutex::new(stdin)),
            _stdout_thread: stdout_thread,
            _stderr_thread: stderr_thread,
            _wait_thread: wait_thread,
        })
    }

    pub fn writer(&self) -> AgentWriter {
        Arc::clone(&self.writer)
    }

    pub fn stop(&mut self) -> Result<(), String> {
        kill_child(&self.child)
    }
}

impl Drop for AgentProcess {
    fn drop(&mut self) {
        let _ = kill_child(&self.child);
    }
}

pub fn write_agent_input(writer: &AgentWriter, data: &str) -> Result<(), String> {
    let mut writer = writer
        .lock()
        .map_err(|_| "Codex app-server input stream is unavailable".to_string())?;
    writer
        .write_all(data.as_bytes())
        .map_err(|error| format!("Failed to write Codex app-server input: {error}"))?;
    writer
        .flush()
        .map_err(|error| format!("Failed to flush Codex app-server input: {error}"))
}

fn spawn_output_reader<R>(
    app: AppHandle,
    agent_id: String,
    stream: AgentOutputStream,
    mut reader: R,
    output_channel: Channel<AgentOutput>,
) -> JoinHandle<()>
where
    R: Read + Send + 'static,
{
    thread::spawn(move || {
        let mut buffer = [0_u8; 8192];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(byte_count) => emit_agent_output(
                    &app,
                    &agent_id,
                    stream,
                    String::from_utf8_lossy(&buffer[..byte_count]).to_string(),
                    &output_channel,
                ),
                Err(error) => {
                    emit_agent_output(
                        &app,
                        &agent_id,
                        AgentOutputStream::Stderr,
                        format!("\n[vcode Codex app-server read error: {error}]\n"),
                        &output_channel,
                    );
                    break;
                }
            }
        }
    })
}

fn spawn_waiter(app: AppHandle, agent_id: String, child: Arc<Mutex<Child>>) -> JoinHandle<()> {
    thread::spawn(move || loop {
        let wait_result = {
            let mut child = match child.lock() {
                Ok(child) => child,
                Err(_) => {
                    emit_agent_exit(
                        app,
                        AgentExit {
                            agent_id,
                            code: None,
                            message: "Codex app-server process is unavailable".to_string(),
                        },
                    );
                    return;
                }
            };

            child.try_wait()
        };

        match wait_result {
            Ok(Some(status)) => {
                emit_agent_exit(
                    app,
                    AgentExit {
                        agent_id,
                        code: status.code(),
                        message: exit_message(status.code()),
                    },
                );
                return;
            }
            Ok(None) => thread::sleep(Duration::from_millis(100)),
            Err(error) => {
                emit_agent_exit(
                    app,
                    AgentExit {
                        agent_id,
                        code: None,
                        message: format!("Codex app-server wait failed: {error}"),
                    },
                );
                return;
            }
        }
    })
}

fn emit_agent_output(
    app: &AppHandle,
    agent_id: &str,
    stream: AgentOutputStream,
    data: String,
    output_channel: &Channel<AgentOutput>,
) {
    let output = {
        let state = app.state::<AppState>();
        tauri::async_runtime::block_on(state.append_agent_output(agent_id, stream, data))
    };

    if let Some(output) = output {
        let _ = output_channel.send(output);
    }
}

fn emit_agent_exit(app: AppHandle, exit: AgentExit) {
    let state_app = app.clone();
    let state_exit = exit.clone();
    tauri::async_runtime::spawn(async move {
        let state = state_app.state::<AppState>();
        state
            .finish_agent(&state_exit.agent_id, state_exit.message.clone())
            .await;
        let _ = state_app.emit("agent_exit", state_exit);
    });
}

fn kill_child(child: &Arc<Mutex<Child>>) -> Result<(), String> {
    let mut child = child
        .lock()
        .map_err(|_| "Codex app-server process is unavailable".to_string())?;
    if child
        .try_wait()
        .map_err(|error| format!("Failed to inspect Codex app-server: {error}"))?
        .is_some()
    {
        return Ok(());
    }

    child
        .kill()
        .map_err(|error| format!("Failed to stop Codex app-server: {error}"))
}

fn detect_remote_codex_runtime(host_alias: &str) -> Result<RemoteCodexRuntime, String> {
    let output = run_ssh_capture(
        host_alias,
        interactive_login_shell_command(REMOTE_CODEX_RUNTIME_PROBE),
        RUNTIME_PROBE_TIMEOUT,
    )?;

    if !output.succeeded() {
        return Err(command_failure_message(
            "Failed to detect remote Codex runtime",
            &output,
        ));
    }

    parse_runtime_probe(&output.stdout)
}

fn parse_runtime_probe(stdout: &str) -> Result<RemoteCodexRuntime, String> {
    let path_env = probe_value(stdout, RUNTIME_PATH_ENV).unwrap_or_default();
    let codex_path = probe_value(stdout, RUNTIME_CODEX_PATH).unwrap_or_default();
    let source = probe_value(stdout, RUNTIME_CODEX_SOURCE).unwrap_or_default();
    let stdio_arg_supported =
        probe_value(stdout, RUNTIME_CODEX_STDIO_ARG).is_some_and(|value| value == "1");
    let codex_error = probe_value(stdout, RUNTIME_CODEX_ERROR).unwrap_or_default();

    if codex_path.is_empty() {
        return Err(if codex_error.is_empty() {
            "Codex app-server capable CLI was not found in the remote interactive shell".to_string()
        } else {
            codex_error
        });
    }

    validate_remote_runtime_value("remote PATH", &path_env)?;
    validate_remote_runtime_value("remote Codex path", &codex_path)?;
    validate_remote_runtime_value("remote Codex source", &source)?;

    Ok(RemoteCodexRuntime {
        path_env,
        codex_path,
        source,
        stdio_arg_supported,
    })
}

fn run_ssh_capture(
    host_alias: &str,
    remote_command: String,
    timeout: Duration,
) -> Result<CapturedOutput, String> {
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
        .arg(remote_command)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let child = command
        .spawn()
        .map_err(|error| format!("Failed to start ssh for remote Codex runtime: {error}"))?;

    wait_with_timeout(child, timeout)
}

fn wait_with_timeout(mut child: Child, timeout: Duration) -> Result<CapturedOutput, String> {
    let started_at = Instant::now();

    loop {
        match child.try_wait() {
            Ok(Some(_)) => return child_output(child, false),
            Ok(None) if started_at.elapsed() >= timeout => {
                let _ = child.kill();
                return child_output(child, true);
            }
            Ok(None) => thread::sleep(Duration::from_millis(25)),
            Err(error) => {
                let _ = child.kill();
                return Err(format!("Failed to wait for remote Codex runtime: {error}"));
            }
        }
    }
}

fn child_output(child: Child, timed_out: bool) -> Result<CapturedOutput, String> {
    let output = child
        .wait_with_output()
        .map_err(|error| format!("Failed to read remote Codex runtime output: {error}"))?;

    Ok(CapturedOutput {
        status_code: output.status.code(),
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
        timed_out,
    })
}

fn remote_codex_app_server_command(cwd: &str, runtime: &RemoteCodexRuntime) -> String {
    let cd_operand = remote_cd_operand(cwd);
    let stdio_arg = if runtime.stdio_arg_supported {
        " --stdio"
    } else {
        ""
    };
    format!(
        "export PATH={}; cd {} || {{ printf 'vcode: failed to cd to %s\\n' {} >&2; exit 1; }}; exec {} app-server -c {}{}",
        shell_quote(&runtime.path_env),
        shell_quote(&cd_operand),
        shell_quote(&cd_operand),
        shell_quote(&runtime.codex_path),
        shell_quote("sandbox_workspace_write.network_access=true"),
        stdio_arg,
    )
}

fn remote_cd_operand(cwd: &str) -> String {
    if cwd.starts_with('-') {
        format!("./{cwd}")
    } else {
        cwd.to_string()
    }
}

fn interactive_login_shell_command(command: &str) -> String {
    format!("exec \"${{SHELL:-/bin/sh}}\" -ilc {}", shell_quote(command))
}

fn probe_value(stdout: &str, key: &str) -> Option<String> {
    stdout.lines().map(str::trim).find_map(|line| {
        line.strip_prefix(key)
            .and_then(|line| line.strip_prefix('='))
            .map(ToOwned::to_owned)
    })
}

fn command_failure_message(prefix: &str, output: &CapturedOutput) -> String {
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

fn exit_message(code: Option<i32>) -> String {
    match code {
        Some(0) => "Codex app-server exited".to_string(),
        Some(code) => format!("Codex app-server exited with code {code}"),
        None => "Codex app-server exited".to_string(),
    }
}

fn first_non_empty_line(value: &str) -> Option<String> {
    value
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(ToOwned::to_owned)
}

fn validate_agent_host_alias(host_alias: &str) -> Result<(), String> {
    if host_alias.is_empty() {
        return Err("Agent host alias is empty".to_string());
    }

    if host_alias.starts_with('-') {
        return Err("Agent host alias cannot start with '-'".to_string());
    }

    if host_alias
        .chars()
        .any(|character| character.is_control() || character.is_whitespace())
    {
        return Err("Agent host alias contains invalid characters".to_string());
    }

    Ok(())
}

fn validate_agent_cwd(cwd: &str) -> Result<(), String> {
    const MAX_AGENT_CWD_BYTES: usize = 4096;

    if cwd.is_empty() {
        return Err("Agent working directory is empty".to_string());
    }

    if cwd.len() > MAX_AGENT_CWD_BYTES {
        return Err("Agent working directory is too long".to_string());
    }

    if cwd
        .chars()
        .any(|character| character == '\0' || character.is_control())
    {
        return Err("Agent working directory contains unsupported characters".to_string());
    }

    Ok(())
}

fn validate_remote_runtime_value(label: &str, value: &str) -> Result<(), String> {
    if value
        .chars()
        .any(|character| character == '\0' || character.is_control())
    {
        return Err(format!("{label} contains unsupported characters"));
    }

    Ok(())
}

fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

fn user_ssh_config_path() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from)?;
    let config_path = ssh_config_path_for_home(&home);
    config_path.is_file().then_some(config_path)
}

fn ssh_config_path_for_home(home: &Path) -> PathBuf {
    home.join(".ssh").join("config")
}

impl CapturedOutput {
    fn succeeded(&self) -> bool {
        self.status_code == Some(0) && !self.timed_out
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::{
        interactive_login_shell_command, parse_runtime_probe, remote_cd_operand,
        remote_codex_app_server_command, shell_quote, ssh_config_path_for_home, validate_agent_cwd,
        validate_agent_host_alias, RemoteCodexRuntime,
    };

    #[test]
    fn parses_runtime_probe_with_shell_noise() {
        let runtime = parse_runtime_probe(
            "hello\n__VCODE_CODEX_PATH_ENV__=/usr/local/node/bin:/usr/bin\n__VCODE_CODEX_PATH__=/usr/local/node/bin/codex\n__VCODE_CODEX_SOURCE__=path\n__VCODE_CODEX_STDIO_ARG__=1\n",
        )
        .unwrap();

        assert_eq!(
            runtime,
            RemoteCodexRuntime {
                path_env: "/usr/local/node/bin:/usr/bin".to_string(),
                codex_path: "/usr/local/node/bin/codex".to_string(),
                source: "path".to_string(),
                stdio_arg_supported: true,
            }
        );
    }

    #[test]
    fn parses_runtime_probe_with_vscode_server_bundled_codex() {
        let runtime = parse_runtime_probe(
            "__VCODE_CODEX_PATH_ENV__=/usr/bin\n__VCODE_CODEX_PATH__=/home/ubuntu/.vscode-server/extensions/openai.chatgpt-26.721.41059-linux-x64/bin/linux-x86_64/codex\n__VCODE_CODEX_SOURCE__=vscode-server\n",
        )
        .unwrap();

        assert_eq!(
            runtime,
            RemoteCodexRuntime {
                path_env: "/usr/bin".to_string(),
                codex_path: "/home/ubuntu/.vscode-server/extensions/openai.chatgpt-26.721.41059-linux-x64/bin/linux-x86_64/codex".to_string(),
                source: "vscode-server".to_string(),
                stdio_arg_supported: false,
            }
        );
    }

    #[test]
    fn rejects_missing_codex_runtime_path() {
        let error = parse_runtime_probe("__VCODE_CODEX_PATH_ENV__=/usr/bin\n").unwrap_err();

        assert_eq!(
            error,
            "Codex app-server capable CLI was not found in the remote interactive shell",
        );
    }

    #[test]
    fn reports_runtime_app_server_probe_error() {
        let error = parse_runtime_probe(
            "__VCODE_CODEX_PATH_ENV__=/usr/bin\n__VCODE_CODEX_PATH__=\n__VCODE_CODEX_ERROR__=codex app-server --help exited with 127\n",
        )
        .unwrap_err();

        assert_eq!(error, "codex app-server --help exited with 127",);
    }

    #[test]
    fn builds_clean_app_server_command() {
        let command = remote_codex_app_server_command(
            "/work/it's here",
            &RemoteCodexRuntime {
                path_env: "/usr/local/node/bin:/usr/bin".to_string(),
                codex_path: "/usr/local/node/bin/codex".to_string(),
                source: "path".to_string(),
                stdio_arg_supported: true,
            },
        );

        assert_eq!(
            command,
            "export PATH='/usr/local/node/bin:/usr/bin'; cd '/work/it'\\''s here' || { printf 'vcode: failed to cd to %s\\n' '/work/it'\\''s here' >&2; exit 1; }; exec '/usr/local/node/bin/codex' app-server -c 'sandbox_workspace_write.network_access=true' --stdio",
        );
    }

    #[test]
    fn builds_app_server_command_with_vscode_server_bundled_codex() {
        let command = remote_codex_app_server_command(
            "/home/ubuntu/project",
            &RemoteCodexRuntime {
                path_env: "/usr/bin".to_string(),
                codex_path: "/home/ubuntu/.vscode-server/extensions/openai.chatgpt-26.721.41059-linux-x64/bin/linux-x86_64/codex".to_string(),
                source: "vscode-server".to_string(),
                stdio_arg_supported: true,
            },
        );

        assert_eq!(
            command,
            "export PATH='/usr/bin'; cd '/home/ubuntu/project' || { printf 'vcode: failed to cd to %s\\n' '/home/ubuntu/project' >&2; exit 1; }; exec '/home/ubuntu/.vscode-server/extensions/openai.chatgpt-26.721.41059-linux-x64/bin/linux-x86_64/codex' app-server -c 'sandbox_workspace_write.network_access=true' --stdio",
        );
    }

    #[test]
    fn omits_stdio_arg_when_remote_codex_does_not_support_it() {
        let command = remote_codex_app_server_command(
            "/home/ubuntu/project",
            &RemoteCodexRuntime {
                path_env: "/usr/bin".to_string(),
                codex_path: "/usr/bin/codex".to_string(),
                source: "path".to_string(),
                stdio_arg_supported: false,
            },
        );

        assert_eq!(
            command,
            "export PATH='/usr/bin'; cd '/home/ubuntu/project' || { printf 'vcode: failed to cd to %s\\n' '/home/ubuntu/project' >&2; exit 1; }; exec '/usr/bin/codex' app-server -c 'sandbox_workspace_write.network_access=true'",
        );
    }

    #[test]
    fn builds_interactive_login_probe_commands() {
        assert_eq!(
            interactive_login_shell_command("printf 'hello'\n"),
            "exec \"${SHELL:-/bin/sh}\" -ilc 'printf '\\''hello'\\''\n'",
        );
    }

    #[test]
    fn validates_agent_host_aliases_before_spawning_ssh() {
        assert!(validate_agent_host_alias("dev").is_ok());
        assert!(validate_agent_host_alias("zzy@dev").is_ok());
        assert!(validate_agent_host_alias("").is_err());
        assert!(validate_agent_host_alias("-oProxyCommand=bad").is_err());
        assert!(validate_agent_host_alias("dev prod").is_err());
        assert!(validate_agent_host_alias("dev\nprod").is_err());
    }

    #[test]
    fn validates_agent_working_directories_before_spawning_ssh() {
        assert!(validate_agent_cwd(".").is_ok());
        assert!(validate_agent_cwd("/ssd/shuhe/main/test/output").is_ok());
        assert!(validate_agent_cwd("").is_err());
        assert!(validate_agent_cwd("/tmp/project\nbad").is_err());
        assert!(validate_agent_cwd(&"a".repeat(4097)).is_err());
    }

    #[test]
    fn prefixes_dash_started_relative_cd_operands() {
        assert_eq!(remote_cd_operand("-logs"), "./-logs");
        assert_eq!(remote_cd_operand("/work/-logs"), "/work/-logs");
    }

    #[test]
    fn quotes_shell_values() {
        assert_eq!(shell_quote("/work/output"), "'/work/output'");
        assert_eq!(shell_quote("/work/it's here"), "'/work/it'\\''s here'");
    }

    #[test]
    fn resolves_user_ssh_config_path() {
        assert_eq!(
            ssh_config_path_for_home(Path::new("/home/zzy")),
            Path::new("/home/zzy").join(".ssh").join("config"),
        );
    }
}
