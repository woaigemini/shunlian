/**
 * 基地防御音效合成模块（纯 TypeScript 程序化声学模型，无 DOM 依赖）
 *
 * 【设计依据（src/base/spec.ts · defense.ts · battle.ts）】
 * - 基地：HP 3000 / DEF 300，是坦克的出生与复活点；任意一方基地被毁，对局立即结束、该方判负；
 * - 防御炮塔：固定式标准炮（75mm / 单发 240 伤害 / 穿深 178 / 弹速 34 格/s / 满穿 DPS 100），
 *   单发自动装填 2.4s（baseTurretCycleSeconds），16 格交战半径，回转 55°/s，火控锁定 0.6s，
 *   开火容差 2°，不计算提前量，弹道直线匀速、撞墙销毁；
 * - 基地受击沿用武器域 evaluateHit（DEF 300；标准炮 / 重炮享攻城穿深加成，等效防御 225）：
 *   机枪 0 伤害（跳弹）、轻炮约 16.7% 效率（15.83 伤害/发，几乎无伤）、
 *   标准炮 156.44 伤害/发（20 发打爆）、重炮 520 伤害/发（6 发打爆）。
 *
 * 【声学方向：延续「精密沙盘 (Precision Sandbox)」——干净、有材质层次、绝不糊成一片噪音】
 * 同一座基地的防御循环与破坏反馈由 10 类声音组成，与武器 / 炮塔 / 底盘音效同源同风格：
 * 1. 核心待机低鸣 idle（4.0s 无缝循环）：A1 55Hz 反应堆基频 + 五度/八度泛音 + 0.5Hz 慢呼吸，
 *    左右微失谐拍频、冷却气流噪声床、极轻电抗器细鸣与每 2s 一次继电器轻响——固定堡垒的「心跳」；
 * 2. 索敌火控锁定 acquire（时长严格等于 acquireTime = 0.6s）：三段递进测距脉冲
 *    1175 → 1320 → 1480 Hz，随后 1760 → 2349 Hz 双音上行确认 + 继电器落位「咔」，
 *    用电子音高上行表达火控解算推进；目标丢失时 acquire-cancel 双音下行取消；
 * 3. 炮塔回转伺服 traverse-loop / traverse-cycle / traverse-slew：固定座圈 120 齿回转减速器，
 *    齿频随实际角速度比例变化（55°/s 时约 18.3Hz），叠加伺服电机嗡鸣、减速器啸叫、
 *    座圈摩擦噪声（受齿频调幅）与壳体低频共鸣；起停带受力闷响与制动落位咔声；
 * 4. 固定式标准炮开火 fire：75mm 标准炮膛口冲击为底，但固定炮座无车体后坐滑移，
 *    改为更长的低频炮座共鸣（44/88/141Hz 钢制平台模态）、液压驻退机嘶鸣与复进撞击，
 *    以及右侧抛壳口黄铜弹壳落在钢甲板上的三连渐弱清响（与车载标准炮最直观的区别）；
 * 5. 自动装填 reload（时长严格等于 baseTurretCycleSeconds = 2.4s）：固定装弹机节拍
 *    开闩解锁 → 抛壳 → 推弹电机卷链（滚轮细响随行程递进）→ 炮弹入膛沉响 → 推弹杆回缩
 *    → 炮闩闭锁重响（落在 2.4s 结束前一刻）→ 锁定销与就绪继电器；
 * 6. 基地核心受击 hit-deflect / hit-penetrate（重做：纯确定性、无随机噪声）：
 *    未击穿为高模态金属跳弹「锵—」+ 下滑跳飞音；击穿为厚甲（DEF 300）闷爆 + 低频板腔共鸣
 *    + 确定性宽带爆轰簇 + 谐波应力层 + 双音受击警报滴答，强度随实际伤害（156.44 → 520）
 *    连续缩放，重炮额外补次低频下潜与碎片飞溅；
 * 7. 耐久告急警报 alarm（1.6s 无缝循环）：HP ≤ 25% 触发的两音循环警报
 *    620Hz / 466Hz 交替「呜—哇」两遍，带低八度托底与 2/3 次谐波，干净不刺耳；
 * 8. 基地被毁 destroyed（重做：纯确定性、无随机噪声，约 3.8s）：核心殉爆（58→19Hz 次低频下潜
 *    + 厚板模态 + 确定性宽带爆轰簇 + 立体声下扫冲击波）→ 两次延迟副爆 → 反应堆断电滑频
 *    （540→38Hz）→ 确定性垮塌低频层与残骸坠落清响，作为「对局立即结束」的终局音；
 * 9. 基地炮塔受击与爆炸（新增，对应新版一主两副炮塔）：
 *    turret-hit-deflect / turret-hit-penetrate：炮塔独立装甲箱体（主塔 DEF 300 / HP 1200，
 *    副塔 DEF 180 / HP 500）的跳弹与击穿，比核心更小、更薄、更脆；
 *    turret-explode-main / turret-explode-secondary：主炮塔（门楼塔顶，75mm 弹药两连补爆
 *    + 转盘落座）与副炮塔（角楼塔顶，弹链爆燃）被摧毁爆炸；
 * 10. 基地城墙受击与炸毁（新增，对应逐图瓮城墙体：砖 / 冰 / 钢三种材质）：
 *    wall-hit-brick / wall-hit-ice / wall-hit-steel 与 wall-explode-brick / wall-explode-ice /
 *    wall-explode-steel：按 WALL_SPECS 的 DEF / HP 推导材质声学（砖 178/520、冰 60/110、钢 178/1000）。
 *
 * 【去杂音约定】基地受击、炮塔、城墙与基地被毁等破坏类音效只使用确定性声源
 * （单样本 / 软脉冲激励模态、固定频率与相位的多正弦簇、滑频谐波与电子音），
 * 不引入随机白噪声、噪声扫频或随机砂砾，避免「沙沙」杂音；其余防御循环音效保持原样。
 *
 * 同一套离线渲染函数同时用于：Node 烘焙 WAV（scripts/bake-base-audio.mjs）与浏览器试听 / 游戏播放
 * （baseAudioPlayer.ts）；全部渲染逐采样可复现。
 */

import {
  BASE_SECONDARY_TURRET_SPEC,
  BASE_SPEC,
  BASE_TURRET_SPEC,
  BASE_TURRET_WEAPON,
  baseTurretCycleSeconds,
  evaluateWeaponAgainstBase,
} from '../base/spec';
import type { BaseSpec, BaseTurretSpec } from '../base/types';
import { WALL_BRICK, WALL_BY_ID, WALL_ICE, WALL_STEEL } from '../mapTerrain';
import { getWeaponSpec } from '../weapons/catalog';
import { evaluateHit } from '../weapons/formulas';
import type { WeaponKind } from '../weapons/types';
import {
  BASE_DEMO_DURATION,
  BASE_DEMO_HEAVY_DAMAGE,
  BASE_DEMO_STANDARD_DAMAGE,
  BASE_DEMO_TARGET,
} from './demoScene';

export const BASE_AUDIO_SAMPLE_RATE = 44100;

/** 基地耐久告急阈值（HP ≤ 25% 触发循环警报） */
export const BASE_ALARM_HP_RATIO = 0.25;

export interface RenderedBaseAudio {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
}

/* ───────────────────────── 基地声学画像（由基地 / 炮塔规格推导） ───────────────────────── */

export interface BaseDefenseAcoustics {
  maxHp: number;
  defense: number;
  respawnDelay: number;
  coreRadius: number;
  footprintRadius: number;
  spawnApronDistance: number;
  engagementRange: number;
  traverseSpeedDegPerSec: number;
  /** 最大回转角速度 rad/s（55°/s ≈ 0.96 rad/s） */
  traverseOmega: number;
  acquireTime: number;
  fireToleranceDeg: number;
  muzzleOffset: number;
  /** 单发装填周期（秒），等于 baseTurretCycleSeconds */
  cycleTime: number;
  caliberMm: number;
  muzzleVelocity: number;
  damage: number;
  penetration: number;
  recoilImpulse: number;
  /** 重炮满穿单发伤害（受击强度缩放的满值参考） */
  heavyCannonDamage: number;
  alarmHpRatio: number;
}

export function deriveBaseDefenseAcoustics(
  spec: BaseSpec = BASE_SPEC,
  turretSpec: BaseTurretSpec = BASE_TURRET_SPEC,
): BaseDefenseAcoustics {
  return {
    maxHp: spec.maxHp,
    defense: spec.defense,
    respawnDelay: spec.respawnDelay,
    coreRadius: spec.coreRadius,
    footprintRadius: spec.footprintRadius,
    spawnApronDistance: spec.spawnApronDistance,
    engagementRange: turretSpec.engagementRange,
    traverseSpeedDegPerSec: turretSpec.traverseSpeedDegPerSec,
    traverseOmega: (turretSpec.traverseSpeedDegPerSec * Math.PI) / 180,
    acquireTime: turretSpec.acquireTime,
    fireToleranceDeg: turretSpec.fireToleranceDeg,
    muzzleOffset: turretSpec.muzzleOffset,
    cycleTime: baseTurretCycleSeconds(turretSpec),
    caliberMm: turretSpec.weapon.caliberMm,
    muzzleVelocity: turretSpec.weapon.muzzleVelocity,
    damage: turretSpec.weapon.damage,
    penetration: turretSpec.weapon.penetration,
    recoilImpulse: turretSpec.weapon.recoilImpulse,
    heavyCannonDamage: getWeaponSpec('heavy-cannon').damage,
    alarmHpRatio: BASE_ALARM_HP_RATIO,
  };
}

export const BASE_DEFENSE_ACOUSTICS: BaseDefenseAcoustics = deriveBaseDefenseAcoustics();

/* ───────────────────────── 素材索引与设计说明 ───────────────────────── */

export type BaseDefenseClipKind =
  | 'idle'
  | 'acquire'
  | 'acquire-cancel'
  | 'traverse-loop'
  | 'traverse-cycle'
  | 'traverse-slew'
  | 'fire'
  | 'reload'
  | 'hit-deflect'
  | 'hit-penetrate'
  | 'alarm'
  | 'destroyed'
  | 'turret-hit-deflect'
  | 'turret-hit-penetrate'
  | 'turret-explode-main'
  | 'turret-explode-secondary'
  | 'wall-hit-brick'
  | 'wall-hit-ice'
  | 'wall-hit-steel'
  | 'wall-explode-brick'
  | 'wall-explode-ice'
  | 'wall-explode-steel'
  | 'demo';

export interface BaseClipInfo {
  readonly kind: BaseDefenseClipKind;
  readonly label: string;
  readonly file: string;
  readonly loop: boolean;
  /** 该素材由哪条基地 / 炮塔规格驱动 */
  readonly drivenBy: string;
  /** 声学设计一句话 */
  readonly note: string;
}

export const BASE_CLIP_ORDER: readonly BaseDefenseClipKind[] = [
  'idle',
  'acquire',
  'acquire-cancel',
  'traverse-loop',
  'traverse-cycle',
  'traverse-slew',
  'fire',
  'reload',
  'hit-deflect',
  'hit-penetrate',
  'alarm',
  'destroyed',
  'turret-hit-deflect',
  'turret-hit-penetrate',
  'turret-explode-main',
  'turret-explode-secondary',
  'wall-hit-brick',
  'wall-hit-ice',
  'wall-hit-steel',
  'wall-explode-brick',
  'wall-explode-ice',
  'wall-explode-steel',
  'demo',
];

export const BASE_CLIP_INFO: Readonly<Record<BaseDefenseClipKind, BaseClipInfo>> = Object.freeze({
  idle: {
    kind: 'idle',
    label: '核心待机低鸣',
    file: 'base-idle-loop.wav',
    loop: true,
    drivenBy: 'BASE_SPEC（HP 3000 / DEF 300）',
    note: '55Hz 反应堆基频 + 五度/八度泛音 + 0.5Hz 慢呼吸 + 冷却气流床，4.0s 无缝循环',
  },
  acquire: {
    kind: 'acquire',
    label: '索敌火控锁定',
    file: 'base-acquire-lock.wav',
    loop: false,
    drivenBy: 'BASE_TURRET_SPEC.acquireTime = 0.6s',
    note: '1175→1320→1480Hz 三段测距脉冲 + 1760→2349Hz 锁定双音 + 继电器落位',
  },
  'acquire-cancel': {
    kind: 'acquire-cancel',
    label: '目标丢失取消锁定',
    file: 'base-acquire-cancel.wav',
    loop: false,
    drivenBy: '索敌目标丢失 / 离开射界',
    note: '1320→880Hz 双音下行取消 + 继电器释放',
  },
  'traverse-loop': {
    kind: 'traverse-loop',
    label: '炮塔回转伺服循环',
    file: 'base-traverse-loop.wav',
    loop: true,
    drivenBy: 'BASE_TURRET_SPEC.traverseSpeedDegPerSec = 55°/s',
    note: '120 齿座圈齿频（55°/s 约 18.3Hz）+ 伺服电机 + 摩擦噪声齿频调幅',
  },
  'traverse-cycle': {
    kind: 'traverse-cycle',
    label: '炮塔回转起停动作',
    file: 'base-traverse-cycle.wav',
    loop: false,
    drivenBy: '55°/s 回转 + 起停制动',
    note: '起步受力闷响 → 加速至 55°/s → 匀速 → 制动落位咔声',
  },
  'traverse-slew': {
    kind: 'traverse-slew',
    label: '短角回转（演示）',
    file: 'base-traverse-slew.wav',
    loop: false,
    drivenBy: '演示目标 -24° 方位',
    note: '0.56s 内完成 -24° 回转（55°/s），无缝衔接 0.6s 火控锁定',
  },
  fire: {
    kind: 'fire',
    label: '固定式标准炮开火',
    file: 'base-turret-fire.wav',
    loop: false,
    drivenBy: 'BASE_TURRET_WEAPON（75mm / 弹速 34 格/s）',
    note: '75mm 膛口冲击 + 44/88/141Hz 固定炮座共鸣 + 液压复进 + 右侧抛壳三连清响',
  },
  reload: {
    kind: 'reload',
    label: '自动装填循环',
    file: 'base-turret-reload.wav',
    loop: false,
    drivenBy: 'baseTurretCycleSeconds = 2.4s',
    note: '开闩 → 抛壳 → 推弹电机卷链 → 入膛沉响 → 闭锁（落在 2.4s 前一刻）',
  },
  'hit-deflect': {
    kind: 'hit-deflect',
    label: '基地核心受击 · 未击穿',
    file: 'base-hit-deflect.wav',
    loop: false,
    drivenBy: 'DEF 300（机枪 0 伤害 / 轻炮约 5）',
    note: '高模态金属跳弹「锵—」+ 下滑跳飞音，纯确定性声源（无随机噪声）',
  },
  'hit-penetrate': {
    kind: 'hit-penetrate',
    label: '基地核心受击 · 击穿',
    file: 'base-hit-penetrate.wav',
    loop: false,
    drivenBy: '标准炮 156.44 / 重炮 520 伤害（DEF 300，重型火炮等效 DEF 225）',
    note: '厚甲闷爆 + 低频板腔共鸣 118/236/470/940Hz + 确定性爆轰簇 + 谐波应力 + 双音警报',
  },
  alarm: {
    kind: 'alarm',
    label: '耐久告急警报',
    file: 'base-alarm-loop.wav',
    loop: true,
    drivenBy: 'HP ≤ 25%（750 / 3000）',
    note: '620/466Hz 两音循环警报「呜—哇」两遍，1.6s 无缝循环',
  },
  destroyed: {
    kind: 'destroyed',
    label: '基地被毁 · 对局结束',
    file: 'base-destroyed.wav',
    loop: false,
    drivenBy: 'HP 归零 → 立即判负',
    note: '核心殉爆 58→19Hz + 确定性爆轰簇与下扫冲击波 + 两次副爆 + 断电滑频 + 确定性垮塌层',
  },
  'turret-hit-deflect': {
    kind: 'turret-hit-deflect',
    label: '炮塔受击 · 未击穿',
    file: 'base-turret-hit-deflect.wav',
    loop: false,
    drivenBy: '主炮塔 DEF 300 / 副炮塔 DEF 180（未击穿跳弹）',
    note: '炮塔壳体高模态跳弹 1040/1780/2860/4100Hz + 座圈低频体 + 跳飞下滑音，比核心更小更脆',
  },
  'turret-hit-penetrate': {
    kind: 'turret-hit-penetrate',
    label: '炮塔受击 · 击穿',
    file: 'base-turret-hit-penetrate.wav',
    loop: false,
    drivenBy: '主炮塔 HP 1200 / DEF 300 · 副炮塔 HP 500 / DEF 180',
    note: '炮塔壳体闷爆 + 壳体模态 160/320/620/1180/2040Hz + 确定性爆裂簇 + 局部告警滴答',
  },
  'turret-explode-main': {
    kind: 'turret-explode-main',
    label: '主炮塔被摧毁爆炸',
    file: 'base-turret-explode-main.wav',
    loop: false,
    drivenBy: 'hitTurret.destroyedNow（主炮塔 HP 1200 归零）',
    note: '门楼塔顶主炮塔殉爆：66→22Hz 主爆 + 75mm 弹药两连补爆 + 转盘落座 + 残骸余震',
  },
  'turret-explode-secondary': {
    kind: 'turret-explode-secondary',
    label: '副炮塔被摧毁爆炸',
    file: 'base-turret-explode-secondary.wav',
    loop: false,
    drivenBy: 'hitTurret.destroyedNow（副炮塔 HP 500 归零）',
    note: '角楼副炮塔弹链爆燃：较小主爆 + 5 连清脆爆点 + 塔壁碎裂与残骸',
  },
  'wall-hit-brick': {
    kind: 'wall-hit-brick',
    label: '城墙受击 · 砖墙',
    file: 'base-wall-hit-brick.wav',
    loop: false,
    drivenBy: '砖墙 DEF 190 / HP 520（基地瓮城砖石墙）',
    note: '砖面脆裂 + 砖砌中频闷响 230/460/880Hz + 碎砖滚落，纯确定性声源',
  },
  'wall-hit-ice': {
    kind: 'wall-hit-ice',
    label: '城墙受击 · 冰壁',
    file: 'base-wall-hit-ice.wav',
    loop: false,
    drivenBy: '冰壁 DEF 60 / HP 110（雪山冰晶雪壁）',
    note: '冰晶高模态脆鸣 2100/3350/4800/6400Hz + 冰裂脆点 + 下滑冰屑，最亮最脆',
  },
  'wall-hit-steel': {
    kind: 'wall-hit-steel',
    label: '城墙受击 · 钢墙',
    file: 'base-wall-hit-steel.wav',
    loop: false,
    drivenBy: '钢墙 DEF 200 / HP 1000（地热 / 防暴 / 防爆钢墙）',
    note: '非谐波钢板模态 280/540/1120/1870/2960Hz「哐—」长余振 + 钢板低频体',
  },
  'wall-explode-brick': {
    kind: 'wall-explode-brick',
    label: '城墙炸毁 · 砖墙',
    file: 'base-wall-explode-brick.wav',
    loop: false,
    drivenBy: '砖墙 HP 520 归零 → 墙体移除',
    note: '爆裂闷响 + 砖石脆裂簇 + 碎砖滚落（4 连渐弱）+ 低频余震',
  },
  'wall-explode-ice': {
    kind: 'wall-explode-ice',
    label: '城墙炸毁 · 冰壁',
    file: 'base-wall-explode-ice.wav',
    loop: false,
    drivenBy: '冰壁 HP 110 归零 → 墙体移除',
    note: '冰壁爆裂脆点 + 高频碎冰瀑布（密集冰晶模态串）+ 极轻低频',
  },
  'wall-explode-steel': {
    kind: 'wall-explode-steel',
    label: '城墙炸毁 · 钢墙',
    file: 'base-wall-explode-steel.wav',
    loop: false,
    drivenBy: '钢墙 HP 1000 归零 → 墙体移除',
    note: '钢板撕裂爆轰 + 板模态 64/128/236/470/940/1680Hz 长余振 + 残板坠落 + 余震',
  },
  demo: {
    kind: 'demo',
    label: '防御全流程演示',
    file: 'base-defense-demo.wav',
    loop: false,
    drivenBy: '完整防御循环 13.0s',
    note: '待机 → 回转 → 锁定 → 开火 → 装填 → 第二发 → 跳弹/击穿 → 告急 → 被毁',
  },
});

