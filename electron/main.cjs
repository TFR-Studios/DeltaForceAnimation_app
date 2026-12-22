/* ============================================================================
 * 三角洲行动动画编辑器 · Electron 主进程(桌面外壳)
 *
 * 这个文件负责把原来"用 Chrome 打开的静态网站"变成双击即用的 Windows 应用。
 * 四块内容:
 *
 *  1) 内置静态服务(createStaticServer)
 *     站点里到处是 fetch() / HEAD 请求(按需拉动画 JSON、读 Content-Length 算进度),
 *     而且导出用的 WebCodecs 只在**安全上下文**里可用。直接 file:// 打开:相对资源会被
 *     CORS 拦、fetch 直接失败、isSecureContext 也不作数。所以这里自己起一个只监听
 *     127.0.0.1、端口随机(交给系统分配)、把 dist/ 当站点根目录的迷你 http 服务,
 *     等价于原来的 `vite preview`,只是不需要用户先跑命令、也不占固定端口。
 *
 *  2) 原生窗口 / 菜单 / 单实例 / 窗口大小记忆
 *     双击第二次时聚焦已有窗口而不是再开一个;关窗即退出(桌面应用的习惯);
 *     窗口尺寸与是否最大化记在 userData/window-state.json。
 *
 *  3) 导出落盘(installDownloadHandler)
 *     站点导出完成后是 `<a download>` + Blob 触发保存。桌面端把这个动作接管成原生的
 *     "另存为"对话框,存完发一条系统通知(点通知直接在资源管理器里定位文件),
 *     替代浏览器右下角那条下载气泡。
 *
 *  4) 自检模式(见 electron/smoke.cjs)
 *     `electron . --smoke`:启动 → 探测 WebCodecs 能力 → 检查有没有 4xx → 截图 →
 *     (可选)真跑一次导出并校验落盘文件 → 打印 JSON 报告后退出。
 *     打包出来的 exe 也能带这个参数跑,用来证明"产物本身是好的"。
 *
 * 修改这个文件时的两条红线:
 *  - 不要打开 nodeIntegration、不要给渲染进程 Node 能力:站点本身不需要,开了只是扩大攻击面;
 *  - 不要在 file:// 上做妥协(比如把站点改成相对路径去适配):WebCodecs 与 fetch 都依赖
 *    http(s) 源,保住内置服务是最省事的做法。
 * ========================================================================== */
'use strict';

const { app, BrowserWindow, Menu, shell, dialog, session, Notification, nativeImage, ipcMain, net, clipboard } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
/* 应用内更新:下载流写盘 + detached 启动安装器(见 5c 段) */
const spawn = require('node:child_process').spawn;
const { createDownloads } = require('./downloads.cjs');
/* 日志持久化(见 electron/logs.cjs):渲染进程的日志页与主进程关键事件写同一份 JSONL。
 * 与 downloads 一样延迟到 bootstrap 里创建 —— 目录在 userData 下,ready 之前拿到的
 * 可能还不是最终位置(受 --user-data-dir 等开关影响)。 */
const { createLogs, logDebug, logInfo, logWarn, logError } = require('./logs.cjs');
/* 更新检查的 GitCode 静态清单:raw 上的 package.json -> 发行版形状(见 electron/update-manifest.cjs)。
 * 匿名 API 会被公共配额限流(429),静态通道不吃那份额度,所以桌面端把它排在第一跳。 */
const { manifestRequestUrl, releaseFromPackageJson, isNewerVersion, windowsSetupAsset } = require('./update-manifest.cjs');
/* ---------- 本机专属模块(音频提取 / UI 图标提取)----------
 * 这两套能力(前端 src/features/audio、src/features/icons,以及这里的 electron/audio、
 * electron/icons)只在开发机源码里存在,不进公开仓库:它们读的是游戏自带的 pak,
 * 属于不分发的本地工具。公开克隆里这两个目录是缺的,所以**必须可选加载**:
 *   · 目录缺失 → 服务为 null,IPC 一律回 "尚未就绪",应用照常启动;
 *   · 目录存在(本机 / 打包机)→ 与以前完全一样地创建服务。
 * 别把这里改回 require():缺目录时主进程会在启动阶段直接抛 MODULE_NOT_FOUND。 */
function optionalRequire(id) {
  try {
    return require(id);
  } catch (err) {
    const code = err && err.code;
    const message = String((err && err.message) || '');
    /* 只有"缺的正是这个可选模块本身"才算可选;它内部少依赖要照常炸出来。 */
    if ((code === 'MODULE_NOT_FOUND' || code === 'ERR_MODULE_NOT_FOUND') && message.includes(id)) return null;
    throw err;
  }
}
/* 音频提取:读游戏 pak -> 抽 Wwise 音频 -> vgmstream 解码试听。见 electron/audio/。
 * 与本文件其余部分一样,只暴露具名 IPC,不给渲染进程任何文件系统能力。 */
const audioModule = optionalRequire('./audio/service.cjs');
/* UI 图标提取:从游戏 pak 里解 PaperSprite + BC7 图集裁出 PNG。见 electron/icons/。 */
const iconsModule = optionalRequire('./icons/service.cjs');
const createAudioService = audioModule ? audioModule.createAudioService : null;
const createIconsService = iconsModule ? iconsModule.createIconsService : null;
/* AI 素材助手与本地 MCP 服务(OpenAI 兼容对话 + 提取工具)。 */
const { createAIService } = require('./ai.cjs');
/* QQ 邮箱验证码登录 / 授权云控(见 electron/auth.cjs)。 */
const { createAuthService } = require('./auth.cjs');

/* ---------------------------------------------------------------------------
 * 0. 运行期常量与命令行开关
 * ------------------------------------------------------------------------- */
const APP_ROOT = app.getAppPath();                 // 免安装版是 resources/app;开发时就是工程根目录
const DIST_DIR = path.join(APP_ROOT, 'dist');      // Vite 构建产物 = 站点根目录
const DEV_URL = process.env.DFAE_DEV_URL || '';    // 由 scripts/dev-app.mjs 注入:走 vite dev server 时不启内置服务

const argv = process.argv.slice(1);
const hasFlag = (name) => argv.some((a) => a === name || a.startsWith(name + '='));
const argValue = (name, fallback = '') => {
  const hit = argv.find((a) => a === name || a.startsWith(name + '='));
  if (!hit) return fallback;
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : '1';
};

const SMOKE = hasFlag('--smoke');
const SMOKE_OUT = path.resolve(APP_ROOT, argValue('--smoke-out', path.join('release', 'smoke')));
const SMOKE_EXPORT = String(argValue('--smoke-export', 'none')).toLowerCase();   // none | mp4 | avi
const SMOKE_EXPORT_TIMEOUT = Number(argValue('--smoke-export-timeout', '900000')) || 900000;

/* 布局审计(见 electron/measure.cjs):在真实窗口里量一遍界面的几何/对齐/对比度,
 * 把"比例不对、挤、溢出、折行"这类问题变成可复现的数字。它只读 DOM,不改站点状态。 */
const MEASURE = hasFlag('--measure');
const MEASURE_OUT = path.resolve(APP_ROOT, argValue('--measure-out', path.join('release', 'measure')));

/* 导出落盘与下载历史(见 electron/downloads.cjs)。
 * 延迟到 bootstrap 里创建:它要读 app.getPath('userData'),而 userData 在 ready 之前
 * 还可能是默认值(受 --user-data-dir 等开关影响),早期解析会把历史写到错的地方。 */
let downloads = null;

/* 日志持久化控制器(bootstrap 里创建);模块级 logInfo/logWarn/logError 会把事件写进它。
 * 在 createLogs 之前调用这些函数也是安全的 —— logs.cjs 会先把记录排进内存队列。 */
let logs = null;
/* 音频提取服务(见 electron/audio/service.cjs);ready 之后在 bootstrap 里创建。 */
let audioService = null;
/* UI 图标提取服务(见 electron/icons/service.cjs);同样在 bootstrap 里创建。 */
let iconsService = null;
/* AI 素材助手服务(见 electron/ai.cjs);在 audio/icons 之后创建,复用同一套提取能力。 */
let aiService = null;
/* QQ 邮箱登录 / 授权云控服务(见 electron/auth.cjs);bootstrap 里创建。 */
let authService = null;

/**
 * 主进程事件日志的便捷写法,形如 mlog('warn', '消息', '多行细节')。
 * 这里再包一层 try/catch:logs.cjs 内部已经不抛异常,但「记日志」绝不该成为第二个故障点。
 */
function mlog(level, msg, detail) {
  try {
    if (level === 'error') logError(msg, detail);
    else if (level === 'warn') logWarn(msg, detail);
    else if (level === 'debug') logDebug(msg, detail);
    else logInfo(msg, detail);
  } catch { /* 忽略 */ }
}

const APP_ID = 'top.tfrstudio.dfae';
const DEFAULT_BOUNDS = { width: 1480, height: 940 };
const MIN_BOUNDS = { width: 1024, height: 640 };
const BG_COLOR = '#0f1115';                        // 与站点加载界面的底色一致,避免起窗时白闪

/* 窗口边框形态(自绘标题栏见 src/window-frame.ts):
 *   · Windows —— 无边框(frame:false),右上角三枚窗口按钮由渲染进程自己画;
 *   · macOS —— 保留系统红绿灯(titleBarStyle:'hiddenInset')。preload 在 macOS 上
 *     不暴露 window.dfaeWindow,页面也就不会画第二套控件。产品只发 Windows,
 *     这一支只是为了开发机上的观感不倒退。
 * thickFrame 显式为 true:无边框窗口只有在 WS_THICKFRAME 风格下才有四边/四角的拉伸
 * 热区与系统投影,少了它就是"能拖不能拉"的窗口。
 * 在 createWindow 里它排在 restored 之后:窗口尺寸/位置来自 window-state.json 的记忆,
 * 边框形态永远来自平台,两者互不覆盖。 */
