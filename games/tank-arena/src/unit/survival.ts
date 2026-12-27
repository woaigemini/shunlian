/**
 * 完整单位生存层：底盘独立血条、武器打伤扣血与核心殉爆范围结算
 *
 * 【依赖与边界】
 * - 位于单位组装层（src/unit/），负责把 AssembledUnit 中的底盘信息（面积系数 S、车体防御值 frontDefense）
 *   与所有已装武器的火力（weapon.damage、weapon.penetration，即炮台伤害）汇总后传给底盘爆炸公式；
 * - 底盘与炮台下层模块不反向 import 本文件；本文件为纯函数/纯数据状态逻辑，无 DOM、无 localStorage，可在 Node 直接测试；
 * - 弹道仍遵循直线匀速、撞墙即销毁；爆炸是核心摧毁时的瞬时范围伤害，不产生任何飞行弹丸。
 */

import {
  coreBlastRadius,
  coreEnergy,
  coreOnlyBlastRadius,
  evaluateCoreBlast,
  hullMaxHp,
} from '../chassis/coreExplosion';
import { evaluateHit, weaponSustainedShotsPerSecond } from '../weapons/formulas';
import type { HitResult, WeaponSpec } from '../weapons/types';
import type { AssembledUnit } from './types';

/** 单位当前配置的静态生存与殉爆指标 */
export interface UnitSurvivalStats {
  /** 底盘独立最大生命值（HP，只随车体面积系数 S 变化，与装甲厚度无关） */
  maxHullHp: number;
  /** 车体抗穿防御值 DEF（装甲厚度与倾角决定，敌方炮弹打底盘时用它结算穿透） */
  hullDefense: number;
  /** 核心能量 E(x)（EU） */
  coreEnergy: number;
  /** 所有已装武器的单发伤害合计（殉爆装药基数 = 炮台伤害合计） */
  turretDamageSum: number;
  /** 按单发伤害加权的炮塔平均穿深（无武器时为 0） */
  turretPenetrationWeighted: number;
  /** 仅由核心能量决定的基础爆炸半径（格） */
  coreOnlyBlastRadius: number;
  /** 计入炮台伤害后的最终爆炸半径（格） */
  blastRadius: number;
  /** 殉爆额外增加的半径（格） */
  turretBonusRadius: number;
  /** 爆心原始伤害（未乘距离与防御系数） */
  centerRawDamage: number;
  /** 爆炸等效穿深 */
  blastPenetration: number;
  /** 在指定参考防御下爆心处的预计伤害（便于面板直接显示威力） */
  referenceCenterDamage: number;
  /** 参考防御值（默认 90 DEF，对应 60mm 参考甲） */
  referenceTargetDefense: number;
}

/** 底盘血条与核心状态 */
export interface HullLifeState {
  hp: number;
  maxHp: number;
  /** 核心是否已被摧毁（核心爆炸只会触发一次） */
  coreDestroyed: boolean;
}

export interface HullDamageOutcome {
  hpBefore: number;
  hpAfter: number;
  damageTaken: number;
  /** 本次扣血是否首次把核心打爆（为 true 时上层应立即触发一次核心爆炸） */
  coreDestroyedNow: boolean;
}

export interface WeaponHullHitOutcome extends HullDamageOutcome {
  /** 武器对该车体防御的原始穿透结算结果 */
  hit: HitResult;
}

export interface BlastTargetInput {
  id: string | number;
  /** 目标中心相对场地原点的直线坐标（格） */
  x: number;
  y: number;
  /** 目标当前防御值 DEF */
  defense: number;
  /** 目标当前生命值 HP */
  hp: number;
  /** 与爆心之间是否被墙体完全隔开（true 不受伤害） */
  occluded?: boolean;
}

export interface BlastTargetResult {
  id: string | number;
  distance: number;
  inRange: boolean;
  damage: number;
  distanceFactor: number;
  defenseMultiplier: number;
  hpBefore: number;
  hpAfter: number;
  /** 本次爆炸是否把该目标血量打到 0 */
  destroyed: boolean;
}

export interface CoreExplosionOutcome {
  center: { x: number; y: number };
  radius: number;
  coreOnlyRadius: number;
  turretBonusRadius: number;
  centerRawDamage: number;
  blastPenetration: number;
  coreEnergy: number;
  results: BlastTargetResult[];
  /** 被本次爆炸炸毁的目标 id 列表 */
  destroyedIds: Array<string | number>;
}

