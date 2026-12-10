mod appearance;
mod attachments;
mod bootstrap;
mod browse;
mod browser_login;
mod browser_workspace;
mod community;
mod desktop_extras;
mod desktop_tools;
mod genui;
mod genui_media;
mod history;
mod launch;
mod model_catalog;
mod network;
mod platform;
mod providers;
mod questions;
mod request_capture;
mod runtime_diagnostics;
mod session_library;
mod sessions;
mod shells;
mod storage;
mod swarm;
mod workspace;
mod workspace_tools;

use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
};
use tauri::{Emitter, Manager};

pub struct Desktop {
    root: PathBuf,
    sessions: sessions::Sessions,
    shells: shells::Shells,
    configuration: Mutex<()>,
    data_access: std::sync::RwLock<()>,
    exiting: AtomicBool,
}

fn text<'a>(request: &'a Value, key: &str) -> Result<&'a str, String> {
    request[key]
        .as_str()
        .ok_or_else(|| format!("Missing {key}"))
}
fn load(path: &Path, default: Value) -> Result<Value, String> {
    match fs::read(path) {
        Ok(data) => serde_json::from_slice(&data).map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(default),
        Err(e) => Err(e.to_string()),
    }
}

fn save(path: &Path, value: &Value) -> Result<(), String> {
    let temporary = path.with_extension("tmp");
    fs::write(
        &temporary,
        serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::{
            MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH, MoveFileExW,
        };
        let from: Vec<u16> = temporary.as_os_str().encode_wide().chain(Some(0)).collect();
        let to: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        if unsafe {
            MoveFileExW(
                from.as_ptr(),
                to.as_ptr(),
                MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
            )
        } == 0
        {
            return Err(std::io::Error::last_os_error().to_string());
        }
    }
    #[cfg(not(windows))]
    fs::rename(temporary, path).map_err(|e| e.to_string())?;
    Ok(())
}

fn config(root: &Path) -> Result<Value, String> {
    let mut cfg = load(
        &root.join("desktop.json"),
        json!({"preferences":{"language":"en"},"projects":[]}),
    )?;
    if !matches!(
        cfg["preferences"]["theme"].as_str(),
        Some("light" | "dark" | "system")
    ) {
        cfg["preferences"]["theme"] = json!("light");
    }
    if !appearance::valid_palette(&cfg["preferences"]["palette"]) {
        cfg["preferences"]["palette"] = json!("obsidian");
    }
    if !appearance::valid_accents(&cfg["preferences"]["customAccent"])
        && let Some(values) = cfg["preferences"].as_object_mut()
    {
        values.remove("customAccent");
    }
    if cfg["preferences"]["motion"].is_null() {
        cfg["preferences"]["motion"] = json!("rich");
    }
    if cfg["preferences"]["asyncQuestions"].is_null() {
        cfg["preferences"]["asyncQuestions"] = json!(true);
    }
    Ok(cfg)
}

fn valid_input_menus(value: &Value) -> bool {
    let Some(menus) = value.as_object() else {
        return false;
    };
    for (menu, entries) in menus {
        let Some(entries) = entries.as_object() else {
            return false;
        };
        if !matches!(menu.as_str(), "slash" | "plus") || entries.len() > 512 {
            return false;
        }
        for (id, fields) in entries {
            let Some(fields) = fields.as_object() else {
                return false;
            };
            if id.is_empty() || id.len() > 120 {
                return false;
            }
            if !fields
                .iter()
                .all(|(key, field)| valid_input_menu_field(key, field))
            {
                return false;
            }
        }
    }
    true
}

fn valid_input_menu_field(key: &str, field: &Value) -> bool {
    match key {
        "zh" | "en" => field.as_str().is_some_and(|s| s.chars().count() <= 80),
        "icon" => field.as_str().is_some_and(|s| s.len() <= 48),
        "svg" => field.as_str().is_some_and(|s| s.len() <= 32768),
        "priority" => field
            .as_i64()
            .is_some_and(|n| (-100000..=100000).contains(&n)),
        "hidden" => field.is_boolean(),
        "aliases" => field.as_array().is_some_and(|aliases| {
            aliases.len() <= 32
                && aliases
                    .iter()
                    .all(|alias| alias.as_str().is_some_and(|s| s.chars().count() <= 48))
        }),
        _ => false,
    }
}

