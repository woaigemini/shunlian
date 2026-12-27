/**
 * 星阶机制音效合成内核（纯 TypeScript 程序化声学模型，无 DOM 依赖）
 *
 * 延续现有「精密沙盘 (Precision Sandbox)」声学语言：干净、有材质层次、不糊成噪音。
 * 星的声音用玻璃钟声 + D 大调琶音 + 轻质星尘噪声，表达“可拾取、可成长、可控资源”的玩法语义。
 *
 * 音高与基地火控确认音同源：D 大调（D4/A4/D5/F#5/A5/D6/F#6/A6/D7），
 * 其中 D6=1174.66Hz、A6=1760Hz、D7=2349.32Hz 与既有 1175/1760/2349Hz
 * 战术确认三连音属于同一音高族，升星会自然联想到“确认 / 升级”。
 *
 * 素材分工：
 * - star-spawn（1.6s）：四角星位刷新提示，低音量、长衰减；
 * - star-pickup-1/2/3（0.8 / 0.98 / 1.16s）：琶音逐级扩展，星阶越高音域越宽；
 * - star-overflow（0.95s）：满 3 星后的高频星尘 + D7 闪光；
 * - star-overdrive（1.35s）：低频下潜 + 上升和弦，表现限时超载爆发；
 * - star-drop（0.95s）：下行小调钟声 + 玻璃碎裂 + 低频闷响，表现死亡掉落全部星。
 *
 * 同一套离线渲染函数同时用于 Node 烘焙 WAV 与浏览器实时播放（starAudioPlayer.ts）。
 * 全部随机量来自固定种子 PRNG，逐采样可复现。
 */

export const STAR_AUDIO_SAMPLE_RATE = 44100;
export const STAR_SPAWN_DURATION = 1.6;
export const STAR_PICKUP_DURATIONS = Object.freeze({ 1: 0.8, 2: 0.98, 3: 1.16 });
export const STAR_OVERFLOW_DURATION = 0.95;
export const STAR_OVERDRIVE_DURATION = 1.35;
export const STAR_DROP_DURATION = 0.95;

/** D 大调音高表（高音与基地火控确认音高族一致） */
export const STAR_AUDIO_NOTES_HZ = Object.freeze({
  D3: 146.83,
  A3: 220,
  D4: 293.66,
  F4: 349.23,
  A4: 440,
  D5: 587.33,
  Fs5: 739.99,
  A5: 880,
  D6: 1174.66,
  Fs6: 1479.98,
  A6: 1760,
  D7: 2349.32,
});

export interface RenderedStarAudio {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
}

export type StarAudioClipKind =
  | 'star-spawn'
  | 'star-pickup-1'
  | 'star-pickup-2'
  | 'star-pickup-3'
  | 'star-overflow'
  | 'star-overdrive'
  | 'star-drop';

export interface StarAudioClipInfo {
  readonly kind: StarAudioClipKind;
  readonly label: string;
  readonly file: string;
  readonly loop: boolean;
  readonly drivenBy: string;
  readonly note: string;
}

export const STAR_AUDIO_CLIP_ORDER: readonly StarAudioClipKind[] = [
  'star-spawn',
  'star-pickup-1',
  'star-pickup-2',
  'star-pickup-3',
  'star-overflow',
  'star-overdrive',
  'star-drop',
];

