/* 手机底栏的动效回归(常驻):选中透镜的弹簧位移、按下 lift、横拖选格、减少动效降级。
 * 背景:底栏的"选中"是一枚共享透镜 + 三根物理弹簧(src/mobile.ts 第 0 节),
 * 断言的不是"样式写对了",而是四件用户真的能看见的事:
 *   ① 静止时透镜落在当前格中心(±1px)—— 几何与 CSS 变量没有错位;
 *   ② 点一下是**滑**过去的(有过程、有位移),不是瞬移;
 *   ③ 按住不放:透镜先到手指那一格(预览)、透镜外扩、**整条底栏放大 1.045**(内容一起长)、
 *      胶囊压深一档阴影,页面此时还没换;
 *   ④ 横拖到别的格松手 = 选那一格,且底栏不会被"点空白处收起"顺手收掉;
 *   ⑤ 减少动效档:一切瞬时完成,状态仍然对(lift 不写、整条不缩放)。
 * 用法:先 npm run dev,再 node tools/verify-mobile-nav.mjs [--url http://127.0.0.1:5173/] */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const argv = process.argv.slice(2);
const argUrl = argv.indexOf('--url');
const BASE = argUrl >= 0 ? argv[argUrl + 1] : (process.env.VERIFY_BASE || 'http://127.0.0.1:5173/');
const OUT = fileURLToPath(new URL('../release/mobile-nav/', import.meta.url));
fs.mkdirSync(OUT, { recursive: true });
const shot = (n) => OUT + n;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = []; let failures = 0;
const check = (n, ok, extra = '') => { if (!ok) failures++; out.push((ok ? 'PASS ' : 'FAIL ') + n + (extra ? '  -> ' + extra : '')); };

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
/* headless 可能自报 prefers-reduced-motion: reduce(实测会,导致弹簧全部走瞬时档),
 * 这里显式钉成 no-preference;文件末尾再单独验一次 reduce 档。 */
await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
await page.goto(BASE + (BASE.includes('?') ? '&' : '?') + 'view=home&ui=mobile', { waitUntil: 'domcontentloaded', timeout: 180000 });
await page.waitForFunction(() => document.querySelector('#app-loading')?.classList.contains('is-hidden'), { timeout: 240000, polling: 400 }).catch(() => {});
await sleep(1200);

const geo = () => page.evaluate(() => {
  const box = document.querySelector('.rail-items');
  const cs = getComputedStyle(box);
  const x = parseFloat(cs.getPropertyValue('--m-nav-x')) || 0;
  const w = parseFloat(cs.getPropertyValue('--m-nav-w')) || 0;
  const b = box.getBoundingClientRect();
  const rail = document.querySelector('.rail');
  /* .rail 按住时会整体 scale(1.03):视口坐标要除以这个比例,才回得到 .rail-items
   * 的布局坐标(透镜的 --m-nav-x/--m-nav-w 就在这套坐标里)。 */
  const mm = new DOMMatrixReadOnly(getComputedStyle(rail).transform);
  const sc = mm.a || 1;
  const cells = [...box.querySelectorAll('.rail-item')].filter((e) => e.getClientRects().length).map((e) => {
    const r = e.getBoundingClientRect();
    const lb = e.querySelector('span')?.getBoundingClientRect();
    return {
      page: e.dataset.page,
      cx: (r.left + r.width / 2 - b.left) / sc,
      /* 标签中心也换回布局坐标:用户看的是那行字,不是格子 */
      label: lb ? (lb.left + lb.width / 2 - b.left) / sc : null,
      w: r.width / sc,
      x: r.left,
      /* 屏幕坐标的中心(含当前缩放):按住期间手指要落在这里,而不是"未缩放中心" */
      vx: r.left + r.width / 2,
      y: r.top + r.height / 2,
    };
  });
  return {
    x, w, center: x + w / 2, cells, boxLeft: b.left, sc,
    lift: parseFloat(getComputedStyle(rail).getPropertyValue('--m-nav-lift')) || 0,
    page: document.documentElement.dataset.page,
    mode: rail.dataset.navMode,
    active: document.querySelector('.rail-item.is-active')?.dataset.page,
    preview: document.querySelector('.rail-item.is-preview')?.dataset.page || null,
    scale: getComputedStyle(rail).transform,
    /* 按下时整条放大:读 .rail 自己的变换矩阵(缩写里有 scale 分量) */
    shell: getComputedStyle(rail).transform,
    pressing: rail.classList.contains('is-pressing'),
  };
});
const cell = (g, p) => g.cells.find((c) => c.page === p);
/* 屏幕 x → 透镜布局坐标(相对 .rail-items)。按住期间整条在缩放,直接用 b.left / sc 换算 */
const toLayout = (g, screenX) => (screenX - g.boxLeft) / g.sc;
const g0page = async (p) => {
  const box = await p.evaluate(() => {
    const cs = getComputedStyle(document.querySelector('.rail-items'));
    return (parseFloat(cs.getPropertyValue('--m-nav-x')) || 0) + (parseFloat(cs.getPropertyValue('--m-nav-w')) || 0) / 2;
  });
  return +box.toFixed(1);
};

