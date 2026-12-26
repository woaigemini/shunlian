/**
 * 底盘 ↔ 炮塔 专属桥接器（支持单炮塔与多炮塔位连接）
 *
 * 【职责定位】
 * 全项目唯一允许同时引用底盘内部公式与炮台内部公式的专属模块。
 * - 底盘（src/chassis/）只提供自身公式与“炮塔位数量 / 单槽质量上限 / 座圈类型”规则；
 * - 炮台（src/turret/）只接收功率数值（PU）与自身 TurretSpecifics；
 * - 桥接层负责把多个炮塔的特异性与底盘规则对齐。
 *
 * 【多炮塔相接规则】
 * 1. 炮塔位数量由底盘决定（src/chassis/mount.ts）：
 *      装甲车 = 1 位，轻坦 = 1 位，中坦 = 2 位，重坦 = 2 位。
 *    原生炮塔位可以空置（传 null）；传入非空炮塔的索引超出底盘原生位数时记为 TOO_MANY_TURRETS 违规错误。
 *    为便于界面预览“强行多塞炮塔会怎样”，违规超位的炮塔质量仍计入试算总重并绘制预览，但 compatible = false。
 * 2. 质量压重：所有已挂载炮塔的质量之和压到底盘自身重量上：
 *      M_total = (baseWeight + armorWeight) + Σ(turret_i.mass)
 *    再统一计算底盘的启动加速、最大速度与车体转向指标。
 * 3. 各炮塔独立计算：每个炮塔按自己的 mass / inertiaFactor / traverseEfficiency /
 *    traverseFactor / mountType 与分给本炮塔的功率单独计算方向机性能，互不串味。
 * 4. 全部炮塔共用一块转动平台：同一底盘上所有已挂载炮塔固定在同一平台上，共用一个平台转角。
 *    平台方向机指标（connection.platform / platformTurnAccelerationAt）把全部已挂载炮塔的惯量
 *    与驱动功率合并为一个平台方向机，运行时所有炮塔都随这块平台一起转。
 * 5. 单炮塔函数 connectChassisTurret 保留原有签名，内部直接复用多炮塔逻辑。
 */

import { corePower } from '../chassis/corePower';
import { armorWeight } from '../chassis/armor';
import {
  linearAcceleration,
  launchAcceleration,
  maxSpeed,
  turnAcceleration,
  maxTurnAcceleration,
  maxTurnSpeed,
  hullTurnInertia,
  radToDeg,
  CHASSIS_UNIVERSAL_MOUNT,
  type MobilityOptions,
} from '../chassis/mobility';
import {
  getChassisSlots,
  getChassisSlotCount,
  overflowSlotLabel,
} from '../chassis/mount';
import { resolveTurretSpec, type TurretSpecifics } from '../turret/spec';
import {
  evaluateTurretPlatform,
  turretPlatformTurnAcceleration,
  turretTurnAcceleration,
  turretMaxSpeed,
  turretMaxSpeedDeg,
  turretMaxTurnAcceleration,
  turretTurnInertia,
  type PlatformTurretDrive,
} from '../turret/traverse';
import type {
  BridgeIssue,
  BridgeLinkOptions,
  ChassisAssemblyInput,
  HullLinkMetrics,
  MultiCombinedLinkMetrics,
  MultiTurretConnection,
  PlatformLinkMetrics,
  TurretLinkMetrics,
  TurretSlotConnection,
} from './contracts';

function nonNeg(value: number): number {
  return Math.max(0, value);
}

function normalizeMount(value: string | undefined): string {
  return value !== undefined && value.length > 0 ? value : CHASSIS_UNIVERSAL_MOUNT;
}

function mountsCompatible(chassisMount: string, turretMount: string): boolean {
  return (
    chassisMount === turretMount ||
    chassisMount === CHASSIS_UNIVERSAL_MOUNT ||
    turretMount === CHASSIS_UNIVERSAL_MOUNT
  );
}

function buildHullMetrics(
  input: ChassisAssemblyInput,
  mobilityOpts: MobilityOptions,
  totalWeight: number,
  wArmor: number,
  power: number,
): HullLinkMetrics {
  const coreSpec = input.coreSpec;
  const turnRateMax = maxTurnSpeed(coreSpec, totalWeight, mobilityOpts);
  return {
    hullWeight: nonNeg(input.baseWeight) + wArmor,
    armorWeight: wArmor,
    totalWeight,
    power,
    launchAcceleration: launchAcceleration(coreSpec, totalWeight, mobilityOpts),
    maxSpeed: maxSpeed(coreSpec, totalWeight, mobilityOpts),
    maxTurnAcceleration: maxTurnAcceleration(coreSpec, totalWeight, mobilityOpts),
    maxTurnSpeed: turnRateMax,
    maxTurnSpeedDeg: radToDeg(turnRateMax),
    turnInertia: hullTurnInertia(totalWeight, mobilityOpts),
  };
}

