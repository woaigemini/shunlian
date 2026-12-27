/**
 * 整合版（最初版）战斗模拟自动化测试
 *
 * 验证目标：把地图、底盘、炮塔、武器、操控、生存串成一个可玩闭环后，
 * 关键链路仍然遵循既有模块的真实公式（全部在 Node 中直接运行，无 DOM / Canvas / Audio）。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  GameSim,
  HULL_RADIUS,
  RESPAWN_DELAY,
  resolveHullAgainstMap,
  turretPivotWorld,
  type StepInput,
} from '../src/game/sim';
import { angleDifference } from '../src/controlDebug/vehicleSim';
import { buildMapByBiome } from '../src/maps';
import {
  BORDER_THICKNESS,
  isLethalAtPoint,
  isPassableAt,
  raycastBulletWallDistance,
  wallSignedDistance,
  type MapState,
  type MapWall,
  type Point,
} from '../src/mapModel';
import type { BiomeId } from '../src/mapTerrain';
import { createDefaultUnitBlueprint, createSlotAssembly, type UnitBlueprint } from '../src/unit';
import { WEAPON_CATALOG } from '../src/weapons/catalog';
import { maxFlightDistance } from '../src/weapons/formulas';

import { playerMedium, enemyLight } from './helpers/common';
const DT = 1 / 60;
const NO_INTENT = { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 };

function playerMgCar(): UnitBlueprint {
  const bp = createDefaultUnitBlueprint('light-tank', '测试机枪车');
  bp.slots = [createSlotAssembly('machine-gun')];
  return bp;
}

/** 在地图上搜索一对可通行、间距合适且直线视线无墙的开阔点位，作为可复现的测试出生点 */
function findOpenPair(
  map: MapState,
  minDist = 8,
  maxDist = 14,
  clearance = 1.0,
): { player: Point; enemy: Point } {
  const points: Point[] = [];
  for (let y = BORDER_THICKNESS + clearance; y <= map.height - BORDER_THICKNESS - clearance; y += 2) {
    for (let x = BORDER_THICKNESS + clearance; x <= map.width - BORDER_THICKNESS - clearance; x += 2) {
      if (isPassableAt(map, x, y, clearance) && !isLethalAtPoint(map, x, y)) points.push({ x, y });
    }
  }
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    for (let j = i + 1; j < points.length; j += 1) {
      const b = points[j];
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      if (d < minDist || d > maxDist) continue;
      if (raycastBulletWallDistance(map, a.x, a.y, b.x, b.y) !== null) continue;
      return { player: a, enemy: b };
    }
  }
  throw new Error('未找到满足条件的开阔对战点位');
}

function makeOpenMap(biome: BiomeId, minDist = 8, maxDist = 14, clearance = 1.0): MapState {
  const map = buildMapByBiome(biome);
  const pair = findOpenPair(map, minDist, maxDist, clearance);
  map.player = { ...pair.player };
  map.enemy = { ...pair.enemy };
  return map;
}

