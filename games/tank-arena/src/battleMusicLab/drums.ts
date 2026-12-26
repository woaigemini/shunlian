/**
 * 战斗音乐重设计 · 打击乐与音效（纯 TypeScript，零依赖）
 *
 * 覆盖六种重设计方向所需的不同鼓组语汇：
 * 电子重底鼓 / 摇滚底鼓、军鼓、拍手、开闭镲、吊镲、通鼓（可调音作定音鼓）、
 * 太鼓、铁砧（工业金属敲击）、边击、沙锤、噪声上扬 Riser、超低频冲击 Sub Boom。
 * 每个函数把事件写入三周期 StereoMix，尾音自然跨越循环接缝。
 */

import {
  SVF,
  TAU,
  clampNum,
  cutoffToF,
  mulberry32,
  panGains,
  percEnv,
  type StereoMix,
} from './dsp';

export interface KickOptions {
  gain?: number;
  /** 起始音高（Hz） */
  f0?: number;
  /** 落点音高（Hz） */
  f1?: number;
  pitchDecay?: number;
  /** 幅度指数衰减时间常数（秒） */
  decay?: number;
  /** 起音噪声「咔哒」量 */
  click?: number;
  clickDecay?: number;
  drive?: number;
  /** 总发声时长（秒），不传按 decay 推算 */
  length?: number;
  pan?: number;
  seed?: number;
}

/** 底鼓：正弦音高下扫 + 瞬态噪声 + tanh 过载（电子/摇滚通过参数区分） */
export function addKick(mix: StereoMix, t: number, opts: KickOptions = {}): void {
  const sr = mix.sr;
  const gain = opts.gain ?? 0.95;
  const f0 = opts.f0 ?? 165;
  const f1 = opts.f1 ?? 48;
  const pitchDecay = opts.pitchDecay ?? 0.042;
  const decay = opts.decay ?? 0.26;
  const click = opts.click ?? 0.5;
  const clickDecay = opts.clickDecay ?? 0.0045;
  const drive = opts.drive ?? 1.9;
  const length = opts.length ?? Math.min(1.6, Math.max(0.16, decay * 5));
  const [gl, gr] = panGains(opts.pan ?? 0);
  const lenSamples = Math.ceil(length * sr);
  const start = Math.round(t * sr);
  const invDrive = 1 / Math.tanh(drive);
  const hpF = cutoffToF(1800, sr);

  for (let c = 0; c < 3; c += 1) {
    const base = c * mix.loopSamples + start;
    const rng = mulberry32((opts.seed ?? 101) + Math.round(t * 1000));
    const hp = new SVF();
    let phase = 0;
    for (let s = 0; s <= lenSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const f = f1 + (f0 - f1) * Math.exp(-tt / pitchDecay);
      phase += f / sr;
      if (phase >= 1) phase -= 1;
      const body = Math.sin(TAU * phase) * Math.exp(-tt / decay);
      let out: number;
      if (click > 0 && s < Math.ceil(clickDecay * 8 * sr)) {
        hp.process(rng() * 2 - 1, hpF, 0.9);
        const tick = hp.high * Math.exp(-tt / clickDecay) * click * Math.min(1, tt / 0.0008);
        out = Math.tanh((body + tick) * drive) * invDrive;
      } else {
        out = Math.tanh(body * drive) * invDrive;
      }
      const fade = s > lenSamples - 48 ? (lenSamples - s) / 48 : 1;
      out *= gain * fade;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
    }
  }
}

export interface SnareOptions {
  gain?: number;
  tone?: number;
  toneDecay?: number;
  noiseDecay?: number;
  noiseHp?: number;
  noiseBp?: number;
  snap?: number;
  body?: number;
  drive?: number;
  pan?: number;
  length?: number;
  seed?: number;
}

