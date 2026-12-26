/**
 * 战斗音乐重设计 · 低音 / 失真吉他 / 主音 / 合成琶音与 FM 钟琴（纯 TypeScript）
 *
 * 与旧版战斗曲「清一色去谐锯齿 + 铜管低音区」不同，这里提供差异化音色武器：
 *  - addBass：五种低音性格（growl 工业嘶吼 / pick 摇滚拨弦 / pulse 合成脉冲 / drive 合成器推进 / sub 纯超低）
 *  - addGuitar：双轨录制失真强力和弦（预高通 → tanh 过载 → 双级箱体低通 + 中频凸起），支持闷音 Chug
 *  - addLead：锯齿 / 脉冲 / 软主音 / 双算子 FM 主音，带颤音与滤波包络
 *  - addArp：十六分合成拨弦琶音；addFmBell：FM 钟琴/玻璃琶音
 */

import {
  SVF,
  TAU,
  adsrEnv,
  clampNum,
  cutoffToF,
  midiToFreq,
  panGains,
  pulsePoly,
  sat,
  sawPoly,
  triWave,
  type StereoMix,
} from './dsp';

export type BassStyle = 'growl' | 'pick' | 'pulse' | 'drive' | 'sub';

export interface BassOptions {
  style?: BassStyle;
  gain?: number;
  cutoff?: number;
  /** 滤波包络峰值增量（Hz） */
  envAmt?: number;
  envDecay?: number;
  /** Chamberlin 阻尼 = 1/Q */
  damp?: number;
  drive?: number;
  /** 干净超低八度正弦占比 */
  sub?: number;
  /** 脉冲波混合量 0..1（0 = 纯锯齿） */
  pulse?: number;
  /** 双锯齿失谐音分 */
  detune?: number;
  attack?: number;
  decay?: number;
  sustain?: number;
  release?: number;
  /** 嘶吼式滤波 LFO 速率（Hz）与深度 0..1 */
  growlRate?: number;
  growlDepth?: number;
}

interface BassPreset {
  cutoff: number;
  envAmt: number;
  envDecay: number;
  damp: number;
  drive: number;
  sub: number;
  pulse: number;
  detune: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  gain: number;
}

const BASS_PRESETS: Record<BassStyle, BassPreset> = {
  growl: { cutoff: 380, envAmt: 1950, envDecay: 0.1, damp: 1.12, drive: 2.8, sub: 0.5, pulse: 0.28, detune: 11, attack: 0.005, decay: 0.16, sustain: 0.72, release: 0.05, gain: 0.5 },
  pick: { cutoff: 760, envAmt: 980, envDecay: 0.06, damp: 1.3, drive: 1.65, sub: 0.42, pulse: 0.3, detune: 6, attack: 0.003, decay: 0.11, sustain: 0.55, release: 0.045, gain: 0.44 },
  pulse: { cutoff: 520, envAmt: 1600, envDecay: 0.055, damp: 1.08, drive: 2.1, sub: 0.45, pulse: 0.72, detune: 7, attack: 0.003, decay: 0.085, sustain: 0.5, release: 0.035, gain: 0.44 },
  drive: { cutoff: 640, envAmt: 1500, envDecay: 0.085, damp: 1.18, drive: 1.9, sub: 0.48, pulse: 0.38, detune: 8, attack: 0.004, decay: 0.13, sustain: 0.66, release: 0.04, gain: 0.46 },
  sub: { cutoff: 160, envAmt: 0, envDecay: 0.1, damp: 1.0, drive: 1.0, sub: 1, pulse: 0, detune: 0, attack: 0.012, decay: 0.2, sustain: 1, release: 0.08, gain: 0.56 },
};

