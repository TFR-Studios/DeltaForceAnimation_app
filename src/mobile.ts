/* ============================================================================
 * 移动端(手机 / 平板)外壳与触屏手势
 *
 * 定位:桌面端一个像素都不改。本模块只在判定为触屏设备时才接管界面,
 * 判定不通过时 initMobileUI() 立刻返回,连一个节点都不建。
 *
 * 触屏交互设计(全部在这一层实现,不改 main.ts 的视图模型):
 *   · 单指拖动        平移画布(松手带惯性滑行,快速甩动后不会"急刹")
 *   · 双指捏合        以两指中点为焦点缩放(两指整体移动 = 双指平移)
 *   · 捏合越界        允许短暂越界再回弹,而不是硬顶住(硬顶住会让人以为"卡了")
 *   · 双击            在「适配」与 2.5× 之间切换,围绕双击点缩放
 *   · 长按            复位视图(缩放回 100% + 平移归零)
 *   · 单击            播放 / 暂停
 *
 * 界面改造(样式见 mobile.css):
 *   · 顶栏两行网格 —— 第一行「标志 + 动画选择器 + 主题」,第二行制作声明。
 *     改版前是 flex + 固定高度,窄屏换行后的第二行被裁在盒子外,竖屏看不到动画选择器。
 *   · 播放条只留固定几枚按钮,设置类控件整段搬进面板的「播放与导出」分区 ——
 *     原先横向滚动时手指会按在速度滑杆上,变成拖速度。
 *   · 侧栏变底部可拖拽面板 + 分区芯片;「动画信息」默认折叠(它是只读信息,不是控件)。
 *   · 横屏 / 平板:面板停靠右侧,同一个把手改成拖宽度,双击吸附的规则完全一致。
 *   · 导航轨变**浮动胶囊**:浮在内容之上、可折成一枚 44px 圆形按钮(FAB)。
 *     折叠钮与 FAB 都在本文件里动态创建,状态存 localStorage;桌面端一个节点都不建。
 * ========================================================================== */
import './mobile.css';
/* 偏好只读设置层的导出口(不反向依赖 main.ts / start-screen.ts)。
 * 这里用到的两件事:启动形态读"默认值",设置页拨动时立刻换形态。 */
import { loadSettings, onSettingsChange } from './prefs';

/* ---------- 与 main.ts 的接口 ----------
 * 只传函数与元素,不让 mobile.ts 反向 import main.ts —— 两个入口模块互相 import 会成环,
 * 环里的顶层求值顺序很难保证。 */
export interface MobileHooks {
  /** main.ts 已经算好的"是不是手机/平板"(多信号交叉判定,见 main.ts 的 IS_MOBILE) */
  isMobile: boolean;
  /** 预览舞台(#stage),手势的命中范围就是它 */
  stage: HTMLElement;
  /** 面板(.side-panel),移动端把它变成底部可拖拽面板 / 右侧停靠栏 */
  panel: HTMLElement;
  /** 主区容器(.layout),吸附档位按它的可用高度算 */
  layout: HTMLElement;
  getView(): { zoom: number; panX: number; panY: number };
  setView(zoom: number, panX: number, panY: number): void;
  resetView(): void;
}

/* ---------- 小工具 ---------- */
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const easeOutCubic = (t: number): number => 1 - Math.pow(1 - t, 3);

/** 触觉反馈:手机上"吸附到位""撞到缩放上限"这类事件没有视觉落点时靠它交代。
 *  不支持的设备(比如模拟器)直接忽略,绝不让它抛错影响主流程。 */
function haptic(ms = 8): void {
  try { (navigator as any).vibrate?.(ms); } catch { /* ignore */ }
}

/** 减少动效偏好:底栏的弹簧、lift 与换形态的缩放一律改成瞬时落位
 *  (状态仍由颜色、透镜位置与 aria-current 表达,信息不丢)。
 *  每次现读而不是缓存:系统开关可以在应用运行中改。 */
