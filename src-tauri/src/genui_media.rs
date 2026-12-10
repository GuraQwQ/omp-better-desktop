use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};
use tauri::http::{Request, Response, StatusCode, header};

#[derive(Clone)]
enum Source {
    Image {
        session: PathBuf,
        entry: String,
        block: usize,
    },
    Video(PathBuf),
}
type Media = (&'static str, Source, Instant);
fn sources() -> &'static Mutex<HashMap<String, Media>> {
    static MEDIA: OnceLock<Mutex<HashMap<String, Media>>> = OnceLock::new();
    MEDIA.get_or_init(Default::default)
}

fn image_type(mime: &Value) -> Option<&'static str> {
    Some(match mime.as_str()? {
        "image/png" => "image/png",
        "image/jpeg" => "image/jpeg",
        "image/gif" => "image/gif",
        "image/webp" => "image/webp",
        "image/avif" => "image/avif",
        _ => return None,
    })
}

fn video_type(path: &Path) -> Option<&'static str> {
    Some(
        match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
            "mp4" | "m4v" => "video/mp4",
            "mov" => "video/quicktime",
            "webm" => "video/webm",
            "ogv" => "video/ogg",
            "mkv" => "video/x-matroska",
            _ => return None,
        },
    )
}

pub fn catalog(root: &Path, session: &Path) -> Result<Value, String> {
    static SALT: OnceLock<uuid::Uuid> = OnceLock::new();
    let session = crate::history::session_path(root, session)?;
    let salt = SALT.get_or_init(uuid::Uuid::new_v4);
    let mut items = Vec::new();
    crate::history::visit_messages(root, &session, |message, row| {
        let Some(entry) = row["id"].as_str() else {
            return;
        };
        let skill = row["customType"] == "skill-prompt" && row["attribution"] == "user";
        if !skill
            && (message["role"] != "user"
                || message["synthetic"] == true
                || message["parentIrc"].is_object())
        {
            return;
        }
        let content = if skill {
            &row["content"]
        } else {
            &message["content"]
        };
        let text: String = if skill {
            row["details"]["prompt"].as_str().unwrap_or_default().into()
        } else if let Some(text) = content.as_str() {
            text.into()
        } else {
            content
                .as_array()
                .into_iter()
                .flatten()
                .filter(|block| block["type"] == "text")
                .filter_map(|block| block["text"].as_str())
                .collect::<Vec<_>>()
                .join("\n")
        };
        let metadata = text
            .lines()
            .filter_map(|line| line.strip_prefix("[omp-desktop-media] "))
            .filter_map(|line| serde_json::from_str::<Value>(line).ok())
            .last()
            .unwrap_or_default();
        let key = metadata["key"]
            .as_str()
            .filter(|id| uuid::Uuid::parse_str(id).is_ok())
            .unwrap_or(entry);
        let mut add = |id: String, name: &str, kind: &str, mime: &'static str, source: Source| {
            let mut hash = Sha256::new();
            hash.update(salt.as_bytes());
            hash.update(session.to_string_lossy().as_bytes());
            hash.update(entry.as_bytes());
            hash.update(id.as_bytes());
            let token = format!("{:x}", hash.finalize());
            items.push((
                json!({"id":id,"name":name,"kind":kind,"token":token}),
                token,
                mime,
                source,
            ));
        };
        for (index, (block, value)) in content
            .as_array()
            .into_iter()
            .flatten()
            .enumerate()
            .filter(|(_, value)| value["type"] == "image")
            .enumerate()
        {
            if let Some(mime) = image_type(&value["mimeType"]) {
                let name = format!("image-{}", index + 1);
                add(
                    format!("{key}-i{index}"),
                    metadata["images"][index].as_str().unwrap_or(&name),
                    "image",
                    mime,
                    Source::Image {
                        session: session.clone(),
                        entry: entry.into(),
                        block,
                    },
                );
            }
        }
        let references: Vec<_> = text
            .lines()
            .filter_map(|line| {
                let reference =
                    serde_json::from_str::<String>(line.strip_prefix("@\"").map(|_| &line[1..])?)
                        .ok()?;
                video_type(Path::new(&reference))?;
                Some(reference)
            })
            .collect();
        let paths: Vec<_> = metadata["videos"]
            .as_array()
            .map(|videos| videos.iter().filter_map(Value::as_str).collect())
            .unwrap_or_else(|| references.iter().map(String::as_str).collect());
        for (index, reference) in paths.into_iter().enumerate() {
            let path = Path::new(reference);
            if !path.is_absolute()
                || !references.iter().any(|value| {
                    Path::new(value) == path
                        || value.replace('\\', "/") == reference.replace('\\', "/")
                })
            {
                continue;
            }
            let (Some(mime), Ok(real)) = (video_type(path), path.canonicalize()) else {
                continue;
            };
            if !real.is_file() {
                continue;
            }
            let name = path.file_name().unwrap_or_default().to_string_lossy();
            add(
                format!("{key}-v{index}"),
                &name,
                "video",
                mime,
                Source::Video(real),
            );
        }
    })?;
    let mut registry = sources().lock().map_err(|error| error.to_string())?;
    registry.retain(|_, item| item.2.elapsed() < Duration::from_secs(3600));
    let now = Instant::now();
    Ok(Value::Array(
        items
            .into_iter()
            .map(|(item, token, mime, source)| {
                registry.insert(token, (mime, source, now));
                item
            })
            .collect(),
    ))
}

