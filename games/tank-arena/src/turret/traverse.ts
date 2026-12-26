/**
 * 炮台专属方向机动力学（炮塔转向加速度 / 最大转向加速度 / 最大转向速度）
 *
 * 【模块边界】
 * - 本文件只属于炮台模块（src/turret/），不 import 底盘的任何模块；
 * - 核心动力不再通过 corePower(specX) 读取，而是由桥接层传入功率数值 power（单位 PU），
 *   因此炮台公式可以脱离底盘独立测试、独立演化。
 *
 * 【物理公式】
 * 与底盘共用同一套光滑“比加速度”结构（s 为炮塔角速度 ω_t，单位 rad/s）：
 *
 *   α_t(ω_t) = p_tur / (ω_t + ω_st) - (c_αt + c_ωt · ω_t)
 *
 *   炮塔等效转动惯量：J_t = kJt · I_fac · M_t
 *   方向机有效驱动功率：P_drive = η_tur · φ_tur · KTP · P_in
 *   比功率：p_tur = P_drive / J_t
 *
 * 参数：kJt = 0.8，KTP = 45，ω_st = 1.5 rad/s，c_αt = 2.0 rad/s²，c_ωt = 2.2 (1/s)。
 * KTP 标定说明（按试玩反馈“炮塔转得太快”下调）：默认倍率 φ_tur = 1 时，
 * 标准炮塔约 50~85°/s、重型炮塔约 40~65°/s、轻小机枪塔约 85~150°/s（不再是四五百 °/s 瞬间甩枪），
 * 玩家可通过方向机倍率 φ_tur 滑条自由加减速，核心四峰值与质量关系保持不变。
 *
 * 三个核心结论：
 * - 炮塔转向加速度 α_t(ω_t) 对 ω_t ≥ 0 严格递减，峰值出现在 ω_t = 0：α_t,max = α_t(0)；
 * - 炮塔最大速度（最大转向角速度）ω_t,max 满足 α_t(ω_t,max) = 0，取二次方程唯一非负闭式解；
 * - 炮塔表现只取决于“炮台特异性”和“外部给方向机的功率”，不依赖车体装甲厚度。
 */

import { resolveTurretSpec, type TurretSpecifics, type ResolvedTurretSpecifics } from './spec';

export const TURRET_TRAVERSE_PARAMS = {
  kJt: 0.8,
  KTP: 45,
  wst: 1.5,
  cta: 2.0,
  ctw: 2.2,
} as const;

export interface TurretTraverseEvaluation {
  /** 规范化后的炮台特异性 */
  spec: ResolvedTurretSpecifics;
  /** 炮塔等效转动惯量 J_t */
  inertia: number;
  /** 方向机有效驱动功率（功率单位，已乘 KTP 与效率/倍率） */
  drivePower: number;
  /** 炮塔峰值转向角加速度 α_t(0)，rad/s² */
  maxTurnAcceleration: number;
  /** 炮塔最大速度（最大转向角速度）ω_t,max，rad/s */
  maxSpeed: number;
  /** 炮塔最大转向角速度，度/秒 */
  maxSpeedDeg: number;
}

