/* 常驻：AI 素材助手悬浮球界面回归（先 npm run build）。
 * 自带静态服务吃 dist/，在浏览器里用 evaluateOnNewDocument 注入模拟的 window.dfaeAI：
 * 覆盖悬浮球开合 / 空态建议 / 发送与工具轨迹 / 安全 Markdown / 失败重试 / 停止生成 /
 * API 与 MCP 设置保存 / 重启 / 复制配置 / Esc 焦点归还 / 窄窗不溢出 / 深色浅色截图。
 * 用法：node tools/verify-ai-assistant.mjs [--url http://127.0.0.1:5173/]
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const CHROME = process.env.CHROME_PATH || [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  (process.env.LOCALAPPDATA || '') + '\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => p && fs.existsSync(p));
if (!CHROME) { console.error('NO_BROWSER'); process.exit(2); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
let failures = 0;
function check(name, cond, extra = '') {
  if (!cond) failures++;
  checks.push((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  -> ' + extra : ''));
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.psd': 'application/octet-stream',
};
const ROOT = path.resolve(import.meta.dirname, '..', 'dist');
if (!fs.existsSync(path.join(ROOT, 'index.html'))) { console.error('先执行 npm run build'); process.exit(2); }
function startServer() {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '') || 'index.html';
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const server = arg('url') ? null : await startServer();
const ORIGIN = (arg('url') || ('http://127.0.0.1:' + server.address().port + '/')).replace(/\/+$/, '') + '/';
const SHOTS = path.resolve(import.meta.dirname, '..', 'release', 'ai-assistant');
fs.mkdirSync(SHOTS, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  protocolTimeout: 900000,
  args: ['--no-sandbox', '--disable-gpu'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });

/* 模拟主进程桥：行为与 electron/preload.cjs 的 window.dfaeAI 契约一致。 */
await page.evaluateOnNewDocument(() => {
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const mock = {
    state: {
      ok: true, available: true,
      config: {
        baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', hasApiKey: false, apiKeyHint: '', temperature: 0.3,
        maxToolRounds: 10,
        mcp: { enabled: true, port: 38175, hasToken: false, tokenHint: '' },
      },
      mcp: {
        running: true, enabled: true, port: 38175, configuredPort: 38175, host: '127.0.0.1',
        endpoint: 'http://127.0.0.1:38175/mcp', clients: 0, lastError: '', startedAt: Date.now(), toolCount: 7,
      },
    },
    calls: { save: [], chat: [], cancel: [], restart: 0, listModels: [] },
    progressSubs: [], statusSubs: [], chatMode: 'ok', modelsMode: 'ok',
    emitProgress(p) { for (const fn of this.progressSubs.slice()) { try { fn(clone(p)); } catch (e) {} } },
  };
  window.__aiMock = mock;
  window.__copiedTexts = [];
  try {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text) => { window.__copiedTexts.push(String(text)); } },
    });
  } catch (e) {}
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));
  window.dfaeAI = {
    isDesktop: true,
    async getState() { await delay(15); return clone(mock.state); },
    async listModels(opts) {
      mock.calls.listModels.push(clone(opts || {}));
      await delay(35);
      if (mock.modelsMode === 'fail') return { ok: false, error: '模拟：模型列表拉取失败' };
      return {
        ok: true,
        endpoint: 'https://api.deepseek.com/models',
        models: [
          { id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash' },
          { id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro' },
          { id: 'deepseek-reasoner' },
        ],
      };
    },
    async saveConfig(patch) {
      mock.calls.save.push(clone(patch));
      await delay(25);
      const cfg = mock.state.config;
      if (typeof patch.baseUrl === 'string') cfg.baseUrl = patch.baseUrl;
      if (typeof patch.model === 'string') cfg.model = patch.model;
      if (typeof patch.maxToolRounds === 'number') cfg.maxToolRounds = patch.maxToolRounds;
      if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) { cfg.hasApiKey = true; cfg.apiKeyHint = patch.apiKey.trim().slice(-4); }
      if (patch.clearApiKey) { cfg.hasApiKey = false; cfg.apiKeyHint = ''; }
      if (patch.mcp) {
        const m = patch.mcp;
        if ('enabled' in m) cfg.mcp.enabled = !!m.enabled;
        if ('port' in m) { cfg.mcp.port = Number(m.port); mock.state.mcp.port = Number(m.port); mock.state.mcp.configuredPort = Number(m.port); }
        if (typeof m.token === 'string' && m.token.trim()) { cfg.mcp.hasToken = true; cfg.mcp.tokenHint = m.token.trim().slice(-4); }
        if (m.clearToken) { cfg.mcp.hasToken = false; cfg.mcp.tokenHint = ''; }
      }
      return { ok: true, state: clone(mock.state) };
    },
    async restartMcp() {
      mock.calls.restart += 1;
      await delay(25);
      const cfg = mock.state.config.mcp;
      const m = mock.state.mcp;
      m.enabled = !!cfg.enabled; m.running = !!cfg.enabled; m.port = cfg.port; m.configuredPort = cfg.port;
      m.endpoint = m.running ? 'http://127.0.0.1:' + cfg.port + '/mcp' : '';
      m.startedAt = Date.now(); m.lastError = ''; m.toolCount = 6;
      return { ok: true, state: clone(mock.state) };
    },
    async chat(payload) {
      mock.calls.chat.push(clone(payload));
      const rid = payload.requestId;
      mock.emitProgress({ requestId: rid, phase: 'thinking' });
      await delay(60);
      if (mock.chatMode === 'fail') { await delay(80); return { ok: false, requestId: rid, error: '模拟失败：请检查网络。' }; }
      mock.emitProgress({ requestId: rid, phase: 'tool', name: 'search_audio_assets', label: '搜索音频素材', ok: true, summary: '找到 3 条' });
      await delay(70);
      if (mock.chatMode === 'slow') {
        await delay(6000);
        return { ok: false, requestId: rid, cancelled: true, error: '已停止生成' };
      }
      const lastUser = Array.isArray(payload.messages) ? payload.messages[payload.messages.length - 1] : null;
      if (lastUser && typeof lastUser.content === 'string' && lastUser.content.includes('内部链接')) {
        mock.emitProgress({ requestId: rid, phase: 'answering' });
        await delay(40);
        return {
          ok: true, requestId: rid, toolCalls: [],
          content: '可以：[打开图片编辑器](dfae://page/image) 或 [打开设置](dfae://page/settings)。\n\n[坏链接](javascript:alert(1)) <b>不是链接</b>',
        };
      }
      if (lastUser && typeof lastUser.content === 'string' && lastUser.content.includes('超链接综合')) {
        mock.emitProgress({ requestId: rid, phase: 'answering' });
        await delay(40);
        return {
          ok: true, requestId: rid, toolCalls: [],
          content: [
            '综合链接：',
            '- [打开日志]（dfae://page/logs）',
            '- 直接访问 dfae://page/downloads。',
            '- 带标点的链接 [打开设置](dfae://page/settings)，以及 **dfae://page/settings**。',
            '- 外链 [示例站点](https://example.com/docs?a=1&b=2) 和裸链接 https://example.org/x。',
            '- 死链 [不存在](dfae://page/nope) 与 `dfae://page/settings` 代码。',
          ].join('\n'),
        };
      }
      mock.emitProgress({ requestId: rid, phase: 'tool', name: 'extract_audio_assets', label: '导出音频素材', ok: true, summary: '已导出 1 个，失败 0 个' });
      mock.emitProgress({ requestId: rid, phase: 'answering' });
      await delay(140);
      return {
        ok: true, requestId: rid,
        content: '找到 3 条技能音效，已导出 **1 个 WAV** 到 `Downloads/DFAE-Audio`。\n\n<img src=x onerror="window.__xss=1">',
        toolCalls: [
          { name: 'search_audio_assets', label: '搜索音频素材', ok: true, summary: '找到 3 条' },
          { name: 'extract_audio_assets', label: '导出音频素材', ok: true, summary: '已导出 1 个，失败 0 个' },
        ],
      };
    },
    async cancel(requestId) { mock.calls.cancel.push(requestId); return { ok: true }; },
    onProgress(cb) { mock.progressSubs.push(cb); return () => {}; },
    onMcpStatus(cb) { mock.statusSubs.push(cb); return () => {}; },
  };
});

const wait = async (fn, label, timeout = 15000) => {
  try { await page.waitForFunction(fn, { timeout, polling: 100 }); return true; }
  catch (e) { check(label, false, '等待超时'); return false; }
};
const setVal = async (selector, value) => {
  await page.evaluate((sel, val) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error('找不到 ' + sel);
    el.value = val;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, selector, value);
};
const clickByText = async (selector, text) => {
  return page.evaluate((sel, wanted) => {
    const nodes = Array.from(document.querySelectorAll(sel));
    const hit = nodes.find((n) => (n.textContent || '').replace(/\s+/g, ' ').includes(wanted));
    if (!hit) return false;
    hit.click();
    return true;
  }, selector, text);
};

