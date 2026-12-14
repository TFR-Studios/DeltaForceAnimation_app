/* 触屏滑杆防误触回归(常驻):手机上面板一滑,不透明度就跟着变 —— 这个 bug 的守门人。
 *
 * 覆盖(src/touch-guard.ts + style.css 里 @media (pointer: coarse) 的那两条):
 *   1. 纵向滑动(想滚面板)落在滑杆上:值一个都不许变,页面照常滚;
 *   2. 横向拖动:值跟着手指走,拖动中滑杆挂 .is-touch-drag(手指底下有反馈);
 *   3. 轻点(按下即抬起):不改值 —— 误触最常见的形态就是"滚到一半按停";
 *   4. 桌面鼠标:照旧走原生行为(点轨道直接跳值),防误触不能把手感一起改了。
 *
 * 用 CDP 的 Input.dispatchTouchEvent,与真机同一条输入管线;合成 PointerEvent 查不出版本差异。
 * 用法:npm run dev 后 node tools/verify-slider-guard.mjs [--url http://127.0.0.1:5173/]
 */
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const url = process.env.VERIFY_BASE || 'http://127.0.0.1:5173/';
const CHROME = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  process.env.LOCALAPPDATA + '\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => p && fs.existsSync(p));
if (!CHROME) { console.error('NO_BROWSER'); process.exit(2); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = [];
let failures = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failures++;
  out.push((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  -> ' + extra : ''));
};

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'shell',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars'],
});

/** 把第一个可见的不透明度滑杆滚到面板中间,返回它的屏幕矩形、当前值,
 *  以及它所在滚动容器的位置(用来断言"手指在滑杆上滑,面板真的滚了") */
async function sliderInfo(page) {
  return page.evaluate(() => {
    const all = [...document.querySelectorAll('.o-slider')].filter((el) => el.offsetParent !== null);
    const el = all[0];
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    let scroller = el.parentElement;
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 4
      && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
    return {
      value: Number(el.value),
      x: r.left,
      y: r.top,
      w: r.width,
      h: r.height,
      scrollTop: scroller ? Math.round(scroller.scrollTop) : -1,
    };
  });
}

