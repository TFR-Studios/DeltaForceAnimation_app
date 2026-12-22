/* ============================================================================
 * QQ 邮箱验证码登录门禁(src/auth-gate.ts)
 * ----------------------------------------------------------------------------
 * 桌面 Electron 与 Tauri/Android 都启用(window.dfaeAuth 由 preload / dfae-bridge.js 注入);
 * 网页版与自动化自检模式不启用。
 * 流程:
 *   1. 用户协议通过后,检查本地会话;没有会话就显示登录浮层;
 *   2. 发送 6 位邮箱验证码 → 校验 → 主进程保存会话;
 *   3. 登录后每 10 分钟向服务端心跳一次;服务端返回 locked 就弹出不可关闭的锁定遮罩;
 *   4. 断网时,如果 30 分钟内校验成功过,允许短暂离线宽限;超过宽限仍连不上会阻止使用。
 *
 * 页面只通过具名桥方法访问主进程,拿不到 token,也拿不到任意 IPC。
 * ========================================================================== */
import './auth-gate.css';
import { isAgreementAccepted } from './agreement';
import { logs } from './logs';

type AuthResult = {
  ok?: boolean;
  email?: string;
  qq?: string;
  status?: string;
  message?: string;
  error?: string;
  code?: string;
  locked?: boolean;
  reason?: string;
  network?: boolean;
  expiresIn?: number;
  devCode?: string;
};

type SessionInfo = { email: string; qq: string };

type AuthBridge = {
  isDesktop?: boolean;
  sendCode: (email: string) => Promise<AuthResult>;
  verifyCode: (email: string, code: string) => Promise<AuthResult>;
  getSession: () => Promise<SessionInfo | null>;
  check: () => Promise<AuthResult>;
  logout: () => Promise<{ ok?: boolean }>;
  uninstall?: () => Promise<{ ok?: boolean; error?: string }>;
};

type AuthTestHooks = {
  dfaeAuth?: AuthBridge;
  dfaeTestMode?: { skipAgreement?: boolean };
  __DFAE_AUTH_TEST__?: boolean;
};

type AuthDom = {
  overlay: HTMLDivElement;
  dialog: HTMLElement;
  lockIcon: HTMLElement;
  title: HTMLElement;
  loginPanel: HTMLElement;
  blockPanel: HTMLElement;
  blockMessage: HTMLElement;
  blockEmail: HTMLElement;
  blockStatus: HTMLElement;
  retryBtn: HTMLButtonElement;
  logoutBtn: HTMLButtonElement;
  uninstallBtn: HTMLButtonElement;
  emailInput: HTMLInputElement;
  sendBtn: HTMLButtonElement;
  codeInput: HTMLInputElement;
  verifyBtn: HTMLButtonElement;
  status: HTMLElement;
};

const LAST_EMAIL_KEY = 'dfae.auth.lastEmail.v1';
const LAST_OK_KEY = 'dfae.auth.lastOkAt.v1';
const HEARTBEAT_MS = 10 * 60 * 1000;
const OFFLINE_GRACE_MS = 30 * 60 * 1000;
const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;

let bridgeRef: AuthBridge | null = null;
let dom: AuthDom | null = null;
let started = false;
let heartbeatTimer: number | undefined;
let countdownTimer: number | undefined;
let countdown = 0;
let sendingCode = false;
let verifying = false;
let currentEmail = '';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function makeButton(className: string, text: string): HTMLButtonElement {
  const btn = el('button', className, text);
  btn.type = 'button';
  return btn;
}

function errText(e: unknown): string {
  if (e instanceof Error) return e.message || e.name;
  return String(e || '未知错误');
}

function readLastEmail(): string {
  try { return localStorage.getItem(LAST_EMAIL_KEY) || ''; } catch { return ''; }
}

function writeLastEmail(email: string): void {
  try { localStorage.setItem(LAST_EMAIL_KEY, email); } catch { /* 忽略 */ }
}

