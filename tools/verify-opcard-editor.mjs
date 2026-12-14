/* 干员名片编辑器回归(常驻,不参与构建):
 *   node tools/verify-opcard-editor.mjs [--url http://127.0.0.1:5173/] [--out release/opcard-verify]
 *
 * 覆盖图片编辑器 #viewImage 顶部新增的「结算图 / 干员名片」切换与 src/opcard-page.ts:
 *   1) 两个 tab 存在、默认结算图;切过去 .imged-body 隐藏、.opcard-host 显示;
 *   2) 内置 pictures/card/card.psd(896×1440)载入:画布尺寸 / 右栏 / 3 徽章 / 2 称号 / 5 文字图层 / 默认副标题状态;
 *   3) 文案状态「正常状态 / 副标题状态」互斥,文字列表的 is-inactive 跟着翻转;
 *   4) 徽章:选择器条目数、搜索收窄、选一格后对话框关闭且 UI 状态变化、恢复 PSD 自带;
 *   5) 徽章大小滑杆读数;6) 徽章显示 / 隐藏;
 *   7) 称号底图:选择器条目 = 70 + 1 个 PSD 原图格、选一格后名字变、行内没有透明度滑杆;
 *   8) 文字:改内容 → 列表 snippet 跟随、恢复原样可用;显示 / 隐藏 → 按钮文案变「已隐藏」;恢复原样还原;
 *   9) 背景:上传自定义图 → 名字 / 控件 / 大小读数 200% → 恢复 PSD 背景;
 *  10) 导出 PNG(走假的 dfaeDownloads 桥):结果卡 data-state=ok;
 *  11) 切回结算图:.imged-body 回来、.opcard-host 隐藏、结算图面板还在;
 *  12) 窄屏 900×800:无横向溢出、.opcard-body 改成上下分栏。
 *
 * 素材原图从 GitCode 在线拉,断网时退本地缩略图:涉及素材的断言只看「点了之后 UI 状态变了、没有抛错」,
 * 不依赖网络结果。退出码 0 = 全绿。
 */
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const BASE = arg('url', 'http://127.0.0.1:5173/');
const OUT = arg('out', 'release/opcard-verify');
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
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name) }).catch(() => {});

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'shell', args: ['--no-sandbox', '--disable-gpu'] });

/* GitCode 取图的网络噪声(断网 / 超时 / CORS)不算缺陷:素材有本地缩略图兜底 */
const isNetNoise = (t) => /gitcode/i.test(t);

async function openImagePage(viewport) {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message.slice(0, 240)));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const where = (m.location() && m.location().url) || '';
    if (/gitcode/i.test(where) || isNetNoise(m.text())) return;
    errs.push('console: ' + m.text().slice(0, 240));
  });
  await page.setViewport(viewport);
  const url = BASE + (BASE.includes('?') ? '&' : '?') + 'view=image';
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => { const el = document.getElementById('app-loading'); return !el || el.classList.contains('is-hidden') || el.hidden; }, { timeout: 120000, polling: 300 }).catch(() => {});
  await page.waitForSelector('[data-imged-mode="card"]', { timeout: 120000 });
  return { page, errs };
}

/* 切到干员名片,并等 PSD 解析完(.opcard-panel 不再 hidden) */
async function toCard(page) {
  await page.evaluate(() => document.querySelector('[data-imged-mode="card"]').click());
  await page.waitForFunction(() => { const p = document.querySelector('.opcard-panel'); return p && !p.hidden; }, { timeout: 180000, polling: 300 }).catch(() => {});
  await sleep(400);
}

const snapshot = (page) => page.evaluate(() => {
  const q = (s) => document.querySelector(s);
  const c = q('.opcard-canvas');
  const panel = q('.opcard-panel');
  const body = q('.imged-body');
  return {
    tabs: [...document.querySelectorAll('[data-imged-mode]')].map((b) => ({
      mode: b.dataset.imgedMode, active: b.classList.contains('is-active'), sel: b.getAttribute('aria-selected'), text: b.textContent.trim(),
    })),
    canvas: c ? { w: c.width, h: c.height } : { w: 0, h: 0 },
    panelOpen: !!panel && !panel.hidden,
    badges: document.querySelectorAll('.opcard-badge').length,
    titles: document.querySelectorAll('.opcard-title').length,
    layers: document.querySelectorAll('.opcard-layer-item').length,
    groups: [...document.querySelectorAll('[data-group]')].map((b) => ({ g: b.dataset.group, pressed: b.getAttribute('aria-pressed'), active: b.classList.contains('is-active') })),
    bodyHidden: !!body && (body.hidden || getComputedStyle(body).display === 'none'),
    hostHidden: q('.opcard-host') ? q('.opcard-host').hidden : true,
    layerNames: [...document.querySelectorAll('.opcard-layer-item')].map((li) => li.querySelector('.opcard-layer-name').textContent),
    inactive: [...document.querySelectorAll('.opcard-layer-item')]
      .filter((li) => li.querySelector('.opcard-layer').classList.contains('is-inactive'))
      .map((li) => li.querySelector('.opcard-layer-name').textContent),
    selected: q('.opcard-layer.is-selected .opcard-layer-name')?.textContent || '',
  };
});

