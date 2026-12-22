/* ============================================================================
 * 用户协议门禁(src/agreement.ts)
 * ---------------------------------------------------------------------------
 * 首次使用 / 协议版本更新后,加载层收起时弹出全屏协议浮层:
 *   ① 正文必须由用户亲手滚动(滚轮 / 触摸 / 键盘 / 拖动滚动条)到最底部;
 *   ② 到达底部后才解锁输入框,且必须一字不差地输入 AGREEMENT_CONFIRM_PHRASE;
 *   ③ 点击「同意并继续」后把 { version, acceptedAt, confirmed } 写进 localStorage;
 *   ④ 点击「不同意」进入退出提示态,不关闭浮层、不允许操作背后的界面。
 *
 * 接入点只有两处:main.ts 在 boot() 里调 initUserAgreement(),加载层收起时派发
 * dfae:app-shown;设置页的「关于与更新」卡片调用 openUserAgreement('review') 回看。
 *
 * 兼容性:安卓系统 WebView 可能停在 Chromium 74~86 —— 这里不用顶层 await、
 * 不用可选链 / 空值合并等超出构建目标太远的语法(交给 tsc + esbuild 降级),CSS 用
 * top/right/bottom/left 而不是 inset,关键底色都有无 color-mix 的兜底。
 * ========================================================================== */
import './agreement.css';
import {
  AGREEMENT_CONFIRM_PHRASE,
  AGREEMENT_KICKER,
  AGREEMENT_LEAD,
  AGREEMENT_SECTIONS,
  AGREEMENT_STORAGE_KEY,
  AGREEMENT_TITLE,
  AGREEMENT_VERSION,
} from './agreement-content';
import { logs } from './logs';

export type AgreementMode = 'gate' | 'review';

type StoredAcceptance = {
  version: string;
  acceptedAt: string;
  confirmed: true;
};

type AgreementDom = {
  overlay: HTMLDivElement;
  dialog: HTMLElement;
  bye: HTMLElement;
  scroll: HTMLElement;
  progressFill: HTMLElement;
  progressText: HTMLElement;
  closeBtn: HTMLButtonElement;
  gate: HTMLElement;
  review: HTMLElement;
  reviewState: HTMLElement;
  input: HTMLInputElement;
  hint: HTMLElement;
  agreeBtn: HTMLButtonElement;
  declineBtn: HTMLButtonElement;
  closeTextBtn: HTMLButtonElement;
  reopenBtn: HTMLButtonElement;
  exitBtn: HTMLButtonElement;
  exitHint: HTMLElement;
};

let dom: AgreementDom | null = null;
let isOpen = false;
let currentMode: AgreementMode = 'gate';
let reachedBottom = false;
let acceptedInMemory = false;
let gateShownThisLaunch = false;
let lastFocused: HTMLElement | null = null;
/** 打开浮层前给 body 其他直接子元素挂的 inert;记录原值,关闭时原样还原。 */
const inerted = new Map<HTMLElement, boolean>();

/* ---------- 小工具 ---------- */
function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function makeButton(className: string, role: string, text: string): HTMLButtonElement {
  const btn = el('button', className, text);
  btn.type = 'button';
  btn.dataset.agr = role;
  return btn;
}

