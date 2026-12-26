/**
 * 炮台射击微自动吸附自动化测试
 *
 * 覆盖：
 * 1. src/turret/aimAssist.ts 纯公式：目标为空 / 正中心 / 窗口外不改变瞄准点；
 *    窗口内只向目标轻微拉近、不越过目标、方向无关、强度随距离单调且边缘平滑归零；
 * 2. 默认参数符合“微吸附”：最大拉近距离远小于命中半径，等效命中容差只小幅扩大；
 * 3. 接入整合版 GameSim：玩家鼠标略偏离敌方中心时炮塔被吸向敌方，原本擦边打空的射击可以命中；
 *    鼠标远离、敌方阵亡、玩家阵亡或炮口到敌方被墙体遮挡时不吸附；
 * 4. 副武器以主武器射击为准，自动向主武器瞄准点微微靠拢（主武器方向不变、副武器开火/炮口朝向一致）。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  applyTurretAimAssist,
  convergeSecondaryWeaponAngle,
  resolveTurretSecondaryConverge,
  resolveTurretAimAssist,
  DEFAULT_SECONDARY_WEAPON_CONVERGE,
  DEFAULT_TURRET_AIM_ASSIST,
} from '../src/turret/aimAssist';
import { GameSim, HIT_RADIUS, turretPivotWorld, type StepInput } from '../src/game/sim';
import { raycastBulletWallDistance, type MapState, type MapWall } from '../src/mapModel';
import { createDefaultUnitBlueprint, createSlotAssembly, type UnitBlueprint } from '../src/unit';
import { angleDifference } from '../src/controlDebug/vehicleSim';

import { playerMedium, enemyLight } from './helpers/common';
const DT = 1 / 60;
const NO_INTENT = { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 };

/** 自建最小开阔测试场：无地形、无墙（可按需附加墙体），避免依赖地图设计稿的具体布局 */
function makeArena(walls: MapWall[] = []): MapState {
  return {
    format: 'continuous',
    version: 3,
    id: 'aim-assist-arena',
    name: '微自动吸附测试场',
    biome: 'plains',
    width: 44,
    height: 24,
    baseVisionRadius: 24,
    terrains: [],
    walls,
    landmarks: [],
    player: { x: 8, y: 12 },
    enemy: { x: 20, y: 12 },
  };
}

