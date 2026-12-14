/* ============================================================================
 * 手机端可拖拽底部编辑区(src/mobile-sheet.ts)
 * ---------------------------------------------------------------------------
 * 结算图(.imged-panel)与干员名片(.opcard-panel)共用同一份实现与同一套样式
 * (image-page.css 的 .imged-m-grip / .imged-m-chips / .imged-m-chip):
 *   · 面板顶部 22px 拉条:上拖展开、下拖收起、轻点在手风琴最小档与半开之间切换、
 *     上下方向键换档(role=separator);吸附档位:最小 / 半开 / 展开;
 *   · 拉条下面一行吸顶 chips:点一格滚到对应分区,滚动时高亮当前分区;
 *   · 面板高度写在自己的 `--imged-sheet` 上(不碰 <html>);
 *   · 横屏(高度 ≤619px)面板停靠右侧:拉条隐藏、高度交回 CSS;chips 仍显示。
 * ========================================================================== */

export const MOBILE_SHEET_MQ = '(max-width: 720px), (orientation: landscape) and (max-height: 619px)';
export const MOBILE_DOCKED_MQ = '(orientation: landscape) and (max-height: 619px)';

export interface MobileSheetOptions {
  panel: HTMLElement;
  grip: HTMLElement;
  chips: HTMLElement | null;
  /** chip 选择器与 data 键名:结算图 [data-imged-jump]/imgedJump,干员名片 [data-opcard-jump]/opcardJump */
  chipSelector: string;
  chipKey: 'imgedJump' | 'opcardJump';
  /** 某个 chip 对应的分区节点(随折叠 / 分区切换变化,所以传函数) */
  targetOf: (key: string) => HTMLElement | null;
  /** 点 chip 之后、滚动之前(结算图:展开被折叠的场景段;干员名片:切到对应素材分区) */
  onJump?: (key: string) => void;
  /** 面板高度变化后重算画布适配(结算图 updateViewTransform / 干员名片 applyFit) */
  onResize?: () => void;
  /** 滚动时是否按分区位置高亮 chip;干员名片的 chip 同时是分区开关,由它自己维护,传 false */
  syncActive?: boolean;
}

export interface MobileSheetController {
  /** 布局变化时由调用方调用(与原来结算图 setupMobileLayout 的 apply 同一时机) */
  apply(mobile: boolean, docked: boolean): void;
  /** 只更新 chip 高亮(干员名片切 tab 时用) */
  setActive(key: string): void;
}

