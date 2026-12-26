import './preview.css';
import { CHASSIS_MODELS, type ChassisId } from '../chassis/chassisModel';
import { paintChassis } from '../chassis/chassisTexture';
import { paintWeapon } from '../weapons/weaponTexture';
import {
  HIT_ART_DIRECTION,
  HIT_ART_IMPACTS,
  HIT_ART_IMPACT_ORDER,
  HIT_ART_MASTER_SIZE,
  HIT_ART_MARKERS,
  HIT_ART_MARKER_ORDER,
  HIT_ART_SAFE_RADIUS,
  HIT_ART_TEXTURE_SCALE,
  HIT_ART_TEXTURE_SIZE,
  HIT_FEEDBACK,
  hitImpactKindFor,
  hitImpactLife,
  hitMarkerKindFor,
  hitMarkerLife,
  hitShakeAmplitude,
  paintDamageVignette,
  paintHitDirection,
  paintHitImpact,
  paintHitMarker,
  paintTankHitFlash,
  type HitArtKind,
  type HitMarkerKind,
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

type HitAction =
  | 'enemy-penetrate'
  | 'enemy-deflect'
  | 'enemy-kill'
  | 'player-penetrate'
  | 'player-deflect'
  | 'wall';

const AUTO_CYCLE: readonly HitAction[] = [
  'enemy-penetrate',
  'enemy-deflect',
  'enemy-kill',
  'player-penetrate',
  'player-deflect',
  'wall',
];

interface ImpactFx {
  kind: HitArtKind;
  x: number;
  y: number;
  rotation: number;
  age: number;
  life: number;
}

interface MarkerFx {
  kind: HitMarkerKind;
  x: number;
  y: number;
  age: number;
  life: number;
}

interface FloatFx {
  text: string;
  color: string;
  x: number;
  y: number;
  age: number;
  life: number;
  big: boolean;
}

interface DirFx {
  angle: number;
  age: number;
  life: number;
  strong: boolean;
}

const state = {
  guides: true,
  auto: false,
  autoTimer: 0.2,
  autoIndex: 0,
  time: 0,
  lastAction: '待触发 · 点击上方按钮演示受击反馈',
};

const mainCanvas = $<HTMLCanvasElement>('stage-main');
const mainCtx = ctx2d(mainCanvas);
const stageBadge = $<HTMLSpanElement>('stage-badge');
const mainTelemetry = $<HTMLParagraphElement>('main-telemetry');
const guidesCheck = $<HTMLInputElement>('ctrl-guides');
const autoCheck = $<HTMLInputElement>('ctrl-auto');
const actionButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-hit]'));

/** 主舞台 2× 预览（相对整合版 CELL = 32 px 放大 2 倍） */
const STAGE_CELL_PX = 64;
const ZOOM = STAGE_CELL_PX / 32;

const PLAYER = { x: 336, y: 316, rot: 0, chassis: 'medium-tank' as ChassisId, hullCells: 2.85, weapon: 'standard-cannon' as const };
const ENEMY = { x: 800, y: 300, rot: Math.PI, chassis: 'heavy-tank' as ChassisId, hullCells: 3.15, weapon: 'heavy-cannon' as const };
const WALL = { x: 568, y: 112, w: 210, h: 62 };
/** 受击点：敌方左舷（炮弹自左向右飞来）/ 我方右舷（炮弹自右向左飞来）/ 墙体下缘 */
const ENEMY_HIT = { x: ENEMY.x - 112, y: ENEMY.y + 8, rotation: 0 };
const PLAYER_HIT = { x: PLAYER.x + 96, y: PLAYER.y + 6, rotation: Math.PI };
const WALL_HIT = { x: WALL.x - 22, y: WALL.y + WALL.h / 2 + 4, rotation: -0.28 };

let impacts: ImpactFx[] = [];
let markers: MarkerFx[] = [];
let floats: FloatFx[] = [];
let directions: DirFx[] = [];
let playerFlash = 0;
let enemyFlash = 0;
let vignette = 0;
let shake = { age: 0, life: 0, amp: 0 };

/* ───────────────────────── 场景绘制 ───────────────────────── */

