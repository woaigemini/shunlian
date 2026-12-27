/**
 * 探测视野「建模视图」美术层（Canvas 2D，程序化绘制，无外部图片 / 无音频）
 *
 * 与“中央圆形战术屏”不同：开启探测视野后，
 * 整个战场画面切换为工程建模 / 全息沙盘风格：
 * - 世界底图压暗为深蓝黑，叠加世界网格（2 / 5 / 10 格自适应）与坐标刻度；
 * - 墙体按几何形状画半透明体块 + 发光轮廓（胶囊 / 圆 / 旋转矩形）；
 * - 坦克 / 基地 / 星 / 炮弹画建模视图专用的线框符号
 *   （圆环、朝向线、炮塔线、四角星）；
 * - 红外扇扫 / 雷达圆波 / 接触标记仍绘制在世界坐标中，但只在探测视野内出现；
 * - 屏幕空间只保留极薄的扫描线、四角视口括弧与顶部状态条，不再占用中央视野。
 *
 * 只依赖 ./detectorFxArtModel 的色板与 ../mapModel 的只读几何类型，不修改任何战斗逻辑。
 */

import type { MapWall } from '../mapModel';
import { DETECTOR_FX_PALETTE } from './detectorFxArtModel';

const TAU = Math.PI * 2;

/** 建模视图专用色板 */
export const DETECTOR_VISION_PALETTE = {
  backdrop: '#03101E',
  gridMinor: '#38BDF8',
  gridMajor: '#7DD3FC',
  wallPlayer: '#38BDF8',
  wallEnemy: '#FB7185',
  wallNeutral: '#7DD3FC',
  unitPlayer: '#7DD3FC',
  unitEnemy: '#FB7185',
  base: '#FBBF24',
  star: '#FACC15',
  shell: '#FDE68A',
  text: '#E2E8F0',
  dim: '#64748B',
} as const;

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
}

function rgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${Math.min(1, Math.max(0, alpha)).toFixed(3)})`;
}

/** 墙体在世界上的一圈包围盒（用于视口裁剪） */
export function detectorVisionWallBounds(wall: MapWall): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  if (wall.shape === 'capsule') {
    const h = wall.thickness / 2;
    return {
      minX: Math.min(wall.x1, wall.x2) - h,
      minY: Math.min(wall.y1, wall.y2) - h,
      maxX: Math.max(wall.x1, wall.x2) + h,
      maxY: Math.max(wall.y1, wall.y2) + h,
    };
  }
  if (wall.shape === 'circle') {
    return {
      minX: wall.x - wall.radius,
      minY: wall.y - wall.radius,
      maxX: wall.x + wall.radius,
      maxY: wall.y + wall.radius,
    };
  }
  return { minX: wall.x, minY: wall.y, maxX: wall.x + wall.w, maxY: wall.y + wall.h };
}

export interface DetectorVisionBackdropOptions {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  /** 世界网格步长（格） */
  readonly gridStep: number;
  readonly time: number;
}

/**
 * 世界空间：建模视图底片。
 * 先压暗整个可见世界，再画世界网格（每 5 格加粗）与缓慢移动的扫描带。
 */
export function paintDetectorVisionBackdrop(
  ctx: CanvasRenderingContext2D,
  options: DetectorVisionBackdropOptions,
): void {
  const w = Math.max(0, options.maxX - options.minX);
  const h = Math.max(0, options.maxY - options.minY);
  if (w <= 0 || h <= 0) return;
  const step = Math.max(0.5, options.gridStep);
  ctx.save();
  // 深蓝黑底：压住正常沙盘贴图，让线框成为主体
  ctx.fillStyle = rgba(DETECTOR_VISION_PALETTE.backdrop, 0.8);
  ctx.fillRect(options.minX, options.minY, w, h);
  // 世界网格
  const startX = Math.floor(options.minX / step) * step;
  const startY = Math.floor(options.minY / step) * step;
  let index = 0;
  for (let x = startX; x <= options.maxX + 1e-9; x += step, index += 1) {
    const major = index % 5 === 0;
    ctx.strokeStyle = rgba(
      major ? DETECTOR_VISION_PALETTE.gridMajor : DETECTOR_VISION_PALETTE.gridMinor,
      major ? 0.17 : 0.065,
    );
    ctx.lineWidth = major ? 1.4 : 0.7;
    ctx.beginPath();
    ctx.moveTo(x, options.minY);
    ctx.lineTo(x, options.maxY);
    ctx.stroke();
  }
  index = 0;
  for (let y = startY; y <= options.maxY + 1e-9; y += step, index += 1) {
    const major = index % 5 === 0;
    ctx.strokeStyle = rgba(
      major ? DETECTOR_VISION_PALETTE.gridMajor : DETECTOR_VISION_PALETTE.gridMinor,
      major ? 0.17 : 0.065,
    );
    ctx.lineWidth = major ? 1.4 : 0.7;
    ctx.beginPath();
    ctx.moveTo(options.minX, y);
    ctx.lineTo(options.maxX, y);
    ctx.stroke();
  }
  // 大格对角线：给地面一层建模网格 / 三角化的读感
  const majorStep = step * 5;
  const majorStartX = Math.floor(options.minX / majorStep) * majorStep;
  const majorStartY = Math.floor(options.minY / majorStep) * majorStep;
  ctx.strokeStyle = rgba(DETECTOR_VISION_PALETTE.gridMinor, 0.05);
  ctx.lineWidth = 0.7;
  for (let x = majorStartX; x <= options.maxX; x += majorStep) {
    for (let y = majorStartY; y <= options.maxY; y += majorStep) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(Math.min(x + majorStep, options.maxX), Math.min(y + majorStep, options.maxY));
      ctx.stroke();
    }
  }
  // 缓慢上下扫过的建模扫描带（只加很淡的一层，不遮挡地形）
  const bandY = options.minY + ((options.time * 7) % Math.max(1, h));
  const bandH = Math.max(1.2, h * 0.035);
  const band = ctx.createLinearGradient(0, bandY - bandH, 0, bandY + bandH);
  band.addColorStop(0, rgba(DETECTOR_VISION_PALETTE.gridMajor, 0));
  band.addColorStop(0.5, rgba(DETECTOR_VISION_PALETTE.gridMajor, 0.08));
  band.addColorStop(1, rgba(DETECTOR_VISION_PALETTE.gridMajor, 0));
  ctx.fillStyle = band;
  ctx.fillRect(options.minX, bandY - bandH, w, bandH * 2);
  ctx.restore();
}

export interface DetectorVisionWallOptions {
  readonly wall: MapWall;
  /** 线框颜色（按墙归属阵营选择；中立缺省为青） */
  readonly color?: string;
  /** 整体透明度（0–1） */
  readonly alpha?: number;
}

/**
 * 世界空间：墙体的建模线框。
 * - 胶囊墙：半透明体块 + 中心线 + 两端圆头轮廓；
 * - 圆墙 / 矩形墙：半透明面 + 轮廓 + 中心细线。
 */
export function paintDetectorVisionWall(ctx: CanvasRenderingContext2D, options: DetectorVisionWallOptions): void {
  const color = options.color ?? DETECTOR_VISION_PALETTE.wallNeutral;
  const alpha = clamp01(options.alpha ?? 1);
  const wall = options.wall;
  ctx.save();
  ctx.globalAlpha = alpha;

  if (wall.shape === 'capsule') {
    const dx = wall.x2 - wall.x1;
    const dy = wall.y2 - wall.y1;
    const len = Math.hypot(dx, dy);
    const half = wall.thickness / 2;
    // 半透明填充（粗线模拟胶囊体块）
    ctx.strokeStyle = rgba(color, 0.1);
    ctx.lineWidth = wall.thickness;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(wall.x1, wall.y1);
    ctx.lineTo(wall.x2, wall.y2);
    ctx.stroke();
    // 轮廓：两条平行边线 + 两端圆头
    if (len > 1e-6) {
      const nx = (-dy / len) * half;
      const ny = (dx / len) * half;
      ctx.strokeStyle = rgba(color, 0.72);
      ctx.lineWidth = 0.05;
      ctx.beginPath();
      ctx.moveTo(wall.x1 + nx, wall.y1 + ny);
      ctx.lineTo(wall.x2 + nx, wall.y2 + ny);
      ctx.moveTo(wall.x1 - nx, wall.y1 - ny);
      ctx.lineTo(wall.x2 - nx, wall.y2 - ny);
      ctx.stroke();
    }
    ctx.strokeStyle = rgba(color, 0.72);
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    ctx.arc(wall.x1, wall.y1, half, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(wall.x2, wall.y2, half, 0, TAU);
    ctx.stroke();
    // 中心虚线（建模轴线）
    ctx.strokeStyle = rgba(color, 0.34);
    ctx.lineWidth = 0.028;
    ctx.setLineDash([0.35, 0.45]);
    ctx.beginPath();
    ctx.moveTo(wall.x1, wall.y1);
    ctx.lineTo(wall.x2, wall.y2);
    ctx.stroke();
    ctx.setLineDash([]);
  } else if (wall.shape === 'circle') {
    ctx.fillStyle = rgba(color, 0.08);
    ctx.beginPath();
    ctx.arc(wall.x, wall.y, wall.radius, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = rgba(color, 0.74);
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    ctx.arc(wall.x, wall.y, wall.radius, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = rgba(color, 0.3);
    ctx.lineWidth = 0.028;
    ctx.beginPath();
    ctx.moveTo(wall.x - wall.radius * 0.55, wall.y);
    ctx.lineTo(wall.x + wall.radius * 0.55, wall.y);
    ctx.moveTo(wall.x, wall.y - wall.radius * 0.55);
    ctx.lineTo(wall.x, wall.y + wall.radius * 0.55);
    ctx.stroke();
  } else {
    const cx = wall.x + wall.w / 2;
    const cy = wall.y + wall.h / 2;
    const rot = ((wall.rotationDeg ?? 0) * Math.PI) / 180;
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.fillStyle = rgba(color, 0.08);
    ctx.fillRect(-wall.w / 2, -wall.h / 2, wall.w, wall.h);
    ctx.strokeStyle = rgba(color, 0.74);
    ctx.lineWidth = 0.05;
    ctx.strokeRect(-wall.w / 2, -wall.h / 2, wall.w, wall.h);
    ctx.strokeStyle = rgba(color, 0.3);
    ctx.lineWidth = 0.028;
    ctx.beginPath();
    ctx.moveTo(-wall.w / 2, 0);
    ctx.lineTo(wall.w / 2, 0);
    ctx.moveTo(0, -wall.h / 2);
    ctx.lineTo(0, wall.h / 2);
    ctx.stroke();
  }
  ctx.restore();
}

export interface DetectorVisionUnitOptions {
  readonly x: number;
  readonly y: number;
  /** 单位外轮廓半径（屏幕 px） */
  readonly radiusPx: number;
  /** 车体 / 建筑朝向（世界角） */
  readonly angle: number;
  /** 炮塔朝向（世界角；不传则不画炮塔线） */
  readonly turretAngle?: number | null;
  readonly color: string;
  readonly label?: string;
  readonly time: number;
  readonly seed?: number;
}

/** 世界空间：坦克 / 基地的建模线框符号
 * （外圆 + 四向刻度 + 车体朝向 + 炮塔朝向 + 中心点） */
export function paintDetectorVisionUnit(ctx: CanvasRenderingContext2D, options: DetectorVisionUnitOptions): void {
  const r = Math.max(4, options.radiusPx);
  const pulse = 0.5 + 0.5 * Math.sin(options.time * 5.2 + (options.seed ?? 0) * 1.7);
  ctx.save();
  ctx.strokeStyle = rgba(options.color, 0.72);
  ctx.lineWidth = 1.4;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.arc(options.x, options.y, r, 0, TAU);
  ctx.stroke();
  ctx.setLineDash([]);
  // 四向刻度
  ctx.strokeStyle = rgba(options.color, 0.55);
  ctx.lineWidth = 1.1;
  for (let i = 0; i < 4; i += 1) {
    const a = (i / 4) * TAU;
    ctx.beginPath();
    ctx.moveTo(options.x + Math.cos(a) * (r + 3), options.y + Math.sin(a) * (r + 3));
    ctx.lineTo(options.x + Math.cos(a) * (r + 9), options.y + Math.sin(a) * (r + 9));
    ctx.stroke();
  }
  // 车体朝向
  ctx.strokeStyle = rgba(options.color, 0.85);
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(options.x, options.y);
  ctx.lineTo(options.x + Math.cos(options.angle) * r * 0.9, options.y + Math.sin(options.angle) * r * 0.9);
  ctx.stroke();
  // 炮塔朝向
  if (options.turretAngle !== undefined && options.turretAngle !== null) {
    ctx.strokeStyle = rgba(options.color, 0.55);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(options.x, options.y);
    ctx.lineTo(
      options.x + Math.cos(options.turretAngle) * r * 1.1,
      options.y + Math.sin(options.turretAngle) * r * 1.1,
    );
    ctx.stroke();
  }
  // 中心点 + 呼吸外环
  ctx.fillStyle = rgba(options.color, 0.95);
  ctx.beginPath();
  ctx.arc(options.x, options.y, 2.4, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = rgba(options.color, 0.25 + 0.2 * pulse);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(options.x, options.y, r + 6 + pulse * 2, 0, TAU);
  ctx.stroke();
  if (options.label) {
    ctx.fillStyle = rgba(options.color, 0.88);
    ctx.font = 'bold 9px Consolas, "Cascadia Code", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(options.label, options.x, options.y - r - 12);
  }
  ctx.restore();
}

/** 世界空间：星道具的建模四角星标记 */
export function paintDetectorVisionStar(
  ctx: CanvasRenderingContext2D,
  options: { x: number; y: number; radiusPx: number; time: number },
): void {
  const r = Math.max(4, options.radiusPx);
  const spin = options.time * 0.45;
  ctx.save();
  ctx.strokeStyle = rgba(DETECTOR_VISION_PALETTE.star, 0.85);
  ctx.fillStyle = rgba(DETECTOR_VISION_PALETTE.star, 0.14);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const rr = i % 2 === 0 ? r : r * 0.34;
    const a = spin + (i / 8) * TAU;
    const px = options.x + Math.cos(a) * rr;
    const py = options.y + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** 世界空间：炮弹的建模光点 + 短尾迹 */
export function paintDetectorVisionShell(
  ctx: CanvasRenderingContext2D,
  options: { x: number; y: number; vx: number; vy: number; time: number },
): void {
  const speed = Math.hypot(options.vx, options.vy) || 1;
  const ux = options.vx / speed;
  const uy = options.vy / speed;
  ctx.save();
  ctx.strokeStyle = rgba(DETECTOR_VISION_PALETTE.shell, 0.55);
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(options.x - ux * 10, options.y - uy * 10);
  ctx.lineTo(options.x, options.y);
  ctx.stroke();
  ctx.fillStyle = rgba(DETECTOR_VISION_PALETTE.shell, 0.95);
  ctx.beginPath();
  ctx.arc(options.x, options.y, 2, 0, TAU);
  ctx.fill();
  ctx.restore();
}

export interface DetectorVisionHudOptions {
  readonly viewW: number;
  readonly viewH: number;
  readonly kind: 'infrared' | 'radar';
  readonly phase: 'ready' | 'active' | 'cooldown';
  readonly statusText: string;
  readonly contacts: number;
  readonly time: number;
  readonly visionKey: string;
  readonly detectorKey: string;
}

/**
 * 屏幕空间：建模视图 HUD。
 * 不绘制中央面板，只做全屏极淡扫描线、四角视口括弧、
 * 左上模式徽标、顶部状态条与底部提示。
 */
export function paintDetectorVisionHud(ctx: CanvasRenderingContext2D, options: DetectorVisionHudOptions): void {
  const accent = options.kind === 'infrared' ? DETECTOR_FX_PALETTE.irGlow : DETECTOR_FX_PALETTE.radarGlow;
  const phaseText =
    options.phase === 'active' ? 'SCANNING' : options.phase === 'cooldown' ? 'COOLING' : 'STANDBY';

  ctx.save();
  // 全屏扫描线
  ctx.fillStyle = 'rgba(125, 211, 252, 0.035)';
  for (let y = 0; y < options.viewH; y += 3) {
    ctx.fillRect(0, y, options.viewW, 1);
  }
  // 四角视口括弧
  const inset = 12;
  const arm = 24;
  ctx.strokeStyle = rgba(accent, 0.72);
  ctx.lineWidth = 1.4;
  for (const sx of [1, -1] as const) {
    for (const sy of [1, -1] as const) {
      const x = sx > 0 ? inset : options.viewW - inset;
      const y = sy > 0 ? inset : options.viewH - inset;
      ctx.beginPath();
      ctx.moveTo(x + sx * arm, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + sy * arm);
      ctx.stroke();
    }
  }
  // 左上模式徽标
  ctx.fillStyle = 'rgba(3, 12, 24, 0.78)';
  ctx.fillRect(inset + 8, inset + 10, 152, 34);
  ctx.strokeStyle = rgba(accent, 0.5);
  ctx.lineWidth = 1;
  ctx.strokeRect(inset + 8, inset + 10, 152, 34);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = rgba(accent, 0.95);
  ctx.font = 'bold 10px Consolas, "Cascadia Code", monospace';
  ctx.fillText('MODEL VIEW', inset + 18, inset + 22);
  ctx.fillStyle = 'rgba(226, 232, 240, 0.9)';
  ctx.font = 'bold 12px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillText('探测视野 · 建模视图', inset + 18, inset + 36);

  // 顶部状态条
  const barW = Math.min(520, options.viewW - 220);
  const barX = (options.viewW - barW) / 2;
  const barY = inset + 10;
  ctx.fillStyle = 'rgba(3, 12, 24, 0.78)';
  ctx.fillRect(barX, barY, barW, 34);
  ctx.strokeStyle = rgba(accent, 0.45);
  ctx.strokeRect(barX, barY, barW, 34);
  ctx.textAlign = 'center';
  ctx.fillStyle = rgba(accent, 0.95);
  ctx.font = 'bold 10px Consolas, "Cascadia Code", monospace';
  ctx.fillText(`${options.kind === 'infrared' ? 'INFRARED' : 'RADAR'} · ${phaseText}`, options.viewW / 2, barY + 12);
  ctx.fillStyle = 'rgba(226, 232, 240, 0.92)';
  ctx.font = '11px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillText(options.statusText, options.viewW / 2, barY + 25);

  // 右下坐标 / 按键提示
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(148, 163, 184, 0.9)';
  ctx.font = '10px Consolas, "Cascadia Code", monospace';
  ctx.fillText(`${options.detectorKey} 探测`, options.viewW - inset - 10, options.viewH - inset - 28);
  ctx.fillStyle = rgba(accent, 0.95);
  ctx.font = 'bold 11px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillText(`${options.visionKey} 关闭探测视野`, options.viewW - inset - 10, options.viewH - inset - 12);
  ctx.restore();
}