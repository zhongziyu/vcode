use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    thread::{self, JoinHandle},
};

use portable_pty::{ChildKiller, CommandBuilder, MasterPty, NativePtySystem, PtySize, PtySystem};
use tauri::{ipc::Channel, AppHandle, Emitter, Manager};

use crate::app::state::AppState;
use crate::terminal::types::{TerminalExit, TerminalOutput, TerminalSize};

pub type TerminalWriter = Arc<Mutex<Box<dyn Write + Send>>>;

pub struct TerminalProcess {
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: TerminalWriter,
    killer: Box<dyn ChildKiller + Send + Sync>,
    _reader_thread: JoinHandle<()>,
    _wait_thread: JoinHandle<()>,
}

impl std::fmt::Debug for TerminalProcess {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("TerminalProcess")
            .finish_non_exhaustive()
    }
}

impl TerminalProcess {
    pub fn spawn_ssh(
        terminal_id: String,
        host_alias: String,
        cwd: String,
        size: TerminalSize,
        app: AppHandle,
        output_channel: Channel<TerminalOutput>,
    ) -> Result<Self, String> {
        validate_terminal_host_alias(&host_alias)?;
        validate_terminal_cwd(&cwd)?;

        let pty_system = NativePtySystem::default();
        let pair = pty_system
            .openpty(pty_size(size))
            .map_err(|error| format!("Failed to open terminal PTY: {error}"))?;
        let mut command = CommandBuilder::new("ssh");
        if let Some(config_path) = user_ssh_config_path() {
            command.arg("-F");
            command.arg(config_path);
        }
        command.arg("-tt");
        command.arg(&host_alias);
        command.env("TERM", "xterm-256color");

        let mut child = pair
            .slave
            .spawn_command(command)
            .map_err(|error| format!("Failed to start ssh terminal: {error}"))?;
        let mut killer = child.clone_killer();
        drop(pair.slave);

        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|error| format!("Failed to read terminal output: {error}"))?;
        let writer =
            Arc::new(Mutex::new(pair.master.take_writer().map_err(|error| {
                format!("Failed to write terminal input: {error}")
            })?));
        if let Some(initial_input) = terminal_cwd_bootstrap_input(&cwd) {
            if let Err(message) = write_terminal_input(&writer, &initial_input) {
                let _ = killer.kill();
                return Err(format!(
                    "Failed to initialize terminal directory: {message}"
                ));
            }
        }

        let output_app = app.clone();
        let output_terminal_id = terminal_id.clone();
        let output_channel = output_channel.clone();
        let reader_thread = thread::spawn(move || {
            let mut buffer = [0_u8; 8192];
            loop {
                match reader.read(&mut buffer) {
                    Ok(0) => break,
                    Ok(byte_count) => {
                        emit_terminal_output(
                            &output_app,
                            &output_terminal_id,
                            String::from_utf8_lossy(&buffer[..byte_count]).to_string(),
                            &output_channel,
                        );
                    }
                    Err(error) => {
                        emit_terminal_output(
                            &output_app,
                            &output_terminal_id,
                            format!("\r\n[vcode terminal read error: {error}]\r\n"),
                            &output_channel,
                        );
                        break;
                    }
                }
            }
        });

        let wait_thread = thread::spawn(move || {
            let exit = match child.wait() {
                Ok(status) => {
                    let code = i32::try_from(status.exit_code()).ok();
                    let message = if let Some(signal) = status.signal() {
                        format!("Exited by signal: {signal}")
                    } else if status.success() {
                        "Exited".to_string()
                    } else {
                        format!("Exited with code {}", status.exit_code())
                    };

                    TerminalExit {
                        terminal_id: terminal_id.clone(),
                        code,
                        message,
                    }
                }
                Err(error) => TerminalExit {
                    terminal_id: terminal_id.clone(),
                    code: None,
                    message: format!("Terminal wait failed: {error}"),
                },
            };

            emit_terminal_exit(app, exit);
        });

        Ok(Self {
            master: Mutex::new(pair.master),
            writer,
            killer,
            _reader_thread: reader_thread,
            _wait_thread: wait_thread,
        })
    }

    pub fn writer(&self) -> TerminalWriter {
        Arc::clone(&self.writer)
    }

    pub fn resize(&self, size: TerminalSize) -> Result<(), String> {
        let master = self
            .master
            .lock()
            .map_err(|_| "Terminal PTY is unavailable".to_string())?;
        master
            .resize(pty_size(size))
            .map_err(|error| format!("Failed to resize terminal: {error}"))
    }

    pub fn stop(&mut self) -> Result<(), String> {
        self.killer
            .kill()
            .map_err(|error| format!("Failed to stop terminal: {error}"))
    }
}

impl Drop for TerminalProcess {
    fn drop(&mut self) {
        let _ = self.killer.kill();
    }
}

pub fn write_terminal_input(writer: &TerminalWriter, data: &str) -> Result<(), String> {
    let mut writer = writer
        .lock()
        .map_err(|_| "Terminal input stream is unavailable".to_string())?;
    writer
        .write_all(data.as_bytes())
        .map_err(|error| format!("Failed to write terminal input: {error}"))?;
    writer
        .flush()
        .map_err(|error| format!("Failed to flush terminal input: {error}"))
}

