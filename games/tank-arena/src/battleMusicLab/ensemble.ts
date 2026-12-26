/**
 * 战斗音乐重设计 · 铜管 / 铺底 / 合唱 / 顿弓弦乐（纯 TypeScript）
 *
 *  - addBrass：1~2 支失谐锯齿 + 可选低八度，滤波随包络「起音变亮」的铜管声部，
 *    低音区做战争主题、高音区做号角齐奏；
 *  - addPad：锯齿 / 三角 / 玻璃 / 正弦铺底，慢起慢收 + 滤波 LFO；
 *  - addChoir：三声部失谐锯齿 + 三共振峰（啊/哦/咿）合唱，宽立体声；
 *  - addStaccato：短促弦乐顿弓，可铺十六分固定音型。
 */

import {
  OnePoleHP,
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

export interface BrassOptions {
  gain?: number;
  /** 滤波基准倍率（>1 更亮更冲，<1 更闷更远） */
  bright?: number;
  cutoff?: number;
  attack?: number;
  decay?: number;
  sustain?: number;
  release?: number;
  detune?: number;
  /** 颤音音分 / 速率 Hz */
  vibrato?: number;
  vibratoRate?: number;
  /** 叠加低八度锯齿 0..1 */
  subOctave?: number;
  /** 声部左右展开 0..1 */
  spread?: number;
  drive?: number;
}

/** 铜管声部（单音或和弦）：滤波包络起音打开，颤音渐入 */
export function addBrass(
  mix: StereoMix,
  t: number,
  dur: number,
  notes: number[],
  vel: number,
  opts: BrassOptions = {},
): void {
  const sr = mix.sr;
  const gain = opts.gain ?? 0.3;
  const baseCutoff = (opts.cutoff ?? 1150) * (opts.bright ?? 1);
  const attack = opts.attack ?? 0.045;
  const decay = opts.decay ?? 0.3;
  const sustain = opts.sustain ?? 0.82;
  const release = opts.release ?? 0.2;
  const detune = opts.detune ?? 5;
  const vibrato = opts.vibrato ?? 0;
  const vibratoRate = opts.vibratoRate ?? 5.1;
  const subOctave = opts.subOctave ?? 0;
  const spread = opts.spread ?? 0.5;
  const drive = opts.drive ?? 1.25;
  const start = Math.round(t * sr);
  const total = dur + release;
  const lenSamples = Math.ceil(total * sr);
  const invDrive = 1 / Math.tanh(drive);
  const scale = gain / Math.sqrt(Math.max(1, notes.length));
  const n = notes.length;
  const ratioLo = Math.pow(2, -detune / 1200);
  const ratioHi = Math.pow(2, detune / 1200);

  for (let i = 0; i < n; i += 1) {
    const freq = midiToFreq(notes[i]);
    const notePan = n > 1 ? spread * (-0.65 + (1.3 * i) / (n - 1)) : 0;
    const pans: Array<[number, number]> = [
      panGains(clampNum(notePan - 0.24 * spread, -1, 1)),
      panGains(clampNum(notePan + 0.24 * spread, -1, 1)),
      panGains(clampNum(notePan * 0.4, -1, 1)),
    ];
    const hasSub = subOctave > 0;
    const oscCount = hasSub ? 3 : 2;
    const dts = [ratioLo, ratioHi, 0.5].map((r) => (freq * r) / sr);
    const amps = [0.55, 0.55, 0.5 * subOctave];

    for (let c = 0; c < 3; c += 1) {
      const base = c * mix.loopSamples + start;
      const phases = new Float64Array(oscCount);
      for (let k = 0; k < oscCount; k += 1) phases[k] = (0.09 + i * 0.23 + k * 0.31) % 1;
      const svfL = new SVF();
      const svfR = new SVF();

      for (let s = 0; s <= lenSamples; s += 1) {
        const idx = base + s;
        if (idx >= mix.totalSamples) break;
        const tt = s / sr;
        const env = adsrEnv(tt, dur, attack, decay, sustain, release);
        const brightEnv = adsrEnv(tt, dur, attack, decay * 0.75, sustain * 0.8, release);
        const vibAmt = vibrato * clampNum((tt - 0.16) / 0.3, 0, 1) * Math.sin(TAU * vibratoRate * tt + i * 0.7);
        const vibMul = Math.pow(2, vibAmt / 1200);
        let rawL = 0;
        let rawR = 0;
        for (let k = 0; k < oscCount; k += 1) {
          const dt = dts[k] * vibMul;
          let p = phases[k] + dt;
          if (p >= 1) p -= 1;
          phases[k] = p;
          const o = k === 2 ? Math.sin(TAU * p) : sawPoly(p, dt);
          const a = o * amps[k];
          rawL += a * pans[k][0];
          rawR += a * pans[k][1];
        }
        const fc = baseCutoff * (0.48 + 0.95 * brightEnv);
        const f = cutoffToF(fc, sr);
        const lowL = svfL.process(rawL, f, 0.95);
        const lowR = svfR.process(rawR, f, 0.95);
        const amp = env * scale * vel;
        mix.left[idx] += sat(lowL * 0.95, drive) * invDrive * amp;
        mix.right[idx] += sat(lowR * 0.95, drive) * invDrive * amp;
      }
    }
  }
}

export type PadWave = 'saw' | 'tri' | 'glass' | 'sine';

export interface PadOptions {
  wave?: PadWave;
  gain?: number;
  attack?: number;
  release?: number;
  cutoff?: number;
  damp?: number;
  detune?: number;
  spread?: number;
  /** 低八度正弦占比 */
  sub?: number;
  lfoRate?: number;
  lfoDepth?: number;
}

/** 铺底和弦：每个音两条微失谐振荡器 + 滤波 LFO + 可选低八度正弦 */
export function addPad(
  mix: StereoMix,
  t: number,
  dur: number,
  notes: number[],
  vel: number,
  opts: PadOptions = {},
): void {
  const sr = mix.sr;
  const wave = opts.wave ?? 'saw';
  const gain = opts.gain ?? 0.2;
  const attack = opts.attack ?? 0.5;
  const release = opts.release ?? 0.9;
  const cutoff = opts.cutoff ?? 1300;
  const damp = opts.damp ?? 0.85;
  const detune = opts.detune ?? 7;
  const spread = opts.spread ?? 0.8;
  const sub = opts.sub ?? 0.2;
  const lfoRate = opts.lfoRate ?? 0.12;
  const lfoDepth = opts.lfoDepth ?? 0.2;
  const start = Math.round(t * sr);
  const total = dur + release;
  const lenSamples = Math.ceil(total * sr);
  const n = notes.length;
  const scale = gain / Math.sqrt(Math.max(1, n));

  const waveAt = (ph: number, dt: number): number => {
    if (wave === 'tri') return triWave(ph);
    if (wave === 'sine') return Math.sin(TAU * ph);
    if (wave === 'glass') return Math.sin(TAU * ph) + 0.3 * Math.sin(2 * TAU * ph) + 0.14 * Math.sin(3 * TAU * ph);
    return sawPoly(ph, dt);
  };

  for (let i = 0; i < n; i += 1) {
    const baseFreq = midiToFreq(notes[i]);
    const notePan = n > 1 ? spread * (-0.72 + (1.44 * i) / (n - 1)) : 0;
    for (let v = 0; v < 2; v += 1) {
      const cents = v === 0 ? -detune : detune;
      const freq = baseFreq * Math.pow(2, cents / 1200);
      const dt = freq / sr;
      const [gl, gr] = panGains(clampNum(notePan + (v === 0 ? -0.16 : 0.16) * spread, -1, 1));
      const phase0 = (i * 0.37 + v * 0.53) % 1;
      const lfoPhase = (i * 0.9 + v * 0.4) % TAU;

      for (let c = 0; c < 3; c += 1) {
        const base = c * mix.loopSamples + start;
        let phase = phase0;
        const svf = new SVF();
        let f = cutoffToF(cutoff, sr);
        for (let s = 0; s <= lenSamples; s += 1) {
          const idx = base + s;
          if (idx >= mix.totalSamples) break;
          const tt = s / sr;
          const env = adsrEnv(tt, dur, attack, 0.4, 0.85, release);
          if ((s & 63) === 0) {
            const lfo = 1 + lfoDepth * Math.sin(TAU * lfoRate * (tt + t) + lfoPhase);
            f = cutoffToF(cutoff * lfo, sr);
          }
          const raw = waveAt(phase, dt);
          const low = svf.process(raw, f, damp);
          const out = low * env * scale * 0.5 * vel;
          mix.left[idx] += out * gl;
          mix.right[idx] += out * gr;
          phase += dt;
          if (phase >= 1) phase -= 1;
        }
      }
    }
  }

  if (sub > 0) {
    const subGain = gain * sub * 0.5 * vel;
    for (let i = 0; i < n; i += 1) {
      const freq = midiToFreq(notes[i] - 12);
      const dt = freq / sr;
      for (let c = 0; c < 3; c += 1) {
        const base = c * mix.loopSamples + start;
        let phase = (i * 0.29) % 1;
        for (let s = 0; s <= lenSamples; s += 1) {
          const idx = base + s;
          if (idx >= mix.totalSamples) break;
          const tt = s / sr;
          const env = adsrEnv(tt, dur, attack, 0.4, 0.85, release);
          const out = Math.sin(TAU * phase) * env * subGain;
          mix.left[idx] += out * 0.7071;
          mix.right[idx] += out * 0.7071;
          phase += dt;
          if (phase >= 1) phase -= 1;
        }
      }
    }
  }
}

export type ChoirVowel = 'ah' | 'oh' | 'ee';

export interface ChoirOptions {
  gain?: number;
  attack?: number;
  release?: number;
  detune?: number;
  spread?: number;
  vowel?: ChoirVowel;
  /** 颤音音分 */
  vibrato?: number;
}

const VOWEL_FORMANTS: Record<ChoirVowel, [number, number, number]> = {
  ah: [650, 1080, 2450],
  oh: [450, 800, 2700],
  ee: [340, 1980, 2600],
};

/** 人声合唱团：每个音 3 声部失谐锯齿经三共振峰带通，宽立体声，慢起慢收 */
export function addChoir(
  mix: StereoMix,
  t: number,
  dur: number,
  notes: number[],
  vel: number,
  opts: ChoirOptions = {},
): void {
  const sr = mix.sr;
  const gain = opts.gain ?? 0.2;
  const attack = opts.attack ?? 0.32;
  const release = opts.release ?? 0.55;
  const detune = opts.detune ?? 9;
  const spread = opts.spread ?? 0.85;
  const vibrato = opts.vibrato ?? 7;
  const formants = VOWEL_FORMANTS[opts.vowel ?? 'ah'];
  const start = Math.round(t * sr);
  const total = dur + release;
  const lenSamples = Math.ceil(total * sr);
  const n = notes.length;
  const scale = gain / Math.sqrt(Math.max(1, n * 3));
  const f1 = cutoffToF(formants[0], sr);
  const f2 = cutoffToF(formants[1], sr);
  const f3 = cutoffToF(formants[2], sr);
  const weights = [0.42, 0.3, 0.2, 0.16];

  for (let i = 0; i < n; i += 1) {
    const freq = midiToFreq(notes[i]);
    for (let v = 0; v < 3; v += 1) {
      const cents = v === 0 ? -detune : v === 1 ? 2 : detune;
      const vibRate = 4.7 + v * 0.35 + (i % 2) * 0.22;
      const notePan = (n > 1 ? -0.6 + (1.2 * i) / (n - 1) : 0) * spread + (v - 1) * 0.22 * spread;
      const [gl, gr] = panGains(clampNum(notePan, -1, 1));
      const baseDt = (freq * Math.pow(2, cents / 1200)) / sr;

      for (let c = 0; c < 3; c += 1) {
        const base = c * mix.loopSamples + start;
        let ph = (0.13 + i * 0.31 + v * 0.47) % 1;
        let ph2 = (0.61 + i * 0.17 + v * 0.29) % 1;
        const b1 = new SVF();
        const b2 = new SVF();
        const b3 = new SVF();
        const body = new SVF();
        for (let s = 0; s <= lenSamples; s += 1) {
          const idx = base + s;
          if (idx >= mix.totalSamples) break;
          const tt = s / sr;
          const env = adsrEnv(tt, dur, attack, 0.5, 0.86, release);
          const vibCents = vibrato * clampNum((tt - 0.25) / 0.45, 0, 1) * Math.sin(TAU * vibRate * tt + i);
          const dt = baseDt * Math.pow(2, vibCents / 1200);
          ph += dt;
          if (ph >= 1) ph -= 1;
          ph2 += dt * 1.006;
          if (ph2 >= 1) ph2 -= 1;
          const src = sawPoly(ph, dt) * 0.68 + pulsePoly(ph2, dt * 1.006, 0.28) * 0.26;
          b1.process(src, f1, 0.3);
          b2.process(src, f2, 0.36);
          b3.process(src, f3, 0.42);
          body.process(src, cutoffToF(420, sr), 0.95);
          const voiced = b1.band * weights[0] + b2.band * weights[1] + b3.band * weights[2] + body.low * weights[3];
          const out = voiced * env * scale * vel;
          mix.left[idx] += out * gl;
          mix.right[idx] += out * gr;
        }
      }
    }
  }
}

export interface StaccatoOptions {
  gain?: number;
  cutoff?: number;
  envAmt?: number;
  decay?: number;
  sustain?: number;
  attack?: number;
  release?: number;
  detune?: number;
  spread?: number;
  /** 叠加高八度 0..1 */
  octave?: number;
}

/** 短促弦乐顿弓（Spiccato）：三路失谐锯齿 + 滤波快关断，用于十六分固定音型 */
export function addStaccato(
  mix: StereoMix,
  t: number,
  dur: number,
  notes: number[],
  vel: number,
  opts: StaccatoOptions = {},
): void {
  const sr = mix.sr;
  const gain = opts.gain ?? 0.16;
  const cutoff = opts.cutoff ?? 2100;
  const envAmt = opts.envAmt ?? 1100;
  const decay = opts.decay ?? 0.11;
  const sustain = opts.sustain ?? 0.14;
  const attack = opts.attack ?? 0.006;
  const release = opts.release ?? 0.07;
  const detune = opts.detune ?? 8;
  const spread = opts.spread ?? 0.55;
  const octave = opts.octave ?? 0;
  const start = Math.round(t * sr);
  const total = dur + release;
  const lenSamples = Math.ceil(total * sr);
  const n = notes.length;
  const scale = gain / Math.sqrt(Math.max(1, n * 3));
  const detunes = [-detune, 0.8, detune];

  for (let i = 0; i < n; i += 1) {
    const freq = midiToFreq(notes[i]);
    for (let v = 0; v < 3; v += 1) {
      const dt = (freq * Math.pow(2, detunes[v] / 1200)) / sr;
      const dtOct = dt * 2;
      const notePan = (n > 1 ? -0.55 + (1.1 * i) / (n - 1) : 0) * spread + (v - 1) * 0.22 * spread;
      const [gl, gr] = panGains(clampNum(notePan, -1, 1));
      for (let c = 0; c < 3; c += 1) {
        const base = c * mix.loopSamples + start;
        let ph = (0.21 + i * 0.33 + v * 0.41) % 1;
        let phOct = (0.53 + i * 0.19 + v * 0.27) % 1;
        const svf = new SVF();
        const hp = new OnePoleHP();
        for (let s = 0; s <= lenSamples; s += 1) {
          const idx = base + s;
          if (idx >= mix.totalSamples) break;
          const tt = s / sr;
          const env = adsrEnv(tt, dur, attack, decay, sustain, release);
          ph += dt;
          if (ph >= 1) ph -= 1;
          let raw = sawPoly(ph, dt);
          if (octave > 0) {
            phOct += dtOct;
            if (phOct >= 1) phOct -= 1;
            raw += sawPoly(phOct, dtOct) * octave;
          }
          const fc = cutoff + envAmt * Math.exp(-tt / 0.065);
          const low = svf.process(raw, cutoffToF(fc, sr), 0.92);
          const clean = hp.process(low, 170, sr);
          const out = clean * env * scale * vel * 0.62;
          mix.left[idx] += out * gl;
          mix.right[idx] += out * gr;
        }
      }
    }
  }
}
