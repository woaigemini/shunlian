/**
 * 平衡性测试用的单位原型目录（全部通过游戏真实 assembleUnit / computeUnitSurvival 计算指标）
 *
 * 分组：
 * - stock    四类底盘默认出厂组装（玩家一进游戏能看到的默认配置）
 * - starter  机库初始示例单位（createStarterBlueprints）
 * - meta     遵守座圈质量上限的合法强度构筑（默认裸自重 / 默认装甲）
 * - exploit  利用自由数值滑条 / 违规超位 / 超重挂载可实际带入战斗的构筑
 */

import {
  assembleUnit,
  computeUnitSurvival,
  createDefaultUnitBlueprint,
  createSlotAssembly,
  createStarterBlueprints,
  type UnitBlueprint,
} from '../../src/unit';
import type { ChassisProfileId } from '../../src/chassis/mobility';
import type { WeaponKind } from '../../src/weapons/types';

export type ArchetypeGroup = 'stock' | 'starter' | 'meta' | 'exploit';

export interface UnitArchetype {
  id: string;
  name: string;
  group: ArchetypeGroup;
  blueprint: UnitBlueprint;
  notes: string;
}

function makeBlueprint(
  id: string,
  name: string,
  profile: ChassisProfileId,
  slots: Array<{ weapon: WeaponKind | null; extraMass?: number }>,
  tweak?: (bp: UnitBlueprint) => void,
): UnitBlueprint {
  const bp = createDefaultUnitBlueprint(profile, name);
  bp.id = id;
  bp.name = name;
  bp.slots = slots.map((s) =>
    createSlotAssembly(s.weapon, s.extraMass !== undefined ? { extraMass: s.extraMass } : {}),
  );
  if (tweak) tweak(bp);
  return bp;
}

