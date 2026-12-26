import './preview.css';
import { BASE_SPEC, BASE_TURRET_SPEC, type BaseSide } from '../base';
import { createFireFeedbackController } from '../weapons/fireFeedback';
import {
  BASE_ART_APRON_DISTANCE,
  BASE_ART_CORE_RADIUS,
  BASE_ART_DAMAGE_STATES,
  BASE_ART_FACTIONS,
  BASE_ART_FOOTPRINT_RADIUS,
  BASE_ART_MASTER_SIZE,
  BASE_ART_MUZZLE_OFFSET,
  BASE_ART_PX_PER_CELL,
  baseDamageState,
  paintBase,
  paintBaseCore,
  paintBasePlatform,
  paintBaseTurret,
  type BaseDamageLevel,
} from './index';

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`缺少 #${id}`);
  return el as T;
}

function withAlpha(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${Math.min(1, Math.max(0, alpha))})`;
}

const stageCanvas = $<HTMLCanvasElement>('stage-canvas');
const stageBadge = $<HTMLSpanElement>('stage-badge');
const telemetry = $<HTMLParagraphElement>('stage-telemetry');
const sideButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('#side-switch button'));
const turretInput = $<HTMLInputElement>('ctrl-turret');
const turretOut = $<HTMLOutputElement>('out-turret');
const damageSelect = $<HTMLSelectElement>('ctrl-damage');
const guidesCheck = $<HTMLInputElement>('ctrl-guides');
const autoBtn = $<HTMLButtonElement>('btn-auto');
const fireBtn = $<HTMLButtonElement>('btn-fire');
const layerPlatform = $<HTMLCanvasElement>('layer-platform');
const layerCore = $<HTMLCanvasElement>('layer-core');
const layerTurret = $<HTMLCanvasElement>('layer-turret');
const damageGrid = $<HTMLElement>('damage-grid');
const specCanvas = $<HTMLCanvasElement>('spec-canvas');
const specList = $<HTMLElement>('spec-list');
const vsCanvas = $<HTMLCanvasElement>('vs-canvas');

/* ───────────────────────── 状态 ───────────────────────── */

const view = {
  side: 'player' as BaseSide,
  turretDeg: 0,
  damageLevel: 0 as BaseDamageLevel,
  guides: true,
  auto: false,
};

const facingOf = (side: BaseSide): number => (side === 'player' ? 0 : Math.PI);
const facingDegOf = (side: BaseSide): number => (side === 'player' ? 0 : 180);

const feedback = createFireFeedbackController(BASE_TURRET_SPEC.weapon.id, {
  fireInterval: BASE_TURRET_SPEC.weapon.fireInterval,
  reloadTime: BASE_TURRET_SPEC.weapon.reloadTime,
  magazineSize: BASE_TURRET_SPEC.weapon.magazineSize,
});
let fireState = feedback.update(0);

/* ───────────────────────── 通用画布工具 ───────────────────────── */

function drawBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number, step: number): void {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#0e1a2e';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(96, 165, 250, 0.07)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= w; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 0; y <= h; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
}

function label(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  color: string,
  align: CanvasTextAlign = 'left',
  size = 12,
): void {
  ctx.save();
  ctx.font = `bold ${size}px "Microsoft YaHei", "PingFang SC", sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(7, 12, 23, 0.92)';
  ctx.lineWidth = 4;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

function drawCardCanvas(
  canvas: HTMLCanvasElement,
  paint: (ctx: CanvasRenderingContext2D, size: number) => void,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  drawBackdrop(ctx, canvas.width, canvas.height, 24);
  ctx.save();
  paint(ctx, Math.min(canvas.width, canvas.height));
  ctx.restore();
}

/* ───────────────────────── ① 主舞台 ───────────────────────── */

