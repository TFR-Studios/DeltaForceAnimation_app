/* 应用外壳回归(常驻,不参与构建):
 *   node tools/verify-app-shell.mjs [--url http://127.0.0.1:5174/?view=home]
 *
 * 覆盖:侧边导航轨(手机=底部标签栏)、主页 / 编辑器 / 设置 / 日志 页面切换、
 * 主页不放动画列表、设置页的「关于与更新」卡片承载版本与检查更新。
 * 导航由核心导航 + 功能注册表生成:桌面顺序 home → editor → image → audio → icons →
 * logs → downloads → settings,手机没有 audio / icons / downloads,顺序
 * home → editor → image → logs → settings。
 * 「关于」不再是一格:原关于页已并入设置页,旧 ?view=about / dfae:navigate 'about'
 * 必须落到设置页并滚到关于卡片 —— 这里也守着它不白屏。
 * 日志页点进去要能看到日志列表与 5 个类型筛选按钮(逐项行为由 tools/verify-logs.mjs 负责)。
 * tools/ 下其它脚本走 puppeteer(navigator.webdriver)会直接进编辑器页,量的是编辑器;
 * 外壳这一层由本脚本负责。
 */
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const BASE = arg('url', 'http://127.0.0.1:5173/');
const OUT = arg('out', 'release/shell');
const CHROME = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  process.env.LOCALAPPDATA + '\\Google\\Chrome\\Application\\chrome.exe',
].find((p) => p && fs.existsSync(p));
if (!CHROME) { console.error('NO_BROWSER'); process.exit(2); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = []; let failures = 0;
const check = (n, ok, extra = '') => { if (!ok) failures++; out.push((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  -> ' + extra : '')); };
fs.mkdirSync(OUT, { recursive: true });

const FAKE_BRIDGE = () => {
  window.dfaeDesktop = {
    isDesktop: true,
    platform: 'win32',
    getInfo: async () => ({ version: '1.0.5', exportDir: 'C:\\Users\\tester\\Downloads\\DeltaForceAnimationEditor' }),
    checkUpdate: async () => ({
      ok: true, source: 'gitcode', label: 'GitCode',
      release: { tag_name: 'v9.9.9', name: 'v9.9.9', body: '', assets: [{ name: 'DeltaForceAnimationEditor-Setup-9.9.9.exe', browser_download_url: 'https://example.com/setup.exe' }] },
    }),
  };
  window.dfaeDownloads = { isDesktop: true, list: async () => ({ entries: [], promptOnSave: false }), reveal: async () => true };
  /* 日志持久化桥(真桥见 electron/preload.cjs):桌面外壳只关心"日志页能读到行"。
   * 两条历史 + 渲染层自己的启动日志,足以让日志页不空。 */
  const logsHistory = [
    { id: 'h-1', t: Date.now() - 3600 * 1000, level: 'info', tag: '应用', msg: '历史记录:上次启动完成' },
    { id: 'h-2', t: Date.now() - 3500 * 1000, level: 'warn', tag: '导出', msg: '历史记录:导出目录空间偏低' },
  ];
  window.dfaeLogs = {
    isDesktop: true,
    read: async () => ({ ok: true, records: logsHistory, dir: 'C:\\fake\\logs', file: 'C:\\fake\\logs\\dfae.log' }),
    append: async () => ({ ok: true }),
    exportText: async () => ({ ok: false, canceled: true }),
    clear: async () => ({ ok: true }),
    copyText: async () => true,
    reveal: async () => true,
    info: async () => ({ dir: 'C:\\fake\\logs', file: 'C:\\fake\\logs\\dfae.log', size: 0 }),
  };
};

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'shell', args: ['--no-sandbox', '--disable-gpu'] });

async function openPage(opts) {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message.slice(0, 160)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 160)); });
  if (opts.nativeMobile) await page.evaluateOnNewDocument(() => { window.__DFAE_MOBILE__ = true; });
  if (opts.bridge) await page.evaluateOnNewDocument(FAKE_BRIDGE);
  await page.setViewport(opts.viewport);
  await page.goto(BASE + '?view=' + (opts.view || 'home') + (opts.query || ''), { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => {
    const el = document.getElementById('app-loading');
    return !el || el.classList.contains('is-hidden');
  }, { timeout: 120000, polling: 300 }).catch(() => errs.push('loading-timeout'));
  await sleep(700);
  return { page, errs };
}

