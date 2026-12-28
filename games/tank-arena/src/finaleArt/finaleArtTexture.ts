/**
 * 终局美术程序化贴图层（Canvas 2D）
 *
 * 沿用底盘 / 武器 / 基地的「精密沙盘」视觉语言，提供可直接复用的绘制与渲染 API：
 * - 胜利套件（三层独立叠加）：
 *   · paintVictoryRays / renderVictoryRaysCanvas：1024×1024 放射底光（金 12 主射线 + 天蓝 12 副射线 + 三道刻度环）；
 *   · paintVictoryEmblem / renderVictoryEmblemCanvas：512×512 八角金环奖章（机械月桂 + 双 V 徽记 + 翠绿核心）；
 *   · paintVictoryBanner / renderVictoryBannerCanvas：1024×320 燕尾绶带（VICTORY 金属大字 + 战斗胜利副标）；
 * - 平局套件（与胜利套件同构，注入琥珀 / 钢蓝色调与 DRAW 文案）：
 *   · renderDrawRaysCanvas / renderDrawEmblemCanvas / renderDrawBannerCanvas；
 * - 基地摧毁爆炸：
 *   · paintBaseExplosionFrame / renderBaseExplosionFrameCanvas：8 帧 512×512 翻转书单帧（核心闪爆 → 残火散尽）；
 *   · renderBaseExplosionAtlasCanvas：4×2 图集 2048×1024；
 * - 殉爆焦痕：
 *   · paintBaseExplosionScorch / renderBaseExplosionScorchCanvas：512×512 永久焦痕贴花（可调余温 heat）。
 *
 * 本文件只依赖 ./finaleArtModel，不触碰游戏逻辑、渲染层、音频或既有页面。
 */

import {
  BASE_EXPLOSION_ART,
  BASE_SCORCH_ART,
  DRAW_ART_BANNER,
  DRAW_ART_EMBLEM,
  DRAW_ART_RAYS,
  FINALE_ART_PALETTE,
  VICTORY_ART_BANNER,
  VICTORY_ART_EMBLEM,
  VICTORY_ART_RAYS,
  explosionFrameProgress,
  explosionFrameRect,
  type ExplosionFrameSpec,
} from './finaleArtModel';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const PAL = FINALE_ART_PALETTE;

/** 终局套件色调表：默认胜利套件；平局变体只替换语义色，共用材质色保持一致 */
type FinalePalette = Record<keyof typeof PAL, string>;

const DRAW_TONE: FinalePalette = {
  ...PAL,
  gold: PAL.amber,
  goldLight: PAL.amberLight,
  goldHot: PAL.amberHot,
  goldShade: PAL.amberShade,
  goldDeep: PAL.amberDeep,
  cyan: PAL.slate,
  cyanLight: PAL.slateLight,
  cyanDeep: PAL.slateDark,
  emerald: PAL.slate,
  emeraldLight: PAL.slateLight,
  emeraldDeep: PAL.slateDark,
};

/* ───────────────────────── 基础工具 ───────────────────────── */

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(t: number): number {
  const k = clamp01(t);
  return k * k * (3 - 2 * k);
}

function easeOutCubic(t: number): number {
  const k = clamp01(t);
  return 1 - Math.pow(1 - k, 3);
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r}, ${g}, ${b}, ${clamp01(alpha)})`;
}

function mixHex(from: string, to: string, t: number): string {
  const [r1, g1, b1] = parseHex(from);
  const [r2, g2, b2] = parseHex(to);
  const k = clamp01(t);
  const mix = (a: number, b: number): number => Math.round(lerp(a, b, k));
  const value = (mix(r1, r2) << 16) | (mix(g1, g2) << 8) | mix(b1, b2);
  return `#${value.toString(16).padStart(6, '0').toUpperCase()}`;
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

function circlePath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, TAU);
}

function polygonPath(ctx: CanvasRenderingContext2D, points: readonly (readonly [number, number])[]): void {
  ctx.beginPath();
  if (points.length === 0) return;
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i][0], points[i][1]);
  ctx.closePath();
}

/** 以 (cx, cy) 为中心的 45° 切角矩形路径 */
function chamferBoxPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  cut: number,
): void {
  const x = cx - halfW;
  const y = cy - halfH;
  const w = halfW * 2;
  const h = halfH * 2;
  const c = Math.max(0, Math.min(cut, w * 0.48, h * 0.48));
  ctx.beginPath();
  ctx.moveTo(x + c, y);
  ctx.lineTo(x + w - c, y);
  ctx.lineTo(x + w, y + c);
  ctx.lineTo(x + w, y + h - c);
  ctx.lineTo(x + w - c, y + h);
  ctx.lineTo(x + c, y + h);
  ctx.lineTo(x, y + h - c);
  ctx.lineTo(x, y + c);
  ctx.closePath();
}

function octagonPoints(radius: number, offsetDeg = 22.5): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let k = 0; k < 8; k += 1) {
    const a = (offsetDeg + k * 45) * DEG;
    out.push([Math.cos(a) * radius, Math.sin(a) * radius]);
  }
  return out;
}

function octagonPath(ctx: CanvasRenderingContext2D, radius: number, offsetDeg = 22.5): void {
  polygonPath(ctx, octagonPoints(radius, offsetDeg));
}

function starPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outer: number,
  inner: number,
  points: number,
  rotation = -Math.PI / 2,
): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i += 1) {
    const r = i % 2 === 0 ? outer : inner;
    const a = rotation + (i * Math.PI) / points;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function diamondPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry = rx): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - ry);
  ctx.lineTo(cx + rx, cy);
  ctx.lineTo(cx, cy + ry);
  ctx.lineTo(cx - rx, cy);
  ctx.closePath();
}

/** 四角星（闪光粒子） */
function sparklePath(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, pinch = 0.28): void {
  const q = r * pinch;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.quadraticCurveTo(cx + q, cy - q, cx + r, cy);
  ctx.quadraticCurveTo(cx + q, cy + q, cx, cy + r);
  ctx.quadraticCurveTo(cx - q, cy + q, cx - r, cy);
  ctx.quadraticCurveTo(cx - q, cy - q, cx, cy - r);
  ctx.closePath();
}

function spacedWidth(ctx: CanvasRenderingContext2D, text: string, tracking: number): number {
  let width = 0;
  const chars = Array.from(text);
  for (const ch of chars) width += ctx.measureText(ch).width;
  return width + tracking * Math.max(0, chars.length - 1);
}

/** 逐字绘制带字距的文本（居中对齐，baseline 为基线 Y） */
function spacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  baselineY: number,
  tracking: number,
  mode: 'fill' | 'stroke',
): void {
  const chars = Array.from(text);
  const total = spacedWidth(ctx, text, tracking);
  let x = centerX - total / 2;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  for (const ch of chars) {
    if (mode === 'fill') ctx.fillText(ch, x, baselineY);
    else ctx.strokeText(ch, x, baselineY);
    x += ctx.measureText(ch).width + tracking;
  }
  ctx.restore();
}

/* ───────────────────────── 胜利光辉 1024 × 1024 ───────────────────────── */

export interface VictoryRaysPaintOptions {
  /** 圆心像素 X；缺省 512（1024 贴图正中） */
  centerX?: number;
  centerY?: number;
  /** 缩放：1 = 1024 贴图尺寸 */
  scale?: number;
  rotation?: number;
  /** 整体透明度 0–1 */
  alpha?: number;
  /** 辉光倍率 0–1（默认 1） */
  glow?: number;
  /** 变体色调；缺省为胜利金 / 天蓝 */
  tone?: FinalePalette;
  /** 规格常量；缺省 VICTORY_ART_RAYS */
  spec?: typeof VICTORY_ART_RAYS;
}

/**
 * 绘制胜利光辉（1024 坐标系，圆心为原点）：
 * 金色 12 主射线 + 天蓝 12 副射线 + 三道精密刻度环 + 8 向切角锚点。
 */