let g = await geo();
check('静止:透镜落在当前格中心(±1px)', Math.abs(g.center - cell(g, 'home').cx) <= 1, 'center=' + g.center.toFixed(2) + ' cell=' + cell(g, 'home').cx.toFixed(2));

/* 逐帧采样必须放在页内,而且要和"点击"在同一个任务里挂上:
 *   · 一次 page.evaluate 往返 30~60ms,在外面"每 16ms 读一次"读到的是每 40ms 一帧,
 *     起步那一段加速会被整个跳过(踩过:外部采样把一次漂亮的缓动读成 21px 的第一跳);
 *   · 采样器先挂、page.mouse.click 后到,两者之间隔着几十毫秒,时间轴对不上,
 *     "前 48ms 走了多少"就成了采集运气。
 * 下面把采样器与点击放进同一个 evaluate:第一帧必定是"还没动"的静止值。
 * 点的是 <button> 本身 —— 与横拖提交用的是同一条路径(EASE_CLICK 那条曲线);
 * 手指按住时那条更短的曲线由后面的「按住」用例守桩。 */
const samples = await page.evaluate((p) => new Promise((resolve) => {
  const box = document.querySelector('.rail-items');
  const out = [];
  const read = () => {
    const cs = getComputedStyle(box);
    return +((parseFloat(cs.getPropertyValue('--m-nav-x')) || 0) + (parseFloat(cs.getPropertyValue('--m-nav-w')) || 0) / 2).toFixed(2);
  };
  out.push(read());                 /* 点击之前那一帧:时间轴的 0 点 */
  const tick = () => {
    out.push(read());
    if (out.length < 70) requestAnimationFrame(tick);
    else resolve(out);
  };
  requestAnimationFrame(tick);
  document.querySelector('.rail-item[data-page="' + p + '"]').click();
}), 'editor');
g = await geo();
const target = cell(g, 'editor').cx;
check('点击:最终落在「编辑器」格心(±1px)', Math.abs(g.center - target) <= 1 && g.page === 'editor', 'center=' + g.center.toFixed(2) + ' target=' + target.toFixed(2) + ' page=' + g.page);
const movedAt = samples.findIndex((v) => Math.abs(v - samples[0]) > 0.6);
check('点击:是滑过去的(有过程,不是瞬移)', movedAt >= 0 && movedAt <= 12, 'firstMoveFrame=' + movedAt);
const spread = Math.max(...samples) - Math.min(...samples);
check('点击:整个过程真的有位移', spread > 20, 'spread=' + spread.toFixed(1));

/* ②a 手感(2026-12):点击切换必须"先蓄力 → 再走 → 长缓出"。
 * 纯弹簧是阶跃响应 —— t=0 那一帧就到满速,用户读起来就是"太滑、没有重量";
 * 现在位移目标自己走一条三次贝塞尔曲线(见 src/mobile.ts 的 EASE_CLICK/EASE_PRESS),
 * 弹簧只负责追。这三条断言守的就是"曲线还在":
 *   ① 前 ~40ms 走过的距离不超过全程 25%(有蓄力);
 *   ② 速度峰值落在中段,不是第一帧;
 *   ③ 最后 20% 的行程至少要走 3 个采样帧(有缓出尾段,不是硬停)。
 * 只调参数不删它们:删掉任一条,手感就退回"一碰就滑走"。 */
/* 每帧 16.7ms:samples[2] ≈ 起步后 33ms */
const dir = Math.sign(samples[samples.length - 1] - samples[0]) || 1;
const steps = samples.slice(1).map((v, i) => +(dir * (v - samples[i])).toFixed(2));
const peakStep = Math.max(...steps);
const peakAt = steps.indexOf(peakStep);
const totalMove = Math.abs(samples[samples.length - 1] - samples[0]);
const earlyMove = Math.abs(samples[2] - samples[0]);
check('点击:起步有蓄力(前 ~33ms 不超过全程 20%)',
  totalMove > 20 && earlyMove / totalMove < 0.2,
  'early=' + earlyMove.toFixed(1) + ' total=' + totalMove.toFixed(1));
