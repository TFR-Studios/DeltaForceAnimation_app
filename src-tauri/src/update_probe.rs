/* ============================================================================
 * Android 原生更新探测(只在 target_os = "android" 编译)
 *
 * 为什么走 Rust/JNI 而不是让 WebView 自己 fetch:
 *   · raw.gitcode.com 的静态清单没有 CORS 头,WebView 读不到正文;
 *   · GitCode 匿名 API 走公共配额,被打满时 429;而静态 CDN 不吃配额。
 * 这里用 Android 自带的 java.net.HttpURLConnection 发 GET / HEAD(系统 TLS 与代理),
 * 不新增任何 Cargo 依赖;调用的 JNI 线程由 spawn_blocking 提供,不阻塞界面线程。
 * 顺序与 Electron 主进程一致:GitCode 静态清单 → GitCode API → GitHub API。
 * ========================================================================== */
use jni::errors::Error as JniError;
use jni::objects::{JValue};
use jni::{JNIEnv, JavaVM};
use ndk_context;
use serde_json::{json, Value};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::update_manifest::{
    GITHUB_RELEASES_API, GITCODE_RELEASES_API, is_newer_version, manifest_request_url,
    release_from_package_json, setup_asset_url,
};

fn jfailed(env: &mut JNIEnv<'_>, what: &str, e: JniError) -> String {
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_describe();
        let _ = env.exception_clear();
        format!("{what}:Java 侧抛出异常(详见 logcat 的 RustStdoutStderr)")
    } else {
        format!("{what}:{e}")
    }
}

/// GET 文本;非 2xx 一律报 `HTTP <code>`,响应超过 max_bytes 直接中止。
fn http_get(url: &str, timeout_ms: i32, max_bytes: usize) -> Result<String, String> {
    let ctx = ndk_context::android_context();
    let vm = match unsafe { JavaVM::from_raw(ctx.vm().cast()) } {
        Ok(v) => v,
        Err(e) => return Err(format!("取 JavaVM 失败:{e}")),
    };
    let mut env = match vm.attach_current_thread() {
        Ok(v) => v,
        Err(e) => return Err(format!("attach 当前线程失败:{e}")),
    };
    let jurl = match env.new_string(url) {
        Ok(v) => v,
        Err(e) => return Err(jfailed(&mut env, "new_string", e)),
    };
    let url_obj = match env.new_object("java/net/URL", "(Ljava/lang/String;)V", &[JValue::Object(&jurl)]) {
        Ok(v) => v,
        Err(e) => return Err(jfailed(&mut env, "构造 URL", e)),
    };
    let conn = match env
        .call_method(&url_obj, "openConnection", "()Ljava/net/URLConnection;", &[])
        .and_then(|v| v.l())
    {
        Ok(v) => v,
        Err(e) => return Err(jfailed(&mut env, "openConnection", e)),
    };

    let result = (|| -> Result<String, String> {
        let t = match env.new_string("GET") {
            Ok(v) => v,
            Err(e) => return Err(jfailed(&mut env, "new_string(GET)", e)),
        };
        if let Err(e) = env.call_method(&conn, "setRequestMethod", "(Ljava/lang/String;)V", &[JValue::Object(&t)]) {
            return Err(jfailed(&mut env, "setRequestMethod(GET)", e));
        }
        if let Err(e) = env.call_method(&conn, "setConnectTimeout", "(I)V", &[JValue::Int(timeout_ms)]) {
            return Err(jfailed(&mut env, "setConnectTimeout", e));
        }
        if let Err(e) = env.call_method(&conn, "setReadTimeout", "(I)V", &[JValue::Int(timeout_ms)]) {
            return Err(jfailed(&mut env, "setReadTimeout", e));
        }
        for (k, v) in [
            ("Accept", "application/json"),
            ("Cache-Control", "no-cache"),
            ("User-Agent", "DeltaForceAnimationEditor/Android"),
        ] {
            let jk = match env.new_string(k) {
                Ok(x) => x,
                Err(e) => return Err(jfailed(&mut env, "new_string(header)", e)),
            };
            let jv = match env.new_string(v) {
                Ok(x) => x,
                Err(e) => return Err(jfailed(&mut env, "new_string(header value)", e)),
            };
            if let Err(e) = env.call_method(
                &conn,
                "setRequestProperty",
                "(Ljava/lang/String;Ljava/lang/String;)V",
                &[JValue::Object(&jk), JValue::Object(&jv)],
            ) {
                return Err(jfailed(&mut env, "setRequestProperty", e));
            }
        }
        let code = match env.call_method(&conn, "getResponseCode", "()I", &[]).and_then(|v| v.i()) {
            Ok(v) => v,
            Err(e) => return Err(jfailed(&mut env, "getResponseCode", e)),
        };
        if !(200..300).contains(&code) {
            return Err(format!("HTTP {code}"));
        }
        let stream = match env
            .call_method(&conn, "getInputStream", "()Ljava/io/InputStream;", &[])
            .and_then(|v| v.l())
        {
            Ok(v) => v,
            Err(e) => return Err(jfailed(&mut env, "getInputStream", e)),
        };
        let buf = match env.new_byte_array(8192) {
            Ok(v) => v,
            Err(e) => return Err(jfailed(&mut env, "new_byte_array", e)),
        };
        let mut bytes: Vec<u8> = Vec::new();
        loop {
            let n = match env
                .call_method(&stream, "read", "([B)I", &[JValue::Object(&buf)])
                .and_then(|v| v.i())
            {
                Ok(v) => v,
                Err(e) => return Err(jfailed(&mut env, "InputStream.read", e)),
            };
            if n <= 0 {
                break;
            }
            let n = n as usize;
            if bytes.len() + n > max_bytes {
                let _ = env.call_method(&stream, "close", "()V", &[]);
                return Err("返回内容过大".to_string());
            }
            let mut chunk = vec![0i8; n];
            if let Err(e) = env.get_byte_array_region(&buf, 0, &mut chunk) {
                return Err(jfailed(&mut env, "复制响应字节", e));
            }
            bytes.extend(chunk.into_iter().map(|b| b as u8));
        }
        let _ = env.call_method(&stream, "close", "()V", &[]);
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    })();
    let _ = env.call_method(&conn, "disconnect", "()V", &[]);
    result
}

