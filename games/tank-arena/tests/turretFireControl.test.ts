/**
 * 炮台火力控制（射速、换弹、弹药容量、准确度）自动化测试
 *
 * 覆盖：
 * 1. TurretSpecifics 炮台规格自带火力四参数并在 resolveTurretSpec 规范化；
 * 2. src/turret/fireControl.ts 射速/换弹/容量耦合公式与准确度-散布互转；
 * 3. 完整单位槽位可独立覆盖四项参数并贯穿组装、桥接、武器 DPS 与参数记忆。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { resolveTurretSpec, DEFAULT_TURRET_FIRE_CONTROL } from '../src/turret/spec';
import {
  turretFireCycleDuration,
  turretBurstShotsPerSec,
  turretSustainedShotsPerSec,
  turretDispersionRadiusAt,
  spreadToAccuracyPercent,
  accuracyPercentToSpread,
} from '../src/turret/fireControl';
import {
  assembleUnit,
  createDefaultUnitBlueprint,
  createSlotAssembly,
  defaultSlotFireControl,
  parseUnitBlueprint,
  serializeLocalSession,
  parseLocalSession,
  slotToTurretSpecifics,
} from '../src/unit/index';
import { WEAPON_CATALOG } from '../src/weapons/catalog';

describe('炮台规格与火力控制纯公式', () => {
  it('TurretSpecifics 携带射速/换弹/弹匣/散布并在 resolveTurretSpec 规范化', () => {
    const r = resolveTurretSpec({
      id: 'custom',
      mass: 3,
      fireInterval: 0.2,
      reloadTime: 2.4,
      magazineSize: 12.6,
      spreadDeg: 1.5,
    });
    assert.equal(r.fireInterval, 0.2);
    assert.equal(r.reloadTime, 2.4);
    assert.equal(r.magazineSize, 13, '弹匣容量取整');
    assert.equal(r.spreadDeg, 1.5);

    // 缺省值与非法限幅
    const d = resolveTurretSpec({ id: 'd', mass: 2 });
    assert.equal(d.fireInterval, DEFAULT_TURRET_FIRE_CONTROL.fireInterval);
    assert.equal(d.magazineSize, DEFAULT_TURRET_FIRE_CONTROL.magazineSize);
    const bad = resolveTurretSpec({ id: 'b', mass: 2, fireInterval: 0, magazineSize: 0.2, spreadDeg: -2 });
    assert(bad.fireInterval >= 0.01);
    assert(bad.magazineSize >= 1);
    assert(bad.spreadDeg >= 0);
  });

  it('射速、换弹与弹药容量耦合在弹匣循环周期与持续射速中', () => {
    const spec = { fireInterval: 0.2, reloadTime: 2, magazineSize: 10, spreadDeg: 1 };
    // 循环周期 = (10 - 1)*0.2 + 2 = 3.8s
    assert(Math.abs(turretFireCycleDuration(spec) - 3.8) < 1e-12);
    assert(Math.abs(turretBurstShotsPerSec(spec) - 5) < 1e-12); // 10 秒内瞬时 5 发/s
    assert(Math.abs(turretSustainedShotsPerSec(spec) - 10 / 3.8) < 1e-12);

    // 换弹越慢持续射速越低（爆发射速不变）
    const slowReload = { ...spec, reloadTime: 5 };
    assert(Math.abs(turretBurstShotsPerSec(slowReload) - turretBurstShotsPerSec(spec)) < 1e-12);
    assert(turretSustainedShotsPerSec(slowReload) < turretSustainedShotsPerSec(spec));

    // 容量越大，换弹占比越小，持续射速越接近爆发射速
    const biggerMag = { ...spec, magazineSize: 40 };
    assert(turretSustainedShotsPerSec(biggerMag) > turretSustainedShotsPerSec(spec));

    // 单发装填 N=1 时循环周期完全由换弹决定
    const single = { ...spec, magazineSize: 1 };
    assert(Math.abs(turretFireCycleDuration(single) - spec.reloadTime) < 1e-12);
  });

  it('准确度与散布互逆且单调，0 散布无偏移，散布越大偏移半径越大', () => {
    for (const acc of [0, 20, 50, 80, 100]) {
      const sp = accuracyPercentToSpread(acc);
      assert(Math.abs(spreadToAccuracyPercent(sp) - acc) < 1e-9, '准确度与散布百分比往返一致');
    }
    assert.equal(accuracyPercentToSpread(100), 0);
    assert.equal(turretDispersionRadiusAt({ spreadDeg: 0 }, 10), 0);

    // 越准（accuracy 越高）→ 散布角越小 → 10 格偏移半径越小
    const rHighAcc = turretDispersionRadiusAt({ spreadDeg: accuracyPercentToSpread(95) }, 10);
    const rLowAcc = turretDispersionRadiusAt({ spreadDeg: accuracyPercentToSpread(40) }, 10);
    assert(rHighAcc < rLowAcc);
  });
});

describe('完整单位槽位火力参数集成与记忆', () => {
  it('新建槽位默认取武器四参数基准，可独立覆盖并精确反映到 DPS 与循环', () => {
    const mgBase = WEAPON_CATALOG['machine-gun'];
    const baseSlot = createSlotAssembly('machine-gun');
    assert.equal(baseSlot.fireInterval, mgBase.fireInterval);
    assert.equal(baseSlot.reloadTime, mgBase.reloadTime);
    assert.equal(baseSlot.magazineSize, mgBase.magazineSize);
    assert.equal(baseSlot.spreadDeg, mgBase.spreadDeg);

    // 玩家微调：射速翻倍（间隔 0.05s）、容量加倍到 120、换弹延长到 4s、散布收窄到 ±0.5°
    const slot = createSlotAssembly('machine-gun', {
      fireInterval: 0.05,
      reloadTime: 4,
      magazineSize: 120,
      spreadDeg: 0.5,
    });
    const bp = createDefaultUnitBlueprint('medium-tank');
    bp.slots = [slot, createSlotAssembly('standard-cannon')];
    const unit = assembleUnit(bp);

    const s0 = unit.slots[0];
    assert(s0.firepower);
    const w = s0.firepower.weapon;
    assert.equal(w.fireInterval, 0.05);
    assert.equal(w.reloadTime, 4);
    assert.equal(w.magazineSize, 120);
    assert.equal(w.spreadDeg, 0.5);
    // 单发伤害与穿深保持武器固有值，不随射速改变
    assert.equal(w.damage, mgBase.damage);
    assert.equal(w.penetration, mgBase.penetration);

    // 爆发 DPS = 20 / 0.05 = 400；持续 DPS = 20 * 120 / (119*0.05 + 4)
    const expectedSustained = (mgBase.damage * 120) / (119 * 0.05 + 4);
    assert(Math.abs(s0.firepower.burstDps - 400) < 1e-9);
    assert(Math.abs(s0.firepower.sustainedDps - expectedSustained) < 1e-9);
    assert(Math.abs(s0.fireControl.sustainedShotsPerSec - 120 / (119 * 0.05 + 4)) < 1e-9);
    assert(Math.abs(s0.fireControl.dispersionRadiusAt10 - 10 * Math.tan((0.5 * Math.PI) / 180)) < 1e-9);

    // 武器穿透结算使用覆盖后武器对象，但伤害穿透数值不受射速影响
    const hit = unit.evaluateSlotFire(0, 72, 5);
    assert(hit && Math.abs(hit.damage - 20) < 1e-9);
  });

  it('四项参数传入炮台特异性并经过桥接完整保留', () => {
    const slot = createSlotAssembly('light-cannon', {
      fireInterval: 0.8,
      reloadTime: 2.2,
      magazineSize: 5,
      spreadDeg: 1.2,
    });
    const spec = slotToTurretSpecifics(slot);
    assert(spec);
    assert.equal(spec.fireInterval, 0.8);
    assert.equal(spec.reloadTime, 2.2);
    assert.equal(spec.magazineSize, 5);
    assert.equal(spec.spreadDeg, 1.2);

    const bp = createDefaultUnitBlueprint('light-tank');
    bp.slots = [slot];
    const unit = assembleUnit(bp);
    const tSpec = unit.slots[0].turretSpec;
    assert(tSpec, '桥接应返回炮塔规格');
    assert.equal(tSpec.fireInterval, 0.8);
    assert.equal(tSpec.reloadTime, 2.2);
    assert.equal(tSpec.magazineSize, 5);
    assert.equal(tSpec.spreadDeg, 1.2);
  });

  it('defaultSlotFireControl 给四种武器各自基准；参数可随本地记忆与 JSON 往返保存', () => {
    assert.deepEqual(defaultSlotFireControl('heavy-cannon'), {
      fireInterval: 2.7,
      reloadTime: 2.7,
      magazineSize: 1,
      spreadDeg: 0.45,
    });
    assert(defaultSlotFireControl('standard-cannon').magazineSize === 1);

    const bp = createDefaultUnitBlueprint('medium-tank');
    bp.slots = [createSlotAssembly('machine-gun', { fireInterval: 0.08, reloadTime: 3, magazineSize: 90, spreadDeg: 1.1 })];

    const localBack = parseLocalSession(
      serializeLocalSession({ blueprint: bp, targetArmorThickness: 90, editingId: null }),
    );
    assert(localBack);
    assert.equal(localBack.blueprint.slots[0]?.fireInterval, 0.08);
    assert.equal(localBack.blueprint.slots[0]?.magazineSize, 90);
    assert.equal(localBack.blueprint.slots[0]?.spreadDeg, 1.1);

    const jsonBack = parseUnitBlueprint(JSON.parse(JSON.stringify(bp)));
    assert.equal(jsonBack.slots[0]?.reloadTime, 3);
    assert.deepEqual(assembleUnit(jsonBack).summary, assembleUnit(bp).summary);
  });
});