/** 军鼓：双正弦鼓皮 + 带通/高通噪声响弦 + 轻过载 */
export function addSnare(mix: StereoMix, t: number, opts: SnareOptions = {}): void {
  const sr = mix.sr;
  const gain = opts.gain ?? 0.56;
  const tone = opts.tone ?? 185;
  const toneDecay = opts.toneDecay ?? 0.07;
  const noiseDecay = opts.noiseDecay ?? 0.13;
  const noiseHp = opts.noiseHp ?? 1100;
  const noiseBp = opts.noiseBp ?? 2100;
  const snap = opts.snap ?? 0.72;
  const body = opts.body ?? 0.62;
  const drive = opts.drive ?? 1.35;
  const length = opts.length ?? Math.min(1.2, Math.max(0.18, Math.max(toneDecay, noiseDecay) * 5.5));
  const [gl, gr] = panGains(opts.pan ?? 0);
  const lenSamples = Math.ceil(length * sr);
  const start = Math.round(t * sr);
  const invDrive = 1 / Math.tanh(drive);
  const fHp = cutoffToF(noiseHp, sr);
  const fBp = cutoffToF(noiseBp, sr);

  for (let c = 0; c < 3; c += 1) {
    const base = c * mix.loopSamples + start;
    const rng = mulberry32((opts.seed ?? 202) + Math.round(t * 1000));
    const svfHp = new SVF();
    const svfBp = new SVF();
    let p1 = 0;
    let p2 = 0;
    for (let s = 0; s <= lenSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const drop = 1 + 0.65 * Math.exp(-tt / 0.013);
      p1 += (tone * drop) / sr;
      p2 += (tone * 1.63 * (1 + 0.45 * Math.exp(-tt / 0.011))) / sr;
      if (p1 >= 1) p1 -= 1;
      if (p2 >= 1) p2 -= 1;
      const skin = (Math.sin(TAU * p1) + 0.5 * Math.sin(TAU * p2)) * Math.exp(-tt / toneDecay) * body;
      let wires = 0;
      if (snap > 0) {
        svfHp.process(rng() * 2 - 1, fHp, 0.95);
        const hi = svfHp.high;
        svfBp.process(hi, fBp, 0.75);
        wires = (hi * 0.55 + svfBp.band * 0.9) * Math.exp(-tt / noiseDecay) * snap;
      }
      const out = Math.tanh((skin + wires) * drive) * invDrive * gain;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
    }
  }
}

export interface ClapOptions {
  gain?: number;
  /** 带通中心频率（Hz） */
  fc?: number;
  decay?: number;
  /** 拍手次数（含尾音前的小反射） */
  bursts?: number;
  /** 立体声展宽 0..1（左右独立噪声） */
  spread?: number;
  pan?: number;
  seed?: number;
}

/** 拍手：多次错位带通噪声脉冲 + 尾音，左右独立噪声展宽 */
export function addClap(mix: StereoMix, t: number, opts: ClapOptions = {}): void {
  const sr = mix.sr;
  const gain = opts.gain ?? 0.34;
  const fc = opts.fc ?? 1300;
  const decay = opts.decay ?? 0.15;
  const bursts = opts.bursts ?? 3;
  const spread = clampNum(opts.spread ?? 0.5, 0, 1);
  const [pl, pr] = panGains(opts.pan ?? 0);
  const gap = 0.0115;
  const tailStart = gap * (bursts - 1);
  const length = tailStart + 0.02 + decay * 4.5;
  const lenSamples = Math.ceil(length * sr);
  const start = Math.round(t * sr);
  const fBp = cutoffToF(fc, sr);
  const fHp = cutoffToF(Math.max(350, fc * 0.42), sr);

  for (let c = 0; c < 3; c += 1) {
    const base = c * mix.loopSamples + start;
    const rngL = mulberry32((opts.seed ?? 303) + Math.round(t * 1000));
    const rngR = mulberry32((opts.seed ?? 303) + Math.round(t * 1000) + 977);
    const bpL = new SVF();
    const bpR = new SVF();
    const hpL = new SVF();
    const hpR = new SVF();
    for (let s = 0; s <= lenSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      let env = 0;
      for (let b = 0; b < bursts; b += 1) {
        const dt = tt - b * gap;
        if (dt >= 0) env += Math.exp(-dt / 0.0085) * (b === bursts - 1 ? 1 : 0.72);
      }
      if (tt >= tailStart) env += 0.82 * Math.exp(-(tt - tailStart) / decay);
      const nL = rngL() * 2 - 1;
      const nR = rngR() * 2 - 1;
      hpL.process(nL, fHp, 0.9);
      hpR.process(nR, fHp, 0.9);
      bpL.process(hpL.high, fBp, 0.62);
      bpR.process(hpR.high, fBp, 0.62);
      const mid = (bpL.band + bpR.band) * 0.5;
      const outL = (mid + bpL.band * spread) * env * gain * 1.5;
      const outR = (mid + bpR.band * spread) * env * gain * 1.5;
      mix.left[idx] += outL * pl;
      mix.right[idx] += outR * pr;
    }
  }
}