fn pty_size(size: TerminalSize) -> PtySize {
    PtySize {
        rows: size.rows,
        cols: size.cols,
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn user_ssh_config_path() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from)?;
    let config_path = ssh_config_path_for_home(&home);
    config_path.is_file().then_some(config_path)
}

fn ssh_config_path_for_home(home: &Path) -> PathBuf {
    home.join(".ssh").join("config")
}

fn emit_terminal_output(
    app: &AppHandle,
    terminal_id: &str,
    data: String,
    output_channel: &Channel<TerminalOutput>,
) {
    let output = {
        let state = app.state::<AppState>();
        tauri::async_runtime::block_on(state.append_terminal_output(terminal_id, data))
    };

    if let Some(output) = output {
        let _ = output_channel.send(output);
    }
}

fn emit_terminal_exit(app: AppHandle, exit: TerminalExit) {
    let state_app = app.clone();
    let state_exit = exit.clone();
    tauri::async_runtime::spawn(async move {
        let state = state_app.state::<AppState>();
        state
            .finish_terminal(&state_exit.terminal_id, state_exit.message.clone())
            .await;
        let _ = state_app.emit("terminal_exit", state_exit);
    });
}

fn validate_terminal_host_alias(host_alias: &str) -> Result<(), String> {
    if host_alias.is_empty() {
        return Err("Terminal host alias is empty".to_string());
    }

    if host_alias.starts_with('-') {
        return Err("Terminal host alias cannot start with '-'".to_string());
    }

    if host_alias
        .chars()
        .any(|character| character.is_control() || character.is_whitespace())
    {
        return Err("Terminal host alias contains invalid characters".to_string());
    }

    Ok(())
}

fn validate_terminal_cwd(cwd: &str) -> Result<(), String> {
    const MAX_TERMINAL_CWD_BYTES: usize = 4096;

    if cwd.is_empty() {
        return Err("Terminal working directory is empty".to_string());
    }

    if cwd.len() > MAX_TERMINAL_CWD_BYTES {
        return Err("Terminal working directory is too long".to_string());
    }

    if cwd
        .chars()
        .any(|character| character == '\0' || character.is_control())
    {
        return Err("Terminal working directory contains unsupported characters".to_string());
    }

    Ok(())
}

fn terminal_cwd_bootstrap_input(cwd: &str) -> Option<String> {
    let cd_operand = terminal_cd_operand(cwd);
    if cd_operand == "." {
        return None;
    }

    let quoted_cwd = shell_quote(&cd_operand);
    Some(format!(
        "cd {quoted_cwd} || printf '\\r\\nvcode: failed to cd to %s\\r\\n' {quoted_cwd}\r"
    ))
}

fn terminal_cd_operand(cwd: &str) -> String {
    if cwd.starts_with('-') {
        format!("./{cwd}")
    } else {
        cwd.to_string()
    }
}

fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::{
        shell_quote, ssh_config_path_for_home, terminal_cd_operand, terminal_cwd_bootstrap_input,
        validate_terminal_cwd, validate_terminal_host_alias,
    };

    #[test]
    fn validates_terminal_host_aliases_before_spawning_ssh() {
        assert!(validate_terminal_host_alias("dev").is_ok());
        assert!(validate_terminal_host_alias("zzy@dev").is_ok());
        assert!(validate_terminal_host_alias("").is_err());
        assert!(validate_terminal_host_alias("-oProxyCommand=bad").is_err());
        assert!(validate_terminal_host_alias("dev prod").is_err());
        assert!(validate_terminal_host_alias("dev\nprod").is_err());
    }

    #[test]
    fn validates_terminal_working_directories_before_spawning_ssh() {
        assert!(validate_terminal_cwd(".").is_ok());
        assert!(validate_terminal_cwd("/ssd/shuhe/main/test/output").is_ok());
        assert!(validate_terminal_cwd("").is_err());
        assert!(validate_terminal_cwd("/tmp/project\nbad").is_err());
        assert!(validate_terminal_cwd(&"a".repeat(4097)).is_err());
    }

    #[test]
    fn quotes_terminal_working_directories_for_remote_shells() {
        assert_eq!(shell_quote("/work/output"), "'/work/output'");
        assert_eq!(shell_quote("/work/it's here"), "'/work/it'\\''s here'");
        assert_eq!(
            terminal_cwd_bootstrap_input("/work/it's here"),
            Some(
                "cd '/work/it'\\''s here' || printf '\\r\\nvcode: failed to cd to %s\\r\\n' '/work/it'\\''s here'\r"
                    .to_string(),
            )
        );
    }

    #[test]
    fn skips_terminal_cd_bootstrap_for_default_home_cwd() {
        assert_eq!(terminal_cwd_bootstrap_input("."), None);
    }

    #[test]
    fn prefixes_dash_started_relative_cd_operands() {
        assert_eq!(terminal_cd_operand("-logs"), "./-logs");
        assert_eq!(terminal_cd_operand("/work/-logs"), "/work/-logs");
    }

    #[test]
    fn resolves_user_ssh_config_path() {
        assert_eq!(
            ssh_config_path_for_home(Path::new("/home/zzy")),
            Path::new("/home/zzy").join(".ssh").join("config"),
        );
    }
}
