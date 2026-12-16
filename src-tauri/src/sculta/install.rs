use super::{EXE, err, find};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{Cursor, Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::Manager;

const VERSION: &str = "0.4.7";
const LIMIT: u64 = 16 * 1024 * 1024;
#[cfg(windows)]
const PACKAGE: (&str, &str, &str) = (
    "sculta-windows-x86_64.zip",
    "e3219806d314595138a8cba5ab9cbee6c8dc3f2d212ceaa5bbff75808eb30eea",
    "9cba7fc88b806b938131be514e0370b28c3f49d01be3ac9f7ffba17a9acfed4f",
);
#[cfg(target_os = "linux")]
const PACKAGE: (&str, &str, &str) = (
    "sculta-linux-x86_64-musl.tar.gz",
    "6372c368ff2fd2c5525d400ef1746ea8765617c0c0f701809933027d6d107f29",
    "34f0cfbb95359c78fa35e7bf4b84ea00ee40f2796a068c8bb4d3a6394fe35330",
);

pub struct Paths {
    pub config: PathBuf,
    target: PathBuf,
}

impl Paths {
    pub fn new(app: &tauri::AppHandle) -> Result<Self, String> {
        Ok(Self {
            config: app
                .path()
                .app_config_dir()
                .map_err(err)?
                .join("sculta-path"),
            target: app
                .path()
                .app_local_data_dir()
                .map_err(err)?
                .join("engines/sculta")
                .join(VERSION)
                .join(EXE),
        })
    }

    // Only detect/startup may download. Preview and export never wait on the network.
    pub fn existing(&self) -> Option<PathBuf> {
        find(&self.config).or_else(|| valid(&self.target).then(|| self.target.clone()))
    }

    pub fn prepare(&self, retry: bool) -> Result<PathBuf, String> {
        static LAST_FAILURE: Mutex<Option<Instant>> = Mutex::new(None);
        if let Some(path) = find(&self.config) {
            return Ok(path);
        }
        if !cfg!(target_arch = "x86_64") {
            return Err("이 환경에서는 Sculta CLI를 직접 지정하세요.".into());
        }
        // Share one download across startup and all concurrently opened windows.
        let mut failure = LAST_FAILURE.lock().map_err(err)?;
        if let Some(path) = self.existing() {
            return Ok(path);
        }
        if !retry && failure.is_some_and(|t| t.elapsed() < Duration::from_secs(60)) {
            return Err("Sculta 자동 설치 실패 · F5로 다시 시도하세요.".into());
        }
        let result = install(&self.target, download);
        *failure = result.is_err().then(Instant::now);
        if let Some(path) = find(&self.config) {
            return Ok(path);
        }
        result
            .map(|_| self.target.clone())
            .map_err(|e| format!("Sculta 자동 설치 실패 · F5로 다시 시도하세요. ({e})"))
    }
}

pub fn start(app: &tauri::AppHandle) {
    if let Ok(paths) = Paths::new(app) {
        std::thread::spawn(move || {
            if let Err(e) = paths.prepare(false) {
                eprintln!("{e}");
            }
        });
    }
}

fn bounded(input: impl Read) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    input.take(LIMIT + 1).read_to_end(&mut bytes).map_err(err)?;
    if bytes.is_empty() || bytes.len() as u64 > LIMIT {
        return Err("설치 파일 크기 오류".into());
    }
    Ok(bytes)
}

fn matches(bytes: &[u8], sha: &str) -> bool {
    format!("{:x}", Sha256::digest(bytes)) == sha
}

fn valid(path: &Path) -> bool {
    let Ok(meta) = path.symlink_metadata() else {
        return false;
    };
    if !meta.is_file() || meta.len() > LIMIT {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o100 == 0 {
            return false;
        }
    }
    File::open(path)
        .map_err(err)
        .and_then(bounded)
        .is_ok_and(|b| matches(&b, PACKAGE.2))
}

