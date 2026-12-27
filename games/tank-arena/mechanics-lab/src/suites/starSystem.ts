/**
 * 星阶系统检查（真实 StarField + GameSim）
 *
 * 覆盖：
 * - 七张地图星位：4 个角落 + 中心共 5 个、角落严格左右镜像、可通行、非致命、远离出生点；
 * - 首刷 20s 必出、45s 存在、一对消失后 15s 冷却、按对角轮换；
 * - 拾取竞争（最近优先 / 同距按顺序）、确定性刷新；
 * - GameSim 内升星对生命 / 极速 / 炮塔转速的真实加成；
 * - 满星溢出团队转移；死亡掉落全部星；
 * - 双份确定性模拟的刷星时间线一致（P2P 锁步）。
 */

import assert from 'node:assert/strict';
import { DEFAULT_CLEARANCE_RADIUS, isLethalAtPoint, isPassableAt, type MapState } from '../../../src/mapModel';
import { MAP_CATALOG, buildMapByBiome } from '../../../src/maps';
import {
  GameSim,
  applyTankStarLevel,
  hullDynamicsOf,
  platformDynamicsOf,
  type StepInput,
} from '../../../src/game/sim';
import {
  STAR_MAX_LEVEL,
  STAR_OVERDRIVE,
  STAR_PER_LEVEL,
  STAR_RULES,
  StarField,
  buildStarSites,
  deterministicStarRoll,
  starHullSpeedMultiplier,
  starMaxHpMultiplier,
  starReloadMultiplier,
  starTurretSpeedMultiplier,
} from '../../../src/game/starSystem';
import { createDefaultUnitBlueprint } from '../../../src/unit';
import { defineSuite } from '../checks';

const DT = 1 / 60;
const IDLE: StepInput = {
  dt: DT,
  chassisIntent: { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 },
  mouseAim: null,
  fireHeld: false,
  chargeHeld: false,
  enemyFire: false,
};

function near(actual: number, expected: number, eps = 1e-9, message?: string): void {
  assert.ok(Math.abs(actual - expected) <= eps, message ?? `期望 ${expected}，实际 ${actual}`);
}

function findLethalPoint(map: MapState): { x: number; y: number } {
  for (let y = 2; y < map.height - 2; y += 1) {
    for (let x = 2; x < map.width - 2; x += 1) {
      if (isLethalAtPoint(map, x, y)) return { x, y };
    }
  }
  throw new Error('地图上没有找到致命地形');
}

