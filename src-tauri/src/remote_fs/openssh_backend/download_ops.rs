use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use futures_util::{pin_mut, StreamExt};
use openssh_sftp_client::file::TokioCompatFile;
use openssh_sftp_client::Sftp;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::app::errors::CommandError;
use crate::remote_fs::download_task::{DownloadTaskCancelToken, DownloadTaskSnapshot};
use crate::remote_fs::types::{DownloadEntryResult, RemoteFileKind, RemoteMetadata};

use super::errors::{concise_sftp_error, remote_fs_error};
use super::metadata_to_remote;
use super::path::{join_remote_path, split_remote_child_path};

const MAX_UNIQUE_NAME_ATTEMPTS: u32 = 1_000;
const MAX_LOCAL_NAME_CHARS: usize = 180;
const DOWNLOAD_COPY_BUFFER_BYTES: usize = 64 * 1024;
const DOWNLOAD_PROGRESS_EMIT_BYTES: u64 = 256 * 1024;

#[derive(Debug, Default)]
struct DownloadSummary {
    files: u64,
    directories: u64,
    symlinks_skipped: u64,
    bytes: u64,
}

struct DownloadTaskObserver<'a> {
    cancel_token: &'a DownloadTaskCancelToken,
    snapshot: &'a mut DownloadTaskSnapshot,
    emit_snapshot: &'a mut (dyn FnMut(DownloadTaskSnapshot) + Send),
    bytes_since_emit: u64,
}

pub async fn download_entry(
    sftp: &Arc<Sftp>,
    path: &str,
    host_alias: &str,
) -> Result<DownloadEntryResult, CommandError> {
    let (parent, name) = split_remote_child_path(path)?;
    let remote_path = join_remote_path(&parent, &name);
    let metadata = symlink_metadata_for_download(sftp, &remote_path).await?;
    let download_root = local_download_root(host_alias)?;
    create_local_dir_all(&download_root)?;

    let mut summary = DownloadSummary::default();
    let local_path = match metadata.kind {
        RemoteFileKind::File => {
            let (local_path, bytes) =
                copy_remote_file_to_unique_path(sftp, &remote_path, &download_root, &name, None)
                    .await?
                    .ok_or_else(|| remote_fs_error("Download canceled".to_string()))?;
            summary.files += 1;
            summary.bytes += bytes;
            local_path
        }
        RemoteFileKind::Directory => {
            let local_path = create_unique_local_directory(&download_root, &name)?;
            download_directory_recursive(sftp, &remote_path, &local_path, &mut summary, None)
                .await?;
            local_path
        }
        RemoteFileKind::Symlink => {
            return Err(remote_fs_error(format!(
                "Cannot download symlink {remote_path}; target left untouched"
            )));
        }
        RemoteFileKind::Other => {
            return Err(remote_fs_error(format!(
                "Cannot download {remote_path}; unsupported entry type"
            )));
        }
    };

    Ok(DownloadEntryResult {
        path: remote_path,
        local_path: local_path.to_string_lossy().to_string(),
        files: summary.files,
        directories: summary.directories,
        symlinks_skipped: summary.symlinks_skipped,
        bytes: summary.bytes,
    })
}

