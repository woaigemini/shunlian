/**
 * 坦克受击与核心殉爆音效合成模块（纯 TypeScript 程序化声学模型，无 DOM 依赖）
 *
 * 覆盖坦克在战斗中两类关键反馈声音，延续「精密沙盘 (Precision Sandbox)」声学体系——
 * 干净、有材质层次、绝不糊成一片噪音：
 *
 * 1. 受击（hitTank / hitDetector / blastHit）：
 *    - 未击穿 / 跳弹 hit-deflect（0.5s）：陶瓷复合装甲高频脆点 + 高模态金属陶瓷跳弹「锵—」
 *      + 跳飞下滑音 + 二次碎片轻响；冷色、短促、清亮（比基地重甲 118/236/470Hz 模态更高更脆）。
 *    - 击穿 hit-penetrate（0.65–1.1s，随伤害缩放）：破甲脆裂 → 主爆轰闷击与次低频下潜
 *      → 破口燃气射流噪声 → 车体舱腔模态（148/296/566/1080/1860Hz）→ 结构应力呻吟 → 装甲碎片；
 *      重炮击穿额外叠加车体深共鸣与金属余振。
 *    - 殉爆冲击波 hit-blast（0.95s）：邻近坦克核心殉爆的冲击波拍击车体——低频闷击 + 薄板模态震颤
 *      + 左右去相关气浪 + 零件散落，用于 blastHit 事件。
 *
 * 2. 核心殉爆 explode（2.3–3.1s，随核心能量 E = 20 + 80x 缩放）：
 *    起爆点火脆裂 → 主爆轰（低频下潜 + 次低频体）→ 中频燃气爆体 → 车体薄板 / 座圈 / 发动机舱模态
 *    → 立体声去相关冲击波 → 2–4 次弹药二次殉爆（cook-off，随强度增加）→ 残骸碎片散落
 *    → 烟尘余烬低频尾音。与既有 outcomeAudio「基地摧毁爆炸」（6.0s）分工：本素材是坦克级殉爆，
 *    更短、更集中、带弹药二次殉爆细节，不抢占基地终局音。
 *
 * 同一套离线渲染函数同时用于：Node 烘焙 WAV（scripts/bake-tank-combat-audio.mjs）与浏览器试听 / 游戏播放
 * （tankCombatAudioPlayer.ts）；全部随机量来自固定种子 PRNG，逐采样可复现。
 */

import type { WeaponKind } from '../weapons/types';

export const TANK_COMBAT_SAMPLE_RATE = 44100;

/** 未击穿 / 跳弹受击时长（秒） */
export const TANK_HIT_DEFLECT_DURATION = 0.5;
/** 殉爆冲击波拍击车体时长（秒） */
export const TANK_HIT_BLAST_DURATION = 0.95;
/** 击穿受击时长区间（秒）：0.65 + 0.45·k，k = clamp(damage / 520) */
export const TANK_HIT_PENETRATE_MIN_DURATION = 0.65;
export const TANK_HIT_PENETRATE_MAX_DURATION = 1.1;
/** 武器目录重炮单发伤害（src/weapons/catalog.ts heavy-cannon damage = 520）：击穿强度归一化基准 */
export const TANK_HIT_MAX_DAMAGE = 520;
/** 核心能量范围（src/chassis/coreExplosion.ts CORE_ENERGY_PARAMS：E = 20 + 80x，x ∈ [0,1]） */
export const TANK_CORE_ENERGY_MIN = 20;
export const TANK_CORE_ENERGY_MAX = 100;
/** 核心殉爆时长区间（秒）：2.3 + 0.8·k */
export const TANK_EXPLOSION_MIN_DURATION = 2.3;
export const TANK_EXPLOSION_MAX_DURATION = 3.1;
/** 烘焙用代表性核心能量：轻坦 / 重坦 */
export const TANK_EXPLOSION_LIGHT_CORE_ENERGY = 30;
export const TANK_EXPLOSION_HEAVY_CORE_ENERGY = 100;
/** 全流程演示总时长（秒）：最后一次殉爆 2.3s 起播 + 3.1s 重坦殉爆 */
export const TANK_COMBAT_DEMO_DURATION = 5.4;

export interface RenderedTankCombatAudio {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
}

/* ───────────────────────── 素材索引与设计说明 ───────────────────────── */

export type TankCombatClipKind =
  | 'hit-deflect'
  | 'hit-penetrate-light'
  | 'hit-penetrate-heavy'
  | 'hit-blast'
  | 'explosion-light'
  | 'explosion-heavy'
  | 'demo';

export interface TankCombatClipInfo {
  readonly kind: TankCombatClipKind;
  readonly label: string;
  readonly file: string;
  readonly loop: boolean;
  /** 该素材由哪条游戏规则 / 事件驱动 */
  readonly drivenBy: string;
  /** 声学设计一句话 */
  readonly note: string;
}

export const TANK_COMBAT_CLIP_ORDER: readonly TankCombatClipKind[] = [
  'hit-deflect',
  'hit-penetrate-light',
  'hit-penetrate-heavy',
  'hit-blast',
  'explosion-light',
  'explosion-heavy',
  'demo',
];