export function paintVictoryRays(ctx: CanvasRenderingContext2D, options: VictoryRaysPaintOptions = {}): void {
  const P = options.tone ?? PAL;
  const S = options.spec ?? VICTORY_ART_RAYS;
  const scale = options.scale ?? 1;
  const cx = options.centerX ?? S.anchor.x;
  const cy = options.centerY ?? S.anchor.y;
  const glow = clamp01(options.glow ?? 1);
  const alpha = clamp01(options.alpha ?? 1);
  if (alpha <= 0) return;

  ctx.save();
  ctx.translate(cx, cy);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.scale(scale, scale);
  ctx.globalAlpha *= alpha;
  ctx.lineJoin = 'miter';

  // 1. 柔和放射底光
  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, 500);
  halo.addColorStop(0, rgba(P.goldHot, 0.34 * glow));
  halo.addColorStop(0.2, rgba(P.gold, 0.22 * glow));
  halo.addColorStop(0.5, rgba(P.goldShade, 0.085 * glow));
  halo.addColorStop(0.78, rgba(P.cyan, 0.04 * glow));
  halo.addColorStop(1, rgba(P.gold, 0));
  ctx.fillStyle = halo;
  circlePath(ctx, 0, 0, 500);
  ctx.fill();

  // 2. 天蓝副射线（交错 15°）
  const secCount = S.secondaryRayCount;
  for (let k = 0; k < secCount; k += 1) {
    const a = (k * TAU) / secCount + 15 * DEG;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const nx = -sa;
    const ny = ca;
    const inner = 92;
    const outer = S.secondaryRayOuter * (k % 2 === 0 ? 1 : 0.9);
    const halfBase = 6.2;
    ctx.beginPath();
    ctx.moveTo(ca * inner + nx * halfBase, sa * inner + ny * halfBase);
    ctx.lineTo(ca * outer, sa * outer);
    ctx.lineTo(ca * inner - nx * halfBase, sa * inner - ny * halfBase);
    ctx.closePath();
    const g = ctx.createLinearGradient(ca * inner, sa * inner, ca * outer, sa * outer);
    g.addColorStop(0, rgba(P.cyanLight, 0.42 * glow));
    g.addColorStop(0.4, rgba(P.cyan, 0.22 * glow));
    g.addColorStop(1, rgba(P.cyan, 0));
    ctx.fillStyle = g;
    ctx.fill();
  }

  // 3. 金色主射线（每 30° 一条）
  const priCount = S.primaryRayCount;
  for (let k = 0; k < priCount; k += 1) {
    const a = (k * TAU) / priCount;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const nx = -sa;
    const ny = ca;
    const inner = S.rayInner;
    const outer = S.primaryRayOuter * (k % 3 === 0 ? 1 : 0.9);
    const halfBase = 10.5;
    // 外层宽光束
    ctx.beginPath();
    ctx.moveTo(ca * inner + nx * halfBase, sa * inner + ny * halfBase);
    ctx.lineTo(ca * outer, sa * outer);
    ctx.lineTo(ca * inner - nx * halfBase, sa * inner - ny * halfBase);
    ctx.closePath();
    const g = ctx.createLinearGradient(ca * inner, sa * inner, ca * outer, sa * outer);
    g.addColorStop(0, rgba(P.goldHot, 0.68 * glow));
    g.addColorStop(0.28, rgba(P.goldLight, 0.42 * glow));
    g.addColorStop(0.68, rgba(P.gold, 0.18 * glow));
    g.addColorStop(1, rgba(P.gold, 0));
    ctx.fillStyle = g;
    ctx.fill();
    // 内层亮芯
    const coreInner = 108;
    const coreOuter = outer * 0.93;
    const halfCore = 3.4;
    ctx.beginPath();
    ctx.moveTo(ca * coreInner + nx * halfCore, sa * coreInner + ny * halfCore);
    ctx.lineTo(ca * coreOuter, sa * coreOuter);
    ctx.lineTo(ca * coreInner - nx * halfCore, sa * coreInner - ny * halfCore);
    ctx.closePath();
    const cg = ctx.createLinearGradient(ca * coreInner, sa * coreInner, ca * coreOuter, sa * coreOuter);
    cg.addColorStop(0, rgba(P.fireWhite, 0.72 * glow));
    cg.addColorStop(0.55, rgba(P.goldLight, 0.34 * glow));
    cg.addColorStop(1, rgba(P.goldLight, 0));
    ctx.fillStyle = cg;
    ctx.fill();
  }

  // 4. 三道精密刻度环
  const [r1, r2, r3] = S.ringRadii;
  circlePath(ctx, 0, 0, r1);
  ctx.strokeStyle = rgba(P.gold, 0.24 * glow);
  ctx.lineWidth = 1.8;
  ctx.stroke();
  circlePath(ctx, 0, 0, r2);
  ctx.save();
  ctx.setLineDash([16, 11]);
  ctx.strokeStyle = rgba(P.goldLight, 0.26 * glow);
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.restore();
  circlePath(ctx, 0, 0, r3);
  ctx.strokeStyle = rgba(P.gold, 0.18 * glow);
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // 内环 24 刻度
  for (let k = 0; k < 24; k += 1) {
    const a = (k * TAU) / 24;
    const long = k % 3 === 0;
    const len = long ? 13 : 6;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * (r1 - len), Math.sin(a) * (r1 - len));
    ctx.lineTo(Math.cos(a) * (r1 - 1), Math.sin(a) * (r1 - 1));
    ctx.strokeStyle = rgba(P.goldLight, (long ? 0.46 : 0.26) * glow);
    ctx.lineWidth = long ? 1.8 : 1.2;
    ctx.stroke();
  }

  // 外环 72 刻度（每 5° 一格，每 15° 加长）
  for (let k = 0; k < 72; k += 1) {
    const a = (k * TAU) / 72;
    const long = k % 3 === 0;
    const len = long ? 15 : 6;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * (r3 - len), Math.sin(a) * (r3 - len));
    ctx.lineTo(Math.cos(a) * (r3 - 1.5), Math.sin(a) * (r3 - 1.5));
    ctx.strokeStyle = rgba(P.goldLight, (long ? 0.46 : 0.24) * glow);
    ctx.lineWidth = long ? 1.8 : 1.2;
    ctx.stroke();
  }

  // 8 向切角锚块（落在中环与外环之间）
  for (let k = 0; k < 8; k += 1) {
    const a = (22.5 + k * 45) * DEG;
    const r = 414;
    ctx.save();
    ctx.translate(Math.cos(a) * r, Math.sin(a) * r);
    ctx.rotate(a + Math.PI / 2);
    chamferBoxPath(ctx, 0, 0, 13, 4.6, 2.4);
    ctx.fillStyle = rgba(P.gold, 0.42 * glow);
    ctx.fill();
    ctx.strokeStyle = rgba(P.seam, 0.6);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  }

  // 四向菱形标记
  for (let k = 0; k < 4; k += 1) {
    const a = (k * Math.PI) / 2;
    diamondPath(ctx, Math.cos(a) * r2, Math.sin(a) * r2, 7.2);
    ctx.fillStyle = rgba(P.goldHot, 0.85 * glow);
    ctx.fill();
    ctx.strokeStyle = rgba(P.seam, 0.7);
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  ctx.restore();
}

/** 渲染透明底胜利光辉画布（默认 1024 × 1024） */
export function renderVictoryRaysCanvas(pixelSize = VICTORY_ART_RAYS.textureSize): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  paintVictoryRays(ctx, {
    centerX: pixelSize / 2,
    centerY: pixelSize / 2,
    scale: pixelSize / VICTORY_ART_RAYS.textureSize,
  });
  return canvas;
}

/** 渲染透明底平局光辉画布（默认 1024 × 1024，琥珀主射线 + 钢蓝副射线） */
export function renderDrawRaysCanvas(pixelSize = DRAW_ART_RAYS.textureSize): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  paintVictoryRays(ctx, {
    centerX: pixelSize / 2,
    centerY: pixelSize / 2,
    scale: pixelSize / DRAW_ART_RAYS.textureSize,
    tone: DRAW_TONE,
    spec: DRAW_ART_RAYS,
  });
  return canvas;
}

/* ───────────────────────── 胜利徽记 512 × 512 ───────────────────────── */

export interface VictoryEmblemPaintOptions {
  /** 徽记中心像素 X；缺省 256 */
  centerX?: number;
  centerY?: number;
  /** 缩放：1 = 512 贴图尺寸 */
  scale?: number;
  rotation?: number;
  alpha?: number;
  /** 辉光倍率 0–1（默认 1） */
  glow?: number;
  /** 变体色调；缺省为胜利金 / 天蓝 */
  tone?: FinalePalette;
  /** 规格常量；缺省 VICTORY_ART_EMBLEM */
  spec?: typeof VICTORY_ART_EMBLEM;
}

/** 绘制一片机械月桂叶（局部 +X 为叶尖方向，原点为叶片中心） */
function paintLaurelLeaf(ctx: CanvasRenderingContext2D, length: number, halfW: number, tone?: FinalePalette): void {
  const P = tone ?? PAL;
  const l = length / 2;
  const pts: Array<[number, number]> = [
    [-l, 0],
    [-l * 0.2, -halfW],
    [l * 0.24, -halfW * 0.9],
    [l, 0],
    [l * 0.24, halfW * 0.9],
    [-l * 0.2, halfW],
  ];
  const g = ctx.createLinearGradient(-l, 0, l, 0);
  g.addColorStop(0, P.goldShade);
  g.addColorStop(0.42, P.gold);
  g.addColorStop(0.82, P.goldLight);
  g.addColorStop(1, P.gold);
  polygonPath(ctx, pts);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'miter';
  ctx.stroke();
  // 叶脉
  ctx.beginPath();
  ctx.moveTo(-l * 0.55, 0);
  ctx.lineTo(l * 0.52, 0);
  ctx.strokeStyle = rgba(P.goldDeep, 0.55);
  ctx.lineWidth = 1.2;
  ctx.stroke();
  // 叶片上缘高光
  ctx.beginPath();
  ctx.moveTo(-l * 0.35, -halfW * 0.45);
  ctx.lineTo(l * 0.18, -halfW * 0.62);
  ctx.strokeStyle = rgba(P.goldHot, 0.72);
  ctx.lineWidth = 1.3;
  ctx.stroke();
}

/**
 * 绘制胜利徽记（512 坐标系，中心为原点）：
 * 八角金环奖章 + 22 片机械月桂 + 顶部金星 / 底部翠绿宝石 + 中央双 V 徽记与翠绿核心。
 */
