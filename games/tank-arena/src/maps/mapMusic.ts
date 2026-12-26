/**
 * 地图主题环境音乐（纯 TypeScript 离线合成内核）
 *
 * 7 张独立地图各配 1 首无缝循环环境音乐：贴合该地图的地貌、气候与氛围（慢速铺底 + 主题旋律 + 环境噪声床）。
 *
 * 设计约定：
 * - 零外部依赖、零 DOM 依赖，可在 Node 中离线烘焙为 16-bit 立体声 WAV，也可在浏览器端复用；
 * - 渲染采用「3 个循环周期连续合成后取中间周期」的做法，所有音符尾音、混响与延迟回声天然跨循环接缝，
 *   输出即无缝循环（首尾采样连续，无淡入淡出痕迹）；
 * - 所有随机量均来自固定种子 PRNG，保证同一参数每次烘焙结果逐采样一致。
 */

import type { BiomeId } from '../mapTerrain';

export const MAP_MUSIC_SAMPLE_RATE = 44100;

/** 与地图目录一致的 7 个主题顺序 */
export const MAP_MUSIC_BIOME_ORDER: readonly BiomeId[] = [
  'desert',
  'plains',
  'snow',
  'volcano',
  'city',
  'neon',
  'future',
];

export interface RenderedMapMusic {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  /** 无缝循环时长（秒） */
  duration: number;
  bpm: number;
  bars: number;
  biome: BiomeId;
}

export interface MapMusicStyle {
  biome: BiomeId;
  name: string;
  ambientTitle: string;
  keyName: string;
  ambientBpm: number;
  bars: number;
  ambientInstrumentation: string;
  ambientNote: string;
}

/* ───────────────────────── 音乐风格设定 ───────────────────────── */

export const MAP_MUSIC_STYLES: Readonly<Record<BiomeId, MapMusicStyle>> = {
  desert: {
    biome: 'desert',
    name: '沙漠 · 沙丘新月',
    ambientTitle: '沙海孤烟',
    keyName: 'D 弗里几亚属音（Hijaz：D–Eb–F#–G–A–Bb–C）',
    ambientBpm: 96,
    bars: 8,
    ambientInstrumentation: '暖锯齿长音铺底 · D 持续低音 · 杜杜克式簧片主旋律 · 风沙噪声床 · 三角波低音',
    ambientNote: 'D–Bb–Gm–A7(b9) 四段和声缓慢推进，簧片主旋律带延迟颤音，像风沙里远远传来的商队笛声。',
  },
  plains: {
    biome: 'plains',
    name: '平原 · 曲水三渡',
    ambientTitle: '曲水牧歌',
    keyName: 'G 大调（G–A–B–C–D–E–F#）',
    ambientBpm: 100,
    bars: 8,
    ambientInstrumentation: '三角波弦乐铺底 · 竖琴分解和弦 · 长笛主旋律 · 河水噪声床',
    ambientNote: 'G–Em–C–D 田园和声，竖琴八分分解配长笛悠长旋律，河水声垫底。',
  },
  snow: {
    biome: 'snow',
    name: '雪山 · 白毛风冰谷',
    ambientTitle: '白毛风谷',
    keyName: 'E 自然小调（E–F#–G–A–B–C–D）',
    ambientBpm: 104,
    bars: 8,
    ambientInstrumentation: '玻璃感正弦铺底 · FM 冰铃主旋律 · 风雪噪声床 · 低频冷雾持续音',
    ambientNote: 'Em–Cmaj7–Am7–Bm7 冷色和声，FM 冰铃在高处稀疏闪烁，风雪声忽强忽弱。',
  },
  volcano: {
    biome: 'volcano',
    name: '火山口 · 熔岩火口湖',
    ambientTitle: '熔心低语',
    keyName: 'D 小调（含降二级 Eb 弗里几亚色彩）',
    ambientBpm: 96,
    bars: 8,
    ambientInstrumentation: '暗色锯齿铺底 · D 低音持续音 · 远号主题 · 熔岩低鸣与爆裂噪声床 · 远太鼓',
    ambientNote: 'Dm–Bb–Gm–A 沉重和声，远号在熔岩低鸣上缓慢吹出主题，远太鼓点缀。',
  },
  city: {
    biome: 'city',
    name: '城市 · 斜街环岛旧城',
    ambientTitle: '斜街夜巡',
    keyName: 'C 小调（Dorian 色彩，含还原 A）',
    ambientBpm: 100,
    bars: 8,
    ambientInstrumentation: '电钢琴和弦与旋律 · 行走低音 · 刷子军鼓 · 城市低频噪声床 · 薄弦乐铺底',
    ambientNote: 'Cm7–Fm7–Abmaj7–G7 爵士进行，电钢琴松驰切分，行走低音四拍推进，刷子军鼓轻扫。',
  },
  neon: {
    biome: 'neon',
    name: '霓虹城市 · 霓虹星环夜',
    ambientTitle: '霓虹夜雨',
    keyName: 'A 自然小调（A–B–C–D–E–F–G）',
    ambientBpm: 100,
    bars: 8,
    ambientInstrumentation: '模拟锯齿铺底 · 十六分延迟琶音 · 长正弦低音 · 柔和锯齿主旋律 · 夜雨噪声床',
    ambientNote: 'Am–F–C–G 合成器浪潮进行，十六分琶音在乒乓延迟中闪烁，雨声铺满夜色。',
  },
  future: {
    biome: 'future',
    name: '未来城 · 星环方舟',
    ambientTitle: '星环静航',
    keyName: 'D 利底亚调式（D–E–F#–G#–A–B–C#）',
    ambientBpm: 104,
    bars: 8,
    ambientInstrumentation: '玻璃正弦铺底 · 高亮分解琶音 · FM 钟琴主旋律 · 空气感高频噪声床',
    ambientNote: 'Dmaj7(#11)–Bm7–Gmaj7–A6 明亮未来和声，琶音与钟琴在高频区闪烁，空气感噪声垫底。',
  },
};

export function getMapMusicStyle(biome: BiomeId): MapMusicStyle {
  return MAP_MUSIC_STYLES[biome] ?? MAP_MUSIC_STYLES.desert;
}

function loopSamplesFor(bpm: number, bars: number, sampleRate: number): number {
  return Math.round(((bars * 4 * 60) / bpm) * sampleRate);
}

/** 该地图环境音乐的循环时长（秒） */
export function getMapMusicDuration(biome: BiomeId, sampleRate: number = MAP_MUSIC_SAMPLE_RATE): number {
  const style = getMapMusicStyle(biome);
  return loopSamplesFor(style.ambientBpm, style.bars, sampleRate) / sampleRate;
}

/* ───────────────────────── 基础数学与 DSP ───────────────────────── */

