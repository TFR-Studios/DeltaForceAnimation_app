/* ============================================================================
 * TFR Studio · QQ 邮箱验证码登录 / 授权云控 Worker
 * ----------------------------------------------------------------------------
 * 路由：
 *   POST /api/send-code      { email }                      发送 6 位验证码
 *   POST /api/verify-code    { email, code, deviceId? }     校验并登录
 *   POST /api/check          { token }                      软件启动 / 心跳校验
 *   POST /api/logout         { token }                      退出登录
 *   GET  /api/health                                        健康检查
 *   GET  /admin                                             管理员后台页面
 *   GET  /api/admin/users                                   用户列表（需管理员令牌）
 *   POST /api/admin/lock     { email, locked, reason? }     锁定 / 解锁
 *
 * KV 键：
 *   code:<email>      验证码（只存哈希，10 分钟过期）
 *   user:<email>      用户资料 / 状态 / IP 历史
 *   sess:<token>      登录会话（30 天）
 *   cooldown:<email>  发送冷却 60 秒
 *   day:<email>:<date> / iphour:<ip>:<hour> 发送频率限制
 *
 * 说明：免费 KV 最终一致，锁定的全网生效可能有最多约 60 秒延迟；
 * 对独立软件的小规模授权足够，用户量上来后建议换 D1 / Durable Objects。
 * ========================================================================== */
import adminHtml from './admin.js';

const CODE_TTL_SEC = 600;
const SESSION_TTL_SEC = 30 * 24 * 60 * 60;
const MAX_CODE_ATTEMPTS = 5;

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};
const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
  'access-control-allow-headers': 'Content-Type, Authorization, X-Device-Id',
};

const enc = new TextEncoder();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...CORS_HEADERS } });
}

