/**
 * 按键操控调试：底盘（WSAD / 左右履带）与共用转动平台步进纯逻辑（无 DOM、不直接引用底盘或炮台内部模块）
 *
 * 物理参数与加速度查询全部由调用方通过桥接组装后的接口注入（HullDynamics / TurretSlotDynamics），
 * 本文件只负责把玩家输入映射为运动状态，便于在 Node 中做确定性测试。
 *
 * 【全部炮塔共用一块转动平台】
 * 同一底盘上的所有炮塔都固定在同一块转动平台上，共用一个平台转角与平台角速度：
 * - 每帧只步进一次平台（用 platform 动力学，未提供时回退到 turretSlots[0]），
 *   再把同一个 angle / omega 镜像到 state.turrets 的全部炮塔位；
 * - 平台瞄准枢轴（turretPivot）由调用方传入平台回转中心的世界坐标。
 *
 * 坐标约定：角度 0 指向 +X（右），y 轴向下，因此正角速度 = 顺时针 = 向右转。
 * 履带差动公式：左履带位于局部 y = -gauge/2，右履带位于 y = +gauge/2：
 *   车体中心线速度 v = (vL + vR) / 2
 *   车体角速度     ω = (vL - vR) / gauge
 */

import type { HullControlMode, TurretControlMode } from './bindings';
import type { ChassisIntent } from './bindings';

export interface RectObstacle {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface HullDynamics {
  /** 最大前进线速度（格/秒） */
  maxSpeed: number;
  /** 最大后退线速度大小（正数，格/秒） */
  maxReverseSpeed: number;
  /** 启动加速度（格/秒²） */
  launchAcceleration: number;
  /** 车体最大转向角速度（rad/s） */
  maxTurnSpeed: number;
  /** 车体最大转向角加速度（rad/s²） */
  maxTurnAcceleration: number;
  hullAccelerationAt(speed: number): number;
  hullTurnAccelerationAt(angularSpeed: number): number;
}

export interface TurretSlotDynamics {
  index: number;
  maxTurnSpeed: number;
  maxTurnAcceleration: number;
  turnAccelerationAt(angularSpeed: number): number;
}

export interface TurretSimState {
  slotIndex: number;
  /** 共用转动平台的世界朝向角（rad）：独立于车体航向；同一底盘全部炮塔位恒相等 */
  angle: number;
  /** 共用转动平台的世界角速度（rad/s）：同一底盘全部炮塔位恒相等 */
  omega: number;
  /** 内部：上一子步鼠标目标方位角，用于前馈补偿 */
  lastTargetAngle?: number;
  /** 内部：滤波后的目标视线角速度（rad/s） */
  targetRate?: number;
}

export interface VehicleSimState {
  x: number;
  y: number;
  hullAngle: number;
  hullV: number;
  hullOmega: number;
  leftTrackV: number;
  rightTrackV: number;
  distanceTraveled: number;
  turrets: TurretSimState[];
}

export interface StepVehicleOptions {
  dt: number;
  hullMode: HullControlMode;
  turretMode: TurretControlMode;
  hull: HullDynamics;
  turretSlots: readonly TurretSlotDynamics[];
  /**
   * 全部炮塔共用的转动平台动力学（同一底盘所有炮塔固定在同一平台上，共用一个平台转角）。
   * 提供时 stepVehicle 只按它步进一次平台；未提供时回退到 turretSlots[0]。
   */
  platform?: TurretSlotDynamics;
  trackGauge: number;
  chassisIntent: ChassisIntent;
  turretKeyTurn: number;
  /** 鼠标模式下的瞄准点（世界格坐标）；null 表示鼠标不在场地内（炮塔制动保持当前朝向） */
  mouseAim: { x: number; y: number } | null;
  /**
   * 可选：逐炮位解析鼠标瞄准点（用于炮台微自动吸附等按炮位生效的瞄准修正）。
   * 入参为该炮位当前枢轴世界坐标；返回 null 表示该炮位本轮无瞄准目标（制动保持）。
   * 未提供时所有炮位直接使用 mouseAim。
   */
  resolveMouseAim?: (slotIndex: number, pivot: { x: number; y: number }) => { x: number; y: number } | null;
  turretPivot: (slotIndex: number) => { x: number; y: number };
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
  obstacles: readonly RectObstacle[];
  hullRadius: number;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r <= -Math.PI) r += Math.PI * 2;
  return r;
}

