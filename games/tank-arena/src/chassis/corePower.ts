/**
 * 能量核心动力模型
 *
 * x：归一化核心规格（0 = 最小核心，1 = 最大核心），不是实际半径。
 * 实际体积 / 重量由后续底盘公式从 x 映射得到（体积随核心增大而增大）。
 *
 * P(x) = 基础动力 + 四个共振峰
 *
 *   P(x) = floor + slope · x
 *          + Σ gain_i · exp( -(x - center_i)² / (2 · width_i²) )
 *
 * 基础动力随核心规格线性增加，保证“核心越大，整体动力越强”；
 * 四个高斯峰叠加后，在 x ∈ [0, 1] 内形成四个局部峰值。
 * 输出为抽象动力单位（PU），后续可乘以统一系数换算成展示数值。
 *
 * 【平衡再设计（核心动力曲线，所有武器与底盘保持自由搭配）】
 * 四峰峰位 x 保持不变（0.131 / 0.373 / 0.640 / 0.892，仍依次对应装甲车 / 轻坦 / 中坦 / 重坦的共振甜区），
 * 但峰功率比例由 0.370 / 0.543 / 0.733 / 0.928 调整为 0.300 / 0.480 / 0.750 / 0.980：
 * - 轻底盘峰功率被压低（装甲车 -19%、轻坦 -12%），中/重底盘峰功率提高（中坦 +2%、重坦 +6%）；
 * - 核心动力同时驱动整车机动（p = η·KP·P/m）与方向机功率（power = P·share）：
 *   小车扛大炮（如装甲车扛标准炮 11.4t、轻坦扛重炮 19.6t）虽然座圈合法，但推重比与方向机功率同步吃紧，
 *   车速明显落后于同武器的中/重坦平台、炮塔转速更慢；
 * - 轻底盘默认轻武器配置（装甲车·机枪 9.5t、轻坦·轻炮 15.0t）仍保持全场最快车速与足够方向机功率，
 *   保留“高速游击 / 薄甲收割”的生态位。
 */

export interface CorePowerBump {
  /** 峰值中心位置（归一化核心规格） */
  center: number;
  /** 高斯峰宽度，越小峰越窄 */
  width: number;
  /** 峰值增益 */
  gain: number;
}

export interface CorePowerPeak {
  /** 由小到大的峰值序号 */
  index: 1 | 2 | 3 | 4;
  /** 极值点对应的归一化核心规格 x */
  x: number;
  /** 该点的动力 P(x)，单位：PU */
  power: number;
}

export const CORE_POWER_DOMAIN = { min: 0, max: 1 } as const;

/** 线性基础动力：floor + slope · x */
export const CORE_POWER_BASELINE = {
  floor: 0.1,
  slope: 0.55,
} as const;

/** 四个共振峰，按核心规格从小到大排列（中心与增益按峰位不变、峰功率 0.30 / 0.48 / 0.75 / 0.98 反解） */
export const CORE_POWER_BUMPS: readonly CorePowerBump[] = [
  { center: 0.114049, width: 0.06, gain: 0.132048 },
  { center: 0.354935, width: 0.07, gain: 0.178191 },
  { center: 0.620398, width: 0.08, gain: 0.296087 },
  { center: 0.881694, width: 0.09, gain: 0.391022 },
];

/**
 * 四个局部极大值点（数值解，按 P'(x) = 0 求得）。
 * 峰位与再设计前完全一致（0.131045 / 0.373329 / 0.639538 / 0.892355），
 * 峰功率调整为 0.30 / 0.48 / 0.75 / 0.98（轻底盘压低、中/重底盘抬高）。
 */
export const CORE_POWER_PEAKS: readonly CorePowerPeak[] = [
  { index: 1, x: 0.131045, power: 0.3 },
  { index: 2, x: 0.373329, power: 0.48 },
  { index: 3, x: 0.639538, power: 0.75 },
  { index: 4, x: 0.892355, power: 0.98 },
];

/**
 * 计算给定归一化核心规格的输出动力。
 * 超出 [0, 1] 的输入会被截断到区间端点。
 */
export function corePower(x: number): number {
  const t = Math.min(Math.max(x, CORE_POWER_DOMAIN.min), CORE_POWER_DOMAIN.max);

  let power = CORE_POWER_BASELINE.floor + CORE_POWER_BASELINE.slope * t;

  for (const bump of CORE_POWER_BUMPS) {
    const z = (t - bump.center) / bump.width;
    power += bump.gain * Math.exp(-0.5 * z * z);
  }

  return power;
}
