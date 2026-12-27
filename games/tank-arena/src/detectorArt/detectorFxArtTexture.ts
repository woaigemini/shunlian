/**
 * 探测器特效绘制层（Canvas 2D，程序化绘制，无外部图片 / 无音频）
 *
 * 与 ./detectorFxArtModel 的档案一一对应，提供以下绘制 API：
 * - paintInfraredSweep：红外 ±halfAngle 扇区 + 距离刻度弧 + 边缘刻度
 *   + 扫掠光束（辉光 / 亮芯 / 末端光斑 / 流动节点）；
 * - paintRadarSweep：雷达最大范围圈 + 距离量化环 + 方位辐条
 *   + PPI 扫描线 + 扩散脉冲圆波；
 * - paintDetectorContact：接触标记（车辆锁定括号 / 雷达圆点 / 星四角星
 *   / 基地六边形 + 误差圈 + 目标朝向箭头）；
 * - paintDetectorDestroyBurst：探测器被击毁的爆闪 / 冲击环 / 碎片 / 火花 / 烟尘；
 * - paintDetectorWheel：屏幕空间探测器状态环
 *   （探测进度 / 冷却 / 接触数 / 红外镜头 / 雷达阵面图标）；
 * - paintDetectorScope：玩家主动打开的探测视野战术屏
 *   （全屏暗化 + 圆形雷达 / 红外面板 + 接触标记，不在普通视角围绕坦克绘制）。
 *
 * 只依赖 ./detectorFxArtModel 与 ./detectorArtModel 的纯数据，不触碰 GameSim / 渲染循环 / 音频。
 */