/** 从 from 转到 to 的最短有符号角差，范围 (-π, π] */
export function angleDifference(to: number, from: number): number {
  return wrapAngle(to - from);
}

export function moveToward(current: number, target: number, maxDelta: number): number {
  const diff = target - current;
  if (Math.abs(diff) <= maxDelta) return target;
  return current + Math.sign(diff) * maxDelta;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function createVehicleSimState(x: number, y: number, slotIndices: readonly number[]): VehicleSimState {
  return {
    x,
    y,
    hullAngle: 0,
    hullV: 0,
    hullOmega: 0,
    leftTrackV: 0,
    rightTrackV: 0,
    distanceTraveled: 0,
    turrets: slotIndices.map((slotIndex) => ({ slotIndex, angle: 0, omega: 0 })),
  };
}

/** 保持共用平台朝向与角速度，只同步槽位列表（换武器/拆装副炮塔时不跳变，全部炮位共享同一转角） */
export function syncTurretSlots(state: VehicleSimState, slotIndices: readonly number[]): void {
  const prev = new Map(state.turrets.map((t) => [t.slotIndex, t]));
  const shared = state.turrets[0];
  state.turrets = slotIndices.map(
    (slotIndex) =>
      prev.get(slotIndex) ?? { slotIndex, angle: shared?.angle ?? state.hullAngle, omega: shared?.omega ?? 0 },
  );
  const lead = state.turrets[0];
  if (lead) {
    for (let i = 1; i < state.turrets.length; i += 1) {
      const t = state.turrets[i];
      if (!t) continue;
      t.angle = lead.angle;
      t.omega = lead.omega;
      t.lastTargetAngle = lead.lastTargetAngle;
      t.targetRate = lead.targetRate;
    }
  }
}

function stepTrackSpeed(
  v: number,
  throttle: number,
  posLimit: number,
  negLimit: number,
  brakeAcc: number,
  hull: HullDynamics,
  dt: number,
): number {
  const input = clamp(throttle, -1, 1);
  if (input > 0) {
    const target = posLimit * input;
    if (v < target) {
      const a = v < 0 ? brakeAcc : Math.max(0, hull.hullAccelerationAt(clamp(v, 0, posLimit)));
      return Math.min(target, v + a * dt);
    }
    return Math.max(target, v - brakeAcc * dt);
  }
  if (input < 0) {
    const target = -negLimit * -input;
    if (v > target) {
      const revSpeed = Math.max(0, -v);
      const a = v > 0 ? brakeAcc : Math.max(0, hull.hullAccelerationAt(clamp(revSpeed, 0, negLimit)));
      return Math.max(target, v - a * dt);
    }
    return Math.min(target, v + brakeAcc * dt);
  }
  // 某侧履带松开按键：该侧制动到 0（不空转滑行），另一侧仍可按自己的键独立运动
  return moveToward(v, 0, brakeAcc * dt);
}

function stepHullSubstep(state: VehicleSimState, opts: StepVehicleOptions, dt: number): void {
  const { hull, chassisIntent } = opts;
  const maxFwd = Math.max(0, hull.maxSpeed);
  const maxRev = clamp(hull.maxReverseSpeed, 0, maxFwd);
  const brakeAcc = Math.max(2, hull.launchAcceleration) * 1.5;

  if (opts.hullMode === 'wasd') {
    const drive = clamp(chassisIntent.drive, -1, 1);
    const turn = clamp(chassisIntent.turn, -1, 1);

    if (drive > 0) {
      const acc = state.hullV < 0 ? brakeAcc : Math.max(0, hull.hullAccelerationAt(state.hullV));
      state.hullV += acc * dt;
    } else if (drive < 0) {
      const acc = state.hullV > 0 ? brakeAcc : Math.max(0, hull.hullAccelerationAt(Math.abs(state.hullV)));
      state.hullV -= acc * dt;
    } else {
      // 与现有调试台一致：松开 W/S 立即刹停，按 A/D 原地纯转动不往前滑
      state.hullV = 0;
    }
    state.hullV = clamp(state.hullV, -maxRev, maxFwd);

    if (turn !== 0) {
      let alpha = Math.max(0, hull.hullTurnAccelerationAt(Math.abs(state.hullOmega)));
      if (state.hullOmega * turn < 0) alpha *= 1.5;
      state.hullOmega += turn * alpha * dt;
      state.hullOmega = clamp(state.hullOmega, -hull.maxTurnSpeed, hull.maxTurnSpeed);
    } else {
      state.hullOmega = moveToward(state.hullOmega, 0, Math.max(0.5, hull.maxTurnAcceleration) * dt);
    }

    // 供履带纹理、轨迹与监视器显示的实际左右履带接地速度
    const halfGauge = Math.max(0.2, opts.trackGauge) / 2;
    state.leftTrackV = state.hullV + state.hullOmega * halfGauge;
    state.rightTrackV = state.hullV - state.hullOmega * halfGauge;
  } else {
    const gauge = Math.max(0.2, opts.trackGauge);
    const leftIn = clamp(chassisIntent.leftTrack, -1, 1);
    const rightIn = clamp(chassisIntent.rightTrack, -1, 1);
    // 两侧反转对顶（如 W+D）时使用对称速度上限，保证从静止原地中心转向不前后漂移
    const opposing = leftIn * rightIn < 0;
    const posLimit = opposing ? Math.min(maxFwd, maxRev) : maxFwd;
    const negLimit = opposing ? Math.min(maxFwd, maxRev) : maxRev;

    state.leftTrackV = stepTrackSpeed(state.leftTrackV, leftIn, posLimit, negLimit, brakeAcc, hull, dt);
    state.rightTrackV = stepTrackSpeed(state.rightTrackV, rightIn, posLimit, negLimit, brakeAcc, hull, dt);

    state.hullV = clamp((state.leftTrackV + state.rightTrackV) / 2, -maxRev, maxFwd);
    const rawOmega = (state.leftTrackV - state.rightTrackV) / gauge;
    state.hullOmega = clamp(rawOmega, -hull.maxTurnSpeed, hull.maxTurnSpeed);
  }

  state.hullAngle = wrapAngle(state.hullAngle + state.hullOmega * dt);
  const dx = Math.cos(state.hullAngle) * state.hullV * dt;
  const dy = Math.sin(state.hullAngle) * state.hullV * dt;
  state.x += dx;
  state.y += dy;
  state.distanceTraveled += Math.hypot(dx, dy);

  const resolved = resolveCircleInArena(
    state.x,
    state.y,
    opts.hullRadius,
    opts.obstacles,
    opts.bounds,
  );
  if (resolved.hit) {
    // 撞墙后去掉朝墙内的速度分量（不弹开），保留沿墙滑行分量
    const nx = resolved.pushX;
    const ny = resolved.pushY;
    const nl = Math.hypot(nx, ny);
    if (nl > 1e-8) {
      const ux = nx / nl;
      const uy = ny / nl;
      const vx = Math.cos(state.hullAngle) * state.hullV;
      const vy = Math.sin(state.hullAngle) * state.hullV;
      const into = vx * ux + vy * uy;
      if (into < 0) {
        const nvx = vx - into * ux;
        const nvy = vy - into * uy;
        state.hullV = nvx * Math.cos(state.hullAngle) + nvy * Math.sin(state.hullAngle);
      }
    }
  }
  state.x = resolved.x;
  state.y = resolved.y;
}

function stepTurretSubstep(
  ts: TurretSimState,
  slot: TurretSlotDynamics,
  opts: StepVehicleOptions,
  dt: number,
): void {
  const wMax = Math.max(0, slot.maxTurnSpeed);
  const fullAlpha = Math.max(0, slot.turnAccelerationAt(Math.abs(ts.omega)));
  const stopDecel = Math.max(0.5, slot.maxTurnAcceleration);

  if (wMax <= 1e-6) {
    ts.omega = 0;
    return;
  }

  if (opts.turretMode === 'keys') {
    ts.lastTargetAngle = undefined;
    ts.targetRate = 0;
    const cmd = clamp(opts.turretKeyTurn, -1, 1);
    if (cmd !== 0) {
      let alpha = Math.max(0.05, fullAlpha);
      if (ts.omega * cmd < 0) alpha = Math.max(fullAlpha, stopDecel) * 1.5;
      ts.omega = clamp(ts.omega + cmd * alpha * dt, -wMax, wMax);
    } else {
      ts.omega = moveToward(ts.omega, 0, stopDecel * 0.85 * dt);
    }
    ts.angle = wrapAngle(ts.angle + ts.omega * dt);
    return;
  }

  // 鼠标模式：炮塔只由鼠标目标点驱动，鼠标双键不参与
  const pivot = opts.turretPivot(ts.slotIndex);
  const aim = opts.resolveMouseAim ? opts.resolveMouseAim(ts.slotIndex, pivot) : opts.mouseAim;
  if (!aim) {
    ts.lastTargetAngle = undefined;
    ts.targetRate = 0;
    ts.omega = moveToward(ts.omega, 0, stopDecel * dt);
    ts.angle = wrapAngle(ts.angle + ts.omega * dt);
    return;
  }

  const dx = aim.x - pivot.x;
  const dy = aim.y - pivot.y;
  if (dx * dx + dy * dy < 1e-6) {
    ts.lastTargetAngle = undefined;
    ts.targetRate = 0;
    ts.omega = moveToward(ts.omega, 0, stopDecel * dt);
    ts.angle = wrapAngle(ts.angle + ts.omega * dt);
    return;
  }

  const target = Math.atan2(dy, dx);
  let bearingRate = 0;
  if (ts.lastTargetAngle !== undefined) {
    const rawRate = angleDifference(target, ts.lastTargetAngle) / dt;
    bearingRate = clamp((ts.targetRate ?? 0) * 0.7 + rawRate * 0.3, -wMax, wMax);
  }
  ts.lastTargetAngle = target;
  ts.targetRate = bearingRate;

  const err = angleDifference(target, ts.angle);
  const absErr = Math.abs(err);
  const brakeAcc = Math.max(fullAlpha, stopDecel * 0.85, 0.5);
  const driveAcc = Math.max(fullAlpha, 0.05);
  // 前馈项承担目标视线本身的转动速度（消除行进间跟踪静差），位置误差项负责收敛偏差并安全制动
  const safeCorrection = Math.sqrt(2 * brakeAcc * absErr);
  const correction = Math.sign(err) * Math.min(absErr * 5, safeCorrection);
  const desiredOmega = clamp(correction + bearingRate, -wMax, wMax);
  const speedingUp =
    desiredOmega !== 0 &&
    ts.omega * desiredOmega >= 0 &&
    Math.abs(desiredOmega) > Math.abs(ts.omega);
  ts.omega = moveToward(ts.omega, desiredOmega, (speedingUp ? driveAcc : brakeAcc) * dt);
  ts.omega = clamp(ts.omega, -wMax, wMax);
  ts.angle = wrapAngle(ts.angle + ts.omega * dt);

  if (absErr < 8e-4 && Math.abs(ts.omega) < 0.01) {
    ts.angle = target;
    ts.omega = 0;
  }
}

/**
 * 推进全部炮塔共用的转动平台：只步进一次平台，再把同一个转角/角速度镜像到全部炮塔位。
 * 所有炮塔固定在同一块平台上，平台转多少度，全部炮塔就一起转多少度。
 */
function stepSharedPlatformSubstep(state: VehicleSimState, opts: StepVehicleOptions, dt: number): void {
  const lead = state.turrets[0];
  if (!lead) return;
  const platform = opts.platform ?? opts.turretSlots[0];
  if (!platform) return;
  stepTurretSubstep(lead, platform, opts, dt);
  for (let i = 1; i < state.turrets.length; i += 1) {
    const t = state.turrets[i];
    if (!t) continue;
    t.angle = lead.angle;
    t.omega = lead.omega;
    t.lastTargetAngle = lead.lastTargetAngle;
    t.targetRate = lead.targetRate;
  }
}

/** 推进车辆与共用转动平台上的全部炮塔（内部自动以 ≤1/120s 子步积分，保证不同帧率下手感与测试一致） */
export function stepVehicle(state: VehicleSimState, opts: StepVehicleOptions): void {
  const dt = Number.isFinite(opts.dt) ? clamp(opts.dt, 0, 0.2) : 0;
  if (dt <= 0) return;
  const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
  const h = dt / steps;

  for (let i = 0; i < steps; i += 1) {
    stepHullSubstep(state, opts, h);
    stepSharedPlatformSubstep(state, opts, h);
  }
}

/* ───────────────────────── 几何与碰撞辅助 ───────────────────────── */

export function resolveCircleInArena(
  x: number,
  y: number,
  radius: number,
  obstacles: readonly RectObstacle[],
  bounds: { minX: number; maxX: number; minY: number; maxY: number },
): { x: number; y: number; hit: boolean; pushX: number; pushY: number } {
  let px = x;
  let py = y;
  let hit = false;
  let pushX = 0;
  let pushY = 0;

  for (let pass = 0; pass < 3; pass += 1) {
    for (const r of obstacles) {
      const cx = clamp(px, r.x, r.x + r.w);
      const cy = clamp(py, r.y, r.y + r.h);
      const dx = px - cx;
      const dy = py - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 < radius * radius) {
        hit = true;
        if (d2 > 1e-10) {
          const d = Math.sqrt(d2);
          const push = radius - d;
          px += (dx / d) * push;
          py += (dy / d) * push;
          pushX += (dx / d) * push;
          pushY += (dy / d) * push;
        } else {
          const left = Math.abs(px - r.x);
          const right = Math.abs(r.x + r.w - px);
          const top = Math.abs(py - r.y);
          const bottom = Math.abs(r.y + r.h - py);
          const m = Math.min(left, right, top, bottom);
          if (m === left) { px = r.x - radius; pushX -= radius; }
          else if (m === right) { px = r.x + r.w + radius; pushX += radius; }
          else if (m === top) { py = r.y - radius; pushY -= radius; }
          else { py = r.y + r.h + radius; pushY += radius; }
        }
      }
    }
    const nx = clamp(px, bounds.minX + radius, bounds.maxX - radius);
    const ny = clamp(py, bounds.minY + radius, bounds.maxY - radius);
    if (nx !== px || ny !== py) {
      hit = true;
      pushX += nx - px;
      pushY += ny - py;
      px = nx;
      py = ny;
    }
  }
  return { x: px, y: py, hit, pushX, pushY };
}

