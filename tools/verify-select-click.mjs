/* 常驻：动画编辑器自绘下拉真实鼠标点击回归（先 npm run build）。
 * 覆盖首屏骨架里的 5 个下拉（导出格式 / 分辨率 / 渲染器 / 适配 / 侧栏跳转）
 * 以及运行期生成的弹窗文字对齐下拉：真实鼠标打开、点选项生效、外点关闭。
 * 回归根因：buildDfSelect 创建的原生按钮若被 upgradeButtons 换成 fluent-button，
 * 事件与定位引用会落在旧节点上，表现为「看得见但点不动」。
 * 用法：node tools/verify-select-click.mjs [--url http://127.0.0.1:5173/]
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const CHROME = process.env.CHROME_PATH || [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  (process.env.LOCALAPPDATA || '') + '\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => p && fs.existsSync(p));
if (!CHROME) { console.error('NO_BROWSER'); process.exit(2); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const checks = [];
function check(name, cond, extra = '') {
  if (!cond) failures++;
  checks.push((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  -> ' + extra : ''));
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
};
const ROOT = path.resolve(import.meta.dirname, '..', 'dist');
if (!fs.existsSync(path.join(ROOT, 'index.html'))) { console.error('先执行 npm run build'); process.exit(2); }
function startServer() {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '') || 'index.html';
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}
const server = arg('url') ? null : await startServer();
const ORIGIN = (arg('url') || ('http://127.0.0.1:' + server.address().port + '/')).replace(/\/+$/, '') + '/';

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  protocolTimeout: 900000,
  args: ['--no-sandbox', '--disable-gpu'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
/* 注入最小 dfaeAI 桥，确保桌面形态下 AI 悬浮球也在场（与真实 Electron 一致）。 */
await page.evaluateOnNewDocument(() => {
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const state = {
    ok: true, available: true,
    config: { baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', hasApiKey: false, apiKeyHint: '', temperature: 0.3, maxToolRounds: 10, mcp: { enabled: true, port: 38175, hasToken: false, tokenHint: '' } },
    mcp: { running: true, enabled: true, port: 38175, configuredPort: 38175, host: '127.0.0.1', endpoint: 'http://127.0.0.1:38175/mcp', clients: 0, lastError: '', startedAt: Date.now(), toolCount: 7 },
  };
  window.dfaeAI = {
    isDesktop: true,
    async getState() { return clone(state); },
    onProgress() { return () => {}; },
    onMcpStatus() { return () => {}; },
    async saveConfig() { return { ok: true, state: clone(state) }; },
    async restartMcp() { return { ok: true, state: clone(state) }; },
    async listModels() { return { ok: true, models: [] }; },
    async chat(payload) { return { ok: true, requestId: payload && payload.requestId, content: 'ok', toolCalls: [] }; },
    async cancel() { return { ok: true }; },
  };
});

async function popInfo(selectId) {
  return page.evaluate((id) => {
    const sel = document.getElementById(id) || document.querySelector(id);
    const wrap = sel?.closest('.df-select');
    const btn = wrap?.querySelector('.df-select-btn');
    const pops = Array.from(document.querySelectorAll('.df-select-pop'));
    const openPop = pops.find((p) => !p.hidden);
    return {
      exists: !!sel, tag: btn?.tagName.toLowerCase() || '', expanded: btn?.getAttribute('aria-expanded') || '',
      value: sel?.value ?? null, options: sel ? Array.from(sel.options).map((o) => o.textContent.trim()) : [],
      popOpen: !!openPop, popId: openPop ? (openPop.dataset.for || '') : '',
      popCount: pops.length,
    };
  }, selectId);
}

async function pointOf(selector) {
  return page.evaluate((sel) => {
    const raw = document.querySelector(sel);
    const el = raw && raw.matches('select') ? raw.closest('.df-select')?.querySelector('.df-select-btn') : raw;
    if (!el) return null;
    let r = el.getBoundingClientRect();
    if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) {
      el.scrollIntoView({ block: 'center', inline: 'center' });
      r = el.getBoundingClientRect();
    }
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { x, y, rect: r.toJSON(), hit: hit ? (hit.className || hit.tagName) : null, hitInside: !!(hit && (el === hit || el.contains(hit))) };
  }, selector);
}

