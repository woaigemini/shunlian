/**
 * 墙体受击 / 摧毁美术绘制层（Canvas 2D，世界格坐标 → 屏幕像素由 cellPx 换算）
 *
 * 分两层绘制，嵌入整合版 GameApp 的渲染管线：
 * - paintWallFxGround：地面层（地图底图之上、坦克基地之下）——
 *   ① 破口残骸贴花（沿原墙体走向散落的碎块 + 尘渍 / 焦痕 + 余烬）；
 *   ② 墙面受击弹痕（劈裂 / 霜裂 / 沙渍 / 凹坑 / 熔痕 / 岩裂 / 碎爆坑）。
 * - paintWallFxOverlay：顶层（坦克与弹体之上）——
 *   ① 冲击闪光（白热核心 + 材质色光晕 + 四向星芒）；② 扩散冲击环（双环）；③ 粒子（烟尘 → 碎块 → 火星）。
 *
 * 所有随机细节都由粒子 / 弹痕 / 残骸记录自带的确定性种子驱动，不依赖 Math.random，逐帧不闪烁。
 */

import { WALL_ART_MODELS } from './mapArtModel';
import { rgba } from './mapArtTexture';
import type {
  WallFxFlashView,
  WallFxParticleView,
  WallFxShockView,
  WallFxSnapshot,
  WallHitMarkView,
} from './wallFx';
import {
  wallFxProfileOfKey,
  wallFxRng,
  type WallRubbleChunkShape,
  type WallRubbleRecord,
  type WallRubbleSpec,
} from './wallFxModel';

const TAU = Math.PI * 2;
const DARK_INK = '#0b1220';

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function pick<T>(list: readonly T[], rng: () => number): T {
  const i = Math.min(list.length - 1, Math.floor(rng() * list.length));
  return list[Math.max(0, i)]!;
}

function tracePolygon(ctx: CanvasRenderingContext2D, pts: ReadonlyArray<readonly [number, number]>): void {
  ctx.beginPath();
  pts.forEach(([x, y], idx) => {
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
}

/* ───────────────────────── 顶层：闪光 / 冲击环 / 粒子 ───────────────────────── */

function paintFlash(ctx: CanvasRenderingContext2D, f: WallFxFlashView, cellPx: number): void {
  const cx = f.x * cellPx;
  const cy = f.y * cellPx;
  const t = f.progress;
  const r = Math.max(2, f.radius * cellPx * (0.5 + 0.85 * t));
  const a = f.alpha;
  if (a <= 0.01) return;
  ctx.save();
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  g.addColorStop(0, rgba(f.coreColor, 0.95 * a));
  g.addColorStop(0.32, rgba(f.color, 0.78 * a));
  g.addColorStop(1, rgba(f.color, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fill();

  // 四向星芒
  ctx.strokeStyle = rgba(f.coreColor, 0.55 * a);
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(1, r * 0.075);
  for (let i = 0; i < 4; i += 1) {
    const ang = (i * Math.PI) / 2 + Math.PI / 4;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * r * 0.24, cy + Math.sin(ang) * r * 0.24);
    ctx.lineTo(cx + Math.cos(ang) * r * 1.04, cy + Math.sin(ang) * r * 1.04);
    ctx.stroke();
  }
  // 白热核心
  ctx.fillStyle = rgba('#ffffff', 0.86 * a);
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(1, r * 0.18 * (1 - t * 0.45)), 0, TAU);
  ctx.fill();
  ctx.restore();
}

function paintShock(ctx: CanvasRenderingContext2D, s: WallFxShockView, cellPx: number): void {
  const cx = s.x * cellPx;
  const cy = s.y * cellPx;
  const t = s.progress;
  if (s.alpha <= 0.01) return;
  ctx.save();
  const r = s.radius * cellPx * (0.22 + 0.82 * t);
  ctx.strokeStyle = rgba(s.color, s.alpha * 0.9);
  ctx.lineWidth = Math.max(1, cellPx * 0.13 * (1 - t) + 1);
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(1, r), 0, TAU);
  ctx.stroke();
  // 第二圈延迟细环
  if (t > 0.2) {
    const t2 = (t - 0.2) / 0.8;
    ctx.strokeStyle = rgba(s.color, (1 - t2) * 0.38);
    ctx.lineWidth = Math.max(1, cellPx * 0.07 * (1 - t2) + 0.6);
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(1, s.radius * cellPx * (0.15 + 0.78 * t2)), 0, TAU);
    ctx.stroke();
  }
  ctx.restore();
}

