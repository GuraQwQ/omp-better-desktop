use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    path::{Component, Path, PathBuf},
    process::Command,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

pub fn install_review(root: &Path) -> Result<PathBuf, String> {
    let _lock = crate::storage::storage_lock(root)?;
    let path = root.join("desktop-extensions/genui-review/index.ts");
    let source = include_bytes!("../../extensions/desktop-genui-review/index.ts");
    if !fs::read(&path).is_ok_and(|bytes| bytes == source.as_slice()) {
        crate::storage::atomic_write(&path, source)?;
    }
    Ok(path)
}

pub fn review_control(frame: &Value) -> Option<(String, bool)> {
    if frame["type"] != "prompt" {
        return None;
    }
    let message = frame["message"]
        .as_str()?
        .strip_prefix("/omp-desktop-genui-review ")?;
    let value: Value = serde_json::from_str(message).ok()?;
    let id = value["id"].as_str()?;
    uuid::Uuid::parse_str(id).ok()?;
    let cancel = value["cancel"] == true;
    (cancel
        || value["prompt"]
            .as_str()
            .is_some_and(|prompt| !prompt.is_empty() && prompt.encode_utf16().count() <= 4096))
    .then(|| (id.to_owned(), cancel))
}

pub fn review_finish(event: &Value) -> Option<String> {
    if event["type"] != "extension_ui_request"
        || event["method"] != "setStatus"
        || event["statusKey"] != "desktop:genui-review"
    {
        return None;
    }
    let payload: Value = serde_json::from_str(event["statusText"].as_str()?).ok()?;
    payload["id"].as_str().map(str::to_owned)
}

struct HtmlDocument {
    html: String,
    csp: String,
    created: Instant,
}
fn documents() -> &'static Mutex<HashMap<String, HtmlDocument>> {
    static DOCUMENTS: OnceLock<Mutex<HashMap<String, HtmlDocument>>> = OnceLock::new();
    DOCUMENTS.get_or_init(|| Mutex::new(HashMap::new()))
}
fn assets() -> &'static Mutex<HashMap<String, (String, String)>> {
    static ASSETS: OnceLock<Mutex<HashMap<String, (String, String)>>> = OnceLock::new();
    ASSETS.get_or_init(|| Mutex::new(HashMap::new()))
}
fn publish_asset(request: &Value) -> Result<Value, String> {
    let name = text(request, "name")?;
    if name.is_empty()
        || name.len() > 64
        || !name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_'))
    {
        return Err("无效的资产名称。".into());
    }
    let content_type = text(request, "contentType")?;
    tauri::http::HeaderValue::from_str(content_type).map_err(|error| error.to_string())?;
    let body = text(request, "body")?;
    let mut store = assets().lock().map_err(|error| error.to_string())?;
    if !store.contains_key(name) && store.len() >= 16 {
        return Err("资产数量已达上限。".into());
    }
    store.insert(name.into(), (content_type.into(), body.into()));
    Ok(json!({"name": name}))
}
pub fn asset_response(name: &str) -> tauri::http::Response<Vec<u8>> {
    let found = assets()
        .lock()
        .ok()
        .and_then(|store| store.get(name).cloned());
    match found {
        Some((content_type, body)) => tauri::http::Response::builder()
            .status(200)
            .header("Content-Type", content_type)
            .header("Content-Security-Policy", "default-src 'none'")
            .header("X-Content-Type-Options", "nosniff")
            .header("Cache-Control", "private, max-age=3600")
            .body(body.into_bytes())
            .unwrap(),
        None => tauri::http::Response::builder()
            .status(404)
            .body(Vec::new())
            .unwrap(),
    }
}
fn publish_document(request: &Value) -> Result<Value, String> {
    let csp = text(request, "csp")?;
    tauri::http::HeaderValue::from_str(csp).map_err(|error| error.to_string())?;
    let mut documents = documents().lock().map_err(|error| error.to_string())?;
    documents.retain(|_, document| document.created.elapsed() < Duration::from_secs(600));
    let token = uuid::Uuid::new_v4().to_string();
    documents.insert(
        token.clone(),
        HtmlDocument {
            html: text(request, "html")?.into(),
            csp: csp.into(),
            created: Instant::now(),
        },
    );
    while documents.len() > 128
        || documents.len() > 1
            && documents
                .values()
                .map(|document| document.html.len())
                .sum::<usize>()
                > 16 * 1024 * 1024
    {
        if let Some(oldest) = documents
            .iter()
            .filter(|(id, _)| **id != token)
            .min_by_key(|(_, document)| document.created)
            .map(|(id, _)| id.clone())
        {
            documents.remove(&oldest);
        } else {
            break;
        }
    }
    Ok(json!({"token":token}))
}

