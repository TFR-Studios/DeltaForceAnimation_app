/* ============================================================================
 * 干员名片编辑器(src/opcard-page.ts)
 * ---------------------------------------------------------------------------
 * 图片编辑器里的第二种编辑对象:内置的 pictures/card/card.psd(896×1440)。
 * 入口是 image-page 顶部的「结算图 / 干员名片」切换,首次切过来才 import 本文件。
 *
 * 能改什么(需求边界,不要再往外扩):
 *   · 背景:上传自己的图,缩放 + 水平/垂直平移 = 自由裁剪;也能恢复 PSD 自带背景。
 *   · 三个徽章:从 DFAsset 的 HeroBadge/BadgeSprites 里选、调大小、上传自己的图、显示/隐藏。
 *   · 称号底图 / 称号图标:只能从 HeroTitle/TitleBase 与 HeroTitle/TitleIcon 里选,
 *     不能上传;能显示/隐藏;**没有透明度**(需求明确)。
 *   · 文案状态:PSD 的两个分组「正常状态 / 副标题状态」互斥显示,组内文字照常改。
 *   · 文字:内容 / 颜色 / 透明度 / 显示隐藏。
 *
 * 渲染完全复用 psd-document.renderDocument:这里只把"显隐、换图、缩放"写成 NodeOverride 表。
 * 素材照名片的老路:打包里只有 manifest + 128px 缩略图,原图选中时从 GitCode 拉(card-remote.ts),
 * 断网回退缩略图。这样 652 张素材不会把安装包撑大。
 * ========================================================================== */
import './opcard-page.css';
/* 触屏滑杆防误触(与图片编辑器 / 动画编辑器是同一个守卫) */
import { installRangeTouchGuard } from './touch-guard';
/* 滑杆填充比例与动画编辑器 / 结算图同一个实现(见 src/range-fill.ts) */
import { syncRangeFill } from './range-fill';
/* 右栏宽度与结算图共用同一个值 / 同一个 localStorage 键 */
import { applyPanelWidth, initialPanelWidth, installPanelResizer } from './panel-resizer';
/* 手机端底部编辑区(拉条 + 分区 chips):与结算图共用同一份实现 */
import { setupMobileSheet, MOBILE_SHEET_MQ, MOBILE_DOCKED_MQ, type MobileSheetController } from './mobile-sheet';
import {
  createEditMap,
  renderDocument,
  type NodeOverride,
  type TextEditState,
} from './psd-document';
import { loadOpcardDocument, type OpcardDocument } from './opcard-document';
import { loadRemoteImage, loadCardOriginal, sourceLabel, type RemoteSource } from './card-remote';
/* 内置 PSD:与结算图一样走 ?url,产物带 hash,开发态加 ?v= 绕缓存。 */
import cardPsdUrl from '../pictures/card/card.psd?url';
import opcardManifestRaw from '../pictures/opcard/manifest.json?raw';
/* 背景候选直接复用名片素材库(Commerical/BusinessFiller/Card 与 Commerical/Skin):
 * 打包里同样只有清单 + 160px 缩略图,选中时按需从 GitCode 拉原图(card-remote.ts)。 */
import cardManifestRaw from '../pictures/cards/manifest.json?raw';

type AssetEntry = {
  id: string;
  label: string;
  group: string;
  path: string;
  thumb: string;
  width: number;
  height: number;
};

type Manifest = { badges: AssetEntry[]; titleBases: AssetEntry[]; titleIcons: AssetEntry[] };

const MANIFEST = JSON.parse(opcardManifestRaw) as Manifest;

type AssetKind = 'badges' | 'titleBases' | 'titleIcons';
/** 选择器能选的四类:三类徽章/称号素材 + 背景(来自名片库 Card / Skin) */
type PickerKind = AssetKind | 'backgrounds';

type PickItem = { id: string; label: string; group: string; thumb: string; search: string };

const KIND_TITLE: Record<PickerKind, string> = {
  badges: '选择徽章',
  titleBases: '选择称号底图',
  titleIcons: '选择称号图标',
  backgrounds: '选择背景',
};

/* 素材来源文案:背景那张要在运行时读 CARDS(它在下面才声明,不能在模块初始化期取值) */
function kindSub(kind: PickerKind): string {
  if (kind === 'backgrounds') return 'DFAsset · Commerical/BusinessFiller/Card 与 Commerical/Skin · ' + CARDS.length + ' 张';
  return KIND_SUB[kind];
}

const KIND_SUB: Record<AssetKind, string> = {
  badges: 'DFAsset · HeroBadge/BadgeSprites',
  titleBases: 'DFAsset · HeroTitle/TitleBase',
  titleIcons: 'DFAsset · HeroTitle/TitleIcon',
};

/** 素材显示名:称号素材的 label 只剩数字时看不出是什么,这里补回类型前缀 */
function displayLabel(kind: PickerKind, id: string, label: string): string {
  if (kind === 'titleBases' || kind === 'titleIcons') {
    return id.replace(/^Title_/, '').replace(/_/g, ' ');
  }
  return label || id;
}

/** 选择器的数据源:背景取名片库,其余取各自的素材清单 */
function pickerItems(kind: PickerKind): PickItem[] {
  if (kind === 'backgrounds') {
    return CARDS.map((c) => {
      const group = c.category === 'business' ? '名片' : '皮肤';
      return {
        id: c.id,
        label: c.label || c.id,
        group,
        thumb: cardThumbUrl(c),
        search: (c.id + ' ' + (c.label || '') + ' ' + c.group + ' ' + group).toLowerCase(),
      };
    });
  }
  return MANIFEST[kind].map((e) => ({
    id: e.id,
    label: displayLabel(kind, e.id, e.label),
    group: e.group,
    thumb: thumbUrl(e),
    search: (e.id + ' ' + e.label + ' ' + e.group).toLowerCase(),
  }));
}