/** 低音合成器：双锯齿 + 脉冲 + 低通包络 + 过载 + 干净超低八度 */
export function addBass(mix: StereoMix, t: number, dur: number, midi: number, vel: number, opts: BassOptions = {}): void {
  const sr = mix.sr;
  const style = opts.style ?? 'growl';
  const pre = BASS_PRESETS[style];
  const gain = opts.gain ?? pre.gain;
  const cutoff = opts.cutoff ?? pre.cutoff;
  const envAmt = opts.envAmt ?? pre.envAmt;
  const envDecay = opts.envDecay ?? pre.envDecay;
  const damp = opts.damp ?? pre.damp;
  const drive = opts.drive ?? pre.drive;
  const sub = opts.sub ?? pre.sub;
  const pulse = opts.pulse ?? pre.pulse;
  const detune = opts.detune ?? pre.detune;
  const attack = opts.attack ?? pre.attack;
  const decay = opts.decay ?? pre.decay;
  const sustain = opts.sustain ?? pre.sustain;
  const release = opts.release ?? pre.release;
  const growlRate = opts.growlRate ?? 0;
  const growlDepth = opts.growlDepth ?? 0;
  const freq = midiToFreq(midi);
  const start = Math.round(t * sr);
  const total = dur + release;
  const lenSamples = Math.ceil(total * sr);
  const invDrive = 1 / Math.tanh(drive);
  const ratioHi = Math.pow(2, detune / 1200);
  const ratioLo = Math.pow(2, -detune / 1200);

  // 纯超低：正弦 + 轻微二次谐波，几乎无高频，用于 Riser 下潜的持续低频压力
  if (style === 'sub') {
    for (let c = 0; c < 3; c += 1) {
      const base = c * mix.loopSamples + start;
      let p = 0;
      for (let s = 0; s <= lenSamples; s += 1) {
        const idx = base + s;
        if (idx >= mix.totalSamples) break;
        const tt = s / sr;
        const env = adsrEnv(tt, dur, attack, 0.2, sustain, release);
        p += freq / sr;
        if (p >= 1) p -= 1;
        const out = (Math.sin(TAU * p) + 0.14 * Math.sin(2 * TAU * p)) * env * gain * vel;
        mix.left[idx] += out * 0.7071;
        mix.right[idx] += out * 0.7071;
      }
    }
    return;
  }

  for (let c = 0; c < 3; c += 1) {
    const base = c * mix.loopSamples + start;
    const svf = new SVF();
    let p1 = 0.11;
    let p2 = 0.47;
    let p3 = 0.23;
    let pSub = 0;
    const dt1 = (freq * ratioLo) / sr;
    const dt2 = (freq * ratioHi) / sr;
    const dt3 = freq / sr;
    const dtSub = freq * 0.5 / sr;
    const growlPhase0 = (midi * 0.37) % TAU;

    for (let s = 0; s <= lenSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const env = adsrEnv(tt, dur, attack, decay, sustain, release);
      const oscEnv = env;
      p1 += dt1;
      if (p1 >= 1) p1 -= 1;
      p2 += dt2;
      if (p2 >= 1) p2 -= 1;
      p3 += dt3;
      if (p3 >= 1) p3 -= 1;
      pSub += dtSub;
      if (pSub >= 1) pSub -= 1;
      const saws = sawPoly(p1, dt1) * 0.58 + sawPoly(p2, dt2) * 0.42;
      const raw = saws * (1 - pulse * 0.3) + pulsePoly(p3, dt3, 0.36) * pulse * 0.62;
      const fe = envAmt > 0 ? Math.exp(-tt / envDecay) : 0;
      let fc = cutoff + envAmt * fe;
      if (growlDepth > 0) fc *= 1 + growlDepth * Math.sin(TAU * growlRate * tt + growlPhase0);
      const low = svf.process(raw, cutoffToF(fc, sr), damp);
      const dirty = sat(low * 1.15, drive) * invDrive;
      const subWave = sub > 0 ? Math.sin(TAU * pSub) * sub : 0;
      const out = (dirty + subWave) * oscEnv * gain * vel;
      mix.left[idx] += out * 0.7071;
      mix.right[idx] += out * 0.7071;
    }
  }
}

export interface GuitarOptions {
  gain?: number;
  /** 闷音 Chug（短促、滤波更暗、更干） */
  mute?: boolean;
  drive?: number;
  /** 单轨居中（默认双轨左右各一轨 + 右轨延迟 11ms） */
  mono?: boolean;
  pan?: number;
  bright?: number;
  /** 附加高八度根音 */
  octave?: boolean;
  seed?: number;
}

/**
 * 双轨失真节奏吉他：强力和弦（根音 + 五度 + 八度，由调用方给音符）。
 * 每轨信号链：预高通去浑 → 过载前激励 → tanh 硬削波 → 箱体低通 + 中频峰 → 后高通。
 */
