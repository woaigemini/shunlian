/**
 * 底盘 ↔ 炮塔 专属桥接层：纯接口契约（支持 1～2 个原生炮塔位）
 *
 * 本文件只定义类型（import type 在编译后完全擦除，不产生任何运行时代码依赖）。
 */

import type { ChassisProfileId } from '../chassis/mobility';
import type { ResolvedTurretSpecifics } from '../turret/spec';
import type { ResolvedDetectorSpecifics } from '../turret/detectorSpec';

/** 底盘侧待组装输入（纯底盘参数，不含炮塔信息） */
export interface ChassisAssemblyInput {
  /** 归一化核心规格 x ∈ [0, 1] */
  readonly coreSpec: number;
  /** 底盘裸自重（核心自重 + 裸车体，吨；不含炮塔，也不含附加装甲） */
  readonly baseWeight: number;
  /** 车体附加装甲厚度 mm */
  readonly armorThickness: number;
  /** 底盘型号预设（决定炮塔位数量：装甲车/轻坦 1 位，中坦/重坦 2 位） */
  readonly profile?: ChassisProfileId;
  /** 显式覆盖面积系数 S */
  readonly areaScale?: number;
  /** 覆盖直线传动效率 η_d */
  readonly driveEfficiency?: number;
  /** 覆盖车体转向效率 η_t */
  readonly turnEfficiency?: number;
  /** 底盘各炮塔位通用挂载座类型（默认 'universal'） */
  readonly mountType?: string;
  /** 单炮塔位默认最大挂载质量（吨），缺省取底盘预设 */
  readonly maxTurretMass?: number;
  /** 非标准自定义底盘可显式指定炮塔位数；四类标准底盘始终按底盘自身 1 / 2 规则执行 */
  readonly turretSlotCount?: number;
  /** 按炮塔位索引覆盖单槽质量上限（吨） */
  readonly slotMaxTurretMass?: readonly number[];
  /** 按炮塔位索引覆盖座圈类型 */
  readonly mountTypes?: readonly string[];
}

/** 桥接层连接选项 */
export interface BridgeLinkOptions {
  /** 默认核心功率分配给每个方向机的比例（默认 1） */
  readonly turretPowerShare?: number;
  /** 按炮塔位索引单独指定功率分配比例（优先级高于 turretPowerShare） */
  readonly turretPowerShares?: readonly number[];
  /** 接近最大挂载质量的告警比例（默认 0.85） */
  readonly warnMassRatio?: number;
}

export type BridgeIssueLevel = 'error' | 'warning';

export type BridgeIssueCode =
  | 'MOUNT_TYPE_MISMATCH'
  | 'TURRET_MASS_EXCEEDED'
  | 'NEAR_TURRET_MASS_LIMIT'
  | 'LOW_POWER_TO_WEIGHT'
  | 'TOO_MANY_TURRETS'
  | 'DETECTOR_MOUNT_MISMATCH'
  /** 对战规则：底盘裸自重被改成非底盘预设值（沙盒自由滑条仅限试车场） */
  | 'BASE_WEIGHT_OFF_PRESET'
  /** 对战规则：装甲厚度 / 倾角 / 面积系数超出该底盘允许范围 */
  | 'ARMOR_LIMIT_EXCEEDED'
  /** 对战规则：炮塔火力控制四参数被覆盖为非武器基准值（沙盒自由滑条仅限试车场） */
  | 'FIRE_CONTROL_OVERRIDE'
  /** 对战规则：炮塔座质量 / 配重 / 惯量 / 方向机效率 / 功率倍率 / 全局转速倍率被微调 */
  | 'SLOT_TUNING_OVERRIDE'
  /** 对战规则：副炮位（小座圈）安装了标准炮或重炮（仅允许机枪 / 轻炮 / 空置） */
  | 'SECONDARY_WEAPON_RESTRICTED';

