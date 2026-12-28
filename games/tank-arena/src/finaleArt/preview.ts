/**
 * 终局美术预览页（finale-preview.html）入口
 *
 * - 实战合成舞台：胜利结算（光辉 + 绶带 + 徽记三层叠加）与基地殉爆（基地 + 8 帧爆炸 + 焦痕 + 残骸）双模式演示；
 * - 胜利套件画廊：直接展示烘焙后的 PNG 贴图与规格；
 * - 爆炸序列帧：运行时绘制 8 帧缩略图，点击任意帧可跳转舞台时间轴；
 * - 焦痕 / 文件清单 / 色板：读取 FINALE_ART_FILES 与 FINALE_ART_PALETTE。
 */

import './preview.css';

import { paintBase } from '../baseArt';
import {
  BASE_EXPLOSION_ART,
  BASE_SCORCH_ART,
  DRAW_ART_BANNER,
  DRAW_ART_EMBLEM,
  DRAW_ART_RAYS,
  FINALE_ART_FILES,
  FINALE_ART_PALETTE,
  VICTORY_ART_BANNER,
  VICTORY_ART_EMBLEM,
  VICTORY_ART_RAYS,
  explosionFrameAt,
  explosionFrameTime,
  renderBaseExplosionFrameCanvas,
  renderBaseExplosionScorchCanvas,
  renderVictoryBannerCanvas,
  renderVictoryEmblemCanvas,
  renderVictoryRaysCanvas,
} from './index';

const TAU = Math.PI * 2;
const PAL = FINALE_ART_PALETTE;

/* ───────────────────────── 基础工具 ───────────────────────── */

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`缺少 #${id}`);
  return el as T;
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

