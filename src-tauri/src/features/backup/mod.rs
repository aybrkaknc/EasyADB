//! Backup and restore commands.

mod appops;
mod archive;
pub mod create;
pub mod fileset;
pub mod folders;
pub mod icon;
pub mod manifest;
mod permissions;
pub mod phone;
pub mod restore;
mod transfer;

use std::sync::Arc;

use serde::Serialize;
use specta::Type;
use tauri::{AppHandle, State};

use crate::adb::Device;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::features::app_icons;
use crate::features::settings::backup_root;
use crate::features::{device, phone_jobs, phone_requests};
use crate::state::{AppState, blocking};
use crate::tasks::Reporter;
use create::{BackupOptions, Job};
use manifest::BackupSummary;
use restore::{RestoreOptions, RestoreReport};

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BackupOutcome {
    pub package: String,
    pub id: Option<String>,
    pub error: Option<AppError>,
    /// App data was requested but could not be backed up (no root or root denied).
    /// The app itself was still backed up.
    pub data_skipped: bool,
}

/// A reporter whose progress also reaches the page that the phone shows.
fn watching(reporter: Reporter, board: &Arc<phone_jobs::Board>) -> Reporter {
    let board = board.clone();
    reporter.observed(Arc::new(move |stage, item, done, total| {
        board.progress(stage, item, done, total)
    }))
}

fn this_pc(app: &AppHandle) -> phone_jobs::Pc {
    phone_jobs::Pc {
        id: phone_requests::pc_id(app),
        name: phone_requests::pc_name(),
    }
}

/// The frontend tells a cancel on the phone from one on the PC by the detail.
fn cancelled_by(phone: bool) -> AppError {
    AppError::new(ErrorCode::Cancelled, if phone { "phone" } else { "" })
}

#[tauri::command]
#[specta::specta]
pub async fn list_backups(app: AppHandle) -> AppResult<Vec<BackupSummary>> {
    blocking(move || Ok(manifest::list(&backup_root(&app)?))).await
}

#[tauri::command]
#[specta::specta]
pub async fn start_backup(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
    serial: String,
    packages: Vec<String>,
    options: BackupOptions,
) -> AppResult<Vec<BackupOutcome>> {
    let runner = state.runner()?;
    let _hold = state.requests.hold(&serial)?;
    let task = state.tasks.start(&task_id);
    let board = Arc::new(phone_jobs::Board::new(packages.clone()));
    let reporter = watching(Reporter::new(app.clone(), &task_id), &board);
    let result = blocking(move || {
        let root = backup_root(&app)?;
        let device = Device::new(&*runner, &serial);
        let pc = this_pc(&app);
        let snapshot = create::snapshot(device);
        // Everything this operation makes goes into one folder.
        let batch = root.join(manifest::batch_name(&chrono::Local::now()));
        let names = app_icons::cache_dir(&app)
            .map(|dir| app_icons::labels(&dir))
            .unwrap_or_default();
        let job = Job {
            device,
            root: &batch,
            label: None,
            names: &names,
            task: &task,
            reporter: &reporter,
            snapshot: &snapshot,
            has_root: options.needs_root() && device::check_root(device),
        };
        let mut parts = vec!["apk"];
        parts.extend(
            [
                (options.include_obb, "obb"),
                (options.include_data && job.has_root, "data"),
                (options.include_external && job.has_root, "external"),
                (options.include_media && job.has_root, "media"),
            ]
            .into_iter()
            .filter_map(|(on, part)| on.then_some(part)),
        );
        let backup = || {
            let mut outcomes = Vec::new();
            for package in packages {
                if task.is_cancelled() {
                    break;
                }
                task.begin_item(&package);
                let outcome = match create::create(&job, &package, &options) {
                    Ok(created) => {
                        phone_requests::record_pc_backup(device, &created.dir);
                        BackupOutcome {
                            id: Some(manifest::id_of(&root, &created.dir)),
                            package,
                            error: None,
                            data_skipped: created.data_skipped,
                        }
                    }
                    Err(err) => {
                        if err.code == ErrorCode::Skipped {
                            reporter.progress("skipped", &package, 0.0, 0.0);
                        }
                        BackupOutcome {
                            package,
                            id: None,
                            error: Some(err),
                            data_skipped: false,
                        }
                    }
                };
                board.ended(match &outcome.error {
                    None if outcome.data_skipped => "warning",
                    None => "done",
                    Some(e) if e.code == ErrorCode::Skipped => "skipped",
                    Some(_) => "failed",
                });
                outcomes.push(outcome);
            }
            outcomes
        };
        let (outcomes, from_phone) =
            phone_jobs::watched(device, &pc, &board, &parts, &task, backup, |_| {
                !task.is_cancelled()
            });
        let result = if task.is_cancelled() {
            Err(cancelled_by(from_phone))
        } else {
            Ok(outcomes)
        };
        reporter.finish(&result);
        result
    })
    .await;
    state.tasks.finish(&task_id);
    result
}

#[tauri::command]
#[specta::specta]
pub async fn start_restore(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
    serial: String,
    backup_id: String,
    options: RestoreOptions,
) -> AppResult<RestoreReport> {
    let runner = state.runner()?;
    let _hold = state.requests.hold(&serial)?;
    let task = state.tasks.start(&task_id);
    let reporter = Reporter::new(app.clone(), &task_id);
    let result = blocking(move || {
        let dir = manifest::resolve(&backup_root(&app)?, &backup_id)?;
        let result = restore::restore(
            Device::new(&*runner, &serial),
            &dir,
            &options,
            &task,
            &reporter,
        );
        reporter.finish(&result);
        result
    })
    .await;
    state.tasks.finish(&task_id);
    result
}

