/**
 * 炮台方向机转动声音合成模块（炮塔/武器旋转声）
 *
 * 【模块边界】
 * - 本文件属于炮台模块（src/turret/），只 import 本目录的 spec.ts 与 traverse.ts；
 * - 不 import 任何底盘、武器或桥接模块；所需方向机功率以纯数值 powerPU（单位 PU）传入，
 *   炮台与所挂武器的质量/惯量差异通过 TurretSpecifics 表达。
 *
 * 【物理一致性】
 * 内部角速度 omega（rad/s）直接由 traverse.ts 的动力学公式积分：
 * - 驱动时：α_t(ω_t) = p_tur / (ω_t + ω_st) - (c_αt + c_ωt·ω_t)，上限 ω_t,max = turretMaxSpeed(powerPU, spec)
 * - 松开方向机（targetOmega = 0）时：仅受固有摩擦减速度 (c_αt + c_ωt·|ω_t|) 自然减速滑行，保留转动惯量余势
 *
 * 声学构成（「精密沙盘」风格——纯净方向机转动声，无噪声/杂音层）：
 * 1. 方向机驱动电机层：基频随转速上升、随负载扭矩轻微下陷（带载吃力的感觉）；
 *    松开方向机断电滑行时电机声立即停止，只剩机械惯性余转声。
 * 2. 齿圈与减速齿轮啮合层：纯周期正弦谐波，音高严格随实际角速度 |ω| 比例变化。
 * 3. 换向与停稳机械瞬态：换向时轻微低频闷响（带防抖冷却），停稳时轻微落位提示音。
 * 全部声源均为确定性周期波/正弦瞬态，不包含任何随机白噪声（摩擦噪声、壳体噪声层已移除）。
 *
 * 同一 TurretTraverseSynth 同时驱动实时播放（turretAudioPlayer.ts）与离线 WAV 烘焙。
 */

import { resolveTurretSpec, type TurretSpecifics, type ResolvedTurretSpecifics } from './spec';
import {
  turretTurnAcceleration,
  turretMaxTurnAcceleration,
  turretMaxSpeed,
  turretTurnInertia,
  TURRET_TRAVERSE_PARAMS,
} from './traverse';

export const TURRET_AUDIO_SAMPLE_RATE = 44100;

export interface RenderedTurretAudio {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
}

export interface TurretTraverseOptions {
  /** 分配给方向机的功率 PU（对应桥接层 allocatedPower），默认 0.6 */
  powerPU?: number;
  /** 采样率，默认 44100 */
  sampleRate?: number;
}

export interface TurretTraverseTelemetry {
  /** 实际角速度 rad/s（正为顺时针/向右，负为逆时针/向左） */
  omega: number;
  /** 实际角速度 °/s */
  omegaDeg: number;
  /** 累计转角 rad（连续积分不取模，方便绘制） */
  angle: number;
  /** 当前功率下最大角速度 rad/s */
  maxSpeed: number;
  maxSpeedDeg: number;
  /** 电机负载率 0–1 */
  load01: number;
  /** 方向机电机是否正在通电驱动 */
  powered: boolean;
  inertia: number;
}

/* ───────────────────────── 基础 DSP 原语 ───────────────────────── */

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

class Resonator {
  private readonly c1: number;
  private readonly c2: number;
  private readonly inScale: number;
  private y1 = 0;
  private y2 = 0;

