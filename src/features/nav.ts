/* ============================================================================
 * 导航轨构建(src/features/nav.ts)
 *
 * index.html 里的 .rail-items 是**空容器**:这里把核心导航项(CORE_NAV)与
 * 注册表里扫到的功能模块合并成一条导航轨,按 创作 → 工具 → 系统 分组输出。
 *
 * 为什么放在外壳初始化之前(见 main.ts):mobile.ts 会在自己的初始化阶段按
 * .rail-item 量底栏指示条,并且在手机端移除「下载列表」这一格。导航必须先存在,
 * 它量到的才是真实格子。
 *
 * 注意升级顺序:生成的是原生 <button>,紧接着交给 ui-upgrade 换成 <fluent-button>
 * (导航行的样式靠 ::part(content));替换会让节点引用失效,所以升级之后一律按
 * 选择器重新取,外壳里的点击监听挂在 #appRail 上(事件委托),不受替换影响。
 * ========================================================================== */
import { upgradeButtons } from '../ui-upgrade';
import { CORE_NAV, GROUP_LABEL, type CoreNavItem } from './core-nav';
import type { FeatureGroup, FeatureManifest } from './types';
import { compareFeatureOrder, selectFeatures } from './registry';

export type NavEnv = {
  isMobile: boolean;
  /** 桌面端有下载面板能力才显示「下载列表」这一格。 */
  hasDownloads: boolean;
};

type NavEntry = {
  id: string;
  title: string;
  group: FeatureGroup;
  order: number;
  icon: string;
  action?: CoreNavItem['action'];
  /** 来自功能模块(而不是核心导航),排障时能一眼区分。 */
  feature?: boolean;
};

function svgIcon(paths: string): string {
  return '<svg class="bi" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"'
    + ' stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'
    + paths + '</svg>';
}

/** data-page 的值 → 导航按钮 id。历史脚本(#navIcons / #navAudio / #navSettings /
 *  #navDownloads)与 mobile.css(按 id / data-page 隐藏手机端不用的格子)都依赖它。 */
export function navButtonId(id: string): string {
  return 'nav' + id.charAt(0).toUpperCase() + id.slice(1);
}

function entryFromCore(item: CoreNavItem): NavEntry {
  return { id: item.id, title: item.title, group: item.group, order: item.order, icon: item.icon, action: item.action };
}

function entryFromFeature(f: FeatureManifest): NavEntry {
  return { id: f.id, title: f.title, group: f.group, order: f.order, icon: f.icon, feature: true };
}

/** 当前环境下的全部导航条目(核心 + 功能)。外壳的路由表也按它取页面 id。 */
export function navEntries(env: NavEnv): NavEntry[] {
  const core = CORE_NAV
    .filter((item) => !(item.desktopOnly && env.isMobile))
    .map(entryFromCore);
  const features = selectFeatures({ isMobile: env.isMobile }).map(entryFromFeature);
  return core
    .concat(features)
    /* 「下载列表」是桌面能力:没有下载面板时整格不出现(手机端落点是系统相册)。 */
    .filter((e) => !(e.action === 'downloads' && !env.hasDownloads))
    .sort(compareFeatureOrder);
}

export function initAppNav(env: NavEnv): NavEntry[] {
  const host = document.querySelector<HTMLElement>('.rail-items');
  if (!host) return [];

  const entries = navEntries(env);
  host.innerHTML = '';
  let lastGroup: FeatureGroup | null = null;
  for (const entry of entries) {
    if (entry.group !== lastGroup) {
      lastGroup = entry.group;
      const label = document.createElement('span');
      label.className = 'rail-group';
      label.setAttribute('aria-hidden', 'true');
      label.textContent = GROUP_LABEL[entry.group];
      host.appendChild(label);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rail-item';
    btn.dataset.page = entry.id;
    btn.id = navButtonId(entry.id);
    btn.title = entry.title;
    if (entry.feature) btn.dataset.feature = entry.id;
    if (entry.action === 'downloads') btn.dataset.action = 'downloads';
    btn.innerHTML = svgIcon(entry.icon) + '<span>' + entry.title + '</span>';
    host.appendChild(btn);
  }

  /* 原生按钮 → Fluent 按钮(见 ui-upgrade.ts)。替换后节点引用会变,调用方要重新取。 */
  upgradeButtons(host);
  return entries;
}
