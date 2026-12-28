/**
 * 加载界面战斗音效（纯 TypeScript 离线合成 + Web Audio 播放器）
 *
 * 音色定位：
 * - 与「精密沙盘」美术一致：低中频为主、机械冲击感、无明亮欢快的高音铃声；
 * - 覆盖加载界面实时战斗的完整声音链：
 *   玩家炮击 → 敌方装甲命中 → 敌方还击 → 跳弹 → 坦克殉爆 → 加载完成确认。
 *
 * 玩法：
 * - renderLoadingSfx(id) 是纯函数，可在 Node 烘焙脚本与浏览器运行时共用；
 * - LoadingAudio 只在用户手势后创建 AudioContext（遵守浏览器自动播放策略），
 *   未解锁时全部静默，不影响加载流程；
 * - 本模块不依赖任何游戏音频模块，加载界面保持轻量。
 */

export const LOADING_SFX_SAMPLE_RATE = 44100;

export type LoadingSfxId =
  | 'cannon-light'
  | 'cannon-heavy'
  | 'armor-hit'
  | 'ricochet'
  | 'explosion'
  | 'victory'
  | 'stage-tick';

export interface LoadingSfxMeta {
  id: LoadingSfxId;
  name: string;
  usage: string;
  duration: number;
  targetPeak: number;
}

const SFX_DEFS: Readonly<
  Record<LoadingSfxId, { name: string; usage: string; duration: number; targetPeak: number }>
> = {
  'cannon-light': {
    name: '玩家主炮',
    usage: '玩家坦克开火（清脆炮击 + 炮口冲击）',
    duration: 0.26,
    targetPeak: 0.82,
  },
  'cannon-heavy': {
    name: '敌方重炮',
    usage: '敌方重型坦克开火（低沉重炮）',
    duration: 0.38,
    targetPeak: 0.88,
  },
  'armor-hit': {
    name: '装甲命中',
    usage: '玩家炮弹击穿敌方装甲（金属爆裂 + 火花）',
    duration: 0.2,
    targetPeak: 0.78,
  },
  ricochet: {
    name: '跳弹',
    usage: '敌方炮弹被玩家装甲弹开（高频金属跳弹）',
    duration: 0.18,
    targetPeak: 0.62,
  },
  explosion: {
    name: '坦克殉爆',
    usage: '加载完成 · 敌方坦克被击毁爆炸',
    duration: 1.25,
    targetPeak: 0.9,
  },
  victory: {
    name: '加载完成确认',
    usage: '击毁后战术终端确认音（D 小调 + 低频落定）',
    duration: 1.05,
    targetPeak: 0.8,
  },
  'stage-tick': {
    name: '阶段推进',
    usage: '加载阶段切换时的终端轻响',
    duration: 0.06,
    targetPeak: 0.38,
  },
};

export const LOADING_SFX_META: readonly LoadingSfxMeta[] = (
  Object.keys(SFX_DEFS) as LoadingSfxId[]
).map((id) => ({ id, ...SFX_DEFS[id] }));

export interface RenderedLoadingSfx {
  id: LoadingSfxId;
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
}

type Wave = 'sin' | 'tri' | 'saw' | 'pulse';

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

function waveAt(wave: Wave, phase: number): number {
  if (wave === 'tri') return 1 - 4 * Math.abs(phase - 0.5);
  if (wave === 'saw') return 2 * phase - 1;
  if (wave === 'pulse') return phase < 0.32 ? 1 : -1;
  return Math.sin(2 * Math.PI * phase);
}

/** 在输出缓冲上叠加一个单音（可选一阶低通） */
function addTone(
  out: Float32Array,
  sr: number,
  start: number,
  dur: number,
  freq: (t: number) => number,
  amp: (t: number) => number,
  wave: Wave = 'sin',
  lowpassHz = 0,
): void {
  const i0 = Math.floor(start * sr);
  const count = Math.floor(dur * sr);
  let phase = 0;
  let lp = 0;
  const a = lowpassHz > 0 ? 1 - Math.exp((-2 * Math.PI * lowpassHz) / sr) : 1;
  for (let s = 0; s < count; s += 1) {
    const idx = i0 + s;
    if (idx >= out.length) break;
    const tt = s / sr;
    phase += freq(tt) / sr;
    if (phase >= 1) phase -= Math.floor(phase);
    let v = waveAt(wave, phase);
    if (lowpassHz > 0) {
      lp += a * (v - lp);
      v = lp;
    }
    out[idx] += v * amp(tt);
  }
}

