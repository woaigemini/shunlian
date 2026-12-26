/**
 * 四种底盘的贴图生成（贴图层）
 *
 * 以 128 × 128 母版坐标程序化绘制透明底 RGBA 精灵：
 * - 材质：哑光陶瓷装甲、深色机械骨架、橡胶 / 履带、金属件
 * - 核心：深色底座 + 职业色环 + 白色高热核心 + 四段式共振光环
 * - 默认在动力峰上烘焙；也支持传入任意核心规格、装甲层数与旋转参数
 *
 * 所有尺寸参数均在母版单位（128 基准）下定义，通过 scale 适配任意输出分辨率。
 */

import { CORE_POWER_BUMPS } from './corePower';
import {
  CHASSIS_ANCHOR,
  CHASSIS_MASTER_SIZE,
  CHASSIS_MODELS,
  computeTrackMotion,
  computeWheelMotion,
  coreDiameterForSpec,
  type ChassisId,
  type ChassisModel,
  type ExhaustSpec,
  type GrilleSpec,
  type PlateTone,
  type SkirtSpec,
  type TrackSpec,
  type TurretInterfaceSpec,
  type Vec2,
  type WheelSpec,
} from './chassisModel';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

/** 固定材质色（见美术规范） */
export const CHASSIS_PALETTE = {
  structure: '#0B1424',
  mechanical: '#1B2940',
  mechanicalHi: '#2E4364',
  mechanicalLight: '#46618A',
  ceramic: '#C7D3E4',
  ceramicShade: '#8EA0BA',
  highlight: '#EDF3FB',
  seam: '#07101E',
  core: '#FFFFFF',
} as const;

export const CHASSIS_TEXTURE_META = {
  masterSize: CHASSIS_MASTER_SIZE,
  anchor: { x: CHASSIS_ANCHOR[0], y: CHASSIS_ANCHOR[1] },
  /** 烘焙贴图默认尺寸（2× 母版） */
  pixels: 256,
  scale: 2,
} as const;

export interface ChassisPaintOptions {
  /** 绘制中心（目标像素坐标） */
  centerX?: number;
  centerY?: number;
  /** 缩放：1 = 128 母版像素，2 = 256 像素 */
  scale?: number;
  /** 旋转弧度；0 表示车头朝右 */
  rotation?: number;
  /** 归一化核心规格；默认取该底盘的共振峰值 */
  coreSpec?: number;
  /** 装甲加厚层数（0–2）：每层向外增加 2px 板厚并多拆一片裙甲 */
  armorLevel?: number;
  /** 轮毂旋转角（弧度）：同时驱动物理胎面滚动与轮毂辐条旋转 */
  wheelRotation?: number;
  /** 炮台座圈类型（默认 'universal'；传 'heavy-ring' 时画加厚专用重座圈锁环） */
  mountType?: string;
  /** 履带滚动偏移（母版像素） */
  treadOffset?: number;
  /** 共振强度（0–1）；默认由 coreSpec 推导 */
  resonance?: number;
  /** 是否绘制转动平台图层（默认 true；传 false 只画车体层，便于把平台作为独立图层单独旋转绘制） */
  includePlatform?: boolean;
  /** 转动平台绕自身回转中心的旋转角（弧度），默认 0 */
  platformRotation?: number;
}

export type ChassisRenderOptions = Omit<ChassisPaintOptions, 'centerX' | 'centerY' | 'scale'> & {
  /** 输出画布边长（像素），默认 128；烘焙贴图使用 256 */
  pixelSize?: number;
};

/* ───────────────────────── 颜色与路径工具 ───────────────────────── */

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function clampArmorLevel(level: number): 0 | 1 | 2 {
  return Math.min(2, Math.max(0, Math.round(level))) as 0 | 1 | 2;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const value = Number.parseInt(full, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.min(1, Math.max(0, alpha))})`;
}

function mixHex(from: string, to: string, t: number): string {
  const [r1, g1, b1] = hexToRgb(from);
  const [r2, g2, b2] = hexToRgb(to);
  const mix = (a: number, b: number) => Math.round(a + (b - a) * t);
  const value = (mix(r1, r2) << 16) | (mix(g1, g2) << 8) | mix(b1, b2);
  return `#${value.toString(16).padStart(6, '0').toUpperCase()}`;
}

function roundedPolygonPath(
  ctx: CanvasRenderingContext2D,
  points: readonly Vec2[],
  radius: number,
): void {
  const n = points.length;
  ctx.beginPath();
  if (n < 3) return;
  const first = points[0];
  const last = points[n - 1];
  ctx.moveTo((last[0] + first[0]) / 2, (last[1] + first[1]) / 2);
  for (let i = 0; i < n; i += 1) {
    const prev = points[(i - 1 + n) % n];
    const corner = points[i];
    const next = points[(i + 1) % n];
    const d1 = Math.hypot(corner[0] - prev[0], corner[1] - prev[1]);
    const d2 = Math.hypot(next[0] - corner[0], next[1] - corner[1]);
    const r = Math.max(0, Math.min(radius, d1 * 0.45, d2 * 0.45));
    ctx.arcTo(corner[0], corner[1], next[0], next[1], r);
  }
  ctx.closePath();
}

function circlePath(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(0, r), 0, TAU);
}