pub fn document_response(request: tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    let token = request.uri().path().strip_prefix('/');
    let document = documents().lock().ok().and_then(|mut documents| {
        documents.retain(|_, document| document.created.elapsed() < Duration::from_secs(600));
        token
            .and_then(|token| documents.get(token))
            .map(|document| (document.html.clone(), document.csp.clone()))
    });
    let (status,html,csp) = document.map_or_else(|| (404,"<!doctype html><html lang=\"zh\"><meta charset=\"utf-8\"><p>界面文档已更新，请重新渲染。</p></html>".into(),"default-src 'none'; style-src 'unsafe-inline'".into()), |(html,csp)| (200,html,csp));
    tauri::http::Response::builder()
        .status(status)
        .header("Content-Type", "text/html; charset=utf-8")
        .header("Content-Security-Policy", csp)
        .header("Cache-Control", "no-store")
        .body(html.into_bytes())
        .unwrap()
}

fn text<'a>(value: &'a Value, key: &str) -> Result<&'a str, String> {
    value[key].as_str().ok_or_else(|| format!("缺少 {key}"))
}

fn preferences(root: &Path) -> Result<Value, String> {
    let path = root.join("desktop.json");
    if !path.exists() {
        return Ok(Value::Null);
    }
    let config: Value = serde_json::from_slice(&fs::read(path).map_err(|error| error.to_string())?)
        .map_err(|error| error.to_string())?;
    Ok(config["preferences"]["generativeUI"].clone())
}

fn database(root: &Path) -> Result<Connection, String> {
    fs::create_dir_all(root).map_err(|error| error.to_string())?;
    let mut connection =
        Connection::open(root.join("genui.sqlite")).map_err(|error| error.to_string())?;
    connection
        .busy_timeout(Duration::from_secs(5))
        .map_err(|error| error.to_string())?;
    let version: u32 = connection
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|error| error.to_string())?;
    if version == 1 {
        return Ok(connection);
    }
    if version > 1 {
        return Err("生成式 UI 数据格式较新，请更新应用后读取。".into());
    }
    let transaction = connection
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|error| error.to_string())?;
    // 等待初始化锁后复读版本，避免重复初始化或覆盖较新的格式。
    let version: u32 = transaction
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|error| error.to_string())?;
    if version > 1 {
        return Err("生成式 UI 数据格式较新，请更新应用后读取。".into());
    }
    if version == 0 {
        transaction.execute_batch("CREATE TABLE IF NOT EXISTS documents (id TEXT PRIMARY KEY, body TEXT NOT NULL, revision TEXT NOT NULL); PRAGMA user_version=1;").map_err(|error| error.to_string())?;
    }
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(connection)
}

fn read(connection: &Connection, id: &str) -> Result<Option<Value>, String> {
    let body: Option<String> = connection
        .query_row("SELECT body FROM documents WHERE id=?1", [id], |row| {
            row.get(0)
        })
        .optional()
        .map_err(|error| error.to_string())?;
    body.map(|body| serde_json::from_str(&body).map_err(|error| error.to_string()))
        .transpose()
}

fn safe_relative(value: &str) -> Result<PathBuf, String> {
    let trimmed = value.trim().replace('\\', "/");
    let path = Path::new(&trimmed);
    if trimmed.is_empty()
        || path
            .components()
            .any(|part| !matches!(part, Component::Normal(_) | Component::CurDir))
    {
        return Err("请选择工作区内的相对路径。".into());
    }
    Ok(path.to_path_buf())
}

