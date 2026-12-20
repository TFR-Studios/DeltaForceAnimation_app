#!/usr/bin/env node
/* ============================================================================
 * 三角洲行动动画编辑器 —— 自助命令行工具(中文界面)
 *
 * 为什么用 Node 写而不是 .bat:
 *   cmd.exe 的代码页会撕裂中文,实测 .bat 里写中文会被当成命令执行而报错。
 *   Node 在 Windows 控制台里直接写 UTF-8,中文不会有问题。
 *   所以界面放在这里,外面只留一个不含任何中文的 .bat 启动器。
 *
 * 用法:
 *   node scripts/dfae-cli.mjs            进菜单
 *   node scripts/dfae-cli.mjs commit     直接提交代码
 *   node scripts/dfae-cli.mjs release    直接发布新版本
 *   node scripts/dfae-cli.mjs upload     直接上传安装包
 *   node scripts/dfae-cli.mjs status     直接查发布状态
 *   node scripts/dfae-cli.mjs sync       从 GitHub 补同步发行版到 GitCode
 * ========================================================================== */
import { createInterface } from 'node:readline';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdtempSync, copyFileSync, rmSync, createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = process.cwd();
/* GitHub 是主仓库;GitCode 现在是普通仓库(不是镜像仓),
 * 代码和发行版都放在同名仓库里,全部由本工具从本机推过去(没有云端流水线)。 */
const GH_REPO = 'TFR-Studios/DeltaForceAnimation_app';
const GITCODE_REPO = 'TFR-Studios/DeltaForceAnimation_app';
const GITCODE_URL = 'https://gitcode.com/' + GITCODE_REPO + '.git';
const NL = String.fromCharCode(10);
const ESC = String.fromCharCode(27);

/* ---------- 颜色(设了 NO_COLOR 就退化纯文本) ---------- */
const USE_COLOR = !process.env.NO_COLOR;
const paint = (code) => (s) => (USE_COLOR ? ESC + '[' + code + 'm' + String(s) + ESC + '[0m' : String(s));
const bold = paint('1');
const dim = paint('2');
const red = paint('31');
const green = paint('32');
const yellow = paint('33');
const cyan = paint('36');
const gray = paint('90');

/* ---------- 输出小工具 ---------- */
const rule = (ch = '─', n = 62) => gray(ch.repeat(n));
const title = (t) => { console.log(''); console.log(bold(cyan('  ' + t))); console.log(rule()); };
const step = (t) => console.log('  ' + cyan('▸') + ' ' + t);
const ok = (t) => console.log('  ' + green('✔') + ' ' + t);
const warn = (t) => console.log('  ' + yellow('!') + ' ' + t);
const bad = (t) => console.log('  ' + red('✘') + ' ' + t);
const info = (t) => console.log('  ' + gray('·') + ' ' + t);
const indent = (t, pad = '    ') => t.split(NL).map((l) => pad + l).join(NL);

/* ---------- 交互 ---------- */
let rl = null;
function reader() {
  if (!rl) {
    rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.on('SIGINT', () => { console.log(''); process.exit(130); });
  }
  return rl;
}
function ask(q) {
  return new Promise((resolve) => reader().question(q, (a) => resolve(a)));
}
function closeReader() { if (rl) { rl.close(); rl = null; } }

/* ---------- 跑命令 ---------- */
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    ...opts,
  });
  return { code: r.status, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}
const git = (...args) => run('git', args);
const node = (...args) => run(process.execPath, args);

/* 确保本地有 gitcode 远端(凭据走 Windows 凭据管理器里的 GitCode 令牌) */
function ensureGitCodeRemote() {
  const cur = git('remote', 'get-url', 'gitcode');
  if (cur.code !== 0) {
    const add = git('remote', 'add', 'gitcode', GITCODE_URL);
    if (add.code !== 0) { bad('无法添加 gitcode 远端:'); console.log(indent(add.out)); return false; }
    return true;
  }
  if (cur.out.trim() !== GITCODE_URL) {
    const set = git('remote', 'set-url', 'gitcode', GITCODE_URL);
    if (set.code !== 0) { bad('无法更新 gitcode 远端:'); console.log(indent(set.out)); return false; }
  }
  return true;
}

const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/* 推一个 ref 到 GitCode;返回是否成功。
 * GitCode 的接收钩子偶尔会回报 ref lock 冲突(实际已经更新),所以失败后先比较
 * 远端/本地 sha,相同就视为成功,否则重试一次。 */