/* ───────────────────────── 基础 DSP 原语（自包含，零外部依赖） ───────────────────────── */

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  private readonly sr: number;

  constructor(sr: number, type: 'lowpass' | 'highpass' | 'bandpass', freq: number, q: number) {
    this.sr = sr;
    this.set(type, freq, q);
  }

  set(type: 'lowpass' | 'highpass' | 'bandpass', freq: number, q: number): void {
    const f = clamp(freq, 20, this.sr * 0.44);
    const w0 = (2 * Math.PI * f) / this.sr;
    const cos = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * Math.max(0.05, q));
    const a0 = 1 + alpha;
    if (type === 'lowpass') {
      this.b0 = (1 - cos) / 2 / a0;
      this.b1 = (1 - cos) / a0;
      this.b2 = this.b0;
    } else if (type === 'highpass') {
      this.b0 = (1 + cos) / 2 / a0;
      this.b1 = -(1 + cos) / a0;
      this.b2 = this.b0;
    } else {
      this.b0 = alpha / a0;
      this.b1 = 0;
      this.b2 = -alpha / a0;
    }
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  process(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** 峰值校准的双极点模态共振器（单位冲激峰值输出严格为 1） */
class Resonator {
  private readonly c1: number;
  private readonly c2: number;
  private readonly inScale: number;
  private y1 = 0;
  private y2 = 0;

  constructor(freq: number, tau: number, sr: number) {
    const r = Math.exp(-1 / Math.max(1e-5, tau * sr));
    const f = clamp(freq, 25, sr * 0.42);
    const w = (2 * Math.PI * f) / sr;
    this.c1 = 2 * r * Math.cos(w);
    this.c2 = -r * r;
    let y1 = 0;
    let y2 = 0;
    let peak = 0;
    const checkLen = Math.min(6000, Math.ceil(tau * sr * 1.6), Math.ceil((sr / f) * 5));
    for (let n = 0; n < checkLen; n++) {
      const y = (n === 0 ? 1 : 0) + this.c1 * y1 + this.c2 * y2;
      y2 = y1;
      y1 = y;
      if (Math.abs(y) > peak) peak = Math.abs(y);
    }
    this.inScale = peak > 0 ? 1 / peak : 1;
  }

  process(x: number): number {
    const y = this.inScale * x + this.c1 * this.y1 + this.c2 * this.y2;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

class ModalBank {
  private readonly modes: Resonator[];
  private readonly weights: number[];

  constructor(defs: ReadonlyArray<{ f: number; tau: number; w: number }>, sr: number) {
    this.modes = defs.map((d) => new Resonator(d.f, d.tau, sr));
    this.weights = defs.map((d) => d.w);
  }

  process(x: number): number {
    let s = 0;
    for (let i = 0; i < this.modes.length; i++) s += this.modes[i].process(x) * this.weights[i];
    return s;
  }
}

interface FxVoice {
  startSample: number;
  lengthSamples: number;
  panL: number;
  panR: number;
  tick: (k: number) => number;
}

function panGains(pan: number): [number, number] {
  const p = clamp(pan, -1, 1);
  return [1 - Math.max(0, p) * 0.65, 1 + Math.min(0, p) * 0.65];
}

interface BeepOptions {
  attack?: number;
  release?: number;
  /** 0 或省略表示持续音；大于 0 时叠加指数衰减（测距脉冲 / 下行取消） */
  decayTau?: number;
  harmonic2?: number;
  harmonic3?: number;
}

/** 瞬态声音事件池：所有基地防御声音都由精确排程的物理子事件叠加而成 */
class FxPool {
  private voices: FxVoice[] = [];

  clear(): void {
    this.voices.length = 0;
  }

  /** 单样本冲激 + 微量砂砾激励金属模态组（峰值可控） */
  clank(
    startSample: number,
    sr: number,
    modes: ReadonlyArray<{ f: number; tau: number; w: number }>,
    amp: number,
    pan = 0,
    seed = 1,
    burstSec = 0.002,
  ): void {
    let maxTau = 0.01;
    for (const m of modes) maxTau = Math.max(maxTau, m.tau);
    const bank = new ModalBank(modes, sr);
    const rng = mulberry32(seed ^ startSample);
    const burstN = Math.max(1, Math.round(burstSec * sr));
    const [panL, panR] = panGains(pan);
    this.voices.push({
      startSample,
      lengthSamples: Math.max(32, Math.ceil(maxTau * 7 * sr)),
      panL,
      panR,
      tick: (k) => {
        if (k >= burstN) {
          return bank.process(0);
        }
        const u = 1 - k / burstN;
        const ex = k === 0 ? amp : amp * 0.2 * u * u * (rng() * 2 - 1);
        return bank.process(ex);
      },
    });
  }

  /** 滑频阻尼正弦（低频膛压冲击、金属闷击体） */
  tone(
    startSample: number,
    sr: number,
    f0: number,
    f1: number,
    sweepSec: number,
    tau: number,
    amp: number,
    pan = 0,
  ): void {
    let phase = 0;
    const [panL, panR] = panGains(pan);
    this.voices.push({
      startSample,
      lengthSamples: Math.max(16, Math.ceil(tau * 7.5 * sr)),
      panL,
      panR,
      tick: (k) => {
        const t = k / sr;
        const f = lerp(f0, f1, clamp(t / Math.max(0.008, sweepSec), 0, 1));
        phase += f / sr;
        const att = Math.min(1, t / 0.0008);
        return Math.sin(2 * Math.PI * phase) * amp * att * Math.exp(-t / tau);
      },
    });
  }

  /** 带通衰减噪声爆发（膛口燃气、后坐摩擦、结构垮塌、金属刮擦） */
  noise(
    startSample: number,
    sr: number,
    duration: number,
    freq: number,
    q: number,
    tau: number,
    amp: number,
    style: 'blast' | 'hiss' | 'scrape',
    pan = 0,
    seed = 3,
    freqEnd?: number,
  ): void {
    const len = Math.max(16, Math.ceil(duration * sr));
    const bp = new Biquad(sr, 'bandpass', freq, q);
    const rng = mulberry32(seed + startSample * 7);
    const fEnd = freqEnd ?? freq;
    let comp = 1;
    const [panL, panR] = panGains(pan);
    this.voices.push({
      startSample,
      lengthSamples: len,
      panL,
      panR,
      tick: (k) => {
        const t = k / sr;
        const u = k / len;
        const fc = lerp(freq, fEnd, u);
        if (k % 64 === 0) {
          bp.set('bandpass', fc, q);
          comp = (amp * 0.42) / Math.max(0.02, 0.577 * Math.sqrt(fc / (q * sr)));
        }
        let env: number;
        if (style === 'blast') {
          env = Math.min(1, t / 0.0005) * Math.exp(-t / Math.max(0.001, tau));
        } else if (style === 'hiss') {
          env = Math.pow(Math.sin(Math.PI * u), 1.2);
        } else {
          env = Math.sin(Math.PI * Math.min(1, u * 1.05)) * (0.7 + 0.3 * Math.sin(t * 95));
        }
        return bp.process(rng() * 2 - 1) * env * comp;
      },
    });
  }

  /** 带起落包络的谐波电子音（测距脉冲、锁定确认、警报音、断电滑频） */
  beep(
    startSample: number,
    sr: number,
    f0: number,
    f1: number,
    duration: number,
    amp: number,
    pan = 0,
    opts: BeepOptions = {},
  ): void {
    const attack = Math.max(0.0005, opts.attack ?? 0.004);
    const release = Math.max(0.001, opts.release ?? 0.02);
    const decayTau = opts.decayTau ?? 0;
    const h2 = opts.harmonic2 ?? 0;
    const h3 = opts.harmonic3 ?? 0;
    const len = Math.max(16, Math.ceil(duration * sr));
    let phase = 0;
    const [panL, panR] = panGains(pan);
    this.voices.push({
      startSample,
      lengthSamples: len,
      panL,
      panR,
      tick: (k) => {
        const t = k / sr;
        const f = lerp(f0, f1, clamp(t / Math.max(1e-4, duration), 0, 1));
        phase += f / sr;
        const att = Math.min(1, t / attack);
        const rel = Math.min(1, Math.max(0, (duration - t) / release));
        const dec = decayTau > 0 ? Math.exp(-t / decayTau) : 1;
        const w = 2 * Math.PI * phase;
        return (Math.sin(w) + h2 * Math.sin(2 * w) + h3 * Math.sin(3 * w)) * amp * att * rel * dec;
      },
    });
  }

  /**
   * 确定性模态冲击：单样本冲激激励模态组（无随机砂砾 burst）。
   * 与 clank 相对：clank 在起音 2ms 内注入随机砂砾激励，modal 只保留纯冲激振铃，
   * 用于去杂音后的核心 / 炮塔 / 城墙材质层。
   */
  modal(
    startSample: number,
    sr: number,
    modes: ReadonlyArray<{ f: number; tau: number; w: number }>,
    amp: number,
    pan = 0,
  ): void {
    let maxTau = 0.01;
    for (const m of modes) maxTau = Math.max(maxTau, m.tau);
    const bank = new ModalBank(modes, sr);
    const [panL, panR] = panGains(pan);
    this.voices.push({
      startSample,
      lengthSamples: Math.max(32, Math.ceil(maxTau * 7 * sr)),
      panL,
      panR,
      tick: (k) => (k === 0 ? bank.process(amp) : bank.process(0)),
    });
  }

  /**
   * 确定性宽带簇：由 partials 个固定频率 / 固定相位的正弦叠加成宽频能量层，
   * 用于替代随机白噪声（爆轰 / 垮塌 / 气浪 / 脆点）——完全确定、无随机砂砾。
   * 线性下扫用解析相位积分（无状态）；幅度按等能量归一，amp 为峰值尺度。
   */
  cluster(
    startSample: number,
    sr: number,
    opts: {
      centerHz: number;
      spreadHz: number;
      partials: number;
      amp: number;
      pan?: number;
      seed?: number;
      /** 指数衰减时间常数（秒）；>0 时 attack + exp(-t/tau)；省略时改用 duration + attack/release */
      tau?: number;
      duration?: number;
      attack?: number;
      release?: number;
      /** 末尾频率 / 起始频率之比（1 = 不扫频，0.5 = 末段降到一半） */
      freqEndRatio?: number;
      /** 权重倾斜：越大越集中在中心频率 */
      tilt?: number;
    },
  ): void {
    const partials = Math.max(2, Math.round(opts.partials));
    const seed = opts.seed ?? 1;
    const tau = opts.tau ?? 0;
    const dur = Math.max(0.008, opts.duration ?? (tau > 0 ? tau * 6.5 : 0.25));
    const freqEndRatio = opts.freqEndRatio ?? 1;
    const tilt = opts.tilt ?? 1.4;
    const attack = Math.max(0.0002, opts.attack ?? 0.0008);
    const release = Math.max(0.0005, opts.release ?? 0.02);
    const [panL, panR] = panGains(opts.pan ?? 0);
    const freqs = new Float64Array(partials);
    const phases = new Float64Array(partials);
    const weights = new Float64Array(partials);
    let sumW2 = 0;
    const golden = 0.6180339887498949;
    const silver = 0.4142135623730951;
    for (let i = 0; i < partials; i++) {
      const u = (i * golden + seed * 0.2731) % 1;
      const v = (i * silver + seed * 0.1379) % 1;
      const centered = u * 2 - 1;
      freqs[i] = Math.max(18, opts.centerHz + centered * opts.spreadHz);
      phases[i] = v * Math.PI * 2;
      const w = 1 / (1 + tilt * Math.abs(centered));
      weights[i] = w;
      sumW2 += w * w;
    }
    const norm = opts.amp / Math.sqrt(Math.max(1e-9, sumW2));
    const len = Math.max(16, Math.ceil(dur * sr));
    const TWO_PI = Math.PI * 2;
    const sweep = (freqEndRatio - 1) / dur;
    this.voices.push({
      startSample,
      lengthSamples: len,
      panL,
      panR,
      tick: (k) => {
        const t = k / sr;
        // 线性扫频相位积分：∫ (f0 + Δf·t/dur) dt = f0·(t + sweep·t²/2)
        const phaseT = TWO_PI * (t + 0.5 * sweep * t * t);
        let s = 0;
        for (let i = 0; i < partials; i++) s += weights[i] * Math.sin(freqs[i] * phaseT + phases[i]);
        let env: number;
        if (tau > 0) {
          env = Math.min(1, t / attack) * Math.exp(-t / tau);
        } else {
          const att = Math.min(1, t / attack);
          const rel = Math.min(1, Math.max(0, (dur - t) / release));
          env = att * rel;
        }
        return s * norm * env;
      },
    });
  }

  /**
   * 滑频谐波层（平滑升降包络 + 确定性幅度调制）：
   * 用于结构应力呻吟、墙体 / 残骸垮塌、冲击波气浪等需要「持续移动」的声层，
   * 替代噪声扫频（scrape / hiss），逐采样解析相位积分。
   */
  swellTone(
    startSample: number,
    sr: number,
    opts: {
      f0: number;
      f1: number;
      duration: number;
      amp: number;
      pan?: number;
      harmonic2?: number;
      harmonic3?: number;
      attack?: number;
      release?: number;
      amHz?: number;
      amDepth?: number;
      phase?: number;
    },
  ): void {
    const dur = Math.max(0.02, opts.duration);
    const len = Math.max(16, Math.ceil(dur * sr));
    const h2 = opts.harmonic2 ?? 0.2;
    const h3 = opts.harmonic3 ?? 0.06;
    const attack = Math.max(0.001, opts.attack ?? dur * 0.12);
    const release = Math.max(0.002, opts.release ?? dur * 0.5);
    const amHz = opts.amHz ?? 0;
    const amDepth = opts.amDepth ?? 0;
    const ph0 = opts.phase ?? 0;
    const TWO_PI = Math.PI * 2;
    const [panL, panR] = panGains(opts.pan ?? 0);
    this.voices.push({
      startSample,
      lengthSamples: len,
      panL,
      panR,
      tick: (k) => {
        const t = k / sr;
        // 线性扫频相位积分：f(t) = f0 + (f1 - f0)·t/dur
        const ph = opts.f0 * t + ((opts.f1 - opts.f0) * t * t) / (2 * dur);
        const w = TWO_PI * ph + ph0;
        const att = Math.min(1, t / attack);
        const rel = Math.min(1, Math.max(0, (dur - t) / release));
        const env = (0.5 - 0.5 * Math.cos(Math.PI * att)) * (0.5 - 0.5 * Math.cos(Math.PI * rel));
        const am = amDepth > 0 && amHz > 0 ? 1 - amDepth * (0.5 - 0.5 * Math.cos(TWO_PI * amHz * t)) : 1;
        return (Math.sin(w) + h2 * Math.sin(2 * w) + h3 * Math.sin(3 * w)) * opts.amp * env * am;
      },
    });
  }

  mixAt(n: number): [number, number] {
    let l = 0;
    let r = 0;
    const arr = this.voices;
    let w = 0;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      const k = n - v.startSample;
      if (k >= v.lengthSamples) continue;
      arr[w++] = v;
      if (k < 0) continue;
      const s = v.tick(k);
      l += s * v.panL;
      r += s * v.panR;
    }
    arr.length = w;
    return [l, r];
  }
}

function renderPool(pool: FxPool, duration: number, sampleRate: number, highpassHz = 24): RenderedBaseAudio {
  const n = Math.round(duration * sampleRate);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const hpL = new Biquad(sampleRate, 'highpass', highpassHz, 0.707);
  const hpR = new Biquad(sampleRate, 'highpass', highpassHz, 0.707);
  for (let i = 0; i < n; i++) {
    const [l, r] = pool.mixAt(i);
    left[i] = hpL.process(l);
    right[i] = hpR.process(r);
  }
  return { left, right, sampleRate, duration: n / sampleRate };
}

function normalizeBaseAudio(
  audio: RenderedBaseAudio,
  targetPeak: number,
  fadeInSec: number,
  fadeOutSec: number,
): RenderedBaseAudio {
  const { left, right, sampleRate } = audio;
  const n = left.length;
  const fi = fadeInSec > 0 ? Math.max(1, Math.round(fadeInSec * sampleRate)) : 0;
  const fo = fadeOutSec > 0 ? Math.max(1, Math.round(fadeOutSec * sampleRate)) : 0;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    let g = 1;
    if (fi > 0 && i < fi) g = i / fi;
    else if (fo > 0 && i >= n - fo) g = Math.max(0, (n - 1 - i) / fo);
    left[i] *= g;
    right[i] *= g;
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  if (peak > 1e-6) {
    const k = targetPeak / peak;
    for (let i = 0; i < n; i++) {
      left[i] *= k;
      right[i] *= k;
    }
  }
  audio.duration = n / sampleRate;
  return audio;
}

/* ───────────────────────── 1. 核心待机低鸣（4.0s 无缝循环） ───────────────────────── */

export interface BaseIdleRenderOptions {
  sampleRate?: number;
  duration?: number;
}

/**
 * 基地核心待机低鸣：A1 55Hz 反应堆基频 + 五度/八度泛音 + 0.5Hz 慢呼吸，
 * 左右微失谐拍频、冷却气流噪声床、极轻电抗器细鸣与每 2s 一次继电器轻响。
 * 全部周期分量严格整除循环长度，噪声床用等功率交叉淡化接缝，输出首尾逐采样连续。
 */
export function renderBaseIdleLoop(options: BaseIdleRenderOptions = {}): RenderedBaseAudio {
  const sr = options.sampleRate ?? BASE_AUDIO_SAMPLE_RATE;
  const duration = options.duration ?? 4.0;
  const n = Math.round(duration * sr);
  const xf = Math.round(0.25 * sr);
  const total = n + xf;
  const rawL = new Float32Array(total);
  const rawR = new Float32Array(total);
  const rngL = mulberry32(8101);
  const rngR = mulberry32(8202);
  const airL = new Biquad(sr, 'bandpass', 320, 0.7);
  const airR = new Biquad(sr, 'bandpass', 332, 0.7);
  const ventL = new Biquad(sr, 'bandpass', 1450, 0.9);
  const ventR = new Biquad(sr, 'bandpass', 1530, 0.9);
  const TWO_PI = Math.PI * 2;

  for (let i = 0; i < total; i++) {
    const t = i / sr;
    const breathe = 0.82 + 0.18 * Math.sin(TWO_PI * 0.5 * t);
    const ventBreath = 0.78 + 0.22 * Math.sin(TWO_PI * 0.25 * t - 0.8);
    // 核心反应堆：基频 + 微失谐拍频 + 五度 + 八度 + 二次谐波
    const coreL =
      Math.sin(TWO_PI * 55 * t) * 0.34 +
      Math.sin(TWO_PI * 55.25 * t + 0.4) * 0.1 +
      Math.sin(TWO_PI * 110 * t + 0.9) * 0.13 +
      Math.sin(TWO_PI * 165 * t + 1.7) * 0.055 +
      Math.sin(TWO_PI * 220 * t) * 0.028;
    const coreR =
      Math.sin(TWO_PI * 55 * t + 0.12) * 0.34 +
      Math.sin(TWO_PI * 54.75 * t + 0.2) * 0.1 +
      Math.sin(TWO_PI * 110 * t + 1.15) * 0.13 +
      Math.sin(TWO_PI * 165 * t + 2.0) * 0.055 +
      Math.sin(TWO_PI * 220 * t + 0.4) * 0.028;
    // 电抗器高频细鸣（极轻，随 0.25Hz 缓慢摆动）
    const inv =
      Math.sin(TWO_PI * 660 * t + 0.3 * Math.sin(TWO_PI * 0.25 * t)) * 0.012 +
      Math.sin(TWO_PI * 1320 * t + 0.6 * Math.sin(TWO_PI * 0.25 * t)) * 0.005;
    // 冷却通风气流床（左右去相关）
    const nL = rngL() * 2 - 1;
    const nR = rngR() * 2 - 1;
    const airLs = airL.process(nL) * 0.55 * ventBreath + ventL.process(nL) * 0.12 * ventBreath;
    const airRs = airR.process(nR) * 0.55 * ventBreath + ventR.process(nR) * 0.12 * ventBreath;
    rawL[i] = (coreL * breathe + inv) * 0.62 + airLs * 0.24;
    rawR[i] = (coreR * breathe + inv) * 0.62 + airRs * 0.24;
  }

  // 每 2 秒一次继电器轻响（位于 1.0s / 3.0s，远离接缝）
  const pool = new FxPool();
  const relayTicks: ReadonlyArray<readonly [number, number]> = [
    [1.0, -0.28],
    [3.0, 0.24],
  ];
  for (let k = 0; k < relayTicks.length; k++) {
    const [sec, pan] = relayTicks[k];
    pool.clank(
      Math.round(sec * sr),
      sr,
      [
        { f: 2150, tau: 0.012, w: 0.6 },
        { f: 3420, tau: 0.008, w: 0.4 },
      ],
      0.05,
      pan,
      8300 + k,
      0.0015,
    );
  }
  for (let i = 0; i < total; i++) {
    const [l, r] = pool.mixAt(i);
    rawL[i] += l * 0.55;
    rawR[i] += r * 0.55;
  }

  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (i < xf) {
      const u = i / xf;
      const gin = Math.sin(u * Math.PI * 0.5);
      const gout = Math.cos(u * Math.PI * 0.5);
      left[i] = rawL[i] * gin + rawL[n + i] * gout;
      right[i] = rawR[i] * gin + rawR[n + i] * gout;
    } else {
      left[i] = rawL[i];
      right[i] = rawR[i];
    }
  }
  return normalizeBaseAudio({ left, right, sampleRate: sr, duration }, 0.7, 0, 0);
}

/* ───────────────────────── 2. 索敌火控锁定（0.6s）与取消 ───────────────────────── */

export interface BaseAcquireRenderOptions {
  sampleRate?: number;
  turretSpec?: BaseTurretSpec;
}

/**
 * 索敌火控锁定：时长严格等于 turretSpec.acquireTime（0.6s）。
 * 三段递进测距脉冲 1175 → 1320 → 1480Hz（电子音高上行表达火控解算推进），
 * 随后 1760 → 2349Hz 双音上行确认 + 继电器落位「咔」，锁定峰值落在结束前一刻。
 */
export function renderBaseAcquireClip(options: BaseAcquireRenderOptions = {}): RenderedBaseAudio {
  const sr = options.sampleRate ?? BASE_AUDIO_SAMPLE_RATE;
  const turret = options.turretSpec ?? BASE_TURRET_SPEC;
  const A = Math.max(0.2, turret.acquireTime);
  const pool = new FxPool();
  const at = (u: number): number => Math.round(clamp(u, 0, 0.98) * A * sr);

  const pulses: ReadonlyArray<{ u: number; f: number; amp: number; pan: number }> = [
    { u: 0.0, f: 1175, amp: 0.3, pan: -0.12 },
    { u: 0.21, f: 1320, amp: 0.34, pan: -0.04 },
    { u: 0.42, f: 1480, amp: 0.38, pan: 0.04 },
  ];
  for (let i = 0; i < pulses.length; i++) {
    const p = pulses[i];
    const s = at(p.u);
    pool.beep(s, sr, p.f, p.f * 1.012, 0.06, p.amp, p.pan, {
      attack: 0.004,
      release: 0.03,
      decayTau: 0.026,
      harmonic2: 0.22,
    });
    pool.clank(
      s,
      sr,
      [
        { f: 2450, tau: 0.01, w: 0.6 },
        { f: 3800, tau: 0.006, w: 0.4 },
      ],
      0.07,
      p.pan,
      7200 + i,
      0.0015,
    );
  }

  // 锁定确认：双音上行 + 继电器落位
  const lockS = at(0.66);
  pool.beep(lockS, sr, 1760, 1760, 0.05, 0.3, 0.06, { attack: 0.003, release: 0.02, harmonic2: 0.18 });
  const lock2 = at(0.745);
  pool.beep(lock2, sr, 2349, 2352, 0.075, 0.38, 0.08, { attack: 0.003, release: 0.035, harmonic2: 0.14 });
  pool.clank(
    lockS,
    sr,
    [
      { f: 640, tau: 0.028, w: 0.6 },
      { f: 1240, tau: 0.018, w: 0.42 },
      { f: 2080, tau: 0.01, w: 0.25 },
    ],
    0.26,
    0.05,
    7210,
  );
  pool.tone(lockS, sr, 132, 84, 0.028, 0.04, 0.18, 0.05);
  pool.clank(
    lock2,
    sr,
    [
      { f: 1880, tau: 0.012, w: 0.6 },
      { f: 3050, tau: 0.008, w: 0.4 },
    ],
    0.16,
    0.08,
    7211,
    0.0015,
  );

  const audio = renderPool(pool, A, sr);
  return normalizeBaseAudio(audio, 0.84, 0.002, 0.025);
}

/** 目标丢失 / 离开射界：1320 → 880Hz 双音下行取消 + 继电器释放 */
export function renderBaseAcquireCancelClip(options: { sampleRate?: number } = {}): RenderedBaseAudio {
  const sr = options.sampleRate ?? BASE_AUDIO_SAMPLE_RATE;
  const duration = 0.34;
  const pool = new FxPool();
  pool.clank(
    0,
    sr,
    [
      { f: 1500, tau: 0.012, w: 0.6 },
      { f: 2600, tau: 0.008, w: 0.4 },
    ],
    0.1,
    -0.05,
    7301,
    0.0015,
  );
  pool.beep(0, sr, 1320, 1310, 0.06, 0.24, -0.05, {
    attack: 0.004,
    release: 0.03,
    decayTau: 0.03,
    harmonic2: 0.2,
  });
  pool.beep(Math.round(0.075 * sr), sr, 880, 872, 0.11, 0.26, 0, {
    attack: 0.004,
    release: 0.06,
    decayTau: 0.055,
    harmonic2: 0.16,
  });
  pool.tone(Math.round(0.085 * sr), sr, 220, 150, 0.05, 0.06, 0.08, 0);
  return normalizeBaseAudio(renderPool(pool, duration, sr), 0.72, 0.002, 0.04);
}

/* ───────────────────────── 3. 炮塔回转伺服（齿频随角速度比例变化） ───────────────────────── */

interface TraverseRaw {
  left: Float32Array;
  right: Float32Array;
}

/**
 * 固定炮座回转伺服内核：以瞬时角速度 omegaAt(t) 驱动所有声学层。
 * - 120 齿座圈齿频 = 120 / 2π × ω（55°/s 时约 18.3Hz），齿轮啮合低频轰鸣按齿频基波 + 2/3 次谐波叠加；
 * - 伺服电机嗡鸣基频随转速上升（84 → 122Hz）、带载时略沉；
 * - 减速器啸叫取齿频 8× / 16× 并受齿频调幅；
 * - 座圈摩擦带通噪声（齿频调幅）+ 壳体低频共鸣 + 极轻液压伺服嘶鸣，左右去相关。
 */
function synthesizeTraverse(
  omegaAt: (t: number) => number,
  duration: number,
  sampleRate: number,
  maxOmega: number,
): TraverseRaw {
  const n = Math.round(duration * sampleRate);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const rngL = mulberry32(9101);
  const rngR = mulberry32(9202);
  const fricL = new Biquad(sampleRate, 'bandpass', 680, 1.15);
  const fricR = new Biquad(sampleRate, 'bandpass', 700, 1.15);
  const houseL = new Biquad(sampleRate, 'bandpass', 250, 2.2);
  const houseR = new Biquad(sampleRate, 'bandpass', 262, 2.2);
  const servoBpL = new Biquad(sampleRate, 'bandpass', 1850, 6.5);
  const servoBpR = new Biquad(sampleRate, 'bandpass', 1960, 6.5);
  const hpL = new Biquad(sampleRate, 'highpass', 24, 0.707);
  const hpR = new Biquad(sampleRate, 'highpass', 24, 0.707);
  const TWO_PI = Math.PI * 2;

  let gearPhase = 0;
  let motorPhase = 0;
  let whinePhase = 0;
  let reducerPhase = 0;

  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const omega = Math.max(0, omegaAt(t));
    const speed01 = clamp(omega / Math.max(1e-6, maxOmega), 0, 1.25);
    const toothHz = (120 / TWO_PI) * omega;
    const motorHz = 84 + 38 * speed01;
    const whineHz = toothHz * 8;
    const reducerHz = toothHz * 16;

    gearPhase += toothHz / sampleRate;
    motorPhase += motorHz / sampleRate;
    whinePhase += whineHz / sampleRate;
    reducerPhase += reducerHz / sampleRate;

    const ripple = 0.55 + 0.45 * Math.cos(TWO_PI * gearPhase);
    const motionEnv = Math.pow(clamp(speed01 * 2.6, 0, 1), 0.8);
    const load = 0.62 + 0.38 * speed01;

    const gear =
      (Math.sin(TWO_PI * gearPhase) * 0.5 +
        Math.sin(TWO_PI * 2 * gearPhase + 0.6) * 0.27 +
        Math.sin(TWO_PI * 3 * gearPhase + 1.1) * 0.13) *
      0.42 *
      motionEnv;
    const motor =
      (Math.sin(TWO_PI * motorPhase) +
        0.4 * Math.sin(TWO_PI * 2 * motorPhase + 0.3) +
        0.16 * Math.sin(TWO_PI * 3 * motorPhase + 0.7)) *
      0.24 *
      (0.32 + 0.68 * motionEnv) *
      (1.08 - 0.12 * load);
    const whine =
      (Math.sin(TWO_PI * whinePhase) * 0.07 + Math.sin(TWO_PI * reducerPhase + 0.5) * 0.035) *
      motionEnv *
      (0.55 + 0.45 * Math.sin(TWO_PI * gearPhase));

    const wnL = rngL() * 2 - 1;
    const wnR = rngR() * 2 - 1;
    const fricLs = fricL.process(wnL) * ripple * motionEnv * 0.2;
    const fricRs = fricR.process(wnR) * ripple * motionEnv * 0.2;
    const houseLs = houseL.process(wnL) * motionEnv * 0.13;
    const houseRs = houseR.process(wnR) * motionEnv * 0.13;
    const servoLs = servoBpL.process(wnL) * 0.022 * motionEnv;
    const servoRs = servoBpR.process(wnR) * 0.022 * motionEnv;

    const common = gear + motor + whine;
    left[i] = hpL.process(common + fricLs + houseLs + servoLs);
    right[i] = hpR.process(common + fricRs + houseRs + servoRs);
  }
  return { left, right };
}

