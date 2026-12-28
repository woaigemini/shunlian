/**
 * 炮台蓄力音效浏览器播放层（Web Audio API，零音频素材）
 *
 * 与现有 WeaponAudioPlayer / TurretAudioPlayer 保持同一套调用语义：
 * - 只有在用户手势中 unlock() 后才创建 AudioContext；
 * - 独立 compressor + masterGain，最终与其他音轨在浏览器输出端相加；
 * - 蓄力循环使用振荡器 + 带通噪声，释放 / 满蓄 / 冷却结束使用短音合成；
 * - 不引用任何激光 / 电磁音色，全部为常规火炮机械、气压与金属声。
 *
 * 声音生命周期：
 *   startCharge() → updateCharge(progress) → playReady() → playRelease()
 *                                          ↘ stopCharge()（短按取消 / 死亡 / 暂停）
 *   冷却结束 → playRecharged()
 */

import type { WeaponKind } from '../weapons/types';
import {
  CHARGE_AUDIO_RECHARGE_LIFE,
  chargeAudioProfile,
  type ChargeAudioProfile,
} from './chargeAudioModel';

interface ChargeVoice {
  weapon: WeaponKind;
  profile: ChargeAudioProfile;
  gain: GainNode;
  low: OscillatorNode;
  high: OscillatorNode;
  lowFilter: BiquadFilterNode;
  noise: AudioBufferSourceNode;
  noiseFilter: BiquadFilterNode;
}