describe('炮台微自动吸附纯公式', () => {
  it('无目标、瞄准点正在目标中心或超出吸附半径时不吸附', () => {
    const aim = { x: 3, y: 4 };
    assert.deepEqual(applyTurretAimAssist(aim, null), { x: 3, y: 4, pull: 0, shift: 0, active: false });

    const onCenter = applyTurretAimAssist({ x: 5, y: 5 }, { x: 5, y: 5 });
    assert.equal(onCenter.active, false);
    assert.equal(onCenter.x, 5);
    assert.equal(onCenter.y, 5);

    const R = DEFAULT_TURRET_AIM_ASSIST.captureRadius;
    const outside = applyTurretAimAssist({ x: 0, y: 0 }, { x: R + 0.01, y: 0 });
    assert.equal(outside.active, false);
    assert.equal(outside.x, 0);
    assert.equal(outside.y, 0);

    // 关闭参数（半径或强度为 0）不吸附
    const disabled = applyTurretAimAssist({ x: 0, y: 0 }, { x: 1, y: 0 }, { maxPull: 0 });
    assert.equal(disabled.active, false);
    const zeroRadius = applyTurretAimAssist({ x: 0, y: 0 }, { x: 1, y: 0 }, { captureRadius: 0 });
    assert.equal(zeroRadius.active, false);
  });

  it('窗口内只向目标轻微拉近、不越过目标中心，拉近比例随距离单调递减并在边缘平滑归零', () => {
    const target = { x: 10, y: 5 };
    const R = DEFAULT_TURRET_AIM_ASSIST.captureRadius;

    for (const d of [0.2, 0.5, 0.85, 1.0, 1.2, 1.6, 2.0, 2.35]) {
      const aim = { x: target.x - d, y: target.y };
      const r = applyTurretAimAssist(aim, target);
      assert(r.active, `d=${d} 应触发吸附`);
      const before = Math.hypot(aim.x - target.x, aim.y - target.y);
      const after = Math.hypot(r.x - target.x, r.y - target.y);
      assert(after < before, '吸附后应更靠近目标');
      assert(after > 0, '不会越过目标中心');
      assert(Math.abs(Math.hypot(r.x - aim.x, r.y - aim.y) - r.shift) < 1e-12, 'shift 等于实际位移距离');
      assert(r.pull > 0 && r.pull <= DEFAULT_TURRET_AIM_ASSIST.maxPull + 1e-12);
      assert(r.x > aim.x, '应朝目标方向移动');
      assert.equal(r.y, aim.y, '沿瞄准点与目标连线移动，不产生侧向偏移');
    }

    // 越靠近目标，拉近比例越大
    let prevPull = -1;
    for (const d of [2.3, 2.0, 1.6, 1.2, 0.8, 0.4, 0.1]) {
      const r = applyTurretAimAssist({ x: target.x - d, y: target.y }, target);
      assert(r.pull > prevPull, `d=${d} 拉近比例应随靠近目标单调上升`);
      prevPull = r.pull;
    }

    // 边缘连续：贴近吸附半径时拉近量平滑趋近 0，不产生跳变
    const nearEdge = applyTurretAimAssist({ x: target.x - (R - 0.001), y: target.y }, target);
    assert(nearEdge.active);
    assert(nearEdge.pull < 1e-5, '吸附边缘拉近比例应平滑归零');
    assert(nearEdge.shift < 1e-5);
  });

  it('吸附方向无关且参数规范化：任意方位拉近量一致，非法参数被限幅', () => {
    const target = { x: -4, y: 7 };
    const d = 1.1;
    let expectedShift = -1;
    for (const ang of [0, 0.7, Math.PI / 2, Math.PI, -2.1, 5.9]) {
      const aim = { x: target.x + Math.cos(ang) * d, y: target.y + Math.sin(ang) * d };
      const r = applyTurretAimAssist(aim, target);
      assert(r.active);
      const before = Math.hypot(aim.x - target.x, aim.y - target.y);
      const after = Math.hypot(r.x - target.x, r.y - target.y);
      assert(Math.abs(before - d) < 1e-9);
      if (expectedShift < 0) expectedShift = r.shift;
      assert(Math.abs(r.shift - expectedShift) < 1e-9, '各方向拉近距离应一致');
      assert(Math.abs(after - (d - r.shift)) < 1e-9, '拉近量严格沿连线方向');
    }

    assert.deepEqual(resolveTurretAimAssist({}), DEFAULT_TURRET_AIM_ASSIST);
    assert.deepEqual(resolveTurretAimAssist({ captureRadius: -5, maxPull: 9 }), { captureRadius: 0, maxPull: 1 });
    assert.deepEqual(resolveTurretAimAssist({ captureRadius: 999, maxPull: -1 }), { captureRadius: 20, maxPull: 0 });
    assert.deepEqual(resolveTurretAimAssist({ captureRadius: NaN, maxPull: Infinity }), DEFAULT_TURRET_AIM_ASSIST);
  });

  it('默认参数符合“微吸附”：最大拉近距离明显小于命中半径，等效命中容差只小幅扩大', () => {
    const R = DEFAULT_TURRET_AIM_ASSIST.captureRadius;
    const k = DEFAULT_TURRET_AIM_ASSIST.maxPull;

    // 理论最大拉近距离：k · R · 16/(25√5) ≈ 0.286 · k · R
    const theoreticalMaxShift = (k * R * 16) / (25 * Math.sqrt(5));
    assert(Math.abs(theoreticalMaxShift - 0.3435) < 0.005, '默认最大拉近距离约 0.34 格');
    assert(theoreticalMaxShift < HIT_RADIUS * 0.5, '最大拉近距离应远小于命中半径，保持“微”吸附');

    // 扫描不同原始偏移：吸附后落到命中圆内的最大原始偏移（等效命中半径）
    const target = { x: 0, y: 0 };
    let effectiveHitRadius = 0;
    let measuredMaxShift = 0;
    for (let d = 0; d < R; d += 0.005) {
      const r = applyTurretAimAssist({ x: -d, y: 0 }, target);
      measuredMaxShift = Math.max(measuredMaxShift, r.shift);
      if (Math.hypot(r.x, r.y) <= HIT_RADIUS) effectiveHitRadius = d;
    }
    assert(Math.abs(measuredMaxShift - theoreticalMaxShift) < 0.01, '扫描最大拉近距离与理论值一致');
    assert(effectiveHitRadius > HIT_RADIUS + 0.15, '原本擦边打空的瞄准应能被吸回命中圈');
    assert(effectiveHitRadius < HIT_RADIUS + 0.5, '等效命中容差只小幅扩大，不变成硬锁');
  });
});

