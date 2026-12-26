/**
 * 炮台「换弹 + 方向机转动」演示时间线（纯函数状态曲线，无 DOM）
 *
 * 本文件位于外部界面/组装层（src/turretAudioLab/），只引用 src/turret/ 的公开接口，
 * 不引用底盘、武器或桥接目录。
 *
 * 离线 WAV 烘焙（scripts/bake-turret-reload-audio.mjs）与浏览器实时试听（main.ts）共用同一份时间线：
 * - 联合演示：t = 0 触发换弹，闭锁提示音落在 reloadTime 结束前一刻；同时方向机执行
 *   「右转 → 装填中保持 → 大角度回转 → 刹停 → 回正停稳」，展示换弹声与方向机转动声可清晰叠加；
 * - 纯转动演示：与 turretAudio.ts 的 renderTurretTraverseCycle 使用同一组目标角速度分段
 *   （加速 → 匀速保持 → 断电惯量滑行停稳 → 反向加速 → 滑行停稳）。
 */

/** 角度归一化到 (-π, π]（与 weaponAudioLab/combatScene.ts 相同的瞄准辅助） */
export function wrapAngle(a: number): number {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

/** 方向机瞄准跟踪策略（比例-速度跟踪，与 weaponAudioLab/combatScene.ts 相同） */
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

function clamp01(u: number): number {
  return Math.max(0, Math.min(1, u));
}

function smooth01(u: number): number {
  const t = clamp01(u);
  return t * t * (3 - 2 * t);
}

function waypointAngle(t: number, keys: ReadonlyArray<{ t: number; angle: number }>): number {
  if (t <= keys[0].t) return keys[0].angle;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (t >= a.t && t <= b.t) {
      const u = smooth01((t - a.t) / Math.max(1e-4, b.t - a.t));
      return a.angle + (b.angle - a.angle) * u;
    }
  }
  return keys[keys.length - 1].angle;
}

export interface TurretDemoState {
  /** 期望炮塔指向角 rad（相对画布中心 +X 向右） */
  aimAngle: number;
  /** 阶段中文标签 */
  label: string;
}

/** 联合演示总时长（秒）：覆盖一次完整换弹 + 换弹结束后的回转、刹停与回正收尾 */
export function getTurretDemoDuration(reloadTime: number): number {
  const rt = Math.max(0.15, Number.isFinite(reloadTime) ? reloadTime : 1.5);
  return Math.max(4.6, rt + 2.4);
}

/** 联合演示时间线：换弹在 t = 0 触发，方向机同步完成右转 → 保持 → 大角度回转 → 刹停 → 回正 */
export function getTurretDemoState(t: number, reloadTime: number): TurretDemoState {
  const rt = Math.max(0.15, Number.isFinite(reloadTime) ? reloadTime : 1.5);
  const total = getTurretDemoDuration(rt);

  const rightEnd = Math.max(0.9, rt * 0.55); // 右转到位（换弹进行中）
  const holdEnd = Math.max(rightEnd + 0.2, rt - 0.25); // 保持到换弹末段
  const swingEnd = holdEnd + Math.max(0.8, Math.min(1.4, (total - holdEnd) * 0.55)); // 换弹结束前后大角度回转
  const settleEnd = swingEnd + 0.25; // 回转到位刹停
  const returnEnd = Math.max(settleEnd + 0.1, Math.min(total - 0.35, settleEnd + 0.75)); // 回正到前方偏右

  const keys = [
    { t: 0, angle: 0 },
    { t: 0.15, angle: 0 },
    { t: rightEnd, angle: 1.55 },
    { t: holdEnd, angle: 1.55 },
    { t: swingEnd, angle: -1.5 },
    { t: settleEnd, angle: -1.5 },
    { t: returnEnd, angle: 0.55 },
    { t: total, angle: 0.55 },
  ];

  let label = '换弹启动 · 方向机右转';
  if (t >= returnEnd) label = '方向机停稳';
  else if (t >= settleEnd) label = '回正瞄准';
  else if (t >= swingEnd) label = '方向机刹停';
  else if (t >= holdEnd) label = t < rt ? '装填中 · 大角度回转' : '装填完成 · 大角度回转';
  else if (t >= rightEnd) label = '装填中 · 方向机保持';

  return { aimAngle: waypointAngle(t, keys), label };
}

/** 纯转动演示时长（秒），与 renderTurretTraverseCycle 的物理动作时长一致 */
export const TURRET_TRAVERSE_CYCLE_DURATION = 5.8;

/** 纯转动演示目标角速度（rad/s）：与 renderTurretTraverseCycle 同一组分段，由方向机物理积分出真实角速度 */
export function getTurretTraverseCycleOmega(t: number, maxSpeed: number): number {
  const cap = Math.max(0.05, maxSpeed);
  if (t >= 0.25 && t < 2.2) return cap;
  if (t >= 3.2 && t < 4.45) return -cap * 0.88;
  return 0;
}

/** 纯转动演示阶段标签（与 getTurretTraverseCycleOmega 分段对应） */
export function getTurretTraverseCycleLabel(t: number): string {
  if (t < 0.25) return '方向机待命';
  if (t < 2.2) return '向右加速并高速保持';
  if (t < 3.2) return '断电滑行 · 惯量减速停稳';
  if (t < 4.45) return '反向加速';
  if (t < TURRET_TRAVERSE_CYCLE_DURATION) return '再次滑行停稳';
  return '演示结束';
}
