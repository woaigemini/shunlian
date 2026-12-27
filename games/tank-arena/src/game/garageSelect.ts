/**
 * 战斗前「选择出战坦克」界面
 *
 * 【交互】
 * - 遮罩式选择面板：列出当前出战车库的 6 台坦克（轻 / 装甲 ×3 + 中型 ×2 + 重型 ×1）；
 * - 点击卡片选择，展示底盘 / 主副武器 / 探测器 / DPS / 极速 / 正面防御；
 * - 点击「驾驶此车出击」生成并锁定本场车库快照，回调交给 beta 入口创建战斗；
 * - 支持方向键切换焦点，Enter / 空格选择，Esc 不响应（必须选一台才能开始战斗）。
 *
 * 【美术】
 * - 背景 / 卡片 / 锁定过场全部由 src/garageArt 的 Canvas 程序化绘制；
 * - 不使用任何音效与外部美术资源，确认时播放约 1.05s 的「GARAGE LOCKED」锁定动画。
 *
 * 【边界】
 * - 只负责 UI 与用户确认，锁定快照的生成 / 校验由 src/game/garageBattle.ts 完成；
 * - 预览图直接使用游戏真实美术函数（底盘 / 转盘 / 武器 / 探测器）。
 */

import './garageSelect.css';

import { CHASSIS_MODELS } from '../chassis/chassisModel';
import { paintChassis, paintTurretPlatform } from '../chassis/chassisTexture';
import { DETECTOR_ART_MODELS, paintDetectorOnPlatform } from '../detectorArt';
import { WEAPON_CATALOG } from '../weapons/catalog';
import { paintWeapon } from '../weapons/weaponTexture';
import { assembleUnit } from '../unit';
import {
  GARAGE_ART_MODEL,
  GARAGE_ART_SLOT_ACCENT,
  garageArtCardSeed,
  paintGarageBackdrop,
  paintGarageCardFx,
  paintGarageLockFx,
} from '../garageArt';
import {
  GARAGE_SLOTS,
  defaultSlotConfig,
  garageSlotToBlueprint,
  garageSummaryText,
  type GaragePreset,
  type GarageSlotConfig,
  type GarageSlotSpec,
} from '../garage/garageModel';
import { createBattleGarageLock, type BattleGarageLock } from './garageBattle';

export interface GarageSelectOptions {
  garage: GaragePreset;
  /** 本场战斗会话 ID（写入锁定快照） */
  battleId: string;
  /** 默认高亮的车位（来自菜单 URL 配装匹配；null / 不存在时回退第一个可用车位） */
  preselectSlotId?: string | null;
  /** 战场名称，仅用于顶部信息展示 */
  mapName?: string;
  /** 确认出击。回调成功返回后选择界面关闭；抛错则保留界面并显示原因 */
  onConfirm: (lock: BattleGarageLock) => void;
}

interface GarageSlotEntry {
  slot: GarageSlotSpec;
  config: GarageSlotConfig;
  assembled: ReturnType<typeof assembleUnit>;
  compatible: boolean;
}

const DETECTOR_NAME: Readonly<Record<GarageSlotConfig['detector'], string>> = {
  infrared: DETECTOR_ART_MODELS.infrared.name,
  radar: DETECTOR_ART_MODELS.radar.name,
};

/**
 * 单台坦克缩略图：车体 → 转动平台 → 探测器 → 主武器 → 副武器
 * （全部走真实美术）。
 */
function drawGarageTank(canvas: HTMLCanvasElement, config: GarageSlotConfig): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);

  const glow = ctx.createRadialGradient(width / 2, height / 2, 8, width / 2, height / 2, width * 0.6);
  glow.addColorStop(0, 'rgba(56, 189, 248, 0.13)');
  glow.addColorStop(1, 'rgba(7, 12, 23, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  const cx = width / 2;
  const cy = height / 2;
  const scale = Math.min(width / 176, height / 104);
  const model = CHASSIS_MODELS[config.chassis];
  const mainIface = model.interfaces[0];

  paintChassis(ctx, config.chassis, {
    centerX: cx,
    centerY: cy,
    scale,
    rotation: 0,
    includePlatform: false,
  });
  paintTurretPlatform(ctx, config.chassis, {
    centerX: cx,
    centerY: cy,
    scale,
    rotation: 0,
    platformRotation: 0,
  });
  paintDetectorOnPlatform(ctx, config.chassis, config.detector, {
    centerX: cx,
    centerY: cy,
    scale,
    rotation: 0,
    platformRotation: 0,
    glow: 0.9,
  });
  paintWeapon(ctx, config.weapon, {
    centerX: cx + mainIface.x * scale,
    centerY: cy + mainIface.y * scale,
    scale,
    rotation: -0.14,
    recoil: 0,
  });

  const subIface = config.secondaryWeapon ? model.interfaces[1] : undefined;
  if (config.secondaryWeapon && subIface) {
    paintWeapon(ctx, config.secondaryWeapon, {
      centerX: cx + subIface.x * scale,
      centerY: cy + subIface.y * scale,
      scale: scale * subIface.sizeScale,
      rotation: -0.14,
      recoil: 0,
    });
  }
}

