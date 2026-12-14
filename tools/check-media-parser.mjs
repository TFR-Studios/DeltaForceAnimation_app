/* 图片/图标解析器回归（常驻，纯 Node，不依赖游戏）：
 *   node tools/check-media-parser.mjs
 *
 * 本机没装三角洲时也必须有覆盖：全部用**合成二进制夹具**验证
 *   1) Texture2D 类判定（名称表 / 导入表，排除 Texture2DArray 等）
 *   2) 平台数据头启发式（parseTextureMeta）+ 图集老路径 parseAtlas 未回归
 *   3) 整张 mip 解码：BGRA（BGRA→RGBA 交换）、BC1（块压缩 → WASM 解码）
 *   4) mip 选择（预览 256 / 导出 2048 的取级规则）与盒式降采样
 *   5) 模糊搜索排序（完全匹配优先 / 分词 / 子序列 / 1 个错字 / kind 过滤）
 *   6) 老索引（v3）就地升级、未来版本与坏文件安全返回 null
 * 退出码 0 = 全过；失败逐条打印 FAIL。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const iconsDir = path.join(APP, 'electron', 'icons');
const { FORMATS, parseAtlas } = require(path.join(iconsDir, 'atlas.cjs'));
const { isTexture2DAsset, textureClassOf, parseTextureMeta, decodeTexture, downscaleBox, pickMipLevel } =
  require(path.join(iconsDir, 'texture.cjs'));
const idx = require(path.join(iconsDir, 'index.cjs'));

const out = [];
let failures = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failures++;
  out.push((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  -> ' + extra : ''));
};
/** 夹具构造期的自检：只在失败时记账，不刷 PASS 行。 */
const check2 = (name, ok, extra = '') => {
  if (!ok) { failures++; out.push('FAIL ' + name + (extra ? '  -> ' + extra : '')); }
};

/* ---------------------------------------------------------------------------
 * 合成夹具 1：cooked uasset（摘要区 + 名字表 + 一条类导入）
 * ------------------------------------------------------------------------- */
function buildPackage(opts) {
  const o = typeof opts === 'string' ? { className: opts } : (opts || {});
  const className = o.className || null;
  const imports = o.imports || [];
  const extraNames = o.extraNames || [];
  const names = [];
  const push = (n) => { if (n && !names.includes(n)) names.push(n); };
  push('None');
  if (className) push(className);
  push('/Script/Engine');
  for (const im of imports) { push(im.pkg); push(im.obj); }
  for (const n of extraNames) push(n);

  const recs = names.map((n) => {
    const s = Buffer.from(n + '\0', 'latin1');
    const rec = Buffer.alloc(4 + s.length + 4);
    rec.writeInt32LE(s.length, 0);
    s.copy(rec, 4);
    rec.writeUInt32LE(0, 4 + s.length); // FName 哈希（解析时忽略）
    return rec;
  });
  const entryImports = [];
  if (className) entryImports.push({ pkg: '/Script/Engine', obj: className });
  for (const im of imports) entryImports.push({ pkg: im.pkg, obj: im.obj });
  const NAME_OFFSET = 64;
  const nameBytes = recs.reduce((a, b) => a + b.length, 0);
  const importAt = NAME_OFFSET + nameBytes;
  const buf = Buffer.alloc(importAt + Math.max(1, entryImports.length) * 28 + 32);
  buf.fill(0xFF, importAt + entryImports.length * 28); // 导入表之后填 0xFF：解析器读到负索引就会停

  buf.writeUInt32LE(0x9E2A83C1, 0);   // magic
  buf.writeInt32LE(-4613, 4);        // LegacyFileVersion（本作自定义标记）
  buf.writeUInt32LE(864, 8);         // UE3Ver
  buf.writeInt32LE(522, 12);         // FileVersionUE4
  buf.writeInt32LE(0, 16);           // LicenseeVersion
  buf.writeInt32LE(0, 20);           // 自定义版本表条数
  buf.writeInt32LE(buf.length, 24);  // TotalHeaderSize
  buf.writeInt32LE(0, 28);           // FolderName：空串
  buf.writeUInt32LE(0, 32);          // PackageFlags
  buf.writeInt32LE(names.length, 36);
  buf.writeInt32LE(NAME_OFFSET, 40);

  let p = NAME_OFFSET;
  for (const rec of recs) { rec.copy(buf, p); p += rec.length; }

  const at = (n) => names.indexOf(n);
  check2('导入表放得下', importAt + entryImports.length * 28 + 32 <= buf.length);
  entryImports.forEach((im, i) => {
    const e = importAt + i * 28;
    buf.writeInt32LE(at(im.pkg), e);      // 包名
    buf.writeInt32LE(0, e + 4);
    buf.writeInt32LE(at('None'), e + 8);  // 类名
    buf.writeInt32LE(0, e + 12);
    buf.writeInt32LE(0, e + 16);          // Outer
    buf.writeInt32LE(at(im.obj), e + 20); // 对象名
    buf.writeInt32LE(0, e + 24);
  });
  buf.fill(0xFF, importAt + entryImports.length * 28); // 表尾填 0xFF：解析器读到负索引即停
  return { buf, names, importBase: className ? 1 : 0 };
}

/** 只需要一个「合法壳」uasset 时用它（类名 + 一条类导入）。 */
function buildUasset(className) { return buildPackage({ className }).buf; }

/* ---------------------------------------------------------------------------
 * 合成夹具 2：Texture2D 的 uexp（真机布局）
 *   [SizeX][SizeY][1][PF 长度]["PF_xxx\0"]
 *   [0][NumMips][1][72][mip0Bytes][mip0Bytes][0][0]   ← 32 字节，像素紧跟其后
 *   [mip0][（可选）每级 36 字节平台记录 + mipN…][104B 尾部]
 *
 *   prefix：整体加几个垃圾字节，用来模拟"像素起点不是 4 字节对齐"的真机资产
 *           （过去按对齐挪 1 字节会把整张图解成噪点）。
 *   mipHeaders：后续 mip 前带 36 字节本级记录（pair 在 +20，数据在 +36）。
 * ------------------------------------------------------------------------- */
function mipBytes(format, w, h) {
  const info = FORMATS[format];
  if (!info) throw new Error('未知格式 ' + format);
  return info.blockBytes > 0
    ? Math.ceil(w / 4) * Math.ceil(h / 4) * info.blockBytes
    : w * h * 4;
}

