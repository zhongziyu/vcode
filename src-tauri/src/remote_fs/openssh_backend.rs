use openssh_sftp_client::metadata::MetaData;

use crate::remote_fs::types::{RemoteFileKind, RemoteMetadata};

mod delete_ops;
mod download_ops;
mod entry_ops;
mod errors;
mod list_ops;
mod path;
mod read_ops;
mod save_ops;

pub use self::delete_ops::{delete_entry, run_delete_task_execution, run_delete_task_scan};
pub use self::download_ops::{download_entry, run_download_task};
pub use self::entry_ops::{create_dir, create_file, rename_entry};
pub use self::list_ops::list_dir;
pub use self::read_ops::{open_file, read_file_window, stat_path};
pub use self::save_ops::save_file;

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
