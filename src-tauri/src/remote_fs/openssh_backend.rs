use std::path::{Path, PathBuf};
use std::sync::Arc;

use bytes::BytesMut;
use futures_util::{pin_mut, stream, StreamExt};
use openssh_sftp_client::error::SftpErrorKind;
use openssh_sftp_client::metadata::{MetaData, Permissions};
use openssh_sftp_client::Sftp;
use tokio::io::AsyncSeekExt;

use crate::app::errors::CommandError;
use crate::remote_fs::delete_task::{
    DeletePlanAction, DeletePlannedEntry, DeletePlannedEntryKind, DeleteTaskCancelToken,
    DeleteTaskSnapshot,
};
use crate::remote_fs::types::{
    ConflictPolicy, FileWindowAnchor, FileWindowEncoding, FileWindowRequest, FileWindowResult,
    LineEnding, OpenFileResult, RemoteEntry, RemoteFileKind, RemoteMetadata, SaveRequest,
    SaveResult, TextEncoding,
};

const BINARY_SAMPLE_BYTES: usize = 8 * 1024;
const MAX_FILE_WINDOW_BYTES: u64 = 512 * 1024;
const MAX_CONCURRENT_SYMLINK_STATS: usize = 8;

pub async fn list_dir(sftp: &Arc<Sftp>, path: &str) -> Result<Vec<RemoteEntry>, CommandError> {
    let mut fs = sftp.fs();
    let dir = fs.open_dir(Path::new(path)).await?;
    let read_dir = dir.read_dir();
    pin_mut!(read_dir);
    let mut entries = Vec::new();
    let mut symlink_entries = Vec::new();

    while let Some(entry) = read_dir.next().await {
        let entry = entry?;
        let name = entry.filename().to_string_lossy().to_string();

        if name == "." || name == ".." {
            continue;
        }

        let entry_path = join_remote_path(path, &name);
        let metadata = metadata_to_remote(entry.metadata());

        if matches!(metadata.kind, RemoteFileKind::Symlink) {
            symlink_entries.push((entries.len(), entry_path.clone()));
        }

        entries.push(RemoteEntry {
            path: entry_path,
            name,
            metadata,
        });
    }

    resolve_list_symlink_metadata(sftp, &mut entries, symlink_entries).await;

    entries.sort_by(|left, right| {
        let left_is_dir = matches!(left.metadata.kind, RemoteFileKind::Directory);
        let right_is_dir = matches!(right.metadata.kind, RemoteFileKind::Directory);

        right_is_dir
            .cmp(&left_is_dir)
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
    });

    Ok(entries)
}

pub async fn create_file(
    sftp: &Arc<Sftp>,
    parent: &str,
    name: &str,
) -> Result<RemoteEntry, CommandError> {
    validate_child_name(name)?;
    let path = join_remote_path(parent, name);
    ensure_entry_does_not_exist(sftp, &path, name).await?;
    let file = sftp
        .options()
        .write(true)
        .create_new(true)
        .open(Path::new(&path))
        .await?;
    file.close().await?;

    let mut fs = sftp.fs();
    let metadata = metadata_to_remote(fs.metadata(Path::new(&path)).await?);
    Ok(RemoteEntry {
        path,
        name: name.to_string(),
        metadata,
    })
}

pub async fn create_dir(
    sftp: &Arc<Sftp>,
    parent: &str,
    name: &str,
) -> Result<RemoteEntry, CommandError> {
    validate_child_name(name)?;
    let path = join_remote_path(parent, name);
    ensure_entry_does_not_exist(sftp, &path, name).await?;
    let mut fs = sftp.fs();
    fs.create_dir(Path::new(&path)).await?;
    let metadata = metadata_to_remote(fs.metadata(Path::new(&path)).await?);

    Ok(RemoteEntry {
        path,
        name: name.to_string(),
        metadata,
    })
}

