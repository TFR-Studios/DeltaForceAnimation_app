#!/usr/bin/env node
/* ============================================================================
 * 常驻回归:旧内核上的启动守卫(src/ui-upgrade.ts 的能力门槛 + src/legacy-shim.ts 的补丁)
 * ---------------------------------------------------------------------------
 * 守的是一条真实事故:vivo V1932A / Android 10 / Chromium 83 上打开就报
 *   启动失败:Cannot read property 'host' of undefined
 * 根因:@fluentui/web-components 3.x 在不支持 CSS :state() 的内核上,把控件状态退回
 *   elementInternals.shadowRoot.host.toggleAttribute('state--xxx'),
 * 而 ElementInternals.shadowRoot 是 Chromium 88 才有的 —— 83 上 undefined。
 * 抛点发生在 <fluent-switch> 被构造、第一次写 checked 的那一刻,于是启动链
 *   upgradeSwitches() → upgradeButtons() → boot()
 * 断在第一步:加载层停住,用户只看到「启动失败」面板。
 *
 * 这里在桌面 Chrome 上用"把 API 摘掉"的方式模拟旧内核(等价于 83/88 的差异):
 *   legacy    : CSS.supports('selector(:state(g))') = false + 删 ElementInternals.prototype.shadowRoot
 *               期望:门槛生效 → 控件保持原生,界面正常启动;手动造 <fluent-switch> 也不崩(shim 兜住)
 *   isolation : 同上,但骗过门槛(:state() 返回 true)
 *               期望:try/catch 隔离生效 → 只 warn,原生控件,界面照样起来
 *   modern    : 不注入
 *               期望:控件照常升级成 Fluent(阈值没误伤新内核)
 *
 * 前置:先 npm run build(脚本直接服务 dist/,不依赖 dev server)。
 * 用法:node tools/verify-old-kernel-boot.mjs [--verbose]
 * 退出码 0 = 全过。
 * ========================================================================== */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DIST = path.join(ROOT, 'dist');
const VERBOSE = process.argv.includes('--verbose');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.bmp': 'image/bmp', '.wasm': 'application/wasm', '.psd': 'application/octet-stream',
};

function startServer() {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent((req.url || '/').split('?')[0]);
    const file = path.join(DIST, url === '/' ? 'index.html' : url);
    if (!file.startsWith(DIST)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(buf);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

/* 模拟旧内核:摘掉 :state() 与 ElementInternals.shadowRoot。
 * 两个 API 都在页面的任何模块之前生效(evaluateOnNewDocument)。
 * 注意:evaluateOnNewDocument 注入的函数会被序列化后在页面里重新求值,闭包变量带不过去 ——
 * 所以这里写成两个自包含的字面量,不用工厂函数 + 参数(踩过一次假阴性)。 */
const legacyHookOff = () => {
  const orig = CSS.supports.bind(CSS);
  CSS.supports = function (a, b) {
    try { if (String(a).indexOf(':state(') >= 0) return false; } catch (e) { /* noop */ }
    return orig(a, b);
  };
  try { delete ElementInternals.prototype.shadowRoot; } catch (e) { /* noop */ }
};
/* 最坏情况:门槛被绕过(:state() 判定"支持")+ shadowRoot 补丁装不上(attachInternals 不可写)。
 * 这时组件库真的会被造出来并在构造/赋值时抛错 —— 用来验证 main.ts 的 try/catch 隔离:
 * upgr adeSwitches 抛错只降级成 warn,原生勾选框留着,boot() 照常跑。
 *   第 1 次 :state() 查询 = 库 import 时的 support.js(拿到 false → 走 shadowRoot 分支)
 *   第 2 次起        = ui-upgrade 的门槛(拿到 true → 放行) */
const legacyHookIsolation = () => {
  const orig = CSS.supports.bind(CSS);
  let seen = 0;
  CSS.supports = function (a, b) {
    try { if (String(a).indexOf(':state(') >= 0) { seen += 1; return seen > 1; } } catch (e) { /* noop */ }
    return orig(a, b);
  };
  try { delete ElementInternals.prototype.shadowRoot; } catch (e) { /* noop */ }
  try {
    Object.defineProperty(HTMLElement.prototype, 'attachInternals', {
      value: HTMLElement.prototype.attachInternals,
      writable: false,
      configurable: true,
    });
  } catch (e) { /* noop */ }
};

let failures = 0;
function assert(ok, label, extra) {
  if (ok) console.log('PASS ' + label);
  else { failures += 1; console.log('FAIL ' + label + (extra === undefined ? '' : '  -> ' + JSON.stringify(extra))); }
}

const { server, port } = await startServer();
const target = 'http://127.0.0.1:' + port + '/';
const executablePath = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!executablePath) { console.error('找不到 Chrome/Edge,可用 CHROME_PATH 指定。'); process.exit(1); }
const browser = await puppeteer.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-gpu'] });

async function open(mode) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  if (mode === 'legacy') await page.evaluateOnNewDocument(legacyHookOff);
  if (mode === 'isolation') await page.evaluateOnNewDocument(legacyHookIsolation);
  const logs = [];
  const errors = [];
  page.on('console', (m) => logs.push(m.type() + ' ' + m.text()));
  page.on('pageerror', (e) => errors.push(String(e && e.message)));
  await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(
    () => !!window.__DFAE_READY__ || !!document.getElementById('dfae-boot-fail'),
    { timeout: 40000, polling: 250 },
  ).catch(() => {});
  await new Promise((r) => setTimeout(r, 1500));
  const state = await page.evaluate(() => {
    const reason = document.getElementById('dfae-boot-reason');
    return {
      ready: !!window.__DFAE_READY__,
      failPanel: !!document.getElementById('dfae-boot-fail'),
      failReason: reason ? reason.textContent : null,
      rail: document.querySelectorAll('.rail-items > *').length,
      fluentButtons: document.querySelectorAll('fluent-button').length,
      fluentSwitches: document.querySelectorAll('fluent-switch').length,
      nativeCheckboxes: document.querySelectorAll('input[type=checkbox]').length,
      bootSwitches: document.querySelectorAll('[data-df-switch]').length,
    };
  });
  return { page, logs, errors, state };
}