function readLastOkAt(): number {
  try { return Number(localStorage.getItem(LAST_OK_KEY) || 0) || 0; } catch { return 0; }
}

function writeLastOkAt(): void {
  try { localStorage.setItem(LAST_OK_KEY, String(Date.now())); } catch { /* 忽略 */ }
}

function clearLastOkAt(): void {
  try { localStorage.removeItem(LAST_OK_KEY); } catch { /* 忽略 */ }
}

function isMobileShell(): boolean {
  const w = window as unknown as { __DFAE_MOBILE__?: boolean };
  return w.__DFAE_MOBILE__ === true || document.documentElement.dataset.ui === 'mobile';
}

function isAutomationSkipped(w: AuthTestHooks): boolean {
  try {
    if (w.dfaeTestMode && w.dfaeTestMode.skipAgreement === true) return true;
    if (w.__DFAE_AUTH_TEST__ === true) return false;
    return navigator.webdriver === true;
  } catch {
    return false;
  }
}

/* ---------------------------------------------------------------------------
 * 浮层 DOM
 * ------------------------------------------------------------------------- */
function buildDom(): void {
  const overlay = el('div', 'auth-overlay');
  overlay.id = 'dfaeAuth';
  overlay.hidden = true;
  overlay.dataset.mode = 'login';

  const backdrop = el('div', 'auth-backdrop');
  overlay.appendChild(backdrop);

  const dialog = el('section', 'auth-dialog');
  dialog.tabIndex = -1;
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'authTitle');

  dialog.appendChild(el('p', 'auth-kicker', 'TFR STUDIO 账号'));
  const lockIcon = el('div', 'auth-lock-icon');
  lockIcon.hidden = true;
  lockIcon.setAttribute('aria-hidden', 'true');
  dialog.appendChild(lockIcon);
  const title = el('h2', 'auth-title', 'QQ 邮箱登录');
  title.id = 'authTitle';
  dialog.appendChild(title);

  /* ----- 登录面板 ----- */
  const loginPanel = el('div', 'auth-panel');
  loginPanel.dataset.panel = 'login';
  loginPanel.appendChild(el('p', 'auth-lead', '使用 QQ 邮箱接收 6 位验证码。登录后设备 IP 会被记录，用于授权与安全校验。'));

  const emailRow = el('div', 'auth-row');
  const emailInput = el('input', 'auth-input');
  emailInput.type = 'email';
  emailInput.placeholder = 'QQ号@qq.com';
  emailInput.autocomplete = 'email';
  emailInput.inputMode = 'email';
  emailInput.setAttribute('aria-label', 'QQ 邮箱');
  const sendBtn = makeButton('auth-btn auth-btn-secondary', '发送验证码');
  emailRow.appendChild(emailInput);
  emailRow.appendChild(sendBtn);
  loginPanel.appendChild(emailRow);

  const codeRow = el('div', 'auth-row');
  const codeInput = el('input', 'auth-input auth-input-code');
  codeInput.type = 'text';
  codeInput.placeholder = '6 位验证码';
  codeInput.maxLength = 6;
  codeInput.autocomplete = 'one-time-code';
  codeInput.inputMode = 'numeric';
  codeInput.setAttribute('aria-label', '邮箱验证码');
  const verifyBtn = makeButton('auth-btn auth-btn-primary', '登录');
  codeRow.appendChild(codeInput);
  codeRow.appendChild(verifyBtn);
  loginPanel.appendChild(codeRow);

  const status = el('p', 'auth-status', '');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.dataset.state = 'idle';
  loginPanel.appendChild(status);
  loginPanel.appendChild(el('p', 'auth-note', '登录即表示同意用户协议。若账号违反协议，管理员可在后台锁定该邮箱，锁定后该账号在所有设备上都会被拒绝。'));
  dialog.appendChild(loginPanel);

  /* ----- 锁定 / 网络异常面板 ----- */
  const blockPanel = el('div', 'auth-panel');
  blockPanel.dataset.panel = 'block';
  blockPanel.hidden = true;
  const blockMessage = el('p', 'auth-lead auth-block-message', '');
  blockPanel.appendChild(blockMessage);
  const blockEmail = el('p', 'auth-block-email', '');
  blockEmail.hidden = true;
  blockPanel.appendChild(blockEmail);
  const blockStatus = el('p', 'auth-status', '');
  blockStatus.setAttribute('role', 'status');
  blockStatus.setAttribute('aria-live', 'polite');
  blockStatus.dataset.state = 'idle';
  blockPanel.appendChild(blockStatus);
  const actions = el('div', 'auth-actions');
  const retryBtn = makeButton('auth-btn auth-btn-primary', '重新检查');
  const logoutBtn = makeButton('auth-btn auth-btn-secondary', '退出登录');
  const uninstallBtn = makeButton('auth-btn auth-btn-danger', '卸载软件');
  uninstallBtn.hidden = true;
  actions.appendChild(retryBtn);
  actions.appendChild(logoutBtn);
  actions.appendChild(uninstallBtn);
  blockPanel.appendChild(actions);
  dialog.appendChild(blockPanel);

  overlay.appendChild(dialog);
  document.body.appendChild(overlay);

  dom = {
    overlay, dialog, lockIcon, title, loginPanel, blockPanel, blockMessage, blockEmail, blockStatus,
    retryBtn, logoutBtn, uninstallBtn, emailInput, sendBtn, codeInput, verifyBtn, status,
  };
  bindEvents();
}

