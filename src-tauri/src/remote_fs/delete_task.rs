use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub enum DeleteTaskPhase {
    Queued,
    Scanning,
    ReadyToDelete,
    Deleting,
    Completed,
    Canceling,
    Canceled,
    Failed,
}

impl DeleteTaskPhase {
    #[allow(dead_code)]
    pub fn is_terminal(self) -> bool {
        matches!(
            self,
            DeleteTaskPhase::Completed | DeleteTaskPhase::Canceled | DeleteTaskPhase::Failed
        )
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct DeleteTaskProgress {
    pub scanned_entries: u64,
    pub planned_files: u64,
    pub planned_directories: u64,
    pub planned_symlinks: u64,
    pub deleted_files: u64,
    pub deleted_directories: u64,
    pub current_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct DeleteTaskSnapshot {
    pub task_id: String,
    pub connection_id: String,
    pub root_path: String,
    pub phase: DeleteTaskPhase,
    pub progress: DeleteTaskProgress,
    pub cancel_requested: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
#[allow(dead_code)]
pub enum DeletePlannedEntryKind {
    File,
    Directory,
    Symlink,
}

#[derive(Debug, Clone, PartialEq, Eq)]
#[allow(dead_code)]
pub struct DeletePlannedEntry {
    pub path: String,
    pub kind: DeletePlannedEntryKind,
}

#[derive(Debug, Clone, PartialEq, Eq)]
#[allow(dead_code)]
pub enum DeletePlanAction {
    RemoveFileLike(String),
    RemoveDirectory(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
#[allow(dead_code)]
pub struct DeleteTaskPlan {
    root_path: String,
    entries: Vec<DeletePlannedEntry>,
}

#[derive(Debug, Clone, Default)]
#[allow(dead_code)]
pub struct DeleteTaskCancelToken {
    requested: Arc<AtomicBool>,
}

impl DeleteTaskSnapshot {
    #[allow(dead_code)]
    pub fn new(task_id: String, connection_id: String, root_path: String) -> Self {
        Self {
            task_id,
            connection_id,
            root_path,
            phase: DeleteTaskPhase::Queued,
            progress: DeleteTaskProgress::default(),
            cancel_requested: false,
            error: None,
        }
    }

    #[allow(dead_code)]
    pub fn begin_scanning(mut self) -> Self {
        self.phase = DeleteTaskPhase::Scanning;
        self
    }

    #[allow(dead_code)]
    pub fn record_planned_entry(mut self, entry: &DeletePlannedEntry) -> Self {
        self.progress.scanned_entries += 1;
        self.progress.current_path = Some(entry.path.clone());

        match entry.kind {
            DeletePlannedEntryKind::File => self.progress.planned_files += 1,
            DeletePlannedEntryKind::Directory => self.progress.planned_directories += 1,
            DeletePlannedEntryKind::Symlink => self.progress.planned_symlinks += 1,
        }

        self
    }

    #[allow(dead_code)]
    pub fn ready_to_delete(mut self) -> Self {
        self.phase = DeleteTaskPhase::ReadyToDelete;
        self.progress.current_path = None;
        self
    }

    #[allow(dead_code)]
    pub fn begin_deleting(mut self) -> Self {
        self.phase = DeleteTaskPhase::Deleting;
        self
    }

    #[allow(dead_code)]
    pub fn record_delete_action(mut self, action: &DeletePlanAction) -> Self {
        match action {
            DeletePlanAction::RemoveFileLike(path) => {
                self.progress.deleted_files += 1;
                self.progress.current_path = Some(path.clone());
            }
            DeletePlanAction::RemoveDirectory(path) => {
                self.progress.deleted_directories += 1;
                self.progress.current_path = Some(path.clone());
            }
        }

        self
    }

    #[allow(dead_code)]
    pub fn request_cancel(mut self) -> Self {
        self.cancel_requested = true;
        match self.phase {
            DeleteTaskPhase::ReadyToDelete => {
                self.phase = DeleteTaskPhase::Canceled;
                self.progress.current_path = None;
            }
            DeleteTaskPhase::Completed | DeleteTaskPhase::Canceled | DeleteTaskPhase::Failed => {}
            _ => {
                self.phase = DeleteTaskPhase::Canceling;
            }
        }

        self
    }

    #[allow(dead_code)]
    pub fn complete(mut self) -> Self {
        self.phase = DeleteTaskPhase::Completed;
        self.progress.current_path = None;
        self
    }

    #[allow(dead_code)]
    pub fn cancel(mut self) -> Self {
        self.phase = DeleteTaskPhase::Canceled;
        self.cancel_requested = true;
        self.progress.current_path = None;
        self
    }

    #[allow(dead_code)]
    pub fn fail(mut self, error: String) -> Self {
        self.phase = DeleteTaskPhase::Failed;
        self.error = Some(error);
        self
    }
}

impl DeleteTaskPlan {
    #[allow(dead_code)]
    pub fn new(root_path: String) -> Self {
        Self {
            root_path,
            entries: Vec::new(),
        }
    }

    #[allow(dead_code)]
    pub fn root_path(&self) -> &str {
        &self.root_path
    }

    #[allow(dead_code)]
    pub fn entries(&self) -> &[DeletePlannedEntry] {
        &self.entries
    }

    #[allow(dead_code)]
    pub fn push_file(&mut self, path: String) -> DeletePlannedEntry {
        self.push(path, DeletePlannedEntryKind::File)
    }

    #[allow(dead_code)]
    pub fn push_directory(&mut self, path: String) -> DeletePlannedEntry {
        self.push(path, DeletePlannedEntryKind::Directory)
    }

    #[allow(dead_code)]
    pub fn push_symlink(&mut self, path: String) -> DeletePlannedEntry {
        self.push(path, DeletePlannedEntryKind::Symlink)
    }

    #[allow(dead_code)]
    pub fn delete_actions(&self) -> Vec<DeletePlanAction> {
        let mut actions = Vec::new();

        for entry in &self.entries {
            if matches!(
                entry.kind,
                DeletePlannedEntryKind::File | DeletePlannedEntryKind::Symlink
            ) {
                actions.push(DeletePlanAction::RemoveFileLike(entry.path.clone()));
            }
        }

        for entry in self.entries.iter().rev() {
            if matches!(entry.kind, DeletePlannedEntryKind::Directory) {
                actions.push(DeletePlanAction::RemoveDirectory(entry.path.clone()));
            }
        }

        actions
    }

    fn push(&mut self, path: String, kind: DeletePlannedEntryKind) -> DeletePlannedEntry {
        let entry = DeletePlannedEntry { path, kind };
        self.entries.push(entry.clone());
        entry
    }
}

impl DeleteTaskCancelToken {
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
    use super::{
        DeletePlanAction, DeleteTaskCancelToken, DeleteTaskPhase, DeleteTaskPlan,
        DeleteTaskSnapshot,
    };

    #[test]
    fn orders_file_like_entries_before_directories() {
        let mut plan = DeleteTaskPlan::new("/work/output".to_string());
        plan.push_directory("/work/output".to_string());
        plan.push_file("/work/output/log.txt".to_string());
        plan.push_directory("/work/output/nested".to_string());
        plan.push_symlink("/work/output/nested/latest".to_string());

        assert_eq!(
            plan.delete_actions(),
            vec![
                DeletePlanAction::RemoveFileLike("/work/output/log.txt".to_string()),
                DeletePlanAction::RemoveFileLike("/work/output/nested/latest".to_string()),
                DeletePlanAction::RemoveDirectory("/work/output/nested".to_string()),
                DeletePlanAction::RemoveDirectory("/work/output".to_string()),
            ],
        );
    }

    #[test]
    fn tracks_task_snapshot_progress_and_phases() {
        let mut plan = DeleteTaskPlan::new("/work/output".to_string());
        plan.push_directory("/work/output".to_string());
        plan.push_file("/work/output/log.txt".to_string());
        plan.push_symlink("/work/output/latest".to_string());

        let mut snapshot = DeleteTaskSnapshot::new(
            "task-1".to_string(),
            "connection-1".to_string(),
            plan.root_path().to_string(),
        )
        .begin_scanning();

        for entry in plan.entries() {
            snapshot = snapshot.record_planned_entry(entry);
        }

        assert_eq!(snapshot.phase, DeleteTaskPhase::Scanning);
        assert_eq!(snapshot.progress.scanned_entries, 3);
        assert_eq!(snapshot.progress.planned_files, 1);
        assert_eq!(snapshot.progress.planned_directories, 1);
        assert_eq!(snapshot.progress.planned_symlinks, 1);
        assert_eq!(
            snapshot.progress.current_path,
            Some("/work/output/latest".to_string()),
        );

        snapshot = snapshot.ready_to_delete().begin_deleting();
        for action in plan.delete_actions() {
            snapshot = snapshot.record_delete_action(&action);
        }

        assert_eq!(snapshot.progress.deleted_files, 2);
        assert_eq!(snapshot.progress.deleted_directories, 1);
        assert_eq!(snapshot.complete().phase, DeleteTaskPhase::Completed,);
    }

    #[test]
    fn cancel_token_is_shareable() {
        let token = DeleteTaskCancelToken::new();
        let cloned = token.clone();

        assert!(!token.is_cancel_requested());
        cloned.request_cancel();
        assert!(token.is_cancel_requested());
    }

    #[test]
    fn canceling_snapshot_preserves_completed_terminal_state() {
        let completed = DeleteTaskSnapshot::new(
            "task-1".to_string(),
            "connection-1".to_string(),
            "/work/output".to_string(),
        )
        .complete()
        .request_cancel();

        assert_eq!(completed.phase, DeleteTaskPhase::Completed);
        assert!(completed.cancel_requested);
    }

    #[test]
    fn canceling_ready_snapshot_finishes_without_deleting() {
        let canceled = DeleteTaskSnapshot::new(
            "task-1".to_string(),
            "connection-1".to_string(),
            "/work/output".to_string(),
        )
        .ready_to_delete()
        .request_cancel();

        assert_eq!(canceled.phase, DeleteTaskPhase::Canceled);
        assert!(canceled.cancel_requested);
    }

    #[test]
    fn marks_terminal_phases() {
        assert!(!DeleteTaskPhase::Queued.is_terminal());
        assert!(!DeleteTaskPhase::Deleting.is_terminal());
        assert!(DeleteTaskPhase::Completed.is_terminal());
        assert!(DeleteTaskPhase::Canceled.is_terminal());
        assert!(DeleteTaskPhase::Failed.is_terminal());
    }
}