function buildTextureUexp({ w, h, format, mips, fill, mipHeaders = false, prefix = 0 }) {
  const pf = Buffer.from(format + '\0', 'latin1');
  const head = Buffer.alloc(prefix + 24 + pf.length + 32);
  const base = prefix;
  head.writeUInt32LE(w, base + 8);
  head.writeUInt32LE(h, base + 12);
  head.writeUInt32LE(1, base + 16);          // NumSlices
  head.writeInt32LE(pf.length, base + 20);
  pf.copy(head, base + 24);
  const pfEnd = base + 24 + pf.length;
  head.writeUInt32LE(0, pfEnd);       // bIsVirtual
  head.writeInt32LE(mips, pfEnd + 4);
  head.writeUInt32LE(1, pfEnd + 8);
  head.writeUInt32LE(72, pfEnd + 12);
  const pairAt = pfEnd + 16;
  const m0 = mipBytes(format, w, h);
  head.writeUInt32LE(m0, pairAt);
  head.writeUInt32LE(m0, pairAt + 4);
  head.writeUInt32LE(0, pairAt + 8);
  head.writeUInt32LE(0, pairAt + 12);

  const levels = [];
  for (let m = 0; m < mips; m++) {
    const lw = Math.max(1, w >> m);
    const lh = Math.max(1, h >> m);
    levels.push({ w: lw, h: lh, bytes: mipBytes(format, lw, lh) });
  }
  const parts = [head];
  for (let m = 0; m < levels.length; m++) {
    const L = levels[m];
    if (m > 0 && mipHeaders) {
      /* 真机记录：[上一级宽][上一级高][1][1][72][本级字节][本级字节][crc][0]
       * 上一级宽高会被夹到最小 4（1x1 / 2x2 级写的是 4x4）。 */
      const rec = Buffer.alloc(36);
      const prev = levels[m - 1];
      rec.writeUInt32LE(Math.max(4, prev.w), 0);
      rec.writeUInt32LE(Math.max(4, prev.h), 4);
      rec.writeUInt32LE(1, 8);
      rec.writeUInt32LE(1, 12);
      rec.writeUInt32LE(72, 16);
      rec.writeUInt32LE(L.bytes, 20);
      rec.writeUInt32LE(L.bytes, 24);
      rec.writeUInt32LE(0, 28);
      rec.writeUInt32LE(0, 32);
      parts.push(rec);
    }
    const buf = Buffer.alloc(L.bytes);
    if (fill) fill(buf, m, L);
    parts.push(buf);
  }
  parts.push(Buffer.alloc(104, 0xCD)); // 尾部固定 104 字节
  return { uexp: Buffer.concat(parts), levels, pairAt };
}

/* ---------------------------------------------------------------------------
 * 1) 类判定
 * ------------------------------------------------------------------------- */
{
  const tex = buildUasset('Texture2D');
  check('Texture2D 判定为独立图片', isTexture2DAsset(tex) === true, String(textureClassOf(tex)));
  const arr = buildUasset('Texture2DArray');
  check('Texture2DArray 被排除', isTexture2DAsset(arr) === false, String(textureClassOf(arr)));
  const cube = buildUasset('TextureCube');
  check('TextureCube 被排除', isTexture2DAsset(cube) === false, String(textureClassOf(cube)));
  const mesh = buildUasset('StaticMesh');
  check('StaticMesh 不是图片', isTexture2DAsset(mesh) === false, String(textureClassOf(mesh)));
  check('空/残包不崩', isTexture2DAsset(Buffer.alloc(8)) === false);
}

/* ---------------------------------------------------------------------------
 * 2) BGRA 平台头解析 + 解码 + mip 选择
 *   像素约定：BGRA 里 R=200，G=y*8，B=x*8，A=255 → 解出来必须是 RGBA
 * ------------------------------------------------------------------------- */
let bgraFixture = null;
{
  const W = 8, H = 8;
  const f = buildTextureUexp({
    w: W, h: H, format: 'PF_B8G8R8A8', mips: 3,
    fill(buf, level) {
      if (level !== 0) return; // 只有 mip0 填图案
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const i = (y * W + x) * 4;
          buf[i] = x * 8;      // B
          buf[i + 1] = y * 8;  // G
          buf[i + 2] = 200;    // R
          buf[i + 3] = 255;    // A
        }
      }
    },
  });
  bgraFixture = f;
  const uasset = buildUasset('Texture2D');
  const meta = parseTextureMeta(uasset, f.uexp);
  check('BGRA 平台头解析成功', meta.ok, meta.error || '');
  if (meta.ok) {
    check('尺寸 = 8x8', meta.width === 8 && meta.height === 8, meta.width + 'x' + meta.height);
    check('格式 = PF_B8G8R8A8', meta.format === 'PF_B8G8R8A8', meta.format);
    check('载荷起点 = pair+16（68）', meta.payloadOffset === 68, String(meta.payloadOffset));
    check('mip 级数 = 3', meta.numMips === 3, String(meta.numMips));
    check('尾随字节 = 104', meta.footerBytes === 104, String(meta.footerBytes));
    check('mip1 尺寸 = 4x4', meta.mips[1] && meta.mips[1].w === 4 && meta.mips[1].h === 4,
      meta.mips[1] ? meta.mips[1].w + 'x' + meta.mips[1].h : 'missing');
    check('mip 偏移连续', meta.mips[1] && meta.mips[1].offset === meta.mips[0].bytes,
      String(meta.mips[1] && meta.mips[1].offset));
    check('类名 = Texture2D', meta.cls === 'Texture2D', String(meta.cls));
  }

  const payload = f.uexp.subarray(meta.ok ? meta.payloadOffset : 0);
  const dec = await decodeTexture(payload, meta, 0);
  check('BGRA 整张解码成功', dec.ok, dec.error || '');
  if (dec.ok) {
    check('解出 8x8', dec.w === 8 && dec.h === 8, dec.w + 'x' + dec.h);
    const p = (x, y) => Array.from(dec.rgba.slice((y * 8 + x) * 4, (y * 8 + x) * 4 + 4));
    check('BGRA→RGBA 交换正确 (0,0)', JSON.stringify(p(0, 0)) === JSON.stringify([200, 0, 0, 255]), JSON.stringify(p(0, 0)));
    check('BGRA→RGBA 交换正确 (3,5)', JSON.stringify(p(3, 5)) === JSON.stringify([200, 40, 24, 255]), JSON.stringify(p(3, 5)));
    check('level = 0（maxEdge=0 直接 mip0）', dec.level === 0, String(dec.level));
  }

  // mip 选择：8/4/2 三级
  check('maxEdge=4 选 mip1', pickMipLevel(meta, 4) === 1, String(pickMipLevel(meta, 4)));
  check('maxEdge=2 选 mip2', pickMipLevel(meta, 2) === 2, String(pickMipLevel(meta, 2)));
  check('maxEdge=256 全部偏小 → 用 mip0', pickMipLevel(meta, 256) === 0, String(pickMipLevel(meta, 256)));
  const small = await decodeTexture(payload, meta, 4);
  check('预览取级解码 4x4', small.ok && small.w === 4 && small.h === 4 && small.level === 1,
    small.ok ? small.level + ':' + small.w + 'x' + small.h : small.error);
}

