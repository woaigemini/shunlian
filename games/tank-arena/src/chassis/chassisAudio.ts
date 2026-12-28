/**
 * 四种底盘行动声音设计（纯 TypeScript 程序化声学模型，无 DOM 依赖）
 *
 * 设计方向：以「发动机 / 动力源」为主体的纯净动力声，全程不含金属敲击、链节咔哒、裙甲碰响、随机噪声/气流嘶声等任何杂音：
 * - 装甲车：高转速电驱干净嗡鸣（轻快弹性，随油门线性升调）+ 极轻的滚动低鸣
 * - 轻型坦克：高转紧凑柴油机（点火脉冲干净利落）+ 极轻的滚动低鸣
 * - 中型坦克：双排气组柴油脉冲 + 半阶低频「突突」隆隆
 * - 重型坦克：低频重柴油轰鸣 + 半阶起伏 + 慢呼吸核心低鸣
 * 全部声源均为确定性周期波/正弦瞬态（无白噪声层）；转向只做极轻的转速补偿，安静环境下才可听到。
 *
 * 统一内核 ChassisDriveSynth 同时驱动：
 * 1. 浏览器实时交互（经 chassisAudioPlayer.ts 包装）
 * 2. Node 离线烘焙无缝循环、动作一次性音效、完整机动演示 WAV
 *
 * 核心共鸣层与四峰动力公式严格绑定：coreResonanceAt(x) 与贴图光环使用同一共振公式。
 */

import { corePower, CORE_POWER_BUMPS } from './corePower.ts';
import type { ChassisId } from './chassisModel';

export type ChassisSoundId = ChassisId;

export type ChassisActionSound = 'start' | 'stop' | 'pivot' | 'bump' | 'shift';

export const CHASSIS_ACTION_SOUNDS: readonly ChassisActionSound[] = ['start', 'stop', 'pivot', 'bump', 'shift'];

export const CHASSIS_ACTION_LABELS: Record<ChassisActionSound, string> = {
  start: '启动点火',
  stop: '停车熄火',
  pivot: '原地转向',
  bump: '越障冲击',
  shift: '反向换挡',
};

export const CHASSIS_AUDIO_SAMPLE_RATE = 44100;

export interface ChassisMotionState {
  /** 动力源是否点火运转（false 时转速按惯性衰减直至停转） */
  running: boolean;
  /** 油门 / 负载需求 -1–1（负值为倒车油门） */
  throttle: number;
  /** 实际归一化速度 -1–1（正前进、负倒车） */
  speed: number;
  /** 转向率 -1–1（左负右正；原地时产生左右差速履带/车轮声） */
  turn: number;
  /** 归一化核心规格 0–1（决定共鸣音高纯度与失谐拍频） */
  coreSpec: number;
  /** 装甲层数 0–2（越厚越重，动力音色更暗、外甲/裙甲碰响更多） */
  armorLevel: number;
}

export interface SynthLayers {
  engine: boolean;
  motion: boolean;
  core: boolean;
}

export interface RenderedAudio {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
}

export interface ChassisSoundSpec {
  id: ChassisSoundId;
  name: string;
  nameEn: string;
  accent: string;
  keywords: readonly string[];
  description: string;
  engineNote: string;
  motionNote: string;
  coreNote: string;
  coreBaseHz: number;
  corePulseHz: number;
  peakCoreSpec: number;
  rpmResponse: number;
  motionRateAtFullSpeed: number;
  referenceTopSpeedPx: number;
  /** 动作一次性音效时长（秒），烘焙与实时包络共用 */
  actionDurations: Record<ChassisActionSound, number>;
}

export const CHASSIS_SOUND_SPECS: Record<ChassisSoundId, ChassisSoundSpec> = {
  'armored-car': {
    id: 'armored-car',
    name: '装甲车',
    nameEn: 'Armored Car',
    accent: '#FACC15',
    keywords: ['纯净电驱', '高转嗡鸣', '轻快弹性'],
    description: '以高转电驱嗡鸣为主体，干净顺滑、随油门线性升调；只保留很轻的轮胎滚动底噪，没有任何金属敲击与裙甲碰响。',
    engineNote: '电机基频约 105–325 Hz，柔和谐波随负载展开，6 倍频微弱电调哨音，低通约 850–2150 Hz 保持干净不刺耳（无噪声底衬）。',
    motionNote: '四轮胶胎滚动只保留极轻的低频正弦低鸣，随两侧速度平滑升调，无任何随机噪声或周期性敲击。',
    coreNote: 'A3 (220 Hz) 基音 + 五度/八度泛音，2.2 Hz 轻快脉冲；离峰越远越失谐发虚。',
    coreBaseHz: 220,
    corePulseHz: 2.2,
    peakCoreSpec: 0.131045,
    rpmResponse: 7.5,
    motionRateAtFullSpeed: 24,
    referenceTopSpeedPx: 300,
    actionDurations: { start: 0.85, stop: 0.75, pivot: 0.75, bump: 0.55, shift: 0.42 },
  },
  'light-tank': {
    id: 'light-tank',
    name: '轻型坦克',
    nameEn: 'Light Tank',
    accent: '#A3E635',
    keywords: ['轻快柴油', '干净升调', '顺滑怠速'],
    description: '以高转紧凑柴油机声为主体，点火脉冲干净利落、随负载顺滑升调；行进只剩很轻的滚动底噪，去掉了链节与裙甲金属碎响。',
    engineNote: '点火频率 32–108 Hz，谐波随负载展开，带 5.5 倍频轻微涡轮哨音，低通随负载 750–2100 Hz 移动（无噪声底衬）。',
    motionNote: '窄履带滚动只保留极轻的低频正弦低鸣，随两侧速度独立起伏，无噪声、无链节敲击与金属模态。',
    coreNote: 'B3 (246.94 Hz) 基音 + 五度/八度泛音，2.0 Hz 脉冲，节奏明快。',
    coreBaseHz: 246.94,
    corePulseHz: 2.0,
    peakCoreSpec: 0.373329,
    rpmResponse: 6.0,
    motionRateAtFullSpeed: 34,
    referenceTopSpeedPx: 260,
    actionDurations: { start: 1.05, stop: 0.9, pivot: 0.85, bump: 0.62, shift: 0.48 },
  },
  'medium-tank': {
    id: 'medium-tank',
    name: '中型坦克',
    nameEn: 'Medium Tank',
    accent: '#60A5FA',
    keywords: ['均衡柴油', '低频隆隆', '纯净耐听'],
    description: '以中型柴油机为主体，双排气组点火脉冲带半阶低频隆隆，油门推拉时音高与厚度连贯变化；不含履带咔哒与裙甲碰响。',
    engineNote: '点火基频 19–62 Hz，双排气组微失谐叠加，半阶低频隆隆 + 燃烧冲程包络，低通约 420–1040 Hz（无噪声底衬）。',
    motionNote: '标准履带滚动只保留极轻的低频正弦低鸣，随两侧速度差自然展开，无噪声与周期性敲击。',
    coreNote: 'E3 (164.81 Hz) 基音 + 五度/八度泛音，1.4 Hz 中速呼吸，稳而厚。',
    coreBaseHz: 164.81,
    corePulseHz: 1.4,
    peakCoreSpec: 0.639538,
    rpmResponse: 3.6,
    motionRateAtFullSpeed: 21,
    referenceTopSpeedPx: 215,
    actionDurations: { start: 1.25, stop: 1.15, pivot: 0.95, bump: 0.75, shift: 0.6 },
  },
  'heavy-tank': {
    id: 'heavy-tank',
    name: '重型坦克',
    nameEn: 'Heavy Tank',
    accent: '#F97316',
    keywords: ['重柴油轰鸣', '低频浑厚', '沉稳耐听'],
    description: '以重型柴油机低频轰鸣为主体，半阶「突突」起伏与排气底衬带来厚重胸腔感，油门响应沉稳；去掉了履带重击与裙甲颤响。',
    engineNote: '点火基频 11–38 Hz，强谐波经 250–630 Hz 低通与 520 Hz 排气共振塑形，半阶低频隆隆叠加；油门变化明显滞后于指令（无噪声底衬）。',
    motionNote: '宽履带滚动只保留极轻的低频正弦低鸣，随速度沉稳起伏，无噪声、无链节重击与铸钢模态。',
    coreNote: 'E2 (82.41 Hz) 低频基音 + 五度/泛音 + 脉动次低频，0.85 Hz 最慢呼吸，峰上沉稳共鸣、谷底浑浊游移。',
    coreBaseHz: 82.41,
    corePulseHz: 0.85,
    peakCoreSpec: 0.892355,
    rpmResponse: 1.6,
    motionRateAtFullSpeed: 11,
    referenceTopSpeedPx: 155,
    actionDurations: { start: 1.7, stop: 1.6, pivot: 1.15, bump: 1.0, shift: 0.78 },
  },
};

