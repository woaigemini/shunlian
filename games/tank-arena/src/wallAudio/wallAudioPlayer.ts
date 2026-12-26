/**
 * 墙体受击 / 摧毁音效浏览器实时播放封装（Web Audio API）
 *
 * 只引用本目录的 wallAudio 合成内核，不依赖界面 / 游戏整合层：
 * - 受击音效按「材质 + 武器 + 伤害档位」惰性渲染为 AudioBuffer 并缓存（最多 7×4×5 档，实际只用到的才渲染）；
 * - 摧毁音效按材质缓存（7 个）；
 * - 所有声音汇入同一压缩器 + 主音量增益，避免机枪连射叠加削波；
 * - 同一材质 + 武器设有最小触发间隔（机枪 45ms / 轻炮 70ms / 标准炮 85ms / 重炮 100ms），
 *   并限制同时发声数，高速弹幕下不会糊成一片；
 * - 受击声带 ±3% 微小播放速率抖动，降低连续命中同一面墙时的机械重复感。
 */

import { WEAPON_CATALOG } from '../weapons/catalog';
import type { WeaponKind } from '../weapons/types';
import {
  WALL_WEAPON_IMPACT,
  renderWallClip,
  wallAudioProfileOf,
  type RenderedWallAudio,
} from './wallAudio';

export interface WallHitPlayOptions {
  readonly wallId: number;
  readonly weaponId: WeaponKind;
  /** 本次实际伤害（缺省按武器满伤处理） */
  readonly damage?: number;
  readonly penetrated?: boolean;
  readonly blocked?: boolean;
}

const MIN_HIT_GAP_MS: Readonly<Record<WeaponKind, number>> = Object.freeze({
  'machine-gun': 45,
  'light-cannon': 70,
  'standard-cannon': 85,
  'heavy-cannon': 100,
});

const MAX_ONE_SHOTS = 24;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export class WallAudioPlayer {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private master: GainNode | null = null;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly oneShots = new Set<AudioBufferSourceNode>();
  private readonly lastHitAt = new Map<string, number>();
  private volume = 0.85;

  get isRunning(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  get isUnlocked(): boolean {
    return this.ctx !== null;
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
    this.volume = clamp(value, 0, 1);
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
    }
  }

  private bufferFor(key: string, build: () => RenderedWallAudio): AudioBuffer | null {
    if (!this.ctx) return null;
    const cached = this.buffers.get(key);
    if (cached) return cached;
    const clip = build();
    const buffer = this.ctx.createBuffer(2, clip.left.length, this.ctx.sampleRate);
    buffer.getChannelData(0).set(clip.left);
    buffer.getChannelData(1).set(clip.right);
    this.buffers.set(key, buffer);
    return buffer;
  }

  /** 注册并启动一个一次性音源；返回实际播放时长（秒） */
  private start(
    buffer: AudioBuffer,
    gainValue: number,
    playbackRate = 1,
  ): number {
    if (!this.ctx || !this.compressor) return 0;
    if (this.oneShots.size >= MAX_ONE_SHOTS) {
      const oldest = this.oneShots.values().next().value;
      if (oldest) {
        try {
          oldest.stop();
        } catch {
          // 已经停止
        }
        this.oneShots.delete(oldest);
      }
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = clamp(playbackRate, 0.5, 2);
    const g = this.ctx.createGain();
    g.gain.value = Math.max(0, gainValue);
    src.connect(g);
    g.connect(this.compressor);
    src.onended = () => {
      this.oneShots.delete(src);
    };
    this.oneShots.add(src);
    src.start();
    return buffer.duration / clamp(playbackRate, 0.5, 2);
  }

  /**
   * 播放墙体受击声；返回播放时长（秒），未解锁 / 被节流 / 非法输入时返回 0。
   * 伤害按武器满伤比例量化为 4 档（0.25 / 0.5 / 0.75 / 1），同档复用同一缓存缓冲。
   */
  playHit(options: WallHitPlayOptions, gain = 1): number {
    if (!this.ctx || !this.compressor) return 0;
    const profile = wallAudioProfileOf(options.wallId);
    const weapon = WEAPON_CATALOG[options.weaponId];
    if (!weapon) return 0;

    const blocked = options.blocked ?? (options.damage ?? weapon.damage) <= 0;
    const damage = blocked ? 0 : (options.damage ?? weapon.damage);
    const ratio = blocked ? 0 : clamp(damage / weapon.damage, 0, 1);
    const bucket = blocked ? 0 : Math.max(0.25, Math.round(ratio * 4) / 4);
    const penetrated = options.penetrated ?? bucket >= 1;

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const throttleKey = `${profile.key}|${options.weaponId}`;
    const last = this.lastHitAt.get(throttleKey) ?? -Infinity;
    if (nowMs - last < MIN_HIT_GAP_MS[options.weaponId]) return 0;
    this.lastHitAt.set(throttleKey, nowMs);

    const key = blocked
      ? `hit|${profile.key}|${options.weaponId}|blocked`
      : `hit|${profile.key}|${options.weaponId}|${bucket.toFixed(2)}|${penetrated ? 'pen' : 'part'}`;
    const buffer = this.bufferFor(key, () =>
      renderWallClip('hit', {
        wallId: profile.wallId,
        weaponId: options.weaponId,
        damage: bucket * weapon.damage,
        penetrated,
        blocked,
      }),
    );
    if (!buffer) return 0;

    const weaponGain = WALL_WEAPON_IMPACT[options.weaponId].gain;
    const gainValue = (blocked ? weaponGain * 0.55 : weaponGain) * Math.max(0, gain);
    const jitter = 1 + (Math.random() * 2 - 1) * 0.03;
    return this.start(buffer, gainValue, jitter);
  }

  /** 播放墙体摧毁声；返回播放时长（秒），未解锁 / 非法输入时返回 0 */
  playDestroy(wallId: number, gain = 1): number {
    if (!this.ctx || !this.compressor) return 0;
    const profile = wallAudioProfileOf(wallId);
    const buffer = this.bufferFor(`destroy|${profile.key}`, () =>
      renderWallClip('destroy', { wallId: profile.wallId }),
    );
    if (!buffer) return 0;
    return this.start(buffer, 0.95 * Math.max(0, gain));
  }

  /** 预渲染某材质的受击 / 摧毁缓冲（供试听页提前准备或测试缓存，返回是否成功） */
  preload(wallId: number, weaponId: WeaponKind = 'standard-cannon'): boolean {
    if (!this.ctx) return false;
    const profile = wallAudioProfileOf(wallId);
    const weapon = WEAPON_CATALOG[weaponId];
    const hitBuffer = this.bufferFor(
      `hit|${profile.key}|${weaponId}|1.00|pen`,
      () =>
        renderWallClip('hit', {
          wallId: profile.wallId,
          weaponId,
          damage: weapon.damage,
          penetrated: true,
          blocked: false,
        }),
    );
    const destroyBuffer = this.bufferFor(`destroy|${profile.key}`, () =>
      renderWallClip('destroy', { wallId: profile.wallId }),
    );
    return hitBuffer !== null && destroyBuffer !== null;
  }

  /** 停止全部一次性音效 */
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
    this.buffers.clear();
    this.lastHitAt.clear();
    if (this.compressor) this.compressor.disconnect();
    if (this.master) this.master.disconnect();
    if (this.ctx) void this.ctx.close();
    this.ctx = null;
    this.compressor = null;
    this.master = null;
  }
}