describe('1. 整合初始化：七张地图 × 玩家/敌方单位', () => {
  it('七张地图都能创建完整模拟：出生点可通行、组装与生存指标齐全、炮塔初始朝向对准对方', () => {
    const biomes: readonly BiomeId[] = ['desert', 'plains', 'snow', 'volcano', 'city', 'neon', 'future'];
    for (const biome of biomes) {
      const map = buildMapByBiome(biome);
      const sim = new GameSim({
        map,
        playerBlueprint: playerMedium(),
        enemyBlueprint: enemyLight(),
      });

      assert.equal(sim.player.alive, true, `${biome} 玩家应存活`);
      assert.equal(sim.enemy.alive, true, `${biome} 敌方应存活`);
      assert.equal(sim.player.turrets.length, 2, '中坦应有两个炮位');
      assert.equal(sim.enemy.turrets.length, 1, '轻坦应有一个炮位');
      assert(sim.player.life.maxHp > 0 && sim.enemy.life.maxHp > 0);
      assert(sim.player.survival.hullDefense > 0);
      assert(sim.player.assembled.compatible, '默认组装应合规');
      assert.equal(sim.shells.length, 0);

      assert(
        isPassableAt(map, sim.playerSim.x, sim.playerSim.y, HULL_RADIUS),
        `${biome} 玩家出生点不可通行`,
      );
      assert(
        isPassableAt(map, sim.enemySim.x, sim.enemySim.y, HULL_RADIUS),
        `${biome} 敌方出生点不可通行`,
      );

      const face = Math.atan2(sim.enemySim.y - sim.playerSim.y, sim.enemySim.x - sim.playerSim.x);
      assert(Math.abs(sim.playerSim.turrets[0].angle - face) < 1e-9, '初始炮塔应朝向敌方');
      assert(Math.abs(sim.playerSim.hullAngle - face) < 1e-9, '初始车体应朝向敌方');
    }
  });

  it('全部炮塔共用一块转动平台：中坦双炮塔始终同角，平台转动带动两个安装座绕平台中心一起公转', () => {
    const map = makeOpenMap('plains', 10, 14, 3.0);
    const sim = new GameSim({
      map,
      playerBlueprint: playerMedium(),
      enemyBlueprint: enemyLight(),
    });
    sim.playerSim.hullAngle = 0;
    for (const t of sim.playerSim.turrets) {
      t.angle = 0;
      t.omega = 0;
    }
    const p0 = turretPivotWorld(sim.player, sim.playerSim, 0);
    const p1 = turretPivotWorld(sim.player, sim.playerSim, 1);

    // 瞄准玩家正下方（+Y）：平台相对车体转约 +90°
    const aim = { x: sim.playerSim.x, y: sim.playerSim.y + 6 };
    const base: StepInput = {
      dt: DT,
      chassisIntent: NO_INTENT,
      mouseAim: aim,
      fireHeld: false,
      enemyFire: false,
    };
    for (let i = 0; i < 120; i += 1) sim.step(base);

    const t0 = sim.playerSim.turrets[0];
    const t1 = sim.playerSim.turrets[1];
    assert(Math.abs(angleDifference(t0.angle, t1.angle)) < 1e-9, '两个炮位必须共用同一平台转角');
    assert(Math.abs(t0.omega - t1.omega) < 1e-9, '两个炮位必须共用同一平台角速度');
    assert(Math.abs(t0.angle) > 0.5, '平台应已明显转向鼠标方向');

    // 平台转过角度后，两个安装座都绕平台中心公转离开了初始位置
    const p0b = turretPivotWorld(sim.player, sim.playerSim, 0);
    const p1b = turretPivotWorld(sim.player, sim.playerSim, 1);
    assert(Math.hypot(p0b.x - p0.x, p0b.y - p0.y) > 0.05, '主炮安装座应随平台公转');
    assert(Math.hypot(p1b.x - p1.x, p1b.y - p1.y) > 0.05, '副炮安装座应随平台公转');
  });
});

describe('2. 操控与驾驶：真实单位动力驱动车体', () => {
  it('WASD 前进沿车头方向产生位移，A/D 转向改变车体航向', () => {
    const map = makeOpenMap('plains', 10, 14, 3.0);
    const sim = new GameSim({
      map,
      playerBlueprint: playerMedium(),
      enemyBlueprint: enemyLight(),
    });
    const start = { x: sim.playerSim.x, y: sim.playerSim.y };
    const face = sim.playerSim.hullAngle;

    for (let i = 0; i < 45; i += 1) {
      sim.step({
        dt: DT,
        chassisIntent: { drive: 1, turn: 0, leftTrack: 1, rightTrack: 1 },
        mouseAim: null,
        fireHeld: false,
        enemyFire: false,
      });
    }
    assert(sim.playerSim.hullV > 0.3, '前进应加速');
    const dx = sim.playerSim.x - start.x;
    const dy = sim.playerSim.y - start.y;
    const moved = Math.hypot(dx, dy);
    assert(moved > 0.2, '车体应产生位移');
    const dot = (dx * Math.cos(face) + dy * Math.sin(face)) / Math.max(1e-9, moved);
    assert(dot > 0.9, '位移方向应与车头朝向一致');

    const angle0 = sim.playerSim.hullAngle;
    for (let i = 0; i < 45; i += 1) {
      sim.step({
        dt: DT,
        chassisIntent: { drive: 0, turn: 1, leftTrack: 1, rightTrack: -1 },
        mouseAim: null,
        fireHeld: false,
        enemyFire: false,
      });
    }
    assert(Math.abs(sim.playerSim.hullAngle - angle0) > 0.05, '车体应发生转向');
  });

  it('连续墙体碰撞：侵入墙段的车体会被推出到墙外', () => {
    const map = buildMapByBiome('desert');
    const walls = map.walls;
    // 地图不再放置圆形障碍，这里选一面周边开阔的胶囊墙段，从其侧面中点侵入测试推出
    const clearanceToOthers = (wall: MapWall, px: number, py: number): number => {
      let best = Infinity;
      for (const other of walls) {
        if (other.id === wall.id) continue;
        best = Math.min(best, wallSignedDistance(other, px, py));
      }
      return best;
    };
    let picked: { wall: MapWall; x: number; y: number } | null = null;
    for (const wall of walls) {
      if (wall.shape !== 'capsule') continue;
      const mx = (wall.x1 + wall.x2) / 2;
      const my = (wall.y1 + wall.y2) / 2;
      const len = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);
      if (len < 1) continue;
      // 垂直于墙段方向的单位法线，取指向 +X 的一侧
      let nx = (wall.y2 - wall.y1) / len;
      let ny = -(wall.x2 - wall.x1) / len;
      if (nx < 0) {
        nx = -nx;
        ny = -ny;
      }
      const probeX = mx + nx * (wall.thickness / 2 - 0.3);
      const probeY = my + ny * (wall.thickness / 2 - 0.3);
      if (clearanceToOthers(wall, probeX, probeY) < 2) continue;
      picked = { wall, x: probeX, y: probeY };
      break;
    }
    assert(picked, '沙漠地图应包含周边开阔的胶囊墙段');
    const res = resolveHullAgainstMap(map, picked.x, picked.y, HULL_RADIUS);
    assert(res.hit, '应检测到碰撞');
    assert(wallSignedDistance(picked.wall, res.x, res.y) >= HULL_RADIUS - 1e-3, '应被推出墙体');
    assert(res.x > picked.x, '应沿远离墙面的方向推出');
  });
});

