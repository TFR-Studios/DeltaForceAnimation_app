/* ============================================================================
 * 功能模块契约(src/features/types.ts)
 *
 * 应用里"一个功能"= 一个目录 src/features/<id>/,目录里至少有一个 feature.ts:
 * 它只声明"我是谁、挂在导航轨哪一组、怎么懒加载",真正的页面实现放在同目录的
 * page.ts(或别的模块)里,由 load() 在第一次进入时下载。
 *
 * 关键约束:**外壳不认具体功能**。导航轨的按钮、页面的 <section> 挂载点、路由表
 * 全部由注册表(src/features/registry.ts)按这里的声明生成。所以删掉整个功能目录,
 * 它的入口就随之消失,构建与类型检查都不受影响 —— 这就是"模块化"的可验证标准。
 * ========================================================================== */

/** 导航轨分组:创作(每天用)/ 工具(素材提取)/ 系统(日志、下载、设置)。 */
export type FeatureGroup = 'create' | 'tools' | 'system';

/** all = 全端可用;desktop = 只在桌面客户端出现(手机 / 网页的导航轨里不生成)。 */
export type FeaturePlatform = 'all' | 'desktop';

/** 页面模块对外的唯一接口:拿到宿主挂载点,自己渲染整页。 */
export type FeatureModule = {
  mount: (host: HTMLElement) => void | Promise<void>;
};

/** 一个功能模块的声明。 */
export type FeatureManifest = {
  /** 页面 id,同时是导航按钮的 data-page 与挂载 id 的来源(不要带空格 / 大写)。 */
  id: string;
  /** 导航轨上的中文名。 */
  title: string;
  group: FeatureGroup;
  /** 同一组内的排序值(小的在前)。留 10 的倍数,方便插新功能。 */
  order: number;
  /** 24×24 线性图标的 SVG 内容(不含外层 <svg>,线条色由 CSS 的 currentColor 决定)。 */
  icon: string;
  platform?: FeaturePlatform;
  /** 页面容器 <section> 的类名,默认 page-<id>。 */
  pageClass?: string;
  /** 宿主 <div> 的类名,默认 <id>-host。 */
  hostClass?: string;
  /** 宿主 <div> 的 id,默认 <id>Mount。 */
  hostId?: string;
  /** 第一次进入时才执行:返回页面的挂载函数。 */
  load: () => Promise<FeatureModule>;
};
