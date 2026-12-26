/**
 * 基地受击与爆炸程序化贴图层（Canvas 2D）
 *
 * 与 baseFxArtModel 的建模数据一一对应，沿用基地 / 坦克受击同一套「精密沙盘」视觉语言：
 * 实色填充 + 内侧倒角高光 + 深缝描边；只有辉光、烟尘、余烬与焦痕使用柔和径向渐变。
 *
 * 提供以下绘制 API：
 * - paintBaseHitImpact：基地受击爆点（penetrate 击穿 / deflect 未击穿偏转，按阵营着色反应堆外泄弧与警戒斜纹残片）；
 * - paintBaseTurretBurst：炮塔被毁爆点（火球 + 飞出的八角切面炮房顶盖 + 齿环弧段 + 破片）；
 * - paintBaseBreach：受损阶段跃迁（装甲崩落 + 八段冲击环 + 烟团 + 余烬 + 阵营色电弧，程序化进度驱动）；
 * - paintBaseExplosionFrame：基地摧毁爆炸指定帧（512 坐标系，8 帧翻转书）；
 * - paintBaseExplosionScorch：殉爆焦痕贴花（512 坐标系，heat 控制裂缝余温）；
 * - renderBaseFxSpriteCanvas / renderBaseExplosionFrameCanvas / renderBaseExplosionAtlasCanvas /
 *   renderBaseExplosionScorchCanvas / renderBaseFxSheetCanvas：浏览器环境渲染透明底 RGBA 画布（供烘焙与预览）。
 *
 * 只引用本目录 ./baseFxArtModel 与 ../base 类型，不触碰游戏层 / 渲染层 / 音频。
 */

import type { BaseSide } from '../base';
import {
  BASE_BREACH_STATES,
  BASE_EXPLOSION_ANCHOR,
  BASE_EXPLOSION_COLS,
  BASE_EXPLOSION_FRAME_COUNT,
  BASE_EXPLOSION_FRAME_SIZE,
  BASE_EXPLOSION_FRAMES,
  BASE_EXPLOSION_MAX_RADIUS,
  BASE_EXPLOSION_ROWS,
  BASE_EXPLOSION_SEED,
  BASE_EXPLOSION_SPEC,
  BASE_FX_ANCHOR,
  BASE_FX_FACTIONS,
  BASE_FX_MASTER_SIZE,
  BASE_FX_PALETTE,
  BASE_FX_SPRITES,
  BASE_FX_TEXTURE_SCALE,
  BASE_FX_TEXTURE_SIZE,
  BASE_HIT_IMPACTS,
  BASE_SCORCH_ANCHOR,
  BASE_SCORCH_CRACK_COUNT,
  BASE_SCORCH_HOT_CRACK_COUNT,
  BASE_SCORCH_SEED,
  BASE_SCORCH_SHARD_COUNT,
  BASE_SCORCH_SIZE,
  BASE_TURRET_BURST,
  baseExplosionFrameProgress,
  baseExplosionFrameRect,
  type BaseFxBreachLevel,
  type BaseFxHitKind,
  type BaseFxHitSpriteKey,
  type BaseFxSpriteKey,
  type BaseFxVec2,
} from './baseFxArtModel';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const P = BASE_FX_PALETTE;

export const BASE_FX_TEXTURE_META = {
  masterSize: BASE_FX_MASTER_SIZE,
  anchor: { x: BASE_FX_ANCHOR[0], y: BASE_FX_ANCHOR[1] },
  pixels: BASE_FX_TEXTURE_SIZE,
  scale: BASE_FX_TEXTURE_SCALE,
  explosionFrameSize: BASE_EXPLOSION_FRAME_SIZE,
  explosionAnchor: { x: BASE_EXPLOSION_ANCHOR[0], y: BASE_EXPLOSION_ANCHOR[1] },
  explosionAtlas: {
    width: BASE_EXPLOSION_SPEC.atlasWidth,
    height: BASE_EXPLOSION_SPEC.atlasHeight,
    cols: BASE_EXPLOSION_COLS,
    rows: BASE_EXPLOSION_ROWS,
  },
  scorchSize: BASE_SCORCH_SIZE,
  scorchAnchor: { x: BASE_SCORCH_ANCHOR[0], y: BASE_SCORCH_ANCHOR[1] },
} as const;

/* ───────────────────────── 基础工具 ───────────────────────── */

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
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

/* ───────────────────────── 路径与笔触 ───────────────────────── */

function circlePath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, TAU);
}

/** 以 (cx, cy) 为中心的 45° 切角矩形路径（装甲瓣 / 破片 / 残片） */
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

function polygonPath(ctx: CanvasRenderingContext2D, pts: ReadonlyArray<BaseFxVec2>): void {
  ctx.beginPath();
  if (pts.length === 0) return;
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

/** 锯齿爆闪轮廓（spikes 个外尖角 + 内凹角交替） */
function burstPoints(
  spikes: number,
  outer: number,
  inner: number,
  phase: number,
  jitter: number,
  rng: () => number,
): Array<BaseFxVec2> {
  const pts: Array<BaseFxVec2> = [];
  const n = spikes * 2;
  for (let i = 0; i < n; i += 1) {
    const a = phase + (i / n) * TAU;
    const base = i % 2 === 0 ? outer : inner;
    const r = Math.max(0.2, base * (1 + (rng() - 0.5) * jitter));
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return pts;
}

/** 分段圆环（基地「八段式」语言：n 段等张角弧线，中心相位 phase） */
function strokeSegmentedRing(
  ctx: CanvasRenderingContext2D,
  radius: number,
  segments: number,
  spanDeg: number,
  width: number,
  phase: number,
  stroke: string,
  cap: CanvasLineCap = 'butt',
): void {
  const pitch = TAU / Math.max(1, segments);
  const half = (spanDeg * DEG) / 2;
  ctx.save();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = Math.max(0.2, width);
  ctx.lineCap = cap;
  for (let i = 0; i < segments; i += 1) {
    const center = phase + i * pitch;
    ctx.beginPath();
    ctx.arc(0, 0, radius, center - half, center + half);
    ctx.stroke();
  }
  ctx.restore();
}

/** 三层描边的分段环：深色底衬 → 主色 → 内侧高光（实色 + 深缝语言） */
function paintSegmentedRing(
  ctx: CanvasRenderingContext2D,
  radius: number,
  segments: number,
  spanDeg: number,
  width: number,
  phase: number,
  deep: string,
  main: string,
  light: string,
  alpha = 1,
): void {
  if (alpha <= 0.002) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  strokeSegmentedRing(ctx, radius, segments, spanDeg, width + 2.2, phase, deep);
  strokeSegmentedRing(ctx, radius, segments, spanDeg, width, phase, main);
  if (light && width > 1.6) {
    strokeSegmentedRing(ctx, radius, segments, Math.max(4, spanDeg * 0.86), Math.max(0.7, width * 0.32), phase, light);
  }
  ctx.restore();
}

/** 径向柔光圆（辉光 / 闪光 / 热晕） */
function paintRadialGlow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  stops: ReadonlyArray<readonly [number, string]>,
): void {
  if (radius <= 0) return;
  const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
  for (const [offset, color] of stops) g.addColorStop(offset, color);
  ctx.fillStyle = g;
  circlePath(ctx, x, y, radius);
  ctx.fill();
}

/** 烟团（深蓝灰径向渐变，基地美术同源） */
function paintSmokePuff(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  alpha: number,
  light: string = P.smokeLight,
  deep: string = P.smokeDeep,
): void {
  if (radius <= 0.2 || alpha <= 0.004) return;
  const g = ctx.createRadialGradient(x, y, radius * 0.08, x, y, radius);
  g.addColorStop(0, rgba(light, alpha));
  g.addColorStop(0.55, rgba(deep, alpha * 0.78));
  g.addColorStop(1, rgba(deep, 0));
  ctx.fillStyle = g;
  circlePath(ctx, x, y, radius);
  ctx.fill();
}

/** 发光余烬点：柔光晕 + 实心亮核 */
function paintEmberDot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
  alpha: number,
): void {
  if (radius <= 0.1 || alpha <= 0.004) return;
  paintRadialGlow(ctx, x, y, radius * 3.4, [
    [0, rgba('#FDBA74', 0.85 * alpha)],
    [0.4, rgba(P.ember, 0.42 * alpha)],
    [1, rgba(P.ember, 0)],
  ]);
  ctx.fillStyle = rgba(color, alpha);
  circlePath(ctx, x, y, radius);
  ctx.fill();
}

/** 切角破片：实色填充 + 内倒角高光 + 深缝描边 */
function paintChamferShard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  halfW: number,
  halfH: number,
  cut: number,
  rotation: number,
  fill: string,
  seamWidth = 1.5,
  highlightAlpha = 0.4,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  chamferBoxPath(ctx, 0, 0, halfW, halfH, cut);
  ctx.fillStyle = fill;
  ctx.fill();
  chamferBoxPath(ctx, 0, 0, Math.max(0.5, halfW - 1.1), Math.max(0.5, halfH - 1.1), Math.max(0, cut - 0.7));
  ctx.strokeStyle = rgba(P.highlight, highlightAlpha);
  ctx.lineWidth = 1.05;
  ctx.stroke();
  chamferBoxPath(ctx, 0, 0, halfW, halfH, cut);
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = seamWidth;
  ctx.lineJoin = 'miter';
  ctx.stroke();
  ctx.restore();
}