pub async fn rename_entry(
    sftp: &Arc<Sftp>,
    path: &str,
    new_name: &str,
) -> Result<RemoteEntry, CommandError> {
    validate_child_name(new_name)?;
    let (parent, old_name) = split_remote_child_path(path)?;
    let new_path = join_remote_path(&parent, new_name);
    let mut fs = sftp.fs();

    if old_name == new_name {
        let metadata = metadata_to_remote(fs.metadata(Path::new(path)).await?);
        return Ok(RemoteEntry {
            path: path.to_string(),
            name: old_name,
            metadata,
        });
    }

    if fs.metadata(Path::new(&new_path)).await.is_ok() {
        return Err(remote_fs_error(format!("{new_path} already exists")));
    }

    fs.rename(Path::new(path), Path::new(&new_path)).await?;
    let metadata = metadata_to_remote(fs.metadata(Path::new(&new_path)).await?);

    Ok(RemoteEntry {
        path: new_path,
        name: new_name.to_string(),
        metadata,
    })
}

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

pub async fn open_file(sftp: &Arc<Sftp>, path: &str) -> Result<OpenFileResult, CommandError> {
    let mut fs = sftp.fs();
    let metadata = metadata_to_remote(fs.metadata(Path::new(path)).await?);

    if !matches!(metadata.kind, RemoteFileKind::File) {
        return Err(remote_fs_error(format!("{path} is not a regular file")));
    }

    let bytes = fs.read(Path::new(path)).await?.to_vec();

    if looks_binary(&bytes) {
        return Err(CommandError::BinaryFile {
            path: path.to_string(),
        });
    }

    let (encoding, text_bytes) = if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        (TextEncoding::Utf8Bom, &bytes[3..])
    } else {
        (TextEncoding::Utf8, bytes.as_slice())
    };

    let text =
        String::from_utf8(text_bytes.to_vec()).map_err(|_| CommandError::UnsupportedEncoding {
            path: path.to_string(),
        })?;
    let line_ending = detect_line_ending(&text);

    Ok(OpenFileResult {
        path: path.to_string(),
        text,
        metadata,
        encoding,
        line_ending,
    })
}

pub async fn stat_path(sftp: &Arc<Sftp>, path: &str) -> Result<RemoteMetadata, CommandError> {
    let mut fs = sftp.fs();
    let metadata = metadata_to_remote(fs.metadata(Path::new(path)).await?);

    if !matches!(metadata.kind, RemoteFileKind::File) {
        return Err(remote_fs_error(format!("{path} is not a regular file")));
    }

    Ok(metadata)
}

pub async fn read_file_window(
    sftp: &Arc<Sftp>,
    request: FileWindowRequest,
) -> Result<FileWindowResult, CommandError> {
    let path = request.path.raw;
    let mut fs = sftp.fs();
    let metadata = metadata_to_remote(fs.metadata(Path::new(&path)).await?);

    if !matches!(metadata.kind, RemoteFileKind::File) {
        return Err(remote_fs_error(format!("{path} is not a regular file")));
    }

    let max_bytes = request.max_bytes.clamp(1, MAX_FILE_WINDOW_BYTES);
    let start_offset = file_window_start_offset(
        &request.anchor,
        request.offset.unwrap_or(0),
        metadata.size,
        max_bytes,
    );
    let bytes_to_read = metadata.size.saturating_sub(start_offset).min(max_bytes);
    let bytes = read_remote_file_window(sftp, &path, start_offset, bytes_to_read).await?;
    let end_offset = start_offset.saturating_add(bytes.len() as u64);
    let has_next = end_offset < metadata.size;

    if looks_binary(&bytes) {
        return Err(CommandError::BinaryFile { path });
    }

    let (text, encoding) = match String::from_utf8(bytes) {
        Ok(text) => (text, FileWindowEncoding::Utf8),
        Err(error) => (
            String::from_utf8_lossy(error.as_bytes()).into_owned(),
            FileWindowEncoding::Utf8Lossy,
        ),
    };

    Ok(FileWindowResult {
        path,
        text,
        metadata,
        start_offset,
        end_offset,
        encoding,
        has_previous: start_offset > 0,
        has_next,
    })
}