const probe = () => {
  const r = (q) => { const el = document.querySelector(q); if (!el) return null; const b = el.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), bottom: Math.round(b.bottom) }; };
  const vis = (el) => !!el && getComputedStyle(el).display !== 'none' && !el.hidden;
  return {
    page: document.documentElement.dataset.page || '',
    ui: document.documentElement.dataset.ui || 'desktop',
    rail: r('.rail'),
    railItems: [...document.querySelectorAll('.rail-item')].filter((b) => getComputedStyle(b).display !== 'none').map((b) => b.dataset.page),
    /* 状态栏必须是 body 的直接子元素并通栏贴底:它一旦被卷进 .app-body(flex row),
     * 就会变成右侧一条竖着的窄条 —— 那是 index.html 少写一个 </div> 时的样子。 */
    statusbar: (() => {
      const el = document.getElementById('statusbar');
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), bottom: Math.round(b.bottom), parent: el.parentElement ? el.parentElement.tagName : '', vw: innerWidth, vh: innerHeight };
    })(),
    home: vis(document.getElementById('viewHome')),
    settings: vis(document.getElementById('viewSettings')),
    editor: vis(document.querySelector('.layout')),
    logs: vis(document.getElementById('viewLogs')),
    logsRows: document.querySelectorAll('#logsList .log-row').length,
    logsChips: [...document.querySelectorAll('#logsFilters .logs-chip')].filter((b) => b.getClientRects().length > 0).map((b) => b.dataset.level),
    animSwitch: (() => { const el = document.querySelector('.anim-switch'); return el ? getComputedStyle(el).display !== 'none' : false; })(),
    homeTitle: (document.getElementById('homeTitle') || {}).textContent || '',
    homeChannel: (document.getElementById('homeChannel') || {}).textContent || '',
    primaryH: r('#btnOpenEditor') ? r('#btnOpenEditor').h : 0,
    primaryW: r('#btnOpenEditor') ? r('#btnOpenEditor').w : 0,
    ghostH: r('#btnGoAbout') ? r('#btnGoAbout').h : 0,
    animCards: document.querySelectorAll('.ss-card, #ssGrid, .ap-card').length,
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    vh: innerHeight, vw: innerWidth,
    /* 「关于与更新」卡片由 settings-page.ts 生成,选择器一律走 data-role */
    settingsAbout: !!document.querySelector('#viewSettings [data-role="aboutCard"]'),
    versionText: (document.querySelector('#viewSettings [data-role="versionValue"]') || {}).textContent || '',
    hasCheck: !!document.querySelector('#viewSettings [data-role="checkUpdate"]'),
    dirRowHidden: !!(document.querySelector('#viewSettings [data-role="dirRow"]') || {}).hidden,
    deviceRowHidden: !!(document.querySelector('#viewSettings [data-role="deviceRow"]') || {}).hidden,
    stage: r('.preview-stage'),
  };
};

