/* verify-prores-color.mjs — ProRes 导出颜色回归(常驻;前置:先 npm run dev,脚本吃 dev server 的 __exportCanvas)
 *
 * 背景:prores-wasm-encoder 的 mediabunny 适配层原本靠 CanvasSource → VideoFrame.copyTo({format:'RGBA'})
 * 取像素;Chromium 126 / Electron 31 里 copyTo 的 RGB 格式转换(WebCodecsCopyToRGB)默认关闭,GPU 画布
 * 产出的 BGRA 帧被原样当 RGBA 读出 → 红蓝通道对调(蓝→橙、红→蓝)。脚本在页面加载前把
 * VideoFrame.prototype.copyTo 打补丁成「忽略 format、原样拷贝」,等价旧内核行为,然后驱动真实 UI 导出:
 *   ① 透明背景 + ProRes 4444:解码末帧,与导出合成画布逐像素比色(同序应几乎无差、对调应差很大),
 *      并核对 alpha 通道仍在(半透明像素的 alpha 与画布一致);
 *   ② 不透明背景 + ProRes 422 HQ:同样比色(旧实现连 422 也会对调)。
 * 断言:成片像素颜色与画布同序、alpha 保留、封装/像素格式正确。失败退出码 1。
 *
 * 用法:node tools/verify-prores-color.mjs [--url http://localhost:5173]
 * 产物:release/verify-prores/<case>.mov(供 ffprobe / 人工复核)
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import { findBrowser } from './browser.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_DIR = path.join(ROOT, 'release', 'verify-prores');
const argv = process.argv.slice(2);
const urlArg = argv.indexOf('--url');
const APP_URL = urlArg >= 0 && argv[urlArg + 1] ? argv[urlArg + 1] : 'http://localhost:5173';
const SAMPLE_STEP = 47; // 每 47 个像素抽 1 个

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (detail ? ' — ' + detail : ''));
  if (!ok) failed++;
}

/** 逐样本比较:colored=明显有色且不透明的像素(比色),semi=半透明像素(比 alpha)。 */
function comparePixels(canvas, mov) {
  const res = { colored: 0, same: 0, swap: 0, semi: 0, semiAlphaDiff: 0, transparentCanvas: 0, transparentMov: 0 };
  for (let idx = 0; idx < canvas.length; idx++) {
    const [r, g, b, a] = canvas[idx];
    const [R, G, B, A] = mov[idx];
    if (a < 8) res.transparentCanvas++;
    if (A < 8) res.transparentMov++;
    if (a > 235 && Math.max(r, g, b) - Math.min(r, g, b) >= 60) {
      res.colored++;
      res.same += Math.abs(R - r) + Math.abs(G - g) + Math.abs(B - b);
      res.swap += Math.abs(R - b) + Math.abs(G - g) + Math.abs(B - r);
    }
    if (a >= 24 && a <= 232) {
      res.semi++;
      res.semiAlphaDiff += Math.abs(A - a);
    }
  }
  return res;
}