pub async fn save_file(sftp: &Arc<Sftp>, request: SaveRequest) -> Result<SaveResult, CommandError> {
    let path = request.path.raw;
    let mut fs = sftp.fs();
    let current_metadata = metadata_to_remote(fs.metadata(Path::new(&path)).await?);

    if !matches!(current_metadata.kind, RemoteFileKind::File) {
        return Err(remote_fs_error(format!("{path} is not a regular file")));
    }

    if matches!(request.conflict_policy, ConflictPolicy::Stop)
        && metadata_changed(&current_metadata, &request.expected_metadata)
    {
        return Err(CommandError::Conflict {
            message: format!("{path} changed on the remote host; reload before saving"),
            details: crate::remote_fs::types::SaveConflictDetails {
                expected_metadata: request.expected_metadata.clone(),
                current_metadata: current_metadata.clone(),
            },
        });
    }

    let bytes = encode_text(&request.text, &request.encoding, &request.line_ending)?;
    let temp_path = temporary_path_for(&path)?;
    if let Err(error) = fs.write(temp_path.as_path(), &bytes).await {
        let _ = fs.remove_file(temp_path.as_path()).await;
        return Err(error.into());
    }

    if let Some(permissions) = request.expected_metadata.permissions {
        if let Err(error) = fs
            .set_permissions(
                temp_path.as_path(),
                Permissions::from((permissions & 0o7777) as u16),
            )
            .await
        {
            let _ = fs.remove_file(temp_path.as_path()).await;
            return Err(error.into());
        }
    }

    if let Err(error) = fs.rename(temp_path.as_path(), Path::new(&path)).await {
        let _ = fs.remove_file(temp_path.as_path()).await;
        return Err(error.into());
    }

    let metadata = metadata_to_remote(fs.metadata(Path::new(&path)).await?);
    Ok(SaveResult { metadata })
}

fn file_window_start_offset(
    anchor: &FileWindowAnchor,
    offset: u64,
    file_size: u64,
    max_bytes: u64,
) -> u64 {
    match anchor {
        FileWindowAnchor::Head => 0,
        FileWindowAnchor::Tail => file_size.saturating_sub(max_bytes),
        FileWindowAnchor::Offset => offset.min(file_size),
    }
}

async fn read_remote_file_window(
    sftp: &Arc<Sftp>,
    path: &str,
    start_offset: u64,
    bytes_to_read: u64,
) -> Result<Vec<u8>, CommandError> {
    let read_len = usize::try_from(bytes_to_read).unwrap_or(usize::MAX);
    let mut file = sftp.options().read(true).open(Path::new(path)).await?;

    file.seek(std::io::SeekFrom::Start(start_offset)).await?;

    Ok(file
        .read_all(read_len, BytesMut::with_capacity(read_len))
        .await?
        .to_vec())
}

fn join_remote_path(parent: &str, name: &str) -> String {
    if parent.is_empty() || parent == "." {
        name.to_string()
    } else {
        PathBuf::from(parent)
            .join(name)
            .to_string_lossy()
            .to_string()
    }
}

fn validate_child_name(name: &str) -> Result<(), CommandError> {
    let trimmed = name.trim();

    if trimmed.is_empty() {
        return Err(remote_fs_error("name cannot be empty".to_string()));
    }

    if trimmed != name {
        return Err(remote_fs_error(
            "name cannot start or end with whitespace".to_string(),
        ));
    }

    if name == "." || name == ".." {
        return Err(remote_fs_error(format!("{name} is not a valid name")));
    }

    if name.contains('/') || name.contains('\0') {
        return Err(remote_fs_error(
            "name cannot contain / or NUL characters".to_string(),
        ));
    }

    Ok(())
}

async fn ensure_entry_does_not_exist(
    sftp: &Arc<Sftp>,
    path: &str,
    name: &str,
) -> Result<(), CommandError> {
    let mut fs = sftp.fs();
    match fs.symlink_metadata(Path::new(path)).await {
        Ok(metadata) => {
            let kind = metadata_to_remote(metadata).kind;
            Err(remote_fs_error(format!(
                "{name} already exists as a {}",
                entry_kind_label(&kind)
            )))
        }
        Err(error) if is_sftp_not_found(&error) => Ok(()),
        Err(error) => Err(remote_fs_error(format!(
            "Cannot check {path}: {}",
            concise_sftp_error(&error)
        ))),
    }
}

fn is_sftp_not_found(error: &openssh_sftp_client::Error) -> bool {
    matches!(
        error,
        openssh_sftp_client::Error::SftpError(SftpErrorKind::NoSuchFile, _)
    )
}

fn entry_kind_label(kind: &RemoteFileKind) -> &'static str {
    match kind {
        RemoteFileKind::Directory => "folder",
        RemoteFileKind::File => "file",
        RemoteFileKind::Symlink => "symlink",
        RemoteFileKind::Other => "entry",
    }
}

