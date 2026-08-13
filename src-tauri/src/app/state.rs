use std::{
    collections::{HashMap, VecDeque},
    sync::Arc,
    time::Duration,
};

use futures_util::future::join_all;
use russh_sftp::client::SftpSession;
use tauri::async_runtime::JoinHandle;
use tokio::{sync::RwLock, time::timeout};

use crate::agent::manager::AgentState;
use crate::agent::process::{AgentProcess, AgentWriter};
use crate::agent::types::{AgentOutput, AgentOutputDrain, AgentOutputStream, AgentSnapshot};
use crate::app::connection_manager::{
    ActiveConnectionError, ConnectionManager, OpenConnectionGuard,
};
use crate::app::remote_io::RemoteIoBudget;
use crate::remote_fs::delete_task::{DeleteTaskCancelToken, DeleteTaskPhase, DeleteTaskSnapshot};
use crate::remote_fs::download_task::{DownloadTaskCancelToken, DownloadTaskSnapshot};
use crate::remote_fs::torch_ops::TorchPreviewSnapshot;
use crate::terminal::manager::TerminalState;
use crate::terminal::process::{TerminalProcess, TerminalWriter};
use crate::terminal::types::{TerminalOutput, TerminalOutputDrain, TerminalSize, TerminalSnapshot};

const DISCONNECT_TASK_DRAIN_TIMEOUT: Duration = Duration::from_secs(2);
const MAX_TORCH_PREVIEW_SNAPSHOTS: usize = 4;

struct CachedTorchPreview {
    connection_id: String,
    path: String,
    expected_size: u64,
    expected_mtime_ms: i64,
    snapshot: Arc<TorchPreviewSnapshot>,
}

#[derive(Default)]
pub struct AppState {
    connections: ConnectionManager<SftpSession>,
    remote_io: RemoteIoBudget,
    pub connect_attempts: RwLock<HashMap<String, ConnectAttemptState>>,
    pub delete_tasks: RwLock<HashMap<String, DeleteTaskState>>,
    pub download_tasks: RwLock<HashMap<String, DownloadTaskState>>,
    pub terminals: RwLock<HashMap<String, TerminalState>>,
    pub agents: RwLock<HashMap<String, AgentState>>,
    torch_previews: RwLock<VecDeque<CachedTorchPreview>>,
}

#[allow(dead_code)]
pub struct ConnectAttemptState {
    pub id: String,
    pub host_alias: String,
    pub handle: Option<JoinHandle<()>>,
}

#[allow(dead_code)]
pub struct DeleteTaskState {
    pub id: String,
    pub connection_id: String,
    pub root_path: String,
    pub snapshot: DeleteTaskSnapshot,
    pub cancel_token: DeleteTaskCancelToken,
    pub handle: Option<JoinHandle<()>>,
}

#[allow(dead_code)]
pub struct DownloadTaskState {
    pub id: String,
    pub connection_id: String,
    pub root_path: String,
    pub snapshot: DownloadTaskSnapshot,
    pub cancel_token: DownloadTaskCancelToken,
    pub handle: Option<JoinHandle<()>>,
}

impl AppState {
    pub async fn begin_connection(
        &self,
        id: String,
        host_alias: String,
    ) -> Result<(), ActiveConnectionError> {
        self.connections
            .begin_connect(id, host_alias)
            .await
            .map(|_| ())
    }

    pub async fn finish_connection(&self, id: &str, sftp: SftpSession) -> bool {
        self.connections.finish_connect(id, sftp).await.is_some()
    }

    pub async fn cancel_connection(&self, id: &str) -> bool {
        self.connections.cancel_connect(id).await
    }

    pub async fn sftp_guard(&self, id: &str) -> Option<OpenConnectionGuard<SftpSession>> {
        self.connections.open_guard(id).await
    }

    pub async fn acquire_bulk_io(&self) -> tokio::sync::OwnedSemaphorePermit {
        self.remote_io.acquire_bulk().await
    }

    pub fn remote_io_budget(&self) -> RemoteIoBudget {
        self.remote_io.clone()
    }

    pub async fn connection_host_alias(&self, id: &str) -> Option<String> {
        self.connections
            .open_guard(id)
            .await
            .map(|connection| connection.host_alias().to_string())
    }

    pub async fn connection_is_open(&self, id: &str) -> bool {
        self.connections.open_guard(id).await.is_some()
    }

    pub async fn torch_preview_snapshot(
        &self,
        connection_id: &str,
        path: &str,
        expected_size: u64,
        expected_mtime_ms: Option<i64>,
    ) -> Option<Arc<TorchPreviewSnapshot>> {
        let expected_mtime_ms = expected_mtime_ms?;
        self.torch_previews
            .read()
            .await
            .iter()
            .rev()
            .find(|entry| {
                entry.connection_id == connection_id
                    && entry.path == path
                    && entry.expected_size == expected_size
                    && entry.expected_mtime_ms == expected_mtime_ms
            })
            .map(|entry| Arc::clone(&entry.snapshot))
    }

