/**
 * 底盘实时音频 AudioWorklet 处理器（混音与合成运行在音频渲染线程）
 *
 * 背景：此前实时合成跑在主线程的 ScriptProcessorNode 回调里，主线程一旦被画面渲染 / 回收 / 切图卡住，
 * 回调就会错过 21ms 的缓冲区期限，输出出现欠载爆音（玩家听到的杂音）。
 * 现在把同一套 ChassisDriveSynth 混音逻辑放进 AudioWorkletProcessor：
 * - 仍按 1024 采样一块渲染（与 ScriptProcessorNode 相同的分块与增益平滑系数，音色与响度完全不变）；
 * - process() 每次只需把已渲染好的块按 128 采样渲染量子切片输出，主线程卡顿不再影响音频；
 * - 每渲染完一块把各声部遥测回传主线程，供试听页动画使用。
 *
 * 本文件同时导出 ChassisVoiceMixer：主线程在 AudioWorklet 不可用时回退到 ScriptProcessorNode，
 * 两条路径共用同一混音实现，保证声音一致。
 */

import {
  CHASSIS_SOUND_SPECS,
  ChassisDriveSynth,
  type ChassisActionSound,
  type ChassisMotionState,
  type ChassisSoundId,
  type SynthTelemetry,
} from './chassisAudio';

/* AudioWorkletGlobalScope 全局声明（TypeScript DOM lib 未包含） */
declare const sampleRate: number;
declare const currentTime: number;
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: AudioWorkletNodeOptions);
}

/** 音频渲染块大小（与原先 ScriptProcessorNode 的 1024 缓冲保持一致） */
const RENDER_BLOCK = 1024;

interface VoiceSlot {
  synth: ChassisDriveSynth;
  driveOn: boolean;
  coreSolo: boolean;
  /** 启动后保持怠速运转，直到显式停车或停止 */
  latchedRunning: boolean;
  audibleUntil: number;
  gain: number;
  lastState: ChassisMotionState;
}

/** 主线程 → 音频线程的控制消息（与 ChassisAudioEngine 的方法一一对应） */
export type ChassisMixerMessage =
  | { type: 'setDrive'; id: ChassisSoundId; on: boolean; state?: Partial<ChassisMotionState> }
  | { type: 'setMotionState'; id: ChassisSoundId; state: Partial<ChassisMotionState> }
  | { type: 'setCoreSolo'; id: ChassisSoundId; solo: boolean }
  | {
      type: 'trigger';
      id: ChassisSoundId;
      action: ChassisActionSound;
      direction: number;
      stateOverride?: Partial<ChassisMotionState>;
    }
  | { type: 'stopAll'; immediate: boolean };

/** 音频线程 → 主线程的遥测回传 */
export interface ChassisTelemetryMessage {
  type: 'telemetry';
  id: ChassisSoundId;
  telemetry: SynthTelemetry;
}

