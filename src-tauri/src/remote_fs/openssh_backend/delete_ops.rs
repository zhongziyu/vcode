use std::path::Path;
use std::sync::Arc;

use futures_util::{pin_mut, StreamExt};
use openssh_sftp_client::Sftp;

use crate::app::errors::CommandError;
use crate::remote_fs::delete_task::{
    DeletePlanAction, DeletePlannedEntry, DeletePlannedEntryKind, DeleteTaskCancelToken,
    DeleteTaskSnapshot,
};
use crate::remote_fs::types::{RemoteEntry, RemoteFileKind, RemoteMetadata};

use super::errors::{delete_sftp_error, remote_fs_error};
use super::metadata_to_remote;
use super::path::{join_remote_path, normalized_delete_task_path, split_remote_child_path};

pub async fn delete_entry(sftp: &Arc<Sftp>, path: &str) -> Result<RemoteEntry, CommandError> {
    let (parent, name) = split_remote_child_path(path)?;
    let target_path = join_remote_path(&parent, &name);
    let mut fs = sftp.fs();
    let metadata = metadata_to_remote(
        fs.symlink_metadata(Path::new(&target_path))
            .await
            .map_err(|error| delete_sftp_error("inspect entry", &target_path, error))?,
    );

    match metadata.kind {
        RemoteFileKind::File | RemoteFileKind::Symlink => {
            fs.remove_file(Path::new(&target_path))
                .await
                .map_err(|error| delete_sftp_error("delete file", &target_path, error))?;
        }
        RemoteFileKind::Directory => {
            delete_directory_recursive(sftp, &target_path).await?;
        }
        RemoteFileKind::Other => {
            return Err(remote_fs_error(format!(
                "{target_path} is not a file, directory, or symlink"
            )));
        }
    }

    Ok(RemoteEntry {
        path: target_path,
        name,
        metadata,
    })
}

pub async fn run_delete_task_scan<F>(
    sftp: &Arc<Sftp>,
    task_id: String,
    connection_id: String,
    path: String,
    cancel_token: DeleteTaskCancelToken,
    mut emit_snapshot: F,
) -> DeleteTaskSnapshot
where
    F: FnMut(DeleteTaskSnapshot) + Send,
{
    let task_path = match normalized_delete_task_path(&path) {
        Ok(task_path) => task_path,
        Err(error) => {
            let failed =
                DeleteTaskSnapshot::new(task_id, connection_id, path).fail(error.to_string());
            emit_snapshot(failed.clone());
            return failed;
        }
    };
    let mut snapshot =
        DeleteTaskSnapshot::new(task_id, connection_id, task_path.clone()).begin_scanning();
    emit_snapshot(snapshot.clone());

    match scan_delete_task_preview(
        sftp,
        &task_path,
        &cancel_token,
        &mut snapshot,
        &mut emit_snapshot,
    )
    .await
    {
        Ok(Some(())) => {}
        Ok(None) => {
            let canceled = snapshot.cancel();
            emit_snapshot(canceled.clone());
            return canceled;
        }
        Err(error) => {
            let failed = snapshot.fail(error.to_string());
            emit_snapshot(failed.clone());
            return failed;
        }
    };

    if cancel_token.is_cancel_requested() {
        let canceled = snapshot.cancel();
        emit_snapshot(canceled.clone());
        return canceled;
    }

    snapshot = snapshot.ready_to_delete();
    emit_snapshot(snapshot.clone());
    snapshot
}

pub async fn run_delete_task_execution<F>(
    sftp: &Arc<Sftp>,
    mut snapshot: DeleteTaskSnapshot,
    cancel_token: DeleteTaskCancelToken,
    mut emit_snapshot: F,
) -> DeleteTaskSnapshot
where
    F: FnMut(DeleteTaskSnapshot) + Send,
{
    if cancel_token.is_cancel_requested() {
        let canceled = snapshot.cancel();
        emit_snapshot(canceled.clone());
        return canceled;
    }

    snapshot = snapshot.begin_deleting();
    emit_snapshot(snapshot.clone());

    match delete_directory_recursive_for_task(
        sftp,
        &snapshot.root_path.clone(),
        &cancel_token,
        &mut snapshot,
        &mut emit_snapshot,
    )
    .await
    {
        Ok(true) => {
            let completed = snapshot.complete();
            emit_snapshot(completed.clone());
            completed
        }
        Ok(false) => {
            let canceled = snapshot.cancel();
            emit_snapshot(canceled.clone());
            canceled
        }
        Err(error) => {
            let failed = snapshot.fail(error.to_string());
            emit_snapshot(failed.clone());
            failed
        }
    }
}

