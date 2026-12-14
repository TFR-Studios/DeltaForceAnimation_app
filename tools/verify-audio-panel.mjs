/* 音效面板回归(常驻):自定义上传 / 试听 / 音量 / 恢复内置 / 无声动画的注入 / 手机端入口。
 *
 * 覆盖:
 *   1. 出厂音效的动画:徽标「内置」、名字带「出厂音效」、没有「恢复内置」;
 *   2. 上传一段 WAV:徽标「自定义」、显示时长与体积、音频资源的 p 变成 blob:、
 *      「恢复内置」出现、状态栏有反馈;
 *   3. 音量滑杆:读数跟着变、change 之后落盘到 dfae.audio.gain.v1;
 *   4. 试听:按钮变「停止」再自己回到「试听」;
 *   5. 恢复内置:徽标回「内置」、资源地址不再指向 blob;
 *   6. 出厂无声的动画(地图标题):初始「无音效」+ 试听禁用;上传后现场补一条 ty:6 音频层;
 *      恢复后又摘掉(数据与出厂一致);
 *   7. 手机端:上传入口 >= 40px 命中区、accept 带 audio、**没有 capture**、
 *      说明里不出现「拖」(手机没有拖放)、分区芯片里有「音效」。
 *
 * 自带静态服务直接吃 dist/(先 npm run build);需要本机 Chrome / Edge。
 * 用法:node tools/verify-audio-panel.mjs [--url http://127.0.0.1:5173/]
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const CHROME = process.env.CHROME_PATH || [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  (process.env.LOCALAPPDATA || '') + '\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => p && fs.existsSync(p));
if (!CHROME) { console.error('NO_BROWSER'); process.exit(2); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
let failures = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failures++;
  checks.push((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  -> ' + extra : ''));
};

/* ---------- 静态服务(与 electron/main.cjs 同一口径:dist 当站点根,只用 http 源) ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.psd': 'application/octet-stream',
};
const ROOT = path.resolve(import.meta.dirname, '..', 'dist');
function startServer() {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '') || 'index.html';
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end('not found'); return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** 1 秒 440Hz 单声道 16bit WAV 夹具(uploadFile 要一个真实文件) */
function writeWavFixture() {
  const rate = 44100;
  const n = rate;
  const data = Buffer.alloc(44 + n * 2);
  data.write('RIFF', 0); data.writeUInt32LE(36 + n * 2, 4); data.write('WAVE', 8);
  data.write('fmt ', 12); data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22); data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34);
  data.write('data', 36); data.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 6000), 44 + i * 2);
  }
  const file = path.join(os.tmpdir(), 'dfae-audio-fixture.wav');
  fs.writeFileSync(file, data);
  return file;
}

const server = arg('url') ? null : await startServer();
const ORIGIN = arg('url') || 'http://127.0.0.1:' + server.address().port + '/';
const FIXTURE = writeWavFixture();

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  /* 首套动画是 11MB JSON + 613 帧,解析与建树会把主线程占住好几十秒 ——
   * protocolTimeout 用默认值(180s)时 evaluate 会先超时。 */
  protocolTimeout: 900000,
  args: ['--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required'],
});

/* 等首套动画真的建好实例。判据用实例自己的 isLoaded,不读状态栏文案 ——
 * 文案会随后续动作变化(上传 / 恢复 / 试听都写状态栏),拿它当"载入完成"的信号太脆。 */
async function waitLoaded(page) {
  await page.waitForFunction(() => !document.getElementById('app-loading'), { timeout: 300000, polling: 200 });
  await page.waitForFunction(() => !!window.__anim && window.__anim.isLoaded === true, { timeout: 300000, polling: 200 });
  await sleep(600);
}

async function switchAnim(page, key) {
  await page.evaluate(() => { window.__prevAnim = window.__anim; });
  await page.select('#selAnim', key);
  await page.waitForFunction((k) => document.getElementById('selAnim').value === k
    && window.__anim && window.__anim !== window.__prevAnim && window.__anim.isLoaded,
  { timeout: 240000, polling: 200 }, key);
  await sleep(600);
}

