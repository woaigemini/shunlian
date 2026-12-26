/**
 * 基地受击与爆炸美术预览页（base-fx-preview.html）
 *
 * - 01 实战演示：双方基地（baseArt 底座 + 炮塔）+ BaseFxController + paintBaseFxGround/Overlay，
 *   按钮触发击穿 / 未击穿 / 炮塔受击 / 炮塔被毁 / 阶段跃迁 / 基地殉爆 / 重置，可开启循环自动演示；
 * - 02 受击爆点与炮塔殉爆贴图卡片（点击重播弹出动画）；
 * - 03 基地摧毁爆炸 8 帧翻转书（点击任意帧在战场重播殉爆）与殉爆焦痕；
 * - 04 反馈 / 阶段跃迁 / 环境战损规则、烘焙产物清单与色板。
 */

import './preview.css';
import type { BaseSide } from '../base';
import { baseDamageLevel, paintBaseDeck, paintBaseTurret } from '../baseArt';
import {
  BASE_AMBIENT_RULES,
  BASE_BREACH_STATES,
  BASE_EXPLOSION_FRAMES,
  BASE_EXPLOSION_SPEC,
  BASE_FX_FACTIONS,
  BASE_FX_FEEDBACK,
  BASE_FX_FILES,
  BASE_FX_PALETTE,
  BASE_FX_SPRITES,
  BASE_SCORCH_SPEC,
  BASE_TURRET_BURST,
  BaseFxController,
  paintBaseFxGround,
  paintBaseFxOverlay,
  paintBaseHitImpact,
  paintBaseTurretBurst,
  parseHitSpriteKey,
  renderBaseExplosionFrameCanvas,
  renderBaseExplosionScorchCanvas,
  type BaseFxSpriteKey,
} from './index';

declare global {
  interface Window {
    __baseFxPreviewReady?: boolean;
  }
}

const SIDES: readonly BaseSide[] = ['player', 'enemy'];
const LEVEL_LABELS = ['完好', '受损', '重创', '濒毁', '已毁'] as const;
const CELL = 40;
const STAGE_W = 1180;
const STAGE_H = 620;

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`缺少 #${id}`);
  return el as T;
}

/* ───────────────────────── 战场状态 ───────────────────────── */

interface PreviewTurret {
  hp: number;
  maxHp: number;
  alive: boolean;
}

interface PreviewBase {
  side: BaseSide;
  /** 世界格坐标 */
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  turrets: PreviewTurret[];
}

function createBase(side: BaseSide, x: number): PreviewBase {
  return {
    side,
    x,
    y: 7.75,
    hp: 3000,
    maxHp: 3000,
    alive: true,
    turrets: [
      { hp: 1200, maxHp: 1200, alive: true },
      { hp: 500, maxHp: 500, alive: true },
      { hp: 500, maxHp: 500, alive: true },
    ],
  };
}

const bases: Record<BaseSide, PreviewBase> = {
  player: createBase('player', 7.4),
  enemy: createBase('enemy', 22.1),
};

interface FloatFx {
  x: number;
  y: number;
  text: string;
  color: string;
  age: number;
  life: number;
}

let floats: FloatFx[] = [];
const fx = new BaseFxController({ seed: 0x0b45f0 });

function pushFloat(x: number, y: number, text: string, color: string, life = 1.05): void {
  floats.push({ x, y, text, color, age: 0, life });
}

/* ───────────────────────── DOM 引用 ───────────────────────── */