const WINDOW_CHROME = process.platform === 'darwin'
  ? { titleBarStyle: 'hiddenInset' }
  : {
      /* Windows:无边框 + 系统绘制的窗口按钮覆盖层(titleBarOverlay)。
       * 为什么不再让页面自绘三枚按钮:页面上的按钮位于拖动区附近时,真实鼠标的命中
       * 在部分环境下会被 Chromium/Windows 判成标题栏(表现为 hover 没有、click 不进来,
       * 而合成点击又能过)。系统覆盖层由 Windows 自己绘制与命中,永远可点,
       * 悬停 / 按下 / 最大化吸附也都是系统原生行为;视觉上仍是"无边框标题栏"。 */
      titleBarStyle: 'hidden',
      titleBarOverlay: {
        color: '#2b2b2e',
        symbolColor: '#f2f2f4',
        height: 32,
      },
      thickFrame: true,
    };

/* 预览音效不该被"自动播放策略"拦住:桌面应用里没有浏览器那种"用户手势"语义,
 * 站点按空格播放动画时若带音频,默认策略会静默拒播,表现就是"点了没声音"。 */
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

/* ---------------------------------------------------------------------------
 * 1. 内置静态服务
 * ------------------------------------------------------------------------- */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.avi': 'video/x-msvideo',
  '.txt': 'text/plain; charset=utf-8',
};

/** 目标路径是否真的落在站点根目录内(防 ../ 目录穿越)。 */
function isInside(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * 把请求路径映射到磁盘文件。
 *  - 目录 → 其下的 index.html;
 *  - 带扩展名但不存在 → 返回 null(真 404)。**不能**回落到 index.html:
 *    否则资源缺失会被伪装成 200,排障时看不到任何异常;
 *  - 不带扩展名且不存在 → 回落 index.html(单页应用的客户端路由容错)。
 */
function resolveSiteFile(pathname) {
  const rel = decodeURIComponent(pathname).replace(/^\/+/, '');
  let target = path.resolve(DIST_DIR, rel || 'index.html');
  if (!isInside(DIST_DIR, target)) return null;
  try {
    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) target = path.join(target, 'index.html');
    if (!fs.existsSync(target)) {
      if (path.extname(rel)) return null;
      target = path.join(DIST_DIR, 'index.html');
      if (!fs.existsSync(target)) return null;
    }
  } catch {
    return null;
  }
  return target;
}

/** 解析 Range 头(导出预览、音频试听都可能带 Range)。返回 null 表示按整文件响应。 */
function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m) return null;
  const hasStart = m[1] !== '';
  const hasEnd = m[2] !== '';
  if (!hasStart && !hasEnd) return null;
  let start;
  let end;
  if (!hasStart) {
    const suffix = Number(m[2]);
    if (!Number.isFinite(suffix) || suffix <= 0) return { invalid: true };
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = hasEnd ? Number(m[2]) : size - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end)) return { invalid: true };
    if (end >= size) end = size - 1;
  }
  if (start > end || start >= size) return { invalid: true };
  return { start, end };
}

function createStaticServer() {
  const server = http.createServer((req, res) => {
    const method = req.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
      res.end('method not allowed');
      return;
    }
    let pathname;
    try {
      pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('bad request');
      return;
    }
    const file = resolveSiteFile(pathname);
    if (!file) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 ' + pathname);
      return;
    }
    let size = 0;
    try {
      size = fs.statSync(file).size;
    } catch {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('stat failed');
      return;
    }
    const ext = path.extname(file).toLowerCase();
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      /* 带指纹的产物(/assets/xxx-<hash>.png)可以长缓存;入口文件必须每次校验,
       * 否则用户改了 dist 重新打开还是旧界面。 */
      'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    };
    const range = method === 'GET' ? parseRange(req.headers.range, size) : null;
    if (range && range.invalid) {
      res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` });
      res.end();
      return;
    }
    const start = range ? range.start : 0;
    const end = range ? range.end : size - 1;
    const length = end - start + 1;
    headers['Content-Length'] = String(length);   // 站点靠 Content-Length 算加载进度,必须给准
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    res.writeHead(range ? 206 : 200, headers);
    if (method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(file, { start, end });
    stream.on('error', () => { try { res.destroy(); } catch { /* 忽略 */ } });
    stream.pipe(res);
  });
  server.on('clientError', (_err, socket) => { try { socket.destroy(); } catch { /* 忽略 */ } });
  return server;
}

/** 起服务并把端口交给系统分配(0 → 随机空闲端口),避免与用户其它程序抢 5173。 */
function startStaticServer() {
  return new Promise((resolve, reject) => {
    const server = createStaticServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, origin: `http://127.0.0.1:${port}` });
    });
  });
}

/* ---------------------------------------------------------------------------
 * 2. 窗口状态记忆
 * ------------------------------------------------------------------------- */
function windowStateFile() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function readWindowState() {
  try {
    const raw = JSON.parse(fs.readFileSync(windowStateFile(), 'utf8'));
    const { screen } = require('electron');
    const ok = Number.isFinite(raw.width) && Number.isFinite(raw.height)
      && Number.isFinite(raw.x) && Number.isFinite(raw.y)
      && screen.getAllDisplays().some((d) => {
        const a = d.workArea;
        return raw.x < a.x + a.width - 40 && raw.x + raw.width > a.x + 40
          && raw.y < a.y + a.height - 40 && raw.y + raw.height > a.y + 40;
      });
    return ok ? raw : { width: raw.width, height: raw.height, maximized: !!raw.maximized };
  } catch {
    return null;
  }
}

function saveWindowState(win) {
  if (!win || win.isDestroyed() || win.isMinimized()) return;
  try {
    const bounds = win.getNormalBounds();
    fs.writeFileSync(windowStateFile(), JSON.stringify({
      ...bounds, maximized: win.isMaximized(), savedAt: new Date().toISOString(),
    }, null, 2));
  } catch { /* 记不住窗口大小不是错误,静默忽略 */ }
}

/* ---------------------------------------------------------------------------
 * 3. 菜单 / 下载 / 说明
 * ------------------------------------------------------------------------- */
