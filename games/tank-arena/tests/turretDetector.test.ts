/**
 * 炮台转盘探测器（红外 / 雷达）自动化测试
 *
 * 验证目标：
 * 1. 规格标定与平衡：红外（±30° / 80 格 / 光速往复扫掠 / 精确位置+方位 / 无 IFF / 轻量）与
 *    雷达（360° 圆波 / 60 格 / 1.0s 脉冲 / 极坐标量化圆点 / 有 IFF / 更重更耗电）的数值与取舍关系；
 * 2. 转盘平台代价：探测器只装在炮台转盘上（不占炮塔位、每块转盘 1 具二选一），
 *    惯量按 J_det = kJt·I_fac·M_det 并入平台、功耗从转盘输入功率按占比扣除，
 *    四类默认底盘的转盘最大转速降幅与标定一致（红外轻、雷达重）；
 * 3. 红外光速往复扫掠：三角波跑来回、光束尖端速度严格等于光速、随转盘朝向一起转动，
 *    接触时间戳 = 光束扫到目标方位角的时刻（微步长下严格按扫掠到达才登记）；
 * 4. 红外探测语义：精确坐标 + 目标朝向/方位角、不区分敌我（友军同样显示为 unknown 且不泄露目标 id/阵营）、
 *    扇区与射程边界、连续实时刷新、离开后 0.5s 记忆过期；
 * 5. 红外遮挡与既有视线同口径：墙体/灌木/树林阻挡、草丛内目标被隐蔽、己方基地城墙不挡己方；
 * 6. 雷达光速圆波：波前以光速膨胀到 60 格、微步长下波前到达才落图、1.0s 脉冲节拍、2.0s 记忆过期；
 * 7. 雷达探测语义：360° 全向、60 格边界、极坐标量化圆点（距离 4 格 / 方位 5°）与误差半径、
 *    IFF 区分敌我、仅实体墙阻挡（草丛/灌木/树林不挡，与红外互补）；
 * 8. 模块边界：src/turret/detector.ts 纯逻辑，不依赖底盘/桥接/整合版/界面/渲染/音频。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  DETECTOR_KINDS,
  DETECTOR_LIGHT_SPEED,
  DETECTOR_SPECS,
  INFRARED_DETECTOR_SPEC,
  PLATFORM_DETECTOR_CAPACITY,
  RADAR_DETECTOR_SPEC,
  canInfraredSee,
  canRadarSee,
  createDetectorState,
  detectorTurnInertia,
  evaluatePlatformWithDetector,
  infraredHalfAngleRad,
  irBeamAngle,
  irSweepOffset,
  irSweepPeriod,
  irSweepRoundTripLength,
  isInInfraredSector,
  radarApproxPosition,
  radarErrorRadius,
  stepDetector as stepDetectorCore,
  validatePlatformDetectors,
  type DetectorContact,
  type DetectorPlatform,
  type DetectorTarget,
  type InfraredContact,
  type RadarContact,
} from '../src/turret';
import { turretPlatformTurnAcceleration, type PlatformTurretDrive } from '../src/turret/traverse';
import { assembleUnit, createDefaultUnitBlueprint } from '../src/unit/assembly';
import {
  createEmptyMap,
  type MapState,
  type MapWall,
  type WallOwnerSide,
} from '../src/mapModel';
import { T_GRASS, T_SHRUB, T_TREES } from '../src/mapTerrain';
import { WEAPON_CATALOG } from '../src/weapons/catalog';

import { near } from './helpers/common';
const rootDir = process.cwd();
const IR = INFRARED_DETECTOR_SPEC;
const RADAR = RADAR_DETECTOR_SPEC;
const DT = 1 / 60;

/** 本文件测试探测机制本身：默认按住探测器按键（按键系统与冷却见 detectorKey.test.ts） */
const stepDetector = (
  state: Parameters<typeof stepDetectorCore>[0],
  spec: Parameters<typeof stepDetectorCore>[1],
  platform: Parameters<typeof stepDetectorCore>[2],
  targets: Parameters<typeof stepDetectorCore>[3],
  map: Parameters<typeof stepDetectorCore>[4],
  dt: Parameters<typeof stepDetectorCore>[5],
) => stepDetectorCore(state, spec, platform, targets, map, dt, true);

function wrap(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r <= -Math.PI) r += Math.PI * 2;
  return r;
}

function makePlatform(overrides: Partial<DetectorPlatform> = {}): DetectorPlatform {
  return { x: 100, y: 100, angle: 0, ownerSide: 'player', ...overrides };
}

function makeTarget(
  overrides: Partial<DetectorTarget> & { id: string; x: number; y: number },
): DetectorTarget {
  return { side: 'enemy', heading: 0, alive: true, ...overrides };
}

function irContactOf(contacts: readonly DetectorContact[]): InfraredContact {
  const c = contacts.find((x): x is InfraredContact => x.kind === 'infrared');
  assert.ok(c, '应存在红外接触');
  return c;
}

function radarContactsOf(contacts: readonly DetectorContact[]): RadarContact[] {
  return contacts.filter((x): x is RadarContact => x.kind === 'radar');
}

/** 空地图（300×200，沙漠，无墙无地形） */
function openMap(): MapState {
  return createEmptyMap(300, 200, 'desert');
}

function addCapsuleWall(
  map: MapState,
  id: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  thickness: number,
  ownerSide?: WallOwnerSide,
): void {
  const wall: MapWall = {
    id,
    wallId: 1,
    shape: 'capsule',
    x1,
    y1,
    x2,
    y2,
    thickness,
    ...(ownerSide !== undefined ? { ownerSide } : {}),
  };
  map.walls.push(wall);
}

/* ───────────────────────── 1. 规格与平衡标定 ───────────────────────── */