describe('3. 武器与弹道：开火、换弹、命中结算、撞墙销毁', () => {
  it('标准炮瞄准敌方开火：炮弹直线飞行命中并按防御结算扣血，单发打空后进入换弹并补满', () => {
    const map = makeOpenMap('desert');
    const sim = new GameSim({
      map,
      playerBlueprint: playerMedium(),
      enemyBlueprint: enemyLight(),
    });
    const base: StepInput = {
      dt: DT,
      chassisIntent: NO_INTENT,
      mouseAim: { x: sim.enemySim.x, y: sim.enemySim.y },
      fireHeld: false,
      enemyFire: false,
    };

    // 让炮塔按真实方向机加速转向敌方
    for (let i = 0; i < 180; i += 1) sim.step(base);
    sim.drainEvents();

    const cannon = sim.player.turrets[0];
    assert.equal(cannon.weaponId, 'standard-cannon');
    assert.equal(cannon.ammo, 1);
    const enemyHpBefore = sim.enemy.life.hp;

    // 扣下扳机：标准炮立即击发，单发炮打空进入换弹
    sim.step({ ...base, fireHeld: true });
    const events = sim.drainEvents();
    assert(events.some((e) => e.type === 'shot' && e.owner === 'player' && e.slotIndex === 0));
    assert.equal(cannon.ammo, 0);
    assert(cannon.reloadLeft > 0, '单发炮击发后应进入换弹');
    assert.equal(sim.shells.length >= 1, true, '应生成飞行炮弹');
    const shell = sim.shells.find((s) => s.ownerKey === 'player' && s.slotIndex === 0);
    assert(shell, '应存在玩家主炮炮弹');
    const spec = WEAPON_CATALOG['standard-cannon'];
    assert(Math.abs(Math.hypot(shell.vx, shell.vy) - spec.muzzleVelocity) < 1e-6, '弹速应等于炮口初速');
    assert(Math.abs(shell.maxDistance - maxFlightDistance(spec)) < 1e-6);

    // 松开扳机推进：炮弹匀速直线飞行并命中敌方
    let hit = false;
    for (let i = 0; i < 60 && !hit; i += 1) {
      sim.step(base);
      for (const ev of sim.drainEvents()) {
        if (ev.type === 'hitTank' && ev.target === 'enemy') hit = true;
      }
    }
    assert(hit, '炮弹应命中敌方坦克');
    assert(sim.enemy.life.hp < enemyHpBefore, '敌方应被扣除真实伤害');
    assert(sim.stats.hits >= 1 && sim.stats.damageDealt > 0);

    // 换弹完成后弹药补满（有副武器时主武器射速受协同惩罚，实际换弹时间以运行时武器为准）
    const effectiveReload = cannon.weapon?.reloadTime ?? spec.reloadTime;
    for (let i = 0; i < Math.ceil((effectiveReload + 0.2) / DT); i += 1) sim.step(base);
    assert.equal(cannon.ammo, 1, '换弹结束应补满弹药');
    assert.equal(cannon.reloadLeft, 0);
    const reloadEvents = sim.drainEvents();
    assert(
      reloadEvents.some((e) => e.type === 'reloadEnd' && e.owner === 'player' && e.slotIndex === 0),
      '换弹结束应发出 reloadEnd 事件（供上膛顿挫反馈）',
    );
  });

  it('机枪 60 发弹链：按住扳机约 6 秒打空进入 2.5 秒换弹，松开后补满且不再击发', () => {
    const map = makeOpenMap('plains');
    const sim = new GameSim({
      map,
      playerBlueprint: playerMgCar(),
      enemyBlueprint: enemyLight(),
    });
    const base: StepInput = {
      dt: DT,
      chassisIntent: NO_INTENT,
      mouseAim: { x: sim.enemySim.x, y: sim.enemySim.y },
      fireHeld: false,
      enemyFire: false,
    };
    for (let i = 0; i < 180; i += 1) sim.step(base);
    sim.drainEvents();

    const mg = sim.player.turrets[0];
    assert.equal(mg.weaponId, 'machine-gun');
    assert.equal(mg.ammo, 60);

    for (let i = 0; i < 360; i += 1) sim.step({ ...base, fireHeld: true });
    assert.equal(sim.stats.shots, 60, '6 秒内应打空 60 发弹链');
    assert.equal(mg.ammo, 0);
    assert(mg.reloadLeft > 0, '弹链打空后应进入换弹');

    const shotsAtEmpty = sim.stats.shots;
    for (let i = 0; i < Math.ceil((WEAPON_CATALOG['machine-gun'].reloadTime + 0.3) / DT); i += 1) {
      sim.step(base);
    }
    assert.equal(mg.ammo, 60, '换弹结束应补满弹链');
    assert.equal(mg.reloadLeft, 0);
    assert.equal(sim.stats.shots, shotsAtEmpty, '松开扳机后不应继续击发');
    const reloadEvents = sim.drainEvents();
    assert(
      reloadEvents.some((e) => e.type === 'reloadEnd' && e.owner === 'player' && e.slotIndex === 0),
      '弹链换弹结束同样应发出 reloadEnd 事件',
    );
  });

  it('炮弹撞墙立即销毁（不反弹），并计入撞墙统计', () => {
    const map = buildMapByBiome('desert');
    const sim = new GameSim({
      map,
      playerBlueprint: playerMedium(),
      enemyBlueprint: enemyLight(),
    });
    const p = sim.playerSim;

    // 选离玩家出生点最近的一面墙段，瞄准其中心线上的最近点
    let target: Point | null = null;
    let best = Infinity;
    for (const wall of map.walls) {
      if (wall.shape !== 'capsule') continue;
      const dx = wall.x2 - wall.x1;
      const dy = wall.y2 - wall.y1;
      const l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - wall.x1) * dx + (p.y - wall.y1) * dy) / l2)) : 0;
      const nearX = wall.x1 + dx * t;
      const nearY = wall.y1 + dy * t;
      const d = Math.hypot(nearX - p.x, nearY - p.y) - wall.thickness / 2;
      if (d > 1 && d < best) {
        best = d;
        target = { x: nearX, y: nearY };
      }
    }
    assert(target, '应找到可瞄准的墙体');

    const base: StepInput = {
      dt: DT,
      chassisIntent: NO_INTENT,
      mouseAim: target,
      fireHeld: false,
      enemyFire: false,
    };
    for (let i = 0; i < 600; i += 1) sim.step(base);
    sim.drainEvents();

    // 只开标准炮（主炮位）打一炮
    sim.step({ ...base, fireHeld: true });
    for (let i = 0; i < 120; i += 1) sim.step(base);

    assert(sim.stats.wallHits >= 1, '炮弹应撞墙销毁');
    assert.equal(sim.enemy.life.hp, sim.enemy.life.maxHp, '打墙不应伤到敌方');
    assert(sim.stats.hits === 0);
    assert.equal(sim.shells.length, 0, '撞墙后炮弹应被销毁');
  });
});

