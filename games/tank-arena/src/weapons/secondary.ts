/**
 * 副武器机制：副炮位效率削弱 + 主武器协同惩罚（纯数据 / 纯函数）
 *
 * 【设计原则（用户确认）】
 * - 玩家自己决定每个炮位装什么、装几门：
 *   副炮位可安装任何武器（仅受该炮位座圈质量上限约束），也可以空置；
 *   系统不再用「副炮位只能装机枪 / 轻炮」这类规则替玩家做选择。
 * - 副武器不是免费火力：安装在副炮位的武器按本文件的效率系数运行
 *   （射速降低、散布增大，单发伤害与穿深保持目录值）；
 *   同一辆车上只要存在副武器，主武器的射速与散布也会受协同惩罚。
 * - 这里只修改武器运行参数（射击间隔 / 换弹 / 散布），
 *   不改单发伤害、穿深、弹速与有效射程：
 *   保证武器的生态位（对厚甲的穿透门槛、单发爆发、弹道手感）不被数值修正破坏。
 *
 * 【与其它模块的边界】
 * - 本文件只依赖 weapons/types 的纯类型，可被 src/unit、src/game、balance-lab 与测试直接引用；
 * - 具体参数集中在本文件，后续平衡性复测只需调整 SECONDARY_WEAPON_RULES 一处。
 */

import type { WeaponSpec } from './types';

export interface SecondaryWeaponRules {
  /** 副武器伤害倍率（1 = 不削弱） */
  readonly damageScale: number;
  /** 副武器射速倍率：射击间隔与换弹时间都除以该值（<1 = 变慢） */
  readonly fireRateScale: number;
  /** 按武器类型覆盖副武器射速倍率（重炮等装填沉重的武器作为副武器时额外受限） */
  readonly fireRateScaleByWeapon?: Readonly<Partial<Record<WeaponSpec['id'], number>>>;
  /** 副武器散布倍率（>1 = 更散） */
  readonly spreadScale: number;
  /** 每门副武器使主武器射速降低的比例（累加；0.1 = 每门副武器 -10% 射速） */
  readonly primaryFireRatePenaltyPerSecondary: number;
  /** 每门副武器使主武器散布增大的比例（累加；0.25 = 每门副武器 +25% 散布） */
  readonly primarySpreadPenaltyPerSecondary: number;
}

/**
 * 当前平衡参数（首轮标定）：
 * - 副武器：单发伤害保持目录值（齐射伤害展示与武器目录一致），
 *   射速 ×0.50、散布 ×1.40；重炮 / 标准炮作为副武器时更笨重，射速额外降为 ×0.35；
 * - 主武器：每存在 1 门副武器，射速 ×0.80（射击间隔 / 0.80）、散布 ×1.30。
 *
 * 以「中坦·标准炮 + 标准炮」为例：副炮标准炮按标准炮专属副武器射速 ×0.35 运行，
 * 理论持续 DPS 约 38.2；主炮标准炮约 87.3，合计约 125.5（单门标准炮为 109.1）；
 * 双炮总火力约 +15%，同时整车增重并把主炮精度/射速压低，
 * 属于「用重量与精度换火力」的构筑。
 */
export const SECONDARY_WEAPON_RULES: SecondaryWeaponRules = Object.freeze({
  damageScale: 1,
  fireRateScale: 0.5,
  fireRateScaleByWeapon: Object.freeze({ 'heavy-cannon': 0.35, 'standard-cannon': 0.35 }),
  spreadScale: 1.4,
  primaryFireRatePenaltyPerSecondary: 0.2,
  primarySpreadPenaltyPerSecondary: 0.3,
});

/** 炮位在整车火力中的角色 */
export type WeaponSlotRole = 'primary' | 'secondary' | 'empty';

