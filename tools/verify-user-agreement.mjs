#!/usr/bin/env node
/* ============================================================================
 * 常驻回归:用户协议门禁(src/agreement.ts + src/agreement-content.ts)
 * ---------------------------------------------------------------------------
 * 前置:先 npm run build(脚本自带静态服务,直接吃 dist/,不依赖 dev server)。
 * 用法:node tools/verify-user-agreement.mjs [--verbose] [--out release/agreement]
 * 退出码 0 = 全过。
 *
 * 覆盖:
 *   A 首次启动门禁:加载层收起后弹出、正文可滚动且初始未到底、输入框与按钮禁用、
 *     背景 inert / 根滚动锁定、'/'(开画廊)与 Ctrl+B(折侧栏)等快捷键不漏到编辑器;
 *   B 真实滚轮滚动:中途不解锁,滚到底(容差内贴底)才解锁输入框;
 *     确认句只在协议正文最末尾出现一次,初始不在可见区域、底部不重复展示、无复制按钮,
 *     不可选中;copy / cut / paste / drop 事件全部被拦截;
 *   C 确认句校验:错句 / 缺字 / 多一个句号都不放行,逐字输入正确句子后才启用按钮;
 *     并验证正文特别说明「只是不要向别人提及本软件和制作者,发布作品仍须标明原作者」;
 *   D 同意并继续:写 localStorage(version / acceptedAt / confirmed)、解除 inert、
 *     刷新后不再弹门禁、设置页「查看协议」回看模式与 Esc 关闭、焦点回设置按钮;
 *   E 版本升级:旧版本记录不被承认,重新弹出;损坏记录同样不放行;
 *   F 不同意:切到退出提示、主对话框隐藏、背景仍锁死、不写同意记录;
 *     重新阅读会重置滚动与输入;退出按钮调用 dfaeWindow.close() 并给出兜底提示;
 *   G 手机 390×844 与矮横屏 844×390:对话框不出视口、无横向溢出、正文可滚动、
 *     操作控件在视口内且命中高度达标;手机端同样可完成确认;
 *   H 旧内核(Hook 掉 :state 与 shadowRoot,按 verify-old-kernel-boot 的口径):
 *     协议照常出现并可完成确认,没有未捕获异常;
 *   I localStorage 不可用:仍可在本次会话同意并进入,刷新后重新要求确认。
 * ========================================================================== */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DIST = path.join(ROOT, 'dist');
const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const VERBOSE = args.includes('--verbose');
const OUT = path.resolve(ROOT, arg('out', 'release/agreement'));
fs.mkdirSync(OUT, { recursive: true });

const PHRASE = '我不会在其他地方提及本软件和制作者';
const STORE_KEY = 'dfae.agreement.v1';
const VERSION = '1.0';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  (process.env.LOCALAPPDATA || '') + '/Google/Chrome/Application/chrome.exe',
].filter(Boolean);
const CHROME = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!CHROME) { console.error('NO_BROWSER'); process.exit(2); }
if (!fs.existsSync(path.join(DIST, 'index.html'))) { console.error('缺少 dist/index.html,先跑 npm run build'); process.exit(2); }

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.bmp': 'image/bmp', '.wasm': 'application/wasm',
  '.psd': 'application/octet-stream', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.txt': 'text/plain; charset=utf-8',
};