/** 阵营色警戒斜纹残片：识别色底 + 深色斜条 + 深缝描边（与基地警戒环同源） */
function paintHazardShard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  halfW: number,
  halfH: number,
  rotation: number,
  accent: string,
  accentDeep: string,
): void {
  const cut = Math.min(halfW, halfH) * 0.42;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  chamferBoxPath(ctx, 0, 0, halfW, halfH, cut);
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.save();
  chamferBoxPath(ctx, 0, 0, halfW, halfH, cut);
  ctx.clip();
  ctx.strokeStyle = rgba(accentDeep, 0.82);
  ctx.lineWidth = Math.max(1.1, halfH * 0.42);
  const pitch = halfH * 1.35;
  for (let k = -3; k <= 3; k += 1) {
    ctx.beginPath();
    ctx.moveTo(-halfW - halfH, k * pitch - halfH * 0.6);
    ctx.lineTo(halfW + halfH, k * pitch + halfH * 0.6);
    ctx.stroke();
  }
  ctx.restore();
  chamferBoxPath(ctx, 0, 0, halfW, halfH, cut);
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 1.35;
  ctx.lineJoin = 'miter';
  ctx.stroke();
  ctx.restore();
}

/** 火花拖尾：外层柔光 + 内层亮芯 */
function paintSparkStreak(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width: number,
  color: string,
  alpha: number,
  glowColor: string,
): void {
  if (alpha <= 0.004) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = rgba(glowColor, alpha * 0.42);
  ctx.lineWidth = width * 2.1;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.strokeStyle = rgba(color, alpha);
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

/** 折线电弧（反应堆能量外泄 / 电弧：沿给定角度从 r0 到 r1 抖动） */
function buildArcPoints(
  angle: number,
  r0: number,
  r1: number,
  jag: number,
  rng: () => number,
  steps = 5,
): Array<BaseFxVec2> {
  const pts: Array<BaseFxVec2> = [];
  for (let i = 0; i <= steps; i += 1) {
    const k = i / steps;
    const r = lerp(r0, r1, k);
    const jitter = i === 0 || i === steps ? 0 : (rng() - 0.5) * jag;
    const a = angle + jitter;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return pts;
}

/** 三层描边电弧：深色底衬 → 阵营色主弧 → 亮芯 */
function paintEnergyArc(
  ctx: CanvasRenderingContext2D,
  pts: ReadonlyArray<BaseFxVec2>,
  accent: string,
  accentLight: string,
  accentDeep: string,
  width: number,
  alpha: number,
): void {
  if (alpha <= 0.004 || pts.length < 2) return;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const passes: Array<[string, number, number]> = [
    [accentDeep, width + 2.6, alpha * 0.78],
    [accent, width, alpha],
    [accentLight, Math.max(0.6, width * 0.42), alpha],
  ];
  for (const [color, w, a] of passes) {
    polygonOpenPath(ctx, pts);
    ctx.strokeStyle = rgba(color, a);
    ctx.lineWidth = w;
    ctx.stroke();
  }
  ctx.restore();
}

function polygonOpenPath(ctx: CanvasRenderingContext2D, pts: ReadonlyArray<BaseFxVec2>): void {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
}

/* ───────────────────────── 受击爆点：击穿 / 未击穿 ───────────────────────── */

export interface BaseFxPaintOptions {
  /** 绘制中心（目标像素坐标；缺省 = 锚点 × scale） */
  centerX?: number;
  centerY?: number;
  /** 缩放：1 = 128 母版像素，4 = 512 贴图像素 */
  scale?: number;
  /** 旋转弧度（= 炮弹入射方向：从受击点指向基地核心） */
  rotation?: number;
  /** 动画进度 0–1（弹出 / 扩散 / 淡出）；缺省 0 = 峰值帧 */
  progress?: number;
  /** 整体不透明度倍率 0–1（默认 1） */
  alpha?: number;
}

function resolveFxCenter(options: BaseFxPaintOptions, scale: number): { cx: number; cy: number } {
  return {
    cx: options.centerX ?? BASE_FX_ANCHOR[0] * scale,
    cy: options.centerY ?? BASE_FX_ANCHOR[1] * scale,
  };
}

function paintPenetrateLocal(ctx: CanvasRenderingContext2D, side: BaseSide, t: number): void {
  const m = BASE_HIT_IMPACTS.penetrate;
  const f = BASE_FX_FACTIONS[side];
  const rng = mulberry32(0x5eed01);
  const grow = 1 + 0.1 * t;
  const fade = 1 - t * 0.35;

  // 1. 暖色环境辉光
  paintRadialGlow(ctx, 0, 0, 56, [
    [0, rgba(P.fire, 0.34 * fade)],
    [0.5, rgba(P.fireDeep, 0.2 * fade)],
    [1, rgba(P.fireDeep, 0)],
  ]);

  // 2. 八段外圈刻度弧（呼应八角基座 / 八片装甲瓣）
  paintSegmentedRing(
    ctx,
    m.outerRingRadius * (1 + 0.06 * t),
    m.outerRingSegments,
    m.outerRingSpanDeg,
    m.outerRingWidth,
    (22.5 + 45) * DEG,
    P.emberDark,
    P.fireMid,
    P.flash,
    0.95 * (1 - t * 0.5),
  );

  // 3. 四段破甲环（旋转 45° 与八角顶点错开）
  paintSegmentedRing(
    ctx,
    m.ringRadius * grow,
    m.ringSegments,
    m.ringSpanDeg,
    m.ringWidth,
    45 * DEG,
    P.emberDark,
    m.accent,
    P.flash,
    1 - t * 0.3,
  );

  // 4. 阵营色反应堆能量外泄弧（3 道）
  const arcRng = mulberry32(0x5eed11 + (side === 'player' ? 0 : 97));
  for (let i = 0; i < m.energyArcs; i += 1) {
    const angle = (i / m.energyArcs) * TAU + (arcRng() - 0.5) * 0.7;
    const r0 = 15 + arcRng() * 4;
    const r1 = 38 + arcRng() * 12;
    const pts = buildArcPoints(angle, r0, r1, 0.42, arcRng, 5);
    paintEnergyArc(ctx, pts, f.accent, f.accentLight, f.accentDeep, 2.3, 0.95 * (1 - t * 0.35));
  }

  // 5. 锯齿爆闪（11 尖）
  const star = burstPoints(m.spikes, m.burstOuter * (1 + 0.08 * t), m.burstInner, 0.2, 0.18, rng);
  polygonPath(ctx, star);
  const starGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, m.burstOuter * 1.15);
  starGrad.addColorStop(0, P.coreHot);
  starGrad.addColorStop(0.3, P.flash);
  starGrad.addColorStop(0.62, P.fireMid);
  starGrad.addColorStop(1, P.ember);
  ctx.fillStyle = starGrad;
  ctx.fill();
  ctx.strokeStyle = rgba(P.emberDark, 0.88);
  ctx.lineWidth = 1.7;
  ctx.lineJoin = 'miter';
  ctx.stroke();

  // 5.1 内层亮焰星
  const innerStar = burstPoints(m.spikes - 2, m.burstOuter * 0.58, m.burstInner * 0.62, 0.42, 0.14, mulberry32(0x5eed02));
  polygonPath(ctx, innerStar);
  ctx.fillStyle = rgba(P.flash, 0.88 * fade);
  ctx.fill();

  // 6. 破片：5 陶瓷装甲瓣 + 1 机械蓝灰 + 2 阵营色警戒斜纹
  const shardRng = mulberry32(0x5eed21);
  for (let i = 0; i < m.shards; i += 1) {
    const angle = (i / m.shards) * TAU + (shardRng() - 0.5) * 0.5;
    const orbit = 29 + shardRng() * 19 + 7 * t;
    const halfW = 4.6 + shardRng() * 3.6;
    const halfH = halfW * (0.58 + shardRng() * 0.26);
    const rot = angle + (shardRng() - 0.5) * 1.1 + t * (shardRng() - 0.5) * 1.6;
    const x = Math.cos(angle) * orbit;
    const y = Math.sin(angle) * orbit;
    const shardAlpha = clamp01(1 - smoothstep(0.7, 1, t));
    ctx.save();
    ctx.globalAlpha *= shardAlpha;
    if (i === 1 || i === 5) {
      paintHazardShard(ctx, x, y, halfW, halfH, rot, f.accent, f.accentDeep);
    } else if (i === 3) {
      paintChamferShard(ctx, x, y, halfW, halfH, halfW * 0.42, rot, P.mechanicalHi, 1.4, 0.32);
    } else {
      paintChamferShard(ctx, x, y, halfW, halfH, halfW * 0.42, rot, i % 2 === 0 ? P.ceramic : P.ceramicShade, 1.5, 0.46);
    }
    ctx.restore();
  }

  // 7. 熔融火花（14）：向后（-X，朝向攻击者方向）偏置
  const sparkRng = mulberry32(0x5eed31);
  for (let i = 0; i < m.sparks; i += 1) {
    const backBiased = i < 6;
    const angle = backBiased
      ? Math.PI + (sparkRng() - 0.5) * 1.7
      : sparkRng() * TAU;
    const r0 = 18 + sparkRng() * 16 + 6 * t;
    const len = 6 + sparkRng() * 9;
    const r1 = Math.min(58, r0 + len);
    const width = 1.3 + sparkRng() * 1.2;
    const color = i % 3 === 0 ? P.fireLight : i % 3 === 1 ? P.fireMid : P.fire;
    paintSparkStreak(
      ctx,
      Math.cos(angle) * r0,
      Math.sin(angle) * r0,
      Math.cos(angle) * r1,
      Math.sin(angle) * r1,
      width,
      color,
      0.92 * (1 - t * 0.45),
      P.ember,
    );
  }
  // 7.1 零星亮点
  for (let i = 0; i < 6; i += 1) {
    const a = sparkRng() * TAU;
    const r = 22 + sparkRng() * 32 + 5 * t;
    paintEmberDot(ctx, Math.cos(a) * r, Math.sin(a) * r, 1.2 + sparkRng() * 1.1, P.fireLight, 0.9 * (1 - t * 0.5));
  }

  // 8. 白热核心
  paintRadialGlow(ctx, 0, 0, m.coreRadius * 1.9, [
    [0, rgba(P.coreHot, 0.98)],
    [0.34, rgba(P.flash, 0.86)],
    [0.7, rgba(P.fireMid, 0.4 * fade)],
    [1, rgba(P.fireMid, 0)],
  ]);
  ctx.fillStyle = rgba(P.coreHot, 0.96 * fade);
  circlePath(ctx, 0, 0, m.coreRadius * 0.42);
  ctx.fill();
}

function paintDeflectLocal(ctx: CanvasRenderingContext2D, side: BaseSide, t: number): void {
  const m = BASE_HIT_IMPACTS.deflect;
  const f = BASE_FX_FACTIONS[side];
  const rng = mulberry32(0x5eed02);
  const grow = 1 + 0.1 * t;
  const fade = 1 - t * 0.35;

  // 1. 冷色环境辉光
  paintRadialGlow(ctx, 0, 0, 52, [
    [0, rgba(P.deflect, 0.3 * fade)],
    [0.55, rgba(P.deflectDeep, 0.16 * fade)],
    [1, rgba(P.deflectDeep, 0)],
  ]);

  // 2. 八段护盾涟漪外环（细）
  paintSegmentedRing(
    ctx,
    m.outerRingRadius * (1 + 0.06 * t),
    m.outerRingSegments,
    m.outerRingSpanDeg,
    m.outerRingWidth,
    22.5 * DEG,
    P.deflectDeep,
    P.deflectLight,
    P.deflectCore,
    0.85 * (1 - t * 0.55),
  );

  // 3. 八段护盾涟漪主环（与八片装甲瓣同相位）
  paintSegmentedRing(
    ctx,
    m.ringRadius * grow,
    m.ringSegments,
    m.ringSpanDeg,
    m.ringWidth,
    22.5 * DEG,
    P.deflectDeep,
    m.accent,
    P.deflectLight,
    1 - t * 0.3,
  );

  // 3.1 八段间隙上的阵营色刻度（护盾能量节点，区分我方 / 敌方）
  ctx.save();
  ctx.lineCap = 'round';
  ctx.globalAlpha *= 1 - t * 0.4;
  for (let i = 0; i < 8; i += 1) {
    const a = (i * 45) * DEG;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const r0 = m.ringRadius - 4.5;
    const r1 = m.ringRadius + 4.5;
    ctx.beginPath();
    ctx.moveTo(ca * r0, sa * r0);
    ctx.lineTo(ca * r1, sa * r1);
    ctx.strokeStyle = rgba(f.accentDeep, 0.85);
    ctx.lineWidth = 4.2;
    ctx.stroke();
    ctx.strokeStyle = rgba(f.accent, 0.95);
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.strokeStyle = rgba(f.accentLight, 0.9);
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
  ctx.restore();

  // 4. 反向弹开弧（-X 侧两道，朝向攻击者）
  for (let i = 0; i < 2; i += 1) {
    const radius = 27 + i * 8 + 5 * t;
    const span = (i === 0 ? 46 : 32) * DEG;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = rgba(P.deflectDeep, 0.85);
    ctx.lineWidth = 4.4;
    ctx.beginPath();
    ctx.arc(0, 0, radius, Math.PI - span / 2, Math.PI + span / 2);
    ctx.stroke();
    ctx.strokeStyle = rgba(i === 0 ? P.deflectLight : P.deflect, 0.95 * (1 - t * 0.35));
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0, 0, radius, Math.PI - span / 2, Math.PI + span / 2);
    ctx.stroke();
    ctx.restore();
  }

  // 5. 冷白闪点（7 尖）
  const star = burstPoints(m.spikes, m.burstOuter * (1 + 0.08 * t), m.burstInner, 0.3, 0.16, rng);
  polygonPath(ctx, star);
  const starGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, m.burstOuter * 1.15);
  starGrad.addColorStop(0, P.deflectCore);
  starGrad.addColorStop(0.42, P.deflectLight);
  starGrad.addColorStop(1, P.deflect);
  ctx.fillStyle = starGrad;
  ctx.fill();
  ctx.strokeStyle = rgba(P.deflectDeep, 0.9);
  ctx.lineWidth = 1.5;
  ctx.lineJoin = 'miter';
  ctx.stroke();

  // 6. 陶瓷碎屑（3 片）
  const shardRng = mulberry32(0x5eed22);
  for (let i = 0; i < m.shards; i += 1) {
    const angle = 0.9 + i * 2.1 + (shardRng() - 0.5) * 0.6;
    const orbit = 31 + shardRng() * 15 + 6 * t;
    const halfW = 3.2 + shardRng() * 2.0;
    const halfH = halfW * 0.66;
    const rot = angle + (shardRng() - 0.5) * 1.0 + t * (shardRng() - 0.5);
    ctx.save();
    ctx.globalAlpha *= clamp01(1 - smoothstep(0.68, 1, t));
    paintChamferShard(
      ctx,
      Math.cos(angle) * orbit,
      Math.sin(angle) * orbit,
      halfW,
      halfH,
      halfW * 0.42,
      rot,
      i % 2 === 0 ? P.ceramic : P.ceramicShade,
      1.2,
      0.42,
    );
    ctx.restore();
  }

  // 7. 弹开火花束（向 -X 反向拉长）
  const sparkRng = mulberry32(0x5eed32);
  for (let i = 0; i < m.sparks; i += 1) {
    const back = i < 6;
    const angle = back ? Math.PI + (sparkRng() - 0.5) * 1.35 : sparkRng() * TAU;
    const r0 = 12 + sparkRng() * 14 + 5 * t;
    const len = back ? 10 + sparkRng() * 14 : 5 + sparkRng() * 7;
    const r1 = Math.min(56, r0 + len);
    const width = 1.2 + sparkRng() * 1.2;
    const color = i % 3 === 0 ? P.deflectCore : i % 3 === 1 ? P.deflectLight : P.deflect;
    paintSparkStreak(
      ctx,
      Math.cos(angle) * r0,
      Math.sin(angle) * r0,
      Math.cos(angle) * r1,
      Math.sin(angle) * r1,
      width,
      color,
      0.9 * (1 - t * 0.5),
      P.deflect,
    );
  }

  // 8. 冷白核心
  paintRadialGlow(ctx, 0, 0, m.coreRadius * 1.9, [
    [0, rgba(P.deflectCore, 0.96)],
    [0.4, rgba(P.deflectLight, 0.8)],
    [0.75, rgba(P.deflect, 0.34 * fade)],
    [1, rgba(P.deflect, 0)],
  ]);
  ctx.fillStyle = rgba(P.deflectCore, 0.95 * fade);
  circlePath(ctx, 0, 0, m.coreRadius * 0.42);
  ctx.fill();
}