function focusables(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'))
    .filter((node) => !node.hidden && node.offsetParent !== null);
}

function trapTab(ev: KeyboardEvent): void {
  if (!dom) return;
  const panel = dom.loginPanel.hidden ? dom.blockPanel : dom.loginPanel;
  const list = focusables(panel);
  if (!list.length) { ev.preventDefault(); return; }
  const first = list[0];
  const last = list[list.length - 1];
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (ev.shiftKey) {
    if (!active || active === first || !panel.contains(active)) {
      ev.preventDefault();
      try { last.focus(); } catch { /* 忽略 */ }
    }
  } else if (!active || active === last || !panel.contains(active)) {
    ev.preventDefault();
    try { first.focus(); } catch { /* 忽略 */ }
  }
}

/* ---------------------------------------------------------------------------
 * 状态显示
 * ------------------------------------------------------------------------- */
function setStatus(text: string, state: 'idle' | 'info' | 'success' | 'error'): void {
  if (!dom) return;
  dom.status.textContent = text;
  dom.status.dataset.state = state;
}

function updateSendBtn(): void {
  if (!dom) return;
  dom.sendBtn.disabled = sendingCode || countdown > 0;
  dom.sendBtn.textContent = countdown > 0 ? '重新发送 (' + countdown + 's)' : (sendingCode ? '发送中…' : '发送验证码');
}

function stopCountdown(): void {
  if (countdownTimer !== undefined) {
    window.clearInterval(countdownTimer);
    countdownTimer = undefined;
  }
  countdown = 0;
  updateSendBtn();
}

function startCountdown(seconds: number): void {
  stopCountdown();
  countdown = seconds;
  updateSendBtn();
  countdownTimer = window.setInterval(() => {
    countdown -= 1;
    if (countdown <= 0) {
      if (countdownTimer !== undefined) {
        window.clearInterval(countdownTimer);
        countdownTimer = undefined;
      }
      countdown = 0;
    }
    updateSendBtn();
  }, 1000);
}

function openOverlay(): void {
  if (!dom) return;
  dom.overlay.hidden = false;
  document.documentElement.classList.add('auth-open');
}

function hideOverlay(): void {
  if (!dom) return;
  dom.overlay.hidden = true;
  document.documentElement.classList.remove('auth-open');
}

