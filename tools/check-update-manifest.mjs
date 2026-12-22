#!/usr/bin/env node
/* ============================================================================
 * 常驻(纯 Node,不拉 Electron / 浏览器):更新检查的 GitCode 静态清单口径
 *   node tools/check-update-manifest.mjs
 * 覆盖:package.json → 发行版形状、产物命名、下载地址指向 GitCode、版本比较、Setup 挑选。
 * ========================================================================== */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const m = require('../electron/update-manifest.cjs');
let failed = 0; let passed = 0;
const check = (name, ok, detail = '') => { if (ok) { passed++; console.log('PASS ' + name + (detail ? '  -> ' + detail : '')); } else { failed++; console.log('FAIL ' + name + '  -> ' + detail); } };

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const rel = m.releaseFromPackageJson(pkg);
const tag = 'v' + pkg.version;
check('tag_name 取版本号并带 v 前缀', rel.tag_name === tag && rel.name === tag, rel.tag_name);
check('HTML 页面指向 GitCode 发行版', rel.html_url === 'https://gitcode.com/TFR-Studios/DeltaForceAnimation_app/releases/tag/' + tag, rel.html_url);
check('四个安装包附件齐全', rel.assets.length === 4 && rel.assets.every((a) => a.name && a.browser_download_url), JSON.stringify(rel.assets.map((a) => a.name)));
const setup = rel.assets.find((a) => /Setup-/.test(a.name));
check('Setup 地址走 GitCode 下载路径', !!setup && setup.browser_download_url === 'https://gitcode.com/TFR-Studios/DeltaForceAnimation_app/releases/download/' + tag + '/' + setup.name, setup && setup.browser_download_url);
const apk = rel.assets.find((a) => /\.apk$/.test(a.name));
check('APK 命名与发版一致', !!apk && apk.name === 'dfae-' + pkg.version + '-arm64-v8a.apk', apk && apk.name);
check('windowsSetupAsset 返回 Setup 的 name/url', (() => { const a = m.windowsSetupAsset(rel); return !!a && a.name === setup.name && a.url === setup.browser_download_url; })());
check('manifest 请求带时间戳破缓存', m.manifestRequestUrl(123) === m.RAW_PACKAGE_JSON_URL + '?t=123' && m.RAW_PACKAGE_JSON_URL.includes('raw.gitcode.com') && m.RAW_PACKAGE_JSON_URL.endsWith('/raw/main/package.json'), m.manifestRequestUrl(123));
check('版本比较:1.1.8 比 1.1.7 新', m.isNewerVersion('v1.1.8', '1.1.7') === true);
check('版本比较:同版本不算新', m.isNewerVersion('v1.1.7', '1.1.7') === false);
check('版本比较:旧版本不算新', m.isNewerVersion('v1.1.6', '1.1.7') === false);
check('版本比较:1.1.10 比 1.1.9 新(数字段而非字符串)', m.isNewerVersion('v1.1.10', '1.1.9') === true);
check('版本比较:预发布低于正式版', m.isNewerVersion('v1.2.0-beta.1', '1.2.0') === false && m.isNewerVersion('v1.2.0', '1.2.0-beta.1') === true);
let bad = 0; for (const v of [undefined, '', '1.2', 'v1.2.3', 'abc', '1.2.3;rm']) { try { m.releaseFromPackageJson({ version: v }); } catch { bad++; } }
check('非法版本号一律抛错(不把坏响应当最新)', bad === 6, String(bad) + '/6');
check('无 Setup 附件时返回 null', m.windowsSetupAsset({ assets: [{ name: 'x.apk', browser_download_url: 'https://example.invalid/x.apk' }] }) === null);
console.log('');
console.log(failed ? ('FAILED ' + failed + ' 项,通过 ' + passed + ' 项') : ('ALL PASS (' + passed + ' 项)'));
process.exit(failed ? 1 : 0);
