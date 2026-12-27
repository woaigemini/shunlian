/**
 * 玩家车库（每人 6 台坦克：3 轻/装甲 + 2 中坦 + 1 重坦）
 *
 * 规则（按用户确认）：
 * - 每名玩家一个 6 车车库，索引 0–2 为轻坦/装甲车（两者可混编），3–4 为中坦，5 为重坦；
 * - 一场战斗中每名玩家一次只上场 1 辆，阵亡后按车库顺序补上下一辆，直到 6 辆全部耗尽；
 * - 不同车库 = 不同坦克配置/构筑（战斗代码），用于实际跑 1v1 / 2v2 / 3v3 对战比较平衡性。
 */

import {
  createDefaultUnitBlueprint,
  createSlotAssembly,
  type UnitBlueprint,
} from '../../src/unit';
import type { ChassisProfileId } from '../../src/chassis/mobility';
import type { WeaponKind } from '../../src/weapons/types';
import { archetypeById } from './catalog';

export interface GarageDef {
  id: string;
  name: string;
  description: string;
  /** 是否使用自由滑条 / 违规构筑（仅用于展示失衡程度） */
  exploit?: boolean;
  /** 6 台坦克，按出场顺序：0–2 轻/装甲，3–4 中坦，5 重坦 */
  tanks: UnitBlueprint[];
}

function bp(
  id: string,
  name: string,
  profile: ChassisProfileId,
  weapons: WeaponKind[],
  tweak?: (b: UnitBlueprint) => void,
): UnitBlueprint {
  const b = createDefaultUnitBlueprint(profile, name);
  b.id = id;
  b.name = name;
  b.slots = weapons.map((w) => createSlotAssembly(w));
  if (tweak) tweak(b);
  return b;
}

function fromArchetype(archetypeId: string, id: string, name?: string): UnitBlueprint {
  const src = archetypeById(archetypeId).blueprint;
  const clone = JSON.parse(JSON.stringify(src)) as UnitBlueprint;
  clone.id = id;
  if (name) clone.name = name;
  return clone;
}

/* 额外构筑（未收录在静态目录里，供近战 / 混编车库使用） */
const lightLc = bp('g-light-lc', '轻坦·轻炮', 'light-tank', ['light-cannon']);
const carMg = bp('g-car-mg', '装甲车·机枪', 'armored-car', ['machine-gun']);
const medLcMg = bp('g-med-lc-mg', '中坦·轻炮+机枪', 'medium-tank', ['light-cannon', 'machine-gun']);
const medHcMg = bp('g-med-hc-mg', '中坦·重炮+机枪', 'medium-tank', ['heavy-cannon', 'machine-gun']);
const heavyHcLc = bp('g-heavy-hc-lc', '重坦·重炮+轻炮', 'heavy-tank', ['heavy-cannon', 'light-cannon']);
// 副炮位自由选择武器（仅受小座圈质量上限约束）；以下为常见「主炮 + 副炮」搭配示例
const medStdLc = bp('g-med-std-lc', '中坦·标准炮+轻炮', 'medium-tank', ['standard-cannon', 'light-cannon']);
const medHcLc = bp('g-med-hc-lc', '中坦·重炮+轻炮', 'medium-tank', ['heavy-cannon', 'light-cannon']);
const heavyStdLc = bp('g-heavy-std-lc', '重坦·标准炮+轻炮', 'heavy-tank', ['standard-cannon', 'light-cannon']);

/* 副炮自由规则变体（仅在 balance-lab 中作为测试构筑使用） */
const medStdStd = fromArchetype('meta-med-std-std', 'g-med-std-std');
const heavyStdStd = fromArchetype('meta-heavy-std-std', 'g-heavy-std-std');
const medHcStd = fromArchetype('meta-med-hc-std', 'g-med-hc-std');
const heavyHcStd = fromArchetype('meta-heavy-hc-std', 'g-heavy-hc-std');

const exploitCarSlope = bp('g-x-car-slope', '装甲车·60°倾角标准炮', 'armored-car', ['standard-cannon'], (b) => {
  b.baseWeight = 1;
  b.armorSlopeDeg = 60;
});
const exploitLightSlope = bp('g-x-light-slope', '轻坦·60°倾角重炮', 'light-tank', ['heavy-cannon'], (b) => {
  b.baseWeight = 1;
  b.armorSlopeDeg = 60;
});
const exploitOverflowCar = fromArchetype('exploit-overflow-car', 'g-x-overflow-car', '装甲车·超位双重重炮');
const exploitMedSlopeStd = bp('g-x-med-slope-std', '中坦·1t/60°倾角双标准炮', 'medium-tank', ['standard-cannon', 'standard-cannon'], (b) => {
  b.baseWeight = 1;
  b.armorSlopeDeg = 60;
});
const exploitFastfireMed = fromArchetype('exploit-fastfire-med', 'g-x-fastfire-med', '中坦·极限射速双标准炮');
const exploitGodHeavy = fromArchetype('exploit-god-heavy', 'g-x-god-heavy', '重坦·全能拉满');