function guidePoints(
  cx: number,
  cy: number,
  scale: number,
  facing: number,
  turretAngle: number,
): { apX: number; apY: number; mx: number; my: number } {
  const apX = cx + Math.cos(facing) * BASE_ART_APRON_DISTANCE * scale;
  const apY = cy + Math.sin(facing) * BASE_ART_APRON_DISTANCE * scale;
  const muzzleDist = BASE_ART_MUZZLE_OFFSET * scale;
  return {
    apX,
    apY,
    mx: cx + Math.cos(turretAngle) * muzzleDist,
    my: cy + Math.sin(turretAngle) * muzzleDist,
  };
}

/** 辅助线（画在基地下层：只显示半径圆与准星） */
function drawGuidesLines(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  facing: number,
  turretAngle: number,
  accent: string,
): void {
  const { apX, apY, mx, my } = guidePoints(cx, cy, scale, facing, turretAngle);
  ctx.save();
  // 平台半径 2.4 格
  ctx.setLineDash([7, 6]);
  ctx.strokeStyle = withAlpha(accent, 0.55);
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(cx, cy, BASE_ART_FOOTPRINT_RADIUS * scale, 0, Math.PI * 2);
  ctx.stroke();
  // 核心半径 1.5 格
  ctx.strokeStyle = 'rgba(253, 224, 71, 0.72)';
  ctx.beginPath();
  ctx.arc(cx, cy, BASE_ART_CORE_RADIUS * scale, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // 核心中心十字（= 炮塔枢轴）
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.9)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(cx - 10, cy);
  ctx.lineTo(cx + 10, cy);
  ctx.moveTo(cx, cy - 10);
  ctx.lineTo(cx, cy + 10);
  ctx.stroke();

  // 停机坪 2.6 格（出生 / 复活点）
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(apX, apY, 8, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(apX - 13, apY);
  ctx.lineTo(apX + 13, apY);
  ctx.moveTo(apX, apY - 13);
  ctx.lineTo(apX, apY + 13);
  ctx.stroke();

  // 炮口偏移 1.6 格
  ctx.setLineDash([4, 5]);
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.55)';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(mx, my);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = '#7DD3FC';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(mx, my, 7, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** 辅助线标注（画在基地上层，保证不被贴图遮挡） */
function drawGuideLabels(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  facing: number,
  turretAngle: number,
  accent: string,
): void {
  const { apX, apY, mx, my } = guidePoints(cx, cy, scale, facing, turretAngle);
  const sideDir = view.side === 'player' ? 1 : -1;
  const muzzleDir = mx >= cx ? 1 : -1;
  label(ctx, cx, cy - BASE_ART_FOOTPRINT_RADIUS * scale - 18, '平台 2.4 格（不阻挡坦克）', accent, 'center');
  label(
    ctx,
    cx,
    cy + BASE_ART_FOOTPRINT_RADIUS * scale + 30,
    '核心 1.5 格（实体障碍 · HP 3000 / DEF 300）',
    '#FDE047',
    'center',
  );
  label(
    ctx,
    apX + sideDir * 16,
    apY - 20,
    '停机坪 2.6 格（出生 / 复活点）',
    accent,
    sideDir > 0 ? 'left' : 'right',
  );
  label(ctx, mx + muzzleDir * 12, my + 20, '炮口 1.6 格', '#7DD3FC', muzzleDir > 0 ? 'left' : 'right');
}

function drawStage(pulse: number): void {
  const ctx = stageCanvas.getContext('2d');
  if (!ctx) return;
  const w = stageCanvas.width;
  const h = stageCanvas.height;
  drawBackdrop(ctx, w, h, 28);
  const cx = w / 2;
  const cy = h / 2;
  const scale = 2.05;
  const facing = facingOf(view.side);
  const turretAngle = (view.turretDeg * Math.PI) / 180;
  const accent = BASE_ART_FACTIONS[view.side].accent;

  if (view.guides) drawGuidesLines(ctx, cx, cy, scale, facing, turretAngle, accent);

  paintBase(ctx, view.side, {
    centerX: cx,
    centerY: cy,
    scale,
    rotation: facing,
    turretAngle,
    damageLevel: view.damageLevel,
    recoil: fireState.recoil,
    fireState: view.damageLevel < 4 ? fireState : undefined,
    glowPulse: pulse,
    shadow: true,
  });

  if (view.guides) drawGuideLabels(ctx, cx, cy, scale, facing, turretAngle, accent);

  // 四角刻度装饰
  ctx.save();
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.35)';
  ctx.lineWidth = 1.4;
  for (const [sx, sy] of [
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ] as const) {
    const x = sx > 0 ? 24 : w - 24;
    const y = sy > 0 ? 24 : h - 24;
    ctx.beginPath();
    ctx.moveTo(x, y + sy * 16);
    ctx.lineTo(x, y);
    ctx.lineTo(x + sx * 16, y);
    ctx.stroke();
  }
  ctx.restore();
}