function buildMenu(win, origin) {
  const template = [
    {
      label: '文件',
      submenu: [
        { label: '打开导出文件夹', click: () => shell.openPath(downloads ? downloads.dir() : app.getPath('downloads')) },
        { label: '打开应用数据目录', click: () => shell.openPath(app.getPath('userData')) },
        { type: 'separator' },
        { role: 'quit', label: '退出' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '重新加载' },
        { role: 'forceReload', label: '强制重新加载' },
        {
          label: '开发者工具',
          accelerator: 'F12',
          click: () => win.webContents.toggleDevTools(),
        },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '在线站点',
          click: () => shell.openExternal('https://df.tfr-studio.top'),
        },
        {
          label: '关于',
          click: () => dialog.showMessageBox(win, {
            type: 'info',
            title: '关于',
            message: '三角洲行动动画编辑器',
            detail: [
              `桌面版 ${app.getVersion()}`,
              `Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · Node ${process.versions.node}`,
              '',
              '动画素材版权归原游戏所有,编辑器代码以 GPL-3.0 开源。',
            ].join('\n'),
            buttons: ['好'],
          }),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/**
 * 接管导出落盘。
 * 站点导出结束时用 `<a download>` 触发保存。桌面端分两条路:
 *   · 自动保存(默认,可在「下载列表」面板里关掉)—— 直接落到 downloads/ 并登记进下载历史,
 *     不再弹「另存为」;文件名由渲染进程给(动画名 + 时间戳),重名自动加 (1)(2);
 *   · 询问保存位置(把「自动保存」关掉后)—— 保留原来的原生「另存为」对话框。
 * 两条路完成后都发系统通知(点通知在资源管理器里定位文件),并通知渲染进程刷新下载列表。
 * 自检模式(--smoke)下不弹框:直接落到 --smoke-out 指定的目录,但**依然登记下载历史** ——
 * 自检的意义正是证明「导出 → 落盘 → 进下载列表」这条链路在打包产物里也是通的。
 */
function installDownloadHandler(getWin) {
  session.defaultSession.on('will-download', (event, item) => {
    const filename = item.getFilename();
    /* 自检时把每一次下载决策记进 smokeState.notes:导出完成但文件没落盘时,
     * "will-download 到底有没有触发、存到哪个路径"是唯一能区分两类原因的信息
     * (站点没触发下载 vs 主进程接管失败)。 */
    const trace = (m) => { if (SMOKE) smokeState.notes.push('[download] ' + m); };
    mlog('debug', '导出下载开始', filename);
    let allocated = null;                 // 自动保存时记下分配到的落点,完成后据此登记历史
    if (SMOKE) {
      try { fs.mkdirSync(SMOKE_OUT, { recursive: true }); } catch { /* 忽略 */ }
      item.setSavePath(path.join(SMOKE_OUT, filename));
    } else {
      /* 自动保存必须显式 setSavePath:只设 setSaveDialogOptions 会弹框。
       * 万一分配失败(目录这一瞬间不可写),退回「另存为」,不吞掉这次导出。 */
      try { allocated = downloads ? downloads.allocate(filename) : null; } catch { allocated = null; }
      if (allocated && allocated.mode === 'auto') {
        item.setSavePath(allocated.path);
      } else {
        const ext = path.extname(filename).toLowerCase();
        item.setSaveDialogOptions({
          title: '保存导出视频',
          defaultPath: path.join(downloads ? downloads.dir() : app.getPath('downloads'), filename),
          filters: ext === '.avi'
            ? [{ name: 'AVI 视频', extensions: ['avi'] }, { name: '所有文件', extensions: ['*'] }]
            : [{ name: 'MP4 视频', extensions: ['mp4'] }, { name: '所有文件', extensions: ['*'] }],
        });
      }
    }
    const started = Date.now();
    item.once('done', (_e, state) => {
      const savePath = item.getSavePath();
      const report = { filename, state, savePath, bytes: safeSize(savePath), elapsedMs: Date.now() - started };
      if (state === 'completed') {
        mlog('info', '导出落盘完成(下载管线)', filename + ' → ' + savePath + '\n' + (report.bytes / 1024 / 1024).toFixed(1) + ' MB · ' + report.elapsedMs + ' ms');
      } else if (state === 'interrupted') {
        mlog('warn', '导出中断(下载管线)', filename + ' → ' + savePath);
      }
      /* 先登记下载历史 —— 自检模式也要走这一步(自检正是用来证明这条链路通的),
       * 所以不能像以前那样在 SMOKE 分支里提前 return 掉。 */
      let entry = null;
      if (state === 'completed' && downloads && savePath) {
        /* 最终文件名可能与请求的不同(重名会加 (1) 后缀),所以以实际落盘路径为准。
         * 若渲染进程已经通过 dfae:downloads-save 落盘并登记过(自动保存那条路),
         * 这里就不再重复登记,否则列表里会出现两条一模一样的记录。 */
        try {
          entry = downloads.hasPath(savePath)
            ? { name: path.basename(savePath) }
            : downloads.importFile(savePath, { source: 'export' });
          trace('登记历史:' + (entry ? entry.name : '无'));
        } catch (e) { entry = null; trace('登记历史失败:' + e.message); }
      }
      if (SMOKE) {
        report.entry = entry ? entry.name : null;
        smokeState.downloads.push(report);
        return;
      }
      const win = getWin();
      if (state === 'completed') {
        notifyDownloadsChanged(win);
        const shown = entry ? entry.name : filename;
        const note = new Notification({
          title: '导出完成',
          body: `${shown}\n${(report.bytes / 1024 / 1024).toFixed(1)} MB · 点击定位文件`,
        });
        note.on('click', () => { if (savePath) shell.showItemInFolder(savePath); });
        note.show();
      } else if (state === 'interrupted') {
        new Notification({ title: '导出未完成', body: `${filename} 已中断` }).show();
        if (win) dialog.showMessageBox(win, { type: 'warning', title: '导出未完成', message: '导出未完成', detail: filename, buttons: ['好'] });
        notifyDownloadsChanged(win);
      }
    });
    // setSaveDialogOptions / setSavePath 后仍需显式 "不取消",否则部分版本会静默取消
    if (typeof item.isPaused === 'function' && item.isPaused()) item.resume();
    void event;
  });
}

/** 通知渲染进程刷新下载列表(面板开着时立即多出一条,不用手动刷新)。 */
function notifyDownloadsChanged(win) {
  if (!win || win.isDestroyed()) return;
  try { win.webContents.send('dfae:downloads-changed'); } catch { /* 窗口正在销毁,忽略 */ }
}

/**
 * 导出产物该放在哪个「软件目录」下(见 downloads.cjs 的 ensureDownloadsDir)。
 * 三种运行形态的正确答案不同:
 *   · 开发态(npm run app:start):工程根目录 —— APP_ROOT 就是它;
 *   · 普通打包(win-unpacked / 装到 Program Files):exe 所在目录;
 *   · 便携版(portable exe):**便携 exe 自己所在的目录**。便携版会把 resources 解到
 *     %TEMP%\<随机名> 里,app.getAppPath() 指的是那个临时目录 —— 拿它当软件目录,
 *     导出产物会落在退出即被清理的临时目录里,用户「导出完就找不到了」。
 *     PORTABLE_EXECUTABLE_DIR 是 electron-builder 便携版注入的变量,正好就是 exe 的所在目录。
 */
function resolveExportAppDir() {
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
  if (portableDir && fs.existsSync(portableDir)) return portableDir;
  if (app.isPackaged) return path.dirname(process.execPath);
  return APP_ROOT;
}

function safeSize(p) {
  try { return fs.statSync(p).size; } catch { return 0; }
}

/* ---------------------------------------------------------------------------
 * 4. 窗口 / 自检
 * ------------------------------------------------------------------------- */
const smokeState = { downloads: [], notes: [] };
let mainWindow = null;
let appOrigin = '';

function createWindow(origin, restored) {
  const win = new BrowserWindow({
    ...DEFAULT_BOUNDS,
    ...(restored || {}),
    /* 无边框(macOS 是 hiddenInset):只换边框这一层,内容布局与下面每一项都不变 */
    ...WINDOW_CHROME,
    /* 无边框窗口的拉伸热区靠这两项保住:最小尺寸本身仍在,resizable 保持默认 true */
    resizable: true,
    minWidth: MIN_BOUNDS.width,
    minHeight: MIN_BOUNDS.height,
    show: false,
    backgroundColor: BG_COLOR,
    title: '三角洲行动动画编辑器',
    autoHideMenuBar: true,               // 菜单栏默认隐藏,按 Alt 唤出(桌面应用的习惯)
    icon: loadAppIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      /* 导出是"逐帧渲染 + 编码"的长任务:窗口被最小化/遮挡时若被 Chromium 节流,
       * 导出会被拖慢甚至看起来卡住。桌面端关掉后台节流。 */
      backgroundThrottling: false,
    },
  });
  win.removeMenu();                       // 先移掉默认英文菜单,再挂中文菜单
  buildMenu(win, origin);
  /* 最大化 / 还原时把新状态推给页面:右上角那枚按钮要换图标与 aria-label。
   * 除了用户点按钮,Win+↑、拖到屏幕上沿、系统缩放这些动作也会走到这两个事件上,
   * 所以推送放在窗口事件里,而不是放在 IPC 的 toggle 分支里。 */
  win.on('maximize', () => pushMaximizedState(win));
  win.on('unmaximize', () => pushMaximizedState(win));
  /* 页面重新加载 / 首帧之后补一条:恢复上次的"最大化"状态发生在 ready-to-show,
   * 那一刻页面可能还没订上广播,补推一次让按钮的初始形态一定正确。 */
  win.webContents.on('did-finish-load', () => pushMaximizedState(win));
  win.once('ready-to-show', () => {
    if (restored && restored.maximized) win.maximize();
    if (!SMOKE) win.show();
  });
  win.on('close', () => {
    saveWindowState(win);
    mlog('info', '窗口关闭');
  });
  /* 界面卡死 / 恢复:打包版没有终端输出,「点了没反应」这类问题只能靠日志留下时间点 */
  win.on('unresponsive', () => mlog('warn', '界面无响应', '渲染进程超过 5 秒没有响应'));
  win.on('responsive', () => mlog('info', '界面恢复响应'));

  /* 外链一律交给系统浏览器:应用窗口只用来跑编辑器本身。 */
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (appOrigin && url.startsWith(appOrigin)) return;
    event.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });
  return win;
}

/** 打包后 exe 自带图标;开发态没有 exe 图标,退回 public/logo.svg 转的 PNG(拿不到就返回 undefined)。 */
function loadAppIcon() {
  const png = path.join(__dirname, '..', 'build', 'icon.png');
  try {
    if (fs.existsSync(png)) {
      const img = nativeImage.createFromPath(png);
      if (!img.isEmpty()) return img;
    }
  } catch { /* 忽略 */ }
  return undefined;
}

/* ---------------------------------------------------------------------------
 * 4b. 无边框窗口控制(win:*)
 *
 * 无边框后系统标题栏没了,最小化 / 最大化-还原 / 关闭这两件事就得由页面上的按钮发起。
 * 这里只做四个具名通道(见 preload.cjs 的 window.dfaeWindow):
 *   win:minimize / win:toggle-maximize / win:close   —— 单向动作,send 即可,不用回值;
 *   win:is-maximized                                 —— 页面初始化时问一次当前状态;
 *   win:maximized                                    —— 反向广播(最大化/还原时由窗口事件推)。
 *
 * 两条硬要求:
 *   1) 一律用 BrowserWindow.fromWebContents(event.sender) 反查窗口,不认模块级的 mainWindow ——
 *      通道属于"发起它的那个窗口",将来多开窗口也不会互相操作;
 *   2) 按钮之外没有别的杠杆:这里不新增任何读写文件 / 执行命令的能力。
 * ------------------------------------------------------------------------- */
/** 从 IPC 事件找回发起它的窗口;窗口已销毁时返回 null。 */
function windowFromEvent(event) {
  const win = BrowserWindow.fromWebContents(event.sender);
  return win && !win.isDestroyed() ? win : null;
}

ipcMain.on('win:minimize', (event) => {
  const win = windowFromEvent(event);
  if (win) win.minimize();
});

/* 最大化与还原合并成一个通道:页面那枚按钮本来就只有一个动作(切换),
 * 判断放在主进程,页面不必先问状态再决定调哪个,也就不会出现"问完状态它变了"。 */
ipcMain.on('win:toggle-maximize', (event) => {
  const win = windowFromEvent(event);
  if (!win) return;
  try {
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  } catch (e) {
    mlog('warn', '窗口最大化切换失败', (e && e.message) || String(e));
  }
});

/* close 而不是 destroy:走正常关闭流程(close 事件里要保存窗口尺寸并写日志)。 */
ipcMain.on('win:close', (event) => {
  const win = windowFromEvent(event);
  if (win) win.close();
});

/* 系统覆盖层的配色跟随主题:渲染进程把顶栏底色与文字色发过来(只接受 #RRGGBB)。
 * setTitleBarOverlay 只在支持覆盖层的平台存在,旧版/其它平台静默忽略。 */
ipcMain.on('win:overlay-style', (event, payload) => {
  const win = windowFromEvent(event);
  if (!win || typeof win.setTitleBarOverlay !== 'function') return;
  const color = payload && /^#[0-9a-fA-F]{6}$/.test(payload.color) ? payload.color : '#2b2b2e';
  const symbolColor = payload && /^#[0-9a-fA-F]{6}$/.test(payload.symbolColor) ? payload.symbolColor : '#f2f2f4';
  const rawH = payload && Number(payload.height);
  const height = Number.isFinite(rawH) ? Math.max(24, Math.min(64, Math.round(rawH))) : 32;
  try { win.setTitleBarOverlay({ color, symbolColor, height }); } catch { /* 平台不支持:忽略 */ }
});

ipcMain.handle('win:is-maximized', (event) => {
  const win = windowFromEvent(event);
  return !!(win && win.isMaximized());
});

/** 把"现在是不是最大化"推给页面(渲染进程的 window.dfaeWindow.onMaximizeChange)。 */
function pushMaximizedState(win) {
  if (!win || win.isDestroyed()) return;
  const wc = win.webContents;
  if (!wc || wc.isDestroyed()) return;
  try { wc.send('win:maximized', win.isMaximized()); } catch { /* 页面正在销毁,忽略 */ }
}

async function bootstrap() {
  app.setAppUserModelId(APP_ID);          // Windows 通知/任务栏归组要靠它

  /* 日志持久化。放这里而不是模块顶层:目录在 app.getPath('userData') 下,
   * 必须等 ready 之后才是最终位置。初始化失败不阻塞启动 —— 日志是辅助能力,
   * 不能成为「应用起不来」的原因;之后未就绪时的调用只会排队/丢弃(见 logs.cjs)。 */
  try {
    logs = createLogs({ dir: path.join(app.getPath('userData'), 'logs'), version: app.getVersion() });
  } catch (e) {
    logs = null;
    console.error('[logs] 初始化失败:', e);
  }

  /* QQ 邮箱验证码登录 / 授权云控:自检与布局审计不创建,避免无谓的文件写入。 */
  if (!SMOKE && !MEASURE) {
    try {
      authService = createAuthService({
        app, ipcMain, net,
        log: (level, msg, detail) => mlog(level, msg, detail),
      });
    } catch (e) {
      authService = null;
      console.error('[auth] 初始化失败:', e);
      mlog('error', '登录服务初始化失败', e && e.stack ? e.stack : String(e));
    }
  }

  /* 音频提取服务:同样等 ready 之后创建(索引与设置都存在 userData 下)。
   * 本机没有这份源码时可选项会加载出 null —— 跳过创建,启动照旧(见文件头的 optionalRequire)。 */
  if (createAudioService) {
    try {
      audioService = createAudioService({ userData: app.getPath('userData'), getWindow: () => mainWindow });
    } catch (e) {
      audioService = null;
      console.error('[audio] 初始化失败:', e);
    }
  } else {
    mlog('info', '音频提取模块未随本次构建提供', 'electron/audio 缺失(本机专属模块),相关入口不会出现');
  }

  /* UI 图标提取服务:与音频提取同一套基建(pak 读取 / 密钥 / Oodle),独立成模块。
   * 失败不阻塞启动 —— 图标页只会显示为不可用。 */
  if (createIconsService) {
    try {
      iconsService = createIconsService({ userData: app.getPath('userData'), getWindow: () => mainWindow });
    } catch (e) {
      iconsService = null;
      console.error('[icons] 初始化失败:', e);
    }
  } else {
    mlog('info', '图标提取模块未随本次构建提供', 'electron/icons 缺失(本机专属模块),相关入口不会出现');
  }

  /* AI 素材助手:管理 OpenAI 兼容配置、本地 MCP 服务与工具调用循环。
   * 自检 / 布局审计模式不自动启动 MCP,避免固定端口与测试进程互相干扰。 */
  try {
    aiService = createAIService({
      userData: app.getPath('userData'),
      version: app.getVersion(),
      getAudio: () => audioService,
      getIcons: () => iconsService,
      performAppAction: (payload) => performAIAppAction(payload),
      log: (level, msg, detail) => mlog(level, msg, detail),
      onStatus: (status) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          try { mainWindow.webContents.send('dfae:ai-mcp-status', status); } catch (e) {}
        }
      },
      autoStartMcp: !SMOKE && !MEASURE,
    });
    await aiService.init();
  } catch (e) {
    aiService = null;
    console.error('[ai] 初始化失败:', e);
    mlog('error', 'AI 助手初始化失败', e && e.stack ? e.stack : String(e));
  }

  /* 进程级异常:以前这些只在开发者工具的终端里一闪而过,打包版连终端都没有。
   * 这里只记录、不再抛出 —— 在 handler 里重新 throw 会变成死循环;
   * 应用要不要退出交给 Electron 自己的策略(界面崩溃见下面的 render-process-gone)。 */
  process.on('uncaughtException', (e) => mlog('error', '主进程未捕获异常', e && e.stack ? e.stack : String(e)));
  process.on('unhandledRejection', (e) => mlog('error', '主进程未处理的 Promise 拒绝', e && e.stack ? e.stack : String(e)));

  mlog('info', '应用启动', [
    '版本 ' + app.getVersion(),
    '打包 ' + (app.isPackaged ? '是' : '否'),
    '平台 ' + process.platform + ' / ' + process.arch,
    'Electron ' + process.versions.electron + ' · Chromium ' + process.versions.chrome,
    '用户数据 ' + app.getPath('userData'),
    '日志 ' + (logs ? logs.file() : '(未就绪)'),
  ].join('\n'));

  /* 自检时把主进程里的未捕获异常/未处理拒绝也记进报告:
   * 这类异常只会让某个回调"悄悄不执行"(比如下载完成后的历史登记),
   * 表面上一切正常,不记下来根本查不到。 */
  if (SMOKE) {
    process.on('uncaughtException', (e) => smokeState.notes.push('[uncaught] ' + (e && e.stack ? e.stack : e)));
    process.on('unhandledRejection', (e) => smokeState.notes.push('[unhandled] ' + (e && e.stack ? e.stack : e)));
  }

  if (!DEV_URL && !fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    mlog('error', '缺少构建产物', path.join(DIST_DIR, 'index.html'));
    dialog.showErrorBox('缺少构建产物', `没有找到 ${path.join(DIST_DIR, 'index.html')}。\n\n请在工程目录先执行 npm run build,或用 npm run dist 重新打包。`);
    app.exit(2);
    return;
  }

  let server = null;
  if (DEV_URL) {
    appOrigin = DEV_URL.replace(/\/+$/, '');
    mlog('info', '使用开发服务器', appOrigin);
  } else {
    const started = await startStaticServer();
    server = started.server;
    appOrigin = started.origin;
    mlog('info', '静态服务已启动', '地址 ' + appOrigin + '\n站点根目录 ' + DIST_DIR);
  }

  /* 导出落盘 / 下载列表。必须在 installDownloadHandler 之前建好 ——
   * will-download 里要用它分配落点。SMOKE 模式下仍创建(自检要覆盖下载历史这条链路),
   * 但导出走 --smoke-out,不落进 downloads/。 */
  downloads = createDownloads({
    execPath: process.execPath,
    appDir: resolveExportAppDir(),
    userDataDir: app.getPath('userData'),
    downloadsHome: app.getPath('downloads'),
    log: (m) => { if (SMOKE) smokeState.notes.push(m); },
  });

  installDownloadHandler(() => mainWindow);

  const restored = readWindowState() || {};
  mainWindow = createWindow(appOrigin, restored);
  try {
    const bounds = mainWindow.getBounds();
    mlog('info', '窗口已创建', '页面 ' + appOrigin + '\n窗口 ' + bounds.width + '×' + bounds.height + (restored.maximized ? '(最大化)' : ''));
  } catch { /* 拿不到窗口尺寸不影响任何事 */ }

  /* 诊断收集:控制台告警/错误 + 4xx/5xx 与网络失败。
   * 平时只在开发者工具里能看到的这些东西,自检模式会把它们写进报告 —— 
   * "界面看着正常但缺了张图"这类问题只有这样才抓得住。 */
  const diagnostics = { consoleIssues: [], badResponses: [] };
  mainWindow.webContents.on('console-message', (...args) => {
    let level;
    let message;
    let source = '';
    let line = 0;
    if (args.length >= 5) { [, level, message, line, source] = args; }
    else if (args[0] && typeof args[0] === 'object' && 'message' in args[0]) {
      ({ level, message, sourceId: source, lineNumber: line } = args[0]);
    } else return;
    const severe = level === 'warning' || level === 'error' || (typeof level === 'number' && level >= 2);
    if (!severe) return;
    diagnostics.consoleIssues.push({ level: String(level), message: String(message).slice(0, 500), source: String(source || ''), line });
  });
  session.defaultSession.webRequest.onCompleted({ urls: ['*://*/*'] }, (d) => {
    if (d.statusCode >= 400) diagnostics.badResponses.push({ status: d.statusCode, method: d.method, url: d.url.slice(0, 300) });
  });
  session.defaultSession.webRequest.onErrorOccurred({ urls: ['*://*/*'] }, (d) => {
    diagnostics.badResponses.push({ status: -1, error: d.error, method: d.method, url: d.url.slice(0, 300) });
  });

  /* 自检 / 布局审计直接进编辑器(?view=editor):它们量的是编辑器几何与导出链路,
   * 开始页盖在上面会让截图与点击全部落在开始页上。开始页自己的回归在
   * tools/verify-start-screen.mjs(它显式带 ?view=home)。 */
  try {
    await mainWindow.loadURL(appOrigin + '/index.html' + (SMOKE || MEASURE ? '?view=editor' : ''));
  } catch (e) {
    /* 加载失败(服务没起来 / 产物被删)以前只会留下一扇白窗口,现在日志里至少有原因;
     * 仍然把异常抛出去,保持 bootstrap 原本的失败行为。 */
    mlog('error', '加载页面失败', appOrigin + '\n' + (e && e.message ? e.message : String(e)));
    throw e;
  }

  if (SMOKE) {
    const { runSmoke } = require('./smoke.cjs');
    /* 自检期间临时改成「询问保存位置」。
     * 桌面端正常导出是渲染进程把字节流交给主进程(dfae:downloads-save)并静默落盘,
     * 自检需要看到「导出 → 落盘 → 登记历史」这条链路走得通,而它的观测点在 will-download 上,
     * 所以这里把自动保存关掉,让导出退回 <a download> 那条管线(会由 --smoke 分支直接写进
     * --smoke-out,不弹任何对话框)。跑完立刻改回用户原来的设置,绝不留下痕迹。 */
    const promptBefore = downloads.getPromptOnSave();
    downloads.setPromptOnSave(true);
    smokeState.notes.push('自检期间临时关闭自动保存(promptOnSave=true),跑完会还原');
    let code;
    try {
      code = await runSmoke({
        win: mainWindow,
        origin: appOrigin,
        outDir: SMOKE_OUT,
        exportFormat: SMOKE_EXPORT,
        exportTimeoutMs: SMOKE_EXPORT_TIMEOUT,
        diagnostics,
        smokeState,
        distDir: DIST_DIR,
        downloads,
      });
    } finally {
      downloads.setPromptOnSave(promptBefore);
    }
    if (server) server.close();
    app.exit(code);
    return;
  }

  if (MEASURE) {
    const { runMeasure } = require('./measure.cjs');
    const code = await runMeasure({ win: mainWindow, origin: appOrigin, outDir: MEASURE_OUT, downloads });
    if (server) server.close();
    app.exit(code);
    return;
  }

  mainWindow.show();

  app.on('window-all-closed', () => {
    mlog('info', '所有窗口已关闭,退出应用');
    if (server) server.close();
    if (aiService) { try { void aiService.dispose(); } catch (e) {} }
    app.quit();
  });
}

