/* 模块化删目录测试(常驻,纯 Node,不依赖浏览器):
 *   node tools/verify-modularity.mjs [--only audio,icons]
 *
 * 守的是这条性质:**一个功能 = 一个目录;删掉目录,入口与页面一起消失,构建照旧通过**。
 * 做法:逐个把 src/features/<id> 临时移走 -> npx tsc --noEmit -> vite build(产物写临时目录)
 *      -> 断言产物里再也找不到该功能的页面代码 -> 复原。全程不动 dist/,失败也会复原。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const FEATURES_DIR = path.join(ROOT, 'src', 'features');
const PARK = path.join(ROOT, '.modularity-park');
const OUT = path.join(ROOT, '.modularity-out');
const NPX = process.platform === 'win32' ? 'npx.cmd' : 'npx';

/* 每个功能在产物里的"指纹":页面实现里独有的字符串。删掉目录后这些字符串必须消失。 */
const FINGERPRINT = {
  audio: 'searchAudio',
  icons: 'icons-pagebtn',
  image: 'imged-picker',
  settings: 'settings-page',
};

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const only = (arg('only', '') || '').split(',').map((s) => s.trim()).filter(Boolean);

const ids = fs.readdirSync(FEATURES_DIR)
  .filter((name) => fs.existsSync(path.join(FEATURES_DIR, name, 'feature.ts')))
  .filter((name) => !only.length || only.includes(name))
  .sort();

if (!ids.length) { console.error('没有找到任何 src/features/<id>/feature.ts'); process.exit(2); }

const run = (cmd, argv) => spawnSync(cmd, argv, { stdio: 'pipe', encoding: 'utf8', shell: process.platform === 'win32' });
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
  const p = path.join(dir, d.name);
  return d.isDirectory() ? walk(p) : [p];
});

fs.mkdirSync(PARK, { recursive: true });
let failures = 0;
const out = [];
const check = (name, ok, extra = '') => { if (!ok) failures++; out.push((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  -> ' + extra : '')); };

const moved = [];
const restoreAll = () => {
  while (moved.length) {
    const { id } = moved.pop();
    const from = path.join(PARK, id);
    const to = path.join(FEATURES_DIR, id);
    if (fs.existsSync(from)) fs.renameSync(from, to);
  }
};

try {
  for (const id of ids) {
    const print = FINGERPRINT[id];
    if (!print) { check(id + ':有指纹串', false, 'FINGERPRINT 里没有登记'); continue; }
    const from = path.join(FEATURES_DIR, id);
    const to = path.join(PARK, id);
    if (fs.existsSync(to)) fs.rmSync(to, { recursive: true, force: true });
    fs.renameSync(from, to);
    moved.push({ id });

    const tsc = run(NPX, ['tsc', '--noEmit']);
    check('删掉 ' + id + ':tsc --noEmit 通过', tsc.status === 0, ((tsc.stdout || '') + (tsc.stderr || '')).slice(0, 400));

    fs.rmSync(OUT, { recursive: true, force: true });
    const build = run(NPX, ['vite', 'build', '--outDir', path.basename(OUT), '--emptyOutDir', '--logLevel', 'warn']);
    check('删掉 ' + id + ':vite build 通过', build.status === 0, ((build.stdout || '') + (build.stderr || '')).slice(0, 400));

    let hit = '';
    if (fs.existsSync(OUT)) {
      for (const file of walk(OUT)) {
        if (!/\.(js|css|html)$/.test(file)) continue;
        const text = fs.readFileSync(file, 'utf8');
        if (text.includes(print)) { hit = path.relative(ROOT, file); break; }
      }
    }
    check('删掉 ' + id + ':产物里不再有页面代码(' + print + ')', !hit, hit);

    fs.renameSync(to, from);
    moved.pop();
  }
} finally {
  restoreAll();
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.rmSync(PARK, { recursive: true, force: true });
}

/* 复原后再确认:所有功能目录都在、feature.ts 都能被扫到 */
for (const id of ids) {
  check('复原 ' + id + '/feature.ts', fs.existsSync(path.join(FEATURES_DIR, id, 'feature.ts')));
}

console.log(out.join('\n'));
console.log(failures ? '\nFAILED ' + failures : '\nALL PASS');
process.exit(failures ? 1 : 0);