function updateTelemetry(): void {
  const fac = BASE_ART_FACTIONS[view.side];
  const state = baseDamageState(view.damageLevel);
  const hpText = view.damageLevel >= 4 ? 'HP 0' : `HP ${state.hpRange[0]}–${state.hpRange[1]}`;
  const reload = fireState.isReloading ? `装填中 ${Math.round(fireState.reloadProgress * 100)}%` : '装填就绪';
  stageBadge.textContent = `${fac.name} · ${state.label}`;
  stageBadge.style.setProperty('--c', fac.accent);
  telemetry.textContent = [
    `${fac.name} · ${state.label}（${hpText}）`,
    `炮塔朝向 ${Math.round(view.turretDeg)}°`,
    `后坐 ${Math.round(fireState.recoil * 100)}%`,
    `炮口焰 ${Math.round(fireState.muzzleFlash * 100)}%`,
    `膛温 ${Math.round(fireState.heatLevel * 100)}%`,
    reload,
    `累计开火 ${feedback.shots} 发`,
  ].join(' · ');
}

/* ───────────────────────── ② 建模分层 ───────────────────────── */

function drawLayerCards(): void {
  drawCardCanvas(layerPlatform, (ctx, size) => {
    paintBasePlatform(ctx, view.side, {
      centerX: size / 2,
      centerY: size / 2,
      scale: 1.28,
      rotation: 0,
      damageLevel: view.damageLevel,
      shadow: true,
    });
  });

  drawCardCanvas(layerCore, (ctx, size) => {
    paintBaseCore(ctx, view.side, {
      centerX: size / 2,
      centerY: size / 2,
      scale: 2.35,
      rotation: 0,
      damageLevel: view.damageLevel,
      glowPulse: 0.5,
      shadow: true,
    });
  });

  drawCardCanvas(layerTurret, (ctx, size) => {
    if (view.damageLevel >= 4) {
      label(ctx, size / 2, size / 2, '已毁状态不绘制炮塔', '#64748B', 'center', 14);
      return;
    }
    paintBaseTurret(ctx, view.side, {
      centerX: size / 2,
      centerY: size / 2,
      scale: 2.45,
      rotation: 0,
      damageLevel: Math.min(3, view.damageLevel) as BaseDamageLevel,
      shadow: true,
    });
  });
}

/* ───────────────────────── ③ 受损档位 ───────────────────────── */

interface DamageCardRef {
  level: BaseDamageLevel;
  canvas: HTMLCanvasElement;
}

const damageCards: DamageCardRef[] = [];

