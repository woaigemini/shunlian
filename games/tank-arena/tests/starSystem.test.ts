/**
 * 星阶系统测试：
 * - 七张地图四角星位镜像、可通行、远离出生点；
 * - 刷新节奏（20s 首刷必出、45s 存在、15s 冷却、对角轮换）与确定性；
 * - 拾取竞争、最高 3 星、满星溢出超载、团队转移；
 * - 死亡掉落全部星且不可拾取（掉落即消失）；
 * - 星阶数值对生存 / 机动 / 装填的真实生效与整局重置。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { MAP_CATALOG, buildMapByBiome } from '../src/maps';
import { DEFAULT_CLEARANCE_RADIUS, isLethalAtPoint, isPassableAt, type Point } from '../src/mapModel';
import {
  STAR_MAX_LEVEL,
  STAR_RULES,
  StarField,
  buildStarSites,
  deterministicStarRoll,
  normalizeStarLevel,
  starHullSpeedMultiplier,
  starMaxHpMultiplier,
  starReloadMultiplier,
  starTurretSpeedMultiplier,
} from '../src/game/starSystem';
import {
  GameSim,
  applyTankStarLevel,
  platformDynamicsOf,
  hullDynamicsOf,
  type StepInput,
} from '../src/game/sim';
import { createDefaultUnitBlueprint } from '../src/unit';
import { near } from './helpers/common';

const IDLE: StepInput = {
  dt: 1 / 60,
  chassisIntent: { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 },
  mouseAim: null,
  fireHeld: false,
  enemyFire: false,
};

function medium() {
  return createDefaultUnitBlueprint('medium-tank');
}

function light() {
  return createDefaultUnitBlueprint('light-tank');
}

function findLethalPoint(map: ReturnType<typeof buildMapByBiome>): Point {
  for (let y = 2; y < map.height - 2; y += 3) {
    for (let x = 2; x < map.width - 2; x += 3) {
      if (isLethalAtPoint(map, x, y)) return { x, y };
    }
  }
  throw new Error('地图上没有可用于测试的致命地形');
}

describe('星位（地图四角 + 中心）', () => {
  it('七张地图各 5 个星位：四角镜像、可通行、靠近角落且远离双方出生点，中心另有一个争夺点', () => {
    for (const meta of MAP_CATALOG) {
      const map = meta.build();
      const sites = buildStarSites(map);
      assert.equal(sites.length, 5, `${meta.biome} 应有 5 个星位`);
      assert.deepEqual(sites.map((s) => s.pair), [0, 1, 1, 0, 2], `${meta.biome} 星位分组错误`);
      assert.ok(map.player && map.enemy);

      const cornerSites = sites.filter((site) => site.pair !== 2);
      for (const site of cornerSites) {
        assert.ok(isPassableAt(map, site.x, site.y, DEFAULT_CLEARANCE_RADIUS), `${meta.biome} 星位不可通行`);
        assert.ok(!isLethalAtPoint(map, site.x, site.y), `${meta.biome} 星位不能落在致命地形上`);
        const edgeXRatio = Math.min(site.x, map.width - site.x) / map.width;
        const edgeYRatio = Math.min(site.y, map.height - site.y) / map.height;
        assert.ok(edgeXRatio < 0.1 && edgeYRatio < 0.1, `${meta.biome} 星位不在角落区域`);
        const spawnDistance = Math.min(
          Math.hypot(site.x - map.player.x, site.y - map.player.y),
          Math.hypot(site.x - map.enemy.x, site.y - map.enemy.y),
        );
        assert.ok(spawnDistance > 70, `${meta.biome} 星位离出生点过近（${spawnDistance.toFixed(1)} 格）`);
      }

      const center = sites[4]!;
      assert.equal(center.pair, 2, `${meta.biome} 中心星位分组错误`);
      assert.ok(isPassableAt(map, center.x, center.y, DEFAULT_CLEARANCE_RADIUS), `${meta.biome} 中心星位不可通行`);
      assert.ok(!isLethalAtPoint(map, center.x, center.y), `${meta.biome} 中心星位不能落在致命地形上`);
      assert.ok(
        Math.hypot(center.x - map.width / 2, center.y - map.height / 2) <= Math.min(map.width, map.height) * 0.2,
        `${meta.biome} 中心星位偏离地图中心过远`,
      );

      // 严格镜像：index 2 是 index 1 的右镜像；index 3 是 index 0 的右镜像
      near(sites[2]!.x, map.width - sites[1]!.x, 1e-9, `${meta.biome} 西南星位未镜像`);
      near(sites[2]!.y, sites[1]!.y, 1e-9, `${meta.biome} 西南星位 Y 不一致`);
      near(sites[3]!.x, map.width - sites[0]!.x, 1e-9, `${meta.biome} 西北星位未镜像`);
      near(sites[3]!.y, sites[0]!.y, 1e-9, `${meta.biome} 西北星位 Y 不一致`);
    }
  });
});

describe('星阶数值', () => {
  it('每星 +4% 最大生命 / ×0.96 装填 / ×1.04 机动 / ×1.05 炮塔转速，3 星累计符合预期', () => {
    assert.equal(STAR_MAX_LEVEL, 3);
    assert.equal(normalizeStarLevel(4), 3, '星阶必须钳制在 3 星');
    assert.equal(normalizeStarLevel(-1), 0);
    near(starMaxHpMultiplier(1), 1.04, 1e-12);
    near(starMaxHpMultiplier(3), Math.pow(1.04, 3), 1e-12);
    near(starReloadMultiplier(3), Math.pow(0.96, 3), 1e-12);
    near(starHullSpeedMultiplier(3), Math.pow(1.04, 3), 1e-12);
    near(starTurretSpeedMultiplier(3), Math.pow(1.05, 3), 1e-12);
    // 平衡护栏：3 星总生命增幅应低于 20%（标准炮 5 发阈值 1200 HP 不被跨过）
    assert.ok(starMaxHpMultiplier(3) < 1.2, '3 星生命增幅过大');
    // 平衡护栏：3 星装填时间缩短不得超过 12%
    assert.ok(starReloadMultiplier(3) > 0.88, '3 星装填加成过大');
    // 超载是临时加成，不能超过一颗永久星的全部价值
    assert.ok(starReloadMultiplier(3, true) < starReloadMultiplier(3), '超载应比 3 星更快');
    assert.ok(starReloadMultiplier(3, true) > 0.82, '超载装填加成过强');
  });

  it('确定性刷新骰子只依赖地图与序号：同输入同结果，不同序号分布合理', () => {
    for (const seq of [0, 1, 2, 7, 31]) {
      const a = deterministicStarRoll(seq, 'plains');
      const b = deterministicStarRoll(seq, 'plains');
      assert.equal(a, b);
      assert.ok(a >= 0 && a < 1);
    }
    const rolls = Array.from({ length: 200 }, (_, i) => deterministicStarRoll(i, 'plains'));
    const hits = rolls.filter((r) => r < STAR_RULES.spawnChance).length;
    // 200 次采样下 60% 概率应落在合理区间（不影响单测稳定性，给足宽容度）
    assert.ok(hits > 80 && hits < 160, `刷新概率分布异常：${hits}/200`);
  });
});

describe('星场刷新与拾取', () => {
  it('20s 首刷必出对角双星；45s 超时；15s 冷却后切换另一对角', () => {
    const field = new StarField(buildMapByBiome('plains'));
    assert.equal(field.nextSpawnAt, 20);
    assert.equal(field.step(19.9).length, 0);
    assert.equal(field.activePickups.length, 0);

    const spawned = field.step(20);
    assert.equal(spawned.length, 2, '首刷应成对出现');
    assert.equal(field.activePickups.length, 2);
    assert.deepEqual(field.activePickups.map((p) => p.pair), [0, 0]);
    assert.deepEqual(field.activePickups.map((p) => p.siteIndex).sort(), [0, 3]);
    for (const pickup of field.activePickups) near(pickup.expiresAt - pickup.spawnedAt, 45, 1e-9);

    const expired = field.step(65);
    assert.equal(expired.length, 2);
    assert.equal(field.activePickups.length, 0);
    assert.equal(field.nextSpawnAt, 80);
    assert.equal(field.nextPairIndex, 1);

    const nextPair = field.spawnPair(80);
    assert.equal(nextPair.length, 2);
    assert.deepEqual(nextPair.map((p) => p.siteIndex).sort(), [1, 2]);
  });

  it('拾取竞争：最近优先、同距按顺序；同帧可各拿一颗；拾取后进入 15s 冷却', () => {
    const field = new StarField(buildMapByBiome('plains'));
    const pair = field.spawnPair(0);
    assert.equal(pair.length, 2);

    const [first, second] = pair;
    const results = field.collectAll(0, [
      { id: 'player', x: first.x, y: first.y, alive: true },
      { id: 'enemy', x: second.x, y: second.y, alive: true },
    ]);
    assert.equal(results.length, 2);
    assert.equal(results[0].ownerId, 'player');
    assert.equal(results[1].ownerId, 'enemy');
    assert.equal(field.activePickups.length, 0);
    assert.equal(field.nextSpawnAt, 15);

    // 同距竞争：数组顺序在前的坦克优先
    const field2 = new StarField(buildMapByBiome('plains'));
    const pair2 = field2.spawnPair(0);
    const one = pair2[0];
    const sameSpot = field2.collectAll(0, [
      { id: 'player', x: one.x, y: one.y, alive: true },
      { id: 'enemy', x: one.x, y: one.y, alive: true },
    ]);
    assert.equal(sameSpot[0].ownerId, 'player');
  });
});

describe('GameSim × 星阶', () => {
  it('拾取提升生命上限；死亡掉落全部星且不可拾取；重置后归零', () => {
    const map = buildMapByBiome('plains');
    const sim = new GameSim({
      map,
      playerBlueprint: medium(),
      enemyBlueprint: light(),
      baseEnabled: false,
    });
    const baseMaxHp = sim.player.life.maxHp;
    const baseHull = hullDynamicsOf(sim.player);
    const basePlatform = platformDynamicsOf(sim.player);

    // 第一波：搬玩家到两个星位分别拾取
    const pair = sim.stars.spawnPair(0);
    assert.equal(pair.length, 2);
    for (const pickup of pair) {
      sim.playerSim.x = pickup.x;
      sim.playerSim.y = pickup.y;
      sim.step(IDLE);
    }
    assert.equal(sim.player.starLevel, 2);
    near(sim.player.life.maxHp / baseMaxHp, Math.pow(1.04, 2), 1e-9, '2 星生命上限应 ×1.04²');
    // 星阶应在动力学 / 炮塔转速上真实生效
    near(hullDynamicsOf(sim.player).maxSpeed / baseHull.maxSpeed, Math.pow(1.04, 2), 1e-9, '2 星极速应 ×1.04²');
    near(
      platformDynamicsOf(sim.player).maxTurnSpeed / basePlatform.maxTurnSpeed,
      Math.pow(1.05, 2),
      1e-9,
      '2 星炮塔转速应 ×1.05²',
    );

    // 补到 3 星，然后撞致命地形：全部星掉落消失
    applyTankStarLevel(sim.player, 3);
    const lethal = findLethalPoint(map);
    sim.playerSim.x = lethal.x;
    sim.playerSim.y = lethal.y;
    sim.drainEvents();
    sim.step(IDLE);
    const events = sim.drainEvents();
    const drop = events.find((e) => e.type === 'starDrop');
    assert.ok(drop && drop.type === 'starDrop' && drop.stars === 3, '死亡应掉落全部 3 星');
    assert.equal(sim.player.starLevel, 0);
    near(sim.player.life.maxHp, baseMaxHp, 1e-9, '死亡掉星后生命上限应恢复基础值');
    assert.equal(sim.stars.activePickups.length, 0, '掉落的星不可拾取，不应出现在星场');

    sim.reset();
    assert.equal(sim.player.starLevel, 0);
    assert.equal(sim.stars.activePickups.length, 0);
    assert.equal(sim.stars.nextSpawnAt, 20);
  });

  it('满 3 星后拾取溢出星：1v1 立即获得 30s 星辉超载；团队模式可转移给队友', () => {
    const map = buildMapByBiome('plains');
    const sim = new GameSim({
      map,
      playerBlueprint: medium(),
      enemyBlueprint: light(),
      baseEnabled: false,
      starAllies: { player: 'enemy' },
    });
    applyTankStarLevel(sim.player, 3);
    const pair = sim.stars.spawnPair(0);
    sim.playerSim.x = pair[0].x;
    sim.playerSim.y = pair[0].y;
    sim.drainEvents();
    sim.step(IDLE);
    let events = sim.drainEvents();
    const pickup = events.find((e) => e.type === 'starPickup');
    assert.ok(pickup && pickup.type === 'starPickup' && pickup.overflow, '满星拾取应标记为溢出');
    assert.equal(sim.player.starLevel, 3);
    assert.equal(sim.player.pendingOverflowStars, 1, '团队模式应先进入待转移窗口');
    assert.equal(sim.player.overdriveActive, false);
    assert.equal(sim.transferOverflowStar('player', 'enemy'), true);
    assert.equal(sim.player.pendingOverflowStars, 0);
    assert.equal(sim.enemy.starLevel, 1, '队友应获得 1 颗永久星');
    assert.ok(sim.drainEvents().some((e) => e.type === 'starTransfer'));

    // 无队友模式：溢出直接转超载
    const solo = new GameSim({
      map: buildMapByBiome('plains'),
      playerBlueprint: medium(),
      enemyBlueprint: light(),
      baseEnabled: false,
    });
    applyTankStarLevel(solo.player, 3);
    const soloPair = solo.stars.spawnPair(0);
    solo.playerSim.x = soloPair[0].x;
    solo.playerSim.y = soloPair[0].y;
    solo.drainEvents();
    solo.step(IDLE);
    events = solo.drainEvents();
    assert.ok(events.some((e) => e.type === 'starOverdrive'), '1v1 溢出应立即触发超载');
    assert.equal(solo.player.overdriveActive, true);
    assert.ok(solo.player.overdriveUntil > solo.simTime);
  });

  it('确定性模式：同地图同输入的两份模拟刷星时间线完全一致（P2P 锁步）', () => {
    const makeSim = () =>
      new GameSim({
        map: buildMapByBiome('plains'),
        playerBlueprint: medium(),
        enemyBlueprint: light(),
        baseEnabled: false,
        deterministic: true,
      });
    const a = makeSim();
    const b = makeSim();
    const timelineA: string[] = [];
    const timelineB: string[] = [];
    for (let i = 0; i < 1500; i += 1) {
      a.step(IDLE);
      b.step(IDLE);
      for (const ev of a.drainEvents()) {
        if (ev.type === 'starSpawn') timelineA.push(`${ev.starId}@${a.simTime.toFixed(3)}`);
      }
      for (const ev of b.drainEvents()) {
        if (ev.type === 'starSpawn') timelineB.push(`${ev.starId}@${b.simTime.toFixed(3)}`);
      }
    }
    assert.deepEqual(timelineA, timelineB);
    assert.ok(timelineA.length >= 2, '20s 后应至少刷出一对星');
    assert.deepEqual(
      a.stars.activePickups.map((p) => [p.id, p.x, p.y]),
      b.stars.activePickups.map((p) => [p.id, p.x, p.y]),
    );
    assert.equal(a.stars.nextSpawnAt, b.stars.nextSpawnAt);
  });
});