describe('4. 敌方还击、核心殉爆与重生', () => {
  it('敌方重坦还击打空玩家血条：触发核心殉爆，延迟后玩家满血重生回出生点', () => {
    const map = makeOpenMap('plains', 6, 9, 1.0);
    const enemyHeavy = createDefaultUnitBlueprint('heavy-tank', '测试重坦');
    const sim = new GameSim({
      map,
      playerBlueprint: playerMedium(),
      enemyBlueprint: enemyHeavy,
    });
    const spawn = { x: sim.playerSim.x, y: sim.playerSim.y };
    const base: StepInput = {
      dt: DT,
      chassisIntent: NO_INTENT,
      mouseAim: null,
      fireHeld: false,
      enemyFire: true,
    };

    let exploded = false;
    let blastRadius = 0;
    let coreEnergy = 0;
    for (let i = 0; i < 60 * 25 && !exploded; i += 1) {
      sim.step(base);
      for (const ev of sim.drainEvents()) {
        if (ev.type === 'explode' && ev.owner === 'player') {
          exploded = true;
          blastRadius = ev.radius;
          coreEnergy = ev.coreEnergy;
        }
      }
    }
    assert(exploded, '玩家应在 25 秒内被敌方重坦击毁');
    assert.equal(sim.player.alive, false);
    assert.equal(sim.player.life.hp, 0);
    assert.equal(sim.player.life.coreDestroyed, true);
    assert(sim.stats.enemyHits >= 1 && sim.stats.enemyDamage > 0, '敌方应真实命中并造成伤害');
    assert(sim.stats.deaths >= 1);
    assert(blastRadius > 0 && coreEnergy > 0, '殉爆应给出半径与核心能量');

    // 4 秒后自动满血重生回出生点，弹药与反馈全部复位
    let respawned = false;
    for (let i = 0; i < Math.ceil((RESPAWN_DELAY + 1.5) / DT) && !respawned; i += 1) {
      sim.step({ ...base, enemyFire: false });
      for (const ev of sim.drainEvents()) {
        if (ev.type === 'respawn' && ev.owner === 'player') respawned = true;
      }
    }
    assert(respawned, '玩家应在延迟后重生');
    assert.equal(sim.player.alive, true);
    assert.equal(sim.player.life.hp, sim.player.life.maxHp);
    assert.equal(sim.player.life.coreDestroyed, false);
    assert(Math.hypot(sim.playerSim.x - spawn.x, sim.playerSim.y - spawn.y) < 1e-6, '应回到出生点');
    assert.equal(sim.playerSim.hullV, 0);
    const cannon = sim.player.turrets[0];
    assert.equal(cannon.ammo, cannon.weapon?.magazineSize, '重生应补满弹药');
    assert.equal(cannon.reloadLeft, 0);
  });
});

