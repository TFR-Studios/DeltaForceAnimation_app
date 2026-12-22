/* ============================================================================
 * 更新检查的 GitCode 静态清单(Tauri / Android 侧,纯逻辑,无平台依赖)
 *
 * 与 electron/update-manifest.cjs 同一口径:
 *   · raw.gitcode.com 上的 package.json 是版本号唯一真源,不吃匿名 API 配额;
 *   · 转成与发行版 API 相同形状(tag_name / assets[].browser_download_url),
 *     附件地址直接拼 GitCode 发行版下载地址;
 *   · 静态清单比当前版本新时,由调用方再 HEAD 一次 Setup.exe 确认附件已上传。
 * 放在独立模块里是为了能在宿主机直接 cargo test,不需要 Android 设备。
 * ========================================================================== */
#![allow(dead_code)]
use serde_json::{json, Value};

pub const REPO_PATH: &str = "TFR-Studios/DeltaForceAnimation_app";
pub const RAW_PACKAGE_JSON_URL: &str =
    "https://raw.gitcode.com/TFR-Studios/DeltaForceAnimation_app/raw/main/package.json";
pub const GITCODE_RELEASES_API: &str =
    "https://api.gitcode.com/api/v5/repos/TFR-Studios/DeltaForceAnimation_app/releases/latest";
pub const GITHUB_RELEASES_API: &str =
    "https://api.github.com/repos/TFR-Studios/DeltaForceAnimation_app/releases/latest";

/** 给 raw package.json 的请求加时间戳,避开 CDN 的 5 分钟缓存。 */
pub fn manifest_request_url(now_ms: u128) -> String {
    format!("{RAW_PACKAGE_JSON_URL}?t={now_ms}")
}

fn valid_version(v: &str) -> bool {
    let (core, pre) = match v.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (v, None),
    };
    if let Some(p) = pre {
        if p.is_empty()
            || !p
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
        {
            return false;
        }
    }
    let parts: Vec<&str> = core.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
}

/** 与发版产物命名保持一致(见 scripts/dfae-cli.mjs localAssets / scripts/clean-release.mjs)。 */
pub fn asset_names(version: &str) -> Vec<String> {
    vec![
        format!("DeltaForceAnimationEditor-Setup-{version}.exe"),
        format!("DeltaForceAnimationEditor-Portable-{version}.exe"),
        format!("DeltaForceAnimationEditor-{version}-win-unpacked.zip"),
        format!("dfae-{version}-arm64-v8a.apk"),
    ]
}

/** 把 raw package.json 转成发行版形状;版本号不合法直接报错(调用方继续试下一个源)。 */
pub fn release_from_package_json(text: &str) -> Result<Value, String> {
    let pkg: Value = serde_json::from_str(text).map_err(|e| format!("静态清单不是合法 JSON: {e}"))?;
    let version = pkg.get("version").and_then(Value::as_str).unwrap_or("").trim();
    if !valid_version(version) {
        return Err("静态清单里没有有效的版本号".to_string());
    }
    let tag = format!("v{version}");
    let download_base = format!("https://gitcode.com/{REPO_PATH}/releases/download/{tag}/");
    let assets: Vec<Value> = asset_names(version)
        .into_iter()
        .map(|name| {
            let url = format!("{download_base}{name}");
            json!({ "name": name, "browser_download_url": url })
        })
        .collect();
    Ok(json!({
        "tag_name": tag,
        "name": tag,
        "body": "",
        "html_url": format!("https://gitcode.com/{REPO_PATH}/releases/tag/{tag}"),
        "assets": assets,
    }))
}

fn numeric_parts(v: &str) -> Vec<u64> {
    let s = v.trim().trim_start_matches(|c| c == 'v' || c == 'V');
    let core = s.split(|c| c == '-' || c == '+').next().unwrap_or("");
    core.split('.')
        .map(|p| p.parse::<u64>().unwrap_or(0))
        .collect()
}

