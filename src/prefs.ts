/* ============================================================================
 * 应用设置(src/prefs.ts)
 * ---------------------------------------------------------------------------
 * 一份薄薄的偏好存取层:只负责「读 / 写 / 通知」,不做任何界面。
 *   · 设置页(settings-page.ts)负责渲染与交互;
 *   · 编辑器(main.ts)在启动时把导出默认值套到播放条的控件上;
 *   · 两处共用同一份键与默认值,避免出现「设置里写了、导出时没生效」。
 *
 * 仍然沿用项目里已有的 localStorage 键(主题 / 自动检查更新 / 侧栏展开),
 * 只有本文件新增的项才落在 dfae.settings.v1 里 —— 老版本用户升级后不会丢主题。
 * 存储不可用(隐私模式 / 配额满)时全部静默退回默认值。
 *
 * 侧栏这一个偏好曾经只有一个键(dfae.ui.rail.v1),它同时被当成「当前展开态」和
 * 「下次启动默认值」,于是用户手动折叠一次,设置页那个「侧栏默认展开」开关就跟着关了。
 * 现在拆成两个键(见 RAIL_DEFAULT_KEY 与 RAIL_KEY 的说明),本文件的 railExpanded
 * 只表示**下次启动时的默认值**。
 * ========================================================================== */

export type ExportFormatPref = 'mp4' | 'avi' | 'prores';
export type ExportResPref = 'auto' | '1' | '0.75' | '0.5';
/** 并行导出的线程数偏好:'auto' 由 src/export-threads.ts 按本机性能决定 */
export type ExportThreadsPref = 'auto' | 1 | 2 | 3 | 4 | 6 | 8;

export type AppSettings = {
  /** 导出浮层 / 播放条使用的默认格式(勾选透明背景时仍强制 AVI) */
  exportFormat: ExportFormatPref;
  /** 导出分辨率默认档位 */
  exportRes: ExportResPref;
  /** 并行导出开关。关掉即回到单线程逐帧导出(排障 / 老机器用) */
  exportParallel: boolean;
  /** 并行线程数;'auto' = 按 CPU 核数 + 内存自动选 */
  exportThreads: ExportThreadsPref;
  /** 启动时检查更新(镜像 start-screen 的 dfae.ui.autoUpdate.v1) */
  autoCheckUpdate: boolean;
  /** 侧栏**下次启动时**是否默认展开(自己的键,见 RAIL_DEFAULT_KEY)。桌面端用 */
  railExpanded: boolean;
  /** 手机端**下次启动时**底栏是否展开成胶囊(否则收起成圆钮)。
   *  和侧栏是同一个模型:这个键只管"下次启动",当前会话的形态由 mobile.ts 写
   *  dfae.ui.mobileNav.v1,两者互不回写 —— 手动收起不会把设置里的默认值带偏。 */
  navExpanded: boolean;
};

export const SETTINGS_KEY = 'dfae.settings.v1';
export const THEME_KEY = 'dfae.ui.theme.v1';
export const AUTO_UPDATE_KEY = 'dfae.ui.autoUpdate.v1';
/** 当前会话的展开态:顶栏按钮 / Ctrl+B 写它,下次启动不读它。 */
export const RAIL_KEY = 'dfae.ui.rail.v1';
/** 「下次启动时是否默认展开」:只有设置页写它,启动时按它初始化侧栏。
 *  旧版本没有这个键,首次升级由 readRailDefault() 从 RAIL_KEY 迁移一次。 */
export const RAIL_DEFAULT_KEY = 'dfae.ui.rail.default.v1';
/** 手机底栏的「当前形态」:折叠钮 / 圆钮写它,启动**不读**它(启动只读下面那个默认键)。
 *  旧版本把它同时当默认值用,所以 readNavDefault() 会从它迁移一次。 */