fn resolve_workspace_write_target(cwd: &Path, relative: &str) -> Result<PathBuf, String> {
    let base = cwd.canonicalize().map_err(|error| error.to_string())?;
    let rel = safe_relative(relative)?;
    let target = base.join(&rel);
    if target.exists() {
        let canonical = target.canonicalize().map_err(|error| error.to_string())?;
        if !canonical.starts_with(&base) || canonical.is_dir() {
            return Err("请选择工作区内的文件路径。".into());
        }
        return Ok(canonical);
    }
    let mut ancestor = target.parent().ok_or("文件路径无效。")?;
    while !ancestor.exists() {
        ancestor = ancestor.parent().ok_or("文件路径无效。")?;
    }
    let canonical_ancestor = ancestor.canonicalize().map_err(|error| error.to_string())?;
    if !canonical_ancestor.starts_with(&base) {
        return Err("请选择工作区内的文件路径。".into());
    }
    let tail = target
        .strip_prefix(ancestor)
        .map_err(|error| error.to_string())?;
    Ok(canonical_ancestor.join(tail))
}

fn workspace_tree(cwd: &Path, args: &Value) -> Result<Value, String> {
    let base = cwd.canonicalize().map_err(|error| error.to_string())?;
    let sub = args["path"].as_str().unwrap_or("").trim();
    let dir = if sub.is_empty() || sub == "." {
        base.clone()
    } else {
        let joined = base
            .join(safe_relative(sub)?)
            .canonicalize()
            .map_err(|error| error.to_string())?;
        if !joined.starts_with(&base) || !joined.is_dir() {
            return Err("请选择工作区内的目录。".into());
        }
        joined
    };
    let mut entries = Vec::new();
    let mut truncated = false;
    let read_dir = fs::read_dir(&dir).map_err(|error| error.to_string())?;
    for entry in read_dir {
        let Ok(entry) = entry else { continue };
        let name = entry.file_name().to_string_lossy().into_owned();
        if name == ".git" {
            continue;
        }
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        let is_dir = file_type.is_dir();
        if !is_dir && !file_type.is_file() {
            continue;
        }
        let rel = entry
            .path()
            .strip_prefix(&base)
            .map(|path| path.to_string_lossy().replace('\\', "/"))
            .unwrap_or_else(|_| name.clone());
        let size = if is_dir {
            0
        } else {
            entry.metadata().map(|meta| meta.len()).unwrap_or(0)
        };
        entries.push((is_dir, name, rel, size));
    }
    entries.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| a.1.to_lowercase().cmp(&b.1.to_lowercase()))
    });
    if entries.len() > 500 {
        entries.truncate(500);
        truncated = true;
    }
    let items: Vec<Value> = entries
        .into_iter()
        .map(|(is_dir, name, path, size)| {
            json!({
                "name": name,
                "path": path,
                "kind": if is_dir { "dir" } else { "file" },
                "size": size
            })
        })
        .collect();
    let current = dir
        .strip_prefix(&base)
        .map(|path| path.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();
    Ok(json!({"path": current, "items": items, "truncated": truncated}))
}

fn workspace_status(cwd: &Path) -> Result<Value, String> {
    let mut status = crate::workspace_tools::execute(cwd, &json!({"type":"git.status"}))?;
    let branch = crate::platform::hidden(
        Command::new("git")
            .args(["rev-parse", "--abbrev-ref", "HEAD"])
            .env("LC_ALL", "C")
            .current_dir(cwd),
    )
    .output()
    .ok()
    .filter(|output| output.status.success())
    .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_owned())
    .filter(|name| !name.is_empty());
    status["branch"] = json!(branch);
    Ok(status)
}

fn write_workspace_file(cwd: &Path, request: &Value, config: &Value) -> Result<Value, String> {
    if config["features"]["hostCalls"].as_bool() == Some(false) {
        return Err("宿主能力已关闭。".into());
    }
    let allowed = config["capabilities"].as_array().is_some_and(|names| {
        names
            .iter()
            .any(|value| value.as_str() == Some("workspace.write_file"))
    });
    if !allowed {
        return Err("受控写入项目文件能力未开启。".into());
    }
    let relative = text(request, "path")?;
    let content = text(request, "content")?;
    if content.contains('\0') {
        return Err("二进制内容不能作为文本写入。".into());
    }
    if content.len() > 4 * 1024 * 1024 {
        return Err("单次写入内容不能超过 4 MiB。".into());
    }
    let target = resolve_workspace_write_target(cwd, relative)?;
    let existed = target.exists();
    if existed {
        let original = fs::read(&target).map_err(|error| error.to_string())?;
        let current_revision = format!("{:x}", Sha256::digest(&original));
        if let Some(base) = request["baseRevision"].as_str()
            && current_revision != base
        {
            return Err("目标文件在确认期间已被修改，请重新检查差异。".into());
        }
    }
    crate::storage::atomic_write(&target, content.as_bytes())?;
    let revision = format!("{:x}", Sha256::digest(content.as_bytes()));
    Ok(json!({
        "path": relative.replace('\\', "/"),
        "created": !existed,
        "bytes": content.len(),
        "revision": revision
    }))
}

