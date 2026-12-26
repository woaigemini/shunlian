/**
 * 小地图程序化美术贴图层（Canvas 2D）
 *
 * 与 minimapArtModel 的规格一一对应，提供运行时绘制 API 与烘焙渲染 API：
 * - 车体 / 基地 / 回波环 / 准星 / 边框角标 / 网格平铺块：可旋转、带辉光与精密沙盘倒角；
 * - 扫描扇面：512 × 512 贴图（+X 为扫描线，余晖在逆时针一侧），运行时按扫描角旋转贴到玩家位置；
 * - 雷达风格地图层：地形（致命地形斜纹警示）与墙体（深缝包边 + 亮芯 + 内高光）；
 * - 基地耐久条 / 边框刻度 / 运行时贴图集 createMinimapArtTextures。
 *
 * 视觉语言：深海军蓝底 + 青色扫描光 + 天蓝 / 玫红阵营识别色；实色填充 + 内侧倒角高光 + 深接缝外框，
 * 只有辉光、扫描余晖与回波使用柔和径向 / 线性透明渐变。
 */

import type { MapWall, TerrainShape } from '../mapModel';
import { T_LAVA, TERRAIN_BY_ID } from '../mapTerrain';
import { traceClosedTerrainPath, traceRibbonPath } from '../mapRenderer';
import {
  MINIMAP_ART_GEOMETRY,
  MINIMAP_ART_MASTER,
  MINIMAP_ART_PALETTE,
  MINIMAP_ART_TEXTURE_SIZE,
  MINIMAP_SWEEP_ART,
  type MinimapSpriteKey,
} from './minimapArtModel';

const TAU = Math.PI * 2;
const P = MINIMAP_ART_PALETTE;
const G = MINIMAP_ART_GEOMETRY;

/* ───────────────────────── 基础工具 ───────────────────────── */

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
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

/** hex 颜色 → rgba() 字符串（供贴图与预览页共用） */
export function rgbaColor(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.min(1, Math.max(0, alpha))})`;
}

function rgba(hex: string, alpha: number): string {
  return rgbaColor(hex, alpha);
}

/** 两色线性插值（hex → hex） */
export function mixHex(from: string, to: string, t: number): string {
  const [r1, g1, b1] = parseHex(from);
  const [r2, g2, b2] = parseHex(to);
  const k = Math.min(1, Math.max(0, t));
  const mix = (a: number, b: number): number => Math.round(a + (b - a) * k);
  const value = (mix(r1, r2) << 16) | (mix(g1, g2) << 8) | mix(b1, b2);
  return `#${value.toString(16).padStart(6, '0').toUpperCase()}`;
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/* ───────────────────────── 绘制选项 ───────────────────────── */

export interface MinimapPaintOptions {
  centerX?: number;
  centerY?: number;
  /** 1 = 128 母版像素 */
  scale?: number;
  rotation?: number;
  /** 回波亮度 0–1（影响外发光与主体透明度），默认 1 */
  glow?: number;
  /** 整体透明度 0–1，默认 1 */
  alpha?: number;
}

interface ResolvedPaint {
  cx: number;
  cy: number;
  scale: number;
  rotation: number;
  glow: number;
  alpha: number;
}

function resolvePaint(options: MinimapPaintOptions): ResolvedPaint {
  return {
    cx: options.centerX ?? MINIMAP_ART_MASTER / 2,
    cy: options.centerY ?? MINIMAP_ART_MASTER / 2,
    scale: options.scale ?? 1,
    rotation: options.rotation ?? 0,
    glow: clamp01(options.glow ?? 1),
    alpha: clamp01(options.alpha ?? 1),
  };
}

/* ───────────────────────── 精灵绘制（母版 128 坐标系） ───────────────────────── */

