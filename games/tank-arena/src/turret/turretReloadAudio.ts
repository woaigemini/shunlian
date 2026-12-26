/**
 * 炮台换弹音效模块（装弹机 / 供弹系统机械换弹声）
 *
 * 【模块边界】
 * - 属于炮台专属模块（src/turret/），只引用本目录的 spec.ts、fireControl.ts、turretAudio.ts；
 * - 不 import 任何底盘、武器或桥接模块；换弹时长与弹药容量直接取自炮台火力控制参数
 *   （reloadTime、magazineSize、fireInterval，见 spec.ts 与 fireControl.ts），
 *   炮塔机械尺寸/重量差异由 mass、inertiaFactor 表达。
 *
 * 【与换弹结算严格同步】
 * - 换弹开始调用 startReload()；装填完成闭锁提示音峰值落在 reloadTime 结束前一刻；
 * - 离线烘焙 renderTurretReloadClip 输出的 WAV 总时长严格等于 reloadTime（reloadTime ≥ 0.15s 时），
 *   因此游戏逻辑可直接在设置 reloadLeft = reloadTime 的同一帧播放该音效，声尽即装填就绪；
 * - 对应火力控制公式 T_cycle = (N - 1)·t_shot + t_reload（见 fireControl.ts）。
 *
 * 三种供弹机构声学（由 magazineSize 自动判定，也可显式指定 loaderType）：
 * 1. single（N = 1，单发装填炮台）：开闩解锁 → 炮闩开启到位 → 重型炮弹推入入膛 → 炮闩闭锁
 * 2. magazine（2 ≤ N ≤ 20，弹匣/弹舱自动装弹机）：弹匣卡扣释放 → 空匣卸出 → 新弹匣推入插槽
 *    → 装弹机推弹循环（次数随容量变化，每次推弹电机负载下陷再恢复）→ 入膛闭锁
 * 3. belt（N > 20，链式/弹链供弹）：弹链箱解脱 → 密集铜壳/链节哗啦输送（密度与容量成正比、左右交替）
 *    → 供弹盖拍合 → 拉柄两段上膛 → 供弹锁闭
 *
 * 共有声部：装弹机驱动电机连续嗡鸣（随换弹起止平滑包络，闭锁前停机、由机械锁闭收尾）。
 */

import { DEFAULT_TURRET_FIRE_CONTROL } from './spec';
import { resolveTurretFireControl } from './fireControl';
import type { RenderedTurretAudio } from './turretAudio';

export const TURRET_RELOAD_SAMPLE_RATE = 44100;

export type TurretLoaderKind = 'single' | 'magazine' | 'belt';

/** 炮台换弹音效输入（全部可选；可直接传入 TurretSpecifics 或 ResolvedFireControl 字段） */
export interface TurretReloadInput {
  readonly id?: string;
  /** 炮台总重（吨），影响装弹机零件尺寸音高与闷响厚度，默认 3.2 */
  readonly mass?: number;
  readonly inertiaFactor?: number;
  /** 换弹时间（秒），默认取 DEFAULT_TURRET_FIRE_CONTROL.reloadTime（1.5s） */
  readonly reloadTime?: number;
  /** 弹匣容量（发），默认取 DEFAULT_TURRET_FIRE_CONTROL.magazineSize（10） */
  readonly magazineSize?: number;
  readonly fireInterval?: number;
  readonly spreadDeg?: number;
  /** 显式供弹机构类型（不传则按 magazineSize 自动判断） */
  readonly loaderType?: TurretLoaderKind;
}

export interface ResolvedTurretReloadParams {
  id: string;
  mass: number;
  inertiaFactor: number;
  reloadTime: number;
  magazineSize: number;
  fireInterval: number;
  loaderType: TurretLoaderKind;
  /** 实际渲染/播放时长（reloadTime 过小时兜底为 0.15s 最小闭锁提示） */
  duration: number;
}

export function loaderKindForCapacity(magazineSize: number): TurretLoaderKind {
  if (magazineSize <= 1) return 'single';
  if (magazineSize <= 20) return 'magazine';
  return 'belt';
}