check('点击:速度峰值在中段(不是第一帧满速)',
  peakAt >= 3 && peakAt <= 14, 'peakAt=' + peakAt + ' peak=' + peakStep.toFixed(1));
const at80 = samples.findIndex((v) => dir * (v - samples[0]) >= totalMove * 0.8);
const at97 = samples.findIndex((v) => dir * (v - samples[0]) >= totalMove * 0.97);
check('点击:尾段是缓出(80% → 97% 至少 3 帧)', at80 >= 0 && at97 - at80 >= 3,
  't80=' + at80 + ' t97=' + at97);

/* ②b 每一页:透镜中心与**标签**中心对齐(±1px)。
 * 这是用户真正的判据 —— 格子等宽只是前提,透镜偏 1px 在那行字上就看得出来。 */
const misalign = [];
for (const p of ['editor', 'image', 'logs', 'settings', 'home']) {
  const g0 = await geo();
  if (g0.page !== p) {
    const c = cell(g0, p);
    await page.mouse.click(c.x + c.w / 2, c.y);
    await sleep(780);
  }
  const g1 = await geo();
  const row = cell(g1, p);
  misalign.push({ p, d: Math.abs(g1.center - row.label) });
}
check('五页:透镜中心与标签中心对齐(±1px)', misalign.every((m) => m.d <= 1), JSON.stringify(misalign.map((m) => m.p + ':' + m.d.toFixed(2))));

g = await geo();          /* 对齐自检刚走完五页,当前页是 home —— 重取一次再按 */
const lg = cell(g, 'logs');
await page.mouse.move(lg.x + lg.w / 2, lg.y);
await page.mouse.down();
await sleep(450);
const holding = await geo();
const beforePressPage = g.page;
check('按住:透镜先到「日志」(预览,页面还没换)',
  Math.abs(holding.center - cell(holding, 'logs').cx) <= 2 && holding.page === beforePressPage,
  'center=' + holding.center.toFixed(2) + ' target=' + cell(holding, 'logs').cx.toFixed(2) + ' page=' + holding.page + ' before=' + beforePressPage);
check('按住:lift 涨到 1', holding.lift > 0.9, 'lift=' + holding.lift.toFixed(3));
check('按住:透镜外扩(每边 6-10px,涨的是形状不是字)', holding.w - g.w >= 6 && holding.w - g.w <= 24, 'rest=' + g.w.toFixed(1) + ' press=' + holding.w.toFixed(1));
/* "按下会变大":整条(壳 + 文字 + 图标 + 透镜)一起放大 —— 用户要的是"底栏鼓起来"。
 * 不糊靠两层约束:模糊只挂在 ::before 上(本体每帧重新光栅化),且缩放由 JS 每帧写变量、
 * 不走 CSS transition(否则会被合成器当成纹理放大)。 */
const shellScale = holding.shell.startsWith('matrix(') ? parseFloat(holding.shell.slice(7)) : 1;
check('按住:整条底栏放大 ~1.045(内容跟着一起长)', shellScale >= 1.03 && shellScale <= 1.06, 'scale=' + shellScale);
check('按住:胶囊压深一档阴影(is-pressing)', holding.pressing === true, String(holding.pressing));
check('按住:被按住的那一格进预览态', holding.preview === 'logs', String(holding.preview));
await page.mouse.up();
await sleep(700);
const afterHold = await geo();
check('松手:切到「日志」,lift 归 0', afterHold.page === 'logs' && afterHold.lift < 0.02 && afterHold.preview === null, JSON.stringify({ page: afterHold.page, lift: afterHold.lift, preview: afterHold.preview }));

let gg = await geo();
const st = cell(gg, 'settings');
await page.mouse.move(st.vx, st.y);
await page.mouse.down();
await sleep(100);
/* 按住之后底栏放大 4.5%:横拖要落在**当前**的屏幕位置,所以重新量一次 */
gg = await geo();
const hm = cell(gg, 'home');
const stNow = cell(gg, 'settings');
for (let i = 1; i <= 10; i++) {
  const px = stNow.vx + (hm.vx - stNow.vx) * (i / 10);
  await page.mouse.move(px, stNow.y);
  await sleep(24);
}
/* ⑦a **连续跟手**:手指停在两格之间,透镜必须在手指底下,而不是吸附到某一格的格心。
 * 这是"阻尼感太强 / 生硬"的唯一判据 —— 吸附到格心时一次横拖是"一格一跳",
 * 弹簧再快也是台阶;连续之后透镜在格与格之间也是跟着手指走的。 */
