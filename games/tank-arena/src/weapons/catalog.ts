/**
 * 四种专属武器定义：机枪、轻炮、标准炮、重炮
 *
 * 【弹道前提】
 * 子弹直线匀速飞行、撞墙即被阻挡销毁，绝不反弹。
 * 因此四种武器的差异来自：伤害与穿深、射速与装填空窗、弹速（命中移动靶难度）、
 * 有效射程（距离衰减起点）、散布精度、自重与后坐力，而不靠反弹。
 *
 * 数值尺度（独立于底盘，仅作标定参考）：
 * - 防御值 DEF：20mm≈36、40mm≈72、60mm≈108、90mm≈162、120mm≈216、150mm≈270、200mm≈360（0° 垂直时）。
 * - 参考耐久 1000 HP（BALLISTICS_RULES.referenceTargetHp）只用于换算“几发击毁”，不代表任何底盘血量。
 *
 * 四种武器的生态位克制关系（直线弹道下）：
 * - 机枪：近距压制 / 薄甲收割。10 发/s、60 发大弹链，穿深 105 对 40mm 装甲车（DEF72）满穿、
 *   对 60mm 轻坦（DEF108）接近满穿（约 95% 伤害），一弹匣就能扫爆薄甲目标；对 120mm 中甲约 55% 伤害、
 *   对 150mm 重甲仅约 22% 伤害，有效射程仅 8 格、散布大。自重极轻（0.35t）、后坐极小。
 * - 轻炮：中距轻甲快炮 / 游走点射。0.85 秒一发、弹速 28 格/s、精度较好，穿深 160 对 90mm 中甲（DEF144）满穿，
 *   对 120mm 重甲（DEF198）约 68% 伤害；啃不动 150mm 以上重甲。有效射程 14 格，自重 0.9t。
 * - 标准炮：远程精准直射主力。拥有最快初速（34 格/s）、最远有效射程（19 格）与最小散布（±0.2°），
 *   远距离平直弹道打移动靶最容易命中；穿深 178 对 90mm 及以下中轻甲满穿，对 120mm 重甲（DEF198）
 *   约 83% 伤害（不再满穿）。装填 2.2s 偏慢，自重 2.2t。
 * - 重炮：近中距攻坚重锤。单发 520 伤害 + 330 穿深，对 150mm 及以下厚甲满穿，对 1000 参考耐久 2 发击毁。
 *   代价：弹速慢（24 格/s，远距难中移动靶）、有效射程短（13 格）、2.7s 长装填空窗、
 *   自重 5.5t 且惯量系数 1.3、后坐冲量最大。适合转角架点与正面硬拆厚甲。
 *
 * 【平衡调整（根据 balance-lab/REPORT.md 第 9.2 / 9.5 节）】
 * - 标准炮穿深 205 → 178：对 120mm 重坦 DEF198 从满穿变为部分穿透；
 *   副炮位不再限制武器种类，标准炮 / 重炮均可自由安装（仅受小座圈质量上限约束）；
 * - 轻炮穿深 130 → 150、装填 1.0s → 0.85s：对中甲满穿、对重甲仍有约 60% 伤害，确立近战速射生态位；
 * - 机枪穿深 85 → 105：对轻甲接近满穿，不再只打得动装甲车；
 * - 重炮装填 3.5s → 3.0s、弹速 20 → 24 格/s：降低打不中移动靶的惩罚，在 1v1 中也有存在感；
 * - 第三轮（9.5 P1-1 / P2-1）：标准炮有效射程 22 → 19 格（仍大于基地主炮塔 16 格射界，保留攻城反制窗口）、
 *   装填 1.7 → 1.9s（满穿持续 DPS 141 → 126）；轻炮穿深 150 → 160（对 120mm 重甲伤害效率约 60% → 68%）；
 *   重炮装填 3.0 → 2.7s（满穿持续 DPS 173 → 193），缓解重炮突击 / 近战车库偏弱。
 * - 第四轮（2026-12-27 新平衡复测 + 蓄力机制联动）：标准炮换弹 CD 1.9 → 2.2s
 *   （满穿持续 DPS 126 → 109）；蓄力齐射冷却 2.8 → 3.4s，保持蓄力与普通射击持续 DPS 仍在 ±5% 内。
 */

import type { WeaponKind, WeaponSpec } from './types';

export const MACHINE_GUN: WeaponSpec = {
  id: 'machine-gun',
  name: '机枪',
  role: '近距压制 / 薄甲收割：射速与弹幕密度最高、极轻量，但穿深低怕厚甲、有效射程短、散布大',
  caliberMm: 12.7,
  mass: 0.35,
  inertiaFactor: 0.85,
  mountType: 'universal',
  damage: 20,
  penetration: 105,
  fireInterval: 0.1,
  magazineSize: 60,
  reloadTime: 2.5,
  muzzleVelocity: 30,
  effectiveRange: 8,
  maxFlightTime: 3.0,
  spreadDeg: 2.4,
  recoilImpulse: 0.015,
};

