/**
 * 战斗音乐重设计 · 曲目乐理与节奏网格小工具（纯 TypeScript）
 */

/** 解析音名 → MIDI（C4 = 60；支持 # 升号与 b 降号，如 D2 / F#3 / Bb2） */
export function m(name: string): number {
  const match = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(name.trim());
  if (!match) throw new Error(`非法音名：${name}`);
  const letters: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let pc = letters[match[1].toUpperCase()];
  if (match[2] === '#') pc += 1;
  if (match[2] === 'b') pc -= 1;
  const octave = Number(match[3]);
  return 12 * (octave + 1) + pc;
}

export interface Hit {
  step: number;
  vel: number;
}

/**
 * 十六分音符网格节奏串：X = 重音 1.0，x = 常规 0.74，o = 轻音 0.45，其余字符为休止。
 * 每格 = 1 个十六分音符（0.25 拍），与小节长度解耦（4/4 用 16 格，7/8 用 14 格）。
 */
export function pat(spec: string): Hit[] {
  const out: Hit[] = [];
  for (let i = 0; i < spec.length; i += 1) {
    const ch = spec[i];
    let vel = 0;
    if (ch === 'X') vel = 1;
    else if (ch === 'x') vel = 0.74;
    else if (ch === 'o') vel = 0.45;
    if (vel > 0) out.push({ step: i, vel });
  }
  return out;
}

export interface Clock {
  bpm: number;
  bars: number;
  beatsPerBar: number;
  beatSec: number;
  barSec: number;
  /** 每小节十六分格数（4/4 = 16，7/8 = 14） */
  stepsPerBar: number;
  loopBeats: number;
  loopSec: number;
  loopSamples: number;
  sr: number;
}

export function makeClock(
  bpm: number,
  bars: number,
  beatsPerBar: number,
  sr: number,
): Clock {
  const beatSec = 60 / bpm;
  const loopBeats = bars * beatsPerBar;
  const loopSec = loopBeats * beatSec;
  const stepsPerBar = Math.round(beatsPerBar * 4);
  return {
    bpm,
    bars,
    beatsPerBar,
    beatSec,
    barSec: beatsPerBar * beatSec,
    stepsPerBar,
    loopBeats,
    loopSec,
    loopSamples: Math.round(loopSec * sr),
    sr,
  };
}

/** 小节 + 拍（可含小数）→ 循环内秒数 */
export function timeAtBeat(clock: Clock, bar: number, beat = 0): number {
  return (bar * clock.beatsPerBar + beat) * clock.beatSec;
}

/** 小节 + 十六分格（step 可为小数或跨小节整数）→ 循环内秒数 */
export function timeAtStep(clock: Clock, bar: number, step: number): number {
  return (bar * clock.beatsPerBar + step * 0.25) * clock.beatSec;
}

/** 音名或 MIDI → MIDI */
export function toMidi(pitch: number | string): number {
  return typeof pitch === 'number' ? pitch : m(pitch);
}

/** 乐句音符：`[小节内起始拍, 时值拍, 音高, 力度?]` */
export type PhraseNote = [atBeat: number, lenBeats: number, pitch: number | string, vel?: number];

/**
 * 从起始小节铺一段乐句（atBeat 相对起始小节，可跨小节）。
 * emit 回调实际写声部；defaultVel 为该乐句的整体力度。
 */
export function playPhrase(
  clock: Clock,
  startBar: number,
  phrase: PhraseNote[],
  emit: (t: number, dur: number, midi: number, vel: number) => void,
  defaultVel = 0.85,
): void {
  for (const [atBeat, lenBeats, pitch, vel] of phrase) {
    const midi = toMidi(pitch);
    const t = timeAtBeat(clock, startBar) + atBeat * clock.beatSec;
    emit(t, lenBeats * clock.beatSec, midi, (vel ?? 1) * defaultVel);
  }
}

/** 生成强力和弦音（根音 + 五度 + 八度） */
export function powerChord(rootMidi: number): number[] {
  return [rootMidi, rootMidi + 7, rootMidi + 12];
}

/** 重复执行 n 次 */
export function repeat(n: number, fn: (i: number) => void): void {
  for (let i = 0; i < n; i += 1) fn(i);
}

