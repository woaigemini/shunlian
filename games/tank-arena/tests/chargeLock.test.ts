/**
 * 蓄力锁定（探测器 → 蓄力自瞄）与星目标探测测试
 *
 * 覆盖：
 * - 蓄力锁定规则标定：红外 0.5s 新鲜窗口 / 无 IFF；雷达 1.0s（= 1 个脉冲周期）/ 只锁 enemy；
 * - selectChargeLock 纯逻辑：只锁车辆、星 / 基地永不参与、雷达绝不锁友军 / 中立、过旧接触失效、
 *   多目标选最近、同距选更新；
 * - 探测器层星语义：红外扫到星 = targetClass 'star' + iff 'unknown'；雷达扫到星 = 'star' + iff 'neutral'；
 *   星不影响同场车辆的敌我识别；
 * - GameSim 实战链路：红外精确锁定点 = 敌方真实坐标；雷达全向锁定可把蓄力瞄准从反方向拉回敌方；
 *   星道具进入探测器接触列表且为 neutral；
 * - 模块边界：chargeLock.ts 纯逻辑、只依赖 ./detector，不引用渲染 / DOM / GameSim。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  CHARGE_LOCK_RULES,
  INFRARED_DETECTOR_SPEC,
  RADAR_DETECTOR_SPEC,
  createDetectorState,
  selectChargeLock,
  stepDetector,
  type DetectorContact,
  type DetectorFrame,
  type DetectorPlatform,
  type DetectorTarget,
  type InfraredContact,
  type RadarContact,
} from '../src/turret';
import { GameSim, type StepInput } from '../src/game/sim';
import { createEmptyMap } from '../src/mapModel';
import { createDefaultUnitBlueprint, createSlotAssembly, type UnitBlueprint } from '../src/unit';
import { enemyLight } from './helpers/common';

const DT = 1 / 60;
const NO_INTENT = { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 };

function wrap(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r <= -Math.PI) r += Math.PI * 2;
  return r;
}

function makePlatform(overrides: Partial<DetectorPlatform> = {}): DetectorPlatform {
  return { x: 100, y: 100, angle: 0, ownerSide: 'player', ...overrides };
}

function makeTarget(overrides: Partial<DetectorTarget> & { id: string; x: number; y: number }): DetectorTarget {
  return { side: 'enemy', heading: 0, alive: true, ...overrides };
}

function makeInfraredContact(overrides: Partial<InfraredContact> = {}): InfraredContact {
  return {
    detectorId: 'infrared-detector',
    kind: 'infrared',
    trackId: 'infrared-1',
    targetClass: 'vehicle',
    iff: 'unknown',
    x: 140,
    y: 100,
    azimuth: 0,
    distance: 40,
    errorRadius: 0,
    approx: false,
    targetHeading: 0,
    targetTurretHeading: null,
    firstDetectedAt: 0,
    detectedAt: 0,
    expiresAt: 10,
    ...overrides,
  };
}

function makeRadarContact(overrides: Partial<RadarContact> = {}): RadarContact {
  return {
    detectorId: 'radar-detector',
    kind: 'radar',
    trackId: 'radar-1',
    targetClass: 'vehicle',
    iff: 'enemy',
    x: 140,
    y: 100,
    azimuth: 0,
    distance: 40,
    errorRadius: 2,
    approx: true,
    pulseIndex: 1,
    firstDetectedAt: 0,
    detectedAt: 0,
    expiresAt: 10,
    ...overrides,
  };
}

function makeFrame(kind: 'infrared' | 'radar', time: number, contacts: DetectorContact[]): DetectorFrame {
  return {
    kind,
    detectorId: kind === 'infrared' ? 'infrared-detector' : 'radar-detector',
    time,
    contacts,
    beam: null,
    wave: null,
    phase: 'active',
    activeLeft: 1,
    cooldownLeft: 0,
  };
}

/* ───────────────────────── 1. 规则标定 ───────────────────────── */

describe('1. 蓄力锁定规则标定与取舍', () => {
  it('红外 0.5s 新鲜窗口 / 不要求 IFF；雷达 1.0s（1 个脉冲周期）/ 只锁 enemy', () => {
    assert.equal(CHARGE_LOCK_RULES.infrared.maxContactAge, 0.5);
    assert.equal(CHARGE_LOCK_RULES.infrared.requireEnemy, false);
    assert.equal(CHARGE_LOCK_RULES.radar.maxContactAge, 1.0);
    assert.equal(CHARGE_LOCK_RULES.radar.requireEnemy, true);
    assert.equal(CHARGE_LOCK_RULES.infrared.maxContactAge, INFRARED_DETECTOR_SPEC.contactHold);
    assert.equal(CHARGE_LOCK_RULES.radar.maxContactAge, RADAR_DETECTOR_SPEC.pulseInterval);
    assert.ok(CHARGE_LOCK_RULES.radar.maxContactAge < RADAR_DETECTOR_SPEC.contactHold, '雷达不用 2s 记忆里的旧点做火控');
  });
});