/**
 * 基地受击爆点：penetrate 击穿 / deflect 未击穿偏转。
 * 128 母版坐标系（半径 ≤ 60 = 1.5 格 = 核心半径），rotation = 炮弹入射方向。
 */
export function paintBaseHitImpact(
  ctx: CanvasRenderingContext2D,
  kind: BaseFxHitKind,
  side: BaseSide,
  options: BaseFxPaintOptions = {},
): void {
  const t = clamp01(options.progress ?? 0);
  const scale = options.scale ?? 1;
  const { cx, cy } = resolveFxCenter(options, scale);
  const fade = 1 - Math.pow(t, 2.2);
  const alpha = clamp01(options.alpha ?? 1) * fade;
  if (alpha <= 0.002) return;
  const pop = 0.84 + 0.16 * easeOutCubic(Math.min(1, t / 0.34));
  ctx.save();
  ctx.translate(cx, cy);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.scale(scale * pop, scale * pop);
  ctx.globalAlpha *= alpha;
  if (kind === 'penetrate') paintPenetrateLocal(ctx, side, t);
  else paintDeflectLocal(ctx, side, t);
  ctx.restore();
}

/* ───────────────────────── 炮塔被毁爆点 ───────────────────────── */

/**
 * 炮塔被毁爆点：紧凑火球 + 飞出的八角切面炮房顶盖 + 齿环弧段 + 破片 + 烟团。
 * 128 母版坐标系（半径 ≤ 60），rotation 为随机抛射朝向。
 */