describe('1. 探测器规格与平衡标定', () => {
  it('光速常量、种类顺序、每块转盘 1 具容量与规格目录', () => {
    assert.equal(DETECTOR_LIGHT_SPEED, 3e8);
    assert.deepEqual([...DETECTOR_KINDS], ['infrared', 'radar']);
    assert.equal(PLATFORM_DETECTOR_CAPACITY, 1);
    assert.equal(DETECTOR_SPECS.infrared, IR);
    assert.equal(DETECTOR_SPECS.radar, RADAR);
  });

  it('红外规格：±30° 扇区 / 80 格 / 光速往复 / 精确 + 方位 / 无 IFF / 轻量（0.08t、1.0、0.010 PU、记忆 0.5s）', () => {
    assert.equal(IR.kind, 'infrared');
    assert.equal(IR.range, 80);
    assert.equal(IR.halfAngleDeg, 30);
    assert.equal(IR.sweepSpeed, DETECTOR_LIGHT_SPEED);
    assert.equal(IR.mass, 0.08);
    assert.equal(IR.inertiaFactor, 1.0);
    assert.equal(IR.powerDraw, 0.01);
    assert.equal(IR.contactHold, 0.5);
    assert.equal(IR.hasIff, false);
  });

  it('雷达规格：360° 圆波 / 60 格 / 1.0s 脉冲 / 量化 4 格 + 5° / 有 IFF / 更重（0.20t、1.05、0.025 PU、记忆 2.0s）', () => {
    assert.equal(RADAR.kind, 'radar');
    assert.equal(RADAR.range, 60);
    assert.equal(RADAR.pulseInterval, 1.0);
    assert.equal(RADAR.waveSpeed, DETECTOR_LIGHT_SPEED);
    assert.equal(RADAR.rangeStep, 4);
    assert.equal(RADAR.azimuthStepDeg, 5);
    assert.equal(RADAR.mass, 0.2);
    assert.equal(RADAR.inertiaFactor, 1.05);
    assert.equal(RADAR.powerDraw, 0.025);
    assert.equal(RADAR.contactHold, 2.0);
    assert.equal(RADAR.hasIff, true);
  });

  it('平衡取舍：红外更远更准但方向性且无 IFF；雷达全向可识别敌我但更近更粗更重', () => {
    // 射程：红外 > 雷达；两者都是战略预警尺度（约 4–4.5 倍 / 3–3.5 倍标准炮 19 格有效射程）
    assert.ok(IR.range > RADAR.range);
    const stdRange = WEAPON_CATALOG['standard-cannon'].effectiveRange;
    assert.equal(stdRange, 19);
    assert.ok(IR.range > stdRange * 4 && IR.range < stdRange * 4.5, '红外射程应约为标准炮射程的 4.2 倍');
    assert.ok(RADAR.range > stdRange * 3 && RADAR.range < stdRange * 3.5, '雷达射程应约为标准炮射程的 3.2 倍');

    // 覆盖面积：红外扇区 = θ_half·R²；雷达圆 = π·R²；雷达面积约为红外 3.4 倍（信息质量换覆盖）
    const halfRad = infraredHalfAngleRad(IR);
    assert.ok(IR.halfAngleDeg < 90, '红外是有方向性的扇区，不是全向');
    const irArea = halfRad * IR.range * IR.range;
    const radarArea = Math.PI * RADAR.range * RADAR.range;
    near(irArea, 3351.03, 0.5, '红外扇区面积');
    near(radarArea, 11309.73, 0.5, '雷达圆面积');
    near(radarArea / irArea, 3.375, 0.01, '雷达 / 红外覆盖面积比');

    // 信息质量：雷达误差半径 2.0–3.3 格且随距离增大；红外无量化误差（接触 errorRadius 恒为 0）
    near(radarErrorRadius(0), 2.0, 1e-12);
    near(radarErrorRadius(60), Math.hypot(2, 60 * Math.sin(Math.PI / 72)), 1e-12);
    assert.ok(radarErrorRadius(60) > 3.2 && radarErrorRadius(60) < 3.4);
    assert.ok(radarErrorRadius(30) > radarErrorRadius(10) && radarErrorRadius(10) > radarErrorRadius(0));

    // 刷新：红外连续（光速往复周期 < 1 µs）；雷达 1.0s 脉冲 + 2.0s 记忆
    assert.ok(irSweepPeriod(IR) < 1e-6);
    assert.ok(RADAR.pulseInterval >= 1.0);
    assert.ok(RADAR.contactHold >= RADAR.pulseInterval * 2 - 1e-12);

    // 平台代价：雷达质量 / 惯量 / 功耗都高于红外
    assert.ok(RADAR.mass > IR.mass);
    assert.ok(RADAR.inertiaFactor * RADAR.mass > IR.inertiaFactor * IR.mass);
    assert.ok(RADAR.powerDraw > IR.powerDraw);
    assert.equal(IR.hasIff, false);
    assert.equal(RADAR.hasIff, true);
  });

  it('每块炮台转盘最多 1 具探测器：红外 / 雷达二选一，同时安装或重复安装报错', () => {
    assert.deepEqual(validatePlatformDetectors([]), []);
    assert.deepEqual(validatePlatformDetectors([IR]), []);
    assert.deepEqual(validatePlatformDetectors([RADAR]), []);
    for (const combo of [[IR, RADAR], [RADAR, IR], [IR, IR], [RADAR, RADAR]]) {
      const issues = validatePlatformDetectors(combo);
      assert.equal(issues.length, 1);
      assert.equal(issues[0]?.code, 'DETECTOR_SLOT_EXCEEDED');
      assert.ok(issues[0]?.message.includes('1'));
    }
  });
});

/* ───────────────────────── 2. 转盘平台代价 ───────────────────────── */

