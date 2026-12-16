pub mod install;
use std::{
    collections::HashMap,
    env,
    fs::{self, File},
    io::{Read, Seek, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};
use tauri::{Manager, WebviewWindow, ipc::Response};
use tauri_plugin_dialog::DialogExt;

const SOURCE: usize = 1 << 20;
const OUTPUT: u64 = 100 << 20;
const EXE: &str = if cfg!(windows) {
    "sculta.exe"
} else {
    "sculta"
};

#[derive(Default)]
struct Queue {
    revision: AtomicU64,
    worker: Mutex<()>,
    stats: Mutex<Option<(u64, Statistics)>>,
}
#[derive(Default)]
pub struct Jobs(Mutex<HashMap<String, Arc<Queue>>>);
impl Jobs {
    fn queue(&self, owner: &str) -> Arc<Queue> {
        self.0
            .lock()
            .unwrap()
            .entry(owner.to_owned())
            .or_default()
            .clone()
    }
    pub fn close(&self, owner: &str) {
        if let Some(q) = self.0.lock().unwrap().remove(owner) {
            q.revision.store(u64::MAX, Ordering::SeqCst);
        }
    }
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn find(config: &Path) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(value) = fs::read_to_string(config) {
        candidates.push(PathBuf::from(value));
    }
    if let Some(local) = env::var_os("LOCALAPPDATA") {
        candidates.push(PathBuf::from(local).join("sculta/bin").join(EXE));
    }
    if let Some(home) = env::var_os("HOME") {
        for dir in [".local/bin", ".cargo/bin", ".sculta/bin"] {
            candidates.push(PathBuf::from(&home).join(dir).join(EXE));
        }
    }
    if let Some(paths) = env::var_os("PATH") {
        candidates.extend(env::split_paths(&paths).map(|p| p.join(EXE)));
    }
    candidates
        .into_iter()
        .find(|p| p.is_absolute() && p.is_file() && p.file_name() == Some(EXE.as_ref()))
}

// No shell, no inherited stdin, no pipe backpressure. Only fixed output names in a private directory.
fn run(
    exe: &Path,
    args: &[&str],
    dir: &Path,
    input: &str,
    timeout: u64,
    cancel: &dyn Fn() -> bool,
) -> Result<String, String> {
    let mut stdin = tempfile::tempfile().map_err(err)?;
    stdin.write_all(input.as_bytes()).map_err(err)?;
    stdin.rewind().map_err(err)?;
    let mut cmd = Command::new(exe);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let log = dir.join("result");
    let mut child = cmd
        .current_dir(dir)
        .args(args)
        .stdin(stdin)
        .stdout(File::create(&log).map_err(err)?)
        .stderr(Stdio::null())
        .spawn()
        .map_err(err)?;
    let start = Instant::now();
    let status = loop {
        let failure = if cancel() {
            Some("작업 취소".into())
        } else if start.elapsed() >= Duration::from_secs(timeout) {
            Some("Sculta 실행 시간 초과".into())
        } else {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => None,
                Err(e) => Some(err(e)),
            }
        };
        if let Some(e) = failure {
            let _ = child.kill();
            let _ = child.wait();
            return Err(e);
        }
        std::thread::sleep(Duration::from_millis(15));
    };
    let mut bytes = Vec::new();
    File::open(log)
        .map_err(err)?
        .take(if status.success() { 8 << 20 } else { 65536 })
        .read_to_end(&mut bytes)
        .map_err(err)?;
    let text = String::from_utf8_lossy(&bytes).into_owned();
    if !status.success() {
        return Err(serde_json::from_str::<serde_json::Value>(&text)
            .ok()
            .and_then(|v| {
                v["error"]
                    .as_str()
                    .map(|s| s.split("; accepted:").next().unwrap_or(s).to_owned())
            })
            .unwrap_or_else(|| format!("Sculta 실행 실패 ({status})")));
    }
    Ok(text)
}