/* ---------- 桌面 ---------- */
{
  const { page, errs } = await openPage({ viewport: { width: 1480, height: 940, deviceScaleFactor: 1 }, bridge: true });
  const s = await page.evaluate(probe);
  check('桌面:无 JS 报错', errs.length === 0, errs.slice(0, 3).join(' | '));
  check('桌面:默认停在主页', s.page === 'home' && s.home && !s.editor && !s.settings, JSON.stringify({ page: s.page, h: s.home, e: s.editor, st: s.settings }));
  /* 默认是收起态(56px),所以这里只断言"贴左 + 在顶栏之下 + 在 56~176 之间",
   * 具体宽度的行为由下面「侧边栏:默认收起 + 展开动画」那一组负责。 */
  check('桌面:左侧导航轨贴左、位于顶栏之下', s.rail && s.rail.x === 0 && s.rail.y <= 60 && s.rail.w >= 56 && s.rail.w <= 176, JSON.stringify(s.rail));
  /* 导航里不再有「关于」:它已经并入设置页的「关于与更新」卡片 */
  check('桌面:导航含 主页/动画编辑器/图片编辑器/音频/图标提取/日志/下载列表/设置(无关于)',
    JSON.stringify(s.railItems) === JSON.stringify(['home', 'editor', 'image', 'audio', 'icons', 'logs', 'downloads', 'settings']),
    JSON.stringify(s.railItems));
  check('桌面:主页**没有**动画卡片', s.animCards === 0, s.animCards);
  check('桌面:主页标题文案已换', /把游戏动画/.test(s.homeTitle), s.homeTitle);
  check('桌面:主页主按钮 36px 不换行', s.primaryH === 36 && s.primaryW > 100, JSON.stringify({ h: s.primaryH, w: s.primaryW }));
  check('桌面:非编辑器页隐藏动画选择器', s.animSwitch === false, s.animSwitch);
  check('桌面:无横向滚动', s.overflowX <= 0, s.overflowX);
  /* 状态栏是整窗底部的一条横带:贴在视口底、横向铺满、高度 30px 上下。
   * 只断言"在底部"不够 —— 被卷进 .app-body 时它仍然贴底(纵向拉满),却是右侧 122px 的竖条,
   * 所以宽度必须接近视口宽,高度必须明显小于半屏。 */
  check('桌面:状态栏是 body 直接子元素且通栏贴底',
    !!s.statusbar && s.statusbar.parent === 'BODY' && Math.abs(s.statusbar.bottom - s.statusbar.vh) <= 1 && s.statusbar.w >= s.statusbar.vw - 2 && s.statusbar.h > 0 && s.statusbar.h < s.statusbar.vh / 4,
    JSON.stringify(s.statusbar));
  await page.screenshot({ path: path.join(OUT, 'verify-desktop-home.png') });

  await page.evaluate(() => document.querySelector('.rail-item[data-page="editor"]').click());
  await sleep(500);
  const ed = await page.evaluate(probe);
  check('桌面:切到编辑器 → 编辑器可见、主页隐藏', ed.page === 'editor' && ed.editor && !ed.home, JSON.stringify({ p: ed.page, e: ed.editor }));
  check('桌面:编辑器舞台有尺寸(没被 display:none 压塌)', ed.stage && ed.stage.w > 400 && ed.stage.h > 300, JSON.stringify(ed.stage));
  check('桌面:编辑器页显示动画选择器', ed.animSwitch === true, ed.animSwitch);
  await page.screenshot({ path: path.join(OUT, 'verify-desktop-editor.png') });

  /* 日志页:rail 上的「日志」入口 + 5 个类型筛选 + 列表有行。
   * 这个页面在桌面外壳里注入了假桥(FAKE_BRIDGE),列表一定能读到两条历史。
   * 逐项行为(筛选/搜索/复制/下载/徽标)见 tools/verify-logs.mjs。 */
  const errsBeforeLogs = errs.length;
  await page.evaluate(() => document.querySelector('.rail-item[data-page="logs"]').click());
  const logsReady = await page.waitForFunction(() => {
    const v = document.getElementById('viewLogs');
    return !!v && !v.hidden && document.querySelectorAll('#logsList .log-row').length > 0;
  }, { timeout: 10000, polling: 100 }).then(() => true).catch(() => false);
  const lg = await page.evaluate(probe);
  check('桌面:切到日志 → html[data-page=logs] 且日志页可见', lg.page === 'logs' && lg.logs, JSON.stringify({ page: lg.page, visible: lg.logs }));
  check('桌面:日志列表有行(桌面端假桥历史)', logsReady && lg.logsRows >= 2, logsReady + ' / ' + lg.logsRows);
  check('桌面:日志页 5 个类型筛选按钮', JSON.stringify(lg.logsChips) === JSON.stringify(['all', 'info', 'warn', 'error', 'debug']), JSON.stringify(lg.logsChips));
  check('桌面:日志页无新增 JS 报错', errs.length === errsBeforeLogs, errs.slice(0, 3).join(' | '));
  await page.screenshot({ path: path.join(OUT, 'verify-desktop-logs.png') });

  /* 设置页 = 原「关于」的目的地:版本 / 检查更新 / 保存目录都在这张卡片上 */
  await page.evaluate(() => document.querySelector('.rail-item[data-page="settings"]').click());
  await page.waitForFunction(() => !!document.querySelector('#viewSettings .settings-page'), { timeout: 15000, polling: 100 }).catch(() => {});
  await sleep(400);
  const st = await page.evaluate(probe);
  check('桌面:切到设置 → 设置可见且含「关于与更新」卡片', st.page === 'settings' && st.settings && st.settingsAbout, JSON.stringify({ p: st.page, s: st.settings, card: st.settingsAbout }));
  check('桌面:关于卡片有版本号与检查更新按钮', /^v\d/.test(st.versionText) && st.hasCheck, JSON.stringify({ v: st.versionText, c: st.hasCheck }));
  check('桌面:保存目录行显示、设备信息行隐藏', st.dirRowHidden === false && st.deviceRowHidden === true, JSON.stringify({ dir: st.dirRowHidden, dev: st.deviceRowHidden }));

  await page.click('#viewSettings [data-role="checkUpdate"]');
  await page.waitForFunction(() => {
    const el = document.querySelector('#viewSettings [data-role="updateStatus"]');
    return !!el && el.dataset.state !== 'checking' && el.dataset.state !== 'idle';
  }, { timeout: 15000, polling: 100 }).catch(() => {});
  const upd = await page.evaluate(() => {
    const el = document.querySelector('#viewSettings [data-role="updateStatus"]');
    const link = el ? el.querySelector('a') : null;
    return { state: el ? el.dataset.state : '', text: el ? el.textContent : '', href: link ? link.href : '' };
  });
  check('桌面:检查更新 → 发现新版本 + 下载链接', upd.state === 'available' && /9\.9\.9/.test(upd.text) && /setup\.exe/.test(upd.href), JSON.stringify(upd));
  /* 设置页发现新版本会派发 dfae:update-found,外壳据此弹全屏提示(Esc = 稍后再说) */
  await page.keyboard.press('Escape');
  await sleep(200);
  await page.screenshot({ path: path.join(OUT, 'verify-desktop-settings.png') });

  await page.evaluate(() => document.querySelector('.rail-item[data-page="home"]').click());
  await sleep(300);
  const back = await page.evaluate(probe);
  check('桌面:能回到主页', back.page === 'home' && back.home, back.page);
  await page.close();
}

