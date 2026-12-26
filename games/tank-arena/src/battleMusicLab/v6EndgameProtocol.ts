/**
 * 战斗音乐重设计 V6「终局协议 / Endgame Protocol」（序章循环版）
 * 电影混合管弦 · 电子终局 · 120 BPM · D 和声小调 · 4 小节 4/4
 *
 * 只保留原第一段「序章 静默警报」并循环：
 * 超低冲击 + FM 钟琴玻璃琶音（Dm–Dm–Bb–A）+ 三共振峰合唱渐起 + 三角铺底 + 零星太鼓；
 * 已删去原末尾用于衔接 A 段的 Riser 上扬（避免循环接回开头时出现突兀的收尾推进）。
 * 音高调制由 index.ts 统一按段落施加。
 */

import { StereoMix } from './dsp';
import { getBattleVariantMeta } from './meta';
import { m, makeClock, timeAtBeat, timeAtStep } from './score';
import { addSubBoom, addTaiko } from './drums';
import { addFmBell } from './synth';
import { addChoir, addPad } from './ensemble';
import { applyPingPongDelay, applyReverb, finalizeLoop } from './effects';

/** 序章 FM 钟琴玻璃琶音：每小节 8 个音（十六分格） */
const INTRO_BELLS: Array<{ bar: number; notes: string[]; steps: number[] }> = [
  { bar: 0, notes: ['D5', 'F5', 'A5', 'D6', 'A5', 'F5', 'A5', 'D6'], steps: [0, 2, 4, 6, 8, 10, 12, 14] },
  { bar: 1, notes: ['D5', 'F5', 'A5', 'D6', 'E6', 'D6', 'A5', 'F5'], steps: [0, 2, 4, 6, 8, 10, 12, 14] },
  { bar: 2, notes: ['Bb4', 'D5', 'F5', 'Bb5', 'F5', 'D5', 'F5', 'Bb5'], steps: [0, 2, 4, 6, 8, 10, 12, 14] },
  { bar: 3, notes: ['A4', 'C#5', 'E5', 'A5', 'E5', 'C#5', 'E5', 'A5'], steps: [0, 2, 4, 6, 8, 10, 12, 14] },
];

export function renderEndgameProtocol(sr: number): {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
} {
  const meta = getBattleVariantMeta('endgame-protocol');
  const clock = makeClock(meta.bpm, meta.bars, meta.beatsPerBar, sr);
  const loop = clock.loopSamples;
  const bs = clock.beatSec;
  const mix = new StereoMix(loop, sr);
  const bellBus = new StereoMix(loop, sr);
  const at = (bar: number, beat = 0): number => timeAtBeat(clock, bar, beat);
  const st = (bar: number, step: number): number => timeAtStep(clock, bar, step);

  const prog = ['Dm', 'Dm', 'Bb', 'A'];
  const chords: Record<string, string[]> = {
    Dm: ['D3', 'F3', 'A3', 'D4'],
    Bb: ['Bb2', 'D3', 'F3', 'Bb3'],
    A: ['A2', 'C#3', 'E3', 'A3'],
  };

  /* ───────── FM 钟琴玻璃琶音（独立乒乓延迟总线） ───────── */
  for (const { bar, notes, steps } of INTRO_BELLS) {
    steps.forEach((step, k) => {
      addFmBell(bellBus, st(bar, step), 0.7 * bs, m(notes[k]), k % 4 === 0 ? 0.9 : 0.7, {
        gain: 0.12,
        ratio: 3.01,
        index: 2.2,
        indexDecay: 0.15,
        decay: 0.62,
        attack: 0.004,
        release: 0.42,
        detune: 5,
        spread: 0.46,
        sub: 0.2,
        pan: k % 2 === 0 ? -0.24 : 0.24,
      });
    });
  }

  /* ───────── 超低冲击与零星太鼓 ───────── */
  addSubBoom(mix, at(0, 0), { gain: 0.5, decay: 0.72, f0: 62, f1: 29 });
  addSubBoom(mix, at(2, 0), { gain: 0.46, decay: 0.7, f0: 60, f1: 29 });
  const taiko = (bar: number, step: number, gain: number, pan = 0): void => {
    addTaiko(mix, st(bar, step), {
      gain,
      pan,
      f0: 90,
      f1: 52,
      decay: 0.42,
      slap: 0.32,
      seed: 8100 + bar * 16 + step,
    });
  };
  taiko(1, 8, 0.34, -0.1);
  taiko(2, 8, 0.36, 0.12);
  taiko(3, 0, 0.4, -0.08);
  taiko(3, 8, 0.44, 0.1);

  /* ───────── 三共振峰合唱渐起与三角铺底 ───────── */
  const choirGain = [0.12, 0.13, 0.15, 0.17];
  for (let bar = 0; bar < 4; bar += 1) {
    const chord = chords[prog[bar]].map(m);
    addChoir(mix, at(bar, 0), 4 * bs - 0.08, chord, 0.72 + bar * 0.07, {
      gain: choirGain[bar],
      vowel: 'oh',
      attack: 0.36,
      release: 0.36,
      detune: 9,
      spread: 0.9,
      vibrato: 7,
    });
    addPad(mix, at(bar, 0), 4 * bs - 0.04, chord.slice(0, 3), 0.68 + bar * 0.06, {
      wave: 'tri',
      gain: 0.075,
      cutoff: 900,
      damp: 0.9,
      attack: 0.3,
      release: 0.3,
      detune: 7,
      spread: 0.85,
      sub: 0.2,
      lfoRate: 0.16,
      lfoDepth: 0.2,
    });
  }

  /* ───────── 钟琴总线延迟 + 主混响（空间最大的一首） ───────── */
  applyPingPongDelay(bellBus, { delaySec: 0.75 * bs, wet: 0.3, feedback: 0.36, dampFc: 3200, lowCut: 320 });
  mix.addFrom(bellBus, 1);

  applyReverb(mix, {
    wet: 0.24,
    decay: 0.88,
    size: 1.25,
    damp: 0.34,
    lowCut: 190,
    highCut: 6200,
    preDelayMs: 24,
    cross: 0.34,
  });
  return finalizeLoop(mix, { targetPeak: 0.94, drive: 2.0, highpass: 26 });
}
