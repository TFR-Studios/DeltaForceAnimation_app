/* ============================================================================
 * 桌面窗口边框(src/window-frame.ts)
 *
 * 只负责「窗口边框」这一层,不碰任何内容布局。Windows 桌面端跑的是无边框窗口
 * (electron/main.cjs 的 WINDOW_CHROME),系统标题栏因此不存在,本模块补上两件事:
 *
 *   1) 右上角三枚窗口控件(最小化 / 最大化-还原 / 关闭,46×32),position:fixed 的独立浮层
 *      —— 它们不参与 .topbar 的 flex 排布,所以"加边框"不会让顶栏里的任何东西挪位;
 *      顶栏为它们让出的宽度写在 window-frame.css 的 --wf-reserve 里(只改 .topbar 的
 *      padding-right),那是这一层唯一会"推"到布局的地方。
 *   2) 顶栏作为窗口拖动区(CSS 的 -webkit-app-region),双击顶栏空白切换最大化。
 *
 * 启用条件(两条同时成立;浏览器 / 手机 / macOS 上是完全的零副作用 —— 连 CSS 都不命中):
 *   · window.dfaeWindow 存在:preload 只在非 macOS 的平台暴露它;
 *   · <html data-ui> 不是 'mobile':手机端是另一套外壳(见 src/mobile.css),
 *     那边没有桌面窗口,也就不该出现窗口按钮。这个属性由 mobile.ts 在启动时写,可能
 *     晚于本模块的导入,所以装好之后还挂了一个 MutationObserver —— 它真变成 mobile 时
 *     整套边框就地卸掉(见文件末尾的 teardown)。
 * 启用后写 <html data-window-frame="on">,window-frame.css 的每条规则都挂在这个属性下。
 *
 * 为什么控件是原生 <button> 而不是 <fluent-button>:它们属于窗口 chrome(和系统标题栏
 * 同一层级),不是产品里的表单控件,不该吃 Fluent 的 min-width:96px 与配色;
 * DESIGN_SPEC 也允许"运行期由 JS 生成的控件保持原生元素"。键盘可达性与全站焦点环
 * 照旧(见 window-frame.css 的 :focus-visible)。
 * ========================================================================== */

import './window-frame.css';

/** preload 暴露的桌面窗口桥(electron/preload.cjs 的 window.dfaeWindow)。 */
interface DfaeWindowBridge {
  /** 固定 true。 */
  readonly isDesktop: true;
  /** 最小化到任务栏。 */
  minimize(): void;
  /** 最大化 ↔ 还原(当前是哪种状态由主进程判断)。 */
  toggleMaximize(): void;
  /** 关闭窗口。 */
  close(): void;
  /** 当前是否最大化。 */
  isMaximized(): Promise<boolean>;
  /** 最大化状态变化广播;返回取消订阅函数。 */
  onMaximizeChange(handler: (maximized: boolean) => void): () => void;
  /** Windows:按钮由系统覆盖层绘制,页面只保留拖动区与让位,不再自绘三枚按钮。 */
  nativeControls?: boolean;
  /** 把顶栏底色 / 文字色同步给系统覆盖层(只传 #RRGGBB)。 */
  setOverlayStyle?: (style: { color: string; symbolColor: string; height?: number }) => void;
}

declare global {
  interface Window {
    /** 无边框窗口桥:只有桌面端的非 macOS 平台才有(见 preload.cjs)。 */
    dfaeWindow?: DfaeWindowBridge;
  }
}

/* ---------- 图标 ----------
 * 10×10 网格、圆头描边,与顶栏其它图标(.bi,14px 填充式)刻意分开:窗口按钮是 chrome,
 * 太粗或太大会抢内容;也是唯一允许"看起来像系统控件"的地方。
 * 图标只换 path,不重排 DOM —— 最大化/还原的两枚图标叠在同一个按钮里,由 CSS 按
 * .wf-bar[data-maximized] 决定显示哪一枚(见 window-frame.css)。 */
