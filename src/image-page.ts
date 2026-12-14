/* ============================================================================
 * 图片编辑器(src/image-page.ts)
 * ---------------------------------------------------------------------------
 * 应用里的第二个编辑器:打开应用内置的结算图 PSD(pictures/settlement/settlement.psd),
 * 改文字图层的内容 / 颜色 / 透明度,导出 PNG。与动画编辑器完全独立 —— 它不 import
 * main.ts,只依赖 src/psd-document.ts(解析与合成)和本目录的 image-page.css。
 *
 * 这个页面刻意只做一件事:用户不需要选文件、也不需要把结果存回 PSD。示例图是应用的一部分,
 * 进来就是它;输出只有 PNG。
 *
 * 画布交互与动画编辑器同一套模型:
 *   · baseScale = 适配缩放(contain),viewZoom = 用户滚轮倍数,viewPan = 屏幕像素平移;
 *   · 最终 transform 只写在 .imged-scale 上(translate(pan) scale(baseScale * viewZoom));
 *   · 滚轮以鼠标位置为中心缩放,拖动平移,双击复位。
 * ========================================================================== */
import './image-page.css';
/* 触屏滑杆防误触:手机上面板一滑就把「透明度」拖走了。判定在 src/touch-guard.ts,
 * 这里是文档级委托 —— 与 main.ts 装的是同一个,重复调用无副作用。 */
import { installRangeTouchGuard } from './touch-guard';
/* 滑杆填充比例与动画编辑器同一个实现(见 src/range-fill.ts) */
import { syncRangeFill } from './range-fill';
/* 右栏宽度调节:结算图与干员名片两块面板共用一个宽度(见 src/panel-resizer.ts) */
import { installPanelResizer, applyPanelWidth, initialPanelWidth } from './panel-resizer';
/* 手机端底部编辑区(拉条 + 分区 chips):结算图与干员名片共用同一份实现 */
import { setupMobileSheet, MOBILE_SHEET_MQ, MOBILE_DOCKED_MQ } from './mobile-sheet';
import {
  loadPsdDocument,
  renderDocument,
  createEditMap,
  renderToCanvas,
  type PsdDocument,
  type PsdTextLayer,
  type TextEditState,
} from './psd-document';
/* 内置示例就是仓库里的 pictures/settlement/settlement.psd,由 Vite 当静态资源输出。
 * 用 ?url 而不是放到 public/:产物带 hash,部署到子路径也不会失效。 */
import samplePsdUrl from '../pictures/settlement/settlement.psd?url';
import cardManifestRaw from '../pictures/cards/manifest.json?raw';
import {
  warpImageToQuad,
  quadKey,
  quadCenter,
  translateQuad,
  rotateQuadAround,
  type Quad,
} from './card-quad';
import {
  loadCardOriginal,
  cachedCard,
  sourceLabel,
  type RemoteSource,
} from './card-remote';
/* 背景图片来自 TFR-Studios/DFAsset 仓库的 settlement/ 目录(与 PSD 里的 Settlement_Sp_11
 * 同源)。打包成静态资源随应用分发:编辑器离线也能换背景,不依赖 GitCode 的可用性。
 * 目录里新增图片时,在这里补一项即可。 */
import bgDefault from '../pictures/settlement/backgrounds/Settlement_Sp_11.png?url';
import bgBoss from '../pictures/settlement/backgrounds/Boss_c601_Settlement_Sp_08.png?url';
import bg21 from '../pictures/settlement/backgrounds/Settlement_Sp_21.png?url';
import bg40 from '../pictures/settlement/backgrounds/Settlement_Sp_40.png?url';

type BackgroundOption = {
  /** 与 PSD 图层名一致的那张是默认背景(不覆盖,直接用 PSD 原像素) */
  id: string;
  label: string;
  file: string;
  url: string;
};

const BACKGROUNDS: BackgroundOption[] = [
  { id: 'Settlement_Sp_11', label: '默认', file: 'Settlement_Sp_11.png', url: bgDefault },
  { id: 'Boss_c601_Settlement_Sp_08', label: '首领', file: 'Boss_c601_Settlement_Sp_08.png', url: bgBoss },
  { id: 'Settlement_Sp_21', label: '场景 21', file: 'Settlement_Sp_21.png', url: bg21 },
  { id: 'Settlement_Sp_40', label: '场景 40', file: 'Settlement_Sp_40.png', url: bg40 },
];

/* 自定义背景:用户自己传一张图当撤离结算场景。
 * 它排在背景格最后,索引固定为 BACKGROUNDS.length —— 合成结果同样放进 bgComposed,
 * 渲染、导出、撤销走的都是同一条路(activeBackground 只认 bgComposed)。
 * 上传本身没有"存到磁盘"这回事:图片只活在当前会话里,重载 PSD / 撤销修改就清掉。 */
const CUSTOM_BG_INDEX = BACKGROUNDS.length;
/** 原图体积上限:手机上 12MP 照片解码后要 48MB 以上,先拦一道再谈裁切 */
const CUSTOM_BG_MAX_BYTES = 36 * 1024 * 1024;
type CustomBackground = { name: string; canvas: HTMLCanvasElement };
let customBg: CustomBackground | null = null;

/* ---------------------------------------------------------------------------
 * 名片素材(来自 TFR-Studios/DFAsset 的 Commerical/BusinessFiller 与 Commerical/Skin)
 * 打包里只有 manifest.json + 160px 缩略图(约 1.3MB);选中名片时按需从 GitCode
 * 拉原图(card-remote.ts,Cache Storage 按 commit sha 缓存),断网回退本地缩略图。
 * ------------------------------------------------------------------------ */
type CardCategory = 'business' | 'skin';
type CardEntry = {
  id: string;
  category: CardCategory;
  group: string;
  file: string;
  thumb?: string;
  label: string;
  width: number;
  height: number;
};