const THUMB_GLOB = import.meta.glob('../pictures/opcard/thumbs/**/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const THUMB_URL: Record<string, string> = {};
for (const [key, url] of Object.entries(THUMB_GLOB)) {
  THUMB_URL[key.replace(/^.*\/pictures\/opcard\//, '')] = url;
}

function thumbUrl(entry: AssetEntry): string {
  return THUMB_URL[entry.thumb] || '';
}

const $ = <T extends HTMLElement = HTMLElement>(id: string): T | null => document.getElementById(id) as T | null;

function esc(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'));
}

function fmtBytes(n: number): string {
  if (!n || n < 1024) return (n || 0) + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / (1024 * 1024)).toFixed(1) + ' MB';
}

function stamp(): string {
  const d = new Date();
  const p = (n: number): string => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

function errText(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  return String(err || '未知错误');
}

function isMobileUi(): boolean {
  return document.documentElement.dataset.ui === 'mobile';
}

/* ---------- 状态 ---------- */

type Slot = {
  /** 当前素材的 id(GitCode 素材 id,或 __custom__) */
  entryId: string;
  label: string;
  image: HTMLImageElement | null;
  source: RemoteSource | null;
  /** 大小(1 = 图层原始尺寸) */
  scale: number;
  hidden: boolean;
  /** 每个槽自己的加载序号:换得快时旧结果不许覆盖新结果 */
  seq: number;
  /** PSD 图层名对得上的那张 GitCode 素材(「复位」回到它) */
  defaultId: string;
  defaultLabel: string;
  /** 网络拿不到原图时用 PSD 内嵌像素兜底(同一张图,不降画质) */
  degraded: boolean;
  /** 缩略图缓存键:只有换了图才重画 56px 小图 */
  thumbKey: string;
};

type TextState = TextEditState & { hidden: boolean };

/** 背景:要么是一张名片素材(Card / Skin),要么是用户自己上传的图 */
type BgState = {
  /** 素材 id;'' = 用户上传 */
  entryId: string;
  label: string;
  image: HTMLImageElement | null;
  source: RemoteSource | null;
  scale: number;
  offsetX: number;
  offsetY: number;
  seq: number;
  degraded: boolean;
  thumbKey: string;
};

type CardEntry = {
  id: string;
  category: 'business' | 'skin';
  group: string;
  file: string;
  thumb?: string;
  label: string;
  width: number;
  height: number;
};

const CARDS = JSON.parse(cardManifestRaw) as CardEntry[];
/** PSD 背景图层名对得上的那张名片 = 默认背景(GitCode 上的 Commerical/BusinessFiller/Card/Ma3/Card_Ma3HC_5g_4.png) */
const DEFAULT_BG_CARD = CARDS.find((c) => c.id.endsWith('/Card_Ma3HC_5g_4')) || null;
const CARD_THUMB_GLOB = import.meta.glob('../pictures/cards/thumbs/**/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;
const CARD_THUMB_URLS: Record<string, string> = {};
for (const [key, url] of Object.entries(CARD_THUMB_GLOB)) {
  CARD_THUMB_URLS[key.replace(/^.*\/pictures\/cards\//, '')] = url;
}
function cardThumbUrl(entry: CardEntry): string {
  return (entry.thumb && CARD_THUMB_URLS[entry.thumb]) || '';
}

let mount: HTMLElement | null = null;
let hostEl: HTMLElement | null = null;
let setMetaCb: ((text: string) => void) | null = null;
let doc: OpcardDocument | null = null;
let edits = new Map<string, TextEditState>();
let textStates = new Map<string, TextState>();
let badges: Slot[] = [];
let titleBase: Slot = newSlot();
let titleIcon: Slot = newSlot();
let bg: BgState = newBg();
let group: 'normal' | 'subtitle' = 'subtitle';
let selectedUid = '';
let loading = false;
let exporting = false;
let initialized = false;
let loadSeq = 0;
let renderRaf = 0;
let lastExport: { name: string; id?: string; path?: string; size?: number } | null = null;

/* 视图(与结算图 / 动画编辑器同一套模型) */
let baseScale = 1;
let viewZoom = 1;
let viewPanX = 0;
let viewPanY = 0;
let lastTransform = '';
let lastZoomText = '';
let panning = false;
let panStartX = 0;
let panStartY = 0;
let panOrigX = 0;
let panOrigY = 0;
const stagePointers = new Map<number, { x: number; y: number }>();
type Pinch = { startDist: number; startZoom: number; startPanX: number; startPanY: number; startMidX: number; startMidY: number };
let pinch: Pinch | null = null;

/* 选择器状态 */
let pickerKind: PickerKind = 'badges';
let pickerIndex = -1;
let pickerFilter = '';
let pickerGroup = 'all';
let pickerBuilt: PickerKind | '' = '';
let pendingBadge = -1;

const composite = document.createElement('canvas');

type El = {
  root: HTMLElement;
  stage: HTMLElement;
  wrap: HTMLElement;
  scaleLayer: HTMLElement;
  canvas: HTMLCanvasElement;
  zoom: HTMLElement;
  zoomValue: HTMLElement;
  empty: HTMLElement;
  loading: HTMLElement;
  loadingText: HTMLElement;
  progressFill: HTMLElement;
  status: HTMLElement;
  result: HTMLElement;
  resultTitle: HTMLElement;
  resultName: HTMLElement;
  resultNote: HTMLElement;
  resultReveal: HTMLButtonElement;
  resultRetry: HTMLButtonElement;
  resultClose: HTMLButtonElement;
  live: HTMLElement;
  panel: HTMLElement;
  /** 面板左边缘的宽度把手(与结算图共用 src/panel-resizer.ts) */
  resizer: HTMLElement;
  /** 素材段(背景 / 徽章 / 称号 / 文案状态),可折叠 */
  scene: HTMLElement;
  sceneSum: HTMLElement;
  /** 素材分区 tabs 与它们对应的四段 */
  sceneTabs: HTMLButtonElement[];
  sceneSecs: HTMLElement[];
  /** 手机端底部编辑区:拉条 + 分区 chips(与结算图同一套) */
  grip: HTMLElement;
  chips: HTMLElement;
  /** 工具条宿主(在顶栏的槽里,不属于 .opcard 内部) */
  actions: HTMLElement;
  reloadButtons: HTMLButtonElement[];
  btnReset: HTMLButtonElement;
  btnExport: HTMLButtonElement;
  btnExportText: HTMLElement;
  btnReveal: HTMLButtonElement;
  bgSource: HTMLElement;
  bgThumb: HTMLCanvasElement;
  bgEmpty: HTMLElement;
  bgName: HTMLElement;
  bgHintText: HTMLElement;
  bgClear: HTMLButtonElement;
  bgControls: HTMLElement;
  bgScale: HTMLInputElement;
  bgScaleV: HTMLElement;
  bgX: HTMLInputElement;
  bgXV: HTMLElement;
  bgY: HTMLInputElement;
  bgYV: HTMLElement;
  bgFile: HTMLInputElement;
  badgesBox: HTMLElement;
  titleBox: HTMLElement;
  segButtons: HTMLButtonElement[];
  layers: HTMLElement;
  count: HTMLElement;
  inspector: HTMLElement;
  selName: HTMLElement;
  selMeta: HTMLElement;
  textarea: HTMLTextAreaElement;
  color: HTMLInputElement;
  hex: HTMLInputElement;
  opacity: HTMLInputElement;
  opacityPct: HTMLElement;
  btnRestore: HTMLButtonElement;
  textHidden: HTMLButtonElement;
  picker: HTMLDialogElement;
  pickerTitle: HTMLElement;
  pickerNote: HTMLElement;
  pickerSearch: HTMLInputElement;
  pickerClear: HTMLButtonElement;
  pickerGroups: HTMLElement;
  pickerGrid: HTMLElement;
  pickerEmpty: HTMLElement;
  pickerCount: HTMLElement;
  pickerFile: HTMLInputElement;
};

let els: El | null = null;
let layerRefs = new Map<string, { row: HTMLButtonElement; name: HTMLElement; snippet: HTMLElement; dot: HTMLElement; eye: HTMLButtonElement }>();
/* 工具条节点:桌面挂在顶栏右侧槽里,手机挂到图片编辑器的控制条里(同一个节点搬家) */
let toolbarEl: HTMLElement | null = null;
/* 手机端底部编辑区的控制器(与结算图同一份实现);applySheetLayout 由布局变化触发 */
let sheet: MobileSheetController | null = null;
let applySheetLayout: (() => void) | null = null;
/* 素材分区当前页:bg / badges / title / state */
let sceneTabKey = 'bg';

function newSlot(): Slot {
  return {
    entryId: '', label: '', image: null, source: null, scale: 1, hidden: false, seq: 0,
    defaultId: '', defaultLabel: '', degraded: false, thumbKey: '',
  };
}

function newBg(): BgState {
  return {
    entryId: '', label: '', image: null, source: null,
    scale: 1, offsetX: 0, offsetY: 0, seq: 0, degraded: false, thumbKey: '',
  };
}

/* ---------- 初始化 ---------- */

const ICO_EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.6"/></svg>';
const ICO_EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m4 4 16 16"/><path d="M9.6 5.5A9.7 9.7 0 0 1 12 5c6.4 0 10 6 10 6a17 17 0 0 1-3.4 3.9"/><path d="M6.2 7.3A17 17 0 0 0 2 12s3.6 6 10 6a9.6 9.6 0 0 0 4-.8"/></svg>';
const ICO_RESET = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg>';
const ICO_UP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 5v14"/><path d="M5 12h14"/></svg>';

export function initOpcardEditor(
  host: HTMLElement,
  opts?: { setMeta?: (text: string) => void; toolbarHost?: HTMLElement },
): void {
  if (initialized) {
    host.hidden = false;
    return;
  }
  hostEl = host;
  setMetaCb = opts && opts.setMeta ? opts.setMeta : null;
  /* 工具条与结算图共用顶栏右侧的槽:同一个位置、同一套按钮顺序(重载 · 撤销 | 导出)。
   * 槽不存在时(单独挂载)退回自己的顶部一行。 */
  const toolbarHost = opts && opts.toolbarHost ? opts.toolbarHost : null;
  const toolbar = document.createElement('div');
  toolbar.className = 'opcard-actions';
  toolbarEl = toolbar;
  toolbar.innerHTML =
    '<button type="button" class="imged-btn imged-btn-quiet imged-reload" data-opcard="reload" title="重新读取 card.psd">' + ICO_RESET + '<span class="opcard-reload-text">重载 PSD</span></button>' +
    '<button type="button" class="imged-btn" data-opcard="reset" disabled>撤销修改</button>' +
    '<span class="imged-actions-sep" aria-hidden="true"></span>' +
    '<button type="button" class="imged-btn imged-btn-quiet" data-opcard="reveal" hidden title="打开上一次导出的文件所在文件夹">' + ICO_UP + '<span>打开文件夹</span></button>' +
    '<button type="button" class="imged-btn imged-btn-primary" data-opcard="export" disabled>' +
      '<span class="imged-btn-spinner" aria-hidden="true"></span>' +
      '<span class="imged-btn-text">导出 PNG</span>' +
    '</button>';
  host.innerHTML =
    '<div class="opcard">' +
      '<p class="sr-only opcard-live" role="status" aria-live="polite" aria-atomic="true"></p>' +
      '<div class="opcard-body">' +
        '<section class="opcard-stage" aria-label="干员名片预览">' +
          '<div class="opcard-canvas-wrap" hidden>' +
            '<div class="opcard-scale"><canvas class="opcard-canvas" role="img" aria-label="干员名片合成预览"></canvas></div>' +
          '</div>' +
          '<div class="opcard-zoom" hidden>' +
            '<button type="button" class="imged-zoom-btn" data-opcard="zoom-out" title="缩小" aria-label="缩小"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 12h14"/></svg></button>' +
            '<span class="imged-zoom-value">100%</span>' +
            '<button type="button" class="imged-zoom-btn" data-opcard="zoom-in" title="放大" aria-label="放大"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 5v14"/><path d="M5 12h14"/></svg></button>' +
            '<button type="button" class="imged-zoom-fit" data-opcard="zoom-fit" title="适应窗口(双击预览也可复位)">适应</button>' +
          '</div>' +
          '<div class="opcard-result" hidden role="region" aria-label="导出结果">' +
            '<div class="opcard-result-body">' +
              '<p class="opcard-result-title"></p>' +
              '<p class="opcard-result-name imged-mono"></p>' +
              '<p class="opcard-result-note"></p>' +
            '</div>' +
            '<button type="button" class="imged-result-close" data-opcard="result-close" title="关闭提示" aria-label="关闭导出提示"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>' +
            '<div class="opcard-result-actions">' +
              '<button type="button" class="imged-btn imged-btn-primary imged-btn-sm" data-opcard="reveal" hidden>打开文件夹</button>' +
              '<button type="button" class="imged-btn imged-btn-sm" data-opcard="retry-export" hidden>再试一次</button>' +
            '</div>' +
          '</div>' +
          '<div class="opcard-empty">' +
            '<span class="opcard-empty-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" focusable="false"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15-4.5-4.5L7 20"/></svg></span>' +
            '<p class="opcard-empty-title">干员名片还没载入</p>' +
            '<p class="opcard-empty-desc">这里编辑的是内置的 pictures/card/card.psd。如果刚才没载入成功,可以点下面重试。</p>' +
            '<button type="button" class="imged-btn imged-btn-primary" data-opcard="reload">重新载入</button>' +
          '</div>' +
          '<div class="opcard-loading" hidden>' +
            '<span class="imged-spinner" aria-hidden="true"></span>' +
            '<span class="opcard-loading-text">正在读取 card.psd…</span>' +
            '<span class="imged-progress"><span class="opcard-progress-fill"></span></span>' +
          '</div>' +
          '<p class="opcard-status" role="status" aria-live="polite" hidden></p>' +
        '</section>' +
        '<aside class="opcard-panel" aria-label="背景、徽章、称号与文字" hidden>' +
          /* 桌面:面板左边缘的宽度把手(与结算图共用同一个宽度值) */
          '<div class="imged-resizer" role="separator" aria-orientation="vertical" aria-label="拖动调整编辑栏宽度(双击复位)" title="拖动调整宽度 · 双击复位" tabindex="0"></div>' +
          /* 手机端:与结算图同一个可拖拽底部编辑区(拉条 + 分区 chips)。样式复用 image-page.css 的
           * .imged-m-grip / .imged-m-chips,拖动与吸附复用 src/mobile-sheet.ts。 */
          '<div class="imged-m-grip" role="separator" aria-orientation="horizontal" aria-label="拖动调整编辑区,点按展开或收起" tabindex="0" hidden><span></span></div>' +
          '<div class="imged-m-chips" hidden aria-label="编辑分区">' +
            '<button type="button" class="imged-m-chip" data-opcard-jump="bg" aria-current="true">背景</button>' +
            '<button type="button" class="imged-m-chip" data-opcard-jump="badges" aria-current="false">徽章</button>' +
            '<button type="button" class="imged-m-chip" data-opcard-jump="title" aria-current="false">称号</button>' +
            '<button type="button" class="imged-m-chip" data-opcard-jump="state" aria-current="false">文案</button>' +
            '<button type="button" class="imged-m-chip" data-opcard-jump="text" aria-current="false">文字图层</button>' +
          '</div>' +
          /* 素材段(背景 / 徽章 / 称号 / 文案状态)合成一段并可折叠:收起后文字图层与属性区
           * 拿回整段高度。以前这四段和图层列表挤在一条长列里,图层列表只剩 64px。 */
          '<section class="imged-scene opcard-scene" data-opcard-scene>' +
            '<button type="button" class="imged-scene-head" data-opcard="toggle-scene" aria-expanded="true" aria-controls="opcardSceneBody">' +
              '<span>素材</span>' +
              '<span class="imged-scene-sum" data-scene-sum></span>' +
              '<svg class="imged-scene-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m6 9 6 6 6-6"/></svg>' +
            '</button>' +
            '<div class="imged-scene-body" id="opcardSceneBody">' +
          /* 素材分区:同一时刻只露一段,背景 / 徽章 / 称号 / 文案各有一个明确入口。
           * 以前四段上下叠在一段滚动区里,徽章与称号被顶到视野之外(用户:几乎找不到)。 */
          '<div class="opcard-tabs" role="tablist" aria-label="素材分区">' +
            '<button type="button" class="opcard-tab is-active" role="tab" data-opcard-tab="bg" aria-selected="true">背景</button>' +
            '<button type="button" class="opcard-tab" role="tab" data-opcard-tab="badges" aria-selected="false">徽章 <b data-tab-count="badges">3</b></button>' +
            '<button type="button" class="opcard-tab" role="tab" data-opcard-tab="title" aria-selected="false">称号 <b data-tab-count="title">2</b></button>' +
            '<button type="button" class="opcard-tab" role="tab" data-opcard-tab="state" aria-selected="false">文案</button>' +
          '</div>' +
          '<section class="opcard-sec" data-sec="bg">' +
            '<div class="opcard-sec-head"><span>背景</span><span class="opcard-note" data-bg-source>DFAsset</span></div>' +
            '<div class="opcard-bg-row">' +
              '<button type="button" class="opcard-bg-thumb" data-opcard="pick-bg" title="从 DFAsset 名片库选一张背景">' +
                '<canvas data-bg-thumb width="1" height="1" hidden aria-hidden="true"></canvas>' +
                '<span class="opcard-bg-empty" data-bg-empty>' + ICO_UP + '<b>选择</b></span>' +
              '</button>' +
              '<div class="opcard-bg-meta">' +
                '<p class="opcard-bg-name" data-bg-name>正在载入…</p>' +
                '<p class="opcard-bg-note" data-bg-hint>背景取自 DFAsset 的 Card / Skin 名片库</p>' +
                '<span class="opcard-bg-acts">' +
                  '<button type="button" class="imged-btn imged-btn-sm" data-opcard="pick-bg">选素材</button>' +
                  '<button type="button" class="imged-btn imged-btn-sm imged-btn-quiet" data-opcard="upload-bg">上传</button>' +
                  '<button type="button" class="imged-btn imged-btn-sm imged-btn-quiet" data-opcard="clear-bg" hidden>恢复默认</button>' +
                '</span>' +
              '</div>' +
            '</div>' +
            '<div class="opcard-rows" data-bg-controls hidden>' +
              '<label class="opcard-row"><span class="imged-label">大小 <b data-bg-scale-v>100%</b></span><input type="range" class="imged-range" data-bg-scale min="100" max="400" step="1" value="100" /></label>' +
              '<label class="opcard-row"><span class="imged-label">水平 <b data-bg-x-v>0</b></span><input type="range" class="imged-range" data-bg-x min="-448" max="448" step="1" value="0" /></label>' +
              '<label class="opcard-row"><span class="imged-label">垂直 <b data-bg-y-v>0</b></span><input type="range" class="imged-range" data-bg-y min="-720" max="720" step="1" value="0" /></label>' +
              '<button type="button" class="imged-btn imged-btn-sm" data-opcard="reset-bg-crop">裁剪复位</button>' +
            '</div>' +
            '<input type="file" class="opcard-bg-file" data-bg-file accept="image/*" tabindex="-1" aria-hidden="true" hidden />' +
          '</section>' +
          '<section class="opcard-sec" data-sec="badges">' +
            '<div class="opcard-sec-head"><span>徽章</span><span class="opcard-note">DFAsset · BadgeSprites</span></div>' +
            '<div class="opcard-badges" data-badges></div>' +
            '<input type="file" class="opcard-badge-file" data-badge-file accept="image/*" tabindex="-1" aria-hidden="true" hidden />' +
          '</section>' +
          '<section class="opcard-sec" data-sec="title">' +
            '<div class="opcard-sec-head"><span>称号</span><span class="opcard-note">DFAsset · TitleBase / TitleIcon</span></div>' +
            '<div class="opcard-titles" data-titles></div>' +
          '</section>' +
          '<section class="opcard-sec" data-sec="state">' +
            '<div class="opcard-sec-head"><span>文案状态</span><span class="opcard-note">PSD 分组</span></div>' +
            '<div class="opcard-seg" role="group" aria-label="文案状态">' +
              '<button type="button" class="opcard-seg-btn" data-group="normal" aria-pressed="false">正常状态</button>' +
              '<button type="button" class="opcard-seg-btn is-active" data-group="subtitle" aria-pressed="true">副标题状态</button>' +
            '</div>' +
            '<p class="opcard-seg-hint">两组内容互斥显示;换到哪一组,就能改哪一组的文字。</p>' +
          '</section>' +
            '</div>' +
          '</section>' +
          /* 图层区:面板里唯一「必须一直看得见、能滚」的一段 */
          '<div class="imged-layers-zone opcard-layers-zone">' +
          '<div class="opcard-panel-head" data-sec="text"><span>文字图层</span><span class="opcard-count">0</span></div>' +
          '<ul class="opcard-layers" data-layers></ul>' +
          '</div>' +
          '<div class="opcard-inspector" hidden>' +
            '<div class="opcard-inspector-head">' +
              '<span class="opcard-sel-info"><span class="opcard-sel-name">—</span><span class="opcard-sel-meta"></span></span>' +
              '<span class="opcard-inspector-acts">' +
                '<button type="button" class="imged-btn imged-btn-sm imged-btn-quiet" data-opcard="toggle-text" aria-pressed="true" title="显示或隐藏这个文字图层">' + ICO_EYE + '<span>显示中</span></button>' +
                '<button type="button" class="imged-btn imged-btn-sm" data-opcard="restore">恢复原样</button>' +
              '</span>' +
            '</div>' +
            '<label class="imged-field"><span class="imged-label">文字内容</span><textarea class="imged-text opcard-text" rows="2" spellcheck="false"></textarea></label>' +
            '<div class="imged-grid">' +
              '<div class="imged-field"><span class="imged-label">颜色</span><span class="imged-color-row"><input type="color" class="imged-color" /><input type="text" class="imged-hex imged-mono" maxlength="7" spellcheck="false" aria-label="颜色十六进制值" /></span></div>' +
              '<label class="imged-field"><span class="imged-label">透明度 <b class="opcard-pct">100%</b></span><input type="range" class="imged-range opcard-range" min="0" max="100" step="1" /></label>' +
            '</div>' +
          '</div>' +
          '<p class="opcard-hint" title="只改颜色保留原始字形边缘;改内容按图层字体重排">拖动平移 · 滚轮缩放 · 双击复位</p>' +
        '</aside>' +
      '</div>' +
      /* 素材选择器**直接复用结算图的 .imged-picker 结构**:头、搜索(带清空)、分类页签、
       * 计数、网格、空态都是同一套类与样式 —— 两个编辑器的选择器看起来必须是同一个东西。 */
      '<dialog class="imged-picker" id="opcardPicker" aria-labelledby="opcardPickerTitle">' +
        '<div class="imged-picker-head">' +
          '<div class="imged-picker-title-wrap">' +
            '<h2 class="imged-picker-title" id="opcardPickerTitle">选择素材</h2>' +
            '<p class="imged-picker-sub"></p>' +
          '</div>' +
          '<button type="button" class="imged-picker-close" data-opcard="picker-close" title="关闭(Esc)" aria-label="关闭素材选择器"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>' +
        '</div>' +
        '<div class="imged-picker-tools">' +
          '<div class="imged-picker-search">' +
            '<svg class="imged-picker-search-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>' +
            '<input type="search" class="imged-picker-input" placeholder="搜索素材名 / 分组" autocomplete="off" spellcheck="false" aria-label="搜索素材" />' +
            '<button type="button" class="imged-picker-clear" data-opcard="picker-clear" title="清空搜索" aria-label="清空搜索" hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>' +
          '</div>' +
          '<div class="imged-picker-tabs" role="group" aria-label="素材分组"></div>' +
          '<span class="imged-picker-count" aria-live="polite"></span>' +
        '</div>' +
        '<div class="imged-picker-body">' +
          '<div class="imged-picker-grid" role="group" aria-label="素材列表"></div>' +
          '<p class="imged-picker-empty" hidden>没有匹配的素材。换个关键词,或切回「全部」。</p>' +
        '</div>' +
        '<input type="file" class="opcard-picker-file" data-picker-upload accept="image/*" tabindex="-1" aria-hidden="true" hidden />' +
      '</dialog>' +
    '</div>';

  const q = <T extends Element>(sel: string): T => {
    const el = host.querySelector(sel);
    if (!el) throw new Error('干员名片缺少节点:' + sel);
    return el as T;
  };
  const root = q<HTMLElement>('.opcard');
  if (toolbarHost) toolbarHost.appendChild(toolbar);
  else root.insertBefore(toolbar, root.firstChild);
  const tq = <T extends Element>(sel: string): T => {
    const el = toolbar.querySelector(sel);
    if (!el) throw new Error('干员名片工具条缺少节点:' + sel);
    return el as T;
  };
  els = {
    root,
    stage: q('.opcard-stage'),
    wrap: q('.opcard-canvas-wrap'),
    scaleLayer: q('.opcard-scale'),
    canvas: q<HTMLCanvasElement>('.opcard-canvas'),
    zoom: q('.opcard-zoom'),
    zoomValue: q('.imged-zoom-value'),
    empty: q('.opcard-empty'),
    loading: q('.opcard-loading'),
    loadingText: q('.opcard-loading-text'),
    progressFill: q('.opcard-progress-fill'),
    status: q('.opcard-status'),
    result: q('.opcard-result'),
    resultTitle: q('.opcard-result-title'),
    resultName: q('.opcard-result-name'),
    resultNote: q('.opcard-result-note'),
    resultReveal: q<HTMLButtonElement>('.opcard-result [data-opcard="reveal"]'),
    resultRetry: q<HTMLButtonElement>('[data-opcard="retry-export"]'),
    resultClose: q<HTMLButtonElement>('[data-opcard="result-close"]'),
    live: q('.opcard-live'),
    panel: q('.opcard-panel'),
    resizer: q('.opcard-panel .imged-resizer'),
    scene: q('.opcard-scene'),
    sceneSum: q('[data-scene-sum]'),
    sceneTabs: [...host.querySelectorAll<HTMLButtonElement>('[data-opcard-tab]')],
    sceneSecs: [...host.querySelectorAll<HTMLElement>('.opcard-scene [data-sec]')],
    grip: q('.imged-m-grip'),
    chips: q('.imged-m-chips'),
    actions: toolbar,
    btnReset: tq<HTMLButtonElement>('[data-opcard="reset"]'),
    btnExport: tq<HTMLButtonElement>('[data-opcard="export"]'),
    btnExportText: tq('.imged-btn-text'),
    btnReveal: tq<HTMLButtonElement>('[data-opcard="reveal"]'),
    reloadButtons: [...toolbar.querySelectorAll<HTMLButtonElement>('[data-opcard="reload"]')],
    bgSource: q('[data-bg-source]'),
    bgThumb: q<HTMLCanvasElement>('[data-bg-thumb]'),
    bgEmpty: q('[data-bg-empty]'),
    bgName: q('[data-bg-name]'),
    bgHintText: q('[data-bg-hint]'),
    bgClear: q<HTMLButtonElement>('[data-opcard="clear-bg"]'),
    bgControls: q('[data-bg-controls]'),
    bgScale: q<HTMLInputElement>('[data-bg-scale]'),
    bgScaleV: q('[data-bg-scale-v]'),
    bgX: q<HTMLInputElement>('[data-bg-x]'),
    bgXV: q('[data-bg-x-v]'),
    bgY: q<HTMLInputElement>('[data-bg-y]'),
    bgYV: q('[data-bg-y-v]'),
    bgFile: q<HTMLInputElement>('[data-bg-file]'),
    badgesBox: q('[data-badges]'),
    titleBox: q('[data-titles]'),
    segButtons: [...host.querySelectorAll<HTMLButtonElement>('[data-group]')],
    layers: q('.opcard-layers'),
    count: q('.opcard-count'),
    inspector: q('.opcard-inspector'),
    selName: q('.opcard-sel-name'),
    selMeta: q('.opcard-sel-meta'),
    textarea: q<HTMLTextAreaElement>('.opcard-text'),
    color: q<HTMLInputElement>('.imged-color'),
    hex: q<HTMLInputElement>('.imged-hex'),
    opacity: q<HTMLInputElement>('.opcard-range'),
    opacityPct: q('.opcard-pct'),
    btnRestore: q<HTMLButtonElement>('[data-opcard="restore"]'),
    textHidden: q<HTMLButtonElement>('[data-opcard="toggle-text"]'),
    picker: q<HTMLDialogElement>('#opcardPicker'),
    pickerTitle: q('.imged-picker-title'),
    pickerNote: q('.imged-picker-sub'),
    pickerSearch: q<HTMLInputElement>('.imged-picker-input'),
    pickerClear: q<HTMLButtonElement>('.imged-picker-clear'),
    pickerGroups: q('.imged-picker-tabs'),
    pickerGrid: q('.imged-picker-grid'),
    pickerEmpty: q('.imged-picker-empty'),
    pickerCount: q('.imged-picker-count'),
    pickerFile: q<HTMLInputElement>('[data-picker-upload]'),
  };

  buildBadgeRows();
  buildTitleRows();
  setSceneTab(sceneTabKey);
  installRangeTouchGuard();
  bindEvents();
  /* 右栏宽度跟结算图共用同一个值(见 src/panel-resizer.ts):可拖、双击复位、落盘 */
  applyPanelWidth(initialPanelWidth());
  installPanelResizer(els.resizer, applyFit);
  /* 手机端底部编辑区:与结算图同一套拉条 + 分区 chips(同一份 mobile-sheet.ts)
   *   · 拉条与 chips 在桌面是 hidden,由 applySheetLayout 按 media query 开关;
   *   · 分区 chip 点一下 = 切到对应素材分区(背景 / 徽章 / 称号 / 文案)+ 滚到素材段;「文字图层」只滚到列表;
   *   · 手机上素材段内部那排同名 tab 由 CSS 收起(chips 已经承担同样的入口)。 */
  sheet = setupMobileSheet({
    panel: els.panel,
    grip: els.grip,
    chips: els.chips,
    chipSelector: '[data-opcard-jump]',
    chipKey: 'opcardJump',
    targetOf: (key) => (key === 'text'
      ? host.querySelector<HTMLElement>('.opcard-layers-zone')
      : host.querySelector<HTMLElement>('.opcard-scene')),
    onJump: (key) => {
      if (key === 'text') { if (sheet) sheet.setActive('text'); return; }
      setSceneTab(key);
    },
    onResize: () => { if (doc) applyFit(); },
    /* 干员名片的 chip 同时是分区开关,当前项由 setSceneTab / 点「文字图层」维护,不按滚动位置猜 */
    syncActive: false,
  });
  const sheetMq = window.matchMedia(MOBILE_SHEET_MQ);
  const sheetDockedMq = window.matchMedia(MOBILE_DOCKED_MQ);
  applySheetLayout = () => { if (sheet) sheet.apply(sheetMq.matches, sheetDockedMq.matches); };
  sheetMq.addEventListener('change', applySheetLayout);
  sheetDockedMq.addEventListener('change', applySheetLayout);
  new ResizeObserver(() => { if (doc) applyFit(); }).observe(els.stage);
  initialized = true;
  void loadCard();
}

function buildBadgeRows(): void {
  if (!els) return;
  const rects = doc ? doc.badgeRects : [];
  let html = '';
  for (let i = 0; i < 3; i++) {
    const r = rects[i];
    const size = r ? Math.round(r.right - r.left) + '×' + Math.round(r.bottom - r.top) : '—';
    html +=
      '<div class="opcard-badge" data-badge="' + i + '">' +
        '<button type="button" class="opcard-badge-thumb" data-opcard="pick-badge" data-badge-index="' + i + '" title="选择或上传徽章">' +
          '<canvas data-badge-canvas="' + i + '" width="1" height="1" hidden aria-hidden="true"></canvas>' +
          '<span class="opcard-badge-empty" data-badge-empty="' + i + '">' + ICO_UP + '<b>选择</b></span>' +
        '</button>' +
        '<div class="opcard-badge-main">' +
          '<p class="opcard-badge-name" data-badge-name="' + i + '">徽章 ' + (i + 1) + '</p>' +
          '<p class="opcard-badge-meta" data-badge-meta="' + i + '">PSD 自带 · ' + size + '</p>' +
          '<label class="opcard-row"><span class="imged-label">大小 <b data-badge-scale-v="' + i + '">100%</b></span>' +
            '<input type="range" class="imged-range" data-badge-scale="' + i + '" min="10" max="400" step="1" value="100" /></label>' +
        '</div>' +
        '<div class="opcard-badge-acts">' +
          '<button type="button" class="opcard-icon-btn" data-opcard="toggle-badge" data-badge-index="' + i + '" aria-pressed="true" title="显示 / 隐藏这个徽章">' + ICO_EYE + '</button>' +
          '<button type="button" class="opcard-icon-btn" data-opcard="reset-badge" data-badge-index="' + i + '" title="恢复 PSD 自带">' + ICO_RESET + '</button>' +
        '</div>' +
      '</div>';
  }
  els.badgesBox.innerHTML = html;
}

function buildTitleRows(): void {
  if (!els) return;
  const baseNote = doc ? 'DFAsset · TitleBase' : 'DFAsset · TitleBase';
  els.titleBox.innerHTML =
    '<div class="opcard-title" data-title="base">' +
      '<button type="button" class="opcard-title-thumb" data-opcard="pick-title" data-title-kind="base" title="选择称号底图">' +
        '<canvas data-title-canvas="base" width="1" height="1" hidden aria-hidden="true"></canvas>' +
        '<span class="opcard-badge-empty" data-title-empty="base">' + ICO_UP + '<b>选择</b></span>' +
      '</button>' +
      '<div class="opcard-title-main">' +
        '<p class="opcard-badge-name" data-title-name="base">称号底图</p>' +
        '<p class="opcard-badge-meta" data-title-meta="base">' + baseNote + '</p>' +
        '<p class="opcard-title-note">素材库 · 可调大小 · 无透明度</p>' +
        '<label class="opcard-row"><span class="imged-label">大小 <b data-title-scale-v="base">100%</b></span>' +
          '<input type="range" class="imged-range" data-title-scale="base" min="10" max="400" step="1" value="100" /></label>' +
      '</div>' +
      '<div class="opcard-badge-acts">' +
        '<button type="button" class="opcard-icon-btn" data-opcard="toggle-title" data-title-kind="base" aria-pressed="true" title="显示 / 隐藏称号底图">' + ICO_EYE + '</button>' +
        '<button type="button" class="opcard-icon-btn" data-opcard="reset-title" data-title-kind="base" title="恢复 PSD 自带">' + ICO_RESET + '</button>' +
      '</div>' +
    '</div>' +
    '<div class="opcard-title" data-title="icon">' +
      '<button type="button" class="opcard-title-thumb" data-opcard="pick-title" data-title-kind="icon" title="选择称号图标">' +
        '<canvas data-title-canvas="icon" width="1" height="1" hidden aria-hidden="true"></canvas>' +
        '<span class="opcard-badge-empty" data-title-empty="icon">' + ICO_UP + '<b>选择</b></span>' +
      '</button>' +
      '<div class="opcard-title-main">' +
        '<p class="opcard-badge-name" data-title-name="icon">称号图标</p>' +
        '<p class="opcard-badge-meta" data-title-meta="icon">DFAsset · TitleIcon</p>' +
        '<p class="opcard-title-note">素材库 · 可调大小 · 无透明度</p>' +
        '<label class="opcard-row"><span class="imged-label">大小 <b data-title-scale-v="icon">100%</b></span>' +
          '<input type="range" class="imged-range" data-title-scale="icon" min="10" max="400" step="1" value="100" /></label>' +
      '</div>' +
      '<div class="opcard-badge-acts">' +
        '<button type="button" class="opcard-icon-btn" data-opcard="toggle-title" data-title-kind="icon" aria-pressed="true" title="显示 / 隐藏称号图标">' + ICO_EYE + '</button>' +
        '<button type="button" class="opcard-icon-btn" data-opcard="reset-title" data-title-kind="icon" title="恢复 PSD 自带">' + ICO_RESET + '</button>' +
      '</div>' +
    '</div>';
}

/** PSD 图层名 → GitCode 素材(徽章 / 称号底图 / 称号图标都是同名文件) */
function findAsset(list: AssetEntry[], layerName: string): AssetEntry | undefined {
  if (!layerName) return undefined;
  return list.find((x) => x.id === layerName)
    || list.find((x) => x.id.toLowerCase() === layerName.toLowerCase());
}

/** 载入完成后把四个槽位初始化成「PSD 图层名对应的 GitCode 素材」,而不是"PSD 默认" */
function applyDefaults(): void {
  if (!doc) return;
  badges = [0, 1, 2].map((i) => {
    const slot = newSlot();
    const entry = findAsset(MANIFEST.badges, doc!.badgeNames[i] || '');
    if (entry) {
      slot.defaultId = entry.id;
      slot.defaultLabel = displayLabel('badges', entry.id, entry.label);
      slot.entryId = entry.id;
      slot.label = slot.defaultLabel;
    }
    return slot;
  });
  const base = findAsset(MANIFEST.titleBases, doc.titleBaseName);
  titleBase = newSlot();
  if (base) {
    titleBase.defaultId = base.id;
    titleBase.defaultLabel = displayLabel('titleBases', base.id, base.label);
    titleBase.entryId = base.id;
    titleBase.label = titleBase.defaultLabel;
  }
  const icon = findAsset(MANIFEST.titleIcons, doc.titleIconName);
  titleIcon = newSlot();
  if (icon) {
    titleIcon.defaultId = icon.id;
    titleIcon.defaultLabel = displayLabel('titleIcons', icon.id, icon.label);
    titleIcon.entryId = icon.id;
    titleIcon.label = titleIcon.defaultLabel;
  }
  bg = newBg();
  if (DEFAULT_BG_CARD) {
    bg.entryId = DEFAULT_BG_CARD.id;
    bg.label = DEFAULT_BG_CARD.label || DEFAULT_BG_CARD.id;
  }
}

/** 默认素材的原图从 GitCode 取;断网时这类"与 PSD 同源"的槽位直接退回 PSD 内嵌像素 */
function loadDefaultAssets(): void {
  for (let i = 0; i < badges.length; i += 1) {
    const slot = badges[i];
    const entry = MANIFEST.badges.find((x) => x.id === slot.defaultId);
    if (entry) void loadSlotImage(slot, entry, () => syncBadgeUi(i, { keepInput: true }), true);
  }
  const base = MANIFEST.titleBases.find((x) => x.id === titleBase.defaultId);
  if (base) void loadSlotImage(titleBase, base, () => syncTitleUi('base'), true);
  const icon = MANIFEST.titleIcons.find((x) => x.id === titleIcon.defaultId);
  if (icon) void loadSlotImage(titleIcon, icon, () => syncTitleUi('icon'), true);
  if (DEFAULT_BG_CARD) void applyBgCard(DEFAULT_BG_CARD, true);
}

/* ---------- 事件 ---------- */

function bindEvents(): void {
  if (!els) return;
  const e = els;
  e.root.addEventListener('click', (ev) => {
    const tab = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-opcard-tab]');
    if (tab) {
      setSceneTab(tab.dataset.opcardTab || 'bg');
      return;
    }
    const action = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-opcard]');
    if (action) {
      ev.preventDefault();
      void handleAction(action.dataset.opcard || '', action);
      return;
    }
    const groupBtn = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-group]');
    if (groupBtn) {
      setGroup(groupBtn.dataset.group === 'normal' ? 'normal' : 'subtitle');
      return;
    }
    const layer = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.opcard-layer');
    if (layer) {
      selectText(layer.dataset.uid || '');
      return;
    }
    const asset = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-asset]');
    if (asset) {
      void applyPick(asset.dataset.asset || '');
      return;
    }
    const pickGroup = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-pick-group]');
    if (pickGroup) {
      pickerGroup = pickGroup.dataset.pickGroup || 'all';
      syncPickerFilter();
      return;
    }
    if ((ev.target as HTMLElement | null)?.closest('[data-pick-upload]')) {
      pendingBadge = pickerIndex;
      e.pickerFile.value = '';
      e.pickerFile.click();
      return;
    }
    if ((ev.target as HTMLElement | null)?.closest('[data-upload-bg]')) {
      e.picker.close();
      e.bgFile.value = '';
      e.bgFile.click();
    }
  });

  /* 工具条现在挂在顶栏的槽里(不在 .opcard 内部),所以它自己的点击要单独接一份 ——
   * 只靠 root 的委托会点不动(实测导出按钮完全没反应)。 */
  e.actions.addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-opcard]');
    if (!btn) return;
    ev.preventDefault();
    void handleAction(btn.dataset.opcard || '', btn);
  });

  /* 徽章大小 / 背景裁剪 / 文字透明度:滑杆只有 input,不做防抖 —— 一次一帧重绘 */
  e.root.addEventListener('input', (ev) => {
    const t = ev.target as HTMLInputElement | null;
    if (!t) return;
    if (t.matches('[data-bg-scale]')) { bg.scale = Math.max(1, Number(t.value) / 100); syncBgReadout(); requestRender(); return; }
    if (t.matches('[data-bg-x]')) { bg.offsetX = Number(t.value); syncBgReadout(); requestRender(); return; }
    if (t.matches('[data-bg-y]')) { bg.offsetY = Number(t.value); syncBgReadout(); requestRender(); return; }
    if (t.matches('[data-title-scale]')) {
      const kind = t.dataset.titleScale === 'icon' ? 'icon' : 'base';
      const slot = kind === 'icon' ? titleIcon : titleBase;
      slot.scale = Math.max(0.1, Math.min(4, Number(t.value) / 100));
      syncTitleUi(kind, { keepInput: true });
      requestRender();
      refreshButtons();
      return;
    }
    if (t.matches('[data-badge-scale]')) {
      const i = Number(t.dataset.badgeScale || 0);
      const slot = badges[i];
      if (slot) {
        slot.scale = Math.max(0.1, Math.min(4, Number(t.value) / 100));
        /* keepInput:拖动中不回写 value(回写会把滑块在手指下顶一格) */
        syncBadgeUi(i, { keepInput: true });
        requestRender();
        refreshButtons();
      }
      return;
    }
    if (t.matches('.opcard-range')) { applyTextOpacity(Number(t.value)); return; }
    if (t.matches('.opcard-text')) {
      const st = textStates.get(selectedUid);
      if (!st) return;
      st.text = e.textarea.value;
      edits.set(selectedUid, st);
      markDirty(selectedUid);
      syncLayerRow(selectedUid);
      refreshButtons();
      requestRender();
      return;
    }
    if (t.matches('.imged-color')) {
      const st = textStates.get(selectedUid);
      if (!st) return;
      st.color = e.color.value;
      edits.set(selectedUid, st);
      e.hex.value = e.color.value.toUpperCase();
      markDirty(selectedUid);
      syncLayerRow(selectedUid);
      requestRender();
    }
  });

  e.root.addEventListener('change', (ev) => {
    const t = ev.target as HTMLInputElement | null;
    if (!t) return;
    if (t.matches('.imged-hex')) {
      const st = textStates.get(selectedUid);
      if (!st) return;
      const v = normalizeHex(e.hex.value);
      if (!v) { e.hex.value = st.color.toUpperCase(); return; }
      st.color = v;
      edits.set(selectedUid, st);
      e.color.value = v;
      e.hex.value = v.toUpperCase();
      markDirty(selectedUid);
      syncLayerRow(selectedUid);
      requestRender();
      return;
    }
    if (t.matches('[data-bg-file]')) {
      const file = t.files && t.files[0];
      t.value = '';
      if (file) void useBgFile(file);
      return;
    }
    if (t.matches('[data-badge-file]')) {
      const file = t.files && t.files[0];
      const index = Number(t.dataset.badgeIndex || -1);
      t.value = '';
      if (file && index >= 0) void useBadgeFile(index, file);
      return;
    }
    if (t.matches('[data-picker-upload]')) {
      const file = t.files && t.files[0];
      const index = pendingBadge;
      t.value = '';
      if (file && index >= 0) void useBadgeFile(index, file);
    }
  });

  /* 选择器的搜索 */
  e.pickerSearch.addEventListener('input', () => {
    pickerFilter = e.pickerSearch.value.trim().toLowerCase();
    syncPickerFilter();
  });
  e.picker.addEventListener('click', (ev) => {
    if (ev.target === e.picker) e.picker.close();
  });

  bindStage();
}

