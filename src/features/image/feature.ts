/* ============================================================================
 * 功能模块:图片编辑器(src/features/image/feature.ts)
 *
 * 本文件是这个功能的**唯一入口**:声明导航位置与懒加载方式。
 * 删掉整个 src/features/image/ 目录,导航轨里的「图片编辑器」与对应路由一起消失,
 * 构建与类型检查都不受影响(注册表按目录扫描,见 ../registry.ts)。
 * * ========================================================================== */
import type { FeatureManifest } from '../types';

const feature: FeatureManifest = {
  id: 'image',
  title: '图片编辑器',
  group: 'create',
  order: 30,
  icon: '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  /* 历史命名:图片编辑器的容器与宿主沿用 #viewImage / .imged-host / #imgedMount
   * (image-page.ts 与 image-page.css 都按这三个名字定位),不要改成 imageMount。 */
  pageClass: 'page-image',
  hostClass: 'imged-host',
  hostId: 'imgedMount',
  load: () => import('../../image-page').then((m) => ({ mount: () => m.initImagePage() })),
};

export default feature;