function formatAcceptedAt(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const p = (n: number): string => (n < 10 ? '0' : '') + n;
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

/* ---------- 同意记录的读写 ---------- */
function readAcceptance(): StoredAcceptance | null {
  try {
    const raw = localStorage.getItem(AGREEMENT_STORAGE_KEY);
    if (!raw) return null;
    const rec = JSON.parse(raw) as Partial<StoredAcceptance> | null;
    if (!rec || typeof rec !== 'object') return null;
    if (rec.version !== AGREEMENT_VERSION) return null;
    if (rec.confirmed !== true) return null;
    if (typeof rec.acceptedAt !== 'string' || !rec.acceptedAt) return null;
    return { version: AGREEMENT_VERSION, acceptedAt: rec.acceptedAt, confirmed: true };
  } catch {
    /* 存储被禁用或内容损坏:按未同意处理,下次启动仍会弹出协议。 */
    return null;
  }
}

/** 当前设备是否已同意当前版本的协议(设置页与外壳可据此决定入口形态)。 */
export function isAgreementAccepted(): boolean {
  if (acceptedInMemory) return true;
  return readAcceptance() !== null;
}

/** 用户手动输入的内容:去掉首尾空白与零宽字符后,必须与确认句完全相等。 */
function normalizePhrase(raw: string): string {
  return raw.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
}

/* ---------- DOM 构建 ---------- */
function buildDom(): void {
  const overlay = el('div', 'agr-overlay');
  overlay.id = 'dfaeAgreement';
  overlay.hidden = true;
  overlay.dataset.mode = 'gate';
  overlay.dataset.reached = 'false';
  overlay.dataset.matched = 'false';

  const backdrop = el('div', 'agr-backdrop');
  backdrop.dataset.agr = 'backdrop';
  overlay.appendChild(backdrop);

  /* ----- 协议主对话框(首次确认 / 回看共用) ----- */
  const dialog = el('section', 'agr-dialog');
  dialog.dataset.agr = 'dialog';
  dialog.tabIndex = -1;
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'agrTitle');
  dialog.setAttribute('aria-describedby', 'agrLead');

  const head = el('header', 'agr-head');
  const headMain = el('div', 'agr-head-main');
  headMain.appendChild(el('p', 'agr-kicker', AGREEMENT_KICKER));
  const title = el('h2', 'agr-title', AGREEMENT_TITLE);
  title.id = 'agrTitle';
  headMain.appendChild(title);
  head.appendChild(headMain);

  const headMeta = el('div', 'agr-head-meta');
  headMeta.appendChild(el('span', 'agr-ver', '协议版本 v' + AGREEMENT_VERSION));
  const progressText = el('span', 'agr-progress-text', '已读 0%');
  progressText.dataset.agr = 'progressText';
  progressText.setAttribute('aria-hidden', 'true');
  headMeta.appendChild(progressText);
  const closeBtn = makeButton('agr-close', 'close', '×');
  closeBtn.hidden = true;
  closeBtn.setAttribute('aria-label', '关闭协议');
  closeBtn.title = '关闭';
  headMeta.appendChild(closeBtn);
  head.appendChild(headMeta);

  const progressTrack = el('div', 'agr-progress-track');
  progressTrack.setAttribute('aria-hidden', 'true');
  const progressFill = el('i', 'agr-progress-fill');
  progressFill.dataset.agr = 'progressFill';
  progressTrack.appendChild(progressFill);
  head.appendChild(progressTrack);
  dialog.appendChild(head);

  const scroll = el('div', 'agr-body');
  scroll.dataset.agr = 'scroll';
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', '用户协议正文');
  const lead = el('p', 'agr-lead', AGREEMENT_LEAD);
  lead.id = 'agrLead';
  scroll.appendChild(lead);
  for (const sec of AGREEMENT_SECTIONS) {
    const section = el('section', 'agr-sec');
    section.appendChild(el('h3', undefined, sec.title));
    for (const para of sec.paragraphs) section.appendChild(el('p', undefined, para));
    scroll.appendChild(section);
  }
  /* 协议最末尾的那句话:只有完整滑到底才看得到;界面不提供复制入口,并禁止选中/复制。 */
  const finalBlock = el('div', 'agr-final');
  finalBlock.dataset.agr = 'final';
  finalBlock.appendChild(el('p', 'agr-final-label', '协议最末尾 · 请记住这句话,稍后在输入框中逐字输入'));
  const finalLine = el('p', 'agr-final-line', AGREEMENT_CONFIRM_PHRASE);
  finalLine.dataset.agr = 'finalPhrase';
  finalBlock.appendChild(finalLine);
  scroll.appendChild(finalBlock);
  dialog.appendChild(scroll);

  const foot = el('footer', 'agr-foot');
  /* 首次确认态 */
  const gate = el('div', 'agr-gate');
  gate.dataset.agr = 'gate';
  /* 确认句只在协议正文最末尾出现一次,底部不重复展示、也不提供复制按钮。 */
  gate.appendChild(el('p', 'agr-prompt', '请滑到协议最末尾,记住写在最末尾的那句话,再在下方逐字输入(不支持复制、粘贴,不含标点):'));

  const input = el('input', 'agr-input');
  input.type = 'text';
  input.dataset.agr = 'input';
  input.maxLength = 80;
  input.autocomplete = 'off';
  input.autocapitalize = 'off';
  input.spellcheck = false;
  input.placeholder = '先滑到协议最底部,再输入协议末尾那句话';
  input.disabled = true;
  input.setAttribute('aria-label', '确认句输入框');
  input.setAttribute('aria-describedby', 'agrHint');
  gate.appendChild(input);

  const footRow = el('div', 'agr-foot-row');
  const hint = el('p', 'agr-hint', '请先将上方协议滑动到最底部');
  hint.id = 'agrHint';
  hint.dataset.agr = 'hint';
  hint.dataset.state = 'idle';
  hint.setAttribute('role', 'status');
  hint.setAttribute('aria-live', 'polite');
  footRow.appendChild(hint);
  const gateActions = el('div', 'agr-actions');
  const declineBtn = makeButton('agr-btn', 'decline', '不同意');
  declineBtn.title = '不同意并退出本软件';
  const agreeBtn = makeButton('agr-btn agr-btn-primary', 'agree', '同意并继续');
  agreeBtn.disabled = true;
  gateActions.appendChild(declineBtn);
  gateActions.appendChild(agreeBtn);
  footRow.appendChild(gateActions);
  gate.appendChild(footRow);
  foot.appendChild(gate);

  /* 回看态(已同意时从设置页打开) */
  const review = el('div', 'agr-review');
  review.dataset.agr = 'review';
  review.hidden = true;
  const reviewState = el('p', 'agr-review-state', '');
  reviewState.dataset.agr = 'reviewState';
  review.appendChild(reviewState);
  const reviewActions = el('div', 'agr-actions');
  const closeTextBtn = makeButton('agr-btn agr-btn-primary', 'closeText', '关闭');
  reviewActions.appendChild(closeTextBtn);
  review.appendChild(reviewActions);
  foot.appendChild(review);
  dialog.appendChild(foot);
  overlay.appendChild(dialog);

  /* ----- 不同意后的退出提示 ----- */
  const bye = el('section', 'agr-bye');
  bye.dataset.agr = 'bye';
  bye.hidden = true;
  bye.tabIndex = -1;
  bye.setAttribute('role', 'alertdialog');
  bye.setAttribute('aria-modal', 'true');
  bye.setAttribute('aria-labelledby', 'agrByeTitle');
  const byeTitle = el('h2', 'agr-bye-title', '尚未同意用户协议');
  byeTitle.id = 'agrByeTitle';
  bye.appendChild(byeTitle);
  bye.appendChild(el('p', 'agr-bye-text', '需要完整阅读并同意用户协议后,才能继续使用本软件。你可以返回重新阅读协议,或者退出本软件。'));
  const byeActions = el('div', 'agr-actions');
  const reopenBtn = makeButton('agr-btn', 'reopen', '重新阅读协议');
  const exitBtn = makeButton('agr-btn agr-btn-primary', 'exit', '退出应用');
  byeActions.appendChild(reopenBtn);
  byeActions.appendChild(exitBtn);
  bye.appendChild(byeActions);
  const exitHint = el('p', 'agr-bye-hint', '');
  exitHint.dataset.agr = 'exitHint';
  exitHint.hidden = true;
  exitHint.setAttribute('role', 'status');
  exitHint.setAttribute('aria-live', 'polite');
  bye.appendChild(exitHint);
  overlay.appendChild(bye);

  document.body.appendChild(overlay);
  dom = {
    overlay, dialog, bye, scroll, progressFill, progressText, closeBtn, gate, review, reviewState,
    input, hint, agreeBtn, declineBtn, closeTextBtn, reopenBtn, exitBtn, exitHint,
  };
  bindDomEvents(dom);
}