/** 45° 切角矩形路径（直线切面）：四角各切去 cut 尺寸的等腰直角三角形 */
function chamferBoxPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  cut: number,
): void {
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

function arcPoints(
  cx: number,
  cy: number,
  radius: number,
  a0: number,
  a1: number,
  count: number,
): Vec2[] {
  const points: Vec2[] = [];
  for (let i = 0; i <= count; i += 1) {
    const a = a0 + ((a1 - a0) * i) / count;
    points.push([cx + Math.cos(a) * radius, cy + Math.sin(a) * radius]);
  }
  return points;
}

function boundsOf(points: readonly Vec2[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

/* ───────────────────────── 核心视觉 ───────────────────────── */

/**
 * 核心规格与四个动力峰的原始共振强度（0–1）。
 * 取四个高斯峰中响应最强者：峰上 ≈ 0.98–1，谷底约 0.26–0.44。
 */
export function coreResonance(specX: number): number {
  const x = clamp01(specX);
  let strongest = 0;
  for (const bump of CORE_POWER_BUMPS) {
    const z = (x - bump.center) / bump.width;
    strongest = Math.max(strongest, Math.exp(-0.5 * z * z));
  }
  return strongest;
}

/** 把原始共振映射成视觉强度：峰上接近 1，谷底明显变暗 */
function resonanceVisual(resonance: number): number {
  return clamp01((clamp01(resonance) - 0.12) / 0.88);
}

/* ───────────────────────── 材质与基础部件 ───────────────────────── */

/** 陶瓷装甲表面：干净的细拉丝纹，不做噪点旧化 */
function paintCeramicGrain(
  ctx: CanvasRenderingContext2D,
  points: readonly Vec2[],
  tone: PlateTone,
): void {
  const { minX, minY, maxX, maxY } = boundsOf(points);
  const lightAlpha = tone === 'ceramic' ? 0.075 : 0.055;
  const darkAlpha = tone === 'ceramic' ? 0.035 : 0.05;
  ctx.save();
  ctx.lineWidth = 0.7;
  for (let y = Math.floor(minY) + 1.4; y <= maxY; y += 3.1) {
    ctx.strokeStyle = rgba(CHASSIS_PALETTE.core, lightAlpha);
    ctx.beginPath();
    ctx.moveTo(minX - 2, y);
    ctx.lineTo(maxX + 2, y);
    ctx.stroke();
    ctx.strokeStyle = rgba(CHASSIS_PALETTE.seam, darkAlpha);
    ctx.beginPath();
    ctx.moveTo(minX - 2, y + 0.8);
    ctx.lineTo(maxX + 2, y + 0.8);
    ctx.stroke();
  }
  ctx.restore();
}

interface CeramicShapeStyle {
  tone?: PlateTone;
  seamWidth?: number;
  highlightAlpha?: number;
  grain?: boolean;
}

/** 一块圆角陶瓷装甲板：底色、拉丝纹、内侧倒角高光、深色接缝 */
function paintCeramicShape(
  ctx: CanvasRenderingContext2D,
  points: readonly Vec2[],
  radius: number,
  style: CeramicShapeStyle = {},
): void {
  const tone = style.tone ?? 'ceramic';
  const seamWidth = style.seamWidth ?? 2.2;
  const highlightAlpha = style.highlightAlpha ?? (tone === 'ceramic' ? 0.62 : 0.34);
  const base = tone === 'ceramic' ? CHASSIS_PALETTE.ceramic : CHASSIS_PALETTE.ceramicShade;

  ctx.save();
  roundedPolygonPath(ctx, points, radius);
  ctx.fillStyle = base;
  ctx.fill();

  ctx.save();
  roundedPolygonPath(ctx, points, radius);
  ctx.clip();
  if (style.grain !== false) paintCeramicGrain(ctx, points, tone);
  // 内侧倒角高光：裁切后描边只保留内侧一半
  roundedPolygonPath(ctx, points, radius);
  ctx.strokeStyle = rgba(CHASSIS_PALETTE.highlight, highlightAlpha);
  ctx.lineWidth = 2.0;
  ctx.stroke();
  ctx.restore();

  roundedPolygonPath(ctx, points, radius);
  ctx.strokeStyle = CHASSIS_PALETTE.seam;
  ctx.lineWidth = seamWidth;
  ctx.stroke();
  ctx.restore();
}

/** 叠甲外沿：每增加一层向外扩 2px，并留下层间沟槽与深色外沿 */
function paintArmorRim(
  ctx: CanvasRenderingContext2D,
  points: readonly Vec2[],
  radius: number,
  armorLevel: 0 | 1 | 2,
): void {
  if (armorLevel === 0) return;
  ctx.save();
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 6;
  for (let layer = armorLevel; layer >= 1; layer -= 1) {
    roundedPolygonPath(ctx, points, radius);
    ctx.strokeStyle = CHASSIS_PALETTE.seam;
    ctx.lineWidth = 2 * (2 * layer + 1.2);
    ctx.stroke();

    roundedPolygonPath(ctx, points, radius);
    ctx.strokeStyle = CHASSIS_PALETTE.ceramic;
    ctx.lineWidth = 2 * (2 * layer + 0.1);
    ctx.stroke();
  }
  ctx.restore();
}

function paintRivet(ctx: CanvasRenderingContext2D, x: number, y: number, radius = 1.15): void {
  circlePath(ctx, x, y, radius);
  ctx.fillStyle = CHASSIS_PALETTE.ceramicShade;
  ctx.fill();
  ctx.strokeStyle = CHASSIS_PALETTE.seam;
  ctx.lineWidth = 0.85;
  ctx.stroke();
  circlePath(ctx, x - radius * 0.24, y - radius * 0.24, radius * 0.36);
  ctx.fillStyle = rgba(CHASSIS_PALETTE.highlight, 0.85);
  ctx.fill();
}

/** 装甲分缝：深色沟槽 + 右下侧细高光 */
function grooveLine(
  ctx: CanvasRenderingContext2D,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  width = 2.0,
): void {
  ctx.save();
  ctx.lineCap = 'butt';
  ctx.strokeStyle = CHASSIS_PALETTE.seam;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(bx, by);
  ctx.stroke();

  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy) || 1;
  let nx = -dy / len;
  let ny = dx / len;
  if (ny < 0 || (Math.abs(ny) < 0.01 && nx < 0)) {
    nx = -nx;
    ny = -ny;
  }
  const offset = width / 2 + 0.55;
  ctx.strokeStyle = rgba(CHASSIS_PALETTE.highlight, 0.5);
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(ax + nx * offset, ay + ny * offset);
  ctx.lineTo(bx + nx * offset, by + ny * offset);
  ctx.stroke();
  ctx.restore();
}

/** 小型机械锁扣 */
function paintLatch(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  angle = 0,
): void {
  const cut = Math.min(w, h) * 0.3;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  chamferBoxPath(ctx, -w / 2, -h / 2, w, h, cut);
  ctx.fillStyle = CHASSIS_PALETTE.mechanical;
  ctx.fill();
  ctx.save();
  chamferBoxPath(ctx, -w / 2, -h / 2, w, h, cut);
  ctx.clip();
  ctx.fillStyle = rgba(CHASSIS_PALETTE.mechanicalLight, 0.7);
  ctx.fillRect(-w / 2 + 0.7, -h / 2 + 0.55, w - 1.4, 0.55);
  ctx.restore();
  chamferBoxPath(ctx, -w / 2, -h / 2, w, h, cut);
  ctx.strokeStyle = CHASSIS_PALETTE.seam;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

/* ───────────────────────── 阴影与底盘骨架 ───────────────────────── */

function paintGroundShadow(ctx: CanvasRenderingContext2D, model: ChassisModel): void {
  const rx = model.size.length / 2 + 2.6;
  const ry = model.size.width / 2 + 2.6;
  ctx.save();
  ctx.translate(0.4, 2.2);
  ctx.scale(1, ry / rx);
  const gradient = ctx.createRadialGradient(0, 0, rx * 0.55, 0, 0, rx);
  gradient.addColorStop(0, 'rgba(2, 6, 14, 0.52)');
  gradient.addColorStop(0.72, 'rgba(2, 6, 14, 0.33)');
  gradient.addColorStop(1, 'rgba(2, 6, 14, 0)');
  ctx.fillStyle = gradient;
  circlePath(ctx, 0, 0, rx);
  ctx.fill();
  ctx.restore();
}

function paintChassisHull(ctx: CanvasRenderingContext2D, model: ChassisModel): void {
  const { points, radius } = model.chassisHull;
  const pal = CHASSIS_PALETTE;

  roundedPolygonPath(ctx, points, radius);
  ctx.fillStyle = pal.structure;
  ctx.fill();

  ctx.save();
  roundedPolygonPath(ctx, points, radius);
  ctx.clip();
  const { minX, maxX, minY, maxY } = boundsOf(points);
  ctx.strokeStyle = rgba(pal.mechanicalHi, 0.55);
  ctx.lineWidth = 0.8;
  for (let y = Math.floor(minY) + 2; y <= maxY; y += 3.6) {
    ctx.beginPath();
    ctx.moveTo(minX, y);
    ctx.lineTo(maxX, y);
    ctx.stroke();
  }
  roundedPolygonPath(ctx, points, radius);
  ctx.strokeStyle = rgba(pal.mechanicalLight, 0.55);
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.restore();

  roundedPolygonPath(ctx, points, radius);
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 2.4;
  ctx.stroke();
}

/* ───────────────────────── 履带与车轮 ───────────────────────── */

function paintTrack(
  ctx: CanvasRenderingContext2D,
  track: TrackSpec,
  side: -1 | 1,
  treadOffset: number,
  wheelRotation = 0,
): void {
  const pal = CHASSIS_PALETTE;
  const cx = track.x ?? 0;
  const cy = track.y * side;
  const x0 = cx - track.length / 2;
  const x1 = cx + track.length / 2;
  const top = cy - track.width / 2;
  // 履带舱四角 45° 切角：直线段 + 斜切端面，替代胶囊圆头
  const cut = Math.min(track.width * 0.42, 3.6);
  const { beltShift, sprocketAngle, endRadius } = computeTrackMotion(track, treadOffset, wheelRotation);

  chamferBoxPath(ctx, x0, top, track.length, track.width, cut);
  ctx.fillStyle = pal.structure;
  ctx.fill();

  ctx.save();
  chamferBoxPath(ctx, x0, top, track.length, track.width, cut);
  ctx.clip();

  // 履带中段内衬（深色带面）
  ctx.fillStyle = '#101C31';
  ctx.fillRect(x0, top + 1.15, track.length, track.width - 2.3);
  // 带面两侧导轨亮线
  ctx.strokeStyle = rgba(pal.mechanicalLight, 0.78);
  ctx.lineWidth = 0.8;
  for (const offset of [-track.width / 2 + 1.7, track.width / 2 - 1.7]) {
    ctx.beginPath();
    ctx.moveTo(x0, cy + offset);
    ctx.lineTo(x1, cy + offset);
    ctx.stroke();
  }

  // 履带板：45° 切角矩形板，随滚动位移沿 X 流动（高对比，俯视清晰读出滚动）
  const start = x0 + cut + 0.4;
  const usable = track.length - 2 * (cut + 0.4);
  const pitch = usable / track.lugs;
  const shift = ((beltShift % pitch) + pitch) % pitch;
  const padW = Math.max(2.1, pitch * 0.56);
  const padH = track.width - 3.0;
  const padCut = 0.75;
  const padFill = mixHex(pal.mechanicalHi, pal.mechanicalLight, 0.42);
  for (let i = -1; i <= track.lugs; i += 1) {
    const lx = start + i * pitch + shift;
    if (lx + padW / 2 < x0 || lx - padW / 2 > x1) continue;
    chamferBoxPath(ctx, lx - padW / 2, cy - padH / 2, padW, padH, padCut);
    ctx.fillStyle = padFill;
    ctx.fill();
    // 板顶亮棱（上缘）
    ctx.fillStyle = rgba(pal.ceramicShade, 0.72);
    ctx.fillRect(lx - padW / 2 + padCut + 0.25, cy - padH / 2 + 0.5, padW - 2 * padCut - 0.5, 0.55);
    // 板间深缝（下缘压暗）
    ctx.fillStyle = rgba(pal.seam, 0.8);
    ctx.fillRect(lx - padW / 2 + 0.35, cy + padH / 2 - 0.85, padW - 0.7, 0.5);
    // 中央导向齿
    ctx.fillStyle = rgba(pal.mechanicalLight, 0.9);
    ctx.fillRect(lx - 0.5, cy - padH / 2 + 1.3, 1.0, padH - 2.6);
  }

  // 诱导轮 / 主动轮（带旋转齿圈与 6 根亮辐条，转动清晰可见；位于切角履带舱两端）
  const gearInset = cut + 0.2;
  for (const ex of [x0 + gearInset, x1 - gearInset]) {
    circlePath(ctx, ex, cy, endRadius);
    ctx.fillStyle = pal.structure;
    ctx.fill();

    // 外圈轮齿（随 sprocketAngle 旋转，直边齿块）
    const teeth = 10;
    ctx.fillStyle = pal.ceramicShade;
    for (let k = 0; k < teeth; k += 1) {
      const a = sprocketAngle + (k * TAU) / teeth;
      ctx.save();
      ctx.translate(ex, cy);
      ctx.rotate(a);
      ctx.fillRect(endRadius - 0.85, -0.44, 1.4, 0.88);
      ctx.restore();
    }

    // 轮盘 + 6 根旋转辐条
    circlePath(ctx, ex, cy, endRadius * 0.8);
    ctx.fillStyle = pal.seam;
    ctx.fill();
    ctx.strokeStyle = pal.ceramic;
    ctx.lineWidth = 1.0;
    ctx.lineCap = 'butt';
    for (let k = 0; k < 6; k += 1) {
      const a = sprocketAngle + (k * TAU) / 6;
      ctx.save();
      ctx.translate(ex, cy);
      ctx.rotate(a);
      ctx.beginPath();
      ctx.moveTo(endRadius * 0.22, 0);
      ctx.lineTo(endRadius * 0.74, 0);
      ctx.stroke();
      ctx.restore();
    }
    circlePath(ctx, ex, cy, endRadius * 0.3);
    ctx.fillStyle = pal.ceramicShade;
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 0.6;
    ctx.stroke();
  }

  // 回带轮（带旋转十字刻线）
  for (const ratio of [0.36, 0.5, 0.64]) {
    const rx = x0 + track.length * ratio;
    circlePath(ctx, rx, cy, 1.05);
    ctx.fillStyle = pal.mechanicalHi;
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 0.7;
    ctx.stroke();
    ctx.save();
    ctx.translate(rx, cy);
    ctx.rotate(beltShift * 0.6);
    ctx.strokeStyle = rgba(pal.highlight, 0.85);
    ctx.lineWidth = 0.45;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(-0.65, 0); ctx.lineTo(0.65, 0);
    ctx.moveTo(0, -0.65); ctx.lineTo(0, 0.65);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  // 内侧倒角高光
  ctx.save();
  chamferBoxPath(ctx, x0, top, track.length, track.width, cut);
  ctx.clip();
  chamferBoxPath(ctx, x0, top, track.length, track.width, cut);
  ctx.strokeStyle = rgba(pal.ceramicShade, 0.45);
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.restore();

  chamferBoxPath(ctx, x0, top, track.length, track.width, cut);
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 2.2;
  ctx.stroke();
}

function paintWheel(
  ctx: CanvasRenderingContext2D,
  wheel: WheelSpec,
  wheelRotation: number,
  accent: string,
  treadOffset = 0,
): void {
  const pal = CHASSIS_PALETTE;
  const { x, y, length, width, hubRadius } = wheel;
  // 胎面四角 45° 切角（直线切面轮胎舱，不用胶囊圆头）
  const corner = width * 0.36;
  // 纯滚动无滑移：胎面位移与轮毂转角严格满足 θ = s / R
  const { travel, hubAngle } = computeWheelMotion(wheel, wheelRotation, treadOffset);

  chamferBoxPath(ctx, x - length / 2, y - width / 2, length, width, corner);
  ctx.fillStyle = pal.structure;
  ctx.fill();

  ctx.save();
  chamferBoxPath(ctx, x - length / 2, y - width / 2, length, width, corner);
  ctx.clip();

  // 滚动越野胎纹：左右交错块状沟槽随 travel 平移（俯视看到胎面真实向后流动）
  const R = length / 2;
  const pitch = R * 1.05;
  const shift = ((travel % pitch) + pitch) % pitch;
  for (let i = -2; i <= 8; i += 1) {
    const bx = x - length / 2 + i * pitch + shift;
    if (bx < x - length / 2 - 3 || bx > x + length / 2 + 3) continue;
    // 前侧错位块与后侧错位块形成越野人字节奏
    const upperShift = pitch * 0.18;
    chamferBoxPath(ctx, bx - 1.05, y - width / 2 + 1.1, 2.1, width * 0.44, 0.55);
    ctx.fillStyle = pal.mechanicalHi;
    ctx.fill();
    chamferBoxPath(ctx, bx - 1.05 + upperShift, y + width * 0.06, 2.1, width * 0.44 - 0.8, 0.55);
    ctx.fillStyle = pal.mechanicalHi;
    ctx.fill();
    // 胎块顶面亮棱
    ctx.fillStyle = rgba(pal.ceramicShade, 0.8);
    ctx.fillRect(bx - 0.85, y - width / 2 + 1.5, 1.7, 0.65);
    ctx.fillRect(bx - 0.85 + upperShift, y + width * 0.06 + 0.35, 1.7, 0.65);
  }

  // 胎侧细线
  chamferBoxPath(ctx, x - length / 2 + 1.1, y - width / 2 + 1.0, length - 2.2, width - 2.0, corner - 0.5);
  ctx.strokeStyle = rgba(pal.mechanicalLight, 0.55);
  ctx.lineWidth = 0.75;
  ctx.stroke();
  ctx.restore();

  // 内侧倒角高光
  ctx.save();
  chamferBoxPath(ctx, x - length / 2, y - width / 2, length, width, corner);
  ctx.clip();
  chamferBoxPath(ctx, x - length / 2, y - width / 2, length, width, corner);
  ctx.strokeStyle = rgba(pal.ceramicShade, 0.42);
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.restore();

  chamferBoxPath(ctx, x - length / 2, y - width / 2, length, width, corner);
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // 外露金属轮辋（亮色外圈把轮毂从深色胎面托出来）
  circlePath(ctx, x, y, hubRadius + 0.75);
  ctx.fillStyle = pal.ceramicShade;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // 轮毂底盘（深槽底）
  circlePath(ctx, x, y, hubRadius);
  ctx.fillStyle = pal.seam;
  ctx.fill();

  // 5 根高对比粗辐条随 hubAngle 同步旋转
  for (let k = 0; k < 5; k += 1) {
    const a = hubAngle + (k * TAU) / 5;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(hubRadius * 0.18, -hubRadius * 0.19);
    ctx.lineTo(hubRadius * 0.94, -hubRadius * 0.12);
    ctx.lineTo(hubRadius * 0.94, hubRadius * 0.12);
    ctx.lineTo(hubRadius * 0.18, hubRadius * 0.19);
    ctx.closePath();
    ctx.fillStyle = pal.ceramic;
    ctx.fill();
    ctx.restore();
  }

  // 醒目旋转扇区标记（职业色 55° 粗弧块，转动时一眼可辨）
  ctx.beginPath();
  ctx.arc(x, y, hubRadius * 0.8, hubAngle - 0.48, hubAngle + 0.48);
  ctx.strokeStyle = accent;
  ctx.lineWidth = Math.max(1.4, hubRadius * 0.38);
  ctx.lineCap = 'butt';
  ctx.stroke();

  // 中心轴心螺母
  circlePath(ctx, x, y, 1.35);
  ctx.fillStyle = pal.mechanicalHi;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 0.8;
  ctx.stroke();
  circlePath(ctx, x - 0.3, y - 0.3, 0.45);
  ctx.fillStyle = rgba(pal.highlight, 0.95);
  ctx.fill();
}

/* ───────────────────────── 格栅与排气口 ───────────────────────── */

function paintGrille(ctx: CanvasRenderingContext2D, spec: GrilleSpec): void {
  const pal = CHASSIS_PALETTE;
  const { x, y, width, height, slats } = spec;
  // 45° 切角矩形外框（直线切面）
  const cut = Math.min(width, height) * 0.3;
  const left = x - width / 2;
  const top = y - height / 2;

  chamferBoxPath(ctx, left, top, width, height, cut);
  ctx.fillStyle = pal.structure;
  ctx.fill();

  ctx.save();
  chamferBoxPath(ctx, left, top, width, height, cut);
  ctx.clip();

  // 百叶：横向切角金属条 + 深色缝隙
  const padY = 0.7;
  const innerH = Math.max(0.8, height - padY * 2);
  const step = innerH / slats;
  const barH = Math.max(0.34, Math.min(1.05, step * 0.58));
  for (let i = 0; i < slats; i += 1) {
    const sy = top + padY + (i + 0.5) * step;
    chamferBoxPath(ctx, left + 1.2, sy - barH / 2, width - 2.4, barH, Math.min(0.34, barH * 0.4));
    ctx.fillStyle = pal.mechanical;
    ctx.fill();
    ctx.fillStyle = rgba(pal.mechanicalLight, 0.66);
    ctx.fillRect(left + 1.7, sy - barH / 2, width - 3.4, Math.max(0.24, barH * 0.38));
  }

  // 内侧倒角
  chamferBoxPath(ctx, left, top, width, height, cut);
  ctx.strokeStyle = rgba(pal.ceramicShade, 0.32);
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.restore();

  chamferBoxPath(ctx, left, top, width, height, cut);
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 2.0;
  ctx.stroke();
}

function paintExhaust(ctx: CanvasRenderingContext2D, spec: ExhaustSpec, accent: string): void {
  const pal = CHASSIS_PALETTE;
  const { x, y, width, height } = spec;
  const cut = Math.min(width, height) * 0.34;
  const left = x - width / 2;
  const top = y - height / 2;

  // 外框：切角金属壳 + 内侧亮倒角 + 深色缝线
  chamferBoxPath(ctx, left, top, width, height, cut);
  ctx.fillStyle = pal.mechanical;
  ctx.fill();
  ctx.save();
  chamferBoxPath(ctx, left, top, width, height, cut);
  ctx.clip();
  chamferBoxPath(ctx, left, top, width, height, cut);
  ctx.strokeStyle = rgba(pal.mechanicalLight, 0.6);
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.restore();
  chamferBoxPath(ctx, left, top, width, height, cut);
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.9;
  ctx.stroke();

  if (spec.style === 'slit') {
    // 车尾双排气细缝：深色切角缝口 + 内侧竖向亮棱
    const slitW = Math.max(0.9, width - 1.0);
    const slitH = Math.max(1.2, height - 1.2);
    chamferBoxPath(ctx, x - slitW / 2, y - slitH / 2, slitW, slitH, Math.min(slitW, slitH) * 0.3);
    ctx.fillStyle = pal.seam;
    ctx.fill();
    ctx.strokeStyle = rgba(accent, 0.55);
    ctx.lineWidth = 0.6;
    ctx.stroke();
    ctx.fillStyle = rgba(pal.mechanicalLight, 0.8);
    ctx.fillRect(x - 0.3, y - slitH / 2 + 0.65, 0.6, slitH - 1.3);
    return;
  }

  // 重型双排气口：切角内腔深槽 + 高温色条 + 白热芯线
  const ventW = Math.max(1.6, width - 2.1);
  const ventH = Math.max(0.9, height - 1.5);
  chamferBoxPath(ctx, x - ventW / 2, y - ventH / 2, ventW, ventH, Math.min(ventW, ventH) * 0.3);
  ctx.fillStyle = pal.seam;
  ctx.fill();

  const glowW = ventW - 1.1;
  const glowH = Math.max(0.35, ventH * 0.38);
  chamferBoxPath(ctx, x - glowW / 2, y - glowH / 2, glowW, glowH, glowH * 0.36);
  ctx.fillStyle = rgba(accent, 0.92);
  ctx.fill();

  const coreW = glowW * 0.56;
  const coreH = Math.max(0.22, glowH * 0.42);
  chamferBoxPath(ctx, x - coreW / 2, y - coreH / 2, coreW, coreH, coreH * 0.36);
  ctx.fillStyle = rgba(mixHex(accent, '#FFFFFF', 0.55), 0.95);
  ctx.fill();
}

/* ───────────────────────── 炮台接口（回转支承座圈）与装甲护环 ───────────────────────── */

/**
 * 炮台座圈接口贴图：按新炮台机制绘制可空置、可安装、绕中心旋转的机械回转支承座圈。
 * - 外法兰固定螺栓（主接口 8 颗、副接口 6 颗）；
 * - 内圈回转支承齿圈 + 中央方向机驱动毂；
 * - 主/副接口通过直径（1 : 0.72）与标识色环区分；不画炮塔与炮管。
 */
function paintTurretInterface(
  ctx: CanvasRenderingContext2D,
  iface: TurretInterfaceSpec,
  accent: string,
  mountType: string,
): void {
  const pal = CHASSIS_PALETTE;
  const mx = iface.x;
  const my = iface.y;
  const r = iface.diameter / 2;
  const isSmall = iface.interfaceSize === 'small';
  const isHeavyRing = mountType.toLowerCase().includes('heavy');

  // 1. 不透明外底衬（盖住下方甲板纹理/核心辉光，保证座圈干净完整）
  circlePath(ctx, mx, my, r + 1.45);
  ctx.fillStyle = pal.seam;
  ctx.fill();

  // 2. 钢制外法兰环
  circlePath(ctx, mx, my, r + 0.85);
  ctx.fillStyle = isHeavyRing ? pal.ceramicShade : pal.mechanicalHi;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // 外法兰顶部倒角亮弧
  ctx.beginPath();
  ctx.arc(mx, my, r - 0.2, Math.PI * 1.05, Math.PI * 1.85);
  ctx.strokeStyle = rgba(pal.highlight, 0.55);
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // 3. 专用 heavy-ring 座圈：加厚警示铜橙锁环
  if (isHeavyRing) {
    circlePath(ctx, mx, my, r - 2.2);
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 2.7;
    ctx.stroke();
    circlePath(ctx, mx, my, r - 2.2);
    ctx.strokeStyle = '#F97316';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // 4. 固定法兰螺栓（主 8 副 6，不随炮塔旋转——属于底盘座圈）
  const boltR = Math.max(0.8, r * 0.078);
  const boltOrbit = r - Math.max(1.45, r * 0.13);
  for (let k = 0; k < iface.bolts; k += 1) {
    const a = (k / iface.bolts) * TAU + Math.PI / iface.bolts;
    const bx = mx + Math.cos(a) * boltOrbit;
    const by = my + Math.sin(a) * boltOrbit;
    paintRivet(ctx, bx, by, boltR);
  }

  // 5. 回转支承内齿圈（方向机啮合齿环）
  const floorR = Math.max(2, r - 4.8);
  circlePath(ctx, mx, my, r - 3.35);
  ctx.fillStyle = pal.structure;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.4;
  ctx.stroke();

  const toothCount = Math.max(14, Math.round(r * 2.2));
  for (let k = 0; k < toothCount; k += 1) {
    const a = (k / toothCount) * TAU;
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(a);
    ctx.strokeStyle = rgba(pal.ceramicShade, 0.62);
    ctx.lineWidth = 0.95;
    ctx.beginPath();
    ctx.moveTo(floorR - 0.2, 0);
    ctx.lineTo(floorR + Math.max(1.2, r * 0.1), 0);
    ctx.stroke();
    ctx.restore();
  }

  // 6. 内腔凹槽底板 + 内圈细亮环
  circlePath(ctx, mx, my, floorR);
  ctx.fillStyle = '#0C182B';
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.3;
  ctx.stroke();

  circlePath(ctx, mx, my, floorR * 0.72);
  ctx.strokeStyle = rgba(pal.mechanicalLight, 0.45);
  ctx.lineWidth = 0.85;
  ctx.stroke();

  // 7. 主/副接口标识色（主接口：完整职业色细环 + 后方双定位点；副接口：四段细弧 + 单点）
  if (!isSmall) {
    circlePath(ctx, mx, my, r - 3.05);
    ctx.strokeStyle = rgba(accent, 0.85);
    ctx.lineWidth = 0.85;
    ctx.stroke();
    for (const off of [-0.34, 0.34]) {
      const a = Math.PI + off;
      circlePath(ctx, mx + Math.cos(a) * (r - 2.2), my + Math.sin(a) * (r - 2.2), 1.0);
      ctx.fillStyle = accent;
      ctx.fill();
    }
  } else {
    for (let k = 0; k < 4; k += 1) {
      const c = (k * Math.PI) / 2;
      ctx.beginPath();
      ctx.arc(mx, my, r - 3.05, c - 0.32, c + 0.32);
      ctx.strokeStyle = rgba(accent, 0.62);
      ctx.lineWidth = 0.75;
      ctx.stroke();
    }
    circlePath(ctx, mx + Math.cos(Math.PI) * (r - 2.15), my + Math.sin(Math.PI) * (r - 2.15), 0.85);
    ctx.fillStyle = rgba(accent, 0.85);
    ctx.fill();
  }

  // 8. 中央方向机驱动毂（十字传动槽 + 定位点）
  const hubR = Math.max(1.6, floorR * 0.34);
  circlePath(ctx, mx, my, hubR);
  ctx.fillStyle = pal.mechanicalHi;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.0;
  ctx.stroke();

  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = Math.max(0.65, hubR * 0.24);
  ctx.beginPath();
  ctx.moveTo(mx - hubR * 0.62, my); ctx.lineTo(mx + hubR * 0.62, my);
  ctx.moveTo(mx, my - hubR * 0.62); ctx.lineTo(mx, my + hubR * 0.62);
  ctx.stroke();

  for (let k = 0; k < 4; k += 1) {
    const a = (45 + k * 90) * DEG;
    circlePath(ctx, mx + Math.cos(a) * floorR * 0.52, my + Math.sin(a) * floorR * 0.52, Math.max(0.42, r * 0.03));
    ctx.fillStyle = rgba(pal.mechanicalLight, 0.85);
    ctx.fill();
  }
}

/* ───────────────────────── 专门的转动平台（独立图层） ───────────────────────── */

/**
 * 车体甲板上的转动平台安装凹槽（属于车体图层）：
 * 平台下方的一圈深色环槽 + 固定螺栓，平台层单独旋转/移开后车体仍完整可读。
 */
function paintPlatformWell(ctx: CanvasRenderingContext2D, model: ChassisModel): void {
  const pal = CHASSIS_PALETTE;
  const pf = model.platform;
  const pad = pf.armoredRim ? 2.4 : 1.55;
  const R = pf.radius + pad;

  circlePath(ctx, pf.x, pf.y, R);
  ctx.fillStyle = pal.structure;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.9;
  ctx.stroke();

  // 环槽内圈金属亮边
  circlePath(ctx, pf.x, pf.y, R - 1.0);
  ctx.strokeStyle = rgba(pal.mechanicalLight, 0.6);
  ctx.lineWidth = 0.7;
  ctx.stroke();

  // 环槽上的固定螺栓（属于车体，不随平台转动）
  const bolts = 10;
  for (let k = 0; k < bolts; k += 1) {
    const a = ((k + 0.5) / bolts) * TAU;
    paintRivet(ctx, pf.x + Math.cos(a) * (R - 0.95), pf.y + Math.sin(a) * (R - 0.95), 0.72);
  }
}

/** 重型转动平台的外圈叠甲护环：分段陶瓷装甲块，随平台整体回转 */
function paintPlatformArmorRim(ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number): void {
  const pal = CHASSIS_PALETTE;
  const inner = R + 0.35;
  const outer = R + 2.75;
  const count = 10;
  const gapDeg = 3.0;
  const segDeg = 360 / count - gapDeg;

  // 深色底衬
  ctx.beginPath();
  ctx.arc(cx, cy, outer + 0.85, 0, TAU);
  ctx.arc(cx, cy, inner - 0.35, 0, TAU, true);
  ctx.closePath();
  ctx.fillStyle = pal.seam;
  ctx.fill();

  for (let i = 0; i < count; i += 1) {
    const a0 = i * (segDeg + gapDeg) * DEG;
    const a1 = a0 + segDeg * DEG;
    const outerPts = arcPoints(cx, cy, outer, a0, a1, 6);
    const innerPts = arcPoints(cx, cy, inner, a1, a0, 6);
    const points: Vec2[] = [...outerPts, ...innerPts];

    roundedPolygonPath(ctx, points, 1.0);
    ctx.fillStyle = pal.ceramic;
    ctx.fill();
    ctx.save();
    roundedPolygonPath(ctx, points, 1.0);
    ctx.clip();
    ctx.beginPath();
    ctx.arc(cx, cy, outer - 0.85, a0, a1);
    ctx.strokeStyle = rgba(pal.highlight, 0.74);
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, inner + 0.95, a0, a1);
    ctx.strokeStyle = rgba(pal.ceramicShade, 0.9);
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.restore();

    roundedPolygonPath(ctx, points, 1.0);
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    const midAngle = (a0 + a1) / 2;
    const midRadius = (inner + outer) / 2;
    paintRivet(ctx, cx + Math.cos(midAngle) * midRadius, cy + Math.sin(midAngle) * midRadius, 0.85);
  }
}

/**
 * 转动平台盘面（不含炮塔接口座圈）：外圈回转齿环 + 陶瓷转盘甲板 + 方位标记。
 * 方位标记不对称（正前方 +X 职业色箭头 + 90°/180°/270° 刻线），平台旋转时朝向清晰可读。
 */
function paintPlatformDeck(ctx: CanvasRenderingContext2D, model: ChassisModel): void {
  const pal = CHASSIS_PALETTE;
  const pf = model.platform;
  const cx = pf.x;
  const cy = pf.y;
  const R = pf.radius;
  const accent = model.accent;

  // 1. 底部投影：让平台从甲板上“浮”起
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx + 0.5, cy + 1.7, R + 0.9, 0, TAU);
  ctx.fillStyle = 'rgba(3, 8, 18, 0.42)';
  ctx.fill();
  ctx.restore();

  // 2. 外圈回转齿环
  circlePath(ctx, cx, cy, R);
  ctx.fillStyle = pal.mechanicalHi;
  ctx.fill();
  ctx.save();
  circlePath(ctx, cx, cy, R);
  ctx.clip();
  const teeth = Math.round(R * 1.45);
  for (let k = 0; k < teeth; k += 1) {
    const a = (k / teeth) * TAU;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(a);
    ctx.fillStyle = rgba(pal.seam, 0.72);
    ctx.fillRect(R - 1.55, -0.42, 1.25, 0.84);
    ctx.fillStyle = rgba(pal.ceramicShade, 0.42);
    ctx.fillRect(R - 1.55, -0.42, 0.32, 0.84);
    ctx.restore();
  }
  circlePath(ctx, cx, cy, R - 1.8);
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.restore();
  circlePath(ctx, cx, cy, R);
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 2.3;
  ctx.stroke();

  // 3. 转盘主甲板（陶瓷盘 + 拉丝纹 + 内侧倒角）
  const deckR = R - 2.5;
  circlePath(ctx, cx, cy, deckR);
  ctx.fillStyle = pal.ceramicShade;
  ctx.fill();
  ctx.save();
  circlePath(ctx, cx, cy, deckR);
  ctx.clip();
  ctx.strokeStyle = rgba(pal.core, 0.075);
  ctx.lineWidth = 0.7;
  for (let gy = cy - deckR + 1.5; gy <= cy + deckR; gy += 3.0) {
    ctx.beginPath();
    ctx.moveTo(cx - deckR, gy);
    ctx.lineTo(cx + deckR, gy);
    ctx.stroke();
  }
  ctx.strokeStyle = rgba(pal.seam, 0.5);
  ctx.lineWidth = 1.0;
  for (const a of [Math.PI / 4, (Math.PI * 3) / 4, (Math.PI * 5) / 4, (Math.PI * 7) / 4]) {
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * (deckR - 3.0), cy + Math.sin(a) * (deckR - 3.0));
    ctx.lineTo(cx + Math.cos(a) * deckR, cy + Math.sin(a) * deckR);
    ctx.stroke();
  }
  circlePath(ctx, cx, cy, deckR);
  ctx.strokeStyle = rgba(pal.highlight, 0.55);
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.restore();
  circlePath(ctx, cx, cy, deckR);
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.7;
  ctx.stroke();

  // 4. 方位标记：正前方 (+X) 职业色三角箭头 + 90°/180°/270° 刻线
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.moveTo(R + 0.55, 0);
  ctx.lineTo(R - 4.1, -2.6);
  ctx.lineTo(R - 4.1, 2.6);
  ctx.closePath();
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.1;
  ctx.stroke();
  for (const deg of [90, 180, 270]) {
    ctx.save();
    ctx.rotate(deg * DEG);
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 3.4;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(R - 4.3, 0);
    ctx.lineTo(R - 1.2, 0);
    ctx.stroke();
    ctx.strokeStyle = rgba(accent, 0.9);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(R - 4.0, 0);
    ctx.lineTo(R - 1.5, 0);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  // 5. 周边法兰铆钉（落在齿环内侧）
  const boltOrbit = R - 2.0;
  const boltCount = pf.armoredRim ? 12 : 10;
  for (let k = 0; k < boltCount; k += 1) {
    const a = ((k + 0.5) / boltCount) * TAU;
    paintRivet(ctx, cx + Math.cos(a) * boltOrbit, cy + Math.sin(a) * boltOrbit, 0.8);
  }

  // 6. 重型：平台外圈叠甲护环（分段陶瓷装甲块，随平台整体回转）
  if (pf.armoredRim) paintPlatformArmorRim(ctx, cx, cy, R);
}

/**
 * 转动平台图层：把盘面与全部炮塔接口座圈作为同一块可回转部件绘制。
 * platformRotation 绕平台回转中心 (pf.x, pf.y) 施加，车体与核心保持不动。
 */
function paintTurretPlatformLayer(
  ctx: CanvasRenderingContext2D,
  model: ChassisModel,
  platformRotation: number,
  mountType: string,
): void {
  const pf = model.platform;
  ctx.save();
  ctx.translate(pf.x, pf.y);
  ctx.rotate(platformRotation);
  ctx.translate(-pf.x, -pf.y);
  paintPlatformDeck(ctx, model);
  for (const iface of model.interfaces) {
    paintTurretInterface(ctx, iface, model.accent, mountType);
  }
  ctx.restore();
}

/** 重型坦克：核心光环的“装甲冠”——四块对角装甲块，不遮挡白色核心 */
function paintCoreCrown(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  haloRadius: number,
): void {
  const inner = haloRadius + 2.0;
  const outer = haloRadius + 5.0;
  const halfAngle = 13 * DEG;
  for (const deg of [45, 135, 225, 315]) {
    const center = deg * DEG;
    const outerPts = arcPoints(cx, cy, outer, center - halfAngle, center + halfAngle, 5);
    const innerPts = arcPoints(cx, cy, inner, center + halfAngle, center - halfAngle, 5);
    const points: Vec2[] = [...outerPts, ...innerPts];
    paintCeramicShape(ctx, points, 1.8, { seamWidth: 1.7, highlightAlpha: 0.62 });
    const mid = (inner + outer) / 2;
    paintRivet(ctx, cx + Math.cos(center) * mid, cy + Math.sin(center) * mid, 1.1);
  }
}

/* ───────────────────────── 能量核心 ───────────────────────── */

function paintCore(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  coreDiameter: number,
  accent: string,
  resonance: number,
  withCrown: boolean,
): void {
  const pal = CHASSIS_PALETTE;
  const R = coreDiameter / 2;
  const haloR = R + 4.8;
  const visual = resonanceVisual(resonance);

  // 光环外扩散光
  const glowRadius = haloR + 8;
  const haloGlow = ctx.createRadialGradient(cx, cy, Math.max(0, haloR - 6), cx, cy, glowRadius);
  haloGlow.addColorStop(0, rgba(accent, 0));
  haloGlow.addColorStop(0.36, rgba(accent, 0.04 + 0.06 * visual));
  haloGlow.addColorStop(0.56, rgba(accent, 0.1 + 0.22 * visual));
  haloGlow.addColorStop(0.78, rgba(accent, 0.04 + 0.08 * visual));
  haloGlow.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = haloGlow;
  circlePath(ctx, cx, cy, glowRadius);
  ctx.fill();

  // 重型装甲冠：画在扩散光之上、光环之下，保持干净的陶瓷色而不被辉光染成棕色
  if (withCrown) paintCoreCrown(ctx, cx, cy, haloR);

  // 四段式共振光环：接近峰值时四段最亮、缺口最小；谷底时变暗、缺口拉大
  const gapDeg = 46 - 34 * visual;
  const span = Math.PI / 2 - gapDeg * DEG;
  const alpha = 0.24 + 0.76 * visual;
  const lineWidth = 1.8 + 0.82 * visual;
  const hotLine = mixHex(accent, '#FFFFFF', 0.58);
  for (let k = 0; k < 4; k += 1) {
    const center = (k * Math.PI) / 2;
    const a0 = center - span / 2;
    const a1 = center + span / 2;

    ctx.beginPath();
    ctx.arc(cx, cy, haloR, a0, a1);
    ctx.lineCap = 'round';
    ctx.strokeStyle = rgba(pal.seam, 0.62);
    ctx.lineWidth = lineWidth + 2.3;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, haloR, a0, a1);
    ctx.strokeStyle = rgba(accent, alpha);
    ctx.lineWidth = lineWidth;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, haloR, a0, a1);
    ctx.strokeStyle = rgba(hotLine, alpha * 0.85);
    ctx.lineWidth = lineWidth * 0.34;
    ctx.stroke();
  }

  // 深色底座
  const baseR = R + 2.4;
  circlePath(ctx, cx, cy, baseR);
  ctx.fillStyle = pal.structure;
  ctx.fill();

  ctx.save();
  circlePath(ctx, cx, cy, baseR);
  ctx.clip();
  circlePath(ctx, cx, cy, baseR);
  ctx.strokeStyle = rgba(pal.mechanicalLight, 0.55);
  ctx.lineWidth = 2.0;
  ctx.stroke();

  // 白色核心外溢的柔和辉光（只落在底座内）
  const coreR = R - 2.75;
  const whiteGlow = ctx.createRadialGradient(cx, cy, coreR * 0.55, cx, cy, coreR + 2.5);
  whiteGlow.addColorStop(0, 'rgba(255, 255, 255, 0.62)');
  whiteGlow.addColorStop(0.55, rgba(mixHex(accent, '#FFFFFF', 0.62), 0.34));
  whiteGlow.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = whiteGlow;
  circlePath(ctx, cx, cy, coreR + 2.5);
  ctx.fill();
  ctx.restore();

  circlePath(ctx, cx, cy, baseR);
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 2.4;
  ctx.stroke();

  // 职业色环
  const ringR = R - 0.15;
  circlePath(ctx, cx, cy, ringR);
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 4.5;
  ctx.stroke();
  circlePath(ctx, cx, cy, ringR);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2.45;
  ctx.stroke();
  circlePath(ctx, cx, cy, ringR + 0.55);
  ctx.strokeStyle = rgba(hotLine, 0.8);
  ctx.lineWidth = 0.55;
  ctx.stroke();

  // 白色高热核心
  const hot = ctx.createRadialGradient(
    cx - coreR * 0.2,
    cy - coreR * 0.24,
    coreR * 0.05,
    cx,
    cy,
    coreR,
  );
  hot.addColorStop(0, '#FFFFFF');
  hot.addColorStop(0.52, '#FFFFFF');
  hot.addColorStop(0.8, mixHex(accent, '#FFFFFF', 0.78));
  hot.addColorStop(0.95, mixHex(accent, '#FFFFFF', 0.56));
  hot.addColorStop(1, mixHex(accent, '#FFFFFF', 0.42));
  ctx.fillStyle = hot;
  circlePath(ctx, cx, cy, coreR);
  ctx.fill();

  // 核心表面的细高光弧（保持白色高热观感）
  ctx.beginPath();
  ctx.arc(cx, cy, coreR * 0.72, -150 * DEG, -78 * DEG);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.lineWidth = coreR * 0.1;
  ctx.lineCap = 'round';
  ctx.stroke();
}

/* ───────────────────────── 侧裙 ───────────────────────── */

function paintSkirts(
  ctx: CanvasRenderingContext2D,
  model: ChassisModel,
  armorLevel: 0 | 1 | 2,
): void {
  const s: SkirtSpec | null = model.skirt;
  if (!s) return;
  const pal = CHASSIS_PALETTE;

  const outerY = s.outerY + 2 * armorLevel;
  const innerY = s.outerY - s.thickness;
  const pieces = s.pieces + armorLevel;
  const span = s.xEnd - s.xStart;
  const usable = span - s.gap * (pieces - 1);
  const pieceLen = usable / pieces;
  if (pieceLen <= 0) return;
  const bandH = outerY - innerY;

  for (const side of [-1, 1] as const) {
    // 从后往前绘制：前一片压住后一片，形成叠压感
    for (let i = 0; i < pieces; i += 1) {
      const x0 = s.xStart + i * (pieceLen + s.gap);
      const x1 = x0 + pieceLen;
      const yTop = side === 1 ? innerY : -outerY;
      const yMid = side === 1 ? (innerY + outerY) / 2 : -(innerY + outerY) / 2;

      chamferBoxPath(ctx, x0, yTop, pieceLen, bandH, s.radius);
      ctx.fillStyle = pal.ceramic;
      ctx.fill();

      ctx.save();
      chamferBoxPath(ctx, x0, yTop, pieceLen, bandH, s.radius);
      ctx.clip();

      // 拉丝纹
      ctx.strokeStyle = rgba(pal.core, 0.075);
      ctx.lineWidth = 0.7;
      for (let gy = yTop + 1.5; gy < yTop + bandH; gy += 2.9) {
        ctx.beginPath();
        ctx.moveTo(x0, gy);
        ctx.lineTo(x1, gy);
        ctx.stroke();
      }

      // 内侧倒角高光
      chamferBoxPath(ctx, x0, yTop, pieceLen, bandH, s.radius);
      ctx.strokeStyle = rgba(pal.highlight, 0.6);
      ctx.lineWidth = 2.0;
      ctx.stroke();

      // 叠甲：在每层新增板的根部刻出分层沟槽，并在新板外半部加高光
      for (let layer = 1; layer <= armorLevel; layer += 1) {
        const boundary = s.outerY + 2 * (layer - 1);
        const gy = side * (boundary + 0.15);
        const lineStart = x0 + Math.min(s.radius, pieceLen * 0.25);
        const lineEnd = x1 - Math.min(s.radius, pieceLen * 0.25);

        ctx.strokeStyle = pal.seam;
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.moveTo(lineStart, gy);
        ctx.lineTo(lineEnd, gy);
        ctx.stroke();

        ctx.strokeStyle = rgba(pal.highlight, 0.85);
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(lineStart + 0.5, gy + side * 0.95);
        ctx.lineTo(lineEnd - 0.5, gy + side * 0.95);
        ctx.stroke();
      }
      ctx.restore();

      chamferBoxPath(ctx, x0, yTop, pieceLen, bandH, s.radius);
      ctx.strokeStyle = pal.seam;
      ctx.lineWidth = 2.3;
      ctx.stroke();

      // 铆钉
      paintRivet(ctx, x0 + Math.min(4.3, pieceLen * 0.2), yMid, 1.1);

      // 裙甲职业色刻线
      if (model.skirtAccent && pieceLen > 13) {
        const tx0 = x1 - 7.2;
        const tx1 = x1 - 3.1;
        const ty = yMid + side * 0.1;
        ctx.save();
        ctx.lineCap = 'butt';
        ctx.strokeStyle = pal.seam;
        ctx.lineWidth = 3.0;
        ctx.beginPath();
        ctx.moveTo(tx0, ty);
        ctx.lineTo(tx1, ty);
        ctx.stroke();
        ctx.strokeStyle = model.accent;
        ctx.lineWidth = 1.45;
        ctx.beginPath();
        ctx.moveTo(tx0, ty);
        ctx.lineTo(tx1, ty);
        ctx.stroke();
        ctx.restore();
      }
    }
  }
}

/* ───────────────────────── 首上甲色条 ───────────────────────── */

function paintFrontStripe(ctx: CanvasRenderingContext2D, model: ChassisModel): void {
  const stripe = model.frontStripe;
  if (!stripe) return;
  const { fromX, toX, width } = stripe;
  const half = width / 2;
  // 方盒切面色条：等宽矩形条 + 45° 切角端头，深色包边 + 中线高光（规则对称，不再收窄）
  ctx.save();
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 6;

  chamferBoxPath(ctx, fromX, -half, toX - fromX, width, Math.min(0.7, width * 0.35));
  ctx.strokeStyle = CHASSIS_PALETTE.seam;
  ctx.lineWidth = 1.9;
  ctx.stroke();
  ctx.fillStyle = model.accent;
  ctx.fill();

  ctx.lineCap = 'butt';
  ctx.strokeStyle = rgba(CHASSIS_PALETTE.core, 0.52);
  ctx.lineWidth = Math.max(0.45, width * 0.2);
  ctx.beginPath();
  ctx.moveTo(fromX + 0.9, 0);
  ctx.lineTo(toX - 0.9, 0);
  ctx.stroke();

  ctx.strokeStyle = rgba(CHASSIS_PALETTE.highlight, 0.72);
  ctx.lineWidth = Math.max(0.4, width * 0.18);
  ctx.beginPath();
  ctx.moveTo(fromX + 1.0, -half * 0.56);
  ctx.lineTo(toX - 1.0, -half * 0.56);
  ctx.stroke();
  ctx.restore();
}

/* ───────────────────────── 各底盘专属细节 ───────────────────────── */

function paintRivets(ctx: CanvasRenderingContext2D, points: readonly Vec2[], radius = 1.15): void {
  for (const [x, y] of points) paintRivet(ctx, x, y, radius);
}

/** 车头两侧小灯（切角灯壳 + 切角发光灯芯），按左右镜像绘制；angle 让灯体与相邻装甲棱线平行 */
function paintHeadlights(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale = 1,
  angle = 0,
): void {
  const pal = CHASSIS_PALETTE;
  const w = 3.4 * scale;
  const h = 2.3 * scale;
  const cut = 0.78 * scale;
  const seamW = Math.max(0.8, 0.95 * scale);
  for (const side of [-1, 1] as const) {
    ctx.save();
    ctx.translate(x, side * y);
    ctx.rotate(-side * angle);
    // 切角灯壳
    chamferBoxPath(ctx, -w / 2, -h / 2, w, h, cut);
    ctx.fillStyle = pal.mechanical;
    ctx.fill();
    ctx.save();
    chamferBoxPath(ctx, -w / 2, -h / 2, w, h, cut);
    ctx.clip();
    ctx.fillStyle = rgba(pal.ceramicShade, 0.38);
    ctx.fillRect(w * 0.12, -h / 2, w * 0.3, h);
    ctx.restore();
    chamferBoxPath(ctx, -w / 2, -h / 2, w, h, cut);
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = seamW;
    ctx.stroke();
    // 切角发光灯芯
    const lw = 1.35 * scale;
    const lh = 1.05 * scale;
    const lc = 0.42 * scale;
    const lx = -w * 0.12;
    chamferBoxPath(ctx, lx - lw / 2, -lh / 2, lw, lh, lc);
    ctx.fillStyle = rgba(pal.highlight, 0.94);
    ctx.fill();
    chamferBoxPath(ctx, lx - lw * 0.22, -lh * 0.22, lw * 0.44, lh * 0.44, lc * 0.45);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.restore();
  }
}

function paintChassisDetails(ctx: CanvasRenderingContext2D, model: ChassisModel): void {
  const pal = CHASSIS_PALETTE;

  switch (model.id) {
    case 'armored-car': {
      // 车体两侧切角踏板（前后轮之间，跨越甲板缘与骨架侧翼，左右前后对称）
      for (const side of [-1, 1] as const) {
        const top = side === 1 ? 17.8 : -20.4;
        chamferBoxPath(ctx, -8.6, top, 17.2, 2.6, 0.7);
        ctx.fillStyle = pal.mechanical;
        ctx.fill();
        ctx.save();
        chamferBoxPath(ctx, -8.6, top, 17.2, 2.6, 0.7);
        ctx.clip();
        ctx.fillStyle = rgba(pal.mechanicalLight, 0.72);
        ctx.fillRect(-7.6, top + 0.4, 15.2, 0.42);
        ctx.fillStyle = rgba(pal.seam, 0.8);
        for (const gx of [-5.0, -0.3, 4.4]) ctx.fillRect(gx, top + 0.35, 0.6, 1.9);
        ctx.restore();
        chamferBoxPath(ctx, -8.6, top, 17.2, 2.6, 0.7);
        ctx.strokeStyle = pal.seam;
        ctx.lineWidth = 1.15;
        ctx.stroke();
      }
      paintHeadlights(ctx, 36.8, 14.2, 0.85);
      paintRivets(ctx, [
        [24.6, -8.6], [24.6, 8.6], [34.6, -8.6], [34.6, 8.6],
        [-36.4, -11.6], [-36.4, 11.6], [-15.4, -10.4], [-15.4, 10.4],
      ], 1.0);
      break;
    }

    case 'light-tank': {
      // 方盒首上甲水平分缝线（左右镜像）
      grooveLine(ctx, 27.5, -10.2, 40.0, -10.2, 1.6);
      grooveLine(ctx, 27.5, 10.2, 40.0, 10.2, 1.6);
      paintHeadlights(ctx, 43.2, 16.4, 0.9);
      paintRivets(ctx, [
        [27.0, -11.8], [27.0, 11.8], [40.6, -11.8], [40.6, 11.8],
        [-43.2, -14.0], [-43.2, 14.0], [-18.8, -14.0], [-18.8, 14.0],
      ], 1.0);
      break;
    }

    case 'medium-tank': {
      // 方盒首上甲水平分缝线、铆钉与大灯
      grooveLine(ctx, 36.5, -12.8, 52.0, -12.8, 1.8);
      grooveLine(ctx, 36.5, 12.8, 52.0, 12.8, 1.8);
      paintHeadlights(ctx, 55.2, 22.8, 0.9);
      paintRivets(ctx, [
        [36.2, -15.0], [36.2, 15.0], [52.0, -15.0], [52.0, 15.0],
        [-54.8, -22.0], [-54.8, 22.0], [-28.4, -22.0], [-28.4, 22.0],
      ], 1.0);
      // 车尾两侧锁扣（规则水平放置）
      paintLatch(ctx, -53.6, -13.0, 3.8, 2.2, 0);
      paintLatch(ctx, -53.6, 13.0, 3.8, 2.2, 0);
      break;
    }

    case 'heavy-tank': {
      // 重装方盒首上甲分缝线、铆钉与大灯
      grooveLine(ctx, 40.0, -14.6, 54.0, -14.6, 2.0);
      grooveLine(ctx, 40.0, 14.6, 54.0, 14.6, 2.0);
      paintHeadlights(ctx, 57.2, 25.6, 0.9);
      paintRivets(ctx, [
        [39.0, -17.2], [39.0, 17.2], [54.8, -17.2], [54.8, 17.2],
        [-57.4, -24.8], [-57.4, 24.8], [-31.2, -24.8], [-31.2, 24.8],
        [-44.0, -28.0], [-44.0, 28.0],
      ], 1.0);
      // 车尾锁扣（规则水平放置）
      paintLatch(ctx, -57.8, -10.5, 4.2, 2.4, 0);
      paintLatch(ctx, -57.8, 10.5, 4.2, 2.4, 0);
      break;
    }
  }
}

/* ───────────────────────── 主绘制流程 ───────────────────────── */

function paintChassisModel(
  ctx: CanvasRenderingContext2D,
  model: ChassisModel,
  options: ChassisPaintOptions,
): void {
  const coreSpec = clamp01(options.coreSpec ?? model.peak.x);
  const coreDiameter = coreDiameterForSpec(coreSpec);
  const resonance = options.resonance ?? coreResonance(coreSpec);
  const armorLevel = clampArmorLevel(options.armorLevel ?? 0);
  const wheelRotation = options.wheelRotation ?? 0;
  const treadOffset = options.treadOffset ?? 0;
  const mountType = options.mountType ?? 'universal';

  paintGroundShadow(ctx, model);
  paintChassisHull(ctx, model);

  for (const track of model.tracks) {
    paintTrack(ctx, track, -1, treadOffset, wheelRotation);
    paintTrack(ctx, track, 1, treadOffset, wheelRotation);
  }
  for (const wheel of model.wheels) {
    paintWheel(ctx, wheel, wheelRotation, model.accent, treadOffset);
  }

  paintArmorRim(ctx, model.armorHull.points, model.armorHull.radius, armorLevel);
  paintCeramicShape(ctx, model.armorHull.points, model.armorHull.radius);

  for (const plate of model.plates) {
    paintCeramicShape(ctx, plate.points, plate.radius, { tone: plate.tone });
  }

  paintChassisDetails(ctx, model);
  paintFrontStripe(ctx, model);

  for (const grille of model.grilles) paintGrille(ctx, grille);
  for (const exhaust of model.exhausts) paintExhaust(ctx, exhaust, model.accent);

  paintSkirts(ctx, model, armorLevel);

  // 车体图层：转动平台安装凹槽 + 能量核心（平台层单独绘制在核心之上）
  paintPlatformWell(ctx, model);
  paintCore(ctx, model.core.x, model.core.y, coreDiameter, model.accent, resonance, model.coreCrown);

  if (options.includePlatform !== false) {
    paintTurretPlatformLayer(ctx, model, options.platformRotation ?? 0, mountType);
  }
}

/** 在给定 2D 上下文里绘制一台底盘 */
export function paintChassis(
  ctx: CanvasRenderingContext2D,
  id: ChassisId,
  options: ChassisPaintOptions = {},
): void {
  const model = CHASSIS_MODELS[id];
  const scale = options.scale ?? 1;
  const centerX = options.centerX ?? CHASSIS_ANCHOR[0] * scale;
  const centerY = options.centerY ?? CHASSIS_ANCHOR[1] * scale;

  ctx.save();
  ctx.translate(centerX, centerY);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.scale(scale, scale);
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 6;
  paintChassisModel(ctx, model, options);
  ctx.restore();
}

/* ───────────────────────── 转动平台独立图层入口 ───────────────────────── */

export interface TurretPlatformPaintOptions {
  /** 底盘锚点在目标画布上的像素 X */
  centerX?: number;
  /** 底盘锚点在目标画布上的像素 Y */
  centerY?: number;
  /** 缩放：1 = 128 母版像素，2 = 256 像素 */
  scale?: number;
  /** 车体朝向旋转（弧度） */
  rotation?: number;
  /** 转动平台绕自身回转中心的旋转角（弧度），默认 0 */
  platformRotation?: number;
  /** 炮台座圈类型（默认 'universal'；传 'heavy-ring' 时画加厚专用重座圈锁环） */
  mountType?: string;
}

export type TurretPlatformRenderOptions = Omit<TurretPlatformPaintOptions, 'centerX' | 'centerY' | 'scale'> & {
  /** 输出画布边长（像素），默认 128 */
  pixelSize?: number;
};

/**
 * 单独绘制“专门的转动平台”图层：平台盘面 + 全部炮塔接口座圈。
 * 与车体层（paintChassis(..., { includePlatform: false })）使用同一锚点/缩放/车体朝向，
 * platformRotation 只让平台绕自身回转中心转动，车体与核心保持不动。
 */
export function paintTurretPlatform(
  ctx: CanvasRenderingContext2D,
  id: ChassisId,
  options: TurretPlatformPaintOptions = {},
): void {
  const model = CHASSIS_MODELS[id];
  const scale = options.scale ?? 1;
  const centerX = options.centerX ?? CHASSIS_ANCHOR[0] * scale;
  const centerY = options.centerY ?? CHASSIS_ANCHOR[1] * scale;

  ctx.save();
  ctx.translate(centerX, centerY);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.scale(scale, scale);
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 6;
  paintTurretPlatformLayer(ctx, model, options.platformRotation ?? 0, options.mountType ?? 'universal');
  ctx.restore();
}

/** 渲染一张透明底的转动平台图层贴图（浏览器环境） */
export function renderTurretPlatformCanvas(
  id: ChassisId,
  options: TurretPlatformRenderOptions = {},
): HTMLCanvasElement {
  const { pixelSize = CHASSIS_MASTER_SIZE, ...paintOptions } = options;
  const canvas = document.createElement('canvas');
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  paintTurretPlatform(ctx, id, {
    ...paintOptions,
    centerX: pixelSize / 2,
    centerY: pixelSize / 2,
    scale: pixelSize / CHASSIS_MASTER_SIZE,
  });
  return canvas;
}

/** 渲染一张透明底底盘贴图（浏览器环境） */
export function renderChassisCanvas(
  id: ChassisId,
  options: ChassisRenderOptions = {},
): HTMLCanvasElement {
  const { pixelSize = CHASSIS_MASTER_SIZE, ...paintOptions } = options;
  const canvas = document.createElement('canvas');
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  paintChassis(ctx, id, {
    ...paintOptions,
    centerX: pixelSize / 2,
    centerY: pixelSize / 2,
    scale: pixelSize / CHASSIS_MASTER_SIZE,
  });
  return canvas;
}