/**
 * 探测器音效合成内核（纯 TypeScript 程序化声学模型，无 DOM 依赖）
 *
 * 延续「精密沙盘 (Precision Sandbox)」声学语言：
 * - 红外：热成像扫描的镜头伺服 + 高频热感脉冲，暖橙但不刺耳；
 * - 雷达：低频换能器 + 声呐式 ping + 短促电波回波，冷青且更有金属空间感；
 * - 建模视野：全息投影上电 / 断电的上升 / 下降扫频 + 轻微玻璃颗粒；
 * - 击毁：电弧、瓷片崩裂与低频冲击，和星 / 基地音效同属干净的合成器质感。
 *
 * 全部声部为固定种子 PRNG 的确定性采样，可在 Node 直接渲染为 Float32 双声道；
 * 浏览器播放封装见 ./detectorAudioPlayer.ts。
 */

export const DETECTOR_AUDIO_SAMPLE_RATE = 44100;

export type DetectorAudioClipKind =
  | 'detector-ir-start'
  | 'detector-radar-start'
  | 'detector-ir-stop'
  | 'detector-radar-stop'
  | 'detector-ir-contact'
  | 'detector-radar-contact'
  | 'detector-ir-scan'
  | 'detector-radar-scan'
  | 'detector-lock'
  | 'detector-ready'
  | 'detector-vision-enter'
  | 'detector-vision-exit'
  | 'detector-hit'
  | 'detector-destroyed';

export const DETECTOR_AUDIO_CLIP_DURATIONS: Readonly<Record<DetectorAudioClipKind, number>> = Object.freeze({
  'detector-ir-start': 0.55,
  'detector-radar-start': 0.64,
  'detector-ir-stop': 0.3,
  'detector-radar-stop': 0.36,
  'detector-ir-contact': 0.32,
  'detector-radar-contact': 0.6,
  'detector-ir-scan': 0.12,
  'detector-radar-scan': 0.16,
  'detector-lock': 0.4,
  'detector-ready': 0.28,
  'detector-vision-enter': 0.82,
  'detector-vision-exit': 0.56,
  'detector-hit': 0.28,
  'detector-destroyed': 1.15,
});

export const DETECTOR_AUDIO_CLIP_ORDER: readonly DetectorAudioClipKind[] = [
  'detector-ir-start',
  'detector-radar-start',
  'detector-ir-stop',
  'detector-radar-stop',
  'detector-ir-contact',
  'detector-radar-contact',
  'detector-ir-scan',
  'detector-radar-scan',
  'detector-lock',
  'detector-ready',
  'detector-vision-enter',
  'detector-vision-exit',
  'detector-hit',
  'detector-destroyed',
];

export interface DetectorAudioClipInfo {
  readonly kind: DetectorAudioClipKind;
  readonly label: string;
  readonly file: string;
  readonly loop: boolean;
  readonly drivenBy: string;
  readonly note: string;
}