/* 单实例:第二次双击只把已有窗口拿到前台,避免开出两个一模一样的应用。 */
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('before-quit', () => {
    if (aiService) { try { void aiService.dispose(); } catch (e) {} }
  });
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  /* 渲染进程崩溃时别静默留个白窗口,至少告诉用户发生了什么。 */
  app.on('render-process-gone', (_e, _wc, details) => {
    mlog('error', '渲染进程异常退出', '原因 ' + details.reason + ' · 退出码 ' + details.exitCode);
    if (SMOKE) return;
    dialog.showErrorBox('界面进程异常退出', `原因:${details.reason}\n\n重新打开应用即可继续。`);
  });

  app.whenReady().then(bootstrap);
}

/* ---------------------------------------------------------------------------
 * 5. 渲染进程可调用的小接口(见 preload.cjs)
 * ------------------------------------------------------------------------- */
ipcMain.handle('dfae:info', () => ({
  version: app.getVersion(),
  name: app.getName(),
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  node: process.versions.node,
  platform: process.platform,
  arch: process.arch,
  packaged: app.isPackaged,
  downloadsDir: app.getPath('downloads'),
  userDataDir: app.getPath('userData'),
  /* 本应用的导出目录与下载历史文件位置(与系统「下载」区分开,面板上要如实显示) */
  exportDir: downloads ? downloads.dir() : '',
  historyFile: downloads ? downloads.historyFile() : '',
}));

