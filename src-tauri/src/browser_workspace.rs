use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    fs::{self, File},
    io::Read,
    path::Path,
    process::Stdio,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl};

pub const LABEL: &str = "browser-workspace";
const MAX_FRAME_BYTES: u64 = 2 * 1024 * 1024;
static CAPTURE: Mutex<()> = Mutex::new(());

pub fn forbidden_resource() -> tauri::http::Response<Vec<u8>> {
    let mut response = tauri::http::Response::new(Vec::new());
    *response.status_mut() = tauri::http::StatusCode::FORBIDDEN;
    response
}

#[derive(Deserialize)]
struct Bounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

fn web_url(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.host_str().is_some_and(|host| {
            !matches!(
                host.trim_end_matches('.'),
                "tauri.localhost"
                    | "ipc.localhost"
                    | "asset.localhost"
                    | "artifact.localhost"
                    | "genui.localhost"
            )
        })
}

fn view(app: &AppHandle, root: &Path, request: &Value) -> Result<Value, String> {
    let existing = app.get_webview(LABEL);
    if request["bounds"].is_null() {
        if let Some(webview) = existing {
            webview.close().map_err(|error| error.to_string())?;
        }
        return Ok(Value::Null);
    }
    let bounds: Bounds =
        serde_json::from_value(request["bounds"].clone()).map_err(|error| error.to_string())?;
    let position = LogicalPosition::new(bounds.x, bounds.y);
    let size = LogicalSize::new(bounds.width, bounds.height);
    let url = request["url"]
        .as_str()
        .map(|value| {
            Url::parse(value)
                .ok()
                .filter(web_url)
                .ok_or("请输入有效的 HTTP 或 HTTPS 网址。")
        })
        .transpose()?;
    if let Some(webview) = existing {
        webview
            .set_position(position)
            .and_then(|()| webview.set_size(size))
            .map_err(|error| error.to_string())?;
        if let Some(url) = url {
            webview.navigate(url).map_err(|error| error.to_string())?;
        }
    } else if let Some(url) = url {
        use tauri::webview::{NewWindowResponse, WebviewBuilder};
        let window = app.get_window("main").ok_or("找不到主窗口。")?;
        let builder = WebviewBuilder::new(LABEL, WebviewUrl::External(url))
            .data_directory(root.join("cache/browser-workspace"))
            .incognito(true)
            .disable_drag_drop_handler()
            .on_navigation(web_url)
            .on_new_window(|_, _| NewWindowResponse::Deny)
            .on_page_load(|webview, value| {
                if web_url(value.url()) {
                    let _ = webview.emit_to("main", "browser-workspace-url", value.url().as_str());
                }
            });
        window
            .add_child(builder, position, size)
            .map_err(|error| error.to_string())?;
    }
    Ok(Value::Null)
}

fn frame(root: &Path, request: &Value) -> Result<Value, String> {
    let tab = request["tab"]
        .as_u64()
        .filter(|id| *id > 0 && *id <= i32::MAX as u64)
        .ok_or("无效的浏览器标签页。")?;
    let Ok(_capture) = CAPTURE.try_lock() else {
        return Ok(Value::Null);
    };
    let directory = root.join("cache/community/temp");
    fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    let path = directory.join(format!("browse-frame-{}.jpg", uuid::Uuid::new_v4()));
    let result = (|| -> std::io::Result<Value> {
        let mut child = crate::browse::command(root)
            .args([
                "screenshot",
                "--tab",
                &tab.to_string(),
                "--format=jpeg",
                "--quality=62",
                "--output",
            ])
            .arg(crate::platform::external_path(&path))
            .env("OPENCODE_BROWSER_AUTOSTART", "0")
            .current_dir(crate::platform::external_path(root))
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?;
        let deadline = Instant::now() + Duration::from_secs(4);
        loop {
            match child.try_wait() {
                Ok(Some(status)) if status.success() => break,
                Ok(Some(_)) => return Ok(Value::Null),
                Ok(None) if Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(50))
                }
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Ok(Value::Null);
                }
            }
        }
        let mut bytes = Vec::new();
        File::open(&path)?
            .take(MAX_FRAME_BYTES + 1)
            .read_to_end(&mut bytes)?;
        if bytes.len() as u64 > MAX_FRAME_BYTES || !bytes.starts_with(&[0xff, 0xd8]) {
            return Ok(Value::Null);
        }
        Ok(json!(STANDARD.encode(bytes)))
    })();
    let _ = fs::remove_file(path);
    result.map_err(|error| error.to_string())
}

pub fn execute(app: &AppHandle, root: &Path, request: &Value) -> Result<Value, String> {
    if request["type"] == "browser.frame" {
        frame(root, request)
    } else {
        view(app, root, request)
    }
}
