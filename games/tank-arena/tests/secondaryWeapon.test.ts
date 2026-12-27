/**
 * 副武器机制测试：
 * - 副炮位可自由安装任意武器（只受小座圈质量上限约束），装几门、装什么由玩家决定；
 * - 副武器按规则削弱伤害 / 射速 / 散布，但不改穿深、弹速与有效射程；
 * - 存在副武器时，主武器射速变慢、散布增大；
 * - 主炮位空置时，副炮位自动成为主武器基准，不承受副武器削弱。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { WEAPON_CATALOG } from '../src/weapons/catalog';
import { applySecondaryWeaponRules, SECONDARY_WEAPON_RULES } from '../src/weapons/secondary';
import { assembleUnit, createDefaultUnitBlueprint, createSlotAssembly } from '../src/unit';
import { GameSim } from '../src/game/sim';
import { buildMapByBiome } from '../src/maps';

function near(actual: number, expected: number, message?: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, message ?? `期望 ${expected}，实际 ${actual}`);
}

describe('副武器机制 · 纯函数', () => {
  it('空置炮位返回 empty；唯一武器作为主武器不受削弱', () => {
    const result = applySecondaryWeaponRules([null, WEAPON_CATALOG['machine-gun']]);
    assert.equal(result[0]!.role, 'empty');
    assert.equal(result[0]!.effective, null);
    assert.equal(result[1]!.role, 'primary');
    assert.equal(result[1]!.effective!.damage, WEAPON_CATALOG['machine-gun'].damage);
    assert.equal(result[1]!.effective!.fireInterval, WEAPON_CATALOG['machine-gun'].fireInterval);
    assert.equal(result[1]!.effective!.spreadDeg, WEAPON_CATALOG['machine-gun'].spreadDeg);
  });

  it('副武器按规则削弱射速 / 散布，单发伤害、穿深、弹速、有效射程保持目录值', () => {
    const primary = WEAPON_CATALOG['standard-cannon'];
    const secondary = WEAPON_CATALOG['light-cannon'];
    const [p, s] = applySecondaryWeaponRules([primary, secondary]);

    assert.equal(p!.role, 'primary');
    assert.equal(s!.role, 'secondary');
    assert.equal(s!.effective!.damage, secondary.damage);
    near(s!.effective!.fireInterval, secondary.fireInterval / SECONDARY_WEAPON_RULES.fireRateScale);
    near(s!.effective!.reloadTime, secondary.reloadTime / SECONDARY_WEAPON_RULES.fireRateScale);
    near(s!.effective!.spreadDeg, secondary.spreadDeg * SECONDARY_WEAPON_RULES.spreadScale);
    // 生态位参数保持原值
    assert.equal(s!.effective!.penetration, secondary.penetration);
    assert.equal(s!.effective!.muzzleVelocity, secondary.muzzleVelocity);
    assert.equal(s!.effective!.effectiveRange, secondary.effectiveRange);

    // 主武器：伤害不变，射速变慢、散布变大
    assert.equal(p!.effective!.damage, primary.damage);
    near(
      p!.effective!.fireInterval,
      primary.fireInterval / (1 - SECONDARY_WEAPON_RULES.primaryFireRatePenaltyPerSecondary),
    );
    near(
      p!.effective!.spreadDeg,
      primary.spreadDeg * (1 + SECONDARY_WEAPON_RULES.primarySpreadPenaltyPerSecondary),
    );
  });

  it('多门副武器时，主武器协同惩罚按数量线性叠加', () => {
    const [p] = applySecondaryWeaponRules([
      WEAPON_CATALOG['standard-cannon'],
      WEAPON_CATALOG['machine-gun'],
      WEAPON_CATALOG['light-cannon'],
    ]);
    near(
      p!.effective!.fireInterval,
      WEAPON_CATALOG['standard-cannon'].fireInterval /
        (1 - SECONDARY_WEAPON_RULES.primaryFireRatePenaltyPerSecondary * 2),
    );
    near(
      p!.effective!.spreadDeg,
      WEAPON_CATALOG['standard-cannon'].spreadDeg *
        (1 + SECONDARY_WEAPON_RULES.primarySpreadPenaltyPerSecondary * 2),
    );
  });

  it('重炮作为副武器时按武器覆盖值额外降低射速', () => {
    const heavy = WEAPON_CATALOG['heavy-cannon'];
    const heavyRate = SECONDARY_WEAPON_RULES.fireRateScaleByWeapon?.['heavy-cannon'];
    assert.notEqual(heavyRate, undefined, '重炮应有独立的副武器射速倍率');
    const [, sub] = applySecondaryWeaponRules([heavy, heavy]);
    near(sub!.effective!.fireInterval, heavy.fireInterval / heavyRate!);
    near(sub!.effective!.reloadTime, heavy.reloadTime / heavyRate!);
  });

  it('主炮位空置时，副炮位自动成为主武器基准，不再施加副武器削弱', () => {
    const result = applySecondaryWeaponRules([null, WEAPON_CATALOG['standard-cannon']]);
    assert.equal(result[1]!.role, 'primary');
    assert.equal(result[1]!.effective!.damage, WEAPON_CATALOG['standard-cannon'].damage);
    assert.equal(result[1]!.effective!.fireInterval, WEAPON_CATALOG['standard-cannon'].fireInterval);
  });
});

describe('副武器机制 · 整车组装', () => {
  it('中坦可自由选择双标准炮，主 / 副武器数值都按规则生效', () => {
    const bp = createDefaultUnitBlueprint('medium-tank', '双标准炮中坦');
    bp.slots = [createSlotAssembly('standard-cannon'), createSlotAssembly('standard-cannon')];
    const unit = assembleUnit(bp);
    assert.equal(unit.compatible, true, '副炮位标准炮应可入场');
    assert.equal(unit.slots[0]!.role, 'primary');
    assert.equal(unit.slots[1]!.role, 'secondary');

    const main = unit.slots[0]!.firepower!.weapon;
    const sub = unit.slots[1]!.firepower!.weapon;
    near(main.damage, WEAPON_CATALOG['standard-cannon'].damage);
    near(
      main.fireInterval,
      WEAPON_CATALOG['standard-cannon'].fireInterval /
        (1 - SECONDARY_WEAPON_RULES.primaryFireRatePenaltyPerSecondary),
    );
    assert.equal(sub.damage, WEAPON_CATALOG['standard-cannon'].damage);
    near(
      sub.fireInterval,
      WEAPON_CATALOG['standard-cannon'].fireInterval /
        (SECONDARY_WEAPON_RULES.fireRateScaleByWeapon?.['standard-cannon'] ?? SECONDARY_WEAPON_RULES.fireRateScale),
    );
  });

  it('空置副炮位不削弱主武器；副炮位单武器时按主武器基准运行', () => {
    const single = createDefaultUnitBlueprint('medium-tank', '单标准炮中坦');
    single.slots = [createSlotAssembly('standard-cannon'), createSlotAssembly(null)];
    const singleUnit = assembleUnit(single);
    assert.equal(singleUnit.compatible, true);
    near(singleUnit.slots[0]!.firepower!.weapon.fireInterval, WEAPON_CATALOG['standard-cannon'].fireInterval);

    const onlySub = createDefaultUnitBlueprint('medium-tank', '仅副炮中坦');
    onlySub.slots = [createSlotAssembly(null), createSlotAssembly('standard-cannon')];
    const onlySubUnit = assembleUnit(onlySub);
    assert.equal(onlySubUnit.compatible, true);
    assert.equal(onlySubUnit.slots[1]!.role, 'primary');
    near(onlySubUnit.slots[1]!.firepower!.weapon.fireInterval, WEAPON_CATALOG['standard-cannon'].fireInterval);
  });

  it('重坦可双重重炮；中坦副炮位重炮仅因小座圈承载超重被拒绝', () => {
    const heavy = createDefaultUnitBlueprint('heavy-tank', '双重重炮');
    heavy.slots = [createSlotAssembly('heavy-cannon'), createSlotAssembly('heavy-cannon')];
    assert.equal(assembleUnit(heavy).compatible, true, '重坦副炮位承载 8t，应可装重炮');

    const medium = createDefaultUnitBlueprint('medium-tank', '中坦副炮重炮');
    medium.slots = [createSlotAssembly('standard-cannon'), createSlotAssembly('heavy-cannon')];
    const mediumUnit = assembleUnit(medium);
    assert.equal(mediumUnit.compatible, false);
    assert(
      mediumUnit.issues.some((issue) => issue.code === 'TURRET_MASS_EXCEEDED'),
      '应由座圈承载超重拒绝，而不是武器种类限制',
    );
  });

  it('GameSim 实战运行时使用与组装一致的主 / 副武器参数', () => {
    const player = createDefaultUnitBlueprint('medium-tank', '实战双标准炮');
    player.slots = [createSlotAssembly('standard-cannon'), createSlotAssembly('standard-cannon')];
    const sim = new GameSim({
      map: buildMapByBiome('plains'),
      playerBlueprint: player,
      enemyBlueprint: createDefaultUnitBlueprint('light-tank'),
    });
    const main = sim.player.turrets.find((t) => t.slotIndex === 0)!.weapon!;
    const sub = sim.player.turrets.find((t) => t.slotIndex === 1)!.weapon!;
    near(
      main.fireInterval,
      WEAPON_CATALOG['standard-cannon'].fireInterval /
        (1 - SECONDARY_WEAPON_RULES.primaryFireRatePenaltyPerSecondary),
    );
    assert.equal(sub.damage, WEAPON_CATALOG['standard-cannon'].damage);
  });
});