export const ARCHETYPES: readonly UnitArchetype[] = [
  /* ── 出厂默认 ── */
  {
    id: 'stock-car',
    name: '装甲车（默认·机枪）',
    group: 'stock',
    blueprint: makeBlueprint('stock-car', '装甲车（默认·机枪）', 'armored-car', [{ weapon: 'machine-gun' }]),
    notes: '5.4t 裸重 / 40mm 装甲 / 单炮位机枪',
  },
  {
    id: 'stock-light',
    name: '轻坦（默认·轻炮）',
    group: 'stock',
    blueprint: makeBlueprint('stock-light', '轻坦（默认·轻炮）', 'light-tank', [{ weapon: 'light-cannon' }]),
    notes: '7.5t 裸重 / 60mm 装甲 / 单炮位轻炮',
  },
  {
    id: 'stock-medium',
    name: '中坦（默认·标准炮+机枪）',
    group: 'stock',
    blueprint: makeBlueprint('stock-medium', '中坦（默认·标准炮+机枪）', 'medium-tank', [
      { weapon: 'standard-cannon' },
      { weapon: 'machine-gun' },
    ]),
    notes: '10.5t 裸重 / 80mm 装甲 / 标准炮+机枪',
  },
  {
    id: 'stock-heavy',
    name: '重坦（默认·重炮+轻炮）',
    group: 'stock',
    blueprint: makeBlueprint('stock-heavy', '重坦（默认·重炮+轻炮）', 'heavy-tank', [
      { weapon: 'heavy-cannon' },
      { weapon: 'light-cannon' },
    ]),
    notes: '14t 裸重 / 110mm 装甲 / 重炮+轻炮',
  },

  /* ── 机库初始示例（starter）── */
  ...createStarterBlueprints().map((bp, i): UnitArchetype => {
    const ids = ['starter-scout', 'starter-hunter', 'starter-bastion'];
    const names = ['轻装游骑兵（装甲车·机枪）', '小车重炮（轻坦·标准炮）', '双塔堡垒（中坦·重炮+机枪）'];
    return {
      id: ids[i] ?? `starter-${i}`,
      name: names[i] ?? bp.name,
      group: 'starter',
      blueprint: { ...bp, id: ids[i] ?? bp.id, name: names[i] ?? bp.name },
      notes: 'createStarterBlueprints 初始示例单位',
    };
  }),

  /* ── 合法强度构筑（不违规、不改默认裸重/装甲）── */
  {
    id: 'meta-car-std',
    name: '装甲车·标准炮（合法）',
    group: 'meta',
    blueprint: makeBlueprint('meta-car-std', '装甲车·标准炮', 'armored-car', [{ weapon: 'standard-cannon' }]),
    notes: '标准炮塔 3.2t ≤ 装甲车 3.5t 上限，合法；轻车扛重炮',
  },
  {
    id: 'meta-light-hc',
    name: '轻坦·重炮（合法）',
    group: 'meta',
    blueprint: makeBlueprint('meta-light-hc', '轻坦·重炮', 'light-tank', [{ weapon: 'heavy-cannon' }]),
    notes: '重炮塔 6.5t ≤ 轻坦 7t 上限，合法；轻车重炮',
  },
  {
    id: 'meta-med-std-lc',
    name: '中坦·标准炮+轻炮（合法）',
    group: 'meta',
    blueprint: makeBlueprint('meta-med-std-lc', '中坦·标准炮+轻炮', 'medium-tank', [
      { weapon: 'standard-cannon' },
      { weapon: 'light-cannon' },
    ]),
    notes: '主 3.2t ≤ 9t、副轻炮 1.9t ≤ 4.5t，合法；副炮位可自由选择武器',
  },
  {
    id: 'meta-heavy-std-lc',
    name: '重坦·标准炮+轻炮（合法）',
    group: 'meta',
    blueprint: makeBlueprint('meta-heavy-std-lc', '重坦·标准炮+轻炮', 'heavy-tank', [
      { weapon: 'standard-cannon' },
      { weapon: 'light-cannon' },
    ]),
    notes: '主 3.2t ≤ 16t、副轻炮 1.9t ≤ 8t，合法；副炮位可自由选择武器',
  },
  {
    id: 'meta-med-std-std',
    name: '中坦·双标准炮（合法）',
    group: 'meta',
    blueprint: makeBlueprint('meta-med-std-std', '中坦·双标准炮', 'medium-tank', [
      { weapon: 'standard-cannon' },
      { weapon: 'standard-cannon' },
    ]),
    notes: '副炮位自由安装标准炮，合法；副武器射速/散布削弱与主武器协同惩罚由 assembleUnit 计入',
  },
  {
    id: 'meta-med-hc-std',
    name: '中坦·重炮+标准炮（合法）',
    group: 'meta',
    blueprint: makeBlueprint('meta-med-hc-std', '中坦·重炮+标准炮', 'medium-tank', [
      { weapon: 'heavy-cannon' },
      { weapon: 'standard-cannon' },
    ]),
    notes: '副炮位自由安装标准炮，合法；副武器效率与主武器协同惩罚由 assembleUnit 计入',
  },
  {
    id: 'meta-heavy-std-std',
    name: '重坦·双标准炮（合法）',
    group: 'meta',
    blueprint: makeBlueprint('meta-heavy-std-std', '重坦·双标准炮', 'heavy-tank', [
      { weapon: 'standard-cannon' },
      { weapon: 'standard-cannon' },
    ]),
    notes: '副炮位自由安装标准炮，合法；副武器效率与主武器协同惩罚由 assembleUnit 计入',
  },
  {
    id: 'meta-heavy-hc-hc',
    name: '重坦·双重重炮（合法）',
    group: 'meta',
    blueprint: makeBlueprint('meta-heavy-hc-hc', '重坦·双重重炮', 'heavy-tank', [
      { weapon: 'heavy-cannon' },
      { weapon: 'heavy-cannon' },
    ]),
    notes: '副炮位自由安装重炮（6.5t ≤ 8t），合法；副武器效率与主武器协同惩罚由 assembleUnit 计入',
  },
  {
    id: 'meta-heavy-hc-std',
    name: '重坦·重炮+标准炮（合法）',
    group: 'meta',
    blueprint: makeBlueprint('meta-heavy-hc-std', '重坦·重炮+标准炮', 'heavy-tank', [
      { weapon: 'heavy-cannon' },
      { weapon: 'standard-cannon' },
    ]),
    notes: '副炮位自由安装标准炮，合法；副武器效率与主武器协同惩罚由 assembleUnit 计入',
  },

  /* ── 漏洞 / 违规构筑（新对战规则：compatible=false，入口 createTankRuntime 直接拒绝入场；静态数值仅作对照）── */
  {
    id: 'exploit-slope-med',
    name: '中坦·60°倾角（免费防御翻倍·已禁止入场）',
    group: 'exploit',
    blueprint: makeBlueprint('exploit-slope-med', '中坦·60°倾角', 'medium-tank', [
      { weapon: 'standard-cannon' },
      { weapon: 'machine-gun' },
    ], (bp) => {
      bp.armorSlopeDeg = 60;
    }),
    notes: '倾角 60° > 对战上限 25°（ARMOR_LIMIT_EXCEEDED），已禁止入场；静态对照：DEF 144 → 288',
  },
  {
    id: 'exploit-slope-heavy200',
    name: '重坦·200mm+60°倾角（近乎无敌·已禁止入场）',
    group: 'exploit',
    blueprint: makeBlueprint('exploit-slope-heavy200', '重坦·200mm+60°倾角', 'heavy-tank', [
      { weapon: 'heavy-cannon' },
      { weapon: 'light-cannon' },
    ], (bp) => {
      bp.armorThickness = 200;
      bp.armorSlopeDeg = 60;
    }),
    notes: '200mm > 重坦上限 160mm 且倾角 60° > 25°，已禁止入场；静态对照：DEF 720，重炮仅约 50 伤害/发',
  },
  {
    id: 'exploit-lightweight-med',
    name: '中坦·裸重拉满 1t（已禁止入场）',
    group: 'exploit',
    blueprint: makeBlueprint('exploit-lightweight-med', '中坦·裸重 1t', 'medium-tank', [
      { weapon: 'standard-cannon' },
      { weapon: 'standard-cannon' },
    ], (bp) => {
      bp.baseWeight = 1;
    }),
    notes: '裸重偏离底盘预设（BASE_WEIGHT_OFF_PRESET），已禁止入场；双标准炮本身合法，静态对照：整车 26.4t → 16.9t',
  },
  {
    id: 'exploit-fastfire-med',
    name: '中坦·射速/换弹/弹匣拉满（已禁止入场）',
    group: 'exploit',
    blueprint: makeBlueprint('exploit-fastfire-med', '中坦·极限射速', 'medium-tank', [
      { weapon: 'standard-cannon' },
      { weapon: 'standard-cannon' },
    ], (bp) => {
      bp.slots = bp.slots.map((s) => ({
        ...s,
        fireInterval: 0.1,
        reloadTime: 0.1,
        magazineSize: 999,
      }));
    }),
    notes: '火力控制覆盖（FIRE_CONTROL_OVERRIDE），已禁止入场；双标准炮本身合法，静态对照：理论 4800 DPS',
  },
  {
    id: 'exploit-overweight-car',
    name: '装甲车·超重挂重炮（已禁止入场）',
    group: 'exploit',
    blueprint: makeBlueprint('exploit-overweight-car', '装甲车·超重重炮', 'armored-car', [
      { weapon: 'heavy-cannon' },
    ]),
    notes: '6.5t > 装甲车 3.5t 上限，compatible=false；新规则入口 createTankRuntime 直接拒绝入场',
  },
  {
    id: 'exploit-overflow-car',
    name: '装甲车·超位双重重炮（已禁止入场）',
    group: 'exploit',
    blueprint: makeBlueprint('exploit-overflow-car', '装甲车·超位双重重炮', 'armored-car', [
      { weapon: 'heavy-cannon' },
      { weapon: 'heavy-cannon' },
    ]),
    notes: 'slots 超出原生炮位，compatible=false；新规则入口直接拒绝入场',
  },
  {
    id: 'exploit-god-heavy',
    name: '重坦·全能拉满（1t/200mm/60°/极限射速·已禁止入场）',
    group: 'exploit',
    blueprint: makeBlueprint('exploit-god-heavy', '重坦·全能拉满', 'heavy-tank', [
      { weapon: 'heavy-cannon' },
      { weapon: 'heavy-cannon' },
    ], (bp) => {
      bp.baseWeight = 1;
      bp.armorThickness = 200;
      bp.armorSlopeDeg = 60;
      bp.turretSpeedScale = 3;
      bp.slots = bp.slots.map((s) => ({
        ...s,
        fireInterval: 0.1,
        reloadTime: 0.1,
        magazineSize: 999,
        traverseFactor: 3,
        spreadDeg: 0,
      }));
    }),
    notes: '所有自由滑条同时拉满，compatible=false；新规则入口直接拒绝入场',
  },
];