/** 我方车体标记：天蓝切角箭头（尖端朝 +X）+ 回转轴环 + 外发光 */
export function paintMinimapPlayer(ctx: CanvasRenderingContext2D, options: MinimapPaintOptions = {}): void {
  const { cx, cy, scale, rotation, glow, alpha } = resolvePaint(options);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.rotate(rotation);
  ctx.globalAlpha *= alpha;

  // 外发光
  const halo = ctx.createRadialGradient(0, 0, 4, 0, 0, 54);
  halo.addColorStop(0, rgba(P.player, 0.34 * glow));
  halo.addColorStop(0.5, rgba(P.player, 0.16 * glow));
  halo.addColorStop(1, rgba(P.player, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, 54, 0, TAU);
  ctx.fill();

  const body = (): void => {
    ctx.beginPath();
    ctx.moveTo(44, 0);
    ctx.lineTo(-30, 31);
    ctx.lineTo(-16, 0);
    ctx.lineTo(-30, -31);
    ctx.closePath();
  };

  // 深接缝包边
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 9;
  body();
  ctx.stroke();
  ctx.restore();

  // 主体渐变：尖端亮、尾端沉
  const fill = ctx.createLinearGradient(44, 0, -30, 0);
  fill.addColorStop(0, P.playerLight);
  fill.addColorStop(0.38, P.player);
  fill.addColorStop(1, P.playerDeep);
  body();
  ctx.fillStyle = fill;
  ctx.fill();

  // 内侧倒角高光
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = rgba(P.highlight, 0.72);
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(34, 0);
  ctx.lineTo(-21, 21.5);
  ctx.lineTo(-13, 0);
  ctx.lineTo(-21, -21.5);
  ctx.stroke();
  ctx.restore();

  // 中央回转轴环
  ctx.beginPath();
  ctx.arc(-2, 0, 9.5, 0, TAU);
  ctx.fillStyle = P.structure;
  ctx.fill();
  ctx.strokeStyle = rgba(P.playerLight, 0.95);
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(-2, 0, 3.2, 0, TAU);
  ctx.fillStyle = P.highlight;
  ctx.fill();

  ctx.restore();
}

/** 敌方车体标记：玫红裂菱（尖端朝 +X，中央留裂缝）+ 核心轴点 + 外发光 */
export function paintMinimapEnemy(ctx: CanvasRenderingContext2D, options: MinimapPaintOptions = {}): void {
  const { cx, cy, scale, rotation, glow, alpha } = resolvePaint(options);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.rotate(rotation);
  ctx.globalAlpha *= alpha;

  // 外发光
  const halo = ctx.createRadialGradient(0, 0, 4, 0, 0, 54);
  halo.addColorStop(0, rgba(P.enemy, 0.34 * glow));
  halo.addColorStop(0.5, rgba(P.enemy, 0.16 * glow));
  halo.addColorStop(1, rgba(P.enemy, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, 54, 0, TAU);
  ctx.fill();

  // 深色菱形底（填充裂缝）
  const diamond = (): void => {
    ctx.beginPath();
    ctx.moveTo(40, 0);
    ctx.lineTo(2, -29);
    ctx.lineTo(-34, 0);
    ctx.lineTo(2, 29);
    ctx.closePath();
  };
  diamond();
  ctx.fillStyle = P.seam;
  ctx.fill();

  const upper = (): void => {
    ctx.beginPath();
    ctx.moveTo(40, 0);
    ctx.lineTo(2, -29);
    ctx.lineTo(-34, 0);
    ctx.lineTo(2, -5.5);
    ctx.closePath();
  };
  const lower = (): void => {
    ctx.beginPath();
    ctx.moveTo(40, 0);
    ctx.lineTo(2, 29);
    ctx.lineTo(-34, 0);
    ctx.lineTo(2, 5.5);
    ctx.closePath();
  };
  const fill = ctx.createLinearGradient(40, 0, -34, 0);
  fill.addColorStop(0, P.enemyLight);
  fill.addColorStop(0.4, P.enemy);
  fill.addColorStop(1, P.enemyDeep);

  for (const half of [upper, lower]) {
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = P.seam;
    ctx.lineWidth = 2.4;
    half();
    ctx.stroke();
    ctx.restore();
    half();
    ctx.fillStyle = fill;
    ctx.fill();
  }

  // 裂菱内侧倒角高光
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = rgba(P.highlight, 0.62);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(29, -2.6);
  ctx.lineTo(3, -20.5);
  ctx.moveTo(29, 2.6);
  ctx.lineTo(3, 20.5);
  ctx.stroke();
  ctx.restore();

  // 核心轴点
  ctx.beginPath();
  ctx.arc(2, 0, 8, 0, TAU);
  ctx.fillStyle = P.structure;
  ctx.fill();
  ctx.strokeStyle = rgba(P.enemyLight, 0.95);
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(2, 0, 2.8, 0, TAU);
  ctx.fillStyle = P.highlight;
  ctx.fill();

  ctx.restore();
}

/** 基地标记：圆角方形信标座 + 四角锚固钉 + 阵营徽记（我方双箭头 / 敌方裂菱）+ 外发光 */
export function paintMinimapBase(
  ctx: CanvasRenderingContext2D,
  side: 'player' | 'enemy',
  options: MinimapPaintOptions = {},
): void {
  const { cx, cy, scale, rotation, glow, alpha } = resolvePaint(options);
  const accent = side === 'player' ? P.player : P.enemy;
  const light = side === 'player' ? P.playerLight : P.enemyLight;
  const deep = side === 'player' ? P.playerDeep : P.enemyDeep;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.rotate(rotation);
  ctx.globalAlpha *= alpha;

  // 外发光
  const halo = ctx.createRadialGradient(0, 0, 12, 0, 0, 62);
  halo.addColorStop(0, rgba(accent, 0.32 * glow));
  halo.addColorStop(0.55, rgba(accent, 0.14 * glow));
  halo.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, 62, 0, TAU);
  ctx.fill();

  // 信标底座
  roundRectPath(ctx, -36, -36, 72, 72, 15);
  ctx.fillStyle = P.structure;
  ctx.fill();
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 5;
  ctx.stroke();

  // 阵营色外圈
  roundRectPath(ctx, -32, -32, 64, 64, 12);
  ctx.strokeStyle = rgba(accent, 0.92);
  ctx.lineWidth = 2.4;
  ctx.stroke();

  // 内侧倒角
  roundRectPath(ctx, -27, -27, 54, 54, 9);
  ctx.strokeStyle = rgba(P.mechanicalHi, 0.9);
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // 四角锚固钉
  const studs: readonly (readonly [number, number])[] = [
    [-26, -26],
    [26, -26],
    [26, 26],
    [-26, 26],
  ];
  for (const [sx, sy] of studs) {
    roundRectPath(ctx, sx - 3.5, sy - 3.5, 7, 7, 2);
    ctx.fillStyle = P.mechanicalHi;
    ctx.fill();
    ctx.strokeStyle = rgba(P.seam, 0.92);
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  const fill = ctx.createLinearGradient(24, 0, -24, 0);
  fill.addColorStop(0, light);
  fill.addColorStop(0.48, accent);
  fill.addColorStop(1, deep);

  if (side === 'player') {
    // 双箭头徽记（朝 +X）
    const chevron = (tipX: number): void => {
      ctx.beginPath();
      ctx.moveTo(tipX, 0);
      ctx.lineTo(tipX - 18, 16);
      ctx.lineTo(tipX - 26, 16);
      ctx.lineTo(tipX - 9, 0);
      ctx.lineTo(tipX - 26, -16);
      ctx.lineTo(tipX - 18, -16);
      ctx.closePath();
    };
    for (const tip of [24, 6]) {
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.strokeStyle = P.seam;
      ctx.lineWidth = 4.6;
      chevron(tip);
      ctx.stroke();
      ctx.restore();
      chevron(tip);
      ctx.fillStyle = fill;
      ctx.fill();
    }
    ctx.strokeStyle = rgba(P.highlight, 0.58);
    ctx.lineWidth = 1.3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(20, -2);
    ctx.lineTo(9, -12);
    ctx.moveTo(2, -2);
    ctx.lineTo(-9, -12);
    ctx.stroke();
  } else {
    // 裂菱徽记（中缝断裂）
    const diamond = (): void => {
      ctx.beginPath();
      ctx.moveTo(24, 0);
      ctx.lineTo(0, -18);
      ctx.lineTo(-24, 0);
      ctx.lineTo(0, 18);
      ctx.closePath();
    };
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = P.seam;
    ctx.lineWidth = 4.6;
    diamond();
    ctx.stroke();
    ctx.restore();
    diamond();
    ctx.fillStyle = fill;
    ctx.fill();

    ctx.strokeStyle = P.seam;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(18, 0);
    ctx.lineTo(3, 0);
    ctx.moveTo(-4, 0);
    ctx.lineTo(-18, 0);
    ctx.stroke();

    ctx.strokeStyle = rgba(P.highlight, 0.58);
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(18, -3);
    ctx.lineTo(3, -12.5);
    ctx.stroke();
  }

  ctx.restore();
}

/** 回波扩散环：双环 + 8 向刻度 + 外发光 */
export function paintMinimapPing(
  ctx: CanvasRenderingContext2D,
  side: 'player' | 'enemy',
  options: MinimapPaintOptions = {},
): void {
  const { cx, cy, scale, rotation, glow, alpha } = resolvePaint(options);
  const accent = side === 'player' ? P.player : P.enemy;
  const light = side === 'player' ? P.playerLight : P.enemyLight;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.rotate(rotation);
  ctx.globalAlpha *= alpha;

  // 外发光环（多层细描模拟柔光）
  const layers: readonly (readonly [number, number])[] = [
    [20, 0.06],
    [13, 0.12],
    [7, 0.22],
  ];
  for (const [w, a] of layers) {
    ctx.beginPath();
    ctx.arc(0, 0, G.pingRadius, 0, TAU);
    ctx.strokeStyle = rgba(accent, a * (0.55 + 0.45 * glow));
    ctx.lineWidth = w;
    ctx.stroke();
  }

  // 主环 + 亮边
  ctx.beginPath();
  ctx.arc(0, 0, G.pingRadius, 0, TAU);
  ctx.strokeStyle = rgba(accent, 0.9);
  ctx.lineWidth = 3.6;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, G.pingRadius, 0, TAU);
  ctx.strokeStyle = rgba(light, 0.95);
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // 内环 8 段弧
  for (let i = 0; i < 8; i += 1) {
    const a0 = (i / 8) * TAU + 0.12;
    const a1 = ((i + 1) / 8) * TAU - 0.12;
    ctx.beginPath();
    ctx.arc(0, 0, G.pingInnerRadius, a0, a1);
    ctx.strokeStyle = rgba(accent, 0.75);
    ctx.lineWidth = 2.2;
    ctx.stroke();
  }

  // 8 向刻度
  ctx.strokeStyle = rgba(light, 0.85);
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * TAU;
    const len = i % 2 === 0 ? 8 : 5;
    ctx.moveTo(Math.cos(a) * (G.pingRadius - len), Math.sin(a) * (G.pingRadius - len));
    ctx.lineTo(Math.cos(a) * (G.pingRadius + len), Math.sin(a) * (G.pingRadius + len));
  }
  ctx.stroke();

  ctx.restore();
}