const stageCanvas = $<HTMLCanvasElement>('bfx-stage');
const stageCtx = stageCanvas.getContext('2d');
if (!stageCtx) throw new Error('无法创建舞台 2D Canvas 上下文');
const stageBadge = $<HTMLSpanElement>('stage-badge');
const stageTelemetry = $<HTMLParagraphElement>('stage-telemetry');
const explosionTelemetry = $<HTMLParagraphElement>('explosion-telemetry');
const spriteGrid = $<HTMLElement>('sprite-grid');
const explosionStrip = $<HTMLElement>('explosion-strip');
const scorchStage = $<HTMLElement>('scorch-stage');
const scorchMeta = $<HTMLDListElement>('scorch-meta');
const scorchNote = $<HTMLParagraphElement>('scorch-note');
const rulesGrid = $<HTMLDListElement>('rules-grid');
const fileGrid = $<HTMLElement>('file-grid');
const paletteRow = $<HTMLElement>('palette-row');
const autoCheck = $<HTMLInputElement>('bfx-auto');
const actionButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.bfx-btn[data-action]'));

const dpr = Math.min(2, window.devicePixelRatio || 1);
stageCanvas.width = Math.round(STAGE_W * dpr);
stageCanvas.height = Math.round(STAGE_H * dpr);

function setBadge(text: string): void {
  stageBadge.textContent = text;
}

/* ───────────────────────── 动作 ───────────────────────── */

type ActionName =
  | 'player-penetrate'
  | 'player-deflect'
  | 'enemy-penetrate'
  | 'enemy-deflect'
  | 'turret-hit'
  | 'turret-burst'
  | 'breach'
  | 'destroy'
  | 'reset';

function hitBase(side: BaseSide, penetrated: boolean, damage?: number): void {
  const base = bases[side];
  if (!base.alive) {
    setBadge(`${BASE_FX_FACTIONS[side].label}已被摧毁 · 可点击「重置」恢复`);
    return;
  }
  // 入射角：朝向基地中心一侧随机（玩家基地来弹从右侧，敌方基地来弹从左侧）
  const facing = side === 'player' ? 0 : Math.PI;
  const angle = facing + (Math.random() - 0.5) * 1.5;
  const r = 1.45;
  const hx = base.x + Math.cos(angle) * r;
  const hy = base.y + Math.sin(angle) * r;
  const dmg = penetrated ? Math.round(damage ?? 430 + Math.random() * 220) : 0;
  // 预览中单发受击不直接打空基地（基地殉爆由「阶段跃迁」最后一步 /「基地殉爆」按钮触发）
  base.hp = Math.max(1, base.hp - dmg);
  const result = fx.registerBaseHit({
    side,
    x: hx,
    y: hy,
    centerX: base.x,
    centerY: base.y,
    penetrated,
    blocked: !penetrated,
    damage: dmg,
    hpAfter: base.hp,
    maxHp: base.maxHp,
    alive: base.alive,
  });
  pushFloat(hx, hy - 0.55, penetrated ? `基地 -${dmg}` : '基地 未击穿', penetrated ? '#FB923C' : '#93C5FD');
  if (result.breach) {
    const model = BASE_BREACH_STATES[result.breach];
    pushFloat(base.x, base.y - 2.7, `阶段跃迁 · ${model.label}`, side === 'player' ? '#7DD3FC' : '#FDA4AF', 1.3);
    setBadge(
      `${BASE_FX_FACTIONS[side].label} · ${penetrated ? '击穿' : '未击穿'} → 档位 ${LEVEL_LABELS[result.level]} · 触发${model.label}`,
    );
  } else {
    setBadge(
      `${BASE_FX_FACTIONS[side].label} · ${penetrated ? '击穿' : '未击穿'} · 当前档位 ${LEVEL_LABELS[result.level]}（未跨档）`,
    );
  }
}

function nextBreach(): void {
  const base = bases.enemy;
  if (!base.alive) {
    setBadge('敌方基地已被摧毁 · 点击「重置」重新开始');
    return;
  }
  const level = baseDamageLevel(base.hp, base.maxHp, base.alive);
  if (level >= 3) {
    destroyBase('enemy');
    return;
  }
  const targets = [4050, 2250, 750];
  const target = targets[Math.max(0, Math.min(2, level))];
  const dmg = Math.max(1, base.hp - target);
  hitBase('enemy', true, dmg);
}