export function paintVictoryEmblem(ctx: CanvasRenderingContext2D, options: VictoryEmblemPaintOptions = {}): void {
  const P = options.tone ?? PAL;
  const S = options.spec ?? VICTORY_ART_EMBLEM;
  const scale = options.scale ?? 1;
  const cx = options.centerX ?? S.anchor.x;
  const cy = options.centerY ?? S.anchor.y;
  const glow = clamp01(options.glow ?? 1);
  const alpha = clamp01(options.alpha ?? 1);
  if (alpha <= 0) return;

  const R_OUT = S.outerRadius;
  const R_BAND_OUT = S.bandOuter;
  const R_BAND_IN = S.bandInner;
  const R_FIELD = S.fieldRadius;
  const R_WREATH = S.wreathRadius;
  const R_DISC = S.innerDiscRadius;

  ctx.save();
  ctx.translate(cx, cy);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.scale(scale, scale);
  ctx.globalAlpha *= alpha;
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 5;

  // 0. 背后柔光
  const halo = ctx.createRadialGradient(0, 0, 40, 0, 0, 252);
  halo.addColorStop(0, rgba(P.goldLight, 0.3 * glow));
  halo.addColorStop(0.52, rgba(P.gold, 0.16 * glow));
  halo.addColorStop(0.82, rgba(P.cyan, 0.05 * glow));
  halo.addColorStop(1, rgba(P.gold, 0));
  ctx.fillStyle = halo;
  circlePath(ctx, 0, 0, 252);
  ctx.fill();

  // 1. 外层暗色八角框
  octagonPath(ctx, R_OUT);
  ctx.fillStyle = P.structure;
  ctx.fill();
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 9;
  ctx.stroke();
  // 外框内侧倒角高光
  octagonPath(ctx, R_OUT - 4.6);
  ctx.strokeStyle = rgba(P.mechanicalLight, 0.72);
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // 2. 金色八角环（8 块拉丝金板）
  const bandOuterPts = octagonPoints(R_BAND_OUT);
  const bandInnerPts = octagonPoints(R_BAND_IN);
  ctx.beginPath();
  ctx.moveTo(bandOuterPts[0][0], bandOuterPts[0][1]);
  for (let i = 1; i < bandOuterPts.length; i += 1) ctx.lineTo(bandOuterPts[i][0], bandOuterPts[i][1]);
  ctx.closePath();
  ctx.moveTo(bandInnerPts[0][0], bandInnerPts[0][1]);
  for (let i = 1; i < bandInnerPts.length; i += 1) ctx.lineTo(bandInnerPts[i][0], bandInnerPts[i][1]);
  ctx.closePath();
  const bandGrad = ctx.createLinearGradient(0, -R_BAND_OUT, 0, R_BAND_OUT);
  bandGrad.addColorStop(0, P.goldHot);
  bandGrad.addColorStop(0.16, P.goldLight);
  bandGrad.addColorStop(0.46, P.gold);
  bandGrad.addColorStop(0.78, P.goldShade);
  bandGrad.addColorStop(1, P.goldDeep);
  ctx.fillStyle = bandGrad;
  ctx.fill('evenodd');
  // 环内高光 / 暗边
  octagonPath(ctx, R_BAND_OUT - 4);
  ctx.strokeStyle = rgba(P.goldHot, 0.86);
  ctx.lineWidth = 2.4;
  ctx.stroke();
  octagonPath(ctx, R_BAND_IN + 4.5);
  ctx.strokeStyle = rgba(P.goldDeep, 0.72);
  ctx.lineWidth = 3.4;
  ctx.stroke();
  octagonPath(ctx, R_BAND_OUT);
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 4.6;
  ctx.stroke();
  octagonPath(ctx, R_BAND_IN);
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 4.2;
  ctx.stroke();
  // 8 条径向分缝 + 8 颗铆钉
  for (let k = 0; k < 8; k += 1) {
    const grooveA = (22.5 + k * 45) * DEG;
    ctx.beginPath();
    ctx.moveTo(Math.cos(grooveA) * (R_BAND_IN + 1), Math.sin(grooveA) * (R_BAND_IN + 1));
    ctx.lineTo(Math.cos(grooveA) * (R_BAND_OUT - 1), Math.sin(grooveA) * (R_BAND_OUT - 1));
    ctx.strokeStyle = rgba(P.seam, 0.82);
    ctx.lineWidth = 4.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(Math.cos(grooveA) * (R_BAND_IN + 3.5), Math.sin(grooveA) * (R_BAND_IN + 3.5));
    ctx.lineTo(Math.cos(grooveA) * (R_BAND_OUT - 3.5), Math.sin(grooveA) * (R_BAND_OUT - 3.5));
    ctx.strokeStyle = rgba(P.goldHot, 0.38);
    ctx.lineWidth = 1.1;
    ctx.stroke();

    const rivetA = k * 45 * DEG;
    const rx = Math.cos(rivetA) * ((R_BAND_OUT + R_BAND_IN) / 2);
    const ry = Math.sin(rivetA) * ((R_BAND_OUT + R_BAND_IN) / 2);
    circlePath(ctx, rx, ry, 4.6);
    ctx.fillStyle = P.structure;
    ctx.fill();
    ctx.strokeStyle = P.seam;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    circlePath(ctx, rx - 1.1, ry - 1.1, 1.5);
    ctx.fillStyle = rgba(P.goldHot, 0.9);
    ctx.fill();
  }

  // 3. 深色内场
  const fieldGrad = ctx.createRadialGradient(-46, -62, 10, 0, 0, R_FIELD + 10);
  fieldGrad.addColorStop(0, '#152A4A');
  fieldGrad.addColorStop(0.5, '#0B172B');
  fieldGrad.addColorStop(1, '#050C18');
  ctx.fillStyle = fieldGrad;
  circlePath(ctx, 0, 0, R_FIELD);
  ctx.fill();
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 7;
  ctx.stroke();
  circlePath(ctx, 0, 0, R_FIELD - 4.2);
  ctx.strokeStyle = rgba(P.highlight, 0.22);
  ctx.lineWidth = 2;
  ctx.stroke();
  // 内场边缘 48 格刻度 + 天蓝细环
  for (let k = 0; k < 48; k += 1) {
    const a = (k * TAU) / 48;
    const long = k % 6 === 0;
    const from = R_FIELD - (long ? 9.5 : 5.5);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * from, Math.sin(a) * from);
    ctx.lineTo(Math.cos(a) * (R_FIELD - 1.8), Math.sin(a) * (R_FIELD - 1.8));
    ctx.strokeStyle = rgba(long ? P.goldLight : P.gold, (long ? 0.68 : 0.36) * (0.65 + 0.35 * glow));
    ctx.lineWidth = long ? 1.8 : 1.2;
    ctx.stroke();
  }
  circlePath(ctx, 0, 0, R_FIELD - 11.5);
  ctx.strokeStyle = rgba(P.cyan, 0.34 * glow);
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // 4. 机械月桂（左右各 11 片，自下向上环抱）
  const leafCount = S.leafCountPerSide;
  const leafLen = 27;
  const leafHalfW = 6.4;
  for (const side of ['left', 'right'] as const) {
    for (let i = 0; i < leafCount; i += 1) {
      const t = leafCount > 1 ? i / (leafCount - 1) : 0.5;
      const aDeg = side === 'left' ? lerp(104, 256, t) : lerp(76, -76, t);
      const a = aDeg * DEG;
      const px = Math.cos(a) * R_WREATH;
      const py = Math.sin(a) * R_WREATH;
      const tangentAngle =
        side === 'left' ? Math.atan2(Math.cos(a), -Math.sin(a)) : Math.atan2(-Math.cos(a), Math.sin(a));
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(tangentAngle);
      // 叶片沿轨道切线方向居中：paintLaurelLeaf 的局部 +X 即叶尖方向
      paintLaurelLeaf(ctx, leafLen, leafHalfW, P);
      ctx.restore();
    }
  }

  // 顶部金星徽章（嵌在月桂顶部缺口）
  const topY = -R_WREATH;
  ctx.save();
  ctx.translate(0, topY);
  octagonPath(ctx, 24);
  ctx.fillStyle = P.structure;
  ctx.fill();
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 4;
  ctx.stroke();
  octagonPath(ctx, 19.5);
  ctx.strokeStyle = P.gold;
  ctx.lineWidth = 2.2;
  ctx.stroke();
  const starGrad = ctx.createLinearGradient(0, -17, 0, 17);
  starGrad.addColorStop(0, P.goldHot);
  starGrad.addColorStop(0.45, P.goldLight);
  starGrad.addColorStop(0.8, P.gold);
  starGrad.addColorStop(1, P.goldShade);
  starPath(ctx, 0, 0, 17.5, 7.4, 5);
  ctx.fillStyle = starGrad;
  ctx.fill();
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 2.4;
  ctx.stroke();
  circlePath(ctx, -1.6, -1.8, 2.2);
  ctx.fillStyle = rgba(P.fireWhite, 0.92);
  ctx.fill();
  ctx.restore();

  // 底部翠绿宝石（嵌在月桂底部缺口）
  const bottomY = R_WREATH;
  ctx.save();
  ctx.translate(0, bottomY);
  const gemGlow = ctx.createRadialGradient(0, 0, 1, 0, 0, 28);
  gemGlow.addColorStop(0, rgba(P.emeraldLight, 0.5 * glow));
  gemGlow.addColorStop(0.55, rgba(P.emerald, 0.24 * glow));
  gemGlow.addColorStop(1, rgba(P.emerald, 0));
  ctx.fillStyle = gemGlow;
  circlePath(ctx, 0, 0, 28);
  ctx.fill();
  octagonPath(ctx, 18);
  ctx.fillStyle = P.structure;
  ctx.fill();
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 3.4;
  ctx.stroke();
  const gemGrad = ctx.createLinearGradient(0, -10, 0, 10);
  gemGrad.addColorStop(0, P.emeraldLight);
  gemGrad.addColorStop(0.5, P.emerald);
  gemGrad.addColorStop(1, P.emeraldDeep);
  diamondPath(ctx, 0, 0, 9.4, 10.4);
  ctx.fillStyle = gemGrad;
  ctx.fill();
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 2;
  ctx.stroke();
  circlePath(ctx, -2.4, -3.2, 2);
  ctx.fillStyle = rgba(P.fireWhite, 0.9);
  ctx.fill();
  ctx.restore();

  // 5. 中央深色圆盘
  const discGrad = ctx.createRadialGradient(-34, -46, 8, 0, 0, R_DISC + 8);
  discGrad.addColorStop(0, '#1B3155');
  discGrad.addColorStop(0.42, '#0E1D36');
  discGrad.addColorStop(0.82, '#081323');
  discGrad.addColorStop(1, '#050B16');
  ctx.fillStyle = discGrad;
  circlePath(ctx, 0, 0, R_DISC);
  ctx.fill();
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 6.5;
  ctx.stroke();
  circlePath(ctx, 0, 0, R_DISC - 4);
  ctx.strokeStyle = rgba(P.highlight, 0.2);
  ctx.lineWidth = 2.2;
  ctx.stroke();
  circlePath(ctx, 0, 0, R_DISC - 13);
  ctx.strokeStyle = rgba(P.gold, 0.46);
  ctx.lineWidth = 1.6;
  ctx.stroke();
  circlePath(ctx, 0, 0, R_DISC - 29);
  ctx.strokeStyle = rgba(P.cyan, 0.2 * glow);
  ctx.lineWidth = 1.2;
  ctx.stroke();
  // 圆盘内 24 刻度
  for (let k = 0; k < 24; k += 1) {
    const a = (k * TAU) / 24;
    const long = k % 3 === 0;
    const from = R_DISC - (long ? 13 : 19);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * from, Math.sin(a) * from);
    ctx.lineTo(Math.cos(a) * (R_DISC - 13), Math.sin(a) * (R_DISC - 13));
    ctx.strokeStyle = rgba(P.goldLight, long ? 0.5 : 0.28);
    ctx.lineWidth = long ? 1.7 : 1.1;
    ctx.stroke();
  }

  // 6. 中央双 V 徽记
  const mainV: Array<[number, number]> = [
    [-84, -56],
    [-58, -70],
    [0, 18],
    [58, -70],
    [84, -56],
    [0, 78],
  ];
  const smallV: Array<[number, number]> = [
    [-50, -112],
    [-32, -123],
    [0, -82],
    [32, -123],
    [50, -112],
    [0, -44],
  ];
  const hw = S.chevronHalfWidth;
  const hh = S.chevronHalfHeight;
  ctx.save();
  ctx.scale(hw / 84, hh / 78);

  // 主 V 投影
  ctx.save();
  ctx.translate(0, 5);
  polygonPath(ctx, mainV);
  ctx.fillStyle = rgba(P.seam, 0.62);
  ctx.fill();
  ctx.restore();

  const mainGrad = ctx.createLinearGradient(0, -70, 0, 78);
  mainGrad.addColorStop(0, P.goldLight);
  mainGrad.addColorStop(0.24, P.gold);
  mainGrad.addColorStop(0.58, P.gold);
  mainGrad.addColorStop(0.86, P.goldShade);
  mainGrad.addColorStop(1, P.goldDeep);
  polygonPath(ctx, mainV);
  ctx.fillStyle = mainGrad;
  ctx.fill();
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 7;
  ctx.stroke();
  // 主 V 倒角高光（内沿 + 顶沿）
  ctx.beginPath();
  ctx.moveTo(-56, -64);
  ctx.lineTo(0, 21);
  ctx.lineTo(56, -64);
  ctx.strokeStyle = rgba(P.goldHot, 0.62);
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-79, -51);
  ctx.lineTo(-60, -61);
  ctx.moveTo(79, -51);
  ctx.lineTo(60, -61);
  ctx.strokeStyle = rgba(P.fireWhite, 0.72);
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // 小 V 投影与主体
  ctx.save();
  ctx.translate(0, 4);
  polygonPath(ctx, smallV);
  ctx.fillStyle = rgba(P.seam, 0.55);
  ctx.fill();
  ctx.restore();
  const smallGrad = ctx.createLinearGradient(0, -123, 0, -44);
  smallGrad.addColorStop(0, P.fireWhite);
  smallGrad.addColorStop(0.28, P.goldLight);
  smallGrad.addColorStop(0.62, P.gold);
  smallGrad.addColorStop(1, P.goldShade);
  polygonPath(ctx, smallV);
  ctx.fillStyle = smallGrad;
  ctx.fill();
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 5.4;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-30, -117);
  ctx.lineTo(0, -79);
  ctx.lineTo(30, -117);
  ctx.strokeStyle = rgba(P.fireWhite, 0.82);
  ctx.lineWidth = 2;
  ctx.stroke();

  // 主 V 上的翠绿核心宝石
  const gemGlow2 = ctx.createRadialGradient(0, 44, 2, 0, 44, 30);
  gemGlow2.addColorStop(0, rgba(P.emeraldLight, 0.5 * glow));
  gemGlow2.addColorStop(0.6, rgba(P.emerald, 0.2 * glow));
  gemGlow2.addColorStop(1, rgba(P.emerald, 0));
  ctx.fillStyle = gemGlow2;
  circlePath(ctx, 0, 44, 30);
  ctx.fill();
  circlePath(ctx, 0, 44, 15.5);
  ctx.fillStyle = P.structure;
  ctx.fill();
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 3;
  ctx.stroke();
  circlePath(ctx, 0, 44, 13.4);
  ctx.strokeStyle = rgba(P.gold, 0.85);
  ctx.lineWidth = 1.6;
  ctx.stroke();
  const gemGrad2 = ctx.createLinearGradient(0, 33, 0, 55);
  gemGrad2.addColorStop(0, P.emeraldLight);
  gemGrad2.addColorStop(0.5, P.emerald);
  gemGrad2.addColorStop(1, P.emeraldDeep);
  diamondPath(ctx, 0, 44, 9.4, 10.4);
  ctx.fillStyle = gemGrad2;
  ctx.fill();
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 2;
  ctx.stroke();
  circlePath(ctx, -2.4, 40.6, 2);
  ctx.fillStyle = rgba(P.fireWhite, 0.92);
  ctx.fill();

  ctx.restore();

  // 7. 圆盘四角小四芒星点缀
  for (const [sx, sy, sr] of [
    [-100, -108, 7.5],
    [100, -108, 7.5],
    [-94, 108, 6],
    [94, 108, 6],
  ] as const) {
    sparklePath(ctx, sx, sy, sr);
    ctx.fillStyle = rgba(P.goldLight, 0.82);
    ctx.fill();
    ctx.strokeStyle = rgba(P.seam, 0.55);
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  ctx.restore();
}

