/**
 * 炮塔方向机转动声音浏览器实时播放封装（Web Audio API）
 *
 * 属于炮台专属模块（src/turret/）：只引用本目录的 spec、turretAudio 与 turretReloadAudio，
 * 不 import 任何底盘、武器或桥接模块。
 * 外部（如桥接层或界面组装层）传入炮塔特异性与功率 PU 数值，并实时设置目标角速度即可驱动声音。
 *
 * 优先在 AudioWorklet 音频渲染线程中混音（主线程渲染 / GC 卡顿不会造成音频欠载爆音）；
 * 浏览器不支持 AudioWorklet 或模块加载失败时，自动回退到 ScriptProcessorNode 主线程混音（同一混音器实现）。
 */

import type { TurretSpecifics } from './spec';
import type { TurretTraverseTelemetry } from './turretAudio';
import type { TurretReloadInput, TurretReloadTelemetry } from './turretReloadAudio';
import { TurretVoiceMixer, type TurretMixerMessage, type TurretTelemetryMessage } from './turretAudioWorklet';
import turretWorkletUrl from './turretAudioWorklet.ts?worker&url';

/** 换弹提示短音：lock = 闭锁落座，tick = 装填节拍棘轮咔哒 */
export type TurretReloadCueKind = 'lock' | 'tick';

export class TurretAudioPlayer {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private worklet: AudioWorkletNode | null = null;
  private unlockTask: Promise<void> | null = null;
  private workletLoading = false;
  /** AudioWorklet 就绪前暂存的控制消息，就绪后按顺序补发 */
  private readonly pendingMessages: TurretMixerMessage[] = [];
  private readonly remoteTraverse = new Map<string, TurretTraverseTelemetry>();
  private readonly remoteReload = new Map<string, TurretReloadTelemetry>();
  /**
   * 音频线程模式下的换弹占位：triggerReload 需要同步返回“是否接受”，
   * 而音频线程只能异步回传遥测，这里记录最早清理时间与兜底过期时间，遥测回传 isReloading=false 后清除。
   */
  private readonly localReloading = new Map<string, { earliestClear: number; expires: number }>();
  private mixer: TurretVoiceMixer | null = null;
  private volume = 0.85;
  /** 短提示音复用的白噪声缓冲（金属瞬态刷，按采样率缓存） */
  private cueNoiseBuffer: AudioBuffer | null = null;