function easeOutBack(t: number): number {
  const k = clamp01(t);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const x = k - 1;
  return 1 + c3 * x * x * x + c1 * x * x;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rgba(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.replace('#', ''), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${clamp01(alpha)})`;
}

function circlePath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, TAU);
}

function diamondPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry = rx): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - ry);
  ctx.lineTo(cx + rx, cy);
  ctx.lineTo(cx, cy + ry);
  ctx.lineTo(cx - rx, cy);
  ctx.closePath();
}

function sparklePath(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  const q = r * 0.28;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.quadraticCurveTo(cx + q, cy - q, cx + r, cy);
  ctx.quadraticCurveTo(cx + q, cy + q, cx, cy + r);
  ctx.quadraticCurveTo(cx - q, cy + q, cx - r, cy);
  ctx.quadraticCurveTo(cx - q, cy - q, cx, cy - r);
  ctx.closePath();
}

function hudText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  font: string,
  align: CanvasTextAlign = 'left',
  alpha = 1,
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, x, y);
  ctx.restore();
}

/* ───────────────────────── 运行时贴图画布 ───────────────────────── */

const raysCanvas = renderVictoryRaysCanvas();
const emblemCanvas = renderVictoryEmblemCanvas();
const bannerCanvas = renderVictoryBannerCanvas();
const explosionFrames = BASE_EXPLOSION_ART.frames.map((_, i) => renderBaseExplosionFrameCanvas(i, 512));
const scorchCanvas = renderBaseExplosionScorchCanvas();

/* ───────────────────────── 舞台状态与粒子 ───────────────────────── */

type Mode = 'victory' | 'explosion';

const STAGE_W = 1180;
const STAGE_H = 620;
const STAGE_CX = STAGE_W / 2;
const VICTORY_DURATION = 4.2;
const EXPLOSION_HOLD = 2.4;
const EXPLOSION_TOTAL = BASE_EXPLOSION_ART.totalDuration + EXPLOSION_HOLD;

interface VictoryParticle {
  readonly dx: number;
  readonly dy: number;
  readonly size: number;
  readonly color: string;
  readonly delay: number;
  readonly spin: number;
  readonly kind: 'spark' | 'diamond' | 'streak';
  readonly phase: number;
}

const victoryParticles: VictoryParticle[] = (() => {
  const rng = mulberry32(20261228);
  const colors = [PAL.goldLight, PAL.gold, PAL.cyanLight, PAL.emeraldLight, PAL.fireWhite];
  const out: VictoryParticle[] = [];
  for (let i = 0; i < 66; i += 1) {
    const angle = rng() * TAU;
    const radius = 138 + rng() * 230;
    out.push({
      dx: Math.cos(angle) * radius * 1.28,
      dy: Math.sin(angle) * radius * 0.7,
      size: 3 + rng() * 6.5,
      color: colors[i % colors.length],
      delay: 0.1 + rng() * 0.95,
      spin: (rng() - 0.5) * 2.6,
      kind: i % 6 === 0 ? 'streak' : i % 3 === 0 ? 'diamond' : 'spark',
      phase: rng() * TAU,
    });
  }
  return out;
})();

const state = {
  mode: 'victory' as Mode,
  time: 0,
  playing: true,
  loop: true,
};

function durationOf(mode: Mode): number {
  return mode === 'victory' ? VICTORY_DURATION : EXPLOSION_TOTAL;
}

/* ───────────────────────── 舞台绘制 ───────────────────────── */

function drawBackdrop(ctx: CanvasRenderingContext2D, mode: Mode, time: number): void {
  const w = STAGE_W;
  const h = STAGE_H;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#07101E';
  ctx.fillRect(0, 0, w, h);

  const tint = ctx.createRadialGradient(STAGE_CX, 318, 20, STAGE_CX, 318, 570);
  if (mode === 'victory') {
    tint.addColorStop(0, 'rgba(245, 196, 81, 0.11)');
    tint.addColorStop(0.44, 'rgba(56, 189, 248, 0.075)');
    tint.addColorStop(1, 'rgba(7, 16, 30, 0)');
  } else {
    tint.addColorStop(0, 'rgba(251, 146, 60, 0.16)');
    tint.addColorStop(0.46, 'rgba(251, 113, 133, 0.06)');
    tint.addColorStop(1, 'rgba(7, 16, 30, 0)');
  }
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, w, h);

  // 工程网格
  ctx.save();
  ctx.lineWidth = 1;
  for (let x = 0; x <= w; x += 40) {
    ctx.strokeStyle = x % 200 === 0 ? 'rgba(148, 163, 184, 0.1)' : 'rgba(148, 163, 184, 0.046)';
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, h);
    ctx.stroke();
  }
  for (let y = 0; y <= h; y += 40) {
    ctx.strokeStyle = y % 200 === 0 ? 'rgba(148, 163, 184, 0.1)' : 'rgba(148, 163, 184, 0.046)';
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(w, y + 0.5);
    ctx.stroke();
  }
  ctx.restore();

  // 沙盘同心环 + 缓慢扫掠弧
  ctx.save();
  ctx.translate(STAGE_CX, 320);
  const radii = [120, 210, 310, 420, 530];
  radii.forEach((r, i) => {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.07)';
    ctx.lineWidth = 1;
    ctx.setLineDash(i % 2 === 1 ? [6, 9] : []);
    ctx.stroke();
  });
  ctx.setLineDash([]);
  ctx.save();
  ctx.rotate(time * 0.05);
  ctx.beginPath();
  ctx.arc(0, 0, 420, -0.52, 0.18);
  ctx.strokeStyle = mode === 'victory' ? 'rgba(245, 196, 81, 0.13)' : 'rgba(251, 146, 60, 0.15)';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.07)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-STAGE_CX, 0);
  ctx.lineTo(STAGE_CX, 0);
  ctx.moveTo(0, -320);
  ctx.lineTo(0, 320);
  ctx.stroke();
  ctx.restore();

  // 四角取景括号
  ctx.save();
  ctx.strokeStyle = mode === 'victory' ? 'rgba(245, 196, 81, 0.36)' : 'rgba(251, 146, 60, 0.42)';
  ctx.lineWidth = 2;
  const m = 18;
  const arm = 22;
  for (const [sx, sy] of [
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ] as const) {
    const x = sx === 1 ? m : w - m;
    const y = sy === 1 ? m : h - m;
    ctx.beginPath();
    ctx.moveTo(x + sx * arm, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + sy * arm);
    ctx.stroke();
  }
  ctx.restore();
}

function drawVignette(ctx: CanvasRenderingContext2D): void {
  const g = ctx.createRadialGradient(STAGE_CX, STAGE_H * 0.5, STAGE_H * 0.28, STAGE_CX, STAGE_H * 0.5, STAGE_W * 0.62);
  g.addColorStop(0, 'rgba(4, 8, 16, 0)');
  g.addColorStop(0.7, 'rgba(4, 8, 16, 0.12)');
  g.addColorStop(1, 'rgba(4, 8, 16, 0.64)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, STAGE_W, STAGE_H);
}

function drawVictoryParticles(ctx: CanvasRenderingContext2D, cx: number, cy: number, t: number): void {
  for (const p of victoryParticles) {
    const local = t - p.delay;
    if (local <= 0) continue;
    const life = 4.05 - p.delay;
    if (local >= life) continue;
    const prog = local / life;
    const e = easeOutCubic(clamp01(local / 1.55));
    const x = cx + p.dx * (0.22 + 0.78 * e);
    const y = cy + p.dy * (0.22 + 0.78 * e) - local * 7;
    const fade = Math.sin(Math.PI * Math.min(1, prog * 1.06));
    const twinkle = 0.62 + 0.38 * Math.sin(local * 16 + p.phase);
    const alpha = clamp01(fade * (0.55 + 0.45 * twinkle));
    if (alpha <= 0.02) continue;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(local * p.spin + p.phase);
    ctx.fillStyle = p.color;
    ctx.strokeStyle = p.color;
    if (p.kind === 'spark') {
      sparklePath(ctx, 0, 0, p.size);
      ctx.fill();
    } else if (p.kind === 'diamond') {
      diamondPath(ctx, 0, 0, p.size * 0.6, p.size);
      ctx.fill();
    } else {
      ctx.lineCap = 'round';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-p.size * 2.1, 0);
      ctx.lineTo(p.size * 2.1, 0);
      ctx.stroke();
      diamondPath(ctx, 0, 0, p.size * 0.5, p.size * 0.9);
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawVictoryStage(ctx: CanvasRenderingContext2D, t: number): void {
  drawBackdrop(ctx, 'victory', t);

  // 底层：胜利光辉（缓慢旋转 + 呼吸缩放）
  const raysIn = smoothstep(clamp01(t / 0.55));
  if (raysIn > 0) {
    const breathe = 1 + 0.015 * Math.sin(t * 1.7);
    const sc = 0.6 * breathe * (0.88 + 0.12 * raysIn);
    ctx.save();
    ctx.translate(STAGE_CX, 316);
    ctx.rotate(-0.02 + t * 0.055);
    ctx.globalAlpha = raysIn * 0.95;
    ctx.drawImage(raysCanvas, -512 * sc, -512 * sc, 1024 * sc, 1024 * sc);
    ctx.restore();
  }

  // 中层：胜利绶带（上滑淡入）
  const bannerT = clamp01((t - 0.48) / 0.52);
  if (bannerT > 0) {
    const be = easeOutCubic(bannerT);
    const bs = 0.7;
    const by = 474 + (1 - be) * 36;
    ctx.save();
    ctx.globalAlpha = smoothstep(bannerT);
    ctx.drawImage(bannerCanvas, STAGE_CX - 512 * bs, by - 160 * bs, 1024 * bs, 320 * bs);
    ctx.restore();
  }

  // 顶层：胜利徽记（回弹缩放 + 轻微浮动）
  const emblemT = clamp01((t - 0.12) / 0.52);
  if (emblemT > 0) {
    const eb = easeOutBack(emblemT);
    const es = 0.68 * (0.42 + 0.58 * eb);
    const settled = smoothstep(clamp01((t - 0.72) / 0.6));
    const ey = 242 + Math.sin(t * 1.8) * 4.5 * settled;
    ctx.save();
    ctx.globalAlpha = smoothstep(clamp01(emblemT * 1.7));
    ctx.drawImage(emblemCanvas, STAGE_CX - 256 * es, ey - 256 * es, 512 * es, 512 * es);
    ctx.restore();

    // 徽记外圈旋转的四段金弧
    const orbitA = smoothstep(clamp01((t - 0.72) / 0.5));
    if (orbitA > 0) {
      ctx.save();
      ctx.translate(STAGE_CX, ey);
      ctx.rotate(t * 0.32);
      ctx.lineCap = 'round';
      for (let k = 0; k < 4; k += 1) {
        const a0 = (k * Math.PI) / 2 + 0.22;
        const a1 = a0 + 0.62;
        ctx.beginPath();
        ctx.arc(0, 0, 188, a0, a1);
        ctx.strokeStyle = rgba(PAL.goldLight, 0.55 * orbitA);
        ctx.lineWidth = 2.4;
        ctx.stroke();
        diamondPath(ctx, Math.cos(a1) * 188, Math.sin(a1) * 188, 4.2);
        ctx.fillStyle = rgba(PAL.goldHot, 0.9 * orbitA);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  drawVictoryParticles(ctx, STAGE_CX, 300, t);
  drawVignette(ctx);
  drawStageChrome(ctx, 'victory', t);
}

function drawExplosionStage(ctx: CanvasRenderingContext2D, t: number): void {
  drawBackdrop(ctx, 'explosion', t);
  const cx = STAGE_CX;
  const cy = 322;

  // 爆心震动（0.62s 内衰减）
  const shakeT = clamp01(t / 0.62);
  const amp = Math.pow(1 - shakeT, 1.5) * 7.5;
  const shakeX = Math.sin(t * 131) * amp;
  const shakeY = Math.cos(t * 109) * amp;

  ctx.save();
  ctx.translate(shakeX, shakeY);

  // 爆心警戒虚线环
  ctx.save();
  ctx.strokeStyle = rgba(PAL.fire, 0.18);
  ctx.lineWidth = 1.4;
  ctx.setLineDash([10, 8]);
  ctx.beginPath();
  ctx.arc(cx, cy, 232, 0, TAU);
  ctx.stroke();
  ctx.restore();

  // 焦痕贴花（爆炸中段淡入，垫在基地下方）
  const scorchA = smoothstep(clamp01((t - 0.28) / 0.55));
  if (scorchA > 0) {
    const ss = 0.88;
    ctx.save();
    ctx.globalAlpha = scorchA;
    ctx.drawImage(scorchCanvas, cx - 256 * ss, cy - 256 * ss, 512 * ss, 512 * ss);
    ctx.restore();
  }

  // 敌方基地：爆炸前半段完好，中段切换为残骸（切换瞬间被火球遮住）
  const wrecked = t >= 0.33;
  paintBase(ctx, 'enemy', {
    centerX: cx,
    centerY: cy,
    scale: 0.82,
    rotation: Math.PI,
    turretAngle: Math.PI + 0.2,
    damageLevel: wrecked ? 4 : 0,
    glowPulse: wrecked ? 0.15 : 0.55 + 0.18 * Math.sin(t * 14),
    showApron: false,
  });

  // 残骸余温脉动
  if (wrecked) {
    const pulse = 0.15 + 0.06 * Math.sin(t * 3.4);
    const g = ctx.createRadialGradient(cx, cy, 8, cx, cy, 200);
    g.addColorStop(0, rgba(PAL.fire, pulse));
    g.addColorStop(0.5, rgba(PAL.fireDeep, pulse * 0.55));
    g.addColorStop(1, rgba(PAL.fireDeep, 0));
    ctx.fillStyle = g;
    circlePath(ctx, cx, cy, 200);
    ctx.fill();
  }

  // 8 帧爆炸翻转书（放大 1.12× 覆盖基地并超出平台边缘）
  if (t < BASE_EXPLOSION_ART.totalDuration) {
    const idx = explosionFrameAt(t);
    const sc = 1.12;
    ctx.drawImage(explosionFrames[idx], cx - 256 * sc, cy - 256 * sc, 512 * sc, 512 * sc);
  }
  ctx.restore();

  // 起爆瞬间全屏闪白
  if (t < 0.22) {
    const fa = Math.pow(1 - t / 0.22, 2);
    const fg = ctx.createRadialGradient(cx, cy, 10, cx, cy, 430);
    fg.addColorStop(0, rgba(PAL.fireWhite, 0.42 * fa));
    fg.addColorStop(0.42, rgba(PAL.fireHot, 0.2 * fa));
    fg.addColorStop(1, rgba(PAL.fireHot, 0));
    ctx.fillStyle = fg;
    ctx.fillRect(0, 0, STAGE_W, STAGE_H);
  }

  drawVignette(ctx);
  drawStageChrome(ctx, 'explosion', t);
}

function drawStageChrome(ctx: CanvasRenderingContext2D, mode: Mode, time: number): void {
  const w = STAGE_W;
  const h = STAGE_H;
  const victory = mode === 'victory';
  const accent = victory ? PAL.gold : PAL.fireHot;

  ctx.save();
  ctx.fillStyle = accent;
  ctx.fillRect(34, 28, 4, 36);
  hudText(
    ctx,
    victory ? 'VICTORY SEQUENCE // 胜利结算' : 'BASE DESTRUCTION // 基地殉爆',
    48,
    44,
    victory ? PAL.goldLight : '#FFE9D2',
    '700 14px Consolas, "Microsoft YaHei", monospace',
  );

  let subLeft: string;
  let subRight: string;
  let topRightTitle: string;
  let status: string;
  let pillAccent: string;

  if (victory) {
    subLeft = `三层贴图叠加 · 光辉 × 徽记 × 绶带 · t=${time.toFixed(2)}s`;
    subRight = 'BATTLE RESOLVED · SECTOR 07';
    topRightTitle = 'OPERATION COMPLETE';
    status = '敌方基地已被摧毁 · 胜利条件达成';
    pillAccent = PAL.emerald;
  } else if (time < BASE_EXPLOSION_ART.totalDuration) {
    const idx = explosionFrameAt(time);
    const f = BASE_EXPLOSION_ART.frames[idx];
    subLeft = `FRAME 0${idx + 1} / 08 · ${f.label} · t=${time.toFixed(2)}s · 火球 R=${f.fireRadius} · 冲击环 R=${f.shockRadius}`;
    subRight = 'HOSTILE BASE · INTEGRITY 0 / 3000';
    topRightTitle = 'CORE DETONATION';
    status = `FRAME 0${idx + 1} / 08 · ${f.label}`;
    pillAccent = PAL.fireHot;
  } else {
    subLeft = 'AFTERMATH · 焦痕贴花 + 基地残骸 · 余温脉动';
    subRight = 'HOSTILE BASE · DESTROYED';
    topRightTitle = 'BASE DESTROYED';
    status = '敌方基地已被摧毁 · 胜利条件达成';
    pillAccent = PAL.emerald;
  }

  hudText(ctx, subLeft, 48, 65, '#8EA0BA', '11.5px Consolas, "Microsoft YaHei", monospace');
  hudText(
    ctx,
    topRightTitle,
    w - 34,
    44,
    victory ? PAL.emeraldLight : PAL.enemyLight,
    '700 13px Consolas, monospace',
    'right',
  );
  hudText(ctx, subRight, w - 34, 65, '#8EA0BA', '11.5px Consolas, monospace', 'right');
  hudText(ctx, 'SECTOR 07 · 1180×620 · PRECISION SANDBOX', 34, h - 20, '#5E7290', '10.5px Consolas, monospace');
  hudText(ctx, 'FINALE LAB / 14', w - 34, h - 20, '#5E7290', '10.5px Consolas, monospace', 'right');

  // 底部居中状态胶囊
  ctx.font = '700 13px "Microsoft YaHei", "PingFang SC", sans-serif';
  const tw = ctx.measureText(status).width;
  const pw = tw + 48;
  const ph = 28;
  const px = STAGE_CX - pw / 2;
  const py = h - 46;
  ctx.beginPath();
  ctx.roundRect(px, py, pw, ph, 14);
  ctx.fillStyle = 'rgba(7, 12, 23, 0.84)';
  ctx.fill();
  ctx.strokeStyle = rgba(pillAccent, 0.46);
  ctx.lineWidth = 1.2;
  ctx.stroke();
  circlePath(ctx, px + 17, py + ph / 2, 3.4);
  ctx.fillStyle = pillAccent;
  ctx.fill();
  ctx.fillStyle = '#E8EFFA';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(status, px + 28, py + ph / 2 + 0.5);
  ctx.restore();
}

/* ───────────────────────── 页面 DOM 与画廊 ───────────────────────── */

const stageCanvas = $<HTMLCanvasElement>('stage-canvas');
const maybeStageCtx = stageCanvas.getContext('2d');
if (!maybeStageCtx) throw new Error('无法创建 2D Canvas 上下文');
const stageCtx: CanvasRenderingContext2D = maybeStageCtx;

const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.fa-tab'));
const badgeEl = $<HTMLSpanElement>('stage-badge');
const replayBtn = $<HTMLButtonElement>('btn-replay');
const loopCheck = $<HTMLInputElement>('chk-loop');
const slider = $<HTMLInputElement>('stage-time');
const timeOut = $<HTMLOutputElement>('stage-time-out');
const frameReadout = $<HTMLSpanElement>('stage-frame-readout');
const stageTelemetry = $<HTMLParagraphElement>('stage-telemetry');
const frameCells: HTMLButtonElement[] = [];
let selectedFrame = -1;

function buildVictoryGallery(): void {
  const grid = $<HTMLDivElement>('victory-grid');
  const cards = [
    {
      index: 'L1',
      stage: 'rays',
      tag: 'LAYER 01',
      accent: PAL.gold,
      spec: VICTORY_ART_RAYS,
      width: VICTORY_ART_RAYS.textureSize,
      height: VICTORY_ART_RAYS.textureSize,
      meta: [
        `${VICTORY_ART_RAYS.textureSize} × ${VICTORY_ART_RAYS.textureSize} px · RGBA 透明底`,
        `锚点 (${VICTORY_ART_RAYS.anchor.x}, ${VICTORY_ART_RAYS.anchor.y}) = 圆心`,
        `金 ${VICTORY_ART_RAYS.primaryRayCount} 主射线 + 天蓝 ${VICTORY_ART_RAYS.secondaryRayCount} 副射线`,
        `刻度环半径 ${VICTORY_ART_RAYS.ringRadii.join(' / ')} px`,
      ],
    },
    {
      index: 'L2',
      stage: 'emblem',
      tag: 'LAYER 02',
      accent: PAL.cyan,
      spec: VICTORY_ART_EMBLEM,
      width: VICTORY_ART_EMBLEM.textureSize,
      height: VICTORY_ART_EMBLEM.textureSize,
      meta: [
        `${VICTORY_ART_EMBLEM.textureSize} × ${VICTORY_ART_EMBLEM.textureSize} px · RGBA 透明底`,
        `锚点 (${VICTORY_ART_EMBLEM.anchor.x}, ${VICTORY_ART_EMBLEM.anchor.y}) = 徽章中心`,
        `八角金环 R${VICTORY_ART_EMBLEM.outerRadius} · 月桂 ${VICTORY_ART_EMBLEM.leafCountPerSide * 2} 片`,
        `双 V 徽记 ${VICTORY_ART_EMBLEM.chevronHalfWidth * 2} × ${VICTORY_ART_EMBLEM.chevronHalfHeight * 2} px`,
      ],
    },
    {
      index: 'L3',
      stage: 'banner',
      tag: 'LAYER 03',
      accent: PAL.emerald,
      spec: VICTORY_ART_BANNER,
      width: VICTORY_ART_BANNER.textureWidth,
      height: VICTORY_ART_BANNER.textureHeight,
      meta: [
        `${VICTORY_ART_BANNER.textureWidth} × ${VICTORY_ART_BANNER.textureHeight} px · RGBA 透明底`,
        `锚点 (${VICTORY_ART_BANNER.anchor.x}, ${VICTORY_ART_BANNER.anchor.y}) = 居中`,
        `主面板 ${VICTORY_ART_BANNER.plateHalfWidth * 2} × ${VICTORY_ART_BANNER.plateHalfHeight * 2} px · 切角 ${VICTORY_ART_BANNER.plateCut}`,
        `燕尾外伸 ±${VICTORY_ART_BANNER.tailReach} px · 标题 ${VICTORY_ART_BANNER.title}`,
      ],
    },
    {
      index: 'D1',
      stage: 'rays',
      tag: 'DRAW 01',
      accent: PAL.amber,
      spec: DRAW_ART_RAYS,
      width: DRAW_ART_RAYS.textureSize,
      height: DRAW_ART_RAYS.textureSize,
      meta: [
        `${DRAW_ART_RAYS.textureSize} × ${DRAW_ART_RAYS.textureSize} px · RGBA 透明底`,
        `锚点 (${DRAW_ART_RAYS.anchor.x}, ${DRAW_ART_RAYS.anchor.y}) = 圆心`,
        `琥珀 ${DRAW_ART_RAYS.primaryRayCount} 主射线 + 钢蓝 ${DRAW_ART_RAYS.secondaryRayCount} 副射线`,
        `刻度环半径 ${DRAW_ART_RAYS.ringRadii.join(' / ')} px`,
      ],
    },
    {
      index: 'D2',
      stage: 'emblem',
      tag: 'DRAW 02',
      accent: PAL.slateLight,
      spec: DRAW_ART_EMBLEM,
      width: DRAW_ART_EMBLEM.textureSize,
      height: DRAW_ART_EMBLEM.textureSize,
      meta: [
        `${DRAW_ART_EMBLEM.textureSize} × ${DRAW_ART_EMBLEM.textureSize} px · RGBA 透明底`,
        `锚点 (${DRAW_ART_EMBLEM.anchor.x}, ${DRAW_ART_EMBLEM.anchor.y}) = 徽章中心`,
        `八角琥珀环 R${DRAW_ART_EMBLEM.outerRadius} · 月桂 ${DRAW_ART_EMBLEM.leafCountPerSide * 2} 片`,
        `双 V 徽记 ${DRAW_ART_EMBLEM.chevronHalfWidth * 2} × ${DRAW_ART_EMBLEM.chevronHalfHeight * 2} px`,
      ],
    },
    {
      index: 'D3',
      stage: 'banner',
      tag: 'DRAW 03',
      accent: PAL.amberLight,
      spec: DRAW_ART_BANNER,
      width: DRAW_ART_BANNER.textureWidth,
      height: DRAW_ART_BANNER.textureHeight,
      meta: [
        `${DRAW_ART_BANNER.textureWidth} × ${DRAW_ART_BANNER.textureHeight} px · RGBA 透明底`,
        `锚点 (${DRAW_ART_BANNER.anchor.x}, ${DRAW_ART_BANNER.anchor.y}) = 居中`,
        `主面板 ${DRAW_ART_BANNER.plateHalfWidth * 2} × ${DRAW_ART_BANNER.plateHalfHeight * 2} px · 切角 ${DRAW_ART_BANNER.plateCut}`,
        `燕尾外伸 ±${DRAW_ART_BANNER.tailReach} px · 标题 ${DRAW_ART_BANNER.title}`,
      ],
    },
  ];

  for (const item of cards) {
    const spec = item.spec;
    const card = document.createElement('article');
    card.className = 'fa-asset-card';

    const head = document.createElement('header');
    head.className = 'fa-asset-head';
    const chip = document.createElement('span');
    chip.className = 'fa-asset-chip';
    chip.style.setProperty('--c', item.accent);
    chip.textContent = item.index;
    const title = document.createElement('div');
    title.className = 'fa-asset-title';
    const h4 = document.createElement('h4');
    h4.textContent = spec.name;
    const en = document.createElement('span');
    en.textContent = spec.nameEn;
    title.append(h4, en);
    const tag = document.createElement('span');
    tag.className = 'fa-asset-tag';
    tag.textContent = item.tag;
    head.append(chip, title, tag);

    const stage = document.createElement('div');
    stage.className = `fa-asset-stage checker ${item.stage}`;
    const img = document.createElement('img');
    img.src = `/assets/finale/${spec.file}`;
    img.alt = `${spec.name}贴图 ${spec.file}`;
    img.width = item.width;
    img.height = item.height;
    img.loading = 'lazy';
    stage.appendChild(img);

    const body = document.createElement('div');
    body.className = 'fa-asset-body';
    const use = document.createElement('p');
    use.className = 'fa-asset-use';
    use.textContent = spec.usage;
    use.title = spec.designNote;
    const meta = document.createElement('ul');
    meta.className = 'fa-asset-meta';
    meta.style.setProperty('--c', item.accent);
    for (const line of item.meta) {
      const li = document.createElement('li');
      li.textContent = line;
      meta.appendChild(li);
    }
    const link = document.createElement('a');
    link.className = 'fa-asset-link';
    link.href = `/assets/finale/${spec.file}`;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = `${spec.file} ↗`;
    body.append(use, meta, link);

    card.append(head, stage, body);
    grid.appendChild(card);
  }
}

function buildExplosionStrip(): void {
  const strip = $<HTMLDivElement>('explosion-strip');
  for (const spec of BASE_EXPLOSION_ART.frames) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'fa-frame-cell';
    btn.dataset.frame = String(spec.index);
    btn.setAttribute('aria-pressed', 'false');
    btn.setAttribute('aria-label', `第 ${spec.index + 1} 帧 ${spec.label}，t=${spec.time.toFixed(2)} 秒`);

    const stage = document.createElement('div');
    stage.className = 'fa-frame-stage checker';
    stage.appendChild(renderBaseExplosionFrameCanvas(spec.index, 220));

    const meta = document.createElement('div');
    meta.className = 'fa-frame-meta';
    const code = document.createElement('b');
    code.textContent = `F${String(spec.index + 1).padStart(2, '0')}`;
    const time = document.createElement('span');
    time.textContent = `t=${spec.time.toFixed(2)}s`;
    meta.append(code, time);

    const label = document.createElement('div');
    label.className = 'fa-frame-label';
    label.textContent = spec.label;

    btn.append(stage, meta, label);
    strip.appendChild(btn);
    frameCells.push(btn);
  }
}

function fillScorchPanel(): void {
  const note = $<HTMLParagraphElement>('scorch-note');
  note.textContent = BASE_SCORCH_ART.designNote;
  const meta = $<HTMLDListElement>('scorch-meta');
  const pairs: Array<[string, string]> = [
    ['尺寸', `${BASE_SCORCH_ART.textureSize}×${BASE_SCORCH_ART.textureSize}`],
    ['锚点', `(${BASE_SCORCH_ART.anchor.x}, ${BASE_SCORCH_ART.anchor.y})`],
    ['裂纹', `${BASE_SCORCH_ART.crackCount} 条 · ${BASE_SCORCH_ART.emberCrackCount} 条余温`],
    ['残片', `${BASE_SCORCH_ART.shardCount} 块`],
    ['最大半径', `${BASE_SCORCH_ART.maxRadius} px`],
    ['安全边', `${BASE_SCORCH_ART.safeMargin} px`],
  ];
  for (const [k, v] of pairs) {
    const row = document.createElement('div');
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    row.append(dt, dd);
    meta.appendChild(row);
  }
}

function buildFileGrid(): void {
  const grid = $<HTMLDivElement>('file-grid');
  for (const f of FINALE_ART_FILES) {
    const a = document.createElement('a');
    a.className = 'fa-file';
    a.href = `/assets/finale/${f.file}`;
    a.target = '_blank';
    a.rel = 'noopener';
    const top = document.createElement('div');
    top.className = 'fa-file-top';
    const label = document.createElement('b');
    label.textContent = f.label;
    const size = document.createElement('span');
    size.textContent = f.size;
    top.append(label, size);
    const name = document.createElement('div');
    name.className = 'fa-file-name';
    name.textContent = f.file;
    const note = document.createElement('div');
    note.className = 'fa-file-note';
    note.textContent = f.note;
    a.append(top, name, note);
    grid.appendChild(a);
  }
}

function buildPalette(): void {
  const wrap = $<HTMLDivElement>('palette-row');
  const entries: Array<[keyof typeof FINALE_ART_PALETTE, string]> = [
    ['gold', '胜利金'],
    ['goldLight', '胜利亮金'],
    ['cyan', '我方天蓝'],
    ['cyanLight', '天蓝亮'],
    ['emerald', '成功翠绿'],
    ['emeraldLight', '翠绿亮'],
    ['fireWhite', '白热'],
    ['fireCore', '火芯黄'],
    ['fire', '爆燃橙'],
    ['fireDeep', '深焰橙'],
    ['smokeLight', '烟尘亮'],
    ['smoke', '烟尘'],
    ['ceramic', '陶瓷装甲'],
    ['mechanicalHi', '机械亮面'],
    ['structure', '结构暗部'],
    ['enemy', '敌方玫红'],
  ];
  for (const [key, name] of entries) {
    const hex = FINALE_ART_PALETTE[key];
    const item = document.createElement('div');
    item.className = 'fa-swatch';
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
}

/* ───────────────────────── 舞台控制 ───────────────────────── */

function updateBadge(): void {
  if (state.mode === 'victory') {
    badgeEl.textContent = '3 LAYERS · 1024 / 512 / 1024×320';
    badgeEl.style.borderColor = 'rgba(245, 196, 81, 0.32)';
    badgeEl.style.background = 'rgba(245, 196, 81, 0.07)';
    badgeEl.style.color = PAL.goldLight;
  } else {
    badgeEl.textContent = '8 FRAMES · 1.04s · 2048×1024';
    badgeEl.style.borderColor = 'rgba(251, 146, 60, 0.36)';
    badgeEl.style.background = 'rgba(251, 146, 60, 0.08)';
    badgeEl.style.color = PAL.fireHot;
  }
}

function updateFrameSelection(): void {
  const active =
    state.mode === 'explosion' && state.time < BASE_EXPLOSION_ART.totalDuration
      ? explosionFrameAt(state.time)
      : -1;
  if (active === selectedFrame) return;
  selectedFrame = active;
  frameCells.forEach((cell, i) => {
    const on = i === active;
    cell.classList.toggle('active', on);
    cell.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function syncControls(): void {
  const dur = durationOf(state.mode);
  const ratio = clamp01(state.time / dur);
  slider.value = String(Math.round(ratio * 1000));
  timeOut.textContent = `${state.time.toFixed(2)}s`;
  if (state.mode === 'victory') {
    frameReadout.textContent = `T+${state.time.toFixed(2)}s`;
  } else if (state.time < BASE_EXPLOSION_ART.totalDuration) {
    frameReadout.textContent = `FRAME ${String(explosionFrameAt(state.time) + 1).padStart(2, '0')}/08`;
  } else {
    frameReadout.textContent = 'AFTERMATH';
  }
}

function updateTelemetry(): void {
  if (state.mode === 'victory') {
    stageTelemetry.textContent =
      `VICTORY KIT · rays ${VICTORY_ART_RAYS.textureSize}×${VICTORY_ART_RAYS.textureSize} / emblem ${VICTORY_ART_EMBLEM.textureSize}×${VICTORY_ART_EMBLEM.textureSize} / banner ${VICTORY_ART_BANNER.textureWidth}×${VICTORY_ART_BANNER.textureHeight}` +
      ` · 当前 t=${state.time.toFixed(2)}s / ${VICTORY_DURATION.toFixed(1)}s · 三层独立透明底贴图叠加演示（光辉旋转 · 绶带上滑 · 徽记回弹）`;
  } else if (state.time < BASE_EXPLOSION_ART.totalDuration) {
    const idx = explosionFrameAt(state.time);
    const f = BASE_EXPLOSION_ART.frames[idx];
    stageTelemetry.textContent =
      `FRAME ${String(idx + 1).padStart(2, '0')} / 08 · ${f.key} · ${f.label} · t=${state.time.toFixed(2)}s` +
      ` · 火球半径 ${f.fireRadius}px · 冲击环半径 ${f.shockRadius}px · 碎片权重 ${f.debris.toFixed(2)} · 烟尘权重 ${f.smoke.toFixed(2)}`;
  } else {
    stageTelemetry.textContent =
      `AFTERMATH · 8 帧爆炸序列（${BASE_EXPLOSION_ART.totalDuration.toFixed(2)}s）播放完毕` +
      ` · base-destroyed-scorch.png 焦痕淡入并与基地残骸（damageLevel 4）保持显示 · t=${state.time.toFixed(2)}s`;
  }
}

function setMode(mode: Mode, autoplay = true): void {
  state.mode = mode;
  state.time = 0;
  state.playing = autoplay;
  tabs.forEach((tab) => {
    const on = tab.dataset.mode === mode;
    tab.classList.toggle('active', on);
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  updateBadge();
  updateFrameSelection();
  syncControls();
  updateTelemetry();
}

tabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    const mode = tab.dataset.mode;
    if (mode === 'victory' || mode === 'explosion') setMode(mode, true);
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

$<HTMLDivElement>('explosion-strip').addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-frame]');
  if (!btn) return;
  const idx = Number(btn.dataset.frame);
  if (!Number.isFinite(idx)) return;
  setMode('explosion', false);
  state.time = Math.min(EXPLOSION_TOTAL, explosionFrameTime(idx) + 0.002);
  syncControls();
  updateTelemetry();
  updateFrameSelection();
});

/* ───────────────────────── 初始化与主循环 ───────────────────────── */

buildVictoryGallery();
buildExplosionStrip();
fillScorchPanel();
buildFileGrid();
buildPalette();

const explosionTelemetry = $<HTMLParagraphElement>('explosion-telemetry');
explosionTelemetry.textContent =
  `${BASE_EXPLOSION_ART.cols} 列 × ${BASE_EXPLOSION_ART.rows} 行 · 单帧 ${BASE_EXPLOSION_ART.frameSize}×${BASE_EXPLOSION_ART.frameSize} · 帧间隔 ${BASE_EXPLOSION_ART.frameDuration.toFixed(2)}s` +
  ` · 总时长 ${BASE_EXPLOSION_ART.totalDuration.toFixed(2)}s · 最大波及半径 ${BASE_EXPLOSION_ART.maxRadius}px（安全边 ${BASE_EXPLOSION_ART.safeMargin}px）· 点击任意帧跳转到演示时间轴`;

setMode('victory', true);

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

  if (state.mode === 'victory') drawVictoryStage(stageCtx, state.time);
  else drawExplosionStage(stageCtx, state.time);

  syncControls();
  updateTelemetry();
  updateFrameSelection();
  requestAnimationFrame(tick);
}

requestAnimationFrame(tick);
(window as unknown as { __finalePreviewReady?: boolean }).__finalePreviewReady = true;
