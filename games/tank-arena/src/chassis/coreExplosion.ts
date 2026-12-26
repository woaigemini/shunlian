/**
 * 底盘独立耐久（血条上限）与核心被摧毁殉爆公式
 *
 * 【模块边界】
 * - 属于底盘模块（src/chassis/），本文件零外部 import；
 * - 底盘最大生命、核心能量都只由底盘自身参数（车体面积系数 S、核心规格 x）决定；
 * - 炮台伤害仅以纯数值参数（turretDamage：车上炮塔单发伤害合计；turretPenetration：炮塔综合穿深）
 *   由上层（src/unit/ 组装层）折算后传入，本文件不认识任何炮塔或武器对象。
 *
 * 【设计要点】
 * 1. 血条独立：HP_max 只取决于车体规模（面积系数 S），与装甲厚度无关。
 *    装甲厚度决定“抗穿防御值 DEF”（影响敌方炮弹打进来后的穿透与伤害倍率），
 *    而 HP 代表车体结构与内部系统的耐久上限：薄甲厚甲各有自己的血条。
 *
 * 2. 核心能量 E(x)：核心储存的能量随核心规格 x（体积规模）单调增长：
 *      E(x) = E_base + E_gain · x^q   （默认 20 + 80x，单位 EU）
 *    四峰位置只是动力输出甜区，不改变核心储能总量；核心越大储能量越高。
 *
 * 3. 爆炸范围（单位：格）——核心能量为主，同时考虑炮台伤害（弹药殉爆）：
 *      R_core(E) = R_0 + k_R · E                         （核心能量基础范围）
 *      R_total   = R_core(E) + k_Rt · turretDamage       （殉爆冲击使范围略微外扩）
 *    默认参数下核心能量贡献占半径的 75%~95%，装更大更重的炮殉爆范围会略增但不喧宾夺主。
 *
 * 4. 爆炸伤害（随距离与目标防御结算）：
 *      爆心基础伤害 D_center = D_0 + k_D · E + k_ammo · turretDamage
 *      爆炸等效穿深 P_blast  = P_0 + k_P · E + k_Pt · turretPenetration
 *      距离衰减系数 k_dist(d) = 1 - (1 - f_edge) · (d / R)^p   （仅当 0 ≤ d ≤ R）
 *      破甲伤害效率 η_def   = clamp((P_blast / targetDefense - b) / (1 - b), 0, 1)，b = 0.4
 *      最终伤害 = D_center · k_dist(d) · η_def
 *      超出爆炸半径 d > R（或 occluded = true 表示冲击波被墙体完全隔开）时伤害为 0。
 */

export const CORE_ENERGY_PARAMS = {
  energyBase: 20,
  energyGain: 80,
  energyExponent: 1,
} as const;

export const HULL_HP_PARAMS = {
  /** 参考最大生命值（在参考面积系数 S=1 时） */
  referenceHp: 1000,
  referenceAreaScale: 1,
  areaExponent: 1,
} as const;

export const CORE_BLAST_PARAMS = {
  /** 纯核心能量半径：半径基准 R_0（格）与单位能量半径系数 k_R（格/EU） */
  radiusBase: 0.8,
  radiusPerEnergy: 0.032,
  /** 炮台殉爆对半径的额外加成系数（格/单位炮伤） */
  radiusPerTurretDamage: 0.0012,
  /** 核心自身爆心伤害基准 D_0 与单位能量伤害 k_D */
  centerBaseDamage: 100,
  centerDamagePerEnergy: 6,
  /** 炮塔弹药殉爆对爆心伤害的比例加成 k_ammo */
  turretDamageScale: 0.55,
  /** 爆炸破甲穿深：基准 P_0、单位能量穿深 k_P、炮塔穿深折算系数 k_Pt */
  penBase: 40,
  penPerEnergy: 2.4,
  penPerTurretPenetration: 0.35,
  /** 破甲门槛比例 b（与武器穿透结算口径一致：P/D < b 时不破甲） */
  blockRatio: 0.4,
  /** 爆炸边缘处保留的伤害比例与距离衰减指数 */
  edgeDamageFactor: 0.35,
  falloffExponent: 1.2,
} as const;

export interface CoreBlastNumericInput {
  /** 归一化核心规格 x ∈ [0, 1] */
  coreSpec: number;
  /** 车上所有已装炮塔/武器的单发伤害合计（纯数值），无武器传 0 */
  turretDamage: number;
  /** 炮塔综合穿深（纯数值，缺省 0） */
  turretPenetration?: number;
  /** 目标防御值 DEF（纯数值），缺省 0 表示无防护 */
  targetDefense?: number;
  /** 目标到爆心的直线距离（格），缺省 0（爆心处） */
  distance?: number;
  /** 目标与爆心之间是否被墙体完全隔开（true 则不受爆炸伤害） */
  occluded?: boolean;
}