/* ---------------------------------------------------------------------------
 * 5b. 更新检查(开始页的「检查更新」)
 *
 * 为什么放在主进程:主进程用的是 Electron 的 net.fetch,它**走系统代理设置** ——
 * 渲染进程的 fetch 不认系统代理,公司网络 / 代理后面就只剩"网络错误";
 * 顺带也少一道跨域开关(api.gitcode.com 的 ACAO 是动态的:带 Origin 才给,
 * 代理或网关一变就可能没有,不该把"能不能检查更新"押在这上面)。
 *
 * 顺序是 GitCode 静态清单 → GitCode API → GitHub API:
 *   · 静态清单读 raw.gitcode.com 上的 package.json(版本号唯一真源),不消耗匿名 API 配额,
 *     附件地址直接拼 GitCode 发行版下载地址 —— 国内检查更新与下载都继续走 GitCode;
 *   · GitCode API 在静态清单暂未同步时兜底;GitHub API 只作最后的应急兜底。
 * 静态清单比当前版本新时,先 HEAD 一下 GitCode 上的 Setup.exe 确认附件已上传:
 * 发版流程先推版本号再打包,这样构建窗口里不会提前提示一个还下不到的版本。
 * 所有源都失败时把每一源的失败原因一起返回,日志里能区分是哪一跳失败。
 * ------------------------------------------------------------------------- */
const UPDATE_SOURCES = [
  { id: 'gitcode', label: 'GitCode', name: 'GitCode 静态清单', via: '静态清单', staticPackage: true, url: '' },
  { id: 'gitcode', label: 'GitCode', name: 'GitCode API', via: 'API', url: 'https://api.gitcode.com/api/v5/repos/TFR-Studios/DeltaForceAnimation_app/releases/latest' },
  { id: 'github', label: 'GitHub', name: 'GitHub API', via: 'API', url: 'https://api.github.com/repos/TFR-Studios/DeltaForceAnimation_app/releases/latest' },
];