async fn delete_directory_recursive(sftp: &Arc<Sftp>, root_path: &str) -> Result<(), CommandError> {
    let mut directories_to_visit = vec![root_path.to_string()];
    let mut directories_to_remove = Vec::new();
    let mut files_to_remove = Vec::new();

    while let Some(directory_path) = directories_to_visit.pop() {
        let mut fs = sftp.fs();
        let metadata = metadata_to_remote(
            fs.symlink_metadata(Path::new(&directory_path))
                .await
                .map_err(|error| delete_sftp_error("inspect entry", &directory_path, error))?,
        );

        match metadata.kind {
            RemoteFileKind::File | RemoteFileKind::Symlink => {
                files_to_remove.push(directory_path);
                continue;
            }
            RemoteFileKind::Directory => {}
            RemoteFileKind::Other => {
                return Err(remote_fs_error(format!(
                    "cannot delete {directory_path}; unsupported entry type"
                )));
            }
        }

        let dir = fs
            .open_dir(Path::new(&directory_path))
            .await
            .map_err(|error| delete_sftp_error("read folder", &directory_path, error))?;
        let read_dir = dir.read_dir();
        pin_mut!(read_dir);
        directories_to_remove.push(directory_path.clone());

        while let Some(entry) = read_dir.next().await {
            let entry =
                entry.map_err(|error| delete_sftp_error("read folder", &directory_path, error))?;
            let name = entry.filename().to_string_lossy().to_string();

            if name == "." || name == ".." {
                continue;
            }

            let child_path = join_remote_path(&directory_path, &name);
            let mut fs = sftp.fs();
            let metadata = metadata_to_remote(
                fs.symlink_metadata(Path::new(&child_path))
                    .await
                    .map_err(|error| delete_sftp_error("inspect entry", &child_path, error))?,
            );

            match metadata.kind {
                RemoteFileKind::File | RemoteFileKind::Symlink => {
                    files_to_remove.push(child_path);
                }
                RemoteFileKind::Directory => {
                    directories_to_visit.push(child_path);
                }
                RemoteFileKind::Other => {
                    return Err(remote_fs_error(format!(
                        "cannot delete {child_path}; unsupported entry type"
                    )));
                }
            }
        }
    }

    for file_path in files_to_remove {
        let mut fs = sftp.fs();
        fs.remove_file(Path::new(&file_path))
            .await
            .map_err(|error| delete_sftp_error("delete file", &file_path, error))?;
    }

    for directory_path in directories_to_remove.iter().rev() {
        let mut fs = sftp.fs();
        fs.remove_dir(Path::new(directory_path))
            .await
            .map_err(|error| delete_sftp_error("delete folder", directory_path, error))?;
    }

    Ok(())
}

async fn delete_directory_recursive_for_task<F>(
    sftp: &Arc<Sftp>,
    root_path: &str,
    cancel_token: &DeleteTaskCancelToken,
    snapshot: &mut DeleteTaskSnapshot,
    emit_snapshot: &mut F,
) -> Result<bool, CommandError>
where
    F: FnMut(DeleteTaskSnapshot) + Send,
{
    enum DeleteVisit {
        Inspect(String),
        RemoveDirectory(String),
    }

    let mut stack = vec![DeleteVisit::Inspect(root_path.to_string())];

    while let Some(visit) = stack.pop() {
        if cancel_token.is_cancel_requested() {
            return Ok(false);
        }

        match visit {
            DeleteVisit::Inspect(path) => {
                let metadata = symlink_metadata_for_delete(sftp, &path).await?;
                match metadata.kind {
                    RemoteFileKind::File | RemoteFileKind::Symlink => {
                        let action = DeletePlanAction::RemoveFileLike(path);
                        run_delete_plan_action(sftp, &action).await?;
                        *snapshot = snapshot.clone().record_delete_action(&action);
                        emit_snapshot(snapshot.clone());
                    }
                    RemoteFileKind::Directory => {
                        stack.push(DeleteVisit::RemoveDirectory(path.clone()));

                        let mut fs = sftp.fs();
                        let dir = fs
                            .open_dir(Path::new(&path))
                            .await
                            .map_err(|error| delete_sftp_error("read folder", &path, error))?;
                        let read_dir = dir.read_dir();
                        pin_mut!(read_dir);

                        while let Some(entry) = read_dir.next().await {
                            if cancel_token.is_cancel_requested() {
                                return Ok(false);
                            }

                            let entry = entry
                                .map_err(|error| delete_sftp_error("read folder", &path, error))?;
                            let name = entry.filename().to_string_lossy().to_string();

                            if name == "." || name == ".." {
                                continue;
                            }

                            stack.push(DeleteVisit::Inspect(join_remote_path(&path, &name)));
                        }
                    }
                    RemoteFileKind::Other => {
                        return Err(remote_fs_error(format!(
                            "cannot delete {path}; unsupported entry type"
                        )));
                    }
                }
            }
            DeleteVisit::RemoveDirectory(path) => {
                let action = DeletePlanAction::RemoveDirectory(path);
                run_delete_plan_action(sftp, &action).await?;
                *snapshot = snapshot.clone().record_delete_action(&action);
                emit_snapshot(snapshot.clone());
            }
        }
    }

    Ok(true)
}