/// HEAD 只看状态码(用于确认静态清单指向的安装包真的已上传),不下载正文。
fn http_head_status(url: &str, timeout_ms: i32) -> Result<u16, String> {
    let ctx = ndk_context::android_context();
    let vm = match unsafe { JavaVM::from_raw(ctx.vm().cast()) } {
        Ok(v) => v,
        Err(e) => return Err(format!("取 JavaVM 失败:{e}")),
    };
    let mut env = match vm.attach_current_thread() {
        Ok(v) => v,
        Err(e) => return Err(format!("attach 当前线程失败:{e}")),
    };
    let jurl = match env.new_string(url) {
        Ok(v) => v,
        Err(e) => return Err(jfailed(&mut env, "new_string", e)),
    };
    let url_obj = match env.new_object("java/net/URL", "(Ljava/lang/String;)V", &[JValue::Object(&jurl)]) {
        Ok(v) => v,
        Err(e) => return Err(jfailed(&mut env, "构造 URL", e)),
    };
    let conn = match env
        .call_method(&url_obj, "openConnection", "()Ljava/net/URLConnection;", &[])
        .and_then(|v| v.l())
    {
        Ok(v) => v,
        Err(e) => return Err(jfailed(&mut env, "openConnection", e)),
    };
    let result = (|| -> Result<u16, String> {
        let t = match env.new_string("HEAD") {
            Ok(v) => v,
            Err(e) => return Err(jfailed(&mut env, "new_string(HEAD)", e)),
        };
        if let Err(e) = env.call_method(&conn, "setRequestMethod", "(Ljava/lang/String;)V", &[JValue::Object(&t)]) {
            return Err(jfailed(&mut env, "setRequestMethod(HEAD)", e));
        }
        if let Err(e) = env.call_method(&conn, "setConnectTimeout", "(I)V", &[JValue::Int(timeout_ms)]) {
            return Err(jfailed(&mut env, "setConnectTimeout", e));
        }
        if let Err(e) = env.call_method(&conn, "setReadTimeout", "(I)V", &[JValue::Int(timeout_ms)]) {
            return Err(jfailed(&mut env, "setReadTimeout", e));
        }
        let key = match env.new_string("User-Agent") {
            Ok(v) => v,
            Err(e) => return Err(jfailed(&mut env, "new_string(UA key)", e)),
        };
        let ua = match env.new_string("DeltaForceAnimationEditor/Android") {
            Ok(v) => v,
            Err(e) => return Err(jfailed(&mut env, "new_string(UA)", e)),
        };
        if let Err(e) = env.call_method(
            &conn,
            "setRequestProperty",
            "(Ljava/lang/String;Ljava/lang/String;)V",
            &[JValue::Object(&key), JValue::Object(&ua)],
        ) {
            return Err(jfailed(&mut env, "setRequestProperty(UA)", e));
        }
        let code = match env.call_method(&conn, "getResponseCode", "()I", &[]).and_then(|v| v.i()) {
            Ok(v) => v,
            Err(e) => return Err(jfailed(&mut env, "getResponseCode(HEAD)", e)),
        };
        Ok(code as u16)
    })();
    let _ = env.call_method(&conn, "disconnect", "()V", &[]);
    result
}