function hitTurret(destroyNow: boolean): void {
  const base = bases.enemy;
  if (!base.alive) return;
  const turret = base.turrets[0];
  if (!turret || !turret.alive) {
    setBadge('敌方主炮塔已被摧毁');
    return;
  }
  const dmg = destroyNow ? turret.hp : Math.min(Math.max(1, turret.hp - 1), 340);
  turret.hp = Math.max(0, turret.hp - dmg);
  const destroyed = turret.hp <= 0;
  if (destroyed) turret.alive = false;
  fx.registerTurretHit({
    side: 'enemy',
    turretIndex: 0,
    x: base.x,
    y: base.y,
    penetrated: true,
    blocked: false,
    damage: dmg,
    destroyedNow: destroyed,
    centerX: base.x,
    centerY: base.y,
  });
  pushFloat(base.x, base.y - 1.35, destroyed ? '主炮塔被摧毁!' : `主炮塔 -${dmg}`, destroyed ? '#FB7185' : '#FB923C');
  setBadge(
    destroyed
      ? '敌方主炮塔被摧毁 · 炮塔殉爆爆点（炮房顶盖 + 齿环弧段 + 破片）'
      : `敌方主炮塔受击 -${dmg}（HP ${turret.hp}/${turret.maxHp}）`,
  );
}

function destroyBase(side: BaseSide): void {
  const base = bases[side];
  if (!base.alive) return;
  base.hp = 0;
  base.alive = false;
  fx.registerBaseDestroyed({ side, x: base.x, y: base.y });
  pushFloat(base.x, base.y - 2.7, side === 'player' ? '我方基地被毁!' : '敌方基地被毁!', side === 'player' ? '#FB7185' : '#34D399', 1.7);
  setBadge(`${BASE_FX_FACTIONS[side].label} · 殉爆（8 帧翻转书 1.04s + 末帧淡出 0.24s + 永久焦痕）`);
}

function resetAll(): void {
  fx.reset();
  for (const side of SIDES) {
    const b = bases[side];
    b.hp = b.maxHp;
    b.alive = true;
    b.turrets.forEach((t, i) => {
      t.maxHp = i === 0 ? 1200 : 500;
      t.hp = t.maxHp;
      t.alive = true;
    });
  }
  floats = [];
  autoStep = 0;
  setBadge('已重置 · 待触发');
}

function runAction(action: ActionName): void {
  switch (action) {
    case 'player-penetrate':
      hitBase('player', true);
      break;
    case 'player-deflect':
      hitBase('player', false);
      break;
    case 'enemy-penetrate':
      hitBase('enemy', true);
      break;
    case 'enemy-deflect':
      hitBase('enemy', false);
      break;
    case 'turret-hit':
      hitTurret(false);
      break;
    case 'turret-burst':
      hitTurret(true);
      break;
    case 'breach':
      nextBreach();
      break;
    case 'destroy':
      destroyBase('enemy');
      break;
    case 'reset':
      resetAll();
      break;
  }
}

for (const btn of actionButtons) {
  btn.addEventListener('click', () => {
    const action = btn.dataset.action as ActionName | undefined;
    if (action) runAction(action);
  });
}

/* ───────────────────────── 自动演示脚本 ───────────────────────── */

const AUTO_STEPS: ReadonlyArray<{ action: ActionName; delay: number }> = [
  { action: 'enemy-penetrate', delay: 0.75 },
  { action: 'enemy-deflect', delay: 0.6 },
  { action: 'player-penetrate', delay: 0.75 },
  { action: 'turret-hit', delay: 0.6 },
  { action: 'player-deflect', delay: 0.65 },
  { action: 'enemy-penetrate', delay: 0.75 },
  { action: 'breach', delay: 1.2 },
  { action: 'enemy-penetrate', delay: 0.75 },
  { action: 'breach', delay: 1.25 },
  { action: 'enemy-penetrate', delay: 0.75 },
  { action: 'breach', delay: 1.45 },
  { action: 'destroy', delay: 3.2 },
  { action: 'reset', delay: 0.9 },
];
let autoStep = 0;
let autoTimer = 0.6;

