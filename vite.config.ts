/* Vite 配置(唯一构建入口,package.json 的 dev / build / preview 都走这里)。三块内容:
 *  1) server.port:固定开发端口;
 *  2) build.rollupOptions.output.manualChunks:把各套动画的 JSON 拆成独立 chunk,
 *     否则全部打进主 chunk 会超过 Cloudflare Pages 单文件 25 MiB 的上限;
 *  3) plugins:只有一个开发专用中间件(/save-avi),只在 dev 下生效,不进产物。
 * 产物是纯静态站点(outDir、base 均沿用 Vite 默认值),可直接托管。 */
import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

/* 开发服务器端口固定 5173(而不是让 Vite 顺延到 5174/5175):
 * 预览与导出依赖 WebCodecs、File System Access 等能力,需要用 Chrome / Edge 打开,
 * 固定端口便于书签、脚本与本地校验工具复用同一地址。 */
/* 应用版本号:开始页的版本显示与更新检查都要用。
 * 从 package.json 读,和 electron-builder / Tauri 打包用的是同一个数字 ——
 * 写死一份常量迟早会与安装包对不上(桌面端还会再用主进程的 app.getVersion() 覆盖一次)。 */
const APP_VERSION = String(JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version || '0.0.0');

export default defineConfig({
  /* 依赖预打包:ProRes 编码器及其并行 worker 是「首次选 ProRes 导出才 import」的懒加载依赖,
   * 开发模式下 Vite 若在导出中途才发现它们会重新预打包并整页刷新,直接打断导出
   * (见 prores-wasm-encoder README)。启动时就列入,生产构建不受影响。 */
  optimizeDeps: {
    include: ['mediabunny', 'prores-wasm-encoder', 'prores-wasm-encoder/parallel', 'prores-wasm-encoder/mediabunny'],
  },
  server: {
    port: 5173,    /* 文件监听必须忽略"原子写"留下的临时目录。
     * 编辑器 / 脚本 / 工具写文件时常先建 <name>.<pid>.<uuid>.tmpdir/ 再改名落地,
     * Windows 上这类目录会被 fs.watch 报 EBUSY(资源被锁),而 chokidar 的 error 是未捕获异常,
     * 一抛就整个 dev server 退出(实测:改 AGENTS.md、src/features/icons/page.ts 时各崩一次)。
     * node_modules / .git 本来就不会有人改,顺带显式忽略,免得自定义 ignored 把默认值顶掉。 */
    watch: {
      /* 用正则而不是 glob 通配:临时目录名以「.」开头(.page.ts.114760.<uuid>.tmpdir),
       * glob 里的星号默认不匹配前导点,那类写法会静默失效。 */
      ignored: [
        /[\\/]node_modules[\\/]/,
        /[\\/]\.git[\\/]/,
        /[\\/]dist[\\/]/,
        /[\\/]release[\\/]/,
        /\.tmpdir([\\/]|$)/,
        /\.tmp$/,
        /\.swp$/,
        /~$/,
      ],
    },
  },
  /* 构建期常量:src/vite-env.d.ts 里声明了 __APP_VERSION__ 的类型。
   * 用 define 而不是 import package.json:后者会把整份 manifest 打进产物。 */
  define: { __APP_VERSION__: JSON.stringify(APP_VERSION) },
  /* 构建配置:纯静态产物,除分包外没有特殊处理。
   * 注意 src/main.ts 里音频与动画 JSON 都走 ?url 以静态资源形式输出(按需下载),
   * 若把 assetsInlineLimit 调大到能覆盖它们,数据会被内联回 JS,分包与按需下载就一起失效了。 */
  build: {
    /* 语法下限必须跟着"实际运行内核"走,不能用 Vite 7 的默认值。
     * Linux 桌面端是 Electron 自带的 Chromium 126,但安卓端跑的是**系统 WebView**:
     * 实测 vivo S5(Android 10)/ Y9s(Android 9)/ Y31s(Android 11)停在 Chromium 74~86,
     * 而默认目标(baseline-widely-available)是 Chrome 107 —— 产物里会保留顶层 await
     * (需要 89)与其它 89+ 的语法,旧内核直接 SyntaxError:整包不执行,界面停在加载层、
     * 控件全部点不动、桌面布局被压进一块手机屏(用户反馈的"Ui 挤成一团")。
     * 降到 chrome74 只影响语法降级与打包体积,桌面端行为不变。
     * CSS 同理:cssTarget 与之一致,才能让 esbuild 按同一个下限处理样式。 */
    target: ['chrome74'],
    cssTarget: ['chrome74'],
    /* 缩略图(.webp)一律外置成独立文件:默认策略把 <4KB 的资源转成 base64 内联进 JS,
     * 干员名片的 652 张 128px 缩略图里有一大批刚好在这个门槛下 —— 内联后单 chunk 从
     * ~350KB 涨到 870KB(gzip 500KB+),而且这些图本来就要走浏览器缓存。 */
    assetsInlineLimit: (filePath: string) => (filePath.endsWith('.webp') ? false : undefined),
    rollupOptions: {
      output: {
        // 动画 JSON 的「URL 模块」按动画手工拆成独立 chunk(data-extraction / data-exposed)。
        // 历史背景:这些 JSON 最初用 ?raw 内联进 JS,全部打进主 chunk 会超过 Cloudflare Pages
        // 单文件 25 MiB 上限(约 27.3 MiB),于是按动画分包;改成 ?url 按需下载后 JSON 本身已是
        // 独立静态资源,这里保留分包是为让三份 URL 模块互不牵连,产物结构也更清晰。
        /* 规则按顺序判断,返回 chunk 名即把该模块归入该 chunk,返回 undefined 表示沿用默认分包。
         * id 先去掉 ?url / ?raw 之类的查询串并统一成 '/' 分隔:否则 Windows 下的反斜杠路径与带查询串的 id 会匹配不上,
         * 分包静默失效,构建又会撞回 25 MiB 上限。
         * 各分支分别是:撤离(animations/animation_1/animation_data.json 与 windows animation/windows_animation.json)、
         * 位置暴露(animations/animation_2/ 下的 animation_data*.json)、任务弹窗(animations/animation_4/animation_data.json)、
         * 地图标题(animations/animation_5/animation_data.json)、
         * 黑潮爆破默认弹窗(animations/animation_6/animation_data.json)、
         * 大战场弹窗(animations/animation_7/animation_data.json)、
         * 撤离点开启(animations/animation_8/animation_data.json)、
         * 首领入侵/曼德尔砖标题(animations/animation_9/animation_data.json)、
         * 物品搜索(animations/animation_10/animation_data1_1.json —— 素材原名如此,不重命名)。 */
        manualChunks(id: string) {
          const q = id.split('?')[0].replace(/\\/g, '/');
          if (q.endsWith('animations/animation_1/animation_data.json') || q.includes('windows animation/windows_animation.json')) return 'data-extraction';
          if (q.includes('/animations/animation_2/') && /[\/]animation_data.*\.json$/.test(q)) return 'data-exposed';
          // 任务弹窗动画的数据只有一个 JSON(62KB 左右),分包不影响上限,这里单独成 chunk 只为与其它动画一致
          if (q.includes('/animations/animation_4/') && /[\/]animation_data\.json$/.test(q)) return 'data-mission';
          // 地图标题动画的数据最小(18KB 左右),同样单独成 chunk 只为与其它动画保持一致
          if (q.includes('/animations/animation_5/') && /[\/]animation_data\.json$/.test(q)) return 'data-maptitle';
          // 黑潮爆破默认弹窗动画的数据(78KB 左右,资源是四张小位图),同样单独成 chunk 只为与其它动画保持一致
          if (q.includes('/animations/animation_6/') && /[\/]animation_data\.json$/.test(q)) return 'data-blast';
          // 大战场弹窗动画的数据(66KB 左右,资源只有几张图标),同样单独成 chunk 只为与其它动画保持一致
          if (q.includes('/animations/animation_7/') && /[\/]animation_data\.json$/.test(q)) return 'data-battlefield';
          // 撤离点开启动画的数据(54KB 左右,资源只有一张小图标),同样单独成 chunk 只为与其它动画保持一致
          if (q.includes('/animations/animation_8/') && /[\/]animation_data\.json$/.test(q)) return 'data-evacpoint';
          // 首领入侵/曼德尔砖标题动画的数据(65KB 左右,资源只有一张 283×425 立绘),同样单独成 chunk 只为与其它动画保持一致
          if (q.includes('/animations/animation_9/') && /[\/]animation_data\.json$/.test(q)) return 'data-mandelbrick';
          // 物品搜索动画的数据(83KB 左右,资源是 195 张序列帧 + 两张单图);文件名与其它几套不同,按原名匹配
          if (q.includes('/animations/animation_10/') && /[\/]animation_data1_1\.json$/.test(q)) return 'data-itemsearch';
          return undefined;
        },
      },
    },
  },
  /* 插件列表:目前只有一个开发用中间件。它没有 build 钩子,生产构建不会包含 /save-avi。
   * 用途:浏览器无法直接把导出的字节流落盘到项目目录,main.ts 的 downloadBlob 在 dev 下会额外
   * POST 一份到 /save-avi,由这里写进 tools/user-export.avi,方便用播放器或工具分析真实的导出结构。 */
  plugins: [
    {
      name: 'save-avi-dev-hook',
      configureServer(server) {
        /* 兜底:即便还有没被 ignored 匹配到的路径报错(被锁的临时文件、杀毒软件扫到的句柄等),
         * 也只记一行警告 —— 监听器报错不该让整个开发服务器退出。 */
        server.watcher.on('error', (err: NodeJS.ErrnoException) => {
          const p = err && err.path ? String(err.path) : '';
          if (err && (err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'ENOENT')) {
            console.warn('[vite] 忽略文件监听错误 ' + err.code + ':' + p);
            return;
          }
          console.warn('[vite] 文件监听错误:', err);
        });
        server.middlewares.use('/save-avi', (req, res) => {
          const out = path.join(__dirname, 'tools', 'user-export.avi');
          const ws = fs.createWriteStream(out);
          req.pipe(ws);
          req.on('end', () => { res.end('ok'); });
          req.on('error', () => { res.end('err'); });
          ws.on('error', () => { res.end('err'); });
        });
      },
    },
  ],
});
