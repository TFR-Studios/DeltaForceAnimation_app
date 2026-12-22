/* ============================================================================
 * 预加载脚本:在渲染进程里挂一个只有只读能力的 window.dfaeDesktop。
 *
 * 站点(src/main.ts)本身不需要任何桌面能力就能跑 —— 导出走 Blob + <a download>,
 * 由主进程的下载管线接管。这里提供的接口只用于两件事:
 *   · 自检/排障时读一下运行环境(版本号、是否打包版、目录位置);
 *   · 以后要在页面里加"打开在线站点""在资源管理器里显示文件"这类桌面特有按钮时,
 *     可以直接用 window.dfaeDesktop.openExternal / revealFile,不必再改主进程。
 *
 * 三条红线(改动本文件时请保持):
 *   1. 只暴露具名方法,不暴露 ipcRenderer 本体 —— 否则等于把任意 IPC 通道交给页面;
 *   2. 不暴露任何写文件/执行命令的能力;
 *   3. contextIsolation 保持开启(见 main.cjs),不要往 window 上直接塞对象引用。
 * ========================================================================== */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/* AI 软件动作只通过固定 DOM 事件协作，不向页面暴露 ipcRenderer 或任意 IPC。
 * requestId 集合同时约束 ACK：页面只能回答主进程实际派发过的动作。 */
const aiAppActionRequests = new Map();
function forgetAIAppAction(requestId) {
  const timer = aiAppActionRequests.get(requestId);
  if (timer) clearTimeout(timer);
  aiAppActionRequests.delete(requestId);
}
ipcRenderer.on('dfae:ai-app-action', (_event, payload) => {
  if (!payload || typeof payload !== 'object' || typeof payload.requestId !== 'string' || !payload.requestId) return;
  if (aiAppActionRequests.size >= 64) return;
  const requestId = payload.requestId;
  aiAppActionRequests.set(requestId, timer);
  try {
    window.dispatchEvent(new CustomEvent('dfae:ai-app-action', { detail: payload }));
  } catch (e) {
    const pending = aiAppActionRequests.has(requestId);
    forgetAIAppAction(requestId);
    if (pending) {
      ipcRenderer.send('dfae:ai-app-action-result', {
        requestId,
        result: { ok: false, message: '软件动作事件派发失败' },
      });
    }
  }
});
window.addEventListener('dfae:ai-app-action-result', (event) => {
  const ack = event && event.detail;
  if (!ack || typeof ack.requestId !== 'string' || !aiAppActionRequests.has(ack.requestId)) return;
  forgetAIAppAction(ack.requestId);
  ipcRenderer.send('dfae:ai-app-action-result', { requestId: ack.requestId, result: ack.result });
});