async fn scan_delete_task_preview<F>(
    sftp: &Arc<Sftp>,
    root_path: &str,
    cancel_token: &DeleteTaskCancelToken,
    snapshot: &mut DeleteTaskSnapshot,
    emit_snapshot: &mut F,
) -> Result<Option<()>, CommandError>
where
    F: FnMut(DeleteTaskSnapshot) + Send,
{
    if cancel_token.is_cancel_requested() {
        return Ok(None);
    }

    let metadata = symlink_metadata_for_delete(sftp, root_path).await?;
    if !matches!(metadata.kind, RemoteFileKind::Directory) {
        return Err(remote_fs_error(format!(
            "delete tasks can only scan folders; {root_path} is not a folder"
        )));
    }

    let mut fs = sftp.fs();
    let dir = fs
        .open_dir(Path::new(root_path))
        .await
        .map_err(|error| delete_sftp_error("read folder", root_path, error))?;
    let read_dir = dir.read_dir();
    pin_mut!(read_dir);

    while let Some(entry) = read_dir.next().await {
        if cancel_token.is_cancel_requested() {
            return Ok(None);
        }

        let entry = entry.map_err(|error| delete_sftp_error("read folder", root_path, error))?;
        let name = entry.filename().to_string_lossy().to_string();

        if name == "." || name == ".." {
            continue;
        }

        let path = join_remote_path(root_path, &name);
        let metadata = metadata_to_remote(entry.metadata());
        let planned_entry = match metadata.kind {
            RemoteFileKind::File => DeletePlannedEntry {
                path,
                kind: DeletePlannedEntryKind::File,
            },
            RemoteFileKind::Symlink => DeletePlannedEntry {
                path,
                kind: DeletePlannedEntryKind::Symlink,
            },
            RemoteFileKind::Directory => DeletePlannedEntry {
                path,
                kind: DeletePlannedEntryKind::Directory,
            },
            RemoteFileKind::Other => {
                return Err(remote_fs_error(format!(
                    "cannot delete {path}; unsupported entry type"
                )));
            }
        };
        *snapshot = snapshot.clone().record_planned_entry(&planned_entry);
        emit_snapshot(snapshot.clone());
    }

    Ok(Some(()))
}

async fn run_delete_plan_action(
    sftp: &Arc<Sftp>,
    action: &DeletePlanAction,
) -> Result<(), CommandError> {
    match action {
        DeletePlanAction::RemoveFileLike(path) => {
            let mut fs = sftp.fs();
            fs.remove_file(Path::new(path))
                .await
                .map_err(|error| delete_sftp_error("delete file", path, error))
        }
        DeletePlanAction::RemoveDirectory(path) => {
            let mut fs = sftp.fs();
            fs.remove_dir(Path::new(path))
                .await
                .map_err(|error| delete_sftp_error("delete folder", path, error))
        }
    }
}

async fn symlink_metadata_for_delete(
    sftp: &Arc<Sftp>,
    path: &str,
) -> Result<RemoteMetadata, CommandError> {
    let mut fs = sftp.fs();
    Ok(metadata_to_remote(
        fs.symlink_metadata(Path::new(path))
            .await
            .map_err(|error| delete_sftp_error("inspect entry", path, error))?,
    ))
}