export interface HatOptions {
  gain?: number;
  decay?: number;
  /** 金属噪声音高倍率 0.7..1.6 */
  tone?: number;
  pan?: number;
  seed?: number;
}

const HAT_RATIOS = [2, 3.01, 4.17, 5.43, 6.79, 8.21];

/** 开/闭镲：6 路非谐方波金属簇 + 白噪声，经两级高通，短促或长嘶 */
export function addHat(mix: StereoMix, t: number, opts: HatOptions = {}): void {
  const sr = mix.sr;
  const gain = opts.gain ?? 0.14;
  const decay = opts.decay ?? 0.028;
  const tone = opts.tone ?? 1;
  const [gl, gr] = panGains(opts.pan ?? 0.18);
  const length = Math.min(1.1, decay * 5.5 + 0.015);
  const lenSamples = Math.ceil(length * sr);
  const start = Math.round(t * sr);
  const phases = new Float64Array(HAT_RATIOS.length);
  const dts = HAT_RATIOS.map((r) => (205 * r * tone) / sr);

  for (let c = 0; c < 3; c += 1) {
    const base = c * mix.loopSamples + start;
    const rng = mulberry32((opts.seed ?? 404) + Math.round(t * 1000));
    phases.fill(0.13);
    const hp1 = new SVF();
    const hp2 = new SVF();
    const f1 = cutoffToF(6400 * tone, sr);
    const f2 = cutoffToF(5200 * tone, sr);
    for (let s = 0; s <= lenSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      let metal = 0;
      for (let k = 0; k < HAT_RATIOS.length; k += 1) {
        let p = phases[k] + dts[k];
        if (p >= 1) p -= 1;
        phases[k] = p;
        metal += p < 0.5 ? 1 : -1;
      }
      metal /= HAT_RATIOS.length;
      const raw = metal * 0.85 + (rng() * 2 - 1) * 0.42;
      hp1.process(raw, f1, 0.8);
      hp2.process(hp1.high, f2, 0.8);
      let env = percEnv(tt, 0.0012, decay);
      // 收尾 2ms 防截断
      const remain = lenSamples - s;
      if (remain < 48) env *= remain / 48;
      const out = hp2.high * env * gain;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
    }
  }
}

export interface CrashOptions {
  gain?: number;
  decay?: number;
  tone?: number;
  pan?: number;
  seed?: number;
}