function html(body, status = 200) {
  return new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

function bytesToHex(bytes) {
  return Array.from(new Uint8Array(bytes)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomHex(byteLength = 32) {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return bytesToHex(digest);
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function normalizeEmail(raw) {
  return String(raw == null ? '' : raw).trim().toLowerCase();
}

function isValidEmail(email) {
  if (!email || email.length > 254) return false;
  return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email);
}

function isAllowedEmail(email, env) {
  if (!isValidEmail(email)) return false;
  const raw = String(env.ALLOWED_EMAIL_DOMAINS || 'qq.com,foxmail.com').trim().toLowerCase();
  if (!raw || raw === '*') return true;
  const domain = email.slice(email.lastIndexOf('@') + 1);
  return raw.split(',').map((s) => s.trim()).filter(Boolean).includes(domain);
}

function qqOfEmail(email) {
  const m = /^(\d{5,12})@qq\.com$/.exec(email);
  return m ? m[1] : '';
}

function clientIp(request) {
  const direct = request.headers.get('CF-Connecting-IP');
  if (direct) return direct.trim();
  const forwarded = request.headers.get('X-Forwarded-For') || '';
  return (forwarded.split(',')[0] || '').trim() || 'unknown';
}

function deviceIdOf(request, body) {
  const raw = (body && body.deviceId) || request.headers.get('X-Device-Id') || '';
  return String(raw).slice(0, 128);
}

async function readJson(request) {
  try {
    const data = await request.json();
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => (
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'
  ));
}

/* ---------------------------------------------------------------------------
 * 邮件发送：支持 Resend / Brevo（都是 HTTP API，适合 Worker）
 * ------------------------------------------------------------------------- */
function mailProvider(env) {
  const explicit = String(env.MAIL_PROVIDER || '').trim().toLowerCase();
  if (explicit) return explicit;
  if (env.RESEND_API_KEY) return 'resend';
  if (env.BREVO_API_KEY) return 'brevo';
  if (env.EMAIL && typeof env.EMAIL.send === 'function') return 'cloudflare';
  return '';
}

async function sendMail(env, { to, code }) {
  const provider = mailProvider(env);
  const fromAddress = String(env.MAIL_FROM_ADDRESS || 'login@tfr-studio.top');
  const fromName = String(env.MAIL_FROM_NAME || 'TFR Studio');
  const subject = 'TFR Studio 登录验证码：' + code;
  const text = [
    '你的 TFR Studio 登录验证码是：' + code,
    '',
    '验证码 10 分钟内有效。如果这不是你本人的操作，请忽略这封邮件。',
  ].join('\n');
  const htmlBody = [
    '<div style="font-family:Segoe UI,Microsoft YaHei,sans-serif;line-height:1.7;color:#242424">',
    '<p>TFR Studio 登录验证码：</p>',
    '<p style="font-size:28px;font-weight:700;letter-spacing:6px;margin:12px 0">' + escapeHtml(code) + '</p>',
    '<p>验证码 10 分钟内有效。如果这不是你本人的操作，请忽略这封邮件。</p>',
    '</div>',
  ].join('');

  if (provider === 'debug') return;
  if (provider === 'resend') {
    if (!env.RESEND_API_KEY) throw new Error('RESEND_API_KEY 未配置');
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + env.RESEND_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromName + ' <' + fromAddress + '>',
        to: [to],
        subject,
        text,
        html: htmlBody,
      }),
    });
    if (!res.ok) throw new Error('Resend HTTP ' + res.status + ': ' + (await res.text()).slice(0, 300));
    return;
  }
  if (provider === 'cloudflare') {
    /* Cloudflare Email Sending 绑定：wrangler.toml 里的 [[send_email]] name = "EMAIL"。
     * 注意：Workers Free 套餐只能发给账号内已验证的目标地址；任意收件人需要 Workers Paid
     * 或改用 Resend / Brevo 的免费额度。 */
    if (!env.EMAIL || typeof env.EMAIL.send !== 'function') throw new Error('EMAIL 绑定未配置');
    const result = await env.EMAIL.send({
      from: { name: fromName, email: fromAddress },
      to,
      subject,
      text,
      html: htmlBody,
    });
    if (result && result.error) throw new Error('Cloudflare Email: ' + JSON.stringify(result.error).slice(0, 300));
    return;
  }
  if (provider === 'brevo') {
    if (!env.BREVO_API_KEY) throw new Error('BREVO_API_KEY 未配置');
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': env.BREVO_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: fromName, email: fromAddress },
        to: [{ email: to }],
        subject,
        textContent: text,
        htmlContent: htmlBody,
      }),
    });
    if (!res.ok) throw new Error('Brevo HTTP ' + res.status + ': ' + (await res.text()).slice(0, 300));
    return;
  }
  throw new Error('邮件服务未配置：请设置 RESEND_API_KEY 或 BREVO_API_KEY');
}

/* ---------------------------------------------------------------------------
 * 频率限制
 * ------------------------------------------------------------------------- */
async function bumpCounter(env, key, ttl) {
  const current = Number((await env.AUTH_KV.get(key)) || 0);
  await env.AUTH_KV.put(key, String(current + 1), { expirationTtl: ttl });
  return current + 1;
}

function utcDateKey(now) {
  return new Date(now).toISOString().slice(0, 10);
}

/* ---------------------------------------------------------------------------
 * 业务路由
 * ------------------------------------------------------------------------- */
