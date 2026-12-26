/**
 * 战斗音乐重设计 · 基础 DSP（纯 TypeScript，零依赖，Node 烘焙与浏览器共用）
 *
 * 提供振荡器（polyBLEP 锯齿/脉冲、三角、正弦）、状态变量滤波器、一阶高通/低通、
 * 包络、确定性随机数、等功率声像以及「三周期连续渲染」立体声混音缓冲 StereoMix。
 *
 * 三周期约定：所有乐器的每个事件同时写入第 0/1/2 个循环周期的相同位置，
 * 尾音与混响/延迟自然溢入下一周期；总线效果跑满三周期后只截取中间周期，
 * 因此循环接缝处逐采样连续，没有任何淡入淡出。
 */

export const TAU = Math.PI * 2;
export const REDESIGN_SR = 44100;

export function clampNum(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** MIDI 音高 → 频率（A4 = 69 = 440Hz） */
export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** 确定性伪随机数（mulberry32），保证同一参数重复渲染逐采样一致 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 等功率声像：返回 [左增益, 右增益] */
export function panGains(pan: number): [number, number] {
  const p = clampNum(pan, -1, 1);
  const a = ((p + 1) * Math.PI) / 4;
  return [Math.cos(a), Math.sin(a)];
}

/** polyBLEP 锯齿波（phase ∈ [0,1)，dt = f/sr） */
export function sawPoly(phase: number, dt: number): number {
  let v = 2 * phase - 1;
  if (dt > 0) {
    if (phase < dt) {
      const x = phase / dt;
      v -= x + x - x * x - 1;
    } else if (phase > 1 - dt) {
      const x = (phase - 1) / dt;
      v -= x * x + x + x + 1;
    }
  }
  return v;
}

/** polyBLEP 脉冲波（duty 占空比） */
export function pulsePoly(phase: number, dt: number, duty: number): number {
  const shifted = phase + 1 - duty;
  const p2 = shifted >= 1 ? shifted - 1 : shifted;
  return (sawPoly(phase, dt) - sawPoly(p2, dt)) * 0.5;
}

export function triWave(phase: number): number {
  return 1 - 4 * Math.abs(phase - 0.5);
}

/** 频率 → Chamberlin SVF 系数（限制在上限内避免发散） */
export function cutoffToF(fc: number, sr: number = REDESIGN_SR): number {
  return 2 * Math.sin((Math.PI * clampNum(fc, 20, sr * 0.17)) / sr);
}

/**
 * ADSR 包络：attack（正弦上升）→ decay（指数衰减到 sustain）→ release（余弦收尾）。
 * 与 src/maps/mapMusic.ts 的包络定义保持一致，方便复用已有听感经验。
 */
export function adsrEnv(
  t: number,
  dur: number,
  attack: number,
  decay: number,
  sustain: number,
  release: number,
): number {
  if (t < 0) return 0;
  if (t < attack) return Math.sin((t / attack) * Math.PI * 0.5);
  if (t < attack + decay) {
    const k = (t - attack) / Math.max(1e-5, decay);
    return sustain + (1 - sustain) * Math.exp(-4 * k);
  }
  if (t < dur) return sustain;
  if (t < dur + release) return sustain * Math.cos(((t - dur) / release) * Math.PI * 0.5);
  return 0;
}

/** 打击乐指数包络：线性起音 + 指数衰减 */
export function percEnv(t: number, attack: number, decay: number): number {
  if (t < 0) return 1e-9;
  if (t < attack) return t / Math.max(1e-5, attack);
  return Math.exp(-(t - attack) / Math.max(1e-5, decay));
}

/** 快速 tanh 饱和（软削波），用于过载/失真音色 */
export function sat(x: number, drive: number): number {
  return Math.tanh(x * drive);
}

/** Chamberlin 状态变量滤波器：同时给出低通/带通/高通 */
export class SVF {
  low = 0;
  band = 0;
  high = 0;

  reset(): void {
    this.low = 0;
    this.band = 0;
    this.high = 0;
  }

  /** 处理一个采样，返回低通输出；band/high 保留在字段里 */
  process(x: number, f: number, damp: number): number {
    this.high = x - this.low - damp * this.band;
    this.band += f * this.high;
    this.low += f * this.band;
    return this.low;
  }
}

/** 一阶 RC 高通（去直流/收低频） */
export class OnePoleHP {
  private xPrev = 0;
  private yPrev = 0;

  process(x: number, fc: number, sr: number = REDESIGN_SR): number {
    const rc = 1 / (TAU * Math.max(1, fc));
    const a = rc / (rc + 1 / sr);
    const y = a * (this.yPrev + x - this.xPrev);
    this.xPrev = x;
    this.yPrev = y;
    return y;
  }
}

/** 一阶 RC 低通 */
export class OnePoleLP {
  private y = 0;
  private readonly a: number;

  constructor(fc: number, sr: number = REDESIGN_SR) {
    this.a = 1 - Math.exp((-TAU * Math.max(1, fc)) / sr);
  }

  process(x: number): number {
    this.y += this.a * (x - this.y);
    return this.y;
  }
}

/** 三周期连续渲染的立体声混音缓冲 */
export class StereoMix {
  readonly sr: number;
  readonly loopSamples: number;
  readonly totalSamples: number;
  readonly left: Float32Array;
  readonly right: Float32Array;

  constructor(loopSamples: number, sr: number = REDESIGN_SR) {
    this.sr = sr;
    this.loopSamples = loopSamples;
    this.totalSamples = loopSamples * 3;
    this.left = new Float32Array(this.totalSamples);
    this.right = new Float32Array(this.totalSamples);
  }

  /** 把另一个三周期混音按增益叠加进当前混音 */
  addFrom(other: StereoMix, gain = 1): void {
    const l = this.left;
    const r = this.right;
    const ol = other.left;
    const or = other.right;
    for (let i = 0; i < l.length; i += 1) {
      l[i] += ol[i] * gain;
      r[i] += or[i] * gain;
    }
  }
}

