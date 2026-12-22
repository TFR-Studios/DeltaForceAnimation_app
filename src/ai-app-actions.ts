/* ============================================================================
 * AI 软件动作桥(src/ai-app-actions.ts)
 * ---------------------------------------------------------------------------
 * 主进程只负责校验意图与转发；真正的页面切换、播放与素材预览都在渲染进程，
 * 因此动作结果必须等实际页面处理完再回 ACK，不能把「已派发」当成「已完成」。
 * 页面模块懒加载时，等待其注册对应 handler，避免固定 setTimeout 的竞态。
 * ========================================================================== */

export type AIAppActionName =
  | 'navigate'
  | 'preview_audio'
  | 'preview_image'
  | 'play_pause'
  | 'switch_animation'
  | 'set_theme'
  | 'list_animations';

export type AIAnimationSummary = {
  key: string;
  label: string;
  no?: number;
  active?: boolean;
};

export type AIAppActionPayload = {
  action: AIAppActionName;
  requestId?: string;
  page?: string;
  id?: string;
  play?: boolean;
  key?: string;
  theme?: 'light' | 'dark';
};

export type AIAppActionResult = {
  ok: boolean;
  message: string;
  page?: string;
  id?: string;
  animation?: string;
  theme?: string;
  playing?: boolean;
  animations?: AIAnimationSummary[];
};

export const AI_APP_ACTION_EVENT = 'dfae:ai-app-action';
export const AI_APP_ACTION_RESULT_EVENT = 'dfae:ai-app-action-result';
export const AI_APP_LINK_EVENT = 'dfae:ai-open-link';

export type AIAppLinkDetail = {
  kind: 'audio' | 'image' | 'page';
  id: string;
  play?: boolean;
};

type ActionHandler = (payload: AIAppActionPayload) => Promise<AIAppActionResult> | AIAppActionResult;
type LinkHandler = (detail: AIAppLinkDetail) => Promise<AIAppActionResult> | AIAppActionResult;
const actionHandlers = new Map<AIAppActionName, ActionHandler>();
const linkHandlers = new Map<AIAppLinkDetail['kind'], LinkHandler>();
/* 页面模块是懒加载的:首次打开(尤其开发模式)可能要几秒才能注册 handler,
 * 等待窗口放宽到 8 秒,主进程侧的 IPC 超时是 30 秒,留足余量。 */
const HANDLER_WAIT_MS = 8000;
const HANDLER_POLL_MS = 40;

/** 应用内允许被 AI 链接 / navigate 动作打开的页面 id(与主进程白名单保持一致)。 */
export const AI_APP_PAGE_IDS: readonly string[] = ['home', 'editor', 'image', 'audio', 'icons', 'logs', 'downloads', 'settings'];

function waitForHandler<T>(get: () => T | undefined): Promise<T | null> {
  const found = get();
  if (found) return Promise.resolve(found);
  return new Promise((resolve) => {
    const started = Date.now();
    const timer = window.setInterval(() => {
      const hit = get();
      if (hit || Date.now() - started >= HANDLER_WAIT_MS) {
        window.clearInterval(timer);
        resolve(hit || null);
      }
    }, HANDLER_POLL_MS);
  });
}

export function onAIAppAction(action: AIAppActionName, handler: ActionHandler): () => void {
  actionHandlers.set(action, handler);
  return () => { if (actionHandlers.get(action) === handler) actionHandlers.delete(action); };
}

export function onAIAppLink(kind: AIAppLinkDetail['kind'], handler: LinkHandler): () => void {
  linkHandlers.set(kind, handler);
  return () => { if (linkHandlers.get(kind) === handler) linkHandlers.delete(kind); };
}