#[tauri::command]
pub async fn sculta_detect(
    window: WebviewWindow,
    pick: bool,
    retry: bool,
) -> Result<Option<String>, String> {
    let paths = install::Paths::new(window.app_handle())?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = if pick {
            let Some(file) = window.dialog().file().set_title(EXE).blocking_pick_file() else {
                return Ok(None);
            };
            let path = file.into_path().map_err(err)?;
            if !path.is_absolute() || path.file_name() != Some(EXE.as_ref()) {
                return Err(format!("{EXE} 파일을 선택하세요."));
            }
            path
        } else {
            paths.prepare(retry)?
        };
        let dir = tempfile::tempdir().map_err(err)?;
        let version = run(&path, &["--version"], dir.path(), "", 3, &|| false)?;
        if !version.starts_with("sculta ") {
            return Err("Sculta 실행 파일을 확인하세요.".into());
        }
        if pick {
            let config = paths.config;
            fs::create_dir_all(config.parent().unwrap()).map_err(err)?;
            fs::write(config, path.to_str().ok_or("경로 인코딩 오류")?).map_err(err)?;
        }
        Ok(Some(format!("{} · {}", version.trim(), path.display())))
    })
    .await
    .map_err(err)?
}

#[derive(Debug, Clone, serde::Deserialize, serde::Serialize)]
pub struct Metrics {
    volume: Option<f64>,
    surface_area: Option<f64>,
    watertight: Option<bool>,
    verts: Option<u64>,
    tris: Option<u64>,
}

type Statistics = HashMap<String, Metrics>;

#[derive(serde::Deserialize)]
struct Report {
    parts: Statistics,
}

#[tauri::command]
pub fn sculta_statistics(window: WebviewWindow, revision: u64) -> Option<Statistics> {
    let queue = window.state::<Jobs>().queue(window.label());
    let stats = queue.stats.lock().ok()?;
    stats.as_ref().filter(|(id, _)| *id == revision).map(|(_, parts)| parts.clone())
}

#[tauri::command]
pub async fn sculta_view_state(
    window: WebviewWindow,
    key: String,
    action: String,
    data: Option<String>,
) -> Result<Option<String>, String> {
    if key.len() != 64 || !key.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("잘못된 상태 키입니다.".into());
    }
    let dir = window.app_handle().path().app_local_data_dir().map_err(err)?.join("sculta-views");
    tauri::async_runtime::spawn_blocking(move || {
        let path = dir.join(format!("{key}.json"));
        const LIMIT: usize = 4 << 20;
        match action.as_str() {
            "save" => {
                let text = data.filter(|d| d.len() <= LIMIT).ok_or("상태 저장 한도를 초과했습니다.")?;
                fs::create_dir_all(&dir).map_err(err)?;
                let mut tmp = tempfile::NamedTempFile::new_in(&dir).map_err(err)?;
                tmp.write_all(text.as_bytes()).map_err(err)?;
                tmp.persist(path).map_err(err)?;
            }
            "load" if path.exists() => {
                let mut text = String::new();
                File::open(path).map_err(err)?.take(LIMIT as u64 + 1).read_to_string(&mut text).map_err(err)?;
                if text.len() > LIMIT { return Err("상태 파일이 너무 큽니다.".into()); }
                return Ok(Some(text));
            }
            "delete" if path.exists() => fs::remove_file(path).map_err(err)?,
            "load" | "delete" => {}
            _ => return Err("알 수 없는 작업입니다.".into()),
        }
        Ok(None)
    }).await.map_err(err)?
}

fn generate(
    path: &Path,
    code: &str,
    format: &str,
    timeout: u64,
    cancel: &dyn Fn() -> bool,
) -> Result<(Vec<u8>, Statistics), String> {
    if code.len() > SOURCE {
        return Err("코드가 1 MiB를 초과합니다.".into());
    }
    let file = match format {
        "glb" => "model.glb",
        "stl" => "model.stl",
        "step" => "model.step",
        _ => return Err("지원하지 않는 형식입니다.".into()),
    };
    let dir = tempfile::tempdir().map_err(err)?;
    let report = run(
        path,
        &[
            "eval", "--strict", "--scene", "--no-fs", "--json", "--out", file, "-",
        ],
        dir.path(),
        code,
        timeout,
        cancel,
    )?;
    let path = dir.path().join(file);
    let size = path.metadata().map_err(err)?.len();
    if size == 0 || size > OUTPUT {
        return Err("출력이 비어 있거나 100 MiB를 초과합니다.".into());
    }
    let data = fs::read(path).map_err(err)?;
    if format == "glb" && !data.starts_with(b"glTF") {
        return Err("잘못된 GLB 출력입니다.".into());
    }
    let parts = serde_json::from_str::<Report>(&report).map(|r| r.parts).unwrap_or_default();
    Ok((data, parts))
}

