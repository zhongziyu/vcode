use crate::app::errors::CommandError;

use super::errors::remote_fs_error;

pub(super) fn join_remote_path(parent: &str, name: &str) -> String {
    if parent.is_empty() || parent == "." {
        name.to_string()
    } else if parent == "/" {
        format!("/{name}")
    } else {
        format!("{}/{}", parent.trim_end_matches('/'), name)
    }
}

pub(super) fn validate_child_name(name: &str) -> Result<(), CommandError> {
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

pub(super) fn split_remote_child_path(path: &str) -> Result<(String, String), CommandError> {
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

    let (parent, name) = normalized.rsplit_once('/').unwrap_or(("", normalized));
    if name.is_empty() {
        return Err(remote_fs_error(
            "cannot operate on a path without a valid name".to_string(),
        ));
    }

    let parent = if parent.is_empty() {
        if normalized.starts_with('/') {
            "/".to_string()
        } else {
            ".".to_string()
        }
    } else {
        parent.to_string()
    };

    Ok((parent, name.to_string()))
}

pub(super) fn normalized_delete_task_path(path: &str) -> Result<String, CommandError> {
    let (parent, name) = split_remote_child_path(path)?;
    Ok(join_remote_path(&parent, &name))
}

#[cfg(test)]
mod tests {
    use super::{join_remote_path, split_remote_child_path, validate_child_name};

    #[test]
    fn joins_remote_paths_with_posix_separators() {
        assert_eq!(join_remote_path("/ssd", "folder"), "/ssd/folder");
        assert_eq!(join_remote_path("/", "folder"), "/folder");
        assert_eq!(join_remote_path(".", "folder"), "folder");
        assert_eq!(join_remote_path("relative/", "folder"), "relative/folder");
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
            split_remote_child_path("/hosts").unwrap(),
            ("/".to_string(), "hosts".to_string())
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
}