function showLogin(message?: string, state: 'idle' | 'info' | 'success' | 'error' = 'idle'): void {
  if (!dom) return;
  stopHeartbeat();
  stopCountdown();
  sendingCode = false;
  verifying = false;
  openOverlay();
  dom.overlay.dataset.mode = 'login';
  dom.lockIcon.hidden = true;
  dom.uninstallBtn.hidden = true;
  dom.uninstallBtn.disabled = false;
  dom.uninstallBtn.textContent = '卸载软件';
  dom.title.textContent = 'QQ 邮箱登录';
  dom.loginPanel.hidden = false;
  dom.blockPanel.hidden = true;
  dom.codeInput.value = '';
  dom.verifyBtn.disabled = false;
  dom.verifyBtn.textContent = '登录';
  dom.emailInput.value = readLastEmail() || currentEmail || '';
  updateSendBtn();
  setStatus(message || '', state);
  window.setTimeout(() => {
    if (!dom || dom.overlay.hidden || dom.loginPanel.hidden) return;
    const target = dom.codeInput.value ? dom.codeInput : dom.emailInput;
    try { target.focus(); } catch { /* 忽略 */ }
  }, 0);
}

function showBlocked(mode: 'locked' | 'network', message: string, email: string): void {
  if (!dom) return;
  stopCountdown();
  openOverlay();
  dom.overlay.dataset.mode = mode;
  dom.loginPanel.hidden = true;
  dom.blockPanel.hidden = false;
  dom.blockStatus.textContent = '';
  dom.blockStatus.dataset.state = 'idle';

  if (mode === 'locked') {
    /* 封禁态:全屏红色叉号 + 一句"您的账户因……已被封禁"。
     * 不提供重试 / 退出登录;桌面端只有「卸载软件」,手机端什么按钮都不给。
     * 后台解封后心跳校验成功会自动把遮罩收掉。 */
    const raw = String(message || '').trim();
    const reason = raw && raw !== '该账号已被锁定' && raw !== '该账号已被管理员锁定'
      ? raw.replace(/^因/, '')
      : '违反用户协议';
    dom.title.textContent = '您的账户因' + reason + '已被封禁';
    dom.lockIcon.hidden = false;
    dom.blockMessage.hidden = true;
    dom.blockEmail.hidden = true;
    dom.blockStatus.hidden = true;
    dom.retryBtn.hidden = isMobileShell();
    dom.retryBtn.disabled = false;
    dom.retryBtn.textContent = '刷新状态';
    dom.logoutBtn.hidden = true;
    const canUninstall = !isMobileShell() && !!bridgeRef && typeof bridgeRef.uninstall === 'function';
    dom.uninstallBtn.hidden = !canUninstall;
    dom.uninstallBtn.disabled = false;
    dom.uninstallBtn.textContent = '卸载软件';
    window.setTimeout(() => {
      if (!dom || dom.overlay.hidden || dom.blockPanel.hidden) return;
      try { dom.dialog.focus(); } catch { /* 忽略 */ }
    }, 0);
    return;
  }

  /* 网络异常态(未封禁):仍允许重试或退出登录。 */
  dom.lockIcon.hidden = true;
  dom.title.textContent = '无法验证登录状态';
  dom.blockMessage.hidden = false;
  dom.blockMessage.textContent = message || '无法连接验证服务，请检查网络后重试。';
  dom.blockEmail.textContent = email ? '当前账号：' + email : '';
  dom.blockEmail.hidden = !email;
  dom.blockStatus.hidden = false;
  dom.retryBtn.hidden = false;
  dom.logoutBtn.hidden = false;
  dom.uninstallBtn.hidden = true;
  dom.retryBtn.disabled = false;
  dom.retryBtn.textContent = '重新检查';
  dom.logoutBtn.disabled = false;
  dom.logoutBtn.textContent = '退出登录';
  window.setTimeout(() => {
    if (!dom || dom.overlay.hidden || dom.blockPanel.hidden) return;
    try { dom.retryBtn.focus(); } catch { /* 忽略 */ }
  }, 0);
}