/* ───────────────────────── 2. selectChargeLock 纯逻辑 ───────────────────────── */

describe('2. selectChargeLock：车辆筛选 / 过期 / 最近优先', () => {
  it('红外锁定 unknown 车辆接触，锁定点 = 接触精确坐标；星 / 基地 / friendly 不参与', () => {
    const vehicle = makeInfraredContact({ x: 139.5, y: 101.25, distance: 39.7 });
    const hit = selectChargeLock(makeFrame('infrared', 0.3, [vehicle]));
    assert.ok(hit);
    assert.equal(hit.source, 'infrared');
    assert.equal(hit.x, 139.5);
    assert.equal(hit.y, 101.25);
    assert.equal(hit.trackId, 'infrared-1');
    assert.equal(hit.errorRadius, 0);

    const star = makeInfraredContact({ trackId: 'infrared-2', targetClass: 'star', distance: 20 });
    assert.equal(selectChargeLock(makeFrame('infrared', 0.3, [star])), null, '星不参与蓄力锁定');
    const base = makeInfraredContact({ trackId: 'infrared-3', targetClass: 'base', distance: 20 });
    assert.equal(selectChargeLock(makeFrame('infrared', 0.3, [base])), null, '基地不参与蓄力锁定');
    const friendly = makeInfraredContact({ trackId: 'infrared-4', iff: 'friendly', distance: 20 });
    assert.equal(selectChargeLock(makeFrame('infrared', 0.3, [friendly])), null, '绝不锁友军');
  });

  it('红外接触年龄超过 0.5s 即失效（contactHold 之外不用于火控）', () => {
    const fresh = makeInfraredContact({ detectedAt: 0.2 });
    assert.ok(selectChargeLock(makeFrame('infrared', 0.7, [fresh])), 'age 0.5s 仍可用');
    const stale = makeInfraredContact({ detectedAt: 0 });
    assert.equal(selectChargeLock(makeFrame('infrared', 0.51, [stale])), null, 'age 0.51s 超出红外锁定窗口');
  });

  it('雷达只锁 enemy 车辆；friendly / neutral 星 / 基地 / unknown 一律拒绝', () => {
    assert.ok(selectChargeLock(makeFrame('radar', 0.2, [makeRadarContact()])));
    const friendly = makeRadarContact({ trackId: 'radar-2', iff: 'friendly' });
    assert.equal(selectChargeLock(makeFrame('radar', 0.2, [friendly])), null);
    const neutralStar = makeRadarContact({ trackId: 'radar-3', targetClass: 'star', iff: 'neutral' });
    assert.equal(selectChargeLock(makeFrame('radar', 0.2, [neutralStar])), null);
    const base = makeRadarContact({ trackId: 'radar-4', targetClass: 'base', iff: 'enemy' });
    assert.equal(selectChargeLock(makeFrame('radar', 0.2, [base])), null, '基地即使敌我也不锁');
    const unknown = makeRadarContact({ trackId: 'radar-5', iff: 'unknown' });
    assert.equal(selectChargeLock(makeFrame('radar', 0.2, [unknown])), null);
  });

  it('雷达接触年龄超过 1.0s 失效；多个候选选最近、同距选更新', () => {
    const stale = makeRadarContact({ detectedAt: 0 });
    assert.equal(selectChargeLock(makeFrame('radar', 1.01, [stale])), null);

    const far = makeRadarContact({ trackId: 'radar-10', distance: 50, x: 150 });
    const near = makeRadarContact({ trackId: 'radar-11', distance: 20, x: 120 });
    const nearest = selectChargeLock(makeFrame('radar', 0.3, [far, near]));
    assert.equal(nearest?.trackId, 'radar-11');

    const oldSame = makeRadarContact({ trackId: 'radar-12', distance: 20, detectedAt: 0.05 });
    const newSame = makeRadarContact({ trackId: 'radar-13', distance: 20, detectedAt: 0.25 });
    const freshest = selectChargeLock(makeFrame('radar', 0.3, [oldSame, newSame]));
    assert.equal(freshest?.trackId, 'radar-13');
  });

  it('无 frame / 空接触 / 非有限时间返回 null', () => {
    assert.equal(selectChargeLock(null), null);
    assert.equal(selectChargeLock(makeFrame('infrared', 0.3, [])), null);
    assert.equal(selectChargeLock(makeFrame('infrared', Number.NaN, [makeInfraredContact()])), null);
  });
});

/* ───────────────────────── 3. 探测器层的星目标语义 ───────────────────────── */