export function archetypeById(id: string): UnitArchetype {
  const found = ARCHETYPES.find((a) => a.id === id);
  if (!found) throw new Error(`未知单位原型：${id}`);
  return found;
}

/** 单位静态指标（全部来自游戏真实模块） */
export interface UnitMetrics {
  id: string;
  name: string;
  group: ArchetypeGroup;
  profile: ChassisProfileId;
  compatible: boolean;
  issueCodes: string[];
  maxHp: number;
  frontDefense: number;
  hullDefense: number;
  armorThickness: number;
  armorSlopeDeg: number;
  totalWeight: number;
  hullWeight: number;
  armorWeight: number;
  turretMass: number;
  coreSpec: number;
  corePower: number;
  powerToWeight: number;
  maxSpeed: number;
  launchAcceleration: number;
  maxTurnSpeedDeg: number;
  maxTurnAcceleration: number;
  platformTurnSpeedDeg: number;
  platformTurnAcceleration: number;
  platformInertia: number;
  coreEnergy: number;
  blastRadius: number;
  blastCenterDamage: number;
  blastPenetration: number;
  weapons: Array<{
    id: WeaponKind;
    name: string;
    damage: number;
    penetration: number;
    fireInterval: number;
    magazineSize: number;
    reloadTime: number;
    spreadDeg: number;
    muzzleVelocity: number;
    effectiveRange: number;
    sustainedDps: number;
    alpha: number;
  }>;
  totalAlpha: number;
  idealDps: number;
  detector: string | null;
}

