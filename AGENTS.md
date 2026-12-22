# 三角洲行动动画编辑器

## Project
- 纯静态前端(Vite 7 + TypeScript 5.8 + lottie-web,无后端、无框架),把 10 套游戏 Lottie 动画变成可改文案 / 颜色族 / 图标 / 时长 / 不透明度并导出 MP4 或透明 AVI 的工具。
- 同一份产物里还有第二个编辑器「图片编辑器」,顶部两个页签:①**结算图**——编辑应用内置的结算图 PSD(pictures/settlement),改文字图层的内容 / 颜色 / 透明度,从 190 张名片素材里选一张,支持等比 / 自由 / 四角透视三种缩放方式;②**干员名片**——编辑 pictures/card/card.psd,换背景、三个徽章、称号底图与图标、正常/副标题两组文案状态、文字图层。两者都只导出 PNG(桌面与手机壳按平台落盘)。
- 同一份 `dist/` 套两层壳:Windows 用 Electron 31.7.7(主推发布形态),Android 用 Tauri v2 + 系统 WebView;平台差异只在编译期 cfg、`src/mobile.ts` 与落盘路径。
- 版本真源是 `package.json`,但发版时 `package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 三处必须一致,且 tag `vX.Y.Z` 必须等于它(`scripts/check-version.mjs`,由 `构建应用.bat` 在本地当闸门跑)。
- 编辑结果不落盘:只有"最近使用的动画"记在 localStorage,刷新即还原。
- 功能是**模块化**的:一个功能 = `src/features/<id>/` 一个目录,`feature.ts` 是唯一入口(声明导航位置 + 懒加载)。
  导航轨、页面容器、路由全部由 `src/features/registry.ts` 扫描目录生成,外壳不认识任何具体功能;
  删掉那个目录,入口与页面一起消失,构建照旧通过(`tools/verify-modularity.mjs` 守着这条)。
- **本机专属模块**:音频提取(`src/features/audio`、`electron/audio`)与图片提取(`src/features/icons`、
  `electron/icons`)直接读游戏自带 pak,源码不进公开仓库(.gitignore),但**本机打包必须带上**。
  图片提取是「图标 + pak 图片」一个入口(id 仍叫 icons),不再是独立的「图标提取」页。
  公开克隆里它们不存在,应用自动少两格入口;内部细节见 `docs/LOCAL_MODULES.md`(同样不进仓库)。
- 代码 GPL-3.0;游戏素材(JSON / PNG / 音频)版权归原游戏,不在 GPL 授权内。

## Layout
```text
index.html            单页外壳;id 与 main.ts 顶部 $() 常量一一对应;首屏主题与加载层样式内联
src/                  前端全部逻辑,14 个 .ts 约 24k 行
  main.ts             动画编辑器主体(≈14.7k 行):动画注册、lottie 渲染补丁、编辑面板、导出管线、下载列表
  start-screen.ts     应用外壳:主页、导航切换、版本、检查更新、按需拉起图片编辑器
  psd-document.ts     图片编辑器数据层:ag-psd 解析、文字重排、图层合成、图层覆盖(NodeOverride)
  opcard-document.ts  干员名片的 PSD 识别层:背景 / 称号底图与图标 / 三个徽章 / 两个状态分组
  opcard-page.ts/.css 干员名片编辑器(#viewImage 里的第二个页签):舞台 + 背景/徽章/称号/状态/文字;首次切过去才加载
  card-quad.ts        名片四角透视:单应矩阵 + 逐像素双线性采样
  card-remote.ts      名片原图在线加载:GitCode raw API + Cache Storage + 缩略图兜底
  image-page.ts/.css  图片编辑器页面(#viewImage):舞台(滚轮缩放/拖动平移)+ 背景/名片/文字图层检查器;首次进入才加载
  panel-resizer.ts    图片编辑器右栏宽度调节(结算图与干员名片共用 --imged-panel-w + localStorage);纯 DOM,无依赖
  mobile-sheet.ts     手机端可拖拽底部编辑区(拉条 / 吸附档位 / 分区 chips 跳转),结算图与干员名片共用
  mobile.ts/.css      移动端外壳 + 手写触屏手势;非触屏设备上零副作用
  logs.ts/devlog.ts   用户日志 / 开发者日志(采集 console、异常、业务事件;桌面端由主进程写 JSONL)
  features/           功能模块系统:types(契约)/ registry(扫目录的注册表)/ nav(导航轨构建)/ core-nav(核心入口)
    image/feature.ts   图片编辑器模块声明(实现在 image-page.ts)
    settings/feature.ts 设置页模块声明(实现在 settings-page.ts)
    audio/ icons/      **本机专属**(不进公开仓库):feature.ts + page.ts + page.css;
                        icons 对外是「图片提取」(图标 + pak 图片),viewer.ts 是共用大图窗口
  settings-page.ts/.css  设置页(#viewSettings,首次进入才加载):导出默认值 / 主题 / 侧栏 / 更新 / 诊断
  prefs.ts / export-threads.ts  用户设置存取(localStorage 单一来源)+ 导出并发度(核数·内存 → 流水线路数)
  window-frame.ts/.css  无边框窗口控件 + 顶栏拖动区;仅 Electron 桌面,浏览器 / 手机零副作用
  ai-assistant.ts/.css  AI 素材助手悬浮球(仅桌面 Electron,按需动态加载):对话 / 工具轨迹 / API 与 MCP 设置
  ai-ball-prefs.ts     AI 悬浮球位置 / 大小 / 隐藏 / 面板尺寸偏好(localStorage 唯一读写点与同步事件)
  ai-app-actions.ts    AI 软件动作桥:dfae:// 链接解析(parseAIAppLink)、onAIAppAction/onAIAppLink 注册与 ACK
  ui-upgrade.ts       Fluent 组件注册与骨架控件升级;导出 fluentReady,main.ts 的模块体等它兑现后再跑
  avi-frame.ts        透明 AVI 的帧编码(BGRA + 自下而上 + alpha 直通);纯函数,check-avi-alpha.mjs 直接测
  legacy-shim.ts      老内核补丁(replaceChildren / Promise.allSettled / ElementInternals.shadowRoot),必须排在所有 import 之前
  ui-theme.ts         主题开关;style.css 是唯一颜色令牌来源
  update-check.ts     更新检查
electron/             Windows 壳
  main.cjs            127.0.0.1 随机端口静态服务、窗口/菜单/单实例、下载接管、自检/审计开关、IPC
  preload.cjs         contextBridge 暴露 dfaeDesktop / dfaeDownloads / dfaeLogs / dfaeAudio / dfaeIcons / dfaeWindow
                      (桌面正式运行还暴露 dfaeAI;--smoke / --measure 模式不注入,避免影响旧回归)
  downloads.cjs       下载列表与历史(命名、清单、对账找回、重命名)
  logs.cjs            <userData>/logs/dfae.log(JSONL,2MB 轮转一代)
  ai.cjs              AI 配置与脱敏(<userData>/ai-assistant.json)、MCP 生命周期、OpenAI 兼容 /chat/completions 工具循环
  mcp-server.cjs      7 个 MCP 工具的共享运行时 + 仅回环的 Streamable HTTP JSON-RPC 服务(默认 127.0.0.1:38175/mcp)
  help-kb.cjs         内置软件功能答疑知识库(15 条)与 searchHelp 检索
  smoke.cjs measure.cjs  自检(--smoke)与布局审计(--measure)
  audio/ icons/      **本机专属**(不进公开仓库):pak 解包与素材提取(icons = 图标 sprite + Texture2D 图片索引/解码),由 main.cjs 的 optionalRequire 可选加载
src-tauri/            Android / Tauri 壳(Rust);gen/android 已提交,含锁横屏与权限定制
animations/           10 套动画素材(约 130MB),打包时按动画分包
posters/              画廊封面
tools/                239 项(215 个 *.mjs、79 个 verify-*);一次性排障占多数,头部标「常驻」的才是回归套件
build/                打包输入(icon.ico / icon.png / splash.bmp / installer.nsh),必须提交
scripts/              dev-app / bump-version / check-version / clean-release / dfae-cli(管理工具) / publish-to-gitcode
docs/                 FEATURES.md + AI_MCP.md + 每版 RELEASE_NOTES_v<ver>.md
*.bat                 双击入口;界面文案不要写进 .bat,统一放 scripts/dfae-cli.mjs
README.md             维护手册:安装、打包、发版、外壳实现、FAQ
```

## Docs
- 改 UI、加控件前 -> [DESIGN_SPEC.md](DESIGN_SPEC.md)(强制规范:颜色令牌、对比度、字号、控件状态集、动效白名单、性能预算)
- 想确认"当前视觉系统长什么样" -> [DESIGN.md](DESIGN.md)(生产在跑的令牌与组件)
- 查上游网页版功能、兼容导出规则与历史坑 -> [docs/FEATURES.md](docs/FEATURES.md)
- 需要产品定位、用户或成功标准 -> [PRODUCT.md](PRODUCT.md)
- 写发版说明、核对安装包文件名 -> [docs/RELEASE_NOTES_v1.1.4.md](docs/RELEASE_NOTES_v1.1.4.md)(最新一版的格式与产物命名)
- 加「发送诊断数据」、评估上报端点 -> [docs/DIAGNOSTICS.md](docs/DIAGNOSTICS.md)(诊断包契约、三端交付通道、安卓 MediaStore 集合限制、无服务器接收端选型)
- 改 AI 悬浮球、MCP 工具、OpenAI 兼容对话或密钥存储 -> [docs/AI_MCP.md](docs/AI_MCP.md)(工具清单、MCP 握手/鉴权、配置脱敏、测试入口)

## Commands
- Node ≥ 20(仓库 `.nvmrc` = 22);首次 `npm install`(仓库没有 CI,不需要 `npm ci`)。
- `npm run build` = `tsc && vite build`(类型检查 + 产物);只做类型检查用 `npx tsc --noEmit`。
- `npm run app:dev` 开发模式(vite dev server + Electron,HMR;`electron/` 下 `.cjs`/`.js`/`.mjs` 变化会自动重启 Electron,避免只热更渲染进程、新 preload 调新 IPC 时报 `No handler registered`);`npm run dev` 只起浏览器版(固定 5173,占用时顺延)。
- `npm run app` 重新构建并启动;`npm run app:start` 直接启动,要求 `dist/` 已存在(不重建)。
- 自检:`npm run app:smoke` / `npm run app:smoke:export`(真跑一次 MP4 导出),报告与截图在 `release/smoke/`,退出码 0 = 全过。打包后的 exe 也接受 `--smoke [--smoke-export=mp4]`。
- 布局审计:`node tools/measure-ui.mjs`(拉起 Electron --measure,喂极端夹具,退出码 0 = 不变量全过)。
- 下载历史自检:`node tools/check-downloads.mjs`(纯 Node,不依赖 Electron)。
- 打包:`npm run dist`(dir + portable + nsis,结束清理旧版本包);`npm run dist:dir` / `npm run dist:portable` 单打一种。
- 图标:`npm run icons`(需拉起 Electron,重生成 build/ 三件套);`npm run icons:app` 为另一套应用图标流程。
- Android 调试包:`npm run tauri android build -- --debug --apk -t aarch64`(需 NDK r25、SDK 37、JDK 17/21,Rust target aarch64-linux-android;**项目路径不能带空格**)。
- Rust 纯逻辑测试:`cd src-tauri && cargo test`;单个用 `cargo test release_never_uses_configured_dev_url`。
- 发版(全部在本机,没有云端流水线):双击 `构建应用.bat` 只出包;要完整发布走 `管理工具.bat` → 2「发布新版本」
  (= `node scripts/dfae-cli.mjs release`:改三处版本号并起草说明 → 提交 → 推 GitHub + GitCode → 打标签推两处 →
  本地打包 → 用 GitHub API 建发行版并直传附件,再用 `scripts/publish-to-gitcode.mjs` 直传 GitCode)。
- 版本闸门:`node scripts/check-version.mjs`(三处版本号一致;HEAD 在标签上时标签名=版本号;发行说明里的包名对版本)。
  `构建应用.bat` 与发布流程都会跑它 —— 以前这是 CI 的第一步,现在只有本地这一道。

### 常驻回归
前置:先 `npm run dev`(默认连 5173),脚本用 puppeteer-core 找本机 Chrome / Edge;每个脚本打印 PASS/FAIL,失败退出码 1,多数支持 `--url` 指向别的端口。
- `node tools/verify-app-shell.mjs` 多页外壳、导航、设置页的「关于与更新」卡片、切页不销毁编辑器
- `node tools/verify-mobile-touch.mjs`/`verify-mobile-layout.mjs` 触屏手势、拖动帧率预算、移动端排版
- `node tools/verify-audio-panel.mjs` 音效面板:内置 / 自定义徽标与读数、真实上传 WAV(资源指向 blob:、音频层不重复注入)、
  音量读数与落盘、试听开始与自然结束、恢复内置、**出厂无声的动画上传后现场补 ty:6 层再摘掉**、手机端入口命中区与无 `capture`
  (脚本自带静态服务吃 `dist/`,先 `npm run build`;也可 `--url` 指向 dev server)
- `node tools/verify-slider-guard.mjs` 触屏滑杆防误触:手指在滑杆上纵向滑动 → 值不变且面板照常滚、横向拖动改值并挂 `.is-touch-drag`、轻点不改值、触屏设备接鼠标仍能点轨道跳值、桌面鼠标点轨道仍直接跳值
- `node tools/verify-mobile-export.mjs <desktop|ladder|recorder|noaac|avih264|avimjpeg>` 导出各降级路:编码器降档、无 WebCodecs、无 AAC、AVI 两种;断言成片带音轨且容器里有时长
- `node tools/verify-export-fallback.mjs` AAC / Opus / 无 WebCodecs / 移动端下载门禁
- `node tools/verify-export-resilience.mjs` 探测挂死、编码器报错、透明 AVI 内存护栏后按钮锁复位
- `node tools/verify-render-log.mjs` 导出浮层里的渲染器日志(卡片边界、无横向溢出)
- `node tools/verify-image-editor.mjs` 图片编辑器:右栏(图层列表高度 / 场景折叠 / 可拖宽度 / 画布点选)/ 内置 PSD 载入 / 4 张背景图切换与撤销(换背景后屏幕无透明孔)/ 自定义背景上传(真实文件选择器 + 合成图 + 拖放 + 移除,带挖孔与不透明照片两路)/ 自定义名片上传(首格入口、应用后画面有像素、换图不吃旧缓存、移除与撤销)/ 滚轮缩放+拖动平移+双击复位 / 改字改色改透明度 / 名片选择器(190 张、分类、搜索、方向键、等比/自由/透视三种模式、单角拖动、整体平移、旋转、复位、换背景位置不变、来源标注、Esc 焦点归还)/ 导出 PNG(含忙碌态、结果卡、「打开文件夹」/整幅不透明且屏幕中心非黑)/ 撤销(含名片)/ 窄屏 / 手机底栏入口 + 舞台下控制条 + 分区 chips 跳转 + 双指捏合缩放 / 编辑区拉条折叠 / 名片触屏缩放 / 横屏左右分栏
- `node tools/verify-opcard-editor.mjs` 干员名片:页签切换 / card.psd 载入(896×1440、3 徽章、2 称号行、5 文字图层)/ 状态分组互斥 / 徽章选择器与搜索、大小、显隐、复位 / 称号只有换图与显隐(无透明度)/ 文字改内容与显隐 / 背景上传与裁剪滑杆 / 导出 PNG(假桥)/ 窄屏不溢出
- `node tools/verify-feature-modules.mjs` 功能模块系统:导航由注册表生成、功能页容器首次进入才建、各页都能挂载、重复进出不重复挂载、手机端五格
- `node tools/verify-mobile-nav.mjs` 手机底栏动效:透镜弹簧落位(有过程 + **起步蓄力 / 尾段缓出**,页内逐帧采样)、**五页透镜中心与标签中心对齐 ±1px**、按住 lift(预览先到 + 透镜外扩 + **整条放大 1.0488**)、横拖 / 触点横拖(**连续跟手:停在格与格之间时透镜在手指下**;屏幕↔布局坐标按缩放换算)、底栏内上下晃不失焦、滑出底栏取消、**滚动时 backdrop-filter 收掉 / 停手还原**、**收起后圆钮点得开(触点)**、展开后折叠钮不粘悬停底色 / 透镜不偏、减少动效降级;截图在 release/mobile-nav/
- `node tools/verify-media-ui.mjs` 图片提取页:图标侧的类型分段 + 分类胶囊、图片侧的文件夹树(图片资源 / 贴图两根、每组 ≤9 个粗分组)与面包屑、点分组收窄、浏览式布局(左列表 + 右预览)、染色锁定、双击弹出的独立窗口(标题栏/手柄/最大化、滚轮缩放、Esc 只关窗口)、导出走 exportItems
- `node tools/check-media-parser.mjs` 图片提取主进程解析(纯 Node,合成夹具):Texture2D 类判定、平台头/mip、BC1/BGRA 解码、模糊搜索排序、假 pak 端到端索引
- `node tools/verify-modularity.mjs` 删目录测试:逐个把功能目录移走后跑 tsc + vite build,断言构建通过且页面代码不在产物里,最后复原
- `node tools/verify-logs.mjs`、`tools/verify-devlog.mjs`、`tools/verify-ux-motion.mjs` 用户日志 / 开发者日志 / 动效
- `node tools/check-avi-alpha.mjs` 透明 AVI 帧编码(纯 Node,合成像素):BGRA 通道顺序、DIB 自下而上行序、alpha 直通不预乘(预乘实现会在这条上失败)
- `node tools/verify-old-kernel-boot.mjs` 旧内核启动守卫(先 `npm run build`,脚本自带静态服务直接吃 dist/):用「摘掉 CSS :state() 与 ElementInternals.shadowRoot」模拟 Chromium 83,分三段断言 —— 门槛退回原生控件 / shadowRoot 补丁让手造 `<fluent-switch>` 不崩 / 门槛被绕过时 try 收住只 warn 且界面照常起来;不注入的 modern 段要求控件仍升级成 Fluent
- `node tools/verify-bundle-target.mjs` 构建产物语法下限守卫(先 `npm run build`,纯 Node):入口无顶层 await、按 `vite.config.ts` 的 target 能解析、无 `inset` 简写、dvh/color-mix 有兜底
- `node tools/check-ai-mcp.mjs` AI 助手 / MCP 后端自检(纯 Node,假提取服务 + 假 OpenAI 服务):MCP 握手 / 7 工具(含 perform_app_action 的 list_pages / list_animations)/ 鉴权 / Host 校验、配置脱敏、工具循环、取消与错误映射
- `node tools/verify-ai-assistant.mjs` AI 悬浮球界面回归(先 `npm run build`,浏览器注入模拟 dfaeAI 桥):开合 / 发送与工具轨迹 / 安全 Markdown / 重试 / 停止 / API 与 MCP 设置(含自定义工具轮数) / 球与面板拖动缩放 / 右键隐藏与主设置页重新显示 / 复制配置 / Esc 焦点 / 深色浅色与窄窗;截图在 `release/ai-assistant/`
- `node tools/verify-ai-electron.mjs` 真实 Electron 联调(先 `npm run build`,Windows):独立 `--user-data-dir` 启动,验真实 preload 桥、自动启动的 MCP 服务、假 OpenAI 服务的 IPC+工具循环与悬浮球完整链路,自动清理进程与临时目录
- `node tools/mobile-perf.mjs` 移动端交互性能探针(非断言型)

## Architecture
- 启动链:`index.html` 外壳 → `main.ts` 顶部按序 import → **模块体整体包在 `boot()` 里**,由 `ui-upgrade` 的 `fluentReady` 兑现后再执行(`ui-upgrade` 必须最先,否则监听会绑到被替换掉的旧节点)→ 子模块通过回调注入(main.ts 单向依赖它们,子模块不反向 import,避免循环依赖)。
- **禁止顶层 await**:安卓端跑系统 WebView(实测 vivo S5 / Y9s / Y31s 停在 Chromium 74~86),入口 chunk 含顶层 await 会让整包在 <89 的内核上 SyntaxError。要等异步结果就照 `boot()` 的写法把模块体包进函数;`build.target` / `cssTarget` 的语法下限由 `node tools/verify-bundle-target.mjs` 守着。
- 动画数据:`?url` 按需 fetch;JSON 用 `import.meta.glob` / 显式导入。`vite.config.ts` 的 `manualChunks` 仍按动画把各自的 URL 模块拆开(历史上是为绕开 Cloudflare Pages 单文件 25MiB 上限)。新增动画按现有条目补一条匹配规则,保持产物结构一致。
- 渲染:lottie-web SVG / Canvas 两套,打了三类补丁(Canvas 文字兜底、图片序列驱动、feColorMatrix 叠加调色)。文字编辑走"即时写实例 + 180ms 防抖重建",其余编辑走双缓冲单飞重建(新实例画好再换,避免闪白)。
- 音效:出厂每套动画自带一段(`ANIMATIONS[].audioUrl`),用户还能上传自己的音效并单独调音量(`#audioSection`)。换音效只改**数据里的音频资源地址**
  (`applyAudioToData`,幂等、就地增删不换数组;出厂无声的动画现场补一条 `ty:6` 层,恢复时摘掉),预览与 MP4 / AVI / 兼容录制自动跟着换;
  音量是增益节点上的系数(0-200%,`100%` = `AUDIO_VOLUME` 0.3),`audioLevel()` 是预览与三条导出路径的唯一口径。
  音频文件只在本次会话以 Blob URL 存活,只有音量记在 `dfae.audio.gain.v1`。
- 图标编辑:换图只改写资源地址(`applyIconUrlToScope`);「图标大小」缩放写图标图层自身 `ks.s`(这些动画的锚点就是图片中心,等比缩放不裁切、不挪位),每次必须从首次载入采集的出厂快照乘系数,不能就地把当前值再乘 —— 拖滑杆、切动画、合并/取消二次扫描都会反复应用,就地乘会指数级放大;位置暴露的主段(ind 5)与二次扫描(ind 105)各记一份,第二段源数据不缩放。
- 导出:`renderFrame` → WebCodecs 编码 → mp4-muxer;编码族是阶梯 **H.264 → VP9(软件编码,无 H.264 时仍离线逐帧、时长精确、浮层显示 `MP4 · VP9`)** → MediaRecorder 实时录制兜底(**墙钟计时,时长会被渲染速度拉长**:录制前先空跑两帧测成本并自适应降帧,录制后补容器时长、做静止画面自检)。透明走自封装 AVI(无压缩 32 位 BGRA,alpha 直通不预乘,编码在 src/avi-frame.ts),AVI 只支持 avc1,否则退 MJPEG;导出实例与预览实例完全隔离。AVI 的 alpha 只有 AE / PR / 达芬奇这类合成软件认,系统播放器与剪映只看黑底(格式限制,不是导出失败)。移动端单次保存上限 120MB,桌面 256MB。
- 导出并行:Canvas 路径默认走「渲染 → 位图 → 编码」流水线(每路一块合成画布 + createImageBitmap),
  并行度由 `src/export-threads.ts` 按 `hardwareConcurrency` / `deviceMemory` 自动选(1–4,手机恒 1),
  设置页可关或手动指定;SVG 逐帧光栅化与需要缩放时强制单路(会改写同一棵 DOM / 共享 encCanvas)。
  导出浮层里"这个文件"的体积提示必须按真实编码方式估(`estimateExportBytes`),不能拿无压缩 AVI 的公式套 MP4。
- 设置:`src/prefs.ts` 是 `dfae.settings.v1` 的唯一读写点(同时镜像主题 / 自动检查更新 / 侧栏三个老键),
  `settings-page` 只渲染与调用它;导出默认格式 / 分辨率在启动与设置变更时套到播放条控件上。
- Electron 窗口无边框:Windows 用 `titleBarStyle:'hidden'` + `titleBarOverlay`(系统绘制窗口按钮,配色随主题),
  页面不再自绘三枚按钮(自绘版在 `src/window-frame.ts` 里保留为无覆盖层平台的兜底,Windows 上 `.wf-bar` 隐藏);
  拖动区是独立 `.wf-drag`(right 让出 `--wf-reserve`),与系统按钮互不重叠。
- 导出渲染器选择:共用轨道遮罩 / 亮度遮罩(tt:3)一律 SVG 逐帧光栅化(Canvas 会画错或构建不出来);"只是改过字"先探一帧 —— Canvas 有内容就用 Canvas(快一个数量级),空帧才回退光栅化。
- 图片编辑器(功能模块 `src/features/image/feature.ts`):独立页 `#viewImage`,首次进入才动态 import `image-page`(连带 ag-psd、11MB 内置 PSD、4 张背景图与 190 张名片,不进动画编辑器首屏)。页面**只编辑内置结算图、只导出 PNG**:不提供打开其它 PSD、也不提供导出 PSD(需求边界)。`psd-document.ts` 用 ag-psd 读出图层树,children 的顺序**就是**绘制顺序(自下而上);未改动的文字图层直接画 PSD 缓存的像素,只改颜色时把原像素 alpha 当蒙版填新色,改内容才用 canvas 重排。画布与动画编辑器同一套视图模型:`baseScale`(contain 适配)× `viewZoom` + `viewPan`,滚轮以鼠标为中心缩放、拖动平移、双击复位;**在画面上点文字直接选中那一层**(`pickLayerAt`,几何取自 `.imged-scale` 的 rect,与选中框同一份);选中框是屏幕坐标的独立元素,不随缩放变粗。
- 图片编辑器的右栏是**三段**:**场景**(背景 + 名片,可折叠成 34px 表头)/ **文字图层列表**(`flex: 1 1 auto` + 124px 硬底线,自己滚)/ **属性**(文字 / 颜色 / 透明度)。面板宽度可拖(`--imged-panel-w`,把手是 `.imged-resizer`,实现在 `src/panel-resizer.ts`,与干员名片共用同一个 localStorage 值),双击把手回默认 340。
- 两个编辑器共用这套三段骨架:干员名片把四段素材(背景 / 徽章 / 称号 / 文案状态)收进同一个 `.imged-scene`(`flex: 1 1 0` 与图层段平分剩余高度,`min-height` 各 140 / 150),收起时 `flex: 0 0 auto` 把那半截让给列表。
- 背景缩略图**最小 76×56**:`grid-template-columns: repeat(auto-fill, minmax(76px, 1fr))` + 固定 `height: 56px`(不跟宽度算比例)。固定 5 列时 340 宽的面板里每格只有 57×36,图看不清、角标盖住半张 —— 这是用户反馈的「在一定比例下会变得过小」。
- **矮窗口自动收起场景段**:面板高度 < 700 时场景收成表头(表头写着当前背景 / 名片),> 760 再展开,由 `ResizeObserver` 跟着面板高度判;用户手动点过表头后(`sceneUserSet`)**不再自动干预**。1366×768 上图层列表因此有 8 行。
- 图片编辑器导出后的结果卡是唯一的"长任务结论":成功显示文件名 + 「打开文件夹」,失败显示原因 + 「再试一次」;「打开文件夹」走 `dfaeDownloads.reveal(entry.id)`(缺 id 时退回 `dfaeDesktop.revealFile(path)`),顶栏保留同一入口。导出中按钮文案切「正在导出…」并禁用。
- **手机端切「结算图 / 干员名片」**:顶栏 `.imged-bar` 在手机断点是 `display:none`,所以控制条 `.imged-mobile-row` 左侧放一个触发按钮 `.imged-m-target`(显示当前项,仿动画编辑器的 `.anim-trigger`),点开 `.imged-target-dialog` 两张卡片(`data-imged-target`,**不要用 `data-imged-mode`** —— 那会混进顶栏那两个 mode tab,测试断言恰好两个)。切到干员名片时:整个 `.imged-body` hidden,控制条要搬进 `.opcard-host`(在 `initOpcardEditor` 之后 —— 首次初始化会重写 `opcardHost.innerHTML`),干员名片的操作条用 `opcardMod.setOpcardToolbarHost()` 搬进控制行;切回结算图时搬回 body 与 `actionsSlot`(否则两套按钮同时可见)。
- **名片选择器顶部有「去编辑干员名片」显著入口** `.imged-picker-cta`(`data-imged="goto-card-editor"`):关选择器 → `switchMode('card')`。选的是"画在结算图手机屏里的名片",要改名片的背景 / 徽章 / 称号是另一个编辑器。
- **干员名片的素材分区是 tabs**(`.opcard-tab`, `data-opcard-tab`: bg / badges / title / state):同一时刻只显示一段(`setSceneTab`),场景段 `flex: 0 1 auto` 按当前分区内容定高、body `max-height: min(52vh, 440px)` 自己滚,剩下全给文字图层列表;收起时 `flex: 0 0 auto`。
- **手机端两个编辑区是同一个可拖拽底部编辑区**:结算图 `.imged-panel` 与干员名片 `.opcard-panel` 共用 `src/mobile-sheet.ts`(拉条 `.imged-m-grip` / chips `.imged-m-chips` / `--imged-sheet` 高度变量 / 最小-半开-展开三档吸附 / 上拖展开下拖收起 / 点按切换 / 方向键),样式全在 image-page.css 的 `.imged-m-*`。干员名片手机端的 chips 是 `背景 / 徽章 / 称号 / 文案 / 文字图层`(`data-opcard-jump`),点素材分区 = `setSceneTab(key)` 并滚到素材段,点「文字图层」只滚到列表;手机上素材段里那排同名的 `.opcard-tabs` 由 CSS 收起(不重复两排)。`opcard-page.ts` 通过 `refreshOpcardLayout()` 里的 `applySheetLayout()` 在切到干员名片时重新套一次拉条高度。
- 图片编辑器的背景图:4 张来自 `TFR-Studios/DFAsset` 的 `settlement/` 目录,已下载到 `pictures/settlement/backgrounds/` 并随构建打包(离线可用)。第 5 格是**自定义上传**(`CUSTOM_BG_INDEX = BACKGROUNDS.length`,合成结果同样进 `bgComposed`,渲染/导出/撤销走同一条路):桌面点选或拖放、安卓走系统相册,靠同一个隐藏的 `<input type=file class=imged-bg-file>`(`accept=image/*`,**不写 capture**,否则安卓会跳相机);照片按文档尺寸 cover 裁切后再过 `composeBackground`,所以带挖孔的结算壁纸与纯照片都不用分叉。换背景时替换名字形如 `Settlement_Sp_*` 的整幅图层;这些 PNG 的手机屏幕是透明挖孔,原 PSD 靠紧贴背景下方的「形状 1」透出屏幕内容。所以 `image-page.ts` 会先合成一张"背景 + 挖孔补黑 + 屏幕内容缩放"的画布再交给渲染器 —— 否则换背景后屏幕边缘会露出透明缝。新增背景图只需改 `BACKGROUNDS` 数组。
- 图片编辑器的名片:190 张来自 `Commerical/BusinessFiller`(147)与 `Commerical/Skin`(43)。选择器第一格是**自定义上传**(`CUSTOM_CARD_ID = '__custom__'`):桌面点选 / 拖进选择器网格、安卓走系统相册,同一个隐藏的 `<input type=file class=imged-card-file>`;源图先按最长边 1600 预缩成 canvas 再交给透视采样(`card-quad` 的 `CardImageSource` 因此接受 canvas),否则 12MP 照片一次就要摊 48MB 的 ImageData;透视缓存 key 必须带 `seq`,换图时 `selectedCardId` 不变,**不带 seq 会一直吃上一张的缓存**。**打包只有 manifest + 160px 缩略图(约 1.7MB)**,原图运行时从 GitCode raw API 拉取(`card-remote.ts`:内存 → Cache Storage(键含 commit sha)→ raw API → 本地缩略图兜底);raw.gitcode.com 的 raw 路径会 302 占位图,必须走 `api.gitcode.com/api/v5/repos/<repo>/raw/<path>`(带 CORS)。**三种缩放方式**:`CARD_DEFAULT_QUAD` 是默认透视四角(1126,230 / 1454,279 / 1369,828 / 1030,771),名片画在底层场景之上。标题栏可切换 **等比 / 自由 / 透视**:等价比锁原图宽高比,自由宽高独立,透视按四角单应矩阵变形;框内拖动整体平移、顶部圆点绕中心旋转(Shift 15°)。读数:等比/自由显示 X/Y/宽高/宽高%/角度,透视显示 TL/TR/BR/BL 四角。名片只保留当前背景屏幕挖孔内的像素(视觉上位于手机边框下层,不盖边框/HUD),导出时同样裁切;导出前垫黑底,回归断言屏幕中心是名片颜色。「复位」回默认透视四角,「恢复默认」清掉名片。选择器是原生 `<dialog>` + 搜索/分类/懒加载网格 + roving tabindex;新增素材跑 `python tools/build-card-assets.py <DFAsset 根目录>`。
- 干员名片(图片编辑器第二个页签,实现在 `src/opcard-page.ts` + `src/opcard-document.ts`):`#viewImage` 顶部的
  「结算图 / 干员名片」切换只换主体,干员名片整块(界面 + PSD 解析)都是首次切过去才 `import()`。识别层按 PSD 命名约定
  认结构:`Card_*` 背景、`Title_RegionBase_*` 称号底图、`Title_RegionIcon_*` 称号图标、`Badge_*` 三个徽章(按 x 排序)、
  分组「正常状态 / 副标题状态」互斥。改图全部走 `psd-document` 的 `NodeOverride`(hidden / image / scale / fit /
  offsetX,Y / alpha),渲染器里**不要**再为某种素材加特例:徽章与称号图用 `fit:'contain'`(裁边界、居中、可缩放),
  背景用 `fit:'cover'`(滑杆的缩放 + 平移就是裁剪),文字透明度用 `alpha`(PSD 图层自身 opacity 已在 node.opacity 里)。
  需求边界:称号底图 / 图标**只能从素材库选、不支持上传、没有透明度**;徽章可以上传自己的图;两者都能显示隐藏。
  **默认值不是"PSD 自带"**:载入后按 PSD 图层名去素材清单找同名文件当默认(背景 `Card_Ma3HC_5g_4` =
  Commerical/BusinessFiller/Card/Ma3/Card_Ma3HC_5g_4.png,徽章 `Badge_SP_MPJet` 等,称号 `Title_RegionBase_17` /
  `Title_RegionIcon_17_02`),名字、来源、复位都指向 GitCode 素材;断网时若正是"同源那张"就退回 PSD 内嵌像素
  (同一张图,画质不降),换成别的素材则退化到本地缩略图并在行内标注。
  背景候选复用名片库(`Commerical/BusinessFiller/Card` 147 张 + `Commerical/Skin` 43 张,`pictures/cards/manifest.json`),
  选择器带分类胶囊(名片 / 皮肤)、搜索与「上传自己的图」格;背景区三件套是「选素材 / 上传 / 恢复默认」+ 大小、水平、垂直三个裁剪滑杆。
- 干员名片的素材:652 张(465 徽章 + 70 称号底图 + 117 称号图标)来自 DFAsset 的 `HeroBadge/BadgeSprites` 与
  `HeroTitle/{TitleBase,TitleIcon}`。**打包只有 manifest + 128px 缩略图(约 2.9MB)**(`pictures/opcard/`),原图选中时
  从 GitCode 拉(`card-remote.ts` 的 `loadRemoteImage`,与名片同一条内存 → Cache Storage → raw API → 缩略图链路);
  新增素材跑 `python tools/build-opcard-assets.py`(走 GitCode API,带 429 退避与断点续传缓存 `.cache/opcard-src`)。
- Electron:`main.cjs` 只监听 127.0.0.1、端口交系统分配,把 `dist/` 当站点根;渲染进程无 Node 能力,IPC 全部具名。不能用 `file://` 代替 —— WebCodecs 安全上下文、`fetch`、HEAD 进度都依赖 http 源。
- AI 素材助手 / 本地 MCP:`electron/mcp-server.cjs` 的 `createToolRuntime` 是唯一工具定义/执行处,同时喂给 `POST /mcp` 与 `electron/ai.cjs` 的 `/chat/completions` function calling(非流式、90s 超时;工具轮数上限 `api.maxToolRounds` 默认 10、可设 1–50,同一轮多个 `tool_calls` 并行执行且结果按原序回传,轮数用尽后追加一次 `tool_choice:'none'` 的收尾请求,400/422 时回退为不带 tools);工具共 7 个:`get_extraction_status` / `search_*_assets` / `extract_*_assets` / `search_app_help` / `perform_app_action`,只收查询、条目 id 与白名单动作,搜索只读索引、`extract_*` 才写各提取页的导出目录。`perform_app_action` 经 `main.cjs` 的 `performAIAppAction`(30s 超时)→ `dfae:ai-app-action` IPC → preload 事件 → `src/ai-app-actions.ts` → `main.ts` 实际执行并 ACK;动作有 list_pages / list_animations / navigate / preview_audio / preview_image / play_pause / switch_animation / set_theme(切换动画前用 list_animations 查 key)。搜索结果带 `deeplink`(dfae://audio|image/<id>、dfae://page/<id>),悬浮球把 dfae:// 与 http(s) 渲染为可点锚点:内部链接经 `parseAIAppLink` 切页并定位 / 试听素材,外链走 `dfaeDesktop.openExternal`;点任何链接都不关闭悬浮球面板,只在面板内用 `.dfai-link-toast` 给约 2.4 秒的「已跳转:…」提示。**Electron Chromium 126 的 `new URL('dfae://page/settings')` 得到空 hostname、pathname 为 `//page/settings`,所以 `parseAIAppLink` 必须按固定语法正则解析,不能依赖 URL.hostname;这条只有 `verify-ai-electron.mjs` 的真实窗口断言能守住。**MCP HTTP 只监听 `127.0.0.1`,校验 Host 为回环,支持可选 Bearer / `x-api-key` 令牌;端口被占用时顺延 10 个。密钥只存在 `<userData>/ai-assistant.json`,IPC 只回 `hasApiKey`/末四位提示。默认 API 为 DeepSeek(`https://api.deepseek.com` / `deepseek-flash`,旧默认 OpenAI 组合在读取时迁移且保留 Key);设置里的「拉取模型列表」经 `dfae:ai-list-models` 调 `AIService.listModels` 请求 `<base>/models`(`/v1` 404/405 时回退去掉 `/v1`),只回填模型输入、不自动保存。`window.dfaeAI` 仅由 preload 在非 `--smoke`/`--measure` 时注入,`main.ts` 在桌面端动态 import `ai-assistant`;删掉预览/自检环境里的桥时悬浮球不出现。
- AI 悬浮球偏好全在 `src/ai-ball-prefs.ts`(`dfae.ai.ball.v1`):位置存 right/bottom 并夹在视口内、默认比旧版抬高(状态栏 + 56px),大小/面板宽高可拖拽或设置滑杆调整;悬浮球用 pointer 拖动并区分点击,面板始终按球的位置重新贴靠(接近哪侧就贴哪侧、优先在上方),缩放把手放在远离球的一角;右键菜单可隐藏悬浮球,隐藏后由主设置页的「AI 素材助手」卡片重新显示。
- 下载历史:清单存 `<userData>/download-history.json`(删软件仍在),文件缺失标 missing,靠相对路径 + 文件名 + 体积找回。
- 日志:一条采集主线;桌面端主进程写 `<userData>/logs/dfae.log`(JSONL,2MB 轮转一代),网页/手机只留内存。
- 本机专属模块(音频提取 / 图片提取):前端各自是一个功能模块(platform: 'desktop'),主进程由
  `main.cjs` 的 `optionalRequire` 可选加载 —— 目录缺失时服务为 null、IPC 回 "尚未就绪",启动不受影响。
  解包链路、pak/uasset 格式细节与相关坑见 `docs/LOCAL_MODULES.md`(与本机源码一起留在本机)。
- 图片提取(模块 id 仍是 `icons`):一份索引 `icons-index.json`(version 5)分三个大类 ——
  `icon`(PaperSprite 图集裁切)、`image`(图片资源:UI 图 / 道具图标 / 名片 / 横幅)、
  `texture`(贴图:材质 / 地形 / 场景 / 角色 / 特效)。分类**只到 7~9 个粗分组**(按路径/名字关键词,
  `groupOfIcon` / `groupOfImage`),不再按目录细分成上百类。条目统一走 `search({query,cat,kind})` /
  `preview({id})` / `exportItems({ids})`;图片预览只解 ≥256 的最小一级 mip,导出解 ≤2048 的 mip,
  不会为 4K 贴图整张解码。**图标侧保持原来的界面**:类型分段(全部 / 图标 / 图片)+ 分类胶囊 + 网格;
  点「图片」才换成浏览式布局,里面是一棵**文件夹树**:资源库 → 图片资源 / 贴图(两个根文件夹)→ 粗分组,
  上方有面包屑(资源库 / 贴图 / 地形与地貌),右侧是缩略图列表 + 大图 + 导出。双击缩略图弹 `viewer.ts`
  大图**窗口**(可拖标题栏、右下角手柄、双击最大化;滚轮缩放、拖动平移、双指捏合、← → 换图)。
  两种界面共用 itemsById / orderIds,窗口的上一张 / 下一张都成立。v4 索引在 `loadIndex` 里就地重分类
  升级到 v5,不重扫游戏包。旧索引(只有图标)会在页面上提示重建。
- Tauri / Android:同一份 `dist/` + 注入桥;导出字节必须 base64 单串过 IPC(数字数组会 OOM,Raw 通道不支持),写 MediaStore 进系统相册;release 构建必须走内置服务,不能使用配置里的 dev URL。

## Conventions
- UI 文案与代码注释用简体中文;界面面向中文社区作者。
- 改 UI 必须满足 DESIGN_SPEC.md:颜色只取 `style.css` 的令牌,不在组件里写色值;交互色只用于主操作/选中/开关/焦点环;新增动效必须列入白名单表。
- `index.html` 的 id 与 `main.ts` 的 `$()` 常量一一对应;改名必须两边同步,否则取到 null 后静默失效。
- 字体地址用 `new URL(..., import.meta.url)`;不要用 `?url` 导字体(Vite 7 dev server 对字体 `?url` 返回 JS 模块而不是字体字节)。`vite-env.d.ts` 保持全局脚本(无顶层 import),否则 `?url` / `?raw` 通配声明失效。
- Electron 红线:不开 `nodeIntegration`、不给渲染进程 Node 能力;不把站点改成 `file://` 去"兼容"。
- Windows 的窗口按钮由系统覆盖层(titleBarOverlay)绘制与命中,页面不要自绘、也不要把按钮放进拖动区;拖动区是独立 `.wf-drag`(right 让出 `--wf-reserve`)。验收用 WM_NCHITTEST:最小化 8 / 最大化 9 / 关闭 20,品牌与顶栏空白 2(HTCAPTION)。自绘按钮只在没有覆盖层的平台作为兜底。
- 运行期生成的 `<select>` 不会被首屏 ui-upgrade 扫到:带 `data-df-select`,建好后调用 `upgradeSelects(root)`(图片提取的染色、设置页线程数、弹窗文字对齐都这么做);原生 select 仍是数据源。
- 不要重跑 `npm run tauri android init`:会覆盖 `gen/android` 里已提交的定制(锁横屏、API<29 权限、清单)。
- PSD 图层像素必须用 `useImageData: true` 读:ag-psd 的 canvas 是预乘 alpha,拿它当蒙版改色会偏色/露边。
- 图片编辑器不要再加"打开本地 PSD / 导出 PSD"入口:需求就是编辑内置结算图并导出 PNG;加回来会重新引入 PSD 写回与烘焙的复杂度。
- 背景图与示例 PSD 都放 `pictures/settlement/`(背景在 `backgrounds/`),名片在 `pictures/cards/`,走 `?url` / `import.meta.glob` 由 Vite 输出。运行时拉 GitCode 的唯一例外是名片原图(`card-remote.ts`,用户明确要求在线取图):manifest + 缩略图仍必须打包兜底,其余素材不要依赖外网。
- `build/icon.ico` / `icon.png` / `splash.bmp` 是打包输入,必须提交;splash 固定 460×272,与 `electron/portable-splash.html` 改一边必须同步另一边。
- 版本号三处一起改,优先用 `scripts/bump-version.mjs`;发版说明写在 `docs/RELEASE_NOTES_v<版本>.md`,其中的安装包文件名必须匹配当前版本(`check-version.mjs` 会拦)。
- 图片编辑器的页面 DOM 由 `image-page.ts` 在首次进入时生成(原生 `<button>`,不经过 `ui-upgrade` 的 Fluent 升级),样式全部收在 `image-page.css` 的 `.imged` 前缀下。
- **图片编辑器的两个页签共用一套控件**:顶栏 / 页签 / `.imged-btn` / 右栏骨架(`.imged-panel`,默认 340 且可拖 / 区块 `.imged-bg` / 场景段 `.imged-scene`)/ 素材选择器(`.imged-picker`)/ 结果卡与空态全部复用;
  干员名片只写自己独有的内容类(`.opcard-badge` / `.opcard-title` / `.opcard-pick-thumb`)。
  滑杆只有一套:`style.css` 的 `input[type=range]` + `--range-fill`,写入口径唯一在 `src/range-fill.ts` ——
  不要再造 `--xxx-fill` 第二套填充变量(两套会出现"一边填一边不动"),这是 DESIGN.md 5.13 的硬规则。
- 新增功能只改 `src/features/<id>/feature.ts`(id / title / group / order / icon / platform / load),不要往
  `start-screen.ts` 或 `index.html` 里加 if 或写死容器;导航与路由都从注册表生成。
- 功能页的宿主命名可被清单覆盖(`pageClass` / `hostClass` / `hostId`):图片编辑器保留历史上的
  `page-image` / `imged-host` / `#imgedMount`,其余用默认 `page-<id>` / `<id>-host` / `#<id>Mount`。
- 图片编辑器(PSD 结算图)全端可用;音频 / 图片提取 `platform: 'desktop'`,手机端由注册表直接滤掉。
- 「关于」不再是一页:版本 / 检查更新 / 设备信息 / 许可都在设置页的「关于与更新」卡片里;`?view=about`、
  `dfae:navigate 'about'`、首页「关于与更新」按钮都走页面别名落到设置页并滚到卡片。导航表里没有 about。
- 侧栏展开状态拆成两个键:`dfae.ui.rail.default.v1` = 下次启动默认值(只有设置页开关写),
  `dfae.ui.rail.v1` = 当前会话(顶栏按钮 / Ctrl+B 写,启动不读)。设置页开关**不能**订阅 `data-rail`,
  否则手动折叠会把「默认展开」误关掉。
  手机底栏同构:`dfae.ui.mobileNav.default.v1` = 下次启动的形态('pill' | 'fab',只有设置页写),
  `dfae.ui.mobileNav.v1` = 当前会话(折叠钮 / 圆钮写,mobile.ts 启动**不读**);旧版本只有一个会话键,
  `readNavDefault()` 从它迁移一次。设置页的同一行按平台换文案:手机「底栏默认展开」、桌面「侧边栏默认展开」
  —— 一次渲染只出现一个开关,别再并列加第二个;拨动后 mobile.ts 订阅 PREFS_EVENT 立刻换形态(persist=false)。
- **平板档的判据是 `(min-width:600px) and (min-height:600px)`,不是 orientation**:它精确排除
  390×844 与 844×390 两个手机档(宽或高必有一边 <600),1024×768 / 768×1024 / 820×1180 全部命中。
  这一档只放大字号(走既有字号种类,不新造)、控件 +4、版心收 880 居中;胶囊几何 / 透镜 / 弹簧**不动**
  (透镜是 JS 按格子真实 rect 写的,改胶囊高度就要连带改内圈)。手机档一个像素都不许变。
- 手机底栏是**浮动胶囊**(高 60、左右各 16、底部 safe-area 或 12 取大、半透明 + blur),
  可折成圆形按钮,状态存 `dfae.ui.mobileNav.v1`('pill' | 'fab');它是浮层,
  页面底部要留等高的滚动留白。尺寸与动效对齐 iOS 26 浮动标签栏的实测量级:
  只有一枚"选中透镜"有位移权,由 `src/mobile.ts` 的三根物理弹簧每帧写
  `--m-nav-x` / `--m-nav-w` / `--m-nav-lift`,CSS 不挂 transition(见 DESIGN.md 的「手机端」)。
  交互契约**照搬 Meta Astryx(MIT)的 TabBar 实现**,只搬数学不搬代码:
  `lensTarget` = 手指 x 在首末格心之间时就是手指本身,越界用 UIScrollView 的橡皮筋
  `b = (1 - 1/(x·0.55/d + 1))·d`(d 取 6 = 我们的内边宽,Astryx 用 10.5);
  拖动阈值 10px;松手取"抬起点最近的那一格";透镜**连续跟手**(目标就是手指本身,
  越界才用橡皮筋)—— 吸附到格心会让一次横拖变成"一格一跳",弹簧再快也是台阶,
  用户读到的就是"生硬、阻尼太强";
  按住强度按**手指离底栏的距离**连续衰减(超出上/下边 8px 开始、220px 外归零),
  抬手时 <0.35 才视为取消 —— 所以"往上抬一点"只是变弱,不会突然失焦(踩过的坑);
  整条胶囊还跟着手指走(位移的 5% / 6.5%,封顶 ±5/±3.5px,`--m-nav-pull`,
  0.45s/ζ0.78 有明显阻尼、松手 0.4s/ζ0.65 回位);
  收起后的圆钮按住的位移与放大**写在 `.rail` 上**(不是圆钮自己):壳和圆钮是两层,
  只动圆钮会露出底下那张"第二个圆片"。这两个量由 `mobile.ts` 的 `fabS` 弹簧每帧写
  (`--m-fab-pull` / `--m-fab-scale`,跟手 0.12s/ζ0.75、回位 0.28s/ζ0.62,位移取手指的 0.35 倍封顶 ±8),
  CSS **不挂 transition** —— 挂了就只有终点,手指拖着走时什么都还没发生;圆钮的 `touch-action`
  必须是 none,用 manipulation 时浏览器会把"按住带一下"判成平移并发 pointercancel,跟手当场归零;
  提交按**横向最近的一格**,不用 elementFromPoint:快拖/斜拖时手指常常已经在胶囊外,
  按"手指下有没有格子"判会把整次拖动作废(实测往上甩 46px 就选不中);
  **只要横拖过就提交 —— 强度淡到 0(手指拖到屏幕上)也一样**;
  取消只剩一种情况:按下后没产生横向拖动(scrubbed 为 false),那本来也不会切页。
  离手速度原样交给落定弹簧;
  **位移的"形"由缓动曲线给,弹簧只负责"追"**:点击切换 / 按住预览走三次贝塞尔
  (EASE_CLICK `(0.45,0,0.15,1)`、EASE_PRESS `(0.3,0,0.15,1)`),时长按距离 0.26~0.43s,
  跟随弹簧 0.14s/ζ1 —— 纯弹簧是阶跃响应(t=0 满速),读起来就是"太滑、没有重量"。
  横拖**不套曲线**(曲线垫在手指下面就是纯延迟):目标连续,追手 0.06s/ζ1(稳态滞后 ≈ 2v/ω,
  600px/s 下 5.8px;0.10s 是 13px,那就是"拖不动"的来源);**不做手指速度前馈** ——
  目标连续之后它等于把弹簧自己的跟随速度又加一遍,稳态没变、手指一停还多冲 2px;
  松手落定 0.40~0.62s/ζ0.9(按距离,吃离手速度)。
  按住时整条底栏按 `--m-nav-swell` 放大 1.0488(图标 / 文字 / 透镜一起长),
  它由独立的 flex 弹簧驱动(按下 0.314s/ζ0.625 会略微过冲、松手 0.36s/ζ0.6)。不糊依赖两条:
  ① 底色 / 描边 / 阴影 / **模糊**只能挂在 `.rail::before` 上,挂在 `.rail` 本体会被 backdrop-filter
  强制合成、缩放即纹理放大 → 糊;② 这个变量由 JS 每帧直接写,**不要**改成 transition / animation
  或加 `will-change: transform` —— 同样会退回纹理放大。
- 名片选择器的 backdrop 关闭只能判断 `ev.target === dialog`:键盘 Enter / 脚本 `.click()` 的坐标是 0,0,按坐标判断会把面板内部点击误判成点遮罩。
- Windows 安装器是**向导式**(`nsis.oneClick: false` + `allowToChangeInstallationDirectory: true`),定制脚本在 `build/installer.nsh`(`nsis.include`):三路识别旧版本(安装标记键 `Software\<GUID>` / 卸载项 / 默认目录)后把目录页预填到旧位置,`customPageAfterChangeDir` 提供「安装选项」页(桌面 / 开始菜单快捷方式),快捷方式的创建与卸载清理也在这里。因此 `createDesktopShortcut` / `createStartMenuShortcut` 必须是 `false` —— 改回 `true` 会在选项页之前无条件建好快捷方式,勾选框失效。
- 应用内更新启动安装器固定用 `/S --updated --force-run`(`electron/main.cjs`):缺 `/S` 会弹向导、缺 `--updated` 会把旧快捷方式删了不重建、缺 `--force-run` 静默装完不会自动拉起新版。
- 不要提交 `dist/`、`release/`、`release-assets*/`、keystore / keystore.properties。
- 动导出链路(编码族 / 录制 / 封装 / 文件名)必须跑 `verify-mobile-export.mjs` 的 recorder + noaac 用例与 `verify-export-fallback.mjs`;只跑桌面基准不够。
- 编码期异常一律经 `asVideoEncoderError` / `asAudioEncoderError` 归一后再抛:直接抛 DOMException 会跳过降级链,用户只看到一句 `EncodingError`。
- **用户协议门禁**(`src/agreement.ts` / `src/agreement.css`):文案、版本号、确认句只在 `src/agreement-content.ts` 里改;条款有实质变化必须提高 `AGREEMENT_VERSION`,旧版本的同意记录会失效并重新要求阅读确认。确认句只在协议正文最末尾出现一次,底部不重复展示、不提供复制按钮,正文禁止选中/复制、输入框拒绝粘贴与拖入。
- 协议门禁的常驻回归是 `node tools/verify-user-agreement.mjs`(先 `npm run build`)。自动化环境默认跳过门禁:`navigator.webdriver === true` 的浏览器脚本与 Electron `--smoke` / `--measure`(preload 注入 `dfaeTestMode.skipAgreement`);协议回归注入 `window.__DFAE_AGREEMENT_TEST__ = true` 显式要求弹出,其它需要绕过门禁的自动化脚本也照此处理,真实 Electron 联调脚本(`verify-ai-electron.mjs`)则预置当前版本的同意记录。

## Pitfalls
- 改 `build/installer.nsh` 后打包报 `Error: warning treated as error`(看不到具体行)→ makensis 开了 `-WX`,最常见的是「install function xxx not referenced」:安装器专用的 Function 必须裹在 `!ifndef BUILD_UNINSTALLER` 里,否则编译卸载脚本那一遍会把它当未引用的安装器函数,警告直接升级成错误。
- 状态栏(footer#statusbar)跑到窗口右侧变成一条竖条 → `index.html` 里 `.app-body` 少写一个 `</div>`,footer 被卷进这个 flex row 容器。改外壳结构后按 div 层级核对闭合;`tools/verify-app-shell.mjs` 有「状态栏是 body 直接子元素且通栏贴底」断言守着。
- 分包规则匹配不到会静默退回默认分包:id 带 `?url` 查询串、Windows 路径是反斜杠。匹配前先 `split('?')[0].replace(/\\/g, '/')`;历史上这会让 JSON 回主 chunk 并撞上 25MiB 上限。
- 改了 `src/` 界面没变 → `npm run app:start` 不重建;用 `app:dev` 或先 `npm run build`。
- 便携版启动慢/启动图不动是 NSIS 阻塞解包的固有限制,不是漏做;要进度条与任务栏按钮用安装包。
- 远程桌面、虚拟机、禁用硬件加速常拿不到 H.264 编码器 → 先跑应用自检看报告里的 `page.h264` 与 `gpu.video_encode`。
- 安卓旧机「打开就是一团、点不动」→ 先怀疑内核而不是布局:入口含顶层 await / 高于 target 的语法时整包 SyntaxError,加载层停在 0%,桌面布局被压进手机屏。构建后跑 `node tools/verify-bundle-target.mjs`;`index.html` 末尾的内联看门狗就是给这种场景兜底的(不要删)。
- 安卓旧机「启动失败:Cannot read property 'host' of undefined」→ 不是布局也不是动画问题,是组件库在**不支持 CSS `:state()`** 的内核(Chromium <90)上把状态退回 `elementInternals.shadowRoot.host.toggleAttribute('state--xxx')`,而 `ElementInternals.shadowRoot` 是 Chromium 88 才有的(83 上 undefined,88/89 上宿主还没 attachShadow 时是 null)。抛点在 `<fluent-switch>` 构造后第一次写 `checked`,于是 `upgradeSwitches() → upgradeButtons() → boot()` 断在第一步,用户只看到加载层 + 「启动失败」面板。三层保险缺一不可:`src/ui-upgrade.ts` 的 `FLUENT_STATES_OK` 门槛(不支持就整套保持原生控件)、`src/legacy-shim.ts` 补 `ElementInternals.shadowRoot`、`main.ts` 对两个 upgrade 各包 try/catch;回归 `node tools/verify-old-kernel-boot.mjs`。
- 模块体整体包进 `boot()` 之后,`const/let` 不再有"文件顶层"的先后豁免:**任何在声明之前就立即执行的调用都会撞 TDZ**,
  而且撞法是致命的 —— `boot()` 从中间中断,导航 / 移动端外壳 / 面板全都不建,用户只看到一张加载层(或"界面出来了但点不动"),
  控制台里只有一句 `Cannot access 'xxx' before initialization`,指向的变量往往和现象毫无关系。已知两处都踩过:
  ① 12s 硬超时那条兜底调 `setStatus`(它读的 `#statusbar` 常量在下面),慢启动时定时器先于声明触发;
  ② `void prefetchAudios()` 在 `liveAudioGainHooks` 声明之前同步跑。规则:兜底 / 定时器 / 预载这类"立刻执行"的代码,
  要么直接写 DOM,要么推到下一个宏任务(`setTimeout(fn, 0)`),不要在声明区上方同步调用后面才初始化的绑定。
- 安卓旧机「一直停在加载页」→ 首套动画在旧机上要几十秒(11MB JSON + 613 帧序列),或者载入链路的 await 永久挂住。三条兜底都要保住:① 加载层 12s 硬超时后先放人进界面并写状态栏;② `loadData` 的调用点必须接 `.catch`(字体注册那段在 try 之外,reject 时没人收加载层);③ 看门狗要听 `unhandledrejection` —— `boot()` 在 promise 里抛错不触发 `error`,以前表现就是永远转加载页,现在会给出带原因与「继续使用」的面板。
- 透明 AVI 被反馈「不透明」先别改导出:AVI 的 32 位 alpha 只有合成软件(AE/PR/达芬奇)认,系统播放器与剪映按不透明渲染 —— 透明区就是黑的。验收用 `ffprobe`(应为 `rawvideo / bgra`)并抽帧看 alpha 直方图;写文件必须 **alpha 直通不预乘**(预乘会让半透明像素在 Straight 解释下发暗),`tools/check-avi-alpha.mjs` 钉着这条。
- Android 模拟器通常没有 H.264 硬编、画布 MediaRecorder 也被禁,导出链路要用真机验证。
- 画布录制必须先确认 `track.requestFrame` 存在再 `captureStream(0)`:老 WebView(实测 Chrome 99/103)上它可能形同无效,成片只剩开始那一刻的背景。缺失时改用 `captureStream(fps)` 自动采样;两种取帧都只拿到静止画面就换路重录,别把纯色视频当成功交付。
- MediaRecorder 按墙钟计时:渲染慢 → 帧率低且时长被拉长(AVI 的 MJPEG 是离线编码,不受影响)。改这块要保住"自适应降帧"与"容器时长补写",否则用户会收到 0:00 或几十秒的慢放。
- MediaRecorder 产出的 WebM 天生没有 Duration,落盘前必须补(否则安卓相册显示 0:00);AVI 的 H.264 关键帧要重放 SPS/PPS,否则 seek 后报参数错误 / 花屏。
- 没有 H.264 时 MP4 会走 VP9 离线编码或降级成实时录制,后者落盘扩展名是 `.webm` —— 属预期,不是文件名 bug。
- 改字动画的强制光栅化在手机上实测约 245ms/帧(3.95s 动画被拉成 58s);不要删掉导出前的 Canvas 探测而重新"一律光栅化"。
- `tools/verify-mobile-export.mjs` 的 TMP 是硬编码绝对路径(`I:/Delta Force custom animation/tools/.mobile-test`),换机器前先改它,否则产物会写到别处。
- `tools/verify-devlog.mjs` 默认连 5174(其余脚本 5173),跑之前用 `--url http://127.0.0.1:5173/` 覆盖。
- 公开克隆里没有 `electron/audio`、`electron/icons`、`src/features/{audio,icons}`:别在公共代码里 require / import
  它们,也别把 `optionalRequire` 改回 `require`(缺目录会在启动阶段直接抛 MODULE_NOT_FOUND)。
- `asar: false` 是有意为之(产物是 400+ 静态文件,便于核对/热替换),不要当警告"修复"。
- `.bat` 里的中文按**当前控制台代码页**解码:文件存 GBK、开头 `chcp 936`;`more` 和部分外部命令会把代码页切成 65001,之后 cmd 按 UTF-8 解批处理里的 GBK,中文全变「锟斤拷」。回放日志用 `type`,并在每条外部命令之后补 `chcp 936 >nul`。
- `.bat` 里把右括号转义成 `^)`(如 `(echo ...^)>> 日志`)会让 cmd 找不到收尾括号、一路读到文件尾并以退出码 255 中止整批,后面的 `pause` 不执行——构建一失败窗口就瞬间关闭。写日志改用 `>> "文件" echo ...`,或右括号不转义。
- `tools/` 里 200+ 脚本多为一次性排障;复用前先看文件头是否标「常驻」,别把一次性诊断当回归。
- Android 导出落盘走 `MediaStore`:`ipc.rs::mime_of` 必须把 png/jpg/webp 映射成 image/*,否则默认 video/mp4 会插进 Video 集合,系统会给 `xxx.png` 再补成 `xxx.png.mp4`;图片还要插 `MediaStore$Images$Media` + `Pictures/...`(见 `mediastore.rs` 的 `is_image` 分支)。
- 改了 `pictures/settlement/settlement.psd` 后编辑器仍是旧图时,先排查三条:① `dist/assets/settlement-*.psd` 是否旧构建(必须 `npm run build`);② 页面是否只切 tab 没重载(PSD 解析结果常驻内存,点「重载 PSD」);③ 之前 `fetchBuffer` 用 `force-cache` 会命中旧响应,已改为开发态 `no-store + ?v=`。PSD 校验失败先看加载层报错。
- 横拖松手后的导航**不能依赖外壳的 `touchend` 兜底**(它只在 hooks.isMobile 时挂):快速甩动时
  兜底没接住,页面就停在原页(实测甩到最右格仍留在主页)。现在对鼠标和触摸都自己补发一次 click,
  再用 `suppressTouchNav` 把外壳那次截掉;提交 = 抬起点最近的一格。
- 手机底栏格子必须是 `touch-action: none`:`manipulation` 会让浏览器接管**横向**平移(一横拖就
  `pointercancel`),`pan-y` 又会让它接管**纵向**平移(手指往上抬一点就开始滚页面,同样 cancel,
  按住的 lift / 缩放当场归零)。底栏是固定控件,不该由它起手滚页面 —— 手势全部留给自己。
  另外按下期间整条放大 1.0488,所有 `getBoundingClientRect` 都是放大后的屏幕坐标,换算回透镜的
  布局坐标要除以当帧 `navScale`,否则手指落点会偏(390 宽右端实测偏 ~8px)。
- 底栏收起后的圆钮**不能只靠 click 合成**:它按下时 `.rail` 自己改了 transform,WebView 不一定补发 click;
  而展开之后**折叠钮正好落在圆钮的位置**,补发的 click 会把它当场折回去(mode 一直是 fab,表现为"点不动")。
  所以 `mobile.ts` 里有两条:pointerup 落在圆钮里就展开(可点区比视觉圆大 6px)+ 展开后 400ms 内
  在捕获阶段吞掉 click。回归用**真实触点**点圆心(`page.touchscreen.tap`),脚本 `.click()` 查不出这个问题。
- 手机底栏的悬停样式必须包在 `@media (hover: hover) and (pointer: fine)` 里:触屏的 `:hover` 会**粘住** ——
  点折叠钮收起、再点圆钮展开后,手指落点又回到折叠钮上,展开的胶囊右端就多出一枚 44px 圆片,
  压在分隔线上、和设置那格的透镜挤在一起。
- `aimAt` 量格子 rect 时除以的是 `.rail` **真实生效的矩阵缩放**(读 computed transform),不是只除
  `navScale`:展开发生在圆钮还按着的那一帧(整条仍是 1.03),用放大后的 rect 会把透镜落定位置推偏 ~7px,
  而且之后没有任何事件再校正 —— 就一直歪着。
- 底栏拖动期间**一个几何读都不做**:格子格心 / 外壳上下沿在 pointerdown 量一次缓存(原点按 50% 100%
  的不动点换算),`writeLens` 用缓存的 `boxW`(只在 syncNav / ResizeObserver 里更新)。以前每个
  pointermove 里 6 次 `getBoundingClientRect` + 每帧 `clientWidth` 都是强制同步布局,真机上"拖一下卡一下"。
  CSS 变量也要"变了才写"(`writeVar` 有缓存):`.rail` 身上挂着 backdrop-filter + 整条缩放,
  每帧无条件 setProperty 等于每帧重算一次背景模糊。
- 手机页面滚动期间 `<html>` 上有 `is-scrolling`(scroll 捕获监听 + 140ms 超时):它把 `.rail::before` 的
  backdrop-filter 换成不透明底色。模糊层压在滚动内容上,每帧都要重算 —— Android WebView 上这就是
  "滑一下卡一下"的主因;停手 140ms 还原。
- 手机底栏透镜按选中格真实 rect 写 `--m-nav-x/--m-nav-w`(弹簧每帧写,不是 transition),不要用
  1/格数 假设等宽:五格 + 中文标签在窄屏 / 字体放大下会不等宽,按比例算会歪;格子必须
  `min-width: 0` 允许收缩。写进去的是**最终几何**(2px 内缩已含在 x/w 里),CSS 不要再减一次。
  按住时的外扩/拉伸也在 JS 里夹进内圈(`room`);`.rail-items` 的 `overflow:hidden` +
  内圈圆角(`胶囊高/2 - 6`)负责最终裁剪,`.rail` 本体必须 `overflow:visible`(壳要能长大)。
- 底栏是 Fluent 按钮,图标/文字在 shadow DOM 的 `.content` 里:`::part(content)` 必须同时设
  `align-items: center`(只改 flex-direction 不够),否则 22px 图标贴左、文字居中,看起来图标和文字不在一条中线上。
- 浮动胶囊底栏(`.rail`)是 `position:fixed` 的浮层:页面 / 面板 / 日志列表 / 图片编辑器面板都用 `padding-bottom: var(--m-nav-clear)` 让位,新增滚动容器同样要补,否则最后一屏内容永远停在胶囊背后。两个踩过的坑:别用 `display:block` 去「恢复显示」某一格(顶掉格子的 flex 竖排,`::part(content)` 失效,变成「⚙设置」横排),也别在 `html[data-rail='collapsed']` 下给 `.rail` 写 `width:100%`(胶囊靠 left/right 定位,会被撑出视口)。
- 手机端「滑面板顺手改掉不透明度」的根因:原生 `<input type=range>` 是在 **touchstart 的默认动作**里把滑块挪到手指下的 ——
  `stopPropagation` 拦不住默认动作;在 touchstart 上 `preventDefault` 能守住值,但整个面板也就滑不动了(实测两条都试过)。
  现在的做法收在 `src/touch-guard.ts` + `style.css` 的 `@media (pointer: coarse)`:滑杆本身 `pointer-events:none`
  (触摸根本命中不到它)、宿主节点由 JS 补 `touch-action: pan-y`(缺这条时横向拖动到第 4 个 pointermove 就被浏览器
  判成滚页并 `pointercancel`,值卡在中途)、横向距离由脚本映射成值、**轻点不改值**;桌面鼠标一个字节都不动。
  改了滑杆相关的东西跑 `node tools/verify-slider-guard.mjs`。
- PSD 的**组节点在 ag-psd 里常常没有自己的边界**(rect 0,0,0,0)。渲染组透明度 / 组混合模式时要按组边界开临时画布,
  拿到 0×0 就会退化成 1×1,组里的字与图整片消失(干员名片的「副标题状态」曾因此把玩家名字和称号全吃掉,
  而同一份数据顶层的 `#` / `100` 正常)。现在 `loadPsdDocument` 解析时按**子层并集**补边界,
  `paintNodeList` 里再兜一层:边界算出来不是正数就直接直绘,不开 1×1 画布。
- 徽章 / 称号精灵是 256 见方、四周留透明边,而 PSD 里的图层矩形恰好是**裁掉透明边之后的成品尺寸**
  (`Badge_SP_MPJet` 的 alpha bbox 就是 220×174 = 图层矩形)。`contain` 若直接按整张精灵等比放进图层矩形,
  「100%」会比 PSD 小一圈(实测用户读到的就是"默认太小")。`drawOverrideImage` 因此对非背景覆盖图先求
  alpha>8 的边界(`alphaBounds`,WeakMap 缓存、只算 ≤1024 的图)再等比放置:100% = PSD 成品大小,不是整张精灵。
- `NodeOverride` 的 `fit:'contain'`(徽章 / 称号图)**不能裁到图层矩形**:裁了就等于"一放大就被切掉",
  用户拉到 300% 只看得到原来那一小块。只有 `fit:'cover'`(背景)才该裁边,因为那才是"裁剪"语义。
- 范围滑杆在拖动过程中**不要回写 `input.value`**:回写会把滑块在手指下顶回旧位置,读起来就是"滑杆一卡一卡 / 拉不动"。
  干员名片的徽章大小滑杆走 `syncBadgeUi(i, { keepInput: true })`,只在程序改值时(换素材、复位)才写 value。
- 干员名片的素材格不能带 `data-group`:状态分段按钮用的就是 `[data-group]`,页面委托里 `closest('[data-group]')`
  会把"点素材"当成"切文案状态"(实测点徽章没反应)。素材格的分组属性是 `data-asset-group`。
- 干员名片的缩略图查询要按 `[data-bg-thumb]` 之类的内容节点取,不要按 `.opcard-bg-thumb` —— 后者是外层按钮,
  拿它去 `getContext` 会抛 `canvas.getContext is not a function`(上传背景时表现在状态条上)。
- 图片编辑器舞台的 `pointerdown` 会 `preventDefault()` + `setPointerCapture()`,浮层控件(导出结果卡、缩放条、空状态)只要没在 `isStageUi()` 里放行,里面的按钮就永远收不到 click;这类回归必须用 `page.mouse.click` 真实点,脚本 `.click()` 绕过 pointerdown 查不出来。
- **右栏「某一段塌成一条缝」的根因是固定段总和超过面板高度**:面板是 flex 列,`min-height: 0` 的那一段会被压到 8px(历史上「文字图层」列表在 1366×768 就只剩 8px,scrollHeight 615,用户根本选不到第二层)。规矩:固定段(场景 / 属性)要么 `flex: 0 0 auto`,可变段 `flex: 1 1 auto` + 硬底线,面板本体 `overflow: hidden`,滚动只发生在各段内部。改右栏跑 `verify-image-editor.mjs` 的四条「右栏 / 画布点选」断言(1480×940 与 1366×768 两档)。
- **`pointerdown` 上 `preventDefault()` 会连兼容鼠标事件一起吞掉** —— 原生 `dblclick` 不会来(右栏宽度把手双击复位踩过)。要双击语义就自己按「两次 pointerdown 在 360ms、6px 内」判定。
- **同一块面板里两段都写 `flex: 1 1 auto` 是分不公平的**:`flex-basis: auto` 让内容高的那一段占更大基准,干员名片的素材段(内容 400+)会把图层段挤到 118px。要「各分一半」必须 `flex: 1 1 0`;某一段收起后要让它 `flex: 0 0 auto` 退出分高度,否则多出来的空间它照样占着(实测收起素材段后图层列表一动不动)。
- **干员名片初始化后,`document.querySelector('.imged-picker')` 会先命中 `#opcardPicker`**(`.opcard-host` 在 `#imgedPicker` 之前,两者共用 `.imged-picker` 类);测试要指结算图的名片选择器就用 `#imgedPicker`。手机测试里先切过干员名片再操作 `#imgedPicker`,会把等待写成永远等不到(本次踩过)。
- 手机控制条 `.imged-mobile-row` 在结算图的 `.imged-body` 里。切到干员名片(或 `imged-body.hidden = true`)就把整条控制条一起藏了 —— 搬进 `.opcard-host` 必须放在 `initOpcardEditor` 之后(init 重写 `innerHTML` 会把先搬进去的节点冲掉)。跨断点缩放由 `setupMobileLayout` 的 `apply()` 把控制条 / 操作条归位。
- 手机端拉条高度写的是**面板自己的** `--imged-sheet`(`.imged-panel` / `.opcard-panel` 各写各的),媒体查询里的 `.opcard-panel { height: var(--imged-sheet, 44dvh) }` 与结算图同一条公式;横屏停靠(`orientation: landscape` 且 `max-height: 619px`)的后面那段要把 `height` 交回 `auto`,否则拉条隐藏后面板还按手机抽屉高度占着。
- 图片提取的「双击看大图」不能只靠原生 `dblclick`:第一次点击会打开详情栏、网格列数变化,第二次点击落到别的格子上,dblclick 永远不来。页面自己按「同坐标 + 420ms 内」判双击,单击延后 180ms 落地;多选模式下双击不弹大图。
- 大图窗口的键盘处理必须 `stopImmediatePropagation()`:它和页面的 `document` keydown 监听同层,只 `preventDefault()` 的话一个 Esc 会先关窗口再关详情面板。窗口打开时焦点放在窗口本体(不是关闭按钮),否则鼠标用户会看到一圈很重的焦点环。
- 图片索引是一次性成本:真机 343 个 pak / 36 万资产 → 约 158s、3.2 万条(8554 图标 + 24163 图片),索引 JSON 约 11MB;图片条目的扫描上限 60000,超限 `imageScan.truncated=true`。旧索引(version 3,只有图标)升级后 `imagesIndexed=false`,页面要提示重建,否则「图片」类型永远空。
- 图集索引必须同时记「包内原始键」与「Content 逻辑路径别名」(`atlasAliases`):挂载点很深的包里两者的键不同(如 `.../UIAtlas/CommonCommercial/` 里图集键是 `/CommonCommercial.uasset`),只记一种那批图集的值永远是 null、图标读不出来;`resolveAtlasRel` 另外兜住重命名(`TeamAvatars` → `TeamAvatars_2`)与同级目录同名(`ZTestNOPT` 的 `SetUpFirst`)。
- 图片预览不能整张解 4K BC7:只解「最长边 ≥256 的最小一级 mip」再盒式降到 256,导出解 ≤2048 的 mip;贴图 uexp 与缩略图缓存都按字节预算淘汰。浏览模式的主预览向主进程要 `maxEdge:1400`(previewImage 按边长分缓存),窗口读数仍用索引里的原图尺寸,不能拿解码后的预览尺寸冒充。
- 分类刻意保持粗:图标 7 组、图片资源 9 组、贴图 9 组;不要再按目录/名字下划线把分类拆成几十上百个键(用户要的是"能快速翻")。`kind` 只有 icon / image / texture 三个值,`all` 只存在于查询参数里。
- 图标侧不要改成文件夹树:用户要的是原来的"网格 + 分类胶囊",树只在「图片」页里出现;两套界面的切换入口是类型分段「图片」。
- Texture2D 平台头是固定结构:`[SizeX][SizeY][1][PF 长度][PF_XXX\0][0][NumMips][1][72][mip0Bytes][mip0Bytes][?][0]` —— **像素起点 = 那对等值 u32 之后 +16,与 4 字节对齐无关**;后续每一级 mip 前是固定 36 字节记录 `[上一级宽][上一级高][1][1][72][本级字节][本级字节][crc][0]`(前两个字段夹到最小 4),像素起点 = 记录 +36,末级后固定余 32 字节。按"对齐"挪 1 字节、把 mip 链当连续存放、或用「等值 u32 对子」猜起点(那两个 1 会拼出假对子,起点落到 cursor+22),都会让预览/导出挑到的那一级整片花屏而 mip0 看着正常;图集的 mip 链反而是连续存放,走 legacy 路径。
- `tools/check-downloads.mjs` 头部用法行写的是旧文件名 `verify-download-history.mjs`,以实际文件名为准。

## Maintenance
- 只写可复用事实与持久规则;命令、路径、阈值变了就改对应条目,不追加日期、一次性排障记录或出处标注。
- 条目按使用频率排序;删除已失效或指向已删除文件的条目。
