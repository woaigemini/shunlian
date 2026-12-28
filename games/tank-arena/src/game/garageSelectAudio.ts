/**
 * 车库选择栏音效（纯 TypeScript 合成，无外部音频资源）
 *
 * 音色定位：装甲调度终端的短促机械反馈。
 * - open：打开选择栏的低频雷达落定；
 * - hover：掠过车库卡片的极轻触点；
 * - select：切换车库的清脆确认；
 * - confirm：锁定本场车库的装填 / 锁扣声（低频冲击 + 上升扫频）；
 * - lock：锁定完成后的金属锁定声。
 *
 * 播放遵循浏览器自动播放策略：首次 pointerdown / keydown 后解锁 AudioContext；
 * 未解锁时静默。渲染函数本身可在 Node 中测试，不依赖 DOM。
 */

export const GARAGE_SELECT_SFX_SAMPLE_RATE = 44100;

export type GarageSelectSfxId = 'open' | 'hover' | 'select' | 'confirm' | 'lock';

export interface GarageSelectSfxMeta {
  id: GarageSelectSfxId;
  name: string;
  usage: string;
  duration: number;
}

export const GARAGE_SELECT_SFX_META: readonly GarageSelectSfxMeta[] = [
  { id: 'open', name: '打开车库选择', usage: '选择栏出现', duration: 0.38 },
  { id: 'hover', name: '悬停触点', usage: '鼠标掠过车库卡片', duration: 0.045 },
  { id: 'select', name: '选中车库', usage: '点击车库卡片', duration: 0.12 },
  { id: 'confirm', name: '确认锁定', usage: '点击「驾驶车库出击」', duration: 0.8 },
  { id: 'lock', name: '车库锁定完成', usage: '锁定过场结束', duration: 0.24 },
];

type Wave = 'sin' | 'tri' | 'saw' | 'square';