/** 在输出缓冲上叠加一段确定性噪声（低通 / 高通 / 带通，截止频率可随时间变化） */
function addNoise(
  out: Float32Array,
  sr: number,
  start: number,
  dur: number,
  amp: (t: number) => number,
  seed: number,
  mode: 'lp' | 'hp' | 'bp',
  cutoff: (t: number) => number,
): void {
  const i0 = Math.floor(start * sr);
  const count = Math.floor(dur * sr);
  const rnd = mulberry32(seed);
  let lp = 0;
  let lp2 = 0;
  let a = 1 - Math.exp((-2 * Math.PI * Math.max(40, cutoff(0))) / sr);
  for (let s = 0; s < count; s += 1) {
    const idx = i0 + s;
    if (idx >= out.length) break;
    const tt = s / sr;
    if ((s & 31) === 0) a = 1 - Math.exp((-2 * Math.PI * Math.max(40, cutoff(tt))) / sr);
    const n = rnd() * 2 - 1;
    let v: number;
    if (mode === 'lp') {
      lp += a * (n - lp);
      v = lp;
    } else if (mode === 'hp') {
      lp += a * (n - lp);
      v = n - lp;
    } else {
      lp += a * (n - lp);
      lp2 += a * 0.5 * (lp - lp2);
      v = lp - lp2;
    }
    out[idx] += v * amp(tt);
  }
}

/** 快起音指数衰减包络 */
function decayEnv(t: number, attack: number, decay: number): number {
  return (1 - Math.exp(-t / attack)) * Math.exp(-t / decay);
}

/**
 * 将单声道波形定格为立体声。
 * pan：-0.25（偏左）～ +0.25（偏右），0 = 居中。
 */
function finalizeLoadingSfx(
  id: LoadingSfxId,
  mono: Float32Array,
  sampleRate: number,
  targetPeak: number,
  pan: number,
): RenderedLoadingSfx {
  let peak = 0;
  for (let i = 0; i < mono.length; i += 1) peak = Math.max(peak, Math.abs(mono[i]));
  const scale = peak > 1e-6 ? targetPeak / peak : 1;
  const leftGain = 1 - Math.max(0, pan);
  const rightGain = 1 + Math.min(0, pan);
  const left = new Float32Array(mono.length);
  const right = new Float32Array(mono.length);
  for (let i = 0; i < mono.length; i += 1) {
    left[i] = mono[i] * scale * leftGain;
    right[i] = mono[i] * scale * rightGain;
  }
  return {
    id,
    left,
    right,
    sampleRate,
    duration: mono.length / sampleRate,
  };
}