function buildDamageCards(): void {
  for (const state of BASE_ART_DAMAGE_STATES) {
    const card = document.createElement('article');
    card.className = 'damage-card';
    card.dataset.level = String(state.level);
    const hpText = state.level >= 4 ? 'HP 0 · 对局结束' : `HP ${state.hpRange[0]}–${state.hpRange[1]}`;
    card.innerHTML = `
      <div class="dc-head">
        <span class="dc-level">${state.level === 4 ? '残骸' : `0${state.level + 1}`}</span>
        <h4>${state.label}</h4>
        <span class="dc-en">${state.nameEn}</span>
      </div>
      <div class="dc-stage"><canvas width="280" height="280"></canvas></div>
      <div class="dc-meta">
        <span class="dc-hp">${hpText}</span>
        <span class="dc-nums">裂纹 ${state.cracks} · 缺口 ${state.missingChunks} · 辉光 ${Math.round(state.glow * 100)}% · 烟雾 ${Math.round(state.smoke * 100)}%</span>
        <p>${state.note}</p>
      </div>`;
    damageGrid.append(card);
    const canvas = card.querySelector('canvas');
    if (canvas) damageCards.push({ level: state.level, canvas });
  }
}

function drawDamageCards(): void {
  const facing = facingOf(view.side);
  for (const card of damageCards) {
    drawCardCanvas(card.canvas, (ctx, size) => {
      paintBase(ctx, view.side, {
        centerX: size / 2,
        centerY: size / 2,
        scale: 1.02,
        rotation: facing,
        turretAngle: facing,
        damageLevel: card.level,
        glowPulse: 0.5,
        shadow: true,
      });
    });
  }
}

/* ───────────────────────── ④ 尺寸与机制示意 ───────────────────────── */

const SPEC_PX_PER_CELL = 10.4;