function paintDust(ctx: CanvasRenderingContext2D, p: WallFxParticleView, cellPx: number): void {
  const t = p.progress;
  const alpha = Math.min(1, t / 0.12) * Math.pow(1 - t, 1.25) * 0.66;
  if (alpha <= 0.01) return;
  const cx = p.x * cellPx;
  const cy = p.y * cellPx;
  const radius = Math.max(2, p.size * cellPx * 0.9 * (1 + p.grow * t));
  // 三团重叠软烟，形成体积感
  const puffs: ReadonlyArray<readonly [number, number, number]> = [
    [0, 0, 1],
    [Math.cos(p.rot) * radius * 0.42, Math.sin(p.rot) * radius * 0.42, 0.72],
    [Math.cos(p.rot + 2.3) * radius * 0.36, Math.sin(p.rot + 2.3) * radius * 0.36, 0.58],
  ];
  for (const [ox, oy, k] of puffs) {
    const rr = Math.max(1.5, radius * k);
    const g = ctx.createRadialGradient(cx + ox, cy + oy, 0, cx + ox, cy + oy, rr);
    g.addColorStop(0, rgba(p.highlight, 0.5 * alpha));
    g.addColorStop(0.48, rgba(p.color, 0.75 * alpha));
    g.addColorStop(1, rgba(p.color, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx + ox, cy + oy, rr, 0, TAU);
    ctx.fill();
  }
}

function paintSpark(ctx: CanvasRenderingContext2D, p: WallFxParticleView, cellPx: number): void {
  const t = p.progress;
  const alpha = Math.pow(1 - t, 1.15);
  if (alpha <= 0.01) return;
  const px = p.x * cellPx;
  const py = p.y * cellPx;
  const speed = Math.hypot(p.vx, p.vy);
  const dx = speed > 1e-3 ? p.vx / speed : Math.cos(p.rot);
  const dy = speed > 1e-3 ? p.vy / speed : Math.sin(p.rot);
  const trail = (0.055 * speed + p.size) * cellPx * (1 - 0.35 * t);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineCap = 'round';
  ctx.strokeStyle = p.color;
  ctx.lineWidth = Math.max(1.2, p.size * cellPx * 0.85);
  ctx.beginPath();
  ctx.moveTo(px - dx * trail, py - dy * trail);
  ctx.lineTo(px, py);
  ctx.stroke();
  ctx.strokeStyle = p.highlight;
  ctx.lineWidth = Math.max(0.8, p.size * cellPx * 0.4);
  ctx.beginPath();
  ctx.moveTo(px - dx * trail * 0.55, py - dy * trail * 0.55);
  ctx.lineTo(px, py);
  ctx.stroke();
  ctx.fillStyle = p.highlight;
  ctx.beginPath();
  ctx.arc(px, py, Math.max(1, p.size * cellPx * 0.42), 0, TAU);
  ctx.fill();
  ctx.restore();
}

function paintDebris(ctx: CanvasRenderingContext2D, p: WallFxParticleView, cellPx: number): void {
  const t = p.progress;
  const fade = t > 0.7 ? Math.max(0, (1 - t) / 0.3) : 1;
  const alpha = Math.min(1, 0.3 + t / 0.1) * fade;
  if (alpha <= 0.01) return;
  const L = p.size * cellPx * (1 - 0.35 * t * t);
  if (L <= 0.5) return;
  const W = L / Math.max(1, p.aspect);
  const px = p.x * cellPx;
  const py = p.y * cellPx;

  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(p.rot);
  ctx.globalAlpha = alpha;
  ctx.lineJoin = 'round';

  switch (p.shape) {
    case 'splinter': {
      tracePolygon(ctx, [
        [-L * 0.5, 0],
        [-L * 0.18, -W * 0.5],
        [L * 0.28, -W * 0.28],
        [L * 0.5, 0],
        [L * 0.18, W * 0.44],
        [-L * 0.26, W * 0.5],
      ]);
      ctx.fillStyle = p.color;
      ctx.fill();
      ctx.strokeStyle = rgba(DARK_INK, 0.4);
      ctx.lineWidth = Math.max(0.7, L * 0.045);
      ctx.stroke();
      ctx.strokeStyle = rgba(p.highlight, 0.8);
      ctx.lineWidth = Math.max(0.7, W * 0.2);
      ctx.beginPath();
      ctx.moveTo(-L * 0.3, -W * 0.24);
      ctx.lineTo(L * 0.2, -W * 0.16);
      ctx.stroke();
      break;
    }
    case 'shard': {
      tracePolygon(ctx, [
        [L * 0.5, 0],
        [L * 0.1, -W * 0.5],
        [-L * 0.5, 0],
        [-L * 0.15, W * 0.5],
      ]);
      ctx.fillStyle = rgba(p.color, 0.84);
      ctx.fill();
      tracePolygon(ctx, [
        [L * 0.1, -W * 0.5],
        [-L * 0.15, W * 0.5],
        [-L * 0.04, 0],
      ]);
      ctx.fillStyle = rgba(p.highlight, 0.55);
      ctx.fill();
      ctx.strokeStyle = rgba('#ffffff', 0.72);
      ctx.lineWidth = Math.max(0.6, L * 0.045);
      ctx.beginPath();
      ctx.moveTo(L * 0.5, 0);
      ctx.lineTo(L * 0.1, -W * 0.5);
      ctx.lineTo(-L * 0.5, 0);
      ctx.stroke();
      break;
    }
    case 'granule': {
      const r = Math.max(1, L * 0.5);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.fill();
      ctx.fillStyle = rgba(p.highlight, 0.72);
      ctx.beginPath();
      ctx.arc(-r * 0.25, -r * 0.25, r * 0.42, 0, TAU);
      ctx.fill();
      break;
    }
    case 'chip': {
      tracePolygon(ctx, [
        [-0.5 * L, -0.34 * W],
        [0.3 * L, -0.5 * W],
        [0.5 * L, -0.05 * W],
        [0.42 * L, 0.44 * W],
        [-0.4 * L, 0.5 * W],
        [-0.5 * L, 0.08 * W],
      ]);
      ctx.fillStyle = p.color;
      ctx.fill();
      tracePolygon(ctx, [
        [-0.5 * L, -0.34 * W],
        [0.3 * L, -0.5 * W],
        [0.08 * L, 0.02 * W],
        [-0.38 * L, 0.04 * W],
      ]);
      ctx.fillStyle = rgba(p.highlight, 0.3);
      ctx.fill();
      ctx.strokeStyle = rgba(DARK_INK, 0.45);
      ctx.lineWidth = Math.max(0.7, L * 0.055);
      tracePolygon(ctx, [
        [-0.5 * L, -0.34 * W],
        [0.3 * L, -0.5 * W],
        [0.5 * L, -0.05 * W],
        [0.42 * L, 0.44 * W],
        [-0.4 * L, 0.5 * W],
        [-0.5 * L, 0.08 * W],
      ]);
      ctx.stroke();
      break;
    }
    case 'chunk': {
      tracePolygon(ctx, [
        [-0.48 * L, -0.28 * W],
        [-0.06 * L, -0.5 * W],
        [0.44 * L, -0.36 * W],
        [0.5 * L, 0.16 * W],
        [0.14 * L, 0.48 * W],
        [-0.42 * L, 0.34 * W],
      ]);
      ctx.fillStyle = p.color;
      ctx.fill();
      tracePolygon(ctx, [
        [-0.48 * L, -0.28 * W],
        [-0.06 * L, -0.5 * W],
        [0.06 * L, -0.08 * W],
        [-0.34 * L, 0.02 * W],
      ]);
      ctx.fillStyle = rgba(p.highlight, 0.34);
      ctx.fill();
      tracePolygon(ctx, [
        [0.44 * L, -0.36 * W],
        [0.5 * L, 0.16 * W],
        [0.14 * L, 0.48 * W],
        [0.12 * L, 0.08 * W],
      ]);
      ctx.fillStyle = rgba(DARK_INK, 0.24);
      ctx.fill();
      ctx.strokeStyle = rgba(DARK_INK, 0.5);
      ctx.lineWidth = Math.max(0.8, L * 0.05);
      tracePolygon(ctx, [
        [-0.48 * L, -0.28 * W],
        [-0.06 * L, -0.5 * W],
        [0.44 * L, -0.36 * W],
        [0.5 * L, 0.16 * W],
        [0.14 * L, 0.48 * W],
        [-0.42 * L, 0.34 * W],
      ]);
      ctx.stroke();
      break;
    }
    case 'plate': {
      if (p.aspect >= 3) {
        // 钢筋 / 长条金属杆
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1.2, W * 0.9);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-L * 0.5, 0);
        ctx.lineTo(L * 0.5, 0);
        ctx.stroke();
        ctx.strokeStyle = rgba(p.highlight, 0.75);
        ctx.lineWidth = Math.max(0.7, W * 0.32);
        ctx.beginPath();
        ctx.moveTo(-L * 0.42, -W * 0.14);
        ctx.lineTo(L * 0.38, -W * 0.14);
        ctx.stroke();
      } else {
        tracePolygon(ctx, [
          [-0.5 * L, -0.42 * W],
          [0.46 * L, -0.5 * W],
          [0.5 * L, -0.06 * W],
          [0.34 * L, 0.42 * W],
          [0.5 * L, 0.5 * W],
          [-0.44 * L, 0.46 * W],
          [-0.5 * L, 0.1 * W],
        ]);
        ctx.fillStyle = p.color;
        ctx.fill();
        ctx.strokeStyle = rgba(DARK_INK, 0.5);
        ctx.lineWidth = Math.max(0.7, L * 0.05);
        ctx.stroke();
        ctx.strokeStyle = rgba(p.highlight, 0.72);
        ctx.lineWidth = Math.max(0.8, W * 0.14);
        ctx.beginPath();
        ctx.moveTo(-L * 0.36, -W * 0.3);
        ctx.lineTo(L * 0.3, -W * 0.36);
        ctx.stroke();
        ctx.fillStyle = rgba(p.highlight, 0.85);
        ctx.fillRect(L * 0.06, -W * 0.08, L * 0.28, W * 0.16);
      }
      break;
    }
    default:
      break;
  }
  ctx.restore();
}

