/**
 * 探测器独立耐久度、被打掉与核心 / 质量代价测试
 *
 * 验证目标：
 * 1. 耐久标定：红外 HP 60 / DEF 40 / 受弹半径 0.28 格；雷达 HP 100 / DEF 40 / 受弹半径 0.36 格；
 *    雷达更大更耐打但更容易被命中；耐久远低于坦克车体与基地；
 * 2. 武器击毁阈值（复用武器域 evaluateHit / evaluateKill，与打坦克 / 基地 / 墙同口径）：
 *    机枪 3 / 5 发（0.2s / 0.4s）、轻炮 1 / 2 发（0 / 1.0s）、标准炮与重炮 1 发；
 *    超出有效射程后随距离衰减；自定义 DEF 生效；弹药失效（超最大飞行距离）不造成伤害；
 * 3. 受弹判定：以转盘中心为圆心、hitRadius 为半径的独立受弹圆；炮弹线段求交；被打掉后不再拦截炮弹；
 * 4. 伤害结算：applyDetectorDamage / applyWeaponHitToDetector 扣血、溢出伤害截断到剩余 HP、归零即打掉、
 *    已打掉后不再受伤；
 * 5. 被打掉后的影响：立即停止探测（接触清空、光束 / 圆波停止、不再重新捕获）；
 *    从转盘脱落（质量 / 惯量 / 核心功耗卸除，转盘与整车回到未装探测器基准）；
 * 6. 特异性对耐久字段的支持：默认值、非法值清洗、受弹半径上限 0.85 格、预设与 JSON 往返保留；
 * 7. 核心消耗与一点点质量在桥接 / 单位组装汇总中显式体现（detectorPowerDraw / detectorMass）。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DETECTOR_HIT_RADIUS_LIMIT,
  DETECTOR_PRESETS,
  INFRARED_DETECTOR_SPEC,
  RADAR_DETECTOR_SPEC,
  applyDetectorDamage,
  applyWeaponHitToDetector,
  createDetectorState,
  detectorKillEvaluation,
  detectorOperationalSpec,
  evaluatePlatformWithDetector,
  evaluateWeaponAgainstDetector,
  isDetectorOperational,
  resolveDetectorShellHit,
  resolveDetectorSpec,
  segmentDetectorT,
  stepDetector as stepDetectorCore,
  type DetectorPlatform,
  type DetectorTarget,
} from '../src/turret';
import type { PlatformTurretDrive } from '../src/turret/traverse';
import { connectChassisDetector, connectChassisTurrets, type ChassisAssemblyInput } from '../src/bridge';
import {
  assembleUnit,
  createDefaultUnitBlueprint,
  normalizeDetectorSpecifics,
  parseUnitBlueprint,
  slotToTurretSpecifics,
  type UnitBlueprint,
} from '../src/unit';
import { WEAPON_CATALOG } from '../src/weapons/catalog';
import { evaluateHit, evaluateKill, maxFlightDistance } from '../src/weapons/formulas';

import { near } from './helpers/common';
const IR = INFRARED_DETECTOR_SPEC;
const RADAR = RADAR_DETECTOR_SPEC;
const MG = WEAPON_CATALOG['machine-gun'];
const LIGHT = WEAPON_CATALOG['light-cannon'];
const STANDARD = WEAPON_CATALOG['standard-cannon'];
const HEAVY = WEAPON_CATALOG['heavy-cannon'];
const DT = 1 / 60;

/** 本文件测试耐久 / 击毁机制：默认按住探测器按键（按键系统与冷却见 detectorKey.test.ts） */
const stepDetector = (
  state: Parameters<typeof stepDetectorCore>[0],
  spec: Parameters<typeof stepDetectorCore>[1],
  platform: Parameters<typeof stepDetectorCore>[2],
  targets: Parameters<typeof stepDetectorCore>[3],
  map: Parameters<typeof stepDetectorCore>[4],
  dt: Parameters<typeof stepDetectorCore>[5],
) => stepDetectorCore(state, spec, platform, targets, map, dt, true);