async function handleAction(name: string, btn: HTMLElement): Promise<void> {
  if (!els) return;
  switch (name) {
    case 'reload': void loadCard(); return;
    case 'reset': resetAll(); return;
    case 'export': void exportPng(); return;
    case 'reveal': void revealSaved(); return;
    case 'retry-export': hideResult(); void exportPng(); return;
    case 'result-close': hideResult(); return;
    case 'zoom-in': zoomBy(1.25); return;
    case 'zoom-out': zoomBy(0.8); return;
    case 'zoom-fit': resetView(); applyFit(); return;
    case 'toggle-scene': {
      const collapsed = !els.scene.classList.contains('is-collapsed');
      els.scene.classList.toggle('is-collapsed', collapsed);
      btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      if (collapsed) syncSceneSummary();
      return;
    }
    case 'pick-bg': openPicker('backgrounds', 0); return;
    case 'upload-bg': els.bgFile.value = ''; els.bgFile.click(); return;
    case 'clear-bg': void resetBgToDefault(); return;
    case 'reset-bg-crop': resetBgCrop(); return;
    case 'pick-badge': {
      const i = Number(btn.dataset.badgeIndex || 0);
      openPicker('badges', i);
      return;
    }
    case 'upload-badge': {
      const i = Number(btn.dataset.badgeIndex || 0);
      els.pickerFile.value = '';
      pendingBadge = i;
      els.pickerFile.click();
      return;
    }
    case 'toggle-badge': {
      const i = Number(btn.dataset.badgeIndex || 0);
      const slot = badges[i];
      if (!slot) return;
      slot.hidden = !slot.hidden;
      syncBadgeUi(i);
      requestRender();
      refreshButtons();
      return;
    }
    case 'reset-badge': {
      const i = Number(btn.dataset.badgeIndex || 0);
      resetSlot('badge', i);
      return;
    }
    case 'pick-title': {
      const kind = btn.dataset.titleKind === 'icon' ? 'titleIcons' : 'titleBases';
      openPicker(kind, btn.dataset.titleKind === 'icon' ? 1 : 0);
      return;
    }
    case 'toggle-title': {
      const slot = btn.dataset.titleKind === 'icon' ? titleIcon : titleBase;
      slot.hidden = !slot.hidden;
      syncTitleUi(btn.dataset.titleKind === 'icon' ? 'icon' : 'base');
      requestRender();
      refreshButtons();
      return;
    }
    case 'reset-title': {
      resetSlot(btn.dataset.titleKind === 'icon' ? 'icon' : 'base', 0);
      return;
    }
    case 'toggle-text': {
      const st = textStates.get(selectedUid);
      if (!st) return;
      st.hidden = !st.hidden;
      edits.set(selectedUid, st);
      syncInspector();
      syncLayerRow(selectedUid);
      requestRender();
      refreshButtons();
      return;
    }
    case 'restore': restoreSelected(); return;
    case 'picker-close': els.picker.close(); return;
    case 'picker-clear': els.pickerSearch.value = ''; pickerFilter = ''; syncPickerFilter(); els.pickerSearch.focus(); return;
    default: return;
  }
}