export function resolveTurretReloadParams(input: TurretReloadInput = {}): ResolvedTurretReloadParams {
  const fc = resolveTurretFireControl({
    fireInterval: input.fireInterval ?? DEFAULT_TURRET_FIRE_CONTROL.fireInterval,
    reloadTime: input.reloadTime ?? DEFAULT_TURRET_FIRE_CONTROL.reloadTime,
    magazineSize: input.magazineSize ?? DEFAULT_TURRET_FIRE_CONTROL.magazineSize,
    spreadDeg: input.spreadDeg ?? DEFAULT_TURRET_FIRE_CONTROL.spreadDeg,
  });
  const mass = typeof input.mass === 'number' && Number.isFinite(input.mass) && input.mass > 0 ? input.mass : 3.2;
  const inertiaFactor = typeof input.inertiaFactor === 'number' && Number.isFinite(input.inertiaFactor) && input.inertiaFactor > 0 ? input.inertiaFactor : 1;
  const loaderType = input.loaderType ?? loaderKindForCapacity(fc.magazineSize);
  return {
    id: input.id ?? 'turret',
    mass,
    inertiaFactor,
    reloadTime: fc.reloadTime,
    magazineSize: fc.magazineSize,
    fireInterval: fc.fireInterval,
    loaderType,
    duration: Math.max(0.15, fc.reloadTime),
  };
}

export interface TurretReloadTelemetry {
  isReloading: boolean;
  reloadLeft: number;
  reloadTime: number;
  progress01: number;
  phase: string;
}

/* ───────────────────────── 基础 DSP 原语（炮台目录内自包含） ───────────────────────── */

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