const betweenGeo = await geo();
const betweenScr = cell(betweenGeo, 'home').vx + (cell(betweenGeo, 'image').vx - cell(betweenGeo, 'home').vx) * 0.42;
await page.mouse.move(betweenScr, cell(betweenGeo, 'home').y);
await sleep(140);
const between = await geo();
const fingerAt = toLayout(between, betweenScr);
const dBeyondHome = Math.abs(between.center - cell(between, 'home').cx);
const dBeyondImage = Math.abs(between.center - cell(between, 'image').cx);
check('横拖:透镜连续跟手(停在格与格之间时在手指下,不吸附格心)',
  Math.abs(between.center - fingerAt) <= 6 && dBeyondHome > 8 && dBeyondImage > 8,
  'lens=' + between.center.toFixed(1) + ' finger=' + fingerAt.toFixed(1) + ' home=' + cell(between, 'home').cx.toFixed(1) + ' image=' + cell(between, 'image').cx.toFixed(1));
/* ⑦b 手指正好停在格心(按住后整条放大,格心会往外挪,所以按**当下**的读数再补一次) */
const snapGeo = await geo();
const homeNow = cell(snapGeo, 'home');
await page.mouse.move(homeNow.vx, homeNow.y);
await sleep(70);
const dragQuick = await geo();
check('横拖:手指停在格心 70ms 内透镜已经贴上去(阻尼不过强)',
  Math.abs(dragQuick.center - cell(dragQuick, 'home').cx) <= 1.5,
  'center=' + dragQuick.center.toFixed(1) + ' home=' + cell(dragQuick, 'home').cx.toFixed(1));
await sleep(120);
const dragMid = await geo();
check('横拖:透镜跟着手指到了左端(不是只看不做)', Math.abs(dragMid.center - cell(dragMid, 'home').cx) <= 1.5, 'center=' + dragMid.center.toFixed(1) + ' home=' + cell(dragMid, 'home').cx.toFixed(1));
await page.mouse.up();
await sleep(700);
const afterDrag = await geo();
check('横拖松手:落在「主页」且底栏没有被收起', afterDrag.page === 'home' && afterDrag.mode === 'pill', JSON.stringify({ page: afterDrag.page, mode: afterDrag.mode }));

/* ⑥ 真实触点横拖(鼠标走的是 pointer 事件,触摸多一道"浏览器的滚动手势")。
 * 底栏格子的 touch-action 必须是 pan-y:用 manipulation 时浏览器会把横向平移判成滚动,
 * 手指一横拖就发 pointercancel,透镜原地不动 —— 真机"拖不动"就是这个原因。 */
await page.evaluate(() => {
  window.__navEv = [];
  for (const t of ['pointercancel', 'pointerup']) {
    document.querySelector('.rail').addEventListener(t, (e) => window.__navEv.push(t), { passive: true });
  }
});
const tg = await geo();
const tst = cell(tg, 'settings');
const thm = cell(tg, 'home');
await page.touchscreen.touchStart(tst.vx, tst.y);
await sleep(120);
/* 按住后整条放大 4.5%,格子会往外挪几个像素:重新量一次,手指才落在"现在的"格心上 */
const tg2 = await geo();
const tst2 = cell(tg2, 'settings');
const thm2 = cell(tg2, 'home');
for (let i = 1; i <= 8; i++) {
  await page.touchscreen.touchMove(tst2.vx + (thm2.vx - tst2.vx) * (i / 8), tst2.y);
  await sleep(28);
}
/* 横拖期间整条还在放大(1.0488),格心会继续往外挪:按**当下**的读数再补一次,
 * 否则量到的是"手指停在格心旁边 4px" —— 连续跟手之后透镜就该在那 4px 处,
 * 会被误判成"没跟上"(踩过)。 */
const tg3 = await geo();
const thm3 = cell(tg3, 'home');
await page.touchscreen.touchMove(thm3.vx, thm3.y);
await sleep(160);
const touchMid = await geo();
check('触点横拖:浏览器不抢手势(没有 pointercancel)',
  (await page.evaluate(() => window.__navEv)).filter((t) => t === 'pointercancel').length === 0,
  JSON.stringify(await page.evaluate(() => window.__navEv)));
check('触点横拖:透镜跟着手指走到左端(±1.5px)',
  Math.abs(touchMid.center - cell(touchMid, 'home').cx) <= 1.5,
  'center=' + touchMid.center.toFixed(1) + ' home=' + cell(touchMid, 'home').cx.toFixed(1));