function startServer() {
  const server = http.createServer((req, res) => {
    let rel = decodeURIComponent((req.url || '/').split('?')[0]);
    if (rel === '/') rel = '/index.html';
    const file = path.resolve(DIST, '.' + rel);
    if (!file.startsWith(DIST)) { res.writeHead(403); return res.end('forbidden'); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(buf);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(name, ok, detail) {
  if (!ok) failures++;
  if (!ok || VERBOSE) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (!ok && detail !== undefined ? '   ' + JSON.stringify(detail) : ''));
}
function section(title) { console.log('\n[' + title + ']'); }

/* 兼容旧内核的模拟钩子:与 tools/verify-old-kernel-boot.mjs 同一口径。 */
const legacyHook = () => {
  const orig = CSS.supports.bind(CSS);
  CSS.supports = function (a, b) {
    try { if (String(a).indexOf(':state(') >= 0) return false; } catch (e) { /* noop */ }
    return orig(a, b);
  };
  try { delete ElementInternals.prototype.shadowRoot; } catch (e) { /* noop */ }
};
const noStorageHook = () => {
  const fail = function () { throw new Error('storage disabled'); };
  try {
    Storage.prototype.getItem = fail;
    Storage.prototype.setItem = fail;
  } catch (e) { /* noop */ }
};

const probe = () => {
  const q = (s) => document.querySelector(s);
  const overlay = q('#dfaeAgreement');
  const dialog = q('[data-agr="dialog"]');
  const bye = q('[data-agr="bye"]');
  const scroll = q('[data-agr="scroll"]');
  const input = q('[data-agr="input"]');
  const agree = q('[data-agr="agree"]');
  const rect = (el) => {
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1), right: +b.right.toFixed(1), bottom: +b.bottom.toFixed(1) };
  };
  const vis = (el) => !!el && !el.hidden && el.getClientRects().length > 0;
  const bg = [...document.body.children]
    .filter((e) => e !== overlay && !['SCRIPT', 'STYLE', 'LINK', 'TEMPLATE'].includes(e.tagName))
    .map((e) => ({ tag: e.tagName, id: e.id || '', cls: typeof e.className === 'string' ? e.className.slice(0, 36) : '', inert: e.hasAttribute('inert') }));
  /* 真正承载交互的三块骨架:顶栏 / 主区 / 状态栏。body 上还散落着 main.ts 追加的
   * 装饰性 svg(滤镜宿主)与 aria 播报 span,它们不参与指针或键盘交互,不要求 inert。 */
  const bgMain = [...document.querySelectorAll('body > header.topbar, body > .app-body, body > #statusbar')]
    .map((e) => ({ cls: typeof e.className === 'string' ? e.className.slice(0, 36) : '', inert: e.hasAttribute('inert') }));
  let stored = null;
  try { stored = localStorage.getItem('dfae.agreement.v1'); } catch (e) { stored = 'ERR'; }
  const active = document.activeElement;
  return {
    exists: !!overlay,
    hidden: overlay ? overlay.hidden : true,
    mode: overlay ? overlay.dataset.mode || '' : '',
    reached: overlay ? overlay.dataset.reached : '',
    matched: overlay ? overlay.dataset.matched : '',
    dialogVisible: vis(dialog),
    byeVisible: vis(bye),
    gateVisible: vis(q('[data-agr="gate"]')),
    reviewVisible: vis(q('[data-agr="review"]')),
    closeHidden: q('[data-agr="close"]') ? q('[data-agr="close"]').hidden : null,
    scroll: scroll ? { top: Math.round(scroll.scrollTop), client: scroll.clientHeight, height: scroll.scrollHeight, max: scroll.scrollHeight - scroll.clientHeight } : null,
    progressWidth: q('[data-agr="progressFill"]') ? q('[data-agr="progressFill"]').style.width : '',
    progressText: q('[data-agr="progressText"]') ? q('[data-agr="progressText"]').textContent : '',
    inputDisabled: input ? input.disabled : null,
    inputValue: input ? input.value : '',
    inputPlaceholder: input ? input.placeholder : '',
    inputState: input ? input.dataset.state || '' : '',
    inputInvalid: input ? input.getAttribute('aria-invalid') : '',
    agreeDisabled: agree ? agree.disabled : null,
    hint: q('[data-agr="hint"]') ? q('[data-agr="hint"]').textContent : '',
    hintState: q('[data-agr="hint"]') ? q('[data-agr="hint"]').dataset.state || '' : '',
    finalPhrase: q('[data-agr="finalPhrase"]') ? q('[data-agr="finalPhrase"]').textContent : '',
    finalRect: rect(q('[data-agr="finalPhrase"]')),
    finalSelect: q('[data-agr="finalPhrase"]') ? getComputedStyle(q('[data-agr="finalPhrase"]')).userSelect || getComputedStyle(q('[data-agr="finalPhrase"]')).webkitUserSelect || '' : '',
    finalInView: (() => {
      const f = q('[data-agr="finalPhrase"]');
      const sEl = q('[data-agr="scroll"]');
      if (!f || !sEl) return false;
      const a = f.getBoundingClientRect();
      const b = sEl.getBoundingClientRect();
      return a.top < b.bottom - 2 && a.bottom > b.top + 2;
    })(),
    finalInScroll: (() => { const f = q('[data-agr="finalPhrase"]'); const sEl = q('[data-agr="scroll"]'); return !!f && !!sEl && sEl.contains(f); })(),
    copyButtons: overlay ? overlay.querySelectorAll('[data-agr="copy"], .agr-copy').length : 0,
    phraseCount: overlay ? (overlay.textContent.split('我不会在其他地方提及本软件和制作者').length - 1) : 0,
    phraseInFooter: (() => { const foot = q('.agr-foot'); return !!foot && foot.textContent.includes('我不会在其他地方提及本软件和制作者'); })(),
    hasAuthorCredit: (() => { const sEl = q('[data-agr="scroll"]'); const t = sEl ? sEl.textContent : ''; return t.includes('原作者') && t.includes('素材出处'); })(),
    hasOnlyMentionClarify: (() => { const sEl = q('[data-agr="scroll"]'); const t = sEl ? sEl.textContent : ''; return t.includes('只是要求你不要向别人提及本软件和制作者') && t.includes('标明原作者'); })(),
    reviewText: q('[data-agr="reviewState"]') ? q('[data-agr="reviewState"]').textContent : '',
    exitHintHidden: q('[data-agr="exitHint"]') ? q('[data-agr="exitHint"]').hidden : null,
    exitHint: q('[data-agr="exitHint"]') ? q('[data-agr="exitHint"]').textContent : '',
    dialog: rect(dialog), bye: rect(bye), scrollRect: rect(scroll), inputRect: rect(input),
    agreeRect: rect(agree), declineRect: rect(q('[data-agr="decline"]')),
    closeRect: rect(q('[data-agr="close"]')),
    vw: innerWidth, vh: innerHeight,
    docOverflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    dialogOverflowX: dialog ? dialog.scrollWidth - dialog.clientWidth : 0,
    rootLocked: document.documentElement.classList.contains('agreement-open'),
    bg,
    bgMain,
    activeInOverlay: !!overlay && !!active && overlay.contains(active),
    activeAgr: active && active.dataset ? active.dataset.agr || '' : '',
    stored,
    page: document.documentElement.dataset.page || '',
    pickerOpen: (() => { const p = document.getElementById('animPicker'); return !!p && !p.hidden; })(),
    rail: document.documentElement.dataset.rail || '',
  };
};

const { server, port } = await startServer();
const BASE = 'http://127.0.0.1:' + port + '/';
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'shell', args: ['--no-sandbox', '--disable-gpu', '--force-device-scale-factor=1'] });

