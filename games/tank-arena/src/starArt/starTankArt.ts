/**
 * 坦克星阶外观美术（无音效）
 *
 * 拾取星后，坦克以三层视觉语言变化：
 * 1. 地面星环：贴合车体朝向的椭圆金色光环，星阶越高环数 / 亮度越高；
 * 2. 车体星徽：环绕车体旋转的小型伪 3D 星徽，1 / 2 / 3 星分别 1 / 2 / 3 枚；
 * 3. 升星演出：拾取瞬间从地面升起金色光柱 + 收缩星芒，把星“吸”进坦克。
 *
 * 星辉超载额外叠加橙色高频环与速度流光，与永久星阶区分开。
 * 纯 Canvas 绘制，不触碰伤害 / 星阶逻辑 / 音频。
 */

import {
  STAR_ART_MODEL,
  STAR_ART_PALETTE,
  STAR_ART_TEXTURE_SCALE,
  clampStarAlpha,
  starPulse,
} from './starArtModel';
import { paintStarBody } from './starArtTexture';

const TAU = Math.PI * 2;
const P = STAR_ART_PALETTE;

/** 坦克星阶外观规则（供 GameApp / 预览 / 测试共用） */
export const STAR_TANK_ART = {
  /** 星阶上限（与 starSystem 保持一致） */
  maxLevel: 3,
  /** 车体光环基础倍率：椭圆半径 = 车体半长 / 半宽 × 该值 */
  auraLengthScale: 1.22,
  auraWidthScale: 1.42,
  /** 每星额外光环间距（相对车体半长） */
  auraRingStep: 0.11,
  /** 车体星徽基础半径（px） */
  badgeBaseRadius: 5.4,
  /** 每星增加的星徽半径（px） */
  badgeRadiusPerLevel: 0.9,
  /** 升星演出时长（秒） */
  ascensionLife: 0.9,
  /** 超载演出时长（秒） */
  overdriveLife: 0.62,
} as const;

export interface StarTankAuraOptions {
  centerX: number;
  centerY: number;
  /** 车体半长（屏幕 px，含 CELL 与底盘比例换算） */
  hullHalfLength: number;
  /** 车体半宽（屏幕 px） */
  hullHalfWidth: number;
  /** 车体朝向（rad） */
  hullAngle: number;
  /** 星阶 0–3 */
  level: number;
  /** 对局累计时间（秒） */
  time: number;
  /** 玩家 / 敌方相位差 */
  seed?: number;
  /** 是否处于星辉超载 */
  overdrive?: boolean;
}

export interface StarAscensionPaintOptions {
  centerX: number;
  centerY: number;
  hullHalfLength: number;
  hullHalfWidth: number;
  /** 动画进度 0–1 */
  progress: number;
  /** 本次升到的星阶（超载演出可传 3） */
  level: number;
  time: number;
  seed?: number;
  /** 星辉超载演出：使用橙色高频环 */
  overdrive?: boolean;
}

function clampLevel(level: number): number {
  if (!Number.isFinite(level)) return 0;
  return Math.max(0, Math.min(STAR_TANK_ART.maxLevel, Math.floor(level)));
}

function rgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const n = Number.parseInt(full, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${clampStarAlpha(alpha).toFixed(3)})`;
}

function ellipsePath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rotation = 0,
): void {
  ctx.beginPath();
  ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), rotation, 0, TAU);
}

function strokeArc(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  start: number,
  end: number,
): void {
  ctx.beginPath();
  ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, start, end);
  ctx.stroke();
}

/** 地面星环：贴合车体朝向的金色椭圆；星阶越高层数越多，超载追加橙色高频环 */
export function paintStarTankGroundAura(ctx: CanvasRenderingContext2D, options: StarTankAuraOptions): void {
  const level = clampLevel(options.level);
  const overdrive = options.overdrive === true;
  if (level <= 0 && !overdrive) return;
  const seed = Number.isFinite(options.seed) ? (options.seed as number) : 0;
  const time = Number.isFinite(options.time) ? options.time : 0;
  const pulse = starPulse(time, seed);
  const hx = Math.max(8, options.hullHalfLength);
  const hy = Math.max(6, options.hullHalfWidth);
  const intensity = Math.max(level / STAR_TANK_ART.maxLevel, overdrive ? 1.15 : 0.2);

  ctx.save();
  ctx.translate(options.centerX, options.centerY);
  ctx.rotate(options.hullAngle);
  ctx.globalCompositeOperation = 'lighter';

  // 地面柔光底：让车体底部先浮出一层金色
  const glowRadius = Math.max(hx * STAR_TANK_ART.auraLengthScale, hy * STAR_TANK_ART.auraWidthScale);
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, glowRadius);
  glow.addColorStop(0, rgba(P.goldLight, 0.1 + 0.08 * intensity));
  glow.addColorStop(0.55, rgba(P.gold, 0.035 + 0.035 * pulse));
  glow.addColorStop(1, rgba(P.gold, 0));
  ctx.fillStyle = glow;
  ellipsePath(ctx, 0, 0, hx * 1.5, hy * 1.8);
  ctx.fill();

  // 每颗星一圈主环：1 星 1 圈 / 2 星 2 圈 / 3 星 3 圈
  for (let i = 0; i < level; i += 1) {
    const scale = 1 + i * STAR_TANK_ART.auraRingStep;
    const alpha = 0.2 + 0.16 * intensity + 0.08 * pulse - i * 0.025;
    ctx.strokeStyle = rgba(i === 0 ? P.goldLight : P.gold, alpha);
    ctx.lineWidth = Math.max(1, 1.1 + intensity * 0.9);
    ellipsePath(
      ctx,
      0,
      0,
      hx * STAR_TANK_ART.auraLengthScale * scale,
      hy * STAR_TANK_ART.auraWidthScale * scale,
    );
    ctx.stroke();
  }

  // 环绕车体的旋转短弧（强调“星在跟着这台坦克”）
  const arcCount = level + 1;
  for (let i = 0; i < arcCount; i += 1) {
    const start = time * (0.45 + level * 0.12) + (i * TAU) / arcCount;
    ctx.strokeStyle = rgba(P.goldLight, 0.2 + 0.18 * intensity);
    ctx.lineWidth = Math.max(1, 0.9 + intensity * 0.8);
    strokeArc(
      ctx,
      0,
      0,
      hx * STAR_TANK_ART.auraLengthScale * 1.18,
      hy * STAR_TANK_ART.auraWidthScale * 1.18,
      start,
      start + Math.PI * 0.3,
    );
  }

  // 星辉超载：额外橙色高频环
  if (overdrive) {
    const rush = 0.5 + 0.5 * Math.sin(time * 12 + seed);
    ctx.strokeStyle = rgba(P.warn, 0.35 + 0.25 * rush);
    ctx.lineWidth = 1.6;
    strokeArc(
      ctx,
      0,
      0,
      hx * STAR_TANK_ART.auraLengthScale * 1.34,
      hy * STAR_TANK_ART.auraWidthScale * 1.34,
      time * 3.2,
      time * 3.2 + Math.PI * 1.35,
    );
  }
  ctx.restore();
}

/** 车体星徽与超载流光：画在坦克各部件之上，形成“升星后的坦克外观” */
export function paintStarTankOverlay(ctx: CanvasRenderingContext2D, options: StarTankAuraOptions): void {
  const level = clampLevel(options.level);
  const overdrive = options.overdrive === true;
  if (level <= 0 && !overdrive) return;
  const seed = Number.isFinite(options.seed) ? (options.seed as number) : 0;
  const time = Number.isFinite(options.time) ? options.time : 0;
  const hx = Math.max(8, options.hullHalfLength);
  const hy = Math.max(6, options.hullHalfWidth);
  const intensity = Math.max(level / STAR_TANK_ART.maxLevel, overdrive ? 1.2 : 0.2);

  // 车体金色轮廓：沿车体朝向的椭圆描边，星阶越高越亮
  ctx.save();
  ctx.translate(options.centerX, options.centerY);
  ctx.rotate(options.hullAngle);
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = rgba(P.goldLight, 0.12 + 0.2 * intensity);
  ctx.lineWidth = Math.max(0.9, 1.2 + level * 0.35);
  ellipsePath(ctx, 0, 0, hx * 1.06, hy * 1.32);
  ctx.stroke();
  ctx.strokeStyle = rgba(P.gold, 0.1 + 0.14 * intensity);
  ctx.lineWidth = Math.max(0.7, 0.8 + level * 0.25);
  ellipsePath(ctx, 0, 0, hx * 1.18, hy * 1.46);
  ctx.stroke();
  ctx.restore();

  // 环绕车体的伪 3D 星徽：数量严格等于星阶
  const count = Math.min(STAR_TANK_ART.maxLevel, level);
  const orbitRx = Math.max(hx * 1.04, hy * 2.05);
  const orbitRy = Math.max(hy * 1.42, 13);
  const badgeRadius = STAR_TANK_ART.badgeBaseRadius + level * STAR_TANK_ART.badgeRadiusPerLevel;
  for (let i = 0; i < count; i += 1) {
    const angle = time * (0.75 + level * 0.12) + (i * TAU) / Math.max(1, count) + seed * 1.7;
    const depth = 0.5 + 0.5 * Math.sin(angle);
    const bx = options.centerX + Math.cos(angle) * orbitRx;
    const by = options.centerY + Math.sin(angle) * orbitRy - hy * 0.28;
    const size = badgeRadius * (0.72 + 0.28 * depth);

    // 星徽光晕
    const halo = ctx.createRadialGradient(bx, by, 0, bx, by, size * 3.2);
    halo.addColorStop(0, rgba(P.goldLight, 0.16 + 0.12 * depth));
    halo.addColorStop(1, rgba(P.gold, 0));
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(bx, by, size * 3.2, 0, TAU);
    ctx.fill();
    ctx.restore();

    paintStarBody(ctx, {
      centerX: bx,
      centerY: by,
      radiusPx: size,
      time: time + i * 0.6,
      seed: seed + i * 2.1,
      alpha: 0.7 + 0.3 * depth,
    });
  }

  // 超载：沿车体前后方向喷出的速度流光
  if (overdrive) {
    ctx.save();
    ctx.translate(options.centerX, options.centerY);
    ctx.rotate(options.hullAngle);
    ctx.globalCompositeOperation = 'lighter';
    const rush = 0.5 + 0.5 * Math.sin(time * 15 + seed);
    for (let i = 0; i < 6; i += 1) {
      const side = i % 2 === 0 ? -1 : 1;
      const offset = Math.floor(i / 2) - 1;
      const x = hx * (0.86 + 0.08 * Math.sin(time * 8 + i));
      const y = side * hy * (0.52 + Math.abs(offset) * 0.24);
      ctx.strokeStyle = rgba(i % 3 === 0 ? P.warn : P.goldLight, 0.16 + 0.22 * rush);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + hx * (0.42 + 0.18 * rush), y);
      ctx.stroke();
    }
    ctx.restore();
  }
}

/** 拾取升星 / 超载演出：地面扩散金环 + 垂直光柱 + 收缩星芒 */
export function paintStarAscensionFx(ctx: CanvasRenderingContext2D, options: StarAscensionPaintOptions): void {
  const progress = Math.min(1, Math.max(0, Number.isFinite(options.progress) ? options.progress : 0));
  if (progress >= 1) return;
  const level = Math.max(1, clampLevel(options.level));
  const overdrive = options.overdrive === true;
  const seed = Number.isFinite(options.seed) ? (options.seed as number) : 0;
  const time = Number.isFinite(options.time) ? options.time : 0;
  const hx = Math.max(12, options.hullHalfLength);
  const hy = Math.max(9, options.hullHalfWidth);
  const eased = 1 - Math.pow(1 - progress, 2.4);
  const alpha = 1 - progress;
  const color = overdrive ? P.warn : P.goldLight;

  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.globalCompositeOperation = 'lighter';

  // 地面扩散环
  ctx.strokeStyle = rgba(color, 0.7 * (1 - progress));
  ctx.lineWidth = Math.max(1.2, 2.2 * (1 - progress) + 0.4);
  ellipsePath(ctx, options.centerX, options.centerY, hx * (0.7 + eased * 1.25), hy * (0.9 + eased * 1.7));
  ctx.stroke();

  // 竖直光柱：从地面升到坦克上方
  const beamTop = options.centerY - hy * (1.5 + eased * 1.4);
  const beam = ctx.createLinearGradient(options.centerX, options.centerY, options.centerX, beamTop);
  beam.addColorStop(0, rgba(color, 0.02));
  beam.addColorStop(0.55, rgba(color, 0.2 * (1 - progress)));
  beam.addColorStop(1, rgba(P.white, 0.28 * (1 - progress)));
  ctx.fillStyle = beam;
  ctx.beginPath();
  ctx.moveTo(options.centerX - hx * 0.22, options.centerY);
  ctx.lineTo(options.centerX + hx * 0.22, options.centerY);
  ctx.lineTo(options.centerX + hx * 0.1, beamTop);
  ctx.lineTo(options.centerX - hx * 0.1, beamTop);
  ctx.closePath();
  ctx.fill();

  // 收缩星芒：从四周被吸进车体中心
  const count = 4 + level * 2;
  for (let i = 0; i < count; i += 1) {
    const angle = seed + (i * TAU) / count + progress * 2.2;
    const distance = (1 - eased) * Math.max(hx, hy) * 1.35;
    const bx = options.centerX + Math.cos(angle) * distance;
    const by = options.centerY + Math.sin(angle) * distance * 0.62 - hy * 0.25;
    paintStarBody(ctx, {
      centerX: bx,
      centerY: by,
      radiusPx: 3.2 + level * 0.9,
      time: time + i * 0.3,
      seed: seed + i * 1.4,
      alpha: 0.45 + 0.5 * (1 - progress),
    });
  }

  // 中心闪光
  const flashRadius = hx * 1.2;
  const flash = ctx.createRadialGradient(
    options.centerX,
    options.centerY,
    0,
    options.centerX,
    options.centerY,
    flashRadius,
  );
  flash.addColorStop(0, rgba(P.white, 0.55 * (1 - progress)));
  flash.addColorStop(0.35, rgba(color, 0.3 * (1 - progress)));
  flash.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = flash;
  ctx.beginPath();
  ctx.arc(options.centerX, options.centerY, flashRadius, 0, TAU);
  ctx.fill();

  ctx.restore();
}

/** 换算车体半长 / 半宽（屏幕 px）：供 GameApp 和测试共用 */
export function starTankHullMetrics(
  hullLengthPx: number,
  hullWidthPx: number,
): { hullHalfLength: number; hullHalfWidth: number } {
  return {
    hullHalfLength: Math.max(1, hullLengthPx * 0.5),
    hullHalfWidth: Math.max(1, hullWidthPx * 0.5),
  };
}

/** 贴图比例常量（保持与 starArt 同一母版尺度，测试用于校验） */
export const STAR_TANK_TEXTURE_SCALE = STAR_ART_TEXTURE_SCALE;
/** 星徽在母版中的安全半径（供预览 / 测试） */
export const STAR_TANK_BADGE_SAFE_RADIUS = STAR_ART_MODEL.safeRadius;