fn range(value: &str, len: u64) -> Option<(u64, u64)> {
    let (start, end) = value.strip_prefix("bytes=")?.split_once('-')?;
    let (start, end) = if start.is_empty() {
        let tail = end.parse::<u64>().ok()?;
        (len.saturating_sub(tail), len.checked_sub(1)?)
    } else {
        let start = start.parse::<u64>().ok()?;
        let end = if end.is_empty() {
            len.checked_sub(1)?
        } else {
            end.parse::<u64>().ok()?.min(len.checked_sub(1)?)
        };
        (start, end)
    };
    (start <= end && start < len)
        .then_some((start, end.min(start.saturating_add(4 * 1024 * 1024 - 1))))
}

pub fn response(root: &Path, token: &str, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let miss = || {
        Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(Vec::new())
            .unwrap()
    };
    let Some((mime, source, _)) = sources().lock().ok().and_then(|mut registry| {
        let item = registry.get_mut(token)?;
        item.2 = Instant::now();
        Some(item.clone())
    }) else {
        return miss();
    };
    let headers = || {
        Response::builder()
            .header(header::CONTENT_TYPE, mime)
            .header(header::CONTENT_SECURITY_POLICY, "default-src 'none'")
            .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
    };
    match source {
        Source::Image {
            session,
            entry,
            block,
        } => {
            let Some(data) = crate::history::media_image(root, &session, &entry, block)
                .ok()
                .flatten()
            else {
                return miss();
            };
            let Ok(bytes) = STANDARD.decode(data) else {
                return miss();
            };
            headers()
                .header(header::CONTENT_LENGTH, bytes.len())
                .body(if request.method() == "HEAD" {
                    Vec::new()
                } else {
                    bytes
                })
                .unwrap()
        }
        Source::Video(path) => {
            let Ok(mut file) = File::open(path) else {
                return miss();
            };
            let Ok(metadata) = file.metadata() else {
                return miss();
            };
            let len = metadata.len();
            let mut headers = headers().header(header::ACCEPT_RANGES, "bytes");
            let head = request.method() == "HEAD";
            let bytes = request
                .headers()
                .get(header::RANGE)
                .and_then(|value| value.to_str().ok());
            let (start, count) = if let Some(bytes) = bytes {
                let Some((start, end)) = range(bytes, len) else {
                    return headers
                        .status(StatusCode::RANGE_NOT_SATISFIABLE)
                        .header(header::CONTENT_RANGE, format!("bytes */{len}"))
                        .body(Vec::new())
                        .unwrap();
                };
                headers = headers
                    .status(StatusCode::PARTIAL_CONTENT)
                    .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{len}"));
                (start, end - start + 1)
            } else {
                // 浏览器播放时使用 Range，请求整个大型文件时先由播放器请求分片。
                if !head && len > 64 * 1024 * 1024 {
                    return headers
                        .status(StatusCode::PAYLOAD_TOO_LARGE)
                        .body(Vec::new())
                        .unwrap();
                }
                (0, len)
            };
            let mut data = Vec::new();
            if !head
                && (file.seek(SeekFrom::Start(start)).is_err()
                    || file.take(count).read_to_end(&mut data).is_err()
                    || data.len() as u64 != count)
            {
                return miss();
            }
            headers
                .header(header::CONTENT_LENGTH, count)
                .body(data)
                .unwrap()
        }
    }
}
