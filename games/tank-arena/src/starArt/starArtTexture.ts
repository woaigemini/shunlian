/**
 * 星道具程序化贴图层（Canvas 2D，64 × 64 母版 / 默认 256 × 256 @4×）
 *
 * 与 starArtModel 的网格一一对应，沿用底盘 / 武器 / 基地 / 爆炸
 * 同一套「精密沙盘」视觉语言：
 * - 星体：金色实色面 + 深褐描边 + 内侧高光，按伪 3D 面法线做明暗分层；
 * - 高亮：呼吸光晕 + 斜向轨道环 + 轨道光点 + 星体表面移动高光；
 * - 地面：椭圆投影、虚线警戒环、垂直光柱，远处也能看到四角有星；
 * - 拾取：paintStarPickupBurst 提供扩散金环 + 星芒爆闪。
 *
 * 只引用本目录 ./starArtModel，不触碰游戏逻辑 / 渲染层 / 音频。
 */

import {
  STAR_ART_MODEL,
  STAR_ART_PALETTE,
  STAR_ART_TEXTURE_SIZE,
  buildStarArtMesh,
  clampStarAlpha,
  dotStarVectors,
  normalizeStarVector,
  projectStarPoint,
  rotateStarPoint,
  starBobOffset,
  starOrbitAngle,
  starPulse,
  starSpinAngle,
  type StarArtFace,
  type StarArtVec3,
} from './starArtModel';

const TAU = Math.PI * 2;
const P = STAR_ART_PALETTE;

export const STAR_ART_TEXTURE_META = {
  masterSize: STAR_ART_MODEL.masterSize,
  anchor: { x: STAR_ART_MODEL.anchor[0], y: STAR_ART_MODEL.anchor[1] },
  pixels: STAR_ART_TEXTURE_SIZE,
  scale: STAR_ART_TEXTURE_SIZE / STAR_ART_MODEL.masterSize,
} as const;