describe('2. 探测器装在炮台转盘上的平台代价', () => {
  it('探测器惯量与炮塔同口径：J_det = kJt·I_fac·M_det（红外 0.064 / 雷达 0.168）', () => {
    near(detectorTurnInertia(IR), 0.8 * 1.0 * 0.08, 1e-12);
    near(detectorTurnInertia(RADAR), 0.8 * 1.05 * 0.2, 1e-12);
    assert.ok(detectorTurnInertia(RADAR) > detectorTurnInertia(IR));
  });

  it('未装探测器时与既有平台方向机完全一致（零改动）', () => {
    const unit = assembleUnit(createDefaultUnitBlueprint('medium-tank'));
    const drives: PlatformTurretDrive[] = unit.connection.slots
      .filter((s) => s.turret !== null)
      .map((s) => ({ power: s.allocatedPower, spec: s.turret!.spec }));
    const ev = evaluatePlatformWithDetector(drives, null);
    assert.equal(ev.withDetector, ev.base);
    assert.equal(ev.detectorInertia, 0);
    assert.equal(ev.powerDraw, 0);
    assert.equal(ev.maxSpeedDelta, 0);
    assert.equal(ev.maxSpeedDeltaDeg, 0);
    assert.equal(ev.inputPower, ev.remainingInputPower);
    near(ev.base.maxSpeedDeg, unit.platform.maxTurnSpeedDeg, 1e-9, '应与既有组装平台转速一致');
  });

  it('功耗按各炮塔功率占比等比例缩减，惯量按 J_det 并入平台（手算平台）', () => {
    const drives: PlatformTurretDrive[] = [
      { power: 0.5, spec: { id: 'test-turret', mass: 2, inertiaFactor: 1 } },
    ];
    const base = evaluatePlatformWithDetector(drives, null).base;
    const ev = evaluatePlatformWithDetector(drives, IR);

    near(ev.inputPower, 0.5, 1e-12);
    near(ev.remainingInputPower, 0.49, 1e-12);
    near(ev.withDetector.drivePower, base.drivePower * (0.49 / 0.5), 1e-9, '驱动功率应按剩余输入功率占比缩减');
    near(ev.withDetector.inertia, base.inertia + 0.064, 1e-9, '平台惯量应叠加探测器惯量');
    assert.ok(ev.withDetector.maxSpeed < base.maxSpeed);
    assert.ok(ev.withDetector.maxTurnAcceleration < base.maxTurnAcceleration);
    near(ev.maxSpeedDelta, ev.withDetector.maxSpeed / base.maxSpeed - 1, 1e-12);
    near(ev.maxSpeedDeltaDeg, ev.withDetector.maxSpeedDeg - base.maxSpeedDeg, 1e-12);
    near(
      turretPlatformTurnAcceleration(0, ev.withDetector.drivePower, ev.withDetector.inertia),
      ev.withDetector.maxTurnAcceleration,
      1e-9,
    );

    const evRadar = evaluatePlatformWithDetector(drives, RADAR);
    near(evRadar.withDetector.inertia, base.inertia + 0.168, 1e-9);
    assert.ok(evRadar.withDetector.maxSpeed < ev.withDetector.maxSpeed, '雷达更重更耗电，平台更慢');
  });

  it('四类底盘默认蓝图：装探测器后转盘最大转速降幅符合标定（红外轻 / 雷达重，小底盘代价大）', () => {
    const expected: Record<
      'armored-car' | 'light-tank' | 'medium-tank' | 'heavy-tank',
      { baseDeg: number; irRange: [number, number]; radarRange: [number, number] }
    > = {
      // 核心动力曲线再设计后的基准：轻底盘峰功率 0.370→0.300 / 0.543→0.480，中/重 0.733→0.750 / 0.928→0.980
      'armored-car': { baseDeg: 80.08, irRange: [-0.1, -0.08], radarRange: [-0.23, -0.2] },
      'light-tank': { baseDeg: 81.34, irRange: [-0.06, -0.045], radarRange: [-0.15, -0.12] },
      'medium-tank': { baseDeg: 102.0, irRange: [-0.03, -0.015], radarRange: [-0.07, -0.04] },
      'heavy-tank': { baseDeg: 58.77, irRange: [-0.02, -0.01], radarRange: [-0.05, -0.03] },
    };

    for (const profile of Object.keys(expected) as Array<keyof typeof expected>) {
      const unit = assembleUnit(createDefaultUnitBlueprint(profile));
      const drives: PlatformTurretDrive[] = unit.connection.slots
        .filter((s) => s.turret !== null)
        .map((s) => ({ power: s.allocatedPower, spec: s.turret!.spec }));
      const exp = expected[profile];
      const base = evaluatePlatformWithDetector(drives, null).base;
      near(base.maxSpeedDeg, exp.baseDeg, 0.05, `${profile} 基准转速`);

      const ir = evaluatePlatformWithDetector(drives, IR);
      const radar = evaluatePlatformWithDetector(drives, RADAR);

      assert.ok(ir.maxSpeedDelta < 0, `${profile} 装红外后转盘应变慢`);
      assert.ok(ir.maxSpeedDelta >= exp.irRange[0] && ir.maxSpeedDelta <= exp.irRange[1], `${profile} 红外降幅 ${ir.maxSpeedDelta}`);
      assert.ok(radar.maxSpeedDelta < 0, `${profile} 装雷达后转盘应变慢`);
      assert.ok(
        radar.maxSpeedDelta >= exp.radarRange[0] && radar.maxSpeedDelta <= exp.radarRange[1],
        `${profile} 雷达降幅 ${radar.maxSpeedDelta}`,
      );
      assert.ok(radar.maxSpeedDelta < ir.maxSpeedDelta, `${profile} 雷达降幅应大于红外`);
      near(ir.withDetector.inertia, base.inertia + 0.064, 1e-9);
      near(radar.withDetector.inertia, base.inertia + 0.168, 1e-9);
      near(
        radar.withDetector.drivePower,
        base.drivePower * (radar.inputPower - 0.025) / radar.inputPower,
        1e-9,
        `${profile} 雷达功耗应按占比扣减`,
      );
      assert.ok(ir.withDetector.maxTurnAcceleration < base.maxTurnAcceleration);
      assert.ok(radar.withDetector.maxTurnAcceleration < base.maxTurnAcceleration);
    }
  });

  it('空转盘（无炮塔）没有方向机驱动功率：只加惯量、不产生驱动功率', () => {
    const ir = evaluatePlatformWithDetector([], IR);
    assert.equal(ir.base.maxSpeed, 0);
    assert.equal(ir.withDetector.drivePower, 0);
    near(ir.withDetector.inertia, 0.064, 1e-12);
    assert.equal(ir.withDetector.maxSpeed, 0);
    assert.equal(ir.maxSpeedDelta, 0);

    const radar = evaluatePlatformWithDetector([], RADAR);
    near(radar.withDetector.inertia, 0.168, 1e-12);
    assert.equal(radar.withDetector.drivePower, 0);
  });
});

/* ───────────────────────── 3. 红外：光速往复扫掠 ───────────────────────── */

describe('3. 红外探测器：光速往复扫掠（跑来回）', () => {
  it('三角波往复：−half → 中线 → +half → 中线 → −half，连续折返', () => {
    const half = infraredHalfAngleRad(IR);
    near(half, Math.PI / 6, 1e-12);
    near(irSweepOffset(0, half), -half, 1e-12);
    near(irSweepOffset(0.25, half), 0, 1e-12);
    near(irSweepOffset(0.5, half), half, 1e-12);
    near(irSweepOffset(0.75, half), 0, 1e-12);
    near(irSweepOffset(1, half), -half, 1e-12);
    near(irSweepOffset(1.25, half), 0, 1e-12);
    near(irSweepOffset(-0.25, half), 0, 1e-12, '相位取模：−0.25 ≡ 0.75');
    near(irSweepOffset(0.5 - 1e-9, half), half, 1e-6, '折返点连续（左侧）');
    near(irSweepOffset(0.5 + 1e-9, half), half, 1e-6, '折返点连续（右侧）');
    // 一个周期内先升后降（来回）
    assert.ok(irSweepOffset(0.1, half) < irSweepOffset(0.2, half));
    assert.ok(irSweepOffset(0.6, half) > irSweepOffset(0.7, half));
  });

  it('往返弧长 167.55 格、周期 ≈ 5.585×10⁻⁷ s，光束尖端沿弧线速度严格等于光速 c', () => {
    const roundTrip = irSweepRoundTripLength(IR);
    near(roundTrip, 4 * 80 * (Math.PI / 6), 1e-9);
    near(roundTrip, 167.5516, 0.001);
    const period = irSweepPeriod(IR);
    near(period, roundTrip / DETECTOR_LIGHT_SPEED, 1e-18);
    near(period, 5.585e-7, 1e-9);
    assert.ok(period < 1e-6, '光速往复一周不足 1 微秒 → 扇区实时连续覆盖');

    const half = infraredHalfAngleRad(IR);
    for (const phase0 of [0.1, 0.3, 0.6, 0.85]) {
      const dPhase = 1e-6;
      const arc = Math.abs(irSweepOffset(phase0 + dPhase, half) - irSweepOffset(phase0, half)) * IR.range;
      const dt = dPhase * period;
      near(arc / dt, DETECTOR_LIGHT_SPEED, 1e6, `相位 ${phase0} 处光束尖端速度应为光速`);
    }
  });

  it('光束方位 = 转盘朝向 + 扫掠偏角：随转盘一起转动（探测器在转盘上）', () => {
    const half = infraredHalfAngleRad(IR);
    for (const platformAngle of [0, 0.7, -2.1]) {
      for (const phase of [0, 0.25, 0.5, 0.75]) {
        near(
          irBeamAngle(platformAngle, IR, phase),
          wrap(platformAngle + irSweepOffset(phase, half)),
          1e-12,
        );
      }
    }
    // 步进后光束状态：centerAngle = 转盘朝向，angle = 转盘朝向 + 偏角，direction 随半程翻转
    const state = createDetectorState(IR);
    const platform = makePlatform({ angle: 0.4 });
    const frame1 = stepDetector(state, IR, platform, [], null, 1e-9);
    assert.ok(frame1.beam);
    const roundTrip = irSweepRoundTripLength(IR);
    const expectedPhase1 = ((1e-9 * DETECTOR_LIGHT_SPEED) / roundTrip) % 1;
    near(frame1.beam.sweepPhase, expectedPhase1, 1e-12);
    assert.ok(frame1.beam.sweepPhase < 0.5);
    assert.equal(frame1.beam.direction, 1);
    near(frame1.beam.centerAngle, 0.4, 1e-12);
    near(frame1.beam.angle, wrap(0.4 + irSweepOffset(expectedPhase1, half)), 1e-12);
    assert.equal(frame1.beam.range, 80);
    assert.equal(frame1.beam.halfAngleDeg, 30);

    const frame2 = stepDetector(state, IR, platform, [], null, 3e-7);
    assert.ok(frame2.beam);
    assert.ok(frame2.beam.sweepPhase > 0.5);
    assert.equal(frame2.beam.direction, -1, '越过 +half 边缘后应折返');
  });

  it('扇区几何判定：±30° 边界、80 格边界、正后方不覆盖', () => {
    const platform = makePlatform();
    const half = infraredHalfAngleRad(IR);
    assert.equal(isInInfraredSector(platform, IR, 150, 100), true);
    assert.equal(isInInfraredSector(platform, IR, 180, 100), true, '80 格整在射程内');
    assert.equal(isInInfraredSector(platform, IR, 180.1, 100), false, '超出 80 格');
    const at = (deg: number, dist = 50): [number, number] => [
      100 + Math.cos((deg * Math.PI) / 180) * dist,
      100 + Math.sin((deg * Math.PI) / 180) * dist,
    ];
    assert.equal(isInInfraredSector(platform, IR, ...at(30)), true, '+30° 边界包含');
    assert.equal(isInInfraredSector(platform, IR, ...at(-30)), true, '−30° 边界包含');
    assert.equal(isInInfraredSector(platform, IR, ...at(30.5)), false);
    assert.equal(isInInfraredSector(platform, IR, ...at(-30.5)), false);
    assert.equal(isInInfraredSector(platform, IR, 50, 100), false, '正后方不在扇区');
    assert.equal(isInInfraredSector(platform, IR, 100, 100), true, '转盘中心自身在扇区内');
    near(half, Math.PI / 6, 1e-12);
  });
});

