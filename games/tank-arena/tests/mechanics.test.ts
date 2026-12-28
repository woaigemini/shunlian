/**
 * 数值与机制统一入口测试：
 * - 全部新增机制均已在 MECHANIC_REGISTRY 注册，字段完整且源码 / 测试文件存在；
 * - 注册表 params 与源模块常量为同一引用（不存在漂移副本）；
 * - createMechanicsSnapshot 输出确定性、可 JSON 序列化、数量与 schema 正确；
 * - 统一出口重导出的纯函数与源模块行为一致（星阶倍率 / 蓄力弹丸数 / 副武器规则）。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  DEFAULT_REVERSE_SHIFT_FEEL,
  GARAGE_BATTLE_RULES,
  MECHANIC_REGISTRY,
  SECONDARY_WEAPON_RULES,
  STAR_OVERDRIVE,
  STAR_PER_LEVEL,
  STAR_RULES,
  TURRET_CHARGE_MAGAZINE,
  TURRET_CHARGE_MIN_HOLD,
  TURRET_CHARGE_RULES,
  applySecondaryWeaponRules,
  chargeRateScale,
  chargeShotCount,
  chargeShotCountByRatio,
  createMechanicsSnapshot,
  formatMechanicsSummary,
  mechanicById,
  secondaryWeaponRuleSummary,
  starHullSpeedMultiplier,
  starMaxHpMultiplier,
  starReloadMultiplier,
  starTurretSpeedMultiplier,
} from '../src/game/mechanics';
import { WEAPON_CATALOG } from '../src/weapons/catalog';
import { BOT_DIFFICULTIES, BOT_TACTICS } from '../src/game/bot/tactics';
import { NEURAL_STYLES } from '../src/game/bot/neural/styles';

function near(actual: number, expected: number, message?: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, message ?? `期望 ${expected}，实际 ${actual}`);
}

const PROJECT_ROOT = process.cwd();

describe('数值与机制统一入口 · 注册表完整性', () => {
  it('全部新增机制注册且 ID 唯一', () => {
    assert.deepEqual(
      MECHANIC_REGISTRY.map((mechanic) => mechanic.id).sort(),
      ['bot-programs', 'garage-battle-lock', 'neural-ai', 'reverse-shift', 'secondary-weapon', 'star-system', 'turret-charge'],
    );
  });

  it('每条机制的说明、源码与测试路径完整且文件真实存在', () => {
    for (const mechanic of MECHANIC_REGISTRY) {
      assert.ok(mechanic.name.length > 0, `${mechanic.id} 缺少中文名`);
      assert.ok(mechanic.summary.length >= 20, `${mechanic.id} 说明过短`);
      assert.ok(mechanic.debugAnchor.startsWith('mech-'), `${mechanic.id} 调试锚点格式错误`);
      assert.ok(fs.existsSync(path.resolve(PROJECT_ROOT, mechanic.sourceFile)), `${mechanic.sourceFile} 不存在`);
      assert.ok(mechanic.testFiles.length > 0, `${mechanic.id} 未登记测试文件`);
      for (const testFile of mechanic.testFiles) {
        assert.ok(fs.existsSync(path.resolve(PROJECT_ROOT, testFile)), `${testFile} 不存在`);
      }
      assert.ok(Object.keys(mechanic.params).length > 0, `${mechanic.id} 参数对象为空`);
    }
  });

  it('mechanicById 能命中已注册机制，未知 ID 返回 undefined', () => {
    assert.equal(mechanicById('star-system')?.name, '星阶系统');
    assert.equal(mechanicById('turret-charge')?.name, '炮台蓄力齐射');
    assert.equal(mechanicById('secondary-weapon')?.name, '副武器协同');
    assert.equal(mechanicById('reverse-shift')?.name, '反向换挡顿挫');
    assert.equal(mechanicById('garage-battle-lock')?.name, '战斗车库选择锁定');
    assert.equal(mechanicById('bot-programs')?.name, '人机作战程序');
    assert.equal(mechanicById('neural-ai')?.name, '神经网络 AI');
    assert.equal(mechanicById('not-a-mechanic' as never), undefined);
  });
});

describe('数值与机制统一入口 · 参数同一引用', () => {
  it('注册表 params 直接引用源模块常量（不复制数值）', () => {
    const star = mechanicById('star-system')!;
    assert.equal(star.params.rules, STAR_RULES);
    assert.equal(star.params.perLevel, STAR_PER_LEVEL);
    assert.equal(star.params.overdrive, STAR_OVERDRIVE);

    const charge = mechanicById('turret-charge')!;
    assert.equal(charge.params.magazine, TURRET_CHARGE_MAGAZINE);
    assert.equal(charge.params.minHold, TURRET_CHARGE_MIN_HOLD);
    assert.equal(charge.params.weapons, TURRET_CHARGE_RULES);

    const secondary = mechanicById('secondary-weapon')!;
    assert.equal(secondary.params.rules, SECONDARY_WEAPON_RULES);

    const reverseShift = mechanicById('reverse-shift')!;
    assert.equal(reverseShift.params.feel, DEFAULT_REVERSE_SHIFT_FEEL);

    const garageBattleLock = mechanicById('garage-battle-lock')!;
    assert.equal(garageBattleLock.params.rules, GARAGE_BATTLE_RULES);

    const botPrograms = mechanicById('bot-programs')!;
    assert.equal(botPrograms.params.tactics, BOT_TACTICS);
    assert.equal(botPrograms.params.difficulties, BOT_DIFFICULTIES);
    const neuralAi = mechanicById('neural-ai')!;
    assert.equal(neuralAi.params.styles, NEURAL_STYLES);
  });
});

describe('数值与机制统一入口 · JSON 快照', () => {
  it('快照结构稳定、可序列化且不含时间戳（两次生成完全一致）', () => {
    const first = createMechanicsSnapshot();
    const second = createMechanicsSnapshot();
    assert.equal(first.schema, 1);
    assert.equal(first.count, MECHANIC_REGISTRY.length);
    assert.deepEqual(second, first);
    assert.deepEqual(JSON.parse(JSON.stringify(first)), first);
  });

  it('formatMechanicsSummary 每个机制输出一行', () => {
    const lines = formatMechanicsSummary().split('\n');
    assert.equal(lines.length, MECHANIC_REGISTRY.length);
    for (const mechanic of MECHANIC_REGISTRY) {
      assert.ok(lines.some((line) => line.includes(`[${mechanic.id}]`)), `${mechanic.id} 缺少摘要行`);
    }
  });
});

describe('数值与机制统一入口 · 纯函数可用性', () => {
  it('星阶倍率：0 星为 1，3 星按每星乘法叠乘', () => {
    for (const level of [0, 1, 2, 3]) {
      near(starMaxHpMultiplier(level), Math.pow(STAR_PER_LEVEL.maxHp, level));
      near(starReloadMultiplier(level), Math.pow(STAR_PER_LEVEL.reload, level));
      near(starHullSpeedMultiplier(level), Math.pow(STAR_PER_LEVEL.hullSpeed, level));
      near(starTurretSpeedMultiplier(level), Math.pow(STAR_PER_LEVEL.turretSpeed, level));
    }
    near(starMaxHpMultiplier(3), 1.124864);
    near(starReloadMultiplier(3, true), Math.pow(STAR_PER_LEVEL.reload, 3) * STAR_OVERDRIVE.reload);
  });

  it('蓄力弹丸数：满蓄取 maxShots，0 蓄力返回 1，倍率惩罚与蓄力节奏一致', () => {
    for (const weapon of Object.values(TURRET_CHARGE_RULES)) {
      assert.equal(chargeShotCountByRatio(weapon, 0), 1);
      assert.equal(chargeShotCountByRatio(weapon, 1), weapon.maxShots);
      assert.equal(chargeShotCount(weapon, weapon.chargeTime), weapon.maxShots);
    }
    near(chargeRateScale(1, 2), 0.5);
    near(chargeRateScale(1, 0), 1);
  });

  it('副武器规则：副武器射速削弱、主武器吃协同惩罚，伤害与穿深保持目录值', () => {
    const primary = WEAPON_CATALOG['standard-cannon'];
    const secondary = WEAPON_CATALOG['light-cannon'];
    const [p, s] = applySecondaryWeaponRules([primary, secondary]);
    assert.equal(p!.role, 'primary');
    assert.equal(s!.role, 'secondary');
    near(s!.effective!.fireInterval, secondary.fireInterval / SECONDARY_WEAPON_RULES.fireRateScale);
    near(s!.effective!.spreadDeg, secondary.spreadDeg * SECONDARY_WEAPON_RULES.spreadScale);
    assert.equal(s!.effective!.damage, secondary.damage);
    assert.equal(s!.effective!.penetration, secondary.penetration);
    near(
      p!.effective!.fireInterval,
      primary.fireInterval / (1 - SECONDARY_WEAPON_RULES.primaryFireRatePenaltyPerSecondary),
    );
    assert.ok(secondaryWeaponRuleSummary().includes('副武器效率'));
  });
});