/**
 * 战斗音乐重设计 V4「冷钢七拍 / Cold Steel in Seven」
 * 奇数拍工业金属 · 7/8（3+2+2）机械进行曲 · 126 BPM · C 弗里几亚 · 16 小节
 */

import { StereoMix } from './dsp';
import { getBattleVariantMeta } from './meta';
import {
  m,
  makeClock,
  pat,
  playPhrase,
  powerChord,
  timeAtBeat,
  timeAtStep,
  type PhraseNote,
} from './score';
import {
  addAnvil,
  addCrash,
  addHat,
  addKick,
  addRim,
  addRiser,
  addSnare,
  addSubBoom,
  addTaiko,
  addTom,
} from './drums';
import { addBass, addFmBell } from './synth';
import { addBrass, addChoir, addStaccato } from './ensemble';
import { applyPingPongDelay, applyReverb, finalizeLoop } from './effects';

/** B 段铜管主题（3+2+2 律动，起音落在八分重音位置） */
const BRASS_MAIN: PhraseNote[] = [
  [0, 1.15, 'G3'], [1.25, 0.25, 'Ab3', 0.86], [1.5, 0.45, 'G3'], [2.0, 0.6, 'Eb3'], [2.75, 0.6, 'F3'],
  [3.5, 1.15, 'Bb3'], [4.75, 0.25, 'C4', 0.86], [5.0, 0.45, 'Bb3'], [5.5, 0.6, 'G3'], [6.25, 0.6, 'Ab3'],
  [7.0, 1.15, 'Ab3'], [8.25, 0.25, 'Bb3', 0.86], [8.5, 0.45, 'Ab3'], [9.0, 0.6, 'F3'], [9.75, 0.6, 'Db3'],
  [10.5, 1.35, 'G3'], [12.0, 0.5, 'Eb3', 0.88], [12.5, 0.5, 'F3', 0.9], [13.0, 0.85, 'C3', 0.94],
];

const BRASS_TURN: PhraseNote[] = [
  [0, 1.15, 'G3'], [1.25, 0.25, 'Ab3', 0.86], [1.5, 0.45, 'G3'], [2.0, 0.6, 'Eb3'], [2.75, 0.6, 'F3'],
  [3.5, 1.15, 'C4'], [4.75, 0.25, 'Db4', 0.86], [5.0, 0.45, 'C4'], [5.5, 0.6, 'Ab3'], [6.25, 0.6, 'Bb3'],
  [7.0, 1.15, 'Bb3'], [8.25, 0.25, 'C4', 0.86], [8.5, 0.45, 'Db4'], [9.0, 0.6, 'Bb3'], [9.75, 0.6, 'Ab3'],
  [10.5, 1.15, 'G3'], [11.75, 0.25, 'Eb3', 0.86], [12.0, 0.5, 'Db3', 0.9], [12.6, 0.8, 'Db3', 0.96],
];

