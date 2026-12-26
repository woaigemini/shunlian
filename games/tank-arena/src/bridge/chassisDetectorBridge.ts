/**
 * 底盘 ↔ 炮台转盘探测器 专属桥接器（DetectorSpecifics 与底盘 / 转盘的耦合）
 *
 * 【职责定位】
 * 与 chassisTurretBridge.ts（底盘 ↔ 炮塔）同构：全项目允许同时引用底盘内部公式（corePower / armor / mobility / mount）
 * 与炮台转盘内部公式（detector / detectorSpec / traverse）的专属模块，负责把「炮台转盘上的探测器」耦合进整车：
 * - 炮台模块（src/turret/）自身只接收纯数值（质量、惯量、功耗、功率）与自身 DetectorSpecifics，不 import 底盘或桥接；
 * - 探测器固定在共用炮台转盘上（不与某一座炮塔绑定、不占炮塔位），因此耦合对象是「转盘 + 整车」：
 *
 * 1. 座圈匹配（同炮塔座圈规则）：
 *      底盘挂载座 chassisMount 与探测器座圈 detector.mountType 必须相同，或任一方为 'universal'；
 *      不匹配 → error 级问题 DETECTOR_MOUNT_MISMATCH，mountable = false、compatible = false，
 *      但探测器仍保留在预览指标中（质量 / 惯量 / 功耗照算，不偷偷删除玩家选择）。
 * 2. 质量压重（同炮塔质量压重口径）：
 *      M_total = 底盘裸重 + 装甲重 + Σ 炮塔质量 + 探测器质量
 *    重算底盘启动加速度、最大线速度、车体转向加速度 / 最大转向速度与车体转动惯量；
 *    功重比按含探测器压重重新评估（若因此跌破 0.015 PU/t 且炮塔侧尚未告警，补一条 LOW_POWER_TO_WEIGHT 警告）。
 * 3. 转盘方向机耦合（复用 ./turret/detector.ts 的 evaluatePlatformWithDetector）：
 *      J_p' = Σ J_turret + J_det（J_det = kJt · I_fac · M_det）
 *      P_in' = max(0, Σ power_i − powerDraw)，各炮塔有效输入功率按 P_in' / Σ power_i 等比例缩减
 *      P_p' = Σ η_i · φ_i · KTP · power_i'
 *    平台方向机指标（inertia / drivePower / maxTurnAcceleration / maxSpeed / maxSpeedDeg）与每个已挂炮塔的
 *    allocatedPower / maxTurnSpeed / maxTurnAcceleration / turretTurnAccelerationAt 全部改用缩减后的有效功率，
 *    与平台方向机保持同一口径（runtime 实际驱动平台转角，二者一致）。
 * 4. 对比与汇总：
 *      返回的 ChassisDetectorConnection 继承 MultiTurretConnection，可直接替换原 connectChassisTurrets 结果；
 *      另带 base（未装探测器的原始连接）、detector（探测器耦合指标，未装为 null）、
 *      combined.detectorMass（探测器质量，已计入总重）与 combined.detectorPowerDraw（探测器消耗的核心功率 PU）。
 *
 * 【未装探测器 / 探测器被打掉】
 * - detectorSpec 传 null 时：detector = null、combined.detectorMass = 0、combined.detectorPowerDraw = 0，
 *   其余指标 / 方法 / 引用与 base 完全一致（零改动）；
 * - 运行时探测器被敌方炮弹打掉后：用 detector.ts 的 detectorOperationalSpec(state, spec) 取有效规格（被打掉返回 null），
 *   把 null 交给 evaluatePlatformWithDetector / 本桥接即可回到未装探测器的基准（质量 / 惯量 / 核心功耗一并卸除）。
 *
 * 【与炮塔桥接的对应】
 *   connectChassisTurrets(chassisInput, turretSpecs, linkOptions)            ← 炮塔
 *   connectChassisDetector(chassisInput, turretSpecs, detectorSpec, linkOptions) ← 探测器（本文件）
 *   TurretLinkMetrics → DetectorLinkMetrics；TurretSlotConnection → slots（按有效功率刷新）
 */

