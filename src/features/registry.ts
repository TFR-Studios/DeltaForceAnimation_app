/* ============================================================================
 * 功能注册表(src/features/registry.ts)
 *
 * 唯一的"功能清单"来源:**扫描源码目录**。Vite 的 import.meta.glob 在构建期把
 * src/features/<id>/feature.ts 全部列出来(eager 只拉"声明"这一层,页面实现仍然
 * 由各模块自己的 load() 懒加载)。
 *
 * 因此:
 *   · 新增功能 = 新建 src/features/<id>/feature.ts,不用改外壳、不用改 index.html;
 *   · 删除功能 = 删掉那个目录,导航入口、路由、页面容器一起消失,构建照旧通过;
 *   · 没有 feature.ts 的目录(比如本机专属模块被移走后留下的空目录)会被忽略。
 * ========================================================================== */
import type { FeatureGroup, FeatureManifest } from './types';
import { GROUP_ORDER } from './core-nav';

type ManifestModule = { default?: unknown };

/* eager:true —— 声明层必须同步可用,否则导航轨要等异步导入完才长出来。
 * 这里只导入 feature.ts 本身;它除了类型与 load 的 import() 之外不要写重代码。 */
const DISCOVERED = import.meta.glob<ManifestModule>('./*/feature.ts', { eager: true });

function isManifest(v: unknown): v is FeatureManifest {
  const m = v as Partial<FeatureManifest> | null;
  return !!m
    && typeof m.id === 'string' && m.id.length > 0
    && typeof m.title === 'string' && m.title.length > 0
    && typeof m.order === 'number'
    && typeof m.icon === 'string'
    && typeof m.load === 'function';
}

function normalize(mod: ManifestModule | undefined, path: string): FeatureManifest | null {
  const raw = mod ? mod.default : undefined;
  if (!isManifest(raw)) {
    console.warn('[功能模块] 声明无效,已跳过:' + path + '(需要 export default 一个 FeatureManifest)');
    return null;
  }
  /* 目录名与 id 必须一致:导航按钮 / 挂载点 / 路由都按 id 生成,
   * 不一致时"删文件入口消失"这条性质会变得难以推理。 */
  const dir = path.replace(/^\.\//, '').split('/')[0];
  if (dir !== raw.id) {
    console.warn('[功能模块] 目录名与 id 不一致:' + path + '(id=' + raw.id + '),已跳过');
    return null;
  }
  return raw;
}

/** 全部已声明的功能(按分组 → order 排序;与平台无关)。 */
export const ALL_FEATURES: FeatureManifest[] = (() => {
  const list: FeatureManifest[] = [];
  const seen = new Set<string>();
  for (const [path, mod] of Object.entries(DISCOVERED)) {
    const man = normalize(mod, path);
    if (!man) continue;
    if (seen.has(man.id)) {
      console.warn('[功能模块] id 重复,已跳过后一个:' + man.id);
      continue;
    }
    seen.add(man.id);
    list.push(man);
  }
  return sortFeatures(list);
})();

function groupRank(g: FeatureGroup): number {
  const i = GROUP_ORDER.indexOf(g);
  return i < 0 ? GROUP_ORDER.length : i;
}

/** 导航 / 注册表共用的排序:先分组(创作 → 工具 → 系统),再按 order,最后按 id。 */
export function compareFeatureOrder(
  a: { group: FeatureGroup; order: number; id: string },
  b: { group: FeatureGroup; order: number; id: string },
): number {
  const byGroup = groupRank(a.group) - groupRank(b.group);
  if (byGroup !== 0) return byGroup;
  if (a.order !== b.order) return a.order - b.order;
  return a.id.localeCompare(b.id);
}

export function sortFeatures(list: FeatureManifest[]): FeatureManifest[] {
  return list.slice().sort(compareFeatureOrder);
}

export type FeatureEnv = {
  /** 手机 / 平板:platform 为 'desktop' 的功能不出现。 */
  isMobile: boolean;
};

/** 当前环境下应该出现的功能(导航轨与路由共用这一份判据)。 */
export function selectFeatures(env: FeatureEnv): FeatureManifest[] {
  return ALL_FEATURES.filter((f) => !(f.platform === 'desktop' && env.isMobile));
}

export function featureById(id: string): FeatureManifest | undefined {
  return ALL_FEATURES.find((f) => f.id === id);
}
