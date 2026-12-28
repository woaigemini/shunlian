/**
 * 终局音效合成模块（纯 TypeScript 程序化声学模型，无 DOM 依赖）
 *
 * 覆盖对局结束瞬间的两类关键声音，延续「精密沙盘 (Precision Sandbox)」声学体系——
 * 干净、有材质层次、绝不糊成一片噪音：
 *
 * 1. 基地摧毁爆炸 base-explosion（6.0s）：
 *    点火脆裂（3.4kHz 瞬态）→ 主爆轰（72→20Hz 次低频下潜 + 低频冲击体 + 中频燃气 + 36/72/118/204Hz
 *    钢制结构模态）→ 立体声去相关冲击波下扫 → 五次左右错落的连锁副爆（弹药 / 炮塔 / 能源单元）
 *    → 反应堆断电滑频（720→32Hz）→ 结构垮塌低频轰鸣与残骸坠落清响 → 长尾余震（40→20Hz）。
 *    与既有 baseAudio「基地被毁」终局音（反应堆断电 + 垮塌）分层叠加时，本素材补足主爆轰、
 *    立体声冲击波与更长的低频尾音。
 *
 * 2. 游戏胜利 victory（5.2s，D 大调 · 120 BPM）：
 *    引子（军鼓滚奏 + 低鼓推进 + 低铜管渐强 + 镲片反冲）→ 第一乐句 D 大调主和弦上
 *    D–A–D–F# 号角动机 → 第二乐句 I–IV–V（D–G–A）上行 A–B–C# 推进 → 3.0s 全奏 D 大调
 *    终止和弦 + 1175 / 1760 / 2349Hz 战术确认三连音（沿用基地火控锁定的确认音高语言）
 *    → 4.2s 收束落槌与尾音。铜管采用 PolyBLEP 锯齿 + 包络跟踪低通 + tanh 过载，
 *    左右微失谐双声部铺开，最后过一层轻量厅堂混响。
 *
 * 3. 平局 draw（4.8s，A 小调 · 96 BPM）：
 *    低调引子 → A–C–E–A 沉稳号角动机 → F–G–A 上行推进 → 开放式 A 小调长音（不解决到 D 大调）
 *    → 轻定音鼓落点与低音余振渐隐，表达势均力敌、未分胜负。
 *
 * 4. 终局演示 demo（6.45s）：
 *    还原游戏内实际混音：既有 base-destroyed 终局音 + 新基地摧毁爆炸 + 延迟
 *    OUTCOME_VICTORY_DELAY_SEC（1.25s）进入的胜利号角，用于试听页与烘焙对照。
 *
 * 同一套离线渲染函数同时用于：Node 烘焙 WAV（scripts/bake-outcome-audio.mjs）与浏览器试听 / 游戏播放
 * （outcomeAudioPlayer.ts）；全部随机量来自固定种子 PRNG，逐采样可复现。
 */

import { renderBaseDestroyedClip } from '../baseAudio/baseAudio';

export const OUTCOME_AUDIO_SAMPLE_RATE = 44100;

/** 游戏胜利号角时长（秒） */
export const OUTCOME_VICTORY_DURATION = 5.2;
/** 平局号角时长（秒，A 小调 96 BPM 中性收束） */
export const OUTCOME_DRAW_DURATION = 4.8;
/** 基地摧毁爆炸时长（秒） */
export const OUTCOME_EXPLOSION_DURATION = 6.0;
/** 游戏内基地爆炸后延迟多久进入胜利号角（秒）：先让主爆轰与冲击波炸开，再让号角接管 */
export const OUTCOME_VICTORY_DELAY_SEC = 1.25;
/** 平局时延迟进入中性号角（秒）：与终局界面 0.6s 爆炸演出后的淡入节奏衔接 */
export const OUTCOME_DRAW_DELAY_SEC = 0.8;
/** 终局演示总时长（秒）= 延迟 + 胜利号角 */
export const OUTCOME_DEMO_DURATION = OUTCOME_VICTORY_DELAY_SEC + OUTCOME_VICTORY_DURATION;

/**
 * 游戏内终局混音参数（GameApp 与终局演示 WAV 共用同一套数值）：
 * 各播放器主音量 0.85；基地被毁时保留既有 baseAudio 'destroyed'（0.85），叠加新爆炸（0.8），
 * 玩家胜利时延迟播放胜利号角（0.9），平局时延迟播放中性号角（0.85）。
 */
export const OUTCOME_GAME_MIX = Object.freeze({
  masterVolume: 0.85,
  baseDestroyedGain: 0.85,
  explosionGain: 0.8,
  victoryGain: 0.9,
  drawGain: 0.85,
});

export interface RenderedOutcomeAudio {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
}

/* ───────────────────────── 素材索引与设计说明 ───────────────────────── */

export type OutcomeClipKind = 'base-explosion' | 'victory' | 'draw' | 'demo';

export interface OutcomeClipInfo {
  readonly kind: OutcomeClipKind;
  readonly label: string;
  readonly file: string;
  readonly loop: boolean;
  /** 该素材由哪条游戏规则 / 事件驱动 */
  readonly drivenBy: string;
  /** 声学设计一句话 */
  readonly note: string;
}

export const OUTCOME_CLIP_ORDER: readonly OutcomeClipKind[] = ['base-explosion', 'victory', 'draw', 'demo'];

export const OUTCOME_CLIP_INFO: Readonly<Record<OutcomeClipKind, OutcomeClipInfo>> = Object.freeze({
  'base-explosion': {
    kind: 'base-explosion',
    label: '基地摧毁爆炸',
    file: 'base-destroyed-explosion.wav',
    loop: false,
    drivenBy: '基地 HP 归零 → baseDestroyed 事件',
    note: '点火脆裂 + 72→20Hz 主爆轰 + 立体声冲击波 + 五次连锁副爆 + 断电滑频 + 结构垮塌 + 长尾余震',
  },
  victory: {
    kind: 'victory',
    label: '游戏胜利 · 终局号角',
    file: 'victory-fanfare.wav',
    loop: false,
    drivenBy: 'victory.winner === player（敌方基地被毁）',
    note: 'D 大调 120 BPM 军乐号角：D–A–D–F# 动机 → A–B–C# 上行 → D 大调全奏 + 1175/1760/2349Hz 战术确认三连音',
  },
  draw: {
    kind: 'draw',
    label: '平局 · 中性终局号角',
    file: 'draw-fanfare.wav',
    loop: false,
    drivenBy: 'victory.winner === null（双方基地同帧熔毁 / 20 分钟超时）',
    note: 'A 小调 96 BPM 中性号角：低调引子 → A–C–E–A 沉稳动机 → F–G–A 上行 → 开放式 A 小调长音（不解决），表达势均力敌、未分胜负',
  },
  demo: {
    kind: 'demo',
    label: '终局演示 · 爆炸 + 胜利',
    file: 'finale-demo.wav',
    loop: false,
    drivenBy: 'baseDestroyed → 1.25s → victory（游戏内实际混音）',
    note: '既有基地终局音 + 新基地摧毁爆炸 + 延迟 1.25s 进入的胜利号角，还原游戏内终局听感',
  },
});