async function openSelect(selector, label) {
  const p = await pointOf(selector);
  if (!p) { check(label + ' 按钮存在', false); return null; }
  await sleep(70);
  await page.mouse.click(p.x, p.y);
  await sleep(220);
  const info = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const btn = el?.closest('.df-select')?.querySelector('.df-select-btn');
    const pop = btn ? Array.from(document.querySelectorAll('.df-select-pop')).find((p) => !p.hidden) : null;
    return {
      expanded: btn?.getAttribute('aria-expanded') || '',
      pop: pop ? pop.getBoundingClientRect().toJSON() : null,
      z: pop ? getComputedStyle(pop).zIndex : null,
      btnTag: btn?.tagName.toLowerCase() || '',
      btnRect: btn ? btn.getBoundingClientRect().toJSON() : null,
      options: pop ? Array.from(pop.querySelectorAll('.df-select-opt')).map((li) => ({ text: li.textContent.trim(), index: li.dataset.index, rect: li.getBoundingClientRect().toJSON() })) : [],
    };
  }, selector);
  return { point: p, ...info };
}

async function chooseOption(selector, optionText) {
  const opened = await openSelect(selector, selector);
  if (!opened) return { ok: false };
  const viewport = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  const inView = !!opened.pop && opened.pop.left >= 0 && opened.pop.top >= 0 && opened.pop.right <= viewport.w + 0.5 && opened.pop.bottom <= viewport.h + 0.5;
  const btnOk = !!opened.btnRect && opened.btnRect.width >= 40 && opened.point.hitInside;
  const opt = opened.options.find((o) => o.text === optionText);
  if (!opt) return { ok: false, reason: 'option-not-found', opened };
  const x = opt.rect.left + opt.rect.width / 2;
  const y = opt.rect.top + opt.rect.height / 2;
  const hit = await page.evaluate((px, py) => { const el = document.elementFromPoint(px, py); return el ? (el.className || el.tagName) : null; }, x, y);
  await page.mouse.click(x, y);
  await sleep(180);
  const after = await popInfo(selector);
  return { ok: true, opened, hit, after, target: optionText, inView, btnOk, viewport };
}

