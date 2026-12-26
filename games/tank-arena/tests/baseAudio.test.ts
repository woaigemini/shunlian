/**
 * 基地防御音效自动化测试
 *
 * 覆盖：
 * 1. 声学画像：由 BASE_SPEC / BASE_TURRET_SPEC 推导（HP 6000 / DEF 300 / 2.4s 装填 / 0.6s 锁定 / 55°/s / 18 格）；
 * 2. 时长严格对齐：acquire = acquireTime、reload = baseTurretCycleSeconds、demo = 13.0s、slew 衔接 0.6s 锁定；
 * 3. 循环无缝：idle / traverse-loop / alarm 接缝逐采样连续且具备立体声层次；
 * 4. 声学层次：固定炮座开火、跳弹 / 击穿受击强度随真实伤害缩放、重炮更低沉、终局音低频尾音；
 * 5. 演示时间线：状态函数与事件顺序（回转 → 锁定 → 开火 → 装填 → 受击 → 告急 → 被毁）；
 * 6. 烘焙素材（public/assets/base/audio/）与 manifest 一致性。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  BASE_ALARM_HP_RATIO,
  BASE_AUDIO_BRIEF,
  BASE_AUDIO_SAMPLE_RATE,
  BASE_CLIP_INFO,
  BASE_CLIP_ORDER,
  BASE_DEFENSE_ACOUSTICS,
  BASE_TURRET_ROLES,
  BASE_WALL_MATERIALS,
  analyzeBaseAudio,
  baseTurretSpecOfRole,
  baseWallMaterialSpec,
  classifyBaseHitAudio,
  classifyBaseTurretHitAudio,
  classifyBaseWallHitAudio,
  deriveBaseDefenseAcoustics,
  encodeBaseWav16,
  renderBaseAcquireCancelClip,
  renderBaseAcquireClip,
  renderBaseAlarmLoop,
  renderBaseClip,
  renderBaseDefenseDemo,
  renderBaseDestroyedClip,
  renderBaseFireClip,
  renderBaseHitClip,
  renderBaseIdleLoop,
  renderBaseReloadClip,
  renderBaseTraverseCycle,
  renderBaseTraverseLoop,
  renderBaseTraverseSlew,
  renderBaseTurretExplodeClip,
  renderBaseTurretHitClip,
  renderBaseWallExplodeClip,
  renderBaseWallHitClip,
} from '../src/baseAudio/baseAudio';
import {
  BASE_DEMO_ALARM_END,
  BASE_DEMO_ALARM_START,
  BASE_DEMO_DURATION,
  BASE_DEMO_DESTROYED_AT,
  BASE_DEMO_EVENTS,
  BASE_DEMO_HEAVY_DAMAGE,
  BASE_DEMO_SLEW_SECONDS,
  BASE_DEMO_STANDARD_DAMAGE,
  BASE_DEMO_START_HP,
  BASE_DEMO_TARGET,
  getBaseDemoState,
} from '../src/baseAudio/demoScene';
import {
  BASE_SECONDARY_TURRET_SPEC,
  BASE_SPEC,
  BASE_TURRET_SPEC,
  BASE_TURRET_WEAPON,
  baseTurretCycleSeconds,
} from '../src/base/spec';
import { WALL_BRICK, WALL_BY_ID, WALL_ICE, WALL_STEEL } from '../src/mapTerrain';
import { WEAPON_CATALOG } from '../src/weapons/catalog';
import { evaluateHit } from '../src/weapons/formulas';

import { rmsRange, peakRange } from './helpers/common';
const SR = BASE_AUDIO_SAMPLE_RATE;
const rootDir = process.cwd();

describe('1. 基地防御声学画像与素材索引', () => {
  it('声学画像严格取自 BASE_SPEC / BASE_TURRET_SPEC', () => {
    const ac = BASE_DEFENSE_ACOUSTICS;
    assert.equal(ac.maxHp, BASE_SPEC.maxHp);
    assert.equal(ac.maxHp, 3000);
    assert.equal(ac.defense, BASE_SPEC.defense);
    assert.equal(ac.defense, 300);
    assert.equal(ac.respawnDelay, BASE_SPEC.respawnDelay);
    assert.equal(ac.coreRadius, BASE_SPEC.coreRadius);
    assert.equal(ac.footprintRadius, BASE_SPEC.footprintRadius);
    assert.equal(ac.spawnApronDistance, BASE_SPEC.spawnApronDistance);
    assert.equal(ac.engagementRange, BASE_TURRET_SPEC.engagementRange);
    assert.equal(ac.engagementRange, 16);
    assert.equal(ac.traverseSpeedDegPerSec, BASE_TURRET_SPEC.traverseSpeedDegPerSec);
    assert.equal(ac.traverseSpeedDegPerSec, 55);
    assert(Math.abs(ac.traverseOmega - (55 * Math.PI) / 180) < 1e-12);
    assert.equal(ac.acquireTime, BASE_TURRET_SPEC.acquireTime);
    assert.equal(ac.acquireTime, 0.6);
    assert.equal(ac.fireToleranceDeg, BASE_TURRET_SPEC.fireToleranceDeg);
    assert.equal(ac.muzzleOffset, BASE_TURRET_SPEC.muzzleOffset);
    assert.equal(ac.cycleTime, baseTurretCycleSeconds());
    assert.equal(ac.cycleTime, 2.4);
    assert.equal(ac.caliberMm, BASE_TURRET_WEAPON.caliberMm);
    assert.equal(ac.caliberMm, 75);
    assert.equal(ac.muzzleVelocity, BASE_TURRET_WEAPON.muzzleVelocity);
    assert.equal(ac.muzzleVelocity, 34);
    assert.equal(ac.damage, 240);
    assert.equal(ac.penetration, 178);
    assert.equal(ac.recoilImpulse, BASE_TURRET_WEAPON.recoilImpulse);
    assert.equal(ac.heavyCannonDamage, 520);
    assert.equal(ac.alarmHpRatio, BASE_ALARM_HP_RATIO);
    assert.equal(ac.alarmHpRatio, 0.25);

    // 标定摘要与规格一致
    assert.equal(BASE_AUDIO_BRIEF.base.maxHp, 3000);
    assert.equal(BASE_AUDIO_BRIEF.turret.cycleSeconds, 2.4);
    assert.equal(BASE_AUDIO_BRIEF.turret.acquireTime, 0.6);
  });

  it('自定义规格可驱动声学画像（acquireTime / 装填周期跟随规格变化）', () => {
    const customTurret = {
      ...BASE_TURRET_SPEC,
      acquireTime: 0.4,
      weapon: { ...BASE_TURRET_WEAPON, reloadTime: 1.2, fireInterval: 1.2 },
    };
    const ac = deriveBaseDefenseAcoustics({ ...BASE_SPEC, maxHp: 100 }, customTurret);
    assert.equal(ac.maxHp, 100);
    assert.equal(ac.acquireTime, 0.4);
    assert.equal(ac.cycleTime, 1.2);

    const acquire = renderBaseAcquireClip({ sampleRate: SR, turretSpec: customTurret });
    assert(Math.abs(acquire.duration - 0.4) <= 1 / SR + 1e-9);
    const reload = renderBaseReloadClip({ sampleRate: SR, turretSpec: customTurret });
    assert(Math.abs(reload.duration - 1.2) <= 1 / SR + 1e-9);
  });

  it('23 个素材索引齐全、文件名唯一，统一入口可渲染全部类型', () => {
    assert.equal(BASE_CLIP_ORDER.length, 23);
    const files = new Set<string>();
    for (const kind of BASE_CLIP_ORDER) {
      const info = BASE_CLIP_INFO[kind];
      assert.equal(info.kind, kind);
      assert(info.label.length > 0 && info.drivenBy.length > 0 && info.note.length > 0);
      assert(info.file.endsWith('.wav'));
      assert(!files.has(info.file), `文件名重复：${info.file}`);
      files.add(info.file);
    }
    assert.equal(BASE_CLIP_INFO.idle.loop, true);
    assert.equal(BASE_CLIP_INFO['traverse-loop'].loop, true);
    assert.equal(BASE_CLIP_INFO.alarm.loop, true);
    assert.equal(BASE_CLIP_INFO.fire.loop, false);

    const acquire = renderBaseClip('acquire', { sampleRate: SR });
    assert(Math.abs(acquire.duration - 0.6) <= 1 / SR + 1e-9);
    const cancel = renderBaseClip('acquire-cancel', { sampleRate: SR });
    assert(cancel.duration > 0.2 && cancel.duration < 0.5);
    const fire = renderBaseClip('fire', { sampleRate: SR });
    assert(fire.duration > 1 && fire.duration <= 2.2);
    const destroyed = renderBaseClip('destroyed', { sampleRate: SR });
    assert(destroyed.duration > 3);
    const demo = renderBaseClip('demo', { sampleRate: SR });
    assert(Math.abs(demo.duration - BASE_DEMO_DURATION) <= 1 / SR + 1e-9);
  });
});

describe('2. 时长严格对齐基地规格与节拍锚点', () => {
  it('索敌锁定时长严格等于 acquireTime，锁定峰值落在结束前一刻', () => {
    const clip = renderBaseAcquireClip({ sampleRate: SR });
    assert(Math.abs(clip.duration - BASE_TURRET_SPEC.acquireTime) <= 1 / SR + 1e-9);
    assert.equal(clip.left.length, Math.round(0.6 * SR));
    const stats = analyzeBaseAudio(clip);
    assert(Math.abs(stats.peak - 0.84) < 1e-3, `峰值应归一化到 0.84，实际 ${stats.peak}`);
    assert(stats.rms > 0.04 && stats.rms < 0.4);
    const lockPeak = peakRange(clip.left, clip.duration - 0.16, clip.duration - 0.01);
    assert(lockPeak > 0.3, `锁定峰值过弱 lockPeak=${lockPeak}`);
    // 开头测距脉冲也有清晰能量（三段递进脉冲）
    const firstPulse = peakRange(clip.left, 0, 0.08);
    assert(firstPulse > 0.15, `首段测距脉冲过弱 firstPulse=${firstPulse}`);
  });

  it('自动装填时长严格等于 baseTurretCycleSeconds，闭锁声落在 2.4s 结束前一刻', () => {
    const clip = renderBaseReloadClip({ sampleRate: SR });
    assert(Math.abs(clip.duration - baseTurretCycleSeconds()) <= 1 / SR + 1e-9);
    assert.equal(clip.left.length, Math.round(2.4 * SR));
    const stats = analyzeBaseAudio(clip);
    assert(Math.abs(stats.peak - 0.82) < 1e-3);
    assert(stats.rms > 0.04 && stats.rms < 0.4);
    const lockPeak = peakRange(clip.left, clip.duration - 0.16, clip.duration - 0.01);
    assert(lockPeak > 0.3, `闭锁峰值过弱 lockPeak=${lockPeak}`);
    // 推弹电机卷链段（0.36–0.82R）有持续机械能量
    const ramRms = rmsRange(clip.left, 0.36 * 2.4 + 0.1, 0.82 * 2.4 - 0.1);
    assert(ramRms > 0.02, `推弹段能量过低 ramRms=${ramRms}`);
  });

  it('短角回转 -24° 在 0.6s 锁定完成前到位（约 0.56s）', () => {
    assert(Math.abs(BASE_DEMO_SLEW_SECONDS - 0.5564) < 0.01);
    const clip = renderBaseTraverseSlew({ sampleRate: SR, angleDeg: BASE_DEMO_TARGET.angleDeg });
    assert(Math.abs(clip.duration - (BASE_DEMO_SLEW_SECONDS + 0.36)) < 0.02);
    const stats = analyzeBaseAudio(clip);
    assert(stats.rms > 0.05, `回转段能量过低 rms=${stats.rms}`);
    // 回转结束后（尾段 0.25s）安静下来
    const tailRms = rmsRange(clip.left, clip.duration - 0.25, clip.duration - 0.02);
    const moveRms = rmsRange(clip.left, 0.12, BASE_DEMO_SLEW_SECONDS - 0.05);
    assert(tailRms < moveRms * 0.5, `回转尾段未安静 move=${moveRms} tail=${tailRms}`);
  });
});

describe('3. 循环音效无缝与立体声层次', () => {
  it('核心待机低鸣：4.0s 无缝循环、低频主导、保留立体声去相关', () => {
    const loop = renderBaseIdleLoop({ sampleRate: SR });
    assert.equal(loop.left.length, Math.round(4.0 * SR));
    const stats = analyzeBaseAudio(loop);
    assert(stats.seamJumpRatio < 2.5, `待机循环接缝不连续 seam=${stats.seamJumpRatio}`);
    assert(stats.rms > 0.08 && stats.rms < 0.4, `待机响度应在合理范围 rms=${stats.rms}`);
    assert(stats.lowRatio > 0.8, `待机应低频主导 lowRatio=${stats.lowRatio}`);
    assert(stats.stereoCorrelation > 0.5 && stats.stereoCorrelation < 0.9999, '待机应保留左右声道去相关');
    assert(Math.abs(stats.peak - 0.7) < 1e-3);
  });

  it('回转伺服循环：2.0s 无缝、满速能量明显高于半速，且两速声学不同', () => {
    const full = renderBaseTraverseLoop({ sampleRate: SR, speedFraction: 1 });
    const half = renderBaseTraverseLoop({ sampleRate: SR, speedFraction: 0.5 });
    assert.equal(full.left.length, Math.round(2.0 * SR));
    const fullStats = analyzeBaseAudio(full);
    const halfStats = analyzeBaseAudio(half);
    assert(fullStats.seamJumpRatio < 2.5, `回转循环接缝不连续 seam=${fullStats.seamJumpRatio}`);
    assert(halfStats.seamJumpRatio < 2.5);
    assert(fullStats.rms > halfStats.rms * 1.1, `满速应比半速更响 full=${fullStats.rms} half=${halfStats.rms}`);
    assert(fullStats.lowRatio > 0.5, `回转循环应偏低频机械轰鸣 lowRatio=${fullStats.lowRatio}`);
    assert.notEqual(full.left[Math.floor(0.5 * SR)], half.left[Math.floor(0.5 * SR)]);
  });

  it('回转起停动作：中段匀速能量高、结尾停稳后安静', () => {
    const cycle = renderBaseTraverseCycle({ sampleRate: SR });
    assert(Math.abs(cycle.duration - 2.9) < 0.01);
    const stats = analyzeBaseAudio(cycle);
    assert(stats.rms > 0.05 && stats.rms < 0.4);
    const holdRms = rmsRange(cycle.left, 0.9, 1.8);
    const tailRms = rmsRange(cycle.left, cycle.duration - 0.3, cycle.duration - 0.02);
    assert(holdRms > 0.05, `匀速段能量过低 holdRms=${holdRms}`);
    assert(tailRms < holdRms * 0.5, `结尾未安静 hold=${holdRms} tail=${tailRms}`);
  });

  it('耐久告急警报：1.6s 无缝循环、脉冲清晰、结尾留白接缝干净', () => {
    const loop = renderBaseAlarmLoop({ sampleRate: SR });
    assert.equal(loop.left.length, Math.round(1.6 * SR));
    const stats = analyzeBaseAudio(loop);
    assert(stats.seamJumpRatio < 2.5, `警报循环接缝不连续 seam=${stats.seamJumpRatio}`);
    assert(stats.rms > 0.1, `警报响度过低 rms=${stats.rms}`);
    assert(Math.abs(stats.peak - 0.78) < 1e-3);
    // 每个脉冲区间都有能量，1.40s 之后留白
    assert(peakRange(loop.left, 0.02, 0.28) > 0.2);
    assert(peakRange(loop.left, 0.34, 0.6) > 0.2);
    assert(peakRange(loop.left, 0.82, 1.08) > 0.2);
    assert(peakRange(loop.left, 1.14, 1.4) > 0.2);
    const silenceRms = rmsRange(loop.left, 1.46, 1.6);
    assert(silenceRms < 0.02, `警报结尾应留白 silenceRms=${silenceRms}`);
  });
});

describe('4. 开火、受击与终局声学层次', () => {
  it('固定式标准炮开火：瞬时冲击强、低频炮座共鸣足、尾音自然衰减', () => {
    const clip = renderBaseFireClip({ sampleRate: SR });
    assert(Math.abs(clip.duration - 2.0) < 1e-6);
    const stats = analyzeBaseAudio(clip);
    assert(Math.abs(stats.peak - 0.86) < 1e-3);
    assert(stats.rms > 0.03 && stats.rms < 0.3);
    assert(stats.lowRatio > 0.5, `固定炮座开火应偏低频轰鸣 lowRatio=${stats.lowRatio}`);
    const headPeak = peakRange(clip.left, 0, 0.05);
    const tailRms = rmsRange(clip.left, clip.duration - 0.25, clip.duration - 0.02);
    const bodyRms = rmsRange(clip.left, 0, 0.5);
    assert(headPeak > 0.6, `开火瞬时冲击过弱 headPeak=${headPeak}`);
    assert(tailRms < bodyRms * 0.35, `开火尾音未衰减 body=${bodyRms} tail=${tailRms}`);
  });

  it('受击分类与真实弹道结算一致：机枪跳弹、轻炮擦伤、标准炮 / 重炮击穿', () => {
    const mg = classifyBaseHitAudio('machine-gun');
    assert.equal(mg.penetrating, false);
    assert.equal(mg.damage, 0);
    assert.equal(mg.weaponId, 'machine-gun');

    const light = classifyBaseHitAudio('light-cannon');
    assert.equal(light.penetrating, true);
    assert(Math.abs(light.damage - 21.1111) < 0.01, `轻炮伤害应约 21.11，实际 ${light.damage}`);

    const std = classifyBaseHitAudio('standard-cannon');
    assert.equal(std.penetrating, true);
    assert(Math.abs(std.damage - 156.4444) < 0.01, `标准炮伤害应约 156.44，实际 ${std.damage}`);
    assert(Math.abs(BASE_DEMO_STANDARD_DAMAGE - std.damage) < 1e-9);

    const heavy = classifyBaseHitAudio('heavy-cannon');
    assert.equal(heavy.penetrating, true);
    assert.equal(heavy.damage, 520);
    assert.equal(BASE_DEMO_HEAVY_DAMAGE, 520);

    // 距离衰减：标准炮在 19 格内仍满伤、22 格开始衰减；重炮 13 格后开始衰减
    const stdInRange = classifyBaseHitAudio('standard-cannon', 19);
    assert(stdInRange.penetrating && Math.abs(stdInRange.damage - std.damage) < 0.01);
    const stdFar = classifyBaseHitAudio('standard-cannon', 22);
    assert(stdFar.penetrating && stdFar.damage < std.damage);
    const heavyFar = classifyBaseHitAudio('heavy-cannon', 20);
    assert(heavyFar.damage < heavy.damage);
  });

  it('跳弹清脆高频；击穿厚甲低沉，且重炮比标准炮更沉更响', () => {
    const deflect = renderBaseHitClip({ sampleRate: SR, penetrating: false, weaponId: 'machine-gun' });
    assert(Math.abs(deflect.duration - 0.55) < 1e-6);
    const deflectStats = analyzeBaseAudio(deflect);
    assert(Math.abs(deflectStats.peak - 0.74) < 1e-3);
    assert(deflectStats.rms > 0.02);
    assert(deflectStats.lowRatio < 0.4, `跳弹应偏高频清脆 lowRatio=${deflectStats.lowRatio}`);

    const std = renderBaseHitClip({
      sampleRate: SR,
      penetrating: true,
      damage: BASE_DEMO_STANDARD_DAMAGE,
      weaponId: 'standard-cannon',
    });
    const heavy = renderBaseHitClip({
      sampleRate: SR,
      penetrating: true,
      damage: BASE_DEMO_HEAVY_DAMAGE,
      weaponId: 'heavy-cannon',
    });
    const stdStats = analyzeBaseAudio(std);
    const heavyStats = analyzeBaseAudio(heavy);
    assert(Math.abs(std.duration - 1.5) < 1e-6);
    assert(Math.abs(heavy.duration - 1.5) < 1e-6);
    assert(Math.abs(heavyStats.peak - 0.86) < 1e-3);
    assert(heavyStats.lowRatio > stdStats.lowRatio, `重炮应更低沉 heavy=${heavyStats.lowRatio} std=${stdStats.lowRatio}`);
    assert(heavyStats.rms > stdStats.rms, `重炮应更响 heavy=${heavyStats.rms} std=${stdStats.rms}`);
    assert(heavyStats.lowRatio > 0.6, `击穿受击应偏低频厚甲闷爆 lowRatio=${heavyStats.lowRatio}`);
  });

  it('基地被毁：约 3.8s 终局音，低频殉爆起势并带长尾音', () => {
    const clip = renderBaseDestroyedClip({ sampleRate: SR });
    assert(Math.abs(clip.duration - 3.8) < 1e-6);
    const stats = analyzeBaseAudio(clip);
    assert(Math.abs(stats.peak - 0.9) < 1e-3);
    assert(stats.rms > 0.05 && stats.rms < 0.4);
    assert(stats.lowRatio > 0.6, `基地被毁应低频主导 lowRatio=${stats.lowRatio}`);
    const blastRms = rmsRange(clip.left, 0, 0.6);
    const tailRms = rmsRange(clip.left, clip.duration - 0.35, clip.duration - 0.05);
    assert(blastRms > 0.08, `主爆段能量过低 blastRms=${blastRms}`);
    assert(tailRms < blastRms * 0.4, `终局尾音应衰减 blast=${blastRms} tail=${tailRms}`);
  });
});

describe('5. 防御全流程演示时间线', () => {
  it('事件顺序严格递增并覆盖完整防御循环', () => {
    assert.equal(BASE_DEMO_DURATION, 13.0);
    let prev = -1;
    for (const ev of BASE_DEMO_EVENTS) {
      assert(ev.t >= prev, `事件时间应递增：${ev.kind}@${ev.t}`);
      prev = ev.t;
      assert(ev.label.length > 0 && ev.detail.length > 0);
    }
    const kinds = BASE_DEMO_EVENTS.map((e) => e.kind);
    for (const expected of [
      'target-enter',
      'acquire',
      'fire',
      'reload',
      'hit-deflect',
      'hit-standard',
      'hit-heavy',
      'alarm-on',
      'destroyed',
    ]) {
      assert(kinds.includes(expected as (typeof kinds)[number]), `缺少演示事件 ${expected}`);
    }
    const fires = BASE_DEMO_EVENTS.filter((e) => e.kind === 'fire').map((e) => e.t);
    assert.deepEqual(fires, [0.6, 3.0], '两次开火间隔应等于 2.4s 装填周期');
    assert.equal(fires[1] - fires[0], 2.4);
  });

  it('状态函数：回转到位、0.6s 锁定、真实扣血、跌破 25% 告急、9.0s 被毁', () => {
    const s0 = getBaseDemoState(0);
    assert.equal(s0.hp, BASE_DEMO_START_HP);
    assert.equal(s0.turretAngleDeg, 0);
    assert.equal(s0.locked, false);
    assert.equal(s0.targetPresent, true);
    assert.equal(s0.alarm, false);
    assert.equal(s0.destroyed, false);

    const sMid = getBaseDemoState(0.3);
    assert(sMid.turretAngleDeg < 0 && sMid.turretAngleDeg > BASE_DEMO_TARGET.angleDeg);
    assert.equal(sMid.locked, false);
    assert(Math.abs(sMid.lockProgress - 0.5) < 1e-9);

    const sLocked = getBaseDemoState(0.7);
    assert.equal(sLocked.locked, true);
    assert.equal(sLocked.turretAngleDeg, BASE_DEMO_TARGET.angleDeg);
    assert.equal(sLocked.lockProgress, 1);
    assert(Number.isFinite(sLocked.firingAge) && sLocked.firingAge < 0.2, '0.6s 开火后 0.7s 应处于开火余辉');

    const sIdleFire = getBaseDemoState(2.2);
    assert.equal(sIdleFire.firingAge, Number.POSITIVE_INFINITY);

    const sStd = getBaseDemoState(5.7);
    assert(Math.abs(sStd.hp - (BASE_DEMO_START_HP - BASE_DEMO_STANDARD_DAMAGE)) < 1e-6);
    assert.equal(sStd.impactKind, 'standard');
    assert(Math.abs(sStd.impactAge - 0.1) < 1e-9);

    const sHeavy = getBaseDemoState(6.6);
    assert(Math.abs(sHeavy.hp - (BASE_DEMO_START_HP - BASE_DEMO_STANDARD_DAMAGE - BASE_DEMO_HEAVY_DAMAGE)) < 1e-6);
    assert.equal(sHeavy.impactKind, 'heavy');
    assert(sHeavy.hp < BASE_SPEC.maxHp * BASE_ALARM_HP_RATIO, '重炮击穿后应跌破 25% 告急线');

    assert.equal(getBaseDemoState(BASE_DEMO_ALARM_START - 0.01).alarm, false);
    assert.equal(getBaseDemoState(BASE_DEMO_ALARM_START + 0.01).alarm, true);
    assert.equal(getBaseDemoState(BASE_DEMO_ALARM_END - 0.01).alarm, true);

    const sDestroyed = getBaseDemoState(BASE_DEMO_DESTROYED_AT + 0.1);
    assert.equal(sDestroyed.destroyed, true);
    assert.equal(sDestroyed.hp, 0);
    assert.equal(sDestroyed.alarm, false);
    assert.equal(sDestroyed.targetPresent, false);
    assert(Math.abs(sDestroyed.destroyedAge - 0.1) < 1e-9);
    assert(sDestroyed.label.includes('基地被毁'));
  });

  it('全流程演示 WAV 时长 13.0s、峰值归一且具备完整动态', () => {
    const demo = renderBaseDefenseDemo({ sampleRate: SR });
    assert(Math.abs(demo.duration - BASE_DEMO_DURATION) <= 1 / SR + 1e-9);
    const stats = analyzeBaseAudio(demo);
    assert(Math.abs(stats.peak - 0.9) < 1e-3);
    assert(stats.rms > 0.05 && stats.rms < 0.35);
    // 0.6s 开火处与 9.0s 被毁处均有明显能量
    assert(peakRange(demo.left, 0.6, 0.72) > 0.5, '演示 0.6s 开火处应出现强峰值');
    assert(rmsRange(demo.left, 9.0, 9.5) > 0.08, '演示 9.0s 基地被毁处应有殉爆能量');
  });
});

describe('6. 烘焙素材（public/assets/base/audio/）与 manifest 一致性', () => {
  const dir = path.join(rootDir, 'public/assets/base/audio');
  const manifestPath = path.join(dir, 'base-audio-manifest.json');

  it('manifest 索引 23 个素材，全部 WAV 文件头与时长一致', () => {
    assert(fs.existsSync(manifestPath), '缺少 base-audio-manifest.json，请先运行 npm run bake:base-audio');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    assert.equal(manifest.meta.sampleRate, SR);
    assert.equal(manifest.meta.previewPage, '/base-audio.html');
    assert.equal(manifest.meta.synthKernel, 'src/baseAudio/baseAudio.ts');
    assert.deepEqual(manifest.order, [...BASE_CLIP_ORDER]);
    assert.equal(manifest.diagnostics.acquireDurationOk, true);
    assert.equal(manifest.diagnostics.reloadDurationOk, true);
    assert.equal(manifest.diagnostics.demoDurationOk, true);
    assert.equal(manifest.diagnostics.loopSeamOk, true);
    assert.equal(manifest.diagnostics.turretExplodeOk, true);
    assert.equal(manifest.diagnostics.wallHitOrderOk, true);
    assert.equal(manifest.diagnostics.wallExplodeOrderOk, true);
    assert.deepEqual(manifest.diagnostics.failures, []);
    assert(manifest.diagnostics.acquireLockPeak > 0.3);
    assert(manifest.diagnostics.reloadLockPeak > 0.3);
    assert(manifest.diagnostics.heavyHit.lowRatio > manifest.diagnostics.standardHit.lowRatio);
    assert(manifest.diagnostics.heavyHit.rms > manifest.diagnostics.standardHit.rms);
    assert(manifest.diagnostics.turretHit.heavy.lowRatio > manifest.diagnostics.turretHit.standard.lowRatio);
    assert(manifest.diagnostics.turretHit.heavy.rms > manifest.diagnostics.turretHit.standard.rms);
    assert(manifest.diagnostics.turretHit.heavy.lowRatio > manifest.diagnostics.turretHit.secondaryHeavy.lowRatio);

    const checkWav = (info: { file: string; duration: number; stats: { peak: number; rms: number } }, label: string) => {
      const file = path.join(dir, info.file);
      assert(fs.existsSync(file), `${label} 缺少烘焙文件 ${info.file}`);
      const buf = fs.readFileSync(file);
      assert.equal(buf.toString('ascii', 0, 4), 'RIFF', `${info.file} 非 RIFF`);
      assert.equal(buf.toString('ascii', 8, 12), 'WAVE', `${info.file} 非 WAVE`);
      assert.equal(buf.readUInt16LE(22), 2, `${info.file} 应为立体声`);
      assert.equal(buf.readUInt32LE(24), SR, `${info.file} 采样率不符`);
      assert.equal(buf.readUInt16LE(34), 16, `${info.file} 应为 16-bit`);
      const dataBytes = buf.readUInt32LE(40);
      assert.equal(dataBytes, buf.length - 44, `${info.file} data 块长度不符`);
      const duration = dataBytes / 4 / SR;
      assert(Math.abs(duration - info.duration) <= 1 / SR + 1e-6, `${info.file} 时长与 manifest 不一致`);
      assert(info.stats.peak <= 0.92, `${info.file} 峰值过高 ${info.stats.peak}`);
      assert(info.stats.rms >= 0.008 && info.stats.rms <= 0.5, `${info.file} 响度越界 ${info.stats.rms}`);
    };

    for (const kind of BASE_CLIP_ORDER) {
      const entry = manifest.clips[kind];
      assert(entry, `manifest 缺少素材 ${kind}`);
      assert.equal(entry.kind, kind);
      assert.equal(entry.file, BASE_CLIP_INFO[kind].file);
      assert.equal(entry.loop, BASE_CLIP_INFO[kind].loop);
      checkWav(entry, kind);
    }

    // 关键时长规则
    assert(Math.abs(manifest.clips.acquire.duration - BASE_TURRET_SPEC.acquireTime) <= 1 / SR + 1e-6);
    assert(Math.abs(manifest.clips.reload.duration - baseTurretCycleSeconds()) <= 1 / SR + 1e-6);
    assert(Math.abs(manifest.clips.demo.duration - BASE_DEMO_DURATION) <= 1 / SR + 1e-6);
    assert.equal(manifest.clips.idle.duration, 4);
    assert.equal(manifest.clips.alarm.duration, 1.6);
    assert.equal(manifest.clips['traverse-loop'].duration, 2);
  });

  it('WAV 编码器输出标准 44 字节头与 16-bit 立体声采样', () => {
    const clip = renderBaseAcquireClip({ sampleRate: SR });
    const bytes = encodeBaseWav16(clip);
    assert.equal(bytes.length, 44 + clip.left.length * 4);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    assert.equal(String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!), 'RIFF');
    assert.equal(view.getUint16(22, true), 2);
    assert.equal(view.getUint32(24, true), SR);
    assert.equal(view.getUint16(34, true), 16);
    // 首采样与源数据一致（16-bit 量化）
    const expected = Math.round(Math.max(-1, Math.min(1, clip.left[0]!)) * 32767);
    assert.equal(view.getInt16(44, true), expected);
  });
});

describe('7. 模块边界与规格引用', () => {
  it('合成内核与演示时间线为纯逻辑（无 DOM / Web Audio 引用），且引用基地规格而非硬编码副本', () => {
    const kernel = fs.readFileSync(path.join(rootDir, 'src/baseAudio/baseAudio.ts'), 'utf8');
    const scene = fs.readFileSync(path.join(rootDir, 'src/baseAudio/demoScene.ts'), 'utf8');
    for (const [name, code] of [
      ['baseAudio.ts', kernel],
      ['demoScene.ts', scene],
    ] as const) {
      assert.equal(/\b(document|window)\./.test(code), false, `${name} 不应操作 DOM`);
      assert.equal(/new\s+AudioContext|getContext\(|requestAnimationFrame/.test(code), false, `${name} 不应包含渲染或 Web Audio`);
    }
    assert(kernel.includes("from '../base/spec'"), 'baseAudio.ts 应引用基地规格模块');
    assert(kernel.includes('baseTurretCycleSeconds'), 'baseAudio.ts 应使用 baseTurretCycleSeconds 推导装填时长');
    assert(kernel.includes('evaluateWeaponAgainstBase'), 'baseAudio.ts 应复用基地受击真实结算');
    assert(scene.includes('evaluateWeaponAgainstBase'), 'demoScene.ts 应复用基地受击真实结算');
    // 基地纯逻辑模块仍不包含音频
    const baseFiles = fs.readdirSync(path.join(rootDir, 'src/base')).filter((f) => f.endsWith('.ts')).sort();
    assert.deepEqual(baseFiles, ['battle.ts', 'defense.ts', 'index.ts', 'placement.ts', 'spec.ts', 'types.ts', 'walls.ts']);
  });

  it('演示标准炮 / 重炮伤害与武器目录标定一致', () => {
    assert.equal(BASE_DEMO_HEAVY_DAMAGE, WEAPON_CATALOG['heavy-cannon'].damage);
    assert(BASE_DEMO_STANDARD_DAMAGE > 150 && BASE_DEMO_STANDARD_DAMAGE < 160);
    assert.equal(BASE_DEMO_TARGET.angleDeg, -24);
    assert.equal(BASE_DEMO_TARGET.rangeCells, 12.5);
    assert(BASE_DEMO_TARGET.rangeCells <= BASE_TURRET_SPEC.engagementRange);
  });
});

const HIT_WEAPONS = ['machine-gun', 'light-cannon', 'standard-cannon', 'heavy-cannon'] as const;

describe('8. 炮塔受击 / 爆炸与基地城墙受击 / 炸毁（新增素材）', () => {
  it('炮塔规格映射与受击分类复用 evaluateHit（主塔 DEF 300 / 副塔 DEF 180）', () => {
    assert.deepEqual([...BASE_TURRET_ROLES], ['main', 'secondary']);
    assert.equal(baseTurretSpecOfRole('main').defense, BASE_TURRET_SPEC.defense);
    assert.equal(baseTurretSpecOfRole('secondary').defense, BASE_SECONDARY_TURRET_SPEC.defense);
    assert.equal(baseTurretSpecOfRole('main').maxHp, 1200);
    assert.equal(baseTurretSpecOfRole('secondary').maxHp, 500);
    assert.equal(BASE_SECONDARY_TURRET_SPEC.defense, 180);

    for (const role of BASE_TURRET_ROLES) {
      const def = baseTurretSpecOfRole(role).defense;
      for (const weaponId of HIT_WEAPONS) {
        const expected = evaluateHit(WEAPON_CATALOG[weaponId], def, { distance: 0 });
        const got = classifyBaseTurretHitAudio(role, weaponId);
        assert.equal(got.penetrating, expected.damage > 0, `${role}/${weaponId} 击穿判定不一致`);
        assert(Math.abs(got.damage - expected.damage) < 1e-9, `${role}/${weaponId} 伤害不一致`);
      }
    }
    // 主塔机枪跳弹（DEF 300）；副塔机枪可击穿（DEF 180，6.11 伤害）
    assert.equal(classifyBaseTurretHitAudio('main', 'machine-gun').penetrating, false);
    assert.equal(classifyBaseTurretHitAudio('main', 'machine-gun').damage, 0);
    const secMg = classifyBaseTurretHitAudio('secondary', 'machine-gun');
    assert.equal(secMg.penetrating, true);
    assert(Math.abs(secMg.damage - 6.1111) < 0.01, `副炮塔机枪伤害应约 6.11，实际 ${secMg.damage}`);
    // 重炮对主塔 520（3 发毁）；标准炮对副塔约 235.56（3 发毁）
    assert.equal(classifyBaseTurretHitAudio('main', 'heavy-cannon').damage, 520);
    assert(Math.abs(classifyBaseTurretHitAudio('secondary', 'standard-cannon').damage - 235.5556) < 0.01);
  });

  it('炮塔受击：跳弹高频清脆；击穿随伤害缩放；重炮更沉更响；主塔比副塔低沉', () => {
    const deflect = renderBaseTurretHitClip({ sampleRate: SR, role: 'main', penetrating: false });
    assert.equal(deflect.duration, 0.5);
    const deflectStats = analyzeBaseAudio(deflect);
    assert(Math.abs(deflectStats.peak - 0.72) < 1e-3);
    assert(deflectStats.rms > 0.02);
    assert(deflectStats.lowRatio < 0.4, `炮塔跳弹应偏高频清脆 lowRatio=${deflectStats.lowRatio}`);

    const std = renderBaseTurretHitClip({
      sampleRate: SR,
      role: 'main',
      penetrating: true,
      damage: BASE_DEMO_STANDARD_DAMAGE,
      weaponId: 'standard-cannon',
    });
    const heavy = renderBaseTurretHitClip({
      sampleRate: SR,
      role: 'main',
      penetrating: true,
      damage: BASE_DEMO_HEAVY_DAMAGE,
      weaponId: 'heavy-cannon',
    });
    const secHeavy = renderBaseTurretHitClip({
      sampleRate: SR,
      role: 'secondary',
      penetrating: true,
      damage: BASE_DEMO_HEAVY_DAMAGE,
      weaponId: 'heavy-cannon',
    });
    const secLight = renderBaseTurretHitClip({
      sampleRate: SR,
      role: 'secondary',
      penetrating: true,
      damage: 95,
      weaponId: 'light-cannon',
    });
    const stdStats = analyzeBaseAudio(std);
    const heavyStats = analyzeBaseAudio(heavy);
    const secHeavyStats = analyzeBaseAudio(secHeavy);
    const secLightStats = analyzeBaseAudio(secLight);
    assert.equal(std.duration, 1.2);
    assert(Math.abs(heavyStats.peak - 0.84) < 1e-3);
    assert(heavyStats.lowRatio > stdStats.lowRatio, `炮塔重炮应更低沉 heavy=${heavyStats.lowRatio} std=${stdStats.lowRatio}`);
    assert(heavyStats.rms > stdStats.rms, `炮塔重炮应更响 heavy=${heavyStats.rms} std=${stdStats.rms}`);
    assert(heavyStats.lowRatio > 0.6, `主炮塔重炮击穿应偏低频 lowRatio=${heavyStats.lowRatio}`);
    assert(heavyStats.lowRatio > secHeavyStats.lowRatio, `主炮塔应比副炮塔低沉 main=${heavyStats.lowRatio} sec=${secHeavyStats.lowRatio}`);
    assert(secHeavyStats.lowRatio > secLightStats.lowRatio && secHeavyStats.rms > secLightStats.rms, '副炮塔重炮应比轻炮更沉更响');
  });

  it('炮塔被摧毁爆炸：主塔比副塔更长 / 更响 / 更低频，尾音自然衰减', () => {
    const main = renderBaseTurretExplodeClip({ sampleRate: SR, role: 'main' });
    const sec = renderBaseTurretExplodeClip({ sampleRate: SR, role: 'secondary' });
    assert.equal(main.duration, 2.6);
    assert.equal(sec.duration, 1.8);
    const mainStats = analyzeBaseAudio(main);
    const secStats = analyzeBaseAudio(sec);
    assert(Math.abs(mainStats.peak - 0.9) < 1e-3);
    assert(Math.abs(secStats.peak - 0.82) < 1e-3);
    assert(mainStats.rms > secStats.rms, `主炮塔爆炸应更响 main=${mainStats.rms} sec=${secStats.rms}`);
    assert(mainStats.lowRatio > secStats.lowRatio, `主炮塔爆炸应更低频 main=${mainStats.lowRatio} sec=${secStats.lowRatio}`);
    assert(mainStats.lowRatio > 0.6);
    const mainBlast = rmsRange(main.left, 0, 0.6);
    const mainTail = rmsRange(main.left, main.duration - 0.3, main.duration - 0.05);
    assert(mainBlast > 0.06, `主炮塔爆炸主爆段能量过低 blast=${mainBlast}`);
    assert(mainTail < mainBlast * 0.4, `主炮塔爆炸尾音未衰减 blast=${mainBlast} tail=${mainTail}`);
    const secBlast = rmsRange(sec.left, 0, 0.4);
    const secTail = rmsRange(sec.left, sec.duration - 0.28, sec.duration - 0.05);
    assert(secBlast > 0.06, `副炮塔爆炸主爆段能量过低 blast=${secBlast}`);
    assert(secTail < secBlast * 0.4, `副炮塔爆炸尾音未衰减 blast=${secBlast} tail=${secTail}`);
  });

  it('基地城墙材质映射与 WALL_SPECS 一致（砖 178/520、冰 60/110、钢 178/1000）', () => {
    assert.deepEqual([...BASE_WALL_MATERIALS], ['brick', 'ice', 'steel']);
    assert.equal(baseWallMaterialSpec('brick').id, WALL_BRICK);
    assert.equal(baseWallMaterialSpec('ice').id, WALL_ICE);
    assert.equal(baseWallMaterialSpec('steel').id, WALL_STEEL);
    assert.equal(baseWallMaterialSpec('brick').defense, 178);
    assert.equal(baseWallMaterialSpec('brick').hp, 520);
    assert.equal(baseWallMaterialSpec('ice').defense, 60);
    assert.equal(baseWallMaterialSpec('ice').hp, 110);
    assert.equal(baseWallMaterialSpec('steel').defense, 178);
    assert.equal(baseWallMaterialSpec('steel').hp, 1000);
    assert.equal(WALL_BY_ID[WALL_BRICK].defense, 178);

    for (const material of BASE_WALL_MATERIALS) {
      const spec = baseWallMaterialSpec(material);
      for (const weaponId of HIT_WEAPONS) {
        const expected = evaluateHit(WEAPON_CATALOG[weaponId], spec.defense, { distance: 0 });
        const got = classifyBaseWallHitAudio(material, weaponId);
        assert.equal(got.penetrating, expected.damage > 0, `${material}/${weaponId} 击穿判定不一致`);
        assert(Math.abs(got.damage - expected.damage) < 1e-9, `${material}/${weaponId} 伤害不一致`);
      }
    }
    // 砖 / 钢：机枪单发仅约 6.3 伤害；冰壁：机枪 20 伤害满穿
    assert(classifyBaseWallHitAudio('brick', 'machine-gun').damage < 8);
    assert(classifyBaseWallHitAudio('steel', 'machine-gun').damage < 8);
    assert.equal(classifyBaseWallHitAudio('ice', 'machine-gun').damage, 20);
    // 标准炮 240 满穿三种材质
    for (const material of BASE_WALL_MATERIALS) {
      assert.equal(classifyBaseWallHitAudio(material, 'standard-cannon').damage, 240);
    }
  });

  it('城墙受击：冰最亮最短、砖居中、钢最沉最长；重炮比标准炮更沉更响；跳弹更亮', () => {
    const brick = renderBaseWallHitClip({ sampleRate: SR, material: 'brick', penetrating: true, damage: 520 });
    const ice = renderBaseWallHitClip({ sampleRate: SR, material: 'ice', penetrating: true, damage: 520 });
    const steel = renderBaseWallHitClip({ sampleRate: SR, material: 'steel', penetrating: true, damage: 520 });
    const iceStats = analyzeBaseAudio(ice);
    const brickStats = analyzeBaseAudio(brick);
    const steelStats = analyzeBaseAudio(steel);
    assert.equal(ice.duration, 0.46);
    assert.equal(brick.duration, 0.6);
    assert.equal(steel.duration, 0.7);
    assert(Math.abs(iceStats.peak - 0.82) < 1e-3);
    assert(Math.abs(brickStats.peak - 0.84) < 1e-3);
    assert(Math.abs(steelStats.peak - 0.86) < 1e-3);
    assert(
      iceStats.lowRatio < brickStats.lowRatio && brickStats.lowRatio < steelStats.lowRatio,
      `城墙受击低频占比应按 冰 < 砖 < 钢：${iceStats.lowRatio} / ${brickStats.lowRatio} / ${steelStats.lowRatio}`,
    );
    assert(iceStats.lowRatio < 0.1, `冰壁受击应最亮 lowRatio=${iceStats.lowRatio}`);
    assert(steelStats.lowRatio > 0.6, `钢墙受击应偏低频 lowRatio=${steelStats.lowRatio}`);
    assert(steelStats.rms > brickStats.rms && brickStats.rms > iceStats.rms, '城墙受击响度应按 冰 < 砖 < 钢');

    const brickStd = renderBaseWallHitClip({
      sampleRate: SR,
      material: 'brick',
      penetrating: true,
      damage: BASE_DEMO_STANDARD_DAMAGE,
      weaponId: 'standard-cannon',
    });
    const brickHeavy = renderBaseWallHitClip({
      sampleRate: SR,
      material: 'brick',
      penetrating: true,
      damage: BASE_DEMO_HEAVY_DAMAGE,
      weaponId: 'heavy-cannon',
    });
    const brickStdStats = analyzeBaseAudio(brickStd);
    const brickHeavyStats = analyzeBaseAudio(brickHeavy);
    assert(brickHeavyStats.lowRatio > brickStdStats.lowRatio, '砖墙重炮受击应更低沉');
    assert(brickHeavyStats.rms > brickStdStats.rms, '砖墙重炮受击应更响');

    // 砖墙跳弹（超射程未击穿）：短促、更亮、更轻
    const deflect = renderBaseWallHitClip({ sampleRate: SR, material: 'brick', penetrating: false });
    assert.equal(deflect.duration, 0.36);
    const deflectStats = analyzeBaseAudio(deflect);
    assert(Math.abs(deflectStats.peak - 0.68) < 1e-3);
    assert(deflectStats.lowRatio < brickStats.lowRatio, '城墙跳弹应比击穿更亮');
  });

  it('城墙炸毁：冰 1.1s → 砖 1.4s → 钢 1.9s，低频与响度递增，尾音衰减', () => {
    const brick = renderBaseWallExplodeClip({ sampleRate: SR, material: 'brick' });
    const ice = renderBaseWallExplodeClip({ sampleRate: SR, material: 'ice' });
    const steel = renderBaseWallExplodeClip({ sampleRate: SR, material: 'steel' });
    const iceStats = analyzeBaseAudio(ice);
    const brickStats = analyzeBaseAudio(brick);
    const steelStats = analyzeBaseAudio(steel);
    assert.equal(ice.duration, 1.1);
    assert.equal(brick.duration, 1.4);
    assert.equal(steel.duration, 1.9);
    assert(Math.abs(iceStats.peak - 0.84) < 1e-3);
    assert(Math.abs(brickStats.peak - 0.88) < 1e-3);
    assert(Math.abs(steelStats.peak - 0.92) < 1e-3);
    assert(
      iceStats.lowRatio < brickStats.lowRatio && brickStats.lowRatio < steelStats.lowRatio,
      `城墙炸毁低频占比应按 冰 < 砖 < 钢：${iceStats.lowRatio} / ${brickStats.lowRatio} / ${steelStats.lowRatio}`,
    );
    assert(iceStats.rms < brickStats.rms && brickStats.rms < steelStats.rms, '城墙炸毁响度应按 冰 < 砖 < 钢');
    const steelBlast = rmsRange(steel.left, 0, 0.6);
    const steelTail = rmsRange(steel.left, steel.duration - 0.3, steel.duration - 0.05);
    assert(steelBlast > 0.08, `钢墙炸毁主爆段能量过低 blast=${steelBlast}`);
    assert(steelTail < steelBlast * 0.4, `钢墙炸毁尾音未衰减 blast=${steelBlast} tail=${steelTail}`);
  });

  it('统一渲染入口可渲染全部新增素材，时长与独立函数一致', () => {
    const expected: ReadonlyArray<readonly [string, number]> = [
      ['turret-hit-deflect', 0.5],
      ['turret-hit-penetrate', 1.2],
      ['turret-explode-main', 2.6],
      ['turret-explode-secondary', 1.8],
      ['wall-hit-brick', 0.6],
      ['wall-hit-ice', 0.46],
      ['wall-hit-steel', 0.7],
      ['wall-explode-brick', 1.4],
      ['wall-explode-ice', 1.1],
      ['wall-explode-steel', 1.9],
    ];
    for (const [kind, dur] of expected) {
      const clip = renderBaseClip(kind as (typeof BASE_CLIP_ORDER)[number], { sampleRate: SR });
      assert(Math.abs(clip.duration - dur) < 1e-6, `${kind} 时长应为 ${dur}，实际 ${clip.duration}`);
    }
  });
});

describe('9. 破坏类音效去杂音（纯确定性声源）', () => {
  it('核心受击 / 炮塔 / 城墙 / 基地被毁渲染段不调用 noise / clank / 随机数', () => {
    const kernel = fs.readFileSync(path.join(rootDir, 'src/baseAudio/baseAudio.ts'), 'utf8');
    const hitSection = kernel.slice(
      kernel.indexOf('function renderBaseDeflectHit'),
      kernel.indexOf('/* ───────────────────────── 7. 耐久告急警报'),
    );
    const destroyedSection = kernel.slice(
      kernel.indexOf('export function renderBaseDestroyedClip'),
      kernel.indexOf('/* ───────────────────────── 9. 防御全流程演示'),
    );
    for (const [name, section] of [
      ['受击 / 炮塔 / 城墙段', hitSection],
      ['基地被毁段', destroyedSection],
    ] as const) {
      assert(section.length > 1000, `${name} 源码切片失败`);
      assert.equal(/pool\.noise\(/.test(section), false, `${name} 不应包含随机噪声层`);
      assert.equal(/pool\.clank\(/.test(section), false, `${name} 不应包含随机砂砾模态 burst`);
      assert.equal(/mulberry32|rng\(/.test(section), false, `${name} 不应使用随机数`);
    }
  });
});