/** 吊镲：左右独立噪声金属簇，高通后长衰减 */
export function addCrash(mix: StereoMix, t: number, opts: CrashOptions = {}): void {
  const sr = mix.sr;
  const gain = opts.gain ?? 0.3;
  const decay = opts.decay ?? 1.05;
  const tone = opts.tone ?? 1;
  const [pl, pr] = panGains(opts.pan ?? 0);
  const length = Math.min(4.8, decay * 4.4); // 略短于纯指数尾部，位于 -78dB 级
  const lenSamples = Math.ceil(length * sr);
  const start = Math.round(t * sr);
  const ratios = [1, 1.48, 2.11, 2.83, 3.57, 4.41, 5.2];

  for (let c = 0; c < 3; c += 1) {
    const base = c * mix.loopSamples + start;
    const rngL = mulberry32((opts.seed ?? 505) + Math.round(t * 1000));
    const rngR = mulberry32((opts.seed ?? 505) + Math.round(t * 1000) + 613);
    const hpL1 = new SVF();
    const hpL2 = new SVF();
    const hpR1 = new SVF();
    const hpR2 = new SVF();
    const phL = new Float64Array(ratios.length);
    const phR = new Float64Array(ratios.length);
    for (let s = 0; s <= lenSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      let mL = 0;
      let mR = 0;
      for (let k = 0; k < ratios.length; k += 1) {
        const fl = (330 * ratios[k] * tone * (1 + (k % 2 ? 0.011 : -0.009))) / sr;
        const fr = (330 * ratios[k] * tone * (1 + (k % 2 ? -0.013 : 0.008))) / sr;
        let p = phL[k] + fl;
        if (p >= 1) p -= 1;
        phL[k] = p;
        mL += p < 0.5 ? 1 : -1;
        p = phR[k] + fr;
        if (p >= 1) p -= 1;
        phR[k] = p;
        mR += p < 0.5 ? 1 : -1;
      }
      mL = (mL / ratios.length) * 0.7 + (rngL() * 2 - 1) * 0.7;
      mR = (mR / ratios.length) * 0.7 + (rngR() * 2 - 1) * 0.7;
      hpL1.process(mL, cutoffToF(3600 * tone, sr), 0.78);
      hpL2.process(hpL1.high, cutoffToF(5200 * tone, sr), 0.82);
      hpR1.process(mR, cutoffToF(3600 * tone, sr), 0.78);
      hpR2.process(hpR1.high, cutoffToF(5200 * tone, sr), 0.82);
      let env = percEnv(tt, 0.002, decay * 0.62) * 0.72 + 0.28 * Math.exp(-tt / (decay * 1.4));
      const remain = lenSamples - s;
      if (remain < 96) env *= remain / 96;
      const outL = hpL2.high * env * gain * 0.62;
      const outR = hpR2.high * env * gain * 0.62;
      mix.left[idx] += outL * pl;
      mix.right[idx] += outR * pr;
    }
  }
}

export interface TomOptions {
  gain?: number;
  /** 鼓皮起始音高（Hz） */
  f0?: number;
  /** 落点音高（Hz），默认 f0 * 0.7 */
  f1?: number;
  decay?: number;
  pitchDecay?: number;
  /** 敲击噪声量 */
  slap?: number;
  pan?: number;
  seed?: number;
}

/** 通鼓 / 定音鼓：可调音正弦下扫 + 敲击噪声，长 decay 大 f0 即可作定音鼓 */
export function addTom(mix: StereoMix, t: number, opts: TomOptions = {}): void {
  const sr = mix.sr;
  const gain = opts.gain ?? 0.46;
  const f0 = opts.f0 ?? 120;
  const f1 = opts.f1 ?? f0 * 0.68;
  const decay = opts.decay ?? 0.26;
  const pitchDecay = opts.pitchDecay ?? 0.055;
  const slap = opts.slap ?? 0.24;
  const [gl, gr] = panGains(opts.pan ?? 0);
  const lenSamples = Math.ceil(Math.min(3.2, decay * 5) * sr);
  const start = Math.round(t * sr);
  const fSlap = cutoffToF(520, sr);
  const fStick = cutoffToF(2400, sr);

  for (let c = 0; c < 3; c += 1) {
    const base = c * mix.loopSamples + start;
    const rng = mulberry32((opts.seed ?? 606) + Math.round(t * 1000));
    const bp = new SVF();
    const hp = new SVF();
    let p1 = 0;
    let p2 = 0;
    for (let s = 0; s <= lenSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const f = f1 + (f0 - f1) * Math.exp(-tt / pitchDecay);
      p1 += f / sr;
      p2 += (f * 1.52) / sr;
      if (p1 >= 1) p1 -= 1;
      if (p2 >= 1) p2 -= 1;
      const body = (Math.sin(TAU * p1) + 0.22 * Math.sin(TAU * p2) * Math.exp(-tt / (decay * 0.4))) * Math.exp(-tt / decay);
      let thump = 0;
      if (s < Math.ceil(0.1 * sr)) {
        const n = rng() * 2 - 1;
        bp.process(n, fSlap, 0.85);
        hp.process(n, fStick, 0.9);
        thump = bp.band * Math.exp(-tt / 0.028) * slap + hp.high * Math.exp(-tt / 0.006) * slap * 0.65;
      }
      const out = Math.tanh((body + thump) * 1.25) * 0.8 * gain;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
    }
  }
}

