import './preview.css';
import { CHASSIS_MODELS } from '../chassis/chassisModel';
import { paintChassis } from '../chassis/chassisTexture';
import { coreBlastRadius, coreEnergy } from '../chassis/coreExplosion';
import { paintWeapon } from '../weapons/weaponTexture';
import {
  EXPLOSION_ART_DURATION,
  EXPLOSION_ART_FACTIONS,
  EXPLOSION_ART_FRAMES,
  EXPLOSION_ART_MASTER_SIZE,
  EXPLOSION_ART_MAX_RADIUS,
  EXPLOSION_ART_PX_PER_CELL,
  EXPLOSION_ART_SCORCH,
  EXPLOSION_ART_TEXTURE_SCALE,
  EXPLOSION_ART_TEXTURE_SIZE,
  explosionArtScaleForRadius,
  explosionFrameAt,
  explosionFrameAtProgress,
  explosionFrameTimeRange,
  paintExplosion,
  paintExplosionFrame,
  paintExplosionScorch,
  type ExplosionFrameModel,
  type ExplosionSide,
} from './index';

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`缺少 #${id}`);
  return el as T;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function ctx2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  return ctx;
}

function drawBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number, step: number): void {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#0B1628';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(96, 165, 250, 0.075)';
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
  color = '#94A3B8',
  font = '12px Consolas, "Microsoft YaHei", monospace',
  align: CanvasTextAlign = 'left',
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, x, y);
  ctx.restore();
}

/* ───────────────────────── 状态与元素 ───────────────────────── */

const state = {
  side: 'player' as ExplosionSide,
  progress: 0,
  playing: true,
  guides: true,
  radiusCells: 3,
  playTime: 0,
};

const mainCanvas = $<HTMLCanvasElement>('stage-main');
const mainCtx = ctx2d(mainCanvas);
const stageBadge = $<HTMLSpanElement>('stage-badge');
const mainTelemetry = $<HTMLParagraphElement>('main-telemetry');
const sideButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('#side-switch button'));
const playBtn = $<HTMLButtonElement>('btn-play');
const progressInput = $<HTMLInputElement>('ctrl-progress');
const progressOut = $<HTMLOutputElement>('out-progress');
const radiusInput = $<HTMLInputElement>('ctrl-radius');
const radiusOut = $<HTMLOutputElement>('out-radius');
const guidesCheck = $<HTMLInputElement>('ctrl-guides');
const frameGrid = $<HTMLElement>('frame-grid');
const scorchCanvas = $<HTMLCanvasElement>('layer-scorch');
const scaleCanvas = $<HTMLCanvasElement>('layer-scale');

/** 主舞台 2× 预览：每格像素（中型坦克 2.85 格 = 182 px） */
const STAGE_CELL_PX = 64;
const DEMO_CHASSIS = 'medium-tank' as const;
const DEMO_HULL_CELLS = 2.85;

/* ───────────────────────── 主舞台绘制 ───────────────────────── */

function drawDemoTank(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  hullRot: number,
  cellPx: number,
): void {
  const model = CHASSIS_MODELS[DEMO_CHASSIS];
  const tankScale = cellPx * (DEMO_HULL_CELLS / model.size.length);
  paintChassis(ctx, DEMO_CHASSIS, { centerX: cx, centerY: cy, scale: tankScale, rotation: hullRot });
  const iface = model.interfaces[0];
  const c = Math.cos(hullRot);
  const s = Math.sin(hullRot);
  const px = cx + (iface.x * c - iface.y * s) * tankScale;
  const py = cy + (iface.x * s + iface.y * c) * tankScale;
  paintWeapon(ctx, 'standard-cannon', {
    centerX: px,
    centerY: py,
    scale: tankScale,
    rotation: hullRot - 0.28,
    recoil: 0,
  });
}