describe('整合版战斗模拟中的玩家炮台微自动吸附', () => {
  it('鼠标略偏离敌方中心：炮塔瞄准点被轻微吸向敌方，原本擦边打空的射击可以命中', () => {
    const sim = new GameSim({
      map: makeArena(),
      playerBlueprint: playerMedium(),
      enemyBlueprint: enemyLight(),
    });

    const enemy = { x: sim.enemySim.x, y: sim.enemySim.y };
    const pivot = turretPivotWorld(sim.player, sim.playerSim, 0);
    // 沿枢轴→敌方连线方向取单位向量，再沿其法线偏移 1.0 格（超过命中半径 0.85，本应打空）
    const ux = enemy.x - pivot.x;
    const uy = enemy.y - pivot.y;
    const ul = Math.hypot(ux, uy);
    const offset = 1.0;
    const aim = { x: enemy.x - (uy / ul) * offset, y: enemy.y + (ux / ul) * offset };

    const rawDist = Math.hypot(aim.x - enemy.x, aim.y - enemy.y);
    assert(Math.abs(rawDist - offset) < 1e-9);
    assert(rawDist > HIT_RADIUS, '原始瞄准点应落在命中半径之外');

    const assisted = sim.playerAssistedAim(0, aim);
    assert(assisted && assisted.active, '靠近敌方时应对玩家炮位生效');
    assert(assisted.pull > 0 && assisted.pull <= DEFAULT_TURRET_AIM_ASSIST.maxPull);
    assert(assisted.shift > 0 && assisted.shift < 0.4, '拉近距离应保持轻微');
    const assistedDist = Math.hypot(assisted.x - enemy.x, assisted.y - enemy.y);
    assert(assistedDist < rawDist, '吸附后应更靠近敌方');
    assert(assistedDist <= HIT_RADIUS, '吸附后应落入命中圈');

    const base: StepInput = {
      dt: DT,
      chassisIntent: NO_INTENT,
      mouseAim: aim,
      fireHeld: false,
      enemyFire: false,
    };
    // 让炮塔按真实方向机加速转向吸附后的瞄准点
    for (let i = 0; i < 180; i += 1) sim.step(base);
    sim.drainEvents();

    const ts = sim.playerSim.turrets[0];
    const assistedBearing = Math.atan2(assisted.y - pivot.y, assisted.x - pivot.x);
    const rawBearing = Math.atan2(aim.y - pivot.y, aim.x - pivot.x);
    assert(
      Math.abs(angleDifference(ts.angle, assistedBearing)) < 0.01,
      '炮塔最终应指向吸附后的瞄准点，而不是原始鼠标点',
    );
    assert(Math.abs(angleDifference(assistedBearing, rawBearing)) > 0.005, '吸附方向与原鼠标方向应有可测偏差');

    // 开火并推进：炮弹应命中敌方
    sim.step({ ...base, fireHeld: true });
    let hit = false;
    for (let i = 0; i < 90 && !hit; i += 1) {
      sim.step(base);
      for (const ev of sim.drainEvents()) {
        if (ev.type === 'hitTank' && ev.target === 'enemy') hit = true;
      }
    }
    assert(hit, '带微自动吸附的炮击应命中敌方');
    assert(sim.stats.hits >= 1 && sim.stats.damageDealt > 0);
  });

  it('鼠标远离敌方、敌方阵亡、玩家阵亡或墙体遮挡时不吸附', () => {
    const sim = new GameSim({
      map: makeArena(),
      playerBlueprint: playerMedium(),
      enemyBlueprint: enemyLight(),
    });
    const enemy = { x: sim.enemySim.x, y: sim.enemySim.y };

    // 1) 鼠标远离敌方：不吸附
    const farAim = { x: enemy.x + 6, y: enemy.y };
    const far = sim.playerAssistedAim(0, farAim);
    assert(far && !far.active);
    assert.equal(far.x, farAim.x);
    assert.equal(far.y, farAim.y);

    // 2) 鼠标不在场地内：返回 null
    assert.equal(sim.playerAssistedAim(0, null), null);

    // 3) 敌方阵亡：不吸附
    const nearAim = { x: enemy.x + 0.9, y: enemy.y };
    assert(sim.playerAssistedAim(0, nearAim)?.active, '敌方存活时同一瞄准点应吸附');
    sim.enemy.alive = false;
    const deadEnemy = sim.playerAssistedAim(0, nearAim);
    assert(deadEnemy && !deadEnemy.active);
    assert.equal(deadEnemy.x, nearAim.x);
    sim.enemy.alive = true;

    // 4) 玩家阵亡：不吸附
    sim.player.alive = false;
    const deadPlayer = sim.playerAssistedAim(0, nearAim);
    assert(deadPlayer && !deadPlayer.active);
    sim.player.alive = true;

    // 5) 墙体遮挡：双方分居圆形巨石两侧，炮口到敌方被墙截断时不吸附
    const rock: MapWall = { id: 'test-rock', wallId: 1, shape: 'circle', x: 22, y: 12, radius: 2 };
    const blockedSim = new GameSim({
      map: makeArena([rock]),
      playerBlueprint: playerMedium(),
      enemyBlueprint: enemyLight(),
    });
    blockedSim.playerSim.x = 15;
    blockedSim.playerSim.y = 12;
    blockedSim.enemySim.x = 29;
    blockedSim.enemySim.y = 12;
    const blockedEnemy = { x: blockedSim.enemySim.x, y: blockedSim.enemySim.y };
    const blockedAim = { x: blockedEnemy.x + 0.9, y: blockedEnemy.y };
    const blockedPivot = turretPivotWorld(blockedSim.player, blockedSim.playerSim, 0);
    assert.notEqual(
      raycastBulletWallDistance(blockedSim.map, blockedPivot.x, blockedPivot.y, blockedEnemy.x, blockedEnemy.y),
      null,
      '测试布置应满足炮口到敌方被墙体遮挡',
    );
    const blocked = blockedSim.playerAssistedAim(0, blockedAim);
    assert(blocked && !blocked.active, '墙体遮挡时不吸附');
    assert.equal(blocked.x, blockedAim.x);
    assert.equal(blocked.y, blockedAim.y);
  });
});

