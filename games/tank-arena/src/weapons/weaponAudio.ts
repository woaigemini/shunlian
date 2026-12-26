/**
 * 武器专属开火 / 装填声音合成模块（机枪、轻炮、标准炮、重炮）
 *
 * 【模块边界】
 * - 本文件属于武器模块（src/weapons/），只引用本目录的 types / catalog / formulas；
 * - 不 import 任何底盘、炮塔或桥接代码；武器声音差异完全来自武器自身的物理参数
 *   （caliberMm 口径、mass 自重、recoilImpulse 后坐冲量、fireInterval 射速间隔、
 *     magazineSize 弹匣容量、reloadTime 装填时间）。
 *
 * 【射击与弹道前提】
 * - 子弹直线匀速飞行，撞到墙体即被阻挡销毁，绝不反弹；
 * - 开火声音只描述武器自身的机械击发、膛口压力波、后坐复位与装填机械节拍。
 *
 * 声学模型（延续「精密沙盘」风格：干净、有材质层次、绝不糊成一片噪音）：
 * 1. 击发与膛口压力波：高通脆响点火瞬态 + 双带通衰减燃气爆裂 + 滑频低频冲击体
 * 2. 身管与枪机金属共振：数值校准的模态共振器（单位冲激峰值严格为 1），频率/衰减随口径缩放
 * 3. 后坐复位机械：后坐缓冲摩擦 + 复进闭锁金属撞合，后坐冲量越大越沉重、越滞后
 * 4. 装填节拍（时长与 reloadTime 对齐，闭锁声落在装填完成前一刻）：
 *    - 机枪（大弹链）：弹箱解脱 → 弹链入槽哗啦声 → 供弹盖扣合 → 拉机柄上膛「咔-锵」
 *    - 单发装填炮：炮闩开启 → 弹壳/余音轻金属声 → 炮弹滑入/装药入膛 → 炮闩闭锁（与 reloadTime 同步）
 *
 * 同一 WeaponFireSynth 既可在浏览器实时驱动（weaponAudioPlayer.ts），也可离线烘焙 WAV。
 */

import type { WeaponKind, WeaponSpec } from './types';
import { getWeaponSpec } from './catalog';
import { weaponCycleDuration } from './formulas';

export const WEAPON_AUDIO_SAMPLE_RATE = 44100;

export interface RenderedWeaponAudio {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
}

/* ───────────────────────── 武器声学画像（由 WeaponSpec 物理参数推导） ───────────────────────── */

export interface WeaponAcousticProfile {
  /** 设计一句话描述 */
  timbre: string;
  /** 低频冲击滑频起点 / 终点 Hz */
  boomF0: number;
  boomF1: number;
  boomTau: number;
  boomGain: number;
  /** 主爆燃噪声中心频率 Hz 与时间常数 */
  blastHz: number;
  blastQ: number;
  blastTau: number;
  blastGain: number;
  /** 点火脆响噪声中心频率 Hz */
  crackHz: number;
  crackGain: number;
  /** 身管 / 枪机金属共振模态 */
  barrelModes: Array<{ f: number; tau: number; w: number }>;
  ringGain: number;
  /** 后坐复进机械强度与时间点（秒） */
  mechAmp: number;
  /** 装填零件基准尺寸音高系数（越重越大越低沉） */
  partPitchScale: number;
  reloadTimbreNote: string;
}