function drawDemoTank(
  ctx: CanvasRenderingContext2D,
  spec: typeof PLAYER | typeof ENEMY,
  cellPx: number,
): void {
  const model = CHASSIS_MODELS[spec.chassis];
  const tankScale = cellPx * (spec.hullCells / model.size.length);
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
    rotation: spec.rot + (spec === PLAYER ? -0.22 : 0.22),
    recoil: 0,
  });
}

function drawWallSlab(ctx: CanvasRenderingContext2D): void {
  const { x, y, w, h } = WALL;
  ctx.save();
  ctx.fillStyle = '#0B1424';
  ctx.strokeStyle = '#07101E';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - h / 2, w, h, 6);
  ctx.fill();
  ctx.stroke();
  // 砖缝
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.34)';
  ctx.lineWidth = 1.4;
  const rows = 3;
  const rh = h / rows;
  for (let r = 0; r < rows; r += 1) {
    const yy = y - h / 2 + r * rh;
    ctx.beginPath();
    ctx.moveTo(x - w / 2 + 3, yy);
    ctx.lineTo(x + w / 2 - 3, yy);
    ctx.stroke();
    const offset = r % 2 === 0 ? 0 : w / 8;
    for (let bx = x - w / 2 + w / 4 + offset; bx < x + w / 2 - 6; bx += w / 4) {
      ctx.beginPath();
      ctx.moveTo(bx, yy);
      ctx.lineTo(bx, yy + rh);
      ctx.stroke();
    }
  }
  // 高光边
  ctx.strokeStyle = 'rgba(237, 243, 251, 0.22)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(x - w / 2 + 8, y - h / 2 + 4);
  ctx.lineTo(x + w / 2 - 8, y - h / 2 + 4);
  ctx.stroke();
  ctx.restore();
  label(ctx, x - w / 2 + 6, y + h / 2 + 18, '墙体（hitWall）', '#64748b', '11px Consolas, "Microsoft YaHei", monospace');
}

function drawGuides(ctx: CanvasRenderingContext2D, x: number, y: number, text: string): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.arc(x, y, HIT_ART_SAFE_RADIUS * HIT_ART_TEXTURE_SCALE * (ZOOM / 2), 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(237, 243, 251, 0.6)';
  ctx.beginPath();
  ctx.moveTo(x - 10, y);
  ctx.lineTo(x + 10, y);
  ctx.moveTo(x, y - 10);
  ctx.lineTo(x, y + 10);
  ctx.stroke();
  ctx.restore();
  label(ctx, x + 14, y + 22, text, '#64748b', '10.5px Consolas, "Microsoft YaHei", monospace');
}