/* ───────────────────────── 4. 红外探测语义 ───────────────────────── */

describe('4. 红外探测：精确位置 + 方位、不区分敌我、实时刷新与记忆', () => {
  it('扇区内目标：真实坐标 + 目标朝向/炮台朝向 + 方位角，误差 0、无 IFF、不泄露目标 id/阵营', () => {
    const state = createDetectorState(IR);
    const platform = makePlatform();
    const target = makeTarget({ id: 'enemy-1', x: 150, y: 110, heading: 0.4, turretHeading: -0.2 });
    const frame = stepDetector(state, IR, platform, [target], null, DT);

    assert.equal(frame.kind, 'infrared');
    assert.equal(frame.detectorId, IR.id);
    assert.equal(frame.wave, null);
    assert.equal(frame.contacts.length, 1);
    const c = irContactOf(frame.contacts);
    assert.equal(c.kind, 'infrared');
    assert.equal(c.iff, 'unknown');
    assert.equal(c.approx, false);
    assert.equal(c.errorRadius, 0);
    assert.equal(c.x, 150);
    assert.equal(c.y, 110);
    near(c.distance, Math.hypot(50, 10), 1e-12);
    near(c.azimuth, Math.atan2(10, 50), 1e-12);
    near(c.targetHeading, 0.4, 1e-12);
    near(c.targetTurretHeading ?? Number.NaN, -0.2, 1e-12);
    assert.equal(c.trackId, 'infrared-1');
    assert.equal(c.firstDetectedAt, c.detectedAt);
    near(c.expiresAt, c.detectedAt + IR.contactHold, 1e-12);

    // 不区分敌我：接触里没有 side / targetId 等可反推阵营的字段
    const keys = Object.keys(c).sort();
    assert.equal(keys.includes('side'), false);
    assert.equal(keys.includes('targetId'), false);
    assert.equal(JSON.stringify(c).includes('enemy-1'), false, '序列化结果不应出现目标 id');
    assert.equal('side' in c, false);

    // 未提供炮台朝向时 targetTurretHeading 为 null；朝向归一化到 (−π, π]
    const state2 = createDetectorState(IR);
    const t2 = makeTarget({ id: 'e2', x: 140, y: 100, heading: Math.PI * 2 + 0.5 });
    const c2 = irContactOf(stepDetector(state2, IR, platform, [t2], null, DT).contacts);
    assert.equal(c2.targetTurretHeading, null);
    near(c2.targetHeading, 0.5, 1e-12);
  });

  it('不区分敌我：友军与敌军被扫到时都输出同一类 iff=unknown 接触', () => {
    const state = createDetectorState(IR);
    const platform = makePlatform({ ownerSide: 'player' });
    const friend = makeTarget({ id: 'ally', side: 'player', x: 140, y: 100, heading: 0 });
    const foe = makeTarget({ id: 'foe', side: 'enemy', x: 150, y: 100, heading: 1 });
    const frame = stepDetector(state, IR, platform, [friend, foe], null, DT);
    assert.equal(frame.contacts.length, 2);
    for (const c of frame.contacts) {
      assert.equal(c.kind, 'infrared');
      assert.equal(c.iff, 'unknown');
    }
    assert.deepEqual(
      Object.keys(frame.contacts[0]!).sort(),
      Object.keys(frame.contacts[1]!).sort(),
      '友军与敌军接触的字段结构完全一致，无法区分',
    );
  });

  it('扇区与射程边界：±30° 内 / 80 格内探测，之外不探测', () => {
    const platform = makePlatform();
    const probe = (x: number, y: number): number =>
      stepDetector(createDetectorState(IR), IR, platform, [makeTarget({ id: 't', x, y })], null, DT)
        .contacts.length;
    const at = (deg: number, dist: number): [number, number] => [
      100 + Math.cos((deg * Math.PI) / 180) * dist,
      100 + Math.sin((deg * Math.PI) / 180) * dist,
    ];
    assert.equal(probe(...at(30, 40)), 1);
    assert.equal(probe(...at(-30, 40)), 1);
    assert.equal(probe(...at(30.5, 40)), 0);
    assert.equal(probe(...at(-30.5, 40)), 0);
    assert.equal(probe(...at(0, 80)), 1);
    assert.equal(probe(...at(0, 80.05)), 0);
    assert.equal(probe(60, 100), 0, '转盘正后方 40 格不探测');
    // 转盘转向后，扇区跟着转：朝正后方（π）即可扫到原来身后的目标
    const behind = makeTarget({ id: 't', x: 60, y: 100 });
    const turned = stepDetector(
      createDetectorState(IR),
      IR,
      makePlatform({ angle: Math.PI }),
      [behind],
      null,
      DT,
    );
    assert.equal(turned.contacts.length, 1);
  });

  it('光速扫掠时间戳：detectedAt = 光束扫到目标方位角的时刻（0.25T 过中线 / 0.5T 到 +30° 边缘 / 0 在 −30° 起点）', () => {
    const platform = makePlatform();
    const T = irSweepPeriod(IR);
    const half = infraredHalfAngleRad(IR);

    // 初始相位 0 在 −half 边缘：+half 边缘（+30°）立即被扫到
    const leftEdge = makeTarget({ id: 'l', x: 100 + Math.cos(-half) * 50, y: 100 + Math.sin(-half) * 50 });
    const cLeft = irContactOf(stepDetector(createDetectorState(IR), IR, platform, [leftEdge], null, DT).contacts);
    near(cLeft.detectedAt, 0, 1e-15, '−30° 边缘在相位 0 即被扫到');

    // 扇区中线：相位 0.25 扫到 → 0.25T
    const center = makeTarget({ id: 'c', x: 150, y: 100 });
    const cCenter = irContactOf(stepDetector(createDetectorState(IR), IR, platform, [center], null, DT).contacts);
    near(cCenter.detectedAt, 0.25 * T, 1e-15, '中线应在 0.25T 被扫到');
    assert.ok(cCenter.detectedAt - 0 <= T / 2 + 1e-15);

    // +30° 边缘：相位 0.5 扫到 → 0.5T
    const rightEdge = makeTarget({ id: 'r', x: 100 + Math.cos(half) * 50, y: 100 + Math.sin(half) * 50 });
    const cRight = irContactOf(stepDetector(createDetectorState(IR), IR, platform, [rightEdge], null, DT).contacts);
    near(cRight.detectedAt, 0.5 * T, 1e-15, '+30° 边缘应在 0.5T 被扫到');

    // 任意方位 δ：detectedAt 时刻的光束偏角恰好等于目标方位角（光束真实扫过才登记）
    const deg = 12;
    const delta = (deg * Math.PI) / 180;
    const t12 = makeTarget({ id: 'm', x: 100 + Math.cos(delta) * 60, y: 100 + Math.sin(delta) * 60 });
    const c12 = irContactOf(stepDetector(createDetectorState(IR), IR, platform, [t12], null, DT).contacts);
    near(c12.detectedAt, ((delta / half + 1) / 4) * T, 1e-15);
    near(irSweepOffset(c12.detectedAt / T, half), delta, 1e-9, '登记时刻光束应正好扫过目标方位');
  });

  it('微步长（< 光速扫掠周期）下严格按光束到达才登记：第一步未扫到不显示，第二步扫到才落图', () => {
    const state = createDetectorState(IR);
    const platform = makePlatform();
    const T = irSweepPeriod(IR);
    const center = makeTarget({ id: 'c', x: 150, y: 100 }); // δ = 0 → 相位 0.25 才扫到（0.25T ≈ 1.396e-7 s）

    const f1 = stepDetector(state, IR, platform, [center], null, 1e-7);
    assert.equal(f1.contacts.length, 0, '1e-7 s 时光束只扫到相位 0.179，尚未到达中线');

    const f2 = stepDetector(state, IR, platform, [center], null, 1e-7);
    assert.equal(f2.contacts.length, 1, '第二步内光束扫过中线，接触落图');
    const c = irContactOf(f2.contacts);
    near(c.detectedAt, 0.25 * T, 1e-15, '接触时刻应精确等于光束扫到中线的时刻');
    assert.ok(c.detectedAt > 1e-7 && c.detectedAt < 2e-7);
  });

  it('常规 60Hz 步长连续实时刷新：每步刷新 detectedAt / expiresAt，航迹号与首次发现时间保持稳定', () => {
    const state = createDetectorState(IR);
    const platform = makePlatform();
    const target = makeTarget({ id: 'e', x: 150, y: 105, heading: 0.2 });
    let prevDetected = -1;
    let firstDetected = -1;
    let trackId = '';
    for (let i = 0; i < 12; i += 1) {
      const t0 = i * DT;
      const frame = stepDetector(state, IR, platform, [target], null, DT);
      assert.equal(frame.contacts.length, 1);
      const c = irContactOf(frame.contacts);
      assert.ok(c.detectedAt >= t0 - 1e-12 && c.detectedAt <= t0 + irSweepPeriod(IR) + 1e-15, '每步都应在光速扫掠周期内刷新');
      assert.ok(c.detectedAt > prevDetected);
      near(c.expiresAt, c.detectedAt + IR.contactHold, 1e-12);
      if (i === 0) {
        firstDetected = c.firstDetectedAt;
        trackId = c.trackId;
      } else {
        assert.equal(c.firstDetectedAt, firstDetected);
        assert.equal(c.trackId, trackId);
      }
      prevDetected = c.detectedAt;
    }
    near(state.time, 12 * DT, 1e-12);
  });

  it('目标离开扇区后接触保留 0.5s 记忆，随后过期消失；阵亡目标不再刷新', () => {
    const state = createDetectorState(IR);
    const platform = makePlatform();
    const target = makeTarget({ id: 'e', x: 150, y: 100 });

    const f1 = stepDetector(state, IR, platform, [target], null, DT);
    assert.equal(f1.contacts.length, 1);
    const c1 = irContactOf(f1.contacts);

    // 转盘转走（目标离开扇区）：0.4s 后仍在记忆期内
    const turned = makePlatform({ angle: Math.PI });
    const f2 = stepDetector(state, IR, turned, [target], null, 0.4);
    assert.equal(f2.contacts.length, 1);
    assert.equal(irContactOf(f2.contacts).detectedAt, c1.detectedAt, '离开后不再刷新检测时间');
    assert.ok(irContactOf(f2.contacts).expiresAt > f2.time);

    // 超过记忆时间 → 移除
    const f3 = stepDetector(state, IR, turned, [target], null, 0.12);
    assert.equal(f3.contacts.length, 0, '超过 contactHold 后接触应消失');

    // 阵亡目标：重新扫到也不登记
    const dead = makeTarget({ id: 'd', x: 140, y: 100, alive: false });
    const f4 = stepDetector(createDetectorState(IR), IR, platform, [dead], null, DT);
    assert.equal(f4.contacts.length, 0);
  });

  it('dt ≤ 0 只返回当前状态不推进时钟；状态与规格种类不一致时抛错', () => {
    const state = createDetectorState(IR);
    const platform = makePlatform();
    const target = makeTarget({ id: 'e', x: 150, y: 100 });
    const f1 = stepDetector(state, IR, platform, [target], null, DT);
    const f2 = stepDetector(state, IR, platform, [target], null, 0);
    assert.equal(f2.time, f1.time);
    assert.equal(f2.contacts.length, 1);
    assert.equal(f2.contacts[0]?.detectedAt, f1.contacts[0]?.detectedAt);

    assert.throws(
      () => stepDetector(createDetectorState(IR), RADAR, platform, [], null, DT),
      /不一致/,
    );
    assert.throws(
      () => stepDetector(createDetectorState(RADAR), IR, platform, [], null, DT),
      /不一致/,
    );
  });
});