/* ---------- 载入 ---------- */

async function loadCard(): Promise<void> {
  if (!els || loading) return;
  loading = true;
  refreshButtons();
  const seq = ++loadSeq;
  showLoading('正在读取 card.psd…', 0);
  try {
    const dev = import.meta.env.DEV;
    const url = dev ? cardPsdUrl + (cardPsdUrl.includes('?') ? '&' : '?') + 'v=' + Date.now() : cardPsdUrl;
    const buf = await fetchBuffer(url, (p) => {
      if (seq === loadSeq) setLoadingProgress(p * 0.6);
    }, dev ? 'no-store' : 'default');
    if (seq !== loadSeq) return;
    parseBuffer(buf);
  } catch (err) {
    if (seq === loadSeq) setStatus('card.psd 载入失败:' + errText(err), 'error');
  } finally {
    if (seq === loadSeq) {
      loading = false;
      hideLoading();
      refreshButtons();
    }
  }
}

function parseBuffer(buf: ArrayBuffer): void {
  if (!els) return;
  const magic = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
  const sig = String.fromCharCode(magic[0] || 0, magic[1] || 0, magic[2] || 0, magic[3] || 0);
  if (buf.byteLength < 26 || sig !== '8BPS') {
    setStatus('card.psd 文件头不是 8BPS', 'error');
    return;
  }
  const t0 = performance.now();
  try {
    const next = loadOpcardDocument(buf);
    doc = next;
    edits = createEditMap(next.psd);
    textStates = new Map();
    for (const tl of next.texts) {
      textStates.set(tl.uid, { text: tl.text, color: tl.color, opacity: tl.layerOpacity, dirty: false, hidden: tl.hidden });
    }
    applyDefaults();
    group = 'subtitle';
    selectedUid = '';
    lastExport = null;
    if (els.bgFile) els.bgFile.value = '';
    buildBadgeRows();
    buildTitleRows();
    const c = els.canvas;
    c.width = next.width;
    c.height = next.height;
    els.wrap.style.width = next.width + 'px';
    els.wrap.style.height = next.height + 'px';
    els.wrap.hidden = false;
    els.empty.hidden = true;
    els.zoom.hidden = false;
    els.panel.hidden = false;
    hideResult();
    syncReveal();
    buildLayerList();
    pickDefaultText();
    syncBgUi();
    for (let i = 0; i < badges.length; i++) syncBadgeUi(i);
    syncTitleUi('base');
    syncTitleUi('icon');
    syncGroupUi();
    applyFit();
    requestRender();
    updateMeta();
    /* 默认素材 = PSD 图层名对应的 GitCode 文件(背景是 Card_Ma3HC_5g_4),后台静默取原图 */
    loadDefaultAssets();
    setStatus('已载入 card.psd · ' + next.width + '×' + next.height + ' · 默认素材按图层名从 DFAsset 取 · ' + Math.round(performance.now() - t0) + 'ms', 'ok');
  } catch (err) {
    setStatus('解析 card.psd 失败:' + errText(err), 'error');
  }
}

