/**
 * 基地防御炮塔逻辑：索敌（射界 + 墙体视线）→ 回转跟踪 → 火控锁定 → 直线弹道开火
 *
 * 【设计要点】
 * - 基地可有多座炮塔（见 spec.ts 的 BASE_TURRET_LAYOUT：1 主炮塔 + 2 副炮塔），每座独立维护状态；
 * - 防御范围取各炮塔规格 engagementRange（主炮塔 16 格 / 副炮塔 11 格）：只打射界内且视线无墙的敌方存活目标；
 * - 视线判定复用 mapModel.raycastBulletWallDistance：与炮弹同一套墙体口径（含基地城墙体），
 *   隔墙不索敌、不穿墙开火；基地城墙体带 ownerSide 阵营标记，己方炮塔不被自家城墙遮挡视线与炮弹，
 *   但会被地图既有墙体与敌方基地城墙阻挡；草丛 / 灌木 / 树林不挡炮弹，也不挡炮塔索敌；
 * - 炮塔回转有速度上限（主 55°/s、副 120°/s），火控需持续锁定 acquireTime 才开火；
 * - 不计算提前量：炮弹沿开火瞬间炮口方向直线匀速飞出（含散布），快速横向机动可令炮弹落空；
 * - 纯状态步进，无 DOM / Canvas / Audio 依赖，由整合层把场上坦克投影成 BaseTurretTarget[] 传入。
 */

import {
  raycastBulletWallDistance,
  type MapState,
  type Point,
  type WallOwnerSide,
} from '../mapModel';
import { maxFlightDistance } from '../weapons/formulas';
import type {
  BaseSide,
  BaseTurretShot,
  BaseTurretSpec,
  BaseTurretState,
  BaseTurretTarget,
} from './types';

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/** 归一化到 (-π, π] */
function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r <= -Math.PI) r += Math.PI * 2;
  return r;
}

/** 从 from 转到 to 的最短有符号角差，范围 (-π, π] */
function angleDifference(to: number, from: number): number {
  return wrapAngle(to - from);
}

/** 创建某座防御炮塔的初始状态（初始炮口指向由选址给出；弹药按弹匣容量补满；满耐久） */
export function createBaseTurretState(
  index: number,
  initialAngle: number,
  magazineSize = 1,
  maxHp = 1,
): BaseTurretState {
  const hp = Math.max(0, Number.isFinite(maxHp) ? maxHp : 0);
  return {
    index,
    angle: wrapAngle(initialAngle),
    targetId: null,
    acquireLeft: 0,
    cooldownLeft: 0,
    ammo: Math.max(1, Math.round(magazineSize)),
    reloadLeft: 0,
    shotsFired: 0,
    hp,
    maxHp: hp,
    alive: hp > 0,
    destroyedAt: null,
  };
}

/** 判断某方目标是否处于炮塔防御范围内（不做视线检测） */
export function isWithinBaseDefenseRange(
  turret: Point,
  spec: BaseTurretSpec,
  x: number,
  y: number,
): boolean {
  return Math.hypot(x - turret.x, y - turret.y) <= spec.engagementRange;
}

/**
 * 判断炮塔到某点是否通视（无墙体遮挡，与开火索敌口径一致）。
 * 传入 forSide（炮塔所属阵营）时忽略己方专属城墙：己方炮塔可隔着自家城墙通视与开火。
 */
export function hasBaseTurretLineOfSight(
  turret: Point,
  map: MapState,
  x: number,
  y: number,
  forSide?: WallOwnerSide,
): boolean {
  return raycastBulletWallDistance(map, turret.x, turret.y, x, y, forSide) === null;
}

/**
 * 在某座炮塔的当前目标列表中挑选锁定目标：
 * 敌方、存活、位于该炮塔防御范围内、与炮塔之间无墙体遮挡；多个目标取最近，距离相同按 id 字典序稳定决胜。
 */
