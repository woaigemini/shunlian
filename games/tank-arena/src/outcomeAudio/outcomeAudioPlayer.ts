/**
 * 终局音效浏览器实时播放封装（Web Audio API）
 *
 * 只引用本目录 outcomeAudio 离线渲染结果，不依赖界面 / 游戏整合层：
 * - 一次性事件（基地摧毁爆炸 / 游戏胜利号角 / 终局演示）按需渲染成 AudioBuffer 播放；
 * - 支持 delaySec：基地爆炸后延迟进入胜利号角时，直接在 AudioContext 时间线上精确排程；
 * - 所有声音汇入同一压缩器 + 主音量增益，避免多层叠加削波；stopAll 可取消尚未起播的延迟声部。
 */

import {
  renderOutcomeClip,
  type OutcomeClipKind,
  type OutcomeClipRenderOptions,
} from './outcomeAudio';

export class OutcomeAudioPlayer {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private master: GainNode | null = null;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly oneShots = new Set<AudioBufferSourceNode>();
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

  private bufferFor(kind: OutcomeClipKind, options: OutcomeClipRenderOptions = {}): AudioBuffer | null {
    if (!this.ctx) return null;
    const sr = this.ctx.sampleRate;
    const key = `${kind}|${sr}`;
    const cached = this.buffers.get(key);
    if (cached) return cached;

    const clip = renderOutcomeClip(kind, { ...options, sampleRate: sr });
    const buffer = this.ctx.createBuffer(2, clip.left.length, sr);
    buffer.getChannelData(0).set(clip.left);
    buffer.getChannelData(1).set(clip.right);
    this.buffers.set(key, buffer);
    return buffer;
  }

  /**
   * 播放一次性终局音效；delaySec > 0 时在 AudioContext 时间线上延迟起播（可被 stopAll 取消）。
   * 返回素材时长（秒），未解锁时返回 0。
   */
  play(
    kind: OutcomeClipKind,
    options: OutcomeClipRenderOptions = {},
    gain = 1,
    delaySec = 0,
  ): number {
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
    src.start(this.ctx.currentTime + Math.max(0, delaySec));
    return buffer.duration;
  }

  /** 停止全部一次性音效（含尚未起播的延迟声部） */
  stopAll(): void {
    for (const src of this.oneShots) {
      try {
        src.stop();
      } catch {
        // 已经停止
      }
    }
    this.oneShots.clear();
  }

  dispose(): void {
    this.stopAll();
    if (this.ctx) {
      void this.ctx.close().catch(() => {
        // 已关闭
      });
      this.ctx = null;
      this.compressor = null;
      this.master = null;
      this.buffers.clear();
    }
  }
}