async function pushGitCode(refspec, force = false) {
  if (!ensureGitCodeRemote()) return false;
  const [localRef, remoteRef] = refspec.includes(':') ? refspec.split(':') : [refspec, refspec];
  for (let attempt = 1; attempt <= 2; attempt++) {
    step('git push 到 GitCode: ' + refspec);
    const args = ['push'];
    if (force) args.push('-f');
    args.push('gitcode', refspec);
    const r = git(...args);
    if (r.code === 0) { ok('已推送到 GitCode'); return true; }

    const local = git('rev-parse', localRef);
    const remote = git('ls-remote', 'gitcode', remoteRef);
    const remoteSha = remote.code === 0 ? (remote.out.split(/\s+/)[0] || '') : '';
    if (local.code === 0 && remoteSha && remoteSha === local.out.trim()) {
      ok('远端已经是这个提交,视为推送成功');
      return true;
    }
    if (attempt === 1) {
      warn('GitCode 推送冲突,1.5 秒后重试一次...');
      sleepSync(1500);
      continue;
    }
    bad('GitCode 推送失败(令牌/网络/权限):');
    console.log(indent(r.out));
    return false;
  }
  return false;
}

/* ---------- 读仓库状态 ---------- */
function pkgVersion() {
  try { return JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; } catch { return '(读不到)'; }
}
function gitBranch() {
  const r = git('rev-parse', '--abbrev-ref', 'HEAD');
  return r.code === 0 ? r.out : '(未知)';
}
function gitDirty() {
  const r = git('status', '--porcelain');
  if (r.code !== 0) return '(未知)';
  return r.out ? '有 ' + r.out.split(NL).length + ' 处未提交' : '干净';
}
function latestTag() {
  const r = git('describe', '--tags', '--abbrev=0');
  return r.code === 0 ? r.out : '(还没有标签)';
}
function aheadBehind() {
  const r = git('rev-list', '--left-right', '--count', 'origin/main...HEAD');
  if (r.code !== 0) return '';
  const [behind, ahead] = r.out.split(/[ \t]+/).map((x) => parseInt(x, 10) || 0);
  if (!ahead && !behind) return '与 GitHub 一致';
  const bits = [];
  if (ahead) bits.push('领先 ' + ahead + ' 个提交');
  if (behind) bits.push('落后 ' + behind + ' 个提交');
  return bits.join(',');
}

/* ---------- 各个动作 ---------- */

async function actionCommit() {
  title('提交代码');
  const dirty = git('status', '--porcelain');
  if (dirty.code !== 0) { bad('当前目录不是 git 仓库。'); return; }
  if (!dirty.out) { info('没有需要提交的改动,先回去改点东西再回来。'); return; }
  console.log(dim('  本次会提交这些改动:'));
  console.log(indent(dirty.out));
  console.log('');
  const msg = (await ask('  这次改了什么?(必填,一句话说清): ')).trim();
  if (!msg) { warn('没写说明,已取消。'); return; }

  step('git add -A');
  const a = git('add', '-A');
  if (a.code !== 0) { bad('git add 失败:'); console.log(indent(a.out)); return; }

  step('git commit');
  const c = git('commit', '-m', msg);
  if (c.code !== 0) { bad('提交失败(可能是 git 用户名/邮箱没配):'); console.log(indent(c.out)); return; }
  ok('已提交');

  step('git push 到 GitHub');
  const u = git('push');
  if (u.code !== 0) {
    bad('推送失败(网络或凭据问题)。提交已经做好,修好网络后重跑本工具即可。');
    console.log(indent(u.out));
    return;
  }
  ok('已推送到 GitHub');

  step('git push 到 GitCode');
  const g = await pushGitCode('HEAD:main');
  if (!g) warn('GitHub 已成功,GitCode 这次没推上去;修好令牌/网络后重跑本工具即可。');
  console.log('');
  info(g ? 'GitHub 与 GitCode 已同步。' : 'GitHub 已同步,GitCode 待重试。');
  info('本次没有打包 —— 要出安装包请选「发布新版本」。');
}