export const TANK_COMBAT_CLIP_INFO: Readonly<Record<TankCombatClipKind, TankCombatClipInfo>> = Object.freeze({
  'hit-deflect': {
    kind: 'hit-deflect',
    label: '受击 · 未击穿跳弹',
    file: 'tank-hit-deflect.wav',
    loop: false,
    drivenBy: 'hitTank 事件（damage = 0 / 未击穿）',
    note: '陶瓷复合装甲高频脆点 + 高模态跳弹「锵—」+ 跳飞下滑音 + 二次碎片轻响',
  },
  'hit-penetrate-light': {
    kind: 'hit-penetrate-light',
    label: '受击 · 轻击穿（轻炮 -95）',
    file: 'tank-hit-penetrate-light.wav',
    loop: false,
    drivenBy: 'hitTank 事件（damage = 95，轻炮）',
    note: '破甲脆裂 + 车体舱腔闷击 + 射流噪声 + 少量装甲碎片',
  },
  'hit-penetrate-heavy': {
    kind: 'hit-penetrate-heavy',
    label: '受击 · 重击穿（重炮 -460）',
    file: 'tank-hit-penetrate-heavy.wav',
    loop: false,
    drivenBy: 'hitTank 事件（damage = 460，重炮）',
    note: '深潜低频闷爆 + 车体模态余振 + 结构应力呻吟 + 密集碎片',
  },
  'hit-blast': {
    kind: 'hit-blast',
    label: '受击 · 殉爆冲击波',
    file: 'tank-hit-blast.wav',
    loop: false,
    drivenBy: 'blastHit 事件（邻近坦克核心殉爆范围伤害）',
    note: '冲击波低频拍击 + 薄板模态震颤 + 立体声气浪 + 零件散落',
  },
  'explosion-light': {
    kind: 'explosion-light',
    label: '殉爆 · 轻坦核心（E 30）',
    file: 'tank-explosion-light.wav',
    loop: false,
    drivenBy: 'explode 事件（coreEnergy 30 / 轻坦核心）',
    note: '起爆脆裂 → 主爆轰 → 2 次弹药二次殉爆 → 残骸碎片 → 烟尘尾音',
  },
  'explosion-heavy': {
    kind: 'explosion-heavy',
    label: '殉爆 · 重坦核心（E 100）',
    file: 'tank-explosion-heavy.wav',
    loop: false,
    drivenBy: 'explode 事件（coreEnergy 100 / 重坦核心）',
    note: '更深主爆轰 + 4 次弹药二次殉爆 + 密集残骸碎片 + 更长低频尾音',
  },
  demo: {
    kind: 'demo',
    label: '坦克受击 → 殉爆全流程',
    file: 'tank-combat-demo.wav',
    loop: false,
    drivenBy: '跳弹 → 轻击穿 → 冲击波 → 重击穿 → 重坦殉爆（5.4s）',
    note: '按游戏内事件顺序还原坦克交火受击与核心殉爆的完整听感',
  },
});

/** 全流程演示实际用到的 5 类事件（与 TANK_COMBAT_DEMO_EVENTS 一一对应） */
export type TankCombatDemoKind =
  | 'hit-deflect'
  | 'hit-penetrate-light'
  | 'hit-penetrate-heavy'
  | 'hit-blast'
  | 'explosion-heavy';

export interface TankCombatDemoEvent {
  readonly t: number;
  readonly kind: TankCombatDemoKind;
  readonly label: string;
  readonly gain: number;
}

export const TANK_COMBAT_DEMO_EVENTS: readonly TankCombatDemoEvent[] = Object.freeze([
  { t: 0, kind: 'hit-deflect', label: '未击穿跳弹', gain: 0.82 },
  { t: 0.42, kind: 'hit-penetrate-light', label: '轻击穿 -95', gain: 0.8 },
  { t: 0.88, kind: 'hit-blast', label: '殉爆冲击波', gain: 0.76 },
  { t: 1.42, kind: 'hit-penetrate-heavy', label: '重击穿 -460', gain: 0.9 },
  { t: 2.3, kind: 'explosion-heavy', label: '重坦核心殉爆', gain: 0.96 },
]);

/* ───────────────────────── 基础 DSP 原语（自包含，零外部依赖） ───────────────────────── */

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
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

/** 峰值校准的双极点模态共振器（单位冲激峰值输出严格为 1） */
class Resonator {
  private readonly c1: number;
  private readonly c2: number;
  private readonly inScale: number;
  private y1 = 0;
  private y2 = 0;

  constructor(freq: number, tau: number, sr: number) {
    const r = Math.exp(-1 / Math.max(1e-5, tau * sr));
    const f = clamp(freq, 25, sr * 0.42);
    const w = (2 * Math.PI * f) / sr;
    this.c1 = 2 * r * Math.cos(w);
    this.c2 = -r * r;
    let y1 = 0;
    let y2 = 0;
    let peak = 0;
    const checkLen = Math.min(6000, Math.ceil(tau * sr * 1.6), Math.ceil((sr / f) * 5));
    for (let n = 0; n < checkLen; n++) {
      const y = (n === 0 ? 1 : 0) + this.c1 * y1 + this.c2 * y2;
      y2 = y1;
      y1 = y;
      if (Math.abs(y) > peak) peak = Math.abs(y);
    }
    this.inScale = peak > 0 ? 1 / peak : 1;
  }