import type { ContactIff, DetectorKind, DetectorPhase, DetectorTargetClass } from '../turret/detector';
import {
  DETECTOR_FX_MODEL,
  DETECTOR_FX_PALETTE,
  DETECTOR_SCOPE_MODEL,
  detectorContactStyle,
  detectorFxDebris,
  detectorFxPulse,
  detectorFxProfile,
  detectorFxSparks,
  detectorPhaseGlow,
  detectorWheelArc,
  type DetectorFxProfile,
} from './detectorFxArtModel';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.min(1, Math.max(0, alpha)).toFixed(3)})`;
}

function easeOutCubic(t: number): number {
  const u = clamp01(t);
  return 1 - Math.pow(1 - u, 3);
}

function circlePath(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(0.01, r), 0, TAU);
}

/** 四角星路径（外/内半径交替，rotation 可旋转） */
function starPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outer: number,
  inner: number,
  points = 4,
  rotation = 0,
): void {
  const n = Math.max(3, Math.round(points));
  ctx.beginPath();
  for (let i = 0; i < n * 2; i += 1) {
    const r = i % 2 === 0 ? outer : inner;
    const a = rotation + (i / (n * 2)) * TAU;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/** 正六边形路径 */
function hexPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, rotation = 0): void {
  ctx.beginPath();
  for (let i = 0; i < 6; i += 1) {
    const a = rotation + (i / 6) * TAU;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/* ───────────── 红外扫描 ───────────── */

export interface InfraredSweepPaintOptions {
  readonly centerX: number;
  readonly centerY: number;
  /** 探测距离（屏幕 px） */
  readonly rangePx: number;
  /** 转盘 / 扇区中线世界角（rad） */
  readonly centerAngle: number;
  /** 当前扫掠光束世界角（rad） */
  readonly beamAngle: number;
  readonly halfAngleDeg: number;
  readonly active: boolean;
  /** 工作亮度 0–1（探测中 1 / 冷却 0.26 / 待机 0.42） */
  readonly glow: number;
  readonly time: number;
  readonly seed: number;
}

/**
 * 红外扫描幕：径向渐变扇区 + 4 道距离刻度弧 + 两条边界虚线 + 5° 边缘刻度，
 * 探测中再叠加扫掠拖尾、外辉光 / 亮芯 / 末端光斑 / 沿程流动节点与中心发射器三环。
 */
export function paintInfraredSweep(ctx: CanvasRenderingContext2D, options: InfraredSweepPaintOptions): void {
  const profile = detectorFxProfile('infrared');
  const cx = options.centerX;
  const cy = options.centerY;
  const range = Math.max(1, options.rangePx);
  const half = Math.max(0, options.halfAngleDeg) * DEG;
  const center = options.centerAngle;
  const glow = clamp01(options.glow);
  if (glow <= 0.001) return;

  ctx.save();
  // 1) 扇区光幕
  const screen = ctx.createRadialGradient(cx, cy, 4, cx, cy, range);
  screen.addColorStop(0, rgba(profile.accent, profile.screenAlpha * glow * 1.55));
  screen.addColorStop(0.35, rgba(profile.accent, profile.screenAlpha * glow * 0.95));
  screen.addColorStop(0.8, rgba(profile.accent, profile.screenAlpha * glow * 0.42));
  screen.addColorStop(1, rgba(profile.accent, profile.screenAlpha * glow * 0.08));
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, range, center - half, center + half);
  ctx.closePath();
  ctx.fillStyle = screen;
  ctx.fill();

  // 2) 距离刻度弧：25% / 50% / 75% / 100%
  for (let i = 1; i <= DETECTOR_FX_MODEL.infraredRangeArcCount; i += 1) {
    const r = (range * i) / DETECTOR_FX_MODEL.infraredRangeArcCount;
    const outer = i === DETECTOR_FX_MODEL.infraredRangeArcCount;
    ctx.beginPath();
    ctx.arc(cx, cy, r, center - half, center + half);
    ctx.strokeStyle = rgba(outer ? profile.glow : profile.accent, (outer ? 0.62 : 0.16) * glow);
    ctx.lineWidth = outer ? 2.2 : 1;
    ctx.stroke();
  }

  // 3) 扇区边界虚线
  for (const sign of [-1, 1] as const) {
    const a = center + sign * half;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 4, cy + Math.sin(a) * 4);
    ctx.lineTo(cx + Math.cos(a) * range, cy + Math.sin(a) * range);
    ctx.strokeStyle = rgba(profile.glow, 0.3 + 0.32 * glow);
    ctx.lineWidth = 1.4;
    ctx.setLineDash([6, 6]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 4) 边缘刻度：每 5° 一格
  const tickStep = DETECTOR_FX_MODEL.infraredEdgeTickStepDeg * DEG;
  ctx.strokeStyle = rgba(profile.core, 0.22 + 0.25 * glow);
  ctx.lineWidth = 1;
  for (let a = center - half; a <= center + half + 1e-9; a += tickStep) {
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * (range - 8), cy + Math.sin(a) * (range - 8));
    ctx.lineTo(cx + Math.cos(a) * range, cy + Math.sin(a) * range);
    ctx.stroke();
  }

  if (options.active) {
    // 5) 扫掠拖尾（光束后方一小段淡扇）
    const trail = DETECTOR_FX_MODEL.infraredBeamTrailArc * (0.75 + 0.25 * glow);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, range * 0.985, options.beamAngle - trail, options.beamAngle);
    ctx.closePath();
    ctx.fillStyle = rgba(profile.glow, 0.045 + 0.055 * glow);
    ctx.fill();

    // 6) 扫掠光束：外辉光 → 中层 → 白热亮芯
    const bx = cx + Math.cos(options.beamAngle) * range;
    const by = cy + Math.sin(options.beamAngle) * range;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(bx, by);
    ctx.strokeStyle = rgba(profile.accent, 0.08 + 0.08 * glow);
    ctx.lineWidth = profile.beamGlowWidth * (0.8 + 0.2 * glow);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(bx, by);
    ctx.strokeStyle = rgba(profile.glow, 0.2 + 0.2 * glow);
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(bx, by);
    ctx.strokeStyle = rgba(profile.core, 0.72 + 0.24 * glow);
    ctx.lineWidth = profile.beamCoreWidth;
    ctx.stroke();

    // 7) 末端光斑
    const tip = ctx.createRadialGradient(bx, by, 0, bx, by, 15);
    tip.addColorStop(0, rgba(profile.core, 0.95));
    tip.addColorStop(0.34, rgba(profile.glow, 0.7));
    tip.addColorStop(1, rgba(profile.accent, 0));
    circlePath(ctx, bx, by, 15);
    ctx.fillStyle = tip;
    ctx.fill();

    // 8) 沿程流动节点
    for (let i = 0; i < DETECTOR_FX_MODEL.infraredBeamMoteCount; i += 1) {
      const phase = ((options.time * 0.45 + i / DETECTOR_FX_MODEL.infraredBeamMoteCount) % 1 + 1) % 1;
      const d = range * phase;
      const mx = cx + Math.cos(options.beamAngle) * d;
      const my = cy + Math.sin(options.beamAngle) * d;
      circlePath(ctx, mx, my, 1.7 + 1.1 * glow);
      ctx.fillStyle = rgba(profile.core, (0.25 + 0.45 * glow) * Math.sin(Math.PI * phase));
      ctx.fill();
    }
  }

  // 9) 中心发射器：径向光晕 + 三段旋转环 + 白热中心
  const coreGlow = ctx.createRadialGradient(cx, cy, 0, cx, cy, 20);
  coreGlow.addColorStop(0, rgba(profile.core, 0.9 * glow));
  coreGlow.addColorStop(0.35, rgba(profile.glow, 0.55 * glow));
  coreGlow.addColorStop(1, rgba(profile.accent, 0));
  circlePath(ctx, cx, cy, 20);
  ctx.fillStyle = coreGlow;
  ctx.fill();
  ctx.strokeStyle = rgba(profile.glow, 0.6 * glow);
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 3; i += 1) {
    const a0 = options.time * 1.3 + (i / 3) * TAU;
    ctx.beginPath();
    ctx.arc(cx, cy, 7.5 + i * 2.6, a0, a0 + 0.9);
    ctx.stroke();
  }
  circlePath(ctx, cx, cy, 2.4);
  ctx.fillStyle = rgba(profile.core, 0.95);
  ctx.fill();
  ctx.restore();
}

/* ───────────── 雷达扫描 ───────────── */

export interface RadarSweepPaintOptions {
  readonly centerX: number;
  readonly centerY: number;
  /** 最大探测距离（屏幕 px） */
  readonly maxRangePx: number;
  /** 当前脉冲波前半径（屏幕 px）；0 = 无圆波 */
  readonly waveRadiusPx: number;
  /** 距离量化步长（屏幕 px） */
  readonly rangeStepPx: number;
  readonly active: boolean;
  readonly glow: number;
  readonly time: number;
  readonly seed: number;
}

/**
 * 雷达扫描幕：最大范围圈 + 距离量化环 + 方位辐条 + PPI 扫描线，
 * 探测中叠加扩散脉冲（径向内辉 + 外辉光 + 中层 + 亮环 + 波前节点）与中心发射阵。
 */
export function paintRadarSweep(ctx: CanvasRenderingContext2D, options: RadarSweepPaintOptions): void {
  const profile = detectorFxProfile('radar');
  const cx = options.centerX;
  const cy = options.centerY;
  const maxRange = Math.max(1, options.maxRangePx);
  const glow = clamp01(options.glow);
  if (glow <= 0.001) return;

  ctx.save();
  // 1) 最大范围圈：外辉光 + 亮环 + 内虚线
  circlePath(ctx, cx, cy, maxRange);
  ctx.strokeStyle = rgba(profile.accent, 0.06 + 0.06 * glow);
  ctx.lineWidth = 10;
  ctx.stroke();
  circlePath(ctx, cx, cy, maxRange);
  ctx.strokeStyle = rgba(profile.glow, 0.45 + 0.3 * glow);
  ctx.lineWidth = 1.8;
  ctx.stroke();
  circlePath(ctx, cx, cy, maxRange - 3);
  ctx.strokeStyle = rgba(profile.accent, 0.14 * glow);
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 8]);
  ctx.stroke();
  ctx.setLineDash([]);

  // 2) 距离量化环（每 rangeStepPx 一圈）
  const step = Math.max(6, options.rangeStepPx);
  if (step > 0) {
    for (let r = step; r < maxRange - step * 0.4; r += step) {
      circlePath(ctx, cx, cy, r);
      ctx.strokeStyle = rgba(profile.accent, 0.07 + 0.035 * glow);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  // 3) 方位辐条：每 15° 一条外缘刻度
  const spokeStep = DETECTOR_FX_MODEL.radarSpokeStepDeg * DEG;
  ctx.strokeStyle = rgba(profile.glow, 0.22 + 0.22 * glow);
  ctx.lineWidth = 1;
  for (let a = 0; a < TAU - 1e-9; a += spokeStep) {
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * (maxRange - 9), cy + Math.sin(a) * (maxRange - 9));
    ctx.lineTo(cx + Math.cos(a) * maxRange, cy + Math.sin(a) * maxRange);
    ctx.stroke();
  }

  // 4) PPI 扫描线：缓慢旋转的窄扇形 + 亮线
  const sweepAngle = options.time * DETECTOR_FX_MODEL.radarSweepLineSpeed;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, maxRange * 0.995, sweepAngle - 0.42, sweepAngle);
  ctx.closePath();
  ctx.fillStyle = rgba(profile.glow, 0.025 + 0.03 * glow);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(sweepAngle) * maxRange, cy + Math.sin(sweepAngle) * maxRange);
  ctx.strokeStyle = rgba(profile.glow, 0.2 + 0.22 * glow);
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // 5) 扩散脉冲圆波
  const waveR = Math.min(maxRange, Math.max(0, options.waveRadiusPx));
  if (options.active && waveR > 0.5) {
    const innerR = Math.max(0, waveR - 26);
    const waveFill = ctx.createRadialGradient(cx, cy, innerR, cx, cy, waveR);
    waveFill.addColorStop(0, rgba(profile.accent, 0));
    waveFill.addColorStop(0.75, rgba(profile.accent, 0.04 * glow));
    waveFill.addColorStop(1, rgba(profile.glow, 0.09 * glow));
    circlePath(ctx, cx, cy, waveR);
    ctx.fillStyle = waveFill;
    ctx.fill();

    circlePath(ctx, cx, cy, waveR);
    ctx.strokeStyle = rgba(profile.accent, 0.08 + 0.06 * glow);
    ctx.lineWidth = DETECTOR_FX_MODEL.radarWaveGlowWidth;
    ctx.stroke();
    circlePath(ctx, cx, cy, waveR);
    ctx.strokeStyle = rgba(profile.glow, 0.25 + 0.18 * glow);
    ctx.lineWidth = 6;
    ctx.stroke();
    circlePath(ctx, cx, cy, waveR);
    ctx.strokeStyle = rgba(profile.core, 0.82 + 0.12 * glow);
    ctx.lineWidth = DETECTOR_FX_MODEL.radarWaveCoreWidth;
    ctx.stroke();

    // 波前节点：每 30° 一个小亮点
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * TAU + options.time * 0.15;
      circlePath(ctx, cx + Math.cos(a) * waveR, cy + Math.sin(a) * waveR, 2.1);
      ctx.fillStyle = rgba(profile.core, 0.55 * glow);
      ctx.fill();
    }
  }

  // 6) 中心发射阵：径向光晕 + 十字馈线 + 白热中心
  const coreGlow = ctx.createRadialGradient(cx, cy, 0, cx, cy, 18);
  coreGlow.addColorStop(0, rgba(profile.core, 0.85 * glow));
  coreGlow.addColorStop(0.4, rgba(profile.glow, 0.45 * glow));
  coreGlow.addColorStop(1, rgba(profile.accent, 0));
  circlePath(ctx, cx, cy, 18);
  ctx.fillStyle = coreGlow;
  ctx.fill();
  ctx.strokeStyle = rgba(profile.glow, 0.5 * glow);
  ctx.lineWidth = 1.3;
  for (let i = 0; i < 4; i += 1) {
    const a = (i / 4) * TAU;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 4, cy + Math.sin(a) * 4);
    ctx.lineTo(cx + Math.cos(a) * 10.5, cy + Math.sin(a) * 10.5);
    ctx.stroke();
  }
  circlePath(ctx, cx, cy, 2.4);
  ctx.fillStyle = rgba(profile.core, 0.95);
  ctx.fill();
  ctx.restore();
}

/* ───────────── 接触标记 ───────────── */

export interface DetectorContactPaintOptions {
  readonly x: number;
  readonly y: number;
  readonly kind: DetectorKind;
  readonly targetClass: DetectorTargetClass;
  readonly iff: ContactIff;
  /** 误差半径（屏幕 px）：红外 0 / 雷达 > 0 */
  readonly errorRadiusPx: number;
  /** 目标车体朝向（红外精确接触提供；星 / 基地不提供） */
  readonly targetHeading?: number | null;
  /** 探测器位置（用于画测向线；可选） */
  readonly originX?: number;
  readonly originY?: number;
  readonly time: number;
  readonly seed: number;
  readonly alpha?: number;
}

/**
 * 接触标记：
 * - 红外车辆：四角锁定括号 + 热斑核心 + 目标朝向箭头 + 从探测器到接触的测向虚线；
 * - 雷达车辆：误差圈 + 回波圆点 + 脉冲外环 + 测向虚线；
 * - 星道具：金色四角星 + 光晕（红外与雷达都画精确/量化位置）；
 * - 基地：橙色六边形 + 中心点。
 */
export function paintDetectorContact(ctx: CanvasRenderingContext2D, options: DetectorContactPaintOptions): void {
  const profile = detectorFxProfile(options.kind);
  const style = detectorContactStyle(options.targetClass, options.iff, options.kind);
  const pulse = detectorFxPulse(options.time, options.seed);
  const alpha = clamp01(options.alpha ?? 1);
  const x = options.x;
  const y = options.y;
  const size = profile.contactRadius * style.sizeScale;

  ctx.save();
  ctx.globalAlpha = alpha;

  // 测向虚线（从探测器中心指向接触）
  if (options.originX !== undefined && options.originY !== undefined) {
    ctx.beginPath();
    ctx.moveTo(options.originX, options.originY);
    ctx.lineTo(x, y);
    ctx.strokeStyle = rgba(style.color, 0.16 + 0.12 * pulse);
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 6]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 雷达：量化误差圈
  if (options.kind === 'radar' && options.errorRadiusPx > 0.5) {
    circlePath(ctx, x, y, Math.max(8, options.errorRadiusPx));
    ctx.strokeStyle = rgba(style.color, 0.38 + 0.18 * pulse);
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 星道具：金色四角星 + 光晕
  if (style.shape === 'star') {
    const halo = ctx.createRadialGradient(x, y, 0, x, y, size * 2.1);
    halo.addColorStop(0, rgba(style.color, 0.42));
    halo.addColorStop(1, rgba(style.color, 0));
    circlePath(ctx, x, y, size * 2.1);
    ctx.fillStyle = halo;
    ctx.fill();
    starPath(ctx, x, y, size * (0.95 + 0.1 * pulse), size * 0.34, 4, Math.PI / 2 + options.time * 0.5);
    ctx.fillStyle = rgba(style.color, 0.9);
    ctx.fill();
    ctx.strokeStyle = rgba(profile.core, 0.8);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
    return;
  }

  // 基地：橙色六边形 + 中心点
  if (style.shape === 'hex') {
    hexPath(ctx, x, y, size * (0.95 + 0.08 * pulse), Math.PI / 6);
    ctx.fillStyle = rgba(style.color, 0.16);
    ctx.fill();
    ctx.strokeStyle = rgba(style.color, 0.85);
    ctx.lineWidth = 1.6;
    ctx.stroke();
    circlePath(ctx, x, y, 2.6);
    ctx.fillStyle = rgba(profile.core, 0.9);
    ctx.fill();
    ctx.restore();
    return;
  }

  if (options.kind === 'infrared') {
    // 红外车辆：四角锁定括号 + 热斑核心
    const heat = ctx.createRadialGradient(x, y, 0, x, y, size * 1.5);
    heat.addColorStop(0, rgba(profile.core, 0.55));
    heat.addColorStop(0.4, rgba(style.color, 0.28));
    heat.addColorStop(1, rgba(style.color, 0));
    circlePath(ctx, x, y, size * 1.5);
    ctx.fillStyle = heat;
    ctx.fill();

    const s = size * (0.92 + 0.08 * pulse);
    ctx.strokeStyle = rgba(style.color, 0.9);
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    const gap = 4.5;
    ctx.beginPath();
    for (const sx of [-1, 1] as const) {
      for (const sy of [-1, 1] as const) {
        ctx.moveTo(x + sx * s, y + sy * (s - gap));
        ctx.lineTo(x + sx * s, y + sy * s);
        ctx.lineTo(x + sx * (s - gap), y + sy * s);
      }
    }
    ctx.stroke();
    circlePath(ctx, x, y, 3.4);
    ctx.fillStyle = rgba(profile.core, 0.92);
    ctx.fill();

    // 目标车体朝向箭头
    if (options.targetHeading !== undefined && options.targetHeading !== null) {
      const a = options.targetHeading;
      const len = size + 9;
      const tipX = x + Math.cos(a) * len;
      const tipY = y + Math.sin(a) * len;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * (size * 0.45), y + Math.sin(a) * (size * 0.45));
      ctx.lineTo(tipX, tipY);
      ctx.strokeStyle = rgba(style.color, 0.75);
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(tipX - Math.cos(a - 0.42) * 6, tipY - Math.sin(a - 0.42) * 6);
      ctx.lineTo(tipX - Math.cos(a + 0.42) * 6, tipY - Math.sin(a + 0.42) * 6);
      ctx.closePath();
      ctx.fillStyle = rgba(style.color, 0.9);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  // 雷达车辆 / 未知中立：回波圆点 + 脉冲外环 + 四向回波刻度
  const ringR = 8 + 4 * pulse;
  circlePath(ctx, x, y, ringR);
  ctx.strokeStyle = rgba(style.color, 0.35 + 0.25 * pulse);
  ctx.lineWidth = 1.2;
  ctx.stroke();
  for (let i = 0; i < 4; i += 1) {
    const a = (i / 4) * TAU + Math.PI / 4;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * (ringR + 2), y + Math.sin(a) * (ringR + 2));
    ctx.lineTo(x + Math.cos(a) * (ringR + 7), y + Math.sin(a) * (ringR + 7));
    ctx.strokeStyle = rgba(style.color, 0.65);
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  circlePath(ctx, x, y, 4.4);
  ctx.fillStyle = rgba(style.color, 0.95);
  ctx.fill();
  circlePath(ctx, x, y, 1.7);
  ctx.fillStyle = rgba(profile.core, 0.9);
  ctx.fill();
  ctx.restore();
}

/* ───────────── 击毁爆闪 ───────────── */

export interface DetectorDestroyPaintOptions {
  readonly x: number;
  readonly y: number;
  readonly kind: DetectorKind;
  /** 0–1 进度 */
  readonly progress: number;
  readonly scale: number;
  readonly seed: number;
}

/** 探测器被击毁：中心白闪 + 双层冲击环 + 碎片 + 火花 + 烟尘（全部确定性） */
export function paintDetectorDestroyBurst(ctx: CanvasRenderingContext2D, options: DetectorDestroyPaintOptions): void {
  const profile = detectorFxProfile(options.kind);
  const t = clamp01(options.progress);
  const scale = Math.max(0.2, options.scale);
  const x = options.x;
  const y = options.y;
  const ease = easeOutCubic(t);

  ctx.save();
  // 中心闪光（前 30%）
  if (t < 0.34) {
    const flash = 1 - t / 0.34;
    const flashR = (14 + 58 * ease) * scale;
    const g = ctx.createRadialGradient(x, y, 0, x, y, flashR);
    g.addColorStop(0, rgba(profile.core, 0.95 * flash));
    g.addColorStop(0.3, rgba(profile.glow, 0.7 * flash));
    g.addColorStop(1, rgba(profile.accent, 0));
    circlePath(ctx, x, y, flashR);
    ctx.fillStyle = g;
    ctx.fill();
  }

  // 冲击环
  const ringR = (10 + 64 * ease) * scale;
  circlePath(ctx, x, y, ringR);
  ctx.strokeStyle = rgba(profile.glow, (1 - t) * 0.55);
  ctx.lineWidth = 7 * (1 - t) + 1;
  ctx.stroke();
  circlePath(ctx, x, y, ringR * 0.72);
  ctx.strokeStyle = rgba(profile.core, (1 - t) * 0.8);
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // 碎片
  for (const debris of detectorFxDebris(options.kind, options.seed)) {
    const d = debris.distance * ease * scale;
    const px = x + Math.cos(debris.angle) * d;
    const py = y + Math.sin(debris.angle) * d;
    const s = debris.size * (1 - t * 0.55) * scale;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(debris.angle + debris.spin * t);
    ctx.fillStyle = rgba(DETECTOR_FX_PALETTE.ceramicShade, debris.alpha * (1 - t * 0.4));
    ctx.fillRect(-s, -s * 0.42, s * 2, s * 0.84);
    ctx.restore();
  }

  // 火花
  ctx.lineCap = 'round';
  for (const spark of detectorFxSparks(options.kind, options.seed)) {
    const start = 8 * scale;
    const len = spark.length * ease * scale;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(spark.angle) * start, y + Math.sin(spark.angle) * start);
    ctx.lineTo(x + Math.cos(spark.angle) * (start + len), y + Math.sin(spark.angle) * (start + len));
    ctx.strokeStyle = rgba(spark.alpha > 0.6 ? profile.core : profile.glow, spark.alpha * (1 - t));
    ctx.lineWidth = spark.width;
    ctx.stroke();
  }

  // 烟尘（向上飘）
  for (let i = 0; i < 3; i += 1) {
    const rise = (12 + i * 14) * ease * scale;
    const drift = Math.sin(options.seed + i * 2.1) * 8 * scale;
    const r = (7 + i * 4) * (0.6 + ease) * scale;
    circlePath(ctx, x + drift, y - rise, r);
    ctx.fillStyle = rgba(DETECTOR_FX_PALETTE.smoke, 0.1 * (1 - t));
    ctx.fill();
  }
  ctx.restore();
}

/* ───────────── HUD 状态环 ───────────── */

export interface DetectorWheelPaintOptions {
  readonly x: number;
  readonly y: number;
  readonly kind: DetectorKind;
  readonly phase: DetectorPhase;
  readonly activeLeft: number;
  readonly maxActiveTime: number;
  readonly cooldownLeft: number;
  readonly cooldown: number;
  /** 当前接触数（显示在环右上小徽标） */
  readonly contacts: number;
  readonly time: number;
  readonly seed?: number;
  readonly destroyed?: boolean;
}

/** 屏幕空间探测器状态环：20 齿外圈 + 进度弧 + 中心图标 + 接触数徽标 */
export function paintDetectorWheel(ctx: CanvasRenderingContext2D, options: DetectorWheelPaintOptions): void {
  const profile = detectorFxProfile(options.kind);
  const radius = DETECTOR_FX_MODEL.wheelRadius;
  const arc = detectorWheelArc(
    options.phase,
    options.activeLeft,
    options.maxActiveTime,
    options.cooldownLeft,
    options.cooldown,
    options.destroyed === true,
  );
  const pulse = detectorFxPulse(options.time, options.seed ?? 0);
  const active = arc.mode === 'active';
  const color =
    arc.mode === 'destroyed'
      ? DETECTOR_FX_PALETTE.contactEnemy
      : arc.mode === 'cooldown'
        ? DETECTOR_FX_PALETTE.ceramicShade
        : profile.accent;
  const ringAlpha = arc.mode === 'destroyed' ? 0.55 : active ? 1 : 0.72;

  ctx.save();
  // 底环
  circlePath(ctx, options.x, options.y, radius);
  ctx.strokeStyle = rgba(DETECTOR_FX_PALETTE.mechanicalHi, 0.8);
  ctx.lineWidth = 3.4;
  ctx.stroke();
  // 20 齿刻度
  for (let i = 0; i < DETECTOR_FX_MODEL.wheelTickCount; i += 1) {
    const a = (i / DETECTOR_FX_MODEL.wheelTickCount) * TAU - Math.PI / 2;
    const inner = radius + 2.4;
    const outer = radius + (i % 5 === 0 ? 7 : 4.6);
    ctx.beginPath();
    ctx.moveTo(options.x + Math.cos(a) * inner, options.y + Math.sin(a) * inner);
    ctx.lineTo(options.x + Math.cos(a) * outer, options.y + Math.sin(a) * outer);
    ctx.strokeStyle = rgba(color, i % 5 === 0 ? 0.55 : 0.3);
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  // 进度弧（从顶部顺时针）
  const start = -Math.PI / 2;
  const end = start + TAU * arc.progress;
  ctx.beginPath();
  ctx.arc(options.x, options.y, radius - 2.4, start, end);
  ctx.strokeStyle = rgba(color, ringAlpha);
  ctx.lineWidth = active ? 3.8 : 3;
  ctx.stroke();
  // 活动态外辉光
  if (active) {
    circlePath(ctx, options.x, options.y, radius - 2.4);
    ctx.strokeStyle = rgba(profile.glow, 0.16 + 0.12 * pulse);
    ctx.lineWidth = 9;
    ctx.stroke();
  }

  // 中心图标
  if (options.kind === 'infrared') {
    const lensR = radius * 0.46;
    const g = ctx.createRadialGradient(options.x, options.y, 0, options.x, options.y, lensR);
    g.addColorStop(0, rgba(profile.core, 0.9 * ringAlpha));
    g.addColorStop(0.45, rgba(profile.glow, 0.55 * ringAlpha));
    g.addColorStop(1, rgba(profile.deep, 0.3));
    circlePath(ctx, options.x, options.y, lensR);
    ctx.fillStyle = g;
    ctx.fill();
    circlePath(ctx, options.x, options.y, lensR);
    ctx.strokeStyle = rgba(profile.glow, 0.85 * ringAlpha);
    ctx.lineWidth = 1.4;
    ctx.stroke();
    // ±30° 扇扫刻线
    ctx.strokeStyle = rgba(profile.core, 0.7 * ringAlpha);
    ctx.lineWidth = 1;
    for (const sign of [-1, 1] as const) {
      const a = -Math.PI / 2 + sign * (Math.PI / 6);
      ctx.beginPath();
      ctx.moveTo(options.x, options.y);
      ctx.lineTo(options.x + Math.cos(a) * lensR * 0.95, options.y + Math.sin(a) * lensR * 0.95);
      ctx.stroke();
    }
  } else {
    // 雷达阵面：三圈弧 + 旋转扫描线
    ctx.strokeStyle = rgba(profile.glow, 0.8 * ringAlpha);
    ctx.lineWidth = 1.2;
    for (let i = 1; i <= 3; i += 1) {
      ctx.beginPath();
      ctx.arc(options.x, options.y, (radius * 0.16) * i, -Math.PI / 2, -Math.PI / 2 + Math.PI * 1.25);
      ctx.stroke();
    }
    const a = options.time * 1.6;
    ctx.beginPath();
    ctx.moveTo(options.x, options.y);
    ctx.lineTo(options.x + Math.cos(a) * radius * 0.5, options.y + Math.sin(a) * radius * 0.5);
    ctx.strokeStyle = rgba(profile.core, 0.9 * ringAlpha);
    ctx.lineWidth = 1.4;
    ctx.stroke();
    circlePath(ctx, options.x, options.y, 2.2);
    ctx.fillStyle = rgba(profile.core, ringAlpha);
    ctx.fill();
  }

  // 接触数徽标（右上）
  if (options.contacts > 0) {
    const bx = options.x + radius * 0.82;
    const by = options.y - radius * 0.82;
    circlePath(ctx, bx, by, 8.5);
    ctx.fillStyle = rgba(DETECTOR_FX_PALETTE.backdrop, 0.9);
    ctx.fill();
    circlePath(ctx, bx, by, 8.5);
    ctx.strokeStyle = rgba(color, 0.9);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = rgba(profile.core, 0.95);
    ctx.font = 'bold 10px Consolas, "Cascadia Code", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(Math.min(99, Math.round(options.contacts))), bx, by + 0.5);
  }
  ctx.restore();
}

/** 供 GameApp / 预热使用的探测器特效种类列表 */
export const DETECTOR_FX_KINDS: readonly DetectorKind[] = ['infrared', 'radar'];

/* ───────────── 探测视野（战术屏） ───────────── */

export interface DetectorScopeContact {
  readonly x: number;
  readonly y: number;
  readonly kind: DetectorKind;
  readonly targetClass: DetectorTargetClass;
  readonly iff: ContactIff;
  readonly errorRadius: number;
  readonly targetHeading?: number | null;
}

export interface DetectorScopePaintOptions {
  readonly centerX: number;
  readonly centerY: number;
  readonly radius: number;
  readonly kind: DetectorKind;
  readonly phase: DetectorPhase;
  readonly time: number;
  readonly seed: number;
  /** 转盘 / 红外扇区中线世界角 */
  readonly platformAngle: number;
  /** 当前红外扫掠光束角度（雷达为 null） */
  readonly beamAngle: number | null;
  /** 红外扇区半角（度；雷达无意义） */
  readonly halfAngleDeg: number;
  /** 雷达当前圆波半径（格）；红外为 0 */
  readonly waveRadiusCells: number;
  /** 雷达距离量化步长（格） */
  readonly rangeStepCells: number;
  /** 探测器最大探测距离（格） */
  readonly maxRangeCells: number;
  /** 探测器世界坐标（用于把接触换算到面板） */
  readonly originX: number;
  readonly originY: number;
  readonly contacts: readonly DetectorScopeContact[];
  readonly screenWidth: number;
  readonly screenHeight: number;
  readonly statusText: string;
  readonly hintText: string;
}

/**
 * 探测视野战术屏（屏幕空间）：
 * - 先按 dimAlpha 暗化整个战场，再在屏幕中央绘制圆形战术面板
 *   （只在主动打开探测视野时调用）；
 * - 面板内部把红外 80 格 / 雷达 60 格压缩到半径内，
 *   复用 paintInfraredSweep / paintRadarSweep 画扫描幕；
 * - 接触标记按“世界坐标 → 面板坐标”换算后复用 paintDetectorContact
 *   （星 / 基地 / 敌友语义一致）；
 * - 外框 24 齿 + 每 15° 方位刻度 + 十字准线；中心画玩家车体朝向三角。
 */
export function paintDetectorScope(ctx: CanvasRenderingContext2D, options: DetectorScopePaintOptions): void {
  const profile = detectorFxProfile(options.kind);
  const cx = options.centerX;
  const cy = options.centerY;
  const r = Math.max(40, options.radius);
  const contentR = r * DETECTOR_SCOPE_MODEL.contentScale;
  const maxRange = Math.max(1, options.maxRangeCells);
  const scale = contentR / maxRange;
  const glow = detectorPhaseGlow(options.phase);

  ctx.save();
  // 1) 全屏暗化：明确进入“探测视野”，同时让面板成为视觉焦点
  ctx.fillStyle = rgba(DETECTOR_FX_PALETTE.backdrop, DETECTOR_SCOPE_MODEL.dimAlpha);
  ctx.fillRect(0, 0, options.screenWidth, options.screenHeight);

  // 2) 面板底：径向渐变深蓝玻璃 + 外辉光
  const panelGlow = ctx.createRadialGradient(cx, cy, r * 0.7, cx, cy, r * 1.08);
  panelGlow.addColorStop(0, rgba(profile.accent, 0));
  panelGlow.addColorStop(1, rgba(profile.accent, 0.12));
  circlePath(ctx, cx, cy, r * 1.08);
  ctx.fillStyle = panelGlow;
  ctx.fill();
  const backdrop = ctx.createRadialGradient(cx, cy - r * 0.2, 4, cx, cy, r);
  backdrop.addColorStop(0, 'rgba(10, 24, 42, 0.96)');
  backdrop.addColorStop(0.72, 'rgba(6, 15, 28, 0.95)');
  backdrop.addColorStop(1, 'rgba(3, 9, 18, 0.98)');
  circlePath(ctx, cx, cy, r);
  ctx.fillStyle = backdrop;
  ctx.fill();

  // 3) 距离环 / 方位辐条 / 十字准线
  const ringStep = Math.max(1, options.rangeStepCells) * scale;
  for (let rr = ringStep; rr < contentR - 2; rr += ringStep) {
    circlePath(ctx, cx, cy, rr);
    ctx.strokeStyle = rgba(profile.accent, 0.07);
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  const bearingStep = DETECTOR_SCOPE_MODEL.bearingStepDeg * DEG;
  for (let a = 0; a < TAU - 1e-9; a += bearingStep) {
    const inner = contentR - 6;
    circlePath(ctx, cx, cy, 1);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * contentR, cy + Math.sin(a) * contentR);
    ctx.strokeStyle = rgba(profile.glow, 0.24);
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.strokeStyle = rgba(profile.accent, 0.1);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx - contentR, cy);
  ctx.lineTo(cx + contentR, cy);
  ctx.moveTo(cx, cy - contentR);
  ctx.lineTo(cx, cy + contentR);
  ctx.stroke();

  // 4) 扫描内容裁剪到面板圆内
  ctx.save();
  circlePath(ctx, cx, cy, contentR);
  ctx.clip();
  if (options.kind === 'infrared') {
    paintInfraredSweep(ctx, {
      centerX: cx,
      centerY: cy,
      rangePx: contentR,
      centerAngle: options.platformAngle,
      beamAngle: options.beamAngle ?? options.platformAngle,
      halfAngleDeg: options.halfAngleDeg,
      active: options.phase === 'active' && options.beamAngle !== null,
      glow,
      time: options.time,
      seed: options.seed,
    });
  } else {
    paintRadarSweep(ctx, {
      centerX: cx,
      centerY: cy,
      maxRangePx: contentR,
      waveRadiusPx: Math.max(0, options.waveRadiusCells) * scale,
      rangeStepPx: Math.max(1, options.rangeStepCells) * scale,
      active: options.phase === 'active' && options.waveRadiusCells > 0,
      glow,
      time: options.time,
      seed: options.seed,
    });
  }
  // 5) 接触标记（世界 → 面板比例换算）
  for (const contact of options.contacts) {
    const px = cx + (contact.x - options.originX) * scale;
    const py = cy + (contact.y - options.originY) * scale;
    paintDetectorContact(ctx, {
      x: px,
      y: py,
      kind: contact.kind,
      targetClass: contact.targetClass,
      iff: contact.iff,
      errorRadiusPx: Math.max(0, contact.errorRadius) * scale,
      targetHeading: contact.kind === 'infrared' && contact.targetClass === 'vehicle' ? contact.targetHeading : null,
      originX: cx,
      originY: cy,
      time: options.time,
      seed: options.seed,
    });
  }
  ctx.restore();

  // 6) 中心玩家车体朝向三角
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(options.platformAngle);
  ctx.beginPath();
  ctx.moveTo(9, 0);
  ctx.lineTo(-6, 5.2);
  ctx.lineTo(-3, 0);
  ctx.lineTo(-6, -5.2);
  ctx.closePath();
  ctx.fillStyle = rgba(DETECTOR_FX_PALETTE.ceramic, 0.95);
  ctx.fill();
  ctx.strokeStyle = rgba(DETECTOR_FX_PALETTE.seam, 0.9);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  // 7) 外框：双层圆环 + 24 齿 + 四角切角括弧
  circlePath(ctx, cx, cy, r);
  ctx.strokeStyle = rgba(profile.accent, 0.18 + 0.1 * glow);
  ctx.lineWidth = 9;
  ctx.stroke();
  circlePath(ctx, cx, cy, r);
  ctx.strokeStyle = rgba(profile.glow, 0.7);
  ctx.lineWidth = 2;
  ctx.stroke();
  circlePath(ctx, cx, cy, r - 4);
  ctx.strokeStyle = rgba(DETECTOR_FX_PALETTE.seam, 0.85);
  ctx.lineWidth = 1.2;
  ctx.stroke();
  for (let i = 0; i < DETECTOR_SCOPE_MODEL.bezelTickCount; i += 1) {
    const a = (i / DETECTOR_SCOPE_MODEL.bezelTickCount) * TAU - Math.PI / 2;
    const long = i % 3 === 0;
    const inner = r + 3;
    const outer = r + (long ? 10 : 6);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer);
    ctx.strokeStyle = rgba(profile.glow, long ? 0.75 : 0.35);
    ctx.lineWidth = long ? 1.6 : 1;
    ctx.stroke();
  }
  const corner = r * 0.74;
  const cornerArm = 18;
  ctx.strokeStyle = rgba(DETECTOR_FX_PALETTE.ceramicShade, 0.55);
  ctx.lineWidth = 1.2;
  for (const sx of [-1, 1] as const) {
    for (const sy of [-1, 1] as const) {
      const x = cx + sx * corner;
      const y = cy + sy * corner;
      ctx.beginPath();
      ctx.moveTo(x - sx * cornerArm, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y - sy * cornerArm);
      ctx.stroke();
    }
  }

  // 8) 标题 / 状态 / 操作提示
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = rgba(profile.glow, 0.95);
  ctx.font = 'bold 11px Consolas, "Cascadia Code", monospace';
  ctx.fillText('TACTICAL SCOPE', cx, cy - r - 34);
  ctx.fillStyle = rgba(DETECTOR_FX_PALETTE.highlight, 0.92);
  ctx.font = 'bold 15px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillText('探测视野', cx, cy - r - 16);
  ctx.fillStyle = rgba(profile.glow, 0.9);
  ctx.font = 'bold 10px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillText(options.kind === 'infrared' ? '红外 · 精确扫描' : '雷达 · 全向脉冲', cx, cy + r + 18);
  ctx.fillStyle = rgba(DETECTOR_FX_PALETTE.ceramicShade, 0.95);
  ctx.font = '11px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillText(options.statusText, cx, cy + r + 34);
  ctx.fillStyle = rgba(profile.core, 0.75);
  ctx.font = '10px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillText(options.hintText, cx, cy + r + 50);
  ctx.restore();
}


/** 供外部按阶段取工作亮度 */
export { detectorPhaseGlow };