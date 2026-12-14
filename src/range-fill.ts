/* ============================================================================
 * 滑杆的"已选进度"(src/range-fill.ts)
 * ---------------------------------------------------------------------------
 * style.css 里 `input[type=range]` 的轨道与滑块是自绘的(4px 胶囊 + 13px 圆点),
 * 浏览器原生那条"已选部分"因此没画了,改由 `--range-fill` 表达。
 *
 * 这是应用里**唯一**的滑杆填充口径:动画编辑器的侧栏(文字 / 图标 / 音量 / 时间轴)、
 * 图片编辑器(结算图 / 干员名片)全部调这里,不要再各写一份 `--imged-fill` 之类的私有变量 ——
 * 两份变量会出现"拖动时填充不动 / 两条轨道风格不一致"这种只有截图才看得出、代码里查不到的偏差。
 * ========================================================================== */

/** 按当前值算出已选比例,写进元素的 --range-fill(值没变就不碰样式,避免无谓重算)。 */
export function syncRangeFill(el: HTMLInputElement): void {
  const min = Number(el.min || 0);
  const max = Number(el.max || 100);
  const v = Number(el.value || 0);
  const pct = max > min ? Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100)) : 0;
  const next = Math.round(pct * 10) / 10 + '%';
  if (el.style.getPropertyValue('--range-fill') !== next) el.style.setProperty('--range-fill', next);
}

/** 一次性重算一批滑杆(整栏重画之后调用)。 */
export function syncAllRangeFills(root: ParentNode = document): void {
  for (const el of root.querySelectorAll('input[type="range"]')) {
    if (el instanceof HTMLInputElement) syncRangeFill(el);
  }
}
