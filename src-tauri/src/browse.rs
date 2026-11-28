use crate::{launch, load, platform};
use serde_json::{Value, json};
use std::{
    fs::{self, OpenOptions},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

const SUPPORTED: bool = cfg!(all(target_os = "windows", target_arch = "x86_64"));

fn executable(root: &Path) -> PathBuf {
    platform::external_path(&root.join("community/browse/browse.exe"))
}

pub fn status(root: &Path, profile: &launch::ResolvedLaunch) -> Result<Value, String> {
    let executable = executable(root);
    let config = load(&profile.agent_dir.join("mcp.json"), json!({}))?;
    let registered = &config["mcpServers"]["browse"];
    let home = platform::external_path(&root.join("community/browse/state"));
    let env = &registered["env"];
    let managed = registered["command"].as_str().map(Path::new) == Some(executable.as_path())
        && registered["args"] == json!(["mcp"])
        && env["OPENCODE_BROWSER_HOME"].as_str().map(Path::new) == Some(home.as_path())
        && env["OPENCODE_BROWSER_PORT"] == "19995"
        && env["OPENCODE_BROWSER_AUTO_UPDATE"] == "off";
    let disabled = config["disabledServers"]
        .as_array()
        .is_some_and(|names| names.iter().any(|name| name == "browse"));
    Ok(json!({
        "supported": SUPPORTED,
        "installed": executable.is_file(),
        "enabled": managed && registered["enabled"] != false && !disabled,
        "conflict": !registered.is_null() && !managed,
        "command": managed.then_some(executable),
    }))
}

pub fn pair(root: &Path, cwd: &Path, profile: &launch::ResolvedLaunch) -> Result<Value, String> {
    let status = status(root, profile)?;
    if status["installed"] != true || status["enabled"] != true {
        return Err("请先启用 Browse。 / Enable Browse first.".into());
    }
    let directory = root.join("cache/community/temp");
    fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    let capture = directory.join(format!("browse-pair-{}.log", uuid::Uuid::new_v4()));
    // Windows 的后台中继可能继承配对进程的管道句柄，使用短期文件读取已退出进程的输出。
    let output = (|| -> std::io::Result<String> {
        let stdout = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&capture)?;
        let stderr = stdout.try_clone()?;
        platform::hidden(
            Command::new(executable(root))
                .args(["pair", "--wait-seconds", "0"])
                .current_dir(platform::external_path(cwd))
                .env(
                    "OPENCODE_BROWSER_HOME",
                    platform::external_path(&root.join("community/browse/state")),
                )
                .env("OPENCODE_BROWSER_AUTO_UPDATE", "off")
                .env("OPENCODE_BROWSER_PORT", "19995")
                .stdin(Stdio::null())
                .stdout(stdout)
                .stderr(stderr),
        )
        .status()?;
        fs::read_to_string(&capture)
    })();
    let _ = fs::remove_file(&capture);
    let output = output.map_err(|error| error.to_string())?;
    // 零秒等待用于立即返回配对码，上游此时返回 1 表示尚未配对。
    let code = output
        .lines()
        .find_map(|line| line.strip_prefix("Pairing code: "))
        .filter(|code| {
            code.len() == 9
                && code.as_bytes()[4] == b'-'
                && code.bytes().enumerate().all(|(index, byte)| {
                    index == 4 || byte.is_ascii_uppercase() || byte.is_ascii_digit()
                })
        });
    match code {
        Some(code) => Ok(json!({"code": code})),
        None => {
            let error = output.trim();
            Err(if error.is_empty() {
                "无法生成 Browse 配对码，请重试。 / Could not generate a Browse pairing code."
                    .into()
            } else {
                error.to_owned()
            })
        }
    }
}
