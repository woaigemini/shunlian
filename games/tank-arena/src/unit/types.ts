/**
 * 完整单位（玩家自由组装）数据类型
 *
 * 本层位于底盘、炮台、武器与桥接之上，负责把玩家的组装意图组合成可上场、可试驾的完整单位。
 * 仅使用 import type 引用各域类型（运行时不产生耦合）。
 */

import type { ChassisProfileId } from '../chassis/mobility';
import type { ResolvedTurretSpecifics } from '../turret/spec';
import type { DetectorSpecifics } from '../turret/detectorSpec';
import type { WeaponKind, WeaponSpec, HitResult } from '../weapons/types';
import type {
  BridgeIssue,
  ChassisDetectorConnection,
  DetectorLinkMetrics,
} from '../bridge/contracts';

/** 玩家在单个炮塔位上的组装选择 */
export interface UnitSlotAssembly {
  /** 是否在该槽位安装炮塔/武器；false 表示空置（质量为 0） */
  installed: boolean;
  /** 搭载的武器类型（机枪/轻炮/标准炮/重炮）；null 表示只装空炮塔座（无火力，仅配重与回转） */
  weaponId: WeaponKind | null;
  /** 炮塔座基础质量（吨），默认 1.0 */
  baseMass: number;
  /** 额外配重（吨，可正可负），默认 0；最终质量 = max(0, baseMass + 武器质量 + extraMass) */
  extraMass: number;
  /** 惯量系数倍率微调（默认 1，乘在武器身管惯量系数上） */
  inertiaScale: number;
  /** 方向机传动效率微调（默认 1） */
  traverseEfficiency: number;
  /** 方向机功率倍率微调（默认 1） */
  traverseFactor: number;
  /** 该炮塔座圈类型（默认 'universal'） */
  mountType: string;
  /** 可选自定义名称（缺省自动生成，如“标准炮塔”） */
  label?: string;
  /** 炮塔射速覆盖：射击间隔（秒/发），缺省取武器基准值 */
  fireInterval?: number;
  /** 炮塔换弹时间覆盖（秒），缺省取武器基准值 */
  reloadTime?: number;
  /** 炮塔弹药容量（弹匣发数）覆盖，缺省取武器基准值 */
  magazineSize?: number;
  /** 炮塔准确度覆盖：散布半角（度，越小越准），缺省取武器基准值 */
  spreadDeg?: number;
}

/** 规范化后的炮塔火力控制参数（必有确定值） */
export interface SlotFireControl {
  fireInterval: number;
  reloadTime: number;
  magazineSize: number;
  spreadDeg: number;
}

/** 槽位火力控制指标（射速、换弹、弹匣容量与准确度的综合结果） */
export interface SlotFireControlMetrics extends SlotFireControl {
  /** 弹匣内爆发射速（发/秒） */
  burstShotsPerSec: number;
  /** 含换弹的持续射速（发/秒） */
  sustainedShotsPerSec: number;
  /** 弹匣循环周期（秒）：(N - 1)·t_shot + t_reload */
  cycleDuration: number;
  /** 准确度百分比（0~100，越大越准） */
  accuracyPercent: number;
  /** 10 格参考距离下的最大弹着偏移半径（格，越小越准） */
  dispersionRadiusAt10: number;
}