/* ---------- 焦点管理 ---------- */
function isVisible(node: HTMLElement): boolean {
  return !node.hidden && node.getClientRects().length > 0;
}

function activePanel(): HTMLElement {
  if (!dom) throw new Error('agreement dom missing');
  return isVisible(dom.bye) ? dom.bye : dom.dialog;
}

function focusables(panel: HTMLElement): HTMLElement[] {
  const list = panel.querySelectorAll<HTMLElement>('button, input, [tabindex]');
  const out: HTMLElement[] = [];
  for (const node of Array.from(list)) {
    if ((node as HTMLButtonElement).disabled) continue;
    if (node.tabIndex < 0) continue;
    if (!isVisible(node)) continue;
    out.push(node);
  }
  return out;
}

function lockBackground(): void {
  if (!dom) return;
  inerted.clear();
  for (const child of Array.from(document.body.children)) {
    if (child === dom.overlay) continue;
    if (!(child instanceof HTMLElement)) continue;
    const tag = child.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK' || tag === 'TEMPLATE') continue;
    if (child.hasAttribute('inert')) { inerted.set(child, true); continue; }
    inerted.set(child, false);
    child.setAttribute('inert', '');
  }
}

function unlockBackground(): void {
  inerted.forEach((hadInert, node) => {
    if (!hadInert) node.removeAttribute('inert');
  });
  inerted.clear();
}

