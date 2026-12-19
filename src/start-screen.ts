/* ============================================================================
 * 应用外壳(src/start-screen.ts):主页 / 编辑器 / 下载列表 / 关于
 *
 * 应用不再"一打开就是编辑器",也不是一块盖住编辑器的开始页 —— 现在是**真正的多页外壳**:
 *   桌面:左侧导航轨(rail)+ 右侧内容区,当前页由 <html data-page> 决定;
 *         视图本身用 [hidden] 切换,编辑器那一块**不销毁**,所以预览画布、时间轴、
 *         导出参数在来回切页时几何与状态都不变(这是能随便切页的前提)。
 *   手机:同一份 DOM,导航轨在 mobile.css 里变成底部标签栏,下载列表整项不出现
 *         (手机落点是系统相册,列表里那套"定位 / 打开 / 重命名"对 content:// 没意义)。
 *
 * 页面职责(刻意划清,避免又把东西堆回主页):
 *   · 主页 —— 只回答"现在要干什么":版本、主操作、上次打开那一套。**不放动画列表**,
 *     选动画是编辑器顶栏触发器 / 动画画廊的事。
 *   · 动画编辑器 —— 原来的 .layout(#viewEditor),预览 + 检查器。
 *   · 图片编辑器 —— #viewImage:按需加载的 PSD 文字编辑器(见 src/image-page.ts)。
 *   · 下载列表 —— 复用既有面板(#downloadsPanel):它已经是完整的下载管理器。
 *   · 设置 —— 功能模块(src/features/settings/feature.ts)。版本 / 检查更新 /
 *     保存目录 / 设备信息 / 制作声明已并入这一页的「关于与更新」卡片;不再有单独的关于页。
 *   · 日志 —— #viewLogs:运行记录 / 类型筛选 / 搜索 / 复制 / 下载(逻辑在 src/logs.ts)。
 *
 * 「关于」不再是一页:旧的 ?view=about、首页「关于与更新」按钮、dfae:navigate 'about'
 * 都按别名落到设置页,并滚到那张卡片上(旧链接不能白屏,也不能停在空白页)。
 *
 * 检查更新:GitCode 优先,失败退 GitHub,解析与版本比较在 src/update-check.ts。
 * 手动检查的入口在设置页,发现新版本时派发 dfae:update-found;本文件只负责
 * "要不要弹全屏提示"与应用内下载安装,以及启动时那一次静默检查。
 * ========================================================================== */

import { checkForUpdate, type Platform } from './update-check';
/* 侧栏「下次启动时是否默认展开」:顶栏按钮 / Ctrl+B 只写运行时键,这个默认值由设置页写。 */
import { readRailDefault } from './prefs';
/* 功能模块系统:注册表负责"有哪些功能"(扫描 src/features/<id>/feature.ts),
 * 这里的页面表 / 路由 / 按需挂载全部按它生成 —— 外壳不认识任何一个具体功能。 */
import { selectFeatures } from './features/registry';
import type { FeatureManifest } from './features/types';
/* 更新检查的结果写进日志页:远程排障时"到底查没查、查到什么"是第一个要回答的问题。 */
import { logs } from './logs';
/* 开发者日志:更新检查的请求源 / 版本 / 失败原因也进原始流 */
import { devEvent } from './devlog';

/** 页面 id 不再写死在这里:核心页 + 注册表扫到的功能模块共同决定路由表
 *  (见 src/features/registry.ts)。删掉一个功能目录,它的 id 与入口一起消失,
 *  不需要回来改这份类型。 */
export type PageId = string;

export type AppShellHooks = {
  /** 手机 / 平板(与 mobile.ts 同一套判定,由 main.ts 的 IS_MOBILE 传进来) */
  isMobile: boolean;
  /** 桌面客户端(Electron / Tauri 桌面):决定渠道文案与更新检查挑哪种安装包 */
  isDesktopApp: boolean;
  /** 主进程下载桥是否存在。外壳已不直接用:保存目录行在设置页里,
   *  它自己看 window.dfaeDownloads。保留在契约里是因为 main.ts 仍在传。 */
  hasExportDir: boolean;
  /** 构建期版本号,桌面端随后用主进程的 getVersion() 覆盖 */
  version: string;
  /** 取主进程信息(版本 / 导出目录),网页版返回 null */
  getInfo: () => Promise<{ version?: string; exportDir?: string } | null>;
  /** 在资源管理器里打开导出目录(同上:设置页直接调桥,外壳保留这个入口以便将来复用) */
  openExportDir: () => Promise<boolean>;
  /** 当前载入的动画 key */
  currentKey: () => string;
  /** 上一次打开的动画 key;没有则空串 */
  lastKey: () => string;
  /** 按 key 取动画中文名(主页"上次打开:…"用) */
  labelOf: (key: string) => string;
  /** 某套动画的封面 URL(主页「继续上次」卡用);缺省时卡片退回中性底 */
  posterOf?: (key: string) => string;
  /** 某套动画的规格短串(编号 · 尺寸 · 帧率),与画廊卡片同一口径 */
  specOf?: (key: string) => string;
  /** 打开某套动画(切换 + 载入数据) */
  open: (key: string) => Promise<void>;
  /** 打开下载列表面板(桌面端才有意义) */
  openDownloads: () => void;
  /** 桌面客户端的更新桥(window.dfaeDesktop);网页 / 手机传 null */
  desktop: unknown;
  /** 真的进到编辑器之后 main.ts 要做的事(舞台落定) */
  onEnterEditor: () => void;
};

export type AppShellApi = {
  /** 切到某一页(导航轨 / 主页按钮 / 代码里都能调) */
  showPage: (page: PageId) => void;
  /** 当前页 */
  currentPage: () => PageId;
};

function errText(e: unknown): string {
  if (e instanceof Error) return e.message || e.name;
  return String(e || '未知错误');
}

