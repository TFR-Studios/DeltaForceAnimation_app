'use strict';
/* ============================================================================
 * MCP 素材提取服务（主进程）
 * ---------------------------------------------------------------------------
 * 把本机专属的音频 / 图片提取能力包装成 MCP 工具，并通过只监听 127.0.0.1 的
 * Streamable HTTP 端点暴露给外部 AI 客户端；应用内的悬浮球助手也复用同一套
 * 工具定义与执行运行时。
 *
 * 红线：
 *  - 只接受工具名与查询 / 条目 id，所有路径都来自既有服务或用户设置；
 *  - HTTP 只监听回环地址、校验 Host 头，可选 Bearer 令牌；
 *  - 不引入 MCP SDK 依赖，JSON-RPC 2.0 由本文件实现，便于随包分发。
 * ========================================================================== */
const http = require('node:http');
const crypto = require('node:crypto');
const help = require('./help-kb.cjs');

const SERVER_NAME = 'dfae-asset-mcp';
const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const DEFAULT_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];
const MAX_MCP_BODY = 1024 * 1024;
const SESSION_TTL_MS = 30 * 60 * 1000;
const APP_ACTIONS = ['list_pages', 'list_animations', 'navigate', 'preview_audio', 'preview_image', 'play_pause', 'switch_animation', 'set_theme'];
const APP_PAGES = [
  { id: 'home', title: '主页', capabilities: ['浏览动画画廊', '选择动画进入编辑器'] },
  { id: 'editor', title: '动画编辑器', capabilities: ['切换动画', '播放或暂停', '编辑动画与导出视频'] },
  { id: 'image', title: '图片编辑器', capabilities: ['编辑结算图与干员名片', '导出 PNG'] },
  { id: 'audio', title: '音频提取', capabilities: ['搜索与试听音频', '导出音频'] },
  { id: 'icons', title: '图片提取', capabilities: ['搜索与预览图片', '导出图片'] },
  { id: 'logs', title: '日志', capabilities: ['查看与导出日志'] },
  { id: 'downloads', title: '下载列表', capabilities: ['查看导出结果', '打开文件或所在目录'] },
  { id: 'settings', title: '设置', capabilities: ['调整主题与导出默认值', '检查更新与诊断'] },
];
const HELP_PAGE_BY_ID = {
  navigation: 'home',
  'animation-editor': 'editor',
  'export-formats': 'editor',
  'export-fallback': 'editor',
  'image-settlement': 'image',
  'image-opcard': 'image',
  'audio-extract': 'audio',
  'audio-no-result': 'audio',
  'image-extract': 'icons',
  'image-index': 'icons',
  'troubleshoot-index': 'icons',
  'troubleshoot-psd-kernel': 'image',
  'ai-assistant': 'settings',
  'mcp-service': 'settings',
  shortcuts: 'editor',
};

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function cleanIds(input, max) {
  if (!Array.isArray(input)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of input) {
    const id = String(raw == null ? '' : raw).trim();
    if (!id || id.length > 512 || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= max) break;
  }
  return out;
}

function cleanText(value, max) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function appLink(kind, id) {
  return 'dfae://' + kind + '/' + encodeURIComponent(String(id));
}

function compactAudioItem(it) {
  return {
    id: it.id,
    name: it.name,
    category: it.category || 'other',
    codec: it.codec || '',
    durationSec: Number((Number(it.duration) || 0).toFixed(2)),
    sampleRate: Number(it.rate) || 0,
    channels: Number(it.channels) || 0,
    sizeBytes: Number(it.size) || 0,
    deeplink: appLink('audio', it.id),
  };
}

function compactImageItem(it) {
  const isImage = it.kind === 'image' || it.kind === 'texture';
  const width = isImage ? Number(it.w) || 0 : Number(it.dim && it.dim[0]) || 0;
  const height = isImage ? Number(it.h) || 0 : Number(it.dim && it.dim[1]) || 0;
  const out = {
    id: it.id,
    name: it.name,
    kind: it.kind || 'icon',
    category: it.cat || it.group || 'other',
    width,
    height,
    deeplink: appLink('image', it.id),
  };
  if (it.format) out.format = it.format;
  if (it.dir) out.dir = it.dir;
  if (it.group) out.group = it.group;
  return out;
}