export function paintBaseTurretBurst(ctx: CanvasRenderingContext2D, options: BaseFxPaintOptions = {}): void {
  const m = BASE_TURRET_BURST;
  const t = clamp01(options.progress ?? 0);
  const scale = options.scale ?? 1;
  const { cx, cy } = resolveFxCenter(options, scale);
  const fade = 1 - Math.pow(t, 2.2);
  const alpha = clamp01(options.alpha ?? 1) * fade;
  if (alpha <= 0.002) return;
  const pop = 0.86 + 0.14 * easeOutCubic(Math.min(1, t / 0.3));
  const rng = mulberry32(0x7a11);
  ctx.save();
  ctx.translate(cx, cy);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.scale(scale * pop, scale * pop);
  ctx.globalAlpha *= alpha;

  // 1. 背烟（4 团）
  const smokeRng = mulberry32(0x7a12);
  for (let i = 0; i < m.smokePuffs; i += 1) {
    const a = 0.7 + (i / m.smokePuffs) * TAU + (smokeRng() - 0.5) * 0.5;
    const r = 12 + smokeRng() * 16 + 8 * t;
    paintSmokePuff(
      ctx,
      Math.cos(a) * r,
      Math.sin(a) * r - 3 * t,
      12 + smokeRng() * 7 + 4 * t,
      (0.5 - t * 0.18) * (0.8 + 0.2 * smokeRng()),
    );
  }

  // 2. 八段冲击环
  paintSegmentedRing(
    ctx,
    m.ringRadius * (1 + 0.12 * t),
    m.ringSegments,
    m.ringSpanDeg,
    m.ringWidth,
    22.5 * DEG,
    P.emberDark,
    P.fireMid,
    P.flash,
    0.9 * (1 - t * 0.55),
  );

  // 3. 火球辉光
  paintRadialGlow(ctx, 0, 0, 50, [
    [0, rgba(P.fire, 0.4 * fade)],
    [0.55, rgba(P.fireDeep, 0.22 * fade)],
    [1, rgba(P.fireDeep, 0)],
  ]);

  // 4. 锯齿火球（9 尖）+ 实心火球
  const star = burstPoints(m.spikes, m.burstOuter * (1 + 0.1 * t), m.burstInner, 0.25, 0.2, rng);
  polygonPath(ctx, star);
  const starGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, m.burstOuter * 1.15);
  starGrad.addColorStop(0, P.coreHot);
  starGrad.addColorStop(0.3, P.flash);
  starGrad.addColorStop(0.6, P.fireMid);
  starGrad.addColorStop(1, P.ember);
  ctx.fillStyle = starGrad;
  ctx.fill();
  ctx.strokeStyle = rgba(P.emberDark, 0.9);
  ctx.lineWidth = 1.6;
  ctx.lineJoin = 'miter';
  ctx.stroke();

  paintRadialGlow(ctx, 0, 0, m.fireballRadius * 1.15, [
    [0, rgba(P.fireWhite, 0.95)],
    [0.28, rgba(P.fireCore, 0.92)],
    [0.55, rgba(P.fireHot, 0.85)],
    [0.8, rgba(P.fire, 0.72)],
    [1, rgba(P.fireDeep, 0)],
  ]);

  // 5. 齿环弧段（3 段）
  const gearRng = mulberry32(0x7a13);
  for (let i = 0; i < 3; i += 1) {
    const center = 0.5 + i * 2.05 + (gearRng() - 0.5) * 0.4;
    const radius = 33 + gearRng() * 5 + 5 * t;
    const half = (13 + gearRng() * 6) * DEG;
    ctx.save();
    ctx.lineCap = 'butt';
    ctx.strokeStyle = P.seam;
    ctx.lineWidth = 6.2;
    ctx.beginPath();
    ctx.arc(0, 0, radius, center - half, center + half);
    ctx.stroke();
    ctx.strokeStyle = P.mechanicalLight;
    ctx.lineWidth = 3.6;
    ctx.beginPath();
    ctx.arc(0, 0, radius, center - half, center + half);
    ctx.stroke();
    ctx.strokeStyle = rgba(P.highlight, 0.55);
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.arc(0, 0, radius, center - half, center + half);
    ctx.stroke();
    ctx.restore();
  }

  // 6. 飞出的八角切面炮房顶盖（陶瓷装甲 + 机械内板 + 深缝）
  const capRng = mulberry32(0x7a14);
  {
    const flyAngle = -2.35;
    const dist = 18 + 26 * easeOutCubic(t);
    const x = Math.cos(flyAngle) * dist;
    const y = Math.sin(flyAngle) * dist;
    const rot = flyAngle + 0.35 + t * 2.2;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    chamferBoxPath(ctx, 0, 0, 11.5, 8.6, 4.2);
    ctx.fillStyle = P.ceramic;
    ctx.fill();
    chamferBoxPath(ctx, 0, 0, 10.2, 7.3, 3.6);
    ctx.strokeStyle = rgba(P.highlight, 0.55);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    chamferBoxPath(ctx, -1.2, 0, 6.2, 4.4, 2.0);
    ctx.fillStyle = P.mechanicalHi;
    ctx.fill();
    ctx.strokeStyle = P.seam;
    ctx.lineWidth = 1.0;
    ctx.stroke();
    chamferBoxPath(ctx, 0, 0, 11.5, 8.6, 4.2);
    ctx.strokeStyle = P.seam;
    ctx.lineWidth = 2.0;
    ctx.lineJoin = 'miter';
    ctx.stroke();
    ctx.restore();
  }
  // 6.1 尾部配重块（机械蓝灰小块）
  {
    const flyAngle = 0.85;
    const dist = 14 + 24 * easeOutCubic(t);
    ctx.save();
    ctx.globalAlpha *= clamp01(1 - smoothstep(0.65, 1, t));
    paintChamferShard(
      ctx,
      Math.cos(flyAngle) * dist,
      Math.sin(flyAngle) * dist,
      6.2,
      4.4,
      2.2,
      flyAngle + 0.6 - t * 1.6,
      P.mechanicalHi,
      1.5,
      0.34,
    );
    ctx.restore();
  }

  // 7. 破片（4 陶瓷 + 3 机械 + 1 警戒斜纹）
  for (let i = 0; i < m.shards; i += 1) {
    const angle = (i / m.shards) * TAU + (capRng() - 0.5) * 0.6;
    const orbit = 24 + capRng() * 20 + 8 * t;
    const halfW = 3.8 + capRng() * 2.6;
    const halfH = halfW * (0.6 + capRng() * 0.2);
    const rot = angle + (capRng() - 0.5) * 1.2 + t * (capRng() - 0.5) * 1.8;
    ctx.save();
    ctx.globalAlpha *= clamp01(1 - smoothstep(0.66, 1, t));
    if (i === 2) {
      paintHazardShard(ctx, Math.cos(angle) * orbit, Math.sin(angle) * orbit, halfW * 0.9, halfH, rot, P.fireMid, P.emberDark);
    } else if (i % 3 === 1) {
      paintChamferShard(ctx, Math.cos(angle) * orbit, Math.sin(angle) * orbit, halfW, halfH, halfW * 0.4, rot, P.mechanicalHi, 1.3, 0.32);
    } else {
      paintChamferShard(
        ctx,
        Math.cos(angle) * orbit,
        Math.sin(angle) * orbit,
        halfW,
        halfH,
        halfW * 0.42,
        rot,
        i % 2 === 0 ? P.ceramic : P.ceramicShade,
        1.4,
        0.44,
      );
    }
    ctx.restore();
  }

  // 8. 火星（13）
  const sparkRng = mulberry32(0x7a15);
  for (let i = 0; i < m.sparks; i += 1) {
    const angle = sparkRng() * TAU;
    const r0 = 16 + sparkRng() * 18 + 6 * t;
    const len = 5 + sparkRng() * 8;
    const r1 = Math.min(57, r0 + len);
    paintSparkStreak(
      ctx,
      Math.cos(angle) * r0,
      Math.sin(angle) * r0,
      Math.cos(angle) * r1,
      Math.sin(angle) * r1,
      1.2 + sparkRng() * 1.1,
      i % 2 === 0 ? P.fireLight : P.fireMid,
      0.9 * (1 - t * 0.5),
      P.ember,
    );
  }
  for (let i = 0; i < 4; i += 1) {
    const a = sparkRng() * TAU;
    const r = 20 + sparkRng() * 30 + 5 * t;
    paintEmberDot(ctx, Math.cos(a) * r, Math.sin(a) * r, 1.3 + sparkRng() * 0.9, P.fireLight, 0.9 * (1 - t * 0.5));
  }

  // 9. 白热核心
  paintRadialGlow(ctx, 0, 0, m.coreRadius * 1.9, [
    [0, rgba(P.coreHot, 0.98)],
    [0.36, rgba(P.flash, 0.86)],
    [0.72, rgba(P.fireMid, 0.4 * fade)],
    [1, rgba(P.fireMid, 0)],
  ]);
  ctx.fillStyle = rgba(P.coreHot, 0.96 * fade);
  circlePath(ctx, 0, 0, m.coreRadius * 0.42);
  ctx.fill();

  ctx.restore();
}

/* ───────────────────────── 受损阶段跃迁（程序化） ───────────────────────── */

export interface BaseBreachPaintOptions {
  /** 基地核心中心（目标像素坐标） */
  centerX: number;
  centerY: number;
  /** 缩放：1 = 基地母版 40 px/格（即每母版 px 对应 1 像素） */
  scale: number;
  /** 跃迁档位 1 受损 / 2 重创 / 3 濒毁 */
  level: BaseFxBreachLevel;
  /** 动画进度 0–1 */
  progress: number;
  side: BaseSide;
  /** 事件随机种子（同一事件各帧一致，保证碎片轨迹连续） */
  seed?: number;
}

/**
 * 受损阶段跃迁：HP 跨过 70% / 40% / 15% 档位时触发。
 * 坐标以基地母版 px 为单位（半径 60 = 核心，96 = 平台外缘，冲击环最大 148）。
 */