/** 生成单个加载界面音效（纯函数，可在 Node / 浏览器中调用） */
export function renderLoadingSfx(
  id: LoadingSfxId,
  sampleRate: number = LOADING_SFX_SAMPLE_RATE,
): RenderedLoadingSfx {
  const def = SFX_DEFS[id];
  const length = Math.ceil(def.duration * sampleRate);
  const out = new Float32Array(length);

  switch (id) {
    case 'cannon-light': {
      // 炮口低频冲击
      addTone(out, sampleRate, 0, 0.22, (t) => 62 + 38 * Math.exp(-t / 0.035), (t) => 0.95 * decayEnv(t, 0.0015, 0.055), 'sin');
      // 金属炮膛爆裂
      addNoise(out, sampleRate, 0, 0.08, (t) => 0.72 * Math.exp(-t / 0.018), 201, 'bp', (t) => 2500 - 1800 * Math.min(1, t / 0.07));
      // 炮闩与车体共鸣
      addTone(out, sampleRate, 0.006, 0.1, () => 142, (t) => 0.38 * decayEnv(t, 0.002, 0.032), 'tri', 1200);
      addNoise(out, sampleRate, 0, 0.17, (t) => 0.2 * decayEnv(t, 0.008, 0.06), 203, 'lp', () => 560);
      break;
    }
    case 'cannon-heavy': {
      // 更低沉的重炮冲击
      addTone(out, sampleRate, 0, 0.32, (t) => 46 + 30 * Math.exp(-t / 0.06), (t) => 1.0 * decayEnv(t, 0.002, 0.1), 'sin');
      addTone(out, sampleRate, 0, 0.3, () => 28, (t) => 0.55 * decayEnv(t, 0.006, 0.14), 'sin');
      // 炮口爆裂 + 车体金属回响
      addNoise(out, sampleRate, 0, 0.11, (t) => 0.62 * Math.exp(-t / 0.028), 211, 'bp', (t) => 1500 - 900 * Math.min(1, t / 0.09));
      addTone(out, sampleRate, 0.01, 0.2, () => 92, (t) => 0.28 * decayEnv(t, 0.004, 0.07), 'saw', 620);
      addNoise(out, sampleRate, 0.02, 0.22, (t) => 0.18 * decayEnv(t, 0.008, 0.09), 213, 'lp', () => 420);
      break;
    }
    case 'armor-hit': {
      // 穿甲弹撞击装甲：低频闷响 + 高頻金属撕裂 + 火花
      addTone(out, sampleRate, 0, 0.18, (t) => 118 - 48 * Math.min(1, t / 0.12), (t) => 0.7 * decayEnv(t, 0.0015, 0.045), 'sin');
      addTone(out, sampleRate, 0, 0.14, (t) => 2450 - 900 * Math.min(1, t / 0.1), (t) => 0.52 * decayEnv(t, 0.0008, 0.022), 'sin');
      addNoise(out, sampleRate, 0, 0.05, (t) => 0.45 * Math.exp(-t / 0.012), 221, 'hp', () => 3200);
      addNoise(out, sampleRate, 0.015, 0.14, (t) => 0.2 * decayEnv(t, 0.006, 0.05), 223, 'bp', (t) => 900 + 600 * Math.min(1, t / 0.12));
      break;
    }
    case 'ricochet': {
      // 跳弹：高频金属刮擦 + 短促下滑
      addTone(out, sampleRate, 0, 0.16, (t) => 3100 - 1400 * Math.min(1, t / 0.14), (t) => 0.5 * decayEnv(t, 0.001, 0.035), 'sin');
      addTone(out, sampleRate, 0.01, 0.12, (t) => 1800 - 500 * Math.min(1, t / 0.1), (t) => 0.28 * decayEnv(t, 0.002, 0.04), 'tri', 2600);
      addNoise(out, sampleRate, 0, 0.045, (t) => 0.32 * Math.exp(-t / 0.012), 231, 'hp', () => 2600);
      break;
    }
    case 'explosion': {
      // 低频殉爆主体
      addTone(out, sampleRate, 0, 0.9, (t) => 58 - 34 * Math.min(1, t / 0.6), (t) => 1.0 * decayEnv(t, 0.003, 0.3), 'sin');
      addTone(out, sampleRate, 0.01, 0.7, () => 31, (t) => 0.6 * decayEnv(t, 0.008, 0.28), 'sin');
      // 爆裂噪声：从宽到窄、从亮到暗
      addNoise(out, sampleRate, 0, 1.1, (t) => 0.82 * decayEnv(t, 0.003, 0.42), 241, 'lp', (t) => 1700 - 1450 * Math.min(1, t / 1.05));
      addNoise(out, sampleRate, 0.04, 0.4, (t) => 0.38 * decayEnv(t, 0.006, 0.14), 243, 'bp', (t) => 950 - 500 * Math.min(1, t / 0.35));
      // 碎片落点（确定性时间点）
      for (const [t0, amp, seed] of [
        [0.3, 0.16, 251],
        [0.52, 0.13, 257],
        [0.76, 0.1, 263],
        [0.98, 0.07, 269],
      ] as const) {
        addNoise(out, sampleRate, t0, 0.06, (t) => amp * Math.exp(-t / 0.02), seed, 'hp', () => 1900);
        addTone(out, sampleRate, t0, 0.08, (t) => 150 - 80 * Math.min(1, t / 0.06), (t) => amp * 0.8 * decayEnv(t, 0.002, 0.025), 'tri', 900);
      }
      break;
    }
    case 'victory': {
      // 机械落定 + D 小调确认和弦（低沉、克制）
      addTone(out, sampleRate, 0, 0.22, (t) => 52 + 24 * Math.exp(-t / 0.04), (t) => 0.7 * decayEnv(t, 0.002, 0.09), 'sin');
      addNoise(out, sampleRate, 0, 0.1, (t) => 0.3 * Math.exp(-t / 0.025), 271, 'bp', () => 1200);
      addTone(out, sampleRate, 0.04, 0.95, () => 146.83, (t) => 0.36 * decayEnv(t, 0.015, 0.5), 'saw', 680);
      addTone(out, sampleRate, 0.04, 0.9, () => 220, (t) => 0.27 * decayEnv(t, 0.018, 0.46), 'saw', 700);
      addTone(out, sampleRate, 0.06, 0.84, () => 293.66, (t) => 0.2 * decayEnv(t, 0.02, 0.4), 'saw', 720);
      addTone(out, sampleRate, 0.12, 0.6, () => 440, (t) => 0.12 * decayEnv(t, 0.004, 0.2), 'sin');
      addNoise(out, sampleRate, 0.02, 0.3, (t) => 0.12 * decayEnv(t, 0.02, 0.12), 277, 'lp', (t) => 500 + 500 * Math.min(1, t / 0.3));
      break;
    }
    case 'stage-tick': {
      addTone(out, sampleRate, 0, 0.045, () => 1180, (t) => 0.7 * decayEnv(t, 0.0008, 0.01), 'sin');
      addNoise(out, sampleRate, 0, 0.022, (t) => 0.25 * Math.exp(-t / 0.006), 281, 'hp', () => 2600);
      break;
    }
  }

  const pan: Record<LoadingSfxId, number> = {
    'cannon-light': -0.12,
    'cannon-heavy': 0.12,
    'armor-hit': -0.04,
    ricochet: 0.08,
    explosion: 0,
    victory: 0,
    'stage-tick': 0,
  };
  return finalizeLoadingSfx(id, out, sampleRate, def.targetPeak, pan[id]);
}