/** 与贴图光环一致的核心共振强度（0–1，峰上 ≈0.98–1，谷底 ≈0.26–0.44） */
export function coreResonanceAt(specX: number): number {
  const x = Math.min(1, Math.max(0, specX));
  let strongest = 0;
  for (const bump of CORE_POWER_BUMPS) {
    const z = (x - bump.center) / bump.width;
    strongest = Math.max(strongest, Math.exp(-0.5 * z * z));
  }
  return strongest;
}

/** 映射为共鸣纯净度（与贴图 halo 视觉映射完全一致） */
export function coreResonancePurity(specX: number): number {
  const r = coreResonanceAt(specX);
  return Math.min(1, Math.max(0, (r - 0.12) / 0.88));
}

/* ───────────────────────── 基础 DSP 原语 ───────────────────────── */

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** RBJ 双二阶滤波器（bandpass 为 0 dB 峰值增益） */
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

  constructor(
    sr: number,
    type: 'lowpass' | 'highpass' | 'bandpass',
    freq: number,
    q: number,
  ) {
    this.sr = sr;
    this.set(type, freq, q);
  }

  set(type: 'lowpass' | 'highpass' | 'bandpass', freq: number, q: number): void {
    const f = clamp(freq, 15, this.sr * 0.45);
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

const SINE_SIZE = 2048;
const SINE_TABLE = new Float32Array(SINE_SIZE);
for (let i = 0; i < SINE_SIZE; i++) SINE_TABLE[i] = Math.sin((2 * Math.PI * i) / SINE_SIZE);

function readSine(phase: number): number {
  const x = (phase - Math.floor(phase)) * SINE_SIZE;
  const i0 = x | 0;
  const frac = x - i0;
  return SINE_TABLE[i0] * (1 - frac) + SINE_TABLE[(i0 + 1) & (SINE_SIZE - 1)] * frac;
}

function buildWaveTable(weights: readonly number[]): Float32Array {
  const table = new Float32Array(SINE_SIZE);
  let peak = 0;
  for (let i = 0; i < SINE_SIZE; i++) {
    let s = 0;
    for (let k = 0; k < weights.length; k++) {
      if (weights[k] !== 0) s += weights[k] * Math.sin((2 * Math.PI * (k + 1) * i) / SINE_SIZE);
    }
    table[i] = s;
    peak = Math.max(peak, Math.abs(s));
  }
  if (peak > 0) for (let i = 0; i < SINE_SIZE; i++) table[i] /= peak;
  return table;
}

function readTable(table: Float32Array, phase: number): number {
  const x = (phase - Math.floor(phase)) * SINE_SIZE;
  const i0 = x | 0;
  const frac = x - i0;
  return table[i0] * (1 - frac) + table[(i0 + 1) & (SINE_SIZE - 1)] * frac;
}

/* ───────────────────────── 瞬态音效事件总线（内嵌于合成器，实时与离线共用） ───────────────────────── */

interface FxVoice {
  startSample: number;
  lengthSamples: number;
  panL: number;
  panR: number;
  tick: (localSample: number) => number;
}

function panGains(pan: number): [number, number] {
  const p = clamp(pan, -1, 1);
  return [1 - Math.max(0, p) * 0.7, 1 + Math.min(0, p) * 0.7];
}

class FxBus {
  private voices: FxVoice[] = [];

  clear(): void {
    this.voices.length = 0;
  }

  /** 滑频正弦低频体（点火闷响、熄火续燃冲程、起动机/电机转速滑落） */
  addTone(
    startSample: number,
    sr: number,
    fStart: number,
    fEnd: number,
    sweepSec: number,
    tau: number,
    amp: number,
    pan = 0,
  ): void {
    const len = Math.max(16, Math.ceil(tau * 7 * sr));
    let phase = 0;
    const [panL, panR] = panGains(pan);
    this.voices.push({
      startSample,
      lengthSamples: len,
      panL,
      panR,
      tick: (k) => {
        const t = k / sr;
        const freq = lerp(fStart, fEnd, clamp01(t / Math.max(0.01, sweepSec)));
        phase += freq / sr;
        const attack = Math.min(1, t / 0.004);
        return readSine(phase) * amp * attack * Math.exp(-t / tau);
      },
    });
  }

  /** 对当前采样位置叠加所有活跃瞬态声（传入 out 可复用数组，避免实时音频线程逐采样分配） */
  mixAt(n: number, out?: [number, number]): [number, number] {
    let sumL = 0;
    let sumR = 0;
    const arr = this.voices;
    let write = 0;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      const k = n - v.startSample;
      if (k >= v.lengthSamples) continue; // 已结束，丢弃
      arr[write++] = v;
      if (k < 0) continue;
      const s = v.tick(k);
      sumL += s * v.panL;
      sumR += s * v.panR;
    }
    arr.length = write;
    if (out) {
      out[0] = sumL;
      out[1] = sumR;
      return out;
    }
    return [sumL, sumR];
  }
}

/* ───────────────────────── 动力源与行进机构参数表 ───────────────────────── */

interface ChassisSynthTuning {
  engineIdleHz: number;
  engineFullHz: number;
  softWave: readonly number[];
  hardWave: readonly number[];
  engineLpBase: number;
  engineLpSpan: number;
  engineRaspHz: number;
  engineRaspQ: number;
  engineRaspGain: number;
  engineGain: number;
  turboRatio: number;
  turboGain: number;
  driveKind: 'wheel' | 'track';
  /** 半阶低频隆隆声强度（柴油机特有的“突突”起伏；电驱为 0） */
  lopeGain: number;
  /** 左右排气组/双电机的轻微去相关幅度 */
  bankSpread: number;
  /** 滚动低鸣基频（纯低频正弦，无随机噪声）与增益 */
  rollToneHz: number;
  rollToneGain: number;
  motionGain: number;
}

