use std::path::Path;
use std::sync::Arc;

use futures_util::{pin_mut, stream, StreamExt};
use openssh_sftp_client::Sftp;

use crate::app::errors::CommandError;
use crate::remote_fs::types::{RemoteEntry, RemoteFileKind};

use super::metadata_to_remote;
use super::path::join_remote_path;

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
