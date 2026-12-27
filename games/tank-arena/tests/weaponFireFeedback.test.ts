/**
 * 武器开炮机械反馈状态机自动化测试
 *
 * 纯逻辑测试（Node 环境，不依赖 DOM / Canvas）：
 * 1. 四种武器击发瞬间产生后坐、炮口焰、膛温、膛内余温与抛壳，随后能完全静止；
 * 2. 供弹拨轮 / 四膛转轮 / 装填棘轮 / 装弹链轮按击发次数步进到对应齿位；
 * 3. 单发装填炮的装填过程：开膛 → 推弹入膛 → 闭膛锁紧，闭膛阶段弹体留在膛内不回退；
 * 4. 机枪连发：枪机往复、身管热积累与多枚弹壳同时存在；
 * 5. 外部装填同步（setReloadState）与交还内部管理；
 * 6. 复位与开炮反馈模块零外部目录依赖。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { WEAPON_CATALOG, WEAPON_ORDER } from '../src/weapons/catalog';
import { createFireFeedbackController, type WeaponFireFeedback } from '../src/weapons/fireFeedback';
import type { WeaponKind } from '../src/weapons/types';

const root = process.cwd();
const STEP = 1 / 60;

/** 以固定 60fps 步长推进若干秒并返回最后一次快照 */
function advance(controller: WeaponFireFeedback, seconds: number) {
  let state = controller.update(0);
  const frames = Math.round(seconds / STEP);
  for (let i = 0; i < frames; i++) state = controller.update(STEP);
  return state;
}