/* ───────────────────────── 5. 红外遮挡（与既有视线同口径） ───────────────────────── */

describe('5. 红外遮挡：墙体 / 灌木 / 树林阻挡，草丛隐蔽目标不可见，己方基地城墙不挡', () => {
  const platform: DetectorPlatform = { x: 100, y: 100, angle: 0, ownerSide: 'player' };
  const target: DetectorTarget = { id: 'e', side: 'enemy', x: 140, y: 100, heading: 0, alive: true };

  it('普通墙体挡在中间：红外与雷达都看不见；墙不在中间时都能看见', () => {
    const blocked = openMap();
    addCapsuleWall(blocked, 'w-block', 120, 80, 120, 120, 4);
    assert.equal(canInfraredSee(blocked, platform, target), false);
    assert.equal(canRadarSee(blocked, platform, target), false);
    assert.equal(stepDetector(createDetectorState(IR), IR, platform, [target], blocked, DT).contacts.length, 0);
    assert.equal(stepDetector(createDetectorState(RADAR), RADAR, platform, [target], blocked, DT).contacts.length, 0);

    const clear = openMap();
    addCapsuleWall(clear, 'w-clear', 120, 20, 120, 60, 4);
    assert.equal(canInfraredSee(clear, platform, target), true);
    assert.equal(canRadarSee(clear, platform, target), true);
  });

  it('灌木 / 树林阻挡红外视线，但不阻挡雷达电波（电波穿透植被）', () => {
    for (const terrainId of [T_SHRUB, T_TREES]) {
      const map = openMap();
      map.terrains.push({ id: 'veg', terrainId, kind: 'rect', x: 118, y: 92, w: 5, h: 16, radius: 0.5 });
      assert.equal(canInfraredSee(map, platform, target), false, `地形 ${terrainId} 应阻挡红外`);
      assert.equal(canRadarSee(map, platform, target), true, `地形 ${terrainId} 不应阻挡雷达`);
      assert.equal(stepDetector(createDetectorState(IR), IR, platform, [target], map, DT).contacts.length, 0);
      assert.equal(stepDetector(createDetectorState(RADAR), RADAR, platform, [target], map, DT).contacts.length, 1);
    }
    // 植被在目标身后（不在连线上）不阻挡红外
    const behind = openMap();
    behind.terrains.push({ id: 'veg-behind', terrainId: T_SHRUB, kind: 'rect', x: 160, y: 92, w: 5, h: 16, radius: 0.5 });
    assert.equal(canInfraredSee(behind, platform, target), true);
  });

  it('草丛（隐蔽）：目标藏在草丛内红外看不见、雷达看得见；草丛挡在中间不阻挡红外射线', () => {
    const concealed = openMap();
    concealed.terrains.push({ id: 'grass', terrainId: T_GRASS, kind: 'rect', x: 135, y: 95, w: 10, h: 10 });
    assert.equal(canInfraredSee(concealed, platform, target), false, '草丛内目标被隐蔽，红外不探测');
    assert.equal(canRadarSee(concealed, platform, target), true, '雷达电波不受草丛隐蔽影响');
    assert.equal(stepDetector(createDetectorState(IR), IR, platform, [target], concealed, DT).contacts.length, 0);
    assert.equal(stepDetector(createDetectorState(RADAR), RADAR, platform, [target], concealed, DT).contacts.length, 1);

    const between = openMap();
    between.terrains.push({ id: 'grass-mid', terrainId: T_GRASS, kind: 'rect', x: 116, y: 95, w: 8, h: 10 });
    assert.equal(canInfraredSee(between, platform, target), true, '草丛不阻挡视线射线');
    assert.equal(canRadarSee(between, platform, target), true);
  });

  it('阵营专属基地城墙：己方城墙不挡己方探测器，敌方城墙照常遮挡（红外与雷达同口径）', () => {
    const map = openMap();
    addCapsuleWall(map, 'own-wall', 120, 80, 120, 120, 4, 'player');

    const own = makePlatform({ ownerSide: 'player' });
    assert.equal(canInfraredSee(map, own, target), true, '己方城墙不挡己方红外');
    assert.equal(canRadarSee(map, own, target), true, '己方城墙不挡己方雷达');
    assert.equal(stepDetector(createDetectorState(IR), IR, own, [target], map, DT).contacts.length, 1);
    assert.equal(stepDetector(createDetectorState(RADAR), RADAR, own, [target], map, DT).contacts.length, 1);

    const foe = makePlatform({ ownerSide: 'enemy' });
    assert.equal(canInfraredSee(map, foe, target), false, '敌方城墙遮挡红外');
    assert.equal(canRadarSee(map, foe, target), false, '敌方城墙遮挡雷达');
    assert.equal(stepDetector(createDetectorState(IR), IR, foe, [target], map, DT).contacts.length, 0);
    assert.equal(stepDetector(createDetectorState(RADAR), RADAR, foe, [target], map, DT).contacts.length, 0);
  });

  it('map 为 null（开阔地）不遮挡；阵亡目标任何探测器都不可见', () => {
    assert.equal(canInfraredSee(null, platform, target), true);
    assert.equal(canRadarSee(null, platform, target), true);
    const dead = { ...target, alive: false };
    assert.equal(canInfraredSee(null, platform, dead), false);
    assert.equal(canRadarSee(null, platform, dead), false);
  });
});

