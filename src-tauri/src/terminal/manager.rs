use crate::terminal::process::{TerminalProcess, TerminalWriter};
use crate::terminal::types::{TerminalPhase, TerminalSize, TerminalSnapshot};

#[derive(Debug)]
pub struct TerminalState {
    pub id: String,
    pub connection_id: String,
    pub host_alias: String,
    pub size: TerminalSize,
    pub phase: TerminalPhase,
    pub message: String,
    pub process: Option<TerminalProcess>,
}

impl TerminalState {
    pub fn new_starting(
        id: String,
        connection_id: String,
        host_alias: String,
        size: TerminalSize,
    ) -> Self {
        Self {
            id,
            connection_id,
            message: format!("Starting: {host_alias}"),
            host_alias,
            size,
            phase: TerminalPhase::Starting,
            process: None,
        }
    }

    pub fn snapshot(&self) -> TerminalSnapshot {
        TerminalSnapshot {
            terminal_id: self.id.clone(),
            connection_id: self.connection_id.clone(),
            host_alias: self.host_alias.clone(),
            size: self.size,
            phase: self.phase,
            message: self.message.clone(),
        }
    }

    pub fn is_active(&self) -> bool {
        self.phase.is_active()
    }

    pub fn mark_running(&mut self) {
        self.phase = TerminalPhase::Running;
        self.message = format!("Connected: {}", self.host_alias);
    }

    pub fn attach_process(&mut self, process: TerminalProcess) {
        self.process = Some(process);
        self.mark_running();
    }

    pub fn writer(&self) -> Option<TerminalWriter> {
        self.process.as_ref().map(|process| process.writer())
    }

    pub fn resize(&mut self, size: TerminalSize) -> Result<(), String> {
        if let Some(process) = &self.process {
            process.resize(size)?;
        }

        self.size = size;
        Ok(())
    }

    pub fn stop(&mut self, message: String) -> Result<(), String> {
        if let Some(process) = &mut self.process {
            process.stop()?;
        }

        self.process = None;
        self.phase = TerminalPhase::Stopped;
        self.message = message;
        Ok(())
    }

    #[allow(dead_code)]
    pub fn fail(&mut self, message: String) {
        self.process = None;
        self.phase = TerminalPhase::Failed;
        self.message = message;
    }
}

#[cfg(test)]
mod tests {
    use crate::terminal::types::{TerminalPhase, TerminalSize};

    use super::TerminalState;

    #[test]
    fn clamps_terminal_sizes() {
        assert_eq!(
            TerminalSize::clamped(1, 1),
            TerminalSize { cols: 20, rows: 5 },
        );
        assert_eq!(
            TerminalSize::clamped(999, 999),
            TerminalSize {
                cols: 500,
                rows: 200,
            },
        );
        assert_eq!(
            TerminalSize::clamped(120, 32),
            TerminalSize {
                cols: 120,
                rows: 32,
            },
        );
    }

    #[test]
    fn tracks_terminal_lifecycle() {
        let mut terminal = TerminalState::new_starting(
            "term-1".to_string(),
            "conn-1".to_string(),
            "dev".to_string(),
            TerminalSize::clamped(80, 24),
        );

        assert!(terminal.is_active());
        assert_eq!(terminal.snapshot().phase, TerminalPhase::Starting);

        terminal.mark_running();
        assert_eq!(terminal.snapshot().phase, TerminalPhase::Running);
        assert_eq!(terminal.snapshot().message, "Connected: dev");

        terminal.resize(TerminalSize::clamped(100, 30)).unwrap();
        assert_eq!(
            terminal.snapshot().size,
            TerminalSize {
                cols: 100,
                rows: 30,
            },
        );

        terminal.stop("Stopped".to_string()).unwrap();
        assert!(!terminal.is_active());
        assert_eq!(terminal.snapshot().phase, TerminalPhase::Stopped);
        assert_eq!(terminal.snapshot().message, "Stopped");

        terminal.fail("Process failed".to_string());
        assert!(!terminal.is_active());
        assert_eq!(terminal.snapshot().phase, TerminalPhase::Failed);
        assert_eq!(terminal.snapshot().message, "Process failed");
    }
}