/** 玩家完整单位蓝图（可命名、可保存、可导出 JSON 的纯数据） */
export interface UnitBlueprint {
  version: 1;
  id: string;
  name: string;
  /** 底盘型号 */
  profile: ChassisProfileId;
  /** 归一化核心规格 x ∈ [0, 1]（玩家可连续拖动，也可点四个峰值甜区） */
  coreSpec: number;
  /** 底盘裸自重（核心自重 + 裸车体，吨；不含装甲与炮塔） */
  baseWeight: number;
  /** 车体附加装甲厚度（mm） */
  armorThickness: number;
  /** 车体装甲倾角（度，默认 0）：只提高等效防御，不增加重量 */
  armorSlopeDeg: number;
  /** 显式覆盖面积系数 S（不传则用底盘预设） */
  areaScale?: number;
  /** 底盘挂载座类型（默认 'universal'） */
  mountType: string;
  /** 核心功率分配给每个方向机的默认比例（默认 1） */
  turretPowerShare: number;
  /** 全部炮塔转动速度总倍率（乘在各炮位 traverseFactor 上，默认 1；>1 变快，<1 变慢） */
  turretSpeedScale?: number;
  /**
   * 炮台转盘探测器（红外 / 雷达二选一；缺省或 null 表示不装）。每块转盘最多 1 具，不占炮塔位。
   * 与炮塔一样属于玩家自由选择：不合规（座圈不匹配等）不会被偷偷删除，而是在组装 issues 中明确提示；
   * 质量压整车、惯量并入转盘、功耗从转盘输入功率扣除，由桥接层 connectChassisDetector 统一耦合。
   */
  detector?: DetectorSpecifics | null;
  /**
   * 各炮塔位选择（按索引对应主炮位 0、副炮位 1……）。
   * 数组长度小于底盘原生位数时会自动补空槽；大于原生位数且已安装的部分会由桥接标记为超位违规。
   */
  slots: UnitSlotAssembly[];
}

/** 单个槽位的武器火力指标（未装武器时为 null） */
export interface SlotFirepower {
  weapon: WeaponSpec;
  /** 满穿持续 DPS（含装填周期） */
  sustainedDps: number;
  /** 弹匣内满穿爆发 DPS */
  burstDps: number;
  /** 弹匣循环周期（秒） */
  cycleDuration: number;
  /** 满穿单发伤害 */
  damagePerShot: number;
  /** 基准穿深 */
  penetration: number;
  /** 炮口初速（格/秒） */
  muzzleVelocity: number;
  /** 有效射程（格） */
  effectiveRange: number;
  /** 单发散布半角（度） */
  spreadDeg: number;
  /** 单发后坐冲量（吨·格/秒） */
  recoilImpulse: number;
}

/** 组装后完整单位的单个炮塔位结果 */
export interface AssembledUnitSlot {
  index: number;
  label: string;
  /** 玩家是否安装了炮塔 */
  installed: boolean;
  /** 是否超出底盘原生炮位数量 */
  overflow: boolean;
  /** 该炮位在整车火力中的角色：primary = 首个已装武器炮位（主武器基准）/ secondary = 副武器 / empty = 空置 */
  role: 'primary' | 'secondary' | 'empty';
  /** 该槽位炮塔规格（未安装为 null） */
  turretSpec: ResolvedTurretSpecifics | null;
  /** 该槽位炮塔总质量（吨） */
  turretMass: number;
  /** 本位允许的最大质量（吨） */
  maxTurretMass: number;
  /** 最大转向角加速度 rad/s² */
  maxTurnAcceleration: number;
  /** 最大转向角速度 rad/s */
  maxTurnSpeed: number;
  /** 最大转向角速度 °/s */
  maxTurnSpeedDeg: number;
  /** 火力指标（未安装武器为 null） */
  firepower: SlotFirepower | null;
  /** 炮台火力控制指标（射速/换弹/弹匣容量/准确度的当前生效值与派生指标） */
  fireControl: SlotFireControlMetrics;
  /** 本位是否合规 */
  compatible: boolean;
}

