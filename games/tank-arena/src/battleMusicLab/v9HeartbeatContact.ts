/**
 * 战斗音乐重设计 V9「心跳接触 / Heartbeat Contact」（前两段循环版）
 * 科幻恐怖合成 · 慢速惊悚 · 96 BPM · F# 小调 · 8 小节 4/4
 *
 * 只保留原第一、二段并循环：
 *   A（0–3）有什么在靠近：lub-dub 心跳底鼓 + 失谐合成铺底 + 声呐 FM 钟琴 + 玻璃簇微光；
 *   ⚡（4–7）接触发生：第 5 小节第 1 拍惊吓重击炸开（Sub Boom / 双吊镲 /
 *              F#–G–C–C# 失谐合成簇 / 高频尖啸 / 高频 FM 嘶鸣），心跳骤停半拍后转为
 *              十六分合成琶音、脉冲低音、通鼓与军鼓的紧张推进，最后平稳接回潜伏。
 * 已删去两处突兀的 Riser 收尾推进：第一段末尾惊吓音出来之前的渐强 Riser，
 * 以及原第二段末尾用于衔接第三段的 Riser、十六分底鼓加花、军鼓滚奏与通鼓过门。
 * 音高调制由 index.ts 统一按段落施加。
 */

import { StereoMix } from './dsp';
import { getBattleVariantMeta } from './meta';
import {
  m,
  makeClock,
  playPhrase,
  timeAtBeat,
  timeAtStep,
  type PhraseNote,
} from './score';
import {
  addCrash,
  addHat,
  addKick,
  addRim,
  addRiser,
  addSnare,
  addSubBoom,
  addTom,
} from './drums';
import { addArp, addBass, addFmBell, addLead } from './synth';
import { addPad } from './ensemble';
import { applyPingPongDelay, applyReverb, finalizeLoop } from './effects';
import { playBassRiff, type BassRiffStep } from './riffs';

/** 接触后过渡段的稀疏主音预示（延迟拉长回声，像远处的警报） */
const AFTERMATH_LEAD_5: PhraseNote[] = [
  [0, 0.5, 'C#5'],
  [1.5, 0.5, 'C5', 0.86],
  [3, 0.5, 'C#5'],
];

const AFTERMATH_LEAD_6: PhraseNote[] = [
  [0, 0.5, 'D5'],
  [1.5, 0.5, 'C#5', 0.86],
  [2.5, 0.5, 'C5', 0.9],
  [3.5, 0.5, 'C#5'],
];

/** 每小节和弦音（琶音 / 铺底共用） */
const CHORD_NOTES: Record<string, number[]> = {
  'F#m': ['F#3', 'A3', 'C#4', 'F#4'].map(m),
  D: ['D3', 'F#3', 'A3', 'D4'].map(m),
  E: ['E3', 'G#3', 'B3', 'E4'].map(m),
};

const ROOT_NAME: Record<string, string> = { 'F#m': 'F#2', D: 'D2', E: 'E2' };