const ICON_MINIMIZE = '<svg class="wf-ico wf-ico-min" viewBox="0 0 10 10" aria-hidden="true" focusable="false"><path d="M1.5 5.5h7"/></svg>';
const ICON_MAXIMIZE = '<svg class="wf-ico wf-ico-max" viewBox="0 0 10 10" aria-hidden="true" focusable="false"><rect x="1.6" y="1.6" width="6.8" height="6.8" rx="0.8"/></svg>';
const ICON_RESTORE = '<svg class="wf-ico wf-ico-restore" viewBox="0 0 10 10" aria-hidden="true" focusable="false"><rect x="1.2" y="3.4" width="5.4" height="5.4" rx="0.8"/><path d="M3.6 3.4V1.6a.4.4 0 0 1 .4-.4h4.4a.4.4 0 0 1 .4.4v4.4a.4.4 0 0 1-.4.4H7.6"/></svg>';
const ICON_CLOSE = '<svg class="wf-ico wf-ico-close" viewBox="0 0 10 10" aria-hidden="true" focusable="false"><path d="M1.9 1.9 8.1 8.1M8.1 1.9 1.9 8.1"/></svg>';

/** 顶栏里"不是拖动区"的东西:命中它们时,双击交给它们自己,不做最大化切换。
 *  与 window-frame.css 的 no-drag 名单保持一致(两份名单是同一条意图的两个用处:
 *  一份给 Chromium 的命中测试,一份给这里的 dblclick 判断)。 */
const INTERACTIVE_SELECTOR = [
  'button', 'a', 'input', 'select', 'textarea', 'label',
  'fluent-button', 'fluent-switch', 'fluent-checkbox', 'fluent-select', 'fluent-dropdown', 'fluent-text-field',
  '[role="button"]', '[contenteditable="true"]',
  /* 顶栏里的整组可交互区域(它们内部有按钮,双击空白处也不该切换窗口状态) */
  '.anim-switch', '.theme-switch', '.dw-open',
  /* 制作声明是纯展示,但它靠 title 提示解释自己 —— 双击它也不该动窗口 */
  '.craft-note',
].join(',');

/** 双击后等多久再问主进程状态:Windows 会自己把「拖动区双击」当标题栏双击处理一遍。 */
const DOUBLE_CLICK_SETTLE_MS = 90;

let initialized = false;
let teardown: (() => void) | null = null;

/** 取桥;不存在或不是桌面壳时返回 null。 */
function getBridge(): DfaeWindowBridge | null {
  const bridge = window.dfaeWindow;
  if (!bridge || bridge.isDesktop !== true) return null;
  if (typeof bridge.minimize !== 'function' || typeof bridge.close !== 'function') return null;
  return bridge;
}

/** macOS 桌面壳:preload 在 darwin 上刻意不暴露 dfaeWindow(系统红绿灯自己画),
 *  但 dfaeDesktop 始终在,且带 platform。用它区分"桌面壳里的 Mac"与"浏览器"。 */
function isMacDesktop(): boolean {
  const d = (window as any).dfaeDesktop;
  return !!(d && d.isDesktop === true && d.platform === 'darwin');
}

/** 建一枚窗口按钮。文案同时进 aria-label 与 title:图标本身对读屏没有意义。 */
function makeButton(cls: string, label: string, icon: string): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'wf-btn ' + cls;
  btn.setAttribute('aria-label', label);
  btn.title = label;
  btn.innerHTML = icon;
  return btn;
}

/** 双击落点是不是"顶栏空白"(不是任何一个可交互控件)。 */
function isDragSurface(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return !target.closest(INTERACTIVE_SELECTOR);
}

/**
 * 装上窗口边框。幂等:重复调用(热更新、lead 重复接线)只会有一个实例。
 * 浏览器 / 手机 / macOS 上直接返回,什么都不建、什么都不改。
 */