export function computeMetrics(arch: UnitArchetype): UnitMetrics {
  const bp = arch.blueprint;
  const assembled = assembleUnit(bp);
  const surv = computeUnitSurvival(assembled);
  const s = assembled.summary;
  const weapons = assembled.slots
    .filter((slot) => slot.installed && slot.firepower)
    .map((slot) => {
      const fp = slot.firepower!;
      const w = fp.weapon;
      return {
        id: w.id,
        name: w.name,
        damage: w.damage,
        penetration: w.penetration,
        fireInterval: w.fireInterval,
        magazineSize: w.magazineSize,
        reloadTime: w.reloadTime,
        spreadDeg: w.spreadDeg,
        muzzleVelocity: w.muzzleVelocity,
        effectiveRange: w.effectiveRange,
        sustainedDps: fp.sustainedDps,
        alpha: fp.damagePerShot,
      };
    });
  return {
    id: arch.id,
    name: arch.name,
    group: arch.group,
    profile: bp.profile,
    compatible: assembled.compatible,
    issueCodes: assembled.issues.map((i) => `${i.level}:${i.code}`),
    maxHp: surv.maxHullHp,
    frontDefense: s.frontDefense,
    hullDefense: surv.hullDefense,
    armorThickness: bp.armorThickness,
    armorSlopeDeg: bp.armorSlopeDeg,
    totalWeight: s.totalCombatWeight,
    hullWeight: s.hullWeight,
    armorWeight: s.armorWeight,
    turretMass: s.totalTurretMass,
    coreSpec: bp.coreSpec,
    corePower: s.corePower,
    powerToWeight: s.powerToWeight,
    maxSpeed: s.maxSpeed,
    launchAcceleration: s.launchAcceleration,
    maxTurnSpeedDeg: s.maxTurnSpeedDeg,
    maxTurnAcceleration: s.maxTurnAcceleration,
    platformTurnSpeedDeg: assembled.platform.maxTurnSpeedDeg,
    platformTurnAcceleration: assembled.platform.maxTurnAcceleration,
    platformInertia: assembled.platform.inertia,
    coreEnergy: surv.coreEnergy,
    blastRadius: surv.blastRadius,
    blastCenterDamage: surv.centerRawDamage,
    blastPenetration: surv.blastPenetration,
    weapons,
    totalAlpha: weapons.reduce((sum, w) => sum + w.alpha, 0),
    idealDps: weapons.reduce((sum, w) => sum + w.sustainedDps, 0),
    detector: bp.detector ? bp.detector.kind : null,
  };
}