/* ---------------------------------------------------------------------------
 * 3) 图集老路径（parseAtlas legacy 模式）未回归 + 单 mip 贴图
 * ------------------------------------------------------------------------- */
{
  const meta = parseAtlas(buildUasset('Texture2DSpriteAtlas'), bgraFixture.uexp);
  check('parseAtlas 旧路径仍可用', meta.ok, meta.error || '');
  if (meta.ok) {
    check('parseAtlas 尺寸 = 8x8', meta.storageW === 8 && meta.storageH === 8, meta.storageW + 'x' + meta.storageH);
    check('parseAtlas 载荷起点 = pair+16（68）', meta.payloadOffset === 68, String(meta.payloadOffset));
  }

  const one = buildTextureUexp({ w: 16, h: 8, format: 'PF_B8G8R8A8', mips: 1 });
  const m1 = parseTextureMeta(buildUasset('Texture2D'), one.uexp);
  check('单 mip 贴图解析成功', m1.ok, m1.error || '');
  check('单 mip 级数 = 1', m1.ok && m1.numMips === 1, m1.ok ? String(m1.numMips) : '');
  check('单 mip 尾随 = 104', m1.ok && m1.footerBytes === 104, m1.ok ? String(m1.footerBytes) : '');

  const bad = parseTextureMeta(buildUasset('Texture2D'), Buffer.alloc(512, 0x11));
  check('非贴图 uexp 明确报错', bad.ok === false && typeof bad.error === 'string', bad.error || 'ok=true');
}

/* ---------------------------------------------------------------------------
 * 4) BC1 小块解码（块压缩 → texture2ddecoder-wasm）
 * ------------------------------------------------------------------------- */
{
  const W = 8, H = 8;
  const f = buildTextureUexp({
    w: W, h: H, format: 'PF_DXT1', mips: 2,
    fill(buf) {
      // 每块：color0 = 0xF800(红)，color1 = 0xF800，4 字节索引全 0 → 整块纯红
      for (let b = 0; b < buf.length; b += 8) {
        buf.writeUInt16LE(0xF800, b);
        buf.writeUInt16LE(0xF800, b + 2);
        buf.writeUInt32LE(0, b + 4);
      }
    },
  });
  const meta = parseTextureMeta(buildUasset('Texture2D'), f.uexp);
  check('BC1 平台头解析成功', meta.ok, meta.error || '');
  if (meta.ok) {
    check('BC1 格式 = PF_DXT1', meta.format === 'PF_DXT1', meta.format);
    check('BC1 mip0 字节 = 32', meta.mips[0] && meta.mips[0].bytes === 32, meta.mips[0] ? String(meta.mips[0].bytes) : '');
  }
  const dec = await decodeTexture(f.uexp.subarray(meta.payloadOffset), meta, 0);
  check('BC1 解码成功', dec.ok, dec.error || '');
  if (dec.ok) {
    const px = (x, y) => Array.from(dec.rgba.slice((y * 8 + x) * 4, (y * 8 + x) * 4 + 4));
    const p = px(1, 1);
    check('BC1 解出纯红 (1,1)', p[0] >= 248 && p[1] <= 8 && p[2] <= 8 && p[3] >= 250, JSON.stringify(p));
    const q = px(6, 7);
    check('BC1 解出纯红 (6,7)', q[0] >= 248 && q[1] <= 8 && q[2] <= 8 && q[3] >= 250, JSON.stringify(q));
  }
}

/* 4b) 像素起点不对齐：真机 pair+16 可能是奇数，不能为"4 字节对齐"挪 1 字节
 *     （这条就是"大部分图片花屏"的回归：按对齐挪到 +17 会整张错位成噪点） */
{
  const f = buildTextureUexp({
    w: 8, h: 8, format: 'PF_DXT1', mips: 1, prefix: 1,
    fill(buf) {
      for (let b = 0; b < buf.length; b += 8) {
        buf.writeUInt16LE(0xF800, b);
        buf.writeUInt16LE(0xF800, b + 2);
        buf.writeUInt32LE(0, b + 4);
      }
    },
  });
  const meta = parseTextureMeta(buildUasset('Texture2D'), f.uexp);
  check('奇数前缀：平台头解析成功', meta.ok, meta.error || '');
  if (meta.ok) {
    check('奇数前缀：载荷 = pair+16（不是对齐后的 +17）',
      meta.payloadOffset === f.pairAt + 16 && meta.payloadOffset % 4 !== 0,
      'payload=' + meta.payloadOffset + ' pair=' + f.pairAt);
    const dec = await decodeTexture(f.uexp.subarray(meta.payloadOffset), meta, 0);
    const p = dec.ok ? Array.from(dec.rgba.slice((1 * 8 + 1) * 4, (1 * 8 + 1) * 4 + 4)) : [];
    check('奇数前缀：BC1 仍解出纯红', dec.ok && p[0] >= 248 && p[1] <= 8 && p[2] <= 8, dec.ok ? JSON.stringify(p) : dec.error);
  }
}

/* 4c) 后续 mip 前带 36 字节平台记录：偏移必须跳过它，预览才能拿到正确的一级 */
{
  const COLORS = [0xF800, 0x07E0, 0x001F]; // 红 / 绿 / 蓝
  const f = buildTextureUexp({
    w: 8, h: 8, format: 'PF_DXT1', mips: 3, mipHeaders: true,
    fill(buf, m) {
      const c = COLORS[m] || 0xFFFF;
      for (let b = 0; b < buf.length; b += 8) {
        buf.writeUInt16LE(c, b);
        buf.writeUInt16LE(c, b + 2);
        buf.writeUInt32LE(0, b + 4);
      }
    },
  });
  const meta = parseTextureMeta(buildUasset('Texture2D'), f.uexp);
  check('多 mip：解析成功且级数 = 3', meta.ok && meta.numMips === 3, meta.ok ? String(meta.numMips) : meta.error);
  if (meta.ok) {
    check('多 mip：第二级偏移跳过 36 字节记录',
      meta.mips[1] && meta.mips[1].offset === f.levels[0].bytes + 36,
      meta.mips[1] ? String(meta.mips[1].offset) : 'no mip1');
    const dec = await decodeTexture(f.uexp.subarray(meta.payloadOffset), meta, 4);
    const p = dec.ok ? Array.from(dec.rgba.slice((1 * 4 + 1) * 4, (1 * 4 + 1) * 4 + 4)) : [];
    check('多 mip：预览选 4x4 那级并解出绿色',
      dec.ok && dec.level === 1 && p[1] >= 240 && p[0] <= 16 && p[2] <= 16,
      dec.ok ? 'lvl=' + dec.level + ' ' + JSON.stringify(p) : dec.error);
  }
}