export interface CoreBlastBreakdown {
  /** 核心能量 E，单位 EU */
  coreEnergy: number;
  /** 仅核心能量决定的爆炸半径（格） */
  coreOnlyRadius: number;
  /** 炮台殉爆带来的额外半径（格） */
  turretBonusRadius: number;
  /** 最终爆炸半径（格） */
  radius: number;
  /** 爆炸中心基础伤害（未乘距离与防御系数） */
  centerRawDamage: number;
  /** 爆炸破甲等效穿深 */
  blastPenetration: number;
  /** 本次查询目标的距离（格） */
  distance: number;
  /** 是否在爆炸范围内（且未被墙完全隔开） */
  withinRange: boolean;
  /** 距离衰减系数 ∈ [edgeDamageFactor, 1]（范围外为 0） */
  distanceFactor: number;
  /** 目标防御折算的伤害效率 ∈ [0, 1] */
  defenseMultiplier: number;
  /** 最终实际伤害 */
  damage: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function nonNeg(v: number): number {
  return Math.max(0, Number.isFinite(v) ? v : 0);
}

/** 核心能量公式 E(x)（EU）：随核心规格单调递增 */
export function coreEnergy(coreSpec: number): number {
  const x = clamp(nonNeg(coreSpec), 0, 1);
  return (
    CORE_ENERGY_PARAMS.energyBase +
    CORE_ENERGY_PARAMS.energyGain * Math.pow(x, CORE_ENERGY_PARAMS.energyExponent)
  );
}

/**
 * 底盘独立最大生命值 HP_max（HP）：
 * 只取决于车体规模面积系数 S（默认 S=1 时 1000 HP），与装甲厚度无关。
 * 参考梯度：装甲车 S=0.8 → 800，轻坦 S=1.0 → 1000，中坦 S=1.2 → 1200，重坦 S=1.5 → 1500。
 */
export function hullMaxHp(areaScale: number): number {
  const s = nonNeg(areaScale);
  const { referenceHp, referenceAreaScale, areaExponent } = HULL_HP_PARAMS;
  if (s <= 0) return 0;
  return referenceHp * Math.pow(s / referenceAreaScale, areaExponent);
}

/** 仅由核心能量决定的基础爆炸半径 R_core（格） */
export function coreOnlyBlastRadius(coreSpec: number): number {
  const { radiusBase, radiusPerEnergy } = CORE_BLAST_PARAMS;
  return radiusBase + radiusPerEnergy * coreEnergy(coreSpec);
}

/** 含炮台殉爆贡献的最终爆炸半径 R_total（格） */
export function coreBlastRadius(coreSpec: number, turretDamage: number): number {
  return coreOnlyBlastRadius(coreSpec) + CORE_BLAST_PARAMS.radiusPerTurretDamage * nonNeg(turretDamage);
}

/** 破甲伤害效率 η_def = clamp((P/D - b) / (1 - b), 0, 1)（纯数值实现，与穿透结算口径一致） */
export function blastDefenseMultiplier(effectivePenetration: number, targetDefense: number): number {
  const p = nonNeg(effectivePenetration);
  if (p <= 0) return 0;
  const d = nonNeg(targetDefense);
  if (d <= 0) return 1;
  const b = clamp(CORE_BLAST_PARAMS.blockRatio, 0, 0.99);
  return clamp((p / d - b) / (1 - b), 0, 1);
}

/** 爆炸距离衰减系数 k_dist（d > R 时返回 0） */
export function blastDistanceFactor(distance: number, radius: number): number {
  const r = nonNeg(radius);
  if (r <= 0) return 0;
  const d = nonNeg(distance);
  if (d > r) return 0;
  const { edgeDamageFactor, falloffExponent } = CORE_BLAST_PARAMS;
  return clamp(1 - (1 - edgeDamageFactor) * Math.pow(d / r, falloffExponent), 0, 1);
}

/**
 * 核心爆炸完整纯数值评估（范围、伤害、距离衰减、目标防御全部一次给出）。
 * 所有输入与输出均为纯数值，不依赖任何上层对象。
 */
export function evaluateCoreBlast(input: CoreBlastNumericInput): CoreBlastBreakdown {
  const energy = coreEnergy(input.coreSpec);
  const tDmg = nonNeg(input.turretDamage);
  const tPen = nonNeg(input.turretPenetration ?? 0);
  const {
    radiusPerTurretDamage,
    centerBaseDamage,
    centerDamagePerEnergy,
    turretDamageScale,
    penBase,
    penPerEnergy,
    penPerTurretPenetration,
  } = CORE_BLAST_PARAMS;

  const coreOnlyRadius = coreOnlyBlastRadius(input.coreSpec);
  const turretBonusRadius = radiusPerTurretDamage * tDmg;
  const radius = coreOnlyRadius + turretBonusRadius;

  const centerRawDamage =
    centerBaseDamage + centerDamagePerEnergy * energy + turretDamageScale * tDmg;
  const blastPenetration = penBase + penPerEnergy * energy + penPerTurretPenetration * tPen;

  const distance = nonNeg(input.distance ?? 0);
  const distanceFactor = input.occluded ? 0 : blastDistanceFactor(distance, radius);
  const withinRange = distanceFactor > 0;
  const defenseMultiplier = blastDefenseMultiplier(blastPenetration, input.targetDefense ?? 0);
  const damage = withinRange ? centerRawDamage * distanceFactor * defenseMultiplier : 0;

  return {
    coreEnergy: energy,
    coreOnlyRadius,
    turretBonusRadius,
    radius,
    centerRawDamage,
    blastPenetration,
    distance,
    withinRange,
    distanceFactor,
    defenseMultiplier,
    damage,
  };
}