async function waitLoaded(page) {
  await page.waitForFunction(() => {
    const el = document.getElementById('app-loading');
    return !el || el.classList.contains('is-hidden');
  }, { timeout: 120000, polling: 250 });
}
async function waitGate(page) {
  await page.waitForFunction(() => {
    const el = document.getElementById('dfaeAgreement');
    return !!el && !el.hidden;
  }, { timeout: 20000, polling: 100 });
}
async function waitOverlayHidden(page) {
  await page.waitForFunction(() => {
    const el = document.getElementById('dfaeAgreement');
    return !el || el.hidden;
  }, { timeout: 8000, polling: 80 });
}
async function fresh(opts = {}) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e && e.message || e).slice(0, 220)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 220)); });
  if (opts.mobile) await page.setViewport({ width: opts.width, height: opts.height, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  else await page.setViewport({ width: opts.width || 1480, height: opts.height || 940, deviceScaleFactor: 1 });
  /* 自动化环境默认跳过门禁(见 src/agreement.ts 的 isAutomationGateSkipped);
   * 本脚本专门验证协议,所以显式要求弹出。 */
  await page.evaluateOnNewDocument(() => { window.__DFAE_AGREEMENT_TEST__ = true; });
  if (opts.hook) await page.evaluateOnNewDocument(opts.hook);
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitLoaded(page);
  return { ctx, page, errors };
}

async function scrollRectCenter(page) {
  const r = await page.evaluate(() => {
    const el = document.querySelector('[data-agr="scroll"]');
    const b = el.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + Math.min(b.height / 2, 160) };
  });
  await page.mouse.move(r.x, r.y);
  return r;
}
async function wheelN(page, dy) {
  await page.mouse.wheel({ deltaY: dy });
  await sleep(160);
}
async function wheelUntilUnlocked(page) {
  for (let i = 0; i < 24; i++) {
    await wheelN(page, 700);
    const unlocked = await page.evaluate(() => !document.querySelector('[data-agr="input"]').disabled);
    if (unlocked) return true;
  }
  return false;
}
async function scrollToBottomByScript(page) {
  await page.evaluate(() => { const el = document.querySelector('[data-agr="scroll"]'); el.scrollTop = el.scrollHeight; });
  await sleep(120);
}
async function clearInput(page) {
  await page.focus('[data-agr="input"]');
  await page.keyboard.down('Control');
  await page.keyboard.press('a');
  await page.keyboard.up('Control');
  await page.keyboard.press('Backspace');
  await sleep(60);
}
async function typeIntoInput(page, text) {
  await page.focus('[data-agr="input"]');
  await page.keyboard.sendCharacter(text);
  await sleep(80);
}
async function clickAgr(page, role) {
  const p = await page.evaluate((r) => {
    const el = document.querySelector('[data-agr="' + r + '"]');
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  }, role);
  if (!p) throw new Error('找不到控件 ' + role);
  await page.mouse.click(p.x, p.y);
  await sleep(120);
}
async function evaluateAgree(page, phrase) {
  await page.evaluate((text) => {
    const s = document.querySelector('[data-agr="scroll"]');
    s.scrollTop = s.scrollHeight;
  });
  await sleep(120);
  await page.evaluate((text) => {
    const i = document.querySelector('[data-agr="input"]');
    i.value = text;
    i.dispatchEvent(new Event('input', { bubbles: true }));
  }, phrase);
  await sleep(80);
  await page.evaluate(() => document.querySelector('[data-agr="agree"]').click());
  await sleep(120);
}
const inViewport = (r, vw, vh, tol = 1.5) => !!r && r.x >= -tol && r.y >= -tol && r.right <= vw + tol && r.bottom <= vh + tol;
const bgAllInert = (s) => s.bgMain.length === 3 && s.bgMain.every((b) => b.inert);
const bgNoneInert = (s) => s.bgMain.length === 3 && s.bgMain.every((b) => !b.inert);