export class ChassisVoiceMixer {
  readonly sampleRate: number;
  private readonly slots = new Map<ChassisSoundId, VoiceSlot>();
  private readonly bufL = new Float32Array(RENDER_BLOCK);
  private readonly bufR = new Float32Array(RENDER_BLOCK);

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
  }

  private ensureSlot(id: ChassisSoundId): VoiceSlot {
    let slot = this.slots.get(id);
    if (!slot) {
      const spec = CHASSIS_SOUND_SPECS[id];
      const state: ChassisMotionState = {
        running: false,
        throttle: 0.2,
        speed: 0,
        turn: 0,
        coreSpec: spec.peakCoreSpec,
        armorLevel: 0,
      };
      slot = {
        synth: new ChassisDriveSynth(id, this.sampleRate, state),
        driveOn: false,
        coreSolo: false,
        latchedRunning: false,
        audibleUntil: 0,
        gain: 0,
        lastState: state,
      };
      this.slots.set(id, slot);
    }
    return slot;
  }

  private applyLayers(slot: VoiceSlot): void {
    if (slot.coreSolo) {
      slot.synth.setLayers({ engine: false, motion: false, core: true });
    } else {
      slot.synth.setLayers({ engine: true, motion: true, core: true });
    }
  }

  /** 处理一条控制消息（AudioWorklet 音频线程与主线程回退路径共用同一入口） */
  handleMessage(msg: ChassisMixerMessage, now: number): void {
    switch (msg.type) {
      case 'setDrive': {
        const slot = this.ensureSlot(msg.id);
        slot.driveOn = msg.on;
        if (msg.state) slot.lastState = { ...slot.lastState, ...msg.state };
        slot.synth.setState({ ...slot.lastState, running: msg.on || slot.latchedRunning });
        this.applyLayers(slot);
        if (msg.on) {
          slot.audibleUntil = Infinity;
        } else if (!Number.isFinite(slot.audibleUntil)) {
          slot.audibleUntil = now + 1.5;
        }
        break;
      }
      case 'setMotionState': {
        const slot = this.ensureSlot(msg.id);
        slot.lastState = { ...slot.lastState, ...msg.state };
        const merged = { ...slot.lastState, ...msg.state };
        if (msg.state.running === false) {
          slot.latchedRunning = false;
          slot.synth.setState(merged);
          break;
        }
        const running = slot.driveOn || slot.latchedRunning ? true : undefined;
        slot.synth.setState(running !== undefined ? { ...merged, running } : merged);
        break;
      }
      case 'setCoreSolo': {
        const slot = this.ensureSlot(msg.id);
        slot.coreSolo = msg.solo;
        this.applyLayers(slot);
        if (msg.solo) {
          slot.synth.setState({ coreSpec: slot.lastState.coreSpec });
        }
        break;
      }
      case 'trigger': {
        const slot = this.ensureSlot(msg.id);
        if (msg.stateOverride) {
          slot.lastState = { ...slot.lastState, ...msg.stateOverride };
        }
        const spec = CHASSIS_SOUND_SPECS[msg.id];
        const dur = spec.actionDurations[msg.action];

        if (msg.action === 'start') {
          slot.latchedRunning = true;
          slot.synth.setState({
            ...slot.lastState,
            speed: slot.driveOn ? slot.lastState.speed : 0,
            throttle: slot.driveOn ? slot.lastState.throttle : 0.15,
            running: true,
          });
        } else if (msg.action === 'stop') {
          slot.latchedRunning = false;
          slot.driveOn = false;
          // 停车后滑行一段再完全停住（与原熄火曲线一致）
          slot.synth.setState({ ...slot.lastState, running: false, throttle: 0 });
        } else if (msg.action === 'pivot') {
          if (!slot.driveOn) {
            // 原地转向期间需要动力源与行进层工作
            slot.synth.setLayers({ engine: true, motion: true, core: true });
            slot.synth.setState({ ...slot.lastState, speed: 0, running: true });
          }
        } else if (msg.action === 'bump' || msg.action === 'shift') {
          // 冲击 / 换挡瞬态由 FxBus 直接输出；若引擎在转则保留引擎底声
          slot.synth.setState({
            ...slot.lastState,
            running: slot.driveOn || slot.latchedRunning || slot.synth.getTelemetry().rpm > 0.05,
          });
        }

        slot.synth.triggerAction(msg.action, msg.direction);
        slot.audibleUntil = now + dur + 0.6;
        break;
      }
      case 'stopAll': {
        for (const slot of this.slots.values()) {
          slot.driveOn = false;
          slot.coreSolo = false;
          slot.latchedRunning = false;
          this.applyLayers(slot);
          slot.synth.setState({ running: false, speed: 0, throttle: 0, turn: 0 });
          slot.audibleUntil = msg.immediate ? now : now + 1.8;
          if (msg.immediate) slot.gain = 0;
        }
        break;
      }
    }
  }

  isCoreSolo(id: ChassisSoundId): boolean {
    return this.slots.get(id)?.coreSolo ?? false;
  }

  isDriveOn(id: ChassisSoundId): boolean {
    return this.slots.get(id)?.driveOn ?? false;
  }

  getTelemetry(id: ChassisSoundId): SynthTelemetry | null {
    const slot = this.slots.get(id);
    return slot ? slot.synth.getTelemetry() : null;
  }

  telemetryEntries(): Array<{ id: ChassisSoundId; telemetry: SynthTelemetry }> {
    const out: Array<{ id: ChassisSoundId; telemetry: SynthTelemetry }> = [];
    for (const [id, slot] of this.slots) {
      out.push({ id, telemetry: slot.synth.getTelemetry() });
    }
    return out;
  }

  /**
   * 渲染一个混音块到 outL / outR（调用方需先把 outL / outR 清零）。
   * 分块大小、增益插值与原先 onaudioprocess 完全一致，保证听感不变。
   */
  renderBlock(outL: Float32Array, outR: Float32Array, now: number): void {
    const n = Math.min(outL.length, RENDER_BLOCK);
    const bufL = this.bufL;
    const bufR = this.bufR;

    for (const slot of this.slots.values()) {
      // 转向独奏/演示结束后，若不再驱动且非锁存怠速，则自然断油
      if (!slot.driveOn && !slot.coreSolo && !slot.latchedRunning && now > slot.audibleUntil) {
        slot.synth.setState({ running: false, speed: 0, throttle: 0, turn: 0 });
      }

      const active =
        slot.driveOn ||
        slot.coreSolo ||
        slot.latchedRunning ||
        now < slot.audibleUntil ||
        slot.gain > 0.0005;

      const targetGain = active ? 1 : 0;
      if (!active && slot.gain <= 0.0001) {
        slot.gain = 0;
        continue;
      }

      bufL.fill(0, 0, n);
      bufR.fill(0, 0, n);
      slot.synth.processBlock(bufL, bufR, 0, n);

      // 块内线性插值增益，杜绝拉链噪声
      const g0 = slot.gain;
      const g1 = g0 + (targetGain - g0) * 0.25;
      for (let i = 0; i < n; i++) {
        const w = i / n;
        const g = g0 * (1 - w) + g1 * w;
        outL[i] += bufL[i] * g;
        outR[i] += bufR[i] * g;
      }
      slot.gain = g1;
    }
  }
}