export const STAR_AUDIO_CLIP_INFO: Readonly<Record<StarAudioClipKind, StarAudioClipInfo>> = Object.freeze({
  'star-spawn': {
    kind: 'star-spawn',
    label: '星刷新 · 远处风铃',
    file: 'star-spawn.wav',
    loop: false,
    drivenBy: 'starSpawn 事件（地图四角星位成对刷新）',
    note: 'D4 / A4 轻质钟声 + 高频星尘铺底，音量随距离衰减',
  },
  'star-pickup-1': {
    kind: 'star-pickup-1',
    label: '拾取星 · 1 星',
    file: 'star-pickup-1.wav',
    loop: false,
    drivenBy: 'starPickup 事件（level = 1）',
    note: 'D5 → A5 → D6 三音上行，短促清亮，像一次确认信号',
  },
  'star-pickup-2': {
    kind: 'star-pickup-2',
    label: '拾取星 · 2 星',
    file: 'star-pickup-2.wav',
    loop: false,
    drivenBy: 'starPickup 事件（level = 2）',
    note: 'D5 → F#5 → A5 → D6 四音琶音，加入高频星尘与更宽立体声',
  },
  'star-pickup-3': {
    kind: 'star-pickup-3',
    label: '拾取星 · 3 星',
    file: 'star-pickup-3.wav',
    loop: false,
    drivenBy: 'starPickup 事件（level = 3）',
    note: 'D5–A5–D6–F#6–A6–D7 全琶音 + D 大调和弦尾音，最高亮 / 最长',
  },
  'star-overflow': {
    kind: 'star-overflow',
    label: '拾取星 · 满星溢出',
    file: 'star-overflow.wav',
    loop: false,
    drivenBy: 'starPickup 事件（overflow = true）',
    note: '高频星尘逆扫 + D7 闪光，提示“已满 3 星，溢出转超载”',
  },
  'star-overdrive': {
    kind: 'star-overdrive',
    label: '星辉超载',
    file: 'star-overdrive.wav',
    loop: false,
    drivenBy: 'starOverdrive 事件（30s 临时超载开始 / 刷新）',
    note: '低频下潜 + 上行 D 大调和弦 + 星尘噪声，短促而有推力',
  },
  'star-drop': {
    kind: 'star-drop',
    label: '死亡掉落 · 星消散',
    file: 'star-drop.wav',
    loop: false,
    drivenBy: 'starDrop 事件（坦克被击毁，全部星阶掉落消失）',
    note: 'D5→A4→F4→D4 下行钟声 + 玻璃碎裂 + 低频闷响，干净但不喜庆',
  },
});

export const STAR_AUDIO_BRIEF = Object.freeze({
  style: '精密沙盘 · 星辉：玻璃钟声 + D 大调琶音 + 轻质星尘噪声',
  noteSet: 'D 大调（D4/A4/D5/F#5/A5/D6/F#6/A6/D7），高音复用基地火控确认 1175/1760/2349Hz 音高族',
  pickupDurations: STAR_PICKUP_DURATIONS,
  spawnDuration: STAR_SPAWN_DURATION,
  overflowDuration: STAR_OVERFLOW_DURATION,
  overdriveDuration: STAR_OVERDRIVE_DURATION,
  dropDuration: STAR_DROP_DURATION,
});

/* ───────────────────────── 基础 DSP ───────────────────────── */

const TAU = Math.PI * 2;