export interface OutcomeTimelineEvent {
  readonly t: number;
  readonly label: string;
  readonly detail: string;
}

/** 三段素材的时间线节点（试听页进度刻度、manifest 与测试共用） */
export const OUTCOME_TIMELINES: Readonly<Record<OutcomeClipKind, readonly OutcomeTimelineEvent[]>> = Object.freeze({
  'base-explosion': Object.freeze([
    { t: 0.0, label: '点火 · 主爆轰', detail: '3.4kHz 点火脆裂 + 72→20Hz 次低频下潜 + 145/430Hz 燃气冲击 + 结构模态' },
    { t: 0.05, label: '冲击波', detail: '左右去相关下扫带通，从 1050/1250Hz 压到 130/150Hz' },
    { t: 0.22, label: '连锁副爆 ×5', detail: '0.22 / 0.48 / 0.82 / 1.18 / 1.62s 左右错落的弹药与能源单元殉爆' },
    { t: 0.95, label: '反应堆断电', detail: '720→32Hz 滑频渐熄' },
    { t: 1.05, label: '结构垮塌', detail: '92Hz 低频轰鸣 + 175Hz 金属应力刮擦 + 残骸坠落清响' },
    { t: 2.3, label: '余震尾音', detail: '40→20Hz 次低频余震，6.0s 前渐隐收束' },
  ]),
  victory: Object.freeze([
    { t: 0.0, label: '引子', detail: '军鼓 32 分滚奏渐强 + 低鼓推进 + 低铜管渐强 + 镲片反冲' },
    { t: 0.5, label: 'D–A–D–F#', detail: 'D 大调主和弦落点，小号抛出 D–A–D–F# 号角动机' },
    { t: 2.0, label: 'A–B–C#', detail: 'I–IV–V（D–G–A）上行推进，2.75s 军鼓过门' },
    { t: 3.0, label: '全奏终止', detail: 'D 大调全编制长音 + 合唱铺底 + 1175/1760/2349Hz 战术确认三连音' },
    { t: 4.2, label: '收束落槌', detail: 'D 大调短促重音 + 低音余振，5.2s 渐隐' },
  ]),
  draw: Object.freeze([
    { t: 0.0, label: '低调引子', detail: '军鼓轻滚 + 低鼓推进 + 低铜管 A 小调渐强，克制不张扬' },
    { t: 0.6, label: 'A–C–E–A', detail: 'A 小调沉稳号角动机，音程逐级上行' },
    { t: 2.0, label: 'F–G–A', detail: 'F 大调 → G 大调 → A 小调上行推进，带一点张力' },
    { t: 3.0, label: '开放式长音', detail: 'A 小调开放和弦长音（A–E–A–C），不解决到 D 大调' },
    { t: 3.9, label: '收束余振', detail: '轻定音鼓落点 + A 低音余振，4.8s 渐隐' },
  ]),
  demo: Object.freeze([
    { t: 0.0, label: '基地被毁', detail: '既有 base-destroyed 终局音 + 新基地摧毁爆炸同时触发' },
    { t: 1.25, label: '胜利号角进入', detail: '玩家胜利，延迟 1.25s 进入 D 大调终局号角' },
    { t: 6.45, label: '结束', detail: '胜利号角尾音收束' },
  ]),
});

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

/** 等功率声像：pan = 0 时左右均为 1，±1 时完全偏向一侧（终局音效需要比基地防御更宽的立体声场） */
function panGains(pan: number): [number, number] {
  const p = clamp(pan, -1, 1);
  const angle = (p + 1) * Math.PI * 0.25;
  return [Math.cos(angle) * Math.SQRT2, Math.sin(angle) * Math.SQRT2];
}

interface BeepOptions {
  attack?: number;
  release?: number;
  /** 0 或省略表示持续音；大于 0 时叠加指数衰减 */
  decayTau?: number;
  harmonic2?: number;
  harmonic3?: number;
}

interface BrassOptions {
  /** 起音时间（秒），默认 0.03 */
  attack?: number;
  /** 释放时间（秒），默认 0.14 */
  release?: number;
  /** 亮度 0..1：决定包络跟踪低通的峰值截止与 tanh 过载量，默认 0.55 */
  brightness?: number;
  /** 颤音频率（Hz，0 = 无），默认 0 */
  vibratoHz?: number;
  /** 颤音深度（音分），默认 0 */
  vibratoCents?: number;
  /** 失谐（音分），默认 0 */
  detuneCents?: number;
  /** 气噪量 0..1（合唱 / 长音铺底用），默认 0 */
  breath?: number;
}

type NoiseStyle = 'blast' | 'hiss' | 'scrape' | 'swell' | 'rumble';

/** 瞬态声音事件池：所有终局声音都由精确排程的物理子事件叠加而成 */
class FxPool {
  private voices: FxVoice[] = [];

  /** 单样本冲激 + 微量砂砾激励金属模态组（峰值可控） */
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