await page.touchscreen.touchEnd();
await sleep(800);
const touchEnd = await geo();
check('触点横拖松手:落到「主页」、透镜停在主页、底栏没被收起',
  touchEnd.page === 'home' && touchEnd.mode === 'pill' && Math.abs(touchEnd.center - cell(touchEnd, 'home').cx) <= 1,
  JSON.stringify({ page: touchEnd.page, mode: touchEnd.mode, d: +(touchEnd.center - cell(touchEnd, 'home').cx).toFixed(2) }));

/* ⑥ 拖动阈值(10px)与纵向取消:都不是"看起来对不对",而是两条会被误触改坏的行为 */
{
  const g0 = await geo();
  const from = cell(g0, g0.page);
  const target = g0.page === 'home' ? 'editor' : 'home';
  /* a) 只拖 6px(低于 10px 阈值)→ 松手不应切页 */
  await page.mouse.move(from.vx, from.y);
  await page.mouse.down();
  await page.mouse.move(from.vx + 6, from.y);
  await sleep(80);
  const tinyLens = await g0page(page);
  await page.mouse.up();
  await sleep(600);
  const afterTiny = await geo();
  check('小拖(<10px)不当成拖动:不切页、透镜没动',
    afterTiny.page === g0.page && Math.abs(afterTiny.center - cell(afterTiny, g0.page).cx) <= 1,
    JSON.stringify({ from: g0.page, page: afterTiny.page, d: +(afterTiny.center - cell(afterTiny, g0.page).cx).toFixed(2), during: tinyLens }));
  /* b) 在底栏**内部**上下晃:不能失焦(Astryx 的判据是"有没有滑出底栏",不是纵向距离) */
  const g1 = await geo();
  const midCell = cell(g1, g1.page === 'settings' ? 'logs' : g1.page);
  const otherCell = cell(g1, g1.page === 'settings' ? 'image' : 'image');
  await page.mouse.move(midCell.vx, midCell.y);
  await page.mouse.down();
  await sleep(200);
  await page.mouse.move(otherCell.vx, midCell.y - 130);   /* 抬到胶囊上沿之外约 100px */
  await sleep(220);
  const lifted = await geo();
  check('手指抬到胶囊外 100px:按住强度连续减弱(不归零、不失焦)',
    lifted.lift > 0.35 && lifted.lift < 0.8 && lifted.pressing === true,
    JSON.stringify({ lift: +lifted.lift.toFixed(2), pressing: lifted.pressing }));
  await page.mouse.up();
  await sleep(700);

  /* c) 斜着甩出胶囊再松手:结果要保留(提交按"横向最近的一格",不看手指下有没有格子) */
  const g3 = await geo();
  const start3 = cell(g3, g3.page);
  const target3 = cell(g3, g3.page === 'logs' ? 'home' : 'logs');
  await page.mouse.move(start3.vx, start3.y);
  await page.mouse.down();
  await sleep(120);
  await page.mouse.move(target3.vx, start3.y, { steps: 2 });
  await sleep(40);
  await page.mouse.move(target3.vx + 10, start3.y - 46, { steps: 2 });
  await sleep(80);
  await page.mouse.up();
  await sleep(800);
  const afterSkew = await geo();
  check('斜着甩出胶囊再松手:仍落在手指那一格(结果保留)',
    afterSkew.page === target3.page,
    JSON.stringify({ want: target3.page, got: afterSkew.page }));

  /* d) 横拖到另一格后把手指拖到屏幕上方再松手:强度淡到 0 也必须保留结果 */
  const g2 = await geo();
  const from2 = cell(g2, g2.page);
  const farTarget = cell(g2, g2.page === 'settings' ? 'home' : 'settings');
  await page.mouse.move(from2.vx, from2.y);
  await page.mouse.down();
  await sleep(140);
  await page.mouse.move(farTarget.vx, from2.y);
  await sleep(80);
  await page.mouse.move(farTarget.vx, 90);   /* 抬到屏幕上方,远超 220px 的衰减范围 */
  await sleep(300);
  const offBar = await geo();
  await page.mouse.up();
  await sleep(800);
  const afterFar = await geo();
  check('拖到屏幕上松手:强度已淡到 0,仍落在手指那一格',
    afterFar.page === farTarget.page && offBar.lift < 0.1,
    JSON.stringify({ want: farTarget.page, page: afterFar.page, lift: +offBar.lift.toFixed(2) }));
}

/* ⑥b 滚动期间必须把胶囊那层 backdrop-filter 收掉 —— 它是 Android WebView 上
 * "滑一下卡一下"的主因(模糊层下面每帧都在变)。判据:滚动时 <html> 上有 is-scrolling、
 * 且壳的 backdrop-filter 变成 none;停手 140ms 之后还原。 */