export function initAppShell(hooks: AppShellHooks): AppShellApi {
  const root = document.documentElement;
  const viewHome = document.getElementById('viewHome');
  const viewLogs = document.getElementById('viewLogs');
  const viewEditor = document.querySelector<HTMLElement>('.layout');
  const rail = document.getElementById('appRail');

  const navButtons = Array.from(document.querySelectorAll<HTMLElement>('.rail-item'));


  /* ---------- 导航轨的滑动选中块(桌面)----------
   * 选中态不再由每一行自己"啪"地换底色,而是一枚铺满行宽的浅色块从上一行滑到下一行。
   * 元素由 JS 建在 .rail-items 里(手机端不需要,底栏有自己的一套指示条),
   * CSS 里 .has-indicator 只是把行自身的选中底色让位给这枚滑块 —— JS 没跑时退回原样。 */
  const railItemsEl = document.querySelector<HTMLElement>('.rail-items');
  let railIndicator: HTMLElement | null = null;
  let railIndicatorReady = false;
  if (railItemsEl && !hooks.isMobile) {
    railIndicator = document.createElement('span');
    railIndicator.className = 'rail-indicator';
    railIndicator.setAttribute('aria-hidden', 'true');
    railItemsEl.prepend(railIndicator);
    railItemsEl.classList.add('has-indicator');
  }
  function syncRailIndicator(animate = true): void {
    if (!railIndicator || !railItemsEl) return;
    const active = navButtons.find((b) => b.classList.contains('is-active') && !b.hidden);
    if (!active) { railIndicator.style.opacity = '0'; return; }
    if (!animate || !railIndicatorReady) {
      railIndicator.style.transition = 'none';
      railIndicator.style.transform = 'translateY(' + active.offsetTop + 'px)';
      railIndicator.style.height = active.offsetHeight + 'px';
      railIndicator.style.opacity = '1';
      /* 强制读一次布局,让"先落位、后过渡"在同一次任务里成立,首屏不会看到滑块从顶上滑下来。 */
      void railIndicator.offsetHeight;
      railIndicator.style.transition = '';
      railIndicatorReady = true;
      return;
    }
    railIndicator.style.transform = 'translateY(' + active.offsetTop + 'px)';
    railIndicator.style.height = active.offsetHeight + 'px';
    railIndicator.style.opacity = '1';
  }

  const btnOpenEditor = document.getElementById('btnOpenEditor') as HTMLButtonElement | null;
  const btnGoImage = document.getElementById('btnGoImage') as HTMLButtonElement | null;
  const btnGoAbout = document.getElementById('btnGoAbout') as HTMLButtonElement | null;
  const btnGoSettings = document.getElementById('btnGoSettings') as HTMLButtonElement | null;
  const homeChannel = document.getElementById('homeChannel');
  const homeLast = document.getElementById('homeLast');
  const homeRecent = document.getElementById('homeRecent') as HTMLButtonElement | null;
  const homeRecentCover = document.getElementById('homeRecentCover') as HTMLImageElement | null;
  const homeRecentName = document.getElementById('homeRecentName');
  const homeRecentMeta = document.getElementById('homeRecentMeta');
  const homeSwitch = document.getElementById('homeSwitch') as HTMLButtonElement | null;
  const homeEmpty = document.getElementById('homeEmpty');
  const homeSideKicker = document.getElementById('homeSideKicker');
  const btnBrowseAnims = document.getElementById('btnBrowseAnims') as HTMLButtonElement | null;
  const btnOpenEditorText = document.getElementById('btnOpenEditorText');
  const railVersion = document.getElementById('railVersion');

  /* ---------- 页面表:核心页 + 功能模块 ----------
   * 核心页是 index.html 里已有的容器(主页 / 编辑器 / 日志);
   * 功能模块的 <section> 由 ensureFeaturePage 在**第一次进入**时创建 ——
   * 页面 DOM、样式、解析库都等到那一刻才下载。所以这张表是可增长的。
   * 设置页与它的「关于与更新」卡片都在这张表的 settings 一项里,没有独立的关于页。 */
  const pages = new Map<string, HTMLElement>();
  const corePages: Array<[string, HTMLElement | null]> = [
    ['home', viewHome], ['editor', viewEditor], ['logs', viewLogs],
  ];
  for (const [id, el] of corePages) if (el) pages.set(id, el);

  /* 当前环境下出现的功能(手机端会滤掉 platform: 'desktop' 的那两个)。 */
  const features: FeatureManifest[] = selectFeatures({ isMobile: hooks.isMobile });
  const featureById = new Map<string, FeatureManifest>(features.map((f) => [f.id, f] as [string, FeatureManifest]));
  /** 已成功挂载的页面(失败会从集合里删掉,下次进入可重试)。 */
  const featureBooted = new Set<string>();
  /** 每个功能自己的宿主挂载点。 */
  const featureHosts = new Map<string, HTMLElement>();
  /* 「跑在桌面客户端里」与「用的是手机 UI」是两件事,判定必须**移动端优先**。
   * 安卓 APK 里挂着同一个 window.dfaeDesktop 桥接层(它本来就叫这个名字,提供的是"能落盘 /
   * 能开系统浏览器"这一层能力),所以 isDesktopApp 在手机上同样成立 —— 只看它,关于页就会
   * 把手机写成「桌面版」,还露出只有桌面才有的「保存目录」,这正是用户报的"手机上被认成桌面端"。
   * 用户看见的是哪套 UI,版本渠道就写哪一套;平台判定同样手机优先 ——
   * 它决定更新检查去挑 APK 还是 Setup.exe,判错就会把 Windows 安装包塞到手机上。 */
  const desktopClient = hooks.isDesktopApp && !hooks.isMobile;
  /* 桌面端按真实平台分流:macOS 要挑 .dmg,Windows 才挑 Setup.exe。
   * 以前这里一律写 'windows',结果 Mac 用户点「下载更新」拿到的是 exe —— 见 update-check 的
   * pickAsset。platform 来自 preload 暴露的 window.dfaeDesktop.platform(darwin / win32);
   * 桥缺失或是不认识的值时退回 windows,保持旧行为不倒退。 */
  const desktopPlatform = desktopClient && hooks.desktop && typeof (hooks.desktop as any).platform === 'string'
    ? String((hooks.desktop as any).platform) : '';
  const platform: Platform = hooks.isMobile ? 'android'
    : desktopClient ? (desktopPlatform === 'darwin' ? 'macos' : 'windows')
    : 'web';
  const channel = hooks.isMobile ? '手机版' : desktopClient ? '桌面版' : '网页版';

  let currentVersion = hooks.version;
  let current: PageId = 'home';
  let busy = false;
  let checking = false;

  /* ---------- 功能模块:页面容器与按需挂载 ----------
   * 每个功能在第一次被进入时才拥有自己的 <section class="page"> 与宿主 <div>:
   * 容器按清单里的 pageClass / hostClass / hostId 生成(缺省 page-<id> / <id>-host / <id>Mount),
   * 结构与以前写死在 index.html 里的那几段一致 —— 区别只是"谁来创建"。
   * 删掉一个功能目录,index.html 里不会留下孤儿容器,外壳也不用改。 */
  function ensureFeaturePage(man: FeatureManifest): HTMLElement | null {
    const known = pages.get(man.id);
    if (known) { mountFeature(man); return known; }
    const stack = document.querySelector('.app-body');
    if (!stack) return null;
    const section = document.createElement('section');
    section.className = 'page ' + (man.pageClass || 'page-' + man.id);
    section.id = 'view' + man.id.charAt(0).toUpperCase() + man.id.slice(1);
    section.hidden = true;
    section.setAttribute('aria-label', man.title);
    const host = document.createElement('div');
    host.className = man.hostClass || man.id + '-host';
    host.id = man.hostId || man.id + 'Mount';
    section.appendChild(host);
    stack.appendChild(section);
    pages.set(man.id, section);
    featureHosts.set(man.id, host);
    mountFeature(man);
    return section;
  }

  /** 懒加载页面实现。失败只记一行警告并允许下次重试:一个功能挂了不该把外壳带崩。 */
  function mountFeature(man: FeatureManifest): void {
    if (featureBooted.has(man.id)) return;
    const host = featureHosts.get(man.id);
    if (!host) return;
    featureBooted.add(man.id);
    void man.load()
      .then((mod) => mod.mount(host))
      .catch((err) => {
        featureBooted.delete(man.id);
        console.warn('[功能模块] ' + man.title + ' 加载失败:', err);
      });
  }

  /** 页面 id 是否可达:核心页,或本次构建里声明的功能(功能页首次解析时才建容器)。 */
  function knownPage(page: unknown): page is string {
    if (typeof page !== 'string' || !page) return false;
    return pages.has(page) || featureById.has(page);
  }

  /** id → 容器;功能页在第一次解析时创建容器并开始懒加载。 */
  function resolvePage(page: string): HTMLElement | null {
    const hit = pages.get(page);
    if (hit) return hit;
    const man = featureById.get(page);
    return man ? ensureFeaturePage(man) : null;
  }

  /* 主页上的两个功能入口:对应的功能模块不存在时(被删掉 / 本机没有这份源码)一并隐藏,
   * 免得留下"点了没反应"的死按钮。 */
  if (btnGoImage && !featureById.has('image')) btnGoImage.hidden = true;
  if (btnGoSettings && !featureById.has('settings')) btnGoSettings.hidden = true;
  /* 「关于与更新」现在落在设置页:没有设置模块时它就是一个点了没反应的死按钮 */
  if (btnGoAbout && !featureById.has('settings')) btnGoAbout.hidden = true;

  /* ---------- 版本 / 渠道文案 ---------- */
  function paintVersion(): void {
    const v = 'v' + currentVersion;
    if (railVersion) railVersion.textContent = v;
    if (homeChannel) homeChannel.textContent = channel + ' ' + v;
    /* 设置页的版本行与设备快照由它自己读主进程信息(见 src/settings-page.ts) */
  }

  /* ---------- 主页:上次打开的那一套 ----------
   * 主页只放**一张**卡(不放动画列表,见 PRODUCT.md):点它直接进编辑器并载入这套动画,
   * 省掉"进编辑器 -> 开画廊 -> 找上次那套"的三步。没有记录时换成一句能行动的空状态。
   * 信息全部来自 hooks,start-screen 不反向 import main.ts。 */
  function paintHome(): void {
    /* 只认「最近真正用过的」,不拿当前动画兜底:启动时默认载入的那一套用户从没选过,
     * 把它写成"继续上次"会让空状态永远不出现(第一次打开就被误称"上次")。 */
    const key = hooks.lastKey();
    const label = key ? (hooks.labelOf(key) || key) : '';
    if (homeLast) {
      homeLast.hidden = !!key;
      homeLast.textContent = key ? '上次打开:' + label : '';
    }
    /* 主按钮始终是"进入编辑器"这个总入口;右侧卡片才是"继续编辑这一套"。
     * 两者都写「继续编辑」会变成同一句话在两个位置抢注意力(重复 CTA 意图)。 */
    if (btnOpenEditorText) btnOpenEditorText.textContent = '打开动画编辑器';
    if (!key) {
      if (homeRecent) homeRecent.hidden = true;
      if (homeSwitch) homeSwitch.hidden = true;
      if (homeEmpty) homeEmpty.hidden = false;
      if (homeSideKicker) homeSideKicker.textContent = '从这里开始';
      return;
    }
    const poster = hooks.posterOf ? hooks.posterOf(key) : '';
    if (homeRecent) {
      homeRecent.hidden = false;
      homeRecent.setAttribute('aria-label', '继续编辑「' + label + '」');
      homeRecent.classList.toggle('is-no-cover', !poster);
    }
    if (homeSwitch) homeSwitch.hidden = false;
    if (homeEmpty) homeEmpty.hidden = true;
    if (homeSideKicker) homeSideKicker.textContent = '继续上次';
    if (homeRecentName) homeRecentName.textContent = label;
    if (homeRecentMeta) homeRecentMeta.textContent = hooks.specOf ? hooks.specOf(key) : '';
    if (homeRecentCover) {
      if (poster) {
        homeRecentCover.src = poster;
        homeRecentCover.alt = label + ' 的预览封面';
        homeRecentCover.hidden = false;
      } else {
        homeRecentCover.removeAttribute('src');
        homeRecentCover.alt = '';
        homeRecentCover.hidden = true;
      }
    }
  }

  /* ---------- 切页 ----------
   * 视图用 hidden 切换,编辑器不销毁:预览画布、适配、导出参数都保持原样。
   * inert 只加在当前页之外的页上,避免 Tab 顺序钻进看不见的界面。 */
  /* 页面栈:手机端要接系统返回键。
   * 桌面端不接(没有返回键,接了反而让 Alt+← 出现意外行为),手机上:
   *   主页 ← 编辑器 ← 设置 每次切页 pushState,返回键一格一格退,退到主页再按才退出应用。
   * Tauri 的 Android WebView 走的是 canGoBack/goBack,靠的就是这份 history。 */
  const wantHistory = hooks.isMobile;
  let suppressHistory = false;

  /** 「关于」不再是一页:它只是设置页里的一张卡片。旧链接(?view=about)/ 旧事件 /
   *  首页按钮都走这条别名,一律落到设置页并滚到卡片上 —— 页面表里没有 about,
   *  不处理的话就会停在一个不存在的 id 上(白屏 / 无反应)。 */
  const PAGE_ALIAS: Record<string, PageId> = { about: 'settings' };
  const ABOUT_CARD_SELECTOR = '#viewSettings [data-role="aboutCard"]';
  let aboutFocusToken = 0;

  /** 设置页是懒加载的:卡片要等 mountFeature 的 import 完成才存在,所以这里等它出现
   *  再滚 —— 直接 scrollIntoView 会拿到 null。5s 是"放弃"的上限,正常一两帧就到;
   *  等待期间设置页本身已经显示出来,不会停在空白页。 */
  function focusAboutCard(): void {
    const token = ++aboutFocusToken;
    const started = performance.now();
    const attempt = (): void => {
      if (token !== aboutFocusToken) return;
      const card = document.querySelector<HTMLElement>(ABOUT_CARD_SELECTOR);
      if (card) {
        try { card.scrollIntoView({ block: 'start' }); } catch { card.scrollIntoView(); }
        return;
      }
      if (performance.now() - started < 5000) requestAnimationFrame(attempt);
    };
    requestAnimationFrame(attempt);
  }

  function pushPage(page: PageId, mode: 'push' | 'replace' | 'none'): void {
    if (!wantHistory || mode === 'none') return;
    try {
      const url = location.pathname + location.search;
      if (mode === 'replace') history.replaceState({ dfaePage: page }, '', url);
      else if (history.state && history.state.dfaePage === page) history.replaceState({ dfaePage: page }, '', url);
      else history.pushState({ dfaePage: page }, '', url);
    } catch { /* file:// 或沙箱里 pushState 可能被拒,不影响切页 */ }
  }

  window.addEventListener('popstate', (e) => {
    if (!wantHistory) return;
    const raw = e.state && e.state.dfaePage;
    /* 返回目标按当前构建的页面表判定:被删掉的功能自然退化为主页。 */
    const page: PageId = knownPage(raw) ? raw : 'home';
    suppressHistory = true;
    showPage(page, { history: 'none' });
    suppressHistory = false;
  });

  function showPage(page: PageId, opts: { history?: 'push' | 'replace' | 'none' } = {}): void {
    /* 别名先归一:'about' -> 'settings',并记下"进来之后要滚到关于卡片" */
    const focusAbout = page === 'about';
    const targetId = PAGE_ALIAS[page] || page;
    /* resolvePage 对功能页会顺手建容器 + 触发懒加载。 */
    const target = resolvePage(targetId);
    if (!target) {
      /* 别名目标不在(比如设置模块被删掉的构建):退到主页,而不是停在一个空白页。
       * 拼错的 ?view / 未知的 navigate detail 仍由 knownPage 挡在外面。 */
      if (targetId !== 'home') showPage('home', { history: opts.history });
      return;
    }
    const mode = opts.history || 'push';
    /* 历史里存归一之后的页 id:按返回键回来时不必再解析一次别名 */
    if (!suppressHistory) pushPage(targetId, mode);
    const changed = current !== targetId;
    current = targetId;
    root.dataset.page = targetId;
    for (const [id, el] of pages) {
      const on = id === targetId;
      el.hidden = !on;
      el.toggleAttribute('inert', !on);
    }
    for (const b of navButtons) {
      const on = b.dataset.page === targetId;
      b.classList.toggle('is-active', on);
      if (on) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
    /* 手机端:新页面淡入 + 轻微上移;桌面端只给 .page 一档 180ms 的淡入(style.css 里
     * 用 html:not([data-ui='mobile']) 作用域,编辑器 .layout 不参与 —— 那一块一动就会
     * 让人以为画布跳了)。同一页重复点不重播。320ms 后摘类,给两级错峰留完整窗口。 */
    if (changed) {
      target.classList.remove('is-entering');
      void target.offsetWidth; /* 强制回流,让同一个动画能连续播两次 */
      target.classList.add('is-entering');
      window.setTimeout(() => target.classList.remove('is-entering'), 320);
    }
    /* 导航滑块的落点跟着当前页走:放在 rAF 里,量的是这一帧布局完成后的位置。 */
    requestAnimationFrame(() => syncRailIndicator(true));
    if (targetId === 'home') paintHome();
    if (targetId === 'editor') hooks.onEnterEditor();
    /* 关于卡片:等设置页挂载完再滚过去(设备信息由设置页自己在可见时重采) */
    if (focusAbout) focusAboutCard();
    /* 功能页的挂载已经在 resolvePage 里做完了(第一次进入才 import 页面实现)。
     * 这里不再有"每个功能一段 if":新功能只改 src/features/<id>/feature.ts。 */
    /* 旧事件名保留:mobile.ts 的首次手势提示等的是「进编辑器」这一刻。
     * 语义映射:编辑器 = 'editor',其它页 = 'home'(提示只关心"是否在编辑器里")。 */
    try {
      window.dispatchEvent(new CustomEvent('dfae:viewchange', { detail: { view: targetId === 'editor' ? 'editor' : 'home', page: targetId } }));
    } catch { /* 老环境没有 CustomEvent 构造器也无所谓:data-page 是唯一权威 */ }
  }


  /* ---------- 更新:全屏提示 / 应用内下载安装 ----------
   * 检查更新的入口已并入设置页(src/settings-page.ts 的「关于与更新」卡片):
   * 那一页自己调 update-check.ts,发现新版本时派发 dfae:update-found;
   * 本文件只决定"要不要弹全屏提示"(用户明确按了检查,允许再弹一次)。
   *
   * 两种更新形态:
   *   · 桌面安装版:发现新版本 → 「下载并安装」→ 主进程边下边报进度 → 校验(大小 + PE 头)
   *     → detached 启动 NSIS 安装器 → 自己退出;装完由安装器自动拉起新版。
   *   · 其它情况(便携版 / 手机 / 网页):退回「前往下载」,在系统浏览器里打开安装包地址。
   * 进度事件来自主进程(见 electron/main.cjs 的 5c 段),这里只画浮层里那一条。 */
  const AUTO_KEY = 'dfae.ui.autoUpdate.v1';

  let updateAsset: { url: string; name: string } | null = null;
  let downloading = false;
  let canSelfUpdate = false;

  const bridge = hooks.desktop as
    | {
        updateCapabilities?: () => Promise<{ canSelfUpdate?: boolean }>;
        downloadUpdate?: (url: string, name: string) => Promise<{ ok: boolean; path?: string; error?: string }>;
        cancelUpdate?: () => Promise<boolean>;
        installUpdate?: (p: string) => Promise<{ ok: boolean; error?: string }>;
        onUpdateProgress?: (cb: (p: any) => void) => () => void;
      }
    | null;

  async function detectCapabilities(): Promise<void> {
    if (!bridge || typeof bridge.updateCapabilities !== 'function') return;
    try {
      const caps = await bridge.updateCapabilities();
      canSelfUpdate = !!(caps && caps.canSelfUpdate);
    } catch {
      canSelfUpdate = false;
    }
  }

  /* 下载 → 校验 → 启动安装器。失败时保证浮层是开着的,把原因写在说明行上 ——
   * 原关于页那条行内状态随页面一起删掉了,这里不再有第二个反馈出口。 */
  async function downloadAndInstall(): Promise<void> {
    if (!bridge || !updateAsset || downloading || !bridge.downloadUpdate || !bridge.installUpdate) return;
    downloading = true;
    promptBusy = true;
    if (updPrimary) updPrimary.disabled = true;
    hideUpdProgress();
    setUpdProgress(0, '准备下载');
    if (updNoteEl) updNoteEl.textContent = '正在下载安装包…';
    try {
      const res = await bridge.downloadUpdate(updateAsset.url, updateAsset.name);
      if (!res || !res.ok || !res.path) {
        const why = (res && res.error) || '下载失败';
        hideUpdProgress();
        if (!promptOpen) openUpdatePrompt();
        if (updNoteEl) updNoteEl.textContent = '下载失败:' + why + '。可以再试一次,或者前往下载页手动下载。';
        return;
      }
      setUpdProgress(100, '已下载');
      if (updNoteEl) updNoteEl.textContent = '安装包已就绪,正在启动安装程序…';
      const inst = await bridge.installUpdate(res.path);
      if (!inst || !inst.ok) {
        const why = (inst && inst.error) || '启动安装程序失败';
        hideUpdProgress();
        if (!promptOpen) openUpdatePrompt();
        if (updNoteEl) updNoteEl.textContent = '启动安装程序失败:' + why + '。可以稍后手动安装。';
      }
      /* 成功时主进程会退出自己,页面不用再做什么 */
    } catch (e) {
      hideUpdProgress();
      if (!promptOpen) openUpdatePrompt();
      if (updNoteEl) updNoteEl.textContent = '更新失败:' + errText(e);
    } finally {
      downloading = false;
      promptBusy = false;
      if (updPrimary) {
        updPrimary.disabled = false;
        updPrimary.textContent = canSelfUpdate && updateAsset
          ? '下载并安装'
          : isMobileUI() ? '去浏览器下载' : '前往下载页';
      }
      /* 「稍后再说」在下载期间会变成「取消下载」,结束后必须变回去(见 paintUpdatePrompt) */
      if (updLater) updLater.textContent = '稍后再说';
    }
  }

  /* 进度事件:主进程按 120ms 节流推过来。只画浮层那条进度 —— 设置页的状态行
   * 只表达"检查"的三态,不掺下载进度(下载是浮层上的事)。 */
  if (bridge && typeof bridge.onUpdateProgress === 'function') {
    bridge.onUpdateProgress((p) => {
      if (!p || !downloading) return;
      if (p.phase === 'downloading') {
        const text = p.total ? Math.round((p.received / p.total) * 100) + '%' : '下载中';
        setUpdProgress(p.pct || 0, text);
      } else if (p.phase === 'done') {
        setUpdProgress(100, '已下载');
      } else if (p.phase === 'cancelled') {
        hideUpdProgress();
        downloading = false;
        promptBusy = false;
        if (updNoteEl && promptOpen) updNoteEl.textContent = '已取消下载。';
        if (updPrimary) updPrimary.disabled = false;
        if (updLater) updLater.textContent = '稍后再说';
      }
    });
  }

  /* ---------- 全屏更新提示 ----------
   * 发现新版本时盖住整屏,由用户决定「现在更新 / 稍后再说 / 跳过这个版本」。
   * 为什么值得一整屏:版本这件事最怕"用户从没看见"。以前只有关于页里一行小字 + 导航上的
   * 一个小点 —— 自动检查真的发现了新版本,不进关于页的人永远不知道。
   *
   * 两端是两套版式(同一份 DOM,由 <html data-ui> 决定命中哪套 CSS):
   *   · 桌面 —— 居中卡片,与导出浮层同一套浮层语言(遮罩 + 圆角 14 + --shadow-3);
   *   · 手机 —— 占满整屏的面板:顶部品牌标记、正文可滚、动作通栏贴底并避开安全区,
   *     拇指够得着;"稍后"与"跳过"的语义和桌面完全一致。
   * 两端文案的差别只有一句"怎么装":桌面安装版能在应用内下载安装;手机 / 网页只能去浏览器取安装包。
   *
   * 两条纪律:
   *  ① 「跳过这个版本」写进 localStorage:同一版永不再打扰,换版本才会再弹;
   *  ② 自动检查对同一版本只弹一次;手动点「检查更新」是显式动作,允许再弹。 */
  type PendingUpdate = {
    version: string;
    origin: string;
    asset: { url: string; name: string } | null;
    pageUrl: string;
  };
  const SKIP_KEY = 'dfae.ui.skipUpdate.v1';
  const updOverlay = document.getElementById('updateOverlay');
  const updLatestEl = document.getElementById('updLatest');
  const updFromEl = document.getElementById('updFrom');
  const updAssetEl = document.getElementById('updAsset');
  const updNoteEl = document.getElementById('updNote');
  const updProgressEl = document.getElementById('updProgress');
  const updBarEl = document.getElementById('updBar');
  const updFillEl = document.getElementById('updFill');
  const updPctEl = document.getElementById('updPct');
  const updPrimary = document.getElementById('updPrimary') as HTMLButtonElement | null;
  const updLater = document.getElementById('updLater') as HTMLButtonElement | null;
  const updSkip = document.getElementById('updSkip') as HTMLButtonElement | null;
  const updClose = document.getElementById('updClose') as HTMLButtonElement | null;

  let pendingUpdate: PendingUpdate | null = null;
  let promptedFor = '';      // 本会话已经自动弹过的版本
  let promptOpen = false;
  let promptBusy = false;
  let releasePromptFocus: (() => void) | null = null;
  let skippedVersion = '';
  try { skippedVersion = localStorage.getItem(SKIP_KEY) ?? ''; } catch { /* 存不了就只按会话内去重 */ }

  /** 当前是不是"手机那套 UI"。hooks.isMobile 与 mobile.ts 的 resolveMobile 可能不同
   *  (?ui=mobile / localStorage 调试口子),所以两处都认;data-ui 是渲染的既成事实。 */
  function isMobileUI(): boolean {
    return hooks.isMobile || document.documentElement.dataset.ui === 'mobile';
  }

  /* 焦点边界:浮层是模态的,焦点必须留在里面。做法与 main.ts 的 holdFocusInside 相同
   * (浮层里有 Fluent 自定义元素,真正的焦点节点在 shadow DOM 里,自己算 Tab 顺序迟早算错):
   * Tab 两端收口 + focusin 兜底。 */
  function trapFocus(root: HTMLElement): () => void {
    const focusable = (): HTMLElement[] =>
      Array.from(root.querySelectorAll<HTMLElement>(
        'a[href], button, input, select, textarea, fluent-button, fluent-toggle-button, [tabindex]:not([tabindex="-1"])',
      )).filter((el) => !el.hasAttribute('disabled') && !el.hidden && el.getClientRects().length > 0);
    let lastInside: HTMLElement | null = null;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
      const list = focusable();
      if (!list.length) return;
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (active === first || !active || !root.contains(active)) { e.preventDefault(); try { last.focus(); } catch { /* 忽略 */ } }
      } else if (active === last || !active || !root.contains(active)) {
        e.preventDefault();
        try { first.focus(); } catch { /* 忽略 */ }
      }
    };
    const onFocusIn = (e: FocusEvent): void => {
      const t = e.target as HTMLElement | null;
      if (t && root.contains(t)) { lastInside = t; return; }
      const list = focusable();
      if (!list.length) { try { root.focus(); } catch { /* 忽略 */ } return; }
      const back = lastInside === list[list.length - 1] ? list[0] : list[list.length - 1];
      try { back.focus(); } catch { /* 忽略 */ }
      lastInside = back;
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocusIn, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocusIn, true);
    };
  }

  /** 浮层里的进度条:应用内下载安装时唯一的进度出口(原关于页那条已随页面删除)。 */
  function setUpdProgress(pct: number, text?: string): void {
    if (!updProgressEl) return;
    updProgressEl.hidden = false;
    const v = Math.max(0, Math.min(100, Math.round(pct)));
    /* 填充走 transform: scaleX(见 style.css 的 .upd-fill):不触发布局,
     * 与导出 / 数据加载那两条进度条同一个"完成度"语义。 */
    if (updFillEl) updFillEl.style.transform = 'scaleX(' + v / 100 + ')';
    if (updPctEl) updPctEl.textContent = text || v + '%';
    if (updBarEl) {
      updBarEl.setAttribute('aria-valuenow', String(v));
      updBarEl.setAttribute('aria-valuetext', text || v + '%');
    }
  }
  function hideUpdProgress(): void {
    if (updProgressEl) updProgressEl.hidden = true;
    if (updFillEl) updFillEl.style.transform = 'scaleX(0)';
  }

  /** 把"怎么装"写清楚:这是两端唯一的文案差别,也是用户选择时最需要的那条信息。 */
  function paintUpdatePrompt(): void {
    const p = pendingUpdate;
    if (!p) return;
    if (updLatestEl) updLatestEl.textContent = 'v' + p.version;
    if (updFromEl) updFromEl.textContent = '从 v' + currentVersion + ' 升级 · 来源 ' + p.origin;
    if (updAssetEl) {
      updAssetEl.textContent = p.asset
        ? '安装包 ' + p.asset.name
        : '这个发行版没有适用于本机的安装包,将打开发行版页面';
    }
    const mobile = isMobileUI();
    if (updPrimary) {
      updPrimary.textContent = canSelfUpdate && updateAsset
        ? '下载并安装'
        : mobile ? '去浏览器下载' : '前往下载页';
      updPrimary.disabled = promptBusy;
    }
    /* 下载期间「稍后再说」改成「取消下载」:原关于页那枚取消按钮随页面删掉了,
     * 这是应用内下载唯一的中止入口(点它 = 取消这次下载,不关浮层)。 */
    if (updLater) updLater.textContent = downloading ? '取消下载' : '稍后再说';
    if (updNoteEl && !promptBusy) {
      updNoteEl.textContent = canSelfUpdate && updateAsset
        ? '应用内下载并安装,装完会自动打开新版;已导出的视频与保存目录不受影响。'
        : mobile
          ? '在浏览器里下载 APK 后手动安装;已导出的视频保存在系统相册里,不受影响。'
          : '在浏览器里下载安装包;已导出的视频与保存目录不受影响。';
    }
  }

  function openUpdatePrompt(): void {
    if (!updOverlay || !pendingUpdate || promptOpen) return;
    promptOpen = true;
    paintUpdatePrompt();
    updOverlay.hidden = false;
    releasePromptFocus?.();
    releasePromptFocus = trapFocus(updOverlay);
    try { (updPrimary ?? updOverlay).focus(); } catch { /* 忽略 */ }
  }

  function closeUpdatePrompt(): void {
    if (!updOverlay || !promptOpen) return;
    promptOpen = false;
    releasePromptFocus?.();
    releasePromptFocus = null;
    updOverlay.hidden = true;
  }

  /** 检查结果到手后的唯一出口:决定"要不要弹"。force = 用户手动点的检查更新。 */
  function maybePromptUpdate(force: boolean): void {
    const p = pendingUpdate;
    if (!p) return;
    if (skippedVersion && p.version === skippedVersion) return; // 用户说过"这个版本别再问"
    if (!force && promptedFor === p.version) return;           // 自动检查对同一版只弹一次
    /* 导出 / 数据加载正在进行时不抢屏:那两层是 9000 / 9999,在本浮层(8800)之上 ——
     * 弹出来既会被盖住,又会和它们的焦点边界互相拉。设置页那张卡片会如实写"发现新版本",
     * 用户导出完再点「检查更新」,或者下次启动时会看到这里的全屏提示。 */
    const expOv = document.getElementById('exportOverlay');
    if (expOv && !expOv.hidden) return;
    const dlOv = document.getElementById('dataLoading');
    if (dlOv && !dlOv.hidden) return;
    promptedFor = p.version;
    openUpdatePrompt();
  }

  /** 非应用内安装的分支:交给系统浏览器。桌面桥接层有 openExternal(校验 http/https),
   *  手机 / 网页退回 window.open —— 两条路都只是"把链接递出去",不在应用内下载安装包。 */
  function openReleasePage(): void {
    const url = (updateAsset && updateAsset.url) || (pendingUpdate && pendingUpdate.pageUrl) || '';
    if (!url) return;
    const opener = (window as any).dfaeDesktop?.openExternal;
    if (typeof opener === 'function') {
      try { void opener(url); return; } catch { /* 落到 window.open */ }
    }
    try { window.open(url, '_blank', 'noopener'); } catch { /* 被拦就什么也做不了 */ }
  }

  async function onPromptPrimary(): Promise<void> {
    if (promptBusy) return;
    if (canSelfUpdate && updateAsset && bridge) {
      await downloadAndInstall();
      return;
    }
    openReleasePage();
  }

  if (updPrimary) updPrimary.addEventListener('click', () => void onPromptPrimary());
  if (updLater) {
    updLater.addEventListener('click', () => {
      /* 下载中:这一枚是「取消下载」(见 paintUpdatePrompt),点它中止下载并留在浮层上 */
      if (downloading) {
        void bridge?.cancelUpdate?.();
        hideUpdProgress();
        downloading = false;
        promptBusy = false;
        if (updPrimary) updPrimary.disabled = false;
        if (updNoteEl) updNoteEl.textContent = '已取消下载。';
        updLater.textContent = '稍后再说';
        return;
      }
      closeUpdatePrompt();
    });
  }
  if (updClose) updClose.addEventListener('click', closeUpdatePrompt);
  if (updOverlay) {
    updOverlay.addEventListener('click', (e) => {
      if (e.target === updOverlay) closeUpdatePrompt(); // 点遮罩 = 稍后再说
    });
  }
  if (updSkip) {
    updSkip.addEventListener('click', () => {
      const p = pendingUpdate;
      if (p) {
        skippedVersion = p.version;
        try { localStorage.setItem(SKIP_KEY, p.version); } catch { /* 存不了就只记在本会话 */ }
      }
      closeUpdatePrompt();
    });
  }
  /* Esc = 稍后再说。用 keydown 而不是 keyup:与画廊 / 下载列表一致,按下的那一刻就该响应。 */
  document.addEventListener('keydown', (e) => {
    if (!promptOpen || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    closeUpdatePrompt();
  });


  /* ---------- 启动时的静默检查(手动检查的入口在设置页) ----------
   * 设置页自己调 update-check.ts 并画三态;这里只接结果,决定要不要弹全屏提示。
   * 启动时这一次仍然由外壳发:它必须在用户打开任何页面之前发生,
   * 不能等用户点进设置才查。失败静默,只进日志。 */
  async function runAutoCheck(): Promise<void> {
    if (checking) return;
    checking = true;
    try {
      const res = await checkForUpdate({ current: currentVersion, platform });
      if (res.kind === 'available') {
        logs.info('更新', '发现新版本 v' + res.release.version + '(来源 ' + res.origin.label + ')');
        devEvent('update', 'available version=' + res.release.version + ' source=' + res.origin.label, undefined, 'info');
        updateAsset = res.asset ? { url: res.asset.url, name: res.asset.name } : null;
        pendingUpdate = {
          version: res.release.version,
          origin: res.origin.label,
          asset: updateAsset,
          pageUrl: res.release.pageUrl,
        };
        /* 自动检查对同一版本只弹一次;「跳过这个版本」永久不再弹。
         * 设置页那张卡片仍然如实显示"发现新版本"—— 跳过的是打扰,不是信息。 */
        maybePromptUpdate(false);
      } else if (res.kind === 'latest') {
        logs.info('更新', '已是最新版本 v' + res.release.version + '(来源 ' + res.origin.label + ')');
        devEvent('update', 'latest version=' + res.release.version + ' source=' + res.origin.label, undefined, 'debug');
        updateAsset = null;
        pendingUpdate = null;
        closeUpdatePrompt();
      } else {
        logs.warn('更新', '自动检查更新失败: ' + res.message, res.detail ? String(res.detail) : undefined);
        devEvent('update', 'auto check failed: ' + res.message, res.detail ? String(res.detail) : undefined, 'warn');
      }
    } finally {
      checking = false;
    }
  }

  /* 设置页发现新版本时派发 dfae:update-found:把结果接到既有的全屏提示与
   * 应用内下载安装上(手动检查是用户的显式动作,允许对同一版本再弹一次)。 */
  window.addEventListener('dfae:update-found', (e) => {
    const d = (e as CustomEvent<{
      version?: string;
      origin?: string;
      pageUrl?: string;
      asset?: { url: string; name: string } | null;
    }>).detail;
    if (!d || !d.version) return;
    updateAsset = d.asset || null;
    pendingUpdate = {
      version: d.version,
      origin: d.origin || 'GitCode',
      asset: updateAsset,
      pageUrl: d.pageUrl || '',
    };
    /* 能力探测决定"下载并安装"还是"前往下载",必须在开浮层之前完成 */
    void detectCapabilities().then(() => maybePromptUpdate(true));
  });

  /* 自动检查开关:默认开(设置页的「启动时检查更新」写同一个键,下次启动生效)。 */
  let autoCheck = true;
  try { autoCheck = localStorage.getItem(AUTO_KEY) !== 'off'; } catch { /* 忽略 */ }

  /* ---------- 主进程信息(版本以实际在跑的为准) ----------
   * 保存目录 / 运行环境由设置页直接读桥,这里只同步版本号:
   * 自动检查要拿它跟发行版比,拿错号会误判"已是最新"。 */
  void Promise.resolve()
    .then(() => hooks.getInfo())
    .then((info) => {
      if (info && info.version && info.version !== currentVersion) {
        currentVersion = info.version;
        paintVersion();
      }
    })
    .catch(() => { /* 拿不到就用构建期版本 */ });

  /* ---------- 侧边栏收起 / 展开(桌面独占) ----------
   * 状态放在 <html data-rail="collapsed"> 上,与主题、页面同一层级:CSS 只认属性,
   * JS 不直接改元素尺寸,不会出现两套真相。
   *
   * 两个键分工(见 src/prefs.ts):
   *   · dfae.ui.rail.default.v1 —— 下次启动时是否展开,只有设置页写;
   *   · dfae.ui.rail.v1         —— 当前会话的展开态,顶栏按钮 / Ctrl+B 写。
   * 这一次启动按**默认值**初始化,之后手动折叠只写运行时键,不会反过来把设置里的开关关掉。 */
  const railToggle = document.getElementById('railToggle') as HTMLButtonElement | null;
  /** 当前会话的展开态(不是设置页那个默认值) */
  const RAIL_KEY = 'dfae.ui.rail.v1';

  function applyRail(collapsed: boolean, persist = true): void {
    root.dataset.rail = collapsed ? 'collapsed' : 'expanded';
    if (railToggle) {
      railToggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      const label = collapsed ? '展开侧边栏(Ctrl+B)' : '收起侧边栏(Ctrl+B)';
      railToggle.title = label;
      railToggle.setAttribute('aria-label', label);
    }
    if (persist) {
      try { localStorage.setItem(RAIL_KEY, collapsed ? 'collapsed' : 'expanded'); } catch { /* 存不了就算了 */ }
    }
  }
  /* 启动态 = prefs 里那个「下次启动时」的默认值(首次升级从旧键迁移一次,不重置用户现状)。
   * 同一份判定也写在 index.html 的内联脚本里,保证首帧就是对的(不会先折叠再展开)。 */
  let railCollapsed = !readRailDefault();
  applyRail(railCollapsed, false);

  function toggleRail(): void {
    /* 现读 <html data-rail>,而不是用闭包里的 railCollapsed:设置页拨开默认值时
     * 会顺手改当前界面(applyRailExpanded),闭包变量会过期,下一次 Ctrl+B 就会
     * "点一下反而回到原状"。目标态 = 当前态取反:现在收起 → 展开(false),反之收起(true)。
     * 这里写的只是运行时键,不回写「下次启动的默认值」。 */
    const nowCollapsed = root.dataset.rail !== 'expanded';
    railCollapsed = !nowCollapsed;
    applyRail(railCollapsed);
    /* 侧边栏宽度变了 → 编辑器舞台宽度也变了。ResizeObserver 下一帧才跑,
     * 这里主动补一次,切换那一帧就不会看到错位的缩放。
     * 只在**当前就在编辑器**时补:其它页(主页 / 设置 / 日志)里舞台是
     * [hidden] 的,补一次不会重排布局,却会顺着 onEnterEditor 走"隐藏期间建的实例"
     * 分支去重建动画(日志页会多出一组"字体加载/已载入"的假事件,画面也白重建一次)。
     * 真正进编辑器时 showPage 已经会调 onEnterEditor,那一次才是需要的。 */
    if (current === 'editor') hooks.onEnterEditor();
  }
  if (railToggle) railToggle.addEventListener('click', toggleRail);
  window.addEventListener('resize', () => syncRailIndicator(false));
  /* Ctrl/Cmd+B:侧边栏开关的通用手势(输入框里不抢键;手机端没有侧边栏,不生效)。 */
  window.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'b') return;
    const t = e.target as HTMLElement | null;
    if (t && (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable)) return;
    if (hooks.isMobile) return;
    e.preventDefault();
    toggleRail();
  });

  /* ---------- 导航接线 ----------
   * 桌面靠 click 派发就够了;手机端**不信 click**:真机上这条链路会被几件事吃掉 ——
   * 系统手势区压住底边、祖先元素的 pointer capture、某个浮层有透明命中区、
   * 或者 pointerdown 被 preventDefault 后浏览器干脆不合成 click。
   * 所以手机上再加一条 pointerup 兜底:直接按**坐标**反推落点是哪一格,
   * 不依赖 e.target(子元素可能被裁掉)、也不依赖 click 合成。两条路互斥(见 justNavigatedAt)。
   */
  let justNavigatedAt = 0;

  function activateRailItem(page: string | undefined): void {
    if (page === 'downloads') {
      /* 下载列表复用既有面板(它是完整的下载管理器),不是一页 */
      hooks.openDownloads();
      return;
    }
    /* 可达性只看页面表与功能清单 —— 不在这里再列一遍页面 id。 */
    if (!knownPage(page)) return;
    /* 同一页再点一次:手机上按惯例是"回到顶部"(而不是什么都不发生) */
    if (page === current) {
      if (hooks.isMobile) pages.get(page)?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    showPage(page);
  }

  /* ---------- 手机端设备快照:只留"最近一次点击落在哪一格" ----------
   * 设备信息的采集(视口 / 安全区 / 底栏落点 / UA / 内核 / 字体状态)随「关于」页一起
   * 搬进了设置页(src/settings-page.ts 的「关于与更新」→ 设备信息)。
   * 外壳这边只剩一件事:把真实点击的落点写进 <html data-dfae-tap>,设置页读它 ——
   * 两个模块不必互相 import,也不必为了采集再挂一份监听。 */
  function noteTap(text: string): void {
    root.dataset.dfaeTap = text;
  }
  if (rail) {
    rail.addEventListener('click', (e) => {
      /* pointerup 兜底刚处理过这一次点击:别让它再走一遍(否则会 push 两条历史) */
      if (performance.now() - justNavigatedAt < 700) return;
      const btn = (e.target as HTMLElement | null)?.closest<HTMLElement>('.rail-item');
      if (!btn) return;
      activateRailItem(btn.dataset.page);
    });

    if (hooks.isMobile) {
      const hitTest = (x: number, y: number): HTMLElement | null => {
        const items = Array.from(rail.querySelectorAll<HTMLElement>('.rail-item'));
        for (const b of items) {
          const r = b.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return b;
        }
        return null;
      };
      let downAt: { x: number; y: number } | null = null;
      rail.addEventListener('pointerdown', (e) => {
        downAt = { x: e.clientX, y: e.clientY };
      }, { passive: true });
      rail.addEventListener('pointerup', (e) => {
        if (!downAt) return;
        const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
        downAt = null;
        if (moved > 12) return;              /* 手指滑走了:这不是点击 */
        const btn = hitTest(e.clientX, e.clientY);
        noteTap(btn
          ? 'pointerup → ' + btn.dataset.page
          : 'pointerup 落在格子外(' + Math.round(e.clientX) + ',' + Math.round(e.clientY) + ')');
        if (!btn) return;
        justNavigatedAt = performance.now();
        activateRailItem(btn.dataset.page);
      }, { passive: true });
      /* 兜底中的兜底:触摸浏览器的老行为里 pointerup 也可能被裁掉,
       * touchend 里按 changedTouches 的坐标再判一次。重复触发由 justNavigatedAt 挡住。 */
      rail.addEventListener('touchend', (e) => {
        if (performance.now() - justNavigatedAt < 700) return;
        const t = (e.changedTouches && e.changedTouches[0]) || null;
        if (!t) return;
        const btn = hitTest(t.clientX, t.clientY);
        if (!btn) return;
        justNavigatedAt = performance.now();
        activateRailItem(btn.dataset.page);
      }, { passive: true });
    }
  }

  if (btnOpenEditor) {
    btnOpenEditor.addEventListener('click', () => {
      if (busy) return;
      const key = hooks.lastKey() || hooks.currentKey();
      const openIt = key && key !== hooks.currentKey() ? hooks.open(key) : Promise.resolve();
      if (key && key !== hooks.currentKey()) {
        busy = true;
        btnOpenEditor.disabled = true;
        showPage('editor');
        void openIt.finally(() => { busy = false; btnOpenEditor.disabled = false; });
      } else {
        showPage('editor');
      }
    });
  }
  if (btnGoImage) btnGoImage.addEventListener('click', () => showPage('image'));
  if (btnGoAbout) btnGoAbout.addEventListener('click', () => showPage('about'));
  if (btnGoSettings) btnGoSettings.addEventListener('click', () => showPage('settings'));
  /* 上面三个按钮所在的页面可能不存在对应功能模块(见 featureById 判断处),
   * 不存在的已经在初始化时隐藏,这里即使被程序化点一下也会被 resolvePage 拦掉。 */

  /* 设置页里的「关于与更新」等跳转入口统一走这个事件,避免子模块反向 import 本文件(会成环)。
   * 事件只在页面外壳层被监听,detail 必须是合法 PageId。 */
  window.addEventListener('dfae:navigate', (e) => {
    const raw = (e as CustomEvent).detail;
    /* 'about' 是历史事件值:现在按别名落到设置页的关于卡片(见 PAGE_ALIAS)。
     * 其它合法目标 = 当前构建里真的存在的页面(核心页 / 已声明的功能)。 */
    if (raw === 'about') { showPage('about'); return; }
    if (knownPage(raw)) showPage(raw);
  });

  /* 主页右卡:点整张卡 = 进编辑器 + 载入这一套。先切页再载入 —— 切页是即时的,
   * 载入可能要等数据包下载,用户至少先看到编辑器,而不是对着主页等。 */
  if (homeRecent) {
    homeRecent.addEventListener('click', () => {
      const key = hooks.lastKey();
      if (!key || busy) return;
      busy = true;
      homeRecent.disabled = true;
      showPage('editor');
      void Promise.resolve(hooks.open(key)).finally(() => {
        busy = false;
        homeRecent.disabled = false;
      });
    });
  }
  /* 「换一套动画 / 选择动画」:进编辑器后把画廊打开(与斜杠快捷键同一条路径)。
   * 120ms 是有界的等待:切页那一帧舞台还在重新量,立刻开面板会让焦点落在旧布局上。 */
  function openAnimGallery(): void {
    showPage('editor');
    window.setTimeout(() => {
      const trigger = document.getElementById('animTrigger');
      if (trigger instanceof HTMLElement) trigger.click();
    }, 120);
  }
  if (homeSwitch) homeSwitch.addEventListener('click', openAnimGallery);
  if (btnBrowseAnims) btnBrowseAnims.addEventListener('click', openAnimGallery);

  paintVersion();
  paintHome();
  /* 初始页:?view=home|editor|settings|about 显式指定,默认主页。
   * tools/ 下走 puppeteer 的几何脚本要靠 ?view=editor 直接落在编辑器上
   * (它们量的是编辑器几何,主页会把测量全打偏)。
   * ?view=about 是旧链接:落到设置页并滚到关于卡片,不能停在空白页。 */
  let initial: PageId = 'home';
  try {
    const q = new URLSearchParams(location.search).get('view');
    if (q === 'about') initial = 'about';
    /* 任何可达页面都可以用 ?view=<id> 直达(功能页同样),拼错的 id 退回主页。 */
    else if (knownPage(q)) initial = q;
  } catch { /* 读不到参数就用默认页 */ }
  showPage(initial, { history: 'replace' });

  /* 能力探测 + 启动时自动检查。
   * 时机:等首屏稳定 1.2s 再发,避免和加载动画数据抢带宽;
   * 自动化脚本(navigator.webdriver)默认跳过 —— 不该被一次外网请求拖慢,
   * 要测更新链路就加 ?update=1 强制。 */
  void detectCapabilities().then(() => {
    let force = false;
    try { force = new URLSearchParams(location.search).get('update') === '1'; } catch { /* 忽略 */ }
    const automated = (() => { try { return !!navigator.webdriver; } catch { return false; } })();
    if (!autoCheck && !force) return;
    if (automated && !force) return;
    window.setTimeout(() => { void runAutoCheck(); }, 1200);
  });

  return {
    showPage,
    currentPage: () => current,
  };
}
