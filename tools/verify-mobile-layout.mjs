/* 窄屏(手机/竖屏平板)布局验证:主布局单栏化、舞台不塌成 0 高度、只剩页面一层滚动、状态栏吸底。
 * 背景:窄屏独有的一类回归 —— 侧栏固定 320px 且 flex-shrink:0,390px 视口里预览区只剩 70px,
 * 舞台被压成 46×2,applyFit 据此算出的 baseScale 是 0,动画完全看不见(而且页面不报错)。
 * 所以这里断言的不是"样式写对了",而是"动画真的看得见 + 只有一层滚动条"。
 * 用 dev 服务器跑:npm run dev 后 node tools/verify-mobile-layout.mjs */
import puppeteer from 'puppeteer-core';
import { fileURLToPath } from 'node:url';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const URL_ = process.env.VERIFY_BASE || 'http://127.0.0.1:5173/';
const shot = (n) => fileURLToPath(new URL('./' + n, import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = []; let failures = 0;
const check = (n, ok, extra = '') => { if (!ok) failures++; out.push((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  -> ' + extra : '')); };

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox','--disable-gpu'] });

async function open(w, h, mobileShell = false) {
  const page = await browser.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(String(e.message)));
  await page.setViewport({ width: w, height: h, isMobile: w < 600, hasTouch: w < 600 });
  /* 多页外壳(2026-11)之后默认页是主页,编辑器是 ?view=editor;
   * 这份脚本量的是编辑器几何,必须显式落在编辑器上,否则 #stage 是 hidden(全 0)。
   * mobileShell=true 时再加 ?ui=mobile:那是 src/mobile.ts 留的调试开关,用来在
   * 无触屏的 headless 里跑**手机外壳**本身(浮动胶囊底栏的所有规则都以
   * html[data-ui='mobile'] 开头,没有这个开关就跑不到它们)。 */
  await page.goto(URL_ + (URL_.includes('?') ? '&' : '?') + 'view=editor' + (mobileShell ? '&ui=mobile' : ''), { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => document.querySelector('#app-loading')?.classList.contains('is-hidden'), { timeout: 240000, polling: 500 });
  await sleep(1500);
  return { page, errs };
}

const probe = (page) => page.evaluate(() => {
  const de = document.documentElement, Q = (s) => document.querySelector(s);
  const box = (s) => { const b = Q(s).getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height), top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right) }; };
  /* 浮动胶囊底栏的几何:它是 position:fixed 的一枚浮层,不再占文档流里的 56px。
   * 这里量"它真的浮着、真的没压住底部内容、每格真的够点",而不是"它贴在页面最后一行"。 */
  const railEl = Q('.rail');
  const railCS = railEl ? getComputedStyle(railEl) : null;
  const navBox = Q('.rail-items');
  const navCS = navBox ? getComputedStyle(navBox) : null;
  const activeCell = Q('.rail-item.is-active');
  const cells = [...document.querySelectorAll('.rail-item')].filter((b) => b.getClientRects().length > 0)
    .map((b) => { const r = b.getBoundingClientRect(); return { page: b.dataset.page, w: Math.round(r.width), h: Math.round(r.height) }; });
  let navDelta = null;
  if (navBox && navCS && activeCell) {
    const rr = navBox.getBoundingClientRect(), ar = activeCell.getBoundingClientRect();
    const x = parseFloat(navCS.getPropertyValue('--m-nav-x')) || 0;
    const w = parseFloat(navCS.getPropertyValue('--m-nav-w')) || 0;
    navDelta = Math.round(Math.abs((x + w / 2) - (ar.left + ar.width / 2 - rr.left)));
  }
  const st = Q('#stage'), sr = st.getBoundingClientRect(), svg = st.querySelector('svg');
  const vr = svg ? svg.getBoundingClientRect() : null;
  const sp = Q('.side-panel');
  /* 横向溢出检测:只看"真的会撑出滚动条"的元素。
   * 被祖先裁掉的不算 —— 画布框定层 .preview-canvas 是 1:1 的真实像素尺寸(1920px 宽),
   * 它故意比舞台大、由 .preview-stage 的 overflow:hidden 裁掉,这正是"适配缩放"的做法。
   * 判据用 scrollWidth 与裁切祖先,而不是裸的 getBoundingClientRect。 */
  const clipped = (el) => {
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
      const o = getComputedStyle(n).overflowX;
      if (o === 'hidden' || o === 'clip' || o === 'auto' || o === 'scroll') return true;
    }
    return false;
  };
  let overflow = [];
  document.querySelectorAll('body *').forEach((el) => {
    const b = el.getBoundingClientRect();
    if (b.width && b.right > de.clientWidth + 1 && !clipped(el)) {
      overflow.push((el.id || el.className || el.tagName) + ':' + Math.round(b.right));
    }
  });
  const iconBtn = Q('.transport .icon-btn').getBoundingClientRect();
  return {
    vw: de.clientWidth, sw: de.scrollWidth,
    stage: box('#stage'), transport: box('.transport'),
    canvasVisible: !!(vr && vr.width > 20 && vr.height > 20 && vr.right > sr.left && vr.left < sr.right && vr.bottom > sr.top && vr.top < sr.bottom),
    innerScale: Q('#previewInner').style.transform,
    pageScrolls: de.scrollHeight > de.clientHeight,
    sideOwnScroll: sp.scrollHeight > sp.clientHeight + 1,
    sideW: Math.round(sp.getBoundingClientRect().width),
    stackDirection: getComputedStyle(Q('.layout')).flexDirection,
    statusbar: { pos: getComputedStyle(Q('#statusbar')).position, ...box('#statusbar') },
    iconBtn: { w: Math.round(iconBtn.width), h: Math.round(iconBtn.height) },
    ui: de.dataset.ui || 'desktop',
    rail: railEl && {
      ...box('.rail'),
      pos: railCS.position,
      z: Number(railCS.zIndex) || 0,
      radius: parseFloat(railCS.borderTopLeftRadius) || 0,
      mode: railEl.dataset.navMode || '',
    },
    cells, navDelta,
    panelPadBottom: parseFloat(getComputedStyle(sp).paddingBottom) || 0,
    overflow,
  };
});

/* 浮动胶囊底栏的断言(手机外壳专用)。四件事:
 *   ① 它真的浮着(position:fixed)且离底 ≥12px —— 压到系统手势条上会点不动;
 *   ② 它是胶囊(高 52-64、圆角成 pill),左右各留 ≥11px 且不出视口
 *      (iOS 26 浮动标签栏实测 62pt 高 / 左右 21pt,这里 60 / 16:320px 宽上五格才够 44);
 *   ③ 每格命中区 ≥44×44,透镜按选中格真实 rect 落在格心(±1px);
 *   ④ 它不挤占内容:面板自己补了底部留白,最后一行能滚到胶囊上方。 */
const assertPill = (name, s, h) => {
  const rail = s.rail || {};
  const inset = h - rail.bottom;
  const tag = name + 'px(手机壳):';
  check(tag + '胶囊浮在内容之上(position:fixed)', rail.pos === 'fixed', rail.pos);
  check(tag + '胶囊离底 ≥12px(不吃系统手势区)', inset >= 12 && inset <= 40, 'inset=' + inset);
  check(tag + '胶囊左右各留 12px 且不出视口', rail.left >= 11 && rail.right <= s.vw - 11, rail.left + '..' + rail.right + ' vw=' + s.vw);
  check(tag + '胶囊成胶囊形(高 52-64 / 圆角 ≥20)', rail.h >= 52 && rail.h <= 64 && rail.radius >= 20, 'h=' + rail.h + ' r=' + rail.radius);
  check(tag + '胶囊层级在内容之上、浮层之下', rail.z > 0 && rail.z < 9000, 'z=' + rail.z);
  check(tag + '五格且每格命中区 ≥44×44', s.cells.length === 5 && s.cells.every((c) => c.w >= 44 && c.h >= 44),
    JSON.stringify(s.cells.map((c) => c.page + ':' + c.w + 'x' + c.h)));
  /* 指示器只在展开态有意义:收成圆钮后格子是 display:none,量不到 rect */
  check(tag + '透镜落在选中格中心(按真实 rect,±1px)', rail.mode !== 'pill' || (s.navDelta !== null && s.navDelta <= 1), 'delta=' + s.navDelta + ' mode=' + rail.mode);
  check(tag + '面板给胶囊留了底部让位', s.panelPadBottom >= 48, 'pad-bottom=' + s.panelPadBottom);
};

// ---- 手机 / 竖屏平板:单栏、舞台可见、只有页面一层滚动 ----
for (const [w, h, name] of [[320, 640, '320'], [360, 740, '360'], [390, 844, '390'], [430, 932, '430'], [768, 1024, '768'], [820, 1180, '820']]) {
  const { page, errs } = await open(w, h);
  const s = await probe(page);
  check(name + 'px:无 JS 报错', errs.length === 0, errs.join(' | '));
  check(name + 'px:无横向滚动', s.sw <= s.vw && s.overflow.length === 0, 'sw=' + s.sw + ' vw=' + s.vw + ' ' + s.overflow.slice(0, 3).join(','));
  check(name + 'px:主布局为上下单栏', s.stackDirection === 'column', s.stackDirection);
  /* 页面左右各有一条 28px 的版心留白(多页外壳之后),可用宽度 = 视口 - 56;
   * 断言的是"舞台没有被固定侧栏挤成一条",不是"必须顶满视口"。 */
  check(name + 'px:舞台未被压塌', s.stage.w >= Math.min(w, 320) - 60 && s.stage.h >= 140, s.stage.w + 'x' + s.stage.h);
  check(name + 'px:动画真的画在舞台里', s.canvasVisible, 'inner' + s.innerScale);
  check(name + 'px:侧栏占满整宽(不再固定侧栏宽)', s.sideW >= s.vw - 60, s.sideW + ' vs ' + s.vw);

  /* ---------- 浮动胶囊底栏 ----------
   * 底栏的形态变过一次:先是"页面下面的一条 56px 横条",现在是"浮在内容之上的胶囊"。
   * 这里断言的正是新形态的四件事,而不是旧形态的"贴在文档流末尾":
   *   ① 它真的浮着(position:fixed)且离底 ≥12px —— 压到系统手势条上会点不动;
   *   ② 它是胶囊(高度 44-56、圆角成 pill),左右各留 12px;
   *   ③ 每一格的命中区 ≥44×44(触屏下限),指示器按选中格真实 rect 落在格心(±1px);
   *   ④ 它不挤占内容:面板自己补了底部留白,最后一行能滚到胶囊上方。
   * 768/820 这类"宽屏里 data-ui 仍是 desktop"的档位不受这份规则影响,按 ui 判据跳过。 */
  if (s.ui === 'mobile') assertPill(name, s, h);
  /* 单栏模式下页面本身不滚动,滚动交给侧栏自己(预览固定在视口上半部)。
   * 断言的是"只有一层滚动"而不是"页面必须能滚":页面滚动会让预览跟着跑掉。 */
  check(name + 'px:只有一层滚动(侧栏内部滚,页面不滚)', !s.pageScrolls && s.sideOwnScroll, 'page=' + s.pageScrolls + ' side=' + s.sideOwnScroll);
  /* 单栏模式里 .layout 是 flex 容器,页面不滚动,所以状态栏本来就贴在视口底;
   * 先把页面滚到底再断言,确认它不会随着内容跑掉。 */
  await page.evaluate(() => window.scrollTo(0, 99999));
  await sleep(200);
  const sBottom = await probe(page);
  if (sBottom.ui === 'mobile') {
    /* 手机上底栏浮在窗口底边,状态栏贴在它上方一行(固定定位的说明行)。
     * 断言的仍然是"滚动到底也不会被底栏压住 / 不会跑出视口"。 */
    check(name + 'px:状态栏在胶囊上方且不重叠', sBottom.statusbar.pos === 'fixed'
      && sBottom.statusbar.bottom <= sBottom.rail.top + 1
      && sBottom.statusbar.bottom >= sBottom.rail.top - 40,
      sBottom.statusbar.pos + ' barBottom=' + sBottom.statusbar.bottom + ' pillTop=' + sBottom.rail.top);
    check(name + 'px:状态栏不越出视口底', sBottom.statusbar.bottom <= h && sBottom.statusbar.top >= h - 140,
      'top=' + sBottom.statusbar.top + ' bottom=' + sBottom.statusbar.bottom + ' vh=' + h);
  } else {
    check(name + 'px:状态栏贴视口底', sBottom.statusbar.bottom <= h && sBottom.statusbar.bottom >= h - 40, sBottom.statusbar.pos + ' bottom=' + sBottom.statusbar.bottom + ' vh=' + h);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  check(name + 'px:播放/暂停按钮命中区 ≥ 40px', s.iconBtn.h >= 40 && s.iconBtn.w >= 40, s.iconBtn.w + 'x' + s.iconBtn.h);
  if (w === 390) {
    await page.evaluate(() => window.scrollTo(0, 2500)); await sleep(300);
    const mid = await probe(page);
    if (mid.ui === 'mobile') {
      /* 状态行是固定定位:页面滚到中部时它必须还在胶囊上方那一行,不跟着内容跑 */
      check('390px:滚到页面中部状态行仍在胶囊上方', mid.statusbar.pos === 'fixed'
        && Math.abs(mid.statusbar.bottom - s.statusbar.bottom) <= 1
        && mid.statusbar.bottom <= mid.rail.top + 1,
        'bottom=' + mid.statusbar.bottom + ' pillTop=' + mid.rail.top);
    } else {
      check('390px:滚到页面中部状态栏仍吸底', Math.abs(mid.statusbar.bottom - h) <= 1, 'bottom=' + mid.statusbar.bottom);
    }
    await page.evaluate(() => window.scrollTo(0, 0)); await sleep(300);
    await page.screenshot({ path: shot('ui-mobile-after.png') });
  }
  await page.close();
}

// ---- 手机外壳(?ui=mobile):浮动胶囊底栏 ----
/* 上面那几档跑的是"窄窗口里的桌面外壳" —— 同一份 DOM,但规则完全不同(底栏的胶囊
 * 全部以 html[data-ui='mobile'] 开头,不进手机壳就一条都不命中)。这里用 mobile.ts
 * 留的 ?ui=mobile 调试开关进手机外壳,断言胶囊本身。 */
for (const [w, h, name] of [[320, 640, '320'], [390, 844, '390'], [844, 390, '横屏 844×390']]) {
  const { page, errs } = await open(w, h, true);
  const s = await probe(page);
  check(name + 'px(手机壳):无 JS 报错', errs.length === 0, errs.join(' | '));
  check(name + 'px(手机壳):进入手机外壳(data-ui=mobile)', s.ui === 'mobile', s.ui);
  assertPill(name, s, h);
  check(name + 'px(手机壳):没有横向溢出', s.overflow.length === 0, s.overflow.slice(0, 3).join(','));
  /* 状态行是胶囊上方那一枚小提示条:两者不许叠在一起 */
  check(name + 'px(手机壳):状态行不压在胶囊上', s.statusbar.pos !== 'fixed' || s.statusbar.bottom <= s.rail.top - 1,
    'barBottom=' + s.statusbar.bottom + ' pillTop=' + s.rail.top);
  /* 横屏只给舞台 140px:胶囊不能把内容顶到看不见 —— 舞台仍有高度、面板仍在上方留出画面 */
  check(name + 'px(手机壳):舞台没有被胶囊吃成一条', s.stage.h >= 120, 'stage=' + s.stage.w + 'x' + s.stage.h);
  if (w === 390) await page.screenshot({ path: shot('ui-mobile-pill.png') });
  await page.close();
}

// ---- 桌面:必须与改造前完全一致 ----
{
  const { page, errs } = await open(1440, 900);
  const s = await probe(page);
  check('桌面:无 JS 报错', errs.length === 0, errs.join(' | '));
  check('桌面:仍是左右两栏', s.stackDirection === 'row', s.stackDirection);
  /* 桌面侧栏宽由 design token --side-w 决定(改版后 336px,窄屏逐档收窄),
   * 这里断言"固定宽度 + 自身滚动"这个行为,不再写死具体像素。 */
  check('桌面:侧栏固定宽度且自身滚动', s.sideW >= 260 && s.sideOwnScroll, s.sideW + ' ownScroll=' + s.sideOwnScroll);
  check('桌面:页面本身不滚动', !s.pageScrolls, 'scrollH>' + 900);
  check('桌面:状态栏在文档流末尾(不吸底)', s.statusbar.pos === 'static', s.statusbar.pos);
  /* 舞台尺寸随侧栏宽度与主题字号变化,断言"占满剩余宽度且高度合理"而不是具体像素。 */
  check('桌面:舞台占满预览列且高度合理', s.stage.w >= 900 && s.stage.h >= 500, s.stage.w + 'x' + s.stage.h);
  check('桌面:播放控制条一行装得下(高度合理)', s.transport.h >= 80 && s.transport.h <= 160, s.transport.h + 'px');
  await page.screenshot({ path: shot('ui-desktop-after.png') });
  await page.close();
}

await browser.close();
console.log(out.join('\n'));
console.log(failures === 0 ? '\nALL PASS' : '\nFAILURES: ' + failures);
process.exit(failures === 0 ? 0 : 1);