pub async fn run_download_task<F>(
    sftp: &Arc<Sftp>,
    task_id: String,
    connection_id: String,
    path: String,
    host_alias: String,
    cancel_token: DownloadTaskCancelToken,
    mut emit_snapshot: F,
) -> DownloadTaskSnapshot
where
    F: FnMut(DownloadTaskSnapshot) + Send,
{
    let (parent, name) = match split_remote_child_path(&path) {
        Ok(parts) => parts,
        Err(error) => {
            let failed =
                DownloadTaskSnapshot::new(task_id, connection_id, path).fail(error.to_string());
            emit_snapshot(failed.clone());
            return failed;
        }
    };
    let remote_path = join_remote_path(&parent, &name);
    let mut snapshot = DownloadTaskSnapshot::new(task_id, connection_id, remote_path.clone())
        .set_root_path(remote_path.clone())
        .begin_downloading();
    emit_snapshot(snapshot.clone());

    let run_result = run_download_task_inner(
        sftp,
        &remote_path,
        &name,
        &host_alias,
        &cancel_token,
        &mut snapshot,
        &mut emit_snapshot,
    )
    .await;

    match run_result {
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

async fn run_download_task_inner(
    sftp: &Arc<Sftp>,
    remote_path: &str,
    name: &str,
    host_alias: &str,
    cancel_token: &DownloadTaskCancelToken,
    snapshot: &mut DownloadTaskSnapshot,
    emit_snapshot: &mut (dyn FnMut(DownloadTaskSnapshot) + Send),
) -> Result<bool, CommandError> {
    if cancel_token.is_cancel_requested() {
        return Ok(false);
    }

    let metadata = symlink_metadata_for_download(sftp, remote_path).await?;
    let download_root = local_download_root(host_alias)?;
    create_local_dir_all(&download_root)?;

    let mut summary = DownloadSummary::default();
    let mut observer = DownloadTaskObserver {
        cancel_token,
        snapshot,
        emit_snapshot,
        bytes_since_emit: 0,
    };

    match metadata.kind {
        RemoteFileKind::File => {
            let Some((local_path, _bytes)) = copy_remote_file_to_unique_path(
                sftp,
                remote_path,
                &download_root,
                name,
                Some(&mut observer),
            )
            .await?
            else {
                return Ok(false);
            };
            observer.set_local_path(local_path);
            observer.record_file(remote_path);
        }
        RemoteFileKind::Directory => {
            let local_path = create_unique_local_directory(&download_root, name)?;
            observer.set_local_path(local_path.clone());
            if !download_directory_recursive(
                sftp,
                remote_path,
                &local_path,
                &mut summary,
                Some(&mut observer),
            )
            .await?
            {
                return Ok(false);
            }
        }
        RemoteFileKind::Symlink => {
            return Err(remote_fs_error(format!(
                "Cannot download symlink {remote_path}; target left untouched"
            )));
        }
        RemoteFileKind::Other => {
            return Err(remote_fs_error(format!(
                "Cannot download {remote_path}; unsupported entry type"
            )));
        }
    }

    Ok(!cancel_token.is_cancel_requested())
}

async fn download_directory_recursive(
    sftp: &Arc<Sftp>,
    remote_root: &str,
    local_root: &Path,
    summary: &mut DownloadSummary,
    mut observer: Option<&mut DownloadTaskObserver<'_>>,
) -> Result<bool, CommandError> {
    let mut stack = vec![(remote_root.to_string(), local_root.to_path_buf())];

    while let Some((remote_dir, local_dir)) = stack.pop() {
        if observer
            .as_deref_mut()
            .is_some_and(|observer| observer.cancel_requested())
        {
            return Ok(false);
        }

        let mut fs = sftp.fs();
        let dir = fs
            .open_dir(Path::new(&remote_dir))
            .await
            .map_err(|error| download_sftp_error("read folder", &remote_dir, error))?;
        let read_dir = dir.read_dir();
        pin_mut!(read_dir);

        while let Some(entry) = read_dir.next().await {
            let entry =
                entry.map_err(|error| download_sftp_error("read folder", &remote_dir, error))?;
            let name = entry.filename().to_string_lossy().to_string();

            if name == "." || name == ".." {
                continue;
            }

            let remote_child = join_remote_path(&remote_dir, &name);
            let metadata = symlink_metadata_for_download(sftp, &remote_child).await?;

            match metadata.kind {
                RemoteFileKind::File => {
                    let Some((_, bytes)) = copy_remote_file_to_unique_path(
                        sftp,
                        &remote_child,
                        &local_dir,
                        &name,
                        observer.as_deref_mut(),
                    )
                    .await?
                    else {
                        return Ok(false);
                    };
                    summary.files += 1;
                    summary.bytes += bytes;
                    if let Some(observer) = observer.as_deref_mut() {
                        observer.record_file(&remote_child);
                    }
                }
                RemoteFileKind::Directory => {
                    let local_child = create_unique_local_directory(&local_dir, &name)?;
                    summary.directories += 1;
                    if let Some(observer) = observer.as_deref_mut() {
                        observer.record_directory(&remote_child);
                    }
                    stack.push((remote_child, local_child));
                }
                RemoteFileKind::Symlink => {
                    summary.symlinks_skipped += 1;
                    if let Some(observer) = observer.as_deref_mut() {
                        observer.record_skipped_symlink(&remote_child);
                    }
                }
                RemoteFileKind::Other => {
                    return Err(remote_fs_error(format!(
                        "Cannot download {remote_child}; unsupported entry type"
                    )));
                }
            }
        }
    }

    Ok(true)
}

async fn copy_remote_file_to_unique_path(
    sftp: &Arc<Sftp>,
    remote_path: &str,
    local_parent: &Path,
    remote_name: &str,
    mut observer: Option<&mut DownloadTaskObserver<'_>>,
) -> Result<Option<(PathBuf, u64)>, CommandError> {
    let safe_name = sanitize_local_name(remote_name);

    for index in 0..MAX_UNIQUE_NAME_ATTEMPTS {
        if observer
            .as_deref_mut()
            .is_some_and(|observer| observer.cancel_requested())
        {
            return Ok(None);
        }

        let local_path = local_parent.join(numbered_local_name(&safe_name, index));
        let local_file = match tokio::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&local_path)
            .await
        {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => {
                return Err(download_io_error(
                    "create local file",
                    local_path.as_path(),
                    error,
                ));
            }
        };

        match copy_remote_file_to_open_local(sftp, remote_path, local_file, observer.as_deref_mut())
            .await
        {
            Ok(Some(bytes)) => return Ok(Some((local_path, bytes))),
            Ok(None) => {
                let _ = tokio::fs::remove_file(&local_path).await;
                return Ok(None);
            }
            Err(error) => {
                let _ = tokio::fs::remove_file(&local_path).await;
                return Err(error);
            }
        }
    }

    Err(remote_fs_error(format!(
        "Cannot create a unique local file name for {remote_path}"
    )))
}

async fn copy_remote_file_to_open_local(
    sftp: &Arc<Sftp>,
    remote_path: &str,
    mut local_file: tokio::fs::File,
    mut observer: Option<&mut DownloadTaskObserver<'_>>,
) -> Result<Option<u64>, CommandError> {
    let remote_file = sftp
        .options()
        .read(true)
        .open(Path::new(remote_path))
        .await
        .map_err(|error| download_sftp_error("open file", remote_path, error))?;
    let remote_file = TokioCompatFile::new(remote_file);
    tokio::pin!(remote_file);

    if let Some(observer) = observer.as_deref_mut() {
        observer.record_current_path(remote_path);
    }

    let mut bytes = 0;
    let mut buffer = vec![0; DOWNLOAD_COPY_BUFFER_BYTES];
    loop {
        if observer
            .as_deref_mut()
            .is_some_and(|observer| observer.cancel_requested())
        {
            return Ok(None);
        }

        let read = remote_file
            .as_mut()
            .read(&mut buffer)
            .await
            .map_err(|error| {
                remote_fs_error(format!(
                    "Download failed for {remote_path}: read file: {error}"
                ))
            })?;
        if read == 0 {
            break;
        }

        local_file
            .write_all(&buffer[..read])
            .await
            .map_err(|error| {
                remote_fs_error(format!(
                    "Download failed for {remote_path}: write local file: {error}"
                ))
            })?;
        bytes += read as u64;
        if let Some(observer) = observer.as_deref_mut() {
            observer.record_bytes(read as u64);
        }
    }

    local_file.flush().await.map_err(|error| {
        remote_fs_error(format!(
            "Download failed for {remote_path}: flush local file: {error}"
        ))
    })?;

    Ok(Some(bytes))
}

impl DownloadTaskObserver<'_> {
    fn cancel_requested(&mut self) -> bool {
        if !self.cancel_token.is_cancel_requested() {
            return false;
        }

        *self.snapshot = self.snapshot.clone().request_cancel();
        self.emit();
        true
    }

    fn set_local_path(&mut self, local_path: PathBuf) {
        *self.snapshot = self
            .snapshot
            .clone()
            .set_local_path(local_path.to_string_lossy().to_string());
        self.emit();
    }

    fn record_current_path(&mut self, remote_path: &str) {
        *self.snapshot = self
            .snapshot
            .clone()
            .record_current_path(remote_path.to_string());
        self.emit();
    }

    fn record_bytes(&mut self, bytes: u64) {
        *self.snapshot = self.snapshot.clone().record_bytes(bytes);
        self.bytes_since_emit += bytes;
        if self.bytes_since_emit >= DOWNLOAD_PROGRESS_EMIT_BYTES {
            self.bytes_since_emit = 0;
            self.emit();
        }
    }

    fn record_file(&mut self, remote_path: &str) {
        *self.snapshot = self.snapshot.clone().record_file(remote_path.to_string());
        self.emit();
    }

    fn record_directory(&mut self, remote_path: &str) {
        *self.snapshot = self
            .snapshot
            .clone()
            .record_directory(remote_path.to_string());
        self.emit();
    }

    fn record_skipped_symlink(&mut self, remote_path: &str) {
        *self.snapshot = self
            .snapshot
            .clone()
            .record_skipped_symlink(remote_path.to_string());
        self.emit();
    }

    fn emit(&mut self) {
        (self.emit_snapshot)(self.snapshot.clone());
    }
}