let acceptedAt = '';

/* ========================================================================== */
section('A/B/C/D 桌面首次启动 → 滚动 → 输入 → 同意 → 刷新 → 设置页回看');
{
  const { ctx, page, errors } = await fresh({ width: 1480, height: 940 });
  await waitGate(page);
  await sleep(250);
  let s = await page.evaluate(probe);
  if (VERBOSE) console.log(JSON.stringify(s, null, 1).slice(0, 2500));
  await page.screenshot({ path: path.join(OUT, 'desktop-gate.png') });

  check('A1 门禁出现且为首次确认模式', s.exists && !s.hidden && s.mode === 'gate' && s.dialogVisible && s.gateVisible && !s.reviewVisible && !s.byeVisible, s.mode);
  check('A2 初始关闭按钮隐藏,不可用 X 绕过', s.closeHidden === true);
  check('A3 正文高度确实超出滚动区(需要滑动)', !!s.scroll && s.scroll.height > s.scroll.client + 200 && s.scroll.top === 0, s.scroll);
  check('A4 初始进度 0%', s.progressWidth === '0%' && s.progressText === '已读 0%', { w: s.progressWidth, t: s.progressText });
  check('A5 初始输入框禁用、同意按钮禁用', s.inputDisabled === true && s.agreeDisabled === true && /先滑到协议最底部/.test(s.inputPlaceholder), { i: s.inputDisabled, a: s.agreeDisabled, ph: s.inputPlaceholder });
  check('A6 确认句只在协议正文最末尾出现一次:底部不展示、无复制按钮', s.finalPhrase === PHRASE && s.phraseCount === 1 && s.phraseInFooter === false && s.copyButtons === 0 && s.finalInScroll === true, { fp: s.finalPhrase, cnt: s.phraseCount, foot: s.phraseInFooter, copy: s.copyButtons, inScroll: s.finalInScroll });
  check('A6b 初始未滚动时末尾那句话不在可见区域(不能直接看到)', s.finalInView === false && !!s.finalRect && !!s.scrollRect && s.finalRect.y >= s.scrollRect.bottom - 2, { inView: s.finalInView, f: s.finalRect, s: s.scrollRect });
  check('A6c 末尾确认句不可选中(user-select: none)', s.finalSelect === 'none', s.finalSelect);
  check('A6d 协议补充说明:仅限制提及软件与制作者,发布作品仍须标明原作者与素材出处', s.hasAuthorCredit === true && s.hasOnlyMentionClarify === true, { credit: s.hasAuthorCredit, clarify: s.hasOnlyMentionClarify });
  check('A7 对话框在视口内且无横向溢出', inViewport(s.dialog, s.vw, s.vh) && s.docOverflowX <= 0 && s.dialogOverflowX <= 1, { d: s.dialog, ox: s.docOverflowX, dox: s.dialogOverflowX });
  check('A8 顶栏/主区/状态栏被 inert 锁定、根滚动锁定', bgAllInert(s) && s.rootLocked === true, s.bgMain);
  check('A9 打开时焦点已在浮层内', s.activeInOverlay === true, s.activeAgr);
  check('A10 没有 JS 报错', errors.length === 0, errors.slice(0, 3));

  /* 末尾确认句的复制 / 剪切事件必须被拦截(配合 user-select:none,普通选中/全选/右键复制都带不走) */
  const clipProbe = await page.evaluate(() => {
    const el = document.querySelector('[data-agr="finalPhrase"]');
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    const copyEv = new ClipboardEvent('copy', { bubbles: true, cancelable: true });
    el.dispatchEvent(copyEv);
    const cutEv = new ClipboardEvent('cut', { bubbles: true, cancelable: true });
    el.dispatchEvent(cutEv);
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true }));
    sel.removeAllRanges();
    return { copy: copyEv.defaultPrevented, cut: cutEv.defaultPrevented };
  });
  check('A14 末尾确认句的 copy / cut 事件被拦截', clipProbe.copy === true && clipProbe.cut === true, clipProbe);

  /* 禁用按钮与关闭路径不可绕过 */
  await page.evaluate(() => document.querySelector('[data-agr="agree"]').click());
  await sleep(150);
  s = await page.evaluate(probe);
  check('A11 未解锁时点击同意按钮无效、不写存储', !s.hidden && s.stored === null, { h: s.hidden, stored: s.stored });
  await page.keyboard.press('Escape');
  await sleep(100);
  s = await page.evaluate(probe);
  check('A12 首次确认态按 Esc 不能关闭协议', !s.hidden, s.hidden);

  /* 键盘快捷键隔离:焦点在协议内时 / 与 Ctrl+B 不应穿透到编辑器 / 外壳 */
  const railBefore = s.rail;
  await page.keyboard.press('/');
  await sleep(150);
  await page.keyboard.down('Control');
  await page.keyboard.press('b');
  await page.keyboard.up('Control');
  await sleep(150);
  s = await page.evaluate(probe);
  check('A13 协议打开时 / 不打开画廊、Ctrl+B 不折侧栏', s.pickerOpen === false && s.rail === railBefore && !s.hidden, { picker: s.pickerOpen, rail: s.rail, before: railBefore });

  /* 真实滚轮:中途不解锁 */
  await scrollRectCenter(page);
  await wheelN(page, 360);
  s = await page.evaluate(probe);
  check('B1 滚轮能滚动协议正文(顶部 → 中段)', !!s.scroll && s.scroll.top > 0 && s.inputDisabled === true, s.scroll);
  check('B2 中途进度同步且输入框仍禁用', s.progressText !== '已读 0%' && s.reached === 'false' && s.agreeDisabled === true, { p: s.progressText, r: s.reached });
  const unlocked = await wheelUntilUnlocked(page);
  await sleep(100);
  s = await page.evaluate(probe);
  check('B3 滚轮滑到底部后解锁输入框,提示只指向「协议末尾那句话」而不重复句子', unlocked === true && s.reached === 'true' && s.inputDisabled === false && s.inputPlaceholder.includes('协议末尾那句话'), { unlocked, r: s.reached, i: s.inputDisabled, ph: s.inputPlaceholder });
  check('B4 解锁后进度 100%、滚到真实底部', s.progressText === '已读 100%' && s.progressWidth === '100%' && !!s.scroll && s.scroll.top >= s.scroll.max - 8, { p: s.progressText, scroll: s.scroll });
  check('B5 只滚动未输入时同意按钮仍禁用', s.agreeDisabled === true && s.hintState === 'ready', { a: s.agreeDisabled, hs: s.hintState });
  s = await page.evaluate(probe);
  check('B5b 滚动到底后末尾那句话才进入可见区域,底部仍不含该句', s.finalInView === true && s.phraseInFooter === false && s.copyButtons === 0, { inView: s.finalInView, foot: s.phraseInFooter });

  /* 解锁后仍不能靠粘贴把句子灌进输入框 */
  const pasteProbe = await page.evaluate((text) => {
    const input = document.querySelector('[data-agr="input"]');
    input.focus();
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    const pasteEv = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
    input.dispatchEvent(pasteEv);
    const bi = new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertFromPaste', data: text });
    input.dispatchEvent(bi);
    const dropEv = new Event('drop', { bubbles: true, cancelable: true });
    input.dispatchEvent(dropEv);
    return { paste: pasteEv.defaultPrevented, beforeinput: bi.defaultPrevented, drop: dropEv.defaultPrevented, value: input.value };
  }, PHRASE);
  check('B6 输入框拒绝粘贴/拖入(paste、beforeinput.insertFromPaste、drop 均被拦截,值仍为空)', pasteProbe.paste === true && pasteProbe.beforeinput === true && pasteProbe.drop === true && pasteProbe.value === '', pasteProbe);

  /* 确认句校验 */
  await typeIntoInput(page, '我不会提及本软件');
  s = await page.evaluate(probe);
  check('C1 错句:同意按钮保持禁用、aria-invalid=true', s.agreeDisabled === true && s.matched === 'false' && s.inputInvalid === 'true' && s.hintState === 'typing', { a: s.agreeDisabled, m: s.matched, inv: s.inputInvalid });
  await clearInput(page);
  await typeIntoInput(page, PHRASE + '。');
  s = await page.evaluate(probe);
  check('C2 多一个句号也不算通过', s.agreeDisabled === true && s.matched === 'false', { v: s.inputValue, m: s.matched });
  await page.keyboard.press('Backspace');
  await sleep(80);
  s = await page.evaluate(probe);
  check('C3 删掉句号后逐字匹配成功', s.matched === 'true' && s.agreeDisabled === false && s.hintState === 'ok' && s.inputState === 'ok' && s.inputInvalid === 'false', { m: s.matched, a: s.agreeDisabled, hs: s.hintState });
  await page.screenshot({ path: path.join(OUT, 'desktop-ready.png') });

  /* 尾部空白容错 */
  await page.keyboard.sendCharacter('  ');
  await sleep(80);
  s = await page.evaluate(probe);
  check('C4 首尾空白在规范化后被容忍', s.matched === 'true' && s.agreeDisabled === false, { m: s.matched, v: s.inputValue });

  /* 真实点击同意并继续 */
  await clickAgr(page, 'agree');
  await waitOverlayHidden(page);
  s = await page.evaluate(probe);
  check('D1 点击同意后浮层关闭、根锁定解除、背景解除 inert', s.hidden === true && s.rootLocked === false && bgNoneInert(s), { hidden: s.hidden, lock: s.rootLocked, bg: s.bgMain });
  let rec = null;
  try { rec = JSON.parse(s.stored); } catch (e) { rec = null; }
  check('D2 同意记录写入 localStorage: 版本 / confirmed / 时间', !!rec && rec.version === VERSION && rec.confirmed === true && typeof rec.acceptedAt === 'string' && !isNaN(Date.parse(rec.acceptedAt)), rec);
  acceptedAt = rec ? rec.acceptedAt : '';
  check('D3 同意流程无 JS 报错', errors.length === 0, errors.slice(0, 3));

  /* 刷新:已同意不再弹 */
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitLoaded(page);
  await sleep(1000);
  s = await page.evaluate(probe);
  check('D4 刷新后不再弹出协议、应用可用(无 inert、无 agreement-open)', s.hidden === true && s.rootLocked === false && bgNoneInert(s), { hidden: s.hidden, lock: s.rootLocked });
  check('D5 同意记录跨刷新保留', s.stored === JSON.stringify(rec), s.stored);

  /* 设置页回看 */
  await page.evaluate(() => document.querySelector('.rail-item[data-page="settings"]').click());
  await page.waitForSelector('#viewSettings [data-role="openAgreement"]', { timeout: 15000 });
  await sleep(350);
  const btnRect = await page.evaluate(() => {
    const el = document.querySelector('#viewSettings [data-role="openAgreement"]');
    el.scrollIntoView({ block: 'center' });
    const b = el.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2, text: el.textContent };
  });
  check('D6 设置页「关于与更新」出现用户协议行', btnRect.text === '查看协议', btnRect.text);
  await sleep(200);
  await page.mouse.click(btnRect.x, btnRect.y);
  await waitGate(page);
  await sleep(200);
  s = await page.evaluate(probe);
  await page.screenshot({ path: path.join(OUT, 'desktop-review.png') });
  check('D7 回看模式:无输入区与取消按钮、有正文与关闭按钮', s.mode === 'review' && s.dialogVisible && s.gateVisible === false && s.reviewVisible === true && s.closeHidden === false, { mode: s.mode, gate: s.gateVisible, rv: s.reviewVisible, ch: s.closeHidden });
  check('D8 回看底部显示已同意版本与时间', /已同意本协议/.test(s.reviewText) && s.reviewText.includes('v' + VERSION) && s.reviewText.includes('已读') === false, s.reviewText);
  check('D9 回看同样锁住背景并聚焦浮层', bgAllInert(s) && s.rootLocked === true && s.activeInOverlay === true, { bg: s.bgMain, a: s.activeAgr });
  check('D10 回看不改写同意记录', s.stored === JSON.stringify(rec), s.stored);
  await page.keyboard.press('Escape');
  await sleep(180);
  s = await page.evaluate(probe);
  check('D11 Esc 关闭回看并恢复背景', s.hidden === true && s.rootLocked === false && bgNoneInert(s), { h: s.hidden, lock: s.rootLocked });
  const focusedBack = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-role'));
  check('D12 关闭回看后焦点回到设置页的「查看协议」按钮', focusedBack === 'openAgreement', focusedBack);

  /* 版本升级 / 损坏记录 */
  await page.evaluate(() => localStorage.setItem('dfae.agreement.v1', JSON.stringify({ version: '0.9', acceptedAt: new Date().toISOString(), confirmed: true })));
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitLoaded(page);
  await waitGate(page);
  s = await page.evaluate(probe);
  check('E1 旧版本(v0.9)的记录不被承认,协议重新弹出', s.mode === 'gate' && s.reached === 'false' && s.inputDisabled === true && s.agreeDisabled === true, { mode: s.mode, r: s.reached });
  await page.evaluate(() => localStorage.setItem('dfae.agreement.v1', '{broken json'));
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitLoaded(page);
  await waitGate(page);
  s = await page.evaluate(probe);
  check('E2 损坏的存储记录按未同意处理,协议重新弹出', s.mode === 'gate' && s.inputDisabled === true, { mode: s.mode });

  check('D13 本组流程无未捕获异常', errors.filter((e) => e.startsWith('pageerror')).length === 0, errors.slice(0, 3));
  await ctx.close();
}