/* ───────────────────────── 舞台绘制 ───────────────────────── */

function drawStageBackground(ctx: CanvasRenderingContext2D): void {
  const g = ctx.createLinearGradient(0, 0, 0, STAGE_H);
  g.addColorStop(0, '#0a1628');
  g.addColorStop(1, '#060b15');
  ctx.fillStyle = g;
  ctx.fillRect(-24, -24, STAGE_W + 48, STAGE_H + 48);

  ctx.strokeStyle = 'rgba(96, 165, 250, 0.055)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= STAGE_W; x += CELL) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, STAGE_H);
    ctx.stroke();
  }
  for (let y = 0; y <= STAGE_H; y += CELL) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(STAGE_W, y + 0.5);
    ctx.stroke();
  }

  // 殉爆波及半径参考圈（6 格 = 240 px）
  for (const side of SIDES) {
    const b = bases[side];
    ctx.save();
    ctx.strokeStyle = side === 'player' ? 'rgba(56, 189, 248, 0.15)' : 'rgba(251, 113, 133, 0.15)';
    ctx.setLineDash([6, 8]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(b.x * CELL, b.y * CELL, 240, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  ctx.font = 'bold 12px "Bahnschrift", "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(125, 211, 252, 0.78)';
  ctx.fillText('我方基地 · ALLIED BASE', 22, 16);
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(253, 164, 175, 0.82)';
  ctx.fillText('敌方基地 · HOSTILE BASE', STAGE_W - 22, 16);
}

function drawBaseBar(ctx: CanvasRenderingContext2D, base: PreviewBase, flash: number): void {
  const cx = base.x * CELL;
  const cy = base.y * CELL;
  const bw = 112;
  const bh = 7;
  const bx = cx - bw / 2;
  const by = cy - 4.3 * CELL;
  const ratio = base.alive && base.maxHp > 0 ? Math.max(0, Math.min(1, base.hp / base.maxHp)) : 0;
  const color = base.side === 'player' ? '#38BDF8' : '#FB7185';
  ctx.save();
  ctx.fillStyle = 'rgba(7, 13, 25, 0.86)';
  ctx.fillRect(bx - 2, by - 2, bw + 4, bh + 4);
  ctx.fillStyle = color;
  ctx.fillRect(bx, by, bw * ratio, bh);
  if (flash > 0) {
    ctx.fillStyle = `rgba(255, 255, 255, ${(flash * 0.72).toFixed(3)})`;
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = `rgba(255, 255, 255, ${(flash * 0.32).toFixed(3)})`;
    ctx.fillRect(bx - 2, by - 2, bw + 4, bh + 4);
  }
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.36)';
  ctx.lineWidth = 1;
  ctx.strokeRect(bx - 1.5, by - 1.5, bw + 3, bh + 3);
  const lv = baseDamageLevel(base.hp, base.maxHp, base.alive);
  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'bold 11px Consolas, "Microsoft YaHei", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(
    `${base.side === 'player' ? '我方基地' : '敌方基地'} ${base.alive ? Math.ceil(base.hp) : 0}/${base.maxHp} · ${LEVEL_LABELS[lv]}`,
    cx,
    by - 4,
  );
  ctx.restore();
}