/* 4d) 记录里的两个 1 会拼出假"等值 u32 对子"：mip1 = 65536 字节时必须仍然落在 +36
 *     （旧实现按"对子 +16"找，会停在 cursor+22，整级错位 = 预览花屏） */
{
  const GRAY = 0x8410, GREEN = 0x07E0;
  const f = buildTextureUexp({
    w: 512, h: 512, format: 'PF_DXT5', mips: 3, mipHeaders: true,
    fill(buf, m) {
      const c = m === 1 ? GREEN : GRAY;
      for (let b = 0; b < buf.length; b += 16) {
        buf[b] = 0xFF; buf[b + 1] = 0xFF;            // alpha0/alpha1
        for (let i = 2; i < 8; i++) buf[b + i] = 0;  // alpha 索引
        buf.writeUInt16LE(c, b + 8);
        buf.writeUInt16LE(c, b + 10);
        buf.writeUInt32LE(0, b + 12);
      }
    },
  });
  const meta = parseTextureMeta(buildUasset('Texture2D'), f.uexp);
  check('假对子夹具：解析成功且级数 = 3', meta.ok && meta.numMips === 3, meta.ok ? String(meta.numMips) : meta.error);
  if (meta.ok) {
    check('假对子夹具：mip1 偏移 = mip0 字节 + 36',
      meta.mips[1] && meta.mips[1].offset === f.levels[0].bytes + 36,
      meta.mips[1] ? String(meta.mips[1].offset) + ' (期望 ' + (f.levels[0].bytes + 36) + ')' : 'no mip1');
    const dec = await decodeTexture(f.uexp.subarray(meta.payloadOffset), meta, 256);
    const p = dec.ok ? Array.from(dec.rgba.slice((2 * 256 + 2) * 4, (2 * 256 + 2) * 4 + 4)) : [];
    check('假对子夹具：预览取 256 级并解出绿色',
      dec.ok && dec.level === 1 && p[1] >= 200 && p[0] <= 40 && p[2] <= 40,
      dec.ok ? 'lvl=' + dec.level + ' ' + JSON.stringify(p) : dec.error);
  }
}

/* 4e) 1x1 那级记录里的宽高被夹到 4：整条链仍要按记录走，不能退化成"连续存放" */
{
  const f = buildTextureUexp({
    w: 8, h: 8, format: 'PF_DXT1', mips: 4, mipHeaders: true,
    fill(buf) {
      for (let b = 0; b < buf.length; b += 8) {
        buf.writeUInt16LE(0xF800, b);
        buf.writeUInt16LE(0xF800, b + 2);
        buf.writeUInt32LE(0, b + 4);
      }
    },
  });
  const meta = parseTextureMeta(buildUasset('Texture2D'), f.uexp);
  check('极小 mip：解析成功且级数 = 4', meta.ok && meta.numMips === 4, meta.ok ? String(meta.numMips) : meta.error);
  if (meta.ok) {
    const want = [];
    let at = 0;
    for (let m = 0; m < 4; m++) { if (m > 0) at += 36; want.push(at); at += f.levels[m].bytes; }
    check('极小 mip：四级偏移都跳过 36 字节记录',
      want.every((v, i) => meta.mips[i] && meta.mips[i].offset === v),
      JSON.stringify(meta.mips.map((x) => x.offset)) + ' 期望 ' + JSON.stringify(want));
    const dec = await decodeTexture(f.uexp.subarray(meta.payloadOffset), meta, 1);
    check('极小 mip：maxEdge=1 取到 1x1 那级', dec.ok && dec.level === 3 && dec.w === 1 && dec.h === 1,
      dec.ok ? 'lvl=' + dec.level + ' ' + dec.w + 'x' + dec.h : dec.error);
  }
}

/* 4f) 图集引用落到真实文件：重命名 / 同级目录同名都要能兜住 */
{
  const map = {
    'UI/UIAtlas/System/TeamAvatars_2/BakedTexture/TeamAvatars_2.uasset': 'pak-a.pak',
    'UI_HD/UIAtlas/System/SetUpFirst/BakedTexture/SetUpFirst.uasset': 'pak-b.pak',
    'UI/UIAtlas/Common/BakedTexture/Common.uasset': 'pak-c.pak',
    'UI/UIAtlas/System/TeamAvatars_2/BakedTexture/TeamAvatars.uasset': null,
    'UI/UIAtlas/Arms/Commando/BakedTexture/Commando.uasset': null,
  };
  check('图集解析：精确命中直接返回',
    idx.resolveAtlasRel(map, 'UI/UIAtlas/Common/BakedTexture/Common.uasset') === 'UI/UIAtlas/Common/BakedTexture/Common.uasset',
    String(idx.resolveAtlasRel(map, 'UI/UIAtlas/Common/BakedTexture/Common.uasset')));
  check('图集解析：重命名的同目录图集（TeamAvatars -> TeamAvatars_2）',
    idx.resolveAtlasRel(map, 'UI/UIAtlas/System/TeamAvatars_2/BakedTexture/TeamAvatars.uasset')
      === 'UI/UIAtlas/System/TeamAvatars_2/BakedTexture/TeamAvatars_2.uasset',
    String(idx.resolveAtlasRel(map, 'UI/UIAtlas/System/TeamAvatars_2/BakedTexture/TeamAvatars.uasset')));
  check('图集解析：同级另一个目录里的同名图集',
    idx.resolveAtlasRel(map, 'UI_HD/UIAtlas/System/ZTestNOPT/BakedTexture/SetUpFirst.uasset')
      === 'UI_HD/UIAtlas/System/SetUpFirst/BakedTexture/SetUpFirst.uasset',
    String(idx.resolveAtlasRel(map, 'UI_HD/UIAtlas/System/ZTestNOPT/BakedTexture/SetUpFirst.uasset')));
  check('图集解析：真没有对应文件时返回 null（别乱指一个图集）',
    idx.resolveAtlasRel(map, 'UI/UIAtlas/Arms/Commando/BakedTexture/Commando.uasset') === null,
    String(idx.resolveAtlasRel(map, 'UI/UIAtlas/Arms/Commando/BakedTexture/Commando.uasset')));
}

/* ---------------------------------------------------------------------------
 * 5) 盒式降采样
 * ------------------------------------------------------------------------- */
{
  const W = 8, H = 8;
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const v = x < 4 ? 0 : 200; // 左半 0，右半 200
      rgba[i] = v; rgba[i + 1] = v; rgba[i + 2] = v; rgba[i + 3] = 255;
    }
  }
  const s = downscaleBox(rgba, W, H, 4);
  check('降采样尺寸 4x4', s.w === 4 && s.h === 4 && s.scaled === true, s.w + 'x' + s.h);
  const at = (x, y) => s.rgba[(y * 4 + x) * 4];
  check('盒式均值 左侧 = 0', at(0, 0) === 0, String(at(0, 0)));
  check('盒式均值 右侧 = 200', at(3, 3) === 200, String(at(3, 3)));
  const noop = downscaleBox(rgba, W, H, 16);
  check('目标边更大时不动', noop.scaled === false && noop.w === W, noop.w + 'x' + noop.h);
}