const TUNINGS: Record<ChassisSoundId, ChassisSynthTuning> = {
  'armored-car': {
    engineIdleHz: 105,
    engineFullHz: 325,
    softWave: [1, 0.22, 0.1],
    hardWave: [1, 0.46, 0.3, 0.19, 0.12, 0.07],
    engineLpBase: 850,
    engineLpSpan: 1300,
    engineRaspHz: 1800,
    engineRaspQ: 1.4,
    engineRaspGain: 0.07,
    engineGain: 0.34,
    turboRatio: 6,
    turboGain: 0.012,
    driveKind: 'wheel',
    lopeGain: 0,
    bankSpread: 0.12,
    rollToneHz: 62,
    rollToneGain: 0.055,
    motionGain: 0.85,
  },
  'light-tank': {
    engineIdleHz: 32,
    engineFullHz: 108,
    softWave: [1, 0.6, 0.32, 0.18],
    hardWave: [1, 0.82, 0.66, 0.48, 0.34, 0.24, 0.16, 0.11],
    engineLpBase: 750,
    engineLpSpan: 1350,
    engineRaspHz: 1350,
    engineRaspQ: 1.8,
    engineRaspGain: 0.09,
    engineGain: 0.48,
    turboRatio: 5.5,
    turboGain: 0.014,
    driveKind: 'track',
    lopeGain: 0.1,
    bankSpread: 0.15,
    rollToneHz: 54,
    rollToneGain: 0.06,
    motionGain: 0.85,
  },
  'medium-tank': {
    engineIdleHz: 19,
    engineFullHz: 62,
    softWave: [1, 0.5, 0.25, 0.12],
    hardWave: [1, 0.76, 0.58, 0.4, 0.28, 0.19, 0.12],
    engineLpBase: 420,
    engineLpSpan: 620,
    engineRaspHz: 880,
    engineRaspQ: 1.5,
    engineRaspGain: 0.12,
    engineGain: 0.68,
    turboRatio: 0,
    turboGain: 0,
    driveKind: 'track',
    lopeGain: 0.24,
    bankSpread: 0.17,
    rollToneHz: 45,
    rollToneGain: 0.065,
    motionGain: 0.9,
  },
  'heavy-tank': {
    engineIdleHz: 11,
    engineFullHz: 38,
    softWave: [1, 0.55, 0.22],
    hardWave: [1, 0.85, 0.65, 0.48, 0.34, 0.24, 0.16],
    engineLpBase: 250,
    engineLpSpan: 380,
    engineRaspHz: 520,
    engineRaspQ: 1.3,
    engineRaspGain: 0.06,
    engineGain: 0.92,
    turboRatio: 0,
    turboGain: 0,
    driveKind: 'track',
    lopeGain: 0.42,
    bankSpread: 0.19,
    rollToneHz: 36,
    rollToneGain: 0.07,
    motionGain: 1.0,
  },
};

/**
 * 单侧平滑滚动底噪（胎噪 / 履带滚动 + 地面低频路噪）
 * 只输出纯低频正弦低鸣（基频 + 二次谐波），不含任何随机噪声、周期性敲击或金属模态，避免杂音。
 */
class RollingBed {
  private phase: number;
  private readonly sr: number;
  private readonly baseHz: number;
  private readonly tuning: ChassisSynthTuning;

  constructor(tuning: ChassisSynthTuning, sr: number, isRight: boolean) {
    this.tuning = tuning;
    this.sr = sr;
    this.baseHz = tuning.rollToneHz * (isRight ? 1.013 : 1); // 左右微失谐形成很轻的差拍
    this.phase = isRight ? 0.37 : 0.11;
  }

  /** speed01 为该侧滚动速度（0–1.2），armor01 为装甲层数 0–1 */
  render(speed01: number, armor01: number): number {
    const t = this.tuning;
    const s = clamp01(speed01);
    const env = Math.pow(s, 0.9) * (1 - 0.15 * armor01);
    const f = this.baseHz * (0.82 + 0.45 * s);
    this.phase = (this.phase + f / this.sr) % 1;
    const w = readSine(this.phase) * 0.72 + readSine(this.phase * 2) * 0.28;
    return w * env * t.rollToneGain * t.motionGain;
  }
}

/* ───────────────────────── 统一实时/离线合成器内核 ───────────────────────── */

export interface SynthTelemetry {
  /** 当前平滑转速 0–1 */
  rpm: number;
  /** 左右机构平滑速度（含差速与冲击顿挫） */
  speedL: number;
  speedR: number;
  speed: number;
  turn: number;
  /** 核心共鸣纯净度 0–1 */
  purity: number;
  coreSpec: number;
  /** 当前阶段标签（怠速/启动拖动/加速/转向/滑行/熄火） */
  phaseLabel: string;
}

const START_CRANK_SEC: Record<ChassisSoundId, number> = {
  'armored-car': 0.14,
  'light-tank': 0.32,
  'medium-tank': 0.5,
  'heavy-tank': 0.82,
};

const COAST_TAU: Record<ChassisSoundId, number> = {
  'armored-car': 0.2,
  'light-tank': 0.24,
  'medium-tank': 0.32,
  'heavy-tank': 0.45,
};

/**
 * 底盘行动声音合成器（纯 TypeScript、无 DOM 依赖）
 * 每次 processBlock 输出立体声样本；触发动作音效使用 triggerAction。
 */
export class ChassisDriveSynth {
  readonly id: ChassisSoundId;
  readonly sampleRate: number;
  private readonly spec: ChassisSoundSpec;
  private readonly t: ChassisSynthTuning;
  private readonly softTable: Float32Array;
  private readonly hardTable: Float32Array;
  private readonly fx = new FxBus();
  /** 复用瞬态混音输出，避免实时音频线程逐采样分配数组 */
  private readonly fxOut: [number, number] = [0, 0];
  private readonly bedL: RollingBed;
  private readonly bedR: RollingBed;

  private state: ChassisMotionState;
  private layers: SynthLayers;
  private masterGain = 1;

  // 启动状态机
  private cranking = false;
  private crankElapsed = 0;
  private crankSec: number;
  private starterPhase = 0;
  private startFlare = 0;

  // 动作内部包络
  private pivotTimer = 0;
  private pivotDur = 0.8;
  private pivotDir = 1;
  private speedDip = 0;
  private actionGlow = 0;

  // 平滑内部状态
  private rpm: number;
  private speedL = 0;
  private speedR = 0;
  private turnSm = 0;
  private loadSm = 0;
  private purity: number;
  private powerNormSm = 0.5;
  private timeSec = 0;
  private sampleCursor = 0;

  // 动力源振荡与滤波
  private engPhase = 0.1;
  private engPhaseB = 0.62;
  private turboPhase = 0.3;
  private engineLp: Biquad;
  private engineRasp: Biquad;
  private engineHp: Biquad;
  private outHpL: Biquad;
  private outHpR: Biquad;

  // 核心共鸣振荡器
  private cPhase1 = 0;
  private cPhase2 = 0.25;
  private cPhase3 = 0.5;
  private lfoPhase = 0;

  private controlCounter = 0;
  private targetRpm = 0.2;
  private engineActive = 1;