contextBridge.exposeInMainWorld('dfaeDesktop', {
  /** 固定为 true:页面可据此判断"我正跑在桌面客户端里"而不是浏览器里。 */
  isDesktop: true,
  platform: process.platform,
  electronVersion: process.versions.electron,
  chromeVersion: process.versions.chrome,
  /** 异步取应用信息(版本号 / 是否打包版 / 下载目录等),见 main.cjs 的 dfae:info。 */
  getInfo: () => ipcRenderer.invoke('dfae:info'),
  /** 用系统默认浏览器打开 http(s) 链接;非 http(s) 会被主进程拒绝并返回 false。 */
  openExternal: (url) => ipcRenderer.invoke('dfae:open-external', String(url)),
  /** 在资源管理器里定位某个文件。 */
  revealFile: (file) => ipcRenderer.invoke('dfae:reveal-file', String(file)),
  /**
   * 检查更新:主进程按 GitCode 静态清单(raw) → GitCode API → GitHub API 的顺序取最新发行版并原样返回。
   * 为什么不让页面自己 fetch:主进程的 net.fetch 走系统代理,也没有跨域那道开关
   * (见 main.cjs 的 5b 段)。返回 { ok, source, label, release }
   * 或 { ok:false, tried:[...] },解析与版本比较都在 src/update-check.ts 里做。
   */
  checkUpdate: () => ipcRenderer.invoke('dfae:check-update'),

  /* ---------- 应用内更新(桌面端「下载并安装」) ----------
   * 下载、校验、启动安装器全在主进程做(见 main.cjs 的 5c 段);这里只暴露四个具名方法。
   * 仍然不暴露 ipcRenderer 本体:页面拿不到任意通道的调用能力。 */
  /** 这个客户端能不能自替换安装(便携版 / 非 Windows 返回 false,界面退回「前往下载」)。 */
  updateCapabilities: () => ipcRenderer.invoke('dfae:update-capabilities'),
  /** 下载安装包。返回 { ok, path, size } 或 { ok:false, error }。 */
  downloadUpdate: (url, filename) => ipcRenderer.invoke('dfae:update-download', { url: String(url), filename: String(filename) }),
  /** 取消正在进行的下载。 */
  cancelUpdate: () => ipcRenderer.invoke('dfae:update-cancel'),
  /** 启动安装器并退出自己。返回 { ok } 或 { ok:false, error }。 */
  installUpdate: (filePath) => ipcRenderer.invoke('dfae:update-install', { path: String(filePath) }),
  /** 下载进度订阅;返回取消订阅函数。 */
  onUpdateProgress: (handler) => {
    const listener = (_e, payload) => {
      try { handler(payload); } catch { /* 页面自己的异常不该影响主进程 */ }
    };
    ipcRenderer.on('dfae:update-progress', listener);
    return () => ipcRenderer.removeListener('dfae:update-progress', listener);
  },
});

/* ---------------------------------------------------------------------------
 * 下载列表 / 下载历史(window.dfaeDownloads)
 *
 * 页面上「下载列表」面板的全部数据都从这里来。仍然是逐条具名方法,不暴露 ipcRenderer 本体;
 * 改动时守住上面那三条红线(尤其第 2 条:这里多出来的 remove/rename 只能作用于
 * 主进程登记的下载目录内的文件 —— 具体校验在 downloads.cjs 里,不在这里)。
 *
 * 历史清单由主进程管理(见 electron/downloads.cjs),页面只做展示与转发,
 * 所以刷新页面、甚至重装软件都不会把列表弄丢。
 * ------------------------------------------------------------------------- */
contextBridge.exposeInMainWorld('dfaeDownloads', {
  /** 面板是否可用:页面据此决定要不要显示顶栏那个「下载列表」按钮。 */
  isDesktop: true,
  /** 取列表。deep=true 会额外搜索「被挪到别处的文件」,仅由「找回文件」按钮触发。 */
  list: (deep = false) => ipcRenderer.invoke('dfae:downloads-list', { deep: !!deep }),
  /** 读 / 写「每次导出询问保存位置」。关掉(默认)时导出直接落到下载目录。 */
  getPromptOnSave: async () => !!(await ipcRenderer.invoke('dfae:downloads-list', { deep: false })).promptOnSave,
  setPromptOnSave: (on) => ipcRenderer.invoke('dfae:downloads-prompt', !!on),
  /**
   * 桌面端的导出落盘入口:把字节流传给主进程,由它写进 downloads/ 并登记历史。
   * 返回 { mode:'auto', name, path } 或 { mode:'prompt' }(用户关掉了自动保存,
   * 此时页面自己走 <a download> 弹「另存为」)。
   */
  save: (filename, bytes) => ipcRenderer.invoke('dfae:downloads-save', String(filename), bytes),
  /** 重命名(不计扩展名;重名自动加序号,不覆盖)。 */
  rename: (id, name) => ipcRenderer.invoke('dfae:downloads-rename', String(id), String(name)),
  /** 删除记录;withFile=true 时连磁盘上的视频一起删。 */
  remove: (id, withFile = false) => ipcRenderer.invoke('dfae:downloads-remove', String(id), withFile ? 'file' : 'record'),
  /** 在资源管理器里定位(不传 id = 打开下载目录本身)。 */
  reveal: (id = '') => ipcRenderer.invoke('dfae:downloads-reveal', id ? String(id) : ''),
  /** 用系统默认播放器打开。 */
  open: (id) => ipcRenderer.invoke('dfae:downloads-open', String(id)),
  /** 主进程在导出落盘后广播;返回取消订阅函数。 */
  onChanged: (handler) => {
    const listener = () => { try { handler(); } catch { /* 页面自己的异常不该影响主进程 */ } };
    ipcRenderer.on('dfae:downloads-changed', listener);
    return () => ipcRenderer.removeListener('dfae:downloads-changed', listener);
  },
});