/// EasyADB backups that are on the phone, for the "copy to PC" prompt.
#[tauri::command]
#[specta::specta]
pub async fn list_phone_backups(
    app: AppHandle,
    state: State<'_, AppState>,
    serial: String,
) -> AppResult<Vec<phone::PhoneBackup>> {
    let runner = state.runner()?;
    blocking(move || {
        let root = backup_root(&app)?;
        Ok(phone::list(Device::new(&*runner, &serial), &root))
    })
    .await
}

/// System snapshot files (`system_*.json`) on the phone that are not on the PC yet.
#[tauri::command]
#[specta::specta]
pub async fn list_phone_system(
    app: AppHandle,
    state: State<'_, AppState>,
    serial: String,
) -> AppResult<Vec<String>> {
    let runner = state.runner()?;
    blocking(move || {
        let root = backup_root(&app)?;
        Ok(phone::list_system(Device::new(&*runner, &serial), &root))
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn pull_phone_backups(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
    serial: String,
    ids: Vec<String>,
    system: Vec<String>,
) -> AppResult<Vec<phone::PullOutcome>> {
    let runner = state.runner()?;
    let _hold = state.requests.hold(&serial)?;
    let task = state.tasks.start(&task_id);
    let reporter = Reporter::new(app.clone(), &task_id);
    let result = blocking(move || {
        let root = backup_root(&app)?;
        let result = phone::pull(
            Device::new(&*runner, &serial),
            &root,
            &ids,
            &system,
            &task,
            &reporter,
        );
        reporter.finish(&result);
        result
    })
    .await;
    state.tasks.finish(&task_id);
    result
}

/// Messages, call logs, folders and wallpapers on the PC, from `files.json` backups.
#[tauri::command]
#[specta::specta]
pub async fn list_file_sets(app: AppHandle) -> AppResult<Vec<fileset::FileSetSummary>> {
    blocking(move || Ok(fileset::list(&backup_root(&app)?))).await
}

/// Removes backups from the phone after checking that the PC holds the same, intact copy.
#[tauri::command]
#[specta::specta]
pub async fn delete_phone_backups(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
    serial: String,
    ids: Vec<String>,
) -> AppResult<Vec<phone::PullOutcome>> {
    let runner = state.runner()?;
    let _hold = state.requests.hold(&serial)?;
    let task = state.tasks.start(&task_id);
    let reporter = Reporter::new(app.clone(), &task_id);
    let result = blocking(move || {
        let root = backup_root(&app)?;
        let result = phone::delete_on_phone(
            Device::new(&*runner, &serial),
            &root,
            &ids,
            &task,
            &reporter,
        );
        reporter.finish(&result);
        result
    })
    .await;
    state.tasks.finish(&task_id);
    result
}

/// Copies a backup from the PC into the phone's backup folder, for EasyADB to restore.
#[tauri::command]
#[specta::specta]
pub async fn push_backup_to_phone(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
    serial: String,
    backup_id: String,
) -> AppResult<()> {
    let runner = state.runner()?;
    let _hold = state.requests.hold(&serial)?;
    let task = state.tasks.start(&task_id);
    let reporter = Reporter::new(app.clone(), &task_id);
    let result = blocking(move || {
        let root = backup_root(&app)?;
        let result = phone::push(
            Device::new(&*runner, &serial),
            &root,
            &backup_id,
            &task,
            &reporter,
        );
        reporter.finish(&result);
        result
    })
    .await;
    state.tasks.finish(&task_id);
    result
}

/// Streams folders of the phone's shared storage into one backup on the PC.
#[tauri::command]
#[specta::specta]
pub async fn start_folder_backup(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
    serial: String,
    names: Vec<String>,
) -> AppResult<String> {
    let runner = state.runner()?;
    let _hold = state.requests.hold(&serial)?;
    let task = state.tasks.start(&task_id);
    let board = Arc::new(phone_jobs::Board::new(names.clone()));
    let reporter = watching(Reporter::new(app.clone(), &task_id), &board);
    let result = blocking(move || {
        let root = backup_root(&app)?;
        let device = Device::new(&*runner, &serial);
        let pc = this_pc(&app);
        let snapshot = create::snapshot(device);
        let has_root = device::check_root(device);
        let backup =
            || folders::stream(device, &root, &names, &snapshot, has_root, &task, &reporter);
        let (result, from_phone) =
            phone_jobs::watched(device, &pc, &board, &[], &task, backup, Result::is_ok);
        let result = result.map_err(|err| {
            if err.code == ErrorCode::Cancelled {
                cancelled_by(from_phone)
            } else {
                err
            }
        });
        reporter.finish(&result);
        result
    })
    .await;
    state.tasks.finish(&task_id);
    result
}

#[tauri::command]
#[specta::specta]
pub async fn delete_backup(app: AppHandle, backup_id: String) -> AppResult<()> {
    blocking(move || {
        let root = backup_root(&app)?;
        let dir = manifest::resolve(&root, &backup_id)?;
        std::fs::remove_dir_all(&dir)?;
        manifest::prune(&root, &dir);
        Ok(())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn export_backup(app: AppHandle, backup_id: String, dest: String) -> AppResult<()> {
    blocking(move || {
        let dir = manifest::resolve(&backup_root(&app)?, &backup_id)?;
        archive::export(&dir, std::path::Path::new(&dest))
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn import_backup(app: AppHandle, src: String) -> AppResult<String> {
    blocking(move || {
        let root = backup_root(&app)?;
        let dir = archive::import(std::path::Path::new(&src), &root)?;
        Ok(manifest::id_of(&root, &dir))
    })
    .await
}