function toolError(message) {
  const err = new Error(message);
  err.isToolError = true;
  return err;
}

function createToolRuntime(opts) {
  const getAudio = (opts && opts.getAudio) || (() => null);
  const getIcons = (opts && opts.getIcons) || (() => null);
  const performAppAction = (opts && opts.performAppAction) || null;
  const log = (opts && opts.log) || (() => {});

  const tools = [
    {
      name: 'get_extraction_status',
      label: '检查提取状态',
      description: '检查本机音频提取与图片提取模块是否可用、索引是否已经建立、当前游戏目录与导出目录。搜索或导出之前可以先调用它确认状态。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      async handler() {
        const audio = getAudio();
        const icons = getIcons();
        let audioState;
        try {
          if (!audio) audioState = { available: false, error: '音频提取模块未随本次构建提供' };
          else {
            const st = audio.getIndexState() || {};
            const dir = audio.getGameDir ? audio.getGameDir() : { dir: '', valid: false };
            const exp = audio.getExportDir ? audio.getExportDir() : { dir: '' };
            audioState = {
              available: true,
              indexReady: !!st.ready,
              count: Number(st.count) || 0,
              building: !!st.building,
              stale: !!st.stale,
              gameDir: dir && dir.dir ? dir.dir : '',
              gameDirValid: !!(dir && dir.valid),
              exportDir: exp && exp.dir ? exp.dir : '',
            };
          }
        } catch (e) { audioState = { available: !!audio, indexReady: false, error: String(e && e.message || e) }; }
        let imageState;
        try {
          if (!icons) imageState = { available: false, error: '图片提取模块未随本次构建提供' };
          else {
            const st = icons.getIndexState() || {};
            const dir = icons.getGameDir ? icons.getGameDir() : { dir: '', valid: false };
            const exp = icons.getExportDir ? icons.getExportDir() : { dir: '' };
            imageState = {
              available: true,
              indexReady: !!st.ready,
              count: Number(st.count) || 0,
              building: !!st.building,
              stale: !!st.stale,
              kindCounts: st.kindCounts || null,
              imagesIndexed: st.imagesIndexed !== false,
              gameDir: dir && dir.dir ? dir.dir : '',
              gameDirValid: !!(dir && dir.valid),
              exportDir: exp && exp.dir ? exp.dir : '',
            };
          }
        } catch (e) { imageState = { available: !!icons, indexReady: false, error: String(e && e.message || e) }; }
        return { audio: audioState, images: imageState };
      },
      summarize(result) {
        const a = result.audio || {};
        const i = result.images || {};
        const fmt = (s, word) => (!s.available ? word + '不可用' : s.indexReady ? word + '索引 ' + (s.count || 0) + ' 条' : word + '未建索引');
        return fmt(a, '音频') + ' · ' + fmt(i, '图片');
      },
    },
    {
      name: 'search_audio_assets',
      label: '搜索音频素材',
      description: '按名称、id 或所在 pak 模糊搜索本机已建立索引的游戏音频素材。返回音频 id、名称、分类、编码、时长等；不会导出文件。',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '搜索关键词，可留空配合分类浏览；中文或英文均可。', maxLength: 200 },
          category: { type: 'string', description: '可选分类 key（如 all、voice、sfx 等，以索引中的分类为准）；默认 all。', maxLength: 80 },
          limit: { type: 'integer', minimum: 1, maximum: 20, description: '返回条数，默认 8，最多 20。' },
        },
        additionalProperties: false,
      },
      async handler(args) {
        const svc = getAudio();
        if (!svc) return { ok: false, available: false, error: '音频提取模块未随本次构建提供', total: 0, items: [] };
        const st = svc.getIndexState() || {};
        if (!st.ready) {
          return { ok: false, indexReady: false, building: !!st.building, total: 0, items: [], hint: st.building ? '音频索引正在建立，请稍后再试。' : '音频索引尚未建立：请打开应用的「音频提取」页，确认游戏目录后点击建立索引。' };
        }
        const limit = clampInt(args && args.limit, 1, 20, 8);
        const query = cleanText(args && args.query, 200);
        const category = cleanText(args && args.category, 80) || 'all';
        const res = svc.search({ query, category, offset: 0, limit }) || { total: 0, items: [] };
        const items = (res.items || []).map(compactAudioItem);
        return { ok: true, indexReady: true, total: Number(res.total) || 0, returned: items.length, query, category, items };
      },
      summarize(result) {
        if (!result.ok) return result.indexReady === false ? '音频索引未就绪' : '音频模块不可用';
        return '找到 ' + (result.total || 0) + ' 条，返回 ' + (result.returned || 0) + ' 条';
      },
    },
    {
      name: 'extract_audio_assets',
      label: '导出音频素材',
      description: '把选中的音频 id 导出到应用「音频提取」设置的导出目录。默认同时解码成 WAV（可用时），失败也保留 .wem。只有用户明确要求导出 / 提取文件时才调用；先搜索取得 id。',
      inputSchema: {
        type: 'object',
        properties: {
          ids: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 20, description: '要导出的音频 id 列表，来自 search_audio_assets。' },
          decode: { type: 'boolean', description: '是否同时尝试解码为 WAV，默认 true；false 则只导出 .wem。' },
        },
        required: ['ids'],
        additionalProperties: false,
      },
      async handler(args) {
        const svc = getAudio();
        if (!svc) return { ok: false, saved: 0, failed: 0, error: '音频提取模块未随本次构建提供' };
        const ids = cleanIds(args && args.ids, 20);
        if (!ids.length) return { ok: false, saved: 0, failed: 0, error: 'ids 不能为空' };
        const decode = !(args && args.decode === false);
        const res = await svc.exportAudio({ ids, decode });
        return Object.assign({ requested: ids.length }, res || {}, { ok: !!(res && res.ok) && !(res && res.failed) });
      },
      summarize(result) {
        if (result.error && !result.saved) return '导出失败：' + result.error;
        return '已导出 ' + (result.saved || 0) + ' 个，失败 ' + (result.failed || 0) + ' 个';
      },
    },
    {
      name: 'search_image_assets',
      label: '搜索图片素材',
      description: '按名称或路径模糊搜索本机已建立索引的游戏图片素材：kind=icon 为界面图标，image 为图片资源（UI 图 / 道具图标 / 名片 / 横幅），texture 为贴图；all 表示全部。返回 id、名称、类别、尺寸；不会导出文件。',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '搜索关键词，可留空配合 kind/category 浏览。', maxLength: 200 },
          kind: { type: 'string', enum: ['all', 'icon', 'image', 'texture'], description: '素材类型，默认 all。' },
          category: { type: 'string', description: '可选粗分组 key（中文分类名或索引 key），默认 all。', maxLength: 80 },
          limit: { type: 'integer', minimum: 1, maximum: 30, description: '返回条数，默认 10，最多 30。' },
        },
        additionalProperties: false,
      },
      async handler(args) {
        const svc = getIcons();
        if (!svc) return { ok: false, available: false, error: '图片提取模块未随本次构建提供', total: 0, items: [] };
        const st = svc.getIndexState() || {};
        if (!st.ready) {
          return { ok: false, indexReady: false, building: !!st.building, total: 0, items: [], hint: st.building ? '图片索引正在建立，请稍后再试。' : '图片索引尚未建立：请打开应用的「图片提取」页，确认游戏目录后点击建立索引。' };
        }
        const kindRaw = cleanText(args && args.kind, 20).toLowerCase() || 'all';
        const kind = ['all', 'icon', 'image', 'texture'].includes(kindRaw) ? kindRaw : 'all';
        const limit = clampInt(args && args.limit, 1, 30, 10);
        const query = cleanText(args && args.query, 200);
        const category = cleanText(args && args.category, 80) || 'all';
        const res = svc.search({ query, kind, cat: category, category, offset: 0, limit }) || { total: 0, items: [] };
        const items = (res.items || []).map(compactImageItem);
        const out = { ok: true, indexReady: true, total: Number(res.total) || 0, returned: items.length, query, kind, category, items };
        if (st.imagesIndexed === false) {
          out.imagesIndexed = false;
          out.hint = '当前是旧版索引，只含图标；要搜索图片 / 贴图，请先到「图片提取」页重建索引。';
        }
        return out;
      },
      summarize(result) {
        if (!result.ok) return result.indexReady === false ? '图片索引未就绪' : '图片模块不可用';
        return '找到 ' + (result.total || 0) + ' 条，返回 ' + (result.returned || 0) + ' 条';
      },
    },
    {
      name: 'extract_image_assets',
      label: '导出图片素材',
      description: '把选中的图片 / 图标 / 贴图 id 导出为 PNG 到应用「图片提取」设置的导出目录。图标可按 tint 染色（如 none、#RRGGBB 或预设键），图片与贴图导出原色。只有用户明确要求导出 / 提取文件时才调用；先搜索取得 id。',
      inputSchema: {
        type: 'object',
        properties: {
          ids: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 30, description: '要导出的素材 id 列表，来自 search_image_assets。' },
          tint: { type: 'string', description: '可选染色键，只作用于图标；默认 none。可用 #RRGGBB 或 none（预设键由素材服务决定）。', maxLength: 40 },
        },
        required: ['ids'],
        additionalProperties: false,
      },
      async handler(args) {
        const svc = getIcons();
        if (!svc) return { ok: false, saved: 0, failed: 0, error: '图片提取模块未随本次构建提供' };
        const ids = cleanIds(args && args.ids, 30);
        if (!ids.length) return { ok: false, saved: 0, failed: 0, error: 'ids 不能为空' };
        const tint = cleanText(args && args.tint, 40) || 'none';
        const res = await svc.exportItems({ ids, tint });
        return Object.assign({ requested: ids.length }, res || {}, { ok: !!(res && res.ok) && !(res && res.failed) });
      },
      summarize(result) {
        if (result.error && !result.saved) return '导出失败：' + result.error;
        return '已导出 ' + (result.saved || 0) + ' 个，失败 ' + (result.failed || 0) + ' 个';
      },
    },
    {
      name: 'search_app_help',
      label: '查询软件帮助',
      description: '查询「三角洲行动动画编辑器」自身功能与排障知识库：页面入口、动画编辑、导出、图片编辑器、音频 / 图片提取、AI 助手与 MCP 设置等。回答软件怎么用、为什么不行之前调用。',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '用户关于软件功能、操作步骤或故障的问题关键词。', maxLength: 300 },
          limit: { type: 'integer', minimum: 1, maximum: 6, description: '返回条数，默认 4。' },
        },
        required: ['query'],
        additionalProperties: false,
      },
      async handler(args) {
        const query = cleanText(args && args.query, 300);
        if (!query) return { total: 0, items: [] };
        const limit = clampInt(args && args.limit, 1, 6, 4);
        const res = help.searchHelp(query, limit) || { total: 0, items: [] };
        const items = (res.items || []).map((item) => Object.assign({}, item, {
          deeplink: appLink('page', HELP_PAGE_BY_ID[item.id] || 'editor'),
        }));
        return { total: Number(res.total) || 0, items };
      },
      summarize(result) {
        return '命中 ' + (result.total || 0) + ' 条帮助';
      },
    },
    {
      name: 'perform_app_action',
      label: '操作软件界面',
      description: '在用户明确要求操作软件时执行页面导航、素材预览、播放暂停、切换动画或主题。action=list_pages 只列出可用页面与能力，action=list_animations 只列出可切换的动画 key 与名称，两者都不操作界面；其他动作必须等应用返回真实执行结果。',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: APP_ACTIONS, description: '要执行的动作。' },
          page: { type: 'string', enum: APP_PAGES.map((p) => p.id), description: 'navigate 的目标页面。' },
          id: { type: 'string', maxLength: 512, description: 'preview_audio / preview_image 的素材 id，必须来自真实搜索结果。' },
          play: { type: 'boolean', description: 'play_pause 可选：true 播放，false 暂停；省略则切换。' },
          key: { type: 'string', maxLength: 80, description: 'switch_animation 的动画 key。' },
          theme: { type: 'string', enum: ['light', 'dark'], description: 'set_theme 的目标主题。' },
        },
        required: ['action'],
        additionalProperties: false,
      },
      async handler(args) {
        const action = cleanText(args && args.action, 30);
        if (action === 'list_pages') {
          return {
            ok: true,
            action,
            message: '可用页面与能力如下；要切换动画请用 action=list_animations 查看可用的动画 key',
            pages: APP_PAGES.map((page) => Object.assign({}, page, { deeplink: appLink('page', page.id) })),
          };
        }
        if (action === 'list_animations') {
          if (typeof performAppAction !== 'function') return { ok: false, action, message: '当前环境不支持软件界面操作' };
          const listed = await performAppAction({ action });
          if (!listed || typeof listed !== 'object') return { ok: false, action, message: '软件没有返回有效的动画列表' };
          return Object.assign({ action }, listed, { ok: listed.ok === true });
        }
        if (!APP_ACTIONS.includes(action)) return { ok: false, action, message: '不支持的软件动作' };
        if (typeof performAppAction !== 'function') return { ok: false, action, message: '当前环境不支持软件界面操作' };
        const payload = { action };
        if (action === 'navigate') payload.page = cleanText(args.page, 30);
        if (action === 'preview_audio' || action === 'preview_image') payload.id = cleanText(args.id, 512);
        if (action === 'play_pause' && typeof args.play === 'boolean') payload.play = args.play;
        if (action === 'switch_animation') payload.key = cleanText(args.key, 80);
        if (action === 'set_theme') payload.theme = cleanText(args.theme, 10);
        const result = await performAppAction(payload);
        return result && typeof result === 'object'
          ? Object.assign({ action }, result, { ok: result.ok === true })
          : { ok: false, action, message: '软件没有返回有效的执行结果' };
      },
      summarize(result) {
        return result && result.message ? String(result.message) : (result && result.ok ? '操作完成' : '操作未完成');
      },
    },
  ];

  const byName = new Map(tools.map((t) => [t.name, t]));
  const mcpTools = tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }));
  const openAITools = tools.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.inputSchema },
  }));

  async function call(name, args) {
    const tool = byName.get(String(name || ''));
    if (!tool) {
      const err = toolError('未知工具：' + String(name || ''));
      err.code = 'TOOL_NOT_FOUND';
      throw err;
    }
    const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    const started = Date.now();
    try {
      const result = await tool.handler(safeArgs);
      log('info', 'AI 工具调用', tool.name + ' · ' + (Date.now() - started) + 'ms');
      return result;
    } catch (e) {
      log('warn', 'AI 工具执行失败', tool.name + ': ' + (e && e.message ? e.message : String(e)));
      throw e;
    }
  }

  function labelOf(name) {
    const tool = byName.get(String(name || ''));
    return tool ? tool.label : String(name || '');
  }

  function summarize(name, result) {
    const tool = byName.get(String(name || ''));
    try {
      if (tool && typeof tool.summarize === 'function') return String(tool.summarize(result || {}) || '');
    } catch (e) { /* 摘要失败不影响主结果 */ }
    return '';
  }

  return {
    tools: mcpTools,
    openAITools,
    toolNames: tools.map((t) => t.name),
    hasTool: (name) => byName.has(String(name || '')),
    call,
    labelOf,
    summarize,
    help: { summary: help.HELP_SUMMARY },
  };
}

