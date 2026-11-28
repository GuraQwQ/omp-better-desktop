use crate::{
    history,
    platform::{ManagedPty, ProcessJob, hidden, runtime_environment},
    questions::Questions,
    request_capture,
    runtime_diagnostics::RuntimeDiagnostics,
    storage,
};
use omp_rpc::{Client, ClientOptions, Event, RpcInbound};
use portable_pty::{CommandBuilder, PtySize};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        Arc, Mutex, RwLock,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Default)]
struct SessionAccess {
    gate: RwLock<()>,
    deleting: AtomicBool,
}
struct DeleteAccess {
    gates: Vec<Arc<SessionAccess>>,
    committed: bool,
}
impl Drop for DeleteAccess {
    fn drop(&mut self) {
        if !self.committed {
            for access in &self.gates {
                access.deleting.store(false, Ordering::Release);
            }
        }
    }
}

pub struct Session {
    pub client: Arc<Client>,
    pub cwd: PathBuf,
    pub path: Arc<Mutex<Option<PathBuf>>>,
    settled: Arc<AtomicBool>,
    side_running: Arc<AtomicBool>,
    side_tools: Option<String>,
    review_pending: Arc<Mutex<HashSet<String>>>,
    swarm: Arc<crate::swarm::Control>,
    capture_context: PathBuf,
    launch: crate::launch::ResolvedLaunch,
    questions: Arc<Questions>,
    _job: ProcessJob,
    access: Arc<SessionAccess>,
}

impl Drop for Session {
    fn drop(&mut self) {
        self.questions.close();
        self.swarm.close();
        let _ = std::fs::remove_file(&self.capture_context);
        if let Some(parent) = self.capture_context.parent() {
            let _ = std::fs::remove_dir(parent);
        }
    }
}

#[derive(Default)]
pub struct Sessions {
    sessions: Mutex<HashMap<String, Session>>,
    active: Mutex<Option<String>>,
    terminals: Mutex<HashMap<String, (ManagedPty, Option<PathBuf>)>>,
    opening: Mutex<()>,
    browser_logins: Arc<crate::browser_login::BrowserLogins>,
}

fn emit(app: &AppHandle, id: &str, event: Value) {
    let _ = app.emit("desktop-event", json!({"sessionId":id,"event":event}));
}

fn event_value(event: Event) -> Value {
    match event {
        Event::Notification(n) => serde_json::to_value(n).unwrap_or(Value::Null),
        Event::UnmatchedResponse(r) => serde_json::to_value(r).unwrap_or(Value::Null),
        Event::Undecodable { raw, .. } => raw,
    }
}

fn btw_running(record: &Value) -> bool {
    record["followUps"]
        .as_array()
        .and_then(|turns| turns.last())
        .unwrap_or(record)["status"]
        == "running"
}

fn control_swarm(
    client: &Client,
    swarm: &crate::swarm::Control,
    action: &str,
    args: Value,
) -> Result<Value, String> {
    let commands = client
        .call_raw(json!({"type":"get_available_commands"}))
        .map_err(|error| error.to_string())?;
    if !commands["commands"].as_array().is_some_and(|commands| {
        commands
            .iter()
            .any(|command| command["name"] == "swarm" && command["source"] == "extension")
    }) {
        return Err("协作扩展尚未加载，请重新连接会话。".into());
    }
    swarm.request(action, args, |frame| {
        client.call_raw(frame).map_err(|error| error.to_string())
    })
}

#[cfg(test)]
mod side_turn_tests {
    use super::*;

    #[test]
    fn latest_side_turn_controls_idle_release_independently_of_main_turn() {
        assert!(btw_running(&json!({"status":"running"})));
        assert!(btw_running(
            &json!({"status":"complete","followUps":[{"status":"running"}]})
        ));
        assert!(!btw_running(
            &json!({"status":"running","followUps":[{"status":"cancelled"}]})
        ));
        assert!(!btw_running(&json!({"status":"complete"})));
    }
}

pub fn command(root: &Path) -> Result<Command, String> {
    let executable = storage::current_runtime(root)?
        .ok_or("Install a matching OMP runtime in Settings first.")?;
    let mut command = Command::new(executable);
    command.envs(runtime_environment(root));
    command.envs(crate::network::environment());
    command.env("OMP_DESKTOP_MANAGED_RESOURCES", "1");
    command.envs(request_capture::environment(root));
    hidden(&mut command);
    Ok(command)
}