fn set_preferences(root: &Path, patch: &Value) -> Result<Value, String> {
    let mut cfg = config(root)?;
    let patch = patch.as_object().ok_or("Invalid preferences")?;
    for (key, value) in patch {
        match key.as_str() {
            "language" if matches!(value.as_str(), Some("en" | "zh")) => {}
            "theme" if matches!(value.as_str(), Some("system" | "light" | "dark")) => {}
            "palette" if appearance::valid_palette(value) => {}
            "customAccent" if appearance::valid_accents(value) => {}
            "motion" if matches!(value.as_str(), Some("rich" | "normal" | "reduced")) => {}
            "showTurnNumber" | "notifyOnDone" | "asyncQuestions" if value.is_boolean() => {}
            "sideQuestionTools" if matches!(value.as_str(), Some("none" | "read" | "all")) => {}
            "features"
                if value.as_object().is_some_and(|values| {
                    values.iter().all(|(key, value)| {
                        matches!(
                            key.as_str(),
                            "reviews"
                                | "browser"
                                | "cards"
                                | "externalSessions"
                                | "swarm"
                                | "debugMessages"
                        ) && value.is_boolean()
                    })
                }) => {}
            "shortcuts"
                if value.as_object().is_some_and(|values| {
                    values
                        .values()
                        .all(|value| value.as_str().is_some_and(|text| text.len() <= 80))
                }) => {}
            "inputMenus" if valid_input_menus(value) => {}
            "generativeUI"
                if value.is_object()
                    && value["enabled"].is_boolean()
                    && value["components"].is_array()
                    && value["features"]
                        .as_object()
                        .is_some_and(|values| values.values().all(Value::is_boolean))
                    && value["capabilities"].is_array() => {}
            _ => return Err(format!("Invalid preference {key}")),
        };
        if key == "features" {
            let mut values = cfg["preferences"][key]
                .as_object()
                .cloned()
                .unwrap_or_default();
            values.extend(value.as_object().unwrap().clone());
            cfg["preferences"][key] = Value::Object(values);
        } else {
            cfg["preferences"][key] = value.clone();
        }
    }
    save(&root.join("desktop.json"), &cfg)?;
    Ok(cfg["preferences"].clone())
}

#[cfg(test)]
mod preference_tests {
    use super::*;

