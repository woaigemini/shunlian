/**
 * 探测器特异性（DetectorSpecifics）与底盘 / 炮台转盘耦合测试
 *
 * 验证目标（与炮台—底盘连接同一套设计）：
 * 1. 特异性解析 resolveDetectorSpec：缺省字段按种类回退基准规格、非法值清洗、限幅、幂等、IFF 不可篡改；
 * 2. 预设目录 DETECTOR_PRESETS / 种类判定 / 默认规格与基准规格一致；
 * 3. 桥接 connectChassisDetector（对应 connectChassisTurrets）：
 *    - 未装探测器时与原始炮塔连接完全一致（零改动）；
 *    - 探测器质量压整车并重算底盘机动；惯量并入转盘、功耗按占比扣减平台与各炮塔有效功率；
 *    - 四类底盘转盘降幅与标定一致（红外轻 / 雷达重）；雷达比红外整车更慢、转盘更慢、炮塔更慢；
 *    - 座圈匹配校验 DETECTOR_MOUNT_MISMATCH、问题汇总（保留炮塔问题）、空转盘、功重比警告；
 * 4. 完整单位组装耦合：UnitBlueprint.detector → assembleUnit → summary.detectorMass / detector /
 *    platform / slots / connection 全链路生效；JSON 往返、旧蓝图兼容、本地会话往返与非法输入处理；
 * 5. 模块边界：detectorSpec.ts 不越界、桥接文件只引用允许的目录。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  DETECTOR_KINDS,
  DETECTOR_LIGHT_SPEED,
  DETECTOR_PRESETS,
  DETECTOR_UNIVERSAL_MOUNT,
  INFRARED_DETECTOR_SPEC,
  RADAR_DETECTOR_SPEC,
  defaultDetectorSpecOf,
  isDetectorKind,
  resolveDetectorSpec,
  type DetectorSpecifics,
  type ResolvedDetectorSpecifics,
} from '../src/turret';
import { evaluatePlatformWithDetector } from '../src/turret/detector';
import {
  turretMaxSpeed,
  turretMaxSpeedDeg,
  turretMaxTurnAcceleration,
  type PlatformTurretDrive,
} from '../src/turret/traverse';
import {
  connectChassisDetector,
  connectChassisTurrets,
  type ChassisAssemblyInput,
} from '../src/bridge';
import { corePower } from '../src/chassis/corePower';
import {
  hullTurnInertia,
  launchAcceleration,
  maxSpeed,
  maxTurnAcceleration,
  maxTurnSpeed,
  type ChassisProfileId,
} from '../src/chassis/mobility';
import {
  assembleUnit,
  createDefaultUnitBlueprint,
  createSlotAssembly,
  normalizeDetectorSpecifics,
  normalizeUnitBlueprint,
  parseLocalSession,
  parseUnitBlueprint,
  serializeLocalSession,
  slotToTurretSpecifics,
  type UnitBlueprint,
} from '../src/unit';

import { near } from './helpers/common';
const rootDir = process.cwd();
const IR = INFRARED_DETECTOR_SPEC;
const RADAR = RADAR_DETECTOR_SPEC;
const ALL_PROFILES: readonly ChassisProfileId[] = [
  'armored-car',
  'light-tank',
  'medium-tank',
  'heavy-tank',
];

/** 用默认蓝图构造与 assembleUnit 相同的底盘输入与炮塔特异性列表 */
function defaultRig(profile: ChassisProfileId): {
  bp: UnitBlueprint;
  input: ChassisAssemblyInput;
  turretSpecs: ReturnType<typeof slotToTurretSpecifics>[];
} {
  const bp = createDefaultUnitBlueprint(profile);
  return {
    bp,
    input: {
      coreSpec: bp.coreSpec,
      baseWeight: bp.baseWeight,
      armorThickness: bp.armorThickness,
      profile: bp.profile,
      mountType: bp.mountType,
    },
    turretSpecs: bp.slots.map((slot) => slotToTurretSpecifics(slot, 1)),
  };
}

/* ───────────────────────── 1. 探测器特异性 ───────────────────────── */