    pub async fn cache_torch_preview_snapshot(
        &self,
        connection_id: &str,
        path: &str,
        expected_size: u64,
        expected_mtime_ms: Option<i64>,
        snapshot: TorchPreviewSnapshot,
    ) {
        let Some(expected_mtime_ms) = expected_mtime_ms else {
            return;
        };
        if !snapshot.matches(path, expected_size, Some(expected_mtime_ms)) {
            return;
        }
        let mut previews = self.torch_previews.write().await;
        previews.retain(|entry| {
            entry.connection_id != connection_id
                || entry.path != path
                || entry.expected_size != expected_size
                || entry.expected_mtime_ms != expected_mtime_ms
        });
        previews.push_back(CachedTorchPreview {
            connection_id: connection_id.to_string(),
            path: path.to_string(),
            expected_size,
            expected_mtime_ms,
            snapshot: Arc::new(snapshot),
        });
        while previews.len() > MAX_TORCH_PREVIEW_SNAPSHOTS {
            previews.pop_front();
        }
    }

    pub async fn remove_connection(&self, id: &str) -> bool {
        if self.connections.begin_close(id).await.is_none() {
            return false;
        }

        let mut task_handles = self.cancel_delete_tasks_for_connection(id).await;
        task_handles.extend(self.cancel_download_tasks_for_connection(id).await);
        self.stop_terminals_for_connection(id).await;
        self.stop_agents_for_connection(id).await;
        self.remove_torch_previews_for_connection(id).await;
        drain_task_handles(task_handles, DISCONNECT_TASK_DRAIN_TIMEOUT).await;
        self.remove_tasks_for_connection(id).await;
        self.connections.finish_close(id).await
    }

    pub async fn create_connect_attempt(
        &self,
        id: String,
        host_alias: String,
    ) -> Result<(), ActiveConnectionError> {
        self.begin_connection(id.clone(), host_alias.clone())
            .await?;
        self.connect_attempts.write().await.insert(
            id.clone(),
            ConnectAttemptState {
                id,
                host_alias,
                handle: None,
            },
        );
        Ok(())
    }

    pub async fn connect_attempt_host(&self, id: &str) -> Option<String> {
        self.connect_attempts
            .read()
            .await
            .get(id)
            .map(|attempt| attempt.host_alias.clone())
    }

    pub async fn start_connect_attempt(&self, id: &str, handle: JoinHandle<()>) -> bool {
        if let Some(attempt) = self.connect_attempts.write().await.get_mut(id) {
            if attempt.handle.is_none() {
                attempt.handle = Some(handle);
                return true;
            }
        }

        false
    }

    pub async fn complete_connect_attempt(&self, id: &str, sftp: SftpSession) -> bool {
        if self.connect_attempts.write().await.remove(id).is_none() {
            return false;
        }

        self.finish_connection(id, sftp).await
    }

    pub async fn fail_connect_attempt(&self, id: &str) -> bool {
        if self.connect_attempts.write().await.remove(id).is_none() {
            return false;
        }

        self.cancel_connection(id).await
    }

    pub async fn cancel_connect_attempt(&self, id: &str) -> bool {
        let attempt = self.connect_attempts.write().await.remove(id);
        let had_attempt = attempt.is_some();
        if let Some(attempt) = attempt {
            if let Some(handle) = attempt.handle {
                handle.abort();
            }
        }

        let connection_canceled = self.cancel_connection(id).await;
        had_attempt || connection_canceled
    }

    pub async fn register_delete_task(
        &self,
        snapshot: DeleteTaskSnapshot,
        cancel_token: DeleteTaskCancelToken,
    ) -> Option<OpenConnectionGuard<SftpSession>> {
        let connection = self.connections.open_guard(&snapshot.connection_id).await?;
        self.insert_delete_task(snapshot, cancel_token).await;
        Some(connection)
    }

    async fn insert_delete_task(
        &self,
        snapshot: DeleteTaskSnapshot,
        cancel_token: DeleteTaskCancelToken,
    ) {
        self.delete_tasks.write().await.insert(
            snapshot.task_id.clone(),
            DeleteTaskState {
                id: snapshot.task_id.clone(),
                connection_id: snapshot.connection_id.clone(),
                root_path: snapshot.root_path.clone(),
                snapshot,
                cancel_token,
                handle: None,
            },
        );
    }

    #[cfg(test)]
    async fn create_delete_task(
        &self,
        snapshot: DeleteTaskSnapshot,
        cancel_token: DeleteTaskCancelToken,
    ) {
        self.insert_delete_task(snapshot, cancel_token).await;
    }

    pub async fn start_delete_task(&self, id: &str, handle: JoinHandle<()>) -> bool {
        let mut tasks = self.delete_tasks.write().await;
        let can_start = tasks.get(id).is_some_and(|task| {
            task.handle.is_none()
                && !task.snapshot.cancel_requested
                && !task.snapshot.phase.is_terminal()
        });
        if can_start {
            tasks.get_mut(id).expect("checked delete task").handle = Some(handle);
            true
        } else {
            handle.abort();
            false
        }
    }

    pub async fn delete_task_snapshot(&self, id: &str) -> Option<DeleteTaskSnapshot> {
        self.delete_tasks
            .read()
            .await
            .get(id)
            .map(|task| task.snapshot.clone())
    }

    pub async fn update_delete_task_snapshot(&self, snapshot: DeleteTaskSnapshot) -> bool {
        if let Some(task) = self.delete_tasks.write().await.get_mut(&snapshot.task_id) {
            task.snapshot = snapshot;
            return true;
        }

        false
    }

    pub async fn begin_delete_task_execution(
        &self,
        id: &str,
    ) -> Option<(DeleteTaskSnapshot, DeleteTaskCancelToken)> {
        let mut tasks = self.delete_tasks.write().await;
        let task = tasks.get_mut(id)?;

        if task.snapshot.phase != DeleteTaskPhase::ReadyToDelete || task.snapshot.cancel_requested {
            return None;
        }

        task.snapshot = task.snapshot.clone().begin_deleting();
        Some((task.snapshot.clone(), task.cancel_token.clone()))
    }