export function addGuitar(
  mix: StereoMix,
  t: number,
  dur: number,
  notes: number[],
  vel: number,
  opts: GuitarOptions = {},
): void {
  const sr = mix.sr;
  const mute = opts.mute ?? false;
  const gain = opts.gain ?? 0.3;
  const drive = opts.drive ?? (mute ? 6.5 : 8.5);
  const bright = opts.bright ?? 1;
  const layers = opts.mono ? 1 : 2;
  const layerGain = layers === 1 ? 1 : 0.68;
  const start = Math.round(t * sr);
  const release = mute ? 0.05 : 0.13;
  const lenSamples = Math.ceil((dur + release) * sr);
  const cabFc = (mute ? 1150 : 3300) * bright;
  const cabF = cutoffToF(cabFc, sr);
  const midF = cutoffToF(980, sr);
  const preF = cutoffToF(125, sr);
  const postF = cutoffToF(92, sr);
  const scale = gain / Math.sqrt(Math.max(1, notes.length));

  for (let layer = 0; layer < layers; layer += 1) {
    const pan = layers === 1 ? opts.pan ?? 0 : (layer === 0 ? -0.62 : 0.62) + (opts.pan ?? 0);
    const [gl, gr] = panGains(clampNum(pan, -1, 1));
    const layerDelay = layer === 1 ? Math.round(0.011 * sr) : 0;
    const cents = layer === 0 ? -4 : 4;
    const det = Math.pow(2, cents / 1200);
    const tines: number[] = opts.octave ? [...notes, notes[0] + 12] : notes;
    const sawDt = tines.map((m) => (midiToFreq(m) * det) / sr);
    const pulseDt = sawDt.map((d) => d * 1.002);
    const phaseS = new Float64Array(tines.length);
    const phaseP = new Float64Array(tines.length);

    for (let c = 0; c < 3; c += 1) {
      // 每个周期都从同一相位出发，保证三周期严格重复 → 中间周期截取后接缝连续
      for (let k = 0; k < tines.length; k += 1) {
        phaseS[k] = (0.17 + k * 0.29 + layer * 0.13) % 1;
        phaseP[k] = (0.41 + k * 0.19 + layer * 0.27) % 1;
      }
      const base = c * mix.loopSamples + start + layerDelay;
      const preHp = new SVF();
      const cab = new SVF();
      const mid = new SVF();
      const postHp = new SVF();
      for (let s = 0; s <= lenSamples; s += 1) {
        const idx = base + s;
        if (idx >= mix.totalSamples) break;
        const tt = s / sr;
        let raw = 0;
        for (let k = 0; k < tines.length; k += 1) {
          let ps = phaseS[k] + sawDt[k];
          if (ps >= 1) ps -= 1;
          phaseS[k] = ps;
          let pp = phaseP[k] + pulseDt[k];
          if (pp >= 1) pp -= 1;
          phaseP[k] = pp;
          const weight = k === tines.length - 1 && opts.octave && k >= notes.length ? 0.55 : 1 / (1 + k * 0.1);
          raw += (sawPoly(ps, sawDt[k]) * 0.8 + pulsePoly(pp, pulseDt[k], 0.34) * 0.38) * weight;
        }
        preHp.process(raw, preF, 0.92);
        let amp: number;
        if (mute) {
          if (tt <= dur) amp = Math.exp(-tt / 0.06);
          else amp = Math.exp(-dur / 0.06) * Math.max(0, 1 - (tt - dur) / release);
          amp *= Math.min(1, tt / 0.0025);
        } else {
          amp = adsrEnv(tt, dur, 0.004, 0.26, 0.8, release);
        }
        const preGain = mute ? 1.45 : 1.05;
        const distorted = Math.tanh(preHp.high * preGain * drive * amp + 0.08 * amp);
        const low = cab.process(distorted, cabF, 0.88);
        mid.process(distorted, midF, 0.55);
        postHp.process(low * 0.8 + mid.band * 0.5 + distorted * 0.06, postF, 0.92);
        const out = postHp.high * scale * layerGain * vel;
        mix.left[idx] += out * gl;
        mix.right[idx] += out * gr;
      }
    }
  }
}

export type LeadStyle = 'saw' | 'pulse' | 'soft' | 'fm';