function drawBase(ctx: CanvasRenderingContext2D, base: PreviewBase, time: number, flash: number): void {
  const cx = base.x * CELL;
  const cy = base.y * CELL;
  const forward = base.side === 'player' ? 0 : Math.PI;
  const level = baseDamageLevel(base.hp, base.maxHp, base.alive);
  const glowPulse = 0.5 + 0.5 * Math.sin(time * 3.2);
  paintBaseDeck(ctx, base.side, {
    centerX: cx,
    centerY: cy,
    scale: CELL / 40,
    rotation: forward,
    damageLevel: level,
    glowPulse,
  });

  // 预览布局：主炮塔居中，两座副炮塔位于后侧两翼（artScale 0.62）
  const dir = base.side === 'player' ? 1 : -1;
  const mounts: Array<{ lx: number; ly: number; artScale: number; idx: number }> = [
    { lx: 0, ly: 0, artScale: 1, idx: 0 },
    { lx: -46, ly: -50, artScale: 0.62, idx: 1 },
    { lx: -46, ly: 50, artScale: 0.62, idx: 2 },
  ];
  for (const m of mounts) {
    const t = base.turrets[m.idx];
    if (!t) continue;
    const alive = base.alive && t.alive;
    const baseAngle = base.side === 'player' ? 0 : Math.PI;
    const sway = Math.sin(time * 0.9 + m.idx * 1.7) * 0.16;
    paintBaseTurret(ctx, base.side, {
      centerX: cx + m.lx * dir,
      centerY: cy + m.ly * dir,
      scale: (CELL / 40) * m.artScale,
      rotation: alive ? baseAngle + sway : baseAngle,
      damageLevel: alive ? level : 4,
      recoil: 0,
    });
  }
  drawBaseBar(ctx, base, flash);
}

function drawFloats(ctx: CanvasRenderingContext2D): void {
  if (floats.length === 0) return;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const f of floats) {
    const t = Math.min(1, f.age / f.life);
    ctx.globalAlpha = 1 - t * t;
    ctx.fillStyle = f.color;
    ctx.font = 'bold 15px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.fillText(f.text, f.x * CELL, f.y * CELL - f.age * 26);
  }
  ctx.restore();
}

function renderStage(time: number): void {
  const ctx = stageCtx as CanvasRenderingContext2D;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, STAGE_W, STAGE_H);
  drawStageBackground(ctx);

  const shake = fx.shakeOffset();
  ctx.save();
  ctx.translate(shake.x, shake.y);
  const snap = fx.snapshot();
  paintBaseFxGround(ctx, snap, CELL);
  for (const side of SIDES) drawBase(ctx, bases[side], time, snap.barFlash[side]);
  paintBaseFxOverlay(ctx, snap, CELL);
  drawFloats(ctx);
  ctx.restore();
}

function updateTelemetry(): void {
  const snap = fx.snapshot();
  const shake = fx.shakeOffset();
  const pLv = baseDamageLevel(bases.player.hp, bases.player.maxHp, bases.player.alive);
  const eLv = baseDamageLevel(bases.enemy.hp, bases.enemy.maxHp, bases.enemy.alive);
  stageTelemetry.textContent = [
    `我方 ${bases.player.alive ? Math.ceil(bases.player.hp) : 0}/${bases.player.maxHp}（${LEVEL_LABELS[pLv]}）`,
    `敌方 ${bases.enemy.alive ? Math.ceil(bases.enemy.hp) : 0}/${bases.enemy.maxHp}（${LEVEL_LABELS[eLv]}）`,
    `在场爆点 ${snap.hits.length}`,
    `在场跃迁 ${snap.breaches.length}`,
    `在场炮塔殉爆 ${snap.turretBursts.length}`,
    `在场爆炸 ${snap.explosions.length}`,
    `焦痕 ${snap.scorches.length}`,
    `环境粒子 ${snap.ambient.length}`,
    `震动 (${shake.x.toFixed(1)}, ${shake.y.toFixed(1)}) px`,
    `血条闪白 ${snap.barFlash.player.toFixed(2)} / ${snap.barFlash.enemy.toFixed(2)}`,
  ].join(' · ');
}

/* ───────────────────────── 贴图卡片 ───────────────────────── */

function drawSpriteCanvas(
  ctx: CanvasRenderingContext2D,
  key: BaseFxSpriteKey,
  size: number,
  progress: number,
): void {
  ctx.clearRect(0, 0, size, size);
  const scale = size / 128;
  const c = size / 2;
  if (key === 'turret-burst') {
    paintBaseTurretBurst(ctx, { centerX: c, centerY: c, scale, progress });
  } else {
    const { kind, side } = parseHitSpriteKey(key);
    paintBaseHitImpact(ctx, kind, side, { centerX: c, centerY: c, scale, progress });
  }
}

