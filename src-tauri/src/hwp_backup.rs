//! Backups that hwp edit mode takes of a document before its first save over it in a session:
//! `app_data_dir/hwp-backups/<key>/<stem>.<yyyyMMdd-HHmmss>.<ext>`. The key is the first 16 hex
//! digits of the SHA-256 of the document's path, made by the front end, so two documents of the
//! same name in different folders keep apart. std only.

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use tauri::Manager;

/// Backups kept per document.
pub const KEEP: usize = 5;
/// Backups older than this go when the app starts.
pub const MAX_AGE: Duration = Duration::from_secs(30 * 24 * 60 * 60);

pub fn backup_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map(|dir| dir.join("hwp-backups")).map_err(|e| e.to_string())
}

/// 16 lowercase hex digits: the only folder names under the backup root.
pub fn valid_backup_key(key: &str) -> bool {
    key.len() == 16 && key.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// The `yyyyMMdd-HHmmss` part of `<stem>.<yyyyMMdd-HHmmss>.<hwp|hwpx>`, when `name` is a backup name.
fn backup_time(name: &str) -> Option<&str> {
    if name.len() > 255 || name.chars().any(|c| matches!(c, '/' | '\\' | ':') || c.is_control()) {
        return None;
    }
    let rest = name.strip_suffix(".hwpx").or_else(|| name.strip_suffix(".hwp"))?;
    let (stem, time) = rest.rsplit_once('.')?;
    let digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    let (date, clock) = time.split_once('-')?;
    (!stem.is_empty() && date.len() == 8 && clock.len() == 6 && digits(date) && digits(clock)).then_some(time)
}

pub fn valid_backup_name(name: &str) -> bool {
    backup_time(name).is_some()
}

/// Deletes the backups of `dir` past the newest `keep`, newest by the time in their names. The
/// backup just `written` stays and counts as one of them, even when the clock went back since the
/// others. Other files and anything that cannot be deleted stay. Returns how many went.
fn trim(dir: &Path, keep: usize, written: Option<&str>) -> usize {
    let Ok(entries) = fs::read_dir(dir) else { return 0 };
    let mut backups: Vec<(String, String)> = entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|name| Some(name.as_str()) != written)
        .filter_map(|name| Some((backup_time(&name)?.to_owned(), name)))
        .collect();
    backups.sort_unstable_by(|a, b| b.cmp(a));
    let room = keep.saturating_sub(usize::from(written.is_some()));
    backups.iter().skip(room).filter(|(_, name)| fs::remove_file(dir.join(name)).is_ok()).count()
}

/// Writes a new backup `dir/name`, never over a file that is there, and keeps the newest `keep`.
pub fn write_backup(dir: &Path, name: &str, data: &[u8], keep: usize) -> io::Result<PathBuf> {
    if !valid_backup_name(name) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, format!("not a backup name: {name}")));
    }
    fs::create_dir_all(dir)?;
    let path = dir.join(name);
    let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&path)?;
    if let Err(e) = file.write_all(data).and_then(|()| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&path);
        return Err(e);
    }
    drop(file);
    trim(dir, keep, Some(name));
    Ok(path)
}

/// Deletes backups last written more than `max_age` before `now`, those past the newest `keep` of a
/// folder, and folders left empty. Only key-named folders and backup-named files are touched, and
/// links are not followed. Returns how many files went; a file that cannot go is left.
pub fn prune_backups(root: &Path, now: SystemTime, keep: usize, max_age: Duration) -> io::Result<usize> {
    let entries = match fs::read_dir(root) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(0),
        Err(e) => return Err(e),
    };
    let mut removed = 0;
    for entry in entries.flatten() {
        let is_dir = entry.file_type().is_ok_and(|t| t.is_dir());
        if !is_dir || !entry.file_name().to_str().is_some_and(valid_backup_key) {
            continue;
        }
        let dir = entry.path();
        if let Ok(files) = fs::read_dir(&dir) {
            for file in files.flatten() {
                let backup = file.file_type().is_ok_and(|t| t.is_file())
                    && file.file_name().to_str().is_some_and(valid_backup_name);
                // A time ahead of `now` is no age: such a file stays.
                let old = || {
                    file.metadata()
                        .and_then(|m| m.modified())
                        .is_ok_and(|t| now.duration_since(t).is_ok_and(|age| age > max_age))
                };
                if backup && old() && fs::remove_file(file.path()).is_ok() {
                    removed += 1;
                }
            }
        }
        removed += trim(&dir, keep, None);
        // Fails, and leaves the folder, unless it is empty.
        let _ = fs::remove_dir(&dir);
    }
    Ok(removed)
}

