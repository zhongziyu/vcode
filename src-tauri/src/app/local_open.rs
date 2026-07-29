use std::path::{Path, PathBuf};
use std::process::Command;

use crate::app::errors::CommandError;

#[tauri::command]
pub fn open_download_folder(local_path: String) -> Result<bool, CommandError> {
    let local_path = PathBuf::from(local_path);
    let directory =
        validated_download_containing_directory(&local_path, &local_downloads_base_dir()?)?;

    spawn_folder_opener(&directory)?;

    Ok(true)
}

fn local_downloads_base_dir() -> Result<PathBuf, CommandError> {
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .ok_or_else(|| remote_fs_error("Cannot locate a local home directory for downloads"))?;

    Ok(home.join("Downloads").join("vcode"))
}

fn validated_download_containing_directory(
    local_path: &Path,
    downloads_base: &Path,
) -> Result<PathBuf, CommandError> {
    if !local_path.is_absolute() {
        return Err(remote_fs_error(
            "Download path must be an absolute local path",
        ));
    }

    let containing_directory = containing_directory_for_download_path(local_path)?;
    let canonical_base = canonicalize_path("inspect local download root", downloads_base)?;
    let canonical_directory =
        canonicalize_path("inspect local download folder", &containing_directory)?;

    if !canonical_directory.starts_with(&canonical_base) {
        return Err(remote_fs_error(
            "Only folders under the vcode Downloads directory can be opened",
        ));
    }

    Ok(canonical_directory)
}

fn containing_directory_for_download_path(local_path: &Path) -> Result<PathBuf, CommandError> {
    local_path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .map(Path::to_path_buf)
        .ok_or_else(|| remote_fs_error("Download path has no containing folder"))
}

fn canonicalize_path(action: &str, path: &Path) -> Result<PathBuf, CommandError> {
    path.canonicalize().map_err(|error| {
        remote_fs_error(format!(
            "Cannot {action} {}: {error}",
            path.to_string_lossy()
        ))
    })
}

fn spawn_folder_opener(directory: &Path) -> Result<(), CommandError> {
    let mut command = folder_open_command(directory);
    command.spawn().map(|_| ()).map_err(|error| {
        remote_fs_error(format!(
            "Cannot open local folder {}: {error}",
            directory.to_string_lossy()
        ))
    })
}

#[cfg(target_os = "windows")]
fn folder_open_command(directory: &Path) -> Command {
    let mut command = Command::new("explorer");
    command.arg(directory);
    command
}

#[cfg(target_os = "macos")]
fn folder_open_command(directory: &Path) -> Command {
    let mut command = Command::new("open");
    command.arg(directory);
    command
}

#[cfg(all(unix, not(target_os = "macos")))]
fn folder_open_command(directory: &Path) -> Command {
    let mut command = Command::new("xdg-open");
    command.arg(directory);
    command
}

fn remote_fs_error(message: impl Into<String>) -> CommandError {
    CommandError::RemoteFs {
        message: message.into(),
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::{containing_directory_for_download_path, validated_download_containing_directory};

    fn temp_root(name: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!("vcode-local-open-{name}-{}", uuid::Uuid::new_v4()))
    }

    #[test]
    fn uses_parent_folder_for_downloaded_file() {
        let root = temp_root("file");
        let base = root.join("Downloads").join("vcode");
        let folder = base.join("dev").join("logs");
        std::fs::create_dir_all(&folder).unwrap();
        let file = folder.join("app.log");
        std::fs::write(&file, b"log").unwrap();

        let directory = validated_download_containing_directory(&file, &base).unwrap();

        assert_eq!(directory, folder.canonicalize().unwrap());
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn uses_parent_folder_for_downloaded_folder() {
        let root = temp_root("folder");
        let base = root.join("Downloads").join("vcode");
        let folder = base.join("dev").join("output");
        std::fs::create_dir_all(&folder).unwrap();

        let directory = validated_download_containing_directory(&folder, &base).unwrap();

        assert_eq!(directory, folder.parent().unwrap().canonicalize().unwrap());
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn rejects_relative_paths() {
        let root = temp_root("relative");
        let base = root.join("Downloads").join("vcode");
        std::fs::create_dir_all(&base).unwrap();

        let result = validated_download_containing_directory(Path::new("output/app.log"), &base);

        assert!(result.is_err());
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn rejects_paths_outside_downloads_base() {
        let root = temp_root("outside");
        let base = root.join("Downloads").join("vcode");
        let outside = root.join("outside");
        std::fs::create_dir_all(&base).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        let file = outside.join("app.log");
        std::fs::write(&file, b"log").unwrap();

        let result = validated_download_containing_directory(&file, &base);

        assert!(result.is_err());
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn finds_containing_directory_without_touching_filesystem() {
        let directory = containing_directory_for_download_path(Path::new(
            "/home/me/Downloads/vcode/dev/app.log",
        ))
        .unwrap();

        assert_eq!(directory, Path::new("/home/me/Downloads/vcode/dev"));
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinked_directories_that_escape_downloads_base() {
        use std::os::unix::fs::symlink;

        let root = temp_root("symlink");
        let base = root.join("Downloads").join("vcode");
        let outside = root.join("outside");
        std::fs::create_dir_all(base.join("dev")).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        symlink(&outside, base.join("dev").join("escape")).unwrap();

        let result =
            validated_download_containing_directory(&base.join("dev/escape/app.log"), &base);

        assert!(result.is_err());
        std::fs::remove_dir_all(&root).unwrap();
    }
}