/** 雷达原点准星：虚线刻度环 + 四向准星 + 中心轴点 */
export function paintMinimapReticle(ctx: CanvasRenderingContext2D, options: MinimapPaintOptions = {}): void {
  const { cx, cy, scale, rotation, alpha } = resolvePaint(options);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.rotate(rotation);
  ctx.globalAlpha *= alpha;

  // 外环 4 段弧（四向留缺口）
  ctx.strokeStyle = rgba(P.sweep, 0.55);
  ctx.lineWidth = 2;
  for (let i = 0; i < 4; i += 1) {
    const a0 = (i / 4) * TAU + 0.34;
    const a1 = ((i + 1) / 4) * TAU - 0.34;
    ctx.beginPath();
    ctx.arc(0, 0, G.reticleRadius, a0, a1);
    ctx.stroke();
  }

  // 内环
  ctx.strokeStyle = rgba(P.sweep, 0.32);
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(0, 0, G.reticleRadius * 0.62, 0, TAU);
  ctx.stroke();

  // 四向准星刻度
  ctx.strokeStyle = rgba(P.sweepLight, 0.82);
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < 4; i += 1) {
    const a = (i / 4) * TAU;
    ctx.moveTo(Math.cos(a) * (G.reticleRadius - 10), Math.sin(a) * (G.reticleRadius - 10));
    ctx.lineTo(Math.cos(a) * (G.reticleRadius + 6), Math.sin(a) * (G.reticleRadius + 6));
  }
  ctx.stroke();

  // 中心轴点
  ctx.beginPath();
  ctx.arc(0, 0, 3, 0, TAU);
  ctx.fillStyle = rgba(P.sweepLight, 0.9);
  ctx.fill();

  ctx.restore();
}