fn download() -> Result<Vec<u8>, String> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    // Called only on a dedicated thread or spawn_blocking, never on the UI thread.
    tauri::async_runtime::block_on(fetch_release())
}

async fn fetch_release() -> Result<Vec<u8>, String> {
    let client = reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(45))
        .build()
        .map_err(err)?;
    let url = format!(
        "https://github.com/wrong-nebula/sculta/releases/download/v{VERSION}/{}",
        PACKAGE.0
    );
    let attempt = async || {
        let mut response = client.get(&url).send().await?.error_for_status()?;
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await? {
            if bytes.len() + chunk.len() > LIMIT as usize {
                return Ok::<_, reqwest::Error>(None);
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(Some(bytes))
    };
    let result = match attempt().await {
        Err(e) if e.status().is_none_or(|s| s.is_server_error()) => attempt().await,
        other => other,
    };
    result
        .map_err(|e| err(e.without_url()))?
        .ok_or_else(|| "설치 파일 크기 오류".into())
}

#[cfg(windows)]
fn extract(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).map_err(err)?;
    bounded(archive.by_name(EXE).map_err(err)?)
}

#[cfg(target_os = "linux")]
fn extract(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(Cursor::new(bytes)));
    for entry in archive.entries().map_err(err)? {
        let entry = entry.map_err(err)?;
        if entry.header().entry_type().is_file()
            && entry.path().map_err(err)?.as_ref() == Path::new(EXE)
        {
            return bounded(entry);
        }
    }
    Err("압축 파일에 sculta가 없습니다.".into())
}

fn install(target: &Path, fetch: impl FnOnce() -> Result<Vec<u8>, String>) -> Result<(), String> {
    let archive = fetch()?;
    if !matches(&archive, PACKAGE.1) {
        return Err("압축 파일 SHA-256 불일치".into());
    }
    let exe = extract(&archive)?;
    if !matches(&exe, PACKAGE.2) {
        return Err("실행 파일 SHA-256 불일치".into());
    }
    let dir = target.parent().ok_or("설치 경로 오류")?;
    fs::create_dir_all(dir).map_err(err)?;
    let mut temp = tempfile::NamedTempFile::new_in(dir).map_err(err)?;
    temp.write_all(&exe).map_err(err)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        temp.as_file()
            .set_permissions(fs::Permissions::from_mode(0o700))
            .map_err(err)?;
    }
    temp.as_file().sync_all().map_err(err)?;
    temp.persist(target).map_err(err)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reject_untrusted_download_without_replacing_any_file() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join(EXE);
        fs::write(&target, b"original").unwrap();
        assert!(!valid(&target));
        assert!(install(&target, || Err("offline".into())).is_err());
        assert!(
            install(&target, || Ok(b"wrong archive".to_vec()))
                .unwrap_err()
                .contains("SHA-256")
        );
        assert_eq!(fs::read(&target).unwrap(), b"original");
        assert!(bounded(std::io::repeat(1)).is_err());
    }

    #[test]
    fn explicit_cli_wins_without_network() {
        let root = tempfile::tempdir().unwrap();
        let paths = Paths {
            config: root.path().join("config"),
            target: root.path().join("managed").join(EXE),
        };
        let manual = root.path().join(EXE);
        fs::write(&manual, b"user").unwrap();
        fs::write(&paths.config, manual.to_str().unwrap()).unwrap();
        assert_eq!(paths.prepare(false).unwrap(), manual);
        assert_eq!(paths.existing().unwrap(), manual);
        assert!(!paths.target.exists());
    }

    #[test]
    #[ignore = "downloads the pinned release into a temporary folder"]
    fn official_download() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join(VERSION).join(EXE);
        install(&target, download).unwrap();
        assert!(valid(&target));
        let v = super::super::run(&target, &["--version"], root.path(), "", 3, &|| false).unwrap();
        assert_eq!(v.trim(), format!("sculta {VERSION}"));
    }
}