/* ========================================================================== */
section('F 不同意 → 退出提示 → 重新阅读 / 退出');
{
  const { ctx, page, errors } = await fresh({ width: 1480, height: 940 });
  await waitGate(page);
  await sleep(150);
  await clickAgr(page, 'decline');
  await sleep(120);
  let s = await page.evaluate(probe);
  await page.screenshot({ path: path.join(OUT, 'desktop-decline.png') });
  check('F1 点不同意后切到退出提示、主对话框隐藏', s.mode === 'bye' && s.byeVisible === true && s.dialogVisible === false && s.hidden === false, { mode: s.mode, bye: s.byeVisible, dlg: s.dialogVisible });
  check('F2 退出提示仍锁住背景、不写同意记录', bgAllInert(s) && s.rootLocked === true && s.stored === null, { bg: bgAllInert(s), lock: s.rootLocked, st: s.stored });
  check('F3 焦点在退出提示内且退出提示框在视口内', s.activeInOverlay === true && s.activeAgr === 'reopen' && inViewport(s.bye, s.vw, s.vh), { a: s.activeAgr, bye: s.bye });
  await page.keyboard.press('Escape');
  await sleep(100);
  s = await page.evaluate(probe);
  check('F4 退出提示态按 Esc 不关闭', s.hidden === false && s.byeVisible === true, { h: s.hidden });

  await clickAgr(page, 'reopen');
  await sleep(150);
  s = await page.evaluate(probe);
  check('F5 重新阅读协议会回到门禁并重置滚动/输入/进度', s.mode === 'gate' && s.dialogVisible === true && s.byeVisible === false && s.scroll && s.scroll.top === 0 && s.inputValue === '' && s.inputDisabled === true && s.agreeDisabled === true && s.progressText === '已读 0%', { mode: s.mode, scroll: s.scroll, p: s.progressText });
  check('F6 重新阅读后焦点回到正文滚动区,可继续键盘滚动', s.activeAgr === 'scroll', s.activeAgr);

  /* 先滚到底、输入到可同意,再点不同意,确认重新阅读会把旧输入清干净 */
  await scrollToBottomByScript(page);
  await typeIntoInput(page, PHRASE);
  s = await page.evaluate(probe);
  check('F7 准备:已解锁且可同意', s.agreeDisabled === false && s.matched === 'true', { a: s.agreeDisabled });
  await clickAgr(page, 'decline');
  await sleep(100);
  await page.evaluate(() => { window.__agrClosed = false; window.dfaeWindow = { close: function () { window.__agrClosed = true; } }; });
  await clickAgr(page, 'exit');
  await sleep(150);
  s = await page.evaluate(probe);
  const closed = await page.evaluate(() => !!window.__agrClosed);
  check('F8 退出按钮调用桌面窗口桥 dfaeWindow.close() 并给出兜底提示', closed === true && s.exitHintHidden === false && /关闭/.test(s.exitHint), { closed, hint: s.exitHint });
  check('F9 不同意流程无 JS 报错', errors.length === 0, errors.slice(0, 3));
  await ctx.close();
}

