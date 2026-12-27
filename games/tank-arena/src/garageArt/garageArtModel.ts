/**
 * 车库出战终端美术建模层（纯数据 / 纯函数，零 DOM、零音频）
 *
 * 视觉语言：沿用游戏现有「精密沙盘」风格，并为战前车库增加“装甲调度终端”气质：
 * - 深蓝机械底板 + 青蓝扫描网格，轻 / 中 / 重车位分别使用绿 / 蓝 / 橙识别色；
 * - 背景层：雷达环、扫描环、漂浮尘埃与水平全息扫描带；
 * - 卡片层：蓝图网格、移动扫描线、四角固定框、选中虚线框与类别色微光；
 * - 锁定层：目标框收束、旋转刻度环、扫描线、火花与末段闪光，
 *   表现“本场车库已锁定”。
 *
 * 本文件只负责色板、参数与确定性纯函数；Canvas 绘制在 ./garageArtTexture。
 */

import type { GarageSlotClass } from '../garage/garageModel';

/** 车库终端色板：与战斗 HUD 的深蓝机械 / 青色科技语言一致 */
export const GARAGE_ART_PALETTE = {
  void: '#030812',
  panel: '#081324',
  panelDeep: '#050B15',
  panelHi: '#0F2036',
  grid: '#38BDF8',
  gridSoft: '#7DD3FC',
  cyan: '#38BDF8',
  cyanHi: '#7DD3FC',
  mint: '#5EF1C0',
  amber: '#FBBF24',
  white: '#F8FAFC',
  steel: '#94A3B8',
  dim: '#475569',
  danger: '#F87171',
} as const;

/** 三个车位类别的识别色（与 garageModel 的 SLOT_CLASS_ACCENT 保持一致） */
export const GARAGE_ART_SLOT_ACCENT: Readonly<Record<GarageSlotClass, string>> = {
  light: '#A3E635',
  medium: '#60A5FA',
  heavy: '#F97316',
};

/** 车库终端绘制参数（屏幕像素 / 秒） */
export const GARAGE_ART_MODEL = {
  /** 设计基准尺寸（仅作比例参考，不影响实际画布） */
  designWidth: 1120,
  designHeight: 720,
  /** 背景网格步长 */
  gridStep: 58,
  /** 背景雷达环数量 */
  radarRingCount: 3,
  /** 背景雷达旋转速度（rad/s） */
  radarSpeed: 0.24,
  /** 漂浮尘埃数量 */
  dustCount: 44,
  /** 尘埃上升速度范围（px/s） */
  dustSpeedMin: 3,
  dustSpeedMax: 11,
  /** 背景扫描带周期与单次扫过时长（秒） */
  scanPeriod: 5.2,
  scanSweep: 2.1,
  /** 卡片蓝图网格步长 */
  cardGridStep: 22,
  /** 卡片扫描线周期与单次扫过时长（秒） */
  cardScanPeriod: 3.4,
  cardScanSweep: 1.1,
  /** 锁定过场总时长（秒） */
  lockDuration: 1.05,
  /** 锁定目标框起始缩放 */
  lockBoxStartScale: 1.7,
  /** 锁定目标框结束缩放 */
  lockBoxEndScale: 1,
  /** 锁定过场旋转刻度环数量 */
  lockRingCount: 3,
  /** 锁定过场火花数量 */
  lockSparkCount: 30,
} as const;

export function garageArtClamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

/** 确定性 [0,1) 哈希：替代随机源，保证同一输入逐帧可复现 */
export function garageArtHash(seed: number, index: number): number {
  const value = Math.sin(seed * 127.1 + index * 311.7 + 19.19) * 43758.5453;
  return value - Math.floor(value);
}