async function actionRelease() {
  title('发布新版本');
  const cur = pkgVersion();
  info('当前版本 ' + bold('v' + cur));
  info('最新标签 ' + latestTag());
  console.log('');
  console.log('  ' + bold('1') + '  补丁版  (' + dim('修 bug,最常用') + ')   ' + cur + ' → 最后一位 +1');
  console.log('  ' + bold('2') + '  次版本  (' + dim('加了新功能') + ')     ' + cur + ' → 中间位 +1,末位归零');
  console.log('  ' + bold('3') + '  大版本  (' + dim('不兼容的大改') + ')   ' + cur + ' → 首位 +1,后两位归零');
  console.log('  ' + bold('4') + '  我自己指定版本号');
  console.log('');
  const ch = (await ask('  选 1-4 后回车: ')).trim();
  let bump = 'patch';
  if (ch === '2') bump = 'minor';
  else if (ch === '3') bump = 'major';
  else if (ch === '4') {
    bump = (await ask('  输入版本号(形如 1.2.3): ')).trim();
    if (!bump) { warn('没输入版本号,已取消。'); return; }
  }

  console.log('');
  console.log(dim('  接下来会自动做这些事(全部在本机完成,没有云端流水线):'));
  console.log(dim('    1. 改三个文件的版本号(package.json / tauri.conf.json / Cargo.toml)'));
  console.log(dim('    2. 按提交记录起草发布说明'));
  console.log(dim('    3. 提交 + 推送 + 打标签 + 推标签(GitHub 与 GitCode 两条远端)'));
  console.log(dim('    4. 本地打包(Windows 安装包 + 安卓 APK,约 8-10 分钟)'));
  console.log(dim('    5. 建/更新两处发行版并挂上安装包(GitHub 与 GitCode)'));
  console.log('');
  const go = (await ask('  确认开始?(输入 y 回车开始,直接回车取消): ')).trim().toLowerCase();
  if (go !== 'y') { info('已取消。'); return; }

  step('[1/5] 改版本号 + 起草说明');
  const b = node('scripts/bump-version.mjs', bump, '--notes');
  console.log(indent(b.out));
  if (b.code !== 0) { bad('改版本号失败,已停止。'); return; }

  const next = pkgVersion();
  const tag = 'v' + next;
  const notesFile = path.join(ROOT, 'docs', 'RELEASE_NOTES_' + tag + '.md');

  console.log('');
  info('发布说明在:' + ' docs/RELEASE_NOTES_' + tag + '.md');
  info('建议改写成「给用户看的话」(下载哪个、能不能用、有什么坑)。');
  const ed = (await ask('  现在打开记事本编辑吗?(输入 y 打开,直接回车跳过): ')).trim().toLowerCase();
  if (ed === 'y' && existsSync(notesFile)) {
    closeReader();
    console.log(dim('  (记事本关掉后会自动继续)'));
    spawnSync('notepad', [notesFile], { stdio: 'inherit' });
  }

  step('[2/5] 提交');
  const a2 = git('add', '-A');
  if (a2.code !== 0) { bad('git add 失败'); console.log(indent(a2.out)); return; }
  const c2 = git('commit', '-m', 'chore: ' + tag);
  if (c2.code !== 0) { bad('提交失败:'); console.log(indent(c2.out)); return; }
  ok('已提交 ' + tag);

  step('[3/5] 推送到 GitHub + GitCode');
  const u2 = git('push');
  if (u2.code !== 0) { bad('GitHub 推送失败。修好后重跑本工具,或手动 git push。'); console.log(indent(u2.out)); return; }
  ok('已推送到 GitHub');
  const g2 = await pushGitCode('HEAD:main');
  if (!g2) warn('GitCode 分支没推上去;可以稍后重跑本工具,或用菜单 1 补推。');

  step('[4/5] 打标签并推送');
  const exists = git('rev-parse', '-q', '--verify', 'refs/tags/' + tag).code === 0;
  const t1 = git('tag', '-f', tag);
  if (t1.code !== 0) { bad('打标签失败:'); console.log(indent(t1.out)); return; }
  if (exists) warn('这个标签之前就存在,会用强制更新覆盖远端。');
  /* 两条远端都要有标签:GitCode 先推(它的发行版直接吃这个标签),GitHub 后推 */
  const gTag = await pushGitCode('refs/tags/' + tag, true);
  if (!gTag) warn('GitCode 标签没推上去;修好令牌后重跑,或手动 git push gitcode ' + tag);
  const pushArgs = exists ? ['push', '-f', 'origin', tag] : ['push', 'origin', tag];
  const t2 = git(...pushArgs);
  if (t2.code !== 0) { bad('推 GitHub 标签失败。手动重试: git push -f origin ' + tag); console.log(indent(t2.out)); return; }
  ok('标签 ' + tag + ' 已推送到 GitHub + GitCode');

  console.log('');
  info('标签已就位。接下来是本机打包 —— 没有云端流水线,包只在这台机器上出。');

  /* [5/5] 本地打包 + 上传两处发行版。
   * 没有云端流水线:GitHub 的 Release 也由这里建(API 直传附件)。
   * 为什么坚持本机上传:GitHub runner 传到 GitCode 只有几百 KB/s,302 MB 要 40 分钟还会断
   * (v1.1.0 就是在这里把 Setup 和 APK 弄丢的);本机实测 10~19 MB/s。 */
  step('[5/5] 本地打包并上传发行版');
  console.log(dim('  说明:这一步会占用几分钟 CPU,期间不要关闭窗口。'));
  console.log('');
  console.log(dim('  只想要安装包、不发布:直接双击 构建应用.bat 就行,不必走本流程。'));
  console.log('');
  const doLocal = (await ask('  现在本地打包并上传?(输入 y 开始,直接回车跳过): ')).trim().toLowerCase();
  if (doLocal !== 'y') {
    info('已跳过打包。之后双击「构建应用.bat」出包,再用菜单 3「上传安装包到 GitCode」补传即可。');
  } else {
    const builds = [
      { name: 'Windows(安装包 + 便携版 + 免安装目录)', cmd: npmCmd(), args: ['run', 'dist'] },
      { name: 'Android APK(aarch64 release)', cmd: npmCmd(), args: ['run', 'tauri', 'android', 'build', '--', '--apk', '-t', 'aarch64'], env: ndkEnv() },
    ];
    let buildOk = true;
    for (const b of builds) {
      step('打包:' + b.name);
      const r = spawnSync(b.cmd, b.args, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...(b.env || {}) } });
      if (r.status !== 0) { bad(b.name + ' 打包失败(退出码 ' + r.status + ')'); buildOk = false; break; }
      ok(b.name + ' 完成');
    }

    if (!buildOk) {
      warn('本地打包没全成,GitCode 先用已有的包补传。修好可重跑菜单 3。');
    }
    const files = localAssets().filter((f) => f.name.includes(next) || f.name.startsWith('dfae-' + next));
    if (!files.length) {
      warn('本地没找到 ' + tag + ' 的安装包,跳过上传。');
    } else {
      console.log('');
      console.log(dim('  本次要挂到 ' + tag + ' 的附件:'));
      for (const f of files) console.log(dim('    · ' + f.name + '  ' + mb(f.size)));
      console.log('');

      /* GitHub 先建发行版(它是主仓库,更新检查与文档里的下载页都指它),
       * 再传 GitCode。GitHub 没令牌不影响 GitCode 那一步。 */
      step('上传到 GitHub 发行版');
      await pushAssetsToGitHub(tag, files);

      const token = process.env.GITCODE_TOKEN || gitCredentialToken();
      if (!token) {
        warn('没有 GitCode 令牌,跳过 GitCode。设置 GITCODE_TOKEN 或先 git push 一次 GitCode 再重跑菜单 3。');
      } else {
        step('上传到 GitCode 发行版');
        await pushAssetsToGitCode(tag, files, token);
      }
    }
  }

  console.log('');
  console.log(rule('═'));
  console.log(bold(green('  发布流程完成!')));
  console.log(rule('═'));
  console.log('');
  console.log('  这次做的事(全部在本机,没有云端流水线):');
  console.log('    1. 三处版本号对齐 + 起草发布说明');
  console.log('    2. 提交、推送、打标签(GitHub + GitCode 两条远端)');
  console.log('    3. 本地打包(Windows;选了 Android 才有 APK)');
  console.log('    4. 两处发行版挂上安装包');
  console.log('');
  console.log('  核对两边是否一致: 管理工具 → 4「检查发布状态」');
  console.log('');
  console.log('  发行版: ' + cyan('https://github.com/' + GH_REPO + '/releases'));
  console.log('          ' + cyan('https://gitcode.com/' + GITCODE_REPO + '/releases'));
  console.log('');
  const open = (await ask('  现在打开 GitHub 发行版页面吗?(输入 y 打开): ')).trim().toLowerCase();
  if (open === 'y') {
    spawnSync('cmd', ['/c', 'start', '', 'https://github.com/' + GH_REPO + '/releases'], { stdio: 'ignore' });
  }
}