/** 只比较数字段;带后缀的预发布版本视为低于同号正式版(与 src/update-check.ts 口径一致)。 */
pub fn is_newer_version(tag: &str, current: &str) -> bool {
    let a = numeric_parts(tag);
    let b = numeric_parts(current);
    let len = a.len().max(b.len());
    for i in 0..len {
        let x = a.get(i).copied().unwrap_or(0);
        let y = b.get(i).copied().unwrap_or(0);
        if x != y {
            return x > y;
        }
    }
    let a_pre = tag
        .trim()
        .trim_start_matches(|c| c == 'v' || c == 'V')
        .contains('-');
    let b_pre = current
        .trim()
        .trim_start_matches(|c| c == 'v' || c == 'V')
        .contains('-');
    if a_pre != b_pre {
        return !a_pre;
    }
    false
}

/** 静态清单先确认 Windows 安装包已上传:应用内更新只走 Setup.exe,它在了其余附件也随发版一起在。 */
pub fn setup_asset_url(release: &Value) -> Option<String> {
    let assets = release.get("assets")?.as_array()?;
    for a in assets {
        let name = a.get("name").and_then(Value::as_str).unwrap_or("");
        if name.starts_with("DeltaForceAnimationEditor-Setup-") && name.ends_with(".exe") {
            if let Some(url) = a.get("browser_download_url").and_then(Value::as_str) {
                if !url.is_empty() {
                    return Some(url.to_string());
                }
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_release_from_current_package_json() {
        let text = include_str!("../../package.json");
        let pkg: Value = serde_json::from_str(text).unwrap();
        let version = pkg["version"].as_str().unwrap();
        let rel = release_from_package_json(text).unwrap();
        let tag = format!("v{version}");
        assert_eq!(rel["tag_name"], tag);
        assert_eq!(rel["name"], tag);
        assert_eq!(
            rel["html_url"],
            format!("https://gitcode.com/{REPO_PATH}/releases/tag/{tag}")
        );
        let assets = rel["assets"].as_array().unwrap();
        assert_eq!(assets.len(), 4);
        let setup = format!("DeltaForceAnimationEditor-Setup-{version}.exe");
        let base = format!("https://gitcode.com/{REPO_PATH}/releases/download/{tag}/");
        assert_eq!(assets[0]["name"], setup);
        assert_eq!(assets[0]["browser_download_url"], format!("{base}{setup}"));
        let apk = format!("dfae-{version}-arm64-v8a.apk");
        assert_eq!(assets[3]["name"], apk);
        assert_eq!(assets[3]["browser_download_url"], format!("{base}{apk}"));
        assert_eq!(setup_asset_url(&rel).as_deref(), Some(format!("{base}{setup}").as_str()));
    }

    #[test]
    fn rejects_invalid_versions() {
        for v in ["", "1.2", "v1.2.3", "abc", "1.2.3;rm", "1.2.3-", "1..3"] {
            let text = format!("{{ \"version\": \"{v}\" }}");
            assert!(release_from_package_json(&text).is_err(), "应拒绝版本号 {v:?}");
        }
        assert!(release_from_package_json("not json").is_err());
        assert!(release_from_package_json("{}").is_err());
    }

    #[test]
    fn compares_versions_numerically() {
        assert!(is_newer_version("v1.1.8", "1.1.7"));
        assert!(is_newer_version("v1.1.10", "1.1.9"));
        assert!(is_newer_version("v1.2.0", "1.1.99"));
        assert!(!is_newer_version("v1.1.7", "1.1.7"));
        assert!(!is_newer_version("v1.1.6", "1.1.7"));
        assert!(!is_newer_version("v1.2.0-beta.1", "1.2.0"));
        assert!(is_newer_version("v1.2.0", "1.2.0-beta.1"));
    }

    #[test]
    fn manifest_url_has_cache_buster_and_setup_fallback_is_none() {
        assert_eq!(manifest_request_url(123), format!("{RAW_PACKAGE_JSON_URL}?t=123"));
        let rel = json!({ "assets": [ { "name": "x.apk", "browser_download_url": "https://example.invalid/x.apk" } ] });
        assert!(setup_asset_url(&rel).is_none());
    }
}