#[tauri::command]
pub fn sculta_cancel(window: WebviewWindow, revision: u64) {
    window
        .state::<Jobs>()
        .queue(window.label())
        .revision
        .fetch_max(revision, Ordering::SeqCst);
}

#[tauri::command]
pub async fn sculta_preview(
    window: WebviewWindow,
    code: String,
    revision: u64,
) -> Result<Response, String> {
    execute(window, code, "glb".into(), Some(revision)).await
}
#[tauri::command]
pub async fn sculta_export(
    window: WebviewWindow,
    code: String,
    format: String,
) -> Result<Response, String> {
    execute(window, code, format, None).await
}

async fn execute(
    window: WebviewWindow,
    code: String,
    format: String,
    revision: Option<u64>,
) -> Result<Response, String> {
    let paths = install::Paths::new(window.app_handle())?;
    let queue = window.state::<Jobs>().queue(window.label());
    if let Some(id) = revision {
        queue.revision.fetch_max(id, Ordering::SeqCst);
    }
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = queue.worker.lock().map_err(err)?;
        let cancel = || {
            let latest = queue.revision.load(Ordering::SeqCst);
            latest == u64::MAX || revision.is_some_and(|id| id != latest)
        };
        if cancel() {
            return Err("작업 취소".into());
        }
        let path = paths.existing().ok_or("Sculta CLI를 찾을 수 없습니다.")?;
        let (data, parts) = generate(
            &path,
            &code,
            &format,
            if revision.is_some() { 15 } else { 60 },
            &cancel,
        )?;
        if let Some(id) = revision {
            *queue.stats.lock().map_err(err)? = Some((id, parts));
        }
        Ok(Response::new(data))
    })
    .await
    .map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reject_before_launch() {
        let p = Path::new("missing");
        assert!(
            generate(p, "", "../bad", 1, &|| false)
                .unwrap_err()
                .contains("형식")
        );
        assert!(
            generate(p, &"a".repeat(SOURCE + 1), "glb", 1, &|| false)
                .unwrap_err()
                .contains("MiB")
        );
        let jobs = Jobs::default();
        let q = jobs.queue("a");
        jobs.close("a");
        assert_eq!(q.revision.load(Ordering::SeqCst), u64::MAX);
    }

    #[test]
    #[ignore = "requires SCULTA_TEST_EXE pointing to Sculta v0.4.7"]
    fn actual_cli() {
        let exe = PathBuf::from(env::var_os("SCULTA_TEST_EXE").unwrap());
        let code = "units(\"mm\")\nbase = box(120,80,10) | cut(cyl(15,20))\nsupport = box(10,10,50) | move(30,0,20)";
        for format in ["glb", "step", "stl"] {
            let (data, parts) = generate(&exe, code, format, 15, &|| false).unwrap();
            assert!(data.len() > 100);
            if format == "glb" {
                assert!(parts["base"].volume.is_some());
                let n = u32::from_le_bytes(data[12..16].try_into().unwrap()) as usize;
                let json: serde_json::Value = serde_json::from_slice(&data[20..20 + n]).unwrap();
                assert_eq!(json["nodes"].as_array().unwrap().len(), 2);
            }
        }
        assert!(
            generate(&exe, "a = load(\"x.glb\")", "glb", 15, &|| false)
                .unwrap_err()
                .contains("disabled")
        );
        assert!(
            generate(&exe, "a = bad()", "glb", 15, &|| false)
                .unwrap_err()
                .contains("line 1")
        );
        assert!(
            generate(&exe, code, "glb", 15, &|| true)
                .unwrap_err()
                .contains("취소")
        );
    }
}