fn export_artifact(root: &Path, request: &Value) -> Result<Value, String> {
    let cwd = Path::new(text(request, "cwd")?)
        .canonicalize()
        .map_err(|error| format!("无法打开项目目录：{error}"))?;
    if !cwd.is_dir() {
        return Err("请选择项目目录。".into());
    }
    let raw_name = text(request, "filename")?.trim();
    let sanitized: String = raw_name
        .chars()
        .map(|ch| {
            if ch.is_alphanumeric() || matches!(ch, '.' | '-' | '_') || ch > '\u{7f}' {
                ch
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = sanitized.trim_matches(|ch| ch == '.' || ch == '-');
    let filename = if trimmed.is_empty() {
        "genui-export.html".to_owned()
    } else {
        trimmed.to_owned()
    };
    let content = text(request, "content")?;
    if content.len() > 8 * 1024 * 1024 {
        return Err("导出内容超过 8 MiB 上限。".into());
    }
    let folder = cwd.join(".omp-artifacts");
    fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    let mut destination = folder.join(&filename);
    if destination.exists() {
        let stem = destination
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("genui");
        let ext = destination
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("html");
        let suffix = &uuid::Uuid::new_v4().to_string()[..8];
        destination = folder.join(format!("{stem}-{suffix}.{ext}"));
    }
    crate::storage::atomic_write(&destination, content.as_bytes())?;
    let external = crate::platform::external_path(&destination)
        .to_string_lossy()
        .into_owned();
    let cwd_external = crate::platform::external_path(&cwd)
        .to_string_lossy()
        .into_owned();
    let registered = if request["registerArtifact"].as_bool() != Some(false) {
        Some(crate::desktop_tools::execute(
            root,
            &json!({"type":"artifact.add","cwd":cwd_external,"path":external}),
        )?)
    } else {
        None
    };
    Ok(json!({"path": external, "registered": registered}))
}

fn capability(cwd: &Path, request: &Value, config: &Value) -> Result<Value, String> {
    if config["features"]["hostCalls"].as_bool() == Some(false) {
        return Err("宿主能力已关闭。".into());
    }
    let name = text(request, "capability")?;
    let defaults = [
        "workspace.files",
        "workspace.read",
        "workspace.diff",
        "workspace.search",
        "workspace.status",
        "workspace.tree",
    ];
    let allowed = config["capabilities"].as_array().map_or_else(
        || defaults.contains(&name),
        |names| names.iter().any(|value| value.as_str() == Some(name)),
    );
    if !allowed {
        return Err("此宿主能力未开启。".into());
    }
    let args = &request["args"];
    match name {
        "workspace.files" => {
            let cwd = cwd.canonicalize().map_err(|error| error.to_string())?;
            let mut items = Vec::new();
            let mut truncated = false;
            for entry in ignore::WalkBuilder::new(&cwd).follow_links(false).build() {
                let Ok(entry) = entry else {
                    continue;
                };
                if entry.file_type().is_some_and(|kind| kind.is_file()) {
                    if items.len() == 1000 {
                        truncated = true;
                        break;
                    }
                    if let Ok(path) = entry.path().strip_prefix(&cwd) {
                        items.push(path.to_string_lossy().replace('\\', "/"));
                    }
                }
            }
            Ok(json!({"files":items,"truncated":truncated}))
        }
        "workspace.tree" => workspace_tree(cwd, args),
        "workspace.status" => workspace_status(cwd),
        "workspace.read" => crate::workspace_tools::execute(
            cwd,
            &json!({"type":"file.get","path":text(args,"path")?}),
        ),
        "workspace.diff" => crate::workspace_tools::execute(cwd, &json!({"type":"git.diff"})),
        "workspace.search" => {
            let mut value = crate::workspace_tools::execute(
                cwd,
                &json!({"type":"workspace.search","query":text(args,"query")?,"requestId":uuid::Uuid::new_v4().to_string()}),
            )?;
            if let Some(matches) = value["matches"].as_array_mut() {
                matches.truncate(args["limit"].as_u64().unwrap_or(100).clamp(1, 100) as usize);
            }
            Ok(value)
        }
        _ => Err("未知宿主能力。".into()),
    }
}

pub fn execute(root: &Path, request: &Value) -> Result<Value, String> {
    let operation = text(request, "type")?;
    if operation == "genui.document.release" {
        documents()
            .lock()
            .map_err(|error| error.to_string())?
            .remove(text(request, "token")?);
        return Ok(Value::Null);
    }
    let config = preferences(root)?;
    if operation == "genui.clear" {
        let path = root.join("genui.sqlite");
        if !path.exists() {
            return Ok(json!({"cleared":0}));
        }
        let connection = database(root)?;
        let count: usize = connection
            .query_row(
                "SELECT COUNT(*) FROM documents WHERE id NOT LIKE 'review:%'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        connection
            .execute("DELETE FROM documents", [])
            .map_err(|error| error.to_string())?;
        connection
            .execute_batch("VACUUM;")
            .map_err(|error| error.to_string())?;
        return Ok(json!({"cleared":count}));
    }
    if config["enabled"].as_bool() != Some(true) {
        return if operation == "genui.get" {
            Ok(Value::Null)
        } else {
            Err("生成式 UI 已关闭。".into())
        };
    }
    if operation == "genui.document" {
        if config["features"]["html"].as_bool() == Some(false) {
            return Err("HTML 文档已关闭。".into());
        }
        return publish_document(request);
    }
    if operation == "genui.asset" {
        if config["features"]["html"].as_bool() == Some(false) {
            return Err("HTML 文档已关闭。".into());
        }
        return publish_asset(request);
    }
    if operation == "genui.media" {
        return crate::genui_media::catalog(root, Path::new(text(request, "path")?));
    }
    if operation == "genui.call" {
        return capability(Path::new(text(request, "cwd")?), request, &config);
    }
    if operation == "genui.write_file" {
        return write_workspace_file(Path::new(text(request, "cwd")?), request, &config);
    }
    if operation == "genui.export" {
        return export_artifact(root, request);
    }
    if matches!(operation, "genui.review.get" | "genui.review.save") {
        if config["features"]["persistence"].as_bool() != Some(true) {
            return Ok(Value::Null);
        }
        let id = format!("review:{}", text(request, "id")?);
        if operation == "genui.review.get" {
            return if root.join("genui.sqlite").exists() {
                Ok(read(&database(root)?, &id)?.unwrap_or(Value::Null))
            } else {
                Ok(Value::Null)
            };
        }
        let revision = text(request, "sourceRevision")?;
        let result = json!({"sourceRevision":revision, "source":request["source"].as_str()});
        database(root)?
            .execute(
                "INSERT INTO documents (id,body,revision) VALUES (?1,?2,?3) ON CONFLICT(id) DO UPDATE SET body=excluded.body,revision=excluded.revision",
                params![id, result.to_string(), revision],
            )
            .map_err(|error| error.to_string())?;
        return Ok(result);
    }
    if config["features"]["persistence"].as_bool() != Some(true) {
        return Ok(Value::Null);
    }
    let id = text(request, "id")?;
    let mut connection = database(root)?;
    if operation == "genui.get" {
        return Ok(read(&connection, id)?.unwrap_or(Value::Null));
    }
    if operation != "genui.save" {
        return Err("未知生成式 UI 操作。".into());
    }
    let source = text(request, "source")?;
    let kind = text(request, "kind")?;
    if !matches!(kind, "openui" | "html") || !request["state"].is_object() {
        return Err("生成式 UI 文档格式无效。".into());
    }
    let transaction = connection
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|error| error.to_string())?;
    let previous = read(&transaction, id)?;
    let base = request["baseRevision"].as_str();
    if previous
        .as_ref()
        .and_then(|value| value["revision"].as_str())
        != base
    {
        return Err("界面已在其他视图更新，请重新读取后重试；当前输入仍保留。".into());
    }
    let mut body = json!({"version":1,"id":id,"source":source,"kind":kind,"state":request["state"],"configurationKey":request["configurationKey"]});
    let revision = format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&body).map_err(|error| error.to_string())?)
    );
    body["revision"] = json!(revision);
    transaction.execute("INSERT INTO documents(id,body,revision) VALUES (?1,?2,?3) ON CONFLICT(id) DO UPDATE SET body=excluded.body,revision=excluded.revision",params![id,serde_json::to_string(&body).map_err(|error| error.to_string())?,revision]).map_err(|error| error.to_string())?;
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(body)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn persistence_is_optional_and_concurrent_save_is_recoverable() {
        let root = std::env::temp_dir().join(format!("omp-genui-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let preferences_path = root.join("desktop.json");
        assert!(
            execute(&root, &json!({"type":"genui.get","id":"view"}))
                .unwrap()
                .is_null()
        );
        assert!(!root.join("genui.sqlite").exists());
        fs::write(preferences_path,serde_json::to_vec(&json!({"preferences":{"generativeUI":{"enabled":true,"features":{"persistence":true},"capabilities":[]}}})).unwrap()).unwrap();
        let request = json!({"type":"genui.save","id":"view","source":"root=Text(\"你好\")","kind":"openui","state":{"name":"中文"},"baseRevision":null});
        let saved = execute(&root, &request).unwrap();
        let mut writer = database(&root).unwrap();
        let transaction = writer
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .unwrap();
        assert_eq!(
            read(&database(&root).unwrap(), "view").unwrap(),
            Some(saved.clone())
        );
        transaction.rollback().unwrap();
        drop(writer);
        assert!(
            execute(&root, &request)
                .unwrap_err()
                .contains("界面已在其他视图更新")
        );
        assert_eq!(
            execute(&root, &json!({"type":"genui.get","id":"view"})).unwrap(),
            saved
        );
        assert!(
            execute(
                &root,
                &json!({"type":"genui.call","cwd":root,"capability":"workspace.files","args":{}})
            )
            .is_err()
        );
        execute(
            &root,
            &json!({"type":"genui.review.save","id":"view","sourceRevision":"1-a","source":null}),
        )
        .unwrap();
        let cleared = execute(&root, &json!({"type":"genui.clear"})).unwrap();
        assert_eq!(cleared["cleared"], 1);
        assert!(
            execute(&root, &json!({"type":"genui.get","id":"view"}))
                .unwrap()
                .is_null()
        );
        assert!(
            execute(&root, &json!({"type":"genui.review.get","id":"view"}))
                .unwrap()
                .is_null()
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn shared_assets_are_validated_and_served() {
        publish_asset(&json!({"name":"katex.js","contentType":"text/javascript; charset=utf-8","body":"window.k=1;"})).unwrap();
        let response = asset_response("katex.js");
        assert_eq!(response.status(), 200);
        assert_eq!(
            response.headers()["Content-Type"],
            "text/javascript; charset=utf-8"
        );
        assert_eq!(
            String::from_utf8(response.into_body()).unwrap(),
            "window.k=1;"
        );
        assert_eq!(asset_response("missing.js").status(), 404);
        assert!(
            publish_asset(&json!({"name":"../evil.js","contentType":"text/javascript","body":""}))
                .is_err()
        );
    }

    #[test]
    fn different_interfaces_save_concurrently_without_lock_upgrade_errors() {
        let root =
            std::env::temp_dir().join(format!("omp-genui-concurrent-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("desktop.json"),serde_json::to_vec(&json!({"preferences":{"generativeUI":{"enabled":true,"features":{"persistence":true}}}})).unwrap()).unwrap();
        let barrier = std::sync::Barrier::new(2);
        let results = std::thread::scope(|scope| {
            let workers: Vec<_> = [
                ("openui-view", "openui", "root=Text(\"你好\")"),
                ("html-view", "html", "<input name=\"name\">"),
            ]
            .into_iter()
            .map(|(id, kind, source)| {
                let root = &root;
                let barrier = &barrier;
                scope.spawn(move || {
                    let mut saved = Value::Null;
                    let mut errors = Vec::new();
                    // 同时从空数据库开始，随后逐轮并发更新各自的界面。
                    for round in 0..16 {
                        barrier.wait();
                        match execute(root, &json!({"type":"genui.save","id":id,"source":source,"kind":kind,"state":{"round":round},"baseRevision":saved["revision"]})) {
                            Ok(value) => saved = value,
                            Err(error) => errors.push(error),
                        }
                    }
                    (id, saved, errors)
                })
            })
            .collect();
            workers
                .into_iter()
                .map(|worker| worker.join().unwrap())
                .collect::<Vec<_>>()
        });
        for (id, saved, errors) in results {
            assert!(errors.is_empty(), "{id} 并发保存失败：{errors:?}");
            assert_eq!(saved["state"]["round"], 15);
            assert_eq!(
                execute(&root, &json!({"type":"genui.get","id":id})).unwrap(),
                saved
            );
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn html_protocol_has_its_own_policy_and_releases_documents() {
        let published=publish_document(&json!({"html":"<!doctype html><p>中文界面</p>","csp":"default-src 'none'; script-src 'nonce-test'"})).unwrap();
        let token = published["token"].as_str().unwrap();
        let request = || {
            tauri::http::Request::builder()
                .uri(format!("http://genui.localhost/{token}"))
                .body(Vec::new())
                .unwrap()
        };
        let response = document_response(request());
        assert_eq!(response.status(), 200);
        assert_eq!(
            response.headers()["Content-Security-Policy"],
            "default-src 'none'; script-src 'nonce-test'"
        );
        assert_eq!(
            String::from_utf8(response.into_body()).unwrap(),
            "<!doctype html><p>中文界面</p>"
        );
        documents().lock().unwrap().remove(token);
        assert_eq!(document_response(request()).status(), 404);
        assert!(publish_document(&json!({"html":"test","csp":"header\ninvalid"})).is_err());
    }

    #[test]
    fn host_capabilities_read_only_selected_workspace_data() {
        let root =
            std::env::temp_dir().join(format!("omp-genui-capability-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("说明.txt"), "中文内容\n检索目标\n").unwrap();
        let configuration = json!({"enabled":true});
        let call = |name: &str, args: Value| {
            capability(
                &root,
                &json!({"capability":name,"args":args}),
                &configuration,
            )
            .unwrap()
        };
        assert!(
            call("workspace.files", json!({}))["files"]
                .as_array()
                .unwrap()
                .contains(&json!("说明.txt"))
        );
        assert_eq!(
            call("workspace.read", json!({"path":"说明.txt"}))["content"],
            "中文内容\n检索目标\n"
        );
        assert_eq!(
            call("workspace.search", json!({"query":"检索目标"}))["matches"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert!(
            capability(
                &root,
                &json!({"capability":"workspace.files","args":{}}),
                &json!({"capabilities":[]})
            )
            .is_err()
        );
        assert!(
            capability(
                &root,
                &json!({"capability":"workspace.read","args":{"path":"../desktop.json"}}),
                &configuration
            )
            .is_err()
        );
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::write(root.join("sub/a.txt"), "hello").unwrap();
        let tree = call("workspace.tree", json!({"path":"sub"}));
        assert_eq!(tree["items"].as_array().unwrap().len(), 1);
        assert_eq!(tree["items"][0]["path"], "sub/a.txt");
        assert!(
            write_workspace_file(
                &root,
                &json!({"path":"out.txt","content":"data"}),
                &configuration
            )
            .is_err()
        );
        let write_cfg = json!({"enabled":true,"capabilities":["workspace.write_file"]});
        let written = write_workspace_file(
            &root,
            &json!({"path":"nested/out.txt","content":"中文写入"}),
            &write_cfg,
        )
        .unwrap();
        assert_eq!(written["created"], true);
        assert_eq!(
            fs::read_to_string(root.join("nested/out.txt")).unwrap(),
            "中文写入"
        );
        assert!(
            write_workspace_file(
                &root,
                &json!({"path":"../escape.txt","content":"x"}),
                &write_cfg,
            )
            .is_err()
        );
        fs::remove_dir_all(root).unwrap();
    }
}