export const DETECTOR_AUDIO_CLIP_INFO: Readonly<Record<DetectorAudioClipKind, DetectorAudioClipInfo>> = Object.freeze({
  'detector-ir-start': {
    kind: 'detector-ir-start',
    label: '红外探测器 · 启动',
    file: 'detector-ir-start.wav',
    loop: false,
    drivenBy: '探测器 phase: ready → active（红外）',
    note: '继电器轻响 + 镜头伺服上行 + 高频热感底噪',
  },
  'detector-radar-start': {
    kind: 'detector-radar-start',
    label: '雷达探测器 · 启动',
    file: 'detector-radar-start.wav',
    loop: false,
    drivenBy: '探测器 phase: ready → active（雷达）',
    note: '低频换能器起振 + 声呐 ping + 电波底噪',
  },
  'detector-ir-stop': {
    kind: 'detector-ir-stop',
    label: '红外探测器 · 停止',
    file: 'detector-ir-stop.wav',
    loop: false,
    drivenBy: '探测器 phase: active → cooldown（红外）',
    note: '镜头伺服下行 + 断电咔哒',
  },
  'detector-radar-stop': {
    kind: 'detector-radar-stop',
    label: '雷达探测器 · 停止',
    file: 'detector-radar-stop.wav',
    loop: false,
    drivenBy: '探测器 phase: active → cooldown（雷达）',
    note: '换能器泄压 + 下行 ping',
  },
  'detector-ir-contact': {
    kind: 'detector-ir-contact',
    label: '红外 · 热源接触',
    file: 'detector-ir-contact.wav',
    loop: false,
    drivenBy: '红外 active 期间接触数增加',
    note: '短促双音热感脉冲，音高 1760 / 2349 Hz',
  },
  'detector-radar-contact': {
    kind: 'detector-radar-contact',
    label: '雷达 · 回波接触',
    file: 'detector-radar-contact.wav',
    loop: false,
    drivenBy: '雷达 active 期间接触数增加',
    note: '1320 Hz 声呐 ping + 660 Hz 延迟回波',
  },
  'detector-ir-scan': {
    kind: 'detector-ir-scan',
    label: '红外 · 扫描节拍',
    file: 'detector-ir-scan.wav',
    loop: false,
    drivenBy: '红外 active 持续扫描节拍（约 0.55s）',
    note: '极轻的高频热感 tick',
  },
  'detector-radar-scan': {
    kind: 'detector-radar-scan',
    label: '雷达 · 扫描节拍',
    file: 'detector-radar-scan.wav',
    loop: false,
    drivenBy: '雷达 active 持续扫描节拍（约 0.8s）',
    note: '低音量的声呐 tick',
  },
  'detector-lock': {
    kind: 'detector-lock',
    label: '探测器 · 蓄力锁定',
    file: 'detector-lock.wav',
    loop: false,
    drivenBy: 'TankRuntime.chargeLock: null → 锁定',
    note: '880 → 1320 Hz 双音锁定确认',
  },
  'detector-ready': {
    kind: 'detector-ready',
    label: '探测器 · 冷却结束',
    file: 'detector-ready.wav',
    loop: false,
    drivenBy: '探测器 phase: cooldown → ready',
    note: '660 Hz 轻量就绪提示',
  },
  'detector-vision-enter': {
    kind: 'detector-vision-enter',
    label: '探测视野 · 打开建模视图',
    file: 'detector-vision-enter.wav',
    loop: false,
    drivenBy: '探测视野按键由关 → 开',
    note: '全息上电扫频 + 玻璃颗粒 + 低音托底',
  },
  'detector-vision-exit': {
    kind: 'detector-vision-exit',
    label: '探测视野 · 关闭建模视图',
    file: 'detector-vision-exit.wav',
    loop: false,
    drivenBy: '探测视野按键由开 → 关',
    note: '全息断电下行扫频 + 继电器收束',
  },
  'detector-hit': {
    kind: 'detector-hit',
    label: '探测器 · 受击',
    file: 'detector-hit.wav',
    loop: false,
    drivenBy: 'hitDetector 事件',
    note: '瓷壳受击 + 电弧噼啪，短促不抢炮火',
  },
  'detector-destroyed': {
    kind: 'detector-destroyed',
    label: '探测器 · 击毁',
    file: 'detector-destroyed.wav',
    loop: false,
    drivenBy: 'detectorDestroyed 事件',
    note: '低频爆响 + 电枢放电 + 瓷片散落',
  },
});

export interface RenderedDetectorAudio {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
}