export function paintBaseBreach(ctx: CanvasRenderingContext2D, options: BaseBreachPaintOptions): void {
  const level = Math.max(1, Math.min(3, Math.round(options.level))) as BaseFxBreachLevel;
  const m = BASE_BREACH_STATES[level];
  const p = clamp01(options.progress);
  const f = BASE_FX_FACTIONS[options.side];
  const seed = (options.seed ?? 0x0b4eac) >>> 0;
  const ease = easeOutCubic(p);
  if (p >= 1) return;

  ctx.save();
  ctx.translate(options.centerX, options.centerY);
  ctx.scale(options.scale, options.scale);

  // 1. 反应堆闪光（核心向外爆亮，快速衰减）
  const flashFade = Math.max(0, 1 - p * 2.6);
  if (flashFade > 0) {
    const fr = m.flashRadius * (0.72 + 0.5 * ease);
    paintRadialGlow(ctx, 0, 0, fr * 1.5, [
      [0, rgba(P.fireWhite, 0.95 * flashFade)],
      [0.28, rgba(P.fireCore, 0.8 * flashFade)],
      [0.6, rgba(f.accent, 0.34 * flashFade)],
      [1, rgba(f.accent, 0)],
    ]);
  }

  // 2. 烟团（外扩 + 上浮，中段最浓）
  const smokeRng = mulberry32(seed ^ 0x51a0);
  const smokeEnv = Math.sin(Math.PI * Math.min(1, p * 1.04));
  for (let i = 0; i < m.smokePuffs; i += 1) {
    const a = smokeRng() * TAU;
    const r0 = 24 + smokeRng() * 44;
    const drift = (16 + smokeRng() * 22) * ease;
    const x = Math.cos(a) * (r0 + drift);
    const y = Math.sin(a) * (r0 + drift) - 16 * p;
    const radius = (14 + smokeRng() * 10) * (0.8 + 0.8 * p);
    paintSmokePuff(ctx, x, y, radius, 0.52 * smokeEnv * (0.72 + 0.28 * smokeRng()));
  }

  // 3. 八段冲击环（阵营色 + 白亮芯）
  const ringAlpha = Math.pow(1 - p, 1.35) * 0.92;
  if (ringAlpha > 0.01) {
    const radius = lerp(24, m.shockRadius, ease);
    const width = 5.4 * (1 - p) + 1.3;
    strokeSegmentedRing(ctx, radius, 8, 30, width + 3.2, 22.5 * DEG, rgba(f.accentDeep, ringAlpha * 0.85));
    strokeSegmentedRing(ctx, radius, 8, 30, width, 22.5 * DEG, rgba(f.accent, ringAlpha));
    strokeSegmentedRing(ctx, radius, 8, 26, Math.max(0.8, width * 0.34), 22.5 * DEG, rgba(P.fireWhite, ringAlpha));
  }

  // 4. 阵营色电弧
  const arcRng = mulberry32(seed ^ 0xa4c0);
  for (let i = 0; i < m.arcs; i += 1) {
    const angle = arcRng() * TAU;
    const r1 = 46 + arcRng() * 26;
    const pts = buildArcPoints(angle, 26, r1, 0.5, arcRng, 6);
    const flicker = 0.55 + 0.45 * Math.sin(p * 26 + arcRng() * 9);
    paintEnergyArc(ctx, pts, f.accent, f.accentLight, f.accentDeep, 2.6, Math.pow(1 - p, 1.4) * flicker);
  }

  // 5. 崩落的装甲大块（陶瓷装甲瓣切角块）
  const chunkRng = mulberry32(seed ^ 0xc0a0);
  for (let i = 0; i < m.chunks; i += 1) {
    const angle = (i / m.chunks) * TAU + (chunkRng() - 0.5) * 0.5;
    const r0 = 42 + chunkRng() * 16;
    const travel = (48 + chunkRng() * 44) * ease;
    const x = Math.cos(angle) * (r0 + travel);
    const y = Math.sin(angle) * (r0 + travel) - 8 * p;
    const halfW = 9 + chunkRng() * 6;
    const halfH = halfW * (0.55 + chunkRng() * 0.28);
    const rot = angle + (chunkRng() - 0.5) * 0.9 + p * (chunkRng() - 0.5) * 2.6;
    ctx.save();
    ctx.globalAlpha *= clamp01(1 - smoothstep(0.62, 1, p));
    paintChamferShard(ctx, x, y, halfW, halfH, halfW * 0.34, rot, i % 2 === 0 ? P.ceramic : P.ceramicShade, 1.9, 0.5);
    ctx.restore();
  }

  // 6. 破片（陶瓷 / 机械蓝灰 / 阵营色警戒斜纹）
  const shardRng = mulberry32(seed ^ 0x5a4d);
  for (let i = 0; i < m.shards; i += 1) {
    const angle = shardRng() * TAU;
    const r0 = 28 + shardRng() * 26;
    const travel = (34 + shardRng() * 66) * ease;
    const x = Math.cos(angle) * (r0 + travel);
    const y = Math.sin(angle) * (r0 + travel) - 10 * p;
    const halfW = 3.4 + shardRng() * 3.0;
    const halfH = halfW * (0.56 + shardRng() * 0.26);
    const rot = angle + (shardRng() - 0.5) * 1.4 + p * (shardRng() - 0.5) * 3;
    ctx.save();
    ctx.globalAlpha *= clamp01(1 - smoothstep(0.5, 1, p));
    if (i % 4 === 3) {
      paintHazardShard(ctx, x, y, halfW, halfH, rot, f.accent, f.accentDeep);
    } else if (i % 3 === 2) {
      paintChamferShard(ctx, x, y, halfW, halfH, halfW * 0.4, rot, P.mechanicalHi, 1.3, 0.32);
    } else {
      paintChamferShard(ctx, x, y, halfW, halfH, halfW * 0.42, rot, i % 2 === 0 ? P.ceramic : P.ceramicShade, 1.3, 0.44);
    }
    ctx.restore();
  }

  // 7. 余烬 / 火星
  const emberRng = mulberry32(seed ^ 0xe3b0);
  for (let i = 0; i < m.embers; i += 1) {
    const angle = emberRng() * TAU;
    const r0 = 24 + emberRng() * 30;
    const travel = (34 + emberRng() * 70) * ease;
    const x = Math.cos(angle) * (r0 + travel);
    const y = Math.sin(angle) * (r0 + travel) - 20 * p;
    const radius = 1.5 + emberRng() * 1.7;
    const flicker = 0.68 + 0.32 * Math.sin(emberRng() * 22 + p * 24);
    const color = i % 3 === 0 ? P.fireLight : i % 3 === 1 ? P.ember : P.fireMid;
    paintEmberDot(ctx, x, y, radius, color, Math.pow(1 - p, 1.2) * flicker);
  }

  // 8. 核心热晕（阵营色，随进度衰减）
  paintRadialGlow(ctx, 0, 0, 74 * (1 - 0.35 * p), [
    [0, rgba(f.accent, 0.36 * Math.pow(1 - p, 2))],
    [0.6, rgba(f.accent, 0.16 * Math.pow(1 - p, 2))],
    [1, rgba(f.accent, 0)],
  ]);

  ctx.restore();
}

/* ───────────────────────── 基地摧毁爆炸：8 帧翻转书 ───────────────────────── */

export interface BaseExplosionPaintOptions {
  /** 绘制中心（目标像素坐标；缺省 = 帧锚点 256 × scale） */
  centerX?: number;
  centerY?: number;
  /** 缩放：1 = 512 帧坐标系（半径 240 = 6 格） */
  scale?: number;
  /** 整体不透明度倍率 0–1 */
  alpha?: number;
  /** 阵营（决定反应堆过载能量环颜色）；缺省 player */
  side?: BaseSide;
}

function paintExplosionSmokeBack(ctx: CanvasRenderingContext2D, smoke: number, p: number): void {
  if (smoke <= 0.001) return;
  const rng = mulberry32(BASE_EXPLOSION_SEED + 11);
  for (let i = 0; i < 10; i += 1) {
    const a = rng() * TAU + 0.18 * p;
    const h = rng();
    const h2 = rng();
    const r = (0.28 + 0.72 * smoke) * (0.35 + 0.65 * h) * 185;
    const size = (26 + 34 * h2) * (0.55 + 0.55 * smoke);
    paintSmokePuff(ctx, Math.cos(a) * r, Math.sin(a) * r - 10 * p, size, 0.5 * smoke + 0.06, P.smokeLight, P.smokeDeep);
  }
}

function paintExplosionSmokeColumn(ctx: CanvasRenderingContext2D, smoke: number, p: number): void {
  if (smoke <= 0.5) return;
  const k = (smoke - 0.5) / 0.5;
  const rng = mulberry32(BASE_EXPLOSION_SEED + 12);
  for (let i = 0; i < 5; i += 1) {
    const a = rng() * TAU;
    const r = (0.15 + 0.85 * rng()) * 62;
    const size = 46 + 28 * rng();
    paintSmokePuff(ctx, Math.cos(a) * r, Math.sin(a) * r - 14 * p, size, 0.5 * k, P.smoke, P.smokeDeep);
  }
}

function paintExplosionShockwave(ctx: CanvasRenderingContext2D, shockRadius: number, shockAlpha: number, side: BaseSide): void {
  if (shockRadius <= 0 || shockAlpha <= 0.004) return;
  const f = BASE_FX_FACTIONS[side];
  const w = 3 + 8 * shockAlpha;
  ctx.save();
  // 柔光底衬
  strokeSegmentedRing(ctx, shockRadius, 8, 30, w + 10, 22.5 * DEG, rgba(P.fireHot, shockAlpha * 0.22));
  strokeSegmentedRing(ctx, shockRadius, 8, 30, w + 3.2, 22.5 * DEG, rgba(P.emberDark, shockAlpha * 0.78));
  strokeSegmentedRing(ctx, shockRadius, 8, 30, w, 22.5 * DEG, rgba(P.fireCore, shockAlpha));
  strokeSegmentedRing(ctx, shockRadius, 8, 24, Math.max(0.9, w * 0.34), 22.5 * DEG, rgba(P.fireWhite, shockAlpha));
  // 阵营色内环（呼应反应堆光环）
  if (shockRadius > 16) {
    strokeSegmentedRing(ctx, shockRadius - 7, 8, 14, 2.2, 22.5 * DEG, rgba(f.accent, shockAlpha * 0.7));
  }
  ctx.restore();
}