/* ───────────────────────── AudioWorklet 处理器 ───────────────────────── */

// 仅在 AudioWorkletGlobalScope 中注册处理器；主线程 import 本模块时条件不成立，不会执行。
if (typeof registerProcessor === 'function') {
  class TankChassisAudioProcessor extends AudioWorkletProcessor {
    private readonly mixer: ChassisVoiceMixer;
    private readonly chunkL = new Float32Array(RENDER_BLOCK);
    private readonly chunkR = new Float32Array(RENDER_BLOCK);
    private pos = RENDER_BLOCK;
    private avail = 0;

    constructor() {
      super();
      this.mixer = new ChassisVoiceMixer(sampleRate);
      this.port.onmessage = (ev: MessageEvent<ChassisMixerMessage>) => {
        this.mixer.handleMessage(ev.data, currentTime);
      };
    }

    process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
      const out = outputs[0];
      if (!out || out.length === 0) return true;
      const outL = out[0];
      const outR = out.length > 1 ? out[1] : out[0];
      const frames = outL.length;
      let filled = 0;

      while (filled < frames) {
        if (this.avail === 0) {
          this.chunkL.fill(0);
          this.chunkR.fill(0);
          this.mixer.renderBlock(this.chunkL, this.chunkR, currentTime);
          this.pos = 0;
          this.avail = RENDER_BLOCK;
          for (const entry of this.mixer.telemetryEntries()) {
            const msg: ChassisTelemetryMessage = { type: 'telemetry', id: entry.id, telemetry: entry.telemetry };
            this.port.postMessage(msg);
          }
        }
        const take = Math.min(frames - filled, this.avail);
        outL.set(this.chunkL.subarray(this.pos, this.pos + take), filled);
        if (outR !== outL) outR.set(this.chunkR.subarray(this.pos, this.pos + take), filled);
        this.pos += take;
        this.avail -= take;
        filled += take;
      }
      return true;
    }
  }

  registerProcessor('tank-chassis-audio', TankChassisAudioProcessor);
}
