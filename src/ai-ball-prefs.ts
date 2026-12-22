/* ============================================================================
 * AI 素材助手悬浮球偏好(src/ai-ball-prefs.ts)
 * ---------------------------------------------------------------------------
 * 悬浮球位置、大小、面板尺寸与隐藏状态只存在本机 localStorage:
 *   · 绑定位置模型(新):panelLeft / panelTop 存窗口左上角;anchorX / anchorY 标记悬浮球
 *     吸附在窗口的哪一条边;ballGapX / ballGapY 存悬浮球与窗口锚定边的间距。拖窗口或
 *     拖球都只平移窗口,悬浮球按锚点自动跟随,两者相对位置保持不变。
 *   · 旧版兼容:旧数据只有 right / bottom(球离视口右 / 下边)。读取时缺少完整绑定字段就
 *     自动退回旧布局;新模型写入时也同步维护 right / bottom 作为降级快照。
 *   · null 表示"用默认值",默认尺寸与位置由 ai-assistant.ts 按 CSS 令牌 / 视口算;
 *   · 隐藏后 AI 助手面板不可用,主设置页的「AI 素材助手」卡片负责重新显示,
 *     两处通过 AI_BALL_PREFS_EVENT 事件立即同步,不刷新页面。
 * ========================================================================== */

export const AI_BALL_PREFS_KEY = 'dfae.ai.ball.v1';
export const AI_BALL_PREFS_EVENT = 'dfae:ai-ball-prefs';

/** 与 ai-assistant.css 的 --dfai-ball-size 默认值 / 滑杆上下限保持一致。 */
export const AI_BALL_DEFAULT_SIZE = 44;
export const AI_BALL_MIN_SIZE = 36;
export const AI_BALL_MAX_SIZE = 72;

export const AI_PANEL_DEFAULT_WIDTH = 400;
export const AI_PANEL_MIN_WIDTH = 320;
export const AI_PANEL_MAX_WIDTH = 900;
export const AI_PANEL_DEFAULT_HEIGHT = 680;
export const AI_PANEL_MIN_HEIGHT = 360;
export const AI_PANEL_MAX_HEIGHT = 1400;

export type AIBallAnchorX = 'left' | 'right';
export type AIBallAnchorY = 'top' | 'bottom';

export interface AIBallPrefs {
  /** true = 用户用右键菜单隐藏了悬浮球;可在应用设置页重新显示。 */
  hidden: boolean;
  /** 悬浮球边长(px);null = 默认。 */
  size: number | null;
  /** 旧版位置字段:离视口右边 / 下边的距离(px);新模型仍同步写入,供旧版降级读取。 */
  right: number | null;
  bottom: number | null;
  /** 窗口左上角在视口内的位置(px);与下面锚点字段一起构成绑定位置模型。 */
  panelLeft: number | null;
  panelTop: number | null;
  /** 悬浮球吸附在窗口的哪条横 / 纵边。 */
  anchorX: AIBallAnchorX | null;
  anchorY: AIBallAnchorY | null;
  /**
   * 横向间距(px):anchorX='right' 时 = 窗口右边 - 球右边;anchorX='left' 时 = 球左边 - 窗口左边。
   * 纵向间距(px):anchorY='bottom' 时 = 球顶 - 窗口底边(正值在窗口下方留白);
   * anchorY='top' 时 = 窗口顶边 - 球底(正值在窗口上方留白);负值表示与窗口重叠。
   */
  ballGapX: number | null;
  ballGapY: number | null;
  /** 悬浮窗口尺寸(px);null = 默认。 */
  panelWidth: number | null;
  panelHeight: number | null;
}

export function defaultAIBallPrefs(): AIBallPrefs {
  return {
    hidden: false,
    size: null,
    right: null,
    bottom: null,
    panelLeft: null,
    panelTop: null,
    anchorX: null,
    anchorY: null,
    ballGapX: null,
    ballGapY: null,
    panelWidth: null,
    panelHeight: null,
  };
}

