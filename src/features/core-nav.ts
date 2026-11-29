/* ============================================================================
 * 外壳自带的核心导航项(src/features/core-nav.ts)
 *
 * 只放"应用骨架"本身:主页 / 动画编辑器 / 日志 / 下载列表 / 关于。
 * 它们是外壳的一部分(index.html 里已经有页面容器),不参与功能模块的懒加载。
 * 其它入口 —— 图片编辑器、设置、以及本机专属的音频 / 图标提取 —— 全部来自
 * src/features/<id>/feature.ts,由注册表扫描得到。
 *
 * icon 与 FeatureManifest.icon 同一套写法:24×24 线性 SVG 的内容。
 * ========================================================================== */
import type { FeatureGroup } from './types';

export type CoreNavItem = {
  /** 页面 id;'downloads' 不是页面,而是一个动作(打开下载面板)。 */
  id: string;
  title: string;
  group: FeatureGroup;
  order: number;
  icon: string;
  /** 只在桌面客户端出现(手机底栏没有这一格)。 */
  desktopOnly?: boolean;
  /** 点击后不切页,交给外壳的钩子处理。 */
  action?: 'downloads';
};

export const CORE_NAV: CoreNavItem[] = [
  {
    id: 'home', title: '主页', group: 'create', order: 10,
    icon: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  },
  {
    id: 'editor', title: '动画编辑器', group: 'create', order: 20,
    icon: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 9.003a1 1 0 0 1 1.517-.859l4.997 2.997a1 1 0 0 1 0 1.718l-4.997 2.997A1 1 0 0 1 9 14.996z"/>',
  },
  {
    id: 'logs', title: '日志', group: 'system', order: 210,
    icon: '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  },
  {
    id: 'downloads', title: '下载列表', group: 'system', order: 215, action: 'downloads',
    icon: '<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>',
  },
  {
    id: 'about', title: '关于', group: 'system', order: 220,
    icon: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  },
];

/** 分组的中文标签;导航轨展开时显示在组首,收起时只留一条细分隔线。 */
export const GROUP_LABEL: Record<FeatureGroup, string> = {
  create: '创作',
  tools: '工具',
  system: '系统',
};

/** 分组顺序固定:创作 → 工具 → 系统。 */
export const GROUP_ORDER: FeatureGroup[] = ['create', 'tools', 'system'];