  process(x: number): number {
    const y = this.inScale * x + this.c1 * this.y1 + this.c2 * this.y2;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

class ModalBank {
  private readonly modes: Resonator[];
  private readonly weights: number[];

  constructor(defs: ReadonlyArray<{ f: number; tau: number; w: number }>, sr: number) {
    this.modes = defs.map((d) => new Resonator(d.f, d.tau, sr));
    this.weights = defs.map((d) => d.w);
  }

  process(x: number): number {
    let s = 0;
    for (let i = 0; i < this.modes.length; i++) s += this.modes[i].process(x) * this.weights[i];
    return s;
  }
}

interface FxVoice {
  startSample: number;
  lengthSamples: number;
  panL: number;
  panR: number;
  tick: (k: number) => number;
}

/** 等功率声像：pan = 0 时左右均为 1，±1 时完全偏向一侧（受击 / 殉爆需要比基地防御更宽的立体声场） */
function panGains(pan: number): [number, number] {
  const p = clamp(pan, -1, 1);
  const angle = (p + 1) * Math.PI * 0.25;
  return [Math.cos(angle) * Math.SQRT2, Math.sin(angle) * Math.SQRT2];
}

interface BeepOptions {
  attack?: number;
  release?: number;
  /** 0 或省略表示持续音；大于 0 时叠加指数衰减（跳飞余音 / 金属鸣响） */
  decayTau?: number;
  harmonic2?: number;
  harmonic3?: number;
}

/** 瞬态声音事件池：所有坦克受击 / 殉爆声音都由精确排程的物理子事件叠加而成 */
class FxPool {
  private voices: FxVoice[] = [];

  /** 单样本冲激 + 微量砂砾激励金属 / 陶瓷模态组（峰值可控） */
  clank(
    startSample: number,
    sr: number,
    modes: ReadonlyArray<{ f: number; tau: number; w: number }>,
    amp: number,
    pan = 0,
    seed = 1,
    burstSec = 0.002,
  ): void {
    let maxTau = 0.01;
    for (const m of modes) maxTau = Math.max(maxTau, m.tau);
    const bank = new ModalBank(modes, sr);
    const rng = mulberry32(seed ^ startSample);
    const burstN = Math.max(1, Math.round(burstSec * sr));
    const [panL, panR] = panGains(pan);
    this.voices.push({
      startSample,
      lengthSamples: Math.max(32, Math.ceil(maxTau * 7 * sr)),
      panL,
      panR,
      tick: (k) => {
        if (k >= burstN) {
          return bank.process(0);
        }
        const u = 1 - k / burstN;
        const ex = k === 0 ? amp : amp * 0.2 * u * u * (rng() * 2 - 1);
        return bank.process(ex);
      },
    });
  }

  /** 滑频阻尼正弦（低频闷击、次低频下潜、弹药二次殉爆体） */
  tone(
    startSample: number,
    sr: number,
    f0: number,
    f1: number,
    sweepSec: number,
    tau: number,
    amp: number,
    pan = 0,
  ): void {
    let phase = 0;
    const [panL, panR] = panGains(pan);
    this.voices.push({
      startSample,
      lengthSamples: Math.max(16, Math.ceil(tau * 7.5 * sr)),
      panL,
      panR,
      tick: (k) => {
        const t = k / sr;
        const f = lerp(f0, f1, clamp(t / Math.max(0.008, sweepSec), 0, 1));
        phase += f / sr;
        const att = Math.min(1, t / 0.0008);
        return Math.sin(2 * Math.PI * phase) * amp * att * Math.exp(-t / tau);
      },
    });
  }

  /**
   * 带通衰减噪声爆发：
   * - blast  点火 / 破甲 / 爆炸瞬态（快起 + 指数衰减）
   * - hiss   冲击波气浪（sin(πu) 先扬后抑）
   * - scrape 金属刮擦 / 结构应力（带 95Hz 抖动）
   * - rumble 烟尘 / 余震低频轰鸣（0.3s 渐起后指数衰减）
   */
  noise(
    startSample: number,
    sr: number,
    duration: number,
    freq: number,
    q: number,
    tau: number,
    amp: number,
    style: 'blast' | 'hiss' | 'scrape' | 'rumble',
    pan = 0,
    seed = 3,
    freqEnd?: number,
  ): void {
    const len = Math.max(16, Math.ceil(duration * sr));
    const bp = new Biquad(sr, 'bandpass', freq, q);
    const rng = mulberry32(seed + startSample * 7);
    const fEnd = freqEnd ?? freq;
    let comp = 1;
    const [panL, panR] = panGains(pan);
    this.voices.push({
      startSample,
      lengthSamples: len,
      panL,
      panR,
      tick: (k) => {
        const t = k / sr;
        const u = k / len;
        const fc = lerp(freq, fEnd, u);
        if (k % 64 === 0) {
          bp.set('bandpass', fc, q);
          comp = (amp * 0.42) / Math.max(0.02, 0.577 * Math.sqrt(fc / (q * sr)));
        }
        let env: number;
        if (style === 'blast') {
          env = Math.min(1, t / 0.0005) * Math.exp(-t / Math.max(0.001, tau));
        } else if (style === 'hiss') {
          env = Math.pow(Math.sin(Math.PI * u), 1.2);
        } else if (style === 'scrape') {
          env = Math.sin(Math.PI * Math.min(1, u * 1.05)) * (0.7 + 0.3 * Math.sin(t * 95));
        } else {
          const att = Math.min(1, t / 0.3);
          env = att * Math.exp(-Math.max(0, t - 0.3) / Math.max(0.05, tau));
        }
        return bp.process(rng() * 2 - 1) * env * comp;
      },
    });
  }

  /** 带起落包络的谐波电子 / 鸣响音（跳弹下滑跳飞音） */
  beep(
    startSample: number,
    sr: number,
    f0: number,
    f1: number,
    duration: number,
    amp: number,
    pan = 0,
    opts: BeepOptions = {},
  ): void {
    const attack = Math.max(0.0005, opts.attack ?? 0.004);
    const release = Math.max(0.001, opts.release ?? 0.02);
    const decayTau = opts.decayTau ?? 0;
    const h2 = opts.harmonic2 ?? 0;
    const h3 = opts.harmonic3 ?? 0;
    const len = Math.max(16, Math.ceil(duration * sr));
    let phase = 0;
    const [panL, panR] = panGains(pan);
    this.voices.push({
      startSample,
      lengthSamples: len,
      panL,
      panR,
      tick: (k) => {
        const t = k / sr;
        const f = lerp(f0, f1, clamp(t / Math.max(1e-4, duration), 0, 1));
        phase += f / sr;
        const att = Math.min(1, t / attack);
        const rel = Math.min(1, Math.max(0, (duration - t) / release));
        const dec = decayTau > 0 ? Math.exp(-t / decayTau) : 1;
        const w = 2 * Math.PI * phase;
        return (Math.sin(w) + h2 * Math.sin(2 * w) + h3 * Math.sin(3 * w)) * amp * att * rel * dec;
      },
    });
  }

  mixAt(n: number): [number, number] {
    let l = 0;
    let r = 0;
    const arr = this.voices;
    let w = 0;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      const k = n - v.startSample;
      if (k >= v.lengthSamples) continue;
      arr[w++] = v;
      if (k < 0) continue;
      const s = v.tick(k);
      l += s * v.panL;
      r += s * v.panR;
    }
    arr.length = w;
    return [l, r];
  }
}

function renderPool(pool: FxPool, duration: number, sampleRate: number, highpassHz = 24): RenderedTankCombatAudio {
  const n = Math.round(duration * sampleRate);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const hpL = new Biquad(sampleRate, 'highpass', highpassHz, 0.707);
  const hpR = new Biquad(sampleRate, 'highpass', highpassHz, 0.707);
  for (let i = 0; i < n; i++) {
    const [l, r] = pool.mixAt(i);
    left[i] = hpL.process(l);
    right[i] = hpR.process(r);
  }
  return { left, right, sampleRate, duration: n / sampleRate };
}

function normalizeTankCombatAudio(
  audio: RenderedTankCombatAudio,
  targetPeak: number,
  fadeInSec: number,
  fadeOutSec: number,
): RenderedTankCombatAudio {
  const { left, right, sampleRate } = audio;
  const n = left.length;
  const fi = fadeInSec > 0 ? Math.max(1, Math.round(fadeInSec * sampleRate)) : 0;
  const fo = fadeOutSec > 0 ? Math.max(1, Math.round(fadeOutSec * sampleRate)) : 0;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    let g = 1;
    if (fi > 0 && i < fi) g = i / fi;
    else if (fo > 0 && i >= n - fo) g = Math.max(0, (n - 1 - i) / fo);
    left[i] *= g;
    right[i] *= g;
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  if (peak > 1e-6) {
    const k = targetPeak / peak;
    for (let i = 0; i < n; i++) {
      left[i] *= k;
      right[i] *= k;
    }
  }
  audio.duration = n / sampleRate;
  return audio;
}

/* ───────────────────────── 1. 坦克受击（未击穿跳弹 / 击穿） ───────────────────────── */

export interface TankHitRenderOptions {
  sampleRate?: number;
  /** 是否击穿（false = 未击穿 / 跳弹） */
  penetrating?: boolean;
  /** 本次命中实际扣除的耐久（伤害值），用于缩放击穿强度，默认 180 */
  damage?: number;
  /** 命中来源武器（微调音色；机枪更脆、重炮补次低频与余振） */
  weaponId?: WeaponKind;
}

/** 击穿受击时长：随伤害线性增长（0.65s @ 0 → 1.1s @ 520） */
export function tankHitPenetrateDuration(damage: number): number {
  const d = Number.isFinite(damage) ? clamp(damage, 0, TANK_HIT_MAX_DAMAGE) : 180;
  const k = clamp(d / TANK_HIT_MAX_DAMAGE, 0, 1);
  return TANK_HIT_PENETRATE_MIN_DURATION + (TANK_HIT_PENETRATE_MAX_DURATION - TANK_HIT_PENETRATE_MIN_DURATION) * k;
}

/**
 * 坦克车体受击：未击穿为高模态金属陶瓷跳弹 + 下滑跳飞音；
 * 击穿为破甲脆裂 + 车体舱腔闷击 + 燃气射流 + 结构应力 + 装甲碎片（随伤害缩放）。
 */
export function renderTankHitClip(options: TankHitRenderOptions = {}): RenderedTankCombatAudio {
  const sr = options.sampleRate ?? TANK_COMBAT_SAMPLE_RATE;
  const penetrating = options.penetrating ?? false;
  if (!penetrating) return renderTankDeflectHit(sr, options.weaponId);
  return renderTankPenetrateHit(sr, options.damage ?? 180, options.weaponId);
}

function renderTankDeflectHit(sr: number, weaponId?: WeaponKind): RenderedTankCombatAudio {
  const duration = TANK_HIT_DEFLECT_DURATION;
  const bright = weaponId === 'machine-gun' ? 1.14 : weaponId === 'light-cannon' ? 1.06 : 1;
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);

