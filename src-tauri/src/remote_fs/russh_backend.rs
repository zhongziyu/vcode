use russh_sftp::protocol::FileAttributes;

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
pub(crate) use self::read_ops::read_remote_file_window;
pub use self::read_ops::{
    open_file, read_file_window, read_remote_byte_range, read_remote_snapshot, stat_path,
};
pub use self::save_ops::save_file;

pub(crate) fn metadata_to_remote(metadata: FileAttributes) -> RemoteMetadata {
    RemoteMetadata {
        kind: match metadata.file_type() {
            file_type if file_type.is_dir() => RemoteFileKind::Directory,
            file_type if file_type.is_file() => RemoteFileKind::File,
            file_type if file_type.is_symlink() => RemoteFileKind::Symlink,
            _ => RemoteFileKind::Other,
        },
        size: metadata.len(),
        mtime_ms: metadata.mtime.map(|mtime| i64::from(mtime) * 1000),
        permissions: metadata.permissions,
        uid: metadata.uid,
        gid: metadata.gid,
    }
}