export interface TaikoOptions {
  gain?: number;
  f0?: number;
  f1?: number;
  decay?: number;
  pitchDecay?: number;
  /** 皮面拍击噪声 */
  slap?: number;
  drive?: number;
  pan?: number;
  seed?: number;
}

/** 太鼓：比通鼓更低沉厚重的鼓体 + 中频拍击 + 饱和 */
export function addTaiko(mix: StereoMix, t: number, opts: TaikoOptions = {}): void {
  const sr = mix.sr;
  const gain = opts.gain ?? 0.68;
  const f0 = opts.f0 ?? 92;
  const f1 = opts.f1 ?? 54;
  const decay = opts.decay ?? 0.44;
  const pitchDecay = opts.pitchDecay ?? 0.05;
  const slap = opts.slap ?? 0.34;
  const drive = opts.drive ?? 1.6;
  const [gl, gr] = panGains(opts.pan ?? 0);
  const lenSamples = Math.ceil(Math.min(3.4, decay * 5) * sr);
  const start = Math.round(t * sr);
  const invDrive = 1 / Math.tanh(drive);
  const fLow = cutoffToF(320, sr);
  const fMid = cutoffToF(760, sr);

  for (let c = 0; c < 3; c += 1) {
    const base = c * mix.loopSamples + start;
    const rng = mulberry32((opts.seed ?? 707) + Math.round(t * 1000));
    const lp = new SVF();
    const bp = new SVF();
    let p1 = 0;
    let p2 = 0;
    let p3 = 0;
    for (let s = 0; s <= lenSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const f = f1 + (f0 - f1) * Math.exp(-tt / pitchDecay);
      p1 += f / sr;
      p2 += (f * 1.47) / sr;
      p3 += (f * 2.31) / sr;
      if (p1 >= 1) p1 -= 1;
      if (p2 >= 1) p2 -= 1;
      if (p3 >= 1) p3 -= 1;
      const body =
        (Math.sin(TAU * p1) +
          0.36 * Math.sin(TAU * p2) * Math.exp(-tt / (decay * 0.55)) +
          0.16 * Math.sin(TAU * p3) * Math.exp(-tt / (decay * 0.25))) *
        Math.exp(-tt / decay);
      let hit = 0;
      if (slap > 0 && s < Math.ceil(0.2 * sr)) {
        const n = rng() * 2 - 1;
        lp.process(n, fLow, 0.9);
        bp.process(n, fMid, 0.75);
        hit = (lp.low * 0.9 + bp.band * 0.8) * Math.exp(-tt / 0.042) * slap;
      }
      const out = Math.tanh((body + hit) * drive) * invDrive * gain;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
    }
  }
}

export interface AnvilOptions {
  gain?: number;
  /** 金属基频（Hz） */
  base?: number;
  decay?: number;
  pan?: number;
  seed?: number;
}

const ANVIL_RATIOS = [1, 2.32, 3.71, 5.18, 6.93];
const ANVIL_AMPS = [1, 0.62, 0.48, 0.33, 0.22];