fn create_unique_local_directory(
    local_parent: &Path,
    remote_name: &str,
) -> Result<PathBuf, CommandError> {
    let safe_name = sanitize_local_name(remote_name);

    for index in 0..MAX_UNIQUE_NAME_ATTEMPTS {
        let local_path = local_parent.join(numbered_local_name(&safe_name, index));
        match std::fs::create_dir(&local_path) {
            Ok(()) => return Ok(local_path),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => {
                return Err(download_io_error(
                    "create local folder",
                    local_path.as_path(),
                    error,
                ));
            }
        }
    }

    Err(remote_fs_error(format!(
        "Cannot create a unique local folder name for {remote_name}"
    )))
}

fn create_local_dir_all(path: &Path) -> Result<(), CommandError> {
    std::fs::create_dir_all(path)
        .map_err(|error| download_io_error("create local download folder", path, error))
}

async fn symlink_metadata_for_download(
    sftp: &Arc<Sftp>,
    path: &str,
) -> Result<RemoteMetadata, CommandError> {
    let mut fs = sftp.fs();
    Ok(metadata_to_remote(
        fs.symlink_metadata(Path::new(path))
            .await
            .map_err(|error| download_sftp_error("inspect entry", path, error))?,
    ))
}

fn local_download_root(host_alias: &str) -> Result<PathBuf, CommandError> {
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .ok_or_else(|| {
            remote_fs_error("Cannot locate a local home directory for downloads".to_string())
        })?;
    let host = sanitize_local_name(if host_alias.trim().is_empty() {
        "remote"
    } else {
        host_alias
    });

    Ok(home.join("Downloads").join("vcode").join(host))
}