/* ---- A. legacy:门槛生效,界面照常起来,控件保持原生 ---- */
{
  const { page, logs, errors, state } = await open('legacy');
  console.log('\n[legacy] ' + JSON.stringify(state));
  if (VERBOSE) console.log(logs.slice(0, 20).join('\n'));
  assert(state.ready === true, 'legacy: 界面启动完成(__DFAE_READY__)');
  assert(state.failPanel === false, 'legacy: 没有「启动失败」面板', state.failReason);
  assert(errors.length === 0, 'legacy: 没有未捕获异常', errors.slice(0, 3));
  assert(state.rail >= 5, 'legacy: 导航轨已渲染', state.rail);
  assert(state.fluentButtons === 0 && state.fluentSwitches === 0, 'legacy: 没有创建 Fluent 元素(门槛生效)', state);
  assert(state.nativeCheckboxes === state.bootSwitches, 'legacy: 勾选框保持原生且数量不变', state);
  assert(logs.some((l) => l.indexOf('不支持 CSS :state()') >= 0), 'legacy: 控制台说明了退回原生外观的原因');

  /* shim:即使元素被造出来,也不该崩,state 要正确落到宿主属性上(88/89 与运行期升级都走这条) */
  const shim = await page.evaluate(async () => {
    if (!customElements.get('fluent-switch')) return { skip: true };
    try {
      const el = document.createElement('fluent-switch');
      document.body.appendChild(el);
      el.checked = true;
      await new Promise((r) => setTimeout(r, 60));
      const sh = el.elementInternals && el.elementInternals.shadowRoot;
      el.remove();
      return { ok: true, hostTag: sh && sh.host ? sh.host.tagName : null, stateChecked: el.hasAttribute('state--checked') };
    } catch (e) { return { ok: false, err: String(e && e.message) }; }
  });
  assert(shim.skip === true || shim.ok === true, 'legacy: 手动创建 <fluent-switch> 不抛错(shadowRoot 补丁)', shim);
  assert(shim.skip === true || (shim.hostTag === 'FLUENT-SWITCH' && shim.stateChecked === true), 'legacy: state--checked 落到宿主元素上', shim);
  await page.close();
}

/* ---- B. isolation:门槛被绕过时,try/catch 必须救回启动链 ---- */
{
  const { page, logs, errors, state } = await open('isolation');
  console.log('\n[isolation] ' + JSON.stringify(state));
  if (VERBOSE) console.log(logs.slice(0, 20).join('\n'));
  if (VERBOSE) console.log(logs.slice(0, 30).join('\n'));
  assert(state.ready === true, 'isolation: 组件库抛错也不影响启动完成');
  assert(state.failPanel === false, 'isolation: 没有「启动失败」面板', state.failReason);
  assert(errors.length === 0, 'isolation: 没有未捕获异常(错误被 try 收住)', errors.slice(0, 3));
  assert(logs.some((l) => l.indexOf('升级失败') >= 0), 'isolation: 升级失败被降级成 warn(不再冒泡)');
  assert(state.nativeCheckboxes === state.bootSwitches, 'isolation: 勾选框退回原生且数量不变', state);
  await page.close();
}

/* ---- C. modern:门槛不能误伤新内核 ---- */
{
  const { page, state } = await open('modern');
  console.log('\n[modern] ' + JSON.stringify(state));
  assert(state.ready === true, 'modern: 界面启动完成');
  assert(state.fluentButtons > 0 && state.fluentSwitches > 0, 'modern: 控件照常升级成 Fluent', state);
  await page.close();
}

await browser.close();
server.close();
console.log(failures === 0 ? '\nALL PASS' : '\n' + failures + ' FAILED');
process.exit(failures === 0 ? 0 : 1);