const CARD_ENTRIES: CardEntry[] = JSON.parse(cardManifestRaw) as CardEntry[];
const CARD_BY_ID = new Map(CARD_ENTRIES.map((c) => [c.id, c]));
const CARD_COUNTS = {
  all: CARD_ENTRIES.length,
  business: CARD_ENTRIES.filter((c) => c.category === 'business').length,
  skin: CARD_ENTRIES.filter((c) => c.category === 'skin').length,
};
const CARD_THUMB_GLOB = import.meta.glob('../pictures/cards/thumbs/**/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;
const CARD_THUMB_URLS: Record<string, string> = {};
for (const [key, url] of Object.entries(CARD_THUMB_GLOB)) {
  CARD_THUMB_URLS[key.replace(/^.*\/pictures\/cards\//, '')] = url;
}
/* 选择器用 160px 缩略图:190 张全解码也只有约 40MB;选中后才在线拉原图做透视。 */
function cardThumbUrl(entry: CardEntry): string {
  return (entry.thumb && CARD_THUMB_URLS[entry.thumb]) || '';
}

const CARD_PLACEHOLDER =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15-4.5-4.5L7 20"/></svg>';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T | null => document.getElementById(id) as T | null;

type El = {
  mount: HTMLElement;
  body: HTMLElement;
  /** 干员名片工具条的落位槽(顶栏右侧) */
  actionsSlot: HTMLElement;
  /** 顶部「结算图 / 干员名片」切换 */
  modes: HTMLElement;
  modeButtons: HTMLButtonElement[];
  /** 手机端控制条:当前编辑对象触发器 + 选择弹窗 */
  mobileRow: HTMLElement;
  targetName: HTMLElement;
  targetDialog: HTMLDialogElement;
  targetOpts: HTMLElement[];
  /** 干员名片编辑器的挂载点(首次切过去才初始化) */
  opcardHost: HTMLElement;
  barMeta: HTMLElement;
  stage: HTMLElement;
  canvasWrap: HTMLElement;
  scaleLayer: HTMLElement;
  canvas: HTMLCanvasElement;
  selBox: HTMLElement;
  zoom: HTMLElement;
  zoomValue: HTMLElement;
  empty: HTMLElement;
  loading: HTMLElement;
  loadingText: HTMLElement;
  progressBar: HTMLElement;
  progressFill: HTMLElement;
  status: HTMLElement;
  panel: HTMLElement;
  /** 面板左边缘的宽度把手(桌面) */
  resizer: HTMLElement;
  /** 场景段(背景 + 名片),可折叠 */
  scene: HTMLElement;
  sceneHead: HTMLButtonElement;
  sceneSum: HTMLElement;
  bgGrid: HTMLElement;
  list: HTMLElement;
  count: HTMLElement;
  /** 面板头右侧的「N 处已改」 */
  dirtyCount: HTMLElement;
  inspector: HTMLElement;
  selName: HTMLElement;
  selMeta: HTMLElement;
  textarea: HTMLTextAreaElement;
  color: HTMLInputElement;
  hex: HTMLInputElement;
  opacity: HTMLInputElement;
  opacityPct: HTMLElement;
  cardModes: HTMLElement;
  cardModeButtons: HTMLButtonElement[];
  cardNote: HTMLElement;
  cardQuad: SVGSVGElement;
  cardQuadFill: SVGPolygonElement;
  cardQuadLine: SVGLineElement;
  cardQuadCorners: SVGCircleElement[];
  cardRotateHandle: SVGCircleElement;
  cardResetRect: HTMLButtonElement;
  cardCurrent: HTMLButtonElement;
  cardThumb: HTMLElement;
  cardName: HTMLElement;
  cardSource: HTMLElement;
  cardMeta: HTMLElement;
  cardGo: HTMLElement;
  cardClear: HTMLButtonElement;
  picker: HTMLDialogElement;
  pickerGrid: HTMLElement;
  pickerSearch: HTMLInputElement;
  pickerClear: HTMLButtonElement;
  pickerCount: HTMLElement;
  pickerEmpty: HTMLElement;
  pickerTabs: HTMLElement;
  btnReset: HTMLButtonElement;
  btnPng: HTMLButtonElement;
  btnPngText: HTMLElement;
  btnReveal: HTMLButtonElement;
  btnRestore: HTMLButtonElement;
  result: HTMLElement;
  live: HTMLElement;
  resultTitle: HTMLElement;
  resultName: HTMLElement;
  resultNote: HTMLElement;
  resultReveal: HTMLButtonElement;
  resultRetry: HTMLButtonElement;
  resultClose: HTMLButtonElement;
  /** 自定义背景的「上传」格(空态是虚线加号,传完变缩略图 + 换 / 移除) */
  bgCustom: HTMLElement;
  bgCustomThumb: HTMLCanvasElement;
  bgCustomActs: HTMLElement;
  /** 隐藏的原生文件选择器:桌面对话框 / 安卓系统相册都走它 */
  bgFile: HTMLInputElement;
  /** 名片选择器里的「上传自定义」格 + 隐藏的文件选择器 */
  cardCustomTile: HTMLElement;
  cardCustomImg: HTMLImageElement;
  cardCustomActs: HTMLElement;
  cardFile: HTMLInputElement;
};

let els: El | null = null;
let doc: PsdDocument | null = null;
let edits = new Map<string, TextEditState>();
let selectedUid = '';
let initialized = false;
/* 顶部切换:结算图 / 干员名片。干员名片模块首次切过去才动态 import。 */
type PageMode = 'settlement' | 'card';
let pageMode: PageMode = 'settlement';
let opcardMod: typeof import('./opcard-page') | null = null;
let loading = false;
let exporting = false;
type SaveResult = { name: string; id?: string; path?: string; size?: number };
/** 上一次成功落盘的文件(桌面端带 id/path,用来"打开文件夹") */
let lastExport: SaveResult | null = null;
let loadSeq = 0;
let rafId = 0;
/* 背景选择:0 = PSD 自带的 Settlement_Sp_11(不覆盖),其它是 DFAsset/settlement 里的图片 */
let bgIndex = 0;
/* 换背景时预先合成好的"背景 + 黑色屏幕 + 手机屏幕内容"整幅画布。 */
const bgComposed: (HTMLCanvasElement | undefined)[] = [];
/* 名片:三种缩放方式 + 用户实测的默认透视四角。 */
type CardMode = 'proportional' | 'free' | 'perspective';
type CardBase = { x: number; y: number; width: number; height: number; rotation: number };
const CARD_DEFAULT_QUAD: Quad = [
  { x: 1126, y: 230 },
  { x: 1454, y: 279 },
  { x: 1369, y: 828 },
  { x: 1030, y: 771 },
];
/* 自定义名片:用户自己传一张图当结算名片(本地素材之外的第五种来源)。
 * 与内置 190 张走同一条路 —— selectedCardId === CUSTOM_CARD_ID 时,
 * 透视采样的源图换成 customCard.source,四角、三种缩放方式、裁切与导出全都不变。 */
const CUSTOM_CARD_ID = '__custom__';
/** 原图体积上限(与自定义背景同一条口径:先拦文件,再谈解码) */
const CUSTOM_CARD_MAX_BYTES = 36 * 1024 * 1024;
/** 名片源图最长边:透视采样要把源图整张读进内存,12MP 照片一次就是 48MB */
const CUSTOM_CARD_MAX_EDGE = 1600;
type CustomCard = {
  name: string;
  /** 对象 URL:缩略图(picker 格 / 检查器行)直接用它,换图或移除时回收 */
  url: string;
  /** 原始像素尺寸,用于等比缩放与读数 */
  width: number;
  height: number;
  /** 预缩到 CUSTOM_CARD_MAX_EDGE 的源图,透视采样只碰这一张 */
  source: HTMLCanvasElement;
  /** 每次换图 +1:透视结果按 key 缓存,不换 key 会沿用上一张 */
  seq: number;
};
let customCard: CustomCard | null = null;
let customCardSeq = 0;

let selectedCardId = '';
let cardMode: CardMode = 'perspective';
let cardQuad: Quad = CARD_DEFAULT_QUAD.map((p) => ({ ...p })) as Quad;
let cardBase: CardBase = baseFromQuad(CARD_DEFAULT_QUAD);
let cardNaturalWidth = 384;
let cardNaturalHeight = 617;
let cardBusy = false;
let cardSource: RemoteSource | null = null;
let cardLoading = '';
let cardTab: 'all' | 'business' | 'skin' = 'all';
let cardRenderRaf = 0;
const cardWarpCanvas = document.createElement('canvas');
const cardClipCanvas = document.createElement('canvas');
let cardWarpKey = '';
let cardWarped: HTMLCanvasElement | null = null;
let cardMaskIndex = -1;
let cardMask: HTMLCanvasElement | null = null;
type CardDrag = {
  mode: 'move' | 'corner' | 'rotate';
  corner: number;
  pointerId: number;
  startX: number;
  startY: number;
  startDocX: number;
  startDocY: number;
  startQuad: Quad;
  startBase: CardBase;
  startAngle: number;
  centerScreenX: number;
  centerScreenY: number;
  scale: number;
};
let cardDrag: CardDrag | null = null;
const cardImages = new Map<string, HTMLImageElement>();
const DEFAULT_BG_INDEX = 0;
let layerRefs = new Map<string, { btn: HTMLButtonElement; name: HTMLElement; snippet: HTMLElement; size: HTMLElement; dirty: HTMLElement; swatch: HTMLElement }>();

/* 屏幕画布与合成画布分开:
 *   · composite 是文档原尺寸的合成结果,重绘只写它;
 *   · canvas 是屏幕上的那张,每次把 composite 1:1 铺上去;
 *   · 缩放/平移只改 .imged-scale 的 transform(与动画编辑器同一套,不改位图尺寸)。 */
const composite = document.createElement('canvas');
const compositeCtx = composite.getContext('2d');
/* 不含名片的底层场景:拖动/缩放名片时只复制它再画名片,不用重复渲染 13 个图层。 */
const baseScene = document.createElement('canvas');
const baseSceneCtx = baseScene.getContext('2d');

/* ---------- 视图状态(与 main.ts 的 baseScale / viewZoom / viewPan 同构)---------- */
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
/* 触屏:双指捏合缩放(与动画编辑器的手势同一套视图模型) */
const stagePointers = new Map<number, { x: number; y: number }>();
type Pinch = {
  startDist: number;
  startZoom: number;
  startPanX: number;
  startPanY: number;
  startMidX: number;
  startMidY: number;
};
let pinch: Pinch | null = null;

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
  return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

const CARD_CODE_TOKENS = new Set(['vx', '4i', '7l', '5g', '6c', 'ob', 'hc', 'nk', 'i1', 'cd', 'dg', 'lc']);

function cardDisplayLabel(entry: CardEntry): string {
  if (entry.category === 'skin') return entry.label;
  const parts = entry.label.split(/\s+/);
  if (parts.length > 1 && (/^Ma\d+/i.test(parts[0]) || /^she4$/i.test(parts[0]))) parts.shift();
  while (parts.length > 1 && CARD_CODE_TOKENS.has(parts[0].toLowerCase())) parts.shift();
  return parts.join(' ') || entry.label;
}

function cardPickerItemsHtml(): string {
  return CARD_ENTRIES.map((entry) =>
    '<button type="button" class="imged-card-item" data-card-id="' + esc(entry.id) + '" data-category="' + entry.category + '" title="' + esc(cardDisplayLabel(entry)) + '" aria-pressed="false">' +
      '<span class="imged-card-thumb" aria-hidden="true"><img src="' + cardThumbUrl(entry) + '" alt="" loading="lazy" decoding="async" draggable="false" /></span>' +
      '<span class="imged-card-item-label">' + esc(cardDisplayLabel(entry)) + '</span>' +
      '<span class="imged-card-item-group">' + esc(entry.group) + '</span>' +
    '</button>').join('');
}

/** 选择器里的第一格:「上传自定义名片」。
 *  用 role=button 的 div 而不是 <button>:角上还要放一枚「移除」,
 *  原生按钮不能嵌套按钮(点哪个都算外层)。 */
function customCardTileHtml(): string {
  return '<div class="imged-card-item imged-card-custom" data-card-id="' + CUSTOM_CARD_ID + '" data-card-custom="1" role="button" tabindex="-1" aria-pressed="false" title="上传自定义名片" aria-label="上传自定义名片">' +
    '<span class="imged-card-thumb" aria-hidden="true">' +
      '<span class="imged-card-custom-add">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="M12 5v14"/><path d="M5 12h14"/></svg>' +
      '</span>' +
      '<img class="imged-card-custom-img" alt="" draggable="false" hidden />' +
    '</span>' +
    '<span class="imged-card-item-label">自定义</span>' +
    '<span class="imged-card-item-group">上传图片</span>' +
    '<span class="imged-card-custom-acts" hidden>' +
      '<span class="imged-card-custom-act" data-card-custom-act="remove" role="button" tabindex="0" title="移除自定义名片" aria-label="移除自定义名片">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>' +
      '</span>' +
    '</span>' +
  '</div>';
}

/* ==================== 页面骨架 ==================== */

/**
 * 手机端布局:参照动画编辑器的「舞台 → 控制行 → 可拖拽底部面板(chips)」结构。
 *  · 顶栏(#imged-bar)在手机断点隐藏,撤销/导出搬到舞台下方控制行;
 *  · 面板顶部是可拖拽拉条 + 吸顶分区 chips(背景 / 名片 / 文字图层);
 *  · 拉条上拖展开、下拖收起,双击在手风琴最小档与半开之间切换;
 *  · 横屏(高度 ≤619px)面板停靠右侧,拉条隐藏,舞台与面板左右分栏;
 *  · 平板横屏(901–1280 宽、高度 ≥620)只是 image-page.css 里的一档 CSS 布局:面板继续停靠,
 *    不需要拉条 / chips,所以这里不参与判断;
 *  · 断点用 matchMedia,桌面布局零改动。
 */
/* 断点常量与拉条逻辑都在 src/mobile-sheet.ts(干员名片用的是同一份) */
const IMGED_MOBILE_MQ = MOBILE_SHEET_MQ;
const IMGED_DOCKED_MQ = MOBILE_DOCKED_MQ;

function setupMobileLayout(mount: HTMLElement): void {
  const row = mount.querySelector<HTMLElement>('.imged-mobile-row');
  const bar = mount.querySelector<HTMLElement>('.imged-bar');
  const actions = mount.querySelector<HTMLElement>('.imged-actions');
  const panel = mount.querySelector<HTMLElement>('.imged-panel');
  const chips = mount.querySelector<HTMLElement>('.imged-m-chips');
  const grip = mount.querySelector<HTMLElement>('.imged-m-grip');
  if (!row || !bar || !actions || !panel || !chips || !grip) return;
  const mq = window.matchMedia(IMGED_MOBILE_MQ);
  const dockedMq = window.matchMedia(IMGED_DOCKED_MQ);

  /* 触屏把四角手柄改大:12px 的圆点在手机上几乎点不中(渲染仍是同一套 SVG) */
  if (window.matchMedia('(pointer: coarse)').matches) {
    for (const c of mount.querySelectorAll<SVGCircleElement>('.imged-card-corner')) c.setAttribute('r', '9');
    mount.querySelector<SVGCircleElement>('.imged-card-rotate-handle')?.setAttribute('r', '12');
  }

  /* 可拖拽的底部编辑区(拉条 + 分区 chips):与干员名片共用 src/mobile-sheet.ts */
  const sheet = setupMobileSheet({
    panel,
    grip,
    chips,
    chipSelector: '[data-imged-jump]',
    chipKey: 'imgedJump',
    targetOf: (key) => mount.querySelector<HTMLElement>('[data-imged-sec="' + key + '"]'),
    onJump: () => {
      /* 场景段被折叠时先展开,再量目标位置 —— 否则量到的是 display:none 的 0 rect */
      const scene = mount.querySelector<HTMLElement>('.imged-scene');
      if (scene && scene.classList.contains('is-collapsed')) {
        scene.classList.remove('is-collapsed');
        mount.querySelector('.imged-scene-head')?.setAttribute('aria-expanded', 'true');
      }
    },
    onResize: () => updateViewTransform(),
  });

  const apply = (): void => {
    const mobile = mq.matches;
    const docked = dockedMq.matches;
    row.hidden = !mobile;
    if (mobile && actions.parentElement !== row) row.appendChild(actions);
    if (!mobile && actions.parentElement !== bar) bar.appendChild(actions);
    sheet.apply(mobile, docked);
    /* 跨断点缩放时,控制条跟着当前页签回到它该在的宿主(结算图 body / 干员名片宿主) */
    const opHost = mount.querySelector<HTMLElement>('.opcard-host');
    const bodyEl = mount.querySelector<HTMLElement>('.imged-body');
    const panelEl = mount.querySelector<HTMLElement>('.imged-panel');
    if (pageMode === 'card' && opHost) {
      if (mobile && row.parentElement !== opHost) opHost.insertBefore(row, opHost.firstChild);
      else if (!mobile && bodyEl && panelEl && row.parentElement !== bodyEl) bodyEl.insertBefore(row, panelEl);
    }
    /* 顶栏在手机隐藏:干员名片的操作条跟着搬进控制行(反之搬回顶栏槽) */
    const slot = mount.querySelector<HTMLElement>('[data-imged-actions-slot]');
    if (opcardMod && slot) opcardMod.setOpcardToolbarHost(mobile ? row : slot);
    requestAnimationFrame(() => updateViewTransform());
  };
  mq.addEventListener('change', apply);
  dockedMq.addEventListener('change', apply);
  apply();
}

/**
 * 场景段(背景 + 名片)折叠:面板高度不够时把它收成一条 34px 的表头,
 * 图层列表与属性区立刻拿回整段高度。收起后表头右侧显示「当前背景 · 当前名片」,
 * 不展开也知道自己在用什么。
 */
/* 窗口矮的时候(1366×768 这类)先给图层列表让路:场景自动收成一条表头,
 * 表头右侧写着「当前背景 · 当前名片」,点一下就能展开。
 * 面板高度一变(窗口缩放 / 换屏)就重新判一次;用户手动点过之后不再自动干预。
 * 两个阈值(700 收起 / 760 展开)用来避免在临界高度上来回跳。 */
let sceneUserSet = false;

function setSceneCollapsed(on: boolean, byUser: boolean): void {
  if (!els) return;
  els.scene.classList.toggle('is-collapsed', on);
  els.sceneHead.setAttribute('aria-expanded', on ? 'false' : 'true');
  if (byUser) sceneUserSet = true;
  if (on) syncSceneSummary();
}

function autoCollapseSceneForHeight(): void {
  if (!els || sceneUserSet) return;
  /* 单列 / 手机档整块面板本来就在滚,不需要替用户做决定 */
  if (isMobileUi() || !window.matchMedia('(min-width: 901px)').matches) return;
  const h = els.panel.clientHeight;
  if (!h) return;
  const collapsed = els.scene.classList.contains('is-collapsed');
  if (!collapsed && h < 700) setSceneCollapsed(true, false);
  else if (collapsed && h > 760) setSceneCollapsed(false, false);
}

function setupSceneSection(el: El): void {
  el.sceneHead.addEventListener('click', () => {
    setSceneCollapsed(!el.scene.classList.contains('is-collapsed'), true);
  });
  new ResizeObserver(() => autoCollapseSceneForHeight()).observe(el.panel);
  syncSceneSummary();
}

/** 折叠态表头右侧的读数:当前背景标签 + 当前名片名。 */
function syncSceneSummary(): void {
  if (!els) return;
  const bgTag = els.bgGrid.querySelector('.imged-bg-item.is-selected .imged-bg-tag');
  const bg = bgTag && bgTag.textContent ? bgTag.textContent : '默认';
  const card = selectedCardId ? (els.cardName.textContent || '名片') : '未选名片';
  els.sceneSum.textContent = bg + ' · ' + card;
}

export function initImagePage(): void {
  if (initialized) return;
  const mount = $('imgedMount');
  if (!mount) return;
  initialized = true;
  mount.innerHTML =
    '<div class="imged">' +
      '<header class="imged-bar">' +
        '<div class="imged-head">' +
          '<h1 class="imged-title" id="imgedTitle">图片编辑器</h1>' +
          '<p class="imged-meta" id="imgedMeta">内置结算图 · 改文字内容 / 颜色 / 透明度</p>' +
        '</div>' +
        /* 两种编辑对象:内置结算图 / 干员名片(card.psd)。切换只换主体,顶栏与外壳不动。 */
        '<div class="imged-modes" role="tablist" aria-label="图片编辑类型">' +
          '<button type="button" class="imged-mode is-active" role="tab" data-imged-mode="settlement" aria-selected="true">结算图</button>' +
          '<button type="button" class="imged-mode" role="tab" data-imged-mode="card" aria-selected="false">干员名片</button>' +
        '</div>' +
        /* 干员名片的工具条挂进这个槽:两个页签的动作按钮因此落在**同一行同一位置**
         * (结算图用自己的 .imged-actions,干员名片把自己的 .opcard-actions 追加进槽里)。 */
        '<div class="imged-actions-slot" data-imged-actions-slot hidden></div>' +
        '<div class="imged-actions">' +
          '<button type="button" class="imged-btn imged-btn-quiet" data-imged="reveal" hidden title="打开上一次导出的文件所在文件夹">' +
            '<svg class="imged-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m6 14 1.45-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.55 6a2 2 0 0 1-1.94 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.93a2 2 0 0 1 1.66.9l.82 1.2a2 2 0 0 0 1.66.9H18a2 2 0 0 1 2 2v2"/></svg>' +
            '<span>打开文件夹</span>' +
          '</button>' +
          '<span class="imged-actions-sep" aria-hidden="true"></span>' +
          '<button type="button" class="imged-btn imged-btn-quiet imged-reload" data-imged="reload-psd" title="重新读取 PSD(修改文件后点这里)" aria-label="重新载入 PSD">' +
            '<svg class="imged-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg>' +
            '<span class="imged-reload-text">重载 PSD</span>' +
          '</button>' +
          '<button type="button" class="imged-btn" data-imged="reset" disabled>撤销修改</button>' +
          '<button type="button" class="imged-btn imged-btn-primary" data-imged="export-png" disabled>' +
            '<span class="imged-btn-spinner" aria-hidden="true"></span>' +
            '<span class="imged-btn-text">导出 PNG</span>' +
          '</button>' +
        '</div>' +
      '</header>' +
      '<p class="sr-only imged-live" role="status" aria-live="polite" aria-atomic="true"></p>' +
      '<div class="imged-body">' +
        '<section class="imged-stage" aria-label="PSD 预览">' +
          '<div class="imged-canvas-wrap" hidden>' +
            '<div class="imged-scale">' +
              '<canvas class="imged-canvas" role="img" aria-label="PSD 合成预览"></canvas>' +
            '</div>' +
          '</div>' +
          '<div class="imged-sel-box" hidden aria-hidden="true"></div>' +
          '<svg class="imged-card-quad" hidden aria-hidden="true" focusable="false">' +
            '<polygon class="imged-card-quad-fill"></polygon>' +
            '<line class="imged-card-rotate-line"></line>' +
            '<circle class="imged-card-corner" data-card-corner="0" r="6"></circle>' +
            '<circle class="imged-card-corner" data-card-corner="1" r="6"></circle>' +
            '<circle class="imged-card-corner" data-card-corner="2" r="6"></circle>' +
            '<circle class="imged-card-corner" data-card-corner="3" r="6"></circle>' +
            '<circle class="imged-card-rotate-handle" data-card-corner="rotate" r="9"></circle>' +
          '</svg>' +
          '<div class="imged-zoom" hidden>' +
            '<button type="button" class="imged-zoom-btn" data-imged="zoom-out" title="缩小" aria-label="缩小">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 12h14"/></svg>' +
            '</button>' +
            '<span class="imged-zoom-value">100%</span>' +
            '<button type="button" class="imged-zoom-btn" data-imged="zoom-in" title="放大" aria-label="放大">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 5v14"/><path d="M5 12h14"/></svg>' +
            '</button>' +
            '<button type="button" class="imged-zoom-fit" data-imged="zoom-fit" title="适应窗口(双击预览也可复位)">适应</button>' +
          '</div>' +
          '<div class="imged-result" hidden role="region" aria-label="导出结果">' +
            '<span class="imged-result-icon" aria-hidden="true">' +
              '<svg class="imged-result-ok" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.4 2.6 2.6 4.6-5.2"/></svg>' +
              '<svg class="imged-result-error" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5"/><path d="M12 16.5h.01"/></svg>' +
            '</span>' +
            '<div class="imged-result-body">' +
              '<p class="imged-result-title"></p>' +
              '<p class="imged-result-name imged-mono"></p>' +
              '<p class="imged-result-note"></p>' +
            '</div>' +
            '<button type="button" class="imged-result-close" data-imged="result-close" title="关闭提示" aria-label="关闭导出提示">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>' +
            '</button>' +
            '<div class="imged-result-actions">' +
              '<button type="button" class="imged-btn imged-btn-primary imged-btn-sm" data-imged="reveal" hidden>打开文件夹</button>' +
              '<button type="button" class="imged-btn imged-btn-sm" data-imged="retry-export" hidden>再试一次</button>' +
            '</div>' +
          '</div>' +
          '<div class="imged-empty">' +
            '<span class="imged-empty-ico" aria-hidden="true">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" focusable="false"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15-4.5-4.5L7 20"/></svg>' +
            '</span>' +
            '<p class="imged-empty-title">内置示例还没载入</p>' +
            '<p class="imged-empty-desc">图片编辑器打开的是应用内置的结算图(撤离结算 / settlement.psd)。如果刚才没载入成功,可以点下面重试。</p>' +
            '<div class="imged-empty-actions">' +
              '<button type="button" class="imged-btn imged-btn-primary" data-imged="sample">重新载入示例</button>' +
            '</div>' +
          '</div>' +
          '<div class="imged-loading" hidden>' +
            '<span class="imged-spinner" aria-hidden="true"></span>' +
            '<span class="imged-loading-text">正在读取 PSD…</span>' +
            '<span class="imged-progress"><span class="imged-progress-fill"></span></span>' +
          '</div>' +
          '<p class="imged-status" role="status" aria-live="polite" hidden></p>' +
        '</section>' +
        /* 手机专用:把顶栏操作搬到舞台下方的控制条里(与移动端动画编辑器的播放/导出控制行同构) */
        /* 手机专用:控制条。左侧是「当前在编辑哪一类图片」的选择器(仿动画编辑器的动画触发器:
         * 触发器显示当前项、点开选),右侧是操作按钮(由 setupMobileLayout 搬进来)。 */
        '<div class="imged-mobile-row" hidden>' +
          '<button type="button" class="imged-m-target" data-imged="open-target" aria-haspopup="dialog" title="选择要编辑的图片类型">' +
            '<span class="imged-m-target-name">结算图</span>' +
            '<svg class="imged-m-target-caret" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m6 9 6 6 6-6"/></svg>' +
          '</button>' +
        '</div>' +
        '<aside class="imged-panel" aria-label="背景、名片与文字图层" hidden>' +
          /* 桌面:面板左边缘的宽度把手(拖宽 / 双击复位)。窄屏由 CSS 隐藏。 */
          '<div class="imged-resizer" role="separator" aria-orientation="vertical" aria-label="拖动调整编辑栏宽度(双击复位)" title="拖动调整宽度 · 双击复位" tabindex="0"></div>' +
          /* 手机专用:可拖拽的编辑区拉条 + 吸顶分区 chips */
          '<div class="imged-m-grip" role="separator" aria-orientation="horizontal" aria-label="拖动调整编辑区,双击展开或收起" tabindex="0" hidden><span></span></div>' +
          /* 手机专用:吸顶分区 chips,对应下面的背景 / 名片 / 文字图层三段 */
          '<div class="imged-m-chips" hidden aria-label="编辑分区">' +
            '<button type="button" class="imged-m-chip" data-imged-jump="bg" aria-current="true">背景</button>' +
            '<button type="button" class="imged-m-chip" data-imged-jump="card">名片</button>' +
            '<button type="button" class="imged-m-chip" data-imged-jump="layers">文字图层</button>' +
          '</div>' +
          /* 场景 = 背景 + 名片:两块都是「换整张图」的动作,合成一段并做成可折叠。
           * 折叠后这段只占 34px,图层列表与属性区吃掉整段高度(以前它俩挤在一起,
           * 1366×768 上图层列表只剩 8px)。 */
          '<section class="imged-scene" data-imged-scene>' +
            '<button type="button" class="imged-scene-head" data-imged="toggle-scene" aria-expanded="true" aria-controls="imgedSceneBody">' +
              '<span>场景</span>' +
              '<span class="imged-scene-sum" data-imged-scene-sum></span>' +
              '<svg class="imged-scene-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m6 9 6 6 6-6"/></svg>' +
            '</button>' +
            '<div class="imged-scene-body" id="imgedSceneBody">' +
          '<div class="imged-bg" data-imged-sec="bg">' +
            '<div class="imged-bg-head"><span>背景</span><span class="imged-bg-note">DFAsset · settlement</span></div>' +
            '<div class="imged-bg-grid" role="group" aria-label="背景图片">' +
              BACKGROUNDS.map((bg, i) =>
                '<button type="button" class="imged-bg-item' + (i === 0 ? ' is-selected' : '') + '" data-bg="' + i + '" title="' + bg.file + '" aria-label="背景:' + bg.file + '" aria-pressed="' + (i === 0 ? 'true' : 'false') + '">' +
                  '<img src="' + bg.url + '" alt="" draggable="false" />' +
                  '<span class="imged-bg-tag">' + bg.label + '</span>' +
                '</button>').join('') +
              /* 自定义背景:空态是虚线加号格;传完变成缩略图,角上出现「换 / 移除」。
               * 用 role=button 的 div 而不是 <button>:里面还要放两个可点的小按钮,
               * 原生按钮不能嵌套按钮(点哪个都算外层的)。 */
              '<div class="imged-bg-item imged-bg-custom" data-bg-custom="1" role="button" tabindex="0" title="上传自定义结算背景" aria-label="上传自定义图片作为结算背景" aria-pressed="false">' +
                '<span class="imged-bg-custom-empty" aria-hidden="true">' +
                  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="M12 5v14"/><path d="M5 12h14"/></svg>' +
                  '<b>上传</b>' +
                '</span>' +
                '<canvas class="imged-bg-custom-thumb" width="1" height="1" hidden aria-hidden="true"></canvas>' +
                '<span class="imged-bg-tag">自定义</span>' +
                '<span class="imged-bg-custom-acts" hidden>' +
                  /* 图形比 10px 的汉字好认:换 = 循环箭头,移除 = 叉 */
                  '<span class="imged-bg-act" data-bg-custom-act="replace" role="button" tabindex="0" title="换一张图片" aria-label="换一张自定义图片">' +
                    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg>' +
                  '</span>' +
                  '<span class="imged-bg-act" data-bg-custom-act="clear" role="button" tabindex="0" title="移除自定义图片" aria-label="移除自定义图片">' +
                    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>' +
                  '</span>' +
                '</span>' +
              '</div>' +
            '</div>' +
            /* 这里原有一行/两行说明文字:它占了本该属于图层列表的高度,而信息量等于零。
             * 现在的说法挂在「自定义」格的 title 上,看得见格子就看得见说明。 */
            /* 隐藏的原生文件选择器。选中后由 change 事件接管,处理完清空 value,
             * 这样"再选同一张图"仍然会触发 change。 */
            '<input type="file" class="imged-bg-file" accept="image/*" tabindex="-1" aria-hidden="true" hidden />' +
          '</div>' +
          '<div class="imged-card" data-imged-sec="card">' +
            '<div class="imged-card-head"><span>名片</span><span class="imged-bg-note">DFAsset</span>' +
              '<div class="imged-card-modes" role="group" aria-label="名片缩放方式" hidden>' +
                '<button type="button" class="imged-card-mode" data-card-mode="proportional" aria-pressed="false">等比</button>' +
                '<button type="button" class="imged-card-mode" data-card-mode="free" aria-pressed="false">自由</button>' +
                '<button type="button" class="imged-card-mode is-active" data-card-mode="perspective" aria-pressed="true">透视</button>' +
              '</div>' +
              '<button type="button" class="imged-card-reset" data-imged="reset-card-quad" hidden title="回到默认四角" aria-label="复位名片四角">' +
                '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg>' +
              '</button>' +
              '<button type="button" class="imged-card-clear" data-imged="clear-card" hidden>' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg>' +
              '<span>恢复默认</span>' +
            '</button></div>' +
            '<button type="button" class="imged-card-current" data-imged="pick-card" aria-label="选择名片">' +
              '<span class="imged-card-thumb" aria-hidden="true">' + CARD_PLACEHOLDER + '</span>' +
              '<span class="imged-card-main"><span class="imged-card-name">选择名片</span><span class="imged-card-source">从 ' + CARD_COUNTS.business + ' 张名片 / ' + CARD_COUNTS.skin + ' 张皮肤中选择</span><span class="imged-card-meta"></span></span>' +
              '<span class="imged-card-go">选择</span>' +
            '</button>' +
          '</div>' +
            '</div>' +
          '</section>' +
          /* 图层区:面板里唯一「必须一直能看见、能滚」的一段,给它一条硬底线 */
          '<div class="imged-layers-zone">' +
          '<div class="imged-panel-head" data-imged-sec="layers"><span>文字图层</span><span class="imged-head-tail"><span class="imged-dirty-count" hidden></span><span class="imged-count">0</span></span></div>' +
          '<ul class="imged-layers"></ul>' +
          '</div>' +
          '<div class="imged-inspector" hidden>' +
            '<div class="imged-inspector-head">' +
            '<span class="imged-sel-info"><span class="imged-sel-name">—</span><span class="imged-sel-meta"></span></span>' +
            '<button type="button" class="imged-btn imged-btn-sm" data-imged="restore">恢复原样</button>' +
          '</div>' +
            '<label class="imged-field"><span class="imged-label">文字内容</span><textarea class="imged-text" rows="2" spellcheck="false"></textarea></label>' +
            /* 颜色与透明度各占整行:320-400 宽的面板里再分两列,十六进制框只剩 ~90px,读不全 */
            '<div class="imged-field"><span class="imged-label">颜色</span><span class="imged-color-row"><input type="color" class="imged-color" /><input type="text" class="imged-hex imged-mono" maxlength="7" spellcheck="false" aria-label="颜色十六进制值" /></span></div>' +
            '<label class="imged-field"><span class="imged-label">透明度 <b class="imged-pct">100%</b></span><input type="range" class="imged-range" min="0" max="100" step="1" /></label>' +
          '</div>' +
          '<p class="imged-hint" title="只改颜色会保留原始字形边缘;改内容时按图层字体重排">点文字选中 · 拖动平移 · 滚轮缩放 · 双击复位</p>' +
        '</aside>' +
      '</div>' +
      /* 干员名片编辑器挂在这里:首次切过去才动态 import(src/opcard-page.ts) */
      '<div class="opcard-host" hidden></div>' +
      '<dialog class="imged-picker" id="imgedPicker" aria-labelledby="imgedPickerTitle">' +
        '<div class="imged-picker-head">' +
          '<div class="imged-picker-title-wrap">' +
            '<h2 class="imged-picker-title" id="imgedPickerTitle">选择名片</h2>' +
            '<p class="imged-picker-sub">' + CARD_COUNTS.business + ' 张名片 · ' + CARD_COUNTS.skin + ' 张皮肤 · 素材来自 DFAsset</p>' +
          '</div>' +
          '<button type="button" class="imged-picker-close" data-imged="close-card-picker" title="关闭(Esc)" aria-label="关闭名片选择器">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>' +
          '</button>' +
        '</div>' +
        /* 显著入口:这里选的是"画在结算图上的名片",要改名片的背景 / 徽章 / 称号得去另一个编辑器 */
        '<button type="button" class="imged-picker-cta" data-imged="goto-card-editor">' +
          '<span class="imged-picker-cta-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15-4.5-4.5L7 20"/></svg></span>' +
          '<span class="imged-picker-cta-main"><b>要改名片本身的背景、徽章、称号?</b><span>去「干员名片」编辑器里改</span></span>' +
          '<span class="imged-picker-cta-go">去编辑 →</span>' +
        '</button>' +
        '<div class="imged-picker-tools">' +
          '<div class="imged-picker-search">' +
            '<svg class="imged-picker-search-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>' +
            '<input type="search" id="imgedCardSearch" class="imged-picker-input" placeholder="搜索角色 / 分组 / 文件名" autocomplete="off" spellcheck="false" aria-label="搜索名片" />' +
            '<button type="button" class="imged-picker-clear" data-imged="clear-card-search" title="清空搜索" aria-label="清空搜索" hidden>' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>' +
            '</button>' +
          '</div>' +
          '<div class="imged-picker-tabs" role="group" aria-label="名片分类">' +
            '<button type="button" class="imged-picker-tab is-active" data-card-tab="all" aria-pressed="true">全部 <b>' + CARD_COUNTS.all + '</b></button>' +
            '<button type="button" class="imged-picker-tab" data-card-tab="business" aria-pressed="false">名片 <b>' + CARD_COUNTS.business + '</b></button>' +
            '<button type="button" class="imged-picker-tab" data-card-tab="skin" aria-pressed="false">皮肤 <b>' + CARD_COUNTS.skin + '</b></button>' +
          '</div>' +
          '<span class="imged-picker-count" aria-live="polite">显示 ' + CARD_COUNTS.all + ' / ' + CARD_COUNTS.all + '</span>' +
        '</div>' +
        /* 隐藏的原生文件选择器:桌面对话框 / 安卓系统相册都走它 */
        '<input type="file" class="imged-card-file" accept="image/*" tabindex="-1" aria-hidden="true" hidden />' +
        '<div class="imged-picker-body">' +
          '<div class="imged-picker-grid" id="imgedCardGrid" role="group" aria-label="名片列表">' + customCardTileHtml() + cardPickerItemsHtml() + '</div>' +
          '<p class="imged-picker-empty" hidden>没有匹配的名片。试试换个关键词,或切回「全部」。</p>' +
        '</div>' +
      '</dialog>' +
      /* 手机端「选择图片编辑」弹窗:仿动画编辑器的动画画廊 —— 一张卡片讲清"这里能改什么" */
      '<dialog class="imged-target-dialog" id="imgedTargetDialog" aria-labelledby="imgedTargetTitle">' +
        '<div class="imged-target-head">' +
          '<div>' +
            '<h2 class="imged-target-title" id="imgedTargetTitle">选择图片编辑</h2>' +
            '<p class="imged-target-sub">选哪一类图片,顶部入口会跟着变</p>' +
          '</div>' +
          '<button type="button" class="imged-picker-close" data-imged="close-target" title="关闭(Esc)" aria-label="关闭图片编辑选择">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>' +
          '</button>' +
        '</div>' +
        '<div class="imged-target-list">' +
          '<button type="button" class="imged-target-opt is-current" data-imged-target="settlement" aria-pressed="true">' +
            '<span class="imged-target-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15-4.5-4.5L7 20"/></svg></span>' +
            '<span class="imged-target-main"><b>结算图</b><span>改结算图的文字、背景,以及画在手机上的名片</span></span>' +
            '<span class="imged-target-go">当前</span>' +
          '</button>' +
          '<button type="button" class="imged-target-opt" data-imged-target="card" aria-pressed="false">' +
            '<span class="imged-target-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false"><rect x="5" y="2.5" width="14" height="19" rx="2"/><circle cx="12" cy="8.5" r="2.5"/><path d="M7.5 17.5c1-2 2.6-3 4.5-3s3.5 1 4.5 3"/></svg></span>' +
            '<span class="imged-target-main"><b>干员名片</b><span>改名片的背景、徽章、称号、文案状态与文字</span></span>' +
            '<span class="imged-target-go">去编辑</span>' +
          '</button>' +
        '</div>' +
      '</dialog>' +
    '</div>';

  const q = <T extends Element>(sel: string): T => {
    const el = mount.querySelector(sel);
    if (!el) throw new Error('图片编辑器缺少节点:' + sel);
    return el as T;
  };
  els = {
    mount,
    body: q('.imged-body'),
    actionsSlot: q('[data-imged-actions-slot]'),
    modes: q('.imged-modes'),
    modeButtons: [...mount.querySelectorAll<HTMLButtonElement>('[data-imged-mode]')],
    mobileRow: q('.imged-mobile-row'),
    targetName: q('.imged-m-target-name'),
    targetDialog: q<HTMLDialogElement>('.imged-target-dialog'),
    targetOpts: [...mount.querySelectorAll<HTMLElement>('.imged-target-opt')],
    opcardHost: q('.opcard-host'),
    barMeta: q('#imgedMeta'),
    stage: q('.imged-stage'),
    canvasWrap: q('.imged-canvas-wrap'),
    scaleLayer: q('.imged-scale'),
    canvas: q<HTMLCanvasElement>('.imged-canvas'),
    selBox: q('.imged-sel-box'),
    zoom: q('.imged-zoom'),
    zoomValue: q('.imged-zoom-value'),
    empty: q('.imged-empty'),
    loading: q('.imged-loading'),
    loadingText: q('.imged-loading-text'),
    progressBar: q('.imged-progress'),
    progressFill: q('.imged-progress-fill'),
    status: q('.imged-status'),
    panel: q('.imged-panel'),
    resizer: q('.imged-resizer'),
    scene: q('.imged-scene'),
    sceneHead: q('.imged-scene-head'),
    sceneSum: q('.imged-scene-sum'),
    bgGrid: q('.imged-bg-grid'),
    list: q('.imged-layers'),
    count: q('.imged-count'),
    dirtyCount: q('.imged-dirty-count'),
    inspector: q('.imged-inspector'),
    selName: q('.imged-sel-name'),
    selMeta: q('.imged-sel-meta'),
    textarea: q<HTMLTextAreaElement>('.imged-text'),
    color: q<HTMLInputElement>('.imged-color'),
    hex: q<HTMLInputElement>('.imged-hex'),
    opacity: q<HTMLInputElement>('.imged-range'),
    opacityPct: q('.imged-pct'),
    cardModes: q('.imged-card-modes'),
    cardModeButtons: [...mount.querySelectorAll<HTMLButtonElement>('[data-card-mode]')],
    cardNote: q('.imged-card-head .imged-bg-note'),
    cardQuad: q<SVGSVGElement>('.imged-card-quad'),
    cardQuadFill: q<SVGPolygonElement>('.imged-card-quad-fill'),
    cardQuadLine: q<SVGLineElement>('.imged-card-rotate-line'),
    cardQuadCorners: [...mount.querySelectorAll<SVGCircleElement>('.imged-card-corner')],
    cardRotateHandle: q<SVGCircleElement>('.imged-card-rotate-handle'),
    cardResetRect: q<HTMLButtonElement>('[data-imged="reset-card-quad"]'),
    cardCurrent: q<HTMLButtonElement>('[data-imged="pick-card"]'),
    cardThumb: q('.imged-card-current .imged-card-thumb'),
    cardName: q('.imged-card-name'),
    cardSource: q('.imged-card-source'),
    cardMeta: q('.imged-card-meta'),
    cardGo: q('.imged-card-go'),
    cardClear: q<HTMLButtonElement>('[data-imged="clear-card"]'),
    picker: q<HTMLDialogElement>('.imged-picker'),
    pickerGrid: q('.imged-picker-grid'),
    pickerSearch: q<HTMLInputElement>('#imgedCardSearch'),
    pickerClear: q<HTMLButtonElement>('[data-imged="clear-card-search"]'),
    pickerCount: q('.imged-picker-count'),
    pickerEmpty: q('.imged-picker-empty'),
    pickerTabs: q('.imged-picker-tabs'),
    btnReset: q<HTMLButtonElement>('[data-imged="reset"]'),
    btnPng: q<HTMLButtonElement>('[data-imged="export-png"]'),
    btnPngText: q<HTMLElement>('.imged-btn-text'),
    btnReveal: q<HTMLButtonElement>('.imged-actions [data-imged="reveal"]'),
    btnRestore: q<HTMLButtonElement>('[data-imged="restore"]'),
    result: q('.imged-result'),
    live: q('.imged-live'),
    resultTitle: q('.imged-result-title'),
    resultName: q('.imged-result-name'),
    resultNote: q('.imged-result-note'),
    resultReveal: q<HTMLButtonElement>('.imged-result [data-imged="reveal"]'),
    resultRetry: q<HTMLButtonElement>('.imged-result [data-imged="retry-export"]'),
    resultClose: q<HTMLButtonElement>('.imged-result-close'),
    bgCustom: q('.imged-bg-custom'),
    bgCustomThumb: q<HTMLCanvasElement>('.imged-bg-custom-thumb'),
    bgCustomActs: q('.imged-bg-custom-acts'),
    bgFile: q<HTMLInputElement>('.imged-bg-file'),
    cardCustomTile: q('.imged-card-custom'),
    cardCustomImg: q<HTMLImageElement>('.imged-card-custom-img'),
    cardCustomActs: q('.imged-card-custom-acts'),
    cardFile: q<HTMLInputElement>('.imged-card-file'),
  };

  /* 触屏滑杆防误触(与 main.ts 装的是同一个;这里补一次,页面单独挂载时也成立) */
  installRangeTouchGuard();
  bindEvents(els);
  setupMobileLayout(mount);
  setupSceneSection(els);
  /* 右栏宽度:与干员名片共用同一个值(见 panel-resizer);桌面拖左边缘改宽、双击复位 */
  applyPanelWidth(initialPanelWidth());
  installPanelResizer(els.resizer, () => updateViewTransform());
  updateCardSection();
  updateCardPickerSelection();
  applyCardFilter();
  new ResizeObserver(() => { if (doc) applyFit(); }).observe(els.stage);
  /* 这个页面的第一个（也是唯一的）用户任务就是改这张结算图:进来直接载入,
   * 不让用户先对着空状态再找按钮。失败会停在空状态并写明原因。 */
  void loadSample();
}

/** 干员名片的操作条该挂在哪:桌面 → 顶栏右侧的槽;手机(控制条布局)→ 控制行本身。
 * 判据与 setupMobileLayout 用同一条媒体查询 —— 窄的桌面窗口也算控制条布局。 */
function mobileToolbarHost(): HTMLElement {
  if (!els) return document.body;
  return window.matchMedia(IMGED_MOBILE_MQ).matches ? els.mobileRow : els.actionsSlot;
}

/** 手机端「选择图片编辑」弹窗 */
function openTargetDialog(): void {
  if (!els || els.targetDialog.open) return;
  els.targetDialog.showModal();
}

function closeTargetDialog(): void {
  if (els && els.targetDialog.open) els.targetDialog.close();
}

/** 在"结算图"和"干员名片"之间切换:只换主体,顶栏与外侧壳不动。
 * 干员名片整块(界面 + ag-psd 解析)都是动态 import 的,不进动画编辑器与结算图的首屏。 */
async function switchMode(next: PageMode): Promise<void> {
  if (!els || pageMode === next) return;
  pageMode = next;
  const card = next === 'card';
  for (const btn of els.modeButtons) {
    const on = btn.dataset.imgedMode === next;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  /* 手机控制条上的触发器与选择弹窗里的两张卡片跟着变 */
  if (els.targetName) els.targetName.textContent = card ? '干员名片' : '结算图';
  for (const opt of els.targetOpts) {
    const on = opt.dataset.imgedTarget === next;
    opt.classList.toggle('is-current', on);
    opt.setAttribute('aria-pressed', on ? 'true' : 'false');
    const go = opt.querySelector('.imged-target-go');
    if (go) go.textContent = on ? '当前' : '去编辑';
  }
  els.body.hidden = card;
  /* 手机端控制条是结算图 .imged-body 的子节点 —— 切到干员名片时 body 整体隐藏,
   * 控制条要跟着搬进干员名片的宿主,否则「选择图片编辑」和干员名片的操作按钮一起消失。 */
  if (!card && window.matchMedia(IMGED_MOBILE_MQ).matches && els.mobileRow.parentElement !== els.body) {
    els.body.insertBefore(els.mobileRow, els.panel);
  }
  /* 结算图的动作组只有结算图用;干员名片的按钮挂进 actionsSlot,位置与它完全重合 */
  for (const group of els.mount.querySelectorAll<HTMLElement>('.imged-actions')) group.hidden = card;
  els.actionsSlot.hidden = !card;
  els.opcardHost.hidden = !card;
  if (card) {
    els.barMeta.textContent = '正在载入干员名片…';
    if (!opcardMod) {
      try {
        opcardMod = await import('./opcard-page');
      } catch (err) {
        setStatus('干员名片模块载入失败:' + errText(err), 'error');
        els.barMeta.textContent = '干员名片模块载入失败';
        return;
      }
    }
    opcardMod.initOpcardEditor(els.opcardHost, {
      setMeta: (text: string) => { if (els) els.barMeta.textContent = text; },
      /* 桌面:顶栏右侧的槽。手机:控制条 —— 顶栏在手机端是隐藏的,挂槽里就永远点不到 */
      toolbarHost: mobileToolbarHost(),
    });
    opcardMod.setOpcardToolbarHost(mobileToolbarHost());
    /* 必须放在 initOpcardEditor 之后:首次初始化会重写 opcardHost.innerHTML,先把控制条搬进去会被冲掉 */
    if (window.matchMedia(IMGED_MOBILE_MQ).matches && els.mobileRow.parentElement !== els.opcardHost) {
      els.opcardHost.insertBefore(els.mobileRow, els.opcardHost.firstChild);
    }
    opcardMod.refreshOpcardLayout();
    return;
  }
  /* 切回结算图:干员名片的操作条搬回顶栏槽(手机端控制行里只留结算图自己那组按钮) */
  if (opcardMod) opcardMod.setOpcardToolbarHost(els.actionsSlot);
  /* 切回结算图:舞台刚从 display:none 回来,尺寸要重算一次 */
  requestAnimationFrame(() => {
    applyFit();
    updateViewTransform();
  });
  if (doc) eSetMeta();
}

function bindEvents(e: El): void {
  e.mount.addEventListener('click', (ev) => {
    /* 顶部的编辑对象切换先判:它不在 .imged-body 里,与下面的编辑动作无关 */
    /* 手机「选择图片编辑」弹窗里的两张卡片(独立属性:别把自己算进顶栏的两个 mode tab) */
    const targetOpt = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-imged-target]');
    if (targetOpt) {
      if (e.targetDialog.open) e.targetDialog.close();
      void switchMode(targetOpt.dataset.imgedTarget === 'card' ? 'card' : 'settlement');
      return;
    }
    const modeBtn = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-imged-mode]');
    if (modeBtn) {
      if (e.targetDialog.open) e.targetDialog.close();
      void switchMode(modeBtn.dataset.imgedMode === 'card' ? 'card' : 'settlement');
      return;
    }
    /* 自定义背景格上的两个小操作先判:它们在大格子里,挨着写才不会落到"选中"分支 */
    const customAct = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-bg-custom-act]');
    if (customAct) {
      ev.preventDefault();
      ev.stopPropagation();
      if (customAct.dataset.bgCustomAct === 'clear') clearCustomBg();
      else openCustomBgPicker();
      return;
    }
    const customTile = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-bg-custom]');
    if (customTile) {
      /* 没图 → 选图;有图没选中 → 选中;已选中 → 换一张(和"点上传格就传图"同一直觉) */
      if (!customBg || bgIndex === CUSTOM_BG_INDEX) openCustomBgPicker();
      else void selectBackground(CUSTOM_BG_INDEX);
      return;
    }
    const bgBtn = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-bg]');
    if (bgBtn) { void selectBackground(Number(bgBtn.dataset.bg)); return; }
    const btn = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-imged]');
    if (!btn) return;
    const act = btn.dataset.imged;
    if (act === 'sample' || act === 'reload-psd') reloadPsd();
    else if (act === 'reset') resetAll();
    else if (act === 'restore') restoreSelected();
    else if (act === 'export-png') void exportImage();
    else if (act === 'reveal') void revealSaved();
    else if (act === 'retry-export') void exportImage();
    else if (act === 'result-close') hideResult();
    else if (act === 'zoom-in') zoomBy(1.25);
    else if (act === 'zoom-out') zoomBy(1 / 1.25);
    else if (act === 'zoom-fit') resetView();
    else if (act === 'pick-card') openCardPicker();
    else if (act === 'open-target') openTargetDialog();
    else if (act === 'close-target') closeTargetDialog();
    else if (act === 'goto-card-editor') { closeCardPicker(); closeTargetDialog(); void switchMode('card'); }
    else if (act === 'clear-card') clearCard();
    else if (act === 'reset-card-quad') resetCardQuad();
    else if (act === 'close-card-picker') closeCardPicker();
    else if (act === 'clear-card-search') {
      e.pickerSearch.value = '';
      applyCardFilter();
      e.pickerSearch.focus();
    }
  });

  e.list.addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.imged-layer');
    if (!btn) return;
    const uid = btn.dataset.uid || '';
    if (uid) selectLayer(uid);
  });

  e.textarea.addEventListener('input', () => {
    const st = currentState();
    if (!st) return;
    st.text = e.textarea.value;
    markDirty(selectedUid);
    syncLayerRow(selectedUid);
    refreshDirtyUi();
    requestRender();
  });

  e.color.addEventListener('input', () => {
    const st = currentState();
    if (!st) return;
    st.color = e.color.value;
    markDirty(selectedUid);
    e.hex.value = e.color.value.toUpperCase();
    syncLayerRow(selectedUid);
    refreshDirtyUi();
    requestRender();
  });

  e.hex.addEventListener('change', () => {
    const st = currentState();
    if (!st) return;
    const v = normalizeHex(e.hex.value);
    if (!v) { e.hex.value = st.color.toUpperCase(); return; }
    st.color = v;
    markDirty(selectedUid);
    e.color.value = v;
    e.hex.value = v.toUpperCase();
    syncLayerRow(selectedUid);
    refreshDirtyUi();
    requestRender();
  });

  e.opacity.addEventListener('input', () => {
    const st = currentState();
    if (!st) return;
    const v = Math.max(0, Math.min(100, Number(e.opacity.value))) / 100;
    st.opacity = v;
    markDirty(selectedUid);
    e.opacityPct.textContent = Math.round(v * 100) + '%';
    syncRangeFill(e.opacity);
    const tl = doc && doc.textLayers.find((l) => l.uid === selectedUid);
    if (tl) syncSelMeta(tl, Math.round(v * 100));
    syncLayerRow(selectedUid);
    refreshDirtyUi();
    requestRender();
  });

  /* ---------- 自定义背景 / 自定义名片:文件选择 / 键盘 / 桌面拖放 ---------- */
  e.bgFile.addEventListener('change', () => {
    void useCustomBgFile(e.bgFile.files && e.bgFile.files[0]);
  });
  e.cardFile.addEventListener('change', () => {
    void useCustomCardFile(e.cardFile.files && e.cardFile.files[0]);
  });
  /* 自定义格与它上面的两个小操作都是 div(原生按钮不能嵌套),键盘要自己补一次 click */
  e.mount.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const t = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-bg-custom],[data-bg-custom-act]');
    if (!t) return;
    ev.preventDefault();
    t.click();
  });
  /* 拖放只在桌面挂:手机端没有拖放这回事,拖拽时把 drag 事件挂上去反而会干扰滚动。
   * 另外全文档拦掉 Files 的 dragover —— 否则在 Electron 里把图片丢歪一点,
   * 整个页面会被导航到 file:// 而白屏。 */
  const dropZone = e.mount.querySelector<HTMLElement>('.imged-bg');
  if (!isMobileUi()) {
    document.addEventListener('dragover', (ev) => {
      if (ev.dataTransfer && Array.prototype.indexOf.call(ev.dataTransfer.types, 'Files') >= 0) ev.preventDefault();
    });
    if (dropZone) {
      const hasFiles = (ev: DragEvent): boolean =>
        !!ev.dataTransfer && Array.prototype.indexOf.call(ev.dataTransfer.types, 'Files') >= 0;
      dropZone.addEventListener('dragover', (ev) => {
        if (!hasFiles(ev)) return;
        ev.preventDefault();
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
        dropZone.classList.add('is-drop');
      });
      dropZone.addEventListener('dragleave', (ev) => {
        if (ev.target === dropZone) dropZone.classList.remove('is-drop');
      });
      dropZone.addEventListener('drop', (ev) => {
        if (!hasFiles(ev)) return;
        ev.preventDefault();
        dropZone.classList.remove('is-drop');
        const file = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
        void useCustomBgFile(file);
      });
    }
    /* 名片选择器也接拖放:拖到网格上就是"传这张当名片" */
    const cardGrid = e.pickerGrid;
    const cardHasFiles = (ev: DragEvent): boolean =>
      !!ev.dataTransfer && Array.prototype.indexOf.call(ev.dataTransfer.types, 'Files') >= 0;
    cardGrid.addEventListener('dragover', (ev) => {
      if (!cardHasFiles(ev)) return;
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
      cardGrid.classList.add('is-drop');
    });
    cardGrid.addEventListener('dragleave', (ev) => {
      if (ev.target === cardGrid) cardGrid.classList.remove('is-drop');
    });
    cardGrid.addEventListener('drop', (ev) => {
      if (!cardHasFiles(ev)) return;
      ev.preventDefault();
      cardGrid.classList.remove('is-drop');
      const file = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
      void useCustomCardFile(file);
    });
  }

  /* ---------- 画布:滚轮缩放 / 拖动平移 / 双击复位(与动画编辑器同一套公式)---------- */
  /* 浮在舞台上、需要自己收事件的控件;用 closest 判断,图标里的 svg 路径也算命中。
   * 原生控件同样放行,避免以后新加按钮时再犯同一个错。 */
  const STAGE_UI = [
    '.imged-zoom', '.imged-card-quad', '.imged-result', '.imged-status',
    '.imged-loading', '.imged-empty', '.imged-sel-box',
    'button', 'a[href]', 'input', 'select', 'textarea', 'label',
    '[role="button"]', '[data-imged]',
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
    /* 补偿:让鼠标指向的那个点在缩放前后留在原地(以舞台中心为原点) */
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
    /* 舞台上的浮层控件不参与拖画布。必须在这里就放行:一旦走到底下的
     * preventDefault + setPointerCapture,pointerup 会被舞台抢走,里面的按钮
     * 永远收不到 click(导出结果卡、缩放条、空状态都踩过这个坑)。 */
    if (isStageUi(ev.target)) return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    ev.preventDefault();
    stagePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    e.stage.setPointerCapture(ev.pointerId);
    if (stagePointers.size === 2) {
      pinchStart();
      return;
    }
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
      /* 让捏合起点下的那个文档点跟住当前中点: p1 = d1 - z·d0 + z·p0 */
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
      /* 还剩一根手指时不接着平移,避免捏合结束瞬间跳一下 */
      panning = false;
      e.stage.classList.remove('is-panning');
      return;
    }
    if (!panning) return;
    panning = false;
    e.stage.classList.remove('is-panning');
    /* 没有位移 = 点选:直接在画面上点文字就选中那层,不必回右栏列表里一行行找。
     * 位移阈值 4px,和「按住画布想微调」的手抖区分开。 */
    if (ev && Math.hypot(ev.clientX - panStartX, ev.clientY - panStartY) < 4) {
      pickLayerAt(ev.clientX, ev.clientY);
    }
  };
  e.stage.addEventListener('pointerup', endPan);
  e.stage.addEventListener('pointercancel', endPan);
  e.stage.addEventListener('dblclick', (ev) => {
    if (!doc) return;
    if (isStageUi(ev.target)) return;
    resetView();
  });

  /* ---------- 名片:四角透视 / 整体平移 / 旋转 ---------- */
  e.cardModes.addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-card-mode]');
    const mode = btn?.dataset.cardMode;
    if (mode === 'proportional' || mode === 'free' || mode === 'perspective') setCardMode(mode);
  });
  e.cardQuad.addEventListener('pointerdown', beginCardDrag);
  e.cardQuad.addEventListener('pointermove', moveCardDrag);
  e.cardQuad.addEventListener('pointerup', endCardDrag);
  e.cardQuad.addEventListener('pointercancel', endCardDrag);

  /* ---------- 名片选择器 ---------- */
  e.pickerSearch.addEventListener('input', () => applyCardFilter());
  e.pickerTabs.addEventListener('click', (ev) => {
    const tab = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-card-tab]');
    const v = tab?.dataset.cardTab;
    if (v !== 'all' && v !== 'business' && v !== 'skin') return;
    cardTab = v;
    applyCardFilter();
  });
  e.pickerGrid.addEventListener('click', (ev) => {
    /* 「移除」小圆片在自定义格里,先于选卡判定 */
    const act = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-card-custom-act]');
    if (act) {
      ev.preventDefault();
      ev.stopPropagation();
      removeCustomCard();
      return;
    }
    const item = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.imged-card-item');
    const id = item?.dataset.cardId;
    if (id) void chooseCard(id);
  });
  /* 自定义格是 div(原生按钮不能嵌套),键盘要自己补一次 click */
  e.pickerGrid.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-card-custom],[data-card-custom-act]');
    if (!target) return;
    ev.preventDefault();
    ev.stopPropagation();
    target.click();
  }, true);
  e.pickerGrid.addEventListener('focusin', (ev) => {
    const item = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.imged-card-item');
    if (!item) return;
    for (const other of e.pickerGrid.querySelectorAll<HTMLElement>('.imged-card-item')) other.tabIndex = -1;
    item.tabIndex = 0;
  });
  e.pickerGrid.addEventListener('keydown', (ev) => {
    const items = [...e.pickerGrid.querySelectorAll<HTMLElement>('.imged-card-item')].filter((el) => !el.hidden);
    const idx = items.indexOf(document.activeElement as HTMLElement);
    if (idx < 0) return;
    const cols = (() => {
      if (!items.length) return 1;
      const top = items[0].getBoundingClientRect().top;
      let n = 0;
      for (const it of items) {
        if (Math.abs(it.getBoundingClientRect().top - top) < 2) n++;
        else break;
      }
      return Math.max(1, n);
    })();
    let next = -1;
    if (ev.key === 'ArrowRight') next = Math.min(items.length - 1, idx + 1);
    else if (ev.key === 'ArrowLeft') next = Math.max(0, idx - 1);
    else if (ev.key === 'ArrowDown') next = Math.min(items.length - 1, idx + cols);
    else if (ev.key === 'ArrowUp') next = Math.max(0, idx - cols);
    else if (ev.key === 'Home') next = 0;
    else if (ev.key === 'End') next = items.length - 1;
    if (next < 0) return;
    ev.preventDefault();
    items[next].focus();
    items[next].scrollIntoView({ block: 'nearest' });
  });
  /* 原生 dialog:只有点在 dialog 元素本身(暗色 backdrop / 面板留白)才关闭。
   * 不能按 clientX/Y 判断 —— 键盘 Enter 或脚本 .click() 的坐标是 0,0,
   * 会把面板内部的按钮误当成 backdrop,点一下分类就把选择器关了。 */
  e.picker.addEventListener('click', (ev) => {
    if (ev.target === e.picker) closeCardPicker();
  });
  /* 「选择图片编辑」弹窗:点暗色遮罩关闭(与名片选择器同一条规矩:只认 ev.target === dialog) */
  e.targetDialog.addEventListener('click', (ev) => {
    if (ev.target === e.targetDialog) closeTargetDialog();
  });
  e.targetDialog.addEventListener('cancel', (ev) => {
    ev.preventDefault();
    closeTargetDialog();
  });
  /* 搜索框会吞掉 Esc(浏览器默认清空 type=search),所以显式关闭,别让对话框卡住 */
  e.picker.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    ev.preventDefault();
    ev.stopPropagation();
    closeCardPicker();
  });
  e.picker.addEventListener('cancel', (ev) => {
    ev.preventDefault();
    closeCardPicker();
  });
  e.picker.addEventListener('close', () => {
    /* 关闭后把焦点还给"选择名片"入口,键盘用户不会掉回页面开头 */
    if (!e.cardCurrent.disabled) e.cardCurrent.focus();
  });
}