  // 1. 撞击脆点：陶瓷复合装甲表面高频脆响
  pool.noise(0, sr, 0.045, 4700 * bright, 1.25, 0.007, 0.28, 'blast', -0.05, 7101);
  // 2. 高模态金属 / 陶瓷跳弹「锵—」（比基地重甲模态更高、更脆）
  pool.clank(
    0,
    sr,
    [
      { f: 1180 * bright, tau: 0.07, w: 0.5 },
      { f: 2120 * bright, tau: 0.052, w: 0.42 },
      { f: 3320 * bright, tau: 0.032, w: 0.3 },
      { f: 4820 * bright, tau: 0.018, w: 0.18 },
    ],
    0.54,
    -0.08,
    7102,
  );
  // 3. 车体薄板短促回弹闷点
  pool.tone(0, sr, 176, 104, 0.028, 0.04, 0.15, 0);
  // 4. 跳飞下滑音（弹头被厚甲弹开的尖锐余音）
  pool.beep(at(0.01), sr, 3550 * bright, 1650, 0.13, 0.14, 0.1, {
    attack: 0.006,
    release: 0.07,
    decayTau: 0.085,
    harmonic2: 0.09,
  });
  // 5. 装甲表面二次轻响（弹开后的碎片 / 弹头滚落）
  pool.clank(
    at(0.15),
    sr,
    [
      { f: 1620 * bright, tau: 0.022, w: 0.6 },
      { f: 2740 * bright, tau: 0.014, w: 0.4 },
    ],
    0.07,
    0.12,
    7103,
  );

  return normalizeTankCombatAudio(renderPool(pool, duration, sr), 0.78, 0.0004, 0.05);
}

