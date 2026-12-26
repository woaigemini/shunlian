/**
 * 底盘双炮台接口布局与“一大一小”规则测试
 *
 * 验证用户规则：
 * - 原生接口为 2 个时，主副炮共用同一块专门的转动平台：纵向 x 相同（= 平台中心 x），主在左（-Y）、副在右（+Y）紧凑布置；
 * - 接口一大一小：主炮位大接口（大尺寸、高承载），副炮位小接口（小尺寸、低承载）；
 * - 桥接层与完整单位组装自动采用每炮位各自的质量上限。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  getChassisSlotCount,
  getChassisSlots,
  getRotatedTurretSlotPlacement,
  getTurretPlatformPlacement,
  getTurretSlotPlacement,
  SUB_INTERFACE_SIZE_SCALE,
  SUB_TURRET_MASS_RATIO,
} from '../src/chassis/mount';
import { MOBILITY_PROFILES } from '../src/chassis/mobility';
import { connectChassisTurrets } from '../src/bridge';
import {
  createDefaultUnitBlueprint,
  createSlotAssembly,
  slotToTurretSpecifics,
  assembleUnit,
} from '../src/unit/assembly';
import {
  evaluateTurret,
  evaluateTurretPlatform,
  turretDrivePower,
} from '../src/turret/traverse';
import {
  createVehicleSimState,
  stepVehicle,
  type HullDynamics,
  type TurretSlotDynamics,
} from '../src/controlDebug/vehicleSim';
import { createTankRuntime, turretPivotWorld } from '../src/game/sim';

describe('双炮台接口：同一转动平台、一大一小', () => {
  it('原生 1 接口底盘为单主接口，2 接口底盘提供主/副两个不同规格接口', () => {
    assert.equal(getChassisSlotCount('armored-car'), 1);
    assert.equal(getChassisSlotCount('light-tank'), 1);
    assert.equal(getChassisSlotCount('medium-tank'), 2);
    assert.equal(getChassisSlotCount('heavy-tank'), 2);

    const one = getChassisSlots('armored-car');
    assert.equal(one.length, 1);
    assert.equal(one[0]?.interfaceSize, 'large');
    assert.equal(one[0]?.sizeScale, 1);

    for (const p of ['medium-tank', 'heavy-tank'] as const) {
      const slots = getChassisSlots(p);
      assert.equal(slots.length, 2);
      const main = slots[0]!;
      const sub = slots[1]!;
      assert.equal(main.interfaceSize, 'large');
      assert.equal(sub.interfaceSize, 'small');
      assert.equal(main.sizeScale, 1);
      assert.equal(sub.sizeScale, SUB_INTERFACE_SIZE_SCALE);
      assert(sub.sizeScale < main.sizeScale, '副接口尺寸必须小于主接口');
      assert(sub.maxTurretMass < main.maxTurretMass, '副接口承载上限必须小于主接口');
      const expectedSub = Math.round(MOBILITY_PROFILES[p].maxTurretMass * SUB_TURRET_MASS_RATIO * 10) / 10;
      assert(Math.abs(sub.maxTurretMass - expectedSub) < 1e-9);
    }
  });

  it('双接口紧凑布置在同一转动平台上：纵向 x 相同、主在左副在右，均落在平台回转圆内', () => {
    const hullLen = 100;
    const hullWid = 80;
    const platform = getTurretPlatformPlacement(2, hullLen, hullWid);
    const main = getTurretSlotPlacement(0, 2, hullLen, hullWid);
    const sub = getTurretSlotPlacement(1, 2, hullLen, hullWid);

    // 主副接口共用平台回转中心线：纵向 x 完全相同
    assert.equal(main.x, sub.x, '同一转动平台上的两个接口纵向 x 必须一致');
    assert.equal(main.x, platform.x, '接口纵向 x 应与平台回转中心一致');
    assert.equal(platform.y, 0, '平台回转中心在车体中轴线上');
    assert(main.y < 0 && sub.y > 0, '主接口在左(-Y)、副接口在右(+Y)');
    assert(sub.y - main.y > hullWid * 0.3, '主副接口间距足够，不重叠');

    // 两接口座圈都落在转动平台半径内（各留 1.5 母版余量）
    const mainR = 13; // 主接口基准半径（与中/重坦主接口直径一致）
    const subR = mainR * SUB_INTERFACE_SIZE_SCALE;
    assert(Math.abs(main.y) + mainR + 1.5 <= platform.radius + 1e-9, '主接口座圈超出平台半径');
    assert(Math.abs(sub.y) + subR + 1.5 <= platform.radius + 1e-9, '副接口座圈超出平台半径');

    assert.equal(main.interfaceSize, 'large');
    assert.equal(sub.interfaceSize, 'small');
    assert(main.sizeScale > sub.sizeScale);
    assert.equal(main.overflow, false);
    assert.equal(sub.overflow, false);
  });

  it('转动平台位于车体中心：单接口平台与主接口同心，双接口平台居中承载主副接口', () => {
    const one = getTurretPlatformPlacement(1, 100, 60);
    const slot = getTurretSlotPlacement(0, 1, 100, 60);
    assert.equal(one.x, 0, '单接口平台位于车体中心 x = 0');
    assert.equal(one.y, 0);
    assert.equal(slot.x, one.x);
    assert.equal(slot.y, one.y);
    assert(one.radius > 0);

    const dual = getTurretPlatformPlacement(2, 100, 60);
    assert.equal(dual.x, 0, '双接口平台位于车体中心 x = 0');
    assert.equal(dual.y, 0);
    assert(dual.radius > one.radius, '双接口平台半径应更大');
  });

  it('桥接层按每炮位各自上限校验：重炮塔能装进大主接口，放进小副接口会判超重', () => {
    // 中坦主接口上限（基准） vs 副接口上限（一半）
    const mtSlots = getChassisSlots('medium-tank');
    const mainMax = mtSlots[0]!.maxTurretMass;
    const subMax = mtSlots[1]!.maxTurretMass;

    // 构造一枚质量恰好介于主、副上限之间的炮塔规格
    const midMass = (mainMax + subMax) / 2;
    const turret = {
      id: 'mid-turret',
      mass: midMass,
      inertiaFactor: 1,
      traverseFactor: 1,
      mountType: 'universal',
    };

    const conn = connectChassisTurrets(
      { coreSpec: 0.64, baseWeight: 10, armorThickness: 50, profile: 'medium-tank' },
      [turret, turret],
    );

    const s0 = conn.slots.find((s) => s.slotIndex === 0)!;
    const s1 = conn.slots.find((s) => s.slotIndex === 1)!;
    assert(Math.abs(s0.maxTurretMass - mainMax) < 1e-9);
    assert(Math.abs(s1.maxTurretMass - subMax) < 1e-9);
    assert.equal(s0.compatible, true, '同样质量的炮塔放进大主接口应合规');
    assert.equal(s1.compatible, false, '超过小副接口上限应判副炮位不兼容');
    assert(
      s1.turret !== null &&
      conn.issues.some((i) => i.code === 'TURRET_MASS_EXCEEDED' && i.slotIndex === 1),
      '超重错误应精确落在副炮位（slotIndex = 1）上',
    );
  });

  it('空副接口不计质量与超位；双接口均挂载轻武器时完整兼容', () => {
    const mainSpec = slotToTurretSpecifics(createSlotAssembly('machine-gun'));
    assert(mainSpec !== null);
    const conn = connectChassisTurrets(
      { coreSpec: 0.64, baseWeight: 10, armorThickness: 50, profile: 'medium-tank' },
      [mainSpec, mainSpec],
    );
    assert.equal(conn.compatible, true, '机枪小炮塔放进主/副接口都应兼容');
  });
});

describe('全部炮塔共用一块转动平台：共转角与平台方向机', () => {
  it('平台绕自身中心回转：主副安装座一起公转，超位接口不随平台转动', () => {
    const hullLen = 120;
    const hullWid = 62;
    const pf = getTurretPlatformPlacement(2, hullLen, hullWid);
    const main0 = getTurretSlotPlacement(0, 2, hullLen, hullWid);
    const main90 = getRotatedTurretSlotPlacement(0, 2, hullLen, hullWid, Math.PI / 2);
    const dx = main0.x - pf.x;
    const dy = main0.y - pf.y;
    // 绕平台中心旋转 90°：(dx, dy) → (-dy, dx)
    assert(Math.abs(main90.x - (pf.x - dy)) < 1e-9);
    assert(Math.abs(main90.y - (pf.y + dx)) < 1e-9);
    assert(Math.abs(Math.hypot(main90.x - pf.x, main90.y - pf.y) - Math.hypot(dx, dy)) < 1e-9);

    // 转满 360° 回到原位
    const back = getRotatedTurretSlotPlacement(0, 2, hullLen, hullWid, Math.PI * 2);
    assert(Math.abs(back.x - main0.x) < 1e-9 && Math.abs(back.y - main0.y) < 1e-9);

    // 主副安装座共用同一平台转角：相对平台中心的距离始终不变
    for (const slotIndex of [0, 1]) {
      const p0 = getTurretSlotPlacement(slotIndex, 2, hullLen, hullWid);
      const p1 = getRotatedTurretSlotPlacement(slotIndex, 2, hullLen, hullWid, 0.9);
      const r0 = Math.hypot(p0.x - pf.x, p0.y - pf.y);
      const r1 = Math.hypot(p1.x - pf.x, p1.y - pf.y);
      assert(Math.abs(r1 - r0) < 1e-9);
    }

    // 超位接口不在平台上：不随平台转动
    const ov0 = getTurretSlotPlacement(2, 2, hullLen, hullWid);
    const ov90 = getRotatedTurretSlotPlacement(2, 2, hullLen, hullWid, Math.PI / 2);
    assert(ov0.overflow);
    assert.equal(ov90.x, ov0.x);
    assert.equal(ov90.y, ov0.y);
  });

  it('平台方向机：单炮塔与单炮塔公式等价；多炮塔合并惯量与驱动功率', () => {
    const spec = { id: 'test', mass: 3.2, inertiaFactor: 1.25, traverseEfficiency: 0.9, traverseFactor: 1.1 };
    const single = evaluateTurretPlatform([{ power: 0.7, spec }]);
    const ref = evaluateTurret(0.7, spec);
    assert(Math.abs(single.inertia - ref.inertia) < 1e-12);
    assert(Math.abs(single.drivePower - ref.drivePower) < 1e-12);
    assert(Math.abs(single.maxTurnAcceleration - ref.maxTurnAcceleration) < 1e-12);
    assert(Math.abs(single.maxSpeed - ref.maxSpeed) < 1e-12);

    // 轻坦（1 炮塔）：组装出的平台方向机指标等于该炮塔自身指标
    const light = assembleUnit(createDefaultUnitBlueprint('light-tank'));
    assert(Math.abs(light.platform.maxTurnSpeed - light.slots[0].maxTurnSpeed) < 1e-12);
    assert(Math.abs(light.platform.maxTurnAcceleration - light.slots[0].maxTurnAcceleration) < 1e-12);

    // 中坦（主+副 2 炮塔）：平台惯量 = 两炮塔惯量之和，平台驱动功率 = 两炮塔方向机驱动功率之和
    const medium = assembleUnit(createDefaultUnitBlueprint('medium-tank'));
    const t0 = medium.connection.slots[0].turret!;
    const t1 = medium.connection.slots[1].turret!;
    assert(Math.abs(medium.platform.inertia - (t0.inertia + t1.inertia)) < 1e-9);
    const expectedDrive =
      turretDrivePower(t0.allocatedPower, t0.spec) + turretDrivePower(t1.allocatedPower, t1.spec);
    assert(Math.abs(medium.platform.drivePower - expectedDrive) < 1e-9);
    assert(medium.platform.maxTurnSpeed > 0 && Number.isFinite(medium.platform.maxTurnAcceleration));
  });

  it('stepVehicle：所有炮塔位共享同一平台转角与角速度（双炮位永远同步转动）', () => {
    const unit = assembleUnit(createDefaultUnitBlueprint('medium-tank'));
    const hull: HullDynamics = {
      maxSpeed: unit.summary.maxSpeed,
      maxReverseSpeed: unit.summary.maxSpeed * 0.65,
      launchAcceleration: unit.summary.launchAcceleration,
      maxTurnSpeed: unit.summary.maxTurnSpeed,
      maxTurnAcceleration: unit.summary.maxTurnAcceleration,
      hullAccelerationAt: (v) => unit.hullAccelerationAt(v),
      hullTurnAccelerationAt: (w) => unit.hullTurnAccelerationAt(w),
    };
    const platform: TurretSlotDynamics = {
      index: 0,
      maxTurnSpeed: unit.platform.maxTurnSpeed,
      maxTurnAcceleration: unit.platform.maxTurnAcceleration,
      turnAccelerationAt: (w) => unit.platform.turnAccelerationAt(w),
    };
    const state = createVehicleSimState(5, 9, [0, 1]);
    for (let i = 0; i < 60; i += 1) {
      stepVehicle(state, {
        dt: 1 / 60,
        hullMode: 'wasd',
        turretMode: 'keys',
        hull,
        turretSlots: [platform],
        platform,
        trackGauge: 1.5,
        chassisIntent: { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 },
        turretKeyTurn: 1,
        mouseAim: null,
        turretPivot: () => ({ x: 5, y: 9 }),
        bounds: { minX: 0, maxX: 28, minY: 0, maxY: 18 },
        obstacles: [],
        hullRadius: 0.8,
      });
    }
    assert(state.turrets[0]!.angle > 0.05, '共用平台应向右转起来');
    assert.equal(state.turrets[1]!.angle, state.turrets[0]!.angle, '两个炮位必须共用同一平台转角');
    assert.equal(state.turrets[1]!.omega, state.turrets[0]!.omega, '两个炮位必须共用同一平台角速度');
  });

  it('炮塔枢轴随平台绕平台中心公转（整合版 turretPivotWorld）', () => {
    const tank = createTankRuntime('player', createDefaultUnitBlueprint('medium-tank'));
    const sim = createVehicleSimState(10, 10, tank.turrets.map((t) => t.slotIndex));
    sim.hullAngle = 0;
    const pf = tank.model.platform;
    const cpm = tank.cellsPerMaster;
    const platformWorld = { x: 10 + pf.x * cpm, y: 10 + pf.y * cpm };
    const turret = tank.turrets[0]!;
    const r0 = Math.hypot(turret.localX - pf.x, turret.localY - pf.y);

    // 平台与车体同向（相对转角 0）：枢轴在安装座初始位置
    sim.turrets[0]!.angle = 0;
    sim.turrets[1]!.angle = 0;
    const p0 = turretPivotWorld(tank, sim, 0);
    assert(Math.abs(Math.hypot(p0.x - platformWorld.x, p0.y - platformWorld.y) - r0 * cpm) < 1e-9);

    // 平台相对车体转 90°：安装座绕平台中心公转到 (+r, 0) 方向
    sim.turrets[0]!.angle = Math.PI / 2;
    sim.turrets[1]!.angle = Math.PI / 2;
    const p90 = turretPivotWorld(tank, sim, 0);
    assert(Math.abs(p90.x - (platformWorld.x + r0 * cpm)) < 1e-9);
    assert(Math.abs(p90.y - platformWorld.y) < 1e-9);
  });
});