async function fetchBuffer(url: string, onProgress: (p: number) => void, cacheMode: RequestCache): Promise<ArrayBuffer> {
  const res = await fetch(url, { cache: cacheMode });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const total = Number(res.headers.get('content-length') || 0);
  if (!res.body) return res.arrayBuffer();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      if (total) onProgress(Math.min(1, received / total));
    }
  }
  const out = new Uint8Array(received);
  let off = 0;
  for (const chunk of chunks) { out.set(chunk, off); off += chunk.byteLength; }
  return out.buffer;
}

/* ---------- 渲染 ---------- */

function buildOverrides(): Map<string, NodeOverride> {
  const map = new Map<string, NodeOverride>();
  if (!doc) return map;
  if (bg.image) {
    map.set(doc.backgroundId, { image: bg.image, fit: 'cover', scale: bg.scale, offsetX: bg.offsetX, offsetY: bg.offsetY });
  }
  for (let i = 0; i < doc.badgeIds.length; i++) {
    const slot = badges[i];
    const id = doc.badgeIds[i];
    if (!slot) continue;
    const ov: NodeOverride = {};
    if (slot.image) { ov.image = slot.image; ov.fit = 'contain'; ov.scale = slot.scale; }
    if (slot.hidden) ov.hidden = true;
    if (ov.image || ov.hidden !== undefined) map.set(id, ov);
  }
  const titleOv = (id: string, slot: Slot): void => {
    const ov: NodeOverride = {};
    if (slot.image) { ov.image = slot.image; ov.fit = 'contain'; ov.scale = slot.scale; }
    if (slot.hidden) ov.hidden = true;
    if (ov.image || ov.hidden !== undefined) map.set(id, ov);
  };
  titleOv(doc.titleBaseId, titleBase);
  titleOv(doc.titleIconId, titleIcon);

  map.set(doc.normalGroupId, { hidden: group !== 'normal' });
  map.set(doc.subtitleGroupId, { hidden: group !== 'subtitle' });

  for (const tl of doc.texts) {
    const st = textStates.get(tl.uid);
    if (!st) continue;
    const ov: NodeOverride = {};
    if (st.hidden) ov.hidden = true;
    /* 透明度:PSD 图层自身的 opacity 已经在 node.opacity 里了,这里只补"用户再乘的那一层" */
    if (Math.abs(st.opacity - tl.layerOpacity) > 0.0001) {
      ov.alpha = tl.layerOpacity > 0.0001 ? st.opacity / tl.layerOpacity : 0;
    }
    if (ov.hidden !== undefined || ov.alpha !== undefined) map.set(tl.uid, ov);
  }
  return map;
}

function requestRender(): void {
  if (renderRaf) return;
  renderRaf = requestAnimationFrame(() => {
    renderRaf = 0;
    renderNow();
  });
}

function renderNow(): void {
  if (!doc || !els) return;
  const ctx = els.canvas.getContext('2d');
  if (!ctx) return;
  renderDocument(doc.psd, { ctx, edits, overrides: buildOverrides() });
}

/* ---------- 视图 ---------- */

function applyFit(): void {
  if (!els || !doc) return;
  const cs = getComputedStyle(els.stage);
  const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
  const cw = Math.max(1, els.stage.clientWidth - padX);
  const ch = Math.max(1, els.stage.clientHeight - padY);
  baseScale = Math.min(cw / doc.width, ch / doc.height);
  updateViewTransform();
}

function updateViewTransform(): void {
  if (!els) return;
  const s = baseScale * viewZoom;
  const next = 'translate(' + viewPanX + 'px, ' + viewPanY + 'px) scale(' + s + ')';
  if (next !== lastTransform) {
    els.scaleLayer.style.transform = next;
    lastTransform = next;
  }
  const text = Math.round(viewZoom * 100) + '%';
  if (text !== lastZoomText) {
    els.zoomValue.textContent = text;
    lastZoomText = text;
  }
}

function resetView(): void {
  viewZoom = 1;
  viewPanX = 0;
  viewPanY = 0;
  updateViewTransform();
}

function zoomBy(factor: number): void {
  if (!doc) return;
  viewZoom = Math.min(50, Math.max(0.05, viewZoom * factor));
  updateViewTransform();
}

function bindStage(): void {
  if (!els) return;
  const e = els;
  const STAGE_UI = [
    '.opcard-zoom', '.opcard-result', '.opcard-status', '.opcard-loading', '.opcard-empty',
    'button', 'a[href]', 'input', 'select', 'textarea', 'label', '[role="button"]', '[data-opcard]',
  ].join(',');
  const isStageUi = (target: EventTarget | null): boolean =>
    !!target && ((target as Element).closest?.(STAGE_UI) ?? null) !== null;

  e.stage.addEventListener('wheel', (ev) => {
    if (!doc) return;
    ev.preventDefault();
    const rect = e.stage.getBoundingClientRect();
    const dx = ev.clientX - rect.left - rect.width / 2;
    const dy = ev.clientY - rect.top - rect.height / 2;
    const factor = Math.pow(1.1, -ev.deltaY / 100);
    const nextZoom = Math.min(50, Math.max(0.05, viewZoom * factor));
    const z = nextZoom / viewZoom;
    viewPanX = dx * (1 - z) + z * viewPanX;
    viewPanY = dy * (1 - z) + z * viewPanY;
    viewZoom = nextZoom;
    updateViewTransform();
  }, { passive: false });

  const pinchStart = (): void => {
    const pts = [...stagePointers.values()];
    if (pts.length !== 2) return;
    const rect = e.stage.getBoundingClientRect();
    const midX = (pts[0].x + pts[1].x) / 2;
    const midY = (pts[0].y + pts[1].y) / 2;
    pinch = {
      startDist: Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)),
      startZoom: viewZoom,
      startPanX: viewPanX,
      startPanY: viewPanY,
      startMidX: midX - rect.left - rect.width / 2,
      startMidY: midY - rect.top - rect.height / 2,
    };
    panning = false;
    e.stage.classList.remove('is-panning');
  };

  e.stage.addEventListener('pointerdown', (ev) => {
    if (!doc) return;
    if (isStageUi(ev.target)) return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    ev.preventDefault();
    stagePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    e.stage.setPointerCapture(ev.pointerId);
    if (stagePointers.size === 2) { pinchStart(); return; }
    if (stagePointers.size > 2) return;
    panning = true;
    panStartX = ev.clientX;
    panStartY = ev.clientY;
    panOrigX = viewPanX;
    panOrigY = viewPanY;
    e.stage.classList.add('is-panning');
  });
  e.stage.addEventListener('pointermove', (ev) => {
    if (!stagePointers.has(ev.pointerId)) return;
    stagePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pinch && stagePointers.size === 2) {
      const pts = [...stagePointers.values()];
      const rect = e.stage.getBoundingClientRect();
      const dist = Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
      const nextZoom = Math.min(50, Math.max(0.05, pinch.startZoom * (dist / pinch.startDist)));
      const z = nextZoom / pinch.startZoom;
      const midX = (pts[0].x + pts[1].x) / 2 - rect.left - rect.width / 2;
      const midY = (pts[0].y + pts[1].y) / 2 - rect.top - rect.height / 2;
      viewPanX = midX - z * pinch.startMidX + z * pinch.startPanX;
      viewPanY = midY - z * pinch.startMidY + z * pinch.startPanY;
      viewZoom = nextZoom;
      updateViewTransform();
      return;
    }
    if (!panning) return;
    viewPanX = panOrigX + (ev.clientX - panStartX);
    viewPanY = panOrigY + (ev.clientY - panStartY);
    updateViewTransform();
  });
  const endPan = (ev?: PointerEvent): void => {
    if (ev) stagePointers.delete(ev.pointerId);
    if (pinch && stagePointers.size < 2) {
      pinch = null;
      panning = false;
      e.stage.classList.remove('is-panning');
      return;
    }
    if (!panning) return;
    panning = false;
    e.stage.classList.remove('is-panning');
  };
  e.stage.addEventListener('pointerup', endPan);
  e.stage.addEventListener('pointercancel', endPan);
  e.stage.addEventListener('dblclick', (ev) => {
    if (!doc) return;
    if (isStageUi(ev.target)) return;
    resetView();
  });
}

/* ---------- 小工具 ---------- */

function decodeImageUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解码失败'));
    img.src = url;
  });
}

async function decodeFileImage(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    return await decodeImageUrl(url);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 20000);
  }
}