function drawMain(): void {
  const ctx = mainCtx;
  const w = mainCanvas.width;
  const h = mainCanvas.height;
  drawBackdrop(ctx, w, h, 32);
  const cx = w / 2;
  const cy = h / 2 + 10;
  const radiusPx = state.radiusCells * STAGE_CELL_PX;
  const artScale = explosionArtScaleForRadius(state.radiusCells, STAGE_CELL_PX);
  const frame = explosionFrameAtProgress(state.progress);
  const fac = EXPLOSION_ART_FACTIONS[state.side];

  // 辅助线（底层）：满半径虚线圆 + 爆心十字
  if (state.guides) {
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, radiusPx, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(237, 243, 251, 0.45)';
    ctx.beginPath();
    ctx.moveTo(cx - 18, cy);
    ctx.lineTo(cx + 18, cy);
    ctx.moveTo(cx, cy - 18);
    ctx.lineTo(cx, cy + 18);
    ctx.stroke();
    ctx.restore();
    label(
      ctx,
      Math.min(w - 10, cx + radiusPx + 12),
      cy - 8,
      `爆炸半径 ${state.radiusCells.toFixed(2)} 格 = ${Math.round(radiusPx)} px`,
      '#94a3b8',
      '12px Consolas, "Microsoft YaHei", monospace',
      cx + radiusPx + 130 > w ? 'right' : 'left',
    );
  }

  // 爆心处的坦克（被爆炸逐步吞没）
  drawDemoTank(ctx, cx, cy, -0.32, STAGE_CELL_PX);

  // 焦痕贴花：进度过半后淡入（爆炸熄灭后残留）
  const scorchAlpha = clamp((state.progress - 0.5) / 0.22, 0, 1) * 0.92;
  if (scorchAlpha > 0.001) {
    paintExplosionScorch(ctx, {
      centerX: cx,
      centerY: cy,
      scale: artScale,
      alpha: scorchAlpha,
      rotation: 0.3,
    });
  }

  // 核心殉爆序列帧
  paintExplosion(ctx, {
    centerX: cx,
    centerY: cy,
    scale: artScale,
    side: state.side,
    progress: state.progress,
    rotation: 0.35,
  });

  // 舞台标注
  label(ctx, 20, 28, `F${frame.index} ${frame.label} · ${frame.nameEn}`, '#edf3fb', 'bold 15px "Microsoft YaHei", "PingFang SC", sans-serif');
  label(
    ctx,
    20,
    50,
    `t = ${(state.progress * EXPLOSION_ART_DURATION).toFixed(2)} s / ${EXPLOSION_ART_DURATION.toFixed(2)} s · 贴图缩放 ×${artScale.toFixed(2)} · 2× 预览 ${STAGE_CELL_PX} px/格`,
    '#7f92ad',
    '12px Consolas, "Microsoft YaHei", monospace',
  );
  label(ctx, w - 20, 28, `${fac.name} · ${fac.accent}`, fac.accentLight, 'bold 13px "Microsoft YaHei", sans-serif', 'right');
  label(ctx, w - 20, 50, `贴图 ${EXPLOSION_ART_TEXTURE_SIZE}×${EXPLOSION_ART_TEXTURE_SIZE} @${EXPLOSION_ART_TEXTURE_SCALE}× · 母版 ${EXPLOSION_ART_MASTER_SIZE}`, '#64748b', '11px Consolas, monospace', 'right');

  stageBadge.textContent = `${fac.name} · F${frame.index} ${frame.label}`;
  mainTelemetry.textContent =
    `帧 ${frame.index + 1}/${EXPLOSION_ART_FRAMES.length} · ${frame.label} · 进度 ${(state.progress * 100).toFixed(0)}% · ` +
    `冲击波环 ${(frame.shockRadius * 100).toFixed(0)}% 半径 · 火球 ${(frame.fireballRadius * 100).toFixed(0)}% 半径 · ` +
    `爆炸半径 ${state.radiusCells.toFixed(2)} 格（2× 预览 ${STAGE_CELL_PX} px/格）· 缩放 ×${artScale.toFixed(2)} · 焦痕 ${(scorchAlpha * 100).toFixed(0)}%`;
}

/* ───────────────────────── 帧序列一览 ───────────────────────── */

interface FrameCard {
  frame: ExplosionFrameModel;
  canvas: HTMLCanvasElement;
  el: HTMLButtonElement;
}

const frameCards: FrameCard[] = [];

function buildFrameCards(): void {
  frameGrid.innerHTML = '';
  for (const frame of EXPLOSION_ART_FRAMES) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'frame-card';

    const canvas = document.createElement('canvas');
    canvas.width = EXPLOSION_ART_TEXTURE_SIZE;
    canvas.height = EXPLOSION_ART_TEXTURE_SIZE;
    canvas.setAttribute('aria-hidden', 'true');

    const head = document.createElement('div');
    head.className = 'fc-head';
    const title = document.createElement('b');
    title.textContent = `F${frame.index} · ${frame.label}`;
    const pct = document.createElement('span');
    pct.textContent = `${(frame.start * 100).toFixed(0)}–${(frame.end * 100).toFixed(0)}%`;
    head.append(title, pct);

    const en = document.createElement('div');
    en.className = 'fc-en';
    en.textContent = frame.nameEn;

    const note = document.createElement('p');
    note.className = 'fc-note';
    note.textContent = frame.note;

    const range = explosionFrameTimeRange(frame);
    const meta = document.createElement('div');
    meta.className = 'fc-meta';
    meta.textContent = `${range.start.toFixed(2)}–${range.end.toFixed(2)} s · 冲击波 ${(frame.shockRadius * 100).toFixed(0)}% · 火球 ${(frame.fireballRadius * 100).toFixed(0)}% · 残片 ${frame.debris} · 余烬 ${frame.embers}`;

    el.append(canvas, head, en, note, meta);
    el.addEventListener('click', () => {
      state.playing = false;
      playBtn.textContent = '播放';
      state.progress = Math.min(0.999, frame.start + 0.02);
      progressInput.value = String(Math.round(state.progress * 1000));
      progressOut.textContent = `${(state.progress * 100).toFixed(0)}%`;
    });

    frameGrid.appendChild(el);
    frameCards.push({ frame, canvas, el });
  }
}