  constructor(
    id: ChassisSoundId,
    sampleRate: number = CHASSIS_AUDIO_SAMPLE_RATE,
    initial: Partial<ChassisMotionState> = {},
    layers: Partial<SynthLayers> = {},
  ) {
    this.id = id;
    this.sampleRate = sampleRate;
    this.spec = CHASSIS_SOUND_SPECS[id];
    this.t = TUNINGS[id];
    this.softTable = buildWaveTable(this.t.softWave);
    this.hardTable = buildWaveTable(this.t.hardWave);

    this.state = {
      running: initial.running ?? true,
      throttle: clamp(initial.throttle ?? 0.6, -1, 1),
      speed: clamp(initial.speed ?? 0.6, -1, 1),
      turn: clamp(initial.turn ?? 0, -1, 1),
      coreSpec: clamp(initial.coreSpec ?? this.spec.peakCoreSpec, 0, 1),
      armorLevel: clamp(initial.armorLevel ?? 0, 0, 2),
    };
    this.layers = {
      engine: layers.engine ?? true,
      motion: layers.motion ?? true,
      core: layers.core ?? true,
    };

    this.crankSec = START_CRANK_SEC[id];
    const absThr = Math.abs(this.state.throttle);
    this.rpm = this.state.running ? clamp(0.2 + 0.8 * Math.max(absThr * 0.75, Math.abs(this.state.speed) * 0.6), 0, 1) : 0;
    this.targetRpm = this.rpm;
    this.speedL = this.state.speed;
    this.speedR = this.state.speed;
    this.turnSm = this.state.turn;
    this.loadSm = Math.abs(this.state.throttle);
    this.purity = coreResonancePurity(this.state.coreSpec);

    this.engineLp = new Biquad(sampleRate, 'lowpass', this.t.engineLpBase, 0.8);
    this.engineRasp = new Biquad(sampleRate, 'bandpass', this.t.engineRaspHz, this.t.engineRaspQ);
    this.engineHp = new Biquad(sampleRate, 'highpass', 24, 0.707);
    // 切掉 35Hz 以下的次低频：避免小尺寸笔记本扬声器因过量低频产生机械破音（听感上的"刺啦"杂音）
    this.outHpL = new Biquad(sampleRate, 'highpass', 35, 0.707);
    this.outHpR = new Biquad(sampleRate, 'highpass', 35, 0.707);

    this.bedL = new RollingBed(this.t, sampleRate, false);
    this.bedR = new RollingBed(this.t, sampleRate, true);
  }

  setState(next: Partial<ChassisMotionState>): void {
    if (next.running !== undefined) this.state.running = next.running;
    if (next.throttle !== undefined) this.state.throttle = clamp(next.throttle, -1, 1);
    if (next.speed !== undefined) this.state.speed = clamp(next.speed, -1, 1);
    if (next.turn !== undefined) this.state.turn = clamp(next.turn, -1, 1);
    if (next.coreSpec !== undefined) this.state.coreSpec = clamp(next.coreSpec, 0, 1);
    if (next.armorLevel !== undefined) this.state.armorLevel = clamp(next.armorLevel, 0, 2);
  }

  setLayers(layers: Partial<SynthLayers>): void {
    this.layers = { ...this.layers, ...layers };
  }

  setMasterGain(gain: number): void {
    this.masterGain = Math.max(0, gain);
  }

  /** 触发动作音效（实时与烘焙共用同一入口） */
  triggerAction(action: ChassisActionSound, direction = 1): void {
    const sr = this.sampleRate;
    const n = this.sampleCursor;
    const spec = this.spec;

    if (action === 'start') {
      this.cranking = true;
      this.crankElapsed = 0;
      this.state.running = true;
      this.startFlare = 0;
      // 起动机平滑升速嗡鸣（纯正弦，无噪声气流、无继电器/齿轮金属咔哒）
      const crankF0 = this.id === 'armored-car' ? 190 : this.id === 'light-tank' ? 115 : this.id === 'medium-tank' ? 72 : 46;
      const crankF1 = crankF0 * (this.id === 'armored-car' ? 2.1 : 1.9);
      this.fx.addTone(n, sr, crankF0, crankF1, this.crankSec * 0.92, Math.max(0.1, this.crankSec * 0.72), this.id === 'heavy-tank' ? 0.17 : 0.14, 0);
      // 点火成功瞬间：低频点火闷响（安排在预估点火时刻，纯正弦不敲击）
      const catchN = n + Math.round(this.crankSec * sr);
      this.fx.addTone(catchN, sr, 112, 60, 0.1, 0.09, 0.32, 0);
      return;
    }

    if (action === 'stop') {
      this.cranking = false;
      this.state.running = false;
      this.state.throttle = 0;

      if (this.id === 'armored-car') {
        // 电机快速滑落哨音
        this.fx.addTone(n, sr, Math.max(140, lerp(this.t.engineIdleHz, this.t.engineFullHz, this.rpm)), 55, 0.38, 0.14, 0.16, 0);
      } else {
        // 柴油机断油后的不均匀续燃冲程（间隔拉长、力度递减，柔和低鸣无金属声）
        const schedules =
          this.id === 'light-tank'
            ? [[0.1, 0.28], [0.29, 0.2]]
            : this.id === 'medium-tank'
              ? [[0.14, 0.38], [0.38, 0.28], [0.72, 0.2]]
              : [[0.18, 0.44], [0.47, 0.34], [0.86, 0.25], [1.32, 0.17]];
        for (let i = 0; i < schedules.length; i++) {
          const [dt, strength] = schedules[i];
          const start = n + Math.round(dt * sr);
          const fBase = this.id === 'heavy-tank' ? 58 : this.id === 'medium-tank' ? 78 : 96;
          this.fx.addTone(start, sr, fBase, fBase * 0.62, 0.07, 0.075, strength * 1.3, i % 2 === 0 ? -0.1 : 0.1);
        }
      }
      return;
    }

    if (action === 'pivot') {
      this.pivotDur = spec.actionDurations.pivot;
      this.pivotTimer = this.pivotDur;
      this.pivotDir = direction >= 0 ? 1 : -1;
      // 原地转向只保留极轻的起转油门提示（无摩擦噪声、无金属共振，保持轻微听感）
      if (Math.abs(this.state.speed) < 0.1) this.startFlare = Math.max(this.startFlare, 0.06);
      return;
    }

    if (action === 'bump') {
      this.speedDip = Math.max(this.speedDip, this.id === 'heavy-tank' ? 0.24 : 0.36);
      this.actionGlow = 1;
      const thudF = this.id === 'heavy-tank' ? 62 : this.id === 'medium-tank' ? 95 : this.id === 'light-tank' ? 120 : 165;
      const thudTau = this.id === 'heavy-tank' ? 0.13 : this.id === 'medium-tank' ? 0.09 : 0.06;
      const thudAmp = this.id === 'heavy-tank' ? 0.85 : this.id === 'medium-tank' ? 0.72 : 0.56;

      // 悬挂低频闷响（纯正弦，去掉噪声气流与车体/裙甲金属撞击模态）
      this.fx.addTone(n, sr, thudF, thudF * 0.52, 0.08, thudTau, thudAmp, 0);

      // 落地回弹低鸣（所有底盘共享节奏，重坦稍慢）
      const bounceDelay = this.id === 'heavy-tank' ? 0.23 : 0.165;
      this.fx.addTone(n + Math.round(bounceDelay * sr), sr, thudF * 0.9, thudF * 0.5, 0.06, thudTau * 0.7, thudAmp * 0.24, 0);
      return;
    }

    if (action === 'shift') {
      // 反向换挡：动力源卸扭下沉 → 传动重新接合。
      // 全为纯正弦滑频瞬态，与现有底盘声一致，不含齿轮/传动金属敲击。
      const electric = this.id === 'armored-car';
      const heavy = this.id === 'heavy-tank';
      const medium = this.id === 'medium-tank';
      this.speedDip = Math.max(this.speedDip, electric ? 0.06 : heavy ? 0.14 : 0.12);
      const thudF = electric ? 210 : heavy ? 56 : medium ? 88 : 126;
      const thudTau = electric ? 0.045 : heavy ? 0.1 : medium ? 0.068 : 0.05;
      const thudAmp = electric ? 0.12 : heavy ? 0.46 : medium ? 0.36 : 0.26;
      const pan = direction >= 0 ? 0.07 : -0.07;

      // 卸扭下沉：短促下滑低频
      this.fx.addTone(n, sr, thudF, thudF * 0.58, 0.07, thudTau, thudAmp, pan);

      // 传动接合回弹：稍后由动力恢复的轻低鸣接住（重坦更慢更沉）
      const engageDelay = electric ? 0.07 : heavy ? 0.2 : medium ? 0.15 : 0.115;
      this.fx.addTone(
        n + Math.round(engageDelay * sr),
        sr,
        thudF * 0.8,
        thudF * 0.62,
        0.05,
        thudTau * 0.55,
        thudAmp * 0.24,
        -pan,
      );
    }
  }

