//! File backups made by EasyADB (`files.json`): messages, call logs and wallpapers.
//!
//! The PC only copies and checks them; making and restoring them is the phone's job. See
//! `docs/specs/EASYANDROID_INTEROP.md`.

use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use specta::Type;

use super::manifest::{self, DeviceSnapshot};
use crate::error::{AppError, AppResult, ErrorCode};

pub const FILES_MANIFEST: &str = "files.json";
pub const FORMAT: &str = "easyandroid-files";
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Type, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Wallpaper,
    Calls,
    Messages,
}

impl Kind {
    /// Start of the backup folder name.
    pub fn prefix(self) -> &'static str {
        match self {
            Kind::Wallpaper => "wallpaper",
            Kind::Calls => "calls",
            Kind::Messages => "messages",
        }
    }

    /// The one place and the files of a kind.
    fn place(self) -> (&'static str, Vec<String>) {
        fn database(name: &str) -> Vec<String> {
            ["", "-wal", "-shm", "-journal"]
                .iter()
                .map(|suffix| format!("{name}{suffix}"))
                .collect()
        }
        match self {
            Kind::Wallpaper => (
                "/data/system/users/0",
                [
                    "wallpaper",
                    "wallpaper_orig",
                    "wallpaper_lock",
                    "wallpaper_lock_orig",
                    "wallpaper_info.xml",
                ]
                .map(String::from)
                .to_vec(),
            ),
            Kind::Calls => (
                "/data/data/com.android.providers.contacts/databases",
                database("calllog.db"),
            ),
            Kind::Messages => (
                "/data/user_de/0/com.android.providers.telephony/databases",
                database("mmssms.db"),
            ),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Item {
    pub parent: String,
    pub names: Vec<String>,
    pub stored: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileSet {
    pub format: String,
    pub version: u32,
    pub kind: Kind,
    pub app_version: String,
    pub created_at: String,
    pub device: DeviceSnapshot,
    pub items: Vec<Item>,
    /// How many messages or calls a backup of those holds. Older backups do not say.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub count: Option<u32>,
}

impl FileSet {
    pub fn total_bytes(&self) -> u64 {
        self.items.iter().map(|i| i.size).sum()
    }
}

fn allowed(kind: Kind, parent: &str, names: &[String]) -> bool {
    let (place, files) = kind.place();
    !names.is_empty() && parent == place && names.iter().all(|n| files.contains(n))
}

/// Parses and checks `files.json` text, wherever it was read from. Backups may come from
/// anywhere and EasyADB extracts them as root, so only known places are accepted.
pub fn parse(text: &str) -> AppResult<FileSet> {
    let set: FileSet = serde_json::from_str(text)
        .map_err(|e| AppError::new(ErrorCode::BackupInvalid, e.to_string()))?;
    if set.format != FORMAT || set.version != 1 || set.items.is_empty() {
        return Err(AppError::new(ErrorCode::BackupInvalid, set.format));
    }
    for item in &set.items {
        manifest::safe_relative(&item.stored)?;
        if !allowed(set.kind, &item.parent, &item.names) {
            return Err(AppError::new(ErrorCode::BackupInvalid, item.parent.clone()));
        }
    }
    Ok(set)
}

pub fn read(dir: &Path) -> AppResult<FileSet> {
    let text = fs::read_to_string(dir.join(FILES_MANIFEST))
        .map_err(|e| AppError::new(ErrorCode::BackupInvalid, e.to_string()))?;
    parse(&text)
}

/// Backup folders in `root` that hold a valid `files.json`, newest first.
#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileSetSummary {
    pub id: String,
    pub kind: Kind,
    pub created_at: String,
    pub total_bytes: f64,
    pub device_model: String,
    /// Messages or calls in the backup, when it says.
    pub count: Option<u32>,
}

pub fn list(root: &Path) -> Vec<FileSetSummary> {
    let mut found: Vec<FileSetSummary> = super::manifest::candidates(root)
        .into_iter()
        .filter_map(|(id, dir)| {
            let set = read(&dir).ok()?;
            Some(FileSetSummary {
                id,
                kind: set.kind,
                total_bytes: set.total_bytes() as f64,
                count: set.count,
                device_model: set.device.model,
                created_at: set.created_at,
            })
        })
        .collect();
    found.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    const CALLS: &str = r#"{
        "format": "easyandroid-files", "version": 1, "kind": "calls", "appVersion": "0.1.0",
        "createdAt": "2026-11-25T05:41:28+03:00",
        "device": { "model": "POCO F4", "serial": "abc", "androidVersion": "15", "sdk": 35 },
        "items": [{
            "parent": "/data/data/com.android.providers.contacts/databases",
            "names": ["calllog.db", "calllog.db-wal"], "stored": "0.tar", "size": 7, "sha256": "aa"
        }]
    }"#;

    #[test]
    fn reads_the_count_of_records_when_there_is_one() {
        let text = r#"{"format":"easyandroid-files","version":1,"kind":"calls","appVersion":"1","createdAt":"2026-01-01T00:00:00+03:00","device":{"model":"M","serial":"s","androidVersion":"15","sdk":35},"items":[{"parent":"/data/data/com.android.providers.contacts/databases","names":["calllog.db"],"stored":"0.tar","size":1,"sha256":"a"}]}"#;
        assert_eq!(parse(text).unwrap().count, None);
        let counted = text.replace("\"version\":1,", "\"version\":1,\"count\":74,");
        assert_eq!(parse(&counted).unwrap().count, Some(74));
        // The phone writes null when it could not count.
        let unknown = text.replace("\"version\":1,", "\"version\":1,\"count\":null,");
        assert_eq!(parse(&unknown).unwrap().count, None);
    }

    #[test]
    fn reads_an_easyandroid_file_set() {
        let set = parse(CALLS).unwrap();
        assert_eq!(set.kind, Kind::Calls);
        assert_eq!(set.total_bytes(), 7);
    }

    #[test]
    fn only_known_places_are_accepted() {
        let evil = CALLS.replace("com.android.providers.contacts", "com.evil");
        assert_eq!(parse(&evil).unwrap_err().code, ErrorCode::BackupInvalid);
        let name = CALLS.replace("calllog.db-wal", "shadow");
        assert!(parse(&name).is_err());
        let path = CALLS.replace("\"0.tar\"", "\"../0.tar\"");
        assert_eq!(parse(&path).unwrap_err().code, ErrorCode::InvalidPath);
        assert!(parse(&CALLS.replace("\"version\": 1", "\"version\": 2")).is_err());
    }

    #[test]
    fn leaves_old_folder_backups_out() {
        for kind in ["folders", "media"] {
            let old = CALLS.replace("\"calls\"", &format!("\"{kind}\""));
            assert!(parse(&old).is_err(), "{kind}");
        }
    }

    #[test]
    fn lists_valid_file_sets_newest_first() {
        let root = tempfile::tempdir().unwrap();
        for (id, created) in [("calls_1", "2026-01-01"), ("calls_2", "2026-02-01")] {
            let dir = root.path().join(id);
            fs::create_dir_all(&dir).unwrap();
            fs::write(
                dir.join(FILES_MANIFEST),
                CALLS.replace("2026-11-25T05:41:28+03:00", created),
            )
            .unwrap();
        }
        fs::create_dir_all(root.path().join("broken")).unwrap();
        let found = list(root.path());
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].id, "calls_2");
    }
}
