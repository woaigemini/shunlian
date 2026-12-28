/**
 * 进入战场后的「选择首台出战坦克」半透明选择栏
 *
 * 【规则】
 * - 车库（6 台：3 轻/装甲 + 2 中 + 1 重）在进入战场前已在主菜单选定并锁定；
 * - 进入战场后，玩家从该车库的 6 台坦克中选择首台出战；
 * - 选择栏带固定读秒：读秒结束时无论是否手动确认都会开战，未选择则默认第 1 台；
 * - 选择时显示鼠标指针，点击卡片选择，点击「立即出击」可提前开战。
 *
 * 【美术 / 音效】
 * - 背景 / 卡片 / 扫描效果由 src/garageArt 程序化绘制；
 * - 打开 / 悬停 / 选择 / 确认音效由 src/game/garageSelectAudio.ts 合成，无外部音频资源。
 */

import './garageSelect.css';

import { CHASSIS_MODELS } from '../chassis/chassisModel';
import { paintChassis, paintTurretPlatform } from '../chassis/chassisTexture';
import { DETECTOR_ART_MODELS, paintDetectorOnPlatform } from '../detectorArt';
import { WEAPON_CATALOG } from '../weapons/catalog';
import { paintWeapon } from '../weapons/weaponTexture';
import { assembleUnit, computeUnitSurvival, type UnitBlueprint } from '../unit';
import {
  GARAGE_ART_SLOT_ACCENT,
  garageArtCardSeed,
  paintGarageBackdrop,
  paintGarageCardFx,
} from '../garageArt';
import {
  GARAGE_SLOTS,
  defaultSlotConfig,
  garageCompositionText,
  garageLineup,
  garageSummaryText,
  pickInitialGarageSlotId,
  rememberGarageSlotId,
  type GarageComposition,
  type GaragePreset,
  type GarageSlotConfig,
  type GarageSlotSpec,
} from '../garage/garageModel';
import { createBattleGarageLock, type BattleGarageLock } from './garageBattle';
import { GarageSelectAudio } from './garageSelectAudio';

export interface GarageSelectOptions {
  /** 进入战场前已经选定的车库 */
  garage: GaragePreset;
  battleId: string;
  /** 读秒时长（秒），默认 10 秒；到 0 强制开战 */
  countdownSeconds?: number;
  /** 是否自动开战；复活选择设为 false，必须由玩家手动选择 */
  autoStart?: boolean;
  mapName?: string;
  /** 复活时只显示车库中尚未使用的坦克；顺序即当前车库队列顺序 */
  availableBlueprints?: readonly UnitBlueprint[];
  /** 复活选择模式：标题 / 文案使用「下一台」 */
  respawn?: boolean;
  /** 读秒结束 / 玩家点击立即出击：返回整车库锁与选择序号（available 列表序号） */
  onStart: (lock: BattleGarageLock, startIndex: number) => void;
}

interface GarageSlotEntry {
  slot: GarageSlotSpec;
  config: GarageSlotConfig;
  blueprint: UnitBlueprint;
  assembled: ReturnType<typeof assembleUnit>;
  compatible: boolean;
}

const DETECTOR_NAME: Readonly<Record<'infrared' | 'radar', string>> = {
  infrared: DETECTOR_ART_MODELS.infrared.name,
  radar: DETECTOR_ART_MODELS.radar.name,
};

const CARD_ACCENT = '#38BDF8';

/** 单台坦克缩略图：车体 → 转动平台 → 探测器 → 主武器 → 副武器 */
function drawTankPreview(canvas: HTMLCanvasElement, blueprint: UnitBlueprint): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);

  const glow = ctx.createRadialGradient(width / 2, height / 2, 6, width / 2, height / 2, width * 0.62);
  glow.addColorStop(0, 'rgba(56, 189, 248, 0.14)');
  glow.addColorStop(1, 'rgba(7, 12, 23, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  const primary = blueprint.slots[0]?.weaponId;
  if (!primary) return;
  const chassis = blueprint.profile;
  const model = CHASSIS_MODELS[chassis];
  const mainIface = model.interfaces[0];
  const cx = width / 2;
  const cy = height / 2;
  const scale = Math.min(width / 176, height / 104);

  paintChassis(ctx, chassis, {
    centerX: cx,
    centerY: cy,
    scale,
    rotation: 0,
    includePlatform: false,
  });
  paintTurretPlatform(ctx, chassis, {
    centerX: cx,
    centerY: cy,
    scale,
    rotation: 0,
    platformRotation: 0,
  });
  paintDetectorOnPlatform(ctx, chassis, blueprint.detector?.kind ?? 'infrared', {
    centerX: cx,
    centerY: cy,
    scale,
    rotation: 0,
    platformRotation: 0,
    glow: 0.9,
  });
  paintWeapon(ctx, primary, {
    centerX: cx + mainIface.x * scale,
    centerY: cy + mainIface.y * scale,
    scale,
    rotation: -0.14,
    recoil: 0,
  });

  const secondary = blueprint.slots[1]?.weaponId ?? null;
  const subIface = secondary ? model.interfaces[1] : undefined;
  if (secondary && subIface) {
    paintWeapon(ctx, secondary, {
      centerX: cx + subIface.x * scale,
      centerY: cy + subIface.y * scale,
      scale: scale * subIface.sizeScale,
      rotation: -0.14,
      recoil: 0,
    });
  }
}

