/**
 * 浏览器实时播放封装（Web Audio API）
 *
 * 内部直接复用纯 TypeScript 的 ChassisDriveSynth（与烘焙 WAV 完全同一合成内核），
 * 优先在 AudioWorklet 音频渲染线程中混音所有已激活底盘声部：
 * - 合成与混音不再依赖主线程回调，主线程渲染 / GC 卡顿不会造成音频欠载爆音（杂音）；
 * - 浏览器不支持 AudioWorklet 或模块加载失败时，自动回退到 ScriptProcessorNode 主线程混音（同一混音器实现）；
 * - 每个底盘支持连续行进开关、动作一次性触发、核心共鸣独奏；
 * - 母线 DynamicsCompressor 防爆音 + 平滑增益交叉淡入淡出，无咔哒声。
 */

import type { ChassisActionSound, ChassisMotionState, ChassisSoundId, SynthTelemetry } from './chassisAudio';
import { ChassisVoiceMixer, type ChassisMixerMessage } from './chassisAudioWorklet';
import chassisWorkletUrl from './chassisAudioWorklet.ts?worker&url';

export class ChassisAudioEngine {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private worklet: AudioWorkletNode | null = null;
  private unlockTask: Promise<void> | null = null;
  private workletLoading = false;
  /** AudioWorklet 就绪前暂存的控制消息，就绪后按顺序补发 */
  private readonly pendingMessages: ChassisMixerMessage[] = [];
  private readonly remoteTelemetry = new Map<ChassisSoundId, SynthTelemetry>();
  private mixer: ChassisVoiceMixer | null = null;
  private volume = 0.8;

  get isRunning(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  getAudioTime(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  private now(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  private ensureMixer(): ChassisVoiceMixer {
    if (!this.mixer) {
      this.mixer = new ChassisVoiceMixer(this.ctx ? this.ctx.sampleRate : 44100);
    }
    return this.mixer;
  }

  /** 必须在用户点击等手势中调用，解锁浏览器自动播放限制 */
  async unlock(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx({ latencyHint: 'interactive' });
      this.ctx = ctx;

      const compressor = ctx.createDynamicsCompressor();
      // 更深的阈值 + 更高压缩比：笔记本扬声器 / 耳机遇到低频峰值时也不会破音
      compressor.threshold.value = -20;
      compressor.knee.value = 10;
      compressor.ratio.value = 8;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.2;

      const master = ctx.createGain();
      master.gain.value = this.volume;

      compressor.connect(master);
      master.connect(ctx.destination);
      this.compressor = compressor;
      this.masterGain = master;

      this.unlockTask = this.setupRenderer(ctx, compressor);
    }
    if (this.unlockTask) await this.unlockTask;
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
  }

  /** 优先创建 AudioWorklet 渲染节点；不可用或加载失败时回退到 ScriptProcessorNode */
  private async setupRenderer(ctx: AudioContext, compressor: DynamicsCompressorNode): Promise<void> {
    const workletApi = ctx.audioWorklet;
    if (workletApi && typeof AudioWorkletNode !== 'undefined') {
      this.workletLoading = true;
      try {
        await workletApi.addModule(chassisWorkletUrl);
        if (this.ctx !== ctx) return;
        const node = new AudioWorkletNode(ctx, 'tank-chassis-audio', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        node.port.onmessage = (ev: MessageEvent) => this.onWorkletMessage(ev.data);
        node.connect(compressor);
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
    this.setupScriptProcessor(ctx, compressor);
  }

  private setupScriptProcessor(ctx: AudioContext, compressor: DynamicsCompressorNode): void {
    // 共享混音器：所有 ChassisDriveSynth 在此汇总（复用预分配缓冲避免音频回调内 GC）
    const processor = ctx.createScriptProcessor(1024, 0, 2);
    processor.onaudioprocess = (event) => {
      const outL = event.outputBuffer.getChannelData(0);
      const outR = event.outputBuffer.getChannelData(1);
      outL.fill(0);
      outR.fill(0);
      this.ensureMixer().renderBlock(outL, outR, ctx.currentTime);
    };
    processor.connect(compressor);
    this.processor = processor;
  }

  private onWorkletMessage(data: unknown): void {
    if (!data || typeof data !== 'object') return;
    const msg = data as { type?: string; id?: ChassisSoundId; telemetry?: SynthTelemetry };
    if (msg.type === 'telemetry' && msg.id && msg.telemetry) {
      this.remoteTelemetry.set(msg.id, msg.telemetry);
    }
  }

  /** 统一分发控制消息：本地混音器同步状态（供遥测回退与回退路径渲染），音频线程可用时同时下发 */
  private dispatch(msg: ChassisMixerMessage): void {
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

  /** 设置连续行进开关及实时运动参数 */
  setDrive(id: ChassisSoundId, on: boolean, state?: Partial<ChassisMotionState>): void {
    this.dispatch({ type: 'setDrive', id, on, state });
  }

  /** 更新连续运动参数（不主动开启声音，除非已在行进/锁存怠速） */
  setMotionState(id: ChassisSoundId, state: Partial<ChassisMotionState>): void {
    this.dispatch({ type: 'setMotionState', id, state });
  }

  /** 核心共鸣独奏开关（打开即可直接听核心共振声部，拖动核心规格最直观） */
  setCoreSolo(id: ChassisSoundId, solo: boolean): void {
    this.dispatch({ type: 'setCoreSolo', id, solo });
  }

  isCoreSolo(id: ChassisSoundId): boolean {
    return this.ensureMixer().isCoreSolo(id);
  }

  isDriveOn(id: ChassisSoundId): boolean {
    return this.ensureMixer().isDriveOn(id);
  }

  /** 触发一次性动作声音（不依赖行进循环是否开启） */
  trigger(id: ChassisSoundId, action: ChassisActionSound, direction = 1, stateOverride?: Partial<ChassisMotionState>): void {
    this.dispatch({ type: 'trigger', id, action, direction, stateOverride });
  }

  /** 实时遥测（驱动画布动画与声音同步） */
  getTelemetry(id: ChassisSoundId): SynthTelemetry | null {
    if (this.worklet) {
      return this.remoteTelemetry.get(id) ?? this.ensureMixer().getTelemetry(id);
    }
    return this.ensureMixer().getTelemetry(id);
  }

  /** 停止全部声音（false = 惯性熄火自然尾音，true = 立即静音） */
  stopAll(immediate = false): void {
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
    this.remoteTelemetry.clear();
    this.mixer = null;
  }
}