    pub async fn replace_delete_task_handle(&self, id: &str, handle: JoinHandle<()>) -> bool {
        let mut tasks = self.delete_tasks.write().await;
        let can_replace = tasks.get(id).is_some_and(|task| {
            !task.snapshot.cancel_requested && task.snapshot.phase == DeleteTaskPhase::Deleting
        });
        if !can_replace {
            handle.abort();
            return false;
        }

        let previous = tasks
            .get_mut(id)
            .expect("checked delete task")
            .handle
            .replace(handle);
        if let Some(previous) = previous {
            previous.abort();
        }
        true
    }

    pub async fn cancel_delete_task(&self, id: &str) -> Option<DeleteTaskSnapshot> {
        let mut tasks = self.delete_tasks.write().await;
        let task = tasks.get_mut(id)?;

        task.cancel_token.request_cancel();
        task.snapshot = task.snapshot.clone().request_cancel();
        Some(task.snapshot.clone())
    }

    pub async fn dismiss_delete_task(&self, id: &str) -> bool {
        let mut tasks = self.delete_tasks.write().await;
        let Some(task) = tasks.get(id) else {
            return false;
        };

        if !task.snapshot.phase.is_terminal() {
            return false;
        }

        tasks.remove(id).is_some()
    }

    pub async fn register_download_task(
        &self,
        snapshot: DownloadTaskSnapshot,
        cancel_token: DownloadTaskCancelToken,
    ) -> Option<(OpenConnectionGuard<SftpSession>, String)> {
        let connection = self.connections.open_guard(&snapshot.connection_id).await?;
        let host_alias = connection.host_alias().to_string();
        self.insert_download_task(snapshot, cancel_token).await;
        Some((connection, host_alias))
    }

    async fn insert_download_task(
        &self,
        snapshot: DownloadTaskSnapshot,
        cancel_token: DownloadTaskCancelToken,
    ) {
        self.download_tasks.write().await.insert(
            snapshot.task_id.clone(),
            DownloadTaskState {
                id: snapshot.task_id.clone(),
                connection_id: snapshot.connection_id.clone(),
                root_path: snapshot.root_path.clone(),
                snapshot,
                cancel_token,
                handle: None,
            },
        );
    }

    #[cfg(test)]
    async fn create_download_task(
        &self,
        snapshot: DownloadTaskSnapshot,
        cancel_token: DownloadTaskCancelToken,
    ) {
        self.insert_download_task(snapshot, cancel_token).await;
    }

    pub async fn start_download_task(&self, id: &str, handle: JoinHandle<()>) -> bool {
        let mut tasks = self.download_tasks.write().await;
        let can_start = tasks.get(id).is_some_and(|task| {
            task.handle.is_none()
                && !task.snapshot.cancel_requested
                && !task.snapshot.phase.is_terminal()
        });
        if can_start {
            tasks.get_mut(id).expect("checked download task").handle = Some(handle);
            true
        } else {
            handle.abort();
            false
        }
    }

    pub async fn download_task_snapshot(&self, id: &str) -> Option<DownloadTaskSnapshot> {
        self.download_tasks
            .read()
            .await
            .get(id)
            .map(|task| task.snapshot.clone())
    }

    pub async fn update_download_task_snapshot(&self, snapshot: DownloadTaskSnapshot) -> bool {
        if let Some(task) = self.download_tasks.write().await.get_mut(&snapshot.task_id) {
            task.snapshot = snapshot;
            return true;
        }

        false
    }

    pub async fn cancel_download_task(&self, id: &str) -> Option<DownloadTaskSnapshot> {
        let mut tasks = self.download_tasks.write().await;
        let task = tasks.get_mut(id)?;

        task.cancel_token.request_cancel();
        task.snapshot = task.snapshot.clone().request_cancel();
        Some(task.snapshot.clone())
    }

    pub async fn dismiss_download_task(&self, id: &str) -> bool {
        let mut tasks = self.download_tasks.write().await;
        let Some(task) = tasks.get(id) else {
            return false;
        };

        if !task.snapshot.phase.is_terminal() {
            return false;
        }

        tasks.remove(id).is_some()
    }

    pub async fn register_terminal(
        &self,
        id: String,
        connection_id: String,
        size: TerminalSize,
    ) -> Option<(TerminalSnapshot, String)> {
        let connection = self.connections.open_guard(&connection_id).await?;
        let host_alias = connection.host_alias().to_string();
        let snapshot = self
            .insert_terminal(id, connection_id, host_alias.clone(), size)
            .await;
        Some((snapshot, host_alias))
    }

    async fn insert_terminal(
        &self,
        id: String,
        connection_id: String,
        host_alias: String,
        size: TerminalSize,
    ) -> TerminalSnapshot {
        let terminal = TerminalState::new_starting(id.clone(), connection_id, host_alias, size);
        let snapshot = terminal.snapshot();
        self.terminals.write().await.insert(id, terminal);
        snapshot
    }

    #[cfg(test)]
    async fn create_test_terminal(
        &self,
        id: String,
        connection_id: String,
        host_alias: String,
        size: TerminalSize,
    ) -> TerminalSnapshot {
        self.insert_terminal(id, connection_id, host_alias, size)
            .await
    }

    pub async fn terminal_snapshot(&self, id: &str) -> Option<TerminalSnapshot> {
        self.terminals
            .read()
            .await
            .get(id)
            .map(|terminal| terminal.snapshot())
    }

