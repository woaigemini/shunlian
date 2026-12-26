/**
 * 战斗音乐重设计 V2「沙暴狂飙 / Sandstorm Overdrive」
 * 沙漠摇滚 · 异域金属 · 126 BPM · E 弗里几亚属音阶 · 16 小节 4/4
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
  addClap,
  addCrash,
  addHat,
  addKick,
  addRim,
  addShaker,
  addSnare,
  addTom,
} from './drums';
import { addBass, addGuitar, addLead } from './synth';
import { addBrass, addPad } from './ensemble';
import { applyPingPongDelay, applyReverb, finalizeLoop } from './effects';

const LEAD_A: PhraseNote[] = [
  [0, 0.75, 'E4'], [0.75, 0.25, 'F4', 0.86], [1, 0.5, 'G#4'], [1.5, 0.5, 'A4', 0.9],
  [2, 0.75, 'B4'], [3, 0.25, 'A4', 0.86], [3.25, 0.25, 'G#4', 0.86], [3.5, 0.5, 'F4', 0.9],
  [4, 0.75, 'E4'], [4.75, 0.25, 'F4', 0.86], [5, 0.5, 'G#4'], [5.5, 0.5, 'B4', 0.9],
  [6, 1, 'C5'], [7, 0.5, 'B4', 0.9], [7.5, 0.5, 'A4', 0.86],
  [8, 0.75, 'F4'], [8.75, 0.25, 'G#4', 0.86], [9, 0.5, 'A4'], [9.5, 0.5, 'C5', 0.9],
  [10, 0.75, 'B4'], [10.75, 0.25, 'A4', 0.86], [11, 0.5, 'G#4'], [11.5, 0.5, 'F4', 0.9],
  [12, 1, 'E4'], [13, 0.5, 'G#4', 0.88], [13.5, 0.5, 'F4', 0.88], [14, 0.85, 'E4', 0.94],
];

const LEAD_A2: PhraseNote[] = [
  [0, 0.75, 'E4'], [0.75, 0.25, 'F4', 0.86], [1, 0.5, 'G#4'], [1.5, 0.5, 'A4', 0.9],
  [2, 0.75, 'B4'], [3, 0.25, 'C5', 0.88], [3.25, 0.25, 'B4', 0.86], [3.5, 0.5, 'A4', 0.9],
  [4, 1, 'G#4'], [5, 0.5, 'A4', 0.88], [5.5, 0.5, 'B4', 0.9],
  [6, 0.75, 'G#4'], [7, 0.5, 'F4', 0.88], [7.5, 0.5, 'E4', 0.86],
  [8, 0.75, 'G#4'], [8.75, 0.25, 'A4', 0.86], [9, 0.5, 'B4'], [9.5, 0.5, 'C5', 0.9],
  [10, 0.75, 'D5'], [10.75, 0.25, 'C5', 0.86], [11, 0.5, 'B4'], [11.5, 0.5, 'A4', 0.9],
  [12, 1, 'F4'], [13, 0.5, 'G#4', 0.88], [13.5, 0.5, 'B4', 0.9], [14, 1, 'G#4', 0.94],
  [15, 0.5, 'F4', 0.86], [15.5, 0.5, 'E4', 0.9],
];

const LEAD_B: PhraseNote[] = [
  [0, 1.75, 'A4', 0.9], [1.75, 0.25, 'B4', 0.86], [2, 1.25, 'C5'], [3.25, 0.25, 'B4', 0.86], [3.5, 0.5, 'A4', 0.86],
  [4, 1.5, 'F4', 0.9], [5.5, 0.5, 'A4', 0.88], [6, 1, 'C5'], [7, 0.5, 'B4', 0.88], [7.5, 0.5, 'A4', 0.86],
  [8, 1.5, 'G#4', 0.92], [9.5, 0.5, 'B4', 0.88], [10, 1.4, 'E5', 1], [11.5, 0.5, 'D5', 0.9],
  [12, 1.25, 'D5', 0.94], [13.25, 0.25, 'C5', 0.86], [13.5, 0.5, 'B4', 0.88],
  [14, 0.85, 'A4', 0.9], [15, 0.5, 'C5', 0.88], [15.5, 0.5, 'B4', 0.9],
];

export function renderSandstormOverdrive(sr: number): {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
} {
  const meta = getBattleVariantMeta('sandstorm-overdrive');
  const clock = makeClock(meta.bpm, meta.bars, meta.beatsPerBar, sr);
  const loop = clock.loopSamples;
  const bs = clock.beatSec;
  const mix = new StereoMix(loop, sr);
  const lead = new StereoMix(loop, sr);
  const at = (bar: number, beat = 0): number => timeAtBeat(clock, bar, beat);
  const st = (bar: number, step: number): number => timeAtStep(clock, bar, step);

  const rootNames = [
    'E2', 'E2', 'F2', 'E2',
    'E2', 'E2', 'G#2', 'F2',
    'A2', 'F2', 'E2', 'D2',
    'E2', 'E2', 'F2', 'D2',
  ];
  const roots = rootNames.map(m);

  const kick = (bar: number, step: number, vel = 1): void => {
    addKick(mix, st(bar, step), {
      gain: 0.86 * vel,
      f0: 142,
      f1: 52,
      pitchDecay: 0.03,
      decay: 0.2,
      click: 0.62,
      clickDecay: 0.004,
      drive: 1.75,
      seed: 2100 + bar * 16 + step,
    });
  };
  const snare = (bar: number, step: number, gain = 0.58, toneShift = 0): void => {
    addSnare(mix, st(bar, step), {
      gain,
      tone: 190 + toneShift,
      toneDecay: 0.062,
      noiseDecay: 0.115,
      noiseHp: 1250,
      noiseBp: 2250,
      snap: 0.78,
      body: 0.6,
      drive: 1.4,
      seed: 2200 + bar * 16 + step,
    });
  };

  /* ───────── 鼓组：A（切分摇滚）/ A′（加密）/ B（半拍放宽）/ A″（冲刺） ───────── */
  const kicks = [
    'X.....x...x..x..', 'X.....x...x..x..', 'X.....x...x.x.x.', 'X.....x...x..x..',
    'X..x..x...x.x...', 'X..x..x...x.x...', 'X..x..x...x.x.x.', 'X..x..x...x.x.x.',
    'X.........x.....', 'X.........x.....', 'X.........x.....', 'X.......x.x.....',
    'X..x..x...x.x.x.', 'X..x..x...x.x.x.', 'X..x..x...x.x.x.', 'X..x..x...x.x.x.',
  ];
  for (let bar = 0; bar < 16; bar += 1) {
    const half = bar >= 8 && bar < 12;
    for (const h of pat(kicks[bar])) kick(bar, h.step, h.step === 0 ? 1 : 0.84 * h.vel + 0.12);
    if (!half) {
      snare(bar, 4, 0.56, 0);
      snare(bar, 12, 0.6, 2);
      if (bar % 2 === 1) snare(bar, 15, 0.2, 6);
      if (bar >= 4 && bar % 2 === 0) snare(bar, 7, 0.16, 4);
      addClap(mix, st(bar, 12), { gain: 0.22, fc: 1350, decay: 0.13, bursts: 3, spread: 0.62, seed: 2300 + bar });
      if (bar >= 4) addClap(mix, st(bar, 4), { gain: 0.15, fc: 1400, decay: 0.11, bursts: 3, spread: 0.55, seed: 2350 + bar });
    } else {
      // B 段半拍：大通鼓/军鼓打 3 拍（step 8），底鼓压 1 拍与 2.5 拍
      snare(bar, 8, 0.5, -6);
      addTom(mix, st(bar, 8), { gain: 0.34, f0: 104, f1: 62, decay: 0.32, slap: 0.3, pan: 0.2, seed: 2380 + bar });
      if (bar === 11) {
        for (let s = 12; s < 16; s += 1) snare(bar, s, 0.2 + (s - 12) * 0.06, 4 + s);
      }
    }

    // 闭镲八分 + 沙锤十六分（B 段减薄）
    for (let s = 0; s < 16; s += 2) {
      addHat(mix, st(bar, s), {
        gain: half ? (s % 4 === 0 ? 0.055 : 0.036) : s % 4 === 0 ? 0.082 : 0.06,
        decay: half ? 0.02 : 0.026,
        pan: 0.22,
        tone: 1.02,
        seed: 2400 + bar * 16 + s,
      });
    }
    if (bar >= 4) {
      addHat(mix, st(bar, 14), { gain: 0.075, decay: 0.17, pan: -0.24, tone: 1.04, seed: 2450 + bar });
    }
    if (bar >= 12) {
      addHat(mix, st(bar, 6), { gain: 0.066, decay: 0.15, pan: 0.22, tone: 1.03, seed: 2470 + bar });
    }
    const shakerGain = half ? 0.052 : 0.062;
    for (let s = 0; s < 16; s += 1) {
      addShaker(mix, st(bar, s), {
        gain: s % 4 === 0 ? shakerGain * 1.25 : s % 2 === 0 ? shakerGain : shakerGain * 0.72,
        pan: 0.32,
        fc: 5900,
        decay: 0.03,
        seed: 2500 + bar * 16 + s,
      });
    }

    // 手鼓层：边击切分 + 通鼓句尾
    const rimSteps = half ? [4, 11] : [2, 7, 14];
    rimSteps.forEach((s, k) => {
      addRim(mix, st(bar, s), { gain: 0.2, pan: k % 2 === 0 ? -0.28 : 0.28, freq: 1680 + k * 90, seed: 2600 + bar * 8 + s });
    });
    if (bar % 4 === 3) {
      const tomFill: Array<[number, number, number, number]> = [
        [11, 132, 0.28, 0.36], [12, 118, 0.36, 0.44], [13, 104, 0.42, 0.52], [14, 92, 0.5, 0.62], [15, 82, 0.56, 0.74],
      ];
      for (const [s, f0, pan, g] of tomFill) {
        addTom(mix, st(bar, s), { gain: g, f0, f1: f0 * 0.62, decay: 0.22, slap: 0.34, pan, seed: 2700 + bar * 16 + s });
      }
    } else if (bar >= 4 && !half) {
      addTom(mix, st(bar, 10), { gain: 0.26, f0: 128, f1: 82, decay: 0.2, slap: 0.28, pan: -0.3, seed: 2750 + bar });
    }
  }
  addCrash(mix, at(0, 0), { gain: 0.17, decay: 1.15, tone: 1.06, pan: -0.12, seed: 2801 });
  addCrash(mix, at(4, 0), { gain: 0.24, decay: 1.2, tone: 1.08, pan: 0.14, seed: 2802 });
  addCrash(mix, at(6, 0), { gain: 0.13, decay: 1.0, tone: 1.02, pan: -0.18, seed: 2803 });
  addCrash(mix, at(8, 0), { gain: 0.2, decay: 1.3, tone: 0.96, pan: 0.1, seed: 2804 });
  addCrash(mix, at(12, 0), { gain: 0.26, decay: 1.25, tone: 1.08, pan: -0.1, seed: 2805 });
  addCrash(mix, at(14, 0), { gain: 0.15, decay: 1.0, tone: 1.02, pan: 0.16, seed: 2806 });

  /* ───────── 拨弦贝斯：根音—高八度跳进 ───────── */
  const bassA: Array<[number, number, number]> = [
    [0, 0, 1], [2, 12, 0.74], [3, 0, 0.62], [6, 0, 0.86], [8, 12, 0.72], [10, 0, 0.9], [12, 0, 0.72], [13, 12, 0.8], [14, 7, 0.7],
  ];
  const bassA2: Array<[number, number, number]> = [
    [0, 0, 1], [2, 12, 0.74], [3, 0, 0.64], [6, 0, 0.86], [8, 12, 0.74], [10, 0, 0.9], [11, 12, 0.62], [12, 0, 0.74], [14, 7, 0.72], [15, 12, 0.78],
  ];
  const bassB: Array<[number, number, number]> = [
    [0, 0, 0.96], [2, 0, 0.6], [4, 12, 0.68], [8, 0, 0.9], [10, 7, 0.68], [12, 12, 0.72], [14, 0, 0.78],
  ];
  const playBass = (bar: number, layout: Array<[number, number, number]>, gain: number): void => {
    const sorted = [...layout].sort((a, b) => a[0] - b[0]);
    for (let i = 0; i < sorted.length; i += 1) {
      const [step, semis, vel] = sorted[i];
      const next = i + 1 < sorted.length ? sorted[i + 1][0] : clock.stepsPerBar + sorted[0][0];
      const dur = Math.max(0.05, (next - step) * 0.25 * bs * 0.86);
      addBass(mix, st(bar, step), dur, roots[bar] + semis, vel, {
        style: 'pick',
        gain,
        cutoff: 820,
        envAmt: 1150,
        envDecay: 0.06,
        drive: 1.8,
        sub: 0.4,
        pulse: 0.26,
        detune: 6,
        sustain: 0.62,
      });
    }
  };
  for (let bar = 0; bar < 4; bar += 1) playBass(bar, bassA, 0.43);
  for (let bar = 4; bar < 8; bar += 1) playBass(bar, bassA2, 0.45);
  for (let bar = 8; bar < 12; bar += 1) playBass(bar, bassB, 0.44);
  for (let bar = 12; bar < 16; bar += 1) playBass(bar, bassA2, 0.46);

  /* ───────── 双轨失真节奏吉他 ───────── */
  const guitarBar = (bar: number, pattern: string, gain: number, openSteps: number[]): void => {
    const chord = powerChord(roots[bar] + 12);
    for (const h of pat(pattern)) {
      const open = openSteps.includes(h.step);
      addGuitar(mix, st(bar, h.step), (open ? 0.34 : 0.17) * bs, chord, h.vel, {
        gain: open ? gain : gain * 0.9,
        mute: !open,
        bright: 1.06,
        drive: open ? 8.8 : 6.6,
        seed: 3100 + bar * 16 + h.step,
      });
    }
  };
  // A 段先只给轻闷音，A′ 才全面切入
  for (let bar = 0; bar < 4; bar += 1) guitarBar(bar, 'x.x.x.x.x.x.x.x.', 0.15, []);
  for (let bar = 4; bar < 8; bar += 1) guitarBar(bar, 'X..x..x.x.X..x.x', 0.27, [0, 10]);
  for (let bar = 8; bar < 12; bar += 1) {
    // B 段：整小节开放强力和弦颤音 + 句尾闷音
    const chord = powerChord(roots[bar] + 12);
    addGuitar(mix, at(bar, 0), 3.3 * bs, chord, 0.72, { gain: 0.2, mute: false, bright: 0.92, drive: 7.6, seed: 3300 + bar });
    addGuitar(mix, st(bar, 14), 0.22 * bs, chord, 0.8, { gain: 0.2, mute: true, bright: 0.95, drive: 6.4, seed: 3340 + bar });
  }
  for (let bar = 12; bar < 16; bar += 1) guitarBar(bar, 'X..x..x.x.X..x.x', 0.29, [0, 10]);
  // A″ 末两小节：吉他加花
  guitarBar(14, 'X..x..x.x.X.xx.x', 0.3, [0, 10]);
  guitarBar(15, 'X..x..x.x.X.x.x.', 0.29, [0, 10]);

  /* ───────── 蛇形锯齿主音（独立延迟总线） ───────── */
  const leadOpts = {
    style: 'saw' as const,
    gain: 0.235,
    attack: 0.007,
    decay: 0.22,
    sustain: 0.78,
    release: 0.13,
    cutoff: 2250,
    envAmt: 2100,
    envDecay: 0.11,
    drive: 1.5,
    detune: 9,
    spread: 0.58,
    vibrato: 11,
    vibratoRate: 5.8,
    vibratoDelay: 0.12,
    pulse: 0.2,
    octaveBlend: 0.24,
  };
  const emitLead = (t: number, dur: number, midi: number, vel: number): void => {
    addLead(lead, t, dur, midi, vel, leadOpts);
  };
  playPhrase(clock, 0, LEAD_A, emitLead, 0.92);
  playPhrase(clock, 4, LEAD_A2, emitLead, 0.95);
  playPhrase(clock, 8, LEAD_B, emitLead, 0.98);
  playPhrase(clock, 12, LEAD_A2, emitLead, 1);
  // A″ 高八度叠奏
  playPhrase(clock, 12, LEAD_A2, (t, dur, midi, vel) => {
    addLead(lead, t, dur, midi + 12, vel, { ...leadOpts, gain: 0.09, sustain: 0.7 });
  }, 1);
  applyPingPongDelay(lead, { delaySec: 0.75 * bs, wet: 0.3, feedback: 0.33, dampFc: 3200, lowCut: 300 });
  mix.addFrom(lead, 1);

  /* ───────── 铜管刺点 / 铺底 ───────── */
  addBrass(mix, at(4, 0), 1.8 * bs, [m('E3'), m('B3')], 0.66, { gain: 0.16, cutoff: 840, bright: 0.8, attack: 0.03, decay: 0.18, sustain: 0.7, release: 0.12, subOctave: 0.3, drive: 1.3, spread: 0.45 });
  addBrass(mix, at(5, 2.5), 0.4 * bs, [m('E3'), m('B3')], 0.8, { gain: 0.19, cutoff: 960, bright: 0.9, attack: 0.02, release: 0.1, drive: 1.35, spread: 0.45 });
  addBrass(mix, at(6, 0), 1.8 * bs, [m('G#3'), m('D#4')], 0.7, { gain: 0.17, cutoff: 900, bright: 0.86, attack: 0.028, decay: 0.18, sustain: 0.72, release: 0.12, subOctave: 0.25, drive: 1.3, spread: 0.45 });
  addBrass(mix, at(7, 0), 2.4 * bs, [m('F3'), m('C4')], 0.78, { gain: 0.18, cutoff: 900, bright: 0.86, attack: 0.03, decay: 0.2, sustain: 0.74, release: 0.14, subOctave: 0.3, drive: 1.3, spread: 0.45 });
  addBrass(mix, at(7, 3), 0.45 * bs, [m('F3'), m('C4'), m('F4')], 0.9, { gain: 0.22, cutoff: 1080, bright: 0.95, attack: 0.02, release: 0.1, drive: 1.4, spread: 0.5 });
  for (let bar = 12; bar < 16; bar += 1) {
    const chordMap: Record<string, string[]> = bar === 14 ? { F: ['F3', 'C4', 'F4'] } : bar === 15 ? { D: ['D3', 'A3', 'D4'] } : { E: ['E3', 'B3', 'E4'] };
    const chord = chordMap[rootNames[bar].slice(0, -1)] ?? ['E3', 'B3'];
    addBrass(mix, at(bar, 0), 0.55 * bs, chord.map(m), 0.84, { gain: 0.19, cutoff: 1000, bright: 0.92, attack: 0.022, decay: 0.16, sustain: 0.74, release: 0.1, subOctave: 0.28, drive: 1.38, spread: 0.5 });
    addBrass(mix, at(bar, 2), 0.6 * bs, chord.map(m), 0.88, { gain: 0.2, cutoff: 1040, bright: 0.94, attack: 0.022, decay: 0.16, sustain: 0.74, release: 0.1, subOctave: 0.28, drive: 1.38, spread: 0.5 });
    addBrass(mix, at(bar, 3), 0.42 * bs, chord.map(m), 0.86, { gain: 0.19, cutoff: 1020, bright: 0.92, attack: 0.02, decay: 0.14, sustain: 0.72, release: 0.1, subOctave: 0.28, drive: 1.36, spread: 0.5 });
  }
  // 暖色三角铺底（A 与 B）
  const padChords: Array<[number, number, string[]]> = [
    [0, 4, ['E3', 'B3', 'E4']], [2, 2, ['F3', 'C4', 'F4']],
    [4, 4, ['E3', 'B3', 'E4']], [6, 2, ['G#3', 'D#4', 'G#4']], [7, 1, ['F3', 'C4', 'F4']],
    [8, 1, ['A3', 'C4', 'E4']], [9, 1, ['F3', 'A3', 'C4']], [10, 1, ['E3', 'G#3', 'B3']], [11, 1, ['D3', 'F3', 'A3']],
  ];
  for (const [bar, lenBars, chord] of padChords) {
    addPad(mix, at(bar, 0), lenBars * 4 * bs - 0.1, chord.map(m), 0.8, {
      wave: 'tri',
      gain: 0.1,
      cutoff: 1250,
      attack: 0.12,
      release: 0.3,
      spread: 0.7,
      sub: 0.16,
      detune: 6,
    });
  }

  /* ───────── 总线混响与收尾：干、烈、往前冲 ───────── */
  applyReverb(mix, {
    wet: 0.115,
    decay: 0.8,
    size: 0.92,
    damp: 0.42,
    lowCut: 210,
    highCut: 6200,
    preDelayMs: 14,
    cross: 0.28,
  });
  return finalizeLoop(mix, { targetPeak: 0.93, drive: 1.9, highpass: 28 });
}