export interface LeadOptions {
  style?: LeadStyle;
  gain?: number;
  attack?: number;
  decay?: number;
  sustain?: number;
  release?: number;
  cutoff?: number;
  envAmt?: number;
  envDecay?: number;
  damp?: number;
  detune?: number;
  /** 声部展宽 0..1（3 路锯齿的左右摆幅） */
  spread?: number;
  /** 颤音深度（音分）与速率、延迟进入时间 */
  vibrato?: number;
  vibratoRate?: number;
  vibratoDelay?: number;
  drive?: number;
  /** 锯齿/脉冲混合 */
  pulse?: number;
  /** 低八度叠加 0..1 */
  octaveBlend?: number;
  pan?: number;
  /** FM 参数 */
  fmRatio?: number;
  fmIndex?: number;
  fmDecay?: number;
  fmSustain?: number;
}

/** 主音合成器：锯齿 / 脉冲 / 软三角 / 双算子 FM，支持渐入颤音与滤波包络 */
export function addLead(mix: StereoMix, t: number, dur: number, midi: number, vel: number, opts: LeadOptions = {}): void {
  const sr = mix.sr;
  const style = opts.style ?? 'saw';
  const gain = opts.gain ?? 0.3;
  const attack = opts.attack ?? 0.012;
  const decay = opts.decay ?? 0.22;
  const sustain = opts.sustain ?? 0.78;
  const release = opts.release ?? 0.16;
  const cutoff = opts.cutoff ?? (style === 'saw' ? 2300 : style === 'pulse' ? 1700 : style === 'soft' ? 1250 : 2000);
  const envAmt = opts.envAmt ?? (style === 'soft' ? 500 : 1700);
  const envDecay = opts.envDecay ?? 0.12;
  const damp = opts.damp ?? 0.9;
  const detune = opts.detune ?? 8;
  const spread = opts.spread ?? 0.55;
  const vibrato = opts.vibrato ?? 9;
  const vibratoRate = opts.vibratoRate ?? 5.4;
  const vibratoDelay = opts.vibratoDelay ?? 0.15;
  const drive = opts.drive ?? 1.35;
  const pulseMix = opts.pulse ?? 0.22;
  const octaveBlend = opts.octaveBlend ?? 0;
  const [centerL, centerR] = panGains(opts.pan ?? 0);
  const freq = midiToFreq(midi);
  const start = Math.round(t * sr);
  const total = dur + release;
  const lenSamples = Math.ceil(total * sr);
  const invDrive = 1 / Math.tanh(drive);

  for (let c = 0; c < 3; c += 1) {
    const base = c * mix.loopSamples + start;
    let ampPhase = 0;
    const subDt = (freq * 0.5) / sr;
    let subPhase = 0.2;
    const svf = new SVF();
    const svfSub = new SVF();

    if (style === 'fm') {
      const ratio = opts.fmRatio ?? 2;
      const fmIndex = opts.fmIndex ?? 2.2;
      const fmDecay = opts.fmDecay ?? 0.11;
      const fmSustain = opts.fmSustain ?? 0.5;
      for (let s = 0; s <= lenSamples; s += 1) {
        const idx = base + s;
        if (idx >= mix.totalSamples) break;
        const tt = s / sr;
        const vibRamp = clampNum((tt - vibratoDelay) / 0.22, 0, 1);
        const vibCents = vibrato * vibRamp * Math.sin(TAU * vibratoRate * tt);
        const dt = (freq * Math.pow(2, vibCents / 1200)) / sr;
        ampPhase += dt;
        if (ampPhase >= 1) ampPhase -= 1;
        let modPhase = (ampPhase * ratio + 0.13) % 1;
        if (modPhase < 0) modPhase += 1;
        const mIdx = fmIndex * (fmSustain + (1 - fmSustain) * Math.exp(-tt / fmDecay));
        const env = adsrEnv(tt, dur, attack, decay, sustain, release);
        let osc = Math.sin(TAU * ampPhase + Math.sin(TAU * modPhase) * mIdx);
        if (octaveBlend > 0) {
          subPhase += subDt;
          if (subPhase >= 1) subPhase -= 1;
          osc += Math.sin(TAU * subPhase) * octaveBlend;
        }
        if (cutoff < 6000) {
          const fc = cutoff + envAmt * Math.exp(-tt / envDecay);
          const low = svf.process(osc, cutoffToF(fc, sr), damp);
          osc = low * 0.82 + osc * 0.18;
        }
        const out = sat(osc * 0.85, drive) * invDrive * env * gain * vel;
        mix.left[idx] += out * centerL;
        mix.right[idx] += out * centerR;
      }
      continue;
    }

    const detunes = style === 'soft' ? [0, 0] : [-detune, 0, detune];
    const pans = style === 'soft' ? [-0.25, 0.25] : [-spread, 0, spread];
    const phases = detunes.map((_, k) => (0.13 + k * 0.31 + (midi % 7) * 0.07) % 1);
    const subPhases = detunes.map((_, k) => (0.29 + k * 0.23) % 1);
    const ratioBase = Math.pow(2, 1 / 1200);
    const oscPans = pans.map((p) => panGains(clampNum((opts.pan ?? 0) + p, -1, 1)));

    for (let s = 0; s <= lenSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const env = adsrEnv(tt, dur, attack, decay, sustain, release);
      const vibRamp = clampNum((tt - vibratoDelay) / 0.22, 0, 1);
      const vibCents = vibrato * vibRamp * Math.sin(TAU * vibratoRate * tt);
      const dt0 = (freq * Math.pow(2, vibCents / 1200)) / sr;
      let sumL = 0;
      let sumR = 0;
      for (let k = 0; k < phases.length; k += 1) {
        const dtk = dt0 * Math.pow(ratioBase, detunes[k]);
        let p = phases[k] + dtk;
        if (p >= 1) p -= 1;
        phases[k] = p;
        let w: number;
        if (style === 'soft') w = triWave(p) * 0.8 + Math.sin(TAU * p) * 0.35;
        else if (style === 'pulse') w = pulsePoly(p, dtk, 0.32) * (1 - pulseMix * 0.5) + sawPoly(p, dtk) * pulseMix * 0.65;
        else w = sawPoly(p, dtk) * (1 - pulseMix * 0.35) + pulsePoly(p, dtk, 0.4) * pulseMix * 0.5;
        if (octaveBlend > 0) {
          let sp = subPhases[k] + dtk * 0.5;
          if (sp >= 1) sp -= 1;
          subPhases[k] = sp;
          w += sawPoly(sp, dtk * 0.5) * octaveBlend;
        }
        sumL += w * oscPans[k][0];
        sumR += w * oscPans[k][1];
      }
      const norm = 1 / Math.sqrt(phases.length);
      const fc = cutoff + envAmt * Math.exp(-tt / envDecay);
      const lowL = svf.process(sumL * norm, cutoffToF(fc, sr), damp);
      const lowR = svfSub.process(sumR * norm, cutoffToF(fc, sr), damp);
      const outL = sat(lowL * 0.95, drive) * invDrive * env * gain * vel;
      const outR = sat(lowR * 0.95, drive) * invDrive * env * gain * vel;
      mix.left[idx] += outL;
      mix.right[idx] += outR;
    }
  }
}