  get isRunning(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  private now(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  private nowMs(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  private ensureMixer(): TurretVoiceMixer {
    if (!this.mixer) {
      this.mixer = new TurretVoiceMixer(this.ctx ? this.ctx.sampleRate : 44100);
    }
    return this.mixer;
  }

  async unlock(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx({ latencyHint: 'interactive' });
      this.ctx = ctx;

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 12;
      comp.ratio.value = 3.5;
      comp.attack.value = 0.005;
      comp.release.value = 0.16;

      const master = ctx.createGain();
      master.gain.value = this.volume;
      comp.connect(master);
      master.connect(ctx.destination);
      this.compressor = comp;
      this.masterGain = master;

      this.unlockTask = this.setupRenderer(ctx, comp);
    }
    if (this.unlockTask) await this.unlockTask;
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
  }

  /** 优先创建 AudioWorklet 渲染节点；不可用或加载失败时回退到 ScriptProcessorNode */
  private async setupRenderer(ctx: AudioContext, comp: DynamicsCompressorNode): Promise<void> {
    const workletApi = ctx.audioWorklet;
    if (workletApi && typeof AudioWorkletNode !== 'undefined') {
      this.workletLoading = true;
      try {
        await workletApi.addModule(turretWorkletUrl);
        if (this.ctx !== ctx) return;
        const node = new AudioWorkletNode(ctx, 'tank-turret-audio', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        node.port.onmessage = (ev: MessageEvent) => this.onWorkletMessage(ev.data);
        node.connect(comp);
        this.worklet = node;
        this.workletLoading = false;
        for (const msg of this.pendingMessages) node.port.postMessage(msg);
        this.pendingMessages.length = 0;
        return;
      } catch {
        this.workletLoading = false;
        this.pendingMessages.length = 0;
        // 加载失败时回退到主线程 ScriptProcessorNode
      }
    }
    this.setupScriptProcessor(ctx, comp);
  }

  private setupScriptProcessor(ctx: AudioContext, comp: DynamicsCompressorNode): void {
    const proc = ctx.createScriptProcessor(1024, 0, 2);
    proc.onaudioprocess = (e) => {
      const outL = e.outputBuffer.getChannelData(0);
      const outR = e.outputBuffer.getChannelData(1);
      outL.fill(0);
      outR.fill(0);
      this.ensureMixer().renderBlock(outL, outR, ctx.currentTime);
    };
    proc.connect(comp);
    this.processor = proc;
  }

  private onWorkletMessage(data: unknown): void {
    if (!data || typeof data !== 'object') return;
    const msg = data as Partial<TurretTelemetryMessage> & { type?: string };
    if (msg.type !== 'telemetry' || !msg.key || !msg.traverse || !msg.reload) return;
    this.remoteTraverse.set(msg.key, msg.traverse);
    this.remoteReload.set(msg.key, msg.reload);
    if (!msg.reload.isReloading) {
      const entry = this.localReloading.get(msg.key);
      if (entry && this.nowMs() >= entry.earliestClear) {
        this.localReloading.delete(msg.key);
      }
    }
  }

  /** 统一分发控制消息：本地混音器同步状态（供遥测回退与回退路径渲染），音频线程可用时同时下发 */
  private dispatch(msg: TurretMixerMessage): void {
    this.ensureMixer().handleMessage(msg, this.now());
    if (this.worklet) {
      this.worklet.port.postMessage(msg);
    } else if (this.workletLoading) {
      this.pendingMessages.push(msg);
    }
  }

  setMasterVolume(value: number): void {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
    }
  }

  /** 创建或更新一个炮塔声音实例（key 由调用方指定，例如炮位编号或武器 ID） */
  upsertVoice(key: string, spec: TurretSpecifics, powerPU = 0.6): void {
    this.dispatch({ type: 'upsertVoice', key, spec, powerPU });
  }

  /**
   * 触发指定炮台的换弹音效（可随时叠加在转动声音上）。
   * - 不传参数时，使用 upsertVoice 注册的炮台 reloadTime / magazineSize；
   * - 传对象可覆盖 reloadTime / magazineSize / mass 或指定 TurretSpecifics；
   * - 传数字则仅覆盖本次换弹时长 reloadTime。
   * 正在换弹中时重复调用会被忽略并返回 false（防止同一换弹重复叠音）。
   */
  triggerReload(key: string, specOrReloadTime?: (TurretSpecifics & TurretReloadInput) | number): boolean {
    if (this.worklet) {
      const nowMs = this.nowMs();
      const entry = this.localReloading.get(key);
      if (entry) {
        if (nowMs < entry.expires) return false;
        this.localReloading.delete(key);
      }
      this.dispatch({ type: 'triggerReload', key, specOrReloadTime });
      this.localReloading.set(key, { earliestClear: nowMs + 80, expires: nowMs + 8000 });
      return true;
    }
    return this.ensureMixer().handleMessage({ type: 'triggerReload', key, specOrReloadTime }, this.now());
  }

  stopReload(key: string): void {
    this.localReloading.delete(key);
    this.dispatch({ type: 'stopReload', key });
  }

  /**
   * 换弹提示短音（与现有 TurretReloadSynth 共用同一条压缩 / 主音量链）：
   * - lock：换弹完成的一记“闭锁落座”短金属声，与视觉闭锁闪光同步；
   * - tick：装填进度每 1/4 的极轻棘轮齿咔哒，与换弹环的棘轮齿 / 武器进度弧同步。
   * 只做轻微叠加提示，不替代 triggerReload 的完整换弹长音。
   */
  triggerReloadCue(key: string, cue: TurretReloadCueKind): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const dest = this.compressor ?? this.masterGain;
    if (!dest) return;
    const isLock = cue === 'lock';
    // 以炮位 key 做极小的音高差，多个炮位同时换弹时不至于完全同相
    let hash = 0;
    for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
    const vary = 1 + ((hash % 7) - 3) * 0.012;
    const t0 = ctx.currentTime + 0.004;

    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t0);
    out.gain.exponentialRampToValueAtTime(isLock ? 0.17 : 0.045, t0 + 0.004);
    out.gain.exponentialRampToValueAtTime(0.0001, t0 + (isLock ? 0.2 : 0.05));
    out.connect(dest);

    // 与 turretReloadAudio 闭锁声同族的分音：480/1120/2380/3620 Hz 金属泛音
    const partials = isLock
      ? [
          { f: 480, tau: 0.09, gain: 0.62, type: 'triangle' as OscillatorType },
          { f: 1120, tau: 0.06, gain: 0.42, type: 'triangle' as OscillatorType },
          { f: 2380, tau: 0.04, gain: 0.3, type: 'sine' as OscillatorType },
          { f: 3620, tau: 0.03, gain: 0.18, type: 'sine' as OscillatorType },
        ]
      : [
          { f: 1150, tau: 0.035, gain: 0.55, type: 'square' as OscillatorType },
          { f: 2350, tau: 0.022, gain: 0.28, type: 'sine' as OscillatorType },
        ];
    for (const p of partials) {
      const osc = ctx.createOscillator();
      osc.type = p.type;
      osc.frequency.setValueAtTime(p.f * vary, t0);
      const pg = ctx.createGain();
      pg.gain.setValueAtTime(p.gain, t0);
      pg.gain.exponentialRampToValueAtTime(0.0001, t0 + p.tau);
      osc.connect(pg);
      pg.connect(out);
      osc.start(t0);
      osc.stop(t0 + p.tau + 0.02);
    }

    // 短促宽带噪声刷：给“咔—锵”补上金属瞬态
    const noise = ctx.createBufferSource();
    noise.buffer = this.cueNoise(ctx);
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(isLock ? 0.2 : 0.06, t0);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, t0 + (isLock ? 0.055 : 0.022));
    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.setValueAtTime(isLock ? 900 : 1600, t0);
    noise.connect(highpass);
    highpass.connect(noiseGain);
    noiseGain.connect(out);
    noise.start(t0);
    noise.stop(t0 + (isLock ? 0.07 : 0.03));

