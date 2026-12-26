/**
 * 基地防御音效浏览器实时播放封装（Web Audio API）
 *
 * 只引用本目录的 baseAudio 离线渲染结果，不依赖界面 / 游戏整合层：
 * - 一次性事件（开火 / 装填 / 索敌锁定 / 取消 / 受击 / 被毁 / 演示）按需渲染成 AudioBuffer 播放；
 * - 循环层（核心待机 / 回转伺服 / 告急警报）用 AudioBufferSourceNode 无缝循环；
 *   回转伺服以 playbackRate 跟随目标角速度比例（音高与响度随转速自然变化）；
 * - 所有声音汇入同一压缩器 + 主音量增益，避免多层叠加削波。
 */

import {
  renderBaseClip,
  type BaseClipRenderOptions,
  type BaseDefenseClipKind,
} from './baseAudio';

export type BaseLoopKind = 'idle' | 'traverse' | 'alarm';

const LOOP_CLIP: Record<BaseLoopKind, BaseDefenseClipKind> = {
  idle: 'idle',
  traverse: 'traverse-loop',
  alarm: 'alarm',
};

interface LoopVoice {
  kind: BaseLoopKind;
  source: AudioBufferSourceNode;
  gain: GainNode;
  rate: number;
  targetGain: number;
  stopTimer: number | null;
}

export interface BaseLoopOptions {
  /** 循环层目标增益（0–1），默认 1 */
  gain?: number;
  /** 仅回转伺服循环有效：目标转速占 55°/s 的比例（0.05–1.2），默认 1 */
  rate?: number;
}

export class BaseDefenseAudioPlayer {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private master: GainNode | null = null;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly oneShots = new Set<AudioBufferSourceNode>();
  private readonly loops = new Map<BaseLoopKind, LoopVoice>();
  private volume = 0.85;

  get isRunning(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  /** 必须在用户手势中调用以解锁浏览器声音 */
  async unlock(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx({ latencyHint: 'interactive' });
      this.ctx = ctx;

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -12;
      comp.knee.value = 12;
      comp.ratio.value = 4;
      comp.attack.value = 0.003;
      comp.release.value = 0.15;

      const master = ctx.createGain();
      master.gain.value = this.volume;
      comp.connect(master);
      master.connect(ctx.destination);

      this.compressor = comp;
      this.master = master;
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }

  setMasterVolume(value: number): void {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
    }
  }

  private bufferFor(kind: BaseDefenseClipKind, options: BaseClipRenderOptions = {}): AudioBuffer | null {
    if (!this.ctx) return null;
    const sr = this.ctx.sampleRate;
    const key = [
      kind,
      sr,
      options.speedFraction ?? '',
      options.angleDeg ?? '',
      options.penetrating ?? '',
      options.damage ?? '',
      options.weaponId ?? '',
      options.role ?? '',
      options.material ?? '',
    ].join('|');
    const cached = this.buffers.get(key);
    if (cached) return cached;

    const clip = renderBaseClip(kind, { ...options, sampleRate: sr });
    const buffer = this.ctx.createBuffer(2, clip.left.length, sr);
    buffer.getChannelData(0).set(clip.left);
    buffer.getChannelData(1).set(clip.right);
    this.buffers.set(key, buffer);
    return buffer;
  }

  /** 播放一次性音效；返回实际播放时长（秒），未解锁时返回 0 */
  play(kind: BaseDefenseClipKind, options: BaseClipRenderOptions = {}, gain = 1): number {
    if (!this.ctx || !this.compressor) return 0;
    const buffer = this.bufferFor(kind, options);
    if (!buffer) return 0;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const g = this.ctx.createGain();
    g.gain.value = Math.max(0, gain);
    src.connect(g);
    g.connect(this.compressor);
    src.onended = () => {
      this.oneShots.delete(src);
    };
    this.oneShots.add(src);
    src.start();
    return buffer.duration;
  }

  /** 开启 / 更新 / 关闭循环层（核心待机、回转伺服、告急警报） */
  setLoop(kind: BaseLoopKind, enabled: boolean, options: BaseLoopOptions = {}): void {
    if (!this.ctx || !this.compressor) return;
    const existing = this.loops.get(kind);
    const now = this.ctx.currentTime;

    if (!enabled) {
      if (!existing) return;
      if (existing.stopTimer !== null) window.clearTimeout(existing.stopTimer);
      existing.gain.gain.cancelScheduledValues(now);
      existing.gain.gain.setTargetAtTime(0, now, 0.04);
      const src = existing.source;
      existing.stopTimer = window.setTimeout(() => {
        try {
          src.stop();
        } catch {
          // 已经停止
        }
      }, 260);
      this.loops.delete(kind);
      return;
    }

    const rate = kind === 'traverse' ? Math.max(0.05, Math.min(1.2, options.rate ?? 1)) : 1;
    const baseGain = Math.max(0, options.gain ?? 1);
    // 回转伺服响度随转速自然下降（低速时只有轻微齿轮摩擦声）
    const targetGain = kind === 'traverse' ? baseGain * (0.16 + 0.84 * Math.pow(rate, 1.15)) : baseGain;

    if (existing) {
      if (existing.stopTimer !== null) {
        window.clearTimeout(existing.stopTimer);
        existing.stopTimer = null;
      }
      existing.gain.gain.cancelScheduledValues(now);
      existing.gain.gain.setTargetAtTime(targetGain, now, 0.045);
      existing.source.playbackRate.setTargetAtTime(rate, now, 0.06);
      existing.rate = rate;
      existing.targetGain = targetGain;
      return;
    }

    const buffer = this.bufferFor(LOOP_CLIP[kind]);
    if (!buffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = 0;
    g.gain.setTargetAtTime(targetGain, now, 0.05);
    src.connect(g);
    g.connect(this.compressor);
    src.start();
    this.loops.set(kind, { kind, source: src, gain: g, rate, targetGain, stopTimer: null });
  }

  /** 停止全部一次性音效与循环层 */
  stopAll(): void {
    for (const src of this.oneShots) {
      try {
        src.stop();
      } catch {
        // 已经停止
      }
    }
    this.oneShots.clear();
    for (const kind of Array.from(this.loops.keys())) {
      this.setLoop(kind, false);
    }
  }

  /** 当前某循环层是否开启（供界面状态同步） */
  isLoopOn(kind: BaseLoopKind): boolean {
    return this.loops.has(kind);
  }
}