try {
  await page.goto(ORIGIN + 'index.html?view=home', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await wait(() => !!document.getElementById('dfaiBall'), '悬浮球挂载', 60000);
  await page.waitForFunction(() => !document.getElementById('app-loading'), { timeout: 300000, polling: 200 });
  await sleep(500);

  const initial = await page.evaluate(() => {
    const ball = document.getElementById('dfaiBall');
    const panel = document.getElementById('dfaiPanel');
    const bar = document.getElementById('statusbar');
    const br = ball.getBoundingClientRect();
    const sr = bar ? bar.getBoundingClientRect() : null;
    const cs = getComputedStyle(ball);
    return {
      ball: !!ball, panelHidden: panel.hidden, expanded: ball.getAttribute('aria-expanded'),
      online: ball.querySelector('.dfai-ball-dot').dataset.online,
      title: ball.title, label: ball.getAttribute('aria-label'),
      bottom: br.bottom, rightGap: innerWidth - br.right, barTop: sr ? sr.top : innerHeight,
      vh: innerHeight,
      z: cs.zIndex, bg: cs.backgroundColor, color: cs.color,
    };
  });
  check('悬浮球挂载且初始收起', initial.ball && initial.panelHidden && initial.expanded === 'false', JSON.stringify(initial));
  check('悬浮球显示 MCP 在线小圆点', initial.online === 'true', initial.online);
  check('悬浮球避开状态栏且靠右下', initial.bottom <= initial.barTop && initial.rightGap <= 24 && initial.rightGap >= 8, 'bottom=' + initial.bottom.toFixed(1) + ' barTop=' + initial.barTop + ' rightGap=' + initial.rightGap.toFixed(1));
  check('悬浮球默认位置比旧版更靠上', initial.vh - initial.bottom >= 60, 'vh=' + initial.vh + ' bottom=' + initial.bottom.toFixed(1));
  check('悬浮球层级低于导出浮层 9000', Number(initial.z) < 9000 && Number(initial.z) > 100, initial.z);

  await page.click('#dfaiBall');
  await wait(() => !document.getElementById('dfaiPanel').hidden, '面板打开');
  await sleep(250);
  const opened = await page.evaluate(() => {
    const panel = document.getElementById('dfaiPanel');
    const active = document.activeElement;
    return {
      expanded: document.getElementById('dfaiBall').getAttribute('aria-expanded'),
      subtitle: document.getElementById('dfaiSubtitle').textContent,
      title: document.getElementById('dfaiTitle').textContent,
      noticeHidden: document.querySelector('.dfai-api-notice').hidden,
      guide: document.querySelector('.dfai-empty-guide').textContent,
      suggestions: Array.from(document.querySelectorAll('.dfai-suggestion')).map((b) => b.textContent.trim()),
      sendDisabled: document.querySelector('.dfai-send').disabled,
      inputFocused: !!active && active.classList.contains('dfai-composer-input'),
      rect: panel.getBoundingClientRect().toJSON(),
      viewport: { w: innerWidth, h: innerHeight },
    };
  });
  check('点击悬浮球打开面板并更新 aria-expanded', opened.expanded === 'true' && opened.title === '素材助手', opened.title);
  check('头部显示 MCP 在线与工具数', /MCP 在线 · 7 个工具/.test(opened.subtitle), opened.subtitle);
  check('未配置 API Key 时显示提示条', opened.noticeHidden === false, String(opened.noticeHidden));
  check('空态引导与 4 条建议', opened.guide === '找音频、找图片，或问问软件怎么用。' && opened.suggestions.length === 4, opened.suggestions.join(' | '));
  check('打开后输入框聚焦、空内容时发送禁用', opened.inputFocused && opened.sendDisabled === true, 'focus=' + opened.inputFocused + ' disabled=' + opened.sendDisabled);
  check('面板在视口内且不溢出', opened.rect.left >= 0 && opened.rect.top >= 0 && opened.rect.right <= opened.viewport.w && opened.rect.bottom <= opened.viewport.h, JSON.stringify(opened.rect));
  await page.screenshot({ path: path.join(SHOTS, 'chat-empty-dark.png') });

  /* 发送消息 + 工具进度 + 安全 Markdown */
  await page.type('.dfai-composer-input', '帮我找一段技能音效并导出');
  await page.keyboard.press('Enter');
  await wait(() => document.querySelectorAll('.dfai-msg--user').length === 1 && !!document.querySelector('.dfai-pending'), '发送后出现用户气泡与等待态');
  const during = await page.evaluate(() => ({
    user: document.querySelector('.dfai-bubble--user')?.textContent,
    stopHidden: document.querySelector('.dfai-stop').hidden,
    busy: document.querySelector('.dfai-composer-input').getAttribute('aria-busy'),
    pending: document.querySelector('.dfai-pending-text')?.textContent,
  }));
  check('发送后显示用户消息、等待态与停止按钮', during.user === '帮我找一段技能音效并导出' && during.stopHidden === false && during.busy === 'true', JSON.stringify(during));
  await wait(() => document.querySelectorAll('.dfai-msg--assistant .dfai-trace-item').length === 2 && !!document.querySelector('.dfai-msg--assistant .dfai-md strong'), '收到工具轨迹与回答', 20000);
  await sleep(150);
  const answered = await page.evaluate(() => {
    const md = document.querySelector('.dfai-msg--assistant .dfai-md');
    const traces = Array.from(document.querySelectorAll('.dfai-trace-item')).map((n) => ({ state: n.dataset.state, text: n.textContent.replace(/\s+/g, ' ').trim() }));
    const input = document.querySelector('.dfai-composer-input');
    return {
      mdHtml: md ? md.innerHTML : '', mdText: md ? md.textContent : '',
      strong: md ? md.querySelector('strong')?.textContent : '',
      code: md ? md.querySelector('code')?.textContent : '',
      imgCount: md ? md.querySelectorAll('img').length : -1,
      xss: window.__xss === 1,
      traces, inputValue: input.value, stopHidden: document.querySelector('.dfai-stop').hidden,
      sendDisabled: document.querySelector('.dfai-send').disabled,
      chatCalls: window.__aiMock.calls.chat.length,
      lastPayload: window.__aiMock.calls.chat[0],
    };
  });
  check('助手正文安全渲染 Markdown（粗体 / 行内代码 / 转义 HTML）', answered.strong === '1 个 WAV' && answered.code === 'Downloads/DFAE-Audio' && answered.imgCount === 0 && answered.xss === false && answered.mdText.includes('<img src=x'), answered.mdHtml.slice(0, 200));
  check('工具调用轨迹两行且均为成功态', answered.traces.length === 2 && answered.traces.every((t) => t.state === 'ok') && answered.traces[1].text.includes('已导出 1 个'), JSON.stringify(answered.traces));
  check('完成后清空输入、隐藏停止按钮并恢复发送禁用', answered.inputValue === '' && answered.stopHidden === true && answered.sendDisabled === true, JSON.stringify({ input: answered.inputValue, stop: answered.stopHidden, send: answered.sendDisabled }));
  check('对话请求带上 requestId、历史消息与界面上下文', answered.chatCalls === 1 && /^dfai-/.test(answered.lastPayload.requestId) && answered.lastPayload.messages.length === 1 && answered.lastPayload.messages[0].content === '帮我找一段技能音效并导出' && typeof answered.lastPayload.context === 'object', JSON.stringify(answered.lastPayload).slice(0, 300));
  await page.screenshot({ path: path.join(SHOTS, 'chat-result-dark.png') });

  /* 失败与重试 */
  await page.evaluate(() => { window.__aiMock.chatMode = 'fail'; });
  await page.type('.dfai-composer-input', '再试一条会失败的');
  await page.keyboard.press('Enter');
  await wait(() => !!document.querySelector('.dfai-error-box .dfai-retry-btn'), '失败后出现重试按钮');
  const failed = await page.evaluate(() => ({
    text: document.querySelector('.dfai-error-text')?.textContent,
    retry: document.querySelector('.dfai-retry-btn')?.textContent.trim(),
    userMsgs: document.querySelectorAll('.dfai-msg--user').length,
  }));
  check('请求失败显示错误原因和重试按钮', /模拟失败/.test(failed.text || '') && failed.retry === '重试' && failed.userMsgs === 2, JSON.stringify(failed));
  await page.evaluate(() => { window.__aiMock.chatMode = 'ok'; });
  await page.click('.dfai-retry-btn');
  await wait(() => !document.querySelector('.dfai-error-box') && document.querySelectorAll('.dfai-msg--assistant .dfai-md').length === 2, '重试成功');
  const retried = await page.evaluate(() => ({ userMsgs: document.querySelectorAll('.dfai-msg--user').length, lastCall: window.__aiMock.calls.chat[window.__aiMock.calls.chat.length - 1] }));
  check('重试复用上一条用户消息且不重复追加气泡', retried.userMsgs === 2 && retried.lastCall.messages[retried.lastCall.messages.length - 1].content === '再试一条会失败的', JSON.stringify(retried).slice(0, 260));

  /* 新建对话 + 停止生成 */
  await page.click('button[aria-label="新建对话"]');
  await wait(() => document.querySelectorAll('.dfai-msg').length === 0 && !document.querySelector('.dfai-empty').hidden, '新建对话清空消息');
  check('新建对话回到空态', await page.evaluate(() => document.querySelectorAll('.dfai-msg').length === 0 && !document.querySelector('.dfai-empty').hidden));
  await page.evaluate(() => { window.__aiMock.chatMode = 'slow'; });
  await page.type('.dfai-composer-input', '慢慢来，我要中途停止');
  await page.keyboard.press('Enter');
  await wait(() => !document.querySelector('.dfai-stop').hidden, '慢请求时出现停止按钮');
  await page.click('.dfai-stop');
  await wait(() => !!document.querySelector('.dfai-error-box--stopped'), '停止后显示已停止状态');
  const stopped = await page.evaluate(() => ({
    text: document.querySelector('.dfai-error-text')?.textContent,
    cancelled: window.__aiMock.calls.cancel.length,
    rid: window.__aiMock.calls.chat[window.__aiMock.calls.chat.length - 1].requestId,
    cancelledId: window.__aiMock.calls.cancel[0],
    stopHidden: document.querySelector('.dfai-stop').hidden,
  }));
  check('停止按钮调用 cancel(当前 requestId) 并显示已停止', stopped.cancelled === 1 && stopped.cancelledId === stopped.rid && /已停止本次回答/.test(stopped.text || '') && stopped.stopHidden === true, JSON.stringify(stopped));
  await page.evaluate(() => { window.__aiMock.chatMode = 'ok'; });

  /* 设置视图：API */
  await page.click('button[aria-label="设置"]');
  await wait(() => !document.querySelector('.dfai-settings-view').hidden, '进入设置视图');
  const settings0 = await page.evaluate(() => ({
    url: document.getElementById('dfaiApiUrl').value, model: document.getElementById('dfaiApiModel').value,
    urlPlaceholder: document.getElementById('dfaiApiUrl').placeholder, modelPlaceholder: document.getElementById('dfaiApiModel').placeholder,
    fetchLabel: document.getElementById('dfaiFetchModels').textContent.trim(),
    fetchDisabled: document.getElementById('dfaiFetchModels').disabled,
    selectHidden: document.getElementById('dfaiModelSelect').hidden,
    port: document.getElementById('dfaiMcpPort').value, enabled: document.getElementById('dfaiMcpEnabled').checked,
    keyPlaceholder: document.getElementById('dfaiApiKey').placeholder,
    endpoint: document.querySelector('.dfai-endpoint').textContent,
    stateText: document.querySelector('.dfai-mcp-state-text').textContent,
    counts: document.querySelector('.dfai-mcp-counts').textContent,
    urlDisabled: document.querySelector('.dfai-copy-row .dfai-btn').disabled,
  }));
  check('设置视图默认回填 DeepSeek 地址与 deepseek-flash', settings0.url === 'https://api.deepseek.com' && settings0.model === 'deepseek-flash' && settings0.urlPlaceholder === 'https://api.deepseek.com' && settings0.modelPlaceholder === 'deepseek-flash' && settings0.port === '38175' && settings0.enabled === true && settings0.urlDisabled === false, JSON.stringify(settings0));
  check('设置视图初始显示拉取模型按钮、模型下拉框隐藏', /拉取模型列表/.test(settings0.fetchLabel) && settings0.fetchDisabled === false && settings0.selectHidden === true, JSON.stringify({ fetchLabel: settings0.fetchLabel, fetchDisabled: settings0.fetchDisabled, selectHidden: settings0.selectHidden }));
  check('设置视图显示在线 endpoint、工具数与客户端数', settings0.stateText.includes('http://127.0.0.1:38175/mcp') && settings0.counts === '工具 7 个 · 客户端 0 个', settings0.stateText + ' / ' + settings0.counts);

  await setVal('#dfaiApiKey', 'sk-ui-test-1234');
  await page.click('#dfaiFetchModels');
  await wait(() => !document.getElementById('dfaiModelSelect').hidden && document.querySelectorAll('#dfaiModelSelect option').length === 4 && /已获取 3 个模型/.test(document.getElementById('dfaiModelStatus').textContent), '拉取模型列表并显示下拉框');
  const fetched = await page.evaluate(() => ({
    calls: window.__aiMock.calls.listModels.slice(),
    saveCalls: window.__aiMock.calls.save.length,
    options: Array.from(document.querySelectorAll('#dfaiModelSelect option')).map((o) => ({ value: o.value, text: o.textContent })),
    selectValue: document.getElementById('dfaiModelSelect').value,
    status: document.getElementById('dfaiModelStatus').textContent,
    selectDisabled: document.getElementById('dfaiModelSelect').disabled,
  }));
  check('拉取模型列表请求带当前地址与已输入的 Key，且尚未保存配置', fetched.calls.length === 1 && fetched.calls[0].baseUrl === 'https://api.deepseek.com' && fetched.calls[0].apiKey === 'sk-ui-test-1234' && fetched.saveCalls === 0, JSON.stringify(fetched.calls));
  check('模型下拉展示模型名与 id，并默认选中当前模型', fetched.options.length === 4 && fetched.options[0].value === '' && fetched.options[1].value === 'deepseek-flash' && fetched.options[1].text === 'DeepSeek-V4.1-Flash（deepseek-flash）' && fetched.options[3].text === 'deepseek-reasoner' && fetched.selectValue === 'deepseek-flash' && fetched.selectDisabled === false && /已获取 3 个模型/.test(fetched.status), JSON.stringify(fetched.options));
  await page.select('#dfaiModelSelect', 'deepseek-v4-pro');
  await wait(() => document.getElementById('dfaiApiModel').value === 'deepseek-v4-pro' && /已选择 deepseek-v4-pro/.test(document.getElementById('dfaiModelStatus').textContent), '选择模型回填输入框');
  const picked = await page.evaluate(() => ({ model: document.getElementById('dfaiApiModel').value, status: document.getElementById('dfaiModelStatus').textContent, selectValue: document.getElementById('dfaiModelSelect').value }));
  check('从下拉框选择模型后自动回填模型输入框', picked.model === 'deepseek-v4-pro' && picked.selectValue === 'deepseek-v4-pro' && /点击「保存」生效/.test(picked.status), JSON.stringify(picked));
  await page.screenshot({ path: path.join(SHOTS, 'settings-model-list-dark.png') });

  /* 拉取失败 => 错误提示并收起下拉框；重试成功后重新选择 */
  await page.evaluate(() => { window.__aiMock.modelsMode = 'fail'; });
  await page.click('#dfaiFetchModels');
  await wait(() => /模拟：模型列表拉取失败/.test(document.getElementById('dfaiModelStatus').textContent) && document.getElementById('dfaiModelSelect').hidden, '模型列表拉取失败态');
  const fetchFail = await page.evaluate(() => ({ status: document.getElementById('dfaiModelStatus').textContent, hidden: document.getElementById('dfaiModelSelect').hidden, btnText: document.getElementById('dfaiFetchModels').textContent.trim(), btnDisabled: document.getElementById('dfaiFetchModels').disabled }));
  check('拉取模型失败显示错误并收起下拉框，按钮恢复可用', fetchFail.hidden === true && /模拟：模型列表拉取失败/.test(fetchFail.status) && /拉取模型列表/.test(fetchFail.btnText) && fetchFail.btnDisabled === false, JSON.stringify(fetchFail));
  await page.evaluate(() => { window.__aiMock.modelsMode = 'ok'; });
  await page.click('#dfaiFetchModels');
  await wait(() => !document.getElementById('dfaiModelSelect').hidden && document.getElementById('dfaiModelSelect').value === 'deepseek-v4-pro', '重试拉取模型列表');
  check('重新拉取后按当前输入自动选中 deepseek-v4-pro', await page.evaluate(() => document.getElementById('dfaiModelSelect').value === 'deepseek-v4-pro' && document.getElementById('dfaiApiModel').value === 'deepseek-v4-pro'));

  await page.evaluate(() => document.querySelectorAll('.dfai-form')[0].querySelector('button[type="submit"]').click());
  await wait(() => window.__aiMock.calls.save.length >= 1 && /已保存/.test(document.querySelectorAll('.dfai-form-status')[0].textContent), '保存 API 配置');
  const apiSaved = await page.evaluate(() => ({
    patch: window.__aiMock.calls.save[0], status: document.querySelectorAll('.dfai-form-status')[0].textContent,
    noticeHidden: document.querySelector('.dfai-api-notice').hidden,
    subtitle: document.getElementById('dfaiSubtitle').textContent,
    keyValue: document.getElementById('dfaiApiKey').value,
    keyPlaceholder: document.getElementById('dfaiApiKey').placeholder,
  }));
  check('保存 API 配置发送 DeepSeek 地址、所选模型与 Key 并回填脱敏状态', apiSaved.patch.baseUrl === 'https://api.deepseek.com' && apiSaved.patch.model === 'deepseek-v4-pro' && apiSaved.patch.apiKey === 'sk-ui-test-1234' && apiSaved.noticeHidden === true && apiSaved.keyValue === '' && apiSaved.keyPlaceholder.includes('1234'), JSON.stringify(apiSaved));
  check('保存后提示已保存且头部不再显示未配置', apiSaved.status === '已保存' && !apiSaved.subtitle.includes('未配置 API Key'), apiSaved.status + ' / ' + apiSaved.subtitle);

  /* MCP 设置 */
  await setVal('#dfaiMcpPort', '38176');
  await setVal('#dfaiMcpToken', 'mc-secret-9876');
  await page.evaluate(() => document.querySelectorAll('.dfai-form')[1].querySelector('button[type="submit"]').click());
  await wait(() => window.__aiMock.calls.restart >= 1 && /已保存，服务已重启/.test(document.querySelectorAll('.dfai-form-status')[1].textContent), '保存并重启 MCP');
  const mcpSaved = await page.evaluate(() => ({
    patch: window.__aiMock.calls.save[window.__aiMock.calls.save.length - 1],
    restarts: window.__aiMock.calls.restart,status: document.querySelectorAll('.dfai-form-status')[1].textContent,
    endpoint: document.querySelector('.dfai-endpoint').textContent,
    stateText: document.querySelector('.dfai-mcp-state-text').textContent,
    tokenValue: document.getElementById('dfaiMcpToken').value,
    tokenPlaceholder: document.getElementById('dfaiMcpToken').placeholder,
    subtitle: document.getElementById('dfaiSubtitle').textContent,
  }));
  check('保存 MCP 配置发送 enabled/port/token 并调用 restartMcp', mcpSaved.patch.mcp.port === 38176 && mcpSaved.patch.mcp.token === 'mc-secret-9876' && mcpSaved.patch.mcp.enabled === true && mcpSaved.restarts === 1, JSON.stringify(mcpSaved.patch));
  check('重启后 endpoint 与头部状态更新', mcpSaved.endpoint === 'http://127.0.0.1:38176/mcp' && mcpSaved.stateText.includes('http://127.0.0.1:38176/mcp') && mcpSaved.subtitle.includes('MCP 在线'), mcpSaved.endpoint + ' / ' + mcpSaved.subtitle);
  check('保存后令牌输入框清空并显示末四位提示', mcpSaved.tokenValue === '' && mcpSaved.tokenPlaceholder.includes('9876'), mcpSaved.tokenPlaceholder);

  /* 复制地址与配置 */
  await page.evaluate(() => document.querySelectorAll('.dfai-copy-row .dfai-btn')[0].click());
  await sleep(120);
  await page.evaluate(() => document.querySelectorAll('.dfai-copy-row .dfai-btn')[1].click());
  await sleep(150);
  const copied = await page.evaluate(() => ({ texts: window.__copiedTexts.slice(), hint: document.querySelector('.dfai-copy-hint').textContent }));
  let mcpCfgOk = false;
  try { const obj = JSON.parse(copied.texts[1] || '{}'); mcpCfgOk = obj.mcpServers && obj.mcpServers['dfae-assets'] && obj.mcpServers['dfae-assets'].url === 'http://127.0.0.1:38176/mcp'; } catch (e) {}
  check('复制地址与复制 MCP 配置内容正确', copied.texts[0] === 'http://127.0.0.1:38176/mcp' && mcpCfgOk, JSON.stringify(copied));
 check('复制后有短暂成功提示', /已复制 MCP 配置/.test(copied.hint || ''), copied.hint);

  /* 设置面板可滚动到 MCP 状态 / 保存按钮 / 复制按钮 */
  await page.evaluate(() => { const s = document.querySelector('.dfai-settings-scroll'); s.scrollTop = s.scrollHeight; });
  await sleep(220);
  await page.screenshot({ path: path.join(SHOTS, 'settings-mcp-dark.png') });
  const mcpReach = await page.evaluate(() => {
    const scroll = document.querySelector('.dfai-settings-scroll').getBoundingClientRect();
    const copyRow = document.querySelector('.dfai-copy-row').getBoundingClientRect();
    const saveBtn = document.querySelectorAll('.dfai-form')[1].querySelector('button[type="submit"]').getBoundingClientRect();
    return { scrollTop: scroll.top, scrollBottom: scroll.bottom, copyTop: copyRow.top, copyBottom: copyRow.bottom, saveTop: saveBtn.top, saveBottom: saveBtn.bottom };
  });
  check('设置面板可滚动到达 MCP 保存按钮、状态与复制按钮', mcpReach.copyTop >= mcpReach.scrollTop - 1 && mcpReach.copyBottom <= mcpReach.scrollBottom + 1 && mcpReach.saveTop >= mcpReach.scrollTop - 1 && mcpReach.saveBottom <= mcpReach.scrollBottom + 1, JSON.stringify(mcpReach));
  await page.evaluate(() => { const s = document.querySelector('.dfai-settings-scroll'); s.scrollTop = 0; });
  await sleep(120);

 await page.screenshot({ path: path.join(SHOTS, 'settings-dark.png') });

  /* 浅色主题截图 */
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
  await sleep(300);
  await page.screenshot({ path: path.join(SHOTS, 'settings-light.png') });
  const lightColors = await page.evaluate(() => {
    const panel = document.getElementById('dfaiPanel');
    const title = document.getElementById('dfaiTitle');
    return { panelBg: getComputedStyle(panel).backgroundColor, panelColor: getComputedStyle(panel).color, titleColor: getComputedStyle(title).color };
  });
  check('浅色主题下悬浮面板跟随主题令牌', lightColors.panelBg !== 'rgb(43, 43, 46)' && lightColors.panelColor === 'rgb(36, 36, 36)', JSON.stringify(lightColors));

  /* Esc: 设置 → 对话 → 关闭并归还焦点 */
  await page.keyboard.press('Escape');
  await sleep(150);
  const esc1 = await page.evaluate(() => ({ settingsHidden: document.querySelector('.dfai-settings-view').hidden, panelHidden: document.getElementById('dfaiPanel').hidden, active: document.activeElement && document.activeElement.className }));
  check('设置视图按 Esc 先回到对话，不直接关面板', esc1.settingsHidden === true && esc1.panelHidden === false && /dfai-composer-input/.test(String(esc1.active)), JSON.stringify(esc1));
  await page.keyboard.press('Escape');
  await sleep(150);
  const esc2 = await page.evaluate(() => ({ panelHidden: document.getElementById('dfaiPanel').hidden, expanded: document.getElementById('dfaiBall').getAttribute('aria-expanded'), focusOnBall: document.activeElement === document.getElementById('dfaiBall') }));
  check('对话视图按 Esc 关闭面板并把焦点还给悬浮球', esc2.panelHidden === true && esc2.expanded === 'false' && esc2.focusOnBall === true, JSON.stringify(esc2));

  /* 浅色对话截图与窄窗 */
  await page.setViewport({ width: 1366, height: 768, deviceScaleFactor: 1 });
  await page.click('#dfaiBall');
  await wait(() => !document.getElementById('dfaiPanel').hidden, '再次打开面板');
  await sleep(260);
  await page.screenshot({ path: path.join(SHOTS, 'chat-empty-light.png') });
  const narrow = await page.evaluate(() => {
    const p = document.getElementById('dfaiPanel').getBoundingClientRect();
    const panelEl = document.getElementById('dfaiPanel');
    const ball = document.getElementById('dfaiBall').getBoundingClientRect();
    return { rect: p.toJSON(), vw: innerWidth, vh: innerHeight, scrollW: panelEl.scrollWidth, clientW: panelEl.clientWidth, ballRight: ball.right, ballBottom: ball.bottom };
  });
  check('1366×768 面板完整显示且无横向溢出', narrow.rect.left >= 0 && narrow.rect.top >= 0 && narrow.rect.right <= narrow.vw && narrow.rect.bottom <= narrow.vh && narrow.rect.bottom <= narrow.ballBottom - 8 && narrow.scrollW <= narrow.clientW + 1, JSON.stringify(narrow));
  await page.setViewport({ width: 800, height: 640, deviceScaleFactor: 1 });
  await sleep(200);
  const compact = await page.evaluate(() => {
    const p = document.getElementById('dfaiPanel').getBoundingClientRect();
    return { rect: p.toJSON(), vw: innerWidth, vh: innerHeight };
  });
  check('800×640 窄桌面窗面板不溢出', compact.rect.left >= 0 && compact.rect.top >= 0 && compact.rect.right <= compact.vw && compact.rect.bottom <= compact.vh, JSON.stringify(compact));
  await page.screenshot({ path: path.join(SHOTS, 'chat-800x640-light.png') });

  /* --------------------------------------------------------------------------
   * 新增：自定义工具轮数 / 悬浮球大小 / 面板缩放 / 拖动跟随 / 右键隐藏 / 主设置页重新显示
   * ------------------------------------------------------------------------ */
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await sleep(250);
  await page.click('button[aria-label="设置"]');
  await wait(() => !document.querySelector('.dfai-settings-view').hidden, '重新进入设置视图');
  const roundsUi = await page.evaluate(() => {
    const el = document.getElementById('dfaiMaxToolRounds');
    return {
      exists: !!el,
      value: el && el.value,
      min: el && el.min,
      max: el && el.max,
      ballSize: document.getElementById('dfaiBallSize')?.value,
      ballValue: document.querySelector('.dfai-range-value')?.textContent,
    };
  });
  check('悬浮球设置显示轮数上限与大小控件', roundsUi.exists && roundsUi.value === '10' && roundsUi.min === '1' && roundsUi.max === '50' && roundsUi.ballSize === '44' && roundsUi.ballValue === '44 px', JSON.stringify(roundsUi));
  await setVal('#dfaiMaxToolRounds', '20');
  await page.evaluate(() => { document.querySelectorAll('.dfai-form')[0].querySelector('button[type="submit"]').click(); });
  await wait(() => window.__aiMock.calls.save.some((p) => p.maxToolRounds === 20) && /已保存/.test(document.querySelectorAll('.dfai-form-status')[0].textContent), '保存自定义工具轮数');
  const roundsSaved = await page.evaluate(() => ({
    last: window.__aiMock.calls.save[window.__aiMock.calls.save.length - 1],
    value: document.getElementById('dfaiMaxToolRounds').value,
  }));
  check('保存自定义工具轮数并回填', roundsSaved.last.maxToolRounds === 20 && roundsSaved.value === '20', JSON.stringify(roundsSaved));
  const savesBeforeInvalid = await page.evaluate(() => window.__aiMock.calls.save.length);
  await setVal('#dfaiMaxToolRounds', '0');
  await page.evaluate(() => { document.querySelectorAll('.dfai-form')[0].querySelector('button[type="submit"]').click(); });
  await sleep(120);
  const invalidRounds = await page.evaluate(() => ({
    saves: window.__aiMock.calls.save.length,
    status: document.querySelectorAll('.dfai-form-status')[0].textContent,
  }));
  check('工具轮数越界时拒绝保存并提示 1–50', invalidRounds.saves === savesBeforeInvalid && /工具调用轮数需为 1–50 的整数/.test(invalidRounds.status), JSON.stringify(invalidRounds));
  await setVal('#dfaiMaxToolRounds', '20');

  await setVal('#dfaiBallSize', '64');
  await wait(() => { const b = document.getElementById('dfaiBall').getBoundingClientRect(); return Math.round(b.width) === 64 && Math.round(b.height) === 64; }, '悬浮球大小滑杆实时生效');
  const sizeChanged = await page.evaluate(() => {
    const b = document.getElementById('dfaiBall').getBoundingClientRect();
    let prefs = {};
    try { prefs = JSON.parse(localStorage.getItem('dfae.ai.ball.v1') || '{}'); } catch (e) {}
    return {
      w: b.width, h: b.height,
      icon: document.querySelector('.dfai-ball-icon .dfai-icon').getBoundingClientRect().width,
      dot: document.querySelector('.dfai-ball-dot').getBoundingClientRect().width,
      label: document.querySelector('.dfai-range-value').textContent,
      prefs,
      fill: document.getElementById('dfaiBallSize').style.getPropertyValue('--range-fill'),
    };
  });
  check('悬浮球大小滑杆更新球尺寸、读数与本地存储', Math.round(sizeChanged.w) === 64 && Math.round(sizeChanged.h) === 64 && sizeChanged.label === '64 px' && sizeChanged.prefs.size === 64 && /%$/.test(sizeChanged.fill), JSON.stringify(sizeChanged));
  check('放大悬浮球时图标与状态点一起变大（不是只拉底片）', Math.round(sizeChanged.icon) === 32 && Math.round(sizeChanged.dot) === 17, JSON.stringify({ icon: sizeChanged.icon, dot: sizeChanged.dot }));
  await page.click('.dfai-ball-reset');
  await wait(() => Math.round(document.getElementById('dfaiBall').getBoundingClientRect().width) === 44 && document.getElementById('dfaiBallSize').value === '44', '恢复默认悬浮球大小与布局');
  const afterReset = await page.evaluate(() => {
    let prefs = {};
    try { prefs = JSON.parse(localStorage.getItem('dfae.ai.ball.v1') || '{}'); } catch (e) {}
    return {
      label: document.querySelector('.dfai-range-value').textContent, prefs,
      w: document.getElementById('dfaiBall').getBoundingClientRect().width,
      icon: document.querySelector('.dfai-ball-icon .dfai-icon').getBoundingClientRect().width,
      dot: document.querySelector('.dfai-ball-dot').getBoundingClientRect().width,
    };
  });
  check('恢复默认按钮清掉大小与位置偏好', Math.round(afterReset.w) === 44 && afterReset.label === '44 px' && afterReset.prefs.size === null && afterReset.prefs.right === null && afterReset.prefs.bottom === null, JSON.stringify(afterReset));
  check('恢复默认大小后图标与状态点回到 22 / 12px', Math.round(afterReset.icon) === 22 && Math.round(afterReset.dot) === 12, JSON.stringify({ icon: afterReset.icon, dot: afterReset.dot }));
  await page.click('.dfai-back-btn');
  await wait(() => document.querySelector('.dfai-settings-view').hidden && !document.getElementById('dfaiPanel').hidden, '返回对话视图');
  await sleep(150);

  const panelBefore = await page.evaluate(() => {
    const p = document.getElementById('dfaiPanel');
    const h = document.querySelector('.dfai-resize-handle');
    const b = document.getElementById('dfaiBall');
    const pr = p.getBoundingClientRect();
    const hr = h.getBoundingClientRect();
    const br = b.getBoundingClientRect();
    return {
      panel: pr.toJSON(), handle: hr.toJSON(), ball: br.toJSON(),
      sideX: p.dataset.resizeX, sideY: p.dataset.resizeY,
      hx: hr.left + hr.width / 2, hy: hr.top + hr.height / 2,
    };
  });
  const growDx = panelBefore.sideX === 'right' ? 60 : -60;
  const growDy = panelBefore.sideY === 'bottom' ? 50 : -50;
  await page.mouse.move(panelBefore.hx, panelBefore.hy);
  await page.mouse.down();
  await page.mouse.move(panelBefore.hx + growDx, panelBefore.hy + growDy, { steps: 8 });
  await page.mouse.up();
  await sleep(160);
  const panelAfter = await page.evaluate(() => {
    const p = document.getElementById('dfaiPanel');
    const b = document.getElementById('dfaiBall');
    const pr = p.getBoundingClientRect();
    const br = b.getBoundingClientRect();
    let prefs = {};
    try { prefs = JSON.parse(localStorage.getItem('dfae.ai.ball.v1') || '{}'); } catch (e) {}
    return { panel: pr.toJSON(), ball: br.toJSON(), open: !p.hidden, prefs, resize: p.dataset.resizeX + '-' + p.dataset.resizeY };
  });
  check('拖面板边角可调整悬浮窗口大小并持久化', Math.abs((panelAfter.panel.width - panelBefore.panel.width) - 60) <= 2 && Math.abs((panelAfter.panel.height - panelBefore.panel.height) - 50) <= 2 && panelAfter.panel.left >= 0 && panelAfter.panel.right <= 1440 && panelAfter.prefs.panelWidth === Math.round(panelAfter.panel.width) && panelAfter.prefs.panelHeight === Math.round(panelAfter.panel.height), JSON.stringify({ before: panelBefore.panel, after: panelAfter }));
  check('拖面板边角只改窗口尺寸，悬浮球位置不动且锚定边保持', Math.abs(panelAfter.ball.left - panelBefore.ball.left) <= 1 && Math.abs(panelAfter.ball.top - panelBefore.ball.top) <= 1 && Math.abs(panelAfter.panel.right - panelAfter.ball.right) <= 1 && Math.abs((panelAfter.ball.top - panelAfter.panel.bottom) - (panelBefore.ball.top - panelBefore.panel.bottom)) <= 1 && panelAfter.prefs.anchorX === 'right' && panelAfter.prefs.anchorY === 'bottom', JSON.stringify({ ballBefore: panelBefore.ball, ballAfter: panelAfter.ball, panelAfter: panelAfter.panel, prefs: panelAfter.prefs }));

  const ballBefore = await page.evaluate(() => {
    const b = document.getElementById('dfaiBall').getBoundingClientRect();
    const p = document.getElementById('dfaiPanel').getBoundingClientRect();
    return { ball: b.toJSON(), panel: p.toJSON(), cx: b.left + b.width / 2, cy: b.top + b.height / 2, open: !document.getElementById('dfaiPanel').hidden };
  });
  await page.mouse.move(ballBefore.cx, ballBefore.cy);
  await page.mouse.down();
  await page.mouse.move(ballBefore.cx - 700, ballBefore.cy + 40, { steps: 12 });
  await page.mouse.up();
  await sleep(200);
  const ballAfter = await page.evaluate(() => {
    const b = document.getElementById('dfaiBall').getBoundingClientRect();
    const p = document.getElementById('dfaiPanel').getBoundingClientRect();
    let prefs = {};
    try { prefs = JSON.parse(localStorage.getItem('dfae.ai.ball.v1') || '{}'); } catch (e) {}
    const pe = document.getElementById('dfaiPanel');
    return { ball: b.toJSON(), panel: p.toJSON(), open: !pe.hidden, prefs, resize: pe.dataset.resizeX + '-' + pe.dataset.resizeY };
  });
  const ballDragRelBefore = { x: ballBefore.ball.left - ballBefore.panel.left, y: ballBefore.ball.top - ballBefore.panel.top };
  const ballDragRelAfter = { x: ballAfter.ball.left - ballAfter.panel.left, y: ballAfter.ball.top - ballAfter.panel.top };
  check(
    '拖动悬浮球改变位置并持久化，面板同步平移且相对位置保持',
    Math.abs((ballAfter.ball.left + ballAfter.ball.width / 2) - (ballBefore.cx - 700)) <= 2 &&
      Math.abs((ballAfter.ball.top + ballAfter.ball.height / 2) - (ballBefore.cy + 40)) <= 2 &&
      ballAfter.open &&
      Math.abs((ballAfter.panel.left - ballBefore.panel.left) - (-700)) <= 2 &&
      Math.abs((ballAfter.panel.top - ballBefore.panel.top) - 40) <= 2 &&
      Math.abs(ballDragRelAfter.x - ballDragRelBefore.x) <= 2 &&
      Math.abs(ballDragRelAfter.y - ballDragRelBefore.y) <= 2 &&
      Math.abs((ballAfter.ball.top - ballAfter.panel.bottom) - 8) <= 2 &&
      ballAfter.prefs.right != null && ballAfter.prefs.bottom != null &&
      ballAfter.prefs.panelLeft != null && ballAfter.prefs.panelTop != null &&
      ballAfter.prefs.anchorX === 'right' && ballAfter.prefs.anchorY === 'bottom' &&
      ballAfter.prefs.ballGapX != null && ballAfter.prefs.ballGapY != null,
    JSON.stringify({ before: ballBefore, after: ballAfter, relBefore: ballDragRelBefore, relAfter: ballDragRelAfter }),
  );

  const ballCenter = await page.evaluate(() => {
    const b = document.getElementById('dfaiBall').getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  await page.mouse.click(ballCenter.x, ballCenter.y, { button: 'right' });
  await wait(() => { const m = document.querySelector('.dfai-context-menu'); return m && !m.hidden; }, '右键弹出悬浮球菜单');
  const menu = await page.evaluate(() => ({
    items: Array.from(document.querySelectorAll('.dfai-context-item')).map((n) => n.textContent.trim()),
    open: !document.getElementById('dfaiPanel').hidden,
    visible: !document.querySelector('.dfai-context-menu').hidden,
  }));
  check('右键悬浮球出现隐藏选项', menu.items.includes('隐藏悬浮球') && menu.items.includes('打开设置') && menu.items.includes('恢复默认位置') && menu.visible && menu.open, JSON.stringify(menu));
  /* 键盘 Tab 离开菜单时应收起,不能菜单还悬着、焦点已经跑到顶栏 */
  for (let i = 0; i < 4; i++) { await page.keyboard.press('Tab'); await sleep(60); }
  const menuAfterTab = await page.evaluate(() => ({
    hidden: document.querySelector('.dfai-context-menu').hidden,
    active: document.activeElement ? (document.activeElement.id || document.activeElement.className || document.activeElement.tagName) : '',
  }));
  check('右键菜单 Tab 把焦点移出后自动关闭', menuAfterTab.hidden === true, JSON.stringify(menuAfterTab));
  await page.mouse.click(ballCenter.x, ballCenter.y, { button: 'right' });
  await wait(() => { const m = document.querySelector('.dfai-context-menu'); return m && !m.hidden; }, '再次右键弹出悬浮球菜单');
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('.dfai-context-item')).find((n) => n.textContent.includes('隐藏悬浮球'));
    if (btn) btn.click();
  });
  await wait(() => document.getElementById('dfaiBall').hidden === true && document.getElementById('dfaiPanel').hidden === true, '隐藏悬浮球并收起面板');
  const hiddenState = await page.evaluate(() => {
    let prefs = {};
    try { prefs = JSON.parse(localStorage.getItem('dfae.ai.ball.v1') || '{}'); } catch (e) {}
    return {
      hidden: document.getElementById('dfaiBall').hidden,
      panelHidden: document.getElementById('dfaiPanel').hidden,
      menuHidden: document.querySelector('.dfai-context-menu').hidden,
      prefsHidden: prefs.hidden,
    };
  });
  check('隐藏状态写入本地偏好', hiddenState.hidden === true && hiddenState.panelHidden === true && hiddenState.menuHidden === true && hiddenState.prefsHidden === true, JSON.stringify(hiddenState));

  await page.evaluate(() => { window.dispatchEvent(new CustomEvent('dfae:navigate', { detail: 'settings' })); });
  await wait(() => {
    const card = document.querySelector('#viewSettings [data-role="aiCard"]');
    return card && !card.hidden && !document.getElementById('viewSettings').hidden && !!document.querySelector('#viewSettings [data-role="aiBallToggle"]');
  }, '跳转主设置页显示 AI 悬浮球卡片', 20000);
  const mainSettings = await page.evaluate(() => ({
    state: document.querySelector('#viewSettings [data-role="aiBallState"]').textContent,
    btn: document.querySelector('#viewSettings [data-role="aiBallToggle"]').textContent,
    hidden: document.getElementById('dfaiBall').hidden,
  }));
  check('隐藏后主设置页显示「已隐藏」与「重新显示」', mainSettings.state === '已隐藏' && mainSettings.btn === '重新显示' && mainSettings.hidden === true, JSON.stringify(mainSettings));
  await page.click('#viewSettings [data-role="aiBallToggle"]');
  await wait(() => document.getElementById('dfaiBall').hidden === false && document.querySelector('#viewSettings [data-role="aiBallToggle"]').textContent === '隐藏悬浮球', '主设置页重新显示悬浮球');
  const restored = await page.evaluate(() => {
    let prefs = {};
    try { prefs = JSON.parse(localStorage.getItem('dfae.ai.ball.v1') || '{}'); } catch (e) {}
    const b = document.getElementById('dfaiBall').getBoundingClientRect();
    return {
      state: document.querySelector('#viewSettings [data-role="aiBallState"]').textContent,
      btn: document.querySelector('#viewSettings [data-role="aiBallToggle"]').textContent,
      prefsHidden: prefs.hidden,
      left: b.left, top: b.top,
      ballHidden: document.getElementById('dfaiBall').hidden,
      result: document.querySelector('#viewSettings [data-role="result"]').textContent,
    };
  });
  check('主设置页重新显示后悬浮球恢复并保留原位置', restored.ballHidden === false && restored.state === '显示中' && restored.btn === '隐藏悬浮球' && restored.prefsHidden === false && Math.abs(restored.left - 680) <= 2 && Math.abs(restored.top - 810) <= 2 && /已重新显示/.test(restored.result), JSON.stringify(restored));
  await page.screenshot({ path: path.join(SHOTS, 'settings-ai-ball.png') });

  /* ---- AI 回答里的 dfae:// 内部链接：可点击跳页，其它协议不生成可点击锚点 ---- */
  await page.click('#dfaiBall');
  await wait(() => !document.getElementById('dfaiPanel').hidden, '打开悬浮球面板测试内部链接');
  await page.type('.dfai-composer-input', '给我内部链接');
  await page.keyboard.press('Enter');
  await wait(() => document.querySelectorAll('.dfai-msg--assistant .dfai-link').length === 2, '助手回答把 dfae 链接渲染成可点链接');
  const linkUi = await page.evaluate(() => {
    const md = document.querySelector('.dfai-msg--assistant .dfai-md');
    const links = Array.from(document.querySelectorAll('.dfai-msg--assistant .dfai-link')).map((a) => ({ href: a.getAttribute('href'), text: a.textContent }));
    return {
      links,
      anchors: Array.from(document.querySelectorAll('.dfai-msg--assistant a')).map((a) => a.getAttribute('href') || ''),
      text: md ? md.textContent : '',
    };
  });
  check('内部链接只渲染 dfae://page/...，非安全协议保留文本', linkUi.links.length === 2 && linkUi.links[0].href === 'dfae://page/image' && linkUi.links[0].text === '打开图片编辑器' && linkUi.links[1].href === 'dfae://page/settings' && linkUi.anchors.every((h) => h.startsWith('dfae://page/')) && linkUi.text.includes('坏链接') && linkUi.text.includes('javascript:alert(1)'), JSON.stringify(linkUi));
  await page.click('.dfai-msg--assistant .dfai-link[href="dfae://page/image"]');
  await wait(() => document.documentElement.dataset.page === 'image', '点击助手内部链接跳转页面');
  const linkNav = await page.evaluate(() => ({
    page: document.documentElement.dataset.page,
    panelHidden: document.getElementById('dfaiPanel').hidden,
    viewImageVisible: !!document.getElementById('viewImage') && !document.getElementById('viewImage').hidden,
    toast: (document.querySelector('.dfai-link-toast') || {}).textContent || '',
    toastHidden: (document.querySelector('.dfai-link-toast') || {}).hidden,
  }));
  check('点击助手内部链接跳到图片编辑器且不关闭悬浮球面板，面板内给出跳转提示', linkNav.page === 'image' && linkNav.panelHidden === false && linkNav.viewImageVisible && linkNav.toast === '已跳转：打开图片编辑器' && linkNav.toastHidden === false, JSON.stringify(linkNav));

  /* ---- 对话超链接综合：全角括号 / 裸链接尾部标点 / 外链 / 死链 / 代码内链接 ---- */
  if (await page.evaluate(() => document.getElementById('dfaiPanel').hidden)) {
    await page.click('#dfaiBall');
    await wait(() => !document.getElementById('dfaiPanel').hidden, '打开面板测试超链接综合');
  }
  await page.evaluate(() => { window.__openedExternal = []; window.open = (u) => { window.__openedExternal.push(String(u)); return null; }; });
  await page.type('.dfai-composer-input', '超链接综合测试');
  await page.keyboard.press('Enter');
  await wait(() => Array.from(document.querySelectorAll('.dfai-msg--assistant .dfai-md')).some((n) => /综合链接/.test(n.textContent || '')), '超链接综合回答出现');
  const links2 = await page.evaluate(() => {
    const md = Array.from(document.querySelectorAll('.dfai-msg--assistant .dfai-md')).find((n) => /综合链接/.test(n.textContent || ''));
    return {
      anchors: Array.from(md.querySelectorAll('a.dfai-link')).map((a) => ({ text: a.textContent, href: a.getAttribute('href'), external: a.getAttribute('data-dfai-external'), target: a.getAttribute('target') })),
      text: md.textContent,
      code: Array.from(md.querySelectorAll('code')).map((c) => c.textContent),
      strong: Array.from(md.querySelectorAll('strong')).map((s) => s.textContent),
    };
  });
  const byHref = (h) => links2.anchors.find((a) => a.href === h);
  check('全角括号 Markdown 链接与紧跟标点的内部链接都渲染为可点锚点', !!byHref('dfae://page/logs') && byHref('dfae://page/logs').text === '打开日志' && !!byHref('dfae://page/settings') && links2.anchors.filter((a) => a.href === 'dfae://page/settings').length === 2, JSON.stringify(links2.anchors));
  check('裸内部链接裁掉尾部中文句号并保留在锚点外', !!byHref('dfae://page/downloads') && byHref('dfae://page/downloads').text === 'dfae://page/downloads' && links2.text.includes('dfae://page/downloads。'), JSON.stringify({ anchors: links2.anchors, text: links2.text }));
  check('**加粗** 包住的内部链接收拢为 strong 包裹的锚点', links2.strong.some((s) => s === 'dfae://page/settings') && !links2.text.includes('**'), JSON.stringify(links2.strong));
  check('http(s) Markdown 链接与裸外链渲染为外部锚点并裁掉尾部标点', !!byHref('https://example.com/docs?a=1&b=2') && byHref('https://example.com/docs?a=1&b=2').external === 'https://example.com/docs?a=1&b=2' && byHref('https://example.com/docs?a=1&b=2').target === '_blank' && !!byHref('https://example.org/x') && byHref('https://example.org/x').external === 'https://example.org/x' && links2.text.includes('https://example.org/x。'), JSON.stringify(links2.anchors));
  check('未知页面死链不生成锚点、代码内链接保持代码文本', links2.anchors.length === 6 && links2.anchors.every((a) => a.href !== 'dfae://page/nope') && links2.text.includes('不存在') && links2.code.includes('dfae://page/settings'), JSON.stringify({ n: links2.anchors.length, code: links2.code }));
  await page.evaluate(() => { const md = Array.from(document.querySelectorAll('.dfai-msg--assistant .dfai-md')).find((n) => /综合链接/.test(n.textContent || '')); md.querySelector('a[data-dfai-external="https://example.org/x"]').click(); });
  await sleep(120);
  const extOpen = await page.evaluate(() => ({ opened: window.__openedExternal.slice(), panelOpen: !document.getElementById('dfaiPanel').hidden }));
  check('点击外部链接交给系统浏览器打开且不关闭对话面板', extOpen.opened.length === 1 && extOpen.opened[0] === 'https://example.org/x' && extOpen.panelOpen, JSON.stringify(extOpen));
  await page.evaluate(() => { const md = Array.from(document.querySelectorAll('.dfai-msg--assistant .dfai-md')).find((n) => /综合链接/.test(n.textContent || '')); md.querySelector('a[href="dfae://page/logs"]').click(); });
  await wait(() => document.documentElement.dataset.page === 'logs', '点击综合回答里的日志链接跳转');
  const logsNav = await page.evaluate(() => ({ page: document.documentElement.dataset.page, panelHidden: document.getElementById('dfaiPanel').hidden, toast: (document.querySelector('.dfai-link-toast') || {}).textContent || '' }));
  check('点击带全角括号的内部链接跳到日志页且面板保持展开', logsNav.page === 'logs' && logsNav.panelHidden === false && logsNav.toast === '已跳转：打开日志', JSON.stringify(logsNav));
  await sleep(2600);
  const toastGone = await page.evaluate(() => document.querySelector('.dfai-link-toast').hidden);
  check('面板内跳转提示 2.4 秒后自动隐藏', toastGone === true);

  /* --------------------------------------------------------------------------
   * 新增：窗口拖动 / 父子绑定 / 阈值 / 边界 / 键盘 / resize / 持久化 / 旧数据兼容 / 恢复默认
   * ------------------------------------------------------------------------ */
  const readGeom = () => page.evaluate(() => {
    const b = document.getElementById('dfaiBall').getBoundingClientRect();
    const p = document.getElementById('dfaiPanel').getBoundingClientRect();
    const pe = document.getElementById('dfaiPanel');
    let prefs = {};
    try { prefs = JSON.parse(localStorage.getItem('dfae.ai.ball.v1') || '{}'); } catch (e) {}
    return {
      ball: b.toJSON(), panel: p.toJSON(), prefs,
      relX: b.left - p.left, relY: b.top - p.top,
      gapTop: b.top - p.bottom, gapRight: p.right - b.right,
      open: !pe.hidden, view: { w: innerWidth, h: innerHeight },
      settingsOpen: !document.querySelector('.dfai-settings-view').hidden,
    };
  });
  const inViewport = (g) => {
    const m = 7.5;
    return g.panel.left >= m && g.panel.top >= m && g.panel.right <= g.view.w - m && g.panel.bottom <= g.view.h - m &&
      g.ball.left >= m && g.ball.top >= m && g.ball.right <= g.view.w - m && g.ball.bottom <= g.view.h - m;
  };
  const relClose = (a, b, tol = 2) => Math.abs(a.relX - b.relX) <= tol && Math.abs(a.relY - b.relY) <= tol;
  const anchorClose = (a, b, tol = 2) => Math.abs(a.relX - b.relX) <= tol && Math.abs(a.gapTop - b.gapTop) <= tol && Math.abs(a.gapRight - b.gapRight) <= tol;
  const headerBlankPoint = () => page.evaluate(() => {
    const header = document.querySelector('.dfai-header');
    const hr = header.getBoundingClientRect();
    for (const frac of [0.55, 0.45, 0.6, 0.35, 0.5, 0.25]) {
      const x = hr.left + hr.width * frac;
      const y = hr.top + hr.height / 2;
      const el = document.elementFromPoint(x, y);
      if (el && !el.closest('button')) return { x, y, tag: el.tagName, cls: String(el.className || '') };
    }
    return { x: hr.left + hr.width * 0.5, y: hr.top + hr.height / 2, tag: 'FALLBACK', cls: '' };
  });
  const getBallCenter = async () => {
    const r = await page.evaluate(() => document.getElementById('dfaiBall').getBoundingClientRect().toJSON());
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };

  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await sleep(260);
  if (await page.evaluate(() => document.getElementById('dfaiPanel').hidden)) {
    await page.click('#dfaiBall');
    await wait(() => !document.getElementById('dfaiPanel').hidden, '绑定测试前打开面板');
  }
  if (await page.evaluate(() => !document.querySelector('.dfai-settings-view').hidden)) {
    await page.click('.dfai-head-actions button[aria-label="返回对话"]');
    await wait(() => document.querySelector('.dfai-settings-view').hidden, '绑定测试前回到对话视图');
  }
  await sleep(120);

  /* 1) 拖窗口标题栏空白处 → 球随窗口平移 */
  const winBefore = await readGeom();
  const hp = await headerBlankPoint();
  await page.mouse.move(hp.x, hp.y);
  await page.mouse.down();
  await page.mouse.move(hp.x - 120, hp.y + 30, { steps: 10 });
  await page.mouse.up();
  await sleep(200);
  const winAfter = await readGeom();
  check(
    '拖标题栏空白处移动窗口，悬浮球随窗口平移且相对位置误差≤2px',
    Math.abs((winAfter.panel.left - winBefore.panel.left) - (-120)) <= 2 &&
      Math.abs((winAfter.panel.top - winBefore.panel.top) - 30) <= 2 &&
      Math.abs((winAfter.ball.left - winBefore.ball.left) - (-120)) <= 2 &&
      Math.abs((winAfter.ball.top - winBefore.ball.top) - 30) <= 2 &&
      relClose(winAfter, winBefore) && Math.abs(winAfter.gapTop - winBefore.gapTop) <= 2 &&
      winAfter.open && winAfter.prefs.panelLeft != null && winAfter.prefs.anchorX === 'right' && winAfter.prefs.anchorY === 'bottom',
    JSON.stringify({ point: hp, before: { panel: winBefore.panel, ball: winBefore.ball, relX: winBefore.relX, relY: winBefore.relY }, after: { panel: winAfter.panel, ball: winAfter.ball, relX: winAfter.relX, relY: winAfter.relY, prefs: winAfter.prefs } }),
  );

  /* 2) 头部按钮：从按钮起手拖动不移动窗口；真实点击仍能切设置 / 关闭 */
  const gearBefore = await readGeom();
  const gearPt = await page.evaluate(() => {
    const r = document.querySelector('.dfai-head-actions button[aria-label="设置"]').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(gearPt.x, gearPt.y);
  await page.mouse.down();
  await page.mouse.move(gearPt.x + 42, gearPt.y + 26, { steps: 6 });
  await page.mouse.up();
  await sleep(140);
  const gearAfterDrag = await readGeom();
  check(
    '从头部按钮起手拖动不会拖动窗口或触发按钮',
    Math.abs(gearAfterDrag.panel.left - gearBefore.panel.left) <= 1 &&
      Math.abs(gearAfterDrag.panel.top - gearBefore.panel.top) <= 1 &&
      Math.abs(gearAfterDrag.ball.left - gearBefore.ball.left) <= 1 &&
      Math.abs(gearAfterDrag.ball.top - gearBefore.ball.top) <= 1 &&
      gearAfterDrag.settingsOpen === false,
    JSON.stringify({ before: gearBefore.panel, after: gearAfterDrag.panel, settingsOpen: gearAfterDrag.settingsOpen }),
  );
  await page.click('.dfai-head-actions button[aria-label="设置"]');
  await wait(() => !document.querySelector('.dfai-settings-view').hidden, '拖窗后点击头部设置按钮仍生效');
  const gearClicked = await page.evaluate(() => ({ settingsOpen: !document.querySelector('.dfai-settings-view').hidden, pressed: document.querySelector('.dfai-head-actions button[aria-pressed]')?.getAttribute('aria-pressed') }));
  check('拖窗后头部设置按钮点击正常切换设置视图', gearClicked.settingsOpen && gearClicked.pressed === 'true', JSON.stringify(gearClicked));
  await page.click('.dfai-head-actions button[aria-label="返回对话"]');
  await wait(() => document.querySelector('.dfai-settings-view').hidden, '返回对话视图');
  await sleep(120);

  /* 3) 关闭 / 再打开保持绑定位置 */
  const beforeClose = await readGeom();
  await page.click('.dfai-head-actions button[aria-label="关闭素材助手"]');
  await wait(() => document.getElementById('dfaiPanel').hidden, '头部关闭按钮关闭面板');
  await sleep(100);
  const closedBall = await page.evaluate(() => document.getElementById('dfaiBall').getBoundingClientRect().toJSON());
  await page.click('#dfaiBall');
  await wait(() => !document.getElementById('dfaiPanel').hidden, '关闭后重新打开面板');
  await sleep(180);
  const afterReopen = await readGeom();
  check(
    '面板关闭再打开保持绑定位置与相对关系',
    Math.abs(closedBall.left - beforeClose.ball.left) <= 1 && Math.abs(closedBall.top - beforeClose.ball.top) <= 1 &&
      Math.abs(afterReopen.panel.left - beforeClose.panel.left) <= 2 && Math.abs(afterReopen.panel.top - beforeClose.panel.top) <= 2 &&
      Math.abs(afterReopen.ball.left - beforeClose.ball.left) <= 2 && Math.abs(afterReopen.ball.top - beforeClose.ball.top) <= 2 &&
      relClose(afterReopen, beforeClose),
    JSON.stringify({ before: beforeClose.panel, after: afterReopen.panel, ballBefore: beforeClose.ball, ballAfter: afterReopen.ball }),
  );

  /* 4) 拖动阈值与点击不冲突 */
  const smallBefore = await readGeom();
  const sc = await getBallCenter();
  await page.mouse.move(sc.x, sc.y);
  await page.mouse.down();
  await page.mouse.move(sc.x + 2, sc.y + 2, { steps: 2 });
  await page.mouse.up();
  await sleep(180);
  const smallAfter = await page.evaluate(() => ({ hidden: document.getElementById('dfaiPanel').hidden, ball: document.getElementById('dfaiBall').getBoundingClientRect().toJSON() }));
  check(
    '悬浮球位移小于阈值仍按点击开合，不产生位置变化',
    smallAfter.hidden === true && Math.abs(smallAfter.ball.left - smallBefore.ball.left) <= 1 && Math.abs(smallAfter.ball.top - smallBefore.ball.top) <= 1,
    JSON.stringify({ before: smallBefore.ball, after: smallAfter }),
  );
  await page.click('#dfaiBall');
  await wait(() => !document.getElementById('dfaiPanel').hidden, '阈值点击关闭后重新打开');
  await sleep(150);
  const dragBefore = await readGeom();
  const dc = await getBallCenter();
  await page.mouse.move(dc.x, dc.y);
  await page.mouse.down();
  await page.mouse.move(dc.x + 60, dc.y - 20, { steps: 8 });
  await page.mouse.up();
  await sleep(200);
  const dragAfter = await readGeom();
  check(
    '拖动悬浮球超过阈值时整组平移且不触发点击开合',
    dragAfter.open === true &&
      Math.abs((dragAfter.ball.left - dragBefore.ball.left) - 60) <= 2 && Math.abs((dragAfter.ball.top - dragBefore.ball.top) - (-20)) <= 2 &&
      Math.abs((dragAfter.panel.left - dragBefore.panel.left) - 60) <= 2 && Math.abs((dragAfter.panel.top - dragBefore.panel.top) - (-20)) <= 2 &&
      relClose(dragAfter, dragBefore),
    JSON.stringify({ before: { panel: dragBefore.panel, ball: dragBefore.ball, relX: dragBefore.relX, relY: dragBefore.relY }, after: { panel: dragAfter.panel, ball: dragAfter.ball, relX: dragAfter.relX, relY: dragAfter.relY } }),
  );

  /* 5) 边界夹紧：拖球到左上、拖窗口到右下，仍保持绑定且双方都在视口内 */
  const bndBefore = await readGeom();
  const bc1 = await getBallCenter();
  await page.mouse.move(bc1.x, bc1.y);
  await page.mouse.down();
  await page.mouse.move(bc1.x - 5000, bc1.y - 5000, { steps: 14 });
  await page.mouse.up();
  await sleep(180);
  const bndTL = await readGeom();
  check(
    '悬浮球拖到左上边界时窗口与球一起夹紧，相对位置保持',
    inViewport(bndTL) && relClose(bndTL, bndBefore) && Math.abs(bndTL.gapTop - bndBefore.gapTop) <= 2 && bndTL.open,
    JSON.stringify({ before: bndBefore.panel, after: { panel: bndTL.panel, ball: bndTL.ball }, relX: [bndBefore.relX, bndTL.relX], relY: [bndBefore.relY, bndTL.relY] }),
  );
  const hdrTL = await headerBlankPoint();
  await page.mouse.move(hdrTL.x, hdrTL.y);
  await page.mouse.down();
  await page.mouse.move(hdrTL.x + 5000, hdrTL.y + 5000, { steps: 14 });
  await page.mouse.up();
  await sleep(180);
  const bndBR = await readGeom();
  check(
    '窗口拖到右下边界时悬浮球一起夹紧，双方不出视口且相对位置保持',
    inViewport(bndBR) && relClose(bndBR, bndTL) && Math.abs(bndBR.gapTop - bndTL.gapTop) <= 2 &&
      Math.abs(bndBR.panel.right - (bndBR.view.w - 8)) <= 1 && Math.abs(bndBR.ball.right - (bndBR.view.w - 8)) <= 1 &&
      Math.abs(bndBR.ball.bottom - (bndBR.view.h - 8)) <= 1,
    JSON.stringify({ panel: bndBR.panel, ball: bndBR.ball, relX: [bndTL.relX, bndBR.relX], relY: [bndTL.relY, bndBR.relY], gapTop: [bndTL.gapTop, bndBR.gapTop] }),
  );
  const bc2 = await getBallCenter();
  await page.mouse.move(bc2.x, bc2.y);
  await page.mouse.down();
  await page.mouse.move(bc2.x + 5000, bc2.y + 5000, { steps: 10 });
  await page.mouse.up();
  await sleep(180);
  const bndBR2 = await readGeom();
  check(
    '已贴右下边界时继续拖球不漂移、不拆散绑定',
    inViewport(bndBR2) && relClose(bndBR2, bndBR) &&
      Math.abs(bndBR2.panel.left - bndBR.panel.left) <= 1 && Math.abs(bndBR2.panel.top - bndBR.panel.top) <= 1 &&
      Math.abs(bndBR2.ball.left - bndBR.ball.left) <= 1 && Math.abs(bndBR2.ball.top - bndBR.ball.top) <= 1,
    JSON.stringify({ before: bndBR.ball, after: bndBR2.ball }),
  );

  /* 6) 键盘移动：标题栏 / 悬浮球方向键整组移动；按钮聚焦不抢方向键；缩放把手方向键仍只改尺寸 */
  const kb0 = await readGeom();
  await page.focus('.dfai-header');
  const headerFocused = await page.evaluate(() => document.activeElement === document.querySelector('.dfai-header'));
  await page.keyboard.press('ArrowLeft');
  await sleep(100);
  const kb1 = await readGeom();
  await page.keyboard.press('ArrowUp');
  await sleep(100);
  const kb2 = await readGeom();
  check(
    '标题栏聚焦后方向键整组移动窗口与悬浮球，相对位置保持',
    headerFocused &&
      Math.abs((kb1.panel.left - kb0.panel.left) - (-16)) <= 1 && Math.abs(kb1.ball.left - kb0.ball.left - (-16)) <= 1 &&
      Math.abs(kb1.panel.top - kb0.panel.top) <= 1 &&
      Math.abs((kb2.panel.top - kb1.panel.top) - (-16)) <= 1 && Math.abs(kb2.ball.top - kb1.ball.top - (-16)) <= 1 &&
      relClose(kb2, kb0) && kb2.open,
    JSON.stringify({ focused: headerFocused, kb0: kb0.panel, kb1: kb1.panel, kb2: kb2.panel, ball0: kb0.ball, ball2: kb2.ball }),
  );
  await page.focus('#dfaiBall');
  await page.keyboard.press('ArrowLeft');
  await sleep(100);
  const kb3 = await readGeom();
  check(
    '悬浮球聚焦后方向键整组移动，窗口同步平移',
    Math.abs((kb3.ball.left - kb2.ball.left) - (-16)) <= 1 && Math.abs((kb3.panel.left - kb2.panel.left) - (-16)) <= 1 && relClose(kb3, kb2),
    JSON.stringify({ before: kb2.panel, after: kb3.panel }),
  );
  await page.focus('.dfai-head-actions button[aria-label="设置"]');
  const kbBtn0 = await readGeom();
  await page.keyboard.press('ArrowLeft');
  await sleep(100);
  const kbBtn1 = await readGeom();
  check(
    '头部按钮聚焦时方向键不会误移动窗口',
    Math.abs(kbBtn1.panel.left - kbBtn0.panel.left) <= 1 && Math.abs(kbBtn1.ball.left - kbBtn0.ball.left) <= 1,
    JSON.stringify({ before: kbBtn0.panel, after: kbBtn1.panel }),
  );
  await page.focus('.dfai-resize-handle');
  const kbResize0 = await readGeom();
  const handleSide = await page.evaluate(() => { const p = document.getElementById('dfaiPanel'); return p.dataset.resizeX + '-' + p.dataset.resizeY; });
  await page.keyboard.press('ArrowUp');
  await sleep(120);
  const kbResize1 = await readGeom();
  const handleDir = handleSide.endsWith('-top') ? -16 : 16;
  check(
    '缩放把手方向键微调尺寸时悬浮球位置保持不变',
    Math.abs((kbResize1.panel.height - kbResize0.panel.height) - (handleSide.endsWith('-top') ? 16 : -16)) <= 2 &&
      Math.abs(kbResize1.ball.left - kbResize0.ball.left) <= 1 && Math.abs(kbResize1.ball.top - kbResize0.ball.top) <= 1 &&
      Math.abs(kbResize1.panel.top - kbResize0.panel.top - (handleSide.endsWith('-top') ? -16 : 0)) <= 2,
    JSON.stringify({ side: handleSide, dir: handleDir, before: { panel: kbResize0.panel, ball: kbResize0.ball }, after: { panel: kbResize1.panel, ball: kbResize1.ball } }),
  );
  await page.keyboard.press('ArrowDown');
  await sleep(100);

  /* 7) 视口 resize：保持绑定、留在视口内；恢复视口后回到原偏好位置 */
  const resizeBefore = await readGeom();
  await page.setViewport({ width: 800, height: 640, deviceScaleFactor: 1 });
  await sleep(320);
  const resizeSmall = await readGeom();
  check(
    '视口缩小到 800×640 时窗口与球仍留在视口内且绑定关系保持',
    resizeSmall.open && inViewport(resizeSmall) && anchorClose(resizeSmall, resizeBefore) &&
      resizeSmall.panel.width <= resizeBefore.panel.width + 1 && resizeSmall.panel.height <= resizeBefore.panel.height + 1,
    JSON.stringify({ before: { panel: resizeBefore.panel, ball: resizeBefore.ball, relX: resizeBefore.relX, gapTop: resizeBefore.gapTop, gapRight: resizeBefore.gapRight }, after: { panel: resizeSmall.panel, ball: resizeSmall.ball, relX: resizeSmall.relX, gapTop: resizeSmall.gapTop, gapRight: resizeSmall.gapRight } }),
  );
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await sleep(320);
  const resizeRestored = await readGeom();
  check(
    '视口恢复后窗口与球回到原绑定位置且相对位置保持',
    Math.abs(resizeRestored.panel.left - resizeBefore.panel.left) <= 2 && Math.abs(resizeRestored.panel.top - resizeBefore.panel.top) <= 2 &&
      Math.abs(resizeRestored.panel.width - resizeBefore.panel.width) <= 2 && Math.abs(resizeRestored.panel.height - resizeBefore.panel.height) <= 2 &&
      Math.abs(resizeRestored.ball.left - resizeBefore.ball.left) <= 2 && Math.abs(resizeRestored.ball.top - resizeBefore.ball.top) <= 2 &&
      relClose(resizeRestored, resizeBefore),
    JSON.stringify({ before: { panel: resizeBefore.panel, ball: resizeBefore.ball }, after: { panel: resizeRestored.panel, ball: resizeRestored.ball } }),
  );

  /* 8) 刷新持久化：新绑定字段 + 降级 right/bottom 快照 */
  const saved = await readGeom();
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await wait(() => !!document.getElementById('dfaiBall'), '刷新后悬浮球重新挂载', 60000);
  await page.waitForFunction(() => !document.getElementById('app-loading'), { timeout: 300000, polling: 200 });
  await sleep(500);
  const reloadClosed = await readGeom();
  await page.click('#dfaiBall');
  await wait(() => !document.getElementById('dfaiPanel').hidden, '刷新后打开面板');
  await sleep(260);
  const reloaded = await readGeom();
  check(
    '刷新后绑定位置持久化：窗口与球恢复原位且相对位置保持',
    Math.abs(reloadClosed.ball.left - saved.ball.left) <= 2 && Math.abs(reloadClosed.ball.top - saved.ball.top) <= 2 &&
      Math.abs(reloaded.panel.left - saved.panel.left) <= 2 && Math.abs(reloaded.panel.top - saved.panel.top) <= 2 &&
      Math.abs(reloaded.panel.width - saved.panel.width) <= 2 && Math.abs(reloaded.panel.height - saved.panel.height) <= 2 &&
      Math.abs(reloaded.ball.left - saved.ball.left) <= 2 && Math.abs(reloaded.ball.top - saved.ball.top) <= 2 &&
      relClose(reloaded, saved) &&
      reloaded.prefs.panelLeft != null && reloaded.prefs.panelTop != null && reloaded.prefs.anchorX === 'right' && reloaded.prefs.anchorY === 'bottom' &&
      reloaded.prefs.ballGapX != null && reloaded.prefs.ballGapY != null &&
      Math.abs(reloaded.prefs.right - (1440 - reloaded.ball.right)) <= 2 && Math.abs(reloaded.prefs.bottom - (900 - reloaded.ball.bottom)) <= 2,
    JSON.stringify({ saved: { panel: saved.panel, ball: saved.ball, relX: saved.relX, relY: saved.relY }, reloaded: { panel: reloaded.panel, ball: reloaded.ball, relX: reloaded.relX, relY: reloaded.relY, prefs: reloaded.prefs } }),
  );

  /* 9) 恢复默认位置：清掉新绑定字段并回到旧默认贴靠；恢复默认位置与大小也清掉全部布局 */
  const rc = await getBallCenter();
  await page.mouse.click(rc.x, rc.y, { button: 'right' });
  await wait(() => { const m = document.querySelector('.dfai-context-menu'); return m && !m.hidden; }, '绑定后右键菜单');
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('.dfai-context-item')).find((n) => n.textContent.includes('恢复默认位置'));
    if (btn) btn.click();
  });
  await sleep(220);
  const resetPos = await readGeom();
  const resetRightGap = 1440 - resetPos.ball.right;
  const resetBottomGap = 900 - resetPos.ball.bottom;
  check(
    '右键恢复默认位置清掉绑定字段，球回默认右下、窗口按旧版贴靠在球上方',
    resetPos.prefs.panelLeft === null && resetPos.prefs.panelTop === null && resetPos.prefs.anchorX === null && resetPos.prefs.anchorY === null &&
      resetPos.prefs.ballGapX === null && resetPos.prefs.ballGapY === null && resetPos.prefs.right === null && resetPos.prefs.bottom === null &&
      Math.abs(resetRightGap - 16) <= 2 && Math.abs(resetBottomGap - 86) <= 2 &&
      Math.abs(resetPos.gapTop - 8) <= 2 && Math.abs(resetPos.gapRight) <= 2 && resetPos.open,
    JSON.stringify({ panel: resetPos.panel, ball: resetPos.ball, rightGap: resetRightGap, bottomGap: resetBottomGap, gapTop: resetPos.gapTop, gapRight: resetPos.gapRight, prefs: resetPos.prefs }),
  );
  const rb = await getBallCenter();
  await page.mouse.move(rb.x, rb.y);
  await page.mouse.down();
  await page.mouse.move(rb.x - 180, rb.y - 90, { steps: 8 });
  await page.mouse.up();
  await sleep(180);
  const rebound = await readGeom();
  await page.click('.dfai-head-actions button[aria-label="设置"]');
  await wait(() => !document.querySelector('.dfai-settings-view').hidden, '再次绑定后进入设置');
  await sleep(120);
  await page.click('.dfai-ball-reset');
  await sleep(240);
  const resetAll = await readGeom();
  check(
    '设置里恢复默认位置与大小会清掉新绑定字段并回到默认几何',
    rebound.prefs.panelLeft != null &&
      resetAll.prefs.panelLeft === null && resetAll.prefs.panelTop === null && resetAll.prefs.anchorX === null && resetAll.prefs.anchorY === null &&
      resetAll.prefs.ballGapX === null && resetAll.prefs.ballGapY === null && resetAll.prefs.right === null && resetAll.prefs.bottom === null &&
      resetAll.prefs.size === null && resetAll.prefs.panelWidth === null && resetAll.prefs.panelHeight === null &&
      Math.abs(resetAll.panel.width - 400) <= 2 && Math.abs(resetAll.panel.height - 680) <= 2 &&
      Math.abs((1440 - resetAll.ball.right) - 16) <= 2 && Math.abs(resetAll.gapTop - 8) <= 2,
    JSON.stringify({ reboundPrefs: rebound.prefs, resetPrefs: resetAll.prefs, panel: resetAll.panel, ball: resetAll.ball }),
  );

  /* 10) 旧版 localStorage 兼容：只含 right/bottom 的旧偏好仍按旧贴靠算法落位 */
  const legacyPrefs = { hidden: false, size: null, right: 100, bottom: 120, panelWidth: 420, panelHeight: 500 };
  await page.evaluate((value) => localStorage.setItem('dfae.ai.ball.v1', JSON.stringify(value)), legacyPrefs);
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await wait(() => !!document.getElementById('dfaiBall'), '旧偏好刷新后悬浮球挂载', 60000);
  await page.waitForFunction(() => !document.getElementById('app-loading'), { timeout: 300000, polling: 200 });
  await sleep(500);
  const legacyClosed = await page.evaluate(() => ({ ball: document.getElementById('dfaiBall').getBoundingClientRect().toJSON(), panelHidden: document.getElementById('dfaiPanel').hidden }));
  check(
    '旧版 localStorage(仅 right/bottom)兼容：悬浮球按旧坐标落位',
    legacyClosed.panelHidden && Math.abs((1440 - legacyClosed.ball.right) - 100) <= 2 && Math.abs((900 - legacyClosed.ball.bottom) - 120) <= 2 && Math.round(legacyClosed.ball.width) === 44,
    JSON.stringify(legacyClosed),
  );
  await page.click('#dfaiBall');
  await wait(() => !document.getElementById('dfaiPanel').hidden, '旧偏好打开面板');
  await sleep(260);
  const legacyOpen = await readGeom();
  check(
    '旧版数据打开面板按旧版贴靠：面板在球上方、右边对齐、尺寸沿用旧偏好',
    Math.abs(legacyOpen.panel.width - 420) <= 2 && Math.abs(legacyOpen.panel.height - 500) <= 2 &&
      Math.abs(legacyOpen.gapTop - 8) <= 2 && Math.abs(legacyOpen.gapRight) <= 2 &&
      Math.abs(legacyOpen.panel.top - 228) <= 2 && Math.abs(legacyOpen.panel.left - 920) <= 2,
    JSON.stringify({ panel: legacyOpen.panel, ball: legacyOpen.ball, gapTop: legacyOpen.gapTop, gapRight: legacyOpen.gapRight }),
  );

  /* 页面级错误统计 */
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(String(e))); // 捕获时已晚，仅保留结构；下面用 DOM 断言为主

} catch (err) {
  check('测试脚本未抛异常', false, err && err.stack ? err.stack : String(err));
} finally {
  try { await page.close(); } catch (e) {}
  try { await browser.close(); } catch (e) {}
  if (server) await new Promise((r) => server.close(r));
}

console.log(checks.join('\n'));
console.log('\n' + (failures ? 'FAILED ' + failures + ' 项' : '全部通过：' + checks.length + ' 项') + '；截图在 ' + SHOTS);
if (failures) process.exitCode = 1;
