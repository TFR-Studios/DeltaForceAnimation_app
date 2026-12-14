/* ============================================================================
 * 触屏滑杆防误触(src/touch-guard.ts)
 * ---------------------------------------------------------------------------
 * 现象:手机上滑动编辑区(右侧面板 / 检查器)时,手指常常先落在不透明度滑杆上。
 * 原生 <input type=range> 在**按下那一刻**就把滑块挪到手指位置 —— 于是"想滚页面"
 * 变成了"改了一个值",而且没有撤销,用户只能再拖回去。
 *
 * 根因(实测出来的,别再"优化"回去):Chromium 的 range 输入框是在 **touchstart 的默认动作**
 * 里把滑块挪到手指下的 —— 不是 pointerdown、也不是兼容 mouse 事件。所以:
 *   · stopPropagation 拦不住它(默认动作跟传播是两回事);
 *   · preventDefault(touchstart) 能拦住,但会把整块面板的滚动一起掐掉,不划算。
 * 真正的解法是让滑杆收不到触摸:触屏下它 pointer-events:none(见 style.css)。
 * 于是手指按在滑杆上滚页面 = 页面照常滚,一步都没改值;要调值就走本模块的横向拖动。
 *
 * 判定规则(只接管触屏 / 触控笔;鼠标与键盘照旧走原生行为):
 *  1) pointerdown 在捕获阶段先做命中判定(命中元素往上找几层、比对矩形,因为滑杆
 *     pointer-events:none,ev.target 拿到的是外面那层 label / 行容器),
 *     命中才接管并 stopPropagation —— 行容器上的其它点按不受影响。
 *  2) 手指先动起来,再判意图:
 *     · 横向位移 ≥ 6px 且明显大于纵向 → 认定要调滑杆,从这里开始由本模块把 x 映射成值;
 *     · 纵向位移 ≥ 8px 且大于横向 → 认定要滚页面,整次手势作废,滑杆一个字节都不改。
 *  3) 轻点不生效:抬手前没出现横向拖动就一律不改值。误触最常见的形态正是
 *     "手指落下 → 抬起"(滚到一半按停、点空白),而原生行为会在这里改一次值。
 *  4) 拖动中给滑杆加 .is-touch-drag(样式在 style.css):滑块放大 + 交互色光晕,
 *     和桌面端 :active 是同一套反馈 —— 手指底下有反应,才知道现在动的是它。
 *
 * 值的变化通过派发冒泡的 input / change 事件交回原有处理函数(各面板自己绑的),
 * 本模块不碰任何业务状态 —— 滑杆该改什么还是它原来的事。
 * ========================================================================== */

/** 横向位移达到多少像素才算"在调滑杆":比手指抖动大一点,又远小于一格的行程 */
const ACTIVATE_DX = 6;
/** 纵向位移超过这个值判为"滚页面";同时要求横向没有明显更大 */
const REJECT_DY = 8;
/** 原生滑块宽度(见 style.css 的 ::-webkit-slider-thumb):轨道两端各让出半个滑块 */
const THUMB_W = 13;

type Gesture = {
  el: HTMLInputElement;
  id: number;
  x0: number;
  y0: number;
  /** 上一次写进滑杆的值:同一个值不重复派发 input(避免无意义的重绘) */
  lastValue: string;
  active: boolean;
  /** 已判定为滚页面:本次手势不再碰滑杆 */
  dead: boolean;
  /** 鼠标起手(只在"触屏主设备 + 外接鼠标"这种滑杆被 CSS 关掉命中的情况下会走到) */
  mouse: boolean;
};

let gesture: Gesture | null = null;
let installed = false;

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