export function selectBaseTurretTarget(
  side: BaseSide,
  turret: Point,
  spec: BaseTurretSpec,
  map: MapState,
  targets: readonly BaseTurretTarget[],
): BaseTurretTarget | null {
  let best: BaseTurretTarget | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const t of targets) {
    if (!t.alive || t.side === side) continue;
    const d = Math.hypot(t.x - turret.x, t.y - turret.y);
    if (d > spec.engagementRange) continue;
    // 己方城墙不遮挡己方炮塔；地图既有墙体与敌方基地城墙照常遮挡
    if (raycastBulletWallDistance(map, turret.x, turret.y, t.x, t.y, side) !== null) continue;
    if (
      d < bestDist - 1e-9 ||
      (Math.abs(d - bestDist) <= 1e-9 && best !== null && t.id < best.id)
    ) {
      best = t;
      bestDist = d;
    }
  }
  return best;
}

/**
 * 步进一座防御炮塔（原地修改 state），满足条件时返回本帧开火产生的炮弹，否则返回 null。
 * @param rng 随机源，返回 [0,1)；用于计算 ±spreadDeg 散布，测试可传固定值获得零散布弹道
 */
export function stepBaseTurret(
  state: BaseTurretState,
  side: BaseSide,
  turret: Point,
  spec: BaseTurretSpec,
  map: MapState,
  dt: number,
  targets: readonly BaseTurretTarget[],
  rng: () => number = Math.random,
): BaseTurretShot | null {
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  if (step <= 0) return null;

  // 1. 换弹 / 射击间隔计时（极小阈值吸收浮点残差，保证 0.1s 连射不被多拖一帧）
  const EPS = 1e-9;
  if (state.reloadLeft > EPS) {
    state.reloadLeft = Math.max(0, state.reloadLeft - step);
    if (state.reloadLeft <= EPS) {
      state.reloadLeft = 0;
      state.ammo = Math.max(1, Math.round(spec.weapon.magazineSize));
      state.cooldownLeft = 0;
    }
  } else if (state.cooldownLeft > EPS) {
    state.cooldownLeft = Math.max(0, state.cooldownLeft - step);
    if (state.cooldownLeft <= EPS) state.cooldownLeft = 0;
  }

  const target = selectBaseTurretTarget(side, turret, spec, map, targets);
  if (!target) {
    state.targetId = null;
    state.acquireLeft = 0;
    return null;
  }

  if (state.targetId !== target.id) {
    state.targetId = target.id;
    state.acquireLeft = spec.acquireTime;
  }
  state.acquireLeft = Math.max(0, state.acquireLeft - step);

  const desired = Math.atan2(target.y - turret.y, target.x - turret.x);
  const diff = angleDifference(desired, state.angle);
  const maxTurn = degToRad(spec.traverseSpeedDegPerSec) * step;
  state.angle = wrapAngle(state.angle + clamp(diff, -maxTurn, maxTurn));

  const aimed = Math.abs(angleDifference(desired, state.angle)) <= degToRad(spec.fireToleranceDeg);
  if (state.reloadLeft > EPS || state.cooldownLeft > EPS || state.ammo <= 0 || state.acquireLeft > 0 || !aimed) {
    return null;
  }

  const weapon = spec.weapon;
  const spreadRad = degToRad((clamp(rng(), 0, 1) * 2 - 1) * weapon.spreadDeg);
  const shotAngle = state.angle + spreadRad;
  const x = turret.x + Math.cos(state.angle) * spec.muzzleOffset;
  const y = turret.y + Math.sin(state.angle) * spec.muzzleOffset;
  const speed = weapon.muzzleVelocity;

  state.shotsFired += 1;
  state.ammo -= 1;
  if (state.ammo <= 0) {
    const reloadTime = Math.max(0, weapon.reloadTime);
    if (reloadTime > 0) {
      state.reloadLeft = reloadTime;
    } else {
      state.ammo = Math.max(1, Math.round(weapon.magazineSize));
      state.cooldownLeft = 0;
    }
  } else {
    state.cooldownLeft = Math.max(0, weapon.fireInterval);
  }

  return {
    ownerSide: side,
    turretIndex: state.index,
    weaponId: weapon.id,
    weapon,
    x,
    y,
    angle: shotAngle,
    vx: Math.cos(shotAngle) * speed,
    vy: Math.sin(shotAngle) * speed,
    traveled: 0,
    maxDistance: maxFlightDistance(weapon),
  };
}
