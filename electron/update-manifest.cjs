'use strict';
/* ============================================================================
 * 更新检查的 GitCode 静态清单(electron/update-manifest.cjs)
 *
 * 为什么用它:GitCode 的匿名 API(api.gitcode.com)走公共机器人账号配额,被限流时
 * 一律返回 429;而 raw.gitcode.com 上的静态文件是普通 CDN 通道,实测稳定、国内快。
 * 版本号唯一真源仍是 package.json:发版时它随提交推上 main,raw 读到的就是最新版本。
 *
 * 这里只把 package.json 的 version 转成与发行版 API 相同形状的数据:
 *   tag_name / name / body / assets[].browser_download_url
 * 这样渲染层 src/update-check.ts 不用分叉,附件直接指向 GitCode 发行版下载地址。
 * ========================================================================== */

const REPO_PATH = 'TFR-Studios/DeltaForceAnimation_app';
const GITCODE_WEB = 'https://gitcode.com/' + REPO_PATH;
/* 实测可用:raw.gitcode.com/<owner>/<repo>/raw/main/<path>;返回 Content-Type: text/plain,res.json() 能读。 */
const RAW_PACKAGE_JSON_URL = 'https://raw.gitcode.com/' + REPO_PATH + '/raw/main/package.json';
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** 与发版产物命名保持一致(见 scripts/dfae-cli.mjs localAssets / scripts/clean-release.mjs)。 */
function assetNames(version) {
  return [
    'DeltaForceAnimationEditor-Setup-' + version + '.exe',
    'DeltaForceAnimationEditor-Portable-' + version + '.exe',
    'DeltaForceAnimationEditor-' + version + '-win-unpacked.zip',
    'dfae-' + version + '-arm64-v8a.apk',
  ];
}

/** 给 raw package.json 的请求加时间戳,避开 CDN 的 5 分钟缓存;只在同一分钟内重复检查时命中内存缓存也无妨。 */
function manifestRequestUrl(now) {
  return RAW_PACKAGE_JSON_URL + '?t=' + encodeURIComponent(String(now == null ? Date.now() : now));
}

/** 把 package.json 转成发行版形状;版本号不合法直接抛错(让主进程继续试下一个源)。 */
function releaseFromPackageJson(pkg) {
  const version = String((pkg && pkg.version) || '').trim();
  if (!SEMVER_RE.test(version)) throw new Error('静态清单里没有有效的版本号');
  const tag = 'v' + version;
  const downloadBase = GITCODE_WEB + '/releases/download/' + tag + '/';
  return {
    tag_name: tag,
    name: tag,
    body: '',
    html_url: GITCODE_WEB + '/releases/tag/' + tag,
    assets: assetNames(version).map(function (name) {
      return { name: name, browser_download_url: downloadBase + name };
    }),
  };
}

/** 只比较数字段;带后缀的预发布版本视为低于同号正式版(与 src/update-check.ts 口径一致)。 */
function isNewerVersion(tag, current) {
  const parts = function (v) {
    return String(v == null ? '' : v).replace(/^v/i, '').split(/[-+]/)[0].split('.').map(function (n) { return parseInt(n, 10) || 0; });
  };
  const a = parts(tag);
  const b = parts(current);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d !== 0) return d > 0;
  }
  const aPre = String(tag || '').replace(/^v/i, '').includes('-');
  const bPre = String(current || '').replace(/^v/i, '').includes('-');
  if (aPre !== bPre) return !aPre;
  return false;
}

/** 静态清单先确认「Windows 安装包」已上传:应用内更新只走 Setup.exe,它在了其余附件也随发版一起在。 */
function windowsSetupAsset(release) {
  const assets = (release && Array.isArray(release.assets)) ? release.assets : [];
  for (const a of assets) {
    const name = String(a && a.name || '');
    const url = String(a && (a.browser_download_url || a.url) || '');
    if (/^DeltaForceAnimationEditor-Setup-.*\.exe$/i.test(name) && url) return { name: name, url: url };
  }
  return null;
}

module.exports = {
  REPO_PATH: REPO_PATH,
  RAW_PACKAGE_JSON_URL: RAW_PACKAGE_JSON_URL,
  assetNames: assetNames,
  manifestRequestUrl: manifestRequestUrl,
  releaseFromPackageJson: releaseFromPackageJson,
  isNewerVersion: isNewerVersion,
  windowsSetupAsset: windowsSetupAsset,
};