export function renderHeartbeatContact(sr: number): {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
} {
  const meta = getBattleVariantMeta('heartbeat-contact');
  const clock = makeClock(meta.bpm, meta.bars, meta.beatsPerBar, sr);
  const loop = clock.loopSamples;
  const bs = clock.beatSec;
  const mix = new StereoMix(loop, sr);
  const fxBus = new StereoMix(loop, sr);
  const at = (bar: number, beat = 0): number => timeAtBeat(clock, bar, beat);
  const st = (bar: number, step: number): number => timeAtStep(clock, bar, step);
  const shockBar = meta.contactShockBar ?? 4;
  const shockT = at(shockBar, 0);

  /* ═════════ A 段（0–3 小节）：有什么在靠近 ═════════ */
  // 超低持续音（F# 踏板 + 末两小节渗入 b2 G 阴影）
  for (let bar = 0; bar < 4; bar += 1) {
    addBass(mix, at(bar, 0), 4 * bs - 0.14, m('F#2'), 0.86, { style: 'sub', gain: 0.16, attack: 0.35, release: 0.45 });
    if (bar >= 2) {
      addBass(mix, at(bar, 0), 4 * bs - 0.14, m('G2'), 0.46 + (bar - 2) * 0.18, { style: 'sub', gain: 0.09, attack: 0.7, release: 0.45 });
    }
  }
  // 失谐模拟铺底 + 不协和玻璃簇
  addPad(mix, at(0, 0), 8 * bs - 0.12, [m('F#3'), m('A3'), m('C#4')], 0.66, {
    wave: 'saw',
    gain: 0.076,
    cutoff: 480,
    damp: 0.94,
    attack: 0.5,
    release: 0.45,
    detune: 12,
    spread: 0.95,
    sub: 0.26,
    lfoRate: 0.13,
    lfoDepth: 0.36,
  });
  addPad(mix, at(2, 0), 8 * bs - 0.12, [m('F#3'), m('A3'), m('C#4')], 0.74, {
    wave: 'saw',
    gain: 0.084,
    cutoff: 540,
    damp: 0.92,
    attack: 0.45,
    release: 0.4,
    detune: 14,
    spread: 0.95,
    sub: 0.26,
    lfoRate: 0.19,
    lfoDepth: 0.4,
  });
  addPad(mix, at(1, 0), 8 * bs - 0.12, [m('F#4'), m('G4'), m('C5')], 0.66, {
    wave: 'glass',
    gain: 0.058,
    cutoff: 740,
    attack: 0.8,
    release: 0.5,
    detune: 12,
    spread: 0.95,
    sub: 0,
    lfoRate: 0.21,
    lfoDepth: 0.45,
  });

  // lub-dub 心跳底鼓（每小节两次：1 拍与 3 拍）+ 稀疏边击
  for (let bar = 0; bar < 4; bar += 1) {
    const up = 0.86 + bar * 0.06;
    for (const base of [0, 8]) {
      addKick(mix, st(bar, base), {
        gain: 0.26 * up,
        f0: 88,
        f1: 40,
        pitchDecay: 0.055,
        decay: 0.22,
        click: 0.05,
        drive: 1.15,
        seed: 13100 + bar * 16 + base,
      });
      addKick(mix, st(bar, base + 3), {
        gain: 0.17 * up,
        f0: 80,
        f1: 38,
        pitchDecay: 0.055,
        decay: 0.19,
        click: 0.04,
        drive: 1.1,
        seed: 13120 + bar * 16 + base + 3,
      });
    }
    addRim(mix, st(bar, 4), { gain: 0.09, freq: 1760, decay: 0.03, pan: -0.3, seed: 13200 + bar });
    addRim(mix, st(bar, 12), { gain: 0.11, freq: 1900, decay: 0.03, pan: 0.3, seed: 13220 + bar });
    if (bar >= 2) {
      addRim(mix, st(bar, 6), { gain: 0.05, freq: 2060, decay: 0.022, pan: 0.24, seed: 13240 + bar });
      addRim(mix, st(bar, 14), { gain: 0.055, freq: 2100, decay: 0.022, pan: -0.24, seed: 13260 + bar });
    }
  }
  // 声呐 FM 钟琴（忽远忽近）
  const sonar: Array<[number, number, number, number]> = [
    [0, 6, 78, 0.06],
    [1, 10, 79, 0.064],
    [2, 2, 84, 0.067],
    [3, 0, 78, 0.071],
    [3, 8, 79, 0.075],
    [3, 12, 85, 0.078],
  ];
  for (const [bar, step, midi, gain] of sonar) {
    addFmBell(fxBus, st(bar, step), 1.3 * bs, midi, 0.72, {
      gain,
      ratio: 3.51,
      index: 3.2,
      indexDecay: 0.2,
      decay: 1.1,
      attack: 0.006,
      release: 0.6,
      detune: 9,
      spread: 0.62,
      sub: 0.1,
      pan: step % 8 === 0 ? -0.28 : 0.28,
    });
  }
  // 第一段末尾惊吓音出来之前的渐强 Riser 已删去，避免惊吓前出现突兀的上扬推进

  /* ═════════ ⚡ 段（4–7 小节）：接触发生 ═════════ */
  addSubBoom(mix, shockT, { gain: 1.0, f0: 84, f1: 26, decay: 0.95, pitchDecay: 0.14, drive: 1.65 });
  addCrash(mix, shockT, { gain: 0.46, decay: 1.5, tone: 1.12, pan: -0.2, seed: 13401 });
  addCrash(mix, shockT + 0.012, { gain: 0.36, decay: 1.4, tone: 1.22, pan: 0.2, seed: 13402 });
  // F#–G–C–C# 合成不协和簇（高驱动锯齿群，宽立体声）
  const clusterOpts = {
    style: 'saw' as const,
    gain: 0.17,
    attack: 0.003,
    decay: 0.5,
    sustain: 0.45,
    release: 0.42,
    cutoff: 2500,
    envAmt: 2700,
    envDecay: 0.26,
    damp: 0.86,
    drive: 2.0,
    detune: 14,
    spread: 0.72,
    vibrato: 0,
    pulse: 0.4,
    octaveBlend: 0.3,
  };
  const clusterNotes = [m('F#4'), m('G4'), m('C5'), m('C#5')];
  for (const note of clusterNotes) {
    addLead(mix, shockT, 1.5 * bs, note, 1, clusterOpts);
    addLead(mix, shockT, 1.2 * bs, note + 12, 0.92, { ...clusterOpts, gain: 0.095 });
  }
  // 高频尖啸（上扬噪声 + FM 金属嘶鸣）
  addRiser(mix, shockT, 1.4 * bs, { gain: 0.34, fc0: 1400, fc1: 8600, toneHz: 880, curve: 0.75, seed: 13420 });
  addFmBell(fxBus, shockT, 0.5 * bs, 93, 0.95, {
    gain: 0.11,
    ratio: 4.71,
    index: 6.5,
    indexDecay: 0.08,
    decay: 0.34,
    attack: 0.002,
    release: 0.28,
    detune: 14,
    spread: 0.82,
    sub: 0,
  });
  addFmBell(fxBus, shockT + 0.01, 0.45 * bs, 97, 0.9, {
    gain: 0.085,
    ratio: 4.31,
    index: 5.8,
    indexDecay: 0.07,
    decay: 0.3,
    attack: 0.002,
    release: 0.26,
    detune: 16,
    spread: 0.86,
    sub: 0,
    pan: 0.22,
  });

  /* ═════════ ⚡ 过渡段（4–7 小节）：心跳骤停半拍 → 脉冲推进 ═════════ */
  const prog = ['F#m', 'F#m', 'D', 'E'];

  const kick = (bar: number, step: number, gain = 0.84): void => {
    addKick(mix, st(bar, step), {
      gain,
      f0: 156,
      f1: 48,
      pitchDecay: 0.032,
      decay: 0.22,
      click: 0.66,
      clickDecay: 0.0042,
      drive: 1.95,
      seed: 13500 + bar * 16 + step,
    });
  };
  const snare = (bar: number, step: number, gain = 0.54, shift = 0): void => {
    addSnare(mix, st(bar, step), {
      gain,
      tone: 198 + shift,
      toneDecay: 0.06,
      noiseDecay: 0.11,
      noiseHp: 1250,
      noiseBp: 2350,
      snap: 0.82,
      body: 0.54,
      drive: 1.45,
      seed: 13600 + bar * 16 + step,
    });
  };
  const hat = (bar: number, step: number, gain: number, decay = 0.024, pan = 0.22): void => {
    addHat(mix, st(bar, step), { gain, decay, pan, tone: 1.05, seed: 13700 + bar * 16 + step });
  };
  const tom = (bar: number, step: number, f0: number, gain: number, pan: number): void => {
    addTom(mix, st(bar, step), { gain, f0, f1: f0 * 0.6, decay: 0.22, slap: 0.3, pan, seed: 13800 + bar * 16 + step });
  };

  // bar 4：惊吓点占满前 0.5 拍（心跳骤停），从第 2 个十六分格起恢复 8 分脉冲底鼓
  for (let step = 4; step < 16; step += 2) {
    kick(4, step, step % 4 === 0 ? 0.58 : 0.46);
  }
  tom(4, 10, 128, 0.3, 0.28);
  for (let bar = 5; bar < 8; bar += 1) {
    const steps = bar === 5 ? [0, 4, 8, 12] : [0, 2, 4, 6, 8, 10, 12, 14];
    for (const step of steps) kick(bar, step, step % 4 === 0 ? 0.62 : 0.48);
    snare(bar, 4, 0.4);
    snare(bar, 12, 0.44, 2);
    for (let step = 0; step < 16; step += 2) {
      hat(bar, step, step % 4 === 0 ? 0.055 : 0.04, 0.02);
    }
    addHat(mix, st(bar, 14), { gain: 0.07, decay: 0.14, pan: -0.24, tone: 1.02, seed: 13900 + bar });
    if (bar === 5) {
      tom(bar, 6, 132, 0.3, 0.3);
      tom(bar, 14, 116, 0.3, -0.26);
    } else if (bar === 6) {
      tom(bar, 6, 132, 0.32, 0.3);
      tom(bar, 10, 120, 0.3, -0.24);
      tom(bar, 14, 108, 0.34, 0.26);
    }
  }
  addCrash(mix, at(5, 0), { gain: 0.12, decay: 1.05, tone: 1.04, pan: -0.14, seed: 13950 });
  addCrash(mix, at(7, 0), { gain: 0.16, decay: 1.15, tone: 1.02, pan: 0.14, seed: 13951 });

  /* ───────── 十六分合成琶音（与主音共用延迟总线） ───────── */
  const arpSeq = [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 3, 1, 2, 3, 2];
  const arpVels = [1, 0.66, 0.78, 0.9, 0.72, 0.66, 0.8, 0.9, 0.96, 0.66, 0.78, 0.9, 0.72, 0.8, 0.92, 0.78];
  for (let bar = 4; bar < 8; bar += 1) {
    const chord = CHORD_NOTES[prog[bar - 4]];
    const thin = bar === 4 ? 0.72 : 0.82;
    for (let step = 0; step < 16; step += 1) {
      if (bar === 4 && step < 2) continue;
      if (bar === 7 && step === 15) continue;
      const note = chord[arpSeq[step]];
      addArp(fxBus, st(bar, step), 0.24 * bs, note, arpVels[step] * thin, {
        gain: 0.125,
        cutoff: 760,
        envAmt: 2600,
        envDecay: 0.055,
        damp: 0.86,
        decay: 0.095,
        sustain: 0.1,
        release: 0.06,
        pulse: 0.58,
        detune: 7,
        drive: 1.35,
        pan: step % 2 === 0 ? -0.14 : 0.14,
      });
    }
  }

  /* ───────── 脉冲低音（十六分固定音型） ───────── */
  const riff: BassRiffStep[] = [
    [0, 0, 1], [2, 0, 0.66], [3, 12, 0.74], [4, 0, 0.84], [6, 0, 0.66], [7, 7, 0.7],
    [8, 0, 0.92], [10, 0, 0.66], [11, 12, 0.76], [12, 0, 0.84], [14, 0, 0.68], [15, 6, 0.72],
  ];
  for (let bar = 4; bar < 8; bar += 1) {
    const root = m(ROOT_NAME[prog[bar - 4]]);
    const layout = root === m('F#2') ? riff : riff.map(([s, semi, v]) => [s, semi === 6 ? 0 : semi, v] as BassRiffStep);
    playBassRiff(mix, clock, bar, root, layout, {
      style: 'pulse',
      gain: 0.36,
      cutoff: 460,
      envAmt: 1300,
      envDecay: 0.06,
      drive: 1.9,
      sub: 0.52,
      pulse: 0.62,
      detune: 7,
      sustain: 0.56,
      release: 0.035,
    }, 0.78);
  }

  /* ───────── 稀疏锯齿主音（延迟拉长回声，像远处的警报） ───────── */
  const leadOpts = {
    style: 'saw' as const,
    gain: 0.2,
    attack: 0.008,
    decay: 0.22,
    sustain: 0.78,
    release: 0.16,
    cutoff: 2250,
    envAmt: 2100,
    envDecay: 0.13,
    drive: 1.5,
    detune: 10,
    spread: 0.58,
    vibrato: 11,
    vibratoRate: 5.5,
    vibratoDelay: 0.16,
    pulse: 0.26,
    octaveBlend: 0.2,
  };
  playPhrase(clock, 5, AFTERMATH_LEAD_5, (t, dur, midi, vel) => {
    addLead(fxBus, t, dur, midi, vel, { ...leadOpts, gain: 0.11, sustain: 0.5 });
  }, 0.86);
  playPhrase(clock, 6, AFTERMATH_LEAD_6, (t, dur, midi, vel) => {
    addLead(fxBus, t, dur, midi, vel, { ...leadOpts, gain: 0.12, sustain: 0.54 });
  }, 0.9);

  /* ───────── 暗色铺底（4–7 小节） ───────── */
  for (let bar = 4; bar < 8; bar += 1) {
    const chord = CHORD_NOTES[prog[bar - 4]];
    addPad(mix, at(bar, 0), 4 * bs - 0.05, chord.slice(0, 3), 0.76, {
      wave: 'saw',
      gain: 0.095,
      cutoff: 720,
      damp: 0.92,
      attack: 0.04,
      release: 0.2,
      detune: 9,
      spread: 0.92,
      sub: 0.28,
      lfoRate: 0.2,
      lfoDepth: 0.24,
    });
  }

  /* ═════════ 总线：琶音/主音/钟琴 → 乒乓延迟 → 主混响 → 收尾 ═════════ */
  applyPingPongDelay(fxBus, { delaySec: 0.75 * bs, wet: 0.3, feedback: 0.36, dampFc: 3200, lowCut: 300 });
  mix.addFrom(fxBus, 1);

  applyReverb(mix, {
    wet: 0.18,
    decay: 0.86,
    size: 1.1,
    damp: 0.36,
    lowCut: 190,
    highCut: 6200,
    preDelayMs: 18,
    cross: 0.32,
  });
  return finalizeLoop(mix, { targetPeak: 0.94, drive: 2.0, highpass: 26 });
}