/** 渲染透明底胜利徽记画布（默认 512 × 512） */
export function renderVictoryEmblemCanvas(pixelSize = VICTORY_ART_EMBLEM.textureSize): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  paintVictoryEmblem(ctx, {
    centerX: pixelSize / 2,
    centerY: pixelSize / 2,
    scale: pixelSize / VICTORY_ART_EMBLEM.textureSize,
  });
  return canvas;
}

/** 渲染透明底平局徽记画布（默认 512 × 512，琥珀八角环 + 钢蓝宝石） */
export function renderDrawEmblemCanvas(pixelSize = DRAW_ART_EMBLEM.textureSize): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  paintVictoryEmblem(ctx, {
    centerX: pixelSize / 2,
    centerY: pixelSize / 2,
    scale: pixelSize / DRAW_ART_EMBLEM.textureSize,
    tone: DRAW_TONE,
    spec: DRAW_ART_EMBLEM,
  });
  return canvas;
}

/* ───────────────────────── 胜利绶带 1024 × 320 ───────────────────────── */

export interface VictoryBannerPaintOptions {
  /** 绶带中心像素 X；缺省 512 */
  centerX?: number;
  centerY?: number;
  /** 缩放：1 = 1024 × 320 贴图尺寸 */
  scale?: number;
  alpha?: number;
  /** 金属高光倍率 0–1（默认 1） */
  shine?: number;
  /** 变体色调；缺省为胜利金 / 天蓝 */
  tone?: FinalePalette;
  /** 规格常量；缺省 VICTORY_ART_BANNER */
  spec?: typeof VICTORY_ART_BANNER;
}

/**
 * 绘制胜利绶带（1024 × 320 坐标系，中心为原点）：
 * 左右金色燕尾绶带 + 切角深蓝主面板 + 双层金边 + 顶部金星徽章 + VICTORY 金属大字。
 */
export function paintVictoryBanner(ctx: CanvasRenderingContext2D, options: VictoryBannerPaintOptions = {}): void {
  const P = options.tone ?? PAL;
  const S = options.spec ?? VICTORY_ART_BANNER;
  const scale = options.scale ?? 1;
  const cx = options.centerX ?? S.anchor.x;
  const cy = options.centerY ?? S.anchor.y;
  const alpha = clamp01(options.alpha ?? 1);
  const shine = clamp01(options.shine ?? 1);
  if (alpha <= 0) return;

  const plateHalfW = S.plateHalfWidth;
  const plateHalfH = S.plateHalfHeight;
  const plateCut = S.plateCut;
  const tailReach = S.tailReach;
  const tailHalfH = S.tailHalfHeight;
  const tailNotch = S.tailNotch;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.globalAlpha *= alpha;
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 5;
  // 视觉重心微调：顶部金星向上探出，整体下移 12px 保持居中
  ctx.translate(0, 12);

  // 1. 左右金色燕尾绶带
  for (const dir of [1, -1] as const) {
    ctx.save();
    ctx.scale(dir, 1);
    const tail: Array<[number, number]> = [
      [-plateHalfW + 14, -tailHalfH],
      [-tailReach, -tailHalfH],
      [-tailReach + tailNotch, 0],
      [-tailReach, tailHalfH],
      [-plateHalfW + 14, tailHalfH],
    ];
    // 投影
    ctx.save();
    ctx.translate(0, 6);
    polygonPath(ctx, tail);
    ctx.fillStyle = rgba(P.seam, 0.5);
    ctx.fill();
    ctx.restore();

    const tailGrad = ctx.createLinearGradient(0, -tailHalfH, 0, tailHalfH);
    tailGrad.addColorStop(0, P.goldLight);
    tailGrad.addColorStop(0.28, P.gold);
    tailGrad.addColorStop(0.72, P.gold);
    tailGrad.addColorStop(1, P.goldShade);
    polygonPath(ctx, tail);
    ctx.fillStyle = tailGrad;
    ctx.fill();

    // 绶带内部装饰（裁切在尾带内）
    ctx.save();
    polygonPath(ctx, tail);
    ctx.clip();
    // 上缘高光 / 下缘暗边
    ctx.beginPath();
    ctx.moveTo(-plateHalfW, -tailHalfH + 7);
    ctx.lineTo(-tailReach + 6, -tailHalfH + 7);
    ctx.strokeStyle = rgba(P.goldHot, 0.78 * shine);
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-plateHalfW, tailHalfH - 8);
    ctx.lineTo(-tailReach + 6, tailHalfH - 8);
    ctx.strokeStyle = rgba(P.goldDeep, 0.6);
    ctx.lineWidth = 4;
    ctx.stroke();
    // 两道深蓝 V 形识别纹
    for (const [x0, x1, width, a] of [
      [-428, -400, 8.5, 0.92],
      [-396, -368, 7, 0.82],
    ] as const) {
      ctx.beginPath();
      ctx.moveTo(x0, -48);
      ctx.lineTo(x1, 0);
      ctx.lineTo(x0, 48);
      ctx.strokeStyle = rgba(P.structure, a);
      ctx.lineWidth = width;
      ctx.lineCap = 'butt';
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x0 + 1, -44);
      ctx.lineTo(x1 + 1, 0);
      ctx.strokeStyle = rgba(P.cyan, 0.5);
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    // 近面板折痕
    ctx.beginPath();
    ctx.moveTo(-plateHalfW + 8, -tailHalfH);
    ctx.lineTo(-plateHalfW + 8, tailHalfH);
    ctx.strokeStyle = rgba(P.goldDeep, 0.55);
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.restore();

    polygonPath(ctx, tail);
    ctx.strokeStyle = P.seam;
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.restore();
  }

  // 2. 主面板
  // 投影
  ctx.save();
  ctx.shadowColor = 'rgba(2, 6, 14, 0.62)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 8;
  chamferBoxPath(ctx, 0, 0, plateHalfW, plateHalfH, plateCut);
  ctx.fillStyle = P.structure;
  ctx.fill();
  ctx.restore();

  const plateGrad = ctx.createLinearGradient(0, -plateHalfH, 0, plateHalfH);
  plateGrad.addColorStop(0, '#152C4D');
  plateGrad.addColorStop(0.42, '#0C1C34');
  plateGrad.addColorStop(1, '#071120');
  chamferBoxPath(ctx, 0, 0, plateHalfW, plateHalfH, plateCut);
  ctx.fillStyle = plateGrad;
  ctx.fill();

  // 面板内部纹理
  ctx.save();
  chamferBoxPath(ctx, 0, 0, plateHalfW, plateHalfH, plateCut);
  ctx.clip();
  // 细网格
  ctx.strokeStyle = rgba(P.cyan, 0.055);
  ctx.lineWidth = 1;
  for (let x = -plateHalfW + 26; x <= plateHalfW - 26; x += 26) {
    ctx.beginPath();
    ctx.moveTo(x, -plateHalfH);
    ctx.lineTo(x, plateHalfH);
    ctx.stroke();
  }
  for (let y = -plateHalfH + 24; y <= plateHalfH - 24; y += 24) {
    ctx.beginPath();
    ctx.moveTo(-plateHalfW, y);
    ctx.lineTo(plateHalfW, y);
    ctx.stroke();
  }
  // 中央暖金椭圆底光
  ctx.save();
  ctx.translate(0, -4);
  ctx.scale(1, 0.44);
  const warm = ctx.createRadialGradient(0, 0, 10, 0, 0, 330);
  warm.addColorStop(0, rgba(P.gold, 0.2 * shine));
  warm.addColorStop(0.55, rgba(P.gold, 0.06 * shine));
  warm.addColorStop(1, rgba(P.gold, 0));
  ctx.fillStyle = warm;
  circlePath(ctx, 0, 0, 330);
  ctx.fill();
  ctx.restore();
  // 斜向拉丝高光
  ctx.save();
  ctx.globalAlpha *= 0.1 * shine;
  ctx.strokeStyle = P.highlight;
  ctx.lineWidth = 18;
  for (const off of [-180, -40, 120]) {
    ctx.beginPath();
    ctx.moveTo(off - 80, -plateHalfH);
    ctx.lineTo(off + 180, plateHalfH);
    ctx.stroke();
  }
  ctx.restore();
  ctx.restore();

  // 边框
  chamferBoxPath(ctx, 0, 0, plateHalfW, plateHalfH, plateCut);
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 10;
  ctx.stroke();
  chamferBoxPath(ctx, 0, 0, plateHalfW - 11, plateHalfH - 11, plateCut - 3);
  ctx.strokeStyle = P.gold;
  ctx.lineWidth = 3.2;
  ctx.stroke();
  chamferBoxPath(ctx, 0, 0, plateHalfW - 12.6, plateHalfH - 12.6, plateCut - 4);
  ctx.strokeStyle = rgba(P.goldHot, 0.45 * shine);
  ctx.lineWidth = 1.1;
  ctx.stroke();
  chamferBoxPath(ctx, 0, 0, plateHalfW - 20, plateHalfH - 20, plateCut - 7);
  ctx.strokeStyle = rgba(P.cyan, 0.3);
  ctx.lineWidth = 1.3;
  ctx.stroke();
  // 四角铆钉
  for (const sx of [-1, 1] as const) {
    for (const sy of [-1, 1] as const) {
      const rx = sx * (plateHalfW - 31);
      const ry = sy * (plateHalfH - 28);
      circlePath(ctx, rx, ry, 4.2);
      ctx.fillStyle = P.gold;
      ctx.fill();
      ctx.strokeStyle = P.seam;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      circlePath(ctx, rx - 1.1, ry - 1.1, 1.3);
      ctx.fillStyle = rgba(P.fireWhite, 0.9);
      ctx.fill();
    }
  }

  // 3. 顶部微标
  const microText = S.micro;
  ctx.font = '600 13px Consolas, "Cascadia Code", "Courier New", monospace';
  const microW = spacedWidth(ctx, microText, 5);
  ctx.fillStyle = rgba(P.goldLight, 0.9);
  spacedText(ctx, microText, 0, -62, 5, 'fill');
  const microLineIn = microW / 2 + 16;
  const microLineOut = microW / 2 + 86;
  for (const dir of [-1, 1] as const) {
    ctx.beginPath();
    ctx.moveTo(dir * microLineIn, -66);
    ctx.lineTo(dir * microLineOut, -66);
    ctx.strokeStyle = rgba(P.gold, 0.55);
    ctx.lineWidth = 1.4;
    ctx.stroke();
    diamondPath(ctx, dir * (microLineOut + 7), -66, 3.6);
    ctx.fillStyle = P.gold;
    ctx.fill();
  }

  // 4. VICTORY 金属大字
  ctx.font = '900 102px "Bahnschrift", "Segoe UI", "Arial Black", sans-serif';
  const titleText = S.title;
  const titleTracking = 12;
  // 投影
  ctx.save();
  ctx.translate(0, 5);
  ctx.fillStyle = rgba(P.seam, 0.8);
  spacedText(ctx, titleText, 0, 38, titleTracking, 'fill');
  ctx.restore();
  // 深缝描边
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 9;
  ctx.lineJoin = 'round';
  spacedText(ctx, titleText, 0, 38, titleTracking, 'stroke');
  // 金属渐变填充
  const titleGrad = ctx.createLinearGradient(0, -38, 0, 44);
  titleGrad.addColorStop(0, P.fireWhite);
  titleGrad.addColorStop(0.2, P.goldHot);
  titleGrad.addColorStop(0.44, P.goldLight);
  titleGrad.addColorStop(0.68, P.gold);
  titleGrad.addColorStop(0.88, P.goldShade);
  titleGrad.addColorStop(1, P.goldDeep);
  ctx.fillStyle = titleGrad;
  spacedText(ctx, titleText, 0, 38, titleTracking, 'fill');
  // 顶部高光细线（裁切在字形内重绘一层更亮的上半渐变）
  ctx.save();
  ctx.beginPath();
  ctx.rect(-360, -50, 720, 34);
  ctx.clip();
  const glint = ctx.createLinearGradient(0, -42, 0, -14);
  glint.addColorStop(0, rgba(P.fireWhite, 0.85 * shine));
  glint.addColorStop(1, rgba(P.fireWhite, 0));
  ctx.fillStyle = glint;
  spacedText(ctx, titleText, 0, 38, titleTracking, 'fill');
  ctx.restore();

  // 5. 分隔线与副标
  const subText = S.subtitle;
  ctx.font = '700 21px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';
  const subTracking = 4;
  const subW = spacedWidth(ctx, subText, subTracking);
  // 细分隔线（从标题两侧下方延伸）
  ctx.beginPath();
  ctx.moveTo(-subW / 2 - 36, 54);
  ctx.lineTo(-subW / 2 - 142, 54);
  ctx.moveTo(subW / 2 + 36, 54);
  ctx.lineTo(subW / 2 + 142, 54);
  ctx.strokeStyle = rgba(P.gold, 0.52);
  ctx.lineWidth = 1.4;
  ctx.stroke();
  for (const dir of [-1, 1] as const) {
    diamondPath(ctx, dir * (subW / 2 + 22), 80, 4.6);
    ctx.fillStyle = P.emerald;
    ctx.fill();
    ctx.strokeStyle = P.seam;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  ctx.fillStyle = P.cyanLight;
  spacedText(ctx, subText, 0, 87, subTracking, 'fill');

  // 6. 顶部金星徽章（压住面板上沿）
  ctx.save();
  ctx.translate(0, -plateHalfH);
  // 暗色八角底座
  octagonPath(ctx, 28);
  ctx.fillStyle = P.structure;
  ctx.fill();
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 5;
  ctx.stroke();
  octagonPath(ctx, 23.5);
  ctx.strokeStyle = P.gold;
  ctx.lineWidth = 2.6;
  ctx.stroke();
  octagonPath(ctx, 20.5);
  ctx.strokeStyle = rgba(P.goldHot, 0.6 * shine);
  ctx.lineWidth = 1.1;
  ctx.stroke();
  const badgeStar = ctx.createLinearGradient(0, -17, 0, 17);
  badgeStar.addColorStop(0, P.fireWhite);
  badgeStar.addColorStop(0.3, P.goldLight);
  badgeStar.addColorStop(0.7, P.gold);
  badgeStar.addColorStop(1, P.goldShade);
  starPath(ctx, 0, 0, 17, 7.2, 5);
  ctx.fillStyle = badgeStar;
  ctx.fill();
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 2.6;
  ctx.stroke();
  circlePath(ctx, -1.6, -1.8, 2.1);
  ctx.fillStyle = rgba(P.fireWhite, 0.92);
  ctx.fill();
  ctx.restore();

  ctx.restore();
}

