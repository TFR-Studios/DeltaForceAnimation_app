/* ============================================================================
 * 设置页(src/settings-page.ts)
 * ---------------------------------------------------------------------------
 * 「设置」是应用里唯一一页"只放选择、不放作品"的页面。它把散落在各处的偏好
 * 收拢到一处,并且**每一项都真的接在正在运行的东西上**:
 *   · 导出四项 -> src/prefs.ts 的 dfae.settings.v1(main.ts 启动与导出时读同一份);
 *   · 主题     -> src/ui-theme.ts(与顶栏那枚开关是同一个状态);
 *   · 侧边栏   -> src/prefs.ts 的 dfae.ui.rail.v1 + applyRailExpanded(立刻作用在当前界面);
 *   · 启动检查更新 -> dfae.ui.autoUpdate.v1(与「关于」页同一个键);
 *   · 询问保存位置 -> window.dfaeDownloads(主进程存,页面只负责读写);
 *   · 日志目录 -> window.dfaeLogs。
 *
 * 三条约定的实现方式:
 *   1. 页面 DOM 全部由本文件生成(宿主 <section class="page page-settings"> 里只有挂载点),
 *      所以控件用**原生** button / input / select 并自绘 —— src/ui-upgrade.ts 只升级首屏
 *      骨架,动态节点不会被换成 Fluent 组件,这一点见该文件注释;
 *   2. 所有样式收在 settings-page.css 的 .settings-page 作用域下,颜色只取 style.css 的令牌,
 *      控件高度只用 36 / 32 / 26 三档(窄屏按触屏下限抬到 40);
 *   3. 不反向 import main.ts / start-screen.ts(会成环)。要跳「关于」页只派发
 *      dfae:navigate 事件,由外壳决定怎么切页。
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
/* 动态页里的 <select> 不会被首屏 ui-upgrade 扫到,这里自己升级(原生元素仍是数据源)。 */
import { upgradeSelects } from './ui-upgrade';
import { applyTheme, currentTheme, type DfTheme } from './ui-theme';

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
};

type DesktopBridge = {
  isDesktop?: boolean;
  platform?: string;
  getInfo?: () => Promise<DesktopInfo>;
};

/** 下载/历史桥。只有 Electron 与 Tauri 壳里存在;网页版没有。 */
type DownloadsBridge = {
  isDesktop?: boolean;
  getPromptOnSave?: () => Promise<boolean>;
  setPromptOnSave?: (on: boolean) => Promise<unknown>;
};

/** 日志桥。reveal 只是在资源管理器里打开日志目录;info 给目录与文件信息。 */
type LogsBridge = {
  isDesktop?: boolean;
  reveal?: () => Promise<boolean | void>;
  info?: () => Promise<{ dir?: string; file?: string } | null>;
};

type WinExtras = {
  dfaeDesktop?: DesktopBridge;
  dfaeDownloads?: DownloadsBridge;
  dfaeLogs?: LogsBridge;
  __DFAE_MOBILE__?: boolean;
};

const win = window as unknown as WinExtras;