export function setupMobileSheet(opts: MobileSheetOptions): MobileSheetController {
  const { panel, grip, chips, chipSelector, chipKey, targetOf, onJump, onResize, syncActive = true } = opts;
  const mq = window.matchMedia(MOBILE_SHEET_MQ);
  const dockedMq = window.matchMedia(MOBILE_DOCKED_MQ);
  const chipButtons = chips ? [...chips.querySelectorAll<HTMLButtonElement>(chipSelector)] : [];
  const fireResize = (): void => { if (onResize) requestAnimationFrame(onResize); };

  const setActive = (key: string): void => {
    for (const b of chipButtons) b.setAttribute('aria-current', b.dataset[chipKey] === key ? 'true' : 'false');
  };
  const syncChips = (): void => {
    if (!syncActive || !chips || panel.hidden) return;
    /* 面板在数据载入前是 hidden:这时所有分区 rect 都是 0,会把最后一格误判成当前项 */
    const top = panel.getBoundingClientRect().top + grip.offsetHeight + chips.offsetHeight + 12;
    let current = chipButtons[0] ? chipButtons[0].dataset[chipKey] || '' : '';
    for (const b of chipButtons) {
      const t = targetOf(b.dataset[chipKey] || '');
      if (t && t.getBoundingClientRect().top <= top) current = b.dataset[chipKey] || current;
    }
    setActive(current);
  };

  /* ---------- 可拖拽 / 可折叠的编辑区 ---------- */
  let snapIdx = 1;
  const sheetSnaps = (): number[] => {
    const body = panel.parentElement;
    const avail = body ? body.clientHeight : window.innerHeight;
    const peek = Math.round(Math.min(104, Math.max(80, avail * 0.16)));
    const half = Math.round(Math.max(peek + 110, avail * 0.42));
    const full = Math.round(Math.max(half + 60, avail * 0.72));
    return [peek, Math.min(half, Math.max(peek + 90, avail - 140)), Math.min(full, Math.max(peek + 140, avail - 96))];
  };
  const applySheet = (px: number, animate: boolean): void => {
    panel.style.setProperty('--imged-sheet', Math.round(px) + 'px');
    grip.setAttribute('aria-valuenow', String(Math.round(px)));
    panel.classList.toggle('is-snapping', animate);
    if (animate) window.setTimeout(() => panel.classList.remove('is-snapping'), 260);
    /* 面板高度变了,舞台跟着变高/变矮;画布要按新的舞台重新 contain */
    fireResize();
  };
  const clearSheet = (): void => {
    panel.style.removeProperty('--imged-sheet');
    panel.classList.remove('is-snapping', 'is-dragging');
    grip.removeAttribute('aria-valuenow');
    fireResize();
  };
  const snapTo = (idx: number, animate: boolean): void => {
    const list = sheetSnaps();
    snapIdx = Math.max(0, Math.min(list.length - 1, idx));
    grip.setAttribute('aria-valuemax', String(list[list.length - 1]));
    grip.setAttribute('aria-valuemin', String(list[0]));
    applySheet(list[snapIdx], animate);
  };

  type GripDrag = { id: number; startY: number; startH: number; startT: number; lastY: number; lastT: number; v: number; moved: boolean; list: number[] };
  let gripDrag: GripDrag | null = null;
  grip.addEventListener('pointerdown', (ev) => {
    if (!mq.matches || dockedMq.matches) return;
    ev.preventDefault();
    ev.stopPropagation();
    try { grip.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
    gripDrag = {
      id: ev.pointerId,
      startY: ev.clientY,
      startH: panel.getBoundingClientRect().height,
      startT: performance.now(),
      lastY: ev.clientY,
      lastT: performance.now(),
      v: 0,
      moved: false,
      list: sheetSnaps(),
    };
    panel.classList.add('is-dragging');
    panel.classList.remove('is-snapping');
  });
  grip.addEventListener('pointermove', (ev) => {
    const d = gripDrag;
    if (!d || ev.pointerId !== d.id) return;
    ev.preventDefault();
    const now = performance.now();
    if (Math.abs(ev.clientY - d.startY) > 5) d.moved = true;
    if (now > d.lastT) d.v = (ev.clientY - d.lastY) / (now - d.lastT);
    d.lastY = ev.clientY;
    d.lastT = now;
    const lo = d.list[0] - 36;
    const hi = d.list[d.list.length - 1] + 36;
    const h = Math.max(lo, Math.min(hi, d.startH + (d.startY - ev.clientY)));
    panel.style.setProperty('--imged-sheet', Math.round(h) + 'px');
    grip.setAttribute('aria-valuenow', String(Math.round(h)));
    fireResize();
  });
  const endGrip = (ev: PointerEvent): void => {
    const d = gripDrag;
    if (!d || ev.pointerId !== d.id) return;
    gripDrag = null;
    panel.classList.remove('is-dragging');
    try { grip.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
    /* 没位移 = 点按:直接在手风琴最小档与半开之间切换,触屏比双击可靠 */
    if (!d.moved && performance.now() - d.startT < 450) {
      snapTo(snapIdx === 0 ? 1 : 0, true);
      return;
    }
    const list = sheetSnaps();
    const cur = panel.getBoundingClientRect().height;
    let best = 0;
    for (let i = 1; i < list.length; i++) if (Math.abs(list[i] - cur) < Math.abs(list[best] - cur)) best = i;
    /* 往上甩直接再开一档,往下甩退一档:只按距离判会让"想展开"弹回原处 */
    if (d.v < -0.35) best = Math.min(list.length - 1, Math.max(best, snapIdx + 1));
    else if (d.v > 0.35) best = Math.max(0, Math.min(best, snapIdx - 1));
    snapTo(best, true);
  };
  grip.addEventListener('pointerup', endGrip);
  grip.addEventListener('pointercancel', endGrip);
  grip.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowUp') { snapTo(snapIdx - 1, true); ev.preventDefault(); }
    if (ev.key === 'ArrowDown') { snapTo(snapIdx + 1, true); ev.preventDefault(); }
  });

  for (const btn of chipButtons) {
    btn.addEventListener('click', () => {
      /* 编辑区收成一条时,点分区先展开再跳 */
      const key = btn.dataset[chipKey] || '';
      if (mq.matches && !dockedMq.matches && panel.getBoundingClientRect().height <= sheetSnaps()[0] + 8) {
        snapTo(1, true);
      }
      if (onJump) onJump(key);
      const target = targetOf(key);
      if (!target) return;
      if (syncActive) setActive(key);
      const panelRect = panel.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      panel.scrollTo({
        top: panel.scrollTop + targetRect.top - panelRect.top - grip.offsetHeight - (chips ? chips.offsetHeight : 0) - 4,
        behavior: reduce ? 'auto' : 'smooth',
      });
    });
  }
  if (chips) {
    panel.addEventListener('scroll', () => {
      if (mq.matches) requestAnimationFrame(syncChips);
    }, { passive: true });
  }

  window.addEventListener('resize', () => {
    if (!mq.matches) return;
    if (dockedMq.matches) clearSheet();
    else snapTo(snapIdx, false);
  });

  const apply = (mobile: boolean, docked: boolean): void => {
    if (chips) chips.hidden = !mobile;
    grip.hidden = !mobile || docked;
    if (!mobile || docked) clearSheet();
    else snapTo(snapIdx, false);
    if (mobile) syncChips();
  };
  return { apply, setActive };
}