/* 打包用的小工具:npm 在 Windows 上是 npm.cmd;安卓要带 NDK 环境 */
function npmCmd() {
  return process.platform === 'win32' ? 'npm.cmd' : 'npm';
}
function ndkEnv() {
  const base = path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk', 'ndk', '25.2.9519653');
  if (!existsSync(base)) return {};
  return { NDK_HOME: base, ANDROID_NDK_HOME: base };
}

/* 把本地文件传到 GitCode 发行版:复制到临时目录后交给 publish-to-gitcode.mjs,
 * 与菜单 3 走完全同一条上传逻辑(幂等、只补缺、按体积从小到大传)。 */
async function pushAssetsToGitCode(tag, files, token) {
  const tmp = mkdtempSync(path.join(tmpdir(), 'dfae-upload-'));
  try {
    for (const f of files) copyFileSync(f.file, path.join(tmp, f.name));
    const notes = path.join(ROOT, 'docs', 'RELEASE_NOTES_' + tag + '.md');
    const argv = [path.join(ROOT, 'scripts', 'publish-to-gitcode.mjs'), tag, tmp];
    if (existsSync(notes)) argv.push(notes);
    const r = spawnSync(process.execPath, argv, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, GITCODE_TOKEN: token } });
    if (r.status === 0) { console.log(''); ok('GitCode 附件已就绪'); }
    else { console.log(''); bad('GitCode 上传失败(退出码 ' + r.status + '),可用菜单 3 补传。'); }
  } finally {
    try { rmSync(tmp, { recursive: true, force: true }); } catch { /* 忽略 */ }
  }
}

/* ---------- GitHub 发行版:建 Release + 直传附件 ----------
 * 没有 Actions 之后,GitHub 的发行版也由本机建:
 *   1) 先按标签找发行版,找不到就用发布说明(或空正文)建一个;
 *   2) 同名附件已存在且体积一致 → 跳过;体积不一致 → 先删再传(幂等,可反复重跑);
 *   3) 大文件(约 88MB)一次性读进内存再 POST;Node 20 的 fetch 支持 Buffer 直接当 body。 */