await page.evaluate(() => {
  const pg = document.querySelector('.page:not([hidden])') || document.querySelector('.page');
  if (pg) pg.scrollTop = 120;
});
await sleep(40);
const whileScroll = await page.evaluate(() => {
  const shell = document.querySelector('.rail');
  const cs = getComputedStyle(shell, '::before');
  return {
    cls: document.documentElement.classList.contains('is-scrolling'),
    filter: cs.backdropFilter || cs.webkitBackdropFilter || '',
  };
});
check('滚动:底栏那层背景模糊被收掉(否则每帧重算一次背景模糊)',
  whileScroll.cls === true && whileScroll.filter === 'none', JSON.stringify(whileScroll));
await sleep(420);
const afterScroll = await page.evaluate(() => {
  const shell = document.querySelector('.rail');
  const cs = getComputedStyle(shell, '::before');
  return { cls: document.documentElement.classList.contains('is-scrolling'), filter: cs.backdropFilter || cs.webkitBackdropFilter || '' };
});
check('滚动停手:背景模糊还原', afterScroll.cls === false && afterScroll.filter.includes('blur'), JSON.stringify(afterScroll));

/* ⑦ 收起成圆钮之后必须还能点开 —— 真机上"折叠后的小圆片点不动"就是这个入口。
 * 圆钮不是 .rail-item,外壳那条按坐标的兜底不认它;而它按下时 .rail 自己改了
 * transform(跟手位移 + 1.05),WebView 不一定还补发 click。所以 mobile.ts 里另有一条
 * "pointerup 落在圆钮里就展开"的兜底,同时可点区比视觉圆大 6px。
 * 这里用**真实触点**点圆心 —— 脚本 .click() 绕开命中测试,查不出这个问题。 */
const fabBox = () => page.evaluate(() => {
  const rail = document.getElementById('appRail');
  const fab = rail.querySelector('.m-rail-fab');
  const r = fab.getBoundingClientRect();
  return {
    mode: rail.dataset.navMode, page: document.documentElement.dataset.page,
    x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height,
    /* 圆心离屏幕右沿 / 下沿多远:贴得太近会被系统手势区吃掉 */
    right: innerWidth - r.right, bottom: innerHeight - r.bottom,
  };
});
await page.evaluate(() => document.querySelector('.m-rail-fold').click());
await sleep(500);
let fg = await fabBox();
check('收起:底栏折成圆钮(fab),命中区 ≥44×44 且不贴系统手势区',
  fg.mode === 'fab' && fg.w >= 44 && fg.h >= 44 && fg.right >= 12 && fg.bottom >= 8,
  JSON.stringify(fg));
/* 按住圆钮必须**整颗跟手**(位移 + 放大),松手回位 —— 不能只给一点 :active 底色。
 * 这里必须是真实触点:格子那套 touch-action: none 的经验同样适用于圆钮,
 * 用 manipulation 时浏览器会把"按住带一下"判成平移、发 pointercancel,跟手当场归零。 */
await page.touchscreen.touchStart(fg.x, fg.y);
await sleep(160);
/* 拖到**圆钮外面**再松手:这一次是"按住拖走",不是点击 —— 否则抬手会按设计展开,
 * 后面那条"回位"就量在胶囊身上了(踩过:mode 已经变成 pill,断言等于空跑)。
 * 同时验证封顶:手指走 40px,位移只给到 ±8。 */
await page.touchscreen.touchMove(fg.x - 40, fg.y - 30);
await sleep(240);
const fabHold = await page.evaluate(() => {
  const rail = document.getElementById('appRail');
  const cs = getComputedStyle(rail);
  const m = new DOMMatrixReadOnly(cs.transform);
  return {
    pressing: rail.classList.contains('is-fab-pressing'),
    tx: +m.e.toFixed(1), ty: +m.f.toFixed(1), scale: +m.a.toFixed(3),
    pull: cs.getPropertyValue('--m-fab-pull').trim(),
  };
});
check('收起:按住圆钮整颗跟手(有位移、有放大,不是只有底色)',
  fabHold.pressing === true && Math.abs(fabHold.tx) >= 2 && Math.abs(fabHold.tx) <= 9
    && Math.abs(fabHold.ty) >= 2 && Math.abs(fabHold.ty) <= 9 && fabHold.scale >= 1.02,
  JSON.stringify(fabHold));