export interface ArpOptions {
  gain?: number;
  cutoff?: number;
  envAmt?: number;
  envDecay?: number;
  damp?: number;
  /** 幅度衰减时间常数 */
  decay?: number;
  sustain?: number;
  release?: number;
  pulse?: number;
  detune?: number;
  pan?: number;
  drive?: number;
}

/** 合成拨弦琶音（Synthwave 十六分琶音 / 电子音序）：滤波快关断，可送延迟总线 */
export function addArp(mix: StereoMix, t: number, dur: number, midi: number, vel: number, opts: ArpOptions = {}): void {
  const sr = mix.sr;
  const gain = opts.gain ?? 0.2;
  const cutoff = opts.cutoff ?? 780;
  const envAmt = opts.envAmt ?? 2500;
  const envDecay = opts.envDecay ?? 0.055;
  const damp = opts.damp ?? 0.88;
  const decay = opts.decay ?? 0.13;
  const sustain = opts.sustain ?? 0.12;
  const release = opts.release ?? 0.07;
  const pulseMix = opts.pulse ?? 0.55;
  const detune = opts.detune ?? 6;
  const drive = opts.drive ?? 1.3;
  const [gl, gr] = panGains(opts.pan ?? 0);
  const freq = midiToFreq(midi);
  const start = Math.round(t * sr);
  const lenSamples = Math.ceil((dur + release) * sr);
  const invDrive = 1 / Math.tanh(drive);
  const dtL = (freq * Math.pow(2, -detune / 1200)) / sr;
  const dtR = (freq * Math.pow(2, detune / 1200)) / sr;
  const dtC = freq / sr;

  for (let c = 0; c < 3; c += 1) {
    const base = c * mix.loopSamples + start;
    const svf = new SVF();
    let pL = 0.07;
    let pR = 0.33;
    let pC = 0.19;
    for (let s = 0; s <= lenSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const env = adsrEnv(tt, dur, 0.002, decay, sustain, release);
      pL += dtL;
      if (pL >= 1) pL -= 1;
      pR += dtR;
      if (pR >= 1) pR -= 1;
      pC += dtC;
      if (pC >= 1) pC -= 1;
      const raw = sawPoly(pL, dtL) * 0.42 + sawPoly(pR, dtR) * 0.42 + pulsePoly(pC, dtC, 0.38) * pulseMix * 0.8;
      const fc = cutoff + envAmt * Math.exp(-tt / envDecay);
      const low = svf.process(raw, cutoffToF(fc, sr), damp);
      const out = sat(low * 1.05, drive) * invDrive * env * gain * vel;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
    }
  }
}