export const MOBILE_NAV_KEY = 'dfae.ui.mobileNav.v1';
/** 「下次启动时底栏是否展开」:只有设置页写它,启动时按它初始化胶囊。 */
export const MOBILE_NAV_DEFAULT_KEY = 'dfae.ui.mobileNav.default.v1';
export const PREFS_EVENT = 'dfae:prefs';

export const DEFAULT_SETTINGS: AppSettings = {
  exportFormat: 'mp4',
  exportRes: 'auto',
  exportParallel: true,
  exportThreads: 'auto',
  autoCheckUpdate: true,
  railExpanded: false,
  /* 手机默认展开:底栏是主要导航,收起成圆钮是"临时腾地方"的形态 */
  navExpanded: true,
};

type StoredShape = Partial<Omit<AppSettings, 'autoCheckUpdate' | 'railExpanded' | 'navExpanded'>>;

function readStored(): StoredShape {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function coerceFormat(v: unknown): ExportFormatPref {
  return v === 'avi' ? 'avi' : v === 'prores' ? 'prores' : 'mp4';
}
function coerceRes(v: unknown): ExportResPref {
  return v === '1' || v === '0.75' || v === '0.5' ? v : 'auto';
}
function coerceThreads(v: unknown): ExportThreadsPref {
  if (v === 1 || v === 2 || v === 3 || v === 4 || v === 6 || v === 8) return v;
  return 'auto';
}

/** 侧栏「下次启动时是否默认展开」。
 *
 *  读的顺序:新键 → 旧键(迁移一次)→ 默认收起。
 *  迁移之所以必须"写回去",是因为旧键还会被顶栏按钮 / Ctrl+B 继续改写:
 *  如果不落新键,下一次手动折叠又会被当成"用户从没设置过默认值"。
 *  迁移只发生一次,之后默认值与当前会话的展开态完全解耦。 */
export function readRailDefault(): boolean {
  const fallback = DEFAULT_SETTINGS.railExpanded;
  try {
    const saved = localStorage.getItem(RAIL_DEFAULT_KEY);
    if (saved === 'expanded' || saved === 'collapsed') return saved === 'expanded';
    const expanded = localStorage.getItem(RAIL_KEY) === 'expanded';
    try { localStorage.setItem(RAIL_DEFAULT_KEY, expanded ? 'expanded' : 'collapsed'); } catch { /* 写不进去:本次按迁移值用 */ }
    return expanded;
  } catch {
    return fallback;
  }
}

/** 手机底栏「下次启动时是否展开」。
 *
 *  读的顺序:新键 → 旧键(迁移一次)→ 默认展开。
 *  旧版本只有 MOBILE_NAV_KEY 一个键,它同时是"当前形态"和"下次启动的形态":
 *  用户收起一次圆钮,下次启动就永远是圆钮 —— 这正是设置页要能单独拨的那一项。
 *  迁移写回一次,之后默认值与当前会话彻底解耦。 */
export function readNavDefault(): boolean {
  const fallback = DEFAULT_SETTINGS.navExpanded;
  try {
    const saved = localStorage.getItem(MOBILE_NAV_DEFAULT_KEY);
    if (saved === 'pill' || saved === 'fab') return saved === 'pill';
    const expanded = localStorage.getItem(MOBILE_NAV_KEY) !== 'fab';
    try { localStorage.setItem(MOBILE_NAV_DEFAULT_KEY, expanded ? 'pill' : 'fab'); } catch { /* 写不进去:本次按迁移值用 */ }
    return expanded;
  } catch {
    return fallback;
  }
}

/** 读一份合并后的设置。镜像项每次现读,保证「设置页 / 顶栏」改过之后拿到的是真值。 */
export function loadSettings(): AppSettings {
  const stored = readStored();
  let autoCheckUpdate = DEFAULT_SETTINGS.autoCheckUpdate;
  try {
    autoCheckUpdate = localStorage.getItem(AUTO_UPDATE_KEY) !== 'off';
  } catch { /* 存储不可用:保持默认 */ }
  return {
    exportFormat: coerceFormat(stored.exportFormat),
    exportRes: coerceRes(stored.exportRes),
    exportParallel: stored.exportParallel !== false,
    exportThreads: coerceThreads(stored.exportThreads),
    autoCheckUpdate,
    railExpanded: readRailDefault(),
    navExpanded: readNavDefault(),
  };
}

/** 浅合并写入并广播。镜像项同步写回它们各自的老键,让已有页面立刻跟随。 */
export function saveSettings(patch: Partial<AppSettings>): AppSettings {
  const merged = { ...loadSettings(), ...patch };
  try {
    const payload: StoredShape = {
      exportFormat: merged.exportFormat,
      exportRes: merged.exportRes,
      exportParallel: merged.exportParallel,
      exportThreads: merged.exportThreads,
    };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(payload));
  } catch { /* 忽略 */ }
  if ('autoCheckUpdate' in patch) {
    try { localStorage.setItem(AUTO_UPDATE_KEY, merged.autoCheckUpdate ? 'on' : 'off'); } catch { /* 忽略 */ }
  }
  /* 只写"启动默认值"。当前会话的展开态由外壳的顶栏按钮 / Ctrl+B 写 RAIL_KEY,
   *  两者不互相覆盖 —— 这正是"手动折叠把设置开关也关掉"那个 bug 的根。 */
  if ('railExpanded' in patch) {
    try { localStorage.setItem(RAIL_DEFAULT_KEY, merged.railExpanded ? 'expanded' : 'collapsed'); } catch { /* 忽略 */ }
  }
  /* 手机底栏同理:只写"启动默认值"。当前形态由 mobile.ts 写 MOBILE_NAV_KEY,
   *  它不会回写这里;设置页拨一下会经 onSettingsChange 让底栏**立刻**跟着换形态。 */
  if ('navExpanded' in patch) {
    try { localStorage.setItem(MOBILE_NAV_DEFAULT_KEY, merged.navExpanded ? 'pill' : 'fab'); } catch { /* 忽略 */ }
  }
  emit(merged);
  return merged;
}