function normalizeResult(result: unknown): AIAppActionResult {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    return { ok: false, message: '软件动作没有返回有效结果' };
  }
  const r = result as Partial<AIAppActionResult>;
  const normalized: AIAppActionResult = {
    ok: r.ok === true,
    message: typeof r.message === 'string' && r.message ? r.message.slice(0, 500) : (r.ok === true ? '操作完成' : '操作未完成'),
    page: typeof r.page === 'string' ? r.page.slice(0, 80) : undefined,
    id: typeof r.id === 'string' ? r.id.slice(0, 512) : undefined,
    animation: typeof r.animation === 'string' ? r.animation.slice(0, 80) : undefined,
    theme: typeof r.theme === 'string' ? r.theme.slice(0, 20) : undefined,
    playing: typeof r.playing === 'boolean' ? r.playing : undefined,
  };
  if (Array.isArray(r.animations)) {
    normalized.animations = r.animations
      .filter((item): item is AIAnimationSummary => !!item && typeof item === 'object')
      .slice(0, 50)
      .map((item) => {
        const summary: AIAnimationSummary = {
          key: typeof item.key === 'string' ? item.key.slice(0, 80) : '',
          label: typeof item.label === 'string' ? item.label.slice(0, 80) : '',
        };
        if (typeof item.no === 'number' && Number.isFinite(item.no)) summary.no = item.no;
        if (item.active === true) summary.active = true;
        return summary;
      })
      .filter((item) => item.key.length > 0);
  }
  return normalized;
}

async function dispatchAIAppAction(payload: AIAppActionPayload): Promise<AIAppActionResult> {
  if (!payload || typeof payload.action !== 'string') return { ok: false, message: '缺少软件动作' };
  const handler = await waitForHandler(() => actionHandlers.get(payload.action));
  if (!handler) return { ok: false, message: '软件暂不支持这个动作，或页面尚未就绪' };
  try { return normalizeResult(await handler(payload)); }
  catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) }; }
}

/** 打开深链接并等待对应页面完成任务；页面模块懒加载也能等到它注册。 */
export async function openAIAppLinkTarget(detail: AIAppLinkDetail): Promise<AIAppActionResult> {
  if (!detail || !detail.id) return { ok: false, message: '缺少目标 id' };
  const handler = await waitForHandler(() => linkHandlers.get(detail.kind));
  if (!handler) {
    if (detail.kind === 'audio' || detail.kind === 'image') return { ok: false, message: '当前构建没有对应的素材页面' };
    return { ok: false, message: '页面尚未加载，请稍后重试' };
  }
  try { return normalizeResult(await handler(detail)); }
  catch (error) { return { ok: false, message: error instanceof Error ? error.message : String(error) }; }
}

/* 只解析本应用生成的 dfae:// 链接，拒绝把任意 id 当成路由或脚本输入。
 * 页面类链接的 id 必须是真实页面，未知页面不生成可点击锚点（避免死链接）。 */
export function parseAIAppLink(raw: string): AIAppLinkDetail | null {
  /* 不能用 new URL() 取 hostname:Electron 的 Chromium 126 对非特殊协议 dfae:// 会把
   * 整段 '//page/settings' 当成 pathname、hostname 留空,导致应用里所有链接都解析失败。
   * 这里直接按固定语法解析:dfae://<audio|image|page>/<单个 id>,不接受查询串 / 锚点 / 账号。 */
  const text = String(raw == null ? '' : raw).trim();
  const m = /^dfae:\/\/(audio|image|page)\/([^?#\s]+?)\/?$/i.exec(text);
  if (!m) return null;
  const kind = m[1].toLowerCase() as AIAppLinkDetail['kind'];
  const path = m[2];
  if (!path || path.includes('/') || path.includes('\\')) return null;
  let id: string;
  try { id = decodeURIComponent(path); } catch { return null; }
  if (!id || id.length > 512 || /[\u0000-\u001f]/.test(id)) return null;
  if (kind === 'page' && !AI_APP_PAGE_IDS.includes(id)) return null;
  return { kind, id, play: kind === 'audio' };
}

/** 悬浮球与普通链接入口共用此函数，返回结果只用于界面提示。 */
export function openAIAppLink(raw: string): boolean {
  const detail = parseAIAppLink(raw);
  if (!detail) return false;
  window.dispatchEvent(new CustomEvent<AIAppLinkDetail>(AI_APP_LINK_EVENT, { detail }));
  return true;
}

/** 在 boot() 的模块体内调用一次，保持与页面外壳相同的事件协作边界。 */
export function initAIAppActions(): void {
  window.addEventListener(AI_APP_ACTION_EVENT, (event) => {
    const payload = (event as CustomEvent<AIAppActionPayload>).detail;
    if (!payload || typeof payload !== 'object') return;
    void dispatchAIAppAction(payload).then((result) => {
      window.dispatchEvent(new CustomEvent(AI_APP_ACTION_RESULT_EVENT, {
        detail: { requestId: payload.requestId || '', result },
      }));
    });
  });
}