/* ==================== 背景 ==================== */

/** 当前要传给渲染器的背景图;默认背景返回 undefined(直接用 PSD 自带的像素)。 */
function activeBackground(): CanvasImageSource | undefined {
  return bgIndex === DEFAULT_BG_INDEX ? undefined : bgComposed[bgIndex];
}

function drawCoverTo(ctx: CanvasRenderingContext2D, img: HTMLImageElement, dw: number, dh: number): void {
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  if (!iw || !ih) return;
  const scale = Math.max(dw / iw, dh / ih);
  const sw = dw / scale;
  const sh = dh / scale;
  ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, dw, dh);
}

/** 合成一张可替换背景:背景图 + 挖孔补黑 + 手机屏幕内容。
 *   · 背景 PNG 的手机屏幕是透明的,原 PSD 靠下层「形状 1」透出来;
 *   · 换背景后挖孔位置会差几像素,所以先按背景自身的透明区域补一层黑,
 *     再把「形状 1」缩放到这块区域,并用同一个挖孔遮罩裁掉溢出部分;
 *   · 结果是一张不透明的整幅画布,渲染器只需要按普通背景图画。
 * 这个合成只跟背景图有关,切文字/颜色/透明度不会让它失效。 */
function composeBackground(img: HTMLImageElement): HTMLCanvasElement | undefined {
  if (!doc) return undefined;
  const w = doc.width;
  const h = doc.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (!ctx) return undefined;
  drawCoverTo(ctx, img, w, h);

  /* 挖孔遮罩:整块黑,再用背景图"减掉"不透明部分 → 剩下的就是屏幕挖孔(alpha=1)。 */
  const mask = document.createElement('canvas');
  mask.width = w;
  mask.height = h;
  const mctx = mask.getContext('2d');
  const rect = computeScreenRect(img);
  if (mctx) {
    mctx.fillStyle = '#000';
    mctx.fillRect(0, 0, w, h);
    mctx.globalCompositeOperation = 'destination-out';
    drawCoverTo(mctx, img, w, h);
    /* 先补黑:屏幕内容本身的圆角/透视边要是没盖满,也不会露出透明缝 */
    ctx.drawImage(mask, 0, 0);

    /* 屏幕里的内容:沿用原来的黑屏 + 绿点(缩放到新的挖孔范围)。
     * 名片是自由的顶层覆盖,不再写进背景合成。 */
    const sc = doc.screenContent;
    if (sc) {
      const r = rect || { left: sc.left, top: sc.top, width: Math.max(1, sc.right - sc.left), height: Math.max(1, sc.bottom - sc.top) };
      const layer = document.createElement('canvas');
      layer.width = w;
      layer.height = h;
      const lctx = layer.getContext('2d');
      if (lctx) {
        lctx.drawImage(sc.canvas, r.left, r.top, Math.max(1, r.width), Math.max(1, r.height));
        lctx.globalCompositeOperation = 'destination-in';
        lctx.drawImage(mask, 0, 0);
        ctx.drawImage(layer, 0, 0);
      }
    }
  }
  return out;
}

