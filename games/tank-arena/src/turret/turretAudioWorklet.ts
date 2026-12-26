/**
 * 炮塔实时音频 AudioWorklet 处理器（方向机转动 + 换弹混音运行在音频渲染线程）
 *
 * 背景：此前实时合成跑在主线程的 ScriptProcessorNode 回调里，主线程一旦被画面渲染 / 回收 / 切图卡住，
 * 回调就会错过 21ms 的缓冲区期限，输出出现欠载爆音（玩家听到的杂音）。
 * 现在把同一套 TurretTraverseSynth + TurretReloadSynth 混音逻辑放进 AudioWorkletProcessor：
 * - 仍按 1024 采样一块渲染（与 ScriptProcessorNode 相同的分块与增益平滑系数，音色与响度完全不变）；
 * - process() 每次只需把已渲染好的块按 128 采样渲染量子切片输出，主线程卡顿不再影响音频；
 * - 每渲染完一块把各炮台遥测回传主线程，供试听页动画与状态显示使用。
 *
 * 本文件同时导出 TurretVoiceMixer：主线程在 AudioWorklet 不可用时回退到 ScriptProcessorNode，
 * 两条路径共用同一混音实现，保证声音一致。
 *
 * 模块边界：只引用本目录（src/turret/）的 spec / turretAudio / turretReloadAudio，不引用底盘、武器或桥接目录。
 */

import type { TurretSpecifics } from './spec';
import {
  TurretTraverseSynth,
  type TurretTraverseTelemetry,
} from './turretAudio';
import {
  TurretReloadSynth,
  type TurretReloadInput,
  type TurretReloadTelemetry,
} from './turretReloadAudio';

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

/**
 * 方向机转动声相对换弹声的混音增益：
 * 转动声只保留很轻微的细节音量（安静环境下能听到，正常行驶/交火时不会盖过底盘发动机声）；
 * 换弹（闭锁提示音）保持原始音量，确保装填完成提示清晰可辨。
 */
const TRAVERSE_LAYER_GAIN = 0.08;

function createTraverseSynth(spec: TurretSpecifics, powerPU: number, sampleRateValue: number): TurretTraverseSynth {
  const synth = new TurretTraverseSynth(spec, { powerPU, sampleRate: sampleRateValue });
  synth.setMasterGain(TRAVERSE_LAYER_GAIN);
  return synth;
}

interface TurretVoiceSlot {
  synth: TurretTraverseSynth;
  reloadSynth: TurretReloadSynth;
  lastReloadInput: TurretReloadInput;
  gain: number;
  muted: boolean;
  tailUntil: number;
}

/** 主线程 → 音频线程的控制消息（与 TurretAudioPlayer 的方法一一对应） */
export type TurretMixerMessage =
  | { type: 'upsertVoice'; key: string; spec: TurretSpecifics; powerPU: number }
  | { type: 'triggerReload'; key: string; specOrReloadTime?: (TurretSpecifics & TurretReloadInput) | number }
  | { type: 'stopReload'; key: string }
  | { type: 'setTargetOmega'; key: string; omega: number }
  | { type: 'setPowerPU'; key: string; powerPU: number }
  | { type: 'removeVoice'; key: string }
  | { type: 'stopAll'; immediate: boolean };

/** 音频线程 → 主线程的遥测回传 */
export interface TurretTelemetryMessage {
  type: 'telemetry';
  key: string;
  traverse: TurretTraverseTelemetry;
  reload: TurretReloadTelemetry;
}