/* ───────────────────────── 6. 雷达：光速圆波与脉冲节拍 ───────────────────────── */

describe('6. 雷达探测器：光速圆波辐射与 1.0s 脉冲节拍', () => {
  it('圆波波前以光速 c 膨胀：1e-7 s 到 30 格、2e-7 s 封顶 60 格', () => {
    const state = createDetectorState(RADAR);
    const platform = makePlatform();
    const f1 = stepDetector(state, RADAR, platform, [], null, 1e-7);
    assert.equal(f1.kind, 'radar');
    assert.equal(f1.beam, null);
    assert.ok(f1.wave, '首次步进应立即发射第一圈圆波');
    assert.equal(f1.wave.pulseIndex, 1);
    assert.equal(f1.wave.emittedAt, 0);
    assert.equal(f1.wave.maxRange, 60);
    assert.equal(f1.wave.speed, DETECTOR_LIGHT_SPEED);
    near(f1.wave.radius, 30, 1e-6, '光速 × 1e-7 s = 30 格');
    assert.equal(state.kind, 'radar');
    near(state.waveRadius, 30, 1e-6);

    const f2 = stepDetector(state, RADAR, platform, [], null, 1e-7);
    assert.ok(f2.wave);
    near(f2.wave.radius, 60, 1e-6, '再 1e-7 s 波前到达 60 格并封顶');
    assert.equal(f2.wave.pulseIndex, 1, '尚未到下一脉冲');
  });

  it('微步长下严格按圆波波前到达才落图：波前未到不显示，到达时刻 = 距离 / 光速', () => {
    const state = createDetectorState(RADAR);
    const platform = makePlatform();
    const target = makeTarget({ id: 'e', x: 145, y: 100 }); // 45 格 → 到达时刻 45 / 3e8 = 1.5e-7 s

    const f1 = stepDetector(state, RADAR, platform, [target], null, 1e-7);
    assert.equal(f1.contacts.length, 0, '1e-7 s 时波前只到 30 格，尚未到达 45 格处的目标');
    assert.ok(f1.wave);
    near(f1.wave.radius, 30, 1e-6);

    const f2 = stepDetector(state, RADAR, platform, [target], null, 5e-8);
    assert.equal(f2.contacts.length, 1, '波前到达 45 格时目标落图');
    assert.ok(f2.wave);
    near(f2.wave.radius, 45, 1e-6, '接触落图时刻波前恰好到达目标距离');
    const c = radarContactsOf(f2.contacts)[0]!;
    near(c.detectedAt, 45 / DETECTOR_LIGHT_SPEED, 1e-15);
    assert.equal(c.pulseIndex, 1);
  });

  it('脉冲周期 1.0s：0s 首圈、1.0s 第二圈；脉冲之间不刷新接触', () => {
    const state = createDetectorState(RADAR);
    const platform = makePlatform();
    const target = makeTarget({ id: 'e', x: 150, y: 100 }); // 50 格

    const f1 = stepDetector(state, RADAR, platform, [target], null, 0.5);
    assert.ok(f1.wave);
    assert.equal(f1.wave.pulseIndex, 1);
    assert.equal(f1.wave.emittedAt, 0);
    const c1 = radarContactsOf(f1.contacts)[0]!;
    assert.equal(c1.pulseIndex, 1);
    near(c1.detectedAt, 50 / DETECTOR_LIGHT_SPEED, 1e-15);

    // 0.5 → 0.75s：没有新脉冲，接触不刷新
    const f2 = stepDetector(state, RADAR, platform, [target], null, 0.25);
    assert.ok(f2.wave);
    assert.equal(f2.wave.pulseIndex, 1);
    const c2 = radarContactsOf(f2.contacts)[0]!;
    assert.equal(c2.detectedAt, c1.detectedAt);
    assert.equal(c2.expiresAt, c1.expiresAt);
    assert.equal(c2.pulseIndex, 1);

    // 0.75 → 1.0s：第二圈圆波在 1.0s 发射；波前还要飞 50/光速 ≈ 1.67×10⁻⁷ s 才到达目标
    const f3 = stepDetector(state, RADAR, platform, [target], null, 0.25);
    assert.ok(f3.wave);
    assert.equal(f3.wave.pulseIndex, 2);
    assert.equal(f3.wave.emittedAt, 1.0);
    assert.equal(radarContactsOf(f3.contacts)[0]!.pulseIndex, 1, '圆波刚发射、波前尚未到达目标时仍是上一圈接触');

    // 1.0 → 1.0 + 1e-6s：波前到达目标，第二圈接触刷新
    const f4 = stepDetector(state, RADAR, platform, [target], null, 1e-6);
    assert.ok(f4.wave);
    assert.equal(f4.wave.pulseIndex, 2);
    const c3 = radarContactsOf(f4.contacts)[0]!;
    assert.equal(c3.pulseIndex, 2);
    near(c3.detectedAt, 1.0 + 50 / DETECTOR_LIGHT_SPEED, 1e-12);
    near(c3.firstDetectedAt, c1.firstDetectedAt, 1e-15, '首次发现时间保持不变');
    assert.equal(c3.trackId, c1.trackId);
  });

  it('大步长跨多圈脉冲时按各自发射时刻依次结算，最终以最后一圈为准', () => {
    const state = createDetectorState(RADAR);
    const platform = makePlatform();
    const target = makeTarget({ id: 'e', x: 150, y: 100 });
    const frame = stepDetector(state, RADAR, platform, [target], null, 2.4);
    assert.equal(state.kind, 'radar');
    assert.equal(state.pulseIndex, 3, '0s / 1.0s / 2.0s 共三圈');
    assert.ok(frame.wave);
    assert.equal(frame.wave.emittedAt, 2.0);
    near(frame.wave.radius, 60, 1e-6);
    const c = radarContactsOf(frame.contacts)[0]!;
    assert.equal(c.pulseIndex, 3);
    near(c.detectedAt, 2.0 + 50 / DETECTOR_LIGHT_SPEED, 1e-12);
  });

  it('接触记忆 2.0s（= 2 个脉冲周期）：离开射程后保留到记忆期结束再消失', () => {
    const state = createDetectorState(RADAR);
    const platform = makePlatform();
    const target = makeTarget({ id: 'e', x: 150, y: 100 });
    const outOfRange = makeTarget({ id: 'e', x: 250, y: 100 });

    const f1 = stepDetector(state, RADAR, platform, [target], null, 0.5);
    const c1 = radarContactsOf(f1.contacts)[0]!;
    near(c1.expiresAt, c1.detectedAt + RADAR.contactHold, 1e-12);

    // 0.5 → 1.0s：目标已出 60 格，1.0s 脉冲扫不到它，但 0.5s 那一圈的记忆还在
    const f2 = stepDetector(state, RADAR, platform, [outOfRange], null, 0.5);
    assert.equal(f2.contacts.length, 1);
    assert.equal(radarContactsOf(f2.contacts)[0]!.detectedAt, c1.detectedAt);

    // 1.0 → 1.9s：仍在 2.0s 记忆期内
    const f3 = stepDetector(state, RADAR, platform, [outOfRange], null, 0.9);
    assert.equal(f3.contacts.length, 1);

    // 1.9 → 2.1s：超过记忆期，接触消失
    const f4 = stepDetector(state, RADAR, platform, [outOfRange], null, 0.2);
    assert.equal(f4.contacts.length, 0);
  });
});