export function initWindowFrame(): void {
  if (initialized) return;
  const bridge = getBridge();
  if (!bridge) {
    /* macOS 没有 dfaeWindow(红绿灯由系统画),但仍需要顶栏拖动区与红绿灯让位。 */
    if (isMacDesktop()) initMacFrame();
    return;                                                          // 浏览器:没有桌面窗口
  }
  if (document.documentElement.dataset.ui === 'mobile') return;      // 手机端另一套外壳
  if (!document.body) return;

  initialized = true;
  /* 先写标记再建元素:window-frame.css 的规则全部挂在 [data-window-frame='on'] 上,
   * 这样第一帧就是"拖动区 + 让位宽度"已经成立的样子,不会先闪一下旧布局。 */
  document.documentElement.dataset.windowFrame = 'on';
  if (bridge.nativeControls === true) document.documentElement.dataset.windowNativeControls = 'on';

  /* 热更新会重新执行本模块:先把上一轮留下的节点摘掉,否则会叠出第二排按钮。 */
  document.querySelectorAll('.wf-bar, .wf-topstrip, .wf-slot, .wf-drag').forEach((el) => el.remove());

  const bar = document.createElement('div');
  bar.className = 'wf-bar';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', '窗口控制');
  bar.dataset.maximized = 'false';

  const btnMin = makeButton('wf-btn-min', '最小化', ICON_MINIMIZE);
  const btnMax = makeButton('wf-btn-max', '最大化', ICON_MAXIMIZE + ICON_RESTORE);
  const btnClose = makeButton('wf-btn-close', '关闭', ICON_CLOSE);
  bar.append(btnMin, btnMax, btnClose);

  /* 顶边拉伸补偿:拖动区会盖住窗口最上面几像素,而 Windows 的顶部拉伸热区正好在那里。
   * 这条 5px 高的透明带是 no-drag 的,把顶边的原生拉伸热区还回来(见 window-frame.css)。 */
  const topStrip = document.createElement('div');
  topStrip.className = 'wf-topstrip';
  topStrip.setAttribute('aria-hidden', 'true');

  /* 拖动层:一条"只铺到窗口控件左边为止"的独立元素。
   * 为什么不再给整条 .topbar 设 drag:
   *   Chromium 的拖动区是"drag 减去 no-drag"的区域计算,但它对"fixed 定位的覆盖层"
   *   是否参与减法并不稳定 —— 在部分 Windows 环境下,按钮虽然画在右上角、DOM 命中测试也指向它,
   *   真实鼠标仍被当成 HTCAPTION(表现就是 hover 没有、click 不进来)。
   *   与其赌减法,不如让拖动区**根本不覆盖按钮**:拖动层 right 让出 --wf-reserve,
   *   窗口按钮整块落在拖动矩形之外,点它永远是客户区事件。
   *   顶栏里的空白与品牌区仍然可拖(拖动层在它们下面、z-index:0)。 */
  const dragBar = document.createElement('div');
  dragBar.className = 'wf-drag';
  dragBar.setAttribute('aria-hidden', 'true');

  const header = document.querySelector<HTMLElement>('.topbar');
  const nativeControls = bridge.nativeControls === true;
  if (header) header.prepend(dragBar);
  if (nativeControls) {
    /* 系统覆盖层负责绘制与命中窗口按钮:自绘的 bar 只保留状态机(最大化广播、
     * aria 文案),DOM 上隐藏,避免和系统按钮并排出现两套。 */
    bar.hidden = true;
    bar.style.display = 'none';
    document.body.append(bar);
  } else if (header) {
    header.append(bar);
  } else {
    document.body.append(bar);
  }
  /* 顶边拉伸补偿条仍然挂在 body:它是 no-drag 的,不需要在拖动区内部。 */
  document.body.prepend(topStrip);

  /* 第二道保险:在窗口控件的整块占位上再放一个 no-drag 的空层。
   * Chromium 的拖动区是"drag 减去 no-drag"的并集计算:即使某个版本对"非后代 no-drag"
   * 的处理不同,这一块也会被明确从 HTCAPTION 里挖掉。它 pointer-events:none,
   * 不挡按钮,也不参与任何交互。 */
  const noDragSlot = document.createElement('div');
  noDragSlot.className = 'wf-slot';
  noDragSlot.setAttribute('aria-hidden', 'true');
  document.body.append(noDragSlot);

  /* ---------- 最大化状态 ----------
   * 图标由 CSS 按 bar[data-maximized] 切换,这里只负责语义标签:读屏与 tooltip
   * 必须跟着变,否则键盘用户会听到"最大化"却按出还原。 */
  let maximized = false;
  const setMaximized = (next: boolean): void => {
    maximized = next;
    bar.dataset.maximized = next ? 'true' : 'false';
    const label = next ? '还原' : '最大化';
    btnMax.setAttribute('aria-label', label);
    btnMax.title = label;
  };

  btnMin.addEventListener('click', () => bridge.minimize());
  btnMax.addEventListener('click', () => bridge.toggleMaximize());
  btnClose.addEventListener('click', () => bridge.close());

  /* 系统覆盖层的配色跟着主题走:顶栏底色取实际计算值,符号色取 --text。
   * 只在支持覆盖层的平台调用;失败不影响按钮(Windows 会保留默认配色)。 */
  let themeObserver: MutationObserver | undefined;
  const syncOverlayStyle = (): void => {
    if (bridge.nativeControls !== true || typeof bridge.setOverlayStyle !== 'function') return;
    const barEl = document.querySelector<HTMLElement>('.topbar');
    const background = barEl ? getComputedStyle(barEl).backgroundColor : '';
    const text = getComputedStyle(document.documentElement).getPropertyValue('--text').trim();
    const color = cssColorToHex(background, '#2b2b2e');
    const symbolColor = cssColorToHex(text, '#f2f2f4');
    /* 覆盖层高度跟顶栏一致:Windows 在覆盖层里垂直居中画按钮,
     * 52px 的顶栏配 32px 的覆盖层会让按钮看起来偏高(与主题开关不在一条中轴)。 */
    const h = barEl ? Math.round(barEl.getBoundingClientRect().height) : 52;
    const height = Math.max(24, Math.min(64, h || 52));
    try { bridge.setOverlayStyle({ color, symbolColor, height }); } catch { /* 忽略 */ }
  };
  if (bridge.nativeControls === true) {
    syncOverlayStyle();
    /* 字体 swap / 断点切换会改顶栏高度:覆盖层跟着重算,按钮才不会与顶栏错位 */
    window.addEventListener('resize', syncOverlayStyle);
    themeObserver = new MutationObserver(syncOverlayStyle);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }

  const offMaximize = bridge.onMaximizeChange(setMaximized);
  /* 初始状态问一次:恢复上次"最大化"发生在窗口 ready-to-show,那一刻页面可能还没订广播。 */
  try {
    void bridge.isMaximized().then(setMaximized, () => { /* 通道异常:保持默认(未最大化) */ });
  } catch { /* 旧版本主进程没有这个通道,同上 */ }

  /* ---------- 双击顶栏空白 = 最大化/还原 ---------- */
  const onTopbarDoubleClick = (ev: MouseEvent): void => {
    if (ev.button !== 0) return;
    if (!isDragSurface(ev.target)) return;
    const before = maximized;
    /* Windows 上 Chromium 自己就把「拖动区双击」当标题栏双击(HTCAPTION)处理过了,
     * 这时再 toggle 一次等于什么都没发生。所以不能立刻切换:先等一个极短的窗口,
     * 再问主进程"现在是不是最大化"—— 状态变了说明原生已经做过,我们什么都不做;
     * 没变(比如这个平台不处理拖动区双击)才由我们补上。 */
    window.setTimeout(() => {
      let pending: Promise<boolean>;
      try {
        pending = bridge.isMaximized();
      } catch {
        return;
      }
      void pending.then((now) => {
        if (now === before) bridge.toggleMaximize();
      }).catch(() => { /* 拿不到状态就不动窗口 */ });
    }, DOUBLE_CLICK_SETTLE_MS);
  };
  if (header) header.addEventListener('dblclick', onTopbarDoubleClick);

  /* 手机端判定(<html data-ui="mobile">)由 src/mobile.ts 在启动时写,可能晚于本模块的导入:
   * 导入顺序不等于"谁先写完属性"。真到了那一刻就把整套边框卸掉 —— 手机外壳里没有桌面
   * 窗口,留着拖动区与让位宽度只会把两套版式叠在一起。 */
  const uiObserver = new MutationObserver(() => {
    if (document.documentElement.dataset.ui === 'mobile') teardown?.();
  });
  uiObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ui'] });

  teardown = () => {
    uiObserver.disconnect();
    themeObserver?.disconnect();
    window.removeEventListener('resize', syncOverlayStyle);
    offMaximize();
    if (header) header.removeEventListener('dblclick', onTopbarDoubleClick);
    bar.remove();
    topStrip.remove();
    noDragSlot.remove();
    dragBar.remove();
    delete document.documentElement.dataset.windowFrame;
    delete document.documentElement.dataset.windowNativeControls;
    initialized = false;
  };
}