function buildEntries(
  garage: GaragePreset,
  availableBlueprints?: readonly UnitBlueprint[],
): GarageSlotEntry[] {
  const lineup = garageLineup(garage);
  const all = GARAGE_SLOTS.map((slot, index) => {
    const blueprint = lineup[index]!;
    const assembled = assembleUnit(blueprint);
    return {
      slot,
      config: garage.slots[slot.id] ?? defaultSlotConfig(slot.id),
      blueprint,
      assembled,
      compatible: assembled.compatible,
    };
  });
  if (!availableBlueprints) return all;
  const byId = new Map(all.map((entry) => [entry.blueprint.id, entry]));
  return availableBlueprints
    .map((blueprint) => byId.get(blueprint.id))
    .filter((entry): entry is GarageSlotEntry => Boolean(entry));
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 在指定容器中展示首台坦克选择栏。
 * 容器由 beta.html 的 #garage-select-overlay 提供。
 */
export function showGarageSelect(container: HTMLElement, options: GarageSelectOptions): void {
  container.replaceChildren();
  container.hidden = false;
  document.body.classList.add('garage-select-open');
  const audio = new GarageSelectAudio();
  void audio.unlock().then(() => audio.play('open'));

  const entries = buildEntries(options.garage, options.availableBlueprints);
  const rememberedSlotId = pickInitialGarageSlotId();
  const rememberedIndex = entries.findIndex((entry) => entry.slot.id === rememberedSlotId && entry.compatible);
  const preselectedIndex = rememberedIndex >= 0 ? rememberedIndex : Math.max(0, entries.findIndex((entry) => entry.compatible));
  let selectedIndex = preselectedIndex;
  let started = false;
  let closed = false;
  const autoStart = options.autoStart !== false;
  const countdownSeconds = autoStart
    ? Math.max(1, Math.min(60, Math.floor(options.countdownSeconds ?? 10)))
    : 0;

  const panel = document.createElement('div');
  panel.className = 'garage-select-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'garage-select-title');

  const backdrop = document.createElement('canvas');
  backdrop.className = 'garage-select-backdrop';
  backdrop.setAttribute('aria-hidden', 'true');
  panel.appendChild(backdrop);

  const header = document.createElement('header');
  header.className = 'garage-select-head';
  const kicker = document.createElement('span');
  kicker.className = 'garage-select-kicker';
  kicker.textContent = options.respawn ? 'RESPAWN · 车库补车' : 'BATTLE DEPLOY · 首台锁定';
  const title = document.createElement('h2');
  title.className = 'garage-select-title';
  title.id = 'garage-select-title';
  title.textContent = options.respawn ? '选择下一台出战坦克' : '选择首台出战坦克';
  const description = document.createElement('p');
  description.className = 'garage-select-desc';
  const mapText = options.mapName ? ` · 战场 ${options.mapName}` : '';
  const availableText = options.availableBlueprints
    ? `剩余 ${options.availableBlueprints.length} 台可选`
    : `6 台可选`;
  description.textContent = `车库「${options.garage.name}」· ${availableText} · ${garageCompositionText(options.garage)}${mapText}`;
  const lockHint = document.createElement('p');
  lockHint.className = 'garage-select-lock';
  lockHint.textContent = options.respawn
    ? '请选择下一台出战坦克；选定后立即出战，其余坦克继续补车。'
    : '读秒结束自动开战；未选择则使用当前预选坦克，选择后其余 5 台仍按车库顺序补车。';

  const countdown = document.createElement('div');
  countdown.className = 'garage-select-countdown';
  const countdownNumber = document.createElement('strong');
  countdownNumber.className = 'garage-select-countdown-number';
  countdownNumber.textContent = autoStart ? String(countdownSeconds).padStart(2, '0') : '--';
  const countdownText = document.createElement('span');
  countdownText.className = 'garage-select-countdown-text';
  countdownText.textContent = autoStart ? '秒后开战' : '等待选择';
  const countdownBar = document.createElement('i');
  countdownBar.className = 'garage-select-countdown-bar';
  if (!autoStart) countdownBar.style.display = 'none';
  countdown.append(countdownNumber, countdownText, countdownBar);
  const headerMain = document.createElement('div');
  headerMain.className = 'garage-select-head-main';
  headerMain.append(kicker, title, description, lockHint);
  header.append(headerMain, countdown);

  const grid = document.createElement('div');
  grid.className = 'garage-select-grid';

  const status = document.createElement('p');
  status.className = 'garage-select-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  const startBtn = document.createElement('button');
  startBtn.type = 'button';
  startBtn.className = 'garage-select-confirm';
  startBtn.textContent = '立即驾驶此车出击';
  startBtn.disabled = true;

  const cards = new Map<number, HTMLButtonElement>();
  const cardFxCanvases = new Map<number, HTMLCanvasElement>();
  let hoveredIndex: number | null = null;

  function syncSelection(): void {
    for (const [index, card] of cards) {
      const active = index === selectedIndex;
      card.classList.toggle('is-selected', active);
      card.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    const entry = entries[selectedIndex];
    if (!entry) {
      startBtn.disabled = true;
      startBtn.textContent = '没有可出战的坦克';
      return;
    }
    const weapon = WEAPON_CATALOG[entry.config.weapon].name;
    const secondary = entry.config.secondaryWeapon ? ` + ${WEAPON_CATALOG[entry.config.secondaryWeapon].name}` : '';
    startBtn.disabled = !entry.compatible || started;
    startBtn.textContent = entry.compatible
      ? `立即驾驶「${CHASSIS_MODELS[entry.config.chassis].name} · ${weapon}${secondary}」出击`
      : '该车位配装不合规';
    status.textContent = '';
  }

  function selectSlot(index: number): void {
    if (started) return;
    const entry = entries[index];
    if (!entry) return;
    selectedIndex = index;
    rememberGarageSlotId(entry.slot.id);
    audio.play('select');
    syncSelection();
    cards.get(index)?.focus();
  }

  function close(): void {
    if (closed) return;
    closed = true;
    stopAnimation();
    audio.dispose();
    container.hidden = true;
    container.replaceChildren();
    document.body.classList.remove('garage-select-open');
  }

  function startBattle(auto: boolean): void {
    if (started) return;
    const entry = entries[selectedIndex];
    if (!entry || !entry.compatible) {
      status.textContent = '当前车位不可出战，请选择其他坦克。';
      return;
    }
    try {
      const lock = createBattleGarageLock(options.garage, options.battleId);
      started = true;
      audio.play('confirm');
      options.onStart(lock, selectedIndex);
      close();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : String(error);
      if (auto) started = false;
    }
  }

  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]!;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'garage-select-card garage-select-tank-card';
    card.dataset.slot = entry.slot.id;
    card.style.setProperty('--slot-accent', GARAGE_ART_SLOT_ACCENT[entry.slot.klass]);
    card.disabled = !entry.compatible;
    card.title = entry.compatible ? `选择 ${entry.slot.label} 出战` : '该车位配装不合规';

    const fxCanvas = document.createElement('canvas');
    fxCanvas.className = 'garage-select-card-fx';
    fxCanvas.width = 360;
    fxCanvas.height = 260;
    fxCanvas.setAttribute('aria-hidden', 'true');
    card.appendChild(fxCanvas);
    cardFxCanvases.set(index, fxCanvas);

    const head = document.createElement('div');
    head.className = 'garage-select-card-head';
    const slotLabel = document.createElement('span');
    slotLabel.className = 'garage-select-slot';
    slotLabel.textContent = entry.slot.label;
    const classTag = document.createElement('span');
    classTag.className = 'garage-select-class';
    classTag.textContent = entry.slot.klassLabel;
    head.append(slotLabel, classTag);

    const canvas = document.createElement('canvas');
    canvas.className = 'garage-select-card-tank';
    canvas.width = 220;
    canvas.height = 130;
    canvas.setAttribute('aria-hidden', 'true');
    drawTankPreview(canvas, entry.blueprint);

    const info = document.createElement('div');
    info.className = 'garage-select-card-info';
    const name = document.createElement('strong');
    name.className = 'garage-select-card-name';
    name.textContent = CHASSIS_MODELS[entry.config.chassis].name;
    const loadout = document.createElement('span');
    loadout.className = 'garage-select-card-loadout';
    const secondary = entry.config.secondaryWeapon ? ` + ${WEAPON_CATALOG[entry.config.secondaryWeapon].name}` : '';
    loadout.textContent = `${WEAPON_CATALOG[entry.config.weapon].name}${secondary} · ${DETECTOR_NAME[entry.config.detector]}`;
    const stats = document.createElement('small');
    stats.className = 'garage-select-card-stats';
    stats.textContent = `HP ${computeUnitSurvival(entry.assembled).maxHullHp.toFixed(0)} · DPS ${entry.assembled.summary.totalSustainedDps.toFixed(0)}`;
    info.append(name, loadout, stats);

    if (!entry.compatible) {
      const warning = document.createElement('span');
      warning.className = 'garage-select-card-warning';
      warning.textContent = '配装不合规';
      info.append(warning);
    }

    card.append(head, canvas, info);
    card.addEventListener('click', () => selectSlot(index));
    card.addEventListener('pointerenter', () => {
      hoveredIndex = index;
      audio.play('hover');
    });
    card.addEventListener('pointerleave', () => {
      if (hoveredIndex === index) hoveredIndex = null;
    });
    cards.set(index, card);
    grid.appendChild(card);
  }

  const footer = document.createElement('footer');
  footer.className = 'garage-select-foot';
  const note = document.createElement('p');
  note.className = 'garage-select-note';
  note.textContent = '读秒结束自动开战；点击坦克选择首台，点击「立即驾驶此车出击」可提前开战。';
  const actions = document.createElement('div');
  actions.className = 'garage-select-actions';
  actions.append(status, startBtn);
  footer.append(note, actions);

  startBtn.addEventListener('click', () => startBattle(false));

  panel.addEventListener('keydown', (event) => {
    if (started) return;
    const list = Array.from(cards.values());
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
      const index = entries.findIndex((entry) => entry.slot.id === slotId);
      if (index >= 0) selectSlot(index);
    }
  });

  let rafId = 0;
  let animationStart = 0;
  let lastPaint = 0;
  let resizeObserver: ResizeObserver | null = null;
  const deadline = performance.now() + countdownSeconds * 1000;
  let lastCountdownSecond = countdownSeconds;

  function resizeBackdrop(): void {
    backdrop.width = Math.max(1, panel.clientWidth);
    backdrop.height = Math.max(1, panel.clientHeight);
  }

  function updateCountdown(now: number): void {
    if (!autoStart) return;
    const remaining = Math.max(0, deadline - now);
    const seconds = Math.ceil(remaining / 1000);
    if (seconds !== lastCountdownSecond) {
      lastCountdownSecond = seconds;
      countdownNumber.textContent = String(seconds).padStart(2, '0');
      if (seconds <= 3 && seconds > 0) audio.play('hover');
    }
    countdownBar.style.transform = `scaleX(${Math.max(0, remaining / (countdownSeconds * 1000))})`;
    if (remaining <= 0 && !started) startBattle(true);
  }

  function paintFrame(now: number): void {
    if (closed) return;
    rafId = window.requestAnimationFrame(paintFrame);
    if (now - lastPaint < 33) return;
    lastPaint = now;
    const time = (now - animationStart) / 1000;
    updateCountdown(now);

    const backdropCtx = backdrop.getContext('2d');
    if (backdropCtx) paintGarageBackdrop(backdropCtx, backdrop.width, backdrop.height, time);

    for (let index = 0; index < entries.length; index += 1) {
      const fxCanvas = cardFxCanvases.get(index);
      const fxCtx = fxCanvas?.getContext('2d');
      if (!fxCanvas || !fxCtx) continue;
      paintGarageCardFx(fxCtx, {
        width: fxCanvas.width,
        height: fxCanvas.height,
        time,
        accent: GARAGE_ART_SLOT_ACCENT[entries[index]!.slot.klass],
        selected: index === selectedIndex,
        hovered: index === hoveredIndex,
        seed: garageArtCardSeed(entries[index]!.slot.id),
      });
    }
  }

  function stopAnimation(): void {
    window.cancelAnimationFrame(rafId);
    resizeObserver?.disconnect();
    resizeObserver = null;
    window.removeEventListener('resize', resizeBackdrop);
  }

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

  const fallback = entries.find((entry) => entry.compatible);
  const focusTarget = cards.get(selectedIndex) ?? (fallback ? cards.get(entries.indexOf(fallback)) : null);
  window.requestAnimationFrame(() => focusTarget?.focus());

  // 读秒期间即使玩家什么都不做，也保证倒计时 UI 至少完成一次首帧绘制
  if (prefersReducedMotion()) countdownBar.style.transition = 'none';
}