/**
 * 加载界面音效播放器（Web Audio）。
 * - 首次用户手势（点击 / 按键）后才创建 / 恢复 AudioContext；
 * - 未解锁时 play() 静默忽略，绝不影响加载流程；
 * - 每种音效按需合成并缓存为 AudioBuffer，避免网络请求。
 */
export class LoadingAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private readonly buffers = new Map<LoadingSfxId, AudioBuffer>();
  private readonly lastPlayed = new Map<LoadingSfxId, number>();
  private readonly sources = new Set<AudioBufferSourceNode>();
  private readonly unlockHandler = (): void => {
    void this.unlock();
  };
  private enabled = true;

  constructor() {
    if (typeof window === 'undefined') return;
    const options: AddEventListenerOptions = { once: true, capture: true };
    window.addEventListener('pointerdown', this.unlockHandler, options);
    window.addEventListener('keydown', this.unlockHandler, options);
    window.addEventListener('touchstart', this.unlockHandler, options);
    // 页面加载时先尝试一次（部分浏览器允许同源导航后继续音频）；失败则等待首次手势
    void this.unlock();
  }

  /** 用户手势中解锁：创建 / 恢复 AudioContext 并预合成全部音效 */
  async unlock(): Promise<void> {
    if (!this.enabled) return;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      try {
        this.ctx = new Ctor({ latencyHint: 'interactive' });
      } catch {
        return;
      }
      const master = this.ctx.createGain();
      master.gain.value = 0.42;
      master.connect(this.ctx.destination);
      this.master = master;
    }
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        return;
      }
    }
    if (this.ctx.state !== 'running') return;
    this.ensureBuffers();
  }

  /** 播放一个加载界面音效；未解锁 / 不支持 Web Audio 时静默 */
  play(id: LoadingSfxId, gain = 1): void {
    if (!this.enabled) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master) return;
    const now = performance.now();
    const last = this.lastPlayed.get(id) ?? -Infinity;
    if (now - last < 45) return;
    this.lastPlayed.set(id, now);
    const buffer = this.getBuffer(id, ctx);
    if (!buffer) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gainNode = ctx.createGain();
    gainNode.gain.value = Math.max(0, Math.min(1, gain));
    source.connect(gainNode).connect(this.master);
    this.sources.add(source);
    source.onended = () => this.sources.delete(source);
    source.start();
  }

  /** 加载界面结束 / 失败时立即停掉残留音效，避免与新场景音乐、战斗音效叠成杂音 */
  stopAll(): void {
    for (const source of this.sources) {
      try {
        source.stop();
      } catch {
        /* 已经结束的 source 忽略 */
      }
    }
    this.sources.clear();
  }

  /** 页面卸载 / 加载界面销毁时释放 */
  dispose(): void {
    this.enabled = false;
    this.stopAll();
    window.removeEventListener('pointerdown', this.unlockHandler, true);
    window.removeEventListener('keydown', this.unlockHandler, true);
    window.removeEventListener('touchstart', this.unlockHandler, true);
    // 共享 AudioContext 由页面生命周期回收：这里只解除本模块引用，不能 close。
    this.ctx = null;
    this.master = null;
    this.buffers.clear();
  }

  private ensureBuffers(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    for (const meta of LOADING_SFX_META) {
      this.getBuffer(meta.id, ctx);
    }
  }

  private getBuffer(id: LoadingSfxId, ctx: AudioContext): AudioBuffer | null {
    const cached = this.buffers.get(id);
    if (cached) return cached;
    try {
      const rendered = renderLoadingSfx(id, ctx.sampleRate);
      const buffer = ctx.createBuffer(2, rendered.left.length, ctx.sampleRate);
      buffer.getChannelData(0).set(rendered.left);
      buffer.getChannelData(1).set(rendered.right);
      this.buffers.set(id, buffer);
      return buffer;
    } catch {
      return null;
    }
  }
}