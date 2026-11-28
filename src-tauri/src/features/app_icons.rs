//! App icons for the Backup page. EasyAndroid writes the icon of every installed app to the
//! phone's mailbox. They are copied here once per version and kept, so that they are not pulled
//! again for another phone, and the names show before the icons arrive.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use base64::Engine;
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Manager, State};

use crate::adb::Device;
use crate::error::AppResult;
use crate::state::{AppState, blocking};

/// Where EasyAndroid puts the icons, next to its other files.
const BOX: &str = "/data/local/tmp/easyandroid/icons";
const INDEX: &str = "index.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Entry {
    package: String,
    version: String,
    file: String,
    /// The name the phone shows; empty for a copy from before names were sent.
    #[serde(default)]
    label: String,
}

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AppIcon {
    pub package: String,
    /// A PNG data URL, or none while the icon has not been copied yet.
    pub icon: Option<String>,
}

pub fn cache_dir(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(app.path().app_cache_dir()?.join("icons"))
}

fn read_index(dir: &Path, text: &str) -> Vec<Entry> {
    let _ = dir;
    serde_json::from_str(text.trim()).unwrap_or_default()
}

/// Copies the icons of the phone that this PC does not have in their version yet. A phone without
/// EasyAndroid has no icons; that is not an error.
pub fn sync(device: Device, dir: &Path) -> AppResult<()> {
    fs::create_dir_all(dir)?;
    let remote = read_index(
        dir,
        &device.script(&format!("cat {BOX}/{INDEX} 2>/dev/null; true"))?,
    );
    if remote.is_empty() {
        return Ok(());
    }
    let local = fs::read_to_string(dir.join(INDEX))
        .map(|text| read_index(dir, &text))
        .unwrap_or_default();
    let known = |entry: &Entry| {
        local.iter().any(|old| {
            old.package == entry.package && old.version == entry.version && old.label == entry.label
        })
    };
    if remote.iter().all(known) {
        return Ok(());
    }
    let temp = dir.join("sync");
    let _ = fs::remove_dir_all(&temp);
    device.adb(&["pull", BOX, &temp.display().to_string()])?;
    for entry in remote.iter().filter(|entry| !known(entry)) {
        let from = temp.join(&entry.file);
        if from.is_file() {
            fs::copy(&from, dir.join(&entry.file))?;
        }
    }
    let _ = fs::remove_dir_all(&temp);
    fs::write(dir.join(INDEX), serde_json::to_string(&remote)?)?;
    Ok(())
}

/// The names the phone sent with its icons, by package.
pub fn labels(dir: &Path) -> HashMap<String, String> {
    fs::read_to_string(dir.join(INDEX))
        .map(|text| read_index(dir, &text))
        .unwrap_or_default()
        .into_iter()
        .filter(|entry| !entry.label.is_empty())
        .map(|entry| (entry.package, entry.label))
        .collect()
}

/// The icons of the given apps that this PC has. Copies what the phone has new first.
#[tauri::command]
#[specta::specta]
pub async fn load_app_icons(
    app: AppHandle,
    state: State<'_, AppState>,
    serial: String,
    packages: Vec<String>,
) -> AppResult<Vec<AppIcon>> {
    let runner = state.runner()?;
    blocking(move || {
        let dir = cache_dir(&app)?;
        let _ = sync(Device::new(&*runner, &serial), &dir);
        let index = fs::read_to_string(dir.join(INDEX))
            .map(|text| read_index(&dir, &text))
            .unwrap_or_default();
        Ok(packages
            .into_iter()
            .map(|package| {
                let icon = index
                    .iter()
                    .find(|entry| entry.package == package)
                    .and_then(|entry| fs::read(dir.join(&entry.file)).ok())
                    .map(|png| {
                        format!(
                            "data:image/png;base64,{}",
                            base64::engine::general_purpose::STANDARD.encode(png)
                        )
                    });
                AppIcon { package, icon }
            })
            .collect())
    })
    .await
}
