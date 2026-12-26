/**
 * 武器专属公式层（与底盘完全无关的纯函数，无墙壁反弹）
 *
 * 只 import 本目录的纯类型，不引用任何底盘、炮塔或桥接代码。
 *
 * 【弹道前提】
 * - 子弹沿直线以初速 v₀ 匀速飞行，撞墙即被墙体阻挡销毁（碰撞检测由外部物理层处理）；
 * - 本游戏不存在子弹墙壁反弹；
 * - 子弹唯一寿命上限为 maxFlightTime，对应最大直线飞行距离 maxFlightDistance = v₀ · maxFlightTime，
 *   超出该距离视为射程寿命耗尽（expired）。
 *
 * 【核心公式一览】
 * 1. 射击周期与持续射速（弹匣模型）：
 *      T_cycle = (N - 1) · t_shot + t_reload
 *      第 1 发于 t=0 射出，第 N 发于 (N-1)·t_shot 射出，再经 t_reload 装填完毕进入下一循环，
 *      故 T_cycle 是严格的稳态周期（单发装填炮 N=1 时 T_cycle = t_reload）。
 *      持续射速 r_s = N / T_cycle，满穿持续 DPS = damage · r_s。
 *
 * 2. 匀速直线弹道：
 *      任意位置弹速恒为 v₀（不衰减）；飞行距离 d 所需时间 t = d / v₀。
 *
 * 3. 距离衰减系数 k_range(d)：
 *      d ≤ effectiveRange 时 k_range = 1；超出后在 rangeFalloffSpan 距离内线性降至
 *      minRangeDamageFactor 并保持该地板（代表远距离存能下降）。
 *
 * 4. 有效穿深与穿深伤害效率（目标防御 targetDefense 由外部以纯数值传入）：
 *      Pen_eff = penetration · k_range(d)
 *      穿深比 r = Pen_eff / targetDefense
 *      伤害效率 η(r) = clamp((r - blockRatio) / (1 - blockRatio), 0, 1)，默认 blockRatio = 0.4：
 *        - r < 0.4：未击穿（blocked，η = 0，0 伤害，炮弹消散）；
 *        - 0.4 ≤ r < 1：部分击穿（partial，η 从 0 线性升到 1）；
 *        - r ≥ 1：完全击穿（full，η = 1，全额伤害）。
 *      实际伤害 = damage · k_range(d) · η。
 */

import type {
  BallisticsRules,
  HitOptions,
  HitResult,
  KillEvaluation,
  KillOptions,
  PenetrationLevel,
  WeaponSpec,
} from './types';

export const BALLISTICS_RULES: BallisticsRules = {
  blockRatio: 0.4,
  rangeFalloffSpan: 12,
  minRangeDamageFactor: 0.25,
  referenceTargetHp: 1000,
};