function paintExplosionEnergyRing(ctx: CanvasRenderingContext2D, energyRadius: number, energyAlpha: number, side: BaseSide): void {
  if (energyRadius <= 0 || energyAlpha <= 0.004) return;
  const f = BASE_FX_FACTIONS[side];
  ctx.save();
  // 柔光底衬
  strokeSegmentedRing(ctx, energyRadius, 4, 62, 20, 45 * DEG, rgba(f.accent, energyAlpha * 0.2));
  // 四段反应堆能量弧（与基地反应堆环同相位：±31°，四角卡箍在 0°/90°/180°/270°）
  strokeSegmentedRing(ctx, energyRadius, 4, 62, 10, 45 * DEG, rgba(f.accentDeep, energyAlpha * 0.82));
  strokeSegmentedRing(ctx, energyRadius, 4, 62, 6, 45 * DEG, rgba(f.accent, energyAlpha));
  strokeSegmentedRing(ctx, energyRadius, 4, 54, 2, 45 * DEG, rgba(f.accentLight, energyAlpha));
  // 四角卡箍
  for (let i = 0; i < 4; i += 1) {
    const a = i * 90 * DEG;
    ctx.save();
    ctx.translate(Math.cos(a) * energyRadius, Math.sin(a) * energyRadius);
    ctx.rotate(a);
    chamferBoxPath(ctx, 0, 0, 7, 5.4, 2.2);
    ctx.fillStyle = rgba(f.accent, energyAlpha);
    ctx.fill();
    ctx.strokeStyle = rgba(P.seam, energyAlpha * 0.9);
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

function paintExplosionFlash(ctx: CanvasRenderingContext2D, flash: number): void {
  if (flash <= 0.004) return;
  paintRadialGlow(ctx, 0, 0, 70 + 162 * flash, [
    [0, rgba(P.fireWhite, 0.96 * flash)],
    [0.3, rgba(P.fireCore, 0.78 * flash)],
    [0.62, rgba(P.fire, 0.34 * flash)],
    [1, rgba(P.fireDeep, 0)],
  ]);
  // 12 向星芒（长 / 短交错）
  const rng = mulberry32(BASE_EXPLOSION_SEED + 13);
  for (let i = 0; i < 12; i += 1) {
    const long = i % 2 === 0;
    const a = i * 30 * DEG + 15 * DEG + (rng() - 0.5) * 0.08;
    const len = (long ? 226 : 168) * (0.52 + 0.48 * flash);
    const halfW = (long ? 8 : 5.5) * (0.7 + 0.5 * flash);
    const r0 = 34;
    ctx.save();
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(r0, -halfW);
    ctx.lineTo(len, 0);
    ctx.lineTo(r0, halfW);
    ctx.closePath();
    ctx.fillStyle = rgba(long ? P.fireWhite : P.fireCore, (long ? 0.82 : 0.66) * flash);
    ctx.fill();
    ctx.restore();
  }
}

function paintExplosionFireball(ctx: CanvasRenderingContext2D, fireRadius: number, intensity: number, p: number): void {
  if (fireRadius <= 0.5 || intensity <= 0.004) return;
  const rng = mulberry32(BASE_EXPLOSION_SEED + 21);
  // 外圈暖色辉光
  paintRadialGlow(ctx, 0, 0, fireRadius * 1.3, [
    [0, rgba(P.fire, 0.42 * intensity)],
    [0.55, rgba(P.fireDeep, 0.26 * intensity)],
    [1, rgba(P.fireDeep, 0)],
  ]);
  // 锯齿爆裂星（12 尖）
  const star = burstPoints(12, fireRadius * 1.12, fireRadius * 0.7, 0.12 + p * 0.2, 0.12, rng);
  polygonPath(ctx, star);
  const starGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, fireRadius * 1.15);
  starGrad.addColorStop(0, P.fireWhite);
  starGrad.addColorStop(0.2, P.fireCore);
  starGrad.addColorStop(0.46, P.fireHot);
  starGrad.addColorStop(0.72, P.fire);
  starGrad.addColorStop(0.9, P.fireDeep);
  starGrad.addColorStop(1, rgba(P.emberDark, 0.85));
  ctx.fillStyle = starGrad;
  ctx.fill();
  ctx.strokeStyle = rgba(P.emberDark, 0.8 * intensity);
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'miter';
  ctx.stroke();

  // 火球主体：中心球 + 6 瓣
  const bodyAlpha = 0.55 + 0.45 * intensity;
  paintRadialGlow(ctx, 0, 0, fireRadius * 0.74, [
    [0, rgba(P.fireWhite, 0.98 * bodyAlpha)],
    [0.22, rgba(P.fireCore, 0.95 * bodyAlpha)],
    [0.48, rgba(P.fireHot, 0.88 * bodyAlpha)],
    [0.76, rgba(P.fire, 0.72 * bodyAlpha)],
    [1, rgba(P.fireDeep, 0)],
  ]);
  const lobeRng = mulberry32(BASE_EXPLOSION_SEED + 22);
  const lobeScale = 0.62 + 0.38 * intensity;
  for (let i = 0; i < 6; i += 1) {
    const a = i * 60 * DEG + 24 * DEG + (lobeRng() - 0.5) * 0.3;
    const dist = fireRadius * 0.46;
    const radius = fireRadius * 0.42 * (0.8 + 0.3 * lobeRng()) * lobeScale;
    const lx = Math.cos(a) * dist;
    const ly = Math.sin(a) * dist;
    paintRadialGlow(ctx, lx, ly, radius, [
      [0, rgba(P.fireCore, 0.92 * bodyAlpha)],
      [0.4, rgba(P.fireHot, 0.82 * bodyAlpha)],
      [0.76, rgba(P.fire, 0.62 * bodyAlpha)],
      [1, rgba(P.fireDeep, 0)],
    ]);
  }
  // 白热核心（柔边径向渐变，避免硬边白盘）
  paintRadialGlow(ctx, 0, 0, fireRadius * 0.46, [
    [0, rgba(P.coreHot, 0.98 * intensity)],
    [0.2, rgba(P.fireWhite, 0.94 * intensity)],
    [0.48, rgba(P.fireCore, 0.72 * intensity)],
    [1, rgba(P.fireCore, 0)],
  ]);
}

function paintExplosionDebris(ctx: CanvasRenderingContext2D, debris: number, p: number, side: BaseSide): void {
  if (debris <= 0.004) return;
  const f = BASE_FX_FACTIONS[side];
  const dp = easeOutCubic(clamp01((p - 0.1) / 0.9));
  const dist = 42 + 172 * dp;
  const rng = mulberry32(BASE_EXPLOSION_SEED + 31);
  const alphaBase = clamp01(debris * 1.15);
  for (let i = 0; i < 16; i += 1) {
    const a = (i / 16) * TAU + (rng() - 0.5) * 0.42;
    const d = dist * (0.72 + 0.28 * rng());
    const spin = (rng() - 0.5) * 2.6;
    const x = Math.cos(a) * d;
    const y = Math.sin(a) * d - 8 * p;
    const rot = a + spin * (0.35 + p * 1.3);
    ctx.save();
    ctx.globalAlpha *= alphaBase;
    if (i < 7) {
      // 陶瓷装甲瓣大块
      const halfW = 8.5 + rng() * 4.5;
      const halfH = halfW * (0.5 + rng() * 0.26);
      paintChamferShard(ctx, x, y, halfW, halfH, halfW * 0.36, rot, i % 2 === 0 ? P.ceramic : P.ceramicShade, 2.0, 0.5);
    } else if (i < 11) {
      // 机械蓝灰块
      const halfW = 6 + rng() * 3.6;
      const halfH = halfW * (0.56 + rng() * 0.24);
      paintChamferShard(ctx, x, y, halfW, halfH, halfW * 0.4, rot, P.mechanicalHi, 1.7, 0.36);
    } else if (i < 13) {
      // 阵营色警戒斜纹残片
      const halfW = 6.5 + rng() * 2.8;
      const halfH = halfW * 0.62;
      paintHazardShard(ctx, x, y, halfW, halfH, rot, f.accent, f.accentDeep);
    } else {
      // 结构暗板
      const halfW = 7 + rng() * 3.6;
      const halfH = halfW * (0.54 + rng() * 0.22);
      paintChamferShard(ctx, x, y, halfW, halfH, halfW * 0.32, rot, '#161B26', 1.8, 0.26);
    }
    ctx.restore();
  }
}

function paintExplosionSparks(ctx: CanvasRenderingContext2D, p: number, intensity: number): void {
  const rng = mulberry32(BASE_EXPLOSION_SEED + 41);
  const fade = clamp01(1.18 - p * 1.08) * (0.55 + 0.45 * intensity);
  if (fade <= 0.004) return;
  const travel = easeOutCubic(clamp01(p * 1.05));
  for (let i = 0; i < 22; i += 1) {
    const a = rng() * TAU;
    const h = rng();
    const h2 = rng();
    const r0 = 26 + 172 * travel * (0.4 + 0.6 * h);
    const len = 10 + 14 * h2;
    const r1 = Math.min(234, r0 + len);
    const color = i % 3 === 0 ? P.fireWhite : i % 3 === 1 ? P.fireCore : P.fire;
    paintSparkStreak(
      ctx,
      Math.cos(a) * r0,
      Math.sin(a) * r0,
      Math.cos(a) * r1,
      Math.sin(a) * r1,
      1.6 + 1.4 * h2,
      color,
      fade,
      P.fire,
    );
  }
}

function paintExplosionEmbers(ctx: CanvasRenderingContext2D, p: number): void {
  if (p <= 0.45) return;
  const appear = smoothstep(0.45, 0.66, p);
  const fadeOut = 1 - 0.55 * smoothstep(0.86, 1, p);
  const rng = mulberry32(BASE_EXPLOSION_SEED + 51);
  for (let i = 0; i < 18; i += 1) {
    const a = rng() * TAU;
    const h = rng();
    const h2 = rng();
    const r = (30 + 170 * h) * (0.62 + 0.38 * p);
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r - 14 * p;
    const radius = 1.5 + 2.0 * h2;
    const flicker = 0.62 + 0.38 * Math.sin(p * 40 + h * 30);
    const color = i % 3 === 0 ? P.fireLight : i % 3 === 1 ? P.ember : P.fireCore;
    paintEmberDot(ctx, x, y, radius, color, appear * fadeOut * flicker);
  }
}

/**
 * 绘制基地摧毁爆炸的指定帧（512 坐标系，锚点 (256, 256) 即原点，最大半径 240）。
 * 帧序号 0–7 越界自动夹紧；side 决定反应堆过载能量环与警戒斜纹残片的阵营色。
 */
export function paintBaseExplosionFrame(
  ctx: CanvasRenderingContext2D,
  frameIndex: number,
  options: BaseExplosionPaintOptions = {},
): void {
  const idx = Math.max(
    0,
    Math.min(BASE_EXPLOSION_FRAME_COUNT - 1, Math.round(Number.isFinite(frameIndex) ? frameIndex : 0)),
  );
  const spec = BASE_EXPLOSION_FRAMES[idx];
  const p = baseExplosionFrameProgress(idx);
  const scale = options.scale ?? 1;
  const cx = options.centerX ?? BASE_EXPLOSION_ANCHOR[0] * scale;
  const cy = options.centerY ?? BASE_EXPLOSION_ANCHOR[1] * scale;
  const alpha = clamp01(options.alpha ?? 1);
  const side: BaseSide = options.side === 'enemy' ? 'enemy' : 'player';
  if (alpha <= 0.002) return;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.globalAlpha *= alpha;

  // 由后到前：背烟 → 能量环 → 冲击环 → 闪光 → 火球 → 碎片 → 火星 → 烟柱 → 余烬
  paintExplosionSmokeBack(ctx, spec.smoke, p);
  paintExplosionEnergyRing(ctx, spec.energyRadius, spec.energyAlpha, side);
  paintExplosionShockwave(ctx, spec.shockRadius, spec.shockAlpha, side);
  paintExplosionFlash(ctx, spec.flash);
  paintExplosionFireball(ctx, spec.fireRadius, spec.intensity, p);
  paintExplosionDebris(ctx, spec.debris, p, side);
  paintExplosionSparks(ctx, p, spec.intensity);
  paintExplosionSmokeColumn(ctx, spec.smoke, p);
  paintExplosionEmbers(ctx, p);

  ctx.restore();
}

/* ───────────────────────── 殉爆焦痕贴花（512 × 512） ───────────────────────── */

export interface BaseScorchPaintOptions {
  /** 焦痕中心像素 X；缺省 256 */
  centerX?: number;
  centerY?: number;
  /** 缩放：1 = 512 贴图尺寸 */
  scale?: number;
  rotation?: number;
  alpha?: number;
  /** 裂缝余温 0–1（默认 0.8；0 为完全冷却的焦黑） */
  heat?: number;
}

/**
 * 绘制殉爆焦痕贴花（512 坐标系，锚点 (256, 256)，最大半径 240）：
 * 不规则烟熏晕 → 中心炭核 + 烧灼楔形 → 11 条放射裂纹（5 条带余温）→ 14 块残片 → 余温辉光。
 */
export function paintBaseExplosionScorch(ctx: CanvasRenderingContext2D, options: BaseScorchPaintOptions = {}): void {
  const scale = options.scale ?? 1;
  const cx = options.centerX ?? BASE_SCORCH_ANCHOR[0] * scale;
  const cy = options.centerY ?? BASE_SCORCH_ANCHOR[1] * scale;
  const alpha = clamp01(options.alpha ?? 1);
  const heat = clamp01(options.heat ?? 0.8);
  if (alpha <= 0.002) return;

  ctx.save();
  ctx.translate(cx, cy);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.scale(scale, scale);
  ctx.globalAlpha *= alpha;

  // 1. 不规则烟熏晕（12 团）
  const haloRng = mulberry32(BASE_SCORCH_SEED + 1);
  for (let i = 0; i < 12; i += 1) {
    const a = (i / 12) * TAU + (haloRng() - 0.5) * 0.5;
    const r = 48 + haloRng() * 96;
    const size = 38 + haloRng() * 34;
    paintSmokePuff(ctx, Math.cos(a) * r, Math.sin(a) * r, size, 0.5, P.char, P.scorch);
  }

  // 2. 主炭黑斑（径向渐变）
  paintRadialGlow(ctx, 0, 0, 206, [
    [0, rgba(P.scorch, 0.94)],
    [0.52, rgba(P.scorch, 0.8)],
    [0.8, rgba(P.char, 0.44)],
    [1, rgba(P.char, 0)],
  ]);

  // 3. 烧灼楔形（14 道）
  const wedgeRng = mulberry32(BASE_SCORCH_SEED + 2);
  for (let i = 0; i < 14; i += 1) {
    const a = (i / 14) * TAU + (wedgeRng() - 0.5) * 0.3;
    const inner = 36;
    const outer = 168 + wedgeRng() * 60;
    const half = (0.045 + wedgeRng() * 0.07);
    const a0 = a - half;
    const a1 = a + half;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a0) * inner, Math.sin(a0) * inner);
    ctx.lineTo(Math.cos(a0) * outer, Math.sin(a0) * outer);
    ctx.lineTo(Math.cos(a1) * outer, Math.sin(a1) * outer);
    ctx.lineTo(Math.cos(a1) * inner, Math.sin(a1) * inner);
    ctx.closePath();
    ctx.fillStyle = rgba(P.char, 0.5 + 0.25 * wedgeRng());
    ctx.fill();
  }

  // 4. 放射裂纹（11 条，前 5 条带余温）
  const crackRng = mulberry32(BASE_SCORCH_SEED + 3);
  for (let i = 0; i < BASE_SCORCH_CRACK_COUNT; i += 1) {
    const a = (i / BASE_SCORCH_CRACK_COUNT) * TAU + (crackRng() - 0.5) * 0.4;
    const len = 128 + crackRng() * 82;
    const steps = 6;
    const pts: Array<BaseFxVec2> = [];
    let ang = a;
    let r = 26;
    for (let s = 0; s <= steps; s += 1) {
      const k = s / steps;
      r = 26 + len * k;
      ang = a + (s === 0 ? 0 : (crackRng() - 0.5) * 0.34);
      pts.push([Math.cos(ang) * r, Math.sin(ang) * r]);
    }
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    polygonOpenPath(ctx, pts);
    ctx.strokeStyle = '#0A0807';
    ctx.lineWidth = 3.4 - (i / BASE_SCORCH_CRACK_COUNT) * 1.1;
    ctx.stroke();
    if (i < BASE_SCORCH_HOT_CRACK_COUNT && heat > 0.01) {
      polygonOpenPath(ctx, pts);
      ctx.strokeStyle = rgba(P.ember, 0.22 * heat);
      ctx.lineWidth = 6.4;
      ctx.stroke();
      polygonOpenPath(ctx, pts);
      ctx.strokeStyle = rgba(P.ember, 0.68 * heat);
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  // 5. 中心炭核
  paintRadialGlow(ctx, 0, 0, 70, [
    [0, 'rgba(8, 6, 6, 0.95)'],
    [0.55, rgba(P.scorch, 0.72)],
    [1, rgba(P.scorch, 0)],
  ]);

  // 6. 残片（14 块：陶瓷 5 / 机械 4 / 余温琥珀 2 / 结构暗板 3）
  const shardRng = mulberry32(BASE_SCORCH_SEED + 4);
  for (let i = 0; i < BASE_SCORCH_SHARD_COUNT; i += 1) {
    const a = shardRng() * TAU;
    const r = 82 + shardRng() * 128;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    const halfW = 5 + shardRng() * 5.6;
    const halfH = halfW * (0.52 + shardRng() * 0.3);
    const rot = shardRng() * TAU;
    ctx.save();
    ctx.globalAlpha *= 0.88;
    if (i < 5) {
      paintChamferShard(ctx, x, y, halfW, halfH, halfW * 0.36, rot, i % 2 === 0 ? P.ceramic : P.ceramicShade, 1.6, 0.4);
    } else if (i < 9) {
      paintChamferShard(ctx, x, y, halfW, halfH, halfW * 0.4, rot, P.mechanicalHi, 1.5, 0.3);
    } else if (i < 11) {
      paintChamferShard(ctx, x, y, halfW, halfH, halfW * 0.4, rot, P.fireDeep, 1.5, 0.34);
    } else {
      paintChamferShard(ctx, x, y, halfW, halfH, halfW * 0.34, rot, '#161B26', 1.5, 0.24);
    }
    ctx.restore();
  }

  // 7. 余温辉光与余烬点
  if (heat > 0.01) {
    paintRadialGlow(ctx, 0, 0, 96, [
      [0, rgba(P.ember, 0.16 * heat)],
      [0.55, rgba(P.fireDeep, 0.09 * heat)],
      [1, rgba(P.fireDeep, 0)],
    ]);
    const emberRng = mulberry32(BASE_SCORCH_SEED + 5);
    for (let i = 0; i < 9; i += 1) {
      const a = emberRng() * TAU;
      const r = 42 + emberRng() * 138;
      paintEmberDot(ctx, Math.cos(a) * r, Math.sin(a) * r, 1.4 + emberRng() * 1.3, P.fireLight, heat * (0.55 + 0.35 * emberRng()));
    }
  }

  ctx.restore();
}

/* ───────────────────────── 浏览器画布渲染（烘焙 / 预览） ───────────────────────── */

function makeCanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  return { canvas, ctx };
}

