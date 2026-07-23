use std::path::Path;
use std::sync::Arc;

use openssh_sftp_client::Sftp;

use crate::app::errors::CommandError;
use crate::remote_fs::types::RemoteEntry;

use super::errors::{concise_sftp_error, entry_kind_label, is_sftp_not_found, remote_fs_error};
use super::metadata_to_remote;
use super::path::{join_remote_path, split_remote_child_path, validate_child_name};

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

    ensure_entry_does_not_exist(sftp, &new_path, new_name).await?;

    fs.rename(Path::new(path), Path::new(&new_path)).await?;
    let metadata = metadata_to_remote(fs.metadata(Path::new(&new_path)).await?);

    Ok(RemoteEntry {
        path: new_path,
        name: new_name.to_string(),
        metadata,
    })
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
