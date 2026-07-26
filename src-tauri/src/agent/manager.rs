use std::collections::VecDeque;

use crate::agent::process::{AgentProcess, AgentWriter};
use crate::agent::types::{
    AgentOutput, AgentOutputDrain, AgentOutputStream, AgentPhase, AgentSnapshot,
};

const MAX_BUFFERED_AGENT_OUTPUT_CHUNKS: usize = 2048;

#[derive(Debug)]
pub struct AgentState {
    pub id: String,
    pub connection_id: String,
    pub host_alias: String,
    pub cwd: String,
    pub phase: AgentPhase,
    pub message: String,
    pub process: Option<AgentProcess>,
    output: VecDeque<AgentOutput>,
    next_output_serial: u64,
}

impl AgentState {
    pub fn new_starting(
        id: String,
        connection_id: String,
        host_alias: String,
        cwd: String,
    ) -> Self {
        Self {
            id,
            connection_id,
            message: format!("Starting Codex: {host_alias}"),
            host_alias,
            cwd,
            phase: AgentPhase::Starting,
            process: None,
            output: VecDeque::new(),
            next_output_serial: 1,
        }
    }

    pub fn snapshot(&self) -> AgentSnapshot {
        AgentSnapshot {
            agent_id: self.id.clone(),
            connection_id: self.connection_id.clone(),
            host_alias: self.host_alias.clone(),
            cwd: self.cwd.clone(),
            phase: self.phase,
            message: self.message.clone(),
        }
    }

    pub fn is_active(&self) -> bool {
        self.phase.is_active()
    }

    pub fn attach_process(&mut self, process: AgentProcess) {
        self.process = Some(process);
        self.phase = AgentPhase::Running;
        self.message = "Codex app-server running".to_string();
    }

    pub fn append_output(&mut self, stream: AgentOutputStream, data: String) -> AgentOutput {
        let output = AgentOutput {
            agent_id: self.id.clone(),
            serial: self.next_output_serial,
            stream,
            data,
        };
        self.next_output_serial += 1;
        self.output.push_back(output.clone());
        while self.output.len() > MAX_BUFFERED_AGENT_OUTPUT_CHUNKS {
            self.output.pop_front();
        }

        output
    }

    pub fn output_after(&self, after_serial: u64) -> AgentOutputDrain {
        AgentOutputDrain {
            agent_id: self.id.clone(),
            outputs: self
                .output
                .iter()
                .filter(|output| output.serial > after_serial)
                .cloned()
                .collect(),
            snapshot: self.snapshot(),
        }
    }

    pub fn writer(&self) -> Option<AgentWriter> {
        self.process.as_ref().map(|process| process.writer())
    }

    pub fn stop(&mut self, message: String) -> Result<(), String> {
        if let Some(process) = &mut self.process {
            process.stop()?;
        }

        self.process = None;
        self.phase = AgentPhase::Stopped;
        self.message = message;
        Ok(())
    }

    pub fn finish(&mut self, message: String) {
        self.process = None;
        self.phase = AgentPhase::Stopped;
        self.message = message;
    }

    pub fn fail(&mut self, message: String) {
        self.process = None;
        self.phase = AgentPhase::Failed;
        self.message = message;
    }
}

#[cfg(test)]
mod tests {
    use crate::agent::types::{AgentOutputStream, AgentPhase};

    use super::AgentState;

    #[test]
    fn tracks_agent_lifecycle() {
        let mut agent = AgentState::new_starting(
            "agent-1".to_string(),
            "conn-1".to_string(),
            "dev".to_string(),
            "/work".to_string(),
        );

        assert!(agent.is_active());
        assert_eq!(agent.snapshot().phase, AgentPhase::Starting);
        assert_eq!(agent.snapshot().cwd, "/work");

        agent.finish("Exited".to_string());
        assert!(!agent.is_active());
        assert_eq!(agent.snapshot().phase, AgentPhase::Stopped);
        assert_eq!(agent.snapshot().message, "Exited");

        agent.fail("Failed".to_string());
        assert_eq!(agent.snapshot().phase, AgentPhase::Failed);
    }

    #[test]
    fn buffers_agent_output_by_serial() {
        let mut agent = AgentState::new_starting(
            "agent-1".to_string(),
            "conn-1".to_string(),
            "dev".to_string(),
            "/work".to_string(),
        );

        let first = agent.append_output(AgentOutputStream::Stdout, "one".to_string());
        let second = agent.append_output(AgentOutputStream::Stderr, "two".to_string());
        let drain = agent.output_after(first.serial);

        assert_eq!(first.serial, 1);
        assert_eq!(second.serial, 2);
        assert_eq!(drain.outputs, vec![second]);
        assert_eq!(drain.snapshot.agent_id, "agent-1");
    }
}
