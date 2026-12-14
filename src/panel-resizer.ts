/* ============================================================================
 * 右栏宽度调节(src/panel-resizer.ts)
 * ---------------------------------------------------------------------------
 * 图片编辑器的两块右栏共用:结算图的 .imged-panel 与干员名片的 .opcard-panel。
 *   · 宽度写在面板自己的 `--imged-panel-w` 上,**不碰 <html>** —— 每帧改 html 的
 *     自定义属性会让整棵文档树(含 Fluent 组件的 shadow 树)重算样式;
 *   · 窄屏媒体查询仍能把它压回 100%:变量只被 `width: var(...)` 读取,
 *     媒体查询里的 `width: 100%` 优先级更高,不会被行内值顶掉;
 *   · 宽度记在 localStorage,两个页签共用一个值 —— 切页签时画布边界不跳;
 *   · 拖动 / 双击复位 / 方向键都由这里接管(pointerdown 的 preventDefault 会吞掉原生 dblclick)。
 * ========================================================================== */

const KEY = 'dfae.image.panelWidth.v1';
const MIN = 300;
const DEF = 340;
const MAX = 560;
/* 两块面板都跟着同一个宽度走(只改了其中一块,切页签画布就会跳一下) */
const PANELS = '.imged-panel, .opcard-panel';

function readStored(): number {
  try {
    const v = Number(window.localStorage.getItem(KEY));
    if (Number.isFinite(v) && v >= MIN) return Math.min(MAX, Math.round(v));
  } catch {
    /* 隐私模式 / 无 storage:用默认值 */
  }
  return DEF;
}

function writeStored(px: number): void {
  try { window.localStorage.setItem(KEY, String(Math.round(px))); } catch { /* ignore */ }
}

/** 上限同时受容器宽度约束:右栏再宽也得给舞台留一半以上。 */
function clampWidth(px: number, panel: HTMLElement): number {
  const host = panel.parentElement;
  const avail = host && host.clientWidth ? host.clientWidth : window.innerWidth;
  const hi = Math.max(MIN, Math.min(MAX, Math.round(avail * 0.46)));
  return Math.max(MIN, Math.min(hi, Math.round(px)));
}

/** 把宽度写到所有已挂载的右栏上(每次切换 / 拖动都走这一个入口)。 */
export function applyPanelWidth(px: number): void {
  const w = Math.round(px);
  for (const el of document.querySelectorAll<HTMLElement>(PANELS)) {
    el.style.setProperty('--imged-panel-w', w + 'px');
  }
}

export function initialPanelWidth(): number {
  return readStored();
}

/** 给面板左边缘那条把手接上拖动 / 双击复位 / 方向键。
 *  handle 必须已经在面板内部(它就是面板自己的 `.imged-resizer`)。 */
export function installPanelResizer(handle: HTMLElement, onResize?: () => void): void {
  const panel = handle.closest<HTMLElement>(PANELS);
  if (!panel) return;
  const notify = (): void => { if (onResize) requestAnimationFrame(onResize); };
  const paint = (px: number): number => {
    const w = clampWidth(px, panel);
    panel.style.setProperty('--imged-panel-w', w + 'px');
    handle.setAttribute('aria-valuenow', String(w));
    return w;
  };
  /* 把当前值同步到别的面板并落盘(只在一次拖动结束时做,不在移动中) */
  const commit = (w: number): void => {
    applyPanelWidth(w);
    writeStored(w);
    notify();
  };

  const syncAria = (w: number): void => {
    handle.setAttribute('aria-valuemin', String(MIN));
    handle.setAttribute('aria-valuemax', String(MAX));
    handle.setAttribute('aria-valuenow', String(w));
  };
  syncAria(readStored());
  /* 上次存的宽度可能比当前窗口允许的更宽(比如从 2560 屏换到 1024 屏):先按容器夹一次 */
  paint(readStored());

  /* 窗口变窄时把面板拉回允许的上限,别把舞台挤没 */
  window.addEventListener('resize', () => {
    const want = Math.round(panel.getBoundingClientRect().width);
    const safe = clampWidth(want, panel);
    if (safe !== want) paint(safe);
  });

  type Drag = { id: number; startX: number; startW: number };
  let drag: Drag | null = null;
  /* 双击复位自己判:pointerdown 上 preventDefault 是为了不让浏览器开始选文字 / 拖拽,
   * 代价是兼容鼠标事件(含 dblclick)被一并吞掉,原生 dblclick 根本不会来。 */
  let lastDownT = 0;
  let lastDownX = 0;
  let lastDownY = 0;
  handle.addEventListener('pointerdown', (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const now = performance.now();
    if (now - lastDownT < 360 && Math.abs(ev.clientX - lastDownX) <= 6 && Math.abs(ev.clientY - lastDownY) <= 6) {
      lastDownT = 0;
      syncAria(DEF);
      commit(clampWidth(DEF, panel));
      return;
    }
    lastDownT = now;
    lastDownX = ev.clientX;
    lastDownY = ev.clientY;
    try { handle.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
    drag = { id: ev.pointerId, startX: ev.clientX, startW: panel.getBoundingClientRect().width };
    handle.classList.add('is-dragging');
  });
  handle.addEventListener('pointermove', (ev: PointerEvent) => {
    if (!drag || ev.pointerId !== drag.id) return;
    ev.preventDefault();
    /* 往左拖 = 变宽:把手在面板左边缘,手指离得越远面板越宽 */
    paint(drag.startW + (drag.startX - ev.clientX));
  });
  const end = (ev: PointerEvent): void => {
    if (!drag || ev.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    handle.classList.remove('is-dragging');
    try { handle.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
    const w = Math.round(panel.getBoundingClientRect().width);
    syncAria(w);
    commit(w);
  };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
  handle.addEventListener('keydown', (ev: KeyboardEvent) => {
    const cur = Math.round(panel.getBoundingClientRect().width);
    let next = cur;
    if (ev.key === 'ArrowLeft') next = cur + 16;
    else if (ev.key === 'ArrowRight') next = cur - 16;
    else if (ev.key === 'Home') next = DEF;
    else return;
    ev.preventDefault();
    const w = paint(next);
    syncAria(w);
    commit(w);
  });
}