fn path_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// A backup header decoded the way `x-va-path` is, with errors that name `name` instead.
fn backup_header(name: &str, value: Option<&[u8]>) -> Result<String, String> {
    super::decode_path_header(value).map_err(|e| e.replace("x-va-path", name))
}

/// Backs a document up before edit mode first writes over it. The body is the document's bytes;
/// the `x-va-backup-key` and `x-va-backup-name` headers are percent-encoded like `x-va-path`.
#[tauri::command]
pub async fn hwp_backup(app: tauri::AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let header = |name: &str| backup_header(name, request.headers().get(name).map(|v| v.as_bytes()));
    let key = header("x-va-backup-key")?;
    let name = header("x-va-backup-name")?;
    if !valid_backup_key(&key) {
        return Err("백업 폴더 이름이 올바르지 않습니다".into());
    }
    if !valid_backup_name(&name) {
        return Err("백업 파일 이름이 올바르지 않습니다".into());
    }
    let data = match request.body() {
        tauri::ipc::InvokeBody::Raw(data) => data.to_vec(),
        tauri::ipc::InvokeBody::Json(_) => return Err("raw bytes required".into()),
    };
    let dir = backup_root(&app)?.join(key);
    tauri::async_runtime::spawn_blocking(move || {
        write_backup(&dir, &name, &data, KEEP)
            .map(|path| path_string(&path))
            .map_err(|e| format!("{}: {e}", path_string(&dir.join(&name))))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The folder to show for a document's backups: its own when it has one, else the backup root.
#[tauri::command]
pub fn hwp_backup_dir(app: tauri::AppHandle, key: String) -> Result<String, String> {
    if !valid_backup_key(&key) {
        return Err("백업 폴더 이름이 올바르지 않습니다".into());
    }
    let root = backup_root(&app)?;
    let dir = root.join(key);
    if dir.is_dir() {
        return Ok(path_string(&dir));
    }
    fs::create_dir_all(&root).map_err(|e| format!("{}: {e}", path_string(&root)))?;
    Ok(path_string(&root))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    /// A fresh folder of the OS temp folder for one test.
    fn temp(label: &str) -> PathBuf {
        static SEQ: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!(
            "va-hwp-backup-{label}-{}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> =
            fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        names
    }

    #[test]
    fn hwp_backup_header_errors_name_the_header() {
        for value in [None, Some(&b""[..]), Some(&b"%FF"[..])] {
            let error = backup_header("x-va-backup-name", value).unwrap_err();
            assert!(error.contains("x-va-backup-name"), "{error}");
            assert!(!error.contains("x-va-path"), "{error}");
        }
        assert_eq!(backup_header("x-va-backup-name", Some(&b"%EB%B3%B4.hwp"[..])).unwrap(), "보.hwp");
    }

    #[test]
    fn hwp_backup_keys_are_16_lowercase_hex_digits() {
        assert!(valid_backup_key("0123456789abcdef"));
        assert!(!valid_backup_key("0123456789ABCDEF"));
        assert!(!valid_backup_key("0123456789abcde"));
        assert!(!valid_backup_key("0123456789abcdef0"));
        assert!(!valid_backup_key("0123456789abcdeg"));
        assert!(!valid_backup_key("../456789abcdef0"));
        assert!(!valid_backup_key(""));
    }

    #[test]
    fn hwp_backup_names_are_a_document_name_a_time_and_an_hwp_extension() {
        assert!(valid_backup_name("보고서.20261203-090507.hwpx"));
        assert!(valid_backup_name("report.v2.20260131-235959.hwp"));
        for bad in [
            "a/b.20261203-090507.hwp",
            "a\\b.20261203-090507.hwp",
            "C:x.20261203-090507.hwp",
            "a\u{1}.20261203-090507.hwp",
            "a.2026120-090507.hwp",
            "a.20261203-090507.doc",
            ".20261203-090507.hwp",
            "a.20261203_090507.hwp",
            "a.20261203-0905071.hwp",
            "a.20261203-090507.HWP",
            "a.hwp",
        ] {
            assert!(!valid_backup_name(bad), "{bad}");
        }
        // 255 bytes at most: 90 three-byte characters and the 20-byte tail are over.
        assert!(!valid_backup_name(&format!("{}.20261203-090507.hwp", "가".repeat(90))));
        assert!(valid_backup_name(&format!("{}.20261203-090507.hwp", "가".repeat(78))));
    }

    #[test]
    fn hwp_backup_folders_keep_the_newest_five_and_never_replace_one() {
        let dir = temp("keep");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("notes.txt"), b"mine").unwrap();
        for second in 0..7u8 {
            let path = write_backup(&dir, &format!("보고서.20261203-0905{second:02}.hwpx"), &[second], KEEP).unwrap();
            assert_eq!(path, dir.join(format!("보고서.20261203-0905{second:02}.hwpx")));
            assert_eq!(fs::read(&path).unwrap(), [second]);
        }
        let mut kept: Vec<String> = (2..7).map(|s| format!("보고서.20261203-0905{s:02}.hwpx")).collect();
        kept.push("notes.txt".into());
        kept.sort();
        assert_eq!(names(&dir), kept);

        let again = write_backup(&dir, "보고서.20261203-090506.hwpx", b"x", KEEP).unwrap_err();
        assert_eq!(again.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read(dir.join("보고서.20261203-090506.hwpx")).unwrap(), [6]);

        let bad = write_backup(&dir, "../보고서.20261203-090508.hwpx", b"x", KEEP).unwrap_err();
        assert_eq!(bad.kind(), io::ErrorKind::InvalidInput);
        assert_eq!(names(&dir), kept);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn hwp_backup_a_backup_written_with_an_earlier_clock_is_still_kept() {
        let dir = temp("clock");
        for day in 1..=5 {
            write_backup(&dir, &format!("a.202612{day:02}-000000.hwp"), b"x", KEEP).unwrap();
        }
        write_backup(&dir, "a.20261101-000000.hwp", b"x", KEEP).unwrap();
        assert_eq!(names(&dir), [
            "a.20261101-000000.hwp",
            "a.20261202-000000.hwp",
            "a.20261203-000000.hwp",
            "a.20261204-000000.hwp",
            "a.20261205-000000.hwp",
        ]);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn hwp_backup_pruning_removes_month_old_backups_and_empty_folders() {
        let root = temp("prune");
        let now = SystemTime::now();
        let day = Duration::from_secs(24 * 60 * 60);
        let make = |dir: &Path, name: &str, age: Duration| {
            fs::create_dir_all(dir).unwrap();
            let file = fs::File::create(dir.join(name)).unwrap();
            file.set_modified(now - age).unwrap();
        };
        let emptied = root.join("0123456789abcdef");
        make(&emptied, "a.20261101-000000.hwp", 31 * day);
        let kept = root.join("fedcba9876543210");
        make(&kept, "b.20261101-000000.hwp", 31 * day);
        make(&kept, "b.20261205-000000.hwp", day);
        make(&kept, "notes.txt", 31 * day);
        let full = root.join("00000000000000ff");
        for d in 1..=6 {
            make(&full, &format!("c.202612{d:02}-000000.hwpx"), day);
        }
        let other = root.join("not-a-backup-key");
        make(&other, "d.20261101-000000.hwp", 31 * day);

        assert_eq!(prune_backups(&root, now, KEEP, 30 * day).unwrap(), 3);
        assert!(!emptied.exists());
        assert_eq!(names(&kept), ["b.20261205-000000.hwp", "notes.txt"]);
        assert_eq!(names(&full), (2..=6).map(|d| format!("c.202612{d:02}-000000.hwpx")).collect::<Vec<_>>());
        assert!(other.join("d.20261101-000000.hwp").exists());

        assert_eq!(prune_backups(&root.join("missing"), now, KEEP, 30 * day).unwrap(), 0);
        fs::remove_dir_all(&root).unwrap();
    }
}
