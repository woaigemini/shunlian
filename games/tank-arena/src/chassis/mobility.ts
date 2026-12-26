/**
 * 底盘专属机动公式（启动加速 / 线加速度 / 最大速度 / 转向加速度 / 最大转向加速度 / 最大转向角速度）
 *
 * 【模块边界】
 * - 本文件只属于底盘模块（src/chassis/），不包含任何炮塔/武器公式或类型；
 * - 禁止在本目录公式模块中 import '../turret/*' 或 '../bridge/*'；
 * - 炮塔方向机公式位于独立目录 src/turret/，底盘与炮塔的连接由 src/bridge/ 专属桥接层完成。
 *
 * 【物理模型】
 * 沿用 fork1 与 armor.ts 的核心拮抗：核心动力 P(x) 提供推进功率，装甲与挂载重量构成整车总重 M。
 * 采用光滑的“比加速度”模板（s 为线速度 v 或角速度 ω）：
 *
 *   加速度(s) = p / (s + s_c) - c₀ - c₁·s，其中比功率 p = P_eff / I
 *
 * - 零速加速度即全局最大加速度：启动加速度 a_start = a(0)，最大转向角加速度 α_max = α(0)。
 * - 最大速度 / 最大转向角速度为平衡点 a(s_max) = 0 的唯一非负闭式解，保证该点净加速度严格为 0。
 * - 重量 M（含后续桥接层叠加的炮塔质量）越大，加速度与速度指标严格越低；同时继承 P(x) 的四个峰值。
 *
 * 单位：线速度 格/秒，线加速度 格/秒²，角速度 rad/s（另提供 °/s 与换算函数），角加速度 rad/s²，质量 吨。
 */

import { corePower } from './corePower';
import { ARMOR_PROFILES, type ArmorProfileId } from './armor';

/** 底盘预设型号标识（与装甲面积系数预设共用一套 ID） */
export type ChassisProfileId = ArmorProfileId;

/** 通用挂载座圈类型标识（与炮台侧约定同一字符串值，双方无需互相 import） */
export const CHASSIS_UNIVERSAL_MOUNT = 'universal';

/** 线运动参数：KP 为功率换算系数，vs 为特征速度 (cell/s)，cr 为滚动比减速度，cv 为速度阻尼系数 */
export const LINEAR_MOTION_PARAMS = {
  KP: 640,
  vs: 1.8,
  cr: 0.65,
  cv: 0.65,
} as const;

/**
 * 车体转向参数：J = kJ·M·S；KRP 为转向功率换算系数，ws 为特征角速度，ca 为摩擦角减速度，cw 为阻尼系数
 * KRP 标定说明（按试玩反馈“底盘转动速度过快”下调，400 → 220）：四类底盘默认配置下的车体最大转向角速度
 * 约降为原来的 55%～65%（装甲车 ≈228°/s、轻坦 ≈171°/s、中坦 ≈115°/s、重坦 ≈64°/s），转向角加速度同步回落。
 */
export const HULL_TURN_PARAMS = {
  kJ: 0.55,
  KRP: 220,
  ws: 2.4,
  ca: 1.1,
  cw: 0.58,
} as const;

export interface ChassisMobilityProfile {
  id: ChassisProfileId;
  /** 直线传动效率 η_d（轮式铺装效率高，履带略低） */
  driveEfficiency: number;
  /** 车体转向传动效率 η_t */
  turnEfficiency: number;
  /** 底盘允许挂载的最大炮塔质量（吨，底盘悬挂/座圈承载能力，纯底盘属性） */
  maxTurretMass: number;
}

/**
 * 四类底盘的机动与承载预设（面积系数 S 统一取自 armor.ts 的 ARMOR_PROFILES）
 * maxTurretMass 为“每个炮塔位”的默认最大挂载质量（吨）。
 * 炮塔位数量规则见 src/chassis/mount.ts：装甲车/轻坦 1 位，中坦/重坦 2 位。
 *
 * 【自由搭配原则（用户确认）】
 * 所有武器与底盘均可自由搭配（装甲车 3.5t / 轻坦 7t / 中坦 9t / 重坦 16t 座圈上限保持不变）：
 * 小车扛大炮的代价不由座圈禁止，而是由核心动力曲线（src/chassis/corePower.ts）承担——
 * 轻底盘核心峰功率被压低、中/重底盘峰功率相对更高，重炮挂上轻底盘后推重比与方向机功率同步吃紧，
 * 车速与炮塔转速明显落后于同武器的中/重坦平台。
 */
export const MOBILITY_PROFILES: Readonly<Record<ChassisProfileId, ChassisMobilityProfile>> = {
  'armored-car': {
    id: 'armored-car',
    driveEfficiency: 1.08,
    turnEfficiency: 1.12,
    maxTurretMass: 3.5,
  },
  'light-tank': {
    id: 'light-tank',
    driveEfficiency: 1.0,
    turnEfficiency: 1.05,
    maxTurretMass: 7,
  },
  'medium-tank': {
    id: 'medium-tank',
    driveEfficiency: 1.0,
    turnEfficiency: 1.0,
    maxTurretMass: 9,
  },
  'heavy-tank': {
    id: 'heavy-tank',
    driveEfficiency: 0.98,
    turnEfficiency: 1.0,
    maxTurretMass: 16,
  },
};

