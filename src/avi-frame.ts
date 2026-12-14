/* ============================================================================
 * 无压缩透明 AVI 的帧编码(src/avi-frame.ts)
 *
 * 为什么单独成一个模块:这是"透明 AVI 到底有没有 alpha、颜色对不对"的唯一一处实现,
 * 必须能被 tools/check-avi-alpha.mjs(纯 Node + esbuild 转译)直接测到 ——
 * 以前它埋在 main.ts 里,只能靠导出一个 5GB 的成片再拿 ffmpeg 反推。
 *
 * 布局:AVI 的 DIB 帧是 **BGRA + 自下而上**(biHeight 为正时原点在左下),
 * 而 canvas 给的是 RGBA + 自上而下,所以这里要同时做通道交换与行翻转。
 *
 * alpha 语义:**直通(straight / unmatted),不预乘**。
 *   · AVI 的 32 位 BI_RGB 在 Windows / ffmpeg / AE / PR 里都被当作"RGB + 独立 alpha";
 *     ffmpeg 解出来是 bgra,AE 的默认解释是 Straight (Unmatted)。
 *   · 旧实现写的是预乘(乘以 alpha),半透明像素的 RGB 被压暗:当成 straight 解释时
 *     边缘发黑、颜色整体偏暗 —— 用户反馈的"透明 AVI 颜色不对"就是这条。
 *   · 预乘只在合成软件内部有意义,不该写进交换文件。
 * ========================================================================== */

/** ImageData(RGBA,自上而下)→ DIB 帧(BGRA,自下而上,alpha 直通)。 */
export function rgbaToBgraBottomUp(img: { data: Uint8ClampedArray | Uint8Array }, w: number, h: number): Uint8Array<ArrayBuffer> {
  const src = img.data;
  const out = new Uint8Array(w * h * 4);
  const rowBytes = w * 4;
  for (let y = 0; y < h; y++) {
    const s = y * rowBytes;
    const d = (h - 1 - y) * rowBytes;
    for (let x = 0; x < rowBytes; x += 4) {
      out[d + x] = src[s + x + 2];     // B
      out[d + x + 1] = src[s + x + 1]; // G
      out[d + x + 2] = src[s + x];     // R
      out[d + x + 3] = src[s + x + 3]; // A(直通,不乘 RGB)
    }
  }
  return out;
}
