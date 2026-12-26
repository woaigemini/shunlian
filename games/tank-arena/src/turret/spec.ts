/**
 * 炮台专属规格与“炮台特异性”定义
 *
 * 【模块边界】
 * - 本文件属于炮台模块（src/turret/），后续炮台的装甲、火炮、方向机等代码全部放在本目录；
 * - 禁止在本目录中 import '../chassis/*' 或 '../bridge/*'：
 *   炮台不直接读取底盘核心公式，所需功率由桥接层以纯数值形式传入；
 * - 底盘需要了解的炮台信息，全部通过本文件的 TurretSpecifics 接口表达。
 *
 * 【什么是“炮台特异性”】
 * 不同炮塔即使都装在同一个底盘上，表现也不同，差异来自：
 * - mass：炮塔自身总重（吨，含火炮、座圈、电机等），会经桥接层压到底盘总重上；
 * - inertiaFactor：炮塔等效惯量 / 配平系数（炮管越长、重心越靠前越大）；
 * - traverseEfficiency：方向机传动效率；
 * - traverseFactor：方向机功率倍率（大功率方向机或功率再分配）；
 * - mountType：炮塔座圈/挂载接口类型，必须与底盘挂载座匹配（'universal' 为通用座圈）。
 */

/** 通用挂载座圈标识（与底盘约定的共同字面量值，无需跨目录 import） */
export const TURRET_UNIVERSAL_MOUNT = 'universal';

/** 炮台火力控制参数（射速/换弹/容量/准确度）默认基准值（未挂具体武器时的默认值） */
export const DEFAULT_TURRET_FIRE_CONTROL = {
  fireInterval: 1.0,
  reloadTime: 1.5,
  magazineSize: 10,
  spreadDeg: 1.0,
} as const;

/** 炮台特异性输入接口（除 id 与 mass 外均可缺省，由 resolveTurretSpec 补默认值） */
export interface TurretSpecifics {
  /** 炮塔特异性标识（型号或配置 ID） */
  readonly id: string;
  /** 显示名称（可选，缺省用 id） */
  readonly name?: string;
  /** 炮塔自身总重，吨（含炮管/火炮/座圈/方向机电机） */
  readonly mass: number;
  /** 等效惯量 / 配平系数 I_fac，默认 1 */
  readonly inertiaFactor?: number;
  /** 方向机传动效率 η_tur，默认 1 */
  readonly traverseEfficiency?: number;
  /** 方向机功率倍率 φ_tur，默认 1 */
  readonly traverseFactor?: number;
  /** 炮塔座圈类型，默认 'universal'（专用座圈如 'heavy-ring' 需底盘同类型或通用适配） */
  readonly mountType?: string;
  /** 射速相关：弹匣内射击间隔（秒/发），默认 1.0（越小射速越快） */
  readonly fireInterval?: number;
  /** 换弹时间（秒）：弹匣打空后重新装填所需时间，默认 1.5 */
  readonly reloadTime?: number;
  /** 弹药容量（弹匣容量，发），默认 10 */
  readonly magazineSize?: number;
  /** 准确度：散布半角（度），越小越准，默认 1.0 */
  readonly spreadDeg?: number;
}

/** 补齐默认值后的标准炮台特异性 */
export interface ResolvedTurretSpecifics {
  readonly id: string;
  readonly name: string;
  readonly mass: number;
  readonly inertiaFactor: number;
  readonly traverseEfficiency: number;
  readonly traverseFactor: number;
  readonly mountType: string;
  readonly fireInterval: number;
  readonly reloadTime: number;
  readonly magazineSize: number;
  readonly spreadDeg: number;
}

function nonNeg(value: number): number {
  return Math.max(0, value);
}

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** 将炮台特异性输入规范化为完整字段（幂等：重复调用结果不变） */
export function resolveTurretSpec(spec: TurretSpecifics): ResolvedTurretSpecifics {
  const d = DEFAULT_TURRET_FIRE_CONTROL;
  return {
    id: spec.id,
    name: spec.name ?? spec.id,
    mass: nonNeg(spec.mass),
    inertiaFactor: nonNeg(spec.inertiaFactor ?? 1),
    traverseEfficiency: nonNeg(spec.traverseEfficiency ?? 1),
    traverseFactor: nonNeg(spec.traverseFactor ?? 1),
    mountType:
      spec.mountType !== undefined && spec.mountType.length > 0
        ? spec.mountType
        : TURRET_UNIVERSAL_MOUNT,
    fireInterval: Math.max(0.01, finiteOr(spec.fireInterval, d.fireInterval)),
    reloadTime: nonNeg(finiteOr(spec.reloadTime, d.reloadTime)),
    magazineSize: Math.max(1, Math.round(finiteOr(spec.magazineSize, d.magazineSize))),
    spreadDeg: nonNeg(finiteOr(spec.spreadDeg, d.spreadDeg)),
  };
}

/**
 * 参考炮台特异性预设（用于在正式武器/炮塔设计公式完成前做对接验证）。
 * 后续正式炮台模块可用相同 TurretSpecifics 结构替换或扩展这些条目。
 */
export const TURRET_PRESETS: Readonly<Record<string, TurretSpecifics>> = {
  'light-ap': {
    id: 'light-ap',
    name: '轻型速射炮塔',
    mass: 1.6,
    inertiaFactor: 1.0,
    traverseEfficiency: 1.05,
    traverseFactor: 1.0,
    mountType: 'universal',
  },
  'standard-mb': {
    id: 'standard-mb',
    name: '中型标准炮塔',
    mass: 3.5,
    inertiaFactor: 1.0,
    traverseEfficiency: 1.0,
    traverseFactor: 1.0,
    mountType: 'universal',
  },
  'long-barrel': {
    id: 'long-barrel',
    name: '长身管炮塔（前置重心偏惯）',
    mass: 8.5,
    inertiaFactor: 1.25,
    traverseEfficiency: 1.0,
    traverseFactor: 1.15,
    mountType: 'universal',
  },
  'heavy-siege': {
    id: 'heavy-siege',
    name: '重型攻坚炮塔（专用重座圈）',
    mass: 14,
    inertiaFactor: 1.2,
    traverseEfficiency: 0.95,
    traverseFactor: 1.0,
    mountType: 'heavy-ring',
  },
};