  private updateControl(dt: number): void {
    const s = this.state;
    const t = this.t;
    const armor01 = s.armorLevel / 2;
    const absThr = Math.abs(s.throttle);
    const speedMag = Math.abs(s.speed);

    // 原地转向/差速包络
    let pivotSurge = 0;
    if (this.pivotTimer > 0) {
      const u = clamp01(1 - this.pivotTimer / Math.max(0.05, this.pivotDur));
      pivotSurge = Math.pow(Math.sin(Math.PI * u), 0.8) * this.pivotDir;
    }
    const turnTarget = clamp(s.turn + pivotSurge, -1, 1);
    const turnMag = Math.abs(turnTarget);

    if (this.cranking) {
      // 起动机拖动阶段：转速在低位呈压缩冲程脉动
      const crankHz = this.id === 'armored-car' ? 15 : this.id === 'light-tank' ? 9 : this.id === 'medium-tank' ? 5.8 : 3.4;
      const pulse = Math.pow(0.5 + 0.5 * Math.sin(2 * Math.PI * crankHz * this.crankElapsed), 2);
      this.targetRpm = 0.12 + 0.12 * pulse;
      this.engineActive = 0.32;
    } else if (s.running) {
      // 转向对转速只做极轻的补偿（原地转向几乎与怠速持平，保持轻微听感）
      const throttleLoad = absThr * 0.62 + speedMag * 0.42 + turnMag * 0.03 + Math.abs(pivotSurge) * 0.03;
      this.targetRpm = clamp(0.2 + 0.8 * clamp01(throttleLoad) + this.startFlare * 0.55, 0.16, 1);
      this.engineActive = 1;
    } else {
      this.targetRpm = 0;
      this.engineActive = 0;
    }

    const inertiaScale = 1 / (1 + 0.25 * armor01);
    const rising = this.targetRpm > this.rpm;
    const rpmResponse = this.spec.rpmResponse;
    const rate = rising ? rpmResponse * inertiaScale : rpmResponse * (s.running ? 0.8 : 0.95) * inertiaScale;
    const kRpm = 1 - Math.exp(-Math.max(0.4, rate) * dt);
    this.rpm += (this.targetRpm - this.rpm) * kRpm;
    if (!s.running && !this.cranking && this.rpm < 0.004) this.rpm = 0;

    // 左右机构实际速度（左右差速；不随熄火立即归零，允许惯性滑行）
    const baseSpd = clamp(s.speed - Math.sign(s.speed) * this.speedDip, -1, 1);
    const pivotFactor = t.driveKind === 'wheel' ? 0.75 : 0.85;
    const targetSL = baseSpd - turnTarget * pivotFactor;
    const targetSR = baseSpd + turnTarget * pivotFactor;
    const kSpeed = 1 - Math.exp(-rpmResponse * 1.4 * inertiaScale * dt);
    this.speedL += (targetSL - this.speedL) * kSpeed;
    this.speedR += (targetSR - this.speedR) * kSpeed;
    this.turnSm += (turnTarget - this.turnSm) * (1 - Math.exp(-12 * dt));

    const effLoad = clamp01(absThr + Math.abs(pivotSurge) * 0.06 + this.startFlare * 0.1);
    this.loadSm += (effLoad - this.loadSm) * (1 - Math.exp(-8 * dt));

    const purityTarget = coreResonancePurity(s.coreSpec);
    this.purity += (purityTarget - this.purity) * (1 - Math.exp(-12 * dt));
    // 动力 P(x) 同时影响核心共鸣的饱满度（峰值功率高 → 共鸣更有力）
    const pNorm = clamp01((corePower(s.coreSpec) - 0.32) / 0.62);
    this.powerNormSm += (pNorm - this.powerNormSm) * (1 - Math.exp(-10 * dt));
  }

