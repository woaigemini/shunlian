/**
 * 装甲重量与防御值模型
 *
 * 与能量核心动力模型 corePower.ts 配套，遵循 fork1 的底盘设计前提：
 * - 核心越大 → 体积与自重越大、动力 P(x) 越强 → 能推动更厚的装甲；
 * - 装甲越厚 → 重量越大（且随厚度加速增长）→ 功重比 P / W_total 越低 → 速度越慢。
 *
 * 核心公式（t = 装甲厚度 mm，T_REF = 200 mm 为参考厚度，u = t / T_REF）：
 *
 *   装甲重量（吨）：
 *     W_armor = S · ρ · (k₁·u + k₂·u²)
 *     其中 S 为车体面积系数（车越大，同厚度覆盖面积越大、越重），
 *     ρ 为材料密度系数（相对均质钢，默认 1），
 *     k₁ = 15 为钢板自重项，k₂ = 12 为加厚所需的加强筋 / 悬挂加固增重项。
 *     在 S = 1、ρ = 1 下：50 / 100 / 150 / 200 mm 分别重 4.5 / 10.5 / 18 / 27 吨。
 *
 *   防御值（DEF）：
 *     D = D_REF · q · u / cos(θ)
 *     其中 D_REF = 360，q 为材质防护系数（默认 1），θ 为装甲倾角（度，默认 0°，上限 60°）。
 *     防御只取决于等效厚度，与车体大小 S 无关：大车想要同样的防御，必须付出更多重量。
 *     单位重量防御（比防御）E = D / W_armor = D_REF·q / (S·ρ·(k₁ + k₂·u)·cosθ)，
 *     随厚度 u 与车体面积系数 S 严格递减——厚甲更强，但每公斤换来的防御更低。
 *
 *   核心动力承重接口（连接 corePower(x)，不预设核心自重公式）：
 *     给定非装甲重量 W_other（核心自重 + 裸车体 + 武器等）与额定最低功重比 r_min（PU/t），
 *     动力允许的最大装甲重量 W_armor_cap = max(0, P(x) / r_min - W_other)，
 *     再由重量公式解析反解出最大可载厚度 t_max。
 *     因为 P(x) 有四个峰值，同一底盘下 t_max 也自然出现对应的四个甜区与三个低谷。
 *
 * 本模块为纯函数公式层，不包含界面与绘制代码，不修改现有地图或预览界面。
 */

/** 参考厚度 T_REF（mm）：u = 1 时对应的厚度 */
export const ARMOR_THICKNESS_REFERENCE = 200;

/** 重量一次项系数 k₁（吨，u = 1、S = 1、ρ = 1 时的钢板自重） */
export const ARMOR_WEIGHT_LINEAR = 15;

/** 重量二次项系数 k₂（吨，u = 1、S = 1、ρ = 1 时的额外加固结构增重） */
export const ARMOR_WEIGHT_QUADRATIC = 12;

/** 参考防御值 D_REF（u = 1、q = 1、θ = 0 时的防御值） */
export const ARMOR_DEFENSE_REFERENCE = 360;

/** 倾角上限（度），避免 cosθ 趋近 0 导致等效厚度无穷大 */
export const ARMOR_MAX_SLOPE_ANGLE_DEG = 60;

/** 四类底盘预设（对应核心动力的四个峰） */
export type ArmorProfileId = 'armored-car' | 'light-tank' | 'medium-tank' | 'heavy-tank';

export interface ArmorProfile {
  id: ArmorProfileId;
  name: string;
  /** 对应核心动力峰值序号 1–4 */
  peakIndex: 1 | 2 | 3 | 4;
  /** 面积系数 S：等效受保护面积倍率（同厚度下重量乘以 S） */
  areaScale: number;
}

/** 四类底盘的参考面积系数：装甲车车身小最省甲，重坦车体大同样厚度最费甲 */
export const ARMOR_PROFILES: Readonly<Record<ArmorProfileId, ArmorProfile>> = {
  'armored-car': { id: 'armored-car', name: '装甲车', peakIndex: 1, areaScale: 0.8 },
  'light-tank': { id: 'light-tank', name: '轻型坦克', peakIndex: 2, areaScale: 1.0 },
  'medium-tank': { id: 'medium-tank', name: '中型坦克', peakIndex: 3, areaScale: 1.2 },
  'heavy-tank': { id: 'heavy-tank', name: '重型坦克', peakIndex: 4, areaScale: 1.5 },
};

export interface ArmorWeightOptions {
  /** 底盘预设（提供默认面积系数 S），不传则默认 S = 1 */
  profile?: ArmorProfileId;
  /** 显式面积系数 S（优先级高于 profile） */
  areaScale?: number;
  /** 材料密度系数 ρ（相对均质钢，默认 1），只影响重量不影响防御 */
  densityFactor?: number;
}

export interface ArmorDefenseOptions {
  /** 材质防护系数 q（相对均质钢，默认 1），只影响防御不影响重量 */
  qualityFactor?: number;
  /** 装甲倾角 θ（度，默认 0°，自动限制在 [0, 60]），只提高等效厚度不增加重量 */
  slopeAngleDeg?: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function resolveAreaScale(options: ArmorWeightOptions): number {
  if (options.areaScale !== undefined) return Math.max(0, options.areaScale);
  if (options.profile !== undefined) return ARMOR_PROFILES[options.profile].areaScale;
  return 1;
}

function resolveDensity(options: ArmorWeightOptions): number {
  return Math.max(0, options.densityFactor ?? 1);
}

/** 归一化厚度 u = t / T_REF（t 截断为非负，不设上界） */
export function normalizedThickness(thicknessMm: number): number {
  return Math.max(0, thicknessMm) / ARMOR_THICKNESS_REFERENCE;
}

/**
 * 装甲重量公式：W_armor = S · ρ · (k₁·u + k₂·u²)，单位：吨。
 * 对 t ≥ 0 严格单调递增，且随厚度加速增长。
 */
export function armorWeight(
  thicknessMm: number,
  options: ArmorWeightOptions = {},
): number {
  const u = normalizedThickness(thicknessMm);
  const scale = resolveAreaScale(options) * resolveDensity(options);
  return scale * (ARMOR_WEIGHT_LINEAR * u + ARMOR_WEIGHT_QUADRATIC * u * u);
}

/**
 * 防御值公式：D = D_REF · q · (u / cosθ)，单位：DEF。
 * 只与等效厚度成正比，与车体大小无关。
 */
export function armorDefense(
  thicknessMm: number,
  options: ArmorDefenseOptions = {},
): number {
  const u = normalizedThickness(thicknessMm);
  const q = Math.max(0, options.qualityFactor ?? 1);
  const angleDeg = clamp(options.slopeAngleDeg ?? 0, 0, ARMOR_MAX_SLOPE_ANGLE_DEG);
  const cosTheta = Math.cos((angleDeg * Math.PI) / 180);
  return (ARMOR_DEFENSE_REFERENCE * q * u) / cosTheta;
}

/**
 * 单位重量防御（比防御）：D / W_armor，单位 DEF/t。
 * 数值上等于 D_REF·q / (S·ρ·(k₁ + k₂·u)·cosθ)，随厚度和车体增大而降低。
 */
export function armorDefensePerTon(
  thicknessMm: number,
  weightOptions: ArmorWeightOptions = {},
  defenseOptions: ArmorDefenseOptions = {},
): number {
  const w = armorWeight(thicknessMm, weightOptions);
  if (w <= 0) return 0;
  return armorDefense(thicknessMm, defenseOptions) / w;
}
