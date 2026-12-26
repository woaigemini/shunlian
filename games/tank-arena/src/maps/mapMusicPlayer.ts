/**
 * 地图环境音乐浏览器播放封装（Web Audio API）
 *
 * - 读取烘焙好的无缝循环 WAV（public/assets/maps/audio/<biome>-ambient.wav），用 AudioBufferSourceNode 循环播放；
 * - 切换地图时旧曲淡出停止、新曲淡入；带加载令牌，快速连点不会串曲；
 * - 暴露 AnalyserNode 供试听页绘制频谱；必须在用户手势（点击）中调用 play() 以解锁浏览器自动播放。
 */

import type { BiomeId } from '../mapTerrain';

export interface MapMusicPlayerOptions {
  /** 烘焙音频目录，默认 './assets/maps/audio'（相对页面路径，便于子目录部署） */
  baseUrl?: string;
  /** 主音量 0..1，默认 0.8 */
  volume?: number;
}

interface LayerNode {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

const DEFAULT_BASE_URL = './assets/maps/audio';

export class MapMusicPlayer {
  private readonly baseUrl: string;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private layer: LayerNode | null = null;
  private readonly bufferCache = new Map<string, AudioBuffer>();
  private readonly pendingLoads = new Map<string, Promise<AudioBuffer>>();
  private volume: number;
  private currentBiome: BiomeId | null = null;
  private playing = false;
  private playToken = 0;
  /** 正在播放的曲目所属地图（含淡出中的旧曲） */
  private loadedBiome: BiomeId | null = null;

  constructor(options: MapMusicPlayerOptions = {}) {
    this.baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    this.volume = Math.max(0, Math.min(1, options.volume ?? 0.8));
  }

  get isUnlocked(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  get biome(): BiomeId | null {
    return this.currentBiome;
  }

  get volumeValue(): number {
    return this.volume;
  }

  /** 在用户手势中调用以创建并恢复 AudioContext */
  async unlock(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx({ latencyHint: 'playback' });
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.volume;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.82;
      master.connect(analyser);
      analyser.connect(ctx.destination);
      this.master = master;
      this.analyser = analyser;
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }

  getAnalyser(): AnalyserNode | null {
    return this.analyser;
  }

  setVolume(value: number): void {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
    }
  }

  private trackUrl(biome: BiomeId): string {
    return `${this.baseUrl}/${biome}-ambient.wav`;
  }

  private async loadBuffer(biome: BiomeId): Promise<AudioBuffer> {
    const key = `${biome}-ambient`;
    const cached = this.bufferCache.get(key);
    if (cached) return cached;
    const existing = this.pendingLoads.get(key);
    if (existing) return existing;
    const ctx = this.ctx;
    if (!ctx) throw new Error('音频上下文尚未解锁');
    const task = (async () => {
      const res = await fetch(this.trackUrl(biome));
      if (!res.ok) throw new Error(`加载音乐失败：${this.trackUrl(biome)}（HTTP ${res.status}）`);
      const raw = await res.arrayBuffer();
      const buffer = await ctx.decodeAudioData(raw);
      this.bufferCache.set(key, buffer);
      return buffer;
    })();
    this.pendingLoads.set(key, task);
    try {
      return await task;
    } finally {
      this.pendingLoads.delete(key);
    }
  }

  /**
   * 播放某张地图的环境音乐：
   * - 换地图：旧曲淡出、新地图淡入；
   * - 重复调用同一地图不会重启曲目。
   */
  async play(biome: BiomeId): Promise<void> {
    await this.unlock();
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;

    if (this.loadedBiome === biome && this.playing) return;

    const token = ++this.playToken;
    const ambientBuf = await this.loadBuffer(biome);
    if (token !== this.playToken) return; // 已被更新的点击取代
    if (!this.ctx || !this.master) return;

    const now = ctx.currentTime;
    this.releaseLayer(0.28);

    const source = ctx.createBufferSource();
    source.buffer = ambientBuf;
    source.loop = true;
    source.loopStart = 0;
    source.loopEnd = ambientBuf.duration;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(1, now + 0.35);
    source.connect(gain);
    gain.connect(master);
    source.start(now);

    this.layer = { source, gain };
    this.loadedBiome = biome;
    this.currentBiome = biome;
    this.playing = true;
  }

  /** 停止播放（带短淡出） */
  stop(fadeSec = 0.25): void {
    this.playToken += 1;
    this.playing = false;
    this.releaseLayer(fadeSec);
    this.loadedBiome = null;
    this.currentBiome = null;
  }

  private releaseLayer(fadeSec: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const layer = this.layer;
    this.layer = null;
    if (!layer) return;
    const g = layer.gain.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(Math.max(0.0001, g.value), now);
    g.linearRampToValueAtTime(0.0001, now + Math.max(0.02, fadeSec));
    try {
      layer.source.stop(now + Math.max(0.02, fadeSec) + 0.04);
    } catch {
      // 已经停止时忽略
    }
    layer.source.onended = () => {
      try {
        layer.source.disconnect();
        layer.gain.disconnect();
      } catch {
        // 忽略断开异常
      }
    };
  }

  dispose(): void {
    this.stop(0.02);
    this.bufferCache.clear();
    if (this.master) this.master.disconnect();
    if (this.analyser) this.analyser.disconnect();
    if (this.ctx) void this.ctx.close();
    this.ctx = null;
    this.master = null;
    this.analyser = null;
  }
}