/** 渲染透明底胜利绶带画布（默认 1024 × 320，可传 scale 等比缩放） */
export function renderVictoryBannerCanvas(scale = 1): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(VICTORY_ART_BANNER.textureWidth * scale);
  canvas.height = Math.round(VICTORY_ART_BANNER.textureHeight * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  paintVictoryBanner(ctx, {
    centerX: canvas.width / 2,
    centerY: canvas.height / 2,
    scale: canvas.width / VICTORY_ART_BANNER.textureWidth,
  });
  return canvas;
}

/** 渲染透明底平局绶带画布（默认 1024 × 320，DRAW 金属大字 + 平局副标） */
export function renderDrawBannerCanvas(scale = 1): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(DRAW_ART_BANNER.textureWidth * scale);
  canvas.height = Math.round(DRAW_ART_BANNER.textureHeight * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  paintVictoryBanner(ctx, {
    centerX: canvas.width / 2,
    centerY: canvas.height / 2,
    scale: canvas.width / DRAW_ART_BANNER.textureWidth,
    tone: DRAW_TONE,
    spec: DRAW_ART_BANNER,
  });
  return canvas;
}

/* ───────────────────────── 基地摧毁爆炸（8 帧 × 512） ───────────────────────── */

export interface BaseExplosionPaintOptions {
  /** 爆炸中心像素 X；缺省 256（512 帧正中） */
  centerX?: number;
  centerY?: number;
  /** 缩放：1 = 512 帧尺寸 */
  scale?: number;
  alpha?: number;
}

function paintExplosionBackSmoke(
  ctx: CanvasRenderingContext2D,
  spec: ExplosionFrameSpec,
  p: number,
  back: boolean,
): void {
  const weight = clamp01(spec.smoke);
  if (weight <= 0.012) return;
  const count = back ? 12 : 7;
  const rng = mulberry32(BASE_EXPLOSION_ART.seed + (back ? 303 : 404));
  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * TAU + (rng() - 0.5) * 0.52 + (back ? 0 : 0.3);
    const baseDist = back ? 58 + rng() * 40 : 32 + rng() * 34;
    const drift = back ? 22 + rng() * 24 : 16 + rng() * 18;
    const r0 = back ? 30 + rng() * 18 : 21 + rng() * 15;
    const grow = back ? 16 + rng() * 16 : 12 + rng() * 12;
    const dist = baseDist + drift * easeOutCubic(p);
    const r = r0 + grow * smoothstep(p) * (back ? 1 : 0.85);
    const px = Math.cos(angle) * dist;
    const py = Math.sin(angle) * dist;
    const alpha = clamp01(weight * (back ? 0.8 : 0.5) * (0.72 + 0.28 * smoothstep(p)));
    if (alpha <= 0.01) continue;
    const warm = back ? clamp01(0.5 - p * 0.72) : clamp01(0.36 - p * 0.6);
    const inner = mixHex(PAL.smokeLight, PAL.fireDeep, warm * 0.72);
    const grad = ctx.createRadialGradient(px - r * 0.18, py - r * 0.22, r * 0.06, px, py, r);
    grad.addColorStop(0, rgba(inner, alpha));
    grad.addColorStop(0.55, rgba(PAL.smoke, alpha * 0.9));
    grad.addColorStop(1, rgba(PAL.smokeDeep, 0));
    ctx.fillStyle = grad;
    circlePath(ctx, px, py, r);
    ctx.fill();
  }
}

function paintExplosionShockwave(ctx: CanvasRenderingContext2D, spec: ExplosionFrameSpec): void {
  const R = spec.shockRadius;
  const a = clamp01(spec.shockAlpha);
  if (R <= 0 || a <= 0) return;

  // 外圈柔光
  circlePath(ctx, 0, 0, R);
  ctx.strokeStyle = rgba(PAL.fireHot, 0.16 * a);
  ctx.lineWidth = 10;
  ctx.stroke();

  // 八段式冲击环（延续基地四 / 八段光环语言：弧段居中于 0°/45°/…，缺口落在 22.5°/67.5°/…）
  const halfSpan = 17 * DEG;
  for (let k = 0; k < 8; k += 1) {
    const center = (k * Math.PI) / 4;
    const a0 = center - halfSpan;
    const a1 = center + halfSpan;
    ctx.beginPath();
    ctx.arc(0, 0, R, a0, a1);
    ctx.lineCap = 'round';
    ctx.strokeStyle = rgba(PAL.seam, 0.55 * a);
    ctx.lineWidth = 12.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, R, a0, a1);
    ctx.strokeStyle = rgba(mixHex(PAL.fireHot, PAL.fireWhite, 0.36), a);
    ctx.lineWidth = 7.4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, R, a0, a1);
    ctx.strokeStyle = rgba(PAL.fireWhite, 0.92 * a);
    ctx.lineWidth = 2.6;
    ctx.stroke();
  }

  // 缺口处 8 条内向刻度
  for (let k = 0; k < 8; k += 1) {
    const gapA = (22.5 + k * 45) * DEG;
    const ca = Math.cos(gapA);
    const sa = Math.sin(gapA);
    ctx.beginPath();
    ctx.moveTo(ca * (R - 16), sa * (R - 16));
    ctx.lineTo(ca * (R - 2), sa * (R - 2));
    ctx.strokeStyle = rgba(PAL.fireWhite, 0.86 * a);
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.stroke();
    diamondPath(ctx, ca * (R - 23), sa * (R - 23), 3.4);
    ctx.fillStyle = rgba(PAL.goldLight, 0.86 * a);
    ctx.fill();
  }

  // 内圈虚线压力环
  const innerR = R * 0.84;
  ctx.save();
  ctx.setLineDash([10, 14]);
  circlePath(ctx, 0, 0, innerR);
  ctx.strokeStyle = rgba(PAL.fireCore, 0.46 * a);
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.restore();
}