const TAU = Math.PI * 2;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function makeRng(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeStereo(duration: number, sampleRate: number): RenderedDetectorAudio {
  const n = Math.max(1, Math.round(duration * sampleRate));
  return { left: new Float32Array(n), right: new Float32Array(n), sampleRate, duration: n / sampleRate };
}

function envelope(i: number, n: number, attackSec: number, releaseSec: number, sr: number): number {
  const attack = Math.max(1, Math.round(attackSec * sr));
  const release = Math.max(1, Math.round(releaseSec * sr));
  const a = Math.min(1, i / attack);
  const r = Math.min(1, (n - 1 - i) / release);
  return a * r;
}

function addSineSweep(
  audio: RenderedDetectorAudio,
  startSec: number,
  durationSec: number,
  freq0: number,
  freq1: number,
  amp: number,
  pan = 0,
  attackSec = 0.008,
  releaseSec = 0.1,
  seed = 0,
): void {
  const { left, right, sampleRate: sr } = audio;
  const n = Math.max(1, Math.round(durationSec * sr));
  const start = Math.max(0, Math.round(startSec * sr));
  const gl = Math.cos(((pan + 1) / 2) * (Math.PI / 2));
  const gr = Math.sin(((pan + 1) / 2) * (Math.PI / 2));
  const ratio = Math.max(1e-5, freq1 / Math.max(1e-5, freq0));
  let phase = seed * TAU;
  for (let i = 0; i < n; i += 1) {
    const p = i / Math.max(1, n - 1);
    const freq = freq0 * Math.pow(ratio, p);
    phase += (TAU * freq) / sr;
    const env = envelope(i, n, attackSec, releaseSec, sr);
    const s = Math.sin(phase) * env * amp;
    const idx = start + i;
    if (idx < left.length) {
      left[idx] += s * gl;
      right[idx] += s * gr;
    }
  }
}

function addBell(
  audio: RenderedDetectorAudio,
  startSec: number,
  durationSec: number,
  freq: number,
  amp: number,
  pan = 0,
  decay = 4.5,
): void {
  const { left, right, sampleRate: sr } = audio;
  const n = Math.max(1, Math.round(durationSec * sr));
  const start = Math.max(0, Math.round(startSec * sr));
  const gl = Math.cos(((pan + 1) / 2) * (Math.PI / 2));
  const gr = Math.sin(((pan + 1) / 2) * (Math.PI / 2));
  let phase = 0;
  for (let i = 0; i < n; i += 1) {
    const t = i / sr;
    const env = Math.exp(-decay * (t / Math.max(0.01, durationSec))) * envelope(i, n, 0.004, 0.04, sr);
    phase += (TAU * freq) / sr;
    const s = (Math.sin(phase) + Math.sin(phase * 2.01) * 0.28 + Math.sin(phase * 3.02) * 0.12) * env * amp;
    const idx = start + i;
    if (idx < left.length) {
      left[idx] += s * gl;
      right[idx] += s * gr;
    }
  }
}

function addBandNoise(
  audio: RenderedDetectorAudio,
  startSec: number,
  durationSec: number,
  lowHz: number,
  highHz: number,
  amp: number,
  pan = 0,
  seed = 1,
  attackSec = 0.01,
  releaseSec = 0.08,
): void {
  const { left, right, sampleRate: sr } = audio;
  const n = Math.max(1, Math.round(durationSec * sr));
  const start = Math.max(0, Math.round(startSec * sr));
  const rng = makeRng(seed);
  const loCoef = 1 - Math.exp((-TAU * Math.max(40, lowHz)) / sr);
  const hiCoef = 1 - Math.exp((-TAU * Math.max(60, highHz)) / sr);
  const gl = Math.cos(((pan + 1) / 2) * (Math.PI / 2));
  const gr = Math.sin(((pan + 1) / 2) * (Math.PI / 2));
  let lpLow = 0;
  let lpHigh = 0;
  for (let i = 0; i < n; i += 1) {
    const white = rng() * 2 - 1;
    lpLow += (white - lpLow) * loCoef;
    lpHigh += (white - lpHigh) * hiCoef;
    const env = envelope(i, n, attackSec, releaseSec, sr);
    const s = (lpHigh - lpLow) * env * amp;
    const idx = start + i;
    if (idx < left.length) {
      left[idx] += s * gl;
      right[idx] += s * gr;
    }
  }
}

function addClick(audio: RenderedDetectorAudio, startSec: number, amp: number, pan = 0, seed = 3): void {
  addBandNoise(audio, startSec, 0.035, 1800, 8000, amp, pan, seed, 0.001, 0.025);
  addSineSweep(audio, startSec, 0.045, 2400, 900, amp * 0.35, pan, 0.001, 0.04, 0.2);
}

function normalizeDetectorAudio(audio: RenderedDetectorAudio, targetPeak: number): RenderedDetectorAudio {
  const { left, right, sampleRate } = audio;
  const n = left.length;
  const fadeIn = Math.max(1, Math.round(0.002 * sampleRate));
  const fadeOut = Math.max(1, Math.round(0.07 * sampleRate));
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
  return audio;
}

/* ───────── 各类音效渲染 ───────── */

export function renderDetectorIrStart(sampleRate = DETECTOR_AUDIO_SAMPLE_RATE): RenderedDetectorAudio {
  const audio = makeStereo(DETECTOR_AUDIO_CLIP_DURATIONS['detector-ir-start'], sampleRate);
  addClick(audio, 0, 0.12, 0, 3101);
  addSineSweep(audio, 0.015, 0.4, 320, 1800, 0.12, -0.12, 0.01, 0.2);
  addBell(audio, 0.08, 0.34, 1760, 0.035, 0.22, 6);
  addBandNoise(audio, 0.02, 0.4, 2600, 6800, 0.04, 0.08, 3102);
  return normalizeDetectorAudio(audio, 0.68);
}

export function renderDetectorRadarStart(sampleRate = DETECTOR_AUDIO_SAMPLE_RATE): RenderedDetectorAudio {
  const audio = makeStereo(DETECTOR_AUDIO_CLIP_DURATIONS['detector-radar-start'], sampleRate);
  addClick(audio, 0, 0.1, 0, 3201);
  addSineSweep(audio, 0.01, 0.34, 92, 52, 0.2, 0, 0.01, 0.16, 0.08);
  addBell(audio, 0.07, 0.46, 990, 0.14, 0.15, 4.2);
  addBell(audio, 0.2, 0.36, 660, 0.07, -0.2, 4.8);
  addBandNoise(audio, 0.02, 0.5, 1200, 4200, 0.035, 0, 3202);
  return normalizeDetectorAudio(audio, 0.72);
}

export function renderDetectorIrStop(sampleRate = DETECTOR_AUDIO_SAMPLE_RATE): RenderedDetectorAudio {
  const audio = makeStereo(DETECTOR_AUDIO_CLIP_DURATIONS['detector-ir-stop'], sampleRate);
  addSineSweep(audio, 0, 0.22, 900, 220, 0.1, 0.1, 0.005, 0.14);
  addClick(audio, 0.17, 0.1, -0.1, 3301);
  addBandNoise(audio, 0, 0.2, 1500, 4500, 0.025, 0, 3302);
  return normalizeDetectorAudio(audio, 0.6);
}

export function renderDetectorRadarStop(sampleRate = DETECTOR_AUDIO_SAMPLE_RATE): RenderedDetectorAudio {
  const audio = makeStereo(DETECTOR_AUDIO_CLIP_DURATIONS['detector-radar-stop'], sampleRate);
  addSineSweep(audio, 0, 0.24, 440, 140, 0.1, 0.12, 0.005, 0.16);
  addBell(audio, 0.08, 0.27, 440, 0.08, -0.15, 5.2);
  addClick(audio, 0.22, 0.11, 0, 3401);
  return normalizeDetectorAudio(audio, 0.62);
}

export function renderDetectorIrContact(sampleRate = DETECTOR_AUDIO_SAMPLE_RATE): RenderedDetectorAudio {
  const audio = makeStereo(DETECTOR_AUDIO_CLIP_DURATIONS['detector-ir-contact'], sampleRate);
  addBell(audio, 0, 0.18, 1760, 0.15, -0.18, 8);
  addBell(audio, 0.035, 0.2, 2349, 0.12, 0.18, 8);
  addClick(audio, 0, 0.06, 0, 3501);
  addBandNoise(audio, 0.01, 0.14, 5000, 9000, 0.025, 0, 3502);
  return normalizeDetectorAudio(audio, 0.7);
}

export function renderDetectorRadarContact(sampleRate = DETECTOR_AUDIO_SAMPLE_RATE): RenderedDetectorAudio {
  const audio = makeStereo(DETECTOR_AUDIO_CLIP_DURATIONS['detector-radar-contact'], sampleRate);
  addBell(audio, 0, 0.4, 1320, 0.16, 0.1, 5.5);
  addBell(audio, 0.18, 0.34, 660, 0.07, -0.2, 5.8);
  addSineSweep(audio, 0, 0.08, 2600, 1700, 0.04, 0, 0.002, 0.04);
  addBandNoise(audio, 0, 0.35, 1000, 3200, 0.018, 0, 3601);
  return normalizeDetectorAudio(audio, 0.68);
}

export function renderDetectorIrScan(sampleRate = DETECTOR_AUDIO_SAMPLE_RATE): RenderedDetectorAudio {
  const audio = makeStereo(DETECTOR_AUDIO_CLIP_DURATIONS['detector-ir-scan'], sampleRate);
  addClick(audio, 0, 0.035, 0.1, 3701);
  addBell(audio, 0, 0.08, 2600, 0.045, 0.15, 10);
  return normalizeDetectorAudio(audio, 0.42);
}

export function renderDetectorRadarScan(sampleRate = DETECTOR_AUDIO_SAMPLE_RATE): RenderedDetectorAudio {
  const audio = makeStereo(DETECTOR_AUDIO_CLIP_DURATIONS['detector-radar-scan'], sampleRate);
  addBell(audio, 0, 0.11, 980, 0.05, -0.1, 8);
  addBandNoise(audio, 0, 0.06, 900, 2200, 0.02, 0, 3801);
  return normalizeDetectorAudio(audio, 0.38);
}

export function renderDetectorLock(sampleRate = DETECTOR_AUDIO_SAMPLE_RATE): RenderedDetectorAudio {
  const audio = makeStereo(DETECTOR_AUDIO_CLIP_DURATIONS['detector-lock'], sampleRate);
  addBell(audio, 0, 0.16, 880, 0.14, -0.12, 7);
  addBell(audio, 0.075, 0.2, 1320, 0.13, 0.12, 6);
  addClick(audio, 0.06, 0.05, 0, 3901);
  return normalizeDetectorAudio(audio, 0.66);
}

export function renderDetectorReady(sampleRate = DETECTOR_AUDIO_SAMPLE_RATE): RenderedDetectorAudio {
  const audio = makeStereo(DETECTOR_AUDIO_CLIP_DURATIONS['detector-ready'], sampleRate);
  addBell(audio, 0, 0.23, 660, 0.1, 0, 5.5);
  addBandNoise(audio, 0, 0.06, 2000, 5000, 0.015, 0, 4001);
  return normalizeDetectorAudio(audio, 0.52);
}

export function renderDetectorVisionEnter(sampleRate = DETECTOR_AUDIO_SAMPLE_RATE): RenderedDetectorAudio {
  const audio = makeStereo(DETECTOR_AUDIO_CLIP_DURATIONS['detector-vision-enter'], sampleRate);
  addSineSweep(audio, 0, 0.62, 160, 1400, 0.1, -0.08, 0.015, 0.28, 0.12);
  addSineSweep(audio, 0.08, 0.5, 2800, 5200, 0.03, 0.1, 0.01, 0.25);
  addBell(audio, 0.16, 0.46, 1320, 0.05, 0.22, 5);
  addBell(audio, 0.26, 0.38, 1760, 0.035, -0.22, 5.5);
  addBandNoise(audio, 0.02, 0.62, 1800, 7200, 0.035, 0, 4101);
  return normalizeDetectorAudio(audio, 0.66);
}

export function renderDetectorVisionExit(sampleRate = DETECTOR_AUDIO_SAMPLE_RATE): RenderedDetectorAudio {
  const audio = makeStereo(DETECTOR_AUDIO_CLIP_DURATIONS['detector-vision-exit'], sampleRate);
  addSineSweep(audio, 0, 0.4, 1200, 170, 0.09, 0.06, 0.008, 0.2);
  addBandNoise(audio, 0, 0.28, 2200, 6200, 0.022, 0, 4201);
  addClick(audio, 0.3, 0.09, 0, 4202);
  return normalizeDetectorAudio(audio, 0.58);
}

export function renderDetectorHit(sampleRate = DETECTOR_AUDIO_SAMPLE_RATE): RenderedDetectorAudio {
  const audio = makeStereo(DETECTOR_AUDIO_CLIP_DURATIONS['detector-hit'], sampleRate);
  addBandNoise(audio, 0, 0.14, 2400, 9500, 0.11, 0, 4301, 0.001, 0.1);
  addClick(audio, 0, 0.12, 0, 4302);
  addBell(audio, 0.02, 0.18, 2200, 0.05, 0, 8);
  addSineSweep(audio, 0, 0.12, 320, 140, 0.05, 0, 0.002, 0.1);
  return normalizeDetectorAudio(audio, 0.7);
}

export function renderDetectorDestroyed(sampleRate = DETECTOR_AUDIO_SAMPLE_RATE): RenderedDetectorAudio {
  const audio = makeStereo(DETECTOR_AUDIO_CLIP_DURATIONS['detector-destroyed'], sampleRate);
  addSineSweep(audio, 0, 0.7, 130, 38, 0.18, 0, 0.005, 0.45, 0.3);
  addBandNoise(audio, 0.01, 0.7, 600, 5200, 0.12, -0.08, 4401, 0.003, 0.5);
  addBandNoise(audio, 0.1, 0.45, 3000, 9500, 0.06, 0.18, 4402, 0.001, 0.3);
  addBell(audio, 0.05, 0.5, 880, 0.06, 0, 5);
  addBell(audio, 0.18, 0.38, 1320, 0.04, 0.2, 6);
  return normalizeDetectorAudio(audio, 0.82);
}

export function renderDetectorClip(
  kind: DetectorAudioClipKind,
  sampleRate = DETECTOR_AUDIO_SAMPLE_RATE,
): RenderedDetectorAudio {
  switch (kind) {
    case 'detector-ir-start':
      return renderDetectorIrStart(sampleRate);
    case 'detector-radar-start':
      return renderDetectorRadarStart(sampleRate);
    case 'detector-ir-stop':
      return renderDetectorIrStop(sampleRate);
    case 'detector-radar-stop':
      return renderDetectorRadarStop(sampleRate);
    case 'detector-ir-contact':
      return renderDetectorIrContact(sampleRate);
    case 'detector-radar-contact':
      return renderDetectorRadarContact(sampleRate);
    case 'detector-ir-scan':
      return renderDetectorIrScan(sampleRate);
    case 'detector-radar-scan':
      return renderDetectorRadarScan(sampleRate);
    case 'detector-lock':
      return renderDetectorLock(sampleRate);
    case 'detector-ready':
      return renderDetectorReady(sampleRate);
    case 'detector-vision-enter':
      return renderDetectorVisionEnter(sampleRate);
    case 'detector-vision-exit':
      return renderDetectorVisionExit(sampleRate);
    case 'detector-hit':
      return renderDetectorHit(sampleRate);
    case 'detector-destroyed':
      return renderDetectorDestroyed(sampleRate);
    default: {
      const never: never = kind;
      return never;
    }
  }
}

/** 供播放器 / 测试读取的峰值（0–1） */
export function detectorAudioPeak(audio: Pick<RenderedDetectorAudio, 'left' | 'right'>): number {
  let peak = 0;
  for (let i = 0; i < audio.left.length; i += 1) {
    peak = Math.max(peak, Math.abs(audio.left[i]), Math.abs(audio.right[i]));
  }
  return clamp(peak, 0, 1);
}