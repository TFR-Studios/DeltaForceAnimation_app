/* ============================================================================
 * 设置页(src/settings-page.ts)
 * ---------------------------------------------------------------------------
 * 「设置」是应用里唯一一页"只放选择、不放作品"的页面。它把散落在各处的偏好
 * 收拢到一处,并且**每一项都真的接在正在运行的东西上**:
 *   · 导出四项 -> src/prefs.ts 的 dfae.settings.v1(main.ts 启动与导出时读同一份);
 *   · 主题     -> src/ui-theme.ts(与顶栏那枚开关是同一个状态);
 *   · 侧边栏   -> src/prefs.ts 的 dfae.ui.rail.default.v1,**只表示「下次启动时」**;
 *                 手动折叠写的是运行时键 dfae.ui.rail.v1,不会再翻转这个开关(bug 修复见 prefs.ts);
 *   · 底栏展开 -> 同一个位置在手机上换成「底栏默认展开」(dfae.ui.mobileNav.default.v1):
 *                 手机没有侧边栏,收起来的是底栏胶囊;模型完全一致,只决定下次启动时,
 *                 手动收起写的是 dfae.ui.mobileNav.v1,拨开关会经 onSettingsChange 立刻换形态;
 *   · 启动检查更新 -> dfae.ui.autoUpdate.v1(外壳启动时读同一个键);
 *   · 检查更新 / 版本 / 设备信息 / 保存目录 -> 「关于与更新」卡片(原「关于」页已并入这里);
 *   · 询问保存位置 -> window.dfaeDownloads(主进程存,页面只负责读写);
 *   · 日志目录 -> window.dfaeLogs。
 *
 * 三条约定的实现方式:
 *   1. 页面 DOM 全部由本文件生成(宿主 <section class="page page-settings"> 里只有挂载点),
 *      所以控件用**原生** button / input / select 并自绘 —— src/ui-upgrade.ts 只升级首屏
 *      骨架,动态节点不会被换成 Fluent 组件,这一点见该文件注释;
 *   2. 所有样式收在 settings-page.css 的 .settings-page 作用域下,颜色只取 style.css 的令牌,
 *      控件高度只用 36 / 32 / 26 三档(窄屏按触屏下限抬到 40);
 *   3. 不反向 import main.ts / start-screen.ts(会成环)。与外壳只通过事件协作:
 *      dfae:update-found(发现新版本,外壳据此决定要不要弹全屏提示 / 应用内下载安装)。
 *
 * 可重复调用:initSettingsPage(host) 会先销毁上一份实例(退订、断开观察器、清定时器),
 * 再清空宿主重绘 —— 和 audio-page / icons-page / image-page 的入口约定一致。
 * ========================================================================== */
import './settings-page.css';
import {
  applyRailExpanded,
  loadSettings,
  onSettingsChange,
  resetSettings,
  saveSettings,
  type AppSettings,
  type ExportFormatPref,
  type ExportResPref,
  type ExportThreadsPref,
} from './prefs';
import { describeConcurrency, resolveExportConcurrency } from './export-threads';
/* 检查更新的解析与版本比较仍归 update-check.ts:GitCode 优先、失败退 GitHub,
 * 桌面端由主进程代发请求。这一页只负责"点一下、把结果画出来"。 */
import { checkForUpdate, type Platform } from './update-check';
/* 动态页里的 <select> 不会被首屏 ui-upgrade 扫到,这里自己升级(原生元素仍是数据源)。 */
import { upgradeSelects } from './ui-upgrade';
import { applyTheme, currentTheme, type DfTheme } from './ui-theme';
/* 用户协议:本页只负责「回看」入口,协议门禁与同意状态都在 src/agreement.ts。 */
import { openUserAgreement } from './agreement';
import {
  AI_BALL_PREFS_EVENT,
  readAIBallPrefs,
  resetAIBallPrefs,
  saveAIBallPrefs,
} from './ai-ball-prefs';

/* ---------------------------------------------------------------------------
 * 一、主进程桥的契约(与 electron/preload.cjs、src-tauri/webview/dfae-bridge.js 一致)
 * ------------------------------------------------------------------------- */

/** 应用信息:Electron 版与 Tauri 版的字段名相同,Tauri 下 electron / chrome 为 null。 */
type DesktopInfo = {
  version?: string;
  name?: string;
  electron?: string | null;
  chrome?: string | null;
  platform?: string;
  arch?: string;
  packaged?: boolean;
  /** 只有 Tauri 版有:tauri / tauri-android。Electron 版没有这个字段。 */
  shell?: string;
  /** 导出成片的落点(设置页的「保存目录」行;手机 / 网页没有) */
  exportDir?: string;
};

type DesktopBridge = {
  isDesktop?: boolean;
  platform?: string;
  getInfo?: () => Promise<DesktopInfo>;
  /** 用系统浏览器打开外链(设置页不直接改 location) */
  openExternal?: (url: string) => Promise<unknown>;
};

/** 下载/历史桥。只有 Electron 与 Tauri 壳里存在;网页版没有。 */
type DownloadsBridge = {
  isDesktop?: boolean;
  getPromptOnSave?: () => Promise<boolean>;
  setPromptOnSave?: (on: boolean) => Promise<unknown>;
  /** reveal('') = 打开导出目录本身(与外壳的 openExportDir 同一条 IPC) */
  reveal?: (id?: string) => Promise<boolean | void>;
};

/** 日志桥。reveal 只是在资源管理器里打开日志目录;info 给目录与文件信息。 */
type LogsBridge = {
  isDesktop?: boolean;
  reveal?: () => Promise<boolean | void>;
  info?: () => Promise<{ dir?: string; file?: string } | null>;
};

type AuthSessionInfo = { email?: string; qq?: string };

type AuthBridge = {
  isDesktop?: boolean;
  getSession?: () => Promise<AuthSessionInfo | null>;
  logout?: () => Promise<unknown>;
};

type WinExtras = {
  dfaeDesktop?: DesktopBridge;
  dfaeDownloads?: DownloadsBridge;
  dfaeLogs?: LogsBridge;
  dfaeAuth?: AuthBridge;
  __DFAE_MOBILE__?: boolean;
};

const win = window as unknown as WinExtras;

/** 手机那套 UI:手机壳注入 __DFAE_MOBILE__,mobile.ts 另外会写 <html data-ui="mobile">。 */
function isMobileShell(): boolean {
  return win.__DFAE_MOBILE__ === true || document.documentElement.dataset.ui === 'mobile';
}

/** 界面上写哪一档渠道:判定必须**移动端优先**。安卓 APK 里同样挂着 window.dfaeDesktop,
 *  只看它会把手机写成「桌面版」,更新检查还会去挑 Setup.exe(原关于页踩过这个坑)。 */
function channelLabel(): string {
  if (isMobileShell()) return '手机版';
  const desktop = win.dfaeDesktop;
  return desktop && desktop.isDesktop === true ? '桌面版' : '网页版';
}

/** 更新检查要按平台挑安装包:手机取 APK、桌面取 Setup.exe、网页只给发行版页面。 */
function platformKind(): Platform {
  if (isMobileShell()) return 'android';
  const desktop = win.dfaeDesktop;
  return desktop && desktop.isDesktop === true ? 'windows' : 'web';
}

/** 状态行 / 提示里的动态文本一律先转义:版本号来自远端响应,不能当 HTML 直接拼。 */
function esc(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;');
}

function errText(e: unknown): string {
  if (e instanceof Error) return e.message || e.name;
  return String(e || '未知错误');
}

/* ---------------------------------------------------------------------------
 * 二、小工具
 * ------------------------------------------------------------------------- */

/** 版本号:发版时由 vite define 从 package.json 注入(type 声明见 src/vite-env.d.ts)。 */
function appVersion(): string {
  return typeof __APP_VERSION__ === 'string' && __APP_VERSION__ ? __APP_VERSION__ : '';
}