/* ---------------------------------------------------------------------------
 * 日志持久化(window.dfaeLogs)
 *
 * 日志页要能「关掉应用再打开还看得到」,所以渲染进程只负责产生记录,
 * 落盘、轮转、合并读取、导出对话框都在主进程(见 electron/logs.cjs 与 main.cjs 的 6b 段)。
 *
 * 仍然守住上面那三条红线:
 *   · 逐条具名方法,不暴露 ipcRenderer 本体;
 *   · append 只能往 <userData>/logs/ 里的日志文件追加;exportText 只能写到用户在
 *     系统「另存为」对话框里亲手选中的那一个路径 —— 页面依旧拿不到「写任意文件」的能力;
 *   · 不提供任何执行命令的入口(reveal 只是用资源管理器打开日志目录)。
 * ------------------------------------------------------------------------- */
contextBridge.exposeInMainWorld('dfaeLogs', {
  /** 固定为 true:页面据此判断日志页是否运行在桌面端。 */
  isDesktop: true,
  /**
   * 追加记录(单次最多 200 条,非法记录由主进程丢弃)。
   * 返回 { ok, written, dropped? } 或 { ok:false, error }。
   */
  append: (records) => ipcRenderer.invoke('dfae:logs-append', records),
  /**
   * 读最近的记录(时间升序)。limit 1..5000,默认 1000。
   * 返回 { ok, records, total, dir, file } 或 { ok:false, records:[], error }。
   */
  read: (opts) => ipcRenderer.invoke('dfae:logs-read', { limit: opts && opts.limit }),
  /** 清空两代日志文件。返回 { ok } 或 { ok:false, error }。 */
  clear: () => ipcRenderer.invoke('dfae:logs-clear'),
  /**
   * 导出文本:主进程弹系统「另存为」,只写用户选中的路径。
   * 返回 { ok, path } 或 { ok:true, canceled:true }(用户取消)或 { ok:false, error }。
   */
  exportText: (text, defaultName) => ipcRenderer.invoke('dfae:logs-export', String(text == null ? '' : text), String(defaultName == null ? '' : defaultName)),
  /** 在资源管理器里打开日志目录(目录不存在会先建)。 */
  reveal: () => ipcRenderer.invoke('dfae:logs-reveal'),
  /** 复制文本到系统剪贴板。 */
  copyText: (text) => ipcRenderer.invoke('dfae:logs-copy', String(text == null ? '' : text)),
  /** 日志目录 / 文件 / 体积等信息,日志页顶栏用来显示「日志存哪儿了」。 */
  info: () => ipcRenderer.invoke('dfae:logs-info'),
});

/* ---------------------------------------------------------------------------
 * 音频提取(window.dfaeAudio)
 *
 * 从游戏 pak 里导出 Wwise 音频。磁盘动作全在主进程(见 electron/audio/),
 * 这里只暴露具名方法:
 *   · 页面传的是音频 id 和查询条件,不是路径 —— 拿不到"读任意文件"的能力;
 *   · 导出目录由主进程的对话框决定,页面只能读回结果。
 * ------------------------------------------------------------------------- */