/** 点到“过 origin、方向为 angle 的直线”的垂直距离（格） */
function rayDistanceToPoint(origin: Point, angle: number, p: Point): number {
  const dx = p.x - origin.x;
  const dy = p.y - origin.y;
  return Math.abs(Math.cos(angle) * dy - Math.sin(angle) * dx);
}

describe('副武器向主武器射击方向微微靠拢（纯公式）', () => {
  it('副武器枢轴位于主武器射击线上、无瞄准点或关闭参数时不靠拢', () => {
    // 副武器枢轴在 (0,0)，主武器射击角 0，瞄准点 (10,0) 正好在主武器射击线上 → 角差为 0
    const onLine = convergeSecondaryWeaponAngle(0, { x: 0, y: 0 }, { x: 10, y: 0 });
    assert.equal(onLine.active, false);
    assert.equal(onLine.correction, 0);
    assert.equal(onLine.angle, 0);

    // 无瞄准点：保持主武器射击方向
    const noTarget = convergeSecondaryWeaponAngle(0.5, { x: 0, y: 0.6 }, null);
    assert.equal(noTarget.active, false);
    assert.equal(noTarget.angle, 0.5);

    // 关闭参数：blend=0 / maxDeg=0
    assert.equal(convergeSecondaryWeaponAngle(0, { x: 0, y: 0.6 }, { x: 10, y: 0 }, { blend: 0 }).active, false);
    assert.equal(convergeSecondaryWeaponAngle(0, { x: 0, y: 0.6 }, { x: 10, y: 0 }, { maxDeg: 0 }).active, false);

    // 枢轴与瞄准点重合：无方向可参考
    assert.equal(convergeSecondaryWeaponAngle(0, { x: 2, y: 2 }, { x: 2, y: 2 }).active, false);
  });

  it('以主武器射击方向为准，副武器只按 blend 比例微微靠拢且不越过瞄准方向', () => {
    const aim = { x: 10, y: 0 };
    const pivot = { x: 0, y: 0.6 }; // 副武器横向偏置在主武器射击线下方
    const primaryAngle = 0;
    const r = convergeSecondaryWeaponAngle(primaryAngle, pivot, aim);
    assert(r.active);

    const bearing = Math.atan2(aim.y - pivot.y, aim.x - pivot.x); // ≈ -0.0599 rad
    const diff = bearing - primaryAngle;
    assert(diff < 0, '副武器指向瞄准点的方位角应在主武器方向的一侧');
    assert(Math.abs(r.correction - diff * DEFAULT_SECONDARY_WEAPON_CONVERGE.blend) < 1e-12);
    assert(Math.abs(r.angle - (primaryAngle + r.correction)) < 1e-12);
    assert(Math.abs(r.correction) < (DEFAULT_SECONDARY_WEAPON_CONVERGE.maxDeg * Math.PI) / 180, '默认远未触及上限');

    // 副武器弹道更靠近主武器瞄准点，但仍未完全汇聚（微微靠近而非对齐）
    const parallelDist = rayDistanceToPoint(pivot, primaryAngle, aim);
    const convergedDist = rayDistanceToPoint(pivot, r.angle, aim);
    assert(convergedDist < parallelDist, '副武器开火方向应向主武器瞄准点靠近');
    assert(convergedDist > parallelDist * 0.5, '只应微微靠拢，不能直接汇聚到瞄准点');

    // 左右对称：枢轴偏置在另一侧时修正角反号且大小相同
    const mirrored = convergeSecondaryWeaponAngle(primaryAngle, { x: 0, y: -0.6 }, aim);
    assert(mirrored.active);
    assert(Math.abs(mirrored.correction + r.correction) < 1e-12);
  });

  it('角差过大时按最大靠拢角截断，跨 ±π 时取最短有符号角差，非法参数被限幅', () => {
    // 瞄准点几乎在副武器正侧方：角差 ≈ -84°，blend 25% ≈ -21°，超过 5° 上限
    const capped = convergeSecondaryWeaponAngle(0, { x: 0, y: 5 }, { x: 0.5, y: 0 });
    assert(capped.active);
    const maxRad = (DEFAULT_SECONDARY_WEAPON_CONVERGE.maxDeg * Math.PI) / 180;
    assert(Math.abs(capped.correction + maxRad) < 1e-12, '应向负方向靠拢且被截断在 -maxDeg');
    assert(Math.abs(capped.angle + maxRad) < 1e-12);

    // 跨 ±π：主武器方向 π-0.05，瞄准点方位角 -π+0.05，最短角差应为 +0.1（而不是 ±2π 附近的大角）
    const aimAngle = -Math.PI + 0.05;
    const wrapTarget = { x: Math.cos(aimAngle) * 10, y: Math.sin(aimAngle) * 10 };
    const wrapped = convergeSecondaryWeaponAngle(Math.PI - 0.05, { x: 0, y: 0 }, wrapTarget);
    assert(wrapped.active);
    assert(Math.abs(wrapped.correction - 0.1 * DEFAULT_SECONDARY_WEAPON_CONVERGE.blend) < 1e-9);

    assert.deepEqual(resolveTurretSecondaryConverge({}), DEFAULT_SECONDARY_WEAPON_CONVERGE);
    assert.deepEqual(resolveTurretSecondaryConverge({ blend: -1, maxDeg: 99 }), { blend: 0, maxDeg: 30 });
    assert.deepEqual(resolveTurretSecondaryConverge({ blend: 5, maxDeg: -2 }), { blend: 1, maxDeg: 0 });
    assert.deepEqual(resolveTurretSecondaryConverge({ blend: NaN, maxDeg: Infinity }), DEFAULT_SECONDARY_WEAPON_CONVERGE);
  });
});

