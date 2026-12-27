/**
 * 探测器音效浏览器实时播放封装（Web Audio API）
 *
 * - 只引用本目录 detectorAudio 的确定性合成结果，不依赖 GameSim / 界面 / 美术；
 * - 启动 / 停止 / 接触 / 扫描节拍 / 锁定 / 冷却就绪 / 探测视野开关 / 受击 / 击毁
 *   全部为惰性渲染并缓存的 AudioBuffer；
 * - 所有声音汇入同一压缩器 + 主音量增益，避免与炮火 / 爆炸 / 引擎叠加时削波；
 * - 扫描节拍有最小间隔与并发上限，高频弹幕或长时间开启探测不会糊成一片；
 * - 未解锁 / 不支持 Web Audio 时静默返回 0，由 GameApp 保持无声降级。
 */

import type { DetectorKind } from './detector';
import {
  DETECTOR_AUDIO_CLIP_INFO,
  renderDetectorClip,
  type DetectorAudioClipKind,
  type RenderedDetectorAudio,
} from './detectorAudio';

const MAX_ONE_SHOTS = 24;

function clamp(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

export class DetectorAudioPlayer {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private master: GainNode | null = null;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly oneShots = new Set<AudioBufferSourceNode>();
  private readonly lastScanAt = new Map<string, number>();
  private volume = 0.88;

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
      comp.threshold.value = -13;
      comp.knee.value = 10;
      comp.ratio.value = 3.4;
      comp.attack.value = 0.003;
      comp.release.value = 0.17;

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

  private bufferFor(kind: DetectorAudioClipKind): AudioBuffer | null {
    if (!this.ctx) return null;
    const key = `${kind}|${this.ctx.sampleRate}`;
    const cached = this.buffers.get(key);
    if (cached) return cached;
    const clip: RenderedDetectorAudio = renderDetectorClip(kind, this.ctx.sampleRate);
    const buffer = this.ctx.createBuffer(2, clip.left.length, this.ctx.sampleRate);
    buffer.getChannelData(0).set(clip.left);
    buffer.getChannelData(1).set(clip.right);
    this.buffers.set(key, buffer);
    return buffer;
  }

  /** 播放任意探测器音效；返回时长（秒），未解锁时返回 0 */
  play(kind: DetectorAudioClipKind, gain = 1, delaySec = 0): number {
    if (!this.ctx || !this.compressor) return 0;
    if (this.oneShots.size >= MAX_ONE_SHOTS) return 0;
    const buffer = this.bufferFor(kind);
    if (!buffer) return 0;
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

  /** 探测器启动（红外 / 雷达） */
  playStart(kind: DetectorKind, gain = 0.82): number {
    return this.play(kind === 'infrared' ? 'detector-ir-start' : 'detector-radar-start', gain);
  }

  /** 探测器停止（主动探测结束 / 进入冷却） */
  playStop(kind: DetectorKind, gain = 0.66): number {
    return this.play(kind === 'infrared' ? 'detector-ir-stop' : 'detector-radar-stop', gain);
  }

  /** 接触发现：一次只播一声，多个接触由 GameApp 的间隔控制 */
  playContact(kind: DetectorKind, gain = 0.8): number {
    return this.play(kind === 'infrared' ? 'detector-ir-contact' : 'detector-radar-contact', gain);
  }

  /** 探测中扫描节拍：带 150ms 最小间隔，避免重复触发 */
  playScan(kind: DetectorKind, gain = 0.36): number {
    const key = kind;
    const now = this.ctx ? this.ctx.currentTime : 0;
    const last = this.lastScanAt.get(key) ?? -1;
    if (now - last < 0.15) return 0;
    this.lastScanAt.set(key, now);
    return this.play(kind === 'infrared' ? 'detector-ir-scan' : 'detector-radar-scan', gain);
  }

  /** 蓄力锁定建立提示 */
  playLock(gain = 0.78): number {
    return this.play('detector-lock', gain);
  }

  /** 冷却结束 / 重新可用 */
  playReady(gain = 0.5): number {
    return this.play('detector-ready', gain);
  }

  /** 探测视野打开建模视图 */
  playVisionEnter(gain = 0.8): number {
    return this.play('detector-vision-enter', gain);
  }

  /** 探测视野关闭 */
  playVisionExit(gain = 0.58): number {
    return this.play('detector-vision-exit', gain);
  }

  /** 探测器受击 */
  playHit(gain = 0.55): number {
    return this.play('detector-hit', gain);
  }

  /** 探测器被击毁 */
  playDestroyed(kind: DetectorKind, gain = 0.9): number {
    void kind;
    return this.play('detector-destroyed', gain);
  }

  /** 停止全部一次性音效（切后台 / 关闭音效 / 重开） */
  stopAll(): void {
    for (const src of this.oneShots) {
      try {
        src.stop();
      } catch {
        // 已经停止
      }
    }
    this.oneShots.clear();
    this.lastScanAt.clear();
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
export { DETECTOR_AUDIO_CLIP_INFO };