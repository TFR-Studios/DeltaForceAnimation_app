import './ai-assistant.css';
import { syncRangeFill } from './range-fill';
import { openAIAppLink, parseAIAppLink } from './ai-app-actions';
import {
  AI_BALL_DEFAULT_SIZE,
  AI_BALL_MAX_SIZE,
  AI_BALL_MIN_SIZE,
  AI_BALL_PREFS_EVENT,
  AI_PANEL_DEFAULT_HEIGHT,
  AI_PANEL_DEFAULT_WIDTH,
  AI_PANEL_MAX_HEIGHT,
  AI_PANEL_MAX_WIDTH,
  AI_PANEL_MIN_HEIGHT,
  AI_PANEL_MIN_WIDTH,
  hasAIBoundLayout,
  readAIBallPrefs,
  resetAIBallLayout,
  saveAIBallPrefs,
  type AIBallAnchorX,
  type AIBallAnchorY,
  type AIBallPrefs,
} from './ai-ball-prefs';

/* ============================================================================
 * AI 素材助手悬浮球(src/ai-assistant.ts)
 * ---------------------------------------------------------------------------
 * 只服务桌面 Electron 里的本地扩展:右下悬浮球 + 对话 / 设置面板。
 * 不改外壳结构,由 main.ts 在确认 window.dfaeAI 可用后按需加载并调用
 * initAIAssistant(bridge)。所有读写走主进程桥;密钥与访问令牌只写入不回读。
 * 样式全部收在 ai-assistant.css 的 .dfai- 前缀下;移动端不挂载。
 * ========================================================================== */

export interface PublicConfig {
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyHint: string;
  temperature: number;
  /** 单次提问里工具调用循环的轮数上限;旧主进程未返回时按默认值显示。 */
  maxToolRounds: number;
  mcp: { enabled: boolean; port: number; hasToken: boolean; tokenHint: string };
}

export interface McpStatus {
  running: boolean;
  enabled: boolean;
  port: number;
  host: string;
  endpoint: string;
  clients: number;
  lastError: string;
  startedAt: number;
  toolCount: number;
}

export interface AIState {
  ok: boolean;
  error?: string;
  available?: boolean;
  config: PublicConfig;
  mcp: McpStatus;
}

export type AIPatch = {
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  clearApiKey?: boolean;
  temperature?: number;
  maxToolRounds?: number;
  mcp?: { enabled?: boolean; port?: number; token?: string; clearToken?: boolean };
};

export type ChatMessage = { role: 'user' | 'assistant'; content: string };

export type ModelOption = { id: string; name?: string };

export type ToolTrace = {
  name: string;
  label?: string;
  ok: boolean;
  summary?: string;
  args?: Record<string, unknown>;
};

export interface AIBridgeLike {
  isDesktop: true;
  getState(): Promise<AIState>;
  listModels(opts?: { baseUrl?: string; apiKey?: string; clearApiKey?: boolean }): Promise<{
    ok: boolean;
    models?: ModelOption[];
    error?: string;
    endpoint?: string;
  }>;
  saveConfig(patch: AIPatch): Promise<{ ok: boolean; error?: string; state?: AIState }>;
  restartMcp(): Promise<{ ok: boolean; error?: string; state?: AIState }>;
  chat(payload: {
    requestId: string;
    messages: ChatMessage[];
    context?: { page?: string; animation?: string };
  }): Promise<{ ok: boolean; requestId: string; content?: string; error?: string; toolCalls?: ToolTrace[] }>;
  cancel(requestId: string): Promise<{ ok: boolean }>;
  onProgress(
    cb: (p: {
      requestId: string;
      phase: 'thinking' | 'tool' | 'answering';
      name?: string;
      label?: string;
      summary?: string;
      ok?: boolean;
    }) => void,
  ): () => void;
  onMcpStatus(cb: (s: McpStatus) => void): () => void;
}

const DEFAULT_MCP_PORT = 38175;
const MAX_HISTORY = 20;
const SVG_NS = 'http://www.w3.org/2000/svg';
const DEFAULT_MAX_TOOL_ROUNDS = 10;
const MIN_TOOL_ROUNDS = 1;
const MAX_TOOL_ROUNDS = 50;
const LAYOUT_MARGIN = 8;
const PANEL_GAP = 8;
const DRAG_THRESHOLD = 5;

type Phase = 'thinking' | 'tool' | 'answering';
type ViewMode = 'chat' | 'settings';
type IconName =
  | 'ball'
  | 'spark'
  | 'send'
  | 'stop'
  | 'close'
  | 'newChat'
  | 'gear'
  | 'check'
  | 'cross'
  | 'alert'
  | 'retry'
  | 'copy'
  | 'back'
  | 'spin'
  | 'music'
  | 'image'
  | 'video'
  | 'listCheck';

/* 统一 24 网格、1.8 描边、圆头圆角的线性图标;颜色一律 currentColor。 */
const ICON_PATHS: Record<IconName, string[]> = {
  ball: [
    'M4 8.5A2.5 2.5 0 0 1 6.5 6h6A2.5 2.5 0 0 1 15 8.5v6A2.5 2.5 0 0 1 12.5 17h-6A2.5 2.5 0 0 1 4 14.5v-6Z',
    'M4.4 14.2 7.6 11l2.8 2.8 1.7-1.7 2.4 2.4',
    'M9 9.3h.01',
    'M18.5 2.8l.75 1.95 1.95.75-1.95.75-.75 1.95-.75-1.95-1.95-.75 1.95-.75.75-1.95Z',
  ],
  spark: [
    'M11 3.5l1.7 4.4 4.4 1.7-4.4 1.7L11 15.7l-1.7-4.4-4.4-1.7 4.4-1.7L11 3.5Z',
    'M19 15.2l.65 1.7 1.7.65-1.7.65-.65 1.7-.65-1.7-1.7-.65 1.7-.65.65-1.7Z',
  ],
  send: ['M12 19V5', 'M6 11l6-6 6 6'],
  stop: ['M8 7h8a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z'],
  close: ['M6 6l12 12', 'M18 6 6 18'],
  newChat: ['M12 20h8', 'M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4L16.5 3.5Z'],
  gear: [
    'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.38a2 2 0 0 0-.73-2.73l-.15-.09a2 2 0 0 1-1-1.74v-.51a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z',
    'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  ],
  check: ['M5 12.5l4.2 4.2L19 7'],
  cross: ['M6.5 6.5l11 11', 'M17.5 6.5l-11 11'],
  alert: ['M12 3.6 21.4 20H2.6L12 3.6Z', 'M12 9.5v4.3', 'M12 17h.01'],
  retry: ['M20 11a8 8 0 0 0-14.9-3', 'M4 4v4h4', 'M4 13a8 8 0 0 0 14.9 3', 'M20 20v-4h-4'],
  copy: ['M9 8h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z', 'M5 16V5a1 1 0 0 1 1-1h10'],
  back: ['M19 12H5', 'M11 18l-6-6 6-6'],
  spin: ['M21 12a9 9 0 1 1-6.22-8.56'],
  music: ['M9 18V5l11-2v13', 'M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z', 'M20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z'],
  image: [
    'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z',
    'M4 15.5l4-4 3.5 3.5 2.5-2.5 6 6',
    'M15.5 8.5h.01',
  ],
  video: [
    'M5.5 5h8A2.5 2.5 0 0 1 16 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-8A2.5 2.5 0 0 1 3 16.5v-9A2.5 2.5 0 0 1 5.5 5Z',
    'M16 10l5-3v10l-5-3',
  ],
  listCheck: [
    'M4 6l1.2 1.2L7.5 4.8',
    'M11 6h9',
    'M4 12l1.2 1.2 2.3-2.4',
    'M11 12h9',
    'M4 18l1.2 1.2 2.3-2.4',
    'M11 18h6',
  ],
};

const PHASE_LABEL: Record<Phase, string> = {
  thinking: '正在思考…',
  tool: '正在调用工具…',
  answering: '正在生成回答…',
};

interface TraceItem {
  name: string;
  label?: string;
  ok?: boolean;
  summary?: string;
  args?: Record<string, unknown>;
}

interface ChatEntry {
  id: number;
  role: 'user' | 'assistant';
  kind: 'user' | 'assistant' | 'pending' | 'error';
  content: string;
  toolCalls?: TraceItem[];
  phase?: Phase;
  requestId?: string;
  error?: string;
  stopped?: boolean;
  cancelError?: string;
}

interface UI {
  root: HTMLDivElement;
  ball: HTMLButtonElement;
  ballDot: HTMLSpanElement;
  panel: HTMLElement;
  header: HTMLElement;
  subtitle: HTMLParagraphElement;
  newChatBtn: HTMLButtonElement;
  gearBtn: HTMLButtonElement;
  closeBtn: HTMLButtonElement;
  stateErrorBar: HTMLDivElement;
  stateErrorText: HTMLSpanElement;
  stateRetryBtn: HTMLButtonElement;
  stateSettingsBtn: HTMLButtonElement;
  chatView: HTMLDivElement;
  apiNotice: HTMLDivElement;
  apiNoticeGo: HTMLButtonElement;
  threadScroll: HTMLDivElement;
  emptyState: HTMLDivElement;
  thread: HTMLDivElement;
  linkToast: HTMLDivElement;
  input: HTMLTextAreaElement;
  sendBtn: HTMLButtonElement;
  stopBtn: HTMLButtonElement;
  suggestions: HTMLButtonElement[];
  settingsView: HTMLDivElement;
  apiForm: HTMLFormElement;
  apiUrlInput: HTMLInputElement;
  apiModelInput: HTMLInputElement;
  apiModelSelect: HTMLSelectElement;
  fetchModelsBtn: HTMLButtonElement;
  apiModelStatus: HTMLParagraphElement;
  apiKeyInput: HTMLInputElement;
  apiClearBtn: HTMLButtonElement;
  apiSaveBtn: HTMLButtonElement;
  apiFormStatus: HTMLParagraphElement;
  maxToolRoundsInput: HTMLInputElement;
  mcpForm: HTMLFormElement;
  mcpEnabledInput: HTMLInputElement;
  mcpPortInput: HTMLInputElement;
  mcpTokenInput: HTMLInputElement;
  mcpClearBtn: HTMLButtonElement;
  mcpSaveBtn: HTMLButtonElement;
  mcpFormStatus: HTMLParagraphElement;
  mcpStateDot: HTMLSpanElement;
  mcpStateText: HTMLSpanElement;
  mcpError: HTMLParagraphElement;
  mcpCounts: HTMLParagraphElement;
  endpointCode: HTMLElement;
  copyUrlBtn: HTMLButtonElement;
  copyConfigBtn: HTMLButtonElement;
  copyHint: HTMLParagraphElement;
  backBtn: HTMLButtonElement;
  contextMenu: HTMLDivElement;
  ctxSettingsBtn: HTMLButtonElement;
  ctxResetPosBtn: HTMLButtonElement;
  ctxHideBtn: HTMLButtonElement;
  resizeHandle: HTMLDivElement;
  ballSizeInput: HTMLInputElement;
  ballSizeValue: HTMLSpanElement;
  ballResetBtn: HTMLButtonElement;
}

interface BallGeometry {
  ballLeft: number;
  ballTop: number;
  ballSize: number;
  panelLeft: number;
  panelTop: number;
  panelWidth: number;
  panelHeight: number;
}

interface AnchorInfo {
  anchorX: AIBallAnchorX;
  anchorY: AIBallAnchorY;
  ballGapX: number;
  ballGapY: number;
}

interface GroupDragState {
  pointerId: number;
  kind: 'ball' | 'panel';
  startX: number;
  startY: number;
  startGeo: BallGeometry;
  anchorX: AIBallAnchorX;
  anchorY: AIBallAnchorY;
  gapX: number;
  gapY: number;
  startPrefs: AIBallPrefs;
  moved: boolean;
}

interface PanelResizeState {
  pointerId: number;
  startX: number;
  startY: number;
  startWidth: number;
  startHeight: number;
  startPanelLeft: number;
  startPanelTop: number;
  startPrefs: AIBallPrefs;
  anchorX: AIBallAnchorX;
  anchorY: AIBallAnchorY;
  gapX: number;
  gapY: number;
  sideX: 'left' | 'right';
  sideY: 'top' | 'bottom';
  moved: boolean;
}

const SUGGESTIONS: Array<{ text: string; icon: IconName }> = [
  { text: '找一段技能音效并导出', icon: 'music' },
  { text: '搜几张道具或 UI 图标', icon: 'image' },
  { text: '透明背景视频怎么导出', icon: 'video' },
  { text: '检查提取索引是否就绪', icon: 'listCheck' },
];

/* ---------------------------- 轻量 Markdown ---------------------------- */

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInlineEmphasis(text: string): string {
  return text.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>');
}

/* 链接解析：把模型输出里的 dfae:// 内部链接与 http(s) 外部链接变成可点锚点；
 * 其它协议（javascript:/data: 等）保持转义文本，绝不生成可点击入口。
 * 输入已经过 HTML 转义（& < > " ' 变成实体），所以这里处理的是实体文本。
 * 裸链接结尾常跟中文标点 / Markdown 强调符 / 不成对的右括号，这些不属于地址，
 * 需要裁掉并原样留在锚点外面，否则会拼出打不开的死链接。 */
function resolveInlineLink(raw: string): { kind: 'internal' | 'external'; href: string; consumed: number } | null {
  let url = raw;
  for (let guard = 0; guard < 4; guard++) {
    const before = url;
    url = url.replace(/(?:&quot;|&#39;|&gt;)+$/g, '');
    url = url.replace(/[.,;:!?，。；：！？、…*_~'"\x60]+$/g, '');
    while (url.endsWith(')') && (url.match(/\(/g) || []).length < (url.match(/\)/g) || []).length) url = url.slice(0, -1);
    while (url.endsWith(']') && (url.match(/\[/g) || []).length < (url.match(/\]/g) || []).length) url = url.slice(0, -1);
    if (url === before) break;
  }
  if (!url) return null;
  const probe = url.replace(/&amp;/g, '&');
  if (/^dfae:\/\//i.test(probe)) {
    return parseAIAppLink(probe) ? { kind: 'internal', href: probe, consumed: url.length } : null;
  }
  if (/^https?:\/\//i.test(probe)) {
    try {
      const parsed = new URL(probe);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return { kind: 'external', href: parsed.href, consumed: url.length };
      }
    } catch { /* 非法地址按普通文本展示 */ }
  }
  return null;
}

function renderInlineLinks(text: string): string {
  /* 依次识别：[文字](地址) 或全角 ［文字］（地址） / &lt;地址&gt; / 裸地址。 */
  const re = /\[([^\]\n]+)\][(（]((?:dfae|https?):\/\/[^\s)）]+)[)）]|&lt;((?:dfae|https?):\/\/[^\s]+?)&gt;|((?:dfae|https?):\/\/[^\s]+)/g;
  let out = '';
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    out += formatInlineEmphasis(text.slice(last, match.index));
    const bare = match[4];
    const rawUrl = match[2] !== undefined ? match[2] : match[3] !== undefined ? match[3] : bare;
    const info = resolveInlineLink(rawUrl || '');
    if (!info) {
      out += formatInlineEmphasis(match[0]);
    } else {
      const isBare = bare !== undefined;
      const safeHref = escapeHtml(info.href);
      const label = isBare ? rawUrl.slice(0, info.consumed) : (match[1] !== undefined ? match[1] : rawUrl);
      const inner = formatInlineEmphasis(label);
      if (info.kind === 'internal') {
        out += '<a class="dfai-link" href="' + safeHref + '" data-dfai-link="' + safeHref + '" title="在应用内打开">' + inner + '</a>';
      } else {
        out += '<a class="dfai-link dfai-link--external" href="' + safeHref + '" data-dfai-external="' + safeHref +
          '" target="_blank" rel="noopener noreferrer" title="在浏览器中打开">' + inner + '</a>';
      }
      if (isBare && info.consumed < rawUrl.length) out += formatInlineEmphasis(rawUrl.slice(info.consumed));
    }
    last = match.index + match[0].length;
  }
  out += formatInlineEmphasis(text.slice(last));
  /* 被 ** 包住的链接：强调符号跨在锚点两侧，收拢成 <strong>。 */
  return out.replace(/\*\*(<a class="dfai-link[^>]*>[\s\S]*?<\/a>)\*\*/g, '<strong>$1</strong>');
}

function renderInlineMarkdown(escaped: string): string {
  const parts = escaped.split(/(\x60[^\x60\n]+\x60)/g);
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const isCode =
      i % 2 === 1 &&
      part.length >= 2 &&
      part.charAt(0) === '\x60' &&
      part.charAt(part.length - 1) === '\x60';
    if (isCode) {
      out += '<code class="dfai-md-code">' + part.slice(1, -1) + '</code>';
    } else {
      out += renderInlineLinks(part);
    }
  }
  return out;
}

/* 安全顺序:先做 HTML 转义,再只插入本函数自己生成的白名单标签。
 * 代码块内容在转义后原样保留,行内代码先切出来,避免被再套粗体 / 换行。 */
function renderMarkdown(raw: string): string {
  const escaped = escapeHtml(raw.replace(/\r\n?/g, '\n'));
  const lines = escaped.split('\n');
  const out: string[] = [];
  let buffer: string[] = [];
  const flush = (): void => {
    if (buffer.length) {
      out.push(renderInlineMarkdown(buffer.join('\n')));
      buffer = [];
    }
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*\x60\x60\x60/.test(line)) {
      flush();
      i += 1;
      const code: string[] = [];
      while (i < lines.length && !/^\s*\x60\x60\x60/.test(lines[i])) {
        code.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      out.push('<pre class="dfai-md-pre"><code>' + code.join('\n') + '</code></pre>');
    } else {
      buffer.push(line);
      i += 1;
    }
  }
  flush();
  return out.join('');
}

/* ------------------------------- DOM 小工具 ------------------------------- */

function svgIcon(name: IconName, size = 16, cls = ''): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', cls ? 'dfai-icon ' + cls : 'dfai-icon');
  for (const d of ICON_PATHS[name]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function makeBtn(cls: string, text?: string, iconName?: IconName, iconSize = 15): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = cls;
  btn.setAttribute('data-df-native', '');
  if (iconName) btn.appendChild(svgIcon(iconName, iconSize));
  if (text !== undefined) {
    const label = document.createElement('span');
    label.className = 'dfai-btn-label';
    label.textContent = text;
    btn.appendChild(label);
  }
  return btn;
}

function makeIconButton(label: string, iconName: IconName, titleText: string, size = 16): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'dfai-icon-btn';
  btn.setAttribute('data-df-native', '');
  btn.setAttribute('aria-label', label);
  btn.title = titleText;
  btn.appendChild(svgIcon(iconName, size));
  return btn;
}

function setBtnLabel(btn: HTMLButtonElement, text: string): void {
  const label = btn.querySelector<HTMLElement>('.dfai-btn-label');
  if (label) label.textContent = text;
  else btn.textContent = text;
}

function errorText(err: unknown, fallback: string): string {
  if (typeof err === 'string' && err.trim()) return err.trim();
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  if (err && typeof err === 'object') {
    const message = (err as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) return message.trim();
  }
  return fallback;
}

function isBridgeUsable(candidate: unknown): candidate is AIBridgeLike {
  if (!candidate || typeof candidate !== 'object') return false;
  const bridge = candidate as Partial<AIBridgeLike>;
  return (
    bridge.isDesktop === true &&
    typeof bridge.getState === 'function' &&
    typeof bridge.saveConfig === 'function' &&
    typeof bridge.restartMcp === 'function' &&
    typeof bridge.chat === 'function' &&
    typeof bridge.cancel === 'function'
  );
}

function isLocalBaseUrl(raw: string): boolean {
  const value = (raw || '').trim();
  if (!value) return false;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(value)) return true;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host === '0.0.0.0'
    );
  } catch {
    return false;
  }
}