/** 解析受击爆点贴图 key → 种类与阵营 */
export function parseHitSpriteKey(key: BaseFxHitSpriteKey): { kind: BaseFxHitKind; side: BaseSide } {
  const kind: BaseFxHitKind = key.includes('penetrate') ? 'penetrate' : 'deflect';
  const side: BaseSide = key.endsWith('enemy') ? 'enemy' : 'player';
  return { kind, side };
}

/** 渲染单张受击 / 炮塔爆点透明底 RGBA 画布（默认 512 × 512） */
export function renderBaseFxSpriteCanvas(
  key: BaseFxSpriteKey,
  pixelSize: number = BASE_FX_TEXTURE_SIZE,
): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(pixelSize, pixelSize);
  const scale = pixelSize / BASE_FX_MASTER_SIZE;
  const center = pixelSize / 2;
  if (key === 'turret-burst') {
    paintBaseTurretBurst(ctx, { centerX: center, centerY: center, scale });
  } else {
    const { kind, side } = parseHitSpriteKey(key);
    paintBaseHitImpact(ctx, kind, side, { centerX: center, centerY: center, scale });
  }
  return canvas;
}

/** 渲染爆炸单帧透明底 RGBA 画布（默认 512 × 512） */
export function renderBaseExplosionFrameCanvas(
  frameIndex: number,
  pixelSize: number = BASE_EXPLOSION_FRAME_SIZE,
  side: BaseSide = 'player',
): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(pixelSize, pixelSize);
  paintBaseExplosionFrame(ctx, frameIndex, {
    centerX: pixelSize / 2,
    centerY: pixelSize / 2,
    scale: pixelSize / BASE_EXPLOSION_FRAME_SIZE,
    side,
  });
  return canvas;
}