/** 把一张图画进小缩略画布(contain,居中) */
function drawThumb(canvas: HTMLCanvasElement, img: CanvasImageSource, w: number, h: number, fit: 'contain' | 'cover' = 'contain'): void {
  const iw = (img as HTMLImageElement).naturalWidth || (img as HTMLCanvasElement).width || 1;
  const ih = (img as HTMLImageElement).naturalHeight || (img as HTMLCanvasElement).height || 1;
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  /* 称号底图是 896×192 的横条:contain 进 96×56 只剩一条 20px 的细线,看起来像空格子。
   * 底图这一格用 cover(裁中间一段),徽章 / 图标仍用 contain(整张都要看见)。 */
  const s = fit === 'cover'
    ? Math.max(canvas.width / iw, canvas.height / ih)
    : Math.min(canvas.width / iw, canvas.height / ih);
  const dw = iw * s;
  const dh = ih * s;
  ctx.drawImage(img, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
}

function normalizeHex(raw: string): string {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(raw || '').trim());
  if (!m) return '';
  let h = m[1];
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  return '#' + h.toLowerCase();
}

/* ---------- 背景 ---------- */

/** 默认背景的兜底像素:PSD 里那张图层本身就是 Card_Ma3HC_5g_4.png,断网时直接用它,不降画质 */
function psdBgCanvas(): HTMLCanvasElement | null {
  if (!doc) return null;
  const node = doc.nodes.get(doc.backgroundId);
  return node && node.canvas ? node.canvas : null;
}

function defaultBgId(): string {
  return DEFAULT_BG_CARD ? DEFAULT_BG_CARD.id : '';
}

function syncBgUi(): void {
  if (!els) return;
  const custom = !bg.entryId;
  const img = bg.image || (bg.entryId === defaultBgId() ? psdBgCanvas() : null);
  const has = !!img;
  els.bgEmpty.hidden = has;
  els.bgThumb.hidden = !has;
  els.bgControls.hidden = !doc;
  els.bgClear.hidden = !doc || (bg.entryId === defaultBgId() && bg.scale === 1 && !bg.offsetX && !bg.offsetY);
  els.bgSource.textContent = custom
    ? '自定义图片'
    : (bg.entryId === defaultBgId() ? '默认 · DFAsset' : 'DFAsset · 名片素材');
  els.bgName.textContent = custom
    ? (bg.label || '上传的图片')
    : (bg.label || (bg.entryId || '未选择'));
  if (has) drawThumb(els.bgThumb, img as CanvasImageSource, 76, 122);
  /* 提示行只写一句可执行的话:右栏 320px,长句会折成三行,把滑杆挤下去 */
  els.bgHintText.textContent = custom
    ? '按 896×1440 铺满 · 滑杆即裁剪'
    : (bg.degraded ? '离线 · 用 PSD 内嵌的同一张图' : 'DFAsset 名片库 · 滑杆即裁剪');
  els.bgScale.value = String(Math.round(bg.scale * 100));
  els.bgX.value = String(Math.round(bg.offsetX));
  els.bgY.value = String(Math.round(bg.offsetY));
  syncBgReadout();
}

function syncBgReadout(): void {
  if (!els) return;
  els.bgScaleV.textContent = Math.round(bg.scale * 100) + '%';
  els.bgXV.textContent = String(Math.round(bg.offsetX));
  els.bgYV.textContent = String(Math.round(bg.offsetY));
  syncRangeFill(els.bgScale);
  syncRangeFill(els.bgX);
  syncRangeFill(els.bgY);
}

async function useBgFile(file: File): Promise<void> {
  try {
    const img = await decodeFileImage(file);
    bg.seq += 1;
    bg.entryId = '';
    bg.label = (file.name || '自定义背景').slice(0, 60);
    bg.image = img;
    bg.source = null;
    bg.degraded = false;
    bg.thumbKey = '';
    bg.scale = 1;
    bg.offsetX = 0;
    bg.offsetY = 0;
    syncBgUi();
    requestRender();
    refreshButtons();
    setStatus('背景已换用:' + bg.label + ' · 用滑杆裁剪大小与位置');
  } catch (err) {
    setStatus('背景图片解码失败:' + errText(err), 'error');
  }
}

/** 换一张名片素材当背景(从 DFAsset 的 Card / Skin 里选) */
async function applyBgCard(entry: CardEntry, quiet = false): Promise<void> {
  const seq = ++bg.seq;
  bg.entryId = entry.id;
  bg.label = entry.label || entry.id;
  bg.image = null;
  bg.source = null;
  bg.degraded = false;
  bg.thumbKey = '';
  syncBgUi();
  requestRender();
  if (!quiet) setStatus('正在载入背景「' + bg.label + '」…');
  try {
    const loaded = await loadCardOriginal(entry.id, cardThumbUrl(entry));
    if (bg.seq !== seq) return;
    if (loaded.source === 'thumb' && entry.id === defaultBgId()) {
      /* 断网:默认背景就用 PSD 内嵌的那张(同一张图,画质不降) */
      bg.image = null;
      bg.degraded = true;
      bg.source = 'thumb';
    } else {
      bg.image = loaded.img;
      bg.source = loaded.source;
      bg.degraded = loaded.source === 'thumb';
    }
    syncBgUi();
    requestRender();
    refreshButtons();
    if (!quiet) setStatus('背景已换用「' + bg.label + '」· ' + (bg.degraded ? '本地缩略图(离线)' : sourceLabel(loaded.source)));
  } catch (err) {
    if (bg.seq !== seq) return;
    setStatus('背景素材载入失败:' + errText(err), 'error');
  }
}

/** 回到默认背景:PSD 图层名对应的那张 Card_Ma3HC_5g_4 */
async function resetBgToDefault(): Promise<void> {
  bg.seq += 1;
  bg.scale = 1;
  bg.offsetX = 0;
  bg.offsetY = 0;
  if (DEFAULT_BG_CARD) {
    await applyBgCard(DEFAULT_BG_CARD);
    return;
  }
  bg = newBg();
  syncBgUi();
  requestRender();
  refreshButtons();
}

function resetBgCrop(): void {
  bg.scale = 1;
  bg.offsetX = 0;
  bg.offsetY = 0;
  syncBgReadout();
  syncBgUi();
  requestRender();
}

/* ---------- 徽章 / 称号 ---------- */

function slotOf(kind: 'badge' | 'base' | 'icon', index: number): Slot | null {
  if (kind === 'badge') return badges[index] || null;
  return kind === 'base' ? titleBase : titleIcon;
}

function syncBadgeUi(index: number, opts?: { keepInput?: boolean }): void {
  if (!els) return;
  const slot = badges[index];
  if (!slot) return;
  const wrap = els.root.querySelector<HTMLElement>('[data-badge="' + index + '"]');
  const canvas = els.root.querySelector<HTMLCanvasElement>('[data-badge-canvas="' + index + '"]');
  const empty = els.root.querySelector<HTMLElement>('[data-badge-empty="' + index + '"]');
  const name = els.root.querySelector<HTMLElement>('[data-badge-name="' + index + '"]');
  const meta = els.root.querySelector<HTMLElement>('[data-badge-meta="' + index + '"]');
  const scaleV = els.root.querySelector<HTMLElement>('[data-badge-scale-v="' + index + '"]');
  const scaleInput = els.root.querySelector<HTMLInputElement>('[data-badge-scale="' + index + '"]');
  const eye = els.root.querySelector<HTMLButtonElement>('[data-opcard="toggle-badge"][data-badge-index="' + index + '"]');
  const has = !!slot.image;
  if (canvas) {
    canvas.hidden = !has;
    /* 小缩略图只画一次:拖大小滑杆时每帧重画会白掉帧,也跟「滑块一卡一卡」有关 */
    const key = slot.entryId + ':' + slot.seq + ':' + (slot.label || '');
    if (has && slot.image && key !== slot.thumbKey) {
      drawThumb(canvas, slot.image, 56, 56);
      slot.thumbKey = key;
    }
  }
  if (empty) empty.hidden = has;
  if (name) name.textContent = slot.label || '徽章 ' + (index + 1);
  if (meta) {
    const rect = doc ? doc.badgeRects[index] : undefined;
    const size = rect ? ' · ' + Math.round(rect.right - rect.left) + '×' + Math.round(rect.bottom - rect.top) : '';
    const from = slot.image
      ? (slot.source ? sourceLabel(slot.source) : '本地图片')
      : slot.degraded
        ? 'GitCode 原图不可用 · PSD 内嵌像素'
        : slot.entryId ? '正在从 GitCode 取原图…' : 'DFAsset';
    meta.textContent = from + size;
  }
  if (scaleV) scaleV.textContent = Math.round(slot.scale * 100) + '%';
  /* 拖动期间不回写 value:回写会让滑块在手指下跳一格(之前"滑块有问题"的根因之一) */
  if (scaleInput) {
    if (!opts || !opts.keepInput) scaleInput.value = String(Math.round(slot.scale * 100));
    syncRangeFill(scaleInput);
  }
  if (eye) {
    eye.setAttribute('aria-pressed', slot.hidden ? 'false' : 'true');
    eye.classList.toggle('is-off', slot.hidden);
    eye.innerHTML = slot.hidden ? ICO_EYE_OFF : ICO_EYE;
    eye.title = slot.hidden ? '已隐藏,点击显示' : '显示中,点击隐藏';
  }
  if (wrap) wrap.classList.toggle('is-hidden-slot', slot.hidden);
}

function syncTitleUi(kind: 'base' | 'icon', opts?: { keepInput?: boolean }): void {
  if (!els) return;
  const slot = kind === 'base' ? titleBase : titleIcon;
  const canvas = els.root.querySelector<HTMLCanvasElement>('[data-title-canvas="' + kind + '"]');
  const empty = els.root.querySelector<HTMLElement>('[data-title-empty="' + kind + '"]');
  const name = els.root.querySelector<HTMLElement>('[data-title-name="' + kind + '"]');
  const meta = els.root.querySelector<HTMLElement>('[data-title-meta="' + kind + '"]');
  const eye = els.root.querySelector<HTMLButtonElement>('[data-opcard="toggle-title"][data-title-kind="' + kind + '"]');
  const scaleV = els.root.querySelector<HTMLElement>('[data-title-scale-v="' + kind + '"]');
  const scaleInput = els.root.querySelector<HTMLInputElement>('[data-title-scale="' + kind + '"]');
  const has = !!slot.image;
  if (canvas) {
    canvas.hidden = !has;
    const key = slot.entryId + ':' + slot.seq + ':' + (slot.label || '');
    if (has && slot.image && key !== slot.thumbKey) {
      drawThumb(canvas, slot.image, kind === 'base' ? 96 : 56, 56, kind === 'base' ? 'cover' : 'contain');
      slot.thumbKey = key;
    }
  }
  if (empty) empty.hidden = has;
  if (name) name.textContent = slot.label || (kind === 'base' ? '称号底图' : '称号图标');
  if (meta) {
    const from = slot.image
      ? 'DFAsset · ' + (slot.source ? sourceLabel(slot.source) : '素材')
      : slot.degraded
        ? 'GitCode 原图不可用 · PSD 内嵌像素'
        : slot.entryId ? '正在从 GitCode 取原图…' : 'DFAsset · ' + (kind === 'base' ? 'TitleBase' : 'TitleIcon');
    meta.textContent = from;
  }
  if (scaleV) scaleV.textContent = Math.round(slot.scale * 100) + '%';
  if (scaleInput) {
    if (!opts || !opts.keepInput) scaleInput.value = String(Math.round(slot.scale * 100));
    syncRangeFill(scaleInput);
  }
  if (eye) {
    eye.setAttribute('aria-pressed', slot.hidden ? 'false' : 'true');
    eye.classList.toggle('is-off', slot.hidden);
    eye.innerHTML = slot.hidden ? ICO_EYE_OFF : ICO_EYE;
    eye.title = slot.hidden ? '已隐藏,点击显示' : '显示中,点击隐藏';
  }
}

async function loadSlotImage(slot: Slot, entry: AssetEntry, onDone: () => void, quiet = false): Promise<void> {
  const seq = ++slot.seq;
  slot.image = null;
  slot.source = null;
  slot.degraded = false;
  slot.thumbKey = '';
  onDone();
  if (!quiet) setStatus('正在载入「' + entry.label + '」…');
  try {
    const loaded = await loadRemoteImage(entry.id, entry.path, thumbUrl(entry));
    if (slot.seq !== seq) return;
    if (loaded.source === 'thumb' && entry.id === slot.defaultId) {
      /* 断网 + 正是 PSD 图层名那张:直接用 PSD 内嵌像素(与在线原图同一张),不降画质 */
      slot.image = null;
      slot.degraded = true;
      slot.source = 'thumb';
    } else {
      slot.image = loaded.img;
      slot.source = loaded.source;
      slot.degraded = loaded.source === 'thumb';
    }
    onDone();
    requestRender();
    refreshButtons();
    if (!quiet) setStatus('已换用「' + entry.label + '」· ' + (slot.degraded ? '本地缩略图(离线)' : sourceLabel(loaded.source as RemoteSource)));
  } catch (err) {
    if (slot.seq !== seq) return;
    slot.degraded = true;
    slot.source = 'thumb';
    onDone();
    requestRender();
    setStatus('素材载入失败,沿用当前像素:' + errText(err), 'error');
  }
}