describe('1. 探测器特异性（DetectorSpecifics）', () => {
  it('缺省字段按种类回退基准规格，结果幂等', () => {
    const ir = resolveDetectorSpec({ id: 'ir-x', kind: 'infrared' });
    assert.deepEqual(ir, { ...IR, id: 'ir-x' });
    assert.equal(ir.name, '红外探测器');
    assert.equal(ir.mass, 0.08);
    assert.equal(ir.inertiaFactor, 1.0);
    assert.equal(ir.powerDraw, 0.01);
    assert.equal(ir.mountType, 'universal');
    assert.equal(ir.range, 80);
    assert.equal(ir.halfAngleDeg, 30);
    assert.equal(ir.sweepSpeed, DETECTOR_LIGHT_SPEED);
    assert.equal(ir.contactHold, 0.5);
    assert.equal(ir.hasIff, false);

    const radar = resolveDetectorSpec({ id: 'rd-x', kind: 'radar' });
    assert.deepEqual(radar, { ...RADAR, id: 'rd-x' });
    assert.equal(radar.name, '雷达探测器');
    assert.equal(radar.mass, 0.2);
    assert.equal(radar.inertiaFactor, 1.05);
    assert.equal(radar.powerDraw, 0.025);
    assert.equal(radar.mountType, 'universal');
    assert.equal(radar.range, 60);
    assert.equal(radar.pulseInterval, 1.0);
    assert.equal(radar.waveSpeed, DETECTOR_LIGHT_SPEED);
    assert.equal(radar.rangeStep, 4);
    assert.equal(radar.azimuthStepDeg, 5);
    assert.equal(radar.contactHold, 2.0);
    assert.equal(radar.hasIff, true);

    // 幂等：对已解析规格再次解析结果不变
    for (const resolved of [ir, radar]) {
      assert.deepEqual(resolveDetectorSpec(resolved as DetectorSpecifics), resolved);
    }
  });

  it('覆盖与非法值清洗：负值截断为 0、非有限值回退默认、角度与步长限幅、mountType 空串回退 universal', () => {
    const ir = resolveDetectorSpec({
      id: 'ir-custom',
      kind: 'infrared',
      name: '远程红外',
      mass: 0.12,
      inertiaFactor: 1.2,
      powerDraw: 0.015,
      mountType: 'heavy-ring',
      range: 95,
      halfAngleDeg: 45,
      contactHold: 0.8,
    });
    assert.equal(ir.name, '远程红外');
    assert.equal(ir.mass, 0.12);
    assert.equal(ir.inertiaFactor, 1.2);
    assert.equal(ir.powerDraw, 0.015);
    assert.equal(ir.mountType, 'heavy-ring');
    assert.equal(ir.range, 95);
    assert.equal(ir.halfAngleDeg, 45);
    assert.equal(ir.contactHold, 0.8);
    assert.equal(ir.sweepSpeed, DETECTOR_LIGHT_SPEED, '未给速度时仍默认光速');

    const dirtyIr = resolveDetectorSpec({
      id: 'dirty-ir',
      kind: 'infrared',
      name: '',
      mass: -5,
      inertiaFactor: Number.POSITIVE_INFINITY,
      powerDraw: Number.NaN,
      mountType: '',
      range: -10,
      halfAngleDeg: 500,
      sweepSpeed: -3,
      contactHold: -1,
    });
    assert.equal(dirtyIr.name, '红外探测器', '空名称回退基准名称');
    assert.equal(dirtyIr.mass, 0);
    assert.equal(dirtyIr.inertiaFactor, IR.inertiaFactor, '非有限惯量系数回退默认');
    assert.equal(dirtyIr.powerDraw, IR.powerDraw, 'NaN 功耗回退默认');
    assert.equal(dirtyIr.mountType, DETECTOR_UNIVERSAL_MOUNT);
    assert.equal(dirtyIr.range, 0);
    assert.equal(dirtyIr.halfAngleDeg, 180, '半角限幅到 180°');
    assert.equal(dirtyIr.sweepSpeed, 0);
    assert.equal(dirtyIr.contactHold, 0);

    const dirtyRadar = resolveDetectorSpec({
      id: 'dirty-radar',
      kind: 'radar',
      mass: -1,
      powerDraw: -0.5,
      pulseInterval: 0.0001,
      waveSpeed: -1,
      rangeStep: 0,
      azimuthStepDeg: 999,
      contactHold: -2,
    });
    assert.equal(dirtyRadar.mass, 0);
    assert.equal(dirtyRadar.powerDraw, 0);
    assert.equal(dirtyRadar.pulseInterval, 0.01, '脉冲间隔下限 0.01s');
    assert.equal(dirtyRadar.waveSpeed, 0);
    assert.equal(dirtyRadar.rangeStep, 0.01, '量化步长下限 0.01 格');
    assert.equal(dirtyRadar.azimuthStepDeg, 180, '方位步长限幅到 180°');
    assert.equal(dirtyRadar.contactHold, 0);
  });

  it('敌我识别由种类固有决定，不可通过输入篡改', () => {
    const ir = resolveDetectorSpec({ id: 'ir', kind: 'infrared', hasIff: true } as unknown as DetectorSpecifics);
    const radar = resolveDetectorSpec({ id: 'rd', kind: 'radar', hasIff: false } as unknown as DetectorSpecifics);
    assert.equal(ir.hasIff, false);
    assert.equal(radar.hasIff, true);
  });

  it('预设目录 DETECTOR_PRESETS 与种类判定：红外 / 雷达两套预设解析后与基准规格一致', () => {
    assert.deepEqual(Object.keys(DETECTOR_PRESETS).sort(), ['infrared-standard', 'radar-standard']);
    const ir = resolveDetectorSpec(DETECTOR_PRESETS['infrared-standard']!);
    assert.deepEqual(ir, { ...IR, id: 'infrared-standard', name: '标准红外探测器' });
    const radar = resolveDetectorSpec(DETECTOR_PRESETS['radar-standard']!);
    assert.deepEqual(radar, { ...RADAR, id: 'radar-standard', name: '标准雷达探测器' });
    // 预设本身也是合法特异性输入（缺省字段允许）
    assert.equal(DETECTOR_PRESETS['infrared-standard']?.kind, 'infrared');
    assert.equal(DETECTOR_PRESETS['radar-standard']?.kind, 'radar');

    assert.equal(isDetectorKind('infrared'), true);
    assert.equal(isDetectorKind('radar'), true);
    assert.equal(isDetectorKind('sonar'), false);
    assert.equal(isDetectorKind(null), false);
    assert.equal(isDetectorKind(1), false);
    assert.equal(defaultDetectorSpecOf('infrared'), IR);
    assert.equal(defaultDetectorSpecOf('radar'), RADAR);
    assert.deepEqual([...DETECTOR_KINDS], ['infrared', 'radar']);
  });
});

/* ───────────────────────── 2. 桥接耦合 connectChassisDetector ───────────────────────── */