/* ========================================================================== */
section('G1 手机 390×844:整屏协议纸、可滚动、可完成确认');
{
  const { ctx, page, errors } = await fresh({ mobile: true, width: 390, height: 844 });
  await waitGate(page);
  await sleep(250);
  let s = await page.evaluate(probe);
  await page.screenshot({ path: path.join(OUT, 'mobile-gate.png') });
  check('G1-1 手机端协议出现且主对话框在视口内', s.exists && !s.hidden && s.dialogVisible && inViewport(s.dialog, s.vw, s.vh), { d: s.dialog });
  check('G1-2 手机端无横向溢出、正文可滚动', s.docOverflowX <= 0 && s.dialogOverflowX <= 1 && s.scroll.height > s.scroll.client + 150 && s.scroll.client >= 140, { ox: s.docOverflowX, dox: s.dialogOverflowX, sc: s.scroll });
  check('G1-3 手机端输入框/不同意/同意都在视口内且命中高度达标', [s.inputRect, s.declineRect, s.agreeRect].every((r) => inViewport(r, s.vw, s.vh)) && s.inputRect.h >= 40 && s.declineRect.h >= 34 && s.agreeRect.h >= 34, { i: s.inputRect, d: s.declineRect, a: s.agreeRect });
  check('G1-4 手机端初始仍禁用输入与同意', s.inputDisabled === true && s.agreeDisabled === true && s.reached === 'false');
  await scrollToBottomByScript(page);
  await page.waitForFunction(() => !document.querySelector('[data-agr="input"]').disabled, { timeout: 3000 });
  await typeIntoInput(page, PHRASE);
  s = await page.evaluate(probe);
  check('G1-5 手机端滑到底并输入确认句后可继续', s.reached === 'true' && s.matched === 'true' && s.agreeDisabled === false, { r: s.reached, m: s.matched, a: s.agreeDisabled });
  await clickAgr(page, 'agree');
  await waitOverlayHidden(page);
  s = await page.evaluate(probe);
  check('G1-6 手机端同意后关闭并写入记录', s.hidden === true && s.rootLocked === false && JSON.parse(s.stored).version === VERSION, s.stored);
  check('G1-7 手机端流程无 JS 报错', errors.length === 0, errors.slice(0, 3));
  await ctx.close();
}