function nonNeg(v: number): number {
  return Math.max(0, Number.isFinite(v) ? v : 0);
}

/** 取组装后车体面积系数 S（与 bridge/底盘预设口径一致） */
function effectiveAreaScale(assembled: AssembledUnit): number {
  if (assembled.blueprint.areaScale !== undefined) return nonNeg(assembled.blueprint.areaScale);
  const p = assembled.blueprint.profile;
  return p === 'armored-car' ? 0.8 : p === 'medium-tank' ? 1.2 : p === 'heavy-tank' ? 1.5 : 1.0;
}

/**
 * 从组装后完整单位汇总生存与殉爆参数：
 * - 血条上限只看底盘规模 S；
 * - 核心能量只看核心规格 x；
 * - 爆炸范围与伤害叠加“车上所有已装武器的单发伤害合计”（即当前配置的炮台伤害）。
 */
export function computeUnitSurvival(
  assembled: AssembledUnit,
  referenceTargetDefense = 90,
): UnitSurvivalStats {
  const coreSpec = assembled.blueprint.coreSpec;
  const maxHp = hullMaxHp(effectiveAreaScale(assembled));
  let turretDamageSum = 0;
  let penWeightedSum = 0;

  for (const slot of assembled.slots) {
    if (!slot.installed || !slot.firepower) continue;
    const w = slot.firepower.weapon;
    // 炮台伤害基数：采用该武器单发伤害；多武器叠加体现弹药总量殉爆
    turretDamageSum += nonNeg(w.damage);
    penWeightedSum += nonNeg(w.penetration) * nonNeg(w.damage);
  }

  const tPenWeighted = turretDamageSum > 0 ? penWeightedSum / turretDamageSum : 0;
  const probe = evaluateCoreBlast({
    coreSpec,
    turretDamage: turretDamageSum,
    turretPenetration: tPenWeighted,
    targetDefense: referenceTargetDefense,
    distance: 0,
  });

  return {
    maxHullHp: maxHp,
    hullDefense: assembled.summary.frontDefense,
    coreEnergy: coreEnergy(coreSpec),
    turretDamageSum,
    turretPenetrationWeighted: tPenWeighted,
    coreOnlyBlastRadius: coreOnlyBlastRadius(coreSpec),
    blastRadius: probe.radius,
    turretBonusRadius: probe.turretBonusRadius,
    centerRawDamage: probe.centerRawDamage,
    blastPenetration: probe.blastPenetration,
    referenceCenterDamage: probe.damage,
    referenceTargetDefense,
  };
}

export function createHullLifeState(maxHp: number): HullLifeState {
  const hp = nonNeg(maxHp);
  return { hp, maxHp: hp, coreDestroyed: hp <= 0 };
}

/** 组装参数修改后同步血条上限：按比例保留当前剩余血量，已损毁状态保持到修理/重生 */
export function syncHullMaxHp(state: HullLifeState, nextMaxHp: number, preserveRatio = true): void {
  const next = nonNeg(nextMaxHp);
  if (state.coreDestroyed || state.hp <= 0) {
    state.maxHp = next;
    state.hp = 0;
    state.coreDestroyed = state.coreDestroyed || next <= 0;
    return;
  }
  const ratio = state.maxHp > 0 ? clampRatio(state.hp / state.maxHp) : 1;
  state.maxHp = next;
  state.hp = preserveRatio ? next * ratio : Math.min(next, state.hp);
}

function clampRatio(r: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(r) ? r : 1));
}

/**
 * 对血条施加“已经结算过穿透”的实际伤害：
 * 血量首次归零时把 coreDestroyed 置为 true 并返回 coreDestroyedNow = true；
 * 已经损毁的单位再次受击不会重复触发爆炸。
 */
export function applyDamageToHull(state: HullLifeState, actualDamage: number): HullDamageOutcome {
  const hpBefore = nonNeg(state.hp);
  if (state.coreDestroyed || hpBefore <= 0) {
    state.hp = 0;
    state.coreDestroyed = true;
    return { hpBefore: 0, hpAfter: 0, damageTaken: 0, coreDestroyedNow: false };
  }
  const requested = nonNeg(actualDamage);
  const hpAfter = Math.max(0, hpBefore - requested);
  const damageTaken = hpBefore - hpAfter;
  state.hp = hpAfter;
  const coreDestroyedNow = hpAfter <= 0;
  if (coreDestroyedNow) state.coreDestroyed = true;
  return { hpBefore, hpAfter, damageTaken, coreDestroyedNow };
}