/** 扫描背景图的透明屏幕区域(文档坐标):换背景时把屏幕内容缩放到这块区域。 */
function computeScreenRect(img: HTMLImageElement): { left: number; top: number; width: number; height: number } | undefined {
  if (!doc) return undefined;
  const c = document.createElement('canvas');
  c.width = doc.width;
  c.height = doc.height;
  const ctx = c.getContext('2d');
  if (!ctx) return undefined;
  const iw = img.naturalWidth; const ih = img.naturalHeight;
  if (!iw || !ih) return undefined;
  const scale = Math.max(doc.width / iw, doc.height / ih);
  const sw = doc.width / scale; const sh = doc.height / scale;
  ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, doc.width, doc.height);
  const data = ctx.getImageData(0, 0, doc.width, doc.height).data;
  let minX = doc.width, minY = doc.height, maxX = -1, maxY = -1;
  for (let y = 0; y < doc.height; y += 2) {
    const row = y * doc.width * 4;
    for (let x = 0; x < doc.width; x += 2) {
      if (data[row + x * 4 + 3] < 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return undefined;
  return { left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/* ==================== 自定义背景(上传) ==================== */

/** 手机 / 平板外壳由 src/mobile.ts 启动时打标(src/mobile.ts 的 root.dataset.ui);
 *  桌面浏览器与 Electron 这里都是空的。文案与交互按它分叉:手机只有"从相册选",
 *  桌面还能把图片直接拖进背景区。 */
function isMobileUi(): boolean {
  return document.documentElement.dataset.ui === 'mobile';
}

/** 打开系统文件选择器。
 *  · 桌面(Electron / 浏览器):原生「打开文件」对话框;
 *  · 安卓:系统相册 / 文件选择器 —— wry 的 RustWebChromeClient.onShowFileChooser 已实现,
 *    accept="image/*" 就是"只给图片"的过滤器;**不写 capture**,否则会直接跳相机而不是相册。
 *  两条路都不需要额外的 IPC,渲染进程的 <input type=file> 本来就能用。 */
function openCustomBgPicker(): void {
  if (!els) return;
  try {
    /* 清空 value:同一个文件再选一次也要触发 change(浏览器对同值不派发) */
    els.bgFile.value = '';
    els.bgFile.click();
  } catch (err) {
    setStatus('打不开文件选择器:' + errText(err), 'error');
  }
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解码失败'));
    img.src = url;
  });
}

/** 接住用户选的图片:校验 → 解码 → 按结算图尺寸裁切铺满 → 选中它。
 *  composeBackground 里已经包含"背景图 + 挖孔补黑 + 手机屏幕内容"那套合成:
 *  · 传进来的是普通照片(整张不透明)→ 挖孔遮罩全透明,什么都不补,照片就是场景;
 *  · 传进来的是另一张游戏结算图(手机屏幕是透明挖孔)→ 屏幕内容照旧装回去。
 *  两种情况都不用在这里分叉,和内置背景走的是同一条渲染路。 */
async function useCustomBgFile(file: File | null | undefined): Promise<void> {
  if (!doc || !els || !file) return;
  const name = (file.name || '自定义图片').slice(0, 60);
  const looksImage = /^image\//.test(file.type || '') || /\.(png|jpe?g|webp|bmp|gif)$/i.test(name);
  if (!looksImage) {
    setStatus('这不是图片文件,请选 PNG / JPG / WebP', 'error');
    return;
  }
  if (file.size > CUSTOM_BG_MAX_BYTES) {
    setStatus('图片太大(' + fmtBytes(file.size) + '),请换一张小于 ' + fmtBytes(CUSTOM_BG_MAX_BYTES) + ' 的', 'error');
    return;
  }
  els.bgGrid.classList.add('is-busy');
  setStatus('正在读取自定义图片…');
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(url);
    /* 有没有透明挖孔决定状态栏怎么说,不影响渲染 */
    const hole = !!computeScreenRect(img);
    const composed = composeBackground(img);
    if (!composed) throw new Error('合成失败');
    customBg = { name, canvas: composed };
    bgComposed[CUSTOM_BG_INDEX] = composed;
    bgSeq++;                          // 同上:作废在飞的内置背景加载
    bgIndex = CUSTOM_BG_INDEX;
    updateBgUi();
    refreshButtons();
    renderNow();
    setStatus('已应用自定义背景:' + name + (hole ? ' · 检测到手机屏幕透明区,已把屏幕内容装回去' : ''), 'ok');
  } catch (err) {
    setStatus('这张图片读不出来:' + errText(err) + '。HEIC 等格式系统解不了,请转成 PNG / JPG 再传', 'error');
  } finally {
    /* 解码出来的位图已经画进 composite,对象 URL 可以立刻回收(不回收会一直占着原图内存) */
    URL.revokeObjectURL(url);
    els.bgGrid.classList.remove('is-busy');
    els.bgFile.value = '';
  }
}

/** 移除自定义背景:回到 PSD 自带的「默认」背景 */
function clearCustomBg(): void {
  if (!customBg) return;
  const wasActive = bgIndex === CUSTOM_BG_INDEX;
  bgSeq++;
  customBg = null;
  bgComposed[CUSTOM_BG_INDEX] = undefined;
  if (wasActive) bgIndex = DEFAULT_BG_INDEX;
  updateBgUi();
  refreshButtons();
  renderNow();
  setStatus('已移除自定义背景');
}

/** 直接复用背景缩略图里的 <img>:它们本来就是同一张图,
 * 再 new Image() 会把同一张 2592×1440 在内存里解码第二份。 */
async function ensureBgImage(index: number): Promise<HTMLImageElement> {
  if (!els) throw new Error('页面尚未初始化');
  /* 按 data-bg 取,不按序号:自定义格的缩略图也是一张 <img>,按序号取会被它挤歪 */
  const img = els.bgGrid.querySelector<HTMLImageElement>('.imged-bg-item[data-bg="' + index + '"] img');
  if (!img) throw new Error('背景图片缺失');
  if (img.complete && img.naturalWidth) return img;
  await new Promise<void>((resolve, reject) => {
    img.addEventListener('load', () => resolve(), { once: true });
    img.addEventListener('error', () => reject(new Error(BACKGROUNDS[index].file + ' 加载失败')), { once: true });
  });
  if (!img.naturalWidth) throw new Error(BACKGROUNDS[index].file + ' 解码失败');
  return img;
}

async function selectBackground(index: number): Promise<void> {
  if (!doc) return;
  if (index === CUSTOM_BG_INDEX) {
    if (!customBg) { openCustomBgPicker(); return; }
    if (bgIndex === index) return;
    /* 取消可能在飞的背景图加载:它回来时会写 bgIndex,把刚选的自定义背景顶掉 */
    bgSeq++;
    bgIndex = index;
    updateBgUi();
    refreshButtons();
    renderNow();
    setStatus('背景:自定义 · ' + customBg.name, 'ok');
    return;
  }
  if (index === bgIndex || !BACKGROUNDS[index]) return;
  const seq = ++bgSeq;
  if (index !== DEFAULT_BG_INDEX) {
    if (els) els.bgGrid.classList.add('is-busy');
    try {
      const img = await ensureBgImage(index);
      if (seq !== bgSeq) return;
      bgComposed[index] = composeBackground(img);
    } catch (err) {
      if (seq === bgSeq) setStatus('背景图片加载失败:' + errText(err), 'error');
      if (els) els.bgGrid.classList.remove('is-busy');
      return;
    }
    if (seq !== bgSeq) return;
  }
  bgIndex = index;
  updateBgUi();
  if (els) els.bgGrid.classList.remove('is-busy');
  refreshButtons();
  renderNow();
  setStatus('背景:' + BACKGROUNDS[index].file, 'ok');
}

let bgSeq = 0;

function updateBgUi(): void {
  if (!els) return;
  for (const btn of els.bgGrid.querySelectorAll<HTMLElement>('[data-bg]')) {
    const on = Number(btn.dataset.bg) === bgIndex;
    btn.classList.toggle('is-selected', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  updateCustomBgUi();
  syncSceneSummary();
}

/** 自定义格的两种形态:空态(虚线加号)/ 有图(缩略图 + 换 / 移除)。
 *  缩略图用一块常驻 canvas 现画:直接把 2592×1440 的合成结果塞进 60px 格子,
 *  浏览器每帧都要缩一次大图;这里先缩成 200px 的一张放着。 */
function updateCustomBgUi(): void {
  if (!els) return;
  const tile = els.bgCustom;
  const on = bgIndex === CUSTOM_BG_INDEX;
  tile.classList.toggle('has-image', !!customBg);
  tile.classList.toggle('is-selected', on);
  tile.setAttribute('aria-pressed', on ? 'true' : 'false');
  tile.setAttribute('aria-label', customBg ? '自定义背景:' + customBg.name : '上传自定义图片作为结算背景');
  els.bgCustomActs.hidden = !customBg;
  const thumb = els.bgCustomThumb;
  if (!customBg) { thumb.hidden = true; return; }
  /* 与格子同一个比例(16:10),cover 裁切 —— 和 CSS 里 img 的 object-fit 一致 */
  const w = 200;
  const h = 125;
  if (thumb.width !== w || thumb.height !== h) { thumb.width = w; thumb.height = h; }
  const ctx = thumb.getContext('2d');
  if (ctx) {
    const src = customBg.canvas;
    const scale = Math.max(w / src.width, h / src.height);
    const sw = w / scale;
    const sh = h / scale;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(src, (src.width - sw) / 2, (src.height - sh) / 2, sw, sh, 0, 0, w, h);
  }
  thumb.hidden = false;
}

/* ==================== 名片:四角透视 ==================== */

function cardQuadText(): string {
  const p = cardQuad.map((pt) => ({ x: Math.round(pt.x), y: Math.round(pt.y) }));
  return 'TL ' + p[0].x + ',' + p[0].y + ' · TR ' + p[1].x + ',' + p[1].y
    + '\nBR ' + p[2].x + ',' + p[2].y + ' · BL ' + p[3].x + ',' + p[3].y;
}


function quadFromBase(base: CardBase): Quad {
  const rad = base.rotation * Math.PI / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = base.x + base.width / 2;
  const cy = base.y + base.height / 2;
  const local: [number, number][] = [
    [-base.width / 2, -base.height / 2],
    [base.width / 2, -base.height / 2],
    [base.width / 2, base.height / 2],
    [-base.width / 2, base.height / 2],
  ];
  return local.map(([x, y]) => ({
    x: cx + x * cos - y * sin,
    y: cy + x * sin + y * cos,
  })) as Quad;
}

function baseFromQuad(q: Quad): CardBase {
  const center = quadCenter(q);
  const tx = q[1].x - q[0].x;
  const ty = q[1].y - q[0].y;
  const rotation = Math.atan2(ty, tx) * 180 / Math.PI;
  const rad = rotation * Math.PI / 180;
  const nx = -Math.sin(rad);
  const ny = Math.cos(rad);
  const width = Math.max(24, (Math.hypot(tx, ty) + Math.hypot(q[2].x - q[3].x, q[2].y - q[3].y)) / 2);
  const h1 = (q[3].x - q[0].x) * nx + (q[3].y - q[0].y) * ny;
  const h2 = (q[2].x - q[1].x) * nx + (q[2].y - q[1].y) * ny;
  const height = Math.max(24, (h1 + h2) / 2);
  return { x: center.x - width / 2, y: center.y - height / 2, width, height, rotation };
}

function currentQuad(): Quad {
  return cardMode === 'perspective' ? cardQuad : quadFromBase(cardBase);
}

function cardAngle(): number {
  const v = ((Math.round(cardBase.rotation || 0) % 360) + 360) % 360;
  return v > 180 ? v - 360 : v;
}

function cardScaleX(): number {
  return Math.round((cardBase.width / Math.max(1, cardNaturalWidth)) * 100);
}

function cardScaleY(): number {
  return Math.round((cardBase.height / Math.max(1, cardNaturalHeight)) * 100);
}

function cardNormalText(): string {
  return 'X ' + Math.round(cardBase.x) + ' · Y ' + Math.round(cardBase.y)
    + ' · ' + Math.round(cardBase.width) + ' × ' + Math.round(cardBase.height)
    + '\n' + cardScaleX() + '% / ' + cardScaleY() + '% · ' + cardAngle() + '°';
}

function cardReadout(): string {
  return cardMode === 'perspective' ? cardQuadText() : cardNormalText();
}

function updateCardModeUi(): void {
  if (!els) return;
  const on = !!selectedCardId;
  els.cardModes.hidden = !on;
  els.cardNote.hidden = on;
  for (const btn of els.cardModeButtons) {
    const active = btn.dataset.cardMode === cardMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
}

function setCardMode(mode: CardMode): void {
  if (!doc || !selectedCardId || mode === cardMode) return;
  if (mode === 'perspective') {
    cardQuad = quadFromBase(cardBase);
  } else if (cardMode === 'perspective') {
    cardBase = baseFromQuad(cardQuad);
  }
  if (mode === 'proportional') {
    /* 等比模式回到名片原图宽高比,避免从透视切过来时带着透视的拉伸 */
    const height = cardBase.width * cardNaturalHeight / Math.max(1, cardNaturalWidth);
    const centerY = cardBase.y + cardBase.height / 2;
    cardBase = { ...cardBase, y: centerY - height / 2, height };
  }
  cardMode = mode;
  cardWarpKey = '';
  cardWarped = null;
  updateCardModeUi();
  syncCardUi();
  drawBaseAndCard();
  const label = mode === 'proportional' ? '等比缩放' : mode === 'free' ? '自由缩放' : '透视调整';
  setStatus('缩放方式:' + label, 'ok');
}

/** 当前名片的透视合成结果;key 命中时复用,拖动时只重算这一层。 */
function activeCardWarp(): HTMLCanvasElement | null {
  if (!doc || !selectedCardId) return null;
  const custom = selectedCardId === CUSTOM_CARD_ID;
  const entry = custom ? undefined : CARD_BY_ID.get(selectedCardId);
  const img = custom ? customCard && customCard.source : (entry ? cardImages.get(entry.id) : undefined);
  if (!img) return null;
  const quad = currentQuad();
  /* 自定义名片的 key 必须带 seq:换图时 selectedCardId 不变,不带 seq 会一直吃旧缓存 */
  const key = (custom ? CUSTOM_CARD_ID + ':' + (customCard ? customCard.seq : 0) : selectedCardId)
    + '|' + quadKey(quad) + '|' + doc.width + 'x' + doc.height;
  if (cardWarped && cardWarpKey === key) return cardWarped;
  cardWarped = warpImageToQuad(img, quad, doc.width, doc.height, cardWarpCanvas);
  cardWarpKey = cardWarped ? key : '';
  return cardWarped;
}

function bgImageElement(index: number): HTMLImageElement | undefined {
  return els ? els.bgGrid.querySelectorAll<HTMLImageElement>('.imged-bg-item img')[index] : undefined;
}

/** 当前背景图的透明屏幕挖孔:白色为可显示名片的位置,其余透明。 */
function screenHoleMask(): HTMLCanvasElement | null {
  if (!doc || !els) return null;
  if (cardMask && cardMaskIndex === bgIndex) return cardMask;
  const img = bgImageElement(bgIndex);
  if (!img || !img.naturalWidth) return null;
  const c = document.createElement('canvas');
  c.width = doc.width;
  c.height = doc.height;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, doc.width, doc.height);
  ctx.globalCompositeOperation = 'destination-out';
  drawCoverTo(ctx, img, doc.width, doc.height);
  ctx.globalCompositeOperation = 'source-over';
  cardMask = c;
  cardMaskIndex = bgIndex;
  return c;
}

/** 名片画在场景之上,但只保留屏幕挖孔内的像素:视觉上位于手机背景下层,不会盖住边框。 */
function drawCardTo(ctx: CanvasRenderingContext2D): void {
  const warp = activeCardWarp();
  const mask = screenHoleMask();
  if (!warp || !mask || !doc) return;
  if (cardClipCanvas.width !== doc.width || cardClipCanvas.height !== doc.height) {
    cardClipCanvas.width = doc.width;
    cardClipCanvas.height = doc.height;
  }
  const lctx = cardClipCanvas.getContext('2d');
  if (!lctx) return;
  lctx.clearRect(0, 0, doc.width, doc.height);
  lctx.globalCompositeOperation = 'source-over';
  lctx.drawImage(warp, 0, 0);
  lctx.globalCompositeOperation = 'destination-in';
  lctx.drawImage(mask, 0, 0);
  lctx.globalCompositeOperation = 'source-over';
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(cardClipCanvas, 0, 0);
  ctx.restore();
}

function updateCardTransformUi(): void {
  if (!els) return;
  const on = !!selectedCardId;
  if (on) els.cardQuad.removeAttribute('hidden'); else els.cardQuad.setAttribute('hidden', '');
  els.cardResetRect.hidden = !on;
  updateCardModeUi();
  if (!on) return;
  els.cardMeta.textContent = cardReadout();
}

/** 四角选框是屏幕坐标的 SVG:四角、顶边中点的旋转手柄都按文档→屏幕映射。 */
function updateCardQuad(): void {
  if (!els || !doc) return;
  const on = !!selectedCardId;
  if (on) els.cardQuad.removeAttribute('hidden'); else els.cardQuad.setAttribute('hidden', '');
  if (!on) return;
  const cr = els.canvas.getBoundingClientRect();
  const sr = els.stage.getBoundingClientRect();
  if (!cr.width || !cr.height) return;
  const sx = cr.width / doc.width;
  const sy = cr.height / doc.height;
  const pts = currentQuad().map((p) => ({
    x: cr.left - sr.left + p.x * sx,
    y: cr.top - sr.top + p.y * sy,
  }));
  els.cardQuad.setAttribute('viewBox', '0 0 ' + Math.max(1, sr.width) + ' ' + Math.max(1, sr.height));
  els.cardQuadFill.setAttribute('points', pts.map((p) => p.x + ',' + p.y).join(' '));
  els.cardQuadCorners.forEach((c, i) => {
    const p = pts[i];
    if (!p) return;
    c.setAttribute('cx', String(p.x));
    c.setAttribute('cy', String(p.y));
  });
  const center = {
    x: (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4,
    y: (pts[0].y + pts[1].y + pts[2].y + pts[3].y) / 4,
  };
  const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
  const dx = mid.x - center.x;
  const dy = mid.y - center.y;
  const len = Math.hypot(dx, dy) || 1;
  const hx = mid.x + (dx / len) * 26;
  const hy = mid.y + (dy / len) * 26;
  els.cardQuadLine.setAttribute('x1', String(mid.x));
  els.cardQuadLine.setAttribute('y1', String(mid.y));
  els.cardQuadLine.setAttribute('x2', String(hx));
  els.cardQuadLine.setAttribute('y2', String(hy));
  els.cardRotateHandle.setAttribute('cx', String(hx));
  els.cardRotateHandle.setAttribute('cy', String(hy));
}

function syncCardUi(): void {
  updateCardTransformUi();
  updateCardQuad();
}

/** 把文档尺寸的 composite 1:1 铺到屏幕画布上(视图缩放只由 CSS transform 负责)。 */
function blitComposite(): void {
  if (!doc || !els || !compositeCtx) return;
  const c = els.canvas;
  if (c.width !== doc.width || c.height !== doc.height) {
    c.width = doc.width;
    c.height = doc.height;
  }
  const ctx = c.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.drawImage(composite, 0, 0);
}

/** 只重画"底层场景 + 透视名片":拖动/缩放/旋转时不重跑 13 个 PSD 图层。 */
function drawBaseAndCard(): void {
  if (!doc || !compositeCtx) return;
  compositeCtx.clearRect(0, 0, doc.width, doc.height);
  compositeCtx.drawImage(baseScene, 0, 0);
  drawCardTo(compositeCtx);
  blitComposite();
  syncCardUi();
}

function renderCardOnly(): void {
  drawBaseAndCard();
}

function requestCardRender(): void {
  if (cardRenderRaf) return;
  cardRenderRaf = requestAnimationFrame(() => {
    cardRenderRaf = 0;
    drawBaseAndCard();
  });
}

function resetCardQuad(): void {
  if (!doc || !selectedCardId) return;
  cardMode = 'perspective';
  cardQuad = CARD_DEFAULT_QUAD.map((p) => ({ ...p })) as Quad;
  cardBase = baseFromQuad(CARD_DEFAULT_QUAD);
  cardWarpKey = '';
  cardWarped = null;
  updateCardModeUi();
  drawBaseAndCard();
  setStatus('名片回到默认透视四角', 'ok');
}

function beginCardDrag(ev: PointerEvent): void {
  if (!doc || !els || !selectedCardId || cardBusy) return;
  const cr = els.canvas.getBoundingClientRect();
  if (!cr.width) return;
  const scale = cr.width / doc.width;
  if (!scale) return;
  const target = ev.target as SVGElement | null;
  const cornerEl = target?.closest<SVGElement>('[data-card-corner]');
  const attr = cornerEl?.getAttribute('data-card-corner') || '';
  const mode = attr === 'rotate' ? 'rotate' : attr !== '' && Number.isFinite(Number(attr)) ? 'corner' : 'move';
  const startQuad = currentQuad();
  const center = quadCenter(startQuad);
  const centerScreenX = cr.left + center.x * scale;
  const centerScreenY = cr.top + center.y * scale;
  cardDrag = {
    mode,
    corner: mode === 'corner' ? Number(attr) : -1,
    pointerId: ev.pointerId,
    startX: ev.clientX,
    startY: ev.clientY,
    startDocX: (ev.clientX - cr.left) / scale,
    startDocY: (ev.clientY - cr.top) / scale,
    startQuad: startQuad.map((p) => ({ ...p })) as Quad,
    startBase: { ...cardBase },
    startAngle: Math.atan2(ev.clientY - centerScreenY, ev.clientX - centerScreenX),
    centerScreenX,
    centerScreenY,
    scale,
  };
  try { els.cardQuad.setPointerCapture(ev.pointerId); } catch { /* 指针失效时不阻断 */ }
  els.cardQuad.classList.add('is-dragging');
  ev.preventDefault();
  ev.stopPropagation();
}

function moveCardDrag(ev: PointerEvent): void {
  if (!cardDrag || ev.pointerId !== cardDrag.pointerId) return;
  const d = cardDrag;
  const dx = (ev.clientX - d.startX) / d.scale;
  const dy = (ev.clientY - d.startY) / d.scale;
  if (d.mode === 'move') {
    if (cardMode === 'perspective') {
      cardQuad = translateQuad(d.startQuad, dx, dy).map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })) as Quad;
    } else {
      cardBase = { ...d.startBase, x: Math.round(d.startBase.x + dx), y: Math.round(d.startBase.y + dy) };
    }
  } else if (d.mode === 'corner') {
    if (cardMode === 'perspective') {
      const next = d.startQuad.map((p) => ({ ...p })) as Quad;
      next[d.corner] = {
        x: Math.round(d.startDocX + dx),
        y: Math.round(d.startDocY + dy),
      };
      cardQuad = next;
    } else {
      /* 正常模式:把指针换算到名片自身坐标轴,保持对角固定 */
      const b = d.startBase;
      const rad = b.rotation * Math.PI / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const cx = b.x + b.width / 2;
      const cy = b.y + b.height / 2;
      const world = (lx: number, ly: number) => ({
        x: cx + lx * cos - ly * sin,
        y: cy + lx * sin + ly * cos,
      });
      const tl = world(-b.width / 2, -b.height / 2);
      const tr = world(b.width / 2, -b.height / 2);
      const br = world(b.width / 2, b.height / 2);
      const bl = world(-b.width / 2, b.height / 2);
      let fixed = tl;
      let signX = 1;
      let signY = 1;
      if (d.corner === 0) { fixed = br; signX = -1; signY = -1; }
      else if (d.corner === 1) { fixed = bl; signX = 1; signY = -1; }
      else if (d.corner === 2) { fixed = tl; signX = 1; signY = 1; }
      else if (d.corner === 3) { fixed = tr; signX = -1; signY = 1; }
      const docX = d.startDocX + dx;
      const docY = d.startDocY + dy;
      const vx = docX - fixed.x;
      const vy = docY - fixed.y;
      const lx = cos * vx + sin * vy;
      const ly = -sin * vx + cos * vy;
      const wantW = Math.max(24, Math.abs(lx));
      const wantH = Math.max(24, Math.abs(ly));
      let width = wantW;
      let height = wantH;
      if (cardMode === 'proportional') {
        const aspect = b.width / Math.max(1, b.height);
        width = Math.max(wantW, wantH * aspect);
        height = width / aspect;
      }
      const ncx = fixed.x + (signX * width / 2) * cos - (signY * height / 2) * sin;
      const ncy = fixed.y + (signX * width / 2) * sin + (signY * height / 2) * cos;
      cardBase = {
        x: Math.round(ncx - width / 2),
        y: Math.round(ncy - height / 2),
        width: Math.max(24, Math.round(width)),
        height: Math.max(24, Math.round(height)),
        rotation: b.rotation,
      };
    }
  } else {
    const angle = Math.atan2(ev.clientY - d.centerScreenY, ev.clientX - d.centerScreenX);
    let delta = angle - d.startAngle;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    let deg = delta * 180 / Math.PI;
    if (ev.shiftKey) deg = Math.round(deg / 15) * 15;
    if (cardMode === 'perspective') {
      const center = quadCenter(d.startQuad);
      cardQuad = rotateQuadAround(d.startQuad, center.x, center.y, deg)
        .map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })) as Quad;
    } else {
      cardBase = { ...d.startBase, rotation: d.startBase.rotation + deg };
    }
  }
  syncCardUi();
  requestCardRender();
  ev.preventDefault();
}

