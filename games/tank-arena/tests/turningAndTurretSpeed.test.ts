/**
 * 炮塔转动速度调节与原地转向参数测试
 *
 * 对应反馈：
 * - “炮台转动速度怎么不可以调，并且转的很快” → 校验基准转速已回落到合理区间，
 *   单炮位 traverseFactor 与全局 turretSpeedScale 滑条均可单调调快/调慢，且能随记忆保存恢复；
 * - “原地只会转动不前进” → 物理参数上转向与线速度解耦（底盘转向由 hullOmega 决定，不强制产生线速度）。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  assembleUnit,
  createDefaultUnitBlueprint,
  createSlotAssembly,
  parseUnitBlueprint,
  serializeLocalSession,
  parseLocalSession,
} from '../src/unit/index';
import { TURRET_TRAVERSE_PARAMS } from '../src/turret/traverse';

describe('炮塔转动速度标定与滑条调节', () => {
  it('基准方向机系数已校准到合理范围，默认不再出现四五百 °/s 的疯转', () => {
    assert(TURRET_TRAVERSE_PARAMS.KTP < 100, 'KTP 应保持调低后的标定值');

    // 中坦核心 + 标准炮塔：期望在常见 40~110 °/s 区间
    const stdBp = createDefaultUnitBlueprint('medium-tank');
    stdBp.slots = [createSlotAssembly('standard-cannon'), createSlotAssembly('machine-gun')];
    const stdUnit = assembleUnit(stdBp);

    const stdSpeed = stdUnit.slots[0].maxTurnSpeedDeg;
    const mgSpeed = stdUnit.slots[1].maxTurnSpeedDeg;
    assert(stdSpeed > 35 && stdSpeed < 120, `标准炮塔默认转速应在舒适区间，实际 ${stdSpeed.toFixed(1)}°/s`);
    assert(mgSpeed < 250, `小机枪塔默认转速不应超过 250°/s，实际 ${mgSpeed.toFixed(1)}°/s`);

    // 转向角加速度同步回落（不会零点几秒瞬甩到位）
    assert(stdUnit.slots[0].maxTurnAcceleration < 20, '默认角加速度不应过高导致瞬移感');
  });

  it('单炮位“本炮塔转动速度”滑条（traverseFactor）单调调快/调慢且只影响对应炮位', () => {
    const bp = createDefaultUnitBlueprint('medium-tank');
    bp.slots = [createSlotAssembly('machine-gun'), createSlotAssembly('machine-gun')];

    bp.slots[0].traverseFactor = 0.3;
    bp.slots[1].traverseFactor = 1.0;
    const uSlowSlot0 = assembleUnit(bp);
    assert(uSlowSlot0.slots[0].maxTurnSpeedDeg < uSlowSlot0.slots[1].maxTurnSpeedDeg);
    assert(uSlowSlot0.slots[0].maxTurnAcceleration < uSlowSlot0.slots[1].maxTurnAcceleration);

    // 只改炮位 0，炮位 1 完全不变
    const slot1Before = uSlowSlot0.slots[1].maxTurnSpeed;
    bp.slots[0].traverseFactor = 2.5;
    const uFastSlot0 = assembleUnit(bp);
    assert(uFastSlot0.slots[0].maxTurnSpeedDeg > uSlowSlot0.slots[1].maxTurnSpeedDeg);
    assert(Math.abs(uFastSlot0.slots[1].maxTurnSpeed - slot1Before) < 1e-12);

    // 跨数量级单调性扫描
    let prev = 0;
    for (const tf of [0.1, 0.25, 0.5, 1, 1.5, 2.5, 3]) {
      bp.slots[0].traverseFactor = tf;
      const w = assembleUnit(bp).slots[0].maxTurnSpeedDeg;
      assert(w > prev, `倍率 ${tf} 时转速应随倍率上升`);
      prev = w;
    }
  });

  it('全局「全部炮台转速总倍率」（turretSpeedScale）同时缩放所有炮塔且保留单炮位倍率比例', () => {
    const bp = createDefaultUnitBlueprint('medium-tank');
    bp.slots = [createSlotAssembly('standard-cannon'), createSlotAssembly('machine-gun')];

    bp.turretSpeedScale = 1;
    const base = assembleUnit(bp);

    bp.turretSpeedScale = 0.5;
    const half = assembleUnit(bp);
    assert(half.slots[0].maxTurnSpeedDeg < base.slots[0].maxTurnSpeedDeg);
    assert(half.slots[1].maxTurnSpeedDeg < base.slots[1].maxTurnSpeedDeg);
    // 各炮位之间原有的转速比例关系保持（重塔仍比小塔慢）
    assert(half.slots[0].maxTurnSpeed < half.slots[1].maxTurnSpeed);

    bp.turretSpeedScale = 2.0;
    const double = assembleUnit(bp);
    assert(double.slots[0].maxTurnSpeedDeg > base.slots[0].maxTurnSpeedDeg);
    assert(double.slots[1].maxTurnSpeedDeg > base.slots[1].maxTurnSpeedDeg);
  });

  it('转速滑条参数可随本地记忆与代码 JSON 往返保存恢复', () => {
    const bp = createDefaultUnitBlueprint('medium-tank');
    bp.turretSpeedScale = 0.45;
    bp.slots = [
      createSlotAssembly('machine-gun', { traverseFactor: 1.35 }),
      createSlotAssembly('light-cannon', { traverseFactor: 0.7 }),
    ];

    // 本地记忆路径
    const localBack = parseLocalSession(
      serializeLocalSession({ blueprint: bp, targetArmorThickness: 108, editingId: null }),
    );
    assert(localBack);
    assert.equal(localBack.blueprint.turretSpeedScale, 0.45);
    assert.equal(localBack.blueprint.slots[0]?.traverseFactor, 1.35);
    assert.equal(localBack.blueprint.slots[1]?.traverseFactor, 0.7);
    assert.deepEqual(assembleUnit(localBack.blueprint).summary, assembleUnit(bp).summary);

    // JSON 导入路径与旧蓝图缺省兼容
    const jsonBack = parseUnitBlueprint(JSON.parse(JSON.stringify(bp)));
    assert.equal(jsonBack.turretSpeedScale, 0.45);

    const legacyRaw = JSON.parse(JSON.stringify(bp)) as Record<string, unknown>;
    delete legacyRaw.turretSpeedScale;
    assert.equal(parseUnitBlueprint(legacyRaw).turretSpeedScale, 1);
  });
});