/** 带超时的 JSON 请求。超时用 AbortController:Promise.race 只是"不再等",请求还挂着。 */
async function fetchReleaseJson(url, timeoutMs, extraHeaders) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs || 8000);
  try {
    const res = await net.fetch(url, {
      signal: ctrl.signal,
      headers: {
        accept: 'application/json',
        /* GitHub 的 API 对没有 User-Agent 的请求返回 403,这里显式给一个 */
        'user-agent': 'DeltaForceAnimationEditor/' + app.getVersion(),
        ...(extraHeaders || {}),
      },
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** HEAD 一下 GitCode 上的安装包,确认这个版本真的已经上传(只看状态码,不下载正文)。 */
async function updateAssetReady(release) {
  const asset = windowsSetupAsset(release);
  if (!asset) return false;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await net.fetch(asset.url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: ctrl.signal,
      headers: { 'user-agent': 'DeltaForceAnimationEditor/' + app.getVersion() },
    });
    try { if (res.body) await res.body.cancel(); } catch { /* HEAD 通常没有正文 */ }
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

ipcMain.handle('dfae:check-update', async () => {
  const tried = [];
  for (const src of UPDATE_SOURCES) {
    const name = src.name || src.label;
    try {
      const url = src.staticPackage ? manifestRequestUrl() : src.url;
      const raw = await fetchReleaseJson(url, src.staticPackage ? 6000 : 8000, src.staticPackage ? { 'cache-control': 'no-cache' } : null);
      const data = src.staticPackage ? releaseFromPackageJson(raw) : raw;
      if (!data || !data.tag_name) throw new Error('返回内容里没有版本号');
      if (src.staticPackage && isNewerVersion(data.tag_name, app.getVersion()) && !(await updateAssetReady(data))) {
        throw new Error('GitCode 上这一版的安装包还没就绪');
      }
      mlog('info', '检查更新成功', src.label + ' → ' + String(data.tag_name) + (src.via ? '（' + src.via + '）' : ''));
      return { ok: true, source: src.id, label: src.label, release: data };
    } catch (e) {
      tried.push(name + ': ' + ((e && e.message) || String(e)));
      mlog('warn', '检查更新失败(' + name + ')', String((e && e.message) || e));
    }
  }
  mlog('warn', '检查更新失败:所有更新源都不可用', tried.join('\n'));
  return { ok: false, tried };
});

/* ---------------------------------------------------------------------------
 * 5c. 应用内更新:下载安装包 → 校验 → 启动安装器 → 退出自己
 *
 * 为什么能在应用内装:NSIS 安装包(向导式,默认装到 %LOCALAPPDATA%,可在安装器里改路径)会**替换**掉
 * 正在运行的程序,所以必须先退出自己再启动安装器 —— 运行中的 exe 在 Windows 上不允许被覆盖。
 * 安装器是 detached 启动的:主进程退出后它还活着;参数 /S 静默安装(不弹向导)、--updated 用覆盖安装模式
 * (跳过目录页、保留快捷方式状态)、--force-run 装完把新版拉起来(见 build/installer.nsh)。
 *
 * 三条硬约束(改动这里之前先读):
 *   1) 只允许从发行版站点下载 —— URL 走白名单,不然这个接口等于"任意地址下载并执行";
 *   2) 只接受我方临时目录里的 .exe,并且校验 PE 头(MZ)—— 下载到一半的文件不能被当成安装包执行;
 *   3) 便携版不能用这条路:它每次启动都解压到 %TEMP%,没有固定安装目录可替换,
 *      所以便携版把 canSelfUpdate 报成 false,界面退回「前往下载」。
 * ------------------------------------------------------------------------- */
const UPDATE_DOWNLOAD_HOSTS = new Set([
  'gitcode.com',
  'api.gitcode.com',
  'raw.gitcode.com',
  'github.com',
  'objects.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);
/* 安装包的落地目录:系统临时目录下的固定子目录,退出时不需要清理(系统会收)。 */
function updateDownloadDir() {
  const dir = path.join(app.getPath('temp'), 'dfae-update');
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* 已存在 */ }
  return dir;
}
/** 便携版判定:electron-builder 给便携版注入 PORTABLE_EXECUTABLE_DIR。 */
const IS_PORTABLE = !!process.env.PORTABLE_EXECUTABLE_DIR;

let updateJob = null; // { req, file, stream, cancelled, done }

function sendUpdateProgress(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('dfae:update-progress', payload);
  }
}

ipcMain.handle('dfae:update-capabilities', () => ({
  canSelfUpdate: !IS_PORTABLE && process.platform === 'win32',
  portable: IS_PORTABLE,
  platform: process.platform,
}));

ipcMain.handle('dfae:update-download', async (_e, arg) => {
  const rawUrl = String((arg && arg.url) || '');
  const rawName = String((arg && arg.filename) || '');
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: '下载地址不合法' };
  }
  if (parsed.protocol !== 'https:') {
    mlog('warn', '更新下载被拒绝:不是 https 地址', rawUrl);
    return { ok: false, error: '只允许 https 下载' };
  }
  if (!UPDATE_DOWNLOAD_HOSTS.has(parsed.hostname)) {
    mlog('warn', '更新下载被拒绝:不在允许的下载站点内', parsed.hostname);
    return { ok: false, error: '不在允许的下载站点内: ' + parsed.hostname };
  }
  if (!IS_PORTABLE && process.platform !== 'win32') return { ok: false, error: '当前平台不支持应用内安装' };

  if (updateJob && !updateJob.done) {
    mlog('warn', '更新下载被拒绝:已经有一个下载在进行中');
    return { ok: false, error: '已经有一个下载在进行中' };
  }

  /* 文件名:只保留安全字符,并且必须以 .exe 结尾(应用内安装只处理 Windows 安装包) */
  const safeName = rawName.replace(/[\\/:*?"<>|]/g, '_').trim() || 'setup.exe';
  if (!/\.exe$/i.test(safeName)) return { ok: false, error: '只支持下载 .exe 安装包' };
  const dir = updateDownloadDir();
  const file = path.join(dir, Date.now() + '-' + safeName);
  const stream = fs.createWriteStream(file);
  mlog('info', '开始下载更新安装包', rawUrl + '\n文件名 ' + safeName + '\n落地 ' + file);

  return await new Promise((resolve) => {
    let received = 0;
    let total = 0;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      updateJob = null;
      try { stream.close(); } catch { /* ignore */ }
      if (!result.ok) { try { fs.unlinkSync(file); } catch { /* ignore */ } }
      if (result.ok) {
        mlog('info', '更新安装包下载完成', file + '\n' + Math.round((result.size || 0) / 1024 / 1024) + ' MB');
      } else {
        mlog('warn', '更新安装包下载失败', String(result.error || ''));
      }
      resolve(result);
    };

    const req = net.request({ method: 'GET', url: parsed.toString(), redirect: 'follow' });
    updateJob = { req, file, stream, done: false, cancelled: false };

    req.on('response', (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        finish({ ok: false, error: '下载失败(HTTP ' + res.statusCode + ')' });
        return;
      }
      total = Number(res.headers['content-length'] || 0) || 0;
      sendUpdateProgress({ phase: 'start', received: 0, total, pct: 0 });
      let lastSent = 0;
      res.on('data', (chunk) => {
        received += chunk.length;
        stream.write(chunk);
        const now = Date.now();
        /* 进度事件按 120ms 节流:每块都发会把 IPC 通道塞爆,而进度条 8 帧/秒已经够顺 */
        if (now - lastSent > 120 || (total && received >= total)) {
          lastSent = now;
          sendUpdateProgress({ phase: 'downloading', received, total, pct: total ? Math.min(99, Math.round((received / total) * 100)) : 0 });
        }
      });
      res.on('end', () => {
        stream.end(() => {
          /* 校验:大小与 Content-Length 一致(拿不到 Content-Length 时跳过),
           * 且文件头必须是 MZ —— 下载到一半的残包不能被当作安装器启动。 */
          const size = (() => { try { return fs.statSync(file).size; } catch { return -1; } })();
          if (total && size !== total) {
            finish({ ok: false, error: '下载不完整(' + size + '/' + total + ' 字节)' });
            return;
          }
          let head = Buffer.alloc(0);
          try {
            const fd = fs.openSync(file, 'r');
            head = Buffer.alloc(2);
            fs.readSync(fd, head, 0, 2, 0);
            fs.closeSync(fd);
          } catch { /* 读不到头就按失败处理 */ }
          if (head.toString('latin1') !== 'MZ') {
            finish({ ok: false, error: '下载下来的文件不是 Windows 可执行文件' });
            return;
          }
          sendUpdateProgress({ phase: 'done', received, total: total || size, pct: 100 });
          finish({ ok: true, path: file, size, name: safeName });
        });
      });
      res.on('aborted', () => finish({ ok: false, error: '下载被中断' }));
      res.on('error', (err) => finish({ ok: false, error: '下载出错: ' + (err && err.message) }));
    });

    req.on('error', (err) => finish({ ok: false, error: '下载失败: ' + (err && err.message) }));
    req.end();
  });
});

ipcMain.handle('dfae:update-cancel', () => {
  if (!updateJob) return false;
  mlog('warn', '取消更新下载');
  updateJob.cancelled = true;
  try { updateJob.req.abort(); } catch { /* ignore */ }
  const file = updateJob.file;
  updateJob = null;
  try { if (file) fs.unlinkSync(file); } catch { /* ignore */ }
  sendUpdateProgress({ phase: 'cancelled' });
  return true;
});

ipcMain.handle('dfae:update-install', async (_e, arg) => {
  const file = String((arg && arg.path) || '');
  const dir = updateDownloadDir();
  /* 只接受我们自己下载到临时目录里的文件:路径必须落在该目录内,且是 .exe */
  const resolved = path.resolve(file);
  if (!resolved.startsWith(path.resolve(dir) + path.sep)) {
    mlog('warn', '安装更新失败:安装包路径不在允许范围内', resolved);
    return { ok: false, error: '安装包路径不在允许范围内' };
  }
  if (!/\.exe$/i.test(resolved)) {
    mlog('warn', '安装更新失败:不是 .exe 安装包', resolved);
    return { ok: false, error: '不是安装包' };
  }
  if (!fs.existsSync(resolved)) {
    mlog('warn', '安装更新失败:安装包已被删除', resolved);
    return { ok: false, error: '安装包已被删除,请重新下载' };
  }
  try {
    const fd = fs.openSync(resolved, 'r');
    const head = Buffer.alloc(2);
    fs.readSync(fd, head, 0, 2, 0);
    fs.closeSync(fd);
    if (head.toString('latin1') !== 'MZ') {
      mlog('warn', '安装更新失败:安装包损坏(文件头不是 MZ)', resolved);
      return { ok: false, error: '安装包损坏' };
    }
  } catch (e) {
    mlog('warn', '安装更新失败:安装包读取失败', (e && e.message) || String(e));
    return { ok: false, error: '安装包读取失败: ' + (e && e.message) };
  }

  /* detached + unref:主进程退出后安装器继续跑。
   * /S 静默 + --updated 覆盖安装 + --force-run 装完自动拉起新版 —— 三个参数缺一不可:
   *   少了 /S 会弹出安装向导(应用已经退出了,用户面对的是一堆没人点的页面);
   *   少了 --updated 会走"全新安装"分支,旧快捷方式被删掉后不再重建;
   *   少了 --force-run 静默安装完成后新版不会自己起来(向导式的"完成页自动运行"在静默下不生效)。 */
  mlog('info', '开始安装更新', resolved + '\n启动安装器后本进程退出');
  const child = spawn(resolved, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' });
  child.unref();
  setTimeout(() => { try { app.quit(); } catch { /* ignore */ } }, 400);
  return { ok: true };
});

/* ---------------------------------------------------------------------------
 * 7b. 封禁后的「卸载软件」按钮
 *
 * 只在打包后的 Windows 应用里工作:
 *   · NSIS 安装版:找到安装目录里的 Uninstall*.exe,延迟 2 秒后以 /S 静默运行;
 *   · 便携版:延迟删除 PORTABLE_EXECUTABLE_FILE 指向的原始 exe。
 * 同时清掉本机登录会话(auth-state.json),这样重装后回到登录界面而不是卡在旧会话。
 * 先让本进程退出,再由 PowerShell 延迟执行,避免卸载器认为程序仍在运行。
 * ------------------------------------------------------------------------- */
function findAppUninstaller() {
  const dir = path.dirname(process.execPath);
  try {
    const hit = fs.readdirSync(dir).find((name) => /^Uninstall.*\.exe$/i.test(name));
    if (hit) return path.join(dir, hit);
  } catch { /* 忽略 */ }
  try {
    const { execFileSync } = require('node:child_process');
    const roots = [
      'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
      'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    ];
    for (const root of roots) {
      let out = '';
      try {
        out = execFileSync('reg.exe', ['query', root, '/s', '/f', '三角洲行动动画编辑器', '/d'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      } catch (e) {
        out = e && e.stdout ? String(e.stdout) : '';
      }
      for (const line of out.split(/\r?\n/)) {
        const m = /UninstallString\s+REG_\w+\s+(.+)$/i.exec(line.trim());
        if (!m) continue;
        let cmd = m[1].trim();
        if (cmd.charAt(0) === '"') {
          const end = cmd.indexOf('"', 1);
          if (end > 0) cmd = cmd.slice(1, end);
        } else {
          cmd = cmd.split(/\s+/)[0];
        }
        if (/\.exe$/i.test(cmd) && fs.existsSync(cmd)) return cmd;
      }
    }
  } catch { /* 忽略 */ }
  return '';
}

ipcMain.handle('dfae:auth-uninstall', async () => {
  if (!app.isPackaged) return { ok: false, error: '当前运行方式不支持一键卸载' };
  if (process.platform !== 'win32') return { ok: false, error: '当前平台不支持一键卸载' };
  try {
    const stateFile = path.join(app.getPath('userData'), 'auth-state.json');
    try { fs.rmSync(stateFile, { force: true }); } catch { /* 忽略 */ }

    const portable = String(process.env.PORTABLE_EXECUTABLE_FILE || '');
    let target = '';
    let script = '';
    if (portable && fs.existsSync(portable)) {
      target = portable;
      script = "Start-Sleep -Seconds 2; Remove-Item -LiteralPath '" + portable.replace(/'/g, "''") + "' -Force -ErrorAction SilentlyContinue";
    } else {
      const uninstaller = findAppUninstaller();
      if (!uninstaller) return { ok: false, error: '没有找到卸载程序' };
      target = uninstaller;
      script = "Start-Sleep -Seconds 2; Start-Process -FilePath '" + uninstaller.replace(/'/g, "''") + "' -ArgumentList '/S' -WindowStyle Hidden";
    }
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    const helper = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], { detached: true, stdio: 'ignore', windowsHide: true });
    helper.unref();
    mlog('info', '已启动卸载程序', target);
    setTimeout(() => { try { app.quit(); } catch { /* ignore */ } }, 300);
    return { ok: true };
  } catch (e) {
    mlog('error', '卸载失败', e && e.stack ? e.stack : String(e));
    return { ok: false, error: '卸载失败：' + (e && e.message ? e.message : String(e)) };
  }
});

ipcMain.handle('dfae:open-external', (_e, url) => {
  const s = String(url || '');
  if (!/^https?:\/\//i.test(s)) return false;   // 只允许 http(s),避免被当作命令打开
  shell.openExternal(s);
  return true;
});

ipcMain.handle('dfae:reveal-file', (_e, file) => {
  const s = String(file || '');
  if (!s) return false;
  shell.showItemInFolder(s);
  return true;
});

/* ---------------------------------------------------------------------------
 * 6. 下载列表 / 下载历史(渲染进程的「下载列表」面板)
 *
 * 这里每个 handle 都只在 downloads 就绪后工作。bootstrap 之前(理论上不会发生)
 * 或创建失败时统一返回空结果,页面表现为「列表为空」而不是整块功能报错。
 * ------------------------------------------------------------------------- */

/** 下载列表(已与磁盘对账)。deep=true 时额外做一次有限深度的「文件被挪走」搜索。 */
ipcMain.handle('dfae:downloads-list', (_e, arg) => {
  if (!downloads) return { dir: '', historyFile: '', promptOnSave: false, entries: [], total: 0, missing: 0 };
  return downloads.list({ deep: !!(arg && arg.deep) });
});

/** 开/关「每次导出询问保存位置」。关掉 = 自动保存进 downloads/。 */
ipcMain.handle('dfae:downloads-prompt', (_e, on) => (downloads ? downloads.setPromptOnSave(!!on) : false));

/** 导出落盘:渲染进程把字节流传过来,主进程写进 downloads/ 并登记历史。
 * 返回 { mode:'auto', name, path, entry };用户关掉「自动保存」时返回 { mode:'prompt' },
 * 由页面退回 <a download> 走原生「另存为」。 */
ipcMain.handle('dfae:downloads-save', async (_e, filename, bytes) => {
  if (!downloads) throw new Error('下载历史尚未就绪');
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  try {
    const res = await downloads.saveBytes(buf, String(filename || 'animation.mp4'), { source: 'export' });
    /* 自检时记录这次落盘决策:能区分「页面没走 IPC」「用户关了自动保存」与「真的写失败了」。 */
    if (SMOKE) smokeState.notes.push('[ipc-save] ' + filename + ' → ' + res.mode + (res.path ? ' ' + res.path : ''));
    if (res.mode === 'auto') {
      mlog('info', '导出落盘完成', String(res.name || filename) + '\n' + String(res.path || '') + '\n' + buf.length + ' 字节');
    } else {
      mlog('info', '导出改用系统另存为', String(filename));   // 用户关了「自动保存」,不是错误
    }
    return res;
  } catch (e) {
    mlog('error', '导出落盘失败', String(filename) + '\n' + ((e && e.message) || String(e)));
    throw e;                                                   // 保持原有行为:页面要拿到失败
  }
});

/** 重命名。返回新的条目;重名不会覆盖,自动加序号后缀。 */
ipcMain.handle('dfae:downloads-rename', (_e, id, name) => {
  if (!downloads) throw new Error('下载历史尚未就绪');
  try {
    const entry = downloads.rename(String(id || ''), String(name || ''));
    mlog('info', '下载记录重命名', String(id || '') + ' → ' + entry.name);
    return entry;
  } catch (e) {
    mlog('warn', '下载记录重命名失败', String(id || '') + '\n' + ((e && e.message) || String(e)));
    throw e;
  }
});

/** 删除。mode='file' 连文件一起删;默认只删记录,磁盘上的视频保持不动。 */
ipcMain.handle('dfae:downloads-remove', (_e, id, mode) => {
  if (!downloads) return { ok: false };
  const withFile = mode === 'file';
  try {
    const res = downloads.remove(String(id || ''), withFile ? 'file' : 'record');
    if (res.ok) mlog('info', withFile ? '删除下载记录与文件' : '删除下载记录', String(id || ''));
    else mlog('warn', '删除下载记录失败:记录不存在', String(id || ''));
    return res;
  } catch (e) {
    mlog('error', '删除下载记录失败', String(id || '') + '\n' + ((e && e.message) || String(e)));
    throw e;
  }
});

/** 在资源管理器里定位:传条目 id 就定位该文件,传空就打开下载目录。 */
ipcMain.handle('dfae:downloads-reveal', (_e, id) => {
  if (!downloads) return false;
  const target = downloads.resolvePath(id ? String(id) : '');
  if (!target) return false;
  if (fs.existsSync(target) && fs.statSync(target).isFile()) shell.showItemInFolder(target);
  else shell.openPath(target);
  return true;
});

/** 用系统默认播放器打开;文件不在时返回 false,由页面提示「文件已不在原位置」。 */
ipcMain.handle('dfae:downloads-open', async (_e, id) => {
  if (!downloads) return false;
  const target = downloads.resolvePath(id ? String(id) : '');
  if (!target || !fs.existsSync(target) || !fs.statSync(target).isFile()) return false;
  const err = await shell.openPath(target);
  return !err;
});

/* ---------------------------------------------------------------------------
 * 6b. 日志持久化(渲染进程日志页的 window.dfaeLogs)
 *
 * 落盘、轮转、合并读取都在 logs.cjs;这里只做三件事:把 IPC 接到日志控制器、
 * 用系统「另存为」对话框拿到导出路径、把剪贴板/资源管理器这类系统能力包成布尔结果。
 *
 * 与 6 段一致:logs 未就绪(理论上只会在 bootstrap 之前或初始化失败时出现)时
 * 一律返回空结果 / ok:false,让页面表现为「没有日志」,而不是弹一个看不懂的异常。
 * ------------------------------------------------------------------------- */

ipcMain.handle('dfae:logs-append', (_e, records) => {
  if (!logs) return { ok: false, written: 0, error: '日志尚未就绪' };
  return logs.append(records);
});

ipcMain.handle('dfae:logs-read', (_e, opts) => {
  if (!logs) return { ok: false, records: [], total: 0, dir: '', file: '', error: '日志尚未就绪' };
  return logs.read(opts || {});
});

/** 清空两代日志文件。页面随后重新 read 就会拿到空列表。 */
ipcMain.handle('dfae:logs-clear', () => (logs ? logs.clear() : { ok: false, error: '日志尚未就绪' }));

/**
 * 导出日志文本。
 * 硬约束:只写用户在「另存为」对话框里亲手选中的路径 —— 页面传来的 text 只是内容,
 * defaultName 只作为对话框里的建议文件名(会被清掉路径分隔符和非法字符),
 * 所以这个通道并不等于给页面一个「写任意文件」的能力。
 */
ipcMain.handle('dfae:logs-export', async (_e, text, defaultName) => {
  if (!logs) return { ok: false, error: '日志尚未就绪' };
  try {
    const info = logs.info();
    const options = {
      title: '导出日志',
      defaultPath: path.join(info.dir, safeLogName(defaultName)),
      filters: [
        { name: '日志文件', extensions: ['log'] },
        { name: '文本文件', extensions: ['txt'] },
      ],
    };
    const picked = mainWindow && !mainWindow.isDestroyed()
      ? await dialog.showSaveDialog(mainWindow, options)
      : await dialog.showSaveDialog(options);
    if (!picked || picked.canceled || !picked.filePath) {
      mlog('info', '导出日志已取消');
      return { ok: true, canceled: true };     // 用户取消不是错误,页面不该因此弹红条
    }
    const written = logs.writeText(picked.filePath, String(text == null ? '' : text));
    if (!written.ok) {
      mlog('error', '导出日志失败', String(written.error || ''));
      return { ok: false, error: written.error };
    }
    mlog('info', '导出日志成功', written.path + '\n' + written.size + ' 字节');
    return { ok: true, path: written.path };
  } catch (e) {
    const reason = (e && e.message) || String(e);
    mlog('error', '导出日志失败', reason);
    return { ok: false, error: reason };
  }
});

/** 在资源管理器里打开日志目录(不存在先建,避免点了「打开目录」却什么都没发生)。 */
ipcMain.handle('dfae:logs-reveal', async () => {
  const dir = logs ? logs.dir() : path.join(app.getPath('userData'), 'logs');
  try {
    fs.mkdirSync(dir, { recursive: true });
    const err = await shell.openPath(dir);
    if (err) {
      mlog('warn', '打开日志目录失败', err);
      return false;
    }
    return true;
  } catch (e) {
    mlog('warn', '打开日志目录失败', (e && e.message) || String(e));
    return false;
  }
});

/** 复制到系统剪贴板。纯系统能力,与日志是否就绪无关。 */
ipcMain.handle('dfae:logs-copy', (_e, text) => {
  try {
    clipboard.writeText(String(text == null ? '' : text));
    return true;
  } catch {
    return false;
  }
});

/** 日志目录 / 文件 / 体积等信息,日志页顶栏用来显示「日志存哪儿了」。 */
ipcMain.handle('dfae:logs-info', () => (logs
  ? logs.info()
  : { dir: '', file: '', rotated: '', size: 0, rotatedSize: 0, maxBytes: 0, version: '' }));

/**
 * 建议文件名:只留最后一段、去掉 Windows 非法字符,扩展名只认 .log/.txt,其余补 .log。
 * 对话框里出现一个带反斜杠的怪名字只会让用户迷惑。
 */
function safeLogName(name) {
  const fallback = 'dfae-logs.log';
  let base = String(name == null ? '' : name).trim();
  if (!base) base = fallback;
  base = base.split(/[\\/]/).pop() || fallback;
  base = base.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
  if (!/\.(log|txt)$/i.test(base)) base += '.log';
  return base.length > 120 ? base.slice(-120) : base;
}

/* ---------------------------------------------------------------------------
 * 6c. 音频提取(渲染进程的 window.dfaeAudio)
 *
 * 能力全部在 electron/audio/ 里:gamedir 定位游戏目录、index 扫 pak 建清单、
 * extract 抽 .wem、vgmstream 解码试听。这里只做三件事:
 *   1) 把 IPC 接到服务对象;
 *   2) 索引构建的进度转发给窗口(整个过程在 worker 线程里,不阻塞界面);
 *   3) 服务未就绪时统一返回 ok:false,让页面显示"不可用"而不是抛异常。
 *
 * 红线:渲染进程只能传 id / 查询条件,不能传路径去读文件 ——
 * 所有路径都由主进程从索引或对话框里取。
 * ------------------------------------------------------------------------- */

const audioSvc = () => audioService;
const audioNotReady = { ok: false, error: '音频服务尚未就绪' };

ipcMain.handle('dfae:audio-detect-dir', () => (audioSvc() ? audioSvc().detectGameDir() : audioNotReady));
ipcMain.handle('dfae:audio-get-dir', () => (audioSvc() ? audioSvc().getGameDir() : { dir: null, valid: false }));
ipcMain.handle('dfae:audio-pick-dir', () => (audioSvc() ? audioSvc().pickGameDir() : audioNotReady));
ipcMain.handle('dfae:audio-set-dir', (_e, dir) => (audioSvc() ? audioSvc().setGameDir(String(dir || '')) : audioNotReady));
ipcMain.handle('dfae:audio-index-state', () => (audioSvc() ? audioSvc().getIndexState() : { ready: false, count: 0, building: false }));
ipcMain.handle('dfae:audio-search', (_e, opts) => (audioSvc() ? audioSvc().search(opts || {}) : { total: 0, items: [] }));
ipcMain.handle('dfae:audio-categories', () => (audioSvc() ? audioSvc().getCategories() : { items: [] }));
ipcMain.handle('dfae:audio-export', (_e, opts) => (audioSvc() ? audioSvc().exportAudio(opts || {}) : audioNotReady));
ipcMain.handle('dfae:audio-preview', (_e, id) => (audioSvc() ? audioSvc().previewAudio(String(id || '')) : audioNotReady));
ipcMain.handle('dfae:audio-export-dir', () => (audioSvc() ? audioSvc().getExportDir() : { dir: '' }));
ipcMain.handle('dfae:audio-pick-export-dir', () => (audioSvc() ? audioSvc().pickExportDir() : audioNotReady));

ipcMain.handle('dfae:audio-build-index', async () => {
  if (!audioSvc()) return audioNotReady;
  return audioSvc().buildIndex((p) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      try { mainWindow.webContents.send('dfae:audio-progress', p); } catch (e) {}
    }
  });
});

/* ---------------------------------------------------------------------------
 * 6d. 图片/图标提取(渲染进程的 window.dfaeIcons)
 *
 * 能力全部在 electron/icons/ 里:sprite 解析、图集定位、BC7 局部解码、PNG 编码,
 * 以及独立 Texture2D 的元数据解析与整张 mip 解码(见 texture.cjs)。
 * 这里与音频段一样只做三件事:接 IPC、转发索引进度、未就绪时统一 ok:false。
 * 红线相同:渲染进程只传条目 id / 查询条件 / 染色键,不能传路径读任意文件。
 * 检索与预览的入参多了一个 kind(可选),导出统一走 dfae:icons-export-items。
 * ------------------------------------------------------------------------- */

const iconsSvc = () => iconsService;
const iconsNotReady = { ok: false, error: '图标服务尚未就绪' };

ipcMain.handle('dfae:icons-detect-dir', () => (iconsSvc() ? iconsSvc().detectGameDir() : iconsNotReady));
ipcMain.handle('dfae:icons-get-dir', () => (iconsSvc() ? iconsSvc().getGameDir() : { dir: null, valid: false }));
ipcMain.handle('dfae:icons-pick-dir', () => (iconsSvc() ? iconsSvc().pickGameDir() : iconsNotReady));
ipcMain.handle('dfae:icons-set-dir', (_e, dir) => (iconsSvc() ? iconsSvc().setGameDir(String(dir || '')) : iconsNotReady));
ipcMain.handle('dfae:icons-index-state', () => (iconsSvc() ? iconsSvc().getIndexState() : { ready: false, count: 0, building: false }));
ipcMain.handle('dfae:icons-search', (_e, opts) => (iconsSvc() ? iconsSvc().search(opts || {}) : { total: 0, items: [] }));
ipcMain.handle('dfae:icons-categories', () => (iconsSvc() ? iconsSvc().getCategories() : { items: [] }));
ipcMain.handle('dfae:icons-preview', (_e, opts) => {
  if (!iconsSvc()) return iconsNotReady;
  const o = opts || {};
  return iconsSvc().preview(String(o.id || ''), String(o.tint || 'none'), Number(o.maxEdge) || 0);
});
ipcMain.handle('dfae:icons-export', (_e, opts) => (iconsSvc() ? iconsSvc().exportIcons(opts || {}) : iconsNotReady));
/* 统一导出(图标 + 图片混合):opts = { ids, tint?, kind? };图标染色、图片不染色。 */
ipcMain.handle('dfae:icons-export-items', (_e, opts) => (iconsSvc() ? iconsSvc().exportItems(opts || {}) : iconsNotReady));
ipcMain.handle('dfae:icons-export-dir', () => (iconsSvc() ? iconsSvc().getExportDir() : { dir: '' }));
ipcMain.handle('dfae:icons-pick-export-dir', () => (iconsSvc() ? iconsSvc().pickExportDir() : iconsNotReady));

ipcMain.handle('dfae:icons-build-index', async () => {
  if (!iconsSvc()) return iconsNotReady;
  return iconsSvc().buildIndex((p) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      try { mainWindow.webContents.send('dfae:icons-progress', p); } catch (e) {}
    }
  });
});

/* ---------------------------------------------------------------------------
 * 6e. AI 素材助手 / MCP 服务(渲染进程的 window.dfaeAI)
 *
 * 配置读写、API Key、OpenAI 兼容请求与 MCP 生命周期都在 electron/ai.cjs;
 * 这里只转发具名 IPC 与工具调用进度。渲染进程永远拿不到明文密钥。
 * ------------------------------------------------------------------------- */
const aiNotReady = { ok: false, error: 'AI 助手尚未就绪' };

/* AI 软件动作：主进程只做白名单校验与转发，渲染进程 ACK 才代表实际完成。 */
const AI_APP_ACTION_TIMEOUT_MS = 30000;
const aiAppActionPending = new Map();
const AI_APP_PAGES = new Set(['home', 'editor', 'image', 'audio', 'icons', 'logs', 'downloads', 'settings']);

function normalizeAIAppAction(input) {
  const arg = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const action = typeof arg.action === 'string' ? arg.action : '';
  const out = { action };
  if (action === 'navigate') {
    if (!AI_APP_PAGES.has(arg.page)) return { error: '目标页面无效' };
    out.page = arg.page;
  } else if (action === 'preview_audio' || action === 'preview_image') {
    if (typeof arg.id !== 'string' || !arg.id.trim() || arg.id.length > 512 || /[\u0000-\u001f]/.test(arg.id)) return { error: '素材 id 无效' };
    out.id = arg.id;
  } else if (action === 'play_pause') {
    if (arg.play !== undefined && typeof arg.play !== 'boolean') return { error: 'play 必须是布尔值' };
    if (arg.play !== undefined) out.play = arg.play;
  } else if (action === 'switch_animation') {
    if (typeof arg.key !== 'string' || !arg.key.trim() || arg.key.length > 80 || /[\u0000-\u001f]/.test(arg.key)) return { error: '动画 key 无效' };
    out.key = arg.key;
  } else if (action === 'set_theme') {
    if (arg.theme !== 'light' && arg.theme !== 'dark') return { error: '主题只能是 light 或 dark' };
    out.theme = arg.theme;
  } else if (action === 'list_animations') {
    /* 只读查询：渲染进程返回动画清单，不需要额外参数。 */
  } else {
    return { error: '不支持的软件动作' };
  }
  return { payload: out };
}

function performAIAppAction(input) {
  const normalized = normalizeAIAppAction(input);
  if (normalized.error) return Promise.resolve({ ok: false, message: normalized.error });
  const win = mainWindow;
  if (!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed()) {
    return Promise.resolve({ ok: false, message: '当前应用窗口不可用' });
  }
  const contents = win.webContents;
  const requestId = crypto.randomUUID();
  return new Promise((resolve) => {
    const finish = (result) => {
      const pending = aiAppActionPending.get(requestId);
      if (!pending) return;
      aiAppActionPending.delete(requestId);
      clearTimeout(pending.timer);
      try { contents.removeListener('destroyed', pending.onDestroyed); } catch (e) {}
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, message: '软件操作超时，未收到执行结果' }), AI_APP_ACTION_TIMEOUT_MS);
    const onDestroyed = () => finish({ ok: false, message: '应用窗口已关闭，操作未完成' });
    aiAppActionPending.set(requestId, { contents, finish, timer, onDestroyed });
    contents.once('destroyed', onDestroyed);
    try {
      contents.send('dfae:ai-app-action', Object.assign({ requestId }, normalized.payload));
    } catch (e) {
      finish({ ok: false, message: '无法派发软件操作：' + String(e && e.message || e) });
    }
  });
}

