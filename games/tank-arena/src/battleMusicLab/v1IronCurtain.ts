/**
 * 战斗音乐重设计 V1「铁幕压境 / Iron Curtain」
 * 工业金属 · 半拍进行曲 · 112 BPM · D 弗里几亚 · 16 小节 4/4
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
  addShaker,
  addSnare,
  addSubBoom,
  addTaiko,
  addTom,
} from './drums';
import { addGuitar } from './synth';
import { addBrass, addChoir, addPad } from './ensemble';
import { applyPingPongDelay, applyReverb, finalizeLoop } from './effects';
import { playBassRiff, type BassRiffStep } from './riffs';

const MOTIF_A: PhraseNote[] = [
  [0, 1.45, 'D3'],
  [1.5, 0.48, 'Eb3', 0.84],
  [2, 0.95, 'D3', 0.92],
  [3, 0.7, 'C3', 0.84],
  [3.75, 0.25, 'D3', 0.9],
  [4, 1.45, 'F3'],
  [5.5, 0.48, 'Eb3', 0.86],
  [6, 0.95, 'D3', 0.92],
  [7, 0.7, 'Bb2', 0.86],
  [7.75, 0.25, 'A2', 0.82],
];

const MOTIF_B: PhraseNote[] = [
  [0, 1.2, 'D3'],
  [1.25, 0.5, 'Eb3', 0.86],
  [1.75, 0.25, 'F3', 0.86],
  [2, 1.2, 'Eb3', 0.94],
  [3.25, 0.25, 'D3', 0.84],
  [3.5, 0.48, 'C3', 0.84],
  [4, 0.95, 'C3', 0.9],
  [5, 0.48, 'Bb2', 0.86],
  [5.5, 0.48, 'C3', 0.86],
  [6, 0.72, 'D3', 0.94],
  [6.75, 0.25, 'Eb3', 0.86],
  [7, 0.95, 'D3', 0.96],
];

const MOTIF_TURN: PhraseNote[] = [
  [0, 1.45, 'Eb3'],
  [1.5, 0.48, 'F3', 0.86],
  [2, 0.95, 'Eb3', 0.92],
  [3, 0.95, 'D3', 0.9],
  [4, 1.2, 'D3'],
  [5.25, 0.25, 'Eb3', 0.84],
  [5.5, 0.48, 'F3', 0.86],
  [6, 0.95, 'Eb3', 0.92],
  [7, 0.48, 'D3', 0.88],
  [7.5, 0.48, 'C3', 0.84],
];

export function renderIronCurtain(sr: number): {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
} {
  const meta = getBattleVariantMeta('iron-curtain');
  const clock = makeClock(meta.bpm, meta.bars, meta.beatsPerBar, sr);
  const loop = clock.loopSamples;
  const bs = clock.beatSec;
  const mix = new StereoMix(loop, sr);
  const horns = new StereoMix(loop, sr);
  const at = (bar: number, beat = 0): number => timeAtBeat(clock, bar, beat);
  const st = (bar: number, step: number): number => timeAtStep(clock, bar, step);

  const roots = [
    'D2', 'D2', 'Eb2', 'D2',
    'D2', 'D2', 'F2', 'Eb2',
    'D2', 'D2', 'Bb1', 'C2',
    'D2', 'D2', 'Eb2', 'D2',
  ].map(m);

  const rockKick = (bar: number, step: number, gain = 1): void => {
    addKick(mix, st(bar, step), {
      gain: 0.92 * gain,
      f0: 150,
      f1: 46,
      pitchDecay: 0.038,
      decay: 0.3,
      click: 0.55,
      drive: 2.05,
      seed: 1100 + bar * 16 + step,
    });
  };
  const snareHit = (bar: number, step: number, gain = 0.64): void => {
    addSnare(mix, st(bar, step), {
      gain,
      tone: 182,
      toneDecay: 0.075,
      noiseDecay: 0.135,
      noiseHp: 1000,
      noiseBp: 1950,
      snap: 0.72,
      body: 0.66,
      drive: 1.45,
      seed: 1200 + bar * 16 + step,
    });
  };
  const ghostSnare = (bar: number, step: number, gain = 0.28): void => {
    addSnare(mix, st(bar, step), {
      gain,
      tone: 198,
      toneDecay: 0.05,
      noiseDecay: 0.055,
      snap: 0.62,
      body: 0.4,
      seed: 1250 + bar * 16 + step,
    });
  };
  const taikoHit = (bar: number, step: number, gain = 0.55, pan = 0): void => {
    addTaiko(mix, st(bar, step), {
      gain,
      pan,
      f0: 92,
      f1: 54,
      decay: 0.42,
      slap: 0.32,
      seed: 1300 + bar * 16 + step,
    });
  };
  const anvilHit = (bar: number, step: number, gain = 0.16, pan = -0.28, base = 600): void => {
    addAnvil(mix, st(bar, step), { gain, pan, base, decay: 0.3, seed: 1400 + bar * 16 + step });
  };
  const hatHit = (bar: number, step: number, gain = 0.07, decay = 0.028, pan = 0.22): void => {
    addHat(mix, st(bar, step), { gain, decay, pan, tone: 1, seed: 1500 + bar * 16 + step });
  };

  /* ───────── A 段（0–3 小节）：铁幕启幕 ───────── */
  for (let bar = 0; bar < 4; bar += 1) {
    for (const h of pat('X.....x...x.....')) rockKick(bar, h.step, h.vel);
    snareHit(bar, 8, 0.62);
    if (bar === 3) ghostSnare(bar, 14, 0.28);
    taikoHit(bar, 0, 0.58, -0.08);
    if (bar % 2 === 1) taikoHit(bar, 11, 0.34, 0.17);
    for (const h of pat('..x...x...x...x.')) {
      anvilHit(bar, h.step, 0.155 * h.vel, bar % 2 === 0 ? -0.32 : 0.32, 590 + (h.step % 3) * 28);
    }
    if (bar >= 2) {
      for (const h of pat('x.x.x.x.x.x.x.x.')) {
        if (h.step % 4 === 0) hatHit(bar, h.step, 0.058, 0.026, 0.24);
        else hatHit(bar, h.step, 0.042, 0.024, 0.24);
      }
    }
  }
  addCrash(mix, at(0, 0), { gain: 0.11, decay: 1.2, tone: 0.9, pan: -0.1, seed: 1901 });

  /* ───────── A′ 段（4–7 小节）：钢铁合围 ───────── */
  const kickA2 = ['X..x..x...X..x..', 'X..x..x...X.x...', 'X..x..x...X..x..', 'X..x..x...X.x.x.'];
  for (let bar = 4; bar < 8; bar += 1) {
    for (const h of pat(kickA2[bar - 4])) rockKick(bar, h.step, h.vel);
    snareHit(bar, 8, 0.66);
    if (bar % 2 === 1) ghostSnare(bar, 15, 0.3);
    taikoHit(bar, 0, 0.52, -0.05);
    if (bar % 2 === 0) taikoHit(bar, 11, 0.32, 0.16);
    for (const h of pat('..x...x...x...x.')) {
      anvilHit(bar, h.step, 0.16 * h.vel, bar % 2 === 0 ? -0.3 : 0.3, 600 + (bar % 2) * 24);
    }
    for (const h of pat('x.x.x.x.x.x.x.x.')) {
      if (h.step === 14) continue;
      hatHit(bar, h.step, 0.085 * h.vel, 0.027, 0.2);
    }
    addHat(mix, st(bar, 14), { gain: 0.078, decay: 0.19, pan: -0.2, tone: 1.02, seed: 1550 + bar });
  }
  addCrash(mix, at(4, 0), { gain: 0.22, decay: 1.25, tone: 1, pan: 0.1, seed: 1902 });
  addCrash(mix, at(6, 0), { gain: 0.14, decay: 1.1, tone: 0.95, pan: -0.15, seed: 1903 });

  /* ───────── B 段（8–11 小节）：地下暗流 ───────── */
  for (let bar = 8; bar < 12; bar += 1) {
    const kp = bar < 10 ? 'X.....x...x.....' : bar === 10 ? 'X.....x...x...x.' : 'X.....x...x.x.x.';
    for (const h of pat(kp)) rockKick(bar, h.step, h.step === 0 ? 0.88 : 0.78);
    addRim(mix, at(bar, 1), { gain: 0.22, pan: -0.16, seed: 1600 + bar });
    addRim(mix, at(bar, 3), { gain: 0.26, pan: 0.16, seed: 1640 + bar });
    for (const h of pat('X..x..X.x..x..x.')) {
      addTaiko(mix, st(bar, h.step), {
        gain: 0.6 * h.vel,
        pan: h.step % 2 === 0 ? -0.18 : 0.2,
        f0: 90,
        f1: 52,
        decay: 0.44,
        slap: 0.34,
        seed: 1700 + bar * 16 + h.step,
      });
    }
    for (const h of pat('..x...x...x...x.')) {
      anvilHit(bar, h.step, 0.13 * h.vel, bar % 2 === 0 ? 0.34 : -0.3, 560);
    }
  }
  for (let s = 8; s < 16; s += 2) {
    addSnare(mix, st(10, s), {
      gain: 0.22 + (s - 8) * 0.032,
      tone: 195,
      toneDecay: 0.05,
      noiseDecay: 0.065,
      snap: 0.7,
      body: 0.45,
      pan: s % 4 === 0 ? -0.16 : 0.16,
      seed: 1800 + s,
    });
  }
  for (let s = 0; s < 16; s += 1) {
    addSnare(mix, st(11, s), {
      gain: 0.2 + s * 0.033,
      tone: 196 + s * 1.6,
      toneDecay: 0.045,
      noiseDecay: 0.055 + s * 0.0022,
      snap: 0.76,
      body: 0.4,
      pan: s % 2 === 0 ? -0.18 : 0.18,
      seed: 1850 + s,
    });
  }
  addRiser(mix, at(10, 0), 8 * bs, { gain: 0.26, fc0: 260, fc1: 6800, toneHz: 170, curve: 2.4, seed: 1111 });
  addSubBoom(mix, at(8, 0), { gain: 0.48, f0: 66, f1: 32, decay: 0.7 });

  /* ───────── A″ 段（12–15 小节）：全面碾压 ───────── */
  const kickA3 = ['X..x..x...X..x.x', 'X..x..x...X..x.x', 'X..x..x...X..x.x', 'X..x..x...X.x...'];
  for (let bar = 12; bar < 16; bar += 1) {
    for (const h of pat(kickA3[bar - 12])) rockKick(bar, h.step, h.vel);
    snareHit(bar, 8, 0.69);
    if (bar % 2 === 1 && bar !== 15) ghostSnare(bar, 15, 0.3);
    taikoHit(bar, 0, 0.56, 0.05);
    if (bar === 12 || bar === 14) taikoHit(bar, 8, 0.36, -0.15);
    for (const h of pat('..x...x...x...x.')) {
      anvilHit(bar, h.step, 0.17 * h.vel, bar % 2 === 0 ? -0.32 : 0.32, 615 + (bar % 2) * 18);
    }
    for (const h of pat('x.x.x.x.x.x.x.x.')) {
      if (h.step === 14) continue;
      hatHit(bar, h.step, 0.085 * h.vel, 0.026, 0.22);
    }
    addHat(mix, st(bar, 14), { gain: 0.08, decay: 0.18, pan: -0.22, tone: 1.03, seed: 1560 + bar });
    for (let s = 0; s < 16; s += 1) {
      addShaker(mix, st(bar, s), {
        gain: s % 4 === 0 ? 0.07 : s % 2 === 0 ? 0.05 : 0.038,
        pan: 0.3,
        seed: 2100 + bar * 16 + s,
      });
    }
    if (bar === 15) {
      const fill: Array<[number, number, number, number]> = [
        [10, 188, -0.45, 0.55],
        [11, 170, -0.3, 0.62],
        [12, 152, -0.15, 0.7],
        [13, 134, 0.12, 0.8],
        [14, 116, 0.3, 0.9],
        [15, 98, 0.45, 1.0],
      ];
      for (const [step, f0, pan, v] of fill) {
        addTom(mix, st(bar, step), { gain: 0.5 * v, f0, f1: f0 * 0.62, decay: 0.24, pan, slap: 0.3, seed: 2200 + step });
      }
    }
  }
  addCrash(mix, at(12, 0), { gain: 0.25, decay: 1.35, tone: 1.02, pan: 0.12, seed: 1904 });
  addCrash(mix, at(14, 0), { gain: 0.16, decay: 1.1, tone: 0.96, pan: -0.18, seed: 1905 });
  addSubBoom(mix, at(12, 0), { gain: 0.48, decay: 0.6 });

  /* ───────── 低音：嘶吼失真 growl，与底鼓/吉他锁死 ───────── */
  const riffA: BassRiffStep[] = [
    [0, 0, 1],
    [6, 0, 0.86],
    [10, 0, 0.95],
    [13, 0, 0.72],
  ];
  const riffFull: BassRiffStep[] = [
    [0, 0, 1],
    [3, 0, 0.72],
    [6, 0, 0.88],
    [8, 0, 0.7],
    [10, 0, 0.95],
    [13, 0, 0.78],
    [15, 1, 0.7],
  ];
  const riffB: BassRiffStep[] = [
    [0, 0, 0.95],
    [2, 0, 0.68],
    [4, 0, 0.7],
    [6, 0, 0.82],
    [8, 0, 0.72],
    [10, 0, 0.95],
    [12, 0, 0.74],
    [14, 0, 0.84],
  ];
  const playBassBar = (
    bar: number,
    layout: BassRiffStep[],
    opts: Parameters<typeof playBassRiff>[5],
  ): void => {
    const root = roots[bar];
    // 只有 D 根音时 b2 经过音才落在调内（Eb），其余根音保持根音踏板
    const passing = root === m('D2') ? layout.map(([s, semi, v]) => [s, semi, v] as BassRiffStep) : layout.map(([s, , v]) => [s, 0, v] as BassRiffStep);
    playBassRiff(mix, clock, bar, root, passing, opts, 0.82);
  };
  for (let bar = 0; bar < 4; bar += 1) {
    playBassBar(bar, riffA, { style: 'growl', gain: 0.5, cutoff: 420, envAmt: 1550, envDecay: 0.1, drive: 2.7, sub: 0.48, sustain: 0.72 });
  }
  for (let bar = 4; bar < 8; bar += 1) {
    playBassBar(bar, riffFull, { style: 'growl', gain: 0.52, cutoff: 450, envAmt: 1900, envDecay: 0.1, drive: 2.9, sub: 0.46, sustain: 0.72 });
  }
  for (let bar = 8; bar < 12; bar += 1) {
    playBassBar(bar, riffB, { style: 'growl', gain: 0.44, cutoff: 330, envAmt: 1150, envDecay: 0.09, drive: 2.3, sub: 0.56, sustain: 0.62, decay: 0.1 });
  }
  for (let bar = 12; bar < 16; bar += 1) {
    playBassBar(bar, riffFull, { style: 'growl', gain: 0.54, cutoff: 480, envAmt: 2000, envDecay: 0.1, drive: 3.0, sub: 0.46, sustain: 0.72 });
  }

  /* ───────── 双轨失真节奏吉他：闷音 Chug + 开放强力和弦 ───────── */
  const playGuitarBar = (bar: number, pattern: string, gain: number, openSteps: number[]): void => {
    const chord = powerChord(roots[bar] + 12);
    for (const h of pat(pattern)) {
      const isOpen = openSteps.includes(h.step);
      if (isOpen) {
        addGuitar(mix, st(bar, h.step), 0.4 * bs, chord, h.vel, {
          gain,
          mute: false,
          bright: 1,
          drive: 8.6,
          seed: 3100 + bar * 16 + h.step,
        });
      } else {
        addGuitar(mix, st(bar, h.step), 0.2 * bs, chord, h.vel, {
          gain: gain * 0.92,
          mute: true,
          bright: 1,
          drive: 6.8,
          seed: 3200 + bar * 16 + h.step,
        });
      }
    }
  };
  for (let bar = 2; bar < 4; bar += 1) {
    playGuitarBar(bar, 'X.....x...x...x.', 0.2, [0]);
  }
  for (let bar = 4; bar < 8; bar += 1) {
    playGuitarBar(bar, 'X.xx..x.x.X..x.x', 0.29, [0, 8]);
  }
  for (let bar = 10; bar < 12; bar += 1) {
    // B 段末尾仅保留低音区开放和弦长鸣，被 riser 推着进入 A″
    if (bar === 10) {
      addGuitar(mix, at(bar, 0), 1.8 * bs, powerChord(roots[bar] + 12), 0.6, { gain: 0.18, mute: false, bright: 0.85, drive: 7, seed: 3300 });
    }
  }
  for (let bar = 12; bar < 16; bar += 1) {
    playGuitarBar(bar, 'X.xx..x.x.X..x.x', 0.31, [0, 8]);
  }

  /* ───────── 铜管（独立延迟总线 horns）：低音区军号动机 + 齐奏加厚 ───────── */
  const brassPhrase = (
    startBar: number,
    phrase: PhraseNote[],
    octave: number,
    gain: number,
    bright: number,
  ): void => {
    playPhrase(
      clock,
      startBar,
      phrase,
      (t, dur, midi, vel) => {
        addBrass(horns, t, dur, [midi + octave], vel, {
          gain,
          bright,
          cutoff: 1080,
          attack: 0.036,
          decay: 0.22,
          sustain: 0.84,
          release: 0.15,
          subOctave: octave === 0 ? 0.38 : 0,
          spread: 0.1,
          drive: 1.35,
          vibrato: 0,
        });
      },
      0.95,
    );
  };
  brassPhrase(1, MOTIF_A, 0, 0.3, 0.82);
  brassPhrase(4, MOTIF_A, 0, 0.31, 0.9);
  brassPhrase(6, MOTIF_B, 0, 0.3, 0.88);
  brassPhrase(12, MOTIF_A, 0, 0.31, 0.95);
  brassPhrase(12, MOTIF_A, 12, 0.19, 0.98);
  brassPhrase(14, MOTIF_TURN, 0, 0.31, 0.94);
  brassPhrase(14, MOTIF_TURN, 12, 0.19, 0.96);

  // 和声铜管长音（A′ 与 B 段）
  addBrass(horns, at(4, 0), 8 * bs - 0.2, [m('D3'), m('A3')], 0.56, {
    gain: 0.15,
    cutoff: 760,
    bright: 0.72,
    attack: 0.16,
    decay: 0.4,
    sustain: 0.8,
    release: 0.35,
    subOctave: 0.25,
    spread: 0.45,
    vibrato: 5,
    drive: 1.15,
  });
  addBrass(horns, at(6, 0), 8 * bs - 0.2, [m('C3'), m('G3')], 0.6, {
    gain: 0.15,
    cutoff: 760,
    bright: 0.74,
    attack: 0.16,
    decay: 0.4,
    sustain: 0.8,
    release: 0.32,
    subOctave: 0.25,
    spread: 0.45,
    vibrato: 5,
    drive: 1.15,
  });
  addBrass(horns, at(10, 0), 4 * bs - 0.1, [m('Bb2'), m('F3'), m('D4')], 0.78, {
    gain: 0.2,
    cutoff: 900,
    bright: 0.8,
    attack: 0.3,
    decay: 0.3,
    sustain: 0.84,
    release: 0.3,
    spread: 0.5,
    vibrato: 6,
    drive: 1.2,
  });
  addBrass(horns, at(11, 0), 4 * bs - 0.08, [m('C3'), m('G3'), m('Eb4')], 0.92, {
    gain: 0.23,
    cutoff: 1050,
    bright: 0.9,
    attack: 0.22,
    decay: 0.3,
    sustain: 0.86,
    release: 0.28,
    spread: 0.5,
    vibrato: 6,
    drive: 1.25,
  });

  /* ───────── B 段合唱与铺底；A″ 低八度合唱垫底 ───────── */
  addChoir(mix, at(8, 0), 8 * bs - 0.12 * bs, [m('D3'), m('A3'), m('D4'), m('F4')], 0.82, {
    gain: 0.2,
    vowel: 'oh',
    attack: 0.28,
    release: 0.42,
  });
  addChoir(mix, at(10, 0), 4 * bs - 0.08 * bs, [m('Bb2'), m('F3'), m('Bb3'), m('D4')], 0.92, {
    gain: 0.22,
    vowel: 'oh',
    attack: 0.15,
    release: 0.3,
  });
  addChoir(mix, at(11, 0), 4 * bs - 0.06 * bs, [m('C3'), m('G3'), m('C4'), m('Eb4')], 1, {
    gain: 0.24,
    vowel: 'ah',
    attack: 0.12,
    release: 0.28,
  });
  // B 段铺底（暗锯齿）
  addPad(mix, at(8, 0), 8 * bs - 0.1, [m('D3'), m('A3'), m('D4')], 0.8, { wave: 'saw', gain: 0.12, cutoff: 760, attack: 0.12, release: 0.35 });
  addPad(mix, at(10, 0), 4 * bs - 0.08, [m('Bb2'), m('F3'), m('Bb3'), m('D4')], 0.9, { wave: 'saw', gain: 0.12, cutoff: 840, attack: 0.08, release: 0.25 });
  addPad(mix, at(11, 0), 4 * bs - 0.06, [m('C3'), m('G3'), m('C4'), m('Eb4')], 0.95, { wave: 'saw', gain: 0.13, cutoff: 980, attack: 0.06, release: 0.22 });
  // A″ 段低八度合唱暖底（很轻，只补厚度）
  addChoir(mix, at(12, 0), 12 * bs, [m('D3'), m('A3'), m('D4')], 0.62, { gain: 0.14, vowel: 'oh', attack: 0.2, release: 0.3 });

  /* ───────── 总线：铜管乒乓延迟 → 并入主混音 → 主混响 → 收尾 ───────── */
  applyPingPongDelay(horns, { delaySec: 0.75 * bs, wet: 0.17, feedback: 0.28, dampFc: 2700, lowCut: 250 });
  mix.addFrom(horns, 1);
  applyReverb(mix, {
    wet: 0.17,
    decay: 0.86,
    size: 1.05,
    damp: 0.36,
    lowCut: 190,
    highCut: 5600,
    preDelayMs: 20,
    cross: 0.3,
  });
  return finalizeLoop(mix, { targetPeak: 0.94, drive: 2.5, highpass: 26 });
}
