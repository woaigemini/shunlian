/**
 * 基地受击与爆炸美术：世界空间绘制层（消费 BaseFxController.snapshot()，纯 Canvas 2D）
 *
 * - paintBaseFxGround：地面层（殉爆焦痕贴花），在基地底座之前绘制；
 * - paintBaseFxOverlay：顶层，按「环境烟尘 → 阶段跃迁 → 摧毁爆炸序列 → 炮塔殉爆 → 受击爆点 →
 *   余烬 → 阵营色电弧」的顺序绘制在基地之上。
 *
 * 坐标换算：快照中的位置为世界格坐标，× cellPx 得到像素；母版 px 换算系数 = cellPx / 40（与基地美术同口径）。
 */

import {
  BASE_FX_FACTIONS,
  BASE_FX_PALETTE,
  BASE_FX_PX_PER_CELL,
  baseExplosionFrameAt,
  baseExplosionHoldAlpha,
} from './baseFxArtModel';
import {
  paintBaseBreach,
  paintBaseExplosionFrame,
  paintBaseExplosionScorch,
  paintBaseHitImpact,
  paintBaseTurretBurst,
} from './baseFxArtTexture';
import type {
  BaseFxAmbientParticle,
  BaseFxBreachRecord,
  BaseFxExplosionRecord,
  BaseFxHitRecord,
  BaseFxSnapshot,
  BaseFxTurretBurstRecord,
} from './baseFxController';