async function runCase(page, def) {
  const file = path.join(OUT_DIR, def.name + '.mov');
  if (fs.existsSync(file)) fs.unlinkSync(file);
  await page.evaluate(({ transparent, format, profile }) => {
    window.__capturedBlob = null;
    if (!window.__origCreateObjectURL) {
      window.__origCreateObjectURL = URL.createObjectURL;
      URL.createObjectURL = function (blob) {
        if (blob && blob.type && (blob.type.includes('quicktime') || blob.type.includes('x-msvideo'))) window.__capturedBlob = blob;
        return window.__origCreateObjectURL.call(this, blob);
      };
    }
    const res = document.getElementById('selRes');
    if (res && res.options.length) { res.value = res.options[0].value; res.dispatchEvent(new Event('change')); }
    const t = document.getElementById('chkTransparent');
    if (t.checked !== transparent) t.click();
    const f = document.getElementById('selFormat');
    f.value = format; f.dispatchEvent(new Event('change'));
    const p = document.getElementById('selProresProfile');
    if (p) { p.value = profile; p.dispatchEvent(new Event('change')); }
  }, def);

  const t0 = Date.now();
  await page.evaluate(() => document.getElementById('btnExport').click());
  await page.waitForFunction(() => {
    const s = document.getElementById('statusbar').textContent;
    return s.includes('导出完成') || s.includes('导出失败') || s.includes('导出取消');
  }, { timeout: 600000 });
  const status = await page.evaluate(() => document.getElementById('statusbar').textContent);
  const okExport = status.includes('导出完成');
  check(def.name + ' 导出完成', okExport, Math.round((Date.now() - t0) / 1000) + 's · ' + status.slice(0, 60));
  if (!okExport) return;

  const size = await page.evaluate(() => (window.__capturedBlob ? window.__capturedBlob.size : -1));
  const CHUNK = 8 * 1024 * 1024;
  const fd = fs.openSync(file, 'w');
  for (let off = 0; off < size; off += CHUNK) {
    const b64 = await page.evaluate(async ({ off, len }) => {
      const slice = window.__capturedBlob.slice(off, off + len);
      const r = new FileReader();
      return new Promise((res) => { r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(slice); });
    }, { off, len: Math.min(CHUNK, size - off) });
    fs.writeSync(fd, Buffer.from(b64, 'base64'));
  }
  fs.closeSync(fd);

  const probe = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=codec_tag_string,pix_fmt,nb_frames,width,height', '-of', 'default=nw=1', file]).toString();
  const tag = /codec_tag_string=(\S+)/.exec(probe)?.[1] || '';
  const pix = /pix_fmt=(\S+)/.exec(probe)?.[1] || '';
  const nb = Number(/nb_frames=(\d+)/.exec(probe)?.[1] || 0);
  const W = Number(/width=(\d+)/.exec(probe)?.[1] || 0);
  const H = Number(/height=(\d+)/.exec(probe)?.[1] || 0);
  check(def.name + ' 封装格式', tag === def.fourcc, 'codec_tag=' + tag);
  check(def.name + ' 像素格式', def.transparent ? pix.startsWith('yuva444p') : pix === 'yuv422p10le', 'pix_fmt=' + pix);

  const canvasPx = await page.evaluate((step) => {
    const c = window.__exportCanvas;
    if (!c) return null;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const samples = [];
    for (let i = 0; i < d.length; i += 4 * step) samples.push([d[i], d[i + 1], d[i + 2], d[i + 3]]);
    return { w: c.width, h: c.height, samples };
  }, SAMPLE_STEP);
  check(def.name + ' 合成画布可读', !!canvasPx, canvasPx ? canvasPx.w + '×' + canvasPx.h : '需 dev server(DEV 才暴露 __exportCanvas)');
  if (!canvasPx) return;
  if (canvasPx.w !== W || canvasPx.h !== H) {
    check(def.name + ' 尺寸一致', false, '画布 ' + canvasPx.w + 'x' + canvasPx.h + ' 与成片 ' + W + 'x' + H + ' 不一致');
    return;
  }

  const movRaw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'select=eq(n\\,' + (nb - 1) + ')',
    '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 29 });
  const movSamples = [];
  for (let i = 0; i < W * H; i += SAMPLE_STEP) {
    const o = i * 4;
    movSamples.push([movRaw[o], movRaw[o + 1], movRaw[o + 2], movRaw[o + 3]]);
  }
  const st = comparePixels(canvasPx.samples, movSamples);
  const avgSame = st.colored ? st.same / st.colored : 999;
  const avgSwap = st.colored ? st.swap / st.colored : 0;
  check(def.name + ' 有可测的有色像素', st.colored > 50, 'colored=' + st.colored);
  /* 4:4:4 同序误差通常为 0;4:2:2 在锐利彩色边缘有色度抽样误差(实测 ~12,对调则 250+) */
  check(def.name + ' 颜色未对调(同序误差小)', avgSame <= 20, '同序 ' + avgSame.toFixed(1) + ' / 对调 ' + avgSwap.toFixed(1) + '(RGB 三通道差之和)');
  check(def.name + ' 对调假设误差显著更大', avgSwap >= 60 && avgSwap > avgSame * 3, 'swap=' + avgSwap.toFixed(1));
  if (def.transparent) {
    check('透明 4444 保留透明区', st.transparentCanvas > 0 && st.transparentMov > 0, 'transparent samples=' + st.transparentCanvas + '/' + st.transparentMov);
    check('透明 4444 半透明 alpha 未丢', st.semi === 0 || st.semiAlphaDiff / st.semi <= 12,
      st.semi ? ('semi=' + st.semi + ' alpha 平均差 ' + (st.semiAlphaDiff / st.semi).toFixed(1)) : '本帧无半透明像素(跳过)');
  }
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || findBrowser(),
  headless: true,
  userDataDir: `/tmp/agent-profile-${Date.now()}`,
  args: ['--use-mock-keychain', '--no-first-run', '--autoplay-policy=no-user-gesture-required'],
  protocolTimeout: 900000,
});
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  // 模拟 Chromium 126(Electron 31):WebCodecsCopyToRGB 关闭 → copyTo 忽略 format,原样拷贝底层字节
  await page.evaluateOnNewDocument(() => {
    const orig = VideoFrame.prototype.copyTo;
    VideoFrame.prototype.copyTo = function (dest, options) {
      const opts = options ? { ...options } : undefined;
      if (opts) delete opts.format;
      return orig.call(this, dest, opts && Object.keys(opts).length ? opts : undefined);
    };
  });
  await page.goto(APP_URL, { waitUntil: 'networkidle2', timeout: 90000 });
  await page.waitForFunction(() => document.getElementById('statusbar') && document.getElementById('statusbar').textContent.includes('已载入'), { timeout: 60000 });
  console.log('页面已载入动画(' + APP_URL + ')');
  await runCase(page, { name: 'transparent-4444', transparent: true, format: 'prores', profile: '4444', fourcc: 'ap4h' });
  await runCase(page, { name: 'opaque-422hq', transparent: false, format: 'prores', profile: 'hq', fourcc: 'apch' });
} finally {
  await browser.close();
}
console.log(failed ? 'FAILED (' + failed + ')' : 'ALL PASS');
process.exit(failed ? 1 : 0);
