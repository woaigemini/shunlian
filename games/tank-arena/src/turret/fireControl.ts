/**
 * 炮台火力控制公式（射速、换弹、弹药容量、准确度）
 *
 * 【模块边界】
 * 属于炮台模块（src/turret/），只依赖 ./spec，不引用底盘、桥接或武器目录。
 * 每发子弹的伤害与穿深由所挂武器自身决定，本模块描述炮台层面的“打多快、多久装填、一次装多少、打得准不准”。
 *
 * 【核心公式】
 * 1. 弹匣稳态循环周期（把射速、换弹与弹药容量三者耦合起来）：
 *      T_cycle = (N - 1) · t_shot + t_reload
 *    - N 为弹匣容量 magazineSize，t_shot 为射击间隔 fireInterval（射速 = 1 / t_shot），t_reload 为换弹时间 reloadTime；
 *    - 单发装填 N = 1 时 T_cycle = t_reload（每发间隔完全由换弹决定，射速参数不再卡下限）；
 *    - 增大弹药容量 N 能摊薄换弹时间占比，提高持续射速 N / T_cycle。
 * 2. 射速指标：
 *    - 爆发射速（弹匣内瞬时）：1 / t_shot（发/秒）；
 *    - 持续射速（含换弹）：N / T_cycle（发/秒）。
 * 3. 准确度（散布半角 θ = spreadDeg，越小越准）：
 *    - 直线弹道在距离 d 处的最大弹着偏移半径：R_disp(d) = d · tan(θ)；
 *    - 提供 0~100 的“准确度百分比”与散布角互换（约定散布 0° = 100%，≥ 6° = 0%），方便滑条“右拉更准”。
 */

import { DEFAULT_TURRET_FIRE_CONTROL } from './spec';

/** 火力控制四参数输入（均可选，由 resolveTurretFireControl 补默认值与限幅） */
export interface TurretFireControlInput {
  readonly fireInterval?: number;
  readonly reloadTime?: number;
  readonly magazineSize?: number;
  readonly spreadDeg?: number;
}

export interface ResolvedFireControl {
  readonly fireInterval: number;
  readonly reloadTime: number;
  readonly magazineSize: number;
  readonly spreadDeg: number;
}

function finiteOr(v: number | undefined, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** 规范化火力控制四参数（限幅合理区间） */
export function resolveTurretFireControl(input: TurretFireControlInput): ResolvedFireControl {
  const d = DEFAULT_TURRET_FIRE_CONTROL;
  return {
    fireInterval: Math.min(60, Math.max(0.01, finiteOr(input.fireInterval, d.fireInterval))),
    reloadTime: Math.min(60, Math.max(0, finiteOr(input.reloadTime, d.reloadTime))),
    magazineSize: Math.min(999, Math.max(1, Math.round(finiteOr(input.magazineSize, d.magazineSize)))),
    spreadDeg: Math.min(30, Math.max(0, finiteOr(input.spreadDeg, d.spreadDeg))),
  };
}

export const ACCURACY_FULL_SPREAD_DEG = 6;

/** 弹匣循环周期（秒）：(N - 1)·t_shot + t_reload */
export function turretFireCycleDuration(spec: TurretFireControlInput): number {
  const s = resolveTurretFireControl(spec);
  return (s.magazineSize - 1) * s.fireInterval + s.reloadTime;
}

/** 弹匣内爆发射速（发/秒）：1 / t_shot */
export function turretBurstShotsPerSec(spec: TurretFireControlInput): number {
  return 1 / resolveTurretFireControl(spec).fireInterval;
}

/** 含换弹的持续射速（发/秒）：N / T_cycle */
export function turretSustainedShotsPerSec(spec: TurretFireControlInput): number {
  const s = resolveTurretFireControl(spec);
  const cycle = turretFireCycleDuration(s);
  return cycle > 0 ? s.magazineSize / cycle : Number.POSITIVE_INFINITY;
}

/** 在距离 distance 格处的最大弹着偏移半径（格）：d · tan(spreadDeg) */
export function turretDispersionRadiusAt(spec: TurretFireControlInput, distance: number): number {
  const sp = resolveTurretFireControl(spec).spreadDeg;
  const d = Math.max(0, Number.isFinite(distance) ? distance : 0);
  return d * Math.tan((sp * Math.PI) / 180);
}

/** 散布半角（度）→ 准确度百分比（0~100，spread=0 为 100%，spread≥6° 为 0%） */
export function spreadToAccuracyPercent(spreadDeg: number): number {
  const sp = typeof spreadDeg === 'number' && Number.isFinite(spreadDeg) ? Math.max(0, spreadDeg) : 0;
  return Math.min(100, Math.max(0, (1 - sp / ACCURACY_FULL_SPREAD_DEG) * 100));
}

/** 准确度百分比（0~100，越大越准）→ 散布半角（度） */
export function accuracyPercentToSpread(percent: number): number {
  const p = typeof percent === 'number' && Number.isFinite(percent)
    ? Math.min(100, Math.max(0, percent))
    : 0;
  return ACCURACY_FULL_SPREAD_DEG * (1 - p / 100);
}
