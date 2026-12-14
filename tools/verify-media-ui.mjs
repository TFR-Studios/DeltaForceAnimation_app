/* 图片提取页(图标 / 图片资源 / 贴图 + 分类树)回归(常驻,不参与构建):
 *   node tools/verify-media-ui.mjs [--url http://127.0.0.1:5173/]
 *
 * 前置:npm run dev。脚本在真实浏览器里**直接 import 页面模块**,不依赖应用外壳与主进程:
 *   · 分类树:全部资源 / 图标 / 图片资源 / 贴图 四个大类,每类只到 2~3 个粗分组;
 *   · 图标与"全部"是网格;图片资源与贴图是浏览式布局(左缩略图 + 右大图);
 *   · 双击缩略图弹出**独立窗口**(可拖 / 可缩 / 最大化,不铺满整页);
 *   · 图片与贴图不参与染色;导出走 exportItems 统一入口。
 * 假桥不读游戏:预览字节用页面内 canvas 现画。
 */
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const BASE = arg('url', 'http://127.0.0.1:5173/');
const OUT = arg('out', 'release/media-ui-verify');
const CHROME = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  process.env.LOCALAPPDATA + '\\Google\\Chrome\\Application\\chrome.exe',
].find((p) => p && fs.existsSync(p));
if (!CHROME) { console.error('NO_BROWSER'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = [];
let failures = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failures++;
  out.push((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  -> ' + extra : ''));
};

const FAKE = () => {
  const paint = (w, h, a, b, label) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, a); grad.addColorStop(1, b);
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,255,.9)';
    g.font = 'bold 24px sans-serif';
    g.fillText(label, 10, h - 12);
    return c;
  };
  const toBytes = async (canvas) => {
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    return new Uint8Array(await blob.arrayBuffer());
  };
  const iconCats = ['HUD', '通用图标', '任务与活动'];
  const imageCats = ['道具与武器图标', '名片与皮肤'];
  const textureCats = ['地形与地貌', '特效'];
  const icons = Array.from({ length: 48 }, (_, i) => {
    const cat = iconCats[i % 3];
    const n = String(i + 1).padStart(3, '0');
    return {
      id: 'UI/UIAtlas/Fake/BakedSprite/' + cat + '_Icon_' + n,
      name: cat + '_Icon_' + n, kind: 'icon', cat, group: 'Fake',
      vpath: 'Content/UI/UIAtlas/Fake/BakedSprite/' + cat + '_Icon_' + n,
      pak: 'pakchunk0-WindowsClient.pak', uv: [0, 0], dim: [256, 256], atlas: 'x', hd: i === 0,
    };
  });
  const images = Array.from({ length: 12 }, (_, i) => {
    const cat = imageCats[i % 2];
    const n = String(i + 1).padStart(2, '0');
    return {
      id: 'UI/UIIcon/' + cat + '/Pic_' + n,
      name: 'Pic_' + n, kind: 'image', cat, group: 'UI',
      pak: 'pakchunk1-WindowsClient.pak', uv: [0, 0], w: 640, h: 400, format: 'PF_BC7', mips: 2,
    };
  });
  const textures = Array.from({ length: 12 }, (_, i) => {
    const cat = textureCats[i % 2];
    const n = String(i + 1).padStart(2, '0');
    return {
      id: 'MaterialLib/' + cat + '/T_' + n,
      name: 'T_' + n, kind: 'texture', cat, group: 'Mat',
      pak: 'pakchunk2-WindowsClient.pak', uv: [0, 0], w: 1024, h: 1024, format: 'PF_BC7', mips: 2,
    };
  });
  const all = icons.concat(images, textures);
  const byKind = {
    icon: iconCats.map((c) => ({ key: c, label: c, count: icons.filter((i) => i.cat === c).length })),
    image: imageCats.map((c) => ({ key: c, label: c, count: images.filter((i) => i.cat === c).length })),
    texture: textureCats.map((c) => ({ key: c, label: c, count: textures.filter((i) => i.cat === c).length })),
  };
  window.__mediaCalls = { preview: 0, export: 0, search: 0 };
  window.dfaeIcons = {
    isDesktop: true,
    detectGameDir: async () => ({ ok: true, dir: 'J:\\fake\\DeltaForce(2001918)' }),
    getGameDir: async () => ({ dir: 'J:\\fake\\DeltaForce(2001918)', valid: true }),
    pickGameDir: async () => ({ ok: true, dir: 'J:\\fake' }),
    setGameDir: async () => ({ ok: true, valid: true, pakCount: 2 }),
    getIndexState: async () => ({
      ready: true, count: all.length, builtAt: 1700000000000, stale: false, building: false,
      gameDir: 'J:\\fake',
      kindCounts: { icon: icons.length, image: images.length, texture: textures.length },
    }),
    buildIndex: async () => ({ ok: true, count: all.length }),
    onIndexProgress: () => () => {},
    search: async (opts) => {
      window.__mediaCalls.search++;
      const q = (opts.query || '').toLowerCase();
      const cat = opts.cat || 'all';
      const list = all.filter((it) => (opts.kind && opts.kind !== 'all' ? it.kind === opts.kind : true)
        && (cat === 'all' || it.cat === cat)
        && (!q || it.name.toLowerCase().includes(q) || it.cat.toLowerCase().includes(q)));
      return { total: list.length, items: list.slice(opts.offset || 0, (opts.offset || 0) + (opts.limit || 120)) };
    },
    getCategories: async () => {
      const merged = new Map();
      for (const kind of ['icon', 'image', 'texture']) {
        for (const c of byKind[kind]) {
          const rec = merged.get(c.key) || { key: c.key, label: c.key, count: 0 };
          rec.count += c.count;
          merged.set(c.key, rec);
        }
      }
      return { items: [...merged.values()], byKind, kindCounts: { icon: icons.length, image: images.length, texture: textures.length, all: all.length } };
    },
    preview: async (opts) => {
      window.__mediaCalls.preview++;
      const kind = opts.kind || (String(opts.id).startsWith('MaterialLib/') ? 'texture' : (String(opts.id).startsWith('UI/') ? 'image' : 'icon'));
      const edge = Number(opts.maxEdge) > 300 ? 1024 : 320;
      const canvas = kind === 'icon'
        ? paint(128, 128, '#f59e0b', '#ef4444', 'ICON')
        : (kind === 'texture' ? paint(edge, edge, '#065f46', '#34d399', 'TEXTURE') : paint(edge, Math.round(edge * 0.6), '#2563eb', '#a78bfa', 'IMAGE'));
      return { ok: true, data: await toBytes(canvas), width: canvas.width, height: canvas.height };
    },
    exportItems: async (opts) => {
      window.__mediaCalls.export++;
      return { ok: true, saved: (opts.ids || []).length, failed: 0, outDir: 'C:\\fake\\Out' };
    },
    exportIcons: async (opts) => {
      window.__mediaCalls.export++;
      return { ok: true, saved: (opts.ids || []).length, failed: 0, outDir: 'C:\\fake\\Out' };
    },
    getExportDir: async () => ({ dir: 'C:\\fake\\Out' }),
    pickExportDir: async () => ({ ok: true, dir: 'C:\\fake\\Out2' }),
  };
  window.dfaeDesktop = { isDesktop: true, revealFile: async () => true };
};

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'shell', args: ['--no-sandbox', '--disable-gpu'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await page.setViewport({ width: 1440, height: 960, deviceScaleFactor: 1 });
await page.evaluateOnNewDocument(FAKE);
await page.goto(BASE + '?view=home', { waitUntil: 'networkidle2', timeout: 30000 });

const clickTree = (kind, cat) => page.evaluate((kind, cat) => {
  document.querySelector('.icons-tree-label[data-tree-kind="' + kind + '"][data-tree-cat="' + cat + '"]')?.click();
}, kind, cat);
try {
  await page.evaluate(async () => {
    document.body.innerHTML = '<div id="media-host" style="width:min(1280px,100%);margin:0 auto;padding:20px"></div>';
    const mod = await import('/src/features/icons/page.ts');
    mod.initIconsPage(document.getElementById('media-host'));
  });
  await sleep(1600);

  const base = await page.evaluate(() => ({
    title: document.querySelector('.icons-head .page-title')?.textContent || '',
    cells: document.querySelectorAll('.icons-cell').length,
    count: document.querySelector('[data-role="count"]')?.textContent || '',
    tabs: [...document.querySelectorAll('.icons-kind')].map((e) => e.textContent || ''),
    chips: document.querySelectorAll('.icons-chip').length,
    catHidden: document.querySelector('[data-role="catPanel"]')?.hidden,
  }));
  check('标题是「图片提取」', base.title === '图片提取', base.title);
  check('图标侧仍是原来的类型分段 + 分类胶囊', base.tabs.length === 3 && base.chips >= 4 && base.catHidden === false, JSON.stringify(base).slice(0, 160));
  check('全部下网格有 72 个格子', base.cells === 72, String(base.cells));
  check('计数按三个大类拆开', /图标 48/.test(base.count) && /图片资源 12/.test(base.count) && /贴图 12/.test(base.count), base.count);

  /* 「图片」页:文件夹树 = 图片资源 / 贴图 两个根 */
  await page.evaluate(() => document.querySelector('.icons-kind[data-kind="image"]')?.click());
  await sleep(1500);
  const imagesTab = await page.evaluate(() => ({
    browse: !document.querySelector('[data-role="browser"]')?.hidden,
    gridHidden: !!document.querySelector('[data-role="gridBody"]')?.hidden,
    rows: document.querySelectorAll('.icons-browse-row').length,
    name: document.querySelector('[data-role="browseName"]')?.textContent || '',
    previewShown: !document.querySelector('[data-role="browseImg"]')?.hidden,
    tintDisabled: !!document.querySelector('[data-role="iconTint"]')?.disabled,
    count: document.querySelector('[data-role="count"]')?.textContent || '',
    roots: [...document.querySelectorAll('.icons-tree-label[data-tree-cat="all"]')].map((e) => e.textContent || ''),
    crumbs: document.querySelector('[data-role="crumbs"]')?.textContent || '',
    catHidden: document.querySelector('[data-role="catPanel"]')?.hidden,
    selected: [...document.querySelectorAll('.icons-tree-label[aria-selected="true"]')].map((e) => e.textContent || ''),
  }));
  check('图片:换成浏览式布局(网格隐藏、胶囊收起)', imagesTab.browse && imagesTab.gridHidden && imagesTab.catHidden && imagesTab.rows === 12, JSON.stringify(imagesTab).slice(0, 160));
  check('文件夹树只有 图片资源 / 贴图 两个根', imagesTab.roots.length === 2 && imagesTab.roots[0].includes('图片资源') && imagesTab.roots[1].includes('贴图'), JSON.stringify(imagesTab.roots));
  check('面包屑显示 资源库 / 图片资源', /资源库\/图片资源/.test(imagesTab.crumbs), imagesTab.crumbs);
  check('图片:自动选中第一张并显示大图', /Pic_/.test(imagesTab.name) && imagesTab.previewShown, imagesTab.name);
  check('图片:染色锁住', imagesTab.tintDisabled);
  check('图片:计数 = 12', /共 12 项/.test(imagesTab.count), imagesTab.count);
  check('树里选中「图片资源」', imagesTab.selected.some((t) => t.includes('图片资源')), JSON.stringify(imagesTab.selected));

  await clickTree('image', '名片与皮肤');
  await sleep(1200);
  const grouped = await page.evaluate(() => ({
    rows: document.querySelectorAll('.icons-browse-row').length,
    count: document.querySelector('[data-role="count"]')?.textContent || '',
    cats: [...document.querySelectorAll('.icons-browse-row small')].map((e) => e.textContent || ''),
    crumbs: document.querySelector('[data-role="crumbs"]')?.textContent || '',
    guide: getComputedStyle(document.querySelector('.icons-tree-group')).borderLeftWidth + '|' + getComputedStyle(document.querySelector('.icons-tree-group'), '::before').width,
  }));
  check('点分组只留该类(6 张,计数带分类名)', grouped.rows === 6 && /共 6 项/.test(grouped.count) && /当前分类：名片与皮肤/.test(grouped.count), JSON.stringify(grouped).slice(0, 140));
  check('列表读数里是分组名', grouped.cats.every((t) => t.includes('名片与皮肤')), JSON.stringify(grouped.cats.slice(0, 3)));
  check('面包屑补上当前分组', /资源库\/图片资源\/名片与皮肤/.test(grouped.crumbs), grouped.crumbs);

  /* 面包屑回到文件夹根 */
  await page.evaluate(() => document.querySelector('.icons-crumb[data-crumb-kind="image"][data-crumb-cat="all"]')?.click());
  await sleep(1000);
  const crumbBack = await page.evaluate(() => ({
    rows: document.querySelectorAll('.icons-browse-row').length,
    crumbs: document.querySelector('[data-role="crumbs"]')?.textContent || '',
  }));
  check('点面包屑回到文件夹全部(12 张)', crumbBack.rows === 12 && /资源库\/图片资源$/.test(crumbBack.crumbs), JSON.stringify(crumbBack));

  /* 双击 -> 独立窗口 */
  await page.evaluate(() => {
    document.querySelectorAll('.icons-browse-row')[0]?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
  await sleep(1200);
  const viewer = await page.evaluate(() => {
    const winEl = document.querySelector('[data-role="vWindow"]');
    const r = winEl ? winEl.getBoundingClientRect() : null;
    return {
      open: !document.querySelector('.icons-viewer')?.hidden,
      x: r ? Math.round(r.x) : 0, y: r ? Math.round(r.y) : 0,
      w: r ? Math.round(r.width) : 0, h: r ? Math.round(r.height) : 0,
      vw: window.innerWidth, vh: window.innerHeight,
      title: document.querySelector('[data-role="vTitle"]')?.textContent || '',
      sub: document.querySelector('[data-role="vSub"]')?.textContent || '',
      hasTitlebar: !!document.querySelector('[data-role="vDrag"]'),
      hasGrip: !!document.querySelector('[data-role="vGrip"]'),
      hasMax: !!document.querySelector('[data-role="vMax"]'),
      fullPage: !!document.querySelector('.icons-viewer-panel'),
    };
  });
  check('双击缩略图弹出独立窗口(不是铺满整页)', viewer.open && viewer.w < viewer.vw - 80 && viewer.h < viewer.vh - 80 && viewer.x > 0 && viewer.y > 0 && !viewer.fullPage, JSON.stringify(viewer).slice(0, 160));
  check('窗口有标题栏 / 缩放手柄 / 最大化', viewer.hasTitlebar && viewer.hasGrip && viewer.hasMax);
  check('窗口读数是图片资源', /图片 · 原样导出/.test(viewer.sub) && /尺寸/.test(viewer.sub), viewer.sub);
  const stage = await page.evaluate(() => {
    const r = document.querySelector('.icons-viewer-stage')?.getBoundingClientRect();
    return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
  });
  await page.mouse.move(stage.x, stage.y);
  await page.mouse.wheel({ deltaY: -600 });
  await sleep(300);
  const zoomed = await page.evaluate(() => document.querySelector('[data-role="vZoom"]')?.textContent || '');
  check('窗口内滚轮缩放', /^\d+%$/.test(zoomed) && zoomed !== '100%', zoomed);
  await page.evaluate(() => {
    const el = document.querySelector('.icons-viewer-stage');
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }));
  });
  await sleep(300);
  const reset = await page.evaluate(() => document.querySelector('[data-role="vZoom"]')?.textContent || '');
  check('窗口内双击复位', reset !== zoomed, zoomed + ' -> ' + reset);
  await page.keyboard.press('Escape');
  await sleep(300);
  const afterEsc = await page.evaluate(() => ({
    hidden: !!document.querySelector('.icons-viewer')?.hidden,
    browse: !document.querySelector('[data-role="browser"]')?.hidden,
  }));
  check('Esc 只关窗口,浏览界面还在', afterEsc.hidden && afterEsc.browse);

  await page.evaluate(() => document.querySelector('[data-role="browseExport"]')?.click());
  await sleep(900);
  const exported = await page.evaluate(() => ({
    text: document.querySelector('[data-role="resultCard"]')?.textContent || '',
    calls: window.__mediaCalls.export,
  }));
  check('浏览界面导出走统一入口', /已导出 1 个 PNG/.test(exported.text) && exported.calls >= 1, JSON.stringify(exported));

  /* 贴图大类 */
  await clickTree('texture', 'all');
  await sleep(1500);
  const texTab = await page.evaluate(() => ({
    browse: !document.querySelector('[data-role="browser"]')?.hidden,
    rows: document.querySelectorAll('.icons-browse-row').length,
    name: document.querySelector('[data-role="browseName"]')?.textContent || '',
    count: document.querySelector('[data-role="count"]')?.textContent || '',
    tintDisabled: !!document.querySelector('[data-role="iconTint"]')?.disabled,
  }));
  check('贴图:独立的浏览界面(12 张)', texTab.browse && texTab.rows === 12 && /共 12 项/.test(texTab.count), JSON.stringify(texTab));
  check('贴图:染色锁住', texTab.tintDisabled);
  const texView = await page.evaluate(() => ({
    crumbs: document.querySelector('[data-role="crumbs"]')?.textContent || '',
    groups: [...document.querySelectorAll('.icons-tree-label--group')].map((e) => e.dataset.treeKind + ':' + e.dataset.treeCat),
  }));
  check('贴图:面包屑显示 资源库 / 贴图', /资源库\/贴图$/.test(texView.crumbs), texView.crumbs);
  check('树里展开贴图并列出粗分组', texView.groups.includes('texture:地形与地貌') && texView.groups.includes('texture:特效'), JSON.stringify(texView.groups.filter((g) => g.startsWith('texture'))));

  /* 回图标:原界面(网格 + 胶囊),染色可用 */
  await page.evaluate(() => document.querySelector('.icons-kind[data-kind="icon"]')?.click());
  await sleep(1200);
  const iconTab = await page.evaluate(() => ({
    cells: document.querySelectorAll('.icons-cell').length,
    browseHidden: !!document.querySelector('[data-role="browser"]')?.hidden,
    gridVisible: !document.querySelector('[data-role="gridBody"]')?.hidden,
    tintDisabled: !!document.querySelector('[data-role="iconTint"]')?.disabled,
    chips: document.querySelectorAll('.icons-chip').length,
    catHidden: document.querySelector('[data-role="catPanel"]')?.hidden,
  }));
  check('图标:网格 + 胶囊回来、染色可用', iconTab.cells === 48 && iconTab.browseHidden && iconTab.gridVisible && !iconTab.tintDisabled && iconTab.chips >= 2 && !iconTab.catHidden, JSON.stringify(iconTab));

  await page.evaluate(() => document.querySelector('.icons-kind[data-kind="all"]')?.click());
  await sleep(1000);
  const allTab = await page.evaluate(() => ({
    cells: document.querySelectorAll('.icons-cell').length,
    chips: document.querySelectorAll('.icons-chip').length,
    catHidden: document.querySelector('[data-role="catPanel"]')?.hidden,
  }));
  check('全部:回到并集网格与全部胶囊', allTab.cells === 72 && allTab.chips >= 4 && !allTab.catHidden, JSON.stringify(allTab));
  check('全程无脚本错误', errors.length === 0, errors.slice(0, 2).join(' | '));

  await page.screenshot({ path: path.join(OUT, 'media-ui.png') });
} catch (error) {
  failures++;
  out.push('FAIL 脚本异常: ' + (error && error.message ? error.message : String(error)));
} finally {
  await browser.close();
}

console.log(out.join('\n'));
if (failures) {
  console.error('\n失败 ' + failures + ' 项');
  process.exit(1);
}
console.log('\n全部通过(' + out.length + ' 项)');