/** 简单确定性白噪声（同 seed 同内容，便于复现与避免每次播放听觉完全一致） */
function fillNoise(data: Float32Array, seed = 0x9e3779b9): void {
  let s = seed >>> 0;
  for (let i = 0; i < data.length; i += 1) {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    data[i] = ((((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1) * 0.7;
  }
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
}

export class ChargeAudioPlayer {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private unlockTask: Promise<void> | null = null;
  private readonly voices = new Map<string, ChargeVoice>();
  private noiseBuffer: AudioBuffer | null = null;
  private volume = 0.85;

  get isRunning(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  private now(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  async unlock(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx({ latencyHint: 'interactive' });
      this.ctx = ctx;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -15;
      comp.knee.value = 12;
      comp.ratio.value = 3.8;
      comp.attack.value = 0.004;
      comp.release.value = 0.16;
      const master = ctx.createGain();
      master.gain.value = this.volume;
      comp.connect(master);
      master.connect(ctx.destination);
      this.compressor = comp;
      this.masterGain = master;
    }
    if (this.ctx && this.ctx.state === 'suspended') await this.ctx.resume();
    if (this.unlockTask) await this.unlockTask;
  }

  setMasterVolume(value: number): void {
    this.volume = clamp01(value);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
    }
  }

  /** 开始 / 更新蓄力循环音；同一 key 重复调用只会更新，不会叠加 */
  startCharge(key: string, weapon: WeaponKind): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.compressor) return;
    const old = this.voices.get(key);
    if (old) {
      if (old.weapon === weapon) return;
      this.stopCharge(key, true);
    }
    const profile = chargeAudioProfile(weapon);
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(profile.loopGain, now + 0.12);
    gain.connect(this.compressor);

    const low = ctx.createOscillator();
    low.type = 'sawtooth';
    low.frequency.setValueAtTime(profile.loopF0, now);
    const lowFilter = ctx.createBiquadFilter();
    lowFilter.type = 'lowpass';
    lowFilter.frequency.setValueAtTime(profile.loopF0 * 3.2, now);
    lowFilter.Q.value = 3.4;
    const lowGain = ctx.createGain();
    lowGain.gain.value = 0.72;
    low.connect(lowFilter);
    lowFilter.connect(lowGain);
    lowGain.connect(gain);
    low.start(now);

    const high = ctx.createOscillator();
    high.type = 'triangle';
    high.frequency.setValueAtTime(profile.loopF0 * 2.02, now);
    const highGain = ctx.createGain();
    highGain.gain.value = 0.16;
    high.connect(highGain);
    highGain.connect(gain);
    high.start(now);

    const noise = ctx.createBufferSource();
    noise.buffer = this.getNoiseBuffer(ctx);
    noise.loop = true;
    const noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'bandpass';
    noiseFilter.frequency.setValueAtTime(profile.noiseHz, now);
    noiseFilter.Q.value = profile.noiseQ;
    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.035;
    noise.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(gain);
    noise.start(now);

    this.voices.set(key, { weapon, profile, gain, low, high, lowFilter, noise, noiseFilter });
  }

  /** 随蓄力进度上调机械张紧频率与气流噪声 */
  updateCharge(key: string, progress: number): void {
    const ctx = this.ctx;
    const voice = this.voices.get(key);
    if (!ctx || !voice || ctx.state !== 'running') return;
    const p = clamp01(progress);
    const now = ctx.currentTime;
    const f = voice.profile.loopF0 + (voice.profile.loopF1 - voice.profile.loopF0) * p;
    voice.low.frequency.setTargetAtTime(f, now, 0.045);
    voice.high.frequency.setTargetAtTime(f * 2.02, now, 0.045);
    voice.lowFilter.frequency.setTargetAtTime(voice.profile.loopF0 * 3.2 + voice.profile.loopF1 * 2.8 * p, now, 0.06);
    voice.noiseFilter.frequency.setTargetAtTime(voice.profile.noiseHz * (0.8 + p * 0.55), now, 0.06);
    voice.gain.gain.setTargetAtTime(voice.profile.loopGain * (1 + p * 0.55), now, 0.05);
  }

  /** 停止蓄力循环；immediate = 死亡 / 重置 / 释放时快速切断 */
  stopCharge(key: string, immediate = false): void {
    const voice = this.voices.get(key);
    if (!voice) return;
    this.voices.delete(key);
    const ctx = this.ctx;
    const now = ctx ? ctx.currentTime : 0;
    try {
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setValueAtTime(Math.max(0.0001, voice.gain.gain.value), now);
      voice.gain.gain.exponentialRampToValueAtTime(0.0001, now + (immediate ? 0.02 : 0.14));
      const stopAt = now + (immediate ? 0.03 : 0.18);
      voice.low.stop(stopAt);
      voice.high.stop(stopAt);
      voice.noise.stop(stopAt);
    } catch {
      // 已经停止的节点直接忽略
    }
    if (immediate) {
      try {
        voice.gain.disconnect();
      } catch {
        // 忽略重复断开
      }
    } else {
      setTimeout(() => {
        try {
          voice.gain.disconnect();
        } catch {
          // 忽略重复断开
        }
      }, 240);
    }
  }

  /** 满蓄提示：短促金属闭锁「咔—锵」，只响一次 */
  playReady(key: string, weapon: WeaponKind): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.compressor) return;
    const profile = chargeAudioProfile(weapon);
    const now = ctx.currentTime + 0.004;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, now);
    out.gain.exponentialRampToValueAtTime(0.22, now + 0.004);
    out.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
    out.connect(this.compressor);

    for (const mode of profile.ringModes) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(mode.f * 1.18, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(mode.gain * 0.75, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + mode.tau * 1.6);
      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + mode.tau * 1.8 + 0.02);
    }
    this.playNoiseTransient(ctx, out, now, 0.055, 1500, 0.08);
    void key;
  }

  /** 释放蓄力齐射：低频膛压 + 燃气爆裂 + 多枚弹丸脆响 + 金属余振 */
  playRelease(key: string, weapon: WeaponKind, shots: number, gainScale = 1): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.compressor) return;
    this.stopCharge(key, true);
    const profile = chargeAudioProfile(weapon);
    const now = ctx.currentTime + 0.004;
    const out = ctx.createGain();
    out.gain.setValueAtTime(profile.releaseGain * clamp01(gainScale), now);
    out.connect(this.compressor);

    // 1) 低频膛压冲击
    const boom = ctx.createOscillator();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(profile.boomF0, now);
    boom.frequency.exponentialRampToValueAtTime(Math.max(12, profile.boomF1), now + profile.boomTau * 2.1);
    const boomGain = ctx.createGain();
    boomGain.gain.setValueAtTime(profile.boomGain, now);
    boomGain.gain.exponentialRampToValueAtTime(0.0001, now + profile.boomTau * 2.3);
    boom.connect(boomGain);
    boomGain.connect(out);
    boom.start(now);
    boom.stop(now + profile.boomTau * 2.4 + 0.02);

    if (weapon === 'heavy-cannon') {
      const sub = ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(profile.boomF0 * 0.52, now);
      sub.frequency.exponentialRampToValueAtTime(18, now + profile.boomTau * 2.8);
      const subGain = ctx.createGain();
      subGain.gain.setValueAtTime(0.34, now);
      subGain.gain.exponentialRampToValueAtTime(0.0001, now + profile.boomTau * 3);
      sub.connect(subGain);
      subGain.connect(out);
      sub.start(now);
      sub.stop(now + profile.boomTau * 3.2);
    }

    // 2) 带通燃气爆裂噪声
    const blast = ctx.createBufferSource();
    blast.buffer = this.getNoiseBuffer(ctx);
    const blastFilter = ctx.createBiquadFilter();
    blastFilter.type = 'bandpass';
    blastFilter.frequency.setValueAtTime(profile.blastHz, now);
    blastFilter.Q.value = profile.blastQ;
    const blastGain = ctx.createGain();
    blastGain.gain.setValueAtTime(profile.blastGain, now);
    blastGain.gain.exponentialRampToValueAtTime(0.0001, now + profile.blastTau * 4);
    blast.connect(blastFilter);
    blastFilter.connect(blastGain);
    blastGain.connect(out);
    blast.start(now);
    blast.stop(now + Math.min(1, profile.blastTau * 4.2));

    // 3) 多枚弹丸的错开脆响：只做少量层次，避免机枪 20 发变成噪音墙
    const layers =
      weapon === 'machine-gun'
        ? 9
        : weapon === 'heavy-cannon'
          ? 3
          : Math.min(7, Math.max(3, Math.round(shots)));
    const interval = weapon === 'machine-gun' ? 0.012 : 0.018;
    for (let i = 0; i < layers; i += 1) {
      const layerGain = ctx.createGain();
      layerGain.gain.setValueAtTime((0.05 + (i % 3) * 0.012) * clamp01(gainScale), now + i * interval);
      layerGain.gain.exponentialRampToValueAtTime(0.0001, now + i * interval + 0.045);
      layerGain.connect(out);
      this.playNoiseTransient(ctx, layerGain, now + i * interval, 0.05, 2200, 0.7);
    }

    // 4) 身管 / 炮闩金属余振
    for (const mode of profile.ringModes) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(mode.f, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(mode.gain * 0.42, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + mode.tau);
      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + mode.tau + 0.02);
    }
  }

  /** 共享冷却结束：短促泄压 + 金属回位，提示蓄力弹库已补满 */
  playRecharged(key: string): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.compressor) return;
    const now = ctx.currentTime + 0.003;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, now);
    out.gain.exponentialRampToValueAtTime(0.08, now + 0.006);
    out.gain.exponentialRampToValueAtTime(0.0001, now + CHARGE_AUDIO_RECHARGE_LIFE);
    out.connect(this.compressor);

    const hiss = ctx.createBufferSource();
    hiss.buffer = this.getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(1800, now);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.07, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + CHARGE_AUDIO_RECHARGE_LIFE);
    hiss.connect(filter);
    filter.connect(g);
    g.connect(out);
    hiss.start(now);
    hiss.stop(now + CHARGE_AUDIO_RECHARGE_LIFE + 0.01);

    const click = ctx.createOscillator();
    click.type = 'triangle';
    click.frequency.setValueAtTime(920, now);
    click.frequency.exponentialRampToValueAtTime(620, now + 0.08);
    const clickGain = ctx.createGain();
    clickGain.gain.setValueAtTime(0.055, now);
    clickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
    click.connect(clickGain);
    clickGain.connect(out);
    click.start(now);
    click.stop(now + 0.12);
    void key;
  }

  stopAll(immediate = false): void {
    for (const key of [...this.voices.keys()]) this.stopCharge(key, immediate);
  }

  dispose(): void {
    this.stopAll(true);
    if (this.compressor) this.compressor.disconnect();
    if (this.masterGain) this.masterGain.disconnect();
    if (this.ctx) void this.ctx.close();
    this.ctx = null;
    this.compressor = null;
    this.masterGain = null;
    this.unlockTask = null;
    this.noiseBuffer = null;
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === ctx.sampleRate) return this.noiseBuffer;
    const length = Math.max(1, Math.floor(ctx.sampleRate * 0.6));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    fillNoise(buffer.getChannelData(0));
    this.noiseBuffer = buffer;
    return buffer;
  }

  private playNoiseTransient(
    ctx: AudioContext,
    destination: AudioNode,
    at: number,
    duration: number,
    highpassHz: number,
    gain: number,
  ): void {
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(highpassHz, at);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    src.connect(filter);
    filter.connect(g);
    g.connect(destination);
    src.start(at);
    src.stop(at + duration + 0.01);
  }
}