async function doUninstall(): Promise<void> {
  if (!dom || !bridgeRef || typeof bridgeRef.uninstall !== 'function') return;
  dom.uninstallBtn.disabled = true;
  dom.uninstallBtn.textContent = '正在卸载…';
  try {
    const res = await bridgeRef.uninstall();
    if (res && res.ok) return;   /* 主进程会退出并拉起卸载程序 */
    dom.uninstallBtn.disabled = false;
    dom.uninstallBtn.textContent = '卸载软件';
    dom.blockStatus.hidden = false;
    dom.blockStatus.textContent = (res && res.error) || '卸载失败，请重试';
    dom.blockStatus.dataset.state = 'error';
  } catch (err) {
    dom.uninstallBtn.disabled = false;
    dom.uninstallBtn.textContent = '卸载软件';
    dom.blockStatus.hidden = false;
    dom.blockStatus.textContent = '卸载失败：' + errText(err);
    dom.blockStatus.dataset.state = 'error';
  }
}

/* ---------------------------------------------------------------------------
 * 登录 / 校验流程
 * ------------------------------------------------------------------------- */
async function safeCheck(): Promise<AuthResult> {
  if (!bridgeRef) return { ok: false, network: true, error: '登录服务未初始化' };
  try {
    return await bridgeRef.check();
  } catch (err) {
    return { ok: false, network: true, error: '无法连接验证服务：' + errText(err) };
  }
}

function onAuthenticated(email: string): void {
  if (email) currentEmail = email;
  writeLastOkAt();
  hideOverlay();
  startHeartbeat();
  try { window.dispatchEvent(new Event('dfae:auth-ok')); } catch { /* 忽略 */ }
}

async function sendCode(): Promise<void> {
  if (!dom || !bridgeRef || sendingCode) return;
  const email = dom.emailInput.value.trim().toLowerCase();
  dom.emailInput.value = email;
  if (!EMAIL_RE.test(email)) {
    setStatus('请输入正确的邮箱地址（如 123456@qq.com）', 'error');
    try { dom.emailInput.focus(); } catch { /* 忽略 */ }
    return;
  }
  sendingCode = true;
  updateSendBtn();
  setStatus('正在发送验证码…', 'info');
  try {
    const res = await bridgeRef.sendCode(email);
    if (res.ok) {
      writeLastEmail(email);
      if (res.devCode) {
        dom.codeInput.value = res.devCode;
        setStatus('开发模式：验证码已自动填入', 'success');
      } else {
        setStatus(res.message || '验证码已发送，请查收 QQ 邮箱（可能在垃圾箱）', 'success');
      }
      startCountdown(60);
      try { dom.codeInput.focus(); } catch { /* 忽略 */ }
    } else if (res.locked) {
      showBlocked('locked', res.reason || res.error || '该账号已被锁定', email);
    } else {
      setStatus(res.error || '验证码发送失败，请稍后重试', 'error');
    }
  } catch (err) {
    setStatus('验证码发送失败：' + errText(err), 'error');
  } finally {
    sendingCode = false;
    updateSendBtn();
  }
}