/** 线段与轴对齐矩形求最早交点参数 t ∈ [0,1]（无交返回 null） */
export function segmentRectT(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: RectObstacle,
): number | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let tMin = 0;
  let tMax = 1;

  if (Math.abs(dx) < 1e-12) {
    if (x0 < r.x || x0 > r.x + r.w) return null;
  } else {
    let t1 = (r.x - x0) / dx;
    let t2 = (r.x + r.w - x0) / dx;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (Math.abs(dy) < 1e-12) {
    if (y0 < r.y || y0 > r.y + r.h) return null;
  } else {
    let t1 = (r.y - y0) / dy;
    let t2 = (r.y + r.h - y0) / dy;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  return tMin;
}

/** 线段与圆求最早交点参数 t ∈ [0,1]（起点在圆内返回 0，无交返回 null） */
export function segmentCircleT(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  cx: number,
  cy: number,
  radius: number,
): number | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const fx = x0 - cx;
  const fy = y0 - cy;
  const a = dx * dx + dy * dy;
  if (a < 1e-12) return fx * fx + fy * fy <= radius * radius ? 0 : null;
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - radius * radius;
  if (c <= 0) return 0;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  const t1 = (-b - sq) / (2 * a);
  if (t1 >= 0 && t1 <= 1) return t1;
  const t2 = (-b + sq) / (2 * a);
  if (t2 >= 0 && t2 <= 1) return t2;
  return null;
}