function clamp(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function panGains(pan: number): [number, number] {
  const angle = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4;
  return [Math.cos(angle), Math.sin(angle)];
}

class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  private readonly sr: number;

  constructor(sr: number, type: 'lowpass' | 'highpass' | 'bandpass', freq: number, q: number) {
    this.sr = sr;
    this.set(type, freq, q);
  }

  set(type: 'lowpass' | 'highpass' | 'bandpass', freq: number, q: number): void {
    const f = clamp(freq, 20, this.sr * 0.44);
    const w0 = (2 * Math.PI * f) / this.sr;
    const cos = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * Math.max(0.05, q));
    const a0 = 1 + alpha;
    if (type === 'lowpass') {
      this.b0 = (1 - cos) / 2 / a0;
      this.b1 = (1 - cos) / a0;
      this.b2 = this.b0;
    } else if (type === 'highpass') {
      this.b0 = (1 + cos) / 2 / a0;
      this.b1 = -(1 + cos) / a0;
      this.b2 = this.b0;
    } else {
      this.b0 = alpha / a0;
      this.b1 = 0;
      this.b2 = -alpha / a0;
    }
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  process(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

const BELL_PARTIALS: ReadonlyArray<{ ratio: number; amp: number; tau: number }> = [
  { ratio: 1, amp: 1, tau: 0.42 },
  { ratio: 2.01, amp: 0.55, tau: 0.28 },
  { ratio: 3.0, amp: 0.3, tau: 0.18 },
  { ratio: 4.16, amp: 0.18, tau: 0.12 },
  { ratio: 5.43, amp: 0.1, tau: 0.08 },
];

function addBell(
  left: Float32Array,
  right: Float32Array,
  sr: number,
  startSec: number,
  duration: number,
  freq: number,
  amp: number,
  pan: number,
  decayScale = 1,
  detuneCents = 0.7,
): void {
  const detune = detuneCents / 1200;
  const [gl, gr] = panGains(pan);
  const i0 = Math.max(0, Math.floor(startSec * sr));
  const count = Math.max(1, Math.ceil(duration * sr));
  for (let k = 0; k < count; k += 1) {
    const t = k / sr;
    const idx = i0 + k;
    if (idx >= left.length) break;
    const attack = Math.min(1, t / 0.004);
    const release = Math.min(1, Math.max(0, (duration - t) / 0.06));
    let sampleL = 0;
    let sampleR = 0;
    for (const partial of BELL_PARTIALS) {
      const env = Math.exp(-t / (partial.tau * decayScale));
      sampleL += Math.sin(TAU * freq * partial.ratio * (1 - detune) * t) * partial.amp * env;
      sampleR += Math.sin(TAU * freq * partial.ratio * (1 + detune) * t + 0.04) * partial.amp * env;
    }
    const gain = amp * attack * release;
    left[idx] += sampleL * gain * gl;
    right[idx] += sampleR * gain * gr;
  }
}

function addToneSweep(
  left: Float32Array,
  right: Float32Array,
  sr: number,
  startSec: number,
  duration: number,
  f0: number,
  f1: number,
  amp: number,
  pan: number,
  harmonic2 = 0,
  harmonic3 = 0,
  decayTau = 0,
): void {
  const [gl, gr] = panGains(pan);
  const i0 = Math.max(0, Math.floor(startSec * sr));
  const count = Math.max(1, Math.ceil(duration * sr));
  let phase = 0;
  for (let k = 0; k < count; k += 1) {
    const t = k / sr;
    const idx = i0 + k;
    if (idx >= left.length) break;
    const p = clamp(t / Math.max(1e-4, duration), 0, 1);
    phase += lerp(f0, f1, p) / sr;
    const env =
      Math.min(1, t / 0.008) *
      Math.min(1, Math.max(0, (duration - t) / 0.05)) *
      (decayTau > 0 ? Math.exp(-t / decayTau) : 1);
    const w = TAU * phase;
    const sample = (Math.sin(w) + harmonic2 * Math.sin(2 * w) + harmonic3 * Math.sin(3 * w)) * amp * env;
    left[idx] += sample * gl;
    right[idx] += sample * gr;
  }
}

function addNoiseBand(
  left: Float32Array,
  right: Float32Array,
  sr: number,
  startSec: number,
  duration: number,
  amp: number,
  pan: number,
  f0: number,
  f1: number,
  q: number,
  seed: number,
): void {
  const [gl, gr] = panGains(pan);
  const rngL = mulberry32(seed);
  const rngR = mulberry32(seed + 1);
  const filterL = new Biquad(sr, 'bandpass', f0, q);
  const filterR = new Biquad(sr, 'bandpass', f0, q);
  const i0 = Math.max(0, Math.floor(startSec * sr));
  const count = Math.max(1, Math.ceil(duration * sr));
  for (let k = 0; k < count; k += 1) {
    const idx = i0 + k;
    if (idx >= left.length) break;
    if (k % 64 === 0) {
      const p = clamp(k / Math.max(1, count - 1), 0, 1);
      const freq = lerp(f0, f1, p);
      filterL.set('bandpass', freq, q);
      filterR.set('bandpass', freq, q);
    }
    const p = clamp(k / Math.max(1, count - 1), 0, 1);
    const env = Math.pow(Math.sin(Math.PI * p), 1.35);
    left[idx] += filterL.process(rngL() * 2 - 1) * env * amp * gl;
    right[idx] += filterR.process(rngR() * 2 - 1) * env * amp * gr;
  }
}

function makeStereo(duration: number, sr: number): RenderedStarAudio {
  const n = Math.max(1, Math.round(duration * sr));
  return { left: new Float32Array(n), right: new Float32Array(n), sampleRate: sr, duration: n / sr };
}

function normalizeStarAudio(audio: RenderedStarAudio, targetPeak: number): RenderedStarAudio {
  const { left, right, sampleRate } = audio;
  const n = left.length;
  const fadeIn = Math.max(1, Math.round(0.002 * sampleRate));
  const fadeOut = Math.max(1, Math.round(0.08 * sampleRate));
  let peak = 0;
  for (let i = 0; i < n; i += 1) {
    let gain = 1;
    if (i < fadeIn) gain = i / fadeIn;
    else if (i >= n - fadeOut) gain = Math.max(0, (n - 1 - i) / fadeOut);
    left[i] *= gain;
    right[i] *= gain;
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  if (peak > 1e-7) {
    const k = targetPeak / peak;
    for (let i = 0; i < n; i += 1) {
      left[i] *= k;
      right[i] *= k;
    }
  }
  audio.duration = n / sampleRate;
  return audio;
}

/* ───────────────────────── 音高 / 时长参数 ───────────────────────── */

export function starPickupDuration(level: number): number {
  const lv = (Number.isFinite(level) ? Math.round(clamp(level, 1, 3)) : 1) as 1 | 2 | 3;
  return STAR_PICKUP_DURATIONS[lv];
}

export function starPickupNotes(level: number): readonly number[] {
  const lv = Number.isFinite(level) ? Math.round(clamp(level, 1, 3)) : 1;
  const N = STAR_AUDIO_NOTES_HZ;
  if (lv <= 1) return [N.D5, N.A5, N.D6];
  if (lv === 2) return [N.D5, N.Fs5, N.A5, N.D6];
  return [N.D5, N.A5, N.D6, N.Fs6, N.A6, N.D7];
}

/* ───────────────────────── 各素材渲染 ───────────────────────── */

export function renderStarSpawnClip(sampleRate = STAR_AUDIO_SAMPLE_RATE): RenderedStarAudio {
  const sr = sampleRate;
  const audio = makeStereo(STAR_SPAWN_DURATION, sr);
  const N = STAR_AUDIO_NOTES_HZ;
  addBell(audio.left, audio.right, sr, 0, 1.45, N.D4, 0.2, -0.24, 1.25);
  addBell(audio.left, audio.right, sr, 0.12, 1.3, N.A4, 0.16, 0.24, 1.15);
  addBell(audio.left, audio.right, sr, 0.3, 1.05, N.D5, 0.09, -0.08, 1.05);
  addToneSweep(audio.left, audio.right, sr, 0, 0.9, 110, 220, 0.03, -0.15, 0.15, 0, 0.55);
  addNoiseBand(audio.left, audio.right, sr, 0.02, 0.85, 0.022, -0.1, 2800, 6200, 0.8, 7101);
  return normalizeStarAudio(audio, 0.62);
}

export function renderStarPickupClip(level = 1, sampleRate = STAR_AUDIO_SAMPLE_RATE): RenderedStarAudio {
  const lv = Number.isFinite(level) ? Math.round(clamp(level, 1, 3)) : 1;
  const duration = starPickupDuration(lv);
  const audio = makeStereo(duration, sampleRate);
  const notes = starPickupNotes(lv);
  const spacing = lv === 1 ? 0.085 : lv === 2 ? 0.075 : 0.068;
  const noteAmp = 0.24 - lv * 0.012;
  notes.forEach((freq, index) => {
    const start = index * spacing;
    const remain = Math.max(0.18, duration - start);
    addBell(
      audio.left,
      audio.right,
      sampleRate,
      start,
      remain,
      freq,
      noteAmp - index * 0.012,
      index % 2 === 0 ? -0.2 : 0.2,
      0.85 + lv * 0.18,
      0.45 + lv * 0.15,
    );
  });
  if (lv === 3) {
    const N = STAR_AUDIO_NOTES_HZ;
    addBell(audio.left, audio.right, sampleRate, 0.34, 0.78, N.D6, 0.09, 0, 1.25);
    addBell(audio.left, audio.right, sampleRate, 0.4, 0.7, N.Fs6, 0.07, 0.24, 1.2);
    addBell(audio.left, audio.right, sampleRate, 0.46, 0.62, N.A6, 0.055, -0.24, 1.15);
  }
  addNoiseBand(
    audio.left,
    audio.right,
    sampleRate,
    0.02,
    0.28 + lv * 0.1,
    0.018 + lv * 0.008,
    0.1,
    4200,
    7600,
    0.9,
    7200 + lv,
  );
  return normalizeStarAudio(audio, lv === 1 ? 0.72 : lv === 2 ? 0.78 : 0.84);
}

export function renderStarOverflowClip(sampleRate = STAR_AUDIO_SAMPLE_RATE): RenderedStarAudio {
  const audio = makeStereo(STAR_OVERFLOW_DURATION, sampleRate);
  const N = STAR_AUDIO_NOTES_HZ;
  addNoiseBand(audio.left, audio.right, sampleRate, 0, 0.4, 0.055, 0, 2200, 7600, 0.75, 7301);
  addBell(audio.left, audio.right, sampleRate, 0.06, 0.8, N.D6, 0.16, -0.2, 1.1);
  addBell(audio.left, audio.right, sampleRate, 0.14, 0.72, N.D7, 0.12, 0.2, 1.0);
  addBell(audio.left, audio.right, sampleRate, 0.26, 0.55, N.A6, 0.08, 0, 0.95);
  addToneSweep(audio.left, audio.right, sampleRate, 0, 0.55, 220, 440, 0.035, 0, 0.1, 0, 0.28);
  return normalizeStarAudio(audio, 0.76);
}

export function renderStarOverdriveClip(sampleRate = STAR_AUDIO_SAMPLE_RATE): RenderedStarAudio {
  const audio = makeStereo(STAR_OVERDRIVE_DURATION, sampleRate);
  const N = STAR_AUDIO_NOTES_HZ;
  addToneSweep(audio.left, audio.right, sampleRate, 0, 0.42, 120, 55, 0.16, -0.05, 0.45, 0.16, 0.32);
  addToneSweep(audio.left, audio.right, sampleRate, 0.05, 1.05, N.D3, N.D4, 0.1, 0, 0.22, 0.12);
  addBell(audio.left, audio.right, sampleRate, 0.12, 1.05, N.D4, 0.2, -0.22, 1.1);
  addBell(audio.left, audio.right, sampleRate, 0.2, 0.95, N.A4, 0.16, 0.22, 1.05);
  addBell(audio.left, audio.right, sampleRate, 0.29, 0.8, N.D5, 0.12, -0.1, 1.0);
  addNoiseBand(audio.left, audio.right, sampleRate, 0.04, 0.7, 0.035, 0, 500, 3600, 0.75, 7401);
  return normalizeStarAudio(audio, 0.88);
}

export function renderStarDropClip(stars = 3, sampleRate = STAR_AUDIO_SAMPLE_RATE): RenderedStarAudio {
  const count = Number.isFinite(stars) ? Math.round(clamp(stars, 1, 3)) : 3;
  const audio = makeStereo(STAR_DROP_DURATION, sampleRate);
  const N = STAR_AUDIO_NOTES_HZ;
  const notes = [N.D5, N.A4, N.F4, N.D4];
  for (let i = 0; i < notes.length; i += 1) {
    addBell(
      audio.left,
      audio.right,
      sampleRate,
      i * 0.09,
      0.62 - i * 0.06,
      notes[i],
      0.14 + count * 0.012 - i * 0.015,
      i % 2 === 0 ? -0.16 : 0.16,
      0.9,
      1.1,
    );
  }
  addToneSweep(audio.left, audio.right, sampleRate, 0, 0.32, 96, 48, 0.08, 0, 0.35, 0, 0.16);
  addNoiseBand(audio.left, audio.right, sampleRate, 0.02, 0.5, 0.035, 0.15, 5200, 1300, 0.7, 7501 + count);
  return normalizeStarAudio(audio, 0.72);
}

/* ───────────────────────── 统一入口 / 工具 ───────────────────────── */

export interface StarClipRenderOptions {
  sampleRate?: number;
  /** star-drop：掉落星数 1–3 */
  stars?: number;
}

export function renderStarClip(kind: StarAudioClipKind, options: StarClipRenderOptions = {}): RenderedStarAudio {
  const sr = options.sampleRate ?? STAR_AUDIO_SAMPLE_RATE;
  switch (kind) {
    case 'star-spawn':
      return renderStarSpawnClip(sr);
    case 'star-pickup-1':
      return renderStarPickupClip(1, sr);
    case 'star-pickup-2':
      return renderStarPickupClip(2, sr);
    case 'star-pickup-3':
      return renderStarPickupClip(3, sr);
    case 'star-overflow':
      return renderStarOverflowClip(sr);
    case 'star-overdrive':
      return renderStarOverdriveClip(sr);
    case 'star-drop':
      return renderStarDropClip(options.stars ?? 3, sr);
  }
}

export interface StarAudioStats {
  peak: number;
  rms: number;
  stereoCorrelation: number;
  lowRatio: number;
  highRatio: number;
}

export function analyzeStarAudio(audio: Pick<RenderedStarAudio, 'left' | 'right' | 'sampleRate'>): StarAudioStats {
  const { left, right, sampleRate } = audio;
  const n = Math.min(left.length, right.length);
  let peak = 0;
  let sumSq = 0;
  let sumLr = 0;
  let sumLL = 0;
  let sumRR = 0;
  let lowSq = 0;
  let highSq = 0;
  const lpL = new Biquad(sampleRate, 'lowpass', 220, 0.707);
  const lpR = new Biquad(sampleRate, 'lowpass', 220, 0.707);
  const hpL = new Biquad(sampleRate, 'highpass', 3200, 0.707);
  const hpR = new Biquad(sampleRate, 'highpass', 3200, 0.707);
  for (let i = 0; i < n; i += 1) {
    const l = left[i];
    const r = right[i];
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
    sumSq += (l * l + r * r) * 0.5;
    sumLr += l * r;
    sumLL += l * l;
    sumRR += r * r;
    const low = (lpL.process(l) + lpR.process(r)) * 0.5;
    const high = (hpL.process(l) + hpR.process(r)) * 0.5;
    lowSq += low * low;
    highSq += high * high;
  }
  const totalSq = Math.max(1e-12, sumSq);
  const denom = Math.sqrt(Math.max(1e-12, sumLL * sumRR));
  return {
    peak,
    rms: Math.sqrt(sumSq / Math.max(1, n)),
    stereoCorrelation: denom > 0 ? sumLr / denom : 1,
    lowRatio: lowSq / totalSq,
    highRatio: highSq / totalSq,
  };
}

export function encodeStarWav16(audio: Pick<RenderedStarAudio, 'left' | 'right' | 'sampleRate'>): Uint8Array {
  const { left, right, sampleRate } = audio;
  const frames = Math.min(left.length, right.length);
  const dataBytes = frames * 4;
  const out = new Uint8Array(44 + dataBytes);
  const view = new DataView(out.buffer);
  const writeAscii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < frames; i += 1) {
    const l = Math.round(clamp(left[i], -1, 1) * 32767);
    const r = Math.round(clamp(right[i], -1, 1) * 32767);
    view.setInt16(44 + i * 4, l, true);
    view.setInt16(46 + i * 4, r, true);
  }
  return out;
}