/* ---------- 滚动到底判定 ---------- */
function resetGateState(): void {
  if (!dom) return;
  reachedBottom = false;
  dom.scroll.scrollTop = 0;
  dom.input.value = '';
  dom.input.disabled = true;
  dom.input.placeholder = '先滑到协议最底部,再输入协议末尾那句话';
  dom.input.dataset.state = '';
  dom.input.setAttribute('aria-invalid', 'false');
  dom.agreeBtn.disabled = true;
  dom.progressFill.style.width = '0%';
  dom.progressText.textContent = '已读 0%';
  dom.hint.textContent = '请先将上方协议滑动到最底部';
  dom.hint.dataset.state = 'idle';
  dom.overlay.dataset.reached = 'false';
  dom.overlay.dataset.matched = 'false';
  dom.exitHint.hidden = true;
}

function updateGateState(forceText = false): void {
  if (!dom) return;
  const raw = dom.input.value;
  const trimmed = normalizePhrase(raw);
  const matched = trimmed === AGREEMENT_CONFIRM_PHRASE;
  let state: 'idle' | 'ready' | 'typing' | 'ok' = 'idle';
  let text = '请先将上方协议滑动到最底部';
  if (!reachedBottom) {
    state = 'idle';
  } else if (matched) {
    state = 'ok';
    text = '确认句一致,可以点击「同意并继续」';
  } else if (!trimmed) {
    state = 'ready';
    text = '已读到底部,请在输入框中逐字输入协议末尾那句话';
  } else {
    state = 'typing';
    text = '继续输入,确认句须与协议最末尾的那句话完全一致(不含标点)';
  }
  if (forceText || dom.hint.textContent !== text) dom.hint.textContent = text;
  dom.hint.dataset.state = state;
  dom.input.dataset.state = reachedBottom && matched ? 'ok' : '';
  dom.input.setAttribute('aria-invalid', trimmed && trimmed !== AGREEMENT_CONFIRM_PHRASE ? 'true' : 'false');
  dom.agreeBtn.disabled = !(reachedBottom && matched);
  dom.overlay.dataset.reached = reachedBottom ? 'true' : 'false';
  dom.overlay.dataset.matched = matched ? 'true' : 'false';
}

/** 根据真实 scrollTop 计算已读进度;到达底部(容差 8px)后解锁输入框。 */
function measureScroll(): void {
  if (!dom || !isOpen) return;
  const box = dom.scroll;
  const max = box.scrollHeight - box.clientHeight;
  let top = Math.max(0, box.scrollTop);
  const atBottom = max <= 8 || top >= max - 8;
  /* 落在容差内的那几像素直接贴底:进度显示 100%,不让「已解锁但还差 5px」出现。 */
  if (!reachedBottom && atBottom && max > 8 && top < max) {
    box.scrollTop = max;
    top = max;
  }
  const pct = max <= 0 ? 100 : Math.max(0, Math.min(100, Math.round((top / max) * 100)));
  dom.progressFill.style.width = pct + '%';
  dom.progressText.textContent = '已读 ' + pct + '%';
  if (!reachedBottom && atBottom) {
    reachedBottom = true;
    dom.input.disabled = false;
    dom.input.placeholder = '请逐字输入协议末尾那句话';
    updateGateState(true);
    return;
  }
  updateGateState(false);
}