await page.touchscreen.touchEnd();
await sleep(600);
const fabAfter = await page.evaluate(() => {
  const rail = document.getElementById('appRail');
  const cs = getComputedStyle(rail);
  const m = new DOMMatrixReadOnly(cs.transform);
  return { mode: rail.dataset.navMode, pressing: rail.classList.contains('is-fab-pressing'), tx: +m.e.toFixed(1), ty: +m.f.toFixed(1), scale: +m.a.toFixed(3), pull: cs.getPropertyValue('--m-fab-pull').trim() };
});
check('收起:松手后圆钮回位(拖到钮外再松手 → 不展开,位移归零、不缩不涨、摘掉按住态)',
  fabAfter.mode === 'fab' && fabAfter.pressing === false
    && Math.abs(fabAfter.tx) < 0.5 && Math.abs(fabAfter.ty) < 0.5 && Math.abs(fabAfter.scale - 1) < 0.01,
  JSON.stringify(fabAfter));
fg = await fabBox();
const pageBeforeFab = fg.page;
await page.touchscreen.tap(fg.x, fg.y);
await sleep(600);
fg = await fabBox();
check('收起:点圆钮能展开(真实触点),且不会顺手切页',
  fg.mode === 'pill' && fg.page === pageBeforeFab, JSON.stringify(fg));
/* ⑦b 展开之后的两处"回弹残留"(实测必现,用户报的就是这两条):
 *   · 触屏的 :hover 是粘住的:点折叠钮收起、再点圆钮展开,手指落点最后又落在
 *     折叠钮上,浏览器把它当成"正在悬停" —— 胶囊右端多出一枚 44px 的圆片,
 *     压在分隔线上、还和设置那格的透镜挤在一起;
 *   · "展开"发生在圆钮还按着的那一帧,整条还在 1.03 的缩放里:量格心用的是放大后
 *     的 rect,透镜落定就偏右约 7px,而且之后没有任何事件再校正 —— 一直歪着。 */
const expanded = await page.evaluate(() => {
  const fold = document.querySelector('.m-rail-fold');
  const fs = getComputedStyle(fold);
  const box = document.querySelector('.rail-items');
  const cs = getComputedStyle(box);
  const rail = document.getElementById('appRail');
  const sc = new DOMMatrixReadOnly(getComputedStyle(rail).transform).a || 1;
  const act = box.querySelector('.rail-item.is-active');
  const b = box.getBoundingClientRect();
  const r = act.getBoundingClientRect();
  return {
    mode: rail.dataset.navMode,
    foldBg: fs.backgroundColor, foldBorder: fs.borderColor,
    lens: +((parseFloat(cs.getPropertyValue('--m-nav-x')) || 0) + (parseFloat(cs.getPropertyValue('--m-nav-w')) || 0) / 2).toFixed(1),
    cell: +((r.left + r.width / 2 - b.left) / sc).toFixed(1),
  };
});
check('展开:折叠钮没有粘住悬停底色(触屏 :hover 会卡在右端,露出一枚圆片)',
  expanded.foldBg === 'rgba(0, 0, 0, 0)' && expanded.foldBorder === 'rgba(0, 0, 0, 0)', JSON.stringify(expanded));
check('展开:透镜直接落在当前格中心(±1px;量格心时不能混进圆钮的按下缩放)',
  Math.abs(expanded.lens - expanded.cell) <= 1, 'lens=' + expanded.lens + ' cell=' + expanded.cell);
await page.evaluate(() => document.querySelector('.m-rail-fold').click());
await sleep(500);
fg = await fabBox();
await page.mouse.click(fg.x, fg.y);
await sleep(600);
fg = await fabBox();
check('收起:点圆钮能展开(鼠标 / 桌面壳)', fg.mode === 'pill', fg.mode);

/* ⑦c 设置页那一项:手机上是「底栏默认展开」(侧边栏是桌面才有的东西)。
 * 模型与桌面侧栏一致 —— 只决定下次启动;拨一下要立刻看见底栏换形态;
 * 手动收起写的是运行时键,不能反过来把设置里的默认值带偏。 */
await page.evaluate(() => { localStorage.removeItem('dfae.ui.mobileNav.default.v1'); localStorage.removeItem('dfae.ui.mobileNav.v1'); });
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => document.querySelector('#app-loading')?.classList.contains('is-hidden'), { timeout: 240000, polling: 400 }).catch(() => {});
await sleep(900);
await page.evaluate(() => window.dispatchEvent(new CustomEvent('dfae:navigate', { detail: 'settings' })));
await sleep(700);
const prefLabel = await page.evaluate(() => {
  const label = document.querySelector('[data-role="railLabel"]');
  const desc = document.querySelector('[data-role="railDesc"]');
  const sw = document.querySelector('[data-role="railCtl"] .settings-switch-input');
  return { label: label ? label.textContent : null, desc: desc ? desc.textContent : null, on: sw ? sw.checked : null, mode: document.getElementById('appRail').dataset.navMode };
});
check('设置:手机上是「底栏默认展开」(不是桌面才有的侧边栏)',
  prefLabel.label === '底栏默认展开' && !!prefLabel.desc && prefLabel.on === true && prefLabel.mode === 'pill',
  JSON.stringify(prefLabel));