async function handleSendCode(request, env, ctx) {
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  if (!isAllowedEmail(email, env)) {
    return json({ ok: false, code: 'INVALID_EMAIL', error: '请输入正确的 QQ 邮箱（如 123456@qq.com）' }, 400);
  }
  const ip = clientIp(request);

  const userRaw = await env.AUTH_KV.get('user:' + email);
  if (userRaw) {
    try {
      const user = JSON.parse(userRaw);
      if (user.status === 'locked') {
        return json({ ok: false, code: 'LOCKED', locked: true, error: '该账号已被锁定', reason: user.reason || '' }, 423);
      }
    } catch { /* 损坏的记录按新用户处理 */ }
  }

  if (await env.AUTH_KV.get('cooldown:' + email)) {
    return json({ ok: false, code: 'COOLDOWN', error: '验证码发送太频繁，请 60 秒后再试' }, 429);
  }
  const now = Date.now();
  const hourKey = 'iphour:' + ip + ':' + Math.floor(now / 3600000);
  if (Number((await env.AUTH_KV.get(hourKey)) || 0) >= 20) {
    return json({ ok: false, code: 'IP_LIMIT', error: '当前网络发送次数过多，请稍后再试' }, 429);
  }
  const dayKey = 'day:' + email + ':' + utcDateKey(now);
  if (Number((await env.AUTH_KV.get(dayKey)) || 0) >= 10) {
    return json({ ok: false, code: 'DAY_LIMIT', error: '该邮箱今日验证码次数已达上限' }, 429);
  }

  const codeBytes = new Uint32Array(1);
  crypto.getRandomValues(codeBytes);
  const code = String(100000 + (codeBytes[0] % 900000));
  const salt = randomHex(16);
  const hash = await sha256Hex(email + '|' + code + '|' + salt);
  const devMode = String(env.DEV_MODE || '').toLowerCase() === 'true';

  await env.AUTH_KV.put('code:' + email, JSON.stringify({
    hash,
    salt,
    exp: now + CODE_TTL_SEC * 1000,
    attempts: 0,
    ip,
  }), { expirationTtl: CODE_TTL_SEC });
  await env.AUTH_KV.put('cooldown:' + email, '1', { expirationTtl: 60 });
  await bumpCounter(env, hourKey, 3600);
  await bumpCounter(env, dayKey, 86400);

  if (devMode) {
    console.log('[auth] DEV_MODE 验证码', email, code);
  } else {
    /* 先落验证码再发信；最多等 1.2 秒，超过就交给 waitUntil 后台继续。
     * 这样客户端不用等 Resend 的完整响应，弱网/代理下也不会轻易超时；
     * 如果后台发信失败，会把验证码和冷却一起清掉，用户可立刻重试。 */
    const mailPromise = sendMail(env, { to: email, code });
    let outcome;
    try {
      outcome = await Promise.race([
        mailPromise.then(() => 'ok'),
        new Promise((resolve) => setTimeout(() => resolve('pending'), 1200)),
      ]);
    } catch (err) {
      console.error('[auth] 发送验证码失败:', err && err.message ? err.message : err);
      await env.AUTH_KV.delete('code:' + email);
      await env.AUTH_KV.delete('cooldown:' + email);
      return json({ ok: false, code: 'MAIL_FAILED', error: '验证码邮件发送失败，请稍后重试' }, 502);
    }
    if (outcome === 'pending') {
      const cleanupOnError = async (err) => {
        console.error('[auth] 后台发送验证码失败:', err && err.message ? err.message : err);
        try {
          await env.AUTH_KV.delete('code:' + email);
          await env.AUTH_KV.delete('cooldown:' + email);
        } catch { /* 忽略清理失败 */ }
      };
      if (ctx && typeof ctx.waitUntil === 'function') {
        ctx.waitUntil(mailPromise.catch(cleanupOnError));
      } else {
        try { await mailPromise; } catch (err) { await cleanupOnError(err); }
      }
    }
  }

  return json({
    ok: true,
    message: '验证码已发送，请查收 QQ 邮箱（可能在垃圾箱）',
    expiresIn: CODE_TTL_SEC,
    ...(devMode ? { devCode: code } : {}),
  });
}