describe('3. 探测器把星纳入目标：红外 unknown / 雷达 neutral', () => {
  it('红外扫到星 → targetClass star、iff unknown；同场车辆仍是 unknown', () => {
    const platform = makePlatform();
    const star: DetectorTarget = { id: 'star:1', category: 'star', x: 140, y: 100, heading: 0, alive: true };
    const foe = makeTarget({ id: 'foe', x: 130, y: 110 });
    const frame = stepDetector(createDetectorState(INFRARED_DETECTOR_SPEC), INFRARED_DETECTOR_SPEC, platform, [star, foe], null, DT, true);
    const starContact = frame.contacts.find((c) => c.targetClass === 'star');
    assert.ok(starContact, '红外应探测到星');
    assert.equal(starContact.kind, 'infrared');
    assert.equal(starContact.iff, 'unknown');
    const foeContact = frame.contacts.find((c) => c.targetClass === 'vehicle');
    assert.ok(foeContact);
    assert.equal(foeContact.iff, 'unknown');
  });

  it('雷达扫到星 → targetClass star、iff neutral；敌车仍是 enemy', () => {
    const platform = makePlatform();
    const star: DetectorTarget = { id: 'star:2', category: 'star', x: 130, y: 100, heading: 0, alive: true };
    const foe = makeTarget({ id: 'foe', x: 100, y: 50 });
    const frame = stepDetector(createDetectorState(RADAR_DETECTOR_SPEC), RADAR_DETECTOR_SPEC, platform, [star, foe], null, DT, true);
    const starContact = frame.contacts.find((c) => c.targetClass === 'star');
    assert.ok(starContact, '雷达应探测到星');
    assert.equal(starContact.kind, 'radar');
    assert.equal(starContact.iff, 'neutral');
    assert.ok(starContact.approx && starContact.errorRadius > 0, '雷达星接触仍是量化圆点');
    const foeContact = frame.contacts.find((c) => c.targetClass === 'vehicle');
    assert.ok(foeContact);
    assert.equal(foeContact.iff, 'enemy');
    // 星接触不参与蓄力锁定：单独只放星时无锁定
    assert.equal(selectChargeLock(makeFrame('radar', frame.time, [starContact])), null);
  });

  it('基地目标在雷达下仍按阵营 IFF 输出 enemy，但 targetClass=base（不会被锁定）', () => {
    const platform = makePlatform();
    const base: DetectorTarget = { id: 'enemy-base', category: 'base', side: 'enemy', x: 150, y: 100, heading: 0, alive: true };
    const frame = stepDetector(createDetectorState(RADAR_DETECTOR_SPEC), RADAR_DETECTOR_SPEC, platform, [base], null, DT, true);
    assert.equal(frame.contacts[0]?.targetClass, 'base');
    assert.equal(frame.contacts[0]?.iff, 'enemy');
    assert.equal(selectChargeLock(frame), null);
  });
});

/* ───────────────────────── 4. GameSim 实战链路 ───────────────────────── */

function cannonCarWithDetector(kind: 'infrared' | 'radar'): UnitBlueprint {
  const bp = createDefaultUnitBlueprint('medium-tank', `蓄力锁定测试车-${kind}`);
  bp.slots = [createSlotAssembly('standard-cannon')];
  bp.detector = { id: `${kind}-detector`, kind };
  return bp;
}

function makeOpenSim(kind: 'infrared' | 'radar', playerX = 60, enemyX = 88): { sim: GameSim; base: StepInput } {
  const map = createEmptyMap(200, 160, 'desert');
  map.player = { x: playerX, y: 80 };
  map.enemy = { x: enemyX, y: 80 };
  const sim = new GameSim({
    map,
    playerBlueprint: cannonCarWithDetector(kind),
    enemyBlueprint: enemyLight(),
    baseEnabled: false,
    deterministic: true,
  });
  const base: StepInput = {
    dt: DT,
    chassisIntent: NO_INTENT,
    mouseAim: { x: sim.enemySim.x, y: sim.enemySim.y },
    fireHeld: false,
    chargeHeld: false,
    detectorHeld: false,
    enemyFire: false,
  };
  return { sim, base };
}