/* ───────────────────────── 7. 雷达：量化圆点、IFF 与遮挡 ───────────────────────── */

describe('7. 雷达探测：360° 概略圆点、IFF 区分敌我与遮挡口径', () => {
  it('360° 全向覆盖：任意方向 60 格内都探测，超出 60 格不探测', () => {
    const platform = makePlatform({ angle: 0 });
    const probe = (x: number, y: number): number =>
      stepDetector(createDetectorState(RADAR), RADAR, platform, [makeTarget({ id: 't', x, y })], null, DT)
        .contacts.length;
    assert.equal(probe(160, 100), 1, '正前 60 格');
    assert.equal(probe(40, 100), 1, '正后 60 格');
    assert.equal(probe(100, 40), 1, '正侧 60 格');
    assert.equal(probe(100, 160), 1, '另一侧 60 格');
    const d45 = 60 * Math.cos(Math.PI / 4);
    assert.equal(probe(100 + d45, 100 + d45), 1, '斜向 60 格');
    assert.equal(probe(160.05, 100), 0, '超出 60 格');
    assert.equal(probe(40, 100), 1, '雷达不依赖转盘朝向（全向）');
  });

  it('IFF 区分敌我：同阵营 → friendly，异阵营 → enemy', () => {
    const state = createDetectorState(RADAR);
    const platform = makePlatform({ ownerSide: 'player' });
    const friend = makeTarget({ id: 'ally', side: 'player', x: 130, y: 100 });
    const foe = makeTarget({ id: 'foe', side: 'enemy', x: 100, y: 140 });
    const frame = stepDetector(state, RADAR, platform, [friend, foe], null, DT);
    const contacts = radarContactsOf(frame.contacts);
    assert.equal(contacts.length, 2);
    const byIff = new Map(contacts.map((c) => [c.iff, c]));
    assert.ok(byIff.has('friendly'));
    assert.ok(byIff.has('enemy'));
    const f = byIff.get('friendly')!;
    const e = byIff.get('enemy')!;
    near(f.y, 100, 4, '友军在正东 30 格附近');
    near(e.x, 100, 4, '敌军在正南 40 格附近');
    assert.equal(e.approx, true);
    assert.ok(e.errorRadius >= 2 && e.errorRadius <= 3.3);
    assert.equal('side' in e, false, '对外只暴露 IFF 结果，不暴露内部 side 字段');
  });

  it('极坐标量化圆点：距离按 4 格取整、方位按 5° 取整，误差不超过 errorRadius 且随距离增大', () => {
    const spec = RADAR;
    const origin = { x: 100, y: 100 };
    // 51 格、约 8.9° 的目标 → 量化到 52 格、10°
    const approx = radarApproxPosition(origin.x, origin.y, 151, 108, spec);
    assert.equal(approx.range, 52);
    near(approx.azimuth, (10 * Math.PI) / 180, 1e-12);
    near(approx.x, 100 + Math.cos((10 * Math.PI) / 180) * 52, 1e-9);
    near(approx.y, 100 + Math.sin((10 * Math.PI) / 180) * 52, 1e-9);
    const err = Math.hypot(approx.x - 151, approx.y - 108);
    assert.ok(err > 0.5, '量化圆点应与真实位置有偏差');
    assert.ok(err <= approx.errorRadius + 1e-9, '真实位置必须落在误差半径内');
    near(approx.errorRadius, radarErrorRadius(Math.hypot(51, 8), spec), 1e-12);

    // 多组方位 / 距离验证量化规律与误差上界
    const cases: Array<[number, number]> = [
      [150, 100],
      [121, 137],
      [73, 62],
      [100, 45],
      [142, 122],
      [58, 104],
      [118, 53],
    ];
    for (const [tx, ty] of cases) {
      const d = Math.hypot(tx - origin.x, ty - origin.y);
      const az = Math.atan2(ty - origin.y, tx - origin.x);
      const a = radarApproxPosition(origin.x, origin.y, tx, ty, spec);
      assert.equal(Math.round(a.range / spec.rangeStep) * spec.rangeStep, a.range, '距离应为 4 的倍数');
      assert.ok(a.range <= spec.range && a.range >= 0);
      const azDeg = (wrap(a.azimuth) * 180) / Math.PI;
      near(azDeg / spec.azimuthStepDeg, Math.round(azDeg / spec.azimuthStepDeg), 1e-9, '方位应为 5° 的倍数');
      const offset = Math.hypot(a.x - tx, a.y - ty);
      assert.ok(offset <= a.errorRadius + 1e-9, `误差 ${offset} 应不超过误差半径 ${a.errorRadius}`);
      near(a.errorRadius, radarErrorRadius(d, spec), 1e-12);
      assert.ok(
        Math.abs(wrap(a.azimuth - az)) <= (spec.azimuthStepDeg * Math.PI) / 360 + 1e-9,
        '量化方位偏差不超过半档',
      );
    }
  });

  it('雷达接触输出量化圆点（approx=true / errorRadius>0），随脉冲刷新目标移动后的圆点', () => {
    const state = createDetectorState(RADAR);
    const platform = makePlatform();
    const t0 = makeTarget({ id: 'e', x: 151, y: 108, side: 'enemy' });
    const f1 = stepDetector(state, RADAR, platform, [t0], null, 0.5);
    const c1 = radarContactsOf(f1.contacts)[0]!;
    assert.equal(c1.kind, 'radar');
    assert.equal(c1.approx, true);
    assert.equal(c1.distance, 52);
    near(c1.errorRadius, 3.012, 0.01);
    assert.ok(Math.hypot(c1.x - 151, c1.y - 108) <= c1.errorRadius);
    assert.equal(c1.trackId, 'radar-1');

    // 0.5 → 1.0s 之后（1.00001s）目标移动到新位置，1.0s 脉冲的圆波到达并刷新圆点
    const t1 = makeTarget({ id: 'e', x: 130, y: 140, side: 'enemy' });
    const f2 = stepDetector(state, RADAR, platform, [t1], null, 0.50001);
    const c2 = radarContactsOf(f2.contacts)[0]!;
    assert.equal(c2.pulseIndex, 2);
    assert.equal(c2.trackId, c1.trackId);
    assert.notEqual(c2.x, c1.x);
    assert.notEqual(c2.y, c1.y);
    assert.ok(Math.hypot(c2.x - 130, c2.y - 140) <= c2.errorRadius);
    // 圆点：距离为 4 的倍数，且距离与方位符合量化
    assert.equal(c2.distance % 4, 0);
    near(c2.x, platform.x + Math.cos(c2.azimuth) * c2.distance, 1e-9);
    near(c2.y, platform.y + Math.sin(c2.azimuth) * c2.distance, 1e-9);
  });

  it('雷达遮挡：仅实体墙阻挡，草丛 / 灌木 / 树林与己方基地城墙不挡（与红外互补）', () => {
    const platform = makePlatform({ ownerSide: 'player' });
    const target = makeTarget({ id: 'e', x: 140, y: 100 });

    // 普通墙 → 挡
    const walled = openMap();
    addCapsuleWall(walled, 'w', 120, 80, 120, 120, 4);
    assert.equal(stepDetector(createDetectorState(RADAR), RADAR, platform, [target], walled, DT).contacts.length, 0);
    // 墙体只在部分方向挡住：换个不被墙挡的方向的目标仍可见（360° 圆波绕射到无墙方向）
    const side = makeTarget({ id: 's', x: 100, y: 140 });
    assert.equal(stepDetector(createDetectorState(RADAR), RADAR, platform, [side], walled, DT).contacts.length, 1);

    // 灌木 / 树林挡在中间：不挡雷达电波，但阻挡红外视线
    for (const terrainId of [T_SHRUB, T_TREES]) {
      const map = openMap();
      map.terrains.push({ id: 'veg', terrainId, kind: 'rect', x: 118, y: 92, w: 5, h: 16, radius: 0.5 });
      assert.equal(stepDetector(createDetectorState(RADAR), RADAR, platform, [target], map, DT).contacts.length, 1);
      assert.equal(stepDetector(createDetectorState(IR), IR, platform, [target], map, DT).contacts.length, 0);
    }
    // 草丛隐蔽目标：雷达照样看得见（电波不受隐蔽影响），红外看不见
    const grass = openMap();
    grass.terrains.push({ id: 'grass', terrainId: T_GRASS, kind: 'rect', x: 135, y: 95, w: 10, h: 10 });
    assert.equal(stepDetector(createDetectorState(RADAR), RADAR, platform, [target], grass, DT).contacts.length, 1);
    assert.equal(stepDetector(createDetectorState(IR), IR, platform, [target], grass, DT).contacts.length, 0);
  });
});

