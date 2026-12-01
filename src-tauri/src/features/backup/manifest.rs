//! On-disk backup format: one folder per backup with a versioned `manifest.json`.
//!
//! ```text
//! <root>/<package>_<YYYYMMDD-HHMMSS>/
//!   manifest.json
//!   apk/base.apk, apk/split_*.apk
//!   obb/<files>
//!   data.tar            (root only; data.tar.zst in v2)
//!   data_de.tar[.zst]   (extras written by EasyADB)
//!   data_ext.tar[.zst]  (extras written by EasyADB)
//!   media.tar[.zst]     (extra, `Android/media`)
//! ```
//!
//! Format 1 is plain. Format 2 (EasyADB) only differs in zstd archives. EasyADB writes
//! format 1 and reads both. See `docs/specs/EASYANDROID_INTEROP.md`.

use std::fs;
use std::path::{Path, PathBuf};

use base64::Engine;
use serde::{Deserialize, Serialize};
use specta::Type;

use crate::adb::shell;
use crate::error::{AppError, AppResult, ErrorCode};

/// Format EasyADB writes.
pub const FORMAT_VERSION: u32 = 1;
/// Newest format EasyADB reads (zstd archives).
pub const MAX_FORMAT_VERSION: u32 = 2;
pub const MANIFEST: &str = "manifest.json";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FileKind {
    Apk,
    Obb,
    Data,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackupFile {
    pub kind: FileKind,
    /// Path inside the backup folder, using `/`.
    pub stored: String,
    /// Original file name on the device.
    pub name: String,
    pub size: u64,
    pub sha256: String,
}

/// Archives next to `files`: device protected data, `Android/data` and `Android/media`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ExtraKind {
    DeviceData,
    ExternalData,
    Media,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ExtraFile {
    pub kind: ExtraKind,
    pub stored: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AppOp {
    pub op: String,
    pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct DeviceSnapshot {
    pub model: String,
    pub serial: String,
    pub android_version: String,
    pub sdk: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub format_version: u32,
    pub app_version: String,
    pub package: String,
    pub label: Option<String>,
    pub version_name: Option<String>,
    pub created_at: String,
    pub device: DeviceSnapshot,
    pub files: Vec<BackupFile>,
    /// Runtime permissions of the app at backup time.
    #[serde(default)]
    pub permissions: Vec<PermissionGrant>,
    #[serde(default)]
    pub extras: Vec<ExtraFile>,
    /// Special app access (`cmd appops`) the user had set.
    #[serde(default)]
    pub app_ops: Vec<AppOp>,
    /// The app was exempt from battery optimization.
    #[serde(default)]
    pub battery_exempt: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PermissionGrant {
    pub name: String,
    pub granted: bool,
}

impl Manifest {
    pub fn has(&self, kind: FileKind) -> bool {
        self.files.iter().any(|f| f.kind == kind)
    }

    pub fn has_extra(&self, kind: ExtraKind) -> bool {
        self.extras.iter().any(|f| f.kind == kind)
    }

    /// The app's private data, in either of its two folders.
    pub fn has_data(&self) -> bool {
        self.has(FileKind::Data) || self.has_extra(ExtraKind::DeviceData)
    }

    /// Any archive that only root can read or write back.
    pub fn needs_root(&self) -> bool {
        self.has(FileKind::Data) || !self.extras.is_empty()
    }

    pub fn total_bytes(&self) -> u64 {
        self.files.iter().map(|f| f.size).sum::<u64>()
            + self.extras.iter().map(|f| f.size).sum::<u64>()
    }
}

pub fn read(dir: &Path) -> AppResult<Manifest> {
    let text = fs::read_to_string(dir.join(MANIFEST))
        .map_err(|e| AppError::new(ErrorCode::BackupInvalid, e.to_string()))?;
    parse(&text)
}

/// Parses and checks manifest text, wherever it was read from.
pub fn parse(text: &str) -> AppResult<Manifest> {
    let manifest: Manifest = serde_json::from_str(text)
        .map_err(|e| AppError::new(ErrorCode::BackupInvalid, e.to_string()))?;
    if !(FORMAT_VERSION..=MAX_FORMAT_VERSION).contains(&manifest.format_version) {
        return Err(AppError::new(
            ErrorCode::BackupInvalid,
            format!("unsupported format version {}", manifest.format_version),
        ));
    }
    shell::validate_package(&manifest.package)?;
    for stored in manifest
        .files
        .iter()
        .map(|f| &f.stored)
        .chain(manifest.extras.iter().map(|f| &f.stored))
    {
        safe_relative(stored)?;
    }
    Ok(manifest)
}

pub fn write(dir: &Path, manifest: &Manifest) -> AppResult<()> {
    fs::write(dir.join(MANIFEST), serde_json::to_vec_pretty(manifest)?)?;
    Ok(())
}

/// Rejects stored paths that could escape the backup folder.
pub fn safe_relative(stored: &str) -> AppResult<PathBuf> {
    let path = Path::new(stored);
    let ok = !stored.is_empty()
        && !stored.contains('\\')
        && path
            .components()
            .all(|c| matches!(c, std::path::Component::Normal(_)));
    if ok {
        Ok(path.to_path_buf())
    } else {
        Err(AppError::new(ErrorCode::InvalidPath, stored))
    }
}

/// A single folder or file name of a backup. Shell commands quote it, so spaces and letters of
/// any language are fine; what could leave the folder or is not allowed on Windows is not.
pub fn is_segment(name: &str) -> bool {
    !matches!(name, "" | "." | "..")
        && !name
            .chars()
            .any(|c| c.is_control() || "/\\:*?\"<>|".contains(c))
}

/// A backup id: `<time of the operation>/apps/<app>` or `<time of the operation>/<kind>`.
/// Older backups have no `apps` folder, or one name only.
pub fn is_id(id: &str) -> bool {
    id.split('/').count() <= 3 && id.split('/').all(is_segment)
}

/// The folder of an operation that holds its app backups.
pub const APPS: &str = "apps";

/// Whether `name` is the folder name of an operation, as [`batch_name`] writes it.
pub fn is_batch(name: &str) -> bool {
    name.len() == 19 && chrono::NaiveDateTime::parse_from_str(name, "%Y-%m-%d_%H-%M-%S").is_ok()
}

/// The folder that holds everything one backup operation makes.
pub fn batch_name(time: &chrono::DateTime<chrono::Local>) -> String {
    time.format("%Y-%m-%d_%H-%M-%S").to_string()
}

/// How long the app name in a folder name may be.
const SHOWN_NAME: usize = 60;

/// Parts of a package name that say nothing about the app.
const GENERIC_PARTS: [&str; 12] = [
    "com", "org", "net", "io", "de", "app", "android", "apps", "www", "co", "me", "dev",
];

/// The name for a package without a known one: "com.foo.my_app" -> "My App".
fn pretty_package(package: &str) -> String {
    let last = package
        .rsplit('.')
        .find(|part| !GENERIC_PARTS.contains(&part.to_ascii_lowercase().as_str()))
        .or_else(|| package.rsplit('.').next())
        .unwrap_or(package);
    let mut out = String::new();
    let mut previous = ' ';
    for c in last.chars() {
        let c = if matches!(c, '_' | '-') { ' ' } else { c };
        if c.is_uppercase() && previous.is_lowercase() {
            out.push(' ');
        }
        if !out.ends_with(|c: char| c.is_alphanumeric()) {
            out.extend(c.to_uppercase());
        } else {
            out.push(c);
        }
        previous = c;
    }
    out
}

/// The folder of one app inside its operation: `<package> - <app name>`.
pub fn entry_name(package: &str, label: Option<&str>) -> String {
    let clean = |text: &str| -> String {
        let kept: String = text
            .chars()
            .filter(|c| !c.is_control() && !"/\\:*?\"<>|".contains(*c))
            .take(SHOWN_NAME)
            .collect();
        // Windows drops dots and spaces at the end of a name.
        kept.trim().trim_end_matches(['.', ' ']).to_string()
    };
    let name = label
        .map(clean)
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| clean(&pretty_package(package)));
    if name.is_empty() {
        package.to_string()
    } else {
        format!("{package} - {name}")
    }
}

/// `parent/name`, or with a number added when that is taken.
pub fn free_path(parent: &Path, name: &str) -> PathBuf {
    let mut path = parent.join(name);
    let mut n = 2;
    while path.exists() {
        path = parent.join(format!("{name} ({n})"));
        n += 1;
    }
    path
}

/// The id of a backup folder inside `root`.
pub fn id_of(root: &Path, dir: &Path) -> String {
    dir.strip_prefix(root)
        .unwrap_or(dir)
        .components()
        .map(|c| c.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

/// Every folder that can be a backup, with its id: those in `root`, those one level down and
/// those in an `apps` folder.
pub fn candidates(root: &Path) -> Vec<(String, PathBuf)> {
    let subfolders = |dir: &Path| -> Vec<PathBuf> {
        fs::read_dir(dir)
            .map(|entries| {
                entries
                    .flatten()
                    .map(|e| e.path())
                    .filter(|p| p.is_dir())
                    .collect()
            })
            .unwrap_or_default()
    };
    let top = subfolders(root);
    let inner: Vec<PathBuf> = top.iter().flat_map(|dir| subfolders(dir)).collect();
    let apps: Vec<PathBuf> = inner
        .iter()
        .filter(|dir| dir.file_name().is_some_and(|name| name == APPS))
        .flat_map(|dir| subfolders(dir))
        .collect();
    top.into_iter()
        .chain(inner)
        .chain(apps)
        .map(|dir| (id_of(root, &dir), dir))
        .collect()
}

/// Removes the folder of an operation once nothing is left in it.
pub fn prune(root: &Path, dir: &Path) {
    let mut parent = dir.parent();
    while let Some(folder) = parent.filter(|p| *p != root && p.starts_with(root)) {
        // Fails, as it should, when the folder is not empty.
        if fs::remove_dir(folder).is_err() {
            break;
        }
        parent = folder.parent();
    }
}

/// Resolves a backup id inside `root`.
pub fn resolve(root: &Path, id: &str) -> AppResult<PathBuf> {
    if !is_id(id) {
        return Err(AppError::new(ErrorCode::InvalidPath, id));
    }
    let dir = root.join(id);
    if dir.join(MANIFEST).is_file() {
        Ok(dir)
    } else {
        Err(AppError::new(ErrorCode::NotFound, id))
    }
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackupSummary {
    pub id: String,
    pub path: String,
    /// The app's icon as a PNG data URL; none for backups made before icons were kept.
    pub icon: Option<String>,
    pub package: String,
    pub label: Option<String>,
    pub version_name: Option<String>,
    pub created_at: String,
    pub total_bytes: f64,
    pub has_obb: bool,
    pub has_data: bool,
    /// `Android/data`
    pub has_external: bool,
    /// `Android/media`
    pub has_media: bool,
    /// Runtime permissions that were granted when the backup was made, plus the saved
    /// special app access settings and the battery exemption.
    pub permission_count: u32,
    pub device_model: String,
}

/// The icon saved with a backup, as a PNG data URL.
fn icon_data(dir: &Path) -> Option<String> {
    let png = fs::read(dir.join(super::icon::FILE)).ok()?;
    Some(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(png)
    ))
}

/// Lists valid backups under `root`, newest first. Invalid folders are skipped.
pub fn list(root: &Path) -> Vec<BackupSummary> {
    let mut backups: Vec<BackupSummary> = candidates(root)
        .into_iter()
        .filter_map(|(id, dir)| {
            let manifest = read(&dir).ok()?;
            Some(BackupSummary {
                id,
                path: dir.display().to_string(),
                icon: icon_data(&dir),
                has_obb: manifest.has(FileKind::Obb),
                has_data: manifest.has_data(),
                has_external: manifest.has_extra(ExtraKind::ExternalData),
                has_media: manifest.has_extra(ExtraKind::Media),
                permission_count: manifest.permissions.iter().filter(|p| p.granted).count() as u32
                    + super::appops::saved_count(&manifest),
                total_bytes: manifest.total_bytes() as f64,
                device_model: manifest.device.model,
                package: manifest.package,
                label: manifest.label,
                version_name: manifest.version_name,
                created_at: manifest.created_at,
            })
        })
        .collect();
    backups.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    backups
}

#[cfg(test)]
pub fn sample(package: &str) -> Manifest {
    Manifest {
        format_version: FORMAT_VERSION,
        app_version: "test".into(),
        package: package.into(),
        label: None,
        version_name: Some("1.0".into()),
        created_at: "2026-01-01T00:00:00+03:00".into(),
        device: DeviceSnapshot::default(),
        files: vec![BackupFile {
            kind: FileKind::Apk,
            stored: "apk/base.apk".into(),
            name: "base.apk".into(),
            size: 3,
            sha256: String::new(),
        }],
        permissions: vec![],
        extras: vec![],
        app_ops: vec![],
        battery_exempt: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_reads_and_lists() {
        let root = tempfile::tempdir().unwrap();
        for (id, created) in [("com.a_1", "2026-01-01"), ("com.b_2", "2026-02-01")] {
            let dir = root.path().join(id);
            fs::create_dir_all(&dir).unwrap();
            let mut m = sample(id.split('_').next().unwrap());
            m.created_at = created.into();
            write(&dir, &m).unwrap();
        }
        fs::create_dir_all(root.path().join("not-a-backup")).unwrap();

        let list = list(root.path());
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].package, "com.b");
        assert_eq!(read(&root.path().join("com.a_1")).unwrap().total_bytes(), 3);
    }

    #[test]
    fn rejects_unsafe_paths() {
        assert!(safe_relative("apk/base.apk").is_ok());
        for bad in ["../evil", "/abs", "apk/../../x", "C:\\x", "apk\\x", ""] {
            assert!(safe_relative(bad).is_err(), "{bad}");
        }
        let root = tempfile::tempdir().unwrap();
        for bad in ["..", "a/b/c/d", "a\\b", ".", "a/..", "/a"] {
            assert_eq!(
                resolve(root.path(), bad).unwrap_err().code,
                ErrorCode::InvalidPath,
                "{bad}"
            );
        }
        assert_eq!(
            resolve(root.path(), "missing").unwrap_err().code,
            ErrorCode::NotFound
        );
    }

    #[test]
    fn groups_backups_by_the_operation() {
        let root = tempfile::tempdir().unwrap();
        let id = "2026-01-02_03-04-05/com.a - A";
        let dir = root.path().join(id);
        fs::create_dir_all(&dir).unwrap();
        write(&dir, &sample("com.a")).unwrap();
        assert_eq!(list(root.path())[0].id, id);
        assert_eq!(resolve(root.path(), id).unwrap(), dir);
        assert_eq!(
            free_path(dir.parent().unwrap(), "com.a - A")
                .file_name()
                .unwrap(),
            "com.a - A (2)"
        );
        fs::remove_dir_all(&dir).unwrap();
        prune(root.path(), &dir);
        assert!(!dir.parent().unwrap().exists() && root.path().exists());
    }

    #[test]
    fn names_the_folder_of_an_app() {
        assert_eq!(entry_name("com.a", Some("My: App?. ")), "com.a - My App");
        assert_eq!(
            entry_name("com.foo.my_app", None),
            "com.foo.my_app - My App"
        );
        assert_eq!(
            entry_name("com.a.fooBar", Some("..")),
            "com.a.fooBar - Foo Bar"
        );
    }

    const EASYANDROID: &str = r#"{
        "formatVersion": 2,
        "appVersion": "0.1.0",
        "package": "com.example.app",
        "label": "Example",
        "versionName": "1.2",
        "createdAt": "2026-11-23T10:00:00.123+03:00",
        "device": { "model": "POCO F4", "serial": "abc", "androidVersion": "15", "sdk": 35 },
        "files": [
            { "kind": "apk", "stored": "apk/base.apk", "name": "base.apk", "size": 3, "sha256": "aa" },
            { "kind": "data", "stored": "data.tar.zst", "name": "data.tar.zst", "size": 9, "sha256": "bb" }
        ],
        "permissions": [{ "name": "android.permission.CAMERA", "granted": true }],
        "extras": [
            { "kind": "device_data", "stored": "data_de.tar.zst", "size": 4, "sha256": "cc" },
            { "kind": "external_data", "stored": "data_ext.tar.zst", "size": 5, "sha256": "dd" }
        ],
        "appOps": [{ "op": "SYSTEM_ALERT_WINDOW", "mode": "allow" }],
        "batteryExempt": true
    }"#;

    #[test]
    fn finds_apps_in_their_folder_and_older_layouts() {
        let tmp = tempfile::tempdir().unwrap();
        let ids = [
            "2026-01-01_10-00-00/apps/com.a - A",
            "2026-01-01_10-00-00/com.b - B",
            "com.c_20260101-100000",
        ];
        for id in ids {
            assert!(is_id(id), "{id}");
            let dir = tmp.path().join(id);
            fs::create_dir_all(dir.join("apk")).unwrap();
            write(&dir, &sample("com.a")).unwrap();
        }
        let found: Vec<String> = list(tmp.path()).into_iter().map(|b| b.id).collect();
        assert_eq!(found.len(), 3, "{found:?}");
        assert!(ids.iter().all(|id| found.iter().any(|f| f == id)));
        assert!(!is_id("a/b/c/d") && !is_id("a/../c"));

        // The folders above go with their last backup, and the root stays.
        let dir = tmp.path().join(ids[0]);
        fs::remove_dir_all(&dir).unwrap();
        prune(tmp.path(), &dir);
        assert!(tmp.path().join("2026-01-01_10-00-00").is_dir());
        assert!(!tmp.path().join("2026-01-01_10-00-00/apps").exists());
    }

    #[test]
    fn knows_the_name_of_an_operation() {
        assert!(is_batch(&batch_name(&chrono::Local::now())));
        for bad in [
            "",
            "..",
            "2026-13-01_10-00-00",
            "2026-01-01_10-00-00/x",
            "2026-1-1_1-0-0",
        ] {
            assert!(!is_batch(bad), "{bad}");
        }
    }

    #[test]
    fn reads_an_easyandroid_manifest() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(MANIFEST), EASYANDROID).unwrap();
        let m = read(dir.path()).unwrap();
        assert_eq!(m.format_version, 2);
        assert_eq!(m.extras.len(), 2);
        assert_eq!(m.extras[0].kind, ExtraKind::DeviceData);
        assert_eq!(m.app_ops[0].op, "SYSTEM_ALERT_WINDOW");
        assert!(m.battery_exempt && m.has_data() && m.needs_root());
        assert!(m.has_extra(ExtraKind::ExternalData) && !m.has_extra(ExtraKind::Media));
        let media = parse(&EASYANDROID.replace("external_data", "media")).unwrap();
        assert!(media.has_extra(ExtraKind::Media));
        assert_eq!(m.total_bytes(), 3 + 9 + 4 + 5);
    }

    #[test]
    fn rejects_unsafe_extra_paths_and_bad_packages() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join(MANIFEST),
            EASYANDROID.replace("data_de.tar.zst", "../evil.tar"),
        )
        .unwrap();
        assert_eq!(read(dir.path()).unwrap_err().code, ErrorCode::InvalidPath);
        fs::write(
            dir.path().join(MANIFEST),
            EASYANDROID.replace("com.example.app", "com.a; reboot"),
        )
        .unwrap();
        assert_eq!(read(dir.path()).unwrap_err().code, ErrorCode::InvalidInput);
    }

    #[test]
    fn rejects_unknown_format_version() {
        let dir = tempfile::tempdir().unwrap();
        let mut m = sample("com.a");
        m.format_version = 99;
        write(dir.path(), &m).unwrap();
        assert_eq!(read(dir.path()).unwrap_err().code, ErrorCode::BackupInvalid);
    }
}