/** 边框角标：左上角 L 形角标（运行时按四角旋转贴图；锚点在左上角 (0,0)） */
export function paintMinimapFrameCorner(ctx: CanvasRenderingContext2D, options: MinimapPaintOptions = {}): void {
  const cx = options.centerX ?? 0;
  const cy = options.centerY ?? 0;
  const scale = options.scale ?? 1;
  const alpha = clamp01(options.alpha ?? 1);
  const reach = G.frameCornerReach;
  const w = G.frameCornerWidth;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.globalAlpha *= alpha;

  // 深缝包边
  ctx.save();
  ctx.lineJoin = 'miter';
  ctx.lineCap = 'butt';
  ctx.strokeStyle = rgba(P.seam, 0.95);
  ctx.lineWidth = w + 7;
  ctx.beginPath();
  ctx.moveTo(4, reach);
  ctx.lineTo(4, 4);
  ctx.lineTo(reach, 4);
  ctx.stroke();
  ctx.restore();

  // 主色 L 线
  ctx.save();
  ctx.lineJoin = 'miter';
  ctx.lineCap = 'butt';
  ctx.strokeStyle = P.sweep;
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.moveTo(4, reach - 4);
  ctx.lineTo(4, 4);
  ctx.lineTo(reach - 4, 4);
  ctx.stroke();
  ctx.restore();

  // 亮芯
  ctx.strokeStyle = rgba(P.sweepLight, 0.9);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(4, reach - 14);
  ctx.lineTo(4, 4);
  ctx.lineTo(reach - 14, 4);
  ctx.stroke();

  // 角块与端头
  ctx.fillStyle = P.sweepLight;
  ctx.fillRect(0, 0, 12, 12);
  ctx.fillStyle = P.sweep;
  ctx.fillRect(reach - 4, 0, 12, 7);
  ctx.fillRect(0, reach - 4, 7, 12);

  // 内侧斜角刻度
  ctx.strokeStyle = rgba(P.sweep, 0.7);
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(22, 16);
  ctx.lineTo(16, 22);
  ctx.stroke();

  ctx.restore();
}