function redrawFrameCards(): void {
  const activeIndex = explosionFrameAt(state.progress);
  for (const card of frameCards) {
    const ctx = card.canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, card.canvas.width, card.canvas.height);
      paintExplosionFrame(ctx, card.frame.index, {
        centerX: EXPLOSION_ART_TEXTURE_SIZE / 2,
        centerY: EXPLOSION_ART_TEXTURE_SIZE / 2,
        scale: EXPLOSION_ART_TEXTURE_SCALE,
        side: state.side,
      });
    }
    card.el.classList.toggle('active', card.frame.index === activeIndex);
  }
}

/* ───────────────────────── 焦痕贴花与尺寸标定 ───────────────────────── */

function drawScorchLayer(): void {
  const ctx = scorchCanvas.getContext('2d');
  if (!ctx) return;
  const w = scorchCanvas.width;
  const h = scorchCanvas.height;
  drawBackdrop(ctx, w, h, 25);
  paintExplosionScorch(ctx, { centerX: w / 2, centerY: h / 2, scale: 2.25 });
  label(ctx, 12, 20, `SCORCH DECAL · R ${EXPLOSION_ART_SCORCH.radius} px`, '#fb923c', '11px Consolas, monospace');
}

function drawScaleLayer(): void {
  const ctx = scaleCanvas.getContext('2d');
  if (!ctx) return;
  const w = scaleCanvas.width;
  const h = scaleCanvas.height;
  drawBackdrop(ctx, w, h, 25);
  const cx = w / 2;
  const cy = h / 2;
  const s = 2; // 2× 母版

  // 母版范围方框（128 × 128 → 256 px）
  ctx.save();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.5)';
  ctx.setLineDash([5, 5]);
  ctx.lineWidth = 1.1;
  const half = (EXPLOSION_ART_MASTER_SIZE / 2) * s;
  ctx.strokeRect(cx - half, cy - half, half * 2, half * 2);
  ctx.setLineDash([]);
  // 满半径圆（60 母版 px → 120 px）
  ctx.strokeStyle = 'rgba(251, 146, 60, 0.78)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(cx, cy, EXPLOSION_ART_MAX_RADIUS * s, 0, Math.PI * 2);
  ctx.stroke();
  // 1 格参考圆（20 母版 px → 40 px）
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
  ctx.beginPath();
  ctx.arc(cx, cy, EXPLOSION_ART_PX_PER_CELL * s, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // 中型坦克对照（1 格 = 20 母版 px → 2× 下 40 px/格）
  const tankScale = EXPLOSION_ART_PX_PER_CELL * s * (DEMO_HULL_CELLS / CHASSIS_MODELS[DEMO_CHASSIS].size.length);
  paintChassis(ctx, DEMO_CHASSIS, { centerX: cx, centerY: cy, scale: tankScale, rotation: 0 });

  // 锚点十字
  ctx.save();
  ctx.strokeStyle = 'rgba(237, 243, 251, 0.8)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(cx - 8, cy);
  ctx.lineTo(cx + 8, cy);
  ctx.moveTo(cx, cy - 8);
  ctx.lineTo(cx, cy + 8);
  ctx.stroke();
  ctx.restore();

  label(ctx, 12, 20, 'MASTER 128 × 128 · ANCHOR (64, 64)', '#7dd3fc', '10.5px Consolas, monospace');
  label(ctx, cx + 2, cy - EXPLOSION_ART_MAX_RADIUS * s - 6, 'R = 60 (3 格)', '#fdba74', '10.5px Consolas, monospace');
  label(ctx, w - 10, h - 10, '1 格 = 20 母版 px · 2× 预览 40 px/格', '#64748b', '10px Consolas, "Microsoft YaHei", monospace', 'right');
}