function nonNeg(value: number): number {
  return Math.max(0, value);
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

/** 炮塔等效转动惯量 J_t = kJt · I_fac · M_t */
export function turretTurnInertia(spec: TurretSpecifics): number {
  const s = resolveTurretSpec(spec);
  if (s.mass <= 0) return 0;
  return TURRET_TRAVERSE_PARAMS.kJt * s.inertiaFactor * s.mass;
}

/** 方向机有效驱动功率（= η_tur · φ_tur · KTP · power，power 为外部给方向机的功率 PU 数值） */
export function turretDrivePower(power: number, spec: TurretSpecifics): number {
  const s = resolveTurretSpec(spec);
  return s.traverseEfficiency * s.traverseFactor * TURRET_TRAVERSE_PARAMS.KTP * nonNeg(power);
}

/**
 * 炮台转向加速度公式 α_t(ω_t)（rad/s²）：
 * 输入当前炮塔角速度 angularSpeed（rad/s）、外部给方向机的功率 power（PU 数值）、炮台特异性 spec。
 */
export function turretTurnAcceleration(
  angularSpeed: number,
  power: number,
  spec: TurretSpecifics,
): number {
  const inertia = turretTurnInertia(spec);
  if (inertia <= 0) return 0;
  const { wst, cta, ctw } = TURRET_TRAVERSE_PARAMS;
  const p = turretDrivePower(power, spec) / inertia;
  return specificAcceleration(angularSpeed, p, wst, cta, ctw);
}

/** 炮塔最大转向角加速度 α_t,max = max(0, α_t(0))（rad/s²） */
export function turretMaxTurnAcceleration(power: number, spec: TurretSpecifics): number {
  return Math.max(0, turretTurnAcceleration(0, power, spec));
}

/**
 * 炮台最大速度公式（最大转向角速度 ω_t,max，单位 rad/s）：
 * 满足 c_ωt·ω² + (c_αt + c_ωt·ω_st)·ω - (p_tur - c_αt·ω_st) = 0 的唯一非负闭式解。
 */
export function turretMaxSpeed(power: number, spec: TurretSpecifics): number {
  const inertia = turretTurnInertia(spec);
  if (inertia <= 0) return 0;
  const { wst, cta, ctw } = TURRET_TRAVERSE_PARAMS;
  const p = turretDrivePower(power, spec) / inertia;
  return solveEquilibriumSpeed(p, wst, cta, ctw);
}

/** 炮塔最大转向角速度（度/秒） */
export function turretMaxSpeedDeg(power: number, spec: TurretSpecifics): number {
  return (turretMaxSpeed(power, spec) * 180) / Math.PI;
}

/** 炮塔方向机一站式评估（纯炮台侧计算，不接触底盘） */
export function evaluateTurret(power: number, spec: TurretSpecifics): TurretTraverseEvaluation {
  const resolved = resolveTurretSpec(spec);
  const inertia = turretTurnInertia(resolved);
  const maxSpeedRad = turretMaxSpeed(power, resolved);
  return {
    spec: resolved,
    inertia,
    drivePower: turretDrivePower(power, resolved),
    maxTurnAcceleration: turretMaxTurnAcceleration(power, resolved),
    maxSpeed: maxSpeedRad,
    maxSpeedDeg: (maxSpeedRad * 180) / Math.PI,
  };
}

/* ───────────────────────── 全部炮塔共用的转动平台方向机 ───────────────────────── */

/**
 * 【共用转动平台】
 * 同一底盘上的全部炮塔都固定在唯一一块转动平台上，共用一个平台转角：
 * 平台是唯一被方向机驱动的回转体，其等效惯量 = 平台上全部炮塔惯量之和，
 * 驱动功率 = 各炮塔方向机驱动功率之和，因此平台转向加速度仍服从同一套比加速度公式：
 *
 *   J_p = Σ J_i，P_p = Σ η_i · φ_i · KTP · P_i
 *   α_p(ω_p) = (P_p / J_p) / (ω_p + ω_st) − (c_αt + c_ωt · ω_p)
 *
 * 单个炮塔时与 evaluateTurret 完全等价；炮塔越多/越重，平台转得越慢。
 */

/** 共用转动平台上的一座炮塔：外部给它的方向机功率（PU）与炮台特异性 */
export interface PlatformTurretDrive {
  readonly power: number;
  readonly spec: TurretSpecifics;
}

export interface TurretPlatformTraverseEvaluation {
  /** 平台等效转动惯量 J_p = Σ J_i */
  inertia: number;
  /** 平台方向机有效驱动功率 P_p = Σ P_drive_i */
  drivePower: number;
  /** 平台峰值转向角加速度 α_p(0)，rad/s² */
  maxTurnAcceleration: number;
  /** 平台最大转向角速度 ω_p,max，rad/s */
  maxSpeed: number;
  /** 平台最大转向角速度，度/秒 */
  maxSpeedDeg: number;
}

/** 共用转动平台等效转动惯量：J_p = Σ J_i（无炮塔时为 0） */
export function turretPlatformInertia(specs: readonly TurretSpecifics[]): number {
  let sum = 0;
  for (const spec of specs) sum += turretTurnInertia(spec);
  return sum;
}

/** 共用转动平台方向机有效驱动功率：P_p = Σ η_i · φ_i · KTP · power_i */
export function turretPlatformDrivePower(turrets: readonly PlatformTurretDrive[]): number {
  let sum = 0;
  for (const t of turrets) sum += turretDrivePower(t.power, t.spec);
  return sum;
}

/**
 * 共用转动平台转向角加速度 α_p(ω_p)（rad/s²）：
 * 输入平台当前角速度 angularSpeed、平台合计驱动功率 drivePower 与合计惯量 inertia。
 */
export function turretPlatformTurnAcceleration(
  angularSpeed: number,
  drivePower: number,
  inertia: number,
): number {
  if (inertia <= 0) return 0;
  const { wst, cta, ctw } = TURRET_TRAVERSE_PARAMS;
  return specificAcceleration(angularSpeed, nonNeg(drivePower) / inertia, wst, cta, ctw);
}

/** 共用转动平台方向机一站式评估（把平台上全部炮塔合并为一个平台方向机） */
export function evaluateTurretPlatform(
  turrets: readonly PlatformTurretDrive[],
): TurretPlatformTraverseEvaluation {
  const inertia = turretPlatformInertia(turrets.map((t) => t.spec));
  const drivePower = turretPlatformDrivePower(turrets);
  const p = inertia > 0 ? drivePower / inertia : 0;
  const { wst, cta, ctw } = TURRET_TRAVERSE_PARAMS;
  const maxTurnAcceleration = Math.max(0, specificAcceleration(0, p, wst, cta, ctw));
  const maxSpeed = solveEquilibriumSpeed(p, wst, cta, ctw);
  return {
    inertia,
    drivePower,
    maxTurnAcceleration,
    maxSpeed,
    maxSpeedDeg: (maxSpeed * 180) / Math.PI,
  };
}