function makePlatform(overrides: Partial<DetectorPlatform> = {}): DetectorPlatform {
  return { x: 100, y: 100, angle: 0, ownerSide: 'player', ...overrides };
}

function makeTarget(overrides: Partial<DetectorTarget> & { id: string; x: number; y: number }): DetectorTarget {
  return { side: 'enemy', heading: 0, alive: true, ...overrides };
}

function defaultRig(profile: 'armored-car' | 'light-tank' | 'medium-tank' | 'heavy-tank'): {
  input: ChassisAssemblyInput;
  turretSpecs: ReturnType<typeof slotToTurretSpecifics>[];
} {
  const bp = createDefaultUnitBlueprint(profile);
  return {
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

/* ───────────────────────── 1. 耐久标定与击毁阈值 ───────────────────────── */

describe('1. 探测器独立耐久度标定与武器击毁阈值', () => {
  it('红外 HP 60 / DEF 40 / 受弹半径 0.28 格；雷达 HP 100 / DEF 40 / 受弹半径 0.36 格；远低于车体与基地', () => {
    assert.equal(IR.maxHp, 60);
    assert.equal(IR.defense, 40);
    assert.equal(IR.hitRadius, 0.28);
    assert.equal(RADAR.maxHp, 100);
    assert.equal(RADAR.defense, 40);
    assert.equal(RADAR.hitRadius, 0.36);
    assert.ok(RADAR.maxHp > IR.maxHp, '雷达更大更耐打');
    assert.ok(RADAR.hitRadius > IR.hitRadius, '雷达受弹面积更大、更容易被命中');
    assert.ok(IR.hitRadius < 0.85 && RADAR.hitRadius < 0.85, '受弹圆应小于车体命中判定半径 0.85 格');
    assert.equal(DETECTOR_HIT_RADIUS_LIMIT, 0.85);
    // 对比既有耐久尺度：坦克 800–1500、基地 6000、砖墙等墙体按 DEF/HP 结算
    assert.ok(RADAR.maxHp < 800 * 0.2, '探测器耐久远低于最轻的坦克车体（装甲车 800）');
    assert.ok(RADAR.defense < 72, '外露器件防御低于装甲车默认 DEF 72');
    // 一点点质量 + 消耗核心：数值保持很小
    assert.ok(IR.mass <= 0.1 && RADAR.mass <= 0.25);
    assert.ok(IR.powerDraw <= 0.015 && RADAR.powerDraw <= 0.03);
  });

  it('0 距离满穿击毁阈值：机枪 3 / 5 发、轻炮 1 / 2 发、标准炮与重炮 1 发', () => {
    const mgIr = detectorKillEvaluation(MG, IR, 0);
    assert.equal(mgIr.shots, 3);
    near(mgIr.damagePerShot, 20, 1e-12);
    near(mgIr.timeToKill, 0.2, 1e-12, '机枪 3 发间隔 0.1s → 0.2s');

    const mgRadar = detectorKillEvaluation(MG, RADAR, 0);
    assert.equal(mgRadar.shots, 5);
    near(mgRadar.timeToKill, 0.4, 1e-12);

    const lightIr = detectorKillEvaluation(LIGHT, IR, 0);
    assert.equal(lightIr.shots, 1);
    near(lightIr.damagePerShot, 95, 1e-12);
    assert.equal(lightIr.timeToKill, 0, '轻炮 1 发打掉红外');

    const lightRadar = detectorKillEvaluation(LIGHT, RADAR, 0);
    assert.equal(lightRadar.shots, 2);
    near(lightRadar.timeToKill, 0.85, 1e-12, '雷达需 2 发轻炮，间隔 0.85s');

    for (const weapon of [STANDARD, HEAVY]) {
      assert.equal(detectorKillEvaluation(weapon, IR, 0).shots, 1, `${weapon.name} 1 发打掉红外`);
      assert.equal(detectorKillEvaluation(weapon, RADAR, 0).shots, 1, `${weapon.name} 1 发打掉雷达`);
    }
  });

  it('与武器域公式完全一致（evaluateHit / evaluateKill 复算），且超距衰减后更难打掉', () => {
    for (const weapon of [MG, LIGHT, STANDARD, HEAVY]) {
      for (const spec of [IR, RADAR]) {
        for (const distance of [0, 5, 14, 22, 40]) {
          const got = detectorKillEvaluation(weapon, spec, distance);
          const expected = evaluateKill(weapon, spec.defense, { distance, targetHp: spec.maxHp });
          assert.deepEqual(got, expected);
          const hit = evaluateWeaponAgainstDetector(weapon, spec, distance);
          assert.deepEqual(hit, evaluateHit(weapon, spec.defense, { distance }));
        }
      }
    }

    // 机枪 20 格外：距离衰减 + 穿深效率折减 → 单发约 2.14，需 29 发才能打掉红外
    const mgFarHit = evaluateWeaponAgainstDetector(MG, IR, 20);
    near(mgFarHit.damage, 20 * 0.25 * ((105 * 0.25 / 40 - 0.4) / 0.6), 1e-12);
    assert.equal(detectorKillEvaluation(MG, IR, 20).shots, 29);
    assert.equal(detectorKillEvaluation(MG, RADAR, 20).shots, 47);

    // 轻炮 26 格外：单发约 23.75，红外 3 发、雷达 5 发
    const lightFarHit = evaluateWeaponAgainstDetector(LIGHT, IR, 26);
    near(lightFarHit.damage, 95 * 0.25 * ((160 * 0.25 / 40 - 0.4) / 0.6), 1e-12);
    assert.equal(detectorKillEvaluation(LIGHT, IR, 26).shots, 3);
    assert.equal(detectorKillEvaluation(LIGHT, RADAR, 26).shots, 5);

    // 标准炮 34 格外：单发 60，红外 1 发、雷达 2 发（换弹时间按当前标准炮装填值）
    assert.equal(detectorKillEvaluation(STANDARD, IR, 34).shots, 1);
    const stdFarRadar = detectorKillEvaluation(STANDARD, RADAR, 34);
    assert.equal(stdFarRadar.shots, 2);
    near(stdFarRadar.timeToKill, STANDARD.reloadTime, 1e-12);
  });

  it('自定义 DEF 生效：高防御探测器可让机枪几乎打不动，重炮仍可击穿', () => {
    const armoredIr = resolveDetectorSpec({ id: 'armored-ir', kind: 'infrared', defense: 200, maxHp: 80 });
    const mgHit = evaluateWeaponAgainstDetector(MG, armoredIr, 0);
    assert.equal(mgHit.penetrationLevel, 'partial');
    near(mgHit.damage, 20 * ((105 / 200 - 0.4) / 0.6), 1e-12);
    assert.equal(detectorKillEvaluation(MG, armoredIr, 0).shots, 20, '高 DEF 下机枪需 20 发命中');
    assert.equal(detectorKillEvaluation(HEAVY, armoredIr, 0).shots, 1, '重炮 330 穿深仍满穿 1 发打掉');
  });
});

/* ───────────────────────── 2. 受弹判定与伤害结算 ───────────────────────── */

describe('2. 受弹判定（转盘中心受弹圆）与伤害结算', () => {
  it('炮弹线段与受弹圆求交：命中 / 擦过 / 未到达 / 起点在圆内 / 随转盘朝向无关（圆心在转盘中心）', () => {
    const platform = makePlatform({ angle: 0.7 });
    const irState = createDetectorState(IR);
    const radarState = createDetectorState(RADAR);

    // 穿过转盘中心：线段从 x=90 飞向 x=110，在 x = 100 − 0.28 = 99.72 处进入受弹圆（t = 0.486）
    const center = resolveDetectorShellHit(platform, IR, irState, 90, 100, 110, 100);
    assert.ok(center);
    near(center.t, (10 - IR.hitRadius) / 20, 1e-12);
    near(center.x, 100 - IR.hitRadius, 1e-12);
    near(center.y, 100, 1e-12);

    // 偏移 0.2 格：红外（0.28）与雷达（0.36）都命中
    assert.ok(resolveDetectorShellHit(platform, IR, irState, 90, 100.2, 110, 100.2));
    assert.ok(resolveDetectorShellHit(platform, RADAR, radarState, 90, 100.2, 110, 100.2));
    // 偏移 0.3 格：超出红外 0.28 → 擦过；雷达 0.36 → 命中
    assert.equal(resolveDetectorShellHit(platform, IR, irState, 90, 100.3, 110, 100.3), null);
    assert.ok(resolveDetectorShellHit(platform, RADAR, radarState, 90, 100.3, 110, 100.3));
    // 偏移 0.4 格：两者都擦过
    assert.equal(resolveDetectorShellHit(platform, IR, irState, 90, 100.4, 110, 100.4), null);
    assert.equal(resolveDetectorShellHit(platform, RADAR, radarState, 90, 100.4, 110, 100.4), null);

    // 线段未到达受弹圆 / 远端远离：不命中
    assert.equal(resolveDetectorShellHit(platform, IR, irState, 90, 100, 99, 100), null);
    assert.equal(resolveDetectorShellHit(platform, IR, irState, 10, 10, 20, 10), null);
    // 起点在圆内：t = 0
    const inside = resolveDetectorShellHit(platform, IR, irState, 100.1, 100, 110, 100);
    assert.ok(inside);
    assert.equal(inside.t, 0);

    // 受弹圆以转盘中心为圆心：转盘朝向不同不影响命中结果
    for (const angle of [0, 1.2, -2.4, Math.PI]) {
      const hit = resolveDetectorShellHit(makePlatform({ angle }), IR, irState, 90, 100.2, 110, 100.2);
      assert.ok(hit, `转盘朝向 ${angle} 时受弹圆位置不变`);
      near(hit.t, resolveDetectorShellHit(platform, IR, irState, 90, 100.2, 110, 100.2)!.t, 1e-12);
    }

    // 受弹半径为 0 的自定义规格：不拦截炮弹
    const zeroRadius = resolveDetectorSpec({ id: 'zero', kind: 'infrared', hitRadius: 0 });
    assert.equal(segmentDetectorT(platform, zeroRadius, irState, 90, 100, 110, 100), null);
  });

  it('伤害结算：扣血、溢出伤害截断到剩余 HP、归零即打掉、打掉后不再受伤', () => {
    const state = createDetectorState(IR);
    assert.equal(state.hp, 60);
    assert.equal(state.maxHp, 60);
    assert.equal(state.destroyed, false);
    assert.equal(isDetectorOperational(state), true);
    assert.equal(detectorOperationalSpec(state, IR), IR);

    // 机枪 1 发：20 伤害
    const h1 = applyWeaponHitToDetector(state, IR, MG, 0);
    assert.equal(h1.hpBefore, 60);
    assert.equal(h1.hpAfter, 40);
    assert.equal(h1.damageTaken, 20);
    assert.equal(h1.destroyedNow, false);
    assert.equal(h1.destroyed, false);
    assert.equal(h1.hit.penetrationLevel, 'full');
    assert.equal(h1.hit.damage, 20);
    assert.equal(h1.hit.targetDefense, 40);

    applyWeaponHitToDetector(state, IR, MG, 0);
    assert.equal(state.hp, 20);

    const h3 = applyWeaponHitToDetector(state, IR, MG, 0);
    assert.equal(h3.hpBefore, 20);
    assert.equal(h3.hpAfter, 0);
    assert.equal(h3.damageTaken, 20);
    assert.equal(h3.destroyedNow, true);
    assert.equal(h3.destroyed, true);
    assert.equal(state.destroyed, true);
    assert.equal(isDetectorOperational(state), false);
    assert.equal(detectorOperationalSpec(state, IR), null);

    // 已打掉后再命中：不再受伤、不重复触发 destroyedNow
    const h4 = applyWeaponHitToDetector(state, IR, HEAVY, 0);
    assert.equal(h4.hpBefore, 0);
    assert.equal(h4.hpAfter, 0);
    assert.equal(h4.damageTaken, 0);
    assert.equal(h4.destroyedNow, false);
    assert.equal(h4.destroyed, true);

    // 雷达：轻炮 1 发 95 伤害打剩 5 HP，第 2 发只扣剩余 5 HP（溢出截断）
    const radarState = createDetectorState(RADAR);
    const r1 = applyWeaponHitToDetector(radarState, RADAR, LIGHT, 0);
    assert.equal(r1.hpAfter, 5);
    assert.equal(r1.damageTaken, 95);
    assert.equal(r1.destroyedNow, false);
    const r2 = applyWeaponHitToDetector(radarState, RADAR, LIGHT, 0);
    assert.equal(r2.hpBefore, 5);
    assert.equal(r2.hpAfter, 0);
    assert.equal(r2.damageTaken, 5);
    assert.equal(r2.destroyedNow, true);

    // 标准炮 1 发 240 伤害打 100 HP 雷达：伤害截断为 100
    const radar2 = createDetectorState(RADAR);
    const s1 = applyWeaponHitToDetector(radar2, RADAR, STANDARD, 0);
    assert.equal(s1.hpAfter, 0);
    assert.equal(s1.damageTaken, 100);
    assert.equal(s1.destroyedNow, true);

    // 距离衰减与弹药失效：机枪 20 格伤害约 2.14；超过最大飞行距离的炮弹 0 伤害
    const farState = createDetectorState(IR);
    const far = applyWeaponHitToDetector(farState, IR, MG, 20);
    near(far.damageTaken, 2.1354166666666665, 1e-9);
    near(farState.hp, 57.86458333333333, 1e-9);

    const expiredState = createDetectorState(IR);
    const expired = applyWeaponHitToDetector(expiredState, IR, STANDARD, maxFlightDistance(STANDARD) + 1);
    assert.equal(expired.hit.active, false);
    assert.equal(expired.hit.penetrationLevel, 'expired');
    assert.equal(expired.damageTaken, 0);
    assert.equal(expiredState.hp, 60);
    assert.equal(expiredState.destroyed, false);

    // 纯伤害接口：负值 / NaN 视为 0；超大伤害正常击毁
    const pureState = createDetectorState(IR);
    assert.equal(applyDetectorDamage(pureState, -100).damageTaken, 0);
    assert.equal(applyDetectorDamage(pureState, Number.NaN).damageTaken, 0);
    assert.equal(pureState.hp, 60);
    const killed = applyDetectorDamage(pureState, 999);
    assert.equal(killed.damageTaken, 60);
    assert.equal(killed.destroyedNow, true);
  });

  it('被打掉后受弹圆不再拦截炮弹（后续炮弹直接结算到车体）', () => {
    const platform = makePlatform();
    const state = createDetectorState(RADAR);
    assert.ok(segmentDetectorT(platform, RADAR, state, 90, 100, 110, 100) !== null);
    applyWeaponHitToDetector(state, RADAR, STANDARD, 0);
    assert.equal(state.destroyed, true);
    assert.equal(segmentDetectorT(platform, RADAR, state, 90, 100, 110, 100), null);
    assert.equal(resolveDetectorShellHit(platform, RADAR, state, 90, 100, 110, 100), null);
  });
});

/* ───────────────────────── 3. 被打掉后的影响 ───────────────────────── */

describe('3. 被打掉后的影响：停止探测、接触清空、从转盘脱落（卸除质量 / 惯量 / 核心功耗）', () => {
  it('红外被打掉：立即停止扫描、接触清空、光束消失，之后不再重新捕获目标', () => {
    const state = createDetectorState(IR);
    const platform = makePlatform();
    const target = makeTarget({ id: 'e', x: 150, y: 100 });
    const f1 = stepDetector(state, IR, platform, [target], null, DT);
    assert.equal(f1.contacts.length, 1);
    assert.ok(f1.beam);

    const outcome = applyWeaponHitToDetector(state, IR, STANDARD, 0);
    assert.equal(outcome.destroyedNow, true);
    assert.equal(state.tracks.size, 0, '击毁瞬间接触清空');

    const f2 = stepDetector(state, IR, platform, [target], null, DT);
    assert.equal(f2.contacts.length, 0);
    assert.equal(f2.beam, null, '被打掉后不再有光束');
    assert.equal(f2.wave, null);
    near(f2.time, 2 * DT, 1e-12, '时钟仍随步进推进');
    assert.equal(state.tracks.size, 0);

    const f3 = stepDetector(state, IR, platform, [target], null, 1.5);
    assert.equal(f3.contacts.length, 0, '之后不再重新捕获目标');
    assert.equal(f3.beam, null);
    assert.ok(f3.time > 1.5);

    // dt ≤ 0 也只返回空帧
    const f4 = stepDetector(state, IR, platform, [target], null, 0);
    assert.equal(f4.contacts.length, 0);
    assert.equal(f4.beam, null);
  });

  it('雷达被打掉：立即停止圆波辐射、圆点清空、待定回波清空，之后不再重新捕获', () => {
    const state = createDetectorState(RADAR);
    const platform = makePlatform();
    const target = makeTarget({ id: 'e', x: 150, y: 100 });
    const f1 = stepDetector(state, RADAR, platform, [target], null, 0.5);
    assert.equal(f1.contacts.length, 1);
    assert.ok(f1.wave);

    applyWeaponHitToDetector(state, RADAR, LIGHT, 0);
    assert.equal(state.destroyed, false, '第 1 发轻炮打剩 5 HP，仍可工作');
    const fMid = stepDetector(state, RADAR, platform, [target], null, 0.1);
    assert.equal(fMid.contacts.length, 1);

    const killed = applyWeaponHitToDetector(state, RADAR, LIGHT, 0);
    assert.equal(killed.destroyedNow, true);
    assert.equal(state.tracks.size, 0);
    assert.equal(state.kind === 'radar' ? state.pending.length : -1, 0);

    const f2 = stepDetector(state, RADAR, platform, [target], null, DT);
    assert.equal(f2.contacts.length, 0);
    assert.equal(f2.wave, null, '被打掉后不再有圆波');
    assert.equal(f2.beam, null);

    const f3 = stepDetector(state, RADAR, platform, [target], null, 3.0);
    assert.equal(f3.contacts.length, 0);
    assert.equal(f3.wave, null);
  });

  it('耐久上限为 0 的探测器创建即处于被打掉状态：不扫描、不拦截炮弹', () => {
    const fragile = resolveDetectorSpec({ id: 'zero-hp', kind: 'radar', maxHp: 0 });
    const state = createDetectorState(fragile);
    assert.equal(state.maxHp, 0);
    assert.equal(state.hp, 0);
    assert.equal(state.destroyed, true);
    assert.equal(isDetectorOperational(state), false);
    const platform = makePlatform();
    const frame = stepDetector(state, fragile, platform, [makeTarget({ id: 'e', x: 130, y: 100 })], null, DT);
    assert.equal(frame.contacts.length, 0);
    assert.equal(frame.wave, null);
    assert.equal(resolveDetectorShellHit(platform, fragile, state, 90, 100, 110, 100), null);
  });

  it('被打掉即从转盘脱落：有效规格变 null → 平台回到基准（核心功耗 0、惯量 0、转速回升）；整车压重同样减去探测器质量', () => {
    const { input, turretSpecs } = defaultRig('medium-tank');
    const baseConn = connectChassisTurrets(input, turretSpecs, { turretPowerShare: 1 });
    const drives: PlatformTurretDrive[] = baseConn.slots
      .filter((s) => s.turret !== null)
      .map((s) => ({ power: s.allocatedPower, spec: s.turret!.spec }));
    const baseEval = evaluatePlatformWithDetector(drives, null);

    const state = createDetectorState(RADAR);
    // 完好：消耗核心 0.025 PU、增加惯量 0.168、平台变慢
    const aliveSpec = detectorOperationalSpec(state, RADAR);
    assert.equal(aliveSpec, RADAR);
    const aliveEval = evaluatePlatformWithDetector(drives, aliveSpec);
    near(aliveEval.powerDraw, 0.025, 1e-12);
    near(aliveEval.remainingInputPower, aliveEval.inputPower - 0.025, 1e-12);
    near(aliveEval.detectorInertia, 0.168, 1e-12);
    assert.ok(aliveEval.withDetector.maxSpeedDeg < baseEval.base.maxSpeedDeg);

    // 被打掉：从转盘脱落 → 核心功耗 / 惯量 / 质量全部卸除，平台回到基准
    applyWeaponHitToDetector(state, RADAR, STANDARD, 0);
    assert.equal(state.destroyed, true);
    const deadSpec = detectorOperationalSpec(state, RADAR);
    assert.equal(deadSpec, null);
    const deadEval = evaluatePlatformWithDetector(drives, deadSpec);
    assert.equal(deadEval.powerDraw, 0, '被打掉后不再消耗核心');
    assert.equal(deadEval.detectorInertia, 0);
    near(deadEval.remainingInputPower, deadEval.inputPower, 1e-12);
    near(deadEval.withDetector.maxSpeedDeg, baseEval.base.maxSpeedDeg, 1e-12, '转盘转速回到未装探测器基准');
    near(deadEval.withDetector.drivePower, baseEval.base.drivePower, 1e-12);
    near(deadEval.withDetector.inertia, baseEval.base.inertia, 1e-12);

    // 整车压重：完好时 +0.2t；被打掉后以未装探测器连接（detectorSpec = null）重算，总重回到基准
    const aliveConn = connectChassisDetector(input, turretSpecs, RADAR, { turretPowerShare: 1 });
    const deadConn = connectChassisDetector(input, turretSpecs, deadSpec, { turretPowerShare: 1 });
    near(aliveConn.hull.totalWeight, baseConn.hull.totalWeight + 0.2, 1e-12);
    near(deadConn.hull.totalWeight, baseConn.hull.totalWeight, 1e-12);
    near(deadConn.hull.maxSpeed, baseConn.hull.maxSpeed, 1e-12);
    near(deadConn.platform.maxSpeedDeg, baseConn.platform.maxSpeedDeg, 1e-12);
    near(aliveConn.combined.detectorPowerDraw, 0.025, 1e-12);
    assert.equal(deadConn.combined.detectorPowerDraw, 0);
    assert.equal(deadConn.combined.detectorMass, 0);
    assert.equal(deadConn.detector, null);
  });
});

/* ───────────────────────── 4. 特异性与单位组装对耐久 / 核心消耗的承载 ───────────────────────── */

describe('4. 特异性与单位组装：耐久字段、核心功耗与一点点质量', () => {
  it('resolveDetectorSpec：耐久 / 防御 / 受弹半径缺省回退基准，非法值清洗，受弹半径上限 0.85 格', () => {
    const ir = resolveDetectorSpec({ id: 'ir', kind: 'infrared' });
    assert.equal(ir.maxHp, 60);
    assert.equal(ir.defense, 40);
    assert.equal(ir.hitRadius, 0.28);
    const radar = resolveDetectorSpec({ id: 'rd', kind: 'radar' });
    assert.equal(radar.maxHp, 100);
    assert.equal(radar.defense, 40);
    assert.equal(radar.hitRadius, 0.36);

    const dirty = resolveDetectorSpec({
      id: 'dirty',
      kind: 'infrared',
      maxHp: -10,
      defense: -5,
      hitRadius: 5,
    });
    assert.equal(dirty.maxHp, 0);
    assert.equal(dirty.defense, 0);
    assert.equal(dirty.hitRadius, DETECTOR_HIT_RADIUS_LIMIT, '受弹半径不得超过车体命中判定半径 0.85 格');

    const negativeRadius = resolveDetectorSpec({ id: 'neg', kind: 'radar', hitRadius: -1, maxHp: Number.NaN });
    assert.equal(negativeRadius.hitRadius, 0);
    assert.equal(negativeRadius.maxHp, 100, 'NaN 回退基准 HP');

    const custom = resolveDetectorSpec({ id: 'tough', kind: 'radar', maxHp: 180, defense: 90, hitRadius: 0.4 });
    assert.equal(custom.maxHp, 180);
    assert.equal(custom.defense, 90);
    assert.equal(custom.hitRadius, 0.4);

    // 预设同样携带耐久字段
    assert.equal(DETECTOR_PRESETS['infrared-standard']?.maxHp, 60);
    assert.equal(DETECTOR_PRESETS['infrared-standard']?.defense, 40);
    assert.equal(DETECTOR_PRESETS['infrared-standard']?.hitRadius, 0.28);
    assert.equal(DETECTOR_PRESETS['radar-standard']?.maxHp, 100);
    assert.equal(DETECTOR_PRESETS['radar-standard']?.defense, 40);
    assert.equal(DETECTOR_PRESETS['radar-standard']?.hitRadius, 0.36);
  });

  it('单位组装：探测器耐久字段随蓝图保留与 JSON 往返；summary 显式给出 detectorMass 与 detectorPowerDraw', () => {
    const bp = createDefaultUnitBlueprint('medium-tank');
    const baseUnit = assembleUnit(bp);
    assert.equal(baseUnit.summary.detectorMass, 0);
    assert.equal(baseUnit.summary.detectorPowerDraw, 0);

    const radarBp: UnitBlueprint = {
      ...bp,
      detector: { id: 'rd-custom', kind: 'radar', maxHp: 150, defense: 60, hitRadius: 0.4 },
    };
    const unit = assembleUnit(radarBp);
    assert.ok(unit.detector);
    assert.equal(unit.detector.spec.maxHp, 150);
    assert.equal(unit.detector.spec.defense, 60);
    assert.equal(unit.detector.spec.hitRadius, 0.4);
    near(unit.summary.detectorMass, 0.2, 1e-12, '一点点质量');
    near(unit.summary.detectorPowerDraw, 0.025, 1e-12, '消耗核心功率');
    assert.equal(unit.summary.detectorPowerDraw, unit.detector.powerDraw);
    assert.ok(unit.summary.detectorMass < unit.summary.totalTurretMass * 0.1, '探测器质量远小于炮塔质量');
    near(unit.summary.totalCombatWeight, baseUnit.summary.totalCombatWeight + 0.2, 1e-12);

    // JSON 往返保留耐久字段
    const roundTripped = parseUnitBlueprint(JSON.parse(JSON.stringify(radarBp)));
    assert.equal(roundTripped.detector?.maxHp, 150);
    assert.equal(roundTripped.detector?.defense, 60);
    assert.equal(roundTripped.detector?.hitRadius, 0.4);
    assert.deepEqual(assembleUnit(roundTripped).summary, unit.summary);

    // 规范化：缺省耐久字段自动补齐
    const normalized = normalizeDetectorSpecifics({ kind: 'infrared' });
    assert.ok(normalized);
    assert.equal(normalized.maxHp, 60);
    assert.equal(normalized.defense, 40);
    assert.equal(normalized.hitRadius, 0.28);

    // 默认红外部件同样在组装汇总里体现核心功耗与质量
    const irUnit = assembleUnit({ ...bp, detector: DETECTOR_PRESETS['infrared-standard']! });
    near(irUnit.summary.detectorMass, 0.08, 1e-12);
    near(irUnit.summary.detectorPowerDraw, 0.01, 1e-12);
    assert.ok(irUnit.summary.detectorPowerDraw < unit.summary.detectorPowerDraw);
    assert.ok(irUnit.summary.detectorMass < unit.summary.detectorMass);
  });
});