function drawMain(): void {
  const ctx = mainCtx;
  const w = mainCanvas.width;
  const h = mainCanvas.height;
  drawBackdrop(ctx, w, h, 32);

  // 镜头震动（受击 / 殉爆时世界层抖动，屏幕红晕不抖）
  let ox = 0;
  let oy = 0;
  if (shake.age < shake.life && shake.life > 0) {
    const k = 1 - shake.age / shake.life;
    ox = Math.sin(shake.age * 96) * shake.amp * k;
    oy = Math.cos(shake.age * 74) * shake.amp * 0.7 * k;
  }

  ctx.save();
  ctx.translate(ox, oy);

  drawWallSlab(ctx);
  drawDemoTank(ctx, PLAYER, STAGE_CELL_PX);
  drawDemoTank(ctx, ENEMY, STAGE_CELL_PX);

  const impactScale = HIT_FEEDBACK.impactScale * ZOOM;
  const markerScale = HIT_FEEDBACK.markerScale * ZOOM;
  const dirScale = (HIT_FEEDBACK.directionRadiusCells * STAGE_CELL_PX) / HIT_ART_DIRECTION.radius;

  if (state.guides) {
    drawGuides(ctx, ENEMY_HIT.x, ENEMY_HIT.y, '敌方受击点');
    drawGuides(ctx, PLAYER_HIT.x, PLAYER_HIT.y, '我方受击点');
    drawGuides(ctx, WALL_HIT.x, WALL_HIT.y, '墙体受击点');
  }

  // 坦克受击闪白
  if (enemyFlash > 0) {
    paintTankHitFlash(ctx, {
      centerX: ENEMY.x,
      centerY: ENEMY.y,
      radiusPx: 132,
      side: 'enemy',
      progress: 1 - enemyFlash / HIT_FEEDBACK.tankFlashLife,
    });
  }
  if (playerFlash > 0) {
    paintTankHitFlash(ctx, {
      centerX: PLAYER.x,
      centerY: PLAYER.y,
      radiusPx: 122,
      side: 'player',
      progress: 1 - playerFlash / HIT_FEEDBACK.tankFlashLife,
    });
  }

  // 受击爆点
  for (const fx of impacts) {
    paintHitImpact(ctx, fx.kind, {
      centerX: fx.x,
      centerY: fx.y,
      scale: impactScale,
      rotation: fx.rotation,
      progress: clamp(fx.age / fx.life, 0, 1),
    });
  }

  // 准星命中标记
  for (const m of markers) {
    paintHitMarker(ctx, m.kind, {
      centerX: m.x,
      centerY: m.y,
      scale: markerScale,
      progress: clamp(m.age / m.life, 0, 1),
    });
  }

  // 受击方向指示（围绕我方坦克，指向攻击来源）
  for (const d of directions) {
    paintHitDirection(ctx, {
      centerX: PLAYER.x,
      centerY: PLAYER.y,
      scale: dirScale,
      rotation: d.angle,
      progress: clamp(d.age / d.life, 0, 1),
      alpha: d.strong ? 1 : 0.82,
    });
  }

  // 飘字
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const f of floats) {
    const t = clamp(f.age / f.life, 0, 1);
    ctx.globalAlpha = 1 - t * t;
    ctx.fillStyle = f.color;
    ctx.font = f.big
      ? 'bold 20px "Segoe UI", "Microsoft YaHei", sans-serif'
      : 'bold 15px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.fillText(f.text, f.x, f.y - f.age * 34);
  }
  ctx.restore();

  ctx.restore();

  // 屏幕受击红晕（屏幕空间）
  if (vignette > 0) {
    paintDamageVignette(ctx, { width: w, height: h, alpha: clamp(vignette / HIT_FEEDBACK.vignetteLife, 0, 1) });
  }

  // 舞台标注
  label(ctx, 20, 28, '受击反馈实演 · 2× 预览（64 px/格）', '#edf3fb', 'bold 15px "Microsoft YaHei", "PingFang SC", sans-serif');
  label(
    ctx,
    20,
    50,
    `爆点缩放 ×${impactScale.toFixed(2)} · 命中标记 ×${markerScale.toFixed(2)} · 方向指示 ×${dirScale.toFixed(2)} · 震动 ${shake.age < shake.life ? shake.amp.toFixed(1) + ' px' : '0 px'}`,
    '#7f92ad',
    '12px Consolas, "Microsoft YaHei", monospace',
  );
  label(ctx, w - 20, 28, state.lastAction, '#fdba74', 'bold 13px "Microsoft YaHei", sans-serif', 'right');
  label(ctx, w - 20, 50, `贴图 ${HIT_ART_TEXTURE_SIZE}×${HIT_ART_TEXTURE_SIZE} @${HIT_ART_TEXTURE_SCALE}× · 母版 ${HIT_ART_MASTER_SIZE}`, '#64748b', '11px Consolas, monospace', 'right');

  stageBadge.textContent = state.lastAction;
  const active = [
    impacts.length > 0 ? `爆点 ${impacts.length}` : '',
    markers.length > 0 ? `命中标记 ${markers.length}` : '',
    directions.length > 0 ? '受击方向' : '',
    enemyFlash > 0 || playerFlash > 0 ? '坦克闪白' : '',
    vignette > 0 ? '屏幕红晕' : '',
    shake.age < shake.life ? '镜头震动' : '',
  ].filter(Boolean);
  mainTelemetry.textContent = active.length > 0 ? `当前反馈：${active.join(' · ')}` : '当前无反馈 · 点击上方按钮或开启自动连发演示受击反馈';
}

/* ───────────────────────── 触发受击 ───────────────────────── */

function addImpact(kind: HitArtKind, at: { x: number; y: number; rotation: number }): void {
  impacts.push({ kind, x: at.x, y: at.y, rotation: at.rotation, age: 0, life: hitImpactLife(kind) });
}

function addMarker(kind: HitMarkerKind, x: number, y: number): void {
  markers.push({ kind, x, y, age: 0, life: hitMarkerLife(kind) });
}

function addFloat(text: string, color: string, x: number, y: number, big = false): void {
  floats.push({ text, color, x, y, age: 0, life: big ? 1.1 : 0.85, big });
}