function endCardDrag(ev: PointerEvent): void {
  if (!cardDrag || ev.pointerId !== cardDrag.pointerId) return;
  cardDrag = null;
  if (els) {
    els.cardQuad.classList.remove('is-dragging');
    try { els.cardQuad.releasePointerCapture(ev.pointerId); } catch { /* 已释放 */ }
  }
  if (cardRenderRaf) {
    cancelAnimationFrame(cardRenderRaf);
    cardRenderRaf = 0;
  }
  renderCardOnly();
  ev.preventDefault();
}

async function ensureCardImage(entry: CardEntry): Promise<HTMLImageElement> {
  const cached = cardImages.get(entry.id);
  if (cached) return cached;
  cardLoading = entry.id;
  updateCardSection();
  try {
    /* 内存 → Cache Storage(按 commit sha)→ GitCode raw API → 本地缩略图兜底 */
    const loaded = await loadCardOriginal(entry.id, cardThumbUrl(entry));
    const img = loaded.img;
    if (!img.naturalWidth) throw new Error(entry.label + ' 解码失败');
    cardImages.set(entry.id, img);
    cardSource = loaded.source;
    return img;
  } finally {
    cardLoading = '';
  }
}

function cardSourceText(): string {
  if (selectedCardId === cardLoading) return '正在从 GitCode 加载原图…';
  const loaded = selectedCardId ? cachedCard(selectedCardId) : undefined;
  if (cardSource && loaded) return sourceLabel(cardSource) + ' · ' + loaded.width + '×' + loaded.height;
  return '';
}