/* ================================ 挂载入口 ================================ */

export function initAIAssistant(bridge?: AIBridgeLike): void {
  if (document.getElementById('dfaiRoot')) return;
  if (document.documentElement.dataset.ui === 'mobile') return;
  const candidate: unknown = bridge ?? (window as unknown as { dfaeAI?: AIBridgeLike }).dfaeAI;
  if (!isBridgeUsable(candidate)) return;
  const b: AIBridgeLike = candidate;

  let state: AIState | null = null;
  let stateError = '';
  let stateLoading = false;
  let mcpLive: McpStatus | null = null;
  let mcpEventSeq = 0;
  let isOpen = false;
  let view: ViewMode = 'chat';
  let panelAnimated = false;
  let settingsDirty = false;
  let apiBusy = false;
  let modelsBusy = false;
  let modelOptions: ModelOption[] = [];
  let mcpBusy = false;
  let clearApiPending = false;
  let clearTokenPending = false;
  let copyTimer = 0;
  let linkToastTimer = 0;
  let entries: ChatEntry[] = [];
  let entrySeq = 0;
  let requestSeq = 0;
  let pendingEntry: ChatEntry | null = null;
  let activeRequestId: string | null = null;
  let stopRequestedFor: string | null = null;
  let composing = false;

  const ui = buildUI();
  let prefs: AIBallPrefs = readAIBallPrefs();
  let geo: BallGeometry = {
    ballLeft: 0,
    ballTop: 0,
    ballSize: AI_BALL_DEFAULT_SIZE,
    panelLeft: 0,
    panelTop: 0,
    panelWidth: AI_PANEL_DEFAULT_WIDTH,
    panelHeight: AI_PANEL_DEFAULT_HEIGHT,
  };
  let groupDrag: GroupDragState | null = null;
  let panelResize: PanelResizeState | null = null;
  let suppressBallClickUntil = 0;
  let contextMenuOpen = false;
  let viewportRaf = 0;

  function clampNumber(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
  }

  function cssTokenPx(name: string, fallback: number): number {
    try {
      const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      const n = parseFloat(raw);
      return Number.isFinite(n) ? n : fallback;
    } catch {
      return fallback;
    }
  }

  function viewportSize(): { vw: number; vh: number } {
    return {
      vw: Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1),
      vh: Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1),
    };
  }

  /* 位置模型:
   * · 旧数据(只有 right/bottom)或恢复默认时,按旧版自动贴靠算法算出一份初始几何;
   * · 一旦拖动球 / 窗口 / 面板边角,就切换为绑定模型:窗口左上角(panelLeft/panelTop)+
   *   悬浮球吸附边(anchorX/anchorY)+间距(ballGapX/ballGapY)。
   * · 拖动任一一方都是整组平移:窗口与球一起移动,锚点与间距不变;夹紧只限制整组平移,
   *   只有视口小到装不下整组时才收缩面板尺寸 / 间距,尽量不拆散父子关系。 */

  function anchorFromGeo(g: BallGeometry): AnchorInfo {
    const ballCenterX = g.ballLeft + g.ballSize / 2;
    const panelCenterX = g.panelLeft + g.panelWidth / 2;
    const ballCenterY = g.ballTop + g.ballSize / 2;
    const panelCenterY = g.panelTop + g.panelHeight / 2;
    const anchorX: AIBallAnchorX = ballCenterX >= panelCenterX ? 'right' : 'left';
    const anchorY: AIBallAnchorY = ballCenterY >= panelCenterY ? 'bottom' : 'top';
    const ballGapX = anchorX === 'right'
      ? g.panelLeft + g.panelWidth - (g.ballLeft + g.ballSize)
      : g.ballLeft - g.panelLeft;
    const ballGapY = anchorY === 'bottom'
      ? g.ballTop - (g.panelTop + g.panelHeight)
      : g.panelTop - (g.ballTop + g.ballSize);
    return { anchorX, anchorY, ballGapX, ballGapY };
  }

  function computeLegacyGeo(vw: number, vh: number): {
    geo: BallGeometry;
    resizeX: 'left' | 'right';
    resizeY: 'top' | 'bottom';
  } {
    const margin = LAYOUT_MARGIN;
    const ballSize = prefs.size ?? AI_BALL_DEFAULT_SIZE;
    const defaultRight = Math.max(margin, cssTokenPx('--sp-4', 16));
    /* 默认位置比旧版(状态栏 + 8)抬高约 48px:底部状态栏之上再留 56px。 */
    const defaultBottom = Math.max(margin, cssTokenPx('--statusbar-h', 30) + 56);
    const right = prefs.right ?? defaultRight;
    const bottom = prefs.bottom ?? defaultBottom;
    const ballLeft = clampNumber(vw - right - ballSize, margin, Math.max(margin, vw - margin - ballSize));
    const ballTop = clampNumber(vh - bottom - ballSize, margin, Math.max(margin, vh - margin - ballSize));

    const minW = Math.min(AI_PANEL_MIN_WIDTH, Math.max(160, vw - margin * 2));
    const maxW = Math.max(minW, Math.min(AI_PANEL_MAX_WIDTH, vw - margin * 2));
    const panelWidth = Math.round(clampNumber(prefs.panelWidth ?? AI_PANEL_DEFAULT_WIDTH, minW, maxW));
    const minH = Math.min(AI_PANEL_MIN_HEIGHT, Math.max(160, vh - margin * 2));
    const prefH = prefs.panelHeight ?? Math.min(AI_PANEL_DEFAULT_HEIGHT, Math.max(160, vh - 96));
    const aboveAvail = ballTop - PANEL_GAP - margin;
    const belowAvail = vh - margin - (ballTop + ballSize + PANEL_GAP);
    let above: boolean;
    if (aboveAvail >= minH) above = true;
    else if (belowAvail >= minH) above = false;
    else above = aboveAvail >= belowAvail;
    const avail = Math.max(120, above ? aboveAvail : belowAvail);
    let panelHeight = clampNumber(prefH, Math.min(minH, avail), Math.min(AI_PANEL_MAX_HEIGHT, avail));
    panelHeight = Math.min(panelHeight, Math.max(120, vh - margin * 2));
    panelHeight = Math.round(Math.max(40, panelHeight));
    const panelTop = clampNumber(
      above ? ballTop - PANEL_GAP - panelHeight : ballTop + ballSize + PANEL_GAP,
      margin,
      Math.max(margin, vh - margin - panelHeight),
    );

    const alignRight = ballLeft + ballSize / 2 >= vw / 2;
    const panelLeftRaw = alignRight ? ballLeft + ballSize - panelWidth : ballLeft;
    const panelLeft = Math.round(
      clampNumber(panelLeftRaw, margin, Math.max(margin, vw - margin - panelWidth)),
    );
    const panelAboveBall = panelTop + panelHeight <= ballTop + 0.5;

    return {
      geo: { ballLeft, ballTop, ballSize, panelLeft, panelTop, panelWidth, panelHeight },
      resizeX: alignRight ? 'left' : 'right',
      resizeY: panelAboveBall ? 'top' : 'bottom',
    };
  }

  function computeBoundGeo(vw: number, vh: number): {
    geo: BallGeometry;
    resizeX: 'left' | 'right';
    resizeY: 'top' | 'bottom';
  } {
    const margin = LAYOUT_MARGIN;
    const ballSize = prefs.size ?? AI_BALL_DEFAULT_SIZE;
    const anchorX: AIBallAnchorX = prefs.anchorX ?? 'right';
    const anchorY: AIBallAnchorY = prefs.anchorY ?? 'bottom';
    let gapX = prefs.ballGapX ?? 0;
    let gapY = prefs.ballGapY ?? PANEL_GAP;
    const availW = Math.max(1, vw - margin * 2);
    const availH = Math.max(1, vh - margin * 2);

    const minW = Math.min(AI_PANEL_MIN_WIDTH, Math.max(160, availW));
    const maxW = Math.max(minW, Math.min(AI_PANEL_MAX_WIDTH, availW));
    let panelWidth = Math.round(clampNumber(prefs.panelWidth ?? AI_PANEL_DEFAULT_WIDTH, minW, maxW));
    const minH = Math.min(AI_PANEL_MIN_HEIGHT, Math.max(160, availH));
    const prefH = prefs.panelHeight ?? Math.min(AI_PANEL_DEFAULT_HEIGHT, Math.max(160, vh - 96));
    const maxH = Math.max(minH, Math.min(AI_PANEL_MAX_HEIGHT, availH));
    let panelHeight = Math.round(clampNumber(prefH, minH, maxH));

    /* 视口缩小时先缩面板尺寸,给窗口外侧的球留出空间;再不够才收缩锚点间距(极端小窗)。 */
    const floorW = Math.max(40, Math.min(160, availW));
    const floorH = Math.max(40, Math.min(120, availH));
    const extX = Math.max(0, -gapX);
    if (panelWidth + extX > availW) panelWidth = Math.max(floorW, Math.min(panelWidth, availW - extX));
    const extY = Math.max(0, gapY + ballSize);
    if (panelHeight + extY > availH) panelHeight = Math.max(floorH, Math.min(panelHeight, availH - extY));
    const minGapX = panelWidth - availW;
    const maxGapX = availW - ballSize;
    gapX = minGapX <= maxGapX ? clampNumber(gapX, minGapX, maxGapX) : clampNumber(gapX, maxGapX, minGapX);
    const minGapY = -availH;
    const maxGapY = availH - panelHeight - ballSize;
    gapY = minGapY <= maxGapY ? clampNumber(gapY, minGapY, maxGapY) : clampNumber(gapY, maxGapY, minGapY);

    const relX = anchorX === 'left' ? gapX : panelWidth - gapX - ballSize;
    const relY = anchorY === 'top' ? -gapY - ballSize : panelHeight + gapY;
    const panelMaxLeft = Math.max(margin, vw - margin - panelWidth);
    const panelMaxTop = Math.max(margin, vh - margin - panelHeight);
    /* 整组平移的可行区间:窗口和球同时留在视口内,间距保持不变。 */
    const loX = Math.max(margin, margin - relX);
    const hiX = Math.max(loX, Math.min(panelMaxLeft, vw - margin - ballSize - relX));
    const loY = Math.max(margin, margin - relY);
    const hiY = Math.max(loY, Math.min(panelMaxTop, vh - margin - ballSize - relY));
    const desiredLeft = prefs.panelLeft ?? panelMaxLeft;
    const desiredTop = prefs.panelTop ?? panelMaxTop;
    const panelLeft = Math.round(clampNumber(desiredLeft, loX, hiX));
    const panelTop = Math.round(clampNumber(desiredTop, loY, hiY));
    const ballLeft = Math.round(panelLeft + relX);
    const ballTop = Math.round(panelTop + relY);

    return {
      geo: { ballLeft, ballTop, ballSize, panelLeft, panelTop, panelWidth, panelHeight },
      resizeX: anchorX === 'right' ? 'left' : 'right',
      resizeY: anchorY === 'bottom' ? 'top' : 'bottom',
    };
  }

  function updateLayout(): void {
    const { vw, vh } = viewportSize();
    const layout = hasAIBoundLayout(prefs) ? computeBoundGeo(vw, vh) : computeLegacyGeo(vw, vh);
    geo = layout.geo;

    ui.root.style.setProperty('--dfai-ball-size', geo.ballSize + 'px');
    /* 球的可视内容要一起变大,不能只放大底片:图标保持约 1/2,状态点保持约 1/4。 */
    ui.root.style.setProperty('--dfai-ball-icon-size', Math.round(geo.ballSize * 0.5) + 'px');
    ui.root.style.setProperty('--dfai-ball-dot-size', Math.max(10, Math.round(geo.ballSize * 0.27)) + 'px');
    ui.root.style.setProperty('--dfai-ball-left', geo.ballLeft + 'px');
    ui.root.style.setProperty('--dfai-ball-top', geo.ballTop + 'px');

    ui.panel.style.left = geo.panelLeft + 'px';
    ui.panel.style.top = geo.panelTop + 'px';
    ui.panel.style.width = geo.panelWidth + 'px';
    ui.panel.style.height = geo.panelHeight + 'px';
    ui.panel.dataset.resizeX = layout.resizeX;
    ui.panel.dataset.resizeY = layout.resizeY;
    ui.panel.style.transformOrigin =
      (layout.resizeX === 'left' ? 'right' : 'left') + ' ' + (layout.resizeY === 'top' ? 'bottom' : 'top');
  }

  function ensureBoundModel(): void {
    if (hasAIBoundLayout(prefs)) return;
    const anchor = anchorFromGeo(geo);
    prefs.panelLeft = geo.panelLeft;
    prefs.panelTop = geo.panelTop;
    prefs.anchorX = anchor.anchorX;
    prefs.anchorY = anchor.anchorY;
    prefs.ballGapX = anchor.ballGapX;
    prefs.ballGapY = anchor.ballGapY;
  }

  /* 把实际夹紧后的几何写回内存偏好,同时同步旧版 right/bottom 降级快照。 */
  function syncBoundPrefsToGeo(anchorX?: AIBallAnchorX | null, anchorY?: AIBallAnchorY | null): void {
    const derived = anchorFromGeo(geo);
    const ax = anchorX ?? prefs.anchorX ?? derived.anchorX;
    const ay = anchorY ?? prefs.anchorY ?? derived.anchorY;
    prefs.panelLeft = geo.panelLeft;
    prefs.panelTop = geo.panelTop;
    prefs.anchorX = ax;
    prefs.anchorY = ay;
    prefs.ballGapX = ax === 'right'
      ? geo.panelLeft + geo.panelWidth - (geo.ballLeft + geo.ballSize)
      : geo.ballLeft - geo.panelLeft;
    prefs.ballGapY = ay === 'bottom'
      ? geo.ballTop - (geo.panelTop + geo.panelHeight)
      : geo.panelTop - (geo.ballTop + geo.ballSize);
    const { vw, vh } = viewportSize();
    prefs.right = Math.round(Math.max(0, vw - geo.ballLeft - geo.ballSize));
    prefs.bottom = Math.round(Math.max(0, vh - geo.ballTop - geo.ballSize));
  }

  function boundGeometryPatch(): Partial<AIBallPrefs> {
    return {
      panelLeft: prefs.panelLeft,
      panelTop: prefs.panelTop,
      anchorX: prefs.anchorX,
      anchorY: prefs.anchorY,
      ballGapX: prefs.ballGapX,
      ballGapY: prefs.ballGapY,
      right: prefs.right,
      bottom: prefs.bottom,
    };
  }

  function resetPositionPrefs(): void {
    saveAIBallPrefs({
      right: null,
      bottom: null,
      panelLeft: null,
      panelTop: null,
      anchorX: null,
      anchorY: null,
      ballGapX: null,
      ballGapY: null,
    });
  }

  function moveBoundGroupBy(dx: number, dy: number): void {
    if (!hasAIBoundLayout(prefs)) ensureBoundModel();
    const derived = anchorFromGeo(geo);
    const anchorX = prefs.anchorX ?? derived.anchorX;
    const anchorY = prefs.anchorY ?? derived.anchorY;
    const start = { ...geo };
    prefs.panelLeft = start.panelLeft + dx;
    prefs.panelTop = start.panelTop + dy;
    prefs.anchorX = anchorX;
    prefs.anchorY = anchorY;
    updateLayout();
    syncBoundPrefsToGeo(anchorX, anchorY);
    saveAIBallPrefs(boundGeometryPatch());
  }

  function syncBallSettingsUi(): void {
    const size = prefs.size ?? AI_BALL_DEFAULT_SIZE;
    const text = String(size);
    if (ui.ballSizeInput.value !== text) ui.ballSizeInput.value = text;
    ui.ballSizeValue.textContent = size + ' px';
    syncRangeFill(ui.ballSizeInput);
  }

  function applyPrefsFromStorage(): void {
    prefs = readAIBallPrefs();
    if (prefs.hidden) {
      closeContextMenu();
      if (isOpen) closePanel(false);
      if (document.activeElement instanceof HTMLElement && ui.root.contains(document.activeElement)) {
        document.activeElement.blur();
      }
    }
    ui.ball.hidden = prefs.hidden;
    syncBallSettingsUi();
    updateLayout();
  }

  function closeContextMenu(restoreFocus = false): void {
    if (!contextMenuOpen) return;
    contextMenuOpen = false;
    ui.contextMenu.hidden = true;
    if (restoreFocus && !prefs.hidden) ui.ball.focus({ preventScroll: true });
  }

  function showContextMenu(x: number, y: number): void {
    if (prefs.hidden) return;
    contextMenuOpen = true;
    ui.contextMenu.hidden = false;
    const { vw, vh } = viewportSize();
    ui.contextMenu.style.left = '0px';
    ui.contextMenu.style.top = '0px';
    const rect = ui.contextMenu.getBoundingClientRect();
    const left = clampNumber(x, LAYOUT_MARGIN, Math.max(LAYOUT_MARGIN, vw - rect.width - LAYOUT_MARGIN));
    const top = clampNumber(y, LAYOUT_MARGIN, Math.max(LAYOUT_MARGIN, vh - rect.height - LAYOUT_MARGIN));
    ui.contextMenu.style.left = Math.round(left) + 'px';
    ui.contextMenu.style.top = Math.round(top) + 'px';
    ui.ctxSettingsBtn.focus({ preventScroll: true });
  }

  function hideBall(): void {
    saveAIBallPrefs({ hidden: true });
  }

  function scheduleLayout(): void {
    if (viewportRaf) return;
    viewportRaf = window.requestAnimationFrame(() => {
      viewportRaf = 0;
      closeContextMenu();
      updateLayout();
    });
  }

  /* --------------------------- 状态读取与派生 --------------------------- */

  function currentMcp(): McpStatus | null {
    return mcpLive ?? (state ? state.mcp : null);
  }

  function currentEndpoint(): string {
    const mcp = currentMcp();
    return mcp && typeof mcp.endpoint === 'string' ? mcp.endpoint.trim() : '';
  }

  function needsApiKeyConfig(): boolean {
    const cfg = state ? state.config : null;
    return !!cfg && !cfg.hasApiKey && !isLocalBaseUrl(cfg.baseUrl || '');
  }

  function adoptFetchedState(next: AIState, seqAtStart: number): void {
    state = next;
    if (mcpEventSeq === seqAtStart) mcpLive = null;
  }

  async function fetchStateOnce(): Promise<{ state: AIState | null; error: string; seq: number }> {
    const seq = mcpEventSeq;
    try {
      const res = await b.getState();
      if (!res) return { state: null, error: '服务未返回状态', seq };
      if (res.ok === false) {
        const reason = (res.error || '请稍后重试').replace(/\s+/g, ' ').trim() || '请稍后重试';
        return { state: res, error: reason, seq };
      }
      return { state: res, error: '', seq };
    } catch (err) {
      return { state: null, error: errorText(err, '请稍后重试'), seq };
    }
  }

  async function loadState(): Promise<void> {
    if (stateLoading) return;
    stateLoading = true;
    renderStateErrorBar();
    const seqAtStart = mcpEventSeq;
    try {
      const res = await b.getState();
      if (res && res.ok === false) {
        adoptFetchedState(res, seqAtStart);
        stateError = (res.error || '请稍后重试').replace(/\s+/g, ' ').trim() || '请稍后重试';
      } else if (res) {
        adoptFetchedState(res, seqAtStart);
        stateError = '';
      } else {
        stateError = '服务未返回状态';
      }
    } catch (err) {
      stateError = errorText(err, '请稍后重试');
    } finally {
      stateLoading = false;
      renderAllStateDependent();
      if (state && view === 'settings' && !settingsDirty) {
        populateSettingsFromState();
      }
      updateSettingsControls();
    }
  }

  function handleMcpStatus(status: McpStatus): void {
    if (!status || typeof status !== 'object') return;
    mcpEventSeq += 1;
    mcpLive = status;
    renderHeaderAndBall();
    renderMcpInfo();
  }

  /* ------------------------------ 面板开关 ------------------------------ */

  function renderHeaderAndBall(): void {
    const mcp = currentMcp();
    let subtitle: string;
    if (mcp) {
      const tools = typeof mcp.toolCount === 'number' && isFinite(mcp.toolCount) ? mcp.toolCount : 0;
      subtitle = mcp.running ? 'MCP 在线 · ' + tools + ' 个工具' : 'MCP 未启动';
    } else if (stateError) {
      subtitle = '服务状态读取失败';
    } else {
      subtitle = '正在读取服务状态…';
    }
    if (needsApiKeyConfig()) subtitle += ' · 未配置 API Key';
    if (ui.subtitle.textContent !== subtitle) ui.subtitle.textContent = subtitle;
    ui.subtitle.title = subtitle;

    const online = !!(mcp && mcp.running);
    ui.ballDot.dataset.online = online ? 'true' : 'false';
    let statusText: string;
    if (mcp) statusText = online ? 'MCP 在线' : 'MCP 未启动';
    else if (stateError) statusText = '服务状态读取失败';
    else statusText = '正在读取服务状态';
    ui.ball.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    ui.ball.setAttribute('aria-label', '素材助手，' + statusText + '，' + (isOpen ? '收起面板' : '打开面板'));
    ui.ball.title = (isOpen ? '收起' : '打开') + '素材助手 · ' + statusText;
  }

  function renderApiNotice(): void {
    ui.apiNotice.hidden = !needsApiKeyConfig();
  }

  function renderStateErrorBar(): void {
    const hasError = stateError.trim().length > 0;
    ui.stateErrorBar.hidden = !hasError;
    if (!hasError) {
      ui.stateErrorText.textContent = '';
      ui.stateErrorText.removeAttribute('title');
    } else {
      const line = ('无法读取配置：' + stateError).replace(/\s+/g, ' ').trim();
      ui.stateErrorText.textContent = line;
      ui.stateErrorText.title = line;
    }
    ui.stateRetryBtn.disabled = stateLoading;
    setBtnLabel(ui.stateRetryBtn, stateLoading ? '重试中…' : '重试');
  }

  function renderMcpInfo(): void {
    const mcp = currentMcp();
    const online = !!(mcp && mcp.running);
    const endpoint = currentEndpoint();
    ui.mcpStateDot.dataset.online = online ? 'true' : 'false';

    if (online) {
      ui.mcpStateText.textContent = endpoint ? '在线 · ' + endpoint : '在线';
    } else if (!mcp && !stateError) {
      ui.mcpStateText.textContent = '正在读取状态…';
    } else {
      ui.mcpStateText.textContent = '未启动';
    }

    const reason = mcp && typeof mcp.lastError === 'string' ? mcp.lastError.trim() : '';
    if (!online && reason) {
      ui.mcpError.hidden = false;
      ui.mcpError.textContent = '错误原因：' + reason;
    } else {
      ui.mcpError.hidden = true;
      ui.mcpError.textContent = '';
    }

    const toolCount = mcp && typeof mcp.toolCount === 'number' && isFinite(mcp.toolCount) ? mcp.toolCount : 0;
    const clients = mcp && typeof mcp.clients === 'number' && isFinite(mcp.clients) ? mcp.clients : 0;
    ui.mcpCounts.textContent = '工具 ' + toolCount + ' 个 · 客户端 ' + clients + ' 个';

    ui.endpointCode.textContent = endpoint || '服务启动后显示访问地址';
    ui.endpointCode.dataset.empty = endpoint ? 'false' : 'true';
    ui.copyUrlBtn.disabled = !endpoint;
    ui.copyConfigBtn.disabled = !endpoint;
  }

  function renderAllStateDependent(): void {
    renderHeaderAndBall();
    renderApiNotice();
    renderStateErrorBar();
    renderMcpInfo();
    updateSecretUi();
  }

  function syncViewVisibility(): void {
    const inSettings = view === 'settings';
    ui.chatView.hidden = inSettings;
    ui.settingsView.hidden = !inSettings;
    ui.gearBtn.setAttribute('aria-pressed', inSettings ? 'true' : 'false');
    ui.gearBtn.setAttribute('aria-label', inSettings ? '返回对话' : '设置');
    ui.gearBtn.title = inSettings ? '返回对话' : '设置';
  }

  function openPanel(): void {
    if (isOpen) return;
    isOpen = true;
    view = 'chat';
    settingsDirty = false;
    syncViewVisibility();
    ui.panel.hidden = false;
    ui.ball.setAttribute('aria-expanded', 'true');
    if (!panelAnimated) {
      panelAnimated = true;
      ui.panel.classList.add('dfai-is-entering');
      let cleared = false;
      const clear = (): void => {
        if (cleared) return;
        cleared = true;
        ui.panel.classList.remove('dfai-is-entering');
      };
      ui.panel.addEventListener('animationend', clear, { once: true });
      window.setTimeout(clear, 260);
    }
    renderHeaderAndBall();
    updateComposerState();
    autoSizeInput();
    scrollToBottom();
    ui.input.focus({ preventScroll: true });
  }

  function closePanel(focusBall = true): void {
    if (!isOpen) return;
    isOpen = false;
    ui.panel.hidden = true;
    ui.panel.classList.remove('dfai-is-entering');
    if (linkToastTimer) { window.clearTimeout(linkToastTimer); linkToastTimer = 0; }
    ui.linkToast.hidden = true;
    ui.ball.setAttribute('aria-expanded', 'false');
    renderHeaderAndBall();
    if (focusBall) ui.ball.focus({ preventScroll: true });
  }

  function showSettings(focusField: boolean): void {
    if (!isOpen) return;
    if (view !== 'settings') {
      view = 'settings';
      populateSettingsFromState();
      setFormStatus(ui.apiFormStatus, '', '');
      setFormStatus(ui.mcpFormStatus, '', '');
    }
    syncBallSettingsUi();
    syncViewVisibility();
    renderMcpInfo();
    if (focusField) ui.apiUrlInput.focus({ preventScroll: true });
  }

  function showChatView(focusInput: boolean): void {
    view = 'chat';
    settingsDirty = false;
    clearApiPending = false;
    clearTokenPending = false;
    syncViewVisibility();
    updateComposerState();
    if (focusInput && isOpen) {
      scrollToBottom();
      ui.input.focus({ preventScroll: true });
    }
  }

  function handleDocumentKeydown(ev: KeyboardEvent): void {
    if (ev.key !== 'Escape' || ev.isComposing || ev.keyCode === 229) return;
    if (contextMenuOpen) {
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      closeContextMenu(true);
      return;
    }
    if (!isOpen) return;
    const active = document.activeElement;
    const allowed =
      !active ||
      active === document.body ||
      active === document.documentElement ||
      (active instanceof Node && ui.root.contains(active));
    if (!allowed) return;
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation();
    if (view === 'settings') showChatView(true);
    else closePanel();
  }

  /* ------------------------------ 设置表单 ------------------------------ */

  function setFormStatus(node: HTMLElement, text: string, stateName: '' | 'ok' | 'error' | 'warn'): void {
    node.textContent = text;
    if (stateName) node.dataset.state = stateName;
    else node.removeAttribute('data-state');
  }

  function resetModelList(): void {
    modelOptions = [];
    ui.apiModelSelect.replaceChildren();
    ui.apiModelSelect.hidden = true;
    ui.apiModelSelect.disabled = true;
    setFormStatus(ui.apiModelStatus, '', '');
  }

  function syncModelSelect(): void {
    if (ui.apiModelSelect.hidden) return;
    const current = ui.apiModelInput.value.trim();
    ui.apiModelSelect.value = modelOptions.some((m) => m.id === current) ? current : '';
  }

  function populateModelSelect(): void {
    ui.apiModelSelect.replaceChildren();
    const hint = document.createElement('option');
    hint.value = '';
    hint.textContent = '选择模型（' + modelOptions.length + ' 个）';
    ui.apiModelSelect.appendChild(hint);
    for (const item of modelOptions) {
      const opt = document.createElement('option');
      opt.value = item.id;
      opt.textContent = item.name && item.name !== item.id ? item.name + '（' + item.id + '）' : item.id;
      ui.apiModelSelect.appendChild(opt);
    }
    ui.apiModelSelect.hidden = false;
    syncModelSelect();
  }

  function chooseModelFromList(): void {
    if (modelsBusy) return;
    const id = ui.apiModelSelect.value;
    if (!id) return;
    ui.apiModelInput.value = id;
    settingsDirty = true;
    setFormStatus(ui.apiFormStatus, '', '');
    setFormStatus(ui.apiModelStatus, '已选择 ' + id + '，点击「保存」生效', 'ok');
  }

  async function fetchModelList(): Promise<void> {
    if (modelsBusy || apiBusy) return;
    const baseUrl = ui.apiUrlInput.value.trim();
    if (!baseUrl) {
      setFormStatus(ui.apiModelStatus, '请先填写 API 地址，再拉取模型列表', 'error');
      ui.apiUrlInput.focus();
      return;
    }
    if (typeof b.listModels !== 'function') {
      setFormStatus(ui.apiModelStatus, '当前主进程不支持拉取模型列表，请重新启动或更新应用后再试', 'error');
      return;
    }
    modelsBusy = true;
    updateSettingsControls();
    setFormStatus(ui.apiModelStatus, '正在拉取模型列表…', '');
    const opts: { baseUrl: string; apiKey?: string; clearApiKey?: boolean } = { baseUrl };
    const typedKey = ui.apiKeyInput.value.trim();
    if (typedKey) opts.apiKey = typedKey;
    else if (clearApiPending) opts.clearApiKey = true;
    try {
      const res = await b.listModels(opts);
      if (!res || !res.ok) {
        resetModelList();
        const msg = res && typeof res.error === 'string' && res.error.trim() ? res.error.trim() : '拉取模型列表失败';
        setFormStatus(ui.apiModelStatus, msg, 'error');
      } else {
        const list = Array.isArray(res.models)
          ? res.models
              .filter((m): m is ModelOption => !!m && typeof m.id === 'string' && m.id.trim().length > 0)
              .map((m) => ({ id: m.id.trim(), name: typeof m.name === 'string' ? m.name.trim() : undefined }))
          : [];
        if (!list.length) {
          resetModelList();
          setFormStatus(ui.apiModelStatus, '接口没有返回可用模型', 'error');
        } else {
          modelOptions = list;
          populateModelSelect();
          setFormStatus(ui.apiModelStatus, '已获取 ' + modelOptions.length + ' 个模型，可在下方选择', 'ok');
        }
      }
    } catch (err) {
      resetModelList();
      setFormStatus(ui.apiModelStatus, errorText(err, '拉取模型列表失败'), 'error');
    } finally {
      modelsBusy = false;
      updateSettingsControls();
    }
  }

  function updateSecretUi(): void {
    const cfg = state ? state.config : null;
    const hasKey = !!(cfg && cfg.hasApiKey);
    const keyHint = cfg && typeof cfg.apiKeyHint === 'string' ? cfg.apiKeyHint.trim() : '';
    ui.apiKeyInput.placeholder = clearApiPending
      ? '保存后清除已保存的密钥'
      : hasKey
        ? keyHint
          ? '已保存 ' + keyHint
          : '已保存'
        : '输入 API Key';

    const mcpCfg = cfg ? cfg.mcp : null;
    const hasToken = !!(mcpCfg && mcpCfg.hasToken);
    const tokenHint = mcpCfg && typeof mcpCfg.tokenHint === 'string' ? mcpCfg.tokenHint.trim() : '';
    ui.mcpTokenInput.placeholder = clearTokenPending
      ? '保存后清除已保存的令牌'
      : hasToken
        ? tokenHint
          ? '已保存 ' + tokenHint
          : '已保存'
        : '未设置访问令牌（可选）';

    ui.apiClearBtn.disabled = apiBusy || modelsBusy || (!hasKey && !clearApiPending);
    ui.apiClearBtn.setAttribute('aria-pressed', clearApiPending ? 'true' : 'false');
    ui.apiClearBtn.classList.toggle('dfai-is-armed', clearApiPending);
    setBtnLabel(ui.apiClearBtn, clearApiPending ? '撤销清除' : '清除');
    ui.apiClearBtn.title = clearApiPending
      ? '取消清除，保留已保存的密钥'
      : hasKey
        ? '保存后清除已保存的密钥'
        : '尚未保存 API Key';

    ui.mcpClearBtn.disabled = mcpBusy || (!hasToken && !clearTokenPending);
    ui.mcpClearBtn.setAttribute('aria-pressed', clearTokenPending ? 'true' : 'false');
    ui.mcpClearBtn.classList.toggle('dfai-is-armed', clearTokenPending);
    setBtnLabel(ui.mcpClearBtn, clearTokenPending ? '撤销清除' : '清除');
    ui.mcpClearBtn.title = clearTokenPending
      ? '取消清除，保留已保存的访问令牌'
      : hasToken
        ? '保存后清除已保存的访问令牌'
        : '尚未保存访问令牌';
  }

  function updateSettingsControls(): void {
    const apiLocked = apiBusy || modelsBusy;
    ui.apiUrlInput.disabled = apiLocked;
    ui.apiModelInput.disabled = apiLocked;
    ui.apiKeyInput.disabled = apiLocked;
    ui.maxToolRoundsInput.disabled = apiLocked;
    ui.apiSaveBtn.disabled = apiLocked;
    ui.fetchModelsBtn.disabled = apiLocked;
    setBtnLabel(ui.fetchModelsBtn, modelsBusy ? '拉取中…' : '拉取模型列表');
    ui.apiModelSelect.disabled = apiLocked || ui.apiModelSelect.hidden;
    setBtnLabel(ui.apiSaveBtn, apiBusy ? '保存中…' : '保存');

    ui.mcpEnabledInput.disabled = mcpBusy;
    ui.mcpPortInput.disabled = mcpBusy;
    ui.mcpTokenInput.disabled = mcpBusy;
    ui.mcpSaveBtn.disabled = mcpBusy;
    setBtnLabel(ui.mcpSaveBtn, mcpBusy ? '保存并重启中…' : '保存并重启服务');
    updateSecretUi();
  }

  function populateSettingsFromState(): void {
    const cfg = state ? state.config : null;
    ui.apiUrlInput.value = cfg && typeof cfg.baseUrl === 'string' ? cfg.baseUrl : '';
    ui.apiModelInput.value = cfg && typeof cfg.model === 'string' ? cfg.model : '';
    ui.apiKeyInput.value = '';
    const rounds =
      cfg && typeof cfg.maxToolRounds === 'number' && Number.isFinite(cfg.maxToolRounds)
        ? Math.round(cfg.maxToolRounds)
        : DEFAULT_MAX_TOOL_ROUNDS;
    ui.maxToolRoundsInput.value = String(
      clampNumber(rounds, MIN_TOOL_ROUNDS, MAX_TOOL_ROUNDS),
    );
    resetModelList();

    const mcpCfg = cfg ? cfg.mcp : null;
    ui.mcpEnabledInput.checked = !!(mcpCfg && mcpCfg.enabled);
    const port = mcpCfg && typeof mcpCfg.port === 'number' && isFinite(mcpCfg.port) ? mcpCfg.port : DEFAULT_MCP_PORT;
    ui.mcpPortInput.value = String(port);
    ui.mcpTokenInput.value = '';

    clearApiPending = false;
    clearTokenPending = false;
    settingsDirty = false;
    updateSecretUi();
  }

  async function saveApi(): Promise<void> {
    if (apiBusy || modelsBusy) return;
    const roundsRaw = ui.maxToolRoundsInput.value.trim();
    const maxRounds = Number(roundsRaw);
    if (
      !roundsRaw ||
      !Number.isInteger(maxRounds) ||
      maxRounds < MIN_TOOL_ROUNDS ||
      maxRounds > MAX_TOOL_ROUNDS
    ) {
      setFormStatus(
        ui.apiFormStatus,
        '工具调用轮数需为 ' + MIN_TOOL_ROUNDS + '–' + MAX_TOOL_ROUNDS + ' 的整数',
        'error',
      );
      ui.maxToolRoundsInput.focus();
      return;
    }
    apiBusy = true;
    updateSettingsControls();
    setFormStatus(ui.apiFormStatus, '', '');
    const patch: AIPatch = {
      baseUrl: ui.apiUrlInput.value.trim(),
      model: ui.apiModelInput.value.trim(),
      maxToolRounds: maxRounds,
    };
    const typedKey = ui.apiKeyInput.value.trim();
    if (typedKey) patch.apiKey = typedKey;
    else if (clearApiPending) patch.clearApiKey = true;

    let message = '';
    let stateName: '' | 'ok' | 'error' | 'warn' = '';
    try {
      const res = await b.saveConfig(patch);
      if (!res || !res.ok) {
        message = res && res.error ? res.error.trim() || '保存失败' : '保存失败';
        stateName = 'error';
      } else {
        const seqAtStart = mcpEventSeq;
        if (res.state) adoptFetchedState(res.state, seqAtStart);
        const fresh = await fetchStateOnce();
        if (fresh.state) adoptFetchedState(fresh.state, fresh.seq);
        stateError = fresh.error;
        renderAllStateDependent();
        populateSettingsFromState();
        message = '已保存';
        stateName = 'ok';
      }
    } catch (err) {
      message = errorText(err, '保存失败');
      stateName = 'error';
    } finally {
      apiBusy = false;
      updateSettingsControls();
    }
    renderHeaderAndBall();
    renderApiNotice();
    renderStateErrorBar();
    setFormStatus(ui.apiFormStatus, message, stateName);
  }

  async function saveMcp(): Promise<void> {
    if (mcpBusy) return;
    const rawPort = ui.mcpPortInput.value.trim();
    const port = Number(rawPort);
    if (!rawPort || !isFinite(port) || Math.floor(port) !== port || port < 1 || port > 65535) {
      setFormStatus(ui.mcpFormStatus, '端口需为 1–65535 的整数', 'error');
      ui.mcpPortInput.focus();
      return;
    }
    mcpBusy = true;
    updateSettingsControls();
    setFormStatus(ui.mcpFormStatus, '', '');
    const mcpPatch: { enabled: boolean; port: number; token?: string; clearToken?: boolean } = {
      enabled: ui.mcpEnabledInput.checked,
      port,
    };
    const typedToken = ui.mcpTokenInput.value.trim();
    if (typedToken) mcpPatch.token = typedToken;
    else if (clearTokenPending) mcpPatch.clearToken = true;

    let message = '';
    let stateName: '' | 'ok' | 'error' | 'warn' = '';
    try {
      const saveRes = await b.saveConfig({ mcp: mcpPatch });
      if (!saveRes || !saveRes.ok) {
        message = saveRes && saveRes.error ? saveRes.error.trim() || '保存失败' : '保存失败';
        stateName = 'error';
      } else {
        const saveSeq = mcpEventSeq;
        if (saveRes.state) adoptFetchedState(saveRes.state, saveSeq);
        renderAllStateDependent();

        let restartRes: { ok: boolean; error?: string; state?: AIState } | null = null;
        try {
          restartRes = await b.restartMcp();
        } catch (err) {
          restartRes = { ok: false, error: errorText(err, '服务重启失败') };
        }
        const restartSeq = mcpEventSeq;
        if (restartRes && restartRes.state) adoptFetchedState(restartRes.state, restartSeq);
        const fresh = await fetchStateOnce();
        if (fresh.state) adoptFetchedState(fresh.state, fresh.seq);
        stateError = fresh.error;
        renderAllStateDependent();
        populateSettingsFromState();

        if (!restartRes || !restartRes.ok) {
          message = restartRes && restartRes.error ? restartRes.error.trim() || '服务重启失败' : '服务重启失败';
          stateName = 'error';
        } else if (fresh.error) {
          message = '已保存，但刷新状态失败：' + fresh.error;
          stateName = 'warn';
        } else if (currentMcp() && currentMcp()!.running) {
          message = '已保存，服务已重启';
          stateName = 'ok';
        } else if (state && state.config && state.config.mcp && state.config.mcp.enabled === false) {
          message = '已保存，服务已关闭';
          stateName = 'ok';
        } else {
          message = '已保存，服务未启动';
          stateName = 'warn';
        }
      }
    } catch (err) {
      message = errorText(err, '保存或重启失败');
      stateName = 'error';
      const fresh = await fetchStateOnce();
      if (fresh.state) adoptFetchedState(fresh.state, fresh.seq);
      stateError = fresh.error;
      renderAllStateDependent();
    } finally {
      mcpBusy = false;
      updateSettingsControls();
    }
    renderHeaderAndBall();
    renderApiNotice();
    renderStateErrorBar();
    renderMcpInfo();
    setFormStatus(ui.mcpFormStatus, message, stateName);
  }

  /* ------------------------------- 复制 ------------------------------- */

  async function copyText(text: string): Promise<boolean> {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      /* 落到 textarea + execCommand 兜底 */
    }
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let ta: HTMLTextAreaElement | null = null;
    try {
      ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.setAttribute('aria-hidden', 'true');
      ta.style.position = 'fixed';
      ta.style.top = '0';
      ta.style.left = '0';
      ta.style.width = '1px';
      ta.style.height = '1px';
      ta.style.padding = '0';
      ta.style.border = '0';
      ta.style.opacity = '0';
      ta.style.pointerEvents = 'none';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, text.length);
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      if (ta && ta.parentNode) ta.parentNode.removeChild(ta);
      if (previous && previous.isConnected) previous.focus({ preventScroll: true });
    }
  }

  function flashCopy(message: string, ok: boolean): void {
    ui.copyHint.textContent = message;
    if (ok) ui.copyHint.dataset.state = 'ok';
    else ui.copyHint.dataset.state = 'error';
    if (copyTimer) window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => {
      copyTimer = 0;
      ui.copyHint.textContent = '';
      ui.copyHint.removeAttribute('data-state');
    }, 1800);
  }

  async function copyFromSettings(kind: 'url' | 'config'): Promise<void> {
    const endpoint = currentEndpoint();
    if (!endpoint) {
      flashCopy('服务未启动，暂无可复制的地址', false);
      return;
    }
    const text =
      kind === 'url'
        ? endpoint
        : JSON.stringify({ mcpServers: { 'dfae-assets': { url: endpoint } } });
    const ok = await copyText(text);
    if (ok) flashCopy(kind === 'url' ? '已复制访问地址' : '已复制 MCP 配置', true);
    else flashCopy('复制失败，请手动选择地址复制', false);
  }

  /* ------------------------------ 对话渲染 ------------------------------ */

  function isNearBottom(): boolean {
    const box = ui.threadScroll;
    return box.scrollHeight - box.scrollTop - box.clientHeight < 48;
  }

  function scrollToBottom(): void {
    ui.threadScroll.scrollTop = ui.threadScroll.scrollHeight;
  }

  function renderTraceList(tools: TraceItem[]): HTMLElement {
    const wrap = el('div', 'dfai-trace');
    wrap.setAttribute('role', 'list');
    wrap.setAttribute('aria-label', '工具调用轨迹');
    for (const t of tools) {
      const item = el('div', 'dfai-trace-item');
      item.setAttribute('role', 'listitem');
      const wait = typeof t.ok !== 'boolean';
      const ok = t.ok === true;
      item.dataset.state = wait ? 'pending' : ok ? 'ok' : 'fail';
      const mark = svgIcon(wait ? 'spin' : ok ? 'check' : 'cross', 12, wait ? 'dfai-spin' : '');
      mark.classList.add('dfai-trace-icon');
      item.appendChild(mark);
      const textWrap = el('span', 'dfai-trace-text');
      const labelText = (t.label && t.label.trim()) || t.name || '工具';
      textWrap.appendChild(el('span', 'dfai-trace-label', labelText));
      const summaryText = typeof t.summary === 'string' ? t.summary.trim() : '';
      if (summaryText) {
        textWrap.appendChild(el('span', 'dfai-trace-summary', summaryText));
        item.title = labelText + '：' + summaryText;
      }
      item.appendChild(textWrap);
      wrap.appendChild(item);
    }
    return wrap;
  }

  function renderEntry(entry: ChatEntry, index: number, total: number): HTMLElement {
    const row = el('div', 'dfai-msg ' + (entry.role === 'user' ? 'dfai-msg--user' : 'dfai-msg--assistant'));
    if (entry.role === 'user') {
      row.appendChild(el('div', 'dfai-bubble dfai-bubble--user', entry.content));
      return row;
    }

    const tools = entry.toolCalls;
    if (tools && tools.length) row.appendChild(renderTraceList(tools));

    if (entry.kind === 'pending') {
      const bubble = el('div', 'dfai-bubble dfai-bubble--assistant dfai-pending');
      const line = el('div', 'dfai-pending-row');
      const spinner = el('span', 'dfai-spinner');
      spinner.setAttribute('aria-hidden', 'true');
      spinner.appendChild(svgIcon('spin', 14, 'dfai-spin'));
      const stopping = !!(stopRequestedFor && stopRequestedFor === entry.requestId);
      const label = el('span', 'dfai-pending-text', stopping ? '正在停止…' : PHASE_LABEL[entry.phase || 'thinking']);
      line.append(spinner, label);
      bubble.appendChild(line);
      if (entry.cancelError) bubble.appendChild(el('p', 'dfai-pending-error', entry.cancelError));
      row.appendChild(bubble);
      return row;
    }

    if (entry.kind === 'error') {
      const box = el('div', 'dfai-bubble dfai-bubble--assistant dfai-error-box');
      if (entry.stopped) box.classList.add('dfai-error-box--stopped');
      const errRow = el('div', 'dfai-error-row');
      const errIcon = svgIcon(entry.stopped ? 'stop' : 'alert', 15);
      errIcon.classList.add('dfai-error-icon');
      errRow.appendChild(errIcon);
      const msg = el('span', 'dfai-error-text', entry.error || '请求失败，请稍后重试。');
      msg.setAttribute('role', 'alert');
      errRow.appendChild(msg);
      box.appendChild(errRow);
      if (index === total - 1) {
        const retry = makeBtn('dfai-btn dfai-btn--secondary dfai-btn--xs dfai-retry-btn', '重试', 'retry', 13);
        retry.title = '重新发送上一条消息';
        retry.addEventListener('click', () => retryEntry(entry));
        box.appendChild(retry);
      }
      row.appendChild(box);
      return row;
    }

    const bubble = el('div', 'dfai-bubble dfai-bubble--assistant');
    if (entry.content && entry.content.trim()) {
      const md = el('div', 'dfai-md');
      /* 唯一一处 innerHTML:内容已先做 HTML 转义,这里只可能是白名单标签。 */
      md.innerHTML = renderMarkdown(entry.content);
      bubble.appendChild(md);
    } else {
      bubble.appendChild(
        el(
          'p',
          'dfai-md-empty',
          tools && tools.length ? '工具调用已完成，没有文字回答。' : '助手没有返回文字内容。',
        ),
      );
    }
    row.appendChild(bubble);
    return row;
  }

  function renderMessages(): void {
    const hasEntries = entries.length > 0;
    ui.emptyState.hidden = hasEntries;
    ui.thread.hidden = !hasEntries;
    ui.thread.replaceChildren();
    if (!hasEntries) return;
    const frag = document.createDocumentFragment();
    const total = entries.length;
    entries.forEach((entry, index) => {
      frag.appendChild(renderEntry(entry, index, total));
    });
    ui.thread.appendChild(frag);
  }

  function mergeToolCalls(
    finalCalls: ToolTrace[] | undefined,
    progress: TraceItem[] | undefined,
    success: boolean,
  ): TraceItem[] | undefined {
    if (Array.isArray(finalCalls) && finalCalls.length > 0) {
      return finalCalls.map((t) => ({
        name: typeof t.name === 'string' && t.name ? t.name : '工具',
        label: typeof t.label === 'string' ? t.label : undefined,
        ok: t.ok !== false,
        summary: typeof t.summary === 'string' ? t.summary : undefined,
        args: t.args,
      }));
    }
    if (progress && progress.length > 0) {
      return progress.map((t) => ({
        name: t.name,
        label: t.label,
        ok: typeof t.ok === 'boolean' ? t.ok : success,
        summary: t.summary,
        args: t.args,
      }));
    }
    return undefined;
  }

  function buildHistory(): ChatMessage[] {
    const list: ChatMessage[] = [];
    for (const entry of entries) {
      if (entry.role === 'user') {
        list.push({ role: 'user', content: entry.content });
      } else if (entry.kind === 'assistant' && entry.content.trim()) {
        list.push({ role: 'assistant', content: entry.content });
      }
    }
    return list.slice(-MAX_HISTORY);
  }

  /* ------------------------------ 对话流程 ------------------------------ */

  function autoSizeInput(): void {
    const input = ui.input;
    input.style.height = 'auto';
    const cs = window.getComputedStyle(input);
    const border = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
    const minH = parseFloat(cs.minHeight) || 0;
    const rawMax = parseFloat(cs.maxHeight);
    const maxH = isFinite(rawMax) && rawMax > 0 ? rawMax : 96;
    const wanted = input.scrollHeight + border;
    const next = Math.max(minH, Math.min(wanted, maxH));
    input.style.height = next + 'px';
    input.style.overflowY = wanted > maxH ? 'auto' : 'hidden';
  }

  function updateComposerState(): void {
    const pending = !!pendingEntry;
    const stopping = pending && !!stopRequestedFor && pendingEntry !== null && pendingEntry.requestId === stopRequestedFor;
    ui.stopBtn.hidden = !pending;
    ui.stopBtn.disabled = !pending || stopping;
    setBtnLabel(ui.stopBtn, stopping ? '正在停止…' : '停止');
    ui.sendBtn.disabled = pending || ui.input.value.trim().length === 0;
    ui.input.setAttribute('aria-busy', pending ? 'true' : 'false');
  }

  function restoreFocusAfterRequest(): void {
    if (!isOpen || view !== 'chat') return;
    const active = document.activeElement;
    if (!active || active === document.body || active === ui.stopBtn || ui.stopBtn.contains(active)) {
      ui.input.focus({ preventScroll: true });
    }
  }

  function finishRequest(
    entry: ChatEntry,
    ok: boolean,
    content?: string,
    toolCalls?: ToolTrace[],
    error?: string,
  ): void {
    const wasStopped = !!entry.requestId && stopRequestedFor === entry.requestId;
    entry.requestId = undefined;
    entry.phase = undefined;
    entry.cancelError = undefined;
    if (ok) {
      entry.kind = 'assistant';
      entry.stopped = false;
      entry.error = undefined;
      entry.content = typeof content === 'string' ? content : '';
      entry.toolCalls = mergeToolCalls(toolCalls, entry.toolCalls, true);
      if (wasStopped && !entry.content.trim() && !(entry.toolCalls && entry.toolCalls.length)) {
        entry.kind = 'error';
        entry.stopped = true;
        entry.error = '已停止本次回答。';
      }
    } else {
      entry.kind = 'error';
      entry.stopped = wasStopped;
      entry.content = '';
      entry.error = wasStopped
        ? '已停止本次回答。'
        : typeof error === 'string' && error.trim()
          ? error.trim()
          : '请求失败，请稍后重试。';
      entry.toolCalls = mergeToolCalls(toolCalls, entry.toolCalls, false);
    }
    pendingEntry = null;
    activeRequestId = null;
    stopRequestedFor = null;
    renderMessages();
    updateComposerState();
    scrollToBottom();
    restoreFocusAfterRequest();
  }

  function retryEntry(entry: ChatEntry): void {
    if (pendingEntry) return;
    startNewRequest('', entry);
  }

  function startNewRequest(userText: string, retryOf?: ChatEntry): void {
    if (pendingEntry) return;
    let text = userText.trim();
    if (retryOf) {
      const idx = entries.indexOf(retryOf);
      if (idx < 0 || idx !== entries.length - 1 || retryOf.kind !== 'error') return;
      entries.pop();
      if (!text) {
        for (let i = entries.length - 1; i >= 0; i--) {
          if (entries[i].role === 'user') {
            text = entries[i].content;
            break;
          }
        }
      }
      if (!text) return;
    } else {
      while (entries.length && entries[entries.length - 1].kind === 'error') entries.pop();
      if (!text) return;
      entries.push({ id: ++entrySeq, role: 'user', kind: 'user', content: text });
    }

    const requestId = 'dfai-' + Date.now().toString(36) + '-' + (++requestSeq).toString(36);
    const pending: ChatEntry = {
      id: ++entrySeq,
      role: 'assistant',
      kind: 'pending',
      content: '',
      toolCalls: [],
      phase: 'thinking',
      requestId,
    };
    entries.push(pending);
    pendingEntry = pending;
    activeRequestId = requestId;
    stopRequestedFor = null;
    if (!retryOf) {
      ui.input.value = '';
      autoSizeInput();
    }
    renderMessages();
    updateComposerState();
    scrollToBottom();
    if (isOpen && view === 'chat') ui.input.focus({ preventScroll: true });

    const history = buildHistory();
    const context = {
      page: document.documentElement.dataset.page || '',
      animation: (document.querySelector('#selAnim') as HTMLSelectElement | null)?.value || '',
    };
    let chatCall: Promise<{
      ok: boolean;
      requestId: string;
      content?: string;
      error?: string;
      toolCalls?: ToolTrace[];
    }>;
    try {
      chatCall = b.chat({ requestId, messages: history, context });
    } catch (err) {
      finishRequest(pending, false, undefined, undefined, errorText(err, '请求失败，请稍后重试。'));
      return;
    }
    Promise.resolve(chatCall)
      .then((res) => {
        if (activeRequestId !== requestId || pendingEntry !== pending) return;
        if (res && res.ok) finishRequest(pending, true, res.content, res.toolCalls);
        else finishRequest(pending, false, undefined, res ? res.toolCalls : undefined, res && res.error ? res.error : '请求失败，请稍后重试。');
      })
      .catch((err: unknown) => {
        if (activeRequestId !== requestId || pendingEntry !== pending) return;
        finishRequest(pending, false, undefined, undefined, errorText(err, '请求失败，请稍后重试。'));
      });
  }

  function sendFromInput(): void {
    if (pendingEntry) return;
    const text = ui.input.value.trim();
    if (!text) return;
    startNewRequest(text);
  }

  async function stopCurrentRequest(): Promise<void> {
    const entry = pendingEntry;
    if (!entry || !entry.requestId) return;
    const id = entry.requestId;
    if (stopRequestedFor === id) return;
    stopRequestedFor = id;
    entry.cancelError = undefined;
    renderMessages();
    updateComposerState();
    let cancelled = false;
    try {
      const res = await b.cancel(id);
      cancelled = !!(res && res.ok);
    } catch {
      cancelled = false;
    }
    if (activeRequestId !== id || pendingEntry !== entry) return;
    if (cancelled) {
      entry.requestId = undefined;
      entry.phase = undefined;
      entry.kind = 'error';
      entry.stopped = true;
      entry.error = '已停止本次回答。';
      entry.toolCalls = mergeToolCalls(undefined, entry.toolCalls, false);
      pendingEntry = null;
      activeRequestId = null;
      stopRequestedFor = null;
      renderMessages();
      updateComposerState();
      scrollToBottom();
      restoreFocusAfterRequest();
    } else {
      stopRequestedFor = null;
      entry.cancelError = '停止失败，请稍后重试。';
      renderMessages();
      updateComposerState();
    }
  }

  function fireAndForgetCancel(requestId: string): void {
    try {
      const result = b.cancel(requestId);
      if (result && typeof result.catch === 'function') result.catch(() => undefined);
    } catch {
      /* 新建对话优先,取消失败不阻塞 */
    }
  }

  function newConversation(): void {
    const pendingId = activeRequestId;
    pendingEntry = null;
    activeRequestId = null;
    stopRequestedFor = null;
    if (pendingId) fireAndForgetCancel(pendingId);
    entries = [];
    renderMessages();
    updateComposerState();
    scrollToBottom();
  }

  function handleProgress(p: {
    requestId: string;
    phase: Phase;
    name?: string;
    label?: string;
    summary?: string;
    ok?: boolean;
  }): void {
    const current = pendingEntry;
    if (!current || !current.requestId || !p || p.requestId !== current.requestId) return;
    if (p.phase !== 'thinking' && p.phase !== 'tool' && p.phase !== 'answering') return;
    current.phase = p.phase;
    current.cancelError = undefined;

    if (p.phase === 'tool') {
      const name = typeof p.name === 'string' ? p.name.trim() : '';
      const label = typeof p.label === 'string' ? p.label.trim() : '';
      const summary = typeof p.summary === 'string' ? p.summary.trim() : '';
      const ok = typeof p.ok === 'boolean' ? p.ok : undefined;
      if (name || label || ok !== undefined) {
        const tools = current.toolCalls || (current.toolCalls = []);
        const key = name || label || '工具';
        let target: TraceItem | undefined;
        for (let i = tools.length - 1; i >= 0; i--) {
          const t = tools[i];
          const tKey = (t.label && t.label.trim()) || t.name || '工具';
          if (t.ok === undefined && (name || label ? tKey === key || t.name === key : true)) {
            target = t;
            break;
          }
        }
        if (!target) {
          target = { name: name || label || '工具', ok: undefined };
          tools.push(target);
        }
        if (name) target.name = name;
        if (label) target.label = label;
        if (summary) target.summary = summary;
        if (ok !== undefined) target.ok = ok;
      }
    }

    const stick = isNearBottom();
    renderMessages();
    if (stick) scrollToBottom();
  }

  /* ------------------------------ 事件绑定 ------------------------------ */

  /* 点击对话里的链接只在面板内给一句轻提示，不关闭面板：面板保持展开、位置不变，
   * 用户可以继续看回答或接着追问。 */
  function showLinkToast(text: string): void {
    const node = ui.linkToast;
    node.textContent = text;
    node.hidden = false;
    if (linkToastTimer) window.clearTimeout(linkToastTimer);
    linkToastTimer = window.setTimeout(() => {
      linkToastTimer = 0;
      node.hidden = true;
    }, 2400);
  }

  function bindEvents(): void {
    function beginGroupDrag(kind: 'ball' | 'panel', ev: PointerEvent): void {
      const anchor = anchorFromGeo(geo);
      groupDrag = {
        pointerId: ev.pointerId,
        kind,
        startX: ev.clientX,
        startY: ev.clientY,
        startGeo: { ...geo },
        anchorX: anchor.anchorX,
        anchorY: anchor.anchorY,
        gapX: anchor.ballGapX,
        gapY: anchor.ballGapY,
        startPrefs: { ...prefs },
        moved: false,
      };
    }

    function applyGroupDrag(drag: GroupDragState, dx: number, dy: number): void {
      const start = drag.startGeo;
      prefs.panelLeft = start.panelLeft + dx;
      prefs.panelTop = start.panelTop + dy;
      prefs.anchorX = drag.anchorX;
      prefs.anchorY = drag.anchorY;
      prefs.ballGapX = drag.gapX;
      prefs.ballGapY = drag.gapY;
      updateLayout();
      syncBoundPrefsToGeo(drag.anchorX, drag.anchorY);
    }

    function finishGroupDrag(ev: PointerEvent, cancelled: boolean): void {
      const drag = groupDrag;
      if (!drag || ev.pointerId !== drag.pointerId) return;
      groupDrag = null;
      if (drag.kind === 'ball') ui.ball.classList.remove('dfai-is-dragging');
      else ui.panel.classList.remove('dfai-is-moving');
      const captureTarget = drag.kind === 'ball' ? ui.ball : ui.header;
      try { captureTarget.releasePointerCapture(ev.pointerId); } catch { /* 未捕获也无妨 */ }
      if (!drag.moved) return;
      if (drag.kind === 'ball') suppressBallClickUntil = Date.now() + 350;
      if (cancelled) {
        prefs = { ...drag.startPrefs };
        updateLayout();
      } else {
        saveAIBallPrefs(boundGeometryPatch());
      }
    }

    function arrowMoveDelta(ev: KeyboardEvent): { dx: number; dy: number } | null {
      if (ev.altKey || ev.ctrlKey || ev.metaKey) return null;
      const step = ev.shiftKey ? 32 : 16;
      if (ev.key === 'ArrowLeft') return { dx: -step, dy: 0 };
      if (ev.key === 'ArrowRight') return { dx: step, dy: 0 };
      if (ev.key === 'ArrowUp') return { dx: 0, dy: -step };
      if (ev.key === 'ArrowDown') return { dx: 0, dy: step };
      return null;
    }

    ui.ball.addEventListener('click', (ev) => {
      if (Date.now() < suppressBallClickUntil) {
        ev.preventDefault();
        ev.stopPropagation();
        return;
      }
      if (prefs.hidden) return;
      if (isOpen) closePanel();
      else openPanel();
    });
    ui.ball.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      if (prefs.hidden) return;
      suppressBallClickUntil = Date.now();
      showContextMenu(ev.clientX, ev.clientY);
    });
    ui.ball.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || prefs.hidden) return;
      closeContextMenu();
      beginGroupDrag('ball', ev);
      try { ui.ball.setPointerCapture(ev.pointerId); } catch { /* 合成事件没有捕获也没关系 */ }
    });
    ui.ball.addEventListener('keydown', (ev) => {
      if (prefs.hidden || ev.defaultPrevented) return;
      const delta = arrowMoveDelta(ev);
      if (!delta) return;
      ev.preventDefault();
      ev.stopPropagation();
      moveBoundGroupBy(delta.dx, delta.dy);
    });

    /* 面板标题栏空白处可拖动整个窗口;按钮 / 输入框等交互控件不参与拖动。 */
    ui.header.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || !isOpen) return;
      const target = ev.target instanceof Element ? ev.target : null;
      if (target && target.closest('button, a, input, textarea, select, [role="button"], [role="menuitem"], [data-df-native]')) return;
      closeContextMenu();
      beginGroupDrag('panel', ev);
      try { ui.header.setPointerCapture(ev.pointerId); } catch { /* 合成事件没有捕获也没关系 */ }
    });
    ui.header.addEventListener('keydown', (ev) => {
      if (!isOpen || ev.target !== ui.header || ev.defaultPrevented) return;
      const delta = arrowMoveDelta(ev);
      if (!delta) return;
      ev.preventDefault();
      ev.stopPropagation();
      moveBoundGroupBy(delta.dx, delta.dy);
    });

    window.addEventListener('pointermove', (ev) => {
      if (groupDrag && ev.pointerId === groupDrag.pointerId) {
        const drag = groupDrag;
        const dx = ev.clientX - drag.startX;
        const dy = ev.clientY - drag.startY;
        if (!drag.moved) {
          if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
          drag.moved = true;
          closeContextMenu();
          if (drag.kind === 'ball') ui.ball.classList.add('dfai-is-dragging');
          else ui.panel.classList.add('dfai-is-moving');
        }
        ev.preventDefault();
        applyGroupDrag(drag, dx, dy);
        return;
      }
      if (!panelResize || ev.pointerId !== panelResize.pointerId) return;
      const resize = panelResize;
      const dx = ev.clientX - resize.startX;
      const dy = ev.clientY - resize.startY;
      if (!resize.moved) {
        if (Math.abs(dx) + Math.abs(dy) < 1) return;
        resize.moved = true;
        ui.panel.classList.add('dfai-is-resizing');
      }
      ev.preventDefault();
      const { vw, vh } = viewportSize();
      const minW = Math.min(AI_PANEL_MIN_WIDTH, Math.max(160, vw - LAYOUT_MARGIN * 2));
      const maxW = Math.max(minW, Math.min(AI_PANEL_MAX_WIDTH, vw - LAYOUT_MARGIN * 2));
      const minH = Math.min(AI_PANEL_MIN_HEIGHT, Math.max(160, vh - LAYOUT_MARGIN * 2));
      const maxH = Math.max(minH, Math.min(AI_PANEL_MAX_HEIGHT, vh - LAYOUT_MARGIN * 2));
      const nextW = Math.round(clampNumber(resize.startWidth + (resize.sideX === 'right' ? dx : -dx), minW, maxW));
      const nextH = Math.round(clampNumber(resize.startHeight + (resize.sideY === 'bottom' ? dy : -dy), minH, maxH));
      prefs.panelWidth = nextW;
      prefs.panelHeight = nextH;
      prefs.anchorX = resize.anchorX;
      prefs.anchorY = resize.anchorY;
      prefs.ballGapX = resize.gapX;
      prefs.ballGapY = resize.gapY;
      prefs.panelLeft = resize.startPanelLeft + (resize.sideX === 'left' ? resize.startWidth - nextW : 0);
      prefs.panelTop = resize.startPanelTop + (resize.sideY === 'top' ? resize.startHeight - nextH : 0);
      updateLayout();
    });
    const onPointerEnd = (ev: PointerEvent): void => {
      if (groupDrag && ev.pointerId === groupDrag.pointerId) {
        finishGroupDrag(ev, ev.type === 'pointercancel');
      }
      const resize = panelResize;
      if (!resize || ev.pointerId !== resize.pointerId) return;
      panelResize = null;
      ui.panel.classList.remove('dfai-is-resizing');
      try { ui.resizeHandle.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
      if (!resize.moved) return;
      if (ev.type === 'pointercancel') {
        prefs = { ...resize.startPrefs };
        updateLayout();
      } else {
        syncBoundPrefsToGeo(resize.anchorX, resize.anchorY);
        saveAIBallPrefs({
          ...boundGeometryPatch(),
          panelWidth: prefs.panelWidth,
          panelHeight: prefs.panelHeight,
        });
      }
    };
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);

    ui.ctxHideBtn.addEventListener('click', () => {
      closeContextMenu();
      hideBall();
    });
    ui.ctxResetPosBtn.addEventListener('click', () => {
      closeContextMenu();
      resetPositionPrefs();
    });
    ui.ctxSettingsBtn.addEventListener('click', () => {
      closeContextMenu();
      if (!isOpen) openPanel();
      showSettings(true);
    });
    document.addEventListener('pointerdown', (ev) => {
      if (!contextMenuOpen) return;
      const target = ev.target instanceof Node ? ev.target : null;
      if (target && ui.contextMenu.contains(target)) return;
      closeContextMenu();
    }, true);
    /* 键盘 Tab 把焦点移出菜单时同步收起,避免菜单继续悬在屏幕上、焦点却已经跑到顶栏。 */
    ui.contextMenu.addEventListener('focusout', (ev) => {
      if (!contextMenuOpen) return;
      const next = ev.relatedTarget;
      if (next instanceof Node && ui.contextMenu.contains(next)) return;
      closeContextMenu();
    });

    ui.resizeHandle.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || !isOpen) return;
      ev.preventDefault();
      ev.stopPropagation();
      const startPrefs: AIBallPrefs = { ...prefs };
      const derived = anchorFromGeo(geo);
      const anchorX = prefs.anchorX ?? derived.anchorX;
      const anchorY = prefs.anchorY ?? derived.anchorY;
      panelResize = {
        pointerId: ev.pointerId,
        startX: ev.clientX,
        startY: ev.clientY,
        startWidth: geo.panelWidth,
        startHeight: geo.panelHeight,
        startPanelLeft: geo.panelLeft,
        startPanelTop: geo.panelTop,
        startPrefs,
        anchorX,
        anchorY,
        gapX: prefs.ballGapX ?? derived.ballGapX,
        gapY: prefs.ballGapY ?? derived.ballGapY,
        sideX: ui.panel.dataset.resizeX === 'left' ? 'left' : 'right',
        sideY: ui.panel.dataset.resizeY === 'top' ? 'top' : 'bottom',
        moved: false,
      };
      try { ui.resizeHandle.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
    });
    ui.resizeHandle.addEventListener('keydown', (ev) => {
      if (!isOpen) return;
      const step = ev.shiftKey ? 32 : 16;
      const sideX = ui.panel.dataset.resizeX === 'left' ? 'left' : 'right';
      const sideY = ui.panel.dataset.resizeY === 'top' ? 'top' : 'bottom';
      let dw = 0;
      let dh = 0;
      if (ev.key === 'ArrowLeft') dw = sideX === 'left' ? step : -step;
      else if (ev.key === 'ArrowRight') dw = sideX === 'right' ? step : -step;
      else if (ev.key === 'ArrowUp') dh = sideY === 'top' ? step : -step;
      else if (ev.key === 'ArrowDown') dh = sideY === 'bottom' ? step : -step;
      else return;
      ev.preventDefault();
      if (!hasAIBoundLayout(prefs)) ensureBoundModel();
      const derived = anchorFromGeo(geo);
      const anchorX = prefs.anchorX ?? derived.anchorX;
      const anchorY = prefs.anchorY ?? derived.anchorY;
      const { vw, vh } = viewportSize();
      const minW = Math.min(AI_PANEL_MIN_WIDTH, Math.max(160, vw - LAYOUT_MARGIN * 2));
      const maxW = Math.max(minW, Math.min(AI_PANEL_MAX_WIDTH, vw - LAYOUT_MARGIN * 2));
      const minH = Math.min(AI_PANEL_MIN_HEIGHT, Math.max(160, vh - LAYOUT_MARGIN * 2));
      const maxH = Math.max(minH, Math.min(AI_PANEL_MAX_HEIGHT, vh - LAYOUT_MARGIN * 2));
      const nextW = Math.round(clampNumber(geo.panelWidth + dw, minW, maxW));
      const nextH = Math.round(clampNumber(geo.panelHeight + dh, minH, maxH));
      if (nextW === geo.panelWidth && nextH === geo.panelHeight) return;
      prefs.panelWidth = nextW;
      prefs.panelHeight = nextH;
      prefs.panelLeft = geo.panelLeft + (sideX === 'left' ? geo.panelWidth - nextW : 0);
      prefs.panelTop = geo.panelTop + (sideY === 'top' ? geo.panelHeight - nextH : 0);
      prefs.anchorX = anchorX;
      prefs.anchorY = anchorY;
      updateLayout();
      syncBoundPrefsToGeo(anchorX, anchorY);
      saveAIBallPrefs({
        ...boundGeometryPatch(),
        panelWidth: prefs.panelWidth,
        panelHeight: prefs.panelHeight,
      });
    });

    window.addEventListener('resize', scheduleLayout);
    window.addEventListener('blur', () => closeContextMenu());
    window.addEventListener(AI_BALL_PREFS_EVENT, () => {
      applyPrefsFromStorage();
    });

    ui.ballSizeInput.addEventListener('input', () => {
      const raw = Number(ui.ballSizeInput.value);
      if (!Number.isFinite(raw)) return;
      const value = Math.round(clampNumber(raw, AI_BALL_MIN_SIZE, AI_BALL_MAX_SIZE));
      ui.ballSizeValue.textContent = value + ' px';
      syncRangeFill(ui.ballSizeInput);
      saveAIBallPrefs({ size: value });
    });
    ui.ballResetBtn.addEventListener('click', () => {
      resetAIBallLayout();
    });
    ui.thread.addEventListener('click', (ev) => {
      const target = ev.target instanceof Element ? ev.target.closest<HTMLAnchorElement>('a.dfai-link') : null;
      if (!target) return;
      ev.preventDefault();
      /* 外部 http(s) 链接交给系统浏览器打开；应用内 dfae:// 链接走统一入口跳到
       * 对应页面 / 素材。两种链接都不关闭面板，只在面板内给一句轻提示。 */
      const external = target.getAttribute('data-dfai-external');
      if (external) {
        try {
          const opener = (window as unknown as { dfaeDesktop?: { openExternal?: (url: string) => unknown } }).dfaeDesktop?.openExternal;
          if (typeof opener === 'function') void Promise.resolve(opener(external)).catch(() => {});
          else window.open(external, '_blank', 'noopener,noreferrer');
        } catch { /* 打开失败时保持面板不动 */ }
        return;
      }
      const href = target.getAttribute('data-dfai-link') || '';
      if (!openAIAppLink(href)) return;
      /* 不关闭面板：跳转只发生在面板背后的页面，悬浮球与当前对话保持原样。 */
      const label = (target.textContent || '').replace(/\s+/g, ' ').trim() || '链接目标';
      showLinkToast('已跳转：' + label);
    });
    ui.closeBtn.addEventListener('click', () => closePanel());
    ui.gearBtn.addEventListener('click', () => {
      if (view === 'chat') showSettings(false);
      else showChatView(false);
    });
    ui.newChatBtn.addEventListener('click', () => {
      newConversation();
      showChatView(true);
    });
    ui.apiNoticeGo.addEventListener('click', () => showSettings(true));
    ui.stateRetryBtn.addEventListener('click', () => {
      void loadState();
    });
    ui.stateSettingsBtn.addEventListener('click', () => showSettings(true));
    ui.backBtn.addEventListener('click', () => showChatView(true));

    ui.suggestions.forEach((btn, index) => {
      btn.addEventListener('click', () => {
        if (pendingEntry) return;
        startNewRequest(SUGGESTIONS[index].text);
      });
    });

    ui.input.addEventListener('input', () => {
      autoSizeInput();
      updateComposerState();
    });
    ui.input.addEventListener('compositionstart', () => {
      composing = true;
    });
    ui.input.addEventListener('compositionend', () => {
      composing = false;
    });
    ui.input.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' || ev.shiftKey) return;
      if (ev.isComposing || composing || ev.keyCode === 229) return;
      ev.preventDefault();
      if (pendingEntry) return;
      sendFromInput();
    });
    ui.sendBtn.addEventListener('click', () => sendFromInput());
    ui.stopBtn.addEventListener('click', () => {
      void stopCurrentRequest();
    });

    ui.apiForm.addEventListener('submit', (ev) => {
      ev.preventDefault();
      void saveApi();
    });
    ui.mcpForm.addEventListener('submit', (ev) => {
      ev.preventDefault();
      void saveMcp();
    });

    const markApiDirty = (): void => {
      settingsDirty = true;
      setFormStatus(ui.apiFormStatus, '', '');
    };
    ui.apiUrlInput.addEventListener('input', markApiDirty);
    ui.apiUrlInput.addEventListener('input', () => { resetModelList(); });
    ui.apiModelInput.addEventListener('input', () => { markApiDirty(); syncModelSelect(); });
    ui.maxToolRoundsInput.addEventListener('input', markApiDirty);
    ui.apiKeyInput.addEventListener('input', () => {
      markApiDirty();
      resetModelList();
      if (ui.apiKeyInput.value && clearApiPending) clearApiPending = false;
      updateSecretUi();
    });
    ui.apiClearBtn.addEventListener('click', () => {
      if (apiBusy || modelsBusy) return;
      clearApiPending = !clearApiPending;
      settingsDirty = true;
      setFormStatus(ui.apiFormStatus, '', '');
      resetModelList();
      updateSecretUi();
    });
    ui.fetchModelsBtn.addEventListener('click', () => { void fetchModelList(); });
    ui.apiModelSelect.addEventListener('change', chooseModelFromList);

    const markMcpDirty = (): void => {
      settingsDirty = true;
      setFormStatus(ui.mcpFormStatus, '', '');
    };
    ui.mcpEnabledInput.addEventListener('change', markMcpDirty);
    ui.mcpPortInput.addEventListener('input', markMcpDirty);
    ui.mcpTokenInput.addEventListener('input', () => {
      markMcpDirty();
      if (ui.mcpTokenInput.value && clearTokenPending) clearTokenPending = false;
      updateSecretUi();
    });
    ui.mcpClearBtn.addEventListener('click', () => {
      if (mcpBusy) return;
      clearTokenPending = !clearTokenPending;
      settingsDirty = true;
      setFormStatus(ui.mcpFormStatus, '', '');
      updateSecretUi();
    });

    ui.copyUrlBtn.addEventListener('click', () => {
      void copyFromSettings('url');
    });
    ui.copyConfigBtn.addEventListener('click', () => {
      void copyFromSettings('config');
    });

    document.addEventListener('keydown', handleDocumentKeydown, true);
  }

  /* ------------------------------ DOM 构建 ------------------------------ */

  function buildUI(): UI {
    const root = el('div', 'dfai-root');
    root.id = 'dfaiRoot';

    const ball = el('button', 'dfai-ball');
    ball.type = 'button';
    ball.setAttribute('data-df-native', '');
    ball.id = 'dfaiBall';
    ball.setAttribute('aria-controls', 'dfaiPanel');
    ball.setAttribute('aria-expanded', 'false');
    ball.setAttribute('aria-haspopup', 'dialog');
    ball.setAttribute('aria-label', '打开素材助手');
    ball.title = '打开素材助手';
    const ballIcon = el('span', 'dfai-ball-icon');
    ballIcon.setAttribute('aria-hidden', 'true');
    ballIcon.appendChild(svgIcon('ball', 22));
    const ballDot = el('span', 'dfai-ball-dot');
    ballDot.setAttribute('aria-hidden', 'true');
    ballDot.dataset.online = 'false';
    ball.append(ballIcon, ballDot);

    const panel = el('section', 'dfai-panel');
    panel.id = 'dfaiPanel';
    panel.hidden = true;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'false');
    panel.setAttribute('aria-labelledby', 'dfaiTitle');

    const header = el('header', 'dfai-header');
    header.tabIndex = 0;
    header.setAttribute('aria-label', '素材助手窗口标题栏，方向键可移动窗口');
    const mark = el('span', 'dfai-mark');
    mark.setAttribute('aria-hidden', 'true');
    mark.appendChild(svgIcon('spark', 15));
    const headText = el('div', 'dfai-head-text');
    const title = el('h2', 'dfai-title', '素材助手');
    title.id = 'dfaiTitle';
    const subtitle = el('p', 'dfai-subtitle', '正在读取服务状态…');
    subtitle.id = 'dfaiSubtitle';
    subtitle.setAttribute('aria-live', 'polite');
    headText.append(title, subtitle);
    const headActions = el('div', 'dfai-head-actions');
    const newChatBtn = makeIconButton('新建对话', 'newChat', '新建对话');
    const gearBtn = makeIconButton('设置', 'gear', '设置');
    gearBtn.setAttribute('aria-pressed', 'false');
    const closeBtn = makeIconButton('关闭素材助手', 'close', '关闭 (Esc)');
    headActions.append(newChatBtn, gearBtn, closeBtn);
    header.append(mark, headText, headActions);

    const stateErrorBar = el('div', 'dfai-state-error');
    stateErrorBar.hidden = true;
    stateErrorBar.setAttribute('role', 'alert');
    stateErrorBar.appendChild(svgIcon('alert', 14));
    const stateErrorText = el('span', 'dfai-state-error-text');
    const stateErrorActions = el('div', 'dfai-state-error-actions');
    const stateRetryBtn = makeBtn('dfai-btn dfai-btn--ghost dfai-btn--xs', '重试', 'retry', 12);
    const stateSettingsBtn = makeBtn('dfai-btn dfai-btn--ghost dfai-btn--xs', '打开设置');
    stateErrorActions.append(stateRetryBtn, stateSettingsBtn);
    stateErrorBar.append(stateErrorText, stateErrorActions);

    const chatView = el('div', 'dfai-chat-view');
    const apiNotice = el('div', 'dfai-api-notice');
    apiNotice.hidden = true;
    apiNotice.appendChild(svgIcon('alert', 14));
    const apiNoticeText = el('span', 'dfai-api-notice-text', '尚未配置 API Key，配置后即可开始对话。');
    const apiNoticeGo = makeBtn('dfai-btn dfai-btn--secondary dfai-btn--xs', '去配置');
    apiNotice.append(apiNoticeText, apiNoticeGo);

    const threadScroll = el('div', 'dfai-thread-scroll dfai-scroll');
    const emptyState = el('div', 'dfai-empty');
    const emptyHead = el('div', 'dfai-empty-head');
    const emptyMark = el('span', 'dfai-empty-mark');
    emptyMark.setAttribute('aria-hidden', 'true');
    emptyMark.appendChild(svgIcon('spark', 17));
    const emptyGuide = el('p', 'dfai-empty-guide', '找音频、找图片，或问问软件怎么用。');
    emptyHead.append(emptyMark, emptyGuide);
    const suggestionsWrap = el('div', 'dfai-suggestions');
    const suggestions: HTMLButtonElement[] = [];
    for (const suggestion of SUGGESTIONS) {
      const btn = el('button', 'dfai-suggestion');
      btn.type = 'button';
      btn.setAttribute('data-df-native', '');
      btn.appendChild(svgIcon(suggestion.icon, 16));
      btn.appendChild(el('span', undefined, suggestion.text));
      suggestions.push(btn);
      suggestionsWrap.appendChild(btn);
    }
    emptyState.append(emptyHead, suggestionsWrap);
    const thread = el('div', 'dfai-thread');
    thread.hidden = true;
    threadScroll.append(emptyState, thread);

    const composer = el('div', 'dfai-composer');
    const composerRow = el('div', 'dfai-composer-row');
    const input = el('textarea', 'dfai-composer-input');
    input.rows = 1;
    input.placeholder = '描述你想找的素材，或问问怎么用…';
    input.setAttribute('aria-label', '消息输入');
    input.spellcheck = false;
    const composerActions = el('div', 'dfai-composer-actions');
    const sendBtn = makeBtn('dfai-btn dfai-btn--primary dfai-send', '发送', 'send', 15);
    sendBtn.setAttribute('aria-label', '发送消息');
    sendBtn.title = '发送 (Enter)';
    const stopBtn = makeBtn('dfai-btn dfai-btn--secondary dfai-stop', '停止', 'stop', 13);
    stopBtn.hidden = true;
    stopBtn.title = '停止本次回答';
    composerActions.append(sendBtn, stopBtn);
    composerRow.append(input, composerActions);
    const composerHint = el('p', 'dfai-composer-hint', 'Enter 发送 · Shift+Enter 换行');
    composer.append(composerRow, composerHint);
    chatView.append(apiNotice, threadScroll, composer);

    const settingsView = el('div', 'dfai-settings-view');
    settingsView.hidden = true;
    const settingsScroll = el('div', 'dfai-settings-scroll dfai-scroll');

    const apiForm = el('form', 'dfai-form');
    apiForm.noValidate = true;
    const apiTitle = el('h3', 'dfai-section-title', 'OpenAI 兼容 API');
    const apiUrlField = el('div', 'dfai-field');
    const apiUrlLabel = el('label', 'dfai-field-label', 'API 地址');
    apiUrlLabel.htmlFor = 'dfaiApiUrl';
    const apiUrlInput = el('input', 'dfai-input');
    apiUrlInput.id = 'dfaiApiUrl';
    apiUrlInput.type = 'text';
    apiUrlInput.inputMode = 'url';
    apiUrlInput.autocomplete = 'off';
    apiUrlInput.spellcheck = false;
    apiUrlInput.placeholder = 'https://api.deepseek.com';
    apiUrlField.append(apiUrlLabel, apiUrlInput);

    const apiModelField = el('div', 'dfai-field');
    const apiModelLabel = el('label', 'dfai-field-label', '模型');
    apiModelLabel.htmlFor = 'dfaiApiModel';
    const apiModelRow = el('div', 'dfai-model-row');
    const apiModelInput = el('input', 'dfai-input');
    apiModelInput.id = 'dfaiApiModel';
    apiModelInput.type = 'text';
    apiModelInput.autocomplete = 'off';
    apiModelInput.spellcheck = false;
    apiModelInput.placeholder = 'deepseek-flash';
    const fetchModelsBtn = makeBtn('dfai-btn dfai-btn--secondary dfai-fetch-models', '拉取模型列表', 'listCheck', 14);
    fetchModelsBtn.id = 'dfaiFetchModels';
    fetchModelsBtn.setAttribute('aria-label', '拉取模型列表');
    fetchModelsBtn.title = '从 API 地址的 /models 接口获取可用模型';
    apiModelRow.append(apiModelInput, fetchModelsBtn);
    const apiModelSelect = el('select', 'dfai-input dfai-model-select');
    apiModelSelect.id = 'dfaiModelSelect';
    apiModelSelect.hidden = true;
    apiModelSelect.disabled = true;
    apiModelSelect.setAttribute('aria-label', '选择模型');
    apiModelSelect.title = '从已拉取的模型列表中选择，自动填入模型输入框';
    const apiModelStatus = el('p', 'dfai-model-status');
    apiModelStatus.id = 'dfaiModelStatus';
    apiModelStatus.setAttribute('role', 'status');
    apiModelStatus.setAttribute('aria-live', 'polite');
    apiModelField.append(apiModelLabel, apiModelRow, apiModelSelect, apiModelStatus);

    const apiKeyField = el('div', 'dfai-field');
    const apiKeyHead = el('div', 'dfai-field-head');
    const apiKeyLabel = el('label', 'dfai-field-label', 'API Key');
    apiKeyLabel.htmlFor = 'dfaiApiKey';
    const apiClearBtn = makeBtn('dfai-btn dfai-btn--ghost dfai-btn--xs dfai-clear-btn', '清除');
    apiClearBtn.setAttribute('aria-pressed', 'false');
    apiKeyHead.append(apiKeyLabel, apiClearBtn);
    const apiKeyInput = el('input', 'dfai-input');
    apiKeyInput.id = 'dfaiApiKey';
    apiKeyInput.type = 'password';
    apiKeyInput.autocomplete = 'new-password';
    apiKeyInput.spellcheck = false;
    apiKeyInput.placeholder = '输入 API Key';
    apiKeyField.append(apiKeyHead, apiKeyInput);

    const roundsField = el('div', 'dfai-field');
    const roundsLabel = el('label', 'dfai-field-label', '工具调用轮数上限');
    roundsLabel.htmlFor = 'dfaiMaxToolRounds';
    const roundsRow = el('div', 'dfai-model-row');
    const maxToolRoundsInput = el('input', 'dfai-input dfai-input--rounds');
    maxToolRoundsInput.id = 'dfaiMaxToolRounds';
    maxToolRoundsInput.type = 'number';
    maxToolRoundsInput.min = String(MIN_TOOL_ROUNDS);
    maxToolRoundsInput.max = String(MAX_TOOL_ROUNDS);
    maxToolRoundsInput.step = '1';
    maxToolRoundsInput.inputMode = 'numeric';
    maxToolRoundsInput.placeholder = String(DEFAULT_MAX_TOOL_ROUNDS);
    maxToolRoundsInput.value = String(DEFAULT_MAX_TOOL_ROUNDS);
    roundsRow.appendChild(maxToolRoundsInput);
    const roundsHelp = el(
      'p',
      'dfai-help',
      '单次提问里模型最多调用多少轮工具（' +
        MIN_TOOL_ROUNDS +
        '–' +
        MAX_TOOL_ROUNDS +
        '，默认 ' +
        DEFAULT_MAX_TOOL_ROUNDS +
        '）。同一轮的多个工具会并行执行；到上限后自动收尾回答。',
    );
    roundsField.append(roundsLabel, roundsRow, roundsHelp);

    const apiHelp = el(
      'p',
      'dfai-help',
      '默认 DeepSeek（https://api.deepseek.com / deepseek-flash）；可拉取 /models 选择模型，也兼容其他 OpenAI 协议服务或本机 Ollama；密钥只保存在主进程用户目录，不进入页面存储',
    );
    const apiFoot = el('div', 'dfai-form-foot');
    const apiFormStatus = el('p', 'dfai-form-status');
    apiFormStatus.setAttribute('role', 'status');
    apiFormStatus.setAttribute('aria-live', 'polite');
    const apiSaveBtn = makeBtn('dfai-btn dfai-btn--primary', '保存');
    apiSaveBtn.type = 'submit';
    apiFoot.append(apiFormStatus, apiSaveBtn);
    apiForm.append(apiTitle, apiUrlField, apiModelField, apiKeyField, roundsField, apiHelp, apiFoot);

    const mcpForm = el('form', 'dfai-form');
    mcpForm.noValidate = true;
    const mcpTitle = el('h3', 'dfai-section-title', 'MCP 提取服务');
    const switchRow = el('div', 'dfai-switch-row');
    const switchLabel = el('label', 'dfai-switch-label', '启用 MCP 提取服务');
    switchLabel.htmlFor = 'dfaiMcpEnabled';
    const switchWrap = el('label', 'dfai-switch');
    const mcpEnabledInput = el('input', 'dfai-switch-input');
    mcpEnabledInput.id = 'dfaiMcpEnabled';
    mcpEnabledInput.type = 'checkbox';
    const switchTrack = el('span', 'dfai-switch-track');
    switchTrack.appendChild(el('span', 'dfai-switch-knob'));
    switchWrap.append(mcpEnabledInput, switchTrack);
    switchRow.append(switchLabel, switchWrap);

    const mcpPortField = el('div', 'dfai-field');
    const mcpPortLabel = el('label', 'dfai-field-label', '端口');
    mcpPortLabel.htmlFor = 'dfaiMcpPort';
    const mcpPortInput = el('input', 'dfai-input dfai-input--port');
    mcpPortInput.id = 'dfaiMcpPort';
    mcpPortInput.type = 'number';
    mcpPortInput.min = '1';
    mcpPortInput.max = '65535';
    mcpPortInput.step = '1';
    mcpPortInput.inputMode = 'numeric';
    mcpPortInput.placeholder = '38175';
    mcpPortInput.value = String(DEFAULT_MCP_PORT);
    mcpPortField.append(mcpPortLabel, mcpPortInput);

    const mcpTokenField = el('div', 'dfai-field');
    const mcpTokenHead = el('div', 'dfai-field-head');
    const mcpTokenLabel = el('label', 'dfai-field-label', '访问令牌');
    mcpTokenLabel.htmlFor = 'dfaiMcpToken';
    const mcpClearBtn = makeBtn('dfai-btn dfai-btn--ghost dfai-btn--xs dfai-clear-btn', '清除');
    mcpClearBtn.setAttribute('aria-pressed', 'false');
    mcpTokenHead.append(mcpTokenLabel, mcpClearBtn);
    const mcpTokenInput = el('input', 'dfai-input');
    mcpTokenInput.id = 'dfaiMcpToken';
    mcpTokenInput.type = 'password';
    mcpTokenInput.autocomplete = 'new-password';
    mcpTokenInput.spellcheck = false;
    mcpTokenInput.placeholder = '未设置访问令牌（可选）';
    mcpTokenField.append(mcpTokenHead, mcpTokenInput);

    const mcpHelp = el(
      'p',
      'dfai-help',
      '仅监听本机回环地址；外部 AI 客户端连接后可使用搜索/提取音频与图片、查询软件帮助等工具',
    );
    const mcpFoot = el('div', 'dfai-form-foot');
    const mcpFormStatus = el('p', 'dfai-form-status');
    mcpFormStatus.setAttribute('role', 'status');
    mcpFormStatus.setAttribute('aria-live', 'polite');
    const mcpSaveBtn = makeBtn('dfai-btn dfai-btn--primary', '保存并重启服务');
    mcpSaveBtn.type = 'submit';
    mcpFoot.append(mcpFormStatus, mcpSaveBtn);

    const mcpInfo = el('div', 'dfai-mcp-info');
    const mcpState = el('div', 'dfai-mcp-state');
    const mcpStateDot = el('span', 'dfai-status-dot');
    mcpStateDot.dataset.online = 'false';
    mcpStateDot.setAttribute('aria-hidden', 'true');
    const mcpStateText = el('span', 'dfai-mcp-state-text', '未启动');
    mcpState.append(mcpStateDot, mcpStateText);
    const mcpError = el('p', 'dfai-mcp-error');
    mcpError.hidden = true;
    const mcpCounts = el('p', 'dfai-mcp-counts', '工具 0 个 · 客户端 0 个');
    const endpointBlock = el('div', 'dfai-endpoint-block');
    const endpointLabel = el('span', 'dfai-field-label', '访问地址');
    const endpointCode = el('code', 'dfai-endpoint', '服务启动后显示访问地址');
    endpointCode.dataset.empty = 'true';
    const copyRow = el('div', 'dfai-copy-row');
    const copyUrlBtn = makeBtn('dfai-btn dfai-btn--secondary dfai-btn--xs', '复制地址', 'copy', 13);
    const copyConfigBtn = makeBtn('dfai-btn dfai-btn--secondary dfai-btn--xs', '复制 MCP 配置', 'copy', 13);
    copyUrlBtn.disabled = true;
    copyConfigBtn.disabled = true;
    const copyHint = el('p', 'dfai-copy-hint');
    copyHint.setAttribute('role', 'status');
    copyHint.setAttribute('aria-live', 'polite');
    copyRow.append(copyUrlBtn, copyConfigBtn);
    endpointBlock.append(endpointLabel, endpointCode, copyRow, copyHint);
    mcpInfo.append(mcpState, mcpError, mcpCounts, endpointBlock);
    mcpForm.append(mcpTitle, switchRow, mcpPortField, mcpTokenField, mcpHelp, mcpFoot, mcpInfo);

    const ballSettings = el('section', 'dfai-ball-settings');
    const ballSettingsTitle = el('h3', 'dfai-section-title', '悬浮球');
    const ballSizeField = el('div', 'dfai-field');
    const ballSizeHead = el('div', 'dfai-field-head');
    const ballSizeLabel = el('label', 'dfai-field-label', '悬浮球大小');
    ballSizeLabel.htmlFor = 'dfaiBallSize';
    const ballSizeValue = el('span', 'dfai-range-value', AI_BALL_DEFAULT_SIZE + ' px');
    ballSizeHead.append(ballSizeLabel, ballSizeValue);
    const ballSizeInput = el('input', 'dfai-range');
    ballSizeInput.id = 'dfaiBallSize';
    ballSizeInput.type = 'range';
    ballSizeInput.min = String(AI_BALL_MIN_SIZE);
    ballSizeInput.max = String(AI_BALL_MAX_SIZE);
    ballSizeInput.step = '1';
    ballSizeInput.value = String(AI_BALL_DEFAULT_SIZE);
    ballSizeInput.setAttribute('aria-label', '悬浮球大小');
    const ballSizeHelp = el(
      'p',
      'dfai-help',
      '拖动调整悬浮球直径；拖标题栏空白处移动窗口，拖悬浮球时窗口一起移动，拖面板边角调整窗口大小（方向键可微调）',
    );
    ballSizeField.append(ballSizeHead, ballSizeInput, ballSizeHelp);
    const ballResetRow = el('div', 'dfai-ball-reset-row');
    const ballResetBtn = makeBtn('dfai-btn dfai-btn--secondary dfai-btn--xs dfai-ball-reset', '恢复默认位置与大小');
    ballResetBtn.title = '把悬浮球位置、大小与悬浮窗口尺寸恢复默认（隐藏状态不变）';
    ballResetRow.appendChild(ballResetBtn);
    ballSettings.append(ballSettingsTitle, ballSizeField, ballResetRow);

    const settingsFoot = el('div', 'dfai-settings-foot');
    const backBtn = makeBtn('dfai-btn dfai-btn--secondary dfai-back-btn', '返回对话', 'back', 15);
    settingsFoot.appendChild(backBtn);
    settingsScroll.append(ballSettings, apiForm, mcpForm);
    settingsView.append(settingsScroll, settingsFoot);

    const resizeHandle = el('div', 'dfai-resize-handle');
    resizeHandle.setAttribute('role', 'separator');
    resizeHandle.setAttribute('aria-label', '调整素材助手窗口大小');
    resizeHandle.tabIndex = 0;
    resizeHandle.title = '拖动调整窗口大小（方向键微调，Shift 加速）';
    const linkToast = el('div', 'dfai-link-toast');
    linkToast.hidden = true;
    linkToast.setAttribute('role', 'status');
    linkToast.setAttribute('aria-live', 'polite');
    panel.append(header, stateErrorBar, chatView, settingsView, linkToast, resizeHandle);

    const contextMenu = el('div', 'dfai-context-menu');
    contextMenu.hidden = true;
    contextMenu.setAttribute('role', 'menu');
    contextMenu.setAttribute('aria-label', '悬浮球菜单');
    const makeMenuItem = (label: string, titleText: string): HTMLButtonElement => {
      const item = el('button', 'dfai-context-item', label);
      item.type = 'button';
      item.setAttribute('role', 'menuitem');
      item.setAttribute('data-df-native', '');
      item.title = titleText;
      return item;
    };
    const ctxSettingsBtn = makeMenuItem('打开设置', '打开素材助手设置');
    const ctxResetPosBtn = makeMenuItem('恢复默认位置', '把悬浮球放回默认的右上/右下附近位置');
    const ctxHideBtn = makeMenuItem('隐藏悬浮球', '隐藏后可在应用「设置 → AI 素材助手」里重新显示');
    contextMenu.append(ctxSettingsBtn, ctxResetPosBtn, ctxHideBtn);

    root.append(ball, panel, contextMenu);

    return {
      root,
      ball,
      ballDot,
      panel,
      header,
      subtitle,
      newChatBtn,
      gearBtn,
      closeBtn,
      stateErrorBar,
      stateErrorText,
      stateRetryBtn,
      stateSettingsBtn,
      chatView,
      apiNotice,
      apiNoticeGo,
      threadScroll,
      emptyState,
      thread,
      linkToast,
      input,
      sendBtn,
      stopBtn,
      suggestions,
      settingsView,
      apiForm,
      apiUrlInput,
      apiModelInput,
      apiModelSelect,
      fetchModelsBtn,
      apiModelStatus,
      apiKeyInput,
      apiClearBtn,
      apiSaveBtn,
      apiFormStatus,
      maxToolRoundsInput,
      mcpForm,
      mcpEnabledInput,
      mcpPortInput,
      mcpTokenInput,
      mcpClearBtn,
      mcpSaveBtn,
      mcpFormStatus,
      mcpStateDot,
      mcpStateText,
      mcpError,
      mcpCounts,
      endpointCode,
      copyUrlBtn,
      copyConfigBtn,
      copyHint,
      backBtn,
      contextMenu,
      ctxSettingsBtn,
      ctxResetPosBtn,
      ctxHideBtn,
      resizeHandle,
      ballSizeInput,
      ballSizeValue,
      ballResetBtn,
    };
  }

  /* ------------------------------ 启动顺序 ------------------------------ */

  document.body.appendChild(ui.root);
  bindEvents();
  applyPrefsFromStorage();
  syncViewVisibility();
  renderAllStateDependent();
  updateSettingsControls();
  renderMessages();
  updateComposerState();
  autoSizeInput();

  if (typeof b.onProgress === 'function') {
    try {
      b.onProgress(handleProgress);
    } catch {
      /* 进度订阅失败不影响基础对话 */
    }
  }
  if (typeof b.onMcpStatus === 'function') {
    try {
      b.onMcpStatus(handleMcpStatus);
    } catch {
      /* 状态订阅失败不影响基础对话 */
    }
  }
  void loadState();
}