export interface BaseTraverseRenderOptions {
  sampleRate?: number;
  /** 参考转速占最大角速度（55°/s）的比例，默认 1（满速 55°/s） */
  speedFraction?: number;
  turretSpec?: BaseTurretSpec;
  duration?: number;
}

/** 匀速回转无缝循环（默认满速 55°/s，2.0s 循环） */
export function renderBaseTraverseLoop(options: BaseTraverseRenderOptions = {}): RenderedBaseAudio {
  const sr = options.sampleRate ?? BASE_AUDIO_SAMPLE_RATE;
  const turret = options.turretSpec ?? BASE_TURRET_SPEC;
  const ac = deriveBaseDefenseAcoustics(BASE_SPEC, turret);
  const fraction = clamp(options.speedFraction ?? 1, 0.1, 1);
  const duration = options.duration ?? 2.0;
  const n = Math.round(duration * sr);
  const xf = Math.round(0.2 * sr);
  const omega = ac.traverseOmega * fraction;
  const raw = synthesizeTraverse(() => omega, (n + xf) / sr, sr, ac.traverseOmega);

  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (i < xf) {
      const u = i / xf;
      const gin = Math.sin(u * Math.PI * 0.5);
      const gout = Math.cos(u * Math.PI * 0.5);
      left[i] = raw.left[i] * gin + raw.left[n + i] * gout;
      right[i] = raw.right[i] * gin + raw.right[n + i] * gout;
    } else {
      left[i] = raw.left[i];
      right[i] = raw.right[i];
    }
  }
  // 慢速回转更轻：峰值随转速比例下降（满速 0.82，半速约 0.59），与实时播放的响度缩放一致
  const targetPeak = 0.82 * (0.45 + 0.55 * fraction);
  return normalizeBaseAudio({ left, right, sampleRate: sr, duration }, targetPeak, 0, 0);
}