/* ---------------------------------------------------------------------------
 * 6) 模糊搜索
 * ------------------------------------------------------------------------- */
{
  const items = [
    { id: 'UI/UIAtlas/Common/BakedSprite/Ammo', name: 'Ammo', kind: 'icon', cat: 'HUD' },
    { id: 'UI/UIAtlas/Common/BakedSprite/AmmoSmall', name: 'AmmoSmall', kind: 'icon', cat: 'HUD' },
    { id: 'UI/UIAtlas/Common/BakedSprite/AmmoLarge', name: 'AmmoLarge', kind: 'icon', cat: 'HUD' },
    { id: 'UI/UIAtlas/System/TaskSystem/BakedSprite/TaskSystem_De_102', name: 'TaskSystem_De_102', kind: 'icon', cat: 'TaskSystem' },
    { id: 'Content/UI/Common/Textures/T_AmmoBox', name: 'T_AmmoBox', kind: 'image', cat: 'Common' },
    { id: 'Content/Environment/Props/Textures/T_Crate', name: 'T_Crate', kind: 'image', cat: 'Props' },
  ];
  const names = (r) => r.items.map((i) => i.name);

  const exact = idx.search(items, { query: 'ammo' });
  check('完全匹配排最前', exact.items[0] && exact.items[0].name === 'Ammo', names(exact).join(','));
  check('大小写不敏感', idx.search(items, { query: 'AMMO' }).items[0].name === 'Ammo');
  const multi = idx.search(items, { query: 'ammo small' });
  check('分词全命中', multi.items.some((i) => i.name === 'AmmoSmall'), names(multi).join(','));
  const sub = idx.search(items, { query: 'ammosml' });
  check('子序列命中 AmmoSmall', sub.items[0] && sub.items[0].name === 'AmmoSmall', names(sub).join(','));
  const abbr = idx.search(items, { query: 'tsd102' });
  check('缩写命中 TaskSystem_De_102', abbr.items[0] && abbr.items[0].name === 'TaskSystem_De_102', names(abbr).join(','));
  const typo = idx.search(items, { query: 'amno' });
  check('1 个错字仍能命中 Ammo', typo.items.some((i) => i.name === 'Ammo'), names(typo).join(','));

  const onlyImages = idx.search(items, { kind: 'image' });
  check('kind=image 只出图片', onlyImages.total === 2 && onlyImages.items.every((i) => i.kind === 'image'), String(onlyImages.total));
  const onlyIcons = idx.search(items, { kind: 'icon', query: 'ammo' });
  check('kind=icon + 查询只出图标', onlyIcons.total >= 3 && onlyIcons.items.every((i) => i.kind === 'icon'), String(onlyIcons.total));
  const byCat = idx.search(items, { cat: 'HUD' });
  check('按分类过滤', byCat.total === 3 && byCat.items.every((i) => i.cat === 'HUD'), String(byCat.total));
  const mixed = idx.search(items, { query: 'ammo', kind: 'image' });
  check('查询 + kind 交集', mixed.total === 1 && mixed.items[0].name === 'T_AmmoBox', names(mixed).join(','));
  const page = idx.search(items, { limit: 2, offset: 4 });
  check('分页 total/limit', page.total === 6 && page.items.length === 2, page.total + '/' + page.items.length);
}

/* ---------------------------------------------------------------------------
 * 7) 分类与路径规则
 * ------------------------------------------------------------------------- */
{
  check('contentRelPath 去掉 Content 前缀',
    idx.contentRelPath('DeltaForce/Content/UI/Common/T_X.uasset') === 'UI/Common/T_X.uasset',
    idx.contentRelPath('DeltaForce/Content/UI/Common/T_X.uasset'));
  check('不在 Content 下返回 null', idx.contentRelPath('DeltaForce/Binaries/x.uasset') === null);
  check('图片分类取有意义的末段（跳过 Textures）', idx.imageCategory('UI/Common/Textures') === 'Common', idx.imageCategory('UI/Common/Textures'));
  check('图片分类 = Props', idx.imageCategory('Environment/Props/Textures') === 'Props', idx.imageCategory('Environment/Props/Textures'));
  check('全是通用段时退回最后一段', idx.imageCategory('UI/Textures') === 'UI', idx.imageCategory('UI/Textures'));
  check('keepImageDir 收 Content/UI', idx.keepImageDir('DeltaForce/Content/UI/') === true);
  check('keepImageDir 排除 Audio', idx.keepImageDir('DeltaForce/Content/Audio/') === false);
  check('keepImageDir 排除 WwiseAudio', idx.keepImageDir('DeltaForce/Content/WwiseAudio/') === false);
  check('keepImageDir 排除 Maps', idx.keepImageDir('DeltaForce/Content/Maps/') === false);
  check('keepImageDir 排除 UIAtlas', idx.keepImageDir('DeltaForce/Content/UI/UIAtlas/') === false);

  const cats = idx.computeCategories([
    { id: 'a', name: 'A', kind: 'icon', cat: 'HUD' },
    { id: 'b', name: 'B', kind: 'icon', cat: 'HUD' },
    { id: 'c', name: 'C', kind: 'image', cat: 'HUD' },
    { id: 'd', name: 'D', kind: 'image', cat: 'Common' },
  ]);
  check('kindCounts 合并正确', cats.kindCounts.icon === 2 && cats.kindCounts.image === 2 && cats.kindCounts.all === 4,
    JSON.stringify(cats.kindCounts));
  const hud = cats.categories.find((c) => c.key === 'HUD');
  check('合并分类带 kind 明细', !!hud && hud.count === 3 && hud.iconCount === 2 && hud.imageCount === 1,
    JSON.stringify(hud));
  check('categoriesByKind 分表', cats.categoriesByKind.icon.length === 1 && cats.categoriesByKind.image.length === 2,
    cats.categoriesByKind.icon.length + '/' + cats.categoriesByKind.image.length);
}

