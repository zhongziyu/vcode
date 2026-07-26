use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AgentPhase {
    Starting,
    Running,
    Stopped,
    Failed,
}

impl AgentPhase {
    pub fn is_active(self) -> bool {
        matches!(self, AgentPhase::Starting | AgentPhase::Running)
    }
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AgentOutputStream {
    Stdout,
    Stderr,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentSnapshot {
    pub agent_id: String,
    pub connection_id: String,
    pub host_alias: String,
    pub cwd: String,
    pub phase: AgentPhase,
    pub message: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentStarted {
    pub agent_id: String,
    pub snapshot: AgentSnapshot,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentOutput {
    pub agent_id: String,
    pub serial: u64,
    pub stream: AgentOutputStream,
    pub data: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentOutputDrain {
    pub agent_id: String,
    pub outputs: Vec<AgentOutput>,
    pub snapshot: AgentSnapshot,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentExit {
    pub agent_id: String,
    pub code: Option<i32>,
    pub message: String,
}
