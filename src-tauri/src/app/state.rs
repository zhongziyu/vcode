use std::{collections::HashMap, sync::Arc};

use openssh_sftp_client::Sftp;
use tauri::async_runtime::JoinHandle;
use tokio::sync::RwLock;

#[derive(Default)]
pub struct AppState {
    pub connections: RwLock<HashMap<String, ConnectionState>>,
    pub connect_attempts: RwLock<HashMap<String, ConnectAttemptState>>,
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
}