interface RenderedGarageSelectSfx {
  id: GarageSelectSfxId;
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function waveAt(wave: Wave, phase: number): number {
  if (wave === 'tri') return 1 - 4 * Math.abs(phase - 0.5);
  if (wave === 'saw') return 2 * phase - 1;
  if (wave === 'square') return phase < 0.5 ? 1 : -1;
  return Math.sin(2 * Math.PI * phase);
}

function addTone(
  out: Float32Array,
  sampleRate: number,
  start: number,
  duration: number,
  frequency: (t: number) => number,
  amplitude: (t: number) => number,
  wave: Wave = 'sin',
  lowpassHz = 0,
): void {
  const i0 = Math.floor(Math.max(0, start) * sampleRate);
  const count = Math.floor(Math.max(0, duration) * sampleRate);
  let phase = 0;
  let low = 0;
  const alpha = lowpassHz > 0 ? 1 - Math.exp((-2 * Math.PI * lowpassHz) / sampleRate) : 1;
  for (let s = 0; s < count; s += 1) {
    const index = i0 + s;
    if (index >= out.length) break;
    const t = s / sampleRate;
    phase += frequency(t) / sampleRate;
    phase -= Math.floor(phase);
    let value = waveAt(wave, phase);
    if (lowpassHz > 0) {
      low += alpha * (value - low);
      value = low;
    }
    out[index] += value * amplitude(t);
  }
}

function addNoise(
  out: Float32Array,
  sampleRate: number,
  start: number,
  duration: number,
  amplitude: (t: number) => number,
  seed: number,
  mode: 'lp' | 'bp' | 'hp',
  cutoff: (t: number) => number,
): void {
  const random = mulberry32(seed);
  const i0 = Math.floor(Math.max(0, start) * sampleRate);
  const count = Math.floor(Math.max(0, duration) * sampleRate);
  let low = 0;
  let high = 0;
  const alphaCache = new Map<number, number>();
  for (let s = 0; s < count; s += 1) {
    const index = i0 + s;
    if (index >= out.length) break;
    const t = s / sampleRate;
    const hz = Math.max(20, cutoff(t));
    const key = Math.round(hz);
    let alpha = alphaCache.get(key);
    if (alpha === undefined) {
      alpha = 1 - Math.exp((-2 * Math.PI * hz) / sampleRate);
      alphaCache.set(key, alpha);
    }
    const white = random() * 2 - 1;
    if (mode === 'lp') {
      low += alpha * (white - low);
      out[index] += low * amplitude(t);
    } else if (mode === 'hp') {
      high += alpha * (white - high);
      out[index] += (white - high) * amplitude(t);
    } else {
      low += alpha * (white - low);
      out[index] += (white - low) * amplitude(t);
    }
  }
}

function decayEnv(t: number, attack: number, decay: number): number {
  const a = Math.max(0.0001, attack);
  const d = Math.max(0.0001, decay);
  if (t < a) return t / a;
  return Math.exp(-(t - a) / d);
}

function renderGarageSelectSfx(
  id: GarageSelectSfxId,
  sampleRate: number = GARAGE_SELECT_SFX_SAMPLE_RATE,
): RenderedGarageSelectSfx {
  const meta = GARAGE_SELECT_SFX_META.find((item) => item.id === id) ?? GARAGE_SELECT_SFX_META[0]!;
  const length = Math.max(1, Math.ceil(meta.duration * sampleRate));
  const out = new Float32Array(length);

  switch (id) {
    case 'open':
      addTone(out, sampleRate, 0, 0.34, (t) => 240 - 55 * Math.min(1, t / 0.26), (t) => 0.22 * decayEnv(t, 0.006, 0.13), 'sin', 1000);
      addTone(out, sampleRate, 0.02, 0.28, (t) => 360 + 120 * Math.min(1, t / 0.2), (t) => 0.1 * decayEnv(t, 0.01, 0.1), 'tri', 2200);
      addNoise(out, sampleRate, 0, 0.06, (t) => 0.1 * decayEnv(t, 0.002, 0.015), 11, 'bp', () => 2400);
      break;
    case 'hover':
      addTone(out, sampleRate, 0, 0.04, () => 1080, (t) => 0.055 * decayEnv(t, 0.001, 0.012), 'tri');
      break;
    case 'select':
      addTone(out, sampleRate, 0, 0.11, (t) => 520 + 250 * Math.min(1, t / 0.07), (t) => 0.14 * decayEnv(t, 0.002, 0.04), 'tri', 3200);
      addTone(out, sampleRate, 0.015, 0.07, () => 1040, (t) => 0.05 * decayEnv(t, 0.001, 0.025), 'sin', 4000);
      break;
    case 'confirm': {
      addTone(out, sampleRate, 0, 0.26, (t) => 92 - 34 * Math.min(1, t / 0.2), (t) => 0.32 * decayEnv(t, 0.004, 0.11), 'sin', 900);
      addTone(out, sampleRate, 0.01, 0.42, (t) => 142 - 30 * Math.min(1, t / 0.32), (t) => 0.14 * decayEnv(t, 0.008, 0.18), 'tri', 700);
      addTone(out, sampleRate, 0.04, 0.5, (t) => 320 + 760 * Math.min(1, t / 0.38), (t) => 0.13 * decayEnv(t, 0.006, 0.22), 'saw', 1800);
      addNoise(out, sampleRate, 0.01, 0.22, (t) => 0.2 * decayEnv(t, 0.004, 0.08), 31, 'bp', (t) => 2600 - 1200 * Math.min(1, t / 0.2));
      addTone(out, sampleRate, 0.46, 0.18, (t) => 720 - 220 * Math.min(1, t / 0.14), (t) => 0.12 * decayEnv(t, 0.002, 0.06), 'square', 2600);
      break;
    }
    case 'lock':
      addNoise(out, sampleRate, 0, 0.18, (t) => 0.22 * decayEnv(t, 0.002, 0.05), 47, 'hp', () => 1800);
      addTone(out, sampleRate, 0.02, 0.2, (t) => 1400 - 700 * Math.min(1, t / 0.15), (t) => 0.1 * decayEnv(t, 0.002, 0.07), 'square', 3200);
      break;
  }

  // 轻量限幅，避免叠加后削波
  let peak = 0;
  for (let i = 0; i < out.length; i += 1) peak = Math.max(peak, Math.abs(out[i] ?? 0));
  const gain = peak > 0.92 ? 0.92 / peak : 1;
  const left = new Float32Array(out.length);
  const right = new Float32Array(out.length);
  for (let i = 0; i < out.length; i += 1) {
    const value = (out[i] ?? 0) * gain;
    left[i] = value;
    right[i] = value * 0.97;
  }
  return { id, left, right, sampleRate, duration: meta.duration };
}

interface GarageSelectAudioContextCtor {
  new (options?: AudioContextOptions): AudioContext;
}

/** 运行时播放器：懒创建 AudioContext，未解锁时静默 */
export class GarageSelectAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private readonly buffers = new Map<GarageSelectSfxId, AudioBuffer>();
  private readonly lastPlayed = new Map<GarageSelectSfxId, number>();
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
    // 不在构造时自动创建 AudioContext：等首次用户手势再解锁，避免进战斗前出现空转音频与浏览器告警。
  }

  async unlock(): Promise<void> {
    if (!this.enabled) return;
    if (!this.ctx) {
      const Ctor =
        (window as unknown as { AudioContext?: GarageSelectAudioContextCtor }).AudioContext ??
        (window as unknown as { webkitAudioContext?: GarageSelectAudioContextCtor }).webkitAudioContext;
      if (!Ctor) return;
      try {
        this.ctx = new Ctor({ latencyHint: 'interactive' });
      } catch {
        return;
      }
      const master = this.ctx.createGain();
      master.gain.value = 0.32;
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
    if (this.ctx.state === 'running') this.ensureBuffers();
  }

  play(id: GarageSelectSfxId, gain = 1): void {
    if (!this.enabled) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master) return;
    const now = performance.now();
    const last = this.lastPlayed.get(id) ?? -Infinity;
    if (now - last < 35) return;
    this.lastPlayed.set(id, now);
    const buffer = this.getBuffer(id, ctx);
    if (!buffer) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gainNode = ctx.createGain();
    gainNode.gain.value = clamp01(gain);
    source.connect(gainNode).connect(this.master);
    this.sources.add(source);
    source.onended = () => this.sources.delete(source);
    source.start();
  }

  dispose(): void {
    this.enabled = false;
    for (const source of this.sources) {
      try {
        source.stop();
      } catch {
        // 已结束的 source 忽略
      }
    }
    this.sources.clear();
    window.removeEventListener('pointerdown', this.unlockHandler, true);
    window.removeEventListener('keydown', this.unlockHandler, true);
    window.removeEventListener('touchstart', this.unlockHandler, true);
    const ctx = this.ctx;
    this.ctx = null;
    this.master = null;
    this.buffers.clear();
    if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => undefined);
  }

  private ensureBuffers(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    for (const meta of GARAGE_SELECT_SFX_META) this.getBuffer(meta.id, ctx);
  }

  private getBuffer(id: GarageSelectSfxId, ctx: AudioContext): AudioBuffer | null {
    const cached = this.buffers.get(id);
    if (cached) return cached;
    try {
      const rendered = renderGarageSelectSfx(id, ctx.sampleRate);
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

export { renderGarageSelectSfx };