/** 「复位」= 回到 PSD 图层名对得上的那张 GitCode 素材(不是"PSD 原图") */
function resetSlot(kind: 'badge' | 'base' | 'icon', index: number): void {
  const slot = slotOf(kind, index);
  if (!slot) return;
  slot.scale = 1;
  slot.hidden = false;
  /* 复位 = 回到默认素材本身:名字与 id 立刻改回去,不要等异步取图 */
  slot.entryId = slot.defaultId;
  slot.label = slot.defaultLabel || slot.label;
  const entry = MANIFEST[kind === 'badge' ? 'badges' : kind === 'base' ? 'titleBases' : 'titleIcons']
    .find((x) => x.id === slot.defaultId);
  const onDone = (): void => {
    if (kind === 'badge') syncBadgeUi(index, { keepInput: true });
    else syncTitleUi(kind);
  };
  if (entry) {
    void loadSlotImage(slot, entry, onDone);
    return;
  }
  slot.image = null;
  slot.source = null;
  slot.degraded = false;
  onDone();
  requestRender();
  refreshButtons();
}

async function useBadgeFile(index: number, file: File): Promise<void> {
  const slot = badges[index];
  if (!slot) return;
  try {
    const img = await decodeFileImage(file);
    slot.seq += 1;
    slot.entryId = '__custom__';
    slot.label = (file.name || '自定义徽章').slice(0, 60);
    slot.image = img;
    slot.source = null;
    slot.hidden = false;
    if (els && els.picker.open) els.picker.close();
    syncBadgeUi(index);
    requestRender();
    refreshButtons();
    setStatus('徽章已换用自定义图片:' + slot.label);
  } catch (err) {
    setStatus('徽章图片解码失败:' + errText(err), 'error');
  }
}

/* ---------- 文案状态 ---------- */

function setGroup(next: 'normal' | 'subtitle'): void {
  if (group === next) return;
  group = next;
  syncGroupUi();
  syncLayerList();
  requestRender();
  refreshButtons();
  setStatus(next === 'normal' ? '已切到「正常状态」' : '已切到「副标题状态」');
}

function syncGroupUi(): void {
  if (!els) return;
  for (const btn of els.segButtons) {
    const on = (btn.dataset.group === 'normal' && group === 'normal') || (btn.dataset.group === 'subtitle' && group === 'subtitle');
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}

/* ---------- 文字图层 ---------- */

function textOf(uid: string) {
  return doc ? doc.texts.find((t) => t.uid === uid) : undefined;
}

function buildLayerList(): void {
  if (!els || !doc) return;
  els.count.textContent = String(doc.texts.length);
  els.layers.innerHTML = '';
  layerRefs = new Map();
  /* 列表按 Photoshop 面板顺序(最上面的图层在最上面);doc.texts 是绘制顺序(从下往上) */
  const ordered = doc.texts.slice().reverse();
  for (const tl of ordered) {
    const li = document.createElement('li');
    li.className = 'opcard-layer-item';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'opcard-layer';
    btn.dataset.uid = tl.uid;
    btn.innerHTML =
      '<span class="opcard-swatch" aria-hidden="true"></span>' +
      '<span class="opcard-layer-main"><span class="opcard-layer-name"></span><span class="opcard-layer-snippet"></span></span>' +
      '<span class="opcard-dirty" hidden>已改</span>';
    const name = btn.querySelector<HTMLElement>('.opcard-layer-name') as HTMLElement;
    const snippet = btn.querySelector<HTMLElement>('.opcard-layer-snippet') as HTMLElement;
    const dirty = btn.querySelector<HTMLElement>('.opcard-dirty') as HTMLElement;
    const swatch = btn.querySelector<HTMLElement>('.opcard-swatch') as HTMLElement;
    name.textContent = tl.name;
    snippet.textContent = rowMeta(tl);
    const st0 = textStates.get(tl.uid);
    swatch.style.background = st0 ? st0.color : tl.color;
    const eye = document.createElement('button');
    eye.type = 'button';
    eye.className = 'opcard-eye';
    eye.dataset.opcard = 'toggle-layer';
    eye.dataset.uid = tl.uid;
    eye.innerHTML = ICO_EYE;
    eye.title = '显示 / 隐藏这个文字图层';
    li.appendChild(btn);
    li.appendChild(eye);
    els.layers.appendChild(li);
    layerRefs.set(tl.uid, { row: btn, name, snippet, dot: dirty, eye });
  }
  syncLayerList();
}

/** 按当前状态分组刷新"置灰 / 眼睛"这些跟分组相关的读数 */
function syncLayerList(): void {
  if (!doc) return;
  const current = group === 'normal' ? doc.normalGroupId : doc.subtitleGroupId;
  for (const tl of doc.texts) {
    const refs = layerRefs.get(tl.uid);
    if (!refs) continue;
    const st = textStates.get(tl.uid);
    refs.row.classList.toggle('is-inactive', !!tl.groupId && tl.groupId !== current);
    refs.row.classList.toggle('is-selected', tl.uid === selectedUid);
    const hidden = st ? st.hidden : tl.hidden;
    refs.eye.classList.toggle('is-off', hidden);
    refs.eye.innerHTML = hidden ? ICO_EYE_OFF : ICO_EYE;
    refs.eye.setAttribute('aria-pressed', hidden ? 'false' : 'true');
    refs.snippet.textContent = rowMeta(tl);
    refs.dot.hidden = !(st && st.dirty);
    refs.row.classList.toggle('is-dirty', !!(st && st.dirty));
    const sw = refs.row.querySelector<HTMLElement>('.opcard-swatch');
    if (sw && st) sw.style.background = st.color;
  }
}

function syncLayerRow(uid: string): void {
  const tl = textOf(uid);
  const refs = layerRefs.get(uid);
  if (!tl || !refs) return;
  const st = textStates.get(uid);
  refs.snippet.textContent = rowMeta(tl);
  const sw = refs.row.querySelector<HTMLElement>('.opcard-swatch');
  if (sw && st) sw.style.background = st.color;
  refs.dot.hidden = !(st && st.dirty);
  refs.row.classList.toggle('is-dirty', !!(st && st.dirty));
  const hidden = st ? st.hidden : tl.hidden;
  refs.eye.classList.toggle('is-off', hidden);
  refs.eye.innerHTML = hidden ? ICO_EYE_OFF : ICO_EYE;
  refs.eye.setAttribute('aria-pressed', hidden ? 'false' : 'true');
}

function oneLine(s: string): string {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t || '(空)';
}

function rowMeta(tl: { uid: string; name: string; text: string; fontSize: number; groupName: string }): string {
  const st = textStates.get(tl.uid);
  const text = oneLine(st ? st.text : tl.text);
  const tag = tl.groupName ? tl.groupName + ' · ' : '';
  if (text !== oneLine(tl.name)) return tag + text;
  return tag + Math.round(tl.fontSize) + 'px';
}

function pickDefaultText(): void {
  if (!doc) return;
  const d = doc;
  const inGroup = d.texts.filter((tl) => !tl.groupId || tl.groupId === d.subtitleGroupId);
  const pool = inGroup.length ? inGroup : d.texts;
  let pick = pool[0];
  for (const tl of pool) if (tl.fontSize > pick.fontSize) pick = tl;
  if (pick) selectText(pick.uid);
  else if (els) els.inspector.hidden = true;
}

function selectText(uid: string): void {
  if (!doc || !els) return;
  const tl = textOf(uid);
  if (!tl) return;
  selectedUid = uid;
  syncLayerList();
  syncInspector();
  syncLayerRow(uid);
  const refs = layerRefs.get(uid);
  if (refs) {
    const lr = els.layers.getBoundingClientRect();
    const br = refs.row.getBoundingClientRect();
    if (br.height && lr.height) {
      if (br.top < lr.top) els.layers.scrollTop -= lr.top - br.top + 6;
      else if (br.bottom > lr.bottom) els.layers.scrollTop += br.bottom - lr.bottom + 6;
    }
  }
}

function syncInspector(): void {
  if (!els) return;
  const tl = textOf(selectedUid);
  if (!tl) { els.inspector.hidden = true; return; }
  const st = textStates.get(selectedUid);
  const color = st ? st.color : tl.color;
  const pct = Math.round((st ? st.opacity : tl.layerOpacity) * 100);
  els.inspector.hidden = false;
  els.selName.textContent = tl.name;
  els.selMeta.textContent = (tl.groupName || '顶层') + ' · ' + Math.round(tl.fontSize) + 'px';
  els.textarea.value = st ? st.text : tl.text;
  els.color.value = color;
  els.hex.value = color.toUpperCase();
  els.opacity.value = String(pct);
  els.opacityPct.textContent = pct + '%';
  syncRangeFill(els.opacity);
  const hidden = st ? st.hidden : tl.hidden;
  els.textHidden.setAttribute('aria-pressed', hidden ? 'false' : 'true');
  els.textHidden.classList.toggle('is-off', hidden);
  els.textHidden.innerHTML = (hidden ? ICO_EYE_OFF : ICO_EYE) + '<span>' + (hidden ? '已隐藏' : '显示中') + '</span>';
  els.btnRestore.disabled = !(st && st.dirty);
}

function markDirty(uid: string): void {
  const tl = textOf(uid);
  const st = textStates.get(uid);
  if (!tl || !st) return;
  st.dirty = st.text !== tl.text
    || st.color.toLowerCase() !== tl.color.toLowerCase()
    || Math.abs(st.opacity - tl.layerOpacity) > 0.0001
    || st.hidden !== tl.hidden;
  edits.set(uid, st);
}

function applyTextOpacity(pct: number): void {
  if (!els) return;
  const st = textStates.get(selectedUid);
  if (!st) return;
  st.opacity = Math.max(0, Math.min(100, pct)) / 100;
  edits.set(selectedUid, st);
  els.opacityPct.textContent = Math.round(st.opacity * 100) + '%';
  syncRangeFill(els.opacity);
  markDirty(selectedUid);
  syncLayerRow(selectedUid);
  requestRender();
  refreshButtons();
}

function restoreSelected(): void {
  const tl = textOf(selectedUid);
  if (!tl) return;
  const st: TextState = { text: tl.text, color: tl.color, opacity: tl.layerOpacity, dirty: false, hidden: tl.hidden };
  textStates.set(selectedUid, st);
  edits.set(selectedUid, st);
  syncInspector();
  syncLayerRow(selectedUid);
  requestRender();
  refreshButtons();
}

function anyEdited(): boolean {
  const bgTouched = bg.entryId !== defaultBgId() || !!bg.image && !bg.entryId
    || Math.abs(bg.scale - 1) > 0.0001 || !!bg.offsetX || !!bg.offsetY;
  if (bgTouched) return true;
  if (group !== 'subtitle') return true;
  for (const slot of [...badges, titleBase, titleIcon]) {
    if (slot.entryId !== slot.defaultId || slot.hidden || Math.abs(slot.scale - 1) > 0.0001) return true;
  }
  for (const st of textStates.values()) if (st.dirty) return true;
  return false;
}

function resetAll(): void {
  if (!doc) return;
  textStates = new Map();
  for (const tl of doc.texts) {
    textStates.set(tl.uid, { text: tl.text, color: tl.color, opacity: tl.layerOpacity, dirty: false, hidden: tl.hidden });
  }
  edits = createEditMap(doc.psd);
  applyDefaults();
  group = 'subtitle';
  if (els) els.bgFile.value = '';
  loadDefaultAssets();
  syncBgUi();
  for (let i = 0; i < badges.length; i++) syncBadgeUi(i);
  syncTitleUi('base');
  syncTitleUi('icon');
  syncGroupUi();
  syncLayerList();
  if (selectedUid) { syncInspector(); syncLayerRow(selectedUid); }
  requestRender();
  refreshButtons();
  setStatus('已撤销全部修改');
}

/* ---------- 素材选择器 ---------- */

function groupList(kind: PickerKind): { id: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const item of pickerItems(kind)) counts.set(item.group, (counts.get(item.group) || 0) + 1);
  return [...counts.entries()]
    .map(([id, count]) => ({ id, count }))
    .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))
    .slice(0, 12);
}

function openPicker(kind: PickerKind, index: number): void {
  if (!els || !doc) return;
  pickerKind = kind;
  pickerIndex = index;
  pickerFilter = '';
  pickerGroup = 'all';
  els.pickerTitle.textContent = KIND_TITLE[kind];
  els.pickerNote.textContent = kindSub(kind) + ' · 原图按需从 GitCode 取,断网时用缩略图';
  els.pickerSearch.value = '';
  if (pickerBuilt !== kind) {
    buildPickerGrid(kind);
    pickerBuilt = kind;
  }
  let chips = '<button type="button" class="imged-picker-tab is-active" data-pick-group="all" aria-pressed="true">全部 <b>' + pickerItems(kind).length + '</b></button>';
  for (const g of groupList(kind)) {
    chips += '<button type="button" class="imged-picker-tab" data-pick-group="' + esc(g.id) + '" aria-pressed="false">' + esc(g.id) + ' <b>' + g.count + '</b></button>';
  }
  els.pickerGroups.innerHTML = chips;
  syncPickerFilter();
  if (!els.picker.open) els.picker.showModal();
}