/** 网格平铺块：左 / 上边线 + 交点节点 + 边中点细刻度（128 × 128 可四边无缝平铺） */
export function paintMinimapGridTile(ctx: CanvasRenderingContext2D, pixelSize: number = G.gridTile): void {
  const s = pixelSize / G.gridTile;
  const tile = G.gridTile;
  const line = G.gridLineWidth;
  const node = G.gridNodeSize;

  ctx.save();
  ctx.scale(s, s);

  // 左 / 上边线
  ctx.fillStyle = rgba(P.gridLine, 0.24);
  ctx.fillRect(0, 0, line, tile);
  ctx.fillRect(0, 0, tile, line);

  // 交点节点（十字锚点）
  ctx.fillStyle = rgba(P.gridMajor, 0.52);
  ctx.fillRect(0, 0, node, node);
  ctx.fillStyle = rgba(P.void, 0.85);
  ctx.fillRect(node * 0.28, node * 0.28, node * 0.44, node * 0.44);
  ctx.fillStyle = rgba(P.sweepLight, 0.68);
  ctx.fillRect(node * 0.4, node * 0.4, node * 0.2, node * 0.2);

  // 边中点细刻度
  ctx.fillStyle = rgba(P.gridLine, 0.2);
  ctx.fillRect(tile / 2 - 2, 0, 4, 10);
  ctx.fillRect(0, tile / 2 - 2, 10, 4);

  ctx.restore();
}

/* ───────────────────────── 扫描扇面（512 坐标系） ───────────────────────── */

export interface MinimapSweepPaintOptions {
  centerX?: number;
  centerY?: number;
  scale?: number;
  trailSpan?: number;
  radius?: number;
}

/** 雷达扫描扇面：+X 为前沿扫描线，余晖在逆时针一侧（-trailSpan..0） */
export function paintMinimapSweep(ctx: CanvasRenderingContext2D, options: MinimapSweepPaintOptions = {}): void {
  const cx = options.centerX ?? MINIMAP_SWEEP_ART.center.x;
  const cy = options.centerY ?? MINIMAP_SWEEP_ART.center.y;
  const scale = options.scale ?? 1;
  const radius = options.radius ?? MINIMAP_SWEEP_ART.effectiveRadius;
  const span = options.trailSpan ?? MINIMAP_SWEEP_ART.trailSpan;
  const slices = MINIMAP_SWEEP_ART.slices;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);

  // 1. 余晖扇面：靠近扫描线最亮，向逆时针方向渐隐；径向由内向外衰减
  for (let i = 0; i < slices; i += 1) {
    const t0 = i / slices;
    const t1 = (i + 1) / slices;
    const a0 = -span * t1;
    const a1 = -span * t0;
    const alpha = 0.42 * Math.pow(1 - t0, 1.8) + 0.025;
    const grad = ctx.createRadialGradient(0, 0, 6, 0, 0, radius);
    grad.addColorStop(0, rgba(P.sweepLight, Math.min(1, alpha * 0.95)));
    grad.addColorStop(0.42, rgba(P.sweep, alpha));
    grad.addColorStop(0.86, rgba(P.sweep, alpha * 0.55));
    grad.addColorStop(1, rgba(P.sweep, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, radius, a0, a1);
    ctx.closePath();
    ctx.fill();
  }

  // 2. 前沿柔光带 + 主扫描线 + 亮芯
  const beamGrad = ctx.createLinearGradient(0, 0, radius, 0);
  beamGrad.addColorStop(0, rgba(P.sweep, 0.08));
  beamGrad.addColorStop(0.22, rgba(P.sweep, 0.5));
  beamGrad.addColorStop(0.78, rgba(P.sweepLight, 0.95));
  beamGrad.addColorStop(1, rgba(P.sweepLight, 0));

  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = rgba(P.sweep, 0.22);
  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.moveTo(6, 0);
  ctx.lineTo(radius - 2, 0);
  ctx.stroke();

  ctx.strokeStyle = beamGrad;
  ctx.lineWidth = MINIMAP_SWEEP_ART.beamWidth;
  ctx.beginPath();
  ctx.moveTo(6, 0);
  ctx.lineTo(radius, 0);
  ctx.stroke();

  ctx.strokeStyle = rgba('#FFFFFF', 0.88);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(10, 0);
  ctx.lineTo(radius * 0.93, 0);
  ctx.stroke();
  ctx.restore();

  // 3. 扫描线前端光点
  const tipX = radius - 9;
  const tip = ctx.createRadialGradient(tipX, 0, 0, tipX, 0, 16);
  tip.addColorStop(0, rgba('#FFFFFF', 0.96));
  tip.addColorStop(0.32, rgba(P.sweepLight, 0.78));
  tip.addColorStop(1, rgba(P.sweep, 0));
  ctx.fillStyle = tip;
  ctx.beginPath();
  ctx.arc(tipX, 0, 16, 0, TAU);
  ctx.fill();

  // 4. 沿扫描线的三枚垂直刻度
  ctx.strokeStyle = rgba(P.sweepLight, 0.72);
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (const f of [0.36, 0.62, 0.84]) {
    const x = radius * f;
    ctx.moveTo(x, -5);
    ctx.lineTo(x, 5);
  }
  ctx.stroke();

  // 5. 外缘细弧（余晖扫过的边界提示）
  ctx.strokeStyle = rgba(P.sweep, 0.16);
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(0, 0, radius - 1, -span, 0);
  ctx.stroke();

  ctx.restore();
}

