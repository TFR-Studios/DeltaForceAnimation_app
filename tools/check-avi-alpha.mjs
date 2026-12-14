#!/usr/bin/env node
/* 透明 AVI 帧编码的单元回归(常驻,纯 Node):node tools/check-avi-alpha.mjs
 *
 * 测的是 src/avi-frame.ts 的 rgbaToBgraBottomUp —— 透明 AVI 到底有没有 alpha、
 * 颜色有没有被预乘暗化,全在这一处。过去只能导出一个 5GB 成片再拿 ffmpeg 反推,
 * 现在直接把函数转译进来喂合成像素。
 *
 * 断言:
 *   1. 通道顺序 RGBA → BGRA;
 *   2. 行序翻转(DIB 是自下而上);
 *   3. alpha 直通:半透明像素的 RGB **原样保留**(预乘实现会把 255 压成 ~128)。
 * 退出码 0 = 全过。
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(root, 'src', 'avi-frame.ts'), 'utf8');
const js = esbuild.transformSync(src, { loader: 'ts', format: 'esm', target: 'es2020' }).code;
const mod = await import('data:text/javascript;base64,' + Buffer.from(js, 'utf8').toString('base64'));

let failures = 0;
const check = (label, ok, detail) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (detail === undefined ? '' : '  -> ' + detail));
  if (!ok) failures += 1;
};

/* 2×2 源图(自上而下,行 0 在上):
 *   (0,0) 红 不透明   (1,0) 绿 50%
 *   (0,1) 蓝 全透明   (1,1) 10,20,30 / alpha 64 */
const w = 2, h = 2;
const data = new Uint8ClampedArray([
  255, 0, 0, 255,    0, 255, 0, 128,
  0, 0, 255, 0,      10, 20, 30, 64,
]);
const out = mod.rgbaToBgraBottomUp({ data }, w, h);
const px = (i) => Array.from(out.slice(i * 4, i * 4 + 4));

check('输出长度 = w×h×4', out.length === w * h * 4, out.length);
check('行序翻转:第一行是源图最后一行', JSON.stringify(px(0)) === JSON.stringify([255, 0, 0, 0]), JSON.stringify(px(0)));
check('通道顺序 RGBA → BGRA(红)', JSON.stringify(px(2)) === JSON.stringify([0, 0, 255, 255]), JSON.stringify(px(2)));
check('alpha=64 的像素:RGB 原样(未预乘)', JSON.stringify(px(1)) === JSON.stringify([30, 20, 10, 64]), JSON.stringify(px(1)));
check('alpha=128 的像素:绿色没有被压暗', JSON.stringify(px(3)) === JSON.stringify([0, 255, 0, 128]), JSON.stringify(px(3)));
/* 预乘实现会得到 (0,127,0,128) —— 这一条专门钉死那种回退 */
check('不是预乘实现(绿色分量不是 ≈128)', px(3)[1] === 255, 'G=' + px(3)[1]);

console.log(failures ? '\nFAILED ' + failures : '\nALL PASS');
process.exit(failures ? 1 : 0);
