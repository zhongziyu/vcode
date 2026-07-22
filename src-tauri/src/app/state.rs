use std::{collections::HashMap, sync::Arc};

use openssh_sftp_client::Sftp;
use tauri::async_runtime::JoinHandle;
use tokio::sync::RwLock;

use crate::remote_fs::delete_task::{DeleteTaskCancelToken, DeleteTaskPhase, DeleteTaskSnapshot};

#[derive(Default)]
pub struct AppState {
    pub connections: RwLock<HashMap<String, ConnectionState>>,
    pub connect_attempts: RwLock<HashMap<String, ConnectAttemptState>>,
    pub delete_tasks: RwLock<HashMap<String, DeleteTaskState>>,
}

#[allow(dead_code)]
pub struct ConnectionState {
    pub id: String,
    pub host_alias: String,
    pub sftp: Arc<Sftp>,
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

impl AppState {
    pub async fn insert_connection(&self, id: String, host_alias: String, sftp: Sftp) {
        self.connections.write().await.insert(
            id.clone(),
            ConnectionState {
                id,
                host_alias,
                sftp: Arc::new(sftp),
            },
        );
    }

    pub async fn sftp(&self, id: &str) -> Option<Arc<Sftp>> {
        self.connections
            .read()
            .await
            .get(id)
            .map(|connection| Arc::clone(&connection.sftp))
    }

    pub async fn remove_connection(&self, id: &str) -> bool {
        self.cancel_delete_tasks_for_connection(id).await;
        self.connections.write().await.remove(id).is_some()
    }

    pub async fn create_connect_attempt(&self, id: String, host_alias: String) {
        self.connect_attempts.write().await.insert(
            id.clone(),
            ConnectAttemptState {
                id,
                host_alias,
                handle: None,
            },
        );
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

    pub async fn remove_connect_attempt(&self, id: &str) -> bool {
        self.connect_attempts.write().await.remove(id).is_some()
    }

    pub async fn cancel_connect_attempt(&self, id: &str) -> bool {
        if let Some(attempt) = self.connect_attempts.write().await.remove(id) {
            if let Some(handle) = attempt.handle {
                handle.abort();
            }
            true
        } else {
            false
        }
    }

    pub async fn create_delete_task(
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

    pub async fn start_delete_task(&self, id: &str, handle: JoinHandle<()>) -> bool {
        if let Some(task) = self.delete_tasks.write().await.get_mut(id) {
            if task.handle.is_none() {
                task.handle = Some(handle);
                return true;
            }
        }

        false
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
        if let Some(task) = self.delete_tasks.write().await.get_mut(id) {
            task.handle = Some(handle);
            return true;
        }

        false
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

    async fn cancel_delete_tasks_for_connection(&self, connection_id: &str) {
        let mut tasks = self.delete_tasks.write().await;

        for task in tasks.values_mut() {
            if task.connection_id != connection_id {
                continue;
            }

            if matches!(
                task.snapshot.phase,
                DeleteTaskPhase::Completed | DeleteTaskPhase::Canceled | DeleteTaskPhase::Failed
            ) {
                continue;
            }

            task.cancel_token.request_cancel();
            task.snapshot = task.snapshot.clone().request_cancel();
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::remote_fs::delete_task::{
        DeleteTaskCancelToken, DeleteTaskPhase, DeleteTaskSnapshot,
    };

    use super::AppState;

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
}