/** 完整回转起停动作（约 2.9s）：静止 → 加速至 55°/s → 匀速 → 制动停稳 */
export function renderBaseTraverseCycle(options: BaseTraverseRenderOptions = {}): RenderedBaseAudio {
  const sr = options.sampleRate ?? BASE_AUDIO_SAMPLE_RATE;
  const turret = options.turretSpec ?? BASE_TURRET_SPEC;
  const ac = deriveBaseDefenseAcoustics(BASE_SPEC, turret);
  const maxOmega = ac.traverseOmega * clamp(options.speedFraction ?? 1, 0.2, 1);
  const duration = 2.9;
  const accel = maxOmega / 0.42;
  const decel = maxOmega / 0.32;
  const omegaAt = (t: number): number => {
    if (t < 0.3) return 0;
    if (t < 0.72) return Math.min(maxOmega, (t - 0.3) * accel);
    if (t < 1.95) return maxOmega;
    if (t < 2.27) return Math.max(0, maxOmega - (t - 1.95) * decel);
    return 0;
  };
  const raw = synthesizeTraverse(omegaAt, duration, sr, ac.traverseOmega);
  const pool = new FxPool();
  const startS = Math.round(0.3 * sr);
  pool.clank(
    startS,
    sr,
    [
      { f: 520, tau: 0.03, w: 0.6 },
      { f: 1080, tau: 0.02, w: 0.4 },
    ],
    0.16,
    -0.1,
    7101,
  );
  pool.tone(startS, sr, 140, 86, 0.03, 0.04, 0.14, -0.1);
  const stopS = Math.round(2.28 * sr);
  pool.clank(
    stopS,
    sr,
    [
      { f: 440, tau: 0.045, w: 0.62 },
      { f: 960, tau: 0.028, w: 0.42 },
      { f: 1850, tau: 0.015, w: 0.25 },
    ],
    0.24,
    0.05,
    7102,
  );
  pool.tone(stopS, sr, 118, 66, 0.04, 0.055, 0.2, 0.05);
  const fx = renderPool(pool, duration, sr);
  for (let i = 0; i < raw.left.length; i++) {
    raw.left[i] += fx.left[i];
    raw.right[i] += fx.right[i];
  }
  return normalizeBaseAudio({ left: raw.left, right: raw.right, sampleRate: sr, duration }, 0.84, 0.02, 0.22);
}

export interface BaseTraverseSlewOptions {
  sampleRate?: number;
  /** 回转角度（度，负值为逆时针），默认 -24°（演示目标方位） */
  angleDeg?: number;
  turretSpec?: BaseTurretSpec;
}

/**
 * 短角回转（演示衔接用）：按 55°/s 极限转速与 0.12s 加减速补偿把炮塔转到 angleDeg 并停稳，
 * 起停带受力闷响与制动落位咔声；-24° 时回转到位耗时约 0.56s，恰好衔接 0.6s 火控锁定。
 */
export function renderBaseTraverseSlew(options: BaseTraverseSlewOptions = {}): RenderedBaseAudio {
  const sr = options.sampleRate ?? BASE_AUDIO_SAMPLE_RATE;
  const turret = options.turretSpec ?? BASE_TURRET_SPEC;
  const ac = deriveBaseDefenseAcoustics(BASE_SPEC, turret);
  const angleRad = (Math.abs(options.angleDeg ?? BASE_DEMO_TARGET.angleDeg) * Math.PI) / 180;
  const maxOmega = ac.traverseOmega;
  const tAcc = 0.12;
  const tDec = 0.12;
  const cruise = Math.max(0, angleRad / maxOmega - tAcc / 2 - tDec / 2);
  const moveDur = tAcc + cruise + tDec;
  const duration = moveDur + 0.36;
  const omegaAt = (t: number): number => {
    if (t <= 0 || t >= moveDur) return 0;
    if (t < tAcc) return (t / tAcc) * maxOmega;
    if (t < tAcc + cruise) return maxOmega;
    return ((moveDur - t) / tDec) * maxOmega;
  };
  const raw = synthesizeTraverse(omegaAt, duration, sr, maxOmega);
  const pool = new FxPool();
  const startS = Math.round(0.01 * sr);
  pool.clank(
    startS,
    sr,
    [
      { f: 520, tau: 0.03, w: 0.6 },
      { f: 1080, tau: 0.02, w: 0.4 },
    ],
    0.15,
    -0.1,
    7111,
  );
  pool.tone(startS, sr, 140, 86, 0.03, 0.04, 0.13, -0.1);
  const stopS = Math.round((moveDur - 0.01) * sr);
  pool.clank(
    stopS,
    sr,
    [
      { f: 440, tau: 0.045, w: 0.62 },
      { f: 960, tau: 0.028, w: 0.42 },
      { f: 1850, tau: 0.015, w: 0.25 },
    ],
    0.22,
    0.05,
    7112,
  );
  pool.tone(stopS, sr, 118, 66, 0.04, 0.055, 0.18, 0.05);
  const fx = renderPool(pool, duration, sr);
  for (let i = 0; i < raw.left.length; i++) {
    raw.left[i] += fx.left[i];
    raw.right[i] += fx.right[i];
  }
  return normalizeBaseAudio(
    { left: raw.left, right: raw.right, sampleRate: sr, duration: raw.left.length / sr },
    0.82,
    0.01,
    0.12,
  );
}

/* ───────────────────────── 4. 固定式标准炮开火 ───────────────────────── */

function fireProfile(turretSpec: BaseTurretSpec): {
  boomF0: number;
  boomF1: number;
  boomTau: number;
  boomGain: number;
  blastHz: number;
  blastTau: number;
  blastGain: number;
  crackHz: number;
  crackGain: number;
  barrelModes: Array<{ f: number; tau: number; w: number }>;
  mech: number;
} {
  const w = turretSpec.weapon;
  const ps = clamp(Math.pow(75 / Math.max(8, w.caliberMm), 0.42), 0.72, 1.45);
  const imp = Math.max(0.05, w.recoilImpulse);
  return {
    boomF0: 92 * ps,
    boomF1: 44 * ps,
    boomTau: 0.14,
    boomGain: 0.92,
    blastHz: 690 * Math.pow(ps, 0.6),
    blastTau: 0.115,
    blastGain: 0.58,
    crackHz: 2750 * ps,
    crackGain: 0.34,
    barrelModes: [
      { f: 505 * ps, tau: 0.082, w: 0.58 },
      { f: 955 * ps, tau: 0.058, w: 0.42 },
      { f: 1680 * ps, tau: 0.034, w: 0.28 },
    ],
    mech: clamp(0.7 + imp * 0.3, 0.7, 1.5),
  };
}

export interface BaseFireRenderOptions {
  sampleRate?: number;
  turretSpec?: BaseTurretSpec;
}

/**
 * 固定式标准炮单发开火（约 2.0s 尾音）：
 * 75mm 膛口冲击（点火脆响 + 双带通燃气爆裂 + 低频冲击体 + 身管金属共振）为底，
 * 叠加固定炮座的 44/88/141Hz 钢制平台共鸣、液压驻退机后坐与复进撞击、
 * 右侧抛壳口黄铜弹壳落在钢甲板上的三连渐弱清响，以及平台上的低频余波尾音。
 */
export function renderBaseFireClip(options: BaseFireRenderOptions = {}): RenderedBaseAudio {
  const sr = options.sampleRate ?? BASE_AUDIO_SAMPLE_RATE;
  const turret = options.turretSpec ?? BASE_TURRET_SPEC;
  const p = fireProfile(turret);
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);
  const duration = 2.0;

  // 1. 点火脆响
  pool.noise(0, sr, 0.055, p.crackHz, 1.3, 0.009, p.crackGain, 'blast', -0.04, 9001);
  // 2. 膛口燃气主爆裂 + 外层高压嘶鸣
  pool.noise(0, sr, p.blastTau * 7, p.blastHz, 0.95, p.blastTau, p.blastGain, 'blast', 0, 9002);
  pool.noise(0, sr, 0.1, p.blastHz * 2.55, 1.4, p.blastTau * 0.42, p.blastGain * 0.34, 'blast', 0.05, 9003);
  // 3. 低频炮口冲击体 + 固定炮座次低频
  pool.tone(0, sr, p.boomF0, p.boomF1, p.boomTau * 0.5, p.boomTau, p.boomGain, 0);
  pool.tone(0, sr, p.boomF1 * 1.4, p.boomF1 * 0.7, p.boomTau * 0.85, p.boomTau * 1.55, p.boomGain * 0.34, 0);
  // 4. 身管金属共振
  pool.clank(0, sr, p.barrelModes, 0.34, 0, 9004, 0.0028);
  // 5. 固定炮座 / 钢甲平台低频共鸣（与车载标准炮最明显的区别）
  pool.clank(
    0,
    sr,
    [
      { f: 44, tau: 0.3, w: 0.52 },
      { f: 88, tau: 0.2, w: 0.36 },
      { f: 141, tau: 0.12, w: 0.24 },
    ],
    0.4,
    0,
    9005,
    0.004,
  );
  // 6. 液压驻退机后坐与复进
  pool.noise(at(0.015), sr, 0.26, 660, 1.1, 0.09, 0.2 * p.mech, 'hiss', 0, 9006, 430);
  const slam = at(0.24);
  pool.clank(
    slam,
    sr,
    [
      { f: 380, tau: 0.036, w: 0.6 },
      { f: 820, tau: 0.024, w: 0.44 },
      { f: 1560, tau: 0.013, w: 0.28 },
    ],
    0.4 * p.mech,
    0.04,
    9007,
  );
  pool.tone(slam, sr, 96, 56, 0.045, 0.06, 0.32 * p.mech, 0.04);
  pool.clank(
    at(0.46),
    sr,
    [
      { f: 1280, tau: 0.013, w: 0.6 },
      { f: 2260, tau: 0.009, w: 0.4 },
    ],
    0.16 * p.mech,
    -0.03,
    9008,
  );
  // 7. 右侧抛壳口：黄铜弹壳落在钢甲板三连渐弱清响
  const casingModes = (f: number): Array<{ f: number; tau: number; w: number }> => [
    { f, tau: 0.04, w: 0.55 },
    { f: f * 1.47, tau: 0.026, w: 0.4 },
    { f: f * 1.88, tau: 0.014, w: 0.25 },
  ];
  pool.clank(at(0.34), sr, casingModes(3260), 0.15, 0.36, 9010, 0.0012);
  pool.clank(at(0.62), sr, casingModes(3420), 0.095, 0.42, 9011, 0.001);
  pool.clank(at(0.8), sr, casingModes(3560), 0.06, 0.46, 9012, 0.001);
  pool.clank(at(0.92), sr, casingModes(3680), 0.035, 0.48, 9013, 0.001);
  // 8. 炮口余波在基地平台上的低频扩散尾音
  pool.noise(at(0.12), sr, 1.2, 170, 0.8, 0.42, 0.11, 'blast', 0, 9020);

  const audio = renderPool(pool, duration, sr);
  return normalizeBaseAudio(audio, 0.86, 0.0005, 0.08);
}

/* ───────────────────────── 5. 自动装填（时长严格等于 2.4s 装填周期） ───────────────────────── */

export interface BaseReloadRenderOptions {
  sampleRate?: number;
  turretSpec?: BaseTurretSpec;
}

/**
 * 固定装弹机单发装填循环：总时长严格等于 baseTurretCycleSeconds（2.4s）。
 * 开闩解锁（0.05R）→ 抛壳（0.16R）→ 推弹电机卷链与 8 次滚轮细响（0.36–0.82R）
 * → 炮弹入膛沉响（0.83R）→ 推弹杆回缩（0.90R）→ 炮闩闭锁重响（0.955R）
 * → 锁定销与就绪继电器（0.975R / 0.988R），闭锁峰值落在 2.4s 结束前一刻。
 */