    pub async fn attach_terminal_process(
        &self,
        id: &str,
        connection_id: &str,
        process: TerminalProcess,
    ) -> Option<TerminalSnapshot> {
        let mut terminals = self.terminals.write().await;
        let terminal = terminals.get_mut(id)?;
        if terminal.connection_id != connection_id {
            return None;
        }
        terminal.attach_process(process);
        Some(terminal.snapshot())
    }

    pub async fn append_terminal_output(&self, id: &str, data: String) -> Option<TerminalOutput> {
        let mut terminals = self.terminals.write().await;
        terminals
            .get_mut(id)
            .map(|terminal| terminal.append_output(data))
    }

    pub async fn terminal_output_after(
        &self,
        id: &str,
        after_serial: u64,
    ) -> Option<TerminalOutputDrain> {
        self.terminals
            .read()
            .await
            .get(id)
            .map(|terminal| terminal.output_after(after_serial))
    }

    pub async fn terminal_writer(&self, id: &str) -> Option<TerminalWriter> {
        self.terminals
            .read()
            .await
            .get(id)
            .and_then(|terminal| terminal.writer())
    }

    pub async fn resize_terminal(
        &self,
        id: &str,
        size: TerminalSize,
    ) -> Option<Result<TerminalSnapshot, String>> {
        let mut terminals = self.terminals.write().await;
        let terminal = terminals.get_mut(id)?;
        Some(terminal.resize(size).map(|_| terminal.snapshot()))
    }

    pub async fn stop_terminal(&self, id: &str) -> Option<Result<TerminalSnapshot, String>> {
        let mut terminals = self.terminals.write().await;
        let mut terminal = terminals.remove(id)?;
        if terminal.is_active() {
            if let Err(error) = terminal.stop("Stopped".to_string()) {
                return Some(Err(error));
            }
        }

        Some(Ok(terminal.snapshot()))
    }

    pub async fn finish_terminal(&self, id: &str, message: String) -> Option<TerminalSnapshot> {
        let mut terminals = self.terminals.write().await;
        let terminal = terminals.get_mut(id)?;
        terminal.finish(message);
        Some(terminal.snapshot())
    }

    pub async fn terminal_is_active(&self, id: &str) -> Option<bool> {
        self.terminals
            .read()
            .await
            .get(id)
            .map(|terminal| terminal.is_active())
    }

    pub async fn register_agent(
        &self,
        id: String,
        connection_id: String,
        cwd: String,
    ) -> Option<(AgentSnapshot, String)> {
        let connection = self.connections.open_guard(&connection_id).await?;
        let host_alias = connection.host_alias().to_string();
        let snapshot = self
            .insert_agent(id, connection_id, host_alias.clone(), cwd)
            .await;
        Some((snapshot, host_alias))
    }

    async fn insert_agent(
        &self,
        id: String,
        connection_id: String,
        host_alias: String,
        cwd: String,
    ) -> AgentSnapshot {
        let agent = AgentState::new_starting(id.clone(), connection_id, host_alias, cwd);
        let snapshot = agent.snapshot();
        self.agents.write().await.insert(id, agent);
        snapshot
    }

    #[cfg(test)]
    async fn create_test_agent(
        &self,
        id: String,
        connection_id: String,
        host_alias: String,
        cwd: String,
    ) -> AgentSnapshot {
        self.insert_agent(id, connection_id, host_alias, cwd).await
    }

    #[allow(dead_code)]
    pub async fn agent_snapshot(&self, id: &str) -> Option<AgentSnapshot> {
        self.agents
            .read()
            .await
            .get(id)
            .map(|agent| agent.snapshot())
    }

    pub async fn attach_agent_process(
        &self,
        id: &str,
        connection_id: &str,
        process: AgentProcess,
    ) -> Option<AgentSnapshot> {
        let mut agents = self.agents.write().await;
        let agent = agents.get_mut(id)?;
        if agent.connection_id != connection_id {
            return None;
        }
        agent.attach_process(process);
        Some(agent.snapshot())
    }

    pub async fn append_agent_output(
        &self,
        id: &str,
        stream: AgentOutputStream,
        data: String,
    ) -> Option<AgentOutput> {
        let mut agents = self.agents.write().await;
        agents
            .get_mut(id)
            .map(|agent| agent.append_output(stream, data))
    }

    pub async fn agent_output_after(
        &self,
        id: &str,
        after_serial: u64,
    ) -> Option<AgentOutputDrain> {
        self.agents
            .read()
            .await
            .get(id)
            .map(|agent| agent.output_after(after_serial))
    }

    pub async fn agent_writer(&self, id: &str) -> Option<AgentWriter> {
        self.agents
            .read()
            .await
            .get(id)
            .and_then(|agent| agent.writer())
    }

    pub async fn agent_is_active(&self, id: &str) -> Option<bool> {
        self.agents
            .read()
            .await
            .get(id)
            .map(|agent| agent.is_active())
    }

    pub async fn stop_agent(&self, id: &str) -> Option<Result<AgentSnapshot, String>> {
        let mut agents = self.agents.write().await;
        let mut agent = agents.remove(id)?;
        if agent.is_active() {
            if let Err(error) = agent.stop("Stopped".to_string()) {
                return Some(Err(error));
            }
        }

        Some(Ok(agent.snapshot()))
    }