  processBlock(outL: Float32Array, outR: Float32Array, offset = 0, count = outL.length): void {
    const sr = this.sampleRate;
    const t = this.t;
    const end = Math.min(outL.length, offset + count);

    for (let n = offset; n < end; n++) {
      // 每样本计时器推进
      if (this.cranking) {
        this.crankElapsed += 1 / sr;
        if (this.crankElapsed >= this.crankSec) {
          this.cranking = false;
          this.startFlare = 1;
          this.engineActive = 1;
        }
      }
      this.startFlare *= Math.exp(-1 / (0.38 * sr));
      this.pivotTimer = Math.max(0, this.pivotTimer - 1 / sr);
      this.speedDip *= Math.exp(-1 / (0.22 * sr));
      this.actionGlow *= Math.exp(-1 / (0.18 * sr));

      if (this.controlCounter <= 0) {
        this.updateControl(32 / sr);
        this.controlCounter = 32;
        const cutoff = (t.engineLpBase + t.engineLpSpan * this.rpm) * (1 - 0.16 * (this.state.armorLevel / 2));
        this.engineLp.set('lowpass', cutoff, 0.8);
      }
      this.controlCounter--;

      const load = clamp01(this.loadSm * 0.7 + this.rpm * 0.3);
      const runningGain = this.rpm > 0.001 ? clamp01(this.rpm / 0.1) : 0;

      /* 1. 动力源层（主体）：双排气组点火脉冲 + 基频/半阶低频，纯周期谐波、无噪声层 */
      let engL = 0;
      let engR = 0;
      if (this.layers.engine && runningGain > 0) {
        const fireHz = lerp(t.engineIdleHz, t.engineFullHz, this.rpm);
        const jitter = 1 + 0.012 * Math.sin(this.timeSec * 39.3) * (this.id === 'heavy-tank' ? 2.2 : 1);
        this.engPhase = (this.engPhase + (fireHz * jitter) / sr) % 1;
        this.engPhaseB = (this.engPhaseB + (fireHz * jitter * 1.006) / sr) % 1;
        const phA = this.engPhase;
        const phB = this.engPhaseB;
        const strokePow = this.id === 'heavy-tank' ? 1.4 : this.id === 'medium-tank' ? 2.6 : 1.5;
        const strokeA = Math.pow(0.5 + 0.5 * readSine(phA - 0.25), strokePow);
        const strokeB = Math.pow(0.5 + 0.5 * readSine(phB - 0.25), strokePow);
        const softA = readTable(this.softTable, phA);
        const softB = readTable(this.softTable, phB);
        const waveA = softA * (1 - load) + readTable(this.hardTable, phA) * load;
        const waveB = softB * (1 - load) + readTable(this.hardTable, phB) * load;

        // 基频正弦打底 + 半阶低频隆隆（柴油机“突突”起伏；电驱 lopeGain = 0）
        const sub = readSine(phA) * 0.3 + (t.lopeGain > 0 ? readSine(phA * 0.5) * t.lopeGain : 0);

        let raw = waveA * (0.5 + 0.95 * strokeA) * 0.56 + waveB * (0.5 + 0.95 * strokeB) * 0.44 + sub * 0.5;
        if (t.turboRatio > 0) {
          this.turboPhase = (this.turboPhase + (fireHz * t.turboRatio) / sr) % 1;
          raw += readSine(this.turboPhase) * t.turboGain * (0.2 + 0.8 * load) * 2.5;
        }

        // 起动机拖动：低频脉动（柔和正弦，无齿轮金属敲击）
        if (this.cranking) {
          const crankHz = this.id === 'armored-car' ? 15 : this.id === 'light-tank' ? 9 : this.id === 'medium-tank' ? 5.8 : 3.4;
          const chug = Math.pow(0.5 + 0.5 * readSine(crankHz * this.crankElapsed), 3);
          this.starterPhase = (this.starterPhase + ((this.id === 'armored-car' ? 240 : 145) / sr)) % 1;
          raw += readSine(this.starterPhase) * chug * (this.id === 'heavy-tank' ? 0.55 : 0.42);
        }

        const lp = this.engineLp.process(raw);
        const rasp = this.engineRasp.process(raw) * t.engineRaspGain * (0.5 + load);
        const engEnv = t.engineGain * (0.5 + 0.8 * load) * runningGain * this.engineActive;
        const engMono = this.engineHp.process(lp + rasp) * engEnv;
        // 左右排气组微失谐带来的轻微立体声宽度（低次谐波，保持干净）
        const spread = (softA - softB) * t.bankSpread * engEnv;
        engL = engMono + spread;
        engR = engMono - spread;
      }

      /* 2. 行进滚动低鸣层（纯低频正弦，无随机噪声、无周期性敲击或金属模态） */
      let bedL = 0;
      let bedR = 0;
      if (this.layers.motion) {
        const armor01 = this.state.armorLevel / 2;
        // 滚动低鸣主要跟实际行驶速度走；原地差速转向只带入很小比例的履带滚动声
        const travel = Math.abs(this.state.speed);
        const spL = Math.min(1.2, travel + 0.06 * Math.abs(this.speedL - this.state.speed));
        const spR = Math.min(1.2, travel + 0.06 * Math.abs(this.speedR - this.state.speed));
        bedL = this.bedL.render(spL, armor01);
        bedR = this.bedR.render(spR, armor01);
      }

      /* 3. 核心共鸣层（与四峰共振严格联动） */
      let coreSig = 0;
      if (this.layers.core) {
        const v = this.purity;
        const f0 = this.spec.coreBaseHz * (1 + 0.035 * Math.min(1, Math.abs(this.state.speed)));
        this.cPhase1 = (this.cPhase1 + f0 / sr) % 1;
        this.cPhase2 = (this.cPhase2 + (f0 * (1.5 + (1 - v) * 0.03)) / sr) % 1;
        this.cPhase3 = (this.cPhase3 + (f0 * (2 + (1 - v) * 0.018)) / sr) % 1;
        this.lfoPhase = (this.lfoPhase + (this.spec.corePulseHz * (0.8 + 0.25 * v)) / sr) % 1;
        const breath = 0.78 + 0.22 * readSine(this.lfoPhase);
        const coreVol = (0.024 + 0.08 * v) * breath * (0.82 + 0.36 * this.powerNormSm) * (this.cranking ? 0.35 : 1);
        const hum =
          readSine(this.cPhase1) * 0.65 +
          readSine(this.cPhase2) * (0.28 + 0.14 * v) +
          readSine(this.cPhase3) * 0.16 * v;
        const sub = this.id === 'heavy-tank' ? readSine(this.lfoPhase) * readSine(this.cPhase1) * 0.28 : 0;
        coreSig = (hum + sub) * coreVol;
      }

      let mixL = engL + coreSig + bedL;
      let mixR = engR + coreSig + bedR;

      const fx = this.fx.mixAt(this.sampleCursor, this.fxOut);
      mixL += fx[0];
      mixR += fx[1];

      mixL = this.outHpL.process(mixL) * this.masterGain;
      mixR = this.outHpR.process(mixR) * this.masterGain;

      outL[n] = Math.tanh(mixL * 1.15) * 0.85;
      outR[n] = Math.tanh(mixR * 1.15) * 0.85;

      this.sampleCursor++;
      this.timeSec += 1 / sr;
    }
  }

  /** 读取合成器当前内部平滑状态（用于预览动画与声音严格同步） */
  getTelemetry(): SynthTelemetry {
    let phaseLabel = '怠速';
    if (this.cranking) phaseLabel = '起动机拖动';
    else if (!this.state.running && this.rpm < 0.02) phaseLabel = '已熄火';
    else if (!this.state.running) phaseLabel = '惯性滑行';
    else if (this.pivotTimer > 0 || Math.abs(this.turnSm) > 0.45) phaseLabel = '差速转向';
    else if (Math.abs(this.speedL) > 0.15 || Math.abs(this.speedR) > 0.15) phaseLabel = this.loadSm > 0.72 ? '加速行驶' : '匀速巡航';
    return {
      rpm: this.rpm,
      speedL: this.speedL,
      speedR: this.speedR,
      speed: (this.speedL + this.speedR) * 0.5,
      turn: this.turnSm,
      purity: this.purity,
      coreSpec: this.state.coreSpec,
      phaseLabel: this.actionGlow > 0.25 ? '越障冲击' : phaseLabel,
    };
  }
}

/** 完整机动演示的默认时长（秒） */
export const MANEUVER_DURATION = 5.8;

export interface ManeuverFrame {
  time: number;
  phase: string;
  state: ChassisMotionState;
  /** 在该帧应触发的一次性动作（仅离散触发点非空） */
  actions: ChassisActionSound[];
}

/**
 * 机动演示时间线：启动 → 加速 → 巡航转向 → 越障 → 制动滑行 → 停车熄火
 * 实时试听与离线烘焙共用同一函数（在渲染器中按采样点精确触发动作）。
 */
export const MANEUVER_START_AT = 0.18;
export const MANEUVER_BUMP_AT = 3.35;
export const MANEUVER_STOP_AT = 4.55;