contextBridge.exposeInMainWorld('dfaeAudio', {
  /** 固定为 true:页面据此判断音频提取页是否运行在桌面端。 */
  isDesktop: true,
  /** 自动定位游戏目录。返回 { ok, dir, source } 或 { ok:false, error }。 */
  detectGameDir: () => ipcRenderer.invoke('dfae:audio-detect-dir'),
  /** 当前设置的游戏目录。返回 { dir, valid }。 */
  getGameDir: () => ipcRenderer.invoke('dfae:audio-get-dir'),
  /** 弹目录选择框并校验。返回 { ok, valid, dir, pakCount } 或 { ok:false, error, canceled? }。 */
  pickGameDir: () => ipcRenderer.invoke('dfae:audio-pick-dir'),
  /** 直接设置一个目录(会校验是不是游戏根目录)。 */
  setGameDir: (dir) => ipcRenderer.invoke('dfae:audio-set-dir', String(dir == null ? '' : dir)),
  /** 索引状态。返回 { ready, count, builtAt, stale, building, gameDir }。 */
  getIndexState: () => ipcRenderer.invoke('dfae:audio-index-state'),
  /** 重建索引(后台线程,进度走 onIndexProgress)。返回 { ok, count, stats } 或 { ok:false, error }。 */
  buildIndex: () => ipcRenderer.invoke('dfae:audio-build-index'),
  /** 索引进度订阅;返回取消订阅函数。 */
  onIndexProgress: (handler) => {
    const listener = (_e, payload) => {
      try { handler(payload); } catch { /* 页面自己的异常不该影响主进程 */ }
    };
    ipcRenderer.on('dfae:audio-progress', listener);
    return () => ipcRenderer.removeListener('dfae:audio-progress', listener);
  },
  /** 分页查询。opts = { query?, category?, offset?, limit? }，返回 { total, items }。 */
  searchAudio: (opts) => ipcRenderer.invoke('dfae:audio-search', opts || {}),
  /** 分类清单（含每类条数），返回 { items: [{ key, label, count }] }。 */
  getCategories: () => ipcRenderer.invoke('dfae:audio-categories'),
  /** 导出。opts = { ids: string[], decode?: boolean }。 */
  exportAudio: (opts) => ipcRenderer.invoke('dfae:audio-export', opts || {}),
  /** 试听:主进程解码成 WAV 字节返回 { ok, data: Uint8Array }。 */
  previewAudio: (id) => ipcRenderer.invoke('dfae:audio-preview', String(id == null ? '' : id)),
  /** 当前导出目录。返回 { dir }。 */
  getExportDir: () => ipcRenderer.invoke('dfae:audio-export-dir'),
  /** 选择导出目录。返回 { ok, dir } 或 { ok:false, canceled? }。 */
  pickExportDir: () => ipcRenderer.invoke('dfae:audio-pick-export-dir'),
});

/* ---------------------------------------------------------------------------
 * 图片提取(window.dfaeIcons,含 UI 图标)
 *
 * 从游戏 pak 里按名字提取 UI 图标(PaperSprite -> BC7 图集裁剪 -> 透明底 PNG),
 * 以及 /Content/ 下的独立图片(Texture2D -> 整张 mip 解码 -> 缩略图 / 原图 PNG)。
 * 磁盘动作全在主进程(见 electron/icons/),这里只暴露具名方法,红线与 dfaeAudio
 * 一致:页面传的是条目 id / 查询条件 / 染色键,不是文件路径。
 * 兼容红线:下面每一个方法名都是前端契约的一部分,只能加不能改名/删除。
 * ------------------------------------------------------------------------- */