    pub async fn finish_agent(&self, id: &str, message: String) -> Option<AgentSnapshot> {
        let mut agents = self.agents.write().await;
        let agent = agents.get_mut(id)?;
        agent.finish(message);
        Some(agent.snapshot())
    }

    pub async fn fail_agent(&self, id: &str, message: String) -> Option<AgentSnapshot> {
        let mut agents = self.agents.write().await;
        let agent = agents.get_mut(id)?;
        agent.fail(message);
        Some(agent.snapshot())
    }

    async fn cancel_delete_tasks_for_connection(&self, connection_id: &str) -> Vec<JoinHandle<()>> {
        let mut tasks = self.delete_tasks.write().await;
        let mut handles = Vec::new();

        for task in tasks.values_mut() {
            if task.connection_id != connection_id {
                continue;
            }

            if !task.snapshot.phase.is_terminal() {
                task.cancel_token.request_cancel();
                task.snapshot = task.snapshot.clone().request_cancel();
            }

            if let Some(handle) = task.handle.take() {
                handles.push(handle);
            }
        }

        handles
    }

    async fn cancel_download_tasks_for_connection(
        &self,
        connection_id: &str,
    ) -> Vec<JoinHandle<()>> {
        let mut tasks = self.download_tasks.write().await;
        let mut handles = Vec::new();

        for task in tasks.values_mut() {
            if task.connection_id != connection_id {
                continue;
            }

            if !task.snapshot.phase.is_terminal() {
                task.cancel_token.request_cancel();
                task.snapshot = task.snapshot.clone().request_cancel();
            }

            if let Some(handle) = task.handle.take() {
                handles.push(handle);
            }
        }

        handles
    }

    async fn remove_tasks_for_connection(&self, connection_id: &str) {
        self.delete_tasks
            .write()
            .await
            .retain(|_, task| task.connection_id != connection_id);
        self.download_tasks
            .write()
            .await
            .retain(|_, task| task.connection_id != connection_id);
    }

    async fn stop_terminals_for_connection(&self, connection_id: &str) {
        let mut terminals = self.terminals.write().await;
        terminals.retain(|_, terminal| terminal.connection_id != connection_id);
    }

    async fn stop_agents_for_connection(&self, connection_id: &str) {
        let mut agents = self.agents.write().await;
        agents.retain(|_, agent| agent.connection_id != connection_id);
    }

    async fn remove_torch_previews_for_connection(&self, connection_id: &str) {
        self.torch_previews
            .write()
            .await
            .retain(|entry| entry.connection_id != connection_id);
    }
}

async fn drain_task_handles(mut handles: Vec<JoinHandle<()>>, wait: Duration) -> bool {
    if handles.is_empty() {
        return false;
    }

    if timeout(wait, join_all(handles.iter_mut())).await.is_ok() {
        return false;
    }

    for handle in &handles {
        handle.abort();
    }
    let _ = join_all(handles).await;
    true
}

