/**
 * 武器实时音频 AudioWorklet 处理器（混音与合成运行在音频渲染线程）
 *
 * 背景：此前实时合成跑在主线程的 ScriptProcessorNode 回调里，主线程一旦被画面渲染 / 回收 / 切图卡住，
 * 回调就会错过 21ms 的缓冲区期限，输出出现欠载爆音（玩家听到的杂音）。
 * 现在把同一套 WeaponFireSynth 混音逻辑放进 AudioWorkletProcessor：
 * - 仍按 1024 采样一块渲染（与 ScriptProcessorNode 相同的分块与增益平滑系数，音色与响度完全不变）；
 * - process() 每次只需把已渲染好的块按 128 采样渲染量子切片输出，主线程卡顿不再影响音频；
 * - 每渲染完一块把各武器遥测回传主线程，供试听页动画与状态显示使用。
 *
 * 本文件同时导出 WeaponVoiceMixer：主线程在 AudioWorklet 不可用时回退到 ScriptProcessorNode，
 * 两条路径共用同一混音实现，保证声音一致。
 *
 * 模块边界：只引用本目录（src/weapons/）的 catalog 与 weaponAudio，不引用任何外部目录。
 */

import type { WeaponKind } from './types';
import { getWeaponSpec } from './catalog';
import {
  WeaponFireSynth,
  type WeaponFireOptions,
  type WeaponFireTelemetry,
} from './weaponAudio';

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

interface WeaponVoiceSlot {
  synth: WeaponFireSynth;
  gain: number;
  lastShots: number;
  tailUntil: number;
  silenced: boolean;
}

/** 主线程 → 音频线程的控制消息（与 WeaponAudioPlayer 的方法一一对应） */
export type WeaponMixerMessage =
  | { type: 'fireOnce'; id: WeaponKind }
  | { type: 'setTriggerHeld'; id: WeaponKind; held: boolean }
  | { type: 'startReload'; id: WeaponKind }
  | { type: 'resetWeapon'; id: WeaponKind }
  | { type: 'stopAll'; immediate: boolean };

/** 音频线程 → 主线程的遥测回传 */
export interface WeaponTelemetryMessage {
  type: 'telemetry';
  id: WeaponKind;
  telemetry: WeaponFireTelemetry;
}

export class WeaponVoiceMixer {
  readonly sampleRate: number;
  private readonly slots = new Map<WeaponKind, WeaponVoiceSlot>();
  private readonly bufL = new Float32Array(RENDER_BLOCK);
  private readonly bufR = new Float32Array(RENDER_BLOCK);

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
  }

  private ensureSlot(id: WeaponKind, options: WeaponFireOptions = {}): WeaponVoiceSlot {
    let slot = this.slots.get(id);
    if (!slot) {
      slot = {
        synth: new WeaponFireSynth(getWeaponSpec(id), this.sampleRate, options),
        gain: 0,
        lastShots: 0,
        tailUntil: 0,
        silenced: false,
      };
      this.slots.set(id, slot);
    }
    return slot;
  }

  /** 处理一条控制消息；fireOnce / startReload 返回合成器是否接受本次击发 / 装填 */
  handleMessage(msg: WeaponMixerMessage, now: number): boolean {
    switch (msg.type) {
      case 'fireOnce': {
        const slot = this.ensureSlot(msg.id);
        slot.silenced = false;
        const ok = slot.synth.fireOnce();
        slot.tailUntil = now + 3.0;
        return ok;
      }
      case 'setTriggerHeld': {
        const slot = this.ensureSlot(msg.id);
        slot.silenced = false;
        slot.synth.setTriggerHeld(msg.held);
        slot.tailUntil = now + 3.0;
        return true;
      }
      case 'startReload': {
        const slot = this.ensureSlot(msg.id);
        slot.silenced = false;
        const ok = slot.synth.startReload();
        slot.tailUntil = now + slot.synth.getTelemetry().reloadTime + 1;
        return ok;
      }
      case 'resetWeapon': {
        const slot = this.slots.get(msg.id);
        if (!slot) return true;
        slot.synth.reset();
        slot.silenced = true;
        slot.gain = 0;
        slot.tailUntil = 0;
        return true;
      }
      case 'stopAll': {
        for (const slot of this.slots.values()) {
          slot.synth.setTriggerHeld(false);
          slot.synth.reset();
          slot.silenced = true;
          slot.tailUntil = msg.immediate ? now : now + 0.05;
          if (msg.immediate) slot.gain = 0;
        }
        return true;
      }
    }
  }

  isTriggerHeld(id: WeaponKind): boolean {
    return this.slots.get(id)?.synth.getTelemetry().triggerHeld ?? false;
  }

  getTelemetry(id: WeaponKind): WeaponFireTelemetry | null {
    return this.slots.get(id)?.synth.getTelemetry() ?? null;
  }

  telemetryEntries(): Array<{ id: WeaponKind; telemetry: WeaponFireTelemetry }> {
    const out: Array<{ id: WeaponKind; telemetry: WeaponFireTelemetry }> = [];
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
      const tel = slot.synth.getTelemetry();
      // 有射击或装填活动时持续延长尾音窗口，保证混响/机械尾音完整播完
      if (tel.shotsFired !== slot.lastShots || tel.isReloading || tel.triggerHeld) {
        slot.lastShots = tel.shotsFired;
        slot.tailUntil = now + (tel.isReloading ? tel.reloadRemaining + 0.6 : 0.9);
      }

      const audible = !slot.silenced && (tel.triggerHeld || tel.isReloading || now < slot.tailUntil || slot.gain > 0.001);
      if (!audible && slot.gain <= 0.0001) {
        slot.gain = 0;
        continue;
      }

      bufL.fill(0, 0, n);
      bufR.fill(0, 0, n);
      slot.synth.processBlock(bufL, bufR, 0, n);

      const g0 = slot.gain;
      const g1 = slot.silenced ? 0 : g0 + (1 - g0) * 0.35;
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
  class TankWeaponAudioProcessor extends AudioWorkletProcessor {
    private readonly mixer: WeaponVoiceMixer;
    private readonly chunkL = new Float32Array(RENDER_BLOCK);
    private readonly chunkR = new Float32Array(RENDER_BLOCK);
    private pos = RENDER_BLOCK;
    private avail = 0;

    constructor() {
      super();
      this.mixer = new WeaponVoiceMixer(sampleRate);
      this.port.onmessage = (ev: MessageEvent<WeaponMixerMessage>) => {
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
            const msg: WeaponTelemetryMessage = { type: 'telemetry', id: entry.id, telemetry: entry.telemetry };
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

  registerProcessor('tank-weapon-audio', TankWeaponAudioProcessor);
}