/**
 * 用一把武器（纯数值武器规格）射击玩家/单位底盘：
 * 先按车体防御值 hullDefense 与直线命中距离 distance 做穿透与距离衰减结算（evaluateHit），
 * 再从底盘独立血条扣除实际伤害；血量打空即触发核心摧毁标记。
 */
export function applyWeaponHitToHull(
  state: HullLifeState,
  weapon: WeaponSpec,
  hullDefense: number,
  distance = 0,
  damageMultiplier = 1,
): WeaponHullHitOutcome {
  const hit = evaluateHit(weapon, nonNeg(hullDefense), { distance: nonNeg(distance) });
  const multiplier = Number.isFinite(damageMultiplier) ? Math.max(0, damageMultiplier) : 1;
  const finalDamage = hit.damage * multiplier;
  const outcome = applyDamageToHull(state, finalDamage);
  return { ...outcome, hit: { ...hit, damage: finalDamage } };
}

/** 修理底盘：回满血条并恢复核心完好状态 */
export function repairHull(state: HullLifeState, maxHp?: number): void {
  const next = maxHp !== undefined ? nonNeg(maxHp) : state.maxHp;
  state.maxHp = next;
  state.hp = next;
  state.coreDestroyed = next <= 0;
}

/**
 * 核心爆炸对一组目标的范围伤害结算（纯函数：不修改传入的 targets 对象，返回各目标结算后的 hpAfter）。
 * 范围由核心能量与车上炮台伤害决定（evaluateCoreBlast）；每个目标按各自到爆心的直线距离衰减，
 * 并按各自目标防御值结算破甲伤害效率。
 */
export function resolveCoreExplosion(
  assembled: AssembledUnit,
  center: { x: number; y: number },
  targets: readonly BlastTargetInput[],
): CoreExplosionOutcome {
  const surv = computeUnitSurvival(assembled, 0);
  const coreSpec = assembled.blueprint.coreSpec;
  const results: BlastTargetResult[] = [];
  const destroyedIds: Array<string | number> = [];

  for (const t of targets) {
    const distance = Math.hypot(t.x - center.x, t.y - center.y);
    const blast = evaluateCoreBlast({
      coreSpec,
      turretDamage: surv.turretDamageSum,
      turretPenetration: surv.turretPenetrationWeighted,
      targetDefense: t.defense,
      distance,
      ...(t.occluded !== undefined ? { occluded: t.occluded } : {}),
    });
    const hpBefore = nonNeg(t.hp);
    // 仅对原本存活的目标结算摧毁标记；范围外或未破甲（damage=0）不扣血
    const hpAfter = hpBefore > 0 ? Math.max(0, hpBefore - blast.damage) : hpBefore;
    const destroyed = hpBefore > 0 && hpAfter <= 0;
    if (destroyed) destroyedIds.push(t.id);

    results.push({
      id: t.id,
      distance,
      inRange: blast.withinRange,
      damage: blast.damage,
      distanceFactor: blast.distanceFactor,
      defenseMultiplier: blast.defenseMultiplier,
      hpBefore,
      hpAfter,
      destroyed,
    });
  }

  return {
    center: { x: center.x, y: center.y },
    radius: coreBlastRadius(coreSpec, surv.turretDamageSum),
    coreOnlyRadius: coreOnlyBlastRadius(coreSpec),
    turretBonusRadius: surv.turretBonusRadius,
    centerRawDamage: surv.centerRawDamage,
    blastPenetration: surv.blastPenetration,
    coreEnergy: surv.coreEnergy,
    results,
    destroyedIds,
  };
}

/** 供面板展示：某武器对当前血条的每发伤害与击毁所需发数（纯预览，不修改血条） */
export function previewWeaponShotsToKillHull(
  maxHullHp: number,
  weapon: WeaponSpec,
  hullDefense: number,
  distance = 0,
): { damagePerShot: number; shots: number; sustainableDps: number } {
  const dmg = evaluateHit(weapon, hullDefense, { distance }).damage;
  const hp = nonNeg(maxHullHp);
  const shots = hp <= 0 ? 0 : dmg <= 0 ? Number.POSITIVE_INFINITY : Math.ceil(hp / dmg);
  return {
    damagePerShot: dmg,
    shots,
    sustainableDps: dmg * weaponSustainedShotsPerSecond(weapon),
  };
}