const P = BASE_FX_PALETTE;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const n = Number.parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r}, ${g}, ${b}, ${clamp01(alpha).toFixed(3)})`;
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

/* ───────────────────────── 地面层：焦痕 ───────────────────────── */

/** 地面层：永久焦痕贴花（绘制在基地底座之前，锚点对齐基地核心中心） */
export function paintBaseFxGround(ctx: CanvasRenderingContext2D, snapshot: BaseFxSnapshot, cellPx: number): void {
  if (snapshot.scorches.length === 0) return;
  const pxPerMaster = cellPx / BASE_FX_PX_PER_CELL;
  for (const s of snapshot.scorches) {
    paintBaseExplosionScorch(ctx, {
      centerX: s.x * cellPx,
      centerY: s.y * cellPx,
      scale: pxPerMaster,
      rotation: s.rotation,
      alpha: 0.96,
      heat: s.heat,
    });
  }
}

/* ───────────────────────── 顶层：各记录绘制 ───────────────────────── */

function paintHitRecord(ctx: CanvasRenderingContext2D, h: BaseFxHitRecord, cellPx: number, pxPerMaster: number): void {
  const t = clamp01(h.age / h.life);
  const pop = 0.9 + 0.2 * easeOutCubic(Math.min(1, t / 0.4));
  paintBaseHitImpact(ctx, h.kind, h.side, {
    centerX: h.x * cellPx,
    centerY: h.y * cellPx,
    scale: pxPerMaster * h.scale * pop,
    rotation: h.rotation,
    progress: t,
    alpha: 1,
  });
}

function paintTurretBurstRecord(
  ctx: CanvasRenderingContext2D,
  r: BaseFxTurretBurstRecord,
  cellPx: number,
  pxPerMaster: number,
): void {
  const t = clamp01(r.age / r.life);
  const pop = 0.9 + 0.24 * easeOutCubic(t);
  paintBaseTurretBurst(ctx, {
    centerX: r.x * cellPx,
    centerY: r.y * cellPx,
    scale: pxPerMaster * pop,
    rotation: r.rotation,
    progress: t,
    alpha: 1,
  });
}

function paintBreachRecord(
  ctx: CanvasRenderingContext2D,
  b: BaseFxBreachRecord,
  cellPx: number,
  pxPerMaster: number,
): void {
  paintBaseBreach(ctx, {
    centerX: b.x * cellPx,
    centerY: b.y * cellPx,
    scale: pxPerMaster,
    level: b.level,
    progress: clamp01(b.age / b.life),
    side: b.side,
    seed: b.seed,
  });
}

function paintExplosionRecord(
  ctx: CanvasRenderingContext2D,
  e: BaseFxExplosionRecord,
  cellPx: number,
  pxPerMaster: number,
): void {
  const alpha = baseExplosionHoldAlpha(e.age);
  if (alpha <= 0.002) return;
  paintBaseExplosionFrame(ctx, baseExplosionFrameAt(e.age), {
    centerX: e.x * cellPx,
    centerY: e.y * cellPx,
    scale: pxPerMaster,
    alpha,
    side: e.side,
  });
}

function paintAmbientSmoke(
  ctx: CanvasRenderingContext2D,
  p: BaseFxAmbientParticle,
  cellPx: number,
  pxPerMaster: number,
): void {
  const t = clamp01(p.age / p.life);
  const fadeIn = Math.min(1, t / 0.18);
  const fadeOut = Math.pow(1 - t, 1.2);
  const alpha = 0.5 * fadeIn * fadeOut;
  if (alpha <= 0.004) return;
  const radius = p.size * pxPerMaster * (0.55 + 0.85 * t);
  const px = p.x * cellPx;
  const py = p.y * cellPx;
  const g = ctx.createRadialGradient(px, py, radius * 0.08, px, py, radius);
  g.addColorStop(0, rgba(P.smokeLight, alpha));
  g.addColorStop(0.55, rgba(P.smokeDeep, alpha * 0.78));
  g.addColorStop(1, rgba(P.smokeDeep, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(px, py, radius, 0, Math.PI * 2);
  ctx.fill();
}

function paintAmbientEmber(
  ctx: CanvasRenderingContext2D,
  p: BaseFxAmbientParticle,
  cellPx: number,
  pxPerMaster: number,
): void {
  const t = clamp01(p.age / p.life);
  const flicker = 0.72 + 0.28 * Math.sin(p.seed * 40 + t * 26);
  const alpha = Math.pow(1 - t, 1.25) * flicker;
  if (alpha <= 0.004) return;
  const radius = Math.max(0.6, p.size * pxPerMaster * (1 - 0.3 * t));
  const px = p.x * cellPx;
  const py = p.y * cellPx;
  const glow = ctx.createRadialGradient(px, py, 0, px, py, radius * 3.4);
  glow.addColorStop(0, rgba('#FDBA74', 0.85 * alpha));
  glow.addColorStop(0.4, rgba(P.ember, 0.42 * alpha));
  glow.addColorStop(1, rgba(P.ember, 0));
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(px, py, radius * 3.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = rgba('#FDBA74', alpha);
  ctx.beginPath();
  ctx.arc(px, py, radius, 0, Math.PI * 2);
  ctx.fill();
}

function paintAmbientArc(
  ctx: CanvasRenderingContext2D,
  p: BaseFxAmbientParticle,
  cellPx: number,
  pxPerMaster: number,
): void {
  const t = clamp01(p.age / p.life);
  const flicker = 0.55 + 0.45 * Math.sin(p.seed * 34 + t * 40);
  const alpha = Math.sin(Math.PI * t) * flicker;
  if (alpha <= 0.01) return;
  const f = BASE_FX_FACTIONS[p.side];
  const cx = p.x * cellPx;
  const cy = p.y * cellPx;
  const r0 = 27 * pxPerMaster;
  const r1 = Math.max(r0 + 6, p.size * pxPerMaster);
  const rng = mulberry32(Math.floor(p.seed * 0xffffffff) >>> 0);
  const steps = 6;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= steps; i += 1) {
    const k = i / steps;
    const r = r0 + (r1 - r0) * k;
    const a = p.angle + (i === 0 || i === steps ? 0 : (rng() - 0.5) * 0.46);
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const passes: Array<[string, number, number]> = [
    [f.accentDeep, 4.8, alpha * 0.78],
    [f.accent, 2.4, alpha],
    [f.accentLight, 1.0, alpha],
  ];
  for (const [color, width, a] of passes) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.strokeStyle = rgba(color, a);
    ctx.lineWidth = width;
    ctx.stroke();
  }
  ctx.restore();
}

/* ───────────────────────── 对外绘制 API ───────────────────────── */

/**
 * 顶层：环境烟尘 → 阶段跃迁 → 摧毁爆炸序列 → 炮塔殉爆 → 受击爆点 → 余烬 → 阵营色电弧。
 * 在基地底座（paintBaseDeck / paintBaseTurret）之后调用。
 */
export function paintBaseFxOverlay(ctx: CanvasRenderingContext2D, snapshot: BaseFxSnapshot, cellPx: number): void {
  const pxPerMaster = cellPx / BASE_FX_PX_PER_CELL;

  for (const p of snapshot.ambient) {
    if (p.kind === 'smoke') paintAmbientSmoke(ctx, p, cellPx, pxPerMaster);
  }
  for (const b of snapshot.breaches) paintBreachRecord(ctx, b, cellPx, pxPerMaster);
  for (const e of snapshot.explosions) paintExplosionRecord(ctx, e, cellPx, pxPerMaster);
  for (const r of snapshot.turretBursts) paintTurretBurstRecord(ctx, r, cellPx, pxPerMaster);
  for (const h of snapshot.hits) paintHitRecord(ctx, h, cellPx, pxPerMaster);
  for (const p of snapshot.ambient) {
    if (p.kind === 'ember') paintAmbientEmber(ctx, p, cellPx, pxPerMaster);
  }
  for (const p of snapshot.ambient) {
    if (p.kind === 'arc') paintAmbientArc(ctx, p, cellPx, pxPerMaster);
  }
}