function paintExplosionFlashHalo(ctx: CanvasRenderingContext2D, spec: ExplosionFrameSpec): void {
  const f = clamp01(spec.flash);
  if (f <= 0) return;
  const r = 168 + 26 * f;
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
  grad.addColorStop(0, rgba(PAL.fireWhite, 0.9 * f));
  grad.addColorStop(0.26, rgba(PAL.fireCore, 0.6 * f));
  grad.addColorStop(0.58, rgba(PAL.fireHot, 0.22 * f));
  grad.addColorStop(1, rgba(PAL.fireDeep, 0));
  ctx.fillStyle = grad;
  circlePath(ctx, 0, 0, r);
  ctx.fill();
}

function paintExplosionFlashRays(ctx: CanvasRenderingContext2D, spec: ExplosionFrameSpec): void {
  const f = clamp01(spec.flash);
  if (f <= 0.01) return;
  const len = Math.min(228, 118 + 108 * f);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const drawRay = (angle: number, length: number, halfBase: number): void => {
    ctx.save();
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0, -halfBase);
    ctx.lineTo(length, 0);
    ctx.lineTo(0, halfBase);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, 0, length, 0);
    g.addColorStop(0, rgba(PAL.fireWhite, 0.95 * f));
    g.addColorStop(0.4, rgba(PAL.fireCore, 0.62 * f));
    g.addColorStop(1, rgba(PAL.fire, 0));
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();
  };
  for (let k = 0; k < 4; k += 1) drawRay((k * Math.PI) / 2, len, 7.2);
  for (let k = 0; k < 4; k += 1) drawRay(((k * Math.PI) / 2) + Math.PI / 4, len * 0.58, 4.4);
  // 白热核心
  const core = ctx.createRadialGradient(0, 0, 0, 0, 0, 46);
  core.addColorStop(0, rgba(PAL.fireWhite, 0.96 * f));
  core.addColorStop(0.5, rgba(PAL.fireCore, 0.62 * f));
  core.addColorStop(1, rgba(PAL.fireCore, 0));
  ctx.fillStyle = core;
  circlePath(ctx, 0, 0, 46);
  ctx.fill();
  ctx.restore();
}

function paintExplosionFireball(
  ctx: CanvasRenderingContext2D,
  spec: ExplosionFrameSpec,
  p: number,
): void {
  const R = spec.fireRadius;
  const inten = clamp01(spec.intensity);
  if (R <= 0 || inten <= 0.01) return;

  // 外层热晕
  const glowR = R * 1.26 + 6;
  const glow = ctx.createRadialGradient(0, 0, R * 0.2, 0, 0, glowR);
  glow.addColorStop(0, rgba(PAL.fireCore, 0.5 * inten));
  glow.addColorStop(0.36, rgba(PAL.fire, 0.34 * inten));
  glow.addColorStop(0.72, rgba(PAL.fireDeep, 0.16 * inten));
  glow.addColorStop(1, rgba(PAL.fireDeep, 0));
  ctx.fillStyle = glow;
  circlePath(ctx, 0, 0, glowR);
  ctx.fill();

  // 主体火球（偏左上受光）：中前段保持高不透明度，避免背后的烟团透出形成暗斑
  const coreA = clamp01(inten * 2.2);
  const core = ctx.createRadialGradient(-R * 0.16, -R * 0.2, R * 0.04, 0, 0, R);
  core.addColorStop(0, rgba(PAL.fireWhite, coreA));
  core.addColorStop(0.2, rgba(PAL.fireCore, coreA));
  core.addColorStop(0.46, rgba(PAL.fireHot, coreA));
  core.addColorStop(0.72, rgba(PAL.fire, 0.96 * coreA));
  core.addColorStop(0.9, rgba(PAL.fireDeep, 0.9 * coreA));
  core.addColorStop(1, rgba(PAL.fireDeep, 0.55 * coreA));
  ctx.fillStyle = core;
  circlePath(ctx, 0, 0, R);
  ctx.fill();

  // 白热中心
  const hot = ctx.createRadialGradient(-R * 0.1, -R * 0.12, 0, 0, 0, R * 0.56);
  hot.addColorStop(0, rgba(PAL.fireWhite, 0.95 * inten));
  hot.addColorStop(0.5, rgba(PAL.fireCore, 0.6 * inten));
  hot.addColorStop(1, rgba(PAL.fireHot, 0));
  ctx.fillStyle = hot;
  circlePath(ctx, 0, 0, R * 0.56);
  ctx.fill();

  // 10 个翻卷火球瓣（用叠加混合只提亮不压暗，形成翻滚的亮焰团，避免出现暗斑）
  const lobeRng = mulberry32(BASE_EXPLOSION_ART.seed + 505);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 10; i += 1) {
    const a = (i / 10) * TAU + (lobeRng() - 0.5) * 0.36;
    const d = R * (0.34 + 0.2 * lobeRng());
    const lr = R * (0.34 + 0.14 * lobeRng());
    const px = Math.cos(a) * d;
    const py = Math.sin(a) * d;
    const lg = ctx.createRadialGradient(px - lr * 0.14, py - lr * 0.18, lr * 0.05, px, py, lr);
    lg.addColorStop(0, rgba(PAL.fireCore, 0.36 * inten));
    lg.addColorStop(0.42, rgba(PAL.fireHot, 0.22 * inten));
    lg.addColorStop(0.78, rgba(PAL.fire, 0.1 * inten));
    lg.addColorStop(1, rgba(PAL.fire, 0));
    ctx.fillStyle = lg;
    circlePath(ctx, px, py, lr);
    ctx.fill();
  }
  ctx.restore();

  // 12 向爆裂尖刺（每 3 条一长一短，向外拖出火舌）
  const spikeRng = mulberry32(BASE_EXPLOSION_ART.seed + 606);
  for (let k = 0; k < 12; k += 1) {
    const a = (k * TAU) / 12 + (spikeRng() - 0.5) * 0.13 + 0.05;
    const long = k % 3 === 0;
    const len = Math.min(236, R * (long ? 1.16 + 0.12 * spikeRng() : 0.94 + 0.12 * spikeRng()));
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const nx = -sa;
    const ny = ca;
    const bx = ca * R * 0.48;
    const by = sa * R * 0.48;
    const halfW = R * (long ? 0.15 : 0.11);
    ctx.beginPath();
    ctx.moveTo(bx + nx * halfW, by + ny * halfW);
    ctx.lineTo(ca * len, sa * len);
    ctx.lineTo(bx - nx * halfW, by - ny * halfW);
    ctx.closePath();
    const sg = ctx.createLinearGradient(ca * R * 0.3, sa * R * 0.3, ca * len, sa * len);
    sg.addColorStop(0, rgba(PAL.fireCore, 0.94 * inten));
    sg.addColorStop(0.45, rgba(PAL.fire, 0.76 * inten));
    sg.addColorStop(1, rgba(PAL.fireDeep, 0));
    ctx.fillStyle = sg;
    ctx.fill();
  }

  // 火球内的精密热环（8 段 + 12 段，延续刻度环语言）
  ctx.save();
  ctx.lineCap = 'round';
  for (let k = 0; k < 8; k += 1) {
    const c = (k * Math.PI) / 4;
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.52, c - 13 * DEG, c + 13 * DEG);
    ctx.strokeStyle = rgba(PAL.fireWhite, 0.48 * inten);
    ctx.lineWidth = 2.4;
    ctx.stroke();
  }
  for (let k = 0; k < 12; k += 1) {
    const c = (k * Math.PI) / 6 + Math.PI / 12;
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.77, c - 7 * DEG, c + 7 * DEG);
    ctx.strokeStyle = rgba(PAL.goldLight, 0.34 * inten);
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }
  ctx.restore();

  // 后期余烬裂纹（p > 0.45 时在烟化火球内显现）
  if (p > 0.45) {
    const crackRng = mulberry32(BASE_EXPLOSION_ART.seed + 707);
    const fade = clamp01((p - 0.45) / 0.2);
    for (let k = 0; k < 6; k += 1) {
      let a = (k * TAU) / 6 + (crackRng() - 0.5) * 0.4 + 0.2;
      let r = R * 0.08;
      const pts: Array<[number, number]> = [[Math.cos(a) * r, Math.sin(a) * r]];
      const steps = 4;
      const maxR = R * (0.7 + 0.2 * crackRng());
      for (let s = 1; s <= steps; s += 1) {
        r = lerp(R * 0.08, maxR, s / steps);
        a += (crackRng() - 0.5) * 0.28;
        pts.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      const path = (): void => {
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
      };
      path();
      ctx.strokeStyle = rgba(PAL.fire, 0.24 * inten * fade);
      ctx.lineWidth = 8;
      ctx.stroke();
      path();
      ctx.strokeStyle = rgba(PAL.ember, 0.82 * inten * fade);
      ctx.lineWidth = 2.8;
      ctx.stroke();
      path();
      ctx.strokeStyle = rgba(PAL.fireCore, 0.78 * inten * fade);
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    }
  }
}

function paintExplosionSparks(
  ctx: CanvasRenderingContext2D,
  spec: ExplosionFrameSpec,
  p: number,
): void {
  const weight = clamp01(spec.debris);
  if (weight <= 0.02) return;
  const rng = mulberry32(BASE_EXPLOSION_ART.seed + 202);
  const colors = [PAL.fireWhite, PAL.fireCore, PAL.fireHot, PAL.fire];
  for (let i = 0; i < 54; i += 1) {
    const angle = rng() * TAU;
    const delay = rng() * 0.14;
    const start = 34 + rng() * 42;
    const travel = 132 + rng() * 66;
    const size = 1.6 + rng() * 2.2;
    const streak = 9 + rng() * 20;
    const color = colors[i % colors.length];
    if (p <= delay) continue;
    const local = clamp01((p - delay) / (1 - delay));
    const e = easeOutCubic(local);
    const dist = start + (travel - start) * e;
    const fade = clamp01(1 - Math.max(0, p - 0.08) / 0.86) * weight;
    if (fade <= 0.02) continue;
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    const tail = dist - streak * (0.45 + 0.55 * (1 - local));
    ctx.save();
    ctx.globalAlpha *= fade;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ca * tail, sa * tail);
    ctx.lineTo(ca * dist, sa * dist);
    ctx.strokeStyle = rgba(color, 0.9);
    ctx.lineWidth = size * (0.7 + 0.5 * (1 - p));
    ctx.stroke();
    circlePath(ctx, ca * dist, sa * dist, size * 0.92);
    ctx.fillStyle = rgba(PAL.fireWhite, 0.95);
    ctx.fill();
    ctx.restore();
  }
}

