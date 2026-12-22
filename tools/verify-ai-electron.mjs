/* 常驻（Windows，需先 npm run build）：真实 Electron 壳联调 AI 助手。
 * 用独立 --user-data-dir 启动 Electron（不动真实用户配置），验证：
 *  1) 真实 preload 桥 window.dfaeAI 与脱敏配置；
 *  2) 应用自动启动的 MCP HTTP 服务：握手 / 工具清单 / 真实提取模块的未建索引提示 / 帮助查询；
 *  3) 真实 IPC -> ai.cjs -> 假 OpenAI 兼容服务 -> 工具循环 -> 悬浮球界面完整链路；
 *  4) 截图存 release/ai-assistant/electron-real-chat.png。
 * 用法：node tools/verify-ai-electron.mjs
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const DIST = path.join(ROOT, 'dist', 'index.html');
const SHOTS = path.join(ROOT, 'release', 'ai-assistant');
const TMP = path.join(ROOT, '.tmp', 'ai-electron-e2e-' + process.pid);
const USER_DATA = path.join(TMP, 'userdata');

if (process.platform !== 'win32' || !fs.existsSync(ELECTRON)) { console.error('SKIP 需要 Windows Electron 可执行文件'); process.exit(2); }
if (!fs.existsSync(DIST)) { console.error('先执行 npm run build'); process.exit(2); }
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(USER_DATA, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
let failures = 0;
function check(name, cond, extra = '') {
  if (!cond) failures++;
  checks.push((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  -> ' + extra : ''));
}
function freePort() {
  return new Promise((resolve, reject) => {
    const s = http.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
function httpJson(url, opts = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const headers = Object.assign({}, opts.headers || {});
    let body = opts.body;
    if (body && typeof body !== 'string') { body = JSON.stringify(body); if (!headers['Content-Type']) headers['Content-Type'] = 'application/json'; }
    if (body != null) headers['Content-Length'] = Buffer.byteLength(body);
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: opts.method || 'GET', headers, timeout: opts.timeoutMs || 15000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (e) {}
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('timeout', () => { req.destroy(new Error('http timeout')); });
    req.on('error', reject);
    if (body != null) req.write(body);
    req.end();
  });
}
async function mcpRpc(endpoint, sessionId, id, method, params) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  if (sessionId) headers['Mcp-Session-Id'] = sessionId;
  return httpJson(endpoint, { method: 'POST', headers, body: { jsonrpc: '2.0', id, method, params: params || {} } });
}
function killTree(pid) {
  if (!pid) return;
  try { spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', timeout: 15000 }); } catch (e) {}
}

let electronChild = null;
let browser = null;
let llmServer = null;

try {
  /* ---- 假 OpenAI 兼容服务 ---- */
  const llmLog = [];
  const llmGets = [];
  llmServer = http.createServer(async (req, res) => {
    res.on('error', () => {});
    if (req.method === 'GET') {
      const pathname = (req.url || '').split('?')[0];
      llmGets.push({ path: pathname, headers: req.headers });
      if (pathname === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ object: 'list', data: [{ id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash' }, { id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro' }, { id: 'deepseek-reasoner' }] }));
      } else {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'not found' } }));
      }
      return;
    }
    if (req.method !== 'POST' || !/\/v1\/chat\/completions$/.test(req.url || '')) { res.writeHead(404); res.end('not found'); return; }
    let raw = '';
    try { for await (const c of req) raw += c; } catch (e) { return; }
    let body;
    try { body = JSON.parse(raw); } catch (e) { res.writeHead(400); res.end('bad json'); return; }
    llmLog.push({ headers: req.headers, body });
    const send = (obj) => { if (res.writableEnded || res.destroyed) return; res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const msgs = Array.isArray(body.messages) ? body.messages : [];
    const toolMsgs = msgs.filter((m) => m.role === 'tool');
    const lastUser = [...msgs].reverse().find((m) => m.role === 'user');
    const promptText = lastUser && typeof lastUser.content === 'string' ? lastUser.content : '';
    const actionPrompt = /^实测：(.+)$/.exec(promptText.trim());
    if (actionPrompt) {
      const scripts = {
        '打开图片编辑器': { action: 'navigate', page: 'image' },
        '列出动画': { action: 'list_animations' },
        '切换到撤离点动画': { action: 'switch_animation', key: 'evacpoint' },
        '切换不存在动画': { action: 'switch_animation', key: 'no_such_anim' },
        '播放动画': { action: 'play_pause', play: true },
        '暂停动画': { action: 'play_pause', play: false },
        '预览音频': { action: 'preview_audio', id: 'audio:1001' },
        '预览图片': { action: 'preview_image', id: 'icon:skill_1' },
      };
      const script = scripts[actionPrompt[1]];
      if (script) {
        if (toolMsgs.length === 0) {
          send({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [
            { id: 'call_action_real', type: 'function', function: { name: 'perform_app_action', arguments: JSON.stringify(script) } },
          ] } }] });
        } else {
          send({ choices: [{ message: { role: 'assistant', content: '操作结果：' + String(toolMsgs[toolMsgs.length - 1].content || '').slice(0, 200) } }] });
        }
        return;
      }
    }
    if (promptText.includes('页面链接实测')) {
      send({ choices: [{ message: { role: 'assistant', content: '可以打开 [设置页](dfae://page/settings)，或直接看 dfae://page/logs。' } }] });
      return;
    }
    if (promptText.includes('切换应用主题')) {
      if (toolMsgs.length === 0) {
        const hit = /(light|dark)/.exec(promptText);
        const theme = hit ? hit[1] : 'light';
        send({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [
          { id: 'call_action_theme', type: 'function', function: { name: 'perform_app_action', arguments: JSON.stringify({ action: 'set_theme', theme }) } },
        ] } }] });
      } else {
        send({ choices: [{ message: { role: 'assistant', content: '已切换应用主题。' } }] });
      }
      return;
    }
    if (toolMsgs.length === 0) {
      send({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [
        { id: 'call_help_real', type: 'function', function: { name: 'search_app_help', arguments: JSON.stringify({ query: '透明背景视频怎么导出', limit: 2 }) } },
      ] } }] });
      return;
    }
    send({ choices: [{ message: { role: 'assistant', content: '透明背景视频请导出为透明 AVI；MP4 不含透明通道。系统播放器或剪映里看到黑底是格式限制，请用 AE / PR / 达芬奇验证 alpha。' } }] });
  });
  const llmPort = await freePort();
  await new Promise((resolve, reject) => { llmServer.once('error', reject); llmServer.listen(llmPort, '127.0.0.1', resolve); });
  const llmBase = 'http://127.0.0.1:' + llmPort + '/v1';

  /* ---- 启动真实 Electron（分离进程、独立用户目录） ---- */
  const debugPort = await freePort();
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  electronChild = spawn(ELECTRON, [
    ROOT,
    '--remote-debugging-port=' + debugPort,
    '--user-data-dir=' + USER_DATA,
    '--disable-gpu',
    '--no-sandbox',
  ], { env, detached: true, stdio: 'ignore', windowsHide: false });
  electronChild.unref();
  const electronPid = electronChild.pid;

  let targets = null;
  for (let i = 0; i < 80; i++) {
    await sleep(500);
    try {
      const r = await httpJson('http://127.0.0.1:' + debugPort + '/json/list');
      if (r.status === 200 && Array.isArray(r.json)) {
        const pages = r.json.filter((t) => t.type === 'page' && /index\.html/.test(t.url || ''));
        if (pages.length) { targets = pages; break; }
      }
    } catch (e) {}
  }
  check('真实 Electron 窗口与页面通过远程调试可见', !!targets, targets ? targets[0].url : '未发现页面');
  if (!targets) throw new Error('Electron 未在 40 秒内暴露页面');

  browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:' + debugPort, defaultViewport: null });
  let page = null;
  let seenUrls = [];
  for (let i = 0; i < 60; i++) {
    const pending = browser.targets().filter((t) => t.type() === 'page' && /index\.html/.test(t.url() || ''));
    if (pending.length) {
      try { page = await pending[0].page(); } catch (e) { page = null; }
      if (page && /index\.html/.test(page.url() || '')) break;
    }
    seenUrls = (await browser.pages().catch(() => [])).map((p) => p.url());
    await sleep(250);
  }
  check('连接到应用渲染页面', !!page, seenUrls.join(' | '));
  if (!page) throw new Error('找不到应用页面');

  await page.waitForFunction(() => !!document.getElementById('dfaiBall') && !!window.dfaeAI && !!window.dfaeDesktop, { timeout: 90000, polling: 200 });
  check('真实页面挂载悬浮球并暴露 dfaeAI 桥', true);
  const info = await page.evaluate(() => window.dfaeDesktop.getInfo());
  const norm = (p) => path.resolve(String(p)).toLowerCase();
  check('Electron 使用隔离的临时 userData（不触碰真实配置）', norm(info.userDataDir) === norm(USER_DATA), info.userDataDir);

  /* 等加载层退场，便于真实截图与点击 */
  let loadingGone = true;
  try { await page.waitForFunction(() => !document.getElementById('app-loading'), { timeout: 300000, polling: 250 }); }
  catch (e) { loadingGone = false; }
  check('首屏加载层已退场', loadingGone);
  await sleep(400);

  /* 真实 Electron 走正常启动路径(非 --smoke),首次启动会弹用户协议门禁;本脚本只验证
   * AI 助手,和协议无关 —— 按当前协议版本写入本机同意记录后重载,回到无门禁状态。
   * 用独立临时 userData,不会影响真实用户;版本号从协议数据模块读取,协议升级也不用改这里。 */
  let agreementVersion = '1.0';
  try {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'agreement-content.ts'), 'utf8');
    const m = /export const AGREEMENT_VERSION\s*=\s*'([^']+)'/.exec(src);
    if (m) agreementVersion = m[1];
  } catch (e) { /* 用默认版本兜底 */ }
  await page.evaluate((version) => {
    localStorage.setItem('dfae.agreement.v1', JSON.stringify({ version, acceptedAt: new Date().toISOString(), confirmed: true }));
  }, agreementVersion);
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => !!document.getElementById('dfaiBall') && !!window.dfaeAI, { timeout: 90000, polling: 200 });
  try { await page.waitForFunction(() => { const el = document.getElementById('app-loading'); return !el || el.classList.contains('is-hidden'); }, { timeout: 120000, polling: 250 }); } catch (e) { /* 继续走下面的真实点击 */ }
  await sleep(700);

  /* ---- 真实桥状态 + MCP 服务 ---- */
  const state0 = await page.evaluate(() => window.dfaeAI.getState());
  check('真实 dfaeAI.getState 返回 DeepSeek 默认配置与 MCP 在线', state0.ok === true && state0.config.baseUrl === 'https://api.deepseek.com' && state0.config.model === 'deepseek-flash' && state0.config.hasApiKey === false && state0.mcp.running === true && state0.mcp.toolCount === 7, JSON.stringify({ ok: state0.ok, config: state0.config, mcp: state0.mcp }));
  const endpoint = state0.mcp.endpoint;
  check('MCP 端点为本机回环 HTTP', /^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(endpoint || ''), endpoint);
  const health = await httpJson(endpoint.replace(/\/mcp$/, '/health'));
  check('真实 MCP /health 返回 7 个工具', health.status === 200 && health.json.toolCount === 7, JSON.stringify(health.json));
  const init = await mcpRpc(endpoint, '', 1, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'electron-e2e', version: '1.0.0' } });
  const sid = init.headers['mcp-session-id'];
  check('真实 MCP initialize 握手成功', init.status === 200 && init.json.result.protocolVersion === '2025-03-26' && !!sid, JSON.stringify(init.json.result && init.json.result.serverInfo));
  const tools = await mcpRpc(endpoint, sid, 2, 'tools/list', {});
  const names = (tools.json && tools.json.result && tools.json.result.tools || []).map((t) => t.name);
  check('真实 MCP tools/list 含 7 个工具', names.length === 7 && names.includes('search_image_assets') && names.includes('extract_audio_assets') && names.includes('search_app_help') && names.includes('perform_app_action'), names.join(','));
  const helpCall = await mcpRpc(endpoint, sid, 3, 'tools/call', { name: 'search_app_help', arguments: { query: '透明背景视频怎么导出', limit: 2 } });
  const helpData = helpCall.json && helpCall.json.result && helpCall.json.result.structuredContent;
  check('真实 MCP 帮助检索命中透明视频条目', !!helpData && helpData.items.length >= 1 && /透明视频|AVI/.test(helpData.items[0].title + helpData.items[0].content), helpData && helpData.items.map((i) => i.title).join(' / '));
  const statusCall = await mcpRpc(endpoint, sid, 4, 'tools/call', { name: 'get_extraction_status', arguments: {} });
  const statusData = statusCall.json.result.structuredContent;
  check('真实提取模块已加载（音频/图片）且临时目录尚未建索引', statusData.audio.available === true && statusData.images.available === true && statusData.audio.indexReady === false && statusData.images.indexReady === false, JSON.stringify(statusData));
  const audioSearch = await mcpRpc(endpoint, sid, 5, 'tools/call', { name: 'search_audio_assets', arguments: { query: 'skill' } });
  const audioData = audioSearch.json.result.structuredContent;
  check('音频未建索引时返回 indexReady:false 与建立索引提示', audioData.ok === false && audioData.indexReady === false && /建立索引/.test(audioData.hint || ''), JSON.stringify(audioData));
  const imageSearch = await mcpRpc(endpoint, sid, 6, 'tools/call', { name: 'search_image_assets', arguments: { query: 'icon' } });
  const imageData = imageSearch.json.result.structuredContent;
  check('图片未建索引时返回 indexReady:false 与建立索引提示', imageData.ok === false && imageData.indexReady === false && /建立索引/.test(imageData.hint || ''), JSON.stringify(imageData));
  const extractAudio = await mcpRpc(endpoint, sid, 7, 'tools/call', { name: 'extract_audio_assets', arguments: { ids: ['not-exist'] } });
  const extractData = extractAudio.json.result.structuredContent;
  check('无索引时导出工具安全失败且不写文件', extractData.ok === false && (extractData.saved || 0) === 0 && !!extractData.error, JSON.stringify(extractData));

  /* ---- 真实页面：打开悬浮球，从设置表单保存 API 配置 ---- */
  await page.click('#dfaiBall');
  await page.waitForFunction(() => !document.getElementById('dfaiPanel').hidden, { timeout: 5000 });
  await sleep(350);
  const opened0 = await page.evaluate(() => ({
    subtitle: document.getElementById('dfaiSubtitle').textContent,
    online: document.getElementById('dfaiBall').querySelector('.dfai-ball-dot').dataset.online,
    noticeHidden: document.querySelector('.dfai-api-notice').hidden,
    panel: document.getElementById('dfaiPanel').getBoundingClientRect().toJSON(),
    viewport: { w: innerWidth, h: innerHeight },
  }));
  check('真实页面初始面板显示 MCP 在线与未配置提示', /MCP 在线 · 7 个工具/.test(opened0.subtitle) && opened0.online === 'true' && opened0.noticeHidden === false && opened0.subtitle.includes('未配置 API Key'), JSON.stringify(opened0));
  check('真实窗口里面板完整位于视口内', opened0.panel.left >= 0 && opened0.panel.top >= 0 && opened0.panel.right <= opened0.viewport.w && opened0.panel.bottom <= opened0.viewport.h, JSON.stringify(opened0));
  await page.click('button[aria-label="设置"]');
  await page.waitForFunction(() => !document.querySelector('.dfai-settings-view').hidden, { timeout: 5000 });
  const formDefaults = await page.evaluate(() => ({ url: document.getElementById('dfaiApiUrl').value, model: document.getElementById('dfaiApiModel').value }));
  check('真实设置表单默认显示 DeepSeek 地址与模型', formDefaults.url === 'https://api.deepseek.com' && formDefaults.model === 'deepseek-flash', JSON.stringify(formDefaults));
  await page.evaluate(({ base, key }) => {
    const set = (id, value) => { const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); };
    set('dfaiApiUrl', base); set('dfaiApiKey', key);
  }, { base: llmBase, key: 'sk-electron-e2e-abcd' });
  await page.click('#dfaiFetchModels');
  await page.waitForFunction(() => !document.getElementById('dfaiModelSelect').hidden && document.querySelectorAll('#dfaiModelSelect option').length === 4, { timeout: 15000, polling: 100 });
  await page.select('#dfaiModelSelect', 'deepseek-v4-pro');
  await page.waitForFunction(() => document.getElementById('dfaiApiModel').value === 'deepseek-v4-pro', { timeout: 5000, polling: 100 });
  const picked = await page.evaluate(() => ({ model: document.getElementById('dfaiApiModel').value, status: document.getElementById('dfaiModelStatus').textContent, options: Array.from(document.querySelectorAll('#dfaiModelSelect option')).map((o) => o.textContent) }));
  check('真实界面拉取模型列表并选择后回填模型输入框', picked.model === 'deepseek-v4-pro' && /已选择 deepseek-v4-pro/.test(picked.status) && picked.options.length === 4 && picked.options.some((t) => t.includes('DeepSeek-V4-Pro')), JSON.stringify(picked));
  const getAfterUiFetch = llmGets[llmGets.length - 1];
  check('真实 IPC listModels 通过 /models 拉取并使用输入的 Key', getAfterUiFetch && getAfterUiFetch.path === '/v1/models' && getAfterUiFetch.headers.authorization === 'Bearer sk-electron-e2e-abcd', JSON.stringify(getAfterUiFetch && { path: getAfterUiFetch.path, auth: getAfterUiFetch.headers.authorization }));
  await page.evaluate(() => document.querySelectorAll('.dfai-form')[0].querySelector('button[type="submit"]').click());
  await page.waitForFunction(() => /已保存/.test((document.querySelectorAll('.dfai-form-status')[0] || {}).textContent || ''), { timeout: 15000, polling: 100 });
  const saved = await page.evaluate(() => window.dfaeAI.getState());
  check('通过真实设置表单保存所选模型、地址与脱敏 Key', saved.ok === true && saved.config.hasApiKey === true && saved.config.apiKeyHint === 'abcd' && saved.config.baseUrl === llmBase && saved.config.model === 'deepseek-v4-pro' && !JSON.stringify(saved).includes('sk-electron-e2e-abcd'), JSON.stringify(saved.config));
  const listAfterSave = await page.evaluate(() => window.dfaeAI.listModels());
  check('真实 IPC listModels 不传参数时使用已保存地址与 Key', listAfterSave.ok === true && listAfterSave.models.length === 3 && listAfterSave.endpoint === llmBase + '/models' && llmGets[llmGets.length - 1].headers.authorization === 'Bearer sk-electron-e2e-abcd', JSON.stringify(listAfterSave));
  check('仅改 API 配置后 MCP 仍在原端点运行', saved.mcp.running === true && saved.mcp.endpoint === endpoint, saved.mcp.endpoint);
  const configFile = path.join(USER_DATA, 'ai-assistant.json');
  check('配置落盘在隔离用户目录且包含密钥', fs.existsSync(configFile) && fs.readFileSync(configFile, 'utf8').includes('sk-electron-e2e-abcd'), configFile);
  await page.click('.dfai-back-btn');
  await sleep(200);
  const afterSave = await page.evaluate(() => ({
    subtitle: document.getElementById('dfaiSubtitle').textContent,
    noticeHidden: document.querySelector('.dfai-api-notice').hidden,
    online: document.getElementById('dfaiBall').querySelector('.dfai-ball-dot').dataset.online,
  }));
  check('保存后返回对话：提示条隐藏，头部仍显示 MCP 在线', afterSave.noticeHidden === true && afterSave.online === 'true' && /MCP 在线 · 7 个工具/.test(afterSave.subtitle) && !afterSave.subtitle.includes('未配置'), JSON.stringify(afterSave));

  /* ---- 真实 IPC 对话 + 工具循环 ---- */
  const chat = await page.evaluate(() => window.dfaeAI.chat({
    requestId: 'electron-ipc-chat',
    messages: [{ role: 'user', content: '透明背景视频怎么导出？' }],
    context: { page: 'home' },
  }));
  check('真实 IPC 对话完成工具循环', chat.ok === true && /透明 AVI/.test(chat.content || '') && chat.toolCalls && chat.toolCalls.length === 1 && chat.toolCalls[0].name === 'search_app_help' && chat.toolCalls[0].ok === true, JSON.stringify({ ok: chat.ok, content: chat.content, toolCalls: chat.toolCalls, error: chat.error }));
  check('假模型收到 OpenAI 格式请求（tools / Bearer / 所选模型名）', llmLog.length === 2 && llmLog[0].body.model === 'deepseek-v4-pro' && llmLog[0].body.tools.length === 7 && llmLog[0].headers.authorization === 'Bearer sk-electron-e2e-abcd' && llmLog[1].body.messages.some((m) => m.role === 'tool' && m.name === 'search_app_help'), 'llm calls=' + llmLog.length);

  /* ---- 真实渲染页面：从输入框发送，走完整链路 ---- */
  await page.type('.dfai-composer-input', '再讲一遍透明背景视频怎么导出');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !!document.querySelector('.dfai-msg--assistant .dfai-md') && /透明 AVI/.test(document.querySelector('.dfai-msg--assistant .dfai-md').textContent || ''), { timeout: 30000, polling: 100 });
  const uiDone = await page.evaluate(() => ({
    trace: Array.from(document.querySelectorAll('.dfai-trace-item')).map((n) => ({ state: n.dataset.state, text: n.textContent.replace(/\s+/g, ' ').trim() })),
    md: document.querySelector('.dfai-msg--assistant .dfai-md')?.textContent || '',
    user: document.querySelector('.dfai-bubble--user')?.textContent || '',
    sendDisabled: document.querySelector('.dfai-send').disabled,
    stopHidden: document.querySelector('.dfai-stop').hidden,
  }));
  check('真实悬浮球：发送、工具轨迹与最终回答全部呈现', uiDone.user === '再讲一遍透明背景视频怎么导出' && uiDone.trace.length === 1 && uiDone.trace[0].state === 'ok' && uiDone.trace[0].text.includes('查询软件帮助') && /透明 AVI/.test(uiDone.md) && uiDone.sendDisabled === true && uiDone.stopHidden === true, JSON.stringify(uiDone).slice(0, 500));

  /* ---- 真实链路：AI 调用 perform_app_action 操作软件界面 ---- */
  const chatLight = await page.evaluate(() => window.dfaeAI.chat({
    requestId: 'electron-ipc-action-light',
    messages: [{ role: 'user', content: '请执行切换应用主题(light)' }],
    context: { page: 'home' },
  }));
  const afterLight = await page.evaluate(() => ({ theme: document.documentElement.getAttribute('data-theme') }));
  check('真实 IPC 调用 perform_app_action 切换浅色主题并等 ACK', chatLight.ok === true && Array.isArray(chatLight.toolCalls) && chatLight.toolCalls.some((t) => t.name === 'perform_app_action' && t.ok === true && /浅色主题/.test(t.summary || '')) && afterLight.theme === 'light', JSON.stringify({ ok: chatLight.ok, toolCalls: chatLight.toolCalls, theme: afterLight.theme }));
  const chatDark = await page.evaluate(() => window.dfaeAI.chat({
    requestId: 'electron-ipc-action-dark',
    messages: [{ role: 'user', content: '请执行切换应用主题(dark)' }],
    context: { page: 'home' },
  }));
  const afterDark = await page.evaluate(() => ({ theme: document.documentElement.getAttribute('data-theme') }));
  check('真实 IPC 调用 perform_app_action 恢复深色主题', chatDark.ok === true && Array.isArray(chatDark.toolCalls) && chatDark.toolCalls.some((t) => t.name === 'perform_app_action' && t.ok === true && /深色主题/.test(t.summary || '')) && afterDark.theme === 'dark', JSON.stringify({ ok: chatDark.ok, theme: afterDark.theme }));
  /* ---- 真实链路：对话内超链接可点击并跳转 ---- */
  const callChat = (rid, content) => page.evaluate(({ rid, content }) => window.dfaeAI.chat({
    requestId: rid, messages: [{ role: 'user', content }], context: { page: document.documentElement.dataset.page || 'home' },
  }), { rid, content });
  if (await page.evaluate(() => document.getElementById('dfaiPanel').hidden)) {
    await page.click('#dfaiBall');
    await page.waitForFunction(() => !document.getElementById('dfaiPanel').hidden, { timeout: 5000 });
  }
  await page.type('.dfai-composer-input', '页面链接实测');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => {
    const md = Array.from(document.querySelectorAll('.dfai-msg--assistant .dfai-md')).find((n) => /设置页/.test(n.textContent || ''));
    return !!md && md.querySelectorAll('a.dfai-link').length === 2;
  }, { timeout: 30000, polling: 100 });
  const realLinks = await page.evaluate(() => {
    const md = Array.from(document.querySelectorAll('.dfai-msg--assistant .dfai-md')).find((n) => /设置页/.test(n.textContent || ''));
    return Array.from(md.querySelectorAll('a.dfai-link')).map((a) => ({ href: a.getAttribute('href'), text: a.textContent }));
  });
  check('真实对话把 dfae:// 链接渲染成可点锚点（含裸链接尾部标点处理）', realLinks.length === 2 && realLinks[0].href === 'dfae://page/settings' && realLinks[0].text === '设置页' && realLinks[1].href === 'dfae://page/logs' && realLinks[1].text === 'dfae://page/logs', JSON.stringify(realLinks));
  await page.click('.dfai-msg--assistant .dfai-md a[href="dfae://page/settings"]');
  await page.waitForFunction(() => document.documentElement.dataset.page === 'settings', { timeout: 10000, polling: 100 });
  const realNav1 = await page.evaluate(() => ({ page: document.documentElement.dataset.page, panelHidden: document.getElementById('dfaiPanel').hidden, toast: (document.querySelector('.dfai-link-toast') || {}).textContent || '', toastHidden: (document.querySelector('.dfai-link-toast') || {}).hidden }));
  check('真实点击对话里的内部链接跳到设置页且悬浮球面板保持展开', realNav1.page === 'settings' && realNav1.panelHidden === false && realNav1.toast === '已跳转：设置页' && realNav1.toastHidden === false, JSON.stringify(realNav1));
  await page.type('.dfai-composer-input', '页面链接实测');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('.dfai-msg--assistant .dfai-md a[href="dfae://page/logs"]').length === 2, { timeout: 30000, polling: 100 });
  await page.click('.dfai-msg--assistant .dfai-md a[href="dfae://page/logs"]');
  await page.waitForFunction(() => document.documentElement.dataset.page === 'logs', { timeout: 10000, polling: 100 });
  const realNav2 = await page.evaluate(() => ({ page: document.documentElement.dataset.page, panelHidden: document.getElementById('dfaiPanel').hidden, toast: (document.querySelector('.dfai-link-toast') || {}).textContent || '' }));
  check('真实点击裸内部链接跳到日志页且面板保持展开', realNav2.page === 'logs' && realNav2.panelHidden === false && realNav2.toast === '已跳转：dfae://page/logs', JSON.stringify(realNav2));

  /* ---- 真实链路：perform_app_action 各动作 ---- */
  const navImg = await callChat('electron-ipc-act-nav', '实测：打开图片编辑器');
  const afterNavImg = await page.evaluate(() => ({ page: document.documentElement.dataset.page }));
  check('perform_app_action navigate 打开图片编辑器', navImg.ok === true && Array.isArray(navImg.toolCalls) && navImg.toolCalls[0].name === 'perform_app_action' && navImg.toolCalls[0].ok === true && /已打开图片编辑器/.test(navImg.toolCalls[0].summary || '') && afterNavImg.page === 'image', JSON.stringify({ tc: navImg.toolCalls, page: afterNavImg.page }));

  const listAnim = await callChat('electron-ipc-act-list', '实测：列出动画');
  let listToolResult = null;
  for (let i = llmLog.length - 1; i >= 0 && !listToolResult; i--) {
    const ms = llmLog[i].body.messages || [];
    const tm = ms.find((m) => m.role === 'tool' && /list_animations/.test(String(m.content || '')));
    if (tm) { try { listToolResult = JSON.parse(tm.content); } catch (e) { listToolResult = null; } }
  }
  check('perform_app_action list_animations 返回 10 套动画与当前激活标记', listAnim.ok === true && listAnim.toolCalls && listAnim.toolCalls[0].ok === true && /共 10 套动画/.test(listAnim.toolCalls[0].summary || '') && !!listToolResult && listToolResult.ok === true && Array.isArray(listToolResult.animations) && listToolResult.animations.length === 10 && listToolResult.animations.some((a) => a.key === 'evacpoint' && a.label === '撤离点开启动画') && listToolResult.animations.some((a) => a.active === true), JSON.stringify({ tc: listAnim.toolCalls, tool: listToolResult && listToolResult.animations && listToolResult.animations.slice(0, 2) }));

  const swAnim = await callChat('electron-ipc-act-switch', '实测：切换到撤离点动画');
  try { await page.waitForFunction(() => document.getElementById('selAnim').value === 'evacpoint', { timeout: 30000, polling: 100 }); } catch (e) {}
  const afterSwitch = await page.evaluate(() => ({ page: document.documentElement.dataset.page, key: document.getElementById('selAnim').value }));
  check('perform_app_action switch_animation 切换到指定动画并落到编辑器', swAnim.ok === true && swAnim.toolCalls[0].ok === true && /已切换到「撤离点开启动画」/.test(swAnim.toolCalls[0].summary || '') && afterSwitch.page === 'editor' && afterSwitch.key === 'evacpoint', JSON.stringify({ tc: swAnim.toolCalls, after: afterSwitch }));

  const swBad = await callChat('electron-ipc-act-switch-bad', '实测：切换不存在动画');
  check('switch_animation 遇到未知 key 返回失败并提示先用 list_animations', swBad.ok === true && swBad.toolCalls[0].ok === false && /list_animations/.test(swBad.toolCalls[0].summary || ''), JSON.stringify(swBad.toolCalls));

  const playOn = await callChat('electron-ipc-act-play', '实测：播放动画');
  const stateOn = await page.evaluate(() => ({ pressed: document.getElementById('btnPlay').getAttribute('aria-pressed'), page: document.documentElement.dataset.page }));
  const playOff = await callChat('electron-ipc-act-pause', '实测：暂停动画');
  const stateOff = await page.evaluate(() => ({ pressed: document.getElementById('btnPlay').getAttribute('aria-pressed'), page: document.documentElement.dataset.page }));
  check('perform_app_action play_pause 播放与暂停真实生效', playOn.toolCalls[0].ok === true && stateOn.pressed === 'true' && playOff.toolCalls[0].ok === true && stateOff.pressed === 'false' && stateOn.page === 'editor', JSON.stringify({ on: stateOn, off: stateOff, tc: [playOn.toolCalls[0], playOff.toolCalls[0]] }));

  const prevAudio = await callChat('electron-ipc-act-audio', '实测：预览音频');
  const afterAudio = await page.evaluate(() => ({ page: document.documentElement.dataset.page }));
  check('perform_app_action preview_audio 打开音频提取页并等待真实结果（无索引时明确失败）', prevAudio.ok === true && prevAudio.toolCalls[0].name === 'perform_app_action' && prevAudio.toolCalls[0].ok === false && /索引/.test(prevAudio.toolCalls[0].summary || '') && afterAudio.page === 'audio', JSON.stringify({ tc: prevAudio.toolCalls, page: afterAudio.page }));

  const prevImg = await callChat('electron-ipc-act-image', '实测：预览图片');
  const afterImg = await page.evaluate(() => ({ page: document.documentElement.dataset.page }));
  check('perform_app_action preview_image 打开图片提取页并等待真实结果（无索引时明确失败）', prevImg.ok === true && prevImg.toolCalls[0].ok === false && /索引/.test(prevImg.toolCalls[0].summary || '') && afterImg.page === 'icons', JSON.stringify({ tc: prevImg.toolCalls, page: afterImg.page }));

  await page.screenshot({ path: path.join(SHOTS, 'electron-real-chat.png') });
  check('真实 Electron 截图已写入', fs.existsSync(path.join(SHOTS, 'electron-real-chat.png')));

} catch (err) {
  check('Electron 联调脚本未抛异常', false, err && err.stack ? err.stack : String(err));
} finally {
  try { if (browser) await browser.disconnect(); } catch (e) {}
  try { if (electronChild && electronChild.pid) killTree(electronChild.pid); } catch (e) {}
  try { if (llmServer) { llmServer.closeAllConnections && llmServer.closeAllConnections(); await new Promise((r) => llmServer.close(r)); } } catch (e) {}
  await sleep(500);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {}
}

console.log(checks.join('\n'));
console.log('\n' + (failures ? 'FAILED ' + failures + ' 项' : '全部通过：' + checks.length + ' 项'));
if (failures) process.exitCode = 1;
