/**
 * 炮台蓄力音效建模与接入自动化测试
 *
 * 1. 四种武器蓄力声学档案齐全，重炮低频 / 释放权重最高；
 * 2. 蓄力循环频率随进度单调上升，释放脆响层数符合轻重武器差异；
 * 3. 声学模型零 DOM / 零 AudioContext / 零随机源；
 * 4. GameApp 已创建 ChargeAudioPlayer，并接好开始 / 更新 / 满蓄 / 释放 / 冷却结束链路。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  CHARGE_AUDIO_PROFILES,
  CHARGE_AUDIO_RECHARGE_LIFE,
  chargeAudioLoopFrequency,
  chargeAudioProfile,
  chargeAudioReleaseLayers,
} from '../src/chargeAudio';

const root = process.cwd();

describe('炮台蓄力音效建模与接入', () => {
  it('四种武器声学档案齐全，重量感与释放权重按武器递增', () => {
    for (const id of ['machine-gun', 'light-cannon', 'standard-cannon', 'heavy-cannon'] as const) {
      const profile = chargeAudioProfile(id);
      assert.equal(profile.weapon, id);
      assert(profile.timbre.length > 0);
      assert(profile.loopF0 > 0 && profile.loopF1 > profile.loopF0);
      assert(profile.noiseHz > 0 && profile.noiseQ > 0);
      assert(profile.boomF0 > profile.boomF1 && profile.boomTau > 0 && profile.boomGain > 0);
      assert(profile.blastHz > 0 && profile.blastTau > 0 && profile.blastGain > 0);
      assert(profile.ringModes.length >= 3);
      assert(profile.releaseGain > 0 && profile.loopGain > 0);
    }
    const mg = CHARGE_AUDIO_PROFILES['machine-gun'];
    const heavy = CHARGE_AUDIO_PROFILES['heavy-cannon'];
    assert(mg.loopF0 > heavy.loopF0, '机枪蓄力基频应高于重炮');
    assert(heavy.releaseGain >= CHARGE_AUDIO_PROFILES['standard-cannon'].releaseGain);
    assert(heavy.releaseGain >= CHARGE_AUDIO_PROFILES['light-cannon'].releaseGain);
    assert(heavy.boomF1 < CHARGE_AUDIO_PROFILES['machine-gun'].boomF1);
    assert(CHARGE_AUDIO_RECHARGE_LIFE > 0 && CHARGE_AUDIO_RECHARGE_LIFE < 1);
  });

  it('蓄力循环频率单调上升，释放层次按轻重武器区分', () => {
    const profile = chargeAudioProfile('standard-cannon');
    assert.equal(chargeAudioLoopFrequency(profile, 0), profile.loopF0);
    assert.equal(chargeAudioLoopFrequency(profile, 1), profile.loopF1);
    assert(chargeAudioLoopFrequency(profile, 0.5) > chargeAudioLoopFrequency(profile, 0.2));
    assert.equal(chargeAudioLoopFrequency(profile, -1), profile.loopF0);
    assert.equal(chargeAudioLoopFrequency(profile, 2), profile.loopF1);

    assert(chargeAudioReleaseLayers('machine-gun', 20) > chargeAudioReleaseLayers('heavy-cannon', 3));
    assert(chargeAudioReleaseLayers('heavy-cannon', 3) >= 3);
    assert(chargeAudioReleaseLayers('standard-cannon', 4) >= 3);
  });

  it('声学模型零 DOM / 零 AudioContext / 零随机源', () => {
    const modelSrc = fs.readFileSync(path.join(root, 'src/chargeAudio/chargeAudioModel.ts'), 'utf8');
    assert.ok(!/AudioContext|document|window|Math\.random/.test(modelSrc), '声学模型不应使用浏览器 API / 随机源');
    const indexSrc = fs.readFileSync(path.join(root, 'src/chargeAudio/index.ts'), 'utf8');
    assert.ok(indexSrc.includes("export * from './chargeAudioModel'"));
    assert.ok(indexSrc.includes("export * from './chargeAudioPlayer'"));
  });

  it('GameApp 已接入 ChargeAudioPlayer 的完整生命周期', () => {
    const gameSrc = fs.readFileSync(path.join(root, 'src/game/GameApp.ts'), 'utf8');
    for (const needle of [
      'new ChargeAudioPlayer()',
      'audio.charge.unlock()',
      'audio.charge.setMasterVolume',
      'audio.charge.startCharge',
      'audio.charge.updateCharge',
      'audio.charge.playReady',
      'audio.charge.playRelease',
      'audio.charge.playRecharged',
      'audio.charge.stopAll(true)',
      'audio?.charge.dispose()',
    ]) {
      assert(gameSrc.includes(needle), `GameApp 缺少 ${needle}`);
    }
  });
});