function renderTankPenetrateHit(sr: number, damage: number, weaponId?: WeaponKind): RenderedTankCombatAudio {
  const dmg = Number.isFinite(damage) ? clamp(damage, 0, TANK_HIT_MAX_DAMAGE) : 180;
  const k = clamp(dmg / TANK_HIT_MAX_DAMAGE, 0.06, 1);
  const duration = tankHitPenetrateDuration(dmg);
  const heavy = weaponId === 'heavy-cannon' || k > 0.72;
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);

  // 1. 破甲脆裂：高速弹头撕开装甲
  pool.noise(0, sr, 0.05, 3300, 1.2, 0.007, 0.28, 'blast', -0.04, 7201);
  pool.noise(0, sr, 0.09, 1700, 0.9, 0.02, lerp(0.16, 0.26, k), 'blast', 0.02, 7202);
  // 2. 主爆轰闷击：低频冲击 + 次低频下潜
  pool.tone(0, sr, lerp(124, 70, k), lerp(56, 28, k), 0.05, lerp(0.09, 0.24, k), lerp(0.5, 0.95, k), 0);
  pool.tone(0, sr, 52, 21, 0.16, 0.38, 0.38 * k, 0);
  // 3. 破口燃气 / 射流噪声（进入车体的高压气体）
  pool.noise(0, sr, lerp(0.4, 0.85, k), lerp(480, 260, k), 0.9, lerp(0.09, 0.2, k), lerp(0.3, 0.56, k), 'blast', 0, 7203);
  // 4. 车体舱腔模态（比基地重甲高、更紧）
  pool.clank(
    0,
    sr,
    [
      { f: 148, tau: 0.14, w: 0.5 },
      { f: 296, tau: 0.1, w: 0.4 },
      { f: 566, tau: 0.058, w: 0.3 },
      { f: 1080, tau: 0.03, w: 0.18 },
      { f: 1620, tau: 0.016, w: 0.08 },
    ],
    lerp(0.3, 0.54, k),
    0,
    7204,
    0.0035,
  );
  // 5. 结构应力呻吟
  pool.noise(at(0.035), sr, 0.42, 168, 2.4, 0.12, lerp(0.05, 0.14, k), 'scrape', 0.04, 7205, 110);

  // 6. 装甲碎片 / 内部零件崩落清响（轻击穿 2 颗，重击穿 4 颗）
  const debris: ReadonlyArray<readonly [number, number, number]> = [
    [0.09, -0.2, 0.1],
    [0.17, 0.24, 0.085],
    [0.27, -0.12, 0.07],
    [0.4, 0.18, 0.055],
  ];
  for (let i = 0; i < debris.length; i++) {
    if (i > 1 && k < 0.45) continue;
    const [sec, pan, amp] = debris[i];
    pool.clank(
      at(sec * (0.72 + 0.5 * k)),
      sr,
      [
        { f: 420 + i * 90, tau: 0.04, w: 0.55 },
        { f: 820 + i * 120, tau: 0.024, w: 0.4 },
        { f: 1520 + i * 160, tau: 0.013, w: 0.25 },
      ],
      amp * Math.max(0.55, k),
      pan,
      7210 + i,
    );
  }

  // 7. 重炮击穿：额外车体深共鸣与更长的金属余振
  if (heavy) {
    pool.tone(at(0.02), sr, 62, 24, 0.2, 0.5, 0.36, 0);
    pool.noise(at(0.05), sr, 0.72, 120, 1.6, 0.26, 0.18, 'scrape', -0.05, 7220, 72);
    pool.clank(
      at(0.06),
      sr,
      [
        { f: 92, tau: 0.2, w: 0.6 },
        { f: 184, tau: 0.13, w: 0.4 },
      ],
      0.26,
      0,
      7221,
      0.004,
    );
  }

  return normalizeTankCombatAudio(renderPool(pool, duration, sr), 0.86, 0.0004, 0.1);
}

/* ───────────────────────── 2. 殉爆冲击波拍击车体（blastHit） ───────────────────────── */

export interface TankBlastHitRenderOptions {
  sampleRate?: number;
  /** 冲击波实际造成的伤害，用于缩放强度，默认 180 */
  damage?: number;
}

/** 邻近坦克核心殉爆的冲击波拍击车体：低频闷击 + 薄板模态震颤 + 立体声气浪 + 零件散落 */
export function renderTankBlastHitClip(options: TankBlastHitRenderOptions = {}): RenderedTankCombatAudio {
  const sr = options.sampleRate ?? TANK_COMBAT_SAMPLE_RATE;
  const duration = TANK_HIT_BLAST_DURATION;
  const dmg = Number.isFinite(options.damage) ? clamp(options.damage as number, 0, 520) : 180;
  const k = clamp(dmg / 420, 0.15, 1);
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);

  // 1. 冲击波闷击：低频拍打车体
  pool.tone(0, sr, lerp(94, 74, k), lerp(40, 26, k), 0.08, lerp(0.16, 0.26, k), lerp(0.7, 1.0, k), 0);
  pool.tone(0, sr, 50, 20, 0.2, 0.42, 0.4, 0);
  // 2. 冲击波气浪噪声（被空气与装甲过滤后的低沉爆风）
  pool.noise(0, sr, 0.7, lerp(300, 190, k), 0.75, lerp(0.12, 0.22, k), lerp(0.45, 0.68, k), 'blast', 0, 7301);
  // 3. 车体薄板被拍击的宽频模态震颤
  pool.clank(
    0,
    sr,
    [
      { f: 96, tau: 0.16, w: 0.5 },
      { f: 178, tau: 0.11, w: 0.42 },
      { f: 322, tau: 0.07, w: 0.32 },
      { f: 640, tau: 0.04, w: 0.22 },
      { f: 1180, tau: 0.022, w: 0.14 },
    ],
    0.34,
    0,
    7302,
    0.005,
  );
  // 4. 立体声冲击波铺展（左右去相关、等功率声像，形成包围感）
  pool.noise(0, sr, 0.72, 920, 0.65, 0.5, 0.24, 'hiss', -0.62, 7303, 380);
  pool.noise(0, sr, 0.72, 860, 0.65, 0.5, 0.24, 'hiss', 0.62, 7304, 350);
  // 4b. 低沉烟尘 / 余震尾音
  pool.noise(at(0.08), sr, duration - 0.18, 90, 0.7, 0.32, 0.2, 'rumble', 0, 7305);

  // 5. 零件 / 装甲碎片被震落（左右交替）
  const debris: ReadonlyArray<readonly [number, number, number]> = [
    [0.14, -0.5, 0.09],
    [0.23, 0.48, 0.08],
    [0.33, -0.34, 0.07],
    [0.45, 0.42, 0.06],
    [0.58, -0.22, 0.05],
  ];
  for (let i = 0; i < debris.length; i++) {
    const [sec, pan, amp] = debris[i];
    pool.clank(
      at(sec),
      sr,
      [
        { f: 500 + i * 95, tau: 0.038, w: 0.55 },
        { f: 980 + i * 150, tau: 0.022, w: 0.4 },
        { f: 1820 + i * 210, tau: 0.012, w: 0.24 },
      ],
      amp * lerp(0.7, 1, k),
      pan,
      7310 + i,
    );
  }

  return normalizeTankCombatAudio(renderPool(pool, duration, sr), 0.84, 0.0004, 0.1);
}

/* ───────────────────────── 3. 坦克核心殉爆（explode） ───────────────────────── */

