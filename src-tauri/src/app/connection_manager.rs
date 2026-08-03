use std::collections::HashMap;
use std::fmt::{Display, Formatter};
use std::sync::Arc;

use tokio::sync::{RwLock, RwLockReadGuard};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConnectionPhase {
    Open,
    Closing,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConnectionSnapshot {
    pub id: String,
    pub host_alias: String,
    pub phase: ConnectionPhase,
}

pub struct OpenConnection<T> {
    pub host_alias: String,
    pub resource: Arc<T>,
}

pub struct OpenConnectionGuard<'a, T> {
    connections: RwLockReadGuard<'a, HashMap<String, ConnectionState<T>>>,
    id: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActiveConnectionError {
    pub id: String,
    pub host_alias: String,
    pub phase: ConnectionPhase,
}

impl Display for ActiveConnectionError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> std::fmt::Result {
        match self.phase {
            ConnectionPhase::Open => write!(
                formatter,
                "Disconnect {} before opening another connection",
                self.host_alias
            ),
            ConnectionPhase::Closing => write!(
                formatter,
                "Wait for {} to finish disconnecting",
                self.host_alias
            ),
        }
    }
}

struct ConnectionState<T> {
    id: String,
    host_alias: String,
    phase: ConnectionPhase,
    resource: Arc<T>,
}

pub struct ConnectionManager<T> {
    connections: RwLock<HashMap<String, ConnectionState<T>>>,
}

impl<T> Default for ConnectionManager<T> {
    fn default() -> Self {
        Self {
            connections: RwLock::new(HashMap::new()),
        }
    }
}

impl<T> ConnectionManager<T> {
    pub async fn insert_open(
        &self,
        id: String,
        host_alias: String,
        resource: T,
    ) -> Result<(), ActiveConnectionError> {
        let mut connections = self.connections.write().await;
        if let Some(active) = connections.values().next() {
            return Err(ActiveConnectionError {
                id: active.id.clone(),
                host_alias: active.host_alias.clone(),
                phase: active.phase,
            });
        }

        connections.insert(
            id.clone(),
            ConnectionState {
                id,
                host_alias,
                phase: ConnectionPhase::Open,
                resource: Arc::new(resource),
            },
        );
        Ok(())
    }

    pub async fn open(&self, id: &str) -> Option<OpenConnection<T>> {
        let connections = self.connections.read().await;
        let connection = connections.get(id)?;
        if connection.phase != ConnectionPhase::Open {
            return None;
        }

        Some(OpenConnection {
            host_alias: connection.host_alias.clone(),
            resource: Arc::clone(&connection.resource),
        })
    }

    pub async fn open_guard(&self, id: &str) -> Option<OpenConnectionGuard<'_, T>> {
        let connections = self.connections.read().await;
        if connections.get(id)?.phase != ConnectionPhase::Open {
            return None;
        }

        Some(OpenConnectionGuard {
            connections,
            id: id.to_string(),
        })
    }

    pub async fn begin_close(&self, id: &str) -> Option<ConnectionSnapshot> {
        let mut connections = self.connections.write().await;
        let connection = connections.get_mut(id)?;
        if connection.phase != ConnectionPhase::Open {
            return None;
        }

        connection.phase = ConnectionPhase::Closing;
        Some(connection.snapshot())
    }

    pub async fn finish_close(&self, id: &str) -> bool {
        let mut connections = self.connections.write().await;
        let should_remove = connections
            .get(id)
            .is_some_and(|connection| connection.phase == ConnectionPhase::Closing);
        should_remove && connections.remove(id).is_some()
    }

    #[cfg(test)]
    async fn snapshot(&self, id: &str) -> Option<ConnectionSnapshot> {
        self.connections
            .read()
            .await
            .get(id)
            .map(ConnectionState::snapshot)
    }
}

impl<T> ConnectionState<T> {
    fn snapshot(&self) -> ConnectionSnapshot {
        ConnectionSnapshot {
            id: self.id.clone(),
            host_alias: self.host_alias.clone(),
            phase: self.phase,
        }
    }
}

impl<T> OpenConnectionGuard<'_, T> {
    pub fn host_alias(&self) -> &str {
        &self.connection().host_alias
    }

    pub fn resource(&self) -> Arc<T> {
        Arc::clone(&self.connection().resource)
    }

    fn connection(&self) -> &ConnectionState<T> {
        self.connections
            .get(&self.id)
            .expect("open connection guard must retain its connection")
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::{ConnectionManager, ConnectionPhase};

    #[tokio::test]
    async fn transitions_from_open_to_closing_before_removal() {
        let manager = ConnectionManager::default();
        manager
            .insert_open("conn-1".to_string(), "dev".to_string(), ())
            .await
            .unwrap();

        assert!(manager.open("conn-1").await.is_some());
        assert_eq!(
            manager.begin_close("conn-1").await.unwrap().phase,
            ConnectionPhase::Closing,
        );
        assert!(manager.open("conn-1").await.is_none());
        assert!(manager.open_guard("conn-1").await.is_none());
        assert_eq!(
            manager.snapshot("conn-1").await.unwrap().phase,
            ConnectionPhase::Closing,
        );
        assert_eq!(
            manager
                .insert_open("conn-2".to_string(), "prod".to_string(), ())
                .await
                .unwrap_err()
                .phase,
            ConnectionPhase::Closing,
        );
        assert!(manager.finish_close("conn-1").await);
        assert!(manager.snapshot("conn-1").await.is_none());
    }

    #[tokio::test]
    async fn enforces_a_single_active_connection() {
        let manager = ConnectionManager::default();
        manager
            .insert_open("conn-1".to_string(), "dev".to_string(), ())
            .await
            .unwrap();

        let error = manager
            .insert_open("conn-2".to_string(), "prod".to_string(), ())
            .await
            .unwrap_err();

        assert_eq!(error.id, "conn-1");
        assert_eq!(error.host_alias, "dev");
        assert_eq!(error.phase, ConnectionPhase::Open);
    }

    #[tokio::test]
    async fn keeps_open_registration_guards_valid_until_released() {
        let manager = Arc::new(ConnectionManager::default());
        manager
            .insert_open("conn-1".to_string(), "dev".to_string(), "sftp")
            .await
            .unwrap();

        let guard = manager.open_guard("conn-1").await.unwrap();
        let closing_manager = Arc::clone(&manager);
        let close = tokio::spawn(async move { closing_manager.begin_close("conn-1").await });
        tokio::task::yield_now().await;

        assert_eq!(guard.host_alias(), "dev");
        assert_eq!(*guard.resource(), "sftp");
        assert!(!close.is_finished());

        drop(guard);
        assert_eq!(
            close.await.unwrap().unwrap().phase,
            ConnectionPhase::Closing
        );
        assert!(manager.open_guard("conn-1").await.is_none());
    }
}