describe('2. 桥接耦合 connectChassisDetector（对应 connectChassisTurrets）', () => {
  it('未装探测器：detector = null、detectorMass = 0，其余指标 / 方法 / 引用与 connectChassisTurrets 完全一致', () => {
    for (const profile of ALL_PROFILES) {
      const { input, turretSpecs } = defaultRig(profile);
      const base = connectChassisTurrets(input, turretSpecs, { turretPowerShare: 1 });
      const conn = connectChassisDetector(input, turretSpecs, null, { turretPowerShare: 1 });

      assert.equal(conn.detector, null);
      assert.equal(conn.base.detector, undefined, 'base 是原始 MultiTurretConnection');
      assert.equal(conn.combined.detectorMass, 0);
      assert.equal(conn.slots, conn.base.slots);
      assert.equal(conn.hull, conn.base.hull);
      assert.equal(conn.platform, conn.base.platform);
      assert.equal(conn.issues, conn.base.issues);
      assert.deepEqual(conn.hull, base.hull);
      assert.deepEqual(conn.platform, base.platform);
      assert.deepEqual(conn.issues, base.issues);
      const { detectorMass, detectorPowerDraw, ...combinedWithoutDetector } = conn.combined;
      assert.equal(detectorMass, 0);
      assert.equal(detectorPowerDraw, 0);
      assert.deepEqual(combinedWithoutDetector, base.combined);
      assert.equal(conn.compatible, base.compatible);
      assert.equal(conn.mountable, base.mountable);
      assert.equal(conn.hullAccelerationAt(3), base.hullAccelerationAt(3));
      assert.equal(conn.hullTurnAccelerationAt(0.4), base.hullTurnAccelerationAt(0.4));
      assert.equal(conn.platformTurnAccelerationAt(0.5), base.platformTurnAccelerationAt(0.5));
      assert.equal(conn.turretTurnAccelerationAt(0, 0.5), base.turretTurnAccelerationAt(0, 0.5));
    }
  });

  it('中坦默认蓝图装红外：质量压整车、惯量 / 功耗并入转盘、各炮塔有效功率同步缩减（与既有公式逐项复算）', () => {
    const { input, turretSpecs } = defaultRig('medium-tank');
    const base = connectChassisTurrets(input, turretSpecs, { turretPowerShare: 1 });
    const conn = connectChassisDetector(input, turretSpecs, { id: 'ir-1', kind: 'infrared' }, { turretPowerShare: 1 });
    const det = conn.detector;
    assert.ok(det);
    assert.equal(det.spec.kind, 'infrared');
    assert.equal(det.spec.mass, 0.08);
    near(det.inertia, 0.8 * 1.0 * 0.08, 1e-12);
    near(det.powerDraw, 0.01, 1e-12);
    const inputPower = base.slots.reduce((sum, s) => sum + s.allocatedPower, 0);
    near(det.inputPower, inputPower, 1e-12);
    near(det.remainingInputPower, inputPower - 0.01, 1e-12);
    assert.equal(det.mountOk, true);
    assert.equal(det.compatible, true);
    assert.ok(det.platformMaxSpeedDelta < 0 && det.platformMaxSpeedDelta > -0.03, `红外转盘降幅 ${det.platformMaxSpeedDelta}`);

    // 平台方向机：与 detector.ts 的 evaluatePlatformWithDetector 完全一致
    const drives: PlatformTurretDrive[] = base.slots
      .filter((s) => s.turret !== null)
      .map((s) => ({ power: s.allocatedPower, spec: s.turret!.spec }));
    const expectedEval = evaluatePlatformWithDetector(drives, resolveDetectorSpec({ id: 'ir-1', kind: 'infrared' }));
    near(conn.platform.inertia, base.platform.inertia + 0.064, 1e-9);
    near(conn.platform.inertia, expectedEval.withDetector.inertia, 1e-12);
    near(conn.platform.drivePower, expectedEval.withDetector.drivePower, 1e-12);
    near(conn.platform.drivePower, base.platform.drivePower * ((inputPower - 0.01) / inputPower), 1e-9);
    near(conn.platform.maxSpeedDeg, expectedEval.withDetector.maxSpeedDeg, 1e-12);
    assert.ok(conn.platform.maxSpeedDeg < base.platform.maxSpeedDeg);
    near(det.platformMaxSpeedDelta, conn.platform.maxSpeed / base.platform.maxSpeed - 1, 1e-12);
    near(det.platformMaxSpeedDeltaDeg, conn.platform.maxSpeedDeg - base.platform.maxSpeedDeg, 1e-12);
    near(conn.platformTurnAccelerationAt(0), conn.platform.maxTurnAcceleration, 1e-9);
    assert.ok(conn.platformTurnAccelerationAt(0.5) < base.platformTurnAccelerationAt(0.5));

    // 各炮塔有效功率按剩余输入功率占比等比例缩减（与平台同一口径）
    const scale = (inputPower - 0.01) / inputPower;
    for (let i = 0; i < base.slots.length; i += 1) {
      const baseSlot = base.slots[i]!;
      const slot = conn.slots[i]!;
      assert.ok(baseSlot.turret && slot.turret);
      const effectivePower = baseSlot.allocatedPower * scale;
      near(slot.allocatedPower, effectivePower, 1e-12);
      near(slot.turret.allocatedPower, effectivePower, 1e-12);
      near(slot.turret.maxSpeed, turretMaxSpeed(effectivePower, baseSlot.turret.spec), 1e-12);
      near(slot.turret.maxSpeedDeg, turretMaxSpeedDeg(effectivePower, baseSlot.turret.spec), 1e-12);
      near(slot.turret.maxTurnAcceleration, turretMaxTurnAcceleration(effectivePower, baseSlot.turret.spec), 1e-12);
      near(conn.turretTurnAccelerationAt(i, 0), slot.turret.maxTurnAcceleration, 1e-12);
      assert.ok(slot.turret.maxSpeed < baseSlot.turret.maxSpeed, '炮塔有效功率下降后转速应下降');
      assert.ok(slot.turret.maxSpeedDeg < baseSlot.turret.maxSpeedDeg);
    }

    // 整车压重：探测器质量与炮塔同口径压到底盘上，重算底盘机动
    const totalWeight = base.hull.totalWeight + 0.08;
    near(conn.hull.totalWeight, totalWeight, 1e-12);
    assert.equal(conn.hull.hullWeight, base.hull.hullWeight);
    assert.equal(conn.hull.armorWeight, base.hull.armorWeight);
    near(conn.hull.maxSpeed, maxSpeed(input.coreSpec, totalWeight, { profile: 'medium-tank' }), 1e-12);
    near(conn.hull.launchAcceleration, launchAcceleration(input.coreSpec, totalWeight, { profile: 'medium-tank' }), 1e-12);
    near(conn.hull.maxTurnAcceleration, maxTurnAcceleration(input.coreSpec, totalWeight, { profile: 'medium-tank' }), 1e-12);
    near(conn.hull.maxTurnSpeed, maxTurnSpeed(input.coreSpec, totalWeight, { profile: 'medium-tank' }), 1e-12);
    near(conn.hull.turnInertia, hullTurnInertia(totalWeight, { profile: 'medium-tank' }), 1e-12);
    assert.ok(conn.hull.maxSpeed < base.hull.maxSpeed);
    assert.ok(conn.hull.launchAcceleration < base.hull.launchAcceleration);
    assert.ok(conn.hull.maxTurnSpeed < base.hull.maxTurnSpeed);
    near(conn.hullAccelerationAt(0), conn.hull.launchAcceleration, 1e-12);
    near(conn.hullTurnAccelerationAt(0), conn.hull.maxTurnAcceleration, 1e-12);
    assert.ok(conn.hullAccelerationAt(2) < base.hullAccelerationAt(2));

    // 汇总
    near(conn.combined.detectorMass, 0.08, 1e-12);
    near(conn.combined.totalCombatWeight, base.combined.totalCombatWeight + 0.08, 1e-12);
    assert.equal(conn.combined.totalTurretMass, base.combined.totalTurretMass);
    near(conn.combined.powerToWeight, corePower(input.coreSpec) / totalWeight, 1e-12);
    assert.ok(conn.combined.powerToWeight < base.combined.powerToWeight);
    assert.equal(conn.combined.slotCount, base.combined.slotCount);
    assert.equal(conn.combined.mountedCount, base.combined.mountedCount);
    assert.equal(conn.compatible, true);
    assert.equal(conn.mountable, true);
  });

  it('雷达比红外更重更耗电：同底盘下雷达使整车更慢、转盘更慢、炮塔有效功率更低', () => {
    const { input, turretSpecs } = defaultRig('medium-tank');
    const base = connectChassisTurrets(input, turretSpecs, { turretPowerShare: 1 });
    const ir = connectChassisDetector(input, turretSpecs, DETECTOR_PRESETS['infrared-standard']!, { turretPowerShare: 1 });
    const radar = connectChassisDetector(input, turretSpecs, DETECTOR_PRESETS['radar-standard']!, { turretPowerShare: 1 });
    assert.ok(ir.detector && radar.detector);

    assert.ok(radar.detector.inertia > ir.detector.inertia);
    assert.ok(radar.detector.powerDraw > ir.detector.powerDraw);
    assert.ok(radar.detector.remainingInputPower < ir.detector.remainingInputPower);
    assert.ok(radar.combined.totalCombatWeight > ir.combined.totalCombatWeight);
    assert.ok(radar.hull.maxSpeed < ir.hull.maxSpeed);
    assert.ok(radar.hull.launchAcceleration < ir.hull.launchAcceleration);
    assert.ok(radar.platform.maxSpeedDeg < ir.platform.maxSpeedDeg);
    assert.ok(radar.slots[0]!.turret!.maxSpeed < ir.slots[0]!.turret!.maxSpeed);
    assert.ok(Math.abs(radar.detector.platformMaxSpeedDelta) > Math.abs(ir.detector.platformMaxSpeedDelta));
    assert.ok(base.hull.maxSpeed > ir.hull.maxSpeed, '不装探测器整车最快');
  });

  it('四类底盘默认蓝图：桥接耦合后的转盘最大转速降幅与标定一致（红外 −7.9%~−1.5%，雷达 −19.1%~−3.7%）', () => {
    const expected: Record<
      ChassisProfileId,
      { irRange: [number, number]; radarRange: [number, number] }
    > = {
      // 核心动力曲线再设计后的基准：装甲车/轻坦峰功率压低（0.370→0.300 / 0.543→0.480），中/重抬高（0.733→0.750 / 0.928→0.980）
      'armored-car': { irRange: [-0.1, -0.08], radarRange: [-0.23, -0.2] },
      'light-tank': { irRange: [-0.06, -0.045], radarRange: [-0.15, -0.12] },
      'medium-tank': { irRange: [-0.03, -0.015], radarRange: [-0.07, -0.04] },
      'heavy-tank': { irRange: [-0.02, -0.01], radarRange: [-0.05, -0.03] },
    };
    for (const profile of ALL_PROFILES) {
      const { input, turretSpecs } = defaultRig(profile);
      const base = connectChassisTurrets(input, turretSpecs, { turretPowerShare: 1 });
      const ir = connectChassisDetector(input, turretSpecs, { id: 'ir', kind: 'infrared' }, { turretPowerShare: 1 });
      const radar = connectChassisDetector(input, turretSpecs, { id: 'rd', kind: 'radar' }, { turretPowerShare: 1 });
      assert.ok(ir.detector && radar.detector);
      const exp = expected[profile];
      near(ir.platform.maxSpeedDeg, base.platform.maxSpeedDeg * (1 + ir.detector.platformMaxSpeedDelta), 1e-9);
      assert.ok(
        ir.detector.platformMaxSpeedDelta >= exp.irRange[0] && ir.detector.platformMaxSpeedDelta <= exp.irRange[1],
        `${profile} 红外降幅 ${ir.detector.platformMaxSpeedDelta}`,
      );
      assert.ok(
        radar.detector.platformMaxSpeedDelta >= exp.radarRange[0] && radar.detector.platformMaxSpeedDelta <= exp.radarRange[1],
        `${profile} 雷达降幅 ${radar.detector.platformMaxSpeedDelta}`,
      );
      assert.ok(radar.detector.platformMaxSpeedDelta < ir.detector.platformMaxSpeedDelta);
      // 整车也因探测器压重而变慢，但幅度远小于转盘降幅（0.08–0.2t 相对数吨~十几吨车重）
      assert.ok(ir.hull.maxSpeed < base.hull.maxSpeed);
      assert.ok(radar.hull.maxSpeed < ir.hull.maxSpeed);
    }
  });

  it('座圈匹配校验：不匹配报 DETECTOR_MOUNT_MISMATCH（error），但质量 / 惯量 / 功耗仍照算预览；通用座圈互相兼容', () => {
    const { input, turretSpecs } = defaultRig('medium-tank');

    const mismatchInput: ChassisAssemblyInput = { ...input, mountType: 'light-ring' };
    const base = connectChassisTurrets(mismatchInput, turretSpecs, { turretPowerShare: 1 });
    const mismatch = connectChassisDetector(
      mismatchInput,
      turretSpecs,
      { id: 'rd-heavy', kind: 'radar', mountType: 'heavy-ring' },
      { turretPowerShare: 1 },
    );
    assert.ok(mismatch.detector);
    assert.equal(mismatch.detector.mountOk, false);
    assert.equal(mismatch.detector.compatible, false);
    assert.equal(mismatch.compatible, false);
    assert.equal(mismatch.mountable, false);
    const issue = mismatch.issues.find((i) => i.code === 'DETECTOR_MOUNT_MISMATCH');
    assert.ok(issue, '应报告探测器座圈不匹配');
    assert.equal(issue.level, 'error');
    assert.ok(issue.message.includes('heavy-ring') && issue.message.includes('light-ring'));
    // 违规不偷偷删除：质量 / 惯量 / 功耗仍计入预览指标
    near(mismatch.combined.detectorMass, 0.2, 1e-12);
    near(mismatch.hull.totalWeight, base.hull.totalWeight + 0.2, 1e-12);
    near(mismatch.platform.inertia, base.platform.inertia + 0.168, 1e-9);
    assert.ok(mismatch.platform.maxSpeedDeg < base.platform.maxSpeedDeg);
    assert.ok(mismatch.slots[0]!.turret!.maxSpeed < base.slots[0]!.turret!.maxSpeed);

    // 通用座圈规则：任一方为 universal 即兼容；同类型专用座圈也兼容
    const compatibleCases: Array<{ chassis: string; detector: string }> = [
      { chassis: 'universal', detector: 'heavy-ring' },
      { chassis: 'heavy-ring', detector: 'universal' },
      { chassis: 'heavy-ring', detector: 'heavy-ring' },
    ];
    for (const c of compatibleCases) {
      const conn = connectChassisDetector(
        { ...input, mountType: c.chassis },
        turretSpecs,
        { id: 'rd', kind: 'radar', mountType: c.detector },
        { turretPowerShare: 1 },
      );
      assert.equal(conn.detector?.mountOk, true, `${c.chassis} ↔ ${c.detector} 应兼容`);
      assert.equal(conn.compatible, true);
      assert.equal(conn.issues.some((i) => i.code === 'DETECTOR_MOUNT_MISMATCH'), false);
    }
  });

  it('问题汇总：保留炮塔原有问题，追加探测器问题；空转盘只加质量与惯量、无驱动功率', () => {
    // 装甲车硬塞重炮（炮塔超重）+ 红外探测器：炮塔问题保留，探测器合规
    const { input } = defaultRig('armored-car');
    const heavySpecs = [slotToTurretSpecifics(createSlotAssembly('heavy-cannon'), 1)];
    const base = connectChassisTurrets(input, heavySpecs, { turretPowerShare: 1 });
    assert.ok(base.issues.some((i) => i.code === 'TURRET_MASS_EXCEEDED'));
    const conn = connectChassisDetector(input, heavySpecs, { id: 'ir', kind: 'infrared' }, { turretPowerShare: 1 });
    assert.ok(conn.issues.some((i) => i.code === 'TURRET_MASS_EXCEEDED'), '炮塔原有问题必须保留');
    assert.equal(conn.issues.some((i) => i.code === 'DETECTOR_MOUNT_MISMATCH'), false);
    assert.equal(conn.detector?.compatible, true);
    assert.equal(conn.compatible, false, '炮塔超重仍使整车不合规');
    assert.ok(conn.slots[0]!.allocatedPower < base.slots[0]!.allocatedPower, '有效功率仍按探测器功耗占比缩减');
    assert.equal(conn.slots[0]!.turret!.allocatedPower, conn.slots[0]!.allocatedPower);

    // 炮塔座圈不匹配（机枪塔 heavy-ring 装到 light-ring 底盘）+ 红外探测器：
    // 炮塔问题保留；通用探测器座圈与任意底盘座圈兼容；该机枪塔未失速，有效功率下降直接体现为转速下降
    const ringInput: ChassisAssemblyInput = { ...input, mountType: 'light-ring' };
    const ringSpecs = [slotToTurretSpecifics(createSlotAssembly('machine-gun', { mountType: 'heavy-ring' }), 1)];
    const ringBase = connectChassisTurrets(ringInput, ringSpecs, { turretPowerShare: 1 });
    assert.ok(ringBase.issues.some((i) => i.code === 'MOUNT_TYPE_MISMATCH'));
    const ringConn = connectChassisDetector(ringInput, ringSpecs, { id: 'ir', kind: 'infrared' }, { turretPowerShare: 1 });
    assert.ok(ringConn.issues.some((i) => i.code === 'MOUNT_TYPE_MISMATCH'), '炮塔座圈问题必须保留');
    assert.equal(ringConn.issues.some((i) => i.code === 'DETECTOR_MOUNT_MISMATCH'), false);
    assert.equal(ringConn.detector?.compatible, true);
    assert.equal(ringConn.compatible, false);
    assert.equal(ringConn.mountable, false);
    assert.ok(ringConn.slots[0]!.turret!.maxSpeed < ringBase.slots[0]!.turret!.maxSpeed);
    assert.ok(ringConn.slots[0]!.turret!.maxSpeedDeg < ringBase.slots[0]!.turret!.maxSpeedDeg);

    // 空转盘（没有炮塔）：探测器只加惯量与整车压重，不产生方向机驱动功率
    const emptyInput: ChassisAssemblyInput = { ...input, baseWeight: 10 };
    const emptyBase = connectChassisTurrets(emptyInput, [null], { turretPowerShare: 1 });
    assert.equal(emptyBase.platform.drivePower, 0);
    const emptyConn = connectChassisDetector(emptyInput, [null], { id: 'rd', kind: 'radar' }, { turretPowerShare: 1 });
    assert.equal(emptyConn.platform.drivePower, 0);
    near(emptyConn.platform.inertia, 0.168, 1e-12);
    assert.equal(emptyConn.platform.maxSpeed, 0);
    near(emptyConn.hull.totalWeight, emptyBase.hull.totalWeight + 0.2, 1e-12);
    assert.ok(emptyConn.hull.maxSpeed < emptyBase.hull.maxSpeed);
    assert.equal(emptyConn.compatible, true);
    assert.equal(emptyConn.issues.length, 0);
  });

  it('功重比警告：探测器压重使功重比跌破 0.015 PU/t 时补发 LOW_POWER_TO_WEIGHT（不重复告警、仅警告不判不合规）', () => {
    const input: ChassisAssemblyInput = {
      profile: 'medium-tank',
      coreSpec: createDefaultUnitBlueprint('medium-tank').coreSpec,
      // 核心动力曲线再设计后中坦峰功率 0.733182 → 0.750：把基准裸重抬到 49.9t，使 0.750/49.9 ≈ 0.01503 刚好高于阈值
      baseWeight: 49.9,
      armorThickness: 0,
      mountType: 'universal',
    };
    const base = connectChassisTurrets(input, [null, null], { turretPowerShare: 1 });
    const power = corePower(input.coreSpec);
    assert.ok(base.combined.powerToWeight > 0.015 && base.combined.powerToWeight < 0.016, `基准功重比 ${base.combined.powerToWeight}`);
    assert.equal(base.issues.some((i) => i.code === 'LOW_POWER_TO_WEIGHT'), false);

    // 红外 0.08t：49.98t → 仍 > 0.015，不告警
    const ir = connectChassisDetector(input, [null, null], { id: 'ir', kind: 'infrared' }, { turretPowerShare: 1 });
    assert.equal(ir.issues.some((i) => i.code === 'LOW_POWER_TO_WEIGHT'), false);

    // 雷达 0.2t：50.1t → 0.750 / 50.1 ≈ 0.01497 < 0.015，补发警告
    const radar = connectChassisDetector(input, [null, null], { id: 'rd', kind: 'radar' }, { turretPowerShare: 1 });
    const warn = radar.issues.find((i) => i.code === 'LOW_POWER_TO_WEIGHT');
    assert.ok(warn);
    assert.equal(warn.level, 'warning');
    near(radar.combined.powerToWeight, power / 50.1, 1e-12);
    assert.ok(radar.combined.powerToWeight < 0.015);
    assert.equal(radar.compatible, true, '仅警告不应判为不合规');
  });
});