/* ---------- 侧边栏:默认收起 + 展开动画 ---------- */
{
  const { page } = await openPage({ viewport: { width: 1480, height: 940, deviceScaleFactor: 1 } });
  const w = () => page.evaluate(() => Math.round(document.querySelector('.rail').getBoundingClientRect().width));
  check('侧边栏默认是收起的(56px)', (await w()) <= 60, await w());
  await page.evaluate(() => document.querySelector('.rail-item[data-page="editor"]').click());
  await sleep(600);
  const inEditor = await page.evaluate(() => {
    const inner = document.getElementById('previewInner');
    const m = getComputedStyle(inner).transform.match(/matrix\(([-\d.]+)/);
    return { scale: m ? +m[1] : 0, stageW: document.querySelector('.preview-stage').clientWidth };
  });
  check('主页→编辑器:舞台适配重新算过(scale > 0.05)', inEditor.scale > 0.05 && inEditor.stageW > 400, JSON.stringify(inEditor));

  await page.click('#railToggle');
  await sleep(80);
  const mid = await w();
  await sleep(360);
  const expanded = await page.evaluate(() => ({
    railW: Math.round(document.querySelector('.rail').getBoundingClientRect().width),
    stageW: document.querySelector('.preview-stage').clientWidth,
  }));
  check('展开有过渡(80ms 时应处在 56~176 之间)', mid > 60 && mid < 176, mid);
  check('展开后 176px 且舞台变窄重算', expanded.railW === 176 && expanded.stageW < inEditor.stageW, JSON.stringify(expanded));
  await page.click('#railToggle');
  await sleep(360);
  check('再点可收起(56px)', (await w()) <= 60, await w());

  /* 设置页的「侧边栏默认展开」表达的是"下次启动时"。手动折叠 / 展开只改当前会话,
   * 不能把这一项带偏 —— 那正是用户报的"手动收起一次,设置里的开关自己关了"。 */
  await page.evaluate(() => document.querySelector('.rail-item[data-page="settings"]').click());
  await page.waitForFunction(() => !!document.querySelector('#viewSettings [data-role="railCtl"] input'), { timeout: 15000, polling: 100 }).catch(() => {});
  await sleep(300);
  const readRailPref = () => page.evaluate(() => {
    const input = document.querySelector('#viewSettings [data-role="railCtl"] input');
    return {
      checked: !!(input && input.checked),
      saved: localStorage.getItem('dfae.ui.rail.default.v1'),
      current: document.documentElement.dataset.rail,
    };
  });
  const pref0 = await readRailPref();
  await page.click('#railToggle');
  await sleep(360);
  const pref1 = await readRailPref();
  check('设置:手动展开侧栏不会把「侧边栏默认展开」打开',
    pref0.checked === false && pref1.checked === false && pref1.saved !== 'expanded',
    JSON.stringify({ pref0, pref1 }));
  await page.click('#viewSettings [data-role="railCtl"] input');
  await sleep(160);
  const pref2 = await readRailPref();
  check('设置:拨开关写的是默认键(下次启动生效),并立刻作用当前界面',
    pref2.checked === true && pref2.saved === 'expanded' && pref2.current === 'expanded',
    JSON.stringify(pref2));
  /* 复位,别把默认值漏给后面的用例 */
  await page.click('#viewSettings [data-role="railCtl"] input');
  await sleep(160);
  await page.close();
}

/* ---------- 旧链接 ?view=about ---------- */
{
  const { page, errs } = await openPage({
    viewport: { width: 1480, height: 940, deviceScaleFactor: 1 },
    bridge: true,
    view: 'about',
  });
  const s = await page.evaluate(probe);
  check('旧链接 ?view=about 落到设置页并显示「关于与更新」卡片',
    s.page === 'settings' && s.settings && s.settingsAbout,
    JSON.stringify({ p: s.page, s: s.settings, card: s.settingsAbout }));
  const cardBox = await page.evaluate(() => {
    const card = document.querySelector('#viewSettings [data-role="aboutCard"]');
    if (!card) return null;
    const r = card.getBoundingClientRect();
    return { top: Math.round(r.top), vh: innerHeight };
  });
  check('旧链接 ?view=about 滚到关于卡片(卡片在视口上半部)',
    !!cardBox && cardBox.top < cardBox.vh * 0.6,
    JSON.stringify(cardBox));
  check('旧链接 ?view=about 无 JS 报错', errs.length === 0, errs.slice(0, 3).join(' | '));
  await page.close();
}

/* ---------- 窄窗口 ---------- *//* ---------- 窄窗口 ---------- */
for (const w of [1024, 900]) {
  const { page, errs } = await openPage({ viewport: { width: w, height: 760, deviceScaleFactor: 1 } });
  const s = await page.evaluate(probe);
  check(w + 'px:无横向滚动且主页可见', s.overflowX <= 0 && s.home, JSON.stringify({ ox: s.overflowX }));
  check(w + 'px:无 JS 报错', errs.length === 0, errs.slice(0, 2).join(' | '));
  await page.close();
}

/* ---------- 手机(原生信号 + ?ui=mobile) ---------- */
{
  const { page, errs } = await openPage({
    viewport: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    nativeMobile: true,
    query: '&ui=mobile',
  });
  const s = await page.evaluate(probe);
  check('手机:data-ui=mobile(原生信号生效)', s.ui === 'mobile', s.ui);
  /* 底栏形态由 mobile.ts / mobile.css 决定(当前是浮动胶囊):这里只守"它是一条贴在
   * 屏幕底部的横条",不写死宽度与 bottom —— 胶囊内缩 12px、通栏贴底两者都成立。 */
  check('手机:导航轨是屏幕底部的横条(胶囊或通栏)', s.rail && s.rail.w >= 300 && s.rail.y > s.vh * 0.7 && s.rail.bottom <= s.vh, JSON.stringify(s.rail));
  check('手机:导航含 主页/编辑器/图片/日志/设置(无下载列表、图标提取与关于)',
    JSON.stringify(s.railItems) === JSON.stringify(['home', 'editor', 'image', 'logs', 'settings']),
    JSON.stringify(s.railItems));
  check('手机:主页主按钮通栏 48px', s.primaryH === 48 && s.primaryW > 300, JSON.stringify({ h: s.primaryH, w: s.primaryW }));
  check('手机:主页没有动画卡片', s.animCards === 0, s.animCards);
  check('手机:无横向滚动', s.overflowX <= 0, s.overflowX);
  check('手机:无 JS 报错', errs.length === 0, errs.slice(0, 3).join(' | '));
  await page.screenshot({ path: path.join(OUT, 'verify-mobile-home.png') });

  await page.evaluate(() => document.querySelector('.rail-item[data-page="settings"]').click());
  await page.waitForFunction(() => !!document.querySelector('#viewSettings .settings-page'), { timeout: 15000, polling: 100 }).catch(() => {});
  await sleep(400);
  const stM = await page.evaluate(probe);
  check('手机:底栏设置格 = 原关于页的目的地(卡片在、带检查更新)',
    stM.page === 'settings' && stM.settings && stM.settingsAbout && stM.hasCheck,
    JSON.stringify({ p: stM.page, card: stM.settingsAbout, c: stM.hasCheck }));
  check('手机:设置页不出现保存目录(桌面端能力)、设备信息行可见',
    stM.dirRowHidden === true && stM.deviceRowHidden === false,
    JSON.stringify({ dir: stM.dirRowHidden, dev: stM.deviceRowHidden }));
  check('手机:设置页无横向溢出', stM.overflowX <= 0, stM.overflowX);
  await page.screenshot({ path: path.join(OUT, 'verify-mobile-settings.png') });

  /* 日志页(手机):底栏多出的「日志」一格能进、能读。
   * 手机这一段没注入持久化桥(网页/手机就是本次会话内日志),先造一条 console 日志兜底,
   * 避免"实现启动时一条都不写"把外壳测试拖成假失败。 */
  await page.evaluate(() => { console.info('[shell-test] 手机端日志入口'); });
  const errsBeforeLogsM = errs.length;
  await page.evaluate(() => document.querySelector('.rail-item[data-page="logs"]').click());
  const logsReadyM = await page.waitForFunction(() => {
    const v = document.getElementById('viewLogs');
    return !!v && !v.hidden && document.querySelectorAll('#logsList .log-row').length > 0;
  }, { timeout: 10000, polling: 100 }).then(() => true).catch(() => false);
  const lgM = await page.evaluate(probe);
  check('手机:能进日志页且列表有行', lgM.page === 'logs' && lgM.logs && logsReadyM && lgM.logsRows > 0, JSON.stringify({ page: lgM.page, rows: lgM.logsRows }));
  check('手机:日志页 5 个类型筛选按钮可见', JSON.stringify(lgM.logsChips) === JSON.stringify(['all', 'info', 'warn', 'error', 'debug']), JSON.stringify(lgM.logsChips));
  check('手机:日志页无新增 JS 报错', errs.length === errsBeforeLogsM, errs.slice(0, 3).join(' | '));
  await page.screenshot({ path: path.join(OUT, 'verify-mobile-logs.png') });

  await page.evaluate(() => document.querySelector('.rail-item[data-page="editor"]').click());
  await sleep(600);
  const ed = await page.evaluate(probe);
  check('手机:切到编辑器舞台有尺寸', ed.page === 'editor' && ed.stage && ed.stage.w > 200 && ed.stage.h > 100, JSON.stringify(ed.stage));
  await page.screenshot({ path: path.join(OUT, 'verify-mobile-editor.png') });
  await page.close();
}

/* ---------- 手机:页面栈 / 过渡 / 状态栏 / 不抢焦点 ---------- */
{
  const { page, errs } = await openPage({
    viewport: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    nativeMobile: true,
    query: '&ui=mobile',
  });
  const st0 = await page.evaluate(() => ({
    page: document.documentElement.dataset.page,
    bar: getComputedStyle(document.getElementById('statusbar')).display,
  }));
  check('手机:主页隐藏编辑器状态栏', st0.page === 'home' && st0.bar === 'none', JSON.stringify(st0));

  /* 换页有入场动画(取一帧中间态) */
  const frames = await page.evaluate(() => new Promise((resolve) => {
    const el = document.querySelector('.layout');
    const seen = [];
    const t0 = performance.now();
    const tick = () => {
      seen.push({ cls: el.classList.contains('is-entering'), anim: getComputedStyle(el).animationName, op: +getComputedStyle(el).opacity });
      if (performance.now() - t0 < 280) requestAnimationFrame(tick); else resolve(seen);
    };
    document.querySelector('.rail-item[data-page="editor"]').click();
    requestAnimationFrame(tick);
  }));
  const animated = frames.some((f) => f.anim === 'page-enter' && f.op > 0 && f.op < 1);
  check('手机:换页有入场过渡(拍到中间帧)', animated, JSON.stringify(frames.slice(0, 3)));

  const hist1 = await page.evaluate(() => ({ len: history.length, state: history.state && history.state.dfaePage }));
  await page.evaluate(() => document.querySelector('.rail-item[data-page="settings"]').click());
  await sleep(320);
  const hist2 = await page.evaluate(() => ({ len: history.length, state: history.state && history.state.dfaePage, bar: getComputedStyle(document.getElementById('statusbar')).display }));
  check('手机:切页会入历史栈(设置)', hist2.state === 'settings' && hist2.len > hist1.len, JSON.stringify(hist2));
  check('手机:设置页也隐藏状态栏', hist2.bar === 'none', hist2.bar);

  await page.goBack();
  await sleep(420);
  const back1 = await page.evaluate(() => document.documentElement.dataset.page);
  check('手机:返回键回到编辑器(不是退出应用)', back1 === 'editor', back1);
  await page.goBack();
  await sleep(420);
  const back2 = await page.evaluate(() => ({ page: document.documentElement.dataset.page, bar: getComputedStyle(document.getElementById('statusbar')).display }));
  check('手机:再返回回到主页,状态栏消失', back2.page === 'home' && back2.bar === 'none', JSON.stringify(back2));

  /* 打开动画画廊:手机端不该抢焦点(否则弹输入法) */
  await page.evaluate(() => document.querySelector('.rail-item[data-page="editor"]').click());
  await sleep(500);
  await page.evaluate(() => document.querySelector('#animTrigger').click());
  await sleep(500);
  const focus = await page.evaluate(() => ({
    active: document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : '',
    open: !document.getElementById('animPicker').hidden,
  }));
  check('手机:打开画廊不聚焦搜索框(不弹输入法)', focus.open && focus.active !== 'animSearch', JSON.stringify(focus));
  check('手机:导航改动无 JS 报错', errs.length === 0, errs.slice(0, 3).join(' | '));

  /* 真实触摸点击(不是 element.click())—— element.click() 绕过命中判定,
   * 真机上的"看得见点不动"它永远测不出来。
   * 先把上面打开的画廊关掉:它是模态浮层(z-index 9000),开着时底栏本来就点不到。 */
  await page.keyboard.press('Escape');
  await sleep(400);
  await page.evaluate(() => document.querySelector('.rail-item[data-page="settings"]').click());
  await sleep(400);
  const geo = await page.evaluate(() => {
    const rail = document.querySelector('.rail').getBoundingClientRect();
    const cs = getComputedStyle(document.querySelector('.rail'));
    return {
      barBottom: Math.round(rail.bottom),
      barH: Math.round(rail.height),
      padBottom: cs.paddingBottom,
      items: [...document.querySelectorAll('.rail-item')].filter((b) => b.getBoundingClientRect().width > 0).map((b) => {
        const r = b.getBoundingClientRect();
        return { page: b.dataset.page, cx: Math.round(r.x + r.width / 2), cy: Math.round(r.y + r.height / 2) };
      }),
    };
  });
  /* 与系统手势区之间的留白:通栏版靠 padding-bottom,浮动胶囊靠自身外缩。
   * 两种形态的合计留白都必须 ≥ 12px。 */
  check('手机:底栏与屏幕底边至少留 12px(不贴系统手势区)',
    (844 - geo.barBottom) + parseFloat(geo.padBottom) >= 12,
    JSON.stringify({ h: geo.barH, pad: geo.padBottom, bottom: geo.barBottom }));

  const tapResults = [];
  for (const target of ['home', 'editor', 'settings']) {
    const it = geo.items.find((i) => i.page === target);
    if (!it) { tapResults.push({ target, page: 'no-item' }); continue; }
    await page.touchscreen.tap(it.cx, it.cy);
    await sleep(520);
    tapResults.push({ target, page: await page.evaluate(() => document.documentElement.dataset.page) });
  }
  check('手机:真实触摸点击底栏三格都能跳转', tapResults.every((r) => r.target === r.page), JSON.stringify(tapResults));

  const h0 = await page.evaluate(() => history.length);
  const edItem = geo.items.find((i) => i.page === 'editor');
  await page.touchscreen.tap(edItem.cx, edItem.cy);
  await sleep(420);
  const h1 = await page.evaluate(() => history.length);
  check('手机:一次点击只入一条历史(不重复触发)', h1 - h0 === 1, h1 - h0);

  const dev = await page.evaluate(() => {
    const el = document.querySelector('#viewSettings [data-role="deviceInfo"]');
    const row = document.querySelector('#viewSettings [data-role="deviceRow"]');
    return el && row ? { hidden: row.hidden, text: el.textContent } : null;
  });
  check('手机:设置页的关于卡片有现场数据行(视口/安全区/底栏/落点)',
    !!dev && !dev.hidden && /视口 \d+×\d+/.test(dev.text),
    dev && dev.text.slice(0, 120));
  await page.close();
}

await browser.close();
console.log(out.join('\n'));
console.log(failures === 0 ? '\nALL PASS' : '\nFAILURES: ' + failures);
process.exit(failures === 0 ? 0 : 1);