/** 手机那套 UI:手机壳注入 __DFAE_MOBILE__,mobile.ts 另外会写 <html data-ui="mobile">。 */
function isMobileShell(): boolean {
  return win.__DFAE_MOBILE__ === true || document.documentElement.dataset.ui === 'mobile';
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
  '      <p class="page-sub">导出、外观、更新与诊断都在这一页;改完立刻生效,不用重启</p>',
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
  '        <span class="settings-label">侧边栏默认展开</span>',
  '        <span class="settings-desc">下次打开应用时侧栏是否已经展开;改了马上生效</span>',
  '        <div class="settings-ctl" data-role="railCtl"></div>',
  '      </div>',
  '    </section>',

  /* ---------- 3. 更新与下载 ---------- */
  '    <section class="settings-card" aria-labelledby="settingsGroupUpdate">',
  '      <h2 class="settings-card-title" id="settingsGroupUpdate">更新与下载</h2>',
  '      <div class="settings-row">',
  '        <span class="settings-label">启动时检查更新</span>',
  '        <span class="settings-desc">每次打开应用问一次有没有新版本;查不到也不影响使用</span>',
  '        <div class="settings-ctl" data-role="updateCtl"></div>',
  '      </div>',
  '      <div class="settings-row" data-role="promptRow" hidden>',
  '        <span class="settings-label">每次导出询问位置</span>',
  '        <span class="settings-desc">导出前弹系统的另存为;关掉就直接落到下载目录</span>',
  '        <div class="settings-ctl" data-role="promptCtl"></div>',
  '      </div>',
  '    </section>',

  /* ---------- 4. 诊断与关于 ---------- */
  '    <section class="settings-card" aria-labelledby="settingsGroupDiag">',
  '      <h2 class="settings-card-title" id="settingsGroupDiag">诊断与关于</h2>',
  '      <div class="settings-row">',
  '        <span class="settings-label">版本</span>',
  '        <span class="settings-desc">与安装包文件名、更新检查用的是同一个号</span>',
  '        <div class="settings-ctl"><b class="settings-value" data-role="versionValue">—</b></div>',
  '      </div>',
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
  '        <span class="settings-label">关于</span>',
  '        <span class="settings-desc">许可、制作声明与检查更新都在那一页</span>',
  '        <div class="settings-ctl">',
  '          <button type="button" class="settings-btn" data-role="goAbout" title="跳到「关于」页">查看关于</button>',
  '        </div>',
  '      </div>',
  '      <div class="settings-row">',
  '        <span class="settings-label">全部设置</span>',
  '        <span class="settings-desc">连主题与侧栏一起还原;点一次要再点一次才真的执行</span>',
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

  const railSwitch = buildSwitch({
    label: '侧边栏默认展开',
    /* 先作用在当前界面(立刻看到侧栏展开/收起),再持久化下次启动的默认值。 */
    onChange: (on) => {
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
  const runtimeValue = pick<HTMLElement>('runtimeValue');
  const logPath = pick<HTMLElement>('logPath');
  const openLogsBtn = pick<HTMLButtonElement>('openLogs');
  const goAboutBtn = pick<HTMLButtonElement>('goAbout');
  const resetExportBtn = pick<HTMLButtonElement>('resetExport');
  const resetAllBtn = pick<HTMLButtonElement>('resetAll');
  const resultEl = pick<HTMLElement>('result');
  const promptRow = pick<HTMLElement>('promptRow');
  const promptCtl = pick<HTMLElement>('promptCtl');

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

  /** 侧边栏的"真值"在 <html data-rail> 上(外壳的 Ctrl+B 与 applyRailExpanded 都写它),
   *  所以开关读属性而不是只读本地副本:用户在别处收起侧栏,这里跟着变。 */
  function syncRail(): void {
    railSwitch.set(document.documentElement.dataset.rail === 'expanded');
  }

  /** 一次把控件刷成当前设置。自己写设置时也会经由 onSettingsChange 走到这里,幂等。 */
  function syncAll(): void {
    settings = loadSettings();
    formatSeg.set(settings.exportFormat);
    resSeg.set(settings.exportRes);
    parallelSwitch.set(settings.exportParallel);
    threadsSelect.value = threadValue(settings.exportThreads);
    threadsSelect.disabled = !settings.exportParallel;
    railSwitch.set(settings.railExpanded);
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
    /* 镜像项(启动检查更新 / 侧边栏)不在 resetSettings 的范围内,单独写回默认值。 */
    saveSettings({ autoCheckUpdate: true, railExpanded: false });
    applyRailExpanded(false);
    applyTheme('dark');
    syncAll();
    const downloads = win.dfaeDownloads;
    if (promptSwitch && downloads && typeof downloads.setPromptOnSave === 'function') {
      try {
        await downloads.setPromptOnSave(false);
      } catch { /* 主进程没应答:偏好没写成功,但界面仍按默认值显示 */ }
    }
    if (promptSwitch) promptSwitch.set(false);
    setResult('已恢复全部默认值:MP4 / 自动分辨率 / 并行开启 / 深色主题 / 侧栏收起', 'ok');
  }

  resetAllBtn.addEventListener('click', () => {
    if (!resetAllBtn.classList.contains('is-armed')) {
      armReset();
      return;
    }
    void runResetAll();
  });

  /* ---------- 主题:顶栏切换时本页跟着同步(同一个状态,不能各显示各的) ---------- */
  const themeObserver = new MutationObserver(() => syncTheme());
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  /* 侧边栏同理:Ctrl+B / 顶栏那枚按钮改了 data-rail,这一页的开关立刻跟上。 */
  const railObserver = new MutationObserver(() => syncRail());
  railObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-rail'] });

  /* ---------- 其它页面改了偏好(如「关于」页的启动检查更新):回到本页时重读 ---------- */
  const hostObserver = new MutationObserver(() => {
    if (!host.hidden) syncAll();
  });
  hostObserver.observe(host, { attributes: true, attributeFilter: ['hidden', 'class'] });

  const offSettings = onSettingsChange((next) => {
    settings = next;
    formatSeg.set(settings.exportFormat);
    resSeg.set(settings.exportRes);
    parallelSwitch.set(settings.exportParallel);
    threadsSelect.value = threadValue(settings.exportThreads);
    threadsSelect.disabled = !settings.exportParallel;
    railSwitch.set(settings.railExpanded);
    updateSwitch.set(settings.autoCheckUpdate);
    syncThreadsHint();
  });

  /* ---------- 版本 / 运行环境 ---------- */
  const version = appVersion();
  versionValue.textContent = version ? 'v' + version : '未知';
  versionValue.title = version ? '来自 package.json 的 version' : '构建期未注入版本号';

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
    } catch {
      runtimeValue.textContent = '桌面客户端(信息读取失败)';
    }
  })();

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

  /* ---------- 跳到关于:只派事件,切页由外壳负责(本模块不 import start-screen) ---------- */
  goAboutBtn.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('dfae:navigate', { detail: 'about' }));
  });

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
      }
    };
    promptCtl.append(promptSwitch.el);
    promptRow.hidden = false;
    void syncPromptValue();
  }

  /* ---------- 收尾 ---------- */
  syncAll();
  /* 选项已经灌好再升级:自绘下拉会接管闭框与弹层,按钮文本 / 禁用态与原生 select 同步 */
  upgradeSelects(host);

  return {
    dispose: () => {
      window.clearTimeout(resultTimer);
      window.clearTimeout(resetTimer);
      themeObserver.disconnect();
      railObserver.disconnect();
      hostObserver.disconnect();
      offSettings();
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