/** 完整单位汇总指标（底盘与所有已装炮塔/武器合并后） */
export interface AssembledUnitSummary {
  /** 整车战斗全重（吨） = 底盘裸自重 + 装甲重量 + 全部已装炮塔总质量 */
  totalCombatWeight: number;
  /** 底盘自身重量（裸自重 + 装甲重量，不含炮塔），吨 */
  hullWeight: number;
  /** 装甲重量，吨 */
  armorWeight: number;
  /** 全部已装炮塔质量之和，吨 */
  totalTurretMass: number;
  /** 转盘探测器质量（吨），已计入 totalCombatWeight；未装探测器为 0 */
  detectorMass: number;
  /** 转盘探测器消耗的核心功率（PU），已从转盘输入功率中扣除；未装探测器为 0 */
  detectorPowerDraw: number;
  /** 核心动力 P(x)，PU */
  corePower: number;
  /** 功重比 P(x) / 总重，PU/t */
  powerToWeight: number;
  /** 最大线速度（格/秒，已计所有炮塔压重） */
  maxSpeed: number;
  /** 启动加速度（格/秒²，已计所有炮塔压重） */
  launchAcceleration: number;
  /** 最大转向角加速度 α_max（rad/s²） */
  maxTurnAcceleration: number;
  /** 最大转向角速度 ω_max（rad/s 与 °/s） */
  maxTurnSpeed: number;
  maxTurnSpeedDeg: number;
  /** 车体正面等效防御值（已计倾角） */
  frontDefense: number;
  /** 单位装甲重量防御（DEF/t） */
  armorDefensePerTon: number;
  /** 原生炮塔位数量 */
  slotCount: number;
  /** 已安装炮塔数量（含违规超位） */
  mountedCount: number;
  /** 整车全部已装武器满穿持续 DPS 之和 */
  totalSustainedDps: number;
  /** 整车全部已装武器满穿一轮齐射伤害之和 */
  totalAlphaDamage: number;
}

/**
 * 全部炮塔共用的转动平台方向机指标。
 * 同一底盘上所有已装炮塔都固定在同一块转动平台上，共用一个平台转角：
 * 平台惯量 = Σ 炮塔惯量，平台驱动功率 = Σ 各炮塔方向机驱动功率（无炮塔时各项为 0）。
 */
export interface AssembledPlatformTraverse {
  /** 平台等效转动惯量 J_p = Σ J_i */
  inertia: number;
  /** 平台方向机有效驱动功率 P_p = Σ P_drive_i */
  drivePower: number;
  /** 平台峰值转向角加速度 α_p(0)，rad/s² */
  maxTurnAcceleration: number;
  /** 平台最大转向角速度 ω_p,max，rad/s 与 °/s */
  maxTurnSpeed: number;
  maxTurnSpeedDeg: number;
  /** 平台当前角速度下的瞬时转向角加速度（rad/s²） */
  turnAccelerationAt(angularSpeed: number): number;
}

/** 组装完成的完整单位实例（静态指标 + 实时物理/火力查询接口） */
export interface AssembledUnit {
  blueprint: UnitBlueprint;
  /** 机械与挂载规则是否合规（无任何 error 级 issue） */
  compatible: boolean;
  mountable: boolean;
  issues: readonly BridgeIssue[];
  summary: AssembledUnitSummary;
  slots: readonly AssembledUnitSlot[];
  /** 炮台转盘探测器耦合结果（未装探测器为 null；已计入转盘惯量 / 功耗、整车压重与 issues） */
  detector: DetectorLinkMetrics | null;
  /** 全部炮塔共用的转动平台方向机指标（所有已装炮塔合并为一个平台方向机；已含探测器惯量与功耗扣减） */
  platform: AssembledPlatformTraverse;
  /** 底层桥接连接（多炮位 + 转盘探测器耦合；connection.base 为未装探测器的原始多炮塔连接） */
  connection: ChassisDetectorConnection;
  /** 底盘当前线速度下的瞬时净线加速度（格/秒²） */
  hullAccelerationAt(speed: number): number;
  /** 底盘当前角速度下的瞬时转向角加速度（rad/s²） */
  hullTurnAccelerationAt(angularSpeed: number): number;
  /** 指定炮塔位当前角速度下的转向角加速度（rad/s²） */
  turretTurnAccelerationAt(slotIndex: number, angularSpeed: number): number;
  /** 指定槽位武器对某防御目标在指定直线距离下的单发命中结算（未装武器返回 null） */
  evaluateSlotFire(slotIndex: number, targetDefense: number, distance?: number): HitResult | null;
}