const GH_API = 'https://api.github.com/repos/' + GH_REPO;
const GH_UPLOAD = 'https://uploads.github.com/repos/' + GH_REPO;

/* GitHub 令牌来源:环境变量 GITHUB_TOKEN → git 凭据管理器(host=github.com)。
 * 权限要够建发行版与上传附件(repo / Contents: Read and write)。 */
function githubToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  try {
    const r = spawnSync('git', ['credential', 'fill'], {
      input: 'protocol=https' + NL + 'host=github.com' + NL + NL,
      encoding: 'utf8',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    const m = /password=(.+)/.exec(r.stdout || '');
    return m ? m[1].trim() : '';
  } catch { return ''; }
}

async function ghRequest(url, init = {}) {
  const token = githubToken();
  const r = await fetch(url, {
    ...init,
    headers: {
      'User-Agent': 'dfae-cli',
      Accept: 'application/vnd.github+json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(init.headers || {}),
    },
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  return { ok: r.ok, status: r.status, data, text };
}

async function pushAssetsToGitHub(tag, files) {
  if (!githubToken()) {
    warn('没有 GitHub 令牌,跳过 GitHub 发行版。');
    info('设置环境变量 GITHUB_TOKEN(勾 repo 权限),或先 git push 一次让凭据管理器记住,再重跑流程。');
    return false;
  }
  const notes = path.join(ROOT, 'docs', 'RELEASE_NOTES_' + tag + '.md');
  const body = existsSync(notes) ? readFileSync(notes, 'utf8') : '';

  let rel = await ghRequest(GH_API + '/releases/tags/' + tag);
  if (rel.status === 404) {
    step('新建 GitHub 发行版 ' + tag);
    rel = await ghRequest(GH_API + '/releases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tag_name: tag, name: tag, body, draft: false, prerelease: false }),
    });
  }
  if (!rel.ok || !rel.data || !rel.data.id) {
    bad('GitHub 发行版不可用:HTTP ' + rel.status);
    if (rel.text) console.log(indent(rel.text.slice(0, 400)));
    return false;
  }

  const releaseId = rel.data.id;
  const existing = new Map(((rel.data.assets || [])).map((a) => [a.name, a]));
  for (const f of files) {
    const old = existing.get(f.name);
    if (old && old.size === f.size) { info(f.name + ' 已在发行版里,跳过'); continue; }
    if (old) {
      step('替换旧附件 ' + f.name);
      await ghRequest(GH_API + '/releases/assets/' + old.id, { method: 'DELETE' });
    }
    step('上传 ' + f.name + ' (' + mb(f.size) + ')');
    const buf = readFileSync(f.file);
    const up = await ghRequest(GH_UPLOAD + '/releases/' + releaseId + '/assets?name=' + encodeURIComponent(f.name), {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(buf.length) },
      body: buf,
    });
    if (!up.ok) {
      bad('上传失败:HTTP ' + up.status);
      if (up.text) console.log(indent(up.text.slice(0, 300)));
      return false;
    }
  }
  ok('GitHub 发行版已就绪');
  return true;
}

/* 找出本地已经打好的安装包 */
/* 从 git 凭据管理器取 GitCode 令牌(即平时 git push 用的那份)。
 * 只读一次、只在内存里用,不落盘、不打印。取不到就返回空串。 */
function gitCredentialToken() {
  try {
    const r = spawnSync('git', ['credential', 'fill'], {
      input: 'protocol=https' + NL + 'host=gitcode.com' + NL + NL,
      encoding: 'utf8',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    const m = /password=(.+)/.exec(r.stdout || '');
    return m ? m[1].trim() : '';
  } catch { return ''; }
}

function localAssets() {
  const found = [];
  const add = (dir, filter) => {
    const full = path.join(ROOT, dir);
    if (!existsSync(full)) return;
    for (const name of readdirSync(full)) {
      const f = path.join(full, name);
      try { if (!statSync(f).isFile()) continue; } catch { continue; }
      if (filter && !filter(name)) continue;
      found.push({ name, file: f, size: statSync(f).size });
    }
  };
  /* 默认只列出当前版本的包:release\ 里可能还躺着 1.0.0 的旧 exe,
   * 补传时选错就会把旧版本传到新版本的发行版上。 */
  /* macOS 的 arm64 dmg 也纳入发布资产(以前只认 exe/zip,mac 包传不上去)。
   * .blockmap 是 electron-builder 的增量更新元数据,不是给用户下的安装包,排除。 */
  add('release', (n) => (n.endsWith('.exe') || n.endsWith('.zip') || n.endsWith('.dmg')) && n.includes(pkgVersion()));
  /* 安卓产物:gradle 给的是 app-universal-release.apk,但发行版里必须叫
   * dfae-<版本>-arm64-v8a.apk(发行说明、更新检查、用户认知都按这个名字)。
   * 以前直接拿 gradle 的文件名上传,GitCode 上就会出现一个没人认识的名字。 */
  const apkDirs = [
    path.join('src-tauri', 'gen', 'android', 'app', 'build', 'outputs', 'apk', 'universal', 'release'),
    path.join('src-tauri', 'gen', 'android', 'app', 'build', 'outputs', 'apk', 'universal', 'debug'),
  ];
  /* 只取一个 APK,且只认 release 目录。
   * 这里以前把 debug 目录也扫了:debug APK 有 288 MB(release 27 MB),而且两个文件
   * 改名后同名 —— 补传时会把 debug 包当成正式包传上去。 */
  const apkPicked = { done: false };
  for (const dir of apkDirs) {
    if (apkPicked.done) break;
    const full = path.join(ROOT, dir);
    if (!existsSync(full)) continue;
    for (const name of readdirSync(full)) {
      if (!name.endsWith('.apk')) continue;
      const f = path.join(full, name);
      try { if (!statSync(f).isFile()) continue; } catch { continue; }
      found.push({ name: 'dfae-' + pkgVersion() + '-arm64-v8a.apk', file: f, size: statSync(f).size });
      apkPicked.done = true;
      break;
    }
  }
  /* 兜底去重:同名只留第一个(优先级 = 前面的目录 / 前面的文件) */
  const seen = new Set();
  const unique = [];
  for (const f of found) {
    if (seen.has(f.name)) continue;
    seen.add(f.name);
    unique.push(f);
  }
  return unique.sort((a, b) => a.name.localeCompare(b.name));
}

const mb = (n) => (n / 1048576).toFixed(1) + ' MB';

async function actionUpload() {
  title('上传安装包到 GitCode');
  info('用途:当某个版本只发过 GitHub、GitCode 仓库还没有安装包时,用这个补上去。');
  console.log('');

  const files = localAssets();
  if (!files.length) {
    warn('本地没找到打好的安装包。');
    info('路径找的是 release\\*.exe / release\\*.zip / release\\*.dmg 和安卓的 build 输出目录。');
    info('先跑一次「构建应用.bat」,或者从 GitHub 的发行版下载下来再传。');
    return;
  }

  console.log(dim('  本地找到这些安装包:'));
  files.forEach((f, i) => {
    console.log('    ' + bold(String(i + 1)) + '  ' + f.name + '  ' + gray('(' + mb(f.size) + ')'));
  });
  console.log('');
  const pick = (await ask('  传哪些?(输入编号,多个用逗号隔开;直接回车 = 全部): ')).trim();
  let chosen = files;
  if (pick) {
    chosen = pick.split(',').map((x) => files[parseInt(x, 10) - 1]).filter(Boolean);
    if (!chosen.length) { warn('没选中任何文件,已取消。'); return; }
  }

  const tag = (await ask('  传到哪个版本?(回车 = ' + latestTag() + '): ')).trim() || latestTag();
  if (tag.startsWith('(')) { warn('还没有标签可用,请先发布一个版本。'); return; }

  /* 令牌来源,按"最省事"排序:
   *   1) 环境变量 GITCODE_TOKEN
   *   2) git 凭据管理器里 push GitCode 用的那份(平时 git push 成功过就一定有)
   *   3) 手输(兜底;窗口里粘贴会显示出来,所以尽量别走到这一步) */
  let token = process.env.GITCODE_TOKEN || gitCredentialToken();
  if (token) info('已从 git 凭据管理器取到 GitCode 令牌');
  if (!token) {
    info('需要一个 GitCode 访问令牌(GitCode 右上角头像 → 设置 → 访问令牌)。');
    info('建议设成环境变量 GITCODE_TOKEN,这样以后不用每次输入。');
    token = (await ask('  粘贴令牌(输入的内容会显示在屏幕上): ')).trim();
  }
  if (!token) { warn('没有令牌,已取消。'); return; }

  console.log('');
  console.log(dim('  将上传到 GitCode 的 ' + tag + ' 发行版:'));
  for (const f of chosen) console.log(dim('    · ' + f.name + '  ' + mb(f.size)));
  console.log('');
  const go = (await ask('  确认?(输入 y 回车开始): ')).trim().toLowerCase();
  if (go !== 'y') { info('已取消。'); return; }

  step('上传中...');
  await pushAssetsToGitCode(tag, chosen, token);
  info('下载页: https://gitcode.com/' + GITCODE_REPO + '/releases');
}

/* 对比两边的发行版附件 */
async function fetchJson(url) {
  try {
    /* GitCode 的匿名接口有共享限流(实测会直接 429),带上令牌才稳定 ——
     * 令牌来源与上传一致:环境变量 → git 凭据管理器。GitHub 侧不需要。 */
    const headers = { 'User-Agent': 'dfae-cli', Accept: 'application/vnd.github+json' };
    if (/gitcode\.com/i.test(url)) {
      const tk = process.env.GITCODE_TOKEN || gitCredentialToken();
      if (tk) headers.Authorization = 'Bearer ' + tk;
    }
    const r = await fetch(url, { headers });
    if (!r.ok) return { error: 'HTTP ' + r.status };
    return { data: await r.json() };
  } catch (e) { return { error: '连不上:' + String(e.message || e).slice(0, 60) }; }
}

async function actionStatus() {
  title('检查发布状态');
  const tag = (await ask('  查哪个版本?(回车 = ' + latestTag() + '): ')).trim() || latestTag();
  if (tag.startsWith('(')) { warn('还没有标签。'); return; }
  console.log('');
  step('查询 GitHub ...');
  const gh = await fetchJson('https://api.github.com/repos/' + GH_REPO + '/releases/tags/' + tag);
  step('查询 GitCode ...');
  const gc = await fetchJson('https://api.gitcode.com/api/v5/repos/' + GITCODE_REPO + '/releases/tags/' + tag);

  const ghNames = gh.data ? (gh.data.assets || []).map((a) => a.name) : [];
  const gcNames = gc.data ? (gc.data.assets || []).map((a) => a.name) : [];
  const ghErr = gh.error;
  const gcErr = gc.error;

  const ghReal = ghNames.filter((n) => !n.endsWith('.zip') || n.includes('win-unpacked'));
  const gcReal = gcNames.filter((n) => !/^v[0-9]/.test(n));

  console.log('  ' + bold('GitHub') + '   ' + (ghErr ? red(ghErr) : green(ghReal.length + ' 个安装包')));
  for (const n of ghReal) console.log('      ' + green('✔') + ' ' + n);
  console.log('');
  console.log('  ' + bold('GitCode') + ' ' + (gcErr ? red(gcErr) : green(gcReal.length + ' 个安装包')));
  for (const n of gcReal) console.log('      ' + green('✔') + ' ' + n);
  console.log('');

  const missing = ghReal.filter((n) => !gcReal.includes(n));
  if (!ghErr && ghReal.length) {
    if (gcErr === 'HTTP 404') {
      warn('GitCode 上还没有这个发行版(整个版本都缺)。');
      console.log('');
      info('用菜单 5「从 GitHub 补同步到 GitCode」一键补齐。');
    } else if (!gcErr && !missing.length) {
      ok('两边的安装包一致。');
    } else if (!gcErr && missing.length) {
      warn('GitCode 上缺少这些:');
      for (const n of missing) console.log('      ' + red('✘') + ' ' + n);
      console.log('');
      info('可以用菜单 5「从 GitHub 补同步到 GitCode」补上去。');
    }
  }
  console.log('');
  console.log('  GitHub : ' + cyan('https://github.com/' + GH_REPO + '/releases/tag/' + tag));
  console.log('  GitCode: ' + cyan('https://gitcode.com/' + GITCODE_REPO + '/releases'));
}

/* 从 GitHub 补同步到 GitCode:不依赖本地产物,直接把 GitHub 发行版的附件搬过去。
 * 适用场景:某个版本当初只在 GitHub 发了(比如 v1.0.2 的 GITCODE_TOKEN 没配),
 * 或者本地已经没有了那一版的安装包。 */
async function actionSyncGitHub() {
  title('从 GitHub 同步发行版到 GitCode');
  info('用途:某个版本只在 GitHub 发过、GitCode 仓库缺安装包时,一键补齐。');
  info('不重新打包,直接下载 GitHub 发行版的附件再上传。');
  console.log('');

  const tag = (await ask('  同步哪个版本?(回车 = ' + latestTag() + '): ')).trim() || latestTag();
  if (tag.startsWith('(')) { warn('还没有标签可用。'); return; }

  step('查询 GitHub 发行版 ' + tag + ' ...');
  const rel = await fetchJson('https://api.github.com/repos/' + GH_REPO + '/releases/tags/' + tag);
  if (rel.error || !rel.data) {
    bad('GitHub 上查不到这个发行版:' + (rel.error || '没有数据'));
    return;
  }
  const assets = (rel.data.assets || []).filter((a) => a.name && !a.name.endsWith('.blockmap'));
  if (!assets.length) { bad('这个发行版没有附件。'); return; }

  console.log(dim('  将下载并上传这些附件:'));
  for (const a of assets) console.log('    · ' + a.name + '  ' + gray(mb(a.size)));

  let token = process.env.GITCODE_TOKEN || '';
  if (!token) {
    info('需要一个 GitCode 访问令牌(GitCode 右上角头像 → 设置 → 访问令牌)。');
    token = (await ask('  粘贴令牌(输入的内容会显示在屏幕上): ')).trim();
  }
  if (!token) { warn('没有令牌,已取消。'); return; }

  const go = (await ask('  确认?(输入 y 回车开始): ')).trim().toLowerCase();
  if (go !== 'y') { info('已取消。'); return; }

  const tmp = mkdtempSync(path.join(tmpdir(), 'dfae-sync-'));
  try {
    step('下载附件...');
    for (const a of assets) {
      const res = await fetch(a.browser_download_url, { headers: { 'User-Agent': 'dfae-cli', Accept: 'application/octet-stream' }, redirect: 'follow' });
      if (!res.ok || !res.body) throw new Error(a.name + ' 下载失败:HTTP ' + res.status);
      const out = path.join(tmp, a.name);
      await pipeline(Readable.fromWeb(res.body), createWriteStream(out));
      console.log('    ✔ ' + a.name);
    }

    /* 优先用仓库里的发布说明;旧版本可能没有,就退回 GitHub 发行版正文 */
    const docNotes = path.join(ROOT, 'docs', 'RELEASE_NOTES_' + tag + '.md');
    let notesFile;
    if (existsSync(docNotes)) {
      notesFile = docNotes;
    } else if (rel.data.body) {
      notesFile = path.join(tmp, 'RELEASE_NOTES.md');
      writeFileSync(notesFile, String(rel.data.body), 'utf8');
    }

    step('上传到 GitCode...');
    const args = [path.join(ROOT, 'scripts', 'publish-to-gitcode.mjs'), tag, tmp];
    if (notesFile) args.push(notesFile);
    const r = spawnSync(process.execPath, args, {
      cwd: ROOT,
      stdio: 'inherit',
      env: { ...process.env, GITCODE_TOKEN: token },
    });
    if (r.status === 0) {
      console.log('');
      ok('同步完成');
      info('下载页: https://gitcode.com/' + GITCODE_REPO + '/releases');
    } else {
      console.log('');
      bad('同步失败(退出码 ' + r.status + ')。看上面的输出定位原因。');
    }
  } catch (e) {
    bad('出错了:' + String(e.message || e));
  } finally {
    try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
}

/* ---------- 菜单 ---------- */
function header() {
  console.log('');
  console.log(rule('═'));
  console.log('  ' + bold('三角洲行动动画编辑器') + '  ' + gray('·  自助工具'));
  console.log(rule('═'));
  const v = pkgVersion();
  const b = gitBranch();
  const d = gitDirty();
  const t = latestTag();
  const ab = aheadBehind();
  console.log('  版本 ' + bold('v' + v) + '   分支 ' + bold(b) + '   改动 ' + (d === '干净' ? green(d) : yellow(d)));
  console.log('  最新标签 ' + bold(t) + (ab ? '   ' + gray(ab) : ''));
  console.log('');
}

const MENU = [
  ['1', '提交代码', '把改动提交并同时推送到 GitHub + GitCode(不含打包)', actionCommit],
  ['2', '发布新版本', '改版本号 → 起草说明 → 提交 → 打标签 → 本地打包 → 上传两处发行版', actionRelease],
  ['3', '上传安装包到 GitCode', '把本地打好的包补传到某个版本的发行版', actionUpload],
  ['4', '检查发布状态', '对比 GitHub 与 GitCode 两边的安装包', actionStatus],
  ['5', '从 GitHub 补同步到 GitCode', '某个版本只在 GitHub 发过、GitCode 缺安装包时,一键下载并补传', actionSyncGitHub],
];

function drawMenu() {
  MENU.forEach(([key, name, desc]) => {
    console.log('  ' + bold(cyan(key)) + '  ' + bold(name));
    console.log('     ' + gray(desc));
    console.log('');
  });
  console.log('  ' + bold(cyan('0')) + '  退出');
  console.log('');
}

async function menu() {
  while (true) {
    header();
    drawMenu();
    const raw = (await ask('  请输入编号后回车 › ')).trim();
    console.log('');
    if (raw === '0' || raw.toLowerCase() === 'q') break;
    const item = MENU.find(([k]) => k === raw);
    if (!item) { warn('没有这个选项,请输入 0-' + MENU.length + ' 之间的数字。'); continue; }
    try {
      await item[3]();
    } catch (e) {
      bad('出错了:' + String(e.message || e));
    }
    console.log('');
    await ask(gray('  按回车回到菜单 › '));
  }
  closeReader();
  console.log('');
  console.log(gray('  再见。'));
  console.log('');
}

/* ---------- 入口 ---------- */
const cmd = (process.argv[2] || '').toLowerCase();
const direct = {
  commit: actionCommit,
  release: actionRelease,
  upload: actionUpload,
  status: actionStatus,
  sync: actionSyncGitHub,
};

if (!existsSync(path.join(ROOT, 'package.json'))) {
  console.log('');
  bad('这里不是项目目录 —— 请从项目根目录运行(或者用项目里的 .bat 启动器)。');
  console.log('');
  process.exit(1);
}

if (direct[cmd]) {
  direct[cmd]().then(() => { closeReader(); console.log(''); });
} else {
  menu();
}