/* ---------------------------------------------------------------------------
 * HTTP / JSON-RPC（Streamable HTTP，无状态 JSON 响应）
 * ------------------------------------------------------------------------- */
function rpcError(id, code, message, data) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: '2.0', id: id === undefined ? null : id, error };
}

function rpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function safeTokenEqual(actual, expected) {
  const a = Buffer.from(String(actual || ''), 'utf8');
  const b = Buffer.from(String(expected || ''), 'utf8');
  if (!a.length || a.length !== b.length) return false;
  try { return crypto.timingSafeEqual(a, b); } catch (e) { return false; }
}

function readJsonBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > limit) {
        failed = true;
        const err = new Error('请求体过大');
        err.status = 413;
        reject(err);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (failed) return;
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) { resolve({ ok: false }); return; }
      try { resolve({ ok: true, value: JSON.parse(text) }); }
      catch (e) { resolve({ ok: false, parseError: true }); }
    });
    req.on('error', (e) => { if (!failed) { failed = true; reject(e); } });
  });
}

function writeJson(res, status, payload, headers) {
  if (res.writableEnded) return;
  let body = '';
  if (payload !== undefined) {
    try { body = JSON.stringify(payload); } catch (e) { body = JSON.stringify(rpcError(null, -32603, '响应序列化失败')); status = 500; }
  }
  const h = Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  }, headers || {});
  res.writeHead(status, h);
  res.end(body);
}