fn split_remote_child_path(path: &str) -> Result<(String, String), CommandError> {
    let normalized = path.trim_end_matches('/');

    if normalized.is_empty() || normalized == "." || normalized == "/" {
        return Err(remote_fs_error(
            "cannot operate on a path without a parent directory".to_string(),
        ));
    }

    if normalized
        .split('/')
        .any(|component| component == "." || component == "..")
    {
        return Err(remote_fs_error(
            "cannot operate on a path containing . or .. components".to_string(),
        ));
    }

    let path = Path::new(normalized);
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| {
            remote_fs_error("cannot operate on a path without a valid name".to_string())
        })?
        .to_string();

    let parent = path
        .parent()
        .map(|parent| parent.to_string_lossy().to_string())
        .filter(|parent| !parent.is_empty())
        .unwrap_or_else(|| ".".to_string());

    Ok((parent, name))
}

fn normalized_delete_task_path(path: &str) -> Result<String, CommandError> {
    let (parent, name) = split_remote_child_path(path)?;
    Ok(join_remote_path(&parent, &name))
}

pub(crate) fn metadata_to_remote(metadata: MetaData) -> RemoteMetadata {
    RemoteMetadata {
        kind: metadata
            .file_type()
            .map(|file_type| {
                if file_type.is_dir() {
                    RemoteFileKind::Directory
                } else if file_type.is_file() {
                    RemoteFileKind::File
                } else if file_type.is_symlink() {
                    RemoteFileKind::Symlink
                } else {
                    RemoteFileKind::Other
                }
            })
            .unwrap_or(RemoteFileKind::Other),
        size: metadata.len().unwrap_or(0),
        mtime_ms: metadata
            .modified()
            .map(|modified| i64::from(modified.into_raw()) * 1000),
        permissions: metadata
            .permissions()
            .map(|permissions| permissions.as_raw().bits()),
        uid: metadata.uid(),
        gid: metadata.gid(),
    }
}

async fn resolve_list_symlink_metadata(
    sftp: &Arc<Sftp>,
    entries: &mut [RemoteEntry],
    symlink_entries: Vec<(usize, String)>,
) {
    if symlink_entries.is_empty() {
        return;
    }

    let resolved = stream::iter(symlink_entries)
        .map(|(index, path)| {
            let sftp = Arc::clone(sftp);
            async move {
                let mut fs = sftp.fs();
                let metadata = fs
                    .metadata(Path::new(&path))
                    .await
                    .ok()
                    .map(metadata_to_remote);
                (index, metadata)
            }
        })
        .buffer_unordered(MAX_CONCURRENT_SYMLINK_STATS)
        .collect::<Vec<_>>()
        .await;

    for (index, metadata) in resolved {
        if let (Some(entry), Some(metadata)) = (entries.get_mut(index), metadata) {
            entry.metadata = metadata;
        }
    }
}

fn metadata_changed(current: &RemoteMetadata, expected: &RemoteMetadata) -> bool {
    current.size != expected.size
        || expected
            .mtime_ms
            .is_some_and(|expected_mtime| current.mtime_ms != Some(expected_mtime))
}

fn looks_binary(bytes: &[u8]) -> bool {
    let sample = &bytes[..bytes.len().min(BINARY_SAMPLE_BYTES)];

    if sample.contains(&0) {
        return true;
    }

    let suspicious_control_bytes = sample
        .iter()
        .filter(
            |byte| matches!(**byte, 0x01..=0x08 | 0x0B | 0x0C | 0x0E..=0x1A | 0x1C..=0x1F | 0x7F),
        )
        .count();

    !sample.is_empty() && suspicious_control_bytes > sample.len() / 10
}

fn detect_line_ending(text: &str) -> LineEnding {
    let bytes = text.as_bytes();
    let mut index = 0;
    let mut has_lf = false;
    let mut has_crlf = false;
    let mut has_cr = false;

    while index < bytes.len() {
        match bytes[index] {
            b'\r' if bytes.get(index + 1) == Some(&b'\n') => {
                has_crlf = true;
                index += 2;
            }
            b'\r' => {
                has_cr = true;
                index += 1;
            }
            b'\n' => {
                has_lf = true;
                index += 1;
            }
            _ => index += 1,
        }
    }

    match [has_lf, has_crlf, has_cr]
        .iter()
        .filter(|present| **present)
        .count()
    {
        0 => LineEnding::Lf,
        1 if has_crlf => LineEnding::Crlf,
        1 if has_cr => LineEnding::Cr,
        1 => LineEnding::Lf,
        _ => LineEnding::Mixed,
    }
}