export function deriveWeaponAcoustics(weapon: WeaponSpec): WeaponAcousticProfile {
  const c = Math.max(6, weapon.caliberMm);
  // 口径缩放系数：12.7mm ≈ 1.45，75mm ≈ 1.0，128mm ≈ 0.83
  const pitchScale = Math.pow(75 / c, 0.42);
  const impulse = Math.max(0, weapon.recoilImpulse);
  const impulseScale = Math.pow(Math.max(0.01, impulse) / 0.9, 0.32);

  const presets: Record<WeaponKind, Omit<WeaponAcousticProfile, 'partPitchScale'>> = {
    'machine-gun': {
      timbre: '12.7mm 重机枪：清脆密集的高压燃气爆点 + 枪机往复金属撞击，节奏快而干净，不带重炮闷尾',
      boomF0: 235,
      boomF1: 138,
      boomTau: 0.019,
      boomGain: 0.34,
      blastHz: 1480,
      blastQ: 1.05,
      blastTau: 0.023,
      blastGain: 0.32,
      crackHz: 3400,
      crackGain: 0.22,
      barrelModes: [
        { f: 1420, tau: 0.011, w: 0.55 },
        { f: 2680, tau: 0.008, w: 0.45 },
        { f: 4050, tau: 0.005, w: 0.3 },
      ],
      ringGain: 0.24,
      mechAmp: 1.0,
      reloadTimbreNote: '弹箱解脱咔哒 → 弹链铜壳入槽连续细碎金属哗啦 → 供弹盖拍合 → 拉机柄后拉/回位双段上膛',
    },
    'light-cannon': {
      timbre: '25mm 轻炮：紧凑脆亮的「砰—铛」机炮声，点火锐利、低频紧致，复进轻快，1 秒内完成装填闭锁',
      boomF0: 152,
      boomF1: 84,
      boomTau: 0.052,
      boomGain: 0.56,
      blastHz: 1020,
      blastQ: 0.95,
      blastTau: 0.052,
      blastGain: 0.44,
      crackHz: 2900,
      crackGain: 0.26,
      barrelModes: [
        { f: 920, tau: 0.034, w: 0.55 },
        { f: 1620, tau: 0.024, w: 0.42 },
        { f: 2680, tau: 0.014, w: 0.26 },
      ],
      ringGain: 0.28,
      mechAmp: 1.0,
      reloadTimbreNote: '炮闩轻开咔哒 → 空弹壳清亮叮当 → 炮弹推入滑槽金属摩擦 → 炮闩轻脆闭锁',
    },
    'standard-cannon': {
      timbre: '75mm 标准炮：精准饱满的中低频主炮轰鸣 + 出膛超音速脆响，声像干净不浑浊，1.9 秒标准装填节拍',
      boomF0: 98,
      boomF1: 48,
      boomTau: 0.105,
      boomGain: 0.8,
      blastHz: 730,
      blastQ: 0.95,
      blastTau: 0.095,
      blastGain: 0.54,
      crackHz: 2850,
      crackGain: 0.34,
      barrelModes: [
        { f: 540, tau: 0.068, w: 0.58 },
        { f: 1020, tau: 0.048, w: 0.42 },
        { f: 1760, tau: 0.028, w: 0.28 },
      ],
      ringGain: 0.32,
      mechAmp: 1.0,
      reloadTimbreNote: '重炮闩开锁落闩 → 空黄铜弹壳退出清响 → 定装炮弹滑入托弹盘沉响 → 炮闩沉重闭合锁定',
    },
    'heavy-cannon': {
      timbre: '128mm 重炮：雷霆般的深低频膛压冲击（次低频下潜至 ~27Hz）+ 粗重身管钢音震颤，巨大后坐冲撞与漫长 3.5s 装填威压',
      boomF0: 58,
      boomF1: 28,
      boomTau: 0.26,
      boomGain: 1.12,
      blastHz: 305,
      blastQ: 0.85,
      blastTau: 0.25,
      blastGain: 0.66,
      crackHz: 2200,
      crackGain: 0.26,
      barrelModes: [
        { f: 310, tau: 0.12, w: 0.62 },
        { f: 625, tau: 0.08, w: 0.45 },
        { f: 1090, tau: 0.045, w: 0.3 },
      ],
      ringGain: 0.38,
      mechAmp: 1.0,
      reloadTimbreNote: '重型立楔炮闩沉重开启 → 大口径弹壳沉重落地滚动金属声 → 重型弹头吊装推入（低沉闷响）→ 发射药装入 → 炮闩沉重闭锁',
    },
  };

  const base = presets[weapon.id] ?? presets['standard-cannon'];
  // 同时让自定义 WeaponSpec（非内置 ID）也能通过口径与后坐量合理映射
  const customScale = weapon.id in presets ? 1 : pitchScale;
  const ps = customScale;
  return {
    ...base,
    boomF0: base.boomF0 * (weapon.id in presets ? 1 : ps),
    boomF1: base.boomF1 * (weapon.id in presets ? 1 : ps),
    blastHz: base.blastHz * (weapon.id in presets ? 1 : Math.pow(ps, 0.6)),
    barrelModes: base.barrelModes.map((m) => ({ ...m, f: m.f * ps })),
    mechAmp: Math.min(1.6, Math.max(0.6, impulseScale)),
    partPitchScale: Math.min(1.35, Math.max(0.65, Math.pow(2.2 / Math.max(0.2, weapon.mass), 0.2))),
  };
}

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

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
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

function panGains(pan: number): [number, number] {
  const p = clamp(pan, -1, 1);
  return [1 - Math.max(0, p) * 0.65, 1 + Math.min(0, p) * 0.65];
}

/** 瞬态声音事件池：所有开火/装填声音都由精确排程的物理子事件叠加而成 */
class FxPool {
  private voices: FxVoice[] = [];