/* ---------------------------------------------------------------------------
 * 8) 老索引升级 / 坏文件
 * ------------------------------------------------------------------------- */
{
  const tmp = path.join(os.tmpdir(), 'dfae-check-media-' + process.pid);
  fs.mkdirSync(tmp, { recursive: true });
  const file = idx.indexPath(tmp);
  const legacy = {
    version: 3,
    gameRoot: 'X:/Fake',
    builtAt: 1,
    categories: [{ key: 'HUD', label: 'HUD', count: 2 }],
    items: [
      { id: 'UI/UIAtlas/A/BakedSprite/Ammo', name: 'Ammo', cat: 'HUD', group: 'A', pak: 'p.pak', uv: [0, 0], dim: [8, 8] },
      { id: 'UI/UIAtlas/A/BakedSprite/AmmoSmall', name: 'AmmoSmall', cat: 'HUD', group: 'A', pak: 'p.pak', uv: [0, 0], dim: [8, 8] },
    ],
  };
  fs.writeFileSync(file, JSON.stringify(legacy));
  const up = idx.loadIndex(tmp);
  check('v3 索引就地升级不返回 null', !!up, up ? '' : 'null');
  if (up) {
    check('升级后版本 = INDEX_VERSION', up.version === idx.INDEX_VERSION, String(up.version));
    check('升级后条目标了 kind=icon', up.items.every((i) => i.kind === 'icon'));
    check('升级后补出 kindCounts（icon/image/texture）', up.kindCounts && up.kindCounts.icon === 2 && up.kindCounts.image === 0 && up.kindCounts.texture === 0, JSON.stringify(up.kindCounts));
    check('升级后补出 categoriesByKind', !!up.categoriesByKind && up.categoriesByKind.icon.length === 1);
    check('老索引标成未扫描图片', up.imageScan && up.imageScan.legacy === true && up.imageScan.enabled === false, JSON.stringify(up.imageScan));
    const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
    check('升级结果写回磁盘', onDisk.version === idx.INDEX_VERSION && onDisk.items.every((i) => i.kind === 'icon'));
    check('升级后仍能检索', idx.search(up.items, { query: 'ammo', kind: 'icon' }).total === 2);
  }

  fs.writeFileSync(file, JSON.stringify({ version: 99, items: [] }));
  check('未来版本返回 null', idx.loadIndex(tmp) === null);
  fs.writeFileSync(file, '{ not json');
  check('坏文件返回 null', idx.loadIndex(tmp) === null);
  fs.rmSync(tmp, { recursive: true, force: true });
}

/* 端到端用例共用的合成素材清单（第 9 段构造，第 10 段复用）。 */
let MEDIA_FILES = null;