function buildSpriteCards(): void {
  for (const sprite of BASE_FX_SPRITES) {
    const card = document.createElement('article');
    card.className = 'bfx-sprite-card';
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', `重播 ${sprite.label}`);

    const stage = document.createElement('div');
    stage.className = 'bfx-sprite-stage';
    const accent = document.createElement('i');
    accent.className = 'bfx-sprite-accent';
    accent.style.background = sprite.accent;
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    stage.append(canvas, accent);

    const body = document.createElement('div');
    body.className = 'bfx-sprite-body';
    const name = document.createElement('span');
    name.className = 'bfx-sprite-name';
    name.textContent = sprite.label;
    const en = document.createElement('span');
    en.className = 'bfx-sprite-en';
    en.textContent = sprite.nameEn;
    const file = document.createElement('span');
    file.className = 'bfx-sprite-file';
    file.textContent = sprite.file;
    const note = document.createElement('p');
    note.className = 'bfx-sprite-note';
    note.textContent = sprite.note;
    body.append(name, en, file, note);

    card.append(stage, body);
    spriteGrid.append(card);

    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    drawSpriteCanvas(ctx, sprite.key, 256, 0);

    let raf = 0;
    const play = (): void => {
      cancelAnimationFrame(raf);
      const start = performance.now();
      const loop = (now: number): void => {
        const t = Math.min(1, (now - start) / 520);
        drawSpriteCanvas(ctx, sprite.key, 256, t);
        if (t < 1) raf = requestAnimationFrame(loop);
        else drawSpriteCanvas(ctx, sprite.key, 256, 0);
      };
      raf = requestAnimationFrame(loop);
    };
    card.addEventListener('click', play);
    card.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        play();
      }
    });
  }
}

/* ───────────────────────── 爆炸 8 帧与焦痕 ───────────────────────── */

function replayExplosion(): void {
  stageCanvas.scrollIntoView({ behavior: 'smooth', block: 'center' });
  if (!bases.enemy.alive) resetAll();
  destroyBase('enemy');
}

function buildExplosionStrip(): void {
  BASE_EXPLOSION_FRAMES.forEach((frame, i) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'bfx-frame-card';
    card.setAttribute('aria-label', `重播殉爆并跳至 ${frame.label}`);

    const canvas = renderBaseExplosionFrameCanvas(i, 256, 'player');
    const meta = document.createElement('div');
    meta.className = 'bfx-frame-meta';
    const title = document.createElement('b');
    title.textContent = `${i} · ${frame.label}`;
    const time = document.createElement('span');
    time.textContent = `t=${frame.time.toFixed(2)}s`;
    meta.append(title, time);

    card.append(canvas, meta);
    card.addEventListener('click', replayExplosion);
    explosionStrip.append(card);
  });
  explosionTelemetry.textContent = `8 帧 · 4 × 2 图集 ${BASE_EXPLOSION_SPEC.atlasWidth} × ${BASE_EXPLOSION_SPEC.atlasHeight} · ${BASE_EXPLOSION_SPEC.frameDuration}s / 帧 · 总 ${BASE_EXPLOSION_SPEC.totalDuration}s + 末帧淡出 ${BASE_EXPLOSION_SPEC.hold}s · 最大半径 ${BASE_EXPLOSION_SPEC.maxRadius} px = 6 格 · 阵营色反应堆过载能量环`;
}