try {
  /* ================= 手机:纵向滑动不该改值 ================= */
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 160)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 160)); });
  await page.goto(url + (url.includes('?') ? '&' : '?') + 'ui=mobile&view=editor', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => !document.getElementById('app-loading') || document.getElementById('app-loading').classList.contains('is-hidden'), { timeout: 120000, polling: 100 });
  /* 手机面板是分区折叠的:先把「文字图层」那一格点开,滑杆才会真的可见 */
  await page.evaluate(() => {
    const tab = [...document.querySelectorAll('.m-tabs .m-tab')].find((b) => /文字图层/.test(b.textContent || ''));
    tab?.click();
  });
  await page.waitForFunction(() => {
    return [...document.querySelectorAll('.o-slider')].some((el) => el.offsetParent !== null);
  }, { timeout: 60000, polling: 200 }).catch(() => {});
  await sleep(600);

  const client = await page.target().createCDPSession();
  const touch = (type, pts) => client.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: pts.map((p, i) => ({ x: p.x, y: p.y, id: p.id ?? i, radiusX: 1, radiusY: 1, force: 1 })),
  });

  const info = await sliderInfo(page);
  check('手机:编辑面板里有可见的不透明度滑杆', !!info, JSON.stringify(info));
  await sleep(300);
  const box = await sliderInfo(page);   // scrollIntoView 之后再量一次

  /* ---- 1. 纵向滑动(想滚面板):手指从滑杆上往上推 ---- */
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.w / 2, y: box.y + box.h / 2 }] });
  for (let i = 1; i <= 12; i++) {
    await touch('touchMove', [{ x: box.x + box.w / 2, y: box.y + box.h / 2 - i * 6 }]);
    await sleep(16);
  }
  await touch('touchEnd', []);
  await sleep(320);
  const afterVertical = await page.evaluate(() => {
    const el = [...document.querySelectorAll('.o-slider')].filter((e) => e.offsetParent !== null)[0];
    if (!el) return null;
    let scroller = el.parentElement;
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 4
      && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
    return {
      value: Number(el.value),
      drag: el.classList.contains('is-touch-drag'),
      scrollTop: scroller ? Math.round(scroller.scrollTop) : -1,
    };
  });
  check('手机:纵向滑动落在滑杆上,值一点都没变', afterVertical && afterVertical.value === box.value,
    JSON.stringify({ before: box.value, after: afterVertical }));
  check('手机:纵向滑动期间面板照常滚(滚动没有为了防误触被牺牲)',
    afterVertical && afterVertical.scrollTop - box.scrollTop >= 20,
    JSON.stringify({ before: box.scrollTop, after: afterVertical && afterVertical.scrollTop }));
  check('手机:纵向滑动结束后不残留拖动态', afterVertical && afterVertical.drag === false, JSON.stringify(afterVertical));

  /* ---- 2. 横向拖动:值跟着手走 ---- */
  const box2 = await sliderInfo(page);
  await sleep(150);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box2.x + box2.w * 0.5, y: box2.y + box2.h / 2 }] });
  const seen = [];
  for (let i = 1; i <= 8; i++) {
    await touch('touchMove', [{ x: box2.x + box2.w * 0.5 - i * 5, y: box2.y + box2.h / 2 }]);
    await sleep(16);
    if (i === 3) {
      seen.push(await page.evaluate(() => ({
        drag: !!document.querySelector('.o-slider.is-touch-drag'),
        value: Number([...document.querySelectorAll('.o-slider')].filter((e) => e.offsetParent !== null)[0].value),
      })));
    }
  }
  await touch('touchEnd', []);
  await sleep(200);
  const afterHorizontal = await page.evaluate(() => {
    const el = [...document.querySelectorAll('.o-slider')].filter((e) => e.offsetParent !== null)[0];
    return el ? { value: Number(el.value), drag: el.classList.contains('is-touch-drag') } : null;
  });
  /* 拖动起点在轨道正中(≈50%),往左拖 40px:中点之后的值要小于抓取时的值,
   * 松手后的值要小于起点值 —— 同时说明"拖多远走多远"(半路被浏览器掐掉会卡在中间) */
  check('手机:横向拖动改了值,拖动中挂 .is-touch-drag', !!seen[0] && seen[0].drag === true && seen[0].value < 50,
    JSON.stringify({ before: box2.value, mid: seen[0], after: afterHorizontal }));
  check('手机:松手后拖动态摘掉', afterHorizontal && afterHorizontal.drag === false && afterHorizontal.value !== box2.value,
    JSON.stringify(afterHorizontal));

  /* ---- 3. 轻点:不改值 ---- */
  const box3 = await sliderInfo(page);
  await sleep(150);
  await touch('touchStart', [{ x: box3.x + box3.w * 0.15, y: box3.y + box3.h / 2 }]);
  await sleep(70);
  await touch('touchEnd', []);
  await sleep(220);
  const afterTap = await page.evaluate(() => Number([...document.querySelectorAll('.o-slider')].filter((e) => e.offsetParent !== null)[0].value));
  check('手机:轻点滑杆不改值(原生会在按下那一刻跳值)', afterTap === box3.value, JSON.stringify({ before: box3.value, after: afterTap }));

  /* ---- 4. 触屏主设备 + 外接鼠标:滑杆不能变成"鼠标点不动" ----
   * 触屏下滑杆是 pointer-events:none(触摸得让给滚动),外接鼠标就再没有"原生"可回落,
   * 所以守卫要自己顶上;普通桌面(pointer:fine)那条路必须仍然交回原生,由桌面段守着。 */
  const box4 = await sliderInfo(page);
  await sleep(200);
  const before4 = box4.value;
  await page.mouse.click(box4.x + box4.w * 0.18, box4.y + box4.h / 2);
  await sleep(400);
  const after4 = await page.evaluate(() => Number([...document.querySelectorAll('.o-slider')].filter((e) => e.offsetParent !== null)[0].value));
  check('手机:接鼠标时点滑杆仍然跳值(触屏设备上原生被关掉,由脚本顶上)',
    after4 !== before4 && after4 < before4 / 2, JSON.stringify({ before: before4, after: after4 }));

  check('手机:全流程无 JS 报错', errs.length === 0, errs.join(' | '));
  await page.close();

  /* ================= 桌面:鼠标照旧(点轨道直接跳值) ================= */
  const desk = await browser.newPage();
  await desk.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await desk.goto(url + (url.includes('?') ? '&' : '?') + 'view=editor', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await desk.waitForFunction(() => !document.getElementById('app-loading') || document.getElementById('app-loading').classList.contains('is-hidden'), { timeout: 120000, polling: 100 });
  await desk.waitForFunction(() => !!document.querySelector('.o-slider'), { timeout: 60000, polling: 200 }).catch(() => {});
  await sleep(600);
  const dbox = await desk.evaluate(() => {
    const el = [...document.querySelectorAll('.o-slider')].filter((e) => e.offsetParent !== null)[0];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { value: Number(el.value), x: r.left, y: r.top, w: r.width, h: r.height };
  });
  await sleep(200);
  /* 点在 20% 处:原生行为是直接跳值 */
  await desk.mouse.click(dbox.x + dbox.w * 0.2, dbox.y + dbox.h / 2);
  await sleep(400);
  const dafter = await desk.evaluate(() => Number([...document.querySelectorAll('.o-slider')].filter((e) => e.offsetParent !== null)[0].value));
  check('桌面:鼠标点轨道仍然直接跳值(防误触只接管触屏)', Math.abs(dafter - dbox.value) > 5 && dafter < dbox.value * 0.6,
    JSON.stringify({ before: dbox.value, after: dafter }));
  await desk.close();

  console.log(out.join('\n'));
  console.log(failures ? '\nFAILED ' + failures : '\nALL PASS');
  process.exitCode = failures ? 1 : 0;
} finally {
  await browser.close();
}