/* ───────────────────────── 3. 完整单位组装耦合 ───────────────────────── */

describe('3. 完整单位组装耦合（UnitBlueprint.detector → assembleUnit）', () => {
  it('默认蓝图不装探测器：blueprint.detector = null、unit.detector = null、summary.detectorMass = 0，既有结果不变', () => {
    for (const profile of ALL_PROFILES) {
      const bp = createDefaultUnitBlueprint(profile);
      assert.equal(bp.detector, null);
      const unit = assembleUnit(bp);
      assert.equal(unit.detector, null);
      assert.equal(unit.summary.detectorMass, 0);
      assert.equal(unit.connection.detector, null);

      // 与直接调用炮塔桥接的结果逐项一致（未装探测器时零影响）
      const { input, turretSpecs } = defaultRig(profile);
      const base = connectChassisTurrets(input, turretSpecs, { turretPowerShare: 1 });
      near(unit.summary.totalCombatWeight, base.combined.totalCombatWeight, 1e-12);
      near(unit.summary.maxSpeed, base.hull.maxSpeed, 1e-12);
      near(unit.summary.launchAcceleration, base.hull.launchAcceleration, 1e-12);
      near(unit.summary.maxTurnSpeed, base.hull.maxTurnSpeed, 1e-12);
      near(unit.summary.powerToWeight, base.combined.powerToWeight, 1e-12);
      near(unit.platform.inertia, base.platform.inertia, 1e-12);
      near(unit.platform.drivePower, base.platform.drivePower, 1e-12);
      near(unit.platform.maxTurnSpeedDeg, base.platform.maxSpeedDeg, 1e-12);
      near(unit.slots[0]!.maxTurnSpeed, base.slots[0]!.turret!.maxSpeed, 1e-12);
    }
  });

  it('中坦蓝图装红外：summary / platform / slots / detector / connection 全链路反映探测器耦合', () => {
    const bp = createDefaultUnitBlueprint('medium-tank');
    const baseUnit = assembleUnit(bp);
    const bpIr: UnitBlueprint = { ...bp, detector: { id: 'ir-1', kind: 'infrared' } };
    const unit = assembleUnit(bpIr);

    // 蓝图规范化：探测器特异性被补齐为完整规格并保留在蓝图里
    assert.ok(unit.blueprint.detector);
    assert.equal(unit.blueprint.detector?.id, 'ir-1');
    assert.equal(unit.blueprint.detector?.kind, 'infrared');
    assert.equal(unit.blueprint.detector?.mass, 0.08);
    assert.equal(unit.blueprint.detector?.mountType, 'universal');
    assert.equal(unit.blueprint.detector?.range, 80);
    assert.equal(unit.blueprint.detector?.halfAngleDeg, 30);
    assert.equal(unit.blueprint.detector?.contactHold, 0.5);

    // 探测器耦合指标
    const det = unit.detector;
    assert.ok(det);
    assert.equal(det.spec.id, 'ir-1');
    assert.equal(det.spec.kind, 'infrared');
    near(det.inertia, 0.064, 1e-12);
    near(det.powerDraw, 0.01, 1e-12);
    assert.equal(det.mountOk, true);
    assert.equal(det.compatible, true);
    near(det.inputPower, corePower(bp.coreSpec) * 2, 1e-12, '中坦双炮位各分得 100% 核心功率');
    near(det.remainingInputPower, det.inputPower - 0.01, 1e-12);
    assert.ok(det.platformMaxSpeedDelta < 0 && det.platformMaxSpeedDelta > -0.03);

    // 汇总：探测器质量计入总重、底盘机动按含探测器总重重算
    near(unit.summary.detectorMass, 0.08, 1e-12);
    near(unit.summary.totalCombatWeight, baseUnit.summary.totalCombatWeight + 0.08, 1e-12);
    assert.equal(unit.summary.totalTurretMass, baseUnit.summary.totalTurretMass);
    near(unit.summary.maxSpeed, maxSpeed(bp.coreSpec, unit.summary.totalCombatWeight, { profile: 'medium-tank' }), 1e-12);
    near(unit.summary.launchAcceleration, launchAcceleration(bp.coreSpec, unit.summary.totalCombatWeight, { profile: 'medium-tank' }), 1e-12);
    near(unit.summary.maxTurnSpeed, maxTurnSpeed(bp.coreSpec, unit.summary.totalCombatWeight, { profile: 'medium-tank' }), 1e-12);
    near(unit.summary.powerToWeight, corePower(bp.coreSpec) / unit.summary.totalCombatWeight, 1e-12);
    assert.ok(unit.summary.maxSpeed < baseUnit.summary.maxSpeed);
    assert.ok(unit.summary.launchAcceleration < baseUnit.summary.launchAcceleration);
    assert.ok(unit.summary.maxTurnSpeed < baseUnit.summary.maxTurnSpeed);

    // 转盘平台：惯量叠加、功耗按占比扣减、转速下降、动态加速度同步
    near(unit.platform.inertia, baseUnit.platform.inertia + 0.064, 1e-9);
    near(
      unit.platform.drivePower,
      baseUnit.platform.drivePower * ((det.inputPower - 0.01) / det.inputPower),
      1e-9,
    );
    assert.ok(unit.platform.maxTurnSpeedDeg < baseUnit.platform.maxTurnSpeedDeg);
    near(unit.platform.turnAccelerationAt(0), unit.platform.maxTurnAcceleration, 1e-9);
    assert.ok(unit.platform.turnAccelerationAt(0.5) < baseUnit.platform.turnAccelerationAt(0.5));
    near(
      det.platformMaxSpeedDelta,
      unit.platform.maxTurnSpeed / baseUnit.platform.maxTurnSpeed - 1,
      1e-12,
    );

    // 炮位：有效功率缩减后的转速指标；炮塔质量不变
    for (let i = 0; i < unit.slots.length; i += 1) {
      assert.ok(unit.slots[i]!.maxTurnSpeed < baseUnit.slots[i]!.maxTurnSpeed, `炮位 ${i} 转速应下降`);
      assert.ok(unit.slots[i]!.maxTurnSpeedDeg < baseUnit.slots[i]!.maxTurnSpeedDeg);
      assert.ok(unit.slots[i]!.maxTurnAcceleration < baseUnit.slots[i]!.maxTurnAcceleration);
      assert.equal(unit.slots[i]!.turretMass, baseUnit.slots[i]!.turretMass);
      assert.ok(unit.turretTurnAccelerationAt(i, 0) < baseUnit.turretTurnAccelerationAt(i, 0));
    }

    // 合规与连接
    assert.equal(unit.compatible, true);
    assert.equal(unit.mountable, true);
    assert.equal(unit.issues.some((i) => i.level === 'error'), false);
    const baseConn = unit.connection.base;
    near(baseConn.hull.totalWeight, baseUnit.summary.totalCombatWeight, 1e-12, 'connection.base 保留未装探测器的基准');
    near(baseConn.platform.maxSpeedDeg, baseUnit.platform.maxTurnSpeedDeg, 1e-12);
    assert.equal('detectorMass' in baseConn.combined, false, 'base 是未装探测器的原始炮塔连接');
  });

  it('雷达 / 自定义探测器参数生效：更重更耗电、可指定 mountType 与自定义质量功耗', () => {
    const bp = createDefaultUnitBlueprint('medium-tank');
    const baseUnit = assembleUnit(bp);
    const irUnit = assembleUnit({ ...bp, detector: DETECTOR_PRESETS['infrared-standard']! });
    const radarUnit = assembleUnit({ ...bp, detector: DETECTOR_PRESETS['radar-standard']! });

    assert.ok(irUnit.detector && radarUnit.detector);
    assert.equal(radarUnit.detector.spec.kind, 'radar');
    near(radarUnit.summary.detectorMass, 0.2, 1e-12);
    near(radarUnit.platform.inertia, baseUnit.platform.inertia + 0.168, 1e-9);
    assert.ok(radarUnit.summary.totalCombatWeight > irUnit.summary.totalCombatWeight);
    assert.ok(radarUnit.summary.maxSpeed < irUnit.summary.maxSpeed);
    assert.ok(radarUnit.platform.maxTurnSpeedDeg < irUnit.platform.maxTurnSpeedDeg);
    assert.ok(radarUnit.slots[0]!.maxTurnSpeed < irUnit.slots[0]!.maxTurnSpeed);

    // 自定义专用座圈 + 更重的探测器：与同类型底盘座圈匹配、质量与惯量按自定义值生效
    const customBp: UnitBlueprint = {
      ...bp,
      mountType: 'heavy-ring',
      detector: { id: 'rd-heavy', kind: 'radar', name: '重型雷达', mass: 0.5, inertiaFactor: 1.2, powerDraw: 0.05, mountType: 'heavy-ring' },
    };
    const custom = assembleUnit(customBp);
    assert.ok(custom.detector);
    assert.equal(custom.compatible, true);
    assert.equal(custom.detector.spec.name, '重型雷达');
    assert.equal(custom.detector.mountOk, true);
    near(custom.detector.inertia, 0.8 * 1.2 * 0.5, 1e-12);
    near(custom.summary.detectorMass, 0.5, 1e-12);
    near(custom.summary.totalCombatWeight, baseUnit.summary.totalCombatWeight + 0.5, 1e-12);
    assert.ok(custom.platform.maxTurnSpeedDeg < radarUnit.platform.maxTurnSpeedDeg);
    assert.ok(custom.summary.maxSpeed < radarUnit.summary.maxSpeed);
  });

  it('座圈不匹配：组装 compatible = false、mountable = false、issues 含 DETECTOR_MOUNT_MISMATCH，蓝图与预览指标保留', () => {
    const bp = createDefaultUnitBlueprint('medium-tank');
    const baseUnit = assembleUnit(bp);
    bp.mountType = 'light-ring';
    bp.detector = { id: 'rd-heavy', kind: 'radar', mountType: 'heavy-ring' };
    const unit = assembleUnit(bp);

    assert.equal(unit.compatible, false);
    assert.equal(unit.mountable, false);
    const issue = unit.issues.find((i) => i.code === 'DETECTOR_MOUNT_MISMATCH');
    assert.ok(issue);
    assert.equal(issue.level, 'error');
    assert.equal(unit.detector?.mountOk, false);
    assert.equal(unit.detector?.compatible, false);
    assert.equal(unit.blueprint.detector?.mountType, 'heavy-ring', '玩家选择必须原样保留在蓝图里');
    assert.equal(unit.blueprint.mountType, 'light-ring');
    near(unit.summary.detectorMass, 0.2, 1e-12);
    near(unit.summary.totalCombatWeight, baseUnit.summary.totalCombatWeight + 0.2, 1e-12);
    near(unit.platform.inertia, baseUnit.platform.inertia + 0.168, 1e-9);
  });

  it('JSON 往返、旧蓝图兼容与本地会话往返：探测器选择不丢失，组装结果一致', () => {
    const bp = createDefaultUnitBlueprint('light-tank', '侦察轻坦');
    bp.detector = {
      id: 'ir-long',
      kind: 'infrared',
      name: '远程红外',
      mass: 0.1,
      range: 90,
      halfAngleDeg: 40,
      contactHold: 0.6,
    };
    const unit = assembleUnit(bp);

    const roundTripped = parseUnitBlueprint(JSON.parse(JSON.stringify(bp)));
    assert.deepEqual(roundTripped.detector, unit.blueprint.detector);
    const unit2 = assembleUnit(roundTripped);
    assert.deepEqual(unit2.summary, unit.summary);
    assert.deepEqual(unit2.detector, unit.detector);
    assert.deepEqual(unit2.platform.maxTurnSpeed, unit.platform.maxTurnSpeed);
    assert.equal(unit2.slots[0]?.maxTurnSpeed, unit.slots[0]?.maxTurnSpeed);
    assert.equal(unit.detector?.spec.range, 90);
    assert.equal(unit.detector?.spec.halfAngleDeg, 40);

    // 旧蓝图（没有 detector 字段）兼容：解析为 null，组装结果与默认一致
    const legacyRaw = JSON.parse(JSON.stringify(bp)) as Record<string, unknown>;
    delete legacyRaw.detector;
    const legacy = parseUnitBlueprint(legacyRaw);
    assert.equal(legacy.detector, null);
    const legacyUnit = assembleUnit(legacy);
    assert.equal(legacyUnit.detector, null);
    assert.equal(legacyUnit.summary.detectorMass, 0);

    // 本地会话往返（serializeLocalSession / parseLocalSession）保留探测器
    const localBack = parseLocalSession(
      serializeLocalSession({ blueprint: bp, targetArmorThickness: 90, editingId: null }),
    );
    assert.ok(localBack);
    assert.deepEqual(localBack.blueprint.detector, unit.blueprint.detector);
    assert.deepEqual(assembleUnit(localBack.blueprint).summary, unit.summary);
  });

  it('非法探测器输入处理：严格解析抛明确中文错误；规范化宽松回退 null；缺省字段补全', () => {
    const bp = createDefaultUnitBlueprint('medium-tank');
    const raw = JSON.parse(JSON.stringify(bp)) as Record<string, unknown>;

    assert.throws(() => parseUnitBlueprint({ ...raw, detector: 'infrared' }), /detector 必须是/);
    assert.throws(() => parseUnitBlueprint({ ...raw, detector: [] }), /detector 必须是/);
    assert.throws(() => parseUnitBlueprint({ ...raw, detector: { kind: 'sonar' } }), /detector\.kind/);
    assert.throws(() => parseUnitBlueprint({ ...raw, detector: { id: 'x' } }), /detector\.kind/);

    // 规范化宽松处理：非法种类 / 非对象回退为 null（不装探测器），不崩溃
    assert.equal(normalizeDetectorSpecifics({ kind: 'sonar' }), null);
    assert.equal(normalizeDetectorSpecifics('infrared'), null);
    assert.equal(normalizeDetectorSpecifics(123), null);
    assert.equal(normalizeDetectorSpecifics(undefined), null);
    assert.equal(normalizeUnitBlueprint({ ...bp, detector: { kind: 'sonar' } as unknown as DetectorSpecifics }).detector, null);

    // 规范化补齐：只给 kind 的探测器也会得到完整默认规格
    const minimal = normalizeDetectorSpecifics({ kind: 'radar' });
    assert.ok(minimal);
    assert.equal(minimal.id, 'detector-radar');
    assert.equal(minimal.kind, 'radar');
    assert.equal(minimal.mass, 0.2);
    assert.equal(minimal.range, 60);
    assert.equal(minimal.mountType, 'universal');

    // 严格解析同样会补全缺省字段（detector 只给 kind 也可导入）
    const imported = parseUnitBlueprint({ ...raw, detector: { kind: 'infrared' } });
    assert.ok(imported.detector);
    assert.equal(imported.detector?.id, 'detector-infrared');
    assert.equal(imported.detector?.range, 80);
    assert.equal(imported.detector?.halfAngleDeg, 30);
  });
});