function numOr(v: string, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** 屏幕坐标 → 滑杆值(按 min / max / step 量化,和原生一样对齐到步进) */
function valueFromX(el: HTMLInputElement, clientX: number): number {
  const rect = el.getBoundingClientRect();
  const min = numOr(el.min, 0);
  const max = numOr(el.max, 100);
  const step = numOr(el.step, 1);
  const usable = Math.max(1, rect.width - THUMB_W);
  const ratio = clamp((clientX - rect.left - THUMB_W / 2) / usable, 0, 1);
  let v = min + ratio * (max - min);
  if (step > 0) v = min + Math.round((v - min) / step) * step;
  return Math.round(clamp(v, min, max) * 1000) / 1000;
}

function emit(el: HTMLInputElement, type: 'input' | 'change'): void {
  /* 冒泡:各面板把监听绑在滑杆自身或容器上,两种写法都能收到 */
  el.dispatchEvent(new Event(type, { bubbles: true }));
}

function applyValue(g: Gesture, clientX: number): void {
  const next = String(valueFromX(g.el, clientX));
  if (next === g.lastValue) return;
  g.lastValue = next;
  g.el.value = next;
  emit(g.el, 'input');
}

/** 只认原生 range 输入;其它控件不归这里管 */
function isRange(el: Element | null): el is HTMLInputElement {
  return !!el && el instanceof HTMLInputElement && el.type === 'range';
}

/**
 * 触点落在哪根滑杆上。
 * 为什么不能直接看 ev.target:触屏上滑杆是 pointer-events:none(见 style.css 的
 * @media (pointer: coarse)),所以触摸压根不会命中它 —— 命中元素是外面那层 label / 行容器。
 * 这也正是防误触成立的原因:原生滑杆是靠**touchstart 的默认动作**改值的
 * (Chromium 的 RangeInputType 在 touchstart 里就把滑块挪到手指下),stopPropagation
 * 拦不住默认动作,preventDefault 又会把整块面板的滚动一起掐掉;
 * 干脆让它收不到触摸,滚动照常还给页面,横向拖动由本模块自己映射成值。
 * 从命中元素往上找几层,在这几层里挑"矩形含触点"的那根(range 的盒子就是它的命中区)。
 */
function rangeAtPoint(target: EventTarget | null, x: number, y: number): HTMLInputElement | null {
  let node: Element | null = target instanceof Element ? target : null;
  for (let depth = 0; node && depth < 4; depth++, node = node.parentElement) {
    const list = node.querySelectorAll<HTMLInputElement>('input[type="range"]');
    if (!list.length) continue;
    for (let i = 0; i < list.length; i++) {
      const el = list[i];
      if (el.disabled || el.offsetParent === null) continue;
      const b = el.getBoundingClientRect();
      if (!b.width || !b.height) continue;
      /* 上下各放 4px:滑杆本体只有 22px 高,手指的落点本来就带误差 */
      if (x >= b.left - 4 && x <= b.right + 4 && y >= b.top - 4 && y <= b.bottom + 4) return el;
    }
    /* 最近的那层容器里有滑杆却没命中 = 这一下不是冲滑杆来的,不用再往上爬 */
    break;
  }
  return null;
}

function onPointerDown(ev: PointerEvent): void {
  const direct = (ev.target as Element | null)?.closest?.('input[type="range"]') ?? null;
  const el = isRange(direct) && !direct.disabled ? direct : rangeAtPoint(ev.target, ev.clientX, ev.clientY);
  if (!el) return;
  const mouse = ev.pointerType === 'mouse';
  /* 普通桌面:滑杆命中正常(pointer-events:auto),鼠标一律交回原生 —— 点轨道跳值、拖滑块的手感不动。
   * 只有"触屏主设备 + 外接鼠标"(primary 是 coarse → 滑杆被 CSS 关掉命中)这一种才会往下走:
   * 那时原生收不到事件,不接管就等于滑杆对鼠标彻底失灵。 */
  if (mouse && getComputedStyle(el).pointerEvents !== 'none') return;
  /* 先挡住:哪怕这次手势最后判成滚页面,按下那一下也不能让原生滑杆改值。
   * stopPropagation 不阻断默认滚动,面板照常滑。 */
  ev.stopPropagation();
  if (gesture) return;                  // 多指:第二根手指不另起一次手势
  if (!ev.isPrimary) return;
  gesture = {
    el,
    id: ev.pointerId,
    x0: ev.clientX,
    y0: ev.clientY,
    lastValue: el.value,
    active: false,
    dead: false,
    mouse,
  };
  document.addEventListener('pointermove', onPointerMove, true);
  document.addEventListener('pointerup', onPointerUp, true);
  document.addEventListener('pointercancel', onPointerUp, true);
}

function onPointerMove(ev: PointerEvent): void {
  const g = gesture;
  if (!g || ev.pointerId !== g.id || g.dead) return;
  const dx = ev.clientX - g.x0;
  const dy = ev.clientY - g.y0;
  if (!g.active) {
    /* 纵向先行 = 用户要滚页面:作废整次手势,任何方向都不再动滑杆 */
    if (Math.abs(dy) >= REJECT_DY && Math.abs(dy) > Math.abs(dx)) {
      g.dead = true;
      return;
    }
    /* 横向明显占优才接管:斜着划(角度 < 约 45°)仍按滚动处理,免得"滑页面顺手改了值" */
    if (Math.abs(dx) < ACTIVATE_DX || Math.abs(dx) <= Math.abs(dy)) return;
    g.active = true;
    g.el.classList.add('is-touch-drag');
    applyValue(g, ev.clientX);
    return;
  }
  ev.stopPropagation();
  applyValue(g, ev.clientX);
}

function onPointerUp(ev: PointerEvent): void {
  const g = gesture;
  if (!g || ev.pointerId !== g.id) return;
  gesture = null;
  document.removeEventListener('pointermove', onPointerMove, true);
  document.removeEventListener('pointerup', onPointerUp, true);
  document.removeEventListener('pointercancel', onPointerUp, true);
  g.el.classList.remove('is-touch-drag');
  if (ev.type !== 'pointerup') return;
  /* 只有真正拖过才补 change(输入框失焦式的收尾提交);轻点 / 滚动都不留下痕迹。
   * 例外是鼠标:原生就是"点轨道直接跳值",这里照办,免得外接鼠标时手感退化。 */
  if (g.active) {
    emit(g.el, 'change');
  } else if (g.mouse && !g.dead && Math.abs(ev.clientX - g.x0) < ACTIVATE_DX) {
    applyValue(g, ev.clientX);
    emit(g.el, 'change');
  }
}

/**
 * 滑杆本体在触屏上是 pointer-events:none,触摸落在它的宿主(label / 行容器)上。
 * 宿主必须自己声明 touch-action:pan-y,否则浏览器会把"横向拖动"当成横向滚页,
 * 走到第 4 个 pointermove 就发 pointercancel,值卡在中途(实测:拖 40px 只走了 20px)。
 * 滑杆是动态重建的(图层列表整段重画),所以用 MutationObserver 去补,而不是写死 CSS 选择器 ——
 * 写选择器就得跟着改三个编辑器的十几种行结构,漏一个就退化成"拖一半断掉"。
 */
function paintHost(el: HTMLInputElement): void {
  const host = el.parentElement;
  if (!host || host.dataset.tgHost === '1') return;
  host.dataset.tgHost = '1';
  host.style.touchAction = 'pan-y';
}

/** 全量补一遍宿主(几十根滑杆,一次 querySelectorAll + 少量样式写入) */
function paintAllHosts(): void {
  const list = document.querySelectorAll<HTMLInputElement>('input[type="range"]');
  for (let i = 0; i < list.length; i++) paintHost(list[i]);
}

let paintTimer = 0;
function schedulePaint(): void {
  if (paintTimer) return;
  paintTimer = window.setTimeout(() => {
    paintTimer = 0;
    paintAllHosts();
  }, 120);
}

/**
 * 装上触屏滑杆防误触。可以重复调用(第二次直接返回);
 * 生效范围是整个文档,所以懒加载的页面(图片编辑器)创建的滑杆同样受保护。
 */
export function installRangeTouchGuard(): void {
  if (installed) return;
  installed = true;
  document.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
  paintAllHosts();
  /* 只排一次补扫(120ms 防抖):DOM 变更是高频的(图层列表、lottie 建树),
   * 回调里只做"置一个定时器"这一件事。 */
  try {
    new MutationObserver(schedulePaint).observe(document.documentElement, { childList: true, subtree: true });
  } catch {
    /* 极旧内核没有 MutationObserver:那只影响后建出来的滑杆,不影响已有面板 */
  }
}
