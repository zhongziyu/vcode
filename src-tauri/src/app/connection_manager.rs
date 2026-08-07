use std::collections::HashMap;
use std::fmt::{Display, Formatter};
use std::sync::Arc;

use tokio::sync::{RwLock, RwLockReadGuard};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConnectionPhase {
    Connecting,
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
            ConnectionPhase::Connecting => write!(
                formatter,
                "Wait for {} to finish connecting",
                self.host_alias
            ),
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
    resource: Option<Arc<T>>,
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
    pub async fn begin_connect(
        &self,
        id: String,
        host_alias: String,
    ) -> Result<ConnectionSnapshot, ActiveConnectionError> {
        let mut connections = self.connections.write().await;
        if let Some(active) = connections.values().next() {
            return Err(ActiveConnectionError {
                id: active.id.clone(),
                host_alias: active.host_alias.clone(),
                phase: active.phase,
            });
        }

        let connection = ConnectionState {
            id: id.clone(),
            host_alias,
            phase: ConnectionPhase::Connecting,
            resource: None,
        };
        let snapshot = connection.snapshot();
        connections.insert(id.clone(), connection);
        Ok(snapshot)
    }

    pub async fn finish_connect(&self, id: &str, resource: T) -> Option<ConnectionSnapshot> {
        let mut connections = self.connections.write().await;
        let connection = connections.get_mut(id)?;
        if connection.phase != ConnectionPhase::Connecting || connection.resource.is_some() {
            return None;
        }

        connection.resource = Some(Arc::new(resource));
        connection.phase = ConnectionPhase::Open;
        Some(connection.snapshot())
    }

    pub async fn cancel_connect(&self, id: &str) -> bool {
        let mut connections = self.connections.write().await;
        let should_remove = connections
            .get(id)
            .is_some_and(|connection| connection.phase == ConnectionPhase::Connecting);
        should_remove && connections.remove(id).is_some()
    }

    pub async fn open(&self, id: &str) -> Option<OpenConnection<T>> {
        let connections = self.connections.read().await;
        let connection = connections.get(id)?;
        if connection.phase != ConnectionPhase::Open {
            return None;
        }

        Some(OpenConnection {
            host_alias: connection.host_alias.clone(),
            resource: Arc::clone(
                connection
                    .resource
                    .as_ref()
                    .expect("open connection must own its resource"),
            ),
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
        Arc::clone(
            self.connection()
                .resource
                .as_ref()
                .expect("open connection guard must own its resource"),
        )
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
    async fn transitions_from_connecting_to_open_and_closing() {
        let manager = ConnectionManager::default();
        let connecting = manager
            .begin_connect("conn-1".to_string(), "dev".to_string())
            .await
            .unwrap();

        assert_eq!(connecting.phase, ConnectionPhase::Connecting);
        assert!(manager.open("conn-1").await.is_none());
        assert_eq!(
            manager.finish_connect("conn-1", ()).await.unwrap().phase,
            ConnectionPhase::Open,
        );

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
                .begin_connect("conn-2".to_string(), "prod".to_string())
                .await
                .unwrap_err()
                .phase,
            ConnectionPhase::Closing,
        );
        assert!(manager.finish_close("conn-1").await);
        assert!(manager.snapshot("conn-1").await.is_none());
    }

    #[tokio::test]
    async fn enforces_a_single_connection_slot_during_connect() {
        let manager = ConnectionManager::<()>::default();
        manager
            .begin_connect("conn-1".to_string(), "dev".to_string())
            .await
            .unwrap();

        let error = manager
            .begin_connect("conn-2".to_string(), "prod".to_string())
            .await
            .unwrap_err();

        assert_eq!(error.id, "conn-1");
        assert_eq!(error.host_alias, "dev");
        assert_eq!(error.phase, ConnectionPhase::Connecting);
    }

    #[tokio::test]
    async fn canceled_connect_cannot_finish_after_a_new_reservation() {
        let manager = ConnectionManager::default();
        manager
            .begin_connect("conn-old".to_string(), "dev".to_string())
            .await
            .unwrap();

        assert!(manager.cancel_connect("conn-old").await);
        manager
            .begin_connect("conn-new".to_string(), "prod".to_string())
            .await
            .unwrap();

        assert!(manager.finish_connect("conn-old", "stale").await.is_none());
        assert!(manager.open("conn-new").await.is_none());
        manager.finish_connect("conn-new", "current").await.unwrap();
        assert_eq!(*manager.open("conn-new").await.unwrap().resource, "current");
    }

    #[tokio::test]
    async fn keeps_open_registration_guards_valid_until_released() {
        let manager = Arc::new(ConnectionManager::default());
        manager
            .begin_connect("conn-1".to_string(), "dev".to_string())
            .await
            .unwrap();
        manager.finish_connect("conn-1", "sftp").await.unwrap();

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
