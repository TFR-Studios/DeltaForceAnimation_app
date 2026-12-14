#!/usr/bin/env node
/* 构建产物语法下限守卫(常驻):node tools/verify-bundle-target.mjs
 *
 * 为什么需要它:安卓端跑的是**系统 WebView**,不是我们打包进去的 Chromium。实测
 * vivo S5 / Y9s / Y31s 停在 Chromium 74~86,而 Vite 7 的默认构建目标是 Chrome 107。
 * 一旦入口 chunk 里混进顶层 await(或任何高于下限的语法),那类手机上的表现是:
 *   加载层停在原地、整个界面点不动、桌面布局被压进一块手机屏 —— 用户只会说"UI 挤成一团"。
 * 这条闸门用 esbuild 按**配置里的 target** 重新解析产物,并且在源码层面拦死顶层 await
 * (esbuild 的报错信息很直白,但只有构建时才会看到;这个脚本可以单独跑)。
 *
 * 退出码 0 = 全部通过。必须在 npm run build 之后跑(读 dist/)。
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
let failures = 0;
const check = (label, ok, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (detail === undefined ? '' : '  -> ' + detail));
  if (!ok) failures += 1;
};

/* 下限来自 vite.config.ts(唯一真源),不在脚本里再写一份 */
const cfg = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8');
const targetMatch = /target:\s*\[\s*'((?:chrome|edge|firefox|safari|es)\d+)'/.exec(cfg);
check('vite.config.ts 里写明了 build.target', !!targetMatch, targetMatch ? targetMatch[1] : '没找到');
check('vite.config.ts 的 cssTarget 与 build.target 一致', /cssTarget:\s*\[\s*'(?:chrome|edge|firefox|safari|es)\d+'\s*\]/.test(cfg),
  (cfg.match(/cssTarget:[^\n]+/) || [''])[0].trim());
const target = targetMatch ? targetMatch[1] : 'chrome107';

if (!fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('FAIL 没有 dist/index.html —— 先跑 npm run build');
  process.exit(1);
}

const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const entries = [...html.matchAll(/<script[^>]*type="module"[^>]*src="([^"]+)"/g)].map((m) => m[1]);
check('产物里有且只有一个入口 module script', entries.length === 1, entries.join(', '));

/* 启动看门狗:入口解析失败时它要能兜住(它是内联经典脚本,不受模块语法影响) */
check('产物保留了启动看门狗(dfae-boot-fail)', html.includes('dfae-boot-fail'));
check('看门狗是内联经典脚本(不是 module)', /<script>\s*\(function \(\) \{\s*var root = document\.documentElement/.test(html));

for (const src of entries) {
  const file = path.join(dist, src.replace(/^\//, ''));
  const code = fs.readFileSync(file, 'utf8');
  check(src + ' 不含顶层 await', !/^\s*await[\s(]/m.test(code));
  try {
    esbuild.transformSync(code, { loader: 'js', format: 'esm', target });
    check(src + ' 能按 ' + target + ' 解析', true);
  } catch (err) {
    check(src + ' 能按 ' + target + ' 解析', false, String(err.message).split('\n')[0]);
  }
}

/* CSS:老内核不认 inset / dvh / flex gap。这几条兜底一旦被"清理"掉,手机上就是
 * 浮层铺不满、面板高度塌陷、按钮贴在一起 —— 回归照旧要拦。 */
const cssFiles = fs.readdirSync(path.join(dist, 'assets')).filter((f) => f.endsWith('.css'));
const allCss = cssFiles.map((f) => fs.readFileSync(path.join(dist, 'assets', f), 'utf8')).join('\n');
check('CSS 里没有 inset 简写(Chromium < 87 不认)', !/(?<![\w-])inset\s*:/.test(allCss));
check('dvh 声明前有 vh 兜底', /height:100vh;height:100dvh/.test(allCss));
check('浮层底色在 color-mix 之前有纯色兜底(旧内核没有 color-mix)', /background:var\(--bg-deep\);background:color-mix/.test(allCss));

console.log(failures ? '\nFAILED ' + failures : '\nALL PASS');
process.exit(failures ? 1 : 0);