export class TurretVoiceMixer {
  readonly sampleRate: number;
  private readonly slots = new Map<string, TurretVoiceSlot>();
  private readonly bufL = new Float32Array(RENDER_BLOCK);
  private readonly bufR = new Float32Array(RENDER_BLOCK);
  private readonly relL = new Float32Array(RENDER_BLOCK);
  private readonly relR = new Float32Array(RENDER_BLOCK);

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
  }

  private createSlot(spec: TurretSpecifics, powerPU: number): TurretVoiceSlot {
    return {
      synth: createTraverseSynth(spec, powerPU, this.sampleRate),
      reloadSynth: new TurretReloadSynth(spec, this.sampleRate),
      lastReloadInput: { ...spec },
      gain: 0,
      muted: false,
      tailUntil: 0,
    };
  }

  /** 处理一条控制消息；triggerReload 返回是否真正触发（换弹进行中重复调用会被忽略并返回 false） */
  handleMessage(msg: TurretMixerMessage, now: number): boolean {
    switch (msg.type) {
      case 'upsertVoice': {
        let slot = this.slots.get(msg.key);
        if (!slot) {
          slot = this.createSlot(msg.spec, msg.powerPU);
          this.slots.set(msg.key, slot);
        } else {
          slot.synth.setSpec(msg.spec);
          slot.synth.setPowerPU(msg.powerPU);
          slot.reloadSynth.setSpec(msg.spec);
          slot.lastReloadInput = { ...slot.lastReloadInput, ...msg.spec };
          slot.muted = false;
        }
        return true;
      }
      case 'triggerReload': {
        let slot = this.slots.get(msg.key);
        if (!slot) {
          const baseSpec: TurretSpecifics =
            typeof msg.specOrReloadTime === 'object'
              ? { ...msg.specOrReloadTime, id: msg.specOrReloadTime.id ?? msg.key, mass: msg.specOrReloadTime.mass ?? 3.2 }
              : { id: msg.key, mass: 3.2 };
          slot = this.createSlot(baseSpec, 0.6);
          this.slots.set(msg.key, slot);
        }

        let reloadOverride: number | undefined;
        if (typeof msg.specOrReloadTime === 'number') {
          reloadOverride = msg.specOrReloadTime;
        } else if (msg.specOrReloadTime && typeof msg.specOrReloadTime === 'object') {
          slot.lastReloadInput = { ...slot.lastReloadInput, ...msg.specOrReloadTime };
          slot.reloadSynth.setSpec(slot.lastReloadInput);
          if (msg.specOrReloadTime.reloadTime !== undefined) reloadOverride = msg.specOrReloadTime.reloadTime;
        }

        const ok = slot.reloadSynth.startReload(reloadOverride);
        if (ok) {
          slot.muted = false;
          const tel = slot.reloadSynth.getTelemetry();
          slot.tailUntil = now + tel.reloadTime + 1.0;
        }
        return ok;
      }
      case 'stopReload': {
        this.slots.get(msg.key)?.reloadSynth.stopReload();
        return true;
      }
      case 'setTargetOmega': {
        const slot = this.slots.get(msg.key);
        if (slot) {
          slot.synth.setTargetOmega(msg.omega);
          slot.muted = false;
        }
        return true;
      }
      case 'setPowerPU': {
        this.slots.get(msg.key)?.synth.setPowerPU(msg.powerPU);
        return true;
      }
      case 'removeVoice': {
        const slot = this.slots.get(msg.key);
        if (slot) {
          slot.muted = true;
          slot.synth.setTargetOmega(0);
          slot.reloadSynth.stopReload();
          slot.tailUntil = now + 0.5;
        }
        return true;
      }
      case 'stopAll': {
        for (const slot of this.slots.values()) {
          slot.synth.setTargetOmega(0);
          slot.synth.reset();
          slot.reloadSynth.stopReload();
          slot.muted = true;
          slot.tailUntil = msg.immediate ? now : now + 0.05;
          if (msg.immediate) slot.gain = 0;
        }
        return true;
      }
    }
  }

  getTelemetry(key: string): TurretTraverseTelemetry | null {
    return this.slots.get(key)?.synth.getTelemetry() ?? null;
  }

  getReloadTelemetry(key: string): TurretReloadTelemetry | null {
    return this.slots.get(key)?.reloadSynth.getTelemetry() ?? null;
  }

  telemetryEntries(): TurretTelemetryMessage[] {
    const out: TurretTelemetryMessage[] = [];
    for (const [key, slot] of this.slots) {
      out.push({
        type: 'telemetry',
        key,
        traverse: slot.synth.getTelemetry(),
        reload: slot.reloadSynth.getTelemetry(),
      });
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
    const relL = this.relL;
    const relR = this.relR;

    for (const slot of this.slots.values()) {
      const tel = slot.synth.getTelemetry();
      const relTel = slot.reloadSynth.getTelemetry();
      if (Math.abs(tel.omega) > 0.01 || tel.powered) {
        slot.tailUntil = now + 0.7;
      }
      if (relTel.isReloading) {
        slot.tailUntil = now + 0.6;
      }
      const active = !slot.muted && (now < slot.tailUntil || slot.gain > 0.001);
      if (!active && slot.gain <= 0.0001) {
        slot.gain = 0;
        continue;
      }

      bufL.fill(0, 0, n);
      bufR.fill(0, 0, n);
      slot.synth.processBlock(bufL, bufR, 0, n);

      // 换弹音效独立合成后与方向机转动声音线性叠加（换弹中转动炮塔也清晰可辨）
      if (relTel.isReloading || now < slot.tailUntil) {
        relL.fill(0, 0, n);
        relR.fill(0, 0, n);
        slot.reloadSynth.processBlock(relL, relR, 0, n);
        for (let i = 0; i < n; i++) {
          bufL[i] += relL[i];
          bufR[i] += relR[i];
        }
      }

      const g0 = slot.gain;
      const g1 = slot.muted ? 0 : g0 + (1 - g0) * 0.3;
      for (let i = 0; i < n; i++) {
        const g = g0 + (g1 - g0) * (i / n);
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
  class TankTurretAudioProcessor extends AudioWorkletProcessor {
    private readonly mixer: TurretVoiceMixer;
    private readonly chunkL = new Float32Array(RENDER_BLOCK);
    private readonly chunkR = new Float32Array(RENDER_BLOCK);
    private pos = RENDER_BLOCK;
    private avail = 0;

    constructor() {
      super();
      this.mixer = new TurretVoiceMixer(sampleRate);
      this.port.onmessage = (ev: MessageEvent<TurretMixerMessage>) => {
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
          for (const msg of this.mixer.telemetryEntries()) {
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

  registerProcessor('tank-turret-audio', TankTurretAudioProcessor);
}