  clear(): void {
    this.voices.length = 0;
  }

  /** 单样本冲激 + 微量砂砾激励金属模态组（峰值可控） */
  clank(startSample: number, sr: number, modes: ReadonlyArray<{ f: number; tau: number; w: number }>, amp: number, pan = 0, seed = 1, burstSec = 0.002): void {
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
          // 仍需推进共振器余振
          return bank.process(0);
        }
        const u = 1 - k / burstN;
        const ex = k === 0 ? amp : amp * 0.2 * u * u * (rng() * 2 - 1);
        return bank.process(ex);
      },
    });
  }

  /** 滑频阻尼正弦（低频膛压冲击、金属闷击体） */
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
        const f = lerp(f0, f1, clamp(t / Math.max(0.008, sweepSec), 0, 1));
        phase += f / sr;
        const att = Math.min(1, t / 0.0008);
        return Math.sin(2 * Math.PI * phase) * amp * att * Math.exp(-t / tau);
      },
    });
  }

  /**
   * 带通衰减噪声爆发（膛口燃气爆裂、后坐摩擦、金属刮擦）
   * envelope: 'blast' 快起慢衰 | 'hiss' 平滑起落的包络
   */
  noise(startSample: number, sr: number, duration: number, freq: number, q: number, tau: number, amp: number, style: 'blast' | 'hiss' | 'scrape', pan = 0, seed = 3, freqEnd?: number): void {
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
        if (k % 64 === 0) {
          const fc = lerp(freq, fEnd, u);
          bp.set('bandpass', fc, q);
          comp = (amp * 0.42) / Math.max(0.02, 0.577 * Math.sqrt(fc / (q * sr)));
        }
        let env: number;
        if (style === 'blast') {
          env = Math.min(1, t / 0.0005) * Math.exp(-t / Math.max(0.001, tau));
        } else if (style === 'hiss') {
          env = Math.pow(Math.sin(Math.PI * u), 1.2);
        } else {
          // 金属刮擦：起伏摩擦包络
          env = Math.sin(Math.PI * Math.min(1, u * 1.05)) * (0.7 + 0.3 * Math.sin(t * 95));
        }
        return bp.process(rng() * 2 - 1) * env * comp;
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

/* ───────────────────────── 开火与装填排程 ───────────────────────── */

export interface WeaponFireOptions {
  /** 弹匣打空后是否自动开始装填并播放装填机械声（默认 true；纯净单发素材设为 false） */
  autoReload?: boolean;
  /** 最多自动装填次数（默认不限；射击节奏演示用 1 避免末尾再触发一次装填） */
  maxReloads?: number;
  /** 初始弹匣余量（默认 magazineSize） */
  initialAmmo?: number;
}

export interface WeaponFireTelemetry {
  ammo: number;
  magazineSize: number;
  isReloading: boolean;
  reloadRemaining: number;
  reloadTime: number;
  cooldownRemaining: number;
  fireInterval: number;
  shotsFired: number;
  triggerHeld: boolean;
}

export class WeaponFireSynth {
  readonly spec: WeaponSpec;
  readonly profile: WeaponAcousticProfile;
  readonly sampleRate: number;

  private readonly pool = new FxPool();
  /** 复用瞬态混音输出，避免实时音频线程逐采样分配数组 */
  private readonly fxOut: [number, number] = [0, 0];
  private readonly autoReload: boolean;
  private readonly maxReloads: number;
  private reloadCount = 0;
  private readonly baseSeed: number;

  private ammo: number;
  private cooldown = 0;
  private reloadTimer = 0;
  private reloading = false;
  private triggerHeld = false;
  private shotsFired = 0;
  private cursor = 0;
  private outHpL: Biquad;
  private outHpR: Biquad;
  private masterGain = 1;

  constructor(spec: WeaponSpec, sampleRate: number = WEAPON_AUDIO_SAMPLE_RATE, options: WeaponFireOptions = {}) {
    this.spec = spec;
    this.profile = deriveWeaponAcoustics(spec);
    this.sampleRate = sampleRate;
    this.autoReload = options.autoReload ?? true;
    this.maxReloads = options.maxReloads ?? Number.POSITIVE_INFINITY;
    this.baseSeed = hashString(spec.id);
    const mag = Math.max(1, Math.round(spec.magazineSize));
    this.ammo = Math.min(mag, Math.max(0, Math.round(options.initialAmmo ?? mag)));
    this.outHpL = new Biquad(sampleRate, 'highpass', 26, 0.707);
    this.outHpR = new Biquad(sampleRate, 'highpass', 26, 0.707);
  }

  setMasterGain(gain: number): void {
    this.masterGain = Math.max(0, gain);
  }

  /** 按住 / 松开扳机（按住期间按 fireInterval 与弹匣/装填规则连续击发） */
  setTriggerHeld(held: boolean): void {
    const was = this.triggerHeld;
    this.triggerHeld = held;
    if (held && !was) {
      this.tryFireImmediate();
    }
  }

  /** 立即击发一发（受装填/间隔约束）；成功返回 true */
  fireOnce(): boolean {
    return this.tryFireImmediate();
  }

  /** 手动装填（弹匣未满且未在装填时生效） */
  startReload(): boolean {
    if (this.reloading || this.ammo >= Math.max(1, Math.round(this.spec.magazineSize))) return false;
    this.beginReload(this.cursor);
    return true;
  }

  /** 清空未播放完的所有声音并补满弹药（用于重置试听） */
  reset(): void {
    this.pool.clear();
    this.reloading = false;
    this.reloadCount = 0;
    this.reloadTimer = 0;
    this.cooldown = 0;
    this.triggerHeld = false;
    this.ammo = Math.max(1, Math.round(this.spec.magazineSize));
  }

  getTelemetry(): WeaponFireTelemetry {
    return {
      ammo: this.ammo,
      magazineSize: Math.max(1, Math.round(this.spec.magazineSize)),
      isReloading: this.reloading,
      reloadRemaining: Math.max(0, this.reloadTimer),
      reloadTime: this.spec.reloadTime,
      cooldownRemaining: Math.max(0, this.cooldown),
      fireInterval: this.spec.fireInterval,
      shotsFired: this.shotsFired,
      triggerHeld: this.triggerHeld,
    };
  }

  private tryFireImmediate(): boolean {
    if (this.reloading || this.cooldown > 0 || this.ammo <= 0) return false;
    this.fireInternal(this.cursor);
    return true;
  }

  private fireInternal(n: number): void {
    const spec = this.spec;
    const p = this.profile;
    const sr = this.sampleRate;
    const shotIdx = this.shotsFired;
    this.shotsFired++;
    this.ammo = Math.max(0, this.ammo - 1);

    // 每发确定性随机种子 → 离线烘焙与实时重复行为一致且自然不呆板
    const rng = mulberry32(this.baseSeed + shotIdx * 2654435761);
    const pitchJ = 1 + (rng() - 0.5) * (this.spec.magazineSize > 4 ? 0.055 : 0.04);
    const ampJ = 0.92 + rng() * 0.16;
    const panJ = (rng() - 0.5) * 0.12;
    const s = n;

    // 1. 击发点火脆响（高中心频率极短噪声冲击）
    this.pool.noise(s, sr, 0.05, p.crackHz * pitchJ, 1.3, 0.008, p.crackGain * ampJ, 'blast', panJ - 0.06, 100 + shotIdx);

    // 2. 膛口燃气主爆裂（双带通：主体中频爆发 + 外层较高气压嘶鸣）
    this.pool.noise(s, sr, p.blastTau * 7, p.blastHz * pitchJ, p.blastQ, p.blastTau, p.blastGain * ampJ, 'blast', panJ, 200 + shotIdx);
    this.pool.noise(s, sr, 0.09, p.blastHz * 2.6 * pitchJ, 1.4, p.blastTau * 0.42, p.blastGain * 0.36 * ampJ, 'blast', panJ + 0.06, 300 + shotIdx);

    // 3. 低频炮口冲击体（滑频阻尼正弦；重炮额外补一记次低频压力体）
    this.pool.tone(s, sr, p.boomF0 * pitchJ, p.boomF1 * pitchJ, p.boomTau * 0.5, p.boomTau, p.boomGain * ampJ, 0);
    if (spec.recoilImpulse >= 0.7) {
      this.pool.tone(s, sr, p.boomF1 * 1.3, p.boomF1 * 0.85, p.boomTau, p.boomTau * 1.5, p.boomGain * 0.38 * ampJ, 0);
    }

    // 4. 身管 / 枪机金属共振
    this.pool.clank(s, sr, p.barrelModes.map((m) => ({ ...m, f: m.f * pitchJ })), p.ringGain * ampJ, panJ, 400 + shotIdx, 0.0028);

    // 5. 后坐滑轨与机械复进（按武器自身结构特征排程，间隔受 fireInterval 约束不重叠下一发）
    this.scheduleMechanism(s, rng, shotIdx);

    // 6. 间隔与自动装填（与 weaponCycleDuration 公式严格一致：最后一发后立即开始 reloadTime 装填）
    const interval = Math.max(0.03, spec.fireInterval);
    if (this.ammo <= 0 && this.autoReload && this.reloadCount < this.maxReloads) {
      this.reloadCount++;
      this.beginReload(n);
    } else {
      this.cooldown = interval;
    }
  }

  private scheduleMechanism(n: number, rng: () => number, shotIdx: number): void {
    const sr = this.sampleRate;
    const kind = this.spec.id;
    const scale = this.profile.partPitchScale;
    const imp = Math.max(0.01, this.spec.recoilImpulse);

    if (kind === 'machine-gun') {
      // 自动武器枪机往复：后坐缓冲撞击 (+24ms) 与枪机复进推弹撞击 (+52ms)
      const d1 = Math.min(0.03, this.spec.fireInterval * 0.28) * sr;
      const d2 = Math.min(0.056, this.spec.fireInterval * 0.56) * sr;
      this.pool.clank(n + Math.round(d1), sr, [
        { f: 1850 * scale, tau: 0.006, w: 0.6 },
        { f: 3100 * scale, tau: 0.004, w: 0.4 },
      ], 0.22, -0.1, 500 + shotIdx);
      this.pool.clank(n + Math.round(d2), sr, [
        { f: 2250 * scale, tau: 0.006, w: 0.65 },
        { f: 3750 * scale, tau: 0.004, w: 0.35 },
      ], 0.26, 0.1, 600 + shotIdx);
      return;
    }

    // 单发装填火炮的后坐行程与复进机
    const recoilDur = clamp(0.04 + imp * 0.08, 0.05, 0.26);
    const recoilFreq = clamp(1500 * scale, 420, 1800);
    this.pool.noise(n + Math.round(0.014 * sr), sr, recoilDur, recoilFreq, 1.1, recoilDur * 0.4, clamp(0.14 + imp * 0.06, 0.14, 0.4), 'hiss', 0, 700 + shotIdx);

    const slamAt = clamp(0.16 + imp * 0.06, 0.18, 0.36);
    const slamAmp = clamp(0.26 + imp * 0.07, 0.26, 0.52);
    this.pool.clank(n + Math.round(slamAt * sr), sr, [
      { f: 420 * scale, tau: 0.035, w: 0.6 },
      { f: 960 * scale, tau: 0.022, w: 0.45 },
      { f: 1840 * scale, tau: 0.012, w: 0.28 },
    ], slamAmp, 0.05, 800 + shotIdx);
    this.pool.tone(n + Math.round(slamAt * sr), sr, 115 * scale, 62 * scale, 0.04, 0.05, slamAmp * 0.55, 0);

    if (imp >= 1.5) {
      // 重炮座圈与车体受后坐冲击后的低频沉吟/金属微颤
      this.pool.tone(n + Math.round((slamAt + 0.06) * sr), sr, 58, 44, 0.14, 0.2, 0.22, 0);
      this.pool.noise(n + Math.round((slamAt + 0.12) * sr), sr, 0.28, 340, 6, 0.1, 0.08, 'scrape', -0.15, 900 + shotIdx, 270);
    } else {
      // 复进到位小金属碰响
      const retAt = Math.min(this.spec.fireInterval * 0.45, slamAt + 0.14);
      this.pool.clank(n + Math.round(retAt * sr), sr, [
        { f: 1350 * scale, tau: 0.012, w: 0.6 },
        { f: 2400 * scale, tau: 0.008, w: 0.4 },
      ], 0.15, -0.05, 850 + shotIdx);
    }
    void rng;
  }

  private beginReload(n: number): void {
    const R = Math.max(0.2, this.spec.reloadTime);
    this.reloading = true;
    this.reloadTimer = R;
    this.cooldown = 0;
    this.scheduleReloadEvents(n, R);
  }

  /** 装填机械节拍排程：最后一个闭锁动作峰值落在 R - lockLead 秒，保证装填完成时刚好闭锁到位 */
  private scheduleReloadEvents(n: number, R: number): void {
    const sr = this.sampleRate;
    const ps = this.profile.partPitchScale;
    const isBelt = Math.max(1, Math.round(this.spec.magazineSize)) > 4 || this.spec.id === 'machine-gun';

    const at = (u: number, fn: (sample: number) => void) => {
      const t = Math.min(R - 0.04, Math.max(0.01, u * R));
      fn(n + Math.round(t * sr));
    };

    if (isBelt) {
      // 机枪弹链装填：卸弹箱 → 弹链哗啦入槽 → 供弹盖拍合 → 拉机柄上膛
      at(0.05, (s) => {
        this.pool.clank(s, sr, [{ f: 1350 * ps, tau: 0.012, w: 0.6 }, { f: 2500 * ps, tau: 0.008, w: 0.4 }], 0.26, -0.25, 1101);
        this.pool.tone(s, sr, 190, 120, 0.02, 0.03, 0.16, -0.2);
      });
      at(0.2, (s) => {
        this.pool.tone(s, sr, 150, 95, 0.03, 0.045, 0.22, -0.2);
        this.pool.clank(s, sr, [{ f: 860, tau: 0.018, w: 0.6 }, { f: 1700, tau: 0.01, w: 0.4 }], 0.22, -0.2, 1102);
      });
      // 弹链弹壳细碎哗啦声（9 连细小错开金属碰撞，左右声像展开）
      at(0.32, (s) => {
        for (let i = 0; i < 9; i++) {
          const dtSamp = Math.round((i * 0.036 + (i % 2) * 0.009) * sr * Math.min(1.2, R / 2.5));
          const maxOff = Math.round(R * 0.72 * sr);
          if (s + dtSamp - n >= maxOff) break;
          const f = 2700 + (i % 3) * 420;
          this.pool.clank(s + dtSamp, sr, [
            { f: f * ps, tau: 0.007, w: 0.6 },
            { f: f * 1.53 * ps, tau: 0.004, w: 0.4 },
          ], 0.11 + (i % 3) * 0.025, -0.45 + i * 0.11, 1200 + i);
        }
      });
      at(0.72, (s) => {
        // 供弹盖拍合重响
        this.pool.clank(s, sr, [{ f: 1100 * ps, tau: 0.018, w: 0.6 }, { f: 2300 * ps, tau: 0.01, w: 0.45 }], 0.32, 0, 1301);
        this.pool.tone(s, sr, 220, 130, 0.02, 0.035, 0.2, 0);
      });
      // 拉机柄「咔—锵」两声：锚定装填结束时刻（后拉挂住 → 松手回位，装填完成即上膛就绪）
      const pullTime = Math.max(0.72 * R, R - 0.38);
      const pullSample = n + Math.round(pullTime * sr);
      const releaseSample = n + Math.round(Math.min(R - 0.1, pullTime + 0.16) * sr);
      const clickSample = pullSample + Math.round(0.045 * sr);
      this.pool.noise(pullSample, sr, 0.06, 1900, 2, 0.025, 0.2, 'scrape', 0.2, 1302);
      this.pool.clank(clickSample, sr, [{ f: 1600, tau: 0.012, w: 0.6 }, { f: 3100, tau: 0.007, w: 0.4 }], 0.3, 0.2, 1303);
      this.pool.clank(releaseSample, sr, [{ f: 1950 * ps, tau: 0.015, w: 0.65 }, { f: 3500 * ps, tau: 0.009, w: 0.45 }], 0.38, 0.15, 1304);
      this.pool.tone(releaseSample, sr, 240, 145, 0.015, 0.03, 0.22, 0.15);
      return;
    }

    // 单发装填炮：开闩 → 退壳轻响 → 推弹入膛（重炮分弹头+发射药两步） → 炮闩闭锁
    at(0.09, (s) => {
      // 炮闩开锁金属声 + 落闩闷响
      this.pool.noise(s, sr, 0.07, 1500 * ps, 2.2, 0.03, 0.18, 'scrape', -0.15, 1401);
      this.pool.clank(s + Math.round(0.035 * sr), sr, [
        { f: 620 * ps, tau: 0.03, w: 0.6 },
        { f: 1380 * ps, tau: 0.018, w: 0.4 },
      ], 0.3, -0.15, 1402);
      this.pool.tone(s + Math.round(0.035 * sr), sr, 135 * ps, 80 * ps, 0.025, 0.04, 0.22, -0.15);
    });

    at(0.27, (s) => {
      // 空黄铜弹壳退出清亮金属叮当（克制音量，增加精致感）
      this.pool.clank(s, sr, [
        { f: 3150, tau: 0.035, w: 0.55 },
        { f: 4680, tau: 0.022, w: 0.4 },
        { f: 5890, tau: 0.012, w: 0.25 },
      ], 0.13, 0.35, 1403, 0.0012);
      this.pool.clank(s + Math.round(0.075 * sr), sr, [
        { f: 2980, tau: 0.025, w: 0.6 },
        { f: 4420, tau: 0.016, w: 0.4 },
      ], 0.08, 0.45, 1404, 0.001);
    });

    if (this.spec.id === 'heavy-cannon') {
      // 重炮分装：重型弹头推入 → 发射药筒装入 → 炮闩沉重闭锁
      at(0.46, (s) => {
        this.pool.noise(s, sr, 0.2, 520, 1.2, 0.08, 0.2, 'hiss', -0.1, 1410, 380);
        this.pool.tone(s + Math.round(0.14 * sr), sr, 98, 62, 0.04, 0.07, 0.42, 0);
        this.pool.clank(s + Math.round(0.14 * sr), sr, [{ f: 380, tau: 0.05, w: 0.6 }, { f: 820, tau: 0.03, w: 0.4 }], 0.34, 0, 1411);
      });
      at(0.7, (s) => {
        this.pool.noise(s, sr, 0.14, 720, 1.4, 0.05, 0.16, 'hiss', 0.1, 1412, 520);
        this.pool.clank(s + Math.round(0.1 * sr), sr, [{ f: 540, tau: 0.04, w: 0.6 }, { f: 1180, tau: 0.025, w: 0.4 }], 0.32, 0.1, 1413);
      });
      at(0.86, (s) => {
        // 炮闩沉重闭合锁定（核心装填完成提示音）
        this.pool.clank(s, sr, [
          { f: 290, tau: 0.07, w: 0.65 },
          { f: 610, tau: 0.045, w: 0.45 },
          { f: 1290, tau: 0.025, w: 0.3 },
        ], 0.48, 0, 1414);
        this.pool.tone(s, sr, 92, 52, 0.04, 0.085, 0.46, 0);
        this.pool.clank(s + Math.round(0.045 * sr), sr, [{ f: 1820, tau: 0.014, w: 0.6 }, { f: 2900, tau: 0.008, w: 0.4 }], 0.24, 0, 1415);
      });
      return;
    }

    // 轻炮 / 标准炮定装弹：推弹入膛 → 炮闩闭锁
    at(0.56, (s) => {
      const dur = clamp(0.14 * (R / 1.7), 0.08, 0.24);
      this.pool.noise(s, sr, dur, 980 * ps, 1.4, dur * 0.35, 0.2, 'hiss', -0.05, 1420, 680 * ps);
      this.pool.tone(s + Math.round(dur * 0.8 * sr), sr, 135 * ps, 85 * ps, 0.03, 0.05, 0.32, 0);
    });
    at(0.87, (s) => {
      this.pool.clank(s, sr, [
        { f: 480 * ps, tau: 0.05, w: 0.62 },
        { f: 1060 * ps, tau: 0.03, w: 0.42 },
        { f: 1980 * ps, tau: 0.014, w: 0.26 },
      ], 0.4, 0, 1421);
      this.pool.tone(s, sr, 110 * ps, 62 * ps, 0.03, 0.065, 0.36, 0);
      this.pool.clank(s + Math.round(0.04 * sr), sr, [{ f: 2200 * ps, tau: 0.012, w: 0.6 }, { f: 3400 * ps, tau: 0.008, w: 0.4 }], 0.2, 0, 1422);
    });
  }

  processBlock(outL: Float32Array, outR: Float32Array, offset = 0, count = outL.length): void {
    const sr = this.sampleRate;
    const end = Math.min(outL.length, offset + count);
    for (let i = offset; i < end; i++) {
      const dt = 1 / sr;

      // 装填倒计时
      if (this.reloading) {
        this.reloadTimer -= dt;
        if (this.reloadTimer <= 0) {
          this.reloadTimer = 0;
          this.reloading = false;
          this.ammo = Math.max(1, Math.round(this.spec.magazineSize));
          this.cooldown = 0;
        }
      } else if (this.cooldown > 0) {
        this.cooldown = Math.max(0, this.cooldown - dt);
      }

      // 按住扳机自动连射（单发炮按 reloadTime 节奏循环；机枪按 fireInterval 连射）
      if (this.triggerHeld && !this.reloading && this.cooldown <= 0 && this.ammo > 0) {
        this.fireInternal(this.cursor);
      }

      const fx = this.pool.mixAt(this.cursor, this.fxOut);
      const l = this.outHpL.process(fx[0]) * this.masterGain;
      const r = this.outHpR.process(fx[1]) * this.masterGain;
      outL[i] = Math.tanh(l * 1.05) * 0.85;
      outR[i] = Math.tanh(r * 1.05) * 0.85;
      this.cursor++;
    }
  }
}

/* ───────────────────────── 离线素材渲染（Node / 浏览器通用） ───────────────────────── */

function resolveSpec(input: WeaponKind | WeaponSpec): WeaponSpec {
  return typeof input === 'string' ? getWeaponSpec(input) : input;
}

function normalizeClip(left: Float32Array, right: Float32Array, sampleRate: number, targetPeak: number, fadeInSec: number, fadeOutSec: number): RenderedWeaponAudio {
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

/** 纯净单发开火（不含装填机械声，方便游戏内自由叠加；时长足以容纳后坐复位尾音） */
export function renderWeaponSingleFire(input: WeaponKind | WeaponSpec, sampleRate: number = WEAPON_AUDIO_SAMPLE_RATE): RenderedWeaponAudio {
  const spec = resolveSpec(input);
  const synth = new WeaponFireSynth(spec, sampleRate, { autoReload: false });
  const tailDur = spec.id === 'machine-gun' ? 0.32 : clamp(0.65 + spec.recoilImpulse * 0.24, 0.75, 1.85);
  const n = Math.round(tailDur * sampleRate);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  synth.fireOnce();
  synth.processBlock(left, right, 0, n);
  return normalizeClip(left, right, sampleRate, 0.84, 0.0005, 0.04);
}

/** 纯装填机械音：总时长严格等于 reloadTime，闭锁声刚好落在装填结束时刻 */
export function renderWeaponReload(input: WeaponKind | WeaponSpec, sampleRate: number = WEAPON_AUDIO_SAMPLE_RATE): RenderedWeaponAudio {
  const spec = resolveSpec(input);
  const R = Math.max(0.2, spec.reloadTime);
  const n = Math.round(R * sampleRate);
  const mag = Math.max(1, Math.round(spec.magazineSize));
  const synth = new WeaponFireSynth(spec, sampleRate, { autoReload: false, initialAmmo: mag - 1 });
  synth.startReload();
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  synth.processBlock(left, right, 0, n);
  // 最后 35ms 短淡出，保证时长精确等于 reloadTime 且无截断爆音
  return normalizeClip(left, right, sampleRate, 0.82, 0.004, 0.035);
}

/** 射击节奏演示：机枪 2s 连射；单发炮连续打 2 发（中间完整呈现装填机械节拍） */
export function renderWeaponBurst(input: WeaponKind | WeaponSpec, sampleRate: number = WEAPON_AUDIO_SAMPLE_RATE): RenderedWeaponAudio {
  const spec = resolveSpec(input);
  const mag = Math.max(1, Math.round(spec.magazineSize));
  const cycle = weaponCycleDuration(spec);
  const holdSec = mag > 4 ? 2.0 : cycle + 0.03;
  const tailSec = mag > 4 ? 0.45 : spec.id === 'heavy-cannon' ? 1.7 : spec.id === 'standard-cannon' ? 1.05 : 0.85;
  const totalSec = holdSec + tailSec;
  const n = Math.round(totalSec * sampleRate);
  const holdSamples = Math.round(holdSec * sampleRate);

  const synth = new WeaponFireSynth(spec, sampleRate, { autoReload: true, maxReloads: 1 });
  const left = new Float32Array(n);
  const right = new Float32Array(n);

  synth.setTriggerHeld(true);
  synth.processBlock(left, right, 0, Math.min(holdSamples, n));
  synth.setTriggerHeld(false);
  if (n > holdSamples) synth.processBlock(left, right, holdSamples, n - holdSamples);

  return normalizeClip(left, right, sampleRate, 0.86, 0.001, 0.12);
}

/** 射击音效质检分析 */
export interface WeaponAudioStats {
  peak: number;
  rms: number;
  stereoCorrelation: number;
}

export function analyzeWeaponAudio(audio: Pick<RenderedWeaponAudio, 'left' | 'right'>): WeaponAudioStats {
  const { left, right } = audio;
  const n = left.length;
  let peak = 0;
  let sumSq = 0;
  let ll = 0;
  let rr = 0;
  let lr = 0;
  for (let i = 0; i < n; i++) {
    const l = left[i];
    const r = right[i];
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
    sumSq += (l * l + r * r) * 0.5;
    ll += l * l;
    rr += r * r;
    lr += l * r;
  }
  return {
    peak: Number(peak.toFixed(4)),
    rms: Number(Math.sqrt(sumSq / Math.max(1, n)).toFixed(4)),
    stereoCorrelation: Number((ll > 0 && rr > 0 ? lr / Math.sqrt(ll * rr) : 1).toFixed(4)),
  };
}

/** 编码 16-bit PCM 立体声 WAV */
export function encodeWeaponWav16(audio: Pick<RenderedWeaponAudio, 'left' | 'right' | 'sampleRate'>): Uint8Array {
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