/* ---------- 打开 / 关闭 / 各状态切换 ---------- */
function startGate(): void {
  if (!dom) return;
  currentMode = 'gate';
  dom.overlay.dataset.mode = 'gate';
  dom.dialog.hidden = false;
  dom.bye.hidden = true;
  dom.gate.hidden = false;
  dom.review.hidden = true;
  dom.closeBtn.hidden = true;
  resetGateState();
  measureScroll();
  try { dom.scroll.focus(); } catch { /* 忽略 */ }
}

function startReview(): void {
  if (!dom) return;
  currentMode = 'review';
  dom.overlay.dataset.mode = 'review';
  dom.dialog.hidden = false;
  dom.bye.hidden = true;
  dom.gate.hidden = true;
  dom.review.hidden = false;
  dom.closeBtn.hidden = false;
  dom.scroll.scrollTop = 0;
  const acc = readAcceptance();
  const when = acc ? formatAcceptedAt(acc.acceptedAt) : '';
  dom.reviewState.textContent = '你已同意本协议(版本 v' + AGREEMENT_VERSION + (when ? ' · ' + when : '') + ')。协议更新后会再次展示并要求重新确认。';
  dom.progressFill.style.width = '0%';
  dom.progressText.textContent = '已读 0%';
  try { dom.scroll.focus(); } catch { /* 忽略 */ }
}

function openOverlay(mode: AgreementMode): void {
  ensureDom();
  if (!dom || isOpen) return;
  const accepted = isAgreementAccepted();
  currentMode = mode === 'review' && accepted ? 'review' : 'gate';
  isOpen = true;
  lastFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  dom.overlay.hidden = false;
  dom.overlay.dataset.mode = currentMode;
  document.documentElement.classList.add('agreement-open');
  lockBackground();
  if (currentMode === 'gate') startGate();
  else startReview();
}

function closeOverlay(reason: 'accepted' | 'review'): void {
  if (!dom || !isOpen) return;
  isOpen = false;
  dom.overlay.hidden = true;
  dom.overlay.dataset.mode = 'gate';
  document.documentElement.classList.remove('agreement-open');
  unlockBackground();
  const back = lastFocused;
  lastFocused = null;
  if (back && back.isConnected && back !== document.body) {
    try { back.focus(); } catch { /* 忽略 */ }
  }
  if (reason === 'review') logs.debug('协议', '已关闭用户协议回看');
}

function handleAgree(): void {
  if (!dom || !isOpen) return;
  if (dom.overlay.dataset.mode !== 'gate' || !reachedBottom) return;
  if (normalizePhrase(dom.input.value) !== AGREEMENT_CONFIRM_PHRASE) {
    updateGateState(true);
    return;
  }
  const record: StoredAcceptance = {
    version: AGREEMENT_VERSION,
    acceptedAt: new Date().toISOString(),
    confirmed: true,
  };
  let stored = false;
  try {
    localStorage.setItem(AGREEMENT_STORAGE_KEY, JSON.stringify(record));
    stored = true;
  } catch {
    /* 隐私模式 / 存储配额为 0:本次会话仍然放行,下次启动需要重新确认。 */
  }
  acceptedInMemory = true;
  logs.info('协议', stored
    ? '已同意用户协议 v' + AGREEMENT_VERSION
    : '已同意用户协议 v' + AGREEMENT_VERSION + '(本机存储不可用,仅本次会话有效)');
  closeOverlay('accepted');
  /* 通知登录门禁：协议已通过，可以开始检查 / 要求邮箱登录。 */
  try { window.dispatchEvent(new Event('dfae:agreement-accepted')); } catch { /* 忽略 */ }
}

function handleDecline(): void {
  if (!dom || !isOpen) return;
  dom.overlay.dataset.mode = 'bye';
  dom.dialog.hidden = true;
  dom.bye.hidden = false;
  dom.exitHint.hidden = true;
  logs.info('协议', '用户未同意用户协议 v' + AGREEMENT_VERSION);
  try { dom.reopenBtn.focus(); } catch { /* 忽略 */ }
}

