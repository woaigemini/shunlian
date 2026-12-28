/**
 * 主菜单界面音频播放器（Web Audio API）
 *
 * - 配乐：读取烘焙好的无缝循环 WAV（public/assets/menu/audio/<id>.wav），用 AudioBufferSourceNode 循环播放；
 *   切换界面时旧曲淡出、新曲淡入；未解锁（用户手势前）只记录目标曲目，解锁后自动开播；
 * - 音效：解锁后预加载 16 个界面音效，playSfx() 直接起播（未解锁 / 未加载完成时静默忽略）；
 * - 音量总线：master（主音量 × 静音）→ music（音乐）/ sfx（音效），与设置页滑块联动；
 * - 浏览器自动播放策略：必须在用户手势（点击 / 按键）中调用 unlock()。
 */

import { MENU_MUSIC_IDS, type MenuMusicId } from './menuMusic';
import { MENU_SFX_IDS, type MenuSfxId } from './menuSfx';

export { MENU_MUSIC_IDS, MENU_SFX_IDS };
export type { MenuMusicId, MenuSfxId };

export interface MenuAudioVolumes {
  /** 主音量 0..1 */
  master: number;
  /** 音效 0..1 */
  sfx: number;
  /** 音乐 0..1 */
  music: number;
  /** 静音开关 */
  muted: boolean;
}

export interface MenuAudioOptions {
  /** 烘焙音频目录，默认 './assets/menu/audio'（相对页面路径，便于子目录部署） */
  baseUrl?: string;
  volumes?: Partial<MenuAudioVolumes>;
}

interface MusicLayer {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

const DEFAULT_BASE_URL = './assets/menu/audio';

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
}

export class MenuAudio {
  private readonly baseUrl: string;
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private layer: MusicLayer | null = null;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly pending = new Map<string, Promise<AudioBuffer | null>>();
  private desiredTrack: MenuMusicId | null = null;
  private playingTrack: MenuMusicId | null = null;
  private playToken = 0;
  private unlocked = false;
  private preloadedSfx = false;
  private vol: MenuAudioVolumes;

  /** 标签页隐藏时停止配乐：避免多个后台标签页同时播放，叠加成杂音 */
  private readonly onVisibilityChange = (): void => {
    if (document.hidden) {
      this.playToken += 1;
      this.releaseLayer(0.15);
      this.playingTrack = null;
      return;
    }
    if (this.ctx && this.unlocked && this.desiredTrack) {
      void this.startMusic(this.desiredTrack);
    }
  };

