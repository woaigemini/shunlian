/**
 * 入场与复活美术预览页（spawn-preview.html）入口
 *
 * - 实战合成舞台：加入战斗（双方停机坪部署序列 + ENGAGE 横幅）与复活（倒计时环 → 复活序列 + REDEPLOY 横幅）双模式演示；
 * - 关键帧胶片条：运行时绘制我方 / 敌方 8 帧缩略图，点击任意帧跳转舞台时间轴；
 * - 横幅 / 倒计时环样张：展示烘焙后的 PNG 与规格说明；
 * - 倒计时环交互演示：拖动剩余时间滑条 / 切换阵营实时重绘 paintSpawnRing；
 * - 文件清单 / 色板 / 反馈规则：读取 SPAWN_ART_FILES、SPAWN_ART_PALETTE、SPAWN_FEEDBACK。
 */

import './preview.css';

import { BASE_SPEC } from '../base/spec';
import { BASE_ART_PX_PER_CELL, paintBase } from '../baseArt';
import { CHASSIS_MODELS, type ChassisId } from '../chassis/chassisModel';
import { paintChassis } from '../chassis/chassisTexture';
import { paintWeapon } from '../weapons/weaponTexture';
import {
  DEPLOY_BANNER_ART,
  DEPLOY_SEQUENCE_ART,
  RESPAWN_BANNER_ART,
  RESPAWN_RING_ART,
  RESPAWN_SEQUENCE_ART,
  SPAWN_ART_FILES,
  SPAWN_ART_FRAME_COUNT,
  SPAWN_ART_PALETTE,
  SPAWN_BANNER_HEIGHT,
  SPAWN_BANNER_WIDTH,
  SPAWN_FEEDBACK,
  paintDeploySequenceFrame,
  paintRespawnSequenceFrame,
  paintSpawnRing,
  renderDeployBannerCanvas,
  renderRespawnBannerCanvas,
  renderSpawnSequenceFrameCanvas,
  respawnRingScaleForRadius,
  spawnArtScaleForRadius,
  spawnFlowSpec,
  spawnRespawnProgress,
  spawnSequenceFrameAt,
  spawnSequenceFrameTime,
  spawnSequenceHoldAlpha,
  type SpawnArtSide,
  type SpawnFlowKind,
} from './index';

const TAU = Math.PI * 2;
const PAL = SPAWN_ART_PALETTE;

/* ───────────────────────── 基础工具 ───────────────────────── */

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`缺少 #${id}`);
  return el as T;
}

function ctx2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  return ctx;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smoothstep(t: number): number {
  const k = clamp01(t);
  return k * k * (3 - 2 * k);
}

function easeOutCubic(t: number): number {
  const k = clamp01(t);
  return 1 - Math.pow(1 - k, 3);
}

/* ───────────────────────── 运行时贴图画布 ───────────────────────── */

const deployBannerCanvas = renderDeployBannerCanvas();
const respawnBannerCanvas = renderRespawnBannerCanvas();

/* ───────────────────────── 舞台布局与状态 ───────────────────────── */

const STAGE_W = 1180;
const STAGE_H = 620;
const STAGE_CX = STAGE_W / 2;
const STAGE_CELL = 56;

const DEPLOY_STAGE_DURATION = 2.9;
const RESPAWN_T0 = 1.8;
const RESPAWN_STAGE_DURATION = RESPAWN_T0 + SPAWN_FEEDBACK.respawnBannerLife + 0.5;

interface DemoTankSpec {
  x: number;
  y: number;
  rot: number;
  chassis: ChassisId;
  hullCells: number;
  weapon: 'standard-cannon' | 'heavy-cannon';
}

const PLAYER_TANK: DemoTankSpec = {
  x: 306,
  y: 360,
  rot: 0,
  chassis: 'medium-tank',
  hullCells: 2.85,
  weapon: 'standard-cannon',
};
const ENEMY_TANK: DemoTankSpec = {
  x: 874,
  y: 360,
  rot: Math.PI,
  chassis: 'heavy-tank',
  hullCells: 3.15,
  weapon: 'heavy-cannon',
};
const CENTER_TANK: DemoTankSpec = {
  x: STAGE_CX,
  y: 368,
  rot: 0,
  chassis: 'medium-tank',
  hullCells: 2.85,
  weapon: 'standard-cannon',
};

const SEQ_SCALE = spawnArtScaleForRadius(2.7, STAGE_CELL);
const RING_SCALE = respawnRingScaleForRadius(SPAWN_FEEDBACK.respawnRingRadiusCells, STAGE_CELL);

type Mode = SpawnFlowKind;

const state = {
  mode: 'deploy' as Mode,
  time: 0,
  playing: true,
  loop: true,
};