describe('5. 转盘探测器（红外 / 雷达）整合', () => {
  it('雷达探测器：敌方进入 60 格范围即生成量化圆点接触（IFF=敌）；红外在转盘对准后给出精确接触', () => {
    const base: StepInput = {
      dt: DT,
      chassisIntent: NO_INTENT,
      mouseAim: null,
      fireHeld: false,
      enemyFire: false,
      // 按键系统：按下去才能探测（默认 F），按住期间持续探测
      detectorHeld: true,
    };

    // 雷达：360° 圆波脉冲 + 量化圆点 + IFF
    const radarMap = makeOpenMap('plains', 10, 16);
    const radarBp = playerMedium();
    radarBp.detector = { id: 'radar-detector', kind: 'radar' };
    const radarSim = new GameSim({
      map: radarMap,
      playerBlueprint: radarBp,
      enemyBlueprint: enemyLight(),
      baseEnabled: false,
    });
    assert(radarSim.player.detector, '应创建雷达探测器运行时');
    assert.equal(radarSim.player.detector?.kind, 'radar');
    assert(radarSim.player.assembled.summary.detectorMass > 0, '探测器质量应计入整车');
    for (let i = 0; i < 30; i += 1) radarSim.step(base);
    const radarFrame = radarSim.player.detector?.frame;
    assert(radarFrame && radarFrame.kind === 'radar', '雷达应产出探测帧');
    assert(radarFrame?.wave !== null, '雷达应有脉冲圆波状态');
    const enemyContact = radarFrame?.contacts.find((c) => c.kind === 'radar' && c.iff === 'enemy');
    assert(enemyContact, '10~16 格内的敌方应被雷达发现且 IFF=敌');
    assert(enemyContact && enemyContact.kind === 'radar' && enemyContact.approx === true);
    assert(enemyContact && enemyContact.errorRadius > 0, '雷达接触应为带误差圈的量化圆点');

    // 红外：转盘朝向 ±30° 扇区光速扫掠，精确位置、不区分敌我
    const irMap = makeOpenMap('plains', 10, 16);
    const irBp = playerMedium();
    irBp.detector = { id: 'infrared-detector', kind: 'infrared' };
    const irSim = new GameSim({
      map: irMap,
      playerBlueprint: irBp,
      enemyBlueprint: enemyLight(),
      baseEnabled: false,
    });
    const aimAtEnemy: StepInput = {
      ...base,
      mouseAim: { x: irSim.enemySim.x, y: irSim.enemySim.y },
    };
    for (let i = 0; i < 60; i += 1) irSim.step(aimAtEnemy);
    const irFrame = irSim.player.detector?.frame;
    assert(irFrame && irFrame.kind === 'infrared', '红外应产出探测帧');
    assert(irFrame?.beam !== null && irFrame?.beam?.halfAngleDeg === 30, '红外应有 ±30° 扫掠光束');
    const irContact = irFrame?.contacts.find((c) => c.kind === 'infrared');
    assert(irContact, '转盘对准敌方后红外应发现目标');
    assert(irContact && irContact.iff === 'unknown' && irContact.errorRadius === 0);
    assert(
      irContact && Math.hypot(irContact.x - irSim.enemySim.x, irContact.y - irSim.enemySim.y) < 1e-6,
      '红外接触应为目标真实精确位置',
    );
  });

  it('探测器可被炮弹打掉：命中按独立耐久扣血直至击毁，之后停止探测并卸除质量；重置后恢复', () => {
    const map = makeOpenMap('plains', 8, 12);
    const playerBp = playerMedium();
    playerBp.detector = { id: 'infrared-detector', kind: 'infrared' };
    const enemyBp = createDefaultUnitBlueprint('light-tank', '测试机枪轻坦');
    enemyBp.slots = [createSlotAssembly('machine-gun')];
    const sim = new GameSim({
      map,
      playerBlueprint: playerBp,
      enemyBlueprint: enemyBp,
      baseEnabled: false,
    });
    const weightWithDetector = sim.player.assembled.summary.totalCombatWeight;
    assert(sim.player.assembled.summary.detectorMass > 0);

    const input: StepInput = {
      dt: DT,
      chassisIntent: NO_INTENT,
      mouseAim: null,
      fireHeld: false,
      enemyFire: true,
    };
    let detectorHit = false;
    let destroyed = false;
    for (let i = 0; i < 60 * 15 && !destroyed; i += 1) {
      sim.step(input);
      for (const ev of sim.drainEvents()) {
        if (ev.type === 'hitDetector' && ev.target === 'player') detectorHit = true;
        if (ev.type === 'detectorDestroyed' && ev.target === 'player') destroyed = true;
      }
    }
    assert(detectorHit, '敌方机枪炮弹应命中玩家探测器');
    assert(destroyed, '红外探测器（HP 60 / DEF 40）应被机枪打掉');
    assert.equal(sim.player.detector?.state.destroyed, true);
    assert.equal(sim.player.assembled.summary.detectorMass, 0, '被打掉后应从整车卸除探测器质量');
    assert(sim.player.assembled.summary.totalCombatWeight < weightWithDetector);

    // 被打掉后继续推进：不再产生任何接触与扫描形态
    for (let i = 0; i < 40; i += 1) sim.step({ ...input, enemyFire: false });
    const frameAfter = sim.player.detector?.frame;
    assert((frameAfter?.contacts.length ?? 0) === 0, '被击毁的探测器不应再产生接触');
    assert.equal(frameAfter?.beam ?? null, null);

    // 重置整局：探测器恢复完好并重新计入整车质量
    sim.reset();
    assert.equal(sim.player.detector?.state.destroyed, false);
    assert.equal(sim.player.detector?.state.hp, sim.player.detector?.state.maxHp);
    assert(sim.player.assembled.summary.detectorMass > 0);
  });

  it('按键系统：不按键不探测，按住才探测，按满自动进入冷却；冷却期间无效，松开再按才恢复', () => {
    const map = makeOpenMap('plains', 10, 16);
    const bp = playerMedium();
    bp.detector = { id: 'radar-detector', kind: 'radar' };
    const sim = new GameSim({
      map,
      playerBlueprint: bp,
      enemyBlueprint: enemyLight(),
      baseEnabled: false,
    });
    const base: StepInput = {
      dt: DT,
      chassisIntent: NO_INTENT,
      mouseAim: null,
      fireHeld: false,
      enemyFire: false,
    };

    // 不按键（detectorHeld 缺省）：待机不探测，无接触、无圆波
    for (let i = 0; i < 30; i += 1) sim.step(base);
    let frame = sim.player.detector?.frame;
    assert.equal(frame?.phase, 'ready');
    assert.equal(frame?.wave ?? null, null);
    assert.equal(frame?.contacts.length ?? -1, 0, '不按键不应产生任何接触');

    // 按住按键：激活并立即发射第一圈圆波
    sim.step({ ...base, detectorHeld: true });
    frame = sim.player.detector?.frame;
    assert.equal(frame?.phase, 'active');
    assert(frame?.wave !== null, '按下后应有圆波');
    assert((frame?.contacts.length ?? 0) >= 1, '按下后应发现 10~16 格内敌方');

    // 持续按住 2.5s：按满自动停止并进入冷却（4.5s）
    for (let i = 0; i < 160 && frame?.phase === 'active'; i += 1) {
      sim.step({ ...base, detectorHeld: true });
      frame = sim.player.detector?.frame;
    }
    assert.equal(frame?.phase, 'cooldown', '雷达按住满 2.5s 应自动进入冷却');
    assert(frame !== null && frame !== undefined && frame.cooldownLeft > 4.0 && frame.cooldownLeft <= 4.5);
    assert.equal(frame?.wave ?? null, null, '冷却阶段不再有圆波');

    // 冷却期间按键无效
    for (let i = 0; i < 30; i += 1) sim.step({ ...base, detectorHeld: true });
    frame = sim.player.detector?.frame;
    assert.equal(frame?.phase, 'cooldown');
    assert.equal(frame?.wave ?? null, null);

    // 冷却结束回到 ready，但按住穿过冷却不会自动激活；松开一步再按才重新激活
    for (let i = 0; i < 300 && frame?.phase === 'cooldown'; i += 1) {
      sim.step({ ...base, detectorHeld: true });
      frame = sim.player.detector?.frame;
    }
    assert.equal(frame?.phase, 'ready');
    sim.step({ ...base, detectorHeld: true });
    frame = sim.player.detector?.frame;
    assert.equal(frame?.phase, 'ready', '按住穿过冷却不会自动激活');
    sim.step({ ...base, detectorHeld: false });
    sim.step({ ...base, detectorHeld: true });
    frame = sim.player.detector?.frame;
    assert.equal(frame?.phase, 'active', '松开再按后重新激活');
    assert(frame?.wave !== null, '重新激活立即发射下一圈圆波');
  });
});

