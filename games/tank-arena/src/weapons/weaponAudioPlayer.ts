/**
 * 武器开火/装填声音浏览器实时播放封装（Web Audio API）
 *
 * 属于武器专属模块（src/weapons/）：只引用本目录的 catalog 与 weaponAudio，
 * 不 import 任何底盘、炮塔或桥接模块。
 * 内部复用 WeaponFireSynth（与烘焙 WAV 完全同源），优先在 AudioWorklet 音频渲染线程中混音：
 * - 合成与混音不再依赖主线程回调，主线程渲染 / GC 卡顿不会造成音频欠载爆音（杂音）；
 * - 浏览器不支持 AudioWorklet 或模块加载失败时，自动回退到 ScriptProcessorNode 主线程混音（同一混音器实现）。
 */

import type { WeaponKind } from './types';
import type { WeaponFireTelemetry } from './weaponAudio';
import { WeaponVoiceMixer, type WeaponMixerMessage } from './weaponAudioWorklet';
import weaponWorkletUrl from './weaponAudioWorklet.ts?worker&url';

export class WeaponAudioPlayer {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private worklet: AudioWorkletNode | null = null;
  private unlockTask: Promise<void> | null = null;
  private workletLoading = false;
  /** AudioWorklet 就绪前暂存的控制消息，就绪后按顺序补发 */
  private readonly pendingMessages: WeaponMixerMessage[] = [];
  private readonly remoteTelemetry = new Map<WeaponKind, WeaponFireTelemetry>();
  private mixer: WeaponVoiceMixer | null = null;
  private volume = 0.85;

  get isRunning(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  private now(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  private ensureMixer(): WeaponVoiceMixer {
    if (!this.mixer) {
      this.mixer = new WeaponVoiceMixer(this.ctx ? this.ctx.sampleRate : 44100);
    }
    return this.mixer;
  }

  /** 在用户手势中调用以解锁浏览器声音 */
  async unlock(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx({ latencyHint: 'interactive' });
      this.ctx = ctx;

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -12;
      comp.knee.value = 12;
      comp.ratio.value = 4;
      comp.attack.value = 0.003;
      comp.release.value = 0.14;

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
        await workletApi.addModule(weaponWorkletUrl);
        if (this.ctx !== ctx) return;
        const node = new AudioWorkletNode(ctx, 'tank-weapon-audio', {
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
    const msg = data as { type?: string; id?: WeaponKind; telemetry?: WeaponFireTelemetry };
    if (msg.type === 'telemetry' && msg.id && msg.telemetry) {
      this.remoteTelemetry.set(msg.id, msg.telemetry);
    }
  }

  /** 统一分发控制消息：本地混音器同步状态（供遥测回退与回退路径渲染），音频线程可用时同时下发 */
  private dispatch(msg: WeaponMixerMessage): void {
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

  /** 立即单发开火（返回是否成功击发；若未装填中则自动开始装填流程） */
  fireOnce(id: WeaponKind): boolean {
    if (this.worklet) {
      const tel = this.getTelemetry(id);
      const ok = !tel || (!tel.isReloading && tel.cooldownRemaining <= 0 && tel.ammo > 0);
      this.dispatch({ type: 'fireOnce', id });
      return ok;
    }
    return this.ensureMixer().handleMessage({ type: 'fireOnce', id }, this.now());
  }

  /** 按住 / 松开扳机连续射击 */
  setTriggerHeld(id: WeaponKind, held: boolean): void {
    this.dispatch({ type: 'setTriggerHeld', id, held });
  }

  isTriggerHeld(id: WeaponKind): boolean {
    return this.getTelemetry(id)?.triggerHeld ?? false;
  }

  /** 手动装填 */
  startReload(id: WeaponKind): boolean {
    if (this.worklet) {
      const tel = this.getTelemetry(id);
      if (tel && (tel.isReloading || tel.ammo >= tel.magazineSize)) return false;
      this.dispatch({ type: 'startReload', id });
      return true;
    }
    return this.ensureMixer().handleMessage({ type: 'startReload', id }, this.now());
  }

  /** 重置该武器（立即静音并补满弹药） */
  resetWeapon(id: WeaponKind): void {
    this.dispatch({ type: 'resetWeapon', id });
  }

  getTelemetry(id: WeaponKind): WeaponFireTelemetry | null {
    if (this.worklet) {
      return this.remoteTelemetry.get(id) ?? this.ensureMixer().getTelemetry(id);
    }
    return this.ensureMixer().getTelemetry(id);
  }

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