/* ───────────────────────── 舞台绘制 ───────────────────────── */

function drawBackdrop(ctx: CanvasRenderingContext2D, mode: Mode, time: number): void {
  ctx.clearRect(0, 0, STAGE_W, STAGE_H);
  ctx.fillStyle = '#07101E';
  ctx.fillRect(0, 0, STAGE_W, STAGE_H);

  const tint = ctx.createRadialGradient(STAGE_CX, 340, 30, STAGE_CX, 340, 620);
  if (mode === 'deploy') {
    tint.addColorStop(0, 'rgba(245, 196, 81, 0.11)');
    tint.addColorStop(0.44, 'rgba(56, 189, 248, 0.07)');
    tint.addColorStop(1, 'rgba(7, 16, 30, 0)');
  } else {
    tint.addColorStop(0, 'rgba(52, 211, 153, 0.11)');
    tint.addColorStop(0.44, 'rgba(56, 189, 248, 0.07)');
    tint.addColorStop(1, 'rgba(7, 16, 30, 0)');
  }
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, STAGE_W, STAGE_H);

  // 工程网格
  ctx.save();
  ctx.lineWidth = 1;
  for (let x = 0; x <= STAGE_W; x += 40) {
    ctx.strokeStyle = x % 200 === 0 ? 'rgba(148, 163, 184, 0.1)' : 'rgba(148, 163, 184, 0.046)';
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, STAGE_H);
    ctx.stroke();
  }
  for (let y = 0; y <= STAGE_H; y += 40) {
    ctx.strokeStyle = y % 200 === 0 ? 'rgba(148, 163, 184, 0.1)' : 'rgba(148, 163, 184, 0.046)';
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(STAGE_W, y + 0.5);
    ctx.stroke();
  }
  ctx.restore();

  // 沙盘同心环
  ctx.save();
  ctx.translate(STAGE_CX, 350);
  for (const [r, dash] of [
    [160, []],
    [292, [6, 9]],
    [440, []],
    [600, [10, 12]],
  ] as Array<[number, number[]]>) {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.07)';
    ctx.lineWidth = 1;
    ctx.setLineDash(dash);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.rotate(time * 0.05);
  ctx.beginPath();
  ctx.arc(0, 0, 440, -0.5, 0.16);
  ctx.strokeStyle = mode === 'deploy' ? 'rgba(245, 196, 81, 0.13)' : 'rgba(52, 211, 153, 0.14)';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();

  // 四角取景括号
  ctx.save();
  ctx.strokeStyle = mode === 'deploy' ? 'rgba(245, 196, 81, 0.36)' : 'rgba(52, 211, 153, 0.38)';
  ctx.lineWidth = 2;
  const m = 18;
  const arm = 22;
  for (const [sx, sy] of [
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ] as const) {
    const x = sx === 1 ? m : STAGE_W - m;
    const y = sy === 1 ? m : STAGE_H - m;
    ctx.beginPath();
    ctx.moveTo(x + sx * arm, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + sy * arm);
    ctx.stroke();
  }
  ctx.restore();
}

function drawVignette(ctx: CanvasRenderingContext2D): void {
  const g = ctx.createRadialGradient(STAGE_CX, STAGE_H * 0.5, STAGE_H * 0.3, STAGE_CX, STAGE_H * 0.5, STAGE_W * 0.62);
  g.addColorStop(0, 'rgba(4, 8, 16, 0)');
  g.addColorStop(0.7, 'rgba(4, 8, 16, 0.12)');
  g.addColorStop(1, 'rgba(4, 8, 16, 0.64)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, STAGE_W, STAGE_H);
}

function drawDemoTank(
  ctx: CanvasRenderingContext2D,
  spec: DemoTankSpec,
  cellPx: number,
  alpha = 1,
): void {
  if (alpha <= 0.003) return;
  const model = CHASSIS_MODELS[spec.chassis];
  const tankScale = cellPx * (spec.hullCells / model.size.length);
  ctx.save();
  ctx.globalAlpha = clamp01(alpha);
  paintChassis(ctx, spec.chassis, { centerX: spec.x, centerY: spec.y, scale: tankScale, rotation: spec.rot });
  const iface = model.interfaces[0];
  const c = Math.cos(spec.rot);
  const s = Math.sin(spec.rot);
  const px = spec.x + (iface.x * c - iface.y * s) * tankScale;
  const py = spec.y + (iface.x * s + iface.y * c) * tankScale;
  paintWeapon(ctx, spec.weapon, {
    centerX: px,
    centerY: py,
    scale: tankScale,
    rotation: spec.rot + (spec === PLAYER_TANK || spec === CENTER_TANK ? -0.2 : 0.2),
    recoil: 0,
  });
  ctx.restore();
}

function label(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  color = '#8ea0ba',
  font = '600 12px Consolas, "Microsoft YaHei", monospace',
  align: CanvasTextAlign = 'center',
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, x, y);
  ctx.restore();
}