/** 铁砧/金属敲击：非谐金属分音 + 高频噪声敲击点，工业金属的冷硬标志音色 */
export function addAnvil(mix: StereoMix, t: number, opts: AnvilOptions = {}): void {
  const sr = mix.sr;
  const gain = opts.gain ?? 0.2;
  const baseHz = opts.base ?? 610;
  const decay = opts.decay ?? 0.3;
  const [gl, gr] = panGains(opts.pan ?? 0);
  const lenSamples = Math.ceil(Math.min(2.6, decay * 4.6) * sr);
  const start = Math.round(t * sr);
  const fClick = cutoffToF(3200, sr);

  for (let c = 0; c < 3; c += 1) {
    const base = c * mix.loopSamples + start;
    const rng = mulberry32((opts.seed ?? 808) + Math.round(t * 1000));
    const hp = new SVF();
    const phases = new Float64Array(ANVIL_RATIOS.length);
    for (let s = 0; s <= lenSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      let metal = 0;
      for (let k = 0; k < ANVIL_RATIOS.length; k += 1) {
        const f = baseHz * ANVIL_RATIOS[k];
        let p = phases[k] + f / sr;
        p -= Math.floor(p);
        phases[k] = p;
        const partialDecay = decay / (1 + k * 0.55);
        metal += Math.sin(TAU * p) * ANVIL_AMPS[k] * Math.exp(-tt / partialDecay);
      }
      let tick = 0;
      if (s < 220) {
        hp.process(rng() * 2 - 1, fClick, 0.9);
        tick = hp.high * Math.exp(-tt / 0.005) * 1.6;
      }
      const env = percEnv(tt, 0.0015, 99);
      let out = (metal * 0.42 + tick) * env * gain;
      const remain = lenSamples - s;
      if (remain < 64) out *= remain / 64;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
    }
  }
}

export interface ShakerOptions {
  gain?: number;
  decay?: number;
  fc?: number;
  pan?: number;
  seed?: number;
}

/** 沙锤：带通噪声短促沙沙声 */
export function addShaker(mix: StereoMix, t: number, opts: ShakerOptions = {}): void {
  const sr = mix.sr;
  const gain = opts.gain ?? 0.085;
  const decay = opts.decay ?? 0.034;
  const fc = opts.fc ?? 5600;
  const [gl, gr] = panGains(opts.pan ?? 0.28);
  const lenSamples = Math.ceil(Math.min(0.5, 0.02 + decay * 5.5) * sr);
  const start = Math.round(t * sr);
  const fBp = cutoffToF(fc, sr);
  const fHp = cutoffToF(fc * 0.62, sr);

  for (let c = 0; c < 3; c += 1) {
    const base = c * mix.loopSamples + start;
    const rng = mulberry32((opts.seed ?? 909) + Math.round(t * 1000));
    const bp = new SVF();
    const hp = new SVF();
    for (let s = 0; s <= lenSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const n = rng() * 2 - 1;
      hp.process(n, fHp, 0.9);
      bp.process(hp.high, fBp, 0.62);
      let env: number;
      if (tt < 0.012) env = Math.sin((tt / 0.012) * Math.PI * 0.5);
      else env = Math.exp(-(tt - 0.012) / decay);
      const remain = lenSamples - s;
      if (remain < 32) env *= remain / 32;
      const out = (hp.high * 0.35 + bp.band * 1.1) * env * gain;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
    }
  }
}

export interface RimOptions {
  gain?: number;
  freq?: number;
  decay?: number;
  pan?: number;
  seed?: number;
}

/** 边击（Rim / Side Stick）：短促木质感 click */
export function addRim(mix: StereoMix, t: number, opts: RimOptions = {}): void {
  const sr = mix.sr;
  const gain = opts.gain ?? 0.26;
  const freq = opts.freq ?? 1720;
  const decay = opts.decay ?? 0.028;
  const [gl, gr] = panGains(opts.pan ?? -0.12);
  const lenSamples = Math.ceil(Math.min(0.25, decay * 5.5) * sr);
  const start = Math.round(t * sr);
  const fHp = cutoffToF(2600, sr);

  for (let c = 0; c < 3; c += 1) {
    const base = c * mix.loopSamples + start;
    const rng = mulberry32((opts.seed ?? 1010) + Math.round(t * 1000));
    const hp = new SVF();
    let p1 = 0;
    let p2 = 0;
    for (let s = 0; s <= lenSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      p1 += (freq / sr) * 1;
      p2 += ((freq * 2.71) / sr) * 1;
      if (p1 >= 1) p1 -= 1;
      if (p2 >= 1) p2 -= 1;
      const tone = (Math.sin(TAU * p1) * 0.8 + Math.sin(TAU * p2) * 0.4) * Math.exp(-tt / decay);
      hp.process(rng() * 2 - 1, fHp, 0.9);
      const click = hp.high * Math.exp(-tt / 0.007) * 0.9;
      const out = (tone + click) * gain;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
    }
  }
}