/* ───────────────────────── 雷达风格地图层（世界坐标，格） ───────────────────────── */

function terrainBounds(shape: TerrainShape): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number): void => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  switch (shape.kind) {
    case 'ellipse': {
      const r = Math.max(shape.rx, shape.ry);
      add(shape.cx - r, shape.cy - r);
      add(shape.cx + r, shape.cy + r);
      break;
    }
    case 'rect': {
      const r = Math.hypot(shape.w, shape.h) / 2;
      const cx = shape.x + shape.w / 2;
      const cy = shape.y + shape.h / 2;
      add(cx - r, cy - r);
      add(cx + r, cy + r);
      break;
    }
    case 'ring': {
      const r = Math.max(shape.rxOuter, shape.ryOuter);
      add(shape.cx - r, shape.cy - r);
      add(shape.cx + r, shape.cy + r);
      break;
    }
    case 'blob':
      for (const p of shape.points) add(p.x, p.y);
      break;
    case 'path': {
      const pad = shape.width / 2;
      for (const p of shape.points) add(p.x, p.y);
      if (Number.isFinite(minX)) {
        minX -= pad;
        maxX += pad;
        minY -= pad;
        maxY += pad;
      }
      break;
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

/** 雷达风格地形：致命地形（河流 / 岩浆）叠加斜纹警示，普通地形低对比底纹 + 细轮廓，道路画中线虚线 */
export function paintMinimapTerrain(ctx: CanvasRenderingContext2D, shape: TerrainShape): void {
  if (shape.kind === 'path') {
    if (shape.points.length < 2) return;
    ctx.save();
    ctx.lineCap = 'round';
    traceRibbonPath(ctx, shape.points);
    ctx.lineWidth = Math.max(0.5, shape.width);
    ctx.strokeStyle = rgba(P.terrain, 0.15);
    ctx.stroke();
    traceRibbonPath(ctx, shape.points);
    ctx.setLineDash([1.1, 1.3]);
    ctx.lineWidth = Math.max(0.14, shape.width * 0.07);
    ctx.strokeStyle = rgba(P.neutralLight, 0.4);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const spec = TERRAIN_BY_ID[shape.terrainId];
  const lethal = !!spec?.lethalToTank;
  const lava = shape.terrainId === T_LAVA;
  const color = lethal ? (lava ? P.lava : P.river) : P.terrain;

  ctx.save();
  traceClosedTerrainPath(ctx, shape);
  if (lethal) {
    ctx.fillStyle = rgba(color, 0.2);
    ctx.fill();

    // 斜纹警示（裁剪在地形内）
    const bounds = terrainBounds(shape);
    if (bounds) {
      ctx.save();
      traceClosedTerrainPath(ctx, shape);
      ctx.clip();
      ctx.strokeStyle = rgba(color, 0.46);
      ctx.lineWidth = 0.46;
      ctx.beginPath();
      for (let d = bounds.minX - bounds.maxY; d <= bounds.maxX - bounds.minY; d += 2.6) {
        ctx.moveTo(d + bounds.minY, bounds.minY);
        ctx.lineTo(d + bounds.maxY, bounds.maxY);
      }
      ctx.stroke();
      // 外缘亮线
      traceClosedTerrainPath(ctx, shape);
      ctx.strokeStyle = rgba(color, 0.85);
      ctx.lineWidth = 0.42;
      ctx.stroke();
      ctx.restore();
    }
  } else {
    ctx.fillStyle = rgba(P.terrain, 0.07);
    ctx.fill();
    traceClosedTerrainPath(ctx, shape);
    ctx.strokeStyle = rgba(P.terrain, 0.2);
    ctx.lineWidth = 0.24;
    ctx.stroke();
  }
  ctx.restore();
}

/** 雷达风格墙体：深缝包边 + 阵营 / 中性主色 + 亮芯高光 */
export function paintMinimapWall(ctx: CanvasRenderingContext2D, wall: MapWall): void {
  const owner = wall.ownerSide;
  const base = owner === 'player' ? P.wallPlayer : owner === 'enemy' ? P.wallEnemy : P.wallNeutral;
  // 中性墙用较暗的板岩高光，避免抢过阵营基地城墙的识别色
  const light = owner === 'player' ? P.playerLight : owner === 'enemy' ? P.enemyLight : P.terrain;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (wall.shape === 'capsule') {
    const thickness = Math.max(0.5, wall.thickness);
    // 深缝包边
    ctx.beginPath();
    ctx.moveTo(wall.x1, wall.y1);
    ctx.lineTo(wall.x2, wall.y2);
    ctx.strokeStyle = rgba(P.seam, 0.9);
    ctx.lineWidth = thickness + 0.7;
    ctx.stroke();
    // 主色
    ctx.beginPath();
    ctx.moveTo(wall.x1, wall.y1);
    ctx.lineTo(wall.x2, wall.y2);
    ctx.strokeStyle = rgba(base, 0.86);
    ctx.lineWidth = thickness;
    ctx.stroke();
    // 亮芯高光
    ctx.beginPath();
    ctx.moveTo(wall.x1, wall.y1);
    ctx.lineTo(wall.x2, wall.y2);
    ctx.strokeStyle = rgba(light, 0.44);
    ctx.lineWidth = Math.max(0.14, thickness * 0.24);
    ctx.stroke();
  } else if (wall.shape === 'circle') {
    const r = Math.max(0.4, wall.radius);
    ctx.beginPath();
    ctx.arc(wall.x, wall.y, r + 0.34, 0, TAU);
    ctx.fillStyle = rgba(P.seam, 0.9);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(wall.x, wall.y, r, 0, TAU);
    ctx.fillStyle = rgba(base, 0.86);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(wall.x - r * 0.16, wall.y - r * 0.16, r * 0.4, 0, TAU);
    ctx.fillStyle = rgba(light, 0.42);
    ctx.fill();
  } else {
    ctx.save();
    ctx.translate(wall.x + wall.w / 2, wall.y + wall.h / 2);
    ctx.rotate(((wall.rotationDeg ?? 0) * Math.PI) / 180);
    ctx.fillStyle = rgba(P.seam, 0.9);
    ctx.fillRect(-wall.w / 2 - 0.34, -wall.h / 2 - 0.34, wall.w + 0.68, wall.h + 0.68);
    ctx.fillStyle = rgba(base, 0.86);
    ctx.fillRect(-wall.w / 2, -wall.h / 2, wall.w, wall.h);
    ctx.strokeStyle = rgba(light, 0.42);
    ctx.lineWidth = Math.max(0.12, Math.min(wall.w, wall.h) * 0.14);
    ctx.strokeRect(-wall.w / 2 + 0.3, -wall.h / 2 + 0.3, Math.max(0.1, wall.w - 0.6), Math.max(0.1, wall.h - 0.6));
    ctx.restore();
  }
  ctx.restore();
}

/* ───────────────────────── 运行时辅助绘制 ───────────────────────── */

/** 基地耐久条：深槽 + 阵营色填充 + 亮边 + 端头刻度 */
export function paintMinimapBaseHealthBar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  y: number,
  width: number,
  ratio: number,
  side: 'player' | 'enemy',
): void {
  const accent = side === 'player' ? P.player : P.enemy;
  const light = side === 'player' ? P.playerLight : P.enemyLight;
  const h = 3;
  const r = clamp01(ratio);
  ctx.save();
  ctx.fillStyle = rgba(P.seam, 0.95);
  ctx.fillRect(cx - width / 2 - 1.5, y - 1.5, width + 3, h + 3);
  ctx.fillStyle = rgba(P.mechanical, 0.95);
  ctx.fillRect(cx - width / 2, y, width, h);
  if (r > 0) {
    ctx.fillStyle = accent;
    ctx.fillRect(cx - width / 2, y, width * r, h);
    ctx.fillStyle = rgba(light, 0.75);
    ctx.fillRect(cx - width / 2, y, width * r, 1);
  }
  ctx.fillStyle = rgba(P.highlight, 0.55);
  ctx.fillRect(cx - width / 2 - 1.5, y - 1.5, 1.5, h + 3);
  ctx.fillRect(cx + width / 2, y - 1.5, 1.5, h + 3);
  ctx.restore();
}

/** 小地图边框：四角角标（旋转贴图）+ 顶 / 左边刻度 + 内边框 */
export function paintMinimapFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  corner: HTMLCanvasElement,
  cornerSize = 20,
): void {
  const corners: readonly (readonly [number, number, number])[] = [
    [0, 0, 0],
    [width, 0, Math.PI / 2],
    [width, height, Math.PI],
    [0, height, -Math.PI / 2],
  ];
  ctx.save();
  for (const [x, y, rot] of corners) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.globalAlpha = 0.92;
    ctx.drawImage(corner, 0, 0, cornerSize, cornerSize);
    ctx.restore();
  }

  // 顶 / 左边刻度
  ctx.strokeStyle = rgba(P.sweep, 0.4);
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 16, i = 0; x <= width - 16; x += 9, i += 1) {
    const len = i % 4 === 0 ? 6 : 3;
    const px = Math.round(x) + 0.5;
    ctx.moveTo(px, 0.5);
    ctx.lineTo(px, len + 0.5);
  }
  for (let y = 16, i = 0; y <= height - 16; y += 9, i += 1) {
    const len = i % 4 === 0 ? 6 : 3;
    const py = Math.round(y) + 0.5;
    ctx.moveTo(0.5, py);
    ctx.lineTo(len + 0.5, py);
  }
  ctx.stroke();

  // 内边框
  ctx.strokeStyle = rgba(P.sweep, 0.24);
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, width - 1, height - 1);
  ctx.restore();
}