function drawStageBanner(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  age: number,
  life: number,
  targetWidth: number,
  topY: number,
): void {
  if (age < 0 || age >= life) return;
  const tIn = clamp01(age / SPAWN_FEEDBACK.bannerEnterTime);
  const tOut = clamp01((life - age) / SPAWN_FEEDBACK.bannerExitTime);
  const alpha = Math.min(smoothstep(tIn), smoothstep(tOut));
  if (alpha <= 0.004) return;
  const scale = targetWidth / SPAWN_BANNER_WIDTH;
  const slide = (1 - easeOutCubic(tIn)) * 26;
  const w = SPAWN_BANNER_WIDTH * scale;
  const h = SPAWN_BANNER_HEIGHT * scale;
  const cy = topY + h / 2 - slide;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.drawImage(canvas, STAGE_CX - w / 2, cy - h / 2, w, h);
  ctx.restore();
}

function drawDeployStage(ctx: CanvasRenderingContext2D, t: number): void {
  drawBackdrop(ctx, 'deploy', t);

  const ringLife = SPAWN_FEEDBACK.deploySequenceLife;
  const ringAlpha = t < ringLife ? 0.92 * smoothstep(clamp01(t / 0.14)) * smoothstep(clamp01((ringLife - t) / 0.42)) : 0;

  const tanks: Array<{ side: SpawnArtSide; spec: DemoTankSpec }> = [
    { side: 'player', spec: PLAYER_TANK },
    { side: 'enemy', spec: ENEMY_TANK },
  ];

  // 1) 地面信标环
  for (const { side, spec } of tanks) {
    if (ringAlpha > 0.004) {
      paintSpawnRing(ctx, side, {
        centerX: spec.x,
        centerY: spec.y,
        scale: RING_SCALE,
        rotation: t * 0.2,
        phase: t * 0.9,
        alpha: ringAlpha,
      });
    }
  }
  // 2) 坦克本体
  for (const { spec } of tanks) drawDemoTank(ctx, spec, STAGE_CELL, 1);
  // 3) 部署序列帧
  if (t < SPAWN_FEEDBACK.deploySequenceLife) {
    const frame = spawnSequenceFrameAt('deploy', t);
    const alpha = spawnSequenceHoldAlpha('deploy', t);
    for (const { side, spec } of tanks) {
      paintDeploySequenceFrame(ctx, side, frame, {
        centerX: spec.x,
        centerY: spec.y,
        scale: SEQ_SCALE,
        alpha,
      });
    }
  }
  // 4) 停机坪标签（置于信标环下方，避免与环重叠）
  label(ctx, PLAYER_TANK.x, PLAYER_TANK.y + 172, 'PLAYER · 天蓝 + 部署金', 'rgba(186, 230, 253, 0.85)');
  label(ctx, ENEMY_TANK.x, ENEMY_TANK.y + 172, 'ENEMY · 玫红 + 部署金', 'rgba(254, 205, 211, 0.85)');

  // 5) 顶部横幅
  drawStageBanner(ctx, deployBannerCanvas, t, SPAWN_FEEDBACK.deployBannerLife, 600, 10);

  drawVignette(ctx);
  drawStageChrome(ctx, 'deploy', t);
}