function particleLayer(shape: WallFxParticleView['shape']): number {
  if (shape === 'dust') return 0;
  if (shape === 'spark') return 2;
  return 1;
}

/** 顶层特效：闪光 → 冲击环 → 烟尘 → 碎块 → 火星（世界格坐标 × cellPx） */
export function paintWallFxOverlay(ctx: CanvasRenderingContext2D, snapshot: WallFxSnapshot, cellPx: number): void {
  if (!snapshot.active) return;
  ctx.save();
  for (const f of snapshot.flashes) paintFlash(ctx, f, cellPx);
  for (const s of snapshot.shocks) paintShock(ctx, s, cellPx);
  const ordered = [...snapshot.particles].sort((a, b) => particleLayer(a.shape) - particleLayer(b.shape));
  for (const p of ordered) {
    if (p.delay > 0) continue;
    if (p.shape === 'dust') paintDust(ctx, p, cellPx);
    else if (p.shape === 'spark') paintSpark(ctx, p, cellPx);
    else paintDebris(ctx, p, cellPx);
  }
  ctx.restore();
}

/* ───────────────────────── 地面层：残骸贴花 / 受击弹痕 ───────────────────────── */

function paintRubbleChunk(
  ctx: CanvasRenderingContext2D,
  shape: WallRubbleChunkShape,
  x: number,
  y: number,
  size: number,
  aspect: number,
  rot: number,
  color: string,
  highlight: string,
  accent: string,
  rng: () => number,
): void {
  const L = size;
  const W = size / Math.max(1, aspect);
  ctx.save();
  ctx.translate(x, y);

  // 贴地阴影
  ctx.fillStyle = rgba('#000000', 0.24);
  ctx.beginPath();
  ctx.ellipse(L * 0.08, W * 0.18, L * 0.52, Math.max(1.4, W * 0.56), rot, 0, TAU);
  ctx.fill();

  ctx.rotate(rot);
  ctx.lineJoin = 'round';

  switch (shape) {
    case 'plank': {
      tracePolygon(ctx, [
        [-L * 0.5, 0],
        [-L * 0.16, -W * 0.48],
        [L * 0.26, -W * 0.3],
        [L * 0.5, 0],
        [L * 0.16, W * 0.44],
        [-L * 0.26, W * 0.5],
      ]);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = rgba(DARK_INK, 0.55);
      ctx.lineWidth = Math.max(0.8, L * 0.05);
      ctx.stroke();
      ctx.strokeStyle = rgba(highlight, 0.7);
      ctx.lineWidth = Math.max(0.7, W * 0.16);
      ctx.beginPath();
      ctx.moveTo(-L * 0.32, -W * 0.2);
      ctx.lineTo(L * 0.18, -W * 0.12);
      ctx.stroke();
      ctx.strokeStyle = rgba(DARK_INK, 0.45);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-L * 0.05, -W * 0.28);
      ctx.lineTo(L * 0.12, W * 0.22);
      ctx.stroke();
      break;
    }
    case 'shard': {
      tracePolygon(ctx, [
        [L * 0.5, 0],
        [L * 0.08, -W * 0.5],
        [-L * 0.5, 0],
        [-L * 0.12, W * 0.5],
      ]);
      ctx.fillStyle = rgba(color, 0.8);
      ctx.fill();
      tracePolygon(ctx, [
        [L * 0.08, -W * 0.5],
        [-L * 0.12, W * 0.5],
        [-L * 0.02, 0],
      ]);
      ctx.fillStyle = rgba(highlight, 0.55);
      ctx.fill();
      ctx.strokeStyle = rgba('#ffffff', 0.78);
      ctx.lineWidth = Math.max(0.8, L * 0.05);
      ctx.beginPath();
      ctx.moveTo(L * 0.5, 0);
      ctx.lineTo(L * 0.08, -W * 0.5);
      ctx.lineTo(-L * 0.5, 0);
      ctx.stroke();
      // 小冰晶碎粒伴生
      for (let i = 0; i < 2; i += 1) {
        const gx = (rng() - 0.5) * L * 0.7;
        const gy = (rng() - 0.5) * W * 0.7;
        ctx.fillStyle = rgba(highlight, 0.55);
        ctx.beginPath();
        ctx.arc(gx + L * 0.3, gy, Math.max(1, L * 0.07), 0, TAU);
        ctx.fill();
      }
      break;
    }
    case 'sack': {
      ctx.beginPath();
      ctx.ellipse(0, 0, L * 0.52, W * 0.52, 0, 0, TAU);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = rgba(DARK_INK, 0.5);
      ctx.lineWidth = Math.max(0.8, L * 0.055);
      ctx.stroke();
      ctx.strokeStyle = rgba(accent, 0.65);
      ctx.lineWidth = Math.max(0.8, W * 0.12);
      ctx.beginPath();
      ctx.moveTo(-L * 0.3, 0);
      ctx.lineTo(L * 0.3, 0);
      ctx.stroke();
      ctx.strokeStyle = rgba(highlight, 0.6);
      ctx.lineWidth = Math.max(0.7, W * 0.12);
      ctx.beginPath();
      ctx.arc(0, 0, W * 0.34, Math.PI * 1.05, Math.PI * 1.75);
      ctx.stroke();
      // 漏出的沙粒
      for (let i = 0; i < 3; i += 1) {
        ctx.fillStyle = rgba(highlight, 0.75);
        ctx.beginPath();
        ctx.arc((rng() - 0.5) * L * 0.9, (rng() - 0.5) * W * 0.9, Math.max(0.9, L * 0.055), 0, TAU);
        ctx.fill();
      }
      break;
    }
    case 'brick': {
      ctx.beginPath();
      ctx.roundRect(-L * 0.5, -W * 0.5, L, W, Math.max(0.8, Math.min(L, W) * 0.14));
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = rgba(DARK_INK, 0.5);
      ctx.lineWidth = Math.max(0.8, L * 0.055);
      ctx.stroke();
      ctx.fillStyle = rgba(highlight, 0.36);
      ctx.fillRect(-L * 0.42, -W * 0.36, L * 0.84, W * 0.2);
      if (rng() < 0.45) {
        ctx.strokeStyle = rgba(DARK_INK, 0.45);
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(-L * 0.1, -W * 0.46);
        ctx.lineTo(L * 0.06, W * 0.46);
        ctx.stroke();
      }
      break;
    }
    case 'plate': {
      tracePolygon(ctx, [
        [-0.5 * L, -0.42 * W],
        [0.44 * L, -0.5 * W],
        [0.5 * L, -0.04 * W],
        [0.32 * L, 0.42 * W],
        [0.48 * L, 0.5 * W],
        [-0.46 * L, 0.44 * W],
        [-0.5 * L, 0.08 * W],
      ]);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = rgba(DARK_INK, 0.6);
      ctx.lineWidth = Math.max(0.8, L * 0.055);
      ctx.stroke();
      ctx.strokeStyle = rgba(highlight, 0.65);
      ctx.lineWidth = Math.max(0.8, W * 0.12);
      ctx.beginPath();
      ctx.moveTo(-L * 0.36, -W * 0.28);
      ctx.lineTo(L * 0.26, -W * 0.34);
      ctx.stroke();
      ctx.fillStyle = rgba(accent, 0.85);
      ctx.fillRect(-L * 0.02, -W * 0.05, L * 0.3, W * 0.13);
      break;
    }
    case 'rock': {
      tracePolygon(ctx, [
        [-0.48 * L, -0.26 * W],
        [-0.04 * L, -0.5 * W],
        [0.44 * L, -0.34 * W],
        [0.5 * L, 0.16 * W],
        [0.12 * L, 0.48 * W],
        [-0.42 * L, 0.34 * W],
      ]);
      ctx.fillStyle = color;
      ctx.fill();
      tracePolygon(ctx, [
        [-0.48 * L, -0.26 * W],
        [-0.04 * L, -0.5 * W],
        [0.08 * L, -0.06 * W],
        [-0.32 * L, 0.02 * W],
      ]);
      ctx.fillStyle = rgba(highlight, 0.35);
      ctx.fill();
      tracePolygon(ctx, [
        [0.44 * L, -0.34 * W],
        [0.5 * L, 0.16 * W],
        [0.12 * L, 0.48 * W],
        [0.1 * L, 0.08 * W],
      ]);
      ctx.fillStyle = rgba(DARK_INK, 0.26);
      ctx.fill();
      ctx.strokeStyle = rgba(DARK_INK, 0.6);
      ctx.lineWidth = Math.max(0.9, L * 0.05);
      tracePolygon(ctx, [
        [-0.48 * L, -0.26 * W],
        [-0.04 * L, -0.5 * W],
        [0.44 * L, -0.34 * W],
        [0.5 * L, 0.16 * W],
        [0.12 * L, 0.48 * W],
        [-0.42 * L, 0.34 * W],
      ]);
      ctx.stroke();
      break;
    }
    case 'slab': {
      tracePolygon(ctx, [
        [-0.5 * L, -0.36 * W],
        [0.24 * L, -0.5 * W],
        [0.5 * L, -0.16 * W],
        [0.4 * L, 0.48 * W],
        [-0.34 * L, 0.44 * W],
        [-0.5 * L, 0.06 * W],
      ]);
      ctx.fillStyle = color;
      ctx.fill();
      tracePolygon(ctx, [
        [-0.5 * L, -0.36 * W],
        [0.24 * L, -0.5 * W],
        [0.02 * L, -0.04 * W],
        [-0.4 * L, 0.0 * W],
      ]);
      ctx.fillStyle = rgba(highlight, 0.34);
      ctx.fill();
      ctx.strokeStyle = rgba(DARK_INK, 0.62);
      ctx.lineWidth = Math.max(0.9, L * 0.05);
      tracePolygon(ctx, [
        [-0.5 * L, -0.36 * W],
        [0.24 * L, -0.5 * W],
        [0.5 * L, -0.16 * W],
        [0.4 * L, 0.48 * W],
        [-0.34 * L, 0.44 * W],
        [-0.5 * L, 0.06 * W],
      ]);
      ctx.stroke();
      // 外露钢筋
      ctx.strokeStyle = rgba(accent, 0.85);
      ctx.lineWidth = Math.max(1, L * 0.045);
      ctx.beginPath();
      ctx.moveTo(L * 0.1, -W * 0.1);
      ctx.lineTo(L * 0.62, -W * 0.3);
      ctx.moveTo(0, W * 0.08);
      ctx.lineTo(L * 0.52, W * 0.2);
      ctx.stroke();
      break;
    }
    default:
      break;
  }
  ctx.restore();
}