/**
 * macOS 桌面窗口适配(hiddenInset,见 electron/main.cjs 的 WINDOW_CHROME)。
 *
 * 这一支只做两件事,和 Windows 的自绘按钮体系完全分开:
 *   1) 顶栏左侧让出红绿灯的宽度 —— macOS 把红绿灯画在内容区左上角,不让位就会压住
 *      .brand 的 logo(用户报的"logo 和红绿灯重叠");
 *   2) 顶栏空白区作为拖动区 —— hiddenInset 下顶栏不属于系统标题栏,不设 drag 就拖不动窗口。
 * 红绿灯由系统绘制与命中,这里不画任何按钮、不接管任何窗口动作;因此不需要 dfaeWindow 桥。
 * 浏览器 / 手机不命中:浏览器没有 dfaeDesktop 桥,手机在这一支同样早退(另见 Windows 分支的
 * MutationObserver —— 这里也挂一个,确保运行期切成 mobile 时整套让位就地卸掉)。
 */
function initMacFrame(): void {
  if (initialized) return;
  if (document.documentElement.dataset.ui === 'mobile') return;
  if (!document.body) return;

  initialized = true;
  document.documentElement.dataset.windowFrame = 'on';   // 复用窗框层的拖动区/no-drag 规则
  document.documentElement.dataset.macFrame = 'on';       // macOS 专属:左侧红绿灯让位(样式见 CSS)

  /* 拖动层:铺在顶栏里、在内容之下。红绿灯那 78px 不铺(交给系统命中),
   * 其余空白可拖;顶栏里的按钮/开关由 CSS 的 no-drag 名单保住点击。 */
  const dragBar = document.createElement('div');
  dragBar.className = 'wf-drag';
  dragBar.setAttribute('aria-hidden', 'true');
  const header = document.querySelector<HTMLElement>('.topbar');
  if (header) header.prepend(dragBar);

  const uiObserver = new MutationObserver(() => {
    if (document.documentElement.dataset.ui === 'mobile') teardown?.();
  });
  uiObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ui'] });

  teardown = () => {
    uiObserver.disconnect();
    dragBar.remove();
    delete document.documentElement.dataset.windowFrame;
    delete document.documentElement.dataset.macFrame;
    initialized = false;
  };
}

/** CSS 颜色 → #rrggbb(系统覆盖层只认十六进制)。解析失败用兜底值。 */
function cssColorToHex(value: string, fallback: string): string {
  const v = (value || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(v)) return v.toLowerCase();
  const m = v.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (!m) return fallback;
  const hex = (n: string): string => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0');
  return '#' + hex(m[1]) + hex(m[2]) + hex(m[3]);
}

/** 卸掉窗口边框(测试 / 热更新用)。生产路径不会调用。 */
export function teardownWindowFrame(): void {
  teardown?.();
  teardown = null;
}

/* 导入即启用:<script type="module"> 是 defer 的,执行到这里 DOM 已经解析完(顶栏存在)。
 * 仍然保留 readyState 判断,是为了有人在 document.head 里插脚本时不至于拿到空 body。 */
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initWindowFrame, { once: true });
} else {
  initWindowFrame();
}