#[cfg(test)]
mod tests {
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    };
    use std::time::Duration;

    use futures_util::future::pending;

    use crate::agent::types::{AgentOutputStream, AgentPhase};
    use crate::app::connection_manager::ConnectionPhase;
    use crate::remote_fs::delete_task::{
        DeleteTaskCancelToken, DeleteTaskPhase, DeleteTaskSnapshot,
    };
    use crate::remote_fs::download_task::{
        DownloadTaskCancelToken, DownloadTaskPhase, DownloadTaskSnapshot,
    };
    use crate::remote_fs::torch_ops::TorchPreviewSnapshot;
    use crate::terminal::types::{TerminalPhase, TerminalSize};

    use super::{drain_task_handles, AppState};

    struct DropFlag(Arc<AtomicBool>);

    impl Drop for DropFlag {
        fn drop(&mut self) {
            self.0.store(true, Ordering::SeqCst);
        }
    }

    fn pending_worker(dropped: Arc<AtomicBool>) -> tauri::async_runtime::JoinHandle<()> {
        let drop_flag = DropFlag(dropped);
        tauri::async_runtime::spawn(async move {
            let _drop_flag = drop_flag;
            pending::<()>().await;
        })
    }

    async fn wait_for_drop(dropped: &AtomicBool) {
        tokio::time::timeout(Duration::from_secs(1), async {
            while !dropped.load(Ordering::SeqCst) {
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("aborted worker should be dropped");
    }

    #[tokio::test]
    async fn bounds_and_clears_checkpoint_snapshot_cache() {
        let state = AppState::default();
        for index in 0..5 {
            let path = format!("/model-{index}.pt");
            state
                .cache_torch_preview_snapshot(
                    "connection-1",
                    &path,
                    100 + index,
                    Some(1_000 + index as i64),
                    TorchPreviewSnapshot::for_test(&path, 100 + index, 1_000 + index as i64),
                )
                .await;
        }

        assert!(state
            .torch_preview_snapshot("connection-1", "/model-0.pt", 100, Some(1_000))
            .await
            .is_none());
        assert!(state
            .torch_preview_snapshot("connection-1", "/model-4.pt", 104, Some(1_004))
            .await
            .is_some());
        assert!(state
            .torch_preview_snapshot("connection-1", "/model-4.pt", 104, None)
            .await
            .is_none());

        state
            .remove_torch_previews_for_connection("connection-1")
            .await;
        assert!(state
            .torch_preview_snapshot("connection-1", "/model-4.pt", 104, Some(1_004))
            .await
            .is_none());
    }

    #[tokio::test]
    async fn connect_attempts_reserve_and_release_the_connection_slot() {
        let state = AppState::default();
        state
            .create_connect_attempt("attempt-1".to_string(), "dev".to_string())
            .await
            .unwrap();

        let error = state
            .create_connect_attempt("attempt-2".to_string(), "prod".to_string())
            .await
            .unwrap_err();
        assert_eq!(error.id, "attempt-1");
        assert_eq!(error.phase, ConnectionPhase::Connecting);

        let dropped = Arc::new(AtomicBool::new(false));
        assert!(
            state
                .start_connect_attempt("attempt-1", pending_worker(Arc::clone(&dropped)))
                .await
        );
        assert!(state.cancel_connect_attempt("attempt-1").await);
        wait_for_drop(&dropped).await;

        state
            .create_connect_attempt("attempt-2".to_string(), "prod".to_string())
            .await
            .unwrap();
        assert!(state.fail_connect_attempt("attempt-2").await);
        assert!(state
            .create_connect_attempt("attempt-3".to_string(), "gpu".to_string())
            .await
            .is_ok());
    }

    #[tokio::test]
    async fn aborts_task_workers_after_the_disconnect_timeout() {
        let dropped = Arc::new(AtomicBool::new(false));
        let handle = pending_worker(Arc::clone(&dropped));

        let timed_out = drain_task_handles(vec![handle], Duration::from_millis(1)).await;

        assert!(timed_out);
        assert!(dropped.load(Ordering::SeqCst));
    }

    #[tokio::test]
    async fn drains_completed_task_workers_without_timing_out() {
        let handle = tauri::async_runtime::spawn(async {});

        assert!(!drain_task_handles(vec![handle], Duration::from_secs(1)).await);
    }

    #[tokio::test]
    async fn rejects_late_worker_handles_after_tasks_are_canceled() {
        let state = AppState::default();
        let delete_snapshot = DeleteTaskSnapshot::new(
            "delete-1".to_string(),
            "connection-1".to_string(),
            "/work/output".to_string(),
        );
        let download_snapshot = DownloadTaskSnapshot::new(
            "download-1".to_string(),
            "connection-1".to_string(),
            "/work/output".to_string(),
        );
        state
            .create_delete_task(delete_snapshot, DeleteTaskCancelToken::new())
            .await;
        state
            .create_download_task(download_snapshot, DownloadTaskCancelToken::new())
            .await;
        state.cancel_delete_task("delete-1").await.unwrap();
        state.cancel_download_task("download-1").await.unwrap();

        let delete_dropped = Arc::new(AtomicBool::new(false));
        let download_dropped = Arc::new(AtomicBool::new(false));
        assert!(
            !state
                .start_delete_task("delete-1", pending_worker(Arc::clone(&delete_dropped)),)
                .await
        );
        assert!(
            !state
                .start_download_task("download-1", pending_worker(Arc::clone(&download_dropped)),)
                .await
        );
        wait_for_drop(&delete_dropped).await;
        wait_for_drop(&download_dropped).await;
    }

    #[tokio::test]
    async fn rejects_late_delete_execution_handles_after_cancel() {
        let state = AppState::default();
        let snapshot = DeleteTaskSnapshot::new(
            "delete-1".to_string(),
            "connection-1".to_string(),
            "/work/output".to_string(),
        )
        .ready_to_delete();
        state
            .create_delete_task(snapshot, DeleteTaskCancelToken::new())
            .await;
        state.begin_delete_task_execution("delete-1").await.unwrap();
        state.cancel_delete_task("delete-1").await.unwrap();

        let dropped = Arc::new(AtomicBool::new(false));
        assert!(
            !state
                .replace_delete_task_handle("delete-1", pending_worker(Arc::clone(&dropped)),)
                .await
        );
        wait_for_drop(&dropped).await;
    }

    #[tokio::test]
    async fn drains_and_removes_only_tasks_owned_by_the_connection() {
        let state = AppState::default();
        let delete_token = DeleteTaskCancelToken::new();
        let download_token = DownloadTaskCancelToken::new();
        state
            .create_delete_task(
                DeleteTaskSnapshot::new(
                    "delete-1".to_string(),
                    "connection-1".to_string(),
                    "/work/delete".to_string(),
                ),
                delete_token.clone(),
            )
            .await;
        state
            .create_download_task(
                DownloadTaskSnapshot::new(
                    "download-1".to_string(),
                    "connection-1".to_string(),
                    "/work/download".to_string(),
                ),
                download_token.clone(),
            )
            .await;
        state
            .create_delete_task(
                DeleteTaskSnapshot::new(
                    "delete-2".to_string(),
                    "connection-2".to_string(),
                    "/srv/delete".to_string(),
                ),
                DeleteTaskCancelToken::new(),
            )
            .await;
        state
            .start_delete_task("delete-1", tauri::async_runtime::spawn(async {}))
            .await;
        state
            .start_download_task("download-1", tauri::async_runtime::spawn(async {}))
            .await;

        let mut handles = state
            .cancel_delete_tasks_for_connection("connection-1")
            .await;
        handles.extend(
            state
                .cancel_download_tasks_for_connection("connection-1")
                .await,
        );
        assert_eq!(handles.len(), 2);
        assert!(delete_token.is_cancel_requested());
        assert!(download_token.is_cancel_requested());
        assert!(!drain_task_handles(handles, Duration::from_secs(1)).await);
        state.remove_tasks_for_connection("connection-1").await;

        assert!(state.delete_task_snapshot("delete-1").await.is_none());
        assert!(state.download_task_snapshot("download-1").await.is_none());
        assert!(state.delete_task_snapshot("delete-2").await.is_some());
    }

    #[tokio::test]
    async fn stores_and_cancels_delete_tasks() {
        let state = AppState::default();
        let token = DeleteTaskCancelToken::new();
        let snapshot = DeleteTaskSnapshot::new(
            "task-1".to_string(),
            "connection-1".to_string(),
            "/work/output".to_string(),
        );

        state
            .create_delete_task(snapshot.clone(), token.clone())
            .await;

        assert_eq!(state.delete_task_snapshot("task-1").await, Some(snapshot),);

        let canceled = state.cancel_delete_task("task-1").await.unwrap();

        assert_eq!(canceled.phase, DeleteTaskPhase::Canceling);
        assert!(token.is_cancel_requested());
        assert_eq!(
            state.delete_task_snapshot("task-1").await.unwrap().phase,
            DeleteTaskPhase::Canceling,
        );
    }

    #[tokio::test]
    async fn cancels_ready_delete_tasks_without_waiting_for_a_worker() {
        let state = AppState::default();
        let token = DeleteTaskCancelToken::new();
        let snapshot = DeleteTaskSnapshot::new(
            "task-1".to_string(),
            "connection-1".to_string(),
            "/work/output".to_string(),
        )
        .ready_to_delete();

        state.create_delete_task(snapshot, token.clone()).await;

        let canceled = state.cancel_delete_task("task-1").await.unwrap();

        assert_eq!(canceled.phase, DeleteTaskPhase::Canceled);
        assert!(token.is_cancel_requested());
        assert_eq!(
            state.delete_task_snapshot("task-1").await.unwrap().phase,
            DeleteTaskPhase::Canceled,
        );
    }

    #[tokio::test]
    async fn starts_execution_only_from_ready_delete_tasks() {
        let state = AppState::default();
        let token = DeleteTaskCancelToken::new();
        let queued = DeleteTaskSnapshot::new(
            "task-1".to_string(),
            "connection-1".to_string(),
            "/work/output".to_string(),
        );

        state.create_delete_task(queued, token.clone()).await;
        assert!(state.begin_delete_task_execution("task-1").await.is_none());

        let ready = state
            .delete_task_snapshot("task-1")
            .await
            .unwrap()
            .ready_to_delete();
        state.update_delete_task_snapshot(ready).await;

        let (deleting, execution_token) =
            state.begin_delete_task_execution("task-1").await.unwrap();

        assert_eq!(deleting.phase, DeleteTaskPhase::Deleting);
        assert!(!execution_token.is_cancel_requested());
        assert!(!token.is_cancel_requested());
        assert_eq!(
            state.delete_task_snapshot("task-1").await.unwrap().phase,
            DeleteTaskPhase::Deleting,
        );
    }

    #[tokio::test]
    async fn dismisses_only_terminal_delete_tasks() {
        let state = AppState::default();
        let snapshot = DeleteTaskSnapshot::new(
            "task-1".to_string(),
            "connection-1".to_string(),
            "/work/output".to_string(),
        );

        state
            .create_delete_task(snapshot, DeleteTaskCancelToken::new())
            .await;

        assert!(!state.dismiss_delete_task("task-1").await);

        let completed = state
            .delete_task_snapshot("task-1")
            .await
            .unwrap()
            .complete();
        state.update_delete_task_snapshot(completed).await;

        assert!(state.dismiss_delete_task("task-1").await);
        assert!(state.delete_task_snapshot("task-1").await.is_none());
    }

    #[tokio::test]
    async fn stores_and_cancels_download_tasks() {
        let state = AppState::default();
        let token = DownloadTaskCancelToken::new();
        let snapshot = DownloadTaskSnapshot::new(
            "download-1".to_string(),
            "connection-1".to_string(),
            "/work/output".to_string(),
        )
        .begin_downloading();

        state
            .create_download_task(snapshot.clone(), token.clone())
            .await;

        assert_eq!(
            state.download_task_snapshot("download-1").await,
            Some(snapshot),
        );

        let canceled = state.cancel_download_task("download-1").await.unwrap();

        assert_eq!(canceled.phase, DownloadTaskPhase::Canceling);
        assert!(token.is_cancel_requested());
        assert_eq!(
            state
                .download_task_snapshot("download-1")
                .await
                .unwrap()
                .phase,
            DownloadTaskPhase::Canceling,
        );
    }

    #[tokio::test]
    async fn dismisses_only_terminal_download_tasks() {
        let state = AppState::default();
        let snapshot = DownloadTaskSnapshot::new(
            "download-1".to_string(),
            "connection-1".to_string(),
            "/work/output".to_string(),
        );

        state
            .create_download_task(snapshot, DownloadTaskCancelToken::new())
            .await;

        assert!(!state.dismiss_download_task("download-1").await);

        let completed = state
            .download_task_snapshot("download-1")
            .await
            .unwrap()
            .complete();
        state.update_download_task_snapshot(completed).await;

        assert!(state.dismiss_download_task("download-1").await);
        assert!(state.download_task_snapshot("download-1").await.is_none());
    }

    #[tokio::test]
    async fn stores_terminal_sessions() {
        let state = AppState::default();

        let snapshot = state
            .create_test_terminal(
                "term-1".to_string(),
                "connection-1".to_string(),
                "dev".to_string(),
                TerminalSize::clamped(80, 24),
            )
            .await;

        assert_eq!(snapshot.terminal_id, "term-1");
        assert_eq!(snapshot.connection_id, "connection-1");
        assert_eq!(snapshot.host_alias, "dev");
        assert_eq!(snapshot.phase, TerminalPhase::Starting);
        assert_eq!(state.terminal_snapshot("term-1").await, Some(snapshot));
    }

    #[tokio::test]
    async fn resizes_terminal_sessions_with_clamped_dimensions() {
        let state = AppState::default();
        state
            .create_test_terminal(
                "term-1".to_string(),
                "connection-1".to_string(),
                "dev".to_string(),
                TerminalSize::clamped(80, 24),
            )
            .await;

        let resized = state
            .resize_terminal("term-1", TerminalSize::clamped(999, 1))
            .await
            .unwrap()
            .unwrap();

        assert_eq!(resized.size, TerminalSize { cols: 500, rows: 5 });
        assert_eq!(
            state.terminal_snapshot("term-1").await.unwrap().size,
            TerminalSize { cols: 500, rows: 5 },
        );
    }

    #[tokio::test]
    async fn stops_and_removes_terminal_sessions() {
        let state = AppState::default();
        state
            .create_test_terminal(
                "term-1".to_string(),
                "connection-1".to_string(),
                "dev".to_string(),
                TerminalSize::clamped(80, 24),
            )
            .await;

        let stopped = state.stop_terminal("term-1").await.unwrap().unwrap();

        assert_eq!(stopped.phase, TerminalPhase::Stopped);
        assert_eq!(stopped.message, "Stopped");
        assert!(state.terminal_snapshot("term-1").await.is_none());
    }

    #[tokio::test]
    async fn finishes_and_retains_terminal_sessions_for_output_drain() {
        let state = AppState::default();
        state
            .create_test_terminal(
                "term-1".to_string(),
                "connection-1".to_string(),
                "dev".to_string(),
                TerminalSize::clamped(80, 24),
            )
            .await;

        let finished = state
            .finish_terminal("term-1", "Exited".to_string())
            .await
            .unwrap();

        assert_eq!(finished.phase, TerminalPhase::Stopped);
        assert_eq!(finished.message, "Exited");
        assert_eq!(
            state.terminal_snapshot("term-1").await.unwrap().phase,
            TerminalPhase::Stopped,
        );
    }

    #[tokio::test]
    async fn drains_terminal_output_after_serial() {
        let state = AppState::default();
        state
            .create_test_terminal(
                "term-1".to_string(),
                "connection-1".to_string(),
                "dev".to_string(),
                TerminalSize::clamped(80, 24),
            )
            .await;

        let first = state
            .append_terminal_output("term-1", "hello".to_string())
            .await
            .unwrap();
        let second = state
            .append_terminal_output("term-1", " world".to_string())
            .await
            .unwrap();
        let drain = state
            .terminal_output_after("term-1", first.serial)
            .await
            .unwrap();

        assert_eq!(first.serial, 1);
        assert_eq!(second.serial, 2);
        assert_eq!(drain.outputs, vec![second]);
        assert_eq!(drain.snapshot.terminal_id, "term-1");
    }

    #[tokio::test]
    async fn removes_terminals_for_disconnected_connections() {
        let state = AppState::default();
        state
            .create_test_terminal(
                "term-1".to_string(),
                "connection-1".to_string(),
                "dev".to_string(),
                TerminalSize::clamped(80, 24),
            )
            .await;
        state
            .create_test_terminal(
                "term-2".to_string(),
                "connection-2".to_string(),
                "prod".to_string(),
                TerminalSize::clamped(120, 30),
            )
            .await;

        state.stop_terminals_for_connection("connection-1").await;

        assert!(state.terminal_snapshot("term-1").await.is_none());
        assert!(state.terminal_snapshot("term-2").await.is_some());
    }

    #[tokio::test]
    async fn stores_agent_sessions_and_buffers_output() {
        let state = AppState::default();
        let snapshot = state
            .create_test_agent(
                "agent-1".to_string(),
                "connection-1".to_string(),
                "dev".to_string(),
                "/work".to_string(),
            )
            .await;

        assert_eq!(snapshot.agent_id, "agent-1");
        assert_eq!(snapshot.connection_id, "connection-1");
        assert_eq!(snapshot.host_alias, "dev");
        assert_eq!(snapshot.cwd, "/work");
        assert_eq!(snapshot.phase, AgentPhase::Starting);

        let first = state
            .append_agent_output("agent-1", AgentOutputStream::Stdout, "{}\n".to_string())
            .await
            .unwrap();
        let second = state
            .append_agent_output("agent-1", AgentOutputStream::Stderr, "warn\n".to_string())
            .await
            .unwrap();
        let drain = state
            .agent_output_after("agent-1", first.serial)
            .await
            .unwrap();

        assert_eq!(first.serial, 1);
        assert_eq!(second.serial, 2);
        assert_eq!(drain.outputs, vec![second]);
    }

    #[tokio::test]
    async fn removes_agents_for_disconnected_connections() {
        let state = AppState::default();
        state
            .create_test_agent(
                "agent-1".to_string(),
                "connection-1".to_string(),
                "dev".to_string(),
                "/work".to_string(),
            )
            .await;
        state
            .create_test_agent(
                "agent-2".to_string(),
                "connection-2".to_string(),
                "prod".to_string(),
                "/srv".to_string(),
            )
            .await;

        state.stop_agents_for_connection("connection-1").await;

        assert!(state.agent_snapshot("agent-1").await.is_none());
        assert!(state.agent_snapshot("agent-2").await.is_some());
    }
}