/* ---------- 桌面:入口 / 载入 / 状态 / 徽章 / 称号 / 文字 / 背景 / 导出 / 切回 ---------- */
{
  const { page, errs } = await openImagePage({ width: 1480, height: 940, deviceScaleFactor: 1 });

  /* ---- 1. 入口 tab ---- */
  const before = await snapshot(page);
  check('入口:顶部有「结算图 / 干员名片」两个 tab,默认选中结算图',
    before.tabs.length === 2
      && before.tabs.some((t) => t.mode === 'settlement' && t.text === '结算图' && t.active && t.sel === 'true')
      && before.tabs.some((t) => t.mode === 'card' && t.text === '干员名片' && !t.active && t.sel === 'false'),
    JSON.stringify(before.tabs));

  await toCard(page);
  const afterSwitch = await snapshot(page);
  check('入口:切到干员名片后 .imged-body 隐藏、.opcard-host 显示',
    afterSwitch.bodyHidden === true && afterSwitch.hostHidden === false,
    JSON.stringify({ bodyHidden: afterSwitch.bodyHidden, hostHidden: afterSwitch.hostHidden }));

  /* ---- 2. 载入 ---- */
  const loaded = await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const c = q('.opcard-canvas');
    const panel = q('.opcard-panel');
    const cs = panel ? getComputedStyle(panel) : null;
    return {
      w: c ? c.width : 0,
      h: c ? c.height : 0,
      panelVisible: !!panel && !panel.hidden && !!cs && cs.display !== 'none' && cs.visibility !== 'hidden',
      badges: document.querySelectorAll('.opcard-badge').length,
      titles: document.querySelectorAll('.opcard-title').length,
      layers: document.querySelectorAll('.opcard-layer-item').length,
      subtitle: q('[data-group="subtitle"]')?.getAttribute('aria-pressed'),
      normal: q('[data-group="normal"]')?.getAttribute('aria-pressed'),
      badgeNames: [...document.querySelectorAll('[data-badge-name]')].map((e) => e.textContent),
      titleNames: [...document.querySelectorAll('[data-title-name]')].map((e) => e.textContent),
      bgName: q('[data-bg-name]')?.textContent || '',
      bgSource: q('[data-bg-source]')?.textContent || '',
      selected: q('.opcard-layer.is-selected .opcard-layer-name')?.textContent || '',
      status: q('.opcard-status')?.textContent || '',
      error: (q('.opcard-status')?.dataset.state || '') === 'error',
    };
  });
  check('载入:画布 896×1440、右栏出现、3 个徽章 / 2 个称号 / 5 条文字图层',
    loaded.w === 896 && loaded.h === 1440 && loaded.panelVisible
      && loaded.badges === 3 && loaded.titles === 2 && loaded.layers === 5,
    JSON.stringify(loaded));
  check('载入:文案状态默认「副标题状态」(aria-pressed 一真一假)',
    loaded.subtitle === 'true' && loaded.normal === 'false' && !loaded.error,
    JSON.stringify({ subtitle: loaded.subtitle, normal: loaded.normal, status: loaded.status, badgeNames: loaded.badgeNames }));
  check('载入:完成前没有残留错误态,默认选中副标题组里字号最大的文字',
    loaded.selected === '玩家名称' && !/失败/.test(loaded.status), JSON.stringify({ selected: loaded.selected, status: loaded.status }));
  /* 默认素材 = PSD 图层名对应的 GitCode 文件(不是"PSD 自带"):背景是 Card_Ma3HC_5g_4 */
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-bg-name]');
    return el && !/正在载入|未替换/.test(el.textContent || '');
  }, { timeout: 12000, polling: 200 }).catch(() => {});
  const defaults = await page.evaluate(() => ({
    bgName: document.querySelector('[data-bg-name]')?.textContent || '',
    bgSource: document.querySelector('[data-bg-source]')?.textContent || '',
    badges: [...document.querySelectorAll('[data-badge-name]')].map((e) => e.textContent),
    titles: [...document.querySelectorAll('[data-title-name]')].map((e) => e.textContent),
    metas: [...document.querySelectorAll('[data-badge-meta]')].map((e) => e.textContent),
  }));
  check('默认素材:背景取自 GitCode(Card_Ma3HC_5g_4)、三个徽章与称号都是素材名而不是占位文字',
    /Ma3HC 5g 4/.test(defaults.bgName) && /DFAsset/.test(defaults.bgSource)
      && defaults.badges.filter((n) => /^徽章 \d$/.test(n)).length === 0
      && defaults.titles.every((n) => n.trim().length > 0),
    JSON.stringify(defaults));
  await shot(page, 'verify-opcard-loaded.png');

  /* ---- 右栏分区:素材段 / 文字图层 / 属性 各守其位(2026-12 改版) ----
   * 以前四段素材 + 图层 + 属性挤在一条长列里,图层列表只剩 64px(内容 5 行),用户读到的就是
   * 「根本就看不见什么东西」。现在素材段与图层段各分一半剩余高度,属性区固定在底部。 */
  const zones = await page.evaluate(() => {
    const box = (s) => { const e = document.querySelector(s); const r = e.getBoundingClientRect(); return { h: Math.round(r.height), sh: e.scrollHeight }; };
    const panel = document.querySelector('.opcard-panel');
    const list = document.querySelector('.opcard-layers');
    const row = document.querySelector('.opcard-layer-item');
    return {
      panelOverflow: panel.scrollHeight - panel.clientHeight,
      scene: box('.opcard-scene'),
      layers: box('.opcard-layers'),
      rows: Math.round(list.getBoundingClientRect().height / Math.max(1, row.getBoundingClientRect().height)),
      count: document.querySelectorAll('.opcard-layer-item').length,
      sceneScrolls: box('.opcard-scene .imged-scene-body').sh > box('.opcard-scene .imged-scene-body').h + 1,
      resizer: getComputedStyle(document.querySelector('.opcard-panel .imged-resizer')).display,
    };
  });
  check('右栏:面板不溢出、5 条文字图层至少能看到 4 行、素材段自己滚、宽度把手在',
    zones.panelOverflow <= 0 && zones.count === 5 && zones.rows >= 4 && zones.resizer !== 'none',
    JSON.stringify(zones));

  const fold = await page.evaluate(() => {
    const before = Math.round(document.querySelector('.opcard-layers').getBoundingClientRect().height);
    document.querySelector('[data-opcard="toggle-scene"]').click();
    const after = Math.round(document.querySelector('.opcard-layers').getBoundingClientRect().height);
    return {
      before, after,
      collapsed: document.querySelector('.opcard-scene').classList.contains('is-collapsed'),
      aria: document.querySelector('[data-opcard="toggle-scene"]').getAttribute('aria-expanded'),
      sum: document.querySelector('[data-scene-sum]').textContent,
    };
  });
  check('右栏:素材段可折叠,收起后图层列表变高,表头显示当前背景 / 文案状态',
    fold.collapsed && fold.aria === 'false' && fold.after > fold.before + 60 && /·/.test(fold.sum),
    JSON.stringify(fold));
  await page.evaluate(() => document.querySelector('[data-opcard="toggle-scene"]').click());

  /* ---- 素材分区 tab:背景 / 徽章 3 / 称号 2 / 文案,各露一段(2026-12) ----
   * 用户反馈「几乎找不到徽章和称号」:四段上下叠在一段可滚区里,徽章与称号被顶到视野外。
   * 现在每个分区一个平铺入口,点「徽章」只剩徽章段可见。 */
  const tabInfo = await page.evaluate(() => {
    const tabs = [...document.querySelectorAll('.opcard-tab')];
    const shown = () => [...document.querySelectorAll('.opcard-scene [data-sec]')].filter((s) => !s.hidden).map((s) => s.dataset.sec);
    const initial = { tabs: tabs.map((t) => t.textContent.trim()), active: document.querySelector('.opcard-tab.is-active')?.textContent.trim() || '', shown: shown() };
    document.querySelector('[data-opcard-tab="badges"]').click();
    const badges = {
      shown: shown(),
      active: document.querySelector('.opcard-tab.is-active')?.textContent.trim() || '',
      badgeVisible: !!document.querySelector('.opcard-badge') && document.querySelector('.opcard-badge').getClientRects().length > 0,
      titleHidden: [...document.querySelectorAll('.opcard-title')].every((e) => e.getClientRects().length === 0),
    };
    document.querySelector('[data-opcard-tab="title"]').click();
    const titles = {
      shown: shown(),
      titleVisible: !!document.querySelector('.opcard-title') && document.querySelector('.opcard-title').getClientRects().length > 0,
    };
    document.querySelector('[data-opcard-tab="state"]').click();
    const state = { shown: shown(), segVisible: document.querySelector('.opcard-seg').getClientRects().length > 0 };
    document.querySelector('[data-opcard-tab="bg"]').click();
    return { initial, badges, titles, state, back: shown() };
  });
  check('素材分区:默认「背景」,点「徽章」只剩徽章段且徽章行可见,「称号」「文案」同样一键可达',
    tabInfo.initial.tabs.join('|') === '背景|徽章 3|称号 2|文案'
      && tabInfo.initial.active === '背景' && tabInfo.initial.shown.join('|') === 'bg'
      && tabInfo.badges.shown.join('|') === 'badges' && /徽章/.test(tabInfo.badges.active) && tabInfo.badges.badgeVisible && tabInfo.badges.titleHidden
      && tabInfo.titles.shown.join('|') === 'title' && tabInfo.titles.titleVisible
      && tabInfo.state.shown.join('|') === 'state' && tabInfo.state.segVisible
      && tabInfo.back.join('|') === 'bg',
    JSON.stringify(tabInfo));

  /* ---- 3. 文案状态切换 ---- */
  const st = await page.evaluate(() => {
    document.querySelector('[data-group="normal"]').click();
    const rows = [...document.querySelectorAll('.opcard-layer-item')].map((li) => ({
      name: li.querySelector('.opcard-layer-name').textContent,
      inactive: li.querySelector('.opcard-layer').classList.contains('is-inactive'),
    }));
    return {
      groups: [...document.querySelectorAll('[data-group]')].map((b) => ({ g: b.dataset.group, pressed: b.getAttribute('aria-pressed') })),
      rows,
      status: document.querySelector('.opcard-status')?.textContent || '',
    };
  });
  const rowOf = (n) => st.rows.find((r) => r.name === n) || {};
  check('状态:点「正常状态」→ aria-pressed 翻转,「玩家名称 拷贝」不再是 is-inactive、「称号内容」变 is-inactive',
    st.groups.find((g) => g.g === 'normal')?.pressed === 'true'
      && st.groups.find((g) => g.g === 'subtitle')?.pressed === 'false'
      && rowOf('玩家名称 拷贝').inactive === false
      && rowOf('称号内容').inactive === true,
    JSON.stringify(st));
  await page.evaluate(() => document.querySelector('[data-group="subtitle"]').click());
  await sleep(120);

  /* ---- 4. 徽章选择器 ---- */
  const beforePickErr = errs.length;
  const picker = await page.evaluate(async () => {
    document.querySelector('[data-opcard="pick-badge"][data-badge-index="0"]').click();
    await new Promise((r) => setTimeout(r, 500));
    const d = document.querySelector('#opcardPicker');
    const all = document.querySelectorAll('.opcard-pick-item').length;
    const assets = document.querySelectorAll('[data-asset]').length;
    const count = document.querySelector('.imged-picker-count')?.textContent || '';
    const input = document.querySelector('.imged-picker-input');
    input.value = 'AIRRAID';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 120));
    const vis = [...document.querySelectorAll('.opcard-pick-item')].filter((e) => !e.hidden);
    return {
      open: d.open,
      all,
      assets,
      count,
      countAfter: document.querySelector('.imged-picker-count')?.textContent || '',
      visibleAfter: vis.length,
      allHit: vis.every((e) => (e.dataset.search || '').includes('airraid')),
      firstId: vis.find((e) => e.dataset.asset)?.dataset.asset || '',
      title: document.querySelector('.imged-picker-title')?.textContent || '',
    };
  });
  check('徽章:选择器打开、条目数 ≥ 460(含 1 个 PSD 原图格)',
    picker.open === true && picker.all >= 460 && picker.assets >= 459, JSON.stringify(picker));
  check('徽章:搜索 AIRRAID 后可见条目变少且都命中关键词',
    picker.visibleAfter > 0 && picker.visibleAfter < picker.all && picker.allHit && /^Badge_AIRRAID_/i.test(picker.firstId),
    JSON.stringify({ before: picker.count, after: picker.countAfter, visible: picker.visibleAfter, firstId: picker.firstId }));
  await shot(page, 'verify-opcard-badge-picker.png');

  await page.evaluate(() => {
    const vis = [...document.querySelectorAll('.opcard-pick-item')].filter((e) => !e.hidden && e.dataset.asset);
    vis[0].click();
  });
  const closed = await page.waitForFunction(() => !document.querySelector('#opcardPicker').open, { timeout: 10000, polling: 100 })
    .then(() => true).catch(() => false);
  /* 原图走 GitCode:给 3 秒机会让名字真变,没变就按「正在载入」这个 UI 状态判(不看网络结果) */
  await page.waitForFunction((base) => (document.querySelector('[data-badge-name="0"]')?.textContent || '') !== base,
    { timeout: 3000, polling: 100 }, defaults.badges[0]).catch(() => {});
  const badgePicked = await page.evaluate(() => ({
    name: document.querySelector('[data-badge-name="0"]')?.textContent || '',
    meta: document.querySelector('[data-badge-meta="0"]')?.textContent || '',
    status: document.querySelector('.opcard-status')?.textContent || '',
    open: document.querySelector('#opcardPicker').open,
  }));
  const pickErrs = errs.slice(beforePickErr).filter((t) => !isNetNoise(t));
  check('徽章:选一格 → 对话框关闭、名字变成素材名(或进入「正在载入」)、没有抛错',
    closed && badgePicked.open === false
      && (badgePicked.name !== defaults.badges[0] || /正在载入/.test(badgePicked.status))
      && pickErrs.length === 0,
    JSON.stringify({ closed, ...badgePicked, errs: pickErrs.slice(0, 2) }));

  await page.evaluate(() => document.querySelector('[data-opcard="reset-badge"][data-badge-index="0"]').click());
  await sleep(250);
  const badgeReset = await page.evaluate(() => ({
    name: document.querySelector('[data-badge-name="0"]')?.textContent || '',
    meta: document.querySelector('[data-badge-meta="0"]')?.textContent || '',
    scale: document.querySelector('[data-badge-scale-v="0"]')?.textContent || '',
  }));
  check('徽章:「复位」回到图层名对应的 GitCode 素材',
    badgeReset.name === defaults.badges[0] && badgeReset.scale === '100%',
    JSON.stringify({ expect: defaults.badges[0], ...badgeReset }));
  await shot(page, 'verify-opcard-badge-reset.png');

  /* ---- 5. 徽章大小 ---- */
  const badgeScale = await page.evaluate(async () => {
    const s = document.querySelector('[data-badge-scale="1"]');
    s.value = '150';
    s.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 150));
    return {
      readout: document.querySelector('[data-badge-scale-v="1"]')?.textContent || '',
      value: s.value,
      resetOn: !document.querySelector('[data-opcard="reset"]').disabled,
    };
  });
  check('徽章:大小滑杆拉到 150 → 读数 150%',
    badgeScale.readout === '150%' && badgeScale.value === '150', JSON.stringify(badgeScale));

  /* ---- 6. 徽章显隐 ---- */
  const badgeEye = await page.evaluate(async () => {
    const eye = document.querySelector('[data-opcard="toggle-badge"][data-badge-index="0"]');
    eye.click();
    await new Promise((r) => setTimeout(r, 120));
    const off = { pressed: eye.getAttribute('aria-pressed'), isOff: eye.classList.contains('is-off'), row: document.querySelector('[data-badge="0"]').className };
    eye.click();
    await new Promise((r) => setTimeout(r, 120));
    const on = { pressed: eye.getAttribute('aria-pressed'), isOff: eye.classList.contains('is-off') };
    return { off, on };
  });
  check('徽章:显示 / 隐藏按钮切换 aria-pressed 并给行加 is-hidden-slot',
    badgeEye.off.pressed === 'false' && badgeEye.off.isOff && /is-hidden-slot/.test(badgeEye.off.row)
      && badgeEye.on.pressed === 'true' && !badgeEye.on.isOff,
    JSON.stringify(badgeEye));

  /* ---- 7. 称号底图 ---- */
  const titlePicker = await page.evaluate(async () => {
    document.querySelector('[data-opcard="pick-title"][data-title-kind="base"]').click();
    await new Promise((r) => setTimeout(r, 400));
    const d = document.querySelector('#opcardPicker');
    return {
      open: d.open,
      title: document.querySelector('.imged-picker-title')?.textContent || '',
      assets: document.querySelectorAll('#opcardPicker [data-asset]').length,
      psdCells: document.querySelectorAll('#opcardPicker [data-asset=""]').length,
      uploadCells: document.querySelectorAll('#opcardPicker [data-pick-upload]').length,
      count: document.querySelector('.imged-picker-count')?.textContent || '',
      /* 称号行只有一个滑杆 = 大小;透明度控件按需求不存在 */
      rangeInTitle: document.querySelectorAll('.opcard-title input[type=range]').length,
      sizeRanges: document.querySelectorAll('.opcard-title [data-title-scale]').length,
      opacityRanges: document.querySelectorAll('.opcard-title input[type=range]:not([data-title-scale])').length,
    };
  });
  check('称号:底图选择器只有 70 个素材(没有 PSD 格、没有上传格)',
    titlePicker.open === true && titlePicker.assets === 70 && titlePicker.psdCells === 0 && titlePicker.uploadCells === 0,
    JSON.stringify(titlePicker));
  check('称号:行内只有「大小」滑杆(两个),没有透明度控件(需求明确不支持)',
    titlePicker.title === '选择称号底图' && titlePicker.sizeRanges === 2
      && titlePicker.opacityRanges === 0 && titlePicker.rangeInTitle === 2,
    JSON.stringify(titlePicker));

  const beforeTitleErr = errs.length;
  await page.evaluate(() => {
    const vis = [...document.querySelectorAll('#opcardPicker [data-asset]')].filter((e) => !e.hidden && e.dataset.asset);
    vis[0].click();
  });
  const titleClosed = await page.waitForFunction(() => !document.querySelector('#opcardPicker').open, { timeout: 10000, polling: 100 })
    .then(() => true).catch(() => false);
  await page.waitForFunction(() => (document.querySelector('[data-title-name="base"]')?.textContent || '') !== '称号底图',
    { timeout: 3000, polling: 100 }).catch(() => {});
  const titlePicked = await page.evaluate(() => ({
    name: document.querySelector('[data-title-name="base"]')?.textContent || '',
    meta: document.querySelector('[data-title-meta="base"]')?.textContent || '',
    status: document.querySelector('.opcard-status')?.textContent || '',
    open: document.querySelector('#opcardPicker').open,
    iconName: document.querySelector('[data-title-name="icon"]')?.textContent || '',
  }));
  const titleErrs = errs.slice(beforeTitleErr).filter((t) => !isNetNoise(t));
  check('称号:选一格 → 对话框关闭、[data-title-name="base"] 变成素材 label(或进入载入态)、没有抛错',
    titleClosed && titlePicked.open === false
      && (titlePicked.name !== '称号底图' || /正在载入/.test(titlePicked.status))
      && titleErrs.length === 0,
    JSON.stringify({ closed: titleClosed, ...titlePicked, errs: titleErrs.slice(0, 2) }));
  await shot(page, 'verify-opcard-title.png');
  await page.evaluate(() => document.querySelector('[data-opcard="reset-title"][data-title-kind="base"]').click());
  await sleep(200);

  /* ---- 8. 文字 ---- */
  const pickLayer = await page.evaluate(async () => {
    const row = [...document.querySelectorAll('.opcard-layer-item')]
      .find((li) => li.querySelector('.opcard-layer-name').textContent === '称号内容');
    row.querySelector('.opcard-layer').click();
    await new Promise((r) => setTimeout(r, 150));
    const ta = document.querySelector('.opcard-text');
    return { before: ta.value, selected: document.querySelector('.opcard-sel-name')?.textContent || '', disabled: document.querySelector('[data-opcard="restore"]').disabled };
  });
  /* 真键盘输入:和用户手打同一条 input 事件路径 */
  await page.click('.opcard-text');
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyA');
  await page.keyboard.up('Control');
  await page.keyboard.type('回归测试标题');
  await sleep(300);
  const typed = await page.evaluate(() => {
    const row = [...document.querySelectorAll('.opcard-layer-item')].find((li) => li.querySelector('.opcard-layer-name').textContent === '称号内容');
    return {
      value: document.querySelector('.opcard-text').value,
      snippet: row.querySelector('.opcard-layer-snippet').textContent,
      dirty: !row.querySelector('.opcard-dirty').hidden,
      restoreDisabled: document.querySelector('[data-opcard="restore"]').disabled,
      resetDisabled: document.querySelector('[data-opcard="reset"]').disabled,
    };
  });
  check('文字:改 textarea → 列表 snippet 跟着变、「已改」出现、撤销修改可用',
    typed.value === '回归测试标题' && /回归测试标题/.test(typed.snippet) && typed.dirty && !typed.resetDisabled,
    JSON.stringify({ pickLayer, typed }));
  /* 这一条钉的是「恢复原样」按钮自己的可用态:改完字就该亮,不用先点眼睛/重选图层 */
  check('文字:改完内容「恢复原样」按钮立即可用',
    typed.restoreDisabled === false, JSON.stringify({ restoreDisabled: typed.restoreDisabled, snippet: typed.snippet }));
  await shot(page, 'verify-opcard-text-edited.png');

  const toggled = await page.evaluate(async () => {
    const row = [...document.querySelectorAll('.opcard-layer-item')].find((li) => li.querySelector('.opcard-layer-name').textContent === '称号内容');
    document.querySelector('[data-opcard="toggle-text"]').click();
    await new Promise((r) => setTimeout(r, 150));
    return {
      text: document.querySelector('[data-opcard="toggle-text"]').textContent.trim(),
      pressed: document.querySelector('[data-opcard="toggle-text"]').getAttribute('aria-pressed'),
      eyeOff: row.querySelector('.opcard-eye').classList.contains('is-off'),
    };
  });
  check('文字:点「显示中」→ 按钮文案变「已隐藏」、行内眼睛置灰',
    /已隐藏/.test(toggled.text) && toggled.pressed === 'false' && toggled.eyeOff, JSON.stringify(toggled));

  const restored = await page.evaluate(async () => {
    document.querySelector('[data-opcard="restore"]').click();
    await new Promise((r) => setTimeout(r, 200));
    const row = [...document.querySelectorAll('.opcard-layer-item')].find((li) => li.querySelector('.opcard-layer-name').textContent === '称号内容');
    return {
      value: document.querySelector('.opcard-text').value,
      snippet: row.querySelector('.opcard-layer-snippet').textContent,
      toggleText: document.querySelector('[data-opcard="toggle-text"]').textContent.trim(),
      restoreDisabled: document.querySelector('[data-opcard="restore"]').disabled,
    };
  });
  check('文字:「恢复原样」把内容与显隐一起还原',
    restored.value === pickLayer.before && !/回归测试标题/.test(restored.snippet)
      && /显示中/.test(restored.toggleText) && restored.restoreDisabled === true,
    JSON.stringify({ before: pickLayer.before, ...restored }));

  /* ---- 9. 背景 ---- */
  const bgState = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 300; c.height = 480;
    const g = c.getContext('2d');
    g.fillStyle = '#3388ff'; g.fillRect(0, 0, 300, 480);
    g.fillStyle = '#ffcc00'; g.fillRect(0, 0, 80, 80);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], '回归背景.png', { type: 'image/png' }));
    const input = document.querySelector('[data-bg-file]');
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 900));
    const name = document.querySelector('[data-bg-name]').textContent;
    const controlsHidden = document.querySelector('[data-bg-controls]').hidden;
    const scale = document.querySelector('[data-bg-scale]');
    scale.value = '200';
    scale.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 200));
    return {
      name,
      controlsHidden,
      source: document.querySelector('[data-bg-source]').textContent,
      readout: document.querySelector('[data-bg-scale-v]').textContent,
      clearHidden: document.querySelector('[data-opcard="clear-bg"]').hidden,
      status: document.querySelector('.opcard-status')?.textContent || '',
    };
  });
  check('背景:上传自定义图 → 名字不再是「未替换」、裁剪控件出现',
    bgState.name === '回归背景.png' && !bgState.controlsHidden && !bgState.clearHidden && bgState.source === '自定义图片',
    JSON.stringify(bgState));
  check('背景:大小滑杆拉到 200 → 读数 200%',
    bgState.readout === '200%', JSON.stringify(bgState));
  await shot(page, 'verify-opcard-background.png');

  const bgCleared = await page.evaluate(async () => {
    document.querySelector('[data-opcard="clear-bg"]').click();
    await new Promise((r) => setTimeout(r, 250));
    return {
      name: document.querySelector('[data-bg-name]').textContent,
      controlsHidden: document.querySelector('[data-bg-controls]').hidden,
      readout: document.querySelector('[data-bg-scale-v]').textContent,
      source: document.querySelector('[data-bg-source]').textContent,
    };
  });
  check('背景:恢复默认后回到 GitCode 的 Card_Ma3HC_5g_4、读数 100%',
    bgCleared.name === defaults.bgName && bgCleared.readout === '100%' && /DFAsset/.test(bgCleared.source),
    JSON.stringify({ expect: defaults.bgName, ...bgCleared }));

  /* ---- 9b. 背景素材库(DFAsset 的 Card / Skin) ---- */
  const bgPicker = await page.evaluate(async () => {
    const btns = [...document.querySelectorAll('[data-opcard="pick-bg"]')];
    btns[btns.length - 1].click();
    await new Promise((r) => setTimeout(r, 500));
    const d = document.querySelector('#opcardPicker');
    const before = {
      open: d.open,
      title: document.querySelector('.imged-picker-title')?.textContent || '',
      assets: document.querySelectorAll('#opcardPicker [data-asset]').length,
      uploadCells: document.querySelectorAll('#opcardPicker [data-upload-bg]').length,
      chips: [...document.querySelectorAll('[data-pick-group]')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()),
      count: document.querySelector('.imged-picker-count')?.textContent || '',
    };
    /* 挑一张皮肤(分类胶囊「皮肤」里第一格) */
    const skinChip = [...document.querySelectorAll('[data-pick-group]')].find((c) => /皮肤/.test(c.textContent));
    if (skinChip) skinChip.click();
    await new Promise((r) => setTimeout(r, 150));
    const vis = [...document.querySelectorAll('.opcard-pick-item[data-asset]')].filter((e) => !e.hidden);
    const skinId = vis[0]?.dataset.asset || '';
    vis[0]?.click();
    await new Promise((r) => setTimeout(r, 1500));
    return {
      ...before,
      skinId,
      dialogClosed: !document.querySelector('#opcardPicker').open,
      name: document.querySelector('[data-bg-name]')?.textContent || '',
      source: document.querySelector('[data-bg-source]')?.textContent || '',
      status: document.querySelector('.opcard-status')?.textContent || '',
    };
  });
  check('背景:选择器列出 DFAsset 名片库 190 张 + 上传格,分类有「名片 / 皮肤」',
    bgPicker.open === true && bgPicker.title === '选择背景'
      && bgPicker.assets === 190 && bgPicker.uploadCells === 1
      && bgPicker.chips.some((t) => /名片/.test(t)) && bgPicker.chips.some((t) => /皮肤/.test(t)),
    JSON.stringify(bgPicker));
  check('背景:选一张皮肤素材后对话框关闭、名字与来源换成该素材',
    bgPicker.dialogClosed && bgPicker.name !== defaults.bgName && /DFAsset · 名片素材/.test(bgPicker.source),
    JSON.stringify({ skinId: bgPicker.skinId, name: bgPicker.name, source: bgPicker.source, status: bgPicker.status }));
  await shot(page, 'verify-opcard-bg-picker.png');
  await page.evaluate(async () => {
    document.querySelector('[data-opcard="clear-bg"]').click();
    await new Promise((r) => setTimeout(r, 800));
  });

  /* ---- 10. 导出 PNG ---- */
  await page.evaluate(() => {
    window.__opcardSaved = null;
    window.dfaeDownloads = {
      save: async (n, bytes) => { window.__opcardSaved = { name: n, size: bytes?.length || 0 }; return { mode: 'auto', name: n, entry: { id: 'fake' } }; },
      reveal: async () => true,
    };
  });
  const exportStart = Date.now();
  await page.evaluate(() => document.querySelector('[data-opcard="export"]').click());
  await page.waitForFunction(() => { const r = document.querySelector('.opcard-result'); return r && !r.hidden; }, { timeout: 120000, polling: 200 })
    .catch(() => {});
  await sleep(300);
  const exported = await page.evaluate(() => {
    const r = document.querySelector('.opcard-result');
    return {
      hidden: r.hidden,
      state: r.dataset.state,
      title: document.querySelector('.opcard-result-title').textContent,
      name: document.querySelector('.opcard-result-name').textContent,
      note: document.querySelector('.opcard-result-note').textContent,
      saved: window.__opcardSaved,
      revealHidden: document.querySelector('.opcard-result [data-opcard="reveal"]').hidden,
      btnText: document.querySelector('.opcard-actions .imged-btn-text').textContent,
    };
  });
  check('导出:点导出 → 结果卡 data-state=ok、文件名是 operator-card-*.png、落盘走桥',
    exported.hidden === false && exported.state === 'ok'
      && /^operator-card-\d{8}-\d{6}\.png$/.test(exported.name)
      && !!exported.saved && exported.saved.name === exported.name && exported.saved.size > 1024
      && exported.btnText.trim() === '导出 PNG',
    JSON.stringify({ ...exported, ms: Date.now() - exportStart }));
  await shot(page, 'verify-opcard-export.png');

  /* ---- 11. 切回结算图 ---- */
  await page.evaluate(() => document.querySelector('[data-imged-mode="settlement"]').click());
  await sleep(800);
  const back = await page.evaluate(() => {
    const body = document.querySelector('.imged-body');
    const panel = document.querySelector('.imged-panel');
    const c = document.querySelector('.imged-canvas');
    return {
      bodyHidden: body.hidden,
      bodyDisplay: getComputedStyle(body).display,
      hostHidden: document.querySelector('.opcard-host').hidden,
      panelVisible: !!panel && !panel.hidden && getComputedStyle(panel).display !== 'none',
      canvas: c ? { w: c.width, h: c.height } : { w: 0, h: 0 },
      cardTabActive: document.querySelector('[data-imged-mode="card"]').getAttribute('aria-selected'),
      settleActive: document.querySelector('[data-imged-mode="settlement"]').getAttribute('aria-selected'),
    };
  });
  check('切回结算图:.imged-body 重新可见、.opcard-host 隐藏、结算图面板与画布还在',
    back.bodyHidden === false && back.bodyDisplay !== 'none' && back.hostHidden === true
      && back.panelVisible && back.canvas.w === 1920 && back.canvas.h === 1066
      && back.cardTabActive === 'false' && back.settleActive === 'true',
    JSON.stringify(back));
  await shot(page, 'verify-opcard-settlement-back.png');

  /* ---- 12. 窄屏 ---- */
  await page.setViewport({ width: 900, height: 800 });
  await sleep(400);
  await toCard(page);
  await sleep(600);
  const narrow = await page.evaluate(() => {
    const body = document.querySelector('.opcard-body');
    const panel = document.querySelector('.opcard-panel');
    return {
      ox: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      flex: getComputedStyle(body).flexDirection,
      bodyW: Math.round(body.getBoundingClientRect().width),
      panelW: Math.round(panel.getBoundingClientRect().width),
      stageH: Math.round(document.querySelector('.opcard-stage').getBoundingClientRect().height),
      panelH: Math.round(panel.getBoundingClientRect().height),
      bodyH: Math.round(body.getBoundingClientRect().height),
    };
  });
  check('窄屏 900×800:无横向溢出、.opcard-body 改成上下分栏(column)',
    narrow.ox <= 0 && narrow.flex === 'column' && narrow.panelW <= narrow.bodyW + 1
      && narrow.panelH > 0 && narrow.stageH > 0,
    JSON.stringify(narrow));
  await shot(page, 'verify-opcard-narrow.png');

  /* ---- 13. 手机 390×844:编辑区复用结算图同款拉条 + 分区 chips(2026-12) ---- */
  await page.setViewport({ width: 390, height: 844 });
  await sleep(800);
  const mob0 = await page.evaluate(() => {
    const panel = document.querySelector('.opcard-panel');
    const grip = panel.querySelector('.imged-m-grip');
    const chips = panel.querySelector('.imged-m-chips');
    const visible = (el) => !!el && el.getClientRects().length > 0;
    return {
      ox: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      gripVis: visible(grip),
      gripH: grip ? Math.round(grip.getBoundingClientRect().height) : 0,
      chipsVis: visible(chips),
      chips: chips ? [...chips.querySelectorAll('.imged-m-chip')].map((c) => c.textContent.trim()) : [],
      sheetVar: panel.style.getPropertyValue('--imged-sheet'),
      h: Math.round(panel.getBoundingClientRect().height),
      tabsHidden: getComputedStyle(panel.querySelector('.opcard-tabs')).display === 'none',
    };
  });
  check('手机 390×844:干员名片编辑区有结算图同款拉条 + 分区 chips(高度写 --imged-sheet)',
    mob0.ox <= 0 && mob0.gripVis && mob0.gripH === 22 && mob0.chipsVis
      && mob0.chips.join('|') === '背景|徽章|称号|文案|文字图层' && /px$/.test(mob0.sheetVar) && mob0.tabsHidden && mob0.h > 0,
    JSON.stringify(mob0));

  /* 拉条下拖收起、点按展开(与结算图同一份 src/mobile-sheet.ts) */
  const sheetH = () => page.evaluate(() => Math.round(document.querySelector('.opcard-panel').getBoundingClientRect().height));
  const gripC = () => page.evaluate(() => {
    const r = document.querySelector('.opcard-panel .imged-m-grip').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  const h0 = await sheetH();
  let gp = await gripC();
  await page.mouse.move(gp.x, gp.y);
  await page.mouse.down();
  await page.mouse.move(gp.x, gp.y + 160, { steps: 10 });
  await page.mouse.up();
  await sleep(450);
  const h1 = await sheetH();
  gp = await gripC();
  await page.mouse.click(gp.x, gp.y);
  await sleep(450);
  const h2 = await sheetH();
  check('手机:干员名片拉条下拖收起、点按展开', h1 < h0 - 80 && h2 > h1 + 80, JSON.stringify({ half: h0, collapsed: h1, expanded: h2 }));

  /* chips:点「称号」= 切到称号段并高亮该 chip */
  await page.evaluate(() => document.querySelector('.opcard-panel [data-opcard-jump="title"]').click());
  await sleep(500);
  const chipTitle = await page.evaluate(() => ({
    active: [...document.querySelectorAll('.opcard-panel .imged-m-chip')].filter((c) => c.getAttribute('aria-current') === 'true').map((c) => c.textContent.trim()),
    shown: [...document.querySelectorAll('.opcard-scene [data-sec]')].filter((s) => !s.hidden).map((s) => s.dataset.sec),
    titleVisible: !!document.querySelector('.opcard-title') && document.querySelector('.opcard-title').getClientRects().length > 0,
  }));
  check('手机:干员名片 chips「称号」一键切到称号段(只剩称号段可见、chip 高亮)',
    chipTitle.active.join('|') === '称号' && chipTitle.shown.join('|') === 'title' && chipTitle.titleVisible,
    JSON.stringify(chipTitle));
  await shot(page, 'verify-opcard-mobile.png');

  /* 整个流程的 JS 报错 */
  const hardErrs = errs.filter((t) => !isNetNoise(t));
  check('桌面:整个干员名片流程没有 pageerror / console error(忽略 gitcode 取图噪声)',
    hardErrs.length === 0, hardErrs.slice(0, 3).join(' | '));

  await page.close();
}

await browser.close();
for (const line of out) console.log(line);
console.log(failures ? ('FAILED ' + failures + ' 项') : 'ALL PASS');
process.exit(failures ? 1 : 0);