  constructor(options: MenuAudioOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.vol = { master: 0.8, sfx: 0.7, music: 0.6, muted: false, ...(options.volumes ?? {}) };
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  /** 是否已解锁（用户手势后创建了 AudioContext） */
  get isUnlocked(): boolean {
    return this.unlocked && this.ctx !== null;
  }

  /** AudioContext 是否处于运行状态 */
  get isRunning(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  /** 当前正在播放的配乐 */
  get track(): MenuMusicId | null {
    return this.playingTrack;
  }

  /** 最近请求的目标配乐（未解锁时也会记录） */
  get targetTrack(): MenuMusicId | null {
    return this.desiredTrack;
  }

  /** 创建 / 恢复 AudioContext；返回时以 isUnlocked 表示是否真正处于可播放状态 */
  async unlock(): Promise<void> {
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      const ctx = new Ctor({ latencyHint: 'interactive' });
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.masterLevel();
      master.connect(ctx.destination);

      const music = ctx.createGain();
      music.gain.value = clamp01(this.vol.music);
      music.connect(master);

      const sfx = ctx.createGain();
      sfx.gain.value = clamp01(this.vol.sfx);
      sfx.connect(master);

      this.masterGain = master;
      this.musicGain = music;
      this.sfxGain = sfx;
    }
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        // 某些环境无法恢复时保持静默，不影响界面
      }
    }
    // 关键：只有在 AudioContext 真正 running 后才标记为已解锁。
    // 页面刚加载时的自动起播尝试可能被浏览器挂起，此时保留锁定状态，
    // 让首次 pointerdown / keydown 还能再次调用 unlock() 恢复播放。
    this.unlocked = this.ctx.state === 'running';
    this.preloadSfx();
    if (this.unlocked && this.desiredTrack) void this.startMusic(this.desiredTrack);
  }

  /** 更新音量（与设置页的主音量 / 音效 / 音乐 / 静音联动） */
  setVolumes(next: Partial<MenuAudioVolumes>): void {
    this.vol = { ...this.vol, ...next };
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    this.masterGain?.gain.setTargetAtTime(this.masterLevel(), t, 0.03);
    this.musicGain?.gain.setTargetAtTime(clamp01(this.vol.music), t, 0.03);
    this.sfxGain?.gain.setTargetAtTime(clamp01(this.vol.sfx), t, 0.03);
  }

  private masterLevel(): number {
    return this.vol.muted ? 0 : clamp01(this.vol.master);
  }

  /** 请求播放某界面配乐：未解锁时只记录目标；已解锁时加载新曲并与旧曲交叉淡入淡出 */
  playMusic(id: MenuMusicId): void {
    this.desiredTrack = id;
    if (!this.ctx || !this.unlocked) return;
    if (this.playingTrack === id && this.layer) return;
    void this.startMusic(id);
  }

  /** 停止配乐（带短淡出） */
  stopMusic(fadeSec = 0.35): void {
    this.desiredTrack = null;
    this.playToken += 1;
    this.releaseLayer(fadeSec);
    this.playingTrack = null;
  }

  private async startMusic(id: MenuMusicId): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || !this.musicGain) return;
    const token = ++this.playToken;
    const buf = await this.loadBuffer(`music:${id}`, `${this.baseUrl}/${id}.wav`);
    if (token !== this.playToken || !this.ctx || !this.musicGain) return;
    if (!buf) return;
    const now = ctx.currentTime;
    // 旧曲淡出，新曲淡入（交叉过渡）
    this.releaseLayer(0.55);
    const source = ctx.createBufferSource();
    source.buffer = buf;
    source.loop = true;
    source.loopStart = 0;
    source.loopEnd = buf.duration;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(1, now + 0.9);
    source.connect(gain);
    gain.connect(this.musicGain);
    source.start(now);
    this.layer = { source, gain };
    this.playingTrack = id;
  }

  private releaseLayer(fadeSec: number): void {
    const ctx = this.ctx;
    const layer = this.layer;
    this.layer = null;
    if (!ctx || !layer) return;
    const now = ctx.currentTime;
    const fade = Math.max(0.03, fadeSec);
    const g = layer.gain.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(Math.max(0.0001, g.value), now);
    g.exponentialRampToValueAtTime(0.0001, now + fade);
    try {
      layer.source.stop(now + fade + 0.05);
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

  /** 播放界面音效（未解锁或缓冲尚未加载完成时静默忽略） */
  playSfx(id: MenuSfxId): void {
    const ctx = this.ctx;
    if (!ctx || !this.unlocked || !this.sfxGain) return;
    const key = `sfx:${id}`;
    const buf = this.buffers.get(key);
    if (!buf) {
      void this.loadBuffer(key, `${this.baseUrl}/sfx-${id}.wav`);
      return;
    }
    const source = ctx.createBufferSource();
    source.buffer = buf;
    source.connect(this.sfxGain);
    source.start(ctx.currentTime);
  }

  private preloadSfx(): void {
    if (this.preloadedSfx) return;
    this.preloadedSfx = true;
    for (const id of MENU_SFX_IDS) void this.loadBuffer(`sfx:${id}`, `${this.baseUrl}/sfx-${id}.wav`);
  }

  private async loadBuffer(key: string, url: string): Promise<AudioBuffer | null> {
    const cached = this.buffers.get(key);
    if (cached) return cached;
    const inflight = this.pending.get(key);
    if (inflight) return inflight;
    const ctx = this.ctx;
    if (!ctx) return null;
    const task = (async (): Promise<AudioBuffer | null> => {
      // 正式构建会把 .wav 改写为压缩后的 .mp3；若压缩资源缺失（干净检出 / 无 ffmpeg 的构建），
      // 回退到仓库中始终存在的原始 .wav，保证界面音乐不会静默消失。
      const candidates = [url];
      // 用拼接避免 Vite 的 .wav -> .mp3 资源引用改写把回退扩展名也替换掉。
      const wavExtension = ['.', 'wav'].join('');
      const wavUrl = url.replace(/\.mp3(?=($|\?))/i, wavExtension);
      if (wavUrl !== url) candidates.push(wavUrl);
      for (const candidate of candidates) {
        try {
          const res = await fetch(candidate);
          if (!res.ok) continue;
          const raw = await res.arrayBuffer();
          const buffer = await ctx.decodeAudioData(raw);
          this.buffers.set(key, buffer);
          return buffer;
        } catch {
          // 继续尝试下一个格式
        }
      }
      return null;
    })();
    this.pending.set(key, task);
    try {
      return await task;
    } finally {
      this.pending.delete(key);
    }
  }

  dispose(): void {
    this.playToken += 1;
    this.releaseLayer(0.05);
    this.buffers.clear();
    this.pending.clear();
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    if (this.ctx) void this.ctx.close();
    this.ctx = null;
    this.masterGain = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.unlocked = false;
    this.preloadedSfx = false;
    this.playingTrack = null;
    this.desiredTrack = null;
  }
}
