use crate::app::errors::CommandError;
use crate::remote_fs::types::{RemoteEntry, RemoteMetadata, RemotePath, SaveRequest, SaveResult};

#[allow(dead_code)]
pub trait RemoteFs {
    async fn list_dir(&self, path: &RemotePath) -> Result<Vec<RemoteEntry>, CommandError>;
    async fn stat(&self, path: &RemotePath) -> Result<RemoteMetadata, CommandError>;
    async fn read_prefix(&self, path: &RemotePath, max_bytes: u64)
        -> Result<Vec<u8>, CommandError>;
    async fn read_file_limited(
        &self,
        path: &RemotePath,
        max_bytes: u64,
    ) -> Result<Vec<u8>, CommandError>;
    async fn create_file(
        &self,
        parent: &RemotePath,
        name: &str,
    ) -> Result<RemoteEntry, CommandError>;
    async fn create_dir(
        &self,
        parent: &RemotePath,
        name: &str,
    ) -> Result<RemoteEntry, CommandError>;
    async fn rename_entry(
        &self,
        path: &RemotePath,
        new_name: &str,
    ) -> Result<RemoteEntry, CommandError>;
    async fn save_file_atomic(&self, request: SaveRequest) -> Result<SaveResult, CommandError>;
}