function addShake(amp: number): void {
  shake = { age: 0, life: HIT_FEEDBACK.shakeLife, amp: Math.max(amp, shake.age < shake.life ? shake.amp * (1 - shake.age / shake.life) : 0) };
}

function trigger(action: HitAction): void {
  state.lastAction = `最近触发：${actionLabel(action)}`;
  if (action === 'enemy-penetrate' || action === 'enemy-deflect' || action === 'enemy-kill') {
    const penetrated = action !== 'enemy-deflect';
    const killed = action === 'enemy-kill';
    addImpact(hitImpactKindFor(penetrated, false), ENEMY_HIT);
    addMarker(hitMarkerKindFor(penetrated, killed), ENEMY_HIT.x - 8, ENEMY_HIT.y);
    enemyFlash = HIT_FEEDBACK.tankFlashLife;
    addShake(killed ? hitShakeAmplitude(true) : 1.6);
    if (killed) addFloat('击毁!', '#fb7185', ENEMY.x, ENEMY.y - 96, true);
    else if (penetrated) addFloat('-186', '#fde047', ENEMY.x, ENEMY.y - 96);
    else addFloat('未击穿', '#cbd5e1', ENEMY.x, ENEMY.y - 96);
    return;
  }
  if (action === 'player-penetrate' || action === 'player-deflect') {
    const penetrated = action === 'player-penetrate';
    addImpact(hitImpactKindFor(penetrated, false), PLAYER_HIT);
    playerFlash = HIT_FEEDBACK.tankFlashLife;
    vignette = penetrated ? HIT_FEEDBACK.vignetteLife : HIT_FEEDBACK.vignetteLife * 0.6;
    addShake(hitShakeAmplitude(penetrated));
    const angle = Math.atan2(ENEMY.y - PLAYER.y, ENEMY.x - PLAYER.x);
    directions.push({ angle, age: 0, life: HIT_FEEDBACK.directionLife, strong: penetrated });
    if (penetrated) addFloat('-140', '#fb7185', PLAYER.x, PLAYER.y - 96);
    else addFloat('未击穿', '#94a3b8', PLAYER.x, PLAYER.y - 96);
    return;
  }
  // wall
  addImpact(hitImpactKindFor(false, false, true), WALL_HIT);
  addShake(1.4);
  addFloat('墙体命中', '#cbd5e1', WALL_HIT.x, WALL_HIT.y - 44);
}

function actionLabel(action: HitAction): string {
  switch (action) {
    case 'enemy-penetrate':
      return '敌方被击穿（命中标记 penetrate）';
    case 'enemy-deflect':
      return '敌方未击穿（命中标记 deflect）';
    case 'enemy-kill':
      return '敌方被击毁（命中标记 kill）';
    case 'player-penetrate':
      return '我方被击穿（方向指示 + 红晕 + 震动）';
    case 'player-deflect':
      return '我方被弹开（弱方向指示 + 轻震动）';
    default:
      return '墙体命中（hitWall）';
  }
}

/* ───────────────────────── 贴图与组件卡片 ───────────────────────── */

function buildImpactCards(): void {
  const grid = $<HTMLElement>('impact-grid');
  for (const kind of HIT_ART_IMPACT_ORDER) {
    const model = HIT_ART_IMPACTS[kind];
    const card = document.createElement('article');
    card.className = 'asset-card';
    const stage = document.createElement('div');
    stage.className = 'ac-stage';
    const canvas = document.createElement('canvas');
    canvas.width = HIT_ART_TEXTURE_SIZE;
    canvas.height = HIT_ART_TEXTURE_SIZE;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const s = HIT_ART_TEXTURE_SCALE;
      // 安全半径与锚点辅助线
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.34)';
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(canvas.width / 2, canvas.height / 2, HIT_ART_SAFE_RADIUS * s, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(237, 243, 251, 0.4)';
      ctx.beginPath();
      ctx.moveTo(canvas.width / 2 - 14, canvas.height / 2);
      ctx.lineTo(canvas.width / 2 + 14, canvas.height / 2);
      ctx.moveTo(canvas.width / 2, canvas.height / 2 - 14);
      ctx.lineTo(canvas.width / 2, canvas.height / 2 + 14);
      ctx.stroke();
      ctx.restore();
      paintHitImpact(ctx, kind, {
        centerX: canvas.width / 2,
        centerY: canvas.height / 2,
        scale: s,
        progress: 0.06,
      });
    }
    stage.appendChild(canvas);
    const head = document.createElement('div');
    head.className = 'ac-head';
    const b = document.createElement('b');
    b.textContent = model.label;
    const en = document.createElement('span');
    en.textContent = model.nameEn;
    head.append(b, en);
    const note = document.createElement('p');
    note.className = 'ac-note';
    note.textContent = model.designNote;
    const meta = document.createElement('div');
    meta.className = 'ac-meta';
    meta.textContent = `爆点半径 ${model.burstRadius} · 尖角 ${model.spikeCount} · 破片 ${model.shards} · 火花 ${model.sparks} · 环半径 ${model.ringRadius} · 存活 ${hitImpactLife(kind).toFixed(2)} s`;
    card.append(stage, head, note, meta);
    grid.appendChild(card);
  }
}