export interface MobilityOptions {
  /** 底盘预设（提供默认面积系数 S、传动/转向效率与最大挂载炮塔质量） */
  profile?: ChassisProfileId;
  /** 显式面积系数 S（优先级高于 profile 的 areaScale） */
  areaScale?: number;
  /** 覆盖直线传动效率 η_d */
  driveEfficiency?: number;
  /** 覆盖车体转向效率 η_t */
  turnEfficiency?: number;
}

/* ───────────────────────── 内部工具 ───────────────────────── */

function nonNeg(value: number): number {
  return Math.max(0, value);
}

function resolveAreaScale(options: MobilityOptions): number {
  if (options.areaScale !== undefined) return nonNeg(options.areaScale);
  if (options.profile !== undefined) return ARMOR_PROFILES[options.profile].areaScale;
  return 1;
}

function resolveDriveEff(options: MobilityOptions): number {
  return nonNeg(
    options.driveEfficiency ??
      (options.profile ? MOBILITY_PROFILES[options.profile].driveEfficiency : 1),
  );
}

function resolveTurnEff(options: MobilityOptions): number {
  return nonNeg(
    options.turnEfficiency ??
      (options.profile ? MOBILITY_PROFILES[options.profile].turnEfficiency : 1),
  );
}

function specificAcceleration(s: number, p: number, sc: number, c0: number, c1: number): number {
  const speed = nonNeg(s);
  if (p <= 0) return -(c0 + c1 * speed);
  return p / (speed + sc) - c0 - c1 * speed;
}

function solveEquilibriumSpeed(p: number, sc: number, c0: number, c1: number): number {
  const cStar = c0 * sc;
  if (p <= cStar) return 0;
  const numeratorC = p - cStar;
  if (c1 <= 0) return c0 > 0 ? numeratorC / c0 : 0;
  const b = c0 + c1 * sc;
  return (2 * numeratorC) / (b + Math.sqrt(b * b + 4 * c1 * numeratorC));
}

/* ───────────────────────── 单位、惯量与承载辅助 ───────────────────────── */

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

/** 车体等效转动惯量 J = kJ · M · S（M 由调用方传入，桥接层会传入含炮塔的整车总重） */
export function hullTurnInertia(totalWeight: number, options: MobilityOptions = {}): number {
  const m = nonNeg(totalWeight);
  if (m <= 0) return 0;
  return HULL_TURN_PARAMS.kJ * m * resolveAreaScale(options);
}

/* ───────────────────────── 底盘线运动 ───────────────────────── */

/** 瞬时线加速度 a(v)（格/秒²，负值表示减速） */
export function linearAcceleration(
  speed: number,
  specX: number,
  totalWeight: number,
  options: MobilityOptions = {},
): number {
  const m = nonNeg(totalWeight);
  if (m <= 0) return 0;
  const { KP, vs, cr, cv } = LINEAR_MOTION_PARAMS;
  const p = (resolveDriveEff(options) * KP * corePower(specX)) / m;
  return specificAcceleration(speed, p, vs, cr, cv);
}

/** 启动加速度 a_start = max(0, a(0))（格/秒²） */
export function launchAcceleration(
  specX: number,
  totalWeight: number,
  options: MobilityOptions = {},
): number {
  return Math.max(0, linearAcceleration(0, specX, totalWeight, options));
}

/** 最大速度 v_max（格/秒），平衡点 a(v_max) = 0 的闭式解 */
export function maxSpeed(
  specX: number,
  totalWeight: number,
  options: MobilityOptions = {},
): number {
  const m = nonNeg(totalWeight);
  if (m <= 0) return 0;
  const { KP, vs, cr, cv } = LINEAR_MOTION_PARAMS;
  const p = (resolveDriveEff(options) * KP * corePower(specX)) / m;
  return solveEquilibriumSpeed(p, vs, cr, cv);
}

/* ───────────────────────── 底盘转向 ───────────────────────── */

/** 车体瞬时转向角加速度 α(ω)（rad/s²，负值表示转向减速） */
export function turnAcceleration(
  angularSpeed: number,
  specX: number,
  totalWeight: number,
  options: MobilityOptions = {},
): number {
  const inertia = hullTurnInertia(totalWeight, options);
  if (inertia <= 0) return 0;
  const { KRP, ws, ca, cw } = HULL_TURN_PARAMS;
  const p = (resolveTurnEff(options) * KRP * corePower(specX)) / inertia;
  return specificAcceleration(angularSpeed, p, ws, ca, cw);
}

/** 最大转向角加速度 α_max = max(0, α(0))（rad/s²） */
export function maxTurnAcceleration(
  specX: number,
  totalWeight: number,
  options: MobilityOptions = {},
): number {
  return Math.max(0, turnAcceleration(0, specX, totalWeight, options));
}

/** 最大转向角速度 ω_max（rad/s），平衡点 α(ω_max) = 0 的闭式解 */
export function maxTurnSpeed(
  specX: number,
  totalWeight: number,
  options: MobilityOptions = {},
): number {
  const inertia = hullTurnInertia(totalWeight, options);
  if (inertia <= 0) return 0;
  const { KRP, ws, ca, cw } = HULL_TURN_PARAMS;
  const p = (resolveTurnEff(options) * KRP * corePower(specX)) / inertia;
  return solveEquilibriumSpeed(p, ws, ca, cw);
}
