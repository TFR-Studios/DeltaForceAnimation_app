/*
 * 三角洲行动 HUD 动画编辑器 —— 纯静态前端(无后端),Vite + TypeScript + lottie-web。
 * 本文件是整个应用的入口与主逻辑(约 5.7k 行),按区块推进,建议按下面的顺序建立全局图景。
 *
 * 素材打包:动画 JSON、字体、音效、PNG 序列全部作为「静态资源」进产物 ——
 *   JSON 用 ?url 按需 fetch(避免首屏拖十几 MB 的 chunk);字体用 new URL(字面量, import.meta.url);
 *   图片序列用 import.meta.glob({ eager: true, query: '?url' })。Bodymovin 内嵌的 TTF 已剥离为
 *   animations/animation_1/fonts/ 下的共享文件,由本文件在运行时注册(否则只有装过该字体的机器显示正常)。
 *
 * 渲染管线:lottie-web 两套渲染器(SVG / Canvas)可切换,渲染器在构造时确定,切换即整段重建。
 *   本文件在渲染器树上打三类补丁(见各 patch 区块):
 *   Canvas 文字兜底(数据里没有 chars 字形轮廓,只能改用原生 fillText 绘制)、
 *   图片序列驱动(逐帧换 src / <image> href,并强制 lottie 重绘,否则静态层画过一次就不再更新)、
 *   叠加序列调色(feColorMatrix 做 colorize,滤镜宿主挂在 body 的隐藏 svg 上,预览与导出共用)。
 *
 * 十套动画(ANIMATIONS,按需加载):撤离动画(1920×1080)、位置暴露动画(画布加宽为 3840×1080,
 *   可把「二次扫描」第二段合并进同一条时间轴)、核电站功率动画(两条 359 帧透明序列叠加)、
 *   任务弹窗动画(1920×1080,自带一枚货币图标,可在「图标选择」里替换/上传并调不透明度)、
 *   地图标题动画(宽画布 2560×1024,纯文字 + 形状的「地图名称 / 地图地点」标题卡,
 *   文字左对齐、底框与描边随文字宽度自适应)、
 *   黑潮爆破默认弹窗动画(1920×1080,两张位图 + 696 帧逐帧序列 + 毛边/模糊形状做轨道遮罩)、
 *   大战场弹窗动画(1920×1080,两行占位文字「主标题 / 内容」+ 一条 HUD 弹窗 + 一张可换的图标)、
 *   撤离点开启动画(1920×1080,一行状态文字 + 一张小图标 + 轨道遮罩形状 + 整幅黑底)、
 *   首领入侵/曼德尔砖标题动画(1920×1080,一张可换、可整片上色的剪影立绘(画在最上层)+ 一行标题文字 +
 *   红白 HUD 形状与 alpha 遮罩;comp_0 / comp_1 内部与一层纯黑垫片只在编辑区隐藏)、
 *   物品搜索动画(1920×1080,195 帧「放大镜」逐帧序列 + 一张可换的物品图标 + 一行物品名文字 +
 *   整片物品颜色叠加形状;图标与文字都在预合成 comp_1 里,物品颜色在 comp_2 里)。
 *
 * 编辑面板(编辑一律就地改渲染用的 JSON;文字另有「即时生效」通道,其余走双缓冲重建):
 *   • 文字:onTextEdited 先把同一份文档直接写进正在显示的 lottie 实例(updateDocumentData +
 *     强制重画当前帧),所以每敲一个字当帧就能看到;随后 180ms 防抖提交一次完整重建,
 *     把底框宽度、字形表之类需要重建才能对齐的量补上(见 liveApplyText / scheduleTextRebuild)。
 *   • 颜色 / 不透明度 / 图标 / 时长等:改完数据后走 reRenderPreservingState() 单飞重建。
 *     重建采用双缓冲:新实例在隐藏宿主里建好、同一帧画好,才整层换上并销毁旧实例 ——
 *     画面全程有内容,不再「清空 → 重建」地闪一下;重建也不再触发舞台落定动画
 *     (那是「换了一套动画」的表达,不该每改一个字就演一次,见 onRebuiltReady)。
 *   • 图层列表(文字 / 形状 / 图片)—— 顶层与被引用的预合成(assets[] 里的合成)内部都列出,预合成项名字带「合成名 ›」前缀;
 *     预合成内部的 ind 会和顶层撞号,载入时统一平移到独立号段(见 normalizePrecompInds);
 *   • 主题颜色 —— 两个色块把「默认填充色 / 描边默认色」两族颜色值整族替换(按颜色值匹配,填充与描边一起换);
 *   • 图标替换(位置暴露两段可分别设置;任务弹窗 / 大战场弹窗 / 撤离点开启 / 首领入侵标题 / 物品搜索动画单图标位,候选来自各自的素材目录)、
 *     图标不透明度、弹窗叠加层、动画时长(1–10s)与二次扫描时长;
 *   • 预设(仅大战场弹窗动画):列表来自 animations/animation_7/preset.txt(图标 + 预设名 + 两行文案),
 *     点一项就把图标与两行文字一起套用,之后还能在「文字图层 / 图标选择」里继续微调;
 *   • 占位色不作为编辑项展示:纯红填充 #ff0000、纯白描边 #ffffff、预合成里的紫色描边 #5400ff(判据见 hideShapeFill / hideShapeStroke)。
 *
 * 导出管线:逐帧 renderer.renderFrame(n, true) 渲染 → WebCodecs H.264 编码 → mp4-muxer 封装 MP4;
 *   需要透明时走自封装 AVI(无压缩 BGRA,alpha 直通不预乘);浏览器不支持 WebCodecs 时回退 MJPEG AVI;
 *   个别 Canvas 画不出的效果会自动改走 SVG 逐帧光栅化导出。导出实例与预览实例完全隔离。
*/
/* 老内核补丁必须排在**所有** import 之前:它给 Element/Document 补 replaceChildren、
 * 给 Promise 补 allSettled,后面的模块(含 ui-upgrade)求值时就要用到。
 * 安卓系统 WebView 长期停在 Chromium 74~86,缺这些 API 会在模块顶层直接抛错。 */
import './legacy-shim';
import lottie, { type AnimationItem } from 'lottie-web';
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import './style.css';
/* 组件库升级必须排在最前:src/ui-upgrade.ts 注册 Fluent 组件并导出 fluentReady,
 * 本文件末尾的 boot() 等它兑现后才开始跑 —— 骨架里的原生 <button> 之外的可交互控件
 * 会被就地换成 Fluent 组件,这个替换必须发生在本文件绑事件之前(本文件给 #animTrigger
 * 这类元素绑事件;升级晚一步,监听就绑在已经被换掉的旧节点上,点击静默失效)。
 * 顺序靠 boot() 而不是顶层 await:顶层 await 会把入口的语法下限抬到 Chromium 89,
 * 直接砸掉安卓系统 WebView(详见文件末尾 boot 与 ui-upgrade 的说明)。
 * 颜色令牌仍然只在 style.css 里,这两个模块不定义任何色值。 */
import { fluentReady, upgradeButtons, upgradeSelects, upgradeSwitches } from './ui-upgrade';
import { initThemeAndSwitch } from './ui-theme';
/* 移动端外壳与触屏手势。非触屏设备上它什么都没做(见 src/mobile.ts 的判定),
 * 所以桌面端的行为与样式与本模块无关。 */
import { initMobileUI } from './mobile';
/* 触屏滑杆防误触:手机上面板一滑就改到不透明度。判定规则与原理见模块头部说明。
 * 装在 boot() 开头,文档级委托,懒加载页面(图片编辑器)里的滑杆同样受保护。 */
import { installRangeTouchGuard } from './touch-guard';
/* 桌面窗口边框:无边框窗口下的三枚窗口控件与顶栏拖动区。只在 Electron 桌面端生效,
 * 浏览器 / 手机 / 没有 window.dfaeWindow 的环境零副作用(见 src/window-frame.ts)。 */
import { initWindowFrame } from './window-frame';
/* 开始页(应用的第一屏):版本 / 检查更新 / 打开编辑器 / 保存目录 / 十套动画联系表。
 * 它只拿回调,不反向 import 本文件 —— 与 mobile.ts 同一条约定(互相 import 会成环)。 */
import { initAppShell } from './start-screen';
/* 日志:采集 console / 未捕获异常 / 状态栏与关键业务事件,桌面版由主进程落盘。
 * 模块自身不 import 本文件,所以这里只是单向依赖,不会成环(见 src/logs.ts)。 */
import { initLogs, logs } from './logs';
/* 开发者日志:原始 console / 网络 / 业务事件流。只在日志页的「开发者日志」里展示,
 * 与用户日志的写盘通道完全分开(见 src/devlog.ts)。 */
import { devEvent } from './devlog';
/* 用户设置:设置页与导出流程共用一份偏好(导出默认格式/分辨率、并行导出线程数)。
 * 存储不可用时全部退回默认值,不影响导出。 */
import { loadSettings, onSettingsChange } from './prefs';
/* 并行导出的并发度决策(纯函数):核数 + 内存 → 流水线路数。设置页只展示,导出时才真正使用。 */
import { resolveExportConcurrency, describeConcurrency } from './export-threads';
/* 透明 AVI 的帧编码(BGRA + 自下而上 + alpha 直通);纯函数,回归脚本直接测它。 */
import { rgbaToBgraBottomUp } from './avi-frame';

/* 应用外壳的导航轨:核心导航 + 功能注册表(src/features/)拼出来。
 * 这里只负责"先把导航建好",页面本身仍然按需懒加载(见 src/start-screen.ts)。 */
import { initAppNav } from './features/nav';


/* 音效资源:独立小文件(?url 打包为静态资源),不进入大体积动画数据 chunk */
import bundledAudioUrl from '../animations/animation_1/gunmuchenggong.mp3?url';
import exposedAudioUrl from '../animations/animation_2/UI_C201_Energy_Scout_Bow_Scout_02.wav?url';
/* 核电站功率动画音效(48kHz 立体声,约 6.0s,与 359 帧 @60fps 基本等长) */
import blindsAudioUrl from '../animations/animation_3/反应堆音效.wav?url';
/* 首领入侵/曼德尔砖标题动画音效(48kHz 立体声,约 3.25s,与 188 帧 @60fps ≈ 3.13s 基本等长) */
import mandelBrickAudioUrl from '../animations/animation_9/UI_SOL_Said_Entry_Banner_611300523.wav?url';
/* 任务弹窗动画音效(48kHz 立体声,约 4.4s,与 214 帧 @60fps ≈ 3.57s 不等长,导出时按画面时长截断) */
import missionAudioUrl from '../animations/animation_4/misson.wav?url';
/* 动画数据 / 位图素材的静态地址:原本写在文件中部(用到处就近声明),
 * 现在统一提到顶部 —— 模块体被包进 boot()(见文件末尾),静态 import 只能出现在顶层。 */
import animationDataUrl from '../animations/animation_1/animation_data.json?url';
import windowsAnimationUrl from '../animations/animation_1/windows animation/windows_animation.json?url';
import animation2DataUrl from '../animations/animation_2/animation_data.json?url';
import animation2NextUrl from '../animations/animation_2/animation_data_next_fixed.json?url';
import animation3DataUrl from '../animations/animation_3/animation_data.json?url';
import missionDataUrl from '../animations/animation_4/animation_data.json?url';
import mapTitleDataUrl from '../animations/animation_5/animation_data.json?url';
import blastDataUrl from '../animations/animation_6/animation_data.json?url';
import battlefieldDataUrl from '../animations/animation_7/animation_data.json?url';
import evacPointDataUrl from '../animations/animation_8/animation_data.json?url';
import mandelBrickDataUrl from '../animations/animation_9/animation_data.json?url';
import itemSearchDataUrl from '../animations/animation_10/animation_data1_1.json?url';
import battlefieldPresetRaw from '../animations/animation_7/preset.txt?raw';
import missionIconUrl from '../animations/animation_4/images/MallIcon_HafuCoins.png?url';
/* 滑杆填充比例的唯一实现(滑杆样式在 style.css,写入口径在这里) */
import { syncRangeFill, syncAllRangeFills } from './range-fill';

/* 共享字体资源的静态地址。
 * 不要写成 import ... from '*.ttf?url':Vite 7 的 dev server 对「模块请求 + ?url」
 * 返回的是一段 JS 模块(约 440 字节)而不是字体字节,运行时 fetch 到的内容不对,
 * FontFace 会抛 "Invalid font data in ArrayBuffer" 并被 catch 吞掉,字体注册静默失败,
 * 结果只剩「本机装过该字体」的人能看对。
 *
 * 这里用 new URL('字面量', import.meta.url):dev 下直接解析为源文件地址,
 * build 下由 Vite 静态分析后输出带 hash 的静态资源。两个写法上的硬约束:
 *  1) 路径必须是字符串字面量,且 new URL 的调用要直接写在 new 表达式里 ——
 *     包进普通函数(如 assetUrl(path))Vite 就无法静态分析,build 阶段不会产出字体
 *     文件,产物里会残留 '../animations/animation_1/fonts/*.ttf' 这种源码相对路径,build 后 404;
 *  2) 用相对路径而非 '/xxx' 绝对路径,部署到子路径时同样可用。 */
const FONT_MEDIUM_URL = new URL('../animations/animation_1/fonts/ProjectDType-Medium.ttf', import.meta.url).href;
const FONT_CURVE_URL = new URL('../animations/animation_1/fonts/ProjectDTypeCurve-Bold.ttf', import.meta.url).href;

/* 同一字体的 WOFF2 版本:仅供「SVG 逐帧光栅化导出」内联使用(体积约为 TTF 的一半,
 * 每帧都要重新解析一次内联字体,所以这里省下的是实打实的导出时间)。 */
const FONT_MEDIUM_WOFF2_URL = new URL('../animations/animation_1/fonts/ProjectDType-Medium.woff2', import.meta.url).href;
const FONT_CURVE_WOFF2_URL = new URL('../animations/animation_1/fonts/ProjectDTypeCurve-Bold.woff2', import.meta.url).href;

/* ---------- 启动信号(给 index.html 的内联看门狗) ----------
 * 这一行能执行到,就说明入口 chunk 已经被内核成功解析并开始运行 —— 旧内核上语法失败时
 * 整包一行都不执行,看门狗据此判断要不要弹"内核版本过低"的说明,而不是把一块
 * 点不动的静态界面留给用户。模块跑起来之后那个面板要立刻摘掉(慢设备上可能已经弹了)。 */
(window as unknown as { __DFAE_MODULE_STARTED__?: boolean }).__DFAE_MODULE_STARTED__ = true;
document.getElementById('dfae-boot-fail')?.remove();

/* ============================================================================
 * 模块体:等 Fluent 组件注册完再跑
 *
 * 为什么整段包进一个函数,而不是用顶层 await:顶层 await 的语法下限是 Chromium 89,
 * 而安卓端跑的是系统 WebView(实测 vivo S5 / Y9s / Y31s 停在 74~86)。入口 chunk 一旦含
 * 顶层 await,整包在那类内核上直接 SyntaxError —— 加载层停住、界面点不动、桌面布局被
 * 压进一块手机屏,连降级的机会都没有。
 *
 * 顺序必须保证(不能省):main.ts 在这里给 #animTrigger / #btnExport 这些元素绑事件,
 * 而 ui-upgrade 会把它们换成 <fluent-button>。升级晚一步,监听就绑在已经被换掉的旧节点上
 * —— 界面看着完全正常,按钮就是不响应。
 *
 * 组件库注册失败(极旧内核没有 ElementInternals)时 fluentReady 会照常兑现:升级函数自己
 * 按 customElements.get 判断,拿不到就保留原生控件 —— 功能不受影响,只是外观不 Fluent。
 * ========================================================================== */
function boot(): void {

/* ---------- 日志采集 ----------
 * 必须尽早初始化:启动过程中的 console 输出、字体注册、数据加载失败都发生在下面这些代码之前,
 * 晚了就只记录到"后半程"。日志页本身的 DOM 在 index.html 末尾已解析完成,这里可以安全绑定。 */
initLogs();
/* 滑杆防误触要在任何面板渲染之前装上:它是文档级委托,晚装只是白给一段可误触的时间。 */
installRangeTouchGuard();


/* ---------- 启动加载界面 ----------
 * #app-loading 的样式是内联在 index.html 中的(不依赖本文件 import 的 style.css),
 * 因此在样式表加载完成前即可渲染显示;本模块在 import 到 style.css 之后执行,
 * 代表样式已就绪,这里启动块状进度条动画。
 * 进度推进到接近完成时停滞等待;主动画首次 ready 后(符号 flag)快速冲到 100%,
 * 走到 100% 才淡出并移除加载界面(真正做到"进度条走满再进入网站")。 */
// appLoadingHidden:加载界面是否已进入淡出流程 —— hideAppLoading 在多处分支被调用,这里做重入保护
let appLoadingHidden = false;
let appLoadingReady = false; // 主动画已就绪,允许进度条收尾到 100%

/* 是否不在编辑器页(视图状态的唯一权威是 <html data-page>,见文件末尾的「应用外壳」一节)。
 * 声明在这里而不是文件末尾:loadData 构造 lottie 实例时要读它来决定 autoplay ——
 * 不在编辑器页时不该让画布背后自动播起来(还有音效)。 */
let startViewIsHome = true;
/* 当前 lottie 实例是否在"编辑器隐藏"期间建出来的(见 loadData 里的说明)。 */
let builtWhileHidden = false;

/* 把百分比进度画到加载界面上:pct 取 0..100(#ldPct 显示四舍五入后的整数百分比)。
 * #ldBar 里是 22 个 <i> 格,按比例点亮前 on 格;格数用 children.length 动态取,
 * 这样改 index.html 里的格数不会与本文件写死的数字失配。
 * 视觉上它是一条连续细进度条(每格 2px 间距),但"分格点亮"的结构保留 —— 它同时是
 * renderLoadingPct 的进度载体,换成 width 动画会多一份状态要同步。 */
function renderLoadingPct(pct: number) {
  const bar = document.getElementById('ldBar');
  const pctEl = document.getElementById('ldPct');
  if (bar) {
    const on = Math.round((Math.min(100, pct) / 100) * (bar.children.length || 1));
    for (let i = 0; i < bar.children.length; i++) bar.children[i].classList.toggle('on', i < on);
  }
  if (pctEl) pctEl.textContent = Math.round(pct) + '%';
}

function finishAppLoading() {
  appLoadingReady = true;
}

/* 淡出并移除启动加载界面:pct 参数先把进度条补画到指定值(默认 100),再挂 .is-hidden 触发 CSS 过渡。
 * 500ms 后 remove() 与 style.css 里 #app-loading 的过渡时长对应,提前移除会打断淡出。 */
// appLoadingHidden 保证重复调用只生效一次(多处失败分支都会调它)。
function hideAppLoading(pct = 100) {
  if (appLoadingHidden) return;
  appLoadingHidden = true;
  renderLoadingPct(pct);
  /* 界面已经接管:告诉 index.html 的内联看门狗不必再弹兼容说明。 */
  (window as unknown as { __DFAE_READY__?: boolean }).__DFAE_READY__ = true;
  document.getElementById('dfae-boot-fail')?.remove();
  const el = document.getElementById('app-loading');
  if (el) {
    el.classList.add('is-hidden');
    window.setTimeout(() => el.remove(), 500);
  }
}

/* 块状进度条的自走逻辑(立即执行的 IIFE,不等任何数据)。
 * step 的单位是百分比,每 70ms 推进一次:
 *  • 未就绪时最多停在 96%:留出最后一段;60% 之后从 +2 降速到 +1,让「快满却还没满」更接近真实加载;
 *  • 主动画 ready 后(appLoadingReady)每 tick +4 快速冲线,走到 100% 才 hideAppLoading,
 *    保证「进度条走满再进入网站」,不会出现进度条没走完页面就消失。 */
(function startLoadingProgress() {
  const bar = document.getElementById('ldBar');
  if (!bar) return;
  const blocks = 22;
  for (let i = 0; i < blocks; i++) bar.appendChild(document.createElement('i'));
  let step = 0;
  const timer = window.setInterval(() => {
    if (appLoadingReady) {
      step += 4; // 就绪后快速冲过最后一段
    } else {
      // 未就绪:推进到 96% 附近停滞等待,不提前放行
      step = Math.min(96, step + (step >= 60 ? 1 : 2));
    }
    if (step >= 100) {
      renderLoadingPct(100);
      window.clearInterval(timer);
      window.setTimeout(() => hideAppLoading(100), 250);
      return;
    }
    renderLoadingPct(step);
  }, 70);

  /* 硬超时:首套动画迟迟不就绪时,最多等 12s 就把加载层收掉,让用户先进界面。
   * 为什么需要:进度条只在 appLoadingReady(主动画 ready)之后才冲线 —— 而"ready"依赖
   * 11MB 动画 JSON 的下载/解析 + 613 帧序列 + lottie 建树。桌面几百毫秒,安卓旧机上可以到
   * 几十秒;载入链路里任何一个 await 永久挂住(字体注册、素材解码)就更没有尽头。
   * 那种情况下用户看到的是「永远停在一个加载页」,连日志页都进不去。
   * 12s 之后照常进界面:预览就绪后自己会显示,状态栏与日志会留下一条原因。 */
  window.setTimeout(() => {
    if (appLoadingReady || appLoadingHidden) return;
    hideAppLoading(96);
    /* 这里**不能**用 setStatus():它读的 #statusbar / #statusbarText 两个常量在下面才初始化
     * (整段模块体都包在 boot() 里),而这个定时器恰恰是给"启动本身就慢"的情况兜底的 ——
     * 慢启动时它会在那两行之前触发,解构到 TDZ 直接抛错,把 boot() 从中间打断:
     * 表现是「界面出来了但什么都点不动」,报错还指向一个莫名其妙的变量名。
     * 直接写 DOM 任何时刻都安全,状态栏的 error / 微光两套样式照旧。 */
    const bar = document.getElementById('statusbar');
    const barText = document.getElementById('statusbarText');
    if (barText) barText.textContent = '素材仍在加载,界面已先行可用(预览就绪后会自动显示)';
    if (bar) {
      bar.classList.toggle('error', true);
      bar.classList.remove('is-flash');
      void bar.offsetWidth;
      bar.classList.add('is-flash');
    }
    logs.warn('启动', '首套动画 12s 未就绪,已放行界面');
  }, 12000);
})();

/* 音效播放音量(0-1):预览与导出统一使用,调低以避免音效过响 */
const AUDIO_VOLUME = 0.3;

/* ---------- 音频工厂 ----------
 * lottie-web 默认依赖 window.Howl(howler.js);没有 Howl 时它会返回一个缺 pause/volume
 * 方法的桩对象,一旦动画 pause/stop 就会抛 "this.audio.pause is not a function"。
 * 这里注入基于原生 HTMLAudioElement 的工厂:既修掉崩溃,又能真正播放 JSON 内嵌的音频。
 * 同时处理浏览器自动播放策略:动画 autoplay 触发的 play() 在无用户手势时会被拦截,
 * 这里在首次用户交互(点击/按键)时自动重试,保证用户一定能听到音效。
 */
/* ---------- 音频控制器:WebAudio 精确回放 ----------
 *
 * 为什么不用 HTMLAudioElement(lottie-web 的默认做法,也是本文件原来的实现):
 * lottie 的 AudioElement 在**每一帧**都会做这件事(见 lottie.js 的 renderFrame):
 *     if (!audio.playing() || Math.abs(动画时间 - audio.seek()) > 0.1) audio.seek(动画时间)
 * 也就是说:它要求 seek() 的返回值与动画时间对齐在 100ms 内,一旦不齐就重排。
 * 手机上 <audio> 的 currentTime 会滞后(缓冲、解码、被系统降频),
 * 于是每一帧都判定"不齐" → 每帧 seek → 声音永远停在开头那 0.2s,
 * 听感就是"一直在重复开头";再加上自动播放策略拦截(错误名还不一定是 NotAllowedError)、
 * 元素没 loaded 时 play() 直接被拒,就成了"有的没声、有的延迟很久"。
 *
 * WebAudio 这条路把三件事都解决了:
 *   · 位置由 AudioContext.currentTime 推算,精确且不会因为缓冲而滞后;
 *   · 只有真正的跳变(>250ms,例如用户拖时间轴)才重排音源,逐帧的小偏差不理会;
 *   · AudioContext 只需要一次用户手势解锁,之后所有音频共用,不再有"每个层各自被拦截"的问题。
 * 解码后的 AudioBuffer 按资源路径缓存:切动画不重解码,手机上也够快。
 */
const audioElCache = new Map<string, HTMLAudioElement>();

/** 全局唯一的 AudioContext(懒创建:创建本身不发声,不违反自动播放策略;resume 才需要手势)。 */
let audioCtx: AudioContext | null = null;
let audioCtxBroken = false;
function getAudioCtx(): AudioContext | null {
  if (audioCtx || audioCtxBroken) return audioCtx;
  try {
    const Ctor = (window.AudioContext || (window as any).webkitAudioContext);
    if (!Ctor) { audioCtxBroken = true; return null; }
    audioCtx = new Ctor();
  } catch {
    audioCtxBroken = true;
    audioCtx = null;
  }
  return audioCtx;
}

/* 解码缓存:路径 → AudioBuffer(或正在解码的 Promise,避免同一资源解码两次)。 */
const audioBufferCache = new Map<string, AudioBuffer>();
const audioDecoding = new Map<string, Promise<AudioBuffer | null>>();

function decodeAudioAsset(path: string): Promise<AudioBuffer | null> {
  const cached = audioBufferCache.get(path);
  if (cached) return Promise.resolve(cached);
  const inflight = audioDecoding.get(path);
  if (inflight) return inflight;
  const ctx = getAudioCtx();
  if (!ctx) return Promise.resolve(null);
  const job = (async () => {
    try {
      const res = await fetch(path);
      if (!res.ok) return null;
      const raw = await res.arrayBuffer();
      /* slice:decodeAudioData 会 detach 传入的 ArrayBuffer,失败重试时还要用同一份数据 */
      const buf = await ctx.decodeAudioData(raw.slice(0));
      audioBufferCache.set(path, buf);
      return buf;
    } catch {
      return null;
    } finally {
      audioDecoding.delete(path);
    }
  })();
  audioDecoding.set(path, job);
  return job;
}

/* 诊断计数:每创建一次音源 +1。手机上"重复开头"的病根就是这里被疯狂重建;
 * 正常播放一段应该只有"每个音频层一次"级别的次数。开发模式下可用 __audioDbg 读取。 */
let audioStartCount = 0;

/** 自动播放解锁:任何一次手势都把 AudioContext 拉起来,并把等着播的音重排上。 */
const audioPendingStarts = new Set<() => void>();
let audioUnlockBound = false;
function bindAudioUnlock(): void {
  if (audioUnlockBound) return;
  audioUnlockBound = true;
  const unlock = () => {
    const ctx = getAudioCtx();
    if (ctx && ctx.state !== 'running') { void ctx.resume().catch(() => { /* 忽略 */ }); }
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('touchend', unlock);
    window.removeEventListener('keydown', unlock);
    /* 解锁后把排队中的播放全部放出去(在下一帧,确保 resume 已生效) */
    window.setTimeout(() => {
      for (const fn of Array.from(audioPendingStarts)) { audioPendingStarts.delete(fn); try { fn(); } catch { /* 忽略 */ } }
    }, 0);
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('touchend', unlock, { passive: true });
  window.addEventListener('keydown', unlock);
}

/* 音频控制器工厂:lottie-web 要求 audioFactory(assetPath) 返回带
 * play/pause/seek/playing/rate/volume 的对象,并且会为每个音频层各调用一次,
 * 所以必须返回独立的控制器闭包 —— 每个层的播放位置/音量/速率各自独立。
 *
 * 语义与 lottie 的预期严格对齐(见 lottie.js 的 AudioElement):
 *   seek()      不传参 = 读当前播放位置(秒)
 *   seek(t)     传参 = 排到 t 秒;只有真的跳变(>0.25s)才重排音源,
 *               逐帧的一点点偏差直接忽略 —— 这正是手机端"重复开头"的病根
 *   playing()   有正在发声的音源才算在播(不依赖缓冲状态) */
const audioFactory = (assetPath: string) => {
  const maybeCtx = getAudioCtx();
  /* 没有 WebAudio(极老的 WebView):退回 HTMLAudioElement 老实现,至少还能出声 */
  if (!maybeCtx) return audioElementFactory(assetPath);
  /* 非空别名:上面的守卫之后闭包里就不可能再是 null,TS 的收窄不进闭包 */
  const ctx: AudioContext = maybeCtx;

  let buffer: AudioBuffer | null = audioBufferCache.get(assetPath) || null;
  let src: AudioBufferSourceNode | null = null;
  let gain: GainNode | null = null;
  let vol = 1;
  let rateVal = 1;
  let wantPlay = false;
  let playing = false;
  let offset = 0;          // 起点位置(秒)
  let startedAt = 0;       // ctx.currentTime 中开始播放的时刻

  /* 用户音量乘在这里:lottie 传进来的是数据里的出厂音量,增益节点写"出厂 × 用户增益"。
   * 拖音量滑杆时由 liveAudioGainHooks 回调本函数 —— lottie 只在值变了才调 volume(),
   * 外部改音量它一无所知。 */
  const applyGainNow = () => {
    if (gain) gain.gain.value = vol * audioGain;
  };
  liveAudioGainHooks.add(applyGainNow);
  const ensureGain = () => {
    if (!gain) { gain = ctx.createGain(); gain.gain.value = vol * audioGain; gain.connect(ctx.destination); }
  };
  /* 当前播放位置:在播就按 ctx 时间推算(精确),否则停在 offset */
  const currentPos = () => (playing ? offset + (ctx.currentTime - startedAt) * rateVal : offset);

  function stopSource() {
    if (src) {
      const s = src;
      src = null;
      try { s.onended = null; s.stop(); } catch { /* 已经停过 */ }
      try { s.disconnect(); } catch { /* 忽略 */ }
    }
    playing = false;
  }

  function startFrom(t: number) {
    if (!buffer) return;
    stopSource();
    ensureGain();
    const s = ctx.createBufferSource();
    s.buffer = buffer;
    s.playbackRate.value = rateVal;
    s.connect(gain as GainNode);
    const pos = Math.max(0, Math.min(t, Math.max(0, buffer.duration - 0.005)));
    s.start(0, pos);
    src = s;
    offset = pos;
    startedAt = ctx.currentTime;
    playing = true;
    audioStartCount++;
    s.onended = () => {
      /* 自然播完:回到 0,等下一次 play() 从头来(暂停/重排不会走到这里,stopSource 会先摘掉 onended) */
      if (src === s) { src = null; playing = false; offset = 0; }
    };
  }

  function playNow() {
    if (!wantPlay) return;
    if (ctx.state !== 'running') {
      /* 还没被手势解锁:记一笔排队,解锁后自动补播(比 HTMLAudio 的 NotAllowedError 重试可靠) */
      audioPendingStarts.add(() => { if (wantPlay) playNow(); });
      void ctx.resume().catch(() => { /* 手势之间允许失败 */ });
      bindAudioUnlock();
      return;
    }
    if (buffer) startFrom(offset);
    else {
      void decodeAudioAsset(assetPath).then((b) => {
        if (b) { buffer = b; if (wantPlay && !playing) startFrom(offset); }
      });
    }
  }

  bindAudioUnlock();
  if (!buffer) void decodeAudioAsset(assetPath).then((b) => { if (b) buffer = b; });

  return {
    play: () => { wantPlay = true; playNow(); },
    pause: () => {
      wantPlay = false;
      const pos = currentPos();
      stopSource();
      offset = pos;
    },
    seek: (t?: number) => {
      if (t === undefined) return currentPos();
      if (!playing) { offset = Math.max(0, t); return offset; }
      /* 只认真实跳变:超过 250ms 才重排。lottie 每帧都会调到这里,
       * 手机上介质位置的抖动远小于这个阈值,所以不会再出现"每帧回到开头"。 */
      if (Math.abs(currentPos() - t) > 0.25) startFrom(t);
      return t;
    },
    playing: () => playing && !!src,
    rate: (r?: number) => {
      if (r === undefined) return;
      rateVal = r;
      if (src) src.playbackRate.value = r;
    },
    volume: (v?: number) => {
      if (v === undefined) return;
      vol = v;
      applyGainNow();
    },
    setVolume: (v?: number) => {
      if (v === undefined) return;
      vol = v;
      applyGainNow();
    },
  };
};

/* ---------- 兜底:HTMLAudioElement(没有 WebAudio 的老 WebView) ---------- */
function audioElementFactory(assetPath: string) {
  let el = audioElCache.get(assetPath);
  if (!el) {
    el = new Audio();
    el.preload = 'auto';
    audioElCache.set(assetPath, el);
  }
  el.src = assetPath; // 同值赋值是幂等操作,不会重新发起加载
  let wantPlay = false;
  let retryHandler: (() => void) | null = null;

  const tryPlay = () => {
    const p = el.play();
    if (p && typeof (p as Promise<void>).catch === 'function') {
      (p as Promise<void>).catch((e: any) => {
        if (wantPlay && !retryHandler) {
          const onGesture = () => {
            window.removeEventListener('pointerdown', onGesture);
            window.removeEventListener('keydown', onGesture);
            retryHandler = null;
            window.setTimeout(() => { if (wantPlay) tryPlay(); }, 0);
          };
          retryHandler = onGesture;
          window.addEventListener('pointerdown', onGesture, { once: true });
          window.addEventListener('keydown', onGesture, { once: true });
        }
      });
    }
  };

  /* 老 WebView 的兜底路径同样要吃到用户音量。HTMLMediaElement.volume 的上限是 1,
   * 所以增益超过 100% 时它只能夹住(真正的增益要 WebAudio,这里已经是降级形态)。 */
  let volRaw = 1;
  const setVolume = (v?: number) => {
    if (v === undefined) return;
    volRaw = v;
    el.volume = Math.min(1, v * audioGain);
  };
  liveAudioGainHooks.add(() => setVolume(volRaw));
  return {
    play: () => { wantPlay = true; tryPlay(); },
    pause: () => { wantPlay = false; el.pause(); },
    seek: (t?: number) => { if (t !== undefined) el.currentTime = t; return el.currentTime; },
    playing: () => !el.paused && !el.ended,
    rate: (r?: number) => { if (r !== undefined) el.playbackRate = r; },
    volume: setVolume,
    setVolume,
  };
}

/* ④ 声音优先加载:页面启动即预载两套音效(文件很小),音频请求先于大体积
 * 动画数据包发出;配合「数据按需加载」,用户触发播放时音效已就绪(不再卡顿)。 */
function prefetchAudios() {
  audioFactory(bundledAudioUrl);
  audioFactory(exposedAudioUrl);
}
/* 预载延到本轮模块体跑完再发:用户音效那一段把 `liveAudioGainHooks` 声明在下面
 * (整段模块体都在 boot() 里,const 不提升),同步调用会撞上 TDZ —— 而且这一撞是致命的:
 * boot() 当场中断,导航、移动端外壳、面板全都不建,只剩一张加载层。
 * 预载本身不着急(它只是提前发音频请求),推到下一个宏任务最稳。 */
window.setTimeout(prefetchAudios, 0);

/* ---------- 用户音效:自定义上传 + 音量 ----------
 * 出厂每套动画自带一个音效(见 ANIMATIONS[].audioUrl)。这里补的是"用户自己的音效":
 * 上传一段音频替换当前动画的声音,再给一个 0-200% 的音量。
 *
 * 三个关键决定:
 *  ① 换音效只改**数据里的音频资源地址**,不另起一套播放器。lottie 的音频层(ty:6)在实例
 *     构建时用 audioFactory(assetPath) 建控制器,所以把那几个音频资源的 p 改掉之后,
 *     预览(pause / seek / rate / 循环)与三条导出路(MP4 / AVI / 兼容录制)全部自动跟着换,
 *     不需要在四处各写一遍。改写点是 applyAudioToData,幂等,每次重建都能再调。
 *  ② 音量不进数据,乘在增益节点上。数据里的 au.lv 是出厂校准(0.3 = AUDIO_VOLUME),
 *     用户音量是相对它的系数:拖滑杆当场就变,不必重建实例,也不会把数据改花。
 *  ③ 音频文件只在内存里(Blob URL),刷新即还原 —— 与"编辑结果不落盘"一致;
 *     只有音量百分比记在 localStorage。 */
type UserAudio = {
  /** 界面上显示的名字(文件名去掉扩展名) */
  name: string;
  /** Blob URL:预览的 fetch、导出的 decodeAudio、HTMLAudio 兜底都认 blob: */
  url: string;
  /** 解码后的时长(秒),只用于读数与"这段够不够长"的提示 */
  duration: number;
  size: number;
};

/** 本次会话里的自定义音效,按动画 key 分开存:切走再切回还在,刷新就没了 */
const userAudioByAnim = new Map<string, UserAudio>();

/** 音量增益 0..2:1 = 出厂音量。预览增益节点与三条导出路径共用同一个值 */
let audioGain = loadAudioGain();
const AUDIO_GAIN_KEY = 'dfae.audio.gain.v1';
/** 上限 200%:自定义音效常常比出厂那几段轻,允许推到两倍;导出侧会做削顶保护 */
const AUDIO_GAIN_MAX = 2;

/** 正在发声的控制器:改音量时逐个回写增益节点。lottie 只在 au.lv 变化时调 volume(),
 *  所以拖滑杆这种"外部改音量"没人替我们重放一次 —— 得自己推。 */
const liveAudioGainHooks = new Set<() => void>();
function applyAudioGainLive(): void {
  for (const fn of liveAudioGainHooks) { try { fn(); } catch { /* 单个控制器出错不影响其它 */ } }
}

function clampAudioGain(v: number): number {
  if (!Number.isFinite(v)) return 1;
  return Math.min(AUDIO_GAIN_MAX, Math.max(0, v));
}
function loadAudioGain(): number {
  try {
    const raw = localStorage.getItem(AUDIO_GAIN_KEY);
    if (raw === null) return 1;
    return clampAudioGain(Number(raw));
  } catch {
    return 1;
  }
}
function saveAudioGain(): void {
  try { localStorage.setItem(AUDIO_GAIN_KEY, String(audioGain)); } catch { /* 隐私模式:本次有效即可 */ }
}

/** 出厂音量 × 用户增益。预览增益节点与 MP4 / AVI / 兼容录制三处都用这一个数,
 *  否则会出现"预览很小、成片很响"(历史上三处各写一份 AUDIO_VOLUME 就差点这样)。 */
function audioLevel(): number { return AUDIO_VOLUME * audioGain; }

/** 这套动画的出厂音效(PNG 序列类动画没有,返回 null) */
function builtinAudioUrlOf(key: string): string | null {
  return ANIMATIONS.find((a) => a.key === key)?.audioUrl ?? null;
}
function userAudioOf(key: string): UserAudio | null { return userAudioByAnim.get(key) ?? null; }
/** 当前动画最终用的音效地址:用户上传优先,其次出厂音效;两者都没有 = 这套动画无声 */
function activeAudioUrlOf(key: string): string | null {
  return userAudioOf(key)?.url ?? builtinAudioUrlOf(key);
}

/* 数据侧的两个标记:音频资源(重写 p 时只碰这些,别误伤图片 / 预合成)与注入的音频层 */
const AUDIO_ASSET_FLAG = '__dfaeAudioAsset';
const AUDIO_LAYER_FLAG = '__dfaeAudioLayer';

/** 收集数据里所有音频层(ty:6)引用的资源 id,顺带回答"这套数据有没有音频层" */
function collectAudioRefIds(layers: any[], out: Set<string>): void {
  for (const l of layers ?? []) {
    if (!l) continue;
    if (l.ty === 6 && l.refId !== undefined) out.add(String(l.refId));
    if (Array.isArray(l.layers)) collectAudioRefIds(l.layers, out);
  }
}

/**
 * 把「当前该放哪段音效」写进这份数据(幂等,每次重建都可以调)。
 *
 *  · 出厂就带音效的动画:只改写它已有的音频资源地址 —— 图层、时长、循环都不动;
 *  · 出厂没有音效的动画,用户传了音效:现场补一个「资源 + ty:6 层」,
 *    结构与 animations/animation_3 的注入完全一致(那边出厂就没有音频层);
 *  · 用户把音效删掉:地址回到出厂值、注入的那层摘掉,数据与出厂逐字节一致。
 *
 * 注意不能"换数组":data.layers / data.assets 在别处被引用着(capture* 系列、导入序列),
 * 这里一律就地增删元素。
 */
function applyAudioToData(data: any): void {
  if (!data) return;
  const url = activeAudioUrlOf(currentAnimKey);
  const assets: any[] = Array.isArray(data.assets) ? data.assets : (data.assets = []);
  const layers: any[] = Array.isArray(data.layers) ? data.layers : (data.layers = []);

  /* ① 先摘掉上一次注入的层:必须在收集 refId 之前 ——
   *    否则它自己的 refId 会让"这套数据已经有音频层"永远成立,下次重建就不补了。 */
  for (let i = layers.length - 1; i >= 0; i--) {
    if (layers[i]?.[AUDIO_LAYER_FLAG]) layers.splice(i, 1);
  }

  /* ② 认领音频资源:音频层 refId 指向的那些(任何一套动画都通用),
   *    外加历史上按 id 命名(audio_0)的兜底。标记落在资源对象自己身上,下次进来不用重认。 */
  const refIds = new Set<string>();
  collectAudioRefIds(layers, refIds);
  for (const a of assets) {
    if (!a || a[AUDIO_ASSET_FLAG]) continue;
    if ((a.id !== undefined && refIds.has(String(a.id))) || (typeof a.id === 'string' && /audio/i.test(a.id))) {
      a[AUDIO_ASSET_FLAG] = true;
    }
  }
  const audioAssets = assets.filter((a: any) => a && a[AUDIO_ASSET_FLAG]);
  if (url) {
    for (const a of audioAssets) { a.p = url; a.u = ''; a.e = 1; }
  } else {
    /* 没有任何可用音效(这套动画出厂无声、用户又删掉了自己的那段):
     * 注入过的资源地址必须清掉 —— 留着就是一条指向已 revoke 的 blob URL。 */
    for (const a of audioAssets) { if (a.id === '__user_audio') a.p = ''; }
  }

  /* ③ 出厂无音效、用户传了音效:补资源 + 补音频层 */
  if (url && refIds.size === 0) {
    let asset = audioAssets[0];
    if (!asset) {
      asset = { id: '__user_audio', u: '', p: url, e: 1, t: 2 };
      asset[AUDIO_ASSET_FLAG] = true;
      assets.push(asset);
    }
    let maxInd = 0;
    const scanInd = (ls: any[]) => {
      for (const l of ls ?? []) {
        if (typeof l?.ind === 'number') maxInd = Math.max(maxInd, l.ind);
        if (Array.isArray(l?.layers)) scanInd(l.layers);
      }
    };
    scanInd(layers);
    layers.push({
      ddd: 0,
      ind: maxInd + 1,
      ty: 6,
      nm: '自定义音效',
      cl: 'wav',
      refId: asset.id,
      sr: 1,
      ao: 0,
      /* 音量仍按出厂校准写(lottie 按 0..100 解释);用户音量乘在增益节点上 */
      au: { lv: { a: 0, k: [Math.round(AUDIO_VOLUME * 100)], ix: 1 } },
      ip: data.ip ?? 0,
      op: data.op ?? 359,
      st: 0,
      bm: 0,
      [AUDIO_LAYER_FLAG]: true,
    });
  }
}

/* 开发期诊断钩子(生产构建里整段被摇掉):音频走没走 WebAudio、解码了几段、重启了几次。
 * 手机上的"没声音 / 重复开头 / 延迟"三类问题都靠这三个读数判定。 */
if (import.meta.env.DEV) {
  (window as any).__audioDbg = {
    ctxState: () => (audioCtx ? audioCtx.state : 'none'),
    buffers: () => Array.from(audioBufferCache.keys()).map((k) => k.slice(0, 40)),
    starts: () => audioStartCount,
  };
}

/* 在 lottie 的 AnimationItem.destroy 中先暂停音频:
 * 动画销毁(切换/重建/导出结束)时 lottie 不会暂停音频层,若不处理,
 * 缓存的音频元素会继续播放,切换到其他动画时会出现声音重叠。 */
let audioDestroyPatched = false;
/* 在原型上打一次补丁即可对所有 lottie 实例生效(audioDestroyPatched 做幂等保护)。
 * destroy() 内部可能因异常提前中断,所以 pause 包在 try 里,避免补丁把销毁流程带崩。 */
function patchAudioDestroy(animItem: any) {
  if (audioDestroyPatched || !animItem) return;
  const proto = animItem.constructor && animItem.constructor.prototype;
  if (!proto || typeof proto.destroy !== 'function') return;
  const orig = proto.destroy;
  proto.destroy = function (this: any, name?: string) {
    try {
      if (this.audioController && typeof this.audioController.pause === 'function') this.audioController.pause();
    } catch { /* ignore */ }
    return orig.call(this, name);
  };
  audioDestroyPatched = true;
}

/* ---------- 字体预加载 ----------
 * Bodymovin 可把 TTF 以 base64 内嵌在 fonts.list[].fPath 中;为减小数据包体积,
 * 各动画 JSON 内的字体已剥离为仓库唯一的共享字体文件(animations/animation_1/fonts/)。
 * 因此必须由站点自己把字体注册给浏览器,否则只有「本机装过该字体」的人才能看到
 * 正确字形,其他人会静默回退到系统默认字体。
 *
 * 三条硬性要求(每条都踩过坑):
 *  1) URL 必须是真正的静态资源地址:用 new URL(..., import.meta.url) 而不是
 *     '*.ttf?url' 导入 —— Vite 7 dev 下后者返回 JS 模块,见文件顶部 FONT_*_URL 注释;
 *  2) 不能因为「系统里已有同名 family」就跳过注册:document.fonts.check() 对本机
 *     安装的字体同样返回 true,早期版本据此提前 return,于是网页实际用的是本机那份
 *     字体,而没装字体的机器上注册永不发生(这正是「只有作者电脑显示正常」的原因)。
 *     同名 @font-face 会覆盖系统字体,所以无条件注册才能保证各机器字形一致;
 *  3) 拿到的字节必须先校验字体魔数:服务器 MIME/中间层返回错误内容时,FontFace 会抛
 *     "Invalid font data in ArrayBuffer",要尽早发现并说明,而不是静默降级。
 */
/* 已成功注册到 document.fonts 的 family 集合:只记成功项,失败的不入集合,
 * 之后再遇到同名 family 仍会重试一次注册。 */
const loadedFontFamilies = new Set<string>();

/* 绑定字体 TTF 资源(与 JSON 中被剥离的 fPath 一一对应) */
const BUNDLED_FONT_URLS = {
  medium: FONT_MEDIUM_URL,
  curve: FONT_CURVE_URL,
};

/* 动画 JSON 中出现的 name/family → 绑定字体文件。
 * 中英文名都登记:不同导出模板里 fFamily 可能是 'ProjectD Type'(带空格)、
 * 'ProjectDType-Medium'(PostScript 名)或 '战术体 Medium'(字体内部中文名)。 */
const EXTERNAL_FONT_URLS: Record<string, string> = {
  'ProjectD Type': BUNDLED_FONT_URLS.medium,
  'ProjectD Type Medium': BUNDLED_FONT_URLS.medium,
  'ProjectDType-Medium': BUNDLED_FONT_URLS.medium,
  '战术体': BUNDLED_FONT_URLS.medium,
  '战术体 Medium': BUNDLED_FONT_URLS.medium,
  'ProjectD Type Curve': BUNDLED_FONT_URLS.curve,
  'ProjectD Type Curve Bold': BUNDLED_FONT_URLS.curve,
  'ProjectDTypeCurve-Bold': BUNDLED_FONT_URLS.curve,
  '战术粗体': BUNDLED_FONT_URLS.curve,
  '战术粗体 Bold': BUNDLED_FONT_URLS.curve,
};
/* 归一化索引(小写 + 去空格/连字符/下划线),让 'ProjectDType-Medium' 与
 * 'ProjectD TypeMedium' 之类的写法也能命中,避免只靠硬编码字面量匹配。 */
const EXTERNAL_FONT_URLS_NORM: Record<string, string> = (() => {
  const out: Record<string, string> = {};
  const norm = (s: string) => s.toLowerCase().replace(/[\s\-_]+/g, '');
  for (const [k, v] of Object.entries(EXTERNAL_FONT_URLS)) out[norm(k)] = v;
  return out;
})();

/* 与 EXTERNAL_FONT_URLS 同键,只是指向 WOFF2 版本(键→URL 的映射由下面的表自动生成) */
const EXTERNAL_FONT_WOFF2: Record<string, string> = {};
for (const [key, url] of Object.entries(EXTERNAL_FONT_URLS)) {
  EXTERNAL_FONT_WOFF2[key] = url === FONT_CURVE_URL ? FONT_CURVE_WOFF2_URL : FONT_MEDIUM_WOFF2_URL;
}
const EXTERNAL_FONT_WOFF2_NORM: Record<string, string> = (() => {
  const out: Record<string, string> = {};
  const norm = (s: string) => s.toLowerCase().replace(/[\s\-_]+/g, '');
  for (const [k, v] of Object.entries(EXTERNAL_FONT_WOFF2)) out[norm(k)] = v;
  return out;
})();

/* 按 JSON 里出现的字体名查对应的 WOFF2 地址(可传 fFamily / fName 多个候选,依次尝试);
 * 都命中不了返回空串,调用方以此为「该字体没有绑定资源」的判定依据。 */
function resolveFontWoff2Url(...names: (string | undefined)[]): string {
  const norm = (s: string) => s.toLowerCase().replace(/[\s\-_]+/g, '');
  for (const n of names) {
    if (!n) continue;
    const hit = EXTERNAL_FONT_WOFF2[n] ?? EXTERNAL_FONT_WOFF2_NORM[norm(n)];
    if (hit) return hit;
  }
  return '';
}

// 与 resolveFontWoff2Url 同规则,只是返回 TTF 地址(预览与 Canvas 渲染用 TTF,内联光栅化导出用 WOFF2)
function resolveFontUrl(...names: (string | undefined)[]): string {
  const norm = (s: string) => s.toLowerCase().replace(/[\s\-_]+/g, '');
  for (const n of names) {
    if (!n) continue;
    const hit = EXTERNAL_FONT_URLS[n] ?? EXTERNAL_FONT_URLS_NORM[norm(n)];
    if (hit) return hit;
  }
  return '';
}

/* 同一字体二进制只取一次(内存缓存),供多个 family 名注册 FontFace */
const fontBinaryCache = new Map<string, Promise<ArrayBuffer | null>>();
/* 取字体二进制;同一 URL 只 fetch 一次并缓存 Promise(多个 family 名可共用同一份字节)。
 * 网络失败或非 2xx 一律返回 null 而不抛异常,内容是否可用统一交给 looksLikeFontBuffer 判定。 */
function fetchFontBinary(url: string): Promise<ArrayBuffer | null> {
  let p = fontBinaryCache.get(url);
  if (!p) {
    p = fetch(url)
      .then((resp) => (resp.ok ? resp.arrayBuffer() : null))
      .catch(() => null);
    fontBinaryCache.set(url, p);
  }
  return p;
}

/* 常见字体容器魔数:0x00010000 / 'true' / 'OTTO'(CFF) / 'ttcf'(字体集合)
 * / 'wOFF'(WOFF) / 'wOF2'(WOFF2 —— 栅格化导出内联用的是 WOFF2,少认一个就会静默丢失字体)。 */
function looksLikeFontBuffer(buf: ArrayBuffer | null): buf is ArrayBuffer {
  if (!buf || buf.byteLength < 12) return false;
  const b = new Uint8Array(buf, 0, 4);
  const u32 = (b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3];
  return (
    u32 === 0x00010000 ||
    u32 === 0x74727565 || // 'true'
    u32 === 0x4f54544f || // 'OTTO'
    u32 === 0x74746366 || // 'ttcf'
    u32 === 0x774f4646 || // 'wOFF'
    u32 === 0x774f4632 // 'wOF2'
  );
}

/* 字体注册结果:updateInfo 用它给出真实状态,而不是拿 JSON 里有没有 fPath 去猜。 */
type FontLoadState = 'pending' | 'ready' | 'failed';
const fontLoadState = new Map<string, FontLoadState>();
/* lastFontWarnings 是「本次载入」的诊断信息:loadEmbeddedFonts 每次开头会清空,
 * 供信息面板展示;addFontWarning 负责去重,避免同一 family 反复刷屏。 */
const lastFontWarnings: string[] = [];
function addFontWarning(msg: string) {
  if (!lastFontWarnings.includes(msg)) lastFontWarnings.push(msg);
}

/* 把一个二进制字体注册成指定 family 的 @font-face。
 * FontFace.load() 只解析与校验,必须 document.fonts.add() 之后才真正参与字体匹配。 */
function registerFontFamily(fam: string, source: ArrayBuffer): Promise<boolean> {
  if (loadedFontFamilies.has(fam)) return Promise.resolve(true);
  return new FontFace(fam, source).load().then((face) => {
    document.fonts.add(face); // 同名 @font-face 优先于系统已装字体,保证各机器字形一致
    loadedFontFamilies.add(fam);
    fontLoadState.set(fam, 'ready');
    return true;
  });
}

/* 为一份动画 JSON 注册它用到的全部字体。fonts.list 每项两种情况:
 *  • 仍有 fPath(旧数据:TTF base64 内嵌在 fPath 里)—— 直接按 CSS url(...) 交给 FontFace;
 *  • fPath 已被剥离 —— 用 resolveFontUrl 查到 animations/animation_1/fonts/ 下的共享文件,取二进制后校验魔数再注册。
 * 查不到 / 魔数不对 / 注册抛错都只记 warning 并标 failed,绝不阻断动画渲染(回退系统字体)。
 * 全部完成后 await document.fonts.ready,保证首帧渲染时字形已经可用;
 * DEV 下把状态挂到 window.__fontDebug,方便确认用的是「本站注册的字体」而不是本机同名系统字体。 */
async function loadEmbeddedFonts(data: any) {
  const list: any[] = data?.fonts?.list ?? [];
  lastFontWarnings.length = 0;
  await Promise.allSettled(
    list.map(async (f: any) => {
      const fPath = typeof f.fPath === 'string' ? f.fPath : '';
      const families: string[] = [];
      if (f.fFamily) families.push(f.fFamily);
      if (f.fName && !families.includes(f.fName)) families.push(f.fName);
      if (!families.length) return;
      for (const fam of families) {
        if (!fontLoadState.has(fam)) fontLoadState.set(fam, 'pending');
      }

      try {
        if (fPath) {
          // 兼容仍把 TTF base64 内嵌在 fPath 里的旧数据
          const face = await new FontFace(families[0], 'url("' + fPath + '")').load();
          document.fonts.add(face);
          for (const fam of families) {
            loadedFontFamilies.add(fam);
            fontLoadState.set(fam, 'ready');
          }
          return;
        }

        const url = resolveFontUrl(f.fFamily, f.fName);
        if (!url) {
          for (const fam of families) fontLoadState.set(fam, 'failed');
          addFontWarning('未找到绑定字体文件: ' + families.join(' / '));
          return;
        }

        const binary = await fetchFontBinary(url);
        if (!looksLikeFontBuffer(binary)) {
          for (const fam of families) fontLoadState.set(fam, 'failed');
          addFontWarning('字体文件内容不是有效字体: ' + families.join(' / '));
          return;
        }

        const results = await Promise.all(
          families.map((fam) =>
            registerFontFamily(fam, binary).catch((e) => {
              fontLoadState.set(fam, 'failed');
              addFontWarning(fam + ' 注册失败: ' + ((e as Error)?.message ?? String(e)));
              return false;
            })
          )
        );
        if (!results.some(Boolean)) return;
      } catch (e) {
        // 字体加载失败时回退系统字体,但不再静默:状态栏/信息面板会说明原因
        for (const fam of families) fontLoadState.set(fam, 'failed');
        addFontWarning(families.join(' / ') + ' 加载失败: ' + ((e as Error)?.message ?? String(e)));
      }
    })
  );
  await document.fonts.ready.catch(() => undefined);
  /* 字体状态对排障必须"随时可读",不能只在 DEV 才挂:手机上没有 DevTools,
   * 用户能提供的信息只有「关于」页里那一份设备快照 + 日志。
   * 这里挂一份只读摘要,start-screen.ts 会把它一起显示 / 复制出去。 */
  try {
    const states: Record<string, string> = {};
    fontLoadState.forEach((v, k) => { states[k] = v; });
    (window as any).__DFAE_FONTS__ = { states, warnings: lastFontWarnings.slice() };
  } catch { /* 极老内核上 window 属性写入不该影响主流程 */ }
  if (import.meta.env.DEV) {
    // 自检用:确认这些 family 是「本站注册的」,而不是碰巧命中本机安装的同名字体
    (window as any).__fontDebug = {
      bundledOnly: new Set(loadedFontFamilies),
      states: new Map(fontLoadState),
      warnings: lastFontWarnings.slice(),
    };
  }
}

/* ---------- 内嵌字体是否真的生效(导出前自检) ----------
 * 为什么需要它:手机(尤其国产 ROM 的 WebView)上,内嵌字体偶尔没能注册成功,
 * 文字就会整段回退系统字体 —— 字形不同、字宽也变,用户看到的就是"导出视频里字大了一圈"。
 * 桌面端因为本机装了同名字体("战术体 Medium" 的内部 family 名就是 ProjectD Type),
 * 回退后看起来一模一样,所以这个问题只在手机上暴露。
 * 这里在导出前用"同一句话、同一字号"分别量内嵌 family 与 sans-serif:
 * 宽度一致 = 字体没生效(浏览器用了同一份回退字体),宽度不同 = 内嵌字体确实在参与排版。
 * 检测到没生效时**当场重试注册**(先 TTF 后 WOFF2,带 cache-bust 绕过坏缓存),仍失败才如实记录。 */
const FONT_PROBE_TEXT = '三角洲行动 AWM 0123';
/** 量文本宽度用的离屏上下文(懒创建、常驻复用) */
let fontProbeCtx: CanvasRenderingContext2D | null = null;
function getFontProbeCtx(): CanvasRenderingContext2D | null {
  if (!fontProbeCtx) fontProbeCtx = document.createElement('canvas').getContext('2d');
  return fontProbeCtx;
}

/* CSS font-family 里带空格的族名必须加引号:canvas 的 ctx.font 走的是 CSS 解析,
 * "120px ProjectD Type Medium" 这种写法在部分内核上会被判非法并**整句忽略**,
 * 结果沿用上一次的 ctx.font(字号/字体全错)。统一走这里转义一次。 */
function quoteFontFamily(family: unknown): string {
  const f = String(family ?? '').trim();
  if (!f) return 'sans-serif';
  if (/^(sans-serif|serif|monospace|cursive|fantasy|system-ui|ui-sans-serif|ui-serif|ui-monospace)$/i.test(f)) return f;
  if (/^["']/.test(f)) return f;
  return '"' + f.replace(/"/g, '\\"') + '"';
}

function measureFontWidth(family: string): number {
  const ctx = getFontProbeCtx();
  if (!ctx) return 0;
  ctx.font = '100px ' + quoteFontFamily(family);
  const w = ctx.measureText(FONT_PROBE_TEXT).width;
  return Number.isFinite(w) ? w : 0;
}

/** 同一个字号下,内嵌 family 与 sans-serif 的宽度差 < 0.5% 就当作"字体没生效"。 */
function isFontApplied(family: string): boolean {
  const a = measureFontWidth(family);
  const b = measureFontWidth('sans-serif');
  if (!(a > 0) || !(b > 0)) return false;
  return Math.abs(a - b) / b > 0.005;
}

type ExportFontReport = { ok: string[]; missing: string[]; retried: string[] };

/* 导出前统一确认「这次要用的每个字体族都真的生效」。失败只记录、不阻断导出:
 * 字形回退是"画面不够准",直接抛错是"没有成片",后者更糟。 */
async function ensureExportFonts(dataList: any[]): Promise<ExportFontReport> {
  const report: ExportFontReport = { ok: [], missing: [], retried: [] };
  const families: string[] = [];
  for (const data of dataList) {
    for (const f of data?.fonts?.list ?? []) {
      const fam = f?.fFamily || f?.fName;
      if (!fam || families.includes(fam)) continue;
      // 没有绑定字体文件的 family 本来就要回退系统字体,不算异常
      if (!resolveFontUrl(f.fFamily, f.fName) && !String(f.fPath || '').startsWith('data:')) continue;
      families.push(fam);
    }
  }
  for (const fam of families) {
    if (isFontApplied(fam)) { report.ok.push(fam); continue; }
    report.retried.push(fam);
    /* 重试一轮:先 TTF、再 WOFF2,带 cache-bust 参数绕开"上一次拿到坏字节"的缓存。
     * 两个候选都要过魔数校验,并等 FontFace.load() 真正完成才重新量。 */
    let fixed = false;
    for (const url of [resolveFontUrl(fam), resolveFontWoff2Url(fam)]) {
      if (!url) continue;
      try {
        const sep = url.indexOf('?') === -1 ? '?' : '&';
        const buf = await raceTimeout(fetchFontBinary(url + sep + 'dfae_font_retry=1'), FONT_FETCH_TIMEOUT_MS);
        if (buf === TIMED_OUT || !looksLikeFontBuffer(buf)) continue;
        const face = await new FontFace(fam, buf).load();
        document.fonts.add(face);
        loadedFontFamilies.add(fam);
        fontLoadState.set(fam, 'ready');
        if (isFontApplied(fam)) { fixed = true; break; }
      } catch { /* 换下一个候选 */ }
    }
    if (fixed) report.ok.push(fam);
    else { report.missing.push(fam); fontLoadState.set(fam, 'failed'); }
  }
  // 自检结果同步到全局摘要:导出后「关于」页的设备信息里能看到真实状态
  try {
    const states: Record<string, string> = {};
    fontLoadState.forEach((v, k) => { states[k] = v; });
    (window as any).__DFAE_FONTS__ = { states, warnings: lastFontWarnings.slice() };
  } catch { /* ignore */ }
  return report;
}

/* ---------- Canvas 渲染器文字兜底 ----------
 * lottie-web 的 Canvas 文字渲染依赖字体轮廓数据(chars);本动画的 JSON 只内嵌了
 * TTF 字体文件(fPath)而没有 chars,导致 Font.getCharData 抛异常、整帧绘制被中断
 * (画布空白)。这里把 Canvas 文字元素的 renderInnerContent 换成原生 fillText 绘制:
 * 保留 lottie 的逐字母动画(位置/透明度/颜色/描边),字形交给浏览器文本引擎。
 * 通过包装 buildItem 递归覆盖预合成内部的文字层。
 */
/* Canvas 字号赋值失败只提醒一次:每帧几十次刷屏没有意义,而且这是"内核行为"级别的提示。 */
let canvasFontWarned = false;

/* 用原生 Canvas 文字绘制替换 lottie 的 Canvas 文字渲染。
 * 为什么必须换:Canvas 渲染器的文字依赖 JSON 里的 chars 字形轮廓,而本项目的数据没有携带,
 * lottie 会在 Font.getCharData 处抛异常并中断整个 renderFrame(表现是画布整块空白)。
 * 替换后保留 lottie 的逐字母动画(位置矩阵 / 透明度 / 颜色 / 描边),只把「画字形」交给浏览器文本引擎。
 * 注意:必须自己把 renderer.contextData(appliedFillStyle 等)与原生 ctx 的状态一起同步,
 * 否则 lottie 的状态缓存与实际 ctx 不一致,后续元素会沿用错误的填充/描边。 */
function patchCanvasTextElement(el: any) {
  const buildRgba = (c: number[] | undefined): string =>
    !c ? 'rgba(0,0,0,0)' : 'rgb(' + Math.round(c[0] * 255) + ',' + Math.round(c[1] * 255) + ',' + Math.round(c[2] * 255) + ')';

  /* 两条绘制路径:doc.l 存在(有逐字母数据)→ 逐字母绘制;否则(如 singleShape)整段逐行绘制。
   * doc 是 lottie 的文字属性当前值:finalSize 单位 px(已含缩放,不要再乘 globalData 的缩放),
   * tr 是字距(AE tracking,单位 1/1000 em),j 是对齐(0=左 / 1=右 / 2=居中)。 */
  el.renderInnerContent = function (this: any) {
    const ctx = this.canvasContext;
    const renderer = this.globalData.renderer;
    const cd = renderer.contextData;
    const doc = this.textProperty.currentData;
    const hasFill = !!doc.fc;
    const hasStroke = !!doc.sc;
    const fontData = this.globalData.fontManager.getFontByName(doc.f);
    const family = (fontData && fontData.fFamily) || doc.f || 'sans-serif';

    // 与原实现一致的描边端帽/拐角状态(同步到原生 ctx,代理状态一并更新)
    renderer.ctxLineCap('butt');
    renderer.ctxLineJoin('miter');
    renderer.ctxMiterLimit(4);
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'miter';
    ctx.miterLimit = 4;
    if (cd) {
      cd.appliedLineCap = 'butt';
      cd.appliedLineJoin = 'miter';
      cd.appliedMiterLimit = 4;
    }
    /* finalSize 已是最终像素字号;family 取 JSON 声明的 fFamily,查不到就退回 doc.f 或 sans-serif。
     * 族名统一由 quoteFontFamily 加引号:带空格的族名在部分内核上会让整句 ctx.font 被判非法。
     * 赋值之后**必须读回校验**:老内核(实测 Android WebView 99 一类)会把整句 font 静默判非法,
     * 赋值被忽略、沿用上一次的字体与字号 —— 画面里"只有文字变大/变样"就是这么来的。
     * 读回值里的 px 数与 finalSize 不一致就再换一次写法,并记一条日志,别让它无声发生。 */
    const wantPx = Number(doc.finalSize) || 0;
    ctx.font = wantPx + 'px ' + quoteFontFamily(family);
    const gotPx = parseFloat((String(ctx.font).match(/([0-9.]+)px/) || [])[1] || '');
    if (!(Math.abs(gotPx - wantPx) < 0.5)) {
      ctx.font = wantPx + 'px "' + String(family).replace(/"/g, '\\"') + '"';
      if (!canvasFontWarned) {
        canvasFontWarned = true;
        renderLogAppend('FONT', 'Canvas 字号赋值被内核忽略,已改用加引号族名(family=' + String(family) + ')', 'warn');
      }
    }

    const letters = Array.isArray(doc.l) ? doc.l : null;
    const renderedLetters = letters
      ? ((!this.data.singleShape && this.textAnimator.getMeasures(doc, this.lettersChangedFlag)),
        this.textAnimator.renderedLetters || [])
      : [];
    const canPerLetter = !!(letters && renderedLetters.length > 0);
    /* 是否需要我们「自己重算」逐字母 advance:只有当 lottie 拿不到字形数据时才需要。
     * JSON 内嵌了 chars 的动画(地图标题动画 chars=5、任务弹窗动画 chars=13)lottie 会按
     * 字形轮廓算出正确的 letters[i].l(l 即该字的前进宽度),此时 renderedLetters 的 p[12]
     * 已经是正确间距;再补偿一次等于把字距翻倍 —— 表现为文字被撑到画布外(地图标题动画
     * 实测:文字宽度由 347 → 约 694 合成单位,盖过底框并被画布裁掉)。
     * 反之 chars 为空的动画(撤离/位置暴露/核电站)l 恒为 0,p[12] 只剩 tracking,必须补偿。
     * 同一条文字里 l 要么全有要么全无,所以判定放在循环外即可。 */
    const advanceMissing = !!letters && letters.some((lt: any) => !lt.n && !lt.l);
    if (canPerLetter) {
      // 逐字母绘制:复用 lottie 文字动画器的逐字母矩阵/透明度/颜色。
      // 注意:字形数据缺失时 lottie 计算的逐字母 advance(letters[i].l)为 0,
      // renderedLetters 的 x 偏移只剩 tracking,导致字形全部重叠。
      // 这里用真实字体的 measureText 重算每字母位置,修正 rl.p 的 tx;
      // 修正量 = 正确布局 - lottie 的(错误)布局,因此动画器偏移得以保留。
      // tracking 换算:AE 的 tr 单位是 1/1000 em,乘字号得到像素间距
      const tracking = (doc.tr || 0) * 0.001 * doc.finalSize;
      const widths: number[] = new Array(letters.length).fill(0);
      const lineW: Record<number, number> = {};
      const lineWBroken: Record<number, number> = {};
      for (let i = 0; i < letters.length; i++) {
        if (letters[i].n) continue;
        const ch = doc.finalText ? doc.finalText[i] : undefined;
        if (ch === undefined) continue;
        const w = ctx.measureText(ch).width;
        widths[i] = w;
        const ln = letters[i].line;
        lineW[ln] = (lineW[ln] || 0) + w + tracking;
        lineWBroken[ln] = (lineWBroken[ln] || 0) + tracking;
      }
      // AE 对齐方式 j:0=左(不偏移)、1=右(整行左移一个行宽)、2=居中(左移半个行宽)
      const justifyX = (ln: number) => (doc.j === 1 ? -lineW[ln] : doc.j === 2 ? -lineW[ln] / 2 : 0);
      const justifyXBroken = (ln: number) => (doc.j === 1 ? -lineWBroken[ln] : doc.j === 2 ? -lineWBroken[ln] / 2 : 0);

      let lastFill: string | null = null;
      let lastStroke: string | null = null;
      let lastStrokeW: number | null = null;
      let xPos = 0;
      let xPosBroken = 0;
      for (let i = 0; i < letters.length; i++) {
        if (letters[i].n) {
          xPos = 0;
          xPosBroken = 0;
          continue; // 换行标记
        }
        const ch = doc.finalText ? doc.finalText[i] : undefined;
        if (ch === undefined) continue;
        const rl = renderedLetters[i];
        if (!rl) continue;
        const ln = letters[i].line;
        const dx = advanceMissing ? (xPos + justifyX(ln) - (xPosBroken + justifyXBroken(ln))) : 0;
        renderer.save();
        // rl.p 是 16 元素变换矩阵(列主序),p[12]/p[13] 是平移分量;复制一份再改,避免污染 lottie 缓存的矩阵
        const p = Array.from(rl.p || []);
        p[12] = ((rl.p && rl.p[12]) || 0) + dx;
        renderer.ctxTransform(p);
        renderer.ctxOpacity(rl.o);
        if (hasFill) {
          const fc = rl.fc || buildRgba(doc.fc);
          if (lastFill !== fc) {
            lastFill = fc;
            renderer.ctxFillStyle(fc);
            ctx.fillStyle = fc;
            if (cd) cd.appliedFillStyle = fc;
          }
          ctx.fillText(ch, 0, 0);
        }
        if (hasStroke) {
          const sc = rl.sc || buildRgba(doc.sc);
          const sw = rl.sw || doc.sw || 1;
          if (lastStroke !== sc) {
            lastStroke = sc;
            renderer.ctxStrokeStyle(sc);
            ctx.strokeStyle = sc;
            if (cd) cd.appliedStrokeStyle = sc;
          }
          if (lastStrokeW !== sw) {
            lastStrokeW = sw;
            renderer.ctxLineWidth(sw);
            ctx.lineWidth = sw;
            if (cd) cd.appliedLineWidth = sw;
          }
          ctx.strokeText(ch, 0, 0);
        }
        renderer.restore();
        xPos += widths[i] + tracking;
        xPosBroken += tracking;
      }
    } else {
      // 无逐字母数据(如 singleShape):整段文本逐行绘制
      const text = String(doc.t ?? doc.finalText ?? '');
      // Bodymovin 用 \r 作换行符(不是 \n),按它切行才能与 AE 里的行结构一致
      const lines = text.split('\r');
      // 行距优先用数据里的 yOffset;缺省按 1.2 倍字号估算(常见默认行高)
      const lh = doc.yOffset || doc.finalSize * 1.2;
      let align: CanvasTextAlign = 'left';
      if (doc.j === 1) align = 'right';
      else if (doc.j === 2) align = 'center';
      renderer.save();
      ctx.textAlign = align;
      if (hasFill) {
        const fill = buildRgba(doc.fc);
        renderer.ctxFillStyle(fill);
        ctx.fillStyle = fill;
        if (cd) cd.appliedFillStyle = fill;
      }
      if (hasStroke) {
        const stroke = buildRgba(doc.sc);
        const sw = doc.sw || 1;
        renderer.ctxStrokeStyle(stroke);
        ctx.strokeStyle = stroke;
        if (cd) cd.appliedStrokeStyle = stroke;
        renderer.ctxLineWidth(sw);
        ctx.lineWidth = sw;
        if (cd) cd.appliedLineWidth = sw;
      }
      for (let li = 0; li < lines.length; li++) {
        const y = li * lh;
        if (hasFill) ctx.fillText(lines[li], 0, y);
        if (hasStroke) ctx.strokeText(lines[li], 0, y);
      }
      ctx.textAlign = 'left';
      renderer.restore();
    }
  };
}

/* 给 Canvas 渲染器树补丁:文字兜底 + 图片序列 + 投影效果,两个入口缺一不可:
 *  • 遍历当前已构建的 elements —— loadAnimation 可能已经同步建好了元素;
 *  • 包装 renderer.buildItem —— 元素是懒构建的,首次渲染才创建,只能靠包装覆盖后来出现的元素。
 * ty===0 的预合成递归下钻;__lottieFallbackPatched 标记保证每个元素只补一次。
 * exportMode 会透传给序列层的 canvas 补丁:导出走「导出专用图片」而不是预览双缓冲。 */
function patchCanvasRendererTree(renderer: any, exportMode = false) {
  // loadAnimation 可能已同步构建元素,patch 需要对已构建元素立即生效
  for (const el of renderer.elements ?? []) {
    if (el && el.data && !el.__lottieFallbackPatched) {
      el.__lottieFallbackPatched = true;
      // 图层类型 ty:0=预合成、1=实心、2=图片、3=空对象、4=形状、5=文字;这里只处理 5 / 2 / 0
      if (el.data.ty === 5) patchCanvasTextElement(el);
      else if (el.data.ty === 2 && seqEntryByInd.get(el.data.ind)) {
        el.__seqUseExport = exportMode;
        patchSeqCanvasElement(el, seqEntryByInd.get(el.data.ind) as SeqEntry);
      } else if (el.data.ty === 0 && typeof el.buildItem === 'function') {
        patchCanvasRendererTree(el, exportMode); // 预合成内
      }
      if (getDropShadow(el.data)) patchCanvasDropShadow(el);
    }
  }
  const origBuild = renderer.buildItem.bind(renderer);
  renderer.buildItem = function (this: any, pos: number) {
    origBuild(pos);
    const el = this.elements[pos];
    if (!el || el.__lottieFallbackPatched) return;
    el.__lottieFallbackPatched = true;
    if (el.data && el.data.ty === 5) {
      patchCanvasTextElement(el);
    } else if (el.data && el.data.ty === 2 && seqEntryByInd.get(el.data.ind)) {
      el.__seqUseExport = exportMode;
      patchSeqCanvasElement(el, seqEntryByInd.get(el.data.ind) as SeqEntry);
    } else if (el.data && el.data.ty === 0 && typeof el.buildItem === 'function') {
      // 注意:预合成内层递归没有透传 exportMode(取默认 false),嵌套的序列层按预览路径处理
      patchCanvasRendererTree(el); // 预合成内的文字层
    }
    if (el.data && getDropShadow(el.data)) patchCanvasDropShadow(el);
  };
}

/* ---------- 图片序列支持 ----------
 * 动画 JSON 中带 ks.src 关键帧的图片图层为"图像序列"层(如 ccreptile):
 * lottie-web 不原生支持逐帧切换 asset,这里在渲染管线中驱动:
 * - canvas 渲染器:绘制前把元素的 img 切换为当前帧图片(双缓冲预加载);
 * - SVG 渲染器:逐帧切换 <image> 的 href(浏览器图片缓存保证即时显示);
 * - 导出:在渲染帧前 await 解码,保证帧内容完整。 */
/* urls 是按帧号稠密排列的数组(索引 = 帧号),没有关键帧的帧位填空串;
 * seqFrameUrl 遇到空串会回退到第 0 帧,所以序列首帧应当始终存在。 */
type SeqEntry = { ind: number; nm: string; urls: string[] };
let seqEntries: SeqEntry[] = [];
const seqEntryByInd = new Map<number, SeqEntry>();
const seqExportImages = new Map<number, HTMLImageElement>(); // 序列图层 ind → 导出专用图片

/* 从动画 JSON 里挑出「图像序列」层并建索引,供渲染期逐帧取图。
 * 识别条件:ty===2(图片层)且 ks.src 是长度 ≥2 的关键帧数组(只有一帧不算序列)。
 * 关键帧的 s 里放的是 asset id,要用它在 data.assets 里查到真正的 p(图片 URL),
 * 再按 round(kf.t)(帧号取整)填进帧号索引数组 urls。
 * 只扫描顶层 data.layers —— 现有数据的序列层都在顶层。 */
function setupImageSequence(data: any) {
  seqEntries = [];
  seqEntryByInd.clear();
  seqExportImages.clear();
  if (!data) return;
  for (const l of data.layers ?? []) {
    const src = l.ty === 2 && l.ks && l.ks.src;
    if (!src || !Array.isArray(src.k) || src.k.length < 2) continue;
    const byFrame = new Map<number, string>();
    for (const kf of src.k as any[]) {
      const id = Array.isArray(kf.s) ? kf.s[0] : kf.s;
      const a = (data.assets ?? []).find((x: any) => x.id === id);
      if (a && typeof a.p === 'string') byFrame.set(Math.round(kf.t), a.p);
    }
    if (byFrame.size < 2) continue;
    const maxF = Math.max(...byFrame.keys());
    const urls = new Array(maxF + 1).fill('');
    for (const [f, u] of byFrame) urls[f] = u;
    const entry: SeqEntry = { ind: l.ind, nm: String(l.nm ?? ''), urls };
    seqEntries.push(entry);
    seqEntryByInd.set(l.ind, entry);
    seqExportImages.set(l.ind, new Image());
  }
}

/* 取某帧对应的图片 URL:帧号四舍五入后夹到 [0, len-1](负帧与越界都用边界帧),
 * 该帧位是空串时退回第 0 帧,保证永远返回一个可用 URL。 */
function seqFrameUrl(entry: SeqEntry | undefined, frame: number): string {
  if (!entry || entry.urls.length === 0) return '';
  const f = Math.max(0, Math.min(entry.urls.length - 1, Math.round(frame)));
  return entry.urls[f] || entry.urls[0] || '';
}

/* 可靠的当前全局帧号:canvas 渲染器的 globalData.frameNum 可能因
 * animationItem._isFirstFrame 缺失而为 NaN,改用渲染器的 renderedFrame */
function seqCurrentFrame(globalData: any): number {
  const r = globalData && globalData.renderer;
  let v = r && typeof r.renderedFrame === 'number' ? r.renderedFrame : 0;
  if (typeof v !== 'number' || !isFinite(v)) v = globalData && typeof globalData.frameNum === 'number' && isFinite(globalData.frameNum) ? globalData.frameNum : 0;
  return v;
}

/* canvas 元素:在 prepareFrame(每帧无条件调用)中切换图片,不依赖渲染器 _mdf;
 * 当前槽绘制,另一槽预载下一帧。导出模式(__seqUseExport)只挂导出专用图片。
 * 关键:lottie 的 renderFrame 仅在 globalData._mdf 为真时才真正重绘元素——
 * 静态层(变换/透明度不变)画过一次后永不重绘,序列换图不会生效(画面冻结=残影),
 * 所以换图后必须强制 this._mdf / globalData._mdf。 */
function patchSeqCanvasElement(el: any, entry: SeqEntry) {
  // 每条序列各自持有双缓冲图片(一个动画里可以有多条序列),缓冲挂在元素上互不干扰
  if (!el.__seqA) {
    el.__seqA = new Image();
    el.__seqB = new Image();
  }
  const origPrepare = el.prepareFrame ? el.prepareFrame.bind(el) : null;
  if (origPrepare) {
    el.prepareFrame = function (this: any, num: number) {
      let changed = false;
      if (this.__seqUseExport) {
        const exp = seqExportImages.get(this.data?.ind);
        if (exp && this.img !== exp) this.img = exp;
        changed = true; // 导出模式:导出图片内容每帧在变,必须每帧强制重绘
      } else {
        const f = typeof num === 'number' && isFinite(num) ? num : seqCurrentFrame(this.globalData);
        const url = seqFrameUrl(entry, f);
        if (url && this.__seqA && this.__seqB) {
          const mySlot = this.__seqSlot === 1 ? this.__seqB : this.__seqA;
          const other = mySlot === this.__seqA ? this.__seqB : this.__seqA;
          if (mySlot.src !== url) mySlot.src = url;
          if (this.img !== mySlot) { this.img = mySlot; changed = true; }
          const nextUrl = seqFrameUrl(entry, f + 1);
          if (nextUrl && other.src !== nextUrl) other.src = nextUrl;
          this.__seqSlot = this.__seqSlot === 1 ? 0 : 1;
          // 图片是异步解码的:解码完成的这一刻再补渲一次当前帧,避免换成还没解码完的图时画到空白
          mySlot.onload = () => {
            const anim = (window as any).__anim;
            if (anim && anim.isLoaded && anim.renderer) {
              /* renderer.renderFrame 收的是**绝对帧**(lottie 内部会传 currentFrame + firstFrame),
               * 而 anim.currentFrame 是相对帧;ip>0 的动画这里要补回 firstFrame,否则补渲会偏到别的帧。
               * 现有素材 ip 都是 0(且带序列图的动画本就没有 ip>0 的),属于预防性修正。 */
              try { (anim.renderer as any).renderFrame(anim.currentFrame + (anim.firstFrame ?? 0), true); } catch { /* ignore */ }
            }
          };
        }
      }
      const r = origPrepare(num);
      // 换图后强制重绘:lottie 只在 globalData._mdf 时调用元素 renderFrame
      if (changed) {
        this._mdf = true;
        if (this.globalData) this.globalData._mdf = true;
      }
      return r;
    };
  }
  // 兜底:绘制前再次确保图片正确(覆盖 prepareFrame 不可用的路径);绘制时套用序列调色滤镜
  const orig = el.renderInnerContent.bind(el);
  el.renderInnerContent = function (this: any) {
    if (this.__seqUseExport) {
      const exp = seqExportImages.get(this.data?.ind);
      if (exp && this.img !== exp) this.img = exp;
      return withSeqTint(this, orig);
    }
    const f = seqCurrentFrame(this.globalData);
    const url = seqFrameUrl(entry, f);
    if (url && this.__seqA && this.__seqB) {
      const mySlot = this.__seqSlot === 1 ? this.__seqB : this.__seqA;
      if (mySlot.src !== url) mySlot.src = url;
      if (this.img !== mySlot) this.img = mySlot;
    }
    return withSeqTint(this, orig);
  };
}

/* SVG 元素:在 prepareFrame(每帧无条件调用,不依赖渲染器 _mdf)中切换 <image> 的 href */
function patchSeqSvgElement(el: any, entry: SeqEntry) {
  const origPrepare = el.prepareFrame ? el.prepareFrame.bind(el) : null;
  if (!origPrepare) return;
  el.prepareFrame = function (this: any, num: number) {
    const imgEl = this.innerElem || this.imageElem;
    if (imgEl) {
      const f = typeof num === 'number' && isFinite(num) ? num : seqCurrentFrame(this.globalData);
      const url = seqFrameUrl(entry, f);
      const NS = 'http://www.w3.org/1999/xlink';
      if (url && imgEl.getAttributeNS(NS, 'href') !== url) {
        imgEl.setAttributeNS(NS, 'href', url);
        // 预加载下一帧(利用浏览器图片缓存,让 SVG 换图即时显示)
        const nextUrl = seqFrameUrl(entry, f + 1);
        if (nextUrl) {
          if (!this.__seqPre) this.__seqPre = new Image();
          if (this.__seqPre.src !== nextUrl) this.__seqPre.src = nextUrl;
        }
      }
    }
    // 序列调色:给图层 <g> 挂 CSS filter(SVG 元素无法用 canvas 的 ctx.filter)
    applySeqTintToSvg(this);
    return origPrepare(num);
  };
}

/* SVG 渲染器树 patch(图片序列层 + 投影效果) */
function patchSvgRendererTree(renderer: any) {
  // 与 patchCanvasRendererTree 同构:__seqTreePatched 幂等标记 + 包装 buildItem 覆盖懒构建的元素
  if (renderer.__seqTreePatched) return;
  renderer.__seqTreePatched = true;
  // 移除根 <g> 上 Lottie 默认应用的固定尺寸 clipPath(1920×1080),并允许 SVG 溢出,
  // 避免底框随文字变宽后两侧竖条超出合成边界被裁剪(缩放画布时仍可见完整竖条)
  if (renderer.svgElement) {
    const rootG = renderer.layerElement;
    if (rootG && rootG.removeAttribute) rootG.removeAttribute('clip-path');
    renderer.svgElement.style.overflow = 'visible';
    renderer.svgElement.setAttribute('overflow', 'visible');
  }
  // 已构建元素立即应用
  for (const el of renderer.elements ?? []) {
    if (el && el.data && !el.__seqElPatched) {
      el.__seqElPatched = true;
      const seqEntry = el.data.ty === 2 ? seqEntryByInd.get(el.data.ind) : undefined;
      if (seqEntry) patchSeqSvgElement(el, seqEntry);
      else if (el.data.ty === 0 && typeof el.buildItem === 'function') patchSvgRendererTree(el);
      applySeqTintToSvg(el); // 预合成宿主(黑潮爆破的逐帧序列)也要挂调色滤镜
      /* AE 效果补丁:把「投影」写进 style.filter(覆盖 lottie 自带的那条 filter 属性)。
       * 不能只按"有没有投影"来调 —— 只有「填充」没有投影的图层(黑潮爆破的 HUD 底条与提示条)
       * 会因此被整段跳过,表现为"改了颜色画面没反应"(填充走位图烘焙,这里只做清理/占位)。 */
      if (getDropShadow(el.data) || getFillEffect(el.data)) patchSvgDropShadow(el);
    }
  }
  const origBuild = renderer.buildItem.bind(renderer);
  renderer.buildItem = function (this: any, pos: number) {
    origBuild(pos);
    const el = this.elements[pos];
    if (!el || el.__seqElPatched) return;
    el.__seqElPatched = true;
    const seqEntry = el.data && el.data.ty === 2 ? seqEntryByInd.get(el.data.ind) : undefined;
    if (seqEntry) {
      patchSeqSvgElement(el, seqEntry);
    } else if (el.data && el.data.ty === 0 && typeof el.buildItem === 'function') {
      patchSvgRendererTree(el); // 预合成内
    }
    if (el) applySeqTintToSvg(el); // 预合成宿主(黑潮爆破的逐帧序列)也要挂调色滤镜
    if (el.data && (getDropShadow(el.data) || getFillEffect(el.data))) patchSvgDropShadow(el);
  };
}

/* 导出前确保第 n 帧的序列图片已解码(每条序列各自的导出专用图片,与预览隔离) */
/* 每张序列图的解码等待上限:超时先放行(见 ensureSeqDecoded 注释) */
const SEQ_DECODE_TIMEOUT_MS = 4000;

/* 逐帧导出前调用:把第 n 帧的序列图片挂到导出专用 <img> 上并等它解码完成。
 * 已经 complete 的图不再 await(decode() 虽会立即返回,但少一次 Promise 开销);
 * decode() 失败(图 404 / 解码报错)被吞掉 —— 少一帧总好过中断整段导出。
 * decode() **悬空**(既不 resolve 也不 reject)同样要防:手机上图片解码队列被占满时会出现,
 * 没有超时就会让导出永远停在第 0 帧(界面停在「正在初始化渲染器」)。 */
async function ensureSeqDecoded(n: number) {
  if (seqEntries.length === 0) return;
  /* 逐帧序列图的 decode 发生在 renderFrame 之前:把这段墙钟耗时记进账,
   * 下一帧的渲染器日志行会把它显示成 S(序列图)的毫秒数。 */
  const __seqT0 = performance.now();
  await Promise.all(
    seqEntries.map(async (entry) => {
      const img = seqExportImages.get(entry.ind);
      const url = seqFrameUrl(entry, n);
      if (!img || !url) return;
      /* img.src 读出来是解析后的绝对地址,而 url 是打包出来的相对路径,直接比永远不相等 ——
       * 那会让每帧都重新赋一次 src 并重复 decode()。用「上次实际赋过的 url」记账。 */
      if ((img as any).__seqUrl !== url) {
        (img as any).__seqUrl = url;
        img.src = url;
        if (!img.complete) await raceTimeout(img.decode().catch(() => null), SEQ_DECODE_TIMEOUT_MS);
      }
    })
  );
  renderLogPendingSeqMs += performance.now() - __seqT0;
}

/* ---------- 叠加序列调色 ----------
 * 两条叠加序列(99999 / 百叶窗)是同色调纹理,画面信息几乎全在 alpha 上,所以「改颜色」用
 * feColorMatrix 把 RGB 换成目标色、保留源 alpha(colorize):目标色取源色时与原图一致,
 * 换色也不丢纹理。同一个 <filter> 同时服务两条渲染路径:
 *   • SVG 渲染器:图层 <g> 的 CSS filter = url(#id);
 *   • Canvas 渲染器:绘制前 ctx.filter = url(#id)(视频导出走同一条 canvas 路径)。
 * 因此改色是即时的:不需要把 359×2 张 PNG 逐帧重新编码着色(那样拖动取色器会卡死)。
 * filter 宿主放在 document.body 的隐藏 <svg> 里:切渲染器、重建动画、导出期间都不会丢。 */
/* 调色按「动画 + 图层 ind」记录:不同动画的序列图层 ind 可能相同,不能只按 ind 存 */
const seqTints = new Map<string, string>(); // '动画key:ind' → 目标色 #rrggbb
let seqTintSvg: SVGSVGElement | null = null;

function seqTintKey(name: string): string {
  return currentAnimKey + ':' + name;
}

/* 叠加序列名单:这些序列默认就挂着调色滤镜(出厂色 #d82f28),而不是「未调色 = 不挂滤镜」。
 * 判定用函数而不是模块级常量:BLINDS_SEQUENCES 在文件后面的「载入来源」区声明。 */
function isBlindsSequenceName(nm: string | undefined): boolean {
  return !!nm && BLINDS_SEQUENCES.some((s) => s.name === nm);
}

/* ---------- 位图图层的调色(黑潮爆破默认弹窗的「图片图层」) ----------
 * 与核电站功率的叠加序列不同:那里的图层是逐帧换图(ks.src),调色只能挂滤镜;
 * 这里要调的是一张**静态位图资源**(提示条 / 图标 / HUD 底条 / 遮罩源 / 两张整幅图),所以走的是
 * 「把资源换成着色后的 data URI」——也就是站点原本给「百叶窗.png」用的那条通路。
 *
 * 三个必须处理的点:
 *  ① **要能调回原样**:着色是"从原始位图重新着色",所以原始地址必须先存下来。动画自带的资源原本是
 *     /animations/animation_6/images/xxx.png 这种打包地址,直接存下来即可;一旦被着过色,
 *     资源 p 就变成了 data:image/png;base64... —— 所以用 blastTintHex/isBlastTintedUri 判定"当前是不是
 *     着色结果",只在还没着色时记住原地址,避免把着色结果当原图(re-reset 就回不去了)。
 *  ② **着色后必须刷新缓存**:站点按地址缓存解码结果(imageTintCaches),不清一遍的话重建时会拿旧图,
 *     表现为"拖了颜色但画面不变"(见 invalidateBitmapCaches)。
 *  ③ **着色用乘色法**(目标色 × 源像素亮度),而不是站点原有的"保留亮度换色相饱和度":这些 UI 素材是
 *     纯灰度的(实测 100% 灰度像素、平均饱和度 0),"保留饱和度"的算法对灰色等于什么都不做 ——
 *     拖了颜色画面纹丝不动。乘色法则天然适配"白描边 + 半透明底"的 UI 图:白描边保持色相、
 *     灰底被染成所选颜色、暗部仍是暗部。
 *
 * 逐帧序列(696 帧)走的是另一条路:按图层 ind 记色,套 SVG 滤镜(与核电站的叠加序列同一套机制),
 * 不逐帧重编码 —— 见 seqTint* 那几个函数。 */
/* 清掉按「图片地址」缓存的解码结果:资源换成着色后的 data URI 之后,不清就会命中旧图,
 * 表现为"拖了颜色但重建出来的画面没变"。着色用的原始位图缓存也一并清,保证下次仍从原图重算。 */
function invalidateBitmapCaches(asset: any, originalUri: string) {
  if (typeof asset?.p === 'string') imageTintCaches.delete(asset.p);
  imageTintCaches.delete(originalUri);
}
const blastOriginalImageUri = new Map<string, string>(); // '动画key:refId' → 原始资源地址
const blastFillOriginalColor = new Map<string, number[]>(); // '动画key:refId' → 原始「填充」色(fc 数组),用于重置
const blastTintHex = new Map<string, string>(); // '动画key:refId' → 用户选定的颜色
/** 当前资源是不是本站着色产物(着色后 p 一定是 data:image/...) */
function isBlastTintedUri(p: unknown): boolean {
  return typeof p === 'string' && p.indexOf('data:image/') === 0;
}
function blastTintKey(refId: string): string {
  return currentAnimKey + ':' + refId;
}

/* 首领入侵/曼德尔砖标题动画的立绘调色(与黑潮爆破的位图同一条路子:从原始图重新着色成 data URI)。
 * 键同样用 '动画key:refId',一键重置时按前缀一起清(见 dropAnimDataCache)。
 *   • mandelbrickOriginalUri —— 未着色时的资源地址:动画自带的打包地址,或用户上传的 data URI;
 *   • mandelbrickTintHex —— 用户选定的颜色,侧栏取色器回填与切动画后恢复都靠它;
 *   • mandelbrickTintedUri —— 最近一次着色结果。切走再切回时 applyIconsToData 会把资源写回
 *     「图标原地址」,这里若「图标没换、颜色没变」就直接把这份结果写回去,颜色不会凭空消失。 */
const mandelbrickOriginalUri = new Map<string, string>(); // '动画key:refId' → 未着色的原始地址
const mandelbrickTintHex = new Map<string, string>(); // '动画key:refId' → 用户选定的颜色
const mandelbrickTintedUri = new Map<string, { original: string; hex: string; uri: string }>();
/* 「不叠色」的约定色 = 纯白。取色器没调过色时显示的就是它(见 renderImageList 的 mandHex):
 * 选白色 = 「给我原图标,一个像素都别动」,走恢复原图那条路(见 restoreMandelBrickIcon),
 * 不写任何着色记录 —— 而不是把黑色剪影整片刷成白色(那会把立绘变成白色剪影,看起来像丢了原图)。 */
const MANDEL_ICON_NO_TINT_HEX = '#ffffff';
/* 立绘着色的键:与黑潮爆破同一套键规范('动画key:refId'),一键重置按前缀清空 */
function imageAssetTintKey(refId: string): string {
  return currentAnimKey + ':' + refId;
}
/* 逐帧序列的调色键:用**宿主图层名**(如「箭头 1_[00000-00695].png」)。
 * 为什么不复用 ind:预合成内的图层 ind 会被 normalizePrecompInds 重新编号 —— 实测 comp_1 里的宿主
 * ind 是 100001,但列表里拿到的对象 ind 是 1(与预合成内其它图层撞号),用它当键会串味。
 * 图层名既唯一又稳定,而且它本来就是这条序列的素材名。 */
const SEQ_NAME_PREFIX = 'seqname:';
function seqNameKey(name: string): string {
  return SEQ_NAME_PREFIX + name;
}
function isSeqNameRef(ref: string): boolean {
  return ref.startsWith(SEQ_NAME_PREFIX);
}

/* 该图层当前生效的调色:用户手动设过的色优先,否则叠加序列用出厂色,其余序列图层不调色。
 * 键用**图层名**而不是 ind:预合成内的 ind 会被 normalizePrecompInds 重新编号(实测同一条序列
 * 在不同遍历路径下 ind 是 100001 / 1 两种值),用名字才稳定;名字在这份数据里也是唯一的。 */
function seqTintHexOfLayer(data: any): string | null {
  const nm = typeof data?.nm === 'string' ? data.nm : '';
  if (!nm) return null;
  const explicit = seqTints.get(seqTintKey(nm));
  if (explicit) return explicit;
  return isBlindsSequenceName(nm) ? sequenceDefaultHex(nm) : null;
}

// 滤镜 id 只能含字母数字 / 下划线 / 连字符,把 '动画key:图层名' 里的非法字符统一替换掉
function seqTintFilterId(name: string): string {
  return 'df-seq-tint-' + seqTintKey(name).replace(/[^a-zA-Z0-9_-]+/g, '-');
}

/* 生成 feColorMatrix 的 20 个系数(4×5,行主序):输出 RGB 恒等于目标色、alpha 沿用源图,
 * 即用目标色给源图重新着色(colorize)—— 纹理信息都在 alpha 上,所以换色不丢纹理。 */
function seqTintMatrixValues(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  // 输出 RGB = 常量目标色,alpha 沿用源图 → 纯色化;color-interpolation-filters 用 sRGB,
  // 否则 SVG 默认的 linearRGB 会让取色器选的色与画面对不上
  return '0 0 0 0 ' + r + ' 0 0 0 0 ' + g + ' 0 0 0 0 ' + b + ' 0 0 0 1 0';
}

/* 重建调色滤镜:每个被调色的序列一个 <filter>;未调色的序列不生成 */
function syncSeqTintFilters() {
  const NS = 'http://www.w3.org/2000/svg';
  if (!seqTintSvg) {
    seqTintSvg = document.createElementNS(NS, 'svg');
    seqTintSvg.setAttribute('width', '0');
    seqTintSvg.setAttribute('height', '0');
    seqTintSvg.setAttribute('aria-hidden', 'true');
    seqTintSvg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    document.body.appendChild(seqTintSvg);
  }
  while (seqTintSvg.firstChild) seqTintSvg.removeChild(seqTintSvg.firstChild);
  const defs = document.createElementNS(NS, 'defs');
  // 按当前动画的序列图层生成:即使 seqTints 里没有显式记录,叠加序列也会按出厂色生成滤镜
  /* 每条序列一个 <filter>:只有"有有效颜色"的才生成 —— 叠加序列自带出厂色,黑潮爆破的逐帧序列
   * 出厂不调色(seqTintHexOfLayer 返回空),用户选过色之后才有滤镜。 */
  /* 逐帧序列的宿主图层藏在预合成里(currentData.layers 顶层找不到),所以整棵树找一遍;
   * 它是一条 ty:0 预合成图层,用户选过色之后才有滤镜(未选色 = 画面保持素材原样)。 */
  const seqNames: string[] = [];
  const collectSeqNames = (layers: any[]) => {
    for (const l of layers ?? []) {
      if (l && String(l.refId) === 'sequence_0' && typeof l.nm === 'string' && seqNames.indexOf(l.nm) < 0) seqNames.push(l.nm);
      if (Array.isArray(l?.layers)) collectSeqNames(l.layers);
    }
  };
  collectSeqNames(currentData?.layers);
  for (const a of currentData?.assets ?? []) if (Array.isArray(a.layers)) collectSeqNames(a.layers);
  for (const nm of seqNames) {
    const hex = seqTintHexOfLayer({ nm });
    if (!hex) continue;
    const filter = document.createElementNS(NS, 'filter');
    filter.setAttribute('id', seqTintFilterId(nm));
    filter.setAttribute('x', '-10%');
    filter.setAttribute('y', '-10%');
    filter.setAttribute('width', '120%');
    filter.setAttribute('height', '120%');
    filter.setAttribute('color-interpolation-filters', 'sRGB');
    const m = document.createElementNS(NS, 'feColorMatrix');
    m.setAttribute('type', 'matrix');
    m.setAttribute('values', seqTintMatrixValues(hex));
    filter.appendChild(m);
    defs.appendChild(filter);
  }
  for (const entry of seqEntries) {
    const hex = seqTintHexOfLayer({ nm: entry.nm });
    if (!hex) continue;
    const filter = document.createElementNS(NS, 'filter');
    filter.setAttribute('id', seqTintFilterId(entry.nm));
    filter.setAttribute('x', '-10%');
    filter.setAttribute('y', '-10%');
    filter.setAttribute('width', '120%');
    filter.setAttribute('height', '120%');
    filter.setAttribute('color-interpolation-filters', 'sRGB');
    const m = document.createElementNS(NS, 'feColorMatrix');
    m.setAttribute('type', 'matrix');
    m.setAttribute('values', seqTintMatrixValues(hex));
    filter.appendChild(m);
    defs.appendChild(filter);
  }
  seqTintSvg.appendChild(defs);
}

/* canvas 渲染路径:绘制序列帧时套用调色滤镜 */
function withSeqTint(el: any, draw: () => void) {
  const hex = seqTintHexOfLayer(el?.data);
  const ctx = el?.canvasContext;
  if (!hex || !ctx || typeof ctx.filter !== 'string') return draw();
  const prev = ctx.filter;
  let applied = false;
  try {
    ctx.filter = 'url(#' + seqTintFilterId(String(el.data?.nm ?? '')) + ')';
    applied = true;
  } catch { /* 浏览器不支持时按原色绘制 */ }
  const r = draw();
  if (applied) ctx.filter = prev;
  return r;
}

/* 序列图层对应的"调色键 ind":黑潮爆破的逐帧序列是一条引用 sequence_0 的预合成图层,
 * 它被嵌在「预合成 1」里(宿主 ind 100001),渲染器顶层只有引用 comp_1 的那条图层。
 * 调色按宿主的 ind 记录,但滤镜要挂在**能覆盖整条序列的那个元素**上 —— 也就是引用了同一份
 * 预合成资源的顶层图层。这里统一解析出"用于取色和挂滤镜的那个 ind"。 */
function seqTintTargetInd(el: any): number | null {
  const data = el?.data;
  if (!data || typeof data.ind !== 'number') return null;
  if (String(data.refId) === 'sequence_0') return data.ind; // 宿主自身(若直接出现在顶层)
  if (String(data.refId) === 'comp_1' || String(data.refId) === '99') return data.ind; // 承载序列的预合成
  return null;
}

/* SVG 渲染路径:把调色滤镜挂到图层 <g> 上(该层若带 AE 投影则让位给投影)。
 * 黑潮爆破的逐帧序列是一条**被引用的预合成**(宿主在 comp_1 内,ind 100001),
 * 渲染器顶层只有引用 comp_1 的那条图层 —— 对它挂滤镜就等于覆盖整条序列,
 * 所以这里用 seqTintTargetInd 解析"该元素代表哪条序列",再按宿主的 ind 取色。 */
function applySeqTintToSvg(el: any) {
  if (!el || !el.layerElement || getDropShadow(el.data)) return;
  /* 取色键 = 该元素**承载的那条序列**的名字:
   *  · 元素自身是序列图层(核电站的叠加序列、或宿主直接位于顶层)→ 用它自己的名字;
   *  · 元素是承载序列的预合成(黑潮爆破的「预合成 1」)→ 用其内部宿主图层的名字。 */
  const seqName = seqNameOfElement(el);
  const hex = seqName ? seqTintHexOfLayer({ nm: seqName }) : seqTintHexOfLayer(el.data);
  const want = hex && seqName ? 'url(#' + seqTintFilterId(seqName) + ')' : '';
  if (el.layerElement.style.filter !== want) el.layerElement.style.filter = want;
}
/* 该渲染元素对应的「序列图层名」:自身是序列图层就用自己,是承载序列的预合成就用内部的宿主名 */
function seqNameOfElement(el: any): string | null {
  const nm = typeof el?.data?.nm === 'string' ? el.data.nm : '';
  if (nm && seqTintHexOfLayerNameKnown(nm)) return nm;
  const refId = el?.data ? String(el.data.refId) : '';
  if (refId) {
    const comp = (currentData?.assets ?? []).find((a: any) => String(a.id) === refId);
    const host = (comp?.layers ?? []).find((l: any) => l && String(l.refId) === 'sequence_0');
    if (host && typeof host.nm === 'string') return host.nm;
  }
  return nm || null;
}
/* 该名字是否是一条"已登记调色"的序列(核电站的叠加序列名 / 黑潮爆破的宿主名) */
function seqTintHexOfLayerNameKnown(nm: string): boolean {
  if (seqTints.has(seqTintKey(nm))) return true;
  if (isBlindsSequenceName(nm)) return true;
  return false;
}

/* ---------- DOM 引用 ---------- */
/* 元素查询:放宽到 HTMLElement | SVGElement(播放/暂停等内联 SVG 也要用它取引用) */
const $ = <T extends HTMLElement | SVGElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/* 预览区与播放控制条的常用引用(播放/暂停、循环、速度、时长、帧滑块、渲染器/适配选择) */
const previewStage = $<HTMLDivElement>('stage');
const previewInner = $<HTMLDivElement>('previewInner');
const btnPlay = $<HTMLButtonElement>('btnPlay');
const btnRestart = $<HTMLButtonElement>('btnRestart');
const chkLoop = $<HTMLInputElement>('chkLoop');
const rngSpeed = $<HTMLInputElement>('rngSpeed');
const speedVal = $<HTMLSpanElement>('speedVal');
const rngDuration = $<HTMLInputElement>('rngDuration');
const durationVal = $<HTMLSpanElement>('durationVal');
const timingSection = $<HTMLDivElement>('timingSection');
const chkNextScan = $<HTMLInputElement>('chkNextScan');
const nextScanRow = $<HTMLLabelElement>('nextScanRow');
const nextDurationRow = $<HTMLLabelElement>('nextDurationRow');
const rngNextDuration = $<HTMLInputElement>('rngNextDuration');
const nextDurationVal = $<HTMLSpanElement>('nextDurationVal');
const frameInfo = $<HTMLElement>('frameInfo');
const timeInfo = $<HTMLElement>('timeInfo');
const rngFrame = $<HTMLInputElement>('rngFrame');
/* 状态栏文字写在内层 span 上(见 index.html 与 setStatus):外层只负责错误态配色与微光 */
const statusbarText = $<HTMLSpanElement>('statusbarText');
const selRenderer = $<HTMLSelectElement>('selRenderer');
const selFit = $<HTMLSelectElement>('selFit');
const bgColor = $<HTMLInputElement>('bgColor');
const chkTransparent = $<HTMLInputElement>('chkTransparent');
const infoList = $<HTMLDListElement>('infoList');
/* 侧栏区块跳转(吸顶那一行):结构写在 index.html,选项与滚动跟随见 renderSideNav */
const sidePanelEl = document.querySelector<HTMLElement>('.side-panel');
const sideNav = $<HTMLLabelElement>('sideNav');
const sideNavSelect = $<HTMLSelectElement>('sideNavSelect');
const textList = $<HTMLUListElement>('textList');
const textCount = $<HTMLElement>('textCount');
const shapeList = $<HTMLUListElement>('shapeList');
const shapeCount = $<HTMLElement>('shapeCount');
const imageSection = $<HTMLDivElement>('imageSection');
const imageList = $<HTMLUListElement>('imageList');
const imageCount = $<HTMLElement>('imageCount');

const themeSection = $<HTMLDivElement>('themeSection');
const themeCount = $<HTMLElement>('themeCount');
const themeFill = $<HTMLInputElement>('themeFill');
const themeStroke = $<HTMLInputElement>('themeStroke');
const btnThemeReset = $<HTMLButtonElement>('themeReset');
/* 动画主题色(仅 #009):把「首领入侵/曼德尔砖标题」那套 HUD 的设计红 #FF3D3B 整族换掉 */
const mandelThemeSection = $<HTMLDivElement>('mandelThemeSection');
const mandelThemeCount = $<HTMLElement>('mandelThemeCount');
const mandelThemeColor = $<HTMLInputElement>('mandelThemeColor');
const btnMandelThemeReset = $<HTMLButtonElement>('mandelThemeReset');
/* 「图片图层」底部的调色约定说明:只有 #009 的立绘需要它(纯白 = 原图标,不叠色) */
const imageTintNote = $<HTMLElement>('imageTintNote');

const iconSection = $<HTMLDivElement>('iconSection');
const iconList = $<HTMLUListElement>('iconList');
const iconCount = $<HTMLElement>('iconCount');
const iconFile = $<HTMLInputElement>('iconFile');
const chkIcon = $<HTMLInputElement>('chkIcon');
const iconNudgeRow = $<HTMLDivElement>('iconNudgeRow'); // 居中微调行:仅「显示图标」取消勾选(图标隐藏)后显示
/* 图标大小(所有带图标位的动画):拖动滑杆改图标图层 ks.s,系数相对出厂尺寸 */
const iconScaleSlider = $<HTMLInputElement>('iconScaleSlider');
const iconScaleVal = $<HTMLSpanElement>('iconScaleVal');
const iconToggleRow = $<HTMLLabelElement>('iconToggleRow'); // 「显示图标」开关行:仅位置暴露动画显示
const iconScopeTabs = $<HTMLDivElement>('iconScopeTabs'); // 分段选项卡容器:仅位置暴露动画显示
/* 图标不透明度(仅任务弹窗动画):图标是普通位图图层,直接改图层不透明度 */
const iconOpacityRow = $<HTMLDivElement>('iconOpacityRow');
const iconOpacitySlider = $<HTMLInputElement>('iconOpacitySlider');
const iconOpacityVal = $<HTMLSpanElement>('iconOpacityVal');
/* 「报酬信息」统一开关(仅任务弹窗动画):控制「预期报酬」「数字」与货币图标的显隐 */
const missionRewardSection = $<HTMLDivElement>('missionRewardSection');
const chkMissionReward = $<HTMLInputElement>('chkMissionReward');
/* 音效(全端):自定义上传 / 试听 / 音量。DOM 在 index.html 的 #audioSection,
 * 行为见后面的「音效:上传 / 试听 / 音量」段 */
const audioSection = $<HTMLDivElement>('audioSection');
const audioDrop = $<HTMLDivElement>('audioDrop');
const audioBadge = $<HTMLElement>('audioBadge');
const audioName = $<HTMLElement>('audioName');
const audioMeta = $<HTMLElement>('audioMeta');
const audioCount = $<HTMLElement>('audioCount');
const audioFile = $<HTMLInputElement>('audioFile');
const audioNote = $<HTMLElement>('audioNote');
const btnAudioTry = $<HTMLButtonElement>('btnAudioTry');
const btnAudioReset = $<HTMLButtonElement>('btnAudioReset');
const audioGainRange = $<HTMLInputElement>('audioGainRange');
const audioGainVal = $<HTMLElement>('audioGainVal');

/* 预设(仅大战场弹窗动画):列表来自 animations/animation_7/preset.txt */
const presetSection = $<HTMLDivElement>('presetSection');
const presetToggle = $<HTMLButtonElement>('presetToggle');
const presetBody = $<HTMLDivElement>('presetBody');
const presetList = $<HTMLUListElement>('presetList');
const presetCount = $<HTMLElement>('presetCount');
const presetHint = $<HTMLElement>('presetHint');
/* 图标选择的分段选项卡:位置暴露(主段)/ 二次扫描(第二段)分别自定义图标 */
const iconScopeMain = $<HTMLButtonElement>('iconScopeMain');
const iconScopeNext = $<HTMLButtonElement>('iconScopeNext');
const iconScopeThumbMain = $<HTMLImageElement>('iconScopeThumbMain');
const iconScopeThumbNext = $<HTMLImageElement>('iconScopeThumbNext');
const iconScopeNameMain = $<HTMLElement>('iconScopeNameMain');
const iconScopeNameNext = $<HTMLElement>('iconScopeNameNext');
const iconScopeHint = $<HTMLElement>('iconScopeHint');
const iconFollowRow = $<HTMLLabelElement>('iconFollowRow');
const chkFollowMainIcon = $<HTMLInputElement>('chkFollowMainIcon');
const chkPopup = $<HTMLInputElement>('chkPopup');
const popupLayer = $<HTMLDivElement>('popupLayer');
const popupCount = $<HTMLElement>('popupCount');
const popupTextList = $<HTMLUListElement>('popupTextList');
const popupTextCount = $<HTMLElement>('popupTextCount');
const popupShapeList = $<HTMLUListElement>('popupShapeList');
const popupShapeCount = $<HTMLElement>('popupShapeCount');
const statusbar = $<HTMLElement>('statusbar');

/* ---------- 状态 ---------- */
/* currentData 是「当前正在渲染的那份数据」—— 可能已被二次扫描合并、时长调整、图标替换就地改过,
 * 与 ANIMATIONS[].data() 返回的源数据不是同一个引用;currentName 用于按名字走特殊逻辑
 * (如「位置暴露动画」的默认时长与图标处理)。scrubWasPlaying 记录拖动时间轴之前是否在播放。 */
let anim: AnimationItem | null = null;
let currentData: any = null;
let currentName = '';
let scrubWasPlaying = false;
/* 播放/暂停图标上次同步到的状态:仅用于「变了才写 DOM」,同时便于发现动画状态与图标不一致 */
let transportShownPlaying: boolean | null = null;
let transportShownAnim: AnimationItem | null = null;
// 兜底看门狗定时器 id:全局只注册一个(syncTransportUI 内部已做变化检测,可安全高频调用)
let transportWatchdog: number | null = null;

/* ---------- 桌面端导出落盘 + 下载列表 ----------
 * 这两块合在一处放,因为它们互相依赖:导出落盘负责把文件写进下载目录并登记历史,
 * 下载列表面板负责把那份历史展示出来。都放在文件靠前的位置,后面的导出流程
 * (downloadBlob / exportVideo*) 才能直接引用 —— const/let 在模块顶层是块级作用域,
 * 先在前面声明好过依赖「函数调用发生在声明之后」的隐式顺序。 */

// HTML 转义:所有拼进 innerHTML 的文本(图层名、用户输入)都要过一遍,防止注入与破版
const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/* 最近一次导出的产物。<a download> 在移动端(尤其 iOS)未必真的把文件落到「文件/相册」里,
 * 所以导出完成后还会在浮层上给两个按钮:「保存到手机」(Web Share,可存进相册/发给别人)
 * 与「重新下载」。两者都从这里取字节。桌面端落盘后这里会换成最终文件名。 */
let lastExportBlob: { blob: Blob; filename: string } | null = null;
/* 导出成功后延迟打开下载列表的定时器:让「100% -> 对勾」先播完再弹列表,
 * 否则列表会立刻盖住成功动效(用户点了导出却只看到一张列表)。见 downloadBlob 的桌面分支。 */
let downloadsAfterExportTimer: number | undefined;

/* ---------- 桌面端导出落盘:交给主进程写进下载目录并登记下载历史 ----------
 * 网页版导出是 Blob + <a download>,落在浏览器自己的下载目录里,应用无从统计。
 * 桌面客户端里改成把字节流交给主进程(见 electron/downloads.cjs):
 *   · 文件统一落到**系统「下载」文件夹下的应用子目录**,与清单一起构成「下载列表」;
 *   · 落盘那一刻就登记历史,历史存在用户数据目录 —— 软件删掉 / 搬到别的盘也还在;
 *   · 同名文件由主进程自动加 (1)(2) 后缀,页面拿到的是最终文件名,能如实回显。
 * 用户在「下载列表」里勾上「每次询问保存位置」后,主进程会回 mode:'prompt',这里退回原来的
 * <a download> + 原生「另存为」,一点行为都不少。 */

/** 桌面客户端的下载能力。浏览器里是 undefined,所有桌面分支都据此短路。 */
const desktopDownloads: any = (window as any).dfaeDownloads;
const isDesktopDownloads = !!desktopDownloads && typeof desktopDownloads.save === 'function';

/* IPC 直存的上限。走这条路要把整份视频在内存里复制一遍(blob → ArrayBuffer → IPC → 主进程 Buffer),
 * 体积越大峰值内存越高、也越慢,所以超过这个大小就退回 <a download>:由 Chromium 流式落盘,
 * 主进程的下载管线照样接管保存位置并登记历史,只是文件名不再是「动画名 + 时间戳」。
 * 256 MB 已经覆盖绝大多数 MP4 导出;透明的无压缩 AVI(上 GB)本就走回退那条路。 */
const DESKTOP_INLINE_SAVE_MAX = 256 * 1024 * 1024;

/* 移动端走 base64 单串传输,上限要低一档:编码后体积是原来的 1.34 倍,
 * 而且 WebView 侧与 Rust 侧各要留一份。120MB 已经远超手机上一次能编出来的 MP4;
 * 透明的无压缩 AVI(上 GB)在移动端本来就被内存护栏拦住(见 IS_MOBILE 那段)。 */
const MOBILE_INLINE_SAVE_MAX = 120 * 1024 * 1024;

/* 本次导出的文件名(动画名 + 开始导出的时刻),由 markExportFilename() 在导出开始时定好。
 * 放在模块级而不是层层传参:导出路径有 MP4 / AVI / 兼容录制好几条,逐个加参数改动面太大。
 * 录制那条路要等录完才知道扩展名(mp4 还是 webm),所以是在录制开始时按已定的 MIME 预置的。 */
let pendingExportFilename = '';
function markExportFilename(ext: string) {
  pendingExportFilename = buildExportFilename(ext);
}
/** 本次导出最终要用的文件名:优先用 markExportFilename 预置的那个,否则用调用方给的固定名。 */
function takePendingExportFilename(fallback: string): string {
  const name = pendingExportFilename || fallback;
  pendingExportFilename = '';
  return name;
}

/** 导出文件名:动画名 + 导出时刻,例:撤离动画-20260214-153012.mp4
 * 之所以不用固定的 animation.mp4:反复导出同一个动画时,时间戳让文件名自带「哪一次」的信息,
 * 在资源管理器和下载列表里都能直接分辨,不必逐个打开看。 */
function buildExportFilename(ext: string): string {
  const suffix = String(ext || '').replace(/^\.+/, '') || 'mp4';
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const stampText = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  // 动画名里可能有斜杠 / 冒号等文件名禁区字符,统一去掉(保留中文)
  const label = String(animDef()?.label || 'animation').replace(/[\\/:*?"<>|]/g, '').trim() || 'animation';
  return `${label}-${stampText}.${suffix}`;
}

/** 把 Blob 交给主进程落盘。返回 null 表示「改用普通下载」(用户要求询问保存位置,或文件太大)。 */
async function saveBlobViaDesktop(blob: Blob, filename: string): Promise<{ name: string; path: string } | null> {
  const cap = IS_MOBILE ? MOBILE_INLINE_SAVE_MAX : DESKTOP_INLINE_SAVE_MAX;
  if (blob.size > cap) {
    console.warn('[导出] 文件 ' + fmtSize(blob.size) + ' 超过 IPC 直存上限,改用下载管线落盘');
    return null;
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const res = await desktopDownloads.save(filename, bytes);
  if (!res || res.mode !== 'auto') return null;
  return { name: res.name || filename, path: res.path || '' };
}

/** 重新取一份产物并走桌面端落盘(浮层上的「重新下载」按钮用)。
 * 返回落盘后的真实文件名;返回空串表示已退回普通下载(另存为/超限)。 */
async function saveLastExportViaDesktop(): Promise<string> {
  if (!lastExportBlob) throw new Error('没有可保存的产物');
  /* 文件名直接用产物上记着的那个 —— 它已经带上了主进程分配的 (1)(2) 后缀;
   * 重新生成一个名字只会让「重新下载」在列表里多出一条看似不同的记录。 */
  const res = await saveBlobViaDesktop(lastExportBlob.blob, lastExportBlob.filename);
  if (res) {
    lastExportBlob.filename = res.name;
    refreshDownloadsIfOpen();
    return res.name;
  }
  // 自动保存关着(或体积过大):退回普通下载,由主进程的下载管线落盘并登记历史
  downloadBlob(lastExportBlob.blob, lastExportBlob.filename);
  return '';
}

/* ==================== 下载列表 / 下载历史(桌面客户端) ====================
 *
 * 顶栏的「下载列表」按钮 + #downloadsPanel 浮层。数据全部来自主进程
 * (electron/downloads.cjs),页面这边只做三件事:展示、转发操作、把错误显示成人话。
 *
 * 几个刻意的设计选择:
 *   · 历史存在主进程,页面刷新甚至重装软件都不会丢 —— 这也是「删掉/搬走软件后
 *     历史依然在」的实现方式(清单在用户数据目录,产物在下载文件夹里);
 *   · 浏览器里没有这套能力,整块功能保持隐藏(按钮 hidden 不取消),网页版行为不变;
 *   · 重命名是就地编辑(那一行的文件名变成输入框),不弹第二个对话框 ——
 *     重命名本来就是个「改一下就完事」的动作,弹窗反而把用户从列表里拽出来;
 *   · 每行固定四个操作位(重命名 / 播放 / 定位 / 移除),文件丢了就**置灰而不是删掉**:
 *     列能对齐,用户也看得见"这里本来有什么、为什么现在不能用"。
 *   · 文件被挪走/删掉的记录不隐藏,只压暗并标注「文件已不在原位置」:
 *     「这个动画我在哪天导出过」本身就是有用的信息。
 *
 * ⚠ 样式类名前缀是 dw-(不是 dl-):`.dl-*` 已被「数据加载浮层」占用,
 *   撞名会让工具条静默塌成 0 高(详见 src/style.css 的「下载列表」段注释)。
 */

const btnDownloads = $<HTMLButtonElement>('btnDownloads');
const downloadsPanel = $<HTMLElement>('downloadsPanel');
const downloadsBackdrop = $<HTMLElement>('downloadsBackdrop');
const downloadsSearch = $<HTMLInputElement>('downloadsSearch');
const downloadsSearchClear = $<HTMLButtonElement>('downloadsSearchClear');
const downloadsList = $<HTMLUListElement>('downloadsList');
const downloadsEmpty = $<HTMLElement>('downloadsEmpty');
const downloadsEmptyText = $<HTMLElement>('downloadsEmptyText');
const downloadsEmptyGo = $<HTMLButtonElement>('downloadsEmptyGo');
const downloadsSub = $<HTMLElement>('downloadsSub');
const downloadsBar = $<HTMLElement>('downloadsBar');
const downloadsHint = $<HTMLElement>('downloadsHint');
const downloadsCount = $<HTMLElement>('downloadsCount');

/** 主进程返回的列表快照(list() 的结果)。null = 还没取到过。 */
let downloadsData: any = null;
/** 搜索关键词,空串表示不过滤。 */
let downloadsQuery = '';
/** 正在重命名的条目 id;null = 没有处于编辑态的行。 */
/* 说明:下载列表曾经有"就地重命名"的编辑态,靠一个 downloadsEditing 标记驱动。
 * 改名入口已按需求移除,编辑态整层删掉 —— 少一层状态就少一类"面板重绘时编辑态没跟上"的 bug。 */
/** 取列表的进行中计数:用于在角标上显示"正在刷新",并给重名/重绘请求排序。 */
let downloadsLoading = 0;
/** 列表请求序号:只认最后一次请求的结果,避免慢请求把新数据覆盖回旧的。 */
let downloadsSeq = 0;

const downloadsOpen = () => !downloadsPanel.hidden;
/** 面板打开期间的焦点防线(见 holdFocusInside);关闭时先释放再交还焦点。 */
let releaseDownloadsFocus: (() => void) | null = null;
const isMissingEntry = (e: any) => e.missing === true;
/** 面板开着时才整段重绘;关着时只刷新顶栏角标。 */
function refreshDownloadsIfOpen() {
  void refreshDownloadsCount();
  if (downloadsOpen()) void reloadDownloads();
}
/** 正在取列表:角标进入加载态(不显示假数字)。 */
function markDownloadsLoading(delta: number) {
  downloadsLoading = Math.max(0, downloadsLoading + delta);
  updateDownloadsCount();
}

/** 时间显示:把主进程给的 'YYYY-MM-DD HH:MM:SS' 收敛成 'MM-DD HH:MM'。
 * 年份与今天相同就不显示年份,列表更短;过期记录里的秒也没有意义。 */
function fmtDownloadTime(at: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(at || ''));
  if (!m) return String(at || '');
  const [, y, mo, d, h, mi] = m;
  const sameYear = String(new Date().getFullYear()) === y;
  return (sameYear ? '' : y + '-') + mo + '-' + d + ' ' + h + ':' + mi;
}

/** 条目副标题:体积 · 帧数 · 导出时间(+ 文件丢失时的黄色提示)。 */
function downloadMetaText(e: any): string {
  const parts: string[] = [];
  parts.push(e.size ? fmtSize(e.size) : '体积未知');
  if (e.frames) parts.push(e.frames + ' 帧');
  parts.push(fmtDownloadTime(e.at));
  const text = parts.join(' · ');
  return isMissingEntry(e)
    ? esc(text) + ' · <span class="dw-missing-tag">文件已不在原位置(记录仍保留)</span>'
    : esc(text);
}

/** 一行的操作按钮:纯图标 + title / aria-label。
 * 只有两个动作 —— 定位(文件夹图标)与移除。
 * 这里刻意**不放**"重命名"和"播放":
 *   · 改名在"导出产物"这个场景里几乎用不到(文件名已经是「动画名 + 时间戳」,
 *     要改也是去资源管理器里改),却要占掉两个按钮位与一整套编辑态;
 *   · 播放交给双击文件或右键"打开方式",在列表里塞一个播放键只是在重复资源管理器。
 * 少两个按钮的收益是实打实的:操作列从 4×26px 收到 2×26px,名字能多显示十几个字。 */
function downloadActsHtml(e: any): string {
  const id = esc(e.id);
  const missing = isMissingEntry(e);
  const on = (act: string, icon: string, label: string, title: string) =>
    '<button type="button" data-act="' + act + '" data-id="' + id + '" title="' + esc(title) + '" aria-label="' + esc(label) + '">' + icon + '</button>';
  return on('reveal', ICON_REVEAL, '定位', missing ? '打开它所在的文件夹' : '在资源管理器里选中这个文件')
    + '<button type="button" data-act="remove" data-id="' + id + '" class="is-danger" title="从列表中移除(不删除磁盘上的文件)" aria-label="从列表中移除">' + ICON_TRASH + '</button>';
}

/** 一行记录。名字与格式角标里的内容都过 esc(),路径只放在 title 里(不参与 innerHTML 结构)。 */
function downloadRowHtml(e: any): string {
  const id = esc(e.id);
  const name = esc(e.name);
  const fmt = esc(String(e.format || '').toUpperCase() || '文件');
  const missing = isMissingEntry(e);
  const title = esc(e.path || e.name);
  /* 名字只有展示形态:改名入口已从列表移除,这里也就没有"编辑态"这一层了。 */
  const nameCell = '<div class="dw-name" title="' + title + '">' + name + '</div>';
  return '<li class="dw-row' + (missing ? ' is-missing' : '') + '" data-id="' + id + '">'
    /* 行首 = 文件类型图标 + 格式短标签(两个字符)。
     * 原来的纯文字角标要固定 42px 宽,格式长短不一时列宽会跳;现在图标固定 18px、
     * 文字只作补充(视觉上更"是一份文件"而不是"一行表单")。 */
    + '<span class="dw-type" title="' + esc(fmt) + '">' + iconOfFormat(e.format) + '<b class="dw-fmt">' + fmt + '</b></span>'
    + '<div class="dw-info">' + nameCell
    + '<div class="dw-meta">' + downloadMetaText(e) + '</div></div>'
    + '<div class="dw-acts">' + downloadActsHtml(e) + '</div></li>';
}

function renderDownloadsList() {
  const entries: any[] = (downloadsData && downloadsData.entries) || [];
  const q = downloadsQuery.trim().toLowerCase();
  const shown = q
    ? entries.filter((e) => String(e.name).toLowerCase().includes(q) || String(e.format).toLowerCase().includes(q))
    : entries;
  downloadsList.innerHTML = shown.map(downloadRowHtml).join('');
  const noResult = shown.length === 0;
  downloadsEmpty.hidden = !noResult;
  downloadsEmptyText.textContent = !entries.length
    ? '还没有导出记录:导出一次视频,就会出现在这里'
    : '没有匹配的下载记录';
  // 只有「本来就没记录」时才禁用搜索框,避免用户以为搜索坏了
  downloadsSearch.disabled = !entries.length;
  downloadsSearchClear.hidden = !downloadsQuery;
  downloadsList.hidden = noResult;
}

/* 空状态里的出口:关掉面板,走现有的导航项进编辑器(不新增一套页面切换路径)。 */
if (downloadsEmptyGo) {
  downloadsEmptyGo.addEventListener('click', () => {
    closeDownloads();
    const editorItem = document.querySelector<HTMLElement>('.rail-item[data-page="editor"]');
    if (editorItem) editorItem.click();
  });
}

/** 工具条:自动保存开关在左(它是"设置"),动作按钮在右(它们是"动作")。 */
function renderDownloadsBar() {
  const data = downloadsData || {};
  const dir = String(data.dir || '');
  const missing = Number(data.missing) || 0;
  downloadsBar.innerHTML =
    '<label class="dw-toggle" title="勾选后每次导出都会弹出「另存为」;不勾选则直接保存进下载文件夹">'
    + '<input type="checkbox" id="dlPromptOnSave"' + (data.promptOnSave ? ' checked' : '') + ' /> 每次询问保存位置</label>'
    + '<button type="button" data-bar="open-dir" title="' + esc(dir) + '">打开下载文件夹</button>'
    + (missing > 0
      ? '<button type="button" data-bar="rescan" title="按文件名与体积在附近目录里找一找被挪走的文件">找回文件(' + missing + ')</button>'
      : '');
}

/** 顶部说明:下载目录 + 记录数 + 丢失数(丢失数用黄色标出来,它是"要去处理"的信号)。 */
function renderDownloadsHead() {
  const data = downloadsData || {};
  const entries: any[] = data.entries || [];
  const missing = Number(data.missing) || 0;
  if (!data.dir) { downloadsSub.textContent = ''; return; }
  /* 用 DOM 拼而不是字符串:丢失数要单独染色,而目录名可能含尖括号等字符,
   * 拼 innerHTML 就得再做一次转义。 */
  downloadsSub.textContent = data.dir + ' · 共 ' + entries.length + ' 条记录';
  if (missing) {
    downloadsSub.append('(其中 ');
    const tag = document.createElement('span');
    tag.className = 'dw-missing-tag';
    tag.textContent = missing + ' 个文件已不在原位置';
    downloadsSub.append(tag, ')');
  }
  downloadsSub.title = data.historyFile ? '下载历史文件:' + data.historyFile : '';
  downloadsHint.textContent = '下载历史存在用户数据目录,删除或移动软件后依然可以查看';
}

/** 从主进程取列表并整段重绘(deep=true 时额外做一次搬家搜索,耗时略长)。 */
async function reloadDownloads(deep = false) {
  if (!isDesktopDownloads) return;
  const seq = ++downloadsSeq;
  markDownloadsLoading(1);
  try {
    const data = await desktopDownloads.list(deep);
    /* 只认最后一次请求:连点两次「找回文件」时,先发的慢请求不能把后发的结果盖回去。 */
    if (seq !== downloadsSeq) return;
    downloadsData = data;
    downloadsQuery = downloadsSearch.value;
    renderDownloadsHead();
    renderDownloadsBar();
    renderDownloadsList();
    if (deep) {
      const missing = Number(data.missing) || 0;
      setStatus(missing ? '已重新对账,仍有 ' + missing + ' 个文件没找到' : '已重新对账,所有文件都在');
    }
  } catch (e) {
    if (seq === downloadsSeq) setStatus('读取下载列表失败: ' + ((e as Error).message || e), true);
  } finally {
    markDownloadsLoading(-1);
  }
}

/** 顶栏角标:总数 + "有文件丢失"的黄色警示;正在取列表时不显示陈旧数字。 */
function updateDownloadsCount() {
  const total = downloadsData ? Number(downloadsData.total) || 0 : 0;
  const missing = downloadsData ? Number(downloadsData.missing) || 0 : 0;
  if (downloadsLoading > 0) {
    downloadsCount.hidden = false;
    downloadsCount.textContent = '…';
    downloadsCount.classList.remove('is-warn');
    return;
  }
  downloadsCount.hidden = !total;
  downloadsCount.textContent = total > 99 ? '99+' : String(total);
  downloadsCount.classList.toggle('is-warn', missing > 0);
  downloadsCount.title = missing > 0
    ? '共 ' + total + ' 条导出记录,其中 ' + missing + ' 个文件已不在原位置'
    : '共 ' + total + ' 条导出记录';
}

/** 只在还没取过列表时取一次,用于启动时与关着面板时的角标刷新。 */
async function refreshDownloadsCount() {
  if (!isDesktopDownloads) return;
  if (downloadsData) { updateDownloadsCount(); return; }
  try {
    downloadsData = await desktopDownloads.list(false);
    updateDownloadsCount();
  } catch { /* 主进程未就绪:角标保持隐藏即可 */ }
}

/* ---------- 模态浮层的键盘边界 ----------
 * 画廊 / 下载列表 / 导出进度三个浮层都声明了 aria-modal,但声明不等于真的"模态":
 * 实测在画廊里连按 Tab,第 10 下焦点就跑到浮层后面的顶栏与播放条上了 —— 用户看不见焦点在哪,
 * 还可能在浮层盖着的时候按回车触发别的控件。
 *
 * 为什么用 focusin 防线而不是自己算 Tab 顺序:浮层里的控件一半是原生控件、一半是 Fluent 自定义元素
 * (真正的焦点节点在 shadow DOM 里,querySelectorAll 数不到),自己算 Tab 顺序早晚会算错。
 * 这里只回答一个问题:"焦点跑到浮层外面了吗?" —— 跑了就拉回来。
 */
const MODAL_FOCUSABLE =
  'a[href], button, input, select, textarea, fluent-button, fluent-switch, fluent-toggle-button, [tabindex]:not([tabindex="-1"])';

function modalFocusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE)).filter(
    (el) =>
      !el.hasAttribute('disabled') &&
      !el.hidden &&
      el.getClientRects().length > 0 &&
      el.getAttribute('aria-hidden') !== 'true',
  );
}

/* 返回一个释放函数:关闭浮层时必须先调用它,再交还焦点 ——
 * 顺序反了的话,交还焦点会被防线当成"逃出浮层"又拉回来。 */
function holdFocusInside(root: HTMLElement): () => void {
  let lastInside: HTMLElement | null = null;
  /* 第一道:在 Tab 的默认行为发生之前收住两端。
   * 只有 focusin 防线是不够的 —— 从最后一个控件按 Tab,浏览器的下一步是"浏览器 UI",
   * 焦点会变成 body 而不是某个元素,根本不会有 focusin 事件可拦(实测 30 次 Tab 里漏 2 次)。 */
  const wrapTab = (ev: KeyboardEvent) => {
    if (ev.key !== 'Tab' || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const list = modalFocusables(root);
    if (!list.length) return;
    const first = list[0];
    const last = list[list.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (ev.shiftKey) {
      if (active === first || !active || !root.contains(active)) {
        ev.preventDefault();
        try { last.focus(); } catch { /* 忽略 */ }
      }
    } else if (active === last || !active || !root.contains(active)) {
      ev.preventDefault();
      try { first.focus(); } catch { /* 忽略 */ }
    }
  };
  /* 第二道:任何以其它方式(鼠标、脚本、焦点被外部代码抢走)跑出去的焦点都拉回来。 */
  const onFocusIn = (ev: FocusEvent) => {
    const target = ev.target as HTMLElement | null;
    if (target && root.contains(target)) {
      lastInside = target;
      return;
    }
    const list = modalFocusables(root);
    if (!list.length) {
      try { root.focus(); } catch { /* 忽略 */ }
      return;
    }
    const back = lastInside === list[list.length - 1] ? list[0] : list[list.length - 1];
    try { back.focus(); } catch { /* 忽略 */ }
    lastInside = back;
  };
  document.addEventListener('keydown', wrapTab, true);
  document.addEventListener('focusin', onFocusIn, true);
  return () => {
    document.removeEventListener('keydown', wrapTab, true);
    document.removeEventListener('focusin', onFocusIn, true);
  };
}

/* highlightId:刚导出完自动打开列表时,把新出现的那一条标出来 ——
 * 列表可能有几十条,不指出是哪一条就等于让用户自己找。 */
async function openDownloads(highlightId?: string) {
  if (!isDesktopDownloads) return;
  /* 手机端没有「下载列表」这个功能:落点是系统相册(MediaStore),
   * 而列表里那套「定位 / 打开 / 重命名 / 删除」是围绕文件路径做的,
   * 对 content:// URI 没有对应能力 —— 摆出来就是一堆点了没反应的按钮。
   * 这里收口:唯一入口直接返回,顶栏那枚按钮另由 mobile.ts 藏掉。 */
  if (IS_MOBILE) return;
  downloadsPanel.hidden = false;
  /* 搜索词每次打开都清空,而且要在取数据**之前**清:列表是拿 downloadsSearch.value
   * 回写 downloadsQuery 的,顺序反了就会出现"框里空了、列表还在按上次的词过滤"。 */
  downloadsSearch.value = '';
  downloadsQuery = '';
  btnDownloads.setAttribute('aria-expanded', 'true');
  /* 导出成功后会自动打开这个列表(openDownloadsAfterExport),而"导出完成"浮层还会再留 2.6s。
   * 两层模态同时开着时,焦点只归**最上面那层**(列表盖在导出浮层之上);
   * 不然导出浮层的防线会把焦点从列表里一次次抢回它自己那个被盖住的取消按钮。
   * 导出浮层在列表关闭后若还开着,会在 closeDownloads 里重新接管。 */
  releaseExportFocus?.();
  releaseExportFocus = null;
  releaseDownloadsFocus?.();
  releaseDownloadsFocus = holdFocusInside(downloadsPanel);
  /* 先显示再取数据:面板立刻出现,列表随后填上,不会让人对着空面板等 */
  await reloadDownloads();
  if (highlightId) highlightDownloadRow(highlightId);
  downloadsSearch.focus();
}

/* 导出成功后打开下载列表:先刷新拿到最新记录,再按文件名找到刚生成的那一条高亮。
 * 全程吞异常 —— 面板打不开不该影响"文件已经导出成功"这个事实。 */
async function openDownloadsAfterExport(name: string) {
  try {
    await openDownloads();
    const entries: any[] = (downloadsData && downloadsData.entries) || [];
    const hit = entries.find((e) => String(e.name) === String(name));
    if (hit) highlightDownloadRow(String(hit.id));
  } catch { /* 忽略 */ }
}

/* 把某一行标成"刚下载完"(短暂高亮)。取不到该行时静默跳过 —— 高亮只是提示,
 * 绝不能因为它没找到而让"打开下载列表"这个动作失败。 */
let downloadHighlightTimer = 0;
function highlightDownloadRow(id: string) {
  const row = downloadsList.querySelector('[data-id="' + CSS.escape(id) + '"]') as HTMLElement | null;
  if (!row) return;
  window.clearTimeout(downloadHighlightTimer);
  downloadsList.querySelectorAll('.is-new').forEach((el) => el.classList.remove('is-new'));
  row.classList.add('is-new');
  try { row.scrollIntoView({ block: 'nearest' }); } catch { /* 忽略 */ }
  downloadHighlightTimer = window.setTimeout(() => row.classList.remove('is-new'), 4000);
}

function closeDownloads() {
  if (downloadsPanel.hidden) return;
  /* 先释放焦点防线,再把焦点交还触发按钮 —— 顺序反了会被防线当成"逃出浮层"又拉回来。 */
  releaseDownloadsFocus?.();
  releaseDownloadsFocus = null;
  downloadsPanel.hidden = true;
  btnDownloads.setAttribute('aria-expanded', 'false');
  // 焦点交还触发按钮,关闭后紧接着按空格是播放/暂停而不是「又打开列表」
  try { btnDownloads.focus(); } catch { /* 忽略 */ }
  /* 列表关掉时"导出完成"浮层可能还在(auto-close 的 2.6s 窗口内):
   * 那时它重新成为最上面那层模态,焦点防线要重新架起来,焦点也回到它身上。 */
  if (!exportOverlay.hidden) {
    releaseExportFocus?.();
    releaseExportFocus = holdFocusInside(exportOverlay);
    try { exportOverlay.focus(); } catch { /* 忽略 */ }
  }
}

/* 事件委托:行上的操作按钮与工具条都挂在这里,列表整段重绘后不必重新绑定。
 * data-act 的取值见 downloadRowHtml;data-bar 的取值见 renderDownloadsBar。 */
downloadsPanel.addEventListener('click', (ev) => {
  const el = ev.target as HTMLElement | null;
  if (!el) return;
  if (el === downloadsBackdrop) { closeDownloads(); return; }
  if (el.closest('#downloadsClose')) { closeDownloads(); return; }
  if (el.closest('#downloadsSearchClear')) {
    downloadsSearch.value = '';
    downloadsQuery = '';
    renderDownloadsList();
    downloadsSearch.focus();
    return;
  }
  const barBtn = el.closest('[data-bar]') as HTMLElement | null;
  if (barBtn) {
    const kind = barBtn.dataset.bar;
    if (kind === 'open-dir') void desktopDownloads.reveal('');
    else if (kind === 'rescan') void reloadDownloads(true);
    return;
  }
  const btn = el.closest('[data-act]') as HTMLElement | null;
  if (!btn) return;
  const act = btn.dataset.act;
  const id = btn.dataset.id || '';
  if (act === 'reveal') {
    void desktopDownloads.reveal(id).then((ok: boolean) => {
      if (ok) return;
      /* 定位失败最常见的原因不是"文件丢了",而是"记录没了":面板开着的时候,
       * 用户可能在资源管理器里把这条记录对应的文件删了。此时先按磁盘重新对账,
       * 让这一行变成"文件已不在原位置",再让用户决定是移除还是留档 —— 
       * 只弹一句报错会让人以为整个功能坏了。 */
      void reloadDownloads().then(() => setStatus('记录已刷新:这个文件现在不在了(记录仍保留)', true));
    });
  } else if (act === 'remove') {
    void desktopDownloads.remove(id, false).then(() => {
      setStatus('已从下载列表移除(文件仍在磁盘上)');
      void reloadDownloads();
    });
  }
});

/* 自动保存开关:勾上 = 每次导出弹「另存为」;不勾 = 直接保存进下载文件夹。 */
downloadsPanel.addEventListener('change', (ev) => {
  const el = ev.target as HTMLInputElement | null;
  if (!el || el.id !== 'dlPromptOnSave') return;
  void desktopDownloads.setPromptOnSave(el.checked).then((on: boolean) => {
    if (downloadsData) downloadsData.promptOnSave = on;
    setStatus(on ? '导出时将询问保存位置' : '导出将自动保存到下载文件夹');
  });
});

/* Esc 关闭面板。原来这里还兼管"改名输入框的回车/Esc/失焦提交",
 * 改名入口移除后,这一段就只剩关面板一件事。 */
downloadsPanel.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && downloadsOpen()) { ev.preventDefault(); closeDownloads(); }
});

/* 搜索:输入即过滤(本地过滤,不重新问主进程)。 */
downloadsSearch.addEventListener('input', () => {
  downloadsQuery = downloadsSearch.value;
  renderDownloadsList();
});

if (isDesktopDownloads) {
  btnDownloads.hidden = false;                  // 网页版保持隐藏:那里没有下载列表能力
  btnDownloads.addEventListener('click', () => {
    if (downloadsOpen()) closeDownloads();
    else void openDownloads();
  });
  // 主进程每次导出落盘后广播:面板开着就即时刷新,关着就只更新角标
  desktopDownloads.onChanged(() => { refreshDownloadsIfOpen(); });
  void refreshDownloadsCount();
}

// HTML 转义(esc)在上面「桌面端导出落盘 + 下载列表」区块的顶部已经声明,这里直接使用。

/* 状态栏去重用的两个游标:同一条文案 1 秒内只记一次日志(状态栏本身照常闪)。 */
let lastLoggedStatus = '';
let lastLoggedStatusAt = 0;

function setStatus(msg: string, isError = false) {
  /* 文案写进状态栏内层的 span(见 index.html),不是直接写 #statusbar:
   * flex 容器上的 text-overflow 画不出省略号,写在外层时长文案(失败原因、路径)会被硬切。
   * textContent 仍然聚合子节点文本,#statusbar.textContent 读到的还是同一段文字。 */
  statusbarText.textContent = msg;
  statusbar.classList.toggle('error', isError);
  /* 文案更新时闪一次微光:"有新结果"的反馈。
   * 先移除 class 并强制重排,否则连续两次 setStatus 不会重播同一个动画。 */
  statusbar.classList.remove('is-flash');
  void statusbar.offsetWidth;
  statusbar.classList.add('is-flash');

  /* 状态栏是用户看得到的"最近一次操作结果",也是排障时最有用的上下文,写进日志。
   * 两条过滤是刻意的:
   *   ① 导出进度每秒会写十几次「导出 MP4: 42%」,进日志只会把真正的事件淹没,跳过;
   *   ② 同一句文案 1s 内的重复(onAnimReady 的 DOMLoaded / config_ready 会各报一次)只记第一遍。 */
  if (!/%\s*$/.test(msg)) {
    const now = performance.now();
    if (msg !== lastLoggedStatus || now - lastLoggedStatusAt > 1000) {
      lastLoggedStatus = msg;
      lastLoggedStatusAt = now;
      if (isError) logs.error('状态', msg);
      else logs.info('状态', msg);
      /* 开发者终端会看到同一条状态,但用原生 source/level 表示;导出进度百分比
       * 在 setStatus 里已被过滤掉,不会把几千行进度灌进开发者日志。 */
      devEvent('status', msg, undefined, isError ? 'error' : 'info');
    }
  }
}

/* ---------- 滑杆的"已选进度"(自绘轨道用) ----------
 * style.css 里 input[type=range] 的轨道与滑块是自绘的,原生那条由浏览器绘制的
 * "已选部分"因此没了,改由 --range-fill 表达。三个写入点覆盖全部来源:
 *   1) 用户拖动 —— 委托在 document 上的 input 事件(不用逐个滑杆绑);
 *   2) 播放时逐帧写入 —— tick() 里跟着帧号更新(见那里);
 *   3) 换动画后重新赋值 —— switchAnimation 里整栏重算一次。
 * 只在数值真的变了时才写样式,避免每帧产生无谓的样式重算。 */
document.addEventListener('input', (e) => {
  const t = e.target;
  if (t instanceof HTMLInputElement && t.type === 'range') syncRangeFill(t);
});

/* ---------- 动画生命周期 ---------- */
/* 当前主动画实例所在的宿主:每次(重新)构建都新建一个 .preview-anim-host。
 * 这样重建可以「新实例先建在隐藏宿主里、就绪后整层换上」,旧实例这时才销毁(见
 * reRenderPreservingStateCore 的双缓冲换屏);destroy() 清空的也永远是它自己的宿主。 */
let animHost: HTMLDivElement | null = null;
/* 每个实例「是否按字形轮廓表(chars)绘制」记在实例自己身上(__dfGlyph),而不是全局变量:
 * 重建期间画面上还是旧实例,两者的字形模式可能不同(改字会把 chars 丢掉),用全局量会让
 * 即时改字通道判断错实例、把新字画成空路径。这种实例画不出表外的新字,见 liveApplyText。 */

function createAnimHost(className = 'preview-anim-host'): HTMLDivElement {
  const host = document.createElement('div');
  host.className = className + ' is-staging';
  return host;
}
/* 把宿主挂进画布层。弹窗叠加层必须始终在最后(DOM 顺序决定叠放),
 * 所以有弹窗层时插在它前面,否则直接追加。 */
function attachAnimHost(host: HTMLDivElement) {
  if (popupLayer.isConnected) previewInner.insertBefore(host, popupLayer);
  else previewInner.appendChild(host);
}
/* 安全销毁一个实例:lottie 的 destroy() 会执行 wrapper.innerText = ''(清空它当初被塞进的容器)。
 * 换屏时旧实例的容器可能正是画布层/弹窗层本身,直接 destroy 会把刚换上的新实例一起清掉,
 * 所以先把它的 DOM 节点摘掉、把 wrapper 指向一个临时节点,再 destroy。 */
function discardAnimInstance(item: AnimationItem | null, host?: HTMLDivElement | null) {
  if (item) {
    try {
      const r: any = (item as any).renderer;
      const node = r?.svgElement ?? (item as any).container;
      if (node && node.parentNode) node.parentNode.removeChild(node);
      (item as any).wrapper = document.createElement('div');
      item.destroy();
    } catch { /* ignore */ }
  }
  if (host && host.parentNode) host.parentNode.removeChild(host);
}
/* 销毁当前 lottie 实例并清空预览容器。
 * 容器必须清空:destroy() 不会移除容器里残留的渲染节点,残留会让下一次重建出现新旧画面叠加,
 * 或留下「只剩一个图标的半成品」。只用于「整段换动画」(loadData);编辑期重建走双缓冲,不清容器。 */
function destroyAnim() {
  if (anim) {
    try { anim.destroy(); } catch { /* ignore */ }
    anim = null;
  }
  animHost = null;
  previewInner.innerHTML = '';
}

/* ---------- 即时预览(文字) ----------
 * 整段重建要 10~150ms(取决于动画体积),如果只靠重建,用户打字时会觉得「改完没反应」,
 * 而重建期间画面又不能动。于是文字走一条即时通道:直接改**正在显示的实例**里对应文字元素的
 * 文档数据(lottie 自带的 updateDocumentData),再强制重画当前帧 —— 一次只更新一个文字层,
 * 当帧生效、不重建。随后仍有一次防抖提交的完整重建(见 scheduleTextRebuild),把底框宽度、
 * 字形表这类需要重建才能对齐的量补上;两条路径都读写同一份数据,不会打架。 */

/* 在渲染器元素树里按「数据对象是同一个引用」找图层元素:预合成里的图层也能找到
 * (合成的元素树挂在 el.elements 下,顶层挂在 renderer.elements 下)。 */
function findLiveElementByData(root: any, target: any): any {
  const els = root?.elements;
  if (!Array.isArray(els)) return null;
  for (const el of els) {
    if (!el || el === true) continue;
    if (el.data === target) return el;
    const nested = findLiveElementByData(el, target);
    if (nested) return nested;
  }
  return null;
}

/* 强制重画当前帧:lottie 的 SVG 渲染器按 renderedFrame 去重(同一帧直接 return),
 * 所以改完数据必须先把缓存帧号清掉,才会真的重算并画出新文字;canvas 渲染器则直接
 * 用 renderFrame(num, true) 的 forceRender 重画整帧。 */
function forceReRenderCurrentFrame(targetAnim: AnimationItem | null) {
  if (!targetAnim) return;
  const r: any = (targetAnim as any).renderer;
  if (!r || typeof r.renderFrame !== 'function') return;
  const compFrame = (targetAnim.currentFrame ?? 0) + ((targetAnim as any).firstFrame ?? 0);
  if (r.svgElement) {
    r.renderedFrame = -1;
    r.renderFrame(compFrame);
  } else {
    r.renderFrame(compFrame, true);
  }
}

/* 把新文字即时写进正在显示的实例,返回是否真的改了画面。
 * 字形表(chars)还在的动画要当心:表外的字在 lottie 里会画成空路径(文字整段消失),
 * 这时不即时生效,交给随后的重建(dropCharsIfUncovered 会丢掉字表、退回浏览器文本)。 */
function liveApplyText(data: any, targetLayer: any, targetAnim: AnimationItem | null, newText: string): boolean {
  if (!data || !targetLayer || !targetAnim) return false;
  /* 字形模式读「这个实例自己的」标记(见 animHost 上方的说明),不用全局状态。
   * 这个实例若仍按字表绘制,表外字会画成空路径 → 不即时生效,交给随后的重建;
   * 表已经被重建流程删掉(改字提交过)时同样不能即时改:当前实例还在用旧字表,
   * 没法验证覆盖性,宁可等换屏。 */
  if ((targetAnim as any).__dfGlyph && (!data.chars?.length || glyphTableUncovered(data))) return false;
  try {
    const el = findLiveElementByData((targetAnim as any).renderer, targetLayer);
    if (!el || typeof el.updateDocumentData !== 'function') return false;
    // 与 setLayerText 同样的换行归一(AE/Bodymovin 用 \r);index 省略 = 当前文字关键帧
    el.updateDocumentData({ t: newText.replace(/\r\n|\r|\n/g, '\r') });
    forceReRenderCurrentFrame(targetAnim);
    return true;
  } catch {
    return false; // 任何意外都只是「这次没即时生效」,随后的重建仍然会应用改动
  }
}

// 载入序号:loadData 中途要 await 字体加载,期间用户可能已经切到别的动画,
// 回来自查序号不一致就整体放弃,避免过期数据把新动画覆盖掉
let loadSeq = 0;

/* 载入并渲染一份动画数据(编辑器的主入口,流程顺序有强约束,别随意调换):
 *   销毁旧实例 → 记录 currentData/currentName → 位置暴露默认时长 → 捕获各项「原始状态」
 *   → setupImageSequence → syncSeqTintFilters → 适配/复位视图/背景 → await 字体加载
 *   → lottie.loadAnimation → 按渲染器打 patch → 注册事件 → rAF 兜底刷新帧范围。
 * 几个容易踩的点:
 *  • 原始状态(文字/形状/透明度/底框/图标)必须在时长压缩之后捕获,否则「重置」会恢复成压缩前的时刻;
 *  • 字体 await 回来后必须校验 loadSeq,过期载入直接 return(连 UI 都不更新);
 *  • 本函数不返回 Promise,调用方用 void loadData(...) 触发,内部失败只写状态栏。 */
async function loadData(data: any, name: string) {
  const seq = ++loadSeq;
  const serial = ++buildSerial; // 使在途的 reRenderPreservingState 恢复逻辑失效
  destroyAnim();
  currentData = data;
  currentName = name;
  /* 默认时长(注册项 caps.defaultDuration):位置暴露动画载入时压缩到 1.25s 内容时长,
   * 总播放 = 内容时长 + 5 帧;仅首次载入时应用,之后交给用户的时长滑杆。 */
  const defaultDurDef = animDef();
  const defaultDur = defaultDurDef?.caps.defaultDuration;
  if (defaultDur && defaultDurDef && !defaultDurationApplied.has(defaultDurDef.key)) {
    defaultDurationApplied.add(defaultDurDef.key);
    applyMainDuration(data, defaultDur);
  }
  /* 预合成内部图层的 ind 挪到独立号段(幂等):侧栏要能编辑预合成里的文字/形状/图片,
   * 而它们的 ind 只在各自合成内唯一,会与顶层撞号(详见 normalizePrecompInds 的注释)。
   * 必须在任何「按 ind 快照/查找」之前执行,否则快照会记到错误图层上。 */
  normalizePrecompInds(data);
  /* 字形表只烘焙了导出时的那些字:一旦用户改成表外的字就会渲染成空路径(文字消失)。
   * 盖不住时丢掉 chars、退回浏览器文本引擎;必须在 lottie.loadAnimation 之前判定。 */
  if (!animHadGlyphTable.has(currentAnimKey)) animHadGlyphTable.set(currentAnimKey, !!data?.chars);
  dropCharsIfUncovered(data);
  // 「原始状态」捕获必须放在时长压缩之后:applyMainDuration 会把各图层末尾淡出
  // 关键帧平移到压缩后的出点(如文字层由 47→61 帧改为 61→75 帧)。若在压缩前捕获,
  // 点图层「重置」会恢复成压缩前的渐出时刻,导致该图层与其余图层渐隐不同步(乱套)。
  captureOriginalState(data);
  captureOriginalShapeState(data);
  captureOpacityState(data);
  captureDikuangBaseState();
  captureMaptitlePlateBase(); // 地图标题动画:采集底框/描边的基准宽度与文字基准宽度
  captureIconState();
  captureIconScaleOriginals(data); // 先采出厂 ks.s,再按用户选择的「图标大小」写回(幂等)
  applyIconScaleToData(data);
  setupImageSequence(data);
  // 按本次载入的序列图层(重新)生成调色滤镜:叠加序列默认就挂出厂色滤镜,
  // 显式改过色的序列沿用用户颜色;切换动画后按新动画的序列重建
  syncSeqTintFilters();
  applyFit();
  resetView();
  applyBackground();
  setStatus('字体加载中…');
  await loadEmbeddedFonts(data);
  if (seq !== loadSeq) return; // 载入期间又发起了新的载入请求
  // 「显示图标」开关未勾选时,对刚载入的数据应用隐藏(图标透明度置 0 + 文字居中)。
  // 这套位移逻辑只对位置暴露动画成立(图层号、底框都在那段数据里写死),其它动画走「图标不透明度」。
  if (!chkIcon.checked && iconToggleApplies()) setIconVisible(false, false);
  try {
    /* 音效:把"用户上传的音效 / 出厂音效"写进即将构建的这份数据(幂等)。
     * 必须排在所有 capture* / setup* 之后 —— 注入的 ty:6 层不该被"可编辑图层"采集到。
     * 同一处顺手清掉上一实例的增益回调:实例一换,那些回调指向的就是已销毁的 GainNode。 */
    applyAudioToData(data);
    liveAudioGainHooks.clear();
    /* 实例落在新建的隐藏宿主里(见文件顶部的双缓冲说明),就绪后由 onAnimReady 收尾;
     * 记录当前实例是否走字形表,即时改字通道据此决定能不能直接改(见 liveApplyText)。 */
    const host = createAnimHost();
    attachAnimHost(host);
    animHost = host;
    /* lottie 实例化:renderer 由下拉框决定(SVG / Canvas 是两条不同的渲染管线,patch 也不同);
     * autoplay 默认开(进编辑器即播),但**开始页在前台时关掉** —— 那一屏用户看的是开始页,
     * 画布背后自动播放既白烧 GPU 也会出声。是否循环由 chkLoop 控制;
     * 音效走上面注入的 audioFactory(修复 Howl 缺失导致的崩溃)。 */
    anim = lottie.loadAnimation({
      container: host,
      renderer: selRenderer.value === 'canvas' ? 'canvas' : 'svg',
      loop: chkLoop.checked,
      autoplay: !startViewIsHome,
      animationData: data,
      audioFactory,
    });
    (anim as any).__dfGlyph = !!(data?.chars && data.chars.length);
    /* 关键标记:这个实例是不是在"编辑器还隐藏着"的时候建出来的。
     * 隐藏时舞台 clientWidth/Height 都是 0,lottie 会按 0 尺寸算出一批内部量
     * (容器测量、文字度量、纹理尺寸),而它们**不会**因为容器后来变大而自动重算 ——
     * 表现就是整段动画糊成一团,得换一套动画重建实例才恢复(用户复现的正是这个)。
     * 记下来,进编辑器时直接重建一次,而不是指望 resize() 能补救。 */
    if (startViewIsHome) builtWhileHidden = true;
    host.classList.remove('is-staging'); // 换动画是整段替换,没有可保留的旧画面,直接显示
    patchAudioDestroy(anim);
    (window as any).__anim = anim;
    (window as any).__lottie = lottie;
    // 立即给已构建的元素打 patch;懒构建的元素由 patch 内部包装的 buildItem 覆盖
    if (selRenderer.value === 'canvas') {
      patchCanvasRendererTree((anim as any).renderer);
    } else {
      patchSvgRendererTree((anim as any).renderer);
    }
    rebuildPopupOverlay(); // 弹窗与主动画同渲染器、同帧号跟随
    anim.addEventListener('DOMLoaded', onAnimReady);
    anim.addEventListener('config_ready', onAnimReady);
    anim.addEventListener('data_failed', () => { hideAppLoading(); setStatus('动画数据解析失败,无法渲染', true); });
    // 播到结尾自动暂停 / 循环回绕:同步播放按钮图标,否则会出现图标停在「暂停中」而画面已停的情况
    anim.addEventListener('complete', syncTransportUI);
    anim.addEventListener('loopComplete', syncTransportUI);
    // 兜底看门狗:任何路径改了播放状态都能在 250ms 内把图标纠正回来(syncTransportUI 内部已做变化检测)。
    // onAnimReady 可能被 DOMLoaded / config_ready 触发多次,这里不会重复注册定时器。
    if (transportWatchdog === null) transportWatchdog = window.setInterval(syncTransportUI, 250);
    // lottie 实例构造时 totalFrames 即已确定;以 rAF 兜底刷新一次帧范围,
    // 防止 DOMLoaded/config_ready 在监听绑定前就已触发(如二次扫描合并数据),导致时间轴上限停在旧值。
    scheduleFrameRangeRefresh(seq);
    // 若之前 reRenderPreservingState 曾隐藏预览区(重建闪避),此处在本次实例就绪后恢复显示;
    // 仅当本次仍是最新载入/重建时才放行,避免旧实例提前点亮画面。
    const loadedAnim = anim;
    const revealIfLatest = () => {
      if (serial === buildSerial && seq === loadSeq) previewInner.style.visibility = 'visible';
      void loadedAnim;
    };
    loadedAnim.addEventListener('DOMLoaded', revealIfLatest);
    loadedAnim.addEventListener('config_ready', revealIfLatest);
    requestAnimationFrame(revealIfLatest);
  // 构造失败也必须收掉加载界面,否则用户会永远停在加载页上
  } catch (e) {
    // 失败的实例不会有 DOMLoaded 来收尾:把可能残留的空宿主一起清掉,不留一个隐藏盒子
    if (animHost && animHost.parentNode) animHost.parentNode.removeChild(animHost);
    animHost = null;
    hideAppLoading();
    setStatus('载入失败: ' + (e as Error).message, true);
  }
  updateInfo(data);
  syncDurationSlider();
  syncNextDurationSlider();
}

/* 编辑期重建(不是换动画)就绪后的轻量收尾:只把帧范围 / 播放状态 / 滑杆读数刷新一遍。
 * 刻意**不**做 onAnimReady 里的舞台落定(pulseStage)与状态栏播报:
 * 编辑是高频动作,每改一步都让整块画布"从 opacity 0 + 3px 模糊"淡入 300ms,
 * 正是用户感知到的「每改一步就闪一下」;舞台落定只该表达「换了一套动画」这一件事。 */
function onRebuiltReady() {
  updateFrameRange();
  updateTransport();
  syncDurationSlider();
  syncNextDurationSlider();
  syncAllRangeFills();
}

/* DOMLoaded 与 config_ready 都会触发这里(可能各触发一次),因此函数体必须可重复执行:
 * finishAppLoading 只置标志位;帧范围与时长滑块都是「按当前数据重算后覆盖」,天然幂等。 */
function onAnimReady() {
  finishAppLoading(); // 主动画就绪:放行进度条走到 100% 后再隐藏加载界面
  /* 开始页还盖在前面时(首次启动就是这种情况),把预览停在首帧:
   * 用户看的是开始页,画布背后不该已经在放动画,更不该有音效(autoplay 是开着的)。
   * 进编辑器时保持暂停 —— 播放按钮就在手边,按空格即播。 */
  if (startViewIsHome) pauseForStartView();
  updateFrameRange();
  updateTransport();
  syncDurationSlider();
  syncNextDurationSlider();
  if (anim) syncAllRangeFills(); // 帧范围 / 时长刚被改写:同步所有滑杆的已选进度
  /* 音效卡片读数:首屏那条载入路径**不经过** switchAnimation(bootApp 直接 loadData),
   * 只在那里同步的话首屏会一直停在 HTML 里的占位文案(「—」/试听禁用态)。
   * 这里补一次,所有"数据真的到了"的路径就都覆盖到了。 */
  syncAudioUI();
  /* 侧栏列表此时才真正按数据画完(#imageSection / #iconSection / #themeSection 的显隐
   * 是渲染列表时写的),所以区块跳转的选项要以这一遍为准 */
  renderSideNav();
  /* 第一帧到位:舞台再落定一次(首屏这一次正好是加载层开始淡出的同一刻,
   * 所以"应用出现"看到的就是画面从虚到实地落定) */
  pulseStage();
  /* 这次载入如果是"一键重置"(见 resetCurrentAnimation),状态栏要说重置的结果,
   * 而不是一句"已载入" —— 用户按的是重置,他要确认的是"确实回去了"。 */
  if (resetStatusKey && resetStatusKey === currentAnimKey) {
    setStatus('已恢复「' + currentName + '」的默认状态');
    /* 动作就在编辑区顶端,结果也写回那一行 —— 用户不必低头去看状态栏 */
    paintResetHint('已恢复「' + currentName + '」的默认状态');
  } else {
    resetStatusKey = null;
    setStatus('已载入: ' + currentName);
  }
}

/* ---------- 播放控制 ---------- */
/* 帧号约定(踩过坑,改动前务必先读):
 * lottie 的 currentFrame / currentRawFrame 是**相对帧号** —— 0 就代表合成的 ip,
 * 它内部渲染时会再补上一次 animationData.ip(见 AnimationItem.renderFrame 的
 * renderer.renderFrame(this.currentFrame + this.firstFrame))。因此:
 *   • 本应用里「首帧」恒为 0(first 参数是相对帧);把 a.firstFrame(= ip)当首帧传回
 *     goToAndStop(.., true) 会让 ip>0 的动画凭空多跳过 ip 帧 —— 地图标题动画的 ip=4,
 *     「重新播放」于是落到相对帧 4(合成帧 8),此时「地图名称」的不透明度已淡入到 88.9%,
 *     表现就是「一开场就没有透明度、看不到淡入」。其它动画 ip=0,所以这个坑长期没暴露。
 *     (该动画的 ip 已在素材侧归一为 0,见 README;此处保留 ip>0 的正确处理,以防日后
 *      再接入 ip≠0 的素材 —— 这类素材很常见,不能依赖"大家都从 0 开始"。)
 *   • 同理,末帧(相对)恒为 totalFrames-1,不能再加 firstFrame,否则 ip>0 时
 *     currentFrame 永远够不到 326 这种值,「停在末帧」判定失效,播完再点播放会没反应。
 * 用 0.5 帧容差,避免浮点帧号(如 608.9999)判不出来。 */
const FIRST_REL_FRAME = 0;

function isAtLastFrame(a: AnimationItem): boolean {
  const last = Math.max(0, (a.totalFrames ?? 1) - 1);
  return a.currentFrame >= last - 0.5;
}

/* 把播放/暂停图标、按钮标题与 aria 同步到 anim.isPaused,并记录本次同步的基准
 * (transportShownAnim / transportShownPlaying),供 syncTransportUI 做变化检测。 */
function updateTransport() {
  const a = anim;
  if (!a) return;
  // 播放/暂停用矢量图标切换:两枚图标叠在同一格,显隐与 120ms 交叉缩放由 CSS
  // 按 #btnPlay 的 aria-pressed 驱动(见 style.css 的 .ico-stack 段)——
  // 这里只写状态属性,不碰样式;行内 display 会压死 CSS 的过渡,改版前就是硬切。
  const playing = !a.isPaused;
  btnPlay.title = playing ? '暂停(空格键)' : '播放(空格键)';
  btnPlay.setAttribute('aria-label', playing ? '暂停' : '播放');
  btnPlay.setAttribute('aria-pressed', playing ? 'true' : 'false');
  transportShownPlaying = playing;
  transportShownAnim = a;
}

/* 把图标同步到动画的真实状态(仅在状态变化时写 DOM,可安全地高频调用)。
 * 之所以需要它:lottie 在「播到结尾自动暂停」「循环回绕」「重建后恢复」等路径里会自行改变
 * isPaused,这些路径不一定经过我们的按钮回调;另外 goToAndStop() 自身也会置暂停,
 * 若在它之后才读 anim.isPaused,就会把「正在播放」误判成「已暂停」而让图标卡住。 */
function syncTransportUI(): void {
  const a = anim;
  if (!a) return;
  if (a === transportShownAnim && transportShownPlaying === !a.isPaused) return; // 已一致,不必写 DOM
  updateTransport();
}

  /* 立即把时间轴滑块的帧范围刷新到当前实例(与下面的 scheduleFrameRangeRefresh 内容相同:
   * 这里是同步写,那里是等一帧再写)。totalFrames 是帧数,滑块用 0 基帧号,故 max = totalFrames-1。 */
  function updateFrameRange() {
    if (!anim) return;
    
    const total = Math.round(anim.totalFrames ?? 0);
    const max = Math.max(0, total - 1);
    rngFrame.min = '0';
    rngFrame.max = String(max);
    rngFrame.value = String(Math.round(anim.currentFrame));
  }

  /* 在动画实例就绪后刷新时间轴帧范围。lottie 实例构造时 totalFrames 已确定,
   * 用 rAF 兜底一次,防止 DOMLoaded/config_ready 在监听绑定前触发导致 max 停在旧值。
   * 传入 preferSeq 时同时校验 loadData 序号,避免陈旧加载覆盖;并校验全局 anim 仍是本次实例。 */
  function scheduleFrameRangeRefresh(preferSeq?: number) {
    const a = anim;
    requestAnimationFrame(() => {
      if (preferSeq !== undefined && loadSeq !== preferSeq) return;
      if (!anim || anim !== a) return;
      const total = Math.round(anim.totalFrames ?? 0);
      const max = Math.max(0, total - 1);
      rngFrame.min = '0';
      rngFrame.max = String(max);
      rngFrame.value = String(Math.round(anim.currentFrame));
    });
  }

/* 播放按钮:停在末帧时 lottie 认为没有可播内容,play() 毫无反应(表现为点了没动静),
 * 这种情况按用户预期回到首帧再播。空格键也是通过 btnPlay.click() 走同一个入口,不必另写一份逻辑。 */
btnPlay.addEventListener('click', () => {
  if (!anim) return;
  if (anim.isPaused) {
    // 停在最后一帧时 lottie 认为「没有可播的帧」,play() 不会有任何反应(表现为按钮点了没动静)。
    // 这种情况按用户预期从头开始播。
    if (isAtLastFrame(anim)) anim.goToAndStop(FIRST_REL_FRAME, true);
    anim.play();
  } else {
    anim.pause();
  }
  updateTransport();
});

btnRestart.addEventListener('click', () => {
  if (!anim) return;
  // 无论之前在播放还是暂停,「回到开头」一律定格到第 0 帧(播放中也暂停)。
  // 注意:曾用「先存 !isPaused、goToAndStop 后再选择性 play」的写法,但 goToAndStop
  // 自身会把动画置为暂停,导致播放状态下按钮误判、画面停止而图标仍显示播放中。
  anim.goToAndStop(FIRST_REL_FRAME, true);
  updateTransport(); // 同步图标/标题/aria:定格后一律显示播放三角
});

  /* 拖动时间轴:先把播放暂停(拖动中逐帧 seek 与播放循环会互相打架),
   * scrubWasPlaying 记住「拖动前是否在播」,松手(change 事件)时才恢复。
   * frameInfo 显示 0 基帧号 / 总帧数;timeInfo 把帧号换算成秒(帧号 ÷ 帧率)。 */
  rngFrame.addEventListener('input', () => {
    if (!anim) return;
    if (!anim.isPaused) {
      scrubWasPlaying = true;
      anim.pause();
      updateTransport();
    }
    const f = Number(rngFrame.value);
    anim.goToAndStop(f, true);
    frameInfo.textContent = f + ' / ' + Math.round(anim.totalFrames);
    timeInfo.textContent = (f / anim.frameRate).toFixed(2) + 's';
  });

  // 松手(change)才恢复播放:仅当本次拖动之前动画确实在播放
  rngFrame.addEventListener('change', () => {
    if (anim && scrubWasPlaying) {
      anim.play();
      updateTransport();
    }
    scrubWasPlaying = false;
  });

chkLoop.addEventListener('change', () => {
  if (anim) anim.loop = chkLoop.checked;
});

// 倍速滑块(HTML 上限定 0.1×–3×,步进 0.1):直接交给 lottie 的 setSpeed,1 = 原速
rngSpeed.addEventListener('input', () => {
  const v = parseFloat(rngSpeed.value);
  speedVal.textContent = v.toFixed(1) + '×';
  if (anim) anim.setSpeed(v);
});

/* ---------- 动画时长调整(1s-10s) ----------
 * 通过把各图层末尾的淡出关键帧对移动到目标时间,并同步更新 op 出点,
 * 实现动画持续时间调整。仅移动"末尾淡出"(末帧值低于前一帧)的图层,
 * 避免破坏淡入结构。总播放时长 = 设定时长 + DURATION_BUFFER 帧。 */
const DURATION_BUFFER = 5; // 在设定时长基础上额外多播放的帧数
// 时长滑块的防抖定时器:两个时长滑块共用;拖动过程中不重建动画(重建代价高),停 200ms 才真正应用
let durationTimer: number | undefined;
/* 已应用过「默认时长」的动画 key(每套动画各自只应用一次)。
 * 这里必须按 key 记,不能用一个全局布尔:带 defaultDuration 的动画可能不止一套,
 * 全局布尔会被「先载入的那套」吃掉,后载入的那套就永远拿不到自己的默认时长。 */
const defaultDurationApplied = new Set<string>();

/* 调整指定段(0=第一段,1=二次扫描)的末尾淡出关键帧到目标时长。
 * 第二段关键帧已整体平移到 __mainOp 之后,末尾淡出以 __mainOp 为基准。 */
/* 把指定段末尾的「淡出关键帧对」搬到目标时间,实现时长调整。
 * 判定「末尾淡出」:ks.o 是动画属性(a===1)且最后两个关键帧里后一帧数值更低 ——
 * 只动这类图层,以免破坏淡入结构(淡入的末帧值比前帧高,不会被碰)。
 * 移动方式:保持两帧之间的 gap 不变(淡出快慢不变),末帧放到 base+targetEnd、前一帧放到 base+targetEnd-gap。
 * base 对第二段是 __mainOp(第二段帧号已整体平移到主段之后)。段归属靠图层 ind 区分:
 * 合并时第二段整段的 ind 被 +100,所以 ind>=100 即第二段。 */
function applyDurationToSegment(data: any, seconds: number, segment: 0 | 1) {
  const fr = data.fr ?? 60;
  const targetEnd = Math.max(1, Math.round(seconds * fr));
  const mainOp = data.__mainOp ?? data.op;
  const base = segment === 1 ? mainOp : 0;
  const walk = (layers: any[]) => {
    for (const l of layers ?? []) {
      const isSecond = l.ind >= 100;
      if (isSecond !== (segment === 1)) {
        if (Array.isArray(l.layers)) walk(l.layers);
        continue;
      }
      const o = l.ks?.o;
      if (o && o.a === 1 && Array.isArray(o.k) && o.k.length >= 2) {
        const kf = o.k;
        const last = kf[kf.length - 1];
        const prev = kf[kf.length - 2];
        const lastVal = Number(Array.isArray(last.s) ? last.s[0] : last.s);
        const prevVal = Number(Array.isArray(prev.s) ? prev.s[0] : prev.s);
        if (!isFinite(lastVal) || !isFinite(prevVal) || lastVal >= prevVal) {
          if (Array.isArray(l.layers)) walk(l.layers);
          continue;
        }
        const gap = Math.max(1, last.t - prev.t);
        prev.t = base + targetEnd - gap;
        last.t = base + targetEnd;
      }
      if (Array.isArray(l.layers)) walk(l.layers);
    }
  };
  walk(data.layers);
}

/* 应用第一段时长:调整第一段末尾淡出,第一段时长变化时整体平移第二段保持紧接 */
/* 应用第一段时长。新出点 = round(秒 × 帧率) + DURATION_BUFFER(尾部多播的缓冲帧)。
 * 第一段变长/变短时第二段要整体平移 delta 保持「紧接」,最后写回两个基准:
 *   __mainOp = 第一段出点(不含第二段);data.op = __mainOp + __nextOp(合并态的总出点)。 */
function applyMainDuration(data: any, seconds: number) {
  const fr = data.fr ?? 60;
  const oldMainOp = data.__mainOp ?? data.op;
  applyDurationToSegment(data, seconds, 0);
  const newMainOp = Math.max(1, Math.round(seconds * fr)) + DURATION_BUFFER;
  const delta = newMainOp - oldMainOp;
  if (isMergedNext(data) && delta !== 0) offsetSecondSegment(data, delta);
  data.__mainOp = newMainOp;
  data.op = newMainOp + (data.__nextOp ?? 0);
}

/* 由数据反算当前时长回填滑块:时长 = (__mainOp - ip - DURATION_BUFFER) / fr,单位秒,
 * 并夹到滑块的 1–10s 范围内(数据可能来自别的实现或被手工改过,不能假定合法)。 */
function syncDurationSlider() {
  if (!currentData) return;
  const fr = currentData.fr ?? 60;
  const mainOp = currentData.__mainOp ?? currentData.op;
  const dur = ((mainOp ?? 0) - (currentData.ip ?? 0) - DURATION_BUFFER) / fr;
  const v = Math.min(10, Math.max(1, dur));
  rngDuration.value = String(v);
  durationVal.textContent = Number(v.toFixed(2)).toString() + 's';
}

// 改完时长必须重建动画:lottie 的 totalFrames 在构造时就固定了,只改数据不会生效
function applyDuration(seconds: number) {
  if (!currentData) return;
  applyMainDuration(currentData, seconds);
  updateInfo(currentData);
  reRenderPreservingState();
}

// 二次扫描时长滑块:未合并第二段时直接返回(这一行在 UI 上也是隐藏的)
function syncNextDurationSlider() {
  if (!currentData || !isMergedNext(currentData)) return;
  const fr = currentData.fr ?? 60;
  const nextOp = currentData.__nextOp ?? 0;
  const dur = (nextOp - DURATION_BUFFER) / fr;
  const v = Math.min(10, Math.max(1, dur));
  rngNextDuration.value = String(v);
  nextDurationVal.textContent = Number(v.toFixed(2)).toString() + 's';
}

/* 应用第二段(二次扫描)时长:规则同第一段,只是出点写进 __nextOp;
 * 总出点 data.op = 主段出点 + 第二段出点 —— AE 的 op 是绝对出点,合并后第二段帧号已被平移过。 */
function applyNextDuration(seconds: number) {
  if (!currentData || !isMergedNext(currentData)) return;
  const fr = currentData.fr ?? 60;
  const mainOp = currentData.__mainOp ?? currentData.op;
  applyDurationToSegment(currentData, seconds, 1);
  const newNextOp = Math.max(1, Math.round(seconds * fr)) + DURATION_BUFFER;
  currentData.__nextOp = newNextOp;
  currentData.op = mainOp + newNextOp;
  updateInfo(currentData);
  reRenderPreservingState();
}

/* 时长滑块 input:拖动过程中只更新读数,停 200ms 才真正重建动画(见 durationTimer);
 * 两个时长滑块共用同一个防抖定时器,连续拖动不会把重建排成队。 */
rngDuration.addEventListener('input', () => {
  const v = parseFloat(rngDuration.value);
  durationVal.textContent = Number(v.toFixed(2)).toString() + 's';
  window.clearTimeout(durationTimer);
  durationTimer = window.setTimeout(() => applyDuration(v), 200);
});

rngNextDuration.addEventListener('input', () => {
  const v = parseFloat(rngNextDuration.value);
  nextDurationVal.textContent = Number(v.toFixed(2)).toString() + 's';
  window.clearTimeout(durationTimer);
  durationTimer = window.setTimeout(() => applyNextDuration(v), 200);
});

/* 二次扫描开关:开启时把第二段并入当前数据,关闭时移除第二段 */
/* 「二次扫描」开关:真实状态记在 showNextScan(这个 checkbox 只是 UI)。
 * 开启时把 animation2NextData 合并进主动画(mergeNextInto:第二段整体平移到主段之后,
 * 资源重命名为 image_0_n),关闭时再拆出来(extractMainFrom),最后统一走一次 loadData 重建。 */
chkNextScan.addEventListener('change', () => {
  /* 不支持二次扫描的动画(黑潮爆破默认弹窗)这一行在界面上是隐藏的,但程序化勾选仍可能到达这里:
   * 直接忽略并回写状态,免得把「二次扫描时长」那一行也叫出来。 */
  if (!animDef()?.caps.nextScan) {
    chkNextScan.checked = showNextScan;
    nextDurationRow.hidden = true;
    return;
  }
  showNextScan = chkNextScan.checked;
  nextDurationRow.hidden = !showNextScan;
  if (!currentData) return;
  if (showNextScan) {
    if (!isMergedNext(animation2Data)) {
      animation2Data = mergeNextInto(animation2Data);
      currentData = animation2Data;
    }
    // mergeNextInto 把第二段整体平移到主段末尾,记录的 __nextOp 是"平移后的出点(含主段长度)"。
    // 这里重算为真实二次扫描时长。不调用 applyNextDuration(其内部会 reRenderPreservingState 重建动画),
    // 否则与下方 loadData 双重重建会引发 onAnimReady/updateFrameRange 竞态,导致时间轴上限停在旧长度。
    const fr = currentData.fr ?? 60;
    const mainOp = currentData.__mainOp ?? currentData.op;
    currentData.__nextOp = Math.max(1, Math.round(nextDuration * fr)) + DURATION_BUFFER;
    currentData.op = mainOp + currentData.__nextOp;
  } else {
    if (isMergedNext(animation2Data)) {
      animation2Data = extractMainFrom(animation2Data);
      currentData = animation2Data;
    }
  }
  // 两段图标资源:合并后第二段资源为 image_0_n,取消合并后回到 image_0;这里再按
  // 用户选择对齐一次(mergeNextInto 内部也会覆盖),并刷新选项卡提示(二次扫描是否已开启)
  applyIconsToData();
  syncIconScopeUI(currentData);
  loadData(currentData, currentName);
  // 二次扫描合并/取消后,图片图层列表(百叶窗.png / 百叶窗2.png / 光.png)随之变化,需刷新
  const hasTintImage = imageListLayers(currentData).length > 0;
  imageSection.hidden = !hasTintImage;
  if (hasTintImage) renderImageList(currentData);
  else imageList.innerHTML = '';
});

// 切换渲染器:lottie 的渲染器在构造时确定,只能整段重建
selRenderer.addEventListener('change', () => {
  if (currentData) void loadData(currentData, currentName);
});

// 空格 = 播放/暂停;焦点在输入控件上时不抢按键(否则输入框里打不出空格,按钮也无法用空格触发)
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Space') return;
  // 开始页在前台:画布是盖住的,空格不该让背后的动画偷偷播起来(还有音效)
  if (startViewIsHome) return;
  // 动画画廊打开时焦点可能落在面板空白处,这时空格不应该穿透到播放/暂停
  if (animPickerOpen()) return;
  const t = e.target as HTMLElement | null;
  if (t && ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(t.tagName)) return;
  e.preventDefault();
  btnPlay.click();
});

/* ---------- 显示适配 / 缩放 / 平移 ---------- */
/* 视图变换模型:previewInner 的尺寸就是动画的原始像素(w×h),用负 margin 把自己居中到 stage;
 * 最终缩放 = baseScale(适配模式决定,1 表示 1 动画像素 = 1 CSS 像素)× viewZoom(用户缩放倍数),
 * 平移 viewPanX/Y 的单位是屏幕像素。三者由 updateViewTransform 一次性写进 transform。 */
let baseScale = 1; // 由适配模式决定的基准缩放
let viewZoom = 1; // 用户缩放倍数
let viewPanX = 0; // 平移偏移(屏幕像素)
let viewPanY = 0;

/* 预览舞台的内边距缓存:适配缩放要扣掉它,否则 contain 会把画布算到内边距里、四角贴边。
 * 不写死数值 —— 舞台的 padding 在窄屏断点下会变(--sp-4 → --sp-2),
 * 写死就要在改 CSS 时记得同步这里,漏了就悄悄贴边。读一次缓存,变更时由 ResizeObserver 重取。 */
let stagePadX = 0;
let stagePadY = 0;
function refreshStagePadding(): void {
  const cs = getComputedStyle(previewStage);
  stagePadX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  stagePadY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
}
void refreshStagePadding; // 保留工具函数供调试;applyFit 内部每帧自取,避免跨断点漂移

const zoomInfo = $<HTMLElement>('zoomInfo');
const btnResetView = $<HTMLButtonElement>('btnResetView');
/* 导出面板 DOM:格式下拉、导出/取消按钮与提示、进度遮罩(百分比 + 进度条 + 明细行) */
const selFormat = $<HTMLSelectElement>('selFormat');
const selProresProfile = $<HTMLSelectElement>('selProresProfile');
const lblProresProfile = $<HTMLLabelElement>('lblProresProfile');
const btnExport = $<HTMLButtonElement>('btnExport');
const exportHint = $<HTMLSpanElement>('exportHint');
const exportOverlay = $<HTMLDivElement>('exportOverlay');
const exportStatus = $<HTMLElement>('exportStatus');
const exportPercent = $<HTMLElement>('exportPercent');
const exportBarFill = $<HTMLDivElement>('exportBarFill');
const exportDetail = $<HTMLElement>('exportDetail');
const exportFormatTag = $<HTMLElement>('exportFormatTag');
const exportWarn = $<HTMLElement>('exportWarn');
/* 导出浮层里的「这个文件」行:用户要求点了导出视频就能看到下载列表与下载进度条,
 * 它就是那条"下载项"的实体(类型图标 + 文件名 + 元信息 + 进度/状态)。 */
const exportFile = $<HTMLDivElement>('exportFile');
const exportFileIcon = $<HTMLElement>('exportFileIcon');
const exportFileName = $<HTMLElement>('exportFileName');
const exportFileMeta = $<HTMLElement>('exportFileMeta');
const exportFilePct = $<HTMLElement>('exportFilePct');
/* 导出浮层里的「渲染器日志」黑框:DOM 只有骨架,行由本文件后半段的 renderLog* 写入。
 * 它纯展示(进度语义仍由 .export-status / progressbar 承担),所以整块 aria-hidden。 */
const renderLog = $<HTMLDivElement>('renderLog');
const renderLogBody = $<HTMLDivElement>('renderLogBody');
const renderLogFrame = $<HTMLElement>('renderLogFrame');
const renderLogState = $<HTMLElement>('renderLogState');
const renderLogElapsed = $<HTMLElement>('renderLogElapsed');
const btnExportCancel = $<HTMLButtonElement>('btnExportCancel');
/* 导出分辨率档位:auto = 由本机能力决定(移动端默认降到 1080p 级,桌面端保持原始分辨率) */
const selRes = $<HTMLSelectElement>('selRes');
/* 导出结束后才出现的两个动作按钮:保存/分享(手机把文件落到相册或「文件」)与重新下载(自动下载被拦截时兜底) */
const btnExportSave = $<HTMLButtonElement>('btnExportSave');
const btnExportRedownload = $<HTMLButtonElement>('btnExportRedownload');
/* 成功态 / 日志折叠(2026-11):导出成功后进度区让位给对勾与「导出成功」,
 * 渲染器日志默认收起,卡片高度由 animateExportCardHeight 做一次有界过渡(见导出浮层段)。 */
const exportCard = $<HTMLDivElement>('exportCard');
const exportHead = $<HTMLElement>('exportHead');
const exportTitleText = $<HTMLElement>('exportTitleText');
const exportProgress = $<HTMLElement>('exportProgress');
const exportSuccess = $<HTMLElement>('exportSuccess');
const exportSuccessName = $<HTMLElement>('exportSuccessName');
const exportSuccessSub = $<HTMLElement>('exportSuccessSub');
/** 结果卡的标题:成功「导出成功」/ 失败「导出失败」(同一个元素,只换文字与配色)。 */
const exportSuccessTitle = document.querySelector<HTMLElement>('.export-success-title');
const exportFoot = $<HTMLElement>('exportFoot');
const btnExportLog = $<HTMLButtonElement>('btnExportLog');
/** 渲染器日志标题栏里的「复制」(导出中就能用)。 */
const btnRenderLogCopy = $<HTMLButtonElement>('btnRenderLogCopy');
/** 导出结束后出口按钮里的「复制渲染日志」。 */
const btnExportLogCopy = $<HTMLButtonElement>('btnExportLogCopy');
const btnExportLogCopyText = $<HTMLElement>('btnExportLogCopyText');
const btnExportLogText = $<HTMLElement>('btnExportLogText');
const btnExportOpenDir = $<HTMLButtonElement>('btnExportOpenDir');

/* 按动画数据尺寸设置画布框,并计算适配缩放:
 *  contain 取较小的缩放比(完整装下,四周留白)、cover 取较大的(铺满容器,可能被裁)、none = 1。
 *
 * 居中不在这里做,交给 CSS(index.html 的 .preview-canvas + style.css 的 left/top:50%)。
 * 历史坑:这几行原来还写 marginLeft/marginTop = -尺寸/2 来居中,同时 CSS 上又挂了
 * translate(-50%,-50%) —— 而本函数会整体覆写 previewInner.style.transform,
 * 于是 CSS 那半截居中在运行期被抹掉,只剩负 margin,画布在桌面上稳定偏左上半屏。
 * 现在居中归 CSS、缩放归这里,两边不再互相覆写。 */
function applyFit() {
  const d = currentData;
  if (!d || !d.w || !d.h) return;
  /* 用内容盒(扣掉 padding)而不是 clientWidth/Height:
   * clientWidth 含 padding,用它算 contain 会让画布正好铺到内边距里 ——
   * 描边被压住、四角贴边。这里量的是"可画面"的真实尺寸,画布四周才有留白。
   * 每帧读一次 computedStyle 拿到的是当前值,不会有"断点改了 padding、缓存还是旧值"的漂移。 */
  const cs = getComputedStyle(previewStage);
  stagePadX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  stagePadY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
  const cw = Math.max(1, previewStage.clientWidth - stagePadX);
  const ch = Math.max(1, previewStage.clientHeight - stagePadY);
  /* 尺寸也只在真的变了才写:ResizeObserver 在拖面板 / 窗口缩放时每帧都会进来,
   * 重复写同样的 width/height 会把画布层标脏,84 个节点的 SVG 就得多重绘一次。 */
  if (previewInner.style.width !== d.w + 'px') previewInner.style.width = d.w + 'px';
  if (previewInner.style.height !== d.h + 'px') previewInner.style.height = d.h + 'px';
  const fit = selFit.value;
  if (fit === 'contain') baseScale = Math.min(cw / d.w, ch / d.h);
  else if (fit === 'cover') baseScale = Math.max(cw / d.w, ch / d.h);
  else baseScale = 1;
  updateViewTransform();
}

// 合成最终 transform 并刷新缩放读数;zoomInfo 显示的是用户缩放(viewZoom),不含 baseScale
/* 这个函数在拖动 / 捏合 / 播放 / 窗口缩放里被高频调用,写法必须"没变化就不写":
 * 给 style.transform 赋一个和上次完全相同的字符串,浏览器仍然会把这一层标脏、
 * 重新算样式并重绘 —— 每一帧一次的无用写入在手机上就是实打实的掉帧。
 * 比较一次字符串的成本远远低于一次样式重算。 */
let lastTransform = '';
let lastZoomText = '';
function updateViewTransform() {
  const s = baseScale * viewZoom;
  const next = 'translate(' + viewPanX + 'px, ' + viewPanY + 'px) scale(' + s + ')';
  if (next !== lastTransform) {
    previewInner.style.transform = next;
    lastTransform = next;
  }
  const text = Math.round(viewZoom * 100) + '%';
  if (text !== lastZoomText) {
    zoomInfo.textContent = text;
    lastZoomText = text;
  }
}

// 复位视图:缩放回到 100%、平移归零(双击画布与「重置视图」按钮共用)
function resetView() {
  viewZoom = 1;
  viewPanX = 0;
  viewPanY = 0;
  updateViewTransform();
}

selFit.addEventListener('change', () => {
  applyFit();
  resetView();
});
// 容器尺寸变化(窗口缩放、侧栏折叠)时重算 baseScale,否则 contain 会按旧尺寸失准
new ResizeObserver(applyFit).observe(previewStage);

/* 滚轮缩放(以鼠标位置为中心) */
/* 滚轮缩放:factor = 1.1^(-deltaY/100),即每滚 100 像素(一格)约 ±10%;
 * 缩放范围夹在 0.05×–50×;平移按「鼠标所指的点保持不动」补偿(以 stage 中心为原点算 dx/dy)。
 * 监听必须 passive:false,否则 preventDefault 无效、页面会跟着一起滚。 */
previewStage.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const rect = previewStage.getBoundingClientRect();
    const dx = e.clientX - rect.left - rect.width / 2;
    const dy = e.clientY - rect.top - rect.height / 2;
    const factor = Math.pow(1.1, -e.deltaY / 100);
    const nextZoom = Math.min(50, Math.max(0.05, viewZoom * factor));
    const z = nextZoom / viewZoom;
    viewPanX = dx * (1 - z) + z * viewPanX;
    viewPanY = dy * (1 - z) + z * viewPanY;
    viewZoom = nextZoom;
    updateViewTransform();
  },
  { passive: false }
);

/* 鼠标拖动平移 */
// 平移拖拽的临时状态:按下时的指针位置 + 当时的平移基准;pointercancel(触控被系统接管)也要收尾
let panning = false;
let panStartX = 0;
let panStartY = 0;
let panOrigX = 0;
let panOrigY = 0;

// 只响应鼠标左键;setPointerCapture 让指针移出画布后仍能持续收到 move 事件
previewStage.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  e.preventDefault();
  panning = true;
  panStartX = e.clientX;
  panStartY = e.clientY;
  panOrigX = viewPanX;
  panOrigY = viewPanY;
  previewStage.setPointerCapture(e.pointerId);
  previewStage.classList.add('panning');
});
previewStage.addEventListener('pointermove', (e) => {
  if (!panning) return;
  viewPanX = panOrigX + (e.clientX - panStartX);
  viewPanY = panOrigY + (e.clientY - panStartY);
  updateViewTransform();
});
const endPan = () => {
  panning = false;
  previewStage.classList.remove('panning');
};
previewStage.addEventListener('pointerup', endPan);
previewStage.addEventListener('pointercancel', endPan);

/* 双击复位视图 */
previewStage.addEventListener('dblclick', resetView);
btnResetView.addEventListener('click', resetView);

function applyBackground() {
  /* 背景(背景色 / 透明棋盘格)只应用于画布框内(previewInner,尺寸随动画数据:撤离 1920×1080、位置暴露 3840×1080);
   * 框外区域固定为黑底 + 网格 + 平铺「超出区域,不予显示」提示(见 style.css),与导出无关。 */
  previewInner.style.background = chkTransparent.checked
    ? 'repeating-conic-gradient(#2a2d33 0% 25%, #22252a 0% 50%) 50% / 20px 20px'
    : bgColor.value;
}
bgColor.addEventListener('input', applyBackground);

/* 导出提示统一从这里写:文案超过 .export-hint 的固定宽度时会被省略号截断,
 * 全文同步挂到 title 上 —— 悬停即可看到完整说明,布局也不会被文案长短牵着跑。 */
function setExportHint(text: string, warn: boolean): void {
  exportHint.textContent = text;
  exportHint.title = text;
  exportHint.classList.toggle('warn', warn);
}

/* 导出格式与背景联动:
 * - 勾选「透明背景」:MP4 容器装不了 alpha,禁用 MP4 选项(当前是 MP4 时自动切到 AVI);
 *   仍可自由选 透明 AVI(无压缩 BGRA)或 MOV(ProRes 4444 / 4444 XQ);
 * - ProRes 档位下拉只在导出格式 = MOV (ProRes) 时显示;透明背景时 422 系列(无 alpha)禁用,
 *   自动切到带 alpha 的 4444;
 * - 选择 MP4 / AVI / MOV(ProRes)(未勾选透明):导出时使用当前选择的背景色。 */
const PRORES_ALPHA_IDS = new Set(['4444', '4444xq']);
function syncExportFormatUI() {
  const transparent = chkTransparent.checked;
  const mp4Opt = Array.from(selFormat.options).find((o) => o.value === 'mp4');
  if (mp4Opt) mp4Opt.disabled = transparent;
  if (transparent && selFormat.value === 'mp4') selFormat.value = 'avi';
  const prores = selFormat.value === 'prores';
  for (const opt of Array.from(selProresProfile.options)) {
    opt.disabled = transparent && !PRORES_ALPHA_IDS.has(opt.value);
  }
  if (transparent && prores && !PRORES_ALPHA_IDS.has(selProresProfile.value)) {
    selProresProfile.value = '4444';
  }
  if (transparent && selFormat.value === 'avi') {
    setExportHint('透明 AVI:32 位 BGRA,alpha 直通(未预乘),供 AE / PR / 达芬奇 合成;播放器不认 AVI 的 alpha,只会显示黑底', true);
  } else if (transparent && prores) {
    setExportHint('透明 MOV(ProRes 4444):保留 alpha(Straight,未预乘),体积很大、编码较慢;系统播放器不认 ProRes 4444 的透明,需在 FCP / PR / 达芬奇 里使用', true);
  } else if (selFormat.value === 'mp4') {
    setExportHint('MP4 将使用当前背景色导出(播放流畅,推荐)', false);
  } else if (prores) {
    setExportHint('MOV(ProRes) 将使用当前背景色导出:苹果剪辑软件友好,体积大、编码较慢', false);
  } else {
    setExportHint('AVI 将使用当前背景色导出(H.264 编码,PotPlayer/VLC/剪映可流畅播放)', false);
  }
  lblProresProfile.hidden = !prores;
  selProresProfile.title = transparent
    ? '透明背景仅支持带 alpha 的 4444 / 4444 XQ'
    : 'ProRes 档位:422 HQ 是通用剪辑首选;档位越高体积越大';
}
chkTransparent.addEventListener('change', () => {
  applyBackground();
  syncExportFormatUI();
});
selFormat.addEventListener('change', syncExportFormatUI);
syncExportFormatUI();

/* 设置页里的「默认导出格式 / 分辨率」:启动时套到这两枚控件上,设置变更时实时跟随。
 * 用户在播放条上当场改的控件值仍然优先 —— 这里只在值真的不同的时候写,
 * 否则每次设置页保存都会把用户的临时选择顶掉。 */
function applyExportPrefsFromSettings(): void {
  const s = loadSettings();
  if (selFormat.value !== s.exportFormat) selFormat.value = s.exportFormat;
  if (selRes.value !== s.exportRes) selRes.value = s.exportRes;
  syncExportFormatUI();
}
applyExportPrefsFromSettings();
onSettingsChange((s) => {
  selFormat.value = s.exportFormat;
  selRes.value = s.exportRes;
  syncExportFormatUI();
});

/* ---------- 帧指示 ---------- */
/* 帧指示缓存:上一次写进 DOM 的整数帧号。
 * 初值取 -1 而不是 0:帧号从 0 开始,用 0 初始化会漏掉第 0 帧的刷新。
 * 只在帧号变化时才写 DOM —— 60Hz 的 rAF 里每帧都改 textContent 与滑块值会带来
 * 无谓的样式/布局开销,反而拖慢主动画本身。 */
let lastFrame = -1;
/* 常驻 rAF 心跳:读主动画当前帧号,刷新帧号/时间读数与时间轴滑块,并驱动弹窗叠加层的帧。
 * 不用 lottie 的 enterFrame 回调:它只在播放时触发,暂停、拖动时间轴、重建之后都不再回调,
 * 读数会停在旧值;这里逐帧轮询,任何状态下都能拿到真实帧号。
 * 循环不设退出条件(动画销毁后 anim 为 null,函数体直接跳过),页面隐藏时浏览器会自动降频。 */
function tick() {
  if (anim && anim.isLoaded) {
    const f = Math.round(anim.currentFrame);
    if (f !== lastFrame) {
      lastFrame = f;
      /* 单位换算:frameInfo 显示「当前帧 / 总帧数」(帧号是 0 起的整数,滑块上限由
       * updateFrameRange 设为 totalFrames - 1);timeInfo 显示秒 = 帧号 ÷ 帧率(帧率取 JSON 的 fr)。 */
      frameInfo.textContent = f + ' / ' + Math.round(anim.totalFrames);
      timeInfo.textContent = (f / anim.frameRate).toFixed(2) + 's';
        rngFrame.value = String(f);
        syncRangeFill(rngFrame); // 自绘轨道的"已选进度"跟着帧号走(每帧只在真的变了时才写样式)
    }
  }
  // 弹窗叠加层按帧号跟随主动画(播放/暂停/拖动时间轴均同步)
  /* 弹窗用 goToAndStop 单向跟随主动画帧号,而不是自己 play():两个独立 lottie 实例各自播放
   * 会因启动时刻与加载耗时不同而逐渐漂移,单向驱动才能保证严格同帧。
   * try/catch 兜底:实例可能正好在重建中途被 destroy。 */
  if (popupAnim && anim && anim.isLoaded) {
    const f = Math.round(anim.currentFrame);
    if (f !== popupLastFrame) {
      popupLastFrame = f;
      try { popupAnim.goToAndStop(f, true); } catch { /* ignore */ }
    }
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

/* ---------- 信息面板 ---------- */
/* 取文字图层的文字内容(对应 AE 的 source text)。
 * Bodymovin 把文字文档放在 t.d.k:t.d.k 是数组时每个元素是一段文字关键帧(取第一段作代表),
 * 是对象时 k.s 就是唯一的文档。非文字层或结构异常时返回空串。 */
function textOfLayer(l: any): string {
  const td = l.t?.d?.k;
  const s = Array.isArray(td) ? td[0]?.s : td?.s;
  return s?.t ?? '';
}

/* 深度收集所有文字图层(ty === 5),含预合成内部的图层,返回扁平列表 { nm, ind, text }。
 * ind 是同一次导出内唯一的图层 id,侧栏所有编辑控件都用它回查图层(data-ind),
 * 因此藏在预合成里的文字也能被 findLayerByInd 找回来。 */
function collectTextLayers(data: any): { nm: string; ind: number; text: string }[] {
  const out: { nm: string; ind: number; text: string }[] = [];
  walkEditableLayers(data, (l, precompName) => {
    if (l.ty !== 5) return;
    if (isEditorHiddenLayer(l, precompName)) return; // 侧栏不列出的图层(见 isEditorHiddenLayer)
    out.push({ nm: displayLayerName(l.nm, precompName), ind: l.ind, text: textOfLayer(l) });
  });
  return out;
}

/* 颜色转换: Bodymovin fc 为 [r,g,b](0~1) ↔ #rrggbb */
function fcToHex(fc: number[] | undefined): string {
  if (!fc || fc.length < 3) return '#ffffff';
  const toHex = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, '0');
  return '#' + toHex(fc[0]) + toHex(fc[1]) + toHex(fc[2]);
}

/* #rrggbb → Bodymovin 的 fc 数组,分量为 0~1 的浮点(#ff0000 → [1,0,0])。
 * 传入 originalFc 时保留其第 4 个分量:部分数据里 fc 带额外通道,丢掉会改变渲染结果。
 * 这里不校验输入合法性 —— 取色器只在 /^#[0-9a-fA-F]{6}$/ 通过后才调用(见 bindColorPicker)。 */
function hexToFc(hex: string, originalFc?: number[]): number[] {
  const h = hex.replace('#', '');
  const fc = [
    parseInt(h.slice(0, 2), 16) / 255,
    parseInt(h.slice(2, 4), 16) / 255,
    parseInt(h.slice(4, 6), 16) / 255,
  ];
  if (originalFc && originalFc.length > 3) fc.push(originalFc[3]);
  return fc;
}

/* 设置颜色选择器 + 相邻 HEX 输入框的值 */
function setColorPickerValue(colorInput: HTMLInputElement, hex: string) {
  colorInput.value = hex;
  const hexInput = colorInput.nextElementSibling as HTMLInputElement | null;
  if (hexInput) hexInput.value = hex;
}

/* 绑定颜色选择器与其相邻 HEX 输入框,双向同步 */
function bindColorPicker(colorInput: HTMLInputElement, onChange: (hex: string) => void) {
  const hexInput = colorInput.nextElementSibling as HTMLInputElement | null;
  colorInput.addEventListener('input', () => {
    if (hexInput) hexInput.value = colorInput.value;
    onChange(colorInput.value);
  });
  if (hexInput) {
    hexInput.addEventListener('input', () => {
      let v = hexInput.value.trim();
      if (v && !v.startsWith('#')) v = '#' + v;
      if (/^#[0-9a-fA-F]{6}$/.test(v)) {
        colorInput.value = v.toLowerCase();
        onChange(colorInput.value);
      }
    });
  }
}

/* ---------- 图片图层调色(如位置暴露动画的「百叶窗.png」) ----------
 * 采用「保留原图亮度、替换色相/饱和度」的着色方式,保留百叶窗纹理的明暗质感。 */
/* #rrggbb → HSL。三个分量统一归一化到 0~1(色相不是 0~360、饱和度/亮度不是百分数),
 * 与 Bodymovin 的 0~1 颜色分量保持一致,便于直接参与逐像素着色运算。
 * 灰色(max === min)色相无意义,按 0 返回。 */
function hexToHsl(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let hue: number;
  if (max === r) hue = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) hue = ((b - r) / d + 2) / 6;
  else hue = ((r - g) / d + 4) / 6;
  return [hue, s, l];
}

/* HSL(0~1)→ RGB,返回 0~255 的三个整数,与 hexToHsl 互为逆变换。
 * hue2rgb 是 W3C 定义的分段线性函数;入参 t 可能越界(±1/3 偏移后),所以先做环绕归一化。 */
function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [
    Math.round(hue2rgb(h + 1 / 3) * 255),
    Math.round(hue2rgb(h) * 255),
    Math.round(hue2rgb(h - 1 / 3) * 255),
  ];
}

/* 图片调色缓存:原始图片(百叶窗.png / 百叶窗2.png,约 10544×250)只解码一次,
 * 后续调色从缓存的 ImageData 复制并快速着色,避免每次拖颜色都重新解码。
 * 按 data URI 分别缓存,支持多张纹理(主段百叶窗 + 二次扫描百叶窗2)。 */
const imageTintCaches = new Map<string, { img: HTMLImageElement; data: ImageData }>();

/* 取(并缓存)调色用的原始位图:首次调用时解码图片,并一次性把像素读进 ImageData。
 * 必须走 canvas.getImageData 而不能直接把 <img> 交给 drawImage —— 着色要在 JS 里逐像素改;
 * 图片是 data: URI,画布不会被跨域污染,getImageData 不会抛 SecurityError。
 * 解码或取像素失败时 reject,由调用方打日志,不阻塞后续交互。 */
function getImageTintSource(uri: string): Promise<{ img: HTMLImageElement; data: ImageData }> {
  const cached = imageTintCaches.get(uri);
  if (cached) return Promise.resolve(cached);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('无法创建 2D 上下文');
        ctx.drawImage(img, 0, 0);
        const src = { img, data: ctx.getImageData(0, 0, canvas.width, canvas.height) };
        imageTintCaches.set(uri, src);
        resolve(src);
      } catch (e) {
        reject(e);
      }
    };
    img.onerror = reject;
    img.src = uri;
  });
}

/* 灰度 UI 位图的着色:用「目标色 × 源亮度」逐像素相乘(RGB 分别乘)。
 * 为什么不用 tintImageDataFast(保留亮度、替换色相/饱和度):那套算法保留了源图的饱和度,而这些
 * UI 素材是**纯灰度**的(实测 100% 灰度像素、饱和度 0)—— 灰色的饱和度为 0,换色后仍然是灰的,
 * 表现就是"拖了颜色,画面纹丝不动"。乘色法则天然适配这类"白描边 + 半透明底"的 UI 图:
 *   白色 (255) × 目标色 = 目标色;黑色/暗部保持黑;中间的灰阶变成该色的明暗层次。
 * 换句话说:素材本身的明度层次全部保留,只把"颜色"换成用户选的那个。 */
function tintImageDataMultiply(src: ImageData, hexColor: string): ImageData {
  const out = new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
  const d = out.data;
  const tr = parseInt(hexColor.slice(1, 3), 16) / 255;
  const tg = parseInt(hexColor.slice(3, 5), 16) / 255;
  const tb = parseInt(hexColor.slice(5, 7), 16) / 255;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue; // 全透明像素不必动
    d[i] = d[i] * tr;
    d[i + 1] = d[i + 1] * tg;
    d[i + 2] = d[i + 2] * tb;
  }
  return out;
}

/* 快速着色:整数运算,保留每个像素亮度(HSL 的 L),替换为所选颜色的色相/饱和度 */
function tintImageDataFast(src: ImageData, hexColor: string): ImageData {
  const out = new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
  const d = out.data;
  const [th, ts] = hexToHsl(hexColor);
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const max = r > g ? (r > b ? r : b) : (g > b ? g : b);
    const min = r < g ? (r < b ? r : b) : (g < b ? g : b);
    const l = (max + min) / 2 / 255; // HSL 公式要求 0-1,否则输出溢出钳成白色
    if (ts === 0) {
      const v = Math.round(l * 255);
      d[i] = d[i + 1] = d[i + 2] = v;
    } else {
      const q = l < 0.5 ? l * (1 + ts) : l + ts - l * ts;
      const p = 2 * l - q;
      const hue2rgb = (t: number) => {
        if (t < 0) t += 1;
        if (t > 1) t -= 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
      };
      d[i] = Math.round(hue2rgb(th + 1 / 3) * 255);
      d[i + 1] = Math.round(hue2rgb(th) * 255);
      d[i + 2] = Math.round(hue2rgb(th - 1 / 3) * 255);
    }
  }
  return out;
}

/* 立绘原图是「纯黑 + alpha」的剪影(实测 6 万个不透明像素全是 #000000):
 * 对这种图「保留亮度换色相」(tintImageDataFast)与乘色法都还是黑 —— 表现就是"拖了颜色,画面不动"。
 * 所以先判断是不是剪影,是就把 RGB 整片换成目标色、只保留 alpha(等于给剪影上色);
 * 用户上传的普通图片不是剪影,仍走色相替换,免得细节被压成一块单色。 */
function isBlackSilhouette(src: ImageData): boolean {
  const d = src.data;
  let opaque = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    opaque++;
    if (d[i] + d[i + 1] + d[i + 2] > 24) return false; // 有任何一个亮/彩色像素就不是剪影
  }
  return opaque > 0;
}
/* 给「纯黑剪影 + alpha」上色:RGB 换成目标色,alpha 原样保留 */
function colorizeImageData(src: ImageData, hexColor: string): ImageData {
  const out = new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
  const d = out.data;
  const tr = parseInt(hexColor.slice(1, 3), 16);
  const tg = parseInt(hexColor.slice(3, 5), 16);
  const tb = parseInt(hexColor.slice(5, 7), 16);
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    d[i] = tr;
    d[i + 1] = tg;
    d[i + 2] = tb;
  }
  return out;
}

/* 记录每个文字图层的原始文字与颜色,供重置使用 */
const originalTextState = new Map<number, { text: string; fc: number[] }>();

/* 快照文字图层的原始文字与颜色,供「重置」还原。
 * 必须在任何编辑动作之前调用一次(载入动画时),且写入的是副本 —— 之后改的是同一份 JSON,
 * 不拷贝会让「原始值」跟着一起变、重置失效。键为图层 ind,缺字段时回落 '' / 白色 [1,1,1]。 */
function captureOriginalState(data: any) {
  originalTextState.clear();
  for (const t of collectTextLayers(data)) {
    const layer = findLayerInData(data, t.ind);
    if (!layer) continue;
    const td = layer.t?.d?.k;
    const s = (Array.isArray(td) ? td[0]?.s : td?.s) || {};
    originalTextState.set(t.ind, {
      text: s.t ?? '',
      fc: s.fc ? [...s.fc] : [1, 1, 1],
    });
  }
}

/* 单字符数字位图层(核电站功率动画的五个数字文字层,改名后为「第 N 位」) */
const SINGLE_DIGIT_TEXT_NAMES = new Set(['第一位', '第二位', '第三位', '第四位', '第五位']);
function isSingleDigitTextName(nm: string | undefined): boolean {
  return !!nm && SINGLE_DIGIT_TEXT_NAMES.has(nm);
}

/* 重建右侧信息面板:文档信息(尺寸/帧率/入出点/时长/图层与资源数/字体状态)加三个
 * 可编辑列表(文字、形状、图片)。
 * 每次整段重写 innerHTML,因为列表项随当前动画变化;代价是其中的事件监听与滑块绑定
 * 必须在本函数末尾全部重新挂一遍(见下方各 querySelectorAll)。
 * 字段名按 Bodymovin 规范:ip / op 为入点与出点帧号、fr 为帧率、v 为导出器版本。 */
function updateInfo(data: any) {
  const ip = data.ip ?? 0;
  const op = data.op ?? 0;
  const fr = data.fr ?? 0;
  const dur = fr ? (op - ip) / fr : 0;
  const texts = collectTextLayers(data);
  const assets: any[] = data.assets ?? [];
  const embedded = assets.filter((a) => typeof a.p === 'string' && a.p.startsWith('data:'));
  const fontDefs: any[] = data.fonts?.list ?? [];
  const fonts: string[] = fontDefs.map((f: any) => f.fName).filter(Boolean);
  const embeddedFontCount = fontDefs.filter((f: any) => typeof f.fPath === 'string' && f.fPath.length > 0).length;
  /* 字体状态看「注册结果」,而不是「JSON 里有没有 fPath」:
   * 本仓库字体已按体积考虑从 JSON 剥离成 animations/animation_1/fonts/*.ttf,旧写法只查 fPath,
   * 于是永远显示「未内嵌」,与实际渲染能力无关,反而误导排查方向。 */
  const fontStates: FontLoadState[] = fontDefs.flatMap((f: any) =>
    [f.fFamily, f.fName].filter(Boolean).map((n: string) => fontLoadState.get(n) ?? 'pending')
  );
  const fontStatus = !fonts.length
    ? '—'
    : fontStates.includes('failed')
      ? fonts.join('、') + ' · 加载失败(已回退系统字体)'
      : fontStates.includes('pending')
        ? fonts.join('、') + ' · 加载中'
        : fonts.join('、') + (embeddedFontCount > 0 ? ' · JSON 内嵌字体' : ' · 站点字体文件');

  const items: [string, string][] = [
    /* 编号放第一行:它是这套动画的「身份」,比尺寸 / 帧率更常被用来对号
     * (画廊卡片、顶栏触发器上写的是同一串,见「动画编号」段)。 */
    ['编号', animNoText(animDef()?.no)],
    ['尺寸', data.w + ' × ' + data.h],
    ['帧率', fr + ' fps'],
    ['入点 / 出点', ip + ' / ' + op],
    ['时长', dur.toFixed(2) + ' s'],
    ['图层数', String(data.layers?.length ?? 0)],
    ['资源数', String(assets.length)],
    ['内嵌资源', String(embedded.length)],
    ['字体', fontStatus],
    ['Bodymovin 版本', data.v ?? '—'],
  ];
  /* 信息面板的键值都要过 esc():字体名、版本号等直接来自 JSON,含 < > & 时会破坏表格结构。 */
  infoList.innerHTML = items.map(([k, v]) => '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>').join('');

  textCount.textContent = '· ' + texts.length + ' 个 · 可编辑';
  /* 五个数字位共用「一个」颜色控件:只有排在最前的那一位带取色器(标注为共用),
   * 其余四位只显示文字框与透明度 —— 改这一个颜色,五位一起变(见 onColorChanged)。 */
  let digitColorHostDone = false;
  textList.innerHTML = texts
    .map((t) => {
      const layer = findLayerInData(data, t.ind);
      const td = layer?.t?.d?.k;
      const s = (Array.isArray(td) ? td[0]?.s : td?.s) || {};
      const hex = fcToHex(s.fc);
      /* AE/Bodymovin 用 \r 作为换行符,textarea 只认 \n,回填前必须先转换;
       * rows 按实际行数设置,避免多行文字挤在一行里编辑。 */
      const displayText = String(t.text).replace(/\r/g, '\n');
      const rows = Math.max(1, displayText.split('\n').length);
      // 「第 N 位」是单字符数字位:输入框限一位数字(输入侧过滤 0-9)
      const digit = isSingleDigitTextName(t.nm);
      const digitColorHost = digit && !digitColorHostDone;
      if (digitColorHost) digitColorHostDone = true;
      const colorHtml = digit && !digitColorHost
        ? ''
        : '<label class="t-color-label">' + (digit ? '数字位颜色(五位共用)' : '颜色') +
          ' <input type="color" class="t-color" data-ind="' + t.ind + '" value="' + hex + '" /><input type="text" class="hex-input" value="' + hex + '" spellcheck="false" placeholder="#rrggbb" /></label>';
      return (
        '<li class="text-item">' +
        '<div class="text-item-head">' +
        '<span class="t-name">' + esc(t.nm) + '</span>' +
        '<button class="t-reset" data-ind="' + t.ind + '" type="button" title="重置文字与颜色">' + ICON_RESET + '重置</button>' +
        '</div>' +
        '<textarea class="t-input' + (digit ? ' t-digit' : '') + '" rows="' + rows + '" data-ind="' + t.ind + '"' +
        (digit ? ' data-digit="1" maxlength="1" inputmode="numeric"' : '') + ' spellcheck="false"></textarea>' +
        colorHtml +
        opacitySliderHtml(t.ind, layer) +
        '</li>'
      );
    })
    .join('');
  /* 列表 HTML 是整段重写的,所以每次重建后都要为新的 textarea 重新绑定输入处理;
   * 普通文字层与单字符数字位的校验规则在下面的分支里区分。 */
  textList.querySelectorAll<HTMLTextAreaElement>('.t-input').forEach((ta) => {
    const ind = Number(ta.dataset.ind);
    const target = texts.find((t) => t.ind === ind);
    const currentText = target ? String(target.text).replace(/\r/g, '\n') : '';
    if (target) ta.value = currentText;
    if (ta.dataset.digit === '1') {
      /* 单字符数字位:只允许一位数字 0-9,并**允许清空**(把数字删掉)。
       * 非数字字符不接受,回退到上一次有效值;留空则按空文字应用。 */
      let lastVal = currentText;
      ta.addEventListener('input', () => {
        const raw = ta.value;
        if (raw === '') {
          lastVal = '';
          onTextEdited(ind, '');
          return;
        }
        const v = raw.replace(/[^0-9]/g, '').slice(-1);
        if (!v) {
          ta.value = lastVal;
          return;
        }
        if (raw !== v) ta.value = v;
        lastVal = v;
        onTextEdited(ind, v);
      });
      return;
    }
    ta.addEventListener('input', () => onTextEdited(ind, ta.value));
  });
  textList.querySelectorAll<HTMLInputElement>('.t-color').forEach((ci) => {
    bindColorPicker(ci, (hex) => onColorChanged(Number(ci.dataset.ind), hex));
  });
  textList.querySelectorAll<HTMLButtonElement>('.t-reset').forEach((btn) => {
    btn.addEventListener('click', () => onResetText(Number(btn.dataset.ind)));
  });
  bindOpacitySliders(textList);

  renderShapeList(data);

  /* 预设(只有大战场弹窗动画有):重建后刷新选中态 —— 判据是「图标与两行文字与哪条预设完全一致」,
   * 所以手动改过文字 / 图标之后高亮会自己消失,不需要额外维护状态。 */
  if (!presetSection.hidden) renderBattlefieldPresets();

  if (fonts.length) {
    if (fontStates.includes('failed')) {
      setStatus('字体加载失败(' + lastFontWarnings.slice(0, 2).join('; ') + '),预览文字已回退系统字体', true);
    } else if (fontStates.includes('pending')) {
      setStatus('字体加载中…');
    } else {
      setStatus(
        (embeddedFontCount > 0 ? '自定义字体已从 JSON 内嵌文件加载: ' : '自定义字体已加载(站点字体文件): ') + fonts.join('、')
      );
    }
  }
}

/* ---------- 图层查找与「预合成内部图层」的编号 ---------- */
/* 按图层 ind 深度查找图层(含图层自己内嵌的 layers 数组),找不到返回 null。
 * ind 在侧栏 HTML 里以 data-ind 传递(字符串),调用方需先 Number() 转换。
 * 不做 ind → layer 的常驻索引:每次编辑都会改写 JSON 结构,缓存容易失效,而层级本身很浅。 */
function findLayerByInd(layers: any[], ind: number): any | null {
  for (const l of layers ?? []) {
    if (l.ind === ind) return l;
    if (Array.isArray(l.layers)) {
      const found = findLayerByInd(l.layers, ind);
      if (found) return found;
    }
  }
  return null;
}

/* ---------- 预合成内容(data.assets[] 里的合成) ----------
 * Bodymovin 把预合成的内容放在 data.assets[] 里(顶层用 refId 引用),那些图层不在 data.layers 上,
 * 而且它们的 ind 只在**自己那个合成内**唯一 —— 例:任务弹窗动画的预合成「框」里也有 ind 1/2/3,
 * 与顶层 ind 直接撞号。侧栏所有编辑控件都用 data-ind 回查图层,撞号就会改错层。
 * 因此载入时把「被引用到的预合成」内部图层 ind 整体平移到独立号段(PRECOMP_IND_BASE),
 * 同一合成内的 parent(父子关系)与 tp(遮罩源)一起平移:这两者都只在合成内解析,
 * lottie 的渲染结果不受影响(有逐像素对比验证)。平移是幂等的(已平移过就跳过)。
 * ⚠ 每份预合成必须各占**一段**(见 normalizePrecompInds 里的 stride),不能都只加同一个 PRECOMP_IND_BASE:
 * 那样 comp_0 / comp_1 / comp_2 的第一层都会变成 100001,彼此继续撞号 —— 侧栏按 ind 回查图层时
 * 永远命中排在前面那一份里的同号图层,改字 / 改色静默写到别的层上(物品搜索动画实测:改物品名无效)。 */
const PRECOMP_IND_BASE = 100000;
/* 图层名里标注来源合成,便于在侧栏区分(顶层图层保持原样) */
const PRECOMP_NAME_SEP = ' › ';

/* 被引用的预合成 id(递归:预合成里还能再引用预合成) */
function referencedPrecompIds(data: any): Set<string> {
  const ids = new Set<string>();
  const byId = new Map<string, any>();
  for (const a of data?.assets ?? []) if (Array.isArray(a?.layers)) byId.set(String(a.id), a);
  const queue: any[] = [data?.layers ?? []];
  while (queue.length) {
    const layers = queue.pop() as any[];
    for (const l of layers ?? []) {
      if (Array.isArray(l?.layers)) queue.push(l.layers);
      const ref = l?.refId;
      if (typeof ref === 'string' && byId.has(ref) && !ids.has(ref)) {
        ids.add(ref);
        queue.push(byId.get(ref).layers);
      }
    }
  }
  return ids;
}

/* 被引用的预合成资源对象(顺序与 assets 一致) */
function referencedPrecompAssets(data: any): any[] {
  const ids = referencedPrecompIds(data);
  return (data?.assets ?? []).filter((a: any) => Array.isArray(a?.layers) && ids.has(String(a.id)));
}

/* 平移一个集合内所有图层的 ind / parent / tp(递归图层的 layers 数组)。 */
function offsetCompositionInds(layers: any[], delta: number) {
  const map = new Map<number, number>();
  const collect = (ls: any[]) => {
    for (const l of ls ?? []) {
      if (typeof l?.ind === 'number') map.set(l.ind, l.ind + delta);
      if (Array.isArray(l?.layers)) collect(l.layers);
    }
  };
  collect(layers);
  const apply = (ls: any[]) => {
    for (const l of ls ?? []) {
      if (typeof l?.ind === 'number' && map.has(l.ind)) l.ind = map.get(l.ind) as number;
      if (typeof l?.parent === 'number' && map.has(l.parent)) l.parent = map.get(l.parent) as number;
      if (typeof l?.tp === 'number' && map.has(l.tp)) l.tp = map.get(l.tp) as number;
      if (Array.isArray(l?.layers)) apply(l.layers);
    }
  };
  apply(layers);
}

/* 载入时调用一次:把被引用的预合成内部 ind 挪到**各自独立的号段**(幂等)。
 * 段长 stride = 所有预合成里的最大 ind + 1(下限 1000),第 i 份预合成的偏移是
 * PRECOMP_IND_BASE + i × stride —— 这样任意两份合成的号段都不相交,侧栏的 data-ind 才能唯一回查到图层。
 * 已平移过的数据(同一份数据被重复载入)按「有没有 >= PRECOMP_IND_BASE 的 ind」跳过,结果不变。 */
function normalizePrecompInds(data: any) {
  const comps = referencedPrecompAssets(data);
  let maxInd = 0;
  const scan = (ls: any[]) => {
    for (const l of ls ?? []) {
      if (typeof l?.ind === 'number' && l.ind < PRECOMP_IND_BASE) maxInd = Math.max(maxInd, l.ind);
      if (Array.isArray(l?.layers)) scan(l.layers);
    }
  };
  for (const a of comps) scan(a.layers ?? []);
  const stride = Math.max(1000, maxInd + 1);
  comps.forEach((a, i) => {
    const layers: any[] = a.layers ?? [];
    if (layers.some((l: any) => (l?.ind ?? 0) >= PRECOMP_IND_BASE)) return; // 已平移过
    offsetCompositionInds(layers, PRECOMP_IND_BASE + i * stride);
  });
}

/* ---------- 字形表(chars)兜底 ----------
 * 部分导出会带上「字形轮廓表」(Bodymovin 的 Include Glyphs 选项),里面**只烘焙了导出那一刻用到的字**。
 * lottie 一旦发现有 chars 就走「按字查表、画轮廓」这条路(见 lottie.js 的 usesGlyphs):
 * 查不到的字由 getCharData 返回 emptyChar → 画成空路径 —— 表现就是**用户一改字,新字整段消失**。
 * 站点已经把工程字体注册好了(见 loadEmbeddedFonts),所以这里做一次判定:
 *   • 字表盖得住当前所有文字 → 保留 chars(字形与 AE 完全一致,不改现状);
 *   • 盖不住(用户改了字) → 丢掉 chars,退回浏览器文本引擎(同一套字体,肉眼一致,且随便改字都不会消失)。
 * 每次 loadData 都会重新判定一次:第一次改字丢掉后,后续重建都直接走浏览器文本,不会来回闪。 */
function glyphTableUncovered(data: any): boolean {
  const list: any[] = Array.isArray(data?.chars) ? data.chars : [];
  if (!list.length) return false;
  const covered = new Set(list.map((c: any) => c.ch + '|' + c.style + '|' + c.fFamily));
  const styleOf = new Map<string, string>();
  const familyOf = new Map<string, string>();
  for (const f of data?.fonts?.list ?? []) {
    if (f?.fName) { styleOf.set(f.fName, f.fStyle); familyOf.set(f.fName, f.fFamily); }
    if (f?.fFamily && !familyOf.has(f.fFamily)) { familyOf.set(f.fFamily, f.fFamily); styleOf.set(f.fFamily, f.fStyle); }
  }
  let uncovered = false;
  walkEditableLayers(data, (l) => {
    if (uncovered || l.ty !== 5) return;
    const k = l.t?.d?.k;
    const docs = Array.isArray(k) ? k.map((kf: any) => kf?.s) : [k?.s];
    for (const doc of docs) {
      if (!doc || typeof doc.t !== 'string') continue;
      const style = styleOf.get(doc.f) ?? doc.f;
      const family = familyOf.get(doc.f) ?? doc.f;
      for (const ch of doc.t) {
        if (ch === '\r' || ch === '\n' || ch === '\u0003') continue; // 换行符不查表
        if (!covered.has(ch + '|' + style + '|' + family)) { uncovered = true; return; }
      }
    }
  });
  return uncovered;
}

/* 判定的「执行」版本:字表盖不住当前文字时把 chars 整张删掉,退回浏览器文本引擎。
 * 返回是否真的删了(调用方据此决定能不能走即时改字通道,见 liveApplyText)。 */
function dropCharsIfUncovered(data: any): boolean {
  if (!glyphTableUncovered(data)) return false;
  delete data.chars;
  console.info('[text] 字形表盖不住当前文字,已退回浏览器字体渲染(改字不会消失)');
  return true;
}

/* 这套动画「出厂时」是否带字形表(chars)。
 * 用途:判断改字后导出的画面还能不能交给 canvas 渲染器 —— canvas 渲染器的文字是拿 chars 里的
 * 字形轮廓直接画路径的(见 patchCanvasTextElement 的注释),chars 一旦被 dropCharsIfUncovered 删掉,
 * 它一个字都画不出来,而且会把渲染器自己的透明度/变换状态带歪,整帧直接变成空白
 * (实测:改字后导出透明 AVI 全透明、导出 MP4 只剩背景色,详见 needsSvgRasterForEditedText)。
 * 只记**首次载入**时的值:改字会把 chars 整张删掉,若每次载入都重记,第二次进入这套动画就会把
 * 「本来带字形表」记成「不带」,判定随即失效。
 * 为什么需要「出厂」而不是「当前」:撤离 / 位置暴露 / 核电站三套从 AE 导出时就只带 TTF(fPath)、
 * 根本没有 chars,它们的文字一直由浏览器文本引擎绘制、canvas 路径本来就正常 ——
 * 这类动画不该因为判据缺失被拖进逐帧光栅化(它们动辄上千帧,光栅化会慢一个数量级)。 */
const animHadGlyphTable = new Map<string, boolean>();

/* 在「顶层 + 被引用的预合成」里按 ind 找图层 —— 侧栏编辑统一走这里。 */
function findLayerInData(data: any, ind: number): any | null {
  const hit = findLayerByInd(data?.layers, ind);
  if (hit) return hit;
  for (const a of referencedPrecompAssets(data)) {
    const found = findLayerByInd(a.layers, ind);
    if (found) return found;
  }
  return null;
}

/* 遍历「顶层 + 被引用的预合成」里的全部图层;回调第二参是该图层所属预合成的名字(顶层为空串)。
 * 为什么必须去重:lottie 的 completeData 会把预合成的图层数组**内联**到引用它的图层上
 * (顶层「框」图层会多出一个 layers 字段,指向 assets 里同一个数组、同一批对象),
 * 不去重的话预合成内容会被走两遍 —— 列表出现重复项,而且一份带前缀一份不带。 */
function walkEditableLayers(data: any, cb: (layer: any, precompName: string) => void) {
  /* 先记录「哪些图层属于哪个预合成」:内联副本与 assets 里是同一批对象,所以按对象身份就能识别来源,
   * 即使列表是从顶层开始遍历的,也能给它们带上正确的合成名前缀。 */
  const precompOf = new Map<any, string>();
  const mark = (layers: any[], id: string) => {
    for (const l of layers ?? []) {
      if (!l) continue;
      if (!precompOf.has(l)) precompOf.set(l, id);
      if (Array.isArray(l.layers)) mark(l.layers, id);
    }
  };
  const assets = referencedPrecompAssets(data);
  for (const a of assets) mark(a.layers ?? [], String(a.id));

  const seen = new Set<any>();
  const walk = (layers: any[]) => {
    for (const l of layers ?? []) {
      if (!l || seen.has(l)) continue;
      seen.add(l);
      cb(l, precompOf.get(l) ?? '');
      if (Array.isArray(l?.layers)) walk(l.layers);
    }
  };
  walk(data?.layers);
  for (const a of assets) walk(a.layers);
}

/* 列表里显示的图层名:预合成内容加「合成名 › 」前缀,顶层保持原名。 */
function displayLayerName(nm: string | undefined, precompName: string): string {
  const base = nm || '(未命名)';
  return precompName ? precompName + PRECOMP_NAME_SEP + base : base;
}

/* 侧栏里**不列出**的图层(只影响编辑列表,画面照常渲染)。
 * 判据按「当前动画 + 图层所属预合成 / 图层名」,不写死 ind(AE 重新导出后 ind 会变):
 *   • 首领入侵/曼德尔砖标题动画的 comp_0 / comp_1 是 HUD 的内部组件(遮罩源、框、扫描条),
 *     逐个列出来只会把侧栏拉长;整块收起后只留顶层可编辑层;
 *   • 同一套动画顶层的「形状图层 25」是一层纯黑垫片,改色 / 透明度在画面上都看不出效果,
 *     列出来反而让人以为能调,所以同样不列。
 * 其它动画不受影响(返回 false,列表照旧)。 */
function isEditorHiddenLayer(layer: any, precompName: string, key: string = currentAnimKey): boolean {
  if (key !== 'mandelbrick') return false;
  if (precompName === 'comp_0' || precompName === 'comp_1') return true;
  return !precompName && String(layer?.nm ?? '').replace(/\s+/g, '') === '形状图层25';
}

/* ---------- 文字编辑 ---------- */

/* 文字对齐由动画数据的 j 字段原生处理(lottie 每帧按实际文字宽度对齐):
 * - j=2 居中:文本绕锚点(即父级定位点)居中,任意自定义文字宽度都保持居中;
 * - j=0 左对齐:文本从锚点(固定左边缘)起向右排,任意自定义文字宽度都保持左对齐。
 * 因此编辑文字时不再需要挪动锚点(旧逻辑会让左对齐文字随宽度变化而漂移)。 */
function setLayerText(layer: any, newText: string) {
  const td = layer?.t?.d?.k;
  if (!td) return;
  // 统一换行为 AE/Bodymovin 使用的 \r
  const normalized = newText.replace(/\r\n|\r|\n/g, '\r');
  if (Array.isArray(td)) {
    for (const kf of td) if (kf.s) kf.s.t = normalized;
  } else if (td.s) {
    td.s.t = normalized;
  }
}

/* 文字编辑的写回入口:写数据 → 即时改画面 → 同步底框宽度 → 防抖提交重建。
 * 顺序不能反:必须先把新文字写进数据,即时通道与随后的重建才能拿到同一份内容。
 * 即时通道只更新那一个文字层(liveApplyText),所以每敲一个字当帧可见;
 * 完整重建延后 180ms(见 scheduleTextRebuild),把底框宽度、字形表等需要重建的量对齐。 */
function onTextEdited(ind: number, newText: string) {
  if (!currentData) return;
  const layer = findLayerInData(currentData, ind);
  if (!layer) return;
  setLayerText(layer, newText);
  liveApplyText(currentData, layer, anim, newText);
  adaptDikuangWidth(); // 文字宽度变化 → 底框宽度同步
  adaptMaptitlePlateWidth(); // 地图标题动画:底框/描边跟着文字宽度走(只增不减)
  refreshBattlefieldPresetHighlight(); // 改字后预设可能就不再匹配了(只重画预设列表,不动输入框)
  scheduleTextRebuild(); // 提交重建:保留当前帧/播放状态/缩放
}

/* 写入文字颜色。fc 是 0~1 的三(四)分量数组(见 hexToFc),不能直接存 0~255。
 * 与 setLayerText 一样要兼容「关键帧数组」和「静态文档」两种结构,并写入新拷贝的数组,
 * 避免多个图层共享同一个数组引用。 */
function setLayerColor(layer: any, hex: string) {
  const td = layer?.t?.d?.k;
  if (!td) return;
  const fc = hexToFc(hex);
  if (Array.isArray(td)) {
    for (const kf of td) if (kf.s) kf.s.fc = [...fc];
  } else if (td.s) {
    td.s.fc = [...fc];
  }
}

/* 五个数字位视为同一组:颜色统一(改其中任意一个 = 五个一起改),文字各自独立 */
function digitTextLayers(data: any): any[] {
  return (data?.layers ?? []).filter((l: any) => l?.ty === 5 && isSingleDigitTextName(l.nm));
}

/* 同步侧栏里其它数字位的颜色控件(拖动取色器时保持显示一致) */
function syncDigitColorInputs(hex: string, exceptInd?: number) {
  for (const ci of textList.querySelectorAll<HTMLInputElement>('.t-color')) {
    const ciInd = Number(ci.dataset.ind);
    if (ciInd === exceptInd) continue;
    const l = currentData ? findLayerInData(currentData, ciInd) : null;
    if (l && isSingleDigitTextName(l.nm)) setColorPickerValue(ci, hex);
  }
}

/* 文字颜色编辑入口。普通文字层只改自己;「第 N 位」数字位视为同一组,改一个五位一起改,
 * 并同步侧栏其余行的取色器显示,否则同一屏上的数字会出现两种颜色。
 * 取色器是连续型输入,走节流重建(scheduleHotRebuild),拖动过程中画面持续跟着变。 */
function onColorChanged(ind: number, hex: string) {
  if (!currentData) return;
  const layer = findLayerInData(currentData, ind);
  if (!layer) return;
  // 数字位:一个改色 → 五个一起改(并同步侧栏其它行的取色器)
  const group = isSingleDigitTextName(layer.nm) ? digitTextLayers(currentData) : [layer];
  for (const l of group) setLayerColor(l, hex);
  if (group.length > 1) syncDigitColorInputs(hex, ind);
  scheduleHotRebuild();
}

/* 把某个文字图层的文字、颜色、不透明度还原到快照值,并把侧栏控件同步回原始值
 * (textarea 内容、取色器与相邻 HEX 输入框)。数字位连同其余四位一起还原颜色。 */
function onResetText(ind: number) {
  if (!currentData) return;
  const orig = originalTextState.get(ind);
  if (!orig) return;
  const layer = findLayerInData(currentData, ind);
  if (!layer) return;
  setLayerText(layer, orig.text);
  // 数字位同组:颜色也一起还原,避免「重置一个」后五个颜色不一致
  const resetHex = fcToHex(orig.fc);
  if (isSingleDigitTextName(layer.nm)) {
    for (const l of digitTextLayers(currentData)) setLayerColor(l, resetHex);
    syncDigitColorInputs(resetHex, ind);
  } else {
    setLayerColor(layer, resetHex);
  }
  resetLayerOpacity(ind);
  adaptDikuangWidth(); // 文字恢复原宽 → 底框恢复基准宽
  adaptMaptitlePlateWidth(); // 地图标题动画:文字回到基准宽度 → 衬板也回到基准宽
  refreshBattlefieldPresetHighlight(); // 文字被还原 → 预设高亮可能要跟着变
  // 同步 UI
  const ta = textList.querySelector<HTMLTextAreaElement>('.t-input[data-ind="' + ind + '"]');
  if (ta) ta.value = String(orig.text).replace(/\r/g, '\n');
  const ci = textList.querySelector<HTMLInputElement>('.t-color[data-ind="' + ind + '"]');
  if (ci) setColorPickerValue(ci, fcToHex(orig.fc));
  reRenderPreservingState(); // 重置是一次性动作,立即重建(双缓冲,不会闪)
}

/* ---------- 主题颜色(两个颜色值统一替换) ----------
 * 这套素材的配色归成两族(两个颜色值):A 族出厂 #77B0F0、B 族出厂 #78C5F3。
 * 侧栏给两个色块,改一次就把**当前动画里等于该颜色值的所有出现**(不论它落在填充 fl 还是描边 st)
 * 一起换掉,含预合成内部 —— 用于整体换主题色。
 * 判据是「该族当前的颜色值」而不是写死的出厂值:改过一次之后数据里的颜色已经变了,
 * 下一次替换要从新颜色继续,所以状态记在 themeFillCurrent / themeStrokeCurrent 里。
 * 静态色与带关键帧的颜色都覆盖;文字颜色(fc)与图片调色不在这两族的范围内。 */
const THEME_FILL_DEFAULT = '#77b0f0';
const THEME_STROKE_DEFAULT = '#78c5f3';
let themeFillCurrent = THEME_FILL_DEFAULT;
let themeStrokeCurrent = THEME_STROKE_DEFAULT;

/* 归一化:#RRGGBB → #rrggbb,便于比较(数据里大小写混用) */
function normHex(hex: string | null | undefined): string {
  return String(hex || '').trim().toLowerCase();
}

/* 把一处颜色属性里与 from 相同的静态色/关键帧色换成 to,返回替换次数。
 * onReplace(c, before):真的换过时回调一次,交出这个颜色项与它**换之前**的 k(深拷贝)。
 * 「动画主题色」靠它记录"改过哪些项、原来是什么",这样「重置为默认色」只还原被它碰过的那些项 ——
 * 而不是按颜色值反查一遍(主题色若恰好等于素材里的另一种颜色,例如纯白描边,按值还原会误伤)。 */
function replaceShapeColorValue(c: any, from: string, to: string, onReplace?: (c: any, before: any) => void): number {
  if (!c) return 0;
  let n = 0;
  let before: any = null;
  if (c.a === 0) {
    if (Array.isArray(c.k) && c.k.length >= 3 && normHex(fcToHex(c.k)) === from) {
      if (onReplace) before = JSON.parse(JSON.stringify(c.k));
      c.k = hexToFc(to, c.k);
      n++;
    }
  } else if (Array.isArray(c.k)) {
    for (const kf of c.k) {
      const v = Array.isArray(kf?.s) ? kf.s : Array.isArray(kf?.e) ? kf.e : null;
      if (v && v.length >= 3 && normHex(fcToHex(v)) === from) {
        if (onReplace && !before) before = JSON.parse(JSON.stringify(c.k));
        const next = hexToFc(to, v);
        for (let i = 0; i < 3; i++) v[i] = next[i];
        n++;
      }
    }
  }
  if (n && onReplace) onReplace(c, before);
  return n;
}

/* 统计当前动画里「等于 hex(小写 #rrggbb)的形状颜色」有多少处(用于显示计数与决定区块是否出现)。
 * 填充与描边一起算、静态色与关键帧色都算 —— 与替换的口径保持一致。
 * 蒙版源图层(td=1)不参与:它们不渲染,填充色往往是绿色占位色,扫进来只会在"主题色恰好是绿色"时误伤。 */
function countShapeColorHex(data: any, hex: string): number {
  let n = 0;
  walkEditableLayers(data, (l) => {
    if (l.ty !== 4 || l.td === 1) return;
    const walkItems = (items: any[]) => {
      for (const it of items ?? []) {
        if (it.ty === 'fl' || it.ty === 'st') {
          const c = it.c;
          if (c?.a === 0 && Array.isArray(c.k)) {
            if (normHex(fcToHex(c.k)) === hex) n++;
          } else if (c?.a === 1 && Array.isArray(c.k)) {
            for (const kf of c.k) {
              const v = Array.isArray(kf?.s) ? kf.s : null;
              if (v && normHex(fcToHex(v)) === hex) n++;
            }
          }
        }
        if (Array.isArray(it.it)) walkItems(it.it);
      }
    };
    walkItems(l.shapes);
  });
  return n;
}

/* 把当前动画里**所有等于 from 的形状颜色**换成 to,返回替换处数。填充与描边都换 ——
 * 同一族颜色在这几套素材里两种位置都出现过;蒙版源图层不渲染,跳过(理由见 countShapeColorHex)。
 * 「主题颜色」与「动画主题色」两个区块共用这两个函数,判据只有「颜色值」一个。 */
function replaceShapeColorHex(data: any, from: string, to: string, onReplace?: (c: any, before: any) => void): number {
  let n = 0;
  walkEditableLayers(data, (l) => {
    if (l.ty !== 4 || l.td === 1) return;
    const walkItems = (items: any[]) => {
      for (const it of items ?? []) {
        if (it.ty === 'fl' || it.ty === 'st') n += replaceShapeColorValue(it.c, from, to, onReplace);
        if (Array.isArray(it.it)) walkItems(it.it);
      }
    };
    walkItems(l.shapes);
  });
  return n;
}

/* 统计当前动画里两族颜色各有多少处(用于显示计数与决定区块是否出现)。
 * 按「颜色值」统计,不区分它落在填充还是描边上 —— 与替换的口径保持一致。 */
function countThemeColors(data: any): { fill: number; stroke: number } {
  return { fill: countShapeColorHex(data, themeFillCurrent), stroke: countShapeColorHex(data, themeStrokeCurrent) };
}

/* 把某一族颜色值整族换掉(kind: 'fill' | 'stroke' 只是标识哪一族),返回替换处数。 */
function applyThemeColor(kind: 'fill' | 'stroke', hex: string): number {
  if (!currentData) return 0;
  const from = kind === 'fill' ? themeFillCurrent : themeStrokeCurrent;
  const to = normHex(hex);
  if (!/^#[0-9a-f]{6}$/.test(to) || to === from) return 0;
  const n = replaceShapeColorHex(currentData, from, to);
  if (kind === 'fill') themeFillCurrent = to;
  else themeStrokeCurrent = to;
  return n;
}

/* 同步两个色块的显示值与计数(切换动画、改色之后都要刷新) */
function syncThemeSection(data: any = currentData) {
  setColorPickerValue(themeFill, themeFillCurrent);
  setColorPickerValue(themeStroke, themeStrokeCurrent);
  const c = data ? countThemeColors(data) : { fill: 0, stroke: 0 };
  themeCount.textContent = '· 默认填充色 ' + c.fill + ' 处 / 描边默认色 ' + c.stroke + ' 处';
  themeSection.hidden = !(c.fill || c.stroke);
  void btnThemeReset;
}

/* 应用并重建(色块拖动会连续触发:走节流重建,拖动过程中画面持续跟着变) */
function onThemeColorChanged(kind: 'fill' | 'stroke', hex: string) {
  const n = applyThemeColor(kind, hex);
  if (!n) { syncThemeSection(); return; }
  syncThemeSection();
  syncShapeColorInputs(); // 形状图层列表里的取色器跟着换(改的是正在显示的颜色,控件不能停在旧值)
  setStatus((kind === 'fill' ? '默认填充颜色' : '描边默认颜色') + '已改为 ' + normHex(hex).toUpperCase() + '(共替换 ' + n + ' 处)');
  scheduleHotRebuild();
}
bindColorPicker(themeFill, (hex) => onThemeColorChanged('fill', hex));
bindColorPicker(themeStroke, (hex) => onThemeColorChanged('stroke', hex));
btnThemeReset.addEventListener('click', () => {
  let n = 0;
  n += applyThemeColor('fill', THEME_FILL_DEFAULT);
  n += applyThemeColor('stroke', THEME_STROKE_DEFAULT);
  syncThemeSection();
  syncShapeColorInputs();
  setStatus(n ? '主题颜色已恢复为 #77B0F0 / #78C5F3' : '主题颜色已经是默认值');
  if (n) reRenderPreservingState();
});

/* ---------- 动画主题色(仅 #009 首领入侵/曼德尔砖标题动画) ----------
 * 这套素材的红白 HUD 只用一个设计红:出厂 #ff3d3b。实测 19 处(15 处描边 + 4 处填充),
 * 全是静态色;另一族 #ff0000 是 AE 的「不可见底」占位色(见 hideShapeFill 的规则①)不参与配色,
 * 改它看不出效果,所以主题色只管 #ff3d3b 这一族。
 * 用法与「主题颜色」完全相同:侧栏一个色块,改一次就把当前动画里**所有等于该颜色值**的填充与描边
 * (含预合成内部)一起换掉。
 * 判据同样记「该族当前的颜色值」(mandelThemeCurrent)而不是写死的出厂值 —— 改过一次之后数据里的
 * 颜色已经变了,下一次替换要从新颜色继续;否则第二次拖取色器会一处都替换不到。
 * 交互上的一处取舍:单个形状图层点「重置」还原的是**载入时的原始色**(originalShapeState),
 * 不是当前主题色 —— 与「主题颜色」区的口径一致,免得"重置"变成"再套一次主题色"。 */
const MANDEL_THEME_DEFAULT = '#ff3d3b';
let mandelThemeCurrent = MANDEL_THEME_DEFAULT;

/* 这一族颜色在当前数据里还有多少处(决定区块是否出现、显示计数) */
function countMandelThemeColors(data: any): number {
  return data ? countShapeColorHex(data, mandelThemeCurrent) : 0;
}

/* 主题色「改过哪些颜色项、原来是什么」—— 只给「重置为默认色」用,让还原是**精确**的:
 * 记下每个被改过的颜色项(填充/描边条目对象 c 的身份)与它改动前的 k(深拷贝),以及最近一次改动后的快照。
 * 为什么不能按颜色值反查着还原:主题色完全可能恰好等于素材里已有的另一种颜色(例如纯白描边 #ffffff),
 * 按值反查会把"本来就是这个颜色、主题色从没碰过"的地方一起改掉 —— 那是真的毁素材。
 * 一键重置(数据整个换掉)时必须清空,见 resetAnimEditState。 */
const mandelThemeTouched = new Map<any, { before: any; after: string }>();

/* 整族替换:返回替换处数(0 = 没得换,调用方据此决定要不要提示)
 * 只有 #009 用得上,所以额外守一道 currentAnimKey,免得别处误调把别的动画配色改掉。 */
function applyMandelThemeColor(hex: string): number {
  if (!currentData || currentAnimKey !== 'mandelbrick') return 0;
  const to = normHex(hex);
  if (!/^#[0-9a-f]{6}$/.test(to) || to === mandelThemeCurrent) return 0;
  const n = replaceShapeColorHex(currentData, mandelThemeCurrent, to, (c, before) => {
    const rec = mandelThemeTouched.get(c);
    /* 第一次碰到它:before 是它出厂的颜色(之后连续改色都以这次为基准);之后只更新 after 快照 */
    if (rec) rec.after = JSON.stringify(c.k);
    else mandelThemeTouched.set(c, { before, after: JSON.stringify(c.k) });
  });
  mandelThemeCurrent = to;
  return n;
}

/* 「重置为默认色」:只把主题色**真的改过**的颜色项还原成改动前的值,返回还原处数。
 * 每一项还要比一次快照:期间被用户用「形状图层」逐个手改过的项不还原(那是用户的选择,不能被主题色覆盖)。
 * 最后把族值复位成出厂红、清空记录。 */
function resetMandelThemeColor(): number {
  let n = 0;
  for (const [c, rec] of mandelThemeTouched) {
    if (!c || JSON.stringify(c.k) !== rec.after) continue; // 手改过:跳过
    c.k = JSON.parse(JSON.stringify(rec.before));
    n++;
  }
  mandelThemeTouched.clear();
  mandelThemeCurrent = MANDEL_THEME_DEFAULT;
  return n;
}

/* 同步色块显示值与计数(切换动画、改色之后都要刷新) */
function syncMandelThemeSection(data: any = currentData) {
  const on = currentAnimKey === 'mandelbrick';
  const n = on ? countMandelThemeColors(data) : 0;
  setColorPickerValue(mandelThemeColor, mandelThemeCurrent);
  mandelThemeCount.textContent = '· ' + n + ' 处';
  /* 计数为 0 就不出现:要么不是这套动画,要么这一族颜色已经被改成别的值(例如被单个图层逐个改掉),
   * 这时留一个"改了也看不到效果"的色块同样是误导。 */
  mandelThemeSection.hidden = !(on && n > 0);
}

function onMandelThemeColorChanged(hex: string) {
  const n = applyMandelThemeColor(hex);
  syncMandelThemeSection();
  if (!n) return;
  syncShapeColorInputs();
  setStatus('动画主题色已改为 ' + normHex(hex).toUpperCase() + '(共替换 ' + n + ' 处)');
  scheduleHotRebuild();
}
bindColorPicker(mandelThemeColor, (hex) => onMandelThemeColorChanged(hex));
btnMandelThemeReset.addEventListener('click', () => {
  const n = resetMandelThemeColor();
  syncMandelThemeSection();
  syncShapeColorInputs();
  if (!n) { setStatus('动画主题色已经是 #FF3D3B'); return; }
  setStatus('动画主题色已恢复为 #FF3D3B(共还原 ' + n + ' 处)');
  reRenderPreservingState();
});

/* 形状图层列表里各取色器的值按当前数据回刷。
 * 主题色/主题颜色是「整族替换」,一次会改掉十几个图层 —— 但**只改控件值,不重建列表**:
 * 列表 HTML 整段重写会把正在拖动的那个取色器换掉,拖动直接断掉(见 renderShapeList)。
 * 只回刷列表里确实存在的控件(占位色被 hideShapeFill / hideShapeStroke 隐藏的项没有控件)。 */
function syncShapeColorInputs(data: any = currentData) {
  if (!data) return;
  for (const s of shapeLayerColorInfo(data)) {
    const fillHex = s.fill ? fcToHex(s.fill) : null;
    const strokeHex = s.stroke ? fcToHex(s.stroke) : null;
    const fi = shapeList.querySelector<HTMLInputElement>('.s-fill[data-ind="' + s.ind + '"]');
    if (fi && fillHex) setColorPickerValue(fi, fillHex);
    const si = shapeList.querySelector<HTMLInputElement>('.s-stroke[data-ind="' + s.ind + '"]');
    if (si && strokeHex) setColorPickerValue(si, strokeHex);
  }
}

/* ---------- 形状图层颜色 ---------- */
/* 深度收集形状图层内的填充项(ty 'fl')与描边项(ty 'st'),含组内嵌套(it.it)。
 * 返回的是 JSON 里的原始对象引用,调用方直接原地改 c.k 即可。 */
function collectShapeFillsStrokes(shapes: any[]): { fills: any[]; strokes: any[] } {
  const fills: any[] = [];
  const strokes: any[] = [];
  const walk = (items: any[]) => {
    for (const it of items ?? []) {
      if (it.ty === 'fl') fills.push(it);
      else if (it.ty === 'st') strokes.push(it);
      if (Array.isArray(it.it)) walk(it.it);
    }
  };
  walk(shapes);
  return { fills, strokes };
}

/* 汇总每个形状图层的可编辑颜色:填充/描边各取第一个,且只接受静态色(c.a === 0)。
 * 带关键帧的颜色不提供编辑 —— 只改单值会破坏整条颜色动画,宁可不显示控件。
 * 返回的 fill / stroke 是原始数组引用,null 表示该图层没有对应属性。 */
function shapeLayerColorInfo(data: any): { ind: number; nm: string; fill: number[] | null; stroke: number[] | null }[] {
  const out: { ind: number; nm: string; fill: number[] | null; stroke: number[] | null }[] = [];
  walkEditableLayers(data, (l, precompName) => {
    if (l.ty !== 4) return;
    if (l.td === 1) return; // 轨道蒙版源图层不渲染,无需编辑颜色(如位置暴露动画的「底框」)
    if (isEditorHiddenLayer(l, precompName)) return; // 侧栏不列出的图层(见 isEditorHiddenLayer)
    const { fills, strokes } = collectShapeFillsStrokes(l.shapes);
    const fill = fills.length > 0 && fills[0].c?.a === 0 ? fills[0].c.k : null;
    const stroke = strokes.length > 0 && strokes[0].c?.a === 0 ? strokes[0].c.k : null;
    out.push({ ind: l.ind, nm: displayLayerName(l.nm, precompName), fill, stroke });
  });
  return out;
}

const originalShapeState = new Map<number, { fill: number[] | null; stroke: number[] | null }>();

/* 快照形状图层的原始填充/描边色,供「重置颜色」还原(与文字快照同理,写的是副本)。
 * 属性不存在时存 null,重置时跳过,避免凭空给图层加出一个填充或描边。 */
function captureOriginalShapeState(data: any) {
  originalShapeState.clear();
  for (const s of shapeLayerColorInfo(data)) {
    originalShapeState.set(s.ind, {
      fill: s.fill ? [...s.fill] : null,
      stroke: s.stroke ? [...s.stroke] : null,
    });
  }
}

/* ---------- 图层透明度自定义 ----------
 * 记录每个图层的原始不透明度(含动画关键帧),供滑块修改与重置。
 * 静态不透明度直接改 ks.o.k;动画不透明度按比例缩放关键帧,保留淡入淡出形态。 */
const originalOpacityState = new Map<number, { a: number; k: any }>();

/* 快照每个图层的不透明度:记录 o.a(0 = 静态值、1 = 关键帧数组)与深拷贝的 o.k。
 * 深拷贝是必须的:setLayerOpacity 会按比例改写关键帧里的数值,若没有独立的原始副本,
 * 连续拖动滑块就会在「上一次的结果」上反复缩放,越改越偏。 */
function captureOpacityState(data: any) {
  originalOpacityState.clear();
  // 顶层 + 被引用的预合成内部都要快照:预合成里的图层同样有透明度滑块
  walkEditableLayers(data, (l) => {
    if (l.ks?.o) {
      originalOpacityState.set(l.ind, { a: l.ks.o.a, k: JSON.parse(JSON.stringify(l.ks.o.k)) });
    }
  });
}

/* 读取图层当前的不透明度(0~100 的整数),用作滑块初值。
 * 静态层(o.a === 0)直接读 o.k;带关键帧的层取所有关键帧的最大值 —— 滑块代表
 * 「该图层最亮时的不透明度」,取首帧会把淡入的图层显示成 0%。 */
function getLayerOpacity(layer: any): number {
  const o = layer?.ks?.o;
  if (!o) return 100;
  if (o.a === 0) {
    const v = Number(o.k);
    return isFinite(v) ? Math.round(v) : 100;
  }
  let max = 0;
  for (const kf of Array.isArray(o.k) ? o.k : []) {
    const v = Number(Array.isArray(kf.s) ? kf.s[0] : kf.s);
    if (isFinite(v) && v > max) max = v;
  }
  return Math.round(max);
}

/* 设置图层不透明度(0~100)。
 * 静态层直接赋值;带关键帧的层按 value ÷ 原始峰值 等比缩放每个关键帧,保持淡入淡出的相对
 * 形态,而不是把所有关键帧压成同一个值。
 * 比例始终以 originalOpacityState 里的原始值为基准(而非当前值),反复拖动不会累积误差。 */
function setLayerOpacity(layer: any, value: number) {
  const o = layer?.ks?.o;
  if (!o) return;
  const orig = originalOpacityState.get(layer.ind);
  if (o.a === 0) {
    o.k = value;
  } else if (orig && orig.a === 1) {
    const origArr = Array.isArray(orig.k) ? orig.k : [];
    let maxOrig = 0;
    for (const kf of origArr) {
      const v = Number(Array.isArray(kf.s) ? kf.s[0] : kf.s);
      if (isFinite(v) && v > maxOrig) maxOrig = v;
    }
    const scale = maxOrig > 0 ? value / maxOrig : 1;
    const arr = Array.isArray(o.k) ? o.k : [];
    arr.forEach((kf: any, i: number) => {
      const os = origArr[i]?.s;
      if (os === undefined) return;
      const oNum = Number(Array.isArray(os) ? os[0] : os);
      const nv = isFinite(oNum) ? oNum * scale : oNum;
      if (Array.isArray(kf.s)) kf.s[0] = nv;
      else kf.s = nv;
    });
  }
}

/* 从快照恢复不透明度:o.a 与 o.k 一起还原,并对 o.k 再做一次深拷贝断开与快照的共享引用。
 * 最后回写对应的 .o-slider 与数值标签 —— 列表是动态重建的,这里用 document 全局查询
 * 按 data-ind 定位当前可见的那个滑块。 */
function resetLayerOpacity(ind: number) {
  if (!currentData) return;
  const layer = findLayerInData(currentData, ind);
  if (!layer) return;
  const orig = originalOpacityState.get(ind);
  if (!orig) return;
  const o = layer.ks?.o;
  if (!o) return;
  o.a = orig.a;
  o.k = JSON.parse(JSON.stringify(orig.k));
  const sl = document.querySelector<HTMLInputElement>('.o-slider[data-ind="' + ind + '"]');
  if (sl) {
    const v = getLayerOpacity(layer);
    sl.value = String(v);
    const valEl = sl.parentElement?.querySelector('.o-val');
    if (valEl) valEl.textContent = v + '%';
  }
}

/* 生成不透明度滑块的一段 HTML(0~100、step 1、带 % 后缀),文字/形状/图片三个列表共用。
 * 初值取 getLayerOpacity(带关键帧的图层即峰值);事件绑定统一由 bindOpacitySliders 完成。 */
function opacitySliderHtml(ind: number, layer: any): string {
  const v = layer ? getLayerOpacity(layer) : 100;
  /* 行内带上 --range-fill:轨道是自绘的(见 style.css 的滑杆段),填充比例必须自己给,
   * 列表是整段重画的,靠事后同步会有一帧"空轨道"。 */
  return (
    '<label class="t-opacity">不透明度 ' +
    '<input type="range" class="o-slider" data-ind="' + ind + '" min="0" max="100" step="1" value="' + v + '" style="--range-fill:' + v + '%" />' +
    '<span class="o-val">' + v + '%</span></label>'
  );
}

/* 给 root 内所有 .o-slider 绑定输入处理(每次重写列表 HTML 后都要重新调用)。
 * 拖动过程中改 JSON + 数值标签,并走节流重建(scheduleHotRebuild):画面持续跟着滑块变,
 * 但不会每个 input 事件都重建一次。 */
function bindOpacitySliders(root: HTMLElement) {
  root.querySelectorAll<HTMLInputElement>('.o-slider').forEach((sl) => {
    sl.addEventListener('input', () => {
      const ind = Number(sl.dataset.ind);
      const val = Number(sl.value);
      const valEl = sl.parentElement?.querySelector('.o-val');
      if (valEl) valEl.textContent = val + '%';
      if (!currentData) return;
      const layer = findLayerInData(currentData, ind);
      if (!layer) return;
      setLayerOpacity(layer, val);
      scheduleHotRebuild(); // 拖动中持续生效(节流 + 双缓冲换屏,不会闪)
    });
  });
}

/* 写入形状图层所有填充项的静态色;hexToFc 传入原数组以保留第 4 个分量。
 * 只改 c.a === 0 的项,关键帧颜色原样不动(与列表只展示静态色保持一致)。 */
function setShapeFillColor(layer: any, hex: string) {
  const { fills } = collectShapeFillsStrokes(layer.shapes);
  for (const f of fills) if (f.c?.a === 0) f.c.k = hexToFc(hex, f.c.k);
}

/* 写入形状图层所有描边项的静态色,规则同 setShapeFillColor。 */
function setShapeStrokeColor(layer: any, hex: string) {
  const { strokes } = collectShapeFillsStrokes(layer.shapes);
  for (const s of strokes) if (s.c?.a === 0) s.c.k = hexToFc(hex, s.c.k);
}

/* 形状颜色编辑入口:kind 区分填充/描边。取色器是连续型输入,走节流重建。 */
function onShapeColorChanged(ind: number, hex: string, kind: 'fill' | 'stroke') {
  if (!currentData) return;
  const layer = findLayerInData(currentData, ind);
  if (!layer) return;
  if (kind === 'fill') setShapeFillColor(layer, hex);
  else setShapeStrokeColor(layer, hex);
  scheduleHotRebuild();
}

/* 重置形状图层的填充/描边与不透明度,并把两个取色器及其 HEX 输入框同步回原始色。 */
function onShapeReset(ind: number) {
  if (!currentData) return;
  const orig = originalShapeState.get(ind);
  if (!orig) return;
  const layer = findLayerInData(currentData, ind);
  if (!layer) return;
  if (orig.fill) setShapeFillColor(layer, fcToHex(orig.fill));
  if (orig.stroke) setShapeStrokeColor(layer, fcToHex(orig.stroke));
  resetLayerOpacity(ind);
  const fi = shapeList.querySelector<HTMLInputElement>('.s-fill[data-ind="' + ind + '"]');
  if (fi && orig.fill) setColorPickerValue(fi, fcToHex(orig.fill));
  const si = shapeList.querySelector<HTMLInputElement>('.s-stroke[data-ind="' + ind + '"]');
  if (si && orig.stroke) setColorPickerValue(si, fcToHex(orig.stroke));
  reRenderPreservingState(); // 重置是一次性动作,立即重建(双缓冲,不会闪)
}

/* 「形状图层」列表里隐藏颜色取色器的规则 —— 判据都是「这个颜色在这套素材里是占位色,不是设计色」,
 * 给用户一个改了也看不出效果的入口只会误导,所以干脆不展示(描边与填充各判各的):
 *  ① 填充为**纯红 #ff0000**:AE 里常用来做「不可见底 / 遮罩占位」,不是设计色;判定用纯红而非红系,
 *     红系里的 #d92c36 这类真正的设计红不受影响;
 *  ② 描边为**纯白 #ffffff**:本套素材里的白描边是 AE 默认描边(渲染上被填充盖住 / 只是占位),
 *     同理不展示;描边为**#5400ff**(任务弹窗动画预合成「框 › 形状图层 5」的紫色描边,全仓库只有这一层)
 *     同样只作占位、不参与画面配色,也不展示;
 *  ③ 核电站功率动画里几个形状图层的填充只是给描边/纹理垫底的占位色 —— 按图层名(去空格)排除;
 *  ④ 【例外】地图标题动画的「描边」图层反过来:白描边是设计色要放开,黑填充才是衬底要隐藏
 *     (与上面按颜色值的规则不同,这条按「动画 + 图层名」判定,详见 isMaptitleStrokeLayer)。 */
const HIDE_FILL_SHAPE_NAMES = new Set(['形状图层2', '形状图层3', '形状图层8', '形状图层6', '形状图层4']);
/* 占位色(0~1 归一化写进 JSON 时:#ff0000 → [1,0,0,1],#ffffff → [1,1,1,1]) */
const PLACEHOLDER_FILL_HEX = '#ff0000';
/* 不作为可编辑属性展示的描边色:#ffffff(AE 默认白描边)、#5400ff(预合成里的紫色占位描边) */
const PLACEHOLDER_STROKE_HEXES = new Set(['#ffffff', '#5400ff']);
function hideShapeFill(nm: string, fillHex: string | null = null, shape?: { nm: string; fill: number[] | null; stroke: number[] | null }): boolean {
  // 纯红填充:所有动画通用(不区分当前是哪套动画)
  if (fillHex === PLACEHOLDER_FILL_HEX) return true;
  // 地图标题动画的「描边」图层:只保留描边入口(原因见 isMaptitleStrokeLayer)
  if (shape && isMaptitleStrokeLayer(shape)) return true;
  if (currentAnimKey !== 'blinds') return false;
  return HIDE_FILL_SHAPE_NAMES.has(String(nm || '').replace(/\s+/g, ''));
}
/* 【特例图层】地图标题动画的「描边」图层:黑白两层同尺寸矩形,黑填充做衬底、
 * 1.5 宽的白色轮廓才是真正的视觉效果(两层靠「描边」图层多出来的 tm 修剪路径错开,
 * 白框才露得出来)。因此这一个图层上:
 *   • 白描边要**放开**编辑 —— 它沿用全局「纯白 = 占位描边」规则会被隐藏,侧栏就只剩填充入口;
 *   • 黑填充要**反过来隐藏** —— 它只是衬底,改它看不太出效果,露出来反而误导
 *     (与全局唯一会隐藏的「纯红占位填充」不是一回事,所以单独走一条规则)。
 * 判据必须同时限定「当前动画 + 图层名 + 该图层确实同时有填充与描边」:
 * 同动画的「底框」图层也有白描边,但它的白描边与黑填充完全重合(被黑填充盖住),
 * 把它露出来同样是个改了没效果的入口 —— 「有填充」正是区分这两层的依据。 */
function isMaptitleStrokeLayer(s: { nm: string; fill: number[] | null; stroke: number[] | null }): boolean {
  return currentAnimKey === 'maptitle'
    && String(s.nm || '').replace(/\s+/g, '') === '描边'
    && !!s.fill && !!s.stroke;
}
/* 白描边 / 紫色占位描边同样不作为可编辑属性展示(原因见上;地图标题动画的「描边」图层例外)。
 * 统一转小写再比对,免得数据里写成 #FFFFFF 或 #5400FF 时漏判。 */
function hideShapeStroke(strokeHex: string | null = null, shape?: { nm: string; fill: number[] | null; stroke: number[] | null }): boolean {
  if (shape && isMaptitleStrokeLayer(shape)) return false;
  return !!strokeHex && PLACEHOLDER_STROKE_HEXES.has(strokeHex.toLowerCase());
}

/* 渲染「形状图层」列表 HTML 并绑定控件(颜色、重置、图层不透明度)。
 * 矩形不透明度滑块只挂在该动画各段的「底框(可见)」图层上(dikuangVisibleInds 命中):
 * 它调的是底框内「矩形 1」形状组自己的 tr.o,与图层级不透明度不是一回事,
 * 所以走 dr-slider / dr-reset 这套独立类名与独立状态(见「底框黑色矩形独立透明度」区)。 */
function renderShapeList(data: any) {
  const shapes = shapeLayerColorInfo(data);
  shapeCount.textContent = '· ' + shapes.length + ' 个';
  shapeList.innerHTML = shapes
    .map((s) => {
      const fillHex = s.fill ? fcToHex(s.fill) : null;
      const strokeHex = s.stroke ? fcToHex(s.stroke) : null;
      let colorHtml = '';
      if (fillHex && !hideShapeFill(s.nm, fillHex, s)) colorHtml += '<label class="t-color-label">填充 <input type="color" class="s-fill" data-ind="' + s.ind + '" value="' + fillHex + '" /><input type="text" class="hex-input" value="' + fillHex + '" spellcheck="false" placeholder="#rrggbb" /></label>';
      if (strokeHex && !hideShapeStroke(strokeHex, s)) colorHtml += '<label class="t-color-label">描边 <input type="color" class="s-stroke" data-ind="' + s.ind + '" value="' + strokeHex + '" /><input type="text" class="hex-input" value="' + strokeHex + '" spellcheck="false" placeholder="#rrggbb" /></label>';
      const rectOpacityHtml =
        dikuangVisibleInds.includes(s.ind)
          ? '<label class="t-opacity">矩形不透明度 <input type="range" class="dr-slider" data-ind="' + s.ind + '" min="0" max="100" step="1" value="' + getDikuangRectOpacity(s.ind) + '" /><span class="o-val">' + getDikuangRectOpacity(s.ind) + '%</span><button class="t-reset dr-reset" data-ind="' + s.ind + '" type="button" title="重置矩形不透明度">' + ICON_RESET + '</button></label>'
          : '';
      return (
        '<li class="text-item">' +
        '<div class="text-item-head">' +
        '<span class="t-name">' + esc(s.nm) + '</span>' +
        '<button class="t-reset s-reset" data-ind="' + s.ind + '" type="button" title="重置颜色">' + ICON_RESET + '重置</button>' +
        '</div>' +
        '<div class="shape-colors">' + colorHtml + '</div>' +
        opacitySliderHtml(s.ind, findLayerInData(data, s.ind)) +
        rectOpacityHtml +
        '</li>'
      );
    })
    .join('');
  shapeList.querySelectorAll<HTMLInputElement>('.s-fill').forEach((ci) => {
    bindColorPicker(ci, (hex) => onShapeColorChanged(Number(ci.dataset.ind), hex, 'fill'));
  });
  shapeList.querySelectorAll<HTMLInputElement>('.s-stroke').forEach((ci) => {
    bindColorPicker(ci, (hex) => onShapeColorChanged(Number(ci.dataset.ind), hex, 'stroke'));
  });
  shapeList.querySelectorAll<HTMLButtonElement>('.s-reset').forEach((btn) => {
    btn.addEventListener('click', () => onShapeReset(Number(btn.dataset.ind)));
  });
  bindOpacitySliders(shapeList);
  // 底框黑色矩形透明度滑块
  shapeList.querySelectorAll<HTMLInputElement>('.dr-slider').forEach((sl) => {
    sl.addEventListener('input', () => {
      const v = Number(sl.value);
      const ind = Number(sl.dataset.ind);
      const valEl = sl.parentElement?.querySelector('.o-val');
      if (valEl) valEl.textContent = v + '%';
      setDikuangRectOpacity(v, ind);
    });
  });
  shapeList.querySelectorAll<HTMLButtonElement>('.dr-reset').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ind = Number(btn.dataset.ind);
      resetDikuangRectOpacity(ind);
      const sl = shapeList.querySelector<HTMLInputElement>('.dr-slider[data-ind="' + ind + '"]');
      if (sl) {
        sl.value = String(getDikuangRectOpacity(ind));
        const valEl = sl.parentElement?.querySelector('.o-val');
        if (valEl) valEl.textContent = getDikuangRectOpacity(ind) + '%';
      }
    });
  });
}

/* ---------- 图片图层调色(百叶窗.png / 百叶窗2.png / 光.png / 叠加序列) ---------- */
/* 图片序列图层(带 ks.src 逐帧关键帧):核电站功率动画的两条叠加序列属于这一类。
 * 纹理图按名字识别、叠加序列按 ks.src 识别,两者在侧栏「图片图层」里统一调色/调透明度,
 * 但调色实现不同:纹理图逐张着色后替换资源 data URI,叠加序列用滤镜即时着色(见 syncSeqTintFilters)。 */
function isSeqLayer(l: any): boolean {
  return !!(l && l.ty === 2 && l.ks && l.ks.src && Array.isArray(l.ks.src.k) && l.ks.src.k.length >= 2);
}

/* 侧栏「图片图层」要列的图层(可调色的纹理图 + 可调色的叠加序列)。
 * 顶层与被引用的预合成内部都收 —— 预合成里的纹理图同样可以调色/调透明度。 */
function tintableImageLayers(data: any): any[] {
  const out: any[] = [];
  walkEditableLayers(data, (l) => {
    if (l.ty === 2 && (l.nm === '百叶窗.png' || l.nm === '百叶窗2.png' || l.nm === '光.png' || isSeqLayer(l))) out.push(l);
  });
  return out;
}
/* 该动画要列在「图片图层」里的图层(黑潮爆破默认弹窗):
 *  · **普通位图**(提示条 / 图标 / HUD 底条 / 两张整幅图)—— 按资源(refId)去重后列出:
 *    同一个资源常被多层引用(提示条 image_1 被 6 层引用、HUD 底条 image_0 被 4 层引用),它们共享同一个
 *    asset.p,而调色本身就是"换资源",所以列一项就够,改一次所有引用处一起变;
 *  · **遮罩源图层**(被 tt>=1 的图层用 tp 指向)—— 它只提供遮罩形状,但自身颜色同样影响画面
 *    (遮罩是拿它的亮度/alpha 去切别的图层),所以照样列出来;
 *  · **逐帧序列**(AE 视频素材导出成的 image sequence:696 帧)—— 藏在「预合成 1」里,顶层遍历走不到,
 *    单独找引用 sequence_0 的那条图层当代表;它按图层 ind 记色、走 SVG 滤镜,不逐帧重编码。 */
function blastTintableLayers(data: any): any[] {
  const out: any[] = [];
  const seen = new Set<string>();
  /* 必须走 walkEditableLayers 而不是自己遍历 data.layers:HUD 底条(image_0)在「预合成 2」里、
   * 两张整幅图(image_4 / image_5)在「形状图层 3 合成 1 / 1 合成 2」里 —— 只走顶层会漏掉它们。
   * 该函数同时处理了「预合成内联副本」的去重(lottie 会把预合成的图层数组内联到引用它的图层上),
   * 所以同一个资源不会被列两次。 */
  let seqHost: any = null;
  walkEditableLayers(data, (l) => {
    if (!l) return;
    /* 逐帧序列的宿主:一条引用 sequence_0 的预合成图层(ty:0)。它内部那 696 条序列帧(lottie 会把
     * 预合成图层数组内联进来)refId 是 imgSeq_*,既没有 ks.src 也不是静态位图,不能当成"图片图层"列出,
     * 所以只认宿主、跳过 imgSeq_*。 */
    if (String(l.refId) === 'sequence_0' && !seqHost) { seqHost = l; return; }
    if (String(l.refId).startsWith('imgSeq_')) return;
    if (l.ty === 2 && typeof l.refId === 'string' && !isSeqLayer(l) && !seen.has(l.refId)) {
      seen.add(l.refId);
      out.push(l);
    }
  });
  /* 调色按宿主图层的 ind 记录,与 696 帧共用一份滤镜(见 syncSeqTintFilters / onImageColorChanged) */
  if (seqHost) out.push(seqHost);
  return out;
}

/* 首领入侵/曼德尔砖标题动画的「图片图层」:就是那张可换的立绘(顶层唯一一条 ty:2 位图)。
 * 它同时也出现在「图标选择」里 —— 那里负责换图,这里负责调色与不透明度,改的是同一份资源。
 * 按 refId 去重:调色本身就是"换资源",同一个资源被多层引用时列一项就够。 */
function mandelbrickTintableLayers(data: any): any[] {
  const out: any[] = [];
  const seen = new Set<string>();
  walkEditableLayers(data, (l, precompName) => {
    if (l?.ty !== 2 || isSeqLayer(l) || typeof l.refId !== 'string') return;
    if (isEditorHiddenLayer(l, precompName)) return; // 编辑区隐藏的图层同样不列(见 isEditorHiddenLayer)
    if (seen.has(l.refId)) return;
    seen.add(l.refId);
    out.push(l);
  });
  return out;
}
/* 「图片图层」区块当前要列的图层:三处调用(首次载入 / 切换动画 / 重画列表)统一走这里,
 * 各自再抄一份「blast 用哪套、mandelbrick 用哪套」迟早会漏掉一处。 */
function imageListLayers(data: any): any[] {
  if (currentAnimKey === 'blast') return blastTintableLayers(data);
  if (currentAnimKey === 'mandelbrick') return mandelbrickTintableLayers(data);
  return tintableImageLayers(data);
}

/* 图片图层在侧栏显示的图层名(预合成内容加「合成名 ›」前缀) */
function imageLayerDisplayName(data: any, layer: any): string {
  let name = layer?.nm || '(未命名)';
  for (const a of referencedPrecompAssets(data)) {
    if (findLayerByInd(a.layers, layer.ind)) return String(a.id) + PRECOMP_NAME_SEP + name;
  }
  return name;
}

/* 叠加序列在列表里的取色标识:用 'seq:<ind>' 与纹理图的资源 id 区分开 */
const SEQ_REF_PREFIX = 'seq:';
/* 叠加序列的出厂色(默认即挂这个颜色的滤镜):BLINDS_SEQUENCES 在文件后面的「载入来源」区声明,
 * 这里用函数按需查,避免模块初始化顺序问题 */
function sequenceDefaultHex(nm: string): string {
  return BLINDS_SEQUENCES.find((s) => s.name === nm)?.defaultHex ?? '#d82f28';
}
/* 解析列表用的 'seq:<ind>' 键;不带该前缀(即纹理图的资源 id)时返回 null,
 * 调用方据此回落到逐像素着色分支。 */
function seqIndOfRef(ref: string): number | null {
  if (!ref.startsWith(SEQ_REF_PREFIX)) return null;
  const n = Number(ref.slice(SEQ_REF_PREFIX.length));
  return Number.isFinite(n) ? n : null;
}
/* 当前渲染器里该序列图层的元素(用于立刻套用/撤销调色滤镜)。
 * 按**图层名**找:黑潮爆破的序列宿主是预合成内的图层,它的渲染元素不在顶层 elements 里,
 * 但引用同一份预合成的顶层图层带着同样的名字?—— 不对,顶层那条名字是「预合成 1」。
 * 所以这里同时支持两种查找:按名字(核电站的叠加序列在顶层)与按"承载该序列的预合成元素"。 */
function seqLayerElementOf(nameOrInd: string | number): any {
  const els = (anim as any)?.renderer?.elements ?? [];
  if (typeof nameOrInd === 'string') {
    for (const el of els) if (el && el.data && el.data.nm === nameOrInd) return el;
    /* 宿主在预合成内(黑潮爆破的序列宿主在「预合成 1」里):找**承载它的那个预合成元素**,
     * 对它套滤镜等效于覆盖整条序列。判定分两层:
     *  ① 元素的 data.refId 指向的 assets 预合成里含该名字的图层(权威);
     *  ② 退一步:元素内联的 layers 里有该名字(lottie 会把预合成图层内联进来)。 */
    for (const el of els) {
      const refId = el && el.data ? String(el.data.refId) : '';
      if (refId) {
        const comp = (currentData?.assets ?? []).find((a: any) => String(a.id) === refId);
        if (comp && Array.isArray(comp.layers) && comp.layers.some((l: any) => l && l.nm === nameOrInd)) return el;
      }
    }
    for (const el of els) {
      if (el && el.data && Array.isArray(el.layers)) {
        const hit = el.layers.some((l: any) => l && l.nm === nameOrInd);
        if (hit) return el;
      }
    }
    return null;
  }
  for (const el of els) if (el && el.data && el.data.ind === nameOrInd) return el;
  return null;
}
/* 按核电站叠加序列的 ind 反查图层名(那边的键仍是 'seq:<ind>') */
function seqNameByInd(ind: number): string | null {
  for (const entry of seqEntries) if (entry.ind === ind) return entry.nm;
  return null;
}
/* 按名字取序列元素(语义化包装) */
function seqLayerElementByName(nm: string): any {
  return seqLayerElementOf(nm);
}

/* 渲染「图片图层」列表。两类图层的取色键不同:
 *  - 纹理图(百叶窗.png / 百叶窗2.png / 光.png)的 refId 就是 assets 里的资源 id,
 *    调色方式是替换该资源的 data URI,所以键用 refId;
 *  - 叠加序列逐帧换图(ks.src),没有单一资源可替换,调色走 SVG 滤镜,状态只按图层 ind
 *    记在 seqTints 里,所以键用 'seq:<ind>'。
 * 键通过 data-ref 传给回调,重置按钮复用同一个键。 */
function renderImageList(data: any) {
  /* 四套动画的「图片图层」来源不同:
   *  · 核电站功率:两条叠加序列(逐帧换图,走滤镜着色);
   *  · 位置暴露:百叶窗.png / 百叶窗2.png / 光.png 三张纹理(换资源 data URI);
   *  · 黑潮爆破默认弹窗:提示条 / 图标 / HUD 底条 / 遮罩源 / 两张整幅图 + 一段 696 帧序列(见下);
   *  · 首领入侵/曼德尔砖标题:那张可换的立绘(图标选择里换图,这里调色 / 不透明度)。
   * 来源统一交给 imageListLayers(),避免 switchAnimation 与这里各写一份判据。 */
  const layers = imageListLayers(data);
  imageCount.textContent = '· ' + layers.length + ' 个';
  imageList.innerHTML = layers
    .map((l: any) => {
      /* 黑潮爆破的逐帧序列在数据里是一条引用 sequence_0 的 ty:0 图层(不是 ty:2,也没有 ks.src),
       * 对侧栏来说它就是"一条可调色的序列",所以这里统一按「引用 sequence_0」判定,
       * 键用 'seq:<ind>' —— 与核电站的叠加序列共用同一套滤镜着色机制。 */
      /* 黑潮爆破的逐帧序列用「宿主图层名」作键(见 seqNameKey 的注释:预合成内 ind 会被重新编号,不可用作键);
       * 核电站的叠加序列仍在顶层、ind 可靠,继续用 'seq:<ind>'。 */
      const blastSeq = currentAnimKey === 'blast' && String(l.refId) === 'sequence_0';
      const seq = blastSeq || isSeqLayer(l);
      const ref = blastSeq ? seqNameKey(String(l.nm ?? '')) : seq ? SEQ_REF_PREFIX + l.ind : String(l.refId);
      const asset = (data.assets ?? []).find((a: any) => a.id === l.refId);
      // 默认色:百叶窗.png 红色,百叶窗2.png 与 光.png 金色(#ffca5e),叠加序列为源纹理色
      /* 黑潮爆破的逐帧序列出厂不调色(未选过色时不生成滤镜,画面保持素材原样);
       * 其余序列(核电站)出厂即挂自己的默认色。 */
      const defaultHex = seq
        ? (blastSeq ? '' : sequenceDefaultHex(l.nm))
        : l.nm === '百叶窗.png' ? '#e23b3b' : '#ffca5e';
      /* 黑潮爆破的位图取色器的初值,按优先级:
       *  ① 用户已经改过的色;
       *  ② 该图层带 AE「填充」效果 → 显示**填充色**(画面里看到的就是它,改的也该是它);
       *  ③ 否则显示白色占位(素材是白色描边 + 半透明底,取色器代表"当前染色")。 */
      const blastFillTarget = currentAnimKey === 'blast' && !seq ? findFillTarget(data, l) : null;
      const blastFill = blastFillTarget && blastFillTarget.colorParam?.v
        ? { color: fcToHex(blastFillTarget.colorParam.v.k), alpha: 1 } : null;
      /* 采集「填充」原始色(只采一次):重置时要还原到动画原值,而不是硬编码一个色。 */
      if (blastFill && !blastFillOriginalColor.has(blastTintKey(String(l.refId)))) {
        const ck = blastFillTarget?.colorParam?.v?.k;
        if (Array.isArray(ck)) blastFillOriginalColor.set(blastTintKey(String(l.refId)), ck.slice());
      }
      const blastHex = currentAnimKey === 'blast' && !seq
        ? (blastTintHex.get(blastTintKey(String(l.refId))) ?? (blastFill ? blastFill.color : '#ffffff')) : null;
      /* 首领入侵标题动画的立绘:取色器初值 = 当前着色;没调过色时显示白色(代表"素材原样")。
       * 不能用下面"资源是 data URI 就取默认色"那条规则 —— 上传的自定义图标本身也是 data URI。 */
      const mandHex = currentAnimKey === 'mandelbrick' && !seq
        ? (mandelbrickTintHex.get(imageAssetTintKey(String(l.refId))) ?? '#ffffff') : null;
      const hex = mandHex ?? blastHex ?? (seq
        ? (seqTints.get(seqTintKey(String(l.nm ?? ''))) ?? defaultHex ?? '')
        : asset && typeof asset.p === 'string' && asset.p.startsWith('data:image') ? defaultHex : '#ffffff');
      return (
        '<li class="text-item">' +
        '<div class="text-item-head">' +
        '<span class="t-name">' + esc(imageLayerDisplayName(data, l)) + '</span>' +
        '<button class="t-reset i-reset" data-ref="' + esc(ref) + '" type="button" title="重置颜色">' + ICON_RESET + '重置</button>' +
        '</div>' +
        '<div class="shape-colors">' +
        '<label class="t-color-label">颜色 <input type="color" class="i-color" data-ref="' + esc(ref) + '" value="' + hex + '" /><input type="text" class="hex-input" value="' + hex + '" spellcheck="false" placeholder="#rrggbb" /></label>' +
        '</div>' +
        opacitySliderHtml(l.ind, l) +
        '</li>'
      );
    })
    .join('');
  imageList.querySelectorAll<HTMLInputElement>('.i-color').forEach((ci) => {
    bindColorPicker(ci, (hex) => onImageColorChanged(ci.dataset.ref || '', hex));
  });
  imageList.querySelectorAll<HTMLButtonElement>('.i-reset').forEach((btn) => {
    btn.addEventListener('click', () => onImageColorReset(btn.dataset.ref || ''));
  });
  bindOpacitySliders(imageList);
}

function findAssetByRef(data: any, refId: string): any {
  return (data.assets ?? []).find((a: any) => a.id === refId);
}

/* 百叶窗调色:拖动颜色时只记录目标色(防抖),停止后一次性着色并重建动画(保留当前帧)。
 * 从原始图片缓存着色,避免多次调色叠加偏差;着色本身也走缓存+快速循环,不再卡顿。 */
let imageTintTimer: number | undefined;
let pendingTintHex: string | null = null;

/* 调色的原始图:image_2_n 为二次扫描段百叶窗2、image_1_n 为二次扫描段光.png(合并后资源),image_1 为主段百叶窗 */
function baiyechuangOriginalUriOf(refId: string): string | null {
  if (refId === 'image_2_n') return baiyechuang2OriginalData;
  if (refId === 'image_1_n') return guangOriginalData;
  return baiyechuangOriginalData;
}

/* 图片颜色编辑入口,两条路径完全不同:
 *  - 叠加序列(seq: 前缀)只改滤镜,立即生效,不重建动画;
 *  - 纹理图从缓存的原始位图重新着色,再替换 assets 里的 data URI。
 * 纹理图拖取色器会连续触发,这里 200ms 防抖且只记最后一个颜色:着色加 toDataURL
 * (上万像素宽)是重活,每次都做会卡住拖动;每次都从原始位图着色(而不是在上次结果上
 * 再着色),避免多次调色的累计偏差。 */
/* 找出**决定该图片图层画面颜色**的 AE「填充」效果。
 * 关键:填充不一定挂在这张图自己身上 —— 黑潮爆破的 HUD 底条把填充挂在**引用它的预合成**
 * (「预合成 2」,ind 8)上,由整个预合成把内部内容统一刷色。所以两层都要查:
 *   ① 图层自身有填充 → 用它;
 *   ② 否则找「引用了本图层所在预合成的那个顶层图层」,它有填充就用它的。 */
function findFillTarget(data: any, layer: any): { layer: any; colorParam: any } | null {
  const own = (layer?.ef ?? []).find((e: any) => e.ty === 21 && e.en !== 0);
  if (own) {
    const colorParam = (own.ef ?? []).find((x: any) => x.ix === 3);
    if (colorParam?.v) return { layer, colorParam };
  }
  /* 本图层在哪份预合成里 → 谁引用了这份预合成 */
  const ownerId = referencedPrecompAssets(data)
    .find((a: any) => findLayerByInd(a.layers, layer?.ind))?.id;
  if (ownerId === undefined) return null;
  let hit: { layer: any; colorParam: any } | null = null;
  const walk = (layers: any[]) => {
    for (const l of layers ?? []) {
      if (hit) return;
      if (l && String(l.refId) === String(ownerId)) {
        const fe = (l.ef ?? []).find((e: any) => e.ty === 21 && e.en !== 0);
        const cp = fe ? (fe.ef ?? []).find((x: any) => x.ix === 3) : null;
        if (cp?.v) { hit = { layer: l, colorParam: cp }; return; }
      }
      if (Array.isArray(l?.layers)) walk(l.layers);
    }
  };
  walk(data?.layers);
  return hit;
}

/* 立绘着色:从**原始图**重新着色,结果写回 assets[].p(与其它纹理图层同一条路子)。
 * 异步(要先解码原图),由 onImageColorChanged 防抖调用;mandelbrickTintSeq 保证连续拖动时
 * 只有最后一次的结果会落地 —— 解码慢的时候旧颜色不会"追上来"覆盖新颜色。 */
let mandelbrickTintTimer: number | undefined;
let mandelbrickTintSeq = 0;

/* 把立绘资源换回「未着色」的原始地址,并把这条着色记录清干净(相当于"从没调过色")。
 * 两个入口共用:① 取色器选纯白 —— 纯白 = 用原图标、不做任何颜色叠加(见 onImageColorChanged);
 * ②「重置」按钮(见 onImageColorReset)。
 * 为什么要单独一条路:黑色剪影整片上色(colorizeImageData)会把立绘刷成目标色,**纯白就是一片白**,
 * 看起来像原图丢了 / 图标变白了 —— 而白色在取色器里本来就是"未调色"的占位值(renderImageList 的 mandHex),
 * 语义上它就是"给我原图标"。所以白色走这里,一个像素都不改。
 * 返回是否真的换回了原图(false = 本来就没着色过,没什么可还原)。 */
function restoreMandelBrickIcon(refId: string, statusText?: string): boolean {
  const key = imageAssetTintKey(refId);
  const asset = findAssetByRef(currentData, refId);
  const prev = mandelbrickTintedUri.get(key);
  const original = mandelbrickOriginalUri.get(key) ?? prev?.original ?? '';
  if (!asset || !original) return false;
  window.clearTimeout(mandelbrickTintTimer);
  mandelbrickTintSeq++; // 让还没落地的着色结果作废(解码慢的时候旧颜色不会"追上来")
  asset.p = original;
  mandelbrickOriginalUri.delete(key);
  mandelbrickTintHex.delete(key);
  mandelbrickTintedUri.delete(key);
  invalidateBitmapCaches(asset, original);
  const ci = imageList.querySelector<HTMLInputElement>('.i-color[data-ref="' + refId + '"]');
  if (ci) setColorPickerValue(ci, MANDEL_ICON_NO_TINT_HEX);
  reRenderPreservingState();
  setStatus(statusText ?? '图标颜色已恢复原始素材色');
  return true;
}

function applyMandelBrickTint(refId: string, hex: string): void {
  /* 纯白不叠色(与 onImageColorChanged 的拦截同一口径):防御性兜一道,避免以后新增调用点绕过约定 */
  if (normHex(hex) === MANDEL_ICON_NO_TINT_HEX) { restoreMandelBrickIcon(refId); return; }
  const key = imageAssetTintKey(refId);
  const asset = findAssetByRef(mandelBrickData, refId);
  if (!asset) return;
  /* 当前 p 是不是本站的着色产物?是的话原图从记录里取;不是就把当前 p 当作原图记下来
   * (上传的自定义图标本身也是 data URI,不能只靠"是不是 data URI"判断,要看记录的 uri) */
  const prev = mandelbrickTintedUri.get(key);
  const original = mandelbrickOriginalUri.get(key)
    ?? (prev && asset.p === prev.uri ? prev.original : typeof asset.p === 'string' ? asset.p : '');
  if (!original) return;
  mandelbrickOriginalUri.set(key, original);
  mandelbrickTintHex.set(key, hex);
  const seq = ++mandelbrickTintSeq;
  void getImageTintSource(original)
    .then((src) => {
      if (seq !== mandelbrickTintSeq) return; // 期间又拖到了别的颜色:这次结果作废
      /* 内置立绘是纯黑剪影 → 整片上色;上传的普通图 → 保留亮度的色相替换(见 isBlackSilhouette) */
      const tinted = isBlackSilhouette(src.data) ? colorizeImageData(src.data, hex) : tintImageDataFast(src.data, hex);
      const canvas = document.createElement('canvas');
      canvas.width = src.img.width;
      canvas.height = src.img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.putImageData(tinted, 0, 0);
      const uri = canvas.toDataURL('image/png');
      asset.p = uri;
      mandelbrickTintedUri.set(key, { original, hex, uri });
      invalidateBitmapCaches(asset, original);
      reRenderPreservingState();
      setStatus('图标颜色已改为 ' + hex.toUpperCase());
    })
    .catch((e) => console.error('[图标着色失败]', e));
}

function onImageColorChanged(refId: string, hex: string) {
  /* 首领入侵标题动画的立绘:同一条"把资源换成着色后的 data URI"的路子。
   * 取色器拖动时连续触发,180ms 防抖且只认最后一次颜色(解码 + 逐像素着色是重活)。 */
  if (currentAnimKey === 'mandelbrick') {
    /* 纯白 = 「不叠色」:白色是取色器未调色时的占位值(见 renderImageList 的 mandHex),
     * 选它就等于"用原图标",一个像素都不动 —— 直接走恢复原图那条路(与「重置」同一份实现),
     * 不写任何着色记录。其它任何颜色才真的给立绘整片上色。 */
    if (normHex(hex) === MANDEL_ICON_NO_TINT_HEX) {
      const noTintMsg = '纯白 = 使用原图标,不做任何颜色叠加';
      /* 本来就没着色(没有记录)时 restore 返回 false:没有画面要改,只把取色器与状态栏回填一下,
       * 免得"选了白色什么都没发生"看起来像按钮坏了。 */
      if (!restoreMandelBrickIcon(refId, noTintMsg)) {
        const ci = imageList.querySelector<HTMLInputElement>('.i-color[data-ref="' + refId + '"]');
        if (ci) setColorPickerValue(ci, MANDEL_ICON_NO_TINT_HEX);
        setStatus(noTintMsg);
      }
      return;
    }
    window.clearTimeout(mandelbrickTintTimer);
    mandelbrickTintTimer = window.setTimeout(() => applyMandelBrickTint(refId, hex), 180);
    return;
  }
  /* 黑潮爆破的位图:把资源换成"从原始位图重新着色"的 data URI。
   * 两条纪律:① 原始地址只在**尚未着色**时记录(着色后 p 已是 data URI,再记就把着色结果当原图了);
   * ② 着色完把按地址的位图缓存清掉,否则重建时会命中旧图、表现为"拖了颜色画面不动"。 */
  if (currentAnimKey === 'blast' && seqIndOfRef(refId) === null && !isSeqNameRef(refId)) {
    /* 该图层带 AE「填充」效果时,改的是**填充色**(画面里看到的颜色就是它,见 getFillEffect)——
     * 改完直接更新效果参数并重建,不碰底图素材。 */
    const entryLayer = blastTintableLayers(currentData).find((x: any) => String(x.refId) === refId) ?? null;
    const fillTarget = entryLayer ? findFillTarget(currentData, entryLayer) : null;
    if (fillTarget && fillTarget.colorParam?.v) {
      const fc = fillTarget.colorParam.v.k;
      if (!blastFillOriginalColor.has(blastTintKey(refId))) {
        blastFillOriginalColor.set(blastTintKey(refId), Array.isArray(fc) ? fc.slice() : [1, 1, 1]);
      }
      /* 参数与位图一起改:参数保证"重置/再次读列表"能拿到当前色,位图才是画面真正在读的东西
       * (见 bakeFillColor 的说明:导出走独立文档,滤镜不可靠)。 */
      fillTarget.colorParam.v.k = hexToFc(hex, Array.isArray(fc) ? fc : undefined);
      blastTintHex.set(blastTintKey(refId), hex);
      const alpha = getFillEffect(fillTarget.layer)?.alpha ?? 1;
      window.clearTimeout(imageTintTimer);
      imageTintTimer = window.setTimeout(() => {
        void bakeFillColor(fillTarget.layer, hex, alpha).then(() => {
          reRenderPreservingState();
          setStatus('填充颜色已改为 ' + hex);
        });
      }, 150);
      return;
    }
    const asset = findAssetByRef(currentData, refId);
    if (!asset) return;
    if (typeof asset.p === 'string' && !isBlastTintedUri(asset.p)) {
      blastOriginalImageUri.set(blastTintKey(refId), asset.p);
    }
    const original = blastOriginalImageUri.get(blastTintKey(refId));
    if (!original) return;
    blastTintHex.set(blastTintKey(refId), hex);
    pendingTintHex = hex;
    window.clearTimeout(imageTintTimer);
    imageTintTimer = window.setTimeout(() => {
      const h = pendingTintHex;
      if (!h) return;
      void getImageTintSource(original)
        .then((src) => {
          const tinted = tintImageDataMultiply(src.data, h);
          const canvas = document.createElement('canvas');
          canvas.width = src.img.width;
          canvas.height = src.img.height;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.putImageData(tinted, 0, 0);
          asset.p = canvas.toDataURL('image/png');
          invalidateBitmapCaches(asset, original);
          reRenderPreservingState();
          setStatus('图片图层已着色 ' + h);
        })
        .catch((e) => console.error('[图片图层着色失败]', e));
    }, 200);
    return;
  }
  // 叠加序列:滤镜着色,立即生效(无需重建动画、无需逐帧重新编码 359×2 张 PNG)
  /* 序列调色两种键:黑潮爆破用 'seqname:<图层名>',核电站用 'seq:<ind>' —— 都归到图层名上记录,
   * 因为滤镜按名字生成/挂载(见 seqTintHexOfLayer 的注释:预合成内 ind 会被重新编号)。 */
  if (isSeqNameRef(refId) || seqIndOfRef(refId) !== null) {
    const nm = isSeqNameRef(refId) ? refId.slice(SEQ_NAME_PREFIX.length) : seqNameByInd(seqIndOfRef(refId) as number);
    if (!nm) return;
    seqTints.set(seqTintKey(nm), hex);
    syncSeqTintFilters();
    const el = seqLayerElementByName(nm);
    if (el) applySeqTintToSvg(el);
    setStatus('序列已着色 ' + hex);
    return;
  }
  const originalUri = baiyechuangOriginalUriOf(refId);
  if (!currentData || !originalUri) return;
  const asset = findAssetByRef(currentData, refId);
  if (!asset) return;
  pendingTintHex = hex;
  window.clearTimeout(imageTintTimer);
  imageTintTimer = window.setTimeout(() => {
    const h = pendingTintHex;
    if (!h) return;
    void getImageTintSource(originalUri)
      .then((src) => {
        const tinted = tintImageDataFast(src.data, h);
        const canvas = document.createElement('canvas');
        canvas.width = src.img.width;
        canvas.height = src.img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.putImageData(tinted, 0, 0);
        asset.p = canvas.toDataURL('image/png');
        // 纹理透明度较低(如百叶窗2 34%、光 40%)时,着色后的颜色会被透明度压暗,
        // 看起来"选了颜色却看不出颜色"。调色时自动把该图层透明度提升到 100%,
        // 让所选颜色立即可见;用户随后可在下方透明度滑块手动调整。
        const layer = (currentData.layers ?? []).find((l: any) => l.ty === 2 && l.refId === refId);
        if (layer) {
          const maxV = getLayerOpacity(layer);
          if (maxV > 0 && maxV < 100) {
            const o = layer.ks?.o;
            const scale = 100 / maxV;
            const arr = Array.isArray(o?.k) ? o.k : [];
            arr.forEach((kf: any) => {
              const ov = Array.isArray(kf.s) ? kf.s[0] : kf.s;
              if (isFinite(Number(ov))) {
                const nv = Number(ov) * scale;
                if (Array.isArray(kf.s)) kf.s[0] = nv; else kf.s = nv;
              }
            });
            const sl = imageList.querySelector<HTMLInputElement>('.o-slider[data-ind="' + layer.ind + '"]');
            if (sl) {
              sl.value = '100';
              const valEl = sl.parentElement?.querySelector('.o-val');
              if (valEl) valEl.textContent = '100%';
            }
            setStatus('纹理透明度已自动提升到 100%(使颜色可见),可在下方滑块调整');
          }
        }
        reRenderPreservingState();
      })
      .catch((e) => console.error('[百叶窗着色失败]', e));
  }, 200);
}

/* 图片颜色重置:
 *  - 叠加序列删除手动着色记录回到出厂色,滤镜保持挂着(序列本身靠滤镜着色),同时恢复该
 *    图层的不透明度,立即生效不重建;
 *  - 纹理图把资源 data URI 换回缓存的原始图,取色器与滑块同步回默认色,并重建预览。 */
function onImageColorReset(refId: string) {
  /* 首领入侵标题动画的立绘:资源换回未着色的原始地址,取色器回到白色、记录清空 —— 相当于"从没调过色"
   * (与「取色器选纯白」共用 restoreMandelBrickIcon:纯白本来就等于"原图标") */
  if (currentAnimKey === 'mandelbrick') {
    restoreMandelBrickIcon(refId);
    return;
  }
  /* 黑潮爆破的位图:把资源换回原始地址、清缓存、清掉记录 —— 相当于"从没调过色" */
  if (currentAnimKey === 'blast' && seqIndOfRef(refId) === null && !isSeqNameRef(refId)) {
    /* 带 AE「填充」效果的图层:重置 = 把填充色还原成动画原始值(记在 fillOriginalColor 里) */
    const entryLayer2 = blastTintableLayers(currentData).find((x: any) => String(x.refId) === refId) ?? null;
    const fillTarget2 = entryLayer2 ? findFillTarget(currentData, entryLayer2) : null;
    const orig = blastFillOriginalColor.get(blastTintKey(refId));
    if (fillTarget2?.colorParam?.v && orig) {
      fillTarget2.colorParam.v.k = orig.slice();
      blastTintHex.delete(blastTintKey(refId));
      /* 位图也要还原:烘焙是写进 asset.p 的,不改回来画面不会变 */
      for (const rid of gatherImageRefIds(currentData, fillTarget2.layer)) {
        const uri = fillBakeOriginalUri.get(blastTintKey(rid));
        const asset0 = (currentData.assets ?? []).find((a: any) => String(a.id) === rid);
        if (uri && asset0) { asset0.p = uri; invalidateBitmapCaches(asset0, uri); }
      }
      const ci0 = imageList.querySelector<HTMLInputElement>('.i-color[data-ref="' + refId + '"]');
      if (ci0) setColorPickerValue(ci0, fcToHex(orig));
      reRenderPreservingState();
      setStatus('填充颜色已还原为 ' + fcToHex(orig));
      return;
    }
    const asset = findAssetByRef(currentData, refId);
    const original = blastOriginalImageUri.get(blastTintKey(refId));
    if (!asset || !original) return;
    asset.p = original;
    blastTintHex.delete(blastTintKey(refId));
    invalidateBitmapCaches(asset, original);
    const ci = imageList.querySelector<HTMLInputElement>('.i-color[data-ref="' + refId + '"]');
    if (ci) setColorPickerValue(ci, '#ffffff');
    reRenderPreservingState();
    setStatus('图片图层已恢复原始素材色');
    return;
  }
  // 叠加序列:撤销手动着色,回到出厂色 #d82f28(滤镜仍然挂着),不重建动画
  if (isSeqNameRef(refId) || seqIndOfRef(refId) !== null) {
    const nm = isSeqNameRef(refId) ? refId.slice(SEQ_NAME_PREFIX.length) : seqNameByInd(seqIndOfRef(refId) as number);
    if (!nm) return;
    seqTints.delete(seqTintKey(nm));
    syncSeqTintFilters();
    const el = seqLayerElementByName(nm);
    if (el) applySeqTintToSvg(el);
    /* 恢复该序列的不透明度(调色时自动提到 100%,重置时一并还原) */
    const layer = findLayerInData(currentData, (currentData?.layers ?? []).find((l: any) => l.nm === nm)?.ind ?? -1)
      ?? (currentData?.layers ?? []).find((l: any) => l.nm === nm);
    if (layer && typeof layer.ind === 'number') resetLayerOpacity(layer.ind);
    const ci = imageList.querySelector<HTMLInputElement>('.i-color[data-ref="' + refId + '"]');
    const fallback = isBlindsSequenceName(nm) ? sequenceDefaultHex(nm) : '#ffffff';
    if (ci) setColorPickerValue(ci, fallback);
    setStatus(isBlindsSequenceName(nm) ? '叠加序列已恢复默认色 ' + fallback : '序列已恢复原始素材色');
    return;
  }
  const originalUri = baiyechuangOriginalUriOf(refId);
  if (!currentData || !originalUri) return;
  const asset = findAssetByRef(currentData, refId);
  if (!asset) return;
  asset.p = originalUri;
  // 默认色:主段百叶窗红色,百叶窗2/光金色
  const defaultHex = refId === 'image_1' ? '#e23b3b' : '#ffca5e';
  const ci = imageList.querySelector<HTMLInputElement>('.i-color[data-ref="' + refId + '"]');
  if (ci) setColorPickerValue(ci, defaultHex);
  const layer = (currentData.layers ?? []).find((l: any) => l.ty === 2 && l.refId === refId);
  if (layer) resetLayerOpacity(layer.ind);
  reRenderPreservingState();
}

/* ---------- AE 投影效果(ADBE Drop Shadow)渲染 ----------
 * lottie-web 不渲染 AE 效果,这里手动解析「投影」参数并渲染:
 * - SVG 渲染器:对图层 <g> 应用 CSS drop-shadow filter;
 * - Canvas 渲染器:在图层真正绘制内容的那一步(renderInnerContent)设置 ctx.shadow*,
 *   Canvas 的阴影会自然铺在内容下方,一次绘制即可。 */
/* 从图层效果列表里读出 AE「投影」(ADBE Drop Shadow)参数。
 * lottie-web 不渲染任何 AE 效果(ef 字段),必须自己解析:
 *  - e.ty === 25 是投影类型,e.en === 0 表示效果被关掉,跳过;
 *  - 参数按 ix 索引取:1 颜色、2 不透明度、3 角度、4 距离、5 柔化、6 仅阴影。
 *
 * 单位与坐标口径(与 lottie-web 原生 SVGDropShadowEffect / AE 完全对齐):
 *  - 颜色:[r,g,b,(a)] 0~1 浮点,交给 fcToHex;
 *  - 不透明度:0~255(百分比 × 2.55),除 255 再钳到 [0,1];
 *  - 角度:0° 指向正上方、顺时针为正(135° = 右下,180° = 正下)。
 *      屏幕 y 轴向下,所以 dx = 距离·sin(θ)、dy = −距离·cos(θ)。
 *      ⚠ 这里原先是 dx = 距离·cos(θ)、dy = −距离·sin(θ) —— 等于把方向整体转 90° 再镜像,
 *      22 处投影(133/135/165/180/195/102°)全跑到了左上,这是「和 AE 对不上」的主因;
 *  - 距离:图层坐标系像素。滤镜/阴影的长度会随图层缩放旋转,与 AE「效果作用于图层变换之前」一致;
 *  - 柔化(softness):高斯模糊量。lottie 原生取 stdDeviation = 柔化/4;
 *      CSS drop-shadow 的模糊半径实测与 stdDeviation 近似 1:1(同版本 Chromium 上标定),
 *      所以 CSS 也用 柔化/4 —— 原先用 /2,阴影会明显比 AE 软一倍;
 *      Canvas 的 shadowBlur 口径是 2σ,因此用 柔化/2(见 patchCanvasDropShadow)。
 *  - ix 6「仅阴影」:本项目 22 处素材全部为 0,未单独实现(置 1 时仍按普通投影渲染)。
 * 参数缺失或结构异常时返回 null,调用方保持原样渲染。 */
type DropShadow = { color: string; alpha: number; dx: number; dy: number; softness: number };

function getDropShadow(layer: any): DropShadow | null {
  const ef = layer?.ef;
  if (!Array.isArray(ef)) return null;
  const ds = ef.find((e: any) => e.ty === 25 && e.en !== 0);
  if (!ds || !Array.isArray(ds.ef)) return null;
  /* 参数值一般是标量或颜色数组;若被做成关键帧(元素是 {t,s} 对象)就取首关键帧,
   * 宁可当静态值画,也不要把整层投影丢掉。 */
  const getVal = (ix: number) => {
    const p = ds.ef.find((x: any) => x.ix === ix);
    let v = p && p.v ? p.v.k : undefined;
    if (Array.isArray(v) && v.length > 0 && v[0] && typeof v[0] === 'object' && 's' in (v[0] as object)) {
      v = (v[0] as any).s;
    }
    return v;
  };
  const color = getVal(1);
  const opacity = getVal(2);
  const angle = getVal(3);
  const distance = getVal(4);
  const softness = getVal(5);
  if (!Array.isArray(color) || typeof opacity !== 'number' || typeof angle !== 'number' || typeof distance !== 'number') return null;
  const rad = (angle * Math.PI) / 180;
  return {
    color: fcToHex([color[0], color[1], color[2]]),
    alpha: Math.max(0, Math.min(1, opacity / 255)),
    dx: distance * Math.sin(rad),
    dy: -distance * Math.cos(rad),
    softness: typeof softness === 'number' && isFinite(softness) ? Math.max(0, softness) : 0,
  };
}

/* 拼出 SVG 渲染器用的 filter 字符串:drop-shadow(dx dy 模糊半径 #rrggbbaa)。
 * CSS 的 8 位十六进制颜色把 alpha 直接写在颜色里,这里由 0~1 的 alpha 换算成两位。
 * 模糊半径取 柔化/4:与 lottie 原生投影的 stdDeviation = 柔化/4 同口径(实测 CSS 的
 * drop-shadow 模糊半径与 stdDeviation 近似 1:1),这样 SVG 预览/光栅化导出与 Canvas 一致。 */
function dropShadowCss(ds: DropShadow): string {
  const a = Math.round(ds.alpha * 255).toString(16).padStart(2, '0');
  const blur = ds.softness / 4;
  return 'drop-shadow(' + ds.dx.toFixed(2) + 'px ' + ds.dy.toFixed(2) + 'px ' + blur.toFixed(2) + 'px ' + ds.color + a + ')';
}

/* 拼出 Canvas 渲染器用的 rgba() 颜色字符串(0~255 的整数分量 + 0~1 的 alpha)。 */
function dropShadowRgba(ds: DropShadow): string {
  return 'rgba(' + parseInt(ds.color.slice(1, 3), 16) + ',' + parseInt(ds.color.slice(3, 5), 16) + ',' + parseInt(ds.color.slice(5, 7), 16) + ',' + ds.alpha + ')';
}

/* 给 SVG 渲染器里的单个图层挂投影:直接写 layerElement(即图层的 <g>)的 style.filter。
 * 由 patchSvgRendererTree 在动画载入/重建时逐层调用;重复调用是幂等的(整串赋值),
 * 不会叠加出双重阴影。 */
function patchSvgDropShadow(el: any) {
  if (!el.layerElement) return;
  /* 只处理投影。AE「填充」不在这里实现 —— 见 bakeFillColor 的说明:
   * 填充改走"烘焙进位图资源",预览与导出走同一条位图路径。
   * (历史注释曾把原因写成"<img> 独立文档里 filter 不产出像素":那只对**引用站外
   *  离屏滤镜的 url(#…)** 成立;内联在本图层 style 上的 drop-shadow() 属于文档内滤镜,
   *  序列化后照样生效 —— 投影正是靠这一点在光栅化导出里保留下来。) */
  const ds = getDropShadow(el.data);
  el.layerElement.style.filter = ds ? dropShadowCss(ds) : '';
}

/* ---------- AE「填充」的落地方式:烘焙进位图 ----------
 * 为什么不用 CSS/SVG filter:导出走「SVG 逐帧光栅化」——把当帧 SVG 序列化成**独立文档**再用 <img> 加载;
 * 实测该环境里 CSS filter 与 SVG <filter>(feFlood+feComposite、feColorMatrix 都试过)**均不产出像素**
 * (滤镜定义内联或外链都一样),结果是导出画面直接缺掉整层,而预览正常(预览里滤镜在同文档内、能解析)。
 * 所以改成站点最擅长的那条路:**把颜色烘焙进位图资源**(与「百叶窗.png」调色完全同一套):
 *   · 填充挂在**图片图层**上 → 着色该图层的资源;
 *   · 填充挂在**预合成**上(HUD 底条就是这样) → 着色该预合成内部的位图资源。
 * 预览与导出读的都是同一个 asset.p,两边天然一致,且不依赖任何滤镜。 */
const fillBakeOriginalUri = new Map<string, string>(); // '动画key:refId' → 该资源的原始地址

/* 该图层(或它引用的预合成)覆盖到的所有位图资源 id */
function gatherImageRefIds(data: any, layer: any): string[] {
  const out: string[] = [];
  const push = (id: unknown) => {
    const s = String(id);
    if (s && s !== 'undefined' && out.indexOf(s) < 0) out.push(s);
  };
  const walk = (layers: any[]) => {
    for (const l of layers ?? []) {
      if (l?.ty === 2 && typeof l.refId === 'string') push(l.refId);
      if (Array.isArray(l.layers)) walk(l.layers);
    }
  };
  if (layer?.ty === 2 && typeof layer.refId === 'string') push(layer.refId);
  const refId = typeof layer?.refId === 'string' ? layer.refId : '';
  if (refId) {
    const comp = (data?.assets ?? []).find((a: any) => String(a.id) === refId);
    if (comp && Array.isArray(comp.layers)) walk(comp.layers);
  }
  if (Array.isArray(layer?.layers)) walk(layer.layers);
  return out;
}

/* 按当前填充参数把颜色烘焙到相关位图:目标色与**原素材像素**按 alpha 混合。 */
async function bakeFillColor(layer: any, color: string, alpha: number): Promise<void> {
  if (!currentData) return;
  for (const refId of gatherImageRefIds(currentData, layer)) {
    const asset = (currentData.assets ?? []).find((a: any) => String(a.id) === refId);
    if (!asset || typeof asset.p !== 'string') continue;
    const key = blastTintKey(refId);
    if (!fillBakeOriginalUri.has(key) && !isBlastTintedUri(asset.p)) {
      fillBakeOriginalUri.set(key, asset.p);
    }
    const original = fillBakeOriginalUri.get(key);
    if (!original) continue;
    try {
      const src = await getImageTintSource(original);
      const canvas = document.createElement('canvas');
      canvas.width = src.img.width;
      canvas.height = src.img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      const tinted = tintImageDataMultiply(src.data, color);
      const out = new ImageData(new Uint8ClampedArray(src.data.data), src.data.width, src.data.height);
      const d0 = src.data.data, d1 = tinted.data, d2 = out.data;
      for (let i = 0; i < d2.length; i += 4) {
        for (let c = 0; c < 3; c++) d2[i + c] = Math.round(d0[i + c] * (1 - alpha) + d1[i + c] * alpha);
      }
      ctx.putImageData(out, 0, 0);
      asset.p = canvas.toDataURL('image/png');
      invalidateBitmapCaches(asset, original);
    } catch (e) {
      console.error('[填充烘焙失败]', e);
    }
  }
}

/* ---------- AE 填充效果(ADBE Fill)解析 ----------
 * lottie-web 不渲染 AE 效果,所以「填充」要自己补:它把图层内容整体刷成指定颜色(保留 alpha 形状),
 * 画面里那条青色 HUD 底条就是这么来的 —— 「预合成 2」上挂着 ty:21「填充」,颜色 #81CAF6。
 * 这里只负责**解析参数**;真正落地见 bakeFillColor(烘焙进位图,预览与导出同一份数据)。
 * 参数:ix 1=填充蒙版、2=所有蒙版、3=颜色、4=反转、5=水平羽化、6=垂直羽化、7=不透明度。
 * 只支持无蒙版约束、无羽化、无反转的常见形态(本项目数据就是这种);其余形态返回 null 不处理,
 * 免得画出与 AE 不一致的东西。 */
type FillEffect = { color: string; alpha: number };
function getFillEffect(layer: any): FillEffect | null {
  const ef = layer?.ef;
  if (!Array.isArray(ef)) return null;
  const fill = ef.find((e: any) => e.ty === 21 && e.mn === 'ADBE Fill' && e.en !== 0);
  if (!fill || !Array.isArray(fill.ef)) return null;
  const getVal = (ix: number) => {
    const p = fill.ef.find((x: any) => x.ix === ix);
    return p ? p.v?.k : undefined;
  };
  const color = getVal(3);
  if (!Array.isArray(color)) return null;
  // 带蒙版约束 / 羽化 / 反转的形态不支持(会与 AE 结果不一致,宁可不画)
  if (Number(getVal(1)) !== 0 || Number(getVal(2)) !== 0) return null;
  if (Number(getVal(4)) !== 0) return null;
  if (Number(getVal(5)) !== 0 || Number(getVal(6)) !== 0) return null;
  const opacity = getVal(7);
  /* Bodymovin 对「填充」的不透明度有两种写法:0~1 的小数(实测本项目是 0.5 / 1)或 0~100 的百分数。
   * 早期按百分数一律 /100,把 0.5 变成了 0.005 —— 填充几乎全透明,表现为"改了颜色画面没反应"。
   * 判据:值 > 1 才当百分数。 */
  let alpha = 1;
  if (typeof opacity === 'number' && isFinite(opacity)) {
    alpha = opacity > 1 ? opacity / 100 : opacity;
    alpha = Math.max(0, Math.min(1, alpha));
  }
  return { color: fcToHex([color[0], color[1], color[2]]), alpha };
}

/* 填充滤镜的 CSS filter 串:colorize(换成目标色) + 可选的 alpha 缩放。
 * alpha 用站点既有的离屏滤镜(df-fill-alpha-*),由 ensureFillAlphaFilter 懒创建。 */
/* 注:AE「填充」不再用 SVG 滤镜实现 —— 导出把当帧 SVG 序列化成独立文档用 <img> 加载,
 * 该环境下 CSS/SVG filter 实测不产出像素(会缺层)。改走 bakeFillColor 的位图烘焙。 */


/* Canvas 的 ctx.shadow* 是设备像素,**不受当前变换矩阵影响**(实测:缩放 200% 的图层,
 * 阴影偏移不会跟着翻倍;预览 dpr=2 时阴影只有一半大)。
 * AE 的投影作用在图层变换之前,所以这里按当前绘制变换矩阵把偏移/模糊换算到设备像素:
 * 预览(dpr/适配缩放)与导出(dpr=1)才都跟 SVG 版一致。
 * 模糊:Canvas 的 shadowBlur 口径是 2σ(lottie/AE 的 σ = 柔化/4),所以取 柔化/2 再乘缩放系数。 */
function canvasShadowMetrics(ctx: any, ds: DropShadow): { dx: number; dy: number; blur: number } {
  let a = 1, b = 0, c = 0, d = 1;
  try {
    const m = typeof ctx.getTransform === 'function' ? ctx.getTransform() : null;
    if (m) { a = m.a; b = m.b; c = m.c; d = m.d; }
  } catch { /* 老内核没有 getTransform:按 1:1 处理 */ }
  const det = Math.abs(a * d - b * c) || 1;
  return {
    dx: a * ds.dx + c * ds.dy,
    dy: b * ds.dx + d * ds.dy,
    blur: (ds.softness / 2) * Math.sqrt(det),
  };
}

/* 给 Canvas 渲染器里的图层补投影:包住 renderInnerContent —— 这一步才是"这个图层画了什么",
 * 而且此时 ctx 的变换已经含图层自身的位置/缩放/旋转(见 CVBaseElement.renderFrame 里的
 * ctxTransform(this.finalTransform.localMat)),正好用来把阴影换算到设备像素。
 * 只画一遍:Canvas 的阴影本来就是在每次绘制的内容下方铺一层,内容随后盖上去。
 * ⚠ 早期实现是画两遍(先带阴影画一遍、再清晰覆盖一遍),为的是盖掉"后一次绘制的阴影压在前
 * 一次内容上"的多段绘制瑕疵;代价却是半透明图层被叠两次(50% 透明度叠成 75%),整段淡入淡出
 * 的文字都会发亮 —— 本项目 22 处投影层都是单次绘制(单行纯填充文字 / 单图 / 单填充形状),
 * 单次绘制就是正确结果,双绘的代价远大于收益,已去掉。
 * (若日后真出现"描边 + 多行文字"这类多段绘制又带投影的素材,再改成离屏图层合成。) */
function patchCanvasDropShadow(el: any) {
  const ds = getDropShadow(el.data);
  if (!ds) return;
  const rgba = dropShadowRgba(ds);
  /* 在"设置好阴影 → 绘制 → 还原阴影四件套"之间执行 draw。
   * 刻意不用 ctx.save()/restore():lottie 的 canvas 渲染器自己缓存了 fillStyle/globalAlpha/
   * 变换,靠 save/restore 成对维护;外面再套一层原生 save/restore 会把原生状态拨回去而缓存
   * 不知情,后续元素可能命中错误缓存(颜色错乱)。阴影四件套 lottie 从不使用,单独存取最安全,
   * 也支持"预合成投影里再套子图层投影"这种嵌套。 */
  const withShadow = (ctx: any, draw: () => any) => {
    if (!ctx || typeof ctx.shadowColor !== 'string') return draw();
    const prevColor = ctx.shadowColor;
    const prevBlur = ctx.shadowBlur;
    const prevX = ctx.shadowOffsetX;
    const prevY = ctx.shadowOffsetY;
    const m = canvasShadowMetrics(ctx, ds);
    ctx.shadowColor = rgba;
    ctx.shadowBlur = m.blur;
    ctx.shadowOffsetX = m.dx;
    ctx.shadowOffsetY = m.dy;
    try {
      return draw();
    } finally {
      ctx.shadowColor = prevColor;
      ctx.shadowBlur = prevBlur;
      ctx.shadowOffsetX = prevX;
      ctx.shadowOffsetY = prevY;
    }
  };
  /* 首选:包 renderInnerContent(lottie 的 5 类 canvas 元素都有这个方法)。 */
  const inner = (el as any).renderInnerContent;
  if (typeof inner === 'function' && !el.__dfShadowInnerPatched) {
    el.__dfShadowInnerPatched = true;
    const origInner = inner.bind(el);
    el.renderInnerContent = function (this: any) {
      return withShadow(this.canvasContext, origInner);
    };
    return;
  }
  /* 兜底(理论上走不到):没有 renderInnerContent 的元素才退回包 renderFrame。
   * 这条路径上图层变换要等 orig 内部才应用,取到的设备比例会滞后一帧,仅作保险。 */
  const orig = (el as any).renderFrame ? (el as any).renderFrame.bind(el) : null;
  if (!orig) return;
  el.renderFrame = function (this: any, forceRender: boolean) {
    return withShadow(this.canvasContext, () => orig(forceRender));
  };
}

/* ---------- 弹窗叠加层(windows_animation) ----------
 * windows_animation.json 与主动画同尺寸(1920×1080@60fps),作为可选叠加层显示:
 * - 由「显示弹窗」复选框控制显隐;
 * - 与主动画按帧号同步(goToAndStop),播放/暂停/拖动时间轴/渲染器切换都跟随主动画;
 * - 文字图层可改文字/颜色/对齐(默认居中,即文档数据 j=2,lottie 每帧按实际文字
 *   宽度原生居中,参考 renderInnerContent 中 doc.j 的对齐分支);
 * - 颜色图层可改填充/描边,但名称含「蒙版」的图层不可改色。 */
/* 弹窗叠加层状态:popupData 是解析后的 JSON(编辑文字/颜色改的是它,不是动画实例),
 * popupAnim 是独立于主动画的第二个 lottie 实例,popupLastFrame 与 tick 里的 lastFrame
 * 同理(初值 -1 保证首帧一定同步)。popupEditTimer 是弹窗文字编辑的防抖句柄。
 *
 * ⚠️ popupData 的语义是"**当前这套动画**的弹窗数据",它会随动画切换被整体改写
 * (switchAnimation 里 `popupData = def.popup()`,没有弹窗的动画拿到 null)。
 * 所以它**不能**同时充当"撤离动画的弹窗素材"这个长期缓存 —— 撤离动画自己的那份放在
 * extractionPopupData 里(见 ensureExtractionData)。这两者混用会造成一个很难发现的 bug:
 *   进入任一无弹窗的动画 → popupData 被置为 null → 切回撤离动画时 def.popup() 读到的
 *   就是这个 null → 侧栏「弹窗图层」整块隐藏,而且 ensureExtractionData 因为
 *   bootDataPromise 已经 resolved 而不会重新下载,于是**整场会话再也回不来**(状态栏也不报错)。
 * 注册表里 extraction 的 popup() 因此必须指向 extractionPopupData,而不是 popupData。 */
let popupData: any = null;
let popupVisible = false; // 弹窗默认关闭,由「显示弹窗」复选框开启
let popupAnim: AnimationItem | null = null;
let popupLastFrame = -1;
let popupEditTimer: number | undefined;

/* 弹窗实例的宿主:与主动画同一套双缓冲做法 —— 新实例先在隐藏宿主里建好,就绪后整层换上,
 * 编辑弹窗内容时叠加层不会闪一下。 */
let popupHost: HTMLDivElement | null = null;
/* 弹窗实例是用哪个渲染器建的:主动画重建可能把渲染器降级成 SVG(改字 / 亮度遮罩),
 * 这时叠加层必须跟着换,否则两套渲染器混用会看到不一致的文字与滤镜(见 reRenderPreservingStateCore)。 */
let popupRenderer: 'svg' | 'canvas' | '' = '';
/* 「正在隐藏宿主里构建、还没换屏」的弹窗实例。弹窗重建没有单飞队列(编辑回调可能从
 * 取色器、文字、重置多处并发触发),必须自己挡住连发:否则两次构建都会换屏,先换上的那个
 * 宿主留在叠加层里,变成叠了两层弹窗、旧实例也漏销毁。 */
let popupBuilding: AnimationItem | null = null;
let popupBuildingHost: HTMLDivElement | null = null;

/* 销毁弹窗实例并清空容器:destroy() 会移除 lottie 自己创建的 SVG/Canvas 节点。
 * 用 try/catch 兜底 —— 实例尚未加载完(或已被销毁过)时 destroy 可能抛错,
 * 重建流程不该因此中断。 */
function destroyPopupAnim() {
  if (popupBuilding) {
    discardAnimInstance(popupBuilding, popupBuildingHost);
    popupBuilding = null;
    popupBuildingHost = null;
  }
  if (popupAnim) {
    try { popupAnim.destroy(); } catch { /* ignore */ }
    popupAnim = null;
  }
  popupHost = null;
  popupRenderer = '';
  popupLastFrame = -1;
  popupLayer.innerHTML = '';
}

/* 重建弹窗叠加层:渲染器切换、颜色/形状编辑、重置后都要整体重建 —— 改 JSON 不会自动生效,
 * lottie 只在 loadAnimation 时读一次数据。
 * 三个关键点:
 *  - loop 与 autoplay 都关:弹窗帧号完全由 tick 按主动画帧号驱动(goToAndStop),
 *    自己播放会与主动画漂移;
 *  - 新实例要挂上与主动画相同的渲染补丁(patch*RendererTree),否则弹窗里的投影、
 *    文字兜底渲染等行为与主动画不一致;
 *  - 双缓冲:旧实例一直显示到新实例在同一帧就绪,换屏与销毁在同一个任务里完成,
 *    所以编辑弹窗内容时叠加层不会出现空白帧。 */
function rebuildPopupOverlay() {
  // destroyAnim() 会清空 previewInner,弹窗层可能被移除,先重新挂回(即使当前隐藏也要保持挂载)
  if (!popupLayer.isConnected) previewInner.appendChild(popupLayer);
  if (!popupVisible || !popupData) {
    destroyPopupAnim();
    popupLayer.hidden = true;
    return;
  }
  popupLayer.hidden = false;
  popupLayer.style.width = popupData.w + 'px';
  popupLayer.style.height = popupData.h + 'px';
  // 连发保护:上一次还没换屏的构建直接丢掉(它的宿主也一起移除),只让最新一次生效
  if (popupBuilding) {
    discardAnimInstance(popupBuilding, popupBuildingHost);
    popupBuilding = null;
    popupBuildingHost = null;
  }
  const renderer = selRenderer.value === 'canvas' ? 'canvas' : 'svg';
  const oldAnim = popupAnim;
  const oldHost = popupHost;
  const host = createAnimHost('preview-popup-host');
  popupLayer.appendChild(host);
  let next: AnimationItem;
  try {
    next = lottie.loadAnimation({
      container: host,
      renderer,
      loop: false,
      autoplay: false,
      animationData: popupData,
      audioFactory,
    });
  } catch (e) {
    popupBuilding = null;
    popupBuildingHost = null;
    discardAnimInstance(null, host);
    setStatus('弹窗载入失败: ' + (e as Error).message, true);
    return;
  }
  if (renderer === 'canvas') patchCanvasRendererTree(next.renderer as any);
  else patchSvgRendererTree(next.renderer as any);
  popupBuilding = next;
  popupBuildingHost = host;
  let swapped = false;
  const swap = () => {
    if (swapped) return;
    swapped = true;
    if (popupBuilding !== next) return; // 已被更新的构建顶替(它自己的宿主已清掉)
    popupBuilding = null;
    popupBuildingHost = null;
    /* 新实例在第 0 帧建好,而界面此刻要显示的是主动画的当前帧:先画到同一帧再换屏,
     * 否则会看到叠加层跳回第 0 帧一瞬。之后由 tick 继续逐帧驱动。 */
    try { next.goToAndStop(Math.round(anim?.currentFrame ?? 0), true); } catch { /* ignore */ }
    (next as any).__dfGlyph = !!(popupData?.chars && popupData.chars.length);
    host.classList.remove('is-staging');
    popupAnim = next;
    popupHost = host;
    popupRenderer = renderer;
    popupLastFrame = -1;
    discardAnimInstance(oldAnim, oldHost);
  };
  next.addEventListener('DOMLoaded', swap);
  next.addEventListener('config_ready', swap);
  requestAnimationFrame(() => { if (next.isLoaded) swap(); });
}

/* 保留当前帧地重建弹窗:换屏由 rebuildPopupOverlay 在实例就绪时完成(新实例先画到主动画当前帧),
 * 这里只需发起重建;popupAnim 为空(弹窗未显示或上次重建失败)时无事可做。 */
function rebuildPopupPreservingState() {
  if (!popupAnim) return;
  rebuildPopupOverlay();
}

/* 写入文字对齐方式 j(0 = 左、1 = 右、2 = 居中,取值同 AE/Bodymovin)。
 * 与 setLayerText 一样兼容关键帧数组与静态文档两种结构;j = 2 时 lottie 每帧按实际文字宽度
 * 重新居中,所以改完文字不需要挪锚点。 */
function setLayerAlign(layer: any, j: number) {
  const td = layer?.t?.d?.k;
  if (!td) return;
  if (Array.isArray(td)) {
    for (const kf of td) if (kf.s) kf.s.j = j;
  } else if (td.s) {
    td.s.j = j;
  }
}

/* 取文字图层的文档对象(t.d.k → s):关键帧写法取第一段,静态写法直接取 s。
 * 与 textOfLayer 的区别是返回整个文档(含字号 s、字距 tr、对齐 j、字体 f),
 * 改对齐和量文字宽度都要用它。 */
function textDocOf(layer: any): any | null {
  const td = layer?.t?.d?.k;
  return (Array.isArray(td) ? td[0]?.s : td?.s) ?? null;
}

/* ---------- 弹窗宽度自适应文字宽度 ----------
 * 弹窗底板(「弹窗用的底板」「弹窗底部」)以锚点(合成 x=960)为中心,文字以自身
 * 锚点(x=975.11)为中心,j=2 居中排列。两者锚点距离固定,因此只要底板宽度增量
 * 与文字宽度增量一致,左右留白就保持恒定:
 *   新底板X缩放 = 原X缩放 × (底板原宽 + 文字增量) / 底板原宽
 * 文字增量按文字图层自身缩放折算为合成单位(本例 40.215%)。 */
/* 量文字宽度用的离屏 canvas 2D 上下文:懒创建后常驻复用。
 * measureText 只需要一个 ctx,不必挂进 DOM;若每次测量都新建 canvas,防抖后的每次编辑
 * (要量多行文字、两段底框与弹窗)都会持续分配。 */
let popupMeasureCtx: CanvasRenderingContext2D | null = null;

function getPopupMeasureCtx(): CanvasRenderingContext2D | null {
  if (!popupMeasureCtx) {
    popupMeasureCtx = document.createElement('canvas').getContext('2d');
  }
  return popupMeasureCtx;
}

/* 用真实内嵌字体测量一段文字的最大行宽(文字空间 px,字号 = doc.s) */
function measurePopupTextWidth(text: string, doc: any): number {
  const ctx = getPopupMeasureCtx();
  if (!ctx || !doc || !doc.s) return 0;
  const fontDef = (popupData?.fonts?.list ?? []).find((f: any) => f.fName === doc.f || f.fFamily === doc.f);
  const family = (fontDef && fontDef.fFamily) || doc.f || 'sans-serif';
  ctx.font = doc.s + 'px ' + quoteFontFamily(family);
  const tracking = (doc.tr || 0) * 0.001 * (doc.s || 0); // 每字母字距(与 lottie 渲染一致)
  /* 多行文字取最长一行的宽度:底板/图标是按最长行居中的,只量第一行会算窄。 */
  let maxW = 0;
  for (const line of String(text).split('\r')) {
    const w = ctx.measureText(line).width + tracking * line.length;
    if (w > maxW) maxW = w;
  }
  return maxW;
}

/* 弹窗文字图层的原始文字(用于计算增量) */
const popupOrigTexts = new Map<number, string>();

/* 弹窗底板几何:名称匹配的图层,记录基准 X 缩放与形状基准宽度 */
const POPUP_PANEL_NAMES = ['弹窗用的底板', '弹窗底部'];
let popupPanelBaseScaleX = 0;
let popupPanelBaseShapeW = 0;

/* 递归(含预合成)按名称找弹窗底板图层。名称是 AE 里的图层名,硬编码在 POPUP_PANEL_NAMES 里,
 * 换一份 AE 导出就要同步修改。返回原始图层对象引用,调用方就地改 ks.s。 */
function findPanelLayers(): any[] {
  if (!popupData) return [];
  const out: any[] = [];
  const walk = (layers: any[]) => {
    for (const l of layers ?? []) {
      if (POPUP_PANEL_NAMES.includes(l.nm)) out.push(l);
      if (Array.isArray(l.layers)) walk(l.layers);
    }
  };
  walk(popupData.layers);
  return out;
}

/* 弹窗文字图层缩放(本例 40.215%,静态) */
function popupTextLayerScale(): number {
  if (!popupData) return 1;
  for (const t of collectTextLayers(popupData)) {
    const layer = findLayerByInd(popupData.layers, t.ind);
    const s = layer?.ks?.s;
    if (s && s.a === 0 && Array.isArray(s.k) && s.k[0]) return s.k[0] / 100;
  }
  return 1;
}

/* 弹窗蒙版几何:记录其 X 缩放动画关键帧的基准值(终值 276.8) */
const POPUP_MASK_NAMES = ['蒙版'];
let popupMaskBaseKeys: { s: number[] }[] = [];

/* 找弹窗的「蒙版」图层:它的 X 缩放带关键帧(起始 0 → 终值),底板加宽时整条关键帧都要
 * 按同一个系数放大,否则动画中途会露出底板边缘。 */
function findMaskLayers(): any[] {
  if (!popupData) return [];
  const out: any[] = [];
  const walk = (layers: any[]) => {
    for (const l of layers ?? []) {
      if (POPUP_MASK_NAMES.includes(l.nm)) out.push(l);
      if (Array.isArray(l.layers)) walk(l.layers);
    }
  };
  walk(popupData.layers);
  return out;
}

/* 弹窗图标几何:感叹号字形(锚点右偏 204.8)与菱形底座(中心=锚点) */
const POPUP_ICON_NAMES = ['感叹号', '感叹号的底'];
const ICON_GAP = 4;      // 图标右缘与文字左缘的间距(合成单位,越小越靠右)
const ICON_HALF_W = 11.3; // 菱形底座包围盒半宽(18.25×0.87408×√2/2)

/* 找感叹号图标的两层(字形「感叹号」+ 菱形底座「感叹号的底」)。
 * 它们必须一起改 X 位置才能保持相对关系,见 positionPopupIcon。 */
function findIconLayers(): any[] {
  if (!popupData) return [];
  const out: any[] = [];
  const walk = (layers: any[]) => {
    for (const l of layers ?? []) {
      if (POPUP_ICON_NAMES.includes(l.nm)) out.push(l);
      if (Array.isArray(l.layers)) walk(l.layers);
    }
  };
  walk(popupData.layers);
  return out;
}

/* NULL CONTROL 父级原点合成X(= NULL_p.x - NULL_a.x,本例 789.136) */
function popupNullOriginX(): number {
  const nullLayer = (popupData?.layers ?? []).find((l: any) => l.nm === 'NULL CONTROL' || l.ind === 7);
  const p = nullLayer?.ks?.p, a = nullLayer?.ks?.a;
  if (p && a && p.a === 0 && a.a === 0) return p.k[0] - a.k[0];
  return 789.136;
}

/* 弹窗文字图层锚点的合成X(固定,j=2 居中中心) */
function popupTextAnchorCompX(): number {
  for (const t of collectTextLayers(popupData)) {
    const layer = findLayerByInd(popupData.layers, t.ind);
    const s = layer?.ks?.s, p = layer?.ks?.p, a = layer?.ks?.a;
    if (s && p && a && s.a === 0 && p.a === 0 && a.a === 0) {
      return popupNullOriginX() + p.k[0] - (s.k[0] / 100) * a.k[0];
    }
  }
  return 975.11;
}

/* 弹窗原始文字宽度(合成单位,测量 × 文字图层缩放) */
function popupOrigTextWidthComp(): number {
  let w = 0;
  for (const t of collectTextLayers(popupData)) {
    const layer = findLayerByInd(popupData.layers, t.ind);
    const doc = layer ? textDocOf(layer) : null;
    if (!doc) continue;
    const m = measurePopupTextWidth(popupOrigTexts.get(t.ind) ?? '', doc) * popupTextLayerScale();
    if (m > w) w = m;
  }
  return w;
}

/* 感叹号图标中心合成X:始终位于文字左缘左侧固定间距 */
function popupIconCenterCompX(deltaComp: number): number {
  const textLeft = popupTextAnchorCompX() - (popupOrigTextWidthComp() + deltaComp) / 2;
  return textLeft - ICON_GAP - ICON_HALF_W;
}

/* 定位感叹号图标(字形 + 菱形底座)到文字左侧,随文字左缘移动 */
function positionPopupIcon(deltaComp: number) {
  const cxNull = popupIconCenterCompX(deltaComp) - popupNullOriginX();
  for (const layer of findIconLayers()) {
    const p = layer?.ks?.p;
    if (!(p && p.a === 0 && Array.isArray(p.k))) continue;
    if (layer.nm === '感叹号的底') {
      p.k[0] = cxNull; // 菱形中心即锚点
    } else if (layer.nm === '感叹号') {
      p.k[0] = cxNull + 204.8; // 字形在锚点右侧 204.8(形状空间)
    }
  }
}

/* 文字宽度变化 → 同步调整底板/蒙版宽度与图标位置(增量一致,两侧留白不变) */
function adaptPopupPanelWidth() {
  /* 这里只改 popupData 里的几何数值,不碰动画实例 —— 调用方随后用 rebuildPopupPreservingState
   * 重建才会显示出来;两段基准几何未捕获(基准缩放/基准宽为 0)时直接放弃,避免除零。 */
  if (!popupData || popupPanelBaseScaleX <= 0 || popupPanelBaseShapeW <= 0) return;
  // 取所有文字图层中"增长最多"的增量(负数=整体变短,面板同样收窄)
  let deltaText: number | null = null;
  for (const t of collectTextLayers(popupData)) {
    const layer = findLayerByInd(popupData.layers, t.ind);
    const doc = layer ? textDocOf(layer) : null;
    if (!doc) continue;
    const cur = measurePopupTextWidth(doc.t ?? '', doc);
    const orig = measurePopupTextWidth(popupOrigTexts.get(t.ind) ?? '', doc);
    const d = cur - orig;
    if (deltaText === null || d > deltaText) deltaText = d;
  }
  if (deltaText === null) return;
  const deltaComp = deltaText * popupTextLayerScale(); // 折算合成单位
  // 注意:popupPanelBaseScaleX 是百分数(如 280.202),换算小数后才是底板原宽
  const panelW = popupPanelBaseShapeW * (popupPanelBaseScaleX / 100);
  const k = (panelW + deltaComp) / panelW;
  // 1) 底板宽度
  const newScale = popupPanelBaseScaleX * k;
  for (const layer of findPanelLayers()) {
    const s = layer?.ks?.s;
    if (s && s.a === 0 && Array.isArray(s.k)) {
      s.k[0] = newScale;
    }
  }
  // 2) 蒙版宽度(动画关键帧 X 同比例,0 与终值都 ×k)
  for (const layer of findMaskLayers()) {
    const s = layer?.ks?.s;
    if (!s || !Array.isArray(s.k)) continue;
    s.k.forEach((kf: any, i: number) => {
      const base = popupMaskBaseKeys[i];
      if (base && Array.isArray(kf.s) && base.s) kf.s[0] = base.s[0] * k;
    });
  }
  // 3) 感叹号图标:定位到文字左侧,随文字左缘移动
  positionPopupIcon(deltaComp);
}

/* ---------- 底框宽度自适应文字(主段 + 二次扫描段) ----------
 * 位置暴露动画的「底框」「底框(可见)」是文字底下的黑色框(矩形 235.143×56)。
 * 当文字超过 4 字时,底框 X 缩放按文字宽度增量同比例放大,保持左右留白不变;
 * ≤4 字时保持原始大小。二次扫描段(ind≥100)采用同样的自适应规则(其底框默认
 * 缩放基准为 160.164%,适配 8 字「即将扫描移动单位」)。每段独立记录基准几何。 */
const DIKUANG_NAMES = ['底框', '底框(可见)', '底框 可见']; // 第二段 AE 导出名为「底框 可见」(空格)
const DIKUANG_RECT_NM = '矩形 1'; // 底框中的黑色主矩形形状组

/* 底框可见副本的图层名:第一段「底框(可见)」、第二段「底框 可见」 */
function isDikuangVisibleName(nm: string): boolean {
  return nm === '底框(可见)' || nm === '底框 可见';
}

interface DikuangSeg {
  seg: 'main' | 'next';
  textInd: number;   // 文字图层 ind:4 / 104
  iconInd: number;   // 图标图层 ind:5 / 105
  parentInd: number; // 父级空 2 ind:3 / 103
  inSeg: (ind: number) => boolean; // ind < 100 / >= 100
  baseScaleKeys: { s: number[] }[];
  baseShapeW: number;
  origText: string;
  textScale: number;   // 文字图层终态缩放(小数)
  frameScale: number;  // 底框图层终态 X 缩放(小数)
  parentScale: number; // 父级空 2 终态缩放(小数)
  parentScaleKeys: { t: number; s0: number; ox: number; oy: number; ix: number; iy: number }[];
  iconBasePosKeys: { t: number; s: number }[]; // 图标位置 X 关键帧基准(空 2 空间,含时刻 t)
  visibleInd: number;      // 底框(可见)图层 ind:8 / 108
  rectBaseOpacity: number; // 「矩形 1」形状组原始不透明度
  /* 「光.png」是绝对层(不属于空 2 组),底框加宽时它不会跟着走,必须按同一仿射变换
   * 手动改写它的位移关键帧,否则光带只扫到加宽前的位置。 */
  lightInd: number;        // 光.png 图层 ind(该段没有则为 -1)
  lightBasePosKeys: { t: number; s: number }[]; // 光.png 位移 X 关键帧基准(合成空间,含时刻 t)
  platePivotX: number | null; // 底框缩放枢轴(合成空间 X):仿射变换的定点
}
/* 当前动画的底框段表:载入时由 captureDikuangBaseState 重建。
 * 「主段」一定存在,「二次扫描段」只在该动画是两段合并(见 isMergedNext)时才追加。 */
let dikuangSegs: DikuangSeg[] = [];

/* 用「底框(可见)」图层的 ind 反查所属段:矩形不透明度滑块的 data-ind 只有图层 ind,
 * 靠它能定位到所属段,进而拿到该段「矩形 1」的基准不透明度。 */
function dikuangSegByVisibleInd(ind: number): DikuangSeg | null {
  return dikuangSegs.find((s) => s.visibleInd === ind) ?? null;
}

/* 贝塞尔缓动:lottie 用 getBezierEasing(o.x,o.y,i.x,i.y) 作关键帧间插值,这里用二分求解还原 */
/* 为什么要自己实现:lottie-web 内部的 getBezierEasing 不对外导出,而这里需要在
 * 「不启动动画」的前提下按关键帧求某个时刻的值(改写图标位移时要按该时刻的父级缩放折算)。
 * 精度:24 次二分把 t 收敛到 1/2^24 以内,远超预览所需。 */
function bezierEasingValue(x1: number, y1: number, x2: number, y2: number, p: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  if (x1 === y1 && x2 === y2) return p; // 线性
  const X = (t: number) => 3 * (1 - t) * (1 - t) * t * x1 + 3 * (1 - t) * t * t * x2 + t * t * t;
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (X(mid) < p) lo = mid; else hi = mid;
  }
  const t = (lo + hi) / 2;
  return 3 * (1 - t) * (1 - t) * t * y1 + 3 * (1 - t) * t * t * y2 + t * t * t;
}

/* 父级空 2 在指定帧的缩放(小数),按动画关键帧间贝塞尔插值 */
/* 关键帧之间用 k0 的出手柄(ox/oy)与 k1 的入手柄(ix/iy)做三次贝塞尔插值,与 lottie 一致。
 * 关键帧的 s0 是百分数缩放(需 /100),frame 为整帧号;区间外按端点值钳位。 */
function getParentScaleAtFrame(seg: DikuangSeg, frame: number): number {
  const keys = seg.parentScaleKeys;
  if (keys.length === 0) return seg.parentScale;
  if (frame <= keys[0].t) return keys[0].s0 / 100;
  if (frame >= keys[keys.length - 1].t) return keys[keys.length - 1].s0 / 100;
  for (let i = 0; i < keys.length - 1; i++) {
    const k0 = keys[i], k1 = keys[i + 1];
    if (frame >= k0.t && frame <= k1.t) {
      const p = (frame - k0.t) / (k1.t - k0.t);
      const e = bezierEasingValue(k0.ox, k0.oy, k1.ix, k1.iy, p);
      return (k0.s0 + (k1.s0 - k0.s0) * e) / 100;
    }
  }
  return seg.parentScale;
}

/* 找某一段里的底框图层(含预合成内部),用 seg.inSeg 把两段分开:
 * 主段 ind < 100,二次扫描段 ind ≥ 100(合并时第二段图层的 ind 被整体加了 100,见 prepareNextData)。 */
function findDikuangLayers(seg: DikuangSeg): any[] {
  if (!currentData) return [];
  const out: any[] = [];
  const walk = (layers: any[]) => {
    for (const l of layers ?? []) {
      if (DIKUANG_NAMES.includes(l.nm) && seg.inSeg(l.ind)) out.push(l);
      if (Array.isArray(l.layers)) walk(l.layers);
    }
  };
  walk(currentData.layers);
  return out;
}

/* 用真实内嵌字体测量文字宽度(文字空间 px,字号 = doc.s)。
 * 注意:lottie 渲染时每字母 advance = 字形宽 + 字距 tr(公式 tr×0.001×字号),
 * 居中对齐的总宽也包含全部字母的字距;仅量字形宽会导致适配计算偏小,
 * 文字变长后底框/图标位移不足。这里把字距一并计入(与 lottie 渲染一致)。 */
/* 与 measurePopupTextWidth 的实现相同,但字体表取自 currentData(主动画)而不是 popupData ——
 * 主段与弹窗是两个独立 JSON,混用会量出错误宽度。 */
function measureDikuangTextWidth(text: string, doc: any): number {
  const ctx = getPopupMeasureCtx();
  if (!ctx || !doc || !doc.s) return 0;
  const fontDef = (currentData?.fonts?.list ?? []).find((f: any) => f.fName === doc.f || f.fFamily === doc.f);
  const family = (fontDef && fontDef.fFamily) || doc.f || 'sans-serif';
  ctx.font = doc.s + 'px ' + quoteFontFamily(family);
  const tracking = (doc.tr || 0) * 0.001 * (doc.s || 0); // 每字母字距(与 Canvas 文字兜底一致)
  let maxW = 0;
  for (const line of String(text).split('\r')) {
    const w = ctx.measureText(line).width + tracking * line.length;
    if (w > maxW) maxW = w;
  }
  return maxW;
}

/* 取属性在「静态值」或「首个关键帧」处的分量(用于求底框缩放枢轴) */
/* 只用于取「基准几何」(求缩放枢轴、求图标基准位置),不做逐帧插值:
 * 动画属性取第一个关键帧的值,静态属性直接取数组分量,取不到返回 null。 */
function propBaseValue(prop: any, index = 0): number | null {
  if (!prop) return null;
  if (prop.a === 1 && Array.isArray(prop.k)) {
    const first = prop.k[0];
    if (first && Array.isArray(first.s) && typeof first.s[index] === 'number') return first.s[index];
    return null;
  }
  if (Array.isArray(prop.k) && typeof prop.k[index] === 'number') return prop.k[index];
  return null;
}

/* 图层「位置 X」的关键帧数组。数据里有两种写法,lottie 两种都支持:
 *   ① 分离维度:ks.p.x.k(图标、空对象等)
 *   ② 整体位置:ks.p.k[i].s = [x, y, z](光.png 这种没有 split 的写法)
 * 两者的 X 分量都落在 s[0],因此统一返回关键帧数组、统一读写 s[0] 即可。 */
function posXKeyframesOf(layer: any): any[] | null {
  /* 返回的是数据里的关键帧数组本体(不是副本),因此就地改 s[0] 就等于改动画数据;
   * 数组元素形如 { t: 时刻帧号, s: [x, y, z] }。 */
  const p = layer?.ks?.p;
  if (!p) return null;
  if (p.x && Array.isArray(p.x.k)) return p.x.k;
  if (Array.isArray(p.k)) return p.k;
  return null;
}

/* 图层锚点在合成空间的 X —— 即该图层「自身 X 缩放」的定点(枢轴)。
 * 沿 parent 链逐级映射:v → p(该级) + s(该级) × (v − a(该级))。
 * 空对象(空 2 / 空 3)的锚点与其位置重合,父级缩放动画不会移动该点,因此用各级
 * 基准值求一次即可(实测二次扫描段底框枢轴在整段内恒为 1890)。 */
function layerAnchorCompX(layer: any): number | null {
  if (!currentData || !layer) return null;
  let vx = propBaseValue(layer.ks?.p, 0);
  if (vx === null) return null;
  /* visited 用于防 parent 成环:AE 工程里手工构造的父子引用可能互相指向,
   * 不加保护这里会死循环卡死主线程。 */
  const visited = new Set<number>();
  let cur: any = layer;
  while (cur && typeof cur.parent === 'number' && !visited.has(cur.parent)) {
    visited.add(cur.parent);
    const parent = findLayerByInd(currentData.layers, cur.parent);
    if (!parent) break;
    const px = propBaseValue(parent.ks?.p, 0);
    const ax = propBaseValue(parent.ks?.a, 0);
    const sx = propBaseValue(parent.ks?.s, 0);
    if (px === null || ax === null || sx === null) break;
    vx = px + (sx / 100) * (vx - ax);
    cur = parent;
  }
  return vx;
}

/* 捕获底框基准几何(两段独立):文字原始内容/终态缩放、底框 X 缩放关键帧、矩形基准宽、父级缩放 */
function captureDikuangBaseState() {
  dikuangSegs = [];
  dikuangVisibleInds = [];
  dikuangRectBaseOpacity = 100;
  if (!currentData) return;
  /* 这套自适应只对「位置暴露动画」成立:段定义里的文字/图标/父级图层号(4 / 5 / 3)与「底框」
   * 都是那段数据里写死的,位移量 PLATE_PARENT_X_SHIFT 也是按它的静止帧实测标定的。
   * 其它动画即使恰好有同名图层也不该套用 —— 例如地图标题动画的「底框」,它旁边还有一层
   * 同样尺寸的「描边」衬板,而 DIKUANG_NAMES 只认「底框」,套用后会出现「底框变宽、描边没变」
   * 的错位;它的文字层缩放是静态值,capture 到的 textScale 也取不到 22.094% 这个真实比例。
   * 这里显式收窄到 exposed,避免新动画继承这套按图层号硬编码的假设。 */
  if (currentAnimKey !== 'exposed') return;
  /* 段定义:二次扫描段固定用 ind 104 / 105 / 103,是合并时把第二段图层的 ind 整体 +100 得到的;
   * 未合并的动画没有这一段,只建主段。 */
  const defs: { seg: 'main' | 'next'; textInd: number; iconInd: number; parentInd: number; inSeg: (ind: number) => boolean }[] = [
    { seg: 'main', textInd: 4, iconInd: 5, parentInd: 3, inSeg: (ind) => ind < 100 },
  ];
  if (isMergedNext(currentData)) {
    defs.push({ seg: 'next', textInd: 104, iconInd: 105, parentInd: 103, inSeg: (ind) => ind >= 100 });
  }
  for (const def of defs) {
    const seg: DikuangSeg = {
      seg: def.seg,
      textInd: def.textInd,
      iconInd: def.iconInd,
      parentInd: def.parentInd,
      inSeg: def.inSeg,
      baseScaleKeys: [],
      baseShapeW: 0,
      origText: '',
      textScale: 1,
      frameScale: 1,
      parentScale: 1,
      parentScaleKeys: [],
      iconBasePosKeys: [],
      visibleInd: -1,
      rectBaseOpacity: 100,
      lightInd: -1,
      lightBasePosKeys: [],
      platePivotX: null,
    };
    /* 记录文字图层的终态缩放 textScale:measureText 量到的是文字空间 px,折算成合成单位要乘它。
     * 取关键帧数组最后一帧的值(文字带放大动画时以终态为准);静态缩放 ks.s.k = [100,100,100]
     * 取不到关键帧结构,回落为 1(即 100%)。 */
    const textLayer = findLayerByInd(currentData.layers, seg.textInd);
    const doc = textLayer ? textDocOf(textLayer) : null;
    if (doc) seg.origText = doc.t ?? '';
    const ts = textLayer?.ks?.s;
    if (ts && Array.isArray(ts.k)) {
      const last = ts.k[ts.k.length - 1];
      if (Array.isArray(last.s) && last.s[0]) seg.textScale = last.s[0] / 100;
    }
    /* 取底框 X 缩放的关键帧基准(原样拷贝三个分量,后面按系数 k 放大),并从形状组里量出矩形
     * 基准宽:'rc'(矩形)且尺寸是静态值时才计,取最大值是因为底框里可能有多层矩形。
     * 同一段里可能有「底框」与「底框(可见)」两个图层,基准几何取第一个命中的(两者缩放一致),
     * 所以循环末尾 break。 */
    for (const layer of findDikuangLayers(seg)) {
      const s = layer?.ks?.s;
      if (!s || !Array.isArray(s.k)) continue;
      seg.baseScaleKeys = s.k
        .filter((kf: any) => Array.isArray(kf.s))
        .map((kf: any) => ({ s: [kf.s[0], kf.s[1], kf.s[2]] }));
      /* 遍历该图层（含嵌套形状组）里所有静态圆角矩形（rc），取最大宽度作为底框「基准矩形宽」。
       * 只认静态值 a=0：被做成关键帧的尺寸无法作为缩放基准，直接跳过。 */
      const walk = (items: any[]) => {
        for (const it of items ?? []) {
          if (it.ty === 'rc' && it.s?.a === 0 && Array.isArray(it.s.k) && it.s.k[0] > 0) {
            seg.baseShapeW = Math.max(seg.baseShapeW, it.s.k[0]);
          }
          if (Array.isArray(it.it)) walk(it.it);
        }
      };
      walk(layer.shapes);
      const last = s.k[s.k.length - 1];
      if (Array.isArray(last.s) && last.s[0]) seg.frameScale = last.s[0] / 100;
      break;
    }
    /* 记录父级「空 2」的缩放关键帧（取 X 分量 s[0]，百分比）以及该级的出/入缓动
     * 控制点 o/i（维度缺省时 o=0、i=1，即等价线性），供 adaptDikuangWidth 用
     * getParentScaleAtFrame 在任意帧插值还原父缩放——图标位移必须按当时的父缩放折算。 */
    const parent = findLayerByInd(currentData.layers, seg.parentInd);
    const ps = parent?.ks?.s;
    if (ps && Array.isArray(ps.k)) {
      for (const kf of ps.k) {
        if (kf.t === undefined || !Array.isArray(kf.s)) continue;
        const o = kf.o, i = kf.i;
        const dim = (v: any, def: number) => {
          if (Array.isArray(v)) return typeof v[0] === 'number' ? v[0] : def;
          return typeof v === 'number' ? v : def;
        };
        seg.parentScaleKeys.push({
          t: kf.t,
          s0: kf.s[0],
          ox: dim(o && o.x, 0), oy: dim(o && o.y, 1),
          ix: dim(i && i.x, 1), iy: dim(i && i.y, 1),
        });
      }
      const last = ps.k[ps.k.length - 1];
      if (Array.isArray(last.s) && last.s[0]) seg.parentScale = last.s[0] / 100;
    }
    // 图标位置 X 关键帧基准值(空 2 空间,含时刻 t,随文字左缘移动)
    const icon = findLayerByInd(currentData.layers, seg.iconInd);
    const px = icon?.ks?.p?.x;
    if (px && Array.isArray(px.k)) {
      seg.iconBasePosKeys = px.k
        .filter((kf: any) => Array.isArray(kf.s))
        .map((kf: any) => ({ t: kf.t, s: kf.s[0] }));
    }
    /* 光.png(仅二次扫描段存在):记录位移 X 关键帧基准,以及底框缩放枢轴。
     * 它是绝对层(不在空 2 组内),底框加宽不会带动它,需按同一仿射变换手动改写。 */
    const light = (() => {
      const walk = (layers: any[]): any | null => {
        for (const l of layers ?? []) {
          if (l.nm === '光.png' && seg.inSeg(l.ind)) return l;
          if (Array.isArray(l.layers)) {
            const hit = walk(l.layers);
            if (hit) return hit;
          }
        }
        return null;
      };
      return walk(currentData.layers);
    })();
    if (light) {
      seg.lightInd = light.ind;
      const lkeys = posXKeyframesOf(light);
      if (lkeys) {
        seg.lightBasePosKeys = lkeys
          .filter((kf: any) => Array.isArray(kf.s))
          .map((kf: any) => ({ t: kf.t, s: kf.s[0] }));
      }
      const plateLayers = findDikuangLayers(seg);
      if (plateLayers.length > 0) seg.platePivotX = layerAnchorCompX(plateLayers[0]);
    }
    // 记录底框(可见)图层的 ind 与「矩形 1」形状组原始不透明度
    const vis = (() => {
      const walk = (layers: any[]): any | null => {
        for (const l of layers ?? []) {
          if (isDikuangVisibleName(l.nm) && seg.inSeg(l.ind)) return l;
          if (Array.isArray(l.layers)) {
            const r = walk(l.layers);
            if (r) return r;
          }
        }
        return null;
      };
      return walk(currentData.layers);
    })();
    if (vis) {
      seg.visibleInd = vis.ind;
      const rectTr = getDikuangRectTr(vis);
      const base = rectTr?.o;
      if (base && isFinite(Number(base.k))) seg.rectBaseOpacity = Number(base.k);
    }
    dikuangSegs.push(seg);
    if (seg.visibleInd >= 0) dikuangVisibleInds.push(seg.visibleInd);
  }
  // 底框矩形基准不透明度:取主段(第一段)的值,两段合并时已统一为 55
  const mainSeg = dikuangSegs.find((s) => s.seg === 'main');
  if (mainSeg) dikuangRectBaseOpacity = mainSeg.rectBaseOpacity;
}

/* 文字宽度变化 → 同步调整每段底框 X 缩放(仅宽度,高度不变;≤4 字恢复原始大小)
 * 图标:文字居中,变长时左缘向左移 deltaComp/2 合成单位,图标同步左移保持固定间距。
 * 图标位置关键帧落在父级空 2 的缩放动画区间内,必须按每个关键帧时间点的父缩放折算,
 * 否则动画缩放过程中图标位移不足导致间距逐帧收窄。 */
function adaptDikuangWidth() {
  if (!currentData) return;
  for (const seg of dikuangSegs) {
    if (seg.baseShapeW <= 0 || seg.baseScaleKeys.length === 0) continue;
    const textLayer = findLayerByInd(currentData.layers, seg.textInd);
    const doc = textLayer ? textDocOf(textLayer) : null;
    if (!doc) continue;
    const curText = String(doc.t ?? '');
    // 字数按去掉换行符后的字符数统计（Bodymovin 文本里换行存为 \r），「>4 字」规则据此判断
    const charCount = curText.replace(/\r/g, '').length;
    // 文字宽度增量始终计算(可正可负),图标距离随文字左缘自适应;
    // 底框缩放沿用第一段规则:>4 字且变宽才放大,≤4 字或变窄保持当前。
    const cur = measureDikuangTextWidth(curText, doc);
    const orig = measureDikuangTextWidth(seg.origText, doc);
    /* 文字宽度增量：measureDikuangTextWidth 返回的是文字空间 px，乘文字层终态缩放
     * textScale（已除 100）后即为合成单位，与底框宽度同一坐标系；可正可负。 */
    const deltaComp = (cur - orig) * seg.textScale;
    // k = 底框 X 缩放倍数：1 表示保持基准宽（≤4 字或文字变窄时都不放大）
    let k = 1;
    if (charCount > 4 && deltaComp > 0) {
      /* frameW = 可见基准宽度（合成单位）= 形状基准宽 × 底框终态缩放 × 父级空 2 终态缩放；
       * 新增的宽度按同一比例放大，因此缩放系数 =（frameW + deltaComp）/ frameW。 */
      const frameW = seg.baseShapeW * seg.frameScale * seg.parentScale;
      if (frameW > 0) k = (frameW + deltaComp) / frameW;
    }
    for (const layer of findDikuangLayers(seg)) {
      const s = layer?.ks?.s;
      if (!s || !Array.isArray(s.k)) continue;
      /* 关键帧按「捕获的基准值 × k」整体重写，而不是在当前值上累乘 ——
       * 反复改文字长度、再改回原文都不会产生误差漂移。 */
      s.k.forEach((kf: any, i: number) => {
        const base = seg.baseScaleKeys[i];
        if (base && Array.isArray(kf.s) && base.s) kf.s[0] = base.s[0] * k;
      });
    }
    if (seg.iconBasePosKeys.length > 0) {
      const icon = findLayerByInd(currentData.layers, seg.iconInd);
      const px = icon?.ks?.p?.x;
      if (px && Array.isArray(px.k)) {
        px.k.forEach((kf: any, i: number) => {
          const base = seg.iconBasePosKeys[i];
          if (!base || !Array.isArray(kf.s)) return;
          /* 末关键帧通常没有 t 字段，回退到捕获时记录的基准时刻；
           * 除以父缩放前先判 > 0.01：空 2 缩放动画的起始处缩放接近 0，直接除会把位移放大到无穷。 */
          const frame = typeof kf.t === 'number' ? kf.t : base.t;
          const parentScaleAtFrame = getParentScaleAtFrame(seg, frame);
          if (parentScaleAtFrame > 0.01) kf.s[0] = base.s - (deltaComp / 2) / parentScaleAtFrame;
        });
      }
    }
    /* 光.png:绝对层(不属于空 2 组),底框加宽不会带动它 —— 不处理的话光带只会扫到
     * 「加宽前」的位置(关键帧仍是原值)。这里对它的 X 位移关键帧施加与底框完全相同的
     * 仿射变换(以底框缩放枢轴为定点,倍数即底框的 X 缩放 k):
     *   x' = pivot + (x − pivot) × k
     * 文字恢复原宽时 k = 1,关键帧自动回到基准值。 */
    if (seg.lightBasePosKeys.length > 0 && seg.platePivotX !== null) {
      const light = findLayerByInd(currentData.layers, seg.lightInd);
      const lkeys = posXKeyframesOf(light);
      const pivot = seg.platePivotX;
      if (lkeys) {
        lkeys.forEach((kf: any, i: number) => {
          const base = seg.lightBasePosKeys[i];
          if (!base || !Array.isArray(kf.s)) return;
          kf.s[0] = pivot + (base.s - pivot) * k;
        });
      }
    }
  }
}


/* ---------- 地图标题动画:「底框 / 描边」随文字宽度自适应 ----------
 * 该动画的底框与描边是一对**同尺寸**圆角矩形(描边图层多一条 tm 修剪路径,白轮廓才露得出来),
 * 两者必须一起变宽,否则黑白两层会错位 —— 这也是不能直接复用 adaptDikuangWidth 的原因之一
 * (那套只认「底框」这一个图层名,而这里的描边同样要跟着动)。
 * 与位置暴露动画那套的另外两点差异:
 *   ① 那段文字改成了**左对齐**,底框必须「左边缘钉死、只向右生长」;
 *      位置暴露的底框是居中的,加宽时向两侧同时生长。
 *   ② 实现上**不动图层缩放**,而是直接改形状里的圆角矩形 rc:宽度 +Δ、矩形位置 x = Δ/2。
 *      矩形在形状空间里是「以 pos 为中心、宽 w」,于是左边缘恒为 −w/2 + Δ/2 = 原左边缘,
 *      天然实现「左边缘不动」,不必再去补偿锚点/缩放带来的位移(该图层的锚点在 −644.54,
 *      一旦用缩放实现,加宽会把左边缘推着往右跑,还得反解回移量)。
 * 规则:**只增不减** —— 文字变长才变宽,改短不回缩(与位置暴露动画一致)。 */
/* 描边图层比底框多一条「修剪路径(tm)」:它把矩形轮廓只保留 67.2%→100% 一段,
 * 也就是**只留下顶边那条横线**(矩形路径按 AE 的顺时针约定从右上角起画:右边→底边→左边→顶边,
 * 顶边恰好在 67.1% 处开始)—— 白描边靠它才露得出来。
 * 麻烦在于修剪的 s/e 是**周长百分比**:矩形一加宽,周长变长,同样 67.2% 就切得更靠里,
 * 白线的左端会跟着往右跑(实测底框左边缘钉在 102.4px 不动,描边却漂到了 433.2px)。
 * 因此加宽时必须重算 s —— 但**不能**简单换成「顶边起点所占比例」(2h+w)/2(h+w):
 * 原始导出是 67.2%,比顶边起点 67.101% 多出约 0.086 个单位的内缩,那是白线左端相对转角的留白。
 * 把这个内缩抹掉、让 s 正好压在转角上,线帽就会落在矩形拐角处并向外溢出半个描边宽度
 * (实测描边左端从 102 跑到 81,左边「多出来几个像素」)。
 * 正确做法是**保留原始内缩量**:s = (2h + w + inset) / 2(w + h),Δ=0 时与原始值逐位一致。 */
type MaptitlePlateRect = {
  rc: any;          // 形状组里的圆角矩形项(JSON 本体,就地改)
  baseW: number;    // 基准宽度(形状空间)
  basePosX: number; // 基准矩形位置 x(形状空间)
  baseH: number;    // 基准高度(形状空间,算修剪比例要用)
  ratio: number;    // 文字空间增量 → 形状空间增量的换算系数
  trims: { tm: any; inset: number }[]; // 该图层里的修剪路径项(底框没有,描边有一条)及其「起点内缩量」
};
let maptitlePlateBase: { textInd: number; baseAdv: number; rects: MaptitlePlateRect[] } | null = null;

/* 采集基准:文字层当前的前进宽度 + 两个衬板图层里每个圆角矩形的原始尺寸与位置。
 * 与其它 capture* 一样只在 loadData(切动画)时跑一次,重建动画不会重采,
 * 否则「基准」会被用户改过的宽度覆盖掉,自适应就永远不生效了。 */
function captureMaptitlePlateBase() {
  maptitlePlateBase = null;
  if (!currentData || currentAnimKey !== 'maptitle') return;
  const top = currentData.layers ?? [];
  const textLayer = top.find((l: any) => l.ty === 5 && l.nm === '地图地点');
  const plates = top.filter((l: any) => l.ty === 4 && (l.nm === '底框' || l.nm === '描边'));
  if (!textLayer || !plates.length) return;
  const doc = textDocOf(textLayer);
  if (!doc) return;
  const rects: MaptitlePlateRect[] = [];
  for (const plate of plates) {
    /* 文字层与两个衬板图层同属一个父级链(都在 ind3 之下),所以两者换算到合成空间时
     * 公共的祖先缩放会约掉,只剩「文字层自身缩放 ÷ 衬板自身缩放」这一项。 */
    const textScale = (textLayer.ks?.s?.k?.[0] ?? 100) / 100;
    const plateScale = (plate.ks?.s?.k?.[0] ?? 100) / 100;
    if (!plateScale) continue;
    const ratio = textScale / plateScale;
    /* 先定位该图层的基准圆角矩形(尺寸 static),修剪路径的「起点内缩量」要用它算 */
    let rect0: { w: number; h: number } | null = null;
    const findRect = (items: any[]) => {
      for (const it of items ?? []) {
        if (!rect0 && it.ty === 'rc' && it.s?.a === 0 && Array.isArray(it.s.k) && it.p?.a === 0) {
          const w = Number(it.s.k[0]), h = Number(it.s.k[1]);
          if (w > 0 && h > 0) rect0 = { w, h };
        }
        if (Array.isArray(it.it)) findRect(it.it);
      }
    };
    findRect(plate.shapes);
    /* 修剪路径是形状组的兄弟节点,单独收集一次。
     * 只认「终点在路径末端(e=100%)」的静态修剪 —— 也就是地图标题动画里那条「只保留顶边」的写法。
     * 起点相对「顶边起点」的**内缩量必须原样保留**:原始导出 s=67.2%,而顶边起点是 67.101%,
     * 多出的约 0.086 个单位就是白线左端相对转角的留白。若把它当成「正好压在角上」重算,
     * 线帽会正好落在矩形转角上、笔画端头向外溢出半个描边宽度(实测 21px)——
     * 看起来就是「描边左边多出来几个像素」。 */
    const trims: { tm: any; inset: number }[] = [];
    const br = rect0 as { w: number; h: number } | null;
    if (br) {
      const perim0 = 2 * (br.w + br.h);
      const collectTrims = (items: any[]) => {
        for (const it of items ?? []) {
          if (it.ty === 'tm' && it.s?.a === 0 && it.e?.a === 0 && Math.abs((it.e.k ?? 100) - 100) < 0.01) {
            trims.push({ tm: it, inset: ((it.s.k ?? 0) / 100) * perim0 - (2 * br.h + br.w) });
          }
          if (Array.isArray(it.it)) collectTrims(it.it);
        }
      };
      collectTrims(plate.shapes);
    }
    const walk = (items: any[]) => {
      for (const it of items ?? []) {
        // 只认静态尺寸的圆角矩形:做成关键帧的尺寸没法当基准
        if (it.ty === 'rc' && it.s?.a === 0 && Array.isArray(it.s.k) && it.p?.a === 0) {
          const baseW = Number(it.s.k[0]);
          const baseH = Number(it.s.k[1]);
          const basePosX = Number(it.p.k?.[0] ?? 0);
          if (baseW > 0 && baseH > 0 && isFinite(basePosX)) rects.push({ rc: it, baseW, basePosX, baseH, ratio, trims });
        }
        if (Array.isArray(it.it)) walk(it.it);
      }
    };
    walk(plate.shapes);
  }
  if (!rects.length) return;
  maptitlePlateBase = { textInd: textLayer.ind, baseAdv: measureDikuangTextWidth(String(doc.t ?? ''), doc), rects };
}

/* 按当前文字宽度重算两个衬板的矩形宽度。文字变短时 Δ 取 0(只增不减),
 * 因此「改短 → 没变化」,点重置把文字改回原样时会精确回到基准宽度。 */
function adaptMaptitlePlateWidth() {
  const base = maptitlePlateBase;
  if (!base || !currentData) return;
  const textLayer = findLayerInData(currentData, base.textInd);
  const doc = textLayer ? textDocOf(textLayer) : null;
  if (!doc) return;
  const cur = measureDikuangTextWidth(String(doc.t ?? ''), doc);
  if (!cur || !base.baseAdv) return;
  const grow = Math.max(0, cur - base.baseAdv); // 只增不减
  for (const r of base.rects) {
    const delta = grow * r.ratio;
    const w = r.baseW + delta;
    r.rc.s.k[0] = w;
    r.rc.p.k[0] = r.basePosX + delta / 2; // 中心右移半个增量 → 左边缘不动
    /* 有修剪路径的图层(描边):把 s 锁在「顶边起点」的比例上,白线才会跟着矩形一起变宽、
       而不是因为周长变长而往右缩。e 保持原值(100%)。 */
    for (const { tm, inset } of r.trims) {
      const perimeter = 2 * (w + r.baseH);
      // 顶边起点 + 原样的内缩量 → 再换算成周长百分比;Δ=0 时结果与原始导出值完全一致
      if (perimeter > 0) tm.s.k = +(((2 * r.baseH + w + inset) / perimeter) * 100).toFixed(4);
    }
  }
}

/* ---------- 底框黑色矩形独立透明度(两段) ----------
 * 底框(可见) = 两个竖条 + 黑色主矩形(形状组「矩形 1」)。矩形有自己的
 * 形状组不透明度(tr.o),可被独立于「两个竖条」单独调整。主段与二次扫描段
 * 各自的「底框(可见)」都可独立调整。 */
let dikuangVisibleInds: number[] = []; // 各段底框(可见)图层的 ind
let dikuangRectBaseOpacity = 100; // 「矩形 1」形状组基准不透明度(主段)

/* 按图层名递归查找图层(可选按段过滤) */
function findLayerByName(layers: any[], nm: string, inSeg?: (ind: number) => boolean): any | null {
  for (const l of layers ?? []) {
    if (l.nm === nm && (!inSeg || inSeg(l.ind))) return l;
    if (Array.isArray(l.layers)) {
      const r = findLayerByName(l.layers, nm, inSeg);
      if (r) return r;
    }
  }
  return null;
}

/* 取某图层内的「矩形 1」形状组 transform(该组的不透明度在 tr.o 上) */
function getDikuangRectTr(layer: any): any | null {
  if (!layer?.shapes) return null;
  const gr = (layer.shapes ?? []).find((g: any) => g.ty === 'gr' && g.nm === DIKUANG_RECT_NM);
  if (!gr?.it) return null;
  return gr.it.find((x: any) => x.ty === 'tr') ?? null;
}

/* 读取「矩形 1」形状组的不透明度（0..100）；取不到时按 100（完全不透明）兜底。
 * 不传 ind 时作用于第一段（主段）的底框可见层。 */
function getDikuangRectOpacity(ind?: number): number {
  if (!currentData) return 100;
  if (ind === undefined) {
    ind = dikuangVisibleInds[0] ?? -1;
  }
  const layer = findLayerByInd(currentData.layers, ind);
  const tr = layer ? getDikuangRectTr(layer) : null;
  const o = tr?.o;
  if (!o) return 100;
  const v = Number(o.k);
  return isFinite(v) ? Math.round(v) : 100;
}

/* 设置「矩形 1」形状组不透明度（0..100，四舍五入并 clamp）。只接受静态值属性
 * （a=0）：该属性若被做成了关键帧则直接忽略，避免改坏动画。改完防抖 200ms 重建动画。 */
function setDikuangRectOpacity(val: number, ind?: number) {
  if (!currentData) return;
  if (ind === undefined) {
    ind = dikuangVisibleInds[0] ?? -1;
  }
  const layer = findLayerByInd(currentData.layers, ind);
  const tr = layer ? getDikuangRectTr(layer) : null;
  if (!tr?.o || tr.o.a !== 0) return;
  tr.o.k = Math.round(Math.max(0, Math.min(100, val)));
  scheduleHotRebuild();
}

/* 恢复该段「矩形 1」的基准不透明度：优先取这一段捕获的基准值（主段与二次扫描段
 * 各自独立），查不到段时退回全局基准（主段的值，默认 100）。 */
function resetDikuangRectOpacity(ind?: number) {
  if (!currentData) return;
  if (ind === undefined) {
    ind = dikuangVisibleInds[0] ?? -1;
  }
  const layer = findLayerByInd(currentData.layers, ind);
  const tr = layer ? getDikuangRectTr(layer) : null;
  if (!tr?.o || tr.o.a !== 0) return;
  const seg = dikuangSegByVisibleInd(ind);
  tr.o.k = seg ? seg.rectBaseOpacity : dikuangRectBaseOpacity;
  reRenderPreservingState(); // 重置是一次性动作,立即重建(双缓冲,不会闪)
}


/* ---------- 弹窗图层编辑：原始状态快照与底板基准几何 ----------
 * 弹窗叠加层（windows_animation.json）的编辑方式是「改数据 + 整体重建 lottie 实例」，
 * 因此每次数据就绪后都要先把原始状态存下来：侧栏「重置」按钮靠它还原文字/颜色/对齐，
 * 底板宽度自适应靠它拿到基准几何（底板形状基准宽、X 缩放、蒙版 X 缩放关键帧）。
 * 键都是图层 ind：主动画与弹窗各有一套编号，互不冲突。 */
const originalPopupTextState = new Map<number, { text: string; fc: number[]; j: number }>();
const originalPopupShapeState = new Map<number, { fill: number[] | null; stroke: number[] | null }>();

/* 捕获弹窗原始状态：文本（内容 / 填充色 fc / 对齐 j）与形状（填充、描边颜色）按 ind
 * 存档，同时记录底板基准几何。fc 是 0..1 归一化 RGB（见 hexToFc / fcToHex），不是 0..255。 */
function capturePopupOriginalState() {
  originalPopupTextState.clear();
  originalPopupShapeState.clear();
  popupOrigTexts.clear();
  popupPanelBaseScaleX = 0;
  popupPanelBaseShapeW = 0;
  popupMaskBaseKeys = [];
  if (!popupData) return;
  for (const t of collectTextLayers(popupData)) {
    const layer = findLayerByInd(popupData.layers, t.ind);
    const s = layer ? textDocOf(layer) : null;
    if (!s) continue;
    originalPopupTextState.set(t.ind, {
      text: s.t ?? '',
      fc: s.fc ? [...s.fc] : [1, 1, 1],
      j: typeof s.j === 'number' ? s.j : 2,
    });
    popupOrigTexts.set(t.ind, s.t ?? '');
  }
  for (const s of shapeLayerColorInfo(popupData)) {
    originalPopupShapeState.set(s.ind, {
      fill: s.fill ? [...s.fill] : null,
      stroke: s.stroke ? [...s.stroke] : null,
    });
  }
  // 底板基准几何:形状基准宽(rc 宽度)× X 缩放
  for (const layer of findPanelLayers()) {
    const s = layer?.ks?.s;
    if (!(s && s.a === 0 && Array.isArray(s.k) && s.k[0])) continue;
    const walk = (items: any[]) => {
      for (const it of items ?? []) {
        if (it.ty === 'rc' && it.s?.a === 0 && Array.isArray(it.s.k) && it.s.k[0] > 0) {
          popupPanelBaseShapeW = Math.max(popupPanelBaseShapeW, it.s.k[0]);
        }
        if (Array.isArray(it.it)) walk(it.it);
      }
    };
    walk(layer.shapes);
    popupPanelBaseScaleX = s.k[0];
    break;
  }
  // 蒙版基准几何:记录 X 缩放动画关键帧(0 与终值,供宽度自适应同比例缩放)
  for (const layer of findMaskLayers()) {
    const s = layer?.ks?.s;
    if (!s || !Array.isArray(s.k)) continue;
    popupMaskBaseKeys = s.k
      .filter((kf: any) => Array.isArray(kf.s))
      .map((kf: any) => ({ s: [kf.s[0], kf.s[1], kf.s[2]] }));
    break;
  }
}

/* 弹窗文字编辑回调(输入框每次 input 都触发)。
 * 与主动画同一套做法:先写数据 → 即时改画面(liveApplyText,每敲一个字当帧可见),
 * 180ms 后再提交一次重建;提交时先 await 内嵌字体加载完成再测量宽度 —— 字体未就绪时
 * measureText 用的是后备字体,量出的宽度偏小,底板会窄一截。 */
function onPopupTextEdited(ind: number, text: string) {
  if (!popupData) return;
  const layer = findLayerByInd(popupData.layers, ind);
  if (!layer) return;
  setLayerText(layer, text); // 居中由 j=2 原生保持,不挪锚点
  liveApplyText(popupData, layer, popupAnim, text);
  window.clearTimeout(popupEditTimer);
  popupEditTimer = window.setTimeout(() => {
    void (async () => {
      await loadEmbeddedFonts(popupData); // 保证测量用真实字体
      adaptPopupPanelWidth(); // 文字宽度变化 → 底板宽度同步
      rebuildPopupPreservingState();
    })();
  }, 180);
}

/* 弹窗文字改色:写入文本 doc 的 fc(hex → 0..1 三元组),节流重建(拖动取色器时持续生效) */
function onPopupColorChanged(ind: number, hex: string) {
  if (!popupData) return;
  const layer = findLayerByInd(popupData.layers, ind);
  if (!layer) return;
  setLayerColor(layer, hex);
  schedulePopupRebuild();
}

/* 弹窗文字对齐:j 用 Bodymovin 编码 0=左、1=右、2=居中(注意 1/2 与直觉顺序相反) */
function onPopupAlignChanged(ind: number, j: number) {
  if (!popupData) return;
  const layer = findLayerByInd(popupData.layers, ind);
  if (!layer) return;
  setLayerAlign(layer, j);
  schedulePopupRebuild();
}

/* 弹窗形状改色:kind='fill' 写 fl.c,'stroke' 写 st.c,同样是连续型输入 */
function onPopupShapeColorChanged(ind: number, hex: string, kind: 'fill' | 'stroke') {
  if (!popupData) return;
  const layer = findLayerByInd(popupData.layers, ind);
  if (!layer) return;
  if (kind === 'fill') setShapeFillColor(layer, hex);
  else setShapeStrokeColor(layer, hex);
  schedulePopupRebuild();
}

/* 重置单个弹窗文本：文字 / 颜色 / 对齐都写回原始快照。数据写回后必须同步刷新侧栏控件值，
 * 否则输入框还显示用户改过的内容，与画面不一致；随后按与编辑相同的流程适配底板宽并重建。 */
function onPopupTextReset(ind: number) {
  const orig = originalPopupTextState.get(ind);
  if (!orig || !popupData) return;
  const layer = findLayerByInd(popupData.layers, ind);
  if (!layer) return;
  setLayerText(layer, orig.text);
  setLayerColor(layer, fcToHex(orig.fc));
  setLayerAlign(layer, orig.j);
  const ta = popupTextList.querySelector<HTMLTextAreaElement>('.pt-input[data-ind="' + ind + '"]');
  if (ta) ta.value = String(orig.text).replace(/\r/g, '\n');
  const ci = popupTextList.querySelector<HTMLInputElement>('.pt-color[data-ind="' + ind + '"]');
  if (ci) setColorPickerValue(ci, fcToHex(orig.fc));
  const al = popupTextList.querySelector<HTMLSelectElement>('.t-align[data-ind="' + ind + '"]');
  if (al) al.value = String(orig.j);
  window.clearTimeout(popupEditTimer);
  popupEditTimer = window.setTimeout(() => {
    void (async () => {
      await loadEmbeddedFonts(popupData);
      adaptPopupPanelWidth(); // 文字恢复原宽 → 底板恢复基准宽
      rebuildPopupPreservingState();
    })();
  }, 180);
}

/* 重置单个弹窗形状颜色：原始快照里缺 fill/stroke 说明该图层本来就没有这一项，跳过不写 */
function onPopupShapeReset(ind: number) {
  const orig = originalPopupShapeState.get(ind);
  if (!orig || !popupData) return;
  const layer = findLayerByInd(popupData.layers, ind);
  if (!layer) return;
  if (orig.fill) setShapeFillColor(layer, fcToHex(orig.fill));
  if (orig.stroke) setShapeStrokeColor(layer, fcToHex(orig.stroke));
  const fi = popupShapeList.querySelector<HTMLInputElement>('.pt-fill[data-ind="' + ind + '"]');
  if (fi && orig.fill) setColorPickerValue(fi, fcToHex(orig.fill));
  const si = popupShapeList.querySelector<HTMLInputElement>('.pt-stroke[data-ind="' + ind + '"]');
  if (si && orig.stroke) setColorPickerValue(si, fcToHex(orig.stroke));
  rebuildPopupPreservingState(); // 重置是一次性动作,立即重建(双缓冲,不会闪)
}

/* 渲染弹窗侧栏的「文字」与「颜色图层」两个列表（每次数据变更后整体重绘）。要点：
 *   ①名称含「蒙版」的图层不列入可改色项，改色会破坏蒙版形状与配对；
 *   ②textarea 的 rows 按文本里的换行数给足，避免多行内容被折叠；
 *   ③控件用 data-ind 关联图层 ind，事件在重绘时逐个重新绑定（列表很小，代价可忽略）。 */
function renderPopupLists() {
  if (!popupData) return;
  const texts = collectTextLayers(popupData);
  popupTextCount.textContent = '· ' + texts.length + ' 个';
  popupTextList.innerHTML = texts
    .map((t) => {
      const layer = findLayerByInd(popupData.layers, t.ind);
      const s = layer ? textDocOf(layer) : null;
      const isMask = /蒙版/.test(t.nm); // 蒙版图层不可改色
      const hex = fcToHex(s?.fc);
      const j = typeof s?.j === 'number' ? s.j : 2;
      const displayText = String(t.text).replace(/\r/g, '\n');
      const rows = Math.max(1, displayText.split('\n').length);
      const colorHtml = isMask
        ? ''
        : '<label class="t-color-label">颜色 <input type="color" class="pt-color" data-ind="' + t.ind + '" value="' + hex + '" /><input type="text" class="hex-input" value="' + hex + '" spellcheck="false" placeholder="#rrggbb" /></label>';
      return (
        '<li class="text-item">' +
        '<div class="text-item-head">' +
        '<span class="t-name">' + esc(t.nm) + '</span>' +
        '<button class="t-reset pt-reset" data-ind="' + t.ind + '" type="button" title="重置文字与颜色">' + ICON_RESET + '重置</button>' +
        '</div>' +
        '<textarea class="t-input pt-input" rows="' + rows + '" data-ind="' + t.ind + '" spellcheck="false"></textarea>' +
        '<div class="t-row">' +
        colorHtml +
        '<label class="t-color-label">对齐 <select class="t-align" data-df-select data-ind="' + t.ind + '" title="文字对齐方式(默认居中 j=2)">' +
        '<option value="0"' + (j === 0 ? ' selected' : '') + '>左</option>' +
        '<option value="2"' + (j === 2 ? ' selected' : '') + '>居中</option>' +
        '<option value="1"' + (j === 1 ? ' selected' : '') + '>右</option>' +
        '</select></label>' +
        '</div>' +
        '</li>'
      );
    })
    .join('');
  popupTextList.querySelectorAll<HTMLTextAreaElement>('.pt-input').forEach((ta) => {
    const target = texts.find((t) => t.ind === Number(ta.dataset.ind));
    if (target) ta.value = String(target.text).replace(/\r/g, '\n');
    ta.addEventListener('input', () => onPopupTextEdited(Number(ta.dataset.ind), ta.value));
  });
  popupTextList.querySelectorAll<HTMLInputElement>('.pt-color').forEach((ci) => {
    bindColorPicker(ci, (hex) => onPopupColorChanged(Number(ci.dataset.ind), hex));
  });
  popupTextList.querySelectorAll<HTMLSelectElement>('.t-align').forEach((al) => {
    al.addEventListener('change', () => onPopupAlignChanged(Number(al.dataset.ind), Number(al.value)));
  });
  /* 弹窗文字的对齐下拉是运行期生成的:显式升级成自绘下拉(与侧栏其它控件同一套观感)。
   * 原生 select 仍在 DOM 里当数据源,上面绑的 change 监听照常触发。 */
  upgradeSelects(popupTextList);
  popupTextList.querySelectorAll<HTMLButtonElement>('.pt-reset').forEach((btn) => {
    btn.addEventListener('click', () => onPopupTextReset(Number(btn.dataset.ind)));
  });

  // 颜色图层:名称含「蒙版」的图层不列入,不可改色
  const shapes = shapeLayerColorInfo(popupData).filter((s) => !/蒙版/.test(s.nm));
  popupCount.textContent = '· ' + (texts.length + shapes.length) + ' 项可编辑';
  popupShapeCount.textContent = '· ' + shapes.length + ' 个';
  popupShapeList.innerHTML = shapes
    .map((s) => {
      const fillHex = s.fill ? fcToHex(s.fill) : null;
      const strokeHex = s.stroke ? fcToHex(s.stroke) : null;
      let colorHtml = '';
      if (fillHex) colorHtml += '<label class="t-color-label">填充 <input type="color" class="pt-fill" data-ind="' + s.ind + '" value="' + fillHex + '" /><input type="text" class="hex-input" value="' + fillHex + '" spellcheck="false" placeholder="#rrggbb" /></label>';
      if (strokeHex) colorHtml += '<label class="t-color-label">描边 <input type="color" class="pt-stroke" data-ind="' + s.ind + '" value="' + strokeHex + '" /><input type="text" class="hex-input" value="' + strokeHex + '" spellcheck="false" placeholder="#rrggbb" /></label>';
      return (
        '<li class="text-item">' +
        '<div class="text-item-head">' +
        '<span class="t-name">' + esc(s.nm) + '</span>' +
        '<button class="t-reset pt-reset" data-ind="' + s.ind + '" type="button" title="重置颜色">' + ICON_RESET + '重置</button>' +
        '</div>' +
        '<div class="shape-colors">' + colorHtml + '</div>' +
        '</li>'
      );
    })
    .join('');
  popupShapeList.querySelectorAll<HTMLInputElement>('.pt-fill').forEach((ci) => {
    bindColorPicker(ci, (hex) => onPopupShapeColorChanged(Number(ci.dataset.ind), hex, 'fill'));
  });
  popupShapeList.querySelectorAll<HTMLInputElement>('.pt-stroke').forEach((ci) => {
    bindColorPicker(ci, (hex) => onPopupShapeColorChanged(Number(ci.dataset.ind), hex, 'stroke'));
  });
  popupShapeList.querySelectorAll<HTMLButtonElement>('.pt-reset').forEach((btn) => {
    btn.addEventListener('click', () => onPopupShapeReset(Number(btn.dataset.ind)));
  });
}

/* 「显示弹窗」开关:显隐叠加层(字体先加载,避免首帧回退系统字体) */
chkPopup.addEventListener('change', () => {
  popupVisible = chkPopup.checked;
  if (popupVisible && popupData) {
    void loadEmbeddedFonts(popupData).then(() => rebuildPopupOverlay());
  } else {
    destroyPopupAnim();
    popupLayer.hidden = true;
  }
});

/* ---------- 重渲染单飞队列 ----------
 * 重渲染(重建整段动画)是异步过程(loadAnimation → DOMLoaded → 恢复播放)。若用户
 * 点击过快,在上一轮还没结束时又发起新重建,lottie 新旧实例会在同一容器上交错构建,
 * 可能留下“只剩一个图标的半成品”。这里把所有重渲染请求串行化:同一时间只执行一次
 * 重建,期间的新请求合并为一次,待当前结束再补跑,任意点击速度都安全。 */
let rerenderBusy = false;
let rerenderQueued = false;
/* 最近一次重建的实际耗时(墙钟,含 loadAnimation → DOMLoaded → 换屏)。连续型编辑用它当
 * 节流下限:重动画(如 700 帧逐帧图的爆破弹窗)重建一次要几百毫秒,如果还按 80ms 的间隔
 * 排重建,松手之后队列仍会空转好几轮,白白占满主线程。 */
let lastRebuildCost = 0;

/* 请求一次「保留状态的重渲染」：忙时只置排队标记（多次点击被合并成一次重建），
 * 当前这轮结束后补跑。调用方不需要等待，也不返回 Promise。 */
function reRenderPreservingState() {
  if (!currentData || !anim) {
    rerenderBusy = false;
    rerenderQueued = false;
    return;
  }
  if (rerenderBusy) {
    rerenderQueued = true;
    return;
  }
  rerenderBusy = true;
  const startedAt = performance.now();
  /* 结束回调：清忙标记；有排队请求则推迟到下一帧补跑（用 rAF 而不是同步递归，
   * 避免在深层调用栈里继续重建，也给浏览器一次渲染机会）。 */
  const finish = () => {
    lastRebuildCost = performance.now() - startedAt;
    rerenderBusy = false;
    if (rerenderQueued) {
      rerenderQueued = false;
      requestAnimationFrame(() => reRenderPreservingState());
    }
  };
  reRenderPreservingStateCore(finish);
}

/* ---------- 编辑触发的重建调度 ----------
 * 编辑分两类,调度方式不同:
 *  • 连续型(取色器、不透明度滑杆):拖动时 input 事件每秒几十个。不能被最后一个事件无限
 *    推迟(那样拖动过程中画面完全不动),也不能每个事件都重建(一次 10~150ms,拖动会卡死)。
 *    这里用固定间隔节流:第一次尽快执行,之后最多每 HOT_REBUILD_GAP 毫秒合并成一次;
 *    重建还没结束时由 reRenderPreservingState 自己的单飞队列继续合并。
 *  • 文字:走即时通道(见 liveApplyText),这里只负责 180ms 后的「提交重建」,把需要重建
 *    才能对齐的东西(底框宽度、字形表、画布尺寸)补上。 */
const HOT_REBUILD_GAP = 80;
let hotRebuildTimer = 0;
let hotRebuildAt = 0;
function scheduleHotRebuild(): void {
  if (hotRebuildTimer) return; // 已排期:这次改动合并进去
  // 重动画不追 80ms 的节奏:重建本身要几百毫秒时,用它的耗时当间隔,松手后不会空转好几轮
  const gap = Math.max(HOT_REBUILD_GAP, Math.min(600, lastRebuildCost));
  const wait = Math.max(0, gap - (performance.now() - hotRebuildAt));
  hotRebuildTimer = window.setTimeout(() => {
    hotRebuildTimer = 0;
    hotRebuildAt = performance.now();
    reRenderPreservingState();
  }, wait);
}
let textCommitTimer = 0;
function scheduleTextRebuild(): void {
  window.clearTimeout(textCommitTimer);
  textCommitTimer = window.setTimeout(() => {
    textCommitTimer = 0;
    reRenderPreservingState();
  }, 180);
}
/* 弹窗叠加层自己的节流(与主动画互不影响;弹窗实例很小,重建也快) */
let popupHotTimer = 0;
let popupHotAt = 0;
function schedulePopupRebuild(): void {
  if (popupHotTimer) return;
  const wait = Math.max(0, HOT_REBUILD_GAP - (performance.now() - popupHotAt));
  popupHotTimer = window.setTimeout(() => {
    popupHotTimer = 0;
    popupHotAt = performance.now();
    rebuildPopupPreservingState();
  }, wait);
}

/* 单飞队列的执行体:记录状态 → 在隐藏宿主里新建实例 → 就绪后在同一帧换屏并销毁旧实例
 * → 放行队列。全程用 buildSerial 序号识别「自己是否已被更新的重建/换动画顶替」,被顶替时
 * 只清理自己的实例、放行队列,不动画面。settle 幂等,保证正常路径、DOMLoaded、看门狗超时、
 * 异常分支都恰好放行一次队列,否则单飞标记会永久卡住、之后所有重建请求都被丢弃。 */
function reRenderPreservingStateCore(onSettled?: () => void) {
  let settled = false;
  const settle = () => {
    if (settled) return;
    settled = true;
    onSettled?.();
  };
  if (!currentData || !anim) {
    settle();
    return;
  }
  // 记录重建前的状态:当前帧号(lottie 的 currentFrame,与合成帧号同一坐标系,0 为首帧)、
  // 是否处于暂停、倍速与渲染器;换屏后原样恢复,让用户察觉不到动画被整体换掉
  const frame = anim.currentFrame;
  const wasPaused = anim.isPaused;
  const speed = parseFloat(rngSpeed.value);
  const renderer = selRenderer.value;
  const serial = ++buildSerial;
  /* 旧实例先留着继续显示:新实例在下面这个隐藏宿主里构建,就绪后整层换上。
   * 以前是「隐藏预览区 → 销毁 → 重建 → 再显示」,用户看到的就是每改一步闪一下;
   * 现在重建期间画面上一直是旧画面,换上的那一刻新画面已经是同一帧。 */
  const oldAnim = anim;
  const oldHost = animHost;
  const host = createAnimHost();
  attachAnimHost(host);
  let newAnim: AnimationItem | null = null;
  let failSafeTimer = 0;
  /* 清理「没被采用」的新实例:构建期间被换动画顶替(serial 变了)或构建异常时调用,
   * 否则它会留在隐藏宿主里继续跑 rAF,白占 CPU。 */
  const discardNew = () => {
    window.clearTimeout(watchdog);
    window.clearTimeout(failSafeTimer);
    discardAnimInstance(newAnim, host);
    newAnim = null;
    settle();
  };
  // 看门狗:若被 loadData(切换动画等)顶替,实例可能不再触发 DOMLoaded,需清理并放行队列
  const watchdog = window.setTimeout(() => {
    if (serial !== buildSerial) discardNew();
  }, 900);
  /* 改字触发的重建走的是这条路径(不经过 loadData),所以字形表判定必须在这里也做一次:
   * 用户改成表外的字时丢掉 chars、退回浏览器文本引擎,否则新字会被渲染成空路径(文字消失)。 */
  dropCharsIfUncovered(currentData);
  const nextGlyphMode = !!(currentData?.chars && currentData.chars.length);
  /* 反过来:字形表已经没了、而用户此刻正用 canvas 渲染器,就必须切回 SVG。
   * canvas 渲染器的文字靠 chars 里的字形轮廓画路径,表外字它画不出来,而且会把渲染器的
   * 透明度/变换累加器带歪 —— 整块画布变成空白(与导出那条完全同因,见 needsSvgRasterForEditedText)。
   * 与「亮度遮罩自动切回 SVG」同一套做法:用户不需要自己猜画面为什么没了。 */
  let useCanvasRenderer = renderer === 'canvas';
  if (useCanvasRenderer && needsSvgRasterForEditedText(currentData)) {
    useCanvasRenderer = false;
    selRenderer.value = 'svg';
    setStatus('改字后字形表不覆盖当前文字:canvas 渲染器画不出来,已自动切回 SVG 渲染器');
  }
  /* loadAnimation 也可能同步抛错(数据异常 / 容器异常):这条路径必须清掉看门狗、清掉宿主
   * 并放行单飞队列,否则后续所有重建请求都会被 rerenderBusy 挡住。 */
  /* 音效:编辑期的重建也要重放一次音量改写(用户可能刚换过音效);
   * 并清掉旧实例留下的增益回调(它们指向即将销毁的 GainNode) */
  applyAudioToData(currentData);
  liveAudioGainHooks.clear();
  try {
    newAnim = lottie.loadAnimation({
      container: host,
      renderer: useCanvasRenderer ? 'canvas' : 'svg',
      loop: chkLoop.checked,
      autoplay: false,
      animationData: currentData,
      audioFactory,
    });
  } catch (e) {
    discardAnimInstance(null, host);
    setStatus('载入失败: ' + (e as Error).message, true);
    window.clearTimeout(watchdog);
    settle();
    return;
  }
  const next = newAnim;
  (next as any).__dfGlyph = nextGlyphMode;
  // 注意:这里先不切全局 anim —— 旧实例还在显示,tick / 时间轴继续读它,换屏那一刻再切。
  (window as any).__lottie = lottie;
  // 渲染器补丁要在实例刚建好时立刻挂上:loadAnimation 可能已同步构建好元素,
  // 补丁内部会对已构建元素补做处理(图片序列层调色、投影、SVG 裁剪等两套渲染器的差异)
  if (useCanvasRenderer) patchCanvasRendererTree(next.renderer as any);
  else patchSvgRendererTree(next.renderer as any);
  /* 弹窗叠加层有自己的一份数据,与主动画这次重建无关:以前每次都跟着重建,编辑时叠加层会闪。
   * 只有两种情况需要跟上:① 还没有实例(没显示弹窗时它本来就是 null,代价很低);
   * ② 上面把渲染器降级成了 SVG,叠加层必须一起换,否则两套渲染器混用。 */
  const wantRenderer = useCanvasRenderer ? 'canvas' : 'svg';
  if (!popupAnim || popupRenderer !== wantRenderer) rebuildPopupOverlay();
  next.addEventListener('DOMLoaded', onRebuiltReady);
  next.addEventListener('config_ready', onRebuiltReady);
  next.setSpeed(speed);
  // 调整时长等会改 totalFrames,DOMLoaded 可能在本监听绑定前就已触发,换屏后还会再刷新一次
  let restorePlayback = true;
  const swapIn = () => {
    if (!restorePlayback) return;
    restorePlayback = false;
    requestAnimationFrame(() => {
      if (serial !== buildSerial) { discardNew(); return; } // 已有更新的重建/切换,交给最新实例
      try { next.goToAndStop(frame, true); } catch { discardNew(); return; } // 已被销毁则放弃
      /* 换屏:新实例此时已经在同一帧上画好。先让它可见,再同步销毁旧实例 —— 两步在同一个任务里,
       * 浏览器不会在中间绘制,所以没有空白帧;声音也不会重叠(旧实例带着它的音频一起销毁)。 */
      try {
        host.classList.remove('is-staging');
        anim = next;
        animHost = host;
        (window as any).__anim = next;
        lastFrame = -1; // 让 tick 立刻按新实例刷新帧号/时间轴读数
        discardAnimInstance(oldAnim, oldHost);
        if (!wasPaused) next.play();
        updateFrameRange();
        updateTransport();
        syncAllRangeFills();
      } finally {
        // 无论哪一步抛错都要放行单飞队列,否则之后所有编辑都会被 busy 标记挡掉
        window.clearTimeout(watchdog);
        window.clearTimeout(failSafeTimer);
        settle();
        next.removeEventListener('DOMLoaded', swapIn);
        next.removeEventListener('config_ready', swapIn);
      }
    });
  };
  next.addEventListener('DOMLoaded', swapIn);
  next.addEventListener('config_ready', swapIn);
  requestAnimationFrame(() => {
    // DOMLoaded 可能先于本帧触发(同步数据):已就绪则立即换屏
    if (next.isLoaded) swapIn();
  });
  // 兜底:极端情况下(如实例被外部销毁且未触发任何事件)超时后清理并放行队列
  failSafeTimer = window.setTimeout(() => {
    if (restorePlayback) {
      restorePlayback = false;
      discardNew();
    }
  }, 1500);
}

/* ---------- 载入来源(按需加载) ----------
 * 两个动画的 JSON 体积很大(撤离动画内嵌 613 帧序列图等),以独立静态资源
 * (?url)打包,不进首屏 JS:页面打开只拉默认动画;切换动画时才按需下载另一份
 * 数据包,并弹出加载浮层 + 实时进度条(浏览器缓存,二次切换不再下载)。
 * 音频已在启动时预载(prefetchAudios);音频不使用 JSON 内嵌版本。 */
/* 物品搜索动画的数据文件在素材目录里叫 animation_data1_1.json(不是 animation_data.json),
 * 按素材原样引用,不重命名用户交付的文件 —— 分包规则(vite.config.ts)也照这个名字匹配。 */
/* 黑潮爆破默认弹窗动画的位图素材(animations/animation_6/images/*.png):
 * JSON 里是相对路径(u:"images/"),站点产物里没有 images/ 目录,必须按静态资源打包后改写资源地址
 * (见 ensureBlastData)。目录里同时还有一份 AE 视频图层的素材(.gif / .mp4),它们随 ty:9 视频图层一起被丢掉。
 * 用 glob 而不是逐个写死路径:重导出换素材名时不用改代码,缺图也只是那张图 404 而不是构建失败。
 * ?url&no-inline 不能省:这套动画的 images/ 里有 700 多个小 PNG(重新导出后视频素材变成了逐帧图),
 * Vite 默认会把小于 4KB 的静态资源内联成 data URI —— 700 张 2KB 的图内联进主 chunk 会把首屏 JS 从
 * 613KB 顶到 2.1MB(实测),而这些帧只有切到本动画时才用得上。加 no-inline 让它们照常产出独立文件,
 * 主 chunk 只保留 700 条 URL 字符串,帧图仍旧按需加载。 */
const blastImageModules = import.meta.glob('../animations/animation_6/images/*.png', {
  eager: true,
  query: '?url&no-inline',
  import: 'default',
}) as Record<string, string>;
/* 大战场弹窗动画的位图素材(animations/animation_7/images/*.png):
 * 与黑潮爆破同一套做法 —— 数据里是相对路径(u:"images/" + p:"167.png"),站点产物里没有那个目录,
 * 必须按静态资源打包再改写地址(见 ensureBattlefieldData)。同目录的 .gif/.mp4 是 AE 视频图层素材,
 * 随 ty:9 图层一起被丢掉,不会走这里。用 glob 而不是写死 167.png:重导出换名/加图都不用改代码。 */
const battlefieldImageModules = import.meta.glob('../animations/animation_7/images/*.png', {
  eager: true,
  query: '?url&no-inline',
  import: 'default',
}) as Record<string, string>;
/* 撤离点开启动画(animations/animation_8)的位图素材:目前只有一张 48×48 的小图标(83.png),
 * 数据里同样是相对路径(u:"images/"),站点产物里没有那个目录 —— 按静态资源打包再改写地址(见 ensureEvacPointData)。
 * 同样用 glob:重导出换名/加图都不用改代码。 */
const evacPointImageModules = import.meta.glob('../animations/animation_8/images/*.png', {
  eager: true,
  query: '?url&no-inline',
  import: 'default',
}) as Record<string, string>;
/* 首领入侵/曼德尔砖标题动画(animations/animation_9)的位图素材:目前只有一张 283×425 的立绘(德穆兰.png),
 * 数据里同样是相对路径(u:"images/"),站点产物里没有那个目录 —— 按静态资源打包再改写地址(见 ensureMandelBrickData)。
 * 同样用 glob:重导出换名/加图都不用改代码。 */
const mandelBrickImageModules = import.meta.glob('../animations/animation_9/images/*.png', {
  eager: true,
  query: '?url&no-inline',
  import: 'default',
}) as Record<string, string>;
/* 物品搜索动画(animations/animation_10)的位图素材:197 张 PNG —— 一张 1920×1080 的斜条纹黑底、
 * 一张 286×300 的物品图标,以及 **195 张「放大镜」逐帧序列**(文件名统一带 `00000-00194` 帧号段)。
 * 数据里同样是相对路径(u:"images/"),站点产物里没有那个目录 —— 按静态资源打包再改写地址(见 ensureItemSearchData)。
 * ?url&no-inline 不能省(理由与黑潮爆破的 700 张序列帧相同):这 195 帧每张只有 35KB,
 * Vite 默认只内联 4KB 以下的,但统一 no-inline 才能保证主 chunk 里只留 URL 字符串。 */
const itemSearchImageModules = import.meta.glob('../animations/animation_10/images/*.png', {
  eager: true,
  query: '?url&no-inline',
  import: 'default',
}) as Record<string, string>;
/* 任务弹窗动画自带的哈夫币图标:JSON 里是相对路径(u:"images/", p:"MallIcon_HafuCoins.png"),
 * 站点里没有 images/ 目录,必须把它按静态资源打包后改写资源地址(见 ensureMissionData)。
 * 它同时是「图标选择」列表里的默认/内置图标,所以这里导入一次、两处共用。 */

/* 任务弹窗动画的「图标选择」列表:用 animations/animation_4/icon/ 下的图标(MallIcon_*.png),
 * 与 animations/animation_2/icon/ 的干员技能图标分开 —— 两套动画的图标素材不同,不能混在同一个列表里。
 * 目录不存在/为空时回落到打包的动画自带图标(见 MISSION_ICON_OPTIONS 的合并逻辑)。 */
const missionIconModules = import.meta.glob('../animations/animation_4/icon/*.{png,webp}', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

/* 核电站功率动画的叠加序列:animations/animation_3/png resources/ 下的两个文件夹,各 359 帧 1920×1080 透明 PNG。
 * (README.txt:两条都是 60fps 图像序列,直接叠加使用,默认开启,且可更改颜色。)
 * 文件名形如「99999_00000.png」「百叶窗_00000.png」,帧号补零到 5 位,按文件名升序即帧序。
 * 用 ?url 打包:dev 由站点直接提供,build 时随构建产出静态资源(与 animations/animation_2/icon 同做法)。 */
const blindsSeqModules: Record<string, string>[] = [
  import.meta.glob('../animations/animation_3/png resources/99999/*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>,
  import.meta.glob('../animations/animation_3/png resources/百叶窗/*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>,
];
/* 把 glob 得到的「路径 → url」映射按键名升序取出 url 数组：文件名帧号补零到 5 位，字典序即帧序 */
const seqUrlsOf = (mods: Record<string, string>): string[] => Object.keys(mods).sort().map((k) => mods[k]);
/* place:'top' = 叠在最上层;'belowDigits' = 紧跟在五个数字位(第一~第五位)之下 */
const BLINDS_SEQUENCES: { name: string; urls: string[]; defaultHex: string; place: 'top' | 'belowDigits' }[] = [
  { name: '模糊效果', urls: seqUrlsOf(blindsSeqModules[0]), defaultHex: '#d82f28', place: 'belowDigits' },
  { name: '百叶窗', urls: seqUrlsOf(blindsSeqModules[1]), defaultHex: '#d82f28', place: 'top' },
];
const dataLoadingEl = $<HTMLDivElement>('dataLoading');
const dataLoadingFill = $<HTMLDivElement>('dataLoadingFill');
const dataLoadingPct = $<HTMLSpanElement>('dataLoadingPct');
const dlTitle = $<HTMLElement>('dlTitle');

/* 进度条的读屏数值:role=progressbar 写在外框上(index.html),值跟填充同步写一次。
 * 不确定态(总长度未知)不能留一个假的 0%,改成 aria-valuetext —— 读屏会念"正在加载"而不是"0%"。 */
function syncProgressAria(fill: HTMLElement, pct: number | null) {
  const bar = fill.parentElement;
  if (!bar || bar.getAttribute('role') !== 'progressbar') return;
  if (pct === null) {
    bar.removeAttribute('aria-valuenow');
    bar.setAttribute('aria-valuetext', '正在加载');
  } else {
    bar.removeAttribute('aria-valuetext');
    bar.setAttribute('aria-valuenow', String(Math.max(0, Math.min(100, Math.round(pct)))));
  }
}

/* 数据加载浮层：大体积 JSON 按需下载时显示，进度条支持确定/不确定两种形态
 *（.indet class = 拿不到 Content-Length 时来回滑动的动画）。 */
function showDataLoading(label: string) {
  dlTitle.textContent = '正在加载「' + label + '」数据…';
  dataLoadingFill.classList.remove('indet');
  dataLoadingFill.style.width = '0%';
  dataLoadingPct.textContent = '0%';
  syncProgressAria(dataLoadingFill, 0);
  dataLoadingEl.hidden = false;
}
/* p 为 0..1 的下载比例；null / undefined / NaN 表示总长度未知（HEAD 未返回 Content-Length），
 * 此时切到不确定进度样式并显示「…」。 */
function setDataLoadingProgress(p: number | null | undefined) {
  if (dataLoadingEl.hidden) return;
  if (p === null || p === undefined || !isFinite(p)) {
    // 拿不到总长度时显示不确定进度动画
    dataLoadingFill.classList.add('indet');
    dataLoadingPct.textContent = '…';
    syncProgressAria(dataLoadingFill, null);
    return;
  }
  dataLoadingFill.classList.remove('indet');
  const v = Math.max(0, Math.min(100, Math.round(p * 100)));
  dataLoadingFill.style.width = v + '%';
  dataLoadingPct.textContent = v + '%';
  syncProgressAria(dataLoadingFill, v);
}
function hideDataLoading() {
  dataLoadingEl.hidden = true;
}

/* 流式读取单个 JSON 资源:按 Content-Length 回报真实下载进度 */
async function fetchJsonText(url: string, onProgress?: (p: number | null) => void): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error('数据加载失败(HTTP ' + res.status + ')');
  const total = Number(res.headers.get('Content-Length') || 0);
  if (!res.body) {
    const t = await res.text();
    if (onProgress) onProgress(1);
    return t;
  }
  /* 手动读流：res.text() 拿不到中途进度。分片先累积再统一解码，TextDecoder 用 stream:true
   * 保证多字节字符被切在两个分片之间时不会解出乱码。 */
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    if (onProgress) onProgress(total ? got / total : null);
  }
  if (onProgress) onProgress(1);
  let text = '';
  for (const part of parts) text += decoder.decode(part, { stream: true });
  text += decoder.decode();
  return text;
}

/* 顺序下载多个 JSON 并合并为同一进度(如撤离数据 + 弹窗数据) */
/* 先逐个发 HEAD 取各文件的 Content-Length 作为权重，再串行 GET：进度因此是单调的，
 * 不会因并发完成顺序而回退，也避免多个大 JSON 同时驻留内存。
 * 任一长度缺失（响应无 Content-Length）时整体退化为不确定进度。 */
async function fetchJsonBundle(urls: string[], onProgress?: (p: number | null) => void): Promise<string[]> {
  const lens: number[] = [];
  let total = 0;
  for (const u of urls) {
    let len = 0;
    try {
      const head = await fetch(u, { method: 'HEAD' });
      len = Number(head.headers.get('Content-Length') || 0);
    } catch { /* 拿不到长度时退化为不确定进度 */ }
    lens.push(len);
    total += len;
  }
  const outs: string[] = [];
  let base = 0;
  for (let i = 0; i < urls.length; i++) {
    const text = await fetchJsonText(urls[i], (p) => {
      if (!onProgress) return;
      onProgress(total ? (base + (p === null ? 0 : lens[i] * p)) / total : null);
    });
    base += lens[i];
    outs.push(text);
  }
  if (onProgress) onProgress(1);
  return outs;
}

/* 位置暴露动画可选图标:animations/animation_2/icon/*.webp(仓库现以 WebP 存放,体积约为 PNG 的 43%;
 * 用 PNG 存放同样识别)。打包进网站,供用户选择替换图标图层;两种扩展名都收,
 * 避免素材换格式后列表变空 */
const iconModules = import.meta.glob('../animations/animation_2/icon/*.{png,webp}', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;
/* 图标选项列表（{name, url}）：同名 PNG/WebP 只保留 WebP（素材换格式后列表不出现重复项），
 * 再按名称自然序排序 —— numeric:true 让 Hero_Sp_2 排在 Hero_Sp_10 前面。 */
const ICON_OPTIONS = (() => {
  // 同名图标同时存在 PNG 与 WebP 时只保留 WebP(体积约为 PNG 的 40%),避免列表出现重名重复项
  const byBase = new Map<string, { name: string; url: string }>();
  for (const [path, url] of Object.entries(iconModules)) {
    const name = path.split('/').pop() ?? '';
    const base = name.replace(/\.[^.]+$/, '');
    const prev = byBase.get(base);
    const isWebp = /\.webp$/i.test(name);
    if (prev && !(isWebp && !/\.webp$/i.test(prev.name))) continue;
    byBase.set(base, { name, url });
  }
  return [...byBase.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
})();
const DEFAULT_ICON_BASE = 'Hero_Sp_03'; // 默认图标(不含扩展名,PNG/WebP 均可)
/* 默认图标文件名：优先精确匹配 DEFAULT_ICON_BASE（扩展名不限），素材缺失时退化为列表首项，
 * 再退化为约定的 .png 文件名 —— 保证任何情况下都有非空值可用。 */
const DEFAULT_ICON_NAME =
  ICON_OPTIONS.find((o) => o.name.replace(/\.[^.]+$/, '') === DEFAULT_ICON_BASE)?.name ??
  ICON_OPTIONS[0]?.name ??
  DEFAULT_ICON_BASE + '.png';

/* 撤离动画数据缓存 + 「进行中的加载」Promise：并发调用（切动画 / 导出 / 改时长）复用同一次
 * 下载与解析，避免同一份大 JSON 被重复拉取。 */
let bootAnimation: any = null;
let bootDataPromise: Promise<void> | null = null;
/* 撤离动画的弹窗素材(windows_animation.json)。它是**这套动画自己的**长期缓存,
 * 与"当前动画的弹窗数据"popupData 分开存 —— 理由见 popupData 的声明处(混用会让
 * 切出去再切回来时「弹窗图层」永久消失)。 */
let extractionPopupData: any = null;

/* 撤离动画(animation_data.json)+ 弹窗动画(windows_animation.json)数据加载 */
/* 数据按需加载：每个入口都可能被并发调用，因此用 bootDataPromise 合流 ——正在加载就复用
 *（进度以不确定态显示），失败则置空以便下次重试。撤离动画与弹窗动画打包在同一次 bundle 里
 * 下载，两者都就绪才算成功。 */
async function ensureExtractionData(onProgress?: (p: number | null) => void): Promise<void> {
  if (bootAnimation && extractionPopupData) return;
  if (bootDataPromise) {
    if (onProgress) onProgress(null); // 已在加载中:以不确定进度显示
    return bootDataPromise;
  }
  bootDataPromise = (async () => {
    try {
      if (!bootAnimation) {
        const [animationDataJson, windowsAnimationRaw] = await fetchJsonBundle(
          [animationDataUrl, windowsAnimationUrl],
          onProgress,
        );
        // 剥离 JSON 内嵌的旧音频(base64),确保运行时不再使用
        const stripped = animationDataJson.replace(/"data:audio[^"]*"/g, '""');
        bootAnimation = JSON.parse(stripped);
        // 把音频资源指向打包的音频文件(预览播放与导出均使用它)
        for (const a of bootAnimation.assets ?? []) {
          if (typeof a.id === 'string' && a.id.toLowerCase().includes('audio')) {
            a.p = bundledAudioUrl;
            a.u = '';
            a.e = 1;
          }
        }
        /* 弹窗动画(windows_animation.json):不含音频/图片资源,剥离字体后仅剩图层文本。
         * 写进 extractionPopupData(这套动画自己的槽),不写 popupData(那是"当前动画"的槽,
         * 会被别的动画置空)—— 理由见 popupData 的声明处。 */
        extractionPopupData = JSON.parse(windowsAnimationRaw);
      } else if (!extractionPopupData) {
        const windowsAnimationRaw = await fetchJsonText(windowsAnimationUrl, onProgress);
        extractionPopupData = JSON.parse(windowsAnimationRaw);
      }
    } catch (e) {
      console.error('[内置动画数据解析失败]', e);
      setStatus('内置动画数据解析失败: ' + (e as Error).message, true);
    }
    // 若仍有未加载部分,允许下次重试
    if (!bootAnimation || !extractionPopupData) bootDataPromise = null;
  })();
  return bootDataPromise;
}

/* 位置暴露动画：主段数据、二次扫描段数据，以及用于并发合流的「进行中」Promise */
let animation2Data: any = null;
let animation2NextData: any = null;
let exposedDataPromise: Promise<void> | null = null;
/* 核电站功率动画(animations/animation_3):底层动画数据 + 两条逐帧 PNG 叠加序列(默认开启,无开关) */
let blindsData: any = null;
let blindsDataPromise: Promise<void> | null = null;
/* 任务弹窗动画(animations/animation_4):单段数据 + 一张哈夫币位图,没有音频/叠加序列 */
let missionData: any = null;
let missionDataPromise: Promise<void> | null = null;
/* 地图标题动画(animations/animation_5):纯文字 + 形状,没有图片资源/音频/叠加序列 */
let mapTitleData: any = null;
let mapTitleDataPromise: Promise<void> | null = null;
let baiyechuangOriginalData: string | null = null; // 百叶窗原始图片 data URI,供调色重置
let baiyechuang2OriginalData: string | null = null; // 百叶窗2(二次扫描)原始图片 data URI,供调色重置
let guangOriginalData: string | null = null; // 光.png(二次扫描)原始图片 data URI,供调色重置

/* 位置暴露动画(animation_data.json + 二次扫描 animation_data_next_fixed.json)数据加载。
 * 其内嵌音频为 Bodymovin 导出的坏占位符(data:audio/mp3;base64,undefined),
 * 剥离后注入独立的 WAV 音效资源(音频层 refId=audio_0 指向打包的 WAV 文件)。 */
/* 同 ensureExtractionData：并发合流 + 失败可重试。主段与二次扫描段在同一个 bundle 里下载，
 * 缺任何一个都视为未就绪（exposedDataPromise 置空后可重来）。 */
async function ensureExposedData(onProgress?: (p: number | null) => void): Promise<void> {
  if (animation2Data && animation2NextData) return;
  if (exposedDataPromise) {
    if (onProgress) onProgress(null); // 已在加载中:以不确定进度显示
    return exposedDataPromise;
  }
  exposedDataPromise = (async () => {
    try {
      if (!animation2Data) {
        const [animation2DataJson, animation2NextRaw] = await fetchJsonBundle(
          [animation2DataUrl, animation2NextUrl],
          onProgress,
        );
        const stripped2 = animation2DataJson.replace(/"data:audio[^"]*"/g, '""');
        animation2Data = JSON.parse(stripped2);
        // 注入音效资源:音频层 refId=audio_0 使用打包的 WAV 文件(预览播放与导出均使用它)。
        // 原始 JSON 已存在 audio_0 资源,但其 p 为坏占位符(剥离后为空),需覆盖其路径。
        animation2Data.assets = animation2Data.assets ?? [];
        const audioAsset = animation2Data.assets.find((a: any) => a.id === 'audio_0');
        if (audioAsset) {
          audioAsset.p = exposedAudioUrl;
          audioAsset.u = '';
          audioAsset.e = 1;
        } else {
          animation2Data.assets.push({ id: 'audio_0', p: exposedAudioUrl, u: '', e: 1 });
        }
        // 修复音频层音量:au.lv 为 [0,0] 会被 lottie 当作静音,改为满音量并按 AUDIO_VOLUME 调低
        /* 递归修复音频层音量（ty=6，预合成内嵌套的图层也要处理）：
         * 原 JSON 的 au.lv 是 [0,0]，lottie 会把它当成静音；这里改写为
         * AUDIO_VOLUME（0..1）× 100 取整后的值（lottie 的音量按 0..100 解释）。 */
        const fixAudioVol = (layers: any[]) => {
          for (const l of layers ?? []) {
            if (l.ty === 6 && l.au && l.au.lv) l.au.lv.k = [Math.round(AUDIO_VOLUME * 100)];
            if (Array.isArray(l.layers)) fixAudioVol(l.layers);
          }
        };
        fixAudioVol(animation2Data.layers);
        // 记录百叶窗.png 引用的原始图片资源
        const baiyechuangLayer = (animation2Data.layers ?? []).find((l: any) => l.ty === 2 && l.nm === '百叶窗.png');
        if (baiyechuangLayer) {
          const asset = (animation2Data.assets ?? []).find((a: any) => a.id === baiyechuangLayer.refId);
          if (asset && typeof asset.p === 'string') baiyechuangOriginalData = asset.p;
        }
        // 默认图标:把图标图层(image_0)资源指向 Hero_Sp_03.webp,保证默认一致
        const defIcon = ICON_OPTIONS.find((o) => o.name === DEFAULT_ICON_NAME);
        const iconAsset = (animation2Data?.assets ?? []).find((a: any) => a.id === 'image_0');
        if (defIcon && iconAsset) {
          iconAsset.p = defIcon.url;
          iconAsset.u = '';
          iconAsset.e = 1;
        }
        // 二次扫描数据
        animation2NextData = JSON.parse(animation2NextRaw);
        // 记录百叶窗2.png / 光.png 引用的原始图片资源(合并后资源 id 分别为 image_2_n / image_1_n)
        const recordOrigImage = (nm: string, setter: (p: string) => void) => {
          const layer = (animation2NextData?.layers ?? []).find((l: any) => l.ty === 2 && l.nm === nm);
          if (!layer) return;
          const asset = (animation2NextData?.assets ?? []).find((a: any) => a.id === layer.refId);
          if (asset && typeof asset.p === 'string') setter(asset.p);
        };
        recordOrigImage('百叶窗2.png', (p: string) => { baiyechuang2OriginalData = p; });
        recordOrigImage('光.png', (p: string) => { guangOriginalData = p; });
      } else if (!animation2NextData) {
        const animation2NextRaw = await fetchJsonText(animation2NextUrl, onProgress);
        animation2NextData = JSON.parse(animation2NextRaw);
      }
    } catch (e) {
      console.error('[位置暴露动画数据解析失败]', e);
      setStatus('位置暴露动画数据解析失败: ' + (e as Error).message, true);
    }
    // 若仍有未加载部分,允许下次重试
    if (!animation2Data || !animation2NextData) exposedDataPromise = null;
  })();
  return exposedDataPromise;
}
/* ---------- 核电站功率动画(animations/animation_3)----------
 * 数据 = animations/animation_3/animation_data.json(底层 HUD 动画,1920×1080 / 60fps / 359 帧)
 *      + animations/animation_3/png resources/ 下的两条 359 帧透明 PNG 序列(99999 / 百叶窗),叠在最上层。
 * 为什么叠加而不是直接渲染 JSON:AE 的「百叶窗(Venetian Blinds)」效果 lottie-web 不支持
 * (JSON 里只有效果参数 ADBE Venetian Blinds,渲染不出纹理),所以纹理在 AE 里逐帧渲染成
 * PNG 序列,这里按「图片序列图层」叠回动画之上——底层 JSON 里的百叶窗效果层保持原样
 * (其描边透明度为 0,不产生可见内容)。
 * 复用站点既有的「图片序列图层」通路(图层 ks.src 逐帧关键帧 + assets[] 逐帧图片):
 * 预览(SVG / Canvas)与视频导出(H.264 MP4/AVI、无压缩 AVI)都自动包含叠加层,无需另写合成代码。
 * 两条序列按 README.txt 默认开启、不设开关;颜色在侧栏「图片图层」里改(见 syncSeqTintFilters)。 */
/* 在底层动画数据上叠加两条逐帧 PNG 序列：图层改名 → 微调「形状图层 6」的 Y 缩放 →
 * 为每一帧 PNG 建一条资源和一个图片层（src 逐帧关键帧）→ 按 place 插进图层数组。
 * 注意：原地修改并返回传入的 base（不深拷贝），且不做去重 —— 对同一份数据重复调用会重复
 * 追加图层与资源，因此只允许执行一次（由 ensureBlindsData 的缓存保证）。 */
function buildBlindsComposite(
  base: any,
  seqs: { name: string; urls: string[]; place?: 'top' | 'belowDigits' }[],
  audioUrl: string,
): any {
  const data = base;
  data.assets = data.assets ?? [];
  data.layers = data.layers ?? [];
  /* 图层改名(图层名不参与渲染,改名无副作用):
   *   「图层 1」实际是核辐射标志图形;897/898/899/900/9 是五个纯数字文字图层,按位次显示为「第 N 位」 */
  const renameMap: Record<string, string> = {
    '图层 1': '核辐射标志',
    '897': '第一位',
    '898': '第二位',
    '899': '第三位',
    '900': '第四位',
    '9': '第五位',
  };
  for (const l of data.layers) {
    if (l && typeof l.nm === 'string' && renameMap[l.nm]) l.nm = renameMap[l.nm];
  }
  /* 形状图层 6:Y 轴缩放略调大(1.1 = +10%,视觉微调)。要再调只改这个系数即可。 */
  const SHAPE6_Y_SCALE = 1.3;
  for (const l of data.layers) {
    if (!l || l.nm !== '形状图层 6' || !l.ks?.s) continue;
    const s = l.ks.s;
    const bump = (arr: any) => {
      for (const kf of arr) {
        if (Array.isArray(kf?.s) && kf.s.length >= 2) kf.s[1] = Math.round(kf.s[1] * SHAPE6_Y_SCALE * 1000) / 1000;
        if (Array.isArray(kf?.e) && kf.e.length >= 2) kf.e[1] = Math.round(kf.e[1] * SHAPE6_Y_SCALE * 1000) / 1000;
      }
    };
    if (s.a === 0 && Array.isArray(s.k)) {
      s.k = [s.k[0], Math.round(s.k[1] * SHAPE6_Y_SCALE * 1000) / 1000, s.k[2] ?? 100];
    } else if (Array.isArray(s.k)) {
      bump(s.k);
    }
  }
  /* 注入的资源 id 与图层 ind 必须全局唯一：资源 id 用 taken 集合避让冲突（重名时尾部补 '_'），
   * 图层 ind 从现有最大值继续递增，避免与内置图层撞号。 */
  const taken = new Set<string>(data.assets.map((a: any) => a.id));
  let maxInd = data.layers.reduce((m: number, l: any) => Math.max(m, l.ind ?? 0), 0);
  /* 音效:animations/animation_3 的 JSON 里原本没有音频层,这里注入「音频资源 + 音频层」——
   * 结构与另外两套动画一致(资源 t:2 / 层 ty:6 + cl + refId),音量统一按站点音量 AUDIO_VOLUME。 */
  if (audioUrl) {
    data.assets.push({ id: 'audio_0', u: '', p: audioUrl, e: 1, t: 2 });
    data.layers.push({
      ddd: 0,
      ind: ++maxInd,
      ty: 6,
      nm: '反应堆音效.wav',
      cl: 'wav',
      refId: 'audio_0',
      sr: 1,
      ao: 0,
      au: { lv: { a: 0, k: [Math.round(AUDIO_VOLUME * 100)], ix: 1 } },
      ip: data.ip ?? 0,
      op: data.op ?? 359,
      st: 0,
      bm: 0,
    });
  }
  const injectedTop: any[] = [];       // 叠在最上层
  const injectedBelowDigits: any[] = []; // 紧跟五个数字位之下
  seqs.forEach((seq, si) => {
    if (!seq.urls.length) return;
    const seqIds: string[] = [];
    seq.urls.forEach((url, i) => {
      let id = 'seq' + si + '_' + i;
      while (taken.has(id)) id += '_';
      taken.add(id);
      // e:1 让 lottie 直接把 p 当完整地址(不做 u/p 拼接),与站点其它注入资源一致
      data.assets.push({ id, w: data.w, h: data.h, u: '', p: url, e: 1 });
      seqIds.push(id);
    });
    /* 图片序列的标准写法：把图片源属性 src 做成关键帧，第 i 帧指向第 i 个资源 id。
     * 关键帧时刻 t 直接用帧号（合成 60fps，一帧 = 1），所以 seqIds 的顺序必须与帧序一致。 */
    const srcKeyframes = seqIds.map((id, i) => ({ t: i, s: [id] }));
    (seq.place === 'belowDigits' ? injectedBelowDigits : injectedTop).push({
      ddd: 0,
      ind: ++maxInd,
      ty: 2,
      nm: seq.name,
      refId: seqIds[0],
      sr: 1,
      ks: {
        o: { a: 0, k: 100, ix: 11 },
        r: { a: 0, k: 0, ix: 10 },
        // 图片以左上角为原点绘制:位置/锚点归零即与 1920×1080 合成区 1:1 对齐
        p: { a: 0, k: [0, 0, 0], ix: 2 },
        a: { a: 0, k: [0, 0, 0], ix: 1 },
        s: { a: 0, k: [100, 100, 100], ix: 6 },
        src: { a: 1, k: srcKeyframes },
      },
      ao: 0,
      ip: data.ip ?? 0,
      op: data.op ?? srcKeyframes.length,
      st: 0,
      bm: 0,
    });
  });
  /* lottie 图层数组:下标越小越靠上,数组末尾 = 最下层。
   * 「模糊效果」(原 99999 叠加序列)要求紧跟五个数字位之下 —— 数字压在它上面,
   * 但不再压到最底层(它下面还有 HAAVK / MW 等图层);
   * 「百叶窗」保持叠在最上层。 */
  /* 定位「紧贴数字位之下」的插入点：lottie 图层数组下标越小越靠上，取最后一个数字位图层的
   * 下标 +1 即它的正下方；数据被改过、找不到数字位图层时退化为插到数组末尾（即最下层）。 */
  let digitEnd = -1;
  data.layers.forEach((l: any, i: number) => {
    if (l?.ty === 5 && isSingleDigitTextName(l.nm)) digitEnd = i;
  });
  const insertAt = digitEnd >= 0 ? digitEnd + 1 : data.layers.length;
  data.layers = [
    ...injectedTop,
    ...data.layers.slice(0, insertAt),
    ...injectedBelowDigits,
    ...data.layers.slice(insertAt),
  ];
  return data;
}

/* 核电站功率动画数据加载(JSON 按需下载,叠加序列帧由打包资源提供) */
async function ensureBlindsData(onProgress?: (p: number | null) => void): Promise<void> {
  if (blindsData) return;
  if (blindsDataPromise) {
    if (onProgress) onProgress(null); // 已在加载中:以不确定进度显示
    return blindsDataPromise;
  }
  blindsDataPromise = (async () => {
    try {
      // 音效与数据包并行预取(不放到启动预载里:1.1MB,只有切到本动画才需要)
      void audioFactory(blindsAudioUrl);
      const [raw] = await fetchJsonBundle([animation3DataUrl], onProgress);
      blindsData = buildBlindsComposite(JSON.parse(raw), BLINDS_SEQUENCES, blindsAudioUrl);
    } catch (e) {
      console.error('[核电站功率动画数据解析失败]', e);
      setStatus('核电站功率动画数据解析失败: ' + (e as Error).message, true);
    }
    // 失败时允许下次重试
    if (!blindsData) blindsDataPromise = null;
  })();
  return blindsDataPromise;
}

/* ---------- 任务弹窗动画(animations/animation_4)----------
 * 数据 = animations/animation_4/animation_data.json(1920×1080 / 60fps / 单段、无音频;出点以数据里的 op 为准),
 * 画面内容:行动开始 / 任务名 / 预期报酬 / 数字 四个文字层 + 一枚哈夫币图标(MallIcon_HafuCoins.png)。
 * 载入时要处理两件与其它动画不同的事:
 *  ① **图片资源带目录前缀(按"是不是图标"判断,不写死文件名)**:Bodymovin 把 AE 的素材写成
 *     u:"images/(子目录/)" + p:"文件名",而站点产物里没有 images/ 目录,原样渲染会 404(SVG/Canvas 都是空白图)。
 *     这里把这类资源改写成打包后的静态资源地址(p 指向 ?url 导入的产物、u 置空、e 置 1,lottie 才会把 p
 *     当完整地址)。判断方式是「p 不是完整地址(data:/http/绝对路径)且文件名叫 MallIcon_HafuCoins.png」
 *     —— 用文件名的**基名**比对:重新导出时 AE 可能把素材归到子目录(如 images/MallIcon/MallIcon_HafuCoins.png),
 *     只比对完整 p 就会漏改。之后用户在「图标选择」里换图标 / 上传自定义图标时,写的也是同一条资源(见 applyIconUrlToScope)。
 *  ② 数据里带了一个 AE「视频图层」(ty:9,引用 images/<文件名>.mp4):lottie-web 不支持视频图层,
 *     它的处理方式是把它当成图片层挂上去、href 指向那个相对路径(站点里并不存在该文件);
 *     而且 AE 工程里这一层本来就是隐藏的(hd:true)、配套素材动辄上 GB。这里直接把这类图层连同
 *     只被它引用的视频资源一起丢掉,避免多出一次必然 404 的请求,也让「资源数」等信息更准确。 */
async function ensureMissionData(onProgress?: (p: number | null) => void): Promise<void> {
  if (missionData) return;
  if (missionDataPromise) {
    if (onProgress) onProgress(null); // 已在加载中:以不确定进度显示
    return missionDataPromise;
  }
  missionDataPromise = (async () => {
    try {
      // 音效与数据包并行预取(不放到启动预载里:只有切到本动画才需要)
      void audioFactory(missionAudioUrl);
      const [raw] = await fetchJsonBundle([missionDataUrl], onProgress);
      const data = JSON.parse(raw);
      /* 音效资源(audio_0)指向打包的 WAV 文件:JSON 里写的是素材目录下的相对文件名,
       * 站点产物里没有那个目录,不换地址预览会静音、导出也找不到音轨。
       * e:1 让 lottie 把 p 当完整地址(不做 u/p 拼接),与其它注入资源一致。
       * 这一步必须排在下面「按图标文件名改写图片资源」之前:那段循环会把相对路径的
       * 非图标资源当成待处理的图片,这里先给音频资源定死地址即可跳过。 */
      data.assets = data.assets ?? [];
      const audioAsset = data.assets.find((a: any) => a?.id === 'audio_0');
      if (audioAsset) {
        audioAsset.p = missionAudioUrl;
        audioAsset.u = '';
        audioAsset.e = 1;
        audioAsset.t = 2;
      } else {
        data.assets.push({ id: 'audio_0', p: missionAudioUrl, u: '', e: 1, t: 2 });
      }
      /* 图标资源的 u/p 拼接改成完整静态资源地址(与 animations/animation_2 图标同做法)。
       * 只认「相对路径」的资源:重新导出时若 Bodymovin 直接输出 data: URI,或导成了别的绝对地址,就别去动它。 */
      const isAbsoluteAssetUrl = (p: string) => /^(data:|https?:|\/\/|\/|\.\.?[\/\\])/i.test(p);
      for (const a of data.assets ?? []) {
        if (typeof a?.p !== 'string' || isAbsoluteAssetUrl(a.p)) continue;
        if (a.p.split(/[\/\\]/).pop() === 'MallIcon_HafuCoins.png') {
          a.p = missionIconUrl;
          a.u = '';
          a.e = 1;
        }
      }
      /* 丢掉视频图层(ty:9)与它独占的资源:先收集被丢图层的 refId,再删掉没人再引用的视频资源。
       * 递归处理预合成内部,避免嵌套里的视频层被漏掉。 */
      const droppedRefs = new Set<string>();
      const dropVideoLayers = (layers: any[]): any[] => {
        const kept: any[] = [];
        for (const l of layers ?? []) {
          if (l && l.ty === 9) {
            if (typeof l.refId === 'string') droppedRefs.add(l.refId);
            continue;
          }
          if (Array.isArray(l?.layers)) l.layers = dropVideoLayers(l.layers);
          kept.push(l);
        }
        return kept;
      };
      data.layers = dropVideoLayers(data.layers);
      for (const a of data.assets ?? []) if (Array.isArray(a.layers)) a.layers = dropVideoLayers(a.layers);
      if (droppedRefs.size) {
        const stillUsed = new Set<string>();
        const collect = (layers: any[]) => {
          for (const l of layers ?? []) {
            if (typeof l?.refId === 'string') stillUsed.add(l.refId);
            if (Array.isArray(l?.layers)) collect(l.layers);
          }
        };
        collect(data.layers);
        for (const a of data.assets ?? []) if (Array.isArray(a.layers)) collect(a.layers);
        data.assets = (data.assets ?? []).filter((a: any) => !(droppedRefs.has(a.id) && !stillUsed.has(a.id)));
      }
      missionData = data;
    } catch (e) {
      console.error('[任务弹窗动画数据解析失败]', e);
      setStatus('任务弹窗动画数据解析失败: ' + (e as Error).message, true);
    }
    // 失败时允许下次重试
    if (!missionData) missionDataPromise = null;
  })();
  return missionDataPromise;
}

/* ---------- 地图标题动画(animations/animation_5)----------
 * 数据 = animations/animation_5/animation_data.json(2560×1024 / 60fps / op=327,即 327 帧 ≈ 5.45s;
 * 宽画布 + 文字左对齐:内容贴在画布左侧(左边缘 ≈102px),右侧留出空间供长地名把底框撑开;
 * 底框/描边随文字宽度自适应,见 captureMaptitlePlateBase / adaptMaptitlePlateWidth;
 * 原始导出里 ip=4,会把「地图名称」从第 0 帧开始的淡入切掉前 4 帧,已本地归一为 ip=0,见 README),
 * 画面内容:上方「地图名称」+ 下方「地图地点」(带一条底框 + 描边衬板,两层都有闪烁的不透明度关键帧),
 * 两个 NULL CONTROL 负责整组的位移。没有音频、没有位图资源、没有叠加序列,
 * 所以载入就是纯 JSON 解析 —— 不需要像任务弹窗动画那样改写资源地址,也不需要注入音频层。
 * 字体与其它动画一致:JSON 里的 fPath 已被剥离,运行时按 fName 从 animations/animation_1/fonts/ 解析;
 * chars 只烘焙了「地图点名称」五个字,用户改成表外字时由 dropCharsIfUncovered 自动退回浏览器文本引擎。 */
async function ensureMapTitleData(onProgress?: (p: number | null) => void): Promise<void> {
  if (mapTitleData) return;
  if (mapTitleDataPromise) {
    if (onProgress) onProgress(null); // 已在加载中:以不确定进度显示
    return mapTitleDataPromise;
  }
  mapTitleDataPromise = (async () => {
    try {
      const [raw] = await fetchJsonBundle([mapTitleDataUrl], onProgress);
      mapTitleData = JSON.parse(raw);
    } catch (e) {
      console.error('[地图标题动画数据解析失败]', e);
      setStatus('地图标题动画数据解析失败: ' + (e as Error).message, true);
    }
    // 失败时允许下次重试
    if (!mapTitleData) mapTitleDataPromise = null;
  })();
  return mapTitleDataPromise;
}


/* ---------- 弹窗类动画共用的两项资源预处理 ----------
 * animations/animation_4(任务弹窗)/ animation_6(黑潮爆破)/ animation_7(大战场)/ animation_8(撤离点开启)
 * 这几套导出的位图资源在 JSON 里都是**相对路径**(u:"images/" + p:"xxx.png"),而站点产物是扁平目录、
 * 没有 images/ 子目录,原样渲染必然 404(SVG / Canvas 都画成空白图);另外 AE 工程里隐藏的视频图层(ty:9)
 * 照样会被导出,连带的资源在浏览器侧是残缺的。这两条规则原来在前三套动画里各写了一份,
 * 新增第四套时抽成公共函数 —— 同一条规则不必在四个地方各修一遍。 */

/* ① 把「相对路径」的位图资源改写成打包后的静态资源地址。
 * urlByBase 是「文件基名 → ?url 产物地址」表:重新导出时 AE 可能把素材归到子目录,只比对完整 p 会漏改,
 * 所以一律按基名匹配。只认相对路径 —— 已是 data: URI / http(s) / 站点绝对路径的资源不去动它。
 * 表里找不到的(视频 / GIF 素材)原样留着,引用它们的 ty:9 图层随后会被下面那个函数连人带资源删掉。 */
function rewriteRelativeImageAssets(data: any, urlByBase: Map<string, string>) {
  const isAbsoluteAssetUrl = (p: string) => /^(data:|https?:|\/\/|\/|\.\.?[\/\\])/i.test(p);
  for (const a of data.assets ?? []) {
    if (typeof a?.p !== 'string' || isAbsoluteAssetUrl(a.p)) continue;
    const base = a.p.split(/[\/\\]/).pop() ?? '';
    const url = urlByBase.get(base);
    if (!url) continue;
    a.p = url;
    a.u = '';
    a.e = 1; // 只有 e 为真时 lottie 才把 p 当作完整地址
  }
}

/* ② 递归丢掉视频图层(ty:9),再删掉**没有任何图层再引用**的资源(预合成内部一并处理)。
 * 为什么这两步必须一起做:数据里除了引用 GIF 的 ty:9 图层,还可能带 xt:1 的外链预合成(数值 id,内容全是
 * 视频层)。lottie 的 searchExtraCompositions 会对每个 xt 资源直接 createComp,而这些资源在浏览器侧是残缺的,
 * 构建时抛 TypeError;异常正好落在 AnimationItem.configAnimation 的 try/catch 里被吞掉 ——
 * 表现为 DOMLoaded 永不触发、**预览整帧全黑**(SVG / Canvas 都一样,实测)。
 * ⚠ 「按引用回收」只认图层的 refId:黑潮爆破的 696 个序列帧资源正是被 sequence_0 内部的图层逐个 refId 引用,
 * 所以它们会**原样保留**(实测 696/696 全部留着);重新导出后若资源数骤降,先查这一条。
 * 引用表必须在「删完视频图层之后」重新收集 —— 否则刚被删掉的视频层仍会把 video_* 算成「有人在用」。 */
function stripVideoLayersAndReclaimAssets(data: any) {
  const dropVideoLayers = (layers: any[]): any[] => (layers ?? []).filter((l) => {
    if (l && l.ty === 9) return false;
    if (Array.isArray(l?.layers)) l.layers = dropVideoLayers(l.layers);
    return true;
  });
  data.layers = dropVideoLayers(data.layers);
  for (const a of data.assets ?? []) if (Array.isArray(a.layers)) a.layers = dropVideoLayers(a.layers);
  const usedRefs = new Set<string>();
  const collectRefs = (layers: any[]) => {
    for (const l of layers ?? []) {
      if (typeof l?.refId === 'string') usedRefs.add(l.refId);
      if (Array.isArray(l?.layers)) collectRefs(l.layers);
    }
  };
  collectRefs(data.layers);
  for (const a of data.assets ?? []) if (Array.isArray(a.layers)) collectRefs(a.layers);
  data.assets = (data.assets ?? []).filter((a: any) => usedRefs.has(String(a.id)));
}

/* ---------- 黑潮爆破默认弹窗动画(animations/animation_6)----------
 * 数据 = animations/animation_6/animation_data.json(1920×1080 / 60fps / op=600 = 600 帧,保持 AE 导出原样;
 * 这套动画**不配 caps.defaultDuration**,侧栏也没有时长区块 —— 改时长会搬动末尾淡出关键帧,属于改数据)。
 * 画面内容:「主标题 / 副标题」两个文字层 + 一条 HUD 底条(预合成 2 里的 656×16 位图,叠了填充与线性擦除)
 *      + 三张提示位图(一张 512×84 长条与两张 256×256 图标)、一段 696 帧的逐帧序列
 *      (AE 里的视频素材,导出成 Bodymovin 的 image sequence:assets[] 里的 sequence_0 + 696 个 t:"seq" 资源,
 *      由「预合成 1」里的一条 ty:0 图层引用),再用毛边/方框模糊的形状层做轨道遮罩叠出观感。
 * 载入时要处理三件与其它动画不同的事:
 *  ① 位图资源的 u/p 是相对路径(u:"images/"),站点产物里没有 images/ 目录,原样渲染必然 404(SVG / Canvas 都是空白图)。
 *     这里按**文件基名**把 animations/animation_6/images/*.png 换成本地打包后的静态资源地址(p 指向 ?url 的产物、
 *     u 置空、e 置 1 —— 只有 e 为真时 lottie 才把 p 当完整地址)。与任务弹窗动画同做法:只认「相对路径」的资源,
 *     重新导出若已写成 data: URI 或绝对地址就不去动它。
 *     注意这条规则现在要覆盖 700 多个文件(见上面 glob 处的 ?url&no-inline 说明):序列帧一个都不能漏,
 *     漏掉就是那几帧空白。基名匹配正好兜住这种「同一个目录里既有单图又有成百上千张序列帧」的情况。
 *  ② 视频图层(ty:9)及其素材必须整个丢掉,这次不是「可丢可不丢」:数据里除了一堆引用 GIF 的 ty:9 图层,
 *     还带了 9 个 xt:1 的外链预合成(数值 id,内容全是 ty:9 视频层)。lottie 的 searchExtraCompositions 会对
 *     每个 xt 资源直接 createComp,而这些资源在浏览器侧是残缺的,构建时抛 TypeError;异常发生在
 *     AnimationItem.configAnimation 的 try/catch 里被吞掉,表现为 DOMLoaded 永不触发、预览整帧全黑
 *     (SVG / Canvas 都一样,实测)。做法:递归删掉 ty:9 图层,再删掉**没有任何图层再引用**的资源 ——
 *     外链预合成与 GIF 素材就此一并消失,也省掉必然 404 的请求。
 *     ⚠ 这套「按引用回收」的判据只认图层的 refId:696 个序列帧资源正是被 sequence_0 内部的图层逐个 refId 引用,
 *     所以它们会**原样保留**(实测 696/696 全部留着);重新导出后若资源数骤降,先查这一条。
 *  ③ 剩余资源里有 tt:3 亮度遮罩,canvas 渲染器根本构建不出来(上游 lottie-web 的 bug,见 hasLumaMatte),
 *     所以这套动画的预览与导出都必须走 SVG —— 由 hasLumaMatte 统一判定,切到该动画时自动切回 SVG 渲染器。
 * ①② 两步的代码已抽成公共函数(rewriteRelativeImageAssets / stripVideoLayersAndReclaimAssets,见上方),
 * 这里保留的是「为什么必须这么做」的来龙去脉;③ 由 hasLumaMatte 自动判定,载入侧无需代码。
 * 字体与其它动画一致(fName = ProjectDType-Medium / ProjectDTypeCurve-Bold,fPath 已被剥离),
 * 运行时由 loadEmbeddedFonts 从 animations/animation_1/fonts/ 注册,这里不需要额外处理。 */
let blastData: any = null;
let blastDataPromise: Promise<void> | null = null;
/* 位图素材的「文件基名 → 打包地址」表:重新导出时 AE 可能把素材归到子目录,只比对完整 p 会漏改,
 * 所以一律按基名匹配(与任务弹窗动画的图标改写同规则)。 */
const blastImageUrlByBase = new Map<string, string>();
for (const [path, url] of Object.entries(blastImageModules)) {
  const base = path.split('/').pop();
  if (base) blastImageUrlByBase.set(base, url);
}

async function ensureBlastData(onProgress?: (p: number | null) => void): Promise<void> {
  if (blastData) return;
  if (blastDataPromise) {
    if (onProgress) onProgress(null); // 已在加载中:以不确定进度显示
    return blastDataPromise;
  }
  blastDataPromise = (async () => {
    try {
      const [raw] = await fetchJsonBundle([blastDataUrl], onProgress);
      const data = JSON.parse(raw);
      /* ① 把相对路径的位图资源改写成打包地址(包含 700 多条逐帧序列资源,一个都不能漏) */
      rewriteRelativeImageAssets(data, blastImageUrlByBase);
      /* ② 丢视频图层 + 回收没人引用的资源(xt 外链预合成与 GIF 素材都在此列) */
      stripVideoLayersAndReclaimAssets(data);
      blastData = data;
    } catch (e) {
      console.error('[黑潮爆破动画数据解析失败]', e);
      setStatus('黑潮爆破动画数据解析失败: ' + (e as Error).message, true);
    }
    // 失败时允许下次重试
    if (!blastData) blastDataPromise = null;
  })();
  return blastDataPromise;
}

/* ---------- 大战场弹窗动画(animations/animation_7)----------
 * 数据 = animations/animation_7/animation_data.json(1920×1080 / 60fps / op=180 = 180 帧 = 3.00s;
 * 两行文字分别在第 34~48 / 60~72 帧淡入、整体在第 130~144 帧淡出,末尾约 0.6s 空尾(与 AE 一致);
 * 和黑潮爆破一样**不配 caps.defaultDuration**、侧栏没有「动画时长」区块 —— 改时长的实现是搬运末尾
 * 淡出关键帧,对弹窗类动画属于改数据,不如保持 AE 导出原样)。
 * 画面内容:两行文字 + 一条由底板 / 底框 / 虚线 / 蒙版叠出来的 HUD 弹窗 + 一张 91×92 的小图标
 *      (默认 167.png,出场时淡入)。
 * 这套动画现在当作「可换图标的通用弹窗模板」用,所以数据里的两行文字也已经改成占位文案:
 *      ind 4「主标题」(ProjectDTypeCurve-Bold,先淡入)+ ind 3「内容」(ProjectDType-Medium,后淡入)。
 *      ⚠ 这是**手改本地数据**的结果,从 AE 重新导出会把它覆盖回原文案。
 *      图层名 nm 与文字内容是同一个字符串(这份导出的习惯),所以两处一起改,侧栏列表里显示的
 *      就是「内容 / 主标题」而不是原文案。
 *      另外这份数据自带 chars 字形表,里面只烘焙了原文案用到的字;改成「主标题 / 内容」后
 *      chars 盖不住(缺 主/题/内/容),运行时由 dropCharsIfUncovered 自动丢掉字形表、
 *      退回浏览器文本引擎(字体仍是 ProjectDType 系列,肉眼一致)。
 * 两个文字层的文字与颜色都由侧栏「文字图层」列表通用编辑(collectTextLayers 自动发现 ty:5 图层);
 * 图标由侧栏「图标选择」在 animations/animation_7/images/ 的几张图标间切换(见 BATTLEFIELD_ICON_OPTIONS)。
 * 载入时做三件事:
 *  ① 位图资源是相对路径(u:"images/",p:"167.png"),站点产物里没有 images/ 目录,原样渲染必 404。
 *     按**文件基名**把 animations/animation_7/images/*.png 换成本地打包地址(与任务弹窗 / 黑潮爆破同规则)。
 *  ② 防御性丢掉视频图层(ty:9)与「删完之后没有任何图层再引用」的资源:本套导出里没有这两样,
 *     但 AE 工程里隐藏的视频素材照样会被导出,留着就是 DOMLoaded 永不触发的整帧黑屏(成因见 ensureBlastData)。
 *     ①② 两步由公共函数完成(rewriteRelativeImageAssets / stripVideoLayersAndReclaimAssets,见 ensureBlastData 上方)。
 *  ③ 给图标资源写上 pr = BATTLEFIELD_ICON_FIT,让图标「等比完整显示」而不是被裁切(原因见 BATTLEFIELD_ICON_FIT)。
 * 字体与其它动画一致(fName = ProjectDType-Medium / ProjectDTypeCurve-Bold),运行时由 loadEmbeddedFonts
 * 从 animations/animation_1/fonts/ 注册;chars 只烘焙了导出时的那些字,改字后由 dropCharsIfUncovered
 * 自动退回浏览器文本引擎,不会出现「新字消失」。 */
let battlefieldData: any = null;
let battlefieldDataPromise: Promise<void> | null = null;
/* 位图素材的「文件基名 → 打包地址」表:重新导出时 AE 可能把素材归到子目录,只比对完整 p 会漏改 */
const battlefieldImageUrlByBase = new Map<string, string>();
for (const [path, url] of Object.entries(battlefieldImageModules)) {
  const base = path.split('/').pop();
  if (base) battlefieldImageUrlByBase.set(base, url);
}

async function ensureBattlefieldData(onProgress?: (p: number | null) => void): Promise<void> {
  if (battlefieldData) return;
  if (battlefieldDataPromise) {
    if (onProgress) onProgress(null); // 已在加载中:以不确定进度显示
    return battlefieldDataPromise;
  }
  battlefieldDataPromise = (async () => {
    try {
      const [raw] = await fetchJsonBundle([battlefieldDataUrl], onProgress);
      const data = JSON.parse(raw);
      rewriteRelativeImageAssets(data, battlefieldImageUrlByBase); // ①
      stripVideoLayersAndReclaimAssets(data); // ②
      /* ③ 图标资源标记为「等比缩放、完整显示」(见 BATTLEFIELD_ICON_FIT)。
       *    资源自己的 pr 优先于站点级配置(lottie 的 IImageElement 取 assetData.pr),
       *    SVG 与 Canvas 两个渲染器都认它 —— 预览与导出因此一致。 */
      for (const a of data.assets ?? []) if (a?.w && a?.h && a.t !== 'seq') a.pr = BATTLEFIELD_ICON_FIT;
      battlefieldData = data;
    } catch (e) {
      console.error('[大战场弹窗动画数据解析失败]', e);
      setStatus('大战场弹窗动画数据解析失败: ' + (e as Error).message, true);
    }
    // 失败时允许下次重试
    if (!battlefieldData) battlefieldDataPromise = null;
  })();
  return battlefieldDataPromise;
}

/* ---------- 撤离点开启动画(animations/animation_8)----------
 * 数据 = animations/animation_8/animation_data.json(1920×1080 / 60fps / op=197 = 197 帧 ≈ 3.28s;
 * 与两套弹窗动画一样**不配 caps.defaultDuration**,侧栏没有「动画时长」区块,时间轴按 AE 导出原样呈现)。
 * 画面内容:一条居中文字「紧急停堆撤离点已打开」(ProjectDTypeCurve-Bold,白色,第 32~37 帧淡入、
 *      第 118~124 帧淡出)+ 一张 48×48 小图标(83.png,与文字同步淡入淡出)+ 几层浅灰形状
 *      (#cecece / #a3a5a8 的边框与角标,第 20~25 帧淡入)+ 一层整幅黑底(纯色层,29 帧后稳定在 66% 不透明度),
 *      整组由「空 1」空对象带动。形状层之间用轨道遮罩(tt=1/2,遮罩源由 tp 显式指定)做出「扫描/开合」的效果。
 * 可编辑项由通用面板 + 一处专用逻辑提供:
 *      • 文字与文字颜色 —— 侧栏「文字图层」列表(collectTextLayers 自动发现这个 ty:5 图层);
 *      • 画面颜色 —— 「形状图层」列表里每一层的填充/描边取色器(本套可见形状是 #cecece / #a3a5a8 /
 *        #fdfdfd 一族,都不是占位色,所以六个可见形状层都带取色器);
 *        「主题颜色」区块**不会出现** —— 它只跟踪站点约定的两族 HUD 色(#77b0f0 / #78c5f3),
 *        本套是灰白配色,不属于那两族(见 countThemeColors);
 *      • 每层不透明度 —— 各列表项自带的滑块;
 *      • 图标 —— 侧栏「图标选择」在 animations/animation_8/images/ 的几张图标间切换
 *        (见 EVACPOINT_ICON_OPTIONS),也可以上传自定义图标(单图标位形态,没有分段选项卡)。
 * 载入时做三件与其它弹窗类动画相同的事:
 *      ① 位图资源是相对路径(u:"images/",p:"83.png"),按文件基名换成本地打包地址;
 *      ② 防御性丢掉 ty:9 视频图层与「删完之后没人引用」的资源(本套导出里没有,理由见 ensureBlastData);
 *      ③ 给图标资源写上 pr = EVACPOINT_ICON_FIT,让上传的非正方图标「等比完整显示」而不是被裁切。
 * 字体与其它动画共用(fName = ProjectDTypeCurve-Bold,运行时从 animations/animation_1/fonts/ 注册);
 * chars 只烘焙了导出时的那些字,改字后由 dropCharsIfUncovered 自动退回浏览器文本引擎。 */
let evacPointData: any = null;
let evacPointDataPromise: Promise<void> | null = null;
const evacPointImageUrlByBase = new Map<string, string>();
for (const [path, url] of Object.entries(evacPointImageModules)) {
  const base = path.split('/').pop();
  if (base) evacPointImageUrlByBase.set(base, url);
}

async function ensureEvacPointData(onProgress?: (p: number | null) => void): Promise<void> {
  if (evacPointData) return;
  if (evacPointDataPromise) {
    if (onProgress) onProgress(null); // 已在加载中:以不确定进度显示
    return evacPointDataPromise;
  }
  evacPointDataPromise = (async () => {
    try {
      const [raw] = await fetchJsonBundle([evacPointDataUrl], onProgress);
      const data = JSON.parse(raw);
      rewriteRelativeImageAssets(data, evacPointImageUrlByBase); // ①
      stripVideoLayersAndReclaimAssets(data); // ②
      /* ③ 图标资源标记为「等比缩放、完整显示」(见 EVACPOINT_ICON_FIT):
       *    内置的八张 48×48 图标与画框同尺寸,slice 与 meet 结果一致(默认画面不变);
       *    但上传的任意长宽比自定义图标在默认 slice 下会被裁掉一条边,这里统一兜住。 */
      for (const a of data.assets ?? []) if (a?.w && a?.h && a.t !== 'seq') a.pr = EVACPOINT_ICON_FIT;
      evacPointData = data;
    } catch (e) {
      console.error('[撤离点开启动画数据解析失败]', e);
      setStatus('撤离点开启动画数据解析失败: ' + (e as Error).message, true);
    }
    // 失败时允许下次重试
    if (!evacPointData) evacPointDataPromise = null;
  })();
  return evacPointDataPromise;
}

/* ---------- 首领入侵/曼德尔砖标题动画(animations/animation_9)----------
 * 数据 = animations/animation_9/animation_data.json(1920×1080 / 60fps / op=188 = 188 帧 ≈ 3.13s;
 * 与其它弹窗 / 标题类动画一样**不配 caps.defaultDuration**,侧栏没有「动画时长」区块,时间轴按 AE 导出原样呈现)。
 * 画面内容:一张 283×425 的德穆兰立绘(资产 image_0,第 34~49 帧淡入并伴随 34~53 帧的缩放、
 *      第 152~166 帧淡出)+ 一条白色标题文字「安全总监莅临」(ProjectDTypeCurve-Bold 86.8px,
 *      第 37~47 帧淡入、第 152~166 帧淡出)+ 一组红白 HUD 形状层(#ff3d3b / #ff0000 / #ffffff 的边框、
 *      虚线、扫描条与两条预合成)+「空 4」与三个 NULL CONTROL 空对象分层带动整组;
 *      形状层之间用 alpha 遮罩(tt=1/2)做开合/扫光(两份预合成里那份纯蓝 #0c00ff 的形状就是遮罩源,只提供几何、不上屏)。
 *      ⚠ 立绘德穆兰.png 本身是一张**纯黑剪影**(实测 6 万个不透明像素全是 #000000,只有 alpha 出形),
 *      所以调色必须"整片上色"而不是"保留亮度换色相"(见 isBlackSilhouette / colorizeImageData)。
 * 可编辑项由通用面板 + 两处专用逻辑提供:
 *      • 文字与文字颜色 —— 侧栏「文字图层」列表(collectTextLayers 自动发现这个 ty:5 图层);
 *      • 画面颜色 / 每层不透明度 —— 「形状图层」列表里各层的填充/描边取色器与滑块;列表只列顶层的 17 层:
 *        comp_0 / comp_1 预合成内部的 5 层与顶层纯黑垫片「形状图层 25」由 isEditorHiddenLayer 只从
 *        **编辑区**隐藏(画面照常渲染,导出也不受影响);
 *      • 立绘 —— 「图标选择」在 animations/animation_9/images/ 的可换图间切换(MANDELBRICK_ICON_OPTIONS),
 *        也可以上传自定义图片(单图标位形态,没有分段选项卡);「图片图层」里给立绘调色(纯黑剪影整片上色)与调不透明度。
 * 载入时做四件与其它弹窗类动画相近的事:
 *      ① 位图资源是相对路径(u:"images/",p:"德穆兰.png"),按文件基名换成本地打包地址;
 *      ② 防御性丢掉 ty:9 视频图层与「删完之后没人引用」的资源(本套导出里没有,理由见 ensureBlastData);
 *      ③ 把立绘图层提到 layers 队首(最上层):AE 里它夹在 HUD 形状层中间,标题条 / 扫描线会盖住它;
 *      ④ 给立绘资源写上 pr = MANDELBRICK_ICON_FIT,让上传的非正方自定义图「等比完整显示」而不是被裁切。
 * 字体与其它动画共用(fName = ProjectDTypeCurve-Bold,运行时从 animations/animation_1/fonts/ 注册);
 * chars 只烘焙了「安全总监莅临」六个字,改字后由 dropCharsIfUncovered 自动退回浏览器文本引擎。 */
let mandelBrickData: any = null;
let mandelBrickDataPromise: Promise<void> | null = null;
const mandelBrickImageUrlByBase = new Map<string, string>();
for (const [path, url] of Object.entries(mandelBrickImageModules)) {
  const base = path.split('/').pop();
  if (base) mandelBrickImageUrlByBase.set(base, url);
}

async function ensureMandelBrickData(onProgress?: (p: number | null) => void): Promise<void> {
  if (mandelBrickData) return;
  if (mandelBrickDataPromise) {
    if (onProgress) onProgress(null); // 已在加载中:以不确定进度显示
    return mandelBrickDataPromise;
  }
  mandelBrickDataPromise = (async () => {
    try {
      // 音效与数据包并行预取(不放到启动预载里:只有切到本动画才需要)
      void audioFactory(mandelBrickAudioUrl);
      const [raw] = await fetchJsonBundle([mandelBrickDataUrl], onProgress);
      const data = JSON.parse(raw);
      rewriteRelativeImageAssets(data, mandelBrickImageUrlByBase); // ①
      stripVideoLayersAndReclaimAssets(data); // ②
      /* ③ 立绘图层提到最上层:lottie 的渲染顺序 = layers 数组顺序(第 0 项最上层;
       *    SVG 侧是插到容器最前、Canvas 侧是最后绘制),数组位置不影响 parent 变换与遮罩配对
       *    (本套的 tt 图层都带显式 tp)。改的是内存里的这份数据,数据文件保持 AE 导出原样 ——
       *    重新导出也不会把「图标在最上层」这条改动弄丢。 */
      const iconLayer = (data.layers ?? []).find((l: any) => l?.ty === 2 && !isSeqLayer(l) && typeof l.refId === 'string') ?? null;
      if (iconLayer) data.layers = [iconLayer, ...data.layers.filter((l: any) => l !== iconLayer)];
      /* ④ 立绘资源标记为「等比缩放、完整显示」(见 MANDELBRICK_ICON_FIT):
       *    默认立绘与资源声明的画框(283×425)一致,slice 与 meet 结果相同(默认画面不变);
       *    上传的任意长宽比自定义图在默认 slice 下会被裁掉一条边,这里统一兜住。 */
      for (const a of data.assets ?? []) if (a?.w && a?.h && a.t !== 'seq') a.pr = MANDELBRICK_ICON_FIT;
      /* ⑤ 音效资源(audio_0)指向打包的 WAV 文件:JSON 里写的是素材目录下的相对文件名,
       *    站点产物里没有那个目录,不换地址预览会静音、导出也找不到音轨。
       *    e:1 让 lottie 把 p 当完整地址(不做 u/p 拼接),与其它注入资源一致;
       *    音频层(ty:6)的音量在数据里已是满音量 [100],运行时再按 AUDIO_VOLUME 调低。 */
      data.assets = data.assets ?? [];
      const audioAsset = data.assets.find((a: any) => a?.id === 'audio_0');
      if (audioAsset) {
        audioAsset.p = mandelBrickAudioUrl;
        audioAsset.u = '';
        audioAsset.e = 1;
        audioAsset.t = 2;
      } else {
        data.assets.push({ id: 'audio_0', p: mandelBrickAudioUrl, u: '', e: 1, t: 2 });
      }
      mandelBrickData = data;
    } catch (e) {
      console.error('[首领入侵/曼德尔砖标题动画数据解析失败]', e);
      setStatus('首领入侵/曼德尔砖标题动画数据解析失败: ' + (e as Error).message, true);
    }
    // 失败时允许下次重试
    if (!mandelBrickData) mandelBrickDataPromise = null;
  })();
  return mandelBrickDataPromise;
}

/* ---------- 物品搜索动画(animations/animation_10)----------
 * 数据 = animations/animation_10/animation_data1_1.json(1920×1080 / 60fps / op=237 = 237 帧 ≈ 3.95s;
 * 与其它弹窗类动画一样**不配 caps.defaultDuration**,侧栏没有「动画时长」区块,时间轴按 AE 导出原样呈现)。
 * 画面内容(自下而上):
 *      · 整幅斜条纹黑底 —— comp_0 里的 image_0(1920×1080 单图);
 *      · 195 帧「放大镜」逐帧序列 —— 顶层引用的 sequence_0 预合成(内部 195 条单帧 imgSeq_* 图层,
 *        ip/op 依次 0-1-2…194,天然就是一本翻页书,lottie 原生支持,不需要额外的序列驱动补丁);
 *      · 物品颜色叠加 —— comp_2 里的三条形状层(色块 / 辉光 / 发光),用 alpha 遮罩切出物品轮廓;
 *      · 物品图标 + 物品名文字 —— comp_1 里的 image_1(286×300)与一行「非洲之心」(ProjectDType-Medium);
 *      · 底层框框 —— 顶层的渐变底条(白描边是占位色,侧栏按占位色规则隐藏,见 hideShapeStroke)。
 * 可编辑项全部由通用面板自动发现,没有为本套动画新写遍历逻辑:
 *      • 文字与文字颜色 —— 「文字图层」列表(walkEditableLayers 会走预合成 comp_1,图层名带「comp_1 › 」前缀);
 *      • 形状颜色 / 每层不透明度 —— 「形状图层」列表(comp_2 的三条颜色层与顶层底条都在里面);
 *      • 物品图标 —— 「图标选择」(单图标位形态,没有分段选项卡),候选 = 素材目录里的单图
 *        (195 张序列帧按文件名里的帧号段排除,见文件下方 itemSearchIconOptions 的拼装)。
 * 载入时做三件事:
 *      ① 位图资源是相对路径(u:"images/",p:"________00000000.png" 等),按文件基名换成本地打包地址;
 *      ② 防御性丢掉 ty:9 视频图层与「删完之后没人引用」的资源(本套导出里没有视频层;数据里那三份数值 id
 *         的重复预合成会因此一起被回收 —— 它们和 comp_0/comp_1/comp_2 是同一批图层,留着只会多建三份);
 *      ③ 给位图资源写上 pr = ITEMSEARCH_ICON_FIT,让上传的非正方图标「等比完整显示」而不是被裁切。
 * 字体与其它动画共用(fName = ProjectDType-Medium,运行时从 animations/animation_1/fonts/ 注册);
 * chars 只烘焙了「非洲之心」四个字,改字后由 dropCharsIfUncovered 自动退回浏览器文本引擎。 */
let itemSearchData: any = null;
let itemSearchDataPromise: Promise<void> | null = null;
/* 图标位(可换图)的资源 id:载入时认一次就固定下来 —— 它是 comp_1 里那条唯一与画布不同尺寸的位图。
 * 换图标(applyIconUrlToScope)与判「有没有图标位」(iconLayerOf)都靠它,不必每次重新遍历整棵树。 */
let itemSearchIconRefId = '';
/* 「图标选择」的候选与默认项:载入成功后才算(要先知道哪张是图标、哪张是整幅背景)。 */
let itemSearchIconOptions: { name: string; url: string }[] = [];
let itemSearchIconDefaultName = '';
let iconItemSearchName = ''; // 物品搜索动画当前选用的图标

/* 素材目录里 195 张序列帧的文件名都带 `00000-00194` 这段帧号;按它把「单图」和「序列帧」分开,
 * 不写死具体文件名 —— 重新导出后帧数变了,只要 AE 仍按同一命名规则导出就照样分得开。 */
const ITEMSEARCH_SEQ_FRAME_RE = /00000-\d{5}/;

/* 在**改写资源地址之前**认一遍数据里的两类位图资源(此时的 p 还是原始文件名,改写后就成哈希地址了):
 *   · 图标 —— 非序列位图里尺寸与画布不同的那条(comp_1 的 286×300);
 *   · 整幅背景 —— 非序列位图里尺寸与画布相同的那条(comp_0 的 1920×1080)。
 * 两类的判据都是「资源声明的画框 vs 画布」,AE 重新导出换了文件名也不影响。 */
function itemSearchAssetRolesOf(data: any): { iconRefId: string; iconBase: string; bgBase: string } {
  let iconRefId = '';
  let iconBase = '';
  let bgBase = '';
  walkEditableLayers(data, (l) => {
    if (l?.ty !== 2 || isSeqLayer(l) || typeof l.refId !== 'string') return;
    const asset = (data.assets ?? []).find((a: any) => String(a.id) === l.refId);
    if (!asset || typeof asset.p !== 'string') return;
    /* 逐帧序列那 195 张不参与「图标 / 背景」的角色判定:它们与画布同尺寸,不排掉就会被当成整幅背景
     * (walkEditableLayers 会先走到 sequence_0 里的第一条 imgSeq 图层),真正的斜条纹黑底就漏了。 */
    if (asset.t === 'seq' || String(asset.id).startsWith('imgSeq_')) return;
    const base = asset.p.split(/[\/\\]/).pop() ?? '';
    if (!base) return;
    if (asset.w === data.w && asset.h === data.h) {
      if (!bgBase) bgBase = base;
      return;
    }
    if (!iconRefId) {
      iconRefId = l.refId;
      iconBase = base;
    }
  });
  return { iconRefId, iconBase, bgBase };
}

async function ensureItemSearchData(onProgress?: (p: number | null) => void): Promise<void> {
  if (itemSearchData) return;
  if (itemSearchDataPromise) {
    if (onProgress) onProgress(null); // 已在加载中:以不确定进度显示
    return itemSearchDataPromise;
  }
  itemSearchDataPromise = (async () => {
    try {
      const [raw] = await fetchJsonBundle([itemSearchDataUrl], onProgress);
      const data = JSON.parse(raw);
      /* ① 先认图标 / 背景(要用原始文件名),再改写资源地址 */
      const roles = itemSearchAssetRolesOf(data);
      itemSearchIconRefId = roles.iconRefId;
      const urlByBase = new Map<string, string>();
      for (const [path, url] of Object.entries(itemSearchImageModules)) {
        const base = path.split('/').pop();
        if (base) urlByBase.set(base, url);
      }
      rewriteRelativeImageAssets(data, urlByBase);
      stripVideoLayersAndReclaimAssets(data); // ②
      /* ③ 位图资源标记为「等比缩放、完整显示」(见 ITEMSEARCH_ICON_FIT):
       *    内置图标与资源声明的画框(286×300)一致,slice 与 meet 结果相同(默认画面不变);
       *    上传的任意长宽比自定义图在默认 slice 下会被裁掉一条边,这里统一兜住。 */
      for (const a of data.assets ?? []) if (a?.w && a?.h && a.t !== 'seq') a.pr = ITEMSEARCH_ICON_FIT;
      itemSearchData = data;
      /* 「图标选择」候选 = 素材目录里的**单图**(排掉 195 张序列帧与整幅背景);目录里只有一张图标时
       * 列表就只有它一项,不会出现一堆帧。复用的就是上面那个 glob,往目录里丢新 PNG 重启后会自动出现。 */
      itemSearchIconOptions = Object.entries(itemSearchImageModules)
        .map(([path, url]) => ({ name: path.split('/').pop() ?? '', url }))
        .filter((o) => o.name && !ITEMSEARCH_SEQ_FRAME_RE.test(o.name) && o.name !== roles.bgBase)
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      /* 默认项必须正好是数据里已经引用的那张图标:applyIconsToData() 一进这套动画就会把资源地址
       * 写成「当前选中的图标」,默认项若不对,光是切进来就会凭空改掉画面。 */
      itemSearchIconDefaultName =
        itemSearchIconOptions.find((o) => o.name === roles.iconBase)?.name ??
        itemSearchIconOptions[0]?.name ??
        '';
      if (!iconItemSearchName) iconItemSearchName = itemSearchIconDefaultName;
    } catch (e) {
      console.error('[物品搜索动画数据解析失败]', e);
      setStatus('物品搜索动画数据解析失败: ' + (e as Error).message, true);
    }
    // 失败时允许下次重试
    if (!itemSearchData) itemSearchDataPromise = null;
  })();
  return itemSearchDataPromise;
}

/* 递归偏移对象中所有动画属性({a:1, k:[{t,...}]})的关键帧时刻 t */
/* 说明：只平移动画属性（{a:1}）里关键帧的 t（帧号，60fps 下一帧 = 1）；数组直接递归；
 * 遇到 a===1 的 k 数组后不再向下递归，避免把关键帧的 s/e 值当成嵌套属性处理；
 * delta 与图层 ip/op/st 同一单位（合成帧），两者必须一起平移，否则图层区间与动画内容错位。 */
function offsetKeyframes(obj: any, delta: number) {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    for (const x of obj) offsetKeyframes(x, delta);
    return;
  }
  if (obj.a === 1 && Array.isArray(obj.k)) {
    for (const kf of obj.k) if (kf && typeof kf.t === 'number') kf.t += delta;
  }
  for (const key of Object.keys(obj)) {
    if (key === 'k' && obj.a === 1) continue;
    offsetKeyframes(obj[key], delta);
  }
}

/* 第二段数据:重新编号 ind(+100)并更新 parent 引用、重命名资源(id+_n)并更新
 * refId、图层 ip/op/st 与全部关键帧整体平移 baseOp 帧。 */
/* 第二段与第一段共用一条时间线，合并前必须做四件事：
 *   ① 图层 ind 与 parent 引用整体 +100（全文件以「ind ≥ 100 即第二段」为约定，见 isMergedNext）；
 *   ② 资源 id 加 _n 后缀并同步改写 refId，避免与第一段同名资源互相覆盖、引用错图；
 *   ③ 图层 ip/op/st 与全部关键帧整体平移 baseOp 帧（baseOp = 第一段的 op），使第二段紧随其后；
 *   ④ 修掉 AE 导出遗留的路径手柄 / 轨道蒙版 / 底框填充等与第一段不一致的地方（见下）。
 * 入参 next 先被深拷贝，函数不会改动调用方的数据。 */
function prepareNextData(next: any, baseOp: number): any {
  const d = JSON.parse(JSON.stringify(next));
  const renumber = (layers: any[]) => {
    for (const l of layers ?? []) {
      l.ind += 100;
      if (typeof l.parent === 'number') l.parent += 100;
      if (Array.isArray(l.layers)) renumber(l.layers);
    }
  };
  renumber(d.layers);
  // 第二段的「光.png」「百叶窗2.png」是 tt:1 轨道蒙版目标(装饰效果),蒙版源分别为
  // 「形状图层 4」(td=1)与「底框」(td=1)。lottie 的 matte 配对默认取数组顺序中前一个
  // 图层作蒙版源,这两个图层的蒙版源并不紧邻,直接保留会配对失败被完整平铺显示
  // (百叶窗2 铺满金色斜纹、光.png 盖出光带)。这里保留图层,并用 tp 字段显式指定
  // 蒙版源(合并后 ind),使轨道蒙版正确生效:
  //   光.png → tp=101(形状图层 4)
  //   百叶窗2.png → tp=109(底框)
  // (此前曾整层移除这两层,导致二次扫描缺少百叶窗纹理;tp 方案已实测渲染正常。)
  for (const l of d.layers ?? []) {
    if (l.nm === '光.png') l.tp = 101;
    else if (l.nm === '百叶窗2.png') l.tp = 109;
  }
  // 优先复用新导出文件自带的可见底框副本(如“底框 可见”),它已含金色竖条,仅统一黑矩形
  // 不透明度为 55%(与第一段一致);旧文件没有可见副本时才自行注入(不改动源 JSON)。
  const existingVis = (d.layers ?? []).find(
    (l: any) => l.ind >= 100 && !l.td && /底框/.test(l.nm ?? '') && /可见/.test(l.nm ?? '')
  );
  // 统一第二段「底框 可见」为纯黑填充 #000000 + 黑矩形不透明度 55%(与第一段一致)。
  // 注意:第二段 AE 导出时竖条(形状 3/形状 2)的填充是绿色 [0.31,1,0.18](第一段为黑色),
  // 侧栏形状图层显示的是第一个填充(绿色),因此必须把所有形状组的填充统一为黑色,
  // 侧栏才会显示 #000000,渲染也与第一段一致(金/红描边 + 黑填充)。
  /* 只改两处：矩形形状组的 tr.o 固定为 55%（整体重建为静态值 a:0，消除可能的关键帧），
   * 以及所有形状组的填充 fl.c 统一为纯黑不透明（[0,0,0,1]，分量是 0..1 不是 0..255）。
   * 金色/红色描边保持原样不动。 */
  const normalizeDikuangRect = (layer: any) => {
    for (const g of layer?.shapes ?? []) {
      if (!g || g.ty !== 'gr' || !Array.isArray(g.it)) continue;
      const isRect = /矩形/.test(String(g.nm ?? ''));
      const tr = g.it.find((c: any) => c && c.ty === 'tr');
      if (tr && tr.o && isRect) tr.o = { a: 0, k: 55, ix: tr.o.ix };
      const fl = g.it.find((c: any) => c && c.ty === 'fl');
      if (fl) fl.c = { a: 0, k: [0, 0, 0, 1], ix: (fl.c && fl.c.ix) || 4 };
    }
  };
  if (existingVis) {
    normalizeDikuangRect(existingVis);
  } else {
    const src = (d.layers ?? []).find((l: any) => l.nm === '底框' && l.td === 1);
    if (src) {
      const vis = JSON.parse(JSON.stringify(src));
      vis.nm = '底框(可见)';
      // ind 取 900001：远离第一段（<100）与第二段（1xx）的号段，不会与任何真实图层撞号
      vis.ind = 900001;
      delete vis.td;
      normalizeDikuangRect(vis);
      d.layers.push(vis);
    }
  }
  /* 路径手柄绝对化(lottie completeData 的复刻):
   * Bodymovin 导出的形状路径手柄是相对值(如 [0,0] = 无手柄),lottie 加载时通过
   * convertPathsToAbsoluteValues 就地转换为绝对坐标(顶点 + 手柄)。但二次扫描数据
   * 从未被 lottie 单独处理过,而 mergeNextInto 深拷贝了已加载(带 __complete 标记)
   * 的主动画数据,合并数据再加载时 lottie 因 __complete 守卫跳过该转换,第二段路径的
   * 相对手柄 (0,0) 会被 buildShapeString 直接当作绝对控制点写入 SVG/Canvas,导致竖条
   * 等形状向形状原点(合成下方中心)弯曲成弧线。这里对第二段所有形状路径执行同样的
   * 转换,保证与第一段渲染一致。 */
  const convertPathKeys = (k: any) => {
    if (!k) return;
    if (Array.isArray(k)) {
      for (const kf of k) {
        if (kf && Array.isArray(kf.s)) for (const s of kf.s) convertPathKeys(s);
        if (kf && Array.isArray(kf.e)) for (const e of kf.e) convertPathKeys(e);
      }
      return;
    }
    if (Array.isArray(k.i) && Array.isArray(k.o) && Array.isArray(k.v)) {
      const len = Math.min(k.i.length, k.o.length, k.v.length);
      for (let j = 0; j < len; j += 1) {
        if (!k.i[j] || !k.o[j] || !k.v[j]) continue;
        k.i[j][0] += k.v[j][0];
        k.i[j][1] += k.v[j][1];
        k.o[j][0] += k.v[j][0];
        k.o[j][1] += k.v[j][1];
      }
    }
  };
  const convertShapesToAbsolute = (items: any[]) => {
    for (const it of items ?? []) {
      if (it.ty === 'sh' && it.ks) {
        convertPathKeys(it.ks.k);
      } else if (it.ty === 'gr' && Array.isArray(it.it)) {
        convertShapesToAbsolute(it.it);
      }
    }
  };
  for (const l of d.layers ?? []) {
    if (l.ty === 4 && Array.isArray(l.shapes)) convertShapesToAbsolute(l.shapes);
  }
  /* 资源 id 统一加 _n 后缀并建立「旧 → 新」映射，随后按映射改写所有 refId（含预合成内的嵌套
   * 图层）：两段数据出自同一套 AE 工程，资源 id 极可能重名，不区分会让第二段引用到第一段的图。 */
  const idMap = new Map<string, string>();
  for (const a of d.assets ?? []) {
    const newId = a.id + '_n';
    idMap.set(a.id, newId);
    a.id = newId;
  }
  const updateRefs = (layers: any[]) => {
    for (const l of layers ?? []) {
      if (l.refId && idMap.has(l.refId)) l.refId = idMap.get(l.refId)!;
      if (Array.isArray(l.layers)) updateRefs(l.layers);
    }
  };
  updateRefs(d.layers);
  /* 图层时间整体平移：ip（入点）/ op（出点）/ st（起始时刻）三个时间字段与全部关键帧时刻
   * 必须一起平移，否则图层的显示区间与它自己的动画会对不上。 */
  const offsetLayers = (layers: any[]) => {
    for (const l of layers ?? []) {
      l.ip += baseOp;
      l.op += baseOp;
      l.st += baseOp;
      offsetKeyframes(l, baseOp);
      // 文字图层:偏移 t.d.k 文字关键帧时刻(不在 {a:1,k:[...]} 结构内)
      const tdk = l?.t?.d?.k;
      if (Array.isArray(tdk)) for (const kf of tdk) if (kf && typeof kf.t === 'number') kf.t += baseOp;
      if (Array.isArray(l.layers)) offsetLayers(l.layers);
    }
  };
  offsetLayers(d.layers);
  d.ip += baseOp;
  d.op += baseOp;
  return d;
}

/* 是否已把第二段并进主数据：prepareNextData 给第二段图层统一 +100，因此出现 ind ≥ 100
 * 即视为已合并（整个文件都用这个约定区分两段）。 */
function isMergedNext(data: any): boolean {
  return Array.isArray(data?.layers) && data.layers.some((l: any) => l.ind >= 100);
}

/* 把第二段并入主数据(深拷贝,保留第一段编辑状态) */
/* 合并要点：主数据深拷贝，保留用户在第一段上的编辑状态；图层与资源直接首尾拼接；
 * 字体表按 fFamily/fName 去重合并，避免同名字体重复登记（lottie 按字体名查找，重复无益）。
 * 时长：op = 第一段 op + 第二段 op，并把第一段原 op 存进 __mainOp、第二段时长存进 __nextOp，
 * 供「取消二次扫描」还原主数据与时长显示使用。 */
function mergeNextInto(main: any): any {
  const d = JSON.parse(JSON.stringify(main));
  const next = prepareNextData(animation2NextData, d.op);
  // 二次扫描段图标:prepareNextData 把第二段的 image_0 重命名为 image_0_n,并按用户为
  // 二次扫描单独选定的图标覆盖它的图片资源(未单独指定时即「跟随位置暴露」当前值),
  // 保证每次开启二次扫描都是用户要的图标,而不是 JSON 内置的那张 PNG。
  const nextIconUrl = effectiveIconUrl('next');
  if (nextIconUrl) {
    const nextIconAsset = (next.assets ?? []).find((a: any) => a.id === 'image_0_n');
    if (nextIconAsset) {
      nextIconAsset.p = nextIconUrl;
      nextIconAsset.u = '';
      nextIconAsset.e = 1;
    }
  }
  d.layers = [...d.layers, ...next.layers];
  d.assets = [...d.assets, ...next.assets];
  const fonts = d.fonts?.list ?? [];
  const famSet = new Set(fonts.map((f: any) => f.fFamily || f.fName));
  for (const f of next.fonts?.list ?? []) {
    const fam = f.fFamily || f.fName;
    if (!famSet.has(fam)) {
      fonts.push(f);
      famSet.add(fam);
    }
  }
  d.fonts = d.fonts ?? { list: fonts };
  d.__mainOp = d.op;
  d.op = d.op + next.op;
  d.__nextOp = next.op;
  return d;
}

/* 从合并数据提取主数据(移除第二段图层/资源,恢复 op) */
function extractMainFrom(data: any): any {
  const d = JSON.parse(JSON.stringify(data));
  d.layers = d.layers.filter((l: any) => l.ind < 100);
  d.assets = d.assets.filter((a: any) => !String(a.id).endsWith('_n'));
  d.op = d.__mainOp ?? d.op;
  delete d.__mainOp;
  delete d.__nextOp;
  return d;
}

/* 平移第二段所有图层(第一段时长变化时保持两段紧接) */
function offsetSecondSegment(data: any, delta: number) {
  const walk = (layers: any[]) => {
    for (const l of layers ?? []) {
      if (l.ind >= 100) {
        l.ip += delta;
        l.op += delta;
        l.st += delta;
        offsetKeyframes(l, delta);
        // 文字内容关键帧的时刻不在 {a:1,k:[...]} 结构里（t.d.k 直接就是数组），offsetKeyframes 覆盖不到
        const tdk = l?.t?.d?.k;
        if (Array.isArray(tdk)) for (const kf of tdk) if (kf && typeof kf.t === 'number') kf.t += delta;
      }
      if (Array.isArray(l.layers)) walk(l.layers);
    }
  };
  walk(data.layers);
}

/* 侧栏错峰落位动效的触发(见 style.css 的 .side-panel.is-swapped)。
 * 放在这里而不是 switchAnimation 里:只要"当前动画换了"就该播一次,
 * 调用点可能有多个(快捷键、画廊、兼容 select),收在一处不易漏。 */
let sidePanelPulseTimer: number | undefined;
function pulseSidePanel(): void {
  const panel = document.querySelector('.side-panel');
  if (!(panel instanceof HTMLElement)) return;
  panel.classList.remove('is-swapped');
  void panel.offsetWidth;
  panel.classList.add('is-swapped');
  window.clearTimeout(sidePanelPulseTimer);
  sidePanelPulseTimer = window.setTimeout(() => panel.classList.remove('is-swapped'), 400);
}

/* ---------- 侧栏区块跳转(吸顶) ----------
 * 为什么要有它:撤离动画的侧栏内容高约 5900px、共 10 个区块,而「弹窗图层 · 显示弹窗」在
 * 5217px 处 —— 用户找不到那个开关,不是因为控件不在,而是它埋在 13 个文字图层(1988px)
 * 与 22 个形状图层(2609px)之后。这一行把任意区块变成一次选择,并且用它的当前值
 * 回答"我正在看哪一段"(滚动时自动跟随,用的是 IntersectionObserver,不是 scroll 监听)。
 *
 * 选项按"当前动画**实际显示**的区块"生成(区块显隐由 caps 决定),所以不会列出点了没反应的
 * 区块 —— 与规范「宁可少一个控件,也不给一个点了没反应的控件」一致。只剩一个区块时整条收起,
 * 并把标题的吸顶偏移还原到 0(见 style.css 的 --side-nav-h)。 */
let sideNavTargets: HTMLElement[] = [];
let sideNavSpy: IntersectionObserver | undefined;
let sideNavFlashTimer: number | undefined;
/* 侧栏顶部「一键重置」那一行的实测高度。它是吸顶的,跳转条与区块标题都要让开它;
 * main.ts 末尾的 syncSideHeadHeight 会把同一个值写进 --side-head-h 供 CSS 用,
 * 这里给 JS 侧(滚动跟随 / 跳转落点)一个读数入口 —— 两处必须是同一个来源,不能各写一份。 */
function sideHeadHeight(): number {
  const el = document.getElementById('sideHead');
  if (!el) return 0;
  const h = el.getBoundingClientRect().height;
  return Number.isFinite(h) && h > 0 ? h : 0;
}

/* 区块名取"第一个有内容的直接文本子节点":标题里的计数写在 <span> 里
 * (「文字图层 <span>· 13 个 · 可编辑</span>」),直接读 textContent 会把计数也带进去。
 * 预设区块更特殊 —— 整个标题是一个按钮,所以退回 .preset-title。 */
function sectionLabel(h3: HTMLElement): string {
  for (const n of Array.from(h3.childNodes)) {
    if (n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim()) return (n.textContent ?? '').trim();
  }
  const title = h3.querySelector('.preset-title');
  if (title?.textContent?.trim()) return title.textContent.trim();
  return h3.textContent.trim().split('·')[0].trim();
}

/* 重建选项。两个调用点都是必要的:
 *   switchAnimation —— 面板一切换,跳转条立刻反映新区块(不等数据);
 *   onAnimReady     —— 此时侧栏列表已经按真实数据画完(#imageSection / #iconSection /
 *                      #themeSection 的显隐是渲染列表时才写的),这一遍才是权威的。 */
function renderSideNav(): void {
  if (!sidePanelEl || !sideNav || !sideNavSelect) return;
  const heads = Array.from(sidePanelEl.querySelectorAll<HTMLElement>('h3')).filter((h) => {
    if (h.closest('[hidden]')) return false;
    return getComputedStyle(h).display !== 'none';
  });
  sideNavTargets = heads;
  const show = heads.length >= 2;
  sideNav.hidden = !show;
  sidePanelEl.classList.toggle('has-nav', show);
  if (!show) { sideNavSelect.innerHTML = ''; return; }
  sideNavSelect.innerHTML = heads
    .map((h, i) => '<option value="' + i + '">' + esc(sectionLabel(h)) + '</option>')
    .join('');
  sideNavSelect.value = '0';
  syncSideNavOnScroll();
  updateSideNavSteps();
}

/* 滚动跟随。用 IntersectionObserver 当触发源(规范:不监听 scroll),但**当前区块由矩形算**,
 * 不靠 entries 的顺序 —— 标题本身是 sticky,滚过去之后前面每一节的标题都会停在同一条线上,
 * 同一批 entries 里会有好几个 isIntersecting,取谁取决于回调顺序(实测会停在"形状图层"
 * 这种中间项上)。正确的语义是:最后一个"已经到达吸顶线"的标题就是当前区块。 */
function syncSideNavOnScroll(): void {
  sideNavSpy?.disconnect();
  if (!sidePanelEl || !sideNavTargets.length || typeof IntersectionObserver === 'undefined') return;
  const update = () => {
    if (!sidePanelEl) return;
    /* 吸顶线 = 面板顶 + 顶部「一键重置」行 + 跳转条。少了第一项,当前区块会早报一节
     * (标题其实还压在重置行底下没露出来)。 */
    const headH = sideHeadHeight();
    const line = sidePanelEl.getBoundingClientRect().top + headH + (sideNav && !sideNav.hidden ? sideNav.getBoundingClientRect().height : 0);
    let current = 0;
    sideNavTargets.forEach((h, i) => { if (h.getBoundingClientRect().top <= line + 2) current = i; });
    /* 到底了就直接认最后一节:最后一节的剩余内容往往比视口矮(撤离动画的「弹窗图层」只有
     * 715px、视口 918px),它**永远到不了吸顶线**,不特判的话用户刚选中的那一节会被跟随逻辑
     * 立刻改回上一节(实测:选「弹窗图层」后读数跳回「图片图层」,看起来像点了没反应)。 */
    const maxScroll = sidePanelEl.scrollHeight - sidePanelEl.clientHeight;
    if (maxScroll > 0 && sidePanelEl.scrollTop >= maxScroll - 2) current = sideNavTargets.length - 1;
    const next = String(current);
    if (sideNavSelect.value !== next) { sideNavSelect.value = next; updateSideNavSteps(); }
  };
  sideNavSpy = new IntersectionObserver(update, { root: sidePanelEl, rootMargin: '0px 0px -86% 0px', threshold: 0 });
  for (const h of sideNavTargets) sideNavSpy.observe(h);
  update();
}

/* 跳转条两侧的步进按钮(上一节 / 下一节)。与下拉共用同一条跳转逻辑:
 * 下拉负责"任意一节一步到",按钮负责"相邻一节少一步"。
 * 首尾两端禁用,不隐藏 —— 按钮位置保持稳定,用户不会因为"少了一枚"而重新找。 */
const sideNavPrev = document.getElementById('sideNavPrev') as HTMLButtonElement | null;
const sideNavNext = document.getElementById('sideNavNext') as HTMLButtonElement | null;

function updateSideNavSteps(): void {
  const i = Number(sideNavSelect?.value) || 0;
  const last = Math.max(0, sideNavTargets.length - 1);
  /* 现查而不是引用上面的 const:renderSideNav 可能在模块体还没执行到那两行时
   * 就被 onAnimReady 调到(首屏数据极快时),引用 const 会踩 TDZ。 */
  const prev = document.getElementById('sideNavPrev') as HTMLButtonElement | null;
  const next = document.getElementById('sideNavNext') as HTMLButtonElement | null;
  if (prev) prev.disabled = i <= 0;
  if (next) next.disabled = i >= last;
}

function jumpToSection(index: number): void {
  const target = sideNavTargets[index];
  if (!target || !sidePanelEl) return;
  /* 目标位置 = 标题相对面板顶部的偏移,再减掉吸顶条自己的高度 —— 不减就会被它盖住 */
  /* 落点要让开"顶部重置行 + 跳转条"两层,否则跳过去标题正好藏在吸顶行后面 */
  const navH = sideNav && !sideNav.hidden ? sideNav.getBoundingClientRect().height : 0;
  const delta = target.getBoundingClientRect().top - sidePanelEl.getBoundingClientRect().top - sideHeadHeight() - navH;
  /* 瞬间移动而不是平滑滚动:跨度可能到 5000px,平滑滚要等一秒多,而这一行的价值是"立刻到"。
   * 落点由下面 700ms 的底色反馈交代(减少动效时它自然不播)。 */
  sidePanelEl.scrollTop += delta - 1;
  if (sideNavSelect) sideNavSelect.value = String(index);
  updateSideNavSteps();
  target.classList.remove('is-nav-target');
  void target.offsetWidth;
  target.classList.add('is-nav-target');
  window.clearTimeout(sideNavFlashTimer);
  sideNavFlashTimer = window.setTimeout(() => target.classList.remove('is-nav-target'), 720);
}

if (sideNavSelect) {
  sideNavSelect.addEventListener('change', () => jumpToSection(Number(sideNavSelect.value)));
}
if (sideNavPrev) {
  sideNavPrev.addEventListener('click', () => jumpToSection(Math.max(0, (Number(sideNavSelect.value) || 0) - 1)));
}
if (sideNavNext) {
  sideNavNext.addEventListener('click', () => {
    const last = Math.max(0, sideNavTargets.length - 1);
    jumpToSection(Math.min(last, (Number(sideNavSelect.value) || 0) + 1));
  });
}

/* 预览舞台的"落定"提示(见 style.css 的 6.3):扫描线自上而下走一遍 + 画布从虚到实。
 * 两个触发点,说的是两件事:
 *   · switchAnimation —— 换了动画,"舞台重新量了一次"(扫描线 + 落定);
 *   · onAnimReady    —— 新动画的第一帧真的到位了,"这一帧到了"(再落定一次)。
 * 首屏会依次走完这两次:第一次在加载层背后(看不见),第二次正好在加载层开始淡出的同一刻,
 * 于是用户看到的第一次"落定"就是应用出现的那一刻。
 * 类名只挂 420ms(比动画本身长一点):先移除再强制重排是重播同名动画的必要动作,
 * 而这个时长保证上一条动画已经播完,不会在半途被打断。 */
let stagePulseTimer: number | undefined;
function pulseStage(): void {
  previewStage.classList.remove('is-registering');
  void previewStage.offsetWidth;
  previewStage.classList.add('is-registering');
  window.clearTimeout(stagePulseTimer);
  stagePulseTimer = window.setTimeout(() => previewStage.classList.remove('is-registering'), 420);
}

/* ---------- 动画注册表 ----------
 * 「新增一套动画」只需要在 ANIMATIONS 里加一项,顶栏触发器 / 选择画廊 / 侧栏能力开关
 * 全部由这一项的字段驱动,不需要再去 switchAnimation 里补分支。
 *
 * 字段分四组:
 *  1) 身份:key(唯一标识,也是隐藏 select 的 value)、label(中文全名)、
 *     no(唯一编号,界面显示成 #001;新加动画可以不写,启动时自动补号,见下方「动画编号」段);
 *  2) 元信息 meta:画廊卡片在「不下载数据」的前提下要显示的全部内容(规格 + 特性标签 + 搜索词)——
 *     一旦按需加载改成首屏就拉全部数据,这些信息都要等下载完才能显示,所以必须是静态声明;
 *     真实数据载入后会用实测值覆盖(见 animMetaOf),因此尺寸/帧率只要求「大致准确」;
 *  3) 数据:data()/popup() 以 getter 形式提供(bootAnimation/animation2Data 在启动时可能尚未就绪)、
 *     audioUrl 为 null 表示没有音效(任务弹窗动画即是,导出时不挂音轨、预览也不播声音)、
 *     loaded() 判断数据是否已在内存、load(onProgress) 负责首次下载;
 *  4) caps 能力开关:侧栏哪些区块对这套动画开放(见 AnimCaps)。 */
type AnimCaps = {
  /** 「动画时长」区块(时长滑杆;配合 nextScan 时还有二次扫描开关与时长) */
  timing?: boolean;
  /** 「二次扫描」开关(第二段合并进同一条时间轴) */
  nextScan?: boolean;
  /** 首次载入时套用的默认时长(秒),不写则不压缩 */
  defaultDuration?: number;
};
type AnimMeta = {
  /** 搜索关键词(名称之外还能被搜到的词:别名、英文 key、内容关键词) */
  tags: string[];
  /** 封面兜底主色:没有预览图时卡片用它生成渐变,保证列表永远好看且可区分 */
  accent: string;
  /* 画布尺寸 / 帧率 / 总帧数:卡片信息条用;载入后会被实测值覆盖 */
  w: number; h: number; fps: number; frames: number;
  /** 卡片底部的特性标签(只显示前 2 个,再多会把卡片撑高) */
  features: string[];
};
type AnimDef = {
  key: string;
  label: string;
  /** 唯一编号(界面显示成 #001)。写死是为了让「身份」不随数组顺序 / 增删变化;
   *  新加一套动画时**可以不写**,启动时 assignAnimNos() 会自动分配「当前最大编号 + 1」。 */
  no?: number;
  meta: AnimMeta;
  /** 预览图 URL(打包资源);空串时卡片用 accent 渐变兜底 */
  poster: string;
  data: () => any;
  popup: () => any;
  audioUrl: string | null;
  loaded: () => boolean;
  load: (onProgress?: (p: number | null) => void) => Promise<void>;
  caps: AnimCaps;
};

/* 预览图:posters/<key>.(webp|png|jpg),由 tools/build-anim-posters.mjs 从真实渲染里截取。
 * 用 import.meta.glob + ?url 而不是写死路径 —— 缺图时不会构建失败,卡片自动退回渐变封面;
 * 新增动画只要把预览图丢进 posters/ 并跑一次脚本即可。 */
const POSTER_MODULES = import.meta.glob('../posters/*.{webp,png,jpg}', {
  /* ?url&no-inline 不能省:Vite 默认把小于 4KB 的静态资源内联成 data URI,
   * 而封面里恰好有一批(重构图之后更小)会掉到 4KB 以下 —— 那样它们会被塞进首屏 JS,
   * 卡片封面变成"跟着 JS 一起到"的一串 base64,既不好排查也违背"封面按需加载"的初衷。
   * 这里统一强制产出独立文件,尺寸小事小,行为一致事大。 */
  eager: true, query: '?url&no-inline', import: 'default',
}) as Record<string, string>;
function posterOf(key: string): string {
  for (const [path, url] of Object.entries(POSTER_MODULES)) {
    const base = (path.split('/').pop() ?? '').replace(/\.[^.]+$/, '');
    if (base === key) return url;
  }
  return '';
}

const ANIMATIONS: AnimDef[] = [
  {
    key: 'extraction',
    label: '撤离动画',
    no: 1,
    meta: {
      tags: ['撤离', '结算', '撤离成功', '弹窗', 'extraction'],
      accent: '#3b82f6',
      w: 1920, h: 1080, fps: 60, frames: 609,
      features: ['弹窗叠加', '文字可编辑'],
    },
    poster: posterOf('extraction'),
    data: () => bootAnimation,
    popup: () => extractionPopupData,
    audioUrl: bundledAudioUrl,
    loaded: () => !!bootAnimation && !!extractionPopupData,
    load: (p) => ensureExtractionData(p),
    caps: {},
  },
  {
    key: 'exposed',
    label: '位置暴露动画',
    no: 2,
    meta: {
      tags: ['位置暴露', '扫描', '二次扫描', '技能', '图标', 'exposed'],
      accent: '#22c55e',
      w: 3840, h: 1080, fps: 60, frames: 601,
      features: ['二次扫描', '图标可换', '时长可调'],
    },
    poster: posterOf('exposed'),
    data: () => animation2Data,
    popup: () => null,
    audioUrl: exposedAudioUrl,
    loaded: () => !!animation2Data && !!animation2NextData,
    load: (p) => ensureExposedData(p),
    caps: { timing: true, nextScan: true, defaultDuration: 1.25 },
  },
  {
    key: 'blinds',
    label: '核电站功率动画',
    no: 3,
    meta: {
      tags: ['核电站', '功率', '反应堆', '百叶窗', '序列', 'blinds'],
      accent: '#f59e0b',
      w: 1920, h: 1080, fps: 60, frames: 359,
      features: ['PNG 序列', '数字位联动'],
    },
    poster: posterOf('blinds'),
    data: () => blindsData,
    popup: () => null,
    audioUrl: blindsAudioUrl,
    loaded: () => !!blindsData,
    load: (p) => ensureBlindsData(p),
    caps: {},
  },
  {
    key: 'mission',
    label: '任务弹窗动画',
    no: 4,
    meta: {
      tags: ['任务', '弹窗', '报酬', '哈夫币', 'mission'],
      accent: '#a855f7',
      w: 1920, h: 1080, fps: 60, frames: 214,
      features: ['图标可换', '文字可改'],
    },
    poster: posterOf('mission'),
    data: () => missionData,
    popup: () => null,
    audioUrl: missionAudioUrl,
    loaded: () => !!missionData,
    load: (p) => ensureMissionData(p),
    caps: {},
  },
  {
    key: 'maptitle',
    label: '地图标题动画',
    no: 5,
    meta: {
      tags: ['地图', '地点', '地名', '标题', '位置', '坐标', 'maptitle'],
      accent: '#14b8a6',
      w: 2560, h: 1024, fps: 60, frames: 327,
      features: ['文字可编辑', '底框随文字自适应'],
    },
    poster: posterOf('maptitle'),
    data: () => mapTitleData,
    popup: () => null,
    audioUrl: null,
    loaded: () => !!mapTitleData,
    load: (p) => ensureMapTitleData(p),
    caps: {},
  },
  {
    key: 'blast',
    label: '黑潮爆破默认弹窗动画',
    no: 6,
    meta: {
      tags: ['黑潮', '爆破', '黑潮爆破', '弹窗', '默认弹窗', '提示', '爆破提示', 'blasting', 'blast'],
      accent: '#1bb8c4',
      w: 1920, h: 1080, fps: 60, frames: 600,
      features: ['文字可编辑', '图片可调色'],
    },
    poster: posterOf('blast'),
    data: () => blastData,
    popup: () => null,
    audioUrl: null,
    loaded: () => !!blastData,
    load: (p) => ensureBlastData(p),
    /* caps 全空:**侧栏不出现「动画时长」区块**,也就没有任何改时长/改关键帧的入口 ——
     * 这套动画的画面与时间轴完全按 AE 导出原样呈现(600 帧 / 10s)。
     * 之所以连滑杆都不要:改时长的实现(applyMainDuration)是**把各图层末尾那段淡出关键帧整体搬到新的出点**,
     * 对这套动画就等于改数据 —— 提示条 image_1 的 192→216 淡出、图标 image_3 的 114→145 淡出都会被搬走,
     * 侧栏里的透明度关键帧就和 AE 对不上了。
     * 同理也**不要**加 nextScan:这是单段弹窗动画,没有第二段可接。
     * 日后若确实需要给用户改时长的能力,把 timing: true 加回来即可(区块会自动出现,无需改别的代码)。 */
    caps: {},
  },
  {
    key: 'battlefield',
    label: '大战场弹窗动画',
    no: 7,
    meta: {
      tags: ['大战场', '战场', '弹窗', '状态提示', '图标', '图标可换', '文字', '模板', 'battlefield', 'popup'],
      accent: '#ef4444',
      /* 180 帧 @60fps = 3.00s(数据 op=180,画面第 144 帧就淡完,后面约 0.6s 是空尾);载入后会按实测值校准 */
      w: 1920, h: 1080, fps: 60, frames: 180,
      /* 这套动画的定位是「可换图标的通用弹窗模板」,所以特性标签把「图标可换」放第一位
       * (画廊卡片只显示前 2 个)。 */
      features: ['图标可换', '文字可编辑'],
    },
    poster: posterOf('battlefield'),
    data: () => battlefieldData,
    popup: () => null,
    audioUrl: null,
    loaded: () => !!battlefieldData,
    load: (p) => ensureBattlefieldData(p),
    /* caps 全空:与黑潮爆破默认弹窗同理由 —— 侧栏不出现「动画时长」区块,时间轴完全按 AE 导出原样
     * (180 帧 / 3.00s);改时长的实现会搬动末尾淡出关键帧,对这套弹窗动画等于改数据。
     * 也**没有 nextScan**:单段弹窗动画,没有第二段可接。 */
    caps: {},
  },
  {
    key: 'evacpoint',
    label: '撤离点开启动画',
    no: 8,
    meta: {
      tags: ['撤离点', '撤离', '开启', '打开', '紧急停堆', '状态提示', '弹窗', '图标', '图标可换', 'evacpoint', 'evac'],
      accent: '#f97316',
      /* 197 帧 @60fps ≈ 3.28s(数据 op=197);载入后会按实测值校准 */
      w: 1920, h: 1080, fps: 60, frames: 197,
      features: ['图标可换', '文字可编辑'],
    },
    poster: posterOf('evacpoint'),
    data: () => evacPointData,
    popup: () => null,
    audioUrl: null,
    loaded: () => !!evacPointData,
    load: (p) => ensureEvacPointData(p),
    /* caps 全空:侧栏不出现「动画时长」区块,时间轴完全按 AE 导出原样呈现(197 帧 / 3.28s)——
     * 改时长的实现是把各图层末尾的淡出关键帧搬到新出点(见 applyMainDuration),
     * 对这套动画会把文字/图标/黑底的 118→124 淡出一起搬走,画面淡出时刻就与 AE 对不上了。
     * 同样**没有 nextScan**:单段动画,没有第二段可接。 */
    caps: {},
  },
  {
    key: 'mandelbrick',
    label: '首领入侵/曼德尔砖标题',
    no: 9,
    meta: {
      tags: ['首领入侵', '曼德尔砖', '曼德尔', '首领', '入侵', '标题', '德穆兰', '安全总监莅临', '弹窗', 'mandelbrick', 'mandel', 'boss'],
      accent: '#e11d48',
      /* 188 帧 @60fps ≈ 3.13s(数据 op=188);载入后会按实测值校准 */
      w: 1920, h: 1080, fps: 60, frames: 188,
      features: ['图标可换', '文字可编辑'],
    },
    poster: posterOf('mandelbrick'),
    data: () => mandelBrickData,
    popup: () => null,
    audioUrl: mandelBrickAudioUrl,
    loaded: () => !!mandelBrickData,
    load: (p) => ensureMandelBrickData(p),
    /* caps 全空:侧栏不出现「动画时长」区块,时间轴完全按 AE 导出原样呈现(188 帧 ≈ 3.13s)——
     * 改时长的实现是把各图层末尾的淡出关键帧搬到新出点(见 applyMainDuration),
     * 对这套动画会把立绘 / 文字的 152→166 淡出一起搬走,画面淡出时刻就与 AE 对不上了。
     * 同样**没有 nextScan**:单段标题动画,没有第二段可接。 */
    caps: {},
  },
  {
    key: 'itemsearch',
    label: '物品搜索动画',
    no: 10,
    meta: {
      tags: ['物品搜索', '物品', '搜索', '搜刮', '拾取', '检视', '放大镜', '弹窗', 'itemsearch', 'search', 'loot'],
      accent: '#84cc16',
      /* 237 帧 @60fps ≈ 3.95s(数据 op=237;放大镜序列只到第 195 帧,后面是物品与底框的收尾);载入后按实测校准 */
      w: 1920, h: 1080, fps: 60, frames: 237,
      features: ['图标可换', '文字可编辑'],
    },
    poster: posterOf('itemsearch'),
    data: () => itemSearchData,
    popup: () => null,
    audioUrl: null,
    loaded: () => !!itemSearchData,
    load: (p) => ensureItemSearchData(p),
    /* caps 全空:侧栏不出现「动画时长」区块,时间轴完全按 AE 导出原样呈现(237 帧 ≈ 3.95s)——
     * 改时长的实现是把各图层末尾的淡出关键帧搬到新出点(见 applyMainDuration),
     * 而本套动画的放大镜序列是**逐帧单帧图层**(每条 ip→op 只有一帧),搬关键帧等于把翻页书撕开。
     * 同样**没有 nextScan**:单段搜索动画,没有第二段可接。 */
    caps: {},
  },
];

/* ---------- 动画编号(快速管理用的唯一编号) ----------
 * 每套动画有一个唯一编号,界面上显示成 #001:画廊卡片的名称行、顶栏触发器的规格行、
 * 侧栏「动画信息」第一行都是它。编号的作用是「对号」—— 不用读一长串名字,
 * 说「3 号那套」或搜「003」就能直接定位,导出记录 / 笔记里也能当一个稳定的引用。
 *
 * 规则(全部在启动时由 assignAnimNos() 保证):
 *  · 注册项里的 no 是**声明值**:写死的编号不随数组顺序、增删、排序(最近使用的重排)变化;
 *  · **新增动画不用手写 no**:没写 / 写了非法值的项会自动拿到「当前最大编号 + 1」,
 *    所以加一项就一定有编号,界面上不会出现没号的动画;
 *  · 唯一性由这一次分配强制:两套写了同一个号时后来者自动改号,并在控制台告警;
 *  · 递增分配而不是「补最小空位」:这样写过的 #005 永远指同一套动画(编号是身份,不是行号);
 *    真要退役某个号(旧导出 / 笔记还要引用),把号写进 ANIM_NO_RETIRED,后来者不会顶上。
 * 显示文本统一走 animNoText(),不要在别处自己拼 # / 补零。 */
const ANIM_NO_PAD = 3;
/* 已退役、不再发放的编号(正常是空数组)。
 * 删掉某套动画后,它的号默认会被下一套新动画顶替;若那个号还要长期表示"原来那一套"
 * (旧导出记录、文档里的引用),把号加到这里即可 —— 分配从它们之上继续。 */
const ANIM_NO_RETIRED: number[] = [];
/** 编号的显示文本:#001(零填充 3 位);没有编号时给一个占位符,界面不会出现 undefined */
function animNoText(no: number | undefined): string {
  return typeof no === 'number' && Number.isFinite(no) && no > 0
    ? '#' + String(no).padStart(ANIM_NO_PAD, '0')
    : '—';
}
/** 给注册表补齐编号(见上方规则)。幂等:重复调用结果不变,所以不用担心调用点。 */
function assignAnimNos() {
  const taken = new Set<number>();
  /* 第一遍:显式编号优先(数组靠前的优先,重复的后来者让位)。
   * no 必须是正整数 —— NaN / 0 / 负数 / 小数一律当作"没写",交给第二遍补号。 */
  for (const def of ANIMATIONS) {
    const n = def.no;
    const valid = typeof n === 'number' && Number.isInteger(n) && n > 0;
    if (!valid || taken.has(n as number)) {
      if (n !== undefined) {
        console.warn('[动画编号] ' + def.key + ' 声明的编号 ' + String(n) + ' 无效或与其他动画重复,已自动改号');
      }
      def.no = undefined;
      continue;
    }
    taken.add(n as number);
  }
  /* 第二遍:没编号的从「当前最大编号 + 1」往后接着发(退役号也算进下限,不会被重新发放)。 */
  let next = Math.max(0, ...taken, ...ANIM_NO_RETIRED) + 1;
  for (const def of ANIMATIONS) {
    if (def.no !== undefined) continue;
    while (taken.has(next)) next++;
    def.no = next;
    taken.add(next);
    next++;
  }
}
assignAnimNos();
let currentAnimKey = 'extraction';
/* 当前动画的注册项。所有「按 key 走特殊逻辑」的地方都改成查这张表,
 * 新增动画时漏配字段的后果只是某个区块不显示,而不是抛错。 */
function animDef(key: string = currentAnimKey): AnimDef | undefined {
  return ANIMATIONS.find((a) => a.key === key);
}

/* ---------- 二次扫描开关状态 ---------- */
let showNextScan = false; // 是否显示二次扫描(主动画后紧接着播第二段)
let nextDuration = 3.2; // 第二段时长(秒,默认 3.2s)

/* ---------- 图标选择(位置暴露 / 任务弹窗 / 大战场弹窗动画) ----------
 * 位置暴露动画两段的图标各自是一个独立图片资源,因此可以分别指定:
 *   • 位置暴露(主段):animation2Data 的 image_0(图层 ind 5,恒存在);
 *   • 二次扫描(第二段):animation2NextData 的 image_0 —— 该段被 mergeNextInto/
 *     prepareNextData 合并时会整体重命名为 image_0_n(图层 ind 105),所以合并后的
 *     数据里要写 image_0_n,而原始第二段数据里要写 image_0。
 * 每段都同时写入「源数据」与「当前(可能已合并)数据」,这样开启/关闭「二次扫描」来回
 * 切换、以及重新合并时都不会退回内置 PNG。
 *
 * 任务弹窗动画只有一个图标位(数据里唯一的那张位图图层,资源 id 为 image_0),
 * 因此它没有选项卡与「跟随」开关,选中项记在 iconMissionName 里;各套动画的图标选择互不影响。
 *
 * 大战场弹窗动画同样只有一个图标位(两条位图图层 ind 5 / ind 6 共用同一份资源 image_0),
 * 但它的候选列表来自**动画自己的素材目录** animations/animation_7/images/(见 BATTLEFIELD_ICON_OPTIONS),
 * 选中项记在 iconBattlefieldName 里;写成资源地址时按 refId 去重逐个写,重新导出也不会漏改。 */
type IconScope = 'main' | 'next';
let iconScope: IconScope = 'main'; // 当前选项卡:正在为哪一段挑图标
let iconMainName = DEFAULT_ICON_NAME; // 位置暴露图标
let iconNextName = DEFAULT_ICON_NAME; // 二次扫描图标(默认与位置暴露相同)
let followMainIcon = true; // 二次扫描是否跟随位置暴露(默认跟随,与旧版「两段共用图标」一致)
let customIcons: { name: string; url: string }[] = []; // 用户上传的自定义图标(会话内有效)
/* 任务弹窗动画的内置图标:就是动画自带的哈夫币位图(animations/animation_4/images/MallIcon_HafuCoins.png)。
 * 名字沿用资源文件名,列表里显示为「MallIcon_HafuCoins」(iconDisplayName 会去掉扩展名)。 */
const MISSION_ICON_OPTION = { name: 'MallIcon_HafuCoins.png', url: missionIconUrl };
/* animations/animation_4/icon/ 下的图标列表(按名称自然序);同名时优先 WebP(与 animations/animation_2/icon 同规则)。
 * 目录为空时只有下面这一项回落项,保证列表永远非空、默认图标永远可选。 */
const MISSION_ICON_OPTIONS: { name: string; url: string }[] = (() => {
  const byBase = new Map<string, { name: string; url: string }>();
  for (const [path, url] of Object.entries(missionIconModules)) {
    const name = path.split('/').pop() ?? '';
    const base = name.replace(/\.[^.]+$/, '');
    const prev = byBase.get(base);
    const isWebp = /\.webp$/i.test(name);
    if (prev && !(isWebp && !/\.webp$/i.test(prev.name))) continue;
    byBase.set(base, { name, url });
  }
  const list = [...byBase.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return list.length ? list : [MISSION_ICON_OPTION];
})();
/* 默认图标:优先 icon/ 目录里同名的 HafuCoins(素材就放在那儿),否则用目录首项。
 * 目录里那份与动画自带的 images/ 版视觉一致(仅编码差异),所以默认画面不变。 */
const MISSION_ICON_DEFAULT_NAME =
  MISSION_ICON_OPTIONS.find((o) => o.name.replace(/\.[^.]+$/, '') === 'MallIcon_HafuCoins')?.name ??
  MISSION_ICON_OPTIONS[0]?.name ??
  MISSION_ICON_OPTION.name;
let iconMissionName = MISSION_ICON_DEFAULT_NAME; // 任务弹窗动画当前选用的图标

/* 大战场弹窗动画的内置图标:animations/animation_7/images/ 下的**全部 PNG**(当前是 27 / 38 / 155 / 167 / flag.png),
 * 也就是这套动画自己的素材目录 —— 换图标就是在这几张之间切换,不去动其它动画的图标列表。
 * 复用的就是上面载入资源地址时那个 glob(battlefieldImageModules),所以往目录里丢新 PNG
 * 重启后就会自动出现在列表里,不需要改代码。
 * 默认项必须正好是数据里已经引用的那张 167.png:applyIconsToData() 一进这套动画就会把资源地址
 * 写成「当前选中的图标」,默认项若不对,光是切进来就会凭空改掉画面。 */
const BATTLEFIELD_ICON_OPTIONS: { name: string; url: string }[] = Object.entries(battlefieldImageModules)
  .map(([path, url]) => ({ name: path.split('/').pop() ?? '', url }))
  .filter((o) => o.name)
  .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
const BATTLEFIELD_ICON_DEFAULT_NAME =
  BATTLEFIELD_ICON_OPTIONS.find((o) => o.name === '167.png')?.name ??
  BATTLEFIELD_ICON_OPTIONS[0]?.name ??
  '';
let iconBattlefieldName = BATTLEFIELD_ICON_DEFAULT_NAME; // 大战场弹窗动画当前选用的图标

/* 撤离点开启动画的内置图标:animations/animation_8/images/ 下的**全部 PNG**
 * (当前 106 / 125 / 182 / 188 / 191 / 23 / 83 / 96.png),也就是这套动画自己的素材目录 ——
 * 换图标就是在这几张之间切换,不去动其它动画的图标列表。
 * 复用的就是上面载入资源地址时那个 glob(evacPointImageModules),所以往目录里丢新 PNG
 * 重启后就会自动出现在列表里,不需要改代码。
 * 默认项必须正好是数据里已经引用的那张 83.png:applyIconsToData() 一进这套动画就会把资源地址
 * 写成「当前选中的图标」,默认项若不对,光是切进来就会凭空改掉画面。
 * 这八张都是 48×48,与资源声明的画框(assets[].w/h = 48×48)完全一致,所以换图标不会变形/裁切;
 * 上传的非正方图标由 EVACPOINT_ICON_FIT 兜住(见下)。 */
const EVACPOINT_ICON_OPTIONS: { name: string; url: string }[] = Object.entries(evacPointImageModules)
  .map(([path, url]) => ({ name: path.split('/').pop() ?? '', url }))
  .filter((o) => o.name)
  .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
const EVACPOINT_ICON_DEFAULT_NAME =
  EVACPOINT_ICON_OPTIONS.find((o) => o.name === '83.png')?.name ??
  EVACPOINT_ICON_OPTIONS[0]?.name ??
  '';
let iconEvacPointName = EVACPOINT_ICON_DEFAULT_NAME; // 撤离点开启动画当前选用的图标

/* 首领入侵/曼德尔砖标题动画的可换图位:animations/animation_9/images/ 下的**全部 PNG**
 * (当前只有一张 283×425 的立绘:德穆兰.png),也就是这套动画自己的素材目录 ——
 * 换图就是在这几张之间切换,不去动其它动画的图标列表。
 * 复用的就是上面载入资源地址时那个 glob(mandelBrickImageModules),所以往目录里丢新 PNG
 * 重启后就会自动出现在列表里,不需要改代码。
 * 默认项必须正好是数据里已经引用的那张德穆兰.png:applyIconsToData() 一进这套动画就会把资源地址
 * 写成「当前选中的图」,默认项若不对,光是切进来就会凭空改掉画面。 */
const MANDELBRICK_ICON_OPTIONS: { name: string; url: string }[] = Object.entries(mandelBrickImageModules)
  .map(([path, url]) => ({ name: path.split('/').pop() ?? '', url }))
  .filter((o) => o.name)
  .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
const MANDELBRICK_ICON_DEFAULT_NAME =
  MANDELBRICK_ICON_OPTIONS.find((o) => o.name === '德穆兰.png')?.name ??
  MANDELBRICK_ICON_OPTIONS[0]?.name ??
  '';
let iconMandelBrickName = MANDELBRICK_ICON_DEFAULT_NAME; // 首领入侵/曼德尔砖标题动画当前选用的图

/* 图标资源的 preserveAspectRatio(写在 assets[].pr 上)。
 *
 * 为什么必须显式指定:lottie 的默认值是 **`xMidYMid slice`** —— 把图片按资源声明的 w×h
 * 当画框,**等比放大到铺满后居中裁切**。这套动画的图标资源声明为 91×92(≈1:1),
 * 所以只有「接近正方形」的图标能完整显示:
 *   167.png 91×92 → 完全不裁;155.png 104×104 → 只裁掉 1px;
 *   而 27.png 123×108(1.14:1)裁掉左右各 ~7px、38.png 88×109(0.81:1)裁掉上下各 ~10px、
 *   flag.png 71×58(1.22:1)裁掉左右各 ~11px —— 这就是选这几张时「显示不正常 / 像缺一块」的原因。
 * 换成 **`xMidYMid meet`** 后:图片等比缩放到**完整塞进** 91×92 画框并居中,不裁切、不拉伸;
 * 宽高比与画框不同的图标会在某个方向上留出透明边(居中的「信箱式」留白),画面上的位置与
 * 尺寸档位不变(SVG 与 Canvas 两条渲染路径对这个值的行为一致,已按 lottie 源码逐行核对:
 * SVG 侧是 <image preserveAspectRatio>,Canvas 侧是 CVImageElement.createContent 的裁剪分支)。
 * 对原本就 1:1 的 167.png 来说 meet 与 slice 结果完全相同,所以默认画面不会变。 */
const BATTLEFIELD_ICON_FIT = 'xMidYMid meet';

/* 撤离点开启动画图标资源的 preserveAspectRatio,规则与大战场弹窗动画完全一致(BATTLEFIELD_ICON_FIT):
 * 内置的八张素材都是 48×48,与资源声明画框(48×48)相同,`slice` 与 `meet` 结果没有差别,默认画面不变;
 * 但「上传自定义图标」允许任意长宽比,默认的 `xMidYMid slice` 会按 48×48 画框**铺满后居中裁切**,
 * 于是非正方形的自定义图标会被切掉一条边(用户看到的就是「缺一块」)。写成 `meet` 后一律等比缩放到
 * **完整塞进**画框并居中,不裁切也不拉伸,宽高比不符时只留透明边;SVG 与 Canvas 两条渲染路径都认这个值。 */
const EVACPOINT_ICON_FIT = 'xMidYMid meet';

/* 首领入侵/曼德尔砖标题动画立绘资源的 preserveAspectRatio,规则与大战场 / 撤离点完全一致:
 * 默认立绘与资源声明画框(283×425)相同,slice 与 meet 结果没有差别,默认画面不变;
 * 但「上传自定义图片」允许任意长宽比,默认的 slice 会按 283×425 画框铺满后居中裁切,
 * 写成 meet 后一律等比缩放到**完整塞进**画框并居中,不裁切也不拉伸。 */
const MANDELBRICK_ICON_FIT = 'xMidYMid meet';

/* 物品搜索动画图标资源的 preserveAspectRatio,规则与大战场 / 撤离点 / 首领入侵完全一致:
 * 内置图标(286×300 那张)与资源声明画框相同,slice 与 meet 结果没有差别,默认画面不变;
 * 但「上传自定义图标」允许任意长宽比,默认的 slice 会按 286×300 画框铺满后居中裁切,
 * 写成 meet 后一律等比缩放到**完整塞进**画框并居中,不裁切也不拉伸。 */
const ITEMSEARCH_ICON_FIT = 'xMidYMid meet';

/* 只有「单个图标位」的动画:任务弹窗动画(数据里唯一那张位图)与大战场弹窗动画
 * (两条位图图层共用一份资源)、撤离点开启动画(唯一那张 48×48 小图标),
 * 首领入侵/曼德尔砖标题动画(唯一那张 283×425 立绘),以及物品搜索动画(预合成 comp_1 里那张 286×300 物品图标)。
 * 这类动画没有选项卡、没有「跟随」概念,图标选择只作用于唯一那个图标位。 */
function isSingleIconScope(key: string = currentAnimKey): boolean {
  return key === 'mission' || key === 'battlefield' || key === 'evacpoint' || key === 'mandelbrick'
    || key === 'itemsearch';
}

/* 定位当前动画的「图标图层」——用于判断该动画有没有图标位、以及不透明度滑块该挂在哪一层上。
 *   • 位置暴露:按图层名「图标_可替换」找(数据里就是这个名字,主段 ind 5 / 二次扫描 ind 105);
 *   • 任务弹窗:数据里唯一的那张位图图层(叠加序列图层不算,它们逐帧换图,没有单一资源);
 *   • 大战场弹窗:同样是位图层(数据里有两条 ind 5 / ind 6,共用同一份资源 image_0,
 *     这里只用来判断「有没有图标位」,改写资源时按 refId 去重逐个写,见 applyIconUrlToScope);
 *   • 撤离点开启:同样是唯一那张位图图层(ind 11,资源 image_0,数据里就是 83.png);
 *   • 首领入侵/曼德尔砖标题:同样是唯一那张位图图层(ind 6,资源 image_0,数据里就是 德穆兰.png);
 *   • 物品搜索:位图图层藏在预合成 comp_1 里(顶层只有预合成引用),所以按载入时认出的资源 id 全树找
 *     (见 itemSearchIconRefId);同名的整幅背景 image_0 不算图标位。
 * 其它动画(撤离 / 核电站功率 / 地图标题 / 黑潮爆破)没有图标位,返回 null,「图标选择」区块整块隐藏。 */
function iconLayerOf(data: any, key: string = currentAnimKey): any | null {
  const layers: any[] = data?.layers ?? [];
  if (key === 'mission') return layers.find((l: any) => l.ty === 2 && !isSeqLayer(l)) ?? null;
  if (key === 'battlefield') return layers.find((l: any) => l.ty === 2 && !isSeqLayer(l)) ?? null;
  if (key === 'evacpoint') return layers.find((l: any) => l.ty === 2 && !isSeqLayer(l)) ?? null;
  if (key === 'mandelbrick') return layers.find((l: any) => l.ty === 2 && !isSeqLayer(l)) ?? null;
  if (key === 'itemsearch') {
    if (!itemSearchIconRefId) return null;
    let hit: any = null;
    walkEditableLayers(data, (l) => {
      if (hit || l?.ty !== 2 || isSeqLayer(l)) return;
      if (l.refId === itemSearchIconRefId) hit = l;
    });
    return hit;
  }
  if (key === 'exposed') return layers.find((l: any) => l.ty === 2 && l.nm === '图标_可替换') ?? null;
  return null;
}

/* 「显示图标」开关只对位置暴露动画有意义(它同时要挪文字与底框,见 setIconVisible);
 * 其余动画的图标显隐走「图标不透明度」滑块,不能套用这套位移逻辑。 */
function iconToggleApplies(key: string = currentAnimKey): boolean {
  return key === 'exposed';
}

/* ---------- 图标显示开关 ----------
 * 「显示图标」开关(默认勾选):取消后主段与二次扫描段的图标图层透明度动画
 * 置 0(隐藏),文字 p.x 置 1920(3840×1080 画布中心,两段一致);恢复勾选时还原原值。注意:图标隐藏不能只设静态 ks.o=0(lottie 对静态
 * 透明度不应用,图层仍会渲染),必须用动画关键帧 {a:1,k:[{t:0,s:[0]}]}。
 * 图标显示状态下加载数据时捕获原值;隐藏状态下重建动画(切换/改文字等)时
 * 保留上次捕获的原值,保证恢复后与原始一致。 */
let buildSerial = 0; // 动画重建序号:并发/连发重建时只让最新一次恢复画面与播放状态
let iconVisible = true; // 「显示图标」开关状态(默认显示)
const iconOpacityOriginal = new Map<number, { a: number; k: any }>(); // 图标层 ind → 原 ks.o
const textPosXOriginal = new Map<number, number>(); // 文字层 ind → 原 p.x
/* 隐藏图标时底框整组随文字回中:位置暴露动画画布已加宽为 3840×1080,数据整体
 * 平移 +930(可见态内容实测中心 990 → 1920)。文字 p.x 置 1920 后,主段的底框/
 * 两侧竖条等组件仍停留在“图标+文字”布局处(静止帧实测中心 1925.5,即旧 995.5+930),
 * 文字相对底框偏左约 34 合成单位。这里把主段父级「空 2」(ind 3)整体左移 -34.3,
 * 使底框中心与文字中心(≈1921)重合,底框左右留白对称、观感居中;恢复图标时还原。
 * 二次扫描段(ind 103)的底框本身就以 1920 为中心,无需偏移。数值按当前内置动画
 * JSON(3840×1080)静止帧实测换算,若更换/重导出动画数据导致底框基准位置变化,
 * 需要重新标定。 */
const PLATE_PARENT_X_SHIFT = new Map<number, number>([[3, -34.3]]); // 空 2 ind → 隐藏时左移量(合成单位)
const plateParentXOriginal = new Map<number, number>(); // 空 2 ind → 原 p.x
/* 隐藏图标居中微调:不同字体/文字内容的字形存在固有光学偏差(墨迹/笔画分布不
 * 完全对称),纯数值很难替人眼定“正中”。提供 ±px 手动微调,叠加在 1920 上,
 * 只影响「显示图标」未勾选时的文字与其跟随的底框;SVG/Canvas、预览/导出一致。 */
let iconCenterNudge = 0; // 合成单位,正值右移;0 = 关闭微调
/* 居中微调(合成单位 px,范围 ±8):只影响「显示图标」未勾选时的文字及其跟随的底框。
 * 图标仍显示时微调值照样记录,但不重建(对显示态无影响)。
 * 已隐藏时:先把新位置写进数据(rerender=false),再走节流重建 —— 连点也能立刻看到位移,
 * 又不会每次点击都整段重建。 */
function changeIconNudge(delta: number) {
  iconCenterNudge = Math.max(-8, Math.min(8, iconCenterNudge + delta));
  const v = document.getElementById('iconNudgeVal');
  if (v) v.textContent = (iconCenterNudge > 0 ? '+' : '') + iconCenterNudge + ' px';
  if (!chkIcon.checked) {
    setIconVisible(false, false); // 只写数据,渲染交给下面的节流重建
    scheduleHotRebuild();
  }
}
/* 画面中心取 p.x=1920 而不做额外偏移(此前按“锚点偏移 −anchorX×缩放”≈1.18
 * 与“固定 18.43”均实测偏左):本字体 ProjectD Type 字形墨迹在其字格内略偏左
 * (约 0.5 字格 ≈ 1.5 合成单位),按字格中心/锚点校正反而让墨迹视觉中心落在
 * 1918.4 附近(观感偏左)。逐字形墨迹实测:p.x=1920 时主段「位置暴露」墨迹中心
 * 1919.6、二次扫描「即将扫描移动单位」1920.2,观感最居中;SVG 与 Canvas 一致。 */
/* 捕获「显示图标」状态下的原始值（图标层 ks.o、文字层 p.x、底框父级 p.x）。
 * 只在图标显示时捕获：隐藏状态下的重建若也捕获，会把「隐藏后的值」当成原值存下来，
 * 之后再勾选「显示图标」就还原不回原始布局了。 */
function captureIconState() {
  if (!chkIcon.checked) return; // 仅图标显示时记录原始状态,隐藏时保留上次记录
  iconOpacityOriginal.clear();
  textPosXOriginal.clear();
  plateParentXOriginal.clear();
  if (!currentData) return;
  /* 图层 ind 约定（内置位置暴露数据）：主段 = 文字 4 / 图标 5；
   * 二次扫描段合并时整体 +100 → 文字 104 / 图标 105。因此按是否已合并决定要改哪些图层。 */
  const iconInds = [5];
  const textInds = [4];
  if (isMergedNext(currentData)) {
    iconInds.push(105);
    textInds.push(104);
  }
  for (const ind of iconInds) {
    const layer = findLayerByInd(currentData.layers, ind);
    const o = layer?.ks?.o;
    if (o) iconOpacityOriginal.set(ind, { a: o.a, k: JSON.parse(JSON.stringify(o.k)) });
  }
  for (const ind of textInds) {
    const layer = findLayerByInd(currentData.layers, ind);
    const p = layer?.ks?.p;
    if (p && p.a === 0 && Array.isArray(p.k)) textPosXOriginal.set(ind, p.k[0]);
  }
  for (const ind of PLATE_PARENT_X_SHIFT.keys()) {
    const layer = findLayerByInd(currentData.layers, ind);
    const p = layer?.ks?.p;
    if (p && p.a === 0 && Array.isArray(p.k)) plateParentXOriginal.set(ind, p.k[0]);
  }
}

/* ---------- 图标大小(缩放) ----------
 * 只改图标图层自己的 ks.s —— 这几套动画的图标锚点都正好落在图片中心,所以是绕中心等比缩放:
 * 不裁切、不挪位、不重排版式,SVG / Canvas 与导出走同一份数据。
 * 值记成「相对出厂尺寸的百分比」(100% = 原样);写数据时必须从**出厂快照**乘系数重算,
 * 不能就地把当前值再乘一次 —— 拖动滑杆、切动画、合并/取消二次扫描都会反复应用,乘上去会指数级放大。
 *   • 位置暴露:主段 ind 5 / 合并后的二次扫描 ind 105,两段各记各的;
 *     第二段的源数据 animation2NextData 不缩放,每次合并都由它深拷贝,出厂值不会被污染;
 *   • 单图标位动画(任务弹窗 / 大战场 / 撤离点 / 首领入侵 / 物品搜索):各记一份,
 *     大战场那两条共用同一份资源的位图图层一起缩放。
 * 快照按「动画:分段」只采一次:出厂数据在运行期不会被其它编辑改到 ks.s。 */
const iconScaleOriginal = new Map<string, { ind: number; a: number; k: any }[]>();
const iconScaleValues = new Map<string, number>(); // `${动画key}:${分段}` → 系数
const ICON_SCALE_MIN = 0.1;
const ICON_SCALE_MAX = 3;

function iconScaleKey(scope: IconScope, key: string = currentAnimKey): string {
  return key + ':' + scope;
}

/* 该动画/分段当前生效的系数(没设置过 = 1) */
function getIconScale(scope: IconScope = iconScope, key: string = currentAnimKey): number {
  return iconScaleValues.get(iconScaleKey(scope, key)) ?? 1;
}

/* 某个数据对象里能缩放的图标图层(与「图标选择」认的是同一个图标位) */
function iconScaleLayersOf(data: any, key: string = currentAnimKey): any[] {
  const out: any[] = [];
  if (!data) return out;
  if (key === 'itemsearch') {
    if (!itemSearchIconRefId) return out;
    walkEditableLayers(data, (l) => {
      if (l?.ty === 2 && !isSeqLayer(l) && l.refId === itemSearchIconRefId) out.push(l);
    });
    return out;
  }
  if (key === 'exposed') {
    const main = findLayerInData(data, 5);
    if (main?.ty === 2) out.push(main);
    if (isMergedNext(data)) {
      const next = findLayerInData(data, 105);
      if (next?.ty === 2) out.push(next);
    }
    return out;
  }
  // 其余单图标位动画:位图图层就是图标位(大战场有两条共用同一资源,一并收进来)
  walkEditableLayers(data, (l) => {
    if (l?.ty === 2 && !isSeqLayer(l)) out.push(l);
  });
  return out;
}

/* 首次载入时采集出厂 ks.s。已采过就跳过:之后的 data 里可能已经带着缩放值,
 * 再采一次会把「缩放后的值」当成出厂值,滑杆回 100% 也回不到原样。 */
function captureIconScaleOriginals(data: any = currentData): void {
  if (!data) return;
  const key = currentAnimKey;
  const take = (scope: IconScope, layers: any[]) => {
    const id = iconScaleKey(scope, key);
    if (iconScaleOriginal.has(id)) return;
    const snaps = layers
      .filter((l) => l?.ks?.s && typeof l.ind === 'number')
      .map((l) => ({
        ind: l.ind,
        a: Number(l.ks.s.a) === 1 ? 1 : 0,
        k: JSON.parse(JSON.stringify(l.ks.s.k)),
      }));
    if (snaps.length) iconScaleOriginal.set(id, snaps);
  };
  if (key === 'exposed') {
    take('main', [findLayerInData(data, 5)]);
    if (isMergedNext(data)) take('next', [findLayerInData(data, 105)]);
  } else if (isSingleIconScope(key)) {
    take('main', iconScaleLayersOf(data, key));
  }
}

/* 把系数写进图层 ks.s:静态值直接乘;带关键帧的逐帧乘(保留曲线、时刻与 z 分量)。 */
function writeIconScale(layer: any, factor: number, snap: { a: number; k: any }): void {
  const s = layer?.ks?.s;
  if (!s || !Array.isArray(snap.k)) return;
  const scaled = (v: any) => {
    if (!Array.isArray(v)) return v;
    const out = v.slice();
    out[0] = Number(v[0]) * factor;
    out[1] = Number(out.length > 1 ? v[1] : v[0]) * factor;
    return out;
  };
  s.a = snap.a;
  if (snap.a === 1) {
    s.k = JSON.parse(JSON.stringify(snap.k)).map((kf: any) => {
      if (kf && Array.isArray(kf.s)) kf.s = scaled(kf.s);
      return kf;
    });
  } else {
    s.k = scaled(snap.k);
  }
}

/* 把当前动画(位置暴露按分段)的缩放系数写回数据;幂等,可在每次载入/重建前调用。 */
function applyIconScaleToData(data: any = currentData): void {
  if (!data) return;
  const key = currentAnimKey;
  const applyScope = (scope: IconScope, layers: any[]) => {
    const snaps = iconScaleOriginal.get(iconScaleKey(scope, key));
    if (!snaps) return;
    const factor = getIconScale(scope, key);
    for (const snap of snaps) {
      const layer = layers.find((l) => l?.ind === snap.ind) ?? findLayerInData(data, snap.ind);
      if (layer) writeIconScale(layer, factor, snap);
    }
  };
  if (key === 'exposed') {
    applyScope('main', [findLayerInData(data, 5)]);
    if (isMergedNext(data)) applyScope('next', [findLayerInData(data, 105)]);
    return;
  }
  if (isSingleIconScope(key)) applyScope('main', iconScaleLayersOf(data, key));
}

/* 切换「显示图标」：隐藏时把图标层透明度改成动画关键帧、把文字及其底框父级移到画布中心；
 * 恢复时写回 captureIconState 捕获的原值（而非就地增减，重复调用不会累积偏移）。
 * rerender=false 用于「批量改完数据再统一重建」的场景，避免重建多次。 */
function setIconVisible(visible: boolean, rerender = true) {
  iconVisible = visible;
  // 居中微调组件仅在取消显示图标(图标隐藏)后出现;恢复显示图标时收回
  iconNudgeRow.hidden = iconVisible;
  if (!currentData) return;
  const iconInds = [5];
  const textInds = [4];
  if (isMergedNext(currentData)) {
    iconInds.push(105);
    textInds.push(104);
  }
  for (const ind of iconInds) {
    const layer = findLayerByInd(currentData.layers, ind);
    const o = layer?.ks?.o;
    if (!o) continue;
    if (visible) {
      const orig = iconOpacityOriginal.get(ind);
      if (orig) {
        o.a = orig.a;
        o.k = JSON.parse(JSON.stringify(orig.k));
      }
    } else {
      o.a = 1;
      o.k = [{ t: 0, s: [0] }];
    }
  }
  for (const ind of textInds) {
    const layer = findLayerByInd(currentData.layers, ind);
    const p = layer?.ks?.p;
    if (!(p && p.a === 0 && Array.isArray(p.k))) continue;
    if (visible) {
      const orig = textPosXOriginal.get(ind);
      if (orig !== undefined) p.k[0] = orig;
    } else {
      // 画面中心:1920(3840 宽画布)+ 手动微调(见 iconCenterNudge 注释)。
      p.k[0] = 1920 + iconCenterNudge;
    }
  }
  // 底框整组随文字回中:从捕获的原值按偏移量取绝对值,重复触发(隐藏状态下重建等)
  // 不会累积偏移。
  for (const [ind, shift] of PLATE_PARENT_X_SHIFT) {
    const layer = findLayerByInd(currentData.layers, ind);
    const p = layer?.ks?.p;
    if (!(p && p.a === 0 && Array.isArray(p.k))) continue;
    const orig = plateParentXOriginal.get(ind);
    if (orig === undefined) continue;
    p.k[0] = visible ? orig : orig + shift + iconCenterNudge;
  }
  if (rerender) reRenderPreservingState();
}

chkIcon.addEventListener('change', () => setIconVisible(chkIcon.checked));
/* 「报酬信息」统一开关(仅任务弹窗动画):勾选/取消后重建动画(数据里的 hd 已改) */
chkMissionReward.addEventListener('change', () => setMissionRewardVisible(chkMissionReward.checked));

/* 「图标不透明度」滑块(任务弹窗动画):复用图片/文字/形状列表那套 .o-slider 处理,
 * 只把根节点换成图标区块 —— 滑块是静态 DOM,模块加载时绑定一次即可,不会重复挂监听。 */
bindOpacitySliders(iconOpacityRow);

/* 图标大小滑杆:拖动时改数据并走节流重建,画面持续跟着变;「重置」回到 100%。
 * 位置暴露在「二次扫描」选项卡下且尚未合并时,先记下系数 —— 开启二次扫描后 loadData 会自动应用。 */
iconScaleSlider.addEventListener('input', () => {
  const pct = Number(iconScaleSlider.value);
  iconScaleVal.textContent = pct + '%';
  iconScaleValues.set(iconScaleKey(iconScope), pct / 100);
  applyIconScaleToData(currentData);
  scheduleHotRebuild();
});
document.getElementById('btnIconScaleReset')?.addEventListener('click', () => {
  iconScaleValues.set(iconScaleKey(iconScope), 1);
  const pct = 100;
  if (iconScaleSlider.value !== String(pct)) iconScaleSlider.value = String(pct);
  iconScaleVal.textContent = pct + '%';
  syncRangeFill(iconScaleSlider);
  applyIconScaleToData(currentData);
  scheduleHotRebuild();
});

/* 居中微调按钮:±1px(合成单位),重置归零 */
document.getElementById('btnNudgeL')?.addEventListener('click', () => changeIconNudge(-1));
document.getElementById('btnNudgeR')?.addEventListener('click', () => changeIconNudge(1));
document.getElementById('btnNudgeReset')?.addEventListener('click', () => changeIconNudge(-iconCenterNudge));
// 初始化微调数值的显示（模块加载时同步一次，否则面板会显示为空）
{
  const v = document.getElementById('iconNudgeVal');
  if (v) v.textContent = iconCenterNudge + ' px';
}

/* 内置图标素材按动画区分:
 *  • 位置暴露动画用 animations/animation_2/icon 下的干员技能图标(ICON_OPTIONS);
 *  • 任务弹窗动画用 animations/animation_4/icon 下的图标(MISSION_ICON_OPTIONS);
 *  • 大战场弹窗动画用动画自己素材目录里的几张图标(BATTLEFIELD_ICON_OPTIONS);
 *  • 撤离点开启动画同样用动画自己素材目录里的几张图标(EVACPOINT_ICON_OPTIONS);
 *  • 首领入侵/曼德尔砖标题动画同样用动画自己素材目录里的可换图(MANDELBRICK_ICON_OPTIONS);
 *  • 物品搜索动画同样用动画自己素材目录里的单图(itemSearchIconOptions,载入后按数据拼,
 *    195 张放大镜序列帧与整幅背景都不进列表)。
 * 用户上传的自定义图标对这几套动画都可见,排在前面便于一眼看到自己加的那张。 */
function builtinIconOptions(): { name: string; url: string }[] {
  if (currentAnimKey === 'battlefield') return BATTLEFIELD_ICON_OPTIONS;
  if (currentAnimKey === 'evacpoint') return EVACPOINT_ICON_OPTIONS;
  if (currentAnimKey === 'mandelbrick') return MANDELBRICK_ICON_OPTIONS;
  if (currentAnimKey === 'itemsearch') return itemSearchIconOptions;
  return currentAnimKey === 'mission' ? MISSION_ICON_OPTIONS : ICON_OPTIONS;
}
function allIconOptions() {
  return [...customIcons, ...builtinIconOptions()];
}

/* 图标显示名:去掉扩展名(Hero_Sp_03.webp → Hero_Sp_03) */
function iconDisplayName(name: string) {
  return name.replace(/\.(png|jpe?g|webp|gif)$/i, '');
}

function findIconOption(name: string) {
  return allIconOptions().find((o) => o.name === name);
}

/* 某段实际生效的图标名:二次扫描在「跟随位置暴露」时取位置暴露的值;
 * 任务弹窗 / 大战场弹窗 / 撤离点开启 / 首领入侵标题 / 物品搜索动画与分段无关,恒取它们自己的选择。 */
function effectiveIconName(scope: IconScope): string {
  if (currentAnimKey === 'battlefield') return iconBattlefieldName;
  if (currentAnimKey === 'evacpoint') return iconEvacPointName;
  if (currentAnimKey === 'mandelbrick') return iconMandelBrickName;
  if (currentAnimKey === 'itemsearch') return iconItemSearchName;
  if (currentAnimKey === 'mission') return iconMissionName;
  if (scope === 'main') return iconMainName;
  return followMainIcon ? iconMainName : iconNextName;
}

function effectiveIconUrl(scope: IconScope) {
  return findIconOption(effectiveIconName(scope))?.url ?? '';
}

/* 把某条资源指向打包后的 url：必须同时把 u 置空、e 置 1，lottie 才会把 p 当成完整地址；
 * 否则它会按 u+p 去拼路径，或把 data URI 再当 base64 解码一次。
 * 返回是否命中资源 —— 资源 id 不存在时调用方需要知道这次改写没生效。 */
function setAssetImageUrl(data: any, id: string, url: string): boolean {
  const asset = (data?.assets ?? []).find((a: any) => a.id === id);
  if (!asset) return false;
  asset.p = url;
  asset.u = '';
  asset.e = 1;
  return true;
}

/* 把某段选定的图标写入该段的所有相关数据对象。
 * 只认「位置暴露动画」的两个数据对象:切换动画的瞬间 currentData 可能仍是撤离动画,
 * 而它的资源 id 也叫 image_0,误写会改坏撤离动画的图标。合并后的数据与 animation2Data
 * 是同一个对象(见 chkNextScan / switchAnimation),因此写它就等于写 currentData。 */
/* 返回是否有资源被实际改写（调用方据此决定要不要重建动画）。 */
function applyIconUrlToScope(scope: IconScope, url: string): boolean {
  if (!url) return false;
  let updated = false;
  // 任务弹窗动画只有一个图标位:写到它自己数据里那张位图图层引用的资源上
  if (currentAnimKey === 'mission') {
    const layer = iconLayerOf(missionData, 'mission');
    if (layer?.refId && setAssetImageUrl(missionData, layer.refId, url)) updated = true;
    return updated;
  }
  /* 大战场弹窗动画:数据里有两条位图图层(ind 5 / ind 6),引用的是同一份资源(image_0)。
   * 按「所有 ty:2 非序列图层引用的资源」去重后逐个改写 —— 重新导出换了资源 id / 加减图层都不会漏改。 */
  if (currentAnimKey === 'battlefield') {
    const ids = new Set<string>();
    for (const l of battlefieldData?.layers ?? []) {
      if (l?.ty === 2 && !isSeqLayer(l) && typeof l.refId === 'string') ids.add(l.refId);
    }
    for (const id of ids) if (setAssetImageUrl(battlefieldData, id, url)) updated = true;
    return updated;
  }
  /* 撤离点开启动画:与大战场同形 —— 唯一(或若干)ty:2 位图图层引用同一份资源,
   * 按 refId 去重后逐个改写,重新导出换了资源 id / 加减图层都不会漏改。 */
  if (currentAnimKey === 'evacpoint') {
    const ids = new Set<string>();
    for (const l of evacPointData?.layers ?? []) {
      if (l?.ty === 2 && !isSeqLayer(l) && typeof l.refId === 'string') ids.add(l.refId);
    }
    for (const id of ids) if (setAssetImageUrl(evacPointData, id, url)) updated = true;
    return updated;
  }
  /* 首领入侵/曼德尔砖标题动画:与撤离点开启同形 —— ty:2 位图图层引用的资源,
   * 按 refId 去重后逐个改写,重新导出换了资源 id / 加减图层都不会漏改。
   * 这条动画的立绘还能调色(见 applyMandelBrickTint),所以写地址时要带上着色记录,
   * 否则每次切回这套动画都会把颜色冲回原图。 */
  if (currentAnimKey === 'mandelbrick') {
    const ids = new Set<string>();
    for (const l of mandelBrickData?.layers ?? []) {
      if (l?.ty === 2 && !isSeqLayer(l) && typeof l.refId === 'string') ids.add(l.refId);
    }
    for (const id of ids) {
      const key = imageAssetTintKey(id);
      const tint = mandelbrickTintHex.get(key);
      const rec = mandelbrickTintedUri.get(key);
      if (tint && rec && rec.original === url && rec.hex === tint) {
        /* 图标没换、颜色也没变(典型场景:切走再切回来):把上次的着色结果写回去 */
        if (setAssetImageUrl(mandelBrickData, id, rec.uri)) updated = true;
      } else {
        /* 换成别的图标(或记录对不上):旧着色作废,新图先按原色显示 */
        if (tint) {
          mandelbrickTintHex.delete(key);
          mandelbrickOriginalUri.delete(key);
          mandelbrickTintedUri.delete(key);
        }
        if (setAssetImageUrl(mandelBrickData, id, url)) updated = true;
      }
    }
    return updated;
  }
  /* 物品搜索动画:唯一那个图标位在预合成 comp_1 里(顶层没有 ty:2 图层),所以写的是
   * 载入时认出来的那个资源 id(itemSearchIconRefId),而不是"遍历顶层位图层"。 */
  if (currentAnimKey === 'itemsearch') {
    if (itemSearchIconRefId && setAssetImageUrl(itemSearchData, itemSearchIconRefId, url)) updated = true;
    return updated;
  }
  if (scope === 'main') {
    // 位置暴露(主段):资源恒为 image_0。注意不能顺带写 image_0_n ——那是第二段的资源
    if (setAssetImageUrl(animation2Data, 'image_0', url)) updated = true;
  } else {
    // 二次扫描:源数据(未合并)里叫 image_0,合并后被 prepareNextData 重命名为 image_0_n。
    // 两者是各自独立的资源,必须分别写;绝不能写 animation2Data.image_0(那是一次的图标)
    if (setAssetImageUrl(animation2NextData, 'image_0', url)) updated = true;
    if (setAssetImageUrl(animation2Data, 'image_0_n', url)) updated = true;
  }
  return updated;
}

/* 按当前状态刷新两段图标资源。两段都写:即便处于「跟随」状态,二次扫描资源也要对齐,
 * 否则取消跟随、或关闭再开启二次扫描时第二段会退回内置 PNG。 */
function applyIconsToData(): boolean {
  // 单图标位动画(任务弹窗 / 大战场弹窗 / 撤离点开启 / 首领入侵标题 / 物品搜索)只有一个图标位,写一次即可
  if (isSingleIconScope()) return applyIconUrlToScope('main', effectiveIconUrl('main'));
  let updated = false;
  if (applyIconUrlToScope('main', effectiveIconUrl('main'))) updated = true;
  if (applyIconUrlToScope('next', effectiveIconUrl('next'))) updated = true;
  return updated;
}

/* 选中某段的图标。在「二次扫描」页点选图标即视为单独指定,自动取消「跟随位置暴露」 */
function setIconForScope(scope: IconScope, name: string) {
  if (!findIconOption(name)) return;
  if (currentAnimKey === 'battlefield') {
    iconBattlefieldName = name; // 单图标位:没有分段与跟随
  } else if (currentAnimKey === 'evacpoint') {
    iconEvacPointName = name; // 单图标位:没有分段与跟随
  } else if (currentAnimKey === 'mandelbrick') {
    iconMandelBrickName = name; // 单图标位:没有分段与跟随
  } else if (currentAnimKey === 'itemsearch') {
    iconItemSearchName = name; // 单图标位:没有分段与跟随
  } else if (currentAnimKey === 'mission') {
    iconMissionName = name;
  } else if (scope === 'main') {
    iconMainName = name;
    if (followMainIcon) iconNextName = name; // 跟随中:顺带记录,取消跟随后仍显示同一图标
  } else {
    iconNextName = name;
    if (followMainIcon) {
      followMainIcon = false; // 为二次扫描单独指定 → 不再跟随
      chkFollowMainIcon.checked = false;
    }
  }
  /* 首领入侵标题动画换图时,立绘的着色记录会作废(见 applyIconUrlToScope 的 mandelbrick 分支):
   * 先记下当前是否着过色,换完再重画「图片图层」让取色器回到白色,并说明一句。 */
  const hadMandelTint = currentAnimKey === 'mandelbrick' && mandelbrickTintHex.size > 0;
  applyIconsToData();
  const lostMandelTint = hadMandelTint && mandelbrickTintHex.size === 0;
  syncIconScopeUI();
  if (currentAnimKey === 'mandelbrick' && !imageSection.hidden) renderImageList(currentData);
  refreshBattlefieldPresetHighlight(); // 换了图标 → 预设高亮可能要跟着变
  reRenderPreservingState();
  if (lostMandelTint) setStatus('已换图:图标颜色恢复原始素材色,可重新调色');
}

/* 切换图标选项卡（位置暴露 / 二次扫描）：只刷新 UI，不改数据也不重建动画 */
function setIconScope(scope: IconScope) {
  if (iconScope === scope) return;
  iconScope = scope;
  syncIconScopeUI();
}

/* 同步「图标不透明度」行(仅任务弹窗动画):图标是普通位图图层,滑块直接改它的图层不透明度。
 * data-ind 每次按当前图层重写 —— 滑块是静态 DOM(不随列表重建),靠它把两次载入区分开;
 * .o-slider 的输入处理由 bindOpacitySliders 统一绑定(模块加载时绑一次即可)。 */
function syncIconOpacityRow(data: any = currentData) {
  // 只对任务弹窗动画生效:位置暴露动画的位图图层(百叶窗.png 等)走「图片图层」列表,
  // 不能凭「数据里有位图图层」就把这一行显示出来。
  if (currentAnimKey !== 'mission') {
    iconOpacityRow.hidden = true;
    return;
  }
  const layer = iconLayerOf(data, 'mission');
  iconOpacityRow.hidden = !layer;
  if (!layer) return;
  const v = getLayerOpacity(layer);
  iconOpacitySlider.dataset.ind = String(layer.ind);
  iconOpacitySlider.value = String(v);
  iconOpacityVal.textContent = v + '%';
}

/* ---------- 任务弹窗动画:「报酬信息」统一显隐 ----------
 * 「预期报酬」「数字」与货币图标在画面上是同一条报酬文案(文字 + 金额 + 币种图标),
 * 这里把它们当成一组,用一个开关统一显隐。
 *
 * 为什么用图层的 hd(隐藏)标记,而不是像位置暴露动画的 setIconVisible 那样把不透明度压成 0:
 *   • 这三个图层在侧栏各有**独立的不透明度滑块**(两个文字层在「文字图层」列表、图标在「图标不透明度」),
 *     靠改不透明度来隐藏,用户一碰滑块就会把隐藏状态冲掉;
 *   • 隐藏前用户调好的不透明度也会被覆盖 —— hd 则完全不动 o,重新勾选即原样恢复;
 *   • hd 只在 lottie 构建时跳过该图层(buildItem),其余字段一个不碰,风险最小。
 * 侧栏各列表的遍历(walkEditableLayers)不过滤 hd,所以隐藏后三者仍留在列表里,
 * 文案 / 颜色 / 不透明度都照常可编辑,只是画面不显示 —— 这正是「设置都保留」的含义。 */
const MISSION_REWARD_TEXT_NAMES = ['预期报酬', '数字'];
/* 当前是否显示(默认显示)。存在模块级而不是挂在数据上:切换动画时数据对象会保留,
 * 但重新勾选/取消时要以这个为准,避免「数据里没 hd 但开关是关的」这种不一致。 */
let missionRewardShown = true;

/* 收集这一组的三个图层:两个按名字找的文字层 + 任务弹窗动画唯一的那张位图(图标层)。
 * 用名字而不是写死 ind:重新导出后 ind 可能变,名字是稳定的。 */
function missionRewardLayers(data: any = currentData): any[] {
  if (!data) return [];
  const out: any[] = [];
  for (const nm of MISSION_REWARD_TEXT_NAMES) {
    const l = (data.layers ?? []).find((x: any) => x.nm === nm);
    if (l) out.push(l);
  }
  const icon = iconLayerOf(data, 'mission');
  if (icon) out.push(icon);
  return out;
}

/* 应用显隐。rerender=false 用于「批量改完数据再统一重建」的场景(如 switchAnimation 里
 * 在 loadData 之前先把状态落实,避免重建两次)。 */
function setMissionRewardVisible(visible: boolean, rerender = true) {
  missionRewardShown = visible;
  if (currentData && currentAnimKey === 'mission') {
    for (const l of missionRewardLayers()) {
      if (visible) delete l.hd;
      else l.hd = true;
    }
  }
  if (rerender) reRenderPreservingState();
}

/* 同步选项卡 / 缩略图 / 跟随开关 / 二次扫描提示,并重绘图标网格。
 * data 可显式传入「正在载入的数据」,避免切换动画瞬间用旧数据判断二次扫描是否已开启。 */
function syncIconScopeUI(data: any = currentData) {
  /* 位置暴露动画有两个图标位(选项卡 + 跟随开关),任务弹窗动画只有一个:UI 按当前动画整体切换。
   * 「显示图标」开关与居中微调只服务于位置暴露(隐藏图标要连带挪文字与底框),对其余动画隐藏。 */
  const multiScope = iconToggleApplies();
  iconToggleRow.hidden = !multiScope;
  iconScopeTabs.hidden = !multiScope;
  iconScopeHint.hidden = true;
  if (!multiScope) {
    iconFollowRow.hidden = true;
    iconNudgeRow.hidden = true;
    /* 注意:这里不动 chkIcon 的勾选状态。「显示图标」是位置暴露动画自己的设置,取消勾选后
     * 数据会被就地改成「图标透明 + 文字回中」;若在别的动画里把它重置成勾选态,切回位置暴露时
     * loadData 就不会再应用隐藏(见那里的 iconToggleApplies 判断),数据和开关就会对不上。
     * 保持原样即可:这个开关对其它动画不显示、也不生效。 */
  }
  const isNext = iconScope === 'next';
  iconScopeMain.classList.toggle('is-active', !isNext);
  iconScopeNext.classList.toggle('is-active', isNext);
  iconScopeMain.setAttribute('aria-selected', String(!isNext));
  iconScopeNext.setAttribute('aria-selected', String(isNext));
  if (multiScope) iconFollowRow.hidden = !isNext;
  chkFollowMainIcon.checked = followMainIcon;
  // 缩略图与名称就地更新：src 相同时不重复赋值，避免浏览器重新加载同一张图造成闪烁
  const setPick = (thumb: HTMLImageElement, label: HTMLElement, name: string) => {
    const opt = findIconOption(name);
    if (!opt) return;
    if (thumb.getAttribute('src') !== opt.url) thumb.src = opt.url;
    label.textContent = iconDisplayName(opt.name);
  };
  setPick(iconScopeThumbMain, iconScopeNameMain, effectiveIconName('main'));
  setPick(iconScopeThumbNext, iconScopeNameNext, effectiveIconName('next'));
  // 二次扫描尚未开启(数据未合并)时给出提示:设置会保留,开启后自动生效
  const nextReady = isMergedNext(data);
  if (multiScope && isNext && !nextReady) {
    iconScopeHint.hidden = false;
    iconScopeHint.textContent = '二次扫描尚未开启:这里的选择会保留,在上方「动画时长 → 二次扫描」勾选后自动生效。';
  }
  /* 图标大小滑杆:位置暴露跟着选项卡走(两段各记各的),其余动画只有一个图标位 */
  const scalePct = Math.round(getIconScale(iconScope) * 100);
  if (iconScaleSlider.value !== String(scalePct)) iconScaleSlider.value = String(scalePct);
  iconScaleVal.textContent = scalePct + '%';
  syncRangeFill(iconScaleSlider);
  syncIconOpacityRow(data);
  renderIconList();
}

// 重绘图标网格:列表随动画切换(位置暴露=技能图标;任务弹窗=哈夫币图标+技能图标),当前生效项标 is-active。
// 用 innerHTML 整体重建而不是局部 diff —— 条目数量级很小(内置 + 用户上传),重建成本可忽略。
function renderIconList() {
  const opts = allIconOptions();
  const activeName = effectiveIconName(iconScope);
  const following = !isSingleIconScope() && iconScope === 'next' && followMainIcon;
  iconCount.textContent = '· ' + opts.length + ' 个' + (following ? ' · 跟随位置暴露' : '');
  iconList.innerHTML = opts
    .map(
      (opt) =>
        '<li class="icon-item' + (opt.name === activeName ? ' is-active' : '') + '" data-name="' + esc(opt.name) + '">' +
        '<img class="icon-thumb" src="' + opt.url + '" alt="' + esc(opt.name) + '" loading="lazy" />' +
        '<span class="icon-name">' + esc(iconDisplayName(opt.name)) + '</span>' +
        '</li>'
    )
    .join('');
  iconList.querySelectorAll<HTMLLIElement>('.icon-item').forEach((li) => {
    li.addEventListener('click', () => {
      const name = li.dataset.name;
      if (!name) return;
      // 二次扫描页在「跟随」状态下点中同一个图标也要落成单独指定(用户意图是固定下来);
      // 任务弹窗动画没有「跟随」概念,点中当前生效的那一项直接忽略。
      const alreadyActive = name === effectiveIconName(iconScope);
      const landingOnFollow = iconToggleApplies() && iconScope === 'next' && followMainIcon;
      if (alreadyActive && !landingOnFollow) return;
      setIconForScope(iconScope, name);
    });
  });
}

// 两个选项卡只切换 iconScope;缩略图、跟随开关、提示与列表统一由 syncIconScopeUI 刷新
iconScopeMain.addEventListener('click', () => setIconScope('main'));
iconScopeNext.addEventListener('click', () => setIconScope('next'));

/* 「二次扫描跟随位置暴露」开关:勾选后第二段立即改回与位置暴露相同 */
chkFollowMainIcon.addEventListener('change', () => {
  followMainIcon = chkFollowMainIcon.checked;
  if (followMainIcon) iconNextName = iconMainName;
  applyIconsToData();
  syncIconScopeUI();
  reRenderPreservingState();
  setStatus(followMainIcon ? '二次扫描图标已改为跟随位置暴露' : '二次扫描图标已独立:可单独选择或上传');
});

/* 用户上传自定义图标:读取为 data URL,加入列表并应用到当前选项卡对应的段 */
iconFile.addEventListener('change', () => {
  const file = iconFile.files?.[0];
  iconFile.value = ''; // 允许重复选择同一文件
  if (!file) return;
  // 上限 2MB:上传的图标会以 data URL 形式写进动画数据(每次应用、每次导出都要重新解析),
  // 存成 base64 还会比原文件大约 1/3,过大既拖慢渲染也让导出产物变重
  if (file.size > 2 * 1024 * 1024) {
    setStatus('图标过大:请上传 ≤2MB 的图片', true);
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const url = String(reader.result ?? '');
    if (!url.startsWith('data:image/')) {
      setStatus('不支持的文件类型', true);
      return;
    }
    const base = iconDisplayName(file.name) || '自定义图标';
    // 显示名去重(与内置/已上传图标同名时追加序号),避免列表里出现两个同名项
    const taken = new Set(allIconOptions().map((o) => iconDisplayName(o.name)));
    let name = base;
    let n = 2;
    while (taken.has(iconDisplayName(name))) name = base + ' (' + n++ + ')';
    customIcons.unshift({ name, url });
    setIconForScope(iconScope, name);
    const where = isSingleIconScope()
      ? (currentAnimKey === 'battlefield' ? '大战场弹窗动画'
        : currentAnimKey === 'evacpoint' ? '撤离点开启动画'
        : currentAnimKey === 'mandelbrick' ? '首领入侵/曼德尔砖标题动画'
        : currentAnimKey === 'itemsearch' ? '物品搜索动画' : '任务弹窗动画')
      : iconScope === 'next' ? '二次扫描' : '位置暴露';
    setStatus('已应用自定义图标「' + iconDisplayName(name) + '」到' + where);
  };
  reader.onerror = () => setStatus('读取图片失败', true);
  reader.readAsDataURL(file);
});

/* ---------- 音效:上传 / 试听 / 音量 ----------
 * 一张卡片回答三件事:现在用的是哪段音效、能不能换一段、它有多响。
 *
 * 平台差异只在这三处(其余逻辑完全共用):
 *   · 入口:桌面除了点选还能把文件拖进卡片;手机只有系统文件选择器
 *     (accept 里**不写 capture**,写了安卓会跳相机,用户就选不到音乐了)。
 *   · 体积上限:手机 8MB / 桌面 24MB —— 解码后的 PCM 是原文件的十倍量级,
 *     旧机上"30MB 的音频"光解码峰值就能把标签页顶掉。
 *   · 文案:手机的说明里不出现"拖进来"。
 * 同一个 Blob URL 同时喂预览与导出,同一份 audioGain 同时管两边的音量 —— 只有一条口径。 */
let audioPreviewNode: AudioBufferSourceNode | null = null;
let audioPreviewGain: GainNode | null = null;
/** 连续选文件的竞态保护:后一次选择必须顶掉前一次还在解码的结果 */
let audioLoadSeq = 0;

function audioSizeLimit(): number { return IS_MOBILE ? 8 * 1024 * 1024 : 24 * 1024 * 1024; }
function audioTimeText(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const s = Math.round(sec);
  return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
}
function audioSizeText(bytes: number): string {
  if (!bytes) return '';
  return bytes >= 1024 * 1024
    ? (bytes / 1048576).toFixed(1) + 'MB'
    : Math.max(1, Math.round(bytes / 1024)) + 'KB';
}
function audioDisplayName(name: string): string {
  return (name || '音效').replace(/\.[^.]+$/, '').slice(0, 40) || '音效';
}

function stopAudioPreview(): void {
  const node = audioPreviewNode;
  const gain = audioPreviewGain;
  audioPreviewNode = null;
  audioPreviewGain = null;
  if (node) {
    try { node.onended = null; node.stop(); } catch { /* 已经播完了 */ }
    try { node.disconnect(); } catch { /* 忽略 */ }
  }
  if (gain) { try { gain.disconnect(); } catch { /* 忽略 */ } }
}

/** 卡片读数。切动画 / 上传 / 恢复内置 / 改音量之后都要调一次(它自己不做任何动画)。 */
function syncAudioUI(): void {
  if (!audioSection) return;
  const user = userAudioOf(currentAnimKey);
  const builtin = builtinAudioUrlOf(currentAnimKey);
  audioBadge.textContent = user ? '自定义' : builtin ? '内置' : '无音效';
  audioBadge.classList.toggle('is-user', !!user);
  audioName.textContent = user
    ? user.name
    : builtin ? (animDef(currentAnimKey)?.label ?? '') + ' · 出厂音效' : '这套动画出厂没有音效';
  audioMeta.textContent = user
    ? [audioTimeText(user.duration), audioSizeText(user.size)].filter(Boolean).join(' · ')
    : '';
  audioCount.textContent = user ? '· 自定义' : builtin ? '· 内置' : '· 无';
  btnAudioReset.hidden = !user;
  btnAudioTry.disabled = !(user || builtin);
  btnAudioTry.textContent = audioPreviewNode ? '停止' : '试听';
  audioGainRange.value = String(Math.round(audioGain * 100));
  audioGainVal.textContent = Math.round(audioGain * 100) + '%';
  syncRangeFill(audioGainRange);
  audioDrop.classList.toggle('is-user', !!user);
  const mb = Math.round(audioSizeLimit() / 1048576);
  audioNote.textContent = IS_MOBILE
    ? '支持 MP3 / WAV / M4A / OGG,不超过 ' + mb + 'MB;点「上传音效」从系统文件里选。'
    : '支持 MP3 / WAV / M4A / OGG / FLAC,不超过 ' + mb + 'MB;也可以把文件直接拖进这张卡片。';
}

/** 上传一段音效:解码(顺带量出时长)→ 存进内存 → 写进数据 → 重建预览实例 */
async function setUserAudioFromFile(file: File | null | undefined): Promise<void> {
  if (!file) return;
  /* 类型判定放宽到扩展名:部分安卓文件选择器给的 MIME 是 application/octet-stream,
   * 甚至空串(实测 MIUI / ColorOS 上 .m4a 就是这样),只看 type 会把正常文件挡掉。 */
  const okType = /^audio\//i.test(file.type) || /\.(mp3|wav|m4a|aac|ogg|oga|flac|opus|weba)$/i.test(file.name);
  if (!okType) { setStatus('不是音频文件:请选 MP3 / WAV / M4A / OGG', true); return; }
  const limit = audioSizeLimit();
  if (file.size > limit) {
    setStatus('音效文件太大(' + audioSizeText(file.size) + '):上限 ' + Math.round(limit / 1048576) + 'MB', true);
    return;
  }
  const seq = ++audioLoadSeq;
  const url = URL.createObjectURL(file);
  const name = audioDisplayName(file.name);
  setStatus('正在解码音效「' + name + '」…');
  /* 解码同时把 AudioBuffer 塞进缓存(decodeAudioAsset 的副作用),预览随后直接复用。
   * 12s 上限:损坏文件在老 WebView 上 decodeAudioData 可能永不回调。 */
  const buffer = await new Promise<AudioBuffer | null>((resolve) => {
    let settled = false;
    const done = (b: AudioBuffer | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(b);
    };
    const timer = window.setTimeout(() => done(null), 12000);
    void decodeAudioAsset(url).then(done, () => done(null));
  });
  if (seq !== audioLoadSeq) { URL.revokeObjectURL(url); return; }
  if (!buffer) {
    URL.revokeObjectURL(url);
    setStatus('这段音频解不开(格式不支持或文件损坏)—— 换一个 MP3 / WAV 试试', true);
    syncAudioUI();
    return;
  }
  const prev = userAudioOf(currentAnimKey);
  userAudioByAnim.set(currentAnimKey, { name, url, duration: buffer.duration, size: file.size });
  if (prev) {
    audioBufferCache.delete(prev.url);
    URL.revokeObjectURL(prev.url);
  }
  stopAudioPreview();
  applyAudioToData(currentData);
  syncAudioUI();
  setStatus('音效已换成「' + name + '」· ' + audioTimeText(buffer.duration)
    + '(比画面短的部分自动补静音,长的按画面时长截断)');
  /* 音频层是实例构建时建的:不重建就听不到新音效。重建保留当前帧与播放状态 */
  reRenderPreservingState();
}

/** 丢掉上传的音效,恢复这套动画自带的音效(没有自带音效的动画等于静音) */
function clearUserAudio(rebuild = true): void {
  const prev = userAudioOf(currentAnimKey);
  if (!prev) return;
  userAudioByAnim.delete(currentAnimKey);
  audioBufferCache.delete(prev.url);
  URL.revokeObjectURL(prev.url);
  stopAudioPreview();
  applyAudioToData(currentData);
  syncAudioUI();
  if (rebuild) reRenderPreservingState();
  setStatus('已恢复「' + (animDef(currentAnimKey)?.label ?? '当前动画') + '」的出厂音效');
}

/** 试听:绕过动画,单独把当前音效按当前音量播一遍(再点一次停) */
async function toggleAudioPreview(): Promise<void> {
  if (audioPreviewNode) { stopAudioPreview(); syncAudioUI(); return; }
  const url = activeAudioUrlOf(currentAnimKey);
  if (!url) return;
  const ctx = getAudioCtx();
  if (!ctx) { setStatus('当前环境没有 WebAudio,无法试听(导出仍然会带音轨)', true); return; }
  if (ctx.state !== 'running') { try { await ctx.resume().catch(() => { /* 下面再判 */ }); } catch { /* 忽略 */ } }
  const buffer = await decodeAudioAsset(url);
  if (!buffer) { setStatus('试听失败:这段音频解不开', true); return; }
  if (ctx.state !== 'running') { setStatus('浏览器还没允许出声:先点一下页面再试听', true); return; }
  stopAudioPreview();
  const gain = ctx.createGain();
  gain.gain.value = audioLevel();
  const node = ctx.createBufferSource();
  node.buffer = buffer;
  node.connect(gain);
  gain.connect(ctx.destination);
  node.onended = () => {
    if (audioPreviewNode !== node) return;
    audioPreviewNode = null;
    audioPreviewGain = null;
    syncAudioUI();
  };
  node.start(0);
  audioPreviewNode = node;
  audioPreviewGain = gain;
  syncAudioUI();
}

audioFile?.addEventListener('change', () => {
  const file = audioFile.files?.[0];
  audioFile.value = ''; // 允许重复选同一个文件(换回上一版很常见)
  void setUserAudioFromFile(file);
});
btnAudioTry?.addEventListener('click', () => void toggleAudioPreview());
btnAudioReset?.addEventListener('click', () => { clearUserAudio(); });

/* 音量:input 只改内存与增益(预览当场变),change 才落盘 —— 拖动过程中不写 localStorage */
audioGainRange?.addEventListener('input', () => {
  audioGain = clampAudioGain(Number(audioGainRange.value) / 100);
  audioGainVal.textContent = Math.round(audioGain * 100) + '%';
  if (audioPreviewGain) audioPreviewGain.gain.value = audioLevel();
  applyAudioGainLive();
});
audioGainRange?.addEventListener('change', () => {
  saveAudioGain();
  devEvent('audio', 'gain=' + audioGain);
});

/* 桌面端拖放:从资源管理器把音频直接丢到卡片上。手机没有拖放,这段不会触发。
 * 必须 preventDefault + stopPropagation —— 图片编辑器的「拖背景图进来」挂在 document 上,
 * 不吃掉这次事件会被它接走(它会去当图片解析,然后报"不是图片")。 */
function hasFileDrag(e: DragEvent): boolean {
  const types = e.dataTransfer?.types;
  if (!types) return false;
  return Array.from(types as unknown as string[]).indexOf('Files') >= 0;
}
audioDrop?.addEventListener('dragenter', (e) => {
  if (!hasFileDrag(e)) return;
  e.preventDefault();
  audioDrop.classList.add('is-drop');
});
audioDrop?.addEventListener('dragover', (e) => {
  if (!hasFileDrag(e)) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  audioDrop.classList.add('is-drop');
});
audioDrop?.addEventListener('dragleave', (e) => {
  /* 进出子元素同样会派发 dragleave:只有真的离开卡片才收边 */
  const to = e.relatedTarget as Node | null;
  if (!to || !audioDrop.contains(to)) audioDrop.classList.remove('is-drop');
});
audioDrop?.addEventListener('drop', (e) => {
  if (!hasFileDrag(e)) return;
  e.preventDefault();
  e.stopPropagation();
  audioDrop.classList.remove('is-drop');
  void setUserAudioFromFile(e.dataTransfer?.files?.[0]);
});

/* ---------- 预设(大战场弹窗动画) ----------
 * 预设表来自 animations/animation_7/preset.txt(?raw 打包进 JS,不到 1KB)。格式是给人手维护的小 DSL:
 *   preset#1 {
 *     icon:27.png;                        // animations/animation_7/images/ 下的文件名
 *     name:"区域烟幕";                     // 预设名(侧栏列表上显示的就是它)
 *     title:"我军已呼叫烟幕";               // 写到「主标题」图层
 *     detail:"利用烟幕掩护,迅速隐蔽行动";   // 写到「内容」图层
 *   }
 * 解析写得比较宽松:块头 `preset#N { ... }` 里按 `键: 值;` 逐条取,值可以带双引号或单引号
 * (带引号时值里允许出现 `;` 和 `:`),键名大小写不敏感,多余字段忽略、缺字段留空、空块跳过。
 * 手工维护的文本文件不该因为一个笔误就让整块功能炸掉 —— 读不出来最多是那条预设少改一样东西。 */
type BattlefieldPreset = { name: string; icon: string; title: string; detail: string };

function parseBattlefieldPresets(raw: string): BattlefieldPreset[] {
  const out: BattlefieldPreset[] = [];
  for (const block of raw.matchAll(/preset\s*#?\s*\d*\s*\{([^}]*)\}/gi)) {
    const fields = new Map<string, string>();
    for (const f of block[1].matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(?:"([^"]*)"|'([^']*)'|([^;\r\n]*?))\s*;/g)) {
      fields.set(f[1].toLowerCase(), (f[2] ?? f[3] ?? f[4] ?? '').trim());
    }
    const preset = {
      name: fields.get('name') ?? '',
      icon: fields.get('icon') ?? '',
      title: fields.get('title') ?? '',
      detail: fields.get('detail') ?? '',
    };
    if (!preset.name && !preset.title && !preset.detail) continue; // 空块 / 全没读出来:跳过
    out.push(preset);
  }
  return out;
}

const BATTLEFIELD_PRESETS: BattlefieldPreset[] = parseBattlefieldPresets(battlefieldPresetRaw);

/* 定位「主标题 / 内容」这两个文字图层:优先按图层名(数据里就是这两个名字,而页面上的改字只改内容
 * 不改图层名),名字对不上时(例如从 AE 重新导出回了原文案)退回「按首个不透明度关键帧的时刻排序」——
 * 先淡入的当主标题、后淡入的当内容,与本套动画的出场顺序一致,所以重导出后预设照样能用。 */
function battlefieldTextLayers(data: any): { title: any | null; detail: any | null } {
  const texts = collectTextLayers(data);
  const findByName = (n: string) => {
    const hit = texts.find((t) => t.nm === n);
    return hit ? findLayerInData(data, hit.ind) : null;
  };
  const title = findByName('主标题');
  const detail = findByName('内容');
  if (title && detail) return { title, detail };
  const opacityStart = (l: any) => {
    const k = l?.ks?.o?.k;
    return Array.isArray(k) ? Math.min(...k.map((kf: any) => (typeof kf?.t === 'number' ? kf.t : Infinity))) : Infinity;
  };
  const ordered = texts
    .map((t) => findLayerInData(data, t.ind))
    .filter(Boolean)
    .sort((a, b) => opacityStart(a) - opacityStart(b));
  return { title: title ?? ordered[0] ?? null, detail: detail ?? ordered[1] ?? null };
}

/* 当前画面正等于哪一条预设(图标 + 两行文字全对上才算),用于高亮选中项。
 * 不做「记住上次点了哪条」的状态:手动改过文字 / 图标之后自然就匹配不上,高亮会自己消失。 */
function activeBattlefieldPresetIndex(): number {
  const data = battlefieldData;
  if (!data) return -1;
  const { title, detail } = battlefieldTextLayers(data);
  const t = title ? textOfLayer(title) : '';
  const d = detail ? textOfLayer(detail) : '';
  return BATTLEFIELD_PRESETS.findIndex(
    (p) => p.title === t && p.detail === d && p.icon === iconBattlefieldName);
}

/* 预设高亮只跟「图标 + 两行文字」有关:手改文字 / 换图标 / 重置文字之后都要刷新一次。
 * 只重画预设列表本身,不要顺手调 updateInfo() —— 那会重建整个侧栏,把用户正在输入的 textarea
 * 一起换掉,输入焦点与光标就飞了(所以手工编辑走这条轻量路径,套用预设才用 updateInfo)。 */
function refreshBattlefieldPresetHighlight() {
  if (!presetSection.hidden) renderBattlefieldPresets();
}

/* 预设列表默认**收起**:每条预设都带两行文案预览,5 条全铺开会占掉近半屏侧栏。
 * 折叠状态只记在内存里(会话内有效,与侧栏其它开关一致,不写 localStorage);
 * 收起时标题行右侧仍会显示状态提示(「当前:预设名」/「点开选择」),所以合上也一眼看得到。
 * 另外这一行的标题行是做成「卡片按钮」而不是灰标题的 —— 可点控件要一眼能找到(样式见 style.css)。 */
let presetExpanded = false;

/* 标题行右侧的状态提示:命中某条预设时显示「当前:预设名」(强调色),否则在收起状态下提示「点开选择」。
 * 展开且没命中时留空 —— 此时列表就在下面,不必再提示。 */
function updatePresetHint() {
  if (presetSection.hidden || !BATTLEFIELD_PRESETS.length) {
    presetHint.textContent = '';
    presetHint.classList.remove('is-current');
    return;
  }
  const active = activeBattlefieldPresetIndex();
  const current = active >= 0 ? (BATTLEFIELD_PRESETS[active].name || '预设 ' + (active + 1)) : '';
  presetHint.textContent = current ? '当前:' + current : (presetExpanded ? '' : '点开选择');
  presetHint.classList.toggle('is-current', !!current);
}

function syncPresetExpanded() {
  presetBody.hidden = !presetExpanded;
  presetToggle.setAttribute('aria-expanded', String(presetExpanded));
  presetToggle.classList.toggle('is-open', presetExpanded);
  updatePresetHint();
}
presetToggle.addEventListener('click', () => {
  presetExpanded = !presetExpanded;
  syncPresetExpanded();
});
syncPresetExpanded(); // 与 HTML 里的初始 hidden / aria-expanded 对齐(单一来源)

function renderBattlefieldPresets() {
  if (!BATTLEFIELD_PRESETS.length) {
    presetCount.textContent = '';
    presetList.innerHTML = '';
    updatePresetHint();
    return;
  }
  const active = activeBattlefieldPresetIndex();
  presetCount.textContent = '· ' + BATTLEFIELD_PRESETS.length + ' 个';
  updatePresetHint(); // 标题行右侧的「当前:预设名」/「点开选择」
  presetList.innerHTML = BATTLEFIELD_PRESETS.map((p, i) => {
    const url = BATTLEFIELD_ICON_OPTIONS.find((o) => o.name === p.icon)?.url ?? '';
    const name = p.name || '预设 ' + (i + 1);
    return (
      '<li class="preset-item' + (i === active ? ' is-active' : '') + '" data-index="' + i + '"' +
      ' title="套用预设「' + esc(name) + '」:图标 ' + esc(p.icon) + '">' +
      (url ? '<img class="preset-thumb" src="' + url + '" alt="" />' : '<span class="preset-thumb"></span>') +
      '<span class="preset-texts">' +
      '<span class="preset-name">' + esc(name) + '</span>' +
      '<span class="preset-sample">' + esc(p.title) + (p.detail ? '<br />' + esc(p.detail) : '') + '</span>' +
      '</span>' +
      '</li>'
    );
  }).join('');
  presetList.querySelectorAll<HTMLLIElement>('.preset-item').forEach((li) => {
    li.addEventListener('click', () => {
      const index = Number(li.dataset.index);
      if (index === activeBattlefieldPresetIndex()) return; // 已经就是这一条:不必重建
      applyBattlefieldPreset(index);
    });
  });
}

/* 套用一条预设:图标 + 两行文字一起改,最后只重建一次动画。
 * 图标文件名在素材目录里找不到时只跳过图标并在状态栏点名,文案照常写入 —— 用户改 preset.txt 时
 * 打错一个文件名,不该让整条预设失效。 */
function applyBattlefieldPreset(index: number) {
  const preset = BATTLEFIELD_PRESETS[index];
  const data = battlefieldData;
  if (!preset || !data) return;
  const { title, detail } = battlefieldTextLayers(data);
  const missed: string[] = [];
  if (preset.title && title) setLayerText(title, preset.title);
  else if (preset.title) missed.push('主标题图层');
  if (preset.detail && detail) setLayerText(detail, preset.detail);
  else if (preset.detail) missed.push('内容图层');
  const iconOpt = BATTLEFIELD_ICON_OPTIONS.find((o) => o.name === preset.icon);
  if (iconOpt) {
    iconBattlefieldName = iconOpt.name;
    applyIconsToData();
  } else if (preset.icon) {
    missed.push('图标 ' + preset.icon);
  }
  // 与「手改文字」走同一条收尾路径(这两个函数各自带动画判断,对这套动画是空操作)
  adaptDikuangWidth();
  adaptMaptitlePlateWidth();
  /* 重画侧栏:预设改了文案,「文字图层」的输入框要跟着显示新文案(不然输入框还停在旧文案上,
   * 与画面不一致);updateInfo 里也会顺带刷新预设高亮与图标列表之外的各列表。
   * 这里不是输入过程中,所以整块重画是安全的(与手改文字那条轻量路径不同,见 refreshBattlefieldPresetHighlight)。 */
  updateInfo(data);
  syncIconScopeUI(data); // 图标列表的选中态与缩略图(updateInfo 不管图标列表)
  const label = preset.name || '预设 ' + (index + 1);
  setStatus('已套用预设「' + label + '」' + (missed.length ? '(未找到:' + missed.join('、') + ')' : ''), missed.length > 0);
  reRenderPreservingState(); // 一次重建:文字与图标一起生效
}

/* 切换动画。
 * 数据包按需加载:仅首次进入该动画时才下载,期间显示加载浮层与实时进度,结束后关闭。
 * 加载方式完全来自注册项的 load()/loaded(),这里不再按 key 分支 —— 新增动画不需要动本函数。
 * 弹窗数据随动画一起换,并强制关闭弹窗、隐藏无关区块(弹窗 / 图片调色 / 图标 / 时长)。
 * 载入前先把「图标、图片调色」等用户设置写回数据,保证随后 loadData 构建出的动画直接用对资源。 */
async function switchAnimation(key: string) {
  const def = animDef(key);
  if (!def) return;
  /* 开发者日志:切动画是排查"渲染 / 数据 / 导出异常"时第一个要对的时间点 */
  devEvent('anim', 'switch key=' + key + ' name=' + def.label, undefined, 'info');
  // 数据按需加载:仅首次进入该动画时才动态下载其数据包(已加载则直接复用)。
  // 需要真正下载时显示加载浮层与实时进度条,完成后关闭。
  if (!def.loaded()) showDataLoading(def.label);
  try {
    await def.load((p) => setDataLoadingProgress(p));
  } finally {
    hideDataLoading();
  }
  if (!def.data()) return;
  currentAnimKey = key;
  // 记录「最近使用」并按实测数据校准卡片规格(都只影响选择器的展示)
  noteAnimUsed(key);
  measureAnim(def);
  // 弹窗数据随动画切换;切换后默认关闭弹窗
  popupData = def.popup();
  popupVisible = false;
  chkPopup.checked = false;
  destroyPopupAnim();
  popupLayer.hidden = true;
  const popupSection = document.getElementById('popupSection');
  if (popupSection) popupSection.hidden = !def.popup();
  if (def.popup()) {
    capturePopupOriginalState();
    renderPopupLists();
  } else {
    popupCount.textContent = '';
    popupTextCount.textContent = '';
    popupShapeCount.textContent = '';
    popupTextList.innerHTML = '';
    popupShapeList.innerHTML = '';
  }
  /* 当前动画的「可编辑数据」:注册项的 data() 本身就是内存里的那份引用
   * (位置暴露返回的 animation2Data 可能已合并二次扫描/含用户编辑状态),直接取用即可。 */
  const data = def.data();
  /* 含亮度遮罩(tt:3)的动画在 canvas 渲染器下构建即失败(上游 lottie-web 的 bug,见 hasLumaMatte):
   * 预览会整帧全黑、导出也是空帧。渲染器下拉框是全局状态(上一套动画可能被切到 Canvas),
   * 所以切入这类动画时自动切回 SVG 并提示一句,用户不用自己去猜为什么黑屏。 */
  const lumaMatte = hasLumaMatte(data);
  if (lumaMatte && selRenderer.value !== 'svg') {
    selRenderer.value = 'svg';
    setStatus('该动画含亮度遮罩:canvas 渲染器不支持,已自动切回 SVG 渲染器');
  }
  // 遮罩源被多个图层共用的动画(tt 层数 > 遮罩源数)在 canvas 渲染器下遮罩合成会偏暗/丢内容,
  // 导出时自动改走 SVG 逐帧光栅化(见 needsSvgRasterExport / rasterizeSvgFrameToCtx),无需用户干预
  if (needsSvgRasterExport(data)) {
    setStatus(lumaMatte
      ? '该动画含亮度遮罩:导出将自动使用 SVG 逐帧光栅化,画面与预览一致'
      : '该动画含共用轨道遮罩:导出将自动使用 SVG 逐帧光栅化,画面与预览一致');
  }
  /* 上次改过的字让字形表被丢掉(数据是内存里那份、切走再切回来仍是编辑后的状态):
   * canvas 渲染器画不出这些字,与导出同理也要切回 SVG,否则预览直接空白。 */
  if (selRenderer.value === 'canvas' && needsSvgRasterForEditedText(data)) {
    selRenderer.value = 'svg';
    setStatus('上次改字后字形表已不覆盖当前文字:canvas 渲染器画不出来,已自动切回 SVG 渲染器');
  }
  // 主题颜色区块:当前动画里存在这两族颜色(填充族/描边族)时显示,并回填当前色与计数
  syncThemeSection(data);
  // 动画主题色区块(仅 #009):当前动画里还存在那一族设计红 #FF3D3B 时显示,并回填当前色与计数
  syncMandelThemeSection(data);
  // 图片图层区块:含可调色纹理(百叶窗.png 等)、叠加序列,或黑潮爆破的位图/序列时显示
  const hasTintable = imageListLayers(data).length > 0;
  imageSection.hidden = !hasTintable;
  // 立绘调色的约定说明(纯白 = 原图标):只有 #009 的立绘需要这条,其它动画的调色是常规上色
  imageTintNote.hidden = !(hasTintable && key === 'mandelbrick');
  if (hasTintable) renderImageList(data);
  else imageList.innerHTML = '';
  // 图标选择区块:位置暴露动画(两段图标)与任务弹窗动画(单张图标)显示。载入前先按用户选择
  // 刷新图标资源,保证随后 loadData 构建的动画直接用上正确的图标(位置暴露两段都写,见 applyIconsToData)。
  const hasIcon = !!iconLayerOf(data, key);
  iconSection.hidden = !hasIcon;
  if (hasIcon) {
    applyIconsToData();
    syncIconScopeUI(data);
  } else {
    iconList.innerHTML = '';
    iconOpacityRow.hidden = true;
  }
  // 报酬信息区块(统一显隐「预期报酬 / 数字 / 图标」):只有任务弹窗动画有这一组
  const hasRewardGroup = key === 'mission';
  missionRewardSection.hidden = !hasRewardGroup;
  if (hasRewardGroup) {
    /* 必须在随后的 loadData 之前把 hd 落实到位 —— loadData 会据此构建 lottie 实例,
     * 之后再改就要多重建一次。rerender=false:这里只改数据,重建由 loadData 负责。 */
    chkMissionReward.checked = missionRewardShown;
    setMissionRewardVisible(missionRewardShown, false);
  }
  /* 预设区块:只有大战场弹窗动画有预设表(animations/animation_7/preset.txt)。
   * 列表在 loadData 之前先画一次,配合 updateInfo 在重建后再刷新选中态。 */
  const hasPresets = key === 'battlefield' && BATTLEFIELD_PRESETS.length > 0;
  presetSection.hidden = !hasPresets;
  if (hasPresets) renderBattlefieldPresets();
  else presetList.innerHTML = '';
  // 音效卡片:每套动画都能换 / 调音量(出厂无声的那几套,上传后会自动补一条音频层)
  syncAudioUI();
  // 动画时长区块(时长 + 二次扫描开关 + 二次扫描时长):由注册项的 caps.timing 决定
  timingSection.hidden = !def.caps.timing;
  /* 「二次扫描」勾选行单独按 caps.nextScan 显隐 —— 它只是碰巧和时长滑杆放在同一区块里,
   * 语义上和「时长可调」无关:黑潮爆破默认弹窗是单段弹窗动画(caps 全空),
   * 只该有时长滑杆、甚至没有区块,出现「二次扫描」开关会让人以为能接第二段(勾了也确实什么都不会发生)。 */
  nextScanRow.hidden = !def.caps.nextScan;
  // 二次扫描时长行只在「支持二次扫描」且开关已打开时出现(开关状态是全局的,切回来要保持)
  nextDurationRow.hidden = !(def.caps.nextScan && showNextScan);
  if (def.caps.nextScan) chkNextScan.checked = showNextScan;
  if (def.caps.timing) syncNextDurationSlider();
  // 选择器(顶栏触发器 + 画廊里的「当前」标记)随动画一起刷新
  syncAnimTrigger();
  /* 侧栏各区块错峰落位:整块内容换了,给一次"面板重新组织过了"的连续性提示。
   * 总延迟封顶 120ms,不影响用户立刻开始编辑。 */
  pulseSidePanel();
  /* 舞台落定 + 整栏滑杆的填充比例重算(新动画的时长 / 帧范围刚被写进控件) */
  pulseStage();
  syncAllRangeFills();
  /* 区块跳转条:先按"刚刚切换过的显隐"重画一遍,数据渲染完在 onAnimReady 里再画一遍 */
  renderSideNav();
  /* 等 loadData 真的建好实例再返回(原来这里是 void)。
   * 原因只有一个但很具体:开始页点卡片时,"关掉开始页"与"构造 lottie 实例"是两条并行路径,
   * void 的话关页面会先发生,而实例构造时读到的 startViewIsHome 已经是 false,
   * 于是动画在用户还没看到编辑器时就开始播了(还带音效)。await 之后顺序是确定的:
   * 先把实例以"暂停"建好,再淡出开始页。 */
  await loadData(data, def.label);
}
/* ==================== 一键重置(整套动画恢复出厂) ====================
 * 十套动画的编辑都是**就地改内存里那份数据对象**(见文件顶部「编辑面板」段),颜色、文字、
 * 图标、时长、不透明度、弹窗、预设全都落在同一个 JSON 上。所以「恢复默认」不能靠逐个字段撤回:
 * 那要枚举二十多个改动点,漏一处就是"重置了但没完全重置"——而漏掉的那一处,
 * 用户只有在下一次导出时才会发现(画面和第一次打开不一样)。
 *
 * 这里走唯一可靠的路径:把**这套动画的数据缓存整份丢掉**,再按打包的出厂 JSON 重新载入一次。
 * 重新取的是打包资源(桌面/APK 里是本地文件,网页版有 HTTP 缓存),不会真的从网上再拉一遍;
 * 代价只是一次 JSON.parse,换来的是与"第一次打开这套动画"逐字节相同的状态。
 *
 * 三个不能漏的前置条件:
 *  ① 只丢**当前这套**的缓存:别的动画的编辑状态(以及它们的下载缓存)与这次动作无关;
 *  ② 调色类状态不在数据里(按 '动画key:图层名' 记在 seqTints / blastTint* / fillBake* 上),
 *     不清掉的话新载入的出厂位图会立刻被套上旧颜色 —— 现象是"颜色还留着";
 *  ③ 模块级的编辑开关(二次扫描 / 显示图标 / 报酬显隐 / 居中微调 / 图标选择 / 默认时长已应用过)
 *     必须一起归位,否则数据是出厂的、界面还停在改过的状态,下一次重建又会把改动写回去。 */

/** 丢掉的只是"缓存引用":下一次 load() 会重新下载并解析出全新的对象。 */
function dropAnimDataCache(key: string): void {
  switch (key) {
    case 'extraction':
      bootAnimation = null;
      extractionPopupData = null;
      bootDataPromise = null;
      break;
    case 'exposed':
      animation2Data = null;
      animation2NextData = null;
      exposedDataPromise = null;
      /* 三张原始位图(百叶窗.png / 百叶窗2.png / 光.png)的 data URI 是载入时记录的:
         不清掉,重新载入会把"上次记录的图"当成原图,调色重置回到的就是改过的画面。 */
      baiyechuangOriginalData = null;
      baiyechuang2OriginalData = null;
      guangOriginalData = null;
      break;
    case 'blinds':
      blindsData = null;
      blindsDataPromise = null;
      break;
    case 'mission':
      missionData = null;
      missionDataPromise = null;
      break;
    case 'maptitle':
      mapTitleData = null;
      mapTitleDataPromise = null;
      break;
    case 'blast':
      blastData = null;
      blastDataPromise = null;
      break;
    case 'battlefield':
      battlefieldData = null;
      battlefieldDataPromise = null;
      break;
    case 'evacpoint':
      evacPointData = null;
      evacPointDataPromise = null;
      break;
    case 'mandelbrick':
      mandelBrickData = null;
      mandelBrickDataPromise = null;
      break;
    case 'itemsearch':
      /* 图标位 / 候选列表都是载入时按出厂数据算出来的:数据换掉就一起作废,
         下次载入会重新认一遍(见 ensureItemSearchData)。 */
      itemSearchData = null;
      itemSearchDataPromise = null;
      itemSearchIconRefId = '';
      itemSearchIconOptions = [];
      itemSearchIconDefaultName = '';
      iconItemSearchName = '';
      break;
    default:
      break;
  }
  /* ② 调色记录:键一律以 '动画key:' 开头(见 seqTintKey / blastTintKey) */
  const prefix = key + ':';
  for (const m of [
    seqTints, blastTintHex, blastOriginalImageUri, blastFillOriginalColor, fillBakeOriginalUri,
    mandelbrickTintHex, mandelbrickOriginalUri, mandelbrickTintedUri,
  ]) {
    for (const k of Array.from(m.keys())) if (k.startsWith(prefix)) m.delete(k);
  }
  /* 按图片地址缓存的解码结果:出厂资源重新进来后应当从原图重算;顺便把用户上传的图标、
     着色出来的 data URI 占的内存一起放掉(重置是个"清干净"的动作)。 */
  imageTintCaches.clear();
}

/** 模块级编辑开关回到出厂值。必须在 loadData 之前做完:
 *  loadData 会按这些开关决定要不要在载入时就改数据(隐藏图标 / 报酬显隐)。 */
function resetAnimEditState(key: string): void {
  /* 二次扫描:默认关闭,第二段时长回到 3.2s */
  showNextScan = false;
  nextDuration = 3.2;
  if (chkNextScan) chkNextScan.checked = false;
  if (nextDurationRow) nextDurationRow.hidden = true;
  /* 图标:两段都回到默认图标,「二次扫描跟随位置暴露」默认开;
     用户上传的图标只活在本次会话里,重置等于回到出厂素材,一并清空 */
  iconScope = 'main';
  iconMainName = DEFAULT_ICON_NAME;
  iconNextName = DEFAULT_ICON_NAME;
  followMainIcon = true;
  if (chkFollowMainIcon) chkFollowMainIcon.checked = true;
  customIcons = [];
  /* 「显示图标」默认勾选(仅位置暴露):隐藏态会把图标压成透明、把文字与底框搬到画面中心
     —— 那是写进数据的改动,开关不一起复位的话,重置后仍是隐藏态(而且下一次重建会把隐藏写回去) */
  iconVisible = true;
  if (chkIcon) chkIcon.checked = true;
  iconCenterNudge = 0;
  /* 图标大小也回到出厂尺寸(各动画/分段的系数一并清掉) */
  iconScaleValues.clear();
  const nudgeVal = document.getElementById('iconNudgeVal');
  if (nudgeVal) nudgeVal.textContent = '0 px';
  /* 主题颜色:「当前这一族颜色」记在模块变量上(改色是整族替换,下一次接着从新值替换),
   * 不归位的话重置后色块仍显示改过的颜色,而那一族在出厂数据里已经不存在了 ——
   * 用户会以为"颜色没重置"(实际是色块值没刷新,计数是 0 处)。 */
  themeFillCurrent = THEME_FILL_DEFAULT;
  themeStrokeCurrent = THEME_STROKE_DEFAULT;
  /* 动画主题色(仅 #009)同理:不归位的话重置后色块仍显示改过的颜色,而那一族在出厂数据里
     已经不存在了 —— 用户会以为"颜色没重置"(实际是色块值没刷新,计数是 0 处)。 */
  mandelThemeCurrent = MANDEL_THEME_DEFAULT;
  mandelThemeTouched.clear(); // 记录的是旧数据里的颜色项对象,数据要被整个换掉,引用不能留
  /* 物品搜索动画的图标选择同理回到出厂那张(itemSearchIconDefaultName 是上一次载入时认出来的) */
  iconItemSearchName = itemSearchIconDefaultName;
  /* 报酬信息(仅任务弹窗动画)默认显示 */
  missionRewardShown = true;
  if (chkMissionReward) chkMissionReward.checked = true;
  /* 弹窗叠加层默认关闭 */
  popupVisible = false;
  if (chkPopup) chkPopup.checked = false;
  /* 音效:用户上传的那段丢掉(音频只在内存里,重置等于回到出厂那一段),
   * 音量也回到 100% —— 它跟着这套动画的「音效」一起被重置,不然会出现
   * "音效回去了、声音还是我调的两倍响"。 */
  const dropAudio = userAudioByAnim.get(key);
  if (dropAudio) {
    userAudioByAnim.delete(key);
    audioBufferCache.delete(dropAudio.url);
    URL.revokeObjectURL(dropAudio.url);
  }
  stopAudioPreview();
  audioGain = 1;
  saveAudioGain();
  /* 注册项里的「默认时长」只在首次载入时套用一次:重置 = 重新首次载入 */
  defaultDurationApplied.delete(key);
  /* 拖着时长滑杆还没结算的那次防抖:不清掉的话 200ms 后会把刚重置的数据再改一次 */
  window.clearTimeout(durationTimer);
}

const btnResetAnim = $<HTMLButtonElement>('btnResetAnim');
/* 右侧编辑区顶部那一行里的说明文字:重置的是"这一套动画",所以名字必须写在文案里。
 * 侧栏只有 272-336px 宽,所以这一行只说作用域,清哪些东西进 title;
 * 重置成功后这里换成结果(带 is-done 提亮),下一次切动画由 writeAnimTrigger 复原。 */
const resetHint = $<HTMLElement>('resetHint');
function paintResetHint(custom?: string): void {
  if (!resetHint) return;
  const def = animDef();
  const short = def ? '恢复「' + def.label + '」的出厂状态' : '';
  const full = def
    ? '清除「' + def.label + '」上的文字 / 颜色 / 图标 / 时长 / 不透明度 / 弹窗等全部改动,按出厂数据重新载入'
    : '';
  resetHint.textContent = custom ?? short;
  resetHint.title = custom ?? full;
  resetHint.classList.toggle('is-done', !!custom);
}
let resettingAnim = false;
/* 「已恢复默认」这句话要等**实例就绪**才说:重建是异步的,onAnimReady 里还会把
 * 「已载入:名字」再写一次状态栏 —— 提前写会被它盖掉(实测用户只看到"已载入")。
 * 这里记下"本次载入是一次重置",onAnimReady 据此改口径;切走别的动画后自动失效。 */
let resetStatusKey: string | null = null;

/** 一键重置当前动画。整个过程约等于"切走再切回来",只是切回来时用的是出厂数据。 */
async function resetCurrentAnimation(): Promise<void> {
  const key = currentAnimKey;
  const def = animDef(key);
  if (!def || resettingAnim || !currentData) return;
  /* 导出期间数据是导出管线正在逐帧读的那一份:此时换掉它会得到半截视频/空帧 */
  if (exporting) {
    setStatus('正在导出:等这次导出结束再重置', true);
    return;
  }
  resettingAnim = true;
  const label = def.label;
  if (btnResetAnim) {
    btnResetAnim.disabled = true;
    btnResetAnim.classList.add('is-busy');
  }
  setStatus('正在恢复「' + label + '」的默认状态…');
  try {
    resetAnimEditState(key);
    dropAnimDataCache(key);
    resetStatusKey = key;
    await switchAnimation(key);
    if (!def.data()) {
      resetStatusKey = null;
      setStatus('恢复默认失败:「' + label + '」的数据没能重新载入,请检查网络后重试', true);
      return;
    }
    /* 成功的那句在 onAnimReady 里说(那时第一帧才真的画出来)。
     * 兜底:实例若因渲染器问题迟迟不 ready,6 秒后也要把标记放掉,
     * 免得下一次普通载入被误写成"已恢复默认"。 */
    window.setTimeout(() => { if (resetStatusKey === key) resetStatusKey = null; }, 6000);
  } catch (e) {
    resetStatusKey = null;
    setStatus('恢复默认失败: ' + (e as Error).message, true);
  } finally {
    resettingAnim = false;
    if (btnResetAnim) {
      btnResetAnim.disabled = false;
      btnResetAnim.classList.remove('is-busy');
    }
  }
}
btnResetAnim?.addEventListener('click', () => void resetCurrentAnimation());

/* 侧栏顶部那一行是**吸顶**的,而跳转条与各区块标题都要停在它下面 —— 偏移量必须等于它的
 * 真实高度(按钮 32 + 说明行一行 + 上下内边距)。高度会随字体加载与系统缩放变化,
 * 所以不写死:用 ResizeObserver 把实测值写进 --side-head-h(CSS 里的 70px 只是首帧近似)。 */
const sideHeadEl = $<HTMLElement>('sideHead');
function syncSideHeadHeight(): void {
  if (!sideHeadEl || !sidePanelEl) return;
  const h = Math.round(sideHeadEl.getBoundingClientRect().height);
  if (h > 0) sidePanelEl.style.setProperty('--side-head-h', h + 'px');
}
syncSideHeadHeight();
if (sideHeadEl && typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(syncSideHeadHeight).observe(sideHeadEl);
}
window.addEventListener('resize', syncSideHeadHeight);
/* 字体是 swap 加载的:字体到位后说明行的高度会变一次,补量一次 */
if (document.fonts && typeof document.fonts.ready?.then === 'function') {
  void document.fonts.ready.then(() => syncSideHeadHeight()).catch(() => { /* 忽略 */ });
}

/* ---------- 视频导出 ---------- */
// 导出单飞锁:导出期间为 true,再次点击导出按钮直接返回。
// 两个导出并行会互抢 GPU 编码器与渲染容器,还会互相覆盖进度浮层。
let exporting = false;

/* ---------- 导出进度浮层 ---------- */
// 用户主动取消导出的专用错误类型:catch 里用 instanceof 区分「取消」与「真失败」,
// 取消走静默收尾(不打印堆栈、浮层显示已取消),失败才回显错误信息与堆栈。
class ExportCancelledError extends Error {}

// 取消是「协作式」的:取消按钮只置位 exportCancelRequested,真正的中断发生在逐帧循环的检查点
// (见 runWebCodecsExport / exportVideoAvi),这样硬件编码器与渲染器都能被正常关闭、不泄漏。
// exportLastPct 让「正在取消…」的提示停留在当前进度;exportOverlayTimer 管终态的自动隐藏。
let exportCancelRequested = false;
let exportLastPct = 0;
let exportOverlayTimer: number | undefined;

// 字节数 → 人类可读体积,按 1000 进制显示(与「无压缩 AVI ≈ 宽×高×4×帧数」的粗算口径一致),
// 只用于导出前的量级提示,不追求精确。
function fmtSize(bytes: number): string {
  if (bytes >= 1e9) return (bytes / 1e9).toFixed(2) + ' GB';
  if (bytes >= 1e6) return (bytes / 1e6).toFixed(1) + ' MB';
  if (bytes >= 1e3) return Math.round(bytes / 1e3) + ' KB';
  return bytes + ' B';
}

/* 导出体积预估:导出浮层里「这个文件」那一行显示的量级。
 *
 * 旧实现只有一条公式 —— 宽 × 高 × 4 × 帧数(无压缩 BGRA)—— 却无条件写进所有格式的元信息:
 * 选 MP4 时那一行会显示「3.2 GB(估)」,而真正落盘往往只有几十 MB。用户看到的是
 * "软件估错了文件大小",本质是「拿无压缩 AVI 的公式算了 MP4」。
 *
 * 现在按真实编码方式分开算:
 *   · 透明 AVI:无压缩 BGRA + 48kHz 立体声 PCM + 每帧块头 —— 接近精确;
 *   · MP4 / AVI(H.264 或 VP9):目标码率 × 时长 + 音轨码率 × 时长 + 4% 封装开销;
 *   · 没有编码方案(MJPEG 回退 / 兼容录制):体积由实时码率与机器性能决定,不猜,
 *     返回 null,调用方显示「体积取决于实时编码」。
 */
const AUDIO_BITRATE_GUESS = 192000;
const PCM_BYTES_PER_SEC = 48000 * 2 * 2; // 48kHz · 立体声 · 16bit
function estimateExportBytes(o: {
  format: 'mp4' | 'avi' | 'prores';
  transparent: boolean;
  plan: H264Plan | null;
  width: number;
  height: number;
  frames: number;
  fps: number;
  hasAudio: boolean;
  /** ProRes 专用:目标码率与档位名(不走 H264Plan,由调用方按档位/尺寸折算) */
  prores?: { label: string; bitrate: number };
}): { bytes: number; basis: string } | null {
  const sec = o.frames / Math.max(1, o.fps);
  if (o.format === 'avi' && o.transparent) {
    const video = o.width * o.height * 4 * o.frames;
    const audio = o.hasAudio ? PCM_BYTES_PER_SEC * sec : 0;
    return { bytes: video + audio + o.frames * 8 + 4096, basis: '无压缩 BGRA' };
  }
  if (o.format === 'prores') {
    if (!o.prores) return null;
    const video = (o.prores.bitrate / 8) * sec;
    /* ProRes 的 MOV 音轨是 PCM 无损(48kHz 级立体声 16bit),不是 MP4 的 AAC 码率 */
    const audio = o.hasAudio ? PCM_BYTES_PER_SEC * sec : 0;
    return {
      bytes: (video + audio) * 1.02 + 256 * 1024,
      basis: 'ProRes ' + o.prores.label + ' ' + (o.prores.bitrate / 1e6).toFixed(0) + ' Mbps',
    };
  }
  if (!o.plan) return null;
  const video = (o.plan.bitrate / 8) * sec;
  const audio = o.hasAudio ? (AUDIO_BITRATE_GUESS / 8) * sec : 0;
  const family = o.plan.family === 'vp9' ? 'VP9' : o.plan.family === 'hevc' ? 'HEVC' : 'H.264';
  return {
    bytes: (video + audio) * 1.04 + 256 * 1024,
    basis: family + ' ' + (o.plan.bitrate / 1e6).toFixed(1) + ' Mbps',
  };
}

/* ==================== 导出「永不卡死」护栏 ====================
 *
 * 手机上导出最容易踩到的不是「报错」而是「没有回调」:硬件编码器的 isConfigSupported /
 * flush 不 settle、图片 decode() 悬空、SVG 作为 <img> 既不 load 也不 error、
 * 移动网络下 fetch 挂住……这些 Promise 永远不会 settle,没有超时的表现就是
 * **进度浮层永远停在「正在初始化渲染器…」0%**,用户只能反复点导出(而导出中按钮是锁着的)。
 *
 * 统一用 raceTimeout 包一层:超时返回哨兵 TIMED_OUT,由各调用点决定「降级继续」还是「如实报错」。
 * 原则:
 *   • 缺了它不影响成片正确性的东西(音轨、字体、探测结果、单张序列图)→ 超时就降级/跳过;
 *   • 缺了它画面就是错的(首帧就栅格化不出来)→ 连续失败后抛出可读错误,而不是无声空转。 */
const TIMED_OUT = Symbol('export-timeout');
type TimedOut = typeof TIMED_OUT;
/* p 在 ms 内 settle 就照原样返回(或抛出);否则返回 TIMED_OUT。
 * 超时后不再理会 p 的后续结果,但保留 then 的处理器,避免产生 unhandledrejection。 */
function raceTimeout<T>(p: Promise<T>, ms: number): Promise<T | TimedOut> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => { if (!settled) { settled = true; resolve(TIMED_OUT); } }, ms);
    p.then(
      (v) => { if (!settled) { settled = true; window.clearTimeout(timer); resolve(v); } },
      (e) => { if (!settled) { settled = true; window.clearTimeout(timer); reject(e); } },
    );
  });
}

/* 进度浮层的「心跳」:每秒把当前阶段的 detail 后面补上「已用时 Ns」。
 * 逐帧渲染是同步重活,慢设备上一帧可能要几百毫秒到几秒;没有心跳时界面上分不清
 * 「正在慢慢跑」和「已经死了」,而这两者对用户是同一件事。有了心跳,再慢也在动,
 * 用户就知道该等(配合屏幕常亮)而不是反复点击。 */
let exportHeartbeatTimer: number | undefined;
let exportHeartbeatStart = 0;
let exportStageDetail = ''; // 最近一次由阶段回调写入的 detail(心跳只追加,不覆盖)
function paintExportDetail() {
  /* 渲染器日志底栏的用时跟同一条心跳走:导出卡住(没有新帧)时它也在动,
   * 与「已用时 Ns」表达的是同一件事,没必要各开一个定时器。 */
  renderLogSetElapsed();
  if (!exportHeartbeatStart) { exportDetail.textContent = exportStageDetail; return; }
  const sec = Math.max(0, Math.round((Date.now() - exportHeartbeatStart) / 1000));
  exportDetail.textContent = exportStageDetail ? exportStageDetail + ' · 已用时 ' + sec + 's' : '已用时 ' + sec + 's';
}
function stopExportHeartbeat() {
  window.clearInterval(exportHeartbeatTimer);
  exportHeartbeatTimer = undefined;
}

// 打开进度浮层并复位所有导出状态:取消标志、进度、按钮文案、颜色 class。
// exportPercent 的 class 必须重设 —— 上一次导出留下的 done/error/cancel 会让本次进度数字保持旧配色。
// warn 只在有需要提前告知的风险时显示(透明 AVI 的体积提示、手机逐帧光栅化的耗时提示)。
/* ---------- 导出浮层里的「这个文件」行 ----------
 * 用户的原话是「点击导出视频后显示下载列表和下载进度条」。浮层的进度条本来就有,
 * 缺的是"下载的是什么文件"这件事 —— 所以这里在浮层里长出一行真正的下载项,
 * 并把编码进度同时写进它的尾部百分比。 */
function hideExportFileRow() {
  exportFile.hidden = true;
  exportFile.classList.remove('is-done');
  exportFilePct.textContent = '';
  exportFilePct.classList.remove('is-error');
}
function showExportFileRow(name: string, format: string, meta: string) {
  exportFile.hidden = false;
  exportFile.classList.remove('is-done');
  /* 图标 + 格式短标签,与下载列表里的一行同一套视觉 */
  exportFileIcon.innerHTML = iconOfFormat(format) + '<b class="dw-fmt">' + esc(String(format || '').toUpperCase()) + '</b>';
  exportFileName.textContent = name;
  exportFileName.title = name;
  exportFileMeta.textContent = meta;
  exportFilePct.textContent = '0%';
}
/** 更新"这个文件"行的元信息(规格 / 体积预估)。编码方案定下来后由导出流程回填。 */
function setExportFileMeta(meta: string) {
  if (exportFile.hidden) return;
  exportFileMeta.textContent = meta;
}
/** 把编码进度同步到"这个文件"行的尾部(下载进度的一部分)。 */
function setExportFilePct(p: number) {
  if (exportFile.hidden) return;
  exportFilePct.textContent = String(Math.max(0, Math.min(100, Math.round(p)))) + '%';
}
function markExportFileSaved(sizeText: string, note: string) {
  if (!exportFile.hidden) {
    exportFile.classList.add('is-done');
    exportFilePct.textContent = '已保存';
    exportFileMeta.textContent = sizeText + ' · ' + note;
  }
  /* 成功态下文件行已经收起,落盘结果要写给对勾下方那两行 ——
   * 那是用户此刻唯一在看的地方(桌面端落盘是异步的,可能比成功动效还晚)。 */
  if (exportOutcome === 'done') {
    exportSuccessName.textContent = exportFileName.textContent || exportSuccessName.textContent;
    exportSuccessSub.textContent = note + ' · ' + sizeText;
    exportSuccessSub.classList.remove('is-warn');
  }
}

/* ---------- 导出浮层里的「渲染器日志」 ----------
 * 一块简单黑底矩形 + 等宽日志行的数据层:记时间、存当前帧 / 总帧数、把每一步写进 DOM。
 * 调用点:
 *   ① resetRenderLog / startRenderLog:每次导出开始、编码规格确定时;
 *   ② renderLogProgress / paintExportDetail:阶段与用时;
 *   ③ renderLogFrameTick(逐帧渲染)与 finishRenderLog:帧拆分明细与最终结局;
 *   ④ 各导出函数里的 renderLogAppend:编码器 / 音频 / 封装 / 保存等流水线步骤。
 *
 * 帧行:每帧一行,拆出主渲染 / 弹窗 / 序列图 / SVG 光栅化 / 合成 / 总耗时的毫秒数
 * (图例在 startRenderLog 里打一次)。导出本身只有 20-40fps,一秒几十行正是"每一步都看得见";
 * 只有用户主动往上滚时才停止自动跟随,方便回看已经滚过去的行。
 * 所有行只写 textContent,不拼 innerHTML(内容里可能出现文件名/错误文案等外部字符串)。
 */
type RenderLogLevel = 'dim' | 'info' | 'frame' | 'stage' | 'ok' | 'warn' | 'error';
type RenderLogFrameDetail = {
  mainMs: number;
  popupMs: number;
  seqMs: number;
  rasterMs: number;
  composeMs: number;
  totalMs: number;
  hasPopup: boolean;
  hasSeq: boolean;
  useRaster: boolean;
};

const RENDER_LOG_MAX_LINES = 400;        // 事件行(非帧行)的保留上限:足够回看,又不会把 DOM 撑大
/* 帧行单独限量:一帧一条,609 帧的导出光帧行就 600+ 条。以前只按总量从头部删,
 * 长导出会先把 SYS / SPEC / CODEC / INIT / LEGEND 这些"这次到底跑的是哪条路"的事件行删干净 ——
 * 复制出来的日志第一行直接从半路的 FRAME 开始,系统层那几条全没了。现在先丢最早的帧行,事件行留住。 */
const RENDER_LOG_MAX_FRAMES = 120;
/* 复制成纯文本时的等级列:取值就是日志行的 data-level(见 style.css 里按等级上色的那几条),
 * 顺序按严重度排,复制出来的头里会原样列一遍。 */
const RENDER_LOG_LEVEL_TEXT = ['DIM', 'INFO', 'FRAME', 'STAGE', 'OK', 'WARN', 'ERROR'];
const RENDER_LOG_LEVEL_LABEL: Record<string, string> = {
  dim: 'DIM', info: 'INFO', frame: 'FRAME', stage: 'STAGE', ok: 'OK', warn: 'WARN', error: 'ERROR',
};
function renderLogLevelText(level: string | undefined): string {
  return (level && RENDER_LOG_LEVEL_LABEL[level]) || 'INFO';
}
/* 日志写进 DOM ≠ 用户看到:主线程不让出事件循环,浏览器就不会重绘。导出循环原来每 12 帧
 * 才让一次(约 0.5s 跳一大段),日志看起来是"一卡一卡"的。这里按**时间**让路:
 * 距上次让出超过 100ms 就再让一次 —— 约 8-10 次/秒的可见刷新,而且帧很慢时不会
 * 多让、帧很快时不会少让,比写死"每 N 帧"更稳。 */
const RENDER_LOG_PAINT_MS = 100;
let renderLogLastYieldAt = 0;
/* 必须用 setTimeout(0) 而不是 MessageChannel:MessageChannel 虽然更快,但任务会在同一轮
 * 渲染机会之前被立刻接走,实测日志仍是约 4 次/秒跳一大段;setTimeout 会把控制权交还给
 * 浏览器的更新渲染步骤,约 7-8 次/秒,这是"刷新快"和"导出不被拖太多"的平衡点。 */
const renderLogYield = (): Promise<void> => new Promise((resolve) => {
  window.setTimeout(resolve, 0);
});
let renderLogStartedAt = 0;
let renderLogTotalFrames = 0;
let renderLogRenderedFrames = 0;
let renderLogLastStatus = '';
let renderLogLastDetail = '';
let renderLogActive = false;
/* 序列图 decode 发生在 renderFrame 之前(见 ensureSeqDecoded):先记账,由下一帧的日志行消费。 */
let renderLogPendingSeqMs = 0;

/** 帧号按总帧数的位数补零(300 帧 → 042,1200 帧 → 0042),等宽字体下数字不会左右跳。 */
function renderLogPad(n: number): string {
  const width = Math.max(3, String(Math.max(0, renderLogTotalFrames)).length);
  return String(Math.max(0, Math.round(n))).padStart(width, '0');
}
/** 日志行时间戳:相对导出开始的 mm:ss.mmm。 */
function renderLogClock(ms: number): string {
  const safe = Math.max(0, ms);
  return String(Math.floor(safe / 60000)).padStart(2, '0') + ':'
    + String(Math.floor((safe % 60000) / 1000)).padStart(2, '0') + '.'
    + String(Math.floor(safe % 1000)).padStart(3, '0');
}
/** 底栏用时:比日志行粗一档(只到 0.1s)。 */
function renderLogElapsedText(ms: number): string {
  const safe = Math.max(0, ms);
  return String(Math.floor(safe / 60000)).padStart(2, '0') + ':'
    + String(Math.floor((safe % 60000) / 1000)).padStart(2, '0') + '.'
    + Math.floor((safe % 1000) / 100);
}
function renderLogSetElapsed() {
  if (!renderLogStartedAt) return;
  renderLogElapsed.textContent = renderLogElapsedText(performance.now() - renderLogStartedAt);
}
function renderLogAppend(tag: string, message: string, level: RenderLogLevel = 'info') {
  const body = renderLogBody;
  /* 用户往上滚看历史时不抢滚动位置;停在底部(24px 内)才继续跟随最新一行。 */
  const follow = body.scrollHeight - body.scrollTop - body.clientHeight < 24;
  const line = document.createElement('div');
  line.className = 'render-log-line';
  line.dataset.level = level;
  const time = document.createElement('span');
  time.className = 'rl-time';
  time.textContent = renderLogClock(performance.now() - renderLogStartedAt);
  const tagEl = document.createElement('span');
  tagEl.className = 'rl-tag';
  tagEl.textContent = tag;
  const msg = document.createElement('span');
  msg.className = 'rl-msg';
  msg.textContent = message;
  /* 行尾溢出用省略号截断,title 保留全文(悬停能看到完整的错误原因/文件名)。 */
  msg.title = message;
  line.append(time, tagEl, msg);
  body.append(line);
  trimRenderLog(body);
  if (follow) body.scrollTop = body.scrollHeight;
  /* 同一条渲染器日志也镜像进开发者日志(来源 render)。
   * 为什么要镜像:浮层里的渲染器日志只在导出时可见、导出结束就没了,而"导出为什么慢/为什么降级"
   * 恰恰要在事后翻;开发者日志有终端、能 COPY/SAVE,把这条流接进去就不用用户再截图。
   * 只镜像阶段行(帧行本来就走 renderLogFrameTick,量太大),等级按颜色语义映射。 */
  try {
    const devLevel = level === 'error' ? 'error' : level === 'warn' ? 'warn' : level === 'dim' ? 'debug' : 'info';
    devEvent('render', '[' + tag + '] ' + message, undefined, devLevel);
  } catch { /* 开发者日志不可用不该影响导出 */ }
}


/** 超量时的裁剪顺序:先丢最早的**帧行**,再动总上限。
 *  帧行是一帧一条的流水(609 帧的导出能写 600+ 行),丢掉最早的几帧对回看没有损失;
 *  事件行(SYS / SPEC / CODEC / INIT / AUDIO / MUX / 降级 …)才是"这次跑的是哪条路",
 *  从头部一律删会把这些先删掉,复制出来的日志就只剩半路的帧行。 */
function trimRenderLog(body: HTMLElement) {
  const frames = body.querySelectorAll<HTMLElement>('.render-log-line[data-level="frame"]');
  for (let i = 0; i < frames.length - RENDER_LOG_MAX_FRAMES; i += 1) frames[i].remove();
  while (body.childElementCount > RENDER_LOG_MAX_LINES) {
    const first = body.firstElementChild;
    if (!first || body.childElementCount <= 1) break;
    first.remove();
  }
}

/* ---------- 渲染器日志的复制 ----------
 * 用户排障时最需要的就是这一份:有规格头(格式 / 尺寸 / fps / 帧数 / 备注)+ 每行
 * 「时间 等级 标签 消息」,粘进聊天里就能看出卡在哪一步、降级到哪条路;
 * 每一行都带等级(用户要求:复制出来的要是**所有层级**,不能只有 WARN / ERROR 有标记)。
 * 直接读 DOM 里的行而不是另存一份数组:日志行本来就是唯一真相(有滚动上限,保留的正是用户看得到的那些)。
 * 剪贴板在安卓 WebView 上可能不存在(非安全上下文),所以带 execCommand 兜底。 */
function buildRenderLogText(): string {
  const head = [
    'DFAE RENDER LOG',
    'exported ' + new Date().toISOString(),
    'spec ' + (exportFormatTag.textContent || '—'),
    'frame ' + (renderLogFrame.textContent || '—') + ' · state ' + (renderLogState.textContent || '—')
      + ' · elapsed ' + (renderLogElapsed.textContent || '—'),
    /* 列说明:每行 = 时间 等级 标签 消息。等级就是日志窗口里用颜色区分的那些层级,
     * 复制成纯文本后只能靠这一列看出来(以前只给 WARN / ERROR 打标记,其余层级在文本里是隐形的)。 */
    'cols time level tag message · level = ' + RENDER_LOG_LEVEL_TEXT.join(' / '),
    '----',
  ];
  const lines: string[] = [];
  for (const line of Array.from(renderLogBody.children)) {
    const el = line as HTMLElement;
    const time = el.querySelector('.rl-time')?.textContent ?? '';
    const tag = el.querySelector('.rl-tag')?.textContent ?? '';
    const msg = (el.querySelector('.rl-msg') as HTMLElement | null)?.textContent ?? '';
    /* 每一行都写等级(见 RENDER_LOG_LEVEL_TEXT):以前只有 WARN / ERROR 有标记,
     * 其余层级在文本里完全隐形,复制出来看不出哪条是系统层、哪条是阶段、哪条是逐帧。
     * 等级固定 5 列、标签固定 7 列,粘进等宽字体里仍然对齐;标签与等级同名时(例:STAGE 行)
     * 只写一次,免得出现「STAGE STAGE」。 */
    const level = renderLogLevelText(el.dataset.level);
    const tagCol = tag && tag !== level ? tag.padEnd(7) : '';
    lines.push(time + ' ' + level.padEnd(5) + ' ' + tagCol + msg);
  }
  return head.concat(lines).join('\n');
}

function copyTextFallback(text: string): boolean {
  try {
    const area = document.createElement('textarea');
    area.value = text;
    // 用屏幕外定位而不是 display:none —— 选不中的元素 execCommand 会直接返回 false
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    document.body.appendChild(area);
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch { return false; }
}

/** 复制渲染器日志并给出按钮级反馈(已复制 / 复制失败,1.6s 后复原)。 */
async function copyRenderLog(btn: HTMLButtonElement | null, labelEl: HTMLElement | null, idleText: string): Promise<void> {
  const text = buildRenderLogText();
  let ok = false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch { ok = false; }
  if (!ok) ok = copyTextFallback(text);
  if (btn) {
    btn.classList.toggle('is-copied', ok);
    btn.classList.toggle('is-failed', !ok);
    const target = labelEl ?? btn;
    const prev = target.textContent;
    target.textContent = ok ? '已复制' : '复制失败';
    window.setTimeout(() => {
      target.textContent = prev;
      btn.classList.remove('is-copied', 'is-failed');
    }, 1600);
  }
  if (ok) setStatus('渲染器日志已复制 · ' + text.length + ' 字符');
  else setStatus('复制渲染器日志失败(剪贴板不可用)', true);
  logs.info('导出', ok ? '复制渲染器日志 · ' + text.length + ' 字符' : '复制渲染器日志失败');
}

/** 每次导出开始时复位日志窗口(showExportOverlay 调用)。 */
function resetRenderLog(formatLabel: string) {
  renderLogStartedAt = performance.now();
  renderLogTotalFrames = 0;
  renderLogRenderedFrames = 0;
  renderLogPendingSeqMs = 0;
  renderLogLastStatus = '';
  renderLogLastDetail = '';
  renderLogLastYieldAt = 0;
  renderLogActive = false;
  renderLogBody.replaceChildren();
  renderLogFrame.textContent = 'FRAME — / —';
  renderLogState.textContent = '准备中';
  renderLogState.title = '';
  renderLogElapsed.textContent = '00:00.0';
  renderLogAppend('SYS', '导出' + (formatLabel ? ' · ' + formatLabel : ''), 'dim');
}

/** 编码方案确定后写入本次真正要跑的规格(画布还是 SVG 光栅化、尺寸、fps、总帧数)。 */
function startRenderLog(meta: { format: string; renderer: string; width: number; height: number; fps: number; frames: number; notes?: string[] }) {
  renderLogTotalFrames = Math.max(1, Math.round(meta.frames));
  renderLogRenderedFrames = 0;
  renderLogPendingSeqMs = 0;
  renderLogActive = true;
  renderLogLastYieldAt = performance.now();
  renderLogFrame.textContent = 'FRAME 000 / ' + renderLogPad(renderLogTotalFrames);
  renderLogState.textContent = '初始化渲染器…';
  renderLogState.title = '';
  renderLogSetElapsed();
  renderLogAppend('SPEC', '输出 ' + meta.width + '×' + meta.height + ' @ ' + meta.fps + 'fps · '
    + renderLogTotalFrames + ' 帧 · ' + meta.format, 'info');
  renderLogAppend('SPEC', '渲染器 ' + meta.renderer, 'info');
  for (const note of meta.notes ?? []) renderLogAppend('INFO', note, 'dim');
  renderLogAppend('LEGEND', '主=主渲染 · 弹=弹窗 · 序=序列图', 'dim');
  renderLogAppend('LEGEND', '光=SVG光栅化 · 合=合成 · 总=总耗时', 'dim');
}

/** 降级 / 重试会换一套规模,或者用同一套规模从头再跑(例:MJPEG 回退、编码器降档重试)。
 *  两种都要把帧计数归零 —— 导出循环确实从第 0 帧重跑了,接着上一段累加会让帧号超过总数。
 *  例外:如果还没渲染过任何一帧、总帧数也没变(例如「没有 plan」的 AVI 分支只是同规格重述),
 *  不写 TARGET 行,免得刚开机就多一条误导性的"重跑"。 */
function setRenderLogTotal(frames: number) {
  const total = Math.max(1, Math.round(frames));
  const retarget = total !== renderLogTotalFrames;
  if (!retarget && renderLogRenderedFrames === 0) return;
  renderLogTotalFrames = total;
  renderLogRenderedFrames = 0;
  renderLogPendingSeqMs = 0;
  renderLogFrame.textContent = 'FRAME 000 / ' + renderLogPad(total);
  renderLogAppend('TARGET', (retarget ? '切换规格 · ' : '从头重跑 · ') + total + ' 帧', 'warn');
}

/** 阶段 / 细节点变化时补一行;逐帧进度("正在编码帧 42 / 300")由帧行自己说,不重复。 */
function renderLogProgress(status: string, detail: string) {
  if (status && status !== renderLogLastStatus) {
    renderLogLastStatus = status;
    renderLogState.textContent = status;
    renderLogState.title = status;
    renderLogAppend('STAGE', status, 'stage');
  }
  if (detail && detail !== renderLogLastDetail) {
    renderLogLastDetail = detail;
    if (!/帧\s*\d+\s*\/\s*\d+/.test(detail)) renderLogAppend('NOTE', detail, 'dim');
  } else if (!detail) {
    renderLogLastDetail = '';
  }
  renderLogSetElapsed();
}

/** 逐帧渲染回调(见导出流程里的 renderFrame):底栏帧号 + 一行拆分明细。 */
function renderLogFrameTick(detail: RenderLogFrameDetail) {
  if (!renderLogActive) return;
  renderLogRenderedFrames += 1;
  renderLogFrame.textContent = 'FRAME ' + renderLogPad(renderLogRenderedFrames) + ' / ' + renderLogPad(renderLogTotalFrames);
  renderLogSetElapsed();
  const parts = [renderLogPad(renderLogRenderedFrames) + '/' + renderLogPad(renderLogTotalFrames)];
  parts.push('主' + detail.mainMs.toFixed(1));
  if (detail.hasPopup) parts.push('弹' + detail.popupMs.toFixed(1));
  if (detail.hasSeq) parts.push('序' + detail.seqMs.toFixed(1));
  if (detail.useRaster) parts.push('光' + detail.rasterMs.toFixed(1));
  if (detail.composeMs >= 0.05) parts.push('合' + detail.composeMs.toFixed(1));
  parts.push('总' + detail.totalMs.toFixed(1) + 'ms');
  renderLogAppend('FRAME', parts.join(' '), 'frame');
}

/** 导出终态:停表,补最后一行结论(DONE / ERROR / ABORT)。 */
function finishRenderLog(kind: 'done' | 'error' | 'cancel', status: string, detail: string) {
  renderLogActive = false;
  if (kind === 'done' && renderLogTotalFrames > 0) {
    renderLogFrame.textContent = 'FRAME ' + renderLogPad(renderLogTotalFrames) + ' / ' + renderLogPad(renderLogTotalFrames);
  }
  renderLogSetElapsed();
  renderLogState.textContent = status;
  renderLogState.title = detail || status;
  /* 完成提示里的 detail 会包含保存路径/重复帧提示等长文案:压成一行再交给日志窗口,
   * 窗口自己用省略号截断(悬停可看完整内容)。 */
  const tail = String(detail || '').replace(/\s+/g, ' ').trim();
  renderLogAppend(
    kind === 'done' ? 'DONE' : kind === 'error' ? 'ERROR' : 'ABORT',
    tail ? status + ' · ' + tail : status,
    kind === 'done' ? 'ok' : kind === 'error' ? 'error' : 'warn',
  );
}

/* ---------- 导出成功态:100% 让位给对勾 ----------
 * 成功不是"再刷一句文案":用户刚等完一个长任务,这一眼要能确认"成了"。
 * 做法是把进度区(状态 / 百分比 / 进度条 / 明细)淡出,同一格里换成自绘对勾
 * (SVG stroke-dashoffset 画出来)+ 「导出成功」+ 文件名;日志与文件行收起,
 * 卡片用一次 420ms 的高度过渡落成一张紧凑的成功卡。
 * 失败 / 取消不走这条路:它们要保留百分比的颜色与完整日志。 */
let exportOutcome: 'running' | 'done' | 'error' | 'cancel' = 'running';
let exportCardHeightTimer: number | undefined;
/* 用户在成功卡上做过任何操作(点按 / 键盘 / 聚焦控件)= 不要再自动关。
 * 不能用 :hover 判断:浮层本身铺满视口,鼠标停在背景上也会命中,
 * 那样成功卡永远不会自动收 —— 这个坑在 6s 阈值落地时实测过。 */
let exportUserInteracted = false;

/** 用户要求减少动效时,高度与对勾都直接落位(信息不丢,只是没有过程)。 */
function reduceMotion(): boolean {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

/** 卡片高度的一次性过渡。直接切布局会让卡片从上/下各跳一百多像素,
 * 这里同步量旧高 -> 改布局 -> 量新高 -> 用显式 height 过渡;
 * 只在终态与日志展开/收起时发生,不进入任何循环。 */
function animateExportCardHeight(mutate: () => void): void {
  const card = exportCard;
  window.clearTimeout(exportCardHeightTimer);
  if (reduceMotion()) {
    card.style.transition = '';
    card.style.height = '';
    card.style.overflow = '';
    mutate();
    return;
  }
  const h0 = card.getBoundingClientRect().height;
  card.style.transition = 'none';
  card.style.height = h0 + 'px';
  card.style.overflow = 'hidden';
  mutate();
  /* 量自然高度:摘掉显式高度读一次再写回去,同一次任务内完成,不会被画出来。 */
  card.style.height = 'auto';
  const h1 = card.getBoundingClientRect().height;
  card.style.height = h0 + 'px';
  void card.offsetHeight;
  card.style.transition = 'height 420ms cubic-bezier(0.16, 1, 0.3, 1)';
  card.style.height = h1 + 'px';
  exportCardHeightTimer = window.setTimeout(() => {
    card.style.transition = '';
    card.style.height = '';
    card.style.overflow = '';
  }, 480);
}

/** 每次开始导出时把成功态彻底复位(否则第二次导出会带着上一张成功卡出现)。 */
function resetExportOutcomeView(): void {
  exportOutcome = 'running';
  exportUserInteracted = false;
  window.clearTimeout(exportCardHeightTimer);
  window.clearTimeout(downloadsAfterExportTimer);
  exportCard.classList.remove('is-done', 'is-failed', 'is-log-open');
  exportCard.style.transition = '';
  exportCard.style.height = '';
  exportCard.style.overflow = '';
  exportProgress.removeAttribute('aria-hidden');
  exportSuccess.hidden = true;
  exportFoot.hidden = true;
  btnExportLog.setAttribute('aria-expanded', 'false');
  btnExportLogText.textContent = '查看渲染日志';
  btnExportOpenDir.hidden = true;
  exportTitleText.textContent = '正在导出视频';
  if (exportSuccessTitle) exportSuccessTitle.textContent = '导出成功';
  exportSuccessName.textContent = '—';
  exportSuccessSub.textContent = '';
  exportSuccessSub.classList.remove('is-warn');
}

/** 用户已经开始操作成功卡:不要在这时把浮层自动收走。 */
function pauseExportAutoClose(): void {
  if (exportOutcome === 'running') return;
  exportUserInteracted = true;
  window.clearTimeout(exportOverlayTimer);
}

function showExportOverlay(opts: { formatLabel: string; warn?: string }) {
  window.clearTimeout(exportOverlayTimer);
  exportCancelRequested = false;
  exportLastPct = 0;
  hideExportFileRow();
  /* 上一次的退场可能还没收尾:先把它清干净,否则浮层会带着 is-closing 出现(入场动画不播、
   * 而且退场一结束就立刻 hidden)。 */
  exportOverlay.classList.remove('is-closing');
  exportOverlayClosing = false;
  window.clearTimeout(exportOverlayTimer);
  exportOverlay.hidden = false;
  /* 浮层是模态的:当作一个对话框接管焦点。打开前记住是谁触发的,关闭后交还;
   * 打开期间 Tab 不会跑到被浮层盖住的页面上(防线见 holdFocusInside)。
   * 首焦点放在浮层本身而不是"取消导出":读屏先读到对话框的名字与当前状态,
   * 再按一次 Tab 才落到按钮上 —— 不会一打开就被"取消"抢到焦点。 */
  exportReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  releaseExportFocus?.();
  releaseExportFocus = holdFocusInside(exportOverlay);
  try { exportOverlay.focus(); } catch { /* 忽略 */ }
  exportFormatTag.textContent = opts.formatLabel;
  exportWarn.hidden = !opts.warn;
  exportWarn.textContent = opts.warn ?? '';
  /* 日志也随之复位:清空上一次导出的行、帧号与用时,再写一条 SYS 标记本次会话。 */
  resetRenderLog(opts.formatLabel);
  btnExportCancel.disabled = false;
  btnExportCancel.textContent = '取消导出';
  exportPercent.className = 'export-percent';
  resetExportOutcomeView();
  stopExportHeartbeat();
  exportHeartbeatStart = Date.now();
  updateExportProgress(0, '正在准备…', '');
  exportHeartbeatTimer = window.setInterval(paintExportDetail, 1000);
}

// 更新进度:百分比取整并夹到 0..100(逐帧回调按整数帧计算,可能因取整越界),进度条宽度与数字同步。
// status 是阶段描述(如「正在编码帧 3 / 300」),detail 是更细的补充信息。
function updateExportProgress(pct: number, status: string, detail = '') {
  const p = Math.max(0, Math.min(100, Math.round(pct)));
  exportLastPct = p;
  exportPercent.textContent = p + '%';
  exportBarFill.style.width = p + '%';
  syncProgressAria(exportBarFill, p);
  exportStatus.textContent = status;
  exportStageDetail = detail;
  paintExportDetail();
  /* 阶段文案 / 关键细节同步进渲染器日志(状态不变时不重复写行,见 renderLogProgress)。 */
  renderLogProgress(status, detail);
  /* 同一个进度也写到"这个文件"行上:浮层中间那个 34px 大数字是画面级的进度,
   * 行尾的小数字是这一项下载的进度 —— 用户要的"下载进度条"就是这两者一起给出来的。 */
  setExportFilePct(p);
}

// 收尾:把浮层切到 done / error / cancel 三种终态。
// done 时把文案里的字符勾「✓」换成矢量 ICON_CHECK —— 不同平台的 emoji 字体会把勾渲染成彩色方块。
// 非 error 会在 holdMs(默认 6000ms)后自动关闭浮层;用户一交互就停掉计时;失败则常驻。
function finishExportOverlay(kind: 'done' | 'error' | 'cancel', status: string, detail: string, holdMs = 6000) {
  /* 开发者日志:导出终态的原始等级/文案/细节。成功 / 失败 / 取消共用这一条路径,
   * 所以这里只埋一次就能覆盖三种结局,也不会和 setStatus 的日志重复记录参数。 */
  devEvent('export', kind + ' · ' + status, detail || undefined, kind === 'error' ? 'error' : kind === 'cancel' ? 'warn' : 'info');
  // 终态先停心跳:否则每秒的「已用时」重绘会把最终文案(含失败原因)覆盖掉
  stopExportHeartbeat();
  exportHeartbeatStart = 0;
  exportStageDetail = detail;
  /* 先清掉上一次的终态类再加:三个终态各带一段 220ms 的"落定"动效(见 style.css),
   * 不清干净的话第二次导出切到同一个终态时动画不会重播。 */
  exportPercent.classList.remove('done', 'error', 'cancel');
  exportPercent.classList.add(kind === 'done' ? 'done' : kind === 'error' ? 'error' : 'cancel');
  // 成功时把「导出完成 ✓」的字符勾换成矢量对勾
  exportStatus.innerHTML = kind === 'done' ? ICON_CHECK + esc(status.replace(/\s*✓\s*/g, '')) : esc(status);
  exportDetail.textContent = detail;
  /* 日志收尾:补最后一行结论 DONE / ERROR / ABORT(成功时会显示保存位置)。 */
  finishRenderLog(kind, status, detail);
  btnExportCancel.disabled = false;
  btnExportCancel.textContent = '关闭';
  exportOutcome = kind === 'done' ? 'done' : kind === 'error' ? 'error' : 'cancel';
  /* 完成态的出口按平台只留必要的那一个:
   *   · 桌面客户端:打开文件夹 + 重新下载(系统分享在 Windows 上没有意义);
   *   · 手机:保存到手机(Web Share;没有这个能力时退回重新下载);
   *   · 网页版:重新下载。
   * 旧版把「分享 / 保存」与「重新下载」同时亮出来,两个按钮做的是同一件事。 */
  const hasFile = kind === 'done' && !!lastExportBlob;
  const canShare = hasFile && IS_MOBILE && canShareFile();
  btnExportSave.hidden = !canShare;
  /* 打开文件夹只在桌面客户端出现:手机上没有「下载列表 / 资源管理器」这套东西,
   * 落点是系统相册(MediaStore),按钮点下去也只会是一个无效出口。 */
  btnExportOpenDir.hidden = !(hasFile && isDesktopDownloads && !IS_MOBILE);
  btnExportRedownload.hidden = !(hasFile && !canShare);
  window.clearTimeout(exportOverlayTimer);

  if (kind === 'done') {
    /* 对话框的可读名同步成「导出成功」(头部视觉淡出,但 aria-labelledby 仍指向它);
     * 成功块是 role=status,内容出现时读屏会播一次结果。 */
    exportTitleText.textContent = '导出成功';
    if (exportSuccessTitle) exportSuccessTitle.textContent = '导出成功';
    exportSuccessName.textContent = lastExportBlob ? lastExportBlob.filename : '视频文件';
    exportSuccessSub.textContent = detail;
    btnExportLog.setAttribute('aria-expanded', 'false');
    btnExportLogText.textContent = '查看渲染日志';
    /* 日志开关也在这次布局变更里一起出现:它会在高度过渡开始前多占 32px,
     * 量 h0 时卡片就先涨一下再收 —— 实测卡片会 528 -> 561 -> 314 地先鼓后缩。
     * 放进 mutate 之后 h0 才是真的起跳点,过渡只剩"收"。 */
    animateExportCardHeight(() => {
      exportCard.classList.add('is-done');
      exportCard.classList.remove('is-log-open');
      exportSuccess.hidden = false;
      exportFoot.hidden = false;
      exportProgress.setAttribute('aria-hidden', 'true');
    });
  } else if (kind === 'error') {
    /* 失败也走"结果卡":红叉 + 原因 + 默认展开的渲染器日志。
     * 以前失败只停在进度区,视觉上没有"结束"的信号;现在与成功对称(同一套环 + 笔画描出动画,
     * 只把颜色换成 --danger、对勾换成两条对角笔画)。日志默认展开 —— 这一态要回答"为什么没成",
     * 证据不能收起来;复制按钮就在下面那排出口里。 */
    exportTitleText.textContent = '导出失败';
    if (exportSuccessTitle) exportSuccessTitle.textContent = '导出失败';
    exportSuccessName.textContent = '';
    exportSuccessSub.textContent = detail || status;
    exportSuccessSub.classList.add('is-warn');
    btnExportLog.setAttribute('aria-expanded', 'true');
    btnExportLogText.textContent = '收起渲染日志';
    animateExportCardHeight(() => {
      exportCard.classList.add('is-failed', 'is-log-open');
      exportCard.classList.remove('is-done');
      exportSuccess.hidden = false;
      exportFoot.hidden = false;
      exportProgress.setAttribute('aria-hidden', 'true');
    });
  } else {
    /* 取消:保留进度区与完整日志(用户主动停的,不需要一个结果图标来宣布)。 */
    exportTitleText.textContent = '已取消导出';
    exportCard.classList.remove('is-done', 'is-failed', 'is-log-open');
    exportCard.style.transition = '';
    exportCard.style.height = '';
    exportCard.style.overflow = '';
    exportSuccess.hidden = true;
    exportFoot.hidden = true;
    exportProgress.removeAttribute('aria-hidden');
  }

  /* 移动端完成态不自动关闭:文件是异步写进系统相册的,「已保存到手机相册」这句结果
   * 需要留给用户看清(而且它不自动跳下载列表,没有别的地方会再告诉他一次)。
   * 失败态本来就不自动关(常驻,免得用户还没看清原因就消失了)。 */
  const keepOpen = hasFile && IS_MOBILE;
  if (kind !== 'error' && !keepOpen) {
    /* 成功卡上有真实动作(打开文件夹 / 重新下载)。2.6s 只够看一眼,鼠标还没移到按钮上
     * 浮层就没了 —— 拉到 6s,并且用户一旦把指针/焦点放进浮层就不再自动关闭。 */
    exportOverlayTimer = window.setTimeout(() => {
      if (exportUserInteracted) return;
      closeExportOverlay();
    }, holdMs);
  }
}

/* 关闭导出浮层:先播 140ms 退场再 hidden(与画廊面板同一套做法)。
 * 三个必须守住的点:
 *   · 逻辑上"已关闭"要立刻成立 —— 用 is-closing 标记,重复调用直接返回,不叠加定时器;
 *   · 再打开时要清掉标记(见 showExportOverlay),否则入场动画不播、浮层还会立刻消失;
 *   · 退场动画在 prefers-reduced-motion 下被压到 0.001ms,animationend 仍会触发,
 *     所以走 animationend 而不是"猜一个 140ms 定时器",少一个会漂移的常量。 */
let exportOverlayClosing = false;
/** 导出浮层的焦点防线与"打开前的那枚控件"(见 holdFocusInside)。 */
let releaseExportFocus: (() => void) | null = null;
let exportReturnFocus: HTMLElement | null = null;
function closeExportOverlay() {
  if (exportOverlayClosing || exportOverlay.hidden) return;
  window.clearTimeout(exportCardHeightTimer);
  exportOverlayClosing = true;
  exportOverlay.classList.add('is-closing');
  const finish = () => {
    exportOverlay.removeEventListener('animationend', onEnd);
    exportOverlay.classList.remove('is-closing');
    /* 交还焦点只在"焦点仍在这一层里"时做:自动关闭发生在 6s 之后,
     * 如果用户已经去别处输入,抢回焦点比不还更糟。 */
    const giveBack =
      exportOverlay.contains(document.activeElement) ||
      document.activeElement === document.body ||
      document.activeElement === null;
    releaseExportFocus?.();
    releaseExportFocus = null;
    exportOverlay.hidden = true;
    exportOverlayClosing = false;
    const back = exportReturnFocus;
    exportReturnFocus = null;
    if (giveBack && back && document.contains(back)) {
      try { back.focus(); } catch { /* 忽略 */ }
    }
  };
  /* animationend 会从子元素冒泡上来(终态落定的 220ms pop、进度条流光都挂在这棵子树里),
   * 谁先到都算数的话,退场会在半途被打断 —— 只认浮层自己那一层上的退场动画
   * (target 是浮层本身,且不是伪元素的动画)。 */
  const onEnd = (e: AnimationEvent) => {
    if (e.target !== exportOverlay || e.pseudoElement) return;
    finish();
  };
  exportOverlay.addEventListener('animationend', onEnd);
  /* 兜底:prefers-reduced-motion 下动画时长被压到 0.001ms,个别内核可能不派发 animationend,
   * 那时浮层会永远盖在界面上 —— 300ms 后强制收尾。 */
  window.setTimeout(finish, 300);
}

// 取消按钮一钮两用:导出中 = 请求取消(置位标志,等逐帧循环在检查点中断,按钮随即禁用并转成「关闭」);
// 导出已结束 = 单纯关闭浮层。
btnExportCancel.addEventListener('click', () => {
  if (!exporting) { closeExportOverlay(); return; }
  exportCancelRequested = true;
  btnExportCancel.disabled = true;
  updateExportProgress(exportLastPct, '正在取消,请稍候…');
});

/* 「保存到手机」:优先走系统分享(Web Share Level 2)。
 * 手机上这是把视频真正落到「相册 / 文件」里最可靠的方式 —— blob 下载在 iOS 上经常
 * 只留下一个临时视图,系统播放器之外的 App 根本看不到文件。
 * 必须是用户手势触发的调用,所以它挂在按钮上而不是导出结束时的自动逻辑上。
 * 分享面板被用户取消(AbortError)不算失败,只有系统不支持才退回普通下载。 */
btnExportSave.addEventListener('click', async () => {
  if (!lastExportBlob) return;
  const { blob, filename } = lastExportBlob;
  try {
    const file = new File([blob], filename, { type: blob.type || 'video/mp4' });
    if (typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: filename });
      return;
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') return; // 用户自己取消了分享面板
  }
  downloadBlob(blob, filename);
});
/* 「重新下载」:自动下载被浏览器拦截 / 手机上没找到文件时,再触发一次。
 * 桌面端走主进程落盘(会再登记一条下载记录),关掉自动保存时才退回普通下载。 */
btnExportRedownload.addEventListener('click', () => {
  if (!lastExportBlob) return;
  if (!isDesktopDownloads) { downloadBlob(lastExportBlob.blob, lastExportBlob.filename); return; }
  void saveLastExportViaDesktop()
    .then((name) => { if (name) setStatus((IS_MOBILE ? '已保存到手机相册: ' : '已保存到下载列表: ') + name); })
    .catch((e) => setStatus('保存失败: ' + ((e as Error).message || e), true));
});

/* 「打开文件夹」:桌面客户端特有。打开的是导出目录本身 —— 刚保存的文件就在里面,
 * 比"再下载一遍"更符合"我已经拿到成片"的状态。 */
btnExportOpenDir.addEventListener('click', () => {
  if (!desktopDownloads || typeof desktopDownloads.reveal !== 'function') return;
  btnExportOpenDir.disabled = true;
  Promise.resolve(desktopDownloads.reveal(''))
    .then((ok: boolean) => {
      btnExportOpenDir.disabled = false;
      if (ok) { setStatus('已打开导出文件夹'); closeExportOverlay(); return; }
      /* 失败信息要写在卡片里:此刻状态栏被浮层盖着,写在后面等于没写。 */
      exportSuccessSub.textContent = '打开文件夹失败,可关闭后用「下载列表」打开';
    })
    .catch(() => {
      btnExportOpenDir.disabled = false;
      exportSuccessSub.textContent = '打开文件夹失败,可关闭后用「下载列表」打开';
    });

});

/* 终态卡(成功 / 失败)上的日志开关:默认收起,展开/收起都走同一次卡片高度过渡;
 * 用户在看日志期间不自动关闭浮层。失败态默认展开(要回答"为什么没成")。 */
btnExportLog.addEventListener('click', () => {
  if (!exportCard.classList.contains('is-done') && !exportCard.classList.contains('is-failed')) return;
  const open = !exportCard.classList.contains('is-log-open');
  animateExportCardHeight(() => exportCard.classList.toggle('is-log-open', open));
  btnExportLog.setAttribute('aria-expanded', open ? 'true' : 'false');
  btnExportLogText.textContent = open ? '收起渲染日志' : '查看渲染日志';
  pauseExportAutoClose();
});

/* 两个「复制渲染器日志」入口:日志标题栏(导出中就有)与结束后的出口按钮。
 * 失败态是最需要它们的地方 —— 用户把这一段发过来,远好过口述"报了什么错"。 */
btnRenderLogCopy.addEventListener('click', () => {
  void copyRenderLog(btnRenderLogCopy, null, '复制');
});
btnExportLogCopy.addEventListener('click', () => {
  pauseExportAutoClose();
  void copyRenderLog(btnExportLogCopy, btnExportLogCopyText, '复制渲染日志');
});

/* 指针 / 焦点进入浮层 = 用户开始处理结果:停掉自动关闭(见 finishExportOverlay)。 */
exportOverlay.addEventListener('pointerdown', pauseExportAutoClose, true);
exportOverlay.addEventListener('keydown', pauseExportAutoClose, true);
/* 打开浮层时 focus() 落在浮层本身,那不是"用户操作";只有焦点进到里面的控件才算。 */
exportOverlay.addEventListener('focusin', (e) => {
  const t = e.target as Node | null;
  if (t && t !== exportOverlay) pauseExportAutoClose();
}, true);

/* ---------- 图标(内联 SVG,不使用 emoji / 文字符号当图标) ----------
 * ICON_RESET / ICON_CHECK 供 innerHTML 拼接复用;'.bi' 控制尺寸与配色(见 style.css)。
 * SVG 内标 aria-hidden,可读名由按钮的 title / 相邻文字提供。 */
const ICON_RESET =
  '<svg class="bi" viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
  '<path d="M2.6 8a5.4 5.4 0 1 1 1.7 3.93.8.8 0 0 0-1.1 1.16A7 7 0 1 0 1.2 8z"/>' +
  '<path d="M1 3.2a.8.8 0 0 1 1.6 0v4.2a.8.8 0 0 1-.8.8H-.2a.8.8 0 0 1 0-1.6H1z"/>' +
  '</svg>';
const ICON_CHECK =
  '<svg class="bi" viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
  '<path d="M13.9 3.5a.95.95 0 0 1 .05 1.34l-6.5 7.4a.95.95 0 0 1-1.4.05L2.2 8.6a.95.95 0 1 1 1.33-1.36l3.15 3.08 5.83-6.64a.95.95 0 0 1 1.34-.18z"/>' +
  '</svg>';

/* ---------- 下载列表与导出浮层用的图标 ----------
 * 用户要求列表里的动作不要文字按钮,改用矢量图标。做法：
 *   · 每个按钮只放图标,可读名靠 title + aria-label(读屏与鼠标悬停都拿得到);
 *   · 动作按钮统一 26x26 方形(见 .dw-acts button),列宽自然对齐;
 *   · 文件类型单独一颗图标(放在行首),不再用 "MP4" 文字角标占掉 42px。
 * 图标一律内联 SVG + fill:currentColor,跟着主题与禁用态变色,不用 emoji。
 * 这里只剩两颗:定位与移除。原来还有重命名(铅笔)与播放(三角),
 * 按需求已从列表移除,对应的常量也一并删掉(留着就是无人引用的死代码)。 */
/* 「在资源管理器里定位」= 文件夹图标。原来用的是四角向外展开的箭头 —— 那更像"全屏/展开",
 * 与"打开所在文件夹"这件事对不上;文件夹图标是这一步的通行符号,不需要靠 tooltip 才知道。 */
const ICON_REVEAL =
  '<svg class="bi" viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
  '<path d="M.54 3.87L.5 3a1 1 0 0 1 1-1h3.79a1 1 0 0 1 .7.29l.71.71H13a1 1 0 0 1 1 1v.87z"/>' +
  '<path d="M.5 5h13a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-12a1 1 0 0 1-1-1V5.5A.5.5 0 0 1 .5 5"/>' +
  '</svg>';
const ICON_TRASH =
  '<svg class="bi" viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
  '<path d="M6.5 1.2h3a1.3 1.3 0 0 1 1.3 1.3v.6h2.7a.8.8 0 0 1 0 1.6h-.5l-.7 8.5a1.6 1.6 0 0 1-1.6 1.5H5.3a1.6 1.6 0 0 1-1.6-1.5l-.7-8.5h-.5a.8.8 0 0 1 0-1.6h2.7v-.6a1.3 1.3 0 0 1 1.3-1.3zm.3 2.5h2.4v-.6h-2.4z"/>' +
  '</svg>';
/* ICON_CLOSE 随"重命名编辑态"一起删掉了 —— 它唯一的使用处是改名态的"放弃改名"按钮。 */

/** 文件类型图标:按格式返回矢量图标,未知格式用通用文件图标。 */
function iconOfFormat(format: unknown): string {
  const f = String(format || '').toUpperCase();
  if (f === 'MP4' || f === 'AVI' || f === 'WEBM' || f === 'MOV' || f === 'MKV') {
    return '<svg class="bi bi-lg" viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
      '<path d="M1.7 3.9a1.4 1.4 0 0 1 1.4-1.4h6.3v11H3.1a1.4 1.4 0 0 1-1.4-1.4z"/>' +
      '<path d="M10.4 4.2l3.2-1.9a.7.7 0 0 1 1.06.6v10.2a.7.7 0 0 1-1.06.6l-3.2-1.9z" opacity="0.72"/>' +
      '</svg>';
  }
  if (f === 'PNG' || f === 'JPG' || f === 'JPEG' || f === 'WEBP') {
    return '<svg class="bi bi-lg" viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
      '<path d="M2 3.2A1.2 1.2 0 0 1 3.2 2h9.6A1.2 1.2 0 0 1 14 3.2v9.6A1.2 1.2 0 0 1 12.8 14H3.2A1.2 1.2 0 0 1 2 12.8zm1.6.4v6l2.7-2.9 2.3 2.4 2-1.9 2.2 2.1V3.6z"/>' +
      '</svg>';
  }
  return '<svg class="bi bi-lg" viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
    '<path d="M8.6 1.4H4.4A1.4 1.4 0 0 0 3 2.8v10.4A1.4 1.4 0 0 0 4.4 14.6h7.2a1.4 1.4 0 0 0 1.4-1.4V5.8zm-.2 1.5v2.4h2.5z"/>' +
    '</svg>';
}
// 启动时一次性取出 WebCodecs 的四个构造器(浏览器不支持时都是 undefined,导出前据此回退)。
// 这些 API 只在安全上下文(https / localhost)可用,所以 resolveH264Plan 里还要额外判断 isSecureContext。
const WebVideoEncoder = (window as any).VideoEncoder;
const WebAudioEncoder = (window as any).AudioEncoder;
const WebVideoFrame = (window as any).VideoFrame;
const WebAudioData = (window as any).AudioData;

/* ---------- 运行环境能力探测(移动端加固) ----------
 * 桌面 Chrome/Edge 的能力基本是「有或没有」两态,手机上却是连续谱:同样是 Chrome,
 * 中低端机型只支持到 1080p 甚至 720p 的 H.264 硬编、不支持 AAC、内存只有桌面的十几分之一。
 * 所以这里不假设任何能力,一律「先探测、不行就降级」,并把真实原因回显到浮层。 */
/* 是否移动端(手机 / 平板)。影响:导出分辨率默认档位、是否做逐帧像素自检、
 * 无压缩透明 AVI 的内存护栏、完成态文案与「保存到手机」按钮、导出期间申请屏幕常亮。
 *
 * ⚠ 不能只看 UA:手机浏览器切到「电脑模式 / 请求桌面网站」时 UA 会被改写成桌面字符串
 *   (安卓 Chrome → "X11; Linux x86_64",iOS Safari → "Macintosh"),此时把手机当桌面处理,
 *   导出就会按原始分辨率跑、开着逐帧像素自检、透明 AVI 也不拦 —— 在手机上表现正是
 *   「点了导出就卡在初始化渲染器不动」。所以这里叠加若干**与 UA 无关**的硬件信号:
 *   ① UA 关键字:普通模式最直接;
 *   ② User-Agent Client Hints 的 mobile 位(Chromium 官方推荐的移动端判定)——
 *      安卓 Chrome/Edge 在电脑模式下**仍然**是 true,因为它描述的是设备而不是 UA 文本;
 *   ③ 主指针是粗指针(pointer: coarse)且触点数 > 1:手机/平板的触摸屏是主输入。
 *      桌面触屏笔记本(Windows 触摸屏)主指针仍是鼠标(fine),不会被误判成手机;
 *   ④ iPadOS 电脑模式:UA 变成 Macintosh/MacIntel 但触点数 > 1(真 Mac 恒为 0);
 *   ⑤ 粗指针 + 多触点 + 屏幕短边较小:安卓/iPad「电脑模式」的兜底(UA 变了,硬件没变)。
 * ⑤ 的屏幕短边阈值放宽到 1000:宁可把小尺寸触屏一体机当移动端(只是导出更保守),
 * 也不要把手机漏掉(漏掉就是卡住/崩页面)。 */
const IS_MOBILE = (() => {
  try {
    const ua = navigator.userAgent || '';
    const touchPoints = navigator.maxTouchPoints ?? 0;
    const uaMobile = /Android|iPhone|iPod|Windows Phone|Mobile|HarmonyOS|BlackBerry|Opera Mini|IEMobile|MicroMessenger|Quark|UCBrowser/i.test(ua);
    // ② Chromium 的 UA-CH:电脑模式下 UA 变桌面,但这个位不变
    const chMobile = (navigator as any).userAgentData?.mobile === true;
    // ③ 主指针粗细:媒体查询描述的是设备输入能力,不受 UA 伪装影响
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    // ④ iPadOS 电脑模式(以及 iPad 上的桌面 UA)
    const iPadDesktop = /Macintosh|MacIntel/i.test(ua + ' ' + ((navigator as any).platform || '')) && touchPoints > 1;
    // ⑤ 兜底:粗指针 + 多触点 + 小屏 = 手机/平板,哪怕 UA 自称桌面
    const shortSide = Math.min(window.screen?.width || 9999, window.screen?.height || 9999);
    const touchDesktopMode = coarse && touchPoints > 1 && shortSide <= 1000;
    /* ⑥ 原生信号(最权威,排第一):Tauri 在 Android 上注入 window.__DFAE_MOBILE__ = true
     * (见 src-tauri/src/lib.rs 的 DFAE_PLATFORM_JS)。这条以前**只被桥接层自己用**于
     * 「保存到相册」的分流,UI 从来没读过 —— 结果就是安卓 APK 里 UA / 指针判定一旦失手,
     * 整个前端按桌面端渲染,手机上看到的就是桌面布局。现在把它当唯一权威:
     * 原生说这是移动端,就一定是移动端。 */
    const nativeMobile = (window as any).__DFAE_MOBILE__ === true;
    if (import.meta.env.DEV) {
      (window as any).__mobileDetect = { nativeMobile, uaMobile, chMobile, coarse, touchPoints, iPadDesktop, shortSide, touchDesktopMode };
    }
    return nativeMobile || uaMobile || chMobile || iPadDesktop || touchDesktopMode;
  } catch { return false; }
})();

/* 完成态那个按钮的文案随端变:手机上走系统分享面板(能直接存进相册 / 发给别人),
 * 桌面上是给「下载被拦截 / 想再存一份」用的兜底入口。 */
btnExportSave.textContent = IS_MOBILE ? '保存到手机' : '分享 / 保存';
/* 手机上的落点已经是系统相册(导出会自动写入),所以那个「保存到手机」按钮在 Android
 * WebView 上本来就是隐藏的(它依赖 Web Share,WebView 不实现);留在完成态上的兜底入口
 * 是「重新下载」—— 它在手机上的真实动作是「再写一次相册」,名字要跟着改。 */
btnExportRedownload.textContent = IS_MOBILE ? '重新保存到相册' : '重新下载';
/* 能力不足的设备提前告知 —— 等用户按了导出才说就晚了。
 * 提示条会被 syncExportFormatUI 随格式切换重写,所以这里只在启动时写一次做首屏提示;
 * 真正导出时浮层里还有带完整原因与建议的说明。 */
if (!WebVideoEncoder || !window.isSecureContext) {
  setExportHint('本机不支持 WebCodecs H.264:MP4 将改用兼容录制(带音轨),AVI 将改用 MJPEG', true);
}

/* 屏幕常亮(Wake Lock):手机导出少则几十秒、多则十几分钟,屏幕一黑系统就把标签页冻结,
 * 表现是「进度卡住不动」或直接被系统杀掉。不支持 / 被拒绝都不影响导出,失败一律忽略。 */
let exportWakeLock: any = null;
async function acquireExportWakeLock(): Promise<void> {
  try {
    const wl = (navigator as any).wakeLock;
    if (!wl || document.visibilityState !== 'visible') return;
    exportWakeLock = await wl.request('screen');
    if (exportWakeLock && typeof exportWakeLock.addEventListener === 'function') {
      exportWakeLock.addEventListener('release', () => { exportWakeLock = null; });
    }
  } catch { exportWakeLock = null; }
}
function releaseExportWakeLock(): void {
  try { if (exportWakeLock && typeof exportWakeLock.release === 'function') exportWakeLock.release(); } catch { /* ignore */ }
  exportWakeLock = null;
}
// 回到前台时补申请一次(系统会在切走时自动释放常亮锁)
document.addEventListener('visibilitychange', () => {
  if (exporting && document.visibilityState === 'visible') void acquireExportWakeLock();
});

/* ---------- H.264(codec string)自动选级 ----------
 * WebCodecs 的 codec string 里写死了 AVC Level(原为 4.2 = 0x2A),而 Level 4.2 的
 * 最大宏块面积只有 8704 宏块(≈1920×1080)。「位置暴露动画」画布是 3840×1080,
 * 已编码面积 4177920 像素 > Level 4.2 上限 2228224:
 * Chrome 在 configure() 时并不抛错(状态仍是 configured),而是直接把编码器关掉,
 * 于是紧接着第一次 encode() 抛出:
 *   Failed to execute 'encode' on 'VideoEncoder': Cannot call 'encode' on a closed codec.
 * (真正的原因留在 error 回调里,而旧代码在回调里 throw,根本传不到 UI。)
 * 这里按分辨率/帧率算出所需的最低 Level 再配置,并在开跑前用 isConfigSupported 校验。 */
// 固定码率 30 Mbps(单位 bit/s):HUD 动画以大面积纯色加锐利文字为主,码率给足才压得住文字边缘的块效应。
// 1080p 与 4K 共用同一常量(对两者都够高),不按分辨率细分,文件体积主要由时长决定。
const H264_BITRATE = 30_000_000;
/* HEVC 比 H.264 省约 40% 码率,同样画质下用一半码率即可;30 Mbps 对它偏高。 */
const HEVC_BITRATE = 15_000_000;
const AVC_PROFILE_HIGH = '6400'; // High Profile(与原来的 avc1.64002a 一致)
const AVC_PROFILE_MAIN = '4d00';
const AVC_PROFILE_BASELINE = '42e0';
/* [Level 名称, level_idc, 最大宏块数 MaxFS, 最大宏块率 MaxMBPS] —— ITU-T H.264 表 A-1 */
const AVC_LEVELS: [string, number, number, number][] = [
  ['3.1', 0x1f, 3600, 108000],
  ['3.2', 0x20, 5120, 216000],
  ['4.0', 0x28, 8192, 245760],
  ['4.1', 0x29, 8192, 245760],
  ['4.2', 0x2a, 8704, 522240],
  ['5.0', 0x32, 22080, 589824],
  ['5.1', 0x33, 36864, 983040],
  ['5.2', 0x34, 36864, 2073600],
  ['6.0', 0x3c, 139264, 4177920],
  ['6.1', 0x3d, 139264, 8355840],
  ['6.2', 0x3e, 139264, 16711680],
];

/* 按「已编码尺寸」(宽高各自向上取整到 16 的倍数)算所需的最低 Level:
 * 3840×1080 → 3840×1088 = 240×68 = 16320 宏块 → Level 5.0(上限 22080);
 * 1920×1080 → 120×68 = 8160 宏块 → Level 4.0(上限 8192)。 */
function avcMinLevelIndex(w: number, h: number, fps: number): number {
  const mbs = Math.ceil(w / 16) * Math.ceil(h / 16);
  const mbsPerSec = mbs * Math.max(1, Math.round(fps));
  for (let i = 0; i < AVC_LEVELS.length; i++) {
    const maxFs = AVC_LEVELS[i][2], maxMbps = AVC_LEVELS[i][3];
    if (mbs <= maxFs && mbsPerSec <= maxMbps) return i;
  }
  return AVC_LEVELS.length - 1;
}

/* HEVC 层级:[名称, level_idc, 最大宏块数 MaxFS, 最大宏块率 MaxMBPS](HEVC 表 A.1)。
 * codec string 用 hvc1 而不是 hev1 —— 前者是 length-prefixed NAL,QuickTime / Safari 才能识别。 */
const HEVC_LEVELS: [string, number, number, number][] = [
  ['4.0', 120, 8192, 245760],
  ['4.1', 123, 8192, 491520],
  ['5.0', 150, 22080, 589824],
  ['5.1', 153, 36864, 983040],
  ['5.2', 156, 36864, 2073600],
];
function hevcMinLevelIndex(w: number, h: number, fps: number): number {
  const mbs = Math.ceil(w / 16) * Math.ceil(h / 16);
  const mbsPerSec = mbs * Math.max(1, Math.round(fps));
  for (let i = 0; i < HEVC_LEVELS.length; i++) {
    if (mbs <= HEVC_LEVELS[i][2] && mbsPerSec <= HEVC_LEVELS[i][3]) return i;
  }
  return HEVC_LEVELS.length - 1;
}

/* 探测一个编码配置本机能不能编,**并且限时**。
 * 安卓/iOS 上 isConfigSupported 不是纯查询:系统会真的去实例化一个硬编码器来试,
 * 个别机型会长时间不返回(媒体服务被占满时尤其明显)。这里 1.5s 不返回就按「探测不到」处理,
 * 让调用方尽早放弃 —— 否则表现就是进度停在「正在探测本机编码能力」不动。
 * 返回 TIMED_OUT 表示「探测器本身没响应」,与「明确不支持(false)」要区分开:
 * 前者说明再试其他组合也没意义,应当直接改走兼容路径。 */
const ENCODER_PROBE_TIMEOUT_MS = 1500;
async function probeVideoConfig(cfg: any): Promise<boolean | TimedOut> {
  try {
    const r = await raceTimeout(Promise.resolve(WebVideoEncoder.isConfigSupported(cfg)), ENCODER_PROBE_TIMEOUT_MS);
    if (r === TIMED_OUT) return TIMED_OUT;
    return !!(r && r.supported);
  } catch { return false; } // 该组合不被支持
}

/* 限时试编:isConfigSupported 只回答「配置合法」,不保证编码器真的快。
 * 实测 HEVC 即便对 prefer-software 也常答 supported,但 30 帧耗时从 200ms 劣化到 6s;
 * WKWebView 更是三种 hardwareAcceleration 取值编出的字节完全相同。只有真编几帧并计时,
 * 才能证明「这个 family + hint 在本机确实走得通且够快」。
 * 用一张 16×16 的纯色帧试编 15 帧(与真实分辨率无关,编码固定开销才是要测的对象),
 * 1.5s 内编完才算通过;任何异常/超时都返回 false,让调用方退到下一档。 */
const TRIAL_ENCODE_FRAMES = 15;
async function trialEncode(cfg: any): Promise<number | null> {
  if (!WebVideoEncoder || !WebVideoFrame) return null;
  let enc: any = null;
  /* 关键:VideoToolbox 初始化失败是【异步 error 回调】报的(实测 configure 成功、喂到第 13 帧才报
   * Failed to initialize video encode accelerator),flush() 未必 reject。若不记录这个回调,
   * 试编会误判成功 —— 这正是首轮修复仍掉到兼容录制的原因。 */
  let encodeFailed = false;
  const t0 = performance.now();
  const frames: any[] = [];
  try {
    enc = new WebVideoEncoder({
      output: (c: any) => { try { c.close?.(); } catch { /* 忽略 */ } },
      error: () => { encodeFailed = true; },
    });
    /* 试编统一用 64×64,与 configure 的尺寸必须一致(帧尺寸不匹配 encode 会直接抛错)。
     * 取 64 而非 16:部分 HEVC 硬编码器对极小尺寸有下限要求。码率与帧率沿用真实配置,
     * 只把分辨率换掉 —— 测的是编码器的启动/固定开销。 */
    enc.configure({ ...cfg, width: 64, height: 64 });
    /* BGRA 纯色帧:64×64 极小,15 帧的编码固定开销足以区分硬件(百毫秒级)与软件(秒级)。 */
    const buf = new Uint8Array(64 * 64 * 4);
    buf.fill(128);
    for (let i = 0; i < TRIAL_ENCODE_FRAMES; i++) {
      const vf = new WebVideoFrame(buf, { format: 'BGRA', width: 64, height: 64, timestamp: i * 1000 });
      frames.push(vf);
      enc.encode(vf, { keyFrame: i === 0 });
    }
    const done = await raceTimeout(Promise.resolve(enc.flush()).then(() => true).catch(() => false), ENCODER_PROBE_TIMEOUT_MS);
    /* flush 兑现后让出一个微任务,给可能滞后的 error 回调落地的机会。 */
    await Promise.resolve();
    return done === true && !encodeFailed ? Math.round(performance.now() - t0) : null;
  } catch { return null; }
  finally {
    for (const f of frames) { try { f.close(); } catch { /* 忽略 */ } }
    try { if (enc && enc.state !== 'closed') enc.close(); } catch { /* 忽略 */ }
  }
}

/* 整轮探测的总护栏:15s / 40 次。正常机器(桌面 Chrome)几十次探测合计只要几十毫秒,
 * 到不了这两个上限;它们只在「编码器明显有问题」的机器上生效。 */
const PROBE_BUDGET_MS = 15000;
const PROBE_MAX_COUNT = 40;

/* 编码方案(plan)= codec string + 实际编码尺寸 + 帧率 + 码率。
 * 相比原来「只挑 codec string、尺寸固定为动画原始分辨率」,这里允许编码尺寸小于原始尺寸:
 * 手机的 H.264 硬编码器普遍不支持 4K(甚至只到 1080p),原来会直接报「不支持该配置」而整段导出失败。 */
type VideoFamily = 'avc' | 'hevc' | 'vp9';
/** WebCodecs 的硬件加速提示:默认 no-preference;prefer-hardware 在 Apple Silicon 上走 VideoToolbox。 */
type HardwareHint = 'no-preference' | 'prefer-hardware' | 'prefer-software';
type H264Plan = {
  codec: string;
  /** 编码族:HEVC / H.264(硬件编码)/ VP9(软件编码,无硬件编码时的离线兜底) */
  family: VideoFamily;
  width: number;
  height: number;
  fps: number;
  scale: number;
  bitrate: number;
  /** 传给 VideoEncoder.configure 的硬件加速提示(默认 no-preference)。 */
  hardwareAcceleration?: HardwareHint;
  /** 探测阶段 15 帧限时试编耗时(ms),未试编时为 undefined。 */
  probeEncodeMs?: number;
};

/* VP9 的 codec string 候选:profile 固定 0(8-bit 4:2:0),level 从低到高试。
 * 为什么需要它:一部分安卓 WebView **没有可用的 H.264 编码器**,只能退回 MediaRecorder 实时录制
 * —— 渲染慢就会帧率低、时长被拉长。而 Chromium 的 VP9 编码器是**软件实现**,不依赖系统组件,
 * 用在离线逐帧编码上就能拿到「时长精确、不受渲染速度影响」的 MP4。 */
const VP9_CODEC_CANDIDATES = ['vp09.00.10.08', 'vp09.00.31.08', 'vp09.00.41.08', 'vp09.00.50.08', 'vp09.00.51.08'];

/* 分辨率降级阶梯:从用户选的档位(或 auto 推出来的档位)往下试。
 * 降档同时带来两个好处:硬编码器更可能接受,内存与编码耗时也成比例下降
 * ——手机长导出最容易挂在「4K×60fps 满载跑十几分钟」上(过热降频、被系统回收)。 */
const H264_SCALE_LADDER = [1, 0.75, 0.5, 0.375];

/* H.264 用 4:2:0 色度采样,编码尺寸必须能被 2 整除;奇数宽高会被硬编码器直接拒绝。 */
function evenDim(n: number): number { return Math.max(2, Math.round(n / 2) * 2); }

/* auto 档位的基准缩放:桌面 = 原始分辨率(与既有行为完全一致);
 * 移动端等比压到 1080p 级(不裁切、不改宽高比),避免手机上动辄十几分钟的满载导出。
 * 用户在下拉里显式选了百分比就完全按所选走,这里不再插手。 */
function baseExportScale(w: number, h: number): number {
  if (!IS_MOBILE) return 1;
  return Math.min(1, 1920 / w, 1080 / h);
}

/* 按编码尺寸折算码率:30 Mbps 是按 4K 定的,降到 1080p 还用 30 Mbps 只会白白撑大文件。
 * 按像素数等比缩放;scale = 1 时严格等于 H264_BITRATE,保证桌面端导出结果一字不变。 */
function bitrateFor(w: number, h: number, baseW: number, baseH: number): number {
  const k = (w * h) / Math.max(1, baseW * baseH);
  return Math.max(4_000_000, Math.round(H264_BITRATE * k));
}

/* 选编码方案:沿阶梯逐档降分辨率,每档从「规格算出的最低 Level」往上试(Level 4.0 直接用原来的
 * 4.2 字符串,避免 1080p 导出的既有行为发生变化),High 不行再退 Main / Baseline,
 * 一档分辨率全试不通就把帧率从 60 降到 30 再试。全部失败返回 null —— 由调用方改走兼容路径,
 * 所以这里不抛异常,只如实回报「试过哪些组合」。 */
async function resolveH264Plan(w: number, h: number, fps: number, reqScale = 1): Promise<H264Plan | null> {
  /* 四个构造器缺一不可:VideoFrame 缺失时即便编码器存在也无法从画布取帧
   * ——这里一并挡掉,让调用方直接改走兼容录制,而不是跑到一半抛「构造器不存在」。 */
  if (!WebVideoEncoder || !WebVideoFrame || !window.isSecureContext) return null;
  const ladder = H264_SCALE_LADDER.filter((s) => s <= reqScale + 1e-6);
  const fpsList = fps > 30 ? [fps, 30] : [fps];
  const deadline = performance.now() + PROBE_BUDGET_MS;
  let probes = 0;
  /* 两遍:第一遍带 prefer-hardware(Apple Silicon 上 = VideoToolbox),全失败再按原样无 hint 试一遍。
   * 保留第二遍是硬要求 —— 精简版/关硬件的构建上 prefer-hardware 会一路 false,没有保底就 entirely 出不了片。 */
  hardwarePass: for (const hint of ['prefer-hardware', undefined] as (HardwareHint | undefined)[]) {
    const tried = new Set<string>();
    for (const scale of (ladder.length ? ladder : [1])) {
      const cw = evenDim(w * scale), ch = evenDim(h * scale);
      const bitrate = bitrateFor(cw, ch, w, h);
      for (const f of fpsList) {
        const key = cw + 'x' + ch + '@' + f;
        if (tried.has(key)) continue;
        tried.add(key);
        let startLevel = avcMinLevelIndex(cw, ch, f);
        if (AVC_LEVELS[startLevel] && AVC_LEVELS[startLevel][0] === '4.0') startLevel = 4; // → 4.2(与既有 1080p 行为一致)
        const profiles = [AVC_PROFILE_HIGH, AVC_PROFILE_MAIN, AVC_PROFILE_BASELINE];
        for (let i = startLevel; i < AVC_LEVELS.length; i++) {
          const idc = AVC_LEVELS[i][1].toString(16).padStart(2, '0');
          for (const prof of profiles) {
            /* 探测次数与总耗时都必须封顶:没有上限时一轮最坏要试近 300 个组合,
             * 手机上每次探测都要真的起一次硬编码器,整段可能耗掉几十秒到几分钟(看着就是卡死)。 */
            if (probes >= PROBE_MAX_COUNT || performance.now() > deadline) return null;
            probes++;
            const codec = 'avc1.' + prof + idc;
            const cfg = { codec, width: cw, height: ch, bitrate, framerate: f, ...(hint ? { hardwareAcceleration: hint } : {}) };
            const ok = await probeVideoConfig(cfg);
            if (ok === TIMED_OUT) return null; // 探测器不响应:直接改走兼容路径,别再一轮轮试
            if (ok) {
              if (hint === 'prefer-hardware') {
                /* isConfigSupported 只答「配置合法」,不保证 VideoToolbox 加速器真能起来。
                 * macOS 实测:configure 成功、喂第一帧才报 Failed to initialize video encode
                 * accelerator,1080p 与 540p 都一样 —— 这是全局性失败,换 codec/level/分辨率
                 * 都救不回来。这里跑一次 15 帧限时试编提前捕到它,整遍硬件方案作废,
                 * 直接退到 no-preference 让 Chromium 自选软件编码器(否则整段导出掉到兼容录制)。 */
                const trialMs = await trialEncode(cfg);
                if (trialMs === null) {
                  renderLogAppend('CODEC', '硬件加速试编失败(加速器不可用)· 改用软件编码', 'info');
                  continue hardwarePass;
                }
                return { codec, family: 'avc', width: cw, height: ch, fps: f, scale: cw / w, bitrate, hardwareAcceleration: hint, probeEncodeMs: trialMs };
              }
              return { codec, family: 'avc', width: cw, height: ch, fps: f, scale: cw / w, bitrate, hardwareAcceleration: hint };
            }
          }
        }
      }
    }
  }
  return null;
}

/* HEVC 阶梯:只在 prefer-hardware 下探测。HEVC 的软件编码比 H.264 慢一个数量级,
 * 对「有硬件才用」这条规则尤其要严:isConfigSupported 对 prefer-software 也常答 supported,
 * 必须再跑一次限时试编(15 帧 / 1.5s)才算数 —— 试编不过就退到 H.264,绝不硬上。
 * 放在 H.264 之前,因为同样画质下 HEVC 体积小约 40%,且 Apple Silicon 上 VideoToolbox 原生支持。 */
async function resolveHevcPlan(w: number, h: number, fps: number, reqScale = 1): Promise<H264Plan | null> {
  if (!WebVideoEncoder || !WebVideoFrame || !window.isSecureContext) return null;
  const ladder = H264_SCALE_LADDER.filter((s) => s <= reqScale + 1e-6);
  const fpsList = fps > 30 ? [fps, 30] : [fps];
  const deadline = performance.now() + PROBE_BUDGET_MS;
  let probes = 0;
  for (const scale of (ladder.length ? ladder : [1])) {
    const cw = evenDim(w * scale), ch = evenDim(h * scale);
    /* HEVC 码率按独立常量算,不复用 bitrateFor(那个基于 H.264 的 30 Mbps 基准)。 */
    const k = (cw * ch) / Math.max(1, w * h);
    const bitrate = Math.max(3_000_000, Math.round(HEVC_BITRATE * k));
    for (const f of fpsList) {
      const startLevel = hevcMinLevelIndex(cw, ch, f);
      for (let i = startLevel; i < HEVC_LEVELS.length; i++) {
        if (probes >= PROBE_MAX_COUNT || performance.now() > deadline) return null;
        probes++;
        /* hvc1.1.6.L<level>.B0:Main Profile / Main Tier / 无约束标志。
         * hvc1(带内参数集)而非 hev1 —— 后者 QuickTime / Safari 不认。 */
        const codec = 'hvc1.1.6.L' + HEVC_LEVELS[i][1] + '.B0';
        const cfg = { codec, width: cw, height: ch, bitrate, framerate: f, hardwareAcceleration: 'prefer-hardware' as HardwareHint };
        const ok = await probeVideoConfig(cfg);
        if (ok === TIMED_OUT) return null;
        if (!ok) continue;
        /* 关键一道闸:真编 15 帧计时,过了才认。软件编码在这里会被 1.5s 限时淘汰。 */
        const trialMs = await trialEncode(cfg);
        if (trialMs === null) continue;
        return { codec, family: 'hevc', width: cw, height: ch, fps: f, scale: cw / w, bitrate, hardwareAcceleration: 'prefer-hardware', probeEncodeMs: trialMs };
      }
    }
  }
  return null;
}

/* 选视频编码方案:**先 H.264(硬编,快),没有再试 VP9(软件编码,离线兜底)**。
 * 为什么要有第二档:没有 H.264 的机型以前只能走 MediaRecorder 实时录制 —— 渲染慢就会
 * 低帧率、时长被拉长(用户实测 3.95 秒动画变 58 秒/6 秒)。VP9 走 WebCodecs 离线逐帧编码,
 * 再配 mp4-muxer 封装,时长与帧率都不再受渲染速度影响。VP9-in-MP4 在 Android 10+ 的原生播放器可播。
 * 返回 null 才轮到实时录制。 */
async function resolveVideoPlan(w: number, h: number, fps: number, reqScale = 1): Promise<H264Plan | null> {
  /* 编码阶梯:HEVC(硬件,体积小)→ H.264(硬件,兼容最好)→ VP9(软件,离线兜底)。
   * HEVC 只在整段探测的最前面试一次,失败不会拖慢 H.264 路径(各自独立预算)。 */
  const hevc = await resolveHevcPlan(w, h, fps, reqScale);
  if (hevc) {
    renderLogAppend('CODEC', 'HEVC 硬件编码可用 · ' + hevc.codec + ' · 已通过 15 帧限时试编', 'info');
    return hevc;
  }
  const avc = await resolveH264Plan(w, h, fps, reqScale);
  if (avc) return avc;
  if (!WebVideoEncoder || !WebVideoFrame || !window.isSecureContext) return null;
  const ladder = H264_SCALE_LADDER.filter((s) => s <= reqScale + 1e-6);
  const fpsList = fps > 30 ? [fps, 30] : [fps];
  const deadline = performance.now() + PROBE_BUDGET_MS;
  let probes = 0;
  for (const scale of (ladder.length ? ladder : [1])) {
    const cw = evenDim(w * scale), ch = evenDim(h * scale);
    const bitrate = bitrateFor(cw, ch, w, h);
    for (const f of fpsList) {
      for (const codec of VP9_CODEC_CANDIDATES) {
        if (probes >= PROBE_MAX_COUNT || performance.now() > deadline) return null;
        probes += 1;
        const ok = await probeVideoConfig({ codec, width: cw, height: ch, bitrate, framerate: f });
        if (ok === TIMED_OUT) return null;
        if (ok) {
          renderLogAppend('CODEC', '本机没有可用的 H.264 · 改用 VP9 离线编码(' + cw + '×' + ch + '@' + f + ')', 'warn');
          return { codec, family: 'vp9', width: cw, height: ch, fps: f, scale: cw / w, bitrate };
        }
      }
    }
  }
  return null;
}

// codec string → 可读的「High / Level 5.0」,仅用于错误提示与状态显示。
// avc1.PPCCLL:PP = profile_idc、CC = 约束标志位、LL = level_idc,这里取后两位查 AVC_LEVELS 还原名称。
function avcProfileLevelName(codec: string | null): string {
  if (!codec) return '未知';
  const hex = codec.split('.')[1] || '';
  if (hex.length < 6) return codec;
  const idc = parseInt(hex.slice(4, 6), 16);
  const hit = AVC_LEVELS.find((l) => l[1] === idc);
  const prof = hex.slice(0, 4).toLowerCase();
  const profName = prof === AVC_PROFILE_HIGH ? 'High' : prof === AVC_PROFILE_MAIN ? 'Main' : prof === AVC_PROFILE_BASELINE ? 'Baseline' : prof;
  return profName + ' / Level ' + (hit ? hit[0] : '0x' + idc.toString(16));
}

// mp4-muxer 与 AVI 帧收集器共用的最小接口:只要能把编码后的 chunk 交出去即可,
// 这样 runWebCodecsExport 不必关心最终封装成 MP4 还是 AVI。
type MuxerLike = { addVideoChunk: (chunk: any, meta: any) => void; addAudioChunk: (chunk: any, meta: any) => void };

/* 「本机编不了这个配置」专用错误:与导出中途的其他故障区分开 ——
 * 前者可以自动降一档分辨率重试或改走兼容格式,后者只能如实报错。 */
class EncoderConfigError extends Error {}

/* ---------- 媒体编码期异常的归一 ----------
 * WebCodecs / MediaRecorder 在「先答支持、真正 encode 时却拒绝」时抛的是 DOMException:
 *   EncodingError / NotSupportedError / InvalidStateError / OperationError / AbortError / DataError。
 * 这在老内核上非常常见(实测安卓 WebView 103 一类机型:isConfigSupported 回答 supported,
 * 一喂帧编码器就关闭,用户看到的就是一句没有上下文的「EncodingError」→ 导出直接失败)。
 * 这里统一判名字并转成上面两种可降级的错误,让既有降级链路(降档重试 → 兼容录制 / MJPEG)
 * 真正有机会跑起来;渲染、取消等非编码异常原样抛出,不被误判。 */
const MEDIA_CODEC_ERROR_NAMES = ['EncodingError', 'NotSupportedError', 'InvalidStateError', 'OperationError', 'AbortError', 'DataError'];
function isMediaCodecError(e: unknown): boolean {
  const name = (e as { name?: unknown } | null)?.name;
  return typeof name === 'string' && MEDIA_CODEC_ERROR_NAMES.includes(name);
}
/** 把编码期异常整理成「名字: 原因」的一句人话(日志与提示共用)。 */
function mediaErrorText(e: unknown): string {
  if (!e) return '未知错误';
  const anyE = e as { name?: unknown; message?: unknown };
  const name = typeof anyE.name === 'string' && anyE.name !== 'Error' ? anyE.name + ': ' : '';
  const msg = typeof anyE.message === 'string' && anyE.message ? anyE.message : String(e);
  return name + msg;
}
/** 视频编码失败 → EncoderConfigError(可降档重试 / 改走录制)。 */
function asVideoEncoderError(e: unknown, context: string): Error {
  if (e instanceof EncoderConfigError || e instanceof AudioCodecUnavailableError || e instanceof ExportCancelledError) {
    return e as Error;
  }
  return new EncoderConfigError(context + ':' + mediaErrorText(e));
}
/** 音频编码失败 → AudioCodecUnavailableError(可换 Opus / 改走录制)。 */
function asAudioEncoderError(e: unknown, context: string): Error {
  if (e instanceof AudioCodecUnavailableError || e instanceof ExportCancelledError) return e as Error;
  return new AudioCodecUnavailableError(context + ':' + mediaErrorText(e));
}
/** 导出失败提示:DOMException 的名字对用户毫无意义,换成「是什么 + 怎么办」,原信息附在后面。 */
function readableExportError(e: unknown): string {
  const name = (e as { name?: unknown } | null)?.name;
  if (name === 'EncodingError' || name === 'NotSupportedError') {
    return '本机的媒体编码器拒绝了这段内容(' + name + '),通常是系统 WebView 内核偏老,或该分辨率 / 编码格式不被支持。'
      + '请把「分辨率」降到更低档再试,或在电脑上的 Chrome / Edge 导出。原始信息:' + mediaErrorText(e);
  }
  return (e as { message?: unknown } | null)?.message ? String((e as { message: unknown }).message) : String(e);
}

/* flush 的超时上限:编码器正常工作时 flush 只是把队列里剩下几帧吐出来(秒级);
 * 60s 不是性能预期,而是「已经不正常了」的判定线 —— 到了就报错,不要让用户对着 99% 干等。
 * 音频侧的队列短得多,给 20s。 */
const VIDEO_FLUSH_TIMEOUT_MS = 60000;
const AUDIO_FLUSH_TIMEOUT_MS = 20000;

/* 统一的 WebCodecs 编码驱动:
 * ① 开跑前用 isConfigSupported 校验 codec / 分辨率,失败给出可读原因;
 * ② 编码器因故关闭时抛出 error 回调里的真实原因,而不是「closed codec」;
 * ③ 结束/取消时一定 close,不泄漏硬件编码器。 */
/* 参数约定:
 *   encodeFrame(enc, i) 由调用方实现「渲染第 i 帧 → new VideoFrame(canvas) → enc.encode」,
 *                       i 是【输出帧序号】(0..totalFrames-1),不是动画帧号;
 *   onProgress(p, detail) 每 12 帧回调一次,p 是输出帧进度(0..100),不含封装与下载阶段;
 *   audio 为 null 表示本次导出没有音轨(AVI 的音频走 PCM,另行封装)。 */
async function runWebCodecsExport(
  muxer: MuxerLike, plan: H264Plan, totalFrames: number,
  onProgress: (p: number, detail?: string) => void,
  encodeFrame: (enc: any, i: number) => Promise<void>,
  audio: { numCh: number; frames: number; config: AudioConfig; sample: (planar: Float32Array, off: number, n: number) => void } | null,
  /* 已编码视频字节数回调:导出浮层用它按"已编码帧"推算最终体积(而不是拿目标码率瞎猜)。
   * 可选 —— AVI / 录制路径不传。 */
  onVideoBytes?: (bytes: number) => void,
): Promise<void> {
  const { codec, width: w, height: h, fps: fr, bitrate } = plan;
  /* 视频 / 音频的错误分开记:两条轨的降级方式完全不同(视频降档或改录制、音频换 Opus),
   * 混在一个 encError 里就分不清该换哪条,只能整段失败。 */
  let videoFail: any = null;
  let audioFail: any = null;
  const videoEncoder = new WebVideoEncoder({
    output: (chunk: any, meta: any) => {
      /* 先记账再交给 muxer:muxer 的缓冲在 finalize 之前拿不到,想给用户看"实时体积"
       * 只能在这一层累加编码器吐出的 chunk 字节数。 */
      if (onVideoBytes) {
        try { onVideoBytes(Number(chunk.byteLength) || 0); } catch { /* 记账失败不影响封装 */ }
      }
      muxer.addVideoChunk(chunk, meta);
    },
    error: (e: any) => { if (!videoFail) videoFail = e; },
  });
  let audioEncoder: any = null;
  const audioSrc = audio && audio.numCh > 0 ? audio : null; // 局部引用,便于在闭包/循环里做非空收窄
  if (audioSrc && WebAudioEncoder && WebAudioData) {
    try {
      audioEncoder = new WebAudioEncoder({
        output: (chunk: any, meta: any) => muxer.addAudioChunk(chunk, meta),
        error: (e: any) => { if (!audioFail) audioFail = e; },
      });
    } catch (e) {
      // 构造函数就抛错(个别 WebView 的 AudioEncoder 只是个空壳):按「这条音轨编不了」上抛,
      // 由 exportVideoMp4 决定是换 Opus 再试,还是交给兼容录制
      throw new AudioCodecUnavailableError(audioSrc.config.label + ' 编码器创建失败: ' + ((e as Error).message || e));
    }
  }

  try {
    const chk = await probeVideoConfig({ codec, width: w, height: h, bitrate, framerate: fr, ...(plan.hardwareAcceleration ? { hardwareAcceleration: plan.hardwareAcceleration } : {}) });
    /* 探测器本身没响应:说明本机的媒体编码服务已经不可用,再试别的组合也会一路超时,
     * 直接按「配置不可用」抛出,让调用方走兼容录制 / MJPEG 路径(而不是原地卡住)。 */
    if (chk === TIMED_OUT) {
      throw new EncoderConfigError('本机 H.264 编码器没有响应(能力探测超时,'
        + avcProfileLevelName(codec) + ', ' + w + '×' + h + ')。请改用电脑上的 Chrome / Edge 导出,或勾选「透明背景」导出 AVI。');
    }
    if (!chk) {
      throw new EncoderConfigError('H.264 编码配置不受支持(' + avcProfileLevelName(codec) + ', ' + w + '×' + h + ')');
    }
    try {
      const encCfg: any = { codec, width: w, height: h, bitrate, framerate: fr };
      if (plan.hardwareAcceleration) encCfg.hardwareAcceleration = plan.hardwareAcceleration;
      videoEncoder.configure(encCfg);
      /* family + hardwareAcceleration + 试编耗时一起打出来:这是判断「VideoToolbox 到底有没有生效」的
       * 唯一可核对证据(活动监视器里 VTEncoderXPCService 是否起来是另一半证据)。 */
      const familyName = plan.family === 'hevc' ? 'HEVC' : plan.family === 'vp9' ? 'VP9' : 'H.264';
      const codecName = plan.family === 'avc' ? avcProfileLevelName(codec) : codec;
      renderLogAppend('ENC', familyName + ' 编码器已配置 · ' + codecName + ' · '
        + w + '×' + h + ' · ' + (bitrate / 1e6).toFixed(1) + ' Mbps · 硬件提示 '
        + (plan.hardwareAcceleration || 'no-preference')
        + (plan.probeEncodeMs !== undefined ? ' · 试编 ' + plan.probeEncodeMs + 'ms' : ''), 'info');
    } catch (e) {
      /* 少数浏览器会先答「支持」再在 configure 时拒绝(见 H.264 选级那段注释):
       * 归一到 EncoderConfigError,调用方据此自动降一档重试 / 改走兼容路径。 */
      throw new EncoderConfigError('H.264 编码器拒绝该配置(' + w + '×' + h + '): ' + ((e as Error).message || e));
    }
    // 采样率必须与 exportVideoMp4 的重采样目标、muxer 里 audio.sampleRate 完全一致,
    // 对不上会出现音调偏移或时长漂移。AAC-LC 与 Opus 都按 48kHz 播音轨,链路只有一份。
    if (audioEncoder && audioSrc) {
      try {
        audioEncoder.configure(audioSrc.config);
        renderLogAppend('ENC', audioSrc.config.label + ' 编码器已配置 · ' + audioSrc.config.numberOfChannels + 'ch · '
          + (audioSrc.config.bitrate / 1000) + ' kbps · 48 kHz', 'info');
      } catch (e) {
        /* 「isConfigSupported 说支持、configure 却拒绝」的硬编码器实测存在:
         * 归一到同一个专用错误,让 exportVideoMp4 换 Opus 再试 / 上层改走兼容录制,
         * 而不是整段导出失败或无声。 */
        throw new AudioCodecUnavailableError(audioSrc.config.label + ' 编码器拒绝了配置(' + audioSrc.config.numberOfChannels
          + 'ch / ' + audioSrc.config.bitrate + 'bps): ' + ((e as Error).message || e));
      }
    }

    if (audioEncoder && audioSrc) {
      // 帧长跟着编码格式走(AudioConfig.frameSamples):AAC-LC 固定 1024,Opus 用 20ms = 960。
      // 时间戳单位是【微秒】,由采样偏移 off 换算(off / 48000 秒);planar 复用同一块缓冲区,
      // 尾帧不足一帧时由 sample 内部补零,多余内容不会被读取(numberOfFrames 只取 n)。
      const frameSamples = audioSrc.config.frameSamples;
      const planar = new Float32Array(frameSamples * audioSrc.numCh);
      for (let off = 0; off < audioSrc.frames; off += frameSamples) {
        if (audioFail) throw asAudioEncoderError(audioFail, '音轨编码器出错');
        const n = Math.min(frameSamples, audioSrc.frames - off);
        audioSrc.sample(planar, off, n); // 尾部不足一帧的部分由 sample 内部补零
        const audioData = new WebAudioData({
          format: 'f32-planar', sampleRate: 48000, numberOfChannels: audioSrc.numCh,
          numberOfFrames: n, timestamp: Math.round((off / 48000) * 1e6), data: planar,
        });
        try {
          audioEncoder.encode(audioData);
        } catch (e) {
          audioData.close();
          throw asAudioEncoderError(e, audioSrc.config.label + ' 音轨编码失败');
        }
        audioData.close();
      }
      renderLogAppend('AUDIO', audioSrc.config.label + ' 喂入 ' + Math.ceil(audioSrc.frames / frameSamples) + ' 帧 · '
        + (audioSrc.frames / 48000).toFixed(2) + 's', 'dim');
    }

    for (let i = 0; i < totalFrames; i++) {
      if (exportCancelRequested) throw new ExportCancelledError('导出已取消');
      // 编码器已因错误关闭:抛出归一后的可降级错误,而不是「closed codec」
      if (videoFail) throw asVideoEncoderError(videoFail, 'H.264 编码器出错');
      if (videoEncoder.state !== 'configured') {
        throw asVideoEncoderError(videoFail || new Error('编码器状态 ' + videoEncoder.state), 'H.264 编码器已被关闭');
      }
      try {
        await encodeFrame(videoEncoder, i);
      } catch (e) {
        /* encodeFrame 里既有渲染也有 encode/VideoFrame:只有媒体编码类的 DOMException 才当归一对象,
         * 渲染失败(栅格化不出来等)按原样上抛,否则会被误判成「换台机器重试」的错误。 */
        if (e instanceof ExportCancelledError || !isMediaCodecError(e)) throw e;
        throw asVideoEncoderError(e, 'H.264 编码失败');
      }
      /* 每 12 帧把编码器排队深度写进日志:queue 持续增长说明编码跟不上渲染,
       * 这时用户看到的"导出慢"瓶颈就在编码器,而不是渲染。 */
      if (i % 12 === 0) {
        renderLogAppend('ENC', 'queue ' + (videoEncoder as any).encodeQueueSize + ' · 帧 ' + (i + 1) + '/' + totalFrames, 'dim');
      }
      /* 每 12 帧刷新一次进度并 setTimeout(0) 让出一次事件循环:
       * 逐帧渲染是同步重活,不让出的话导出期间取消按钮和进度条完全没有响应。
       * 前两帧额外回报一次:光栅化路径上一帧可能要几百毫秒到几秒,第一帧就给出反馈
       * 才能让用户看见"确实在跑",而不是对着 0% + 「正在初始化渲染器」猜是不是死了。 */
      if (i < 2 || i % 12 === 0) { onProgress(Math.round((i / totalFrames) * 100), '正在编码帧 ' + (i + 1) + ' / ' + totalFrames); await new Promise((r) => setTimeout(r, 0)); }
    }

    // flush 不能省:编码器内部还有排队中的帧,不 flush 就拿不到最后几个 chunk。
    // 之后要再查一次错误回调 —— 有些编码错误只在收尾时才暴露出来。
    // flush 同时必须限时:个别硬编码器"收帧不吐帧"时 flush 永不 settle(进度会停在高位不动)。
    if (audioEncoder) {
      const __flushAudioT0 = performance.now();
      const af = await raceTimeout(audioEncoder.flush(), AUDIO_FLUSH_TIMEOUT_MS);
      if (af === TIMED_OUT) throw new Error('音频编码器没有响应(' + (audioSrc ? audioSrc.config.label : '音轨') + ' flush 超时):请重试,或在电脑上导出');
      renderLogAppend('FLUSH', '音频编码器已排空 · ' + Math.round(performance.now() - __flushAudioT0) + 'ms', 'dim');
      if (audioFail) throw asAudioEncoderError(audioFail, '音轨编码器出错');
    }
    const __flushVideoT0 = performance.now();
    /* 尾部的 flush 是导出里最长的一段"没有新帧"的静默(实测可达 2 秒):每 300ms 写一行
     * 编码器排队深度,日志才不会在收尾时看起来死掉。 */
    const __flushBeat = window.setInterval(() => {
      renderLogAppend('FLUSH', '等待视频编码器排空 · queue ' + (videoEncoder as any).encodeQueueSize, 'dim');
    }, 300);
    let vf: any;
    try {
      vf = await raceTimeout(videoEncoder.flush(), VIDEO_FLUSH_TIMEOUT_MS);
    } finally {
      window.clearInterval(__flushBeat);
    }
    if (vf === TIMED_OUT) {
      throw new Error('H.264 编码器没有响应(flush 超时,' + w + '×' + h + '):本机硬编码器可能无法胜任该规格。'
        + '请把「分辨率」改成更低的档位,或在电脑上的 Chrome / Edge 导出。');
    }
    if (videoFail) throw asVideoEncoderError(videoFail, 'H.264 编码器出错');
    renderLogAppend('FLUSH', '视频编码器已排空 · ' + Math.round(performance.now() - __flushVideoT0) + 'ms', 'dim');
  } finally {
    try { videoEncoder.close(); } catch { /* ignore */ }
    if (audioEncoder) { try { audioEncoder.close(); } catch { /* ignore */ } }
  }
}

/* 音频来源:当前动画该用的音效地址 —— 用户上传的自定义音效优先,其次打包的出厂音效。
 * 预览与三条导出路(MP4 / AVI / 兼容录制)都从这里取,只有一处口径。
 * 注意返回的可能是 blob:(用户上传的那份只在本次会话活着),别拿去持久化。 */
function findAudioAsset(): string | null {
  return activeAudioUrlOf(currentAnimKey);
}

/* 音频相关的超时上限。音轨只是画面之外的附加物:拿不到就当「这段导出没有音轨」,
 * 绝不让它把整段导出钉死在进度 0%(手机上 decodeAudioData 偶发不回调、OfflineAudioContext
 * 渲染卡住都属此类)。 */
const AUDIO_FETCH_TIMEOUT_MS = 15000;
const AUDIO_DECODE_TIMEOUT_MS = 20000;
const AUDIO_RESAMPLE_TIMEOUT_MS = 30000;
/* canvas.toBlob 的回调上限(MJPEG 回退路径逐帧用) */
const CANVAS_TOBLOB_TIMEOUT_MS = 15000;

/* 解码音效文件为浮点 PCM:每声道一个 Float32Array,取值 -1..1。
 * buf.slice(0) 是必需的:decodeAudioData 会「分离(detach)」传入的 ArrayBuffer,直接传 res.arrayBuffer()
 * 会让这块内存后续不可用。
 * 用临时 AudioContext 解码后立即 close():浏览器对同时存在的 AudioContext 数量有上限(约 6 个),
 * 泄漏会连带把预览音频一起搞哑 —— 所以 close() 放在 finally,超时/报错路径也必须关。
 * 任何失败(404、格式不支持、超时)都返回 null,导出继续但不带音轨。 */
async function decodeAudio(dataUrl: string): Promise<{ channels: Float32Array[]; sampleRate: number } | null> {
  let ac: any = null;
  try {
    const res = await raceTimeout(fetch(dataUrl), AUDIO_FETCH_TIMEOUT_MS);
    if (res === TIMED_OUT) return null;
    const buf = await raceTimeout(res.arrayBuffer(), AUDIO_FETCH_TIMEOUT_MS);
    if (buf === TIMED_OUT) return null;
    const ACtor = (window.AudioContext || (window as any).webkitAudioContext);
    ac = new ACtor();
    const ab = await raceTimeout(Promise.resolve(ac.decodeAudioData(buf.slice(0))), AUDIO_DECODE_TIMEOUT_MS);
    if (ab === TIMED_OUT) return null;
    const channels: Float32Array[] = [];
    for (let c = 0; c < ab.numberOfChannels; c++) channels.push(ab.getChannelData(c));
    return { channels, sampleRate: ab.sampleRate };
  } catch {
    return null;
  } finally {
    try { ac?.close(); } catch { /* ignore */ }
  }
}

/* 纯 JS 的线性重采样,只作为 OfflineAudioContext 的兜底:
 * 个别机型的音频线程会在 startRendering 上卡住或直接失败,而“音效采样率不是目标值”
 * 恰恰要靠重采样 —— 没有兜底就等于整段导出没有声音。线段插值对游戏音效足够,
 * 关键是它**不依赖音频线程**,一定能在主线程里算完。 */
function resampleLinear(channels: Float32Array[], fromRate: number, toRate: number): Float32Array[] {
  if (fromRate === toRate) return channels;
  const ratio = toRate / fromRate;
  const outLen = Math.max(1, Math.round((channels[0]?.length || 0) * ratio));
  return channels.map((src) => {
    const out = new Float32Array(outLen);
    const last = src.length - 1;
    if (last <= 0) return out;
    for (let i = 0; i < outLen; i++) {
      const pos = i / ratio;
      const i0 = Math.floor(pos);
      const frac = pos - i0;
      const a = src[Math.min(last, i0)];
      const b = src[Math.min(last, i0 + 1)];
      out[i] = a + (b - a) * frac;
    }
    return out;
  });
}

/* 用 OfflineAudioContext 重采样到目标采样率(MP4 的 AAC 轨固定 48000)。
 * 采样率相同则直接返回原数组(不复制);输出长度按 toRate/fromRate 比例取整,末尾可能有不到一个采样的零头,
 * 由调用方按视频时长截断 / 补静音。
 * 超时同样返回 null(= 本次导出不带音轨):OfflineAudioContext.startRendering 在个别手机上
 * 会因为音频线程忙碌而长时间不 resolve,等它等于让导出卡在「初始化渲染器」。 */
async function resampleTo(channels: Float32Array[], fromRate: number, toRate: number): Promise<Float32Array[] | null> {
  if (fromRate === toRate) return channels;
  try {
    const numCh = channels.length;
    const len = channels[0].length;
    const off = new OfflineAudioContext(numCh, Math.ceil((len * toRate) / fromRate), toRate);
    const src = off.createBufferSource();
    const buf = off.createBuffer(numCh, len, fromRate);
    for (let c = 0; c < numCh; c++) buf.copyToChannel(channels[c] as Float32Array<ArrayBuffer>, c);
    src.buffer = buf;
    src.connect(off.destination);
    src.start();
    const rendered = await raceTimeout(off.startRendering(), AUDIO_RESAMPLE_TIMEOUT_MS);
    if (rendered === TIMED_OUT) {
      // 音频线程没响应:退回主线程的线性重采样,别让整段导出因此没声音
      return resampleLinear(channels, fromRate, toRate);
    }
    const out: Float32Array[] = [];
    for (let c = 0; c < rendered.numberOfChannels; c++) out.push(rendered.getChannelData(c));
    return out;
  } catch {
    return resampleLinear(channels, fromRate, toRate);
  }
}

/* 音轨编码配置。
 *
 * 这里不只有 AAC:一部分 Android WebView / 模拟器 / 定制 ROM 的系统媒体组件里**没有 AAC 编码器**。
 * 以前这种情况只做两件事:探测失败 → 改走 MediaRecorder 兼容录制。可兼容录制的 MIME 里又优先写
 * MP4 + mp4a,系统没有 AAC 时 MediaRecorder 要么起不来、要么悄悄把音轨丢掉,用户拿到的就是
 * 一段没有声音的视频 —— 这正是「手机上没有 AAC 编码器 → 导出无声」的根因。
 *
 * 现在的策略是给 MP4 再留一条**不依赖系统 AAC** 的路:用 WebCodecs 的 Opus 编码器(Chromium 自带
 * 软件实现,和硬件/系统组件无关)编音轨,再由 mp4-muxer 封装成 Opus-in-MP4。它和普通 MP4 一样
 * 逐帧离线编码,不需要真实时间录制,也不会像兼容录制那样音画起点漂移。
 * 只有 AAC 与 Opus 都不可用时才交给兼容录制 / 无声 MP4(见 exportVideoMp4 与 exportVideo)。 */
type AudioConfig = {
  /** WebCodecs 的 codec 字符串(mp4a.40.2 / opus) */
  codec: string;
  sampleRate: number;
  numberOfChannels: number;
  bitrate: number;
  /** mp4-muxer 的 audio.codec:决定 MP4 里写 mp4a 还是 Opus 样本描述 */
  muxerCodec: 'aac' | 'opus';
  /** 每次喂给 AudioEncoder 的采样数:AAC-LC 固定 1024;Opus 用 20ms = 960 */
  frameSamples: number;
  /** 日志与提示里显示的名字 */
  label: string;
};

/* 本次页面生命周期里是否已经确认「本机没有可用的 AAC 编码器」。
 * 兼容录制用它避开带 mp4a 的 MIME(否则就是明知编不了还去试),后续导出也直接走 Opus。 */
let aacEncoderUnavailable = false;

async function resolveAacConfig(channels: number): Promise<AudioConfig | null> {
  if (!WebAudioEncoder || !WebAudioData || aacEncoderUnavailable) return null;
  const chans = channels >= 2 ? [2, 1] : [1];
  for (const ch of chans) {
    for (const bitrate of [192000, 128000, 96000]) {
      const cfg = { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: ch, bitrate };
      try {
        const r = await raceTimeout(Promise.resolve(WebAudioEncoder.isConfigSupported(cfg)), ENCODER_PROBE_TIMEOUT_MS);
        // 探测器本身不响应:音频编码栈已经不可用,再试 5 组只会白等 7.5 秒
        if (r === TIMED_OUT) { aacEncoderUnavailable = true; return null; }
        if (r && r.supported) {
          return { ...cfg, muxerCodec: 'aac', frameSamples: 1024, label: 'AAC-LC' };
        }
      } catch { /* 这组不行,试下一组 */ }
    }
  }
  aacEncoderUnavailable = true;
  return null;
}

/* Opus 音轨:不经过系统 AAC 编码器,Chromium 的软件 Opus 实现覆盖 Android WebView / 桌面 Chrome。
 * 码率固定 128k(对游戏音效足够);帧长 20ms,和 Opus 的标准帧一致,时间戳也最好对齐。 */
async function resolveOpusConfig(channels: number): Promise<AudioConfig | null> {
  if (!WebAudioEncoder || !WebAudioData) return null;
  const ch = channels >= 2 ? 2 : 1;
  for (const bitrate of [128000, 96000, 64000]) {
    const cfg = { codec: 'opus', sampleRate: 48000, numberOfChannels: ch, bitrate };
    try {
      const r = await raceTimeout(Promise.resolve(WebAudioEncoder.isConfigSupported(cfg)), ENCODER_PROBE_TIMEOUT_MS);
      if (r === TIMED_OUT) return null;
      if (r && r.supported) {
        return { ...cfg, muxerCodec: 'opus', frameSamples: 960, label: 'Opus' };
      }
    } catch { /* 试下一档 */ }
  }
  return null;
}

/* 「本机有画面编码器、但没有可用的 AAC 音频编码器」专用错误:
 * exportVideoMp4 在创建 muxer/编码器之前就抛出(没有副作用),调用方据此改走
 * 「兼容录制 + 音轨」,而不是像以前那样静默导出一段无声 MP4。 */
class AudioCodecUnavailableError extends Error {}

/* 导出失败时显示的一行「本机能力摘要」:让用户(和远程排障的人)一眼看清
 * 是浏览器没有 WebCodecs、不是安全上下文,还是编码器不支持这个分辨率。 */
function encodeSupportSummary(): string {
  const parts: string[] = [];
  parts.push('WebCodecs=' + (WebVideoEncoder && WebVideoFrame ? '有' : '无'));
  parts.push('安全上下文=' + (window.isSecureContext ? '是' : '否'));
  parts.push('音频编码=' + (WebAudioEncoder && WebAudioData ? '有' : '无'));
  return parts.join(' · ');
}

/* 最近一次导出的产物、桌面端落盘的 helper、下载列表面板:都在文件前部声明
 * (见「桌面端导出落盘 + 下载列表」区块)。这里只留与本区块直接相关的东西。 */

/* 本机是否支持用系统分享把文件交出去(移动端落地视频最可靠的一条路)。
 * canShare 需要一个真实的 File 才能判,这里用 1 字节的占位文件探测能力,代价可忽略。 */
function canShareFile(): boolean {
  try {
    if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false;
    return navigator.canShare({ files: [new File([new Uint8Array(1)], 'prob.mp4', { type: 'video/mp4' })] });
  } catch { return false; }
}

// 触发浏览器下载。blob URL 不能立刻 revoke:部分浏览器在大文件真正开始落盘前会被中断,
// 所以延迟 10 秒释放;<a> 用完即从 DOM 移除,避免节点堆积。
function downloadBlob(blob: Blob, filename: string) {
  /* 文件名以「本次导出开始时算好的那个」为准(动画名 + 时间戳);调用方传进来的固定名
   * (animation.mp4)只作为兜底 —— 少数路径(如录制)没有预置名字。取用即失效,避免串到下一次。 */
  const targetName = takePendingExportFilename(filename);
  // 记住本次产物:浮层上的「保存/分享」「重新下载」要靠它再取一次
  lastExportBlob = { blob, filename: targetName };
  // 开发模式:把同一份字节流上传到 dev server 落盘(tools/user-export.avi),
  // 用于分析真实导出的文件结构(仅 dev,不影响生产)
  if (import.meta.env.DEV) {
    fetch('/save-avi', { method: 'POST', body: blob }).catch(() => {});
  }
  /* 桌面客户端:优先交给主进程写进 downloads/ 并登记下载历史(见上面的 saveBlobViaDesktop)。
   * 主进程回 mode:'prompt'(用户要求询问保存位置)或文件超过 IPC 直存上限时,它返回 null,
   * 这里就落到下面的 <a download> 走 Chromium 的原生下载 —— 那条路同样被主进程接管
   * (会弹另存为或写进 --smoke-out),所以两种模式下导出都不会丢。 */
  if (isDesktopDownloads) {
    void (async () => {
      let res: { name: string; path: string } | null = null;
      try {
        res = await saveBlobViaDesktop(blob, targetName);
      } catch (e) {
        // 落盘失败(目录不可写、IPC 出错)不能让导出成果丢掉:退回普通下载
        console.warn('[导出] 桌面端落盘失败,改用普通下载', e);
      }
      if (res) {
        lastExportBlob = { blob, filename: res.name };
        /* 手机上的落点是系统相册(MediaStore),说「下载列表」会把人引到不存在的地方去 */
        setStatus((IS_MOBILE ? '已保存到手机相册: ' : '已保存到下载列表: ') + res.name);
        /* 下载项收尾:文件名换成落盘后的真实名字(可能因为重名带了序号),
         * 元信息补上真实体积 —— 这一行此时才等于下载列表里的那一条记录。 */
        if (!exportFile.hidden) {
          exportFileName.textContent = res.name;
          exportFileName.title = res.path || res.name;
          markExportFileSaved(fmtSize(blob.size), IS_MOBILE ? '已保存到手机相册' : '已写入下载文件夹');
        }
        /* 用户要求「点击导出视频后显示下载列表」:导出成功落盘后自动打开下载列表,
         * 并把刚生成的这一条高亮出来。已经打开着就只刷新(不重复弹一次面板)。 */
        if (downloadsOpen()) {
          refreshDownloadsIfOpen();
          window.setTimeout(() => {
            const entries: any[] = (downloadsData && downloadsData.entries) || [];
            const hit = entries.find((e) => String(e.name) === String(res.name));
            if (hit) highlightDownloadRow(String(hit.id));
          }, 200);
        } else {
          /* 先让成功动效播完:100% -> 对勾大约需要 900ms,下载列表立刻弹出来会把这一眼完全盖住。
           * 用户如果在这之前自己关了浮层,就不再弹列表(他的意图已经很明确)。
           * 手机端没有下载列表(落点是系统相册),这里直接跳过,连定时器都不挂。 */
          if (IS_MOBILE) return;
          window.clearTimeout(downloadsAfterExportTimer);
          downloadsAfterExportTimer = window.setTimeout(() => {
            if (!exportOverlay.hidden) void openDownloadsAfterExport(res.name);
          }, 2000);
        }
        return;
      }
      /* 手机上没有可用的兜底下载:Android WebView 没有实现下载监听,
       * <a download> 点了什么都不会发生。与其静默失败,不如把原因说出来。 */
      if (IS_MOBILE) {
        setStatus('文件 ' + fmtSize(blob.size) + ' 超过手机端单次保存上限(' + fmtSize(MOBILE_INLINE_SAVE_MAX) + '),未能写入相册', true);
        if (!exportFile.hidden) exportFilePct.textContent = '未保存';
        /* 成功卡已经把文件行收起来了:失败原因必须写到这里,否则用户只看到「导出成功」
         * 却在相册里找不到文件(编码成功 ≠ 落盘成功,这两件事要分开说)。 */
        if (exportOutcome === 'done') {
          exportSuccessSub.textContent = '编码完成,但文件超过手机端单次保存上限(' + fmtSize(MOBILE_INLINE_SAVE_MAX) + '),未能写入相册';
          exportSuccessSub.classList.add('is-warn');
        }
        return;
      }
      anchorDownload(blob, targetName);
    })();
    return;
  }
  anchorDownload(blob, targetName);
}

/** 真正的「浏览器下载」动作(桌面端在关掉自动保存时也会走到这里)。 */
function anchorDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  /* blob URL 用完 10 秒再释放:部分浏览器在大文件真正开始落盘前 revoke 会把下载打断。
   * 派生这条路是异步的(saveBlobViaDesktop 失败后才调用),所以要在里面单独兜住异常。 */
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/* MP4 导出(H.264 视频 + AAC / Opus 音频,由 mp4-muxer 封装)。
 * 取帧统一来自「合成画布」(背景 + 主动画 + 弹窗),画面由调用方传入的 renderFrame 负责画好。
 * 音频先解码音效再重采样到 48kHz(与音轨声明一致),然后按视频时长截断 / 补静音,
 * 保证音轨与视频严格等长,导入剪辑软件不会音画不同步。
 *
 * 音轨编码不是只有 AAC:系统没有 AAC 编码器时改用 Opus(mp4-muxer 支持 Opus-in-MP4),
 * 两条路都逐帧离线编码,不需要 MediaRecorder 的真实时间录制。只有 AAC / Opus 都不可用时
 * 才抛 AudioCodecUnavailableError 交给兼容录制,或在明确接受无声时导出无声 MP4。
 * animFrameOf 负责把输出帧序号 i 映射到动画帧号。 */
/* 导出合成目标:并行流水线下每一路各自持有一块画布,renderFrame 必须能画进指定目标
 * (单路时传 undefined,仍画进共享的合成画布,行为与以前完全一致)。 */
type ExportRenderTarget = { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D };

async function exportVideoMp4(data: any, canvas: HTMLCanvasElement, renderFrame: (n: number, target?: ExportRenderTarget) => void | Promise<void>, totalFrames: number, fr: number, onProgress: (p: number, detail?: string) => void, plan: H264Plan, animFrameOf: (i: number) => number = (i) => data.ip + i, opts: { allowSilentAudio?: boolean; lanes?: number } = {}) {
  if (!WebVideoEncoder || !WebVideoFrame) throw new Error('当前浏览器不支持 WebCodecs 视频编码(请用 Chrome/Edge)');
  const w = plan.width, h = plan.height;
  /* 先回报一次阶段:音轨解码 + 重采样在手机上可能要几秒(还要探测 AAC),
   * 这段时间界面上如果还写着「正在初始化渲染器」,用户就会以为卡死了。
   * 有音轨才提音轨,没有就直接说在准备编码器。 */
  const audioUrl = findAudioAsset();
  onProgress(0, audioUrl ? '正在准备音轨…' : '正在准备编码器…');
  const __audioPrepT0 = performance.now();
  const audioInfo = audioUrl ? await decodeAudio(audioUrl) : null;
  const audioChannels = audioInfo ? await resampleTo(audioInfo.channels, audioInfo.sampleRate, 48000) : null;
  if (audioChannels) {
    renderLogAppend('AUDIO', '解码 + 重采样 ' + Math.round(performance.now() - __audioPrepT0) + 'ms · '
      + (audioInfo ? audioInfo.sampleRate : '?') + 'Hz · ' + audioChannels.length + 'ch → 48kHz', 'dim');
  } else if (audioUrl) {
    renderLogAppend('AUDIO', '音轨解码失败或超时 · 本次静音', 'warn');
  }
  // 声道数上限 2:导出的音轨只声明立体声,多声道素材也只取前两路
  const srcCh = audioChannels ? Math.min(audioChannels.length, 2) : 0;
  /* 先确认本机能编哪种音轨再决定「要不要音轨」:mp4-muxer 的音轨是在构造时声明的,
   * 声明了却没有帧喂进去会得到一个空的音频轨。
   *   · 有音效、本机有任何可用配置(AAC 或 Opus)→ 挂音轨;
   *   · 两种都不可用 → 抛专用错误,让上层改走「兼容录制 + 音轨」;
   *     allowSilentAudio 为重试路径,明确接受无声时才继续;
   *   · 没有音效的动画(例如任务弹窗)照旧不挂音轨。 */
  let audioConfig: AudioConfig | null = null;
  /* 是否已经为「AAC 失败 → Opus」走过一次。这个分支只在 AAC 探测通过、真正 configure 却失败时
   * 才会用到(少数硬编码器会先答支持再拒绝),保证最多重来一次。 */
  let opusTried = false;
  if (srcCh > 0) {
    audioConfig = await resolveAacConfig(srcCh);
    if (!audioConfig) {
      renderLogAppend('AUDIO', '本机没有可用 AAC 配置 · 改用 Opus 音轨(不依赖系统 AAC)', 'warn');
      audioConfig = await resolveOpusConfig(srcCh);
      opusTried = true;
    }
    if (!audioConfig && !opts.allowSilentAudio) {
      renderLogAppend('AUDIO', 'AAC / Opus 都不可用 · 交给兼容录制', 'warn');
      throw new AudioCodecUnavailableError('本机没有可用的音轨编码器(AAC / Opus 都不可用；' + encodeSupportSummary() + ')');
    }
    if (audioConfig) {
      audioConfig = { ...audioConfig, numberOfChannels: Math.min(srcCh, audioConfig.numberOfChannels) };
      renderLogAppend('AUDIO', audioConfig.label + ' · ' + audioConfig.numberOfChannels + 'ch · '
        + (audioConfig.bitrate / 1000) + 'kbps · 48kHz', 'dim');
    }
  }
  const videoSec = totalFrames / fr;
  // 音轨长度严格按视频时长(秒 × 48000)定:多出来的音频丢掉,不够的补静音
  const audioFrames = audioChannels ? Math.round(videoSec * 48000) : 0;

  /* 编码尺寸小于合成画布(手机等自动降档)时,先把整帧缩到编码尺寸再交给编码器。
   * 一次 GPU 侧的 drawImage 代价远低于让硬编码器去拒绝一个它不支持的尺寸。 */
  const srcW = canvas.width, srcH = canvas.height;
  const needScale = w !== srcW || h !== srcH;
  const encCanvas = needScale ? document.createElement('canvas') : canvas;
  if (needScale) { encCanvas.width = w; encCanvas.height = h; }
  const encCtx = needScale ? encCanvas.getContext('2d') : null;
  if (needScale && !encCtx) throw new Error('无法创建缩放画布');
  if (needScale) {
    renderLogAppend('SCALE', '合成帧 ' + srcW + '×' + srcH + ' → 编码 ' + w + '×' + h, 'dim');
  }

  /* 每轮重试都要新建 muxer 并从第 0 帧重新编码:音轨在 muxer 里是构造时声明的,
   * 半途换格式不可能。但重试只发生在「音轨 configure 阶段」——那一步在所有视频帧之前,
   * 所以重来一次不会重复编码画面。 */
  for (;;) {
    const numCh = audioConfig ? Math.min(srcCh, audioConfig.numberOfChannels) : 0;
    const hasAudio = numCh > 0 && !!audioChannels && !!audioConfig && !!WebAudioEncoder && !!WebAudioData;

    // fastStart:'in-memory' 把 moov 索引块写到文件头(代价是组装期间数据在内存里多留一份),
    // 这样浏览器/播放器能边下边播,剪辑软件拖进度条也不必先扫完整个文件。
    const muxer = new Muxer({
      target: new ArrayBufferTarget(),
      video: { codec: plan.family === 'vp9' ? 'vp9' : plan.family === 'hevc' ? 'hevc' : 'avc', width: w, height: h, frameRate: fr },
      ...(hasAudio && audioConfig ? { audio: { codec: audioConfig.muxerCodec, numberOfChannels: numCh, sampleRate: 48000 } } : {}),
      fastStart: 'in-memory',
    });
    renderLogAppend('MUX', 'MP4 fastStart=in-memory · ' + w + '×' + h + '@' + fr
      + ' · ' + (hasAudio && audioConfig ? '视频 + ' + audioConfig.label + ' 音轨' : '仅视频'), 'dim');

    /* 音频交给 runWebCodecsExport 统一按帧喂给编码器(帧长由 AudioConfig.frameSamples 决定) */
    const audio = (hasAudio && audioChannels && audioConfig)
      ? {
          numCh,
          frames: audioFrames,
          config: audioConfig,
          sample: (planar: Float32Array, off: number, n: number) => {
            // f32-planar 是「按通道连续」排布:第 c 通道第 i 个采样在 planar[c * n + i]
            // (n = 本帧样本数,不是缓冲区容量),写成交错布局会被解成噪声
            // 音量:出厂校准 × 用户增益(与预览同一个数);超出音频长度补静音。
            // 削顶到 ±1:用户把音量推到 200% 时,浮点越界会被 AAC 编码器当静音/爆音处理。
            const level = audioLevel();
            for (let c = 0; c < numCh; c++) {
              const ch = audioChannels[c];
              for (let i = 0; i < n; i++) {
                const s = off + i < ch.length ? ch[off + i] : 0;
                planar[c * n + i] = Math.max(-1, Math.min(1, s * level));
              }
            }
          },
        }
      : null;

    /* 并行流水线(渲染 / 位图 / 编码分在三条线程上):
     * 只有「不缩放 + Canvas 渲染器」才启用 —— 缩放要一块共享的 encCanvas,
     * SVG 逐帧光栅化会在异步解码期间继续改写同一棵 DOM,两者都不能安全地跨帧并行。
     * 每一路各持一块合成画布,渲染完一帧立刻 createImageBitmap(浏览器在**自己的线程**上
     * 拷贝像素),主线程马上回去渲染下一帧;编码器按顺序消费位图。
     * 于是主线程不再为每帧的像素拷贝与 VideoFrame 构造停下来等。
     * 并行度来自设置页(prefs + export-threads 按核数/内存自动选),上限 4,
     * 4K 级帧再压到 2 路,避免同时在飞的内存翻倍。 */
    let pipeLanes = Math.max(1, Math.min(4, Math.floor(opts.lanes || 1)));
    if (needScale) pipeLanes = 1;
    if (canvas.width * canvas.height > 4000000) pipeLanes = Math.min(pipeLanes, 2);
    const pipeBuffers = pipeLanes > 1
      ? Array.from({ length: pipeLanes }, () => {
          const c = document.createElement('canvas');
          c.width = canvas.width;
          c.height = canvas.height;
          const ctx = c.getContext('2d');
          if (!ctx) throw new Error('无法创建并行渲染画布');
          return { canvas: c, ctx };
        })
      : null;
    let pipeBroken = false;
    const pendingFrames = new Map<number, Promise<ImageBitmap | null>>();
    const startFrame = (i: number): Promise<ImageBitmap | null> => {
      const hit = pendingFrames.get(i);
      if (hit) return hit;
      const buf = pipeBuffers![i % pipeBuffers!.length];
      const p = (async () => {
        const animFrame = animFrameOf(i);
        await ensureSeqDecoded(Math.round(animFrame));
        await renderFrame(animFrame, buf);
        try {
          return await createImageBitmap(buf.canvas);
        } catch {
          /* 老内核 / 内存不足时位图化会失败:这一帧退回逐帧直出,整段导出不判死。 */
          return null;
        }
      })();
      /* 消费点在后面 await;这里先挂一个空 catch,避免中间帧失败时冒出 unhandledrejection
       * (真正的错误仍在消费点原样抛出)。 */
      p.catch(() => { /* 见上 */ });
      pendingFrames.set(i, p);
      return p;
    };
    if (pipeBuffers) {
      renderLogAppend('PIPE', '并行导出 · ' + pipeLanes + ' 路(渲染 / 位图 / 编码流水线)'
        + (pipeLanes < (Math.floor(opts.lanes || 1)) ? ' · 4K 帧已压到 ' + pipeLanes + ' 路' : ''), 'dim');
    }
    /* 实时体积:编码器每吐出一个 chunk 就累加字节数,进度回调里按"已编码帧"推算最终大小。
     * 目标码率只是上限参考 —— 画面大部分是静止的动画,实际码率往往只有目标的几分之一,
     * 拿目标码率写"预计 15 MB"而实际落盘 0.9 MB,正是用户说的"渲染窗口错误预估文件大小"。 */
    let encodedVideoBytes = 0;
    let sizePaintedAt = 0;
    const specText = w + '×' + h + ' · ' + fr + 'fps · ' + totalFrames + ' 帧';
    const progressWithLiveSize = (p: number, detail?: string): void => {
      const now = performance.now();
      if (p >= 4 && now - sizePaintedAt >= 500) {
        sizePaintedAt = now;
        const done = Math.max(1, Math.round((totalFrames * p) / 100));
        if (encodedVideoBytes > 0 && done >= 8) {
          const audioBytes = hasAudio && audioConfig ? (audioConfig.bitrate / 8) * videoSec : 0;
          const projected = (encodedVideoBytes / done) * totalFrames * 1.02 + audioBytes;
          setExportFileMeta(specText + ' · 编码中 · 约 ' + fmtSize(projected));
        }
      }
      onProgress(p, detail);
    };

    try {
      await runWebCodecsExport(muxer, plan, totalFrames, progressWithLiveSize, async (enc, i) => {
        let bmp: ImageBitmap | null = null;
        if (pipeBuffers && !pipeBroken) {
          /* 先把后面几路的渲染开起来:renderFrame 是同步重活,这一次调用会立刻画完;
           * 位图化与编码则在别的线程上继续,主线程回到下一帧。 */
          for (let k = 1; k < pipeLanes; k++) {
            const j = i + k;
            if (j < totalFrames && !exportCancelRequested) startFrame(j);
          }
          try {
            bmp = await startFrame(i);
          } finally {
            pendingFrames.delete(i);
          }
          if (exportCancelRequested) {
            if (bmp) bmp.close();
            throw new ExportCancelledError('导出已取消');
          }
          if (!bmp) {
            pipeBroken = true;
            renderLogAppend('PIPE', '位图化不可用 · 本段改回逐帧直出', 'warn');
          }
        }
        if (!bmp) {
          /* 单路 / 位图化失败 / 需要缩放:与旧路径完全相同(共享合成画布 → 必要时缩到编码尺寸) */
          const animFrame = animFrameOf(i);
          await ensureSeqDecoded(Math.round(animFrame));
          await renderFrame(animFrame);
          if (encCtx) encCtx.drawImage(canvas, 0, 0, w, h);
        }
        // VideoFrame 的 timestamp / duration 单位是【微秒】:第 i 帧时间戳 = i/fr 秒。
        // 关键帧每 60 帧(约 1 秒)一个 —— 太稀会让播放与剪辑 seek 变慢,太密则白白增大文件。
        const timestamp = Math.round((i * 1e6) / fr);
        const duration = Math.round(1e6 / fr);
        const frame = bmp
          ? new WebVideoFrame(bmp, { timestamp, duration })
          : new WebVideoFrame(encCanvas, { timestamp, duration });
        /* encode 抛错时也必须 close:没关掉的 VideoFrame 会被 GC 时才回收,
         * 控制台会留一条「garbage collected without being closed」,严重时还会把编码器拖停。 */
        try {
          enc.encode(frame, { keyFrame: i % 60 === 0 });
        } finally {
          frame.close();
          if (bmp) bmp.close();
        }
      }, audio, (n) => { encodedVideoBytes += n; });
      /* 正常情况下排队已经清空;pipeBroken 之后仍可能有几帧位图没人消费 ——
       * 这里统一关掉,别把几十 MB 的位图留给 GC。 */
      for (const p of pendingFrames.values()) {
        void p.then((b) => { if (b) b.close(); }).catch(() => { /* 已失败 */ });
      }
      pendingFrames.clear();
    } catch (e) {
      /* 中止 / 出声失败时,把还排队的位图关掉;下一轮重试会从头开始,不能留着上一轮的帧。 */
      for (const p of pendingFrames.values()) {
        void p.then((b) => { if (b) b.close(); }).catch(() => { /* 已失败 */ });
      }
      pendingFrames.clear();
      /* 探测说支持、configure 却拒绝(手机上见过):先换 Opus 再来一次;
       * 已经试过 Opus 或明确接受无声时,退回无声 MP4,而不是整段失败。 */
      if (e instanceof AudioCodecUnavailableError) {
        if (!opusTried && srcCh > 0) {
          opusTried = true;
          aacEncoderUnavailable = true;
          renderLogAppend('AUDIO', (audioConfig ? audioConfig.label : 'AAC') + ' 实际不可用 · 改用 Opus 音轨', 'warn');
          const opus = await resolveOpusConfig(srcCh);
          if (opus) {
            audioConfig = opus;
            renderLogAppend('TARGET', '音轨编码改为 ' + opus.label + ' · 从头重跑', 'warn');
            continue;
          }
        }
        if (opts.allowSilentAudio) {
          renderLogAppend('AUDIO', '音轨编码不可用 · 本次导出无声', 'warn');
          audioConfig = null;
          renderLogAppend('TARGET', '改导出无声 MP4 · 从头重跑', 'warn');
          continue;
        }
      }
      throw e;
    }

    // 编码阶段只报到 99%:最后的封装(finalize 要把整段数据在内存里搬一遍)与下载同样要占时间
    onProgress(99, '帧编码完成,正在封装音视频…');
    const __finalizeT0 = performance.now();
    /* 封装本身也可能失败:老内核(或编码器只吐了一半数据时)mp4-muxer 会在 stsd 阶段
     * 对着空的 sample description 抛 TypeError。这种情况同样值得降级,
     * 所以归一成 EncoderConfigError —— 上层会改走兼容录制,而不是把整段编码成果扔掉。 */
    try {
      muxer.finalize();
    } catch (e) {
      throw new EncoderConfigError('MP4 封装失败:' + mediaErrorText(e));
    }
    const __mp4Bytes = muxer.target.buffer.byteLength;
    renderLogAppend('MUX', 'finalize ' + Math.round(performance.now() - __finalizeT0) + 'ms · ' + fmtSize(__mp4Bytes), 'dim');
    onProgress(100, '封装完成,正在下载…');
    markExportFilename('mp4');
    renderLogAppend('SAVE', '开始保存 · ' + fmtSize(__mp4Bytes), 'dim');
    downloadBlob(new Blob([muxer.target.buffer], { type: 'video/mp4' }), 'animation.mp4');
    return;
  }
}

/* ==================== MOV(ProRes)导出 ====================
 * 浏览器端 ProRes:prores-wasm-encoder(FFmpeg prores_ks 的 WASM 移植)负责逐帧编码,
 * mediabunny 负责 MOV 封装与 PCM 音轨。两条依赖都在真正选 ProRes 导出时才动态加载,
 * 不选 ProRes 的用户不承担任何体积与启动开销。
 * 与 MP4 / AVI 的区别:
 *   · 不走 WebCodecs,也不依赖系统编码器 —— 纯软件编码,任何 Chromium 内核都能出片;
 *   · ProRes 是帧内编码(intra-only),没有关键帧概念,每帧独立;
 *   · 体积按 ProRes 固定码率走(1080p30 422 HQ 约 220 Mbps),10 秒就能到数百 MB,
 *     所以体积按目标码率给上限估算,不拿 MP4 的体积口径。
 * 透明背景:仅 4444 / 4444 XQ 档位带 alpha —— 编码配置传 alpha:'keep',MOV 样本描述
 * 由 mediabunny 自动写成 depth 32;合成画布透明模式每帧 clearRect 后叠图层,缩放分支同样先
 * clearRect 再 drawImage,避免半透明像素与上一帧叠加出残影。
 * 取帧方式:每帧用 2D 上下文的 getImageData() 读「未预乘 RGBA」,包成 VideoSample 交给
 * VideoSampleSource —— 不用 CanvasSource。原因有两条:
 *   ① CanvasSource 把画布包成 VideoFrame,prores 适配层再用 VideoFrame.copyTo({format:'RGBA'})
 *      取像素;Chromium 126 / Electron 31 及更早内核里 copyTo 的 RGB 格式转换是实验特性(默认关),
 *      对 GPU 画布产出的 BGRA 帧会原样拷贝 BGRA 字节,红蓝通道对调(蓝→橙、红→蓝)。
 *      适配层的一次性探针用的是 OffscreenCanvas(帧格式恰为 RGBA),探不出这个问题。
 *      RGBA 缓冲区样本走 mediabunny 自己的拷贝路径,完全不经过 VideoFrame.copyTo,与内核版本无关。
 *   ② getImageData 本来就是 Straight(未预乘)RGBA,正好是 ProRes 4444 的 alpha 约定;
 *      CanvasSource 走画布帧时半透明像素已被预乘,写进 4444 会偏暗。 */
type ProResProfileId = 'proxy' | 'lt' | 'standard' | 'hq' | '4444' | '4444xq';
/* 码率取自 Apple ProRes 白皮书 1080p29.97 的近似值;真实码率随画面复杂度浮动,仅用于估算 */
const PRORES_PROFILES: Record<ProResProfileId, { label: string; fourcc: string; bitrate1080p30: number }> = {
  proxy: { label: '422 Proxy', fourcc: 'apco', bitrate1080p30: 45_000_000 },
  lt: { label: '422 LT', fourcc: 'apcs', bitrate1080p30: 102_000_000 },
  standard: { label: '422', fourcc: 'apcn', bitrate1080p30: 147_000_000 },
  hq: { label: '422 HQ', fourcc: 'apch', bitrate1080p30: 220_000_000 },
  '4444': { label: '4444', fourcc: 'ap4h', bitrate1080p30: 330_000_000 },
  '4444xq': { label: '4444 XQ', fourcc: 'ap4x', bitrate1080p30: 500_000_000 },
};
function proresProfileOf(id: string): { id: ProResProfileId; label: string; fourcc: string; bitrate1080p30: number } {
  const key = (id in PRORES_PROFILES ? id : 'hq') as ProResProfileId;
  return { id: key, ...PRORES_PROFILES[key] };
}
/** ProRes 目标码率:按 1080p30 基准 × 像素数比 × 帧率比折算(ProRes 按帧计码率,60fps 约为 30fps 两倍)。 */
function proresBitrateFor(profile: { bitrate1080p30: number }, w: number, h: number, fps: number): number {
  const k = (w * h) / (1920 * 1080);
  return Math.max(1_000_000, Math.round(profile.bitrate1080p30 * k * (fps / 30)));
}

async function exportVideoProRes(
  data: any, canvas: HTMLCanvasElement,
  renderFrame: (n: number) => void | Promise<void>,
  totalFrames: number, fr: number,
  onProgress: (p: number, detail?: string) => void,
  profileId: ProResProfileId,
  width: number, height: number,
  animFrameOf: (i: number) => number = (i) => data.ip + i,
  opts: { lanes?: number; transparent?: boolean } = {},
) {
  const profile = proresProfileOf(profileId);
  /* 4444 系列恒带 alpha 通道(不透明导出时 alpha 全 255);422 系列不带 */
  const hasAlpha = PRORES_ALPHA_IDS.has(profile.id);
  const videoSec = totalFrames / fr;
  onProgress(0, '正在加载 ProRes 编码器…');
  const __loadT0 = performance.now();
  /* 动态加载:ProRes 只在被选中时才下载 WASM 与封装库(主包保持精简) */
  const [mb, prores] = await Promise.all([
    import('mediabunny'),
    import('prores-wasm-encoder/mediabunny'),
  ]);
  /* 帧并行 worker:ProRes 帧间完全独立,库用帧并行把多核速度拉满;
   * 模块 Worker 需要 Chrome 80+,老内核(安卓 WebView 74~86)退回单线程,慢但能出片。 */
  const chromeMajor = (() => {
    const m = /Chrome\/(\d+)/.exec(typeof navigator !== 'undefined' ? navigator.userAgent : '');
    return m ? Number(m[1]) : 0;
  })();
  const cores = Math.max(1, Number((navigator as any).hardwareConcurrency) || 1);
  const workers = chromeMajor >= 80 ? Math.min(8, cores) : 0;
  prores.registerProResEncoder({ workers });
  renderLogAppend('CODEC', 'ProRes ' + profile.label + ' · ' + width + '×' + height + '@' + fr
    + ' · 软件编码(WASM)' + (workers ? ' · ' + workers + ' worker 并行' : ' · 单线程')
    + (hasAlpha ? ' · 含 alpha(Straight)' : '')
    + ' · 加载 ' + Math.round(performance.now() - __loadT0) + 'ms', 'info');

  /* 音轨:解码 → 按视频时长截断/补静音 → 应用与预览一致的音量 → AudioBuffer(PCM 无损) */
  const audioUrl = findAudioAsset();
  let audioBuffer: AudioBuffer | null = null;
  if (audioUrl) {
    const __audioT0 = performance.now();
    const info = await decodeAudio(audioUrl);
    if (info && info.channels.length) {
      const ch = Math.min(info.channels.length, 2);
      const rate = info.sampleRate;
      const frames = Math.max(1, Math.round(videoSec * rate));
      const level = audioLevel();
      try {
        audioBuffer = new AudioBuffer({ length: frames, numberOfChannels: ch, sampleRate: rate });
        for (let c = 0; c < ch; c++) {
          const src = info.channels[c];
          const dst = audioBuffer.getChannelData(c);
          for (let i = 0; i < frames; i++) {
            const s = i < src.length ? src[i] : 0;
            dst[i] = Math.max(-1, Math.min(1, s * level));
          }
        }
        renderLogAppend('AUDIO', 'PCM ' + rate + 'Hz · ' + ch + 'ch · ' + Math.round(performance.now() - __audioT0) + 'ms', 'dim');
      } catch {
        audioBuffer = null;
        renderLogAppend('AUDIO', 'AudioBuffer 构建失败 · 本次静音', 'warn');
      }
    }
  }

  /* 取帧画布:目标尺寸与合成画布不同时先缩放。像素一律用 getImageData 读 RGBA(见函数头注释),
   * 所以无论缩放与否都持有一个 2D 上下文;缩放画布加 willReadFrequently(CPU 后备)让逐帧读回更便宜。 */
  const srcW = canvas.width, srcH = canvas.height;
  const needScale = width !== srcW || height !== srcH;
  const encCanvas = needScale ? document.createElement('canvas') : canvas;
  if (needScale) { encCanvas.width = width; encCanvas.height = height; }
  const encCtx = encCanvas.getContext('2d', needScale ? { willReadFrequently: true } : undefined);
  if (!encCtx) throw new Error('无法读取导出画布像素');
  if (needScale) renderLogAppend('SCALE', '合成帧 ' + srcW + '×' + srcH + ' → 编码 ' + width + '×' + height, 'dim');

  const bitrate = proresBitrateFor(profile, width, height, fr);
  const target = new mb.BufferTarget();
  const output = new mb.Output({
    format: new mb.MovOutputFormat({ fastStart: 'in-memory' }),
    target,
  });
  let encodedBytes = 0;
  const videoSource = new mb.VideoSampleSource({
    codec: 'prores',
    fullCodecString: profile.fourcc,
    bitrate,
    ...(hasAlpha ? { alpha: 'keep' as const } : {}),
    onEncodedPacket: (packet: any) => { encodedBytes += Number(packet?.byteLength) || 0; },
  });
  output.addVideoTrack(videoSource, { frameRate: fr });
  const audioSource = audioBuffer ? new mb.AudioBufferSource({ codec: 'pcm-s16' }) : null;
  if (audioSource) output.addAudioTrack(audioSource);
  renderLogAppend('MUX', 'MOV fastStart=in-memory · ' + width + '×' + height + '@' + fr
    + ' · ' + (audioSource ? 'ProRes + PCM 音轨' : '仅视频') + (hasAlpha ? ' · depth 32 含 alpha' : ''), 'dim');

  await output.start();
  if (audioSource && audioBuffer) {
    await audioSource.add(audioBuffer);
    audioSource.close();
  }

  const specText = width + '×' + height + ' · ' + fr + 'fps · ' + totalFrames + ' 帧';
  let sizePaintedAt = 0;
  try {
    for (let i = 0; i < totalFrames; i++) {
      if (exportCancelRequested) throw new ExportCancelledError('导出已取消');
      const animFrame = animFrameOf(i);
      await ensureSeqDecoded(Math.round(animFrame));
      await renderFrame(animFrame);
      if (needScale) {
        /* 先清屏再缩放:透明帧若直接 drawImage(source-over) 会与上一帧残留叠加出残影 */
        encCtx.clearRect(0, 0, width, height);
        encCtx.drawImage(canvas, 0, 0, width, height);
      }
      /* 读未预乘 RGBA(不透明导出背景已铺满,alpha 恒 255)并包成样本;
       * 时间戳单位是秒(mediabunny 与 WebCodecs 的微秒不同),duration 用于时间轴对齐 */
      const rgba = encCtx.getImageData(0, 0, width, height);
      const frameSample = new mb.VideoSample(rgba.data, {
        format: 'RGBA',
        codedWidth: width,
        codedHeight: height,
        timestamp: i / fr,
        duration: 1 / fr,
      });
      try {
        await videoSource.add(frameSample);
      } finally {
        frameSample.close();
      }
      const done = i + 1;
      if (done < totalFrames && (done <= 2 || done % 6 === 0)) {
        onProgress(Math.min(99, Math.round((done / totalFrames) * 99)),
          '正在编码 ProRes ' + profile.label + ' ' + done + ' / ' + totalFrames);
        const now = performance.now();
        if (done >= 8 && encodedBytes > 0 && now - sizePaintedAt >= 500) {
          sizePaintedAt = now;
          const projected = (encodedBytes / done) * totalFrames * 1.02;
          setExportFileMeta(specText + ' · 编码中 · 约 ' + fmtSize(projected));
        }
        if (done % 6 === 0) await new Promise((r) => setTimeout(r, 0));
      }
    }
    videoSource.close();
    onProgress(99, '帧编码完成,正在封装 MOV…');
    const __finT0 = performance.now();
    await output.finalize();
    renderLogAppend('MUX', 'finalize ' + Math.round(performance.now() - __finT0) + 'ms · '
      + fmtSize(target.buffer ? target.buffer.byteLength : 0), 'dim');
  } catch (e) {
    /* 取消或编码失败:取消输出并释放编码器,避免 worker 泄漏 */
    try { videoSource.close(); } catch { /* ignore */ }
    try { await output.cancel(); } catch { /* ignore */ }
    throw e;
  }
  const buffer = target.buffer;
  if (!buffer) throw new Error('MOV 封装失败(未产生输出数据)');
  const blob = new Blob([buffer], { type: 'video/quicktime' });
  onProgress(100, 'MOV 封装完成,正在下载…');
  markExportFilename('mov');
  renderLogAppend('SAVE', '开始保存 · ' + fmtSize(blob.size), 'dim');
  downloadBlob(blob, 'animation.mov');
}

/* --- AVI 自封装(MJPEG + PCM / 无压缩 BGRA 透明 + PCM) --- */
// 三个小工具:ASCII 四cc / 小端 u32 / 小端 u16。
// AVI(RIFF)的所有整数字段都是 little-endian 且不做对齐填充,所以统一用 DataView 按小端写入。
function ascii(s: string) { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; }
function u32(v: number) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, true); return b; }
function u16(v: number) { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, v, true); return b; }

/* AVI 容器通用组装(videoFcc: 编码器标识 MJPG / DIB ;strf: 视频流 BITMAPINFOHEADER;
 * frameFcc: movi 帧块标识 00dc / 00db)。直接以 parts 数组构造 Blob,避免大文件二次拷贝。 */
function buildAvi(w: number, h: number, fr: number, videoFcc: string, strf: Uint8Array<ArrayBuffer>, frameFcc: string, frameChunks: Uint8Array<ArrayBuffer>[], pcm16: Uint8Array<ArrayBuffer>, numCh: number, audioRate: number, frameKeyFlags?: boolean[]): Blob {
  const totalFrames = frameChunks.length;
  const isDib = videoFcc === 'DIB ';
  const frameBytes = w * h * 4;
  const bytesPerSample = numCh * 2;
  const hasAudio = numCh > 0;

  // 音频按"每帧时长"切片,与视频帧交错写入 movi —— 播放器顺序读取,
  // 无需在文件头尾之间频繁 seek,显著改善大文件(尤其无压缩透明 AVI)的播放流畅度
  /* 每帧音频切片必须严格铺满 PCM,否则音频流长度和文件头里的 dwRate 对不上,
   * 播放器重采样/丢样就会「滋啦」。
   * 用累计取整(第 f 帧 = [round(f*rate/fr), round((f+1)*rate/fr)))而不是
   * 「每帧固定 round(rate/fr) 个样本」——后者在 48000/fr 不是整数时(如 165fps
   * → 290.909)每秒会多/少几十个样本,长时间就漂移、出现爆音。 */
  const audioSlices: Uint8Array<ArrayBuffer>[] = [];
  if (hasAudio) {
    const samplesAt = (f: number) => Math.round((f * audioRate) / fr);
    for (let f = 0; f < totalFrames; f++) {
      const start = samplesAt(f) * bytesPerSample;
      if (start >= pcm16.length) break;
      const end = Math.min(pcm16.length, samplesAt(f + 1) * bytesPerSample);
      if (end <= start) continue; // 极端高帧率下可能不足一个样本,跳过该帧的音频块
      let slice = pcm16.subarray(start, end);
      if (slice.length % 2) { // 偶字节对齐
        const c = new Uint8Array(slice.length + 1);
        c.set(slice);
        slice = c;
      }
      audioSlices.push(slice as Uint8Array<ArrayBuffer>);
    }
  }

  // 分段:每段数据 ≤ ~1GB(RIFF/movi 的 size 字段是 uint32,最大 4.29GB,
  // 无压缩透明 AVI 超过后必须用 AVIX/ODML 分段,否则播放器只读前 1GB 出现残影)
  const SEGMENT_LIMIT = 0x3F000000;
  const segments: number[] = [];
  {
    let cur = 0, curBytes = 0;
    for (let i = 0; i < totalFrames; i++) {
      const fb = 8 + frameChunks[i].length + (audioSlices[i] ? 8 + audioSlices[i].length : 0);
      if (cur > 0 && curBytes + fb > SEGMENT_LIMIT) {
        segments.push(cur);
        cur = 0;
        curBytes = 0;
      }
      cur++;
      curBytes += fb;
    }
    if (cur > 0) segments.push(cur);
  }
  const segmentCount = segments.length;
  const multi = segmentCount > 1;

  /* RIFF 规定:块长度为奇数时后面要补 1 个填充字节,且该填充字节计入父容器(LIST/RIFF)的大小。
   * 此前完全没算填充:H.264 的 strf = 40 + avcC 常常是奇数,于是 hdrl/movi 之后所有偏移
   * 整体错位 1 字节,播放器/ffmpeg 从错位处读块头 → 「tag IST…」解析失败、
   * 音频读到帧数据 = 滋啦、画面残影。这里统一按「含填充」计算。 */
  const pad = (n: number) => n % 2;
  const PAD_BYTE = new Uint8Array(1);              // 奇数块后的填充字节(内容 0)
  // 尺寸计算:LIST 块的大小字段 = 内容(四cc + 子块,含子块填充),不含 LIST 自身 8 字节头
  const avihChunkSize = 8 + 56;                    // 'avih' chunk
  const strhChunkSize = 8 + 56;                    // 'strh' chunk
  const strfVideoChunkSize = 8 + strf.length + pad(strf.length);      // 'strf' chunk(40 或 40+avcC,奇数要补)
  const strfAudioChunkSize = 8 + 18;
  const videoStrlContent = 4 + strhChunkSize + strfVideoChunkSize;  // 'strl' + strh + strf
  const audioStrlContent = 4 + strhChunkSize + strfAudioChunkSize;  // 'auds' + strh + strf
  const odmlContent = 4 + (8 + 20);                // 'odml' + dmlh chunk(ODML 大文件标记)
  const hdrlContent = 4 + avihChunkSize + (8 + videoStrlContent) + (hasAudio ? 8 + audioStrlContent : 0) + (multi ? 8 + odmlContent : 0);  // 'hdrl'

  const moviContentOf = (start: number, count: number) => {
    let s = 4; // 'movi'
    for (let i = start; i < start + count; i++) {
      s += 8 + frameChunks[i].length + pad(frameChunks[i].length);
      if (audioSlices[i]) s += 8 + audioSlices[i].length + pad(audioSlices[i].length);
    }
    return s;
  };
  // 写一段 movi 的帧块(音视频交错),返回 idx 条目(offset 相对本段 movi 内容起点)
  const writeMovi = (start: number, count: number, target: BlobPart[], baseOffset: number): { fourcc: string; flags: number; offset: number; size: number }[] => {
    let moviOffset = baseOffset + 4; // 相对段0 movi 内容起点的偏移(跨段累加)
    const idx: { fourcc: string; flags: number; offset: number; size: number }[] = [];
    for (let i = start; i < start + count; i++) {
      const c = frameChunks[i];
      target.push(ascii(frameFcc), u32(c.length), c);
      idx.push({ fourcc: frameFcc, flags: frameKeyFlags ? (frameKeyFlags[i] ? 0x10 : 0x00) : 0x10, offset: moviOffset, size: c.length });
      moviOffset += 8 + c.length;
      if (pad(c.length)) { target.push(PAD_BYTE); moviOffset += 1; } // RIFF 填充:奇数块补 1 字节
      const a = audioSlices[i];
      if (a) {
        target.push(ascii('01wb'), u32(a.length), a);
        idx.push({ fourcc: '01wb', flags: 0x10, offset: moviOffset, size: a.length });
        moviOffset += 8 + a.length;
        if (pad(a.length)) { target.push(PAD_BYTE); moviOffset += 1; }
      }
    }
    return idx;
  };
  // 写 idx1 标准索引块:每条目 16 字节(四cc + flags + offset + size,全部小端)。
  // 有索引,播放器与 ffmpeg 才能直接 seek 到任意帧,不必顺序扫描整个 movi。
  const writeIdx1 = (target: BlobPart[], idx: { fourcc: string; flags: number; offset: number; size: number }[]) => {
    target.push(ascii('idx1'), u32(idx.length * 16));
    for (const e of idx) {
      const entry = new Uint8Array(16);
      const d = new DataView(entry.buffer);
      entry.set(ascii(e.fourcc), 0);
      d.setUint32(4, e.flags, true);
      // dwChunkOffset = 相对 'movi' fourcc 位置的偏移,第一条目 = 4(标准约定,
      // 与 ffmpeg/VirtualDub 一致)。曾写成 +4(第一条目=8),ffmpeg 有校准能容忍,
      // PotPlayer 按原始约定计算会整体 +4 偏差 → 音频读到块头当数据 = 滋滋声
      d.setUint32(8, e.offset, true);
      d.setUint32(12, e.size, true);
      target.push(entry);
    }
  };

  // 预计算所有段的 idx 条目(段0 的 idx1 需要包含全部帧,ffmpeg 只在第一个 movi 后扫描 idx1)
  const calcIdx = (start: number, count: number, baseOffset: number): { fourcc: string; flags: number; offset: number; size: number }[] => {
    let moviOffset = baseOffset + 4;
    const idx: { fourcc: string; flags: number; offset: number; size: number }[] = [];
    for (let i = start; i < start + count; i++) {
      idx.push({ fourcc: frameFcc, flags: frameKeyFlags ? (frameKeyFlags[i] ? 0x10 : 0x00) : 0x10, offset: moviOffset, size: frameChunks[i].length });
      moviOffset += 8 + frameChunks[i].length + pad(frameChunks[i].length);
      if (audioSlices[i]) {
        idx.push({ fourcc: '01wb', flags: 0x10, offset: moviOffset, size: audioSlices[i].length });
        moviOffset += 8 + audioSlices[i].length + pad(audioSlices[i].length);
      }
    }
    return idx;
  };
  // 跨段 base 计算(两遍法:idxDataBytes 依赖截断点,截断点依赖 base,但截断点
  // 只由 4.29GB 边界决定,16KB 级平移不会改变它,所以第一遍用占位值求截断,
  // 第二遍用真实 idxDataBytes 重算。截断点在 517/518 帧之间,与段偏移无关)
  const calcAllIdx = (idxData: number): { fourcc: string; flags: number; offset: number; size: number }[] => {
    const out: { fourcc: string; flags: number; offset: number; size: number }[] = [];
    let off = segments[0];
    // 段 k 第一帧块相对段0内容起点的偏移 = Σ前面段 movi 内容 + idx1块(8+idxData) + 段头(20)
    // 注意:idx1 块在段0 内 movi0 之后,必须计入;段头 = RIFF(8)+AVIX(4)+LIST(8) = 20,
    // 'movi' fourcc 已含在 moviContentOf 内,不能重复加
    let base = moviContentOf(0, segments[0]) + idxData + 28;
    out.push(...calcIdx(0, segments[0], 0));
    for (let k = 1; k < segmentCount; k++) {
      out.push(...calcIdx(off, segments[k], base));
      base += moviContentOf(off, segments[k]) + 20;
      off += segments[k];
    }
    return out;
  };
  let allIdx = calcAllIdx(0);
  // ===== 索引策略 =====
  // idx1 的 u32 偏移最多表示 4.29GB,超出的条目会回绕(PotPlayer 残影根源)。
  // 实测 PotPlayer 对头区的任何 'indx' 块都会出错(无声音/拒播),所以:
  //   - 多段:写"部分 idx1"——偏移能放进 u32 的条目(前 ~517 帧,绝对正确);
  //     超界部分按 AVI 规范"seek 到最近条目再顺序解码",结果仍正确(ffmpeg/VLC 已验证)。
  //   - 单段:全部条目(u32 内)。
  const idxCut = multi ? allIdx.findIndex(e => e.offset > 0xFFFFF000) : -1;
  if (multi) allIdx = calcAllIdx((idxCut < 0 ? allIdx.length : idxCut) * 16);
  const idx1Entries = idxCut < 0 ? allIdx : allIdx.slice(0, idxCut);
  const idxDataBytes = idx1Entries.length * 16;

  const parts: BlobPart[] = [];
  // ===== 段 0(主 RIFF:AVI + hdrl + movi0 + idx1(部分/全部)) =====
  {
    const seg0 = segments[0];
    const movi0Content = moviContentOf(0, seg0);
    // RIFF 大小字段 = 段0 总大小 - 8('RIFF' + size 本身)
    const riffSize = 28 + hdrlContent + movi0Content + idxDataBytes;
    parts.push(ascii('RIFF'), u32(riffSize), ascii('AVI '));
    // hdrl
    parts.push(ascii('LIST'), u32(hdrlContent), ascii('hdrl'));
    // avih 是主文件头,固定 56 字节(40 字节字段 + 16 字节保留区,保留区保持全 0)。
    // 播放器主要校验 microSecPerFrame / totalFrames / 宽高;dwStreams 必须与实际写出的 strl 数量一致。
    // avih
    {
      const microSecPerFrame = Math.round(1e6 / fr);
      const avihChunk = new Uint8Array(56);
      const d = new DataView(avihChunk.buffer);
      d.setUint32(0, microSecPerFrame, true);
      d.setUint32(4, isDib ? frameBytes * fr : 0, true); // maxBytesPerSec
      d.setUint32(8, 0, true);
      d.setUint32(12, 0x10, true); // flags: HASINDEX
      d.setUint32(16, totalFrames, true);
      d.setUint32(20, 0, true);
      d.setUint32(24, hasAudio ? 2 : 1, true); // streams
      d.setUint32(28, 0, true);
      d.setUint32(32, w, true);
      d.setUint32(36, h, true);
      parts.push(ascii('avih'), u32(56), avihChunk);
    }
    // video strl
    {
      parts.push(ascii('LIST'), u32(videoStrlContent), ascii('strl'));
      // strh
      const strh = new Uint8Array(56);
      const d = new DataView(strh.buffer);
      strh.set(ascii('vids'), 0);
      strh.set(ascii(videoFcc), 4);
      d.setUint32(8, 0, true);
      d.setUint16(12, 0, true); d.setUint16(14, 0, true);
      d.setUint32(16, 0, true);
      d.setUint32(20, 1, true); // scale
      d.setUint32(24, fr, true); // rate
      d.setUint32(28, 0, true);
      d.setUint32(32, totalFrames, true); // length
      d.setUint32(36, isDib ? frameBytes : 0, true); // dwSuggestedBufferSize
      d.setUint32(40, 0xffffffff, true); // dwQuality: -1 使用默认质量
      // dwSampleSize 必须为 0:ffmpeg 的 seek 会把时间戳 × dwSampleSize 再查索引,
      // 无压缩帧若设置帧大小会导致 seek 失败(播放器残影/卡死)
      d.setUint32(44, 0, true);
      parts.push(ascii('strh'), u32(56), strh);
      // strf (BITMAPINFOHEADER,长度可变:40 或 40+avcC);奇数长度必须补 1 字节,
      // 否则 hdrl 之后所有偏移错位 1 字节(解析失败/音频滋啦的根因)
      parts.push(ascii('strf'), u32(strf.length), strf);
      if (pad(strf.length)) parts.push(PAD_BYTE);
    }
    // audio strl
    if (hasAudio) {
      parts.push(ascii('LIST'), u32(audioStrlContent), ascii('strl'));
      const strh = new Uint8Array(56);
      const d = new DataView(strh.buffer);
      strh.set(ascii('auds'), 0);
      d.setUint32(4, 0, true);
      d.setUint32(8, 0, true);
      d.setUint16(12, 0, true); d.setUint16(14, 0, true);
      d.setUint32(16, 0, true);
      d.setUint32(20, 1, true);
      d.setUint32(24, audioRate, true);
      d.setUint32(28, 0, true);
      // 音频流的 dwLength 以「样本单位」计(scale=1、rate=audioRate,所以一个单位 = 一个采样帧):
      // 采样帧数 = 字节数 / 每帧字节数(numCh × 2)
      d.setUint32(32, Math.floor(pcm16.length / bytesPerSample), true);
      d.setUint32(36, 0, true);
      d.setUint32(40, 0xffffffff, true); // -1 quality
      d.setUint32(44, bytesPerSample, true);
      parts.push(ascii('strh'), u32(56), strh);
      // WAVEFORMATEX 18 字节(比 16 字节的 PCMWAVEFORMAT 多一个 cbSize=0,AVI 音频的标准写法):
      // 格式标签(1=PCM)/ 声道数 / 采样率 / 平均字节率 / 块对齐 / 位深 / 附加字节数
      const strf = new Uint8Array(18);
      const df = new DataView(strf.buffer);
      df.setUint16(0, 1, true); // PCM
      df.setUint16(2, numCh, true);
      df.setUint32(4, audioRate, true);
      df.setUint32(8, audioRate * bytesPerSample, true);
      df.setUint16(12, bytesPerSample, true);
      df.setUint16(14, 16, true);
      df.setUint16(16, 0, true);
      parts.push(ascii('strf'), u32(18), strf);
    }
    // ODML 标记(仅大文件分段时):让 AE/PR/PotPlayer 识别为 AVI 2.0
    if (multi) {
      const dmlh = new Uint8Array(20);
      const dd = new DataView(dmlh.buffer);
      dd.setUint32(0, totalFrames, true); // dwTotalFrames
      parts.push(ascii('LIST'), u32(odmlContent), ascii('odml'));
      parts.push(ascii('dmlh'), u32(20), dmlh);
    }
    // movi(音视频交错)
    parts.push(ascii('LIST'), u32(movi0Content), ascii('movi'));
    writeMovi(0, seg0, parts, 0);
    // idx1(多段=部分条目,单段=全部)紧跟段0 movi
    writeIdx1(parts, idx1Entries);
  }
  // ===== 后续段(RIFF AVIX + LIST movi) =====
  {
    let offset = segments[0];
    let baseOffset = moviContentOf(0, segments[0]) + 20;
    for (let k = 1; k < segmentCount; k++) {
      const seg = segments[k];
      const moviKContent = moviContentOf(offset, seg);
      const riffSize = 12 + moviKContent; // 'AVIX'(4) + LIST(8+moviContent)
      parts.push(ascii('RIFF'), u32(riffSize), ascii('AVIX'));
      parts.push(ascii('LIST'), u32(moviKContent), ascii('movi'));
      writeMovi(offset, seg, parts, baseOffset);
      baseOffset += moviKContent + 24;
      offset += seg;
    }
  }

  return new Blob(parts, { type: 'video/x-msvideo' });
}

/* BITMAPINFOHEADER:MJPEG(24bpp,无 alpha) */
function mjpegStrf(w: number, h: number): Uint8Array<ArrayBuffer> {
  const strf = new Uint8Array(40);
  const df = new DataView(strf.buffer);
  df.setUint32(0, 40, true);
  df.setInt32(4, w, true);
  df.setInt32(8, h, true);
  df.setUint16(12, 1, true);
  df.setUint16(14, 24, true);
  strf.set(ascii('MJPG'), 16);
  df.setUint32(20, 0, true); // size image
  return strf;
}

/* BITMAPINFOHEADER:无压缩 BGRA(32bpp,BI_RGB,带 alpha 透明通道) */
function dibStrf(w: number, h: number): Uint8Array<ArrayBuffer> {
  const strf = new Uint8Array(40);
  const df = new DataView(strf.buffer);
  df.setUint32(0, 40, true);
  df.setInt32(4, w, true);
  df.setInt32(8, h, true);
  df.setUint16(12, 1, true);
  df.setUint16(14, 32, true);
  df.setUint32(16, 0, true); // BI_RGB
  df.setUint32(20, w * h * 4, true); // biSizeImage
  return strf;
}

/* BITMAPINFOHEADER + avcC:H.264(24bpp,biCompression='H264',
 * 附加 AVCDecoderConfigurationRecord,PotPlayer/VLC/剪映 可硬解播放) */
/** 从 avcC 里拆出 SPS / PPS NAL(AVI 的关键帧要自己重放参数集,见 exportVideoAviH264)。 */
function avcCParameterSets(avcC: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  try {
    if (avcC.length < 7) return out;
    let p = 5; // version(1) profile(1) compat(1) level(1) lengthSizeMinusOne(1)
    const readSets = (count: number, begin: number): number => {
      let q = begin;
      for (let i = 0; i < count; i += 1) {
        if (q + 2 > avcC.length) return q;
        const len = (avcC[q] << 8) | avcC[q + 1];
        q += 2;
        if (len <= 0 || q + len > avcC.length) return q;
        out.push(avcC.subarray(q, q + len));
        q += len;
      }
      return q;
    };
    p = readSets(avcC[p] & 0x1f, p + 1);
    if (p < avcC.length) readSets(avcC[p], p + 1);
  } catch { /* 结构异常:返回已解析到的部分,调用方按 0 组处理也可以 */ }
  return out;
}

function h264Strf(w: number, h: number, avcC: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  const strf = new Uint8Array(40 + avcC.length);
  const df = new DataView(strf.buffer);
  df.setUint32(0, 40 + avcC.length, true); // biSize 含附加数据
  df.setInt32(4, w, true);
  df.setInt32(8, h, true);
  df.setUint16(12, 1, true);
  df.setUint16(14, 24, true);
  strf.set(ascii('H264'), 16);
  df.setUint32(20, 0, true); // biSizeImage
  strf.set(avcC, 40);
  return strf;
}

/* ImageData(RGBA)→ DIB 帧(BGRA,自下而上)。实现与理由见 src/avi-frame.ts:
 * 单独成模块是为了让 tools/check-avi-alpha.mjs 能直接测「alpha 是否直通、行序是否翻转」。 */

/* MJPEG 压缩 AVI(体积小,不含 alpha,用于带背景色的导出) */
function buildAviMjpeg(w: number, h: number, fr: number, jpegFrames: Uint8Array<ArrayBuffer>[], pcm16: Uint8Array<ArrayBuffer>, numCh: number, audioRate: number): Blob {
  // JPEG 帧长度可能为奇数:先统一补 1 字节,保证 movi 内每个块偶对齐
  // (与 buildAvi 内对 strf / 音频块做的 RIFF 填充是同一件事,漏掉会让后续所有偏移错位 1 字节)
  const frameChunks = jpegFrames.map((f) => { const pad = f.length % 2 ? 1 : 0; const c = new Uint8Array(f.length + pad); c.set(f); return c; });
  return buildAvi(w, h, fr, 'MJPG', mjpegStrf(w, h), '00dc', frameChunks, pcm16, numCh, audioRate);
}

/* 无压缩 32 位 BGRA AVI(真正保留 alpha 透明通道,文件较大) */
function buildAviDib(w: number, h: number, fr: number, bgraFrames: Uint8Array<ArrayBuffer>[], pcm16: Uint8Array<ArrayBuffer>, numCh: number, audioRate: number): Blob {
  return buildAvi(w, h, fr, 'DIB ', dibStrf(w, h), '00db', bgraFrames, pcm16, numCh, audioRate);
}

/* 提取动画音频并转为 16bit PCM(所有 AVI 导出共用) */
async function buildPcm16(data: any, totalFrames: number, fr: number): Promise<{ pcm16: Uint8Array<ArrayBuffer>; numCh: number; audioRate: number }> {
  const audioUrl = findAudioAsset();
  const audioInfo = audioUrl ? await decodeAudio(audioUrl) : null;
  const audioChannels = audioInfo ? audioInfo.channels : null;
  // 有音效时直接用素材原始采样率:AVI 的 PCM strf 可以声明任意采样率,不像 AAC 被固定 48k 约束,
  // 所以这里不做重采样、不引入额外失真;无音效时 numCh=0,audioRate 只是占位值。
  const audioRate = audioInfo ? audioInfo.sampleRate : 44100;
  const numCh = audioChannels ? Math.min(audioChannels.length, 2) : 0;
  const videoSec = totalFrames / fr;
  const audioFrames = audioChannels ? Math.round(videoSec * audioRate) : 0;

  let pcm16 = new Uint8Array(0);
  if (numCh > 0) {
    pcm16 = new Uint8Array(audioFrames * numCh * 2);
    const dv = new DataView(pcm16.buffer);
    const level = audioLevel();
    for (let c = 0; c < numCh; c++) {
      const ch = audioChannels![c];
      for (let i = 0; i < audioFrames; i++) {
        const s = i < ch.length ? Math.max(-1, Math.min(1, ch[i])) : 0;
        // 浮点 -1..1 → int16:先 clamp(素材本身可能轻微过载)再乘"出厂音量 × 用户增益"
        // (与预览同一个数),最后乘 32767 而不是 32768,避免 +1.0 溢出成反向的负值
        dv.setInt16((i * numCh + c) * 2, Math.round(s * level * 32767), true);
      }
    }
  }
  return { pcm16, numCh, audioRate };
}

/* 导出 AVI,两种模式:
 *   dib   —— 无压缩 32 位 BGRA,逐帧 getImageData 直读像素,真正保留 alpha 透明通道(体积大);
 *   mjpeg —— 每帧 toBlob 成 JPEG 再封装,浏览器不支持 WebCodecs 时的回退方案(体积小,但无透明、有色度毛边)。
 * 两条路都是「先把所有帧收进内存,最后一次性组装 AVI」,内存占用与帧数成正比。
 * 取消靠逐帧循环里的 exportCancelRequested 检查点。 */
async function exportVideoAvi(data: any, canvas: HTMLCanvasElement, renderFrame: (n: number) => void | Promise<void>, totalFrames: number, fr: number, onProgress: (p: number, detail?: string) => void, mode: 'dib' | 'mjpeg', animFrameOf: (i: number) => number = (i) => data.ip + i) {
  // 阶段回报(同 MP4):音轨准备 + 逐帧处理,先让浮层说清当前在做什么
  onProgress(0, findAudioAsset() ? '正在准备音轨…' : '正在准备帧渲染…');
  const __pcmT0 = performance.now();
  const { pcm16, numCh, audioRate } = await buildPcm16(data, totalFrames, fr);
  renderLogAppend('AUDIO', numCh
    ? 'PCM ' + audioRate + 'Hz · ' + numCh + 'ch · ' + Math.round(performance.now() - __pcmT0) + 'ms'
    : '无音轨 · 仅视频', 'dim');
  renderLogAppend('AVI', mode === 'dib'
    ? '无压缩 BGRA · 逐帧收集 ' + totalFrames + ' 帧'
    : 'MJPEG · 逐帧收集 ' + totalFrames + ' 帧', 'dim');

  let blob: Blob;
  if (mode === 'dib') {
    // 无压缩 32 位 BGRA:直接读取画布像素,真正保留 alpha 透明通道
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法读取渲染画布');
    const bgraFrames: Uint8Array<ArrayBuffer>[] = [];
    for (let i = 0; i < totalFrames; i++) {
      if (exportCancelRequested) throw new ExportCancelledError('导出已取消');
      const animFrame = animFrameOf(i);
      await ensureSeqDecoded(Math.round(animFrame));
      await renderFrame(animFrame);
      // 透明只能走 getImageData 直读像素:canvas 的 toBlob 只给 JPEG/PNG(JPEG 无 alpha),
      // 而这里要的是「预乘 alpha、自下而上」的 DIB 布局,转换在 rgbaToBgraBottomUp 里完成
      bgraFrames.push(rgbaToBgraBottomUp(ctx.getImageData(0, 0, data.w, data.h), data.w, data.h));
      if (i < 2 || i % 12 === 0) { onProgress(Math.round((i / totalFrames) * 100), '正在处理帧 ' + (i + 1) + ' / ' + totalFrames); await new Promise((r) => setTimeout(r, 0)); }
    }
    onProgress(99, '帧处理完成,正在组装 AVI(无压缩透明)…');
    const __aviBuildT0 = performance.now();
    blob = buildAviDib(data.w, data.h, fr, bgraFrames, pcm16, numCh, audioRate);
    renderLogAppend('AVI', '组装 ' + Math.round(performance.now() - __aviBuildT0) + 'ms · ' + fmtSize(blob.size), 'dim');
  } else {
    // MJPEG 回退方案(浏览器不支持 WebCodecs 时),播放器可能卡顿
    const jpegFrames: Uint8Array<ArrayBuffer>[] = [];
    for (let i = 0; i < totalFrames; i++) {
      if (exportCancelRequested) throw new ExportCancelledError('导出已取消');
      const animFrame = animFrameOf(i);
      await ensureSeqDecoded(Math.round(animFrame));
      await renderFrame(animFrame);
      // JPEG 质量 0.92:MJPEG 每帧独立压缩,质量给足以减少色度毛边,同时别把体积推回 PNG 量级
      // toBlob 同样限时:内存吃紧时它的回调可能永远不触发(表现和"卡住"完全一样)。
      const b = await raceTimeout(
        new Promise<Blob>((res, rej) => canvas.toBlob((x) => (x ? res(x) : rej(new Error('toBlob 失败'))), 'image/jpeg', 0.92)),
        CANVAS_TOBLOB_TIMEOUT_MS,
      );
      if (b === TIMED_OUT) throw new Error('画布导出 JPEG 失败(toBlob 超时,第 ' + (i + 1) + ' 帧):请改用 MP4,或在电脑上导出');
      jpegFrames.push(new Uint8Array(await b.arrayBuffer()));
      if (i < 2 || i % 12 === 0) { onProgress(Math.round((i / totalFrames) * 100), '正在处理帧 ' + (i + 1) + ' / ' + totalFrames); await new Promise((r) => setTimeout(r, 0)); }
    }
    onProgress(99, '帧处理完成,正在组装 AVI…');
    const __aviBuildT0 = performance.now();
    blob = buildAviMjpeg(data.w, data.h, fr, jpegFrames, pcm16, numCh, audioRate);
    renderLogAppend('AVI', '组装 ' + Math.round(performance.now() - __aviBuildT0) + 'ms · ' + fmtSize(blob.size), 'dim');
  }

  onProgress(100, 'AVI 组装完成,正在下载…');
  markExportFilename('avi');
  renderLogAppend('SAVE', '开始保存 · ' + fmtSize(blob.size), 'dim');
  downloadBlob(blob, mode === 'dib' ? 'animation_transparent.avi' : 'animation.avi');
}

/* H.264 编码 AVI(非透明):与 MP4 同款 WebCodecs 编码,PotPlayer/VLC 可硬解,
 * 无 MJPEG 的色度毛边问题。strf 附加 avcC,帧数据为 AVCC 长度前缀格式。 */
async function exportVideoAviH264(data: any, canvas: HTMLCanvasElement, renderFrame: (n: number) => void | Promise<void>, totalFrames: number, fr: number, onProgress: (p: number, detail?: string) => void, plan: H264Plan, animFrameOf: (i: number) => number = (i) => data.ip + i) {
  if (!WebVideoEncoder || !WebVideoFrame) throw new Error('当前浏览器不支持 H.264 编码(请用 Chrome/Edge)');
  // 阶段回报(同 MP4):音轨准备走 PCM,先让浮层说清当前在做什么
  onProgress(0, findAudioAsset() ? '正在准备音轨…' : '正在准备编码器…');
  const __pcmT0 = performance.now();
  const { pcm16, numCh, audioRate } = await buildPcm16(data, totalFrames, fr);
  renderLogAppend('AUDIO', numCh
    ? 'PCM ' + audioRate + 'Hz · ' + numCh + 'ch · ' + Math.round(performance.now() - __pcmT0) + 'ms'
    : '无音轨 · 仅视频', 'dim');
  // 编码尺寸取自编码方案:AVI 的 strf / avih 都必须声明「真正编码出来的尺寸」,
  // 与 MP4 一样支持手机等机型的自动降档(降档后写进容器头的也是降档尺寸)
  const w = plan.width, h = plan.height;

  const frames: { data: Uint8Array<ArrayBuffer>; key: boolean }[] = [];
  /* 裸 WebCodecs 输出:帧数据收集 + 从首个 chunk 的 decoderConfig 取 avcC(附加到 AVI strf)。
   * 注意:TS 对闭包内赋值不做窄化,所以这里必须用另一个变量接住再判断,不能先声明成 null 再在闭包里赋值。 */
  let avcCLocal: Uint8Array<ArrayBuffer> | null = null;
  const collect = (chunk: any, meta: any) => {
    const desc = meta?.decoderConfig?.description;
    if (desc && !avcCLocal) {
      avcCLocal = desc instanceof ArrayBuffer
        ? new Uint8Array(desc)
        : new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength); // 只取视图范围,避免带上整个底层 buffer
    }
    const buf = new Uint8Array(chunk.byteLength);
    chunk.copyTo(buf);
    frames.push({ data: buf, key: chunk.type === 'key' });
  };
  // 复用统一的 WebCodecs 驱动,但 muxer 换成「只收集帧数据」的收集器 —— 封装交给 AVI 自己写;
  // AVI 的音频走 PCM,所以 addAudioChunk(即 AAC 编码)整个不用,audio 参数传 null。
  // 编码尺寸小于合成画布时先缩放(与 MP4 路径同一套处理)
  const srcW = canvas.width, srcH = canvas.height;
  const needScale = w !== srcW || h !== srcH;
  const encCanvas = needScale ? document.createElement('canvas') : canvas;
  if (needScale) { encCanvas.width = w; encCanvas.height = h; }
  const encCtx = needScale ? encCanvas.getContext('2d') : null;
  if (needScale && !encCtx) throw new Error('无法创建缩放画布');
  if (needScale) {
    renderLogAppend('SCALE', '合成帧 ' + srcW + '×' + srcH + ' → 编码 ' + w + '×' + h, 'dim');
  }

  await runWebCodecsExport(
    { addVideoChunk: collect, addAudioChunk: () => { /* AVI 音频走 PCM,不用 AAC */ } },
    plan, totalFrames, onProgress,
    async (enc, i) => {
      const animFrame = animFrameOf(i);
      await ensureSeqDecoded(Math.round(animFrame));
      await renderFrame(animFrame);
      if (encCtx) encCtx.drawImage(canvas, 0, 0, w, h);
      const frame = new WebVideoFrame(encCanvas, { timestamp: Math.round((i * 1e6) / fr), duration: Math.round(1e6 / fr) });
      enc.encode(frame, { keyFrame: i % 60 === 0 });
      frame.close();
    },
    null,
  );
  // avcC(解码配置,含 SPS/PPS)来自首个 chunk 的 decoderConfig.description,必须拿到:
  // 缺了它 AVI 的 strf 无法声明 H.264 参数集,播放器会黑屏或直接拒播
  if (!avcCLocal) throw new Error('未能获取 H.264 解码配置(avcC)');

  onProgress(99, '帧编码完成,正在组装 AVI(H.264)…');
  /* AVI 没有「每帧样本描述」:播放器 seek 到某个关键帧时拿不到 SPS/PPS,就会报参数错误 / 花屏
   * (用户反馈的「部分设备导出 AVI 后关键帧参数错误」)。这里给**每个关键帧**前面重放一遍参数集
   * (AVCC 4 字节长度前缀格式,与帧数据同一套),关键帧因此可以独立解码,任意 seek 都安全。 */
  const paramSets = avcCParameterSets(avcCLocal as Uint8Array);
  if (paramSets.length) {
    let extraBytes = 0;
    let replayed = 0;
    for (const f of frames) {
      if (!f.key) continue;
      let add = 0;
      for (const ps of paramSets) add += 4 + ps.length;
      const merged = new Uint8Array(f.data.length + add);
      let off = 0;
      for (const ps of paramSets) {
        merged[off] = (ps.length >>> 24) & 0xff;
        merged[off + 1] = (ps.length >>> 16) & 0xff;
        merged[off + 2] = (ps.length >>> 8) & 0xff;
        merged[off + 3] = ps.length & 0xff;
        merged.set(ps, off + 4);
        off += 4 + ps.length;
      }
      merged.set(f.data, off);
      f.data = merged;
      extraBytes += add;
      replayed += 1;
    }
    renderLogAppend('AVI', '关键帧重放参数集 ' + paramSets.length + ' 组 · ' + replayed + ' 个关键帧 · +' + extraBytes + 'B', 'dim');
  }
  /* 闭包内赋值让 TS 把 avcCLocal 收窄成 never(见上方注释),但这里运行期已经有值 —— 显式断言后再读长度。 */
  renderLogAppend('AVI', 'avcC ' + (avcCLocal as Uint8Array<ArrayBuffer>).byteLength + 'B · 组装 '
    + frames.length + ' 帧(含关键帧索引)', 'dim');
  // frameKeyFlags 决定 idx1 里每个帧块的 0x10(AVIIF_KEYFRAME)标志:H.264 的非关键帧无法单独解码,
  // 标错会让播放器 / 剪辑软件 seek 之后花屏
  const __aviBuildT0 = performance.now();
  const blob = buildAvi(w, h, fr, 'H264', h264Strf(w, h, avcCLocal), '00dc', frames.map((f) => f.data), pcm16, numCh, audioRate, frames.map((f) => f.key));
  renderLogAppend('AVI', '组装 ' + Math.round(performance.now() - __aviBuildT0) + 'ms · ' + fmtSize(blob.size), 'dim');
  onProgress(100, 'AVI 组装完成,正在下载…');
  markExportFilename('avi');
  renderLogAppend('SAVE', '开始保存 · ' + fmtSize(blob.size), 'dim');
  downloadBlob(blob, 'animation.avi');
}

/* ---------- 兼容录制(MediaRecorder):本机没有可用的 WebCodecs H.264 编码器时的最后一条路 ----------
 * 有这类机型:手机上浏览器自带视频能力(能录屏、能用 MediaRecorder),但 WebCodecs 的
 * VideoEncoder 要么不存在、要么不提供 H.264。原来遇到这种机器 MP4 直接失败,只剩「请用 Chrome/Edge」
 * ——而手机用户换不了浏览器内核。这里改用「画布录制」出片,产出的 MP4(H.264,部分地区)/ WebM 都能直接播。
 * 三个已知代价,都会写进完成提示:
 *   ① 录制按真实时间走(10 秒动画就要录 10 秒),不能像 WebCodecs 那样离线快跑;
 *   ② 音轨走 WebAudio → MediaStream 实时混入,音画起点可能差几十毫秒;
 *   ③ 个别 WebView 不接受「画布 + 音轨」合成流,这时退回无声录制并如实提示。
 * captureStream(0) 表示「不自动采样,等 requestFrame() 推帧」:只有推帧那一刻的画面会被录进去,
 * 所以录到的就是逐帧渲染的结果,不会掺入浏览器自己采样的中间态。 */
/* 录制器 stop 之后等 onstop 的上限:超过就认为这个内核的录制能力不可用(见调用点注释) */
const RECORDER_STOP_TIMEOUT_MS = 20000;

/* 「录到的是一张静止画面」专用错误。
 * 用户实测产物:23 秒、1920×1080、全程 1 种颜色 —— MediaRecorder 只抓到了开始那一刻的背景,
 * 188 帧动画一帧都没进去。原因有两类,处理方式不同但都需要先识别出来:
 *   ① 取帧方式在本机没生效(captureStream(0) 依赖 requestFrame);
 *   ② 合成画布本身就没画出内容(光栅化在这台机器上产出空白)。
 * 抛这个错误让调用方**换一种取帧方式重录一次**;两种都不行才如实报错,
 * 绝不静默交付一段"只有背景颜色"的视频。 */
class BlankCaptureError extends Error {}

/** 录制取帧方式:manual = captureStream(0) + requestFrame 逐帧推;auto = captureStream(fps) 自动采样。 */
type CaptureMode = 'manual' | 'auto';

/* 兼容录制用的音轨:把动画音效按「总时长」铺成一段 AudioBuffer,经 WebAudio 推到
 * MediaStreamDestination,再和画布视频轨合成一条流交给 MediaRecorder。
 * 用共享的 AudioContext(预览音频已经借用户手势解锁过),不新建、也不关闭它;
 * 任何一步失败都返回 null —— 视频照常录,只是没有音轨(调用方会写明)。 */
type RecorderAudio = { track: MediaStreamTrack; start: () => void; stop: () => void };

async function buildRecorderAudioTrack(audioUrl: string | null, durationSec: number): Promise<RecorderAudio | null> {
  if (!audioUrl || !(durationSec > 0)) return null;
  try {
    const info = await decodeAudio(audioUrl);
    if (!info || !info.channels.length) return null;
    const ctx = getAudioCtx();
    if (!ctx) return null;
    if (ctx.state !== 'running') {
      try { await ctx.resume(); } catch { /* 下面再判一次 */ }
    }
    // 上下文没跑起来时,音轨只会录到一片静音 —— 不如不要,并在提示里说明
    if (ctx.state !== 'running') return null;
    const chans = Math.min(info.channels.length, 2);
    const source = info.channels.slice(0, chans);
    const rate = ctx.sampleRate > 0 ? ctx.sampleRate : info.sampleRate;
    const pcm = info.sampleRate === rate
      ? source
      : (await resampleTo(source, info.sampleRate, rate)) || resampleLinear(source, info.sampleRate, rate);
    if (!pcm || !pcm.length) return null;
    const frames = Math.max(1, Math.round(durationSec * rate));
    const buffer = ctx.createBuffer(pcm.length, frames, rate);
    // 与预览 / MP4 / AVI 同一条音量规则(audioLevel() = 出厂 0.3 × 用户增益),
    // 录制出来才不会比其它导出更响
    const level = audioLevel();
    for (let c = 0; c < pcm.length; c++) {
      const dst = buffer.getChannelData(c);
      const src = pcm[c];
      const n = Math.min(src.length, frames);
      for (let i = 0; i < n; i++) dst[i] = Math.max(-1, Math.min(1, src[i] * level));
    }
    const dest = ctx.createMediaStreamDestination();
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(dest);
    const track = dest.stream.getAudioTracks()[0];
    if (!track) return null;
    let started = false;
    let stopped = false;
    return {
      track,
      start: () => {
        if (started) return;
        started = true;
        try { node.start(); } catch { /* ignore */ }
      },
      stop: () => {
        if (stopped) return;
        stopped = true;
        try { node.stop(); } catch { /* ignore */ }
        try { node.disconnect(); } catch { /* ignore */ }
        try { dest.disconnect(); } catch { /* ignore */ }
        try { track.stop(); } catch { /* ignore */ }
      },
    };
  } catch {
    return null;
  }
}

/* MediaRecorder 可接受的容器 / 编解码器候选,按「先保证有声音」排序。
 *
 * 关键点:本机已经确认没有 AAC 编码器时,绝不能再去试带 mp4a 的 MIME ——
 * 那正是「兼容录制回退也没有声音」的根源:有的 WebView 的 isTypeSupported 会答支持,
 * 真正 start() 时才失败,或者录完发现音轨被悄悄丢掉。这时优先 WebM + Opus
 * (Chromium 的 Opus 是软件实现,不依赖系统 AAC 组件)。
 * 带音轨时必须把音频编解码器写进 MIME:只写视频编解码器时,MediaRecorder 可能拒收带音轨的流。 */
function recorderMimeCandidates(hasAudio: boolean, preferOpus = false): string[] {
  try {
    const MR = (window as any).MediaRecorder;
    if (!MR || typeof MR.isTypeSupported !== 'function') return [];
    const aacMp4 = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1,mp4a.40.2',
    ];
    /* 显式带音频编解码器的 WebM 排在「裸容器」之前:
     * 后者可能只保证视频轨,部分 WebView 会悄悄把音轨丢掉 —— 有声音优先于容器偏好。 */
    const opusWebm = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=opus',
    ];
    let cands: string[];
    if (hasAudio) {
      /* preferOpus:本机没有 WebCodecs 音频编码器(无法确认 AAC 可用),或已经确认编不了 AAC。
       * 这时先试 WebM + Opus —— Chromium 的 Opus 是软件实现,不依赖系统媒体组件;
       * 带 mp4a 的 MP4 放在后面做「WebM 完全不被支持」时的兜底(iOS Safari 等)。 */
      cands = preferOpus
        ? [...opusWebm, ...aacMp4, 'video/webm', 'video/mp4']
        : [...aacMp4, ...opusWebm, 'video/mp4', 'video/webm'];
    } else {
      cands = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    }
    return cands.filter((m) => MR.isTypeSupported(m));
  } catch { return []; }
}
function pickRecorderMime(hasAudio: boolean, preferOpus = false): string | null {
  return recorderMimeCandidates(hasAudio, preferOpus)[0] ?? null;
}

/* 录完以后核对「音轨真的在文件里」。MediaRecorder 在个别 WebView 上会静默丢音频,
 * 只在 ondataavailable 里看有数据并不能证明有声音;WebM/MP4 的音轨信息都是明文 ASCII,
 * 在头部(WebM 的 Tracks)或尾部(MP4 的 moov)扫一下即可,不必把几十 MB 全读进内存。 */
async function recordedBlobHasAudio(blob: Blob, mime: string): Promise<boolean> {
  try {
    const readLatin1 = async (part: Blob) => new Uint8Array(await part.arrayBuffer());
    const hit = (bytes: Uint8Array, needles: string[]) => {
      const text = new TextDecoder('latin1').decode(bytes);
      return needles.some((n) => text.indexOf(n) !== -1);
    };
    if (!/webm/i.test(mime)) {
      const head = await readLatin1(blob.slice(0, Math.min(blob.size, 1024 * 1024)));
      if (hit(head, ['soun'])) return true;
      if (blob.size > 1024 * 1024) {
        const tail = await readLatin1(blob.slice(Math.max(0, blob.size - 4 * 1024 * 1024)));
        return hit(tail, ['soun']);
      }
      return false;
    }
    const head = await readLatin1(blob.slice(0, Math.min(blob.size, 512 * 1024)));
    return hit(head, ['A_OPUS', 'A_VORBIS', 'A_AAC', 'A_PCM']);
  } catch {
    /* 读不出来就不下结论:保持原来的 useAudio,避免把能播的成片误报成无声 */
    return true;
  }
}

/* ============================================================================
 * 录制产物的容器时长补写(安卓相册里"0 秒"的根因)
 * ----------------------------------------------------------------------------
 * MediaRecorder 是**流式**写 WebM 的:Segment > Info 里根本没有 Duration 元素。
 * 桌面播放器(ffmpeg/VLC/PotPlayer)会扫全文件自己推算时长,所以桌面看不出来;
 * 安卓的相册 / 系统播放器只读容器元数据 → 显示 0:00,部分机型还会拒绝播放或无法拖动。
 * 这正是 OPPO Reno6 / Redmi Note9 用户报的「导出的视频是 0 秒」——
 * 兼容导出只解决了"能不能出片",没解决"文件里有没有时长"。
 *
 * 这里在落盘前把时长写进容器,两条路:
 *   · WebM:在 Info 里补一个 Duration(0x4489, float64, 单位 = TimecodeScale ticks);
 *   · MP4 :把 mvhd / tkhd / mdhd 的 duration 从 0 改成真实时长(碎片化 MP4 常见 0)。
 * 任何结构不认识 / 长度改不动的情况都**原样返回**,绝不因为这一步让导出失败。
 * ========================================================================== */
/** 补时长的大小上限:再大就不再复制一份字节,手机内存比修复更值钱。 */
const RECORDER_FIX_MAX_BYTES = 64 * 1024 * 1024;

/** 一个已解析的 EBML 元素:记录它在原始字节里的四个边界,补时长时就地重建。 */
type EbmlNode = { id: number; value: number; idStart: number; sizeStart: number; dataStart: number; dataEnd: number; sizeLen: number; unknown: boolean };

/** 读一个 EBML 变长整数(EBML VINT)。isId=true 时按元素 ID 解析(不做掩码剥离)。 */
function ebmlReadVint(b: Uint8Array, p: number, isId: boolean): { len: number; value: number; unknown: boolean } | null {
  if (p < 0 || p >= b.length) return null;
  const first = b[p] as number;
  let len = 1;
  let mask = 0x80;
  while (len <= 8 && (first & mask) === 0) { mask >>= 1; len += 1; }
  if (len > 8) return null;
  let value = isId ? first : first & (mask - 1);
  for (let i = 1; i < len; i += 1) value = value * 256 + ((b[p + i] as number) || 0);
  // 长度字段全 1 表示"未知长度"(只有 Segment 这类流式容器会用)
  const unknown = !isId && value === Math.pow(2, len * 7) - 1;
  return { len, value, unknown };
}

/** 把长度编码成 EBML VINT(取最短表示)。 */
function ebmlWriteSize(value: number): Uint8Array<ArrayBuffer> {
  for (let len = 1; len <= 8; len += 1) {
    if (value < Math.pow(2, len * 7) - 1) {
      const out = new Uint8Array(len);
      let v = value;
      for (let i = len - 1; i >= 0; i -= 1) { out[i] = v % 256; v = Math.floor(v / 256); }
      out[0] = (out[0] as number) | (1 << (8 - len));
      return out;
    }
  }
  throw new Error('EBML 长度超出 8 字节');
}

/** 顺序列出 [start,end) 区间内的所有 EBML 元素(只到第一层)。 */
function ebmlChildren(b: Uint8Array, start: number, end: number): EbmlNode[] {
  const out: EbmlNode[] = [];
  let p = start;
  while (p + 2 <= end) {
    const id = ebmlReadVint(b, p, true);
    if (!id) break;
    const sz = ebmlReadVint(b, p + id.len, false);
    if (!sz) break;
    const dataStart = p + id.len + sz.len;
    const dataEnd = sz.unknown ? end : Math.min(end, dataStart + sz.value);
    out.push({ id: id.value, value: sz.unknown ? 0 : sz.value, idStart: p, sizeStart: p + id.len, dataStart, dataEnd, sizeLen: sz.len, unknown: sz.unknown });
    if (sz.unknown) break; // 未知长度的元素后面没法顺序解析(只可能出现在 Segment)
    p = dataEnd;
  }
  return out;
}

/** 拼接若干 Uint8Array。 */
function concatBytes(parts: Uint8Array<ArrayBuffer>[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

/** 给 WebM 补 Segment > Info > Duration。结构不认识(或含 Cues)时返回 null。 */
function patchWebmDuration(src: Uint8Array<ArrayBuffer>, durationMs: number): Uint8Array<ArrayBuffer> | null {
  if (src.length < 32) return null;
  if (src[0] !== 0x1a || src[1] !== 0x45 || src[2] !== 0xdf || src[3] !== 0xa3) return null;
  const top = ebmlChildren(src, 0, src.length);
  const seg = top.find((n) => n.id === 0x18538067);
  if (!seg) return null;
  const kids = ebmlChildren(src, seg.dataStart, seg.dataEnd);
  const info = kids.find((n) => n.id === 0x1549a966);
  if (!info) return null;
  /* Cues 里存的是各 Cluster 的**文件偏移**:Info 一变长,后面的偏移就全错。
   * MediaRecorder 从不写 Cues,真遇到了宁可放弃补时长,也不要把可跳转的文件改坏。 */
  if (kids.some((n) => n.id === 0x1c53bb6b)) return null;
  const infoKids = ebmlChildren(src, info.dataStart, info.dataEnd);
  // TimecodeScale 默认 1e6ns(1ms);Duration 的单位就是它
  const tscNode = infoKids.find((n) => n.id === 0x2ad7b1);
  let timecodeScale = 1_000_000;
  if (tscNode) {
    let v = 0;
    for (let i = tscNode.dataStart; i < tscNode.dataEnd; i += 1) v = v * 256 + ((src[i] as number) || 0);
    if (v > 0) timecodeScale = v;
  }
  const ticks = (durationMs * 1e6) / timecodeScale;
  // Duration 元素:ID 44 89 + 长度 88(=8 字节)+ float64(BE)
  const dur = new Uint8Array(11);
  dur[0] = 0x44; dur[1] = 0x89; dur[2] = 0x88;
  new DataView(dur.buffer).setFloat64(3, ticks, false);
  /* 原内容里若已有 Duration 先剔掉(重复写会让解析器按第一个取,可能还是错的),
   * 其余字节原样保留 —— 包括 TimecodeScale / MuxingApp 等。 */
  const keep: Uint8Array<ArrayBuffer>[] = [];
  let cursor = info.dataStart;
  for (const k of infoKids) {
    if (k.id !== 0x4489) continue;
    if (k.idStart > cursor) keep.push(src.subarray(cursor, k.idStart) as Uint8Array<ArrayBuffer>);
    cursor = Math.max(cursor, k.dataEnd);
  }
  keep.push(src.subarray(cursor, info.dataEnd) as Uint8Array<ArrayBuffer>);
  let contentLen = dur.length;
  for (const p of keep) contentLen += p.length;
  const newSize = ebmlWriteSize(contentLen);
  const parts: Uint8Array<ArrayBuffer>[] = [
    src.subarray(0, info.idStart) as Uint8Array<ArrayBuffer>,             // Segment 头 + 之前的所有内容
    src.subarray(info.idStart, info.sizeStart) as Uint8Array<ArrayBuffer>, // Info 的元素 ID
    newSize,
    ...keep,
    dur,
    src.subarray(info.dataEnd) as Uint8Array<ArrayBuffer>,                // Info 之后的全部内容
  ];
  let out = concatBytes(parts);
  /* Segment 若是"已知长度"(非流式写法),长度字段也要跟着改。MediaRecorder 一般写未知长度,
   * 这里仍然处理:长度字段字节数不变才能原地改,否则放弃。 */
  if (!seg.unknown) {
    const delta = out.length - src.length;
    const newSegSize = ebmlWriteSize(seg.value + delta);
    if (newSegSize.length !== seg.sizeLen) return null;
    out = concatBytes([
      out.subarray(0, seg.sizeStart) as Uint8Array<ArrayBuffer>,
      newSegSize,
      out.subarray(seg.sizeStart + seg.sizeLen) as Uint8Array<ArrayBuffer>,
    ]);
  }
  return out;
}

/** 顶层 / 内层 MP4 盒子遍历。 */
function mp4Boxes(src: Uint8Array, start: number, end: number): { type: string; at: number; size: number }[] {
  const out: { type: string; at: number; size: number }[] = [];
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
  let p = start;
  while (p + 8 <= end) {
    let size = dv.getUint32(p);
    const type = String.fromCharCode(src[p + 4] as number, src[p + 5] as number, src[p + 6] as number, src[p + 7] as number);
    let head = 8;
    if (size === 1) { size = Number(dv.getBigUint64(p + 8)); head = 16; }
    else if (size === 0) { size = end - p; }
    if (size < head || p + size > end) break;
    out.push({ type, at: p, size });
    p += size;
  }
  return out;
}

/** 给 MP4(含碎片化 MP4)补 mvhd / tkhd / mdhd 的时长。只在原值为 0 时改写。 */
function patchMp4Duration(src: Uint8Array<ArrayBuffer>, durationMs: number): Uint8Array<ArrayBuffer> | null {
  if (src.length < 64) return null;
  const top = mp4Boxes(src, 0, src.length);
  const moov = top.find((b) => b.type === 'moov');
  if (!moov) return null;
  const out = src.slice();
  const dv = new DataView(out.buffer);
  let patched = 0;
  const ticksOf = (ms: number, scale: number) => Math.round((ms * scale) / 1000);
  const kids = mp4Boxes(src, moov.at + 8, moov.at + moov.size);
  const mvhd = kids.find((b) => b.type === 'mvhd');
  let movieTimescale = 1000;
  if (mvhd) {
    const version = out[mvhd.at + 8] as number;
    if (version === 0) {
      movieTimescale = dv.getUint32(mvhd.at + 20) || 1000;
      if (dv.getUint32(mvhd.at + 24) === 0) { dv.setUint32(mvhd.at + 24, ticksOf(durationMs, movieTimescale)); patched += 1; }
    } else {
      movieTimescale = dv.getUint32(mvhd.at + 28) || 1000;
      if (dv.getBigUint64(mvhd.at + 32) === 0n) { dv.setBigUint64(mvhd.at + 32, BigInt(ticksOf(durationMs, movieTimescale))); patched += 1; }
    }
  }
  for (const trak of kids.filter((b) => b.type === 'trak')) {
    for (const sub of mp4Boxes(src, trak.at + 8, trak.at + trak.size)) {
      // tkhd 的时长单位是"电影时间刻度",mdhd 用自己盒子里的时间刻度
      if (sub.type === 'tkhd') {
        const version = out[sub.at + 8] as number;
        if (version === 0) {
          if (dv.getUint32(sub.at + 28) === 0) { dv.setUint32(sub.at + 28, ticksOf(durationMs, movieTimescale)); patched += 1; }
        } else if (dv.getBigUint64(sub.at + 36) === 0n) {
          dv.setBigUint64(sub.at + 36, BigInt(ticksOf(durationMs, movieTimescale))); patched += 1;
        }
      } else if (sub.type === 'mdia') {
        for (const mdiaKid of mp4Boxes(src, sub.at + 8, sub.at + sub.size)) {
          if (mdiaKid.type !== 'mdhd') continue;
          const version = out[mdiaKid.at + 8] as number;
          if (version === 0) {
            const scale = dv.getUint32(mdiaKid.at + 20) || movieTimescale;
            if (dv.getUint32(mdiaKid.at + 24) === 0) { dv.setUint32(mdiaKid.at + 24, ticksOf(durationMs, scale)); patched += 1; }
          } else {
            const scale = dv.getUint32(mdiaKid.at + 28) || movieTimescale;
            if (dv.getBigUint64(mdiaKid.at + 32) === 0n) { dv.setBigUint64(mdiaKid.at + 32, BigInt(ticksOf(durationMs, scale))); patched += 1; }
          }
        }
      }
    }
  }
  return patched > 0 ? out : null;
}

/** 用 <video> 读一遍容器时长:Infinity / NaN 都是"播放器算不出时长",与安卓相册看到 0:00 等价。 */
async function probeContainerDuration(blob: Blob): Promise<number | null> {
  let url = '';
  try { url = URL.createObjectURL(blob); } catch { return null; }
  return new Promise<number | null>((resolve) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    let done = false;
    const finish = (val: number | null) => {
      if (done) return;
      done = true;
      try { v.removeAttribute('src'); v.load(); } catch { /* ignore */ }
      try { URL.revokeObjectURL(url); } catch { /* ignore */ }
      resolve(val);
    };
    const timer = window.setTimeout(() => finish(null), 4000);
    v.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const d = v.duration;
      finish(Number.isFinite(d) && d > 0 ? d : null);
    };
    v.onerror = () => { window.clearTimeout(timer); finish(null); };
    v.src = url;
  });
}

/** 读容器里视频轨的真实像素尺寸:录制产物被编码器缩放/裁切时,这是第一手证据。
 *  WebM 走 Tracks > TrackEntry > Video > PixelWidth/Height;MP4 读 tkhd 末尾两个 32 位定点数。 */
function readContainerVideoSize(bytes: Uint8Array): { w: number; h: number } | null {
  try {
    if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
      const top = ebmlChildren(bytes, 0, bytes.length);
      const seg = top.find((n) => n.id === 0x18538067);
      if (!seg) return null;
      const tracks = ebmlChildren(bytes, seg.dataStart, seg.dataEnd).find((n) => n.id === 0x1654ae6b);
      if (!tracks) return null;
      for (const entry of ebmlChildren(bytes, tracks.dataStart, tracks.dataEnd)) {
        if (entry.id !== 0xae) continue;
        const video = ebmlChildren(bytes, entry.dataStart, entry.dataEnd).find((n) => n.id === 0xe0);
        if (!video) continue;
        let w = 0, h = 0;
        for (const k of ebmlChildren(bytes, video.dataStart, video.dataEnd)) {
          let v = 0;
          for (let i = k.dataStart; i < k.dataEnd; i += 1) v = v * 256 + ((bytes[i] as number) || 0);
          if (k.id === 0xb0) w = v;
          if (k.id === 0xba) h = v;
        }
        if (w > 0 && h > 0) return { w, h };
      }
      return null;
    }
    // MP4:tkhd 的最后两个 32 位字段就是 width / height(16.16 定点)
    const boxes = mp4Boxes(bytes, 0, bytes.length);
    const moov = boxes.find((b) => b.type === 'moov');
    if (!moov) return null;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (const trak of mp4Boxes(bytes, moov.at + 8, moov.at + moov.size)) {
      if (trak.type !== 'trak') continue;
      const tkhd = mp4Boxes(bytes, trak.at + 8, trak.at + trak.size).find((b) => b.type === 'tkhd');
      if (!tkhd) continue;
      const w = dv.getUint32(tkhd.at + tkhd.size - 8) / 65536;
      const h = dv.getUint32(tkhd.at + tkhd.size - 4) / 65536;
      if (w > 0 && h > 0) return { w: Math.round(w), h: Math.round(h) };
    }
    return null;
  } catch { return null; }
}

/** 落盘前修一次容器时长;返回修好的 blob 与一句可写进日志的说明。 */
async function fixRecordedContainer(blob: Blob, mime: string, durationMs: number, srcW = 0, srcH = 0): Promise<{ blob: Blob; note: string }> {
  if (!(durationMs > 0) || !blob.size) return { blob, note: '' };
  if (blob.size > RECORDER_FIX_MAX_BYTES) return { blob, note: '文件超过 ' + fmtSize(RECORDER_FIX_MAX_BYTES) + ',跳过时长补写' };
  try {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const isWebm = bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
    /* 先量一遍成片画面尺寸:编码器把画布缩了/裁了的话,画面里的字与图形都会被重新缩放
     * (用户描述往往是"字看着比预览大"),但形状比例未必明显,所以这里明确记一行。 */
    const vs = readContainerVideoSize(bytes);
    if (vs && srcW > 0 && srcH > 0) {
      const srcRatio = srcW / srcH, outRatio = vs.w / vs.h;
      const sameShape = Math.abs(outRatio - srcRatio) / srcRatio < 0.02;
      renderLogAppend('REC', '成片画面 ' + vs.w + '×' + vs.h + '(合成 ' + srcW + '×' + srcH
        + ' · 比例 ' + outRatio.toFixed(3) + ' / ' + srcRatio.toFixed(3) + ')', sameShape ? 'dim' : 'warn');
    }
    const fixed = isWebm ? patchWebmDuration(bytes, durationMs) : patchMp4Duration(bytes, durationMs);
    if (!fixed) return { blob, note: '容器时长补写未生效(结构不认识)' };
    return {
      blob: new Blob([fixed], { type: blob.type || mime }),
      note: (isWebm ? 'WebM' : 'MP4') + ' 已写入时长 ' + (durationMs / 1000).toFixed(2) + 's',
    };
  } catch (e) {
    return { blob, note: '容器时长补写失败:' + ((e as Error)?.message || String(e)) };
  }
}

async function exportVideoRecorder(canvas: HTMLCanvasElement, renderFrame: (n: number) => void | Promise<void>, totalFrames: number, fr: number, onProgress: (p: number, detail?: string) => void, animFrameOf: (i: number) => number, captureTarget?: { width: number; height: number }, captureMode: CaptureMode = 'manual'): Promise<{ mime: string; hasAudio: boolean; slowNote?: string; outputFps?: number }> {
  /* 录制分辨率:手机上直接录 4K 宽的合成画布既吃内存,也常被硬编码器拒掉 / 录成坏文件
   * (位置暴露动画的合成是 3840×1080)。调用方在移动端会传一个 1080p 级的目标尺寸;
   * 桌面端不传,和以前逐字节一致。 */
  let recCanvas: HTMLCanvasElement = canvas;
  let recCtx: CanvasRenderingContext2D | null = null;
  if (captureTarget && (captureTarget.width !== canvas.width || captureTarget.height !== canvas.height)) {
    const scaled = document.createElement('canvas');
    scaled.width = captureTarget.width;
    scaled.height = captureTarget.height;
    const sctx = scaled.getContext('2d');
    if (sctx) { recCanvas = scaled; recCtx = sctx; }
  }
  const capture = (recCanvas as any).captureStream;
  const durationSec = totalFrames / fr;
  /* 音轨先建好:它的长度按视频总时长定,与后面录制的墙钟时长对齐。
   * 建不出来(没有音效、解码失败、音频上下文没解锁)就按无声录制走。 */
  const audio = await buildRecorderAudioTrack(findAudioAsset(), durationSec);
  let useAudio = !!audio;
  /* 走到兼容录制说明视频编码器已经不可用,但音轨还在:挑容器之前先确认 AAC 能不能编。
   * 为什么必须单独探一次:这条路径以前从没碰过音频能力,若本机没有 AAC,它会先挑
   * MP4 + mp4a(看起来支持、start 时才失败或悄悄丢音轨),用户拿到的就是无声视频。
   * 探测很便宜(限时,失败即按不支持处理),确认编不了就优先 WebM + Opus。 */
  if (useAudio && !aacEncoderUnavailable && WebAudioEncoder && WebAudioData) {
    const aac = await resolveAacConfig(2);
    if (!aac) renderLogAppend('AUDIO', '兼容录制:本机没有 AAC · 优先 WebM + Opus 音轨', 'warn');
  }
  /* 没有 WebCodecs 音频编码器时无法确认 AAC 可用,兼容录制优先 WebM + Opus;
   * 已经确认编不了 AAC 时同理。两者都不成立才按 MP4 + AAC 优先(iOS Safari 等)。
   * 另:本机已确认没有 AAC 时不允许再挑带 mp4a 的 MIME(见 recorderMimeCandidates)。 */
  const preferOpusRecorder = !WebAudioEncoder || aacEncoderUnavailable;
  let mime = pickRecorderMime(useAudio, preferOpusRecorder);
  if (!mime && useAudio) {
    // 带音轨的 MIME 一个都不支持:退回无声录制,别让整个导出失败
    useAudio = false;
    audio?.stop();
    mime = pickRecorderMime(false);
  }
  if (!mime || typeof capture !== 'function') {
    throw new Error('本机既没有可用的 H.264 编码器,也不支持画布录制(' + encodeSupportSummary()
      + ')。请改用电脑上的 Chrome / Edge 导出,或在该浏览器里勾选「透明背景」导出 AVI。');
  }
  /* 取帧方式:callsite 指定(mobile 默认 auto,桌面默认 manual),这里再兜一层能力检查。
   * captureStream(0) = 关闭自动采样、只认 requestFrame():这在部分安卓 WebView 上**形同无效**,
   * 整段录制只留下开始那一刻的背景(用户实测:23 秒、全程 1 种颜色)。所以:
   *   · auto  —— captureStream(fps) 自动采样,画面一变就被采,不依赖 requestFrame;
   *   · manual —— captureStream(0) + requestFrame,帧间绝不会掺入中间态(桌面默认,行为不变);
   * 指定 manual 但本机没有 requestFrame 时自动降级成 auto,并如实写进日志。 */
  const trackHasRequestFrame = (stream0: MediaStream): boolean => {
    const t: any = stream0.getVideoTracks()[0];
    return !!t && typeof t.requestFrame === 'function';
  };
  /* ---------- 自适应降帧 ----------
   * 录制走的是墙钟:每帧渲染只要超过 1/fps,成片就会被等比例拉长(3.95s 的动画可能变成 6.35s),
   * 而且帧间距变得不均匀 —— 看起来就是"卡"。渲染速度是硬件+内核决定的,改不了;
   * 但可以**按跟得上的帧率输出**:先空跑两帧量出每帧成本,再决定每输出一帧要跨过几个动画帧。
   * 这样成片时长回到动画真实时长,帧间距也均匀(只是帧率降到 30/20/15),比"拉长 + 卡顿"好得多。
   * 上限 4 倍(15fps):再低就不如直接告诉用户换机器导出了。 */
  const __probeCost = await (async () => {
    try {
      const t = performance.now();
      await renderFrame(animFrameOf(0));
      const mid = Math.max(1, Math.floor(totalFrames / 2));
      await renderFrame(animFrameOf(mid));
      return (performance.now() - t) / 2;
    } catch { return 0; }
  })();
  const __frameBudgetMs = 1000 / fr;
  /* 上限 8(约 7.5fps):机器再慢也要保证**时长正确**,宁可帧率低也不要出一段被拉长的慢放。
   * 渲染成本真的高到这个程度时,完成提示会明确建议改用 AVI(离线编码)或在电脑导出。 */
  const outputStep = __probeCost > __frameBudgetMs * 1.15
    ? Math.max(1, Math.min(8, Math.round(__probeCost / __frameBudgetMs)))
    : 1;
  const outputFrames = Math.max(1, Math.ceil(totalFrames / outputStep));
  if (outputStep > 1) {
    renderLogAppend('REC', '自适应降帧 · 每帧约 ' + Math.round(__probeCost) + 'ms(预算 ' + Math.round(__frameBudgetMs)
      + 'ms)→ 按 ' + Math.round(fr / outputStep) + 'fps 输出 ' + outputFrames + ' 帧(时长保持 '
      + durationSec.toFixed(2) + 's)', 'warn');
  }
  let mode: CaptureMode = captureMode;
  let stream: MediaStream = capture.call(recCanvas, mode === 'auto' ? Math.max(1, Math.round(fr / outputStep)) : 0) as MediaStream;
  let hasRequestFrame = trackHasRequestFrame(stream);
  if (mode === 'manual' && !hasRequestFrame) {
    try { stream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
    mode = 'auto';
    stream = capture.call(recCanvas, Math.max(1, Math.round(fr / outputStep))) as MediaStream;
    hasRequestFrame = trackHasRequestFrame(stream);
    renderLogAppend('REC', '本机画布不支持 requestFrame · 改用自动采样(' + Math.max(1, Math.round(fr)) + 'fps)', 'warn');
  }
  renderLogAppend('REC', '取帧方式 · ' + (mode === 'auto'
    ? '自动采样 ' + Math.max(1, Math.round(fr)) + 'fps'
    : '逐帧 requestFrame'), 'dim');
  if (recCtx) {
    renderLogAppend('SCALE', '合成画布 ' + canvas.width + '×' + canvas.height + ' → 录制 ' + recCanvas.width + '×' + recCanvas.height, 'dim');
  }
  const track: any = stream.getVideoTracks()[0];
  if (!track) throw new Error('画布录制失败:没有取到视频轨');

  let rec: MediaRecorder | null = null;
  let recFailure = '';
  const chunks: BlobPart[] = [];
  let resolveStopped: (() => void) | null = null;
  const stopped = new Promise<void>((resolve) => { resolveStopped = resolve; });
  const startRec = (withAudio: boolean, mimeType: string): MediaRecorder => {
    const combined = withAudio && audio ? new MediaStream([track, audio.track]) : stream;
    const r = new MediaRecorder(combined, {
      mimeType,
      videoBitsPerSecond: 20_000_000,
      ...(withAudio ? { audioBitsPerSecond: 128_000 } : {}),
    });
    r.ondataavailable = (ev: BlobEvent) => { if (ev.data && ev.data.size) chunks.push(ev.data); };
    r.onstop = () => resolveStopped?.();
    /* 有的内核会在录制中途报错(系统掐掉录制 / 编码器不可用):记下来,
     * 收尾时如实写进日志,而不是只留下一个「成功但没有声音」的文件。 */
    r.onerror = (ev: any) => { recFailure = (ev && ev.error && ev.error.message) || '未知录制错误'; };
    // timeslice:每秒切一块,长录制不会把所有数据都押在最后一次 ondataavailable 上
    r.start(1000);
    return r;
  };

  onProgress(0, '正在兼容录制' + (useAudio ? '(含音轨)' : '') + ',按真实速度,约 ' + Math.ceil(durationSec) + ' 秒…');
  /* 带音轨的候选逐个试:isTypeSupported 只是"看起来支持",真正能 start 的才算数。
   * 尤其是本机没有 AAC 时,第一个带 mp4a 的候选很可能就是在这里失败 —— 换 WebM + Opus 继续。 */
  let startError: any = null;
  if (useAudio) {
    for (const cand of recorderMimeCandidates(true, preferOpusRecorder)) {
      try {
        chunks.length = 0;
        rec = startRec(true, cand);
        mime = cand;
        break;
      } catch (e) {
        startError = e;
        renderLogAppend('REC', '带音轨启动失败 · ' + cand + ' · 试下一个', 'warn');
        rec = null;
      }
    }
    if (!rec) {
      useAudio = false;
      try { audio?.stop(); } catch { /* ignore */ }
      renderLogAppend('REC', '带音轨的 MIME 都启动失败 · 退回无声录制', 'warn');
    }
  }
  if (!rec) {
    for (const cand of recorderMimeCandidates(false)) {
      try {
        chunks.length = 0;
        rec = startRec(false, cand);
        mime = cand;
        break;
      } catch (e) {
        startError = e;
        rec = null;
      }
    }
  }
  if (!rec) {
    try { track.stop(); } catch { /* ignore */ }
    throw new Error('无法开始画布录制(MediaRecorder.start 失败):' + ((startError as Error)?.message || startError || '未知原因'));
  }
  /* 文件名在这里就定下来:录制要按真实时间走(约等于动画时长),等到下载那一刻再取名
   * 会让文件名里的时间戳比实际导出开始晚一大截。扩展名按最终选中的 MIME 定。 */
  markExportFilename(/mp4/i.test(mime) ? 'mp4' : 'webm');
  renderLogAppend('REC', '兼容录制 · ' + mime + (useAudio ? ' · 含音轨' : ' · 无音轨')
    + ' · 按真实时间 ' + Math.ceil(durationSec) + 's', 'info');
  /* 输出帧间隔:降帧后每输出一帧要跨过 outputStep 个动画帧,时间也按同样比例拉长。 */
  const frameMs = (1000 / fr) * outputStep;
  /* 静止画面自检用的低分辨率画布 + 计数器(见循环里的注释)。 */
  const probeCanvas = document.createElement('canvas');
  probeCanvas.width = 160; probeCanvas.height = 90;
  const probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
  const frameSignatures = new Set<number>();
  let sampledFrames = 0;
  const t0 = performance.now();
  try {
    for (let i = 0; i < outputFrames; i++) {
      if (exportCancelRequested) throw new ExportCancelledError('导出已取消');
      // 降帧后每输出一帧跨过 outputStep 个动画帧:帧率降了,但时长与时间轴保持正确
      const animFrame = animFrameOf(i * outputStep);
      await ensureSeqDecoded(Math.round(animFrame));
      await renderFrame(animFrame);
      // 缩到录制尺寸(桌面/未超限时 recCtx 为空,这一步不存在)
      if (recCtx) recCtx.drawImage(canvas, 0, 0, recCanvas.width, recCanvas.height);
      /* 音轨在这一刻才起播:录制器的时间轴从 rec.start() 开始,而第一帧要等渲染完才推,
       * 若一开始就放音频,成片里声音会比画面早一段(带光栅化的动画首帧可达几百毫秒)。
       * 先起音源、再推首帧,两条轨的起点基本对齐。 */
      if (i === 0 && useAudio) audio?.start();
      /* 静止画面自检:每 8 帧把合成画布缩到 160×90 取一个指纹。
       * 整段只有 1~2 个指纹 = 录制器根本没拿到变化(用户实测的 23 秒纯色视频)。
       * 代价只有每次几百微秒,手机上也不心疼;它换来的是「不静默交付一个废片」。 */
      if (i % 8 === 0 && probeCtx) {
        probeCtx.clearRect(0, 0, 160, 90);
        probeCtx.drawImage(canvas, 0, 0, 160, 90);
        const pd = probeCtx.getImageData(0, 0, 160, 90).data;
        let ph = 2166136261 >>> 0;
        for (let k = 0; k < pd.length; k += 4) {
          ph ^= pd[k]; ph = Math.imul(ph, 16777619) >>> 0;
          ph ^= pd[k + 1]; ph = Math.imul(ph, 16777619) >>> 0;
          ph ^= pd[k + 2]; ph = Math.imul(ph, 16777619) >>> 0;
        }
        if (frameSignatures.size < 64) frameSignatures.add(ph);
        sampledFrames += 1;
      }
      // 推帧:requestFrame 不可用时(Microsoft 系旧实现)只能靠 captureStream 的自动采样,
      // 此时录制时间轴仍由下面的等时逻辑对齐
      if (mode === 'manual' && hasRequestFrame) track.requestFrame();
      /* 录制器的时间轴是「墙钟」:推帧必须按 1/fr 秒的节奏走,推太快会把 10 秒的动画录成几秒。
       * 渲染本身比 16ms 慢时(手机上常见)不做补偿 —— 那只会让录制时间更长,不影响画面正确性。 */
      const wait = t0 + (i + 1) * frameMs - performance.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      // 前两帧也回报一次:第一帧之前可能有一段"什么都没发生"的空窗,先给出反馈
      if (i < 2 || i % 12 === 0) onProgress(Math.round((i / outputFrames) * 100), '正在兼容录制帧 ' + (i + 1) + ' / ' + outputFrames);
    }
  } finally {
    try { if (rec && rec.state !== 'inactive') rec.stop(); } catch { /* ignore */ }
    track.stop();
    if (useAudio) audio?.stop();
  }
  const __recElapsedSec = (performance.now() - t0) / 1000;
  renderLogAppend('REC', '推帧完成 · ' + outputFrames + ' 帧 · ' + __recElapsedSec.toFixed(1) + 's'
    + '(动画 ' + durationSec.toFixed(2) + 's' + (outputStep > 1 ? ' · 降帧 ' + (fr / outputStep) + 'fps' : '') + ')', 'dim');
  /* 录制按墙钟走:渲染每帧超过 1/fps 时,成片会被等比例拉长(3.95 秒的动画可能变成 58 秒),
   * 看起来就是「很卡」。这里如实写进日志与完成提示,否则用户只看到一段莫名其妙的长片。 */
  let slowNote: string | undefined;
  /* 渲染成本远超预算(降帧也压不住)时:如实说明 + 给出更好的出路。
   * 这不是编码问题,是这台机器的渲染速度上限;AVI(MJPEG)走离线编码,时长与流畅度都不受它影响。 */
  if (__probeCost > __frameBudgetMs * 8) {
    slowNote = (slowNote ? slowNote + ' · ' : ' · ') + '本机渲染每帧约 ' + Math.round(__probeCost)
      + 'ms,MP4 只能实时录制,因此帧率约 ' + Math.round(fr / outputStep)
      + 'fps;想要更流畅可改选 AVI(MJPEG 离线编码,时长不受渲染速度影响)或在电脑上导出 MP4';
  }
  if (__recElapsedSec > durationSec * 1.3 + 0.3) {
    const perFrame = Math.round((__recElapsedSec * 1000) / Math.max(1, outputFrames));
    slowNote = (slowNote ? slowNote + ' · ' : ' · ') + '本机渲染每帧约 ' + perFrame + 'ms(高于 16.7ms),成片被拉长到 '
      + __recElapsedSec.toFixed(1) + 's,看起来会比预览卡';
    renderLogAppend('REC', '渲染跟不上 60fps:每帧约 ' + perFrame + 'ms · 成片 ' + __recElapsedSec.toFixed(1)
      + 's(动画本身 ' + durationSec.toFixed(2) + 's)· 这是渲染速度限制,不是丢帧', 'warn');
  }
  /* 录制器的 onstop 在个别内核上不会回调(录制被系统静默掐断时):
   * 不设上限就会永远停在这一步,所以超时后如实报错,并给出可用的替代路径。 */
  const stoppedOk = await raceTimeout(stopped, RECORDER_STOP_TIMEOUT_MS);
  if (stoppedOk === TIMED_OUT) {
    throw new Error('兼容录制结束时浏览器没有回调(MediaRecorder.stop 超时):本机录制能力不稳定,'
      + '请改用电脑上的 Chrome / Edge 导出,或勾选「透明背景」导出 AVI。');
  }
  if (recFailure) renderLogAppend('REC', '录制器报告错误 · ' + recFailure, 'warn');
  /* ★ 静止画面判定:采样点里只有 1~2 个不同画面,说明录进去的是一张静止图。
   * 这时**绝不能**继续落盘——用户会拿到一段 20 多秒的纯色视频却显示"导出成功"。
   * 抛专用错误,由调用方换另一种取帧方式重录;两种都不行才给出可读失败原因。 */
  renderLogAppend('REC', '画面自检 · 采样 ' + sampledFrames + ' 帧 / 不同画面 ' + frameSignatures.size + ' 个', 'dim');
  if (totalFrames >= 20 && sampledFrames >= 3 && frameSignatures.size <= 2) {
    throw new BlankCaptureError('兼容录制只拿到了静止画面(采样 ' + sampledFrames + ' 帧,只有 '
      + frameSignatures.size + ' 个不同画面)。取帧方式:' + mode + '。');
  }
  if (sampledFrames >= 8 && frameSignatures.size / sampledFrames < 0.1) {
    renderLogAppend('REC', '画面变化很少(' + frameSignatures.size + '/' + sampledFrames
      + ')· 动画本身静止段较长时正常,否则可能是本机渲染跟不上', 'warn');
  }
  const isMp4 = mime.indexOf('mp4') !== -1;
  let blob = new Blob(chunks, { type: isMp4 ? 'video/mp4' : 'video/webm' });
  if (!blob.size) throw new Error('兼容录制没有产生任何数据(浏览器可能禁用了画布录制)');
  /* 录制时长(毫秒):MediaRecorder 的时间轴是**墙钟**,所以按实际耗时算,
   * 而不是按 totalFrames/fr —— 手机上渲染比 1/fr 慢时,成片本来就比理论时长长。 */
  const recDurationMs = Math.max(1, performance.now() - t0 + 1000 / fr);
  /* 补时长之前先用 <video> 读一次:这一步是给日志留"补写前是什么样"的证据。
   * 安卓相册之所以显示 0:00,就是因为播放器在这里读到 Infinity / 0。 */
  const beforeSec = await probeContainerDuration(blob);
  const fixed = await fixRecordedContainer(blob, mime, recDurationMs, recCanvas.width, recCanvas.height);
  const afterSec = await probeContainerDuration(fixed.blob);
  if (fixed.blob !== blob) blob = fixed.blob;
  renderLogAppend('REC', '容器时长 · 补写前 ' + (beforeSec == null ? '未知/0:00' : beforeSec.toFixed(2) + 's')
    + ' → 补写后 ' + (afterSec == null ? '仍未知' : afterSec.toFixed(2) + 's')
    + (fixed.note ? ' · ' + fixed.note : ''), afterSec == null ? 'warn' : 'info');
  /* 录完再核对一次音轨:有的 WebView 明明用带音轨的流启动成功,产出的文件里却只有视频轨。
   * 这里如实回报 hasAudio,完成提示才不会写着「含音轨」而用户听不到声音。 */
  const hasAudio = useAudio ? await recordedBlobHasAudio(blob, mime) : false;
  if (useAudio && !hasAudio) {
    renderLogAppend('REC', '录制结果里没有音轨 · 本机录制器丢弃了音频', 'warn');
  }
  renderLogAppend('REC', '录制数据 ' + fmtSize(blob.size) + (hasAudio ? ' · 含音轨' : ''), 'dim');
  onProgress(100, '录制完成,正在保存…');
  renderLogAppend('SAVE', '开始保存 · ' + fmtSize(blob.size), 'dim');
  downloadBlob(blob, 'animation.' + (isMp4 ? 'mp4' : 'webm'));
  return { mime, hasAudio, slowNote, outputFps: Math.round(fr / outputStep) };
}

/* 导出实例的「每帧状态同步」:导出直接调 renderer.renderFrame() 逐帧渲染,
 * 绕过了 lottie 自己的 AnimationItem.renderFrame(),而后者每帧还会做两件事:
 *   ① expressionsPlugin.resetFrame():清空表达式插件逐帧状态(_lottieGlobal)。
 *      预览(goToAndStop/play)必经此步,导出此前完全跳过 —— 含 AE 表达式的动画
 *      因此在导出与预览之间产生差异(表达式里用 _lottieGlobal 暂存/累加的写法尤其明显);
 *   ② currentFrame / currentRawFrame 同步:任何读取 anim.currentFrame 的代码
 *      (元素、表达式、序列帧兜底)都能取到当前导出帧,而不是停在 0。
 * 这里在每次 renderer.renderFrame(n, true) 之前补齐,使导出与预览走同一条帧管线。 */
function syncAnimFrameForExport(item: AnimationItem | null, frame: number) {
  if (!item) return;
  const anyItem = item as any;
  try {
    const plugin = anyItem.expressionsPlugin;
    if (plugin && typeof plugin.resetFrame === 'function') plugin.resetFrame();
  } catch { /* 表达式插件缺位时忽略 */ }
  const first = typeof anyItem.firstFrame === 'number' && isFinite(anyItem.firstFrame) ? anyItem.firstFrame : 0;
  anyItem.currentRawFrame = frame - first;
  anyItem.currentFrame = frame - first;
}

/* 导出专用 Canvas 渲染器 patch:文字兜底 + 修复 getElementById 扫描未构建元素报错 */
function patchExportCanvasRenderer(renderer: any) {
  patchCanvasRendererTree(renderer, true);
  // 覆盖 getElementById:lottie 原实现直接读 this.elements[i].data,而元素数组在 buildItem 之前
  // 存在空槽位 → 读 .data 抛 TypeError。导出是「按帧直渲」,元素未必都构建过,所以补上空值保护。
  renderer.getElementById = function (id: number) {
    const els = this.elements || [];
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      if (el && el.data && el.data.ind === id) return el;
    }
    return null;
  };
}

/* ---------- 兼容导出:用 SVG 渲染器逐帧光栅化 ----------
 * 背景:lottie-web 的 canvas 渲染器用「整画布缓冲 + source-in/destination-over」实现轨道遮罩。
 * 当一份遮罩源被多个图层共用时(核电站功率动画:10 个 tt 层共用 2 个遮罩源,其中还夹着文字层),
 * 这套合成会逐层把内容乘暗甚至抹掉(实测同帧:亮红 (216,47,40) → (78,17,14),白字 → 灰),
 * 而 SVG 渲染器(<mask>/<text> DOM)是正确的。
 * 站点部署在 Cloudflare Pages(纯静态、必须跑在访客浏览器里),既没有服务端也不能用离线脚本,
 * 所以在浏览器内把 SVG 渲染器的每一帧栅格化:
 *   克隆 <svg> → 剔除预载图片 → 内联外链图片与字体(SVG 以 <img> 加载时禁止外部资源)
 *   → Blob URL → <img> → drawImage 到合成画布。
 * 编码、音频、进度、取消全部沿用原导出管线,只把「取帧」这一步换掉。 */
/* 统计动画里的遮罩相关图层:tt(轨道遮罩层,自身带 matte)、td(遮罩源层)、ty===5(文字层)。
 * 预合成要递归进去(图层自己的 layers,以及 assets 里的预合成),否则共用遮罩藏在预合成里就检测不到。 */
function countMatteLayers(data: any): { tt: number; td: number; text: number } {
  let tt = 0;
  let td = 0;
  let text = 0;
  const walk = (layers: any[]) => {
    for (const l of layers ?? []) {
      if (l?.tt >= 1) tt += 1;
      if (l?.td) td += 1;
      if (l?.ty === 5) text += 1;
      if (Array.isArray(l?.layers)) walk(l.layers);
    }
  };
  walk(data?.layers);
  for (const a of data?.assets ?? []) if (Array.isArray(a?.layers)) walk(a.layers);
  return { tt, td, text };
}

/* 数据里是否存在「亮度遮罩」(轨道遮罩 tt:3)。
 * 背景:lottie-web 5.13.0 的 canvas 渲染器对亮度遮罩是坏的 —— 源码里 lumaLoader 是函数表达式却漏了
 * 调用括号(assetLoader 里写的是 lumaLoader.load,而 lumaLoader 本身是个未经调用的函数),
 * 于是 assetLoader.loadLumaCanvas === undefined;构建任何 tt>=3 的图层时 CVBaseElement.createContainerElements
 * 调用它会抛 TypeError,而异常正好落在 AnimationItem.configAnimation 的 try/catch 里被吞掉:
 * 后续 config_ready / DOMLoaded 都不会触发(预览停在加载态、画面全黑),导出取到的也是空帧。
 * SVG 渲染器用 SVG 滤镜(feColorMatrix)自己做亮度遮罩,不走这条路径,实测正常。
 * 所以含亮度遮罩的动画一律走 SVG:预览在切入时自动把渲染器切回 SVG(见 switchAnimation),
 * 导出由 needsSvgRasterExport 自动改走 SVG 逐帧光栅化。 */
function hasLumaMatte(data: any): boolean {
  let found = false;
  const walk = (layers: any[]) => {
    for (const l of layers ?? []) {
      if (l?.tt === 3) found = true;
      if (Array.isArray(l?.layers)) walk(l.layers);
    }
  };
  walk(data?.layers);
  for (const a of data?.assets ?? []) if (Array.isArray(a?.layers)) walk(a.layers);
  return found;
}

/* 需要兼容导出吗:被遮罩层(tt)多于遮罩源(td)说明遮罩源被共用,canvas 合成不可靠;
 * 另外含亮度遮罩(tt:3)的动画在 canvas 渲染器下根本构建不出来(见 hasLumaMatte),同样必须走 SVG。 */
function needsSvgRasterExport(data: any): boolean {
  // 判定是启发式:tt > td 只说明「有遮罩源被共用」,并不保证 canvas 一定出错;
  // 但兼容导出的代价只是更慢(SVG 逐帧光栅化),画面正确优先于速度,所以宁可多走这条路。
  const { tt, td } = countMatteLayers(data);
  return tt > td || hasLumaMatte(data);
}


/* 改字之后到底要不要逐帧光栅化?这条判断以前是"一律光栅化"
 * ——代价极大:手机上每帧要序列化整份 SVG 再让 <img> 解码,实测 1920×1080 约 245ms/帧,
 * 而录制走墙钟,于是 3.9 秒的动画被拉成 58 秒、看起来只有 4fps(用户反馈的"导出很卡")。
 *
 * 实测:Canvas 渲染器的文字兜底(patchCanvasTextElement)已经能把改过的字画对,
 * 同一个动画 Canvas 每帧只要几毫秒。所以改成"先探一帧":在一次性 Canvas 实例上渲染
 * 动画中段,若画面确实有内容就用 Canvas;只有真的画不出来(整帧接近纯背景)才回退光栅化。
 * 探测成本 ≈ 一次 lottie 加载 + 一帧渲染,几十毫秒,换掉的却是几十秒/几十秒的导出。 */
async function probeCanvasHasInk(data: any, w: number, h: number): Promise<boolean> {
  let host: HTMLDivElement | null = null;
  let inst: AnimationItem | null = null;
  try {
    host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-10000px;top:0;width:' + w + 'px;height:' + h + 'px;';
    document.body.appendChild(host);
    inst = lottie.loadAnimation({
      container: host, renderer: 'canvas', rendererSettings: { dpr: 1 },
      loop: false, autoplay: false, animationData: data, audioFactory,
    });
    patchExportCanvasRenderer((inst as any).renderer);
    const src = host.querySelector('canvas') as HTMLCanvasElement | null;
    if (!src) return false;
    const probe = document.createElement('canvas');
    probe.width = 160; probe.height = 90;
    const pctx = probe.getContext('2d', { willReadFrequently: true });
    if (!pctx) return false;
    /* 取动画中段:开头可能是纯背景/淡入,中段才有主体。多取两个点,任意一个有内容就算可用。 */
    const ip = Number(data?.ip) || 0;
    const op = Number(data?.op) || ip + 60;
    for (const frac of [0.5, 0.75, 0.25]) {
      const frame = Math.round(ip + (op - ip) * frac);
      syncAnimFrameForExport(inst, frame);
      (inst as any).renderer.renderFrame(frame, true);
      pctx.clearRect(0, 0, 160, 90);
      pctx.drawImage(src, 0, 0, 160, 90);
      const d = pctx.getImageData(0, 0, 160, 90).data;
      // 以左上角像素为背景基准,统计明显不同的像素
      const br = d[0], bg2 = d[1], bb = d[2];
      let diff = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (Math.abs(d[i] - br) + Math.abs(d[i + 1] - bg2) + Math.abs(d[i + 2] - bb) > 24) diff += 1;
      }
      if (diff > 40) return true; // 14400 个采样点里 >40 个不同 = 有画面
    }
    return false;
  } catch {
    return false;
  } finally {
    if (inst) { try { (inst as any).destroy(); } catch { /* ignore */ } }
    if (host) host.remove();
  }
}

/* 改过字之后,canvas 渲染器已经画不出这套文字了 —— 导出必须改走 SVG 逐帧光栅化。
 *
 * 现象:地图标题动画把「地图地点」改成表外字(或任何一套带 chars 的动画改字)之后导出透明 AVI,
 * 得到的文件整整 100% 透明、播放器里什么都不显示;导出 MP4 则只剩背景色(自检里 326/327 帧
 * 与上一帧完全相同,正是「一帧都没画」的特征)。
 *
 * 根因(canvas 渲染器,与导出/预览无关):它的文字是拿 JSON 里 chars 的字形轮廓自己拼路径画的
 * (CVTextElement.buildNewText → getCharData → createSizedArray(jLen - 1));改成表外的字之后
 * dropCharsIfUncovered 会先把整张字形表删掉,此时取不到字形 → 文字元素要么抛异常、要么画空,
 * 而 lottie 的 canvas 渲染器把 globalAlpha / 变换矩阵当成**跨元素、跨帧累积**的状态
 * (CVContextData.opacity:stack.opacity 只在乘积变化时才写原生 ctx),一旦某个元素没能成对
 * save/restore,这个累加器就卡在 0 上再也回不来 —— 实测改字后渲染器的 cArrPos=1、globalAlpha=0,
 * 连底框、描边这些纯形状图层也一起画不出来。
 * SVG 渲染器用的是真正的 <text>(浏览器文本引擎排版,与预览完全一致),所以这条路上改过字的
 * 画面是正确的 —— 也就是本文件里「兼容导出」这套已验证的逐帧光栅化。
 *
 * 判定只用三个条件,保证不误伤:
 *   ① 现在没有字形表(有就说明文字仍在烘焙范围内,canvas 能画,保持快路径);
 *   ② 这套动画**出厂时**带过字形表(见 animHadGlyphTable:撤离/位置暴露/核电站从 AE 导出时就
 *      没有 chars,文字一直由浏览器文本引擎画,canvas 路径正常,不能被拖进光栅化);
 *   ③ 数据里确实有文字层(没有文字层的动画与字形表无关)。 */
function needsSvgRasterForEditedText(data: any): boolean {
  if (!data || data.chars) return false;
  if (!animHadGlyphTable.get(currentAnimKey)) return false;
  return countMatteLayers(data).text > 0;
}

/* 字体二进制 → 可复用的 blob URL。
 * 关键:栅格化每帧都会新建一份 SVG 文档,字体若用 data URI 内联,浏览器每帧都要重新 base64 解码
 * 并解析整份字体(实测 2.7MB WOFF2 ≈ 44ms/帧,占导出时间近一半);改用 blob URL 后浏览器按 URL
 * 复用已解析字体,同样的画面只要 3~9ms/帧。图片不能照搬:SVG 作为 <img> 时 blob:/外部图片会被拦掉。 */
const svgRasterFontBlobUrls: string[] = [];
function fontBytesToBlobUrl(buf: ArrayBuffer, mime: string): string {
  const url = URL.createObjectURL(new Blob([buf], { type: mime }));
  svgRasterFontBlobUrls.push(url);
  return url;
}
// 释放本次导出创建的所有字体 blob URL(正常结束、失败、取消三条路径都会调到),
// 不释放的话反复导出会持续累积内存占用。
function releaseSvgRasterFontBlobUrls() {
  while (svgRasterFontBlobUrls.length) {
    const u = svgRasterFontBlobUrls.pop();
    if (u) URL.revokeObjectURL(u);
  }
}
// data URI 的 base64 主体 → 字节数组;atob 遇到非法字符会抛异常,这里捕获后返回 null(视为该字体不可用)
function base64ToBytes(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/* 光栅化用字体 CSS:全部用 blob URL 引用(见上)。每次导出只构建一次,导出结束统一释放。
 * 单个字体取不回只是字形回退,因此每个 fetch 都限时并跳过失败项 —— 绝不让字体拖住整段导出。
 * ⚠ 这份 CSS 只作兜底:序列化出来的 SVG 用 <img> 加载时是隔离文档,blob:/http(s) 字体都会被静默丢弃,
 * 只有 data: 字体才进得去。真正的字体保证是上面「文字→位图」(replaceSvgTextWithGlyphImages):
 * 能被换掉的文字都不再依赖字体,剩下的极少数(渐变填充等)才落到这份 CSS。 */
const FONT_FETCH_TIMEOUT_MS = 10000;
type RasterFontCss = { blob: string; inline: string };
async function buildSvgRasterFontCss(list: any[]): Promise<RasterFontCss> {
  /* 两套 CSS,差别只在字体地址:
   *   · blob —— 便宜(每帧只多几十字节),但 <img> 里的 SVG 是隔离文档,blob:/http(s) 字体一律被丢弃;
   *   · inline(data:) —— 体积大(字体本身 base64 进每一帧),但那是隔离文档里**唯一**能生效的字体来源。
   * 默认用 blob 版;哪一帧发现「还有文字没能转成位图」,再切换成 inline 版(见 rasterizeSvgFrameToCtx)。
   * 这条切换是"导出视频里只有字变大"的根治点:没转成位图的 <text> 在没有字体的隔离文档里
   * 会回退系统字体 —— 桌面装了同名字体看不出来,手机上是另一套字形(更宽更高)。 */
  let blobCss = '';
  let inlineCss = '';
  const seen = new Set<string>();
  for (const fdef of list ?? []) {
    const fam = fdef?.fFamily || fdef?.fName;
    if (!fam || seen.has(fam)) continue;
    seen.add(fam);
    // 字体来源分两种:fPath 是 data URI 时直接用它的字节;
    // 否则按 fFamily/fName 解析到打包好的 WOFF2(优先,逐帧解析成本约减半)或 TTF,并校验文件头再使用。
    let bytes: Uint8Array | null = null;
    let mime = 'font/ttf';
    const fPath = typeof fdef?.fPath === 'string' ? fdef.fPath : '';
    if (fPath.startsWith('data:')) {
      const comma = fPath.indexOf(',');
      const meta = comma > 0 ? fPath.slice(0, comma) : '';
      bytes = comma > 0 ? base64ToBytes(fPath.slice(comma + 1)) : null;
      if (!bytes) continue;
      mime = /woff2/.test(meta) ? 'font/woff2' : /woff/.test(meta) ? 'font/woff' : 'font/ttf';
    } else {
      const url = resolveFontWoff2Url(fdef.fFamily, fdef.fName) || resolveFontUrl(fdef.fFamily, fdef.fName);
      if (!url) continue;
      const buf = await raceTimeout(fetchFontBinary(url), FONT_FETCH_TIMEOUT_MS);
      if (buf === TIMED_OUT || !buf || !looksLikeFontBuffer(buf)) continue;
      bytes = new Uint8Array(buf);
      mime = /woff2/.test(url) ? 'font/woff2' : 'font/ttf';
    }
    blobCss += '@font-face{font-family:"' + fam + '";src:url("' + fontBytesToBlobUrl(bytes.buffer as ArrayBuffer, mime) + '");}';
    inlineCss += '@font-face{font-family:"' + fam + '";src:url("data:' + mime + ';base64,' + bytesToBase64(bytes) + '");}';
  }
  return { blob: blobCss, inline: inlineCss };
}

/* 字节 → base64。分批喂 String.fromCharCode:一次性 apply 整个数组会因参数过多爆栈
 * (与桥接层 dfae-bridge.js 的 toBase64 同一写法,32KB 一片是安全值)。 */
function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)));
  }
  return btoa(s);
}

/* 把字体 CSS 包成 <style> 标签字符串:逐帧复用同一份字符串,序列化时只做一次字符串插入,
 * 不再每帧把 5MB 的 style 文本节点交给 XMLSerializer(实测这是每帧最大的开销之一) */
function svgRasterStyleTag(fontCss: string): string {
  if (!fontCss) return '';
  return '<style>' + fontCss.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</style>';
}

/* 上一帧的栅格结果:序列化结果完全一致时直接复用(动画里有不少静止段,省掉最贵的 SVG 解析) */
let svgRasterLastKey = '';
let svgRasterLastImg: HTMLImageElement | null = null;

/* 外链图片 → data URI 缓存(SVG 作为 <img> 加载时不能引用外部资源) */
const RASTER_IMAGE_TIMEOUT_MS = 8000;
/* 把一帧 SVG 交给 <img> 解码的等待上限(见 rasterizeSvgFrameToCtx 里的注释) */
const RASTER_LOAD_TIMEOUT_MS = 12000;
/* null 表示「这张图取不回来」(404 / 超时):失败也要缓存,否则每一帧都会对同一个坏地址重试,
 * 在手机上就是每帧白等几秒,表现和卡死无异。 */
const svgRasterImageCache = new Map<string, string | null>();
/* 外链图片 → data URI 并缓存(同一张图整个导出期间只读一次)。
 * 必须内联的原因:SVG 以 <img> 加载时是「禁止外部资源」的独立文档,外部 http/blob 图片会被静默丢弃(画面缺图)。 */
async function svgRasterInlineImage(href: string): Promise<string | null> {
  if (svgRasterImageCache.has(href)) return svgRasterImageCache.get(href) ?? null;
  let data: string | null = null;
  try {
    const blob = await raceTimeout(
      fetch(href).then((r) => (r.ok ? r.blob() : Promise.reject(new Error('HTTP ' + r.status)))),
      RASTER_IMAGE_TIMEOUT_MS,
    );
    if (blob !== TIMED_OUT) {
      const read = await raceTimeout(new Promise<string>((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result));
        fr.onerror = () => reject(new Error('读取图片失败'));
        fr.readAsDataURL(blob);
      }), RASTER_IMAGE_TIMEOUT_MS);
      if (read !== TIMED_OUT) data = read;
    }
  } catch { data = null; }
  svgRasterImageCache.set(href, data);
  return data;
}

/* 一次导出结束后释放栅格化用的图片缓存、文字位图缓存与上一帧的图片:
 * 黑潮爆破这类动画会把上百张 data URI(合计几十 MB)留在内存里,连点几次导出就会持续堆积,
 * 手机上的标签页很容易因此被系统回收(表现又是"卡住")。 */
function releaseSvgRasterImageCache() {
  svgRasterImageCache.clear();
  svgRasterGlyphCache.clear();
  svgRasterLastKey = '';
  svgRasterLastImg = null;
}

/* ---------- SVG 帧里的文字 → 位图 ----------
 * 为什么必须换:<img> 加载的 SVG 是**独立文档**,只能访问文档内嵌的 data: 资源;
 * blob:/http(s) 字体一律被静默丢弃(实测 Chromium 126 / 156 都是如此,等待多久都不会回补)。
 * 而 lottie 的 SVG 渲染器在没有 chars 字形轮廓时,文字是真实 <text>、字形完全取决于字体 ——
 * 核电站功率动画(共用轨道遮罩 → 导出必须走 SVG 光栅化,JSON 又没有 chars)因此会掉字体:
 * 预览正常(字体由主文档 FontFace 提供),导出却回退系统字体;手机没装这套字体就露馅。
 * 之前用 blob URL 引字体还「看起来更快」,其实是因为字体压根没加载,直接用了本机装好的同名字体。
 *
 * 解法:在克隆帧里把每个 <text> 用**主文档的字体**(含 FontFace,手机上就是站点自己注册的那份)
 * 画成一张小 PNG,替换成 <image>。这样:
 *   · 不依赖系统装没装字体,也不依赖字体能不能在隔离文档里加载;
 *   · data: 图片在隔离文档里是允许的(序列帧就是这么内联的);
 *   · 位图按「字 + 字体 + 字号 + 颜色 + 墨迹框」缓存 —— 一套动画只有几十个字(核电站实测 27 个),
 *     整段导出每帧只做几十次 DOM 替换,不做任何字体解析,比往每帧里塞 2~5MB 字体快得多。
 * 渐变/图案填充(url(#…))没法用 fillText 复现,这种文字保持原样(本项目素材里没有)。 */
const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
/* 文字位图四周留的透明边:抗锯齿/描边可能略微超出 getBBox */
const RASTER_GLYPH_PAD = 2;
/* 位图倍率上限:文字在合成里被放大到 5× 时按 5× 渲染,导出画面才不会糊 */
const RASTER_GLYPH_MAX_SCALE = 6;
/* 「字号被 CSS 改动」只记一次:同一段导出里每帧都会走到这里,不设闸门会刷屏。 */
let svgFontSizeWarned = false;

/* 键 → PNG data URI。只缓存「字形本身」,与每帧的位移/旋转无关。 */
const svgRasterGlyphCache = new Map<string, string>();

/* 把一个 <text> 画成位图元素;返回 null 表示这一帧仍交给原来的 <text>(见上一条注释)。 */
function svgTextToGlyphImage(el: SVGTextElement): SVGImageElement | null {
  // 带子元素(<tspan> 等)的排版不是单一基线,不在这里处理
  if (el.childElementCount > 0) return null;
  const text = el.textContent ?? '';
  if (!text.trim()) return null; // 空白没有墨迹,留着也不会掉字形
  let cs: CSSStyleDeclaration;
  try { cs = getComputedStyle(el); } catch { return null; }
  if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return null;
  const fill = cs.fill || '';
  const stroke = cs.stroke || '';
  if (/^url\(/i.test(fill) || /^url\(/i.test(stroke)) return null;
  const fillAlpha = Number.isFinite(Number(cs.fillOpacity)) ? Math.min(1, Math.max(0, Number(cs.fillOpacity))) : 1;
  const strokeAlpha = Number.isFinite(Number(cs.strokeOpacity)) ? Math.min(1, Math.max(0, Number(cs.strokeOpacity))) : 1;
  const strokeWidth = parseFloat(cs.strokeWidth || '0') || 0;
  const strokeJoin = (/^(miter|round|bevel)$/.test(cs.strokeLinejoin) ? cs.strokeLinejoin : 'miter') as CanvasLineJoin;
  const strokeCap = (/^(butt|round|square)$/.test(cs.strokeLinecap) ? cs.strokeLinecap : 'butt') as CanvasLineCap;
  const strokeMiter = parseFloat(cs.strokeMiterlimit || '4') || 4;
  const hasFill = !!fill && fill !== 'none' && fillAlpha > 0;
  const hasStroke = !!stroke && stroke !== 'none' && strokeWidth > 0 && strokeAlpha > 0;
  if (!hasFill && !hasStroke) return null;
  let b: DOMRect;
  try { b = el.getBBox(); } catch { return null; }
  if (!(b.width > 0.05) || !(b.height > 0.05)) return null;
  /* 渲染倍率取「这个字在合成里的实际放大倍数」:getCTM() 是到 SVG 视口的变换,
   * 不含预览舞台那层 CSS 缩放。defs 里的文字(遮罩源)拿不到 CTM,按 1× 处理。 */
  let scale = 1;
  try {
    const m = (el as SVGGraphicsElement).getCTM?.();
    if (m) scale = Math.hypot(m.a, m.b) || 1;
  } catch { /* ignore */ }
  let S = Math.min(RASTER_GLYPH_MAX_SCALE, Math.max(2, Math.ceil(scale * 2)));
  /* 单个字的位图护栏:再大的文字也只到 4096px,避免异常数据(比如整段文字被塞进一个
   * <text> 再放大几十倍)把一张位图做到几千万像素、直接把手机内存打满。 */
  const longest = Math.max(b.width, b.height);
  if (longest * S > 4096) S = Math.max(1, Math.floor(4096 / longest));
  /* 字号来源:优先用 lottie 写在祖先上的 font-size **属性值**,而不是 computed style。
   * 原因:SVG 的 font-size 可被 CSS 继承覆盖 —— 一旦样式表给 svg / g / text 定了别的字号,
   * <text> 的 computed font-size 就不再等于 lottie 声明的设计字号,文字位图会按被放大的字号去画,
   * 成片里的字就"比预览大一圈",而形状与布局完全正常(正是工程师最难猜的那种症状)。
   * 属性拿不到(手写 SVG / 其它导出器)才回退 computed。 */
  let fontSizeText = cs.fontSize;
  let fontFromAttr = false;
  {
    let node: Element | null = el;
    for (let i = 0; i < 6 && node; i += 1) {
      const attr = node.getAttribute('font-size');
      if (attr && /^[0-9.+-]+$/.test(attr.trim())) {
        fontSizeText = attr.trim() + 'px';
        fontFromAttr = true;
        break;
      }
      node = node.parentElement;
    }
  }
  /* 属性与 computed 不一致 = CSS 确实介入了排版:记一条(每个导出只记一次),这正是排障要的证据。 */
  if (fontFromAttr && !svgFontSizeWarned) {
    const a = parseFloat(fontSizeText);
    const b = parseFloat(cs.fontSize);
    if (isFinite(a) && isFinite(b) && Math.abs(a - b) > 0.5) {
      svgFontSizeWarned = true;
      renderLogAppend('FONT', '文字字号被 CSS 改动 · 设计 ' + a + 'px / computed ' + b + 'px · 已按设计值绘制', 'warn');
    }
  }
  const font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + fontSizeText + ' ' + cs.fontFamily;
  /* lottie 的 SVG 文字不用 x/y 定位(位置全在 transform 里),但手写/其它导出器可能用:
     有就按它画 —— getBBox 的坐标是含 x/y 的,两者一起才对得上。 */
  const tx = parseFloat(el.getAttribute('x') || '') || 0;
  const ty = parseFloat(el.getAttribute('y') || '') || 0;
  const key = [text, font, fill, stroke, strokeWidth, strokeJoin, strokeCap, strokeMiter, fillAlpha, strokeAlpha, S,
    b.x.toFixed(2), b.y.toFixed(2), b.width.toFixed(2), b.height.toFixed(2)].join('|');
  let uri = svgRasterGlyphCache.get(key);
  if (!uri) {
    const pad = RASTER_GLYPH_PAD;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil((b.width + pad * 2) * S));
    canvas.height = Math.max(1, Math.ceil((b.height + pad * 2) * S));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.scale(S, S);
    /* getBBox 的坐标相对文字基线(且含 x/y);平移 pad - b.x / pad - b.y 后,在 (tx, ty)
     * 基线处 fillText,墨迹框左上角正好落在 (pad, pad),与下面的 <image x/y> 一一对应。 */
    ctx.translate(pad - b.x, pad - b.y);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = font;
    if (hasFill) {
      ctx.globalAlpha = fillAlpha;
      ctx.fillStyle = fill;
      ctx.fillText(text, tx, ty);
    }
    if (hasStroke) {
      ctx.globalAlpha = strokeAlpha;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = strokeWidth;
      ctx.lineJoin = strokeJoin;
      ctx.lineCap = strokeCap;
      ctx.miterLimit = strokeMiter;
      ctx.strokeText(text, tx, ty);
    }
    try { uri = canvas.toDataURL('image/png'); } catch { return null; }
    svgRasterGlyphCache.set(key, uri);
  }
  const img = document.createElementNS(SVG_NS, 'image') as SVGImageElement;
  img.setAttribute('x', String(b.x - RASTER_GLYPH_PAD));
  img.setAttribute('y', String(b.y - RASTER_GLYPH_PAD));
  img.setAttribute('width', String(b.width + RASTER_GLYPH_PAD * 2));
  img.setAttribute('height', String(b.height + RASTER_GLYPH_PAD * 2));
  img.setAttribute('preserveAspectRatio', 'none');
  img.setAttributeNS(XLINK_NS, 'xlink:href', uri);
  img.setAttribute('href', uri);
  /* 只搬「影响这张图怎么摆」的属性:变换 / 不透明度 / 显示样式 / 裁剪与遮罩。
     不能搬 x/y —— 位置已经按墨迹框重新算过了。 */
  for (const attr of ['id', 'transform', 'opacity', 'style', 'clip-path', 'mask', 'filter', 'class', 'visibility']) {
    const v = el.getAttribute(attr);
    if (v !== null) img.setAttribute(attr, v);
  }
  /* opacity 不是继承属性,computed 拿到的就是元素自己的值;lottie 写在属性上,
   * 但样式表/行内样式也可能给 —— 属性缺失时补一次,免得整层不透明度丢了。 */
  if (el.getAttribute('opacity') === null) {
    const ownOpacity = Number(cs.opacity);
    if (Number.isFinite(ownOpacity) && ownOpacity < 1) img.setAttribute('opacity', String(ownOpacity));
  }
  return img;
}

/* 把克隆帧里的 <text> 逐个换成位图。按文档顺序与源 SVG 一一对应(克隆与源结构相同),
 * 必须在**任何剪枝之前**调用:剪枝会删节点,顺序就对不上了。 */
function replaceSvgTextWithGlyphImages(liveSvg: SVGSVGElement, clone: SVGSVGElement): void {
  const liveTexts = liveSvg.querySelectorAll('text');
  const clonedTexts = clone.querySelectorAll('text');
  const n = Math.min(liveTexts.length, clonedTexts.length);
  let replaced = 0;
  for (let i = 0; i < n; i++) {
    const img = svgTextToGlyphImage(liveTexts[i] as SVGTextElement);
    if (!img) continue;
    const target = clonedTexts[i];
    if (!target.parentNode) continue;
    target.parentNode.replaceChild(img, target);
    replaced++;
  }
  if (import.meta.env.DEV) {
    // 自检:一帧里还剩多少真实 <text>。剩下的一般只有空白;若出现别的字,说明它们会回退系统字体。
    (window as any).__rasterTextStats = { textsInFrame: n, replaced, leftAsText: n - replaced };
  }
}

/* 一次导出里字体 <style> 的两种形态与当前选择(见 buildSvgRasterFontCss 的注释):
 * 默认用便宜的 blob 版;一旦发现某帧仍有没能转成位图的 <text>,就切到内嵌 data: 版。 */
type RasterStyleState = { tag: string; inlineTag: string; usingInline: boolean; warned: boolean };

/* 把当前已渲染到 DOM 的一帧 SVG 光栅化并画到目标画布 */
async function rasterizeSvgFrameToCtx(
  svgEl: SVGSVGElement,
  octx: CanvasRenderingContext2D,
  w: number,
  h: number,
  style: RasterStyleState | null,
): Promise<boolean> {
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  /* 剔除 lottie 的图片预载元素与字体 <style>。
   * ⚠ 必须用**直接子选择器** defs > image:预载元素是 <defs> 的直接子节点,
   * 而 mask 引用的**遮罩源**是 <defs> 里 <g id=…> 的子节点 —— 用后代选择器会把遮罩源一起删掉,
   * 蒙版随即变空,导出画面里整条蒙版动画直接消失(实测:导出丢蒙版,预览正常)。 */
  clone.querySelectorAll('defs > image').forEach((n) => n.remove());
  clone.querySelectorAll('defs style').forEach((n) => n.remove());
  /* 文字→位图。顺序很关键:
   *   · 必须在上面两条清理**之后** —— <defs> 里也有文字(遮罩源),换出来的 <image> 是 <defs> 的直接子节点,
   *     先换就会被 defs > image 那条当成预载图删掉;
   *   · 必须在下面的剪枝**之前** —— 映射按文档顺序一一对应,剪枝删节点后就对不上了。 */
  replaceSvgTextWithGlyphImages(svgEl, clone);
  /* 还有真实 <text>(带子元素 / 渐变填充 / 无墨迹但可见等,无法转位图)时,它们只能靠字体排版;
   * 而 <img> 里的 SVG 看不到主文档的 FontFace,blob: 字体也会被丢弃 —— 只有 data: 字体进得去。
   * 于是这里把 <style> 换成内嵌 data: 版,让剩下的字仍然用设计字体(否则手机上是系统字体 = 字变大)。 */
  if (style && !style.usingInline && style.inlineTag) {
    let leftover = 0;
    clone.querySelectorAll('text').forEach((t) => { if ((t.textContent || '').trim().length) leftover += 1; });
    if (leftover > 0) {
      style.usingInline = true;
      style.tag = style.inlineTag;
      if (!style.warned) {
        style.warned = true;
        renderLogAppend('FONT', '本帧仍有 ' + leftover + ' 处文字无法转位图 · 改用内嵌 data: 字体排版(隔离文档里唯一生效的字体来源,之后每帧会略慢)', 'warn');
      }
    }
  }
  // 强制按导出尺寸重建视口:clone 沿用了 lottie 写在 <svg> 上的尺寸属性,
  // 不覆盖的话 <img> 会按原尺寸呈现,合成到输出画布上位置和大小都会错位。
  clone.setAttribute('width', String(w));
  clone.setAttribute('height', String(h));
  clone.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
  /* 修剪「本帧不可见」的图层子树:lottie 用 display:none 表示图层不在当前帧的区间内,
   * 黑潮爆破的逐帧序列同时挂着 696 层、任一时刻只有 1 层可见 —— 不修剪的话每帧都要序列化
   * 700 个 <image>(实测 0.35 秒/帧、258 帧要 90 多秒,画面还更容易出错)。
   * 但被 mask / clip-path / filter / <use> 引用到的元素(及其祖先)必须保留:
   * 轨道遮罩的**源图层**本身就常常是 display:none,删了蒙版就空了。 */
  const referencedIds = new Set<string>();
  clone.querySelectorAll('[mask],[clip-path],[filter],use').forEach((n) => {
    for (const attr of ['mask', 'clip-path', 'filter']) {
      const v = n.getAttribute(attr);
      if (!v) continue;
      const m = /#([^)"'\s]+)/.exec(v);
      if (m) referencedIds.add(m[1]);
    }
    const href = n.getAttribute('href') || n.getAttributeNS(XLINK_NS, 'href');
    if (href && href.charAt(0) === '#') referencedIds.add(href.slice(1));
  });
  const mustKeep = new Set<Element>();
  referencedIds.forEach((id) => {
    const el = clone.querySelector('#' + CSS.escape(id));
    let node: Element | null = el;
    while (node && node !== clone) { mustKeep.add(node); node = node.parentElement; }
  });
  for (const n of Array.from(clone.querySelectorAll('[style*="display: none"]'))) {
    if (mustKeep.has(n) || !n.parentNode) continue;
    n.parentNode.removeChild(n);
  }
  const imgs = Array.from(clone.querySelectorAll('image')) as SVGImageElement[];
  // 逐个内联 <image> 的地址:同时写 xlink:href 与 href 两份(SVG 2 解析器读 href,老解析器只认 xlink:href),
  // 本来就是 data: 的跳过;单张图失败不阻断整帧。
  for (const im of imgs) {
    const href = im.getAttributeNS(XLINK_NS, 'href') || im.getAttribute('href') || '';
    if (!href || href.startsWith('data:')) continue;
    const data = await svgRasterInlineImage(href);
    // 取不回(404 / 超时)就先保留原地址:渲染时会静默丢这张图,但整帧与整段导出继续往下走
    if (!data) continue;
    im.setAttributeNS(XLINK_NS, 'href', data);
    im.setAttribute('href', data);
  }
  // 叠加序列调色用的是 SVG filter(feColorMatrix),滤镜定义挂在站点的隐藏 <svg> 里。
  // 序列化出来的这份 SVG 会被当作「独立文档」用 <img> 加载,看不到外部文档的滤镜定义,
  // 于是样式里的 filter:url(#...) 解析不到 → 导出画面退回素材原色(用户改的颜色丢失)。
  // 所以必须把滤镜定义一并复制进这份 SVG。
  if (seqTintSvg) {
    const tintDefs = seqTintSvg.querySelector('defs');
    if (tintDefs && tintDefs.childNodes.length) {
      const copied = tintDefs.cloneNode(true) as Element;
      const ownDefs = clone.querySelector('defs');
      if (ownDefs) ownDefs.appendChild(copied);
      else clone.insertBefore(copied, clone.firstChild);
    }
  }
  let serialized = new XMLSerializer().serializeToString(clone);
  // 字体 <style> 只做一次字符串插入(在 <svg ...> 开标签之后)
  const styleTag = style ? style.tag : '';
  if (styleTag) serialized = serialized.replace(/<svg[^>]*>/, (m) => m + styleTag);
  // 与上一帧完全相同(静止段):直接复用上一帧的图片,跳过整段 SVG 解析
  if (svgRasterLastImg && svgRasterLastKey === serialized) {
    octx.drawImage(svgRasterLastImg, 0, 0, w, h);
    return true;
  }
  // 用 Blob URL 而不是 data URI:data URI 每帧都要把整份 SVG(数 MB)base64 编码一遍,
  // 字符串还会膨胀约 1/3;Blob URL 由浏览器直接持有字节,解码完立刻 revoke。
  const url = URL.createObjectURL(new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.width = w;
    img.height = h;
    /* ⚠ 必须限时:SVG 作为 <img> 加载时,个别内核(部分安卓 WebView / 三星内核)在
     * SVG 内含 blob: 字体、或内联图片很大时既不触发 load 也不触发 error ——
     * 这个 Promise 就永远不 settle,导出会永久停在第 0 帧(界面停在「正在初始化渲染器」0%)。
     * 超时按「这一帧栅格化失败」处理:连续失败到一定次数会由调用方抛出可读错误。 */
    const loaded = await raceTimeout(new Promise<boolean>((resolve) => {
      img.onload = () => resolve(true);
      img.onerror = () => resolve(false);
      img.src = url;
    }), RASTER_LOAD_TIMEOUT_MS);
    if (loaded !== true) return false;
    octx.drawImage(img, 0, 0, w, h);
    svgRasterLastKey = serialized;
    svgRasterLastImg = img;
    return true;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/* 视频导出总入口(导出按钮点击)。
 * 在页面上另建一套离屏渲染器(与预览实例隔离),用一张合成画布把「背景 + 主动画 + 弹窗」叠起来,
 * 再按所选格式交给对应的导出函数(MP4 / AVI-H.264 / AVI 无压缩透明 / AVI-MJPEG 回退)。
 * 进度浮层、取消、以及导出结束后恢复预览播放状态都在这里统一处理。 */
async function exportVideo() {
  if (exporting || !currentData) return;
  exporting = true;
  btnExport.disabled = true;
  const data = currentData;
  // 透明背景:MP4 不支持 alpha(UI 已禁用,这里再兜一层);AVI 与 ProRes 4444 都保留透明通道
  const wantTransparent = chkTransparent.checked;
  const format: 'mp4' | 'avi' | 'prores' = wantTransparent && selFormat.value === 'mp4'
    ? 'avi'
    : selFormat.value === 'avi' ? 'avi' : selFormat.value === 'prores' ? 'prores' : 'mp4';
  const w = data.w, h = data.h;
  /* 输出帧率固定规则(不给用户选项):
   * 预览是 lottie 的「分数帧」渲染——动画自身只有 30fps 时,浏览器仍按屏幕刷新率
   * 对关键帧做插值,每秒画出上百个平滑位置,所以预览看着很顺;
   * 而导出若照搬动画的 30fps,画面就只有 30 个位置/秒:缓动、表达式这类慢速运动
   * 看着就是「30 帧」卡顿,快速位移的图层则不太明显。
   * 因此导出帧率取 max(动画帧率, 60):30fps 动画导出 60fps(输出帧映射到小数动画帧,
   * lottie 线性插值),60fps 动画与原来完全一致,更高帧率的动画不降采样。 */
  const srcFps = data.fr || 60;
  // 帧率上限 240 是护栏:源动画帧率再高也不超过它(正常素材远到不了)
  const fr = Math.min(240, Math.max(60, Math.round(srcFps)));
  const srcFrames = Math.max(1, Math.round((data.op ?? 0) - (data.ip ?? 0)));
  const totalFrames = Math.max(1, Math.round((srcFrames / srcFps) * fr));   // 时长不变,帧数按倍率增加
  const animFrameOf = (i: number) => (data.ip ?? 0) + (i * srcFps) / fr;    // 可为小数
  const withPopup = popupVisible && !!popupData;
  const popupTag = withPopup ? ' · 含弹窗' : '';
  /* ProRes 档位在导出开始时定格(导出中途切换下拉不影响本次任务)。
   * 透明背景必须是带 alpha 的 4444 / 4444 XQ:UI 已限制,这里再兜一层,
   * 避免状态不同步时把透明画面导成无 alpha 的 422(透明区会变黑)。 */
  const proresProfile = (() => {
    const picked = proresProfileOf(selProresProfile.value);
    return wantTransparent && format === 'prores' && !PRORES_ALPHA_IDS.has(picked.id)
      ? proresProfileOf('4444')
      : picked;
  })();
  /* 分辨率档位先算出来:ProRes 目标尺寸与透明体积提示都要用它 */
  const resMode = selRes.value;
  const reqScale = resMode === 'auto' ? baseExportScale(w, h) : Math.max(0.1, parseFloat(resMode) || 1);
  /* ProRes 的目标尺寸与码率:按分辨率档位算(422 色度要求偶数宽高),不走 WebCodecs 方案 */
  const proresW = format === 'prores' ? evenDim(w * reqScale) : w;
  const proresH = format === 'prores' ? evenDim(h * reqScale) : h;
  const proresBitrate = format === 'prores' ? proresBitrateFor(proresProfile, proresW, proresH, fr) : 0;
  // 无压缩透明 AVI 的体积 ≈ 宽 × 高 × 4 字节(BGRA)× 帧数,不含音频与封装开销
  const dibBytes = w * h * 4 * totalFrames;
  /* MP4 的编码族要等探测完才知道(H.264 优先,没有则 VP9),所以这里是 let,方案定下来再改标签。 */
  let formatLabel = (format === 'avi'
    ? (wantTransparent ? 'AVI · 无压缩透明' : 'AVI · H.264')
    : format === 'prores'
      ? 'MOV · ProRes ' + proresProfile.label + (wantTransparent ? ' · 透明' : '')
      : 'MP4 · H.264') + ' · ' + fr + 'fps' + (fr !== srcFps ? '(插值)' : '') + popupTag;
  /** 方案的可读编码名(日志 / 浮层标题共用)。 */
  const planCodecLabel = (p: H264Plan | null): string => {
    if (!p) return '无编码器';
    return p.family === 'vp9' ? 'VP9 ' + p.codec : p.family === 'hevc' ? 'HEVC ' + p.codec : 'H.264 ' + avcProfileLevelName(p.codec);
  };
  /* 兼容导出:两种动画必须改用 SVG 渲染器逐帧光栅化 ——
   *   ① 遮罩源被共用的动画(canvas 渲染器遮罩合成不正确);
   *   ② 改过字、字形表已被丢掉的动画(canvas 渲染器一个字都画不出来,还会把整帧带成空白,
   *      详见 needsSvgRasterForEditedText)。
   * 这个判定放在打开浮层之前 —— 手机上它决定"要不要提前告诉用户这段会慢",而不是让人对着
   * 「正在初始化渲染器」猜。 */
  /* 渲染器选择:
   *   · 共用轨道遮罩 / 亮度遮罩 —— Canvas 会画错或构建不出来,必须光栅化(不变);
   *   · 只是"改过字"         —— 先探一帧:Canvas 能画出内容就用 Canvas(快一个数量级),
   *                             画不出来才回退光栅化。探测只需要一次加载 + 一帧渲染。 */
  const rasterByMatte = needsSvgRasterExport(data);
  const rasterByTextWanted = needsSvgRasterForEditedText(data);
  let rasterByText = rasterByTextWanted;
  let rasterProbeNote = '';
  if (rasterByTextWanted && !rasterByMatte) {
    const __probeT0 = performance.now();
    const canCanvas = await probeCanvasHasInk(data, w, h);
    rasterByText = !canCanvas;
    const __probeMs = Math.round(performance.now() - __probeT0);
    logs.info('导出', '改字动画渲染器探测 · Canvas ' + (canCanvas ? '可用' : '不可用') + ' · ' + __probeMs + 'ms');
    rasterProbeNote = canCanvas
      ? '改字动画 · Canvas 可用(探测 ' + __probeMs + 'ms)· 已跳过逐帧光栅化'
      : '改字动画 · Canvas 帧为空(探测 ' + __probeMs + 'ms)· 回退逐帧光栅化';
  }
  const useRaster = rasterByMatte || rasterByText;
  const rasterWhy = rasterByText
    ? (rasterByTextWanted ? '改字后 Canvas 画不出内容' : '该动画含共用轨道遮罩')
    : '该动画含共用轨道遮罩';
  const rasterMobileWarn = useRaster && IS_MOBILE
    ? rasterWhy + ',手机上导出需要逐帧光栅化(每帧先把 SVG 转成位图),比桌面慢很多,可能要几分钟。'
      + '进度会持续更新,请让页面保持在前台、不要锁屏(已申请屏幕常亮)。'
    : undefined;
  /* 桌面端的普通(不透明)导出没有手机那条慢速提示,但改字后同样会自动走光栅化:
   * 一行说明比让人以为「导出变卡了」要好。 */
  const rasterDeskWarn = useRaster && !IS_MOBILE
    ? rasterWhy + ':本次导出会逐帧光栅化(画面才和预览一致),比平时慢一些。'
    : undefined;
  /* 透明导出的"预计文件":AVI 无压缩按 dib 口径算,ProRes 4444 按目标码率算;
   * 两者不能混用 —— 一个是内存护栏,一个是给用户看的落盘体积。 */
  const transparentAviEstimate = wantTransparent && format === 'avi'
    ? estimateExportBytes({
      format: 'avi', transparent: true, plan: null,
      width: w, height: h, frames: totalFrames, fps: fr,
      hasAudio: !!findAudioAsset(),
    })
    : null;
  const transparentProresEstimate = wantTransparent && format === 'prores'
    ? estimateExportBytes({
      format: 'prores', transparent: true, plan: null,
      width: proresW, height: proresH, frames: totalFrames, fps: fr,
      hasAudio: !!findAudioAsset(),
      prores: { label: proresProfile.label, bitrate: proresBitrate },
    })
    : null;
  const warn = wantTransparent
    ? (format === 'prores'
      ? '透明 MOV(ProRes ' + proresProfile.label + ')保留 alpha 通道(Straight,未预乘),预计文件约 '
        + fmtSize(transparentProresEstimate ? transparentProresEstimate.bytes : 0)
        + '(按目标码率上限,体积可能很大);系统播放器不认 ProRes 4444 的透明,需在 FCP / PR / 达芬奇 里使用。导出期间请勿关闭页面。'
        + (useRaster ? ' 本段需逐帧光栅化(画面才和预览一致),导出时间会比平时长一些。' : '')
      : '透明 AVI 为无压缩编码,预计文件约 ' + fmtSize(transparentAviEstimate ? transparentAviEstimate.bytes : dibBytes)
        + ';alpha 直通(未预乘),AE / PR 里按 Straight (Unmatted) 解释。注意:系统播放器与剪映不认 AVI 的 alpha,只会显示黑底 —— 这不是导出失败。导出期间请勿关闭页面。'
        + (useRaster ? ' 本段需逐帧光栅化(画面才和预览一致),导出时间会比平时长一些。' : ''))
    : (rasterMobileWarn ?? rasterDeskWarn);
  /* 导出开始是日志页里最该有的一条:远程排障时先确认"当时用的什么规格、多少帧、是否含弹窗"。
   * 完成 / 取消 / 失败由 setStatus 与 console.error 各自落一条,不在这里重复。 */
  logs.info('导出', '开始导出 · ' + formatLabel + ' · ' + w + '×' + h + ' · ' + totalFrames + ' 帧' + (useRaster ? ' · 逐帧光栅化' : ''));
  /* 开发者视图另存一份结构化参数:规格 / 编码方式 / 渲染器一眼可查,不用从人类文案里抠 */
  devEvent('export', 'start ' + formatLabel, JSON.stringify({
    format, transparent: wantTransparent, width: w, height: h, fps: fr, totalFrames,
    raster: useRaster, renderer: selRenderer.value, popup: withPopup,
  }), 'info');
  showExportOverlay({ formatLabel, warn });
  /* 立刻把"这次要下载的文件"显示出来(名字在导出开始时就已经定好,见 buildExportFilename):
   * 用户点完导出马上能看到下载项与进度,不用等编码结束才出现结果。 */
  /* 一开始只写规格,体积等编码方案定下来再回填 —— 这里不能拿无压缩 AVI 的公式算 MP4。 */
  showExportFileRow(
    pendingExportFilename || ('导出视频.' + (format === 'avi' ? 'avi' : format === 'prores' ? 'mov' : 'mp4')),
    format === 'avi' ? 'AVI' : format === 'prores' ? 'MOV' : 'MP4',
    w + '×' + h + ' · ' + fr + 'fps · ' + totalFrames + ' 帧 · 正在计算体积…',
  );

  /* 手机上的无压缩透明 AVI:全部帧都要先在内存里排好(宽×高×4 字节 × 帧数),
   * 1080p 十秒就是 5 GB —— 手机标签页的内存配额远不到这个量级,必然崩。
   * 这里提前拦下并说清楚怎么办,而不是让用户等几分钟后看到页面崩掉。
   * ⚠ 直接 throw 是错的:这句在下面的 try 之外,抛出会让 exporting 永远为 true、导出按钮永久禁用,
   *   之后再点导出会直接 return(看起来就是"点了没反应")。所以走与失败一致的收尾路径。 */
  if (wantTransparent && format === 'avi' && IS_MOBILE && dibBytes > 8e8) {
    const msg = '手机上无法导出无压缩透明 AVI:预计文件 ' + fmtSize(transparentAviEstimate ? transparentAviEstimate.bytes : dibBytes) + ',浏览器内存放不下。'
      + '请改用 MP4 / AVI(取消勾选「透明背景」),或在电脑上导出透明版本。';
    console.error('[导出错误]', msg);
    finishExportOverlay('error', '导出失败', msg);
    setStatus('导出失败: ' + msg, true);
    exporting = false;
    btnExport.disabled = false;
    return;
  }

  /* 编码方案:按分辨率档位 + 本机能力选定「真正要编码的尺寸」。
   * 这是移动端加固的核心 —— 手机编不了 4K 时自动降到它能编的尺寸,而不是直接报错。
   * 分辨率档位 reqScale 已在前面算好(ProRes 目标尺寸 / 透明体积提示都要用)。 */
  updateExportProgress(0, '正在探测本机编码能力…', '');
  const __probeT0 = performance.now();
  /* 探测在手机上可能要持续几秒(每一档都要真的起一次硬编码器):期间每秒写一行心跳,
   * 免得日志看起来像卡在"正在探测本机编码能力"。桌面通常几十毫秒,不会多出任何行。 */
  const __probeBeat = window.setInterval(() => {
    renderLogAppend('PROBE', '正在探测本机 H.264 编码能力…', 'dim');
  }, 1000);
  let plan: H264Plan | null = null;
  try {
    /* 非透明 AVI 只认 avc1(见 h264Strf),不能让它拿到 HEVC/VP9 方案后掉进 MJPEG;
     * 这里直接走 H.264 探测。MP4 才用完整的 HEVC → H.264 → VP9 阶梯。
     * ProRes 不走 WebCodecs(纯 WASM 编码),不需要探测。 */
    plan = wantTransparent || format === 'prores' ? null : (format === 'avi'
      ? await resolveH264Plan(w, h, fr, reqScale)
      : await resolveVideoPlan(w, h, fr, reqScale));
  } finally {
    window.clearInterval(__probeBeat);
  }
  const __probeMs = Math.round(performance.now() - __probeT0);
  // 方案定了再定标签:没有 H.264 时走 VP9 离线编码,标签要如实写 MP4 · VP9
  if (format !== 'avi' && format !== 'prores' && plan && plan.family !== 'avc') {
    formatLabel = formatLabel.replace('MP4 · H.264', 'MP4 · ' + (plan.family === 'hevc' ? 'HEVC' : 'VP9'));
  }
  /* 编码帧数 / 帧率:方案若把帧率降到 30,就按整帧步进取帧(帧数减半、时间戳按新帧率写),
   * 成片时长不变。没有方案(透明 AVI、MJPEG 回退、兼容录制)时按原始 60fps 走。 */
  const stepOfPlan = (p: H264Plan) => Math.max(1, Math.round(fr / p.fps));
  const framesOfPlan = (p: H264Plan) => Math.max(1, Math.floor(totalFrames / stepOfPlan(p)));
  const animFrameOfPlan = (p: H264Plan) => (i: number) => animFrameOf(i * stepOfPlan(p));
  const lowRes = !!plan && (plan.width !== w || plan.height !== h || plan.fps !== fr);
  /* 实际输出规格(MP4/AVI 用 plan,ProRes 用目标尺寸) */
  const outW = plan ? plan.width : proresW;
  const outH = plan ? plan.height : proresH;
  const outFps = plan ? plan.fps : fr;
  const outFrames = plan ? framesOfPlan(plan) : totalFrames;
  if (plan) {
    // 把实际编码规格写进浮层标题:用户随时看得到「这段视频到底按什么规格在导」
    exportFormatTag.textContent = formatLabel
      + (lowRes ? ' → ' + plan.width + '×' + plan.height + '@' + plan.fps : '');
  } else if (format === 'prores') {
    exportFormatTag.textContent = formatLabel
      + ((proresW !== w || proresH !== h) ? ' → ' + proresW + '×' + proresH + '@' + fr : '');
  }
  /* 体积预估:按真实编码方式算,并写回"这个文件"那一行(旧版本在这里一律用
   * 无压缩 AVI 的 dib 体积,MP4 会显示成几个 GB)。录制 / MJPEG 没有目标码率,
   * 如实说"体积取决于实时编码",而不是给一个看起来精确的错数字。 */
  {
    const est = estimateExportBytes({
      format: format as 'mp4' | 'avi' | 'prores',
      transparent: wantTransparent,
      plan,
      width: outW,
      height: outH,
      frames: outFrames,
      fps: outFps,
      hasAudio: !!findAudioAsset(),
      ...(format === 'prores' ? { prores: { label: proresProfile.label, bitrate: proresBitrate } } : {}),
    });
    const spec = (plan ? plan.width + '×' + plan.height + '@' + plan.fps : outW + '×' + outH + ' · ' + outFps + 'fps')
      + ' · ' + outFrames + ' 帧';
    /* 落盘体积的提示分两种口径:透明 AVI 可以精确算(无压缩);
     * MP4 / AVI(H.264)按目标码率算只是上限,静止画面会差一个数量级 ——
     * 所以 MP4 先不报数字,等编码几帧后按真实字节数实时推算(见 exportVideoMp4)。
     * ProRes 同理按目标码率给上限(实际码率随画面复杂度浮动)。 */
    const sizeNote = format === 'avi'
      ? (est ? ' · 约 ' + fmtSize(est.bytes) + (wantTransparent ? '' : '(按目标码率上限)') : ' · 体积取决于实时编码')
      : format === 'prores'
        ? (est ? ' · 约 ' + fmtSize(est.bytes) + '(按目标码率上限)' : ' · 体积按已编码帧实时估算')
        : ' · 体积按已编码帧实时估算';
    setExportFileMeta(spec + sizeNote);
    if (est) {
      renderLogAppend('SIZE', '预估体积 约 ' + fmtSize(est.bytes) + ' · ' + est.basis
        + (est.basis === '无压缩 BGRA' ? ' · 未压缩,体积随时长线性增长' : ''), 'dim');
    }
  }
  updateExportProgress(0, '正在准备导出渲染器…', '');
  /* 编码方案此刻已定:把真正要跑的规格写进渲染器日志(画布 / SVG 光栅化、尺寸、fps、总帧数)。
   * 透明 AVI、MJPEG 回退、兼容录制没有 plan,按原始帧数走;后面若降级/重试会再 setRenderLogTotal。 */
  const audioUrl = findAudioAsset();
  const audioName = (() => {
    if (!audioUrl) return '';
    const file = audioUrl.split('/').pop() || audioUrl;
    try { return decodeURIComponent(file); } catch { return file; }
  })();
  /* 字体自检:手机上内嵌字体没注册成功时,文字会整段回退系统字体 ——
   * 用户看到的就是"导出视频里字大了一圈"。这一步把结论写进日志(缺字体会是 warn),
   * 并顺带重试一次注册;失败不阻断导出(字形回退 < 没有成片)。 */
  const fontReport = await ensureExportFonts(withPopup ? [data, popupData] : [data]);
  const fontNote = fontReport.missing.length
    ? '字体缺失 ' + fontReport.missing.join(' / ') + '(文字回退系统字体)'
    : '字体 ' + fontReport.ok.length + '/' + (fontReport.ok.length + fontReport.missing.length) + ' 已生效'
      + (fontReport.retried.length ? ' · 重试后恢复 ' + fontReport.retried.length : '');
  startRenderLog({
    format: formatLabel,
    renderer: useRaster ? 'SVG 逐帧光栅化' : 'Canvas',
    width: outW,
    height: outH,
    fps: outFps,
    frames: outFrames,
    notes: [
      '动画 ' + currentName + ' · ' + w + '×' + h + ' · ' + fr + 'fps · ' + totalFrames + ' 帧',
      '背景 ' + (wantTransparent ? '透明(保留 alpha)' : bgColor.value) + ' · 弹窗叠加 ' + (withPopup ? '开' : '关'),
      '音轨 ' + (audioName ? audioName : '无(静音导出)'),
      useRaster ? '光栅化原因 ' + rasterWhy : '渲染器 Canvas(与预览同一套补丁)',
      ...(rasterProbeNote ? [rasterProbeNote] : []),
      fontNote,
    ],
  });
  if (fontReport.missing.length) {
    renderLogAppend('FONT', '内嵌字体没有生效 · ' + fontReport.missing.join(' / ')
      + ' · 重试一次仍失败,本次文字回退系统字体(字宽/字高会与预览不同)', 'warn');
    logs.warn('导出', '内嵌字体未生效:' + fontReport.missing.join(' / ') + ',文字可能回退系统字体');
  } else if (fontReport.retried.length) {
    renderLogAppend('FONT', '字体自检发现未生效,重试注册后恢复 ' + fontReport.retried.length + ' 个族', 'warn');
  } else {
    renderLogAppend('FONT', fontNote, 'dim');
  }
  /* 编码探测是本段导出里第一条"有信息量"的耗时:把最终方案与耗时一起写进日志。
   * plan 为空不代表失败:透明 AVI 本来就不经过 H.264,其余情况稍后会回退到 MJPEG / 兼容录制。 */
  renderLogAppend(
    'CODEC',
    plan
      ? planCodecLabel(plan) + ' · ' + plan.width + '×' + plan.height + '@' + plan.fps
        + ' · ' + (plan.bitrate / 1e6).toFixed(1) + ' Mbps · 探测 ' + __probeMs + 'ms'
      : format === 'prores'
        ? 'ProRes ' + proresProfile.label + ' · ' + proresW + '×' + proresH + '@' + fr
          + ' · ' + (proresBitrate / 1e6).toFixed(0) + ' Mbps · 软件编码(WASM)'
          + (wantTransparent ? ' · 透明(含 alpha)' : '')
        : (wantTransparent ? '透明 AVI · 不经过编码器' : '无可用编码器(H.264/VP9)· 稍后回退 · 探测 ' + __probeMs + 'ms'),
    plan || format === 'prores' ? 'info' : 'warn',
  );
  let container: HTMLDivElement | null = null;
  let renderAnim: AnimationItem | null = null;
  let popupExportContainer: HTMLDivElement | null = null;
  let popupExportAnim: AnimationItem | null = null;
  let popupExportCanvas: HTMLCanvasElement | null = null;
  /* 导出期间暂停预览(含预览音频):预览一边播放一边渲染会和导出抢 CPU/GPU,
   * 高负载下浏览器音频线程被拖到丢样,听感就是「滋啦」;顺带也让导出更快。 */
  const previewWasPlaying = !!(anim && anim.isLoaded && !anim.isPaused);
  if (previewWasPlaying && anim) { try { anim.pause(); } catch { /* ignore */ } }
  if (popupAnim) { try { popupAnim.pause(); } catch { /* ignore */ } }
  try {
    setStatus(wantTransparent
      ? (format === 'prores' ? '导出中: 已选透明背景,正在准备透明 MOV(ProRes)…' : '导出中: 已选透明背景,自动导出 AVI…')
      : '导出中: 正在准备导出渲染器…');
    /* 屏幕常亮:手机导出期间屏幕一黑,系统就会冻结/回收标签页,导出直接「卡住不动」。
     * 申请失败(不支持或被系统拒绝)不影响导出,所以这里不 await 结果。 */
    void acquireExportWakeLock();
    // 导出容器挂在文档里但推到视口外(left:-10000px):渲染器必须在文档中才能正确测量与绘制,
    // 又不能被用户看到;dpr:1 让渲染像素 = 动画坐标像素,取帧时不需要任何缩放换算。
    container = document.createElement('div');
    container.style.cssText = 'position:fixed;left:-10000px;top:0;width:' + w + 'px;height:' + h + 'px;';
    document.body.appendChild(container);
    // 另建一个独立 AnimationItem,不复用预览实例:导出要按帧号直渲(renderer.renderFrame),
    // 复用会把用户的预览位置一并搞乱;音频仍走 audioFactory,避免 lottie 内部找不到 Howl 时报错。
    const __loadT0 = performance.now();
    renderAnim = lottie.loadAnimation({
      container,
      renderer: useRaster ? 'svg' : 'canvas',
      rendererSettings: { dpr: 1 },
      loop: false,
      autoplay: false,
      animationData: data,
      audioFactory,
    });
    if (useRaster) {
      // SVG 渲染器同样要打站点的补丁:序列帧逐帧换图、AE 投影、overflow 等都在这里生效
      patchSvgRendererTree((renderAnim as any).renderer);
      // lottie 的图片预载元素(序列帧 720 张)只作缓存、不在画面上:导出期间先从 DOM 摘掉,
      // 这样每帧克隆/序列化的节点数从 ~740 降到 ~20(实测每帧省 ~90ms)
      const svgRoot = (renderAnim as any).renderer?.svgElement as SVGSVGElement | null;
      if (svgRoot) {
        /* ⚠ 必须是**直接子选择器** defs > image(与下方栅格化一致):
         * 预载图片是 <defs> 的直接子节点,而遮罩源图层是 <defs> 里 <g id=…> 的子节点 ——
         * 用后代选择器会把导出实例自己的遮罩源删掉,蒙版随即变空,导出视频里整条蒙版动画直接消失。 */
        svgRoot.querySelectorAll('defs > image').forEach((n) => n.remove());
        // lottie 会把字体 base64(TTF,约 5MB)塞进 <defs><style>:每帧都要白白序列化这 5MB。
        // 文字已经改成位图(见 replaceSvgTextWithGlyphImages),这里直接摘掉;剩下的字体 CSS 只兜底渐变文字,
        // 而且 blob 字体在 <img> 文档里本来就不生效 —— 别把它当成「字体已经内联好了」。
        svgRoot.querySelectorAll('defs > style').forEach((n) => n.remove());
      }
    } else {
      patchExportCanvasRenderer((renderAnim as any).renderer);
    }
    renderLogAppend('INIT', (useRaster ? 'SVG' : 'Canvas') + ' 导出实例就绪 · '
      + Math.round(performance.now() - __loadT0) + 'ms · 独立于预览', 'info');
    // canvas 渲染器:lottie 把 <canvas> 建在容器里,取出它当「动画层」,每帧 drawImage 到合成画布
    let canvas: HTMLCanvasElement | null = null;
    if (!useRaster) {
      canvas = container.querySelector('canvas') as HTMLCanvasElement;
      if (!canvas) throw new Error('无法创建渲染画布');
    }
    // 兼容导出的字体 <style>(只构建一次):主动画 + 弹窗的文字都要能在栅格化时正确排版
    // 整段构建也限时:字体只是画面细节,取不回来就用系统字体渲染,不能让导出等它
    const rasterFontCss = useRaster
      ? await raceTimeout(buildSvgRasterFontCss([...(data?.fonts?.list ?? []), ...(withPopup ? popupData?.fonts?.list ?? [] : [])]), FONT_FETCH_TIMEOUT_MS * 2)
      : null;
    const rasterFontOk = !!rasterFontCss && rasterFontCss !== TIMED_OUT;
    /* 默认用便宜的 blob 版字体样式;发现有文字没能转成位图时,rasterizeSvgFrameToCtx 会自己切到
     * inlineTag(内嵌 data:)—— 那份才是隔离文档里能生效的。两份都只构建一次。 */
    const rasterStyle: RasterStyleState = {
      tag: rasterFontOk ? svgRasterStyleTag((rasterFontCss as RasterFontCss).blob) : '',
      inlineTag: rasterFontOk ? svgRasterStyleTag((rasterFontCss as RasterFontCss).inline) : '',
      usingInline: false,
      warned: false,
    };
    if (useRaster) {
      renderLogAppend('FONT', rasterFontOk
        ? '字体样式就绪 · blob ' + ((rasterFontCss as RasterFontCss).blob.length / 1024).toFixed(1) + 'KB'
          + ' · 备用内嵌 ' + ((rasterFontCss as RasterFontCss).inline.length / 1024).toFixed(1) + 'KB'
        : '字体获取超时 · 本次用系统字体', rasterFontOk ? 'dim' : 'warn');
    }
    // 弹窗合成:导出时若开启弹窗,用同一帧号驱动弹窗渲染器,叠加到主动画之上
    if (withPopup) {
      // 弹窗文字要先注册自带字体(FontFace):否则量文本宽度时用的是系统字体,排版会错位。
      // 字体注册 + document.fonts.ready 都限时:弹窗字体缺失只是字形回退,不该拦住整段导出。
      await raceTimeout(loadEmbeddedFonts(popupData), FONT_FETCH_TIMEOUT_MS);
      popupExportContainer = document.createElement('div');
      popupExportContainer.style.cssText = 'position:fixed;left:-10000px;top:0;width:' + w + 'px;height:' + h + 'px;';
      document.body.appendChild(popupExportContainer);
      popupExportAnim = lottie.loadAnimation({
        container: popupExportContainer,
        renderer: useRaster ? 'svg' : 'canvas',
        rendererSettings: { dpr: 1 },
        loop: false,
        autoplay: false,
        animationData: popupData,
        audioFactory,
      });
      if (useRaster) {
        patchSvgRendererTree((popupExportAnim as any).renderer);
      } else {
        patchExportCanvasRenderer((popupExportAnim as any).renderer);
        popupExportCanvas = popupExportContainer.querySelector('canvas') as HTMLCanvasElement | null;
        if (!popupExportCanvas) throw new Error('无法创建弹窗渲染画布');
      }
      renderLogAppend('INIT', '弹窗渲染器就绪 · 与主动画同帧驱动', 'dim');
    }
    // 合成画布:背景 + 主动画 + 弹窗(透明模式不填充背景,保留 alpha)
    const bg: string | null = wantTransparent ? null : bgColor.value;
    const outCanvas = document.createElement('canvas');
    outCanvas.width = w;
    outCanvas.height = h;
    const octx = outCanvas.getContext('2d');
    if (!octx) throw new Error('无法创建导出画布');
    renderLogAppend('INIT', '合成画布 ' + w + '×' + h + ' · ' + (bg ? '背景 ' + bg : '透明(保留 alpha)'), 'dim');
    if (seqEntries.length) {
      renderLogAppend('SEQ', '逐帧序列 ' + seqEntries.length + ' 条 · 每帧先解码再渲染', 'dim');
    }
    // DEV 调试钩子:把合成画布与动画画布暴露出来,便于在浏览器里逐帧核对导出到底取了什么画面
    if (import.meta.env.DEV) { (window as any).__exportCanvas = outCanvas; (window as any).__exportLottieCanvas = canvas; }
    /* 导出自检:逐帧记录「合成画面」指纹,统计与上一帧完全相同的帧数。
     * 用途:导出后画面看起来只有 30fps 时,先分清是「渲染侧丢了帧」还是
     * 「编码器/播放器把同一帧显示了两次」——自检报重复帧 → 渲染侧问题(有确切帧号);
     * 自检为 0 但播放仍重复 → 编码/播放侧问题(与渲染无关)。 */
    // 自检缩略图 240×135(约 3.2 万像素):把合成帧缩到小图再取像素做指纹,
    // 即便是 4K 帧也只读这么点数据,单帧成本不到 1ms,不会拖慢导出。
    /* 自检要把每帧从 GPU 读回 CPU(getImageData),手机上每帧要几毫秒、还会打断渲染管线,
     * 所以移动端整个跳过 —— 它只是「导出结果看着卡顿」时用来归因的诊断信息,不影响成片。 */
    const wantSelfCheck = !IS_MOBILE;
    const checkCanvas = document.createElement('canvas');
    checkCanvas.width = 240; checkCanvas.height = 135;
    const checkCtx = checkCanvas.getContext('2d', { willReadFrequently: true });
    let prevSig = -1, dupFrames = 0, firstDup = -1, checkedFrames = 0;
    const frameSignature = (src: HTMLCanvasElement): number => {
      if (!wantSelfCheck || !checkCtx) return -1;
      checkCtx.clearRect(0, 0, 240, 135);
      checkCtx.drawImage(src, 0, 0, 240, 135);
      const d = checkCtx.getImageData(0, 0, 240, 135).data;
      let h = 2166136261 >>> 0;
      for (let k = 0; k < d.length; k++) { h ^= d[k]; h = Math.imul(h, 16777619) >>> 0; }
      return h;
    };
    /* 兼容导出时统计「成功/失败」的帧数:全失败说明本机根本栅格化不出这一套 SVG
     * (不是慢,而是画不出来)。连续 3 帧一帧都没成功就抛可读错误,
     * 免得用户对着永远不动的 0% 干等 —— 这是"卡在初始化渲染器"最后一道兜底。 */
    let rasterOkFrames = 0;
    let rasterFailFrames = 0;
    /* 每帧渲染回调,参数 n 是【动画帧号】(可为小数,由 animFrameOf 映射得到):
     * 顺序与 lottie 的 AnimationItem.renderFrame 保持一致 —— 先同步表达式与帧状态,再整帧强制重绘;
     * 主动画与弹窗各渲染一次,然后依次叠到合成画布(透明模式不铺背景,保留 alpha)。
     * 兼容导出时这里换成 SVG 光栅化,下游的编码 / 音频 / 进度完全无感。 */
    const renderFrame = async (n: number, target?: ExportRenderTarget) => {
      /* 并行流水线会给每一路传自己的画布;单路(默认)仍画进共享的 outCanvas,
       * 所以下面的取帧、自检、编码都不需要知道"画到哪块布上"。 */
      const paintCanvas = target ? target.canvas : outCanvas;
      const paintCtx = target ? target.ctx : octx;
      const __t0 = import.meta.env.DEV ? performance.now() : 0;
      /* 渲染器日志:每帧拆成五段 —— M 主渲染 / P 弹窗 / S 序列图(发生在进入这里之前)/
       * R SVG 光栅化 / C 合成;T 是整帧墙钟。只为日志多几次 performance.now(),
       * 不在热路径上做别的重活。 */
      const __rlT0 = performance.now();
      const __seqMs = renderLogPendingSeqMs;
      renderLogPendingSeqMs = 0;
      // 顺序与 lottie 的 AnimationItem.renderFrame 一致:先同步表达式/帧状态,再整帧强制重绘
      const __mainT0 = performance.now();
      syncAnimFrameForExport(renderAnim, n);
      (renderAnim as any).renderer.renderFrame(n, true);
      const __mainMs = performance.now() - __mainT0;
      let __popupMs = 0;
      if (popupExportAnim) {
        const __popupT0 = performance.now();
        syncAnimFrameForExport(popupExportAnim, n);
        (popupExportAnim as any).renderer.renderFrame(n, true);
        __popupMs = performance.now() - __popupT0;
      }
      const __composeT0 = performance.now();
      // 每帧先清空合成画布!!!透明模式之前缺失:历史帧全部叠加进当前帧 = 残影(上一帧不消失)
      paintCtx.clearRect(0, 0, w, h);
      // 动画画布保持透明,背景通过合成画布垫在下方,避免破坏轨道遮罩合成
      if (bg) {
        paintCtx.fillStyle = bg;
        paintCtx.fillRect(0, 0, w, h);
      }
      let __rasterMs = 0;
      if (useRaster) {
        // 兼容导出:把主/弹窗这一帧的 SVG 各自光栅化后叠加(与 SVG 预览完全一致)
        const __rasterT0 = performance.now();
        const mainSvg = (renderAnim as any).renderer?.svgElement as SVGSVGElement | null;
        const mainOk = mainSvg ? await rasterizeSvgFrameToCtx(mainSvg, paintCtx, w, h, rasterStyle) : false;
        if (mainOk) rasterOkFrames++; else rasterFailFrames++;
        if (rasterOkFrames === 0 && rasterFailFrames >= 3) {
          throw new Error('本机无法把这个动画的 SVG 帧转成位图(前 3 帧都失败):'
            + '该动画含共用轨道遮罩,手机上必须逐帧光栅化,而当前浏览器在这个环节没有响应。'
            + '请改用电脑上的 Chrome / Edge 导出,或换一个不含共用轨道遮罩的动画。');
        }
        const popupSvg = popupExportAnim ? ((popupExportAnim as any).renderer?.svgElement as SVGSVGElement | null) : null;
        if (popupSvg) await rasterizeSvgFrameToCtx(popupSvg, paintCtx, w, h, rasterStyle);
        __rasterMs = performance.now() - __rasterT0;
        // DEV 性能统计:把光栅化耗时(rasterMs)与整帧耗时(totalMs)累计到 window.__exportStats,
        // 便于在控制台快速判断导出瓶颈在渲染还是在编码;生产构建里这段会被摇掉。
        if (import.meta.env.DEV) {
          const st = (window as any).__exportStats || ((window as any).__exportStats = { frames: 0, rasterMs: 0, totalMs: 0 });
          st.rasterMs += __rasterMs;
        }
      } else {
        paintCtx.drawImage(canvas as HTMLCanvasElement, 0, 0);
        if (popupExportCanvas) paintCtx.drawImage(popupExportCanvas, 0, 0);
      }
      const __composeMs = Math.max(0, performance.now() - __composeT0 - __rasterMs);
      if (import.meta.env.DEV) {
        const st = (window as any).__exportStats || ((window as any).__exportStats = { frames: 0, rasterMs: 0, totalMs: 0 });
        st.frames += 1;
        st.totalMs += performance.now() - __t0;
      }
      // 自检指纹(240×135 缩放哈希,每帧 <1ms)
      const sig = frameSignature(paintCanvas);
      if (sig !== -1) {
        if (prevSig === sig) {
          dupFrames++;
          if (firstDup < 0) {
            firstDup = checkedFrames;
            /* 重复帧是本项目排障时最关心的一件事:第一次出现就写进日志,带帧号。 */
            renderLogAppend('WARN', '第 ' + (checkedFrames + 1) + ' 帧与上一帧画面相同', 'warn');
          }
        }
        prevSig = sig;
        checkedFrames++;
      }
      renderLogFrameTick({
        mainMs: __mainMs,
        popupMs: __popupMs,
        seqMs: __seqMs,
        rasterMs: __rasterMs,
        composeMs: __composeMs,
        totalMs: performance.now() - __rlT0,
        hasPopup: !!popupExportAnim,
        hasSeq: seqEntries.length > 0,
        useRaster,
      });
      /* 距上次让路超过 100ms 就让出一次,浏览器才有机会把刚追加的日志行画出来。
       * 只在日志仍在跑(导出中)时让 —— 终态之后不该再为它拖慢收尾。 */
      const __paintNow = performance.now();
      if (renderLogActive && __paintNow - renderLogLastYieldAt >= RENDER_LOG_PAINT_MS) {
        renderLogLastYieldAt = __paintNow;
        await renderLogYield();
      }
    };
    // 各导出函数统一从合成画布取帧:它们只管编码与封装,不关心画面上叠了哪些图层
    const srcCanvas = outCanvas;
    /* 兼容录制的目标尺寸:手机把 4K 宽的合成压到 1080p 级再录(见 exportVideoRecorder 顶部注释)。
     * 桌面端不缩放 —— 既有录制备份的行为保持不变。 */
    const recCaptureTarget = (() => {
      if (!IS_MOBILE) return undefined;
      const s = Math.min(1, 1920 / w, 1080 / h);
      if (s >= 1) return undefined;
      return { width: evenDim(w * s), height: evenDim(h * s) };
    })();
    /* 兼容录制的统一入口:先按平台默认取帧方式录一遍;若判定"只录到静止画面"
     * (BlankCaptureError),自动换另一种取帧方式再录一次。
     * 手机上默认 auto —— 老 WebView 的 requestFrame 可能形同无效,实测会产出纯色视频;
     * 桌面默认 manual —— 保持既有行为,帧间绝不掺入浏览器的中间态。 */
    /* 录制实际输出的帧率(渲染跟不上时会自动降帧),用于浮层标题与完成提示 */
    let recorderOutputFps = 0;
    const runRecorderGuarded = async (onProgress: (p: number, detail?: string) => void) => {
      /* 实时录制没有目标码率:提前把体积预言换成"不预估",而不是继续挂着 MP4 的旧估算。 */
      setExportFileMeta(w + '×' + h + ' · ' + fr + 'fps · ' + totalFrames + ' 帧 · 实时录制,体积取决于编码速度');
      const modes: CaptureMode[] = IS_MOBILE ? ['auto', 'manual'] : ['manual', 'auto'];
      let lastErr: unknown = null;
      for (const mode of modes) {
        try {
          const rr = await exportVideoRecorder(srcCanvas, renderFrame, totalFrames, fr, onProgress, animFrameOf, recCaptureTarget, mode);
          // 录制被拉长(渲染慢)时,把原因带到完成提示里,而不是让用户对着长片猜
          if (rr.slowNote) fallbackNote = (fallbackNote ? fallbackNote : '') + rr.slowNote;
          if (rr.outputFps && rr.outputFps !== fr) {
            recorderOutputFps = rr.outputFps;
            fallbackNote += ' · 本机渲染跟不上 ' + fr + 'fps,已按 ' + rr.outputFps + 'fps 输出(时长正确)';
          }
          return rr;
        } catch (e) {
          if (!(e instanceof BlankCaptureError)) throw e;
          lastErr = e;
          renderLogAppend('REC', '取帧方式 ' + mode + ' 只拿到静止画面 · 换另一种方式重录', 'warn');
          usedRecorder = true;
        }
      }
      /* 两种取帧方式都只拿到静止画面:这台设备的画布录制确实没把动画采进去。
       * 给出可执行的下一步,而不是把一段纯色视频当成成功交付。 */
      throw new Error('兼容录制在这台设备上只拿到静止画面(两种取帧方式都试过):'
        + '本机 WebView 的画布录制没有把动画采进去。请先把「Android System WebView」更新到最新版再试,'
        + '或在电脑上的 Chrome / Edge 导出。原始信息:' + (lastErr instanceof Error ? lastErr.message : String(lastErr)));
    };

    // 走兼容录制(本机没有 H.264 编码器)时,尾部文案要换一套说法
    let usedRecorder = false;
    let recorderHasAudio = false;
    /* 走降级路时的一句补充说明(编码器拒绝 / 降档重试),追加到完成提示里,
     * 让用户知道「这次成片为什么和平时不一样」,而不是只看到一条成功。 */
    let fallbackNote = '';
    /* 最后一次「有音效却没能进成片」的兜底标记:只有 AAC 不可用、兼容录制也不可用时才会置位。
     * 完成提示要如实告诉用户这段视频没有声音,而不是让人以为设备坏了。 */
    let silentAudioForced = false;

    /* 并行导出并发度:设置页的偏好 + 本机核数 / 内存(见 src/export-threads.ts)。
     * SVG 逐帧光栅化会在异步解码期间继续改写同一棵 DOM,不能跨帧并行,那条路固定 1 路;
     * Canvas 路径按并发度开"渲染 / 位图 / 编码"流水线。手机端恒为 1(稳定优先)。 */
    const exportPrefs = loadSettings();
    const exportConcurrency = resolveExportConcurrency({
      pref: exportPrefs.exportThreads,
      parallel: exportPrefs.exportParallel,
      mobile: IS_MOBILE,
    });
    const exportLanes = useRaster ? 1 : exportConcurrency.lanes;
    const concurrencyNote = describeConcurrency(exportConcurrency)
      + (useRaster ? ' · SVG 逐帧光栅化按单路执行' : '');
    renderLogAppend('PIPE', concurrencyNote, 'dim');
    /* 同时落一条用户日志:远程排障时"这次导出开了几路、为什么"必须能从日志文件里查到,
     * 而不是只能在导出浮层还开着的时候看一眼。 */
    logs.info('导出', '并发度 · ' + concurrencyNote);

    /* 格式分发 —— 每条路都要能在手机上走通:
     *  AVI + 透明   → 无压缩 BGRA,不经过编码器(手机上的内存护栏见上方 dibBytes 那段);
     *  AVI + 非透明 → 有方案走 H.264,方案被拒或压根没有就退 MJPEG 兼容格式(老浏览器也能出片);
     *  MP4         → H.264 是唯一通路:先按方案导,被拒时自动降一档重试,
     *                完全没有可用方案时改走 MediaRecorder 兼容录制(录出 MP4 或 WebM,手机上能直接播)。 */
    const onAviH264 = (p: number, detail?: string) => {
      updateExportProgress(p, '正在导出 AVI(H.264)', detail ?? '');
      setStatus('导出 AVI(H.264): ' + p + '%');
    };
    const onMjpeg = (p: number, detail?: string) => {
      updateExportProgress(p, '正在导出 AVI(MJPEG 兼容格式)', detail ?? '');
      setStatus('导出 AVI(MJPEG): ' + p + '%');
    };
    const onMp4 = (p: number, detail?: string) => {
      updateExportProgress(p, usedRecorder ? '正在兼容录制' : '正在导出 MP4(H.264)', detail ?? '');
      setStatus((usedRecorder ? '兼容录制: ' : '导出 MP4: ') + p + '%');
    };

    /* AVI 自封装只支持 avc1(见 h264Strf):VP9 方案对 AVI 无效,按「没有可用方案」处理,
     * 由下面的 else 分支退到 MJPEG —— 那是对老内核最稳的一条路。 */
    const aviPlan = plan && plan.family === 'avc' ? plan : null;
    if (format === 'avi') {
      if (wantTransparent) {
        await exportVideoAvi(data, srcCanvas, renderFrame, totalFrames, fr, (p, detail) => {
          updateExportProgress(p, '正在导出透明 AVI(无压缩)', detail ?? '');
          setStatus('导出透明 AVI(无压缩): ' + p + '%');
        }, 'dib', animFrameOf);
      } else if (aviPlan) {
        try {
          await exportVideoAviH264(data, srcCanvas, renderFrame, framesOfPlan(aviPlan), aviPlan.fps, onAviH264, aviPlan, animFrameOfPlan(aviPlan));
        } catch (e) {
          // 取消照原样抛出;只有「本机编不了这个尺寸」才降级到 MJPEG
          if (!(e instanceof EncoderConfigError)) throw e;
          updateExportProgress(0, 'H.264 编码不可用,改用兼容格式(MJPEG)…', (e as Error).message);
          exportFormatTag.textContent = 'AVI · MJPEG 兼容格式 · ' + fr + 'fps' + popupTag;
          setExportFileMeta(w + '×' + h + ' · ' + fr + 'fps · ' + totalFrames + ' 帧 · MJPEG,体积取决于画面复杂度');
          setRenderLogTotal(totalFrames);
          await exportVideoAvi(data, srcCanvas, renderFrame, totalFrames, fr, onMjpeg, 'mjpeg', animFrameOf);
        }
      } else {
        updateExportProgress(0, '本机没有可用的 H.264 编码器,改用兼容格式(MJPEG)…', encodeSupportSummary());
        exportFormatTag.textContent = 'AVI · MJPEG 兼容格式 · ' + fr + 'fps' + popupTag;
        setExportFileMeta(w + '×' + h + ' · ' + fr + 'fps · ' + totalFrames + ' 帧 · MJPEG,体积取决于画面复杂度');
        setRenderLogTotal(totalFrames);
        await exportVideoAvi(data, srcCanvas, renderFrame, totalFrames, fr, onMjpeg, 'mjpeg', animFrameOf);
      }
    } else if (format === 'prores') {
      /* MOV(ProRes):纯 WASM 编码,不依赖 WebCodecs / 系统编码器,也没有降级路径 ——
       * 编码器加载失败或内存不足会直接以可读错误抛出,由外层统一收尾。 */
      const onProRes = (p: number, detail?: string) => {
        updateExportProgress(p, '正在导出 MOV(ProRes ' + proresProfile.label + (wantTransparent ? ' 透明' : '') + ')', detail ?? '');
        setStatus('导出 MOV(ProRes): ' + p + '%');
      };
      await exportVideoProRes(data, srcCanvas, renderFrame, totalFrames, fr, onProRes,
        proresProfile.id, proresW, proresH, animFrameOf, { lanes: exportLanes, transparent: wantTransparent });
    } else if (plan) {
      try {
        await exportVideoMp4(data, srcCanvas, renderFrame, framesOfPlan(plan), plan.fps, onMp4, plan, animFrameOfPlan(plan), { lanes: exportLanes });
      } catch (e) {
        if (e instanceof AudioCodecUnavailableError) {
          /* 本机有 H.264、却没有可用的 AAC 音频编码器:MP4 容器装不了 PCM 音轨,
           * 与其静默导出一段无声 MP4,不如改走「兼容录制 + 音轨」——录出来仍是有声视频
           * (MP4 或 WebM)。录制也不可用时才退回无声 MP4,并在完成提示里写明。 */
          updateExportProgress(0, '本机没有可用的 AAC / Opus 音轨编码器,改用兼容录制(含音轨)…', (e as Error).message);
          exportFormatTag.textContent = '兼容录制(含音轨) · ' + fr + 'fps' + popupTag;
          usedRecorder = true;
          /* 录制走的是「原始帧率逐帧渲染」,与 plan 的输出帧数不同,终端重新计数。 */
          setRenderLogTotal(totalFrames);
          try {
            const rr = await runRecorderGuarded(onMp4);
            recorderHasAudio = rr.hasAudio;
            exportFormatTag.textContent = '兼容录制(' + (rr.hasAudio ? '含音轨' : '无音轨') + ') · ' + (recorderOutputFps || fr) + 'fps' + popupTag;
          } catch (recErr) {
            updateExportProgress(0, '兼容录制也不可用,本次导出无声 MP4…', (recErr as Error).message);
            // 最终产物是无声 MP4,不是录制件:进度文案与完成提示都要按 MP4 来说
            usedRecorder = false;
            exportFormatTag.textContent = formatLabel + ' · 无音轨(本机无法编码音频)';
            setRenderLogTotal(framesOfPlan(plan));
            await exportVideoMp4(data, srcCanvas, renderFrame, framesOfPlan(plan), plan.fps, onMp4, plan, animFrameOfPlan(plan), { allowSilentAudio: true, lanes: exportLanes });
            silentAudioForced = true;
          }
        } else if (e instanceof EncoderConfigError) {
          /* 少数浏览器会先答「支持」再在 configure / encode 时拒绝(见 H.264 选级那段注释)。
           * 老内核(安卓 WebView 103 一类)上更常见的是「一喂帧就 EncodingError」——
           * 以前这种情况直接抛给用户,提示里只有一句 EncodingError,等于"导不出来"。
           * 现在两步:先按更低一档重来一次;仍失败就改走兼容录制(它不经过 WebCodecs 编码器)。 */
          renderLogAppend('ENC', (plan.family === 'hevc' ? 'HEVC' : plan.family === 'vp9' ? 'VP9' : 'H.264')
            + ' 编码失败 · ' + mediaErrorText(e), 'warn');
          const lowerScale = Math.max(0.2, plan.scale * 0.7);
          /* 走到这里 format 只可能是 MP4(AVI 在 aviPlan 分支里,ProRes 不走 WebCodecs) */
          let lower = await resolveVideoPlan(w, h, fr, lowerScale);
          /* 硬件加速报错时换分辨率没用(加速器初始化失败是全局的),要换的是 hint:
           * 去掉 prefer-hardware 让 Chromium 自选软件编码器;HEVC 只有硬件路径,一并退回 H.264。 */
          if (lower && plan.hardwareAcceleration === 'prefer-hardware') {
            if (lower.family === 'hevc') lower = await resolveH264Plan(w, h, fr, lowerScale);
            if (lower) lower = { ...lower, hardwareAcceleration: undefined, probeEncodeMs: undefined };
          }
          let recovered = false;
          if (lower && (lower.width < plan.width || lower.height < plan.height)) {
            updateExportProgress(0, '编码器拒绝了 ' + plan.width + '×' + plan.height + ',正在按 ' + lower.width + '×' + lower.height + ' 重试…', mediaErrorText(e));
            exportFormatTag.textContent = formatLabel + ' → ' + lower.width + '×' + lower.height + '@' + lower.fps + '(重试)';
            setRenderLogTotal(framesOfPlan(lower));
            try {
              await exportVideoMp4(data, srcCanvas, renderFrame, framesOfPlan(lower), lower.fps, onMp4, lower, animFrameOfPlan(lower), { lanes: exportLanes });
              recovered = true;
            } catch (retryErr) {
              if (retryErr instanceof ExportCancelledError) throw retryErr;
              renderLogAppend('ENC', '降档重试仍失败 · ' + mediaErrorText(retryErr), 'warn');
              e = retryErr;
            }
          }
          if (!recovered) {
            updateExportProgress(0, '本机编码器不稳定,改用兼容录制…', mediaErrorText(e));
            exportFormatTag.textContent = '兼容录制(含音轨) · ' + fr + 'fps' + popupTag;
            usedRecorder = true;
            fallbackNote = ' · 本机 H.264 编码器拒绝了该规格,已改用兼容录制';
            setRenderLogTotal(totalFrames);
            const rr = await runRecorderGuarded(onMp4);
            recorderHasAudio = rr.hasAudio;
            exportFormatTag.textContent = '兼容录制(' + (rr.hasAudio ? '含音轨' : '无音轨') + ') · ' + (recorderOutputFps || fr) + 'fps' + popupTag;
          }
        } else {
          throw e;
        }
      }
    } else {
      usedRecorder = true;
      updateExportProgress(0, '本机没有可用的 H.264 编码器,改用兼容录制…', encodeSupportSummary());
      // 浮层标题如实反映真实路径:这条录出来可能是 MP4,也可能是 WebM;音轨成不成以录制结果为准
      exportFormatTag.textContent = '兼容录制' + (findAudioAsset() ? '(含音轨)' : '(无音轨)') + ' · ' + fr + 'fps' + popupTag;
      setRenderLogTotal(totalFrames);
      const rr = await runRecorderGuarded(onMp4);
      recorderHasAudio = rr.hasAudio;
      exportFormatTag.textContent = '兼容录制(' + (rr.hasAudio ? '含音轨' : '无音轨') + ') · ' + (recorderOutputFps || fr) + 'fps' + popupTag;
    }
    /* 重复帧占比很高(如约一半)时,更可能是「动画内容本身按 30fps 更新」:
     * 表达式里做时间量化(posterizeTime(30)、Math.floor(time*30)/30 等)、
     * 或 AE 里按半速/步进打的关键帧,都会让 60fps 视频每隔一帧才换一次画面。 */
    const dupNote = !wantSelfCheck
      ? ' · 移动端已跳过逐帧自检'
      : dupFrames === 0
        ? ' · 自检:未发现重复帧'
        : ' · 自检:' + dupFrames + '/' + checkedFrames + ' 帧与上一帧完全相同' + (firstDup >= 0 ? '(首处 #' + firstDup + ')' : '')
          + '(画面静止段或运动极慢时属正常,不代表导出丢帧)';
    /* 手机的落点就是系统相册(MediaStore),不再需要「保存到手机」那个按钮 ——
     * Android WebView 不支持 Web Share,那个按钮在手机上本来也是隐藏的。 */
    const saveTip = IS_MOBILE
      ? '正在写入手机相册,完成后可直接在图库 / 相册里看到。'
      : '文件已开始下载';
    const recNote = (silentAudioForced
      ? ' · 本机无法编码或录制音频,本次成片没有声音'
      : usedRecorder
        ? ' · 兼容录制模式(' + (recorderHasAudio ? '含音轨' : '无音轨') + ',时长可能与原动画略有出入)'
        : '') + fallbackNote;
    /* 编码结束、还没落盘:先把这一行切到"正在写入",别让它停在上一次的百分比上。
     * 桌面端的落盘是异步的(saveBlobViaDesktop → 主进程写文件),完成后会由
     * downloadBlob 里的 markExportFileSaved 改成「已保存 + 真实体积」。 */
    if (!exportFile.hidden) {
      exportFile.classList.add('is-done');
      exportFilePct.textContent = '写入中';
    }
    finishExportOverlay('done', '导出成功', saveTip + dupNote + recNote);
    setStatus('导出完成' + dupNote);
  // 取消与失败分开处理:取消是用户主动行为,静默收尾即可;失败要打完整堆栈并回显可读原因
  } catch (e) {
    if (e instanceof ExportCancelledError) {
      finishExportOverlay('cancel', '已取消导出', '未生成文件');
      setStatus('导出已取消');
    } else {
      console.error('[导出错误]', (e as Error).stack || e);
      // DOMException 的 message 对用户没有信息量(典型:一句 "EncodingError"),换成「是什么 + 怎么办」
      const msg = readableExportError(e);
      /* 编码相关的失败额外附一行本机能力摘要:远程排障时(用户截图发过来)
       * 一眼就能分清是「浏览器没有 WebCodecs」「不是安全上下文」还是「编码器不认这个分辨率」。 */
      const hint = /H\.264|编码|WebCodecs/.test(msg) ? ' · 本机:' + encodeSupportSummary() : '';
      finishExportOverlay('error', '导出失败', msg + hint);
      setStatus('导出失败: ' + msg, true);
    }
  // 收尾(成功 / 失败 / 取消都会走到):释放字体 blob URL、销毁导出专用渲染器与容器、解除按钮锁,
  // 并恢复导出前的预览播放状态(导出开始时被主动暂停,见 previewWasPlaying)。
  } finally {
    releaseSvgRasterFontBlobUrls();
    // 栅格化用的图片 data URI 缓存(黑潮爆破这类动画几十 MB)在这里释放,否则连续导出会把内存堆爆
    releaseSvgRasterImageCache();
    if (renderAnim) { try { renderAnim.destroy(); } catch { /* ignore */ } }
    if (container) container.remove();
    if (popupExportAnim) { try { popupExportAnim.destroy(); } catch { /* ignore */ } }
    if (popupExportContainer) popupExportContainer.remove();
    // 恢复导出前的预览播放状态(含音频)
    if (previewWasPlaying && anim) { try { anim.play(); } catch { /* ignore */ } }
    releaseExportWakeLock();
    /* 到这里导出真的结束了:停掉进度心跳,否则它会继续每秒重写 detail
     * (把「导出完成」后面的说明文字覆盖成「已用时 Ns」)。 */
    stopExportHeartbeat();
    exportHeartbeatStart = 0;
    exporting = false;
    btnExport.disabled = false;
  }
}

// 导出按钮:所有选项(格式 / 透明 / 背景色 / 弹窗)都在 exportVideo 内部实时读取
btnExport.addEventListener('click', exportVideo);

/* ==================== 动画选择器(顶栏触发器 + 画廊浮层) ====================
 *
 * 要改选择动画的界面,只有三个地方需要看:
 *   1) 动画有哪些、各自叫什么/什么编号/什么规格  —— 文件上方的 ANIMATIONS 注册表
 *      (新增动画只加一项,编号自动分配;编号规则见注册表后面的「动画编号」段);
 *   2) 动态部分(卡片怎么生成、搜索/键盘怎么响应) —— 就是本区块,函数顺序如下;
 *   3) 外观(尺寸、配色、动效) —— style.css 里「动画画廊」那一段(以 .anim-picker / .ap- 开头)。
 * 骨架(搜索框、网格容器、底部提示)在 index.html 的 #animPicker 里,id 与本区块的 DOM 引用一一对应。
 *
 * 本区块的阅读顺序:
 *   DOM 引用 → 「最近使用」读写 → 卡片规格(含实测校准)→ 过滤排序 → 渲染卡片 →
 *   键盘光标 → 顶栏触发器同步 → 开/关/选中 → 事件绑定 → 初始化
 *
 * 设计取向是「薄」:没有分组、没有收藏、没有简介。打开就是一份按「最近用过的在前」
 * 排好的完整列表 —— 多数时候第一眼就是想要的,点一下即走;要精确定位就直接打字过滤。
 * 键盘全程不用挪焦点(打开即聚焦搜索框),方向键 / Enter / 数字 1–9 都能直接用。
 *
 * 顶栏那条隐藏的原生 select(#selAnim)是给历史校验脚本用的程序化切换入口,
 * 它的 options 由本区块末尾按注册表生成,不要删。
 *
 * 常见改动从哪儿下手:
 *   • 卡片大小 / 一屏放几张        → style.css 的 .ap-grid(grid-template-columns 里的最小列宽)
 *   • 卡片上显示哪些信息           → renderAnimGallery 里拼卡片 HTML 的那段 + 注册项的 meta
 *   • 卡片上的编号 / 编号规则      → 注册表后面的「动画编号」段(animNoText 负责显示,assignAnimNos 负责分配)
 *   • 排序规则                     → animVisibleList 末尾的 sort
 *   • 新增/修改快捷键              → 下面「画廊内的键盘」那个 document keydown
 *   • 面板标题文案                 → renderAnimGallery 末尾写 animPickerSub 的那两行
 *   • 去掉搜索框                   → 删 index.html 里的 .ap-search、本区块的 animSearch /
 *                                    animSearchClear 两个 DOM 引用,以及它们的 input / click 监听
 */
const animTrigger = $<HTMLButtonElement>('animTrigger');
const animTriggerName = $<HTMLElement>('animTriggerName');
const animTriggerMeta = $<HTMLElement>('animTriggerMeta');
const animTriggerCount = $<HTMLElement>('animTriggerCount');
const animPicker = $<HTMLDivElement>('animPicker');
const animPickerBackdrop = $<HTMLDivElement>('animPickerBackdrop');
const animPickerClose = $<HTMLButtonElement>('animPickerClose');
const animPickerSub = $<HTMLElement>('animPickerSub');
const animSearch = $<HTMLInputElement>('animSearch');
const animSearchClear = $<HTMLButtonElement>('animSearchClear');
const animGrid = $<HTMLDivElement>('animGrid');
const animPickerBody = $<HTMLDivElement>('animPickerBody'); // 网格的滚动容器(滚轮转发用)
const animEmpty = $<HTMLDivElement>('animEmpty');
const animEmptyText = $<HTMLElement>('animEmptyText');
const selAnim = $<HTMLSelectElement>('selAnim'); // 兼容层:程序化切换入口

/* 「最近使用」:只存 key 数组,没有任何界面元素 —— 用过的动画下次打开就排在前面,
 * 属于纯自动的顺手优化,用户不需要关心也不需要操作。localStorage 不可用时静默降级。 */
const ANIM_PREFS_KEY = 'dfa.animPicker.v1';
let animRecent: string[] = [];
function loadAnimPrefs() {
  try {
    const raw = localStorage.getItem(ANIM_PREFS_KEY);
    const p = raw ? (JSON.parse(raw) as { recent?: unknown }) : {};
    // 只保留注册表里还存在的 key:删掉一套动画后,残留的脏数据不会影响排序
    animRecent = (Array.isArray(p.recent) ? p.recent : [])
      .filter((k): k is string => typeof k === 'string' && !!animDef(k));
  } catch {
    animRecent = [];
  }
}
function saveAnimPrefs() {
  try { localStorage.setItem(ANIM_PREFS_KEY, JSON.stringify({ recent: animRecent })); } catch { /* 忽略 */ }
}
/* 切换成功后把该动画提到「最近使用」最前(只留 3 个,避免最近列表无限膨胀) */
function noteAnimUsed(key: string) {
  animRecent = [key, ...animRecent.filter((k) => k !== key)].slice(0, 3);
  saveAnimPrefs();
}

/* 载入过的动画用实测值校准卡片上的规格(注册表里的声明值只要求大致准确):
 * 换掉某套动画的 JSON 之后,只要进过一次,画廊显示的就是真实尺寸/帧率。
 * 总帧数对「时长可调」的动画(exposed)不校准 —— 它会随用户拖时长滑杆变化,不代表这套动画本身多长。 */
const animMeasured = new Map<string, { w: number; h: number; fps: number; frames?: number }>();
function measureAnim(def: AnimDef) {
  const d = def.data();
  if (!d) return;
  const prev = animMeasured.get(def.key);
  animMeasured.set(def.key, {
    w: Number(d.w) || def.meta.w,
    h: Number(d.h) || def.meta.h,
    fps: Number(d.fr) || def.meta.fps,
    frames: def.caps.timing ? prev?.frames : ((Number(d.op) || 0) - (Number(d.ip) || 0) || def.meta.frames),
  });
}
function animMetaOf(def: AnimDef) {
  const m = def.meta;
  const x = animMeasured.get(def.key);
  return {
    tags: m.tags, accent: m.accent, features: m.features,
    w: x?.w ?? m.w, h: x?.h ?? m.h, fps: x?.fps ?? m.fps,
    // frames 校准后可能为 undefined(时长可调且还没测过),回落到声明值
    frames: x?.frames ?? m.frames,
  };
}
/* 时长 = 总帧数 / 帧率,保留两位再去掉多余的 0(10.15s / 6s) */
function animDurationLabel(frames: number, fps: number) {
  if (!frames || !fps) return '—';
  return String(Number((frames / fps).toFixed(2))) + 's';
}

/* 画廊的临时状态:搜索词 / 键盘光标位置 */
let animQuery = '';
let animCursor = 0;
let animLastFocus: HTMLElement | null = null;

/* 画廊是否"逻辑上打开"。
 * 关掉时先播 140ms 退场动画再设 hidden,所以不能直接读 hidden —— 那 140ms 里
 * 键盘处理与重复点击会看到一个"还开着"的画廊。 */
let animPickerClosing = false;
let animPickerCloseTimer: number | undefined;
/** 画廊打开期间的焦点防线(见 holdFocusInside);关闭时先释放再交还焦点。 */
let releaseAnimPickerFocus: (() => void) | null = null;
function animPickerOpen() { return animPickerClosing ? false : !animPicker.hidden; }

/* 过滤 + 排序:搜索命中 → 最近用过的排前面(其余保持注册表顺序)。
 * 排序只用「最近使用」,没有收藏、没有分组 —— 打开就按最可能想要的顺序摆好,不需要用户先做任何筛选。 */
function animVisibleList(): AnimDef[] {
  const q = animQuery.trim().toLowerCase();
  const hit = ANIMATIONS.filter((def) => {
    if (!q) return true;
    const m = animMetaOf(def);
    /* 编号也进搜索词:输入 3 / 003 / #003 都能过滤到那一套。
     * 三种写法都给,是因为有人按序号记、有人按"编号"记(带 # 的那串是界面上的写法)。 */
    const noValue = typeof def.no === 'number' ? String(def.no) : '';
    const noText = animNoText(def.no);
    return [def.label, def.key, noValue, noText, noText.replace('#', ''), ...m.tags, ...m.features]
      .join(' ').toLowerCase().includes(q);
  });
  return hit.slice().sort((a, b) => {
    const ra = animRecent.indexOf(a.key);
    const rb = animRecent.indexOf(b.key);
    const ka = ra < 0 ? animRecent.length + ANIMATIONS.indexOf(a) : ra;
    const kb = rb < 0 ? animRecent.length + ANIMATIONS.indexOf(b) : rb;
    return ka - kb;
  });
}

/* 重画卡片网格。整段重写 innerHTML:卡片数量、排序、选中态都随一次交互整体变化,
 * 逐个打补丁反而更容易漏(与侧栏各列表同一套做法);事件用委托挂在容器上,不随重画失效。 */
function renderAnimGallery() {
  const list = animVisibleList();
  const searching = animQuery.trim().length > 0;
  animGrid.classList.toggle('is-searching', searching);
  animGrid.innerHTML = list.map((def, i) => {
    const m = animMetaOf(def);
    const isCurrent = def.key === currentAnimKey;
    const specs = m.w + '×' + m.h +
      '<i>·</i>' + m.fps + 'fps' +
      '<i>·</i>' + animDurationLabel(m.frames, m.fps);
    const feats = m.features.slice(0, 2)
      .map((f) => '<span class="ap-feat">' + esc(f) + '</span>')
      .concat(def.audioUrl ? ['<span class="ap-feat is-audio">含音效</span>'] : ['<span class="ap-feat is-mute">无音效</span>'])
      .join('');
    /* 序号角标就是「数字键直选」的提示:只给前 9 张编号(键盘就只认 1–9),
     * 搜索态下整体隐藏(见 CSS 的 .is-searching),因为那时数字键是搜索输入而不是快捷键。 */
    const num = (!searching && i < 9) ? '<span class="ap-card-num">' + (i + 1) + '</span>' : '';
    /* 唯一编号是另一件事:它不随排序 / 搜索 / 增删变化(见「动画编号」段),
     * 所以放在名称行右侧,搜索态下也照常显示(按编号搜完还要能对号)。 */
    const noText = animNoText(def.no);
    // 悬停提示 = 动作 + 编号 + 快捷键,无需去底部找说明
    const tip = isCurrent
      ? '「' + def.label + '」正在编辑中 · 编号 ' + noText
      : '切换到「' + def.label + '」· 编号 ' + noText + (num ? '(数字键 ' + (i + 1) + ')' : '');
    /* 卡片不再按动画注入各自的强调色(--ap-accent/--ap-glow 已移除):
     * 界面只有一族中性灰 + 一个交互色,八张卡片各染一色属于装饰性用色,
     * 也会让"当前选中"这一状态失去唯一的视觉表达。没有预览图时用 .ap-card-cover 的底纹兜底。 */
    return '<article class="ap-card' + (isCurrent ? ' is-current' : '') +
      '" data-key="' + esc(def.key) + '" data-no="' + esc(noText) + '">' +
      /* data-df-native:整张卡片是点击面,不是一个"按钮"控件,不升级成 Fluent 按钮
       * (Fluent 按钮的最小宽度与内边距会撑破卡片网格)。悬停/焦点态由 .ap-card-* 样式负责。 */
      '<button type="button" data-df-native class="ap-card-pick" data-pick="' + esc(def.key) + '" title="' + esc(tip) + '">' +
      '<span class="ap-card-cover">' +
      (def.poster ? '<img src="' + esc(def.poster) + '" alt="" loading="lazy" decoding="async" />' : '') +
      num +
      (isCurrent ? '<span class="ap-card-badge">当前</span>' : '') +
      '</span>' +
      '<span class="ap-card-info">' +
      '<span class="ap-card-title">' +
      '<span class="ap-card-name">' + esc(def.label) + '</span>' +
      /* aria-label 用「编号 3」而不是裸的 #003:读屏念出来是"编号 3",不是"井号零零三" */
      '<span class="ap-card-no" title="编号 ' + esc(noText) + '" aria-label="编号 ' + esc(String(def.no ?? '')) + '">' + esc(noText) + '</span>' +
      '</span>' +
      '<span class="ap-card-specs">' + specs + '</span>' +
      '<span class="ap-card-feats">' + feats + '</span>' +
      '</span>' +
      '</button>' +
      '</article>';
  }).join('');
  const total = ANIMATIONS.length;
  animEmpty.hidden = list.length > 0;
  if (!list.length) animEmptyText.textContent = '没有匹配「' + animQuery + '」的动画';
  animPickerSub.textContent = list.length === total
    ? '共 ' + total + ' 套动画 · 点卡片任意位置即可切换'
    : '匹配 ' + list.length + ' / ' + total + ' 套动画';
  animSearchClear.hidden = !animQuery;
  animCursor = Math.min(animCursor, Math.max(0, list.length - 1));
  paintAnimCursor();
}

/* 键盘光标:给当前卡片加 .is-cursor 外描边(点卡片切换,方向键只是移动焦点) */
function animCardEls(): HTMLElement[] {
  return Array.from(animGrid.querySelectorAll<HTMLElement>('.ap-card'));
}
function paintAnimCursor(focus = false) {
  animCardEls().forEach((el, i) => {
    const on = i === animCursor;
    el.classList.toggle('is-cursor', on);
    if (on && focus) {
      el.querySelector<HTMLButtonElement>('.ap-card-pick')?.focus();
      el.scrollIntoView({ block: 'nearest' });
    }
  });
}
/* 网格列数:靠首行卡片的 offsetTop 归组算出来,不依赖 CSS 里写死的断点 */
function animGridColumns(): number {
  const cards = animCardEls();
  if (cards.length < 2) return 1;
  const top = cards[0].offsetTop;
  let n = 0;
  for (const c of cards) { if (c.offsetTop === top) n++; else break; }
  return Math.max(1, n);
}
function moveAnimCursor(delta: number) {
  const n = animCardEls().length;
  if (!n) return;
  animCursor = Math.max(0, Math.min(n - 1, animCursor + delta));
  paintAnimCursor(true);
}

/* 顶栏触发器上的一次"换片"提示动效。
 * 只在**切换动画**时播(首屏首次同步不播):切换是个跨面板的状态变化,
 * 用户需要确认"真的换了",而不是等侧栏刷完才发现。时长 200ms,见 style.css 的 df-swap-*。
 * 只用 class 触发 CSS 动画,不引第三方动画库;重复触发时先移除再强制重排,保证能重播。 */
let animTriggerSwapTimer: number | undefined;
function pulseAnimTriggerOnce() {
  animTrigger.classList.remove('is-switching');
  void animTrigger.offsetWidth; // 强制重排,让同名动画可以重新开始
  animTrigger.classList.add('is-switching');
  window.clearTimeout(animTriggerSwapTimer);
  animTriggerSwapTimer = window.setTimeout(() => animTrigger.classList.remove('is-switching'), 260);
}

/* 顶栏触发器与兼容 select 的同步:名称 / 编号 / 规格 / 总数都来自当前注册项。
 * 只写值、不带动效 —— 动效由下面的 syncAnimTrigger() 负责,这样"首屏不播动效"是一句显式的话。 */
function writeAnimTrigger() {
  const def = animDef();
  if (!def) return;
  const m = animMetaOf(def);
  animTriggerName.textContent = def.label;
  /* 编号放在第二行(规格)最前:它是"正在编辑哪一套"的唯一标识,
   * 一行读完「#003 · 1920×1080 · 60fps」,与画廊卡片上的写法一致。
   * 不塞进名称元素:名称必须保持纯动画名(历史校验脚本按 textContent 精确比对)。 */
  animTriggerMeta.textContent = animNoText(def.no) + ' · ' + m.w + '×' + m.h + ' · ' + m.fps + 'fps';
  animTriggerCount.textContent = ANIMATIONS.length + ' 套';
  selAnim.value = def.key;
  /* 一键重置的标题跟着当前动画名走:控件自己要说清"重置的是哪一套",
   * 只写「重置本动画」而名字在别处,用户点之前无法确认作用域(这是破坏性动作)。 */
  if (btnResetAnim) {
    btnResetAnim.title = '一键重置:清除「' + def.label + '」上的所有改动(文字 / 颜色 / 图标 / 时长 / 不透明度 / 弹窗),恢复出厂状态';
    btnResetAnim.setAttribute('aria-label', btnResetAnim.title);
  }
  /* 说明行跟着动画名走;切动画也顺手把上一次的"已恢复"结果清掉 */
  paintResetHint();
  if (animPickerOpen()) renderAnimGallery();
}

/* 顶栏触发器的唯一入口:写值 + 播一次"换片"提示动效。
 * 首屏那一次也走这里,但 pulse 的目标元素在首屏本来就在淡入,再叠一层反而脏,
 * 所以首屏由 syncAnimTriggerQuiet() 调用(见初始化段)。 */
function syncAnimTrigger() {
  writeAnimTrigger();
  pulseAnimTriggerOnce();
}
function syncAnimTriggerQuiet() {
  writeAnimTrigger();
}

function openAnimPicker() {
  if (animPickerOpen()) return;
  /* 正在播退场动画时又打开了:取消退场、直接显示(交互优先于动画)。 */
  window.clearTimeout(animPickerCloseTimer);
  animPickerClosing = false;
  animPicker.classList.remove('is-closing');
  animLastFocus = document.activeElement as HTMLElement | null;
  animQuery = '';
  animSearch.value = '';
  // 光标先停在「当前动画」上,按 Enter 不会误切到别的动画
  const list = animVisibleList();
  const idx = list.findIndex((d) => d.key === currentAnimKey);
  animCursor = idx >= 0 ? idx : 0;
  animPicker.hidden = false;
  animTrigger.setAttribute('aria-expanded', 'true');
  releaseAnimPickerFocus?.();
  releaseAnimPickerFocus = holdFocusInside(animPicker);
  /* 卡片错峰入场只在"刚打开"这一次播:搜索时每次输入都会重画,
   * 每次都播等于把输入变成闪烁。 */
  playGalleryEntrance();
  renderAnimGallery();
  paintAnimCursor(true);
  /* 自动聚焦搜索框是**桌面端的键盘捷径**:打开就能直接打字。
   * 手机上聚焦 = 立刻弹起输入法,把刚打开的画廊顶掉半屏,
   * 而手机用户本来就是想先看看列表 —— 所以手机端不抢焦点。 */
  if (!IS_MOBILE) animSearch.focus();
}
/* 画廊入场:给网格挂 .is-entering,一帧后摘掉,后续重画不再带动效。 */
let galleryEntranceTimer: number | undefined;
function playGalleryEntrance() {
  animGrid.classList.add('is-entering');
  window.clearTimeout(galleryEntranceTimer);
  galleryEntranceTimer = window.setTimeout(() => animGrid.classList.remove('is-entering'), 420);
}
/* 关闭画廊。restoreFocus 默认为 true(Esc / 点背景 / 点关闭按钮都走这条):
 * 焦点回到打开画廊之前的位置,符合键盘用户预期。
 * 但「选完动画就走」那条路径必须传 false —— 焦点若留在触发器上,用户接着按空格
 * 会再次打开画廊而不是播放/暂停,那正是最别扭的一种"不顺手"。 */
function closeAnimPicker(restoreFocus = true) {
  if (!animPickerOpen()) return;
  /* 先播退场(140ms),再真正隐藏。退场比入场快(规范 6:exit faster than entrance)。
   *
   * 关键点:逻辑上的"已关闭"必须在**第一时刻**成立(animPickerClosing),
   * 不能等定时器把 hidden 设上 —— 否则这 140ms 内 animPickerOpen() 仍然为真,
   * 键盘处理、重复点击、pickAnimation 之间的判断全都会看错状态(实测会把画廊卡在打开态)。
   * 动画只影响画面,不影响状态机。 */
  animPickerClosing = true;
  animPicker.classList.add('is-closing');
  window.clearTimeout(animPickerCloseTimer);
  animPickerCloseTimer = window.setTimeout(() => {
    animPicker.classList.remove('is-closing');
    animPicker.hidden = true;
    animPickerClosing = false;
  }, 140);
  animTrigger.setAttribute('aria-expanded', 'false');
  /* 释放焦点防线必须早于交还焦点:否则交还的那一下会被当成"逃出浮层"再拉回面板。 */
  releaseAnimPickerFocus?.();
  releaseAnimPickerFocus = null;
  if (restoreFocus) {
    /* 打开画廊的元素可能已经被移除(例如从下载列表里跳回来),也可能根本不可聚焦
     * (合成点击 / 触屏点击时 activeElement 会停在 body)。两种情况都退回触发器,
     * 并且以"焦点真的落上去了"为准再兜一次 —— focus() 对不可聚焦节点是静默失败的。 */
    const back = animLastFocus && animLastFocus !== document.body && document.contains(animLastFocus) ? animLastFocus : animTrigger;
    back.focus();
    if (document.activeElement !== back) animTrigger.focus();
  } else {
    (document.activeElement as HTMLElement | null)?.blur();
  }
  animLastFocus = null;
}
/* 选中某套动画:关掉画廊再切。
 * 选中的就是当前这套时只关画廊,不做无谓的重新载入(重新载入还会重置编辑状态)。 */
function pickAnimation(key: string) {
  closeAnimPicker(false);
  if (key === currentAnimKey) return;
  void switchAnimation(key);
}

animTrigger.addEventListener('click', () => (animPickerOpen() ? closeAnimPicker() : openAnimPicker()));
/* 点背景 / 关闭按钮 / Esc 都只是"关掉",焦点回到原处 */
animPickerBackdrop.addEventListener('click', () => closeAnimPicker());
animPickerClose.addEventListener('click', () => closeAnimPicker());
/* 卡片事件用委托:画廊每次重画都会换掉全部 DOM,逐个绑定等于每次都要重挂。
 * 整张卡片就是一个按钮,点哪儿都算 —— 不用瞄准标题或封面。 */
animGrid.addEventListener('click', (e) => {
  const pick = (e.target as HTMLElement).closest<HTMLElement>('[data-pick]');
  if (pick) pickAnimation(pick.dataset.pick ?? '');
});
/* 鼠标移到哪儿,光标就跟到哪儿:滚轮浏览时不必先点一下再按方向键,
 * 移开鼠标后键盘继续从最后停留的那张开始移动。 */
animGrid.addEventListener('mousemove', (e) => {
  const card = (e.target as HTMLElement).closest<HTMLElement>('.ap-card');
  if (!card || card.classList.contains('is-cursor')) return;
  const i = animCardEls().indexOf(card);
  if (i >= 0) { animCursor = i; paintAnimCursor(false); }
});
/* 滚轮在面板任意位置都能滚动卡片网格:头部/底部/搜索框上滚也不会"卡住" ——
 * 少了"先把鼠标挪到网格上"这一步。 */
animPicker.addEventListener('wheel', (e) => {
  if (e.target instanceof HTMLElement && e.target.closest('.ap-body')) return; // 网格自己会滚
  if (!animPickerBody) return;
  const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
  animPickerBody.scrollTop += d;
  e.preventDefault();
}, { passive: false });
animSearch.addEventListener('input', () => {
  animQuery = animSearch.value;
  animCursor = 0;
  renderAnimGallery();
});
animSearchClear.addEventListener('click', () => {
  animSearch.value = '';
  animQuery = '';
  animCursor = 0;
  renderAnimGallery();
  animSearch.focus();
});
/* 画廊内的键盘(监听挂在 document 上,所以焦点在搜索框里也一样生效):
 *   方向键移动光标 · Enter 切换 · 数字 1–9 直选 · Home/End 跳首尾 · Esc 关闭。
 * 速度优先的几条捷径都做成了「不用先挪焦点」:打开即聚焦搜索框,输入的每个键都直接生效。 */
document.addEventListener('keydown', (e) => {
  if (!animPickerOpen()) return;
  if (e.key === 'Escape') { e.preventDefault(); closeAnimPicker(); return; }
  if (e.key === 'Enter') {
    const key = animCardEls()[animCursor]?.dataset.key;
    if (key) { e.preventDefault(); pickAnimation(key); }
    return;
  }
  if (e.key === 'Home') { e.preventDefault(); animCursor = 0; paintAnimCursor(true); return; }
  if (e.key === 'End') { e.preventDefault(); animCursor = animCardEls().length - 1; paintAnimCursor(true); return; }
  /* 数字键直选:只在「搜索框为空」时生效 —— 那时数字没有任何别的含义,直接当快捷键最省事。
   * 一旦开始输入(卡片上的序号角标也会随之隐藏,见 .is-searching),数字就还给搜索框,
   * 免得想搜「1080」却被当成按了 1。 */
  if (!e.ctrlKey && !e.metaKey && !e.altKey && animQuery.trim() === '' && /^[1-9]$/.test(e.key)) {
    const key = animCardEls()[Number(e.key) - 1]?.dataset.key;
    if (key) { e.preventDefault(); pickAnimation(key); }
    return;
  }
  const cols = animGridColumns();
  const step = e.key === 'ArrowRight' ? 1
    : e.key === 'ArrowLeft' ? -1
      : e.key === 'ArrowDown' ? cols
        : e.key === 'ArrowUp' ? -cols
          : 0;
  if (!step) return;
  e.preventDefault();
  moveAnimCursor(step);
});
/* 全局快捷键:斜杠 / 或 Ctrl(Cmd)+K 打开画廊。焦点在输入控件里时不抢按键,
 * 否则编辑文字图层时打不出「/」(与空格播放的守卫同一套判断)。 */
window.addEventListener('keydown', (e) => {
  if (animPickerOpen()) return;
  /* 主页是"从这里开始"的入口:提示条里写着的「/ 选择动画」必须真的能用。
   * 按 / 或 Ctrl+K 时先切到编辑器,再打开画廊(与主页空状态里的「选择动画」同一条路径)——
   * 于是选完一套就已经在编辑器里了,不会出现"选了但还停在主页"的空转。
   * 关于 / 日志页仍然不接管斜杠;输入控件里的 / 不抢(否则编辑文字时打不出来)。 */
  const page = document.documentElement.dataset.page || '';
  if (startViewIsHome && page !== 'home') return;
  const t = e.target as HTMLElement | null;
  const typing = !!t && (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable);
  const modK = (e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K');
  if (modK || (e.key === '/' && !typing)) {
    e.preventDefault();
    if (page !== 'editor') {
      const editorItem = document.querySelector<HTMLElement>('.rail-item[data-page="editor"]');
      if (editorItem) editorItem.click();
    }
    openAnimPicker();
  }
});

/* 初始化:兼容 select 的 options 按注册表生成(历史脚本用 page.select 驱动),
 * 再按当前动画同步一次触发器。「最近使用」从 localStorage 读回。 */
selAnim.innerHTML = ANIMATIONS.map((a) => '<option value="' + esc(a.key) + '">' + esc(a.label) + '</option>').join('');
selAnim.addEventListener('change', () => void switchAnimation(selAnim.value));
loadAnimPrefs();
syncAnimTriggerQuiet();

/* 启动流程:声音已在模块加载时预载(prefetchAudios,先于数据包),
 * 此处只等待默认动画数据包按需加载完成,再构建动画与弹窗。 */
async function bootApp() {
  await ensureExtractionData();
  // 等待期间用户可能已切换到位置暴露动画:由 switchAnimation 负责加载,跳过默认加载
  if (currentAnimKey === 'extraction' && bootAnimation) {
    /* loadData 里有一段在 try 之外(字体注册),它 reject 时没有任何地方收掉加载层 ——
     * 表现就是「一直停在加载页」。这里兜住:收掉加载层、把原因写进状态栏与日志,界面照常可用。 */
    void loadData(bootAnimation, '撤离动画').catch((err: unknown) => {
      hideAppLoading(96);
      setStatus('素材加载失败: ' + ((err as Error)?.message ?? String(err)) + ' · 界面仍可继续操作', true);
      logs.error('启动', '首套动画载入失败', String((err as Error)?.stack || err));
    });
  }
  /* 弹窗初始化:记录原始状态、渲染编辑列表、定位图标、加载弹窗叠加层(字体就绪后)。
   * 这里必须显式把"当前动画的弹窗数据"落位:popupData 平时由 switchAnimation 赋值,
   * 而**首屏不经过 switchAnimation**(bootApp 直接 loadData)。漏了这一步的后果很具体:
   * 侧栏「弹窗文字」列表空着、「弹窗颜色」列表空着,而「显示弹窗」开关因为 popupData 为 null
   * 点了也不会有反应 —— 也就是"弹窗那一块看着在、其实是空的"
   * (踩过一次:自检的侧栏条目从 36 掉到 35,少的正是这里要渲染的那一行)。 */
  if (currentAnimKey === 'extraction' && extractionPopupData) {
    popupData = extractionPopupData;
    capturePopupOriginalState();
    renderPopupLists();
    void loadEmbeddedFonts(popupData).then(() => {
      positionPopupIcon(0); // 感叹号图标初始定位到文字图层左侧
      if (chkPopup.checked) rebuildPopupOverlay();
    });
  }
}
/* 启动:主题(同步,顶栏主题开关随即出现)+ 数据加载。
 *  组件升级不在这里 —— 它由 import './ui-upgrade' 的顶层 await 保证已在本文件模块体之前完成。 */
initThemeAndSwitch();
/* 窗口边框要在首屏就位(否则会先看到系统标题栏、再被自绘按钮替换);
 * 它只读 window.dfaeWindow,不依赖其它模块的初始化顺序。 */
initWindowFrame();
void bootApp();

/* 移动端接管:只在手机 / 平板上生效。
 * 视图状态通过参数传进去,而不是让 mobile.ts 反向 import 本文件 ——
 * 入口模块与它互相 import 会成环,环里的顶层求值顺序很难保证。
 * 桌面端走到这里时 initMobileUI 会立即返回(判定见 mobile.ts 的 resolveMobile)。 */
/* 导航轨必须在移动端接管之前建好:mobile.ts 要按真实的 .rail-item 量底栏指示条,
 * 并在手机端去掉「下载列表」那一格(拿不到下载桥时它本来就不该出现)。 */
initAppNav({
  isMobile: IS_MOBILE,
  hasDownloads: !!((window as any).dfaeDownloads && typeof (window as any).dfaeDownloads.reveal === 'function'),
});

initMobileUI({
  isMobile: IS_MOBILE,
  stage: previewStage,
  panel: sidePanelEl as HTMLElement,
  layout: document.querySelector('.layout') as HTMLElement,
  getView: () => ({ zoom: viewZoom, panX: viewPanX, panY: viewPanY }),
  setView: (zoom, panX, panY) => {
    viewZoom = zoom;
    viewPanX = panX;
    viewPanY = panY;
    updateViewTransform();
  },
  resetView,
});

/* ==================== 应用外壳(主页 / 编辑器 / 下载列表 / 设置) ====================
 * 结构在 index.html 的 #appRail 与 #viewHome(设置页由功能模块按需创建),逻辑在 src/app-shell
 * 对应的 src/start-screen.ts,桌面样式在 style.css(9.5 节),手机样式在 mobile.css(第 11 节)。
 *
 * 本文件只负责与编辑器状态有关的三件事:
 *   1) 告诉外壳"当前是哪一套 / 上次是哪一套 / 怎么切过去"(回调);
 *   2) 不在编辑器页时**把预览停下**(否则画布背后在放动画、音效还会响);
 *   3) 进编辑器的"落地"动作(pulseStage)。
 * 页面状态只有一处权威:<html data-page> —— 变更时广播 dfae:viewchange,
 * mobile.ts 的首次手势提示等在这条事件上。
 * (startViewIsHome 这个标志声明在文件靠上的位置:loadData 要读它,见那里的说明。) */

/* 从主页 / 关于切回编辑器时补一次"舞台重新量一次"。
 *
 * 为什么必须有:主页在前台时编辑器是 display:none,舞台 clientWidth/Height 都是 0。
 * 这时候建出来的 lottie 实例是按 0 尺寸量的(内部 SVG 的绘制尺寸跟着 0),
 * 只把容器显示出来并不会让它自己重新测量 —— 表现就是整段动画被压成一团,
 * 必须"换一套动画再换回来"(重建实例)才恢复。用户报的正是这个。
 *
 * 这里做三件事:重算适配(applyFit 会写回画布框尺寸与 baseScale)、
 * 让 lottie 按新容器尺寸重新测量(resize)、再同步一遍播放条读数。
 * 用两次 rAF:第一次等 hidden 撤掉后的布局生效,第二次等浏览器真的量过一遍。 */
function refitStage(): void {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      applyFit();
      try {
        /* resize 必须带上明确尺寸:lottie 的 resize(width, height) 会把这两个值
         * 直接写进 SVG / canvas 的宽高属性,不传就是 undefined(等于把画布尺寸写成
         * "undefined"),那只会更糟。 */
        if (anim && currentData && typeof (anim as any).resize === 'function') {
          (anim as any).resize(currentData.w, currentData.h);
        }
      } catch { /* 个别渲染器没有 resize,忽略即可 */ }
      syncAllRangeFills();
      updateViewTransform();
    });
  });
}

/* 停在首帧并同步播放按钮:只改动画与传输条状态,不动任何布局 */
function pauseForStartView(): void {
  if (!anim) return;
  anim.goToAndStop(FIRST_REL_FRAME, true);
  updateTransport();
}

window.addEventListener('dfae:viewchange', (e) => {
  const detail = (e as CustomEvent<{ view?: string }>).detail;
  startViewIsHome = (detail && detail.view) !== 'editor';
  if (startViewIsHome) pauseForStartView();
});

/** 主进程桥接(见 electron/preload.cjs)。网页版是 undefined,所有桌面分支据此短路。 */
const desktopBridge: any = (window as any).dfaeDesktop;
const downloadsBridge: any = (window as any).dfaeDownloads;

const appShell = initAppShell({
  isMobile: IS_MOBILE,
  isDesktopApp: !!desktopBridge && desktopBridge.isDesktop === true,
  hasExportDir: !!downloadsBridge && typeof downloadsBridge.reveal === 'function',
  version: __APP_VERSION__,
  getInfo: async () => (desktopBridge && typeof desktopBridge.getInfo === 'function' ? await desktopBridge.getInfo() : null),
  openExportDir: async () => {
    if (!downloadsBridge || typeof downloadsBridge.reveal !== 'function') return false;
    /* reveal('') = 打开导出目录本身(见 electron/main.cjs 的 dfae:downloads-reveal)。 */
    return !!(await downloadsBridge.reveal(''));
  },
  currentKey: () => currentAnimKey,
  lastKey: () => animRecent[0] || '',
  labelOf: (key: string) => {
    const def = animDef(key);
    return def ? def.label : '';
  },
  /* 主页「继续上次」卡要的两项:封面 URL 与规格短串。
   * 与画廊卡片共用 posterOf / animMetaOf,不另写一套取值口径。 */
  posterOf: (key: string) => {
    const def = animDef(key);
    return def ? def.poster : '';
  },
  specOf: (key: string) => {
    const def = animDef(key);
    if (!def) return '';
    const m = animMetaOf(def);
    return animNoText(def.no) + ' · ' + m.w + '×' + m.h + ' · ' + m.fps + 'fps';
  },
  open: async (key: string) => {
    if (key !== currentAnimKey) await switchAnimation(key);
    /* 打开的就是当前这一套时 switchAnimation 不会跑,也就不会记「最近使用」——
     * 这里补一次,否则主页会一直写着「还没有打开过动画」。 */
    else noteAnimUsed(key);
  },
  openDownloads: () => { void openDownloads(); },
  /* 应用内更新的桥(下载 / 校验 / 启动安装器都在主进程,见 electron/main.cjs 5c 段) */
  desktop: desktopBridge,
  onEnterEditor: () => {
    pulseStage();
    /* 第一次进编辑器:如果实例是在隐藏期间建的,内部尺寸都是按 0×0 算出来的,
     * 补适配 / resize 都救不回来 —— 直接重建一次(与用户手动"换一套再换回来"同一个动作,
     * 只是自动做掉)。此时还不可能有用户编辑,所以重建不会丢东西。
     * 其它情况(实例本来就是可见时建的)只补一次适配 + resize,成本几乎为零。 */
    if (builtWhileHidden && currentData) {
      builtWhileHidden = false;
      void loadData(currentData, currentName);
      return;
    }
    refitStage();
  },
});
void appShell;
}

/* 组件库就绪 → 升级骨架控件 → 启动模块体。三者顺序不能换(理由见 boot 的注释)。
 * boot() 抛错时以前会变成一个静默的 unhandledrejection:加载层永远转下去,用户什么也看不到。
 * 现在交给 index.html 的内联看门狗把原因显示出来(带内核版本与复制诊断)。 */
fluentReady.then(() => {
  /* 控件升级只是外观增强:每一步都必须能单独失败,失败就退回原生控件继续启动。
   * 反例(用户实测,Chromium 83 / Android 10):<fluent-switch> 一被构造就抛
   * "Cannot read property 'host' of undefined"(ElementInternals.shadowRoot 不存在),
   * 这里不隔离的话 boot() 一行都不会执行,整机只剩一张「启动失败」面板。
   * 三层保险:legacy-shim 补 shadowRoot / ui-upgrade 的能力门槛 / 这里的 try。 */
  try { upgradeSwitches(); } catch (err) { console.warn('[UI] 开关升级失败,保持原生勾选框:', err); }
  try { upgradeButtons(); } catch (err) { console.warn('[UI] 按钮升级失败,保持原生按钮:', err); }
  boot();
}).catch((err: unknown) => {
  console.error('[BOOT] 启动失败', err);
  const report = (window as unknown as { __DFAE_BOOT_FAIL__?: (reason: string) => void }).__DFAE_BOOT_FAIL__;
  if (typeof report === 'function') report('启动失败:' + ((err as Error)?.message ?? String(err)));
});