function buildScorch(): void {
  const canvas = renderBaseExplosionScorchCanvas(512, 0.85);
  scorchStage.append(canvas);
  const rows: Array<[string, string]> = [
    ['尺寸', `${BASE_SCORCH_SPEC.size} × ${BASE_SCORCH_SPEC.size}`],
    ['最大半径', `${BASE_SCORCH_SPEC.maxRadius} px = 6 格`],
    ['锚点', `(${BASE_SCORCH_SPEC.anchor.x}, ${BASE_SCORCH_SPEC.anchor.y})`],
    ['放射裂纹', `${BASE_SCORCH_SPEC.crackCount} 条（${BASE_SCORCH_SPEC.hotCrackCount} 条余温）`],
    ['残片', `${BASE_SCORCH_SPEC.shardCount} 块`],
    ['余温冷却', `${BASE_FX_FEEDBACK.scorchCoolSeconds}s 内 1 → 0.35`],
  ];
  for (const [k, v] of rows) {
    const wrap = document.createElement('div');
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    wrap.append(dt, dd);
    scorchMeta.append(wrap);
  }
  scorchNote.textContent = BASE_SCORCH_SPEC.designNote;
}

/* ───────────────────────── 规则 / 产物 / 色板 ───────────────────────── */

function buildRules(): void {
  const fb = BASE_FX_FEEDBACK;
  const b1 = BASE_BREACH_STATES[1];
  const b2 = BASE_BREACH_STATES[2];
  const b3 = BASE_BREACH_STATES[3];
  const amb = BASE_AMBIENT_RULES;
  const rows: Array<[string, string]> = [
    [
      '受击爆点寿命',
      `击穿 ${fb.hitPenetrateLife}s · 未击穿 ${fb.hitDeflectLife}s · 炮塔受击 ×0.88 · 炮塔殉爆 ${BASE_TURRET_BURST.life}s`,
    ],
    [
      '爆点缩放',
      `击穿 ×${fb.impactScale} · 未击穿 ×${(fb.impactScale * fb.deflectScale).toFixed(2)} · 炮塔受击 ×${fb.turretImpactScale}（基准 128 母版，半径 60 = 1.5 格 = 核心半径）`,
    ],
    [
      '受击镜头震动',
      `未击穿 ${fb.shakeDeflect}px · 击穿 ${fb.shakePenetrate}px · 炮塔受击 ${fb.shakeTurretHitDeflect}/${fb.shakeTurretHitPenetrate}px · 炮塔被毁 ${fb.shakeTurretBurst}px · 衰减 ${fb.shakeLife}s`,
    ],
    [
      '殉爆震动与闪白',
      `基地被毁震动 ${fb.shakeDestroyed}px · 衰减 ${fb.explodeShakeLife}s · 受击血条闪白 ${fb.barFlashLife}s`,
    ],
    [
      `阶段跃迁 · ${b1.label}（HP ≤ 70%）`,
      `冲击环 ${b1.shockRadius}px · 装甲大块 ${b1.chunks} / 破片 ${b1.shards} / 烟 ${b1.smokePuffs} / 余烬 ${b1.embers} / 电弧 ${b1.arcs} · ${b1.life}s · 震动 ${b1.shake}px`,
    ],
    [
      `阶段跃迁 · ${b2.label}（HP ≤ 40%）`,
      `冲击环 ${b2.shockRadius}px · 装甲大块 ${b2.chunks} / 破片 ${b2.shards} / 烟 ${b2.smokePuffs} / 余烬 ${b2.embers} / 电弧 ${b2.arcs} · ${b2.life}s · 震动 ${b2.shake}px`,
    ],
    [
      `阶段跃迁 · ${b3.label}（HP ≤ 15%）`,
      `冲击环 ${b3.shockRadius}px · 装甲大块 ${b3.chunks} / 破片 ${b3.shards} / 烟 ${b3.smokePuffs} / 余烬 ${b3.embers} / 电弧 ${b3.arcs} · ${b3.life}s · 震动 ${b3.shake}px`,
    ],
    [
      '环境战损（每秒 烟 / 余烬 / 电弧）',
      amb
        .filter((r) => r.level > 0)
        .map((r) => `${LEVEL_LABELS[r.level]} ${r.smokePerSecond}/${r.emberPerSecond}/${r.arcPerSecond}`)
        .join(' · ') + ` · 粒子上限 ${fb.ambientMaxParticles}`,
    ],
    [
      '爆炸翻转书',
      `${BASE_EXPLOSION_SPEC.frameCount} 帧 × ${BASE_EXPLOSION_SPEC.frameDuration}s = ${BASE_EXPLOSION_SPEC.totalDuration}s + 末帧淡出 ${BASE_EXPLOSION_SPEC.hold}s · 最大半径 ${BASE_EXPLOSION_SPEC.maxRadius}px = 6 格 · 每帧 512 × 512`,
    ],
    [
      '焦痕与残片',
      `${BASE_SCORCH_SPEC.crackCount} 裂纹（${BASE_SCORCH_SPEC.hotCrackCount} 余温）· ${BASE_SCORCH_SPEC.shardCount} 残片 · 最多保留 ${fb.maxScorches} 处 · 余温 ${fb.scorchCoolSeconds}s 冷却`,
    ],
  ];
  for (const [k, v] of rows) {
    const wrap = document.createElement('div');
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    wrap.append(dt, dd);
    rulesGrid.append(wrap);
  }
}