/* ───────────── 基础工具 ───────────── */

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

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r}, ${g}, ${b}, ${clamp01(alpha).toFixed(3)})`;
}

/** 将颜色按亮度因子压暗 / 提亮（只用于低多边形面明暗，不改变材质语义） */
function shadeHex(hex: string, factor: number): string {
  const [r, g, b] = parseHex(hex);
  const f = Math.max(0.2, Math.min(1.35, Number.isFinite(factor) ? factor : 1));
  const rr = Math.min(255, Math.round(r * f));
  const gg = Math.min(255, Math.round(g * f));
  const bb = Math.min(255, Math.round(b * f));
  return `rgb(${rr}, ${gg}, ${bb})`;
}

function polygonPath(ctx: CanvasRenderingContext2D, points: readonly { x: number; y: number }[]): void {
  ctx.beginPath();
  if (points.length === 0) return;
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i].x, points[i].y);
  ctx.closePath();
}

function paintFourPointSparkle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string,
  alpha: number,
): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha *= alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, cy - size);
  ctx.lineTo(cx + size * 0.22, cy - size * 0.22);
  ctx.lineTo(cx + size, cy);
  ctx.lineTo(cx + size * 0.22, cy + size * 0.22);
  ctx.lineTo(cx, cy + size);
  ctx.lineTo(cx - size * 0.22, cy + size * 0.22);
  ctx.lineTo(cx - size, cy);
  ctx.lineTo(cx - size * 0.22, cy - size * 0.22);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/* ───────────── 主星体绘制 ───────────── */

const STAR_MESH = buildStarArtMesh();
const LIGHT_DIRECTION: StarArtVec3 = normalizeStarVector({ x: -0.42, y: -0.62, z: 0.66 });

interface ProjectedFace {
  face: StarArtFace;
  points: { x: number; y: number }[];
  depth: number;
  brightness: number;
}

function projectedFaces(cx: number, cy: number, unit: number, yaw: number, pitch: number): ProjectedFace[] {
  const transformed = STAR_MESH.vertices.map((v) => rotateStarPoint(v, yaw, pitch));
  const projected = transformed.map((v) => projectStarPoint(v));
  const faces: ProjectedFace[] = STAR_MESH.faces.map((face) => {
    const rotatedNormal = normalizeStarVector(rotateStarPoint(face.normal, yaw, pitch));
    const brightness = 0.55 + 0.45 * clamp01(dotStarVectors(rotatedNormal, LIGHT_DIRECTION));
    const points = face.indices.map((index) => {
      const p = projected[index];
      return { x: cx + p.x * unit, y: cy + p.y * unit };
    });
    const depth = face.indices.reduce((sum, index) => sum + (transformed[index]?.z ?? 0), 0) / face.indices.length;
    return { face, points, depth, brightness };
  });
  return faces.sort((a, b) => a.depth - b.depth);
}

function paintStarBodyCore(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  unit: number,
  time: number,
  seed: number,
  pulse: number,
): void {
  const yaw = starSpinAngle(time, seed);
  const pitch = STAR_ART_MODEL.tiltX + Math.sin(time * 0.7 + seed) * 0.035;
  const faces = projectedFaces(cx, cy, unit, yaw, pitch);

  // 先画背面 / 侧壁，再由远到近覆盖；每片面单独描边，形成低多边形硬边。
  for (const entry of faces) {
    const { face, points, brightness } = entry;
    if (points.length < 3) continue;
    polygonPath(ctx, points);
    const base = face.kind === 'front' ? P.gold : face.kind === 'back' ? P.goldDeep : P.goldMid;
    ctx.fillStyle = shadeHex(base, 0.62 + 0.52 * brightness);
    ctx.fill();
    ctx.strokeStyle = rgba(P.edge, face.kind === 'side' ? 0.72 : 0.9);
    ctx.lineWidth = Math.max(0.7, unit * (face.kind === 'side' ? 0.8 : 1.1));
    ctx.stroke();
  }

  // 主面（前 / 后星形面）再加一层斜向金色渐变与移动高光：
  // 即便星转到侧身，也保留一个可读的亮面，不会只剩一条暗色侧壁。
  const mainFaces = faces.filter((entry) => entry.face.kind !== 'side');
  const mainEntry = mainFaces.reduce<ProjectedFace | null>(
    (best, entry) => (!best || entry.depth > best.depth ? entry : best),
    null,
  );
  if (mainEntry && mainEntry.points.length >= 3) {
    polygonPath(ctx, mainEntry.points);
    const gradient = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
    gradient.addColorStop(0, rgba(P.goldLight, 0.82));
    gradient.addColorStop(0.4, rgba(P.gold, 0.18));
    gradient.addColorStop(1, rgba(P.amber, 0.08));
    ctx.fillStyle = gradient;
    ctx.fill();

    // 主面外轮廓亮边（实体切面边缘高光，不是二维外发光）
    ctx.strokeStyle = rgba(P.core, 0.62 + 0.22 * pulse);
    ctx.lineWidth = Math.max(0.8, unit * 1.25);
    ctx.stroke();

    // 移动高光：在主面上扫过的小块白热反光
    ctx.save();
    polygonPath(ctx, mainEntry.points);
    ctx.clip();
    const glide = Math.sin(time * 1.9 + seed * 1.3);
    const gx = cx + glide * radius * 0.58;
    const gy = cy - radius * 0.24 + Math.cos(time * 2.2 + seed) * radius * 0.18;
    const glint = ctx.createRadialGradient(gx, gy, 0, gx, gy, radius * 0.68);
    glint.addColorStop(0, rgba(P.white, 0.8));
    glint.addColorStop(0.25, rgba(P.goldLight, 0.52));
    glint.addColorStop(1, rgba(P.goldLight, 0));
    ctx.fillStyle = glint;
    ctx.fillRect(cx - radius * 2, cy - radius * 2, radius * 4, radius * 4);
    ctx.restore();
  }

  // 中心核心：呼吸白热光，强化「这是一颗可拾取的能量星」的识别度
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius * 0.8);
  core.addColorStop(0, rgba(P.core, 0.42 + 0.18 * pulse));
  core.addColorStop(0.35, rgba(P.goldLight, 0.18));
  core.addColorStop(1, rgba(P.gold, 0));
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.8, 0, TAU);
  ctx.fill();
  ctx.restore();
}

export interface StarBodyPaintOptions {
  centerX: number;
  centerY: number;
  /** 星体外接圆半径（世界像素）；缺省 17 px */
  radiusPx?: number;
  time: number;
  seed?: number;
  alpha?: number;
}

/** 只绘制伪 3D 星体本体（含多面明暗 / 主面高光 / 核心呼吸光），供拾取星与坦克星徽共用 */
export function paintStarBody(ctx: CanvasRenderingContext2D, options: StarBodyPaintOptions): void {
  const radius = Math.max(3, Number.isFinite(options.radiusPx) ? (options.radiusPx as number) : 17);
  const unit = radius / STAR_ART_MODEL.outerRadius;
  const time = Number.isFinite(options.time) ? options.time : 0;
  const seed = Number.isFinite(options.seed) ? (options.seed as number) : 0;
  const alpha = clampStarAlpha(options.alpha ?? 1);
  if (alpha <= 0.002) return;
  const pulse = starPulse(time, seed);
  ctx.save();
  ctx.globalAlpha *= alpha;
  paintStarBodyCore(ctx, options.centerX, options.centerY, radius, unit, time, seed, pulse);
  ctx.restore();
}

/* ───────────── 星道具整体绘制 ───────────── */

export interface StarPickupPaintOptions {
  centerX: number;
  centerY: number;
  /** 星体外接圆半径（世界像素）；缺省 17 px */
  radiusPx?: number;
  /** 对局累计时间（秒），驱动自转 / 呼吸 / 浮动 */
  time: number;
  /** 星位序号，用于相位差 */
  seed?: number;
  /** 额外整体透明度（0–1） */
  alpha?: number;
  /** 剩余存在时间（秒）；最后 6 秒自动闪烁 */
  remaining?: number;
}

/** 绘制地图上的一颗星：伪 3D 自转星体 + 金色高亮 + 地面轨道 + 浮动粒子 */
export function paintStarPickup(ctx: CanvasRenderingContext2D, options: StarPickupPaintOptions): void {
  const radius = Math.max(4, Number.isFinite(options.radiusPx) ? (options.radiusPx as number) : 17);
  const unit = radius / STAR_ART_MODEL.outerRadius;
  const time = Number.isFinite(options.time) ? options.time : 0;
  const seed = Number.isFinite(options.seed) ? (options.seed as number) : 0;
  const remaining = Number.isFinite(options.remaining) ? (options.remaining as number) : Number.POSITIVE_INFINITY;
  const warning = remaining <= 6;
  const blink = warning ? 0.45 + 0.55 * Math.abs(Math.sin(time * 9)) : 1;
  const alpha = clampStarAlpha(options.alpha ?? 1) * blink;
  if (alpha <= 0.002) return;

  const pulse = starPulse(time, seed);
  const hover = (STAR_ART_MODEL.hoverHeight + starBobOffset(time, seed)) * unit;
  const starY = options.centerY - hover;
  const glowColor = warning ? P.warn : P.glow;

  ctx.save();
  ctx.globalAlpha *= alpha;

  // 1. 地面投影：星悬空时影子变淡、变大
  ctx.save();
  ctx.translate(options.centerX, options.centerY);
  ctx.scale(1, STAR_ART_MODEL.orbitFlatten);
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.82 + hover * 0.12, 0, TAU);
  ctx.fillStyle = rgba(P.shadow, 0.42 - Math.min(0.18, hover * 0.004));
  ctx.fill();
  ctx.restore();

  // 2. 地面警戒环：虚线随自转缓慢旋转
  ctx.save();
  ctx.translate(options.centerX, options.centerY);
  ctx.scale(1, STAR_ART_MODEL.orbitFlatten);
  ctx.beginPath();
  ctx.arc(0, 0, STAR_ART_MODEL.groundRingRadius * unit, 0, TAU);
  ctx.strokeStyle = rgba(glowColor, 0.24 + 0.2 * pulse);
  ctx.lineWidth = Math.max(1, unit * 1.2);
  ctx.setLineDash([unit * 5, unit * 4]);
  ctx.lineDashOffset = -time * 18 * unit;
  ctx.stroke();
  ctx.restore();

  // 3. 垂直光柱：从地面到星体，远处也能看到四角有光
  const beam = ctx.createLinearGradient(options.centerX, options.centerY, options.centerX, starY);
  beam.addColorStop(0, rgba(glowColor, 0.02));
  beam.addColorStop(0.55, rgba(glowColor, 0.08 + 0.05 * pulse));
  beam.addColorStop(1, rgba(P.goldLight, 0.16 + 0.08 * pulse));
  ctx.fillStyle = beam;
  ctx.beginPath();
  ctx.moveTo(options.centerX - radius * 0.34, options.centerY);
  ctx.lineTo(options.centerX + radius * 0.34, options.centerY);
  ctx.lineTo(options.centerX + radius * 0.18, starY);
  ctx.lineTo(options.centerX - radius * 0.18, starY);
  ctx.closePath();
  ctx.fill();

  // 4. 星体呼吸光晕
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const halo = ctx.createRadialGradient(options.centerX, starY, 0, options.centerX, starY, radius * 2.5);
  halo.addColorStop(0, rgba(glowColor, 0.22 + 0.1 * pulse));
  halo.addColorStop(0.42, rgba(P.gold, 0.09 + 0.04 * pulse));
  halo.addColorStop(1, rgba(P.gold, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(options.centerX, starY, radius * 2.5, 0, TAU);
  ctx.fill();
  ctx.restore();

  // 5. 斜向轨道环与轨道光点（伪 3D 椭圆轨道）
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 2; i += 1) {
    ctx.beginPath();
    ctx.ellipse(
      options.centerX,
      starY,
      radius * (1.28 + i * 0.16),
      radius * (0.32 + i * 0.05),
      Math.sin(time * 0.35 + seed + i) * 0.18,
      time * (0.8 + i * 0.12) + i * 2.1,
      time * (0.8 + i * 0.12) + i * 2.1 + Math.PI * 1.45,
    );
    ctx.strokeStyle = rgba(i === 0 ? P.goldLight : P.glowWarm, 0.2 + 0.12 * pulse);
    ctx.lineWidth = Math.max(0.7, unit * 0.9);
    ctx.stroke();
  }
  const orbit = starOrbitAngle(time, seed);
  for (let i = 0; i < 3; i += 1) {
    const angle = orbit + (i * TAU) / 3;
    const depth = 0.5 + 0.5 * Math.sin(angle);
    ctx.beginPath();
    ctx.arc(
      options.centerX + Math.cos(angle) * radius * 1.44,
      starY + Math.sin(angle) * radius * 0.38,
      Math.max(1.2, unit * (1.2 + depth * 0.8)),
      0,
      TAU,
    );
    ctx.fillStyle = rgba(P.goldLight, 0.28 + depth * 0.42);
    ctx.fill();
  }
  ctx.restore();

  // 6. 伪 3D 星体
  paintStarBody(ctx, { centerX: options.centerX, centerY: starY, radiusPx: radius, time, seed });

  // 7. 星体周围的悬浮星芒
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 5; i += 1) {
    const angle = starOrbitAngle(time * 1.35, seed + i * 0.73) + i * 1.25;
    const distance = radius * (0.95 + 0.28 * Math.sin(time * 1.6 + i * 2.2));
    paintFourPointSparkle(
      ctx,
      options.centerX + Math.cos(angle) * distance,
      starY + Math.sin(angle) * distance * 0.72,
      Math.max(1.1, unit * (2.1 + 1.2 * pulse)),
      i % 2 === 0 ? P.goldLight : P.spark,
      0.38 + 0.32 * pulse,
    );
  }
  ctx.restore();

  ctx.restore();
}

/* ───────────── 拾取爆闪 ───────────── */

export interface StarPickupBurstPaintOptions {
  centerX: number;
  centerY: number;
  /** 爆闪基准半径（世界像素），缺省 30 px */
  radiusPx?: number;
  /** 0–1 动画进度 */
  progress: number;
  seed?: number;
}

/** 拾取瞬间的金色扩散环 + 星芒爆闪（无音效，仅视觉反馈） */
export function paintStarPickupBurst(
  ctx: CanvasRenderingContext2D,
  options: StarPickupBurstPaintOptions,
): void {
  const progress = clamp01(options.progress);
  if (progress >= 1) return;
  const radius = Math.max(8, Number.isFinite(options.radiusPx) ? (options.radiusPx as number) : 30);
  const seed = Number.isFinite(options.seed) ? (options.seed as number) : 0;
  const alpha = 1 - progress;
  const eased = 1 - Math.pow(1 - progress, 2.4);
  const cx = options.centerX;
  const cy = options.centerY;

  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.globalCompositeOperation = 'lighter';

  // 中心白热星核
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius * (0.4 + eased * 0.35));
  core.addColorStop(0, rgba(P.white, 0.9));
  core.addColorStop(0.25, rgba(P.goldLight, 0.55));
  core.addColorStop(1, rgba(P.gold, 0));
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(cx, cy, radius * (0.4 + eased * 0.35), 0, TAU);
  ctx.fill();

  // 扩散金环
  ctx.beginPath();
  ctx.arc(cx, cy, radius * (0.35 + eased * 1.45), 0, TAU);
  ctx.strokeStyle = rgba(P.goldLight, 0.75 * (1 - progress));
  ctx.lineWidth = Math.max(1, radius * 0.035 * (1 - progress) + 0.5);
  ctx.stroke();

  // 8 道星芒
  for (let i = 0; i < 8; i += 1) {
    const angle = seed + (i * TAU) / 8;
    const inner = radius * (0.18 + eased * 0.2);
    const outer = radius * (0.5 + eased * (1.05 + (i % 2) * 0.35));
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
    ctx.lineTo(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
    ctx.strokeStyle = rgba(i % 2 === 0 ? P.core : P.gold, 0.55 * (1 - progress));
    ctx.lineWidth = Math.max(1, radius * 0.022);
    ctx.stroke();
  }
  ctx.restore();
}

/* ───────────── 离屏渲染（预览 / 烘焙） ───────────── */

export type StarRenderOptions = Partial<StarPickupPaintOptions> & { pixelSize?: number };

/** 渲染透明底星道具画布（浏览器环境；预览页与后续烘焙共用） */
export function renderStarPickupCanvas(options: StarRenderOptions = {}): HTMLCanvasElement {
  const { pixelSize = 256, ...paintOptions } = options;
  const canvas = document.createElement('canvas');
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  const unit = pixelSize / STAR_ART_MODEL.masterSize;
  paintStarPickup(ctx, {
    ...paintOptions,
    centerX: paintOptions.centerX ?? STAR_ART_MODEL.anchor[0] * unit,
    centerY: paintOptions.centerY ?? STAR_ART_MODEL.anchor[1] * unit,
    radiusPx: paintOptions.radiusPx ?? STAR_ART_MODEL.outerRadius * unit,
    time: paintOptions.time ?? 0,
  });
  return canvas;
}