describe('4. GameSim：蓄力期间探测到敌方车辆会锁定并自瞄', () => {
  it('红外：锁定点等于敌方真实坐标（精确接触），蓄力状态携带 chargeLock', () => {
    const { sim, base } = makeOpenSim('infrared');
    // 先让炮塔稳定指向敌方，保证红外扇区能扫到
    for (let i = 0; i < 90; i += 1) sim.step(base);
    sim.drainEvents();

    for (let i = 0; i < 12; i += 1) {
      sim.step({ ...base, detectorHeld: true, chargeHeld: true });
    }
    assert.ok(sim.player.chargeActive, '应处于蓄力中');
    const lock = sim.player.chargeLock;
    assert.ok(lock, '红外应锁定敌方车辆');
    assert.equal(lock.source, 'infrared');
    assert.ok(Math.abs(lock.x - sim.enemySim.x) < 1e-6, '红外锁定点是精确坐标');
    assert.ok(Math.abs(lock.y - sim.enemySim.y) < 1e-6);
    assert.equal(lock.errorRadius, 0);
  });

  it('雷达：全向锁定把蓄力瞄准从反方向拉回敌方（自瞄生效）', () => {
    const { sim, base } = makeOpenSim('radar');
    // 鼠标指向玩家后方 → 炮塔转向反方向
    const backAim = { x: sim.playerSim.x - 40, y: sim.playerSim.y };
    for (let i = 0; i < 150; i += 1) sim.step({ ...base, mouseAim: backAim });
    sim.drainEvents();
    const turret = sim.playerSim.turrets[0];
    assert.ok(turret);
    const enemyAngle = Math.atan2(sim.enemySim.y - sim.playerSim.y, sim.enemySim.x - sim.playerSim.x);
    const before = Math.abs(wrap(turret.angle - enemyAngle));
    assert.ok(before > 1.0, '前置条件：炮塔已明显偏离敌方');

    for (let i = 0; i < 70; i += 1) {
      sim.step({ ...base, mouseAim: backAim, detectorHeld: true, chargeHeld: true });
    }
    const lock = sim.player.chargeLock;
    assert.ok(lock, '雷达全向应锁定敌方车辆');
    assert.equal(lock.source, 'radar');
    assert.ok(lock.errorRadius > 0, '雷达锁定点带量化误差');
    const after = Math.abs(wrap(sim.playerSim.turrets[0]!.angle - enemyAngle));
    assert.ok(after < before - 0.1, `蓄力锁定应把炮塔拉回敌方（${before.toFixed(2)} → ${after.toFixed(2)}）`);
  });

  it('不按探测器时蓄力不产生锁定（chargeLock=null）', () => {
    const { sim, base } = makeOpenSim('radar');
    for (let i = 0; i < 80; i += 1) sim.step({ ...base, chargeHeld: true });
    assert.ok(sim.player.chargeActive);
    assert.equal(sim.player.chargeLock, null);
  });

  it('星道具进入探测器接触列表：雷达星接触 targetClass=star、iff=neutral', () => {
    const map = createEmptyMap(96, 64, 'desert');
    map.player = { x: 8, y: 32 };
    map.enemy = { x: 88, y: 32 };
    const sim = new GameSim({
      map,
      playerBlueprint: cannonCarWithDetector('radar'),
      enemyBlueprint: enemyLight(),
      baseEnabled: false,
      deterministic: true,
    });
    sim.stars.spawnPair(0);
    assert.equal(sim.stars.activePickups.length, 2);
    sim.step({
      dt: DT,
      chassisIntent: NO_INTENT,
      mouseAim: null,
      fireHeld: false,
      chargeHeld: false,
      detectorHeld: true,
      enemyFire: false,
    });
    const contacts = sim.player.detector?.frame?.contacts ?? [];
    const starContacts = contacts.filter((c) => c.targetClass === 'star');
    assert.ok(starContacts.length >= 1, '雷达应探测到范围内的星');
    for (const c of starContacts) {
      assert.equal(c.iff, 'neutral');
      assert.equal(c.kind, 'radar');
    }
    // 星接触不产生蓄力锁定（未蓄力，且星不参与锁定）
    assert.equal(sim.player.chargeLock, null);
  });
});

/* ───────────────────────── 5. 模块边界 ───────────────────────── */

describe('5. chargeLock 模块边界', () => {
  it('纯逻辑：只依赖 ./detector，不引用 GameSim / 渲染 / DOM / 音频', () => {
    const rootDir = process.cwd();
    const code = fs.readFileSync(path.join(rootDir, 'src', 'turret', 'chargeLock.ts'), 'utf8');
    const importLines = code.split('\n').filter((line) => line.trim().startsWith('import '));
    assert.ok(importLines.length > 0);
    for (const line of importLines) {
      assert.ok(line.includes("'./detector'"), `chargeLock.ts 只允许依赖 ./detector：${line.trim()}`);
    }
    assert.equal(/\b(document|window)\./.test(code), false, '不应操作 DOM');
    assert.equal(/getContext\(|new\s+AudioContext|requestAnimationFrame/.test(code), false, '不应包含渲染或音频');

    const indexCode = fs.readFileSync(path.join(rootDir, 'src', 'turret', 'index.ts'), 'utf8');
    assert.ok(indexCode.includes("export * from './chargeLock'"), 'src/turret/index.ts 应追加蓄力锁定导出');
  });
});