export const LIGHT_CANNON: WeaponSpec = {
  id: 'light-cannon',
  name: '轻炮',
  role: '轻甲快炮 / 游走点射：装填快、弹速与精度均衡、自重轻，克制轻甲与侧翼，难啃厚甲',
  caliberMm: 25,
  mass: 0.9,
  inertiaFactor: 0.95,
  mountType: 'universal',
  damage: 95,
  penetration: 160,
  fireInterval: 0.85,
  magazineSize: 1,
  reloadTime: 0.85,
  muzzleVelocity: 28,
  effectiveRange: 14,
  maxFlightTime: 3.5,
  spreadDeg: 0.7,
  recoilImpulse: 0.25,
};

export const STANDARD_CANNON: WeaponSpec = {
  id: 'standard-cannon',
  name: '标准炮',
  role: '主力直射 / 远程精准：弹速最快、有效射程最远、散布最小，对中轻甲满穿、对重甲也有效',
  caliberMm: 75,
  mass: 2.2,
  inertiaFactor: 1.0,
  mountType: 'universal',
  damage: 240,
  penetration: 178,
  fireInterval: 2.2,
  magazineSize: 1,
  reloadTime: 2.2,
  muzzleVelocity: 34,
  effectiveRange: 19,
  maxFlightTime: 3.5,
  spreadDeg: 0.2,
  recoilImpulse: 0.9,
};

export const HEAVY_CANNON: WeaponSpec = {
  id: 'heavy-cannon',
  name: '重炮',
  role: '近中距攻坚重锤：单发伤害与穿深最高、两发拆重甲，但弹速慢、远距衰减大、装填慢、笨重后坐大',
  caliberMm: 128,
  mass: 5.5,
  inertiaFactor: 1.3,
  mountType: 'universal',
  damage: 520,
  penetration: 330,
  fireInterval: 2.7,
  magazineSize: 1,
  reloadTime: 2.7,
  muzzleVelocity: 24,
  effectiveRange: 13,
  maxFlightTime: 3.0,
  spreadDeg: 0.45,
  recoilImpulse: 3.2,
};

export const WEAPON_ORDER: readonly WeaponKind[] = [
  'machine-gun',
  'light-cannon',
  'standard-cannon',
  'heavy-cannon',
];

/** 四种武器的识别色（曳光弹色、调试台弹色与 HUD 共用同一口径） */
export const WEAPON_ACCENT_COLORS: Readonly<Record<WeaponKind, string>> = {
  'machine-gun': '#a3e635',
  'light-cannon': '#34d399',
  'standard-cannon': '#38bdf8',
  'heavy-cannon': '#fb923c',
};

/** 按武器 id 取识别色；未知 / 空值回退中性灰 */
export function weaponAccentColor(id: string | null): string {
  return id !== null && id in WEAPON_ACCENT_COLORS ? WEAPON_ACCENT_COLORS[id as WeaponKind] : '#94a3b8';
}

export const WEAPON_CATALOG: Readonly<Record<WeaponKind, WeaponSpec>> = {
  'machine-gun': MACHINE_GUN,
  'light-cannon': LIGHT_CANNON,
  'standard-cannon': STANDARD_CANNON,
  'heavy-cannon': HEAVY_CANNON,
};

export function getWeaponSpec(id: WeaponKind): WeaponSpec {
  return WEAPON_CATALOG[id];
}

/** 纯数据形式的炮塔挂载转换选项（武器模块自身不 import 任何外部模块） */
export interface WeaponMountConfig {
  /** 基础炮塔座自身质量（吨，不含武器本体），默认 1.0；传 0 表示只计算武器净重 */
  readonly baseMass?: number;
  /** 炮塔座带来的额外惯量倍率（乘在武器 inertiaFactor 上），默认 1 */
  readonly inertiaScale?: number;
  /** 方向机效率，默认 1 */
  readonly traverseEfficiency?: number;
  /** 方向机功率倍率，默认 1 */
  readonly traverseFactor?: number;
  /** 炮塔座圈类型，默认取武器推荐的 mountType */
  readonly mountType?: string;
}

export interface WeaponTurretLoadoutData {
  readonly id: string;
  readonly name: string;
  readonly mass: number;
  readonly inertiaFactor: number;
  readonly traverseEfficiency: number;
  readonly traverseFactor: number;
  readonly mountType: string;
}

/**
 * 把武器物理属性与炮塔座参数打包成普通数据对象（纯数据映射，零外部 import）。
 * 返回字段与炮塔模块的 TurretSpecifics 结构一致，可直接用于后续组装。
 */
export function buildTurretLoadoutFromWeapon(
  weapon: WeaponSpec,
  mount: WeaponMountConfig = {},
): WeaponTurretLoadoutData {
  const baseMass = Math.max(0, mount.baseMass ?? 1.0);
  return {
    id: weapon.id,
    name: weapon.name,
    mass: baseMass + weapon.mass,
    inertiaFactor: weapon.inertiaFactor * (mount.inertiaScale ?? 1),
    traverseEfficiency: mount.traverseEfficiency ?? 1,
    traverseFactor: mount.traverseFactor ?? 1,
    mountType: mount.mountType ?? weapon.mountType,
  };
}