export function renderBaseReloadClip(options: BaseReloadRenderOptions = {}): RenderedBaseAudio {
  const sr = options.sampleRate ?? BASE_AUDIO_SAMPLE_RATE;
  const turret = options.turretSpec ?? BASE_TURRET_SPEC;
  const R = Math.max(0.2, baseTurretCycleSeconds(turret));
  const pool = new FxPool();
  const at = (u: number): number => Math.round(Math.min(R - 0.045, Math.max(0.008, u * R)) * sr);

  // 1. 炮闩开锁落闩
  pool.noise(at(0.05), sr, 0.075, 1500, 2.2, 0.03, 0.18, 'scrape', -0.12, 9401);
  pool.clank(
    at(0.065),
    sr,
    [
      { f: 620, tau: 0.03, w: 0.6 },
      { f: 1380, tau: 0.018, w: 0.4 },
    ],
    0.3,
    -0.12,
    9402,
  );
  pool.tone(at(0.065), sr, 135, 80, 0.025, 0.04, 0.22, -0.12);
  // 2. 抛壳
  pool.clank(
    at(0.16),
    sr,
    [
      { f: 3050, tau: 0.035, w: 0.55 },
      { f: 4520, tau: 0.022, w: 0.4 },
      { f: 5700, tau: 0.012, w: 0.25 },
    ],
    0.14,
    0.34,
    9403,
    0.0012,
  );
  pool.clank(
    at(0.23),
    sr,
    [
      { f: 3180, tau: 0.024, w: 0.6 },
      { f: 4680, tau: 0.015, w: 0.4 },
    ],
    0.07,
    0.42,
    9404,
    0.001,
  );
  // 3. 推弹电机卷链：电机升频 + 链轮噪声 + 滚轮细响
  const ramStart = at(0.36);
  const ramDur = R * 0.46;
  pool.beep(ramStart, sr, 78, 96, ramDur, 0.2, 0, {
    attack: 0.09,
    release: 0.13,
    harmonic2: 0.36,
    harmonic3: 0.12,
  });
  pool.beep(ramStart, sr, 156, 192, ramDur, 0.065, 0, { attack: 0.1, release: 0.14, harmonic2: 0.2 });
  pool.noise(ramStart, sr, ramDur, 560, 1.3, ramDur * 0.5, 0.16, 'hiss', 0.02, 9405, 760);
  for (let i = 0; i < 8; i++) {
    const s = at(0.385 + i * 0.056);
    pool.clank(
      s,
      sr,
      [
        { f: 1420 + i * 30, tau: 0.008, w: 0.6 },
        { f: 2480 + i * 40, tau: 0.005, w: 0.4 },
      ],
      0.065,
      -0.18 + (i % 2) * 0.36,
      9500 + i,
      0.0012,
    );
  }
  // 4. 炮弹入膛沉响
  pool.tone(at(0.83), sr, 105, 58, 0.04, 0.07, 0.44, 0);
  pool.clank(
    at(0.83),
    sr,
    [
      { f: 360, tau: 0.05, w: 0.6 },
      { f: 760, tau: 0.03, w: 0.42 },
      { f: 1420, tau: 0.016, w: 0.28 },
    ],
    0.36,
    0,
    9410,
  );
  pool.noise(at(0.83), sr, 0.08, 620, 1.6, 0.04, 0.1, 'scrape', 0.05, 9411, 420);
  // 5. 推弹杆回缩
  pool.noise(at(0.9), sr, 0.1, 900, 1.5, 0.05, 0.1, 'scrape', -0.08, 9412, 620);
  // 6. 炮闩闭锁重响（锚定装填结束前一刻）
  const lockS = at(0.955);
  pool.clank(
    lockS,
    sr,
    [
      { f: 300, tau: 0.065, w: 0.62 },
      { f: 620, tau: 0.042, w: 0.45 },
      { f: 1280, tau: 0.024, w: 0.3 },
      { f: 2100, tau: 0.012, w: 0.2 },
    ],
    0.5,
    0,
    9420,
  );
  pool.tone(lockS, sr, 92, 52, 0.035, 0.08, 0.42, 0);
  // 7. 锁定销与就绪继电器
  pool.clank(
    at(0.975),
    sr,
    [
      { f: 1780, tau: 0.014, w: 0.6 },
      { f: 2950, tau: 0.009, w: 0.4 },
    ],
    0.26,
    0.04,
    9421,
    0.0015,
  );
  pool.clank(
    at(0.988),
    sr,
    [
      { f: 2500, tau: 0.008, w: 0.6 },
      { f: 3900, tau: 0.005, w: 0.4 },
    ],
    0.1,
    -0.04,
    9422,
    0.0015,
  );

  const audio = renderPool(pool, R, sr);
  return normalizeBaseAudio(audio, 0.82, 0.004, 0.035);
}

/* ───────────────────────── 6. 基地核心受击（重做：纯确定性、无随机噪声） ───────────────────────── */

export interface BaseHitAudioInput {
  /** 是否击穿（false = 未击穿 / 跳弹） */
  penetrating: boolean;
  /** 本次命中实际扣除的耐久（伤害值） */
  damage: number;
  weaponId: WeaponKind;
}

/**
 * 用真实弹道结算把「武器 + 距离」映射成受击音效输入：
 * 复用 evaluateWeaponAgainstBase（DEF 300 / 距离衰减 / 未击穿门槛），
 * 机枪 / 轻炮在多数距离下为未击穿跳弹，标准炮 / 重炮为击穿并携带真实伤害值。
 */
export function classifyBaseHitAudio(
  weaponId: WeaponKind,
  distance = 0,
  spec: BaseSpec = BASE_SPEC,
): BaseHitAudioInput {
  const weapon = getWeaponSpec(weaponId);
  const hit = evaluateWeaponAgainstBase(weapon, distance, spec);
  return { penetrating: hit.damage > 0, damage: hit.damage, weaponId };
}

export interface BaseHitRenderOptions {
  sampleRate?: number;
  /** 是否击穿，默认 false（跳弹） */
  penetrating?: boolean;
  /** 实际伤害（用于缩放击穿强度，0–520），默认 240 */
  damage?: number;
  /** 命中来源武器（微调音色；重炮补次低频与碎片） */
  weaponId?: WeaponKind;
}

/** 基地核心受击：未击穿为高模态金属跳弹 + 下滑跳飞音；击穿为厚甲闷爆 + 板腔共鸣 + 受击警报滴答 */
export function renderBaseHitClip(options: BaseHitRenderOptions = {}): RenderedBaseAudio {
  const sr = options.sampleRate ?? BASE_AUDIO_SAMPLE_RATE;
  const penetrating = options.penetrating ?? false;
  if (!penetrating) return renderBaseDeflectHit(sr, options.weaponId);
  return renderBasePenetrateHit(sr, options.damage ?? 240, options.weaponId);
}

function renderBaseDeflectHit(sr: number, weaponId?: WeaponKind): RenderedBaseAudio {
  const duration = 0.55;
  const bright = weaponId === 'machine-gun' ? 1.1 : 1;
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);

  // 1. 撞击脆点：确定性高频正弦簇（替代白噪声，无随机砂砾）
  pool.cluster(0, sr, {
    centerHz: 3600 * bright,
    spreadHz: 1500,
    partials: 7,
    tau: 0.007,
    amp: 0.28,
    pan: -0.06,
    seed: 1,
  });
  // 2. 高模态金属跳弹「锵—」（单冲激激励，无随机 burst）
  pool.modal(
    0,
    sr,
    [
      { f: 880 * bright, tau: 0.06, w: 0.5 },
      { f: 1520 * bright, tau: 0.045, w: 0.42 },
      { f: 2480 * bright, tau: 0.03, w: 0.32 },
      { f: 3720 * bright, tau: 0.018, w: 0.2 },
    ],
    0.46,
    -0.1,
  );
  pool.tone(0, sr, 150, 90, 0.03, 0.035, 0.22, 0);
  // 3. 跳飞下滑音（子弹被厚甲弹开的尖锐余音）
  pool.beep(at(0.012), sr, 2600, 1500, 0.11, 0.1, 0.1, {
    attack: 0.006,
    release: 0.06,
    decayTau: 0.09,
    harmonic2: 0.08,
  });
  // 4. 装甲表面二次轻响
  pool.modal(
    at(0.16),
    sr,
    [
      { f: 1200, tau: 0.02, w: 0.6 },
      { f: 2100, tau: 0.012, w: 0.4 },
    ],
    0.06,
    0.1,
  );
  return normalizeBaseAudio(renderPool(pool, duration, sr), 0.74, 0.0005, 0.06);
}

function renderBasePenetrateHit(sr: number, damage: number, weaponId?: WeaponKind): RenderedBaseAudio {
  const duration = 1.5;
  const k = clamp((Number.isFinite(damage) ? damage : 240) / BASE_DEMO_HEAVY_DAMAGE, 0.12, 1);
  const heavy = weaponId === 'heavy-cannon';
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);

  // 1. 厚甲闷爆：低频冲击 + 次低频下潜
  pool.tone(0, sr, lerp(76, 48, k), lerp(42, 21, k), 0.07, lerp(0.1, 0.26, k), lerp(0.5, 1.0, k), 0);
  pool.tone(0, sr, 46, 20, 0.18, 0.42, 0.36 * k, 0);
  // 确定性宽带爆轰簇（替代噪声 blast）+ 撞击脆点簇
  pool.cluster(0, sr, {
    centerHz: lerp(520, 250, k),
    spreadHz: lerp(280, 130, k),
    partials: 16,
    tau: lerp(0.1, 0.22, k),
    amp: lerp(0.55, 0.9, k),
    seed: 11,
    freqEndRatio: 0.55,
  });
  pool.cluster(0, sr, {
    centerHz: 2400,
    spreadHz: 1200,
    partials: 6,
    tau: 0.008,
    amp: lerp(0.26, 0.4, k),
    pan: -0.04,
    seed: 12,
  });
  // 2. 厚甲板腔模态（DEF 300：比坦克装甲更低、更闷）
  pool.modal(
    0,
    sr,
    [
      { f: 118, tau: 0.16, w: 0.5 },
      { f: 236, tau: 0.11, w: 0.4 },
      { f: 470, tau: 0.065, w: 0.3 },
      { f: 940, tau: 0.032, w: 0.18 },
    ],
    lerp(0.3, 0.52, k),
    0,
  );
  // 3. 结构应力呻吟：确定性低频调制滑频层（替代噪声 scrape）
  pool.swellTone(at(0.04), sr, {
    f0: 150,
    f1: 96,
    duration: 0.5,
    amp: lerp(0.1, 0.2, k),
    pan: 0.05,
    harmonic2: 0.32,
    harmonic3: 0.12,
    attack: 0.07,
    release: 0.3,
    amHz: 27,
    amDepth: 0.32,
  });
  // 4. 重炮额外：碎片飞溅与残响
  if (heavy || k > 0.85) {
    const debris: ReadonlyArray<readonly [number, number, number]> = [
      [0.18, -0.24, 0.1],
      [0.31, 0.28, 0.08],
      [0.47, -0.1, 0.06],
    ];
    for (let i = 0; i < debris.length; i++) {
      const [sec, pan, amp] = debris[i];
      pool.modal(
        at(sec),
        sr,
        [
          { f: 420 + i * 90, tau: 0.04, w: 0.55 },
          { f: 860 + i * 140, tau: 0.025, w: 0.4 },
          { f: 1540 + i * 200, tau: 0.014, w: 0.25 },
        ],
        amp * Math.max(0.6, k),
        pan,
      );
    }
    pool.tone(at(0.06), sr, 42, 26, 0.22, 0.32, 0.16 * k, 0);
  }
  // 5. 基地受击警报滴答（双音下行，仅击穿触发）
  pool.beep(at(0.26), sr, 880, 878, 0.055, 0.14, -0.04, {
    attack: 0.005,
    release: 0.02,
    decayTau: 0.035,
    harmonic2: 0.16,
  });
  pool.beep(at(0.34), sr, 660, 658, 0.085, 0.14, 0.04, {
    attack: 0.005,
    release: 0.03,
    decayTau: 0.05,
    harmonic2: 0.14,
  });

  return normalizeBaseAudio(renderPool(pool, duration, sr), 0.86, 0.0005, 0.12);
}

/* ───────────────────────── 6b. 基地炮塔受击与爆炸（主炮塔 / 副炮塔） ───────────────────────── */

export type BaseTurretRole = 'main' | 'secondary';
export const BASE_TURRET_ROLES: readonly BaseTurretRole[] = ['main', 'secondary'];

/** 炮塔角色 → 炮塔规格（主炮塔 HP 1200 / DEF 300，副炮塔 HP 500 / DEF 180） */
export function baseTurretSpecOfRole(role: BaseTurretRole): BaseTurretSpec {
  return role === 'main' ? BASE_TURRET_SPEC : BASE_SECONDARY_TURRET_SPEC;
}

/** 用真实弹道结算 classify 炮塔受击（复用 evaluateHit + 炮塔 DEF，与 applyTurretHit 同一口径） */
export function classifyBaseTurretHitAudio(
  role: BaseTurretRole,
  weaponId: WeaponKind,
  distance = 0,
): BaseHitAudioInput {
  const weapon = getWeaponSpec(weaponId);
  const hit = evaluateHit(weapon, baseTurretSpecOfRole(role).defense, { distance });
  return { penetrating: hit.damage > 0, damage: hit.damage, weaponId };
}

export interface BaseTurretHitRenderOptions {
  sampleRate?: number;
  /** 炮塔角色：main = 门楼主炮塔，secondary = 角楼副炮塔，默认 main */
  role?: BaseTurretRole;
  /** 是否击穿，默认 false（跳弹） */
  penetrating?: boolean;
  /** 实际伤害（缩放击穿强度，0–520），默认 240 */
  damage?: number;
  weaponId?: WeaponKind;
}

/** 炮塔受击：未击穿为壳体高模态跳弹；击穿为壳体闷爆 + 壳体模态 + 局部告警滴答 */
export function renderBaseTurretHitClip(options: BaseTurretHitRenderOptions = {}): RenderedBaseAudio {
  const sr = options.sampleRate ?? BASE_AUDIO_SAMPLE_RATE;
  const role = options.role ?? 'main';
  if (!(options.penetrating ?? false)) return renderBaseTurretDeflect(sr, role);
  return renderBaseTurretPenetrate(sr, role, options.damage ?? 240, options.weaponId);
}

function renderBaseTurretDeflect(sr: number, role: BaseTurretRole): RenderedBaseAudio {
  const duration = 0.5;
  const scale = role === 'secondary' ? 1.12 : 1;
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);

  // 1. 撞击脆点（确定性高频簇）
  pool.cluster(0, sr, {
    centerHz: 3900 * scale,
    spreadHz: 1600,
    partials: 7,
    tau: 0.006,
    amp: 0.26,
    pan: -0.05,
    seed: 31,
  });
  // 2. 炮塔壳体高模态跳弹「锵—」（比核心 880/1520 更高更薄）
  pool.modal(
    0,
    sr,
    [
      { f: 1040 * scale, tau: 0.05, w: 0.5 },
      { f: 1780 * scale, tau: 0.038, w: 0.42 },
      { f: 2860 * scale, tau: 0.026, w: 0.32 },
      { f: 4100 * scale, tau: 0.016, w: 0.2 },
    ],
    0.44,
    -0.08,
  );
  // 3. 座圈 / 塔体低频体
  pool.tone(
    0,
    sr,
    170 * (role === 'secondary' ? 1.18 : 1),
    100,
    0.03,
    0.03,
    role === 'secondary' ? 0.14 : 0.2,
    0,
  );
  // 4. 跳飞下滑音
  pool.beep(at(0.01), sr, 2900 * scale, 1700, 0.1, 0.1, 0.08, {
    attack: 0.006,
    release: 0.055,
    decayTau: 0.085,
    harmonic2: 0.08,
  });
  // 5. 壳体二次轻响
  pool.modal(
    at(0.14),
    sr,
    [
      { f: 1380 * scale, tau: 0.018, w: 0.6 },
      { f: 2280 * scale, tau: 0.011, w: 0.4 },
    ],
    0.055,
    0.09,
  );
  return normalizeBaseAudio(renderPool(pool, duration, sr), 0.72, 0.0005, 0.05);
}