impl Sessions {
    fn take_inactive_idle(&self) -> Vec<(String, Session)> {
        let active = self.active.lock().unwrap();
        let mut sessions = self.sessions.lock().unwrap();
        let ids: Vec<_> = sessions
            .iter()
            .filter(|(id, session)| {
                active.as_deref() != Some(id.as_str())
                    && session.settled.load(Ordering::Acquire)
                    && !session.side_running.load(Ordering::Acquire)
                    && session.side_tools.is_none()
                    && session.review_pending.lock().unwrap().is_empty()
                    && !session.swarm.busy()
                    && !session.questions.has_pending()
                    && Arc::strong_count(&session.client) == 1
            })
            .map(|(id, _)| id.clone())
            .collect();
        ids.into_iter()
            .filter_map(|id| sessions.remove(&id).map(|session| (id, session)))
            .collect()
    }

    pub(crate) fn release_idle(&self, app: &AppHandle) {
        let released = self.take_inactive_idle();
        if released.is_empty() {
            return;
        }
        for (id, session) in &released {
            self.browser_logins.cancel(id, None);
            emit(
                app,
                id,
                json!({"type":"desktop_status","status":"released","path":session.path.lock().unwrap().as_ref().filter(|path| path.is_file())}),
            );
        }
        // Client 的进程退出等待不能占用会话锁或事件消费线程。
        thread::spawn(move || drop(released));
    }

    pub fn activate(&self, app: AppHandle, id: Option<&str>) -> Result<Value, String> {
        {
            let mut active = self.active.lock().unwrap();
            let sessions = self.sessions.lock().unwrap();
            *active = id
                .filter(|id| sessions.contains_key(*id))
                .map(str::to_owned);
        }
        self.release_idle(&app);
        Ok(Value::Null)
    }

    pub fn is_empty(&self) -> bool {
        self.sessions.lock().unwrap().is_empty() && self.terminals.lock().unwrap().is_empty()
    }

    pub fn launch_profile(&self, id: &str) -> Result<crate::launch::ResolvedLaunch, String> {
        self.sessions
            .lock()
            .unwrap()
            .get(id)
            .map(|session| session.launch.clone())
            .ok_or_else(|| "会话已关闭，请重新连接。".into())
    }

    pub fn open(
        &self,
        app: AppHandle,
        root: &Path,
        cwd: &Path,
        path: Option<&Path>,
    ) -> Result<Value, String> {
        self.open_inner(app, root, cwd, path, None)
    }

    pub fn open_side(
        &self,
        app: AppHandle,
        root: &Path,
        cwd: &Path,
        path: &Path,
        tools: &str,
    ) -> Result<Value, String> {
        let directory = fs::canonicalize(root.join("omp/desktop-side-questions"))
            .map_err(|error| error.to_string())?;
        let path = history::session_path(root, path)?;
        if !path.starts_with(directory) || !matches!(tools, "none" | "read" | "all") {
            return Err("旁问会话或工具权限无效。".into());
        }
        self.open_inner(app, root, cwd, Some(&path), Some(tools))
    }