/**
 * 多炮塔位专属连接：输入底盘配置与按炮塔位索引排列的炮塔特异性数组（空位传 null）。
 * 返回底盘（计入全部炮塔总重）与每个炮塔位的独立指标和动态查询句柄。
 */
export function connectChassisTurrets(
  chassisInput: ChassisAssemblyInput,
  turretSpecs: readonly (TurretSpecifics | null)[],
  linkOptions: BridgeLinkOptions = {},
): MultiTurretConnection {
  const coreSpec = chassisInput.coreSpec;
  const mobilityOpts: MobilityOptions = {
    profile: chassisInput.profile,
    areaScale: chassisInput.areaScale,
    driveEfficiency: chassisInput.driveEfficiency,
    turnEfficiency: chassisInput.turnEfficiency,
  };

  // 1. 底盘原生炮塔位规则（来自 src/chassis/mount.ts）
  const slotCount = getChassisSlotCount(chassisInput.profile, chassisInput.turretSlotCount);
  const nativeSlots = getChassisSlots(chassisInput.profile, {
    explicitCount: chassisInput.turretSlotCount,
    defaultMaxMass: chassisInput.maxTurretMass,
    slotMaxTurretMass: chassisInput.slotMaxTurretMass,
  });

  // 遍历原生位数与实际传入位数中的较大者，保证超位炮塔也能出现在 slots 预览中
  const totalEntries = Math.max(slotCount, turretSpecs.length);
  const power = corePower(coreSpec);
  const wArmor = armorWeight(nonNeg(chassisInput.armorThickness), mobilityOpts);
  const defaultMaxPerSlot = nonNeg(chassisInput.maxTurretMass ?? (chassisInput.profile ? nativeSlots[0]?.maxTurretMass ?? 10 : 10));

  const issues: BridgeIssue[] = [];
  const slots: TurretSlotConnection[] = [];
  const slotQueryFns: Array<(angularSpeed: number) => number> = [];
  /** 全部已挂载炮塔（含超位）：它们固定在同一块转动平台上，惯量与驱动功率合并为平台方向机 */
  const platformDrives: PlatformTurretDrive[] = [];

  let totalTurretMass = 0;
  let mountedCount = 0;
  let mountable = true;
  const warnMassRatio = Math.min(1, Math.max(0, linkOptions.warnMassRatio ?? 0.85));

  for (let i = 0; i < totalEntries; i += 1) {
    const raw = i < turretSpecs.length ? turretSpecs[i] : null;
    const overflow = i >= slotCount;
    const label = nativeSlots[i]?.label ?? overflowSlotLabel(i);
    const slotMaxMass = nonNeg(
      chassisInput.slotMaxTurretMass?.[i] ?? nativeSlots[i]?.maxTurretMass ?? defaultMaxPerSlot,
    );
    const chassisMount = normalizeMount(chassisInput.mountTypes?.[i] ?? chassisInput.mountType);
    const shareRaw = linkOptions.turretPowerShares?.[i] ?? linkOptions.turretPowerShare ?? 1;
    const slotPowerShare = nonNeg(shareRaw);
    const allocatedPower = raw !== null ? power * slotPowerShare : 0;

    if (overflow) {
      if (raw !== null) {
        issues.push({
          level: 'error',
          code: 'TOO_MANY_TURRETS',
          slotIndex: i,
          message: `${label}：该底盘最多只能装 ${slotCount} 个炮塔，此炮塔超出炮塔位数量上限`,
        });
      }
      if (raw === null) {
        // 超出底盘原生位数的空占位不报错，但也不参与指标
        const emptyFn = (_angularSpeed: number): number => 0;
        slotQueryFns.push(emptyFn);
        slots.push({
          slotIndex: i,
          slotLabel: label,
          mounted: false,
          overflow: true,
          maxTurretMass: slotMaxMass,
          turret: null,
          allocatedPower: 0,
          mountOk: false,
          compatible: true,
          turretTurnAccelerationAt: emptyFn,
        });
        continue;
      }
    }

    if (raw === null) {
      const emptyFn = (_angularSpeed: number): number => 0;
      slotQueryFns.push(emptyFn);
      slots.push({
        slotIndex: i,
        slotLabel: label,
        mounted: false,
        overflow,
        maxTurretMass: slotMaxMass,
        turret: null,
        allocatedPower: 0,
        mountOk: true,
        compatible: true,
        turretTurnAccelerationAt: emptyFn,
      });
      continue;
    }

    // 已挂载炮塔（含预览用的超位炮塔）
    mountedCount += 1;
    const tSpec = resolveTurretSpec(raw);
    totalTurretMass += tSpec.mass;
    platformDrives.push({ power: allocatedPower, spec: tSpec });

    const turretMetrics: TurretLinkMetrics = {
      spec: tSpec,
      inertia: turretTurnInertia(tSpec),
      allocatedPower,
      maxTurnAcceleration: turretMaxTurnAcceleration(allocatedPower, tSpec),
      maxSpeed: turretMaxSpeed(allocatedPower, tSpec),
      maxSpeedDeg: turretMaxSpeedDeg(allocatedPower, tSpec),
    };

    const slotIssues: BridgeIssue[] = [];
    const seatMatch = mountsCompatible(chassisMount, tSpec.mountType);
    if (!seatMatch) {
      slotIssues.push({
        level: 'error',
        code: 'MOUNT_TYPE_MISMATCH',
        slotIndex: i,
        message: `${label}：炮塔座圈「${tSpec.mountType}」与底盘挂载座「${chassisMount}」不匹配`,
      });
    }
    if (tSpec.mass > slotMaxMass) {
      slotIssues.push({
        level: 'error',
        code: 'TURRET_MASS_EXCEEDED',
        slotIndex: i,
        message: `${label}：炮塔质量 ${tSpec.mass.toFixed(2)}t 超过本位上限 ${slotMaxMass.toFixed(2)}t`,
      });
    } else if (slotMaxMass > 0 && tSpec.mass > slotMaxMass * warnMassRatio) {
      slotIssues.push({
        level: 'warning',
        code: 'NEAR_TURRET_MASS_LIMIT',
        slotIndex: i,
        message: `${label}：炮塔质量 ${tSpec.mass.toFixed(2)}t 接近本位上限 ${slotMaxMass.toFixed(2)}t`,
      });
    }

    if (!seatMatch || overflow) mountable = false;
    issues.push(...slotIssues);

    const queryFn = (angularSpeed: number): number =>
      turretTurnAcceleration(angularSpeed, allocatedPower, tSpec);
    slotQueryFns.push(queryFn);

    const slotHasError = slotIssues.some((issue) => issue.level === 'error');
    slots.push({
      slotIndex: i,
      slotLabel: label,
      mounted: true,
      overflow,
      maxTurretMass: slotMaxMass,
      turret: turretMetrics,
      allocatedPower,
      mountOk: seatMatch && !overflow,
      compatible: !slotHasError && !overflow,
      turretTurnAccelerationAt: queryFn,
    });
  }

  // 2. 整车质量汇总与底盘机动（压重包含所有非空炮塔，与预览画面一致）
  const hullBaseAndArmor = nonNeg(chassisInput.baseWeight) + wArmor;
  const totalWeight = hullBaseAndArmor + totalTurretMass;
  const hull = buildHullMetrics(chassisInput, mobilityOpts, totalWeight, wArmor, power);

  const powerToWeight = totalWeight > 0 ? power / totalWeight : 0;
  if (powerToWeight < 0.015) {
    issues.push({
      level: 'warning',
      code: 'LOW_POWER_TO_WEIGHT',
      message: `整车功重比 ${powerToWeight.toFixed(4)} PU/t 偏低（含全部炮塔压重），底盘机动严重受限`,
    });
  }

  const compatible = !issues.some((issue) => issue.level === 'error');
  const combined: MultiCombinedLinkMetrics = {
    totalCombatWeight: totalWeight,
    totalTurretMass,
    powerToWeight,
    slotCount,
    mountedCount,
    maxTurretMassPerSlot: defaultMaxPerSlot,
  };

  // 3. 全部炮塔共用的转动平台：把已挂载炮塔的惯量与方向机驱动功率合并为一个平台方向机
  const platformEval = evaluateTurretPlatform(platformDrives);
  const platform: PlatformLinkMetrics = {
    inertia: platformEval.inertia,
    drivePower: platformEval.drivePower,
    maxTurnAcceleration: platformEval.maxTurnAcceleration,
    maxSpeed: platformEval.maxSpeed,
    maxSpeedDeg: platformEval.maxSpeedDeg,
  };

  return {
    slotCount,
    mountable,
    compatible,
    issues,
    hull,
    slots,
    combined,
    platform,
    hullAccelerationAt(speed: number): number {
      return linearAcceleration(speed, coreSpec, totalWeight, mobilityOpts);
    },
    hullTurnAccelerationAt(angularSpeed: number): number {
      return turnAcceleration(angularSpeed, coreSpec, totalWeight, mobilityOpts);
    },
    turretTurnAccelerationAt(slotIndex: number, angularSpeed: number): number {
      const fn = slotQueryFns[slotIndex];
      return fn ? fn(angularSpeed) : 0;
    },
    platformTurnAccelerationAt(angularSpeed: number): number {
      return turretPlatformTurnAcceleration(angularSpeed, platformEval.drivePower, platformEval.inertia);
    },
  };
}