function renderBaseTurretPenetrate(
  sr: number,
  role: BaseTurretRole,
  damage: number,
  weaponId?: WeaponKind,
): RenderedBaseAudio {
  const duration = 1.2;
  const secondary = role === 'secondary';
  const k = clamp((Number.isFinite(damage) ? damage : 240) / BASE_DEMO_HEAVY_DAMAGE, 0.15, 1);
  const heavy = weaponId === 'heavy-cannon';
  const scale = secondary ? 1.16 : 1;
  // 副炮塔更薄更轻（HP 500 / DEF 180）：低频体与壳体模态分量更少
  const mass = secondary ? 0.62 : 1;
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);

  // 1. 壳体闷爆 + 次低频
  pool.tone(
    0,
    sr,
    lerp(96, 62, k) * (secondary ? 1.12 : 1),
    lerp(56, 30, k) * (secondary ? 1.12 : 1),
    0.06,
    lerp(0.08, 0.2, k) * (secondary ? 0.8 : 1),
    lerp(0.36, 0.88, k) * mass,
    0,
  );
  pool.tone(0, sr, lerp(52, 30, k) * (secondary ? 1.15 : 1), 24, 0.16, 0.3, 0.24 * k * mass, 0);
  // 2. 确定性爆裂簇 + 撞击脆点
  pool.cluster(0, sr, {
    centerHz: lerp(560, 300, k) * scale,
    spreadHz: lerp(280, 150, k),
    partials: 14,
    tau: lerp(0.06, 0.2, k),
    amp: lerp(0.38, 0.82, k),
    seed: 41,
    freqEndRatio: 0.55,
  });
  pool.cluster(0, sr, {
    centerHz: 2600 * scale,
    spreadHz: 1200,
    partials: 6,
    tau: 0.008,
    amp: lerp(0.24, 0.36, k),
    pan: -0.04,
    seed: 42,
  });
  // 3. 炮塔壳体模态（比核心 118/236 更高、比坦克 148/296 更「箱式」）
  pool.modal(
    0,
    sr,
    [
      { f: 160 * scale, tau: 0.13, w: 0.5 },
      { f: 320 * scale, tau: 0.09, w: 0.42 },
      { f: 620 * scale, tau: 0.055, w: 0.32 },
      { f: 1180 * scale, tau: 0.03, w: 0.22 },
      { f: 2040 * scale, tau: 0.016, w: 0.14 },
    ],
    lerp(0.28, 0.46, k) * (secondary ? 0.85 : 1),
    0,
  );
  // 4. 座圈应力层（确定性调制滑频）
  pool.swellTone(at(0.03), sr, {
    f0: 170 * scale,
    f1: 110 * scale,
    duration: 0.4,
    amp: lerp(0.08, 0.16, k) * mass,
    pan: 0.04,
    harmonic2: 0.3,
    harmonic3: 0.1,
    attack: 0.06,
    release: 0.24,
    amHz: 31,
    amDepth: 0.3,
  });
  // 5. 重炮 / 重伤额外碎片与残响
  if (heavy || k > 0.85) {
    const debris: ReadonlyArray<readonly [number, number, number]> = [
      [0.15, -0.22, 0.09],
      [0.27, 0.24, 0.07],
      [0.4, -0.08, 0.05],
    ];
    for (let i = 0; i < debris.length; i++) {
      const [sec, pan, amp] = debris[i];
      pool.modal(
        at(sec),
        sr,
        [
          { f: (460 + i * 90) * scale, tau: 0.035, w: 0.55 },
          { f: (940 + i * 150) * scale, tau: 0.022, w: 0.4 },
          { f: (1680 + i * 210) * scale, tau: 0.012, w: 0.25 },
        ],
        amp * Math.max(0.6, k) * (secondary ? 0.85 : 1),
        pan,
      );
    }
    pool.tone(at(0.05), sr, 44 * scale, 28, 0.26, 0.34, 0.24 * k * mass, 0.04);
  }
  // 6. 炮塔局部告警滴答（比核心 880/660 略高，表达局部设备告警）
  pool.beep(at(0.22), sr, 980, 978, 0.05, 0.08, -0.03, {
    attack: 0.005,
    release: 0.02,
    decayTau: 0.032,
    harmonic2: 0.16,
  });
  pool.beep(at(0.3), sr, 735, 733, 0.075, 0.08, 0.03, {
    attack: 0.005,
    release: 0.03,
    decayTau: 0.045,
    harmonic2: 0.14,
  });

  return normalizeBaseAudio(renderPool(pool, duration, sr), 0.84, 0.0005, 0.1);
}

export interface BaseTurretExplodeRenderOptions {
  sampleRate?: number;
  /** 炮塔角色：main = 主炮塔（2.6s），secondary = 副炮塔（1.8s） */
  role?: BaseTurretRole;
}

/** 炮塔被摧毁爆炸：主炮塔（门楼塔顶，75mm 弹药两连补爆 + 转盘落座）/ 副炮塔（角楼塔顶，弹链爆燃） */
export function renderBaseTurretExplodeClip(options: BaseTurretExplodeRenderOptions = {}): RenderedBaseAudio {
  const sr = options.sampleRate ?? BASE_AUDIO_SAMPLE_RATE;
  return (options.role ?? 'main') === 'main' ? renderTurretExplodeMain(sr) : renderTurretExplodeSecondary(sr);
}

function renderTurretExplodeMain(sr: number): RenderedBaseAudio {
  const duration = 2.6;
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);

  // 1. 主爆：炮塔壳体殉爆 + 低频下潜 + 次低频 + 确定性爆轰簇 + 点火脆裂
  pool.tone(0, sr, 66, 22, 0.42, 0.5, 0.92, 0);
  pool.tone(0, sr, 98, 38, 0.3, 0.26, 0.44, 0);
  pool.cluster(0, sr, {
    centerHz: 230,
    spreadHz: 150,
    partials: 18,
    tau: 0.32,
    amp: 0.8,
    seed: 51,
    freqEndRatio: 0.45,
  });
  pool.cluster(0, sr, {
    centerHz: 2300,
    spreadHz: 1300,
    partials: 8,
    tau: 0.015,
    amp: 0.32,
    pan: -0.03,
    seed: 52,
  });
  // 2. 门楼塔钢构与炮塔壳体模态
  pool.modal(
    0,
    sr,
    [
      { f: 48, tau: 0.42, w: 0.5 },
      { f: 96, tau: 0.3, w: 0.42 },
      { f: 168, tau: 0.2, w: 0.34 },
      { f: 310, tau: 0.12, w: 0.26 },
      { f: 620, tau: 0.06, w: 0.18 },
      { f: 1240, tau: 0.03, w: 0.12 },
    ],
    0.46,
    0,
  );
  // 3. 立体声去相关冲击波下扫（左右各一层确定性宽带簇）
  pool.cluster(at(0.02), sr, {
    centerHz: 880,
    spreadHz: 420,
    partials: 12,
    duration: 0.62,
    attack: 0.03,
    release: 0.42,
    amp: 0.2,
    pan: -0.42,
    seed: 53,
    freqEndRatio: 0.26,
  });
  pool.cluster(at(0.02), sr, {
    centerHz: 940,
    spreadHz: 460,
    partials: 12,
    duration: 0.62,
    attack: 0.03,
    release: 0.42,
    amp: 0.2,
    pan: 0.42,
    seed: 54,
    freqEndRatio: 0.26,
  });
  // 4. 75mm 定装弹药两连殉爆（0.22s / 0.5s）
  const pops: ReadonlyArray<{ t: number; f: number; pan: number; amp: number; seed: number }> = [
    { t: 0.22, f: 520, pan: -0.24, amp: 0.36, seed: 55 },
    { t: 0.5, f: 440, pan: 0.26, amp: 0.3, seed: 56 },
  ];
  for (const p of pops) {
    const s = at(p.t);
    pool.tone(s, sr, 86, 34, 0.08, 0.16, p.amp, p.pan);
    pool.cluster(s, sr, {
      centerHz: p.f,
      spreadHz: p.f * 0.55,
      partials: 10,
      tau: 0.11,
      amp: p.amp * 1.15,
      pan: p.pan,
      seed: p.seed,
      freqEndRatio: 0.6,
    });
    pool.modal(
      s,
      sr,
      [
        { f: p.f * 1.1, tau: 0.045, w: 0.55 },
        { f: p.f * 2.1, tau: 0.028, w: 0.4 },
        { f: p.f * 3.6, tau: 0.015, w: 0.25 },
      ],
      p.amp * 0.7,
      p.pan,
    );
  }
  // 5. 转盘落座 / 炮塔倾斜闷响（0.85s）
  pool.tone(at(0.85), sr, 74, 40, 0.05, 0.16, 0.42, 0.04);
  pool.modal(
    at(0.85),
    sr,
    [
      { f: 190, tau: 0.14, w: 0.55 },
      { f: 380, tau: 0.09, w: 0.42 },
      { f: 760, tau: 0.045, w: 0.28 },
    ],
    0.34,
    0.04,
  );
  // 6. 残骸碎片（渐弱）
  const debris: ReadonlyArray<readonly [number, number, number]> = [
    [0.66, -0.3, 0.16],
    [1.05, 0.28, 0.13],
    [1.42, -0.12, 0.1],
    [1.78, 0.2, 0.07],
  ];
  for (let i = 0; i < debris.length; i++) {
    const [sec, pan, amp] = debris[i];
    pool.modal(
      at(sec),
      sr,
      [
        { f: 420 + i * 45, tau: 0.05, w: 0.55 },
        { f: 880 + i * 70, tau: 0.03, w: 0.4 },
        { f: 1620 + i * 110, tau: 0.016, w: 0.25 },
      ],
      amp,
      pan,
    );
  }
  // 7. 低频余震
  pool.tone(at(1.15), sr, 36, 20, 0.5, 0.72, 0.24, 0);

  return normalizeBaseAudio(renderPool(pool, duration, sr), 0.9, 0.0005, 0.25);
}

function renderTurretExplodeSecondary(sr: number): RenderedBaseAudio {
  const duration = 1.8;
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);

  // 1. 主爆：较小体量（角楼副炮塔 HP 500）—— 频率更高、低频更轻
  pool.tone(0, sr, 92, 36, 0.3, 0.32, 0.58, 0);
  pool.tone(0, sr, 136, 56, 0.2, 0.16, 0.22, 0);
  pool.cluster(0, sr, {
    centerHz: 440,
    spreadHz: 200,
    partials: 15,
    tau: 0.16,
    amp: 0.56,
    seed: 61,
    freqEndRatio: 0.5,
  });
  pool.cluster(0, sr, {
    centerHz: 2900,
    spreadHz: 1500,
    partials: 8,
    tau: 0.012,
    amp: 0.32,
    pan: 0.04,
    seed: 62,
  });
  pool.modal(
    0,
    sr,
    [
      { f: 96, tau: 0.22, w: 0.46 },
      { f: 190, tau: 0.16, w: 0.4 },
      { f: 380, tau: 0.1, w: 0.32 },
      { f: 720, tau: 0.055, w: 0.24 },
      { f: 1400, tau: 0.03, w: 0.16 },
    ],
    0.34,
    0,
  );
  // 2. 速射机枪弹链爆燃：5 连清脆爆点（约 0.07s 间隔，左右交错）
  for (let i = 0; i < 5; i++) {
    const t = 0.09 + i * 0.07 + (i % 2) * 0.008;
    const pan = (i % 2 === 0 ? -1 : 1) * (0.14 + i * 0.03);
    const amp = 0.3 - i * 0.038;
    const s = at(t);
    pool.tone(s, sr, 138 - i * 6, 68, 0.025, 0.035, amp * 0.9, pan);
    pool.cluster(s, sr, {
      centerHz: 880 - i * 42,
      spreadHz: 440,
      partials: 8,
      tau: 0.035,
      amp: amp * 1.35,
      pan,
      seed: 63 + i,
    });
    pool.modal(
      s,
      sr,
      [
        { f: 680 - i * 26, tau: 0.028, w: 0.55 },
        { f: 1360 - i * 52, tau: 0.018, w: 0.4 },
        { f: 2360 - i * 80, tau: 0.01, w: 0.22 },
      ],
      amp * 0.76,
      pan,
    );
  }
  // 3. 角楼塔壁碎裂（0.55s）
  pool.tone(at(0.55), sr, 104, 54, 0.05, 0.1, 0.22, -0.04);
  pool.modal(
    at(0.55),
    sr,
    [
      { f: 280, tau: 0.09, w: 0.55 },
      { f: 560, tau: 0.06, w: 0.42 },
      { f: 1050, tau: 0.035, w: 0.28 },
    ],
    0.28,
    -0.04,
  );
  // 4. 残骸坠落
  const debris: ReadonlyArray<readonly [number, number, number]> = [
    [0.75, 0.26, 0.12],
    [1.05, -0.2, 0.09],
    [1.36, 0.1, 0.06],
  ];
  for (let i = 0; i < debris.length; i++) {
    const [sec, pan, amp] = debris[i];
    pool.modal(
      at(sec),
      sr,
      [
        { f: 380 + i * 55, tau: 0.04, w: 0.55 },
        { f: 790 + i * 90, tau: 0.024, w: 0.4 },
        { f: 1480 + i * 140, tau: 0.013, w: 0.25 },
      ],
      amp,
      pan,
    );
  }
  // 5. 轻微余震
  pool.tone(at(0.9), sr, 58, 32, 0.32, 0.42, 0.09, 0);

  return normalizeBaseAudio(renderPool(pool, duration, sr), 0.82, 0.0005, 0.2);
}

/* ───────────────────────── 6c. 基地城墙受击与炸毁（砖 / 冰 / 钢三材质） ───────────────────────── */

export type BaseWallMaterial = 'brick' | 'ice' | 'steel';
export const BASE_WALL_MATERIALS: readonly BaseWallMaterial[] = ['brick', 'ice', 'steel'];

const BASE_WALL_IDS: Readonly<Record<BaseWallMaterial, number>> = Object.freeze({
  brick: WALL_BRICK,
  ice: WALL_ICE,
  steel: WALL_STEEL,
});

/** 基地城墙材质 → WALL_SPECS 规格（砖 190/520、冰 60/110、钢 200/1000） */
export function baseWallMaterialSpec(material: BaseWallMaterial) {
  return WALL_BY_ID[BASE_WALL_IDS[material]];
}

/** 用真实弹道结算 classify 基地城墙受击（复用 evaluateHit + WALL_SPECS 防御值） */
export function classifyBaseWallHitAudio(
  material: BaseWallMaterial,
  weaponId: WeaponKind,
  distance = 0,
): BaseHitAudioInput {
  const weapon = getWeaponSpec(weaponId);
  const hit = evaluateHit(weapon, baseWallMaterialSpec(material).defense, { distance });
  return { penetrating: hit.damage > 0, damage: hit.damage, weaponId };
}

export interface BaseWallHitRenderOptions {
  sampleRate?: number;
  /** 城墙材质：brick = 砖墙，ice = 冰壁，steel = 钢墙，默认 brick */
  material?: BaseWallMaterial;
  /** 是否击穿，默认 true（基地城墙均会被武器打出伤害；false 为超射程未击穿跳弹） */
  penetrating?: boolean;
  /** 实际伤害（缩放强度，0–520），默认 240 */
  damage?: number;
  weaponId?: WeaponKind;
}

export interface BaseWallExplodeRenderOptions {
  sampleRate?: number;
  /** 城墙材质：brick / ice / steel */
  material?: BaseWallMaterial;
}

/** 基地城墙受击：按材质（砖闷响 / 冰脆鸣 / 钢长余振）+ 伤害强度缩放 */
export function renderBaseWallHitClip(options: BaseWallHitRenderOptions = {}): RenderedBaseAudio {
  const sr = options.sampleRate ?? BASE_AUDIO_SAMPLE_RATE;
  const material = options.material ?? 'brick';
  if (!(options.penetrating ?? true)) return renderWallDeflectHit(sr, material);
  return renderWallPenetrateHit(sr, material, options.damage ?? 240);
}

function renderWallDeflectHit(sr: number, material: BaseWallMaterial): RenderedBaseAudio {
  const duration = 0.36;
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);
  if (material === 'ice') {
    pool.cluster(0, sr, {
      centerHz: 4800,
      spreadHz: 1700,
      partials: 7,
      tau: 0.006,
      amp: 0.24,
      pan: -0.04,
      seed: 73,
    });
    pool.modal(
      0,
      sr,
      [
        { f: 1600, tau: 0.05, w: 0.5 },
        { f: 2700, tau: 0.036, w: 0.42 },
        { f: 4100, tau: 0.022, w: 0.3 },
      ],
      0.34,
      -0.06,
    );
    pool.beep(at(0.008), sr, 3400, 2100, 0.08, 0.07, 0.08, {
      attack: 0.005,
      release: 0.045,
      decayTau: 0.06,
      harmonic2: 0.08,
    });
  } else if (material === 'steel') {
    pool.cluster(0, sr, {
      centerHz: 3400,
      spreadHz: 1300,
      partials: 7,
      tau: 0.006,
      amp: 0.24,
      pan: -0.05,
      seed: 74,
    });
    pool.modal(
      0,
      sr,
      [
        { f: 520, tau: 0.08, w: 0.5 },
        { f: 1060, tau: 0.056, w: 0.42 },
        { f: 1960, tau: 0.036, w: 0.3 },
        { f: 3100, tau: 0.02, w: 0.2 },
      ],
      0.38,
      -0.06,
    );
    pool.tone(0, sr, 130, 78, 0.03, 0.04, 0.2, 0);
    pool.beep(at(0.01), sr, 2300, 1400, 0.09, 0.07, 0.08, {
      attack: 0.006,
      release: 0.05,
      decayTau: 0.07,
      harmonic2: 0.08,
    });
  } else {
    pool.cluster(0, sr, {
      centerHz: 2800,
      spreadHz: 1100,
      partials: 7,
      tau: 0.006,
      amp: 0.22,
      pan: -0.05,
      seed: 72,
    });
    pool.modal(
      0,
      sr,
      [
        { f: 320, tau: 0.045, w: 0.5 },
        { f: 640, tau: 0.03, w: 0.42 },
        { f: 1240, tau: 0.018, w: 0.3 },
      ],
      0.34,
      -0.06,
    );
    pool.tone(0, sr, 170, 100, 0.025, 0.03, 0.18, 0);
    pool.beep(at(0.01), sr, 1900, 1200, 0.08, 0.06, 0.08, {
      attack: 0.006,
      release: 0.045,
      decayTau: 0.06,
      harmonic2: 0.08,
    });
  }
  return normalizeBaseAudio(renderPool(pool, duration, sr), 0.68, 0.0005, 0.04);
}