describe('武器开炮机械反馈', () => {
  it('四种武器击发瞬间都会产生后坐、炮口焰、膛温、膛内余温与抛壳，随后完全静止', () => {
    for (const id of WEAPON_ORDER) {
      const c = createFireFeedbackController(id);
      assert.equal(c.isSettled(), true, `${id} 初始应处于静止`);

      c.onShot();
      const s = advance(c, 0.03);
      assert.equal(s.shotsFired, 1);
      assert(s.muzzleFlash > 0.2, `${id} 击发后炮口焰应明显`);
      assert(s.recoil > 0.05, `${id} 击发后应产生后坐`);
      assert(s.heatLevel > 0.01, `${id} 击发后膛温应上升`);
      assert(s.chamberGlow > 0.1, `${id} 击发后膛内应有余温`);
      assert.equal(s.casings.length, 1, `${id} 击发应抛出一枚弹壳`);
      assert.equal(c.isSettled(), false, `${id} 击发后不应处于静止`);

      // 足够时间后：后坐回弹、炮口焰熄灭、弹壳消散、装填完成，回到静止
      advance(c, 6);
      assert.equal(c.isSettled(), true, `${id} 6 秒后应完全静止`);
    }
  });

  it('供弹拨轮 / 四膛转轮 / 装填棘轮 / 装弹链轮按击发步进到对应齿位', () => {
    const mg = createFireFeedbackController('machine-gun');
    for (let i = 0; i < 3; i++) {
      mg.onShot();
      advance(mg, 0.2);
    }
    let s = advance(mg, 0.5);
    assert(Math.abs(s.feedWheelAngle - 3 * (Math.PI / 3)) < 0.02, '机枪拨弹轮每发步进 60°');

    const light = createFireFeedbackController('light-cannon');
    light.onShot();
    s = advance(light, 0.6);
    assert(Math.abs(s.feedWheelAngle - Math.PI / 2) < 0.02, '轻炮四膛转轮每发步进 90°');

    for (const id of ['standard-cannon', 'heavy-cannon'] as WeaponKind[]) {
      const c = createFireFeedbackController(id);
      c.onShot();
      s = advance(c, 0.6);
      assert(Math.abs(s.feedWheelAngle - Math.PI / 4) < 0.02, `${id} 每发步进 45°`);
    }
  });

  it('单发装填炮：开膛装填时弹体推入，闭膛阶段弹体留在膛内不再退出', () => {
    for (const id of ['standard-cannon', 'heavy-cannon'] as WeaponKind[]) {
      const reloadTime = WEAPON_CATALOG[id].reloadTime;
      const c = createFireFeedbackController(id);
      c.onShot();

      let s = c.update(0);
      assert.equal(s.isReloading, true, `${id} 单发击发后应立即进入装填`);

      let maxBreech = 0;
      let closingLoad = 1;
      let sawClosing = false;
      const frames = Math.ceil((reloadTime + 1.2) / STEP);
      for (let i = 0; i < frames; i++) {
        s = c.update(STEP);
        maxBreech = Math.max(maxBreech, s.breechOpen);
        if (s.isReloading && s.reloadProgress > 0.86 && s.reloadProgress < 0.99) {
          sawClosing = true;
          closingLoad = Math.min(closingLoad, s.chamberLoad);
        }
      }
      assert(maxBreech > 0.9, `${id} 装填期间炮闩应完全打开`);
      assert(sawClosing, `${id} 应能观察到闭膛阶段`);
      assert(closingLoad > 0.9, `${id} 闭膛阶段弹体应留在膛内（不应回退）`);
      assert.equal(s.isReloading, false, `${id} 装填应按时结束`);
      assert(s.breechOpen < 0.02, `${id} 装填结束后炮闩应闭合`);
    }
  });

  it('机枪连发：枪机往复、身管热积累、拨轮连续步进且多枚弹壳同时飞散', () => {
    const c = createFireFeedbackController('machine-gun');
    for (let i = 0; i < 8; i++) {
      c.onShot();
      advance(c, WEAPON_CATALOG['machine-gun'].fireInterval);
    }
    const s = c.update(0);
    assert.equal(s.shotsFired, 8);
    assert(s.heatLevel > 0.2, '连射后身管应明显积热');
    assert(s.casings.length >= 4, '连射期间应有多枚弹壳同时飞散');
    assert(s.recoil > 0.05, '连射期间后坐应持续存在');
    assert.equal(s.isReloading, false, '60 发弹链未打空不应进入装填');

    const settled = advance(c, 1.2);
    assert(Math.abs(settled.feedWheelAngle - 8 * (Math.PI / 3)) < 0.02, '8 发后拨弹轮应累计转位 8 × 60°');
  });

  it('换弹开始与完成瞬间产生轻微机械顿挫（后坐小脉冲），但不改变装填节奏', () => {
    const c = createFireFeedbackController('standard-cannon');
    c.setReloadState({ active: true, progress: 0 });
    let s = c.update(STEP);
    assert.equal(s.isReloading, true);
    assert(s.recoil > 0.005, '换弹开始应有一次轻微后坐顿挫（有落点）');

    // 装填中段推进（外部同步）：顿挫应快速衰减，不持续影响武器姿态
    const recoilPeak = s.recoil;
    s = advance(c, 0.8);
    assert(s.recoil < recoilPeak * 0.5, '换弹顿挫应快速衰减');

    // 完成瞬间：再给一次更小的上膛回弹 + 闭锁闪光（美术层）
    c.setReloadState({ active: false, progress: 1 });
    s = c.update(STEP);
    assert.equal(s.isReloading, false);
    assert(s.recoil > 0.003, '换弹完成应有一次上膛回弹顿挫');
    assert((s.reloadFlash ?? 0) > 0.5, '换弹完成应触发一次闭锁闪光');
    s = advance(c, 0.5);
    assert((s.reloadFlash ?? 0) < 0.05, '闭锁闪光应快速衰减');
  });

  it('外部装填同步：装填期间舱盖开启、供弹机构持续进给，交还内部管理后收尾', () => {
    const c = createFireFeedbackController('machine-gun');
    c.setReloadState({ active: true, progress: 0 });
    advance(c, 0.5);
    let s = advance(c, 0.5);
    assert.equal(s.isReloading, true);
    assert(s.breechOpen > 0.5, '弹链装填时舱盖应开启到 0.65 附近');
    const wheelBefore = s.feedWheelAngle;

    s = advance(c, 0.5);
    assert(s.feedWheelAngle > wheelBefore + 0.5, '装填期间供弹机构应持续进给');

    c.setReloadState({ active: false, progress: 1 });
    c.setReloadState(null);
    s = advance(c, 1.5);
    assert.equal(s.isReloading, false, '外部装填结束后交还内部管理不应重跑整轮装填');
    assert(s.breechOpen < 0.05, '交还后舱盖应闭合');

    // 交还内部管理后再次击发，单发炮应恢复自动装填
    const cannon = createFireFeedbackController('standard-cannon');
    cannon.setReloadState({ active: true, progress: 0 });
    advance(cannon, 0.2);
    cannon.setReloadState(null);
    cannon.onShot();
    s = cannon.update(0);
    assert.equal(s.isReloading, true, '交还内部管理后击发应恢复内部装填计时');
  });

  it('reset 清空全部反馈状态并回到静止', () => {
    const c = createFireFeedbackController('heavy-cannon');
    c.onShot();
    advance(c, 0.4);
    c.reset();
    const s = c.update(0);
    assert.equal(s.shotsFired, 0);
    assert.equal(s.recoil, 0);
    assert.equal(s.muzzleFlash, 0);
    assert.equal(s.heatLevel, 0);
    assert.equal(s.chamberGlow, 0);
    assert.equal(s.breechOpen, 0);
    assert.equal(s.boltCycle, 0);
    assert.equal(s.feedWheelAngle, 0);
    assert.equal(s.casings.length, 0);
    assert.equal(s.isReloading, false);
    assert.equal(s.chamberLoad, 1);
    assert.equal(c.isSettled(), true);
  });

  it('开炮反馈模块保持零外部目录依赖且被统一出口导出', () => {
    const wDir = path.join(root, 'src/weapons');
    for (const f of ['fireFeedback.ts', 'weaponFireTexture.ts']) {
      const code = fs.readFileSync(path.join(wDir, f), 'utf8');
      for (const match of code.matchAll(/from\s*['"]([^'"]+)['"]/g)) {
        assert(match[1].startsWith('./'), `${f} 不应外部 import ${match[1]}`);
      }
      assert(!/bounce|ricochet/i.test(code));
    }
    const indexCode = fs.readFileSync(path.join(wDir, 'index.ts'), 'utf8');
    assert(indexCode.includes("export * from './fireFeedback'"));
    assert(indexCode.includes("export * from './weaponFireTexture'"));
  });
});
