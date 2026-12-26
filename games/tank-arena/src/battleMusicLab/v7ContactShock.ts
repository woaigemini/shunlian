/**
 * 战斗音乐重设计 V7「惊魂遭遇 / Contact Shock」（前两段循环版）
 * 恐怖惊悚 · 管弦混合 · 108 BPM · D 小调 · 8 小节 4/4
 *
 * 只保留原第一、二段并循环：
 *   A（0–3）死寂潜伏：超低持续音 + 心跳底鼓 + 秒针边击 + 失谐玻璃簇 + 声呐 FM 点音，压低音量；
 *   ⚡（4–7）遭遇惊吓：第 5 小节第 1 拍惊吓重击炸出（Sub Boom / 双吊镲 / 双铁砧 /
 *              D–bE–Ab–A 不协和铜管簇 / 滑音尖啸 / 高频 FM 嘶鸣），随后警报脉冲、军鼓滚奏、
 *              嘶吼失真低音与脉动底鼓把惊魂未定推向交火，最后平稳接回潜伏。
 * 已删去两处突兀的 Riser 收尾推进：第一段末尾惊吓音出来之前的渐强 Riser，
 * 以及原第二段末尾用于衔接第三段的 Riser、十六分底鼓加花与整小节军鼓滚奏。
 * 音高调制由 index.ts 统一按段落施加。
 */

import { StereoMix } from './dsp';
import { getBattleVariantMeta } from './meta';
import { m, makeClock, timeAtBeat, timeAtStep } from './score';
import {
  addAnvil,
  addCrash,
  addKick,
  addRim,
  addRiser,
  addSnare,
  addSubBoom,
  addTaiko,
} from './drums';
import { addBass, addFmBell, addLead } from './synth';
import { addBrass, addPad } from './ensemble';
import { applyPingPongDelay, applyReverb, finalizeLoop } from './effects';
import { playBassRiff, type BassRiffStep } from './riffs';