function fillSpecs(el: HTMLElement, pairs: Array<[string, string]>): void {
  el.innerHTML = pairs.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
}

function fillSpecsPanel(): void {
  $('note-scorch').textContent = EXPLOSION_ART_SCORCH.note;
  fillSpecs($('spec-scorch'), [
    ['主斑半径', `${EXPLOSION_ART_SCORCH.radius} 母版 px · ${EXPLOSION_ART_SCORCH.radius * EXPLOSION_ART_TEXTURE_SCALE} px @2×`],
    ['烟熏条纹', `${EXPLOSION_ART_SCORCH.sootRays} 条`],
    ['分叉裂纹', `${EXPLOSION_ART_SCORCH.cracks} 条`],
    ['散落残片', `${EXPLOSION_ART_SCORCH.debrisBits} 块`],
    ['余烬', `${EXPLOSION_ART_SCORCH.embers} 点`],
    ['运行时', '等比缩放 + 淡出'],
  ]);

  const r50 = coreBlastRadius(0.5, 0);
  const r100 = coreBlastRadius(1, 0);
  fillSpecs($('spec-scale'), [
    ['母版 / 锚点', `${EXPLOSION_ART_MASTER_SIZE}×${EXPLOSION_ART_MASTER_SIZE} · (64, 64)`],
    ['贴图', `${EXPLOSION_ART_TEXTURE_SIZE}×${EXPLOSION_ART_TEXTURE_SIZE} @${EXPLOSION_ART_TEXTURE_SCALE}×`],
    ['最大爆炸半径', `${EXPLOSION_ART_MAX_RADIUS} 母版 px = 3 格`],
    ['母版比例', `1 格 = ${EXPLOSION_ART_PX_PER_CELL} px`],
    ['序列帧', `${EXPLOSION_ART_FRAMES.length} 帧 · ${EXPLOSION_ART_DURATION.toFixed(2)} s`],
    ['缩放公式', 'scale = 半径(格)×px ÷ 60'],
  ]);

  mainTelemetry.dataset.formula =
    `核心殉爆半径参考（不含炮伤加成）：x=0.5 → ${coreEnergy(0.5).toFixed(0)} EU → ${r50.toFixed(2)} 格；` +
    `x=1.0 → ${coreEnergy(1).toFixed(0)} EU → ${r100.toFixed(2)} 格`;
}

/* ───────────────────────── 交互 ───────────────────────── */

for (const btn of sideButtons) {
  btn.addEventListener('click', () => {
    const side = btn.dataset.side === 'enemy' ? 'enemy' : 'player';
    if (state.side === side) return;
    state.side = side;
    for (const b of sideButtons) b.classList.toggle('active', b === btn);
    redrawFrameCards();
    btn.blur();
  });
}

playBtn.addEventListener('click', () => {
  state.playing = !state.playing;
  playBtn.textContent = state.playing ? '暂停' : '播放';
  if (state.playing && state.progress >= 0.999) {
    state.playTime = 0;
    state.progress = 0;
  }
  playBtn.blur();
});

progressInput.addEventListener('input', () => {
  state.playing = false;
  playBtn.textContent = '播放';
  state.progress = clamp(Number(progressInput.value) / 1000, 0, 1);
  progressOut.textContent = `${(state.progress * 100).toFixed(0)}%`;
});

radiusInput.addEventListener('input', () => {
  state.radiusCells = clamp(Number(radiusInput.value) || 3, 1.5, 4.5);
  radiusOut.textContent = `${state.radiusCells.toFixed(2)} 格`;
});

guidesCheck.addEventListener('change', () => {
  state.guides = guidesCheck.checked;
});

/* ───────────────────────── 主循环 ───────────────────────── */

let lastTime = performance.now();
function tick(now: number): void {
  const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;
  if (state.playing) {
    state.playTime += dt;
    const cycle = EXPLOSION_ART_DURATION + 0.45;
    const p = (state.playTime % cycle) / EXPLOSION_ART_DURATION;
    state.progress = clamp(p, 0, 1);
    progressInput.value = String(Math.round(state.progress * 1000));
    progressOut.textContent = `${(state.progress * 100).toFixed(0)}%`;
  }
  drawMain();
  const activeIndex = explosionFrameAt(state.progress);
  for (const card of frameCards) card.el.classList.toggle('active', card.frame.index === activeIndex);
  requestAnimationFrame(tick);
}

buildFrameCards();
fillSpecsPanel();
redrawFrameCards();
drawScorchLayer();
drawScaleLayer();
requestAnimationFrame(tick);
(window as unknown as { __explosionPreviewReady?: boolean }).__explosionPreviewReady = true;