export interface TankExplosionRenderOptions {
  sampleRate?: number;
  /** 核心能量 E（EU）：按 coreExplosion CORE_ENERGY_PARAMS 取 20–100，决定殉爆强度 */
  coreEnergy?: number;
  /** 爆炸半径（格）：未提供 coreEnergy 时按纯核心半径 1.44–4.0 格折算强度 */
  blastRadius?: number;
}

export interface TankExplosionParams {
  /** 归一化强度 0–1（E 20 → 0，E 100 → 1） */
  intensity: number;
  coreEnergy: number;
  /** 实际渲染 / 播放时长（秒） */
  duration: number;
  /** 弹药二次殉爆次数（2–4） */
  cookoffCount: number;
}

export function resolveTankExplosionParams(input: { coreEnergy?: number; blastRadius?: number } = {}): TankExplosionParams {
  const ce = input.coreEnergy;
  const br = input.blastRadius;
  let intensity: number;
  let coreEnergy: number;
  if (typeof ce === 'number' && Number.isFinite(ce)) {
    coreEnergy = clamp(ce, TANK_CORE_ENERGY_MIN, TANK_CORE_ENERGY_MAX);
    intensity = clamp((coreEnergy - TANK_CORE_ENERGY_MIN) / (TANK_CORE_ENERGY_MAX - TANK_CORE_ENERGY_MIN), 0, 1);
  } else if (typeof br === 'number' && Number.isFinite(br)) {
    // 核心能量上下限对应的纯核心爆炸半径 R_core = 0.8 + 0.032·E（1.44–4.0 格）
    const rMin = 0.8 + 0.032 * TANK_CORE_ENERGY_MIN;
    const rMax = 0.8 + 0.032 * TANK_CORE_ENERGY_MAX;
    intensity = clamp((br - rMin) / (rMax - rMin), 0, 1);
    coreEnergy = TANK_CORE_ENERGY_MIN + (TANK_CORE_ENERGY_MAX - TANK_CORE_ENERGY_MIN) * intensity;
  } else {
    coreEnergy = 60;
    intensity = 0.5;
  }
  const duration = TANK_EXPLOSION_MIN_DURATION + (TANK_EXPLOSION_MAX_DURATION - TANK_EXPLOSION_MIN_DURATION) * intensity;
  const cookoffCount = intensity < 0.35 ? 2 : intensity < 0.7 ? 3 : 4;
  return { intensity, coreEnergy, duration, cookoffCount };
}

/**
 * 坦克核心殉爆：起爆脆裂 → 主爆轰 → 燃气爆体 → 车体模态 → 立体声冲击波
 * → 弹药二次殉爆 → 残骸碎片 → 烟尘余烬尾音。
 */
export function renderTankExplosionClip(options: TankExplosionRenderOptions = {}): RenderedTankCombatAudio {
  const sr = options.sampleRate ?? TANK_COMBAT_SAMPLE_RATE;
  const params = resolveTankExplosionParams(options);
  const k = params.intensity;
  const duration = params.duration;
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);

  // 1. 起爆点火脆裂（高能核心被击穿瞬间）
  pool.noise(0, sr, 0.06, 3600, 1.15, 0.011, 0.46, 'blast', -0.05, 7401);
  pool.noise(0, sr, 0.035, 5400, 1.3, 0.006, 0.3, 'blast', 0.06, 7402);
  // 2. 主爆轰：低频冲击下潜 + 次低频体
  pool.tone(0, sr, lerp(96, 74, k), lerp(34, 20, k), lerp(0.1, 0.16, k), lerp(0.3, 0.52, k), 1.0, 0);
  pool.tone(0, sr, 58, 20, 0.24, lerp(0.46, 0.72, k), lerp(0.46, 0.68, k), 0);
  // 3. 中频燃气爆体
  pool.noise(
    0,
    sr,
    lerp(0.7, 1.1, k),
    lerp(440, 280, k),
    0.82,
    lerp(0.15, 0.26, k),
    lerp(0.46, 0.6, k),
    'blast',
    0,
    7403,
    lerp(210, 140, k),
  );
  // 4. 坦克车体模态：薄板、座圈、发动机舱共振
  pool.clank(
    0,
    sr,
    [
      { f: 86, tau: 0.2, w: 0.5 },
      { f: 172, tau: 0.14, w: 0.42 },
      { f: 296, tau: 0.09, w: 0.32 },
      { f: 548, tau: 0.052, w: 0.22 },
      { f: 1020, tau: 0.028, w: 0.14 },
      { f: 1780, tau: 0.016, w: 0.08 },
    ],
    0.5,
    0,
    7404,
    0.005,
  );
  // 5. 立体声冲击波：左右去相关、等功率声像，形成包围感
  pool.noise(at(0.04), sr, lerp(0.95, 1.3, k), 1020, 0.72, 0.5, 0.28, 'hiss', -0.64, 7405, 400);
  pool.noise(at(0.05), sr, lerp(1.0, 1.35, k), 960, 0.72, 0.52, 0.28, 'hiss', 0.64, 7406, 370);
  pool.noise(at(0.06), sr, 1.2, 720, 0.7, 0.5, 0.24, 'blast', 0, 7407, 220);

  // 6. 弹药二次殉爆（cook-off）：车内弹药随火球逐发爆开，左右错落
  const cookTimes: readonly number[] = [0.26, 0.52, 0.86, 1.24];
  for (let i = 0; i < params.cookoffCount; i++) {
    const t = cookTimes[i] * lerp(0.86, 1.08, k);
    const pan = i % 2 === 0 ? -0.36 + i * 0.07 : 0.38 - i * 0.06;
    const amp = lerp(0.3, 0.5, k) * (1 - i * 0.14);
    pool.tone(at(t), sr, 176 - i * 12, 64, 0.05, 0.06, amp, pan);
    pool.noise(at(t), sr, 0.16, 2100 - i * 160, 1.05, 0.03, amp * 0.7, 'blast', pan, 7410 + i);
    pool.clank(
      at(t),
      sr,
      [
        { f: 640 + i * 90, tau: 0.045, w: 0.55 },
        { f: 1280 + i * 140, tau: 0.026, w: 0.4 },
        { f: 2360 + i * 180, tau: 0.014, w: 0.24 },
      ],
      amp * 0.42,
      -pan * 0.8,
      7420 + i,
    );
  }

  // 7. 残骸碎片散落（金属 / 陶瓷清响，时间错落、左右交替）
  const rng = mulberry32(7431);
  const debrisCount = 5 + Math.round(4 * k);
  for (let i = 0; i < debrisCount; i++) {
    const t = lerp(0.34, 0.5, rng()) + i * lerp(0.11, 0.15, k) + rng() * 0.06;
    if (t > duration - 0.3) continue;
    const pan = (rng() * 2 - 1) * 0.62;
    const amp = (0.06 + rng() * 0.05) * lerp(0.75, 1, k) * Math.exp(-t * 0.6);
    pool.clank(
      at(t),
      sr,
      [
        { f: 380 + rng() * 460, tau: 0.035, w: 0.55 },
        { f: 780 + rng() * 760, tau: 0.022, w: 0.4 },
        { f: 1400 + rng() * 1000, tau: 0.012, w: 0.25 },
      ],
      amp,
      pan,
      7440 + i,
    );
  }

  // 8. 烟尘 / 余烬低频尾音（缓慢衰减，重坦尾音更厚更长）
  pool.noise(at(0.1), sr, duration - 0.2, 150, 1.25, lerp(0.42, 0.78, k), lerp(0.16, 0.28, k), 'blast', 0, 7450, 88);
  pool.tone(at(0.06), sr, 46, 22, 0.5, lerp(0.55, 1.0, k), lerp(0.2, 0.36, k), 0);
  pool.noise(at(0.22), sr, duration - 0.28, 64, 0.55, lerp(0.6, 1.2, k), lerp(0.24, 0.5, k), 'rumble', 0, 7451);
  pool.tone(at(0.15), sr, 44, 21, 0.7, lerp(0.65, 1.2, k), lerp(0.26, 0.52, k), 0);
  pool.noise(at(0.3), sr, duration - 0.4, 520, 0.7, lerp(0.5, 0.85, k), 0.09, 'hiss', -0.56, 7452);
  pool.noise(at(0.32), sr, duration - 0.42, 480, 0.7, lerp(0.5, 0.85, k), 0.09, 'hiss', 0.56, 7453);

  return normalizeTankCombatAudio(renderPool(pool, duration, sr), 0.92, 0.0004, 0.2);
}