describe('整合版战斗模拟中的副武器靠拢', () => {
  /** 双武器中坦：使用武器基准散布（对战锁定基准值），开火方向校验时把 Math.random 固定为 0.5 以取零散布 */
  function playerTwoGuns(): UnitBlueprint {
    const bp = createDefaultUnitBlueprint('medium-tank', '测试双炮中坦');
    bp.slots = [createSlotAssembly('standard-cannon'), createSlotAssembly('machine-gun')];
    return bp;
  }

  it('玩家主武器按平台角开火；副武器以主武器射击为准，自动向主武器瞄准点微微靠拢', () => {
    const sim = new GameSim({
      map: makeArena(),
      playerBlueprint: playerTwoGuns(),
      enemyBlueprint: enemyLight(),
    });
    // 瞄向玩家正上方 10 格：远离敌方（敌方在右侧 12 格），不触发微自动吸附
    const aim = { x: sim.playerSim.x, y: sim.playerSim.y - 10 };
    const base: StepInput = {
      dt: DT,
      chassisIntent: NO_INTENT,
      mouseAim: aim,
      fireHeld: false,
      enemyFire: false,
    };
    for (let i = 0; i < 180; i += 1) sim.step(base);
    sim.drainEvents();

    const platformAngle = sim.playerSim.turrets[0].angle;
    const primaryAngle = sim.weaponFiringAngle('player', 0);
    const secondaryAngle = sim.weaponFiringAngle('player', 1);
    assert.equal(primaryAngle, platformAngle, '主武器开火方向直接以共用平台角为准，不受副武器影响');

    const pivot0 = turretPivotWorld(sim.player, sim.playerSim, 0);
    const pivot1 = turretPivotWorld(sim.player, sim.playerSim, 1);
    const primaryBearing = Math.atan2(aim.y - pivot0.y, aim.x - pivot0.x);
    assert(Math.abs(angleDifference(platformAngle, primaryBearing)) < 0.01, '平台应让主武器指向瞄准点');

    const rawSecondaryBearing = Math.atan2(aim.y - pivot1.y, aim.x - pivot1.x);
    const rawDiff = angleDifference(rawSecondaryBearing, platformAngle);
    const maxRad = (DEFAULT_SECONDARY_WEAPON_CONVERGE.maxDeg * Math.PI) / 180;
    const expectedCorrection = Math.max(
      -maxRad,
      Math.min(maxRad, rawDiff * DEFAULT_SECONDARY_WEAPON_CONVERGE.blend),
    );
    assert(Math.abs(expectedCorrection) > 0.001, '副武器枢轴横向偏置应产生可测的靠拢角');
    assert(
      Math.abs(angleDifference(secondaryAngle, platformAngle) - expectedCorrection) < 1e-9,
      '副武器靠拢角应等于角差 × blend（未超上限时）',
    );

    // 副武器弹道向主武器瞄准点微微靠拢：比平行弹道更接近瞄准点，但仍未完全汇聚
    const parallelDist = rayDistanceToPoint(pivot1, platformAngle, aim);
    const secondaryDist = rayDistanceToPoint(pivot1, secondaryAngle, aim);
    assert(secondaryDist < parallelDist, '副武器应比平行射击更靠近主武器瞄准点');
    assert(secondaryDist > parallelDist * 0.5, '副武器只微微靠拢，不应完全汇聚');

    // 同时开火：两门武器炮弹的初始方向分别等于主/副武器开火方向（把随机源固定为 0.5 取零散布）
    const origRandom = Math.random;
    Math.random = () => 0.5;
    try {
      sim.step({ ...base, fireHeld: true });
    } finally {
      Math.random = origRandom;
    }
    const shots = sim
      .drainEvents()
      .filter((e): e is Extract<typeof e, { type: 'shot' }> => e.type === 'shot' && e.owner === 'player');
    const primaryShot = shots.find((s) => s.slotIndex === 0);
    const secondaryShot = shots.find((s) => s.slotIndex === 1);
    assert(primaryShot && secondaryShot, '主武器与副武器应同时击发');
    assert(Math.abs(angleDifference(primaryShot.angle, platformAngle)) < 1e-9);
    assert(Math.abs(angleDifference(secondaryShot.angle, secondaryAngle)) < 1e-9);
    assert(Math.abs(angleDifference(secondaryShot.angle, primaryShot.angle)) > 0.001, '副武器应与主武器存在可测的微微靠拢角');
  });

  it('主炮位为空时，副炮位自动成为主武器基准，不再向其他炮位靠拢', () => {
    const bp = createDefaultUnitBlueprint('medium-tank', '测试空主炮位');
    bp.slots = [createSlotAssembly(null), createSlotAssembly('machine-gun')];
    const sim = new GameSim({
      map: makeArena(),
      playerBlueprint: bp,
      enemyBlueprint: enemyLight(),
    });
    const aim = { x: sim.playerSim.x, y: sim.playerSim.y - 10 };
    const base: StepInput = {
      dt: DT,
      chassisIntent: NO_INTENT,
      mouseAim: aim,
      fireHeld: false,
      enemyFire: false,
    };
    for (let i = 0; i < 180; i += 1) sim.step(base);

    const platformAngle = sim.playerSim.turrets[0].angle;
    assert.equal(sim.weaponFiringAngle('player', 1), platformAngle, '没有更靠前的主武器时，该武器即为主武器，不做靠拢修正');
    assert.equal(sim.weaponFiringAngle('player', 0), platformAngle, '空炮塔座始终跟随平台角');
  });

  it('敌方双武器同样遵循：主武器瞄准玩家车体中心，副武器自动微微靠拢', () => {
    const enemyTwoGuns = createDefaultUnitBlueprint('medium-tank', '敌方双炮中坦');
    enemyTwoGuns.slots = [createSlotAssembly('standard-cannon'), createSlotAssembly('machine-gun')];
    const sim = new GameSim({
      map: makeArena(),
      playerBlueprint: playerMedium(),
      enemyBlueprint: enemyTwoGuns,
    });
    const base: StepInput = {
      dt: DT,
      chassisIntent: NO_INTENT,
      mouseAim: null,
      fireHeld: false,
      enemyFire: false,
    };
    for (let i = 0; i < 240; i += 1) sim.step(base);

    const playerCenter = { x: sim.playerSim.x, y: sim.playerSim.y };
    const enemyPlatform = sim.enemySim.turrets[0].angle;
    const pivot0 = turretPivotWorld(sim.enemy, sim.enemySim, 0);
    const pivot1 = turretPivotWorld(sim.enemy, sim.enemySim, 1);
    const primaryBearing = Math.atan2(playerCenter.y - pivot0.y, playerCenter.x - pivot0.x);
    assert(Math.abs(angleDifference(enemyPlatform, primaryBearing)) < 0.02, '敌方主武器应瞄准玩家车体中心');
    assert.equal(sim.weaponFiringAngle('enemy', 0), enemyPlatform);

    const enemySecondary = sim.weaponFiringAngle('enemy', 1);
    const expected = convergeSecondaryWeaponAngle(
      enemyPlatform,
      pivot1,
      playerCenter,
      DEFAULT_SECONDARY_WEAPON_CONVERGE,
    );
    assert(expected.active && Math.abs(expected.correction) > 1e-4, '敌方副武器应产生靠拢修正');
    assert(Math.abs(angleDifference(enemySecondary, expected.angle)) < 1e-9);
    assert(
      rayDistanceToPoint(pivot1, enemySecondary, playerCenter) <
        rayDistanceToPoint(pivot1, enemyPlatform, playerCenter),
      '敌方副武器应比平行射击更靠近玩家车体中心',
    );
  });
});