export function getManeuverStateAt(id: ChassisSoundId, time: number): ManeuverFrame {
  const spec = CHASSIS_SOUND_SPECS[id];
  const t = Math.max(0, time);
  const u = t - MANEUVER_START_AT;
  const accelTau = id === 'armored-car' ? 0.45 : id === 'light-tank' ? 0.52 : id === 'medium-tank' ? 0.72 : 1.15;
  const coastTau = COAST_TAU[id] * 2.4;

  let speed = 0;
  let throttle = 0;
  let turn = 0;
  let phase = '待命';

  if (u < 0) {
    phase = '启动前';
  } else if (t < 1.95) {
    // 起步加速：油门推满，速度按一阶惯性爬升
    const rampIn = clamp01((u - 0.12) / 0.32);
    throttle = lerp(0.18, 1.0, rampIn);
    speed = 0.96 * (1 - Math.exp(-Math.max(0, u - 0.15) / accelTau));
    phase = '起步加速';
  } else if (t < MANEUVER_BUMP_AT - 0.15) {
    // 匀速巡航 + 向右转向再回正
    throttle = 0.74;
    const turnIn = clamp01((t - 2.05) / 0.32);
    const turnOut = clamp01((t - 2.85) / 0.32);
    turn = 0.62 * turnIn * (1 - turnOut);
    speed = 0.86 + 0.05 * (1 - Math.abs(turn));
    phase = turn > 0.08 ? '差速转向巡航' : '匀速巡航';
  } else if (t < MANEUVER_STOP_AT - 0.35) {
    // 回正后遇障碍冲击，短暂顿挫再恢复（冲击速度凹陷由 triggerAction('bump') 内部 speedDip 叠加）
    throttle = 0.82;
    speed = 0.86 * Math.exp(-Math.max(0, t - (MANEUVER_BUMP_AT - 0.15)) / 2.5);
    phase = '越障通过';
  } else if (t < MANEUVER_STOP_AT) {
    // 松油门制动
    throttle = 0.06;
    speed = 0.55 * Math.exp(-(t - (MANEUVER_STOP_AT - 0.35)) / coastTau) + 0.12;
    phase = '减速制动';
  } else {
    // 停车熄火后惯性滑行归零
    throttle = 0;
    const dtStop = t - MANEUVER_STOP_AT;
    speed = 0.24 * Math.exp(-dtStop / (COAST_TAU[id] * 0.9));
    phase = dtStop < 1.1 ? '停车熄火' : '余振静止';
  }

  const actions: ChassisActionSound[] = [];
  if (Math.abs(t - MANEUVER_START_AT) < 1e-6) actions.push('start');
  if (Math.abs(t - MANEUVER_BUMP_AT) < 1e-6) actions.push('bump');
  if (Math.abs(t - MANEUVER_STOP_AT) < 1e-6) actions.push('stop');

  return {
    time: t,
    phase,
    actions,
    state: {
      running: u >= 0 && t < MANEUVER_STOP_AT,
      throttle,
      speed,
      turn,
      coreSpec: spec.peakCoreSpec,
      armorLevel: 0,
    },
  };
}

/** 供实时演示调度的分段触发时刻表（秒） */
export function getManeuverEvents(): Array<{ time: number; action: ChassisActionSound }> {
  return [
    { time: MANEUVER_START_AT, action: 'start' },
    { time: MANEUVER_BUMP_AT, action: 'bump' },
    { time: MANEUVER_STOP_AT, action: 'stop' },
  ];
}

/* ───────────────────────── 离线渲染器（Node / 浏览器通用） ───────────────────────── */

function mixTwo(a: Float32Array, b: Float32Array, crossfadeLen: number, out: Float32Array): void {
  const n = out.length;
  for (let i = 0; i < n; i++) {
    if (i < crossfadeLen) {
      const w = i / crossfadeLen;
      out[i] = a[i] * w + b[i] * (1 - w);
    } else {
      out[i] = a[i];
    }
  }
}

export interface RenderLoopOptions {
  sampleRate?: number;
  duration?: number;
  state?: Partial<ChassisMotionState>;
  layers?: Partial<SynthLayers>;
}

/** 渲染无缝循环（首尾通过尾-头交叉淡化做到采样级连续，零爆音） */
export function renderChassisLoop(id: ChassisSoundId, options: RenderLoopOptions = {}): RenderedAudio {
  const sampleRate = options.sampleRate ?? CHASSIS_AUDIO_SAMPLE_RATE;
  const duration = options.duration ?? 2.0;
  const n = Math.round(duration * sampleRate);
  const f = Math.round(0.12 * sampleRate);
  const warm = Math.round(0.6 * sampleRate);

  const synth = new ChassisDriveSynth(
    id,
    sampleRate,
    {
      running: true,
      throttle: 0.65,
      speed: 0.65,
      turn: 0,
      coreSpec: CHASSIS_SOUND_SPECS[id].peakCoreSpec,
      armorLevel: 0,
      ...options.state,
    },
    options.layers,
  );

  const totalRaw = warm + n + f;
  const rawL = new Float32Array(totalRaw);
  const rawR = new Float32Array(totalRaw);
  synth.processBlock(rawL, rawR, 0, totalRaw);

  const tailL = rawL.subarray(warm, warm + n);
  const tailR = rawR.subarray(warm, warm + n);
  // 交叠来源：raw[N + i]（即数组下标 warm + n + i）
  const overlapL = rawL.subarray(warm + n, warm + n + f);
  const overlapR = rawR.subarray(warm + n, warm + n + f);

  const left = new Float32Array(n);
  const right = new Float32Array(n);
  left.set(tailL);
  right.set(tailR);
  // 把前 f 个样本与循环尾之后的延续片段交叉淡化：out[0]=overlap[0]=raw[N]，out[N-1]=raw[N-1] → 无缝
  const headL = left.slice(0, f);
  const headR = right.slice(0, f);
  mixTwo(headL, overlapL, f, headL);
  mixTwo(headR, overlapR, f, headR);
  left.set(headL, 0);
  right.set(headR, 0);

  return { left, right, sampleRate, duration };
}