section('G2 矮横屏 844×390:正文仍留出可滚动高度,操作区不出视口');
{
  const { ctx, page, errors } = await fresh({ mobile: true, width: 844, height: 390 });
  await waitGate(page);
  await sleep(250);
  const s = await page.evaluate(probe);
  await page.screenshot({ path: path.join(OUT, 'short-landscape-gate.png') });
  check('G2-1 矮横屏对话框在视口内且无横向溢出', inViewport(s.dialog, s.vw, s.vh) && s.docOverflowX <= 0 && s.dialogOverflowX <= 1, { d: s.dialog, ox: s.docOverflowX });
  check('G2-2 矮横屏正文仍可滚动(clientHeight >= 60 且可滚动高度 > 100)', !!s.scroll && s.scroll.client >= 60 && s.scroll.max > 100, s.scroll);
  check('G2-3 矮横屏输入框与按钮都在视口内', [s.inputRect, s.declineRect, s.agreeRect].every((r) => inViewport(r, s.vw, s.vh)), { i: s.inputRect, d: s.declineRect, a: s.agreeRect });
  await scrollToBottomByScript(page);
  const s2 = await page.evaluate(probe);
  check('G2-4 矮横屏滚到底同样解锁输入', s2.reached === 'true' && s2.inputDisabled === false, { r: s2.reached, i: s2.inputDisabled });
  check('G2-5 矮横屏无 JS 报错', errors.length === 0, errors.slice(0, 3));
  await ctx.close();
}