function drawRespawnStage(ctx: CanvasRenderingContext2D, t: number): void {
  drawBackdrop(ctx, 'respawn', t);
  const cx = STAGE_CX;
  const cy = 372;

  // 己方基地：核心中心在停机坪后方 spawnApronDistance 格，停机坪 = 复活点
  paintBase(ctx, 'player', {
    centerX: cx - BASE_SPEC.spawnApronDistance * STAGE_CELL,
    centerY: cy,
    scale: STAGE_CELL / BASE_ART_PX_PER_CELL,
    rotation: 0,
    turretAngle: 0,
  });

  if (t < RESPAWN_T0) {
    // 直升机视角返回基地后：基地停机坪倒计时环 progress 1 → 0 + 环心整秒读秒
    const progress = 1 - clamp01(t / RESPAWN_T0);
    paintSpawnRing(ctx, 'player', {
      centerX: cx,
      centerY: cy,
      scale: RING_SCALE,
      progress,
      rotation: t * 0.14,
      phase: t * 1.2,
      alpha: 0.96,
    });
    const remain = spawnRespawnProgress(progress, 1) * SPAWN_FEEDBACK.respawnDelay;
    const seconds = Math.max(1, Math.ceil(remain - 1e-4));
    ctx.save();
    const halo = ctx.createRadialGradient(cx, cy, 2, cx, cy, 96);
    halo.addColorStop(0, 'rgba(7, 12, 23, 0.74)');
    halo.addColorStop(0.6, 'rgba(7, 12, 23, 0.4)');
    halo.addColorStop(1, 'rgba(7, 12, 23, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, 96, 0, TAU);
    ctx.fill();
    ctx.restore();
    label(ctx, cx, cy + 22, String(seconds), '#7dd3fc', 'bold 64px "Segoe UI", "Microsoft YaHei", sans-serif');
    // 环内说明文字加暗底条，避免与倒计时环的内圈虚线叠在一起
    ctx.save();
    const reLabel = '秒后重生 · 基地停机坪';
    ctx.font = '700 12px "Microsoft YaHei", sans-serif';
    const reW = ctx.measureText(reLabel).width;
    ctx.fillStyle = 'rgba(7, 12, 23, 0.72)';
    ctx.fillRect(cx - reW / 2 - 9, cy + 36, reW + 18, 21);
    ctx.fillStyle = 'rgba(226, 232, 240, 0.98)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(reLabel, cx, cy + 46.5);
    ctx.restore();
    label(ctx, cx, cy + 206, `复活倒计时环 · progress ${(progress * 100).toFixed(0)}% · 半径 ${SPAWN_FEEDBACK.respawnRingRadiusCells} 格`, 'rgba(142, 160, 186, 0.9)');
    label(ctx, 30, 34, 'HELI CAM · 镜头已移回基地', 'rgba(52, 211, 153, 0.82)', 'bold 12px Consolas, "Microsoft YaHei", monospace', 'left');
  } else {
    const age = t - RESPAWN_T0;
    // 地面信标环（淡出）
    const ringA = 0.94 * clamp01(1 - age / 1.5);
    if (ringA > 0.004) {
      paintSpawnRing(ctx, 'player', {
        centerX: cx,
        centerY: cy,
        scale: RING_SCALE,
        rotation: age * 0.2,
        phase: age * 0.9,
        alpha: ringA,
      });
    }
    // 车体在闪光前后淡入
    const tankA = smoothstep(clamp01(age / 0.24));
    drawDemoTank(ctx, CENTER_TANK, STAGE_CELL, tankA);
    // 复活序列帧
    if (age < SPAWN_FEEDBACK.respawnSequenceLife) {
      const frame = spawnSequenceFrameAt('respawn', age);
      const alpha = spawnSequenceHoldAlpha('respawn', age);
      paintRespawnSequenceFrame(ctx, 'player', frame, {
        centerX: cx,
        centerY: cy,
        scale: SEQ_SCALE,
        alpha,
      });
    }
    // 顶部复活横幅
    drawStageBanner(ctx, respawnBannerCanvas, age, SPAWN_FEEDBACK.respawnBannerLife, 540, 10);
    label(ctx, cx, cy + 154, 'PLAYER · 天蓝 + 复生翡翠 · 基地停机坪复活序列 8 帧 0.11s/帧', 'rgba(186, 230, 253, 0.85)');
    label(ctx, 30, 34, 'HELI CAM · 已降落基地 · 停机坪复活', 'rgba(52, 211, 153, 0.82)', 'bold 12px Consolas, "Microsoft YaHei", monospace', 'left');
  }

  drawVignette(ctx);
  drawStageChrome(ctx, 'respawn', t);
}

function drawStageChrome(ctx: CanvasRenderingContext2D, mode: Mode, t: number): void {
  label(
    ctx,
    30,
    STAGE_H - 24,
    mode === 'deploy'
      ? 'PRECISION SANDBOX · DEPLOY SEQUENCE · 8F / 0.10s + BANNER 2.6s'
      : 'HELI CAM → BASE PAD · COUNTDOWN RING 1→0 + 8F / 0.11s + BANNER 2.2s',
    'rgba(100, 116, 139, 0.92)',
    '11px Consolas, monospace',
    'left',
  );
  label(
    ctx,
    STAGE_W - 30,
    STAGE_H - 24,
    `T+${t.toFixed(2)}s`,
    mode === 'deploy' ? 'rgba(245, 196, 81, 0.86)' : 'rgba(52, 211, 153, 0.86)',
    'bold 12px Consolas, monospace',
    'right',
  );
}

/* ───────────────────────── 元素引用 ───────────────────────── */

const stageCanvas = $<HTMLCanvasElement>('stage-canvas');
const stageCtx = ctx2d(stageCanvas);
const badgeEl = $<HTMLSpanElement>('stage-badge');
const stageTelemetry = $<HTMLParagraphElement>('stage-telemetry');
const replayBtn = $<HTMLButtonElement>('btn-replay');
const loopCheck = $<HTMLInputElement>('chk-loop');
const slider = $<HTMLInputElement>('stage-time');
const timeOut = $<HTMLOutputElement>('stage-time-out');
const frameReadout = $<HTMLSpanElement>('stage-frame-readout');
const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.sp-tab'));

interface FrameCell {
  kind: SpawnFlowKind;
  index: number;
  el: HTMLButtonElement;
}
const frameCells: FrameCell[] = [];
let selectedFrameKey = '';

/* ───────────────────────── 关键帧胶片条 ───────────────────────── */

function buildStrip(containerId: string, kind: SpawnFlowKind, side: SpawnArtSide): void {
  const strip = $<HTMLDivElement>(containerId);
  const spec = spawnFlowSpec(kind);
  for (let i = 0; i < SPAWN_ART_FRAME_COUNT; i += 1) {
    const frameSpec = spec.frames[i];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sp-frame-cell';
    btn.dataset.frame = String(i);
    btn.dataset.kind = kind;
    btn.setAttribute('aria-label', `${spec.name} 第 ${i + 1} 帧 ${frameSpec.label}，t=${frameSpec.time.toFixed(2)} 秒`);

    const stage = document.createElement('div');
    stage.className = 'sp-frame-stage checker';
    stage.appendChild(renderSpawnSequenceFrameCanvas(kind, side, i, side === 'player' ? 150 : 110));

    const meta = document.createElement('div');
    meta.className = 'sp-frame-meta';
    const code = document.createElement('b');
    code.textContent = `F${String(i + 1).padStart(2, '0')}`;
    const time = document.createElement('span');
    time.textContent = `${frameSpec.time.toFixed(2)}s`;
    meta.append(code, time);

    const lab = document.createElement('div');
    lab.className = 'sp-frame-label';
    lab.textContent = frameSpec.label;

    btn.append(stage, meta, lab);
    strip.appendChild(btn);
    frameCells.push({ kind, index: i, el: btn });
  }
}

/* ───────────────────────── 倒计时环交互演示 ───────────────────────── */

const ringCanvas = $<HTMLCanvasElement>('ring-canvas');
const ringCtx = ctx2d(ringCanvas);
const ringSide = $<HTMLSelectElement>('ring-side');
const ringProgress = $<HTMLInputElement>('ring-progress');
const ringProgressOut = $<HTMLOutputElement>('ring-progress-out');

function drawRingDemo(phase: number): void {
  const w = ringCanvas.width;
  const h = ringCanvas.height;
  ringCtx.clearRect(0, 0, w, h);
  ringCtx.fillStyle = '#081322';
  ringCtx.fillRect(0, 0, w, h);
  // 网格
  ringCtx.strokeStyle = 'rgba(96, 165, 250, 0.075)';
  ringCtx.lineWidth = 1;
  for (let x = 0; x <= w; x += 28) {
    ringCtx.beginPath();
    ringCtx.moveTo(x + 0.5, 0);
    ringCtx.lineTo(x + 0.5, h);
    ringCtx.stroke();
  }
  for (let y = 0; y <= h; y += 28) {
    ringCtx.beginPath();
    ringCtx.moveTo(0, y + 0.5);
    ringCtx.lineTo(w, y + 0.5);
    ringCtx.stroke();
  }
  const side = ringSide.value === 'enemy' ? 'enemy' : 'player';
  const progress = clamp01(Number(ringProgress.value) / 1000);
  paintSpawnRing(ringCtx, side, {
    centerX: w / 2,
    centerY: h / 2,
    scale: 132 / RESPAWN_RING_ART.outerRadius,
    progress,
    phase,
  });
  const remain = progress * SPAWN_FEEDBACK.respawnDelay;
  ringProgressOut.textContent = `${remain.toFixed(1)}s · ${Math.round(progress * 100)}%`;
}

/* ───────────────────────── 面板填充 ───────────────────────── */

function fillPanels(): void {
  $<HTMLParagraphElement>('deploy-banner-note').textContent = DEPLOY_BANNER_ART.designNote;
  $<HTMLParagraphElement>('respawn-banner-note').textContent = RESPAWN_BANNER_ART.designNote;
  $<HTMLParagraphElement>('ring-note').textContent = RESPAWN_RING_ART.designNote;

  // 文件清单
  const grid = $<HTMLDivElement>('file-grid');
  for (const f of SPAWN_ART_FILES) {
    const a = document.createElement('a');
    a.className = 'sp-file';
    a.href = `/assets/spawn/${f.file}`;
    a.target = '_blank';
    a.rel = 'noopener';
    const top = document.createElement('div');
    top.className = 'sp-file-top';
    const labelEl = document.createElement('b');
    labelEl.textContent = f.label;
    const size = document.createElement('span');
    size.textContent = f.size;
    top.append(labelEl, size);
    const name = document.createElement('div');
    name.className = 'sp-file-name';
    name.textContent = f.file;
    const note = document.createElement('div');
    note.className = 'sp-file-note';
    note.textContent = f.note;
    a.append(top, name, note);
    grid.appendChild(a);
  }

  // 色板
  const wrap = $<HTMLDivElement>('palette-row');
  const entries: Array<[keyof typeof SPAWN_ART_PALETTE, string]> = [
    ['gold', '部署金'],
    ['goldLight', '部署亮金'],
    ['emerald', '复生翡翠'],
    ['emeraldLight', '翡翠亮'],
    ['player', '我方天蓝'],
    ['playerLight', '天蓝亮'],
    ['enemy', '敌方玫红'],
    ['enemyLight', '玫红亮'],
    ['ceramic', '陶瓷装甲'],
    ['ceramicShade', '陶瓷暗面'],
    ['mechanicalHi', '机械亮面'],
    ['structure', '结构暗部'],
  ];
  for (const [key, name] of entries) {
    const hex = SPAWN_ART_PALETTE[key];
    const item = document.createElement('div');
    item.className = 'sp-swatch';
    const chip = document.createElement('i');
    chip.style.setProperty('--c', hex);
    chip.setAttribute('aria-hidden', 'true');
    const text = document.createElement('div');
    const b = document.createElement('b');
    b.textContent = name;
    const code = document.createElement('span');
    code.textContent = `${hex} · ${key}`;
    text.append(b, code);
    item.append(chip, text);
    wrap.appendChild(item);
  }

  // 规则
  const rulesEl = $<HTMLDListElement>('rules-list');
  const rules: Array<[string, string]> = [
    ['序列帧', `4×2 图集 ${DEPLOY_SEQUENCE_ART.atlasWidth}×${DEPLOY_SEQUENCE_ART.atlasHeight} · 单帧 512×512 · 锚点 (256,256) · 安全边 ${DEPLOY_SEQUENCE_ART.safeMargin}px`],
    ['加入战斗', `8 帧 × ${DEPLOY_SEQUENCE_ART.frameDuration.toFixed(2)}s = ${DEPLOY_SEQUENCE_ART.totalDuration.toFixed(2)}s + 末帧保持 ${DEPLOY_SEQUENCE_ART.hold.toFixed(2)}s（总 ${DEPLOY_SEQUENCE_ART.life.toFixed(2)}s）`],
    ['复活', `8 帧 × ${RESPAWN_SEQUENCE_ART.frameDuration.toFixed(2)}s = ${RESPAWN_SEQUENCE_ART.totalDuration.toFixed(2)}s + 末帧保持 ${RESPAWN_SEQUENCE_ART.hold.toFixed(2)}s（总 ${RESPAWN_SEQUENCE_ART.life.toFixed(2)}s）`],
    ['横幅', `deploy ${SPAWN_FEEDBACK.deployBannerLife.toFixed(1)}s / respawn ${SPAWN_FEEDBACK.respawnBannerLife.toFixed(1)}s · 入场 ${SPAWN_FEEDBACK.bannerEnterTime.toFixed(2)}s / 退场 ${SPAWN_FEEDBACK.bannerExitTime.toFixed(2)}s`],
    ['世界半径', `序列 ${SPAWN_FEEDBACK.deploySequenceRadiusCells} 格（最大半径 240px）· 倒计时环 ${SPAWN_FEEDBACK.respawnRingRadiusCells} 格（外环 224px）`],
    ['复活延迟', `${SPAWN_FEEDBACK.respawnDelay}s（SPAWN_RESPAWN_DELAY = RESPAWN_DELAY）`],
    ['语义色', `部署金 ${PAL.gold} · 复生翡翠 ${PAL.emerald} · 我方 ${PAL.player} · 敌方 ${PAL.enemy}`],
  ];
  for (const [k, v] of rules) {
    const row = document.createElement('div');
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    row.append(dt, dd);
    rulesEl.appendChild(row);
  }
}

/* ───────────────────────── 舞台控制 ───────────────────────── */

function durationOf(mode: Mode): number {
  return mode === 'deploy' ? DEPLOY_STAGE_DURATION : RESPAWN_STAGE_DURATION;
}

function updateBadge(): void {
  if (state.mode === 'deploy') {
    badgeEl.textContent = `8 FRAMES · 0.10s/帧 · 部署金 ${PAL.gold}`;
    badgeEl.style.borderColor = 'rgba(245, 196, 81, 0.34)';
    badgeEl.style.background = 'rgba(245, 196, 81, 0.07)';
    badgeEl.style.color = PAL.goldLight;
  } else {
    badgeEl.textContent = `8 FRAMES · 0.11s/帧 · 复生翡翠 ${PAL.emerald}`;
    badgeEl.style.borderColor = 'rgba(52, 211, 153, 0.34)';
    badgeEl.style.background = 'rgba(52, 211, 153, 0.07)';
    badgeEl.style.color = PAL.emeraldLight;
  }
}

function updateFrameSelection(): void {
  let activeKind: SpawnFlowKind | null = null;
  let activeIndex = -1;
  if (state.mode === 'deploy') {
    if (state.time <= DEPLOY_SEQUENCE_ART.life) {
      activeKind = 'deploy';
      activeIndex = spawnSequenceFrameAt('deploy', Math.min(state.time, DEPLOY_SEQUENCE_ART.totalDuration - 0.001));
    }
  } else if (state.time >= RESPAWN_T0) {
    const age = state.time - RESPAWN_T0;
    if (age <= RESPAWN_SEQUENCE_ART.life) {
      activeKind = 'respawn';
      activeIndex = spawnSequenceFrameAt('respawn', Math.min(age, RESPAWN_SEQUENCE_ART.totalDuration - 0.001));
    }
  }
  const key = activeKind ? `${activeKind}:${activeIndex}` : '';
  if (key === selectedFrameKey) return;
  selectedFrameKey = key;
  for (const cell of frameCells) {
    const on = cell.kind === activeKind && cell.index === activeIndex;
    cell.el.classList.toggle('active', on);
    cell.el.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}

function syncControls(): void {
  const dur = durationOf(state.mode);
  const ratio = clamp01(state.time / dur);
  slider.value = String(Math.round(ratio * 1000));
  timeOut.textContent = `${state.time.toFixed(2)}s`;
  if (state.mode === 'deploy') {
    if (state.time <= DEPLOY_SEQUENCE_ART.totalDuration) {
      frameReadout.textContent = `FRAME ${String(spawnSequenceFrameAt('deploy', state.time) + 1).padStart(2, '0')}/08`;
    } else if (state.time <= SPAWN_FEEDBACK.deploySequenceLife) {
      frameReadout.textContent = 'HOLD · 末帧淡出';
    } else {
      frameReadout.textContent = 'BANNER · 停留';
    }
  } else if (state.time < RESPAWN_T0) {
    frameReadout.textContent = `RING ${Math.round((1 - state.time / RESPAWN_T0) * 100)}%`;
  } else {
    const age = state.time - RESPAWN_T0;
    if (age <= RESPAWN_SEQUENCE_ART.totalDuration) {
      frameReadout.textContent = `FRAME ${String(spawnSequenceFrameAt('respawn', age) + 1).padStart(2, '0')}/08`;
    } else if (age <= SPAWN_FEEDBACK.respawnSequenceLife) {
      frameReadout.textContent = 'HOLD · 末帧淡出';
    } else {
      frameReadout.textContent = 'BANNER · 停留';
    }
  }
}

function updateTelemetry(): void {
  if (state.mode === 'deploy') {
    if (state.time <= DEPLOY_SEQUENCE_ART.life) {
      const idx = spawnSequenceFrameAt('deploy', Math.min(state.time, DEPLOY_SEQUENCE_ART.totalDuration - 0.001));
      const f = DEPLOY_SEQUENCE_ART.frames[idx];
      stageTelemetry.textContent =
        `FRAME ${String(idx + 1).padStart(2, '0')} / 08 · ${f.key} · ${f.label} · t=${state.time.toFixed(2)}s` +
        ` · 主环半径 ${f.ringRadius}px · 主环透明度 ${f.ringAlpha.toFixed(2)} · 装甲模块 ${f.plateCount} 块 · 闪爆 ${f.flash.toFixed(2)} · 护盾 ${f.shieldRadius}px` +
        ` · 横幅 AGE ${Math.min(state.time, SPAWN_FEEDBACK.deployBannerLife).toFixed(2)}s / ${SPAWN_FEEDBACK.deployBannerLife.toFixed(1)}s`;
    } else {
      stageTelemetry.textContent =
        `DEPLOY ${DEPLOY_SEQUENCE_ART.totalDuration.toFixed(2)}s（8 帧）播放完毕 · 末帧保持淡出 ${DEPLOY_SEQUENCE_ART.hold.toFixed(2)}s` +
        ` · deploy-banner.png 横幅停留至 ${SPAWN_FEEDBACK.deployBannerLife.toFixed(1)}s 后淡出 · t=${state.time.toFixed(2)}s`;
    }
  } else if (state.time < RESPAWN_T0) {
    const progress = 1 - state.time / RESPAWN_T0;
    const remain = progress * SPAWN_FEEDBACK.respawnDelay;
    stageTelemetry.textContent =
      `COUNTDOWN · 复活倒计时环 progress=${progress.toFixed(2)} · 剩余 ${remain.toFixed(1)}s / ${SPAWN_FEEDBACK.respawnDelay}s` +
      ` · paintSpawnRing(player, { progress }) · 外环半径 ${RESPAWN_RING_ART.outerRadius}px · t=${state.time.toFixed(2)}s`;
  } else {
    const age = state.time - RESPAWN_T0;
    if (age <= RESPAWN_SEQUENCE_ART.life) {
      const idx = spawnSequenceFrameAt('respawn', Math.min(age, RESPAWN_SEQUENCE_ART.totalDuration - 0.001));
      const f = RESPAWN_SEQUENCE_ART.frames[idx];
      stageTelemetry.textContent =
        `FRAME ${String(idx + 1).padStart(2, '0')} / 08 · ${f.key} · ${f.label} · 序列 t=${age.toFixed(2)}s` +
        ` · 主环半径 ${f.ringRadius}px · 装甲模块 ${f.plateCount} 块 · 闪爆 ${f.flash.toFixed(2)} · 护盾 ${f.shieldRadius}px` +
        ` · 横幅 AGE ${Math.min(age, SPAWN_FEEDBACK.respawnBannerLife).toFixed(2)}s / ${SPAWN_FEEDBACK.respawnBannerLife.toFixed(1)}s`;
    } else {
      stageTelemetry.textContent =
        `RESPAWN ${RESPAWN_SEQUENCE_ART.totalDuration.toFixed(2)}s（8 帧）播放完毕 · 末帧淡出 ${RESPAWN_SEQUENCE_ART.hold.toFixed(2)}s` +
        ` · respawn-banner.png 横幅展示至 ${SPAWN_FEEDBACK.respawnBannerLife.toFixed(1)}s · 车体已恢复行动 · t=${state.time.toFixed(2)}s`;
    }
  }
}

function setMode(mode: Mode, autoplay = true): void {
  state.mode = mode;
  state.time = 0;
  state.playing = autoplay;
  for (const tab of tabs) {
    const on = tab.dataset.mode === mode;
    tab.classList.toggle('active', on);
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  updateBadge();
  updateFrameSelection();
  syncControls();
  updateTelemetry();
}

tabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    const mode = tab.dataset.mode;
    if (mode === 'deploy' || mode === 'respawn') setMode(mode, true);
  });
});