async function verifyCode(): Promise<void> {
  if (!dom || !bridgeRef || verifying) return;
  const email = dom.emailInput.value.trim().toLowerCase();
  const code = dom.codeInput.value.replace(/\D/g, '').slice(0, 6);
  dom.codeInput.value = code;
  if (!EMAIL_RE.test(email)) {
    setStatus('请输入正确的邮箱地址（如 123456@qq.com）', 'error');
    try { dom.emailInput.focus(); } catch { /* 忽略 */ }
    return;
  }
  if (!/^\d{6}$/.test(code)) {
    setStatus('请输入 6 位数字验证码', 'error');
    try { dom.codeInput.focus(); } catch { /* 忽略 */ }
    return;
  }
  verifying = true;
  dom.verifyBtn.disabled = true;
  dom.verifyBtn.textContent = '登录中…';
  setStatus('正在验证…', 'info');
  try {
    const res = await bridgeRef.verifyCode(email, code);
    if (res.ok) {
      writeLastEmail(email);
      currentEmail = res.email || email;
      writeLastOkAt();
      logs.info('登录', 'QQ 邮箱登录成功：' + currentEmail + (res.qq ? ' · QQ ' + res.qq : ''));
      hideOverlay();
      startHeartbeat();
    } else if (res.locked) {
      showBlocked('locked', res.reason || res.error || '该账号已被锁定', email);
    } else {
      setStatus(res.error || '验证码不正确，请重试', 'error');
      try { dom.codeInput.focus(); } catch { /* 忽略 */ }
    }
  } catch (err) {
    setStatus('登录失败：' + errText(err), 'error');
  } finally {
    verifying = false;
    if (dom) {
      dom.verifyBtn.disabled = false;
      dom.verifyBtn.textContent = '登录';
    }
  }
}

async function retryCheck(): Promise<void> {
  if (!dom || !bridgeRef) return;
  dom.retryBtn.disabled = true;
  dom.retryBtn.textContent = '检查中…';
  dom.blockStatus.textContent = '';
  dom.blockStatus.dataset.state = 'idle';
  const res = await safeCheck();
  if (res.ok) {
    onAuthenticated(res.email || currentEmail);
    logs.info('登录', '授权状态已恢复：' + currentEmail);
    return;
  }
  if (res.locked) {
    showBlocked('locked', res.reason || res.error || '该账号已被锁定', res.email || currentEmail);
    startHeartbeat();
    return;
  }
  if (res.code === 'INVALID_SESSION' || res.code === 'NO_SESSION') {
    showLogin('登录已失效，请重新登录', 'info');
    return;
  }
  dom.retryBtn.disabled = false;
  dom.retryBtn.textContent = dom.overlay.dataset.mode === 'locked' ? '刷新状态' : '重新检查';
  dom.blockStatus.hidden = false;
  dom.blockStatus.textContent = res.error || '仍然无法连接验证服务，请检查网络后重试';
  dom.blockStatus.dataset.state = 'error';
}

async function doLogout(): Promise<void> {
  if (!dom || !bridgeRef) return;
  dom.logoutBtn.disabled = true;
  dom.logoutBtn.textContent = '退出中…';
  try { await bridgeRef.logout(); } catch { /* 本地会话仍由主进程清除 */ }
  clearLastOkAt();
  currentEmail = '';
  stopHeartbeat();
  showLogin('已退出登录，请重新登录', 'info');
}

function startHeartbeat(): void {
  stopHeartbeat();
  heartbeatTimer = window.setInterval(() => { void heartbeat(); }, HEARTBEAT_MS);
}

function stopHeartbeat(): void {
  if (heartbeatTimer !== undefined) {
    window.clearInterval(heartbeatTimer);
    heartbeatTimer = undefined;
  }
}

async function heartbeat(): Promise<void> {
  if (!bridgeRef) return;
  const res = await safeCheck();
  if (res.ok) {
    writeLastOkAt();
    if (dom && !dom.overlay.hidden) hideOverlay();
    return;
  }
  if (res.locked) {
    logs.warn('登录', '心跳校验：账号已被锁定');
    showBlocked('locked', res.reason || res.error || '该账号已被锁定', res.email || currentEmail);
    return;
  }
  if (res.code === 'INVALID_SESSION' || res.code === 'NO_SESSION') {
    logs.warn('登录', '心跳校验：登录已失效');
    showLogin('登录已失效，请重新登录', 'info');
    return;
  }
  const last = readLastOkAt();
  if (res.network && last && Date.now() - last <= OFFLINE_GRACE_MS) return;
  if (res.network || !res.ok) {
    showBlocked('network', res.error || '无法连接验证服务，请检查网络后重试。', currentEmail);
  }
}