function renderWallPenetrateHit(sr: number, material: BaseWallMaterial, damage: number): RenderedBaseAudio {
  const k = clamp((Number.isFinite(damage) ? damage : 240) / BASE_DEMO_HEAVY_DAMAGE, 0.12, 1);
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);

  if (material === 'ice') {
    const duration = 0.46;
    // 1. 冰裂脆点（确定性高频簇）
    pool.cluster(0, sr, {
      centerHz: 5200,
      spreadHz: 1800,
      partials: 8,
      tau: 0.008,
      amp: lerp(0.3, 0.42, k),
      pan: -0.04,
      seed: 71,
    });
    // 2. 冰晶高模态脆鸣（2100 / 3350 / 4800 / 6400Hz）
    pool.modal(
      0,
      sr,
      [
        { f: 2100, tau: 0.09, w: 0.5 },
        { f: 3350, tau: 0.06, w: 0.42 },
        { f: 4800, tau: 0.04, w: 0.32 },
        { f: 6400, tau: 0.025, w: 0.2 },
      ],
      lerp(0.32, 0.46, k),
      -0.04,
    );
    // 3. 下滑冰屑滑音 + 极轻低频体
    pool.beep(at(0.008), sr, 4200, 2600, 0.09, 0.09, 0.08, {
      attack: 0.005,
      release: 0.05,
      decayTau: 0.065,
      harmonic2: 0.06,
    });
    pool.tone(0, sr, 190, 120, 0.03, 0.03, 0.1 * k, 0);
    // 4. 冰屑二次脆响
    pool.modal(
      at(0.12),
      sr,
      [
        { f: 2900, tau: 0.016, w: 0.6 },
        { f: 4600, tau: 0.01, w: 0.4 },
      ],
      0.06 * Math.max(0.6, k),
      0.09,
    );
    return normalizeBaseAudio(renderPool(pool, duration, sr), 0.82, 0.0005, 0.06);
  }

  if (material === 'steel') {
    const duration = 0.7;
    // 1. 金属「哐—」非谐波钢板模态
    pool.modal(
      0,
      sr,
      [
        { f: 280, tau: 0.16, w: 0.5 },
        { f: 540, tau: 0.11, w: 0.42 },
        { f: 1120, tau: 0.07, w: 0.32 },
        { f: 1870, tau: 0.045, w: 0.24 },
        { f: 2960, tau: 0.025, w: 0.16 },
      ],
      lerp(0.32, 0.46, k),
      -0.04,
    );
    // 2. 钢板低频体 + 撞击脆点
    pool.tone(0, sr, 98, 56, 0.04, lerp(0.08, 0.14, k), lerp(0.34, 0.52, k), 0);
    pool.cluster(0, sr, {
      centerHz: 3200,
      spreadHz: 1300,
      partials: 7,
      tau: 0.007,
      amp: lerp(0.2, 0.3, k),
      pan: -0.04,
      seed: 75,
    });
    // 3. 钢面二次回响
    pool.modal(
      at(0.18),
      sr,
      [
        { f: 420, tau: 0.03, w: 0.55 },
        { f: 840, tau: 0.019, w: 0.4 },
        { f: 1650, tau: 0.011, w: 0.25 },
      ],
      0.08 * Math.max(0.6, k),
      0.08,
    );
    return normalizeBaseAudio(renderPool(pool, duration, sr), 0.86, 0.0005, 0.08);
  }

  // 砖墙（陶土砖 / 砖石 / 红砖，DEF 190 / HP 520）
  const duration = 0.6;
  // 1. 砖砌闷响 + 砖面脆裂
  pool.tone(0, sr, 120, 68, 0.05, lerp(0.07, 0.12, k), lerp(0.26, 0.44, k), 0);
  pool.cluster(0, sr, {
    centerHz: 300,
    spreadHz: 160,
    partials: 12,
    tau: lerp(0.05, 0.09, k),
    amp: lerp(0.32, 0.5, k),
    seed: 70,
    freqEndRatio: 0.5,
  });
  pool.cluster(0, sr, {
    centerHz: 1800,
    spreadHz: 900,
    partials: 7,
    tau: 0.008,
    amp: lerp(0.18, 0.28, k),
    pan: -0.04,
    seed: 76,
  });
  // 2. 砖砌中频模态（230 / 460 / 880 / 1650Hz）
  pool.modal(
    0,
    sr,
    [
      { f: 230, tau: 0.07, w: 0.5 },
      { f: 460, tau: 0.048, w: 0.42 },
      { f: 880, tau: 0.03, w: 0.32 },
      { f: 1650, tau: 0.016, w: 0.2 },
    ],
    lerp(0.3, 0.46, k),
    -0.03,
  );
  // 3. 碎砖滚落（2 连）
  pool.modal(
    at(0.14),
    sr,
    [
      { f: 300, tau: 0.03, w: 0.6 },
      { f: 620, tau: 0.018, w: 0.4 },
    ],
    0.09 * Math.max(0.6, k),
    0.1,
  );
  pool.modal(
    at(0.26),
    sr,
    [
      { f: 260, tau: 0.026, w: 0.6 },
      { f: 540, tau: 0.015, w: 0.4 },
    ],
    0.06 * Math.max(0.6, k),
    -0.06,
  );
  return normalizeBaseAudio(renderPool(pool, duration, sr), 0.84, 0.0005, 0.07);
}

/** 基地城墙炸毁：按材质（砖塌落 / 冰碎瀑布 / 钢撕裂） */
export function renderBaseWallExplodeClip(options: BaseWallExplodeRenderOptions = {}): RenderedBaseAudio {
  const sr = options.sampleRate ?? BASE_AUDIO_SAMPLE_RATE;
  const material = options.material ?? 'brick';
  if (material === 'ice') return renderWallExplodeIce(sr);
  if (material === 'steel') return renderWallExplodeSteel(sr);
  return renderWallExplodeBrick(sr);
}

function renderWallExplodeBrick(sr: number): RenderedBaseAudio {
  const duration = 1.4;
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);

  // 1. 主爆：砖墙爆裂闷响
  pool.tone(0, sr, 86, 40, 0.2, 0.22, 0.62, 0);
  pool.cluster(0, sr, {
    centerHz: 240,
    spreadHz: 140,
    partials: 14,
    tau: 0.18,
    amp: 0.55,
    seed: 81,
    freqEndRatio: 0.5,
  });
  // 2. 砖石脆裂 + 砖墙模态
  pool.cluster(0, sr, {
    centerHz: 1600,
    spreadHz: 900,
    partials: 8,
    tau: 0.04,
    amp: 0.32,
    pan: -0.03,
    seed: 82,
  });
  pool.modal(
    0,
    sr,
    [
      { f: 120, tau: 0.16, w: 0.5 },
      { f: 240, tau: 0.1, w: 0.42 },
      { f: 470, tau: 0.06, w: 0.32 },
      { f: 900, tau: 0.03, w: 0.2 },
    ],
    0.38,
    0,
  );
  // 3. 碎砖滚落（4 连渐弱，左右交错）
  const falls: ReadonlyArray<readonly [number, number, number]> = [
    [0.3, 0.2, 0.13],
    [0.52, -0.24, 0.1],
    [0.76, 0.12, 0.075],
    [1.02, -0.1, 0.05],
  ];
  for (let i = 0; i < falls.length; i++) {
    const [sec, pan, amp] = falls[i];
    pool.modal(
      at(sec),
      sr,
      [
        { f: 280 - i * 18, tau: 0.038, w: 0.55 },
        { f: 560 - i * 36, tau: 0.024, w: 0.4 },
        { f: 1040 - i * 60, tau: 0.013, w: 0.25 },
      ],
      amp,
      pan,
    );
  }
  // 4. 低频余震
  pool.tone(at(0.2), sr, 40, 24, 0.3, 0.5, 0.2, 0);

  return normalizeBaseAudio(renderPool(pool, duration, sr), 0.88, 0.0005, 0.15);
}

function renderWallExplodeIce(sr: number): RenderedBaseAudio {
  const duration = 1.1;
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);

  // 1. 冰壁爆裂脆点（确定性高频簇）+ 轻量低频爆体
  pool.cluster(0, sr, {
    centerHz: 5800,
    spreadHz: 2000,
    partials: 8,
    tau: 0.012,
    amp: 0.36,
    pan: 0.03,
    seed: 91,
  });
  pool.tone(0, sr, 170, 84, 0.08, 0.09, 0.22, 0);
  pool.cluster(0, sr, {
    centerHz: 620,
    spreadHz: 260,
    partials: 10,
    tau: 0.08,
    amp: 0.24,
    seed: 92,
    freqEndRatio: 0.55,
  });
  // 2. 高频碎冰瀑布（10 连冰晶模态串，渐弱，左右交错）
  for (let i = 0; i < 10; i++) {
    const t = 0.12 + i * 0.075 + (i % 2) * 0.006;
    const pan = (i % 2 === 0 ? -1 : 1) * (0.1 + i * 0.035);
    const amp = 0.17 - i * 0.013;
    const f0 = 2200 + (i % 4) * 620;
    pool.modal(
      at(t),
      sr,
      [
        { f: f0, tau: 0.045 - i * 0.002, w: 0.5 },
        { f: f0 * 1.52, tau: 0.03 - i * 0.0015, w: 0.4 },
        { f: f0 * 2.18, tau: 0.018, w: 0.28 },
      ],
      amp,
      pan,
    );
  }
  // 3. 极轻余震
  pool.tone(at(0.14), sr, 160, 72, 0.2, 0.25, 0.06, 0);

  return normalizeBaseAudio(renderPool(pool, duration, sr), 0.84, 0.0005, 0.12);
}

function renderWallExplodeSteel(sr: number): RenderedBaseAudio {
  const duration = 1.9;
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);

  // 1. 钢板撕裂爆轰：低频下潜 + 次低频 + 确定性爆轰簇
  pool.tone(0, sr, 74, 26, 0.4, 0.4, 0.86, 0);
  pool.tone(0, sr, 108, 42, 0.25, 0.22, 0.4, 0);
  pool.cluster(0, sr, {
    centerHz: 200,
    spreadHz: 120,
    partials: 16,
    tau: 0.3,
    amp: 0.66,
    seed: 101,
    freqEndRatio: 0.45,
  });
  // 2. 钢板模态（64 / 128 / 236 / 470 / 940 / 1680Hz）长余振
  pool.modal(
    0,
    sr,
    [
      { f: 64, tau: 0.4, w: 0.5 },
      { f: 128, tau: 0.28, w: 0.42 },
      { f: 236, tau: 0.18, w: 0.34 },
      { f: 470, tau: 0.1, w: 0.26 },
      { f: 940, tau: 0.06, w: 0.18 },
      { f: 1680, tau: 0.03, w: 0.12 },
    ],
    0.46,
    0,
  );
  // 3. 钢板撕裂下滑音（确定性调制滑频 + 下扫簇）
  pool.swellTone(at(0.04), sr, {
    f0: 1400,
    f1: 380,
    duration: 0.5,
    amp: 0.16,
    pan: 0.06,
    harmonic2: 0.28,
    harmonic3: 0.12,
    attack: 0.02,
    release: 0.34,
    amHz: 17,
    amDepth: 0.4,
  });
  pool.cluster(at(0.03), sr, {
    centerHz: 1100,
    spreadHz: 500,
    partials: 10,
    tau: 0.18,
    amp: 0.22,
    pan: -0.05,
    seed: 102,
    freqEndRatio: 0.25,
  });
  // 4. 残板坠落（3 连渐弱）
  const falls: ReadonlyArray<readonly [number, number, number]> = [
    [0.8, -0.26, 0.16],
    [1.12, 0.24, 0.12],
    [1.42, -0.1, 0.08],
  ];
  for (let i = 0; i < falls.length; i++) {
    const [sec, pan, amp] = falls[i];
    pool.tone(at(sec), sr, 96 - i * 10, 52, 0.04, 0.08, amp * 1.2, pan);
    pool.modal(
      at(sec),
      sr,
      [
        { f: 380 - i * 30, tau: 0.07, w: 0.55 },
        { f: 760 - i * 60, tau: 0.044, w: 0.4 },
        { f: 1500 - i * 110, tau: 0.024, w: 0.25 },
      ],
      amp,
      pan,
    );
  }
  // 5. 余震
  pool.tone(at(0.9), sr, 36, 22, 0.4, 0.6, 0.24, 0);

  return normalizeBaseAudio(renderPool(pool, duration, sr), 0.92, 0.0005, 0.22);
}

/* ───────────────────────── 7. 耐久告急警报（1.6s 无缝循环） ───────────────────────── */

/** HP ≤ 25% 循环警报：620 / 466Hz 两音「呜—哇」交替两遍，1.6s 循环，首尾静音接缝连续 */
export function renderBaseAlarmLoop(options: { sampleRate?: number; duration?: number } = {}): RenderedBaseAudio {
  const sr = options.sampleRate ?? BASE_AUDIO_SAMPLE_RATE;
  const duration = options.duration ?? 1.6;
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);
  const pulses: ReadonlyArray<{ t: number; f: number; sub: number }> = [
    { t: 0.0, f: 620, sub: 110 },
    { t: 0.32, f: 466, sub: 82 },
    { t: 0.8, f: 620, sub: 110 },
    { t: 1.12, f: 466, sub: 82 },
  ];
  for (let i = 0; i < pulses.length; i++) {
    const p = pulses[i];
    const s = at(p.t);
    pool.beep(s, sr, p.f, p.f, 0.28, 0.42, -0.05, {
      attack: 0.012,
      release: 0.05,
      harmonic2: 0.3,
      harmonic3: 0.12,
    });
    pool.beep(s, sr, p.sub, p.sub, 0.28, 0.18, 0, { attack: 0.014, release: 0.06 });
    pool.clank(
      s,
      sr,
      [
        { f: 1600, tau: 0.008, w: 0.6 },
        { f: 2600, tau: 0.005, w: 0.4 },
      ],
      0.05,
      0.08,
      9700 + i,
      0.0015,
    );
  }
  return normalizeBaseAudio(renderPool(pool, duration, sr, 26), 0.78, 0, 0);
}

/* ───────────────────────── 8. 基地被毁（约 3.8s，对局结束终局音） ───────────────────────── */

export interface BaseDestroyedRenderOptions {
  sampleRate?: number;
}