  constructor(freq: number, tau: number, sr: number) {
    const r = Math.exp(-1 / Math.max(1e-5, tau * sr));
    const w = (2 * Math.PI * clamp(freq, 25, sr * 0.42)) / sr;
    this.c1 = 2 * r * Math.cos(w);
    this.c2 = -r * r;
    let y1 = 0;
    let y2 = 0;
    let peak = 0;
    const checkLen = Math.min(5000, Math.ceil(tau * sr * 1.5), Math.ceil((sr / Math.max(20, freq)) * 5));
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

interface TinyFx {
  start: number;
  len: number;
  panL: number;
  panR: number;
  tick: (k: number) => number;
}

/** 轻量瞬态队列：仅用于低频换向/停稳机械碰响 */
class TinyFxQueue {
  private items: TinyFx[] = [];

  clank(start: number, sr: number, freqs: ReadonlyArray<{ f: number; tau: number; w: number }>, amp: number, pan: number): void {
    const res = freqs.map((m) => new Resonator(m.f, m.tau, sr));
    let maxTau = 0.01;
    for (const m of freqs) maxTau = Math.max(maxTau, m.tau);
    const p = clamp(pan, -1, 1);
    const panL = 1 - Math.max(0, p) * 0.6;
    const panR = 1 + Math.min(0, p) * 0.6;
    this.items.push({
      start,
      len: Math.ceil(maxTau * 7 * sr),
      panL,
      panR,
      tick: (k) => {
        const x = k === 0 ? amp : 0;
        let s = 0;
        for (let i = 0; i < res.length; i++) s += res[i].process(x) * freqs[i].w;
        return s;
      },
    });
  }

  tone(start: number, sr: number, f0: number, f1: number, sweepSec: number, tau: number, amp: number, pan: number): void {
    let ph = 0;
    const p = clamp(pan, -1, 1);
    const panL = 1 - Math.max(0, p) * 0.6;
    const panR = 1 + Math.min(0, p) * 0.6;
    this.items.push({
      start,
      len: Math.ceil(tau * 7 * sr),
      panL,
      panR,
      tick: (k) => {
        const t = k / sr;
        const f = lerp(f0, f1, clamp(t / Math.max(0.01, sweepSec), 0, 1));
        ph += f / sr;
        return Math.sin(2 * Math.PI * ph) * amp * Math.exp(-t / tau);
      },
    });
  }

  /** 叠加所有活跃瞬态声（传入 out 可复用数组，避免实时音频线程逐采样分配） */
  mixAt(n: number, out?: [number, number]): [number, number] {
    let l = 0;
    let r = 0;
    const arr = this.items;
    let w = 0;
    for (let i = 0; i < arr.length; i++) {
      const it = arr[i];
      const k = n - it.start;
      if (k >= it.len) continue;
      arr[w++] = it;
      if (k < 0) continue;
      const s = it.tick(k);
      l += s * it.panL;
      r += s * it.panR;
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
  const t = new Float32Array(SINE_SIZE);
  let peak = 0;
  for (let i = 0; i < SINE_SIZE; i++) {
    let s = 0;
    for (let k = 0; k < weights.length; k++) {
      if (weights[k] !== 0) s += weights[k] * Math.sin((2 * Math.PI * (k + 1) * i) / SINE_SIZE);
    }
    t[i] = s;
    peak = Math.max(peak, Math.abs(s));
  }
  if (peak > 0) for (let i = 0; i < SINE_SIZE; i++) t[i] /= peak;
  return t;
}

function readTable(table: Float32Array, phase: number): number {
  const x = (phase - Math.floor(phase)) * SINE_SIZE;
  const i0 = x | 0;
  const frac = x - i0;
  return table[i0] * (1 - frac) + table[(i0 + 1) & (SINE_SIZE - 1)] * frac;
}

const MOTOR_SOFT = buildWaveTable([1, 0.24, 0.08]);
const MOTOR_LOAD = buildWaveTable([1, 0.62, 0.4, 0.26, 0.16, 0.11, 0.07]);

/* ───────────────────────── 方向机转动合成器 ───────────────────────── */

export class TurretTraverseSynth {
  private spec: ResolvedTurretSpecifics;
  readonly sampleRate: number;
  private powerPU: number;
  private targetOmega = 0;

  private sizeF = 1; // 质量/惯量尺寸系数（大 → 音高更低）
  private teethCount = 60;
  private inertia = 1;

  // 物理状态
  private omega = 0;
  private angle = 0;
  private maxSpeed = 1;
  private maxAccel = 1;

  // 平滑声学控制量
  private speedRatioSm = 0;
  private loadSm = 0;
  private poweredSm = 0;
  private instantAlphaSm = 0;

  // 连续声源状态
  private motorPhase = 0;
  private gearPhase = 0;
  private motorLp: Biquad;
  private gearBpL: Biquad;
  private gearBpR: Biquad;
  private outHpL: Biquad;
  private outHpR: Biquad;

  // 换向/停稳检测
  private prevSign = 0;
  private lastClunkSample = -1e9;
  private wasMovingFast = false;
  private lastSettleSample = -1e9;
  private cursor = 0;

  private readonly fx = new TinyFxQueue();
  /** 复用瞬态混音输出，避免实时音频线程逐采样分配数组 */
  private readonly fxOut: [number, number] = [0, 0];
  private masterGain = 1;

  constructor(specInput: TurretSpecifics, options: TurretTraverseOptions = {}) {
    this.spec = resolveTurretSpec(specInput);
    this.sampleRate = options.sampleRate ?? TURRET_AUDIO_SAMPLE_RATE;
    this.powerPU = Math.max(0.01, options.powerPU ?? 0.6);

    this.motorLp = new Biquad(this.sampleRate, 'lowpass', 1400, 0.8);
    this.gearBpL = new Biquad(this.sampleRate, 'bandpass', 900, 2.5);
    this.gearBpR = new Biquad(this.sampleRate, 'bandpass', 900, 2.5);
    this.outHpL = new Biquad(this.sampleRate, 'highpass', 24, 0.707);
    this.outHpR = new Biquad(this.sampleRate, 'highpass', 24, 0.707);

    this.refreshSpecDerived();
  }

  private refreshSpecDerived(): void {
    this.inertia = Math.max(0.1, turretTurnInertia(this.spec));
    const m = Math.max(0.2, this.spec.mass);
    this.sizeF = clamp(Math.pow(m / 3.2, 0.3), 0.62, 1.65);
    this.teethCount = Math.round(58 / this.sizeF);
    this.maxSpeed = Math.max(0.05, turretMaxSpeed(this.powerPU, this.spec));
    this.maxAccel = Math.max(0.5, turretMaxTurnAcceleration(this.powerPU, this.spec));
  }

  /** 更新炮台特异性（例如换装更重的武器或调整配平/效率） */
  setSpec(specInput: TurretSpecifics): void {
    this.spec = resolveTurretSpec(specInput);
    this.refreshSpecDerived();
  }

  /** 设置方向机功率 PU（纯数值） */
  setPowerPU(powerPU: number): void {
    this.powerPU = Math.max(0.01, powerPU);
    this.maxSpeed = Math.max(0.05, turretMaxSpeed(this.powerPU, this.spec));
    this.maxAccel = Math.max(0.5, turretMaxTurnAcceleration(this.powerPU, this.spec));
  }

  /** 设置目标角速度 rad/s（0 表示松开方向机断电滑行；正负对应左右转向） */
  setTargetOmega(omegaRadS: number): void {
    this.targetOmega = clamp(omegaRadS, -this.maxSpeed * 1.2, this.maxSpeed * 1.2);
  }

  setMasterGain(gain: number): void {
    this.masterGain = Math.max(0, gain);
  }

  /** 重置到静止状态并清空机械余响 */
  reset(): void {
    this.omega = 0;
    this.angle = 0;
    this.targetOmega = 0;
    this.speedRatioSm = 0;
    this.loadSm = 0;
    this.poweredSm = 0;
    this.instantAlphaSm = 0;
    this.prevSign = 0;
    this.wasMovingFast = false;
  }

  getTelemetry(): TurretTraverseTelemetry {
    return {
      omega: this.omega,
      omegaDeg: (this.omega * 180) / Math.PI,
      angle: this.angle,
      maxSpeed: this.maxSpeed,
      maxSpeedDeg: (this.maxSpeed * 180) / Math.PI,
      load01: this.loadSm,
      powered: Math.abs(this.targetOmega) > 0.01,
      inertia: this.inertia,
    };
  }

  /** 物理步进（每 32 采样调用一次） */
  private stepPhysics(dt: number): void {
    const cap = this.maxSpeed;
    const target = clamp(this.targetOmega, -cap, cap);
    const prevOmega = this.omega;

    if (Math.abs(target) > 1e-4) {
      // 驱动跟踪：沿用项目 traverse.ts 加速度上限
      const alphaMag = Math.max(0, turretTurnAcceleration(Math.min(cap, Math.abs(this.omega)), this.powerPU, this.spec));
      const diff = target - this.omega;
      const stepMag = Math.max(alphaMag, 2) * dt;
      const delta = Math.sign(diff) * Math.min(Math.abs(diff), stepMag);
      this.omega = clamp(this.omega + delta, -cap, cap);
      this.instantAlphaSm = delta / dt;
    } else {
      // 松开方向机：仅受 c_αt + c_ωt·|ω| 固有摩擦减速（惯量滑行）
      const { cta, ctw } = TURRET_TRAVERSE_PARAMS;
      const resistA = cta + ctw * Math.abs(this.omega);
      const drop = Math.min(Math.abs(this.omega), resistA * dt);
      this.omega -= Math.sign(this.omega) * drop;
      if (Math.abs(this.omega) < 0.002) this.omega = 0;
      this.instantAlphaSm = (this.omega - prevOmega) / dt;
    }

    this.angle += this.omega * dt;

    // 负载估计：加速扭矩占比 + 齿轮传动损耗（效率越低损耗声越明显）
    const torqueLoad = clamp(Math.abs(this.instantAlphaSm) / this.maxAccel, 0, 1.2);
    const effLoss = clamp(1.08 - this.spec.traverseEfficiency, 0, 0.5) * 0.8;
    const targetLoad = clamp(torqueLoad * 0.7 + effLoss + Math.abs(this.omega) / cap * 0.18, 0, 1);
    const kLoad = 1 - Math.exp(-14 * dt);
    this.loadSm += (targetLoad - this.loadSm) * kLoad;

    const sRatio = clamp(Math.abs(this.omega) / Math.max(0.05, cap), 0, 1);
    this.speedRatioSm += (sRatio - this.speedRatioSm) * (1 - Math.exp(-30 * dt));

    const poweredTarget = Math.abs(target) > 0.01 ? 1 : 0;
    this.poweredSm += (poweredTarget - this.poweredSm) * (1 - Math.exp(-28 * dt));
  }

  private checkMechanicalEvents(): void {
    const sr = this.sampleRate;
    const n = this.cursor;
    const wAbs = Math.abs(this.omega);
    const sf = this.sizeF;

    // 换向检测（带方向状态滞回，防抖）
    const sign = wAbs > 0.14 ? Math.sign(this.omega) : this.prevSign === 0 ? 0 : 0;
    if (sign !== 0) {
      if (this.prevSign !== 0 && sign !== this.prevSign && n - this.lastClunkSample > 0.24 * sr) {
        this.lastClunkSample = n;
        const amp = clamp(0.13 + this.inertia * 0.025, 0.12, 0.28);
        this.fx.clank(n, sr, [
          { f: 260 / sf, tau: 0.028, w: 0.6 },
          { f: 590 / sf, tau: 0.018, w: 0.4 },
          { f: 1180 / sf, tau: 0.01, w: 0.25 },
        ], amp, 0.12);
        this.fx.tone(n, sr, 105 / sf, 62 / sf, 0.03, 0.045, amp * 0.6, 0);
      }
      this.prevSign = sign;
    }

    if (wAbs > 0.35) this.wasMovingFast = true;
    // 停稳落位小咔声（仅中等以上转动后停稳时轻响一次）
    if (this.wasMovingFast && wAbs < 0.035 && n - this.lastSettleSample > 0.4 * sr) {
      this.wasMovingFast = false;
      this.lastSettleSample = n;
      this.fx.clank(n, sr, [{ f: 980 / sf, tau: 0.01, w: 0.6 }, { f: 1850 / sf, tau: 0.006, w: 0.4 }], 0.11, -0.1);
    }
    if (wAbs < 0.02) this.wasMovingFast = false;
  }

  processBlock(outL: Float32Array, outR: Float32Array, offset = 0, count = outL.length): void {
    const sr = this.sampleRate;
    const end = Math.min(outL.length, offset + count);
    let controlCounter = 0;

    for (let n = offset; n < end; n++) {
      if (controlCounter <= 0) {
        this.stepPhysics(32 / sr);
        this.checkMechanicalEvents();
        controlCounter = 32;
        const cutoff = (620 + 2500 * this.speedRatioSm) / this.sizeF;
        this.motorLp.set('lowpass', cutoff, 0.8);
      }
      controlCounter--;

      const srRatio = this.speedRatioSm;
      const load = this.loadSm;
      const powered = this.poweredSm;

      // 1. 方向机驱动电机（转速升调 + 负载下陷；断电时 powered → 0 电机立即静音）
      const fIdle = 135 / this.sizeF;
      const fTop = 620 / this.sizeF;
      const fMotor = lerp(fIdle, fTop, Math.pow(srRatio, 0.85)) * (1 - 0.085 * load);
      this.motorPhase = (this.motorPhase + fMotor / sr) % 1;
      const soft = readTable(MOTOR_SOFT, this.motorPhase);
      const hard = readTable(MOTOR_LOAD, this.motorPhase);
      const motorRaw = (soft * (1 - load * 0.7) + hard * load * 0.9) * 0.55;
      const motorFiltered = this.motorLp.process(motorRaw);
      const motorVol = (0.16 + 0.52 * srRatio) * (0.65 + 0.65 * load) * powered;
      const motorOut = motorFiltered * motorVol;

      // 2. 齿圈啮合音：基频随 |ω| 线性（啮合线速度比），随负载增加谐波（纯周期音，无噪声层）
      const ringRevHz = (Math.abs(this.omega) / (2 * Math.PI)) * this.teethCount;
      const meshHz = ringRevHz * 5.5; // 减速级啮合频率倍率
      this.gearPhase = (this.gearPhase + meshHz / sr) % 1;
      const gearRawL = readSine(this.gearPhase) * 0.65 + readSine(this.gearPhase * 2) * 0.35;
      // 右声道轻微相位偏移，保留一点立体声宽度（纯相位差，不引入噪声）
      const gearPhaseR = this.gearPhase + 0.07;
      const gearRawR = readSine(gearPhaseR) * 0.65 + readSine(gearPhaseR * 2) * 0.35;
      const gearVol = (2.2 / this.sizeF) * (0.05 + 0.2 * srRatio) * (0.7 + 0.5 * load) * Math.min(1, srRatio * 4);
      const gearOutL = this.gearBpL.process(gearRawL) * gearVol;
      const gearOutR = this.gearBpR.process(gearRawR) * gearVol;

      const fx = this.fx.mixAt(this.cursor, this.fxOut);
      const mixL = this.outHpL.process(motorOut + gearOutL + fx[0]) * this.masterGain;
      const mixR = this.outHpR.process(motorOut + gearOutR + fx[1]) * this.masterGain;

      outL[n] = Math.tanh(mixL * 1.05) * 0.85;
      outR[n] = Math.tanh(mixR * 1.05) * 0.85;
      this.cursor++;
    }
  }
}

/* ───────────────────────── 离线素材渲染 ───────────────────────── */

function mixCrossfade(a: Float32Array, b: Float32Array, f: number, out: Float32Array): void {
  for (let i = 0; i < out.length; i++) {
    out[i] = i < f ? a[i] * (i / f) + b[i] * (1 - i / f) : a[i];
  }
}

export interface TurretLoopRenderOptions {
  powerPU?: number;
  /** 参考转速占当前功率下最大转速的比例，默认 0.62 */
  speedFraction?: number;
  duration?: number;
  sampleRate?: number;
}

/** 匀速转动无缝循环（参考角速度 = turretMaxSpeed(powerPU, spec) * speedFraction） */
export function renderTurretTraverseLoop(spec: TurretSpecifics, options: TurretLoopRenderOptions = {}): RenderedTurretAudio {
  const sampleRate = options.sampleRate ?? TURRET_AUDIO_SAMPLE_RATE;
  const powerPU = options.powerPU ?? 0.6;
  const speedFraction = clamp(options.speedFraction ?? 0.62, 0.1, 1.1);
  const duration = options.duration ?? 2.0;
  const n = Math.round(duration * sampleRate);
  const f = Math.round(0.15 * sampleRate);
  const warm = Math.round(3.0 * sampleRate); // 重惯量炮塔预热充分达到稳态角速度

  const synth = new TurretTraverseSynth(spec, { powerPU, sampleRate });
  const refOmega = turretMaxSpeed(powerPU, synth['spec']) * speedFraction;
  synth.setTargetOmega(refOmega);

  const totalRaw = warm + n + f;
  const rawL = new Float32Array(totalRaw);
  const rawR = new Float32Array(totalRaw);
  synth.processBlock(rawL, rawR, 0, totalRaw);

  const left = new Float32Array(n);
  const right = new Float32Array(n);
  left.set(rawL.subarray(warm, warm + n));
  right.set(rawR.subarray(warm, warm + n));
  const headL = left.slice(0, f);
  const headR = right.slice(0, f);
  mixCrossfade(headL, rawL.subarray(warm + n, warm + n + f), f, headL);
  mixCrossfade(headR, rawR.subarray(warm + n, warm + n + f), f, headR);
  left.set(headL, 0);
  right.set(headR, 0);

  return { left, right, sampleRate, duration };
}

/**
 * 完整转向物理动作演示（约 5.6 秒）：
 * 静止 → 向右加速至极速 → 匀速保持 → 断电惯量滑行停稳 → 反向加速 → 再减速停稳
 */
export function renderTurretTraverseCycle(spec: TurretSpecifics, options: TurretTraverseOptions = {}): RenderedTurretAudio {
  const sampleRate = options.sampleRate ?? TURRET_AUDIO_SAMPLE_RATE;
  const powerPU = options.powerPU ?? 0.6;
  const synth = new TurretTraverseSynth(spec, { powerPU, sampleRate });
  const cap = turretMaxSpeed(powerPU, spec);

  const duration = 5.8;
  const n = Math.round(duration * sampleRate);
  const left = new Float32Array(n);
  const right = new Float32Array(n);

  const block = 64;
  for (let off = 0; off < n; off += block) {
    const t = off / sampleRate;
    let target = 0;
    if (t >= 0.25 && t < 2.2) target = cap; // 向右加速并高速保持
    else if (t >= 2.2 && t < 3.2) target = 0; // 断电滑行减速停稳
    else if (t >= 3.2 && t < 4.45) target = -cap * 0.88; // 反向加速
    else target = 0; // 再次滑行停稳
    synth.setTargetOmega(target);
    synth.processBlock(left, right, off, Math.min(block, n - off));
  }

  return normalizeTurretAudio(left, right, sampleRate, 0.85, 0.01, 0.3);
}

function normalizeTurretAudio(left: Float32Array, right: Float32Array, sampleRate: number, targetPeak: number, fadeInSec: number, fadeOutSec: number): RenderedTurretAudio {
  const n = left.length;
  const fi = Math.max(1, Math.round(fadeInSec * sampleRate));
  const fo = Math.max(1, Math.round(fadeOutSec * sampleRate));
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
    const k = targetPeak / peak;
    for (let i = 0; i < n; i++) {
      left[i] *= k;
      right[i] *= k;
    }
  }
  return { left, right, sampleRate, duration: n / sampleRate };
}

export interface TurretAudioStats {
  peak: number;
  rms: number;
  seamJumpRatio: number;
  stereoCorrelation: number;
}

export function analyzeTurretAudio(audio: Pick<RenderedTurretAudio, 'left' | 'right'>): TurretAudioStats {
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
  };
}

export function encodeTurretWav16(audio: Pick<RenderedTurretAudio, 'left' | 'right' | 'sampleRate'>): Uint8Array {
  const { left, right, sampleRate } = audio;
  const n = left.length;
  const dataBytes = n * 4;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const ws = (off: number, s: string) => {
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
