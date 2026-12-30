use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

#[cfg(unix)]
use std::{
    ffi::CString,
    os::{fd::{AsRawFd, FromRawFd, OwnedFd}, unix::ffi::OsStrExt},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceConfig {
    version: u32,
    root_path: String,
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_config_dir()
        .map_err(|error| format!("Could not locate NOVA configuration directory: {error}"))?;
    Ok(directory.join("project-workspace.json"))
}

fn validate_workspace_root(path: &Path) -> Result<PathBuf, String> {
    let canonical = path
        .canonicalize()
        .map_err(|error| format!("Could not resolve selected workspace folder: {error}"))?;
    let metadata = fs::metadata(&canonical)
        .map_err(|error| format!("Could not inspect selected workspace folder: {error}"))?;
    if !metadata.is_dir() {
        return Err("The selected workspace location is not a directory.".to_string());
    }
    Ok(canonical)
}

fn read_workspace_root(app: &AppHandle) -> Result<Option<PathBuf>, String> {
    let path = config_path(app)?;
    let content = match fs::read(&path) {
        Ok(content) => content,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("Could not read workspace settings: {error}")),
    };
    let config: WorkspaceConfig = serde_json::from_slice(&content)
        .map_err(|error| format!("Workspace settings are invalid: {error}"))?;
    if config.version != 1 {
        return Err("Workspace settings use an unsupported version.".to_string());
    }
    validate_workspace_root(Path::new(&config.root_path)).map(Some)
}

