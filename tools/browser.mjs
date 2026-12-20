/* 回归脚本共用的浏览器发现(纯开发工具,不进生产包)。
 *
 * 背景:这些脚本用 puppeteer-core,它不带内核也不扫描系统浏览器,launch() 必须显式给 executablePath。
 * 以前每个脚本各自写死三条 Windows Chrome 路径,Mac 上直接 NO_BROWSER 退出。这里集中 discovery:
 *   ① CHROME_PATH 环境变量(最高优先级,CI / 自定义内核都走这条)
 *   ② puppeteer 自己缓存里的 Chrome for Testing(完整版 puppeteer 下载的,本机已有)
 *   ③ 系统已安装的 Chrome / Edge(Windows 与 macOS 两套)
 *   ④ 单个可执行名(交给 PATH 解析,Windows 上能命中)
 * 找不到返回 null,调用方按老规矩 NO_BROWSER 退出。
 *
 * 只挑真实存在且可执行的路径,不猜、不下载。新增浏览器只需往 CANDIDATES 里加一行。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
const HOME = os.homedir();
const PF = process.env['ProgramFiles'] || 'C:\\Program Files';
const PF86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
const LOCALAPP = process.env['LOCALAPPDATA'] || (HOME ? path.join(HOME, 'AppData', 'Local') : '');

/* puppeteer 缓存目录可被 PUPPETEER_CACHE_DIR 覆盖,默认 ~/.cache/puppeteer(Win 在 LOCALAPPDATA)。 */
const PUPPETEER_CACHE = process.env.PUPPETEER_CACHE_DIR
  || (IS_WIN ? path.join(LOCALAPP, 'puppeteer', 'cache') : path.join(HOME, '.cache', 'puppeteer'));

/** 列出 puppeteer 缓存里所有 Chrome for Testing 可执行文件,按版本目录名倒序(取新版优先)。 */
function cachedChrome() {
  const root = path.join(PUPPETEER_CACHE, 'chrome');
  let versions = [];
  try { versions = fs.readdirSync(root); } catch { return []; }
  const exe = IS_WIN
    ? ['chrome-win64', 'chrome-win32'].flatMap((d) => [
        path.join(root, '{{V}}', d, 'chrome.exe'),
        path.join(root, '{{V}}', d, 'chrome-win', 'chrome.exe'),
      ])
    : IS_MAC
      ? ['chrome-mac-arm64', 'chrome-mac-x64'].map((d) =>
          path.join(root, '{{V}}', d, 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'))
      : ['chrome-linux64', 'chrome-linux'].map((d) => path.join(root, '{{V}}', d, 'chrome'));
  const out = [];
  for (const v of versions.sort().reverse()) {
    for (const tpl of exe) out.push(tpl.replace('{{V}}', v));
  }
  /* 缓存里还有 chrome-headless-shell,体积更小、更适合 headless:'shell' 的脚本。 */
  const shellRoot = path.join(PUPPETEER_CACHE, 'chrome-headless-shell');
  let shellVersions = [];
  try { shellVersions = fs.readdirSync(shellRoot); } catch { /* 没有就算了 */ }
  for (const v of shellVersions.sort().reverse()) {
    const d = IS_WIN ? 'chrome-headless-shell-win64' : IS_MAC
      ? (v.includes('arm') ? 'chrome-headless-shell-mac-arm64' : 'chrome-headless-shell-mac-x64')
      : 'chrome-headless-shell-linux64';
    if (IS_MAC) out.push(path.join(shellRoot, v, d, 'chrome-headless-shell'));
    else out.push(path.join(shellRoot, v, d, IS_WIN ? 'chrome-headless-shell.exe' : 'chrome-headless-shell'));
  }
  return out;
}

/* 候选按优先级排列。系统 Chrome / Edge 都收,Mac 上没系统 Chrome 时由缓存或 Edge 顶上。 */
function candidates() {
  const list = [];
  /* 三个历史环境变量都收:CHROME_PATH(mobile-nav/audio-panel)、VERIFY_CHROME(export-fallback)、
   * PUPPETEER_EXECUTABLE_PATH(完整版 puppeteer 的惯例)。 */
  for (const k of ['CHROME_PATH', 'VERIFY_CHROME', 'PUPPETEER_EXECUTABLE_PATH']) {
    if (process.env[k]) list.push(process.env[k]);
  }
  list.push(...cachedChrome());
  if (IS_WIN) {
    list.push(
      path.join(PF, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(PF86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(LOCALAPP, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(PF, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(PF86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      'chrome.exe', 'msedge.exe',
    );
  } else if (IS_MAC) {
    list.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      path.join(HOME, 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      path.join(HOME, 'Applications', 'Microsoft Edge.app', 'Contents', 'MacOS', 'Microsoft Edge'),
      'google-chrome', 'microsoft-edge',
    );
  } else {
    list.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge', 'google-chrome', 'chromium');
  }
  return list;
}

/** 返回第一个存在的浏览器可执行文件路径;一个都没有时返回 null。 */
export function findBrowser() {
  for (const p of candidates()) {
    if (!p) continue;
    /* 裸文件名(交给 PATH)不做 existsSync,直接返回让 puppeteer 自己解析。 */
    if (!p.includes('/') && !p.includes('\\')) return p;
    try { if (fs.statSync(p).isFile()) return p; } catch { /* 下一个 */ }
  }
  return null;
}

/** 兼容老脚本:直接拿一个路径常量。找不到时返回 null,调用方照旧 NO_BROWSER 退出。 */
export const CHROME = findBrowser();

export default CHROME;