function buildEntries(garage: GaragePreset): GarageSlotEntry[] {
  const entries: GarageSlotEntry[] = [];
  for (const slot of GARAGE_SLOTS) {
    const config = garage.slots[slot.id] ?? defaultSlotConfig(slot.id);
    const assembled = assembleUnit(garageSlotToBlueprint(garage, slot.id));
    entries.push({ slot, config, assembled, compatible: assembled.compatible });
  }
  return entries;
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 在指定遮罩容器中展示车库选择界面。
 * 容器需由页面提供（beta.html 的 #garage-select-overlay），函数负责填充与显隐。
 */
export function showGarageSelect(container: HTMLElement, options: GarageSelectOptions): void {
  container.replaceChildren();
  container.hidden = false;
  document.body.classList.add('garage-select-open');

  const entries = buildEntries(options.garage);
  const preselectedSlotId =
    options.preselectSlotId && entries.some((entry) => entry.slot.id === options.preselectSlotId)
      ? options.preselectSlotId
      : null;
  let selectedSlotId =
    preselectedSlotId ?? entries.find((entry) => entry.compatible)?.slot.id ?? entries[0]?.slot.id ?? '';

  const panel = document.createElement('div');
  panel.className = 'garage-select-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'garage-select-title');

  // 背景美术画布：绝对定位在面板内容之下
  const backdrop = document.createElement('canvas');
  backdrop.className = 'garage-select-backdrop';
  backdrop.setAttribute('aria-hidden', 'true');
  panel.appendChild(backdrop);

  const header = document.createElement('header');
  header.className = 'garage-select-head';
  const kicker = document.createElement('span');
  kicker.className = 'garage-select-kicker';
  kicker.textContent = 'PRE-BATTLE · 车库出战';
  const title = document.createElement('h2');
  title.className = 'garage-select-title';
  title.id = 'garage-select-title';
  title.textContent = '选择本场出战坦克';
  const description = document.createElement('p');
  description.className = 'garage-select-desc';
  const mapText = options.mapName ? ` · 战场 ${options.mapName}` : '';
  description.textContent = `车库「${options.garage.name}」· ${garageSummaryText(options.garage)}${mapText}`;
  const lockHint = document.createElement('p');
  lockHint.className = 'garage-select-lock';
  lockHint.textContent =
    '确认出击后本场车库锁定：战斗中不可换车，下一场战斗可重新选择。';
  header.append(kicker, title, description, lockHint);

  const grid = document.createElement('div');
  grid.className = 'garage-select-grid';

  const confirmBtn = document.createElement('button');
  confirmBtn.type = 'button';
  confirmBtn.className = 'garage-select-confirm';
  confirmBtn.disabled = true;

  const status = document.createElement('p');
  status.className = 'garage-select-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  const cards = new Map<string, HTMLButtonElement>();
  const cardFxCanvases = new Map<string, HTMLCanvasElement>();
  let hoveredSlotId: string | null = null;
  let locking = false;

  function syncSelection(): void {
    const entry = entries.find((item) => item.slot.id === selectedSlotId);
    for (const [slotId, card] of cards) {
      const active = slotId === selectedSlotId;
      card.classList.toggle('is-selected', active);
      card.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    if (!entry) {
      confirmBtn.disabled = true;
      confirmBtn.textContent = '没有可出战的坦克';
      return;
    }
    const mainWeapon = WEAPON_CATALOG[entry.config.weapon].name;
    const secondary = entry.config.secondaryWeapon ? ` + ${WEAPON_CATALOG[entry.config.secondaryWeapon].name}` : '';
    confirmBtn.disabled = !entry.compatible || locking;
    confirmBtn.textContent = entry.compatible
      ? `驾驶「${CHASSIS_MODELS[entry.config.chassis].name} · ${mainWeapon}${secondary}」出击`
      : '该车位配装不合规，请返回坦克库调整';
    status.textContent = '';
  }

  function selectSlot(slotId: string): void {
    if (locking) return;
    const entry = entries.find((item) => item.slot.id === slotId);
    if (!entry) return;
    selectedSlotId = slotId;
    syncSelection();
    cards.get(slotId)?.focus();
  }

  for (const entry of entries) {
    const { slot, config, assembled } = entry;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'garage-select-card';
    card.dataset.slot = slot.id;
    card.style.setProperty('--slot-accent', GARAGE_ART_SLOT_ACCENT[slot.klass]);
    card.disabled = !entry.compatible;
    card.title = entry.compatible ? `选择 ${slot.label} 出战` : '该车位配装不合规，无法出战';

    const fxCanvas = document.createElement('canvas');
    fxCanvas.className = 'garage-select-card-fx';
    fxCanvas.width = 360;
    fxCanvas.height = 260;
    fxCanvas.setAttribute('aria-hidden', 'true');
    card.appendChild(fxCanvas);
    cardFxCanvases.set(slot.id, fxCanvas);

    const head = document.createElement('div');
    head.className = 'garage-select-card-head';
    const slotLabel = document.createElement('span');
    slotLabel.className = 'garage-select-slot';
    slotLabel.textContent = slot.label;
    const classTag = document.createElement('span');
    classTag.className = 'garage-select-class';
    classTag.textContent = slot.klassLabel;
    head.append(slotLabel, classTag);

    const canvas = document.createElement('canvas');
    canvas.className = 'garage-select-card-tank';
    canvas.width = 220;
    canvas.height = 130;
    canvas.setAttribute('aria-hidden', 'true');
    drawGarageTank(canvas, config);

    const info = document.createElement('div');
    info.className = 'garage-select-card-info';
    const name = document.createElement('strong');
    name.className = 'garage-select-card-name';
    name.textContent = CHASSIS_MODELS[config.chassis].name;
    const loadout = document.createElement('span');
    loadout.className = 'garage-select-card-loadout';
    const secondary = config.secondaryWeapon ? ` + ${WEAPON_CATALOG[config.secondaryWeapon].name}` : '';
    loadout.textContent = `${WEAPON_CATALOG[config.weapon].name}${secondary} · ${DETECTOR_NAME[config.detector]}`;
    const stats = document.createElement('small');
    stats.className = 'garage-select-card-stats';
    const summary = assembled.summary;
    const dps = summary.totalSustainedDps.toFixed(0);
    const speed = summary.maxSpeed.toFixed(2);
    const defense = summary.frontDefense.toFixed(0);
    stats.textContent = `DPS ${dps} · 极速 ${speed} 格/s · DEF ${defense}`;
    info.append(name, loadout, stats);

    if (!entry.compatible) {
      const warning = document.createElement('span');
      warning.className = 'garage-select-card-warning';
      warning.textContent = '配装不合规';
      info.append(warning);
    }

    card.append(head, canvas, info);
    card.addEventListener('click', () => selectSlot(slot.id));
    card.addEventListener('pointerenter', () => {
      hoveredSlotId = slot.id;
    });
    card.addEventListener('pointerleave', () => {
      if (hoveredSlotId === slot.id) hoveredSlotId = null;
    });
    cards.set(slot.id, card);
    grid.appendChild(card);
  }

  const footer = document.createElement('footer');
  footer.className = 'garage-select-foot';
  const note = document.createElement('p');
  note.className = 'garage-select-note';
  note.textContent =
    '车库数据来自主菜单「坦克库」的当前出战方案；本场锁定只影响这一场战斗。';
  const confirmWrap = document.createElement('div');
  confirmWrap.className = 'garage-select-actions';
  confirmWrap.append(status, confirmBtn);
  footer.append(note, confirmWrap);

  panel.addEventListener('keydown', (event) => {
    if (locking) return;
    const list = entries
      .map((entry) => cards.get(entry.slot.id))
      .filter((card): card is HTMLButtonElement => Boolean(card));
    const current = list.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      list[(current + 1 + list.length) % list.length]?.focus();
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      list[(current - 1 + list.length) % list.length]?.focus();
    } else if ((event.key === 'Enter' || event.key === ' ') && (document.activeElement as HTMLElement)?.dataset.slot) {
      event.preventDefault();
      const slotId = (document.activeElement as HTMLElement).dataset.slot ?? '';
      selectSlot(slotId);
    }
  });

  let rafId = 0;
  let animationStart = 0;
  let lastPaint = 0;
  let closed = false;
  let resizeObserver: ResizeObserver | null = null;

  function resizeBackdrop(): void {
    backdrop.width = Math.max(1, panel.clientWidth);
    backdrop.height = Math.max(1, panel.clientHeight);
  }

  function paintFrame(now: number): void {
    if (closed) return;
    rafId = window.requestAnimationFrame(paintFrame);
    if (now - lastPaint < 33) return;
    lastPaint = now;
    const time = (now - animationStart) / 1000;

    const backdropCtx = backdrop.getContext('2d');
    if (backdropCtx) paintGarageBackdrop(backdropCtx, backdrop.width, backdrop.height, time);

    for (const entry of entries) {
      const fxCanvas = cardFxCanvases.get(entry.slot.id);
      const fxCtx = fxCanvas?.getContext('2d');
      if (!fxCanvas || !fxCtx) continue;
      paintGarageCardFx(fxCtx, {
        width: fxCanvas.width,
        height: fxCanvas.height,
        time,
        accent: GARAGE_ART_SLOT_ACCENT[entry.slot.klass],
        selected: entry.slot.id === selectedSlotId,
        hovered: entry.slot.id === hoveredSlotId,
        seed: garageArtCardSeed(entry.slot.id),
      });
    }
  }

  function stopAnimation(): void {
    closed = true;
    window.cancelAnimationFrame(rafId);
    resizeObserver?.disconnect();
    resizeObserver = null;
    window.removeEventListener('resize', resizeBackdrop);
  }

  function close(): void {
    stopAnimation();
    container.hidden = true;
    container.replaceChildren();
    document.body.classList.remove('garage-select-open');
  }

  function finishWithLock(lock: BattleGarageLock, lockLayer: HTMLElement | null): void {
    try {
      options.onConfirm(lock);
      close();
    } catch (error) {
      lockLayer?.remove();
      panel.classList.remove('is-locking');
      locking = false;
      confirmBtn.disabled = false;
      status.textContent = error instanceof Error ? error.message : String(error);
    }
  }

  function playLockSequence(lock: BattleGarageLock, entry: GarageSlotEntry): void {
    if (prefersReducedMotion()) {
      finishWithLock(lock, null);
      return;
    }

    locking = true;
    confirmBtn.disabled = true;
    panel.classList.add('is-locking');

    const layer = document.createElement('div');
    layer.className = 'garage-select-lockfx';
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, container.clientWidth);
    canvas.height = Math.max(1, container.clientHeight);
    canvas.setAttribute('aria-hidden', 'true');

    const copy = document.createElement('div');
    copy.className = 'garage-select-lockfx-copy';
    const fxKicker = document.createElement('span');
    fxKicker.className = 'garage-select-lockfx-kicker';
    fxKicker.textContent = 'LAUNCH CLEARANCE';
    const fxTitle = document.createElement('strong');
    fxTitle.className = 'garage-select-lockfx-title';
    fxTitle.textContent = 'GARAGE LOCKED';
    const fxSub = document.createElement('span');
    fxSub.className = 'garage-select-lockfx-sub';
    fxSub.textContent = '本场车库已锁定 · 正在进入战场';
    const fxTank = document.createElement('em');
    fxTank.className = 'garage-select-lockfx-tank';
    fxTank.textContent = `${CHASSIS_MODELS[entry.config.chassis].name} · ${WEAPON_CATALOG[entry.config.weapon].name}`;
    copy.append(fxKicker, fxTitle, fxSub, fxTank);
    layer.append(canvas, copy);
    container.appendChild(layer);

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      finishWithLock(lock, layer);
      return;
    }

    const accent = GARAGE_ART_SLOT_ACCENT[entry.slot.klass];
    const start = performance.now();
    const frame = (now: number): void => {
      const elapsed = (now - start) / 1000;
      const progress = Math.min(1, elapsed / GARAGE_ART_MODEL.lockDuration);
      paintGarageLockFx(ctx, canvas.width, canvas.height, progress, accent);
      if (progress < 1) {
        window.requestAnimationFrame(frame);
      } else {
        finishWithLock(lock, layer);
      }
    };
    window.requestAnimationFrame(frame);
  }

  confirmBtn.addEventListener('click', () => {
    if (locking) return;
    const entry = entries.find((item) => item.slot.id === selectedSlotId);
    if (!entry || !entry.compatible) {
      status.textContent = '当前车位不可出战，请选择其他坦克。';
      return;
    }
    try {
      const lock = createBattleGarageLock(options.garage, entry.slot.id, options.battleId);
      playLockSequence(lock, entry);
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : String(error);
    }
  });

  panel.append(header, grid, footer);
  container.appendChild(panel);
  syncSelection();

  resizeBackdrop();
  animationStart = performance.now();
  rafId = window.requestAnimationFrame(paintFrame);
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(resizeBackdrop);
    resizeObserver.observe(panel);
  }
  window.addEventListener('resize', resizeBackdrop);

  const fallbackEntry = entries.find((entry) => entry.compatible);
  const focusTarget = cards.get(selectedSlotId) ?? (fallbackEntry ? cards.get(fallbackEntry.slot.id) : null) ?? null;
  window.requestAnimationFrame(() => focusTarget?.focus());
}