export const GARAGES: readonly GarageDef[] = [
  {
    id: 'garage-default',
    name: '出厂默认车库',
    description: '轻坦轻炮×2 + 装甲车机枪 + 中坦标准炮/机枪×2 + 重坦重炮/轻炮。',
    tanks: ['stock-light', 'stock-car', 'stock-light', 'stock-medium', 'stock-medium', 'stock-heavy'].map((a, i) =>
      fromArchetype(a, `g-default-${i}`),
    ),
  },
  {
    id: 'garage-long-range',
    name: '远程标准炮车库',
    description: '3 轻/装甲全部换装标准炮（合法最重挂载），2 中坦标准炮+轻炮，重坦标准炮+轻炮；主打远距精准与拆塔。',
    tanks: [
      fromArchetype('meta-car-std', 'g-lr-0', '装甲车·标准炮'),
      fromArchetype('starter-hunter', 'g-lr-1', '轻坦·标准炮'),
      fromArchetype('meta-car-std', 'g-lr-2', '装甲车·标准炮'),
      { ...(JSON.parse(JSON.stringify(medStdLc)) as UnitBlueprint), id: 'g-lr-3' },
      { ...(JSON.parse(JSON.stringify(medStdLc)) as UnitBlueprint), id: 'g-lr-4' },
      { ...(JSON.parse(JSON.stringify(heavyStdLc)) as UnitBlueprint), id: 'g-lr-5' },
    ],
  },
  {
    id: 'garage-assault',
    name: '重炮突击车库',
    description: '轻坦重炮×2 + 装甲车标准炮，中坦重炮+轻炮×2，重坦重炮+轻炮；主打单发爆发与近中距攻坚。',
    tanks: [
      fromArchetype('meta-light-hc', 'g-as-0', '轻坦·重炮'),
      fromArchetype('meta-light-hc', 'g-as-1', '轻坦·重炮'),
      fromArchetype('meta-car-std', 'g-as-2', '装甲车·标准炮'),
      { ...(JSON.parse(JSON.stringify(medHcLc)) as UnitBlueprint), id: 'g-as-3' },
      { ...(JSON.parse(JSON.stringify(medHcLc)) as UnitBlueprint), id: 'g-as-4' },
      { ...(JSON.parse(JSON.stringify(heavyHcLc)) as UnitBlueprint), id: 'g-as-5' },
    ],
  },
  {
    id: 'garage-brawler',
    name: '近战速射车库',
    description: '轻坦轻炮×2 + 装甲车机枪，中坦轻炮+机枪 + 重炮机枪，重坦重炮轻炮；主打贴脸压制与薄甲收割（9.5 P2-1：将 1 辆双机枪中坦换成轻炮+机枪中坦，避免全队对重甲无解）。',
    tanks: [
      fromArchetype('stock-light', 'g-br-0', '轻坦·轻炮'),
      fromArchetype('stock-car', 'g-br-1', '装甲车·机枪'),
      fromArchetype('stock-light', 'g-br-2', '轻坦·轻炮'),
      { ...JSON.parse(JSON.stringify(medLcMg)) as UnitBlueprint, id: 'g-br-3' },
      { ...JSON.parse(JSON.stringify(medHcMg)) as UnitBlueprint, id: 'g-br-4' },
      { ...JSON.parse(JSON.stringify(heavyHcLc)) as UnitBlueprint, id: 'g-br-5' },
    ],
  },
  {
    id: 'garage-mixed',
    name: '混编均衡车库',
    description: '装甲车标准炮 + 轻坦轻炮 + 轻坦重炮，中坦重炮+轻炮 + 默认中坦，重坦标准炮+轻炮；远近搭配。',
    tanks: [
      fromArchetype('meta-car-std', 'g-mx-0', '装甲车·标准炮'),
      fromArchetype('stock-light', 'g-mx-1', '轻坦·轻炮'),
      fromArchetype('meta-light-hc', 'g-mx-2', '轻坦·重炮'),
      { ...(JSON.parse(JSON.stringify(medHcLc)) as UnitBlueprint), id: 'g-mx-3' },
      fromArchetype('stock-medium', 'g-mx-4', '中坦·标准炮+机枪'),
      { ...(JSON.parse(JSON.stringify(heavyStdLc)) as UnitBlueprint), id: 'g-mx-5' },
    ],
  },
  {
    id: 'garage-heavy-first',
    name: '重坦先发车库（出厂配置换序）',
    description: '与出厂默认车库相同的 6 辆车，但重坦第一个出场、轻/装甲最后补位，用于测试出场顺序。',
    tanks: [
      fromArchetype('stock-heavy', 'g-hf-0', '重坦·重炮+轻炮'),
      fromArchetype('stock-medium', 'g-hf-1', '中坦·标准炮+机枪'),
      fromArchetype('stock-medium', 'g-hf-2', '中坦·标准炮+机枪'),
      fromArchetype('stock-light', 'g-hf-3', '轻坦·轻炮'),
      fromArchetype('stock-car', 'g-hf-4', '装甲车·机枪'),
      fromArchetype('stock-light', 'g-hf-5', '轻坦·轻炮'),
    ],
  },
  {
    id: 'garage-variant-std-std',
    name: '双标准炮变体车库',
    description: '副炮自由规则变体：能装标准炮的炮位尽量装标准炮——装甲车/轻坦标准炮，中坦双标准炮，重坦双标准炮；验证「副武器降效 + 主武器协同惩罚」能否压住双重火力构筑。',
    tanks: [
      fromArchetype('meta-car-std', 'g-vss-0', '装甲车·标准炮'),
      fromArchetype('starter-hunter', 'g-vss-1', '轻坦·标准炮'),
      fromArchetype('meta-car-std', 'g-vss-2', '装甲车·标准炮'),
      { ...(JSON.parse(JSON.stringify(medStdStd)) as UnitBlueprint), id: 'g-vss-3' },
      { ...(JSON.parse(JSON.stringify(medStdStd)) as UnitBlueprint), id: 'g-vss-4' },
      { ...(JSON.parse(JSON.stringify(heavyStdStd)) as UnitBlueprint), id: 'g-vss-5' },
    ],
  },
  {
    id: 'garage-variant-hc-std',
    name: '重炮标准混搭变体车库',
    description: '副炮自由规则变体：重炮主 + 标准炮副——轻坦重炮×2 + 装甲车标准炮，中坦重炮+标准炮×2，重坦重炮+标准炮；验证重炮副武器额外降速后「重锤 + 补射」的实战强度。',
    tanks: [
      fromArchetype('meta-light-hc', 'g-vhs-0', '轻坦·重炮'),
      fromArchetype('meta-light-hc', 'g-vhs-1', '轻坦·重炮'),
      fromArchetype('meta-car-std', 'g-vhs-2', '装甲车·标准炮'),
      { ...(JSON.parse(JSON.stringify(medHcStd)) as UnitBlueprint), id: 'g-vhs-3' },
      { ...(JSON.parse(JSON.stringify(medHcStd)) as UnitBlueprint), id: 'g-vhs-4' },
      { ...(JSON.parse(JSON.stringify(heavyHcStd)) as UnitBlueprint), id: 'g-vhs-5' },
    ],
  },
  {
    id: 'garage-exploit',
    name: '极限拉满车库（自由滑条/违规，已禁止入场）',
    description: '利用调试台自由滑条与违规挂载：裸重 1t、60° 免费倾角、0.1s 极限射速、超位双重重炮等；按新对战规则这些蓝图均不合规，对战入口硬校验会直接拒绝入场。',
    exploit: true,
    tanks: [
      exploitCarSlope,
      exploitLightSlope,
      exploitOverflowCar,
      exploitMedSlopeStd,
      exploitFastfireMed,
      exploitGodHeavy,
    ].map((b, i) => ({ ...JSON.parse(JSON.stringify(b)) as UnitBlueprint, id: `g-x-${i}` })),
  },
];

export function garageById(id: string): GarageDef {
  const found = GARAGES.find((g) => g.id === id);
  if (!found) throw new Error(`未知车库：${id}`);
  return found;
}

/** 克隆某车库给指定玩家（每辆车分配唯一 id，避免多玩家共享对象） */
export function cloneGarageForPlayer(garage: GarageDef, side: 'player' | 'enemy', playerIndex: number): UnitBlueprint[] {
  return garage.tanks.map((tank, i) => {
    const clone = JSON.parse(JSON.stringify(tank)) as UnitBlueprint;
    clone.id = `${garage.id}-${side}-p${playerIndex}-t${i}`;
    clone.name = `${tank.name}`;
    return clone;
  });
}