/* ---------------------------------------------------------------------------
 * 9) 索引构建端到端（假的 pak / Oodle / 目录模块，不需要游戏）
 *    覆盖：图标 kind、图片 kind、目录排除、非贴图跳过、分类、排序、图片上限。
 * ------------------------------------------------------------------------- */
{
  const i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32LE(v, 0); return b; };
  const f32 = (v) => { const b = Buffer.alloc(4); b.writeFloatLE(v, 0); return b; };

  /** 合成 PaperSprite 的 uexp：UV / 尺寸 / 图集引用 + None 终止符。 */
  function buildSpriteUexp(names, atlasImportIndex) {
    const fname = (n) => {
      const b = Buffer.alloc(8);
      b.writeInt32LE(names.indexOf(n), 0);
      b.writeInt32LE(0, 4);
      return b;
    };
    const propHead = (name, type, size) => Buffer.concat([fname(name), fname(type), i32(size), i32(0)]);
    const parts = [];
    parts.push(propHead('BakedSourceUV', 'StructProperty', 8));
    parts.push(fname('Vector2D'));
    parts.push(Buffer.alloc(17, 0));           // 1B 标志 + 16B GUID（本作固定）
    parts.push(Buffer.concat([f32(12), f32(34)]));
    parts.push(propHead('BakedSourceDimension', 'StructProperty', 8));
    parts.push(fname('IntPoint'));
    parts.push(Buffer.alloc(17, 0));
    parts.push(Buffer.concat([i32(64), i32(64)]));
    parts.push(propHead('BakedSourceTexture', 'ObjectProperty', 4));
    parts.push(Buffer.alloc(1, 0));            // ObjectProperty 的 1B 标志
    parts.push(i32(-(atlasImportIndex + 1)));  // 负数 = 导入表序号
    parts.push(fname('None'));
    parts.push(Buffer.alloc(24, 0));           // 走查循环要能读到 pos+24
    return Buffer.concat(parts);
  }

  const spritePkg = buildPackage({
    className: 'PaperSprite',
    imports: [{ pkg: '/Script/Engine', obj: '/Game/UI/UIAtlas/Common/BakedTexture/AmmoAtlas' }],
    extraNames: ['BakedSourceUV', 'BakedSourceDimension', 'BakedSourceTexture', 'StructProperty', 'Vector2D', 'IntPoint', 'ObjectProperty'],
  });
  const spriteUexp = buildSpriteUexp(spritePkg.names, spritePkg.importBase);

  const bgraSmall = buildTextureUexp({ w: 8, h: 8, format: 'PF_B8G8R8A8', mips: 3 });
  const bc1Small = buildTextureUexp({ w: 8, h: 8, format: 'PF_DXT1', mips: 2 });

  const files = [
    { rel: 'UI/UIAtlas/Common/BakedSprite/Ammo.uasset', uasset: spritePkg.buf, uexp: spriteUexp },
    { rel: 'UI/UIAtlas/Common/BakedTexture/AmmoAtlas.uasset', uasset: buildUasset('Texture2DSpriteAtlas'), uexp: null },
    { rel: 'UI/Common/Textures/T_AmmoBox.uasset', uasset: buildUasset('Texture2D'), uexp: bgraSmall.uexp },
    { rel: 'Environment/Props/Textures/T_Crate.uasset', uasset: buildUasset('Texture2D'), uexp: bc1Small.uexp },
    { rel: 'UI/Textures/T_NotTex.uasset', uasset: buildUasset('StaticMesh'), uexp: Buffer.alloc(64, 7) },
    { rel: 'Blueprints/BP_A.uasset', uasset: buildUasset('Blueprint'), uexp: Buffer.alloc(16, 0) },
    { rel: 'Audio/Media/Boom.uasset', uasset: buildUasset('SoundWave'), uexp: Buffer.alloc(16, 0) },
    { rel: 'UI/Common/Textures/NoUexp.uasset', uasset: buildUasset('Texture2D'), uexp: null },
  ];
  MEDIA_FILES = files;

  /** 注册假模块后重新加载一份 index.cjs，跑 buildIndex（不动真实模块）。 */
  function buildIndexWithFakes(opts) {
    const resolvedPak = path.join(APP, 'electron', 'audio', 'pak.cjs');
    const resolvedOodle = path.join(APP, 'electron', 'audio', 'oodle.cjs');
    const resolvedAudioIndex = path.join(APP, 'electron', 'audio', 'index.cjs');
    const resolvedIconsIndex = path.join(iconsDir, 'index.cjs');

    class FakePakFile {
      constructor(filePath, o) {
        this.path = filePath;
        this.name = path.basename(filePath);
        this.mountPoint = 'DeltaForce/Content/';
        this.entries = new Map();
        const keep = o && o.keepFilter;
        for (const f of files) {
          const dir = this.mountPoint + f.rel.slice(0, f.rel.lastIndexOf('/') + 1);
          if (keep && !keep(dir)) continue;
          this.entries.set(f.rel, f);
          if (/\.uasset$/i.test(f.rel)) this.entries.set(f.rel.replace(/\.uasset$/i, '.uexp'), f);
        }
      }
      read(rel) {
        const f = this.entries.get(rel);
        if (!f) return null;
        return /\.uexp$/i.test(rel) ? (f.uexp || null) : (f.uasset || null);
      }
      close() {}
    }

    const saved = new Map();
    const put = (p, exportsObj) => {
      saved.set(p, require.cache[p]);
      require.cache[p] = { id: p, filename: p, loaded: true, exports: exportsObj, children: [], paths: [] };
    };
    put(resolvedPak, { PakFile: FakePakFile, PakError: Error, readFString: () => null });
    put(resolvedOodle, { find: () => 'F:/fake-game/Binaries/Win64/oo2core_9_win64.dll', init: () => true, isReady: () => true, decompress: (b) => b });
    put(resolvedAudioIndex, { pakDirs: () => ['F:/fake-game/DeltaForce/Content/Paks'], listPakFiles: () => ['F:/fake-game/DeltaForce/Content/Paks/fake.pak'] });
    saved.set(resolvedIconsIndex, require.cache[resolvedIconsIndex]);
    delete require.cache[resolvedIconsIndex];
    try {
      const fresh = require(resolvedIconsIndex);
      return fresh.buildIndex('F:/fake-game', opts || {}, () => {});
    } finally {
      for (const [p, mod] of saved) {
        if (mod) require.cache[p] = mod; else delete require.cache[p];
      }
      delete require.cache[resolvedIconsIndex];
    }
  }

  let built = null;
  try { built = buildIndexWithFakes({}); } catch (e) { check('端到端构建无异常', false, e && e.stack ? e.stack.split('\n')[0] : String(e)); }
  if (built) {
    const d = built.data;
    check('端到端:版本 = INDEX_VERSION', d.version === idx.INDEX_VERSION, String(d.version));
    check('端到端:图标 1 / 图片资源 1 / 贴图 1', d.kindCounts.icon === 1 && d.kindCounts.image === 1 && d.kindCounts.texture === 1, JSON.stringify(d.kindCounts));
    const ammo = d.items.find((i) => i.name === 'Ammo');
    check('图标条目带 kind/atlas/dim',
      !!ammo && ammo.kind === 'icon' && ammo.atlas === 'UI/UIAtlas/Common/BakedTexture/AmmoAtlas.uasset'
        && Array.isArray(ammo.dim) && ammo.dim[0] === 64,
      JSON.stringify(ammo && { kind: ammo.kind, atlas: ammo.atlas, dim: ammo.dim }));
    check('图标归到「道具与武器」粗分组', !!ammo && ammo.cat === '道具与武器', ammo && ammo.cat);
    const box = d.items.find((i) => i.name === 'T_AmmoBox');
    check('图片条目带尺寸/格式', !!box && box.kind === 'image' && box.w === 8 && box.h === 8 && box.format === 'PF_B8G8R8A8',
      JSON.stringify(box && { kind: box.kind, w: box.w, h: box.h, f: box.format }));
    check('图片资源归到「通用界面」粗分组', !!box && box.cat === '通用界面', box && box.cat);
    check('图片 dir = UI/Common/Textures', !!box && box.dir === 'UI/Common/Textures', box && box.dir);
    check('排除目录（Blueprints/Audio）未入索引',
      !d.items.some((i) => /^Blueprints\//.test(i.id) || /^Audio\//.test(i.id)),
      d.items.map((i) => i.id).join(','));
    check('非贴图资产未入索引', !d.items.some((i) => i.name === 'T_NotTex'));
    check('缺 uexp 记进 readErrors', built.stats.readErrors >= 1, String(built.stats.readErrors));
    check('排序:图标 → 图片资源 → 贴图', d.items.map((i) => i.kind).join(',') === 'icon,image,texture', d.items.map((i) => i.kind).join(','));
    check('categoriesByKind.image = 通用界面', d.categoriesByKind.image.map((c) => c.key).join(',') === '通用界面', d.categoriesByKind.image.map((c) => c.key).join(','));
    check('categoriesByKind.texture = 场景与环境', d.categoriesByKind.texture.map((c) => c.key).join(',') === '场景与环境', d.categoriesByKind.texture.map((c) => c.key).join(','));
    check('stats 带图片/贴图统计', built.stats.imageCount === 1 && built.stats.textureCount === 1 && built.stats.imageTruncated === false,
      JSON.stringify({ image: built.stats.imageCount, texture: built.stats.textureCount, truncated: built.stats.imageTruncated }));
    check('端到端检索：图片 kind + 查询',
      idx.search(d.items, { query: 'ammo', kind: 'image' }).items.length === 1,
      String(idx.search(d.items, { query: 'ammo', kind: 'image' }).total));
  }

  let trunc = null;
  try { trunc = buildIndexWithFakes({ maxImages: 1 }); } catch (e) { check('上限用例无异常', false, String(e)); }
  if (trunc) {
    check('maxImages=1 只收 1 张图片', trunc.data.kindCounts.image === 1, JSON.stringify(trunc.data.kindCounts));
    check('超上限标 truncated', trunc.data.imageScan.truncated === true && trunc.stats.imageTruncated === true,
      JSON.stringify(trunc.data.imageScan));
    check('上限下图标仍完整', trunc.data.kindCounts.icon === 1, JSON.stringify(trunc.data.kindCounts));
  }
}

/* ---------------------------------------------------------------------------
 * 10) 服务层：预览按 kind 分派 / 缩略图字节缓存 / 统一导出
 *     仍然全程假 pak、纯 Node；断言的是「服务这层怎么用解析器」，不是游戏数据。
 * ------------------------------------------------------------------------- */