export interface RiserOptions {
  gain?: number;
  /** 带通起始频率（Hz） */
  fc0?: number;
  /** 带通结束频率（Hz） */
  fc1?: number;
  /** 立声扫频正弦的基频（Hz），0 表示关闭 */
  toneHz?: number;
  /** 力度曲线指数（>1 越到后面越猛） */
  curve?: number;
  seed?: number;
}

/** 噪声上扬 Riser：立体声独立噪声经指数上扫带通 + 可选正弦上扫，用于段落推进 */
export function addRiser(mix: StereoMix, t: number, dur: number, opts: RiserOptions = {}): void {
  const sr = mix.sr;
  const gain = opts.gain ?? 0.26;
  const fc0 = opts.fc0 ?? 320;
  const fc1 = opts.fc1 ?? 6800;
  const toneHz = opts.toneHz ?? 0;
  const curve = opts.curve ?? 2.3;
  const lenSamples = Math.ceil(dur * sr);
  const start = Math.round(t * sr);

  for (let c = 0; c < 3; c += 1) {
    const base = c * mix.loopSamples + start;
    const rngL = mulberry32((opts.seed ?? 1212) + Math.round(t * 1000));
    const rngR = mulberry32((opts.seed ?? 1212) + Math.round(t * 1000) + 389);
    const bpL = new SVF();
    const bpR = new SVF();
    let pTone = 0;
    for (let s = 0; s <= lenSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const u = s / lenSamples;
      const env = Math.pow(u, curve) * Math.min(1, (1 - u) / 0.015);
      const fc = fc0 * Math.pow(fc1 / fc0, u);
      const f = cutoffToF(fc, sr);
      bpL.process(rngL() * 2 - 1, f, 0.55);
      bpR.process(rngR() * 2 - 1, f, 0.55);
      let tone = 0;
      if (toneHz > 0) {
        const tf = toneHz * Math.pow(4, u);
        pTone += tf / sr;
        if (pTone >= 1) pTone -= 1;
        tone = Math.sin(TAU * pTone) * 0.35;
      }
      const nL = bpL.band + tone;
      const nR = bpR.band + tone;
      const fadeIn = Math.min(1, s / 96);
      mix.left[idx] += nL * env * gain * fadeIn;
      mix.right[idx] += nR * env * gain * fadeIn;
    }
  }
}

export interface SubBoomOptions {
  gain?: number;
  f0?: number;
  f1?: number;
  decay?: number;
  pitchDecay?: number;
  drive?: number;
  pan?: number;
}

/** 超低频冲击：段落起点的 808 式下潜重音 */
export function addSubBoom(mix: StereoMix, t: number, opts: SubBoomOptions = {}): void {
  const sr = mix.sr;
  const gain = opts.gain ?? 0.8;
  const f0 = opts.f0 ?? 68;
  const f1 = opts.f1 ?? 31;
  const decay = opts.decay ?? 0.72;
  const pitchDecay = opts.pitchDecay ?? 0.15;
  const drive = opts.drive ?? 1.35;
  const [gl, gr] = panGains(opts.pan ?? 0);
  const lenSamples = Math.ceil(Math.min(3.6, decay * 4.6) * sr);
  const start = Math.round(t * sr);
  const invDrive = 1 / Math.tanh(drive);

  for (let c = 0; c < 3; c += 1) {
    const base = c * mix.loopSamples + start;
    let phase = 0;
    for (let s = 0; s <= lenSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const f = f1 + (f0 - f1) * Math.exp(-tt / pitchDecay);
      phase += f / sr;
      if (phase >= 1) phase -= 1;
      const env = (1 - Math.exp(-tt / 0.006)) * Math.exp(-tt / decay);
      const out = Math.tanh(Math.sin(TAU * phase) * env * drive) * invDrive * gain;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
    }
  }
}