function readNumber(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.round(Math.min(max, Math.max(min, value)) * 100) / 100;
}

function readAnchor<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === 'string' && (allowed as readonly string[]).indexOf(value) >= 0 ? (value as T) : null;
}

function normalizePrefs(raw: unknown): AIBallPrefs {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    hidden: src.hidden === true,
    size: readNumber(src.size, AI_BALL_MIN_SIZE, AI_BALL_MAX_SIZE),
    right: readNumber(src.right, 0, 100000),
    bottom: readNumber(src.bottom, 0, 100000),
    panelLeft: readNumber(src.panelLeft, 0, 100000),
    panelTop: readNumber(src.panelTop, 0, 100000),
    anchorX: readAnchor(src.anchorX, ['left', 'right'] as const),
    anchorY: readAnchor(src.anchorY, ['top', 'bottom'] as const),
    ballGapX: readNumber(src.ballGapX, -100000, 100000),
    ballGapY: readNumber(src.ballGapY, -100000, 100000),
    panelWidth: readNumber(src.panelWidth, AI_PANEL_MIN_WIDTH, AI_PANEL_MAX_WIDTH),
    panelHeight: readNumber(src.panelHeight, AI_PANEL_MIN_HEIGHT, AI_PANEL_MAX_HEIGHT),
  };
}

/** 绑定位置字段是否完整;缺任意一项都视为旧版数据,由调用方退回按 right/bottom 贴靠的旧布局。 */
export function hasAIBoundLayout(prefs: AIBallPrefs): boolean {
  return (
    prefs.panelLeft != null &&
    prefs.panelTop != null &&
    prefs.anchorX != null &&
    prefs.anchorY != null &&
    prefs.ballGapX != null &&
    prefs.ballGapY != null
  );
}

/** 读当前偏好;存储不可用 / 内容损坏一律退回默认值,永不抛错。 */
export function readAIBallPrefs(): AIBallPrefs {
  try {
    const raw = localStorage.getItem(AI_BALL_PREFS_KEY);
    if (!raw) return defaultAIBallPrefs();
    return normalizePrefs(JSON.parse(raw));
  } catch {
    return defaultAIBallPrefs();
  }
}

function writeAIBallPrefs(next: AIBallPrefs): void {
  try {
    localStorage.setItem(AI_BALL_PREFS_KEY, JSON.stringify(next));
  } catch {
    /* 存不了只影响下次启动,本次界面仍由调用方按 next 生效 */
  }
}

/** 合并写入并广播给悬浮球模块 / 设置页;返回写入后的完整偏好。 */
export function saveAIBallPrefs(patch: Partial<AIBallPrefs>): AIBallPrefs {
  const next = normalizePrefs({ ...readAIBallPrefs(), ...patch });
  writeAIBallPrefs(next);
  notifyAIBallPrefsChanged(next);
  return next;
}

/** 只还原位置 / 尺寸,保留隐藏状态(悬浮球设置里的「恢复默认位置与大小」)。 */
export function resetAIBallLayout(): AIBallPrefs {
  const current = readAIBallPrefs();
  const next = defaultAIBallPrefs();
  next.hidden = current.hidden;
  writeAIBallPrefs(next);
  notifyAIBallPrefsChanged(next);
  return next;
}

/** 全部恢复默认(应用设置页的「恢复全部设置」会把隐藏的悬浮球重新显示出来)。 */
export function resetAIBallPrefs(): AIBallPrefs {
  const next = defaultAIBallPrefs();
  writeAIBallPrefs(next);
  notifyAIBallPrefsChanged(next);
  return next;
}

function notifyAIBallPrefsChanged(prefs: AIBallPrefs): void {
  try {
    window.dispatchEvent(new CustomEvent<AIBallPrefs>(AI_BALL_PREFS_EVENT, { detail: prefs }));
  } catch {
    /* 自定义事件不可用时,下一次读盘仍能拿到新值 */
  }
}