function buildComponentCards(): void {
  const grid = $<HTMLElement>('comp-grid');

  const addCard = (
    title: string,
    en: string,
    note: string,
    meta: string,
    paint: (ctx: CanvasRenderingContext2D, size: number) => void,
  ): void => {
    const card = document.createElement('article');
    card.className = 'asset-card';
    const stage = document.createElement('div');
    stage.className = 'ac-stage';
    const canvas = document.createElement('canvas');
    canvas.width = HIT_ART_TEXTURE_SIZE;
    canvas.height = HIT_ART_TEXTURE_SIZE;
    const ctx = canvas.getContext('2d');
    if (ctx) paint(ctx, HIT_ART_TEXTURE_SIZE);
    stage.appendChild(canvas);
    const head = document.createElement('div');
    head.className = 'ac-head';
    const b = document.createElement('b');
    b.textContent = title;
    const e = document.createElement('span');
    e.textContent = en;
    head.append(b, e);
    const n = document.createElement('p');
    n.className = 'ac-note';
    n.textContent = note;
    const m = document.createElement('div');
    m.className = 'ac-meta';
    m.textContent = meta;
    card.append(stage, head, n, m);
    grid.appendChild(card);
  };

  for (const kind of HIT_ART_MARKER_ORDER) {
    const model = HIT_ART_MARKERS[kind];
    addCard(
      model.label,
      model.nameEn,
      model.designNote,
      `刻线 ${model.armInner}–${model.armOuter} · 宽 ${model.armWidth} · 存活 ${hitMarkerLife(kind).toFixed(2)} s`,
      (ctx, size) => {
        paintHitMarker(ctx, kind, { centerX: size / 2, centerY: size / 2, scale: HIT_ART_TEXTURE_SCALE, progress: 0.08 });
      },
    );
  }

  addCard(
    HIT_ART_DIRECTION.label,
    HIT_ART_DIRECTION.nameEn,
    HIT_ART_DIRECTION.note,
    `弧半径 ${HIT_ART_DIRECTION.radius} · 张角 ${HIT_ART_DIRECTION.spanDeg}° · 箭头尖端 ${HIT_ART_DIRECTION.arrowTipRadius} · 存活 ${HIT_FEEDBACK.directionLife.toFixed(2)} s`,
    (ctx, size) => {
      paintHitDirection(ctx, { centerX: size / 2, centerY: size / 2, scale: HIT_ART_TEXTURE_SCALE });
    },
  );

  addCard(
    '坦克受击闪白',
    'TANK HIT FLASH',
    '受击方车体叠加加色径向闪：敌方受击偏暖白（#FDE68A），我方受击偏玫红（#FB7185）；0.16 s 内平方衰减，叠加在受击爆点之下。',
    `半径 ≈ 车体半长 × 1.3 · 存活 ${HIT_FEEDBACK.tankFlashLife.toFixed(2)} s`,
    (ctx, size) => {
      drawBackdrop(ctx, size, size, 32);
      const model = CHASSIS_MODELS['medium-tank'];
      const scale = 1.12;
      paintChassis(ctx, 'medium-tank', { centerX: size / 2, centerY: size / 2, scale, rotation: -0.2 });
      paintTankHitFlash(ctx, {
        centerX: size / 2,
        centerY: size / 2,
        radiusPx: model.size.length * scale * 0.62,
        side: 'enemy',
        progress: 0.16,
      });
    },
  );

  addCard(
    '屏幕受击红晕',
    'DAMAGE VIGNETTE',
    '玩家坦克被命中时屏幕四边玫红渐入（中心透明）；被击穿强度 1.0，被弹开 0.6；随 0.42 s 计时器线性衰减，不随镜头震动偏移。',
    `颜色 #F43F5E · 内缘 52% 半径起 · 存活 ${HIT_FEEDBACK.vignetteLife.toFixed(2)} s`,
    (ctx, size) => {
      drawBackdrop(ctx, size, size, 32);
      paintDamageVignette(ctx, { width: size, height: size, alpha: 0.95 });
      label(ctx, size / 2, size / 2 + 5, '受击红晕', '#fecdd3', 'bold 15px "Microsoft YaHei", sans-serif', 'center');
    },
  );
}