/** 基地被毁（纯确定性、无随机噪声）：核心殉爆 → 两次延迟副爆 → 反应堆断电滑频 → 结构垮塌与残骸坠落 */
export function renderBaseDestroyedClip(options: BaseDestroyedRenderOptions = {}): RenderedBaseAudio {
  const sr = options.sampleRate ?? BASE_AUDIO_SAMPLE_RATE;
  const duration = 3.8;
  const pool = new FxPool();
  const at = (sec: number): number => Math.round(sec * sr);

  // 1. 核心殉爆（0.0s）：次低频下潜 + 确定性爆轰簇 + 点火脆裂 + 厚板模态
  pool.tone(0, sr, 58, 19, 0.5, 0.78, 1.0, 0);
  pool.tone(0, sr, 86, 32, 0.35, 0.4, 0.5, 0);
  pool.cluster(0, sr, {
    centerHz: 190,
    spreadHz: 120,
    partials: 20,
    tau: 0.5,
    amp: 0.82,
    seed: 110,
    freqEndRatio: 0.45,
  });
  pool.cluster(0, sr, {
    centerHz: 2100,
    spreadHz: 1400,
    partials: 8,
    tau: 0.016,
    amp: 0.3,
    seed: 111,
  });
  pool.modal(
    0,
    sr,
    [
      { f: 36, tau: 0.5, w: 0.5 },
      { f: 72, tau: 0.34, w: 0.38 },
      { f: 118, tau: 0.22, w: 0.28 },
      { f: 204, tau: 0.12, w: 0.2 },
    ],
    0.5,
    0,
  );
  // 1b. 立体声去相关冲击波下扫（左右各一层确定性宽带簇）
  pool.cluster(at(0.02), sr, {
    centerHz: 900,
    spreadHz: 420,
    partials: 12,
    duration: 0.7,
    attack: 0.02,
    release: 0.5,
    amp: 0.18,
    pan: -0.42,
    seed: 112,
    freqEndRatio: 0.25,
  });
  pool.cluster(at(0.02), sr, {
    centerHz: 960,
    spreadHz: 460,
    partials: 12,
    duration: 0.7,
    attack: 0.02,
    release: 0.5,
    amp: 0.18,
    pan: 0.42,
    seed: 113,
    freqEndRatio: 0.25,
  });
  // 2. 副爆 1（0.28s，偏左）
  pool.tone(at(0.28), sr, 74, 30, 0.08, 0.3, 0.52, -0.28);
  pool.cluster(at(0.28), sr, {
    centerHz: 380,
    spreadHz: 190,
    partials: 12,
    tau: 0.2,
    amp: 0.42,
    pan: -0.28,
    seed: 114,
    freqEndRatio: 0.55,
  });
  pool.modal(
    at(0.28),
    sr,
    [
      { f: 620, tau: 0.05, w: 0.55 },
      { f: 1180, tau: 0.03, w: 0.4 },
      { f: 2100, tau: 0.015, w: 0.25 },
    ],
    0.28,
    -0.3,
  );
  // 3. 副爆 2（0.64s，偏右）
  pool.tone(at(0.64), sr, 66, 27, 0.09, 0.34, 0.46, 0.32);
  pool.cluster(at(0.64), sr, {
    centerHz: 320,
    spreadHz: 160,
    partials: 12,
    tau: 0.24,
    amp: 0.38,
    pan: 0.32,
    seed: 115,
    freqEndRatio: 0.55,
  });
  pool.modal(
    at(0.64),
    sr,
    [
      { f: 540, tau: 0.055, w: 0.55 },
      { f: 1040, tau: 0.032, w: 0.4 },
      { f: 1920, tau: 0.016, w: 0.25 },
    ],
    0.26,
    0.34,
  );
  // 4. 反应堆断电滑频（1.02s 起，540 → 38Hz 渐熄）
  pool.beep(at(1.02), sr, 540, 38, 1.7, 0.2, 0, {
    attack: 0.02,
    release: 0.6,
    decayTau: 1.6,
    harmonic2: 0.3,
    harmonic3: 0.1,
  });
  // 5. 结构垮塌：确定性低频簇 + 调制滑频层（替代噪声床）与残骸坠落清响
  pool.cluster(at(1.15), sr, {
    centerHz: 110,
    spreadHz: 45,
    partials: 16,
    duration: 1.7,
    attack: 0.18,
    release: 0.95,
    amp: 0.34,
    seed: 116,
    freqEndRatio: 0.7,
  });
  pool.swellTone(at(1.15), sr, {
    f0: 70,
    f1: 42,
    duration: 1.7,
    amp: 0.16,
    harmonic2: 0.34,
    harmonic3: 0.14,
    attack: 0.2,
    release: 0.95,
    amHz: 9,
    amDepth: 0.4,
  });
  const debris: ReadonlyArray<readonly [number, number, number]> = [
    [1.32, -0.25, 0.22],
    [1.58, 0.3, 0.18],
    [1.95, -0.1, 0.14],
    [2.34, 0.22, 0.1],
  ];
  for (let i = 0; i < debris.length; i++) {
    const [sec, pan, amp] = debris[i];
    pool.modal(
      at(sec),
      sr,
      [
        { f: 420 + i * 35, tau: 0.05, w: 0.55 },
        { f: 860 + i * 60, tau: 0.03, w: 0.4 },
        { f: 1540 + i * 90, tau: 0.018, w: 0.25 },
      ],
      amp,
      pan,
    );
  }
  // 6. 低频余震与最终落定
  pool.tone(at(1.7), sr, 36, 24, 0.6, 0.9, 0.3, 0);
  pool.modal(
    at(2.9),
    sr,
    [
      { f: 300, tau: 0.06, w: 0.55 },
      { f: 640, tau: 0.035, w: 0.4 },
    ],
    0.09,
    0.1,
  );

  const audio = renderPool(pool, duration, sr);
  return normalizeBaseAudio(audio, 0.9, 0.0005, 0.4);
}

/* ───────────────────────── 9. 防御全流程演示（13.0s，时间线见 demoScene.ts） ───────────────────────── */

/** 按演示时间线混音：待机 → 回转 → 锁定 → 开火 → 装填 → 第二发 → 跳弹/击穿 → 告急 → 被毁 */
export function renderBaseDefenseDemo(options: { sampleRate?: number } = {}): RenderedBaseAudio {
  const sr = options.sampleRate ?? BASE_AUDIO_SAMPLE_RATE;
  const duration = BASE_DEMO_DURATION;
  const n = Math.round(duration * sr);
  const left = new Float32Array(n);
  const right = new Float32Array(n);

  const add = (clip: RenderedBaseAudio, atSec: number, gain: number, maxLenSec?: number, fadeOutSec = 0.01): void => {
    const off = Math.round(atSec * sr);
    const limit =
      maxLenSec === undefined ? clip.left.length : Math.min(clip.left.length, Math.round(maxLenSec * sr));
    const fadeN = Math.max(1, Math.round(fadeOutSec * sr));
    for (let i = 0; i < limit; i++) {
      const j = off + i;
      if (j < 0 || j >= n) continue;
      let g = gain;
      if (i < 48) g *= i / 48;
      if (i > limit - fadeN) g *= Math.max(0, (limit - i) / fadeN);
      left[j] += clip.left[i] * g;
      right[j] += clip.right[i] * g;
    }
  };

  // 背景：核心待机低鸣贯穿到基地被毁前（两次完整 4s 循环 + 1s 尾段，9.0s 前淡出）
  const idle = renderBaseIdleLoop({ sampleRate: sr });
  add(idle, 0, 0.34);
  add(idle, 4.0, 0.34);
  add(idle, 8.0, 0.34, 1.0, 0.35);

  // 0.0s：目标进入 → 炮塔回转 + 0.6s 火控锁定
  add(renderBaseTraverseSlew({ sampleRate: sr, angleDeg: BASE_DEMO_TARGET.angleDeg }), 0, 0.8);
  add(renderBaseAcquireClip({ sampleRate: sr }), 0, 0.85);
  // 0.6s / 3.0s：开火 + 2.4s 自动装填
  const fire = renderBaseFireClip({ sampleRate: sr });
  const reload = renderBaseReloadClip({ sampleRate: sr });
  add(fire, 0.6, 0.95);
  add(reload, 0.6, 0.78);
  add(fire, 3.0, 0.95);
  add(reload, 3.0, 0.78);
  // 4.8s 跳弹；5.6s 标准炮击穿；6.5s 重炮击穿
  add(renderBaseHitClip({ sampleRate: sr, penetrating: false, weaponId: 'machine-gun' }), 4.8, 0.8);
  add(
    renderBaseHitClip({
      sampleRate: sr,
      penetrating: true,
      damage: BASE_DEMO_STANDARD_DAMAGE,
      weaponId: 'standard-cannon',
    }),
    5.6,
    0.85,
  );
  add(
    renderBaseHitClip({
      sampleRate: sr,
      penetrating: true,
      damage: BASE_DEMO_HEAVY_DAMAGE,
      weaponId: 'heavy-cannon',
    }),
    6.5,
    0.95,
  );
  // 7.4–9.0s 耐久告急警报（1.6s 循环）
  add(renderBaseAlarmLoop({ sampleRate: sr }), 7.4, 0.62);
  // 9.0s 基地被毁（尾音延续至 12.8s）
  add(renderBaseDestroyedClip({ sampleRate: sr }), 9.0, 1.0);

  // 母线软限幅
  for (let i = 0; i < n; i++) {
    left[i] = Math.tanh(left[i] * 0.92) * 0.94;
    right[i] = Math.tanh(right[i] * 0.92) * 0.94;
  }
  return normalizeBaseAudio({ left, right, sampleRate: sr, duration }, 0.9, 0.005, 0.3);
}

/* ───────────────────────── 统一渲染入口 ───────────────────────── */

export interface BaseClipRenderOptions
  extends BaseTraverseRenderOptions,
    BaseHitRenderOptions,
    BaseTraverseSlewOptions,
    BaseTurretHitRenderOptions,
    BaseWallHitRenderOptions {
  /** 受击是否击穿（hit-deflect / hit-penetrate 由 kind 决定，此字段供内部转发） */
  penetrating?: boolean;
  /** 炮塔角色（turret-* 素材使用，默认 main） */
  role?: BaseTurretRole;
  /** 城墙材质（wall-* 素材使用，默认 brick） */
  material?: BaseWallMaterial;
}

/** 按素材类型渲染基地防御音效（实时播放、烘焙与测试共用同一入口） */
export function renderBaseClip(
  kind: BaseDefenseClipKind,
  options: BaseClipRenderOptions = {},
): RenderedBaseAudio {
  switch (kind) {
    case 'idle':
      return renderBaseIdleLoop(options);
    case 'acquire':
      return renderBaseAcquireClip(options);
    case 'acquire-cancel':
      return renderBaseAcquireCancelClip(options);
    case 'traverse-loop':
      return renderBaseTraverseLoop(options);
    case 'traverse-cycle':
      return renderBaseTraverseCycle(options);
    case 'traverse-slew':
      return renderBaseTraverseSlew(options);
    case 'fire':
      return renderBaseFireClip(options);
    case 'reload':
      return renderBaseReloadClip(options);
    case 'hit-deflect':
      return renderBaseHitClip({ ...options, penetrating: false });
    case 'hit-penetrate':
      return renderBaseHitClip({ ...options, penetrating: true });
    case 'alarm':
      return renderBaseAlarmLoop(options);
    case 'destroyed':
      return renderBaseDestroyedClip(options);
    case 'turret-hit-deflect':
      return renderBaseTurretHitClip({ ...options, penetrating: false });
    case 'turret-hit-penetrate':
      return renderBaseTurretHitClip({ ...options, penetrating: true });
    case 'turret-explode-main':
      return renderBaseTurretExplodeClip({ sampleRate: options.sampleRate, role: 'main' });
    case 'turret-explode-secondary':
      return renderBaseTurretExplodeClip({ sampleRate: options.sampleRate, role: 'secondary' });
    case 'wall-hit-brick':
      return renderBaseWallHitClip({ ...options, material: 'brick', penetrating: options.penetrating ?? true });
    case 'wall-hit-ice':
      return renderBaseWallHitClip({ ...options, material: 'ice', penetrating: options.penetrating ?? true });
    case 'wall-hit-steel':
      return renderBaseWallHitClip({ ...options, material: 'steel', penetrating: options.penetrating ?? true });
    case 'wall-explode-brick':
      return renderBaseWallExplodeClip({ sampleRate: options.sampleRate, material: 'brick' });
    case 'wall-explode-ice':
      return renderBaseWallExplodeClip({ sampleRate: options.sampleRate, material: 'ice' });
    case 'wall-explode-steel':
      return renderBaseWallExplodeClip({ sampleRate: options.sampleRate, material: 'steel' });
    case 'demo':
      return renderBaseDefenseDemo(options);
  }
  throw new Error(`未知的基地音效类型: ${String(kind)}`);
}

/* ───────────────────────── 质检分析与 WAV 编码 ───────────────────────── */

export interface BaseAudioStats {
  peak: number;
  rms: number;
  seamJumpRatio: number;
  stereoCorrelation: number;
  /** 250Hz 以下低频能量占比（用于校验基地厚重感 / 重炮受击强度） */
  lowRatio: number;
}

export function lowFrequencyRatio(
  audio: Pick<RenderedBaseAudio, 'left' | 'right'> & { sampleRate?: number },
  cutoffHz = 250,
): number {
  const { left, right } = audio;
  const sampleRate = audio.sampleRate ?? BASE_AUDIO_SAMPLE_RATE;
  const n = left.length;
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const alpha = 1 / sampleRate / (rc + 1 / sampleRate);
  let lpL = 0;
  let lpR = 0;
  let lowE = 0;
  let totalE = 0;
  for (let i = 0; i < n; i++) {
    lpL += alpha * (left[i] - lpL);
    lpR += alpha * (right[i] - lpR);
    lowE += (lpL * lpL + lpR * lpR) * 0.5;
    totalE += (left[i] * left[i] + right[i] * right[i]) * 0.5;
  }
  return totalE > 0 ? lowE / totalE : 0;
}

export function analyzeBaseAudio(audio: Pick<RenderedBaseAudio, 'left' | 'right'> & { sampleRate?: number }): BaseAudioStats {
  const { left, right } = audio;
  const n = left.length;
  let peak = 0;
  let sumSq = 0;
  let ll = 0;
  let rr = 0;
  let lr = 0;
  let stepSq = 0;
  for (let i = 0; i < n; i++) {
    const l = left[i];
    const r = right[i];
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
    sumSq += (l * l + r * r) * 0.5;
    ll += l * l;
    rr += r * r;
    lr += l * r;
    if (i > 0) stepSq += ((l - left[i - 1]) ** 2 + (r - right[i - 1]) ** 2) * 0.5;
  }
  const stepRms = Math.sqrt(stepSq / Math.max(1, n - 1));
  const seamStep = Math.hypot(left[0] - left[n - 1], right[0] - right[n - 1]) / Math.SQRT2;
  return {
    peak: Number(peak.toFixed(4)),
    rms: Number(Math.sqrt(sumSq / Math.max(1, n)).toFixed(4)),
    seamJumpRatio: Number((seamStep / Math.max(1e-6, stepRms)).toFixed(3)),
    stereoCorrelation: Number((ll > 0 && rr > 0 ? lr / Math.sqrt(ll * rr) : 1).toFixed(4)),
    lowRatio: Number(lowFrequencyRatio(audio).toFixed(4)),
  };
}

/** 编码 16-bit PCM 立体声 WAV */
export function encodeBaseWav16(audio: Pick<RenderedBaseAudio, 'left' | 'right' | 'sampleRate'>): Uint8Array {
  const { left, right, sampleRate } = audio;
  const n = left.length;
  const dataBytes = n * 4;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const ws = (off: number, s: string): void => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  ws(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  ws(8, 'WAVE');
  ws(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  ws(36, 'data');
  view.setUint32(40, dataBytes, true);
  let off = 44;
  for (let i = 0; i < n; i++) {
    view.setInt16(off, Math.round(clamp(left[i], -1, 1) * 32767), true);
    view.setInt16(off + 2, Math.round(clamp(right[i], -1, 1) * 32767), true);
    off += 4;
  }
  return new Uint8Array(buffer);
}

/** 供外部（manifest / 界面）引用的基地防御音效标定摘要 */
export const BASE_AUDIO_BRIEF = Object.freeze({
  base: {
    maxHp: BASE_SPEC.maxHp,
    defense: BASE_SPEC.defense,
    respawnDelay: BASE_SPEC.respawnDelay,
  },
  turret: {
    weaponName: BASE_TURRET_WEAPON.name,
    caliberMm: BASE_TURRET_WEAPON.caliberMm,
    damage: BASE_TURRET_WEAPON.damage,
    penetration: BASE_TURRET_WEAPON.penetration,
    muzzleVelocity: BASE_TURRET_WEAPON.muzzleVelocity,
    cycleSeconds: baseTurretCycleSeconds(BASE_TURRET_SPEC),
    engagementRange: BASE_TURRET_SPEC.engagementRange,
    traverseSpeedDegPerSec: BASE_TURRET_SPEC.traverseSpeedDegPerSec,
    acquireTime: BASE_TURRET_SPEC.acquireTime,
    fireToleranceDeg: BASE_TURRET_SPEC.fireToleranceDeg,
    muzzleOffset: BASE_TURRET_SPEC.muzzleOffset,
  },
});