function smoothstep(a: number, b: number, x: number): number {
  const u = clamp((x - a) / Math.max(1e-6, b - a), 0, 1);
  return u * u * (3 - 2 * u);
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

/** 峰值校准共振器（单位冲激峰值严格为 1） */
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
    const checkLen = Math.min(6000, Math.ceil(tau * sr * 1.5), Math.ceil((sr / f) * 5));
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

function panGains(pan: number): [number, number] {
  const p = clamp(pan, -1, 1);
  return [1 - Math.max(0, p) * 0.65, 1 + Math.min(0, p) * 0.65];
}

class FxPool {
  private voices: FxVoice[] = [];

  clear(): void {
    this.voices.length = 0;
  }

  clank(startSample: number, sr: number, modes: ReadonlyArray<{ f: number; tau: number; w: number }>, amp: number, pan = 0): void {
    let maxTau = 0.01;
    for (const m of modes) maxTau = Math.max(maxTau, m.tau);
    const bank = new ModalBank(modes, sr);
    const [panL, panR] = panGains(pan);
    this.voices.push({
      startSample,
      lengthSamples: Math.max(32, Math.ceil(maxTau * 7 * sr)),
      panL,
      panR,
      tick: (k) => bank.process(k === 0 ? amp : 0),
    });
  }

  tone(startSample: number, sr: number, f0: number, f1: number, sweepSec: number, tau: number, amp: number, pan = 0): void {
    let phase = 0;
    const [panL, panR] = panGains(pan);
    this.voices.push({
      startSample,
      lengthSamples: Math.max(16, Math.ceil(tau * 7.5 * sr)),
      panL,
      panR,
      tick: (k) => {
        const t = k / sr;
        const f = lerp(f0, f1, clamp(t / Math.max(0.01, sweepSec), 0, 1));
        phase += f / sr;
        const att = Math.min(1, t / 0.001);
        return Math.sin(2 * Math.PI * phase) * amp * att * Math.exp(-t / tau);
      },
    });
  }

  /** 叠加所有活跃瞬态声（传入 out 可复用数组，避免实时音频线程逐采样分配） */
  mixAt(n: number, out?: [number, number]): [number, number] {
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
    if (out) {
      out[0] = l;
      out[1] = r;
      return out;
    }
    return [l, r];
  }
}

const SINE_SIZE = 1024;
const MOTOR_TABLE = (() => {
  const weights = [1, 0.38, 0.22, 0.12];
  const t = new Float32Array(SINE_SIZE);
  let peak = 0;
  for (let i = 0; i < SINE_SIZE; i++) {
    let s = 0;
    for (let k = 0; k < weights.length; k++) s += weights[k] * Math.sin((2 * Math.PI * (k + 1) * i) / SINE_SIZE);
    t[i] = s;
    peak = Math.max(peak, Math.abs(s));
  }
  for (let i = 0; i < SINE_SIZE; i++) t[i] /= peak;
  return t;
})();

function readMotor(phase: number): number {
  const x = (phase - Math.floor(phase)) * SINE_SIZE;
  const i0 = x | 0;
  const frac = x - i0;
  return MOTOR_TABLE[i0] * (1 - frac) + MOTOR_TABLE[(i0 + 1) & (SINE_SIZE - 1)] * frac;
}

/* ───────────────────────── 炮台换弹合成器 ───────────────────────── */

export class TurretReloadSynth {
  readonly sampleRate: number;
  private params: ResolvedTurretReloadParams;
  private readonly pool = new FxPool();
  /** 复用瞬态混音输出，避免实时音频线程逐采样分配数组 */
  private readonly fxOut: [number, number] = [0, 0];
  private masterGain = 1;

  private reloading = false;
  private elapsed = 0;
  private cursorAbs = 0;
  private reloadStartSample = 0;
  private activeDuration = 1.5;
  private activeReloadParam = 1.5; // 用于公式一致的 reloadTime 参数值
  private lockTimeSec = 1.4;
  private strokeTimesSec: number[] = [];
  private motorPhase = 0;
  private motorLp: Biquad;
  private outHpL: Biquad;
  private outHpR: Biquad;
  private seedCounter = 0;

  constructor(input: TurretReloadInput = {}, sampleRate: number = TURRET_RELOAD_SAMPLE_RATE) {
    this.sampleRate = sampleRate;
    this.params = resolveTurretReloadParams(input);
    this.motorLp = new Biquad(sampleRate, 'lowpass', 900, 0.8);
    this.outHpL = new Biquad(sampleRate, 'highpass', 24, 0.707);
    this.outHpR = new Biquad(sampleRate, 'highpass', 24, 0.707);
  }

  setSpec(input: TurretReloadInput): void {
    this.params = resolveTurretReloadParams(input);
  }

  setMasterGain(gain: number): void {
    this.masterGain = Math.max(0, gain);
  }

  /** 触发一次换弹音效；若正在换弹中默认忽略重复触发（force = true 可强制重新开始） */
  startReload(reloadTimeOverride?: number, force = false): boolean {
    if (this.reloading && !force) return false;
    if (reloadTimeOverride !== undefined && Number.isFinite(reloadTimeOverride)) {
      const clampedRt = Math.min(60, Math.max(0, reloadTimeOverride));
      this.params = { ...this.params, reloadTime: clampedRt, duration: Math.max(0.15, clampedRt) };
    }
    this.reloading = true;
    this.elapsed = 0;
    this.reloadStartSample = this.cursorAbs;
    this.activeReloadParam = this.params.reloadTime;
    this.activeDuration = this.params.duration;
    this.lockTimeSec = Math.max(0.06, this.activeDuration - this.lockLeadSec());
    this.seedCounter++;
    this.pool.clear();
    this.scheduleReloadTimeline(this.reloadStartSample);
    return true;
  }

  /** 提前终止换弹（例如单位被摧毁或重置） */
  stopReload(): void {
    this.reloading = false;
    this.elapsed = 0;
    this.pool.clear();
  }

  private lockLeadSec(): number {
    const sizeF = this.sizeFactor();
    return clamp(0.085 * sizeF, 0.065, 0.14);
  }

  private sizeFactor(): number {
    return clamp(Math.pow(this.params.mass / 3.2, 0.28), 0.65, 1.55);
  }

  getTelemetry(): TurretReloadTelemetry {
    if (!this.reloading) {
      return { isReloading: false, reloadLeft: 0, reloadTime: this.params.reloadTime, progress01: 1, phase: '就绪' };
    }
    const left = Math.max(0, this.activeDuration - this.elapsed);
    const progress01 = clamp(this.elapsed / this.activeDuration, 0, 1);
    const uLock = this.lockTimeSec / this.activeDuration;
    let phase = '装弹机供弹运转';
    if (progress01 < 0.13) phase = '解锁 · 装弹机启动';
    else if (progress01 >= uLock) phase = '炮闩闭合锁定';
    else if (this.params.loaderType === 'belt') phase = '弹链输送供弹中';
    else if (this.params.loaderType === 'magazine') phase = '装弹机推弹循环';
    else phase = '推弹入膛';
    return {
      isReloading: true,
      reloadLeft: left,
      reloadTime: this.activeReloadParam,
      progress01,
      phase,
    };
  }

  /** 排程所有离散机械动作与装弹机推弹节拍点（以本次换弹起始绝对采样点为基准） */
  private scheduleReloadTimeline(baseSample: number): void {
    const sr = this.sampleRate;
    const n0 = baseSample;
    const R = this.activeDuration;
    const lockT = this.lockTimeSec;
    const sizeF = this.sizeFactor();
    const kind = this.params.loaderType;
    const seed = this.seedCounter * 1000;

    const atSec = (sec: number, fn: (sample: number) => void) => {
      const t = clamp(sec, 0.002, Math.max(0.004, lockT - 0.015));
      fn(n0 + Math.round(t * sr));
    };

    const ps = 1 / sizeF; // 重炮塔装弹机零件更大 → 频率更低

    // ── 就绪闭锁确认音（所有机构统一在 lockT 时刻精准落定） ──
    const lockSample = n0 + Math.round(lockT * sr);
    this.pool.clank(lockSample, sr, [
      { f: 480 * ps, tau: 0.05, w: 0.62 },
      { f: 1120 * ps, tau: 0.03, w: 0.42 },
      { f: 2380 * ps, tau: 0.018, w: 0.3 },
    ], 0.42, 0);
    this.pool.tone(lockSample, sr, 118 * ps, 66 * ps, 0.03, 0.065, 0.36, 0);
    // 锁销落位第二声 + 干净金属余音（玩家凭听觉即可判断装填完成）
    const pinSample = lockSample + Math.round(0.036 * sr);
    this.pool.clank(pinSample, sr, [
      { f: 2350 * ps, tau: 0.085, w: 0.55 },
      { f: 3620 * ps, tau: 0.045, w: 0.3 },
    ], 0.2, 0.05);
    this.strokeTimesSec = [];

    if (kind === 'single') {
      // 单发装填：开闩 → 闩体落位 → 炮弹推入 → 闭锁
      atSec(R * 0.05, (s) => {
        this.pool.clank(s + Math.round(0.025 * sr), sr, [
          { f: 740 * ps, tau: 0.025, w: 0.6 },
          { f: 1620 * ps, tau: 0.014, w: 0.4 },
        ], 0.28, -0.15);
      });
      atSec(R * 0.22, (s) => {
        this.pool.clank(s, sr, [{ f: 460 * ps, tau: 0.04, w: 0.6 }, { f: 1080 * ps, tau: 0.022, w: 0.4 }], 0.3, -0.12);
        this.pool.tone(s, sr, 135 * ps, 78 * ps, 0.025, 0.045, 0.24, -0.1);
      });
      atSec(lockT * 0.78, (s) => {
        this.pool.tone(s, sr, 110 * ps, 62 * ps, 0.03, 0.065, 0.4, 0);
        this.pool.clank(s, sr, [{ f: 390 * ps, tau: 0.05, w: 0.6 }, { f: 940 * ps, tau: 0.028, w: 0.4 }], 0.32, 0);
      });
      this.strokeTimesSec = [lockT * 0.78];
      return;
    }

    if (kind === 'magazine') {
      // 弹匣 / 自动装弹机：释放卡扣 → 空匣退出 → 新匣推入 → 装弹机多次推弹入膛 → 闭锁
      atSec(R * 0.04, (s) => {
        this.pool.clank(s, sr, [{ f: 1850 * ps, tau: 0.01, w: 0.6 }, { f: 3100 * ps, tau: 0.006, w: 0.4 }], 0.22, -0.25);
        this.pool.clank(s + Math.round(0.034 * sr), sr, [{ f: 1500 * ps, tau: 0.012, w: 0.6 }, { f: 2700 * ps, tau: 0.007, w: 0.4 }], 0.2, -0.2);
      });
      atSec(R * 0.15, (s) => {
        this.pool.tone(s, sr, 145 * ps, 88 * ps, 0.03, 0.05, 0.24, -0.28);
        this.pool.clank(s, sr, [{ f: 680 * ps, tau: 0.025, w: 0.55 }, { f: 1450 * ps, tau: 0.014, w: 0.4 }], 0.24, -0.25);
      });
      // 新弹匣插入到位（最有辨识度的中段重响）
      atSec(R * 0.29, (s) => {
        this.pool.tone(s + Math.round(0.05 * sr), sr, 125 * ps, 70 * ps, 0.03, 0.06, 0.34, -0.08);
        this.pool.clank(s + Math.round(0.05 * sr), sr, [{ f: 560 * ps, tau: 0.04, w: 0.6 }, { f: 1260 * ps, tau: 0.022, w: 0.4 }], 0.32, -0.08);
      });

      // 推弹节拍：容量越大推弹次数越多（2 ~ 6 次代表性机械循环），电机随每次推弹受力下陷
      const strokes = Math.round(clamp(this.params.magazineSize / 2, 2, 6));
      const startT = R * 0.45;
      const endT = Math.max(startT + 0.05, lockT - R * 0.12);
      for (let i = 0; i < strokes; i++) {
        const t = startT + ((endT - startT) * i) / Math.max(1, strokes - 1);
        this.strokeTimesSec.push(t);
        atSec(t, (s) => {
          this.pool.clank(s + Math.round(0.028 * sr), sr, [
            { f: 840 * ps, tau: 0.018, w: 0.6 },
            { f: 1920 * ps, tau: 0.01, w: 0.4 },
          ], 0.26, i % 2 === 0 ? -0.12 : 0.12);
          this.pool.tone(s + Math.round(0.028 * sr), sr, 130 * ps, 85 * ps, 0.02, 0.03, 0.18, 0);
        });
      }
      return;
    }

    // belt：大容量链式/弹链供弹
    atSec(R * 0.04, (s) => {
      this.pool.clank(s, sr, [{ f: 1150 * ps, tau: 0.016, w: 0.6 }, { f: 2350 * ps, tau: 0.009, w: 0.4 }], 0.28, -0.25);
      this.pool.tone(s, sr, 170 * ps, 105 * ps, 0.025, 0.04, 0.2, -0.2);
    });

    // 密集弹链输送哗啦声：颗粒数随弹匣容量 N 增长，限制在合理密度范围
    const feedStart = R * 0.13;
    const feedEnd = Math.max(feedStart + 0.1, lockT - R * 0.2);
    const ticks = Math.round(clamp(this.params.magazineSize * 0.42, 14, 76));
    const rng = mulberry32(seed + 77);
    for (let i = 0; i < ticks; i++) {
      const u = i / Math.max(1, ticks - 1);
      const t = lerp(feedStart, feedEnd, u) + (rng() - 0.5) * ((feedEnd - feedStart) / ticks) * 0.6;
      const sample = n0 + Math.round(clamp(t, 0, lockT - 0.02) * sr);
      const f = 2550 + rng() * 1400;
      this.pool.clank(sample, sr, [
        { f: f * ps, tau: 0.0075, w: 0.62 },
        { f: f * 1.48 * ps, tau: 0.0045, w: 0.38 },
      ], 0.075 + rng() * 0.04, -0.42 + 0.84 * u);
    }
    // 供弹盖拍合
    atSec(Math.max(feedEnd + 0.02, R * 0.78), (s) => {
      this.pool.clank(s, sr, [{ f: 980 * ps, tau: 0.024, w: 0.6 }, { f: 2150 * ps, tau: 0.012, w: 0.4 }], 0.34, 0);
      this.pool.tone(s, sr, 195 * ps, 115 * ps, 0.02, 0.04, 0.24, 0);
    });
    // 拉柄预挂（在 lockT 之前一小段）
    const preRackT = Math.max(feedEnd + 0.08, lockT - Math.min(0.22, lockT * 0.14));
    atSec(preRackT, (s) => {
      this.pool.clank(s + Math.round(0.035 * sr), sr, [{ f: 1750 * ps, tau: 0.012, w: 0.6 }, { f: 3200 * ps, tau: 0.007, w: 0.4 }], 0.26, 0.2);
    });
    this.strokeTimesSec = [feedStart, feedEnd, preRackT];
  }

  processBlock(outL: Float32Array, outR: Float32Array, offset = 0, count = outL.length): void {
    const sr = this.sampleRate;
    const end = Math.min(outL.length, offset + count);

    for (let i = offset; i < end; i++) {
      let motorSig = 0;
      if (this.reloading) {
        this.elapsed += 1 / sr;
        const u = clamp(this.elapsed / this.activeDuration, 0, 1);
        const uLock = this.lockTimeSec / this.activeDuration;

        // 装弹机电机包络：前 10% 启动、闭锁前 6% 停机让位给机械闭锁声
        const env = smoothstep(0.01, 0.11, u) * (1 - smoothstep(Math.max(0.12, uLock - 0.08), uLock, u));

        // 推弹负载脉动：靠近任一推弹节拍点时负载增大、电机转速略微下陷
        let loadSurge = 0;
        for (const st of this.strokeTimesSec) {
          const dt = (this.elapsed - st) / Math.max(0.05, this.activeDuration * 0.055);
          if (Math.abs(dt) < 1.8) loadSurge = Math.max(loadSurge, Math.exp(-dt * dt * 1.6));
        }

        const sizeF = this.sizeFactor();
        const fMotor = (195 / sizeF) * (1 + 0.32 * env - 0.15 * loadSurge);
        this.motorPhase = (this.motorPhase + fMotor / sr) % 1;
        this.motorLp.set('lowpass', 650 + 600 * env, 0.85);
        motorSig = this.motorLp.process(readMotor(this.motorPhase)) * env * (0.14 + 0.05 * loadSurge);

        // 连续换弹时限到点（reloadTime 结束）→ 状态切回就绪
        if (this.elapsed >= this.activeDuration) {
          this.reloading = false;
          this.elapsed = 0;
        }
      }

      const mx = this.pool.mixAt(this.cursorAbs, this.fxOut);
      const l = this.outHpL.process(motorSig + mx[0]) * this.masterGain;
      const r = this.outHpR.process(motorSig + mx[1]) * this.masterGain;
      outL[i] = Math.tanh(l * 1.05) * 0.85;
      outR[i] = Math.tanh(r * 1.05) * 0.85;
      this.cursorAbs++;
    }
  }
}

/* ───────────────────────── 离线烘焙导出 ───────────────────────── */

/**
 * 渲染纯炮台换弹音效片段：
 * - 总时长严格等于 params.reloadTime（当 reloadTime ≥ 0.15s），可直接与 reloadLeft = reloadTime 同步播放；
 * - 峰值归一化到 0.84（不改变时长），首尾做极短防咔哒淡化。
 */
export function renderTurretReloadClip(input: TurretReloadInput = {}, sampleRate: number = TURRET_RELOAD_SAMPLE_RATE): RenderedTurretAudio {
  const params = resolveTurretReloadParams(input);
  const n = Math.round(params.duration * sampleRate);
  const synth = new TurretReloadSynth(input, sampleRate);
  synth.startReload();
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  synth.processBlock(left, right, 0, n);

  const fi = Math.max(1, Math.round(0.002 * sampleRate));
  const fo = Math.max(1, Math.round(Math.min(0.03, params.duration * 0.2) * sampleRate));
  let peak = 0;
  for (let i = 0; i < n; i++) {
    let g = 1;
    if (i < fi) g = i / fi;
    else if (i >= n - fo) g = Math.max(0, (n - 1 - i) / fo);
    left[i] *= g;
    right[i] *= g;
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  if (peak > 1e-6) {
    const k = 0.84 / peak;
    for (let i = 0; i < n; i++) {
      left[i] *= k;
      right[i] *= k;
    }
  }
  return { left, right, sampleRate, duration: n / sampleRate };
}