/* ───────────────────────── 画布渲染（浏览器 / 烘焙共用） ───────────────────────── */

/** 渲染单张精灵贴图（透明底 RGBA），返回画布 */
export function renderMinimapSpriteCanvas(
  key: MinimapSpriteKey,
  pixelSize = MINIMAP_ART_TEXTURE_SIZE,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const size = Math.max(1, Math.round(pixelSize));
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  if (key === 'grid') {
    paintMinimapGridTile(ctx, size);
    return canvas;
  }
  const unit = size / MINIMAP_ART_MASTER;
  const base: MinimapPaintOptions =
    key === 'frame-corner'
      ? { centerX: 0, centerY: 0, scale: unit }
      : { centerX: (MINIMAP_ART_MASTER / 2) * unit, centerY: (MINIMAP_ART_MASTER / 2) * unit, scale: unit };
  switch (key) {
    case 'player':
      paintMinimapPlayer(ctx, base);
      break;
    case 'enemy':
      paintMinimapEnemy(ctx, base);
      break;
    case 'base-player':
      paintMinimapBase(ctx, 'player', base);
      break;
    case 'base-enemy':
      paintMinimapBase(ctx, 'enemy', base);
      break;
    case 'ping-player':
      paintMinimapPing(ctx, 'player', base);
      break;
    case 'ping-enemy':
      paintMinimapPing(ctx, 'enemy', base);
      break;
    case 'reticle':
      paintMinimapReticle(ctx, base);
      break;
    case 'frame-corner':
      paintMinimapFrameCorner(ctx, base);
      break;
  }
  return canvas;
}