/* ───────────────────────── 4. 受击 → 殉爆全流程演示 ───────────────────────── */

export function renderTankCombatDemoClip(options: { sampleRate?: number } = {}): RenderedTankCombatAudio {
  const sr = options.sampleRate ?? TANK_COMBAT_SAMPLE_RATE;
  const duration = TANK_COMBAT_DEMO_DURATION;
  const n = Math.round(duration * sr);
  const left = new Float32Array(n);
  const right = new Float32Array(n);

  for (const ev of TANK_COMBAT_DEMO_EVENTS) {
    const clip = renderTankCombatClip(ev.kind, { sampleRate: sr });
    const start = Math.round(ev.t * sr);
    for (let i = 0; i < clip.left.length && start + i < n; i++) {
      left[start + i] += clip.left[i] * ev.gain;
      right[start + i] += clip.right[i] * ev.gain;
    }
  }

  return normalizeTankCombatAudio({ left, right, sampleRate: sr, duration }, 0.92, 0.0004, 0.3);
}

/* ───────────────────────── 统一入口 ───────────────────────── */

export interface TankCombatRenderOptions extends TankHitRenderOptions, TankExplosionRenderOptions {}

export function renderTankCombatClip(
  kind: TankCombatClipKind,
  options: TankCombatRenderOptions = {},
): RenderedTankCombatAudio {
  switch (kind) {
    case 'hit-deflect':
      return renderTankHitClip({ ...options, penetrating: false });
    case 'hit-penetrate-light':
      return renderTankHitClip({ ...options, penetrating: true, damage: options.damage ?? 95 });
    case 'hit-penetrate-heavy':
      return renderTankHitClip({ ...options, penetrating: true, damage: options.damage ?? 460 });
    case 'hit-blast':
      return renderTankBlastHitClip({ sampleRate: options.sampleRate, damage: options.damage ?? 180 });
    case 'explosion-light':
      return renderTankExplosionClip({
        sampleRate: options.sampleRate,
        coreEnergy: options.coreEnergy ?? TANK_EXPLOSION_LIGHT_CORE_ENERGY,
        blastRadius: options.blastRadius,
      });
    case 'explosion-heavy':
      return renderTankExplosionClip({
        sampleRate: options.sampleRate,
        coreEnergy: options.coreEnergy ?? TANK_EXPLOSION_HEAVY_CORE_ENERGY,
        blastRadius: options.blastRadius,
      });
    case 'demo':
      return renderTankCombatDemoClip({ sampleRate: options.sampleRate });
  }
  throw new Error(`未知的坦克战斗音效类型: ${String(kind)}`);
}

/* ───────────────────────── 质检分析与 WAV 编码 ───────────────────────── */

export interface TankCombatAudioStats {
  peak: number;
  rms: number;
  seamJumpRatio: number;
  stereoCorrelation: number;
  /** 250Hz 以下低频能量占比（用于校验爆炸厚重感 / 重击穿强度） */
  lowRatio: number;
  /** 1500Hz 以上高频能量占比（用于校验跳弹的清亮高频与击穿 / 殉爆的低频厚重对比） */
  highRatio: number;
  /** 全曲平均频谱质心（Hz） */
  spectralCentroidHz: number;
}