export function renderColdSteelInSeven(sr: number): {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
} {
  const meta = getBattleVariantMeta('cold-steel-in-seven');
  const clock = makeClock(meta.bpm, meta.bars, meta.beatsPerBar, sr);
  const loop = clock.loopSamples;
  const bs = clock.beatSec;
  const mix = new StereoMix(loop, sr);
  const bells = new StereoMix(loop, sr);
  const at = (bar: number, beat = 0): number => timeAtBeat(clock, bar, beat);
  const st = (bar: number, step: number): number => timeAtStep(clock, bar, step);

  // 每小节根音（C 弗里几亚，7/8 每小节 14 个十六分格）
  const rootNames = [
    'C2', 'C2', 'Db2', 'C2',
    'Eb2', 'Db2', 'C2', 'Db2',
    'C2', 'Eb2', 'Db2', 'C2', 'Ab2', 'Bb2', 'C2', 'Db2',
  ];
  const roots = rootNames.map(m);
  const rootPc = roots.map((r) => ((r % 12) + 12) % 12);

  const kick = (bar: number, step: number, vel = 1): void => {
    addKick(mix, st(bar, step), {
      gain: 0.85 * vel,
      f0: 150,
      f1: 49,
      pitchDecay: 0.03,
      decay: 0.19,
      click: 0.68,
      clickDecay: 0.004,
      drive: 1.85,
      seed: 5100 + bar * 14 + step,
    });
  };
  const snare = (bar: number, step: number, gain = 0.44, shift = 0): void => {
    addSnare(mix, st(bar, step), {
      gain,
      tone: 196 + shift,
      toneDecay: 0.05,
      noiseDecay: 0.085,
      noiseHp: 1250,
      noiseBp: 2350,
      snap: 0.8,
      body: 0.55,
      drive: 1.35,
      seed: 5200 + bar * 14 + step,
    });
  };
  const hat = (bar: number, step: number, gain: number, decay = 0.022, pan = 0.22): void => {
    addHat(mix, st(bar, step), { gain, decay, pan, tone: 1.07, seed: 5300 + bar * 14 + step });
  };
  const anvil = (bar: number, step: number, gain: number, pan: number, base = 590): void => {
    addAnvil(mix, st(bar, step), { gain, pan, base, decay: 0.28, seed: 5400 + bar * 14 + step });
  };
  const taiko = (bar: number, step: number, gain = 0.48, pan = -0.06): void => {
    addTaiko(mix, st(bar, step), { gain, pan, f0: 88, f1: 51, decay: 0.38, slap: 0.32, seed: 5500 + bar * 14 + step });
  };

  for (let bar = 0; bar < 16; bar += 1) {
    const a1 = bar < 4;
    const a2 = bar >= 4 && bar < 8;
    const b = bar >= 8;

    /* 底鼓与齿轮重音 */
    let kickPat: string;
    if (a1) kickPat = 'X..x..X...X...';
    else if (a2) kickPat = bar === 7 ? 'X..x.xX.x.X.xX' : bar === 6 ? 'X..x..X.x.X...' : 'X..x..X.x.X...';
    else if (bar === 15) kickPat = 'X.xX.xX.x.X.xX';
    else if (bar % 2 === 1) kickPat = 'X.xX.xX.x.X.x.';
    else kickPat = 'X.xX..X.x.X...';
    for (const h of pat(kickPat)) kick(bar, h.step, h.step === 0 || h.step === 6 || h.step === 10 ? 1 : 0.8 * h.vel + 0.1);

    /* 边击 / 紧军鼓（落在第 4、12 格） */
    addRim(mix, st(bar, 4), { gain: 0.25, pan: -0.24, freq: 1740, seed: 5600 + bar });
    if (a1) {
      addRim(mix, st(bar, 12), { gain: 0.28, pan: 0.2, freq: 1600, seed: 5620 + bar });
      if (bar === 3) {
        addRim(mix, st(bar, 11), { gain: 0.18, pan: -0.2, seed: 5630 });
        addRim(mix, st(bar, 13), { gain: 0.22, pan: 0.24, seed: 5631 });
      }
    } else if (bar === 15) {
      for (let s = 8; s < 12; s += 1) {
        snare(bar, s, 0.17 + (s - 8) * 0.055, (s - 8) * 5);
      }
    } else {
      snare(bar, 4, b ? 0.46 : 0.4, 0);
      snare(bar, 12, b ? 0.5 : 0.42, 4);
      if (a2 && bar % 2 === 1) snare(bar, 13, 0.16, 8);
      if (b && bar % 2 === 0) snare(bar, 10, 0.15, 6);
    }

    /* 闭镲（八分贯穿，B 段加密十六分） + 开镲 */
    for (let s = 0; s < 14; s += 2) {
      hat(bar, s, s === 0 || s === 6 || s === 10 ? 0.078 : 0.052, b ? 0.024 : 0.028, s % 4 === 0 ? 0.22 : 0.16);
    }
    if (a2 || b) {
      for (let s = 1; s < 14; s += 2) {
        if (s === 5 || s === 9) continue;
        hat(bar, s, b ? 0.046 : 0.036, 0.018, -0.24);
      }
    }
    if ((a2 && bar % 2 === 1) || (b && bar % 2 === 0)) {
      addHat(mix, st(bar, 6), { gain: 0.085, decay: 0.14, pan: 0.24, tone: 1.05, seed: 5700 + bar });
    }
    if (b && bar % 2 === 1) addHat(mix, st(bar, 12), { gain: 0.08, decay: 0.13, pan: -0.24, tone: 1.04, seed: 5720 + bar });

    /* 铁砧（6 / 10 格，左右两轨冷金属反光） */
    anvil(bar, 6, a1 ? 0.135 : 0.165, -0.36, 585 + (bar % 2) * 26);
    anvil(bar, 10, a1 ? 0.14 : 0.17, 0.36, 625 + (bar % 2) * 20);
    if (bar === 3 || bar === 7) anvil(bar, 13, 0.12, bar === 3 ? 0.3 : -0.28, 660);

    /* 太鼓：A1 只在 1 拍垫底，B 段全面加入 */
    if (a1) {
      if (bar === 0 || bar === 2) taiko(bar, 0, 0.42);
    } else if (a2) {
      taiko(bar, 0, 0.42, -0.08);
      if (bar % 2 === 1) taiko(bar, 10, 0.3, 0.18);
    } else {
      taiko(bar, 0, 0.5, -0.08);
      taiko(bar, 6, 0.34, 0.16);
      if (bar % 2 === 0) taiko(bar, 10, 0.38, -0.18);
    }

    /* 句尾过门：通鼓 + 军鼓滚奏 */
    if (bar === 7) {
      const fill: Array<[number, number, number, number]> = [
        [10, 170, -0.36, 0.34], [11, 150, -0.22, 0.42], [12, 128, 0.04, 0.52], [13, 108, 0.3, 0.64],
      ];
      for (const [s, f0, pan, g] of fill) {
        addTom(mix, st(bar, s), { gain: g, f0, f1: f0 * 0.6, decay: 0.22, slap: 0.32, pan, seed: 5800 + s });
      }
    }
    if (bar === 15) {
      const fill: Array<[number, number, number, number]> = [
        [9, 168, -0.4, 0.4], [10, 150, -0.26, 0.48], [11, 132, -0.1, 0.56], [12, 114, 0.18, 0.66],
      ];
      for (const [s, f0, pan, g] of fill) {
        addTom(mix, st(bar, s), { gain: g, f0, f1: f0 * 0.58, decay: 0.22, slap: 0.34, pan, seed: 5850 + s });
      }
    }
  }
  addCrash(mix, at(0, 0), { gain: 0.16, decay: 1.2, tone: 0.98, pan: -0.12, seed: 5901 });
  addCrash(mix, at(4, 0), { gain: 0.18, decay: 1.15, tone: 1.0, pan: 0.12, seed: 5902 });
  addCrash(mix, at(6, 0), { gain: 0.12, decay: 1.0, tone: 0.98, pan: -0.16, seed: 5903 });
  addCrash(mix, at(8, 0), { gain: 0.25, decay: 1.35, tone: 1.02, pan: 0.1, seed: 5904 });
  addCrash(mix, at(10, 0), { gain: 0.15, decay: 1.15, tone: 1.0, pan: -0.14, seed: 5905 });
  addCrash(mix, at(12, 0), { gain: 0.24, decay: 1.3, tone: 1.02, pan: -0.1, seed: 5906 });
  addCrash(mix, at(14, 0), { gain: 0.15, decay: 1.1, tone: 0.98, pan: 0.14, seed: 5907 });
  addSubBoom(mix, at(0, 0), { gain: 0.4, decay: 0.5 });
  addSubBoom(mix, at(8, 0), { gain: 0.44, decay: 0.55 });
  addSubBoom(mix, at(12, 0), { gain: 0.42, decay: 0.55 });
  addRiser(mix, at(7, 0), 3.5 * bs, { gain: 0.24, fc0: 280, fc1: 7000, toneHz: 176, curve: 2.4, seed: 5950 });
  addRiser(mix, at(15, 0), 3.5 * bs, { gain: 0.17, fc0: 360, fc1: 6200, toneHz: 208, curve: 2.6, seed: 5951 });

  /* ───────── 十四格脉冲低音（贯穿全曲的齿轮） ───────── */
  const pulseA: Array<[number, number, number]> = [
    [0, 0, 1], [2, 0, 0.62], [3, 12, 0.74], [6, 0, 0.9], [8, 7, 0.66], [10, 0, 0.88], [12, 12, 0.72],
  ];
  const pulseB: Array<[number, number, number]> = [
    [0, 0, 1], [1, 0, 0.58], [2, 12, 0.76], [3, 0, 0.66], [4, 0, 0.62], [5, 12, 0.7], [6, 0, 0.92],
    [7, 7, 0.64], [8, 12, 0.76], [9, 0, 0.62], [10, 0, 0.9], [11, 12, 0.68], [12, 7, 0.74], [13, 0, 0.66],
  ];
  for (let bar = 0; bar < 16; bar += 1) {
    const b = bar >= 8;
    const layout = b || bar === 7 ? pulseB : pulseA;
    const sorted = [...layout].sort((a, c) => a[0] - c[0]);
    for (let i = 0; i < sorted.length; i += 1) {
      const [step, semis, vel] = sorted[i];
      const next = i + 1 < sorted.length ? sorted[i + 1][0] : clock.stepsPerBar + sorted[0][0];
      const dur = Math.max(0.045, (next - step) * 0.25 * bs * 0.8);
      addBass(mix, st(bar, step), dur, roots[bar] + semis, vel, {
        style: 'pulse',
        gain: b ? 0.37 : 0.34,
        cutoff: 520,
        envAmt: b ? 1750 : 1500,
        envDecay: 0.055,
        drive: 2.0,
        sub: 0.5,
        pulse: 0.72,
        detune: 7,
        decay: 0.09,
        sustain: 0.5,
        release: 0.03,
      });
    }
  }

  /* ───────── FM 钟琴固定音型（A2 进入，B 段高八度加花；独立乒乓延迟总线） ───────── */
  const bellSteps = [0, 2, 4, 6, 8, 10, 12, 13];
  const bellOffsets = [0, 7, 12, 7, 12, 5, 7, 0];
  const bellVels = [1, 0.72, 0.9, 0.78, 0.94, 0.74, 0.84, 0.66];
  for (let bar = 4; bar < 16; bar += 1) {
    const b = bar >= 8;
    const base = 72 + rootPc[bar];
    for (let k = 0; k < bellSteps.length; k += 1) {
      const step = bellSteps[k];
      if (bar === 15 && step === 13) continue;
      addFmBell(bells, st(bar, step), 0.3 * bs, base + bellOffsets[k], bellVels[k], {
        gain: b ? 0.105 : 0.085,
        ratio: 3.01,
        index: 2.2,
        indexDecay: 0.12,
        decay: 0.34,
        attack: 0.003,
        release: 0.3,
        detune: 4,
        spread: 0.42,
        sub: 0.22,
        pan: k % 2 === 0 ? -0.26 : 0.26,
      });
    }
    if (b && bar % 4 === 2) {
      // B 段每四小节在 3 拍上翻高八度
      addFmBell(bells, st(bar, 6), 0.45 * bs, base + 24, 0.9, {
        gain: 0.07, ratio: 4.01, index: 1.8, decay: 0.5, release: 0.35, spread: 0.5, sub: 0.15,
      });
    }
  }
  applyPingPongDelay(bells, { delaySec: 0.75 * bs, wet: 0.26, feedback: 0.34, dampFc: 3000, lowCut: 320 });
  mix.addFrom(bells, 1);

  /* ───────── 顿弓弦乐十六分固定音型（A2 切入，B 段持续） ───────── */
  const staccAccents = [0, 3, 6, 10];
  for (let bar = 4; bar < 16; bar += 1) {
    const b = bar >= 8;
    const r = 60 + rootPc[bar]; // 第 4 八度附近的根音（C4=60 起）
    for (let s = 0; s < 14; s += 1) {
      if (bar === 15 && s === 13) continue;
      const accent = staccAccents.includes(s);
      const note = s % 4 === 3 ? r + 7 : s % 4 === 2 ? r + 12 : r;
      addStaccato(mix, st(bar, s), 0.18 * bs, [note + (b && bar % 2 === 1 && accent ? 12 : 0)], (accent ? 1 : 0.66) * (b ? 0.94 : 0.8), {
        gain: b ? 0.12 : 0.1,
        cutoff: b ? 2300 : 1900,
        envAmt: 1150,
        decay: 0.085,
        sustain: 0.12,
        attack: 0.005,
        release: 0.06,
        detune: 8,
        spread: 0.6,
      });
    }
  }

  /* ───────── 三层失谐低音铜管：长音齿轮（A）与主题重奏（B） ───────── */
  const lowBrass = (bar: number, lenBeats: number, root: string, gain = 0.15): void => {
    const r = m(root);
    addBrass(mix, at(bar, 0), lenBeats * bs - 0.08, [r + 12, r + 19, r + 24], 0.62, {
      gain,
      cutoff: 700,
      bright: 0.78,
      attack: 0.14,
      decay: 0.35,
      sustain: 0.82,
      release: 0.26,
      subOctave: 0.3,
      spread: 0.4,
      drive: 1.2,
    });
  };
  lowBrass(0, 7, 'C2', 0.16);
  lowBrass(2, 3.5, 'Db2', 0.16);
  lowBrass(3, 3.5, 'C2', 0.16);
  lowBrass(4, 3.5, 'Eb2', 0.15);
  lowBrass(5, 3.5, 'Db2', 0.15);
  lowBrass(6, 3.5, 'C2', 0.16);
  lowBrass(7, 3.5, 'Db2', 0.17);

  const brassPhrase = (startBar: number, phrase: PhraseNote[], gain: number, cutoff: number): void => {
    playPhrase(clock, startBar, phrase, (t, dur, midi, vel) => {
      addBrass(mix, t, dur, [midi], vel, {
        gain,
        cutoff,
        bright: 0.95,
        attack: 0.03,
        decay: 0.22,
        sustain: 0.8,
        release: 0.14,
        subOctave: 0.42,
        spread: 0.35,
        vibrato: 0,
        drive: 1.45,
      });
      addBrass(mix, t, dur, [midi + 12], vel, {
        gain: gain * 0.62,
        cutoff: cutoff * 1.1,
        bright: 0.95,
        attack: 0.03,
        decay: 0.22,
        sustain: 0.8,
        release: 0.14,
        spread: 0.45,
        vibrato: 0,
        drive: 1.4,
      });
    }, 0.96);
  };
  brassPhrase(8, BRASS_MAIN, 0.27, 1120);
  brassPhrase(12, BRASS_TURN, 0.28, 1160);
  // B 段铜管和声长音（八度 + 五度铺底）
  for (let bar = 8; bar < 16; bar += 1) {
    const r = roots[bar];
    addBrass(mix, at(bar, 0), 3.5 * bs - 0.06, [r + 12, r + 19], 0.6, {
      gain: 0.14,
      cutoff: 840,
      bright: 0.8,
      attack: 0.08,
      decay: 0.3,
      sustain: 0.82,
      release: 0.2,
      subOctave: 0.3,
      spread: 0.5,
      vibrato: 4,
      drive: 1.25,
    });
  }

  /* ───────── 三共振峰合唱（B 段冷钢和声垫底，纯五度叠置避免暖三和弦） ───────── */
  const choirChords: Array<[number, number, string]> = [
    [8, 1.85, 'C2'], [10, 1.85, 'Db2'], [12, 1.85, 'C2'], [14, 1.85, 'Ab2'], [15, 0.8, 'Bb2'], [15.8, 0.7, 'C2'],
  ];
  for (const [bar, lenBars, root] of choirChords) {
    const r = m(root);
    addChoir(mix, at(bar, 0), lenBars * 3.5 * bs, [r + 24, r + 31, r + 36, r + 43], 0.9, {
      gain: 0.2,
      vowel: bar === 14 ? 'ah' : 'oh',
      attack: 0.22,
      release: 0.3,
      detune: 9,
      spread: 0.9,
      vibrato: 7,
    });
  }
  // 叠一个极轻的玻璃铺底给 B 段垫空气
  for (let bar = 8; bar < 16; bar += 1) {
    const r = roots[bar];
    addBrass(mix, at(bar, 0), 3.5 * bs - 0.04, [r + 24, r + 36], 0.42, {
      gain: 0.055,
      cutoff: 1800,
      bright: 1.2,
      attack: 0.12,
      decay: 0.3,
      sustain: 0.7,
      release: 0.24,
      spread: 0.6,
      vibrato: 5,
      drive: 1.0,
    });
  }

  /* ───────── 主混响 + 收尾（低频干净，奇数拍不浑） ───────── */
  applyReverb(mix, {
    wet: 0.15,
    decay: 0.84,
    size: 1.06,
    damp: 0.34,
    lowCut: 200,
    highCut: 6000,
    preDelayMs: 18,
    cross: 0.32,
  });
  return finalizeLoop(mix, { targetPeak: 0.94, drive: 2.2, highpass: 28 });
}

// 保留未使用的 powerChord 占位警告消除（不弹吉他，仅保持模块接口一致）
void powerChord;