contextBridge.exposeInMainWorld('dfaeIcons', {
  /** 固定为 true:页面据此判断图标提取页是否运行在桌面端。 */
  isDesktop: true,
  /** 自动定位游戏目录。返回 { ok, dir, source } 或 { ok:false, error }。 */
  detectGameDir: () => ipcRenderer.invoke('dfae:icons-detect-dir'),
  /** 当前设置的游戏目录。返回 { dir, valid }。 */
  getGameDir: () => ipcRenderer.invoke('dfae:icons-get-dir'),
  /** 弹目录选择框并校验。返回 { ok, valid, dir, pakCount } 或 { ok:false, error, canceled? }。 */
  pickGameDir: () => ipcRenderer.invoke('dfae:icons-pick-dir'),
  /** 直接设置一个目录(与音频提取共用同一份设置)。 */
  setGameDir: (dir) => ipcRenderer.invoke('dfae:icons-set-dir', String(dir == null ? '' : dir)),
  /**
   * 索引状态。返回 { ready, count, kindCounts:{icon,image,texture,all}, version, imageScan,
   * imagesIndexed, needsRebuild, builtAt, stale, building, gameDir }。
   */
  getIndexState: () => ipcRenderer.invoke('dfae:icons-index-state'),
  /** 重建索引(后台线程,进度走 onIndexProgress)。返回 { ok, count, kindCounts, stats } 或 { ok:false, error }。 */
  buildIndex: () => ipcRenderer.invoke('dfae:icons-build-index'),
  /** 索引进度订阅;返回取消订阅函数。 */
  onIndexProgress: (handler) => {
    const listener = (_e, payload) => {
      try { handler(payload); } catch { /* 页面自己的异常不该影响主进程 */ }
    };
    ipcRenderer.on('dfae:icons-progress', listener);
    return () => ipcRenderer.removeListener('dfae:icons-progress', listener);
  },
  /**
   * 分页查询(模糊搜索)。opts = { query?, cat?, kind?, offset?, limit? }:
   *   kind = 'all' | 'icon' | 'image' | 'texture'(缺省 all);cat = 粗分组 key;limit 上限 600。
   * 返回 { total, items },条目带 kind:'icon'|'image'|'texture'
   * (图标另有 uv/dim/group/atlas,图片与贴图有 dir/w/h/format/mips)。
   */
  search: (opts) => ipcRenderer.invoke('dfae:icons-search', opts || {}),
  /**
   * 分类清单。返回 { items: [{ key, label, count, iconCount, imageCount }],
   *                      byKind: { icon: [...], image: [...] },
   *                      kindCounts: { icon, image, texture, all } }。
   */
  getCategories: () => ipcRenderer.invoke('dfae:icons-categories'),
  /**
   * 预览/渲染:opts = { id, tint? }。按条目 kind 自动分派(图标染色裁剪 / 图片缩略图):
   *   图标 -> { ok, kind:'icon', data: Uint8Array(PNG), width, height }
   *   图片/贴图 -> { ok, kind:'image'|'texture', data: Uint8Array(PNG 缩略图,最长边 256), width, height,
   *             format, mipLevel, originalWidth, originalHeight }
   */
  preview: (opts) => ipcRenderer.invoke('dfae:icons-preview', opts || {}),
  /** 批量导出图标 PNG(兼容入口,等价于 exportItems({ ...opts, kind:'icon' }))。 */
  exportIcons: (opts) => ipcRenderer.invoke('dfae:icons-export', opts || {}),
  /**
   * 批量导出 PNG(图标 / 图片 / 贴图 / 混合)。opts = { ids: string[], tint?: string, kind?: 'icon'|'image'|'texture'|'all' }。
   * 返回 { ok, saved, failed, outDir, tint, errors: string[] }。图片不染色,导出解 ≤2048 边长的 mip。
   */
  exportItems: (opts) => ipcRenderer.invoke('dfae:icons-export-items', opts || {}),
  /** 当前导出目录。返回 { dir }。 */
  getExportDir: () => ipcRenderer.invoke('dfae:icons-export-dir'),
  /** 选择导出目录。返回 { ok, dir } 或 { ok:false, canceled? }。 */
  pickExportDir: () => ipcRenderer.invoke('dfae:icons-pick-export-dir'),
});

