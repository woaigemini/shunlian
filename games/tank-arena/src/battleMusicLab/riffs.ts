/**
 * 战斗音乐重设计 · 固定音型（Riff）排布辅助
 */

import { addBass, type BassOptions } from './synth';
import { timeAtStep, type Clock } from './score';
import type { StereoMix } from './dsp';

/**
 * 一小节的低音固定音型布局项：[十六分格, 相对根音的半音数, 力度 0..1]。
 * 时值自动取到下一击的间隔 × gate（同串回绕到下一小节第一击）。
 */
export type BassRiffStep = [step: number, semis: number, vel: number];

/** 按布局把一小节的低音固定音型写入混音（连奏/断奏由相邻击打间隔决定） */
export function playBassRiff(
  mix: StereoMix,
  clock: Clock,
  bar: number,
  rootMidi: number,
  layout: BassRiffStep[],
  opts: BassOptions,
  gate = 0.82,
): void {
  if (layout.length === 0) return;
  const sorted = [...layout].sort((a, b) => a[0] - b[0]);
  const first = sorted[0][0];
  for (let i = 0; i < sorted.length; i += 1) {
    const [step, semis, vel] = sorted[i];
    const nextStep = i + 1 < sorted.length ? sorted[i + 1][0] : clock.stepsPerBar + first;
    const gap = nextStep - step;
    const dur = Math.max(0.045, gap * 0.25 * clock.beatSec * gate);
    addBass(mix, timeAtStep(clock, bar, step), dur, rootMidi + semis, vel, opts);
  }
}