/** 渲染扫描扇面贴图（透明底 RGBA，默认 512 × 512） */
export function renderMinimapSweepCanvas(pixelSize = MINIMAP_SWEEP_ART.size): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const size = Math.max(1, Math.round(pixelSize));
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const scale = size / MINIMAP_SWEEP_ART.size;
  paintMinimapSweep(ctx, {
    centerX: MINIMAP_SWEEP_ART.center.x * scale,
    centerY: MINIMAP_SWEEP_ART.center.y * scale,
    scale,
  });
  return canvas;
}

/** 渲染网格平铺块（默认 128 × 128，可四边无缝平铺） */
export function renderMinimapGridTileCanvas(pixelSize: number = G.gridTile): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const size = Math.max(1, Math.round(pixelSize));
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  paintMinimapGridTile(ctx, size);
  return canvas;
}

/** 运行时贴图集：小地图渲染器创建一次后每帧直接 drawImage 复用 */
export interface MinimapArtTextures {
  sweep: HTMLCanvasElement;
  grid: HTMLCanvasElement;
  player: HTMLCanvasElement;
  enemy: HTMLCanvasElement;
  basePlayer: HTMLCanvasElement;
  baseEnemy: HTMLCanvasElement;
  pingPlayer: HTMLCanvasElement;
  pingEnemy: HTMLCanvasElement;
  reticle: HTMLCanvasElement;
  frameCorner: HTMLCanvasElement;
}

export function createMinimapArtTextures(): MinimapArtTextures {
  return {
    sweep: renderMinimapSweepCanvas(MINIMAP_SWEEP_ART.size),
    grid: renderMinimapGridTileCanvas(G.gridTile),
    player: renderMinimapSpriteCanvas('player', MINIMAP_ART_MASTER),
    enemy: renderMinimapSpriteCanvas('enemy', MINIMAP_ART_MASTER),
    basePlayer: renderMinimapSpriteCanvas('base-player', MINIMAP_ART_MASTER),
    baseEnemy: renderMinimapSpriteCanvas('base-enemy', MINIMAP_ART_MASTER),
    pingPlayer: renderMinimapSpriteCanvas('ping-player', MINIMAP_ART_MASTER),
    pingEnemy: renderMinimapSpriteCanvas('ping-enemy', MINIMAP_ART_MASTER),
    reticle: renderMinimapSpriteCanvas('reticle', MINIMAP_ART_MASTER),
    frameCorner: renderMinimapSpriteCanvas('frame-corner', MINIMAP_ART_MASTER),
  };
}