function paintExplosionDebris(
  ctx: CanvasRenderingContext2D,
  spec: ExplosionFrameSpec,
  p: number,
): void {
  const weight = clamp01(spec.debris);
  if (weight <= 0.02) return;
  const rng = mulberry32(BASE_EXPLOSION_ART.seed + 101);
  for (let i = 0; i < 22; i += 1) {
    const angle = (i / 22) * TAU + (rng() - 0.5) * 0.34;
    const delay = rng() * 0.12;
    const start = 24 + rng() * 34;
    const travel = 158 + rng() * 62;
    const size = 5.4 + rng() * 6.8;
    const spin = (rng() - 0.5) * 9;
    const rot0 = rng() * TAU;
    const kind = i % 4;
    if (p <= delay) continue;
    const local = clamp01((p - delay) / (1 - delay));
    const e = easeOutCubic(local);
    const dist = start + (travel - start) * e;
    const fadeOut = p > 0.8 ? clamp01(1 - (p - 0.8) / 0.2) : 1;
    const fade = fadeOut * weight;
    if (fade <= 0.02) continue;
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    const px = ca * dist;
    const py = sa * dist;
    const rot = rot0 + spin * local;
    const scaleSize = size * (1 - 0.2 * p);

    ctx.save();
    ctx.globalAlpha *= fade;
    // 拖尾
    const tail = Math.max(start, dist - 24 - 10 * (1 - local));
    ctx.beginPath();
    ctx.moveTo(ca * tail, sa * tail);
    ctx.lineTo(px, py);
    ctx.strokeStyle = rgba(kind === 2 ? PAL.ember : PAL.fire, 0.24);
    ctx.lineWidth = scaleSize * 0.36;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.translate(px, py);
    ctx.rotate(rot);
    ctx.lineJoin = 'miter';

    if (kind === 0) {
      // 结构钢板
      chamferBoxPath(ctx, 0, 0, scaleSize, scaleSize * 0.62, scaleSize * 0.3);
      ctx.fillStyle = PAL.structure;
      ctx.fill();
      ctx.strokeStyle = PAL.seam;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-scaleSize * 0.56, -scaleSize * 0.26);
      ctx.lineTo(scaleSize * 0.36, -scaleSize * 0.26);
      ctx.strokeStyle = rgba(PAL.mechanicalLight, 0.82);
      ctx.lineWidth = 1.4;
      ctx.stroke();
    } else if (kind === 1) {
      // 陶瓷装甲片
      chamferBoxPath(ctx, 0, 0, scaleSize * 0.86, scaleSize * 0.58, scaleSize * 0.26);
      const g = ctx.createLinearGradient(0, -scaleSize * 0.6, 0, scaleSize * 0.6);
      g.addColorStop(0, PAL.ceramic);
      g.addColorStop(0.55, PAL.ceramicShade);
      g.addColorStop(1, PAL.mechanicalLight);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = PAL.seam;
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-scaleSize * 0.45, -scaleSize * 0.25);
      ctx.lineTo(scaleSize * 0.34, -scaleSize * 0.25);
      ctx.strokeStyle = rgba(PAL.highlight, 0.85);
      ctx.lineWidth = 1.3;
      ctx.stroke();
    } else if (kind === 2) {
      // 机械蓝灰碎片（单边被烧红）
      const pts: Array<[number, number]> = [
        [-scaleSize * 0.85, -scaleSize * 0.45],
        [scaleSize * 0.7, -scaleSize * 0.58],
        [scaleSize * 0.92, scaleSize * 0.2],
        [scaleSize * 0.1, scaleSize * 0.66],
        [-scaleSize * 0.72, scaleSize * 0.42],
      ];
      polygonPath(ctx, pts);
      ctx.fillStyle = PAL.mechanical;
      ctx.fill();
      ctx.strokeStyle = PAL.seam;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(scaleSize * 0.68, -scaleSize * 0.54);
      ctx.lineTo(scaleSize * 0.88, scaleSize * 0.18);
      ctx.strokeStyle = rgba(PAL.ember, 0.95);
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-scaleSize * 0.52, -scaleSize * 0.26);
      ctx.lineTo(scaleSize * 0.34, -scaleSize * 0.34);
      ctx.strokeStyle = rgba(PAL.mechanicalLight, 0.85);
      ctx.lineWidth = 1.2;
      ctx.stroke();
    } else {
      // 警戒黄斜纹残片
      chamferBoxPath(ctx, 0, 0, scaleSize * 0.95, scaleSize * 0.44, scaleSize * 0.22);
      ctx.fillStyle = PAL.goldShade;
      ctx.fill();
      ctx.save();
      chamferBoxPath(ctx, 0, 0, scaleSize * 0.95, scaleSize * 0.44, scaleSize * 0.22);
      ctx.clip();
      ctx.strokeStyle = rgba(PAL.structure, 0.88);
      ctx.lineWidth = scaleSize * 0.26;
      for (const ox of [-scaleSize * 0.5, 0, scaleSize * 0.5]) {
        ctx.beginPath();
        ctx.moveTo(ox - scaleSize * 0.3, -scaleSize * 0.6);
        ctx.lineTo(ox + scaleSize * 0.3, scaleSize * 0.6);
        ctx.stroke();
      }
      ctx.restore();
      chamferBoxPath(ctx, 0, 0, scaleSize * 0.95, scaleSize * 0.44, scaleSize * 0.22);
      ctx.strokeStyle = PAL.seam;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();
  }
}

/**
 * 绘制基地摧毁爆炸的指定帧（512 坐标系，中心为原点）。
 * 帧序号 0–7 越界自动夹紧；全部图元严格落在 512 帧内并保留安全边。
 */
export function paintBaseExplosionFrame(
  ctx: CanvasRenderingContext2D,
  frameIndex: number,
  options: BaseExplosionPaintOptions = {},
): void {
  const count = BASE_EXPLOSION_ART.frameCount;
  const idx = Math.max(0, Math.min(count - 1, Math.round(Number.isFinite(frameIndex) ? frameIndex : 0)));
  const spec = BASE_EXPLOSION_ART.frames[idx];
  const p = explosionFrameProgress(idx);
  const scale = options.scale ?? 1;
  const cx = options.centerX ?? BASE_EXPLOSION_ART.anchor.x;
  const cy = options.centerY ?? BASE_EXPLOSION_ART.anchor.y;
  const alpha = clamp01(options.alpha ?? 1);
  if (alpha <= 0) return;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.globalAlpha *= alpha;

  paintExplosionBackSmoke(ctx, spec, p, true);
  paintExplosionFlashHalo(ctx, spec);
  paintExplosionShockwave(ctx, spec);
  paintExplosionFireball(ctx, spec, p);
  paintExplosionBackSmoke(ctx, spec, p, false);
  paintExplosionFlashRays(ctx, spec);
  paintExplosionSparks(ctx, spec, p);
  paintExplosionDebris(ctx, spec, p);

  ctx.restore();
}

/** 渲染单帧透明底爆炸贴图画布（默认 512 × 512） */
export function renderBaseExplosionFrameCanvas(
  frameIndex: number,
  pixelSize = BASE_EXPLOSION_ART.frameSize,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  paintBaseExplosionFrame(ctx, frameIndex, {
    centerX: pixelSize / 2,
    centerY: pixelSize / 2,
    scale: pixelSize / BASE_EXPLOSION_ART.frameSize,
  });
  return canvas;
}

/** 渲染 4 × 2 爆炸图集（默认 2048 × 1024，每帧 512 × 512） */
export function renderBaseExplosionAtlasCanvas(frameSize = BASE_EXPLOSION_ART.frameSize): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = frameSize * BASE_EXPLOSION_ART.cols;
  canvas.height = frameSize * BASE_EXPLOSION_ART.rows;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  for (let i = 0; i < BASE_EXPLOSION_ART.frameCount; i += 1) {
    const rect = explosionFrameRect(i);
    const scale = frameSize / BASE_EXPLOSION_ART.frameSize;
    ctx.drawImage(
      renderBaseExplosionFrameCanvas(i, frameSize),
      rect.x * scale,
      rect.y * scale,
    );
  }
  return canvas;
}

/* ───────────────────────── 殉爆焦痕 512 × 512 ───────────────────────── */

export interface BaseScorchPaintOptions {
  /** 焦痕中心像素 X；缺省 256 */
  centerX?: number;
  centerY?: number;
  /** 缩放：1 = 512 贴图尺寸 */
  scale?: number;
  rotation?: number;
  alpha?: number;
  /** 裂缝余温 0–1（默认 0.75；0 为完全冷却的焦黑） */
  heat?: number;
}

/**
 * 绘制殉爆焦痕贴花（512 坐标系，中心为原点）：
 * 放射状炭黑冲击痕 + 14 道烧灼楔形 + 11 条放射裂纹（5 条带余温）+ 切角残片 + 中心炭核。
 */