async function handleVerifyCode(request, env) {
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  const code = String(body.code == null ? '' : body.code).trim();
  if (!isAllowedEmail(email, env)) {
    return json({ ok: false, code: 'INVALID_EMAIL', error: '邮箱格式不正确' }, 400);
  }
  if (!/^\d{6}$/.test(code)) {
    return json({ ok: false, code: 'INVALID_CODE', error: '请输入 6 位数字验证码' }, 400);
  }
  const codeKey = 'code:' + email;
  const rawCode = await env.AUTH_KV.get(codeKey);
  if (!rawCode) {
    return json({ ok: false, code: 'CODE_EXPIRED', error: '验证码不存在或已过期，请重新发送' }, 400);
  }
  let record;
  try { record = JSON.parse(rawCode); } catch { record = null; }
  if (!record || !record.hash || !record.salt || !record.exp || record.exp < Date.now()) {
    await env.AUTH_KV.delete(codeKey);
    return json({ ok: false, code: 'CODE_EXPIRED', error: '验证码已过期，请重新发送' }, 400);
  }
  const candidate = await sha256Hex(email + '|' + code + '|' + record.salt);
  if (!timingSafeEqual(candidate, record.hash)) {
    const attempts = Number(record.attempts || 0) + 1;
    if (attempts >= MAX_CODE_ATTEMPTS) {
      await env.AUTH_KV.delete(codeKey);
      return json({ ok: false, code: 'CODE_INVALID', error: '验证码错误次数过多，请重新发送' }, 401);
    }
    record.attempts = attempts;
    const ttl = Math.max(60, Math.ceil((record.exp - Date.now()) / 1000));
    await env.AUTH_KV.put(codeKey, JSON.stringify(record), { expirationTtl: ttl });
    return json({ ok: false, code: 'CODE_INVALID', error: '验证码不正确' }, 401);
  }

  await env.AUTH_KV.delete(codeKey);

  const userKey = 'user:' + email;
  const userRaw = await env.AUTH_KV.get(userKey);
  let user = null;
  if (userRaw) {
    try { user = JSON.parse(userRaw); } catch { user = null; }
  }
  if (user && user.status === 'locked') {
    return json({ ok: false, code: 'LOCKED', locked: true, error: '该账号已被锁定', reason: user.reason || '' }, 423);
  }

  const now = Date.now();
  const ip = clientIp(request);
  const deviceId = deviceIdOf(request, body);
  if (!user) {
    user = { email, qq: qqOfEmail(email), status: 'active', createdAt: now, ips: [] };
  }
  user.email = email;
  user.qq = user.qq || qqOfEmail(email);
  user.status = 'active';
  user.lastLoginAt = now;
  user.lastIp = ip;
  user.lastDevice = deviceId;
  user.loginCount = Number(user.loginCount || 0) + 1;
  user.updatedAt = now;
  user.ips = Array.isArray(user.ips) ? user.ips : [];
  user.ips.unshift({ ip, at: now, device: deviceId });
  user.ips = user.ips.slice(0, 20);
  await env.AUTH_KV.put(userKey, JSON.stringify(user));

  const token = randomHex(32);
  await env.AUTH_KV.put('sess:' + token, JSON.stringify({
    email,
    deviceId,
    createdAt: now,
  }), { expirationTtl: SESSION_TTL_SEC });

  return json({
    ok: true,
    token,
    email,
    qq: user.qq || '',
    status: 'active',
    message: '登录成功',
  });
}

async function handleCheck(request, env) {
  const body = await readJson(request);
  const token = String(body.token || '').trim();
  if (!token) return json({ ok: false, code: 'INVALID_SESSION', error: '登录已失效，请重新登录' }, 401);
  const rawSess = await env.AUTH_KV.get('sess:' + token);
  if (!rawSess) return json({ ok: false, code: 'INVALID_SESSION', error: '登录已失效，请重新登录' }, 401);
  let sess;
  try { sess = JSON.parse(rawSess); } catch { sess = null; }
  if (!sess || !sess.email) return json({ ok: false, code: 'INVALID_SESSION', error: '登录已失效，请重新登录' }, 401);

  const userRaw = await env.AUTH_KV.get('user:' + sess.email);
  if (!userRaw) return json({ ok: false, code: 'INVALID_SESSION', error: '用户不存在，请重新登录' }, 401);
  let user;
  try { user = JSON.parse(userRaw); } catch { return json({ ok: false, code: 'INVALID_SESSION', error: '用户数据异常，请重新登录' }, 401); }

  if (user.status === 'locked') {
    return json({
      ok: false,
      code: 'LOCKED',
      locked: true,
      error: '该账号已被锁定',
      reason: user.reason || '',
      email: user.email || sess.email,
    }, 423);
  }

  const ip = clientIp(request);
  if (ip && ip !== 'unknown' && user.lastIp !== ip) {
    user.lastIp = ip;
    user.lastSeenAt = Date.now();
    user.updatedAt = Date.now();
    user.ips = Array.isArray(user.ips) ? user.ips : [];
    user.ips.unshift({ ip, at: Date.now(), device: deviceIdOf(request, body) || sess.deviceId || '' });
    user.ips = user.ips.slice(0, 20);
    await env.AUTH_KV.put('user:' + sess.email, JSON.stringify(user));
  }

  return json({ ok: true, email: sess.email, qq: user.qq || qqOfEmail(sess.email), status: 'active' });
}