    if (isLock) {
      // 低频落座“砰”：与视觉上膛火花/闭锁闪光同一瞬间
      const thump = ctx.createOscillator();
      thump.type = 'sine';
      thump.frequency.setValueAtTime(118 * vary, t0);
      thump.frequency.exponentialRampToValueAtTime(66 * vary, t0 + 0.065);
      const thumpGain = ctx.createGain();
      thumpGain.gain.setValueAtTime(0.14, t0);
      thumpGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);
      thump.connect(thumpGain);
      thumpGain.connect(out);
      thump.start(t0);
      thump.stop(t0 + 0.14);
    }
  }

  private cueNoise(ctx: AudioContext): AudioBuffer {
    if (this.cueNoiseBuffer && this.cueNoiseBuffer.sampleRate === ctx.sampleRate) return this.cueNoiseBuffer;
    const len = Math.max(1, Math.floor(ctx.sampleRate * 0.08));
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 0x9e3779b9;
    for (let i = 0; i < len; i += 1) {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      data[i] = ((((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1) * (1 - i / len);
    }
    this.cueNoiseBuffer = buffer;
    return buffer;
  }

  getReloadTelemetry(key: string): TurretReloadTelemetry | null {
    if (this.worklet) {
      return this.remoteReload.get(key) ?? this.ensureMixer().getReloadTelemetry(key);
    }
    return this.ensureMixer().getReloadTelemetry(key);
  }

  setTargetOmega(key: string, omegaRadS: number): void {
    this.dispatch({ type: 'setTargetOmega', key, omega: omegaRadS });
  }

  setPowerPU(key: string, powerPU: number): void {
    this.dispatch({ type: 'setPowerPU', key, powerPU });
  }

  getTelemetry(key: string): TurretTraverseTelemetry | null {
    if (this.worklet) {
      return this.remoteTraverse.get(key) ?? this.ensureMixer().getTelemetry(key);
    }
    return this.ensureMixer().getTelemetry(key);
  }

  removeVoice(key: string): void {
    this.localReloading.delete(key);
    this.dispatch({ type: 'removeVoice', key });
  }

  stopAll(immediate = false): void {
    this.localReloading.clear();
    this.dispatch({ type: 'stopAll', immediate });
  }

  dispose(): void {
    if (this.worklet) {
      this.worklet.port.onmessage = null;
      this.worklet.disconnect();
      this.worklet = null;
    }
    if (this.processor) {
      this.processor.disconnect();
      this.processor = null;
    }
    if (this.compressor) this.compressor.disconnect();
    if (this.masterGain) this.masterGain.disconnect();
    if (this.ctx) void this.ctx.close();
    this.ctx = null;
    this.compressor = null;
    this.masterGain = null;
    this.unlockTask = null;
    this.workletLoading = false;
    this.pendingMessages.length = 0;
    this.remoteTraverse.clear();
    this.remoteReload.clear();
    this.localReloading.clear();
    this.cueNoiseBuffer = null;
    this.mixer = null;
  }
}