/** 网页版没有主进程,只能从 UA 里取内核与版本 —— 用户报问题时这一行够用了。 */
function browserLabel(): string {
  const ua = navigator.userAgent;
  const edge = ua.match(/Edg(?:A|iOS)?\/(\d+)/);
  if (edge) return 'Edge ' + edge[1];
  const chrome = ua.match(/(?:Chrome|CriOS)\/(\d+)/);
  if (chrome) return 'Chrome ' + chrome[1];
  const firefox = ua.match(/(?:Firefox|FxiOS)\/(\d+)/);
  if (firefox) return 'Firefox ' + firefox[1];
  const safari = ua.match(/Version\/(\d+)[\d.]*\s+Mobile\/[\w]+\s+Safari/);
  if (safari) return 'Safari ' + safari[1];
  return '当前浏览器';
}

function osLabel(platform?: string): string {
  if (platform === 'win32') return 'Windows';
  if (platform === 'darwin') return 'macOS';
  if (platform === 'linux') return 'Linux';
  if (platform === 'android') return 'Android';
  return platform ? platform : '';
}

function archLabel(arch?: string): string {
  if (!arch) return '';
  if (arch === 'x64') return 'x64';
  if (arch === 'arm64' || arch === 'aarch64') return 'arm64';
  if (arch === 'ia32') return 'x86';
  return arch;
}

/** 一行"我跑在哪儿":桌面版 / 手机版 / 网页版 + 系统 + 内核 + 是否开发态。 */
function describeRuntime(info: DesktopInfo | null): string {
  if (!info) return '桌面客户端(信息读取失败)';
  const parts: string[] = [];
  parts.push(info.shell === 'tauri-android' ? '手机版' : '桌面版');
  const os = osLabel(info.platform);
  const arch = archLabel(info.arch);
  if (os) parts.push(arch ? os + ' ' + arch : os);
  if (info.electron) parts.push('Electron ' + info.electron);
  else if (info.chrome) parts.push('Chrome ' + info.chrome);
  if (info.packaged === false) parts.push('开发态');
  return parts.join(' · ');
}

/* ---------------------------------------------------------------------------
 * 三、自绘控件(原生元素 + 令牌配色,状态集:default / hover / focus-visible / active / disabled)
 * ------------------------------------------------------------------------- */

type SegmentedOption<T extends string> = { value: T; label: string; hint?: string };

type Segmented<T extends string> = {
  el: HTMLElement;
  set: (value: T) => void;
  setDisabled: (on: boolean) => void;
};

/** 分段控件:一个胶囊外壳 + 一枚会滑到当前格的指示器(与顶栏主题开关同一套语言)。
 *  等宽格子(grid 1fr)保证切换时只是指示器平移,整组不会跟着变宽。 */