function paintRubble(ctx: CanvasRenderingContext2D, rubble: WallRubbleRecord, cellPx: number): void {
  const profile = wallFxProfileOfKey(rubble.key);
  const model = WALL_ART_MODELS[rubble.key];
  const spec: WallRubbleSpec = profile.destroy.rubble;
  const rng = wallFxRng(rubble.seed);
  const cx = rubble.x * cellPx;
  const cy = rubble.y * cellPx;
  const lenPx = rubble.length * cellPx;
  const thickPx = Math.max(cellPx * 0.5, rubble.thickness * cellPx);
  const spreadPx = spec.spread * cellPx;
  const circleRadius = rubble.radius * cellPx;

  ctx.save();
  ctx.translate(cx, cy);

  // ① 地面尘渍 / 焦痕底：沿原墙体足迹散布的多团柔和径向软斑（不再是一条实心胶囊色带，避免破口像"贴了块棕色创可贴"）
  const stainBlob = (bx: number, by: number, radius: number, color: string, alpha: number): void => {
    if (radius <= 0.5 || alpha <= 0.005) return;
    const g = ctx.createRadialGradient(bx, by, 0, bx, by, radius);
    g.addColorStop(0, rgba(color, alpha));
    g.addColorStop(0.52, rgba(color, alpha * 0.62));
    g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(bx, by, radius, 0, TAU);
    ctx.fill();
  };

  if (rubble.shape === 'circle') {
    // 圆形柱：中心尘晕 + 环向错落小斑
    stainBlob(0, 0, circleRadius + spreadPx * 1.05, model.baseColor, 0.2);
    stainBlob(0, 0, circleRadius * 0.92 + spreadPx * 0.36, DARK_INK, 0.08 + spec.scorch * 0.2);
    const ringCount = 7;
    for (let i = 0; i < ringCount; i += 1) {
      const a = (i / ringCount) * TAU + rng() * 0.6;
      const rad = circleRadius * (0.45 + rng() * 0.7) + spreadPx * 0.2 * rng();
      const bx = Math.cos(a) * rad;
      const by = Math.sin(a) * rad;
      stainBlob(bx, by, circleRadius * (0.5 + rng() * 0.4) + spreadPx * (0.25 + rng() * 0.35), model.baseColor, 0.14 + rng() * 0.12);
      stainBlob(bx, by, circleRadius * (0.3 + rng() * 0.28) + spreadPx * 0.18, DARK_INK, (0.06 + spec.scorch * 0.16) * (0.6 + rng() * 0.7));
    }
  } else {
    // 胶囊 / 矩形：沿原墙走向散布尘晕团 + 墙中线附近较深的焦痕团；两侧再飘出几团稀薄粉尘
    const halfSpan = lenPx / 2;
    const blotchCount = Math.max(5, Math.round((lenPx / cellPx) * 1.15));
    const c = Math.cos(rubble.angle);
    const s = Math.sin(rubble.angle);
    for (let i = 0; i < blotchCount; i += 1) {
      const along = ((i + 0.5) / blotchCount - 0.5) * (lenPx + spreadPx * 0.5) + (rng() - 0.5) * cellPx * 0.7;
      const lat = (rng() - 0.5) * 2 * (thickPx * 0.32 + spreadPx * 0.48);
      const bx = c * along - s * lat;
      const by = s * along + c * lat;
      const dustR = thickPx * (0.52 + rng() * 0.42) + spreadPx * (0.22 + rng() * 0.42);
      stainBlob(bx, by, dustR, model.baseColor, 0.14 + rng() * 0.1);
      // 焦痕核心偏向墙体中线，较小较深
      const coreLat = lat * 0.35;
      const coreX = c * along - s * coreLat;
      const coreY = s * along + c * coreLat;
      const coreR = thickPx * (0.34 + rng() * 0.3) + spreadPx * 0.14;
      stainBlob(coreX, coreY, coreR, DARK_INK, (0.07 + spec.scorch * 0.22) * (0.6 + rng() * 0.65));
    }
    // 外扩尘点（让足迹边缘破碎、不齐整）
    const driftCount = 5;
    for (let i = 0; i < driftCount; i += 1) {
      const along = (rng() * 2 - 1) * (halfSpan + spreadPx * 0.4);
      const side = rng() < 0.5 ? -1 : 1;
      const lat = side * (thickPx * 0.45 + spreadPx * (0.35 + rng() * 0.55));
      const bx = c * along - s * lat;
      const by = s * along + c * lat;
      stainBlob(bx, by, thickPx * 0.3 + spreadPx * (0.25 + rng() * 0.3), model.baseColor, 0.09 + rng() * 0.08);
    }
  }

  // ② 碎块散布（沿墙体长轴 + 两侧外扩；圆形柱在半径 + 外扩内散布）
  for (let i = 0; i < spec.chunks; i += 1) {
    let lx: number;
    let ly: number;
    if (rubble.shape === 'circle') {
      const a = rng() * TAU;
      const rad = circleRadius * (0.15 + 0.9 * Math.sqrt(rng())) + spreadPx * 0.45 * rng();
      lx = Math.cos(a) * rad;
      ly = Math.sin(a) * rad;
    } else {
      const c = Math.cos(rubble.angle);
      const s = Math.sin(rubble.angle);
      const along = (rng() * 2 - 1) * (lenPx / 2 + spreadPx * 0.25);
      const side = rng() < 0.5 ? -1 : 1;
      const lat = (0.22 + 0.78 * rng()) * (thickPx / 2 + spreadPx) * (rng() < 0.25 ? 0.3 : 1) * side;
      lx = c * along - s * lat;
      ly = s * along + c * lat;
    }
    // 残骸块比受击碎屑更大（×1.45），破口处才读得出"碎块堆"而不是彩色沙粒
    const size = lerp(spec.chunkSize[0], spec.chunkSize[1], rng()) * cellPx * 1.45;
    const aspect = lerp(spec.chunkAspect[0], spec.chunkAspect[1], rng());
    const rot = rng() * TAU;
    const color = pick(spec.colors, rng);
    const highlight = model.highlightColor;
    paintRubbleChunk(ctx, spec.chunkShape, lx, ly, size, aspect, rot, color, highlight, model.accentColor, rng);
  }

  // ③ 细碎颗粒 / 灰渣
  const grainCount = Math.round(spec.chunks * 2.2);
  for (let i = 0; i < grainCount; i += 1) {
    let lx: number;
    let ly: number;
    if (rubble.shape === 'circle') {
      const a = rng() * TAU;
      const rad = (circleRadius + spreadPx) * (0.2 + 0.85 * rng());
      lx = Math.cos(a) * rad;
      ly = Math.sin(a) * rad;
    } else {
      const c = Math.cos(rubble.angle);
      const s = Math.sin(rubble.angle);
      const along = (rng() * 2 - 1) * (lenPx / 2 + spreadPx * 0.35);
      const lat = (rng() * 2 - 1) * (thickPx / 2 + spreadPx * 0.9);
      lx = c * along - s * lat;
      ly = s * along + c * lat;
    }
    ctx.fillStyle = rgba(pick(spec.colors, rng), 0.55);
    ctx.beginPath();
    ctx.arc(lx, ly, 0.9 + rng() * 1.6, 0, TAU);
    ctx.fill();
  }

  // ④ 余烬（钢 / 承重墙：破口后数秒内明灭，随 rubble.age 渐熄）
  if (spec.embers > 0) {
    const emberFade = clamp(1 - rubble.age / 3.2, 0, 1);
    if (emberFade > 0.02) {
      for (let i = 0; i < spec.embers; i += 1) {
        let lx: number;
        let ly: number;
        if (rubble.shape === 'circle') {
          const a = rng() * TAU;
          const rad = circleRadius * (0.15 + 0.85 * rng());
          lx = Math.cos(a) * rad;
          ly = Math.sin(a) * rad;
        } else {
          const c = Math.cos(rubble.angle);
          const s = Math.sin(rubble.angle);
          const along = (rng() * 2 - 1) * (lenPx / 2 + spreadPx * 0.2);
          const lat = (rng() * 2 - 1) * (thickPx / 2 + spreadPx * 0.45);
          lx = c * along - s * lat;
          ly = s * along + c * lat;
        }
        const flicker = 0.62 + 0.38 * Math.sin(rubble.age * 9 + i * 2.1);
        const er = Math.max(1.6, cellPx * 0.085);
        const g = ctx.createRadialGradient(lx, ly, 0, lx, ly, er * 3.2);
        g.addColorStop(0, rgba('#fff4c2', 0.95 * emberFade * flicker));
        g.addColorStop(0.4, rgba('#fb923c', 0.65 * emberFade * flicker));
        g.addColorStop(1, rgba('#fb923c', 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(lx, ly, er * 3.2, 0, TAU);
        ctx.fill();
        ctx.fillStyle = rgba('#fff8dc', 0.9 * emberFade);
        ctx.beginPath();
        ctx.arc(lx, ly, er * 0.62, 0, TAU);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

/** 沿半径画一条带折角的裂纹（弹痕用） */
function traceCrack(
  ctx: CanvasRenderingContext2D,
  rng: () => number,
  angle: number,
  length: number,
  startRadius: number,
): void {
  const segs = 3;
  let x = Math.cos(angle) * startRadius;
  let y = Math.sin(angle) * startRadius;
  let a = angle;
  ctx.moveTo(x, y);
  for (let s = 0; s < segs; s += 1) {
    a += (rng() - 0.5) * 0.9;
    const segLen = (length - startRadius) / segs;
    x += Math.cos(a) * segLen;
    y += Math.sin(a) * segLen;
    ctx.lineTo(x, y);
  }
}

function paintHitMark(ctx: CanvasRenderingContext2D, mark: WallHitMarkView, cellPx: number): void {
  if (mark.alpha <= 0.01) return;
  const palette = WALL_ART_MODELS[mark.key];
  const rng = wallFxRng(mark.seed);
  const r = Math.max(4, mark.radius * cellPx);
  ctx.save();
  ctx.translate(mark.x * cellPx, mark.y * cellPx);
  ctx.rotate(mark.rot);
  ctx.globalAlpha = mark.alpha;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  switch (mark.kind) {
    case 'splinter': {
      // 木板被打裂：一道深色劈口 + 木刺翻起
      ctx.fillStyle = rgba(palette.seamColor, 0.72);
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.95, r * 0.34, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = rgba(palette.highlightColor, 0.85);
      ctx.lineWidth = Math.max(0.9, r * 0.11);
      for (let i = 0; i < 3; i += 1) {
        const off = (i - 1) * r * 0.26;
        const len = r * (0.72 + rng() * 0.4);
        ctx.beginPath();
        ctx.moveTo(-len * 0.5, off);
        ctx.lineTo(len * 0.58, off + (rng() - 0.5) * r * 0.24);
        ctx.stroke();
      }
      ctx.strokeStyle = rgba(palette.accentColor, 0.75);
      ctx.lineWidth = Math.max(0.8, r * 0.08);
      ctx.beginPath();
      ctx.moveTo(-r * 0.2, -r * 0.36);
      ctx.lineTo(r * 0.08, r * 0.38);
      ctx.stroke();
      break;
    }
    case 'frost': {
      // 冰面霜裂：半透明泛白 + 六向星裂
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
      g.addColorStop(0, rgba('#ffffff', 0.6));
      g.addColorStop(0.6, rgba(palette.accentColor, 0.34));
      g.addColorStop(1, rgba(palette.baseColor, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = rgba('#ffffff', 0.92);
      ctx.lineWidth = Math.max(0.9, r * 0.085);
      for (let i = 0; i < 6; i += 1) {
        const ang = (i / 6) * TAU + (rng() - 0.5) * 0.3;
        const len = r * (0.78 + rng() * 0.34);
        ctx.beginPath();
        ctx.moveTo(Math.cos(ang) * r * 0.1, Math.sin(ang) * r * 0.1);
        ctx.lineTo(Math.cos(ang) * len, Math.sin(ang) * len);
        ctx.stroke();
        if (i % 2 === 0) {
          const bx = Math.cos(ang) * len * 0.58;
          const by = Math.sin(ang) * len * 0.58;
          const ba = ang + (rng() < 0.5 ? 0.7 : -0.7);
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.lineTo(bx + Math.cos(ba) * r * 0.28, by + Math.sin(ba) * r * 0.28);
          ctx.stroke();
        }
      }
      ctx.fillStyle = rgba(palette.highlightColor, 0.9);
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(1.2, r * 0.14), 0, TAU);
      ctx.fill();
      break;
    }
    case 'sand': {
      // 沙袋被击穿：漏沙渍 + 散落沙粒
      ctx.fillStyle = rgba(palette.baseColor, 0.48);
      ctx.beginPath();
      ctx.arc(-r * 0.16, r * 0.06, r * 0.56, 0, TAU);
      ctx.arc(r * 0.26, r * 0.2, r * 0.4, 0, TAU);
      ctx.fill();
      ctx.fillStyle = rgba(palette.seamColor, 0.45);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.24, 0, TAU);
      ctx.fill();
      for (let i = 0; i < 8; i += 1) {
        const a = rng() * TAU;
        const rad = r * (0.25 + rng() * 0.85);
        ctx.fillStyle = rgba(rng() < 0.5 ? palette.highlightColor : palette.accentColor, 0.75);
        ctx.beginPath();
        ctx.arc(Math.cos(a) * rad, Math.sin(a) * rad, Math.max(0.9, r * (0.07 + rng() * 0.06)), 0, TAU);
        ctx.fill();
      }
      break;
    }
    case 'crater': {
      // 砖墙凹坑：暗色崩口 + 放射裂纹 + 浅色粉尘圈
      ctx.fillStyle = rgba(palette.seamColor, 0.72);
      tracePolygon(ctx, [
        [r * 0.42, 0],
        [r * 0.12, -r * 0.36],
        [-r * 0.34, -r * 0.24],
        [-r * 0.36, r * 0.2],
        [-r * 0.04, r * 0.38],
      ]);
      ctx.fill();
      ctx.strokeStyle = rgba(palette.seamColor, 0.82);
      ctx.lineWidth = Math.max(0.9, r * 0.08);
      for (let i = 0; i < 4; i += 1) {
        ctx.beginPath();
        traceCrack(ctx, rng, (i / 4) * TAU + rng() * 0.5, r * (0.95 + rng() * 0.3), r * 0.2);
        ctx.stroke();
      }
      ctx.strokeStyle = rgba(palette.highlightColor, 0.5);
      ctx.lineWidth = Math.max(0.8, r * 0.09);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.66, Math.PI * 0.15, Math.PI * 0.85);
      ctx.stroke();
      ctx.fillStyle = rgba(palette.highlightColor, 0.7);
      ctx.beginPath();
      ctx.arc(r * 0.42, r * 0.36, Math.max(1, r * 0.1), 0, TAU);
      ctx.fill();
      break;
    }
    case 'scorch': {
      // 钢墙熔痕：焦黑圈 + 炽亮弹坑 + 划擦火星痕
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
      g.addColorStop(0, rgba('#0b1220', 0.66));
      g.addColorStop(0.62, rgba('#0b1220', 0.45));
      g.addColorStop(1, rgba('#0b1220', 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = rgba(palette.accentColor, 0.85);
      ctx.lineWidth = Math.max(1, r * 0.11);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.34, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = rgba('#fff8dc', 0.94);
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(1.4, r * 0.17), 0, TAU);
      ctx.fill();
      ctx.strokeStyle = rgba('#fff8dc', 0.8);
      ctx.lineWidth = Math.max(0.9, r * 0.08);
      for (let i = 0; i < 2; i += 1) {
        const a = Math.PI * (0.15 + i * 0.55) + (rng() - 0.5) * 0.3;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r * 0.16, Math.sin(a) * r * 0.16);
        ctx.lineTo(Math.cos(a) * r * (0.72 + rng() * 0.3), Math.sin(a) * r * (0.72 + rng() * 0.3));
        ctx.stroke();
      }
      break;
    }
    case 'fracture': {
      // 岩石崩裂：多向深裂 + 浅色碎屑
      ctx.fillStyle = rgba(DARK_INK, 0.34);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.4, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = rgba(palette.seamColor, 0.9);
      ctx.lineWidth = Math.max(1, r * 0.085);
      for (let i = 0; i < 5; i += 1) {
        ctx.beginPath();
        traceCrack(ctx, rng, (i / 5) * TAU + rng() * 0.55, r * (0.95 + rng() * 0.35), r * 0.1);
        ctx.stroke();
      }
      ctx.fillStyle = rgba(palette.highlightColor, 0.75);
      for (let i = 0; i < 4; i += 1) {
        const a = rng() * TAU;
        const rad = r * (0.35 + rng() * 0.55);
        ctx.beginPath();
        ctx.arc(Math.cos(a) * rad, Math.sin(a) * rad, Math.max(1, r * 0.08), 0, TAU);
        ctx.fill();
      }
      break;
    }
    case 'shatter': {
      // 承重墙碎爆坑：混凝土崩口 + 放射裂 + 外露钢筋
      ctx.fillStyle = rgba(palette.seamColor, 0.74);
      tracePolygon(ctx, [
        [r * 0.46, -r * 0.06],
        [r * 0.14, -r * 0.42],
        [-r * 0.36, -r * 0.26],
        [-r * 0.42, r * 0.22],
        [-r * 0.06, r * 0.42],
        [r * 0.36, r * 0.26],
      ]);
      ctx.fill();
      ctx.strokeStyle = rgba(palette.seamColor, 0.86);
      ctx.lineWidth = Math.max(0.9, r * 0.08);
      for (let i = 0; i < 4; i += 1) {
        ctx.beginPath();
        traceCrack(ctx, rng, (i / 4) * TAU + 0.4 + rng() * 0.4, r * (0.95 + rng() * 0.3), r * 0.24);
        ctx.stroke();
      }
      ctx.strokeStyle = rgba('#1e293b', 0.9);
      ctx.lineWidth = Math.max(1.2, r * 0.09);
      ctx.beginPath();
      ctx.moveTo(-r * 0.42, -r * 0.12);
      ctx.lineTo(r * 0.44, r * 0.1);
      ctx.moveTo(-r * 0.1, -r * 0.42);
      ctx.lineTo(r * 0.16, r * 0.46);
      ctx.stroke();
      ctx.strokeStyle = rgba(palette.highlightColor, 0.65);
      ctx.lineWidth = Math.max(0.8, r * 0.05);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.72, Math.PI * 0.1, Math.PI * 0.45);
      ctx.stroke();
      break;
    }
    default:
      break;
  }
  ctx.restore();
}

/** 地面层：残骸贴花 + 墙面受击弹痕（在坦克 / 基地 / 弹体之下绘制） */
export function paintWallFxGround(ctx: CanvasRenderingContext2D, snapshot: WallFxSnapshot, cellPx: number): void {
  if (snapshot.rubbles.length === 0 && snapshot.hitMarks.length === 0) return;
  ctx.save();
  for (const rubble of snapshot.rubbles) paintRubble(ctx, rubble, cellPx);
  for (const mark of snapshot.hitMarks) paintHitMark(ctx, mark, cellPx);
  ctx.restore();
}