/// 发一次 GET 并解析 JSON;错误统一带上前缀,写入 tried。
fn get_json(url: &str, timeout_ms: i32, max_bytes: usize) -> Result<Value, String> {
    let body = http_get(url, timeout_ms, max_bytes)?;
    serde_json::from_str::<Value>(&body).map_err(|e| format!("返回内容不是 JSON: {e}"))
}

/// 完整探测:GitCode 静态清单 → GitCode API → GitHub API。永不 panic;失败也返回结构化结果。
pub fn check_update(current: &str) -> Value {
    let mut tried: Vec<String> = Vec::new();
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let static_url = manifest_request_url(now_ms);
    match http_get(&static_url, 6000, 262_144).and_then(|body| release_from_package_json(&body)) {
        Ok(release) => {
            let tag = release
                .get("tag_name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let mut ready = true;
            if is_newer_version(&tag, current) {
                ready = match setup_asset_url(&release) {
                    Some(url) => http_head_status(&url, 6000)
                        .map(|code| (200..300).contains(&code))
                        .unwrap_or(false),
                    None => false,
                };
            }
            if ready {
                eprintln!("[dfae] 检查更新成功 GitCode → {tag}（静态清单）");
                return json!({
                    "ok": true,
                    "source": "gitcode",
                    "label": "GitCode",
                    "release": release,
                    "via": "静态清单",
                });
            }
            let msg = "GitCode 上这一版的安装包还没就绪".to_string();
            eprintln!("[dfae] 检查更新失败(GitCode 静态清单) {msg}");
            tried.push(format!("GitCode 静态清单: {msg}"));
        }
        Err(e) => {
            eprintln!("[dfae] 检查更新失败(GitCode 静态清单) {e}");
            tried.push(format!("GitCode 静态清单: {e}"));
        }
    }

    let apis = [
        ("GitCode API", "GitCode", "gitcode", GITCODE_RELEASES_API),
        ("GitHub API", "GitHub", "github", GITHUB_RELEASES_API),
    ];
    for (name, label, source, url) in apis {
        match get_json(url, 8000, 524_288) {
            Ok(data) => {
                let tag = data
                    .get("tag_name")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim()
                    .to_string();
                if tag.is_empty() {
                    let msg = "返回内容里没有版本号";
                    eprintln!("[dfae] 检查更新失败({name}) {msg}");
                    tried.push(format!("{name}: {msg}"));
                    continue;
                }
                eprintln!("[dfae] 检查更新成功 {label} → {tag}（API）");
                return json!({
                    "ok": true,
                    "source": source,
                    "label": label,
                    "release": data,
                    "via": "API",
                });
            }
            Err(e) => {
                eprintln!("[dfae] 检查更新失败({name}) {e}");
                tried.push(format!("{name}: {e}"));
            }
        }
    }

    eprintln!("[dfae] 检查更新失败:所有更新源都不可用\n{}", tried.join("\n"));
    json!({ "ok": false, "tried": tried })
}
