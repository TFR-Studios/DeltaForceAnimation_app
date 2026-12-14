/* 功能模块回归(常驻,不参与构建):
 *   node tools/verify-feature-modules.mjs [--url http://127.0.0.1:5173/]
 *
 * 守的是 src/features/ 这套模块系统的**可观察性质**:
 *   1) 导航轨由注册表生成,顺序 = 创作(home/editor/image)→ 工具 → 系统;
 *   2) 功能页容器是**第一次进入**时才建的(index.html 里不再有写死的 viewImage / viewAudio …);
 *   3) 每个功能页都能挂载出自己根节点(无桥时是「仅桌面可用」空态,mount 仍然成功);
 *   4) 同一次会话里反复进出不会重复创建容器 / 重复挂载;
 *   5) 手机端只留底栏五格(platform: 'desktop' 的功能与下载列表被滤掉);
 *   6) 「关于」不再是一格:原关于页并入设置页的「关于与更新」卡片,导航里没有 about。
 * 依赖:npm run dev(默认连 5173),puppeteer-core + 本机 Chrome / Edge。
 * 目录级删除测试(删掉 feature.ts 后入口消失)见 tools/verify-modularity.mjs。
 */
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const BASE = arg('url', 'http://127.0.0.1:5173/');
const OUT = arg('out', 'release/features');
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

const FAKE = () => {
  window.dfaeDesktop = { isDesktop: true, platform: 'win32', getInfo: async () => ({ version: '1.1.6' }) };
  window.dfaeDownloads = { isDesktop: true, list: async () => ({ entries: [] }), reveal: async () => true };
};

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'shell', args: ['--no-sandbox', '--disable-gpu'] });

const railOf = () => [...document.querySelectorAll('.rail-item')]
  .filter((b) => b.getClientRects().length > 0)
  .map((b) => b.dataset.page);

try {
  /* ---------- 桌面 ---------- */
  {
    const page = await browser.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push('pageerror: ' + e.message.slice(0, 160)));
    page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 160)); });
    await page.evaluateOnNewDocument(FAKE);
    await page.setViewport({ width: 1480, height: 940, deviceScaleFactor: 1 });
    await page.goto(BASE + '?view=home', { waitUntil: 'networkidle2', timeout: 30000 });
    await sleep(600);

    const initial = await page.evaluate(() => ({
      rail: [...document.querySelectorAll('.rail-item')].filter((b) => b.getClientRects().length > 0).map((b) => b.dataset.page),
      ids: ['viewImage', 'viewAudio', 'viewIcons', 'viewSettings'].map((id) => !!document.getElementById(id)),
      features: [...document.querySelectorAll('.rail-item[data-feature]')].map((b) => b.dataset.feature),
    }));
    check('桌面:导航顺序 = 创作 / 工具 / 系统(无 about,关于已并入设置)',
      JSON.stringify(initial.rail) === JSON.stringify(['home', 'editor', 'image', 'audio', 'icons', 'logs', 'downloads', 'settings']),
      JSON.stringify(initial.rail));
    check('桌面:功能入口带 data-feature 标记', JSON.stringify(initial.features) === JSON.stringify(['image', 'audio', 'icons', 'settings']), JSON.stringify(initial.features));
    check('桌面:功能页容器**尚未**创建(按需)', JSON.stringify(initial.ids) === JSON.stringify([false, false, false, false]), JSON.stringify(initial.ids));

    const enter = async (id, sel, waitFor) => {
      await page.evaluate((p) => document.querySelector('.rail-item[data-page="' + p + '"]').click(), id);
      const ok = await page.waitForFunction((q) => !!document.querySelector(q), { timeout: 15000, polling: 100 }, sel)
        .then(() => true).catch(() => false);
      if (waitFor) await sleep(waitFor);
      return ok;
    };

    check('图片编辑器:进入后容器与页面都出现', await enter('image', '#viewImage .imged, #viewImage .imged-host .imged', 800));
    check('设置页:进入后渲染 .settings-page', await enter('settings', '#viewSettings .settings-page', 600));
    const aboutCard = await page.evaluate(() => {
      const card = document.querySelector('#viewSettings [data-role="aboutCard"]');
      return {
        card: !!card,
        check: !!document.querySelector('#viewSettings [data-role="checkUpdate"]'),
        version: (document.querySelector('#viewSettings [data-role="versionValue"]') || {}).textContent || '',
      };
    });
    check('设置页:「关于与更新」卡片含版本与检查更新(原关于页的唯一去向)',
      aboutCard.card && aboutCard.check && /^v\d/.test(aboutCard.version),
      JSON.stringify(aboutCard));
    check('音频提取:进入后渲染 .audio-page', await enter('audio', '#viewAudio .audio-page', 600));
    check('图标提取:进入后渲染 .icons-page', await enter('icons', '#viewIcons .icons-page', 600));

    const dup = await page.evaluate(() => ({
      audio: document.querySelectorAll('#viewAudio').length,
      sections: document.querySelectorAll('.app-body > .page').length,
      mounted: [...document.querySelectorAll('.rail-item[data-page="audio"]')].length,
    }));
    check('重复进入不会重复创建容器/入口', dup.audio === 1 && dup.mounted === 1, JSON.stringify(dup));

    /* 再进一次图标页:页面模块自己会 dispose 旧实例后再挂载,根节点必须仍然只有一份 */
    await page.evaluate(() => document.querySelector('.rail-item[data-page="home"]').click());
    await sleep(200);
    await page.evaluate(() => document.querySelector('.rail-item[data-page="icons"]').click());
    await sleep(600);
    const again = await page.evaluate(() => document.querySelectorAll('#viewIcons .icons-page').length);
    check('图标页二次进入只剩一份根节点', again === 1, again);

    check('桌面:全程无 JS 报错', errs.length === 0, errs.slice(0, 3).join(' | '));
    await page.screenshot({ path: path.join(OUT, 'features-desktop.png') });
    await page.close();
  }

  /* ---------- 手机 ---------- */
  {
    const page = await browser.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push('pageerror: ' + e.message.slice(0, 160)));
    page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 160)); });
    await page.evaluateOnNewDocument(() => { window.__DFAE_MOBILE__ = true; });
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await page.goto(BASE + '?view=home&ui=mobile', { waitUntil: 'networkidle2', timeout: 30000 });
    await sleep(600);
    const rail = await page.evaluate(railOf);
    check('手机:底栏五格(桌面专属功能已滤掉,关于并入设置)',
      JSON.stringify(rail) === JSON.stringify(['home', 'editor', 'image', 'logs', 'settings']),
      JSON.stringify(rail));
    check('手机:无 JS 报错', errs.length === 0, errs.slice(0, 3).join(' | '));
    await page.screenshot({ path: path.join(OUT, 'features-mobile.png') });
    await page.close();
  }
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(OUT, 'features-report.txt'), out.join('\n') + '\n');
console.log(out.join('\n'));
console.log(failures ? '\nFAILED ' + failures : '\nALL PASS');
process.exit(failures ? 1 : 0);