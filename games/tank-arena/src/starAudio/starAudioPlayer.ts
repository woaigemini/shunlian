/**
 * 星阶音效浏览器实时播放封装（Web Audio API）
 *
 * 只引用本目录 starAudio 的离线渲染结果，不依赖界面 / 游戏整合层：
 * - 拾取 1/2/3 星、满星溢出、星辉超载、星刷新、死亡掉落按需渲染 AudioBuffer 播放；
 * - 所有声音汇入同一压缩器 + 主音量增益，避免与炮火 / 爆炸叠加时削波；
 * - 未解锁 / 不支持 Web Audio 时静默返回 0，由游戏层保持无声降级。
 */

import {
  renderStarClip,
  STAR_AUDIO_CLIP_INFO,
  type RenderedStarAudio,
  type StarAudioClipKind,
  type StarClipRenderOptions,
} from './starAudio';

export class StarAudioPlayer {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private master: GainNode | null = null;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly oneShots = new Set<AudioBufferSourceNode>();
  private volume = 0.82;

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
      comp.threshold.value = -14;
      comp.knee.value = 10;
      comp.ratio.value = 3.2;
      comp.attack.value = 0.003;
      comp.release.value = 0.18;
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
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
  }

  private playRendered(
    key: string,
    render: (sampleRate: number) => RenderedStarAudio,
    gain: number,
    delaySec: number,
  ): number {
    if (!this.ctx || !this.compressor) return 0;
    const sr = this.ctx.sampleRate;
    const cacheKey = `${key}|${sr}`;
    let buffer = this.buffers.get(cacheKey);
    if (!buffer) {
      const clip = render(sr);
      buffer = this.ctx.createBuffer(2, clip.left.length, sr);
      buffer.getChannelData(0).set(clip.left);
      buffer.getChannelData(1).set(clip.right);
      this.buffers.set(cacheKey, buffer);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const g = this.ctx.createGain();
    g.gain.value = Math.max(0, gain);
    src.connect(g);
    g.connect(this.compressor);
    src.onended = () => this.oneShots.delete(src);
    this.oneShots.add(src);
    src.start(this.ctx.currentTime + Math.max(0, delaySec));
    return buffer.duration;
  }

  /** 播放任意星音效素材（预览 / 测试 / 扩展入口） */
  play(kind: StarAudioClipKind, options: StarClipRenderOptions = {}, gain = 1, delaySec = 0): number {
    return this.playRendered(
      `${kind}|${options.stars ?? ''}`,
      (sampleRate) => renderStarClip(kind, { ...options, sampleRate }),
      gain,
      delaySec,
    );
  }

  /** 星刷新远处提示：gain 由 GameApp 按与玩家的距离衰减 */
  playSpawn(gain = 0.35, delaySec = 0): number {
    return this.play('star-spawn', {}, gain, delaySec);
  }

  /** 拾取升星：level 1–3 */
  playPickup(level: number, gain = 0.82, delaySec = 0): number {
    const lv = Math.max(1, Math.min(3, Math.round(level))) as 1 | 2 | 3;
    return this.play(`star-pickup-${lv}` as StarAudioClipKind, {}, gain, delaySec);
  }

  /** 满星溢出闪光 */
  playOverflow(gain = 0.76, delaySec = 0): number {
    return this.play('star-overflow', {}, gain, delaySec);
  }

  /** 星辉超载开始 / 刷新 */
  playOverdrive(gain = 0.86, delaySec = 0): number {
    return this.play('star-overdrive', {}, gain, delaySec);
  }

  /** 死亡掉落：stars 用于轻微加深失落感 */
  playDrop(stars = 3, gain = 0.58, delaySec = 0): number {
    return this.play('star-drop', { stars }, gain, delaySec);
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

/** 素材索引重导出，方便预览页 / 调试工具统一引用 */
export { STAR_AUDIO_CLIP_INFO };