    #[test]
    fn motion_preferences_round_trip_without_changing_existing_data() {
        let root = std::env::temp_dir().join(format!("omp-motion-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        assert_eq!(config(&root).unwrap()["preferences"]["motion"], "rich");
        assert_eq!(
            config(&root).unwrap()["preferences"]["asyncQuestions"],
            true
        );
        let original = json!({"preferences":{"language":"zh","theme":"dark"},"projects":[{"path":"D:/项目"}],"launch":{"保留":"原文"}});
        save(&root.join("desktop.json"), &original).unwrap();
        assert_eq!(config(&root).unwrap()["preferences"]["motion"], "rich");
        assert_eq!(
            load(&root.join("desktop.json"), json!({})).unwrap(),
            original
        );
        for level in ["rich", "normal", "reduced"] {
            set_preferences(&root, &json!({"motion":level})).unwrap();
            let saved = config(&root).unwrap();
            assert_eq!(saved["preferences"]["motion"], level);
            assert_eq!(saved["preferences"]["theme"], "dark");
            assert_eq!(saved["projects"], original["projects"]);
            assert_eq!(saved["launch"], original["launch"]);
        }
        for enabled in [true, false] {
            set_preferences(&root, &json!({"asyncQuestions":enabled})).unwrap();
            let saved = config(&root).unwrap();
            assert_eq!(saved["preferences"]["asyncQuestions"], enabled);
            assert_eq!(saved["projects"], original["projects"]);
            assert_eq!(saved["launch"], original["launch"]);
        }
        let before = fs::read(root.join("desktop.json")).unwrap();
        assert!(set_preferences(&root, &json!({"motion":"invalid"})).is_err());
        assert_eq!(fs::read(root.join("desktop.json")).unwrap(), before);
        assert!(set_preferences(&root, &json!({"asyncQuestions":"true"})).is_err());
        assert_eq!(fs::read(root.join("desktop.json")).unwrap(), before);
        assert!(
            root.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("omp-motion-")
        );
        fs::remove_dir_all(root).unwrap();
    }
}

fn inside(cwd: &Path, path: &str) -> Result<PathBuf, String> {
    let base = fs::canonicalize(cwd).map_err(|e| e.to_string())?;
    let target = fs::canonicalize(base.join(path)).map_err(|e| e.to_string())?;
    if !target.starts_with(&base) {
        return Err("File is outside this project.".into());
    }
    Ok(target)
}

fn execute(app: tauri::AppHandle, request: Value) -> Result<Value, String> {
    let desktop = app.state::<Desktop>();
    let root = &desktop.root;
    match text(&request, "type")? {
        "bootstrap" => {
            let cfg = config(root)?;
            Ok(
                json!({"dataRoot":root,"runtime":storage::runtime_info(root)?,"preferences":cfg["preferences"],"projects":cfg["projects"]}),
            )
        }
        "preferences.set" => {
            let _lock = desktop.configuration.lock().unwrap();
            let preferences = set_preferences(root, &request["patch"])?;
            if ["theme", "palette", "customAccent"]
                .iter()
                .any(|key| request["patch"].get(*key).is_some())
            {
                appearance::apply(&app, &preferences);
            }
            if let Some(enabled) = request["patch"]["features"]["swarm"].as_bool() {
                desktop.sessions.swarm_enabled(&app, enabled);
            }
            if preferences["features"]["cards"] != true {
                for (label, window) in app.webview_windows() {
                    if label.starts_with("card-") {
                        let _ = window.close();
                    }
                }
            }
            Ok(preferences)
        }
        "community.install" => {
            let _shared = desktop.data_access.read().unwrap();
            let launch = match request["sessionId"].as_str() {
                Some(id) => desktop.sessions.launch_profile(id)?,
                None => launch::resolve(root, Path::new(text(&request, "cwd")?))?,
            };
            let profile = launch
                .arguments
                .iter()
                .find_map(|argument| argument.strip_prefix("--profile="))
                .unwrap_or("default");
            community::install(
                root,
                text(&request, "id")?,
                text(&request, "format")?,
                profile,
                |stage| {
                    if let Some(id) = request["operationId"].as_str() {
                        let _ = app.emit("community-progress", json!({"id":id,"stage":stage}));
                    }
                },
            )
        }
        "browse.status" | "browse.pair" => {
            let _shared = desktop.data_access.read().unwrap();
            let cwd = Path::new(text(&request, "cwd")?);
            let launch = match request["sessionId"].as_str() {
                Some(id) => desktop.sessions.launch_profile(id)?,
                None => launch::resolve(root, cwd)?,
            };
            if request["type"] == "browse.pair" {
                browse::pair(root, cwd, &launch)
            } else {
                browse::status(root, &launch)
            }
        }
        "runtime.install" | "runtime.rollback" | "runtime.clean" | "data.import"
        | "data.takeover" => {
            let _exclusive = desktop.data_access.write().unwrap();
            if !desktop.sessions.is_empty() {
                return Err("Close active sessions and terminals before changing the runtime or managed data.".into());
            }
            match request["type"].as_str().unwrap() {
                "runtime.install" => {
                    storage::install_runtime(root, Path::new(text(&request, "path")?))
                }
                "runtime.rollback" => storage::rollback_runtime(root),
                "runtime.clean" => {
                    let result = storage::clean_cache(root)?;
                    history::clear_cache(root);
                    Ok(result)
                }
                "data.import" => storage::import_omp(root, Path::new(text(&request, "path")?)),
                _ => {
                    storage::takeover(root, request["enabled"].as_bool().ok_or("Missing enabled")?)
                }
            }
        }
        "data.discover" => storage::discover_omp(root),
        "launch.get" => {
            serde_json::to_value(launch::read(root, Path::new(text(&request, "cwd")?))?)
                .map_err(|e| e.to_string())
        }
        "launch.set" => {
            let _lock = desktop.configuration.lock().unwrap();
            launch::write(
                root,
                Path::new(text(&request, "cwd")?),
                request["profile"].clone(),
            )
        }
        "requests.status" => request_capture::status(root),
        "requests.configure" => {
            request_capture::configure(root, request["enabled"].as_bool().ok_or("Missing enabled")?)
        }
        "requests.list" => request_capture::list(
            root,
            request["sessionId"].as_str(),
            request["path"].as_str(),
        ),
        "requests.read" => request_capture::read(root, text(&request, "id")?),
        "requests.clear" => request_capture::clear(root),
        "providers.config" => {
            let _access = desktop.data_access.read().unwrap();
            let result = desktop.sessions.providers_config(root, &request)?;
            if matches!(request["operation"].as_str(), Some("save" | "delete")) {
                desktop.sessions.activate(app.clone(), None)?;
            }
            Ok(result)
        }
        "providers.discover" => {
            let _access = desktop.data_access.read().unwrap();
            providers::discover(root, &request)
        }
        "project.add" | "project.remove" => {
            let _lock = desktop.configuration.lock().unwrap();
            let path = text(&request, "path")?;
            let mut cfg = config(root)?;
            let projects = cfg["projects"].as_array_mut().ok_or("Invalid projects")?;
            projects.retain(|p| p["path"].as_str() != Some(path));
            if request["type"] == "project.add" {
                let project = Path::new(path);
                if !project.is_dir() {
                    return Err("Choose an existing folder.".into());
                }
                projects.push(json!({"path":path,"name":project.file_name().and_then(|s|s.to_str()).unwrap_or(path)}));
            }
            save(&root.join("desktop.json"), &cfg)?;
            Ok(cfg["projects"].clone())
        }
        "attachment.paths"
        | "attachment.store"
        | "attachment.clipboard"
        | "attachment.discard"
        | "attachment.btw" => attachments::execute(root, &request),
        "models.list" => model_catalog::list(
            root,
            Path::new(text(&request, "cwd")?),
            request["refresh"].as_bool().unwrap_or(false),
        ),
        "session.list" => session_library::list(root, request["cwd"].as_str(), false),
        "session.search" | "session.locate" | "session.after" | "session.archive"
        | "session.pin" | "session.reorder" | "session.archives" | "usage.summary" => {
            session_library::execute(root, &request)
        }
        "external.sessions" | "external.history" => {
            if config(root)?["preferences"]["features"]["externalSessions"] != true {
                return Err("请先在设置中开启外部会话查看。".into());
            }
            session_library::execute(root, &request)
        }
        operation if operation.starts_with("genui.") => genui::execute(root, &request),
        "workspace.search"
        | "workspace.search.cancel"
        | "file.get"
        | "file.preview"
        | "file.save"
        | "git.status"
        | "git.diff"
        | "git.stage"
        | "git.unstage"
        | "git.commit"
        | "worktree.list"
        | "worktree.add"
        | "worktree.remove" => {
            workspace_tools::execute(Path::new(request["cwd"].as_str().unwrap_or(".")), &request)
        }
        operation if operation.starts_with("shell.") => {
            desktop.shells.execute(app.clone(), root, &request)
        }
        operation
            if operation.starts_with("artifact.")
                || operation.starts_with("layout.")
                || operation.starts_with("schedule.")
                || operation.starts_with("desktop.state.")
                || operation == "export.markdown" =>
        {
            desktop_tools::execute(root, &request)
        }
        "browser.view" | "browser.frame" => browser_workspace::execute(&app, root, &request),
        operation if operation.starts_with("card.") => {
            desktop_extras::execute(app.clone(), root, &request)
        }
        "session.delete" => {
            let _guard = desktop.data_access.read().unwrap();
            desktop.sessions.delete_history(&app, root, &request)
        }
        "session.history" => history::page(
            root,
            Path::new(text(&request, "path")?),
            request["cursor"].as_str(),
            request["limit"].as_u64().unwrap_or(100) as usize,
        ),
        "session.stats" => history::stats(root, Path::new(text(&request, "path")?)),
        "session.activate" => desktop
            .sessions
            .activate(app.clone(), request["id"].as_str()),
        "session.open" => {
            let _guard = desktop.data_access.read().unwrap();
            desktop.sessions.open(
                app.clone(),
                root,
                Path::new(text(&request, "cwd")?),
                request["path"].as_str().map(Path::new),
            )
        }
        "session.rpc" => desktop.sessions.rpc(
            app.clone(),
            text(&request, "id")?,
            request["command"].clone(),
        ),
        "session.open_side" => {
            let _guard = desktop.data_access.read().unwrap();
            desktop.sessions.open_side(
                app.clone(),
                root,
                Path::new(text(&request, "cwd")?),
                Path::new(text(&request, "path")?),
                text(&request, "tools")?,
            )
        }
        "swarm.history" => swarm::history(root, Path::new(text(&request, "path")?)),
        "swarm.control" => {
            let action = text(&request, "action")?;
            if !matches!(action, "status" | "disable" | "stop")
                && config(root)?["preferences"]["features"]["swarm"] != true
            {
                return Err("请先在进阶设置中开启 Swarm 协作。".into());
            }
            desktop.sessions.swarm_control(
                text(&request, "id")?,
                action,
                request["args"]
                    .as_object()
                    .map(|args| json!(args))
                    .unwrap_or(json!({})),
            )
        }
        "session.ui" => desktop.sessions.ui(
            app.clone(),
            text(&request, "id")?,
            request["response"].clone(),
        ),
        "session.close" => desktop.sessions.close(text(&request, "id")?),
        "terminal.open" => {
            let _guard = desktop.data_access.read().unwrap();
            desktop.sessions.terminal_open(
                app.clone(),
                root,
                text(&request, "id")?,
                request["cols"].as_u64().unwrap_or(100) as u16,
                request["rows"].as_u64().unwrap_or(30) as u16,
            )
        }
        "terminal.write" => desktop
            .sessions
            .terminal_write(text(&request, "id")?, text(&request, "data")?),
        "terminal.resize" => desktop.sessions.terminal_resize(
            text(&request, "id")?,
            request["cols"].as_u64().unwrap_or(100) as u16,
            request["rows"].as_u64().unwrap_or(30) as u16,
        ),
        "terminal.close" => desktop.sessions.terminal_close(text(&request, "id")?),
        "workspace.diff" => workspace::diff(Path::new(text(&request, "cwd")?)),
        "workspace.files" => workspace::files(Path::new(text(&request, "cwd")?)),
        "workspace.read" => {
            let path = inside(Path::new(text(&request, "cwd")?), text(&request, "path")?)?;
            let data = fs::read(&path).map_err(|e| e.to_string())?;
            String::from_utf8(data)
                .map(|s| json!(s))
                .map_err(|_| "This file is binary. Open it in its native application.".into())
        }
        "command.catalog" => serde_json::from_str(include_str!("../../src/generated/catalog.json"))
            .map_err(|e| e.to_string()),
        "command.cli" => {
            let _guard = desktop.data_access.read().unwrap();
            let args = request["args"]
                .as_array()
                .ok_or("Missing command arguments")?
                .iter()
                .map(|v| v.as_str().ok_or("Invalid argument"))
                .collect::<Result<Vec<_>, _>>()?;
            let output = sessions::command(root)?
                .current_dir(text(&request, "cwd")?)
                .args(args)
                .output()
                .map_err(|e| e.to_string())?;
            Ok(
                json!({"stdout":String::from_utf8_lossy(&output.stdout),"stderr":String::from_utf8_lossy(&output.stderr),"code":output.status.code()}),
            )
        }
        "system.open_url" => desktop_extras::open_url(text(&request, "url")?),
        "system.open_html" => desktop_extras::open_html(text(&request, "path")?),
        "system.path_info" => desktop_extras::path_info(text(&request, "path")?),
        "system.reveal_path" => desktop_extras::reveal_path(text(&request, "path")?),
        other => Err(format!("Unknown desktop command: {other}")),
    }
}

#[tauri::command]
async fn desktop_command(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    request: Value,
) -> Result<Value, String> {
    if webview.label() == browser_workspace::LABEL {
        return Err("网页不能调用桌面命令。".into());
    }
    tauri::async_runtime::spawn_blocking(move || execute(app, request))
        .await
        .map_err(|e| e.to_string())?
}

pub fn run() {
    let initialized = bootstrap::resolve_root().and_then(|root| {
        bootstrap::prepare_webview(&root)?;
        Ok(root)
    });
    let root = match initialized {
        Ok(root) => root,
        Err(error) => {
            bootstrap::show_startup_error(&error);
            return;
        }
    };
    let mut context = tauri::generate_context!();
    context.config_mut().app.windows[0].create = false;
    let app = tauri::Builder::default()
        .register_uri_scheme_protocol("artifact", |context, request| {
            if context.webview_label() == browser_workspace::LABEL {
                return browser_workspace::forbidden_resource();
            }
            desktop_extras::artifact_response(
                &context.app_handle().state::<Desktop>().root,
                request,
            )
        })
        .register_asynchronous_uri_scheme_protocol("genui", |context, request, responder| {
            if context.webview_label() == browser_workspace::LABEL {
                responder.respond(browser_workspace::forbidden_resource());
                return;
            }
            let path = request.uri().path().to_owned();
            if let Some(name) = path.strip_prefix("/asset-") {
                responder.respond(genui::asset_response(name));
                return;
            }
            if let Some(token) = path.strip_prefix("/media-") {
                let root = context.app_handle().state::<Desktop>().root.clone();
                let token = token.to_owned();
                // 媒体请求涉及磁盘读取和 Base64 解码，放到独立线程避免阻塞 WebView 协议线程。
                std::thread::spawn(move || {
                    responder.respond(genui_media::response(&root, &token, &request));
                });
                return;
            }
            responder.respond(genui::document_response(request));
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .manage(Desktop {
            root,
            sessions: sessions::Sessions::default(),
            shells: shells::Shells::default(),
            configuration: Mutex::new(()),
            data_access: std::sync::RwLock::new(()),
            exiting: AtomicBool::new(false),
        })
        .setup(|app| {
            let resources = app.path().resource_dir()?;
            let desktop = app.state::<Desktop>();
            let bundled = resources.join("runtime-windows-x64");
            let package = if bundled.join("runtime-manifest.json").is_file() {
                bundled
            } else {
                Path::new(env!("CARGO_MANIFEST_DIR")).join("../artifacts/runtime-windows-x64")
            };
            if let Err(error) = bootstrap::install_bundled_runtime(&desktop.root, &package) {
                bootstrap::show_startup_error(&error);
                return Err(std::io::Error::other(error).into());
            }
            let appearance = appearance::Appearance::read(&desktop.root);
            tauri::WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                .data_directory(desktop.root.join("webview"))
                .theme(appearance.theme)
                .background_color(appearance.background)
                .initialization_script(appearance.boot_script())
                .visible(false)
                .on_page_load(appearance::show_loaded)
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![desktop_command])
        .build(context)
        .expect("Could not start Better OMP Desktop");
    app.run(|app, event| {
        if let tauri::RunEvent::ExitRequested { api, .. } = event {
            let desktop = app.state::<Desktop>();
            if !desktop.exiting.swap(true, Ordering::AcqRel) {
                api.prevent_exit();
                let handle = app.clone();
                let _ = app.emit("desktop-shutdown", ());
                std::thread::spawn(move || {
                    handle.state::<Desktop>().sessions.shutdown();
                    handle.state::<Desktop>().shells.shutdown();
                    handle.exit(0);
                });
            }
        }
    });
}
