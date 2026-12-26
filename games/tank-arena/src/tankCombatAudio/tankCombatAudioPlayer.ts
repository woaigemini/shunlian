/**
 * 坦克受击与核心殉爆音效浏览器实时播放封装（Web Audio API）
 *
 * 只引用本目录 tankCombatAudio 离线渲染结果，不依赖界面 / 游戏整合层：
 * - 受击（击穿 / 跳弹 / 殉爆冲击波）与核心殉爆（explode）按需渲染成 AudioBuffer 播放；
 * - 按参数（穿透状态、伤害、核心能量 / 爆炸半径）缓存 AudioBuffer，重复命中不重复渲染；
 * - 支持 delaySec：在全流程演示中沿 AudioContext 时间线精确排程，避免主线程计时抖动；
 * - 所有声音汇入同一压缩器 + 主音量增益，避免多层叠加削波；stopAll 可取消尚未起播的延迟声部。
 */

import {
  renderTankBlastHitClip,
  renderTankExplosionClip,
  renderTankHitClip,
  type RenderedTankCombatAudio,
  type TankBlastHitRenderOptions,
  type TankExplosionRenderOptions,
  type TankHitRenderOptions,
} from './tankCombatAudio';

export class TankCombatAudioPlayer {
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

  private playRendered(
    key: string,
    render: (sampleRate: number) => RenderedTankCombatAudio,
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
    src.onended = () => {
      this.oneShots.delete(src);
    };
    this.oneShots.add(src);
    src.start(this.ctx.currentTime + Math.max(0, delaySec));
    return buffer.duration;
  }

  /** 播放坦克车体受击（击穿 / 未击穿跳弹）；返回素材时长（秒），未解锁时返回 0 */
  playHit(options: TankHitRenderOptions = {}, gain = 1, delaySec = 0): number {
    const penetrating = options.penetrating ?? false;
    const damage = Math.max(0, Math.round(options.damage ?? 180));
    const weaponId = options.weaponId ?? '';
    const key = `hit|${penetrating ? 1 : 0}|${damage}|${weaponId}`;
    return this.playRendered(
      key,
      (sampleRate) => renderTankHitClip({ ...options, sampleRate }),
      gain,
      delaySec,
    );
  }

  /** 播放殉爆冲击波拍击车体（blastHit）；返回素材时长（秒），未解锁时返回 0 */
  playBlastHit(options: TankBlastHitRenderOptions = {}, gain = 1, delaySec = 0): number {
    const damage = Math.max(0, Math.round(options.damage ?? 180));
    const key = `blast|${damage}`;
    return this.playRendered(
      key,
      (sampleRate) => renderTankBlastHitClip({ ...options, sampleRate }),
      gain,
      delaySec,
    );
  }

  /** 播放坦克核心殉爆（explode）；返回素材时长（秒），未解锁时返回 0 */
  playExplosion(options: TankExplosionRenderOptions = {}, gain = 1, delaySec = 0): number {
    const energy = options.coreEnergy !== undefined ? Math.round(options.coreEnergy) : '';
    const radius = options.blastRadius !== undefined ? Math.round(options.blastRadius * 100) / 100 : '';
    const key = `explosion|${energy}|${radius}`;
    return this.playRendered(
      key,
      (sampleRate) => renderTankExplosionClip({ ...options, sampleRate }),
      gain,
      delaySec,
    );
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