function handleReopen(): void {
  if (!dom || !isOpen) return;
  dom.bye.hidden = true;
  logs.debug('协议', '用户返回重新阅读协议');
  startGate();
}

function showExitHint(): void {
  if (!dom) return;
  dom.exitHint.hidden = false;
  dom.exitHint.textContent = '如果应用没有自动关闭,请直接关闭当前窗口或浏览器标签页。';
}

function requestExit(): void {
  let requested = false;
  try {
    const bridge = window.dfaeWindow;
    if (bridge && typeof bridge.close === 'function') {
      bridge.close();
      requested = true;
    }
  } catch { /* 忽略 */ }
  if (!requested) {
    try {
      const tauri = (window as unknown as { __TAURI__?: { window?: { getCurrentWindow?: () => { close?: () => unknown } } } }).__TAURI__;
      const cur = tauri && tauri.window && typeof tauri.window.getCurrentWindow === 'function' ? tauri.window.getCurrentWindow() : null;
      if (cur && typeof cur.close === 'function') {
        const result = cur.close();
        requested = true;
        if (result && typeof (result as Promise<unknown>).catch === 'function') {
          (result as Promise<unknown>).catch(() => { showExitHint(); });
        }
      }
    } catch { /* 忽略 */ }
  }
  if (!requested) {
    try {
      if (window.opener) window.close();
    } catch { /* 忽略 */ }
  }
  showExitHint();
}

/* ---------- 事件绑定 ---------- */
function trapTab(ev: KeyboardEvent): void {
  if (!dom) return;
  const panel = activePanel();
  const list = focusables(panel);
  if (!list.length) { ev.preventDefault(); return; }
  const first = list[0];
  const last = list[list.length - 1];
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (ev.shiftKey) {
    if (!active || active === first || !panel.contains(active)) { ev.preventDefault(); try { last.focus(); } catch { /* 忽略 */ } }
  } else if (!active || active === last || !panel.contains(active)) {
    ev.preventDefault();
    try { first.focus(); } catch { /* 忽略 */ }
  }
}

function bindDomEvents(d: AgreementDom): void {
  d.scroll.addEventListener('scroll', () => {
    if (isOpen && currentMode === 'gate' && !d.dialog.hidden) measureScroll();
  }, { passive: true } as AddEventListenerOptions);
  d.input.addEventListener('input', () => updateGateState());
  d.input.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    if (!d.agreeBtn.disabled) handleAgree();
  });
  d.agreeBtn.addEventListener('click', handleAgree);
  d.declineBtn.addEventListener('click', handleDecline);
  d.reopenBtn.addEventListener('click', handleReopen);
  d.exitBtn.addEventListener('click', requestExit);
  d.closeBtn.addEventListener('click', () => closeOverlay('review'));
  d.closeTextBtn.addEventListener('click', () => closeOverlay('review'));
  /* 协议正文与最末尾那句话不允许复制 / 剪切 / 拖拽带走;输入框也不接受粘贴或拖入,
   * 必须由用户读到最后后亲手逐字键入(中文输入法正常输入不受影响)。 */
  const blockClipboard = (ev: Event): void => { if (isOpen) ev.preventDefault(); };
  d.overlay.addEventListener('copy', blockClipboard);
  d.overlay.addEventListener('cut', blockClipboard);
  d.overlay.addEventListener('paste', blockClipboard);
  d.overlay.addEventListener('dragstart', blockClipboard);
  d.input.addEventListener('paste', blockClipboard);
  d.input.addEventListener('drop', blockClipboard);
  d.input.addEventListener('beforeinput', (ev) => {
    if (!isOpen) return;
    const type = (ev as InputEvent).inputType || '';
    if (type === 'insertFromPaste' || type === 'insertFromPasteAsQuotation' || type === 'insertFromDrop' || type === 'insertFromYank') {
      ev.preventDefault();
    }
  });
  d.overlay.addEventListener('click', (ev) => {
    const target = ev.target as HTMLElement | null;
    if (currentMode === 'review' && (!target || target.dataset.agr === 'backdrop' || target === d.overlay)) closeOverlay('review');
  });
  /* 协议内的按键停在本浮层:阻止冒泡到 document / window 上的编辑器快捷键
   * (空格播放、/ 或 Ctrl+K 开画廊、Ctrl+B 折侧栏等)。不 preventDefault,输入与滚动照常。 */
  d.overlay.addEventListener('keydown', (ev) => {
    if (!isOpen) return;
    if (ev.key === 'Tab') trapTab(ev);
    else if (ev.key === 'Escape' && currentMode === 'review' && !d.dialog.hidden) {
      ev.preventDefault();
      closeOverlay('review');
    }
    ev.stopPropagation();
  });
  d.overlay.addEventListener('keyup', (ev) => { if (isOpen) ev.stopPropagation(); });
  d.overlay.addEventListener('keypress', (ev) => { if (isOpen) ev.stopPropagation(); });
  /* 鼠标点遮罩 / 触摸拖动不会带走焦点;但旧内核不支持 inert 时仍要兜住 Tab 逃逸 */
  document.addEventListener('focusin', (ev) => {
    if (!isOpen || !dom) return;
    const t = ev.target as Node | null;
    if (t && dom.overlay.contains(t)) return;
    const panel = activePanel();
    const list = focusables(panel);
    try { (list.length ? list[0] : panel).focus(); } catch { /* 忽略 */ }
  }, true);
  window.addEventListener('resize', () => {
    if (isOpen && currentMode === 'gate' && !d.dialog.hidden) measureScroll();
  });
  /* 极端兜底:焦点万一落在浮层外,按键也不许漏给编辑器。焦点在浮层内时不干预。 */
  window.addEventListener('keydown', (ev) => {
    if (!isOpen || !dom) return;
    const t = ev.target as Node | null;
    if (t && dom.overlay.contains(t)) return;
    ev.stopPropagation();
    ev.preventDefault();
  }, true);
  window.addEventListener('dfae:app-shown', onAppShown);
}

