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
 * ========================================================================== */

export type ExportFormatPref = 'mp4' | 'avi';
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
  /** 侧栏默认展开(镜像 dfae.ui.rail.v1) */
  railExpanded: boolean;
};

export const SETTINGS_KEY = 'dfae.settings.v1';
export const THEME_KEY = 'dfae.ui.theme.v1';
export const AUTO_UPDATE_KEY = 'dfae.ui.autoUpdate.v1';
export const RAIL_KEY = 'dfae.ui.rail.v1';
export const PREFS_EVENT = 'dfae:prefs';

export const DEFAULT_SETTINGS: AppSettings = {
  exportFormat: 'mp4',
  exportRes: 'auto',
  exportParallel: true,
  exportThreads: 'auto',
  autoCheckUpdate: true,
  railExpanded: false,
};

type StoredShape = Partial<Omit<AppSettings, 'autoCheckUpdate' | 'railExpanded'>>;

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
  return v === 'avi' ? 'avi' : 'mp4';
}
function coerceRes(v: unknown): ExportResPref {
  return v === '1' || v === '0.75' || v === '0.5' ? v : 'auto';
}
function coerceThreads(v: unknown): ExportThreadsPref {
  if (v === 1 || v === 2 || v === 3 || v === 4 || v === 6 || v === 8) return v;
  return 'auto';
}

/** 读一份合并后的设置。镜像项每次现读,保证「关于页 / 侧栏」改过之后设置页显示的是真值。 */
export function loadSettings(): AppSettings {
  const stored = readStored();
  let autoCheckUpdate = DEFAULT_SETTINGS.autoCheckUpdate;
  let railExpanded = DEFAULT_SETTINGS.railExpanded;
  try {
    autoCheckUpdate = localStorage.getItem(AUTO_UPDATE_KEY) !== 'off';
    railExpanded = localStorage.getItem(RAIL_KEY) === 'expanded';
  } catch { /* 存储不可用:保持默认 */ }
  return {
    exportFormat: coerceFormat(stored.exportFormat),
    exportRes: coerceRes(stored.exportRes),
    exportParallel: stored.exportParallel !== false,
    exportThreads: coerceThreads(stored.exportThreads),
    autoCheckUpdate,
    railExpanded,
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
  if ('railExpanded' in patch) {
    try { localStorage.setItem(RAIL_KEY, merged.railExpanded ? 'expanded' : 'collapsed'); } catch { /* 忽略 */ }
  }
  emit(merged);
  return merged;
}

/** 恢复默认:清掉本文件管的键;主题 / 自动检查更新 / 侧栏这三项属于别处,不动。 */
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

/** 侧栏展开状态是 <html data-rail>,设置页改了要立刻作用在当前界面上。 */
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