function createMcpServer(opts) {
  const runtime = opts.runtime;
  const version = String(opts.version || '0.0.0');
  const log = opts.log || (() => {});
  let server = null;
  let actualPort = 0;
  let startedAt = 0;
  let lastError = '';
  let token = '';
  let stopping = false;
  const sessions = new Map();

  function pruneSessions() {
    const cutoff = Date.now() - SESSION_TTL_MS;
    for (const [id, seen] of sessions) if (seen < cutoff) sessions.delete(id);
  }

  function status() {
    pruneSessions();
    return {
      running: !!server && !!actualPort,
      host: '127.0.0.1',
      port: actualPort || 0,
      endpoint: server && actualPort ? 'http://127.0.0.1:' + actualPort + '/mcp' : '',
      clients: sessions.size,
      lastError: lastError || '',
      startedAt: startedAt || 0,
      toolCount: runtime.tools.length,
    };
  }

  async function handleRpc(message, ctx) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      return rpcError(null, -32600, 'Invalid Request');
    }
    const isNotification = !Object.prototype.hasOwnProperty.call(message, 'id');
    const id = message.id;
    if (message.jsonrpc !== '2.0' || typeof message.method !== 'string' || !message.method) {
      return isNotification ? null : rpcError(id, -32600, 'Invalid Request');
    }
    const params = message.params && typeof message.params === 'object' ? message.params : {};
    try {
      if (message.method === 'initialize') {
        const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
        const negotiated = SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : DEFAULT_PROTOCOL_VERSION;
        const sid = crypto.randomBytes(18).toString('hex');
        sessions.set(sid, Date.now());
        pruneSessions();
        if (ctx) ctx.sessionId = sid;
        const result = {
          protocolVersion: negotiated,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: SERVER_NAME, version },
          instructions: [
            '这是「三角洲行动动画编辑器」的本机素材 MCP 服务。',
            '可用工具：get_extraction_status 检查索引；search_audio_assets / search_image_assets 搜索；',
            'extract_audio_assets / extract_image_assets 导出到应用设置里的导出目录；search_app_help 查询软件帮助；perform_app_action 执行用户明确要求的界面操作。',
            '搜索不写盘；只有用户明确要求提取 / 导出时才调用 extract_*；工具返回的 outDir 才是真实落盘位置。',
            '搜索结果中的 deeplink 是应用内链接，只能使用工具真实返回的链接，不要编造。',
            '如果索引未建立，先告知用户去应用内对应提取页建立索引，不要编造结果。',
          ].join(''),
        };
        return rpcResult(id, result);
      }
      if (message.method === 'notifications/initialized' || message.method === 'notifications/cancelled') {
        return isNotification ? null : rpcResult(id, {});
      }
      if (message.method === 'ping') return isNotification ? null : rpcResult(id, {});
      if (message.method === 'tools/list') {
        return isNotification ? null : rpcResult(id, { tools: runtime.tools });
      }
      if (message.method === 'tools/call') {
        const name = typeof params.name === 'string' ? params.name : '';
        const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments : {};
        if (!name) return rpcError(id, -32602, '缺少工具名 name');
        if (!runtime.hasTool(name)) return rpcError(id, -32602, '未知工具：' + name);
        try {
          const result = await runtime.call(name, args);
          const text = JSON.stringify(result === undefined ? null : result);
          const payload = { content: [{ type: 'text', text }] };
          if (result && typeof result === 'object' && !Array.isArray(result)) payload.structuredContent = result;
          if (result && result.isError === true) payload.isError = true;
          return rpcResult(id, payload);
        } catch (e) {
          const msg = String(e && e.message ? e.message : e || '工具执行失败');
          const payload = {
            content: [{ type: 'text', text: JSON.stringify({ ok: false, error: msg }) }],
            structuredContent: { ok: false, error: msg },
            isError: true,
          };
          return rpcResult(id, payload);
        }
      }
      if (message.method === 'resources/list') return rpcError(id, -32601, '该服务未提供 resources');
      if (message.method === 'prompts/list') return rpcError(id, -32601, '该服务未提供 prompts');
      return rpcError(id, -32601, 'Method not found: ' + message.method);
    } catch (e) {
      log('error', 'MCP 请求处理异常', e && e.stack ? e.stack : String(e));
      return isNotification ? null : rpcError(id, -32603, 'Internal error');
    }
  }

  function authorized(req) {
    if (!token) return true;
    const auth = String(req.headers.authorization || '');
    const bearer = /^Bearer\s+(.+)$/i.exec(auth);
    if (bearer && safeTokenEqual(bearer[1], token)) return true;
    const key = req.headers['x-api-key'];
    if (key && safeTokenEqual(key, token)) return true;
    return false;
  }

  async function onRequest(req, res) {
    let url;
    try { url = new URL(req.url || '/', 'http://127.0.0.1'); }
    catch (e) { writeJson(res, 400, { error: 'Bad request' }); return; }
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    if (pathname === '/health' && req.method === 'GET') {
      writeJson(res, 200, { ok: true, name: SERVER_NAME, version, running: true, toolCount: runtime.tools.length });
      return;
    }
    if (pathname !== '/mcp') {
      writeJson(res, 404, { error: 'Not found. MCP endpoint is /mcp' });
      return;
    }
    const hostHeader = String(req.headers.host || '').toLowerCase();
    const hostname = hostHeader.replace(/:\d+$/, '');
    if (hostname !== '127.0.0.1' && hostname !== 'localhost') {
      writeJson(res, 403, rpcError(null, -32600, '只允许通过本机回环地址访问'));
      return;
    }
    if (!authorized(req)) {
      writeJson(res, 401, rpcError(null, -32001, '未授权：需要 Authorization: Bearer <访问令牌>'), { 'WWW-Authenticate': 'Bearer realm="dfae-mcp"' });
      return;
    }
    if (req.method === 'DELETE') {
      const sid = String(req.headers['mcp-session-id'] || '');
      if (sid) sessions.delete(sid);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method !== 'POST') {
      writeJson(res, 405, rpcError(null, -32600, 'Method not allowed; use POST /mcp'), { Allow: 'POST, DELETE' });
      return;
    }
    const ctype = String(req.headers['content-type'] || '').toLowerCase();
    if (!ctype.startsWith('application/json')) {
      writeJson(res, 415, rpcError(null, -32600, 'Content-Type 必须是 application/json'));
      return;
    }
    let parsed;
    try { parsed = await readJsonBody(req, MAX_MCP_BODY); }
    catch (e) { writeJson(res, e.status === 413 ? 413 : 400, rpcError(null, -32700, e.message || '无法读取请求体')); return; }
    if (!parsed.ok) {
      writeJson(res, parsed.parseError ? 400 : 400, rpcError(null, -32700, parsed.parseError ? 'Parse error: 请求体不是合法 JSON' : 'Request body is empty'));
      return;
    }
    const headers = {};
    const sidIn = String(req.headers['mcp-session-id'] || '');
    if (sidIn && sessions.has(sidIn)) sessions.set(sidIn, Date.now());
    const ctx = { sessionId: sidIn || '' };
    let payload;
    if (Array.isArray(parsed.value)) {
      if (!parsed.value.length) { writeJson(res, 400, rpcError(null, -32600, 'Invalid Request: 空批量请求')); return; }
      const out = [];
      for (const item of parsed.value) {
        const r = await handleRpc(item, ctx);
        if (r !== null) out.push(r);
        if (ctx.sessionId && !headers['Mcp-Session-Id']) headers['Mcp-Session-Id'] = ctx.sessionId;
      }
      if (!out.length) { res.writeHead(202, headers); res.end(); return; }
      payload = out;
    } else {
      const r = await handleRpc(parsed.value, ctx);
      if (ctx.sessionId) headers['Mcp-Session-Id'] = ctx.sessionId;
      if (r === null) { res.writeHead(202, headers); res.end(); return; }
      payload = r;
    }
    writeJson(res, 200, payload, headers);
  }

  function listenOn(port) {
    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        Promise.resolve(onRequest(req, res)).catch((e) => {
          log('error', 'MCP HTTP 处理异常', e && e.stack ? e.stack : String(e));
          try { writeJson(res, 500, rpcError(null, -32603, 'Internal error')); } catch (_e) {}
        });
      });
      srv.requestTimeout = 0;
      srv.headersTimeout = 60000;
      srv.keepAliveTimeout = 65000;
      srv.once('error', reject);
      srv.listen(port, '127.0.0.1', () => {
        srv.removeListener('error', reject);
        srv.on('error', (e) => { log('error', 'MCP 服务错误', e && e.message ? e.message : String(e)); });
        resolve(srv);
      });
    });
  }

  async function start(config) {
    await stop();
    const cfg = config || {};
    token = String(cfg.token || '');
    const basePort = clampInt(cfg.port, 1024, 65535, 38175);
    const fallback = cfg.fallback === false ? 1 : 10;
    lastError = '';
    for (let i = 0; i < fallback; i++) {
      const port = basePort + i;
      if (port > 65535) break;
      try {
        const srv = await listenOn(port);
        server = srv;
        actualPort = port;
        startedAt = Date.now();
        stopping = false;
        sessions.clear();
        log('info', 'MCP 服务已启动', 'http://127.0.0.1:' + port + '/mcp · ' + runtime.tools.length + ' 个工具');
        return status();
      } catch (e) {
        lastError = e && e.code === 'EADDRINUSE' ? '端口 ' + port + ' 已被占用' : String(e && e.message || e);
        if (!e || e.code !== 'EADDRINUSE') break;
      }
    }
    actualPort = 0;
    startedAt = 0;
    throw new Error(lastError || 'MCP 服务启动失败');
  }

  async function stop() {
    const srv = server;
    server = null;
    actualPort = 0;
    startedAt = 0;
    stopping = true;
    sessions.clear();
    if (!srv) return;
    await new Promise((resolve) => {
      try {
        if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections();
        srv.close(() => resolve());
      } catch (e) { resolve(); }
    });
  }

  return { start, stop, status, handleRpc };
}

module.exports = {
  createToolRuntime,
  createMcpServer,
  SERVER_NAME,
  SUPPORTED_PROTOCOL_VERSIONS,
  DEFAULT_PROTOCOL_VERSION,
};