describe('对战入口硬校验：不合规蓝图禁止进入战斗', () => {
  it('滑条改动仍被拒绝；副炮位标准炮属于合法自由搭配，可正常入场与换装', () => {
    const map = buildMapByBiome('plains');

    const slopeIllegal = createDefaultUnitBlueprint('medium-tank', '违规倾角中坦');
    slopeIllegal.armorSlopeDeg = 60;
    assert.throws(
      () => new GameSim({ map, playerBlueprint: slopeIllegal, enemyBlueprint: enemyLight() }),
      /蓝图不合规/,
      '倾角 60° 蓝图应被对战入口拒绝',
    );

    const sim = new GameSim({ map, playerBlueprint: playerMedium(), enemyBlueprint: enemyLight() });
    // 副炮位标准炮：玩家自由搭配，应允许入场
    const dualStd = createDefaultUnitBlueprint('medium-tank', '双标准炮中坦');
    dualStd.slots = [createSlotAssembly('standard-cannon'), createSlotAssembly('standard-cannon')];
    sim.setPlayerBlueprint(dualStd);
    assert.equal(sim.player.blueprint.name, '双标准炮中坦', '副炮位标准炮应允许入场');

    // 再替换为主炮标准炮 + 副炮轻炮，同样正常生效
    const legal = createDefaultUnitBlueprint('medium-tank', '合规中坦');
    legal.slots = [createSlotAssembly('standard-cannon'), createSlotAssembly('light-cannon')];
    sim.setPlayerBlueprint(legal);
    assert.equal(sim.player.blueprint.name, '合规中坦');
  });
});