function nonNeg(value: number): number {
  return Math.max(0, value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function normalizedMagazineSize(weapon: WeaponSpec): number {
  return Math.max(1, Math.floor(weapon.magazineSize));
}

/* ───────────────────────── 装填、射速与 DPS ───────────────────────── */

/** 弹匣稳态循环周期 T_cycle = (N - 1)·t_shot + t_reload（秒） */
export function weaponCycleDuration(weapon: WeaponSpec): number {
  const n = normalizedMagazineSize(weapon);
  return (n - 1) * nonNeg(weapon.fireInterval) + nonNeg(weapon.reloadTime);
}

/** 含换弹折损的持续平均射速（发/秒） */
export function weaponSustainedShotsPerSecond(weapon: WeaponSpec): number {
  const cycle = weaponCycleDuration(weapon);
  if (cycle <= 0) return Number.POSITIVE_INFINITY;
  return normalizedMagazineSize(weapon) / cycle;
}

/** 弹匣内连续射击的满穿爆发 DPS（未扣换弹时间） */
export function weaponBurstDps(weapon: WeaponSpec): number {
  return nonNeg(weapon.damage) / Math.max(1e-6, nonNeg(weapon.fireInterval));
}

/** 满穿持续 DPS（已扣换弹时间；指距离为 0、目标无防护的理想条件） */
export function weaponSustainedDps(weapon: WeaponSpec): number {
  return nonNeg(weapon.damage) * weaponSustainedShotsPerSecond(weapon);
}

/* ───────────────────────── 直线弹道与距离衰减 ───────────────────────── */

/** 最大直线飞行距离（格）= muzzleVelocity · maxFlightTime */
export function maxFlightDistance(weapon: WeaponSpec): number {
  return nonNeg(weapon.muzzleVelocity) * nonNeg(weapon.maxFlightTime);
}

/** 距离衰减系数 k_range ∈ [minRangeDamageFactor, 1] */
export function rangeFactorAt(
  weapon: WeaponSpec,
  distance: number,
  rules: BallisticsRules = BALLISTICS_RULES,
): number {
  const d = nonNeg(distance);
  const effRange = nonNeg(weapon.effectiveRange);
  if (d <= effRange) return 1;
  const span = Math.max(1e-6, nonNeg(rules.rangeFalloffSpan));
  const floor = clamp(rules.minRangeDamageFactor, 0, 1);
  return Math.max(floor, 1 - (1 - floor) * ((d - effRange) / span));
}

/* ───────────────────────── 穿深与命中结算 ───────────────────────── */

/**
 * 穿深伤害效率 η = clamp((r - blockRatio) / (1 - blockRatio), 0, 1)。
 * effectivePenetration ≤ 0 返回 0；targetDefense ≤ 0 视为无防护返回 1。
 */
export function penetrationDamageMultiplier(
  effectivePenetration: number,
  targetDefense: number,
  blockRatio: number = BALLISTICS_RULES.blockRatio,
): number {
  const pen = nonNeg(effectivePenetration);
  if (pen <= 0) return 0;
  const def = nonNeg(targetDefense);
  if (def <= 0) return 1;
  const bRatio = clamp(blockRatio, 0, 0.99);
  return clamp((pen / def - bRatio) / (1 - bRatio), 0, 1);
}

/**
 * 单次命中完整结算：输入武器规格、目标防御值（纯数值）与可选直线命中距离（格）。
 * 子弹直线飞行、撞墙即停不反弹；当命中距离超过最大飞行距离时弹药判为失效（expired）。
 */
export function evaluateHit(
  weapon: WeaponSpec,
  targetDefense: number,
  options: HitOptions = {},
  rules: BallisticsRules = BALLISTICS_RULES,
): HitResult {
  const def = nonNeg(targetDefense);
  const distance = nonNeg(options.distance ?? 0);
  const v0 = nonNeg(weapon.muzzleVelocity);
  const active = v0 > 0 && distance <= maxFlightDistance(weapon);

  if (!active) {
    return {
      active: false,
      penetrationLevel: 'expired',
      penetrated: false,
      blocked: false,
      penetration: 0,
      targetDefense: def,
      penetrationRatio: 0,
      damageMultiplier: 0,
      rangeFactor: 0,
      rawDamage: 0,
      damage: 0,
      velocity: 0,
    };
  }

  const rangeFactor = rangeFactorAt(weapon, distance, rules);
  const penetration = nonNeg(weapon.penetration) * rangeFactor;
  const rawDamage = nonNeg(weapon.damage) * rangeFactor;
  const multiplier = penetrationDamageMultiplier(penetration, def, rules.blockRatio);

  const level: PenetrationLevel =
    multiplier <= 0 ? 'blocked' : multiplier >= 1 ? 'full' : 'partial';

  return {
    active: true,
    penetrationLevel: level,
    penetrated: level === 'full',
    blocked: level === 'blocked',
    penetration,
    targetDefense: def,
    penetrationRatio: def > 0 ? penetration / def : Number.POSITIVE_INFINITY,
    damageMultiplier: multiplier,
    rangeFactor,
    rawDamage,
    damage: rawDamage * multiplier,
    velocity: v0,
  };
}

/** 对特定防御目标、特定距离下的有效持续 DPS（已含装填周期、距离衰减与穿透效率） */
export function dpsAgainst(
  weapon: WeaponSpec,
  targetDefense: number,
  options: HitOptions = {},
  rules: BallisticsRules = BALLISTICS_RULES,
): number {
  const dmg = evaluateHit(weapon, targetDefense, options, rules).damage;
  return dmg * weaponSustainedShotsPerSecond(weapon);
}

/**
 * 击杀评估：需要多少发命中、从第 1 发命中到最后一发命中耗时多少秒。
 * 弹匣内按 fireInterval 连续射击，打空弹匣后按 reloadTime 换弹（不计弹丸飞行提前量差异，
 * 同一目标距离下每发飞行时间相同，仅影响首发落地的绝对时刻，不影响命中间隔）。
 */
export function evaluateKill(
  weapon: WeaponSpec,
  targetDefense: number,
  options: KillOptions = {},
  rules: BallisticsRules = BALLISTICS_RULES,
): KillEvaluation {
  const hp = nonNeg(options.targetHp ?? rules.referenceTargetHp);
  const damagePerShot = evaluateHit(weapon, targetDefense, options, rules).damage;

  if (hp <= 0) {
    return { shots: 0, timeToKill: 0, damagePerShot };
  }
  if (damagePerShot <= 0) {
    return { shots: Number.POSITIVE_INFINITY, timeToKill: Number.POSITIVE_INFINITY, damagePerShot: 0 };
  }

  const shots = Math.ceil(hp / damagePerShot);
  if (shots <= 1) {
    return { shots: 1, timeToKill: 0, damagePerShot };
  }

  const mag = normalizedMagazineSize(weapon);
  const fullMags = Math.floor((shots - 1) / mag);
  const remInLastMag = (shots - 1) % mag;
  const timeToKill =
    fullMags * weaponCycleDuration(weapon) + remInLastMag * nonNeg(weapon.fireInterval);

  return { shots, timeToKill, damagePerShot };
}