if (!MEDIA_FILES) {
  check('服务层用例有合成素材', false, 'MEDIA_FILES 为空');
} else {
  const files = MEDIA_FILES;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dfae-svc-'));
  const tmpPaks = path.join(tmpRoot, 'paks');
  const tmpUser = path.join(tmpRoot, 'userData');
  const outDir = path.join(tmpRoot, 'out');
  fs.mkdirSync(tmpPaks, { recursive: true });
  fs.writeFileSync(path.join(tmpPaks, 'fake.pak'), Buffer.alloc(4));

  const resolvedPak = path.join(APP, 'electron', 'audio', 'pak.cjs');
  const resolvedOodle = path.join(APP, 'electron', 'audio', 'oodle.cjs');
  const resolvedAudioIndex = path.join(APP, 'electron', 'audio', 'index.cjs');
  const resolvedIconsIndex = path.join(iconsDir, 'index.cjs');
  const resolvedService = path.join(iconsDir, 'service.cjs');

  class FakePakFile {
    constructor(filePath, o) {
      this.path = filePath;
      this.name = path.basename(filePath);
      this.mountPoint = 'DeltaForce/Content/';
      this.entries = new Map();
      const keep = o && o.keepFilter;
      for (const f of files) {
        const dir = this.mountPoint + f.rel.slice(0, f.rel.lastIndexOf('/') + 1);
        if (keep && !keep(dir)) continue;
        this.entries.set(f.rel, f);
        if (/\.uasset$/i.test(f.rel)) this.entries.set(f.rel.replace(/\.uasset$/i, '.uexp'), f);
      }
    }
    read(rel) {
      const f = this.entries.get(rel);
      if (!f) return null;
      return /\.uexp$/i.test(rel) ? (f.uexp || null) : (f.uasset || null);
    }
    close() {}
  }

  const saved = new Map();
  const put = (p, exportsObj) => {
    saved.set(p, require.cache[p]);
    require.cache[p] = { id: p, filename: p, loaded: true, exports: exportsObj, children: [], paths: [] };
  };
  const saveOrig = (p) => { saved.set(p, require.cache[p]); delete require.cache[p]; };

  try {
    put(resolvedPak, { PakFile: FakePakFile, PakError: Error, readFString: () => null });
    put(resolvedOodle, { find: () => 'F:/fake-game/Binaries/Win64/oo2core_9_win64.dll', init: () => true, isReady: () => true, decompress: (b) => b });
    put(resolvedAudioIndex, {
      pakDirs: () => [tmpPaks],
      listPakFiles: () => [path.join(tmpPaks, 'fake.pak')],
    });
    saveOrig(resolvedIconsIndex);
    saveOrig(resolvedService);

    const freshIndex = require(resolvedIconsIndex);
    const freshService = require(resolvedService);
    const settingsStore = require(path.join(APP, 'electron', 'audio', 'settings.cjs'));

    const built = freshIndex.buildIndex('F:/fake-game', {}, () => {});
    freshIndex.saveIndex(tmpUser, built.data);
    settingsStore.save(tmpUser, { gameDir: 'F:/fake-game', iconExportDir: outDir });

    const svc = freshService.createIconsService({ userData: tmpUser, getWindow: () => null });
    const st = svc.getIndexState();
    check('服务层索引状态带 kindCounts', st.ready === true && st.kindCounts.image === 1 && st.kindCounts.texture === 1, JSON.stringify(st.kindCounts));
    check('服务层索引状态标记图片已扫描', st.imagesIndexed === true && st.needsRebuild !== true, JSON.stringify({ i: st.imagesIndexed, r: st.needsRebuild }));

    const cats = svc.getCategories();
    check('服务层分类带 byKind 分表', Array.isArray(cats.byKind.image) && cats.byKind.image.length === 1 && Array.isArray(cats.byKind.texture) && cats.byKind.texture.length === 1,
      JSON.stringify(cats.kindCounts));

    const hit = svc.search({ query: 'ammo', kind: 'image' });
    check('服务层检索 kind=image', hit.total === 1 && hit.items[0].name === 'T_AmmoBox', JSON.stringify(hit.total));
    const hitTex = svc.search({ kind: 'texture' });
    check('服务层检索 kind=texture', hitTex.total === 1 && hitTex.items[0].name === 'T_Crate', JSON.stringify(hitTex.total));

    const img = await svc.preview('UI/Common/Textures/T_AmmoBox');
    check('图片预览返回缩略图', img.ok === true && img.kind === 'image' && !!img.data, img.error || 'ok');
    if (img.ok) {
      check('缩略图是 PNG', img.data[0] === 0x89 && img.data.toString('latin1', 1, 4) === 'PNG');
      check('缩略图最长边 ≤ 256', img.width <= 256 && img.height <= 256, img.width + 'x' + img.height);
      check('缩略图带原图尺寸', img.originalWidth === 8 && img.originalHeight === 8, img.originalWidth + 'x' + img.originalHeight);
    }
    const again = await svc.preview('UI/Common/Textures/T_AmmoBox');
    check('缩略图命中字节缓存', again.ok === true && again.fromCache === true, JSON.stringify({ ok: again.ok, cache: again.fromCache }));

    const iconRes = await svc.preview('UI/UIAtlas/Common/BakedSprite/Ammo');
    check('图标预览仍走图标路径', iconRes.kind === 'icon' && typeof iconRes.error === 'string', iconRes.error);

    const miss = await svc.preview('不存在/的/条目');
    check('未知 id 返回明确错误', miss.ok === false && typeof miss.error === 'string', miss.error);

    const exp = await svc.exportItems({ ids: ['UI/Common/Textures/T_AmmoBox'] });
    check('导出图片成功', exp.ok === true && exp.saved === 1, JSON.stringify({ s: exp.saved, f: exp.failed, e: exp.errors }));
    const onDisk = fs.existsSync(outDir) ? fs.readdirSync(outDir) : [];
    check('导出落盘 T_AmmoBox.png', onDisk.includes('T_AmmoBox.png'), onDisk.join(','));
    if (onDisk.includes('T_AmmoBox.png')) {
      const png = fs.readFileSync(path.join(outDir, 'T_AmmoBox.png'));
      check('导出按原尺寸（8x8）', png.readUInt32BE(16) === 8 && png.readUInt32BE(20) === 8,
        png.readUInt32BE(16) + 'x' + png.readUInt32BE(20));
    }

    const mixed = await svc.exportItems({ ids: ['UI/UIAtlas/Common/BakedSprite/Ammo', 'Environment/Props/Textures/T_Crate'] });
    check('混合导出按 kind 分派（图标失败/图片成功）', mixed.saved === 1 && mixed.failed === 1,
      JSON.stringify({ s: mixed.saved, f: mixed.failed, e: mixed.errors }));

    const legacy = await svc.exportIcons({ ids: ['Environment/Props/Textures/T_Crate'] });
    check('exportIcons 兼容入口仍可用（BC1 路径）', legacy.ok === true && legacy.saved >= 1,
      JSON.stringify({ s: legacy.saved, e: legacy.errors }));

    svc.dispose();
  } catch (e) {
    check('服务层用例无异常', false, e && e.stack ? e.stack.split('\n').slice(0, 2).join(' | ') : String(e));
  } finally {
    for (const [p, mod] of saved) {
      if (mod) require.cache[p] = mod; else delete require.cache[p];
    }
    delete require.cache[resolvedIconsIndex];
    delete require.cache[resolvedService];
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) { /* 清理失败不影响结论 */ }
  }
}

console.log(out.join('\n'));
console.log(failures === 0 ? '\n全部通过' : '\n失败 ' + failures + ' 项');
process.exitCode = failures === 0 ? 0 : 1;
