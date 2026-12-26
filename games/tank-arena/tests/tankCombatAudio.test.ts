/**
 * 坦克受击与核心殉爆音效自动化测试
 *
 * 覆盖：
 * 1. 受击 / 殉爆参数与时长规则（伤害缩放、核心能量与爆炸半径折算、二次殉爆次数）；
 * 2. 受击合成：跳弹清亮短促、击穿随伤害加深低频与延长时长、冲击波宽立体声；
 * 3. 核心殉爆合成：起爆冲击、能量衰减、低频占比、立体声宽度、重坦强于轻坦；
 * 4. 受击 → 殉爆全流程演示时间线与能量分布；
 * 5. 烘焙素材（public/assets/tank-combat/audio/）与 manifest 一致性；
 * 6. 模块边界（合成内核纯逻辑，无 DOM / Web Audio 引用）。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  TANK_COMBAT_AUDIO_BRIEF,
  TANK_COMBAT_CLIP_INFO,
  TANK_COMBAT_CLIP_ORDER,
  TANK_COMBAT_DEMO_DURATION,
  TANK_COMBAT_DEMO_EVENTS,
  TANK_COMBAT_SAMPLE_RATE,
  TANK_CORE_ENERGY_MAX,
  TANK_CORE_ENERGY_MIN,
  TANK_EXPLOSION_HEAVY_CORE_ENERGY,
  TANK_EXPLOSION_LIGHT_CORE_ENERGY,
  TANK_HIT_BLAST_DURATION,
  TANK_HIT_DEFLECT_DURATION,
  TANK_HIT_MAX_DAMAGE,
  analyzeTankCombatAudio,
  encodeTankCombatWav16,
  highFrequencyRatio,
  lowFrequencyRatio,
  renderTankBlastHitClip,
  renderTankCombatClip,
  renderTankCombatDemoClip,
  renderTankExplosionClip,
  renderTankHitClip,
  resolveTankExplosionParams,
  tankHitPenetrateDuration,
} from '../src/tankCombatAudio/tankCombatAudio';
import { rmsRange, peakRange } from './helpers/common';

const SR = TANK_COMBAT_SAMPLE_RATE;
const rootDir = process.cwd();

function assertFinite(clip: { left: Float32Array; right: Float32Array }, label: string): void {
  for (let i = 0; i < clip.left.length; i++) {
    assert(Number.isFinite(clip.left[i]) && Number.isFinite(clip.right[i]), `${label} 第 ${i} 采样含非有限值`);
  }
}

describe('1. 坦克受击 / 殉爆参数与时长规则', () => {
  it('击穿受击时长随伤害线性增长：0.65s @ 0 → 1.1s @ 520，越界截断', () => {
    assert.equal(TANK_HIT_MAX_DAMAGE, 520);
    assert(Math.abs(tankHitPenetrateDuration(0) - 0.65) < 1e-9);
    assert(Math.abs(tankHitPenetrateDuration(TANK_HIT_MAX_DAMAGE) - 1.1) < 1e-9);
    assert.equal(tankHitPenetrateDuration(-50), tankHitPenetrateDuration(0));
    assert.equal(tankHitPenetrateDuration(9999), tankHitPenetrateDuration(TANK_HIT_MAX_DAMAGE));
    assert(tankHitPenetrateDuration(240) > tankHitPenetrateDuration(95), '标准炮时长应大于轻炮');
    assert(tankHitPenetrateDuration(460) > tankHitPenetrateDuration(240), '重炮时长应大于标准炮');
    assert(tankHitPenetrateDuration(95) > TANK_HIT_DEFLECT_DURATION, '击穿应比跳弹更长');
  });

  it('核心殉爆参数由核心能量 / 爆炸半径折算：E 20–100 对应 2.3–3.1s 与 2–4 次二次殉爆', () => {
    assert.equal(TANK_CORE_ENERGY_MIN, 20);
    assert.equal(TANK_CORE_ENERGY_MAX, 100);

    const min = resolveTankExplosionParams({ coreEnergy: 20 });
    assert.equal(min.intensity, 0);
    assert(Math.abs(min.duration - 2.3) < 1e-9);
    assert.equal(min.cookoffCount, 2);

    const max = resolveTankExplosionParams({ coreEnergy: 100 });
    assert.equal(max.intensity, 1);
    assert(Math.abs(max.duration - 3.1) < 1e-9);
    assert.equal(max.cookoffCount, 4);

    // 越界截断
    assert.equal(resolveTankExplosionParams({ coreEnergy: 0 }).intensity, 0);
    assert.equal(resolveTankExplosionParams({ coreEnergy: 999 }).intensity, 1);

    // 二次殉爆次数阶梯：< 0.35 → 2 次；< 0.7 → 3 次；其余 4 次
    assert.equal(resolveTankExplosionParams({ coreEnergy: 45 }).cookoffCount, 2);
    assert.equal(resolveTankExplosionParams({ coreEnergy: 60 }).cookoffCount, 3);
    assert.equal(resolveTankExplosionParams({ coreEnergy: 90 }).cookoffCount, 4);

    // 轻坦 / 重坦烘焙能量
    const light = resolveTankExplosionParams({ coreEnergy: TANK_EXPLOSION_LIGHT_CORE_ENERGY });
    const heavy = resolveTankExplosionParams({ coreEnergy: TANK_EXPLOSION_HEAVY_CORE_ENERGY });
    assert(heavy.intensity > light.intensity);
    assert(heavy.duration > light.duration);
    assert(heavy.cookoffCount > light.cookoffCount);

    // 只给爆炸半径时按纯核心半径 R = 0.8 + 0.032·E（1.44–4.0 格）折算
    assert.equal(resolveTankExplosionParams({ blastRadius: 1.44 }).intensity, 0);
    assert.equal(resolveTankExplosionParams({ blastRadius: 4.0 }).intensity, 1);
    const mid = resolveTankExplosionParams({ blastRadius: 2.72 });
    assert(Math.abs(mid.intensity - 0.5) < 1e-6);
    assert(Math.abs(mid.coreEnergy - 60) < 1e-6);
    // 缺省为中等强度
    const def = resolveTankExplosionParams();
    assert.equal(def.intensity, 0.5);
    assert.equal(def.coreEnergy, 60);
  });

  it('素材索引 7 条、文件命名唯一，标定摘要与常量一致', () => {
    assert.deepEqual(
      [...TANK_COMBAT_CLIP_ORDER],
      ['hit-deflect', 'hit-penetrate-light', 'hit-penetrate-heavy', 'hit-blast', 'explosion-light', 'explosion-heavy', 'demo'],
    );
    const files = new Set<string>();
    for (const kind of TANK_COMBAT_CLIP_ORDER) {
      const info = TANK_COMBAT_CLIP_INFO[kind];
      assert.equal(info.kind, kind);
      assert(info.file.endsWith('.wav'), `${kind} 应为 WAV 素材`);
      assert(!files.has(info.file), `重复文件名 ${info.file}`);
      files.add(info.file);
      assert.equal(info.loop, false, '受击 / 殉爆均为一次性音效');
    }
    assert.equal(TANK_COMBAT_AUDIO_BRIEF.maxHitDamage, TANK_HIT_MAX_DAMAGE);
    assert.deepEqual(TANK_COMBAT_AUDIO_BRIEF.coreEnergyRange, [20, 100]);
    assert(Math.abs(TANK_COMBAT_AUDIO_BRIEF.referenceDurations.hitDeflect - TANK_HIT_DEFLECT_DURATION) < 1e-9);
    assert(Math.abs(TANK_COMBAT_AUDIO_BRIEF.referenceDurations.hitBlast - TANK_HIT_BLAST_DURATION) < 1e-9);
    assert(Math.abs(TANK_COMBAT_AUDIO_BRIEF.referenceDurations.demo - TANK_COMBAT_DEMO_DURATION) < 1e-9);
  });
});

describe('2. 坦克受击合成（跳弹 / 击穿 / 殉爆冲击波）', () => {
  it('未击穿跳弹：短促清亮，开头冲击明确、低频极少、高频过半', () => {
    const clip = renderTankHitClip({ penetrating: false, sampleRate: SR });
    assertFinite(clip, '跳弹');
    assert.equal(clip.left.length, Math.round(TANK_HIT_DEFLECT_DURATION * SR));
    assert(Math.abs(clip.duration - TANK_HIT_DEFLECT_DURATION) < 1e-9);
    const stats = analyzeTankCombatAudio(clip);
    assert(Math.abs(stats.peak - 0.78) < 1e-3, `跳弹峰值应归一化到 0.78，实际 ${stats.peak}`);
    assert(stats.rms > 0.02 && stats.rms < 0.2, `跳弹响度异常 ${stats.rms}`);
    assert(stats.lowRatio < 0.2, `跳弹低频应极少，实际 ${stats.lowRatio}`);
    assert(stats.highRatio > 0.4, `跳弹高频应过半，实际 ${stats.highRatio}`);
    assert(peakRange(clip.left, 0, 0.06) > 0.5, '跳弹开头 60ms 内应有明确撞击峰值');
    // 后半段应明显衰减
    assert(rmsRange(clip.left, 0.3, 0.5) < rmsRange(clip.left, 0, 0.1) * 0.6, '跳弹尾段应已衰减');
    // 机枪更脆：高频能量占比不低于默认跳弹
    const mg = renderTankHitClip({ penetrating: false, weaponId: 'machine-gun', sampleRate: SR });
    assert(highFrequencyRatio(mg) >= stats.highRatio, '机枪跳弹应更清脆');
  });

  it('击穿受击：时长严格等于 tankHitPenetrateDuration，重击穿比轻击穿更低频、更响、更长', () => {
    const light = renderTankHitClip({ penetrating: true, damage: 95, sampleRate: SR });
    const heavy = renderTankHitClip({ penetrating: true, damage: 460, sampleRate: SR });
    const deflect = renderTankHitClip({ penetrating: false, sampleRate: SR });
    assertFinite(light, '轻击穿');
    assertFinite(heavy, '重击穿');

    assert.equal(light.left.length, Math.round(tankHitPenetrateDuration(95) * SR));
    assert.equal(heavy.left.length, Math.round(tankHitPenetrateDuration(460) * SR));
    assert(Math.abs(light.duration - tankHitPenetrateDuration(95)) <= 1 / SR + 1e-9);
    assert(Math.abs(heavy.duration - tankHitPenetrateDuration(460)) <= 1 / SR + 1e-9);
    assert(heavy.duration > light.duration, '重击穿应更长');

    const sl = analyzeTankCombatAudio(light);
    const sh = analyzeTankCombatAudio(heavy);
    assert(Math.abs(sl.peak - 0.86) < 1e-3);
    assert(Math.abs(sh.peak - 0.86) < 1e-3);
    assert(sh.lowRatio > sl.lowRatio, `重击穿低频占比应高于轻击穿 ${sh.lowRatio} vs ${sl.lowRatio}`);
    assert(sh.rms > sl.rms, `重击穿响度应高于轻击穿 ${sh.rms} vs ${sl.rms}`);
    assert(sh.lowRatio > 0.6 && sl.lowRatio > 0.5, '击穿应以低频闷击为主');
    assert(sl.highRatio > sh.highRatio, '轻击穿应比重击穿保留更多高频脆裂');

    // 与跳弹的冷暖 / 明暗对比
    const sd = analyzeTankCombatAudio(deflect);
    assert(sd.highRatio > sh.highRatio * 2, `跳弹高频占比应显著高于重击穿 ${sd.highRatio} vs ${sh.highRatio}`);
    assert(sh.lowRatio > sd.lowRatio * 4, `重击穿低频占比应显著高于跳弹 ${sh.lowRatio} vs ${sd.lowRatio}`);
  });

  it('击穿强度随伤害连续缩放：伤害越高，低频占比与时长单调不减', () => {
    const damages = [20, 95, 240, 460, 520];
    let prevLow = -1;
    let prevDur = -1;
    for (const d of damages) {
      const clip = renderTankHitClip({ penetrating: true, damage: d, sampleRate: SR });
      const stats = analyzeTankCombatAudio(clip);
      assert(stats.lowRatio >= prevLow - 1e-6, `伤害 ${d} 低频占比不应低于更低伤害`);
      assert(clip.duration >= prevDur - 1e-9, `伤害 ${d} 时长不应短于更低伤害`);
      prevLow = stats.lowRatio;
      prevDur = clip.duration;
    }
    const low = renderTankHitClip({ penetrating: true, damage: 20, sampleRate: SR });
    const high = renderTankHitClip({ penetrating: true, damage: 520, sampleRate: SR });
    assert(analyzeTankCombatAudio(high).lowRatio > analyzeTankCombatAudio(low).lowRatio);
    assert(high.duration > low.duration);
  });

  it('殉爆冲击波：低沉闷击、立体声去相关，无弹头破甲脆裂', () => {
    const clip = renderTankBlastHitClip({ damage: 180, sampleRate: SR });
    assertFinite(clip, '冲击波');
    assert.equal(clip.left.length, Math.round(TANK_HIT_BLAST_DURATION * SR));
    const stats = analyzeTankCombatAudio(clip);
    assert(Math.abs(stats.peak - 0.84) < 1e-3);
    assert(stats.rms > 0.05, `冲击波响度偏低 ${stats.rms}`);
    assert(stats.lowRatio > 0.4, `冲击波应以低频为主，实际 ${stats.lowRatio}`);
    assert(stats.stereoCorrelation < 0.95, `冲击波立体声宽度不足 corr=${stats.stereoCorrelation}`);
    assert(peakRange(clip.left, 0, 0.12) > 0.5, '冲击波开头应有明确拍击峰值');
    assert(rmsRange(clip.left, 0.7, 0.93) < rmsRange(clip.left, 0, 0.2) * 0.5, '冲击波尾段应明显衰减');
  });
});

describe('3. 坦克核心殉爆合成', () => {
  const light = renderTankExplosionClip({ coreEnergy: TANK_EXPLOSION_LIGHT_CORE_ENERGY, sampleRate: SR });
  const heavy = renderTankExplosionClip({ coreEnergy: TANK_EXPLOSION_HEAVY_CORE_ENERGY, sampleRate: SR });

  it('轻 / 重坦殉爆时长严格匹配参数解析，重坦更长', () => {
    assertFinite(light, '轻坦殉爆');
    assertFinite(heavy, '重坦殉爆');
    const pl = resolveTankExplosionParams({ coreEnergy: TANK_EXPLOSION_LIGHT_CORE_ENERGY });
    const ph = resolveTankExplosionParams({ coreEnergy: TANK_EXPLOSION_HEAVY_CORE_ENERGY });
    assert.equal(light.left.length, Math.round(pl.duration * SR));
    assert.equal(heavy.left.length, Math.round(ph.duration * SR));
    assert(Math.abs(light.duration - pl.duration) < 1e-9);
    assert(Math.abs(heavy.duration - ph.duration) < 1e-9);
    assert(heavy.duration > light.duration);
  });

  it('起爆冲击明确、能量随时间衰减、低频厚重且立体声铺开', () => {
    for (const [name, clip, k] of [
      ['轻坦殉爆', light, 'explosion-light'],
      ['重坦殉爆', heavy, 'explosion-heavy'],
    ] as const) {
      const stats = analyzeTankCombatAudio(clip);
      assert(Math.abs(stats.peak - 0.92) < 1e-3, `${name} 峰值应归一化到 0.92，实际 ${stats.peak}`);
      assert(stats.rms > 0.04 && stats.rms < 0.4, `${name} 响度异常 ${stats.rms}`);
      assert(stats.lowRatio > 0.5, `${name} 低频占比不足 ${stats.lowRatio}`);
      assert(stats.stereoCorrelation < 0.97, `${name} 立体声宽度不足 corr=${stats.stereoCorrelation}`);
      const d = clip.duration;
      assert(peakRange(clip.left, 0, 0.15) > 0.55, `${name} 开头冲击峰值过弱`);
      const early = rmsRange(clip.left, 0, 0.6);
      const mid = rmsRange(clip.left, 0.8, 1.5);
      const tail = rmsRange(clip.left, d - 0.5, d - 0.05);
      assert(early > mid && mid > tail, `${name} 能量应随时间衰减 early=${early} mid=${mid} tail=${tail}`);
      assert(tail > 0.008, `${name} 尾音过弱 tail=${tail}`);
      // 二次殉爆存在：0.2–0.42s 窗口内仍有明显峰值
      assert(peakRange(clip.left, 0.2, 0.42) > 0.15, `${name} 缺少弹药二次殉爆峰值`);
      assert(TANK_COMBAT_CLIP_INFO[k].kind === k);
    }
  });

  it('重坦殉爆比轻坦更低沉、二次殉爆更多（1.0–1.4s 仍有弹药爆响）', () => {
    const sl = analyzeTankCombatAudio(light);
    const sh = analyzeTankCombatAudio(heavy);
    assert(sh.lowRatio > sl.lowRatio, `重坦低频占比应高于轻坦 ${sh.lowRatio} vs ${sl.lowRatio}`);
    assert(sh.rms > sl.rms, `重坦响度应高于轻坦 ${sh.rms} vs ${sl.rms}`);
    // 重坦 4 次二次殉爆（最后一次约 1.34s）；轻坦仅 2 次（最后一次约 0.45s），1.0–1.4s 窗口能量应明显更弱
    const heavyLate = peakRange(heavy.left, 1.0, 1.4);
    const lightLate = peakRange(light.left, 1.0, 1.4);
    assert(heavyLate > 0.1, `重坦 1.0–1.4s 应仍有二次殉爆峰值 ${heavyLate}`);
    assert(heavyLate > lightLate * 1.3, `重坦后期殉爆应强于轻坦 ${heavyLate} vs ${lightLate}`);
    // 重坦尾音更厚
    assert(rmsRange(heavy.left, heavy.duration - 0.5, heavy.duration - 0.05) > rmsRange(light.left, light.duration - 0.5, light.duration - 0.05));
  });

  it('按爆炸半径折算与按核心能量折算得到一致结果；固定种子逐采样可复现', () => {
    const byEnergy = renderTankExplosionClip({ coreEnergy: 60, sampleRate: SR });
    const byRadius = renderTankExplosionClip({ blastRadius: 2.72, sampleRate: SR });
    assert.equal(byEnergy.left.length, byRadius.left.length);
    assert(Math.abs(byEnergy.duration - byRadius.duration) < 1e-6);
    // 半径反推能量存在 1e-15 量级浮点误差，逐采样允许极小偏差
    for (const idx of [100, 5000, 20000, 50000]) {
      assert(Math.abs(byEnergy.left[idx] - byRadius.left[idx]) < 1e-4, `第 ${idx} 采样偏差过大`);
    }

    // 相同参数重复渲染逐采样完全一致
    const again = renderTankExplosionClip({ coreEnergy: 60, sampleRate: SR });
    for (const idx of [0, 100, 5000, 20000, 50000]) {
      assert.equal(byEnergy.left[idx], again.left[idx], `第 ${idx} 采样应逐采样可复现`);
      assert.equal(byEnergy.right[idx], again.right[idx]);
    }
  });
});

describe('4. 受击 → 殉爆全流程演示', () => {
  it('事件时间线单调递增、覆盖 5 类反馈，总时长 5.4s', () => {
    assert.equal(TANK_COMBAT_DEMO_DURATION, 5.4);
    assert.equal(TANK_COMBAT_DEMO_EVENTS.length, 5);
    assert.deepEqual(
      TANK_COMBAT_DEMO_EVENTS.map((e) => e.kind),
      ['hit-deflect', 'hit-penetrate-light', 'hit-blast', 'hit-penetrate-heavy', 'explosion-heavy'],
    );
    for (let i = 1; i < TANK_COMBAT_DEMO_EVENTS.length; i++) {
      assert(TANK_COMBAT_DEMO_EVENTS[i].t > TANK_COMBAT_DEMO_EVENTS[i - 1].t, '演示事件时间应严格递增');
    }
    const last = TANK_COMBAT_DEMO_EVENTS[TANK_COMBAT_DEMO_EVENTS.length - 1];
    assert(last.kind === 'explosion-heavy');
    assert(Math.abs(TANK_COMBAT_DEMO_DURATION - last.t - 3.1) < 1e-9, '最后殉爆应完整播完 3.1s');
  });

  it('演示音频：前段受击清晰、殉爆段峰值与尾音完整，统一入口与专用函数一致', () => {
    const demo = renderTankCombatDemoClip({ sampleRate: SR });
    assertFinite(demo, '演示');
    assert.equal(demo.left.length, Math.round(TANK_COMBAT_DEMO_DURATION * SR));
    assert(Math.abs(demo.duration - TANK_COMBAT_DEMO_DURATION) < 1e-9);
    const stats = analyzeTankCombatAudio(demo);
    assert(Math.abs(stats.peak - 0.92) < 1e-3);
    assert(stats.rms > 0.04 && stats.rms < 0.4);
    const expT = TANK_COMBAT_DEMO_EVENTS.find((e) => e.kind === 'explosion-heavy')!.t;
    assert(peakRange(demo.left, 0, expT - 0.05) > 0.4, '演示前段受击峰值过弱');
    assert(peakRange(demo.left, expT, expT + 0.15) > 0.55, '演示殉爆段峰值过弱');
    assert(rmsRange(demo.left, demo.duration - 0.45, demo.duration - 0.08) > 0.01, '演示殉爆尾音过弱');

    const viaEntry = renderTankCombatClip('demo', { sampleRate: SR });
    for (const idx of [0, 4410, 22050, 100000]) {
      assert.equal(viaEntry.left[idx], demo.left[idx], '统一入口 demo 应与专用函数逐采样一致');
    }
    // 统一入口各烘焙素材与专用渲染一致
    const deflect = renderTankCombatClip('hit-deflect', { sampleRate: SR });
    const deflectDirect = renderTankHitClip({ penetrating: false, sampleRate: SR });
    assert.equal(deflect.left[100], deflectDirect.left[100]);
    const expHeavy = renderTankCombatClip('explosion-heavy', { sampleRate: SR });
    const expHeavyDirect = renderTankExplosionClip({ coreEnergy: TANK_EXPLOSION_HEAVY_CORE_ENERGY, sampleRate: SR });
    assert.equal(expHeavy.left[100], expHeavyDirect.left[100]);
  });
});

describe('5. 烘焙素材（public/assets/tank-combat/audio/）与 manifest 一致性', () => {
  const dir = path.join(rootDir, 'public/assets/tank-combat/audio');
  const manifestPath = path.join(dir, 'tank-combat-audio-manifest.json');

  it('manifest 索引 7 个素材，质检全部通过，WAV 文件头与时长一致', () => {
    assert(fs.existsSync(manifestPath), '缺少 tank-combat-audio-manifest.json，请先运行 npm run bake:tank-combat-audio');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    assert.equal(manifest.meta.sampleRate, SR);
    assert.equal(manifest.meta.channels, 2);
    assert.equal(manifest.meta.bitDepth, 16);
    assert.equal(manifest.meta.previewPage, '/tank-combat-audio.html');
    assert.equal(manifest.meta.synthKernel, 'src/tankCombatAudio/tankCombatAudio.ts');
    assert.equal(manifest.meta.player, 'src/tankCombatAudio/tankCombatAudioPlayer.ts');
    assert.equal(manifest.meta.bakeScript, 'scripts/bake-tank-combat-audio.mjs');
    assert.deepEqual(manifest.order, [...TANK_COMBAT_CLIP_ORDER]);
    assert.deepEqual(manifest.diagnostics.failures, []);

    // 声学诊断
    assert(manifest.diagnostics.deflect.lowRatio < 0.2);
    assert(manifest.diagnostics.deflect.highRatio > 0.4);
    assert(manifest.diagnostics.penetrate.heavyLowRatio > manifest.diagnostics.penetrate.lightLowRatio);
    assert(manifest.diagnostics.penetrate.heavyRms > manifest.diagnostics.penetrate.lightRms);
    assert.equal(manifest.diagnostics.penetrate.heavyLonger, true);
    assert(manifest.diagnostics.blast.stereoCorrelation < 0.95);
    assert(manifest.diagnostics.explosionHeavy.lowRatio > manifest.diagnostics.explosionLight.lowRatio);
    assert(manifest.diagnostics.explosionHeavy.earlyRms > manifest.diagnostics.explosionHeavy.midRms);
    assert(manifest.diagnostics.explosionHeavy.midRms > manifest.diagnostics.explosionHeavy.tailRms);
    assert(manifest.diagnostics.demo.explosionPeak > 0.5);
    assert(manifest.diagnostics.demo.tailRms > 0.01);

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
      assert(info.stats.peak <= 0.95, `${info.file} 峰值过高 ${info.stats.peak}`);
      assert(info.stats.rms >= 0.02 && info.stats.rms <= 0.5, `${info.file} 响度越界 ${info.stats.rms}`);
    };

    for (const kind of TANK_COMBAT_CLIP_ORDER) {
      const entry = manifest.clips[kind];
      assert(entry, `manifest 缺少素材 ${kind}`);
      assert.equal(entry.kind, kind);
      assert.equal(entry.file, TANK_COMBAT_CLIP_INFO[kind].file);
      assert.equal(entry.loop, TANK_COMBAT_CLIP_INFO[kind].loop);
      assert(entry.duration > 0);
      checkWav(entry, kind);
    }

    // 关键时长规则
    const near = (a: number, b: number, msg: string) => assert(Math.abs(a - b) <= 1 / SR + 1e-6, msg);
    near(manifest.clips['hit-deflect'].duration, TANK_HIT_DEFLECT_DURATION, '跳弹时长不符');
    near(manifest.clips['hit-penetrate-light'].duration, tankHitPenetrateDuration(95), '轻击穿时长不符');
    near(manifest.clips['hit-penetrate-heavy'].duration, tankHitPenetrateDuration(460), '重击穿时长不符');
    near(manifest.clips['hit-blast'].duration, TANK_HIT_BLAST_DURATION, '冲击波时长不符');
    near(
      manifest.clips['explosion-light'].duration,
      resolveTankExplosionParams({ coreEnergy: TANK_EXPLOSION_LIGHT_CORE_ENERGY }).duration,
      '轻坦殉爆时长不符',
    );
    near(
      manifest.clips['explosion-heavy'].duration,
      resolveTankExplosionParams({ coreEnergy: TANK_EXPLOSION_HEAVY_CORE_ENERGY }).duration,
      '重坦殉爆时长不符',
    );
    near(manifest.clips.demo.duration, TANK_COMBAT_DEMO_DURATION, '演示时长不符');
  });

  it('WAV 编码器输出标准 44 字节头与 16-bit 立体声采样', () => {
    const clip = renderTankHitClip({ penetrating: false, sampleRate: SR });
    const bytes = encodeTankCombatWav16(clip);
    assert.equal(bytes.length, 44 + clip.left.length * 4);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    assert.equal(String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!), 'RIFF');
    assert.equal(view.getUint16(22, true), 2);
    assert.equal(view.getUint32(24, true), SR);
    assert.equal(view.getUint16(34, true), 16);
    const expected = Math.round(Math.max(-1, Math.min(1, clip.left[0]!)) * 32767);
    assert.equal(view.getInt16(44, true), expected);
  });
});

describe('6. 模块边界', () => {
  it('合成内核为纯逻辑（无 DOM / Web Audio 引用），且不依赖游戏 / 界面层', () => {
    const kernel = fs.readFileSync(path.join(rootDir, 'src/tankCombatAudio/tankCombatAudio.ts'), 'utf8');
    assert.equal(/\b(document|window)\./.test(kernel), false, 'tankCombatAudio.ts 不应操作 DOM');
    assert.equal(/new\s+AudioContext|getContext\(|requestAnimationFrame/.test(kernel), false, 'tankCombatAudio.ts 不应包含渲染或 Web Audio');
    const imports = kernel.match(/^import .*$/gm) ?? [];
    for (const line of imports) {
      assert(line.startsWith('import type '), `合成内核只允许类型导入，发现：${line}`);
    }
    assert(kernel.includes("from '../weapons/types'"), '应引用武器伤害 / 武器类型定义而非硬编码副本');

    const player = fs.readFileSync(path.join(rootDir, 'src/tankCombatAudio/tankCombatAudioPlayer.ts'), 'utf8');
    assert.equal(/\bdocument\./.test(player), false, '播放器不应操作 DOM');
    assert.equal(/from '\.\.\/game|from '\.\.\/ui/.test(player), false, '播放器不应依赖游戏 / 界面层');
  });
});