async function handleLogout(request, env) {
  const body = await readJson(request);
  const token = String(body.token || '').trim();
  if (token) await env.AUTH_KV.delete('sess:' + token);
  return json({ ok: true });
}

/* ---------------------------------------------------------------------------
 * 管理员接口
 * ------------------------------------------------------------------------- */
function isAdmin(request, env) {
  if (!env.ADMIN_TOKEN) return false;
  const header = request.headers.get('Authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  return timingSafeEqual(token, String(env.ADMIN_TOKEN));
}

async function listUsers(env) {
  const users = [];
  let cursor;
  do {
    const page = await env.AUTH_KV.list({ prefix: 'user:', cursor });
    for (const key of page.keys) {
      const raw = await env.AUTH_KV.get(key.name);
      if (!raw) continue;
      try {
        const user = JSON.parse(raw);
        if (user && user.email) users.push(user);
      } catch { /* 跳过损坏记录 */ }
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  users.sort((a, b) => Number(b.lastLoginAt || 0) - Number(a.lastLoginAt || 0));
  return users;
}

async function handleAdminLock(request, env) {
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) return json({ ok: false, error: '邮箱格式不正确' }, 400);
  const key = 'user:' + email;
  const raw = await env.AUTH_KV.get(key);
  if (!raw) return json({ ok: false, error: '用户不存在' }, 404);
  let user;
  try { user = JSON.parse(raw); } catch { return json({ ok: false, error: '用户数据损坏' }, 500); }
  const now = Date.now();
  if (body.locked === false) {
    user.status = 'active';
    user.reason = '';
    user.unlockedAt = now;
  } else {
    user.status = 'locked';
    user.reason = String(body.reason || '违反用户协议').slice(0, 300);
    user.lockedAt = now;
  }
  user.updatedAt = now;
  await env.AUTH_KV.put(key, JSON.stringify(user));
  return json({ ok: true, user });
}

/* ---------------------------------------------------------------------------
 * 入口
 * ------------------------------------------------------------------------- */
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    try {
      if (path === '/api/health' && request.method === 'GET') {
        return json({ ok: true, service: 'tfr-auth', time: Date.now(), mailProvider: mailProvider(env) || 'none' });
      }
      if (path === '/api/send-code' && request.method === 'POST') return await handleSendCode(request, env, ctx);
      if (path === '/api/verify-code' && request.method === 'POST') return await handleVerifyCode(request, env);
      if (path === '/api/check' && request.method === 'POST') return await handleCheck(request, env);
      if (path === '/api/logout' && request.method === 'POST') return await handleLogout(request, env);

      if (path === '/admin' || path === '/') return html(adminHtml);
      if (path.startsWith('/api/admin/')) {
        if (!env.ADMIN_TOKEN) return json({ ok: false, error: '管理员令牌未配置' }, 503);
        if (!isAdmin(request, env)) return json({ ok: false, error: '管理员令牌不正确' }, 401);
        if (path === '/api/admin/users' && request.method === 'GET') {
          return json({ ok: true, users: await listUsers(env) });
        }
        if (path === '/api/admin/lock' && request.method === 'POST') return await handleAdminLock(request, env);
      }
      return json({ ok: false, error: 'Not Found' }, 404);
    } catch (err) {
      console.error('[auth] 未处理异常:', err && err.stack ? err.stack : err);
      return json({ ok: false, code: 'SERVER_ERROR', error: '服务暂时不可用，请稍后重试' }, 500);
    }
  },
};