export function lowFrequencyRatio(
  audio: Pick<RenderedTankCombatAudio, 'left' | 'right'> & { sampleRate?: number },
  cutoffHz = 250,
): number {
  const { left, right } = audio;
  const sampleRate = audio.sampleRate ?? TANK_COMBAT_SAMPLE_RATE;
  const n = left.length;
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const alpha = 1 / sampleRate / (rc + 1 / sampleRate);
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

export function highFrequencyRatio(
  audio: Pick<RenderedTankCombatAudio, 'left' | 'right'> & { sampleRate?: number },
  cutoffHz = 1500,
): number {
  const { left, right } = audio;
  const sampleRate = audio.sampleRate ?? TANK_COMBAT_SAMPLE_RATE;
  const n = left.length;
  const hpL = new Biquad(sampleRate, 'highpass', cutoffHz, 0.707);
  const hpR = new Biquad(sampleRate, 'highpass', cutoffHz, 0.707);
  let highE = 0;
  let totalE = 0;
  for (let i = 0; i < n; i++) {
    const hl = hpL.process(left[i]);
    const hr = hpR.process(right[i]);
    highE += (hl * hl + hr * hr) * 0.5;
    totalE += (left[i] * left[i] + right[i] * right[i]) * 0.5;
  }
  return totalE > 0 ? highE / totalE : 0;
}

function fftRadix2(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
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
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let k = 0; k < half; k++) {
        const aRe = re[i + k];
        const aIm = im[i + k];
        const bRe = re[i + k + half] * curRe - im[i + k + half] * curIm;
        const bIm = re[i + k + half] * curIm + im[i + k + half] * curRe;
        re[i + k] = aRe + bRe;
        im[i + k] = aIm + bIm;
        re[i + k + half] = aRe - bRe;
        im[i + k + half] = aIm - bIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

/** 全曲平均频谱质心（Hann 窗 2048 点 / 步进 1024 的幅度加权平均频率） */
export function tankCombatSpectralCentroidHz(
  audio: Pick<RenderedTankCombatAudio, 'left' | 'right'> & { sampleRate?: number },
): number {
  const { left, right } = audio;
  const sr = audio.sampleRate ?? TANK_COMBAT_SAMPLE_RATE;
  const n = left.length;
  const N = 2048;
  const hop = 1024;
  if (n < N) return 0;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  let weighted = 0;
  let total = 0;
  for (let start = 0; start + N <= n; start += hop) {
    for (let i = 0; i < N; i++) {
      re[i] = (left[start + i] + right[start + i]) * 0.5 * win[i];
      im[i] = 0;
    }
    fftRadix2(re, im);
    for (let k = 1; k < N / 2; k++) {
      const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      weighted += mag * ((k * sr) / N);
      total += mag;
    }
  }
  return total > 0 ? weighted / total : 0;
}

export function analyzeTankCombatAudio(
  audio: Pick<RenderedTankCombatAudio, 'left' | 'right'> & { sampleRate?: number },
): TankCombatAudioStats {
  const { left, right } = audio;
  const n = left.length;
  let peak = 0;
  let sumSq = 0;
  let ll = 0;
  let rr = 0;
  let lr = 0;
  let stepSq = 0;
  for (let i = 0; i < n; i++) {
    const l = left[i];
    const r = right[i];
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
    sumSq += (l * l + r * r) * 0.5;
    ll += l * l;
    rr += r * r;
    lr += l * r;
    if (i > 0) stepSq += ((l - left[i - 1]) ** 2 + (r - right[i - 1]) ** 2) * 0.5;
  }
  const stepRms = Math.sqrt(stepSq / Math.max(1, n - 1));
  const seamStep = Math.hypot(left[0] - left[n - 1], right[0] - right[n - 1]) / Math.SQRT2;
  return {
    peak: Number(peak.toFixed(4)),
    rms: Number(Math.sqrt(sumSq / Math.max(1, n)).toFixed(4)),
    seamJumpRatio: Number((seamStep / Math.max(1e-6, stepRms)).toFixed(3)),
    stereoCorrelation: Number((ll > 0 && rr > 0 ? lr / Math.sqrt(ll * rr) : 1).toFixed(4)),
    lowRatio: Number(lowFrequencyRatio(audio).toFixed(4)),
    highRatio: Number(highFrequencyRatio(audio).toFixed(4)),
    spectralCentroidHz: Number(tankCombatSpectralCentroidHz(audio).toFixed(1)),
  };
}

/** 编码 16-bit PCM 立体声 WAV */
export function encodeTankCombatWav16(audio: Pick<RenderedTankCombatAudio, 'left' | 'right' | 'sampleRate'>): Uint8Array {
  const { left, right, sampleRate } = audio;
  const n = left.length;
  const dataBytes = n * 4;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const ws = (off: number, s: string): void => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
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
  for (let i = 0; i < n; i++) {
    view.setInt16(off, Math.round(clamp(left[i], -1, 1) * 32767), true);
    view.setInt16(off + 2, Math.round(clamp(right[i], -1, 1) * 32767), true);
    off += 4;
  }
  return new Uint8Array(buffer);
}

/** 供外部（manifest / 界面）引用的坦克受击与殉爆音效标定摘要 */
export const TANK_COMBAT_AUDIO_BRIEF = Object.freeze({
  referenceWeaponDamage: {
    'machine-gun': 20,
    'light-cannon': 95,
    'standard-cannon': 240,
    'heavy-cannon': 520,
  },
  maxHitDamage: TANK_HIT_MAX_DAMAGE,
  coreEnergyRange: [TANK_CORE_ENERGY_MIN, TANK_CORE_ENERGY_MAX],
  explosionDurationRange: [TANK_EXPLOSION_MIN_DURATION, TANK_EXPLOSION_MAX_DURATION],
  referenceDurations: {
    hitDeflect: TANK_HIT_DEFLECT_DURATION,
    hitPenetrateLight: tankHitPenetrateDuration(95),
    hitPenetrateHeavy: tankHitPenetrateDuration(460),
    hitBlast: TANK_HIT_BLAST_DURATION,
    explosionLight: resolveTankExplosionParams({ coreEnergy: TANK_EXPLOSION_LIGHT_CORE_ENERGY }).duration,
    explosionHeavy: resolveTankExplosionParams({ coreEnergy: TANK_EXPLOSION_HEAVY_CORE_ENERGY }).duration,
    demo: TANK_COMBAT_DEMO_DURATION,
  },
  designNote:
    '受击：跳弹冷亮短促，击穿随伤害加深低频与碎片；殉爆：起爆脆裂 + 主爆轰 + 2–4 次弹药二次殉爆 + 烟尘尾音。',
});