fn sanitize_local_name(name: &str) -> String {
    let mut sanitized = String::new();

    for character in name.chars().take(MAX_LOCAL_NAME_CHARS) {
        if character == '/' || character == '\\' || character == '\0' || character.is_control() {
            sanitized.push('_');
        } else {
            sanitized.push(character);
        }
    }

    let sanitized = sanitized.trim();
    if sanitized.is_empty() || sanitized == "." || sanitized == ".." {
        "download".to_string()
    } else {
        sanitized.to_string()
    }
}

fn numbered_local_name(name: &str, index: u32) -> String {
    if index == 0 {
        return name.to_string();
    }

    if let Some(dot_index) = name.rfind('.') {
        if dot_index > 0 && dot_index + 1 < name.len() {
            return format!("{}-{index}.{}", &name[..dot_index], &name[dot_index + 1..]);
        }
    }

    format!("{name}-{index}")
}

fn download_sftp_error(
    action: &str,
    path: &str,
    error: openssh_sftp_client::Error,
) -> CommandError {
    remote_fs_error(format!(
        "Download failed for {path}: {action}: {}",
        concise_sftp_error(&error)
    ))
}

fn download_io_error(action: &str, path: &Path, error: io::Error) -> CommandError {
    remote_fs_error(format!(
        "Download failed for {}: {action}: {error}",
        path.to_string_lossy()
    ))
}

#[cfg(test)]
mod tests {
    use super::{create_unique_local_directory, numbered_local_name, sanitize_local_name};

    #[test]
    fn sanitizes_local_names() {
        assert_eq!(sanitize_local_name("app.py"), "app.py");
        assert_eq!(sanitize_local_name("dir/name"), "dir_name");
        assert_eq!(sanitize_local_name("dir\\name"), "dir_name");
        assert_eq!(sanitize_local_name("bad\0name"), "bad_name");
        assert_eq!(sanitize_local_name("."), "download");
        assert_eq!(sanitize_local_name(".."), "download");
        assert_eq!(sanitize_local_name("   "), "download");
    }

    #[test]
    fn suffixes_file_names_without_hiding_extensions() {
        assert_eq!(numbered_local_name("app.py", 0), "app.py");
        assert_eq!(numbered_local_name("app.py", 1), "app-1.py");
        assert_eq!(numbered_local_name(".env", 1), ".env-1");
        assert_eq!(numbered_local_name("archive", 2), "archive-2");
    }

    #[test]
    fn creates_unique_directories_without_overwriting() {
        let root =
            std::env::temp_dir().join(format!("vcode-download-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();

        let first = create_unique_local_directory(&root, "output").unwrap();
        let second = create_unique_local_directory(&root, "output").unwrap();

        assert_eq!(first.file_name().unwrap(), "output");
        assert_eq!(second.file_name().unwrap(), "output-1");

        std::fs::remove_dir_all(&root).unwrap();
    }
}