function updateCardSection(): void {
  if (!els) return;
  if (selectedCardId === CUSTOM_CARD_ID && customCard) {
    els.cardThumb.innerHTML = '<img src="' + esc(customCard.url) + '" alt="" draggable="false" />';
    els.cardName.textContent = customCard.name;
    els.cardSource.textContent = '本地上传 · ' + customCard.width + '×' + customCard.height;
    els.cardGo.textContent = '更换';
    els.cardClear.hidden = false;
    els.cardCurrent.classList.add('has-card');
    els.cardCurrent.setAttribute('aria-label', '更换名片:' + customCard.name);
    syncCardUi();
    syncSceneSummary();
    return;
  }
  if (els.sceneSum) syncSceneSummary();
  const entry = selectedCardId ? CARD_BY_ID.get(selectedCardId) : undefined;
  if (entry) {
    els.cardThumb.innerHTML = '<img src="' + cardThumbUrl(entry) + '" alt="" draggable="false" />';
    els.cardName.textContent = cardDisplayLabel(entry);
    els.cardSource.textContent = cardSourceText();
    els.cardGo.textContent = '更换';
    els.cardClear.hidden = false;
    els.cardCurrent.classList.add('has-card');
    els.cardCurrent.setAttribute('aria-label', '更换名片:' + cardDisplayLabel(entry));
  } else {
    els.cardThumb.innerHTML = CARD_PLACEHOLDER;
    els.cardName.textContent = '选择名片';
    els.cardSource.textContent = '从 ' + CARD_COUNTS.business + ' 张名片 / ' + CARD_COUNTS.skin + ' 张皮肤中选择';
    els.cardMeta.textContent = '';
    els.cardGo.textContent = '选择';
    els.cardClear.hidden = true;
    els.cardCurrent.classList.remove('has-card');
    els.cardCurrent.setAttribute('aria-label', '选择名片');
  }
  syncCardUi();
}