function buildSegmented<T extends string>(opts: {
  ariaLabel: string;
  options: SegmentedOption<T>[];
  onPick: (value: T) => void;
}): Segmented<T> {
  const el = document.createElement('div');
  el.className = 'settings-seg';
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', opts.ariaLabel);
  el.style.setProperty('--seg-count', String(Math.max(1, opts.options.length)));

  const indicator = document.createElement('span');
  indicator.className = 'settings-seg-indicator';
  indicator.setAttribute('aria-hidden', 'true');
  el.append(indicator);

  const buttons: HTMLButtonElement[] = [];
  opts.options.forEach((opt, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'settings-seg-btn';
    btn.textContent = opt.label;
    btn.dataset.value = opt.value;
    btn.setAttribute('aria-pressed', 'false');
    if (opt.hint) btn.title = opt.hint;
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      opts.onPick(opt.value);
    });
    /* 方向键在组内移动并选中:分段控件的惯例,和顶栏主题开关一致。
     * 只在组内循环,不把焦点丢给页面上的其它分段控件。 */
    btn.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      const next = buttons[(index + dir + buttons.length) % buttons.length];
      if (!next || next.disabled) return;
      next.focus();
      next.click();
    });
    buttons.push(btn);
    el.append(btn);
  });

  const set = (value: T): void => {
    const found = opts.options.findIndex((o) => o.value === value);
    const index = found < 0 ? 0 : found;
    el.style.setProperty('--seg-index', String(index));
    /* 和 .logs-mode / .theme-switch 一样把当前值写在 data-current 上:
     * 状态不只藏在行内变量里,样式、调试与自动化脚本都读得到。 */
    el.dataset.current = opts.options[index].value;
    buttons.forEach((btn, i) => {
      const on = i === index;
      btn.classList.toggle('is-current', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  };
  const setDisabled = (on: boolean): void => {
    el.classList.toggle('is-disabled', on);
    for (const btn of buttons) btn.disabled = on;
  };
  set(opts.options[0].value);
  return { el, set, setDisabled };
}

type Switch = {
  el: HTMLElement;
  set: (on: boolean) => void;
  setDisabled: (on: boolean) => void;
};

/** 开关:轨道 36×18、滑块 14(规格固定),命中区靠宿主的透明内边距上下外扩到 32(窄屏 40)。
 *  用 <input type=checkbox> 保语义与键盘,视觉部分交给轨道与滑块两个 span。 */
function buildSwitch(opts: { label: string; onChange: (on: boolean) => void }): Switch {
  const label = document.createElement('label');
  label.className = 'settings-switch';

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.className = 'settings-switch-input';
  input.setAttribute('role', 'switch');
  input.setAttribute('aria-label', opts.label);

  const track = document.createElement('span');
  track.className = 'settings-switch-track';
  track.setAttribute('aria-hidden', 'true');
  const knob = document.createElement('span');
  knob.className = 'settings-switch-knob';
  track.append(knob);

  label.append(input, track);
  input.addEventListener('change', () => opts.onChange(input.checked));

  return {
    el: label,
    set: (on: boolean) => {
      input.checked = on;
      label.classList.toggle('is-on', on);
    },
    setDisabled: (on: boolean) => {
      input.disabled = on;
      label.classList.toggle('is-disabled', on);
    },
  };
}

/* ---------------------------------------------------------------------------
 * 四、页面骨架
 * ------------------------------------------------------------------------- */

/** 下拉的取值集合。存储里若出现选项外的值(比如手工写进 localStorage 的 1),
 *  一律按 auto 显示 —— 下拉显示空白比显示错值更让人困惑。 */
const THREAD_VALUES = new Set(['auto', '2', '3', '4', '6', '8']);

const THREAD_OPTIONS: { value: ExportThreadsPref; label: string }[] = [
  { value: 'auto', label: '自动' },
  { value: 2, label: '2 线程' },
  { value: 3, label: '3 线程' },
  { value: 4, label: '4 线程' },
  { value: 6, label: '6 线程' },
  { value: 8, label: '8 线程' },
];

/** 每一行的结构固定为三列:标签 / 11.5px 说明 / 控件。
 *  说明讲"这一项影响什么",不写实现术语;窄屏折成一列时说明落在标签下方。 */
const SHELL = [
  '<div class="settings-page">',
  '  <div class="page-scroll">',
  '    <header class="page-head">',
  '      <h1 class="page-title" id="settingsTitle">设置</h1>',
  '      <p class="page-sub" data-role="pageSub">导出、外观、关于与更新都在这一页;除「侧边栏默认展开」外都是改完即生效</p>',
  '    </header>',

  /* ---------- 1. 导出 ---------- */
  '    <section class="settings-card" aria-labelledby="settingsGroupExport">',
  '      <h2 class="settings-card-title" id="settingsGroupExport">导出</h2>',
  '      <div class="settings-row">',
  '        <span class="settings-label">默认格式</span>',
  '        <span class="settings-desc">导出浮层预选的容器;勾了透明背景就固定走 AVI</span>',
  '        <div class="settings-ctl" data-role="formatCtl"></div>',
  '      </div>',
  '      <div class="settings-row">',
  '        <span class="settings-label">默认分辨率</span>',
  '        <span class="settings-desc">自动按成片上限压一档;原始最清楚,也最吃内存</span>',
  '        <div class="settings-ctl" data-role="resCtl"></div>',
  '      </div>',
  '      <div class="settings-row">',
  '        <span class="settings-label">并行导出</span>',
  '        <span class="settings-desc">同时渲染多帧,长动画快不少;机器吃力时关掉更稳</span>',
  '        <div class="settings-ctl" data-role="parallelCtl"></div>',
  '      </div>',
  '      <div class="settings-row">',
  '        <span class="settings-label">并行线程数</span>',
  '        <span class="settings-desc">自动跟着本机核数与内存挑;手动只改快慢,不改画面</span>',
  '        <div class="settings-ctl">',
  '          <select class="settings-select" data-role="threadsSelect" data-df-select aria-label="并行线程数"></select>',
  '        </div>',
  '        <p class="settings-hint" data-role="threadsHint"></p>',
  '      </div>',
  '      <div class="settings-row">',
  '        <span class="settings-label">导出默认值</span>',
  '        <span class="settings-desc">只把这四项还原,外观与更新偏好不受影响</span>',
  '        <div class="settings-ctl">',
  '          <button type="button" class="settings-btn" data-role="resetExport" title="把导出格式 / 分辨率 / 并行 / 线程数恢复成默认值">恢复默认值</button>',
  '        </div>',
  '      </div>',
  '    </section>',

  /* ---------- 2. 外观 ---------- */
  '    <section class="settings-card" aria-labelledby="settingsGroupLook">',
  '      <h2 class="settings-card-title" id="settingsGroupLook">外观</h2>',
  '      <div class="settings-row">',
  '        <span class="settings-label">主题</span>',
  '        <span class="settings-desc">整站的明暗底色;顶栏那枚开关与这里是同一个状态</span>',
  '        <div class="settings-ctl" data-role="themeCtl"></div>',
  '      </div>',
  '      <div class="settings-row">',
  '        <span class="settings-label" data-role="railLabel">侧边栏默认展开</span>',
  '        <span class="settings-desc" data-role="railDesc">只决定下次启动时侧栏是否已经展开;平时手动收起 / 展开不改变这一项</span>',
  '        <div class="settings-ctl" data-role="railCtl"></div>',
  '      </div>',
  '    </section>',

  /* ---------- 2b. AI 素材助手(仅桌面端有悬浮球) ---------- */
  '    <section class="settings-card" data-role="aiCard" aria-labelledby="settingsGroupAI" hidden>',
  '      <h2 class="settings-card-title" id="settingsGroupAI">AI 素材助手</h2>',
  '      <div class="settings-row">',
  '        <span class="settings-label">悬浮球</span>',
  '        <span class="settings-desc">右键悬浮球可隐藏；拖动可换位置，拖面板边角可缩放窗口</span>',
  '        <div class="settings-ctl">',
  '          <span class="settings-value" data-role="aiBallState" role="status" aria-live="polite">显示中</span>',
  '          <button type="button" class="settings-btn" data-role="aiBallToggle" title="隐藏或重新显示 AI 素材助手悬浮球">隐藏悬浮球</button>',
  '        </div>',
  '      </div>',
  '    </section>',

  /* ---------- 2c. 账号(仅桌面端有 QQ 邮箱登录桥时显示) ---------- */
  '    <section class="settings-card" data-role="accountCard" aria-labelledby="settingsGroupAccount" hidden>',
  '      <h2 class="settings-card-title" id="settingsGroupAccount">账号</h2>',
  '      <div class="settings-row">',
  '        <span class="settings-label">QQ 邮箱</span>',
  '        <span class="settings-desc">用于登录与授权校验；管理员可按账号锁定</span>',
  '        <div class="settings-ctl">',
  '          <span class="settings-value" data-role="accountEmail" role="status" aria-live="polite">读取中…</span>',
  '          <button type="button" class="settings-btn" data-role="accountLogout" title="退出当前 QQ 邮箱账号">退出登录</button>',
  '        </div>',
  '      </div>',
  '    </section>',

  /* ---------- 3. 下载(只有桌面壳有"每次导出询问位置"这条能力) ---------- */
  '    <section class="settings-card" data-role="downloadCard" aria-labelledby="settingsGroupDownload">',
  '      <h2 class="settings-card-title" id="settingsGroupDownload">下载</h2>',
  '      <div class="settings-row" data-role="promptRow" hidden>',
  '        <span class="settings-label">每次导出询问位置</span>',
  '        <span class="settings-desc">导出前弹系统的另存为;关掉就直接落到下载目录</span>',
  '        <div class="settings-ctl" data-role="promptCtl"></div>',
  '      </div>',
  '    </section>',

  /* ---------- 4. 关于与更新(原「关于」页并入这里) ----------
   * 排版与其它卡片完全一致(settings-card + settings-row),不另起一套视觉;
   * 行里只放"这是什么 / 影响什么 / 怎么改",实现术语不进正文。
   * 设备信息只在手机端出现,保存目录只在桌面端出现(见 createPage 的平台分支)。 */
  '    <section class="settings-card" id="settingsAboutCard" data-role="aboutCard" aria-labelledby="settingsGroupAbout">',
  '      <h2 class="settings-card-title" id="settingsGroupAbout">关于与更新</h2>',
  '      <div class="settings-row">',
  '        <span class="settings-label">版本</span>',
  '        <span class="settings-desc">与安装包文件名、更新检查用的是同一个号</span>',
  '        <div class="settings-ctl">',
  '          <b class="settings-value" data-role="versionValue">—</b>',
  '          <span class="settings-value settings-value-channel" data-role="channelValue">网页版</span>',
  '        </div>',
  '      </div>',
  '      <div class="settings-row">',
  '        <span class="settings-label">更新</span>',
  '        <span class="settings-desc">向 GitCode 查一次最新版;连不上时自动改问 GitHub</span>',
  '        <div class="settings-ctl">',
  '          <button type="button" class="settings-btn" data-role="checkUpdate" aria-busy="false" title="向 GitCode 查最新版本,连不上时自动改问 GitHub">检查更新</button>',
  '        </div>',
  '        <p class="settings-update" data-role="updateStatus" data-state="idle" role="status" aria-live="polite" hidden></p>',
  '      </div>',
  '      <div class="settings-row">',
  '        <span class="settings-label">启动时检查更新</span>',
  '        <span class="settings-desc">每次打开应用问一次有没有新版本;查不到也不影响使用</span>',
  '        <div class="settings-ctl" data-role="updateCtl"></div>',
  '      </div>',
  '      <div class="settings-row" data-role="dirRow" hidden>',
  '        <span class="settings-label">保存目录</span>',
  '        <span class="settings-desc">导出成片的落点;打不开也能从下载列表里定位</span>',
  '        <div class="settings-ctl">',
  '          <button type="button" class="settings-btn" data-role="openDir" title="在资源管理器里打开导出的视频所在的文件夹">打开</button>',
  '        </div>',
  '        <code class="settings-path" data-role="dirPath"></code>',
  '      </div>',
  '      <div class="settings-row" data-role="deviceRow" hidden>',
  '        <span class="settings-label">设备</span>',
  '        <span class="settings-desc">底栏点不动 / 界面被系统手势区压住时,把这段发给开发者</span>',
  '        <div class="settings-ctl">',
  '          <button type="button" class="settings-btn" data-role="copyDevice" title="把下面的设备信息复制到剪贴板,反馈问题时粘贴过来即可">',
  '            <span data-role="copyDeviceText">复制设备信息</span>',
  '          </button>',
  '        </div>',
  '        <pre class="settings-device" data-role="deviceInfo"></pre>',
  '        <p class="settings-hint" data-role="deviceStatus" role="status" aria-live="polite"></p>',
  '      </div>',
  '      <div class="settings-row">',
  '        <span class="settings-label">项目主页</span>',
  '        <span class="settings-desc">源码、发行说明与历史版本都在这里</span>',
  '        <div class="settings-ctl settings-links">',
  '          <a class="settings-link" href="https://github.com/TFR-Studios/DeltaForceAnimation_app" target="_blank" rel="noopener noreferrer">GitHub</a>',
  '          <span class="settings-sep" aria-hidden="true">/</span>',
  '          <a class="settings-link" href="https://gitcode.com/TFR-Studios/DeltaForceAnimation_app" target="_blank" rel="noopener noreferrer">GitCode</a>',
  '        </div>',
  '      </div>',
  '      <div class="settings-row">',
  '        <span class="settings-label">许可与素材</span>',
  '        <span class="settings-desc">编辑器代码 GPL-3.0;动画素材版权归原游戏所有,不在 GPL 授权内</span>',
  '        <p class="settings-hint">动画由人工使用 AE 制作,未使用 AI</p>',
  '      </div>',
  /* 用户协议:首次启动已确认过;这里随时可以回看当前版本,不再要求重新输入确认句。 */
  '      <div class="settings-row">',
  '        <span class="settings-label">用户协议</span>',
  '        <span class="settings-desc">使用前需滑动阅读并输入确认句;协议版本更新后会再次提示</span>',
  '        <div class="settings-ctl">',
  '          <button type="button" class="settings-btn" data-role="openAgreement" title="重新查看当前版本的用户协议">查看协议</button>',
  '        </div>',
  '      </div>',
  '    </section>',

  /* ---------- 5. 诊断 ---------- */
  '    <section class="settings-card" aria-labelledby="settingsGroupDiag">',
  '      <h2 class="settings-card-title" id="settingsGroupDiag">诊断</h2>',
  '      <div class="settings-row">',
  '        <span class="settings-label">运行环境</span>',
  '        <span class="settings-desc">决定透明视频与日志目录能不能用</span>',
  '        <div class="settings-ctl"><span class="settings-value settings-value-env" data-role="runtimeValue">读取中…</span></div>',
  '      </div>',
  '      <div class="settings-row" data-role="logsRow">',
  '        <span class="settings-label">日志目录</span>',
  '        <span class="settings-desc">导出或界面出问题时,这里的记录能定位原因</span>',
  '        <div class="settings-ctl">',
  '          <button type="button" class="settings-btn" data-role="openLogs" title="在资源管理器里打开日志所在目录" disabled>打开日志目录</button>',
  '        </div>',
  '        <code class="settings-path" data-role="logPath"></code>',
  '      </div>',
  '      <div class="settings-row">',
  '        <span class="settings-label">全部设置</span>',
  '        <span class="settings-desc">连主题与侧栏默认值一起还原;点一次要再点一次才真的执行</span>',
  '        <div class="settings-ctl">',
  '          <button type="button" class="settings-btn settings-btn-danger" data-role="resetAll" title="把这一页的所有选择恢复成出厂默认值">恢复全部设置</button>',
  '        </div>',
  '      </div>',
  '    </section>',

  '    <p class="settings-result" role="status" aria-live="polite" data-role="result" data-state="idle"></p>',
  '    <p class="settings-foot">设置只存在这台设备的浏览器存储里;换设备或清了站点数据就回到默认值。</p>',
  '  </div>',
  '</div>',
].join('\n');

/* ---------------------------------------------------------------------------
 * 五、页面实例
 * ------------------------------------------------------------------------- */

type PageController = { dispose: () => void };

function createPage(host: HTMLElement): PageController {
  host.innerHTML = SHELL;

  const root = host.querySelector<HTMLElement>('.settings-page');
  if (!root) throw new Error('设置页骨架生成失败');
  const pick = <T extends Element>(role: string): T => {
    const el = root.querySelector<T>('[data-role="' + role + '"]');
    if (!el) throw new Error('设置页缺少节点:' + role);
    return el;
  };

  let settings: AppSettings = loadSettings();

  /* ---------- 控件组装 ---------- */
  const formatSeg = buildSegmented<ExportFormatPref>({
    ariaLabel: '默认导出格式',
    options: [
      { value: 'mp4', label: 'MP4', hint: '通用播放器都能播,带音轨' },
      { value: 'avi', label: 'AVI', hint: '勾了透明背景就用它,能保住透明通道' },
    ],
    onPick: (value) => saveSettings({ exportFormat: value }),
  });
  pick<HTMLElement>('formatCtl').append(formatSeg.el);

  const resSeg = buildSegmented<ExportResPref>({
    ariaLabel: '默认导出分辨率',
    options: [
      { value: 'auto', label: '自动', hint: '按成片上限压一档,最省内存' },
      { value: '1', label: '原始', hint: '按动画原始像素导出,最清晰也最慢' },
      { value: '0.75', label: '75%', hint: '尺寸缩到 3/4,体积与内存都降一档' },
      { value: '0.5', label: '50%', hint: '尺寸减半,适合先看效果' },
    ],
    onPick: (value) => saveSettings({ exportRes: value }),
  });
  pick<HTMLElement>('resCtl').append(resSeg.el);

  const threadsSelect = pick<HTMLSelectElement>('threadsSelect');
  for (const opt of THREAD_OPTIONS) {
    const el = document.createElement('option');
    el.value = String(opt.value);
    el.textContent = opt.label;
    threadsSelect.append(el);
  }
  const threadsHint = pick<HTMLElement>('threadsHint');

  const parallelSwitch = buildSwitch({
    label: '并行导出',
    onChange: (on) => saveSettings({ exportParallel: on }),
  });
  pick<HTMLElement>('parallelCtl').append(parallelSwitch.el);

  const themeSeg = buildSegmented<DfTheme>({
    ariaLabel: '界面主题',
    options: [
      { value: 'light', label: '浅色', hint: '浅色主题(页面底 #f2f2f4)' },
      { value: 'dark', label: '深色', hint: '深色主题(页面底 #242424),默认值' },
    ],
    /* applyTheme 自己会持久化、会同步顶栏那枚开关的选中态;
     * 这里再同步一次本页的分段控件,让"点了就到位",不等观察器。 */
    onPick: (value) => {
      applyTheme(value);
      themeSeg.set(currentTheme());
    },
  });
  pick<HTMLElement>('themeCtl').append(themeSeg.el);

  /* 手机上没有侧边栏:同一个位置换成「底栏默认展开」(展开成胶囊 / 收起成圆钮)。
   * 模型与桌面侧栏完全一致 —— 这一项只决定**下次启动**,手动收起写运行时键,
   * 两边互不回写;区别只是手机不需要再调一次本地 apply,底栏自己订阅了设置变化。 */
  const mobileShell = isMobileShell();
  pick<HTMLElement>('railLabel').textContent = mobileShell ? '底栏默认展开' : '侧边栏默认展开';
  pick<HTMLElement>('railDesc').textContent = mobileShell
    ? '只决定下次启动时底栏是展开成胶囊还是收起成圆钮;平时手动收起 / 展开不改变这一项'
    : '只决定下次启动时侧栏是否已经展开;平时手动收起 / 展开不改变这一项';
  const pageSub = pick<HTMLElement>('pageSub');
  pageSub.textContent = (mobileShell
    ? '导出、外观、关于与更新都在这一页;除「底栏默认展开」外都是改完即生效'
    : '导出、外观、关于与更新都在这一页;除「侧边栏默认展开」外都是改完即生效');

  const railSwitch = buildSwitch({
    label: mobileShell ? '底栏默认展开' : '侧边栏默认展开',
    /* 只写「下次启动时」的默认值(桌面顺手把当前界面也切过去,让用户立刻看到效果)。
     * 当前会话的展开态归顶栏按钮 / Ctrl+B(手机归折叠钮),它们写运行时键,
     * 不会回写这里 —— 所以"手动折叠把开关也关掉"不会再发生。 */
    onChange: (on) => {
      if (mobileShell) {
        saveSettings({ navExpanded: on });   /* mobile.ts 订阅到变化后立刻换形态 */
        return;
      }
      applyRailExpanded(on);
      saveSettings({ railExpanded: on });
    },
  });
  pick<HTMLElement>('railCtl').append(railSwitch.el);

  const updateSwitch = buildSwitch({
    label: '启动时检查更新',
    onChange: (on) => saveSettings({ autoCheckUpdate: on }),
  });
  pick<HTMLElement>('updateCtl').append(updateSwitch.el);

  const versionValue = pick<HTMLElement>('versionValue');
  const channelValue = pick<HTMLElement>('channelValue');
  const checkBtn = pick<HTMLButtonElement>('checkUpdate');
  const updateStatusEl = pick<HTMLElement>('updateStatus');
  const runtimeValue = pick<HTMLElement>('runtimeValue');
  const logPath = pick<HTMLElement>('logPath');
  const openLogsBtn = pick<HTMLButtonElement>('openLogs');
  const resetExportBtn = pick<HTMLButtonElement>('resetExport');
  const resetAllBtn = pick<HTMLButtonElement>('resetAll');
  const resultEl = pick<HTMLElement>('result');
  const promptRow = pick<HTMLElement>('promptRow');
  const promptCtl = pick<HTMLElement>('promptCtl');
  const downloadCard = pick<HTMLElement>('downloadCard');
  const dirRow = pick<HTMLElement>('dirRow');
  const dirPath = pick<HTMLElement>('dirPath');
  const openDirBtn = pick<HTMLButtonElement>('openDir');
  const deviceRow = pick<HTMLElement>('deviceRow');
  const deviceInfoEl = pick<HTMLElement>('deviceInfo');
  const deviceStatusEl = pick<HTMLElement>('deviceStatus');
  const copyDeviceBtn = pick<HTMLButtonElement>('copyDevice');
  const copyDeviceText = pick<HTMLElement>('copyDeviceText');
  const openAgreementBtn = pick<HTMLButtonElement>('openAgreement');
  openAgreementBtn.addEventListener('click', () => openUserAgreement('review'));

  /* ---------- AI 素材助手悬浮球:隐藏后从这里重新显示 ---------- */
  const aiCard = pick<HTMLElement>('aiCard');
  const aiBallState = pick<HTMLElement>('aiBallState');
  const aiBallToggle = pick<HTMLButtonElement>('aiBallToggle');
  const aiBridge = (window as unknown as { dfaeAI?: { isDesktop?: boolean } }).dfaeAI;
  const hasAiBall = !!(aiBridge && aiBridge.isDesktop === true);
  aiCard.hidden = !hasAiBall;
  function syncAiBallRow(): void {
    if (!hasAiBall) return;
    const hidden = readAIBallPrefs().hidden;
    aiBallState.textContent = hidden ? '已隐藏' : '显示中';
    aiBallState.dataset.state = hidden ? 'hidden' : 'visible';
    aiBallToggle.textContent = hidden ? '重新显示' : '隐藏悬浮球';
    aiBallToggle.title = hidden
      ? '在窗口里重新显示 AI 素材助手悬浮球'
      : '隐藏 AI 素材助手悬浮球（可随时在这里恢复）';
  }
  function onAiBallPrefsChanged(): void {
    syncAiBallRow();
  }
  if (hasAiBall) {
    syncAiBallRow();
    window.addEventListener(AI_BALL_PREFS_EVENT, onAiBallPrefsChanged);
    aiBallToggle.addEventListener('click', () => {
      const nextHidden = !readAIBallPrefs().hidden;
      saveAIBallPrefs({ hidden: nextHidden });
      setResult(nextHidden ? '已隐藏 AI 悬浮球，可随时在这里重新显示' : '已重新显示 AI 悬浮球', 'ok');
    });
  }

  /* ---------- 账号:显示当前登录邮箱,支持退出登录 ---------- */
  const accountCard = pick<HTMLElement>('accountCard');
  const accountEmail = pick<HTMLElement>('accountEmail');
  const accountLogout = pick<HTMLButtonElement>('accountLogout');
  const authBridge = win.dfaeAuth;
  const hasAuth = !!(authBridge && authBridge.isDesktop === true && typeof authBridge.getSession === 'function' && typeof authBridge.logout === 'function');
  let authDisposed = false;
  accountCard.hidden = !hasAuth;
  function syncAccountRow(): void {
    if (!hasAuth || !authBridge || typeof authBridge.getSession !== 'function') return;
    void authBridge.getSession().then((session) => {
      if (authDisposed) return;
      if (session && session.email) {
        accountEmail.textContent = session.email + (session.qq ? '（QQ ' + session.qq + '）' : '');
      } else {
        accountEmail.textContent = '未登录';
      }
    }).catch(() => { if (!authDisposed) accountEmail.textContent = '读取失败'; });
  }
  if (hasAuth && authBridge && typeof authBridge.logout === 'function') {
    syncAccountRow();
    window.addEventListener('dfae:auth-ok', syncAccountRow);
    accountLogout.addEventListener('click', () => {
      accountLogout.disabled = true;
      accountLogout.textContent = '退出中…';
      void authBridge.logout!().catch(() => {}).then(() => {
        if (authDisposed) return;
        accountLogout.disabled = false;
        accountLogout.textContent = '退出登录';
        syncAccountRow();
        setResult('已退出登录，请重新登录', 'ok');
        try { window.dispatchEvent(new Event('dfae:auth-logout')); } catch { /* 忽略 */ }
      });
    });
  }

  let promptSwitch: Switch | null = null;

  /* ---------- 结果行:一行话,放在页面底部,读屏会播报 ---------- */
  let resultTimer: number | undefined;
  function setResult(text: string, state: 'ok' | 'error' | 'warn' | 'idle' = 'ok'): void {
    resultEl.textContent = text;
    resultEl.dataset.state = state;
    window.clearTimeout(resultTimer);
    /* 警告(如"再点一次")要一直留到下一步操作;普通结论 6 秒后收掉,避免看起来像当前状态。 */
    if (state !== 'warn') {
      resultTimer = window.setTimeout(() => {
        resultEl.textContent = '';
        resultEl.dataset.state = 'idle';
      }, 6000);
    }
  }

  /* ---------- 并行线程读数是"实时"的:每次设置变化都按本机重新算 ---------- */
  function syncThreadsHint(): void {
    const c = resolveExportConcurrency({
      pref: settings.exportThreads,
      parallel: settings.exportParallel,
      /* 用真实外壳判定:手机上导出恒为 1 路,这一页的读数不应显示桌面并行度。 */
      mobile: isMobileShell(),
    });
    /* describeConcurrency 是导出浮层/日志用的同一句话,放进 title 便于核对取值来源。 */
    threadsHint.title = describeConcurrency(c);
    if (!settings.exportParallel) {
      threadsHint.textContent = '并行导出已关闭：当前按 1 路逐帧导出，慢了但更稳';
      return;
    }
    const machine = '本机 ' + c.cores + ' 线程 / ' + c.memoryGB + 'GB 内存';
    threadsHint.textContent = settings.exportThreads === 'auto'
      ? '自动：' + c.lanes + ' 线程（' + machine + '）'
      : '手动：' + c.lanes + ' 路（' + machine + '）';
  }

  function syncTheme(): void {
    themeSeg.set(currentTheme());
  }

  /** 线程下拉的当前值:选项外的值(如手工写进 localStorage 的 1)收敛到 auto。 */
  function threadValue(pref: ExportThreadsPref): string {
    const raw = String(pref);
    return THREAD_VALUES.has(raw) ? raw : 'auto';
  }

  /* 侧边栏开关**不**再盯 <html data-rail>:那个属性表达的是"当前会话"的展开态,
   * 顶栏按钮 / Ctrl+B 会改它。设置页这一项表达的是"下次启动时",两者不是一回事。
   * 它只读 prefs 里的默认值(见 syncAll),所以手动折叠不会再把它带偏。 */

  /** 一次把控件刷成当前设置。自己写设置时也会经由 onSettingsChange 走到这里,幂等。 */
  function syncAll(): void {
    settings = loadSettings();
    formatSeg.set(settings.exportFormat);
    resSeg.set(settings.exportRes);
    parallelSwitch.set(settings.exportParallel);
    threadsSelect.value = threadValue(settings.exportThreads);
    threadsSelect.disabled = !settings.exportParallel;
    railSwitch.set(mobileShell ? settings.navExpanded : settings.railExpanded);
    updateSwitch.set(settings.autoCheckUpdate);
    syncThreadsHint();
    syncTheme();
  }

  /* ---------- 变更接线 ---------- */
  threadsSelect.addEventListener('change', () => {
    const raw = threadsSelect.value;
    const pref: ExportThreadsPref = raw === 'auto' ? 'auto' : (Number(raw) as ExportThreadsPref);
    saveSettings({ exportThreads: pref });
  });

  resetExportBtn.addEventListener('click', () => {
    /* resetSettings 只清 dfae.settings.v1(导出四项);主题 / 更新 / 侧栏属于别处,不动。 */
    resetSettings();
    syncAll();
    setResult('已恢复导出默认值:MP4 / 自动分辨率 / 并行开启 / 自动线程', 'ok');
  });

  /* ---- 恢复全部设置:3 秒内二次点击才执行(破坏性动作必须两段确认) ---- */
  let resetTimer: number | undefined;
  function disarmReset(): void {
    window.clearTimeout(resetTimer);
    resetTimer = undefined;
    resetAllBtn.classList.remove('is-armed');
    resetAllBtn.textContent = '恢复全部设置';
    resetAllBtn.setAttribute('aria-label', '恢复全部设置');
  }
  function armReset(): void {
    resetAllBtn.classList.add('is-armed');
    resetAllBtn.textContent = '再点一次就恢复';
    resetAllBtn.setAttribute('aria-label', '再点一次,恢复全部设置');
    setResult('再点一次就恢复全部默认值(3 秒内有效)', 'warn');
    window.clearTimeout(resetTimer);
    resetTimer = window.setTimeout(disarmReset, 3000);
  }

  async function runResetAll(): Promise<void> {
    disarmReset();
    resetSettings();
    /* 镜像项(启动检查更新 / 侧栏·底栏默认展开)不在 resetSettings 的范围内,单独写回默认值。 */
    saveSettings({ autoCheckUpdate: true, railExpanded: false, navExpanded: true });
    if (!mobileShell) applyRailExpanded(false);
    applyTheme('dark');
    syncAll();
    if (hasAiBall) {
      resetAIBallPrefs();
      syncAiBallRow();
    }
    const downloads = win.dfaeDownloads;
    if (promptSwitch && downloads && typeof downloads.setPromptOnSave === 'function') {
      try {
        await downloads.setPromptOnSave(false);
      } catch { /* 主进程没应答:偏好没写成功,但界面仍按默认值显示 */ }
    }
    if (promptSwitch) promptSwitch.set(false);
    setResult(mobileShell
      ? '已恢复全部默认值:MP4 / 自动分辨率 / 并行开启 / 深色主题 / 底栏启动时展开'
      : '已恢复全部默认值:MP4 / 自动分辨率 / 并行开启 / 深色主题 / 侧栏启动时收起', 'ok');
  }

  resetAllBtn.addEventListener('click', () => {
    if (!resetAllBtn.classList.contains('is-armed')) {
      armReset();
      return;
    }
    void runResetAll();
  });

  /* ---------- 主题:顶栏切换时本页跟着同步(同一个状态,不能各显示各的) ---------- */
  const themeObserver = new MutationObserver(() => {
    syncTheme();
    /* 设备快照里写着当前主题,换主题后重新采一次 */
    if (deviceRow.hidden === false) paintDeviceInfo();
  });
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  /* ---------- 其它页面 / 启动流程改了偏好(如顶栏主题、外壳的自动检查开关):
   * 回到本页时重读一次。不监听 data-rail —— 那个属性是"当前会话",不是这里的默认值。 ---------- */
  const hostObserver = new MutationObserver(() => {
    if (host.hidden) return;
    syncAll();
    paintDeviceInfo();
  });
  hostObserver.observe(host, { attributes: true, attributeFilter: ['hidden', 'class'] });

  const offSettings = onSettingsChange((next) => {
    settings = next;
    formatSeg.set(settings.exportFormat);
    resSeg.set(settings.exportRes);
    parallelSwitch.set(settings.exportParallel);
    threadsSelect.value = threadValue(settings.exportThreads);
    threadsSelect.disabled = !settings.exportParallel;
    railSwitch.set(mobileShell ? settings.navExpanded : settings.railExpanded);
    updateSwitch.set(settings.autoCheckUpdate);
    syncThreadsHint();
  });

  /* ---------- 版本 / 渠道 / 运行环境 ---------- */
  let currentVersion = appVersion();
  function paintVersion(): void {
    versionValue.textContent = currentVersion ? 'v' + currentVersion : '未知';
    versionValue.title = currentVersion
      ? '来自 package.json 的 version;桌面端以主进程回报的版本为准'
      : '构建期未注入版本号';
  }
  paintVersion();
  channelValue.textContent = channelLabel();

  /* 保存目录只在桌面客户端有意义:手机的落点是系统相册,网页版没有主进程。
   * 与原来关于页一致 —— 有这条能力才显示整行,点了打不开就把原因写进结果行。 */
  const downloadsBridge = win.dfaeDownloads;
  const canOpenDir = !!downloadsBridge
    && downloadsBridge.isDesktop === true
    && !isMobileShell()
    && typeof downloadsBridge.reveal === 'function';
  dirRow.hidden = !canOpenDir;

  void (async () => {
    const desktop = win.dfaeDesktop;
    if (!desktop || desktop.isDesktop !== true) {
      runtimeValue.textContent = '网页版 · ' + browserLabel();
      return;
    }
    if (typeof desktop.getInfo !== 'function') {
      runtimeValue.textContent = '桌面客户端';
      return;
    }
    try {
      const info = await desktop.getInfo();
      runtimeValue.textContent = describeRuntime(info);
      /* 版本以**实际在跑的那个**为准:主进程回报的版本号与构建期常量不一致时,
       * 界面与更新检查都要跟着它走,否则会拿旧号去比、误报"已是最新"。 */
      if (info && info.version && info.version !== currentVersion) {
        currentVersion = info.version;
        paintVersion();
        paintDeviceInfo();
      }
      const dir = info && typeof info.exportDir === 'string' ? info.exportDir : '';
      if (canOpenDir) {
        dirPath.textContent = dir || '路径暂不可读';
        dirPath.title = dir;
      }
    } catch {
      runtimeValue.textContent = '桌面客户端(信息读取失败)';
    }
  })();

  if (canOpenDir) {
    openDirBtn.addEventListener('click', () => {
      void (async () => {
        try {
          const ok = await downloadsBridge!.reveal!('');
          if (ok === false) setResult('没能打开保存目录,可以去下载列表里定位文件', 'error');
          else setResult('已在资源管理器里打开保存目录', 'ok');
        } catch {
          setResult('打开保存目录失败,可以去下载列表里定位文件', 'error');
        }
      })();
    });
  }

  /* ---------- 日志目录:有桥才给"打开",网页版说清没有文件 ---------- */
  const logs = win.dfaeLogs;
  if (logs && typeof logs.reveal === 'function') {
    openLogsBtn.disabled = false;
    openLogsBtn.addEventListener('click', () => {
      void (async () => {
        try {
          const ok = await logs.reveal!();
          if (ok === false) setResult('没能打开日志目录,可以手动去安装目录的 logs 文件夹找', 'error');
          else setResult('已在资源管理器里打开日志目录', 'ok');
        } catch {
          setResult('打开日志目录失败,可以手动去安装目录的 logs 文件夹找', 'error');
        }
      })();
    });
    void (async () => {
      try {
        const info = await logs.info?.();
        const dir = info && typeof info.dir === 'string' ? info.dir : '';
        if (dir) {
          logPath.textContent = dir;
          logPath.title = dir;
        } else {
          logPath.textContent = '路径暂不可读';
        }
      } catch {
        logPath.textContent = '路径暂不可读';
      }
    })();
  } else {
    openLogsBtn.disabled = true;
    openLogsBtn.title = '网页版没有本地日志文件,记录只存在本次会话内存里';
    logPath.textContent = '网页版只在内存里记录,关掉页面就没了';
  }

  /* ---------- 关于与更新:检查更新 ----------
   * 三态是硬要求:进行中(按钮禁用 + 一条不确定的扫描线)、失败(--danger)、
   * 已是最新(中性色 —— --ok 只留给导出成功);发现新版本用 --warn,因为它需要用户处理。
   * 下载与安装不在这里:那是外壳的全屏提示(start-screen.ts),这里只把结果用事件递出去,
   * 避免把主进程下载 / 校验 / 启动安装器那一整套复制到设置页。 */
  type CheckState = 'idle' | 'checking' | 'latest' | 'available' | 'error';
  let checkState: CheckState = 'idle';
  let checkToken = 0;

  function setCheckState(state: CheckState, html = '', title = ''): void {
    checkState = state;
    updateStatusEl.dataset.state = state;
    updateStatusEl.innerHTML = html;
    updateStatusEl.title = title;
    updateStatusEl.hidden = state === 'idle';
    checkBtn.disabled = state === 'checking';
    checkBtn.setAttribute('aria-busy', state === 'checking' ? 'true' : 'false');
    checkBtn.textContent = state === 'checking' ? '正在检查…' : '检查更新';
  }

  async function runUpdateCheck(): Promise<void> {
    if (checkState === 'checking') return;
    const token = ++checkToken;
    setCheckState('checking', '正在检查更新…');
    const res = await checkForUpdate({ current: currentVersion, platform: platformKind() });
    /* 检查期间被重建 / 又点了一次:旧结果不再画到界面上 */
    if (token !== checkToken) return;
    if (res.kind === 'error') {
      setCheckState('error', esc(res.message), res.detail);
      return;
    }
    if (res.kind === 'latest') {
      setCheckState(
        'latest',
        '已是最新版本 <b>v' + esc(res.release.version) + '</b> · 来源 ' + esc(res.origin.label),
        '更新源:' + res.origin.label,
      );
      return;
    }
    const url = res.asset ? res.asset.url : res.release.pageUrl;
    setCheckState(
      'available',
      '发现新版本 <b>v' + esc(res.release.version) + '</b> · 来源 ' + esc(res.origin.label) +
        ' <a class="settings-link" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">前往下载</a>',
      res.asset ? '安装包 ' + res.asset.name : '打开发行版页面',
    );
    /* 外壳监听这个事件,决定要不要弹既有的全屏更新提示(应用内下载安装也在那里,
     * 见 start-screen.ts)。事件派不出去不影响这一行状态 —— 它已经把结论写清了。 */
    try {
      window.dispatchEvent(new CustomEvent('dfae:update-found', {
        detail: {
          version: res.release.version,
          origin: res.origin.label,
          pageUrl: res.release.pageUrl,
          asset: res.asset ? { url: res.asset.url, name: res.asset.name } : null,
        },
      }));
    } catch { /* 老内核没有 CustomEvent 构造器 */ }
  }

  checkBtn.addEventListener('click', () => { void runUpdateCheck(); });

  /* ---------- 关于与更新:设备信息(手机端排障用) ----------
   * 原「关于」页那一块整体搬过来,采集口径不变:视口 / 安全区 / 底栏落点 / 最近一次点击 /
   * UA / 内核 / 字体状态 …… 每次重画都**现取**,不缓存(旋屏、软键盘、换主题都会让其中几项变)。
   * 桌面端整块隐藏 —— 那里有 DevTools。
   * 唯一变化:最近一次底栏点击由外壳写进 <html data-dfae-tap>(见 start-screen.ts),
   * 本模块只读它,两个模块不必互相 import。 */
  const railEl = document.getElementById('appRail');
  let lastTapInfo = document.documentElement.dataset.dfaeTap || '尚无点击';

  /** 包一层 try:总有几个属性会在某些 WebView / 被策略拦掉的存储上直接抛,
   *  一处抛掉不该把整块现场数据变成空白。 */
  function probe<T>(fn: () => T, fallback: T): T {
    try { return fn(); } catch { return fallback; }
  }

  /** 内嵌字体状态(排障用):手机上字体没注册成功时文字会回退系统字体,
   *  用户看到的就是「导出视频里字大了一圈」。main.ts 注册后挂 __DFAE_FONTS__,这里只读。 */
  function fontStatusText(): string {
    const snap = probe(
      () => (window as unknown as { __DFAE_FONTS__?: { states?: Record<string, string>; warnings?: string[] } }).__DFAE_FONTS__,
      undefined,
    );
    const states = snap && snap.states ? snap.states : {};
    const names = Object.keys(states);
    if (!names.length) return '未注册(可能尚未载入动画)';
    const failed = names.filter((n) => states[n] !== 'ready');
    const fontsSize = probe(() => (document.fonts ? document.fonts.size : 0), 0);
    return (failed.length ? '未生效 ' + failed.join(' / ') : '全部生效(' + names.length + ')') +
      ' · document.fonts ' + fontsSize + ' 个' +
      (snap && snap.warnings && snap.warnings.length ? ' · 警告 ' + snap.warnings.join('; ') : '');
  }

  /** 按「标签: 值 · 标签: 值」分组成行:一行一组相关读数,不会把卡片撑成一句超长行,
   *  复制出去也是人眼能扫的结构。第一行保持原来的"现场读数"格式。 */
  function collectDeviceInfo(): string[] {
    const ua = probe(() => navigator.userAgent, '');
    const uaCh = probe(
      () => (navigator as unknown as {
        userAgentData?: { brands?: { brand: string; version: string }[]; mobile?: boolean; platform?: string };
      }).userAgentData,
      undefined,
    );
    const vv = window.visualViewport;
    const cs = getComputedStyle(document.documentElement);
    const inset = (name: string): string => cs.getPropertyValue(name).trim() || '0px';
    const safeB = inset('--m-safe-b');
    const railRect = railEl ? railEl.getBoundingClientRect() : null;
    const theme = document.documentElement.dataset.theme === 'light' ? '浅色' : '深色';
    const rendererSel = document.getElementById('selRenderer') as HTMLSelectElement | null;
    const nativeShell = (window as unknown as { __DFAE_MOBILE__?: boolean }).__DFAE_MOBILE__ === true;
    const portrait = window.innerWidth <= window.innerHeight;
    const orientation = probe(() => (screen.orientation ? screen.orientation.type : ''), '');
    const kernel = (() => {
      const chrome = /Chrome\/([\d.]+)/.exec(ua);
      if (chrome) return 'Chrome/' + chrome[1];
      const other = /(Firefox|Version)\/([\d.]+)/.exec(ua);
      return other ? other[1] + '/' + other[2] : '—';
    })();
    const tzOffsetMin = -new Date().getTimezoneOffset();
    const tzName = probe(() => Intl.DateTimeFormat().resolvedOptions().timeZone, '') || '未知';
    const tzText = 'UTC' + (tzOffsetMin >= 0 ? '+' : '-') +
      Math.abs(tzOffsetMin / 60).toFixed(tzOffsetMin % 60 === 0 ? 0 : 1);
    /* localStorage 探一次而不是只看 typeof:存在但写不进去(隐私模式 / 配额满)才是真问题 */
    const storage = probe(() => {
      const k = '__dfae_probe__';
      localStorage.setItem(k, '1');
      localStorage.removeItem(k);
      return '可用';
    }, '不可用');
    const coarse = probe(() => window.matchMedia('(pointer: coarse)').matches, false);
    const mem = probe(() => {
      const gb = (navigator as unknown as { deviceMemory?: number }).deviceMemory;
      return gb ? gb + 'GB' : '未知';
    }, '未知');
    const brands = uaCh && uaCh.brands && uaCh.brands.length
      ? uaCh.brands.map((b) => b.brand + ' ' + b.version).join(', ')
      : '—';
    const uaChText = uaCh
      ? 'brands: ' + brands + ' · mobile: ' + (uaCh.mobile === true ? '是' : '否') + ' · platform: ' + (uaCh.platform || '—')
      : '不支持';
    /* 底栏落点:外壳每次真实点击都会把它写进 <html data-dfae-tap> */
    lastTapInfo = document.documentElement.dataset.dfaeTap || lastTapInfo;

    return [
      '设备 · 视口 ' + window.innerWidth + '×' + window.innerHeight +
        ' · 安全区底 ' + safeB +
        (railRect ? ' · 底栏 y=' + Math.round(railRect.y) + ' 高=' + Math.round(railRect.height) : '') +
        ' · ' + lastTapInfo,
      '版本: v' + currentVersion + ' · ' + channelLabel(),
      '主题: ' + theme + ' · 渲染器: ' + (rendererSel ? rendererSel.value : '—') +
        ' · 方向: ' + (portrait ? '竖屏' : '横屏') + (orientation ? '(' + orientation + ')' : '') +
        ' · 原生壳: ' + (nativeShell ? '是' : '否') +
        ' · 安全上下文: ' + (window.isSecureContext ? '是' : '否'),
      '屏幕: ' + probe(() => screen.width + '×' + screen.height, '—') + ' @' + window.devicePixelRatio +
        ' · 可视视口: ' + (vv
          ? Math.round(vv.width) + '×' + Math.round(vv.height) + ' (offset ' +
            Math.round(vv.offsetLeft) + ',' + Math.round(vv.offsetTop) + ' · scale ' + vv.scale + ')'
          : '不支持'),
      '安全区: 上 ' + inset('--m-safe-t') + ' 右 ' + inset('--m-safe-r') +
        ' 下 ' + safeB + ' 左 ' + inset('--m-safe-l'),
      '平台: ' + probe(() => navigator.platform, '') + ' · 内核: ' + kernel +
        ' · 语言: ' + probe(() => navigator.language, '') + ' · 时区: ' + tzName + ' (' + tzText + ')',
      'CPU: ' + probe(() => navigator.hardwareConcurrency || 0, 0) + ' 线程 · 内存: ' + mem +
        ' · 本地存储: ' + storage + ' · 输入: ' + (coarse ? '粗指针(触摸)' : '精确指针') +
        ' · 触点: ' + probe(() => navigator.maxTouchPoints || 0, 0),
      '字体: ' + fontStatusText(),
      'UA-CH: ' + uaChText,
      'UA: ' + (ua || '—'),
    ];
  }

  /** 复制出去的那一份:标题行带渠道与版本,第二行是 ISO 时间 ——
   *  "用户什么时候拿到的这份数据"决定它对应哪次构建,口头问一遍很容易记错。 */
  function buildDeviceInfoReport(): string {
    return [
      '三角洲行动动画编辑器 ' + channelLabel() + ' v' + currentVersion + ' · 设备信息',
      '复制时间: ' + new Date().toISOString(),
    ].concat(collectDeviceInfo()).join('\n');
  }

  /** 剪贴板写入。安卓 WebView 里 navigator.clipboard 只在安全上下文才有,
   *  Tauri 壳的自定义源经常不算安全上下文,所以必须有第二条路。 */
  async function copyToClipboard(text: string): Promise<{ ok: boolean; why?: string }> {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return { ok: true };
      }
    } catch (e) {
      return copyByExecCommand(text) ? { ok: true } : { ok: false, why: errText(e) };
    }
    return copyByExecCommand(text) ? { ok: true } : { ok: false, why: '当前 WebView 不允许写剪贴板' };
  }

  /** 兜底:临时 textarea + execCommand('copy')。用屏幕外定位而不是 display:none ——
   *  选不中的元素 execCommand 会直接返回 false。 */
  function copyByExecCommand(text: string): boolean {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    let ok = false;
    try {
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      ok = document.execCommand('copy');
    } catch { ok = false; }
    ta.remove();
    return ok;
  }

  let copyFlashTimer = 0;
  /** 复制结果双通道反馈:按钮文案(拇指底下最直观)+ 状态行(role=status,读屏也能听到)。 */
  function flashCopyResult(ok: boolean, why = ''): void {
    copyDeviceText.textContent = ok ? '已复制' : '复制失败';
    copyDeviceBtn.classList.toggle('is-copied', ok);
    deviceStatusEl.dataset.state = ok ? 'ok' : 'error';
    deviceStatusEl.textContent = ok
      ? '已复制到剪贴板,直接粘贴发给开发者即可'
      : '复制失败' + (why ? ':' + why : '') + ';可以长按上面的设备信息手动选中复制';
    window.clearTimeout(copyFlashTimer);
    copyFlashTimer = window.setTimeout(() => {
      copyDeviceText.textContent = '复制设备信息';
      copyDeviceBtn.classList.remove('is-copied');
      deviceStatusEl.textContent = '';
      deviceStatusEl.removeAttribute('data-state');
    }, 2600);
  }

  function paintDeviceInfo(): void {
    /* 手机端才显示:桌面上有 DevTools,这一整块只是噪音。 */
    const show = isMobileShell();
    deviceRow.hidden = !show;
    if (!show) return;
    deviceInfoEl.textContent = collectDeviceInfo().join('\n');
  }

  if (isMobileShell()) {
    copyDeviceBtn.addEventListener('click', () => {
      /* 先重画再复制:用户可能是先旋屏 / 换主题再回来点,展示与复制必须是同一份 */
      paintDeviceInfo();
      copyDeviceBtn.disabled = true;
      void copyToClipboard(buildDeviceInfoReport())
        .then((res) => flashCopyResult(res.ok, res.why))
        .finally(() => { copyDeviceBtn.disabled = false; });
    });
  }

  /* 旋屏 / 软键盘 / 渲染器切换都会改变快照里的读数:只在这一行可见时重采。 */
  const onViewportChange = (): void => { if (!deviceRow.hidden) paintDeviceInfo(); };
  window.addEventListener('resize', onViewportChange);
  window.addEventListener('orientationchange', onViewportChange);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', onViewportChange);
  const rendererSelect = document.getElementById('selRenderer');
  if (rendererSelect) rendererSelect.addEventListener('change', onViewportChange);

  paintDeviceInfo();

  /* ---------- 每次导出询问保存位置:只有桌面壳有这条能力 ---------- */
  const downloads = win.dfaeDownloads;
  if (
    downloads
    && downloads.isDesktop === true
    && !isMobileShell()
    && typeof downloads.getPromptOnSave === 'function'
    && typeof downloads.setPromptOnSave === 'function'
  ) {
    const bridge = downloads as Required<Pick<DownloadsBridge, 'getPromptOnSave' | 'setPromptOnSave'>>;
    promptSwitch = buildSwitch({
      label: '每次导出询问保存位置',
      onChange: (on) => {
        void (async () => {
          try {
            await bridge.setPromptOnSave(on);
            setResult(on ? '以后每次导出都会先问保存位置' : '以后导出直接落到下载目录', 'ok');
          } catch {
            /* 写失败:把开关拨回读到的真值,不留"看起来改了"的假象。 */
            setResult('保存位置偏好没写成功,请稍后再试', 'error');
            void syncPromptValue();
          }
        })();
      },
    });
    /* 读真值:主进程存着这个偏好,页面不自己记一份。
     * 读失败就整行不显示 —— 显示一个猜出来的开关比不显示更糟。 */
    const syncPromptValue = async (): Promise<void> => {
      if (!promptSwitch) return;
      try {
        const on = await bridge.getPromptOnSave();
        promptSwitch.set(!!on);
      } catch {
        promptRow.hidden = true;
        downloadCard.hidden = true;
      }
    };
    promptCtl.append(promptSwitch.el);
    promptRow.hidden = false;
    downloadCard.hidden = false;
    void syncPromptValue();
  } else {
    /* 网页版 / 手机:没有"另存为"这条能力,整张卡片不出现(只剩一个标题的空卡片是噪音)。 */
    downloadCard.hidden = true;
  }

  /* ---------- 收尾 ---------- */
  syncAll();
  /* 选项已经灌好再升级:自绘下拉会接管闭框与弹层,按钮文本 / 禁用态与原生 select 同步 */
  upgradeSelects(host);

  return {
    dispose: () => {
      window.clearTimeout(resultTimer);
      window.clearTimeout(resetTimer);
      window.clearTimeout(copyFlashTimer);
      /* 让还在路上的检查结果失效:页面被重建后旧结果不该画到新实例上 */
      checkToken += 1;
      themeObserver.disconnect();
      hostObserver.disconnect();
      offSettings();
      window.removeEventListener(AI_BALL_PREFS_EVENT, onAiBallPrefsChanged);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('orientationchange', onViewportChange);
      if (window.visualViewport) window.visualViewport.removeEventListener('resize', onViewportChange);
      if (rendererSelect) rendererSelect.removeEventListener('change', onViewportChange);
      authDisposed = true;
      window.removeEventListener('dfae:auth-ok', syncAccountRow);
      promptSwitch = null;
    },
  };
}

/* ---------------------------------------------------------------------------
 * 六、入口
 * ------------------------------------------------------------------------- */

type HostWithDispose = HTMLElement & { __settingsDispose?: () => void };

/** 渲染设置页。可重复调用:先销毁上一份实例,再清空宿主重绘。
 *  宿主是 <section class="page page-settings" id="viewSettings" hidden>(接线由外壳负责)。 */
export function initSettingsPage(host: HTMLElement): void {
  if (!host) return;
  const previous = (host as HostWithDispose).__settingsDispose;
  if (previous) {
    try { previous(); } catch { /* 上一份实例的清理失败不该挡住重绘 */ }
  }
  (host as HostWithDispose).__settingsDispose = undefined;
  host.innerHTML = '';
  let controller: PageController;
  try {
    controller = createPage(host);
  } catch (err) {
    console.warn('[设置] 页面初始化失败:', err);
    host.textContent = '';
    return;
  }
  (host as HostWithDispose).__settingsDispose = () => controller.dispose();
}