/* ---------------------------------------------------------------------------
 * 事件绑定 / 初始化
 * ------------------------------------------------------------------------- */
function bindEvents(): void {
  if (!dom) return;
  dom.sendBtn.addEventListener('click', () => { void sendCode(); });
  dom.verifyBtn.addEventListener('click', () => { void verifyCode(); });
  dom.retryBtn.addEventListener('click', () => { void retryCheck(); });
  dom.logoutBtn.addEventListener('click', () => { void doLogout(); });
  dom.uninstallBtn.addEventListener('click', () => { void doUninstall(); });
  dom.emailInput.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    if (!dom || dom.sendBtn.disabled) return;
    void sendCode();
  });
  dom.codeInput.addEventListener('input', () => {
    if (!dom) return;
    const digits = dom.codeInput.value.replace(/\D/g, '').slice(0, 6);
    if (dom.codeInput.value !== digits) dom.codeInput.value = digits;
  });
  dom.codeInput.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    if (dom && !dom.verifyBtn.disabled) void verifyCode();
  });
  dom.overlay.addEventListener('keydown', (ev) => {
    if (ev.key === 'Tab') trapTab(ev);
    ev.stopPropagation();
  });
  dom.overlay.addEventListener('keyup', (ev) => { ev.stopPropagation(); });
  dom.overlay.addEventListener('keypress', (ev) => { ev.stopPropagation(); });
  window.addEventListener('keydown', (ev) => {
    if (!dom || dom.overlay.hidden) return;
    const target = ev.target as Node | null;
    if (target && dom.overlay.contains(target)) return;
    ev.stopPropagation();
    ev.preventDefault();
  }, true);
}

async function runGate(): Promise<void> {
  if (!bridgeRef) return;
  const session = await bridgeRef.getSession().catch(() => null);
  if (!session) {
    showLogin();
    return;
  }
  currentEmail = session.email || '';
  const res = await safeCheck();
  if (res.ok) {
    onAuthenticated(res.email || session.email);
    return;
  }
  if (res.locked) {
    showBlocked('locked', res.reason || res.error || '该账号已被锁定', res.email || session.email);
    startHeartbeat();
    return;
  }
  if (res.code === 'INVALID_SESSION' || res.code === 'NO_SESSION') {
    showLogin('登录已失效，请重新登录', 'info');
    return;
  }
  if (res.network) {
    const last = readLastOkAt();
    if (last && Date.now() - last <= OFFLINE_GRACE_MS) {
      logs.warn('登录', '暂时无法连接验证服务，进入离线宽限期');
      onAuthenticated(session.email);
      return;
    }
  }
  showBlocked('network', res.error || '无法连接验证服务，请检查网络后重试。', session.email);
  startHeartbeat();
}

function scheduleGate(): void {
  if (started) return;
  const w = window as unknown as AuthTestHooks;
  if (!isAgreementAccepted() && w.__DFAE_AUTH_TEST__ !== true) return;
  const loading = document.getElementById('app-loading');
  if (loading && !loading.classList.contains('is-hidden')) {
    window.setTimeout(scheduleGate, 200);
    return;
  }
  started = true;
  void runGate();
}

/** 在 main.ts 的 boot() 里调用一次。 */
export function initAuthGate(): void {
  const w = window as unknown as AuthTestHooks;
  const bridge = w.dfaeAuth;
  if (!bridge || bridge.isDesktop !== true) return;
  if (isAutomationSkipped(w)) return;
  bridgeRef = bridge;
  buildDom();
  window.addEventListener('dfae:app-shown', scheduleGate);
  window.addEventListener('dfae:agreement-accepted', scheduleGate);
  /* 设置页退出登录后立刻回到登录浮层，不等下一次心跳。 */
  window.addEventListener('dfae:auth-logout', () => {
    stopHeartbeat();
    currentEmail = '';
    showLogin('已退出登录，请重新登录', 'info');
  });
  window.setTimeout(scheduleGate, 0);
}