function ensureDom(): void {
  if (!dom) buildDom();
}

type AgreementTestHooks = {
  __DFAE_AGREEMENT_TEST__?: boolean;
  dfaeTestMode?: { skipAgreement?: boolean };
};

/* 自动化环境默认不弹门禁:tools/ 下的常驻回归走 Puppeteer(navigator.webdriver=true),
 * 它们各自用全新 profile 打开页面,不跳过的话会被首次协议浮层挡住真实指针/键盘操作。
 * 这与 start-screen.ts 在 navigator.webdriver 下跳过静默更新检查是同一条约定。
 * 协议本身的回归脚本会先注入 window.__DFAE_AGREEMENT_TEST__ = true 显式要求弹出;
 * Electron 的 --smoke / --measure 自检由 preload 注入 dfaeTestMode.skipAgreement。
 * 正常桌面端 / 手机 WebView / 普通浏览器里两者都不存在,门禁照常生效。 */
function isAutomationGateSkipped(): boolean {
  try {
    const w = window as unknown as AgreementTestHooks;
    if (w.dfaeTestMode && w.dfaeTestMode.skipAgreement === true) return true;
    if (w.__DFAE_AGREEMENT_TEST__ === true) return false;
    return navigator.webdriver === true;
  } catch {
    return false;
  }
}

function onAppShown(): void {
  if (gateShownThisLaunch) return;
  if (isAutomationGateSkipped()) return;
  if (isAgreementAccepted()) return;
  gateShownThisLaunch = true;
  openOverlay('gate');
}

/* ---------- 对外入口 ---------- */
/** 在 main.ts 的 boot() 里调用一次:建好 DOM、等 app-shown 后决定是否弹门禁。 */
export function initUserAgreement(): void {
  if (isAutomationGateSkipped()) return;
  ensureDom();
  if (!dom) return;
  /* 自检 / 单页测试里加载层可能已经不在:下个宏任务再判一次,避免同步调用撞上启动链 TDZ。 */
  window.setTimeout(() => {
    if (!dom || gateShownThisLaunch) return;
    if (isAgreementAccepted()) return;
    const loading = document.getElementById('app-loading');
    if (!loading || loading.classList.contains('is-hidden')) onAppShown();
  }, 0);
}

/** 打开协议:设置页回看传 'review'(未同意时会退化为首次确认门禁)。 */
export function openUserAgreement(mode: AgreementMode = 'review'): void {
  openOverlay(mode);
}