/* ───────────────────────── 4. 模块边界 ───────────────────────── */

describe('4. 探测器特异性与桥接的模块边界', () => {
  it('detectorSpec.ts 属于炮台模块：只引用 ./detector，不越界 chassis / bridge，无 DOM / 渲染 / 音频', () => {
    const code = fs.readFileSync(path.join(rootDir, 'src', 'turret', 'detectorSpec.ts'), 'utf8');
    const imports = [...code.matchAll(/from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!);
    assert.ok(imports.length > 0);
    for (const spec of imports) {
      assert.equal(spec, './detector', `detectorSpec.ts 只应引用 ./detector，实际 ${spec}`);
    }
    assert.equal(/\b(document|window)\./.test(code), false);
    assert.equal(/getContext\(|new\s+AudioContext|requestAnimationFrame/.test(code), false);

    const indexCode = fs.readFileSync(path.join(rootDir, 'src', 'turret', 'index.ts'), 'utf8');
    assert.ok(indexCode.includes("export * from './detectorSpec'"));
  });

  it('chassisDetectorBridge.ts 只通过桥接层引用底盘与炮台内部：不碰整合版 / 界面 / 渲染 / 音频', () => {
    const code = fs.readFileSync(path.join(rootDir, 'src', 'bridge', 'chassisDetectorBridge.ts'), 'utf8');
    const imports = [...code.matchAll(/from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!);
    assert.ok(imports.length > 0);
    for (const spec of imports) {
      assert.ok(
        spec.startsWith('../chassis/') ||
          spec.startsWith('../turret/') ||
          spec === './chassisTurretBridge' ||
          spec === './contracts',
        `chassisDetectorBridge.ts 不应依赖 ${spec}`,
      );
      assert.equal(spec.includes('game') || spec.includes('unit') || spec.includes('Art'), false);
    }
    assert.equal(/\b(document|window)\./.test(code), false);
    assert.equal(/getContext\(|new\s+AudioContext|requestAnimationFrame/.test(code), false);

    const indexCode = fs.readFileSync(path.join(rootDir, 'src', 'bridge', 'index.ts'), 'utf8');
    assert.ok(indexCode.includes("export * from './chassisDetectorBridge'"));
  });

  it('完整链路在无 DOM 的 Node 环境可运行：特异性 → 桥接 → 单位组装', () => {
    assert.equal(typeof (globalThis as { document?: unknown }).document, 'undefined');
    const resolved: ResolvedDetectorSpecifics = resolveDetectorSpec({
      id: 'ir-node',
      kind: 'infrared',
      mass: 0.09,
    });
    assert.equal(resolved.kind, 'infrared');
    const bp: UnitBlueprint = { ...createDefaultUnitBlueprint('heavy-tank'), detector: resolved };
    const unit = assembleUnit(bp);
    assert.ok(unit.detector);
    assert.equal(unit.detector?.spec.id, 'ir-node');
    assert.ok(unit.summary.totalCombatWeight > 0);
    assert.ok(Number.isFinite(unit.platform.maxTurnSpeedDeg));
  });
});