/** 字符串 → 稳定种子（卡片扫描相位 / 选中框轻微差异） */
export function garageArtCardSeed(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function garageArtEaseOutCubic(value: number): number {
  const t = garageArtClamp01(value);
  return 1 - Math.pow(1 - t, 3);
}

export function garageArtEaseInOutCubic(value: number): number {
  const t = garageArtClamp01(value);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/** 十六进制颜色 → CSS rgba（供 Canvas 渐变 / 描边使用） */
export function garageArtRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((char) => char + char)
          .join('')
      : clean;
  const value = Number.parseInt(full, 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r}, ${g}, ${b}, ${garageArtClamp01(alpha).toFixed(3)})`;
}

/** 背景 / 卡片扫描带：返回当前扫描进度（0–1）和透明度（两端淡入淡出） */
export function garageArtScanState(
  time: number,
  period: number = GARAGE_ART_MODEL.scanPeriod,
  sweep: number = GARAGE_ART_MODEL.scanSweep,
): { progress: number; alpha: number } {
  const safePeriod = Math.max(0.001, period);
  const safeSweep = Math.max(0.001, sweep);
  const loop = ((Number.isFinite(time) ? time : 0) % safePeriod + safePeriod) % safePeriod;
  const progress = garageArtClamp01(loop / safeSweep);
  const alpha = Math.sin(progress * Math.PI);
  return { progress, alpha };
}

export interface GarageArtDustMote {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly alpha: number;
  readonly speed: number;
  readonly phase: number;
}

/** 背景漂浮尘埃：确定性位置；若传入时间则向上漂移并循环 */
export function garageArtDustMotes(
  width: number,
  height: number,
  time: number,
  count: number = GARAGE_ART_MODEL.dustCount,
): GarageArtDustMote[] {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const t = Number.isFinite(time) ? time : 0;
  const out: GarageArtDustMote[] = [];
  const total = Math.max(0, Math.floor(count));
  for (let i = 0; i < total; i += 1) {
    const hx = garageArtHash(i + 1, 3);
    const hy = garageArtHash(i + 41, 7);
    const hs = garageArtHash(i + 97, 11);
    const speed = GARAGE_ART_MODEL.dustSpeedMin + hs * (GARAGE_ART_MODEL.dustSpeedMax - GARAGE_ART_MODEL.dustSpeedMin);
    const y = ((hy * h - t * speed) % h + h) % h;
    out.push({
      x: hx * w,
      y,
      size: 0.7 + hs * 1.8,
      alpha: 0.12 + hs * 0.34,
      speed,
      phase: hs * Math.PI * 2,
    });
  }
  return out;
}

export interface GarageLockStages {
  /** 总进度 0–1 */
  readonly progress: number;
  /** 目标框缩放：从大收束到 1 */
  readonly boxScale: number;
  /** 旋转刻度环扩散 0–1 */
  readonly ringExpand: number;
  /** 框内扫描线 0–1 */
  readonly scanProgress: number;
  /** 四角固定框透明度 */
  readonly bracketAlpha: number;
  /** 火花透明度 */
  readonly sparkAlpha: number;
  /** 末段闪光透明度 */
  readonly flashAlpha: number;
}

/**
 * 锁定过场分阶段（约 1.05s）：
 * 0.00–0.18  目标框从 1.7× 收束，四角框淡入；
 * 0.15–0.70  框内扫描线自上而下；
 * 0.20–0.75  火花向外喷出；
 * 0.78–1.00  末段闪光达到峰值后淡出。
 */
export function garageArtLockStages(progress: number): GarageLockStages {
  const p = garageArtClamp01(progress);
  const boxScale =
    GARAGE_ART_MODEL.lockBoxStartScale -
    (GARAGE_ART_MODEL.lockBoxStartScale - GARAGE_ART_MODEL.lockBoxEndScale) *
      garageArtEaseOutCubic(Math.min(1, p / 0.45));
  const flash =
    p > 0.78 ? Math.sin(garageArtClamp01((p - 0.78) / 0.22) * Math.PI) * 0.55 : 0;
  const spark =
    p > 0.12 && p < 0.85 ? garageArtClamp01((p - 0.12) / 0.3) * (1 - garageArtClamp01((p - 0.65) / 0.2)) : 0;
  return {
    progress: p,
    boxScale,
    ringExpand: garageArtEaseOutCubic(Math.min(1, Math.max(0, (p - 0.08) / 0.72))),
    scanProgress: garageArtClamp01((p - 0.15) / 0.55),
    bracketAlpha: garageArtClamp01(p / 0.18),
    sparkAlpha: spark,
    flashAlpha: flash,
  };
}