function prefersReducedMotion(): boolean {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

const ZOOM_MIN = 0.05;
const ZOOM_MAX = 50;
/** 捏合时的越界余量:允许到 1/ZOOM_OVER 与 50×ZOOM_OVER 之间,松手再弹回硬边界 */
const ZOOM_OVER = 1.4;

/** 判定是否移动端。URL 参数与 localStorage 是给"桌面浏览器里调试移动端界面"留的口子
 *  (?ui=mobile / ?ui=desktop),真机上走 main.ts 的硬件信号判定。 */
function resolveMobile(isMobile: boolean): boolean {
  try {
    const q = new URLSearchParams(location.search).get('ui');
    if (q === 'mobile') return true;
    if (q === 'desktop') return false;
    /* 原生信号优先于任何启发式:安卓壳里一律走手机 UI,除非显式 ?ui=desktop 调试。 */
    if ((window as any).__DFAE_MOBILE__ === true && q === null) return true;
    const saved = localStorage.getItem('dfae.ui.mobile');
    if (saved === '1') return true;
    if (saved === '0') return false;
  } catch { /* 私密模式等场景下存储不可用,忽略 */ }
  return isMobile;
}

export function initMobileUI(hooks: MobileHooks): void {
  if (!resolveMobile(hooks.isMobile)) return;

  const root = document.documentElement;
  const { stage, panel, layout } = hooks;
  /* 结构对不上就整体放弃:宁可不改界面,也不要在移动端留一个半成品外壳 */
  if (!stage || !panel || !layout) return;

  const zoomInfo = document.getElementById('zoomInfo');
  const btnPlay = document.getElementById('btnPlay') as HTMLButtonElement | null;

  root.dataset.ui = 'mobile';

  /* 手机端不提供「下载列表」这一整套功能:落点是系统相册(MediaStore),
   * 而列表里那套「定位 / 打开 / 重命名」对 content:// URI 没有对应能力。
   *
   * 这里不只是 hidden,而是把入口从 DOM 里摘掉:
   *   · 顶栏「下载列表」按钮(#btnDownloads,mobile.css 之外的地方也会改它);
   *   · 侧边导航轨对应项(#navDownloads,手机端本来由 CSS 隐藏,摘掉后底栏格数
   *     与指示条宽度也不再依赖一条 display:none 才能算对);
   *   · 独立打开的 #downloadsPanel 再加一道 hidden 保险。
   * main.ts 的 openDownloads() 仍保留 IS_MOBILE 早退 —— 两条路都断掉,
   * 手机用户就再也找不到一个"点了没反应"的下载入口。
   *
   * 为什么在 mobile.ts 而不是 main.ts 里加条件:main.ts 里设置按钮显隐的那行
   * 在模块求值期就执行,而 IS_MOBILE 的声明在文件更靠后(会踩到 TDZ)。
   * 本模块在 main.ts 模块体末尾运行,此时显隐已经落定;用户看到的还是启动加载层。 */
  document.getElementById('btnDownloads')?.remove();
  document.getElementById('navDownloads')?.remove();
  const downloadsPanelEl = document.getElementById('downloadsPanel');
  if (downloadsPanelEl) downloadsPanelEl.hidden = true;
  /* 导出成功卡上的「打开文件夹」:手机没有资源管理器/下载列表可开,
   * 落点已经是系统相册。这里再兜一层(main.ts 的 finishExportOverlay 也会按 IS_MOBILE 藏掉),
   * 免得导出结束那一刻被一段旧逻辑重新亮出来。 */
  document.getElementById('btnExportOpenDir')?.setAttribute('hidden', '');

  /* 页面滚动期间把底栏那层 backdrop-filter 收掉(样式见 mobile.css 第 11 节)。
   * 它压在滚动内容上,每帧都要重算背景模糊 —— Android WebView 上这就是"滑一下卡一下"
   * 的主要来源。收掉之后换成一档不透明底色(视觉几乎无差),停手 140ms 再还原。
   * 用 capture 监听:scroll 不冒泡,但会捕获;这样页面里的滚动容器也覆盖到。 */
  const rootEl = document.documentElement;
  let scrollTimer = 0;
  document.addEventListener('scroll', () => {
    if (!rootEl.classList.contains('is-scrolling')) rootEl.classList.add('is-scrolling');
    window.clearTimeout(scrollTimer);
    scrollTimer = window.setTimeout(() => rootEl.classList.remove('is-scrolling'), 140);
  }, { capture: true, passive: true });

  /* 状态栏在手机上是一枚浮在胶囊之上的小提示条(见 mobile.css 第 7 节)。
   * 常态没有消息(初始文案「就绪」)时整枚收掉 —— 底部这一带平常只该有胶囊;
   * 有消息(载入完成 / 导出结果 / 失败原因)才出现,直到下一条把它顶掉,
   * 与桌面端"这条状态一直挂着"的语义一致,只是换成了不占位的形态。
   * 观察 textContent 而不是去改 main.ts:setStatus 写的是它的内层 span。 */
  const statusEl = document.getElementById('statusbar');
  if (statusEl) {
    const IDLE_STATUS = '就绪';
    const syncStatusEmpty = (): void => {
      const text = (statusEl.textContent || '').trim();
      statusEl.toggleAttribute('data-m-empty', text === '' || text === IDLE_STATUS);
    };
    syncStatusEmpty();
    if (typeof MutationObserver !== 'undefined') {
      new MutationObserver(syncStatusEmpty).observe(statusEl, {
        childList: true, characterData: true, subtree: true,
      });
    }
  }

  /* ========================================================================
   * 〇、底栏:一枚共享的"选中透镜" + 按住 lift(手机)
   *
   * 这里换过两版,都不成立:
   *   ① 每格各挂一条指示条 —— 切换时"旧的消失、新的从中间长出来",看不出方向;
   *   ② 一枚共享指示块 + CSS transition —— 只有终点、没有过程:手指按下去那一刻
   *      什么都还没发生,松手才看见它滑过去。
   * 现在按 iOS 26 浮动标签栏的三条实测结论重做:选中态是**同一枚形状在移动**;
   * 按压先于切换;一次按压只由**一条**弹簧驱动多件事。
   *
   *   ① 位置用物理弹簧积分(不是 transition):能被按下打断、能从当前速度续跑、
   *      能被手指 1:1 拖着走;
   *   ② 按下就走 lift(0→1):透镜外扩 16px、选中图标放大到 1.16、整条胶囊压深一档阴影,
   *      三件事共用 --m-nav-lift 这一条临界弹簧 —— 松手半途不会三样各跑各的;
   *   ③ 抬手落定:切了页由 viewchange 把目标改成新格,没切页就弹回当前格。
   *
   * 位移的"形"与"劲儿"分两层:
   *   · 自动位移(点击切换 / 按住预览)目标自己走三次贝塞尔曲线 —— 弹簧是阶跃响应,
   *     t=0 就到满速,读起来"太滑、没重量";曲线给它蓄力与长缓出(见 EASE_CLICK);
   *   · 拖动直接跟手指(不套曲线),靠 0.10s/ζ1 的追手弹簧 + 手指速度前馈做到"贴手"。
   * 换算 k = ω²、c = 2ζω(ω = 2π/response),固定步长 1/240s 积分、与帧率解耦;
   * 单帧间隔超过 64ms(切后台回来)直接截断。
   *
   * 几何只写两个 CSS 变量(mobile.css 第 11 节读它们):
   *   --m-nav-x  透镜左沿(相对 .rail-items)
   *   --m-nav-w  透镜宽度
   * 校验脚本(verify-mobile-layout / verify-image-editor)按 x + w/2 判"落在格心",
   * 所以这里写的是**最终几何**:6px 内缩已经算进 x 与 w,CSS 里不要再减一次。
   * ====================================================================== */
  /* 弹簧系数:k = ω²、c = 2ζω,ω = 2π/response。
   * 放在这一层而不是某个 if 里:底栏胶囊(src/mobile.ts 第〇节)与收起后的圆钮(〇b)
   * 用的是同一套物理,圆钮要能看见它。 */
  const springOf = (response: number, zeta: number): { k: number; c: number } => {
    const w0 = (2 * Math.PI) / response;
    return { k: w0 * w0, c: 2 * zeta * w0 };
  };
  const railItems = document.querySelector<HTMLElement>('.rail-items');
  /* 指示器同步函数在下面「〇b、胶囊折叠」里也要调用(展开的那一刻格子宽度变了),
   * 所以提到 if 外面,持有的是同一个实现,不复制第二份尺子。 */
  let syncNavIndicator: (() => void) | null = null;
  if (railItems) {
    const railHost = railItems.closest<HTMLElement>('.rail');
    /* 透镜与格子左右各留 2px:iOS 26 的透镜就是**这一格的宽度**(itemInset 4pt),
     * 留 6px 会让它在 59px 的格子里变成一个近似的圆 —— 圆里塞 2 个汉字,
     * 看起来就是"选中块没对准文字"。留 2px 之后它是横向的胶囊,和格子同心。 */
    const LENS_PAD = 2;
    const visibleNavItems = (): HTMLElement[] =>
      Array.from(railItems.querySelectorAll<HTMLElement>('.rail-item'))
        .filter((el) => !el.hidden && el.getClientRects().length > 0);

    /* ---- 三根弹簧:中心 / 宽度 / 按住进度 ---- */
    /* px / py:整条胶囊跟着手指的位移(px)。这是"底栏跟着手"的那一层,
     * 幅度只有手指位移的 ~18%,封顶 ±12 / ±8,松手弹回。 */
    const S = { cx: 0, cw: 0, lift: 0, flex: 0, px: 0, py: 0,
      vx: 0, vw: 0, vl: 0, vf: 0, vpx: 0, vpy: 0,
      tx: 0, tw: 0, tl: 0, tf: 0, tpx: 0, tpy: 0 };
    /* 三次贝塞尔缓动:x = 归一化时间,y = 归一化位移。
     * 求值用二分反解 x 的曲线参数(240Hz 下每帧几十分支,可以忽略)。
     * 为什么不用纯弹簧做"点击切换":弹簧是**阶跃响应**,t=0 那一帧就到满速 ——
     * 用户看到的是一块没有质量、一碰就滑走的色块。这条曲线给了它一段起步(蓄力)
     * 和一段长缓出(刹车),同样的总时长,读起来是"被推过去、被压住",这就是"阻尼感"。 */
    const cubicBezier = (x1: number, y1: number, x2: number, y2: number): ((x: number) => number) => {
      const cx = 3 * x1;
      const bx = 3 * (x2 - x1) - cx;
      const ax = 1 - cx - bx;
      const cy = 3 * y1;
      const by = 3 * (y2 - y1) - cy;
      const ay = 1 - cy - by;
      const bezierX = (t: number): number => ((ax * t + bx) * t + cx) * t;
      const bezierY = (t: number): number => ((ay * t + by) * t + cy) * t;
      return (x: number): number => {
        if (x <= 0) return 0;
        if (x >= 1) return 1;
        let lo = 0;
        let hi = 1;
        let t = x;
        for (let i = 0; i < 18; i++) {
          const v = bezierX(t);
          if (Math.abs(v - x) < 1e-3) break;
          if (v < x) lo = t; else hi = t;
          t = (lo + hi) / 2;
        }
        return bezierY(t);
      };
    };
    /* 两条缓动曲线 —— 位移的"形"由它们决定:
     *   EASE_CLICK 页面切换  (0.45, 0, 0.15, 1):先蓄力、中段走快、尾段长缓出。
     *              等价于一条"加重版"的 ease-in-out:起点不是满速、终点不是硬停;
     *   EASE_PRESS 手指落下  (0.30, 0, 0.15, 1):同一形状,但时长短得多 ——
     *              按下必须立刻有回执,迟到的预览比没有预告更让人怀疑没点中。 */
    const EASE_CLICK = cubicBezier(0.45, 0, 0.15, 1);
    const EASE_PRESS = cubicBezier(0.3, 0, 0.15, 1);
    const ease = { on: false, t: 0, dur: 0, from: 0, to: 0, curve: EASE_CLICK };
    /* 三档弹簧 —— 只负责"追"和"压住",不再负责"形":
     *   FOLLOW  自动位移追曲线  0.14s / ζ1.00(贴着曲线走,把拐角磨圆)
     *   DRAG    按住横拖追手指  0.10s / ζ1.00(原来 0.15s:每跨一格都要从静止重新加速,
     *           拖起来像在拉一块有阻力的板子 —— 这就是"拖动阻尼太强"的真正来源)
     *   WIDTH   格宽变化        0.26s / ζ1.00(只在新旧格宽不等时发生,不抢戏)
     * 松手落定不固定档:见 stepPhysics 里的距离自适应(0.40s 起,最远 0.62s,ζ0.9)。 */
    const FOLLOW = springOf(0.14, 1);  /* 跟随缓动曲线 */
    /* 按住横拖:目标连续,滞后 ≈ 2v/ω —— 0.06s 在 600px/s 下滞后 5.8px(0.10s 是 13px,
     * 那就是"拖不动"的来源)。再紧(0.05s 以下)就把手指的抖动也照抄进来了。 */
    const DRAG = springOf(0.06, 1);
    const WIDTH = springOf(0.26, 1);   /* 格宽 */
    /* 目标位移的时长按距离长大:一格 ≈ 0.26s(点击切换 0.34s),整条跑到头 0.43s(0.56s)。
     * 长距离不再"同样时间跑完" —— 那会让远格的切换像被甩过去。 */
    const travelDur = (dist: number, base: number, perPx: number, min: number, max: number): number =>
      Math.min(max, Math.max(min, base + perPx * Math.abs(dist)));
    /* 按住 / 松手用两条不同的弹簧:
     *   按下 ζ1.0(临界)—— 手指一落就跟上,不抢戏;
     *   松手 ζ0.6 —— 带一次轻微过冲再停住。原来两条都是 ζ1.0,回弹像被硬拽回去,
     *   这就是"生硬"的来源:物理上没有余量,视觉上就没有"软"。 */
    const LIFT_IN = springOf(0.25, 1);
    const LIFT_OUT = springOf(0.36, 0.6);
    /* 整条胶囊的"涨":Astryx 的 flexPress 0.314s / ζ0.625(按下会略微过冲再落回 1.0488)、
     * flexRelease 0.36s / ζ0.6。过冲就是"软"的来源 —— 原来 ζ1 的临界阻尼按下去像一块铁。 */
    /* 底板跟手的阻尼:0.45s / ζ0.78 —— 明显慢于手指、跟到末端还会轻轻收一下,
     * 这就是"被一只重一点的板子牵着"的手感;松手 0.4s / ζ0.65 回位。
     * 幅度也只有手指位移的一小部分(见 PULL_X),不能像整块板子在飞。 */
    const PULL_IN = springOf(0.45, 0.78);
    const PULL_OUT = springOf(0.4, 0.65);
    const FLEX_IN = springOf(0.314, 0.625);
    const FLEX_OUT = springOf(0.36, 0.6);
    const FLEX_SCALE = 0.0488;

    /* 整条底栏当前的缩放(按住时 1→1.0488)。按下期间所有 getBoundingClientRect 都是
     * 放大后的屏幕坐标,而透镜的 --m-nav-x/--m-nav-w 是布局坐标 —— 量到就除以它。
     * **必须和 CSS 用的是同一个数**:CSS 读 --m-nav-swell = 1 + FLEX_SCALE·flex,
     * 这里用同一个式子(以前用 1 + 0.045·lift,两者差 0.4% —— 抬手那一帧量出的格心
     * 会偏 1~2px,轻点被误判成"新目标",曲线被砍掉)。 */
    let navScale = 1;
    /* .rail-items 的布局宽度:每帧 writeLens 都要用,但读 clientWidth 会触发布局。
     * 只在这里缓存,由 syncNav / ResizeObserver 更新 —— 拖动的每一帧绝不读几何。 */
    let boxW = 0;
    /* 一次按压期间缓存下来的格子几何(布局坐标):拖动时手指每动一下就
     * getBoundingClientRect ×6 = 强制同步布局,真机上就是"拖起来一顿一顿"。 */
    let dragGeom: {
      origin: number;
      itemsLeft: number;
      barTop: number;
      barBottom: number;
      cells: { el: HTMLElement; cx: number; w: number; page: string }[];
    } | null = null;
    /* CSS 变量只在**真的变了**才写:每帧无条件 setProperty 会让 .rail 每帧失效,
     * 而它身上挂着 backdrop-filter + 整条缩放,真机上每帧重算一次背景模糊 =
     * 主线程与合成器一起堵。 */
    const navVars = { x: '', w: '', lift: '', swell: '', pull: '' };
    const writeVar = (el: HTMLElement, key: keyof typeof navVars, name: string, value: string): void => {
      if (navVars[key] === value) return;
      navVars[key] = value;
      el.style.setProperty(name, value);
    };
    let ready = false;
    let dragging = false;
    /* 松手之后到彻底停住之前为 true:这段用距离自适应的落定弹簧(ζ0.9,带一次软着陆),
     * 并且不吃缓动曲线 —— 手指的甩劲要原样交给它 */
    let settling = false;
    let raf = 0;
    let lastFrame = 0;
    let acc = 0;

    const writeLens = (): void => {
      /* 两处"额外宽度",都只在这一帧有效:
       *   stretch  行程中按位移量横向拉伸(封顶 26px),让"从这一格滑到那一格"读得出来;
       *   swell    按住时的外扩(每条边 8px,iOS 那边同样是 8pt),和图标放大、整条胶囊的阴影
       *            涨缩共用同一条 lift 进度 —— 半途松手三样一起回弹。
       * 两者都夹在胶囊内框里:首末两格的透镜一扩就顶到胶囊圆角,被 overflow:hidden
       * 切成一条直边(很难看),所以用 room 限住。静止时两者都是 0,
       * 写进变量的就是格子本身 —— 校验脚本读到的仍是格心。 */
      const lift = Math.max(-0.12, Math.min(1, S.lift));   /* 松手那次过冲会略负,夹住 */
      const stretch = Math.min(26, Math.abs(S.cx - S.tx) * 0.4);
      const extra = Math.max(stretch, 20 * lift);
      const box = boxW;
      /* room = 还能横向长多少而不出内框。内框不再裁剪(裁了首末两格的透镜会变成直边),
       * 所以这里必须老老实实夹住;横向长不动的格子由"纵向长大"补偿(见 CSS 的透镜高度),
       * 每一格的按压感因此一致。静止时 extra 恒为 0,不影响任何几何断言。 */
      const room = Math.max(0, 2 * Math.min(S.cx, box - S.cx) - S.cw);
      const w = Math.max(0, S.cw + Math.min(extra, room));
      writeVar(railItems, 'x', '--m-nav-x', (S.cx - w / 2).toFixed(2) + 'px');
      writeVar(railItems, 'w', '--m-nav-w', w.toFixed(2) + 'px');
      navScale = 1 + FLEX_SCALE * S.flex;
      if (railHost) {
        writeVar(railHost, 'lift', '--m-nav-lift', lift.toFixed(3));
        /* 整条底栏按同一条进度放大 4.5%:壳、图标、文字、透镜一起长。
         * 关键前提是模糊挂在 ::before 上、且这里每帧直接写变量(不走 transition)——
         * 这样本体每帧重新光栅化,文字是真放大而不是纹理被拉伸(实测边缘梯度不变)。
         * 松手时 lift 会略负 → 整条先被压回 1 以下再弹正,这就是"软"的那一下。 */
        writeVar(railHost, 'swell', '--m-nav-swell', navScale.toFixed(4));
        /* 整数 px:小数位移会让文字重新采样变虚 */
        writeVar(railHost, 'pull', '--m-nav-pull', Math.round(S.px) + 'px, ' + Math.round(S.py) + 'px');
        railHost.classList.toggle('is-pressing', lift > 0.02);
      }
    };
    const stepPhysics = (h: number): void => {
      /* 先推进缓动曲线:目标自己走一条 0 速起步 → 长缓出的路,
       * 弹簧只负责贴着走并在终点把余量吃掉(那一点余量就是"软着陆")。 */
      if (ease.on) {
        ease.t += h;
        const p = Math.min(1, ease.t / ease.dur);
        S.tx = ease.from + (ease.to - ease.from) * ease.curve(p);
        if (p >= 1) {
          ease.on = false;
          S.tx = ease.to;
        }
      }
      /* 落定弹簧的时长跟着"还要走多远"变:一格 0.40s、跨两格 0.48s、跑到头 0.62s。
       * ζ0.9 留一次极轻的软着陆。距离自适应是"有分量"的关键 ——
       * 固定时长跑完全程,远格切换会像被甩过去。 */
      let xk: number;
      let xc: number;
      if (dragging) {
        /* 拖动:只跟手指,越紧越好 */
        xk = DRAG.k; xc = DRAG.c;
      } else if (ease.on) {
        /* 曲线在走:必须用紧跟的那一档。落定弹簧(0.4~0.6s)追一个正在移动的目标
         * 会稳态滞后又 40px 以上 —— 透镜会拖在曲线后面一整格,完全不是"跟随"了。 */
        xk = FOLLOW.k; xc = FOLLOW.c;
      } else if (settling) {
        const w0 = (2 * Math.PI) / (0.4 + Math.min(0.22, Math.abs(S.tx - S.cx) * 0.0009));
        xk = w0 * w0; xc = 1.8 * w0;
      } else {
        xk = FOLLOW.k; xc = FOLLOW.c;
      }
      S.vx += (-xk * (S.cx - S.tx) - xc * S.vx) * h;
      S.cx += S.vx * h;
      S.vw += (-WIDTH.k * (S.cw - S.tw) - WIDTH.c * S.vw) * h;
      S.cw += S.vw * h;
      const liftSpring = S.tl > S.lift ? LIFT_IN : LIFT_OUT;
      S.vl += (-liftSpring.k * (S.lift - S.tl) - liftSpring.c * S.vl) * h;
      S.lift += S.vl * h;
      const flexSpring = S.tf > S.flex ? FLEX_IN : FLEX_OUT;
      S.vf += (-flexSpring.k * (S.flex - S.tf) - flexSpring.c * S.vf) * h;
      S.flex += S.vf * h;
      const pulling = S.tpx !== 0 || S.tpy !== 0;
      const pull = pulling ? PULL_IN : PULL_OUT;
      S.vpx += (-pull.k * (S.px - S.tpx) - pull.c * S.vpx) * h;
      S.px += S.vpx * h;
      S.vpy += (-pull.k * (S.py - S.tpy) - pull.c * S.vpy) * h;
      S.py += S.vpy * h;

    };
    const settled = (pos: number, target: number, vel: number): boolean =>
      Math.abs(pos - target) < 0.03 && Math.abs(vel) < 0.4;
    const frame = (now: number): void => {
      raf = 0;
      acc += Math.min(0.064, (now - lastFrame) / 1000);
      lastFrame = now;
      const h = 1 / 240;
      while (acc >= h) { acc -= h; stepPhysics(h); }
      let live = false;
      /* 曲线还在走 = 目标终点还没到,这一帧绝不能把透镜"提前落位"并停掉 rAF */
      if (!ease.on && settled(S.cx, S.tx, S.vx)) { S.cx = S.tx; S.vx = 0; } else { live = true; }
      if (settled(S.cw, S.tw, S.vw)) { S.cw = S.tw; S.vw = 0; } else { live = true; }
      if (settled(S.lift, S.tl, S.vl)) { S.lift = S.tl; S.vl = 0; } else { live = true; }
      if (settled(S.flex, S.tf, S.vf)) { S.flex = S.tf; S.vf = 0; } else { live = true; }
      if (settled(S.px, S.tpx, S.vpx)) { S.px = S.tpx; S.vpx = 0; } else { live = true; }
      if (settled(S.py, S.tpy, S.vpy)) { S.py = S.tpy; S.vpy = 0; } else { live = true; }

      writeLens();
      if (!live) settling = false;
      else raf = requestAnimationFrame(frame);
    };
    const kick = (): void => {
      if (raf) return;
      lastFrame = performance.now();
      acc = 0;
      raf = requestAnimationFrame(frame);
    };

    /* 设一个"自动"位移目标:目标自己沿曲线走,弹簧在后面追。
     * 拖动**不走这里**(pointermove 直接写 S.tx):手指是连续量,给它套曲线等于加了一层延迟,
     * 那正是"拖起来发涩"的观感。
     * 三种情况目标直接落到终点、不套曲线:
     *   · 目标是松手落定(settling)—— 要把手指的甩劲原样交给落定弹簧;
     *   · 首帧 / 减少动效 —— 没有过程可言;
     *   · 目标几乎没动(< 0.5px)—— 套一条曲线反而多等一帧。 */
    const aimX = (x: number, curve: (v: number) => number, dur: number): void => {
      /* 新目标就是这条曲线正在去的终点 —— 让它走完。
       * 点击切换走的是"按下预览 → 抬手落页"两段:抬手那一刻外壳才切页,
       * syncNav 又会设一次同一个目标;这里一重新起曲线,主行程就永远只走开头那一小段,
       * 用户看到的还是"一按就飞"。 */
      if (ease.on && Math.abs(x - ease.to) < 3) {
        /* 同一条曲线的终点:让它走完,只把终点校正到最新量到的格心。
         * 容差 3px 不是随手取的:按住期间整条胶囊在放大(1.0488),
         * 量格心时用的 navScale 与 CSS 里真正生效的 --m-nav-swell 来自两条不同的弹簧,
         * 抬手那一帧两者差 2~3px —— 卡 0.5px 就会把一次轻点判成"新目标",
         * 曲线被砍掉、主行程退回纯弹簧(实测就是这么又变滑的)。 */
        ease.to = x;
        return;
      }
      ease.on = false;
      if (settling || !ready || prefersReducedMotion() || Math.abs(x - S.tx) < 0.5) {
        S.tx = x;
        return;
      }
      ease.on = true;
      ease.t = 0;
      ease.from = S.tx;
      ease.to = x;
      ease.dur = Math.max(0.001, dur / 1000);
      ease.curve = curve;
    };

    /* .rail 上真实生效的缩放比例。量到的 rect 都是**放大后**的屏幕坐标,而透镜的
     * --m-nav-x/--m-nav-w 是布局坐标,必须按这个比例换回去。
     * 为什么不能直接用 navScale:整条胶囊的 transform 上有**两个**缩放来源 ——
     * 按压导航格时的 --m-nav-swell(navScale)与收起态圆钮按住时的 --m-fab-scale
     * (见 mobile.css 的 .rail.is-fab-pressing)。而"展开"正好发生在圆钮还按着的那一帧:
     * 那时整条是 1.028,格子中心被高估约 7px,透镜落定后停在偏右、贴着折叠钮的位置,
     * 而且之后没有任何事件再量一次 —— 就一直歪着(实测必现)。
     * 这里直接读 .rail 自己算出来的矩阵,与 CSS 用的完全是同一个数。 */
    const railScale = (): number => {
      const host = railHost ?? railItems;
      const tf = getComputedStyle(host).transform;
      if (!tf || tf === 'none') return navScale || 1;
      try {
        const sc = new DOMMatrixReadOnly(tf).a;
        return sc > 0 ? sc : (navScale || 1);
      } catch {
        return navScale || 1;
      }
    };
    /* press=true 是"手指落下"的预览(更短、更有回执),其余是页面切换 */
    const aimAt = (item: HTMLElement, press = false): boolean => {
      const railRect = railItems.getBoundingClientRect();
      const r = item.getBoundingClientRect();
      if (!r.width) return false;
      /* 除以真实缩放:rect 是放大后的屏幕坐标,透镜变量要的是布局坐标 */
      const sc = railScale();
      const left = (r.left - railRect.left) / sc;
      const w = r.width / sc;
      const cx = left + w / 2;
      const dist = cx - S.cx;
      /* 时长按距离长大:按下预览一格 ≈ 0.26s、跨两格 ≈ 0.35s、跑到头 ≈ 0.43s
       * (再加弹簧追尾约 0.06s)。这是"分量"的第二个来源 ——
       * 固定时长跑完全程,远格就像被甩过去;距离越长给的时间越多,
       * 读起来才是"整条板子被推着走",而不是一格一格地弹。 */
      aimX(cx, press ? EASE_PRESS : EASE_CLICK,
        press ? travelDur(dist, 165, 1.55, 200, 430) : travelDur(dist, 240, 1.6, 280, 560));
      S.tw = Math.max(0, w - LENS_PAD * 2);
      return true;
    };

    const syncNav = (): void => {
      const items = visibleNavItems();
      if (!items.length) return;
      /* 布局宽度只在这里(以及它被 ResizeObserver / resize 触发时)读一次。
       * writeLens 每帧都要用它,直接在帧里读 clientWidth 会强制同步布局。 */
      const bw = railItems.clientWidth;
      if (bw > 0) boxW = bw;
      const page = document.documentElement.dataset.page || 'home';
      const idx = Math.max(0, items.findIndex((el) => el.dataset.page === page));
      /* 不假设每格等宽:按当前选中格的真实 rect 定目标(五格 + 中文标签在窄屏 /
       * 字体放大时可能不等宽)。收起态格子是 display:none,rect 为 0 → 整段跳过,
       * 展开时再量一次(见下面 applyNavMode)。 */
      if (!aimAt(items[idx])) return;
      railItems.style.setProperty('--m-nav-count', String(items.length));
      railItems.style.setProperty('--m-nav-i', String(idx));
      if (!ready || prefersReducedMotion()) {
        ready = true;
        S.cx = S.tx; S.cw = S.tw; S.vx = 0; S.vw = 0;
        writeLens();
        return;
      }
      kick();
    };
    syncNavIndicator = syncNav;
    syncNav();

    /* 换页时那一格:图标弹一下、标签落上来。只在真的换页的那 420ms 里挂,
     * 首屏 / 重排 / 尺寸变化都不重播 —— 否则真正换页的那一次会被淹掉。 */
    let switchingTimer = 0;
    const flashSwitching = (): void => {
      railItems.classList.add('is-switching');
      window.clearTimeout(switchingTimer);
      switchingTimer = window.setTimeout(() => railItems.classList.remove('is-switching'), 420);
    };

    /* ---- 按住:lift 起、透镜先到手指那一格、横拖 1:1 追 ---- */
    let pressId = -1;
    let pressStartX = 0;
    let pressStartY = 0;
    let cancelled = false;
    /* 按住强度(1 → 0):手指离底栏越远越弱,抬手时低于 0.35 视为取消 */
    let liftFade = 1;
    let pressItem: HTMLElement | null = null;
    let scrubbed = false;
    let previewItem: HTMLElement | null = null;
    let swallowClick = false;

    const setPreview = (item: HTMLElement | null): void => {
      if (previewItem === item) return;
      previewItem?.classList.remove('is-preview');
      previewItem = item;
      previewItem?.classList.add('is-preview');
      /* data-preview 让 CSS 知道"透镜此刻不在当前页那一格上":
       * 预览格接管"选中"的颜色与字重,原来的当前页降回未选中档 ——
       * 否则按下的一瞬间有两格同时亮着,读起来不知道该看哪一格。 */
      if (previewItem) railItems.dataset.preview = '';
      else delete railItems.dataset.preview;
    };
    /* is-lifting:透镜当前压着的那一格(按住的格 / 横拖时手指最近的格)。
     * 它的图标按 lift 放大 —— 只放这一枚,两格同时变大读起来是"抖"。 */
    let liftItem: HTMLElement | null = null;
    const setLiftItem = (item: HTMLElement | null): void => {
      if (liftItem === item) return;
      liftItem?.classList.remove('is-lifting');
      liftItem = item;
      liftItem?.classList.add('is-lifting');
    };
    /* 越界反馈**不做在透镜上**:透镜一旦被橡皮筋拉出内框,首末两格就会露到胶囊外面
     * (实测左端最明显,半个圆头悬在胶囊外)。越界只做两件事 ——
     *   ① 整条胶囊朝手指方向倾(EDGE_MAX),松手弹回;
     *   ② 触觉一记。
     * 透镜自己严格夹在首末格中心之间,位置永远"在格子里"。 */

    /* ---- 以下几何与手势判定照搬 Meta Astryx 的实现(只搬数学,不搬代码) ----
     * packages/core/src/motion/rubberBand.ts + packages/lab/src/TabBar/tabBarModel.ts:
     *   b = (1 - 1/(x·c/d + 1))·d,c = 0.55
     *   lensTarget(x) = x 落在首末格心之间时就是 x;越界时用 b 阻尼。
     * d(Astryx 的 lensEdgeDimension)是 10.5pt;我们的胶囊左右只有 6px 内边,
     * 取 6 就够 —— 形状一样、幅度收小,透镜的头不会顶出胶囊。 */
    const RUBBER_C = 0.55;
    const RUBBER_D = 6;
    const rubberBand = (over: number): number => {
      const x = Math.abs(over);
      const banded = (1 - 1 / ((x * RUBBER_C) / RUBBER_D + 1)) * RUBBER_D;
      return over < 0 ? -banded : banded;
    };
    /* ---- 按压开始那一刻量一次几何,拖动期间**一个几何读都不做** ----
     * origin = .rail 的横向中心。transform-origin 是 50% 100%,它在缩放里是不动点,所以
     * 屏幕坐标 ↔ 布局坐标只有一条式子:layout = origin + (screen - origin) / navScale。
     * 以前手指每动一下就 getBoundingClientRect ×6(格子 + items + 外壳),每次都会
     * 强制同步布局 —— 真机上"拖一下卡一下"的主因就是它,不是弹簧。 */
    const measureDragGeom = (): void => {
      const s = navScale || 1;
      const hostRect = (railHost ?? railItems).getBoundingClientRect();
      const origin = hostRect.left + hostRect.width / 2;
      const itemsRect = railItems.getBoundingClientRect();
      dragGeom = {
        origin,
        itemsLeft: origin + (itemsRect.left - origin) / s,
        barTop: hostRect.top,
        barBottom: hostRect.bottom,
        cells: visibleNavItems().map((el) => {
          const r = el.getBoundingClientRect();
          return { el, cx: origin + (r.left + r.width / 2 - origin) / s, w: r.width / s, page: el.dataset.page || '' };
        }),
      };
    };
    /** 缓存里离 x 最近的一格(布局坐标,相对 .rail-items) */
    const nearestCell = (x: number) => {
      const cells = dragGeom?.cells || [];
      let best = cells[0] || null;
      let bestD = Infinity;
      for (const c of cells) {
        const d = Math.abs(c.cx - dragGeom!.itemsLeft - x);
        if (d < bestD) { bestD = d; best = c; }
      }
      return best;
    };
    let lastNear: HTMLElement | null = null;
    let edgeTick = false;
    /* 最近 120ms 的手指采样:松手时把"甩"的速度交给弹簧,
     * 透镜才会顺着劲滑过去,而不是从静止重新起步(iOS 的 settle 会带手指初速)。 */
    let moveSamples: { t: number; x: number }[] = [];
    /* 最近一次手指在透镜坐标系里的位置(松手时用 nearestItem 判落点) */
    let lastRaw = 0;
    /* 触摸时"这次拖动不该切页"的标记:外壳的 touchend 会按坐标切页,要在这里拦掉 */
    let suppressTouchNav = false;

    railItems.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      const el = e.target as HTMLElement | null;
      const item = el && el.closest ? el.closest<HTMLElement>('.rail-item') : null;
      if (!item) return;
      pressId = e.pointerId;
      pressStartX = e.clientX;
      pressStartY = e.clientY;
      cancelled = false;
      liftFade = 1;
      pressItem = item;
      scrubbed = false;
      swallowClick = false;
      /* 手指落在哪一格,透镜就先到哪一格 —— 这是"预览",松手不切页会弹回当前页。
       * 按在选中格上不改预览色(它已经是当前页),但 lift 一样起:透镜外扩、
       * 那一格的图标放大,是"手指确实碰到它了"的回执。 */
      edgeTick = false;
      moveSamples = [];
      suppressTouchNav = false;
      settling = false;
      /* 整个手势期间只用这一份几何。必须在 aimAt 之前量:aimAt 不改几何,
       * 但随后的 lift 会把整条放大 1.0488 —— 量在放大之前,映射才和 navScale 对得上。 */
      measureDragGeom();
      const activeEl = railItems.querySelector<HTMLElement>('.rail-item.is-active');
      if (activeEl) {
        const ac = dragGeom?.cells.find((c) => c.el === activeEl);
        if (ac && dragGeom) lastRaw = ac.cx - dragGeom.itemsLeft;
      }
      setPreview(item.classList.contains('is-active') ? null : item);
      setLiftItem(item);
      /* press=true:预览走短线(0.26~0.43s,按距离),手指落下要立刻看见透镜过来。
       * 轻点一下的落页会接着这条曲线走完(见 aimX 的“同一条曲线的终点”)——
       * 所以它就是“点击切换”的真实手感,不是一段被丢弃的预览。 */
      aimAt(item, true);
      S.tpx = 0; S.tpy = 0;
      if (!prefersReducedMotion()) { S.tl = 1; S.tf = 1; }
      kick();
    });

    window.addEventListener('pointermove', (e) => {
      if (pressId === -1 || e.pointerId !== pressId) return;
      const dx = e.clientX - pressStartX;
      /* 10px 才算"开始拖":低于它是点击(Astryx 的 DRAG_SLOP,只看横向距离) */
      if (!scrubbed && Math.abs(dx) < 10) return;
      scrubbed = true;
      dragging = true;
      const geo = dragGeom;
      if (!geo || !geo.cells.length) return;
      const firstC = geo.cells[0];
      const lastC = geo.cells[geo.cells.length - 1];
      const lo = firstC.cx - geo.itemsLeft;
      const hi = lastC.cx - geo.itemsLeft;
      /* 手指坐标 → 透镜坐标系:减去整条的横向位移(--m-nav-pull,最多 ±5px),
       * 再按不动点换算,最后减去 items 左沿。全程只碰缓存。 */
      const pull = Math.round(S.px);
      const raw = geo.origin + (e.clientX - pull - geo.origin) / navScale - geo.itemsLeft;
      /* **连续跟手**:目标就是手指本身,越界才用橡皮筋。
       * 以前是"吸附到手指所在那一格的格心",一次横拖就是"一格一跳" ——
       * 无论弹簧多快,台阶感都在,读起来就是"生硬、阻尼太强"。连续之后
       * 透镜在格与格之间也是跟着手指走的,松手才由落定弹簧收进最近那格。 */
      ease.on = false;
      S.tx = raw < lo ? lo + rubberBand(raw - lo) : raw > hi ? hi + rubberBand(raw - hi) : raw;
      const nearCell = nearestCell(raw);
      const near = nearCell ? nearCell.el : null;
      /* 这里**不做**手指速度前馈:目标已经是连续的手指位置,前馈等于把弹簧
       * 自己的跟随速度又加一遍 —— 稳态滞后没变(实测 600px/s 下 5.8px → 5.9px),
       * 手指一停反而多冲 2px。前馈只对"阶跃目标"有意义,而阶跃已经被删掉了。
       * 离手时的初速另有来源:endPress 用最近 120ms 的手指采样算(S.vx)。 */
      /* 按住强度按"手指离底栏多远"衰减:贴着栏是 1,往上抬越多越弱,抬到 44px 外归零。
       * 外壳上下沿也来自按下那一刻的量测 —— 这里再读一次 rect 就是又一次强制布局。 */
      const dyOut = e.clientY < geo.barTop ? geo.barTop - e.clientY
        : e.clientY > geo.barBottom ? e.clientY - geo.barBottom : 0;
      /* 衰减范围:超出胶囊上下边 8px 开始变弱,220px 外才归零 ——
       * 抬到屏幕中间(约 400px)才彻底松开,中途一直是"减弱"而不是"没了" */
      const FADE_START = 8;
      const FADE_END = 220;
      liftFade = dyOut <= FADE_START ? 1 : Math.max(0, 1 - (dyOut - FADE_START) / (FADE_END - FADE_START));
      if (!prefersReducedMotion()) {
        S.tl = liftFade; S.tf = liftFade;
        /* 整条跟着手走:手指移动量的 5%(横向)/ 6.5%(纵向),封顶 ±5 / ±3.5;
         * 再按 lift 一起衰减 —— 只是"被牵了一下",不是整条跟着跑。 */
        const PULL_X = 0.05, PULL_Y = 0.065, MAX_X = 5, MAX_Y = 3.5;
        S.tpx = Math.max(-MAX_X, Math.min(MAX_X, (e.clientX - pressStartX) * PULL_X)) * liftFade;
        S.tpy = Math.max(-MAX_Y, Math.min(MAX_Y, (e.clientY - pressStartY) * PULL_Y)) * liftFade;
      }
      lastRaw = raw;
      moveSamples.push({ t: performance.now(), x: raw });
      while (moveSamples.length > 2 && performance.now() - moveSamples[0].t > 120) moveSamples.shift();
      const over = raw < lo ? raw - lo : raw > hi ? raw - hi : 0;
      /* 划过一格给一次轻震(真机上"选到这一格"的主要反馈),首次到边也给一次 */
      if (over !== 0 && !edgeTick) { edgeTick = true; haptic(3); } else if (over === 0) edgeTick = false;
      if (near && near !== lastNear) { lastNear = near; haptic(4); }
      if (nearCell) S.tw = Math.max(0, nearCell.w - LENS_PAD * 2);
      setPreview(near && near.classList.contains('is-active') ? null : near);
      setLiftItem(near);
      kick();
    });

    const endPress = (e: PointerEvent): void => {
      if (pressId === -1 || e.pointerId !== pressId) return;
      const pressed = pressItem;
      /* 只要真的横拖过(scrubbed),抬手一律按"横向最近的那一格"提交 ——
       * 哪怕手指已经拖到底栏外面很远(强度淡到 0)。
       * 之前用"强度 < 0.35 / 彻底淡出"当取消门槛:用户把手指拖到屏幕上松手
       * (非常自然的一个动作)就会被判成不选、弹回原页(实测反复发生)。
       * 现在取消只保留一种情况:按下后没产生横向拖动(scrubbed 为 false),那本来也不会提交。 */
      const wasCancelled = cancelled;
      if (wasCancelled) scrubbed = false;
      pressId = -1;
      pressItem = null;
      cancelled = false;
      dragging = false;
      settling = true;
      setPreview(null);
      setLiftItem(null);
      S.tl = 0;
      S.tf = 0;
      S.tpx = 0;
      S.tpy = 0;
      edgeTick = false;
      /* 横拖到别的格再松手:iOS 的规则是"抬起点最近的那一格"。
       * 这里对**鼠标和手指**都补一次 click —— 外壳那条按坐标的 touchend 兜底只在
       * hooks.isMobile 为真时才挂,快速甩动时一旦它没接住,页面就"弹回去不选"
       * (实测:一次甩到最右格,page 仍停在原页)。补发之后用 suppressTouchNav
       * 把外壳的那一次拦掉,避免同一页导航两遍。 */
      if (!wasCancelled && scrubbed && e.type === 'pointerup') {
        /* 落点用**横向最近的一格**,不用 elementFromPoint:
         * 快拖/斜拖时手指常常已经在胶囊外面(纵向飘出去、或越过两端),
         * 那时候底下没有格子,按"手指下是什么"判就会判成"没得选",整次拖动作废。 */
        const cellNear = nearestCell(lastRaw);
        const target = cellNear?.el ?? null;
        const activePage = railItems.querySelector<HTMLElement>('.rail-item.is-active')?.dataset.page || '';
        if (target && target !== pressed && (cellNear?.page || '') !== activePage) {
          /* 这次补发的 click 之后,浏览器还会把原生 click 送到共同祖先(.rail-items)——
           * 而底栏"点空白处收起"正好认那个落点,所以先标脏、把下一次冒泡吞掉。 */
          swallowClick = true;
          suppressTouchNav = true;
          window.setTimeout(() => { swallowClick = false; suppressTouchNav = false; }, 600);
          target.click();
        }
      }
      /* 把手指的甩劲交给弹簧:透镜顺着这个速度滑向落点,而不是从静止起步。
       * 系数 0.55 是"还留着劲但不会冲过头"的位置(实测甩到相邻格正好一次小过冲)。 */
      if (moveSamples.length >= 2) {
        const first = moveSamples[0];
        const last = moveSamples[moveSamples.length - 1];
        const dt = (last.t - first.t) / 1000;
        if (dt > 0.016) {
          const v = (last.x - first.x) / dt;
          /* 原样交给落定弹簧(Astryx 用抬起瞬间的屏幕速度,不折扣);±2200 只是护栏 */
          S.vx = Math.max(-2200, Math.min(2200, v));
        }
      }
      moveSamples = [];
      /* 落定放到下一帧:触摸的 touchend(外壳按坐标切换页面)在 pointerup 之后紧跟到达,
       * 立刻 syncNav 会让透镜先弹回原格、再滑向新格 —— 中间多一次假动作。
       * 等这一帧过去,当前页已经定下来,透镜就直接落在该落的地方。 */
      requestAnimationFrame(syncNav);
      kick();
    };
    window.addEventListener('pointerup', endPress);
    window.addEventListener('pointercancel', endPress);
    /* 上面已经补发过 click(按最近格提交)时,外壳的 touchend 兜底还会按坐标再切一次:
     * 在捕获阶段截住,让它连 .rail 都到不了 —— 否则同一页会被导航两遍、还可能被顶到顶部。 */
    railItems.addEventListener('touchend', (e) => {
      if (!suppressTouchNav) return;
      e.stopPropagation();
    }, true);
    /* 横拖选格之后浏览器还会补一次 click,落点是两格的**共同祖先**(就是 .rail-items),
     * 而底栏"点空白处收起"正好认这个落点 —— 必须把这一次吞掉,
     * 否则横拖一次就把底栏收成圆钮了(实测必现)。 */
    railItems.addEventListener('click', (e) => {
      if (!swallowClick) return;
      const t = e.target as HTMLElement | null;
      /* 落在格子里的是我们自己补发的那一次(见 endPress),放行;真该吞的是
       * 浏览器补到共同祖先上的那次 —— 不吞的话横拖一次就把底栏收成圆钮了。 */
      if (t && t.closest && t.closest('.rail-item')) return;
      swallowClick = false;
      e.stopPropagation();
    }, true);

    /* showPage 已经先改完 data-page 与 .is-active 再广播,所以这里只读状态、不推断方向 */
    window.addEventListener('dfae:viewchange', () => {
      flashSwitching();
      syncNav();
    });
    /* CSS 晚到 / 字体加载 / 横竖屏切换都会改变格子宽度,重算目标避免停在旧位置 */
    window.addEventListener('resize', syncNav);
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => syncNav()).observe(railItems);
    }
    if (document.fonts && document.fonts.ready) {
      void document.fonts.ready.then(() => syncNav()).catch(() => undefined);
    }
  }

  /* ========================================================================
   * 〇b、浮动胶囊底栏:展开 ⇄ 收起成一枚圆形按钮(FAB)
   *
   * 结构不动:导航格仍然是 .rail 里的 .rail-items / .rail-item(由 src/features/nav.ts
   * 生成),这里只往里挂两颗自己造的按钮:
   *   .m-rail-fold  胶囊右端的折叠钮 —— 把手边这一整条收成一枚圆钮
   *   .m-rail-fab   收起后的圆钮本身(当前页图标 + 页名),点一下展开
   * 形态写在 .rail 的 data-nav-mode 上,CSS 只认属性(mobile.css 第 11a 节);
   * 状态存 localStorage(dfae.ui.mobileNav.v1:'pill' | 'fab'),刷新后保持原样。
   *
   * 为什么收起要留"当前页图标 + 页名":收成一枚纯图标按钮后用户会失去"我在哪一页"的
   * 参照,而这一枚东西同时是"展开导航"的唯一入口 —— 它必须自己交代当前状态。
   *
   * 收起期间 .rail-items 是 display:none:格子没有 rect,指示器同步会整段跳过(见上面
   * syncNav 的 items.length / railRect.width 判据),不会写出 0 宽的位置;
   * 展开时再量一次,所以宽度变化不会把指示器落在旧坐标上。
   * ====================================================================== */
  const railEl = document.getElementById('appRail');
  /* 当前会话的形态键:折叠 / 展开时写它。启动**不读**它 —— 启动读设置里的默认值
   * (见下面的 navMode 初始化),否则"设置里的默认值"永远会被上次手动收起覆盖掉。 */
  const NAV_MODE_KEY = 'dfae.ui.mobileNav.v1';

  if (railEl && railItems) {
    const foldBtn = document.createElement('button');
    foldBtn.type = 'button';
    foldBtn.className = 'm-rail-fold';
    foldBtn.title = '收起导航';
    foldBtn.setAttribute('aria-label', '把底部导航收成一枚圆形按钮');
    foldBtn.innerHTML =
      '<svg class="bi" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"' +
      ' stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
      '<path d="m6 9 6 6 6-6"/></svg>';

    const fab = document.createElement('button');
    fab.type = 'button';
    fab.className = 'm-rail-fab';
    fab.innerHTML = '<span class="m-rail-fab-ico"></span><span class="m-rail-fab-text"></span>';
    const fabIco = fab.querySelector<HTMLElement>('.m-rail-fab-ico')!;
    const fabText = fab.querySelector<HTMLElement>('.m-rail-fab-text')!;

    /* 顺序无关(两颗都是绝对定位 / 参与 .rail 的横排),但把折叠钮放在最后,
     * DOM 顺序与视觉顺序一致 —— 读屏与外接键盘的 Tab 顺序才跟着往右走。 */
    railEl.appendChild(foldBtn);
    railEl.appendChild(fab);

    /* 手机底栏的短标签:320px 宽下五格各 48px,「动画编辑器」五个字(约 53px)
     * 会被省略成「动画编…」。底栏用两字短名,完整名字仍留在 title 上(桌面端不动)。
     * 表里没有的页面返回空串,调用方退回它自己的原文案 —— 新增功能不该被这里截断。 */
    const MOBILE_NAV_LABELS: Record<string, string> = {
      home: '主页', editor: '编辑器', image: '图片', logs: '日志', settings: '设置', about: '关于',
    };
    const navLabel = (page: string): string => MOBILE_NAV_LABELS[page] || '';
    const activeItem = (): HTMLElement | null =>
      railItems.querySelector<HTMLElement>('.rail-item.is-active');

    /** FAB 的图标与页名跟着当前页走:图标直接克隆选中格的那一枚(同一套 Lucide 图标,
     *  不另画一套)。克隆而不是引用原节点 —— 原节点在 .rail-items 里,收起时不可见。 */
    const syncFab = (): void => {
      const active = activeItem();
      const svg = active?.querySelector('svg');
      if (svg) fabIco.replaceChildren(svg.cloneNode(true));
      const page = active?.dataset.page || '';
      const text = active?.querySelector('span')?.textContent?.trim() || navLabel(page) || '导航';
      if (fabText.textContent !== text) fabText.textContent = text;
      const label = '展开底部导航(当前:' + text + ')';
      if (fab.title !== label) {
        fab.title = label;
        fab.setAttribute('aria-label', label);
      }
    };

    /* 启动形态 = 设置里的「底栏默认展开」,不是上一次手动收起的结果。
     * 老版本只有会话键,readNavDefault() 在 prefs 里做了一次迁移。 */
    let navMode: 'pill' | 'fab' = loadSettings().navExpanded ? 'pill' : 'fab';

    /* 换形态时进来的那一半缩放落位(mobile.css 的 m-fab-in / m-pill-in 只认这个属性)。
     * 首屏那次 applyNavMode 不挂:外壳出现已经有 m-nav-enter 了,再叠一次是白播。 */
    let modeBootstrapped = false;
    let swapTimer = 0;
    const markModeSwap = (): void => {
      if (!modeBootstrapped || prefersReducedMotion()) return;
      railEl.dataset.modeSwap = '';
      window.clearTimeout(swapTimer);
      swapTimer = window.setTimeout(() => { delete railEl.dataset.modeSwap; }, 320);
    };

    const applyNavMode = (mode: 'pill' | 'fab', persist: boolean): void => {
      const changed = railEl.dataset.navMode !== mode;
      navMode = mode;
      railEl.dataset.navMode = mode;
      if (persist) {
        try { localStorage.setItem(NAV_MODE_KEY, mode); } catch { /* 存不下就只在本次生效 */ }
      }
      if (changed) markModeSwap();
      modeBootstrapped = true;
      syncFab();
      /* 展开的那一帧里格子宽度才刚成立:放到下一帧量,指示器直接落在正确位置
       * (这一步同时给 .rail-items 换了宽度,联动重排由它自己触发一次)。 */
      if (mode === 'pill') requestAnimationFrame(() => syncNavIndicator?.());
    };

    /* 收起后的圆钮:按住时跟着手指轻微位移(最多 6px)并放大一点点,松手弹回。
     * 它是"一整条导航"的唯一代表,按下去没反应会让人以为卡了。 */
    let fabDown = false;
    let fabOriginX = 0;
    let fabOriginY = 0;
    /* 最近一次"由 pointerup 兜底展开"的时间戳:挡住随后补发的 click */
    let fabSettleAt = 0;
    /* ---- 圆钮的按住跟手:两条弹簧,和胶囊同一套物理 ----
     * 位移与放大都写在 .rail 上(不是圆钮自己):壳和圆钮是两层,只动圆钮会露出
     * 底下那张"第二个圆片"。CSS 只读 --m-fab-pull / --m-fab-scale,**不挂 transition**
     * —— transition 只有终点,手指拖动时什么都还没发生(原来只写一个 4px 的 translate
     * 再加 140ms 过渡,真机上等于没有反馈)。
     * 跟手取手指位移的 0.35 倍、封顶 ±8:圆钮右沿离屏幕只有 16px,再大就被推出去了。 */
    const FAB_FOLLOW = springOf(0.12, 0.75);   /* 按住:略欠阻尼,有一点惯性 */
    const FAB_BACK = springOf(0.28, 0.62);     /* 松手:软着陆 */
    const FAB_PULL = 0.35;
    const FAB_MAX = 8;
    const FAB_SCALE = 1.06;
    const fabS = { x: 0, y: 0, sc: 1, vx: 0, vy: 0, vs: 0, tx: 0, ty: 0, ts: 1 };
    let fabRaf = 0;
    let fabLast = 0;
    let fabAcc = 0;
    let fabPullStr = '';
    let fabScaleStr = '';
    const writeFab = (): void => {
      const pull = Math.round(fabS.x) + 'px, ' + Math.round(fabS.y) + 'px';
      if (pull !== fabPullStr) { fabPullStr = pull; railEl.style.setProperty('--m-fab-pull', pull); }
      const sc = fabS.sc.toFixed(3);
      if (sc !== fabScaleStr) { fabScaleStr = sc; railEl.style.setProperty('--m-fab-scale', sc); }
    };
    const fabFrame = (now: number): void => {
      fabRaf = 0;
      fabAcc += Math.min(0.064, (now - fabLast) / 1000);
      fabLast = now;
      const h = 1 / 240;
      const sp = fabDown ? FAB_FOLLOW : FAB_BACK;
      while (fabAcc >= h) {
        fabAcc -= h;
        fabS.vx += (-sp.k * (fabS.x - fabS.tx) - sp.c * fabS.vx) * h;
        fabS.x += fabS.vx * h;
        fabS.vy += (-sp.k * (fabS.y - fabS.ty) - sp.c * fabS.vy) * h;
        fabS.y += fabS.vy * h;
        fabS.vs += (-sp.k * (fabS.sc - fabS.ts) - sp.c * fabS.vs) * h;
        fabS.sc += fabS.vs * h;
      }
      writeFab();
      const still = Math.abs(fabS.x - fabS.tx) < 0.05 && Math.abs(fabS.vx) < 0.6
        && Math.abs(fabS.y - fabS.ty) < 0.05 && Math.abs(fabS.vy) < 0.6
        && Math.abs(fabS.sc - fabS.ts) < 0.001 && Math.abs(fabS.vs) < 0.02;
      if (!still) { fabRaf = requestAnimationFrame(fabFrame); return; }
      fabS.x = fabS.tx; fabS.y = fabS.ty; fabS.sc = fabS.ts;
      fabS.vx = 0; fabS.vy = 0; fabS.vs = 0;
      writeFab();
      if (!fabDown) railEl.classList.remove('is-fab-pressing');
    };
    const kickFab = (): void => {
      if (fabRaf) return;
      fabLast = performance.now();
      fabAcc = 0;
      fabRaf = requestAnimationFrame(fabFrame);
    };
    fab.addEventListener('pointerdown', (e) => {
      if (navMode !== 'fab') return;
      fabDown = true;
      fabOriginX = e.clientX;
      fabOriginY = e.clientY;
      if (!prefersReducedMotion()) {
        /* 按下从"当前值"继续跑,不归零 —— 快速连按时不会闪一下 */
        fabS.tx = 0; fabS.ty = 0; fabS.ts = FAB_SCALE;
        railEl.classList.add('is-fab-pressing');
        kickFab();
      }
    });
    window.addEventListener('pointermove', (e) => {
      if (!fabDown) return;
      const dx = (e.clientX - fabOriginX) * FAB_PULL;
      const dy = (e.clientY - fabOriginY) * FAB_PULL;
      fabS.tx = Math.max(-FAB_MAX, Math.min(FAB_MAX, dx));
      fabS.ty = Math.max(-FAB_MAX, Math.min(FAB_MAX, dy));
      kickFab();
    });
    const endFabPress = (): void => {
      if (!fabDown) return;
      fabDown = false;
      fabS.tx = 0; fabS.ty = 0; fabS.ts = 1;
      kickFab();   /* is-fab-pressing 由 fabFrame 在停稳后摘掉 */
    };
    window.addEventListener('pointerup', endFabPress);
    window.addEventListener('pointercancel', endFabPress);

    foldBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      haptic(6);
      applyNavMode('fab', true);
    });
    fab.addEventListener('click', (e) => {
      e.stopPropagation();
      if (performance.now() - fabSettleAt < 400) return;   /* pointerup 兜底已经展开过 */
      haptic(6);
      applyNavMode('pill', true);
    });
    /* ---- 收起后的圆钮:不能只靠 click 合成 ----
     * 真机上点不动的那一颗就是这里:按下时 .rail 自己改了 transform(跟手位移 + 1.05),
     * WebView 不一定还会补发 click;而圆钮又没有其它入口,于是一整条导航就"点不开"。
     * 底栏格子早就改成"pointerup 按坐标兜底"(start-screen.ts),这里补同一条:
     * pointerup 落在圆钮里(可点区比视觉圆大 6px)、且没怎么移动,就直接展开。
     * 用时间戳挡住紧随其后的那次 click,避免开了又关。 */
    railEl.addEventListener('pointerup', (e) => {
      if (navMode !== 'fab') return;
      if (!fabDown) return;                                  /* 这一下不是按在圆钮上的 */
      if (performance.now() - fabSettleAt < 400) return;
      /* 手指已经带着圆钮走了 12px 以上 = 按住拖走,不是点击。
       * 不判这一条会误判:按住时圆钮自己位移了 ±8、又放大了 1.06,
       * 抬手点很容易仍落在"命中区"里 —— 实测拖走 40px 松手也照样展开。 */
      if (Math.hypot(e.clientX - fabOriginX, e.clientY - fabOriginY) > 12) return;
      const r = fab.getBoundingClientRect();
      const pad = 6;
      if (e.clientX < r.left - pad || e.clientX > r.right + pad) return;
      if (e.clientY < r.top - pad || e.clientY > r.bottom + pad) return;
      fabSettleAt = performance.now();
      haptic(6);
      applyNavMode('pill', true);
    });
    /* 展开之后浏览器还会补发一次 click —— 这时胶囊已经铺开,**折叠钮正好落在
     * 刚才那颗圆钮的位置上**,于是一次点击变成"展开又立刻折回去"(实测:mode 一直是 fab,
     * 用户看到的就是"小圆片点不动")。捕获阶段把这一次整个吃掉。 */
    railEl.addEventListener('click', (e) => {
      if (performance.now() - fabSettleAt > 400) return;
      e.stopPropagation();
      e.preventDefault();
    }, true);
    /* 点胶囊的空白处也收起(只剩折叠钮时不必非点它)。判据是"落在 .rail 或 .rail-items
     * 本体上":点在格子上会冒泡成 .rail-item,那是切页,不能顺手收起。 */
    railEl.addEventListener('click', (e) => {
      if (navMode !== 'pill') return;
      const t = e.target as HTMLElement | null;
      if (!t || t === foldBtn || t === fab) return;
      if (t.closest('.rail-item') || t.closest('.m-rail-fab') || t.closest('.m-rail-fold')) return;
      if (t === railEl || t === railItems) applyNavMode('fab', true);
    });
    /* 设置页拨「底栏默认展开」之后**立刻**换形态(用户要看得见自己拨了什么)。
     * 这里不写运行时键:persist=false —— 运行时键表达的是"当前会话",
     * 而拨这个开关表达的是"下次启动",两者各管各的,互相不回写。 */
    let navPrefBefore = loadSettings().navExpanded;
    onSettingsChange((next) => {
      if (next.navExpanded === navPrefBefore) return;
      navPrefBefore = next.navExpanded;
      applyNavMode(next.navExpanded ? 'pill' : 'fab', false);
    });

    /* 切页后 FAB 的图标 / 页名要跟着变;展开态照旧(不因为切页自动收起或自动展开) */
    window.addEventListener('dfae:viewchange', () => {
      syncFab();
    });
    /* 键盘:Esc 收起(Esc 在这个应用里是"退出当前浮层"的通用键,底栏收起是同一语义) */
    railEl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && navMode === 'pill' && railEl.contains(document.activeElement)) {
        applyNavMode('fab', true);
      }
    });

    for (const item of Array.from(railEl.querySelectorAll<HTMLElement>('.rail-item'))) {
      const span = item.querySelector<HTMLElement>('span');
      if (!span) continue;
      const short = navLabel(item.dataset.page || '');
      if (!short || !span.textContent) continue;
      if (span.dataset.full === undefined) span.dataset.full = span.textContent;
      if (span.textContent !== short) span.textContent = short;
    }

    applyNavMode(navMode, false);
  }

  /* ========================================================================
   * 一、播放条重组
   *
   * 问题:播放条原来是横向滚动的,一屏放不下就得滑;而滑动的起手常常落在
   * 行内的速度滑杆上,于是"想滑一屏"变成"把速度拖到 0.3×"。
   * 解法是把**设置类**控件整段搬进面板的「播放与导出」分区,播放条只留主操作。
   * 搬的是 DOM 节点本身,不是复制 —— main.ts 持有的元素引用与事件绑定全部照旧。
   * ====================================================================== */

  const transport = document.querySelector<HTMLElement>('.transport');

  const ctrlSection = document.createElement('div');
  ctrlSection.className = 'm-ctrl-sec';
  const ctrlHead = document.createElement('h3');
  ctrlHead.textContent = '播放与导出';
  const ctrlBody = document.createElement('div');
  ctrlBody.className = 'm-ctrl';
  ctrlSection.appendChild(ctrlHead);
  ctrlSection.appendChild(ctrlBody);

  if (transport) {
    /* 顺序 = 用户在面板里看到的顺序:先播放参数,再导出参数,最后兜底动作 */
    const moveIds = [
      'chkLoop', 'rngSpeed',            // 循环 / 速度
      'selFormat', 'selRes',            // 导出格式 / 分辨率
      'selRenderer', 'selFit',          // 渲染器 / 适配
      'bgColor', 'chkTransparent',      // 背景色 / 透明背景
      'btnResetView', 'exportHint',     // 复位视图 / 导出提示全文
    ];
    for (const id of moveIds) {
      const el = document.getElementById(id);
      if (!el) continue;
      /* 连同它所在的 <label> 一起搬:标签文案("导出格式""分辨率")是控件的一部分,
       * 只搬 select 会丢掉它叫什么。 */
      const host = el.closest('label') ?? el;
      ctrlBody.appendChild(host);
    }
    panel.appendChild(ctrlSection);
  }

  /* 播放条上的「设置」:一步跳到「播放与导出」分区。
   * 控件要说出自己做什么 —— 改版前这一整条横滑,用户根本不知道右侧还藏着东西。 */
  const settingsBtn = document.createElement('button');
  settingsBtn.type = 'button';
  settingsBtn.className = 'm-settings-btn';
  settingsBtn.title = '导出格式、分辨率、渲染器、适配、背景色、速度';
  settingsBtn.innerHTML =
    '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
    '<path d="M2 3.4h12a.9.9 0 0 1 0 1.8H2a.9.9 0 0 1 0-1.8zm0 3.7h12a.9.9 0 0 1 0 1.8H2a.9.9 0 0 1 0-1.8zm0 3.7h12a.9.9 0 0 1 0 1.8H2a.9.9 0 0 1 0-1.8z"/>' +
    '</svg><span>设置</span>';
  transport?.appendChild(settingsBtn);

  /* ========================================================================
   * 二、舞台悬浮控件(播放 / 适配 + 缩放读数)
   * 两枚按钮都带文字:改版前只有图标,用户看不出那个准星是"复位视图"。
   * ====================================================================== */

  const tools = document.createElement('div');
  tools.className = 'm-stage-tools';
  tools.innerHTML =
    '<div class="m-zoom-badge" aria-live="off">100%</div>' +
    '<button type="button" class="m-tool m-tool-play" title="播放 / 暂停">' +
      '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false" class="m-ico-play">' +
        '<path d="M3.2 1.72v12.56c0 .66.72 1.07 1.29.74l10.3-6.28a.86.86 0 0 0 0-1.48L4.49.98a.86.86 0 0 0-1.29.74z"/>' +
      '</svg>' +
      '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false" class="m-ico-pause" hidden>' +
        '<path d="M4.2 1.3h2.6a.8.8 0 0 1 .8.8v11.8a.8.8 0 0 1-.8.8H4.2a.8.8 0 0 1-.8-.8V2.1a.8.8 0 0 1 .8-.8zm5 0h2.6a.8.8 0 0 1 .8.8v11.8a.8.8 0 0 1-.8.8H9.2a.8.8 0 0 1-.8-.8V2.1a.8.8 0 0 1 .8-.8z"/>' +
      '</svg>' +
      '<span class="m-tool-label">播放</span>' +
    '</button>' +
    '<button type="button" class="m-tool m-tool-fit" title="适配:缩放回 100% 并居中(长按画布同效)">' +
      '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
        '<path d="M2 2h5v1.8H3.8V7H2zm7 0h5v5h-1.8V3.8H9zM2 9h1.8v3.2H7V14H2zm10.2 0H14v5H9v-1.8h3.2z"/>' +
      '</svg>' +
      '<span class="m-tool-label">适配</span>' +
    '</button>';
  stage.appendChild(tools);

  const badge = tools.querySelector<HTMLElement>('.m-zoom-badge')!;
  const toolPlay = tools.querySelector<HTMLButtonElement>('.m-tool-play')!;
  const icoPlay = toolPlay.querySelector<SVGElement>('.m-ico-play')!;
  const icoPause = toolPlay.querySelector<SVGElement>('.m-ico-pause')!;
  const playLabel = toolPlay.querySelector<HTMLElement>('.m-tool-label')!;
  const toolFit = tools.querySelector<HTMLButtonElement>('.m-tool-fit')!;

  /** 缩放读数与播放态:都从"唯一真相"同步过来,不自己维护第二份状态。
   *  zoomInfo 的文本由 main.ts 写过,这里把它搬到舞台右下角(拇指够得着);
   *  播放态读 #btnPlay 的 aria-pressed(由 main.ts 维护)。
   *  播放中**不淡化按钮**(改版前淡化到 34%,用户以为按钮坏了),只换图标与文案。 */
  /* 这个函数在每次视图结算(一帧一次)、以及 200ms 轮询里都会跑,所以它必须是
   * "无变化就一个字节都不写":写 textContent / toggleAttribute 都会让浏览器把这一小块
   * 重新算一遍样式 —— 每帧两三次的无用写入,在高频拖动里就是白白吃掉帧预算。 */
  let lastPlaying: boolean | null = null;
  function syncTools(): void {
    const view = hooks.getView();
    const text = zoomInfo?.textContent?.trim() || Math.round(view.zoom * 100) + '%';
    if (badge.textContent !== text) badge.textContent = text;
    const playing = btnPlay?.getAttribute('aria-pressed') === 'true';
    if (playing !== lastPlaying) {
      lastPlaying = playing;
      icoPlay.toggleAttribute('hidden', !!playing);
      icoPause.toggleAttribute('hidden', !playing);
      playLabel.textContent = playing ? '暂停' : '播放';
    }
  }

  toolPlay.addEventListener('click', () => {
    haptic(6);
    btnPlay?.click();
    requestAnimationFrame(syncTools);
  });
  toolFit.addEventListener('click', () => {
    haptic(6);
    animateViewTo(1, 0, 0);
  });

  /* ========================================================================
   * 三、视图动画(双击缩放 / 复位)
   * ====================================================================== */

  let viewAnim = 0;
  function stopViewAnim(): void {
    if (viewAnim) { cancelAnimationFrame(viewAnim); viewAnim = 0; }
  }

  /* 视图在动(手势 / 惯性 / 补间)时给画布挂的那层独立合成层(见 mobile.css 的
   * .preview-stage.is-interacting)。用"确保 + 收尾"而不是加法计数:任何一条在动视图的
   * 路径都可能被另一条打断(拖到一半触发复位、松手回弹接住惯性),计数会漏;
   * 而这里的状态本来就是二值的 —— 只要还有手指在台上、或者还有动画在跑,就不该摘。 */
  /* 同时在 <html> 上挂一个 is-gesturing:浮动胶囊压在画布下缘(横屏停靠时尤其明显),
   * 而它身上有 backdrop-filter —— 画布每动一帧,那一层就要重算一次背景模糊。
   * 收掉模糊换成不透明底(mobile.css 的「手势期间」那条)是零侵入的:
   * 手势开始 / 结束各写一次类,移动过程里只读类名(状态本来就是二值的)。 */
  function ensureInteracting(): void {
    if (stage.classList.contains('is-interacting')) return;
    stage.classList.add('is-interacting');
    root.classList.add('is-gesturing');
  }
  function settleInteracting(): void {
    if (pts.size !== 0) return;
    stage.classList.remove('is-interacting');
    root.classList.remove('is-gesturing');
  }

  /** 直接补间到目标视图(复位用:缩放与平移各自线性到位) */
  function animateViewTo(zoom: number, panX: number, panY: number): void {
    stopViewAnim();
    const from = hooks.getView();
    const t0 = performance.now();
    const dur = 240;
    const step = (now: number) => {
      const t = clamp((now - t0) / dur, 0, 1);
      const e = easeOutCubic(t);
      hooks.setView(lerp(from.zoom, zoom, e), lerp(from.panX, panX, e), lerp(from.panY, panY, e));
      syncTools();
      if (t < 1) { ensureInteracting(); viewAnim = requestAnimationFrame(step); }
      else { viewAnim = 0; settleInteracting(); }
    };
    viewAnim = requestAnimationFrame(step);
  }

  /** 以屏幕点 (clientX, clientY) 为焦点缩放到目标倍数。
   *  公式与桌面滚轮缩放一致:平移量按「焦点指的那个点保持不动」补偿,
   *  pan' = f*(1-k) + k*pan,其中 k = 目标 / 当前。 */
  function animateZoomAt(clientX: number, clientY: number, target: number): void {
    stopViewAnim();
    const rect = stage.getBoundingClientRect();
    const dx = clientX - rect.left - rect.width / 2;
    const dy = clientY - rect.top - rect.height / 2;
    const from = hooks.getView();
    const t0 = performance.now();
    const dur = 260;
    const step = (now: number) => {
      const t = clamp((now - t0) / dur, 0, 1);
      const e = easeOutCubic(t);
      const zoom = lerp(from.zoom, target, e);
      const k = zoom / from.zoom;
      hooks.setView(zoom, dx * (1 - k) + k * from.panX, dy * (1 - k) + k * from.panY);
      syncTools();
      if (t < 1) { ensureInteracting(); viewAnim = requestAnimationFrame(step); }
      else { viewAnim = 0; settleInteracting(); }
    };
    viewAnim = requestAnimationFrame(step);
  }

  /* ========================================================================
   * 四、触屏手势
   *
   * 监听挂在 document 的捕获阶段而不是 #stage 上:main.ts 里已经有一套
   * 鼠标/指针的缩放平移监听(挂在 #stage 的冒泡阶段)。捕获阶段先于目标阶段触发,
   * 在这里 stopPropagation() 就能把触摸事件整段拦下,不必改 main.ts 的桌面逻辑。
   * 鼠标指针不拦截:模拟器/外接鼠标仍走桌面那套(滚轮缩放、左键拖拽)。
   * ====================================================================== */

  type Pt = { x: number; y: number };
  const pts = new Map<number, Pt>();
  let mode: 'idle' | 'pan' | 'pinch' = 'idle';

  let panStart: Pt = { x: 0, y: 0 };
  let panOrigin: Pt = { x: 0, y: 0 };
  let pinchOrigin = { dist: 1, midX: 0, midY: 0, zoom: 1, panX: 0, panY: 0 };

  let downAt = 0;
  let moved = 0;
  let multiTouched = false;

  let momentum = 0;
  let vel: Pt = { x: 0, y: 0 };
  let lastMove = { x: 0, y: 0, t: 0 };

  let longPress = 0;
  let lastTap = { t: 0, x: 0, y: 0 };
  let tapTimer = 0;

  function stopMomentum(): void {
    if (momentum) { cancelAnimationFrame(momentum); momentum = 0; }
  }

  /* ---------- 舞台矩形缓存 ----------
   * 手势数学要用舞台中心(捏合焦点、越界回弹的补偿点),但 getBoundingClientRect()
   * 是"读布局":它一旦和同一帧里的 setView(写 transform)交替出现,浏览器每帧都要
   * 强制一次样式重算 + 布局 —— 实测单指平移 54 次移动里强制了 78 次布局,压到
   * 手机的 CPU 上就是每帧多花几毫秒。
   * 一次手势里舞台矩形不会变(页面不滚动),所以按需缓存:手势开始时、面板尺寸变化时
   * (拖动把手会改舞台高度)、视口变化时把缓存标脏,下一次用到再重取。 */
  let stageRect = { left: 0, top: 0, width: 0, height: 0, cx: 0, cy: 0 };
  let stageRectDirty = true;
  function stageCenter(): { cx: number; cy: number } {
    if (stageRectDirty) {
      const r = stage.getBoundingClientRect();
      stageRect = {
        left: r.left, top: r.top, width: r.width, height: r.height,
        cx: r.left + r.width / 2, cy: r.top + r.height / 2,
      };
      stageRectDirty = false;
    }
    return { cx: stageRect.cx, cy: stageRect.cy };
  }
  function invalidateStageRect(): void { stageRectDirty = true; }

  /* ---------- 每帧最多结算一次 ----------
   * 触屏的 pointermove 可以到 120-240Hz,而屏幕只画 60-120 帧:逐条事件都去做一次
   * 视图计算 + 写 transform + 同步悬浮控件,等于同一帧重复干几次同样的活,还占住输入
   * 线程。这里只记"手指现在在哪",真正结算放到下一帧。 */
  let moveQueued = 0;
  /* 有没有"还没结算的手指位移"。抬起时的补结算必须看这个标记:
   * 没有它的话,一次长按(手指按住不动,期间视图已经被复位动画改过)会在抬起瞬间
   * 被"按 panOrigin 重新算一遍"覆盖回去 —— 表现就是"长按复位了,一松手又跳回原位"。 */
  let movePending = false;
  function queueMove(): void {
    if (!moveQueued) moveQueued = requestAnimationFrame(flushMove);
  }
  function cancelQueuedMove(): void {
    if (moveQueued) { cancelAnimationFrame(moveQueued); moveQueued = 0; }
  }

  function isTouch(p: PointerEvent): boolean {
    return p.pointerType === 'touch' || p.pointerType === 'pen';
  }

  /** 舞台右下角的悬浮控件不是手势区。
   *  必须拦下来交给按钮自己处理:一旦让 main.ts 的舞台拖拽监听看到这次 pointerdown,
   *  它会对指针 setPointerCapture(舞台),随后 pointerup 的目标变成舞台而不是按钮,
   *  浏览器合成的 click 就落不到按钮上 —— 表现是「按钮点了没反应」。 */
  function inStageTools(t: EventTarget | null): boolean {
    return !!(t as Element | null)?.closest?.('.m-stage-tools');
  }

  function onDown(e: PointerEvent): void {
    if (!isTouch(e)) return;
    if (inStageTools(e.target)) { e.stopPropagation(); return; }
    if (!(e.target as Element | null)?.closest?.('#stage')) return;
    e.stopPropagation();
    e.preventDefault();

    stopMomentum();
    stopViewAnim();
    /* 手势期间给画布挂一层独立合成层(见 mobile.css 的 .is-interacting):
     * 平移不必重绘整幅 SVG。松手就摘掉,不常驻占贴图。 */
    ensureInteracting();
    /* 新的手势从一次干净的量算开始(舞台上一次量是拖面板之前量的,高度已经变了) */
    invalidateStageRect();
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { stage.setPointerCapture(e.pointerId); } catch { /* ignore */ }

    if (pts.size === 1) {
      mode = 'pan';
      multiTouched = false;
      downAt = performance.now();
      moved = 0;
      const v = hooks.getView();
      panStart = { x: e.clientX, y: e.clientY };
      panOrigin = { x: v.panX, y: v.panY };
      lastMove = { x: e.clientX, y: e.clientY, t: downAt };
      vel = { x: 0, y: 0 };
      window.clearTimeout(longPress);
      longPress = window.setTimeout(() => {
        if (mode === 'pan' && moved < 10) {
          longPress = 0;
          haptic(14);
          animateViewTo(1, 0, 0);
        }
      }, 450);
    } else if (pts.size === 2) {
      mode = 'pinch';
      multiTouched = true;
      window.clearTimeout(longPress);
      longPress = 0;
      const v = hooks.getView();
      const arr = Array.from(pts.values());
      const c = stageCenter();
      pinchOrigin = {
        dist: Math.max(1, Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y)),
        midX: (arr[0].x + arr[1].x) / 2 - c.cx,
        midY: (arr[0].y + arr[1].y) / 2 - c.cy,
        zoom: v.zoom,
        panX: v.panX,
        panY: v.panY,
      };
    }
  }

  /* 单指平移:真正写视图的地方。只在 rAF 里调用,一帧一次。 */
  function applyPan(px: number, py: number, now: number): void {
    ensureInteracting();
    const dx = px - panStart.x;
    const dy = py - panStart.y;
    moved = Math.max(moved, Math.hypot(dx, dy));
    if (moved > 10) { window.clearTimeout(longPress); longPress = 0; }
    const v = hooks.getView();
    hooks.setView(v.zoom, panOrigin.x + dx, panOrigin.y + dy);
    syncTools();
    /* 速度采样给松手后的惯性滑行用;停顿超过 80ms 就丢掉旧速度(慢速拖动不该飘) */
    const dt = now - lastMove.t;
    if (dt > 0) {
      if (dt > 80) vel = { x: 0, y: 0 };
      else vel = { x: (px - lastMove.x) / dt, y: (py - lastMove.y) / dt };
      lastMove = { x: px, y: py, t: now };
    }
  }

  /* 双指捏合:同上,一帧一次。舞台中心取缓存,不在移动里读布局。 */
  function applyPinch(): void {
    ensureInteracting();
    const arr = Array.from(pts.values());
    const dist = Math.max(1, Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y));
    const c = stageCenter();
    /* 用当前中点而不是初始中点,双指整体平移就自然成立:
     * 两指同向移动时 ratio≈1、中点位移,公式退化成纯平移。 */
    const midNowX = (arr[0].x + arr[1].x) / 2 - c.cx;
    const midNowY = (arr[0].y + arr[1].y) / 2 - c.cy;
    const ratio = dist / pinchOrigin.dist;
    const zoom = clamp(pinchOrigin.zoom * ratio, ZOOM_MIN / ZOOM_OVER, ZOOM_MAX * ZOOM_OVER);
    const k = zoom / pinchOrigin.zoom;
    hooks.setView(
      zoom,
      midNowX - (pinchOrigin.midX - pinchOrigin.panX) * k,
      midNowY - (pinchOrigin.midY - pinchOrigin.panY) * k
    );
    syncTools();
    moved = Math.max(moved, 20);
  }

  function flushMove(): void {
    moveQueued = 0;
    if (!movePending) return;
    movePending = false;
    if (mode === 'pan' && pts.size === 1) {
      const p = pts.values().next().value as Pt;
      applyPan(p.x, p.y, performance.now());
    } else if (mode === 'pinch' && pts.size >= 2) {
      applyPinch();
    }
  }

  function onMove(e: PointerEvent): void {
    if (!isTouch(e)) return;
    if (inStageTools(e.target)) { e.stopPropagation(); return; }
    if (!pts.has(e.pointerId)) return;
    e.stopPropagation();
    e.preventDefault();

    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });

    /* 只更新"手指在哪"与那两件必须立刻成立的事(长按取消、moved 判据);
     * 视图计算与写 DOM 交给下一帧的 flushMove。 */
    if (mode === 'pan' && pts.size === 1) {
      const p = pts.values().next().value as Pt;
      moved = Math.max(moved, Math.hypot(p.x - panStart.x, p.y - panStart.y));
      if (moved > 10) { window.clearTimeout(longPress); longPress = 0; }
    } else if (mode === 'pinch' && pts.size >= 2) {
      moved = Math.max(moved, 20);
    }
    movePending = true;
    queueMove();
  }

  function onUp(e: PointerEvent): void {
    if (!isTouch(e)) return;
    if (inStageTools(e.target)) { e.stopPropagation(); return; }
    if (!pts.has(e.pointerId)) return;
    e.stopPropagation();
    e.preventDefault();

    /* 抬起常常赶在下一帧之前:先把最后一次移动结算掉,否则画面会停在上上一帧
     * (表现是"松手瞬间画面往回跳一下")。 */
    if (movePending) { cancelQueuedMove(); flushMove(); }

    const wasPinch = mode === 'pinch';
    pts.delete(e.pointerId);
    movePending = false;
    try { stage.releasePointerCapture(e.pointerId); } catch { /* ignore */ }

    if (pts.size >= 1) {
      /* 双指里抬起一根:重锚成单指平移,否则剩下的那根手指会让画面瞬移一次 */
      const rest = Array.from(pts.values())[0];
      const v = hooks.getView();
      mode = 'pan';
      moved = 20;
      multiTouched = true;
      panStart = { x: rest.x, y: rest.y };
      panOrigin = { x: v.panX, y: v.panY };
      lastMove = { x: rest.x, y: rest.y, t: performance.now() };
      vel = { x: 0, y: 0 };
      return;
    }

    /* 全部手指都抬起来了:手势结束,摘掉合成分层与胶囊的临时去模糊(都不常驻) */
    settleInteracting();
    window.clearTimeout(longPress);
    longPress = 0;
    const dur = performance.now() - downAt;

    /* 缩放越界回弹 */
    const v = hooks.getView();
    if (v.zoom < ZOOM_MIN || v.zoom > ZOOM_MAX) {
      const target = clamp(v.zoom, ZOOM_MIN, ZOOM_MAX);
      const k = target / v.zoom;
      const c = stageCenter();
      const fx = e.clientX - c.cx;
      const fy = e.clientY - c.cy;
      haptic(10);
      animateViewTo(target, fx * (1 - k) + k * v.panX, fy * (1 - k) + k * v.panY);
      mode = 'idle';
      return;
    }

    /* 惯性滑行:甩动速度 > 0.25 px/ms 才启动,否则"松手即停" */
    if (!wasPinch && !multiTouched && moved > 10) {
      if (Math.hypot(vel.x, vel.y) > 0.25) startMomentum();
    }

    /* 单击 / 双击 */
    if (!multiTouched && moved < 10 && dur < 260) {
      const now = performance.now();
      const isDouble = now - lastTap.t < 300 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 44;
      if (isDouble) {
        window.clearTimeout(tapTimer);
        tapTimer = 0;
        lastTap.t = 0;
        haptic(10);
        if (v.zoom <= 1.02) animateZoomAt(e.clientX, e.clientY, 2.5);
        else animateViewTo(1, 0, 0);
      } else {
        lastTap = { t: now, x: e.clientX, y: e.clientY };
        /* 延后 220ms 再执行单击动作:双击的前半段就是单击,立即执行会看到一次播放顿挫。
         * 220ms < 双击判定窗口 300ms,所以双击永远来得及取消它。 */
        window.clearTimeout(tapTimer);
        tapTimer = window.setTimeout(() => {
          tapTimer = 0;
          if (performance.now() - lastTap.t >= 200) {
            haptic(6);
            btnPlay?.click();
            requestAnimationFrame(syncTools);
          }
        }, 220);
      }
    }

    mode = 'idle';
    multiTouched = false;
  }

  /** 惯性滑行:按 325ms 时间常数指数衰减,与帧率无关(掉帧时不会滑得更远) */
  function startMomentum(): void {
    stopMomentum();
    let prev = performance.now();
    const step = (now: number) => {
      const dt = Math.min(64, now - prev);
      prev = now;
      const decay = Math.exp(-dt / 325);
      vel = { x: vel.x * decay, y: vel.y * decay };
      const v = hooks.getView();
      hooks.setView(v.zoom, v.panX + vel.x * dt, v.panY + vel.y * dt);
      syncTools();
      if (Math.hypot(vel.x, vel.y) > 0.02) { ensureInteracting(); momentum = requestAnimationFrame(step); }
      else { momentum = 0; settleInteracting(); }
    };
    momentum = requestAnimationFrame(step);
  }

  document.addEventListener('pointerdown', onDown, { capture: true, passive: false });
  document.addEventListener('pointermove', onMove, { capture: true, passive: false });
  document.addEventListener('pointerup', onUp, { capture: true, passive: false });
  document.addEventListener('pointercancel', onUp, { capture: true, passive: false });
  /* 桌面那套双击复位挂在 #stage 上。触屏双击会同时派发 dblclick,
   * 在捕获阶段拦掉它,免得"双击放大"之后又被复位。 */
  document.addEventListener('dblclick', (e) => {
    if ((e.target as Element | null)?.closest?.('#stage')) e.stopPropagation();
  }, { capture: true });
  /* iOS Safari 的私有双指缩放手势(Android WebView 不需要,代价是一个空监听) */
  document.addEventListener('gesturestart', (e) => e.preventDefault(), { capture: true } as any);

  /* ========================================================================
   * 五、面板:把手 + 分区芯片 + 可折叠分区
   * ====================================================================== */

  const grip = document.createElement('div');
  grip.className = 'm-grip';
  grip.setAttribute('role', 'separator');
  grip.setAttribute('aria-label', '拖动调整面板大小,双击在收起与半屏之间切换');
  grip.setAttribute('aria-orientation', 'horizontal');
  grip.setAttribute('aria-valuemin', '0');
  grip.setAttribute('aria-valuenow', '0');
  grip.tabIndex = 0;
  panel.insertBefore(grip, panel.firstChild);

  const tabs = document.createElement('div');
  tabs.className = 'm-tabs';
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', '编辑分区');
  panel.insertBefore(tabs, grip.nextSibling);

  /* ---------- 分区划分 ----------
   * 侧栏在结构上是"一串 h3 标题 + 它们各自的内容",部分区块外面又套了一层
   * <div id="xxxSection">。所以按**直接子元素**分组:
   *   遇到 自身是 h3、或内部含 h3 的子元素 → 开一个新分区;
   *   其余子元素 → 归到当前分区。
   * 隐藏用「不给当前分区以外的节点加 .is-active-sec」实现(CSS 见 mobile.css),
   * 不去写 display —— dl/ul/div 各自的原生 display 必须保留。 */
  interface Sec {
    h3: HTMLElement;
    label: string;
    countEl: HTMLElement | null;
    nodes: HTMLElement[];
  }

  function headingOf(el: HTMLElement): HTMLElement | null {
    if (el.tagName === 'H3') return el;
    return el.querySelector<HTMLElement>(':scope > h3');
  }
  function labelOf(h: HTMLElement): string {
    const preset = h.querySelector('.preset-title');
    if (preset?.textContent) return preset.textContent.trim();
    let s = '';
    for (const n of Array.from(h.childNodes)) if (n.nodeType === 3) s += n.textContent ?? '';
    s = s.trim();
    return s || (h.textContent ?? '').trim();
  }

  function collect(): Sec[] {
    const out: Sec[] = [];
    let cur: Sec | null = null;
    for (const child of Array.from(panel.children) as HTMLElement[]) {
      if (child === grip || child === tabs) continue;
      const h3 = headingOf(child);
      if (h3) {
        /* countEl 必须在插入折叠按钮**之前**取到,否则 querySelector('span')
         * 会命中折叠按钮里的 span,芯片上就会显示"展开"两个字当数量。 */
        const countEl = h3.querySelector<HTMLElement>('span[id$="Count"]') ??
          h3.querySelector<HTMLElement>('.preset-count');
        cur = { h3, label: labelOf(h3), countEl, nodes: [] };
        out.push(cur);
      }
      if (cur) cur.nodes.push(child);
    }
    /* 给每个节点打上分区标记:mobile.css 的「只显示当前分区」规则依赖
     * [data-df-sec]:not(.is-active-sec)。这里必须先写入该标记 ——
     * 只 toggle .is-active-sec 而从不写 data-df-sec,会让隐藏规则永远不命中,
     * 五个分区同时堆在面板里(实测面板 7554px 高、芯片点了也不换内容)。 */
    out.forEach((sec, i) => {
      for (const n of sec.nodes) n.dataset.dfSec = String(i);
    });
    return out;
  }

  let secs: Sec[] = collect();
  let activeIdx = 0;

  /* ---------- 「动画信息」默认折叠 ----------
   * 它是只读信息(规格 / 帧率 / 尺寸),不是可改的控件;展开着占掉面板一屏,
   * 而用户打开面板十有八九是要改文字或颜色。折起来,标题仍在,点一下就能看。 */
  function makeCollapsible(sec: Sec | undefined, defaultOpen: boolean): void {
    if (!sec) return;
    const body = sec.nodes.filter((n) => n !== sec.h3);
    if (!body.length) return;
    sec.h3.classList.add('m-has-toggle');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'm-sec-toggle';
    btn.innerHTML =
      '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M6 2.6 12.9 8 6 13.4z"/></svg>' +
      '<span class="m-sec-toggle-text"></span>';
    const text = btn.querySelector<HTMLElement>('.m-sec-toggle-text')!;
    const apply = (open: boolean): void => {
      for (const n of body) n.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
      text.textContent = open ? '收起' : '展开';
    };
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      haptic(6);
      apply(btn.getAttribute('aria-expanded') !== 'true');
    });
    sec.h3.appendChild(btn);
    apply(defaultOpen);
  }
  makeCollapsible(secs.find((s) => s.label === '动画信息'), false);

  /* ---------- 芯片条 ---------- */
  const isDocked = (): boolean =>
    window.matchMedia('(orientation: landscape), (min-width: 1024px)').matches;

  function visibleSecs(): Sec[] {
    return secs.filter((s) => !s.h3.closest('[hidden]'));
  }

  function renderTabs(): void {
    const vis = visibleSecs();
    if (activeIdx >= vis.length) activeIdx = Math.max(0, vis.length - 1);
    tabs.innerHTML = vis
      .map((s, i) => {
        /* 只取数字:分区标题上的计数是「· 13 个 · 可编辑」这种给一整行用的长句,
         * 原样塞进胶囊会把相邻分区挤出屏幕。 */
        const c = (s.countEl?.textContent ?? '').match(/\d+/)?.[0] ?? '';
        return '<button type="button" role="tab" class="m-tab' + (i === activeIdx ? ' is-active' : '') + '"' +
          ' data-idx="' + i + '" aria-selected="' + (i === activeIdx) + '">' +
          s.label +
          (c ? '<span class="m-tab-count">' + c + '</span>' : '') +
          '</button>';
      })
      .join('');
    tabs.querySelectorAll<HTMLButtonElement>('.m-tab').forEach((b) => {
      b.addEventListener('click', () => setActive(Number(b.dataset.idx), true));
    });
    applyActive();
  }

  function applyActive(): void {
    const vis = visibleSecs();
    const active = vis[activeIdx];
    for (const s of secs) {
      const on = s === active;
      for (const n of s.nodes) n.classList.toggle('is-active-sec', on);
    }
    tabs.querySelectorAll<HTMLButtonElement>('.m-tab').forEach((b, i) => {
      b.classList.toggle('is-active', i === activeIdx);
      b.setAttribute('aria-selected', String(i === activeIdx));
    });
  }

  function setActive(idx: number, scroll: boolean): void {
    if (idx < 0) return;
    activeIdx = idx;
    applyActive();
    /* 切分区时把面板滚回顶部:上一段滚到 3000px 的话,切过去会停在"半截"处 */
    panel.scrollTop = 0;
    /* 面板还收在最小档时顺手展开到半屏,否则「点了一个分区,屏幕上什么都没变」*/
    if (scroll && !isDocked() && snapIdx === 0) {
      snapIdx = 1;
      setSheet(snaps()[1], true);
    }
    if (scroll) {
      const b = tabs.querySelectorAll<HTMLButtonElement>('.m-tab')[idx];
      b?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
      haptic(6);
    }
  }

  renderTabs();

  settingsBtn.addEventListener('click', () => {
    const idx = visibleSecs().findIndex((s) => s.h3 === ctrlHead);
    setActive(idx, true);
  });

  /* 分区数量跟着动画变(弹窗类动画没有形状图层那一节),所以监听 hidden 变化重画芯片。
   * 用 rAF 去抖 + 幂等:重画只在真的有变化时改 DOM,不会自激。 */
  let syncQueued = 0;
  const queueSync = (): void => {
    if (syncQueued) return;
    syncQueued = requestAnimationFrame(() => {
      syncQueued = 0;
      renderTabs();
    });
  };
  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver(queueSync).observe(panel, {
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden'],
    });
  }

  /* ---------- 尺寸:竖屏吸附高度 / 停靠吸附宽度 ---------- */
  function snaps(): number[] {
    const avail = layout.clientHeight || window.innerHeight;
    /* 收起档不能只露"把手 + 芯片 + (被切掉的一键重置)" —— 那样用户会以为面板里没有可编辑内容。
     * 210/168 的下限让 390 宽下露出约 90px 内容、360 宽下约 72px:至少能看到当前分区的第一行。
     * 多出来的高度吃的是舞台里的空信箱区(16:9 画面宽度受限,上下本来就有空白),
     * 画面尺寸不变(实测舞台 418px 时画面仍是 374×210)。 */
    const min = Math.min(210, Math.max(168, avail * 0.34));
    /* 展开档要给预览留够高度:实测 avail-220 时舞台只剩 140px,编辑时看不清效果。
     * 280 的余量刚好够「播放条 + 一行时间轴 + 巴掌大的预览」。 */
    const max = Math.max(min + 40, Math.min(avail * 0.84, avail - 280));
    return [min, (min + max) / 2, max];
  }
  function sideSnaps(): number[] {
    const avail = window.innerWidth;
    const min = 260;
    const max = Math.max(min + 80, Math.min(560, avail - 300));
    return [min, Math.round((min + max) / 2), max];
  }

  /* ---------- 尺寸怎么写进 DOM:行内几何,不碰自定义属性 ----------
   * 改版前这里是 root.style.setProperty('--m-sheet', …) —— 看起来最"干净",
   * 代价却是每改一次就让**整棵文档树**(含 Fluent 组件各自的 shadow 树)重算样式:
   * 本页 1848 个元素,实测 6× CPU(≈ 中低端手机)下一次改值,样式重算 25ms,
   * 拖动把手时 14.3 秒里 13.7 秒主线程都被它吃掉、单次最长 370ms —— 这就是"拖动卡顿"。
   * 直接写 height / flex 只要 0.3ms(同机同倍速实测 1.7ms vs 147ms),
   * 因为只失效这一个盒子的布局,不触发自定义属性继承链上的全量重算。
   *
   * CSS 里的 --m-sheet / --m-side 仍然保留:它们是首屏、旋转与"还没拖过"时的默认值,
   * 行内值只在用户真的拖过 / 吸附过之后才存在(覆盖默认值)。
   * 两个轴向各自清掉另一轴的行内值:竖屏行内高度如果留到停靠模式,会把侧栏顶成整屏高。 */
  function setSheet(h: number, snapping: boolean): void {
    panel.classList.toggle('is-snapping', snapping);
    /* 只写 aria 值,不在拖拽帧里读布局:snaps() 会读 layout.clientHeight,
     * 每帧读一次就会触发布局,直接违背拖把手"零重排"的纪律(见下方注释)。 */
    grip.setAttribute('aria-orientation', 'horizontal');
    grip.setAttribute('aria-valuenow', String(Math.round(h)));
    const px = Math.round(h) + 'px';
    panel.style.width = '';
    panel.style.height = px;
    panel.style.flex = '0 0 ' + px;
    invalidateStageRect();
    if (snapping) window.setTimeout(() => panel.classList.remove('is-snapping'), 320);
  }
  function setSide(w: number, snapping: boolean): void {
    panel.classList.toggle('is-snapping', snapping);
    grip.setAttribute('aria-orientation', 'vertical');
    grip.setAttribute('aria-valuenow', String(Math.round(w)));
    const px = Math.round(w) + 'px';
    panel.style.height = '';
    panel.style.width = px;
    panel.style.flex = '0 0 ' + px;
    invalidateStageRect();
    if (snapping) window.setTimeout(() => panel.classList.remove('is-snapping'), 320);
  }
  function currentSize(): number {
    const r = panel.getBoundingClientRect();
    return isDocked() ? r.width : r.height;
  }
  function applySize(v: number, snapping: boolean): void {
    if (isDocked()) setSide(v, snapping);
    else setSheet(v, snapping);
  }
  function snapList(): number[] {
    return isDocked() ? sideSnaps() : snaps();
  }

  let snapIdx = 0;
  if (!isDocked()) setSheet(snaps()[0], false);

  /* ---------- 把手拖拽:竖屏拖高度,停靠拖宽度 ----------
   * 拖拽期内的三条纪律(都是"不读布局、不重复写"这一件事的不同侧面):
   *   1. 吸附档位在按下时快照一次。原来每条 pointermove 都调 snapList(),
   *      而它读 layout.clientHeight —— 刚写完尺寸又去读布局,浏览器只能当场做一次
   *      全量样式重算 + 布局,一帧的预算直接花光;
   *   2. 每帧最多写一次尺寸(pointermove 可以到 120-240Hz);
   *   3. 松手时把最后一次还没结算的位置补上,再吸附。 */
  interface GripDrag {
    axis: 'y' | 'x';
    start: number;
    startSize: number;
    last: number;
    lastT: number;
    v: number;
    /** 按下时的吸附档位快照:拖拽过程中不再读布局算它 */
    snaps: number[];
    /** 最近一次还没写进 DOM 的手指位置 */
    pending: number | null;
    raf: number;
  }
  let gripDrag: GripDrag | null = null;

  /** 把手位移 → 面板尺寸。两个轴向是同一个式子,方向也一致:
   *  竖屏往上拖 = 变高,停靠时往左拖 = 变宽。
   *  越界允许 36px:手指拖到顶/底时给一点"拉得动"的手感,松手再吸附回边界内。 */
  function applyGrip(d: GripDrag, pos: number): void {
    const lo = d.snaps[0] - 36;
    const hi = d.snaps[d.snaps.length - 1] + 36;
    /* 兜底读一次面板当前量?不需要 —— startSize 与手指位移就能算出目标尺寸 */
    applySize(clamp(d.startSize - (pos - d.start), lo, hi), false);
  }

  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    try { grip.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const docked = isDocked();
    const start = docked ? e.clientX : e.clientY;
    gripDrag = {
      axis: docked ? 'x' : 'y',
      start,
      startSize: currentSize(),
      last: start,
      lastT: performance.now(),
      v: 0,
      snaps: snapList(),
      pending: null,
      raf: 0,
    };
    panel.classList.add('is-dragging');
    panel.classList.remove('is-snapping');
  });

  grip.addEventListener('pointermove', (e) => {
    const d = gripDrag;
    if (!d) return;
    e.preventDefault();
    const pos = d.axis === 'x' ? e.clientX : e.clientY;
    const now = performance.now();
    const dt = now - d.lastT;
    if (dt > 0) d.v = (pos - d.last) / dt;
    d.last = pos;
    d.lastT = now;
    d.pending = pos;
    if (!d.raf) {
      d.raf = requestAnimationFrame(() => {
        const cur = gripDrag;
        if (!cur) return;
        cur.raf = 0;
        const p = cur.pending;
        if (p == null) return;
        cur.pending = null;
        applyGrip(cur, p);
      });
    }
  });

  const endGrip = (e: PointerEvent): void => {
    const drag = gripDrag;
    if (!drag) return;
    gripDrag = null;
    if (drag.raf) { cancelAnimationFrame(drag.raf); drag.raf = 0; }
    /* 松手位置没来得及结算的那一版先落下去,吸附才从"手指真的停住的地方"开始 */
    if (drag.pending != null) { applyGrip(drag, drag.pending); drag.pending = null; }
    panel.classList.remove('is-dragging');
    try { grip.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    const s = snapList();
    const cur = currentSize();
    /* 吸附 = 距离 + 速度:往"变大"方向甩直接进下一档,往"变小"方向甩退一档,
     * 否则取最近的一档。只按距离判会让"快速拖动想展开"变成"弹回原处"。 */
    let best = 0;
    for (let i = 1; i < s.length; i++) if (Math.abs(s[i] - cur) < Math.abs(s[best] - cur)) best = i;
    if (drag.v < -0.35) best = Math.min(s.length - 1, Math.max(best, snapIdx + 1));
    else if (drag.v > 0.35) best = Math.max(0, Math.min(best, snapIdx - 1));
    snapIdx = best;
    applySize(s[best], true);
    haptic(8);
  };
  grip.addEventListener('pointerup', endGrip);
  grip.addEventListener('pointercancel', endGrip);

  /* 双击把手:在"最小"与"半开"之间切换 —— 已经打开时双击收回,否则打开到中途。
   * 触屏上没有 hover,双击是最省事的一次性切换入口。 */
  grip.addEventListener('dblclick', (e) => {
    e.preventDefault();
    e.stopPropagation();
    snapIdx = snapIdx === 0 ? 1 : 0;
    applySize(snapList()[snapIdx], true);
    haptic(8);
  });
  /* 外接键盘也能用把手:A11y 上它是个可聚焦的分隔条 */
  grip.addEventListener('keydown', (e) => {
    const list = snapList();
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { snapIdx = Math.max(0, snapIdx - 1); applySize(list[snapIdx], true); e.preventDefault(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { snapIdx = Math.min(list.length - 1, snapIdx + 1); applySize(list[snapIdx], true); e.preventDefault(); }
  });

  /* 视口变化(旋转 / 键盘弹起 / 地址栏收放 / 分屏):按当前档位重新吸附。
   * 不重吸附的话,旋转后 --m-sheet 还是旧方向的像素值,面板会顶穿或缩成一条缝。 */
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    /* 舞台矩形缓存跟着失效(地址栏收放会改可用高度,和 CSS 变量一样会"过期") */
    invalidateStageRect();
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      snapIdx = clamp(snapIdx, 0, snapList().length - 1);
      applySize(snapList()[snapIdx], false);
      queueSync();
    }, 140);
  });

  /* ========================================================================
   * 六、手势提示(首次进入,几秒后自动淡出)
   * ====================================================================== */

  const hint = document.createElement('div');
  hint.className = 'm-hint';
  hint.innerHTML =
    '<div><b>单指拖动</b>平移 · <b>双指捏合</b>缩放 · <b>双击</b>放大/适配</div>' +
    '<div><b>单击</b>播放暂停 · <b>长按</b>复位视图 · <b>拖动把手</b>展开面板</div>';
  stage.appendChild(hint);

  let hintShown = false;
  try { hintShown = sessionStorage.getItem('dfae.ui.mHint') === '1'; } catch { /* ignore */ }
  if (!hintShown) {
    /* 开始页在前台时先不排期:那 9 秒里用户很可能还在开始页选动画,提示会白白播给
     * 一块被盖住的画布看。等真正进了编辑器再开始计时(dfae:viewchange 由
     * src/start-screen.ts 广播;没挂开始页时 dataset.view 一开始就是 editor)。 */
    const scheduleHint = (): void => {
      window.setTimeout(() => hint.classList.add('is-show'), 1600);
      window.setTimeout(() => {
        hint.classList.remove('is-show');
        try { sessionStorage.setItem('dfae.ui.mHint', '1'); } catch { /* ignore */ }
        /* 淡出之后把节点真的摘掉:它身上挂着 backdrop-filter(10px 模糊),
         * 留在一个会动的画布上方等于常驻一层"每帧都要重算背景"的模糊层。 */
        window.setTimeout(() => hint.remove(), 420);
      }, 9000);
    };
    /* 判据是"不是 editor"而不是"等于 home":本模块在 main.ts 里先于开始页初始化,
     * 此刻 data-view 还没写(开始页初始化时才写并广播)。写成 === 'home' 会让第一屏
     * 永远命中 else 分支,提示照样在开始页背后数完 9 秒。 */
    if (document.documentElement.dataset.view !== 'editor') {
      const onView = (e: Event): void => {
        const detail = (e as CustomEvent<{ view?: string }>).detail;
        if (!detail || detail.view !== 'editor') return;
        window.removeEventListener('dfae:viewchange', onView);
        /* 再等 600ms:进编辑器的 200ms 淡出走完、舞台落定也播过一轮,提示才看得清 */
        window.setTimeout(scheduleHint, 600);
      };
      window.addEventListener('dfae:viewchange', onView);
    } else {
      scheduleHint();
    }
  }

  /* 播放状态由 main.ts 维护,这里跟着它同步悬浮按钮的图标与文案。
   * 用轻量轮询而不是去改 main.ts:200ms 读一次属性的开销可以忽略,却换来零侵入。 */
  window.setInterval(syncTools, 200);
  requestAnimationFrame(syncTools);
}