function buildFiles(): void {
  for (const file of BASE_FX_FILES) {
    const a = document.createElement('a');
    a.className = 'bfx-file';
    a.href = `/assets/base-fx/${file.file}`;
    a.target = '_blank';
    a.rel = 'noreferrer';
    const label = document.createElement('span');
    label.className = 'bfx-file-label';
    label.textContent = file.label;
    const name = document.createElement('span');
    name.className = 'bfx-file-name';
    name.textContent = file.file;
    const size = document.createElement('span');
    size.className = 'bfx-file-size';
    size.textContent = `${file.size} · ${file.note}`;
    a.append(label, name, size);
    fileGrid.append(a);
  }
}

function buildPalette(): void {
  const P = BASE_FX_PALETTE;
  const items: Array<[string, string]> = [
    ['陶瓷装甲', P.ceramic],
    ['陶瓷暗面', P.ceramicShade],
    ['机械蓝灰', P.mechanicalHi],
    ['机械亮灰', P.mechanicalLight],
    ['我方天蓝', P.player],
    ['敌方玫红', P.enemy],
    ['白热', P.fireWhite],
    ['亮黄', P.fireCore],
    ['琥珀', P.fireHot],
    ['爆燃橙', P.fire],
    ['深橙', P.fireDeep],
    ['冷蓝偏转', P.deflect],
    ['冷蓝深', P.deflectDeep],
    ['烟尘', P.smokeLight],
    ['烟尘深', P.smokeDeep],
    ['焦痕', P.scorch],
  ];
  for (const [name, hex] of items) {
    const sw = document.createElement('div');
    sw.className = 'bfx-swatch';
    const chip = document.createElement('i');
    chip.style.background = hex;
    const text = document.createElement('span');
    const b = document.createElement('b');
    b.textContent = name;
    text.append(b, hex);
    sw.append(chip, text);
    paletteRow.append(sw);
  }
}

/* ───────────────────────── 初始化与主循环 ───────────────────────── */

buildSpriteCards();
buildExplosionStrip();
buildScorch();
buildRules();
buildFiles();
buildPalette();

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;

  const sources = SIDES.map((side) => {
    const b = bases[side];
    return {
      side,
      x: b.x,
      y: b.y,
      level: baseDamageLevel(b.hp, b.maxHp, b.alive),
      alive: b.alive,
    };
  });
  fx.update(dt, sources);

  for (const f of floats) f.age += dt;
  floats = floats.filter((f) => f.age < f.life);

  if (autoCheck.checked) {
    autoTimer -= dt;
    if (autoTimer <= 0) {
      const step = AUTO_STEPS[autoStep % AUTO_STEPS.length];
      autoStep += 1;
      runAction(step.action);
      autoTimer = step.delay;
    }
  }

  renderStage(now / 1000);
  updateTelemetry();
  requestAnimationFrame(frame);
}

// 供烘焙脚本判断预览页已就绪
window.__baseFxPreviewReady = true;
requestAnimationFrame(frame);