try {
  await page.goto(ORIGIN + 'index.html?view=editor', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !document.getElementById('app-loading'), { timeout: 300000, polling: 200 });
  await page.waitForFunction(() => !!document.querySelector('#selRenderer')?.closest('.df-select')?.querySelector('.df-select-btn'), { timeout: 30000, polling: 100 });
  await page.waitForFunction(() => !!document.getElementById('dfaiBall'), { timeout: 30000, polling: 100 });
  await sleep(600);

  const skeleton = await page.evaluate(() => Array.from(document.querySelectorAll('select[data-df-select]')).map((s) => ({
    id: s.id || s.className,
    btnTag: s.closest('.df-select')?.querySelector('.df-select-btn')?.tagName.toLowerCase() || '',
    native: s.closest('.df-select')?.querySelector('.df-select-btn')?.hasAttribute('data-df-native') || false,
  })));
  check('首屏自绘下拉按钮未被 Fluent 升级替换（保持原生 button + data-df-native）', skeleton.length >= 5 && skeleton.every((s) => s.btnTag === 'button' && s.native), JSON.stringify(skeleton));

  const cases = [
    ['#selRenderer', 'Canvas', 'SVG', '渲染器'],
    ['#selFit', '铺满', '包含', '适配'],
    ['#selFormat', 'AVI', 'MP4', '导出格式'],
    ['#selRes', '50%', '自动', '分辨率'],
  ];
  for (const [sel, alt, back, label] of cases) {
    const r1 = await chooseOption(sel, alt);
    check(label + '按钮尺寸正常且点击命中自身', r1.ok && r1.btnOk && r1.opened.btnTag === 'button', JSON.stringify({ btnRect: r1.opened?.btnRect, hit: r1.opened?.point?.hit, hitInside: r1.opened?.point?.hitInside }));
    check(label + '弹层完整落在视口内', r1.ok && r1.inView, JSON.stringify({ pop: r1.opened?.pop, viewport: r1.viewport }));
    check(label + '下拉真实点击打开并选中「' + alt + '」', r1.ok && r1.opened.expanded === 'true' && r1.opened.pop !== null && r1.after.value !== null && r1.after.popOpen === false && r1.after.expanded === 'false' && r1.after.options.includes(alt), JSON.stringify({ hit: r1.hit, opened: r1.opened, after: r1.after }));
    const valueAfter = await page.evaluate((s) => document.querySelector(s).value, sel);
    const optValue = await page.evaluate((s, text) => Array.from(document.querySelector(s).options).find((o) => o.textContent.trim() === text)?.value, sel, alt);
    check(label + '选项真正写回原生 select', valueAfter === optValue, JSON.stringify({ valueAfter, optValue }));
    const r2 = await chooseOption(sel, back);
    const valueBack = await page.evaluate((s) => document.querySelector(s).value, sel);
    check(label + '可再次打开并恢复「' + back + '」', r2.ok && r2.after.popOpen === false && valueBack !== valueAfter, JSON.stringify({ after: r2.after, valueBack }));
  }

  /* 侧栏区块跳转（吸顶条里的下拉） */
  const navBefore = await page.evaluate(() => ({ value: document.getElementById('sideNavSelect')?.value, scrollTop: document.querySelector('.side-panel')?.scrollTop, options: Array.from(document.getElementById('sideNavSelect')?.options || []).map((o) => o.textContent.trim()) }));
  if (navBefore.options.length > 1) {
    const r = await chooseOption('#sideNavSelect', navBefore.options[1]);
    const navAfter = await page.evaluate(() => ({ value: document.getElementById('sideNavSelect')?.value, scrollTop: document.querySelector('.side-panel')?.scrollTop }));
    check('侧栏区块跳转下拉真实点击生效并滚动侧栏', r.ok && r.opened.pop !== null && navAfter.value === '1' && navAfter.scrollTop !== navBefore.scrollTop, JSON.stringify({ navBefore, r, navAfter }));
    await page.evaluate(() => { const p = document.querySelector('.side-panel'); if (p) p.scrollTop = 0; });
  } else {
    check('侧栏区块跳转下拉存在且有多项', false, JSON.stringify(navBefore));
  }

  /* 运行期生成：弹窗文字对齐下拉 */
  const alignSel = await page.evaluate(() => {
    const s = document.querySelector('.t-align');
    return s ? { exists: true, btnTag: s.closest('.df-select')?.querySelector('.df-select-btn')?.tagName.toLowerCase(), value: s.value } : { exists: false };
  });
  check('运行期弹窗文字对齐下拉已升级', alignSel.exists && alignSel.btnTag === 'button', JSON.stringify(alignSel));
  if (alignSel.exists) {
    const r = await chooseOption('.t-align', '左');
    const afterVal = await page.evaluate(() => document.querySelector('.t-align')?.value);
    check('弹窗文字对齐下拉真实点击可选「左」且弹层不越出视口', r.ok && r.opened.pop !== null && r.inView && r.btnOk && afterVal === '0', JSON.stringify({ pop: r.opened?.pop, inView: r.inView, btnOk: r.btnOk, afterVal }));
  }

  /* 打开后点外部关闭 */
  const opened = await openSelect('#selRenderer', '外点关闭');
  const stillOpen = await page.evaluate(() => !!Array.from(document.querySelectorAll('.df-select-pop')).find((p) => !p.hidden));
  await page.mouse.click(320, 260);
  await sleep(180);
  const closed = await page.evaluate(() => !Array.from(document.querySelectorAll('.df-select-pop')).find((p) => !p.hidden));
  check('下拉打开后点外部关闭', opened && opened.expanded === 'true' && stillOpen && closed, JSON.stringify({ expanded: opened?.expanded, stillOpen, closed }));

  /* 键盘焦点:打开下拉后 Tab / Shift+Tab 关闭弹层,但焦点从触发按钮继续走相邻控件 */
  const activeInfo = () => page.evaluate(() => {
    const a = document.activeElement;
    const sel = a && a.closest ? a.closest('.df-select')?.querySelector('select') : null;
    return {
      tag: a ? a.tagName.toLowerCase() : '', id: a ? a.id : '', cls: a && typeof a.className === 'string' ? a.className : '',
      selId: sel ? sel.id || sel.className : '', text: a ? (a.textContent || '').trim().slice(0, 20) : '',
      popOpen: !!Array.from(document.querySelectorAll('.df-select-pop')).find((p) => !p.hidden),
    };
  });
  await page.evaluate(() => document.querySelector('#selRenderer').closest('.df-select').querySelector('.df-select-btn').focus());
  await page.keyboard.press('Tab');
  await sleep(120);
  const expectedNext = await activeInfo();
  await page.evaluate(() => document.querySelector('#selRenderer').closest('.df-select').querySelector('.df-select-btn').focus());
  await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); await page.keyboard.up('Shift');
  await sleep(120);
  const expectedPrev = await activeInfo();
  const tabOpen = await openSelect('#selRenderer', 'Tab 焦点');
  await page.keyboard.press('Tab');
  await sleep(150);
  const afterTab = await activeInfo();
  check('下拉打开后按 Tab 关闭弹层且焦点继续到下一控件（不丢到 body / 悬浮球）', tabOpen.expanded === 'true' && afterTab.popOpen === false && afterTab.id === expectedNext.id && afterTab.selId === expectedNext.selId && afterTab.tag === expectedNext.tag && afterTab.selId === 'selFit', JSON.stringify({ expectedNext, afterTab }));
  const shiftOpen = await openSelect('#selRenderer', 'Shift+Tab 焦点');
  await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); await page.keyboard.up('Shift');
  await sleep(150);
  const afterShiftTab = await activeInfo();
  check('下拉打开后按 Shift+Tab 关闭弹层且焦点回到上一控件', shiftOpen.expanded === 'true' && afterShiftTab.popOpen === false && afterShiftTab.id === expectedPrev.id && afterShiftTab.cls === expectedPrev.cls && afterShiftTab.tag === expectedPrev.tag && afterShiftTab.id !== '', JSON.stringify({ expectedPrev, afterShiftTab }));

  /* Ctrl+K 打开画廊:下拉不能在模态下残留,关画廊后也不应幽灵复现 */
  const ghostOpen = await openSelect('#selRenderer', '画廊快捷键');
  await page.keyboard.down('Control'); await page.keyboard.press('k'); await page.keyboard.up('Control');
  await sleep(500);
  const ghostDuring = await page.evaluate(() => ({ galleryHidden: document.getElementById('animPicker').hidden, popOpen: Array.from(document.querySelectorAll('.df-select-pop')).filter((p) => !p.hidden).length }));
  await page.keyboard.press('Escape');
  await sleep(450);
  const ghostAfter = await page.evaluate(() => ({ galleryHidden: document.getElementById('animPicker').hidden, popOpen: Array.from(document.querySelectorAll('.df-select-pop')).filter((p) => !p.hidden).length }));
  check('下拉打开时按 Ctrl+K 开画廊会先关闭下拉，关画廊后不残留幽灵弹层', ghostOpen.expanded === 'true' && ghostDuring.galleryHidden === false && ghostDuring.popOpen === 0 && ghostAfter.galleryHidden === true && ghostAfter.popOpen === 0, JSON.stringify({ ghostDuring, ghostAfter }));

  /* AI 面板压在下拉选项上时，瞬态弹层(8700)仍应高于 AI 面板(8500)，点击选项不能被面板抢走 */
  const ballRect = await page.evaluate(() => document.getElementById('dfaiBall').getBoundingClientRect().toJSON());
  await page.mouse.click(ballRect.left + ballRect.width / 2, ballRect.top + ballRect.height / 2);
  await page.waitForFunction(() => !document.getElementById('dfaiPanel').hidden, { timeout: 10000, polling: 80 });
  await sleep(250);
  const headPoint = await page.evaluate(() => { const el = document.querySelector('.dfai-head-text'); const r = el.getBoundingClientRect(); return { x: r.left + Math.min(120, r.width / 2), y: r.top + r.height / 2 }; });
  await page.mouse.move(headPoint.x, headPoint.y); await page.mouse.down(); await page.mouse.move(headPoint.x - 340, headPoint.y, { steps: 10 }); await page.mouse.up();
  await sleep(220);
  const panelOverlap = await page.evaluate(() => {
    const p = document.getElementById('dfaiPanel').getBoundingClientRect();
    const b = document.getElementById('dfaiBall').getBoundingClientRect();
    return { panel: p.toJSON(), ball: b.toJSON(), open: !document.getElementById('dfaiPanel').hidden };
  });
  const overlapChoice = await chooseOption('#selRes', '原始');
  const overlapHit = await page.evaluate(() => {
    const p = document.getElementById('dfaiPanel').getBoundingClientRect();
    return { panel: p.toJSON(), popOpen: Array.from(document.querySelectorAll('.df-select-pop')).filter((x) => !x.hidden).length };
  });
  check('AI 面板与下拉选项重叠时，下拉弹层仍在面板之上且选项真实可点', panelOverlap.open && overlapChoice.ok && overlapChoice.inView && overlapChoice.after.value === '1' && overlapChoice.after.popOpen === false, JSON.stringify({ panelOverlap, hit: overlapChoice.hit, after: overlapChoice.after, overlapHit }));
  /* 恢复 selRes 默认并关掉 AI 面板 */
  await chooseOption('#selRes', '自动');
  const ballAfterDrag = await page.evaluate(() => document.getElementById('dfaiBall').getBoundingClientRect().toJSON());
  await page.mouse.click(ballAfterDrag.left + ballAfterDrag.width / 2, ballAfterDrag.top + ballAfterDrag.height / 2);
  await sleep(200);

  /* 长列表内部滚动不应触发 window 捕获型 scroll 关闭弹层 */
  await page.evaluate(() => {
    const s = document.getElementById('selFormat');
    for (let i = 0; i < 10; i++) { const o = document.createElement('option'); o.value = 'extra' + i; o.textContent = '额外选项 ' + (i + 1); s.appendChild(o); }
  });
  await sleep(120);
  const longOpen = await openSelect('#selFormat', '长列表');
  const longScroll = await page.evaluate(() => {
    const pop = Array.from(document.querySelectorAll('.df-select-pop')).find((p) => !p.hidden);
    const list = pop?.querySelector('.df-select-list');
    if (!list) return null;
    list.scrollTop = 120;
    return { scrollTop: list.scrollTop, scrollHeight: list.scrollHeight, clientHeight: list.clientHeight };
  });
  await sleep(200);
  const longAfter = await popInfo('#selFormat');
  check('选项超过 8 项时列表自身滚动不会误关下拉', longOpen.expanded === 'true' && !!longScroll && longScroll.scrollHeight > longScroll.clientHeight && longAfter.popOpen === true && longAfter.expanded === 'true', JSON.stringify({ longScroll, after: longAfter }));
  await page.keyboard.press('Escape');
  await sleep(120);
  await page.evaluate(() => {
    const s = document.getElementById('selFormat');
    Array.from(s.options).filter((o) => o.value.startsWith('extra')).forEach((o) => o.remove());
    s.value = 'mp4';
  });

  /* 窄窗(1024×768)复核:侧栏最窄档下弹层仍须夹在视口内,按钮仍可真实点击 */
  await page.setViewport({ width: 1024, height: 768, deviceScaleFactor: 1 });
  await sleep(500);
  const narrowAlign = await chooseOption('.t-align', '居中');
  check('1024×768 窄窗下弹窗文字对齐下拉可点且弹层在视口内', narrowAlign.ok && narrowAlign.btnOk && narrowAlign.inView && narrowAlign.after.value === '2', JSON.stringify({ btnRect: narrowAlign.opened?.btnRect, pop: narrowAlign.opened?.pop, viewport: narrowAlign.viewport, after: narrowAlign.after }));
  const narrowNav = await page.evaluate(() => {
    const sel = document.getElementById('sideNavSelect');
    const btn = sel?.closest('.df-select')?.querySelector('.df-select-btn');
    return { exists: !!btn, options: Array.from(sel?.options || []).map((o) => o.textContent.trim()), rect: btn?.getBoundingClientRect().toJSON() };
  });
  if (narrowNav.exists && narrowNav.options.length > 1) {
    const r = await chooseOption('#sideNavSelect', narrowNav.options[1]);
    check('1024×768 窄窗下侧栏跳转下拉可点且弹层在视口内', r.ok && r.btnOk && r.inView && r.after.value === '1', JSON.stringify({ btnRect: r.opened?.btnRect, pop: r.opened?.pop, viewport: r.viewport, after: r.after }));
  }

  await page.screenshot({ path: path.resolve(import.meta.dirname, '..', 'release', 'verify', 'select-click.png') });
} finally {
  await browser.close();
  if (server) server.close();
}

for (const c of checks) console.log(c);
console.log('');
if (failures) { console.error('FAILED: ' + failures + ' 项未通过'); process.exit(1); }
console.log('全部通过：' + checks.length + ' 项');