/** 渲染 4 × 2 爆炸图集（默认 2048 × 1024，每帧 512 × 512） */
export function renderBaseExplosionAtlasCanvas(
  frameSize: number = BASE_EXPLOSION_FRAME_SIZE,
  side: BaseSide = 'player',
): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(frameSize * BASE_EXPLOSION_COLS, frameSize * BASE_EXPLOSION_ROWS);
  const scale = frameSize / BASE_EXPLOSION_FRAME_SIZE;
  for (let i = 0; i < BASE_EXPLOSION_FRAME_COUNT; i += 1) {
    const rect = baseExplosionFrameRect(i);
    paintBaseExplosionFrame(ctx, i, {
      centerX: rect.x * scale + frameSize / 2,
      centerY: rect.y * scale + frameSize / 2,
      scale,
      side,
    });
  }
  return canvas;
}

/** 渲染殉爆焦痕透明底 RGBA 画布（默认 512 × 512） */
export function renderBaseExplosionScorchCanvas(
  pixelSize: number = BASE_SCORCH_SIZE,
  heat = 0.8,
): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(pixelSize, pixelSize);
  paintBaseExplosionScorch(ctx, {
    centerX: pixelSize / 2,
    centerY: pixelSize / 2,
    scale: pixelSize / BASE_SCORCH_SIZE,
    heat,
  });
  return canvas;
}

const SHEET_FONT_DISPLAY = '"Bahnschrift", "Segoe UI", "Microsoft YaHei", sans-serif';
const SHEET_FONT_MONO = 'Consolas, "Cascadia Code", "Microsoft YaHei", monospace';

/** 渲染美术总览图（1920 × 1160）：受击爆点 ×4 / 炮塔殉爆 / 爆炸 8 帧 / 焦痕 / 色板与规格 */
export function renderBaseFxSheetCanvas(): HTMLCanvasElement {
  const W = 1920;
  const H = 1160;
  const { canvas, ctx } = makeCanvas(W, H);

  // 背景 + 精密网格
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0A1322');
  bg.addColorStop(1, '#070C17');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.045)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, H);
    ctx.stroke();
  }
  for (let y = 0; y <= H; y += 40) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(W, y + 0.5);
    ctx.stroke();
  }

  const panel = (x: number, y: number, w: number, h: number): void => {
    ctx.fillStyle = 'rgba(13, 23, 41, 0.86)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  };

  // 标题
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#E8EFFA';
  ctx.font = `bold 34px ${SHEET_FONT_DISPLAY}`;
  ctx.fillText('基地受击与爆炸美术 · BASE HIT & EXPLOSION FX', 56, 64);
  ctx.fillStyle = '#8FA3BC';
  ctx.font = `15px ${SHEET_FONT_MONO}`;
  ctx.fillText(
    '受击爆点 ×4（击穿 / 未击穿 × 我方 / 敌方） · 炮塔殉爆 ×1 · 受损阶段跃迁 · 爆炸翻转书 8 帧 · 殉爆焦痕 · 128 母版 → 512 @4× · 512 帧 = 6 格半径',
    56,
    96,
  );

  // ① 受击爆点 + 炮塔殉爆
  const row1Y = 128;
  const tile1 = 300;
  const gap1 = 24;
  const row1W = BASE_FX_SPRITES.length * tile1 + (BASE_FX_SPRITES.length - 1) * gap1;
  const row1X = Math.round((W - row1W) / 2);
  BASE_FX_SPRITES.forEach((sprite, i) => {
    const x = row1X + i * (tile1 + gap1);
    panel(x, row1Y, tile1, tile1);
    const cx = x + tile1 / 2;
    const cy = row1Y + tile1 / 2;
    ctx.save();
    if (sprite.key === 'turret-burst') {
      paintBaseTurretBurst(ctx, { centerX: cx, centerY: cy, scale: tile1 / BASE_FX_MASTER_SIZE });
    } else {
      const { kind, side } = parseHitSpriteKey(sprite.key as BaseFxHitSpriteKey);
      paintBaseHitImpact(ctx, kind, side, { centerX: cx, centerY: cy, scale: tile1 / BASE_FX_MASTER_SIZE });
    }
    ctx.restore();
    ctx.fillStyle = '#E2E8F0';
    ctx.font = `bold 15px ${SHEET_FONT_DISPLAY}`;
    ctx.textAlign = 'center';
    ctx.fillText(sprite.label, cx, row1Y + tile1 + 26);
    ctx.fillStyle = '#7C8DA6';
    ctx.font = `12px ${SHEET_FONT_MONO}`;
    ctx.fillText(sprite.file, cx, row1Y + tile1 + 46);
  });
  ctx.textAlign = 'left';

  // ② 爆炸 8 帧（我方阵营色）
  const row2Y = 516;
  const tile2 = 180;
  const gap2 = 18;
  const row2W = BASE_EXPLOSION_FRAME_COUNT * tile2 + (BASE_EXPLOSION_FRAME_COUNT - 1) * gap2;
  const row2X = Math.round((W - row2W) / 2);
  ctx.fillStyle = '#9FB2C8';
  ctx.font = `bold 15px ${SHEET_FONT_DISPLAY}`;
  ctx.fillText('基地摧毁爆炸 · 8 帧翻转书（4 × 2 图集 2048 × 1024 · 0.13 s / 帧 · 总 1.04 s）', row2X, row2Y - 12);
  BASE_EXPLOSION_FRAMES.forEach((frame, i) => {
    const x = row2X + i * (tile2 + gap2);
    panel(x, row2Y, tile2, tile2);
    paintBaseExplosionFrame(ctx, i, {
      centerX: x + tile2 / 2,
      centerY: row2Y + tile2 / 2,
      scale: tile2 / BASE_EXPLOSION_FRAME_SIZE,
      side: 'player',
    });
    ctx.fillStyle = '#CBD5E1';
    ctx.font = `bold 13px ${SHEET_FONT_DISPLAY}`;
    ctx.textAlign = 'center';
    ctx.fillText(`${i} · ${frame.label}`, x + tile2 / 2, row2Y + tile2 + 22);
    ctx.fillStyle = '#6F829B';
    ctx.font = `11px ${SHEET_FONT_MONO}`;
    ctx.fillText(`t=${frame.time.toFixed(2)}s`, x + tile2 / 2, row2Y + tile2 + 38);
  });
  ctx.textAlign = 'left';

  // ③ 焦痕 + 色板 + 规格
  const row3Y = 780;
  panel(56, row3Y, 320, 320);
  paintBaseExplosionScorch(ctx, {
    centerX: 56 + 160,
    centerY: row3Y + 160,
    scale: 300 / BASE_SCORCH_SIZE,
    heat: 0.85,
  });
  ctx.fillStyle = '#E2E8F0';
  ctx.font = `bold 15px ${SHEET_FONT_DISPLAY}`;
  ctx.textAlign = 'center';
  ctx.fillText('殉爆焦痕 · base-explosion-scorch.png', 56 + 160, row3Y + 344);
  ctx.textAlign = 'left';

  // 色板
  const palX = 420;
  const swatches: Array<[string, string]> = [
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
  ctx.fillStyle = '#9FB2C8';
  ctx.font = `bold 15px ${SHEET_FONT_DISPLAY}`;
  ctx.fillText('色板 · BASE_FX_PALETTE（与基地 / 坦克受击精密沙盘同源）', palX, row3Y + 14);
  swatches.forEach(([name, hex], i) => {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const x = palX + col * 150;
    const y = row3Y + 34 + row * 58;
    ctx.fillStyle = hex;
    ctx.fillRect(x, y, 36, 36);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.4)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, 35, 35);
    ctx.fillStyle = '#CBD5E1';
    ctx.font = `bold 12px ${SHEET_FONT_DISPLAY}`;
    ctx.fillText(name, x + 44, y + 15);
    ctx.fillStyle = '#7C8DA6';
    ctx.font = `11px ${SHEET_FONT_MONO}`;
    ctx.fillText(hex, x + 44, y + 31);
  });

  // 规格说明
  const specX = 1050;
  const lines: string[] = [
    'BASE FX SPEC',
    `母版 ${BASE_FX_MASTER_SIZE} × ${BASE_FX_MASTER_SIZE} · 锚点 (${BASE_FX_ANCHOR[0]}, ${BASE_FX_ANCHOR[1]}) · 贴图 ${BASE_FX_TEXTURE_SIZE} @${BASE_FX_TEXTURE_SCALE}×`,
    `安全半径 ${BASE_FX_ANCHOR[0] - 4} px = 1.5 格 = 基地核心半径（40 px/格）`,
    `爆炸：${BASE_EXPLOSION_FRAME_COUNT} 帧 · ${BASE_EXPLOSION_COLS}×${BASE_EXPLOSION_ROWS} 图集 · ${BASE_EXPLOSION_FRAME_SIZE} px/帧 · ${BASE_EXPLOSION_SPEC.frameDuration}s/帧`,
    `爆炸最大半径 ${BASE_EXPLOSION_MAX_RADIUS} px = 6 格 · 末帧淡出 ${BASE_EXPLOSION_SPEC.hold}s`,
    `焦痕：${BASE_SCORCH_SIZE} × ${BASE_SCORCH_SIZE} · ${BASE_SCORCH_CRACK_COUNT} 裂纹（${BASE_SCORCH_HOT_CRACK_COUNT} 余温）· ${BASE_SCORCH_SHARD_COUNT} 残片`,
    '阶段跃迁：HP 70% / 40% / 15% 触发（受损 / 重创 / 濒毁）',
    '持续战损：按档位冒出烟团、余烬与阵营色反应堆电弧',
    '击穿 = 暖色（白热 → 琥珀 → 橙）；未击穿 = 冷色（白 → 钢蓝）',
    '阵营色：我方 #38BDF8 · 敌方 #FB7185（反应堆外泄弧 / 能量环 / 斜纹残片）',
  ];
  panel(specX, row3Y, W - specX - 56, 360);
  lines.forEach((line, i) => {
    ctx.fillStyle = i === 0 ? '#7DD3FC' : '#A9BBD2';
    ctx.font = `${i === 0 ? 'bold 15px' : '13px'} ${i === 0 ? SHEET_FONT_DISPLAY : SHEET_FONT_MONO}`;
    ctx.fillText(line, specX + 22, row3Y + 34 + i * 30);
  });

  return canvas;
}
