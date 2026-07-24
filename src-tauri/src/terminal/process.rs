use std::{
    io::{Read, Write},
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
    thread::{self, JoinHandle},
    time::Duration,
};

use tauri::{AppHandle, Emitter, Manager};

use crate::app::state::AppState;
use crate::terminal::types::{TerminalExit, TerminalOutput, TerminalSize};

pub type TerminalWriter = Arc<Mutex<Box<dyn Write + Send>>>;

pub struct TerminalProcess {
    writer: TerminalWriter,
    child: Arc<Mutex<Child>>,
    _stdout_thread: JoinHandle<()>,
    _stderr_thread: JoinHandle<()>,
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
        _size: TerminalSize,
        app: AppHandle,
    ) -> Result<Self, String> {
        validate_terminal_host_alias(&host_alias)?;

        let mut child = Command::new("ssh")
            .arg("-tt")
            .arg(&host_alias)
            .env("TERM", "xterm-256color")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| format!("Failed to start ssh terminal: {error}"))?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Failed to open terminal input".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Failed to open terminal output".to_string())?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| "Failed to open terminal error output".to_string())?;
        let writer: TerminalWriter = Arc::new(Mutex::new(Box::new(stdin)));
        let child = Arc::new(Mutex::new(child));

        emit_terminal_output(
            &app,
            &terminal_id,
            format!("[vcode] ssh -tt {host_alias}\r\n"),
        );

        let stdout_thread = spawn_output_reader(app.clone(), terminal_id.clone(), stdout);
        let stderr_thread = spawn_output_reader(app.clone(), terminal_id.clone(), stderr);
        let wait_thread = spawn_waiter(app, terminal_id, Arc::clone(&child));

        Ok(Self {
            writer,
            child,
            _stdout_thread: stdout_thread,
            _stderr_thread: stderr_thread,
            _wait_thread: wait_thread,
        })
    }

    pub fn writer(&self) -> TerminalWriter {
        Arc::clone(&self.writer)
    }

    pub fn resize(&self, _size: TerminalSize) -> Result<(), String> {
        Ok(())
    }

    pub fn stop(&mut self) -> Result<(), String> {
        self.kill_child()
    }

    fn kill_child(&self) -> Result<(), String> {
        let mut child = self
            .child
            .lock()
            .map_err(|_| "Terminal process is unavailable".to_string())?;
        match child.try_wait() {
            Ok(Some(_)) => Ok(()),
            Ok(None) => child
                .kill()
                .map_err(|error| format!("Failed to stop terminal: {error}")),
            Err(error) => Err(format!("Failed to inspect terminal process: {error}")),
        }
    }
}

impl Drop for TerminalProcess {
    fn drop(&mut self) {
        let _ = self.kill_child();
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

fn spawn_output_reader<R>(app: AppHandle, terminal_id: String, mut reader: R) -> JoinHandle<()>
where
    R: Read + Send + 'static,
{
    thread::spawn(move || {
        let mut buffer = [0_u8; 8192];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(byte_count) => {
                    emit_terminal_output(
                        &app,
                        &terminal_id,
                        String::from_utf8_lossy(&buffer[..byte_count]).to_string(),
                    );
                }
                Err(error) => {
                    emit_terminal_output(
                        &app,
                        &terminal_id,
                        format!("\r\n[vcode terminal read error: {error}]\r\n"),
                    );
                    break;
                }
            }
        }
    })
}

fn spawn_waiter(app: AppHandle, terminal_id: String, child: Arc<Mutex<Child>>) -> JoinHandle<()> {
    thread::spawn(move || loop {
        let status = {
            let mut child = match child.lock() {
                Ok(child) => child,
                Err(_) => {
                    emit_terminal_exit(
                        &app,
                        TerminalExit {
                            terminal_id,
                            code: None,
                            message: "Terminal process is unavailable".to_string(),
                        },
                    );
                    return;
                }
            };

            match child.try_wait() {
                Ok(status) => status,
                Err(error) => {
                    emit_terminal_exit(
                        &app,
                        TerminalExit {
                            terminal_id,
                            code: None,
                            message: format!("Terminal wait failed: {error}"),
                        },
                    );
                    return;
                }
            }
        };

        if let Some(status) = status {
            emit_terminal_exit(
                &app,
                TerminalExit {
                    terminal_id,
                    code: status.code(),
                    message: if status.success() {
                        "Exited".to_string()
                    } else {
                        format!("Exited with status {status}")
                    },
                },
            );
            return;
        }

        thread::sleep(Duration::from_millis(100));
    })
}

fn emit_terminal_output(app: &AppHandle, terminal_id: &str, data: String) {
    let _ = app.emit(
        "terminal_output",
        TerminalOutput {
            terminal_id: terminal_id.to_string(),
            data,
        },
    );
}

fn emit_terminal_exit(app: &AppHandle, exit: TerminalExit) {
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

#[cfg(test)]
mod tests {
    use super::validate_terminal_host_alias;

    #[test]
    fn validates_terminal_host_aliases_before_spawning_ssh() {
        assert!(validate_terminal_host_alias("dev").is_ok());
        assert!(validate_terminal_host_alias("zzy@dev").is_ok());
        assert!(validate_terminal_host_alias("").is_err());
        assert!(validate_terminal_host_alias("-oProxyCommand=bad").is_err());
        assert!(validate_terminal_host_alias("dev prod").is_err());
        assert!(validate_terminal_host_alias("dev\nprod").is_err());
    }
}