/** 恢复默认:清掉本文件管的键;主题 / 自动检查更新 / 侧栏这三项属于别处,不动。
 *  (设置页的「恢复全部设置」会另外把后两项写回默认值,见 settings-page.ts。) */
export function resetSettings(): AppSettings {
  try { localStorage.removeItem(SETTINGS_KEY); } catch { /* 忽略 */ }
  const merged = loadSettings();
  emit(merged);
  return merged;
}

function emit(settings: AppSettings): void {
  try {
    window.dispatchEvent(new CustomEvent(PREFS_EVENT, { detail: settings }));
  } catch { /* 老内核没有 CustomEvent 构造器:下一次 loadSettings 仍然拿到新值 */ }
}

/** 订阅设置变化(同一页面内)。返回取消订阅函数。 */
export function onSettingsChange(handler: (s: AppSettings) => void): () => void {
  const listener = (e: Event) => {
    const detail = (e as CustomEvent).detail;
    handler(detail && typeof detail === 'object' ? (detail as AppSettings) : loadSettings());
  };
  window.addEventListener(PREFS_EVENT, listener);
  return () => window.removeEventListener(PREFS_EVENT, listener);
}

/** 侧栏展开状态是 <html data-rail>。设置页把默认值拨开时顺手调它,
 *  让"立即作用在当前界面"与"下次启动的默认值"两件事都成立;
 *  它**不写任何键** —— 持久化只走 loadSettings / saveSettings。 */
export function applyRailExpanded(expanded: boolean): void {
  document.documentElement.dataset.rail = expanded ? 'expanded' : 'collapsed';
  const toggle = document.getElementById('railToggle');
  if (toggle) {
    toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    const label = expanded ? '收起侧边栏(Ctrl+B)' : '展开侧边栏(Ctrl+B)';
    toggle.setAttribute('title', label);
    toggle.setAttribute('aria-label', label);
  }
}