export interface BridgeIssue {
  readonly level: BridgeIssueLevel;
  readonly code: BridgeIssueCode;
  /** 关联的炮塔位索引（整车级问题如功重比偏低时不带此字段） */
  readonly slotIndex?: number;
  readonly message: string;
}

/** 底盘侧快照（已计入所有已安装炮塔的质量压重） */
export interface HullLinkMetrics {
  /** 底盘自身重量（裸自重 + 装甲重量，不含炮塔），吨 */
  hullWeight: number;
  /** 装甲重量，吨 */
  armorWeight: number;
  /** 整车总重 M = hullWeight + 所有已安装炮塔质量之和，吨 */
  totalWeight: number;
  /** 核心动力 P(x)，PU */
  power: number;
  /** 计入全部炮塔压重后的启动加速度，格/秒² */
  launchAcceleration: number;
  /** 计入全部炮塔压重后的最大线速度，格/秒 */
  maxSpeed: number;
  /** 计入全部炮塔压重后的最大转向角加速度 α_max，rad/s² */
  maxTurnAcceleration: number;
  /** 计入全部炮塔压重后的最大转向角速度 ω_max，rad/s */
  maxTurnSpeed: number;
  /** 最大转向角速度，度/秒 */
  maxTurnSpeedDeg: number;
  /** 计入全部炮塔压重后的车体转动惯量 J */
  turnInertia: number;
}

/** 单个炮塔侧快照 */
export interface TurretLinkMetrics {
  spec: ResolvedTurretSpecifics;
  inertia: number;
  allocatedPower: number;
  maxTurnAcceleration: number;
  maxSpeed: number;
  maxSpeedDeg: number;
}

/** 多炮塔组合汇总指标 */
export interface MultiCombinedLinkMetrics {
  totalCombatWeight: number;
  /** 所有已传入的非空炮塔质量之和，吨 */
  totalTurretMass: number;
  powerToWeight: number;
  /** 底盘原生炮塔位数量 */
  slotCount: number;
  /** 实际挂载的非空炮塔数量（含违规超位挂载，便于界面提示） */
  mountedCount: number;
  /** 标准炮塔位默认单槽质量上限，吨 */
  maxTurretMassPerSlot: number;
}

/**
 * 全部炮塔共用的转动平台方向机指标。
 * 同一底盘上所有已挂载炮塔都固定在同一块转动平台上，共用一个平台转角：
 * 平台惯量 = Σ 炮塔惯量，平台驱动功率 = Σ 各炮塔方向机驱动功率（无炮塔时各项为 0）。
 */
export interface PlatformLinkMetrics {
  /** 平台等效转动惯量 J_p = Σ J_i */
  inertia: number;
  /** 平台方向机有效驱动功率 P_p = Σ P_drive_i */
  drivePower: number;
  /** 平台峰值转向角加速度 α_p(0)，rad/s² */
  maxTurnAcceleration: number;
  /** 平台最大转向角速度 ω_p,max，rad/s */
  maxSpeed: number;
  /** 平台最大转向角速度，度/秒 */
  maxSpeedDeg: number;
}

/** 单个炮塔位的连接结果 */
export interface TurretSlotConnection {
  readonly slotIndex: number;
  readonly slotLabel: string;
  /** 该位置是否传入了非空炮塔 */
  readonly mounted: boolean;
  /** 是否超出底盘原生炮塔位数量（违规超位） */
  readonly overflow: boolean;
  readonly maxTurretMass: number;
  readonly turret: TurretLinkMetrics | null;
  readonly allocatedPower: number;
  /** 本位机械条件是否允许（非超位且座圈匹配） */
  readonly mountOk: boolean;
  readonly compatible: boolean;
  /** 本位炮塔瞬时转向角加速度查询（未安装炮塔时返回 0） */
  turretTurnAccelerationAt(angularSpeed: number): number;
}

