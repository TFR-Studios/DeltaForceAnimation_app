/* ============================================================================
 * 登录 / 授权云控服务(electron/auth.cjs)
 * ----------------------------------------------------------------------------
 * 渲染进程通过 preload.cjs 暴露的 window.dfaeAuth 调用这里;令牌只保存在主进程,
 * 页面拿不到 token,也无法调用任意 IPC。
 *
 * 存储:<userData>/auth-state.json
 *   - deviceId: 本机随机 ID(登录与心跳时一起上报)
 *   - session:  登录会话(优先用 safeStorage 加密)
 *
 * 后端地址默认 https://auth.tfr-studio.top,可用环境变量 DFAE_AUTH_API_BASE 覆盖
 * (本地调试时可指向 http://127.0.0.1:8787)。
 * ========================================================================== */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { safeStorage } = require('electron');

const DEFAULT_API_BASE = 'https://auth.tfr-studio.top';
/* 验证码接口要等 Worker 调完 Resend 才返回；走代理/VPN 时首次连接可能较慢，单独放宽到 60 秒。 */
const SEND_TIMEOUT_MS = 60000;
const REQUEST_TIMEOUT_MS = 20000;

function createAuthService({ app, ipcMain, net, log }) {
  const apiBase = String(process.env.DFAE_AUTH_API_BASE || DEFAULT_API_BASE).replace(/\/+$/, '');
  const userData = app.getPath('userData');
  const stateFile = path.join(userData, 'auth-state.json');
  const writeLog = typeof log === 'function' ? log : () => {};

  let state = loadState();

  function loadState() {
    let data = {};
    try {
      const raw = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) data = raw;
    } catch { /* 首次启动 / 文件损坏 */ }
    if (typeof data.deviceId !== 'string' || !data.deviceId) {
      data.deviceId = crypto.randomUUID();
    }
    return data;
  }

  function saveState() {
    try {
      fs.mkdirSync(userData, { recursive: true });
      fs.writeFileSync(stateFile, JSON.stringify(state), { mode: 0o600 });
    } catch (err) {
      writeLog('warn', '保存登录状态失败', err && err.message ? err.message : String(err));
    }
  }

  function saveSession(session) {
    if (!session || !session.token) {
      delete state.session;
      saveState();
      return;
    }
    const plain = JSON.stringify({ token: session.token, email: session.email || '', qq: session.qq || '' });
    try {
      if (safeStorage && safeStorage.isEncryptionAvailable()) {
        state.session = { enc: true, data: safeStorage.encryptString(plain).toString('base64') };
        saveState();
        return;
      }
    } catch (err) {
      writeLog('warn', '加密保存登录会话失败，回退为普通存储', err && err.message ? err.message : String(err));
    }
    state.session = { enc: false, token: session.token, email: session.email || '', qq: session.qq || '' };
    saveState();
  }

  function loadSession() {
    const stored = state.session;
    if (!stored || typeof stored !== 'object') return null;
    try {
      if (stored.enc === true && typeof stored.data === 'string') {
        const raw = safeStorage.decryptString(Buffer.from(stored.data, 'base64'));
        const obj = JSON.parse(raw);
        return obj && typeof obj.token === 'string' && obj.token ? obj : null;
      }
      if (typeof stored.token === 'string' && stored.token) {
        return { token: stored.token, email: stored.email || '', qq: stored.qq || '' };
      }
    } catch (err) {
      writeLog('warn', '读取登录会话失败，已按未登录处理', err && err.message ? err.message : String(err));
    }
    return null;
  }

  async function postJson(pathname, payload, timeoutMs = REQUEST_TIMEOUT_MS) {
    const controller = new AbortController();
    const startedAt = Date.now();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await net.fetch(apiBase + pathname, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {}),
        signal: controller.signal,
      });
      let data = {};
      try { data = await res.json(); } catch { data = {}; }
      return { status: res.status, data: data && typeof data === 'object' ? data : {} };
    } catch (err) {
      const message = err && err.name === 'AbortError'
        ? '请求超时'
        : String((err && err.message) || err || '未知错误');
      return { status: 0, error: message };
    } finally {
      clearTimeout(timer);
      const elapsed = Date.now() - startedAt;
      if (elapsed > 5000) writeLog('info', '授权接口响应较慢', pathname + ' · ' + elapsed + 'ms');
    }
  }

  function normalizeEmail(raw) {
    return String(raw == null ? '' : raw).trim().toLowerCase();
  }

  function validateEmail(email) {
    return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email) && email.length <= 254;
  }

  async function sendCode(rawEmail) {
    const email = normalizeEmail(rawEmail);
    if (!validateEmail(email)) {
      return { ok: false, code: 'INVALID_EMAIL', error: '请输入正确的邮箱地址（如 123456@qq.com）' };
    }
    const res = await postJson('/api/send-code', { email, deviceId: state.deviceId }, SEND_TIMEOUT_MS);
    if (res.status === 0) {
      writeLog('warn', '发送验证码失败：网络不可用', res.error);
      const timedOut = res.error === '请求超时';
      return {
        ok: false,
        network: true,
        timeout: timedOut,
        error: timedOut ? '请求超时，验证码可能已发出，请先查看邮箱（60 秒后可重发）' : '无法连接验证服务：' + res.error,
      };
    }
    const data = res.data;
    if (res.status >= 200 && res.status < 300 && data.ok) {
      return {
        ok: true,
        message: data.message || '验证码已发送，请查收邮箱',
        expiresIn: data.expiresIn || 600,
        devCode: typeof data.devCode === 'string' ? data.devCode : '',
      };
    }
    return {
      ok: false,
      status: res.status,
      code: data.code || '',
      locked: data.locked === true,
      reason: data.reason || '',
      error: data.error || '验证码发送失败',
    };
  }

  async function verifyCode(rawEmail, rawCode) {
    const email = normalizeEmail(rawEmail);
    const code = String(rawCode == null ? '' : rawCode).trim();
    if (!validateEmail(email)) return { ok: false, code: 'INVALID_EMAIL', error: '邮箱格式不正确' };
    if (!/^\d{6}$/.test(code)) return { ok: false, code: 'INVALID_CODE', error: '请输入 6 位数字验证码' };
    const res = await postJson('/api/verify-code', { email, code, deviceId: state.deviceId });
    if (res.status === 0) {
      writeLog('warn', '登录请求失败：网络不可用', res.error);
      return { ok: false, network: true, error: '无法连接验证服务：' + res.error };
    }
    const data = res.data;
    if (res.status >= 200 && res.status < 300 && data.ok && data.token) {
      saveSession({ token: data.token, email: data.email || email, qq: data.qq || '' });
      writeLog('info', 'QQ 邮箱登录成功', (data.email || email) + (data.qq ? ' · QQ ' + data.qq : ''));
      return { ok: true, email: data.email || email, qq: data.qq || '', status: 'active' };
    }
    if (data.locked === true || res.status === 423) {
      writeLog('warn', '登录被拒绝：账号已锁定', email + ' · ' + (data.reason || data.error || ''));
    }
    return {
      ok: false,
      status: res.status,
      code: data.code || '',
      locked: data.locked === true || res.status === 423,
      reason: data.reason || '',
      error: data.error || '登录失败',
    };
  }

  function getSession() {
    const session = loadSession();
    return session ? { email: session.email || '', qq: session.qq || '' } : null;
  }

  async function check() {
    const session = loadSession();
    if (!session) return { ok: false, code: 'NO_SESSION', error: '尚未登录' };
    const res = await postJson('/api/check', { token: session.token, deviceId: state.deviceId });
    if (res.status === 0) {
      return { ok: false, network: true, error: '无法连接验证服务：' + res.error };
    }
    const data = res.data;
    if (res.status >= 200 && res.status < 300 && data.ok) {
      return { ok: true, email: data.email || session.email, qq: data.qq || session.qq || '', status: 'active' };
    }
    if (data.locked === true || res.status === 423) {
      writeLog('warn', '授权校验：账号已被锁定', (data.email || session.email) + ' · ' + (data.reason || ''));
      return {
        ok: false,
        status: res.status,
        code: 'LOCKED',
        locked: true,
        email: data.email || session.email,
        reason: data.reason || '',
        error: data.error || '该账号已被锁定',
      };
    }
    if (res.status === 401 || res.status === 403 || data.code === 'INVALID_SESSION') {
      saveSession(null);
      writeLog('warn', '登录会话已失效', data.error || 'INVALID_SESSION');
      return { ok: false, status: res.status, code: 'INVALID_SESSION', error: data.error || '登录已失效，请重新登录' };
    }
    return { ok: false, status: res.status, code: data.code || '', error: data.error || '授权校验失败' };
  }

  async function logout() {
    const session = loadSession();
    if (session && session.token) {
      await postJson('/api/logout', { token: session.token });
    }
    saveSession(null);
    writeLog('info', '已退出登录');
    return { ok: true };
  }

  ipcMain.handle('dfae:auth-send-code', (_event, arg) => sendCode(arg && arg.email));
  ipcMain.handle('dfae:auth-verify-code', (_event, arg) => verifyCode(arg && arg.email, arg && arg.code));
  ipcMain.handle('dfae:auth-get-session', () => getSession());
  ipcMain.handle('dfae:auth-check', () => check());
  ipcMain.handle('dfae:auth-logout', () => logout());

  return { apiBase, sendCode, verifyCode, getSession, check, logout };
}

module.exports = { createAuthService };