function finalizeOneShot(left: Float32Array, right: Float32Array, sampleRate: number, fadeInSec: number, fadeOutSec: number, targetPeak: number): RenderedAudio {
  const n = left.length;
  const fi = Math.max(1, Math.round(fadeInSec * sampleRate));
  const fo = Math.max(1, Math.round(fadeOutSec * sampleRate));
  let peak = 0;
  for (let i = 0; i < n; i++) {
    let g = 1;
    if (i < fi) g = i / fi;
    else if (i > n - fo) g = Math.max(0, (n - 1 - i) / fo);
    left[i] *= g;
    right[i] *= g;
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  if (peak > 1e-6) {
    const scale = targetPeak / peak;
    for (let i = 0; i < n; i++) {
      left[i] *= scale;
      right[i] *= scale;
    }
  }
  return { left, right, sampleRate, duration: n / sampleRate };
}

/** 渲染动作一次性音效（启动 / 停车 / 原地转向 / 越障 / 反向换挡） */
export function renderChassisAction(id: ChassisSoundId, action: ChassisActionSound, sampleRate: number = CHASSIS_AUDIO_SAMPLE_RATE): RenderedAudio {
  const spec = CHASSIS_SOUND_SPECS[id];
  const duration = spec.actionDurations[action];
  const n = Math.round(duration * sampleRate);
  const left = new Float32Array(n);
  const right = new Float32Array(n);

  const initial: Partial<ChassisMotionState> =
    action === 'start'
      ? { running: false, throttle: 0, speed: 0, turn: 0 }
      : action === 'stop'
        ? { running: true, throttle: 0.72, speed: 0.66, turn: 0 }
        : action === 'pivot'
          ? { running: true, throttle: 0.3, speed: 0.03, turn: 0 }
          : action === 'shift'
            ? { running: true, throttle: 0.4, speed: 0.58, turn: 0 }
            : { running: true, throttle: 0.62, speed: 0.58, turn: 0.06 };

  const synth = new ChassisDriveSynth(id, sampleRate, { coreSpec: spec.peakCoreSpec, ...initial });
  const pre = synth.sampleRate * (action === 'start' ? 0.05 : 0.7);
  const warmL = new Float32Array(pre);
  const warmR = new Float32Array(pre);
  synth.processBlock(warmL, warmR, 0, pre);

  synth.triggerAction(action, 1);

  // 分块推进：stop / pivot / shift 过程中叠加宏观油门/速度曲线，其余保持内部惯性
  const block = 128;
  for (let off = 0; off < n; off += block) {
    const cnt = Math.min(block, n - off);
    const t = off / sampleRate;
    if (action === 'stop') {
      const speed = 0.66 * Math.exp(-t / COAST_TAU[id]);
      synth.setState({ speed, throttle: 0, running: false });
    } else if (action === 'pivot') {
      const u = t / duration;
      const th = 0.32 + 0.55 * Math.sin(Math.PI * clamp01(u));
      synth.setState({ throttle: th });
    } else if (action === 'shift') {
      // 换向时松开原方向油门：速度与油门同步下沉，让接合回弹听起来是从动力恢复中接住
      synth.setState({ speed: 0.58 * Math.exp(-t / 0.42), throttle: 0.26 });
    }
    synth.processBlock(left, right, off, cnt);
  }

  return finalizeOneShot(left, right, sampleRate, 0.004, Math.min(0.22, duration * 0.25), 0.85);
}

/** 渲染完整机动演示片段（启动→加速→转向巡航→越障→制动→熄火滑行） */
export function renderChassisManeuver(id: ChassisSoundId, sampleRate: number = CHASSIS_AUDIO_SAMPLE_RATE, duration: number = MANEUVER_DURATION): RenderedAudio {
  const n = Math.round(duration * sampleRate);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const synth = new ChassisDriveSynth(id, sampleRate, {
    running: false,
    throttle: 0,
    speed: 0,
    turn: 0,
    coreSpec: CHASSIS_SOUND_SPECS[id].peakCoreSpec,
    armorLevel: 0,
  });

  const block = 64;
  let nextEventIdx = 0;
  const events = getManeuverEvents();
  for (let off = 0; off < n; off += block) {
    const cnt = Math.min(block, n - off);
    const t = off / sampleRate;
    while (nextEventIdx < events.length && events[nextEventIdx].time <= t + 1e-9) {
      synth.triggerAction(events[nextEventIdx].action);
      nextEventIdx++;
    }
    const frame = getManeuverStateAt(id, t);
    synth.setState({
      // running 直接由时间线精确控制（start 触发时会置 true，stop 触发时会置 false）
      running: t >= MANEUVER_START_AT && t < MANEUVER_STOP_AT,
      throttle: frame.state.throttle,
      speed: frame.state.speed,
      turn: frame.state.turn,
      coreSpec: frame.state.coreSpec,
    });
    synth.processBlock(left, right, off, cnt);
  }

  return finalizeOneShot(left, right, sampleRate, 0.01, 0.28, 0.86);
}

/* ───────────────────────── WAV 编码与分析 ───────────────────────── */

/** 编码为 16-bit PCM 立体声 WAV（RIFF） */
export function encodeWav16(audio: Pick<RenderedAudio, 'left' | 'right' | 'sampleRate'>): Uint8Array {
  const { left, right, sampleRate } = audio;
  const n = left.length;
  const dataBytes = n * 2 * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 2, true); // channels = 2
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true); // byte rate
  view.setUint16(32, 4, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < n; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(offset, Math.round(l * 32767), true);
    view.setInt16(offset + 2, Math.round(r * 32767), true);
    offset += 4;
  }
  return new Uint8Array(buffer);
}

export interface AudioStats {
  peak: number;
  rms: number;
  /** 左右声道相关系数（越接近 1 越接近单声道，越小说明左右差异/声场越明显） */
  stereoCorrelation: number;
  /** 循环接缝处跳变与接缝邻域平均步长之比（≈1 说明无咔哒爆音） */
  seamJumpRatio: number;
}

export function analyzeAudio(audio: Pick<RenderedAudio, 'left' | 'right'>): AudioStats {
  const { left, right } = audio;
  const n = left.length;
  let peak = 0;
  let sumSq = 0;
  let sumLL = 0;
  let sumRR = 0;
  let sumLR = 0;
  for (let i = 0; i < n; i++) {
    const l = left[i];
    const r = right[i];
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
    sumSq += (l * l + r * r) * 0.5;
    sumLL += l * l;
    sumRR += r * r;
    sumLR += l * r;
  }
  // 接缝跳变 vs 全局导数 RMS：无缝循环中接缝两侧本来就是相邻样本，比值应在 1 附近（远小于 2）
  const seam = Math.hypot(left[0] - left[n - 1], right[0] - right[n - 1]) / Math.SQRT2;
  let sumStepSq = 0;
  for (let i = 1; i < n; i++) {
    sumStepSq += ((left[i] - left[i - 1]) ** 2 + (right[i] - right[i - 1]) ** 2) * 0.5;
  }
  const localMeanStep = Math.sqrt(sumStepSq / Math.max(1, n - 1));
  const corr = sumLL > 0 && sumRR > 0 ? sumLR / Math.sqrt(sumLL * sumRR) : 1;
  return {
    peak: Number(peak.toFixed(4)),
    rms: Number(Math.sqrt(sumSq / Math.max(1, n)).toFixed(4)),
    stereoCorrelation: Number(corr.toFixed(4)),
    seamJumpRatio: Number((seam / Math.max(1e-6, localMeanStep)).toFixed(3)),
  };
}

/** 低频占比估计（一阶低通 200 Hz 分频能量占比），用于验证重坦低频显著多于轻底盘 */
export function lowBandEnergyRatio(audio: Pick<RenderedAudio, 'left' | 'right'>, sampleRate: number, cutoffHz = 200): number {
  const { left, right } = audio;
  const n = left.length;
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const dt = 1 / sampleRate;
  const alpha = dt / (rc + dt);
  let lpL = 0;
  let lpR = 0;
  let lowE = 0;
  let totalE = 0;
  for (let i = 0; i < n; i++) {
    lpL += alpha * (left[i] - lpL);
    lpR += alpha * (right[i] - lpR);
    lowE += (lpL * lpL + lpR * lpR) * 0.5;
    totalE += (left[i] * left[i] + right[i] * right[i]) * 0.5;
  }
  return totalE > 0 ? lowE / totalE : 0;
}