export interface BellOptions {
  gain?: number;
  /** 调制器/载波频率比 */
  ratio?: number;
  index?: number;
  indexDecay?: number;
  decay?: number;
  attack?: number;
  release?: number;
  detune?: number;
  spread?: number;
  pan?: number;
  /** 低八度正弦垫底 0..1 */
  sub?: number;
}

/** FM 钟琴 / 玻璃琶音：双失谐载波 + 衰减调制指数，左右展开，干净通透 */
export function addFmBell(mix: StereoMix, t: number, dur: number, midi: number, vel: number, opts: BellOptions = {}): void {
  const sr = mix.sr;
  const gain = opts.gain ?? 0.15;
  const ratio = opts.ratio ?? 3.01;
  const index = opts.index ?? 2.4;
  const indexDecay = opts.indexDecay ?? 0.16;
  const decay = opts.decay ?? 0.7;
  const attack = opts.attack ?? 0.004;
  const release = opts.release ?? 0.45;
  const detune = opts.detune ?? 4;
  const spread = opts.spread ?? 0.34;
  const sub = opts.sub ?? 0;
  const freq = midiToFreq(midi);
  const start = Math.round(t * sr);
  const lenSamples = Math.ceil((dur + release) * sr);

  for (let c = 0; c < 3; c += 1) {
    const base = c * mix.loopSamples + start;
    const carriers = [0, 1];
    const phases = carriers.map((_, k) => (0.11 + k * 0.37 + (midi % 5) * 0.09) % 1);
    const modPhases = carriers.map((_, k) => (0.57 + k * 0.21) % 1);
    let subPhase = 0.23;
    const pan0 = clampNum((opts.pan ?? 0) + -spread, -1, 1);
    const pan1 = clampNum((opts.pan ?? 0) + spread, -1, 1);
    const gains = [panGains(pan0), panGains(pan1)];
    const dts = [0, 1].map((k) => (freq * Math.pow(2, (k === 0 ? -detune : detune) / 1200)) / sr);
    const subDt = (freq * 0.5) / sr;
    for (let s = 0; s <= lenSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      let env = Math.min(1, tt / attack) * Math.exp(-tt / decay);
      if (tt > dur) env *= Math.max(0, 1 - (tt - dur) / release) ** 1.5;
      let outL = 0;
      let outR = 0;
      for (let k = 0; k < 2; k += 1) {
        let p = phases[k] + dts[k];
        if (p >= 1) p -= 1;
        phases[k] = p;
        let mp = modPhases[k] + dts[k] * ratio;
        mp -= Math.floor(mp);
        modPhases[k] = mp;
        const mIdx = index * (0.25 + 0.75 * Math.exp(-tt / indexDecay));
        const osc = Math.sin(TAU * p + Math.sin(TAU * mp) * mIdx) * 0.62;
        outL += osc * gains[k][0];
        outR += osc * gains[k][1];
      }
      if (sub > 0) {
        subPhase += subDt;
        subPhase -= Math.floor(subPhase);
        const sw = Math.sin(TAU * subPhase) * sub * 0.7;
        outL += sw * 0.7071;
        outR += sw * 0.7071;
      }
      const amp = env * gain * vel;
      mix.left[idx] += outL * amp;
      mix.right[idx] += outR * amp;
    }
  }
}
