/**
 * 炮台射击微自动吸附（瞄准辅助）
 *
 * 【模块边界】
 * 属于炮台模块（src/turret/），纯几何公式，不引用底盘、桥接、地图或武器目录。
 * 目标是否可吸附（存活、炮口到目标无墙体遮挡）由调用方判断后传入目标点或 null。
 *
 * 【吸附规则（“微”自动吸附）】
 * 设当前瞄准点到目标中心的距离为 d，吸附半径 R = captureRadius（格），最大吸附比例 k = maxPull（0~1）：
 * - d ≥ R 或 d = 0：不吸附，瞄准点保持原样；
 * - 0 < d < R：令 t = d / R，平滑权重 w(t) = (1 - t²)²（在目标中心与吸附边缘处斜率都为 0，进出吸附区不跳变），
 *   拉近比例 pull = k · w(t)，吸附后瞄准点 = 原瞄准点 + (目标中心 - 原瞄准点) · pull。
 * 性质：
 * - 吸附后到目标中心的距离 d' = d · (1 - pull) 严格小于 d，只会向目标靠近，不会越过目标中心；
 * - 拉近距离 d · pull 在 t = 1/√5 处取最大值 k · R · 16/(25√5) ≈ 0.286 · k · R，
 *   默认参数（R = 2.4 格，k = 0.5）下最大仅约 0.34 格，属于“轻微”修正，不会把明显偏离的准星硬锁到目标上；
 * - 拉近比例随距离单调递减，在吸附边缘平滑归零。
 */

export interface AimAssistPoint {
  readonly x: number;
  readonly y: number;
}

export interface TurretAimAssistInput {
  /** 吸附作用半径（格）：瞄准点进入以目标为圆心、该半径的圆内才生效 */
  readonly captureRadius?: number;
  /** 最大吸附比例（0~1）：最靠近目标时把瞄准点向目标中心拉近的比例上限 */
  readonly maxPull?: number;
}

export interface ResolvedTurretAimAssist {
  readonly captureRadius: number;
  readonly maxPull: number;
}

/** 默认微自动吸附参数：2.4 格吸附半径、最多 50% 拉近比例（最大拉近距离约 0.34 格） */
export const DEFAULT_TURRET_AIM_ASSIST: ResolvedTurretAimAssist = {
  captureRadius: 2.4,
  maxPull: 0.5,
};

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** 规范化吸附参数（限幅合理区间；captureRadius=0 或 maxPull=0 表示关闭吸附） */
export function resolveTurretAimAssist(input: TurretAimAssistInput = {}): ResolvedTurretAimAssist {
  return {
    captureRadius: Math.min(
      20,
      Math.max(0, finiteOr(input.captureRadius, DEFAULT_TURRET_AIM_ASSIST.captureRadius)),
    ),
    maxPull: Math.min(1, Math.max(0, finiteOr(input.maxPull, DEFAULT_TURRET_AIM_ASSIST.maxPull))),
  };
}

export interface TurretAimAssistResult {
  /** 吸附后的瞄准点（世界格坐标）；未吸附时等于原瞄准点 */
  readonly x: number;
  readonly y: number;
  /** 实际拉近比例（0 ~ maxPull）；0 表示未吸附 */
  readonly pull: number;
  /** 瞄准点被向目标中心拉近的距离（格） */
  readonly shift: number;
  /** 是否触发了有效吸附（目标存在、位于吸附半径内且不在目标中心） */
  readonly active: boolean;
}

/** 计算微自动吸附后的瞄准点（纯函数，不修改入参） */
export function applyTurretAimAssist(
  aim: AimAssistPoint,
  target: AimAssistPoint | null,
  config?: TurretAimAssistInput,
): TurretAimAssistResult {
  const unchanged: TurretAimAssistResult = { x: aim.x, y: aim.y, pull: 0, shift: 0, active: false };
  if (!target) return unchanged;
  const { captureRadius, maxPull } = resolveTurretAimAssist(config);
  if (captureRadius <= 0 || maxPull <= 0) return unchanged;

  const dx = target.x - aim.x;
  const dy = target.y - aim.y;
  const d = Math.hypot(dx, dy);
  if (d <= 1e-9 || d >= captureRadius) return unchanged;

  const t = d / captureRadius;
  const edge = 1 - t * t;
  const pull = maxPull * edge * edge;
  return {
    x: aim.x + dx * pull,
    y: aim.y + dy * pull,
    pull,
    shift: d * pull,
    active: true,
  };
}