ipcMain.on('dfae:ai-app-action-result', (event, ack) => {
  if (!ack || typeof ack !== 'object' || typeof ack.requestId !== 'string') return;
  const pending = aiAppActionPending.get(ack.requestId);
  if (!pending || event.sender !== pending.contents) return;
  const result = ack.result && typeof ack.result === 'object' && !Array.isArray(ack.result) ? ack.result : {};
  const clean = { ok: result.ok === true, message: typeof result.message === 'string' && result.message ? result.message.slice(0, 500) : (result.ok === true ? '操作已完成' : '操作未完成') };
  for (const key of ['page', 'id', 'animation', 'theme']) {
    if (typeof result[key] === 'string') clean[key] = result[key].slice(0, 512);
  }
  if (typeof result.playing === 'boolean') clean.playing = result.playing;
  if (Array.isArray(result.animations)) {
    clean.animations = result.animations.slice(0, 50).map((item) => {
      const src = item && typeof item === 'object' ? item : {};
      const row = {
        key: typeof src.key === 'string' ? src.key.slice(0, 80) : '',
        label: typeof src.label === 'string' ? src.label.slice(0, 80) : '',
      };
      if (typeof src.no === 'number' && Number.isFinite(src.no)) row.no = src.no;
      if (src.active === true) row.active = true;
      return row;
    }).filter((item) => item.key);
  }
  pending.finish(clean);
});

