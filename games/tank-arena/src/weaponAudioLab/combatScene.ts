/**
 * 武器「转动 + 开火」联合战斗演示编排（纯函数状态曲线，无 DOM）
 *
 * 本文件位于外部界面/组装层（src/weaponAudioLab/），可同时引用 src/weapons/ 与 src/turret/ 的公开接口，
 * 不引用 src/chassis/，也不触碰 src/bridge/ 文件。
 *
 * 离线 WAV 烘焙与浏览器实时试听使用同一份时间线：
 * - 瞄准角 aimAngle(t)：分阶段在若干目标方位间平滑切换并停留，让炮塔自然加速、巡航、刹停到位
 * - 扳机 triggerHeld(t)：单发炮在装填完成窗口内扣住扳机（刚好在 reloadTime 结束时自动击发下一发）
 */

import type { WeaponSpec } from '../weapons/types';
import { weaponCycleDuration } from '../weapons/formulas';

export function wrapAngle(a: number): number {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

function smooth01(u: number): number {
  const t = Math.max(0, Math.min(1, u));
  return t * t * (3 - 2 * t);
}

export interface CombatSceneState {
  /** 期望炮塔指向角 rad（相对画布中心 +X 向右） */
  aimAngle: number;
  /** 当前是否扣住扳机 */
  triggerHeld: boolean;
  /** 阶段中文标签 */
  label: string;
}

export function getCombatDuration(weapon: WeaponSpec): number {
  if (weapon.id === 'machine-gun') return 7.4;
  const cycle = weaponCycleDuration(weapon);
  return 0.85 + 2 * cycle + 2.2;
}

/** 在 [t0, t1] 内从 angleA 平滑转到 angleB，其余时间保持 */
function waypointAngle(t: number, keys: Array<{ t: number; angle: number }>): number {
  if (t <= keys[0].t) return keys[0].angle;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (t >= a.t && t <= b.t) {
      const u = smooth01((t - a.t) / Math.max(0.01, b.t - a.t));
      return a.angle + (b.angle - a.angle) * u;
    }
  }
  return keys[keys.length - 1].angle;
}

export function getCombatSceneState(weapon: WeaponSpec, t: number): CombatSceneState {
  if (weapon.id === 'machine-gun') {
    // 机枪：向右扫射 → 转向左侧点射 → 转向正前短点射
    const keys = [
      { t: 0, angle: -0.35 },
      { t: 0.35, angle: 0.55 },
      { t: 2.4, angle: 0.55 },
      { t: 3.0, angle: -1.15 },
      { t: 5.0, angle: -1.15 },
      { t: 5.55, angle: 0.08 },
      { t: 7.4, angle: 0.08 },
    ];
    const triggerHeld = (t >= 0.42 && t < 2.25) || (t >= 3.15 && t < 4.75) || (t >= 5.65 && t < 6.35);
    const label = triggerHeld ? '边转边射/扫射压制' : t < 0.35 ? '启动方向机转向' : '方向机转位瞄准';
    return { aimAngle: waypointAngle(t, keys), triggerHeld, label };
  }

  const cycle = weaponCycleDuration(weapon);
  const t1 = 0.85;
  const t2 = t1 + cycle + 0.08;
  const t3 = t1 + 2 * cycle + 0.16;

  // 三个目标方位（A 右前 → B 左后大角度甩炮 → C 右侧）
  const angleA = 0.42;
  const angleB = -2.15;
  const angleC = 1.15;

  const keys = [
    { t: 0, angle: -0.25 },
    { t: 0.5, angle: angleA }, // 快速转向 A 并刹停
    { t: t2 - cycle * 0.92, angle: angleA }, // 开第一炮后保持一小会
    { t: t2 - 0.18, angle: angleB }, // 在装填窗口内甩向 B 并提前刹稳
    { t: t3 - cycle * 0.92, angle: angleB },
    { t: t3 - 0.2, angle: angleC }, // 第二次装填窗口内转向 C
    { t: t3 + 2.5, angle: angleC },
  ];

  // 在装填即将完成时扣下扳机：武器模块会在 reloadTime 结束瞬间自动击发
  const triggerHeld =
    (t >= t1 && t < t1 + 0.08) ||
    (t >= t2 - 0.1 && t < t2 + 0.12) ||
    (t >= t3 - 0.1 && t < t3 + 0.12);

  let label = '方向机转位瞄准';
  if (t >= t3 - 0.1 && t < t3 + 0.4) label = '锁定 C 点开火';
  else if (t >= t2 - 0.1 && t < t2 + 0.4) label = '锁定 B 点开火';
  else if (t >= t1 - 0.05 && t < t1 + 0.4) label = '锁定 A 点开火';
  else if (t > t1 && t < t2 - 0.15) label = '装填中 · 边装填边转向';

  return { aimAngle: waypointAngle(t, keys), triggerHeld, label };
}

/**
 * 计算炮塔方向机目标角速度（与项目 UnitPlayground 相同的比例-速度跟踪策略）
 * 使用 traverse 物理最大角加速度与最大角速度计算期望转速，再由 TurretTraverseSynth 积分真实角速度。
 */
export function computeTraverseTargetOmega(
  currentAngle: number,
  aimAngle: number,
  maxSpeed: number,
  maxTurnAcceleration: number,
): number {
  const err = wrapAngle(aimAngle - currentAngle);
  if (Math.abs(err) < 0.004) return 0;
  const wSafe = Math.sqrt(2 * Math.max(1, maxTurnAcceleration) * Math.abs(err) * 0.75);
  return Math.sign(err) * Math.min(maxSpeed, wSafe);
}