/* ───────────────────────── 副武器向主武器射击方向微微靠拢 ───────────────────────── */

/**
 * 全部炮塔共用一块转动平台时，主武器与副武器默认平行射击；
 * 由于副武器安装座相对主武器横向偏置，其平行弹道会偏离主武器的瞄准点。
 * 这里以主武器的射击方向（平台角）为准，让副武器的开火方向绕自身枢轴微微转向主武器瞄准点：
 *
 * - 副武器“指向主武器瞄准点”的方位角：β = atan2(aim - secondaryPivot)；
 * - 与主武器射击方向的角差：Δ = wrap(β - primaryAngle)；
 * - 靠拢修正角：c = clamp(Δ · blend, ±maxDeg)，副武器开火方向 = primaryAngle + c。
 *
 * 性质：主武器射击方向完全不变（以主武器为准）；副武器只按 blend 比例靠拢且最多转 maxDeg，
 * 属于“微微靠近”，不会抢到与主武器完全汇聚到同一点。
 */

export interface TurretSecondaryConvergeInput {
  /** 靠拢比例（0~1）：副武器每次向“指向主武器瞄准点”方向靠拢的角差比例 */
  readonly blend?: number;
  /** 单次最大靠拢角（度）：限制副武器被带偏的幅度，保持“微微靠近” */
  readonly maxDeg?: number;
}

export interface ResolvedTurretSecondaryConverge {
  readonly blend: number;
  readonly maxDeg: number;
}

/** 默认副武器靠拢参数：25% 角差比例、单次最多靠拢 5° */
export const DEFAULT_SECONDARY_WEAPON_CONVERGE: ResolvedTurretSecondaryConverge = {
  blend: 0.25,
  maxDeg: 5,
};

/** 规范化副武器靠拢参数（限幅合理区间；blend=0 或 maxDeg=0 表示关闭靠拢） */
export function resolveTurretSecondaryConverge(
  input: TurretSecondaryConvergeInput = {},
): ResolvedTurretSecondaryConverge {
  return {
    blend: Math.min(1, Math.max(0, finiteOr(input.blend, DEFAULT_SECONDARY_WEAPON_CONVERGE.blend))),
    maxDeg: Math.min(30, Math.max(0, finiteOr(input.maxDeg, DEFAULT_SECONDARY_WEAPON_CONVERGE.maxDeg))),
  };
}

export interface SecondaryWeaponConvergeResult {
  /** 副武器最终开火方向角（rad）；未靠拢时等于主武器射击方向角 */
  readonly angle: number;
  /** 向主武器瞄准点靠拢的有符号角修正（rad，正为顺时针/向右） */
  readonly correction: number;
  /** 是否产生了有效靠拢 */
  readonly active: boolean;
}

function wrapAngle(rad: number): number {
  let r = rad;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r <= -Math.PI) r += Math.PI * 2;
  return r;
}

/**
 * 计算副武器的最终开火方向角：以主武器射击方向 primaryFiringAngle 为准，
 * 若主武器瞄准点 primaryAimPoint 存在且副武器枢轴 secondaryPivot 与之不重合，
 * 则把副武器开火方向向“副武器枢轴指向主武器瞄准点”的方向微微靠拢。
 */
export function convergeSecondaryWeaponAngle(
  primaryFiringAngle: number,
  secondaryPivot: AimAssistPoint,
  primaryAimPoint: AimAssistPoint | null,
  config?: TurretSecondaryConvergeInput,
): SecondaryWeaponConvergeResult {
  const unchanged: SecondaryWeaponConvergeResult = {
    angle: primaryFiringAngle,
    correction: 0,
    active: false,
  };
  if (!primaryAimPoint || !Number.isFinite(primaryFiringAngle)) return unchanged;
  const { blend, maxDeg } = resolveTurretSecondaryConverge(config);
  if (blend <= 0 || maxDeg <= 0) return unchanged;

  const dx = primaryAimPoint.x - secondaryPivot.x;
  const dy = primaryAimPoint.y - secondaryPivot.y;
  if (dx * dx + dy * dy <= 1e-12) return unchanged;

  const bearing = Math.atan2(dy, dx);
  const diff = wrapAngle(bearing - primaryFiringAngle);
  const maxRad = (maxDeg * Math.PI) / 180;
  const correction = Math.max(-maxRad, Math.min(maxRad, diff * blend));
  if (Math.abs(correction) <= 1e-9) return unchanged;

  return {
    angle: wrapAngle(primaryFiringAngle + correction),
    correction,
    active: true,
  };
}