/* ---------------------------------------------------------------------------
 * AI 素材助手 / 本地 MCP 服务(window.dfaeAI)
 *
 * 只暴露具名方法;明文 API Key 与访问令牌由主进程保存,这里只能写入不能读回。
 * 自检 / 布局审计模式不注入这枚桥;同时告诉渲染进程「这是自检环境」——
 * 首次启动的用户协议门禁在这些回归模式里也跳过,否则新的门禁会遮住旧自检与截图。
 * 正常启动(--smoke / --measure 都不带)时不暴露 dfaeTestMode,协议门禁照常生效。
 * ------------------------------------------------------------------------- */
const DFAE_TEST_MODE = process.argv.some((a) => a === '--smoke' || a.startsWith('--smoke=') || a === '--measure' || a.startsWith('--measure='));
if (!DFAE_TEST_MODE) {
  contextBridge.exposeInMainWorld('dfaeAI', {
    /** 固定为 true:悬浮球据此判断是否运行在桌面端。 */
    isDesktop: true,
    /** 当前脱敏配置与 MCP 运行状态。 */
    getState: () => ipcRenderer.invoke('dfae:ai-state'),
    /** 拉取 OpenAI 兼容 /models 列表(可带尚未保存的 baseUrl / apiKey 试拉)。 */
    listModels: (opts) => ipcRenderer.invoke('dfae:ai-list-models', opts || {}),
    /** 保存 API / MCP 配置;留空的 apiKey / token 表示不修改。 */
    saveConfig: (patch) => ipcRenderer.invoke('dfae:ai-save-config', patch || {}),
    /** 按当前配置重启 MCP 服务(配置关闭时等价于停止)。 */
    restartMcp: () => ipcRenderer.invoke('dfae:mcp-restart'),
    /** OpenAI 兼容对话 + 工具调用;进度走 onProgress。 */
    chat: (payload) => ipcRenderer.invoke('dfae:ai-chat', payload || {}),
    /** 取消进行中的对话请求。 */
    cancel: (requestId) => ipcRenderer.invoke('dfae:ai-cancel', String(requestId == null ? '' : requestId)),
    /** 工具调用 / 思考阶段进度订阅;返回取消订阅函数。 */
    onProgress: (handler) => {
      const listener = (_e, payload) => {
        try { handler(payload); } catch { /* 页面自己的异常不影响主进程 */ }
      };
      ipcRenderer.on('dfae:ai-progress', listener);
      return () => ipcRenderer.removeListener('dfae:ai-progress', listener);
    },
    /** MCP 状态变化广播;返回取消订阅函数。 */
    onMcpStatus: (handler) => {
      const listener = (_e, payload) => {
        try { handler(payload); } catch { /* 忽略页面异常 */ }
      };
      ipcRenderer.on('dfae:ai-mcp-status', listener);
      return () => ipcRenderer.removeListener('dfae:ai-mcp-status', listener);
    },
  });
} else {
  contextBridge.exposeInMainWorld('dfaeTestMode', { skipAgreement: true });
}

/* ---------------------------------------------------------------------------
 * QQ 邮箱验证码登录 / 授权云控(window.dfaeAuth)
 *
 * 与 dfaeAI 一样，自检 / 布局审计模式不注入。这里仍然只暴露具名方法：
 * 登录令牌由主进程保管，页面拿不到 token，也拿不到任意 IPC 通道。
 * ------------------------------------------------------------------------- */