function fillRules(): void {
  const grid = $<HTMLElement>('rules-grid');
  const fb = HIT_FEEDBACK;
  const pairs: Array<[string, string]> = [
    ['击穿爆点存活', `${fb.penetrateLife.toFixed(2)} s`],
    ['未击穿爆点存活', `${fb.deflectLife.toFixed(2)} s`],
    ['墙体爆点存活', `${fb.wallLife.toFixed(2)} s`],
    ['命中标记存活', `${fb.markerLife.toFixed(2)} s`],
    ['击毁标记存活', `${fb.killMarkerLife.toFixed(2)} s`],
    ['坦克受击闪白', `${fb.tankFlashLife.toFixed(2)} s`],
    ['受击方向指示', `${fb.directionLife.toFixed(2)} s`],
    ['屏幕受击红晕', `${fb.vignetteLife.toFixed(2)} s`],
    ['震动 · 未击穿', `${fb.shakeHit.toFixed(1)} px`],
    ['震动 · 击穿', `${fb.shakePenetrate.toFixed(1)} px`],
    ['震动 · 殉爆', `${fb.shakeExplode.toFixed(1)} px`],
    ['震动衰减时长', `${fb.shakeLife.toFixed(2)} s`],
    ['方向指示半径', `${fb.directionRadiusCells.toFixed(1)} 格`],
    ['命中标记缩放', `×${fb.markerScale.toFixed(2)}`],
    ['受击爆点缩放', `×${fb.impactScale.toFixed(2)}`],
    ['母版安全半径', `${HIT_ART_SAFE_RADIUS} px`],
  ];
  grid.innerHTML = pairs.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
}

/* ───────────────────────── 交互与主循环 ───────────────────────── */

for (const btn of actionButtons) {
  btn.addEventListener('click', () => {
    const action = btn.dataset.hit as HitAction | undefined;
    if (action) trigger(action);
    btn.blur();
  });
}

guidesCheck.addEventListener('change', () => {
  state.guides = guidesCheck.checked;
});

autoCheck.addEventListener('change', () => {
  state.auto = autoCheck.checked;
  state.autoTimer = 0.1;
});

let lastTime = performance.now();
function tick(now: number): void {
  const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;
  state.time += dt;

  if (state.auto) {
    state.autoTimer -= dt;
    if (state.autoTimer <= 0) {
      state.autoTimer = 0.68;
      trigger(AUTO_CYCLE[state.autoIndex % AUTO_CYCLE.length]);
      state.autoIndex += 1;
    }
  }

  for (const fx of impacts) fx.age += dt;
  impacts = impacts.filter((fx) => fx.age < fx.life);
  for (const m of markers) m.age += dt;
  markers = markers.filter((m) => m.age < m.life);
  for (const f of floats) f.age += dt;
  floats = floats.filter((f) => f.age < f.life);
  for (const d of directions) d.age += dt;
  directions = directions.filter((d) => d.age < d.life);
  if (shake.age < shake.life) shake.age += dt;
  if (playerFlash > 0) playerFlash = Math.max(0, playerFlash - dt);
  if (enemyFlash > 0) enemyFlash = Math.max(0, enemyFlash - dt);
  if (vignette > 0) vignette = Math.max(0, vignette - dt);

  drawMain();
  requestAnimationFrame(tick);
}

buildImpactCards();
buildComponentCards();
fillRules();
requestAnimationFrame(tick);
(window as unknown as { __hitPreviewReady?: boolean }).__hitPreviewReady = true;