function updateCardPickerSelection(): void {
  if (!els) return;
  for (const item of els.pickerGrid.querySelectorAll<HTMLElement>('.imged-card-item')) {
    const on = item.dataset.cardId === selectedCardId;
    item.classList.toggle('is-selected', on);
    item.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  updateCustomCardTile();
}

/** 选择器里的「上传」格:空态是虚线加号,传过之后换成缩略图 + 角上的移除。
 *  它同时是"当前选中项",所以选中态仍由图层的 .is-selected 表达。 */
function updateCustomCardTile(): void {
  if (!els) return;
  const tile = els.cardCustomTile;
  tile.classList.toggle('has-image', !!customCard);
  tile.setAttribute('aria-label', customCard ? '自定义名片:' + customCard.name : '上传自定义名片');
  const img = els.cardCustomImg;
  const group = tile.querySelector('.imged-card-item-group');
  if (group) group.textContent = customCard ? '本地上传' : '上传图片';
  if (customCard) {
    if (img.getAttribute('src') !== customCard.url) img.setAttribute('src', customCard.url);
    img.hidden = false;
  } else {
    img.hidden = true;
    img.removeAttribute('src');
  }
  if (els.cardCustomActs) els.cardCustomActs.hidden = !customCard;
}

function setCardBusy(on: boolean): void {
  cardBusy = on;
  if (els) {
    els.cardCurrent.classList.toggle('is-busy', on);
    els.cardCurrent.setAttribute('aria-busy', on ? 'true' : 'false');
    els.cardGo.textContent = on ? '应用中…' : (selectedCardId ? '更换' : '选择');
    if (selectedCardId) els.cardSource.textContent = cardSourceText();
  }
  refreshButtons();
}

function applyCardFilter(): void {
  if (!els) return;
  const q = els.pickerSearch.value.trim().toLowerCase();
  const all = [...els.pickerGrid.querySelectorAll<HTMLElement>('.imged-card-item')];
  const shown: HTMLElement[] = [];
  /** 真正参与"显示 N / 190"的条目数(不含永远在的「上传」格) */
  let realShown = 0;
  for (const item of all) {
    /* 「上传」格永远在:它是入口,不该被分类或搜索藏起来 */
    if (item.dataset.cardId === CUSTOM_CARD_ID) {
      item.hidden = false;
      shown.push(item);
      continue;
    }
    const entry = CARD_BY_ID.get(item.dataset.cardId || '');
    if (!entry) continue;
    const catOk = cardTab === 'all' || entry.category === cardTab;
    const qOk = !q || (entry.label + ' ' + entry.group + ' ' + entry.id).toLowerCase().includes(q);
    const show = catOk && qOk;
    item.hidden = !show;
    if (show) { shown.push(item); realShown++; }
  }
  /* 190 张全放 tab 序里会变成 190 个 tab 停靠点;用 roving tabindex,方向键在网格里走。 */
  const initial = shown.find((item) => item.dataset.cardId === selectedCardId) || shown[0];
  for (const item of all) item.tabIndex = item === initial ? 0 : -1;
  els.pickerCount.textContent = '显示 ' + realShown + ' / ' + CARD_COUNTS.all;
  els.pickerEmpty.hidden = realShown > 0;
  els.pickerClear.hidden = !els.pickerSearch.value;
  for (const tab of els.pickerTabs.querySelectorAll<HTMLButtonElement>('[data-card-tab]')) {
    const on = tab.dataset.cardTab === cardTab;
    tab.classList.toggle('is-active', on);
    tab.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}

function openCardPicker(): void {
  if (!els || !doc || loading || exporting || cardBusy) return;
  updateCardPickerSelection();
  applyCardFilter();
  if (!els.picker.open) els.picker.showModal();
  requestAnimationFrame(() => {
    els?.pickerSearch.focus();
    const selected = els?.pickerGrid.querySelector<HTMLElement>('.imged-card-item.is-selected');
    if (selected) selected.scrollIntoView({ block: 'center' });
  });
}

function closeCardPicker(): void {
  if (els && els.picker.open) els.picker.close();
}

async function chooseCard(id: string): Promise<void> {
  if (!doc || cardBusy) return;
  if (id === CUSTOM_CARD_ID) {
    if (!customCard) { openCustomCardPicker(); return; }
    closeCardPicker();
    applyCustomCard();
    setStatus('已应用自定义名片:' + customCard.name + '(拖四角透视)', 'ok');
    return;
  }
  const entry = CARD_BY_ID.get(id);
  if (!entry) return;
  closeCardPicker();
  setCardBusy(true);
  try {
    await ensureCardImage(entry);
    selectedCardId = id;
    cardNaturalWidth = entry.width;
    cardNaturalHeight = entry.height;
    cardWarpKey = '';
    cardWarped = null;
    cardMask = null;
    cardMaskIndex = -1;
    updateCardSection();
    updateCardPickerSelection();
    renderNow();
    setStatus('已应用名片:' + cardDisplayLabel(entry) + '(拖四角透视)', 'ok');
  } catch (err) {
    setStatus('名片加载失败:' + errText(err), 'error');
  } finally {
    setCardBusy(false);
    if (els && !els.cardCurrent.disabled) els.cardCurrent.focus();
  }
}

/** 选中自定义名片并重画(四角沿用当前的手动调整,和换一张内置名片同一套行为) */
function applyCustomCard(): void {
  if (!doc || !customCard) return;
  selectedCardId = CUSTOM_CARD_ID;
  cardNaturalWidth = customCard.width;
  cardNaturalHeight = customCard.height;
  cardWarpKey = '';
  cardWarped = null;
  cardMask = null;
  cardMaskIndex = -1;
  updateCardSection();
  updateCardPickerSelection();
  renderNow();
}

/* ---------- 自定义名片(上传) ---------- */

/** 打开系统文件选择器:桌面是原生对话框,安卓走系统相册(wry 的 onShowFileChooser)。
 *  accept="image/*"、**不写 capture**(写了安卓会直接跳相机)。 */
function openCustomCardPicker(): void {
  if (!els) return;
  try {
    els.cardFile.value = '';
    els.cardFile.click();
  } catch (err) {
    setStatus('打不开文件选择器:' + errText(err), 'error');
  }
}

/** 把上传的图片预缩到 CUSTOM_CARD_MAX_EDGE:透视采样是按原图逐像素取样,
 *  不缩的话一张 12MP 照片就要在内存里摊 48MB 的 ImageData。 */
function fitCardSource(img: HTMLImageElement): HTMLCanvasElement {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const scale = Math.min(1, CUSTOM_CARD_MAX_EDGE / Math.max(1, Math.max(w, h)));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * scale));
  c.height = Math.max(1, Math.round(h * scale));
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, c.width, c.height);
  }
  return c;
}

/** 接住用户选的图:校验 → 解码 → 预缩 → 直接应用成当前名片。 */
async function useCustomCardFile(file: File | null | undefined): Promise<void> {
  if (!doc || !els || !file) return;
  const name = (file.name || '自定义名片').slice(0, 60);
  const looksImage = /^image\//.test(file.type || '') || /\.(png|jpe?g|webp|bmp|gif)$/i.test(name);
  if (!looksImage) {
    setStatus('这不是图片文件,请选 PNG / JPG / WebP', 'error');
    return;
  }
  if (file.size > CUSTOM_CARD_MAX_BYTES) {
    setStatus('图片太大(' + fmtBytes(file.size) + '),请换一张小于 ' + fmtBytes(CUSTOM_CARD_MAX_BYTES) + ' 的', 'error');
    return;
  }
  setStatus('正在读取名片图片…');
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(url);
    const source = fitCardSource(img);
    /* 换图:先把上一张的对象 URL 收掉,再挂新的 */
    if (customCard) URL.revokeObjectURL(customCard.url);
    customCardSeq += 1;
    customCard = {
      name,
      url,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      source,
      seq: customCardSeq,
    };
    closeCardPicker();
    applyCustomCard();
    setStatus('已应用自定义名片:' + name + '(' + customCard.width + '×' + customCard.height + ',拖四角透视)', 'ok');
  } catch (err) {
    URL.revokeObjectURL(url);
    setStatus('这张图片读不出来:' + errText(err) + '。HEIC 等格式系统解不了,请转成 PNG / JPG 再传', 'error');
  } finally {
    els.cardFile.value = '';
  }
}

/** 丢掉自定义名片(含对象 URL)。重载 PSD / 撤销修改时用:它和换名片是同一级改动。 */
function resetCustomCard(): void {
  if (customCard) URL.revokeObjectURL(customCard.url);
  customCard = null;
  customCardSeq = 0;
  if (els) {
    els.cardFile.value = '';
    updateCustomCardTile();
  }
}

/** 移除自定义名片:选中的话一并回到"没有名片"的干净状态 */
function removeCustomCard(): void {
  if (!customCard) return;
  URL.revokeObjectURL(customCard.url);
  customCard = null;
  updateCustomCardTile();
  if (selectedCardId === CUSTOM_CARD_ID) {
    clearCard();
    setStatus('已移除自定义名片', 'ok');
    return;
  }
  setStatus('已移除自定义名片', 'ok');
}

function clearCard(): void {
  if (!doc || !selectedCardId || cardBusy) return;
  selectedCardId = '';
  cardMode = 'perspective';
  cardQuad = CARD_DEFAULT_QUAD.map((p) => ({ ...p })) as Quad;
  cardBase = baseFromQuad(CARD_DEFAULT_QUAD);
  cardNaturalWidth = 384;
  cardNaturalHeight = 617;
  cardWarpKey = '';
  cardWarped = null;
  updateCardSection();
  updateCardPickerSelection();
  renderNow();
  if (els) els.cardCurrent.focus();
  setStatus('已恢复默认屏幕内容', 'ok');
}

/** "已改" = 与 PSD 原值不同(改回原值就不再算改动,撤销全部与导出都按这个口径)。 */
function markDirty(uid: string): void {
  const tl = doc && doc.textLayers.find((l) => l.uid === uid);
  const st = edits.get(uid);
  if (!tl || !st) return;
  st.dirty = st.text !== tl.text
    || st.color.toLowerCase() !== tl.color.toLowerCase()
    || Math.abs(st.opacity - tl.layerOpacity) > 0.0001;
}

function normalizeHex(raw: string): string {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(raw || '').trim());
  if (!m) return '';
  let h = m[1];
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  return '#' + h.toLowerCase();
}

function currentState(): TextEditState | null {
  if (!selectedUid) return null;
  return edits.get(selectedUid) || null;
}

/* ==================== 载入 ==================== */

function reloadPsd(): void {
  if (loading) return;
  if (doc && (anyEdited() || !!selectedCardId || bgIndex !== DEFAULT_BG_INDEX)) {
    if (!window.confirm('重新载入 PSD 会丢弃当前文字、背景和名片的修改,继续?')) return;
  }
  void loadSample();
}

async function loadSample(): Promise<void> {
  if (loading) return;
  loading = true;
  refreshButtons();
  const seq = ++loadSeq;
  showLoading('正在读取内置示例…', 0);
  try {
    /* 开发态必须绕开 HTTP 缓存:PSD 改完刷新还可能命中旧的 11MB 响应 */
    const dev = import.meta.env.DEV;
    const url = dev ? samplePsdUrl + (samplePsdUrl.includes('?') ? '&' : '?') + 'v=' + Date.now() : samplePsdUrl;
    const buf = await fetchBuffer(url, (p) => {
      if (seq !== loadSeq) return;
      setLoadingProgress(p * 0.6);
    }, dev ? 'no-store' : 'default');
    if (seq !== loadSeq) return;
    parseBuffer(buf, seq);
  } catch (err) {
    if (seq === loadSeq) setStatus('内置示例载入失败:' + errText(err) + '。可以点「重新载入」再试一次。', 'error');
  } finally {
    if (seq === loadSeq) {
      loading = false;
      hideLoading();
      refreshButtons();
    }
  }
}

function parseBuffer(buf: ArrayBuffer, seq: number): void {
  const magic = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
  if (buf.byteLength < 26 || String.fromCharCode(magic[0] || 0, magic[1] || 0, magic[2] || 0, magic[3] || 0) !== '8BPS') {
    setStatus('内置 PSD 无效(文件头不是 8BPS)', 'error');
    return;
  }
  const t0 = performance.now();
  try {
    const next = loadPsdDocument(buf);
    if (seq !== loadSeq) return;
    doc = next;
    edits = createEditMap(doc);
    selectedUid = '';
    bgIndex = DEFAULT_BG_INDEX;
    bgComposed.length = 0;
    customBg = null;
    if (els) els.bgFile.value = '';
    resetCustomCard();
    selectedCardId = '';
    cardMode = 'perspective';
    cardQuad = CARD_DEFAULT_QUAD.map((p) => ({ ...p })) as Quad;
    cardBase = baseFromQuad(CARD_DEFAULT_QUAD);
    cardNaturalWidth = 384;
    cardNaturalHeight = 617;
    cardWarpKey = '';
    cardWarped = null;
    cardTab = 'all';
    if (els) els.pickerSearch.value = '';
    closeCardPicker();
    updateBgUi();
    updateCardSection();
    updateCardPickerSelection();
    applyCardFilter();
    composite.width = doc.width;
    composite.height = doc.height;
    baseScene.width = doc.width;
    baseScene.height = doc.height;
    eSetCanvasSize();
    buildLayerList();
    pickDefaultLayer();
    resetView();
    applyFit();
    renderNow();
    eSetMeta();
    hideResult();
    syncRevealButton();
    setStatus('已载入 ' + doc.width + '×' + doc.height + ' · ' + doc.textLayers.length + ' 个文字图层 · ' + Math.round(performance.now() - t0) + 'ms', 'ok');
  } catch (err) {
    setStatus('解析 PSD 失败:' + errText(err), 'error');
  }
}

function eSetCanvasSize(): void {
  if (!els || !doc) return;
  const c = els.canvas;
  c.width = doc.width;
  c.height = doc.height;
  els.canvasWrap.style.width = doc.width + 'px';
  els.canvasWrap.style.height = doc.height + 'px';
  els.canvasWrap.hidden = false;
  els.empty.hidden = true;
}

function eSetMeta(): void {
  if (!els || !doc) return;
  els.barMeta.textContent = doc.width + '×' + doc.height + ' · ' + doc.textLayers.length + ' 个文字图层 · ' + fmtBytes(doc.bytes);
}

async function fetchBuffer(url: string, onProgress: (p: number) => void, cacheMode: RequestCache = 'default'): Promise<ArrayBuffer> {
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
  for (const c of chunks) { out.set(c, off); off += c.byteLength; }
  return out.buffer;
}

function errText(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  return String(err || '未知错误');
}

/* ==================== 视图:适配 / 缩放 / 平移 ==================== */

/** 适配缩放:contain,按舞台去掉内边距后的可画面算(与动画编辑器同一条公式)。 */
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
  syncSelectionBox();
  updateCardQuad();
}

/** 视图复位:滚轮倍数回 100%、平移归零(= 适应窗口)。 */
function resetView(): void {
  viewZoom = 1;
  viewPanX = 0;
  viewPanY = 0;
  updateViewTransform();
}

/** 以舞台中心为基准缩一档(工具条按钮用)。 */
function zoomBy(factor: number): void {
  if (!doc) return;
  viewZoom = Math.min(50, Math.max(0.05, viewZoom * factor));
  updateViewTransform();
}

/** 选中图层的虚线框画在舞台坐标里(不是画布位图里):
 * 这样无论缩放多少,边框始终是 1.5 个屏幕像素,不会被放大成粗线。 */
function syncSelectionBox(): void {
  if (!els) return;
  const tl = doc && doc.textLayers.find((l) => l.uid === selectedUid);
  if (!doc || !tl) { els.selBox.hidden = true; return; }
  /* 缩放写在 .imged-scale 上,所以它的 rect 才是"画布当前显示出来的矩形";
   * 外层 .imged-canvas-wrap 只负责居中,尺寸一直是文档像素。 */
  const wr = els.scaleLayer.getBoundingClientRect();
  const sr = els.stage.getBoundingClientRect();
  const s = wr.width / Math.max(1, doc.width);
  if (!wr.width) { els.selBox.hidden = true; return; }
  els.selBox.hidden = false;
  els.selBox.style.left = (wr.left - sr.left + tl.left * s) + 'px';
  els.selBox.style.top = (wr.top - sr.top + tl.top * s) + 'px';
  els.selBox.style.width = Math.max(1, (tl.right - tl.left) * s) + 'px';
  els.selBox.style.height = Math.max(1, (tl.bottom - tl.top) * s) + 'px';
}

