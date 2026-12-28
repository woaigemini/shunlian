/**
 * 战斗内复活提醒音效（纯 TypeScript 合成，无外部音频资源）
 *
 * - enemy：敌方复活 / 补车，低频双音战术告警；
 * - ally：队友复活 / 补车，较短的上行友方信号。
 *
 * 首次 pointerdown / keydown 后解锁 AudioContext；未解锁时静默。
 */

export const BATTLE_NOTICE_SFX_SAMPLE_RATE = 44100;

export type BattleNoticeSfxId = 'enemy' | 'ally';

export interface BattleNoticeSfxMeta {
  id: BattleNoticeSfxId;
  name: string;
  usage: string;
  duration: number;
}

export const BATTLE_NOTICE_SFX_META: readonly BattleNoticeSfxMeta[] = [
  { id: 'enemy', name: '敌方复活提醒', usage: '对手复活 / 对手车库补车', duration: 0.24 },
  { id: 'ally', name: '队友复活提醒', usage: '队友复活 / 队友车库补车', duration: 0.18 },
];

type Wave = 'sin' | 'tri' | 'saw' | 'square';

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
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
    let value = wave === 'tri' ? 1 - 4 * Math.abs(phase - 0.5) : wave === 'saw' ? 2 * phase - 1 : wave === 'square' ? (phase < 0.5 ? 1 : -1) : Math.sin(2 * Math.PI * phase);
    if (lowpassHz > 0) {
      low += alpha * (value - low);
      value = low;
    }
    out[index] += value * amplitude(t);
  }
}

function addClick(out: Float32Array, sampleRate: number, start: number, duration: number, amplitude: number): void {
  let seed = 0x9e3779b9;
  const i0 = Math.floor(Math.max(0, start) * sampleRate);
  const count = Math.floor(Math.max(0, duration) * sampleRate);
  for (let s = 0; s < count; s += 1) {
    const index = i0 + s;
    if (index >= out.length) break;
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const white = seed / 4294967296 * 2 - 1;
    const env = Math.exp(-s / Math.max(1, count * 0.22));
    out[index] += white * amplitude * env;
  }
}

export interface RenderedBattleNoticeSfx {
  id: BattleNoticeSfxId;
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
}

/** 合成双层短音；同一输入结果确定，可在 Node 测试中直接调用 */
export function renderBattleNoticeSfx(
  id: BattleNoticeSfxId,
  sampleRate: number = BATTLE_NOTICE_SFX_SAMPLE_RATE,
): RenderedBattleNoticeSfx {
  const meta = BATTLE_NOTICE_SFX_META.find((item) => item.id === id) ?? BATTLE_NOTICE_SFX_META[0]!;
  const length = Math.max(1, Math.ceil(meta.duration * sampleRate));
  const out = new Float32Array(length);
  if (id === 'enemy') {
    addTone(out, sampleRate, 0, 0.22, (t) => 210 - 34 * Math.min(1, t / 0.16), (t) => 0.24 * Math.exp(-t / 0.075), 'saw', 900);
    addTone(out, sampleRate, 0.11, 0.12, (t) => 150 - 20 * Math.min(1, t / 0.08), (t) => 0.18 * Math.exp(-t / 0.05), 'sin', 600);
    addClick(out, sampleRate, 0, 0.025, 0.24);
  } else {
    addTone(out, sampleRate, 0, 0.1, (t) => 620 + 180 * Math.min(1, t / 0.07), (t) => 0.13 * Math.exp(-t / 0.04), 'tri', 2200);
    addTone(out, sampleRate, 0.07, 0.1, (t) => 880 + 110 * Math.min(1, t / 0.06), (t) => 0.1 * Math.exp(-t / 0.035), 'sin', 3000);
    addClick(out, sampleRate, 0, 0.018, 0.1);
  }
  let peak = 0;
  for (let i = 0; i < out.length; i += 1) peak = Math.max(peak, Math.abs(out[i] ?? 0));
  const gain = peak > 0.82 ? 0.82 / peak : 1;
  const left = new Float32Array(out.length);
  const right = new Float32Array(out.length);
  for (let i = 0; i < out.length; i += 1) {
    const value = (out[i] ?? 0) * gain;
    left[i] = value;
    right[i] = value * 0.96;
  }
  return { id, left, right, sampleRate, duration: meta.duration };
}

interface AudioContextCtor {
  new (options?: AudioContextOptions): AudioContext;
}

/** 轻量播放器：懒创建 AudioContext，未解锁时静默 */
export class BattleNoticeAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private readonly buffers = new Map<BattleNoticeSfxId, AudioBuffer>();
  private readonly lastPlayed = new Map<BattleNoticeSfxId, number>();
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
    // 不在构造时自动创建 AudioContext：等首次用户手势再解锁，避免战斗前空转音频与浏览器告警。
  }

  async unlock(): Promise<void> {
    if (!this.enabled) return;
    if (!this.ctx) {
      const Ctor =
        (window as unknown as { AudioContext?: AudioContextCtor }).AudioContext ??
        (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
      if (!Ctor) return;
      try {
        this.ctx = new Ctor({ latencyHint: 'interactive' });
      } catch {
        return;
      }
      const master = this.ctx.createGain();
      master.gain.value = 0.3;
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

  play(id: BattleNoticeSfxId, gain = 1): void {
    if (!this.enabled) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.master) return;
    const now = performance.now();
    if (now - (this.lastPlayed.get(id) ?? -Infinity) < 60) return;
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
    for (const meta of BATTLE_NOTICE_SFX_META) this.getBuffer(meta.id, ctx);
  }

  private getBuffer(id: BattleNoticeSfxId, ctx: AudioContext): AudioBuffer | null {
    const cached = this.buffers.get(id);
    if (cached) return cached;
    try {
      const rendered = renderBattleNoticeSfx(id, ctx.sampleRate);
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