await page.click('[data-role="railCtl"] .settings-switch');
await sleep(700);
const prefOff = await page.evaluate(() => ({
  mode: document.getElementById('appRail').dataset.navMode,
  saved: localStorage.getItem('dfae.ui.mobileNav.default.v1'),
}));
check('设置:拨到关 → 底栏立刻收成圆钮,并写成"下次启动"的默认值',
  prefOff.mode === 'fab' && prefOff.saved === 'fab', JSON.stringify(prefOff));
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => document.querySelector('#app-loading')?.classList.contains('is-hidden'), { timeout: 240000, polling: 400 }).catch(() => {});
await sleep(900);
const prefBoot = await page.evaluate(() => ({
  mode: document.getElementById('appRail').dataset.navMode,
  session: localStorage.getItem('dfae.ui.mobileNav.v1'),
}));
check('设置:重载后按默认值启动(收起态),不读上一次的会话形态',
  prefBoot.mode === 'fab', JSON.stringify(prefBoot));
/* 手动展开一次:开关仍应是"关"(默认值不被运行时状态带偏) */
await page.evaluate(() => document.querySelector('.m-rail-fab').click());
await sleep(500);
await page.evaluate(() => window.dispatchEvent(new CustomEvent('dfae:navigate', { detail: 'settings' })));
await sleep(600);
const prefAfterManual = await page.evaluate(() => ({
  mode: document.getElementById('appRail').dataset.navMode,
  on: document.querySelector('[data-role="railCtl"] .settings-switch-input').checked,
}));
check('设置:手动展开底栏之后,「默认展开」开关仍是关(运行时形态不回写默认值)',
  prefAfterManual.mode === 'pill' && prefAfterManual.on === false, JSON.stringify(prefAfterManual));
/* 收尾:把默认值拨回开,后面的用例从展开态开始 */
await page.click('[data-role="railCtl"] .settings-switch');
await sleep(600);
const restored = await page.evaluate(() => document.getElementById('appRail').dataset.navMode);
check('设置:拨回开 → 底栏展开', restored === 'pill', restored);

/* ⑧ 减少动效档:一切瞬时完成,但状态仍然对 */
await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => document.querySelector('#app-loading')?.classList.contains('is-hidden'), { timeout: 240000, polling: 400 }).catch(() => {});
await sleep(900);
const rg = await geo();
const rEd = cell(rg, 'editor');
await page.mouse.click(rEd.x + rEd.w / 2, rEd.y);
await sleep(40);
const reduced = await geo();
check('减少动效:透镜瞬时落到新格(不滑)', reduced.page === 'editor' && Math.abs(reduced.center - cell(reduced, 'editor').cx) <= 1, JSON.stringify({ page: reduced.page, center: reduced.center, target: cell(reduced, 'editor').cx }));
check('减少动效:按住不写 lift、不压阴影', reduced.lift === 0 && reduced.pressing === false, JSON.stringify({ lift: reduced.lift, pressing: reduced.pressing }));

/* 结果截图:底栏整条 + 按住那一帧(人工复核用,不参与断言) */
await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => document.querySelector('#app-loading')?.classList.contains('is-hidden'), { timeout: 240000, polling: 400 }).catch(() => {});
await sleep(900);
const sBox = await page.evaluate(() => { const r = document.querySelector('.rail').getBoundingClientRect(); return { x: 0, y: Math.max(0, Math.round(r.y - 16)), width: 390, height: Math.round(r.height + 32) }; });
await page.screenshot({ path: shot('bar-rest.png'), clip: sBox });
const pr = cell(await geo(), 'logs');
await page.mouse.move(pr.x + pr.w / 2, pr.y);
await page.mouse.down();
await sleep(320);
await page.screenshot({ path: shot('bar-pressed.png'), clip: sBox });
await page.mouse.up();
await sleep(500);
await browser.close();
console.log(out.join('\n'));
console.log(failures === 0 ? 'ALL PASS' : 'FAILURES: ' + failures);
process.exit(failures === 0 ? 0 : 1);