import { corePower } from '../chassis/corePower';
import {
  CHASSIS_UNIVERSAL_MOUNT,
  hullTurnInertia,
  launchAcceleration,
  linearAcceleration,
  maxSpeed,
  maxTurnAcceleration,
  maxTurnSpeed,
  radToDeg,
  turnAcceleration,
  type MobilityOptions,
} from '../chassis/mobility';
import { evaluatePlatformWithDetector } from '../turret/detector';
import {
  DETECTOR_UNIVERSAL_MOUNT,
  resolveDetectorSpec,
  type DetectorSpecifics,
  type ResolvedDetectorSpecifics,
} from '../turret/detectorSpec';
import type { TurretSpecifics } from '../turret/spec';
import {
  turretMaxSpeed,
  turretMaxSpeedDeg,
  turretMaxTurnAcceleration,
  turretPlatformTurnAcceleration,
  turretTurnAcceleration,
  type PlatformTurretDrive,
} from '../turret/traverse';
import { connectChassisTurrets } from './chassisTurretBridge';
import type {
  BridgeIssue,
  BridgeLinkOptions,
  ChassisAssemblyInput,
  ChassisDetectorConnection,
  DetectorCombinedLinkMetrics,
  DetectorLinkMetrics,
  HullLinkMetrics,
  PlatformLinkMetrics,
  TurretLinkMetrics,
  TurretSlotConnection,
} from './contracts';

function normalizeMount(value: string | undefined): string {
  return value !== undefined && value.length > 0 ? value : CHASSIS_UNIVERSAL_MOUNT;
}

/** 座圈匹配规则（与炮塔—底盘桥接保持一致：相同或任一方为通用座圈） */
function mountsCompatible(chassisMount: string, detectorMount: string): boolean {
  return (
    chassisMount === detectorMount ||
    chassisMount === CHASSIS_UNIVERSAL_MOUNT ||
    detectorMount === DETECTOR_UNIVERSAL_MOUNT
  );
}

/**
 * 底盘 ↔ 炮台转盘探测器 连接：
 * 输入底盘装配输入、按炮塔位排列的炮塔特异性（与 connectChassisTurrets 完全一致）与探测器特异性（null = 不装），
 * 输出含探测器耦合结果的完整连接（继承 MultiTurretConnection）。
 */
