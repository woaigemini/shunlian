/**
 * 炮台蓄力音效建模层（纯数据 / 纯函数，零 DOM）
 *
 * 与武器音效（src/weapons/weaponAudio.ts）同一套「精密沙盘」声学语言：
 * - 蓄力循环：低沉的机械张紧音 + 中高频金属压力共鸣 + 细密气流噪声；
 * - 满蓄提示：短促的金属闭锁「咔—锵」；
 * - 释放：低频膛压冲击 + 带通燃气爆裂 + 多枚弹丸的错开脆响 + 身管金属余振；
 * - 冷却结束：短促泄压嘶声 + 轻金属回位。
 *
 * 本文件只提供声学参数；浏览器 Web Audio 播放在 ./chargeAudioPlayer。
 * 不使用激光 / 电磁音色，全部为常规火炮的机械、气压与金属噪声。
 */

import type { WeaponKind } from '../weapons/types';

export interface ChargeAudioRingMode {
  readonly f: number;
  readonly tau: number;
  readonly gain: number;
}

export interface ChargeAudioProfile {
  readonly weapon: WeaponKind;
  readonly timbre: string;
  /** 蓄力循环低频基频 / 满蓄基频（Hz） */
  readonly loopF0: number;
  readonly loopF1: number;
  /** 蓄力气流噪声带通中心 / Q */
  readonly noiseHz: number;
  readonly noiseQ: number;
  /** 释放低频膛压冲击：起点 / 终点 / 时间常数 / 幅度 */
  readonly boomF0: number;
  readonly boomF1: number;
  readonly boomTau: number;
  readonly boomGain: number;
  /** 释放燃气爆裂：中心 / Q / 时间常数 / 幅度 */
  readonly blastHz: number;
  readonly blastQ: number;
  readonly blastTau: number;
  readonly blastGain: number;
  /** 身管 / 炮闩金属模态 */
  readonly ringModes: readonly ChargeAudioRingMode[];
  /** 释放总音量权重（重炮最高） */
  readonly releaseGain: number;
  /** 蓄力循环总音量（保持克制，不盖过点射与底盘声） */
  readonly loopGain: number;
}

export const CHARGE_AUDIO_PROFILES: Readonly<Record<WeaponKind, ChargeAudioProfile>> = Object.freeze({
  'machine-gun': Object.freeze({
    weapon: 'machine-gun',
    timbre: '机枪弹幕：高频机械张紧 + 轻快气压嘶声，释放为密集小口径脆响',
    loopF0: 130,
    loopF1: 300,
    noiseHz: 2550,
    noiseQ: 1.7,
    boomF0: 210,
    boomF1: 85,
    boomTau: 0.12,
    boomGain: 0.3,
    blastHz: 1700,
    blastQ: 1.1,
    blastTau: 0.045,
    blastGain: 0.28,
    ringModes: [
      { f: 1500, tau: 0.024, gain: 0.34 },
      { f: 2800, tau: 0.015, gain: 0.24 },
      { f: 4100, tau: 0.009, gain: 0.15 },
    ],
    releaseGain: 0.56,
    loopGain: 0.045,
  }),
  'light-cannon': Object.freeze({
    weapon: 'light-cannon',
    timbre: '轻炮：紧凑机炮张紧音，释放为干脆的「砰—铛」与轻快复进',
    loopF0: 110,
    loopF1: 250,
    noiseHz: 2100,
    noiseQ: 1.8,
    boomF0: 150,
    boomF1: 65,
    boomTau: 0.2,
    boomGain: 0.45,
    blastHz: 1100,
    blastQ: 0.95,
    blastTau: 0.09,
    blastGain: 0.4,
    ringModes: [
      { f: 760, tau: 0.05, gain: 0.35 },
      { f: 1450, tau: 0.03, gain: 0.25 },
      { f: 2600, tau: 0.016, gain: 0.15 },
    ],
    releaseGain: 0.72,
    loopGain: 0.055,
  }),
  'standard-cannon': Object.freeze({
    weapon: 'standard-cannon',
    timbre: '标准炮：饱满中低频主炮蓄压，释放为精准齐射的深沉轰鸣与金属余振',
    loopF0: 88,
    loopF1: 200,
    noiseHz: 1650,
    noiseQ: 1.9,
    boomF0: 100,
    boomF1: 42,
    boomTau: 0.32,
    boomGain: 0.62,
    blastHz: 730,
    blastQ: 0.95,
    blastTau: 0.14,
    blastGain: 0.5,
    ringModes: [
      { f: 520, tau: 0.075, gain: 0.4 },
      { f: 1020, tau: 0.05, gain: 0.3 },
      { f: 1760, tau: 0.03, gain: 0.18 },
    ],
    releaseGain: 0.85,
    loopGain: 0.06,
  }),
  'heavy-cannon': Object.freeze({
    weapon: 'heavy-cannon',
    timbre: '重炮：深低频蓄压与沉重身管震颤，释放为集束穿甲重击的次低频冲击',
    loopF0: 62,
    loopF1: 145,
    noiseHz: 1250,
    noiseQ: 2.0,
    boomF0: 58,
    boomF1: 26,
    boomTau: 0.48,
    boomGain: 0.9,
    blastHz: 320,
    blastQ: 0.85,
    blastTau: 0.22,
    blastGain: 0.62,
    ringModes: [
      { f: 310, tau: 0.11, gain: 0.45 },
      { f: 620, tau: 0.07, gain: 0.32 },
      { f: 1100, tau: 0.04, gain: 0.2 },
    ],
    releaseGain: 1,
    loopGain: 0.065,
  }),
});

export function chargeAudioProfile(weapon: WeaponKind): ChargeAudioProfile {
  return CHARGE_AUDIO_PROFILES[weapon] ?? CHARGE_AUDIO_PROFILES['standard-cannon'];
}

/** 蓄力循环频率随进度上升：返回 f0 → f1 的插值 */
export function chargeAudioLoopFrequency(profile: ChargeAudioProfile, progress: number): number {
  const p = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  return profile.loopF0 + (profile.loopF1 - profile.loopF0) * p;
}

/** 释放火花 / 脆响的层数：轻武器多、重武器少而重 */
export function chargeAudioReleaseLayers(weapon: WeaponKind, shots: number): number {
  const n = Math.max(0, Number.isFinite(shots) ? shots : 0);
  if (weapon === 'machine-gun') return Math.min(12, Math.max(5, Math.round(n * 0.45)));
  if (weapon === 'light-cannon') return Math.min(8, Math.max(3, Math.round(n)));
  if (weapon === 'heavy-cannon') return 3;
  return Math.min(6, Math.max(3, Math.round(n)));
}

/** 冷却结束提示音时长（秒） */
export const CHARGE_AUDIO_RECHARGE_LIFE = 0.22;