/** 多炮塔连接句柄（connectChassisTurrets 返回值） */
export interface MultiTurretConnection {
  readonly slotCount: number;
  readonly mountable: boolean;
  readonly compatible: boolean;
  readonly issues: readonly BridgeIssue[];
  readonly hull: HullLinkMetrics;
  readonly slots: readonly TurretSlotConnection[];
  readonly combined: MultiCombinedLinkMetrics;
  /** 全部炮塔共用的转动平台方向机指标（所有已挂载炮塔合并为一个平台方向机） */
  readonly platform: PlatformLinkMetrics;
  hullAccelerationAt(speed: number): number;
  hullTurnAccelerationAt(angularSpeed: number): number;
  /** 指定炮塔位索引查询其瞬时转向角加速度（rad/s²） */
  turretTurnAccelerationAt(slotIndex: number, angularSpeed: number): number;
  /** 共用转动平台当前角速度下的瞬时转向角加速度（rad/s²） */
  platformTurnAccelerationAt(angularSpeed: number): number;
}

/* ───────────── 炮台转盘探测器（DetectorSpecifics）的桥接耦合 ───────────── */

/**
 * 探测器侧快照（已耦合到炮台转盘与整车）。
 * 对应炮塔侧的 TurretLinkMetrics：表达探测器给整车 / 转盘带来的全部代价与合规状态。
 */
export interface DetectorLinkMetrics {
  /** 补齐默认值后的探测器特异性（规格） */
  readonly spec: ResolvedDetectorSpecifics;
  /** 探测器等效转盘惯量 J_det = kJt · I_fac · M_det（与炮塔惯量同口径，并入平台惯量） */
  readonly inertia: number;
  /** 核心功耗（PU）：从分给转盘的全部炮塔输入功率中扣除 */
  readonly powerDraw: number;
  /** 接入探测器前分给转盘的全部炮塔输入功率 Σ power_i（PU） */
  readonly inputPower: number;
  /** 扣除探测器功耗后剩余的平台输入功率（PU） */
  readonly remainingInputPower: number;
  /** 挂载座圈是否与底盘挂载座匹配 */
  readonly mountOk: boolean;
  /** 探测器是否合规（座圈匹配；不合规时仍保留在预览指标中，不偷偷删除） */
  readonly compatible: boolean;
  /** 相对未装探测器时平台最大转速变化率（withDetector / base − 1；负数 = 变慢） */
  readonly platformMaxSpeedDelta: number;
  /** 相对未装探测器时平台最大转速变化（度/秒；负数 = 变慢） */
  readonly platformMaxSpeedDeltaDeg: number;
}

/** 含探测器的整车汇总指标（在 MultiCombinedLinkMetrics 基础上补充探测器质量与核心功耗） */
export interface DetectorCombinedLinkMetrics extends MultiCombinedLinkMetrics {
  /** 探测器质量（吨），已计入 totalCombatWeight */
  readonly detectorMass: number;
  /** 探测器消耗的核心功率（PU），已从转盘输入功率中扣除；未装 / 被打掉后为 0 */
  readonly detectorPowerDraw: number;
}

/**
 * 底盘 ↔ 炮台转盘探测器 连接结果：
 * 在完整的多炮塔连接（MultiTurretConnection）之上，把探测器耦合进
 * 整车总重 / 底盘机动（hull）、转盘方向机（platform）、各炮塔有效功率（slots）与问题列表（issues）。
 * 未装探测器时，除 combined.detectorMass = 0 与 detector = null 外，其余指标与 base 完全一致。
 */
export interface ChassisDetectorConnection extends MultiTurretConnection {
  /** 未装探测器时的原始多炮塔连接（对比基准） */
  readonly base: MultiTurretConnection;
  /** 探测器耦合指标；未装探测器为 null */
  readonly detector: DetectorLinkMetrics | null;
  /** 含探测器压重的整车汇总指标 */
  readonly combined: DetectorCombinedLinkMetrics;
}