export function runStarSystemSuite() {
  return defineSuite(
    'star-system',
    '星阶系统',
    '地图星位、刷新节奏、拾取竞争、星阶加成、溢出转移与死亡掉落',
    (c) => {
      c.check('star-sites-all-maps', '七张地图星位：4 个角落 + 中心共 5 个、镜像、可通行、非致命、远离出生点', () => {
        for (const meta of MAP_CATALOG) {
          const map = meta.build();
          const sites = buildStarSites(map);
          assert.equal(sites.length, 5, `${meta.biome}：应有 5 个星位（四角 + 中心）`);
          const pair0 = sites.filter((site) => site.pair === 0);
          const pair1 = sites.filter((site) => site.pair === 1);
          const pair2 = sites.filter((site) => site.pair === 2);
          assert.equal(pair0.length, 2, `${meta.biome}：pair0 应有 2 个星位`);
          assert.equal(pair1.length, 2, `${meta.biome}：pair1 应有 2 个星位`);
          assert.equal(pair2.length, 1, `${meta.biome}：pair2 应有 1 个中心星位`);
          // pair0 = 西北(index0) + 东南(index3)，pair1 = 西南(index1) + 东北(index2)
          near(pair0[0]!.x + pair0[1]!.x, map.width, 0.01, `${meta.biome}：pair0 左右不镜像`);
          near(pair1[0]!.x + pair1[1]!.x, map.width, 0.01, `${meta.biome}：pair1 左右不镜像`);
          near(pair0[0]!.y, pair0[1]!.y, 0.01, `${meta.biome}：pair0 上下不齐平`);
          near(pair1[0]!.y, pair1[1]!.y, 0.01, `${meta.biome}：pair1 上下不齐平`);
          near(pair2[0]!.x, map.width / 2, Math.min(map.width, map.height) * 0.18 + 2, `${meta.biome}：中心星位应位于地图横向中心附近`);
          near(pair2[0]!.y, map.height / 2, Math.min(map.width, map.height) * 0.18 + 2, `${meta.biome}：中心星位应位于地图纵向中心附近`);
          for (const site of sites) {
            assert.ok(
              isPassableAt(map, site.x, site.y, DEFAULT_CLEARANCE_RADIUS),
              `${meta.biome}：星位 #${site.index} 不可通行`,
            );
            assert.ok(!isLethalAtPoint(map, site.x, site.y), `${meta.biome}：星位 #${site.index} 落在致命地形`);
            if (map.player) {
              assert.ok(
                Math.hypot(site.x - map.player.x, site.y - map.player.y) >= 10,
                `${meta.biome}：星位 #${site.index} 距玩家出生点过近`,
              );
            }
            if (map.enemy) {
              assert.ok(
                Math.hypot(site.x - map.enemy.x, site.y - map.enemy.y) >= 10,
                `${meta.biome}：星位 #${site.index} 距敌方出生点过近`,
              );
            }
          }
        }
      });

      c.check('star-first-spawn', '开局 20s 首刷必出：一对 2 颗、pair0、存在 45s', () => {
        const field = new StarField(buildMapByBiome('plains'));
        field.step(19.99);
        assert.equal(field.activePickups.length, 0, '20s 前不应刷星');
        field.step(20);
        assert.equal(field.activePickups.length, 2, '首轮应刷出一对星');
        assert.ok(field.activePickups.every((star) => star.pair === 0), '首轮应为 pair0（西北 + 东南）');
        assert.ok(field.activePickups.every((star) => star.spawnedAt === 20));
        assert.ok(field.activePickups.every((star) => star.expiresAt === 65), '单颗星应存在 45s');
      });

      c.check('star-expire-cooldown', '一对星消失后进入 15s 冷却，之后可再次刷新', () => {
        const field = new StarField(buildMapByBiome('plains'));
        field.spawnPair(0);
        field.step(45.01);
        assert.equal(field.activePickups.length, 0, '45s 后星应超时消失');
        near(field.nextSpawnAt, 60.01, 1e-9, '下一轮应在 15s 冷却后');
        let spawned = false;
        for (let time = 60.01; time <= 120; time += 0.5) {
          field.step(time);
          if (field.activePickups.length > 0) {
            spawned = true;
            break;
          }
        }
        assert.ok(spawned, '冷却结束后应能再次刷星');
      });

      c.check('star-pickup-competition', '拾取竞争：最近优先、同距按输入顺序、同帧可各拿一颗', () => {
        const field = new StarField(buildMapByBiome('plains'));
        const [first, second] = field.spawnPair(0);
        assert.ok(first && second);
        const results = field.collectAll(0, [
          { id: 'player', x: first.x, y: first.y, alive: true },
          { id: 'enemy', x: second.x, y: second.y, alive: true },
        ]);
        assert.equal(results.length, 2, '两台坦克应各拾取一颗');
        assert.equal(results[0]!.ownerId, 'player');
        assert.equal(results[1]!.ownerId, 'enemy');
        assert.equal(field.activePickups.length, 0);
        near(field.nextSpawnAt, 15, 1e-9, '拾取完一对后应进入 15s 冷却');

        const field2 = new StarField(buildMapByBiome('plains'));
        const one = field2.spawnPair(0)[0]!;
        const tie = field2.collectAll(0, [
          { id: 'player', x: one.x, y: one.y, alive: true },
          { id: 'enemy', x: one.x, y: one.y, alive: true },
        ]);
        assert.equal(tie[0]!.ownerId, 'player', '同距时数组顺序在前的坦克优先');
      });

      c.check('star-deterministic-roll', '刷新骰子只依赖地图与序号，双方 P2P 无需交换随机数', () => {
        for (let seq = 0; seq < 12; seq += 1) {
          const a = deterministicStarRoll(seq, 'plains');
          const b = deterministicStarRoll(seq, 'plains');
          assert.equal(a, b, `seq=${seq} 两次结果不一致`);
          assert.ok(a >= 0 && a < 1, `seq=${seq} 结果越界`);
        }
        assert.notEqual(deterministicStarRoll(0, 'plains'), deterministicStarRoll(0, 'city'));
      });

      c.check('star-multipliers', '星阶倍率：每星乘法叠乘，0 星为 1，3 星口径符合设计', () => {
        for (let level = 0; level <= STAR_MAX_LEVEL; level += 1) {
          near(starMaxHpMultiplier(level), Math.pow(STAR_PER_LEVEL.maxHp, level));
          near(starReloadMultiplier(level), Math.pow(STAR_PER_LEVEL.reload, level));
          near(starHullSpeedMultiplier(level), Math.pow(STAR_PER_LEVEL.hullSpeed, level));
          near(starTurretSpeedMultiplier(level), Math.pow(STAR_PER_LEVEL.turretSpeed, level));
        }
        near(starMaxHpMultiplier(3), 1.124864);
        near(starReloadMultiplier(3, true), Math.pow(STAR_PER_LEVEL.reload, 3) * STAR_OVERDRIVE.reload);
      });

      c.check('star-gamesim-pickup', 'GameSim 拾取两颗星：2 星、生命上限 ×1.04²、极速与炮塔转速同步生效', () => {
        const sim = new GameSim({
          map: buildMapByBiome('plains'),
          playerBlueprint: createDefaultUnitBlueprint('medium-tank'),
          enemyBlueprint: createDefaultUnitBlueprint('light-tank'),
          baseEnabled: false,
        });
        const baseMaxHp = sim.player.life.maxHp;
        const baseHull = hullDynamicsOf(sim.player);
        const basePlatform = platformDynamicsOf(sim.player);
        const pair = sim.stars.spawnPair(0);
        for (const pickup of pair) {
          sim.playerSim.x = pickup.x;
          sim.playerSim.y = pickup.y;
          sim.step(IDLE);
        }
        assert.equal(sim.player.starLevel, 2);
        near(sim.player.life.maxHp / baseMaxHp, Math.pow(1.04, 2));
        near(hullDynamicsOf(sim.player).maxSpeed / baseHull.maxSpeed, Math.pow(1.04, 2));
        near(
          platformDynamicsOf(sim.player).maxTurnSpeed / basePlatform.maxTurnSpeed,
          Math.pow(1.05, 2),
        );
      });

      c.check('star-gamesim-overflow-team', '满 3 星拾取溢出星：进入 20s 转移窗口，可转给队友', () => {
        const sim = new GameSim({
          map: buildMapByBiome('plains'),
          playerBlueprint: createDefaultUnitBlueprint('medium-tank'),
          enemyBlueprint: createDefaultUnitBlueprint('light-tank'),
          baseEnabled: false,
          starAllies: { player: 'enemy' },
        });
        applyTankStarLevel(sim.player, 3);
        const pair = sim.stars.spawnPair(0);
        sim.playerSim.x = pair[0]!.x;
        sim.playerSim.y = pair[0]!.y;
        sim.drainEvents();
        sim.step(IDLE);
        const events = sim.drainEvents();
        assert.ok(
          events.some((event) => event.type === 'starPickup' && event.overflow),
          '满星拾取应标记为溢出',
        );
        assert.equal(sim.player.starLevel, 3);
        assert.equal(sim.player.pendingOverflowStars, 1, '应先进入待转移窗口');
        assert.equal(sim.transferOverflowStar('player', 'enemy'), true);
        assert.equal(sim.player.pendingOverflowStars, 0);
        assert.equal(sim.enemy.starLevel, 1, '队友应获得 1 颗永久星');
      });

      c.check('star-gamesim-death-drop', '死亡掉落全部星且掉落物不可拾取，星阶与生命上限归零', () => {
        const map = buildMapByBiome('plains');
        const sim = new GameSim({
          map,
          playerBlueprint: createDefaultUnitBlueprint('medium-tank'),
          enemyBlueprint: createDefaultUnitBlueprint('light-tank'),
          baseEnabled: false,
        });
        const baseMaxHp = sim.player.life.maxHp;
        applyTankStarLevel(sim.player, 3);
        const lethal = findLethalPoint(map);
        sim.playerSim.x = lethal.x;
        sim.playerSim.y = lethal.y;
        sim.drainEvents();
        sim.step(IDLE);
        const events = sim.drainEvents();
        const drop = events.find((event) => event.type === 'starDrop');
        assert.ok(drop && drop.type === 'starDrop' && drop.stars === 3, '应掉落全部 3 颗星');
        assert.equal(sim.player.starLevel, 0);
        near(sim.player.life.maxHp, baseMaxHp, 1e-9, '死亡后生命上限应恢复基础值');
        assert.equal(sim.stars.activePickups.length, 0, '掉落的星不应留在星场');
      });

      c.check('star-deterministic-timeline', '双份确定性 GameSim 的刷星时间线完全一致（P2P 锁步）', () => {
        const makeSim = () =>
          new GameSim({
            map: buildMapByBiome('plains'),
            playerBlueprint: createDefaultUnitBlueprint('medium-tank'),
            enemyBlueprint: createDefaultUnitBlueprint('light-tank'),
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
          for (const event of a.drainEvents()) {
            if (event.type === 'starSpawn') timelineA.push(`${event.starId}@${a.simTime.toFixed(3)}`);
          }
          for (const event of b.drainEvents()) {
            if (event.type === 'starSpawn') timelineB.push(`${event.starId}@${b.simTime.toFixed(3)}`);
          }
        }
        assert.deepEqual(timelineA, timelineB);
        assert.ok(timelineA.length >= 2, '20s 后应至少刷出一对星');
        assert.deepEqual(
          a.stars.activePickups.map((pickup) => [pickup.id, pickup.x, pickup.y]),
          b.stars.activePickups.map((pickup) => [pickup.id, pickup.x, pickup.y]),
        );
        assert.equal(a.stars.nextSpawnAt, b.stars.nextSpawnAt);
      });

      c.check('star-rule-sanity', 'STAR_RULES 关键口径：上限 2 颗、最高 3 星、超载 30s、团队窗口 20s', () => {
        assert.equal(STAR_RULES.maxActiveStars, 2);
        assert.equal(STAR_MAX_LEVEL, 3);
        assert.equal(STAR_RULES.overdriveDuration, 30);
        assert.equal(STAR_RULES.overflowTransferWindow, 20);
        assert.ok(STAR_RULES.firstSpawnGuaranteed, '首轮必须必出');
      });
    },
  );
}