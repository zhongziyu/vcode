use std::sync::Arc;

use tokio::sync::{OwnedSemaphorePermit, Semaphore};

const MAX_CONCURRENT_BULK_IO: usize = 1;

#[derive(Clone)]
pub struct RemoteIoBudget {
    bulk: Arc<Semaphore>,
}

impl Default for RemoteIoBudget {
    fn default() -> Self {
        Self {
            bulk: Arc::new(Semaphore::new(MAX_CONCURRENT_BULK_IO)),
        }
    }
}

impl RemoteIoBudget {
    pub async fn acquire_bulk(&self) -> OwnedSemaphorePermit {
        Arc::clone(&self.bulk)
            .acquire_owned()
            .await
            .expect("remote I/O budget must remain open")
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::RemoteIoBudget;

    #[tokio::test]
    async fn limits_bulk_io_to_one_operation() {
        let budget = Arc::new(RemoteIoBudget::default());
        let first = budget.acquire_bulk().await;
        let waiting_budget = Arc::clone(&budget);
        let second = tokio::spawn(async move { waiting_budget.acquire_bulk().await });
        tokio::task::yield_now().await;

        assert!(!second.is_finished());
        drop(first);
        assert!(second.await.is_ok());
    }
}