export function connectChassisDetector(
  chassisInput: ChassisAssemblyInput,
  turretSpecs: readonly (TurretSpecifics | null)[],
  detectorSpec: DetectorSpecifics | null,
  linkOptions: BridgeLinkOptions = {},
): ChassisDetectorConnection {
  // 先按既有炮塔桥接得到基准连接（质量压重 / 炮塔问题 / 平台基准指标全部复用，不重复造公式）
  const base = connectChassisTurrets(chassisInput, turretSpecs, linkOptions);
  if (detectorSpec === null) {
    return {
      ...base,
      base,
      detector: null,
      combined: { ...base.combined, detectorMass: 0, detectorPowerDraw: 0 },
    };
  }

  const resolved: ResolvedDetectorSpecifics = resolveDetectorSpec(detectorSpec);
  const coreSpec = chassisInput.coreSpec;
  const mobilityOpts: MobilityOptions = {
    profile: chassisInput.profile,
    areaScale: chassisInput.areaScale,
    driveEfficiency: chassisInput.driveEfficiency,
    turnEfficiency: chassisInput.turnEfficiency,
  };
  const power = corePower(coreSpec);

  // 1. 转盘方向机：探测器惯量并入平台、功耗从平台输入功率按占比扣除
  const drives: PlatformTurretDrive[] = [];
  for (const slot of base.slots) {
    if (slot.turret) drives.push({ power: slot.allocatedPower, spec: slot.turret.spec });
  }
  const detEval = evaluatePlatformWithDetector(drives, resolved);
  const powerScale = detEval.inputPower > 0 ? detEval.remainingInputPower / detEval.inputPower : 0;

  // 各炮塔有效功率按剩余输入功率占比等比例缩减（与平台方向机同一口径）
  const slots: TurretSlotConnection[] = base.slots.map((slot) => {
    if (!slot.turret) return slot;
    const effectivePower = slot.allocatedPower * powerScale;
    const spec = slot.turret.spec;
    const turret: TurretLinkMetrics = {
      spec,
      inertia: slot.turret.inertia,
      allocatedPower: effectivePower,
      maxTurnAcceleration: turretMaxTurnAcceleration(effectivePower, spec),
      maxSpeed: turretMaxSpeed(effectivePower, spec),
      maxSpeedDeg: turretMaxSpeedDeg(effectivePower, spec),
    };
    return {
      ...slot,
      turret,
      allocatedPower: effectivePower,
      turretTurnAccelerationAt: (angularSpeed: number) =>
        turretTurnAcceleration(angularSpeed, effectivePower, spec),
    };
  });

  const platform: PlatformLinkMetrics = {
    inertia: detEval.withDetector.inertia,
    drivePower: detEval.withDetector.drivePower,
    maxTurnAcceleration: detEval.withDetector.maxTurnAcceleration,
    maxSpeed: detEval.withDetector.maxSpeed,
    maxSpeedDeg: detEval.withDetector.maxSpeedDeg,
  };

  // 2. 整车压重：探测器质量与炮塔同口径压到底盘上，重算底盘机动
  const detectorMass = Math.max(0, resolved.mass);
  const totalWeight = base.hull.totalWeight + detectorMass;
  const turnRateMax = maxTurnSpeed(coreSpec, totalWeight, mobilityOpts);
  const hull: HullLinkMetrics = {
    hullWeight: base.hull.hullWeight,
    armorWeight: base.hull.armorWeight,
    totalWeight,
    power,
    launchAcceleration: launchAcceleration(coreSpec, totalWeight, mobilityOpts),
    maxSpeed: maxSpeed(coreSpec, totalWeight, mobilityOpts),
    maxTurnAcceleration: maxTurnAcceleration(coreSpec, totalWeight, mobilityOpts),
    maxTurnSpeed: turnRateMax,
    maxTurnSpeedDeg: radToDeg(turnRateMax),
    turnInertia: hullTurnInertia(totalWeight, mobilityOpts),
  };
  const powerToWeight = totalWeight > 0 ? power / totalWeight : 0;

  // 3. 合规校验与问题汇总（炮塔问题 + 探测器问题）
  const chassisMount = normalizeMount(chassisInput.mountType);
  const mountOk = mountsCompatible(chassisMount, resolved.mountType);
  const issues: BridgeIssue[] = [...base.issues];
  if (!mountOk) {
    issues.push({
      level: 'error',
      code: 'DETECTOR_MOUNT_MISMATCH',
      message: `炮台转盘：探测器座圈「${resolved.mountType}」与底盘挂载座「${chassisMount}」不匹配`,
    });
  }
  if (
    powerToWeight < 0.015 &&
    !base.issues.some((issue) => issue.code === 'LOW_POWER_TO_WEIGHT')
  ) {
    issues.push({
      level: 'warning',
      code: 'LOW_POWER_TO_WEIGHT',
      message: `整车功重比 ${powerToWeight.toFixed(4)} PU/t 偏低（含全部炮塔与探测器压重），底盘机动严重受限`,
    });
  }
  const compatible = !issues.some((issue) => issue.level === 'error');
  const mountable = base.mountable && mountOk;

  const detector: DetectorLinkMetrics = {
    spec: resolved,
    inertia: detEval.detectorInertia,
    powerDraw: detEval.powerDraw,
    inputPower: detEval.inputPower,
    remainingInputPower: detEval.remainingInputPower,
    mountOk,
    compatible: mountOk,
    platformMaxSpeedDelta: detEval.maxSpeedDelta,
    platformMaxSpeedDeltaDeg: detEval.maxSpeedDeltaDeg,
  };

  const combined: DetectorCombinedLinkMetrics = {
    ...base.combined,
    totalCombatWeight: totalWeight,
    powerToWeight,
    detectorMass,
    detectorPowerDraw: detEval.powerDraw,
  };

  return {
    ...base,
    base,
    detector,
    issues,
    compatible,
    mountable,
    slots,
    hull,
    platform,
    combined,
    hullAccelerationAt: (speed: number) => linearAcceleration(speed, coreSpec, totalWeight, mobilityOpts),
    hullTurnAccelerationAt: (angularSpeed: number) =>
      turnAcceleration(angularSpeed, coreSpec, totalWeight, mobilityOpts),
    turretTurnAccelerationAt: (slotIndex: number, angularSpeed: number) => {
      const slot = slots[slotIndex];
      return slot ? slot.turretTurnAccelerationAt(angularSpeed) : 0;
    },
    platformTurnAccelerationAt: (angularSpeed: number) =>
      turretPlatformTurnAcceleration(angularSpeed, platform.drivePower, platform.inertia),
  };
}