if (!DFAE_TEST_MODE) {
  contextBridge.exposeInMainWorld('dfaeAuth', {
    /** 固定为 true：页面据此判断是否启用登录门禁。 */
    isDesktop: true,
    /** 发送 6 位邮箱验证码。返回 { ok, message?, error?, code?, locked?, reason? }。 */
    sendCode: (email) => ipcRenderer.invoke('dfae:auth-send-code', { email: String(email == null ? '' : email) }),
    /** 校验验证码并保存会话。返回 { ok, email?, qq?, error?, code?, locked?, reason? }。 */
    verifyCode: (email, code) => ipcRenderer.invoke('dfae:auth-verify-code', {
      email: String(email == null ? '' : email),
      code: String(code == null ? '' : code),
    }),
    /** 读取本地登录会话（不含令牌）。未登录返回 null。 */
    getSession: () => ipcRenderer.invoke('dfae:auth-get-session'),
    /** 向服务端校验登录与锁定状态。返回 { ok, email?, qq?, locked?, reason?, error?, network? }。 */
    check: () => ipcRenderer.invoke('dfae:auth-check'),
    /** 退出登录并清除本地会话。 */
    logout: () => ipcRenderer.invoke('dfae:auth-logout'),
    /** 仅封禁遮罩使用：启动卸载程序并退出本应用（仅打包版 Windows 有效）。 */
    uninstall: () => ipcRenderer.invoke('dfae:auth-uninstall'),
  });
}

/* ---------------------------------------------------------------------------
 * 无边框窗口控制(window.dfaeWindow)
 *
 * Windows 桌面端是无边框窗口(frame:false,见 main.cjs 的 WINDOW_CHROME),系统标题栏
 * 没有了,最小化 / 最大化-还原 / 关闭改由页面右上角那三枚按钮发起(见 src/window-frame.ts)。
 * 这里仍然守住上面那三条红线:逐条具名方法,不暴露 ipcRenderer 本体;只有"窗口自己"这一个
 * 作用域,拿不到文件系统、命令执行或任意通道。
 *
 * macOS 不暴露这个对象:那边保留系统红绿灯(titleBarStyle:'hiddenInset'),页面一旦看到
 * window.dfaeWindow 就会画出第二套控件,与红绿灯并排两条,很难看。
 * ------------------------------------------------------------------------- */
if (process.platform !== 'darwin') {
  contextBridge.exposeInMainWorld('dfaeWindow', {
    /** 固定为 true:页面据此判断"要不要接管窗口边框"(另一个条件是 data-ui 不是 mobile)。 */
    isDesktop: true,
    /** 最小化到任务栏。单向动作,不需要回值。 */
    minimize: () => ipcRenderer.send('win:minimize'),
    /** 最大化 ↔ 还原。当前是哪种状态由主进程判断,页面不用先问再调。 */
    toggleMaximize: () => ipcRenderer.send('win:toggle-maximize'),
    /** 关闭窗口(走正常 close 流程:保存窗口尺寸、写日志、关服)。 */
    close: () => ipcRenderer.send('win:close'),
    /** 当前是否最大化。页面初始化时问一次,之后靠 onMaximizeChange 的广播。 */
    isMaximized: () => ipcRenderer.invoke('win:is-maximized'),
    /** Windows:窗口按钮由系统覆盖层绘制(titleBarOverlay),页面不再自绘三枚按钮。 */
    nativeControls: process.platform === 'win32',
    /** 让系统覆盖层的底色 / 符号色跟随应用主题(只传 #RRGGBB)。 */
    setOverlayStyle: (style) => ipcRenderer.send('win:overlay-style', {
      color: style && style.color,
      symbolColor: style && style.symbolColor,
      height: style && style.height,
    }),
    /** 最大化状态变化广播;返回取消订阅函数。 */
    onMaximizeChange: (handler) => {
      const listener = (_e, maximized) => {
        try { handler(!!maximized); } catch { /* 页面自己的异常不该影响主进程 */ }
      };
      ipcRenderer.on('win:maximized', listener);
      return () => ipcRenderer.removeListener('win:maximized', listener);
    },
  });
}
  const timer = setTimeout(() => forgetAIAppAction(requestId), 32000);