/* ───────────────────────── 8. 模块边界 ───────────────────────── */

describe('8. 探测器模块边界', () => {
  it('src/turret/detector.ts 纯逻辑：不依赖底盘 / 桥接 / 整合版 / 界面 / 渲染 / 音频，并由统一出口导出', () => {
    const detectorFile = path.join(rootDir, 'src', 'turret', 'detector.ts');
    const code = fs.readFileSync(detectorFile, 'utf8');
    const allowed = new Set([
      './spec',
      './traverse',
      '../mapModel',
      '../mapTerrain',
      '../weapons/formulas',
      '../weapons/types',
    ]);
    const imports = [...code.matchAll(/from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!);
    assert.ok(imports.length > 0);
    for (const spec of imports) {
      assert.ok(allowed.has(spec), `detector.ts 不应依赖 ${spec}`);
      assert.equal(spec.includes('chassis') || spec.includes('bridge'), false);
    }
    assert.equal(/\b(document|window)\./.test(code), false, '不应操作 DOM');
    assert.equal(/getContext\(|new\s+AudioContext|requestAnimationFrame/.test(code), false, '不应包含渲染或音频');

    const indexCode = fs.readFileSync(path.join(rootDir, 'src', 'turret', 'index.ts'), 'utf8');
    assert.ok(indexCode.includes("export * from './detector'"), 'src/turret/index.ts 应追加探测器导出');
  });

  it('在无 DOM 的 Node 环境可直接运行完整探测流程', () => {
    assert.equal(typeof (globalThis as { document?: unknown }).document, 'undefined');
    const platform = makePlatform();
    const targets = [
      makeTarget({ id: 'ally', side: 'player', x: 140, y: 100 }),
      makeTarget({ id: 'foe', side: 'enemy', x: 100, y: 150 }),
    ];
    const irFrame = stepDetector(createDetectorState(IR), IR, platform, targets, null, DT);
    const radarFrame = stepDetector(createDetectorState(RADAR), RADAR, platform, targets, null, DT);
    assert.ok(irFrame.contacts.length >= 1);
    assert.ok(radarFrame.contacts.length === 2);
  });
});
