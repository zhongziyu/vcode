use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub enum DownloadTaskPhase {
    Queued,
    Downloading,
    Completed,
    Canceling,
    Canceled,
    Failed,
}

impl DownloadTaskPhase {
    #[allow(dead_code)]
    pub fn is_terminal(self) -> bool {
        matches!(
            self,
            DownloadTaskPhase::Completed | DownloadTaskPhase::Canceled | DownloadTaskPhase::Failed
        )
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct DownloadTaskProgress {
    pub downloaded_files: u64,
    pub downloaded_directories: u64,
    pub skipped_symlinks: u64,
    pub downloaded_bytes: u64,
    pub current_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct DownloadTaskSnapshot {
    pub task_id: String,
    pub connection_id: String,
    pub root_path: String,
    pub local_path: Option<String>,
    pub phase: DownloadTaskPhase,
    pub progress: DownloadTaskProgress,
    pub cancel_requested: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Default)]
#[allow(dead_code)]
pub struct DownloadTaskCancelToken {
    requested: Arc<AtomicBool>,
}

impl DownloadTaskSnapshot {
    #[allow(dead_code)]
    pub fn new(task_id: String, connection_id: String, root_path: String) -> Self {
        Self {
            task_id,
            connection_id,
            root_path,
            local_path: None,
            phase: DownloadTaskPhase::Queued,
            progress: DownloadTaskProgress::default(),
            cancel_requested: false,
            error: None,
        }
    }

    #[allow(dead_code)]
    pub fn begin_downloading(mut self) -> Self {
        self.phase = DownloadTaskPhase::Downloading;
        self
    }

    #[allow(dead_code)]
    pub fn set_root_path(mut self, root_path: String) -> Self {
        self.root_path = root_path;
        self
    }

    #[allow(dead_code)]
    pub fn set_local_path(mut self, local_path: String) -> Self {
        self.local_path = Some(local_path);
        self
    }

    #[allow(dead_code)]
    pub fn record_current_path(mut self, path: String) -> Self {
        self.progress.current_path = Some(path);
        self
    }

    #[allow(dead_code)]
    pub fn record_bytes(mut self, bytes: u64) -> Self {
        self.progress.downloaded_bytes += bytes;
        self
    }

    #[allow(dead_code)]
    pub fn record_file(mut self, path: String) -> Self {
        self.progress.downloaded_files += 1;
        self.progress.current_path = Some(path);
        self
    }

    #[allow(dead_code)]
    pub fn record_directory(mut self, path: String) -> Self {
        self.progress.downloaded_directories += 1;
        self.progress.current_path = Some(path);
        self
    }

    #[allow(dead_code)]
    pub fn record_skipped_symlink(mut self, path: String) -> Self {
        self.progress.skipped_symlinks += 1;
        self.progress.current_path = Some(path);
        self
    }

    #[allow(dead_code)]
    pub fn request_cancel(mut self) -> Self {
        self.cancel_requested = true;
        match self.phase {
            DownloadTaskPhase::Queued | DownloadTaskPhase::Downloading => {
                self.phase = DownloadTaskPhase::Canceling;
            }
            DownloadTaskPhase::Completed
            | DownloadTaskPhase::Canceled
            | DownloadTaskPhase::Failed
            | DownloadTaskPhase::Canceling => {}
        }

        self
    }

    #[allow(dead_code)]
    pub fn complete(mut self) -> Self {
        self.phase = DownloadTaskPhase::Completed;
        self.progress.current_path = None;
        self
    }

    #[allow(dead_code)]
    pub fn cancel(mut self) -> Self {
        self.phase = DownloadTaskPhase::Canceled;
        self.cancel_requested = true;
        self.progress.current_path = None;
        self
    }

    #[allow(dead_code)]
    pub fn fail(mut self, error: String) -> Self {
        self.phase = DownloadTaskPhase::Failed;
        self.error = Some(error);
        self.progress.current_path = None;
        self
    }
}

impl DownloadTaskCancelToken {
    #[allow(dead_code)]
    pub fn new() -> Self {
        Self::default()
    }

    #[allow(dead_code)]
    pub fn request_cancel(&self) {
        self.requested.store(true, Ordering::SeqCst);
    }

    #[allow(dead_code)]
    pub fn is_cancel_requested(&self) -> bool {
        self.requested.load(Ordering::SeqCst)
    }
}

#[cfg(test)]
mod tests {
    use super::{DownloadTaskCancelToken, DownloadTaskPhase, DownloadTaskSnapshot};

    #[test]
    fn tracks_download_progress_and_phases() {
        let snapshot = DownloadTaskSnapshot::new(
            "task-1".to_string(),
            "connection-1".to_string(),
            "/work/output".to_string(),
        )
        .begin_downloading()
        .set_local_path("/home/me/Downloads/vcode/dev/output".to_string())
        .record_current_path("/work/output/app.log".to_string())
        .record_bytes(128)
        .record_file("/work/output/app.log".to_string())
        .record_directory("/work/output/nested".to_string())
        .record_skipped_symlink("/work/output/latest".to_string());

        assert_eq!(snapshot.phase, DownloadTaskPhase::Downloading);
        assert_eq!(
            snapshot.local_path.as_deref(),
            Some("/home/me/Downloads/vcode/dev/output")
        );
        assert_eq!(snapshot.progress.downloaded_bytes, 128);
        assert_eq!(snapshot.progress.downloaded_files, 1);
        assert_eq!(snapshot.progress.downloaded_directories, 1);
        assert_eq!(snapshot.progress.skipped_symlinks, 1);
        assert_eq!(snapshot.complete().phase, DownloadTaskPhase::Completed);
    }

    #[test]
    fn cancel_token_is_shareable() {
        let token = DownloadTaskCancelToken::new();
        let cloned = token.clone();

        assert!(!token.is_cancel_requested());
        cloned.request_cancel();
        assert!(token.is_cancel_requested());
    }

    #[test]
    fn canceling_snapshot_preserves_terminal_state() {
        let completed = DownloadTaskSnapshot::new(
            "task-1".to_string(),
            "connection-1".to_string(),
            "/work/output".to_string(),
        )
        .complete()
        .request_cancel();

        assert_eq!(completed.phase, DownloadTaskPhase::Completed);
        assert!(completed.cancel_requested);
    }
}