function drawSpecCanvas(): void {
  const ctx = specCanvas.getContext('2d');
  if (!ctx) return;
  const w = specCanvas.width;
  const h = specCanvas.height;
  drawBackdrop(ctx, w, h, 26);
  const cx = w / 2;
  const cy = h / 2;
  const k = SPEC_PX_PER_CELL;
  const accent = BASE_ART_FACTIONS[view.side].accent;

  const rings = [
    { r: 22, stroke: 'rgba(199, 211, 228, 0.55)', text: '#C7D3E4', dash: [3, 5], width: 1.4, label: '22 格 · 标准炮有效射程（反制窗口）', angle: -62 },
    { r: 18, stroke: withAlpha(accent, 0.88), text: accent, dash: [8, 5], width: 2.0, label: '18 格 · 防御炮塔射界', angle: -26 },
    { r: 13, stroke: 'rgba(251, 146, 60, 0.78)', text: '#FDBA74', dash: [2, 4], width: 1.4, label: '13 格 · 重炮满伤区', angle: 30 },
  ];
  for (const ring of rings) {
    ctx.save();
    ctx.setLineDash(ring.dash);
    ctx.strokeStyle = ring.stroke;
    ctx.lineWidth = ring.width;
    ctx.beginPath();
    ctx.arc(cx, cy, ring.r * k, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    const a = (ring.angle * Math.PI) / 180;
    const lx = cx + Math.cos(a) * ring.r * k;
    const ly = cy + Math.sin(a) * ring.r * k;
    label(ctx, lx, ly, ring.label, ring.text, 'center');
  }

  // 中心：真实基地精灵（10.4 px/格 → 母版缩放 0.26）
  paintBase(ctx, view.side, {
    centerX: cx,
    centerY: cy,
    scale: k / BASE_ART_PX_PER_CELL,
    rotation: 0,
    turretAngle: 0,
    damageLevel: 0,
    shadow: false,
  });

  // 左上角图例
  label(ctx, 16, 24, '平台 2.4 格（不阻挡）· 核心 1.5 格（实体）', '#8EA0BA', 'left', 11);
  label(ctx, 16, 44, '停机坪 2.6 格（出生点）· 炮口 1.6 格', '#8EA0BA', 'left', 11);
  label(ctx, w - 16, h - 22, '1 格 = 10.4 px · 示意比例', '#64748B', 'right', 11);
}

function buildSpecList(): void {
  const items: Array<[string, string]> = [
    ['基地耐久', `${BASE_SPEC.maxHp} HP`],
    ['基地防御', `DEF ${BASE_SPEC.defense}`],
    ['核心半径', `${BASE_SPEC.coreRadius} 格 · 实体障碍`],
    ['平台半径', `${BASE_SPEC.footprintRadius} 格 · 不阻挡`],
    ['停机坪距离', `${BASE_SPEC.spawnApronDistance} 格 · 出生 / 复活点`],
    ['炮塔武器', `${BASE_TURRET_SPEC.weapon.name}（${BASE_TURRET_SPEC.weapon.damage} 伤害 / 穿深 ${BASE_TURRET_SPEC.weapon.penetration}）`],
    ['炮口偏移', `${BASE_TURRET_SPEC.muzzleOffset} 格 · ${BASE_ART_MUZZLE_OFFSET} 母版 px`],
    ['炮塔射界', `${BASE_TURRET_SPEC.engagementRange} 格 · 墙体遮挡视线`],
    ['单发装填', `${BASE_TURRET_SPEC.weapon.reloadTime} s · 散布 ±${BASE_TURRET_SPEC.weapon.spreadDeg}°`],
    ['回转 / 锁定', `${BASE_TURRET_SPEC.traverseSpeedDegPerSec}°/s · ${BASE_TURRET_SPEC.acquireTime} s 锁定`],
    ['重生延迟', `${BASE_SPEC.respawnDelay} s · 基地存活才可重生`],
    ['母版规格', `${BASE_ART_MASTER_SIZE}×${BASE_ART_MASTER_SIZE} · 1 格 = ${BASE_ART_PX_PER_CELL} px · 2× 输出 512`],
  ];
  for (const [k, v] of items) {
    const cell = document.createElement('div');
    cell.className = 'spec-cell';
    cell.innerHTML = `<dt>${k}</dt><dd>${v}</dd>`;
    specList.append(cell);
  }
}

/* ───────────────────────── ⑤ 双阵营对阵 ───────────────────────── */

function drawVsCanvas(): void {
  const ctx = vsCanvas.getContext('2d');
  if (!ctx) return;
  const w = vsCanvas.width;
  const h = vsCanvas.height;
  drawBackdrop(ctx, w, h, 28);
  ctx.save();
  ctx.setLineDash([6, 8]);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(w / 2, 22);
  ctx.lineTo(w / 2, h - 22);
  ctx.stroke();
  ctx.restore();

  const scale = 1.18;
  const cy = h / 2 + 6;
  paintBase(ctx, 'player', {
    centerX: 280,
    centerY: cy,
    scale,
    rotation: 0,
    turretAngle: 0,
    damageLevel: 0,
    glowPulse: 0.5,
  });
  paintBase(ctx, 'enemy', {
    centerX: w - 280,
    centerY: cy,
    scale,
    rotation: Math.PI,
    turretAngle: Math.PI,
    damageLevel: 0,
    glowPulse: 0.5,
  });

  label(ctx, 280, 28, '我方基地 · ALLIED BASE · 西侧正面朝东', '#7DD3FC', 'center', 14);
  label(ctx, w - 280, 28, '敌方基地 · HOSTILE BASE · 东侧正面朝西', '#FDA4AF', 'center', 14);
  label(
    ctx,
    w / 2,
    h - 24,
    '初始炮塔朝向正对敌方基地 · 炮口偏移 1.6 格 · 停机坪位于核心前方 2.6 格',
    '#8EA0BA',
    'center',
    12,
  );
}

/* ───────────────────────── 交互与动画 ───────────────────────── */

function syncTurretControls(): void {
  const rounded = ((Math.round(view.turretDeg) % 360) + 360) % 360;
  turretInput.value = String(rounded);
  turretOut.textContent = `${rounded}°`;
}

function updateSideButtons(): void {
  for (const btn of sideButtons) {
    btn.classList.toggle('active', btn.dataset.side === view.side);
  }
}

function syncAutoUi(): void {
  const destroyed = view.damageLevel >= 4;
  autoBtn.disabled = destroyed;
  fireBtn.disabled = destroyed;
  autoBtn.classList.toggle('active', view.auto && !destroyed);
  autoBtn.textContent = view.auto && !destroyed ? '停止自动演示' : '自动回转 + 开火';
}

function redrawStatic(): void {
  fireState = feedback.update(0);
  drawStage(0.5);
  updateTelemetry();
  drawLayerCards();
  drawDamageCards();
  drawSpecCanvas();
  drawVsCanvas();
  updateSideButtons();
  syncAutoUi();
}

let autoElapsed = 0;
let nextFireAt = 0;
let pulsePhase = 0;
let animating = false;
let lastFrame = 0;

function advanceAuto(dt: number): void {
  if (!view.auto || view.damageLevel >= 4) return;
  autoElapsed += dt;
  const facingDeg = facingDegOf(view.side);
  view.turretDeg = (((facingDeg + Math.sin(autoElapsed * 1.15) * 26) % 360) + 360) % 360;
  syncTurretControls();
  if (autoElapsed >= nextFireAt) {
    feedback.onShot();
    nextFireAt = autoElapsed + BASE_TURRET_SPEC.weapon.reloadTime;
  }
}

function frame(now: number): void {
  const dt = Math.min(0.1, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  if (view.auto && view.damageLevel < 4) advanceAuto(dt);
  fireState = feedback.update(dt);
  pulsePhase += dt;
  drawStage(0.5 + 0.5 * Math.sin(pulsePhase * 2.1));
  updateTelemetry();
  const needsMore = (view.auto && view.damageLevel < 4) || !feedback.isSettled();
  if (needsMore) {
    requestAnimationFrame(frame);
  } else {
    animating = false;
    drawStage(0.5);
    updateTelemetry();
  }
}

function ensureAnimating(): void {
  if (animating) return;
  animating = true;
  lastFrame = performance.now();
  requestAnimationFrame(frame);
}

for (const btn of sideButtons) {
  btn.addEventListener('click', () => {
    const side = btn.dataset.side as BaseSide | undefined;
    if (!side || side === view.side) return;
    view.side = side;
    view.turretDeg = facingDegOf(side);
    feedback.reset();
    fireState = feedback.update(0);
    autoElapsed = 0;
    nextFireAt = 0;
    syncTurretControls();
    redrawStatic();
    if (view.auto && view.damageLevel < 4) ensureAnimating();
  });
}

turretInput.addEventListener('input', () => {
  view.auto = false;
  view.turretDeg = Number(turretInput.value);
  turretOut.textContent = `${Math.round(view.turretDeg)}°`;
  syncAutoUi();
  fireState = feedback.update(0);
  drawStage(0.5);
  updateTelemetry();
  drawLayerCards();
});

damageSelect.addEventListener('change', () => {
  view.damageLevel = Math.min(4, Math.max(0, Number(damageSelect.value))) as BaseDamageLevel;
  if (view.damageLevel >= 4) {
    view.auto = false;
    feedback.reset();
  }
  autoElapsed = 0;
  nextFireAt = 0;
  syncTurretControls();
  redrawStatic();
  if (view.auto && view.damageLevel < 4) ensureAnimating();
});

guidesCheck.addEventListener('change', () => {
  view.guides = guidesCheck.checked;
  drawStage(0.5 + 0.5 * Math.sin(pulsePhase * 2.1));
});

autoBtn.addEventListener('click', () => {
  if (view.damageLevel >= 4) return;
  view.auto = !view.auto;
  autoElapsed = 0;
  nextFireAt = 0;
  if (view.auto) {
    feedback.reset();
    fireState = feedback.update(0);
    ensureAnimating();
  }
  syncAutoUi();
  updateTelemetry();
});

fireBtn.addEventListener('click', () => {
  if (view.damageLevel >= 4) return;
  feedback.onShot();
  ensureAnimating();
});

/* ───────────────────────── 初始化 ───────────────────────── */

buildDamageCards();
buildSpecList();
view.turretDeg = facingDegOf(view.side);
syncTurretControls();
redrawStatic();
drawStage(0.5 + 0.5 * Math.sin(pulsePhase * 2.1));