function buildPickerGrid(kind: PickerKind): void {
  if (!els) return;
  let html = '';
  const uploadTile = (attr: string, label: string): string =>
    '<button type="button" class="imged-card-item opcard-pick-item opcard-pick-upload" ' + attr + '="1" data-asset-group="__tool" data-search="upload custom 上传 自定义">' +
      '<span class="opcard-pick-thumb opcard-pick-plus">' + ICO_UP + '</span>' +
      '<span class="imged-card-item-label">' + label + '</span>' +
    '</button>';
  if (kind === 'badges') html += uploadTile('data-pick-upload', '上传自己的徽章');
  if (kind === 'backgrounds') html += uploadTile('data-upload-bg', '上传自己的图');
  for (const item of pickerItems(kind)) {
    html += '<button type="button" class="imged-card-item opcard-pick-item" data-asset="' + esc(item.id) + '" data-asset-group="' + esc(item.group) + '" data-search="' + esc(item.search) + '" title="' + esc(item.id) + '">' +
      '<span class="opcard-pick-thumb">' +
        (item.thumb ? '<img src="' + item.thumb + '" alt="" loading="lazy" draggable="false" />' : '<b>?</b>') +
      '</span>' +
      '<span class="imged-card-item-label">' + esc(item.label) + '</span>' +
      '<span class="imged-card-item-group">' + esc(item.group) + '</span>' +
    '</button>';
  }
  els.pickerGrid.innerHTML = html;
}

function syncPickerFilter(): void {
  if (!els) return;
  let shown = 0;
  const items = els.pickerGrid.querySelectorAll<HTMLElement>('[data-asset], [data-pick-upload], [data-upload-bg]');
  for (const item of items) {
    const g = item.dataset.assetGroup || '';
    const hay = item.dataset.search || '';
    const okGroup = pickerGroup === 'all' ? true : g === pickerGroup;
    const okText = !pickerFilter || hay.indexOf(pickerFilter) >= 0;
    const show = okGroup && okText;
    item.hidden = !show;
    /* 计数只算真素材:「PSD 原图」「上传自己的徽章」是工具格,混进分母会让 465 张读成 467 */
    if (show && (item.dataset.asset || '')) shown += 1;
  }
  for (const chip of els.pickerGroups.querySelectorAll<HTMLElement>('[data-pick-group]')) {
    const on = (chip.dataset.pickGroup || '') === pickerGroup;
    chip.classList.toggle('is-active', on);
    chip.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  els.pickerCount.textContent = '显示 ' + shown + ' / ' + pickerItems(pickerKind).length;
  els.pickerEmpty.hidden = shown > 0;
  els.pickerClear.hidden = !pickerFilter;
}

async function applyPick(id: string): Promise<void> {
  if (!doc || !els) return;
  const kind = pickerKind;
  if (kind === 'backgrounds') {
    const card = CARDS.find((c) => c.id === id);
    if (!card) return;
    els.picker.close();
    await applyBgCard(card);
    return;
  }
  if (kind === 'badges') {
    const index = pickerIndex;
    if (!id) { resetSlot('badge', index); els.picker.close(); return; }
    const entry = MANIFEST.badges.find((x) => x.id === id);
    const slot = badges[index];
    if (!entry || !slot) return;
    slot.entryId = entry.id;
    slot.label = entry.label;
    slot.hidden = false;
    els.picker.close();
    syncBadgeUi(index);
    await loadSlotImage(slot, entry, () => syncBadgeUi(index));
    return;
  }
  if (!id) {
    resetSlot(kind === 'titleBases' ? 'base' : 'icon', 0);
    els.picker.close();
    return;
  }
  const entry = MANIFEST[kind].find((x) => x.id === id);
  if (!entry) return;
  const slot = kind === 'titleBases' ? titleBase : titleIcon;
  slot.entryId = entry.id;
  slot.label = entry.label;
  slot.hidden = false;
  els.picker.close();
  syncTitleUi(kind === 'titleBases' ? 'base' : 'icon');
  await loadSlotImage(slot, entry, () => syncTitleUi(kind === 'titleBases' ? 'base' : 'icon'));
}

/* ---------- 导出 ---------- */

type SaveResult = { name: string; id?: string; path?: string; size?: number };
type SaveResponse = { mode?: string; name?: string; path?: string; entry?: { id?: string } };
type DownloadBridge = { save: (n: string, b: Uint8Array) => Promise<SaveResponse | null>; reveal?: (id?: string) => Promise<boolean> };
type DesktopBridge = { revealFile?: (path: string) => Promise<boolean> };

function downloadBridge(): DownloadBridge | null {
  const b = (window as unknown as { dfaeDownloads?: Partial<DownloadBridge> }).dfaeDownloads;
  return b && typeof b.save === 'function' ? (b as DownloadBridge) : null;
}

function desktopBridge(): DesktopBridge | null {
  const d = (window as unknown as { dfaeDesktop?: Partial<DesktopBridge> }).dfaeDesktop;
  return d && typeof d.revealFile === 'function' ? (d as DesktopBridge) : null;
}

async function saveBlob(blob: Blob, filename: string): Promise<SaveResult> {
  const bridge = downloadBridge();
  if (bridge) {
    try {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const res = await bridge.save(filename, bytes);
      if (res && res.mode === 'auto') return { name: res.name || filename, id: res.entry?.id, path: res.path, size: blob.size };
    } catch { /* 主进程落盘失败就退回浏览器下载 */ }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
  return { name: filename, size: blob.size };
}

async function exportPng(): Promise<void> {
  if (!doc || exporting || loading || !els) return;
  if (!downloadBridge() && isMobileUi()) {
    setStatus('干员名片导出目前只在桌面版支持,手机端请用桌面版处理', 'error');
    return;
  }
  hideResult();
  setStatus('');
  exporting = true;
  setExporting(true);
  refreshButtons();
  try {
    const canvas = document.createElement('canvas');
    canvas.width = doc.width;
    canvas.height = doc.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('拿不到 2D 上下文');
    renderDocument(doc.psd, { ctx, edits, overrides: buildOverrides() });
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('canvas.toBlob 返回空');
    lastExport = await saveBlob(blob, 'operator-card-' + stamp() + '.png');
    syncReveal();
    showResult('ok');
  } catch (err) {
    showResult('error', errText(err));
  } finally {
    exporting = false;
    setExporting(false);
    refreshButtons();
  }
}

function setExporting(on: boolean): void {
  if (!els) return;
  els.btnExport.classList.toggle('is-loading', on);
  els.btnExport.setAttribute('aria-busy', on ? 'true' : 'false');
  els.btnExportText.textContent = on ? '正在导出…' : '导出 PNG';
}

function canReveal(): boolean {
  if (!lastExport || (!lastExport.id && !lastExport.path)) return false;
  const b = downloadBridge();
  const d = desktopBridge();
  return !!(b && typeof b.reveal === 'function') || !!(d && d.revealFile);
}

function syncReveal(): void {
  if (!els) return;
  const can = canReveal();
  els.btnReveal.hidden = !can;
  els.resultReveal.hidden = !can;
}

async function revealSaved(): Promise<void> {
  if (!lastExport) return;
  const b = downloadBridge();
  const d = desktopBridge();
  try {
    if (lastExport.id && b && b.reveal) { await b.reveal(lastExport.id); return; }
    if (lastExport.path && d && d.revealFile) { await d.revealFile(lastExport.path); return; }
    if (b && b.reveal) { await b.reveal(''); return; }
    setStatus('当前环境不能打开保存位置', 'error');
  } catch (err) {
    setStatus('打开保存位置失败:' + errText(err), 'error');
  }
}

function showResult(kind: 'ok' | 'error', message = ''): void {
  if (!els) return;
  const ok = kind === 'ok';
  els.result.hidden = false;
  els.result.dataset.state = kind;
  els.resultTitle.textContent = ok ? 'PNG 已导出' : '导出失败';
  els.resultName.hidden = !ok || !lastExport;
  els.resultName.textContent = ok && lastExport ? lastExport.name : '';
  els.resultNote.textContent = ok
    ? (canReveal() ? '已保存到下载文件夹' : '已通过浏览器下载')
      + (lastExport && lastExport.size ? ' · ' + fmtBytes(lastExport.size) : '')
    : (message || '未知错误');
  els.resultRetry.hidden = ok;
  syncReveal();
  if (!ok) els.resultReveal.hidden = true;
  els.live.textContent = ok ? 'PNG 已导出:' + (lastExport ? lastExport.name : '') : '导出失败:' + (message || '未知错误');
}

function hideResult(): void {
  if (els) els.result.hidden = true;
}

/* ---------- 状态 / 加载层 ---------- */

function refreshButtons(): void {
  if (!els) return;
  const has = !!doc;
  const blocked = loading || exporting;
  els.btnExport.disabled = !has || blocked;
  els.btnReset.disabled = !has || blocked || !anyEdited();
  /* 「恢复原样」是当前这一行的可用态:改字 / 改色 / 拖透明度之后必须立刻亮起来,
   * 以前只有 syncInspector() 写它,而那三条编辑路径都不调 syncInspector(实测按钮一直是灰的)。 */
  const st = textStates.get(selectedUid);
  els.btnRestore.disabled = blocked || !(st && st.dirty);
  for (const b of els.reloadButtons) b.disabled = blocked;
  syncSceneSummary();
}

/** 素材分区:同一时刻只显示一段;切 tab 时顺手展开被收起的场景段。 */
function setSceneTab(key: string): void {
  if (!els) return;
  const valid = key === 'badges' || key === 'title' || key === 'state' ? key : 'bg';
  sceneTabKey = valid;
  for (const b of els.sceneTabs) {
    const on = b.dataset.opcardTab === valid;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  for (const sec of els.sceneSecs) sec.hidden = sec.dataset.sec !== valid;
  /* 手机端 chips 里的同一个分区也跟着高亮 */
  if (sheet) sheet.setActive(valid);
  if (els.scene.classList.contains('is-collapsed')) {
    els.scene.classList.remove('is-collapsed');
    const head = els.scene.querySelector<HTMLButtonElement>('.imged-scene-head');
    if (head) head.setAttribute('aria-expanded', 'true');
  }
}

/** 素材段折叠后表头右侧的读数:当前背景名 · 当前文案状态。收起也知道自己在用什么。 */
function syncSceneSummary(): void {
  if (!els || !els.sceneSum) return;
  if (!els.scene.classList.contains('is-collapsed')) return;
  const bg = els.bgName && els.bgName.textContent ? els.bgName.textContent : '默认背景';
  const group = els.segButtons.find((b) => b.classList.contains('is-active'));
  els.sceneSum.textContent = bg + ' · ' + (group ? group.textContent : '正常状态');
}

function showLoading(text: string, progress: number): void {
  if (!els) return;
  els.loading.hidden = false;
  els.loadingText.textContent = text;
  setLoadingProgress(progress);
}

function setLoadingProgress(p: number): void {
  if (!els) return;
  const pct = Math.max(0, Math.min(1, p));
  els.progressFill.style.transform = 'scaleX(' + pct.toFixed(4) + ')';
}

function hideLoading(): void {
  if (els) els.loading.hidden = true;
}

let statusTimer = 0;
function setStatus(text: string, kind?: 'ok' | 'error'): void {
  if (!els) return;
  els.status.hidden = !text;
  els.status.textContent = text;
  els.status.dataset.state = kind || 'info';
  window.clearTimeout(statusTimer);
  if (kind !== 'error') {
    statusTimer = window.setTimeout(() => { if (els) els.status.hidden = true; }, 6000);
  }
}

function updateMeta(): void {
  if (!doc) return;
  if (setMetaCb) setMetaCb(doc.width + '×' + doc.height + ' · 3 个徽章 · 称号 · ' + doc.texts.length + ' 个文字图层 · ' + fmtBytes(doc.bytes));
}

/** 供图片编辑器调用:把干员名片的操作条搬进当前布局该在的宿主(手机 → 控制条,桌面 → 顶栏槽) */
export function setOpcardToolbarHost(host: HTMLElement): void {
  if (!toolbarEl) return;
  if (toolbarEl.parentElement !== host) host.appendChild(toolbarEl);
}

/** 供图片编辑器调用:切到干员名片时重新算一次适配缩放(隐藏状态下量不到尺寸) */
export function refreshOpcardLayout(): void {
  if (!initialized) return;
  /* 切成可见之后面板高度才有真实值:重新按当前断点套一次底部编辑区的拉条高度 */
  if (applySheetLayout) applySheetLayout();
  requestAnimationFrame(() => { applyFit(); });
}