fn encode_text(
    text: &str,
    encoding: &TextEncoding,
    line_ending: &LineEnding,
) -> Result<Vec<u8>, CommandError> {
    let text = match line_ending {
        LineEnding::Lf => normalize_to_lf(text),
        LineEnding::Crlf => normalize_to_lf(text).replace('\n', "\r\n"),
        LineEnding::Cr => normalize_to_lf(text).replace('\n', "\r"),
        LineEnding::Mixed => text.to_string(),
    };

    let mut bytes = Vec::with_capacity(text.len() + 3);
    match encoding {
        TextEncoding::Utf8 => {}
        TextEncoding::Utf8Bom => bytes.extend_from_slice(&[0xEF, 0xBB, 0xBF]),
        TextEncoding::Other { label } => {
            return Err(remote_fs_error(format!(
                "saving {label} encoded files is not supported in the MVP"
            )));
        }
    }
    bytes.extend_from_slice(text.as_bytes());
    Ok(bytes)
}

fn normalize_to_lf(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n")
}

fn temporary_path_for(path: &str) -> Result<PathBuf, CommandError> {
    let path = Path::new(path);
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| {
            remote_fs_error("cannot save a path without a valid file name".to_string())
        })?;
    let temp_name = format!(".{file_name}.vcode-{}.tmp", uuid::Uuid::new_v4().simple());

    Ok(match path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.join(temp_name),
        _ => PathBuf::from(temp_name),
    })
}

fn remote_fs_error(message: String) -> CommandError {
    CommandError::RemoteFs { message }
}

fn delete_sftp_error(action: &str, path: &str, error: openssh_sftp_client::Error) -> CommandError {
    remote_fs_error(format!(
        "Delete failed for {path}: {action}: {}",
        concise_sftp_error(&error)
    ))
}