/** 画面上点一下 → 选中那一层(从最上面往下找:列表里靠上的图层压着靠下的)。
 *  坐标换算用 .imged-scale 的实际矩形,和选中框、画布缩放是同一份几何。 */
function pickLayerAt(clientX: number, clientY: number): void {
  if (!doc || !els) return;
  const wr = els.scaleLayer.getBoundingClientRect();
  if (!wr.width || !wr.height) return;
  const s = wr.width / Math.max(1, doc.width);
  const x = (clientX - wr.left) / s;
  const y = (clientY - wr.top) / s;
  for (let i = doc.textLayers.length - 1; i >= 0; i--) {
    const tl = doc.textLayers[i];
    if (x >= tl.left && x <= tl.right && y >= tl.top && y <= tl.bottom) {
      if (tl.uid !== selectedUid) selectLayer(tl.uid);
      return;
    }
  }
}

/* ==================== 图层列表 / 选中 ==================== */

function buildLayerList(): void {
  if (!els || !doc) return;
  els.list.innerHTML = '';
  layerRefs = new Map();
  els.count.textContent = String(doc.textLayers.length);
  /* 列表按 Photoshop 面板的顺序显示(最上面的图层在最上面),
   * 而 doc.textLayers 是绘制顺序(从下往上),所以这里反着遍历。 */
  const ordered = doc.textLayers.slice().reverse();
  for (const tl of ordered) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'imged-layer';
    btn.dataset.uid = tl.uid;
    btn.innerHTML =
      '<span class="imged-swatch" aria-hidden="true"></span>' +
      '<span class="imged-layer-main"><span class="imged-layer-name"></span><span class="imged-layer-snippet"></span></span>' +
      /* 字号单独一列:以前它挤在第二行里,改过内容后就看不见了 */
      '<span class="imged-layer-size"></span>' +
      '<span class="imged-dirty" hidden>已改</span>';
    const name = btn.querySelector<HTMLElement>('.imged-layer-name') as HTMLElement;
    const snippet = btn.querySelector<HTMLElement>('.imged-layer-snippet') as HTMLElement;
    const size = btn.querySelector<HTMLElement>('.imged-layer-size') as HTMLElement;
    const dirty = btn.querySelector<HTMLElement>('.imged-dirty') as HTMLElement;
    const swatch = btn.querySelector<HTMLElement>('.imged-swatch') as HTMLElement;
    name.textContent = tl.name;
    snippet.textContent = rowMeta(tl, edits.get(tl.uid));
    size.textContent = Math.round(tl.fontSize) + 'px';
    swatch.style.background = tl.color;
    li.appendChild(btn);
    els.list.appendChild(li);
    layerRefs.set(tl.uid, { btn, name, snippet, size, dirty, swatch });
  }
  els.panel.hidden = false;
  if (els.zoom) els.zoom.hidden = false;
  syncLayerCounts();
  /* 面板这一刻才有高度:矮窗口下把场景段收起,图层列表直接拿满 */
  autoCollapseSceneForHeight();
}

/** 面板头的两个读数:图层数 + 「N 处已改」。改过哪几层,不展开也知道。 */
function syncLayerCounts(): void {
  if (!els) return;
  let dirty = 0;
  for (const refs of layerRefs.values()) if (!refs.dirty.hidden) dirty++;
  els.dirtyCount.hidden = dirty === 0;
  els.dirtyCount.textContent = dirty + ' 处已改';
}

function oneLine(s: string): string {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t || '(空)';
}

/** 图层行的第二行:内容与图层名不同时显示内容(方便按文案找图层),
 * 相同时显示"字号 · 透明度"这两个会随编辑变化的读数。 */
function rowMeta(tl: PsdTextLayer, st: TextEditState | undefined): string {
  const text = oneLine(st ? st.text : tl.text);
  if (text !== oneLine(tl.name)) return text;
  /* 内容与图层名一样时,第二行让位给还会随编辑变化的透明度(字号已有独立一列) */
  const pct = Math.round((st ? st.opacity : tl.layerOpacity) * 100);
  return '不透明度 ' + pct + '%';
}

function pickDefaultLayer(): void {
  if (!doc || !doc.textLayers.length) {
    selectedUid = '';
    if (els) els.inspector.hidden = true;
    return;
  }
  /* 默认选字号最大的那个文字图层 —— 结算图里就是「撤离成功」这类标题,
   * 也是用户进来最可能先改的一行。z 序最上面的那一格常常是角落里的小字。 */
  let pick = doc.textLayers[0];
  for (const tl of doc.textLayers) if (tl.fontSize > pick.fontSize) pick = tl;
  selectLayer(pick.uid);
}

function selectLayer(uid: string): void {
  if (!doc || !els) return;
  const tl = doc.textLayers.find((l) => l.uid === uid);
  if (!tl) return;
  selectedUid = uid;
  for (const [key, refs] of layerRefs) refs.btn.classList.toggle('is-selected', key === uid);
  /* 默认选中的是字号最大的标题,它常常在列表靠下的位置:滚到可见处,
   * 否则用户看不到"当前选的是哪一行"。直接按两个矩形算列表自己的 scrollTop。 */
  ensureRowVisible(uid);
  requestAnimationFrame(() => ensureRowVisible(uid));
  const st = edits.get(uid);
  els.inspector.hidden = false;
  els.selName.textContent = tl.name;
  els.textarea.value = st ? st.text : tl.text;
  const color = st ? st.color : tl.color;
  els.color.value = color;
  els.hex.value = color.toUpperCase();
  const pct = Math.round((st ? st.opacity : tl.layerOpacity) * 100);
  els.opacity.value = String(pct);
  els.opacityPct.textContent = pct + '%';
  syncRangeFill(els.opacity);
  els.btnRestore.disabled = !(st && st.dirty);
  syncSelMeta(tl, pct);
  requestRender();
  syncSelectionBox();
}

/** 检查器标题下面那行小读数:字号 + 当前透明度,让"选中的是谁、现在什么状态"一眼可见。 */
function syncSelMeta(tl: PsdTextLayer, pct: number): void {
  if (!els) return;
  els.selMeta.textContent = Math.round(tl.fontSize) + 'px · 不透明度 ' + pct + '%';
}

function ensureRowVisible(uid: string): void {
  if (!els) return;
  const refs = layerRefs.get(uid);
  if (!refs) return;
  const list = els.list;
  const lr = list.getBoundingClientRect();
  const br = refs.btn.getBoundingClientRect();
  if (!lr.height || !br.height) return;
  if (br.top < lr.top) list.scrollTop -= lr.top - br.top + 6;
  else if (br.bottom > lr.bottom) list.scrollTop += br.bottom - lr.bottom + 6;
}

function syncLayerRow(uid: string): void {
  const tl = doc && doc.textLayers.find((l) => l.uid === uid);
  const refs = layerRefs.get(uid);
  const st = edits.get(uid);
  if (!tl || !refs || !st) return;
  refs.snippet.textContent = rowMeta(tl, st);
  refs.size.textContent = Math.round(tl.fontSize) + 'px';
  refs.swatch.style.background = st.color;
  refs.dirty.hidden = !st.dirty;
  refs.btn.classList.toggle('is-dirty', !!st.dirty);
  syncLayerCounts();
}

function refreshDirtyUi(): void {
  if (!els) return;
  for (const [uid] of layerRefs) syncLayerRow(uid);
  syncLayerCounts();
  const anyDirty = anyEdited();
  els.btnReset.disabled = !anyDirty || loading || exporting;
  els.btnRestore.disabled = !(currentState() && currentState()!.dirty);
}

function anyEdited(): boolean {
  if (bgIndex !== DEFAULT_BG_INDEX) return true;
  if (selectedCardId) return true;
  for (const st of edits.values()) if (st.dirty) return true;
  return false;
}

/* ==================== 绘制 ==================== */

function requestRender(): void {
  if (rafId) return;
  rafId = requestAnimationFrame(() => {
    rafId = 0;
    renderNow();
  });
}

function renderNow(): void {
  if (!doc || !els || !baseSceneCtx || !compositeCtx) return;
  if (baseScene.width !== doc.width || baseScene.height !== doc.height) {
    baseScene.width = doc.width;
    baseScene.height = doc.height;
  }
  /* 先画不含名片的底层场景;名片单独画在最上层,拖动/缩放时只重画这一步。 */
  renderDocument(doc, {
    ctx: baseSceneCtx,
    edits,
    background: activeBackground(),
    /* 屏幕挖孔的抗锯齿边会留下半透明像素;垫黑底,导出的 PNG 才是整幅不透明场景 */
    backgroundFill: '#000',
  });
  compositeCtx.clearRect(0, 0, doc.width, doc.height);
  compositeCtx.drawImage(baseScene, 0, 0);
  drawCardTo(compositeCtx);
  blitComposite();
  syncSelectionBox();
  syncCardUi();
}

/* ==================== 改动 / 复位 ==================== */

function restoreSelected(): void {
  if (!doc || !selectedUid) return;
  const tl = doc.textLayers.find((l) => l.uid === selectedUid);
  if (!tl) return;
  edits.set(selectedUid, { text: tl.text, color: tl.color, opacity: tl.layerOpacity, dirty: false });
  selectLayer(selectedUid);
  refreshDirtyUi();
  requestRender();
}

function resetAll(): void {
  if (!doc) return;
  edits = createEditMap(doc);
  /* 撤销 = 连自定义背景一起丢:它和换背景、换名片是同一级改动,留着就自相矛盾 */
  bgIndex = DEFAULT_BG_INDEX;
  customBg = null;
  bgComposed.length = 0;
  resetCustomCard();
  if (els) els.bgFile.value = '';
  selectedCardId = '';
  cardMode = 'perspective';
  cardQuad = CARD_DEFAULT_QUAD.map((p) => ({ ...p })) as Quad;
  cardBase = baseFromQuad(CARD_DEFAULT_QUAD);
  cardNaturalWidth = 384;
  cardNaturalHeight = 617;
  cardWarpKey = '';
  cardWarped = null;
  updateBgUi();
  updateCardSection();
  updateCardPickerSelection();
  refreshDirtyUi();
  const keep = selectedUid || (doc.textLayers.length ? doc.textLayers[doc.textLayers.length - 1].uid : '');
  if (keep) selectLayer(keep);
  requestRender();
  setStatus('已撤销全部修改');
}

/* ==================== 导出 ==================== */

async function exportImage(): Promise<void> {
  if (!doc || exporting || loading) return;
  /* 手机 / 平板上没有主进程落盘桥,<a download> 在 Android WebView 里也不会真正写文件。
   * 导航轨在手机端本来也不出现这一格;这里只把原因说清楚。 */
  if (!downloadBridge() && document.documentElement.dataset.ui === 'mobile') {
    setStatus('图片编辑器目前只在桌面版支持导出,手机端请用桌面版处理', 'error');
    return;
  }
  hideResult();
  setStatus('');
  exporting = true;
  setExporting(true);
  refreshButtons();
  const name = 'settlement-' + stamp() + '.png';
  try {
    const canvas = renderToCanvas(doc, edits, activeBackground(), '#000');
    const exportCtx = canvas.getContext('2d');
    if (exportCtx) drawCardTo(exportCtx);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('canvas.toBlob 返回空');
    lastExport = await saveBlob(blob, name);
    syncRevealButton();
    showResult('ok');
  } catch (err) {
    showResult('error', errText(err));
  } finally {
    exporting = false;
    setExporting(false);
    refreshButtons();
  }
}

type SaveResponse = { mode?: string; name?: string; path?: string; entry?: { id?: string } };
type DownloadBridge = {
  save: (n: string, b: Uint8Array) => Promise<SaveResponse | null>;
  /** 在资源管理器里定位某条下载记录(空字符串 = 只打开下载目录) */
  reveal?: (id?: string) => Promise<boolean>;
};
type DesktopBridge = { revealFile?: (path: string) => Promise<boolean> };

/** 桌面客户端的主进程落盘桥(window.dfaeDownloads,见 electron/preload.cjs)。 */
function downloadBridge(): DownloadBridge | null {
  const b = (window as unknown as { dfaeDownloads?: Partial<DownloadBridge> }).dfaeDownloads;
  return b && typeof b.save === 'function' ? (b as DownloadBridge) : null;
}

function desktopBridge(): DesktopBridge | null {
  const d = (window as unknown as { dfaeDesktop?: Partial<DesktopBridge> }).dfaeDesktop;
  return d && typeof d.revealFile === 'function' ? (d as DesktopBridge) : null;
}

/** 落盘:桌面客户端交给主进程(进下载列表、可用"定位");其余走浏览器下载。 */
async function saveBlob(blob: Blob, filename: string): Promise<SaveResult> {
  const bridge = downloadBridge();
  if (bridge) {
    try {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const res = await bridge.save(filename, bytes);
      if (res && res.mode === 'auto') {
        return { name: res.name || filename, id: res.entry?.id, path: res.path, size: blob.size };
      }
    } catch {
      /* 主进程落盘失败就退回普通下载,不要停在"导出成功但没有文件" */
    }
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

/* ---------- 导出结果卡 / 打开保存位置 ---------- */

function setExporting(on: boolean): void {
  if (!els) return;
  els.btnPng.classList.toggle('is-loading', on);
  els.btnPng.setAttribute('aria-busy', on ? 'true' : 'false');
  els.btnPngText.textContent = on ? '正在导出…' : '导出 PNG';
  els.btnPng.setAttribute('aria-label', on ? '正在导出 PNG' : '导出 PNG');
}

/** 上一次导出是否留下了可定位的文件,并且当前外壳具备"打开文件夹/定位文件"的能力。 */
function canRevealLast(): boolean {
  if (!lastExport || (!lastExport.id && !lastExport.path)) return false;
  const b = downloadBridge();
  const d = desktopBridge();
  return !!(b && typeof b.reveal === 'function') || !!(d && typeof d.revealFile === 'function');
}

function syncRevealButton(): void {
  if (!els) return;
  const can = canRevealLast();
  els.btnReveal.hidden = !can;
  els.resultReveal.hidden = !can;
}

async function revealSaved(): Promise<void> {
  if (!lastExport) return;
  const b = downloadBridge();
  const d = desktopBridge();
  try {
    if (lastExport.id && b && typeof b.reveal === 'function') {
      await b.reveal(lastExport.id);
      return;
    }
    if (lastExport.path && d && typeof d.revealFile === 'function') {
      await d.revealFile(lastExport.path);
      return;
    }
    if (b && typeof b.reveal === 'function') {
      await b.reveal('');
      return;
    }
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
  const where = canRevealLast() ? '已保存到下载文件夹' : '已通过浏览器下载';
  els.resultNote.textContent = ok
    ? where + (lastExport && lastExport.size ? ' · ' + fmtBytes(lastExport.size) : '')
    : (message || '未知错误');
  els.resultRetry.hidden = ok;
  syncRevealButton();
  /* 失败结果不提供"打开文件夹":它指向的是上一次成功的文件,会误导 */
  if (!ok) els.resultReveal.hidden = true;
  /* 视觉卡片是 region;读屏播报走独立的 live 区域(卡片里带按钮,不适合 role=status) */
  els.live.textContent = ok
    ? 'PNG 已导出:' + (lastExport ? lastExport.name : '') + '。' + els.resultNote.textContent
    : '导出失败:' + (message || '未知错误');
}

function hideResult(): void {
  if (els) els.result.hidden = true;
}

/* ==================== 状态 / 加载层 ==================== */

function refreshButtons(): void {
  if (!els) return;
  const hasDoc = !!doc;
  const blocked = loading || exporting || cardBusy;
  els.btnPng.disabled = !hasDoc || blocked;
  els.btnReset.disabled = !hasDoc || blocked || !anyEdited();
  els.btnRestore.disabled = blocked || !(currentState() && currentState()!.dirty);
  els.cardCurrent.disabled = !hasDoc || blocked;
  els.cardClear.disabled = !hasDoc || blocked;
  els.cardResetRect.disabled = !hasDoc || blocked || !selectedCardId;
  for (const b of els.mount.querySelectorAll<HTMLButtonElement>('[data-imged="sample"], [data-imged="reload-psd"]')) b.disabled = blocked;
}

function showLoading(text: string, progress: number): void {
  if (!els) return;
  els.loading.hidden = false;
  els.loadingText.textContent = text;
  els.progressBar.hidden = progress <= 0;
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
  /* 普通提示 6 秒后淡出;失败信息留着(用户要能看到原因) */
  if (kind !== 'error') {
    statusTimer = window.setTimeout(() => {
      if (els) els.status.hidden = true;
    }, 6000);
  }
}
