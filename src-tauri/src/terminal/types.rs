use serde::{Deserialize, Serialize};

pub const MIN_TERMINAL_COLS: u16 = 20;
pub const MAX_TERMINAL_COLS: u16 = 500;
pub const MIN_TERMINAL_ROWS: u16 = 5;
pub const MAX_TERMINAL_ROWS: u16 = 200;

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TerminalPhase {
    Starting,
    Running,
    Stopped,
    Failed,
}

impl TerminalPhase {
    pub fn is_active(self) -> bool {
        matches!(self, TerminalPhase::Starting | TerminalPhase::Running)
    }
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TerminalSize {
    pub cols: u16,
    pub rows: u16,
}

impl TerminalSize {
    pub fn clamped(cols: u16, rows: u16) -> Self {
        Self {
            cols: cols.clamp(MIN_TERMINAL_COLS, MAX_TERMINAL_COLS),
            rows: rows.clamp(MIN_TERMINAL_ROWS, MAX_TERMINAL_ROWS),
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TerminalSnapshot {
    pub terminal_id: String,
    pub connection_id: String,
    pub host_alias: String,
    pub size: TerminalSize,
    pub phase: TerminalPhase,
    pub message: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TerminalStarted {
    pub terminal_id: String,
    pub snapshot: TerminalSnapshot,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct TerminalOutput {
    pub terminal_id: String,
    pub serial: u64,
    pub data: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TerminalOutputDrain {
    pub terminal_id: String,
    pub outputs: Vec<TerminalOutput>,
    pub snapshot: TerminalSnapshot,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct TerminalExit {
    pub terminal_id: String,
    pub code: Option<i32>,
    pub message: String,
}