export function renderContactShock(sr: number): {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
} {
  const meta = getBattleVariantMeta('contact-shock');
  const clock = makeClock(meta.bpm, meta.bars, meta.beatsPerBar, sr);
  const loop = clock.loopSamples;
  const bs = clock.beatSec;
  const mix = new StereoMix(loop, sr);
  const fxBus = new StereoMix(loop, sr);
  const at = (bar: number, beat = 0): number => timeAtBeat(clock, bar, beat);
  const st = (bar: number, step: number): number => timeAtStep(clock, bar, step);
  const shockBar = meta.contactShockBar ?? 4;
  const shockT = at(shockBar, 0);

  /* ═════════ A 段（0–3 小节）：死寂潜伏 ═════════ */
  // 超低持续音（D 踏板 + 末两小节渗入 b2 阴影）
  for (let bar = 0; bar < 4; bar += 1) {
    addBass(mix, at(bar, 0), 4 * bs - 0.12, m('D2'), 0.86, {
      style: 'sub',
      gain: 0.17,
      attack: 0.32,
      release: 0.4,
    });
    if (bar >= 2) {
      addBass(mix, at(bar, 0), 4 * bs - 0.12, m('Eb2'), 0.5 + (bar - 2) * 0.16, {
        style: 'sub',
        gain: 0.09,
        attack: 0.6,
        release: 0.45,
      });
    }
  }
  // 失谐玻璃簇（D–bE–Ab 三全音阴影）
  addPad(mix, at(0, 0), 8 * bs - 0.1, [m('D4'), m('Eb4'), m('Ab4')], 0.6, {
    wave: 'glass',
    gain: 0.06,
    cutoff: 640,
    attack: 0.7,
    release: 0.5,
    detune: 11,
    spread: 0.95,
    sub: 0,
    lfoRate: 0.17,
    lfoDepth: 0.4,
  });
  addPad(mix, at(2, 0), 8 * bs - 0.1, [m('D4'), m('Eb4'), m('A4')], 0.72, {
    wave: 'glass',
    gain: 0.068,
    cutoff: 720,
    attack: 0.6,
    release: 0.45,
    detune: 13,
    spread: 0.95,
    sub: 0,
    lfoRate: 0.23,
    lfoDepth: 0.45,
  });

  // 心跳底鼓（lub-dub）+ 秒针边击
  for (let bar = 0; bar < 4; bar += 1) {
    const gainUp = bar >= 2 ? 1.12 : 1;
    addKick(mix, st(bar, 0), {
      gain: 0.26 * gainUp,
      f0: 92,
      f1: 42,
      pitchDecay: 0.05,
      decay: 0.2,
      click: 0.06,
      drive: 1.15,
      seed: 9100 + bar * 16,
    });
    addKick(mix, st(bar, 3), {
      gain: 0.17 * gainUp,
      f0: 84,
      f1: 40,
      pitchDecay: 0.05,
      decay: 0.18,
      click: 0.04,
      drive: 1.1,
      seed: 9120 + bar * 16 + 3,
    });
    for (const step of [0, 4, 8, 12]) {
      // 循环起点不敲边击，避免首采样出现突兀的噪声瞬态，让接缝更平滑
      if (bar === 0 && step === 0) continue;
      const accent = step === 4 || step === 12;
      addRim(mix, st(bar, step), {
        gain: accent ? 0.1 : 0.06,
        freq: accent ? 1880 : 1720,
        decay: 0.03,
        pan: step % 8 === 0 ? -0.32 : 0.32,
        seed: 9200 + bar * 16 + step,
      });
    }
    if (bar >= 2) {
      for (const step of [2, 6, 10, 14]) {
        addRim(mix, st(bar, step), {
          gain: 0.045,
          freq: 2040,
          decay: 0.02,
          pan: step % 4 === 0 ? 0.24 : -0.24,
          seed: 9250 + bar * 16 + step,
        });
      }
    }
  }
  // 远处声呐般 FM 点音（不协和、忽远忽近）
  const sonar: Array<[number, number, number, number]> = [
    [0, 6, 81, 0.058],
    [1, 10, 82, 0.062],
    [2, 4, 80, 0.066],
    [3, 0, 81, 0.07],
    [3, 8, 86, 0.075],
    [3, 12, 87, 0.08],
  ];
  for (const [bar, step, midi, gain] of sonar) {
    addFmBell(fxBus, st(bar, step), 1.2 * bs, midi, 0.72, {
      gain,
      ratio: 4.01,
      index: 2.8,
      indexDecay: 0.2,
      decay: 1.05,
      attack: 0.006,
      release: 0.55,
      detune: 9,
      spread: 0.6,
      sub: 0,
      pan: step % 8 === 0 ? -0.28 : 0.28,
    });
  }
  // 第一段末尾惊吓音出来之前的渐强 Riser 已删去，避免惊吓前出现突兀的上扬推进

  /* ═════════ ⚡ 段（4–7 小节）：遭遇惊吓 ═════════ */
  // 惊吓重击：Sub Boom + 双吊镲 + 双铁砧 + D–bE–Ab–A 不协和铜管簇 + 滑音尖啸
  addSubBoom(mix, shockT, { gain: 1.0, f0: 88, f1: 27, decay: 0.9, pitchDecay: 0.13, drive: 1.7 });
  addCrash(mix, shockT, { gain: 0.46, decay: 1.5, tone: 1.12, pan: -0.2, seed: 9401 });
  addCrash(mix, shockT + 0.012, { gain: 0.36, decay: 1.4, tone: 1.22, pan: 0.2, seed: 9402 });
  addAnvil(mix, shockT, { gain: 0.4, base: 760, decay: 0.65, pan: -0.34, seed: 9410 });
  addAnvil(mix, shockT + 0.022, { gain: 0.3, base: 520, decay: 0.55, pan: 0.34, seed: 9411 });
  addBrass(mix, shockT, 1.8 * bs, [m('D4'), m('Eb4'), m('Ab4'), m('A4')], 1, {
    gain: 0.44,
    cutoff: 1900,
    bright: 1.25,
    attack: 0.006,
    decay: 0.32,
    sustain: 0.55,
    release: 0.5,
    subOctave: 0.4,
    spread: 0.78,
    vibrato: 0,
    drive: 1.9,
  });
  addBrass(mix, shockT, 1.4 * bs, [m('D5'), m('Eb5'), m('Ab5'), m('A5')], 1, {
    gain: 0.21,
    cutoff: 2500,
    bright: 1.3,
    attack: 0.005,
    decay: 0.26,
    sustain: 0.42,
    release: 0.42,
    spread: 0.82,
    vibrato: 0,
    drive: 1.9,
  });
  // 滑音尖啸（上扬噪声 + 高频 FM 金属嘶鸣）
  addRiser(mix, shockT, 1.6 * bs, { gain: 0.34, fc0: 1400, fc1: 8600, toneHz: 940, curve: 0.7, seed: 9420 });
  addFmBell(fxBus, shockT, 0.5 * bs, 93, 0.95, {
    gain: 0.11,
    ratio: 4.71,
    index: 6.5,
    indexDecay: 0.08,
    decay: 0.32,
    attack: 0.002,
    release: 0.26,
    detune: 14,
    spread: 0.8,
    sub: 0,
  });
  addFmBell(fxBus, shockT + 0.008, 0.45 * bs, 99, 0.9, {
    gain: 0.085,
    ratio: 4.31,
    index: 5.8,
    indexDecay: 0.07,
    decay: 0.28,
    attack: 0.002,
    release: 0.24,
    detune: 16,
    spread: 0.85,
    sub: 0,
    pan: 0.2,
  });

  // 惊魂未定 → 交火：警报脉冲（D5 ↔ Ab5）+ 十六分脉动底鼓 + 嘶吼低音
  const alarmOpts = {
    style: 'pulse' as const,
    gain: 0.15,
    attack: 0.004,
    decay: 0.12,
    sustain: 0.32,
    release: 0.08,
    cutoff: 1650,
    envAmt: 900,
    envDecay: 0.09,
    drive: 1.45,
    detune: 8,
    spread: 0.5,
    vibrato: 0,
    pulse: 0.55,
    octaveBlend: 0.16,
  };
  const alarmStep = (bar: number, step: number, midi: number, vel: number, gain: number): void => {
    addLead(fxBus, st(bar, step), 0.22 * bs, midi, vel, { ...alarmOpts, gain });
  };
  // 惊吓点后第一小节：先留 1.5 拍余震，再从第 2 拍后半切入警报
  for (const step of [10, 12, 14]) {
    alarmStep(shockBar, step, step % 4 === 2 ? m('D5') : m('Ab5'), 0.84, 0.13);
  }
  for (let bar = 5; bar < 8; bar += 1) {
    const gain = bar === 5 ? 0.15 : bar === 6 ? 0.16 : 0.17;
    for (let step = 0; step < 16; step += 2) {
      const high = (step / 2) % 2 === 1;
      alarmStep(bar, step, high ? m('Ab5') : m('D5'), high ? 0.72 : 0.95, gain);
    }
  }
  // 警报低八度叠一条，增加厚度
  for (let bar = 6; bar < 8; bar += 1) {
    for (let step = 0; step < 16; step += 4) {
      addLead(fxBus, st(bar, step), 0.3 * bs, m('D4'), 0.8, { ...alarmOpts, gain: 0.085, pulse: 0.4 });
    }
  }

  // 过渡段鼓组：脉动底鼓 + 太鼓（已删去末尾 16 分底鼓加花、整小节军鼓滚奏与 Riser）
  for (let bar = 5; bar < 8; bar += 1) {
    const steps = bar === 5 ? [0, 4, 8, 12] : [0, 2, 4, 6, 8, 10, 12, 14];
    for (const step of steps) {
      addKick(mix, st(bar, step), {
        gain: step % 4 === 0 ? 0.52 : 0.38,
        f0: 132,
        f1: 46,
        pitchDecay: 0.036,
        decay: 0.22,
        click: 0.4,
        drive: 1.7,
        seed: 9500 + bar * 16 + step,
      });
    }
    addTaiko(mix, at(bar, 0), { gain: 0.36 + (bar - 5) * 0.05, pan: -0.08, f0: 90, f1: 52, decay: 0.4, slap: 0.3, seed: 9570 + bar });
  }
  // 军鼓滚奏：只在 bar 6 后半渐起，作为进入第 7 小节的普通过门（第 7 小节不再滚奏）
  for (let step = 8; step < 16; step += 1) {
    addSnare(mix, st(6, step), {
      gain: 0.1 + (step - 8) * 0.022,
      tone: 190 + (step - 8) * 3,
      toneDecay: 0.045,
      noiseDecay: 0.06,
      snap: 0.74,
      body: 0.46,
      pan: step % 2 === 0 ? -0.16 : 0.16,
      seed: 9600 + step,
    });
  }
  // 过渡段嘶吼低音：D 踏板 + b2 / 三全音经过音
  const aftermathRiff: BassRiffStep[] = [
    [0, 0, 0.9], [2, 0, 0.62], [4, 0, 0.74], [6, 1, 0.68],
    [8, 0, 0.86], [10, 0, 0.64], [12, 0, 0.76], [14, 6, 0.72],
  ];
  for (let bar = 5; bar < 8; bar += 1) {
    const g = bar === 5 ? 0.34 : bar === 6 ? 0.38 : 0.42;
    playBassRiff(mix, clock, bar, m('D2'), aftermathRiff, {
      style: 'growl',
      gain: g,
      cutoff: 340,
      envAmt: 1200 + (bar - 5) * 200,
      envDecay: 0.095,
      drive: 2.5,
      sub: 0.52,
      sustain: 0.68,
    }, 0.8);
  }
  // 低音铜管长音垫底（惊魂未定的压迫）
  addBrass(mix, at(5, 0), 8 * bs - 0.1, [m('D2'), m('A2')], 0.6, {
    gain: 0.15,
    cutoff: 720,
    bright: 0.8,
    attack: 0.2,
    decay: 0.35,
    sustain: 0.8,
    release: 0.3,
    subOctave: 0.32,
    spread: 0.42,
    vibrato: 4,
    drive: 1.25,
  });

  /* ═════════ 总线：警报/尖啸延迟 → 并入 → 主混响 → 收尾 ═════════ */
  applyPingPongDelay(fxBus, { delaySec: 0.75 * bs, wet: 0.3, feedback: 0.36, dampFc: 3000, lowCut: 320 });
  mix.addFrom(fxBus, 1);

  applyReverb(mix, {
    wet: 0.18,
    decay: 0.86,
    size: 1.1,
    damp: 0.34,
    lowCut: 190,
    highCut: 6200,
    preDelayMs: 20,
    cross: 0.32,
  });
  return finalizeLoop(mix, { targetPeak: 0.94, drive: 2.0, highpass: 26 });
}