    fn open_inner(
        &self,
        app: AppHandle,
        root: &Path,
        cwd: &Path,
        path: Option<&Path>,
        side_tools: Option<&str>,
    ) -> Result<Value, String> {
        let side_question = side_tools.is_some();
        let _opening = self.opening.lock().map_err(|e| e.to_string())?;
        let cwd = std::fs::canonicalize(cwd).map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                "Project folder does not exist.".to_owned()
            } else {
                format!("Open project {}: {e}", cwd.display())
            }
        })?;
        if !cwd.is_dir() {
            return Err("Project folder does not exist.".into());
        }
        let path = path.map(|p| history::session_path(root, p)).transpose()?;
        if let Some(path) = &path {
            let existing = self
                .sessions
                .lock()
                .unwrap()
                .iter()
                .find_map(|(id, session)| {
                    (session.path.lock().unwrap().as_ref() == Some(path)).then(|| {
                        (
                            id.clone(),
                            session.cwd.clone(),
                            session.client.clone(),
                            session.side_tools.clone(),
                        )
                    })
                });
            if let Some((id, cwd, client, previous_tools)) = existing {
                if previous_tools.as_deref() == side_tools {
                    if !side_question {
                        self.activate(app, Some(&id))?;
                    }
                    let state = client
                        .call_raw(json!({"type":"get_state"}))
                        .map_err(|e| e.to_string())?;
                    return Ok(json!({"id":id,"cwd":cwd,"path":path,"state":state}));
                }
                drop(client);
                self.close(&id)?;
            }
        }
        let id = uuid::Uuid::new_v4().to_string();
        let capture_context = request_capture::context(root, &id);
        let mut process = command(root)?;
        let launch = crate::launch::resolve(root, &cwd)?;
        let async_questions = launch.async_questions && !side_question;
        process.env(
            "OMP_DESKTOP_SIDE_DIR",
            root.join("omp/desktop-side-questions"),
        );
        let swarm_extension = crate::swarm::install(root)?;
        process.env("OMP_DESKTOP_SWARM_DIR", root.join("swarm"));
        process.env(
            "OMP_DESKTOP_SWARM_ENABLED",
            if !side_question && crate::config(root)?["preferences"]["features"]["swarm"] == true {
                "1"
            } else {
                "0"
            },
        );
        process.env("OMP_DESKTOP_REQUEST_CAPTURE_SESSION_ID", &id);
        process
            .current_dir(&cwd)
            .args(["--mode", "rpc-ui"])
            .args(&launch.arguments);
        let restricted_side = matches!(side_tools, Some("none" | "read"));
        if restricted_side {
            process.arg("--no-tools");
            if side_tools == Some("read") {
                process.arg("--tools=read,grep,glob,web_search");
            } else {
                process.arg("--tools=");
            }
        }
        if !restricted_side && !launch.arguments.iter().any(|arg| arg == "--no-tools") {
            process.arg("--extension").arg(swarm_extension);
            process
                .arg("--extension")
                .arg(crate::genui::install_review(root)?);
        }
        if async_questions {
            let overlay = crate::questions::install_overlay(root)?;
            process.arg(format!("--config={}", overlay.display()));
        }
        if let Some(path) = &path {
            process.arg("--session").arg(path);
        }
        let question_app = app.clone();
        let question_session = id.clone();
        let questions = Arc::new(Questions::new(move |event| {
            emit(&question_app, &question_session, event);
        }));
        let mut options = ClientOptions::default();
        if async_questions {
            options.tools.push(questions.tool());
        }
        let diagnostics = RuntimeDiagnostics::attach(&mut process)
            .map_err(|error| format!("准备 OMP 启动信息：{error}"))?;
        let (client, receiver) = Client::spawn(process, options)
            .map_err(|error| diagnostics.error("启动 OMP 并建立 RPC 连接", error))?;
        let job = ProcessJob::attach(client.pid().ok_or("Runtime did not start.")?)
            .map_err(|error| diagnostics.error("关联 OMP 进程", error))?;
        let client = Arc::new(client);
        let state = client
            .call_raw(json!({"type":"get_state"}))
            .map_err(|error| diagnostics.error("读取 OMP 会话状态", error))?;
        let actual_path = state["sessionFile"].as_str().map(PathBuf::from).or(path);
        for frame in [
            json!({"type":"set_ask_dialog","enabled":true}),
            json!({"type":"set_event_filter","events":null,"messageUpdates":"delta"}),
            json!({"type":"set_subagent_subscription","level":"progress"}),
        ] {
            let stage = format!("配置 OMP {}", frame["type"].as_str().unwrap_or("事件订阅"));
            client
                .call_raw(frame)
                .map_err(|error| diagnostics.error(&stage, error))?;
        }
        if let Err(error) =
            request_capture::update_context(&capture_context, actual_path.as_deref())
        {
            eprintln!("更新请求捕获会话信息失败：{error}");
        }
        let settled = Arc::new(AtomicBool::new(
            state["isSettled"].as_bool().unwrap_or(false),
        ));
        let side_running = Arc::new(AtomicBool::new(false));
        let review_pending = Arc::new(Mutex::new(HashSet::new()));
        let swarm = Arc::new(crate::swarm::Control::default());
        let path_cell = Arc::new(Mutex::new(actual_path.clone()));
        let result = json!({"id":id,"cwd":cwd,"path":actual_path,"state":state});
        self.sessions.lock().unwrap().insert(
            id.clone(),
            Session {
                access: Arc::new(SessionAccess::default()),
                client: client.clone(),
                cwd,
                path: path_cell.clone(),
                settled: settled.clone(),
                side_running: side_running.clone(),
                side_tools: side_tools.map(str::to_owned),
                review_pending: review_pending.clone(),
                swarm: swarm.clone(),
                capture_context: capture_context.clone(),
                launch,
                questions,
                _job: job,
            },
        );
        let browser_logins = self.browser_logins.clone();
        let browser_root = root.to_owned();
        let browser_client = Arc::downgrade(&client);
        drop(client);
        if !side_question {
            self.activate(app.clone(), Some(&id))?;
        }
        thread::spawn(move || {
            // 单独消费事件，控制请求不会排在 UI 渲染之后。
            while let Ok(event) = receiver.recv() {
                let mut event = event_value(event);
                if side_question && event.is_object() {
                    event["desktopSideQuestion"] = json!(true);
                }
                if event["type"] == "desktop_jobs_active" {
                    let mut leases = review_pending.lock().unwrap();
                    if event["active"] == true {
                        leases.insert("desktop-jobs".into());
                    } else {
                        leases.remove("desktop-jobs");
                    }
                    drop(leases);
                    if event["active"] == false {
                        app.state::<crate::Desktop>().sessions.release_idle(&app);
                    }
                    continue;
                }
                if let Some(review_id) = crate::genui::review_finish(&event) {
                    review_pending.lock().unwrap().remove(&review_id);
                    emit(&app, &id, event);
                    app.state::<crate::Desktop>().sessions.release_idle(&app);
                    continue;
                }
                if let Some(payload) = crate::swarm::event(&event) {
                    swarm.publish(&payload);
                    let mut event = payload;
                    event["type"] = json!("desktop_swarm");
                    emit(&app, &id, event);
                    app.state::<crate::Desktop>().sessions.release_idle(&app);
                    continue;
                }
                if event["type"] == "extension_ui_request" {
                    if event["method"] == "browser_session" {
                        let Some(client) = browser_client.upgrade() else {
                            break;
                        };
                        browser_logins.start(
                            app.clone(),
                            browser_root.clone(),
                            id.clone(),
                            client,
                            event,
                        );
                        continue;
                    }
                    if event["method"] == "cancel" {
                        browser_logins.cancel(&id, event["targetId"].as_str());
                    }
                }
                match event["type"].as_str().unwrap_or("") {
                    "btw_record" => {
                        side_running.store(btw_running(&event["record"]), Ordering::Release)
                    }
                    "agent_start" => {
                        settled.store(false, Ordering::Release);
                    }
                    "session_settled" => {
                        settled.store(true, Ordering::Release);
                    }
                    "prompt_result" if event["sessionSettled"] == true => {
                        settled.store(true, Ordering::Release);
                    }
                    "session_info_update" => {
                        if let Some(path) = event["sessionFile"].as_str() {
                            *path_cell.lock().unwrap() = Some(path.into());
                            if let Err(error) = request_capture::update_context(
                                &capture_context,
                                Some(Path::new(path)),
                            ) {
                                eprintln!("更新请求捕获会话信息失败：{error}");
                            }
                        }
                    }
                    _ => {}
                }
                let finished = event["type"] == "session_settled"
                    || event["type"] == "prompt_result" && event["sessionSettled"] == true
                    || event["type"] == "btw_record" && !side_running.load(Ordering::Acquire);
                if matches!(
                    event["type"].as_str(),
                    Some("session_settled" | "prompt_result")
                ) && finished
                    && crate::config(&browser_root).is_ok_and(|cfg| {
                        let genui = &cfg["preferences"]["generativeUI"];
                        genui["enabled"] == true
                            && (genui["features"]["autoReview"] == true
                                || genui["features"]["autoRepair"] == true)
                    })
                    && review_pending
                        .lock()
                        .unwrap()
                        .insert("generation-settled".into())
                {
                    // 让后台会话的桌面复查请求先收到结束帧并接管进程寿命。
                    let pending = review_pending.clone();
                    let owner = app.clone();
                    thread::spawn(move || {
                        thread::sleep(Duration::from_secs(3));
                        pending.lock().unwrap().remove("generation-settled");
                        owner
                            .state::<crate::Desktop>()
                            .sessions
                            .release_idle(&owner);
                    });
                }
                emit(&app, &id, event);
                if finished {
                    app.state::<crate::Desktop>().sessions.release_idle(&app);
                }
            }
            browser_logins.cancel(&id, None);
            swarm.close();
            let session = app
                .state::<crate::Desktop>()
                .sessions
                .sessions
                .lock()
                .unwrap()
                .remove(&id);
            if let Some(session) = session {
                emit(
                    &app,
                    &id,
                    json!({"type":"desktop_status","status":"disconnected","desktopSideQuestion":side_question,"path":session.path.lock().unwrap().as_ref().filter(|path| path.is_file())}),
                );
                thread::spawn(move || drop(session));
            }
        });
        Ok(result)
    }

    pub fn swarm_control(&self, id: &str, action: &str, args: Value) -> Result<Value, String> {
        let (client, swarm, access) = {
            let sessions = self.sessions.lock().unwrap();
            let session = sessions.get(id).ok_or("请重新连接会话后使用协作功能。")?;
            (
                session.client.clone(),
                session.swarm.clone(),
                session.access.clone(),
            )
        };
        let _access = access.gate.read().map_err(|error| error.to_string())?;
        if access.deleting.load(Ordering::Acquire) {
            return Err("正在删除会话，请等待操作结束。".into());
        }
        control_swarm(&client, &swarm, action, args)
    }

    pub fn swarm_enabled(&self, app: &AppHandle, enabled: bool) {
        let ids: Vec<_> = self.sessions.lock().unwrap().keys().cloned().collect();
        for id in ids {
            if let Err(error) =
                self.swarm_control(&id, if enabled { "enable" } else { "disable" }, json!({}))
            {
                emit(
                    app,
                    &id,
                    json!({"type":"notice","level":"error","message":format!("协作设置已保存，当前连接未能应用：{error}。请重新连接。宿主中的新连接将使用已保存设置。" )}),
                );
            }
        }
    }

    pub fn rpc(&self, app: AppHandle, id: &str, frame: Value) -> Result<Value, String> {
        self.rpc_request(app, id, frame, None)
    }

    fn rpc_request(
        &self,
        app: AppHandle,
        id: &str,
        frame: Value,
        question_id: Option<&str>,
    ) -> Result<Value, String> {
        let (
            client,
            settled,
            side_running,
            review_pending,
            path_cell,
            capture_context,
            questions,
            access,
        ) = {
            let sessions = self.sessions.lock().unwrap();
            let session = sessions
                .get(id)
                .ok_or("Session is closed. Reopen it to continue.")?;
            (
                session.client.clone(),
                session.settled.clone(),
                session.side_running.clone(),
                session.review_pending.clone(),
                session.path.clone(),
                session.capture_context.clone(),
                session.questions.clone(),
                session.access.clone(),
            )
        };
        let _access = access.gate.read().map_err(|error| error.to_string())?;
        if access.deleting.load(Ordering::Acquire) {
            return Err("Conversation deletion is in progress. Retry after it finishes.".into());
        }
        let review_control = crate::genui::review_control(&frame);
        let is_prompt = review_control.is_none()
            && matches!(
                frame["type"].as_str(),
                Some("prompt" | "abort_and_prompt" | "steer" | "follow_up")
            );
        if is_prompt {
            settled.store(false, Ordering::Release);
            if let Err(error) = request_capture::update_context(
                &capture_context,
                path_cell.lock().unwrap().as_deref(),
            ) {
                eprintln!("更新请求捕获会话信息失败：{error}");
            }
        }
        let command_type = frame["type"].as_str().unwrap_or("").to_owned();
        let starting_side = command_type == "btw" && !side_running.swap(true, Ordering::AcqRel);
        if let Some((id, false)) = &review_control {
            review_pending.lock().unwrap().insert(id.clone());
        }
        let clears_questions = matches!(
            command_type.as_str(),
            "abort"
                | "abort_and_prompt"
                | "abort_and_restore_queue"
                | "new_session"
                | "open_session"
                | "switch_session"
        );
        let send = || match question_id {
            Some(question_id) => {
                questions.wait_response(question_id, Duration::from_secs(30), || {
                    client.begin_raw(frame).map_err(|e| e.to_string())
                })
            }
            None => client.call_raw(frame).map_err(|e| e.to_string()),
        };
        let result = if clears_questions {
            questions.interrupt(send)
        } else {
            send()
        };
        if starting_side && result.is_err() {
            side_running.store(false, Ordering::Release);
        }
        if let Some((id, cancel)) = review_control
            && (cancel
                || !result
                    .as_ref()
                    .is_ok_and(|value| value["agentInvoked"] == false))
        {
            review_pending.lock().unwrap().remove(&id);
        }
        if let Ok(value) = &result {
            if is_prompt && value["agentInvoked"] == false {
                settled.store(true, Ordering::Release);
            }
            if command_type != "desktop_fork_context"
                && let Some(path) = value["sessionFile"].as_str()
            {
                *path_cell.lock().unwrap() = Some(path.into());
                if let Err(error) =
                    request_capture::update_context(&capture_context, Some(Path::new(path)))
                {
                    eprintln!("更新请求捕获会话信息失败：{error}");
                }
            }
        }
        if is_prompt && result.is_err() || command_type == "get_state" {
            let state = if command_type == "get_state" {
                result.as_ref().ok().cloned()
            } else {
                client.call_raw(json!({"type":"get_state"})).ok()
            };
            if let Some(state) = state {
                settled.store(
                    state["isSettled"].as_bool().unwrap_or(false),
                    Ordering::Release,
                );
            }
        }
        drop(client);
        self.release_idle(&app);
        result
    }

    pub fn providers_config(&self, root: &Path, request: &Value) -> Result<Value, String> {
        let cwd = request["cwd"].as_str().ok_or("Choose a project first.")?;
        let agent_dir = crate::launch::resolve(root, Path::new(cwd))?.agent_dir;
        let mut result = crate::providers::config(root, request, &agent_dir)?;
        if matches!(request["operation"].as_str(), Some("save" | "delete")) {
            let clients: Vec<_> = self
                .sessions
                .lock()
                .unwrap()
                .values()
                .filter(|session| session.launch.agent_dir == agent_dir)
                .map(|session| session.client.clone())
                .collect();
            let mut errors = Vec::new();
            for client in clients {
                match client.call_raw(
                    json!({"type":"desktop_manage","resource":"models","action":"refresh"}),
                ) {
                    Ok(value) => {
                        if let Some(error) = value["error"].as_str() {
                            errors.push(error.to_owned());
                        }
                    }
                    Err(error) => errors.push(error.to_string()),
                }
            }
            if !errors.is_empty() {
                errors.sort();
                errors.dedup();
                result["refreshErrors"] = json!(errors);
            }
        }
        Ok(result)
    }

    pub fn ui(&self, app: AppHandle, id: &str, mut response: Value) -> Result<Value, String> {
        response["type"] = json!("extension_ui_response");
        let (client, questions, access) = {
            let sessions = self.sessions.lock().unwrap();
            let session = sessions.get(id).ok_or("Session is closed.")?;
            (
                session.client.clone(),
                session.questions.clone(),
                session.access.clone(),
            )
        };
        if let Some(result) = questions.respond(&response, |message| {
            self.rpc_request(
                app.clone(),
                id,
                json!({"type":"prompt","message":message,"streamingBehavior":"steer"}),
                response["id"].as_str(),
            )
        }) {
            drop(client);
            self.release_idle(&app);
            return result;
        }
        let _access = access.gate.read().map_err(|error| error.to_string())?;
        if access.deleting.load(Ordering::Acquire) {
            return Err("Conversation deletion is in progress. Retry after it finishes.".into());
        }
        client
            .send(&RpcInbound::from_value(response).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        Ok(Value::Null)
    }

    pub fn close(&self, id: &str) -> Result<Value, String> {
        let session = {
            let mut sessions = self.sessions.lock().unwrap();
            if let Some(session) = sessions.get(id) {
                if session.swarm.busy() {
                    return Err("协作成员仍在工作，请先暂停协作后关闭。".into());
                }
                if !session.settled.load(Ordering::Acquire) {
                    return Err(
                        "This session still has active work. Stop it before closing.".into(),
                    );
                }
            }
            sessions.remove(id)
        };
        self.browser_logins.cancel(id, None);
        let path = session.as_ref().and_then(|session| {
            session
                .path
                .lock()
                .unwrap()
                .as_ref()
                .filter(|path| path.is_file())
                .cloned()
        });
        drop(session);
        Ok(json!({"path": path}))
    }

    pub fn delete_history(
        &self,
        app: &AppHandle,
        root: &Path,
        request: &Value,
    ) -> Result<Value, String> {
        let _opening = self.opening.lock().map_err(|error| error.to_string())?;
        let target = crate::session_library::validate_delete(root, request)?;
        let targets: Vec<_> = self
            .sessions
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, session)| {
                session.path.lock().unwrap().as_ref().is_some_and(|path| {
                    path.canonicalize().unwrap_or_else(|_| path.clone()) == target
                })
            })
            .map(|(id, session)| {
                (
                    id.clone(),
                    session.client.clone(),
                    session.access.clone(),
                    session.questions.clone(),
                    session.swarm.clone(),
                )
            })
            .collect();
        let terminal_ids: Vec<_> = self
            .terminals
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, (_, path))| {
                path.as_ref().is_some_and(|path| {
                    path.canonicalize().unwrap_or_else(|_| path.clone()) == target
                })
            })
            .map(|(id, _)| id.clone())
            .collect();
        for id in terminal_ids {
            self.terminal_close(&id)?;
            emit(
                app,
                &id,
                json!({"type":"desktop_status","status":"released","path":target}),
            );
        }
        let mut reset = DeleteAccess {
            gates: targets
                .iter()
                .map(|(_, _, access, _, _)| access.clone())
                .collect(),
            committed: false,
        };
        for access in &reset.gates {
            access.deleting.store(true, Ordering::Release);
        }
        // 先解除等待确认，再等已有 RPC 退出；不再允许新请求写入这个会话。
        for (_, client, _, questions, _) in &targets {
            questions.interrupt(|| {
                client
                    .call_raw(json!({"type":"abort"}))
                    .map_err(|error| error.to_string())
            })?;
        }
        let _guards: Vec<_> = reset
            .gates
            .iter()
            .map(|access| access.gate.write().map_err(|error| error.to_string()))
            .collect::<Result<_, _>>()?;
        // 独占删除期间结清成员，避免禁用后又被并发请求重新启动。
        for (_, client, _, _, swarm) in &targets {
            control_swarm(client, swarm, "disable", json!({}))?;
            client
                .call_raw(json!({"type":"btw_cancel"}))
                .map_err(|error| error.to_string())?;
            let deadline = Instant::now() + Duration::from_secs(5);
            loop {
                let state = client
                    .call_raw(json!({"type":"get_state"}))
                    .map_err(|error| error.to_string())?;
                if state["isSettled"] == true {
                    break;
                }
                if Instant::now() >= deadline {
                    return Err("Conversation is still stopping. Retry deletion shortly.".into());
                }
                thread::sleep(Duration::from_millis(50));
            }
        }
        // 文件回收失败时保留同一连接；成功后才移除运行时和界面身份。
        let result = crate::session_library::delete_session(root, request)?;
        for (id, _, _, _, _) in &targets {
            let removed = self.sessions.lock().unwrap().remove(id);
            self.browser_logins.cancel(id, None);
            emit(
                app,
                id,
                json!({"type":"desktop_status","status":"released","path":null}),
            );
            drop(removed);
        }
        reset.committed = true;
        Ok(result)
    }

    pub fn shutdown(&self) {
        for id in self.sessions.lock().unwrap().keys() {
            self.browser_logins.cancel(id, None);
        }
        let clients: Vec<_> = self
            .sessions
            .lock()
            .unwrap()
            .values()
            .map(|s| (s.client.clone(), s.questions.clone(), s.swarm.clone()))
            .collect();
        let handles: Vec<_> = clients
            .into_iter()
            .map(|(client, questions, swarm)| {
                thread::spawn(move || {
                    questions.close();
                    let _ = control_swarm(&client, &swarm, "disable", json!({}));
                    let _ = client.call_raw(json!({"type":"abort"}));
                })
            })
            .collect();
        for handle in handles {
            let _ = handle.join();
        }
        let until = Instant::now() + Duration::from_secs(5);
        while Instant::now() < until
            && self
                .sessions
                .lock()
                .unwrap()
                .values()
                .any(|s| !s.settled.load(Ordering::Acquire))
        {
            thread::sleep(Duration::from_millis(50));
        }
        let sessions = std::mem::take(&mut *self.sessions.lock().unwrap());
        drop(sessions);
        let terminals = std::mem::take(&mut *self.terminals.lock().unwrap());
        drop(terminals);
    }

    pub fn terminal_open(
        &self,
        app: AppHandle,
        root: &Path,
        id: &str,
        cols: u16,
        rows: u16,
    ) -> Result<Value, String> {
        let _opening = self.opening.lock().map_err(|error| error.to_string())?;
        let (cwd, path, launch_args) = {
            let sessions = self.sessions.lock().unwrap();
            let session = sessions.get(id).ok_or("Open a session first.")?;
            if session.swarm.busy() {
                return Err("请先暂停协作，再切换到此会话的终端界面。".into());
            }
            if !session.settled.load(Ordering::Acquire) {
                return Err("Stop the active work before opening its TUI.".into());
            }
            let state = session
                .client
                .call_raw(json!({"type":"get_state"}))
                .map_err(|e| e.to_string())?;
            let path = state["sessionFile"].as_str().map(PathBuf::from).or(session
                .path
                .lock()
                .unwrap()
                .clone());
            (session.cwd.clone(), path, session.launch.arguments.clone())
        };
        let executable = storage::current_runtime(root)?.ok_or("Install OMP first.")?;
        let mut managed = crate::platform::open_pty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })?;
        let mut reader = managed.reader()?;
        let mut cmd = CommandBuilder::new(executable);
        cmd.cwd(cwd);
        cmd.args(launch_args);
        for (name, value) in runtime_environment(root) {
            cmd.env(name, value);
        }
        cmd.env("OMP_DESKTOP_MANAGED_RESOURCES", "1");
        let terminal_path = path.clone();
        if let Some(path) = path {
            cmd.arg("--session");
            cmd.arg(path);
        }
        // 先准备终端资源，再释放 RPC 写者，避免预检失败打断会话。
        self.close(id)?;
        managed.spawn([cmd])?;
        self.terminals
            .lock()
            .unwrap()
            .insert(id.to_owned(), (managed, terminal_path));
        let session_id = id.to_owned();
        thread::spawn(move || {
            let mut buf = [0u8; 8192];
            let mut pending = Vec::new();
            loop {
                let Ok(size) = reader.read(&mut buf) else {
                    break;
                };
                if size == 0 {
                    break;
                }
                pending.extend_from_slice(&buf[..size]);
                let length = match std::str::from_utf8(&pending) {
                    Ok(_) => pending.len(),
                    Err(e) => e.valid_up_to(),
                };
                if length > 0 {
                    let data = String::from_utf8_lossy(&pending[..length]).into_owned();
                    pending.drain(..length);
                    emit(
                        &app,
                        &session_id,
                        json!({"type":"terminal_data","data":data}),
                    );
                }
                if pending.len() > 4 {
                    let data = String::from_utf8_lossy(&pending).into_owned();
                    pending.clear();
                    emit(
                        &app,
                        &session_id,
                        json!({"type":"terminal_data","data":data}),
                    );
                }
            }
            emit(&app, &session_id, json!({"type":"terminal_exit"}));
        });
        Ok(json!({"id":id}))
    }

    pub fn terminal_write(&self, id: &str, data: &str) -> Result<Value, String> {
        let mut terminals = self.terminals.lock().unwrap();
        let terminal = terminals.get_mut(id).ok_or("Terminal is closed.")?;
        terminal.0.write(data.as_bytes())?;
        Ok(Value::Null)
    }
    pub fn terminal_resize(&self, id: &str, cols: u16, rows: u16) -> Result<Value, String> {
        self.terminals
            .lock()
            .unwrap()
            .get(id)
            .ok_or("Terminal is closed.")?
            .0
            .resize(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| e.to_string())?;
        Ok(Value::Null)
    }
    pub fn terminal_close(&self, id: &str) -> Result<Value, String> {
        let terminal = self.terminals.lock().unwrap().remove(id);
        if let Some((mut terminal, _)) = terminal {
            terminal.close()?;
        }
        Ok(Value::Null)
    }
}