fn concise_sftp_error(error: &openssh_sftp_client::Error) -> String {
    match error {
        openssh_sftp_client::Error::SftpError(kind, message) => {
            let (server_message, _) = message.get();
            let reason = match kind {
                SftpErrorKind::NoSuchFile => "not found",
                SftpErrorKind::PermDenied => "permission denied",
                SftpErrorKind::Failure => "remote host returned Failure",
                SftpErrorKind::BadMessage => "bad SFTP message",
                SftpErrorKind::OpUnsupported => "operation unsupported by remote host",
                SftpErrorKind::Unknown => "unknown SFTP error",
                _ => "SFTP error",
            };

            let server_message = server_message.trim();
            if server_message.is_empty() || server_message.eq_ignore_ascii_case("failure") {
                reason.to_string()
            } else {
                format!("{reason}: {server_message}")
            }
        }
        _ => error.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::{
        concise_sftp_error, detect_line_ending, entry_kind_label, file_window_start_offset,
        is_sftp_not_found, looks_binary, metadata_changed, normalize_to_lf,
        split_remote_child_path, validate_child_name,
    };
    use crate::remote_fs::types::{FileWindowAnchor, LineEnding, RemoteFileKind, RemoteMetadata};
    use openssh_sftp_client::error::{SftpErrMsg, SftpErrorKind};

    fn test_metadata(size: u64, mtime_ms: Option<i64>) -> RemoteMetadata {
        RemoteMetadata {
            kind: RemoteFileKind::File,
            size,
            mtime_ms,
            permissions: None,
            uid: None,
            gid: None,
        }
    }

    #[test]
    fn detects_line_endings() {
        assert!(matches!(detect_line_ending("a\nb\n"), LineEnding::Lf));
        assert!(matches!(detect_line_ending("a\r\nb\r\n"), LineEnding::Crlf));
        assert!(matches!(detect_line_ending("a\rb\r"), LineEnding::Cr));
        assert!(matches!(detect_line_ending("a\r\nb\n"), LineEnding::Mixed));
        assert!(matches!(detect_line_ending("abc"), LineEnding::Lf));
    }

    #[test]
    fn normalizes_to_lf() {
        assert_eq!(normalize_to_lf("a\r\nb\rc\n"), "a\nb\nc\n");
    }

    #[test]
    fn detects_nul_binary_sample() {
        assert!(looks_binary(b"abc\0def"));
        assert!(!looks_binary(b"hello\tworld\n"));
    }

    #[test]
    fn detects_metadata_changes_for_save_conflicts() {
        assert!(!metadata_changed(
            &test_metadata(10, Some(1000)),
            &test_metadata(10, Some(1000)),
        ));
        assert!(metadata_changed(
            &test_metadata(11, Some(1000)),
            &test_metadata(10, Some(1000)),
        ));
        assert!(metadata_changed(
            &test_metadata(10, Some(2000)),
            &test_metadata(10, Some(1000)),
        ));
        assert!(!metadata_changed(
            &test_metadata(10, Some(2000)),
            &test_metadata(10, None),
        ));
    }

    #[test]
    fn calculates_file_window_offsets() {
        assert_eq!(
            file_window_start_offset(&FileWindowAnchor::Head, 80, 100, 20),
            0
        );
        assert_eq!(
            file_window_start_offset(&FileWindowAnchor::Tail, 0, 100, 20),
            80
        );
        assert_eq!(
            file_window_start_offset(&FileWindowAnchor::Tail, 0, 12, 20),
            0
        );
        assert_eq!(
            file_window_start_offset(&FileWindowAnchor::Offset, 40, 100, 20),
            40
        );
        assert_eq!(
            file_window_start_offset(&FileWindowAnchor::Offset, 140, 100, 20),
            100
        );
    }

    #[test]
    fn validates_child_names() {
        assert!(validate_child_name("main.py").is_ok());
        assert!(validate_child_name("has space.txt").is_ok());
        assert!(validate_child_name("").is_err());
        assert!(validate_child_name(" name").is_err());
        assert!(validate_child_name("name ").is_err());
        assert!(validate_child_name(".").is_err());
        assert!(validate_child_name("..").is_err());
        assert!(validate_child_name("dir/name").is_err());
    }

    #[test]
    fn labels_entry_kinds_for_create_conflicts() {
        assert_eq!(entry_kind_label(&RemoteFileKind::Directory), "folder");
        assert_eq!(entry_kind_label(&RemoteFileKind::File), "file");
        assert_eq!(entry_kind_label(&RemoteFileKind::Symlink), "symlink");
        assert_eq!(entry_kind_label(&RemoteFileKind::Other), "entry");
    }

    #[test]
    fn identifies_sftp_not_found_errors() {
        let missing = openssh_sftp_client::Error::SftpError(
            SftpErrorKind::NoSuchFile,
            serde_json::from_str::<SftpErrMsg>(r#"["No such file", ""]"#).unwrap(),
        );
        let failure = openssh_sftp_client::Error::SftpError(
            SftpErrorKind::Failure,
            serde_json::from_str::<SftpErrMsg>(r#"["Failure", ""]"#).unwrap(),
        );

        assert!(is_sftp_not_found(&missing));
        assert!(!is_sftp_not_found(&failure));
    }

    #[test]
    fn splits_remote_child_paths() {
        assert_eq!(
            split_remote_child_path("main.py").unwrap(),
            (".".to_string(), "main.py".to_string())
        );
        assert_eq!(
            split_remote_child_path("src/main.py").unwrap(),
            ("src".to_string(), "main.py".to_string())
        );
        assert_eq!(
            split_remote_child_path("/etc/hosts").unwrap(),
            ("/etc".to_string(), "hosts".to_string())
        );
        assert_eq!(
            split_remote_child_path("/tmp/work/").unwrap(),
            ("/tmp".to_string(), "work".to_string())
        );

        assert!(split_remote_child_path("").is_err());
        assert!(split_remote_child_path(".").is_err());
        assert!(split_remote_child_path("..").is_err());
        assert!(split_remote_child_path("/").is_err());
        assert!(split_remote_child_path("/tmp/../work").is_err());
        assert!(split_remote_child_path("/tmp/./work").is_err());
    }

    #[test]
    fn shortens_noisy_sftp_failure_errors() {
        let error = openssh_sftp_client::Error::SftpError(
            SftpErrorKind::Failure,
            serde_json::from_str::<SftpErrMsg>(r#"["Failure", ""]"#).unwrap(),
        );

        assert_eq!(concise_sftp_error(&error), "remote host returned Failure");
    }
}
