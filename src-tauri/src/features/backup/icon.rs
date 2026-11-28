//! The launcher icon of an app, taken from its APK, so that a backup shows it without the phone.

use std::fs::File;
use std::io::Read;
use std::path::Path;

/// The icon as it is saved next to the manifest of a backup.
pub const FILE: &str = "icon.png";

/// The largest PNG launcher icon in the APK. Adaptive icons are XML and give nothing; those
/// backups show no icon.
pub fn from_apk(apk: &Path) -> Option<Vec<u8>> {
    let mut archive = zip::ZipArchive::new(File::open(apk).ok()?).ok()?;
    let mut best: Option<(u64, usize)> = None;
    for index in 0..archive.len() {
        let Ok(entry) = archive.by_index(index) else {
            continue;
        };
        let name = entry.name();
        let launcher = name.starts_with("res/")
            && name.ends_with(".png")
            && name
                .rsplit('/')
                .next()
                .is_some_and(|file| file.starts_with("ic_launcher"));
        if !launcher {
            continue;
        }
        let size = entry.size();
        let larger = match best {
            Some((known, _)) => size > known,
            None => true,
        };
        if larger {
            best = Some((size, index));
        }
    }
    let (_, index) = best?;
    let mut entry = archive.by_index(index).ok()?;
    let mut bytes = Vec::new();
    entry.read_to_end(&mut bytes).ok()?;
    Some(bytes)
}