#[cfg(unix)]
fn ensure_project_directory(root: &Path, project_id: &str) -> Result<PathBuf, String> {
    let parsed = uuid::Uuid::parse_str(project_id)
        .map_err(|_| "Project identifier must be a UUID.".to_string())?;
    if parsed.to_string() != project_id {
        return Err("Project identifier must use canonical lowercase UUID format.".to_string());
    }

    let root_c = CString::new(root.as_os_str().as_bytes())
        .map_err(|_| "Workspace path contains a NUL byte.".to_string())?;
    let root_fd = unsafe {
        libc::open(
            root_c.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if root_fd < 0 {
        return Err(format!("Could not safely open workspace root: {}", std::io::Error::last_os_error()));
    }
    let root_handle = unsafe { OwnedFd::from_raw_fd(root_fd) };
    let name = CString::new(project_id)
        .map_err(|_| "Project identifier is invalid.".to_string())?;
    let created = unsafe { libc::mkdirat(root_handle.as_raw_fd(), name.as_ptr(), 0o700) };
    if created < 0 {
        let error = std::io::Error::last_os_error();
        if error.kind() != std::io::ErrorKind::AlreadyExists {
            return Err(format!("Could not create project workspace: {error}"));
        }
    }

    let project_fd = unsafe {
        libc::openat(
            root_handle.as_raw_fd(),
            name.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if project_fd < 0 {
        return Err(format!("Could not safely open project workspace: {}", std::io::Error::last_os_error()));
    }
    drop(unsafe { OwnedFd::from_raw_fd(project_fd) });
    Ok(root.join(project_id))
}

fn validate_project_relative_path(relative_path: &str) -> Result<Vec<&str>, String> {
    const MAX_PATH_BYTES: usize = 240;
    const MAX_PATH_DEPTH: usize = 24;
    if relative_path.is_empty() || relative_path.len() > MAX_PATH_BYTES
        || relative_path.contains('\\') || relative_path.contains('\0')
        || relative_path.starts_with('/')
    {
        return Err("Project file path is invalid or exceeds its limits.".to_string());
    }
    let components = relative_path.split('/').collect::<Vec<_>>();
    if components.len() > MAX_PATH_DEPTH {
        return Err("Project file path is invalid or exceeds its limits.".to_string());
    }
    if components.iter().any(|part| part.is_empty() || *part == "." || *part == "..") {
        return Err("Project file path contains an unsafe component.".to_string());
    }
    Ok(components)
}

#[cfg(unix)]
fn write_project_file_atomic(root: &Path, relative_path: &str, content: &str) -> Result<(), String> {
    const MAX_FILE_BYTES: usize = 2 * 1024 * 1024;
    if content.len() > MAX_FILE_BYTES {
        return Err("Project file exceeds the 2 MiB limit.".to_string());
    }
    let components = validate_project_relative_path(relative_path)?;

    let root_c = CString::new(root.as_os_str().as_bytes())
        .map_err(|_| "Project workspace path contains a NUL byte.".to_string())?;
    let root_fd = unsafe {
        libc::open(root_c.as_ptr(), libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
    };
    if root_fd < 0 {
        return Err(format!("Could not safely open project workspace: {}", io::Error::last_os_error()));
    }
    let mut directory = unsafe { OwnedFd::from_raw_fd(root_fd) };

    for component in &components[..components.len() - 1] {
        let name = CString::new(*component).map_err(|_| "Project path contains a NUL byte.".to_string())?;
        if unsafe { libc::mkdirat(directory.as_raw_fd(), name.as_ptr(), 0o700) } < 0 {
            let error = io::Error::last_os_error();
            if error.kind() != io::ErrorKind::AlreadyExists {
                return Err(format!("Could not create project subdirectory: {error}"));
            }
        }
        let next = unsafe {
            libc::openat(directory.as_raw_fd(), name.as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        };
        if next < 0 {
            return Err(format!("Could not safely open project subdirectory: {}", io::Error::last_os_error()));
        }
        directory = unsafe { OwnedFd::from_raw_fd(next) };
    }

    let final_name = CString::new(*components.last().expect("validated non-empty path"))
        .map_err(|_| "Project filename contains a NUL byte.".to_string())?;
    let temp_name = CString::new(format!(".nova-{}.tmp", uuid::Uuid::new_v4()))
        .map_err(|_| "Could not create temporary project filename.".to_string())?;
    let temp_fd = unsafe {
        libc::openat(directory.as_raw_fd(), temp_name.as_ptr(),
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            0o600)
    };
    if temp_fd < 0 {
        return Err(format!("Could not create temporary project file: {}", io::Error::last_os_error()));
    }

    let mut file = File::from(unsafe { OwnedFd::from_raw_fd(temp_fd) });
    let write_result = file.write_all(content.as_bytes())
        .and_then(|_| file.sync_all());
    drop(file);
    if let Err(error) = write_result {
        unsafe { libc::unlinkat(directory.as_raw_fd(), temp_name.as_ptr(), 0); }
        return Err(format!("Could not write project file: {error}"));
    }

    if unsafe { libc::renameat(directory.as_raw_fd(), temp_name.as_ptr(), directory.as_raw_fd(), final_name.as_ptr()) } < 0 {
        let error = io::Error::last_os_error();
        unsafe { libc::unlinkat(directory.as_raw_fd(), temp_name.as_ptr(), 0); }
        return Err(format!("Could not atomically replace project file: {error}"));
    }
    if unsafe { libc::fsync(directory.as_raw_fd()) } < 0 {
        return Err(format!("Project file was replaced but directory sync failed: {}", io::Error::last_os_error()));
    }
    Ok(())
}

#[cfg(unix)]
fn read_project_file(root: &Path, relative_path: &str) -> Result<String, String> {
    const MAX_FILE_BYTES: usize = 2 * 1024 * 1024;
    let components = validate_project_relative_path(relative_path)?;

    let root_c = CString::new(root.as_os_str().as_bytes())
        .map_err(|_| "Project workspace path contains a NUL byte.".to_string())?;
    let root_fd = unsafe {
        libc::open(root_c.as_ptr(), libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
    };
    if root_fd < 0 {
        return Err(format!("Could not safely open project workspace: {}", io::Error::last_os_error()));
    }
    let mut directory = unsafe { OwnedFd::from_raw_fd(root_fd) };
    for component in &components[..components.len() - 1] {
        let name = CString::new(*component).map_err(|_| "Project path contains a NUL byte.".to_string())?;
        let next = unsafe {
            libc::openat(directory.as_raw_fd(), name.as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        };
        if next < 0 {
            return Err(format!("Could not safely open project subdirectory: {}", io::Error::last_os_error()));
        }
        directory = unsafe { OwnedFd::from_raw_fd(next) };
    }
    let final_name = CString::new(*components.last().expect("validated non-empty path"))
        .map_err(|_| "Project filename contains a NUL byte.".to_string())?;
    let fd = unsafe {
        libc::openat(directory.as_raw_fd(), final_name.as_ptr(),
            libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
    };
    if fd < 0 {
        return Err(format!("Could not safely open project file: {}", io::Error::last_os_error()));
    }
    let mut file = File::from(unsafe { OwnedFd::from_raw_fd(fd) });
    let metadata = file.metadata().map_err(|error| format!("Could not inspect project file: {error}"))?;
    if !metadata.is_file() || metadata.len() > MAX_FILE_BYTES as u64 {
        return Err("Project file is not a regular file or exceeds the 2 MiB limit.".to_string());
    }
    let mut content = String::with_capacity(metadata.len() as usize);
    file.take((MAX_FILE_BYTES + 1) as u64)
        .read_to_string(&mut content)
        .map_err(|error| format!("Could not read UTF-8 project file: {error}"))?;
    if content.len() > MAX_FILE_BYTES {
        return Err("Project file exceeds the 2 MiB limit.".to_string());
    }
    Ok(content)
}

#[cfg(unix)]
fn delete_project_file(root: &Path, relative_path: &str) -> Result<bool, String> {
    let components = validate_project_relative_path(relative_path)?;
    let root_c = CString::new(root.as_os_str().as_bytes())
        .map_err(|_| "Project workspace path contains a NUL byte.".to_string())?;
    let root_fd = unsafe {
        libc::open(root_c.as_ptr(), libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
    };
    if root_fd < 0 {
        return Err(format!("Could not safely open project workspace: {}", io::Error::last_os_error()));
    }
    let mut directory = unsafe { OwnedFd::from_raw_fd(root_fd) };
    for component in &components[..components.len() - 1] {
        let name = CString::new(*component).map_err(|_| "Project path contains a NUL byte.".to_string())?;
        let next = unsafe {
            libc::openat(directory.as_raw_fd(), name.as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        };
        if next < 0 {
            let error = io::Error::last_os_error();
            if error.kind() == io::ErrorKind::NotFound { return Ok(false); }
            return Err(format!("Could not safely open project subdirectory: {error}"));
        }
        directory = unsafe { OwnedFd::from_raw_fd(next) };
    }
    let final_name = CString::new(*components.last().expect("validated non-empty path"))
        .map_err(|_| "Project filename contains a NUL byte.".to_string())?;
    if unsafe { libc::unlinkat(directory.as_raw_fd(), final_name.as_ptr(), 0) } < 0 {
        let error = io::Error::last_os_error();
        if error.kind() == io::ErrorKind::NotFound { return Ok(false); }
        return Err(format!("Could not delete project file: {error}"));
    }
    if unsafe { libc::fsync(directory.as_raw_fd()) } < 0 {
        return Err(format!("Project file was deleted but directory sync failed: {}", io::Error::last_os_error()));
    }
    Ok(true)
}

#[cfg(not(unix))]
fn delete_project_file(_root: &Path, _relative_path: &str) -> Result<bool, String> {
    Err("Safe persistent project file deletion is currently supported only on Unix.".to_string())
}

#[cfg(not(unix))]
fn read_project_file(_root: &Path, _relative_path: &str) -> Result<String, String> {
    Err("Safe persistent project file reads are currently supported only on Unix.".to_string())
}

#[cfg(not(unix))]
fn write_project_file_atomic(_root: &Path, _relative_path: &str, _content: &str) -> Result<(), String> {
    Err("Safe persistent project file writes are currently supported only on Unix.".to_string())
}

#[cfg(not(unix))]
fn ensure_project_directory(_root: &Path, _project_id: &str) -> Result<PathBuf, String> {
    Err("Safe persistent project workspaces are currently supported only on Unix.".to_string())
}

fn persist_workspace_root(app: &AppHandle, root: &Path) -> Result<(), String> {
    let path = config_path(app)?;
    let directory = path
        .parent()
        .ok_or_else(|| "NOVA configuration directory is invalid.".to_string())?;
    fs::create_dir_all(directory)
        .map_err(|error| format!("Could not create NOVA configuration directory: {error}"))?;

    let config = WorkspaceConfig {
        version: 1,
        root_path: root.to_string_lossy().into_owned(),
    };
    let bytes = serde_json::to_vec_pretty(&config)
        .map_err(|error| format!("Could not encode workspace settings: {error}"))?;
    let temporary = directory.join(format!("project-workspace-{}.tmp", uuid::Uuid::new_v4()));
    let write_result = (|| {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)
            .map_err(|error| format!("Could not create workspace settings: {error}"))?;
        file.write_all(&bytes)
            .map_err(|error| format!("Could not write workspace settings: {error}"))?;
        file.sync_all()
            .map_err(|error| format!("Could not sync workspace settings: {error}"))?;
        fs::rename(&temporary, &path)
            .map_err(|error| format!("Could not activate workspace settings: {error}"))?;
        Ok::<(), String>(())
    })();
    if write_result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    write_result
}

/// Returns the configured workspace root, revalidating it on every read.
#[tauri::command]
pub fn project_workspace_get_root(app: AppHandle) -> Result<Option<String>, String> {
    read_workspace_root(&app)
        .map(|root| root.map(|path| path.to_string_lossy().into_owned()))
}

/// Creates or opens a stable per-project directory beneath the configured root.
/// The directory name is the conversation UUID, never its editable display title.
#[tauri::command]
pub fn project_workspace_ensure_project(
    app: AppHandle,
    project_id: String,
) -> Result<Option<String>, String> {
    let Some(root) = read_workspace_root(&app)? else {
        return Ok(None);
    };
    let project_path = ensure_project_directory(&root, &project_id)?;
    Ok(Some(project_path.to_string_lossy().into_owned()))
}

/// Atomically writes one UTF-8 project file beneath its stable project directory.
/// This command does not migrate browser data or provide a multi-file transaction.
#[tauri::command]
pub fn project_workspace_write_file(
    app: AppHandle,
    project_id: String,
    relative_path: String,
    content: String,
) -> Result<bool, String> {
    let Some(root) = read_workspace_root(&app)? else {
        return Ok(false);
    };
    let project_path = ensure_project_directory(&root, &project_id)?;
    write_project_file_atomic(&project_path, &relative_path, &content)?;
    Ok(true)
}

/// Reads one UTF-8 project file without following symlinks.
#[tauri::command]
pub fn project_workspace_read_file(
    app: AppHandle,
    project_id: String,
    relative_path: String,
) -> Result<Option<String>, String> {
    let Some(root) = read_workspace_root(&app)? else {
        return Ok(None);
    };
    let project_path = ensure_project_directory(&root, &project_id)?;
    read_project_file(&project_path, &relative_path).map(Some)
}

/// Deletes one file entry beneath a project directory without following symlinks.
#[tauri::command]
pub fn project_workspace_delete_file(
    app: AppHandle,
    project_id: String,
    relative_path: String,
) -> Result<Option<bool>, String> {
    let Some(root) = read_workspace_root(&app)? else {
        return Ok(None);
    };
    let project_path = ensure_project_directory(&root, &project_id)?;
    delete_project_file(&project_path, &relative_path).map(Some)
}

/// Lets the user choose the root folder managed by NOVA. Project data is not
/// migrated or written by this command; it only persists the selected location.
#[tauri::command]
pub async fn project_workspace_pick_root(
    app: AppHandle,
) -> Result<Option<String>, String> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_folder(move |selected| {
        let _ = sender.send(selected);
    });
    let Some(selected) = receiver
        .await
        .map_err(|_| "Workspace folder picker was interrupted.".to_string())?
    else {
        return Ok(None);
    };
    let selected = selected
        .into_path()
        .map_err(|_| "The selected workspace folder is invalid.".to_string())?;
    let root = validate_workspace_root(&selected)?;
    persist_workspace_root(&app, &root)?;
    Ok(Some(root.to_string_lossy().into_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workspace_root_must_exist_and_be_a_directory() {
        let base = std::env::temp_dir().join(format!("nova-workspace-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&base).unwrap();
        let file = base.join("not-a-directory");
        fs::write(&file, "x").unwrap();

        assert!(validate_workspace_root(&base).is_ok());
        assert!(validate_workspace_root(&file).is_err());
        assert!(validate_workspace_root(&base.join("missing")).is_err());

        let _ = fs::remove_dir_all(base);
    }

    #[cfg(unix)]
    #[test]
    fn project_workspace_uses_stable_uuid_directory_and_rejects_symlinks() {
        use std::os::unix::fs::symlink;

        let base = std::env::temp_dir().join(format!("nova-workspace-project-{}", uuid::Uuid::new_v4()));
        let root = base.join("root");
        let outside = base.join("outside");
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(&outside).unwrap();
        let id = uuid::Uuid::new_v4().to_string();

        let first = ensure_project_directory(&root, &id).unwrap();
        let second = ensure_project_directory(&root, &id).unwrap();
        assert_eq!(first, second);
        assert!(first.is_dir());
        assert!(ensure_project_directory(&root, "../escape").is_err());

        let linked_id = uuid::Uuid::new_v4().to_string();
        symlink(&outside, root.join(&linked_id)).unwrap();
        assert!(ensure_project_directory(&root, &linked_id).is_err());
        assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);

        let _ = fs::remove_dir_all(base);
    }

    #[cfg(unix)]
    #[test]
    fn project_file_write_is_atomic_and_rejects_symlink_traversal() {
        use std::os::unix::fs::symlink;

        let base = std::env::temp_dir().join(format!("nova-workspace-write-{}", uuid::Uuid::new_v4()));
        let root = base.join("root");
        let outside = base.join("outside");
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(&outside).unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        let project = ensure_project_directory(&root, &id).unwrap();

        write_project_file_atomic(&project, "src/main.ts", "first").unwrap();
        write_project_file_atomic(&project, "src/main.ts", "second").unwrap();
        assert_eq!(fs::read_to_string(project.join("src/main.ts")).unwrap(), "second");
        assert!(write_project_file_atomic(&project, "../escape.txt", "blocked").is_err());
        assert!(write_project_file_atomic(&project, "/absolute.txt", "blocked").is_err());

        symlink(&outside, project.join("linked")).unwrap();
        assert!(write_project_file_atomic(&project, "linked/escape.txt", "blocked").is_err());
        assert!(!outside.join("escape.txt").exists());
        assert_eq!(fs::read_dir(&project.join("src")).unwrap().count(), 1);

        let _ = fs::remove_dir_all(base);
    }

    #[cfg(unix)]
    #[test]
    fn project_file_read_round_trips_and_rejects_symlink_targets() {
        use std::os::unix::fs::symlink;
        let base = std::env::temp_dir().join(format!("nova-workspace-read-{}", uuid::Uuid::new_v4()));
        let root = base.join("root");
        let outside = base.join("outside");
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(&outside).unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        let project = ensure_project_directory(&root, &id).unwrap();

        write_project_file_atomic(&project, "src/main.ts", "hello").unwrap();
        assert_eq!(read_project_file(&project, "src/main.ts").unwrap(), "hello");
        symlink(outside.join("secret.txt"), project.join("secret.txt")).unwrap();
        fs::write(outside.join("secret.txt"), "private").unwrap();
        assert!(read_project_file(&project, "secret.txt").is_err());
        assert!(read_project_file(&project, "../secret.txt").is_err());

        let _ = fs::remove_dir_all(base);
    }

    #[cfg(unix)]
    #[test]
    fn project_file_delete_unlinks_symlink_without_touching_target() {
        use std::os::unix::fs::symlink;
        let base = std::env::temp_dir().join(format!("nova-workspace-delete-{}", uuid::Uuid::new_v4()));
        let root = base.join("root");
        let outside = base.join("outside");
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(&outside).unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        let project = ensure_project_directory(&root, &id).unwrap();
        fs::write(outside.join("keep.txt"), "keep").unwrap();
        symlink(outside.join("keep.txt"), project.join("linked.txt")).unwrap();

        assert!(delete_project_file(&project, "linked.txt").unwrap());
        assert!(!project.join("linked.txt").exists());
        assert_eq!(fs::read_to_string(outside.join("keep.txt")).unwrap(), "keep");
        assert!(!delete_project_file(&project, "missing.txt").unwrap());
        assert!(delete_project_file(&project, "../keep.txt").is_err());

        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn project_relative_paths_share_strict_validation_rules() {
        assert_eq!(validate_project_relative_path("src/main.ts").unwrap(), vec!["src", "main.ts"]);
        assert_eq!(validate_project_relative_path("目录/文件.ts").unwrap(), vec!["目录", "文件.ts"]);
        for invalid in ["", "/absolute.txt", "../escape.txt", "src/../escape.txt", "./file.txt",
            "src//file.txt", "src/", r"src\\file.txt", "a\\0b"] {
            assert!(validate_project_relative_path(invalid).is_err(), "path should be rejected: {invalid:?}");
        }
        let too_deep = std::iter::repeat("a").take(25).collect::<Vec<_>>().join("/");
        assert!(validate_project_relative_path(&too_deep).is_err());
        let too_long = format!("{}.txt", "a".repeat(240));
        assert!(validate_project_relative_path(&too_long).is_err());
    }

    #[test]
    fn workspace_config_round_trips_without_project_data() {
        let config = WorkspaceConfig {
            version: 1,
            root_path: "/tmp/nova-projects".to_string(),
        };
        let encoded = serde_json::to_vec(&config).unwrap();
        let decoded: WorkspaceConfig = serde_json::from_slice(&encoded).unwrap();
        assert_eq!(decoded.version, 1);
        assert_eq!(decoded.root_path, config.root_path);
    }
}