function clampNum(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** 确定性伪随机数（mulberry32） */
function mulberry32(seed: number): () => number {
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
function panGains(pan: number): [number, number] {
  const p = clampNum(pan, -1, 1);
  const a = ((p + 1) * Math.PI) / 4;
  return [Math.cos(a), Math.sin(a)];
}

function sawPoly(phase: number, dt: number): number {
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

function pulsePoly(phase: number, dt: number, duty: number): number {
  const shifted = phase + 1 - duty;
  const p2 = shifted >= 1 ? shifted - 1 : shifted;
  return (sawPoly(phase, dt) - sawPoly(p2, dt)) * 0.5;
}

function triWave(phase: number): number {
  return 1 - 4 * Math.abs(phase - 0.5);
}

/** 简单状态变量低通滤波器（Chamberlin SVF）；f = 2*sin(π*fc/sr)，damp = 1/Q */
class SVFLow {
  private low = 0;
  private band = 0;

  process(x: number, f: number, damp: number): number {
    const high = x - this.low - damp * this.band;
    this.band += f * high;
    this.low += f * this.band;
    return this.low;
  }
}

function cutoffToF(fc: number, sr: number): number {
  return 2 * Math.sin((Math.PI * clampNum(fc, 30, sr * 0.16)) / sr);
}

function adsrEnv(t: number, dur: number, attack: number, decay: number, sustain: number, release: number): number {
  if (t < 0) return 0;
  if (t < attack) return Math.sin((t / attack) * Math.PI * 0.5);
  if (t < attack + decay) {
    const k = (t - attack) / decay;
    return sustain + (1 - sustain) * Math.exp(-4 * k);
  }
  if (t < dur) return sustain;
  if (t < dur + release) return sustain * Math.cos(((t - dur) / release) * Math.PI * 0.5);
  return 0;
}

/**
 * 三周期混音缓冲：所有乐器把音符写入 3 个完整循环周期的连续流中，
 * 最后只截取中间一个周期，使尾音/混响/延迟自然跨过循环接缝。
 */
class StereoMix {
  readonly sr: number;
  readonly loopSamples: number;
  readonly totalSamples: number;
  readonly left: Float32Array;
  readonly right: Float32Array;

  constructor(loopSamples: number, sr: number) {
    this.sr = sr;
    this.loopSamples = loopSamples;
    this.totalSamples = loopSamples * 3;
    this.left = new Float32Array(this.totalSamples);
    this.right = new Float32Array(this.totalSamples);
  }
}

/* ───────────────────────── 乐器：铺底 / 拨弦 / 钟琴 / 主奏 / 低音 ───────────────────────── */

interface PadOptions {
  wave?: 'saw' | 'tri' | 'sine' | 'glass';
  attack?: number;
  release?: number;
  cutoff?: number;
  damp?: number;
  detune?: number;
  spread?: number;
  sub?: number;
  lfoRate?: number;
  lfoDepth?: number;
}

/** 长音铺底和弦：每个音两条微失谐振荡器 + 滤波 LFO + 可选低八度正弦 */
function addPad(mix: StereoMix, t: number, dur: number, notes: number[], vel: number, options: PadOptions = {}): void {
  const sr = mix.sr;
  const wave = options.wave ?? 'saw';
  const attack = options.attack ?? 0.9;
  const release = options.release ?? 1.5;
  const cutoff = options.cutoff ?? 950;
  const damp = options.damp ?? 0.85;
  const detune = options.detune ?? 7;
  const spread = options.spread ?? 0.8;
  const subLevel = options.sub ?? 0.25;
  const lfoRate = options.lfoRate ?? 0.1;
  const lfoDepth = options.lfoDepth ?? 0.22;
  const gain = vel;
  const total = dur + release;
  const totalSamples = Math.ceil(total * sr);
  const n = notes.length;

  for (let i = 0; i < n; i += 1) {
    const baseFreq = midiToFreq(notes[i]);
    const notePan = n > 1 ? spread * (-0.72 + (1.44 * i) / (n - 1)) : 0;
    for (let v = 0; v < 2; v += 1) {
      const cents = v === 0 ? -detune : detune;
      const freq = baseFreq * Math.pow(2, cents / 1200);
      const dt = freq / sr;
      const pan = clampNum(notePan + (v === 0 ? -0.16 : 0.16) * spread, -1, 1);
      const [gl, gr] = panGains(pan);
      const phase0 = (i * 0.37 + v * 0.53) % 1;
      const lfoPhase = (i * 0.9 + v * 0.4) % (Math.PI * 2);
      for (let p = 0; p < 3; p += 1) {
        const base = p * mix.loopSamples + Math.round(t * sr);
        let phase = phase0;
        const filter = new SVFLow();
        let f = cutoffToF(cutoff, sr);
        for (let s = 0; s < totalSamples; s += 1) {
          const idx = base + s;
          if (idx >= mix.totalSamples) break;
          const tt = s / sr;
          const env = adsrEnv(tt, dur, attack, 0.4, 0.82, release);
          if (env <= 0 && tt > dur) break;
          if ((s & 63) === 0) {
            const lfo = 1 + lfoDepth * Math.sin(2 * Math.PI * lfoRate * (tt + t) + lfoPhase);
            f = cutoffToF(cutoff * lfo, sr);
          }
          let raw: number;
          if (wave === 'tri') raw = triWave(phase);
          else if (wave === 'sine') raw = Math.sin(2 * Math.PI * phase);
          else if (wave === 'glass') {
            raw =
              Math.sin(2 * Math.PI * phase) +
              0.3 * Math.sin(4 * Math.PI * phase) +
              0.14 * Math.sin(6 * Math.PI * phase);
          } else raw = sawPoly(phase, dt);
          const out = filter.process(raw, f, damp) * env * gain * 0.2;
          mix.left[idx] += out * gl;
          mix.right[idx] += out * gr;
          phase += dt;
          if (phase >= 1) phase -= 1;
        }
      }
    }
    if (subLevel > 0) {
      const freq = baseFreq * 0.5;
      const dt = freq / sr;
      const g = gain * subLevel * 0.2;
      for (let p = 0; p < 3; p += 1) {
        const base = p * mix.loopSamples + Math.round(t * sr);
        let phase = (i * 0.21) % 1;
        for (let s = 0; s < totalSamples; s += 1) {
          const idx = base + s;
          if (idx >= mix.totalSamples) break;
          const tt = s / sr;
          const env = adsrEnv(tt, dur, attack, 0.4, 0.82, release);
          if (env <= 0 && tt > dur) break;
          const out = Math.sin(2 * Math.PI * phase) * env * g;
          mix.left[idx] += out * 0.7071;
          mix.right[idx] += out * 0.7071;
          phase += dt;
          if (phase >= 1) phase -= 1;
        }
      }
    }
  }
}

interface PluckOptions {
  decay?: number;
  bright?: number;
  wave?: 'harp' | 'saw' | 'tri';
  pan?: number;
}

/** 拨弦/竖琴/合成拨弦：快起音 + 指数衰减 + 随时间收暗的低通 */
function addPluck(mix: StereoMix, t: number, freq: number, dur: number, vel: number, options: PluckOptions = {}): void {
  const sr = mix.sr;
  const decay = options.decay ?? 0.35;
  const bright = options.bright ?? 1900;
  const wave = options.wave ?? 'harp';
  const [gl, gr] = panGains(options.pan ?? 0);
  const total = dur + 0.14;
  const totalSamples = Math.ceil(total * sr);
  const dt = freq / sr;
  const dt2 = dt * 1.004;

  for (let p = 0; p < 3; p += 1) {
    const base = p * mix.loopSamples + Math.round(t * sr);
    let phase = 0;
    let phase2 = 0.27;
    const filter = new SVFLow();
    let f = cutoffToF(bright, sr);
    for (let s = 0; s < totalSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const amp =
        (1 - Math.exp(-tt / 0.003)) *
        Math.exp(-tt / decay) *
        (tt > dur ? Math.exp(-(tt - dur) / 0.05) : 1);
      if ((s & 31) === 0) {
        f = cutoffToF(bright * (0.55 + 0.45 * Math.exp(-tt / (decay * 0.6))), sr);
      }
      let raw: number;
      if (wave === 'saw') raw = sawPoly(phase, dt) * 0.8 + 0.25 * Math.sin(2 * Math.PI * phase2);
      else if (wave === 'tri') raw = triWave(phase) + 0.2 * Math.sin(2 * Math.PI * phase);
      else raw = triWave(phase) * 0.75 + 0.35 * sawPoly(phase2, dt2) * 0.5 + 0.15 * Math.sin(2 * Math.PI * phase);
      const out = filter.process(raw, f, 0.95) * amp * vel * 0.24;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
      phase += dt;
      if (phase >= 1) phase -= 1;
      phase2 += dt2;
      if (phase2 >= 1) phase2 -= 1;
    }
  }
}

interface BellOptions {
  ratio?: number;
  index?: number;
  decay?: number;
  pan?: number;
}

/** FM 钟琴/冰铃：调制指数随时间衰减，带一个高八度泛音 */
function addBell(mix: StereoMix, t: number, freq: number, dur: number, vel: number, options: BellOptions = {}): void {
  const sr = mix.sr;
  const ratio = options.ratio ?? 2.0;
  const index = options.index ?? 2.0;
  const decay = options.decay ?? 1.3;
  const [gl, gr] = panGains(options.pan ?? 0);
  const total = Math.min(dur + decay * 1.9, dur + 4);
  const totalSamples = Math.ceil(total * sr);
  const dt = freq / sr;
  const dtM = (freq * ratio) / sr;

  for (let p = 0; p < 3; p += 1) {
    const base = p * mix.loopSamples + Math.round(t * sr);
    let phase = 0;
    let phaseM = 0;
    for (let s = 0; s < totalSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const rel = tt > dur ? Math.exp(-(tt - dur) / (decay * 0.35)) : 1;
      if (tt > dur && rel < 0.002) break;
      const amp = (1 - Math.exp(-tt / 0.004)) * Math.exp(-tt / decay) * rel;
      const mod = Math.sin(2 * Math.PI * phaseM) * index * Math.exp(-tt / (decay * 0.3));
      const car = Math.sin(2 * Math.PI * phase + mod);
      const partial = 0.28 * Math.sin(4 * Math.PI * phase + mod * 0.5) * Math.exp(-tt / (decay * 0.5));
      const out = (car + partial) * amp * vel * 0.28;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
      phase += dt;
      if (phase >= 1) phase -= 1;
      phaseM += dtM;
      if (phaseM >= 1) phaseM -= 1;
    }
  }
}

type LeadTimbre = 'reed' | 'flute' | 'brass' | 'horn' | 'saw' | 'glass' | 'epiano';

interface LeadOptions {
  timbre?: LeadTimbre;
  attack?: number;
  release?: number;
  cutoff?: number;
  damp?: number;
  vibratoRate?: number;
  vibratoDepth?: number;
  vibratoDelay?: number;
  breath?: number;
  pan?: number;
  modIndex?: number;
}

const LEAD_DEFAULTS: Record<
  LeadTimbre,
  { attack: number; release: number; cutoff: number; damp: number; vibRate: number; vibDepth: number; vibDelay: number; breath: number }
> = {
  reed: { attack: 0.11, release: 0.28, cutoff: 2400, damp: 0.85, vibRate: 5.2, vibDepth: 0.011, vibDelay: 0.22, breath: 0.035 },
  flute: { attack: 0.09, release: 0.22, cutoff: 3200, damp: 0.9, vibRate: 4.8, vibDepth: 0.008, vibDelay: 0.2, breath: 0.055 },
  brass: { attack: 0.05, release: 0.16, cutoff: 2500, damp: 0.7, vibRate: 4.6, vibDepth: 0.004, vibDelay: 0.28, breath: 0 },
  horn: { attack: 0.18, release: 0.4, cutoff: 1100, damp: 1.0, vibRate: 4.0, vibDepth: 0.003, vibDelay: 0.35, breath: 0.012 },
  saw: { attack: 0.008, release: 0.1, cutoff: 2700, damp: 0.65, vibRate: 5.0, vibDepth: 0.004, vibDelay: 0.25, breath: 0 },
  glass: { attack: 0.05, release: 0.32, cutoff: 4200, damp: 0.9, vibRate: 4.2, vibDepth: 0.004, vibDelay: 0.3, breath: 0 },
  epiano: { attack: 0.004, release: 0.3, cutoff: 3600, damp: 0.9, vibRate: 4.5, vibDepth: 0, vibDelay: 0.3, breath: 0 },
};

/** 单声部主奏：簧片/长笛/铜管/圆号/锯齿/玻璃/电钢琴 */
function addLead(mix: StereoMix, t: number, freq: number, dur: number, vel: number, options: LeadOptions = {}): void {
  const sr = mix.sr;
  const timbre = options.timbre ?? 'reed';
  const cfg = LEAD_DEFAULTS[timbre];
  const attack = options.attack ?? cfg.attack;
  const release = options.release ?? cfg.release;
  const cutoff = options.cutoff ?? cfg.cutoff;
  const damp = options.damp ?? cfg.damp;
  const vibRate = options.vibratoRate ?? cfg.vibRate;
  const vibDepth = options.vibratoDepth ?? cfg.vibDepth;
  const vibDelay = options.vibratoDelay ?? cfg.vibDelay;
  const breath = options.breath ?? cfg.breath;
  const modIndex = options.modIndex ?? 1.5;
  const [gl, gr] = panGains(options.pan ?? 0);
  const total = dur + release + 0.02;
  const totalSamples = Math.ceil(total * sr);
  const dtBase = freq / sr;

  for (let p = 0; p < 3; p += 1) {
    const base = p * mix.loopSamples + Math.round(t * sr);
    let phase = 0;
    let phase2 = 0.31;
    let phaseTine = 0;
    const filter = new SVFLow();
    let f = cutoffToF(cutoff, sr);
    let lpNoise = 0;
    const noise = mulberry32(9001 + Math.round(freq * 3));
    for (let s = 0; s < totalSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      let env: number;
      if (timbre === 'epiano') {
        env =
          (1 - Math.exp(-tt / 0.004)) *
          Math.exp(-tt / 1.15) *
          (tt > dur ? Math.exp(-(tt - dur) / 0.12) : 1);
        if (tt > dur && env < 0.001) break;
      } else {
        env = adsrEnv(tt, dur, attack, 0.2, 0.86, release);
        if (env <= 0 && tt > dur) break;
      }
      const vibGate = Math.min(1, Math.max(0, (tt - vibDelay) / 0.35));
      const vib = 1 + vibDepth * vibGate * Math.sin(2 * Math.PI * vibRate * tt);
      const dt = dtBase * vib;
      let raw: number;
      if (timbre === 'reed') {
        raw =
          Math.sin(2 * Math.PI * phase) +
          0.55 * Math.sin(4 * Math.PI * phase) +
          0.3 * Math.sin(6 * Math.PI * phase) +
          0.16 * Math.sin(8 * Math.PI * phase) +
          0.08 * Math.sin(10 * Math.PI * phase);
        if (breath > 0) {
          lpNoise += 0.08 * (noise() * 2 - 1 - lpNoise);
          raw += lpNoise * breath * 12;
        }
      } else if (timbre === 'flute') {
        raw =
          Math.sin(2 * Math.PI * phase) +
          0.16 * Math.sin(4 * Math.PI * phase) +
          0.06 * Math.sin(6 * Math.PI * phase);
        if (breath > 0) {
          lpNoise += 0.12 * (noise() * 2 - 1 - lpNoise);
          raw += lpNoise * breath * 12;
        }
      } else if (timbre === 'brass') {
        raw =
          sawPoly(phase, dt) * 0.55 +
          pulsePoly(phase, dt, 0.36) * 0.25 +
          Math.sin(2 * Math.PI * phase) * 0.4;
      } else if (timbre === 'horn') {
        raw =
          Math.sin(2 * Math.PI * phase) +
          0.38 * Math.sin(4 * Math.PI * phase) +
          0.18 * Math.sin(6 * Math.PI * phase) +
          0.08 * Math.sin(8 * Math.PI * phase);
      } else if (timbre === 'saw') {
        raw =
          sawPoly(phase, dt) * 0.7 +
          sawPoly(phase2, dt * 1.006) * 0.45 +
          Math.sin(2 * Math.PI * phase) * 0.25;
      } else if (timbre === 'glass') {
        raw =
          Math.sin(2 * Math.PI * phase) +
          0.3 * Math.sin(4 * Math.PI * phase) +
          0.16 * Math.sin(6 * Math.PI * phase) +
          0.08 * Math.sin(8 * Math.PI * phase);
      } else {
        const mod = Math.sin(2 * Math.PI * phase) * modIndex * Math.exp(-tt / 0.28);
        raw = Math.sin(2 * Math.PI * phase + mod) + Math.sin(2 * Math.PI * phaseTine) * 0.3 * Math.exp(-tt / 0.07);
      }
      if ((s & 31) === 0) {
        let fc = cutoff;
        if (timbre === 'brass') {
          fc =
            cutoff *
            (0.22 + 0.78 * Math.min(1, tt / Math.max(0.02, attack * 1.6))) *
            (0.75 + 0.25 * Math.exp(-tt / 0.4));
        }
        f = cutoffToF(fc, sr);
      }
      const out = filter.process(raw, f, damp) * env * vel * 0.3;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
      phase += dt;
      if (phase >= 1) phase -= 1;
      phase2 += dt * 1.006;
      if (phase2 >= 1) phase2 -= 1;
      phaseTine += dtBase * 7;
      if (phaseTine >= 1) phaseTine -= 1;
    }
  }
}

interface BassOptions {
  wave?: 'sine' | 'saw' | 'pulse' | 'tri';
  cutoff?: number;
  drive?: number;
  attack?: number;
  release?: number;
  pan?: number;
}

/** 低音：正弦/三角/锯齿/脉冲，带可选软削波驱动 */
function addBass(mix: StereoMix, t: number, freq: number, dur: number, vel: number, options: BassOptions = {}): void {
  const sr = mix.sr;
  const wave = options.wave ?? 'saw';
  const cutoff = options.cutoff ?? 600;
  const drive = options.drive ?? 0.2;
  const attack = options.attack ?? 0.006;
  const release = options.release ?? 0.07;
  const [gl, gr] = panGains(options.pan ?? 0);
  const total = dur + release + 0.02;
  const totalSamples = Math.ceil(total * sr);
  const dt = freq / sr;

  for (let p = 0; p < 3; p += 1) {
    const base = p * mix.loopSamples + Math.round(t * sr);
    let phase = 0;
    const filter = new SVFLow();
    let f = cutoffToF(cutoff, sr);
    for (let s = 0; s < totalSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const env = adsrEnv(tt, dur, attack, 0.12, 0.84, release);
      if (env <= 0 && tt > dur) break;
      let raw: number;
      if (wave === 'sine') raw = Math.sin(2 * Math.PI * phase) + 0.22 * Math.sin(4 * Math.PI * phase);
      else if (wave === 'tri') raw = triWave(phase) * 0.8 + 0.35 * Math.sin(2 * Math.PI * phase);
      else if (wave === 'pulse') raw = pulsePoly(phase, dt, 0.32) * 0.75 + Math.sin(2 * Math.PI * phase) * 0.5;
      else raw = sawPoly(phase, dt) * 0.72 + Math.sin(2 * Math.PI * phase) * 0.55;
      if ((s & 31) === 0) {
        f = cutoffToF(cutoff * (0.62 + 0.38 * Math.exp(-tt / 0.14)), sr);
      }
      let out = filter.process(raw, f, 0.8);
      out = Math.tanh(out * (1 + drive * 1.8)) * env * vel * 0.34;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
      phase += dt;
      if (phase >= 1) phase -= 1;
    }
  }
}

/* ───────────────────────── 打击乐 ───────────────────────── */

interface SnareOptions {
  decay?: number;
  tone?: number;
  snap?: number;
  pan?: number;
}

function addSnare(mix: StereoMix, t: number, vel: number, options: SnareOptions = {}): void {
  const sr = mix.sr;
  const decay = options.decay ?? 0.1;
  const tone = options.tone ?? 185;
  const snap = options.snap ?? 0.45;
  const [gl, gr] = panGains(options.pan ?? 0);
  const totalSamples = Math.ceil((decay * 5 + 0.08) * sr);
  for (let p = 0; p < 3; p += 1) {
    const base = p * mix.loopSamples + Math.round(t * sr);
    const rnd = mulberry32(7103);
    let lp = 0;
    let tonePhase = 0;
    for (let s = 0; s < totalSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const n = rnd() * 2 - 1;
      lp += 0.12 * (n - lp);
      const hp = n - lp;
      const nAmp = Math.exp(-tt / decay) * (1 - Math.exp(-tt / 0.0015));
      let body = 0;
      if (tone > 0) {
        tonePhase += tone / sr;
        if (tonePhase >= 1) tonePhase -= 1;
        body = Math.sin(2 * Math.PI * tonePhase) * Math.exp(-tt / 0.045) * 0.55;
      }
      const snapN = (rnd() * 2 - 1) * Math.exp(-tt / 0.004) * snap;
      const out = (hp * nAmp * 1.25 + body + snapN) * vel * 0.42;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
    }
  }
}

interface TaikoOptions {
  pitch?: number;
  decay?: number;
  pan?: number;
}

function addTaiko(mix: StereoMix, t: number, vel: number, options: TaikoOptions = {}): void {
  const sr = mix.sr;
  const pitch = options.pitch ?? 68;
  const decay = options.decay ?? 0.3;
  const [gl, gr] = panGains(options.pan ?? 0);
  const totalSamples = Math.ceil((decay * 5 + 0.1) * sr);
  for (let p = 0; p < 3; p += 1) {
    const base = p * mix.loopSamples + Math.round(t * sr);
    const rnd = mulberry32(7309);
    let phase = 0;
    let lpNoise = 0;
    for (let s = 0; s < totalSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const f = pitch * 0.68 + pitch * 0.62 * Math.exp(-tt / 0.045);
      phase += f / sr;
      lpNoise += 0.05 * (rnd() * 2 - 1 - lpNoise);
      const body = Math.tanh(Math.sin(2 * Math.PI * phase) * 1.35) * Math.exp(-tt / decay);
      const thump = lpNoise * Math.exp(-tt / 0.055) * 1.4;
      const out = (body + thump) * (1 - Math.exp(-tt / 0.002)) * vel * 0.52;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
    }
  }
}

function addShaker(mix: StereoMix, t: number, vel: number, options: { decay?: number; pan?: number } = {}): void {
  const sr = mix.sr;
  const decay = options.decay ?? 0.045;
  const [gl, gr] = panGains(options.pan ?? -0.25);
  const totalSamples = Math.ceil((decay * 5 + 0.03) * sr);
  for (let p = 0; p < 3; p += 1) {
    const base = p * mix.loopSamples + Math.round(t * sr);
    const rnd = mulberry32(7703);
    let lp1 = 0;
    let lp2 = 0;
    for (let s = 0; s < totalSamples; s += 1) {
      const idx = base + s;
      if (idx >= mix.totalSamples) break;
      const tt = s / sr;
      const n = rnd() * 2 - 1;
      lp1 += 0.35 * (n - lp1);
      const h1 = n - lp1;
      lp2 += 0.5 * (h1 - lp2);
      const band = h1 - lp2;
      const env = (1 - Math.exp(-tt / 0.008)) * Math.exp(-tt / decay);
      const out = band * env * vel * 0.34;
      mix.left[idx] += out * gl;
      mix.right[idx] += out * gr;
    }
  }
}

/* ───────────────────────── 环境噪声床与持续低音 ───────────────────────── */

type NoiseBedKind = 'wind' | 'blizzard' | 'river' | 'lava' | 'rain' | 'city' | 'shimmer';

/** 连续环境噪声床：噪声与 LFO 都以循环周期为周期（LFO 量化到整数周期），保证循环接缝严格连续 */
function addNoiseBed(mix: StereoMix, kind: NoiseBedKind, level: number, seed = 1): void {
  const sr = mix.sr;
  const n = mix.totalSamples;
  const loopSamples = mix.loopSamples;
  const loopDur = loopSamples / sr;
  /** 把调制频率量化到整数个循环周期，避免循环接缝处 LFO 相位跳变 */
  const q = (hz: number): number => Math.max(1, Math.round(hz * loopDur)) / loopDur;
  let rndL = mulberry32(seed * 7919 + 11);
  let rndR = mulberry32(seed * 7919 + 97);
  const lpL = new SVFLow();
  const lpR = new SVFLow();
  let a1L = 0;
  let a1R = 0;
  let a2L = 0;
  let a2R = 0;
  let popEnvL = 0;
  let popEnvR = 0;
  let popL = 0;
  let popR = 0;

  for (let i = 0; i < n; i += 1) {
    if (i % loopSamples === 0) {
      // 每个循环周期用同一噪声序列，使噪声床本身严格以循环周期为周期
      rndL = mulberry32(seed * 7919 + 11);
      rndR = mulberry32(seed * 7919 + 97);
    }
    const tLocal = (i % loopSamples) / sr;
    const nl = rndL() * 2 - 1;
    const nr = rndR() * 2 - 1;
    let outL = 0;
    let outR = 0;
    if (kind === 'wind') {
      const gust = 0.55 + 0.45 * Math.sin(2 * Math.PI * q(0.09) * tLocal + 0.7 * Math.sin(2 * Math.PI * q(0.031) * tLocal));
      const fc = 480 + 420 * (0.5 + 0.5 * Math.sin(2 * Math.PI * q(0.05) * tLocal + 1.1));
      const f = cutoffToF(fc, sr);
      a1L += 0.02 * (lpL.process(nl, f, 0.9) - a1L);
      a1R += 0.02 * (lpR.process(nr, f, 0.9) - a1R);
      outL = a1L * gust * 2.6;
      outR = a1R * gust * 2.6;
    } else if (kind === 'blizzard') {
      const gust = Math.pow(0.5 + 0.5 * Math.sin(2 * Math.PI * q(0.16) * tLocal + 0.9 * Math.sin(2 * Math.PI * q(0.05) * tLocal)), 1.5);
      a1L += 0.07 * (nl - a1L);
      a1R += 0.07 * (nr - a1R);
      const hL = nl - a1L;
      const hR = nr - a1R;
      const f = cutoffToF(3600, sr);
      outL = lpL.process(hL, f, 0.8) * (0.3 + 0.7 * gust) * 1.5;
      outR = lpR.process(hR, f, 0.8) * (0.3 + 0.7 * gust) * 1.5;
    } else if (kind === 'river') {
      const swell = 0.82 + 0.18 * Math.sin(2 * Math.PI * q(0.21) * tLocal + 0.6);
      const f = cutoffToF(1700, sr);
      const l = lpL.process(nl, f, 0.85);
      const r = lpR.process(nr, f, 0.85);
      a1L += 0.045 * (l - a1L);
      a1R += 0.045 * (r - a1R);
      outL = (l - a1L) * swell * 1.8;
      outR = (r - a1R) * swell * 1.8;
    } else if (kind === 'lava') {
      const swell = 0.6 + 0.4 * Math.sin(2 * Math.PI * q(0.07) * tLocal + 1.4);
      const f = cutoffToF(80, sr);
      const rumL = lpL.process(lpL.process(nl, f, 1.1), f, 1.1);
      const rumR = lpR.process(lpR.process(nr, f, 1.1), f, 1.1);
      if (rndL() < 0.00032) popEnvL = 1;
      if (rndR() < 0.00032) popEnvR = 1;
      popEnvL *= 0.9982;
      popEnvR *= 0.9982;
      popL += 0.09 * (nl - popL);
      popR += 0.09 * (nr - popR);
      outL = rumL * swell * 7 + popL * popEnvL * 0.9;
      outR = rumR * swell * 7 + popR * popEnvR * 0.9;
    } else if (kind === 'rain') {
      const swell = 0.85 + 0.15 * Math.sin(2 * Math.PI * q(0.12) * tLocal + 1.2 * Math.sin(2 * Math.PI * q(0.06) * tLocal));
      a1L += 0.24 * (nl - a1L);
      a1R += 0.24 * (nr - a1R);
      const hL = nl - a1L;
      const hR = nr - a1R;
      a2L += 0.6 * (hL - a2L);
      a2R += 0.6 * (hR - a2R);
      outL = (hL - a2L * 0.5) * swell * 0.9;
      outR = (hR - a2R * 0.5) * swell * 0.9;
    } else if (kind === 'city') {
      const swell = 0.55 + 0.45 * Math.sin(2 * Math.PI * q(0.05) * tLocal + 2.1);
      const f = cutoffToF(520, sr);
      const l = lpL.process(nl, f, 0.9);
      const r = lpR.process(nr, f, 0.9);
      a1L += 0.03 * (l - a1L);
      a1R += 0.03 * (r - a1R);
      const hum = Math.sin(2 * Math.PI * q(55) * tLocal) * 0.5 + Math.sin(2 * Math.PI * q(110) * tLocal) * 0.22;
      outL = (l - a1L) * swell * 3.2 + hum * 0.06;
      outR = (r - a1R) * swell * 3.2 + hum * 0.06;
    } else {
      // shimmer：未来城/霓虹高频空气感
      const shimmer = 0.5 + 0.5 * Math.sin(2 * Math.PI * q(0.11) * tLocal + 1.5 * Math.sin(2 * Math.PI * q(0.04) * tLocal));
      a1L += 0.32 * (nl - a1L);
      a1R += 0.32 * (nr - a1R);
      const hL = nl - a1L;
      const hR = nr - a1R;
      const f = cutoffToF(6500, sr);
      const hum = Math.sin(2 * Math.PI * q(55) * tLocal) * 0.35 + Math.sin(2 * Math.PI * q(110) * tLocal) * 0.18;
      outL = lpL.process(hL, f, 0.8) * shimmer * 1.6 + hum * 0.05;
      outR = lpR.process(hR, f, 0.8) * shimmer * 1.6 + hum * 0.05;
    }
    mix.left[i] += outL * level;
    mix.right[i] += outR * level;
  }
}

interface DroneOptions {
  detune?: number;
  lfoRate?: number;
  lfoDepth?: number;
}

/** 持续低音：两只微失谐正弦 + 缓慢呼吸 LFO（频率与 LFO 都量化到整数个循环周期，保证严格周期） */
function addDrone(mix: StereoMix, freq: number, level: number, options: DroneOptions = {}): void {
  const sr = mix.sr;
  const detune = options.detune ?? 5;
  const loopSamples = mix.loopSamples;
  const loopDur = loopSamples / sr;
  const lfoRate = Math.max(1, Math.round((options.lfoRate ?? 0.06) * loopDur)) / loopDur;
  const lfoDepth = options.lfoDepth ?? 0.25;
  // 把频率量化到整数个循环周期（偏差远小于 1 音分），使低音波形与循环周期严格对齐
  const qf = (hz: number): number => Math.max(1, Math.round(hz * loopDur)) / loopDur;
  const fL = qf(freq * Math.pow(2, -detune / 1200));
  const fR = qf(freq * Math.pow(2, detune / 1200));
  let phL = 0;
  let phR = 0.37;
  const dtL = fL / sr;
  const dtR = fR / sr;
  for (let i = 0; i < mix.totalSamples; i += 1) {
    const tLocal = (i % loopSamples) / sr;
    const breathe = 1 - lfoDepth * 0.5 * (1 - Math.sin(2 * Math.PI * lfoRate * tLocal));
    const v = Math.sin(2 * Math.PI * phL) * 0.7 + Math.sin(2 * Math.PI * phR) * 0.7;
    const out = v * breathe * level * 0.5;
    mix.left[i] += out;
    mix.right[i] += out;
    phL += dtL;
    if (phL >= 1) phL -= 1;
    phR += dtR;
    if (phR >= 1) phR -= 1;
  }
}

/* ───────────────────────── 总线效果：混响 / 乒乓延迟 / 收尾 ───────────────────────── */

function applyReverb(mix: StereoMix, wet: number, decaySec: number, size = 1): void {
  if (wet <= 0) return;
  const sr = mix.sr;
  const n = mix.totalSamples;
  const combBase = [1116, 1188, 1277, 1356];
  const allpassBase = [556, 441];
  const scale = (size * sr) / 44100;
  const wetL = new Float32Array(n);
  const wetR = new Float32Array(n);

  const processChannel = (input: Float32Array, out: Float32Array, offset: number): void => {
    const combs = combBase.map((d) => {
      const len = Math.max(1, Math.round(d * scale)) + offset;
      return {
        buf: new Float32Array(len),
        pos: 0,
        lp: 0,
        g: Math.pow(10, (-3 * (len / sr)) / decaySec),
      };
    });
    const aps = allpassBase.map((d) => {
      const len = Math.max(1, Math.round(d * scale)) + offset;
      return { buf: new Float32Array(len), pos: 0 };
    });
    for (let i = 0; i < n; i += 1) {
      const x = input[i];
      let acc = 0;
      for (const c of combs) {
        const y = c.buf[c.pos];
        c.lp = y * 0.72 + c.lp * 0.28;
        c.buf[c.pos] = x + c.lp * c.g;
        c.pos += 1;
        if (c.pos >= c.buf.length) c.pos = 0;
        acc += y;
      }
      let v = acc * 0.25;
      for (const ap of aps) {
        const bufOut = ap.buf[ap.pos];
        const y = -v + bufOut;
        ap.buf[ap.pos] = v + bufOut * 0.5;
        ap.pos += 1;
        if (ap.pos >= ap.buf.length) ap.pos = 0;
        v = y;
      }
      out[i] = v;
    }
  };

  processChannel(mix.left, wetL, 0);
  processChannel(mix.right, wetR, 23);
  for (let i = 0; i < n; i += 1) {
    mix.left[i] += wetL[i] * wet;
    mix.right[i] += wetR[i] * wet;
  }
}

function applyPingPongDelay(mix: StereoMix, timeSec: number, feedback: number, wet: number, damp = 0.35): void {
  if (wet <= 0) return;
  const sr = mix.sr;
  const delay = Math.max(1, Math.round(timeSec * sr));
  const dl = new Float32Array(delay);
  const dr = new Float32Array(delay);
  let pos = 0;
  let lp = 0;
  for (let i = 0; i < mix.totalSamples; i += 1) {
    const inMono = (mix.left[i] + mix.right[i]) * 0.5;
    const readL = dl[pos];
    const readR = dr[pos];
    lp += damp * (readR - lp);
    dl[pos] = inMono + lp * feedback;
    dr[pos] = readL;
    mix.left[i] += readR * wet;
    mix.right[i] += readL * wet;
    pos += 1;
    if (pos >= delay) pos = 0;
  }
}

/**
 * 截取中间周期、去直流、归一化到目标峰值
 * @param drive 软饱和驱动量（0 = 线性）
 */
function finalizeLoop(
  mix: StereoMix,
  targetPeak: number,
  drive = 0,
): { left: Float32Array; right: Float32Array; duration: number } {
  const sr = mix.sr;
  const L = mix.loopSamples;
  // 先在完整三周期流上做一阶高通去直流，避免截取点出现滤波瞬态
  const a = 1 - Math.exp((-2 * Math.PI * 22) / sr);
  let lpL = 0;
  let lpR = 0;
  for (let i = 0; i < mix.totalSamples; i += 1) {
    lpL += a * (mix.left[i] - lpL);
    mix.left[i] -= lpL;
    lpR += a * (mix.right[i] - lpR);
    mix.right[i] -= lpR;
  }
  const left = new Float32Array(L);
  const right = new Float32Array(L);
  left.set(mix.left.subarray(L, 2 * L));
  right.set(mix.right.subarray(L, 2 * L));
  let peak = 0;
  for (let i = 0; i < L; i += 1) {
    const al = Math.abs(left[i]);
    const ar = Math.abs(right[i]);
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
  }
  const norm = peak > 1e-9 ? 1 / peak : 1;
  if (drive > 0) {
    const normTanh = Math.tanh(drive);
    for (let i = 0; i < L; i += 1) {
      left[i] = (Math.tanh(left[i] * norm * drive) / normTanh) * targetPeak;
      right[i] = (Math.tanh(right[i] * norm * drive) / normTanh) * targetPeak;
    }
  } else {
    const k = norm * targetPeak;
    for (let i = 0; i < L; i += 1) {
      left[i] *= k;
      right[i] *= k;
    }
  }
  return { left, right, duration: L / sr };
}

/* ───────────────────────── 乐谱上下文与通用演奏助手 ───────────────────────── */

interface ScoreCtx {
  mix: StereoMix;
  sr: number;
  bpm: number;
  bars: number;
  /** 每拍秒数 */
  beat: number;
  /** 每小节秒数（4 拍） */
  bar: number;
  loopDur: number;
}

type MotifNote = readonly [beat: number, midi: number, durBeats: number, vel?: number];

function playMotif(ctx: ScoreCtx, motif: readonly MotifNote[], timbre: LeadTimbre, baseVel: number, options: LeadOptions = {}): void {
  for (const [b, midi, d, v] of motif) {
    addLead(ctx.mix, b * ctx.beat, midiToFreq(midi), d * ctx.beat, v ?? baseVel, { ...options, timbre });
  }
}

/* ───────────────────────── 沙漠：沙丘新月 ───────────────────────── */

function composeDesertAmbient(ctx: ScoreCtx): void {
  const { mix, beat } = ctx;
  const chords: number[][] = [
    [50, 57, 62, 66], // D（Hijaz 主和弦）
    [46, 53, 58, 62], // Bb
    [43, 50, 55, 58], // Gm
    [45, 52, 55, 61], // A7(b9)
  ];
  chords.forEach((notes, i) => {
    addPad(mix, i * 8 * beat, 8 * beat, notes, 0.5, {
      wave: 'saw',
      cutoff: 860,
      attack: 1.1,
      release: 1.7,
      detune: 8,
      sub: 0.32,
      spread: 0.85,
      lfoRate: 0.09,
      lfoDepth: 0.25,
    });
    addBass(mix, i * 8 * beat, midiToFreq(notes[0] - 12), 7.2 * beat, 0.34, {
      wave: 'tri',
      cutoff: 420,
      attack: 0.25,
      release: 0.5,
    });
  });
  addDrone(mix, midiToFreq(38), 0.16, { detune: 5, lfoRate: 0.06, lfoDepth: 0.3 });
  addNoiseBed(mix, 'wind', 0.13, 11);
  const melody: MotifNote[] = [
    [0, 69, 2.5, 0.62], [2.5, 70, 1, 0.56], [3.5, 69, 1.5, 0.58], [5, 67, 1, 0.52], [6, 66, 2.6, 0.6],
    [8, 63, 2, 0.56], [10, 66, 1, 0.52], [11, 67, 1, 0.56], [12, 69, 2, 0.6], [14, 70, 2.4, 0.62],
    [16, 72, 1.5, 0.6], [17.5, 70, 1, 0.54], [18.5, 69, 1.5, 0.58], [20, 67, 1, 0.52], [21, 66, 1.5, 0.54], [22.5, 63, 2.6, 0.56],
    [25, 69, 1.5, 0.58], [26.5, 70, 1, 0.56], [27.5, 69, 1, 0.54], [28.5, 67, 1, 0.52], [29.5, 66, 1, 0.52], [30.5, 69, 2.2, 0.58],
  ];
  playMotif(ctx, melody, 'reed', 0.6, { pan: -0.12, breath: 0.03, vibratoDepth: 0.012 });
}

/* ───────────────────────── 平原：曲水三渡 ───────────────────────── */

function composePlainsAmbient(ctx: ScoreCtx): void {
  const { mix, beat } = ctx;
  const chords: number[][] = [
    [43, 50, 59, 62], // G
    [40, 47, 52, 55], // Em
    [48, 55, 60, 64], // C
    [50, 57, 62, 66], // D
  ];
  chords.forEach((notes, i) => {
    addPad(mix, i * 8 * beat, 8 * beat, notes, 0.46, {
      wave: 'tri',
      cutoff: 1250,
      attack: 0.9,
      release: 1.6,
      detune: 7,
      sub: 0.22,
      spread: 0.8,
      lfoRate: 0.08,
      lfoDepth: 0.2,
    });
  });
  addDrone(mix, midiToFreq(43), 0.1, { detune: 4, lfoRate: 0.05, lfoDepth: 0.25 });
  addNoiseBed(mix, 'river', 0.1, 21);
  // 竖琴分解和弦
  const arpPools: number[][] = [
    [55, 59, 62, 67, 71, 67, 62, 59],
    [52, 55, 59, 64, 67, 64, 59, 55],
    [48, 52, 55, 60, 64, 60, 55, 52],
    [50, 54, 57, 62, 66, 62, 57, 54],
  ];
  for (let bar = 0; bar < 8; bar += 1) {
    const pool = arpPools[Math.floor(bar / 2)];
    for (let k = 0; k < 8; k += 1) {
      addPluck(mix, (bar * 4 + k * 0.5) * beat, midiToFreq(pool[k]), 0.9 * beat, k % 4 === 0 ? 0.4 : 0.3, {
        wave: 'harp',
        bright: 1900,
        decay: 0.45,
        pan: k % 2 === 0 ? -0.32 : 0.32,
      });
    }
  }
  const melody: MotifNote[] = [
    [0, 74, 2.5, 0.56], [2.5, 76, 1, 0.5], [3.5, 74, 1.5, 0.52], [5, 71, 1, 0.48], [6, 74, 2.2, 0.56],
    [8, 76, 2, 0.54], [10, 79, 1, 0.56], [11, 76, 1, 0.5], [12, 74, 1.5, 0.52], [13.5, 71, 1, 0.46], [14.5, 67, 2, 0.5],
    [16, 72, 2, 0.54], [18, 74, 1, 0.5], [19, 76, 1, 0.52], [20, 79, 2, 0.58], [22, 76, 1, 0.5], [23, 74, 1, 0.5],
    [24, 74, 1.5, 0.54], [25.5, 76, 1, 0.5], [26.5, 78, 1.5, 0.56], [28, 76, 1.5, 0.52], [29.5, 74, 1, 0.48], [30.5, 69, 2.2, 0.52],
  ];
  playMotif(ctx, melody, 'flute', 0.55, { pan: 0.1, breath: 0.055 });
}

/* ───────────────────────── 雪山：白毛风冰谷 ───────────────────────── */

function composeSnowAmbient(ctx: ScoreCtx): void {
  const { mix, beat } = ctx;
  const chords: number[][] = [
    [40, 47, 52, 55], // Em
    [36, 43, 48, 52], // Cmaj7
    [33, 40, 45, 48], // Am7
    [35, 42, 47, 50], // Bm7
  ];
  chords.forEach((notes, i) => {
    addPad(mix, i * 8 * beat, 8 * beat, notes, 0.46, {
      wave: 'glass',
      cutoff: 1500,
      attack: 1.3,
      release: 2.0,
      detune: 9,
      sub: 0.28,
      spread: 0.9,
      lfoRate: 0.07,
      lfoDepth: 0.3,
    });
  });
  addDrone(mix, midiToFreq(40), 0.16, { detune: 6, lfoRate: 0.05, lfoDepth: 0.3 });
  addNoiseBed(mix, 'wind', 0.08, 31);
  addNoiseBed(mix, 'blizzard', 0.12, 32);
  const melody: MotifNote[] = [
    [0, 76, 3, 0.56], [3, 79, 1, 0.5], [4, 78, 2, 0.54], [6, 76, 2, 0.5],
    [8, 72, 2, 0.52], [10, 76, 1, 0.5], [11, 79, 2, 0.56], [13, 76, 1, 0.48], [14, 74, 2, 0.52],
    [16, 76, 1.5, 0.54], [17.5, 79, 1, 0.52], [18.5, 81, 1.5, 0.56], [20, 79, 2, 0.52], [22, 76, 1, 0.48], [23, 74, 1, 0.48],
    [24, 78, 2, 0.54], [26, 76, 1, 0.5], [27, 74, 1, 0.48], [28, 71, 2, 0.52], [30, 74, 2, 0.52],
  ];
  for (const [b, midi, d, v] of melody) {
    addBell(mix, b * beat, midiToFreq(midi), d * beat, v ?? 0.54, { ratio: 2.0, index: 1.9, decay: 1.35, pan: 0.15 });
  }
}

/* ───────────────────────── 火山口：熔岩火口湖 ───────────────────────── */

function composeVolcanoAmbient(ctx: ScoreCtx): void {
  const { mix, beat } = ctx;
  const chords: number[][] = [
    [38, 45, 50, 53], // Dm
    [34, 41, 46, 50], // Bb
    [43, 50, 55, 58], // Gm
    [33, 40, 45, 49], // A
  ];
  chords.forEach((notes, i) => {
    addPad(mix, i * 8 * beat, 8 * beat, notes, 0.52, {
      wave: 'saw',
      cutoff: 720,
      attack: 1.2,
      release: 2.0,
      detune: 10,
      sub: 0.4,
      spread: 0.8,
      lfoRate: 0.07,
      lfoDepth: 0.28,
    });
    addBass(mix, i * 8 * beat, midiToFreq(notes[0]), 7.4 * beat, 0.34, {
      wave: 'tri',
      cutoff: 380,
      attack: 0.3,
      release: 0.6,
    });
  });
  addDrone(mix, midiToFreq(26), 0.1, { detune: 7, lfoRate: 0.04, lfoDepth: 0.3 });
  addNoiseBed(mix, 'lava', 0.2, 41);
  // 远太鼓
  for (let bar = 0; bar < 8; bar += 2) {
    addTaiko(mix, bar * 4 * beat, 0.5, { pitch: 56, decay: 0.5 });
    addTaiko(mix, (bar * 4 + 2.5) * beat, 0.3, { pitch: 52, decay: 0.42 });
  }
  const melody: MotifNote[] = [
    [0, 62, 3, 0.62], [3, 65, 1, 0.54], [4, 67, 2, 0.58], [6, 65, 1.6, 0.54],
    [8, 70, 3, 0.64], [11, 67, 1, 0.54], [12, 65, 2, 0.56], [14, 62, 2.2, 0.58],
    [16, 67, 2, 0.58], [18, 70, 1, 0.56], [19, 72, 1, 0.58], [20, 70, 2, 0.6], [22, 67, 2.2, 0.56],
    [24, 69, 2, 0.6], [26, 70, 1, 0.56], [27, 69, 1, 0.54], [28, 67, 1.5, 0.54], [29.5, 65, 1, 0.52], [30.5, 62, 2.2, 0.56],
  ];
  playMotif(ctx, melody, 'horn', 0.6, { pan: 0.06, cutoff: 1150 });
}

/* ───────────────────────── 城市：斜街环岛旧城 ───────────────────────── */

function composeCityAmbient(ctx: ScoreCtx): void {
  const { mix, beat } = ctx;
  const chords: number[][] = [
    [48, 55, 58, 63], // Cm7
    [41, 48, 51, 56], // Fm7
    [44, 51, 55, 60], // Abmaj7
    [43, 50, 53, 59], // G7
  ];
  const bassWalk: number[][] = [
    [36, 39, 43, 45, 36, 38, 39, 43],
    [41, 44, 48, 50, 41, 39, 36, 44],
    [44, 48, 51, 55, 44, 43, 39, 36],
    [43, 47, 50, 53, 43, 45, 47, 50],
  ];
  chords.forEach((notes, ci) => {
    // 薄弦乐铺底
    addPad(mix, ci * 8 * beat, 8 * beat, notes, 0.32, {
      wave: 'tri',
      cutoff: 780,
      attack: 0.9,
      release: 1.6,
      detune: 6,
      sub: 0.2,
      spread: 0.7,
      lfoRate: 0.09,
      lfoDepth: 0.2,
    });
    // 电钢琴和弦切分
    for (const [off, dur, v] of [
      [0, 1.6, 0.4],
      [2.5, 1.2, 0.34],
      [5.5, 1.4, 0.36],
    ] as const) {
      for (const midi of notes) {
        addLead(mix, (ci * 8 + off) * beat, midiToFreq(midi), dur * beat, v, {
          timbre: 'epiano',
          pan: -0.18,
          cutoff: 3000,
          modIndex: 1.3,
        });
      }
    }
    // 行走低音（四分音符）
    for (let k = 0; k < 8; k += 1) {
      addBass(mix, (ci * 8 + k) * beat, midiToFreq(bassWalk[ci][k]), 0.82 * beat, 0.6, {
        wave: 'tri',
        cutoff: 520,
        attack: 0.02,
        release: 0.12,
      });
    }
  });
  // 刷子军鼓与轻沙锤
  for (let bar = 0; bar < 8; bar += 1) {
    const b0 = bar * 4 * beat;
    addSnare(mix, (b0 + 1) * beat, 0.17, { decay: 0.17, tone: 0, snap: 0.1 });
    addSnare(mix, (b0 + 3) * beat, 0.19, { decay: 0.18, tone: 0, snap: 0.12 });
    for (let k = 0; k < 8; k += 1) {
      addShaker(mix, (b0 + k * 0.5) * beat, k % 2 === 1 ? 0.12 : 0.07, { decay: 0.05, pan: 0.3 });
    }
  }
  addNoiseBed(mix, 'city', 0.1, 51);
  const melody: MotifNote[] = [
    [0, 67, 1.5, 0.58], [1.5, 70, 0.5, 0.5], [2, 72, 1.5, 0.56], [3.5, 70, 0.5, 0.48], [4, 67, 1, 0.52], [5, 63, 1, 0.5], [6, 62, 2, 0.54],
    [8, 65, 1.5, 0.54], [9.5, 67, 0.5, 0.48], [10, 72, 1.5, 0.56], [11.5, 70, 0.5, 0.48], [12, 68, 1, 0.52], [13, 65, 1, 0.5], [14, 63, 2, 0.52],
    [16, 67, 1, 0.54], [17, 70, 1, 0.52], [18, 72, 1.5, 0.58], [19.5, 75, 0.5, 0.52], [20, 72, 1, 0.52], [21, 70, 1, 0.5], [22, 67, 2, 0.54],
    [24, 71, 1.5, 0.56], [25.5, 70, 0.5, 0.48], [26, 67, 1, 0.52], [27, 65, 1, 0.5], [28, 62, 1, 0.5], [29, 60, 1, 0.48], [30, 59, 2, 0.52],
  ];
  playMotif(ctx, melody, 'epiano', 0.56, { pan: 0.14, cutoff: 3400, modIndex: 1.5 });
}

/* ───────────────────────── 霓虹城市：霓虹星环夜 ───────────────────────── */

const NEON_ARP_POOLS: number[][] = [
  [57, 60, 64, 69, 64, 60], // Am
  [53, 57, 60, 65, 60, 57], // F
  [60, 64, 67, 72, 67, 64], // C
  [55, 59, 62, 67, 71, 67], // G
];
const NEON_ARP_INDEX = [0, 1, 2, 3, 4, 3, 2, 1, 0, 1, 2, 3, 4, 5, 4, 3];

function composeNeonAmbient(ctx: ScoreCtx): void {
  const { mix, beat } = ctx;
  const chords: number[][] = [
    [33, 45, 48, 52], // Am
    [29, 41, 45, 48], // F
    [36, 48, 52, 55], // C
    [31, 43, 47, 50], // G
  ];
  chords.forEach((notes, ci) => {
    addPad(mix, ci * 8 * beat, 8 * beat, notes, 0.48, {
      wave: 'saw',
      cutoff: 980,
      attack: 1.1,
      release: 1.8,
      detune: 11,
      sub: 0.35,
      spread: 0.9,
      lfoRate: 0.1,
      lfoDepth: 0.3,
    });
    // 长正弦低音
    addBass(mix, ci * 8 * beat, midiToFreq(notes[0]), 7.4 * beat, 0.52, {
      wave: 'sine',
      cutoff: 320,
      attack: 0.06,
      release: 0.4,
    });
    // 十六分延迟琶音
    for (let k = 0; k < 32; k += 1) {
      const pool = NEON_ARP_POOLS[ci];
      const midi = pool[NEON_ARP_INDEX[k % 16] % pool.length];
      addPluck(mix, (ci * 8 + k * 0.25) * beat, midiToFreq(midi), 0.3 * beat, k % 4 === 0 ? 0.32 : 0.24, {
        wave: 'saw',
        bright: 2400,
        decay: 0.16,
        pan: k % 2 === 0 ? -0.35 : 0.35,
      });
    }
  });
  addNoiseBed(mix, 'rain', 0.11, 61);
  const melody: MotifNote[] = [
    [0, 76, 2, 0.56], [2, 79, 1, 0.5], [3, 81, 1, 0.54], [4, 79, 1.5, 0.52], [5.5, 76, 1, 0.48], [6.5, 72, 1.8, 0.52],
    [8, 72, 2, 0.52], [10, 76, 1, 0.5], [11, 77, 1, 0.52], [12, 76, 1.5, 0.52], [13.5, 74, 1, 0.48], [14.5, 72, 2, 0.5],
    [16, 76, 1.5, 0.54], [17.5, 79, 1, 0.52], [18.5, 84, 1.5, 0.58], [20, 81, 1, 0.52], [21, 79, 1, 0.5], [22, 76, 2, 0.52],
    [24, 74, 1.5, 0.52], [25.5, 76, 1, 0.5], [26.5, 79, 1.5, 0.54], [28, 76, 1, 0.5], [29, 74, 1, 0.48], [30, 71, 2, 0.5],
  ];
  playMotif(ctx, melody, 'saw', 0.52, { pan: -0.06, cutoff: 1700, attack: 0.03, release: 0.2 });
}

/* ───────────────────────── 未来城：星环方舟 ───────────────────────── */

const FUTURE_ARP_POOLS: number[][] = [
  [62, 66, 68, 69, 73, 74, 78, 74, 73, 69, 68, 66], // Dmaj7(#11)
  [59, 62, 66, 69, 71, 74, 78, 74, 71, 69, 66, 62], // Bm7
  [55, 59, 62, 66, 71, 74, 78, 74, 71, 66, 62, 59], // Gmaj7
  [57, 61, 64, 69, 73, 76, 81, 76, 73, 69, 64, 61], // A6
];

function composeFutureAmbient(ctx: ScoreCtx): void {
  const { mix, beat } = ctx;
  const chords: number[][] = [
    [38, 45, 50, 54, 61], // Dmaj7(#11)
    [35, 42, 47, 50, 57], // Bm7
    [31, 38, 43, 47, 54], // Gmaj7
    [33, 40, 45, 49, 54], // A6
  ];
  chords.forEach((notes, ci) => {
    addPad(mix, ci * 8 * beat, 8 * beat, notes, 0.46, {
      wave: 'glass',
      cutoff: 1900,
      attack: 1.0,
      release: 1.8,
      detune: 6,
      sub: 0.25,
      spread: 0.9,
      lfoRate: 0.09,
      lfoDepth: 0.22,
    });
    for (let k = 0; k < 32; k += 1) {
      const pool = FUTURE_ARP_POOLS[ci];
      const midi = pool[(k * 3 + Math.floor(k / 8)) % pool.length];
      addPluck(mix, (ci * 8 + k * 0.25) * beat, midiToFreq(midi), 0.3 * beat, k % 4 === 0 ? 0.3 : 0.22, {
        wave: 'harp',
        bright: 3200,
        decay: 0.2,
        pan: k % 2 === 0 ? -0.4 : 0.4,
      });
    }
  });
  addDrone(mix, midiToFreq(38), 0.12, { detune: 4, lfoRate: 0.06, lfoDepth: 0.25 });
  addNoiseBed(mix, 'shimmer', 0.1, 71);
  const melody: MotifNote[] = [
    [0, 74, 2, 0.56], [2, 78, 1, 0.52], [3, 80, 1, 0.54], [4, 81, 2, 0.58], [6, 78, 2, 0.52],
    [8, 78, 1.5, 0.54], [9.5, 76, 0.5, 0.48], [10, 74, 1, 0.5], [11, 71, 1, 0.5], [12, 74, 2, 0.54], [14, 78, 2, 0.54],
    [16, 78, 2, 0.54], [18, 83, 1, 0.56], [19, 81, 1, 0.52], [20, 78, 2, 0.54], [22, 74, 2, 0.5],
    [24, 76, 2, 0.54], [26, 81, 1, 0.54], [27, 83, 1, 0.56], [28, 85, 1.5, 0.58], [29.5, 81, 1, 0.5], [30.5, 76, 2, 0.52],
  ];
  for (const [b, midi, d, v] of melody) {
    addBell(mix, b * beat, midiToFreq(midi), d * beat, v ?? 0.54, { ratio: 2.0, index: 1.7, decay: 1.3, pan: 0.12 });
  }
}

/* ───────────────────────── 总装配：按地图渲染 ───────────────────────── */

interface TrackPlan {
  compose: (ctx: ScoreCtx) => void;
  reverb: { wet: number; decay: number; size: number };
  delay: { timeBeats: number; feedback: number; wet: number; damp: number };
  targetPeak: number;
  /** 软饱和驱动量（0 = 线性） */
  drive: number;
}

const TRACK_PLANS: Readonly<Record<BiomeId, TrackPlan>> = {
  desert: {
    compose: composeDesertAmbient,
    reverb: { wet: 0.34, decay: 2.8, size: 1.15 },
    delay: { timeBeats: 0.75, feedback: 0.3, wet: 0.22, damp: 0.4 },
    targetPeak: 0.78,
    drive: 0,
  },
  plains: {
    compose: composePlainsAmbient,
    reverb: { wet: 0.32, decay: 2.6, size: 1.1 },
    delay: { timeBeats: 0.75, feedback: 0.32, wet: 0.22, damp: 0.4 },
    targetPeak: 0.78,
    drive: 0,
  },
  snow: {
    compose: composeSnowAmbient,
    reverb: { wet: 0.42, decay: 3.4, size: 1.25 },
    delay: { timeBeats: 0.75, feedback: 0.34, wet: 0.26, damp: 0.45 },
    targetPeak: 0.78,
    drive: 0,
  },
  volcano: {
    compose: composeVolcanoAmbient,
    reverb: { wet: 0.36, decay: 3.0, size: 1.2 },
    delay: { timeBeats: 0.75, feedback: 0.28, wet: 0.18, damp: 0.45 },
    targetPeak: 0.78,
    drive: 0,
  },
  city: {
    compose: composeCityAmbient,
    reverb: { wet: 0.28, decay: 2.4, size: 1.05 },
    delay: { timeBeats: 0.75, feedback: 0.28, wet: 0.2, damp: 0.45 },
    targetPeak: 0.78,
    drive: 0,
  },
  neon: {
    compose: composeNeonAmbient,
    reverb: { wet: 0.34, decay: 2.8, size: 1.15 },
    delay: { timeBeats: 0.75, feedback: 0.36, wet: 0.24, damp: 0.4 },
    targetPeak: 0.78,
    drive: 0,
  },
  future: {
    compose: composeFutureAmbient,
    reverb: { wet: 0.38, decay: 3.0, size: 1.2 },
    delay: { timeBeats: 0.75, feedback: 0.32, wet: 0.24, damp: 0.4 },
    targetPeak: 0.78,
    drive: 0,
  },
};

/** 渲染某张地图的环境音乐（返回可直接循环播放的无缝立体声音频） */
export function renderMapMusic(
  biome: BiomeId,
  sampleRate: number = MAP_MUSIC_SAMPLE_RATE,
): RenderedMapMusic {
  const style = getMapMusicStyle(biome);
  const bpm = style.ambientBpm;
  const bars = style.bars;
  const loopSamples = loopSamplesFor(bpm, bars, sampleRate);
  const loopDur = loopSamples / sampleRate;
  const beat = 60 / bpm;
  const mix = new StereoMix(loopSamples, sampleRate);
  const ctx: ScoreCtx = { mix, sr: sampleRate, bpm, bars, beat, bar: beat * 4, loopDur };
  const plan = TRACK_PLANS[biome];
  plan.compose(ctx);
  applyPingPongDelay(mix, plan.delay.timeBeats * beat, plan.delay.feedback, plan.delay.wet, plan.delay.damp);
  applyReverb(mix, plan.reverb.wet, plan.reverb.decay, plan.reverb.size);
  const out = finalizeLoop(mix, plan.targetPeak, plan.drive);
  return {
    left: out.left,
    right: out.right,
    sampleRate,
    duration: out.duration,
    bpm,
    bars,
    biome,
  };
}

/* ───────────────────────── 质检分析与 WAV 编码 ───────────────────────── */

export interface MapMusicStats {
  peak: number;
  rms: number;
  stereoCorrelation: number;
  /** 循环接缝跳变比：|x[0]-x[n-1]| 与全曲相邻采样平均绝对差之比（越小越连续） */
  seamJumpRatio: number;
  /** 相邻采样平均绝对差（高频/瞬态密度） */
  meanAbsDiff: number;
  /** 低频（<250Hz）能量占比 */
  lowBandRatio: number;
  /** 高频（>2.5kHz）能量占比 */
  highBandRatio: number;
  /** 平均幅度谱质心（Hz） */
  spectralCentroid: number;
  /** 0.5 秒窗口 RMS 的变异系数（越高节奏起伏越强） */
  energyVariation: number;
}

function fftInPlace(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  let j = 0;
  for (let i = 1; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k += 1) {
        const ur = re[i + k];
        const ui = im[i + k];
        const vr = re[i + k + half] * cr - im[i + k + half] * ci;
        const vi = re[i + k + half] * ci + im[i + k + half] * cr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + half] = ur - vr;
        im[i + k + half] = ui - vi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

function spectralStats(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
): { centroid: number; lowRatio: number; highRatio: number } {
  const N = 4096;
  const n = left.length;
  const windows = 12;
  const mag = new Float32Array(N / 2 + 1);
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  for (let w = 0; w < windows; w += 1) {
    const start = Math.floor(((n - N) * w) / Math.max(1, windows - 1));
    for (let i = 0; i < N; i += 1) {
      const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
      const mono = ((left[start + i] ?? 0) + (right[start + i] ?? 0)) * 0.5;
      re[i] = mono * win;
      im[i] = 0;
    }
    fftInPlace(re, im);
    for (let k = 0; k <= N / 2; k += 1) {
      mag[k] += Math.hypot(re[k], im[k]);
    }
  }
  let sumPower = 0;
  let sumWeighted = 0;
  let totalEnergy = 0;
  let lowEnergy = 0;
  let highEnergy = 0;
  for (let k = 1; k <= N / 2; k += 1) {
    const f = (k * sampleRate) / N;
    const m = mag[k] / windows;
    const power = m * m;
    sumPower += power;
    sumWeighted += power * f;
    totalEnergy += power;
    if (f < 250) lowEnergy += power;
    if (f > 2500) highEnergy += power;
  }
  return {
    centroid: sumPower > 0 ? sumWeighted / sumPower : 0,
    lowRatio: totalEnergy > 0 ? lowEnergy / totalEnergy : 0,
    highRatio: totalEnergy > 0 ? highEnergy / totalEnergy : 0,
  };
}

export function analyzeMapMusic(
  audio: Pick<RenderedMapMusic, 'left' | 'right' | 'sampleRate'>,
): MapMusicStats {
  const { left, right, sampleRate } = audio;
  const n = left.length;
  let peak = 0;
  let sumSq = 0;
  let ll = 0;
  let rr = 0;
  let lr = 0;
  let diffSum = 0;
  let prevL = left[n - 1] ?? 0;
  let prevR = right[n - 1] ?? 0;
  for (let i = 0; i < n; i += 1) {
    const l = left[i];
    const r = right[i];
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
    sumSq += (l * l + r * r) * 0.5;
    ll += l * l;
    rr += r * r;
    lr += l * r;
    diffSum += (Math.abs(l - prevL) + Math.abs(r - prevR)) * 0.5;
    prevL = l;
    prevR = r;
  }
  // 0.5s 窗口 RMS 变异系数（节奏/动态起伏）
  const winLen = Math.max(1, Math.round(sampleRate * 0.5));
  const winRms: number[] = [];
  for (let start = 0; start + winLen <= n; start += winLen) {
    let s = 0;
    for (let i = start; i < start + winLen; i += 1) {
      s += (left[i] * left[i] + right[i] * right[i]) * 0.5;
    }
    winRms.push(Math.sqrt(s / winLen));
  }
  const meanWin = winRms.reduce((a, b) => a + b, 0) / Math.max(1, winRms.length);
  const varWin = winRms.reduce((a, b) => a + (b - meanWin) * (b - meanWin), 0) / Math.max(1, winRms.length);
  const energyVariation = meanWin > 0 ? Math.sqrt(varWin) / meanWin : 0;

  const seamJump =
    n > 0 ? (Math.abs((left[0] ?? 0) - (left[n - 1] ?? 0)) + Math.abs((right[0] ?? 0) - (right[n - 1] ?? 0))) * 0.5 : 0;
  const meanAbsDiff = n > 0 ? diffSum / n : 0;
  const spec = spectralStats(left, right, sampleRate);
  return {
    peak: Number(peak.toFixed(4)),
    rms: Number(Math.sqrt(sumSq / Math.max(1, n)).toFixed(4)),
    stereoCorrelation: Number((ll > 0 && rr > 0 ? lr / Math.sqrt(ll * rr) : 1).toFixed(4)),
    seamJumpRatio: Number((meanAbsDiff > 1e-9 ? seamJump / meanAbsDiff : 0).toFixed(4)),
    meanAbsDiff: Number(meanAbsDiff.toFixed(6)),
    lowBandRatio: Number(spec.lowRatio.toFixed(4)),
    highBandRatio: Number(spec.highRatio.toFixed(4)),
    spectralCentroid: Number(spec.centroid.toFixed(1)),
    energyVariation: Number(energyVariation.toFixed(4)),
  };
}

/** 编码 16-bit PCM 立体声 WAV */
export function encodeMapMusicWav16(audio: Pick<RenderedMapMusic, 'left' | 'right' | 'sampleRate'>): Uint8Array {
  const { left, right, sampleRate } = audio;
  const n = left.length;
  const dataBytes = n * 4;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const ws = (off: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(off + i, s.charCodeAt(i));
  };
  ws(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  ws(8, 'WAVE');
  ws(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  ws(36, 'data');
  view.setUint32(40, dataBytes, true);
  let off = 44;
  for (let i = 0; i < n; i += 1) {
    view.setInt16(off, Math.round(clampNum(left[i], -1, 1) * 32767), true);
    view.setInt16(off + 2, Math.round(clampNum(right[i], -1, 1) * 32767), true);
    off += 4;
  }
  return new Uint8Array(buffer);
}