export function paintBaseExplosionScorch(ctx: CanvasRenderingContext2D, options: BaseScorchPaintOptions = {}): void {
  const scale = options.scale ?? 1;
  const cx = options.centerX ?? BASE_SCORCH_ART.anchor.x;
  const cy = options.centerY ?? BASE_SCORCH_ART.anchor.y;
  const alpha = clamp01(options.alpha ?? 1);
  const heat = clamp01(options.heat ?? 0.75);
  if (alpha <= 0) return;

  ctx.save();
  ctx.translate(cx, cy);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.scale(scale, scale);
  ctx.globalAlpha *= alpha;

  // 1. 外圈烟熏底
  const stain = ctx.createRadialGradient(0, 0, 10, 0, 0, 238);
  stain.addColorStop(0, rgba(PAL.scorch, 0.94));
  stain.addColorStop(0.46, rgba(PAL.char, 0.88));
  stain.addColorStop(0.76, rgba(PAL.scorch, 0.62));
  stain.addColorStop(0.92, rgba(PAL.ash, 0.22));
  stain.addColorStop(1, rgba(PAL.ash, 0));
  ctx.fillStyle = stain;
  circlePath(ctx, 0, 0, 238);
  ctx.fill();

  // 2. 不规则炭黑溅射轮廓
  const rng = mulberry32(BASE_SCORCH_ART.seed);
  const makeSplash = (baseR: number, spread: number, count: number): Array<[number, number]> => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < count; i += 1) {
      const a = (i / count) * TAU;
      const wave = Math.sin(a * 5 + 0.7) * 7 + Math.cos(a * 3 - 0.4) * 6;
      const r = baseR + wave + (rng() - 0.5) * spread;
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    return pts;
  };
  polygonPath(ctx, makeSplash(200, 52, 36));
  ctx.fillStyle = rgba(PAL.scorch, 0.72);
  ctx.fill();
  ctx.strokeStyle = rgba(PAL.seam, 0.55);
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.stroke();
  polygonPath(ctx, makeSplash(164, 44, 30));
  ctx.fillStyle = rgba(PAL.char, 0.86);
  ctx.fill();

  // 3. 14 道放射烧灼楔形
  const wedgeRng = mulberry32(BASE_SCORCH_ART.seed + 11);
  for (let i = 0; i < 14; i += 1) {
    const a = (i / 14) * TAU + (wedgeRng() - 0.5) * 0.22;
    const len = 168 + wedgeRng() * 64;
    const halfOuter = 0.075 + wedgeRng() * 0.075;
    const halfInner = 0.03;
    const pts: Array<[number, number]> = [
      [Math.cos(a - halfInner) * 38, Math.sin(a - halfInner) * 38],
      [Math.cos(a - halfOuter) * len, Math.sin(a - halfOuter) * len],
      [Math.cos(a + halfOuter) * len, Math.sin(a + halfOuter) * len],
      [Math.cos(a + halfInner) * 38, Math.sin(a + halfInner) * 38],
    ];
    const g = ctx.createRadialGradient(0, 0, 36, 0, 0, len);
    g.addColorStop(0, rgba(PAL.scorch, 0.62));
    g.addColorStop(0.65, rgba(PAL.scorch, 0.42));
    g.addColorStop(1, rgba(PAL.scorch, 0));
    polygonPath(ctx, pts);
    ctx.fillStyle = g;
    ctx.fill();
  }

  // 4. 灰烬拖痕
  const ashRng = mulberry32(BASE_SCORCH_ART.seed + 23);
  for (let i = 0; i < 12; i += 1) {
    const a = ashRng() * TAU;
    const r0 = 96 + ashRng() * 36;
    const r1 = Math.min(228, r0 + 54 + ashRng() * 44);
    const bend = (ashRng() - 0.5) * 0.28;
    const midA = a + bend;
    const midR = (r0 + r1) / 2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    ctx.quadraticCurveTo(Math.cos(midA) * midR, Math.sin(midA) * midR, Math.cos(a) * r1, Math.sin(a) * r1);
    ctx.strokeStyle = rgba(PAL.ceramicShade, 0.11 + ashRng() * 0.07);
    ctx.lineWidth = 2.4 + ashRng() * 4;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  // 5. 放射裂纹（11 条，其中 5 条保留余温）
  const crackRng = mulberry32(BASE_SCORCH_ART.seed + 37);
  const emberCracks = BASE_SCORCH_ART.emberCrackCount;
  for (let i = 0; i < BASE_SCORCH_ART.crackCount; i += 1) {
    let a = (i / BASE_SCORCH_ART.crackCount) * TAU + (crackRng() - 0.5) * 0.26 + 0.12;
    const total = 128 + crackRng() * 94;
    const steps = 5;
    const pts: Array<[number, number]> = [[Math.cos(a) * 24, Math.sin(a) * 24]];
    for (let s = 1; s <= steps; s += 1) {
      const r = lerp(24, total, s / steps);
      a += (crackRng() - 0.5) * 0.24;
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    const path = (): void => {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let k = 1; k < pts.length; k += 1) ctx.lineTo(pts[k][0], pts[k][1]);
    };
    ctx.save();
    ctx.lineJoin = 'miter';
    ctx.lineCap = 'round';
    path();
    ctx.strokeStyle = rgba(PAL.seam, 0.94);
    ctx.lineWidth = 6.2;
    ctx.stroke();
    path();
    ctx.strokeStyle = rgba('#03060C', 0.95);
    ctx.lineWidth = 3.4;
    ctx.stroke();
    if (i < emberCracks && heat > 0.01) {
      path();
      ctx.strokeStyle = rgba(PAL.ember, 0.22 * heat);
      ctx.lineWidth = 10;
      ctx.stroke();
      path();
      ctx.strokeStyle = rgba(PAL.ember, 0.86 * heat);
      ctx.lineWidth = 2.5;
      ctx.stroke();
      path();
      ctx.strokeStyle = rgba(PAL.fireCore, 0.86 * heat);
      ctx.lineWidth = 1.1;
      ctx.stroke();
    } else {
      // 冷裂纹边缘的细亮棱
      ctx.save();
      ctx.translate(1.2, 1.2);
      path();
      ctx.strokeStyle = rgba(PAL.mechanicalLight, 0.3);
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  // 6. 中心炭核与余温
  const core = ctx.createRadialGradient(-8, -10, 4, 0, 0, 78);
  core.addColorStop(0, rgba('#05070C', 0.98));
  core.addColorStop(0.55, rgba(PAL.char, 0.92));
  core.addColorStop(0.86, rgba(PAL.scorch, 0.55));
  core.addColorStop(1, rgba(PAL.scorch, 0));
  ctx.fillStyle = core;
  circlePath(ctx, 0, 0, 78);
  ctx.fill();
  if (heat > 0.01) {
    const warm = ctx.createRadialGradient(0, 0, 2, 0, 0, 56);
    warm.addColorStop(0, rgba(PAL.ember, 0.4 * heat));
    warm.addColorStop(0.5, rgba(PAL.fireDeep, 0.22 * heat));
    warm.addColorStop(1, rgba(PAL.fireDeep, 0));
    ctx.fillStyle = warm;
    circlePath(ctx, 0, 0, 56);
    ctx.fill();
    // 炭核内 6 段余烬弧
    ctx.save();
    ctx.lineCap = 'round';
    for (let k = 0; k < 6; k += 1) {
      const c = (k * Math.PI) / 3 + 0.4;
      ctx.beginPath();
      ctx.arc(0, 0, 38, c - 18 * DEG, c + 18 * DEG);
      ctx.strokeStyle = rgba(PAL.ember, 0.62 * heat);
      ctx.lineWidth = 3.2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 38, c - 11 * DEG, c + 11 * DEG);
      ctx.strokeStyle = rgba(PAL.fireCore, 0.78 * heat);
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    ctx.restore();
  }

  // 7. 切角残片（14 块：结构钢 / 陶瓷 / 警戒黄）
  const shardRng = mulberry32(BASE_SCORCH_ART.seed + 53);
  for (let i = 0; i < BASE_SCORCH_ART.shardCount; i += 1) {
    const a = (i / BASE_SCORCH_ART.shardCount) * TAU + (shardRng() - 0.5) * 0.45;
    const dist = 112 + shardRng() * 96;
    const size = 5.2 + shardRng() * 6.4;
    const rot = shardRng() * TAU;
    const kind = i % 3;
    const px = Math.cos(a) * dist;
    const py = Math.sin(a) * dist;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(rot);
    // 落影
    ctx.save();
    ctx.translate(2.2, 2.8);
    chamferBoxPath(ctx, 0, 0, size, size * 0.6, size * 0.28);
    ctx.fillStyle = rgba(PAL.seam, 0.45);
    ctx.fill();
    ctx.restore();
    chamferBoxPath(ctx, 0, 0, size, size * 0.6, size * 0.28);
    if (kind === 0) {
      ctx.fillStyle = PAL.structure;
      ctx.fill();
      ctx.strokeStyle = PAL.seam;
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-size * 0.56, -size * 0.24);
      ctx.lineTo(size * 0.34, -size * 0.24);
      ctx.strokeStyle = rgba(PAL.mechanicalLight, 0.78);
      ctx.lineWidth = 1.2;
      ctx.stroke();
    } else if (kind === 1) {
      ctx.fillStyle = PAL.ceramicShade;
      ctx.fill();
      ctx.strokeStyle = PAL.seam;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-size * 0.48, -size * 0.24);
      ctx.lineTo(size * 0.34, -size * 0.24);
      ctx.strokeStyle = rgba(PAL.highlight, 0.72);
      ctx.lineWidth = 1.2;
      ctx.stroke();
    } else {
      ctx.fillStyle = PAL.goldShade;
      ctx.fill();
      ctx.save();
      chamferBoxPath(ctx, 0, 0, size, size * 0.6, size * 0.28);
      ctx.clip();
      ctx.strokeStyle = rgba(PAL.structure, 0.86);
      ctx.lineWidth = size * 0.28;
      for (const ox of [-size * 0.55, 0, size * 0.55]) {
        ctx.beginPath();
        ctx.moveTo(ox - size * 0.34, -size * 0.7);
        ctx.lineTo(ox + size * 0.34, size * 0.7);
        ctx.stroke();
      }
      ctx.restore();
      chamferBoxPath(ctx, 0, 0, size, size * 0.6, size * 0.28);
      ctx.strokeStyle = PAL.seam;
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }
    ctx.restore();
  }

  // 8. 细碎灰烬颗粒
  const fleckRng = mulberry32(BASE_SCORCH_ART.seed + 71);
  for (let i = 0; i < 46; i += 1) {
    const a = fleckRng() * TAU;
    const r = 66 + fleckRng() * 166;
    const size = 1 + fleckRng() * 2.2;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    circlePath(ctx, px, py, size);
    ctx.fillStyle = i % 4 === 0 ? rgba(PAL.smokeLight, 0.34) : rgba(PAL.scorch, 0.62);
    ctx.fill();
  }

  // 9. 余温火星（集中在 40–150 px 内）
  if (heat > 0.01) {
    const emberRng = mulberry32(BASE_SCORCH_ART.seed + 89);
    for (let i = 0; i < 20; i += 1) {
      const a = emberRng() * TAU;
      const r = 34 + emberRng() * 120;
      const size = 1.1 + emberRng() * 1.5;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      const g = ctx.createRadialGradient(px, py, 0, px, py, size * 3.4);
      g.addColorStop(0, rgba(PAL.fireCore, 0.9 * heat));
      g.addColorStop(0.45, rgba(PAL.ember, 0.55 * heat));
      g.addColorStop(1, rgba(PAL.ember, 0));
      ctx.fillStyle = g;
      circlePath(ctx, px, py, size * 3.4);
      ctx.fill();
    }
  }

  ctx.restore();
}

/** 渲染透明底殉爆焦痕画布（默认 512 × 512） */
export function renderBaseExplosionScorchCanvas(pixelSize = BASE_SCORCH_ART.textureSize): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  paintBaseExplosionScorch(ctx, {
    centerX: pixelSize / 2,
    centerY: pixelSize / 2,
    scale: pixelSize / BASE_SCORCH_ART.textureSize,
  });
  return canvas;
}