/* ========================================================================== */
section('H 旧内核模拟(无 :state / 无 ElementInternals.shadowRoot)');
{
  const { ctx, page, errors } = await fresh({ width: 1366, height: 768, hook: legacyHook });
  await waitGate(page);
  await sleep(200);
  const s0 = await page.evaluate(probe);
  check('H1 旧内核下协议仍正常弹出、布局未溢出', s0.exists && !s0.hidden && s0.dialogVisible && inViewport(s0.dialog, s0.vw, s0.vh) && s0.scroll.max > 200, { d: s0.dialog, sc: s0.scroll });
  const fluent = await page.evaluate(() => document.querySelectorAll('fluent-button, fluent-switch').length);
  await scrollToBottomByScript(page);
  await typeIntoInput(page, PHRASE);
  await clickAgr(page, 'agree');
  await waitOverlayHidden(page);
  const s1 = await page.evaluate(probe);
  check('H2 旧内核下可完成滚动+输入+同意并放行', s1.hidden === true && bgNoneInert(s1) && JSON.parse(s1.stored).version === VERSION, { h: s1.hidden, st: s1.stored });
  check('H3 旧内核模拟生效(未创建 Fluent 组件)且无未捕获异常', fluent === 0 && errors.filter((e) => e.startsWith('pageerror')).length === 0, { fluent, errors: errors.slice(0, 2) });
  await ctx.close();
}

/* ========================================================================== */
section('I localStorage 不可用:本次会话放行,刷新后重新确认');
{
  const { ctx, page, errors } = await fresh({ width: 1366, height: 768, hook: noStorageHook });
  await waitGate(page);
  await sleep(200);
  await evaluateAgree(page, PHRASE);
  await waitOverlayHidden(page);
  let s = await page.evaluate(probe);
  check('I1 存储抛错时仍能在本次会话同意并进入', s.hidden === true && s.rootLocked === false && s.stored === 'ERR', { h: s.hidden, st: s.stored });
  check('I2 存储异常不产生未捕获异常', errors.filter((e) => e.startsWith('pageerror')).length === 0, errors.slice(0, 3));
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitLoaded(page);
  await waitGate(page);
  s = await page.evaluate(probe);
  check('I3 刷新后仍会重新弹出协议', s.hidden === false && s.mode === 'gate' && s.inputDisabled === true, { h: s.hidden, m: s.mode });
  await ctx.close();
}

await browser.close();
server.close();
console.log('\n' + (failures === 0 ? 'ALL PASS' : failures + ' FAILED'));
process.exit(failures === 0 ? 0 : 1);
