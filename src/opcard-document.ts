/* ============================================================================
 * 干员名片文档模型(src/opcard-document.ts)
 * ---------------------------------------------------------------------------
 * 在 psd-document 的通用树之上,把 pictures/card/card.psd 里那套命名约定翻译成
 * 编辑器认识的结构:背景 / 封号底图 / 封号图标 / 三个徽章 / 两个状态分组 / 文字图层。
 *
 * 只做识别,不做绘制:渲染仍然交给 psd-document.renderDocument(),
 * 干员名片页把"显隐、换图、缩放"写进 NodeOverride 表即可。
 *
 * 识别规则(改 PSD 后如果这里认不出来,先来这里对名字):
 *   Card_*                 整幅背景(896×1440)
 *   Title_RegionBase_*     称号底图(那根横条)
 *   Title_RegionIcon_*     称号图标(右侧菱形)
 *   Badge_*                徽章,按 x 从左到右
 *   正常状态 / 副标题状态   互斥的两组文案(PSD 里默认显示"副标题状态")
 * ========================================================================== */
import { loadPsdDocument, type PsdDocument, type PsdNode, type PsdTextLayer } from './psd-document';

export type Rect = { left: number; top: number; right: number; bottom: number };

export type OpcardTextLayer = PsdTextLayer & {
  /** 所属状态分组的节点 id(不在分组里的文字为 undefined) */
  groupId?: string;
  /** 所在分组的可读名字(正常状态 / 副标题状态);顶层文字为 '' */
  groupName: string;
};

export type OpcardDocument = {
  psd: PsdDocument;
  width: number;
  height: number;
  bytes: number;
  /** 背景图层(整幅那张) */
  backgroundId: string;
  /** 图层名,与 DFAsset 的素材 id 对得上(默认背景 = Card_Ma3HC_5g_4 那张) */
  backgroundName: string;
  titleBaseName: string;
  titleIconName: string;
  /** 三个徽章的图层名(= BadgeSprites 里的素材名),从左到右 */
  badgeNames: string[];
  /** 称号底图 / 称号图标 */
  titleBaseId: string;
  titleIconId: string;
  /** 三个徽章,从左到右 */
  badgeIds: string[];
  badgeRects: Rect[];
  /** 互斥的两个状态分组 */
  normalGroupId: string;
  subtitleGroupId: string;
  /** 全部文字图层(绘制顺序) */
  texts: OpcardTextLayer[];
  /** 节点 id → 节点(查边界 / 名字用) */
  nodes: Map<string, PsdNode>;
};

const BACKGROUND_RE = /^Card_/i;
const TITLE_BASE_RE = /^Title_RegionBase_/i;
const TITLE_ICON_RE = /^Title_RegionIcon_/i;
const BADGE_RE = /^Badge_/i;
const NORMAL_GROUP = '正常状态';
const SUBTITLE_GROUP = '副标题状态';

type Found = {
  background: PsdNode[];
  titleBase: PsdNode[];
  titleIcon: PsdNode[];
  badges: PsdNode[];
  normal?: PsdNode;
  subtitle?: PsdNode;
  nodes: Map<string, PsdNode>;
  texts: OpcardTextLayer[];
  textGroup: Map<string, { id: string; name: string }>;
};

function walk(nodes: PsdNode[], found: Found, group?: { id: string; name: string }): void {
  for (const node of nodes) {
    found.nodes.set(node.id, node);
    if (node.group && node.children) {
      if (node.name === NORMAL_GROUP) found.normal = found.normal || node;
      if (node.name === SUBTITLE_GROUP) found.subtitle = found.subtitle || node;
      const own = node.name === NORMAL_GROUP || node.name === SUBTITLE_GROUP
        ? { id: node.id, name: node.name }
        : group;
      walk(node.children, found, own);
      continue;
    }
    if (node.textLayer) {
      found.texts.push({
        ...node.textLayer,
        groupId: group ? group.id : undefined,
        groupName: group ? group.name : '',
      });
      if (group) found.textGroup.set(node.textLayer.uid, group);
    }
    if (BACKGROUND_RE.test(node.name)) found.background.push(node);
    if (TITLE_BASE_RE.test(node.name)) found.titleBase.push(node);
    if (TITLE_ICON_RE.test(node.name)) found.titleIcon.push(node);
    if (BADGE_RE.test(node.name)) found.badges.push(node);
  }
}

export function loadOpcardDocument(buffer: ArrayBuffer): OpcardDocument {
  const psd = loadPsdDocument(buffer);
  const found: Found = {
    background: [], titleBase: [], titleIcon: [], badges: [],
    nodes: new Map(), texts: [], textGroup: new Map(),
  };
  walk(psd.root, found);

  /* 背景要"整幅":PSD 里可能还有别的小 Card_ 图层,取盖住画布的那一张 */
  const bg = found.background.find((n) => n.left <= 0 && n.top <= 0 && n.right >= psd.width && n.bottom >= psd.height)
    || found.background[0];
  if (!bg) throw new Error('card.psd 里没找到背景图层(Card_*)');
  const titleBase = found.titleBase[0];
  if (!titleBase) throw new Error('card.psd 里没找到称号底图(Title_RegionBase_*)');
  const titleIcon = found.titleIcon[0];
  if (!titleIcon) throw new Error('card.psd 里没找到称号图标(Title_RegionIcon_*)');
  if (!found.normal || !found.subtitle) throw new Error('card.psd 里缺「正常状态」/「副标题状态」分组');

  const badges = found.badges.slice().sort((a, b) => a.left - b.left);

  return {
    psd,
    width: psd.width,
    height: psd.height,
    bytes: psd.bytes,
    backgroundId: bg.id,
    backgroundName: bg.name,
    titleBaseId: titleBase.id,
    titleBaseName: titleBase.name,
    titleIconId: titleIcon.id,
    titleIconName: titleIcon.name,
    badgeIds: badges.map((n) => n.id),
    badgeNames: badges.map((n) => n.name),
    badgeRects: badges.map((n) => ({ left: n.left, top: n.top, right: n.right, bottom: n.bottom })),
    normalGroupId: found.normal.id,
    subtitleGroupId: found.subtitle.id,
    texts: found.texts,
    nodes: found.nodes,
  };
}

/** 某个文字图层当前"实际可见吗"(自己没藏、且所在分组也没藏、且状态分组是当前那一组) */
export function textVisible(doc: OpcardDocument, tl: OpcardTextLayer, state: 'normal' | 'subtitle', ownHidden: boolean): boolean {
  if (ownHidden) return false;
  if (tl.groupId) {
    const wanted = state === 'normal' ? doc.normalGroupId : doc.subtitleGroupId;
    if (tl.groupId !== wanted) return false;
  }
  return true;
}
