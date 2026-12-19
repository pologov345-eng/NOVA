use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{self, Write},
    path::{Component, Path, PathBuf},
};

#[cfg(unix)]
use std::{
    ffi::CString,
    os::{
        fd::{AsRawFd, FromRawFd, OwnedFd},
        unix::ffi::OsStrExt,
    },
};

use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

const MAX_PROJECT_FILES: usize = 1_000;
const MAX_PROJECT_BYTES: usize = 12 * 1024 * 1024;
const MAX_PROJECT_ASSETS: usize = 100;
const MAX_PROJECT_ASSET_BYTES: usize = 8 * 1024 * 1024;
const MAX_PROJECT_ASSETS_BYTES: usize = 64 * 1024 * 1024;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignProjectAssetInput {
    path: String,
    mime_type: String,
    bytes: Vec<u8>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesignExportResult {
    path: String,
    directory_name: String,
    file_count: usize,
}

fn safe_relative_path(path: &str) -> Result<PathBuf, String> {
    if path.is_empty() || path.contains('\0') || path.contains('\\') {
        return Err(format!("Unsafe project path: {path:?}"));
    }
    let candidate = Path::new(path);
    if candidate.is_absolute() {
        return Err(format!("Project path must be relative: {path:?}"));
    }
    let mut normalized = PathBuf::new();
    for component in candidate.components() {
        match component {
            Component::Normal(part) if !part.is_empty() => normalized.push(part),
            _ => return Err(format!("Unsafe project path: {path:?}")),
        }
    }
    if normalized.as_os_str().is_empty() {
        return Err(format!("Unsafe project path: {path:?}"));
    }
    Ok(normalized)
}

#[cfg(unix)]
fn open_directory_at(parent: &OwnedFd, name: &std::ffi::OsStr) -> Result<OwnedFd, String> {
    let name = CString::new(name.as_bytes())
        .map_err(|_| "Project path contains a NUL byte.".to_string())?;
    let fd = unsafe {
        libc::openat(
            parent.as_raw_fd(),
            name.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return Err(format!("Could not safely open project directory: {}", io::Error::last_os_error()));
    }
    Ok(unsafe { OwnedFd::from_raw_fd(fd) })
}

#[cfg(unix)]
fn write_project_file(root: &Path, relative: &Path, bytes: &[u8]) -> Result<(), String> {
    let root_c = CString::new(root.as_os_str().as_bytes())
        .map_err(|_| "Project destination contains a NUL byte.".to_string())?;
    let root_fd = unsafe {
        libc::open(
            root_c.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if root_fd < 0 {
        return Err(format!("Could not safely open project destination: {}", io::Error::last_os_error()));
    }
    let mut directory = unsafe { OwnedFd::from_raw_fd(root_fd) };
    let components = relative.components().collect::<Vec<_>>();
    if components.is_empty() {
        return Err("Project file path is empty.".to_string());
    }

    for component in &components[..components.len() - 1] {
        let Component::Normal(name) = component else {
            return Err("Project file path contains an unsafe component.".to_string());
        };
        let name_c = CString::new(name.as_bytes())
            .map_err(|_| "Project file path contains a NUL byte.".to_string())?;
        let mkdir_result = unsafe {
            libc::mkdirat(directory.as_raw_fd(), name_c.as_ptr(), 0o700)
        };
        if mkdir_result < 0 {
            let error = io::Error::last_os_error();
            if error.kind() != io::ErrorKind::AlreadyExists {
                return Err(format!("Could not create project directory: {error}"));
            }
        }
        directory = open_directory_at(&directory, name)?;
    }

    let Component::Normal(file_name) = components.last().expect("non-empty components") else {
        return Err("Project file path contains an unsafe filename.".to_string());
    };
    let file_name = CString::new(file_name.as_bytes())
        .map_err(|_| "Project file path contains a NUL byte.".to_string())?;
    let fd = unsafe {
        libc::openat(
            directory.as_raw_fd(),
            file_name.as_ptr(),
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            0o600,
        )
    };
    if fd < 0 {
        return Err(format!("Could not safely create project file: {}", io::Error::last_os_error()));
    }
    let mut file = File::from(unsafe { OwnedFd::from_raw_fd(fd) });
    file.write_all(bytes)
        .map_err(|error| format!("Could not write project file: {error}"))
}

#[cfg(not(unix))]
fn write_project_file(_root: &Path, _relative: &Path, _bytes: &[u8]) -> Result<(), String> {
    Err("Safe descriptor-relative project export is currently supported only on Unix.".to_string())
}

fn safe_directory_stem(value: &str) -> String {
    let mut stem = value
        .chars()
        .filter(|character| character.is_alphanumeric() || matches!(character, ' ' | '-' | '_'))
        .take(80)
        .collect::<String>()
        .trim()
        .trim_matches('.')
        .to_string();
    if stem.is_empty() {
        stem = "open-builder-project".to_string();
    }
    stem
}

fn create_unique_directory(parent: &Path, stem: &str) -> Result<(PathBuf, String), String> {
    for suffix in 1..=10_000 {
        let name = if suffix == 1 {
            stem.to_string()
        } else {
            format!("{stem}-{suffix}")
        };
        let path = parent.join(&name);
        match fs::create_dir(&path) {
            Ok(()) => return Ok((path, name)),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => {
                return Err(format!(
                    "Could not create export directory {}: {error}",
                    path.display()
                ))
            }
        }
    }
    Err("Could not allocate a unique export directory.".to_string())
}

fn validate_project_asset(asset: &DesignProjectAssetInput) -> Result<(), String> {
    let extension = Path::new(&asset.path)
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let bytes = &asset.bytes;
    let signature_matches = match asset.mime_type.as_str() {
        "image/png" => {
            matches!(extension.as_str(), "png")
                && bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a])
        }
        "image/jpeg" => {
            matches!(extension.as_str(), "jpg" | "jpeg")
                && bytes.starts_with(&[0xff, 0xd8, 0xff])
                && bytes.ends_with(&[0xff, 0xd9])
        }
        "image/webp" => {
            matches!(extension.as_str(), "webp")
                && bytes.starts_with(b"RIFF")
                && bytes.get(8..12) == Some(b"WEBP")
        }
        "image/gif" => {
            extension == "gif" && (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"))
        }
        "image/x-icon" => {
            extension == "ico"
                && bytes.len() >= 6
                && bytes.starts_with(&[0, 0, 1, 0])
                && (bytes[4] != 0 || bytes[5] != 0)
        }
        "image/avif" => {
            extension == "avif" && bytes.len() >= 16 && bytes.get(4..8) == Some(b"ftyp") && {
                let size = u32::from_be_bytes(bytes[0..4].try_into().unwrap()) as usize;
                size >= 16 && size <= bytes.len() && {
                    let (brands, _) = bytes[8..size].as_chunks::<4>();
                    brands
                        .iter()
                        .enumerate()
                        .any(|(index, brand)| index != 1 && (brand == b"avif" || brand == b"avis"))
                }
            }
        }
        "font/woff" => extension == "woff" && bytes.len() >= 44 && bytes.starts_with(b"wOFF"),
        "font/woff2" => extension == "woff2" && bytes.len() >= 48 && bytes.starts_with(b"wOF2"),
        "font/ttf" => {
            extension == "ttf"
                && bytes.len() >= 12
                && (bytes.starts_with(&[0, 1, 0, 0]) || bytes.starts_with(b"true"))
        }
        "font/otf" => extension == "otf" && bytes.len() >= 12 && bytes.starts_with(b"OTTO"),
        _ => false,
    };
    if !signature_matches {
        return Err(format!(
            "Project asset {:?} does not match its declared resource type.",
            asset.path
        ));
    }
    Ok(())
}

fn export_project_files(
    parent: &Path,
    project_name: &str,
    files: &BTreeMap<String, String>,
    assets: &[DesignProjectAssetInput],
) -> Result<DesignExportResult, String> {
    if !parent.is_dir() {
        return Err("The selected export parent is not a directory.".to_string());
    }
    if files.is_empty() || files.len() > MAX_PROJECT_FILES {
        return Err("Project export must contain between 1 and 1,000 files.".to_string());
    }
    let total_bytes = files
        .values()
        .try_fold(0usize, |total, content| total.checked_add(content.len()))
        .ok_or_else(|| "Project export size overflowed.".to_string())?;
    if total_bytes > MAX_PROJECT_BYTES {
        return Err("Project export exceeds the 12 MiB limit.".to_string());
    }
    if assets.len() > MAX_PROJECT_ASSETS {
        return Err(format!(
            "Project export contains too many assets (max {MAX_PROJECT_ASSETS})."
        ));
    }
    let asset_bytes = assets.iter().try_fold(0usize, |total, asset| {
        if asset.bytes.is_empty() || asset.bytes.len() > MAX_PROJECT_ASSET_BYTES {
            return Err(format!(
                "Project asset {:?} has an invalid size.",
                asset.path
            ));
        }
        total
            .checked_add(asset.bytes.len())
            .ok_or_else(|| "Project asset export size overflowed.".to_string())
    })?;
    if asset_bytes > MAX_PROJECT_ASSETS_BYTES {
        return Err(format!(
            "Project assets exceed the {MAX_PROJECT_ASSETS_BYTES} byte limit."
        ));
    }
    let validated = files
        .keys()
        .map(|path| safe_relative_path(path).map(|relative| (path, relative)))
        .collect::<Result<Vec<_>, _>>()?;
    let validated_assets = assets
        .iter()
        .map(|asset| {
            let relative = safe_relative_path(&asset.path)?;
            if files.contains_key(&asset.path) {
                return Err(format!(
                    "Project asset path conflicts with a text file: {:?}",
                    asset.path
                ));
            }
            validate_project_asset(asset)?;
            Ok((asset, relative))
        })
        .collect::<Result<Vec<_>, String>>()?;
    let stem = safe_directory_stem(project_name);
    let (destination, directory_name) = create_unique_directory(parent, &stem)?;
    let write_result = (|| {
        for (source_path, relative) in validated {
            write_project_file(&destination, &relative, files[source_path].as_bytes())?;
        }
        for (asset, relative) in validated_assets {
            write_project_file(&destination, &relative, &asset.bytes)?;
        }
        Ok::<(), String>(())
    })();
    if let Err(error) = write_result {
        let _ = fs::remove_dir_all(&destination);
        return Err(error);
    }
    Ok(DesignExportResult {
        path: destination.to_string_lossy().into_owned(),
        directory_name,
        file_count: files.len() + assets.len(),
    })
}

/// Exports the project into a new directory under a parent chosen in a native
/// folder dialog. The dialog runs here, on the host side, so the webview never
/// supplies a filesystem destination; a cancelled dialog yields `None`.
#[tauri::command]
pub async fn design_export_project(
    app: AppHandle,
    project_name: String,
    files: BTreeMap<String, String>,
    assets: Vec<DesignProjectAssetInput>,
) -> Result<Option<DesignExportResult>, String> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_folder(move |selected| {
        let _ = sender.send(selected);
    });
    let Some(selected) = receiver
        .await
        .map_err(|_| "export folder picker was cancelled".to_string())?
    else {
        return Ok(None);
    };
    let parent = selected
        .into_path()
        .map_err(|_| "selected export folder is invalid".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        export_project_files(&parent, &project_name, &files, &assets)
    })
    .await
    .map_err(|_| "project export task failed".to_string())?
    .map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;
    struct TemporaryDirectory {
        path: PathBuf,
    }

    impl TemporaryDirectory {
        fn path(&self) -> &Path {
            &self.path
        }
    }

    impl Drop for TemporaryDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    fn temporary_directory() -> TemporaryDirectory {
        let path =
            std::env::temp_dir().join(format!("open-builder-design-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&path).unwrap();
        TemporaryDirectory { path }
    }

    #[cfg(unix)]
    #[test]
    fn project_writer_rejects_symlinked_parent_directories() {
        use std::os::unix::fs::symlink;

        let root = temporary_directory();
        let outside = temporary_directory();
        fs::write(outside.path().join("keep.txt"), "untouched").unwrap();
        symlink(outside.path(), root.path().join("linked")).unwrap();

        let result = write_project_file(
            root.path(),
            Path::new("linked/escape.txt"),
            b"must not be written",
        );

        assert!(result.is_err());
        assert_eq!(
            fs::read_to_string(outside.path().join("keep.txt")).unwrap(),
            "untouched"
        );
        assert!(!outside.path().join("escape.txt").exists());
    }

    #[test]
    fn export_uses_unique_directories_without_overwriting() {
        let parent = temporary_directory();
        let existing = parent.path().join("Demo");
        fs::create_dir(&existing).unwrap();
        fs::write(existing.join("keep.txt"), "untouched").unwrap();
        let files = BTreeMap::from([
            ("index.html".to_string(), "<main />".to_string()),
            ("src/app.ts".to_string(), "export {}".to_string()),
        ]);

        let first = export_project_files(parent.path(), "Demo", &files, &[]).unwrap();
        let second = export_project_files(parent.path(), "Demo", &files, &[]).unwrap();

        assert_eq!(first.directory_name, "Demo-2");
        assert_eq!(second.directory_name, "Demo-3");
        assert_eq!(
            fs::read_to_string(existing.join("keep.txt")).unwrap(),
            "untouched"
        );
        assert_eq!(
            fs::read_to_string(Path::new(&first.path).join("src/app.ts")).unwrap(),
            "export {}"
        );
    }

    #[test]
    fn export_rejects_unsafe_paths_without_creating_a_project() {
        let parent = temporary_directory();
        let files = BTreeMap::from([("../escape.txt".to_string(), "no".to_string())]);
        assert!(export_project_files(parent.path(), "Unsafe", &files, &[]).is_err());
        assert!(!parent.path().join("Unsafe").exists());
    }

    #[test]
    fn export_writes_valid_image_assets_and_rejects_mismatched_signatures() {
        let parent = temporary_directory();
        let files = BTreeMap::from([("index.html".to_string(), "<main />".to_string())]);
        let png = DesignProjectAssetInput {
            path: "public/generated/hero.png".to_string(),
            mime_type: "image/png".to_string(),
            bytes: vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0],
        };

        let result = export_project_files(parent.path(), "Images", &files, &[png]).unwrap();
        assert_eq!(result.file_count, 2);
        assert_eq!(
            fs::read(Path::new(&result.path).join("public/generated/hero.png")).unwrap(),
            vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0]
        );

        let invalid = DesignProjectAssetInput {
            path: "public/generated/fake.png".to_string(),
            mime_type: "image/png".to_string(),
            bytes: b"not a png".to_vec(),
        };
        assert!(export_project_files(parent.path(), "Invalid", &files, &[invalid]).is_err());
        assert!(!parent.path().join("Invalid").exists());
    }

    #[test]
    fn export_preserves_web_fonts_and_animated_images() {
        let parent = temporary_directory();
        let files = BTreeMap::from([("index.html".to_string(), "<main />".to_string())]);
        let mut font = vec![0; 48];
        font[..4].copy_from_slice(b"wOF2");
        let image = b"GIF89a-original-bytes".to_vec();
        let assets = vec![
            DesignProjectAssetInput {
                path: "public/font.woff2".to_string(),
                mime_type: "font/woff2".to_string(),
                bytes: font.clone(),
            },
            DesignProjectAssetInput {
                path: "public/animation.gif".to_string(),
                mime_type: "image/gif".to_string(),
                bytes: image.clone(),
            },
        ];
        let result = export_project_files(parent.path(), "Resources", &files, &assets).unwrap();
        assert_eq!(result.file_count, 3);
        assert_eq!(
            fs::read(Path::new(&result.path).join("public/font.woff2")).unwrap(),
            font
        );
        assert_eq!(
            fs::read(Path::new(&result.path).join("public/animation.gif")).unwrap(),
            image
        );
        let invalid = DesignProjectAssetInput {
            path: "public/fake.ttf".to_string(),
            mime_type: "font/ttf".to_string(),
            bytes: assets[0].bytes.clone(),
        };
        assert!(export_project_files(parent.path(), "Invalid-font", &files, &[invalid]).is_err());
        assert!(!parent.path().join("Invalid-font").exists());
    }
}