const audioState = (page) => page.evaluate(() => ({
  badge: document.getElementById('audioBadge').textContent,
  name: document.getElementById('audioName').textContent,
  meta: document.getElementById('audioMeta').textContent,
  resetHidden: document.getElementById('btnAudioReset').hidden,
  tryDisabled: document.getElementById('btnAudioTry').disabled,
  tryText: document.getElementById('btnAudioTry').textContent,
  gain: document.getElementById('audioGainVal').textContent,
  note: document.getElementById('audioNote').textContent,
  status: document.getElementById('statusbarText').textContent,
  assets: (window.__anim && window.__anim.animationData ? (window.__anim.animationData.assets || []) : [])
    .map((a) => String(a.p || '')),
  audioLayers: (window.__anim && window.__anim.animationData ? (window.__anim.animationData.layers || []) : [])
    .filter((l) => l && l.ty === 6).length,
}));

try {
  /* ================= 桌面 ================= */
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 960 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 200)); });
  await page.goto(ORIGIN + '?view=editor', { waitUntil: 'domcontentloaded', timeout: 180000 });
  await waitLoaded(page);

  let s = await audioState(page);
  check('首屏音效区块存在且显示内置音效', s.badge === '内置' && /出厂音效/.test(s.name), s.badge + ' / ' + s.name);
  check('内置音效时没有「恢复内置」', s.resetHidden === true);
  check('内置音效时可以试听', s.tryDisabled === false);

  /* 上传 */
  const input = await page.$('#audioFile');
  await input.uploadFile(FIXTURE);
  await page.waitForFunction(() => document.getElementById('audioBadge').textContent === '自定义', { timeout: 30000, polling: 100 });
  await sleep(700);
  s = await audioState(page);
  check('上传后徽标变自定义', s.badge === '自定义', s.badge);
  check('上传后显示文件名', s.name === 'dfae-audio-fixture', s.name);
  check('上传后显示时长与体积', /^0:01 · \d+KB$/.test(s.meta), s.meta);
  check('上传后出现「恢复内置」', s.resetHidden === false);
  check('音频资源指向 blob:', s.assets.some((p) => p.startsWith('blob:')), s.assets.filter((p) => p.startsWith('blob:')).length + ' 个');
  check('状态栏报告已换音效', /音效已换成/.test(s.status), s.status);
  check('数据里仍是一条音频层(未重复注入)', s.audioLayers === 1, String(s.audioLayers));

  /* 音量 */
  await page.evaluate(() => {
    const el = document.getElementById('audioGainRange');
    el.value = '140';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  s = await audioState(page);
  check('音量读数跟随滑杆', s.gain === '140%', s.gain);
  const stored = await page.evaluate(() => localStorage.getItem('dfae.audio.gain.v1'));
  check('音量落盘到 dfae.audio.gain.v1', stored === '1.4', String(stored));

  /* 试听 */
  await page.click('#btnAudioTry');
  await page.waitForFunction(() => document.getElementById('btnAudioTry').textContent === '停止', { timeout: 5000, polling: 50 })
    .then(() => check('试听开始(按钮变停止)', true))
    .catch(() => check('试听开始(按钮变停止)', false));
  await page.waitForFunction(() => document.getElementById('btnAudioTry').textContent === '试听', { timeout: 8000, polling: 100 })
    .then(() => check('试听自然结束(按钮回到试听)', true))
    .catch(() => check('试听自然结束(按钮回到试听)', false));

  /* 恢复内置 */
  await page.click('#btnAudioReset');
  await page.waitForFunction(() => document.getElementById('audioBadge').textContent === '内置', { timeout: 20000, polling: 100 })
    .then(() => check('恢复内置后徽标回内置', true))
    .catch(() => check('恢复内置后徽标回内置', false));
  await sleep(600);
  s = await audioState(page);
  check('恢复内置后资源不再指向 blob', !s.assets.some((p) => p.startsWith('blob:')), s.assets.filter((p) => p.startsWith('blob:')).join(','));
  check('恢复内置后「恢复内置」收起', s.resetHidden === true);

  /* 出厂无声的动画:地图标题 */
  await switchAnim(page, 'maptitle');
  s = await audioState(page);
  check('无声动画显示「无音效」', s.badge === '无音效', s.badge);
  check('无声动画时试听禁用', s.tryDisabled === true);
  const before = s.audioLayers;
  const input2 = await page.$('#audioFile');
  await input2.uploadFile(FIXTURE);
  await page.waitForFunction(() => document.getElementById('audioBadge').textContent === '自定义', { timeout: 30000, polling: 100 });
  await sleep(700);
  s = await audioState(page);
  check('无声动画上传后徽标变自定义', s.badge === '自定义', s.badge);
  check('无声动画现场补了音频层', s.audioLayers === before + 1, before + ' -> ' + s.audioLayers);
  check('补的音频资源指向 blob', s.assets.some((p) => p.startsWith('blob:')), '');
  await page.click('#btnAudioReset');
  await page.waitForFunction(() => document.getElementById('audioBadge').textContent === '无音效', { timeout: 20000, polling: 100 })
    .then(() => check('无声动画恢复后回到「无音效」', true))
    .catch(() => check('无声动画恢复后回到「无音效」', false));
  await sleep(500);
  s = await audioState(page);
  check('恢复后注入的音频层被摘掉', s.audioLayers === before, before + ' vs ' + s.audioLayers);
  check('整页没有脚本错误', errs.length === 0, errs.slice(0, 3).join(' | '));

  /* ================= 手机端 ================= */
  const m = await browser.newPage();
  /* UA 也要给成手机:IS_MOBILE 叠加了「UA 关键字 / UA-CH mobile 位 / 粗指针 + 多触点」三重信号,
   * 只把视口设小并不会让主线程认自己是手机(文案与体积上限都按 IS_MOBILE 走)。 */
  await m.setUserAgent('Mozilla/5.0 (Linux; Android 13; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36');
  await m.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const mErrs = [];
  m.on('pageerror', (e) => mErrs.push(String(e.message).slice(0, 160)));
  await m.goto(ORIGIN + '?ui=mobile&view=editor', { waitUntil: 'domcontentloaded', timeout: 180000 });
  await waitLoaded(m);
  /* 手机面板是分区折叠的:先切到「音效」那一格,卡片才是可见的(隐藏分区的高是 0) */
  await m.evaluate(() => {
    const tab = [...document.querySelectorAll('.m-tabs .m-tab')].find((b) => /音效/.test(b.textContent || ''));
    if (tab) tab.click();
  });
  await sleep(700);
  const mob = await m.evaluate(() => {
    const file = document.getElementById('audioFile');
    const up = document.getElementById('audioUpload');
    const chip = [...document.querySelectorAll('.m-tabs .m-tab')].map((b) => (b.textContent || '').trim());
    return {
      hasCapture: file.hasAttribute('capture'),
      accept: file.getAttribute('accept') || '',
      uploadH: up ? Math.round(up.getBoundingClientRect().height) : 0,
      note: document.getElementById('audioNote').textContent || '',
      chips: chip,
    };
  });
  check('手机端输入框没有 capture', mob.hasCapture === false);
  check('手机端 accept 含 audio', /audio/.test(mob.accept), mob.accept);
  check('手机端上传入口 >= 40px', mob.uploadH >= 40, String(mob.uploadH));
  check('手机端说明里不提拖放', mob.note.indexOf('拖') < 0, mob.note);
  check('手机端分区芯片里有「音效」', mob.chips.some((c) => c.indexOf('音效') >= 0), mob.chips.join('/'));
  check('手机端没有脚本错误', mErrs.length === 0, mErrs.slice(0, 3).join(' | '));
} finally {
  await browser.close();
  if (server) server.close();
}

console.log(checks.join('\n'));
console.log('\n' + (failures === 0 ? 'ALL PASS (' + checks.length + ')' : failures + ' FAILED / ' + checks.length));
process.exit(failures === 0 ? 0 : 1);