  /** 滑频阻尼正弦（次低频下潜、低频冲击体、军鼓 / 定音鼓鼓腔） */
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
   * - blast  点火 / 爆炸瞬态（快起 + 指数衰减）
   * - hiss   气流 / 冲击波（sin(πu) 先扬后抑）
   * - scrape 金属刮擦 / 结构应力（带 95Hz 抖动）
   * - swell  镲片反冲渐强（u^2.4 推到结束前收住）
   * - rumble 垮塌 / 余震低频轰鸣（0.3s 渐起后指数衰减）
   */
  noise(
    startSample: number,
    sr: number,
    duration: number,
    freq: number,
    q: number,
    tau: number,
    amp: number,
    style: NoiseStyle,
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
        } else if (style === 'swell') {
          env = Math.pow(u, 2.4) * Math.min(1, (1 - u) / 0.05);
        } else {
          const att = Math.min(1, t / 0.3);
          env = att * Math.exp(-Math.max(0, t - 0.3) / Math.max(0.05, tau));
        }
        return bp.process(rng() * 2 - 1) * env * comp;
      },
    });
  }

  /** 带起落包络的谐波电子音（战术确认三连音、断电滑频、余韵） */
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

  /**
   * 铜管 / 合唱铺底声部：PolyBLEP 锯齿 + 包络跟踪低通 + tanh 过载。
   * 低通截止随起音迅速打开、随后略微回落到持续亮度，模拟铜管「亮起音 → 厚持续」；
   * 可选颤音（延迟进入）与气噪，用于小号长音与合唱铺底。
   */
  brass(
    startSample: number,
    sr: number,
    freq: number,
    duration: number,
    amp: number,
    pan = 0,
    opts: BrassOptions = {},
  ): void {
    const attack = Math.max(0.004, opts.attack ?? 0.03);
    const release = Math.max(0.01, opts.release ?? 0.14);
    const brightness = clamp(opts.brightness ?? 0.55, 0, 1);
    const vibHz = Math.max(0, opts.vibratoHz ?? 0);
    const vibCents = Math.max(0, opts.vibratoCents ?? 0);
    const breath = Math.max(0, opts.breath ?? 0);
    const f0 = freq * Math.pow(2, (opts.detuneCents ?? 0) / 1200);
    const baseCut = Math.max(110, f0 * 1.05);
    const peakCut = clamp(f0 * (2.2 + 9.5 * brightness), baseCut + 80, sr * 0.42);
    const lp = new Biquad(sr, 'lowpass', baseCut, 0.85);
    const len = Math.max(32, Math.ceil(duration * sr));
    const rng = mulberry32(
      (Math.round(freq * 131 + startSample + (opts.detuneCents ?? 0) * 17) ^ 0x5bd1e995) >>> 0,
    );
    const [panL, panR] = panGains(pan);
    const drive = 1.1 + brightness * 1.6;
    // 确定性随机初相：避免多个铜管声部的锯齿谐波彼此锁相，导致旋律与和弦谐波系统性相消
    let phase = rng();
    this.voices.push({
      startSample,
      lengthSamples: len,
      panL,
      panR,
      tick: (k) => {
        const t = k / sr;
        let env = 1;
        if (t < attack) env = t / attack;
        else if (t > duration - release) env = Math.max(0, (duration - t) / release);
        const vib =
          vibHz > 0 && vibCents > 0 && t > 0.09
            ? vibCents * Math.min(1, (t - 0.09) / 0.2) * Math.sin(2 * Math.PI * vibHz * t)
            : 0;
        const dt = (f0 * Math.pow(2, vib / 1200)) / sr;
        phase += dt;
        if (phase >= 1) phase -= 1;
        // PolyBLEP 抗混叠锯齿
        let s = 2 * phase - 1;
        if (phase < dt) {
          const x = phase / dt;
          s -= x + x - x * x - 1;
        } else if (phase > 1 - dt) {
          const x = (phase - 1) / dt;
          s -= x * x + x + x + 1;
        }
        const open = Math.min(1, t / Math.max(0.006, attack * 1.15));
        const settle = 0.72 + 0.28 * Math.exp(-Math.max(0, t - attack) / 0.4);
        if (k % 32 === 0) lp.set('lowpass', baseCut + (peakCut - baseCut) * open * settle, 0.85);
        const y = Math.tanh(lp.process(s) * drive);
        const air = breath > 0 ? (rng() * 2 - 1) * breath : 0;
        return (y + air) * amp * env;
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

function renderPool(pool: FxPool, duration: number, sampleRate: number, highpassHz = 24): RenderedOutcomeAudio {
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

function normalizeOutcomeAudio(
  audio: RenderedOutcomeAudio,
  targetPeak: number,
  fadeInSec: number,
  fadeOutSec: number,
): RenderedOutcomeAudio {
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

/* ───────────────────────── 轻量厅堂混响（Schroeder 梳状延迟） ───────────────────────── */

interface HallOptions {
  /** 湿声比例（0–1），默认 0.2 */
  wet?: number;
  /** 反馈系数（0–0.95），越大尾音越长 */
  feedback?: number;
  /** 反馈路径一阶低通截止（Hz） */
  dampHz?: number;
  /** 预延迟（秒） */
  preDelaySec?: number;
  /** 混响发送高通（Hz）：避免低频进入混响糊成一片 */
  highpassHz?: number;
}

function reverbChannel(
  input: Float32Array,
  sr: number,
  delaysMs: readonly number[],
  feedback: number,
  dampHz: number,
): Float32Array {
  const n = input.length;
  const out = new Float32Array(n);
  const combs = delaysMs.map((ms) => {
    const size = Math.max(8, Math.round((ms / 1000) * sr));
    return { buf: new Float32Array(size), idx: 0, lp: 0 };
  });
  const damp = Math.exp((-2 * Math.PI * dampHz) / sr);
  for (let i = 0; i < n; i++) {
    const x = input[i];
    let acc = 0;
    for (let c = 0; c < combs.length; c++) {
      const comb = combs[c];
      const y = comb.buf[comb.idx];
      comb.lp = y * (1 - damp) + comb.lp * damp;
      comb.buf[comb.idx] = x + comb.lp * feedback;
      comb.idx += 1;
      if (comb.idx >= comb.buf.length) comb.idx = 0;
      acc += y;
    }
    out[i] = acc / combs.length;
  }
  return out;
}

function applyHall(audio: RenderedOutcomeAudio, opts: HallOptions = {}): RenderedOutcomeAudio {
  const { left, right, sampleRate } = audio;
  const n = left.length;
  const wet = clamp(opts.wet ?? 0.2, 0, 1);
  const feedback = clamp(opts.feedback ?? 0.82, 0, 0.95);
  const dampHz = opts.dampHz ?? 4500;
  const pre = Math.max(0, Math.round((opts.preDelaySec ?? 0.02) * sampleRate));
  const hpCut = opts.highpassHz ?? 200;
  const hpL = new Biquad(sampleRate, 'highpass', hpCut, 0.707);
  const hpR = new Biquad(sampleRate, 'highpass', hpCut, 0.707);
  const sendL = new Float32Array(n);
  const sendR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const j = i - pre;
    sendL[i] = j >= 0 ? hpL.process(left[j]) : 0;
    sendR[i] = j >= 0 ? hpR.process(right[j]) : 0;
  }
  const revL = reverbChannel(sendL, sampleRate, [29.7, 37.1, 41.1, 43.7], feedback, dampHz);
  const revR = reverbChannel(sendR, sampleRate, [31.3, 35.9, 40.3, 45.1], feedback, dampHz);
  const outL = new Float32Array(n);
  const outR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    outL[i] = left[i] + revL[i] * wet;
    outR[i] = right[i] + revR[i] * wet;
  }
  return { left: outL, right: outR, sampleRate, duration: audio.duration };
}

/* ───────────────────────── 1. 基地摧毁爆炸（6.0s） ───────────────────────── */

export interface BaseExplosionRenderOptions {
  sampleRate?: number;
}

/**
 * 基地摧毁爆炸：
 * 0.00s 点火脆裂 + 主爆轰（72→20Hz 次低频下潜、低频冲击体、中频燃气、36/72/118/204Hz 结构模态）
 * → 0.05s 起立体声去相关冲击波下扫
 * → 0.22 / 0.48 / 0.82 / 1.18 / 1.62s 五次左右错落的连锁副爆
 * → 0.95s 反应堆断电滑频（720→32Hz）
 * → 1.05s 起结构垮塌低频轰鸣 + 残骸坠落清响
 * → 2.3s 长尾余震与终末低频，6.0s 前渐隐收束。
 */
export function renderBaseExplosionClip(options: BaseExplosionRenderOptions = {}): RenderedOutcomeAudio {
  const sr = options.sampleRate ?? OUTCOME_AUDIO_SAMPLE_RATE;
  const duration = OUTCOME_EXPLOSION_DURATION;
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);

  // 1. 点火闪光（0.000s）：高频脆裂 + 瞬态
  pool.noise(0, sr, 0.05, 3400, 1.1, 0.011, 0.52, 'blast', -0.04, 6101);
  pool.noise(0, sr, 0.16, 1500, 0.9, 0.045, 0.48, 'blast', 0.03, 6102);

  // 2. 主爆轰（0.000s）：次低频下潜 + 低频冲击体 + 中频燃气 + 结构模态
  pool.tone(0, sr, 72, 20, 0.62, 1.08, 1.0, 0);
  pool.tone(0, sr, 104, 30, 0.42, 0.58, 0.62, 0);
  pool.noise(0, sr, 2.1, 145, 0.7, 0.58, 0.85, 'blast', 0, 6103);
  pool.noise(0, sr, 1.0, 430, 0.9, 0.3, 0.58, 'blast', 0, 6104);
  pool.noise(0, sr, 0.42, 1000, 1.1, 0.12, 0.42, 'blast', 0, 6105);
  pool.clank(
    0,
    sr,
    [
      { f: 31, tau: 0.72, w: 0.5 },
      { f: 57, tau: 0.52, w: 0.4 },
      { f: 94, tau: 0.34, w: 0.3 },
      { f: 162, tau: 0.2, w: 0.22 },
      { f: 286, tau: 0.11, w: 0.16 },
      { f: 512, tau: 0.06, w: 0.1 },
    ],
    0.56,
    0,
    6106,
    0.009,
  );

  // 3. 冲击波掠过（0.04–1.6s）：左右去相关、下扫带通
  pool.noise(at(0.04), sr, 1.15, 1050, 0.75, 0.45, 0.34, 'hiss', -0.6, 6107, 130);
  pool.noise(at(0.05), sr, 1.25, 1250, 0.75, 0.5, 0.34, 'hiss', 0.6, 6108, 150);
  pool.noise(at(0.06), sr, 1.5, 760, 0.7, 0.55, 0.3, 'blast', 0, 6109, 90);

  // 4. 连锁副爆：弹药 / 炮塔 / 能源单元在废墟中接连殉爆，左右错落
  const secondary = (t: number, pan: number, power: number, f0: number, seed: number): void => {
    const s = at(t);
    pool.tone(s, sr, f0, f0 * 0.36, 0.12, 0.3 * power, 0.62 * power, pan);
    pool.tone(s, sr, f0 * 1.5, f0 * 0.5, 0.1, 0.18 * power, 0.34 * power, pan);
    pool.noise(s, sr, 0.85, 380 * power + 160, 0.85, 0.2 * power, 0.44 * power, 'blast', pan, seed);
    pool.noise(s, sr, 0.05, 2400, 1.2, 0.01, 0.24 * power, 'blast', pan, seed + 1);
    pool.clank(
      s,
      sr,
      [
        { f: 520 * power + 120, tau: 0.06, w: 0.55 },
        { f: 1040 * power + 220, tau: 0.036, w: 0.4 },
        { f: 1900 * power + 400, tau: 0.018, w: 0.25 },
      ],
      0.26 * power,
      pan,
      seed + 2,
    );
  };
  secondary(0.22, -0.45, 0.95, 82, 6120);
  secondary(0.48, 0.48, 0.9, 74, 6130);
  secondary(0.82, -0.22, 0.82, 66, 6140);
  secondary(1.18, 0.32, 0.72, 60, 6150);
  secondary(1.62, -0.52, 0.6, 55, 6160);

  // 5. 反应堆断电滑频（0.95–3.45s）
  pool.beep(at(0.95), sr, 720, 32, 2.5, 0.17, 0, {
    attack: 0.03,
    release: 0.9,
    decayTau: 2.4,
    harmonic2: 0.32,
    harmonic3: 0.12,
  });

  // 6. 结构垮塌与低频轰鸣（1.05–4.65s）
  pool.noise(at(1.05), sr, 3.6, 92, 0.65, 1.6, 0.34, 'rumble', 0, 6170);
  pool.noise(at(1.15), sr, 2.6, 175, 1.4, 1.1, 0.16, 'scrape', -0.12, 6171, 105);

  // 7. 残骸坠落（1.36–3.92s）
  const debris: ReadonlyArray<readonly [number, number, number]> = [
    [1.36, -0.38, 0.22],
    [1.64, 0.3, 0.19],
    [2.0, -0.14, 0.15],
    [2.42, 0.42, 0.12],
    [2.88, -0.3, 0.095],
    [3.38, 0.16, 0.07],
    [3.92, -0.2, 0.05],
  ];
  for (let i = 0; i < debris.length; i++) {
    const [sec, pan, amp] = debris[i];
    pool.clank(
      at(sec),
      sr,
      [
        { f: 380 + i * 42, tau: 0.055, w: 0.55 },
        { f: 790 + i * 75, tau: 0.032, w: 0.4 },
        { f: 1460 + i * 120, tau: 0.018, w: 0.25 },
      ],
      amp,
      pan,
      6180 + i,
    );
    pool.tone(at(sec), sr, 88 - i * 4, 46, 0.05, 0.08, amp * 0.8, pan);
  }

  // 8. 余震与终末低频尾音（2.1–5.9s）
  pool.tone(at(2.3), sr, 40, 20, 1.1, 1.7, 0.3, 0);
  pool.noise(at(2.1), sr, 3.8, 58, 0.5, 1.9, 0.2, 'rumble', 0, 6190);
  pool.clank(
    at(4.55),
    sr,
    [
      { f: 260, tau: 0.07, w: 0.55 },
      { f: 560, tau: 0.04, w: 0.4 },
    ],
    0.06,
    0.12,
    6191,
  );

  const dry = renderPool(pool, duration, sr, 18);
  const wet = applyHall(dry, { wet: 0.24, feedback: 0.86, dampHz: 3200, preDelaySec: 0.03, highpassHz: 90 });
  return normalizeOutcomeAudio(wet, 0.92, 0.0005, 0.7);
}

/* ───────────────────────── 2. 游戏胜利 · 终局号角（5.2s，D 大调 120 BPM） ───────────────────────── */

export interface VictoryRenderOptions {
  sampleRate?: number;
}

/** 终局号角音高表（Hz）：胜利使用 D 大调，平局使用 A 小调 */
const NOTE = Object.freeze({
  D2: 73.42,
  F2: 87.31,
  G2: 98.0,
  A2: 110.0,
  C3: 130.81,
  D3: 146.83,
  E3: 164.81,
  F3: 174.61,
  G3: 196.0,
  A3: 220.0,
  B3: 246.94,
  C4: 261.63,
  Cs4: 277.18,
  D4: 293.66,
  E4: 329.63,
  F4: 349.23,
  Fs4: 369.99,
  G4: 392.0,
  A4: 440.0,
  B4: 493.88,
  Cs5: 554.37,
  D5: 587.33,
  Fs5: 739.99,
  D6: 1174.66,
  A6: 1760.0,
  D7: 2349.32,
});

function addSnare(pool: FxPool, start: number, sr: number, amp: number, pan: number, seed: number): void {
  pool.noise(start, sr, 0.12, 1850, 0.9, 0.042, amp, 'blast', pan, seed);
  pool.noise(start, sr, 0.07, 3900, 1.1, 0.018, amp * 0.5, 'blast', pan, seed + 1);
  pool.tone(start, sr, 215, 155, 0.02, 0.045, amp * 0.5, pan);
}

function addTimpani(pool: FxPool, start: number, sr: number, freq: number, amp: number, pan = 0, seed = 1): void {
  pool.tone(start, sr, freq * 1.28, freq * 0.86, 0.08, 0.3, amp, pan);
  pool.tone(start, sr, freq * 1.98, freq * 1.5, 0.05, 0.13, amp * 0.3, pan);
  pool.noise(start, sr, 0.2, Math.max(120, freq * 3.4), 0.85, 0.055, amp * 0.36, 'blast', pan, seed);
  pool.clank(
    start,
    sr,
    [
      { f: freq * 0.5, tau: 0.28, w: 0.5 },
      { f: freq, tau: 0.2, w: 0.36 },
      { f: freq * 1.7, tau: 0.1, w: 0.2 },
    ],
    amp * 0.22,
    pan,
    seed + 1,
    0.004,
  );
}

function addCrash(pool: FxPool, start: number, sr: number, amp: number, pan: number, seed: number): void {
  pool.noise(start, sr, 1.6, 6400, 0.7, 0.52, amp, 'blast', pan, seed, 4600);
  pool.noise(start, sr, 1.1, 3400, 0.9, 0.3, amp * 0.5, 'blast', pan, seed + 1, 2500);
  pool.noise(start, sr, 0.08, 8600, 1.2, 0.02, amp * 0.5, 'blast', pan, seed + 2);
}

/**
 * 游戏胜利 · 终局号角（D 大调，120 BPM，5.2s）：
 * - 0.00–0.50s 引子：军鼓 32 分滚奏渐强、低鼓推进、低铜管渐强、镲片反冲；
 * - 0.50–1.95s 第一乐句：D 大调主和弦落点，小号 D–A–D–F# 号角动机（F# 长音带颤音），1.75s 军鼓过门；
 * - 2.00–3.00s 第二乐句：I–IV–V（D–G–A）上行 A–B–C# 推进；
 * - 3.00–4.20s 终止全奏：D 大调全编制长音 + 合唱铺底 + 1175/1760/2349Hz 战术确认三连音；
 * - 4.20–5.20s 收束落槌：D 大调短促重音 + 低音余振 + 确认音余韵渐隐。
 */
export function renderVictoryClip(options: VictoryRenderOptions = {}): RenderedOutcomeAudio {
  const sr = options.sampleRate ?? OUTCOME_AUDIO_SAMPLE_RATE;
  const duration = OUTCOME_VICTORY_DURATION;
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);

  /** 铜管齐奏：左右微失谐双声部（±6 音分）铺开宽度 */
  const brassNote = (t: number, freq: number, dur: number, amp: number, opts: BrassOptions = {}, pan = 0): void => {
    const s = at(t);
    pool.brass(s, sr, freq, dur, amp * 0.6, pan - 0.24, { ...opts, detuneCents: -6 });
    pool.brass(s, sr, freq, dur, amp * 0.6, pan + 0.24, { ...opts, detuneCents: 6 });
  };
  const chord = (
    t: number,
    dur: number,
    freqs: readonly number[],
    amp: number,
    opts: BrassOptions = {},
  ): void => {
    for (const f of freqs) brassNote(t, f, dur, amp, opts);
  };

  // ── 引子 0.00–0.50s：军鼓滚奏 + 低鼓推进 + 低铜管渐强 + 镲片反冲 ──
  for (let i = 0; i < 8; i++) {
    const t = i * 0.0625;
    const k = i / 7;
    addSnare(pool, at(t), sr, 0.1 + 0.26 * k, i % 2 === 0 ? -0.08 : 0.08, 5100 + i);
  }
  addTimpani(pool, at(0), sr, NOTE.D2, 0.22, 0, 5110);
  addTimpani(pool, at(0.25), sr, NOTE.D2, 0.3, 0, 5111);
  brassNote(0, NOTE.D2, 0.52, 0.34, { attack: 0.3, release: 0.08, brightness: 0.25 });
  brassNote(0, NOTE.A2, 0.52, 0.22, { attack: 0.32, release: 0.08, brightness: 0.22 });
  pool.noise(at(0), sr, 0.56, 5200, 0.8, 0.5, 0.26, 'swell', 0, 5120);

  // ── 第一乐句 0.50–1.95s：D 大调主和弦 + D–A–D–F# 号角动机 ──
  addTimpani(pool, at(0.5), sr, NOTE.D2, 0.62, 0, 5201);
  addCrash(pool, at(0.5), sr, 0.34, 0, 5202);
  addSnare(pool, at(0.5), sr, 0.32, 0, 5203);
  chord(0.5, 0.78, [NOTE.D2, NOTE.D3, NOTE.A3, NOTE.D4, NOTE.Fs4], 0.26, { brightness: 0.42 });
  brassNote(0.5, NOTE.D2, 0.78, 0.42, { brightness: 0.32 });
  pool.tone(at(0.5), sr, NOTE.D2 * 1.02, NOTE.D2 * 0.94, 0.08, 0.5, 0.2, 0);
  // 小号主旋律
  brassNote(0.5, NOTE.D4, 0.26, 0.46, { brightness: 0.7, attack: 0.02, release: 0.05 }, 0.12);
  brassNote(0.75, NOTE.A4, 0.26, 0.5, { brightness: 0.72, attack: 0.02, release: 0.05 }, 0.12);
  brassNote(1.0, NOTE.D5, 0.27, 0.54, { brightness: 0.75, attack: 0.02, release: 0.05 }, 0.12);
  brassNote(
    1.25,
    NOTE.Fs5,
    0.72,
    0.56,
    { brightness: 0.78, attack: 0.02, release: 0.12, vibratoHz: 5.4, vibratoCents: 14 },
    0.12,
  );
  // 1.25 和声延续：D 大调 + 低鼓
  addTimpani(pool, at(1.25), sr, NOTE.D2, 0.42, 0, 5204);
  chord(1.25, 0.72, [NOTE.D3, NOTE.A3, NOTE.D4], 0.22, { brightness: 0.4 });
  // 1.75–1.95 军鼓过门
  for (let i = 0; i < 4; i++) {
    addSnare(pool, at(1.75 + i * 0.0625), sr, 0.16 + i * 0.055, i % 2 ? 0.08 : -0.08, 5210 + i);
  }

  // ── 第二乐句 2.00–3.00s：I–IV–V（D–G–A）上行 A–B–C# 推进到 D ──
  // 2.00 D 大调（I）
  addTimpani(pool, at(2.0), sr, NOTE.D2, 0.5, 0, 5221);
  chord(2.0, 0.5, [NOTE.D3, NOTE.A3, NOTE.D4, NOTE.Fs4], 0.22, { brightness: 0.42 });
  brassNote(2.0, NOTE.D2, 0.5, 0.34, { brightness: 0.34 });
  brassNote(2.0, NOTE.A4, 0.49, 0.52, { brightness: 0.74, attack: 0.018, release: 0.05 }, 0.12);
  // 2.50 G 大调（IV）
  addTimpani(pool, at(2.5), sr, NOTE.G2, 0.42, 0, 5222);
  chord(2.5, 0.26, [NOTE.G3, NOTE.B3, NOTE.D4], 0.22, { brightness: 0.42 });
  brassNote(2.5, NOTE.G2, 0.26, 0.32, { brightness: 0.36 });
  brassNote(2.5, NOTE.B4, 0.25, 0.54, { brightness: 0.76, attack: 0.018, release: 0.04 }, 0.12);
  // 2.75 A 大调（V）
  addTimpani(pool, at(2.75), sr, NOTE.A2, 0.46, 0, 5223);
  chord(2.75, 0.26, [NOTE.A3, NOTE.Cs4, NOTE.E4], 0.22, { brightness: 0.44 });
  brassNote(2.75, NOTE.A2, 0.26, 0.34, { brightness: 0.38 });
  brassNote(2.75, NOTE.Cs5, 0.25, 0.56, { brightness: 0.78, attack: 0.018, release: 0.04 }, 0.12);
  for (let i = 0; i < 4; i++) {
    addSnare(pool, at(2.75 + i * 0.0625), sr, 0.16 + i * 0.06, i % 2 ? 0.08 : -0.08, 5230 + i);
  }

  // ── 终止全奏 3.00–4.20s：D 大调全员齐鸣 + 合唱铺底 + 战术确认三连音 ──
  addTimpani(pool, at(3.0), sr, NOTE.D2, 0.72, 0, 5301);
  addCrash(pool, at(3.0), sr, 0.42, 0, 5302);
  addSnare(pool, at(3.0), sr, 0.36, 0, 5303);
  // 低铜管与中音和声
  brassNote(3.0, NOTE.D2, 1.18, 0.5, { brightness: 0.34, release: 0.28 });
  brassNote(3.0, NOTE.D3, 1.18, 0.34, { brightness: 0.4, release: 0.28 });
  chord(3.0, 1.18, [NOTE.A3, NOTE.D4, NOTE.Fs4, NOTE.A4], 0.25, { brightness: 0.46, release: 0.28 });
  // 主旋律 D5 长音 + 和声 F#5
  brassNote(
    3.0,
    NOTE.D5,
    1.2,
    0.6,
    { brightness: 0.8, attack: 0.02, release: 0.3, vibratoHz: 5.3, vibratoCents: 16 },
    0.1,
  );
  brassNote(
    3.0,
    NOTE.Fs5,
    1.2,
    0.24,
    { brightness: 0.66, attack: 0.04, release: 0.3, vibratoHz: 5.0, vibratoCents: 10 },
    -0.25,
  );
  // 合唱铺底（低亮度 + 慢起音 + 气噪）
  chord(3.0, 1.35, [NOTE.D3, NOTE.A3, NOTE.D4, NOTE.Fs4], 0.16, {
    brightness: 0.2,
    attack: 0.18,
    release: 0.5,
    vibratoHz: 4.6,
    vibratoCents: 8,
    breath: 0.02,
  });
  // 3.06 / 3.18 / 3.30 战术确认三连音（沿用基地火控锁定确认音 1175 / 1760 / 2349Hz）
  pool.beep(at(3.06), sr, NOTE.D6, NOTE.D6, 0.09, 0.26, -0.2, {
    attack: 0.004,
    release: 0.04,
    decayTau: 0.09,
    harmonic2: 0.2,
  });
  pool.beep(at(3.18), sr, NOTE.A6, NOTE.A6, 0.09, 0.28, 0, {
    attack: 0.004,
    release: 0.04,
    decayTau: 0.1,
    harmonic2: 0.16,
  });
  pool.beep(at(3.3), sr, NOTE.D7, NOTE.D7 + 2.7, 0.14, 0.3, 0.2, {
    attack: 0.004,
    release: 0.06,
    decayTau: 0.16,
    harmonic2: 0.12,
  });
  pool.clank(
    at(3.06),
    sr,
    [
      { f: 2450, tau: 0.012, w: 0.6 },
      { f: 3800, tau: 0.007, w: 0.4 },
    ],
    0.07,
    -0.2,
    5310,
    0.0015,
  );
  pool.clank(
    at(3.3),
    sr,
    [
      { f: 1880, tau: 0.014, w: 0.6 },
      { f: 3050, tau: 0.009, w: 0.4 },
    ],
    0.1,
    0.2,
    5311,
    0.0015,
  );
  // 3.25–4.0 军鼓行进点缀
  for (let i = 0; i < 4; i++) {
    addSnare(pool, at(3.25 + i * 0.25), sr, 0.13, i % 2 ? 0.1 : -0.1, 5320 + i);
  }

  // ── 收束重音 4.20–5.20s：终止主和弦短促落槌 + 尾音 ──
  const end = 4.2;
  addTimpani(pool, at(end), sr, NOTE.D2, 0.56, 0, 5401);
  addCrash(pool, at(end), sr, 0.22, 0, 5402);
  brassNote(end, NOTE.D2, 0.3, 0.44, { brightness: 0.36, release: 0.16 });
  brassNote(end, NOTE.D3, 0.3, 0.3, { brightness: 0.42, release: 0.16 });
  chord(end, 0.3, [NOTE.D4, NOTE.Fs4, NOTE.A4], 0.25, { brightness: 0.58, release: 0.16 });
  brassNote(end, NOTE.D5, 0.32, 0.5, { brightness: 0.78, attack: 0.015, release: 0.2 });
  pool.tone(at(end), sr, NOTE.D2, NOTE.D2 * 0.5, 0.25, 0.55, 0.3, 0);
  pool.beep(at(4.24), sr, NOTE.D7, NOTE.D7 - 4, 0.5, 0.12, 0.05, {
    attack: 0.005,
    release: 0.4,
    decayTau: 0.32,
    harmonic2: 0.1,
  });

  const dry = renderPool(pool, duration, sr, 26);
  const wet = applyHall(dry, { wet: 0.22, feedback: 0.8, dampHz: 4800, preDelaySec: 0.02, highpassHz: 220 });
  return normalizeOutcomeAudio(wet, 0.9, 0.001, 0.45);
}

/* ───────────────────────── 3. 平局 · 中性终局号角（4.8s，A 小调 96 BPM） ───────────────────────── */

export interface DrawRenderOptions {
  sampleRate?: number;
}

/**
 * 平局 · 中性终局号角（A 小调，96 BPM，4.8s）：
 * - 0.00–0.60s 低调引子：军鼓轻滚 + 低鼓推进 + 低铜管渐强；
 * - 0.60–1.80s A–C–E–A 沉稳号角动机；
 * - 2.00–3.00s F–G–A 上行推进；
 * - 3.00–3.90s 开放式 A 小调长音（A–E–A–C，不解决到 D 大调，表达未分胜负）；
 * - 3.90–4.80s 轻定音鼓落点 + A 低音余振渐隐。
 */
export function renderDrawClip(options: DrawRenderOptions = {}): RenderedOutcomeAudio {
  const sr = options.sampleRate ?? OUTCOME_AUDIO_SAMPLE_RATE;
  const duration = OUTCOME_DRAW_DURATION;
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);

  /** 铜管齐奏：左右微失谐双声部（±5 音分）铺开宽度 */
  const brassNote = (t: number, freq: number, dur: number, amp: number, opts: BrassOptions = {}, pan = 0): void => {
    pool.brass(at(t), sr, freq, dur, amp * 0.6, pan - 0.22, { ...opts, detuneCents: -5 });
    pool.brass(at(t), sr, freq, dur, amp * 0.6, pan + 0.22, { ...opts, detuneCents: 5 });
  };
  const chord = (
    t: number,
    dur: number,
    freqs: readonly number[],
    amp: number,
    opts: BrassOptions = {},
  ): void => {
    for (const f of freqs) brassNote(t, f, dur, amp, opts);
  };

  // ── 低调引子 0.00–0.60s ──
  for (let i = 0; i < 6; i += 1) {
    const k = i / 5;
    addSnare(pool, at(i * 0.075), sr, 0.09 + 0.16 * k, i % 2 === 0 ? -0.07 : 0.07, 7100 + i);
  }
  addTimpani(pool, at(0), sr, NOTE.A2, 0.2, 0, 7110);
  addTimpani(pool, at(0.3), sr, NOTE.A2, 0.24, 0, 7111);
  brassNote(0, NOTE.A2, 0.6, 0.3, { attack: 0.32, release: 0.1, brightness: 0.22 });
  brassNote(0, NOTE.E3, 0.6, 0.2, { attack: 0.34, release: 0.1, brightness: 0.2 });
  pool.noise(at(0), sr, 0.62, 4800, 0.8, 0.55, 0.16, 'swell', 0, 7120);

  // ── A–C–E–A 沉稳动机 0.60–1.80s ──
  addTimpani(pool, at(0.6), sr, NOTE.A2, 0.45, 0, 7130);
  chord(0.6, 0.5, [NOTE.A3, NOTE.C4, NOTE.E4], 0.2, { brightness: 0.36 });
  brassNote(0.6, NOTE.A3, 0.28, 0.4, { brightness: 0.58, attack: 0.02, release: 0.05 }, 0.1);
  brassNote(0.88, NOTE.C4, 0.26, 0.44, { brightness: 0.6, attack: 0.02, release: 0.05 }, 0.1);
  brassNote(1.14, NOTE.E4, 0.28, 0.48, { brightness: 0.62, attack: 0.02, release: 0.05 }, 0.1);
  brassNote(
    1.42,
    NOTE.A4,
    0.62,
    0.5,
    { brightness: 0.66, attack: 0.02, release: 0.12, vibratoHz: 4.8, vibratoCents: 10 },
    0.1,
  );
  addTimpani(pool, at(1.42), sr, NOTE.A2, 0.36, 0, 7131);
  chord(1.42, 0.62, [NOTE.A3, NOTE.C4, NOTE.E4], 0.2, { brightness: 0.38 });

  // ── F–G–A 上行推进 2.00–3.00s ──
  addTimpani(pool, at(2.0), sr, NOTE.F2, 0.38, 0, 7140);
  chord(2.0, 0.26, [NOTE.F3, NOTE.A3, NOTE.C4], 0.2, { brightness: 0.38 });
  brassNote(2.0, NOTE.F3, 0.26, 0.34, { brightness: 0.5 });
  brassNote(2.0, NOTE.F4, 0.46, 0.46, { brightness: 0.62, attack: 0.02, release: 0.05 }, 0.1);
  addTimpani(pool, at(2.5), sr, NOTE.G2, 0.4, 0, 7141);
  chord(2.5, 0.26, [NOTE.G3, NOTE.B3, NOTE.D4], 0.2, { brightness: 0.4 });
  brassNote(2.5, NOTE.G3, 0.26, 0.32, { brightness: 0.52 });
  brassNote(2.5, NOTE.G4, 0.46, 0.48, { brightness: 0.64, attack: 0.02, release: 0.05 }, 0.1);

  // ── 开放式 A 小调长音 3.00–3.90s（不解决） ──
  addTimpani(pool, at(3.0), sr, NOTE.A2, 0.5, 0, 7142);
  addCrash(pool, at(3.0), sr, 0.2, 0, 7143);
  chord(3.0, 0.9, [NOTE.A3, NOTE.C4, NOTE.E4], 0.22, { brightness: 0.44, release: 0.3 });
  brassNote(
    3.0,
    NOTE.A4,
    0.95,
    0.52,
    { brightness: 0.66, attack: 0.03, release: 0.32, vibratoHz: 4.6, vibratoCents: 12 },
    0.1,
  );

  // ── 收束 3.90–4.80s ──
  addTimpani(pool, at(3.9), sr, NOTE.A2, 0.4, 0, 7150);
  addCrash(pool, at(3.9), sr, 0.12, 0, 7151);
  brassNote(3.9, NOTE.A3, 0.3, 0.3, { brightness: 0.4, release: 0.2 });
  chord(3.9, 0.32, [NOTE.E4, NOTE.A4], 0.2, { brightness: 0.4, release: 0.22 });
  pool.tone(at(3.9), sr, NOTE.A2, NOTE.A2 * 0.5, 0.26, 0.7, 0.24, 0);

  const dry = renderPool(pool, duration, sr, 26);
  const wet = applyHall(dry, { wet: 0.24, feedback: 0.8, dampHz: 4200, preDelaySec: 0.02, highpassHz: 200 });
  return normalizeOutcomeAudio(wet, 0.9, 0.001, 0.5);
}

/* ───────────────────────── 4. 终局演示（6.45s：爆炸 → 1.25s → 胜利） ───────────────────────── */

export interface OutcomeDemoRenderOptions {
  sampleRate?: number;
}

/**
 * 终局演示：还原游戏内实际终局混音（数值取自 OUTCOME_GAME_MIX）。
 * 0.00s 既有 base-destroyed 终局音 + 新基地摧毁爆炸同时触发；
 * 1.25s（OUTCOME_VICTORY_DELAY_SEC）玩家胜利号角进入，6.45s 结束。
 */
export function renderOutcomeDemoClip(options: OutcomeDemoRenderOptions = {}): RenderedOutcomeAudio {
  const sr = options.sampleRate ?? OUTCOME_AUDIO_SAMPLE_RATE;
  const duration = OUTCOME_DEMO_DURATION;
  const n = Math.round(duration * sr);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const add = (clip: RenderedOutcomeAudio, atSec: number, gain: number): void => {
    const off = Math.round(atSec * sr);
    for (let i = 0; i < clip.left.length; i++) {
      const j = off + i;
      if (j < 0 || j >= n) continue;
      left[j] += clip.left[i] * gain;
      right[j] += clip.right[i] * gain;
    }
  };
  const master = OUTCOME_GAME_MIX.masterVolume;
  add(renderBaseDestroyedClip({ sampleRate: sr }), 0, master * OUTCOME_GAME_MIX.baseDestroyedGain);
  add(renderBaseExplosionClip({ sampleRate: sr }), 0, master * OUTCOME_GAME_MIX.explosionGain);
  add(renderVictoryClip({ sampleRate: sr }), OUTCOME_VICTORY_DELAY_SEC, master * OUTCOME_GAME_MIX.victoryGain);
  // 母线软限幅：多层叠加时避免数字削波
  for (let i = 0; i < n; i++) {
    left[i] = Math.tanh(left[i] * 1.05) * 0.96;
    right[i] = Math.tanh(right[i] * 1.05) * 0.96;
  }
  return normalizeOutcomeAudio({ left, right, sampleRate: sr, duration }, 0.92, 0.001, 0.4);
}

/* ───────────────────────── 统一渲染入口 ───────────────────────── */

export interface OutcomeClipRenderOptions extends BaseExplosionRenderOptions, VictoryRenderOptions {}

/** 按素材类型渲染终局音效（实时播放、烘焙与测试共用同一入口） */
export function renderOutcomeClip(
  kind: OutcomeClipKind,
  options: OutcomeClipRenderOptions = {},
): RenderedOutcomeAudio {
  switch (kind) {
    case 'base-explosion':
      return renderBaseExplosionClip(options);
    case 'victory':
      return renderVictoryClip(options);
    case 'draw':
      return renderDrawClip(options);
    case 'demo':
      return renderOutcomeDemoClip(options);
  }
  throw new Error(`未知的终局音效类型: ${String(kind)}`);
}

/* ───────────────────────── 质检分析与 WAV 编码 ───────────────────────── */

export interface OutcomeAudioStats {
  peak: number;
  rms: number;
  seamJumpRatio: number;
  stereoCorrelation: number;
  /** 250Hz 以下低频能量占比（用于校验爆炸的厚重感） */
  lowRatio: number;
  /** 全曲平均频谱质心（Hz） */
  spectralCentroidHz: number;
}

export function lowFrequencyRatio(
  audio: Pick<RenderedOutcomeAudio, 'left' | 'right'> & { sampleRate?: number },
  cutoffHz = 250,
): number {
  const { left, right } = audio;
  const sampleRate = audio.sampleRate ?? OUTCOME_AUDIO_SAMPLE_RATE;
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
export function spectralCentroidHz(
  audio: Pick<RenderedOutcomeAudio, 'left' | 'right'> & { sampleRate?: number },
): number {
  const { left, right } = audio;
  const sr = audio.sampleRate ?? OUTCOME_AUDIO_SAMPLE_RATE;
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

export function analyzeOutcomeAudio(
  audio: Pick<RenderedOutcomeAudio, 'left' | 'right'> & { sampleRate?: number },
): OutcomeAudioStats {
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
    spectralCentroidHz: Number(spectralCentroidHz(audio).toFixed(1)),
  };
}

/** 编码 16-bit PCM 立体声 WAV */
export function encodeOutcomeWav16(audio: Pick<RenderedOutcomeAudio, 'left' | 'right' | 'sampleRate'>): Uint8Array {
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

/** 供 manifest / 界面引用的终局音效标定摘要 */
export const OUTCOME_AUDIO_BRIEF = Object.freeze({
  victory: {
    duration: OUTCOME_VICTORY_DURATION,
    key: 'D 大调',
    bpm: 120,
    motif: 'D–A–D–F# → A–B–C# → D',
    confirmTonesHz: [1174.66, 1760, 2349.32],
  },
  draw: {
    duration: OUTCOME_DRAW_DURATION,
    key: 'A 小调',
    bpm: 96,
    motif: 'A–C–E–A → F–G–A → 开放式 A 小调（不解决）',
    delaySec: OUTCOME_DRAW_DELAY_SEC,
  },
  baseExplosion: {
    duration: OUTCOME_EXPLOSION_DURATION,
    primarySubSweepHz: [72, 20],
    chainSecondaryTimes: [0.22, 0.48, 0.82, 1.18, 1.62],
    reactorPowerDownHz: [720, 32],
  },
  demo: {
    duration: OUTCOME_DEMO_DURATION,
    victoryDelaySec: OUTCOME_VICTORY_DELAY_SEC,
  },
  gameMix: OUTCOME_GAME_MIX,
});