ipcMain.handle('dfae:ai-state', () => (aiService ? aiService.getState() : aiNotReady));
ipcMain.handle('dfae:ai-list-models', async (_e, opts) => (aiService ? aiService.listModels(opts || {}) : aiNotReady));
ipcMain.handle('dfae:ai-save-config', async (_e, patch) => (aiService ? aiService.saveConfig(patch || {}) : aiNotReady));
ipcMain.handle('dfae:mcp-status', () => (aiService ? aiService.mcpStatus() : Object.assign({ running: false, enabled: false, port: 0, host: '127.0.0.1', endpoint: '', clients: 0, lastError: 'AI 助手尚未就绪', startedAt: 0, toolCount: 0 }, { ok: false })));
ipcMain.handle('dfae:mcp-restart', async () => (aiService ? aiService.restartMcp() : aiNotReady));
ipcMain.handle('dfae:ai-cancel', (_e, requestId) => (aiService ? aiService.cancel(String(requestId || '')) : aiNotReady));
ipcMain.handle('dfae:ai-chat', async (event, payload) => {
  if (!aiService) return Object.assign({ requestId: payload && payload.requestId ? String(payload.requestId) : '' }, aiNotReady);
  const p = payload && typeof payload === 'object' ? payload : {};
  return aiService.chat(p, (progress) => {
    if (event && event.sender && !event.sender.isDestroyed()) {
      try { event.sender.send('dfae:ai-progress', progress); } catch (e) {}
    }
  });
});