/** 单个炮位的武器修正结果 */
export interface WeaponSlotModifier {
  /** 原始武器规格（空炮位为 null） */
  readonly base: WeaponSpec | null;
  /** 实际生效的武器规格（含副武器效率削弱 / 主武器协同惩罚；空炮位为 null） */
  readonly effective: WeaponSpec | null;
  /** primary = 首个已装武器炮位（主武器基准）；secondary = 其余已装武器炮位；empty = 空置 */
  readonly role: WeaponSlotRole;
}

/**
 * 对一整车「按炮位顺序排列的武器」应用副武器机制。
 *
 * - 主武器 = 第一个非空炮位（含主炮位空置时由副炮位顶上成为主武器基准的情况）；
 * - 除主武器外的每个非空炮位都视为副武器，按副武器效率削弱；
 * - 副武器数量 > 0 时，主武器按数量吃射速 / 散布协同惩罚；
 * - 纯函数：不修改传入的 WeaponSpec，返回新的对象。
 */
export function applySecondaryWeaponRules(
  weapons: readonly (WeaponSpec | null)[],
  rules: SecondaryWeaponRules = SECONDARY_WEAPON_RULES,
): WeaponSlotModifier[] {
  const primaryIndex = weapons.findIndex((weapon) => weapon !== null);
  let secondaryCount = 0;
  if (primaryIndex >= 0) {
    for (let i = 0; i < weapons.length; i += 1) {
      if (i !== primaryIndex && weapons[i] !== null) secondaryCount += 1;
    }
  }

  // 主武器协同惩罚：射速、散布按副武器数量线性叠加
  // （射速倍率下限 0.1，避免异常参数把射速压到 0）
  const primaryFireRateScale = Math.max(
    0.1,
    1 - rules.primaryFireRatePenaltyPerSecondary * secondaryCount,
  );
  const primarySpreadScale = 1 + rules.primarySpreadPenaltyPerSecondary * secondaryCount;

  return weapons.map((weapon, index): WeaponSlotModifier => {
    if (weapon === null) return { base: null, effective: null, role: 'empty' };
    if (index === primaryIndex) {
      if (secondaryCount === 0) {
        return { base: weapon, effective: weapon, role: 'primary' };
      }
      return {
        base: weapon,
        role: 'primary',
        effective: {
          ...weapon,
          fireInterval: weapon.fireInterval / primaryFireRateScale,
          reloadTime: weapon.reloadTime / primaryFireRateScale,
          spreadDeg: weapon.spreadDeg * primarySpreadScale,
        },
      };
    }
    const fireRateScale = rules.fireRateScaleByWeapon?.[weapon.id] ?? rules.fireRateScale;
    return {
      base: weapon,
      role: 'secondary',
      effective: {
        ...weapon,
        damage: weapon.damage * rules.damageScale,
        fireInterval: weapon.fireInterval / fireRateScale,
        reloadTime: weapon.reloadTime / fireRateScale,
        spreadDeg: weapon.spreadDeg * rules.spreadScale,
      },
    };
  });
}

/** 生成给 UI / 日志用的副武器规则中文摘要（数值集中口径，不散落在界面代码里） */
export function secondaryWeaponRuleSummary(rules: SecondaryWeaponRules = SECONDARY_WEAPON_RULES): string {
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const damageText = rules.damageScale === 1 ? '单发伤害不变' : `伤害 ${pct(rules.damageScale)}`;
  const heavyRate = rules.fireRateScaleByWeapon?.['heavy-cannon'];
  const heavyText = heavyRate !== undefined ? `（重炮副武器射速 ${pct(heavyRate)}）` : '';
  const primaryRate = `${Math.round(rules.primaryFireRatePenaltyPerSecondary * 100)}%`;
  const primarySpread = `${Math.round(rules.primarySpreadPenaltyPerSecondary * 100)}%`;
  return (
    `副武器效率：${damageText} · 射速 ${pct(rules.fireRateScale)}${heavyText} · ` +
    `散布 ${pct(rules.spreadScale)}；每门副武器使主武器射速 -${primaryRate} · ` +
    `散布 +${primarySpread}`
  );
}