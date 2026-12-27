/**
 * 副武器协同检查（纯函数 + 整车组装）
 *
 * 覆盖：
 * - 副武器效率规则（射速 / 散布，伤害与穿深保持目录值）；
 * - 主武器协同惩罚与多副武器叠加；
 * - 空置炮位 / 仅副炮位成为主武器基准；
 * - assembleUnit 的角色标注与实际生效参数；
 * - 副炮位座圈质量上限（重炮在中坦副炮位被拒绝）。
 */

import assert from 'node:assert/strict';
import {
  SECONDARY_WEAPON_RULES,
  applySecondaryWeaponRules,
  secondaryWeaponRuleSummary,
} from '../../../src/game/mechanics';
import { assembleUnit, createDefaultUnitBlueprint, createSlotAssembly } from '../../../src/unit';
import { WEAPON_CATALOG } from '../../../src/weapons/catalog';
import { weaponSustainedDps } from '../../../src/weapons/formulas';
import { defineSuite } from '../checks';

function near(actual: number, expected: number, eps = 1e-9, message?: string): void {
  assert.ok(Math.abs(actual - expected) <= eps, message ?? `期望 ${expected}，实际 ${actual}`);
}

export function runSecondaryWeaponSuite() {
  return defineSuite(
    'secondary-weapon',
    '副武器协同',
    '副武器效率、主武器协同惩罚、整车组装与座圈质量约束',
    (c) => {
      c.check('secondary-rule-values', '规则口径：副武器射速 ×0.50 / 散布 ×1.40，重炮 / 标准炮副武器 ×0.35', () => {
        assert.equal(SECONDARY_WEAPON_RULES.damageScale, 1);
        assert.equal(SECONDARY_WEAPON_RULES.fireRateScale, 0.5);
        assert.equal(SECONDARY_WEAPON_RULES.fireRateScaleByWeapon?.['heavy-cannon'], 0.35);
        assert.equal(SECONDARY_WEAPON_RULES.fireRateScaleByWeapon?.['standard-cannon'], 0.35);
        assert.equal(SECONDARY_WEAPON_RULES.spreadScale, 1.4);
        assert.equal(SECONDARY_WEAPON_RULES.primaryFireRatePenaltyPerSecondary, 0.2);
        assert.equal(SECONDARY_WEAPON_RULES.primarySpreadPenaltyPerSecondary, 0.3);
      });

      c.check('secondary-apply', '主标准炮 + 副轻炮：副武器射速减半、散布 ×1.4，伤害 / 穿深不变', () => {
        const primary = WEAPON_CATALOG['standard-cannon'];
        const secondary = WEAPON_CATALOG['light-cannon'];
        const [p, s] = applySecondaryWeaponRules([primary, secondary]);
        assert.equal(p!.role, 'primary');
        assert.equal(s!.role, 'secondary');
        near(s!.effective!.fireInterval, secondary.fireInterval / SECONDARY_WEAPON_RULES.fireRateScale);
        near(s!.effective!.reloadTime, secondary.reloadTime / SECONDARY_WEAPON_RULES.fireRateScale);
        near(s!.effective!.spreadDeg, secondary.spreadDeg * SECONDARY_WEAPON_RULES.spreadScale);
        assert.equal(s!.effective!.damage, secondary.damage);
        assert.equal(s!.effective!.penetration, secondary.penetration);
        near(
          p!.effective!.fireInterval,
          primary.fireInterval / (1 - SECONDARY_WEAPON_RULES.primaryFireRatePenaltyPerSecondary),
        );
        near(
          p!.effective!.spreadDeg,
          primary.spreadDeg * (1 + SECONDARY_WEAPON_RULES.primarySpreadPenaltyPerSecondary),
        );
      });

      c.check('secondary-stack', '两门副武器：主武器射速 ×0.60、散布 ×1.60（按数量线性叠加）', () => {
        const primary = WEAPON_CATALOG['standard-cannon'];
        const secondary = WEAPON_CATALOG['machine-gun'];
        const [p, s1, s2] = applySecondaryWeaponRules([primary, secondary, secondary]);
        near(
          p!.effective!.fireInterval,
          primary.fireInterval / (1 - 2 * SECONDARY_WEAPON_RULES.primaryFireRatePenaltyPerSecondary),
        );
        near(
          p!.effective!.spreadDeg,
          primary.spreadDeg * (1 + 2 * SECONDARY_WEAPON_RULES.primarySpreadPenaltyPerSecondary),
        );
        assert.equal(s1!.role, 'secondary');
        assert.equal(s2!.role, 'secondary');
      });

      c.check('secondary-heavy-rate', '重炮作为副武器：射速 ×0.35（额外受限），伤害与穿深保持目录值', () => {
        const heavy = WEAPON_CATALOG['heavy-cannon'];
        const [, sub] = applySecondaryWeaponRules([WEAPON_CATALOG['standard-cannon'], heavy]);
        near(sub!.effective!.fireInterval, heavy.fireInterval / 0.35);
        assert.equal(sub!.effective!.damage, heavy.damage);
        assert.equal(sub!.effective!.penetration, heavy.penetration);
      });

      c.check('secondary-empty-slots', '主炮位空置时副炮位自动成为主武器基准，不承受副武器削弱', () => {
        const result = applySecondaryWeaponRules([null, WEAPON_CATALOG['standard-cannon']]);
        assert.equal(result[0]!.role, 'empty');
        assert.equal(result[0]!.effective, null);
        assert.equal(result[1]!.role, 'primary');
        assert.equal(result[1]!.effective!.fireInterval, WEAPON_CATALOG['standard-cannon'].fireInterval);
      });

      c.check('secondary-assembly', '中坦双标准炮组装：角色标注正确，主 / 副武器参数均按规则生效', () => {
        const bp = createDefaultUnitBlueprint('medium-tank', '双标准炮中坦');
        bp.slots = [createSlotAssembly('standard-cannon'), createSlotAssembly('standard-cannon')];
        const unit = assembleUnit(bp);
        assert.equal(unit.compatible, true);
        assert.equal(unit.slots[0]!.role, 'primary');
        assert.equal(unit.slots[1]!.role, 'secondary');
        near(
          unit.slots[0]!.firepower!.weapon.fireInterval,
          WEAPON_CATALOG['standard-cannon'].fireInterval /
            (1 - SECONDARY_WEAPON_RULES.primaryFireRatePenaltyPerSecondary),
        );
        near(
          unit.slots[1]!.firepower!.weapon.fireInterval,
          WEAPON_CATALOG['standard-cannon'].fireInterval /
            (SECONDARY_WEAPON_RULES.fireRateScaleByWeapon?.['standard-cannon'] ?? SECONDARY_WEAPON_RULES.fireRateScale),
        );
        assert.equal(unit.slots[1]!.firepower!.weapon.damage, WEAPON_CATALOG['standard-cannon'].damage);
      });

      c.check('secondary-mass-limit', '中坦副炮位重型武器因座圈承载超重被拒绝（TURRET_MASS_EXCEEDED）', () => {
        const medium = createDefaultUnitBlueprint('medium-tank', '中坦副炮重炮');
        medium.slots = [createSlotAssembly('standard-cannon'), createSlotAssembly('heavy-cannon')];
        const unit = assembleUnit(medium);
        assert.equal(unit.compatible, false);
        assert.ok(
          unit.issues.some((issue) => issue.code === 'TURRET_MASS_EXCEEDED'),
          '应由座圈质量上限拒绝，而不是武器种类限制',
        );
      });

      c.check('secondary-dps-tradeoff', '双炮总 DPS 高于单主炮，但低于两门武器满额之和（用精度 / 重量换火力）', () => {
        const primary = WEAPON_CATALOG['standard-cannon'];
        const secondary = WEAPON_CATALOG['machine-gun'];
        const single = weaponSustainedDps(primary);
        const [p, s] = applySecondaryWeaponRules([primary, secondary]);
        const total = weaponSustainedDps(p!.effective!) + weaponSustainedDps(s!.effective!);
        const naive = weaponSustainedDps(primary) + weaponSustainedDps(secondary);
        assert.ok(total > single, '双炮总火力应高于单主炮');
        assert.ok(total < naive, '协同惩罚后应低于两门武器各自满额之和');
      });

      c.check('secondary-summary', '中文摘要包含副武器效率与主武器协同惩罚', () => {
        const summary = secondaryWeaponRuleSummary();
        assert.ok(summary.includes('副武器效率'));
        assert.ok(summary.includes('主武器射速'));
        assert.ok(summary.includes('散布'));
      });
    },
  );
}