replayBtn.addEventListener('click', () => {
  state.time = 0;
  state.playing = true;
  syncControls();
  updateTelemetry();
});

loopCheck.addEventListener('change', () => {
  state.loop = loopCheck.checked;
});

slider.addEventListener('input', () => {
  state.time = (Number(slider.value) / 1000) * durationOf(state.mode);
  state.playing = false;
  syncControls();
  updateTelemetry();
  updateFrameSelection();
});

for (const stripId of ['deploy-strip-player', 'deploy-strip-enemy', 'respawn-strip-player', 'respawn-strip-enemy']) {
  $(stripId).addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-frame]');
    if (!btn) return;
    const idx = Number(btn.dataset.frame);
    const kind = btn.dataset.kind;
    if (!Number.isFinite(idx) || (kind !== 'deploy' && kind !== 'respawn')) return;
    setMode(kind, false);
    const frameT = spawnSequenceFrameTime(kind, idx);
    state.time = kind === 'deploy' ? frameT + 0.001 : RESPAWN_T0 + frameT + 0.001;
    syncControls();
    updateTelemetry();
    updateFrameSelection();
  });
}

ringSide.addEventListener('change', () => drawRingDemo(performance.now() * 0.0002));
ringProgress.addEventListener('input', () => drawRingDemo(performance.now() * 0.0002));

/* ───────────────────────── 初始化与主循环 ───────────────────────── */

buildStrip('deploy-strip-player', 'deploy', 'player');
buildStrip('deploy-strip-enemy', 'deploy', 'enemy');
buildStrip('respawn-strip-player', 'respawn', 'player');
buildStrip('respawn-strip-enemy', 'respawn', 'enemy');
fillPanels();
setMode('deploy', true);

let lastTime = performance.now();

function tick(now: number): void {
  const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;
  const dur = durationOf(state.mode);

  if (state.playing) {
    state.time += dt;
    if (state.time >= dur) {
      if (state.loop) {
        state.time %= dur;
      } else {
        state.time = dur;
        state.playing = false;
      }
    }
  }

  if (state.mode === 'deploy') drawDeployStage(stageCtx, state.time);
  else drawRespawnStage(stageCtx, state.time);
  drawRingDemo(now * 0.00022);

  syncControls();
  updateTelemetry();
  updateFrameSelection();
  requestAnimationFrame(tick);
}

requestAnimationFrame(tick);

(window as unknown as { __spawnPreviewReady?: boolean }).__spawnPreviewReady = true;
