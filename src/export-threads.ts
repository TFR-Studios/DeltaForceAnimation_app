/* ============================================================================
 * 导出并发度(src/export-threads.ts)
 * ---------------------------------------------------------------------------
 * 导出走「渲染 → 位图 → 编码」三段流水线:渲染在主线程,位图拷贝与硬件/软件编码
 * 在浏览器自己的线程上。并行度决定同时在飞的帧数与位图化通道数 —— 开得太低,
 * 主线程渲染完一帧要等文件写入;开得太高,4K 帧会把内存与编码器队列一起撑爆。
 *
 * 自动档的取值不是"核数越多越好",而是按实测的瓶颈分布取保守值:
 *   · 手机 / 受内存限制的 WebView:N 恒为 1(逐帧直出,最稳);
 *   · 4 核及以下:1(并行只会抢 CPU,反而更慢);
 *   · 5–8 核:2;9–15 核:3;16 核以上:4(封顶:再高位图队列收益趋零);
 *   · 内存 < 4GB 再降一档,< 2GB 直接 1。
 * 这个函数是纯函数,设置页与导出流程共用,不读 DOM。
 * ========================================================================== */

import type { ExportThreadsPref } from './prefs';

export type ExportConcurrency = {
  /** 实际使用的并行度(1 = 单线程逐帧) */
  lanes: number;
  /** 用户选择:auto 或固定值 */
  requested: ExportThreadsPref;
  /** 本机逻辑线程数 */
  cores: number;
  /** 设备内存(GB),拿不到时按 8 计 */
  memoryGB: number;
  /** 是否按移动端规则强制为 1 */
  mobile: boolean;
  /** 给界面看的一句话:为什么是这个值 */
  reason: string;
};

function deviceMemoryGB(): number {
  const raw = (navigator as unknown as { deviceMemory?: number }).deviceMemory;
  return typeof raw === 'number' && raw > 0 ? raw : 8;
}

function coreCount(): number {
  const n = navigator.hardwareConcurrency;
  return typeof n === 'number' && n > 0 ? n : 4;
}

/** 自动档:按核数与内存取并行度。移动端恒为 1。 */
export function autoExportLanes(cores = coreCount(), memoryGB = deviceMemoryGB(), mobile = false): number {
  if (mobile) return 1;
  let lanes = cores <= 4 ? 1 : cores <= 8 ? 2 : cores <= 15 ? 3 : 4;
  if (memoryGB < 2) lanes = 1;
  else if (memoryGB < 4) lanes = Math.min(lanes, 1);
  else if (memoryGB < 8) lanes = Math.min(lanes, 2);
  return Math.max(1, Math.min(4, lanes));
}

/** 解析最终并行度。设置里关掉并行、或移动端,都返回 1。 */
export function resolveExportConcurrency(opts: {
  pref: ExportThreadsPref;
  parallel: boolean;
  mobile: boolean;
}): ExportConcurrency {
  const cores = coreCount();
  const memoryGB = deviceMemoryGB();
  const mobile = opts.mobile;
  if (!opts.parallel) {
    return { lanes: 1, requested: opts.pref, cores, memoryGB, mobile, reason: '并行导出已关闭' };
  }
  if (mobile) {
    return { lanes: 1, requested: opts.pref, cores, memoryGB, mobile, reason: '移动端逐帧直出最稳' };
  }
  const auto = autoExportLanes(cores, memoryGB, false);
  if (opts.pref === 'auto') {
    return {
      lanes: auto,
      requested: 'auto',
      cores,
      memoryGB,
      mobile,
      reason: '自动:' + cores + ' 线程 / ' + memoryGB + 'GB 内存',
    };
  }
  const lanes = Math.max(1, Math.min(4, opts.pref));
  return { lanes, requested: opts.pref, cores, memoryGB, mobile, reason: '手动指定 ' + lanes + ' 线程' };
}

/** 日志与导出浮层用的一行说明。 */
export function describeConcurrency(c: ExportConcurrency): string {
  return '并行 ' + c.lanes + ' 路 · ' + c.reason;
}
