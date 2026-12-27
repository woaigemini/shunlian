/**
 * 基地接入整合版（GameSim）自动化测试
 *
 * 验证目标：
 * 1. 七张地图创建 GameSim：基地系统启用、有效地图 = 原地图 + 基地城墙体、出生点在基地停机坪；
 * 2. 基地三座防御炮塔接入既有弹道：副炮塔（机枪）与主炮塔（标准炮）自动索敌开火、炮弹命中敌方坦克扣血，
 *    且基地炮塔炮弹不污染玩家 / 敌方坦克的射击统计；
 * 3. 玩家炮弹经城门直射敌方基地核心：hitBase 事件按真实武器公式扣血；基地 HP 归零立即触发
 *    baseDestroyed + victory、冻结战场（不再推进 / 不再造成伤害），reset 后完整重开；
 * 4. 出生 / 复活走基地停机坪；基地被毁后不再允许重生；城墙体在整合层同样挡弹挡车。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildBaseWalls, resolveBasePlacements } from '../src/base';
import {
  GameSim,
  RESPAWN_DELAY,
  type SimEvent,
  type StepInput,
} from '../src/game/sim';
import { buildMapByBiome } from '../src/maps';
import {
  isLethalAtPoint,
  isPassableAt,
  raycastBulletWallDistance,
} from '../src/mapModel';
import type { BiomeId } from '../src/mapTerrain';
import { createDefaultUnitBlueprint, createSlotAssembly, type UnitBlueprint } from '../src/unit';
import { WEAPON_CATALOG } from '../src/weapons/catalog';

import { lightTestBlueprint } from './helpers/common';
const DT = 1 / 60;
const NO_INTENT = { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 };

function heavyTestBlueprint(): UnitBlueprint {
  const bp = createDefaultUnitBlueprint('heavy-tank', '测试重坦');
  bp.slots = [createSlotAssembly('heavy-cannon')];
  return bp;
}

function idleInput(overrides: Partial<StepInput> = {}): StepInput {
  return {
    dt: DT,
    chassisIntent: NO_INTENT,
    mouseAim: null,
    fireHeld: false,
    enemyFire: false,
    ...overrides,
  };
}

describe('基地接入 GameSim：地图与城墙体', () => {
  it('七张地图创建模拟时基地系统启用，有效地图追加双方基地城墙体，坦克出生在基地停机坪', () => {
    const biomes: readonly BiomeId[] = ['desert', 'plains', 'snow', 'volcano', 'city', 'neon', 'future'];
    for (const biome of biomes) {
      const raw = buildMapByBiome(biome);
      const sim = new GameSim({
        map: raw,
        playerBlueprint: heavyTestBlueprint(),
        enemyBlueprint: lightTestBlueprint(),
      });
      const placements = resolveBasePlacements(raw);
      const baseWalls = buildBaseWalls(placements);

      assert.equal(sim.baseBattle.active, true, `${biome} 基地系统应启用`);
      assert.equal(sim.map.walls.length, raw.walls.length + baseWalls.length, `${biome} 有效地图应追加基地城墙体`);
      assert.equal(raw.walls.length, sim.map.walls.length - baseWalls.length, '传入的原地图对象不应被修改');
      assert.equal(sim.baseBattle.map, sim.map);
      assert.equal(sim.baseBattle.bases.player.turrets.length, 3);
      assert.equal(sim.baseBattle.bases.enemy.turrets.length, 3);

      // 出生 / 复活点 = 基地前方停机坪（原出生点）
      assert.deepEqual({ x: sim.playerSim.x, y: sim.playerSim.y }, raw.player);
      assert.deepEqual({ x: sim.enemySim.x, y: sim.enemySim.y }, raw.enemy);
      assert.ok(isPassableAt(sim.map, sim.playerSim.x, sim.playerSim.y, 0.78), `${biome} 玩家出生点在有效地图中应可通行`);
      assert.ok(isPassableAt(sim.map, sim.enemySim.x, sim.enemySim.y, 0.78), `${biome} 敌方出生点在有效地图中应可通行`);

      // 特殊阵营城墙：敌方炮弹从侧翼被城墙挡断、只能从城门正面直射；己方炮弹/坦克不被自家城墙阻挡
      const p = placements.player;
      const flank = { x: p.center.x, y: p.center.y + 11 };
      assert.equal(
        isPassableAt(sim.map, p.center.x, p.center.y + 9.6, 0.78, 'enemy'),
        false,
        `${biome} 敌方坦克应被玩家基地侧墙挡住`,
      );
      assert.equal(
        isPassableAt(sim.map, p.center.x, p.center.y + 9.6, 0.78, 'player'),
        true,
        `${biome} 己方坦克应能穿过自家基地侧墙`,
      );
      assert.notEqual(
        raycastBulletWallDistance(sim.map, flank.x, flank.y, p.center.x, p.center.y, 'enemy'),
        null,
        `${biome} 侧墙应挡住敌方直射核心的炮弹`,
      );
      assert.equal(
        raycastBulletWallDistance(sim.map, flank.x, flank.y, p.center.x, p.center.y, 'player'),
        null,
        `${biome} 己方弹道不应被自家城墙阻挡`,
      );
      assert.equal(
        raycastBulletWallDistance(sim.map, p.center.x + 10.5, p.center.y + 3.7, p.center.x, p.center.y, 'enemy'),
        null,
        `${biome} 侧门方向应可直射核心`,
      );
    }
  });

  it('七张地图玩家坦克从基地停机坪直行即可经城门驶出瓮城（不卡门、不卡核心）', () => {
    const biomes: readonly BiomeId[] = ['desert', 'plains', 'snow', 'volcano', 'city', 'neon', 'future'];
    for (const biome of biomes) {
      const raw = buildMapByBiome(biome);
      const bp = createDefaultUnitBlueprint('medium-tank', '测试中坦');
      const sim = new GameSim({ map: raw, playerBlueprint: bp, enemyBlueprint: lightTestBlueprint() });
      const p = sim.baseBattle.placements.player;
      const startU = sim.playerSim.x - p.center.x;
      assert.ok(Math.abs(startU - 2.6) < 1e-6, `${biome} 出生停机坪应在核心前方 2.6 格（实测 ${startU}）`);

      for (let i = 0; i < Math.round(60 * 3); i += 1) {
        sim.step(idleInput({ chassisIntent: { drive: 1, turn: 0, leftTrack: 1, rightTrack: 1 } }));
      }
      const u = sim.playerSim.x - p.center.x;
      assert.ok(u > 7.5, `${biome} 玩家直行 3 秒应驶出城门（实测 u=${u.toFixed(2)}，城门 u=6.4）`);
      assert.ok(Math.abs(sim.playerSim.y - p.center.y) < 0.5, `${biome} 直行不应被城门挤偏`);
    }
  });

  it('开放测试图（出生点贴边）基地系统自动停用，原有对战流程不受影响', () => {
    const map = buildMapByBiome('plains');
    map.player = { x: 2.6, y: 2.6 };
    map.enemy = { x: 10.6, y: 2.6 };
    const sim = new GameSim({
      map,
      playerBlueprint: heavyTestBlueprint(),
      enemyBlueprint: lightTestBlueprint(),
    });
    assert.equal(sim.baseBattle.active, false);
    assert.equal(sim.map, map, '停用时有效地图保持原地图');
    assert.equal(sim.map.walls.length, map.walls.length);
  });
});

describe('基地接入 GameSim：多炮塔自动防御与弹道', () => {
  it('敌方轻坦驶到门楼塔前 10.3 格：两座副炮塔与主炮塔相继开火，炮弹命中扣血且不计入玩家统计', () => {
    const map = buildMapByBiome('plains');
    const sim = new GameSim({
      map,
      playerBlueprint: heavyTestBlueprint(),
      enemyBlueprint: lightTestBlueprint(),
    });
    assert.equal(sim.baseBattle.active, true);
    const playerBase = sim.baseBattle.placements.player;
    const center = playerBase.center;

    // 敌方轻坦停在门楼塔正前方（u=10.3，塔前 0.5 格）：主炮塔 2.3 格、两座角楼副炮塔各约 10.97 格（≤11）
    sim.enemySim.x = center.x + 10.3;
    sim.enemySim.y = center.y;
    const enemyHpBefore = sim.enemy.life.hp;

    const events: SimEvent[] = [];
    const shotTurretIndexes: number[] = [];
    let firstBaseShotTime = -1;
    for (let i = 0; i < Math.round(60 * 1.6); i += 1) {
      sim.step(idleInput());
      for (const ev of sim.drainEvents()) {
        events.push(ev);
        if (ev.type === 'baseShot' && ev.owner === 'player') {
          if (firstBaseShotTime < 0) firstBaseShotTime = sim.simTime;
          shotTurretIndexes.push(ev.turretIndex);
        }
      }
    }

    // 两座副炮塔（1/2）与主炮塔（0）都参与了开火
    assert.ok(shotTurretIndexes.includes(1) && shotTurretIndexes.includes(2), '两座副炮塔应自动索敌开火');
    assert.ok(shotTurretIndexes.includes(0), '主炮塔应自动索敌开火');
    assert.ok(firstBaseShotTime > 0 && firstBaseShotTime <= 0.62, `基地炮塔应在 1 秒内开火（实测 ${firstBaseShotTime.toFixed(2)}s）`);

    // 炮弹进入既有弹道系统：基地炮塔炮弹带 baseTurretIndex，命中坦克走真实扣血
    const hitEvents = events.filter((e) => e.type === 'hitTank' && e.target === 'enemy');
    assert.ok(hitEvents.length >= 1, '基地炮塔炮弹应命中敌方坦克');
    assert.ok(sim.enemy.life.hp < enemyHpBefore, '敌方坦克应被基地炮塔扣除真实血量');
    assert.ok(events.some((e) => e.type === 'baseShot' && e.owner === 'player' && e.turretIndex === 1));

    // 基地炮塔炮弹不计入玩家 / 敌方坦克的射击统计
    assert.equal(sim.stats.shots, 0, '玩家未开火，shots 应保持 0');
    assert.equal(sim.stats.hits, 0, '基地炮塔命中不应计入玩家 hits');
    assert.equal(sim.stats.enemyShots, 0, '敌方坦克未开火');
    assert.ok(sim.baseBattle.bases.player.turrets[1]!.shotsFired >= 1);
    assert.ok(sim.baseBattle.bases.player.turrets[0]!.shotsFired >= 1);
  });
});

describe('基地接入 GameSim：特殊阵营城墙（不挡己方，只挡敌方）', () => {
  it('己方坦克可直接穿过自家基地侧墙（不挡自己方）', () => {
    const map = buildMapByBiome('plains');
    const sim = new GameSim({
      map,
      playerBlueprint: heavyTestBlueprint(),
      enemyBlueprint: lightTestBlueprint(),
    });
    const center = sim.baseBattle.placements.player.center;
    // 把玩家放到自家侧墙外 2.0 格（墙线 y = center.y + 9.6），车头朝核心方向直行
    sim.playerSim.x = center.x;
    sim.playerSim.y = center.y + 11.6;
    sim.playerSim.hullAngle = -Math.PI / 2;
    for (let i = 0; i < Math.round(60 * 3); i += 1) {
      sim.step(idleInput({ chassisIntent: { drive: 1, turn: 0, leftTrack: 1, rightTrack: 1 } }));
    }
    assert.ok(
      sim.playerSim.y < center.y + 7.5,
      `己方坦克应穿过自家侧墙进入城内（实测 y 偏移 ${(sim.playerSim.y - center.y).toFixed(2)}）`,
    );
    // 同一面侧墙对敌方仍不可通行
    assert.equal(isPassableAt(sim.map, center.x, center.y + 9.6, 0.85, 'enemy'), false);
  });

  it('己方炮弹穿过自家城墙命中侧翼敌人，且不触发撞墙', () => {
    const map = buildMapByBiome('plains');
    const sim = new GameSim({
      map,
      playerBlueprint: heavyTestBlueprint(),
      enemyBlueprint: lightTestBlueprint(),
    });
    const center = sim.baseBattle.placements.player.center;
    // 敌方轻坦停在玩家基地侧墙外 12 格：玩家炮口到目标连线穿过自家侧墙（v=9.6）
    sim.enemySim.x = center.x;
    sim.enemySim.y = center.y + 12;
    const enemyHpBefore = sim.enemy.life.hp;
    sim.playerSim.hullAngle = Math.atan2(
      sim.enemySim.y - sim.playerSim.y,
      sim.enemySim.x - sim.playerSim.x,
    );
    for (const t of sim.playerSim.turrets) {
      t.angle = sim.playerSim.hullAngle;
      t.omega = 0;
    }
    sim.drainEvents();

    let hitEnemy = false;
    let wallHitBefore = false;
    for (let i = 0; i < 90 && !hitEnemy; i += 1) {
      sim.step(idleInput({ mouseAim: { x: sim.enemySim.x, y: sim.enemySim.y }, fireHeld: i === 0 }));
      for (const ev of sim.drainEvents()) {
        if (ev.type === 'hitWall') wallHitBefore = true;
        if (ev.type === 'hitTank' && ev.target === 'enemy') hitEnemy = true;
      }
    }
    assert.equal(wallHitBefore, false, '己方炮弹穿自家城墙不应触发撞墙');
    assert.equal(hitEnemy, true, '己方炮弹应穿过自家城墙命中侧翼敌人');
    assert.ok(sim.enemy.life.hp < enemyHpBefore);
  });

  it('敌方坦克从侧墙外射击城内玩家：炮弹被玩家基地城墙拦截，不伤玩家', () => {
    const map = buildMapByBiome('plains');
    const sim = new GameSim({
      map,
      playerBlueprint: heavyTestBlueprint(),
      enemyBlueprint: lightTestBlueprint(),
    });
    const center = sim.baseBattle.placements.player.center;
    sim.enemySim.x = center.x;
    sim.enemySim.y = center.y + 12;
    const aimAngle = Math.atan2(sim.playerSim.y - sim.enemySim.y, sim.playerSim.x - sim.enemySim.x);
    sim.enemySim.hullAngle = aimAngle;
    for (const t of sim.enemySim.turrets) {
      t.angle = aimAngle;
      t.omega = 0;
    }
    const playerHpBefore = sim.player.life.hp;
    sim.drainEvents();

    let enemyShellHitWall = false;
    let playerDamaged = false;
    for (let i = 0; i < Math.round(60 * 2.5); i += 1) {
      sim.step(idleInput({ enemyFire: true }));
      for (const ev of sim.drainEvents()) {
        if (ev.type === 'hitWall') enemyShellHitWall = true;
        if (ev.type === 'hitTank' && ev.target === 'player') playerDamaged = true;
      }
    }
    assert.equal(enemyShellHitWall, true, '敌方炮弹应被玩家基地侧墙拦截');
    assert.equal(playerDamaged, false, '被城墙拦截后不应伤到城内玩家');
    assert.equal(sim.player.life.hp, playerHpBefore);
  });
});

describe('基地接入 GameSim：炮弹打基地、胜负与重置', () => {
  it('重炮经城门命中敌方基地：hitBase 按 520 扣血；再补一炮打爆 → baseDestroyed + victory 冻结战场，reset 重开', () => {
    const map = buildMapByBiome('plains');
    const sim = new GameSim({
      map,
      playerBlueprint: heavyTestBlueprint(),
      enemyBlueprint: lightTestBlueprint(),
    });
    const enemyBase = sim.baseBattle.placements.enemy;
    const center = enemyBase.center;

    // 把敌方坦克移出射界，玩家重坦停在敌方右侧门洞正前（局部 u=10.5, v=3.7）瞄准核心
    sim.enemySim.x = center.x - 60;
    sim.enemySim.y = center.y + 40;
    sim.playerSim.x = center.x - 10.5;
    sim.playerSim.y = center.y + 3.7;
    const aimAngle = Math.atan2(center.y - sim.playerSim.y, center.x - sim.playerSim.x);
    sim.playerSim.hullAngle = aimAngle;
    for (const t of sim.playerSim.turrets) {
      t.angle = aimAngle;
      t.omega = 0;
    }
    sim.drainEvents();

    // 先把敌方基地打到 600 HP（不毁）：第一发 520 满穿后剩 80，第二发补刀打爆
    const pre = sim.baseBattle.applyDamage('enemy', 2400);
    assert.equal(pre.destroyedNow, false);
    assert.equal(sim.baseBattle.bases.enemy.hp, 600);

    const events: SimEvent[] = [];
    let victory: Extract<SimEvent, { type: 'victory' }> | null = null;
    for (let i = 0; i < Math.round(60 * 5.5) && !victory; i += 1) {
      // 按住扳机：重炮 3.0s 装填完成后自动补第二发
      sim.step(idleInput({ mouseAim: { x: center.x, y: center.y }, fireHeld: true }));
      for (const ev of sim.drainEvents()) {
        events.push(ev);
        if (ev.type === 'victory') victory = ev;
      }
    }

    const hitBases = events.filter((e): e is Extract<SimEvent, { type: 'hitBase' }> => e.type === 'hitBase');
    assert.equal(hitBases.length, 2, '两发重炮都应经城门命中敌方基地核心');
    const first = hitBases[0]!;
    assert.equal(first.target, 'enemy');
    assert.equal(first.penetrated, true);
    assert.equal(first.damage, WEAPON_CATALOG['heavy-cannon'].damage);
    assert.equal(first.hpAfter, 80);
    assert.equal(first.destroyedNow, false);
    const second = hitBases[1]!;
    assert.equal(second.target, 'enemy');
    assert.equal(second.damage, 80, '第二发实际扣血为剩余 80 HP');
    assert.equal(second.hpAfter, 0);
    assert.equal(second.destroyedNow, true);
    assert.ok(events.some((e) => e.type === 'baseDestroyed' && e.side === 'enemy'), '应产生 baseDestroyed 事件');
    assert.ok(victory && victory.winner === 'player', '应判定玩家胜利');
    // 防守方基地炮塔也在真实还击：玩家重坦应被主炮塔命中过，但未被击毁（保证对局能打完）
    assert.ok(events.some((e) => e.type === 'hitTank' && e.target === 'player'), '敌方基地炮塔应还击玩家');
    assert.equal(sim.player.alive, true);

    assert.equal(sim.baseBattle.isOver, true);
    assert.equal(sim.baseBattle.winner, 'player');
    assert.equal(sim.baseBattle.bases.enemy.alive, false);
    assert.equal(sim.baseBattle.canRespawn('enemy'), false);
    assert.equal(sim.stats.hits, 0, '打基地不计入坦克命中统计');
    assert.equal(sim.shells.length, 0, '对局结束应清空在飞炮弹');

    // 冻结战场：继续步进不再推进时间、不再产生事件或伤害
    const timeAtEnd = sim.simTime;
    const hpAtEnd = sim.baseBattle.bases.player.hp;
    for (let i = 0; i < 60; i += 1) {
      sim.step(idleInput({ fireHeld: true, enemyFire: true }));
    }
    assert.equal(sim.simTime, timeAtEnd, '对局结束后 simTime 应冻结');
    assert.deepEqual(sim.drainEvents(), [], '对局结束后不应再产生任何事件');
    assert.equal(sim.baseBattle.bases.player.hp, hpAtEnd);

    // reset 完整重开：基地满耐久、炮塔复位、对局未结束、炮弹清空
    sim.reset();
    assert.equal(sim.baseBattle.isOver, false);
    assert.equal(sim.baseBattle.winner, null);
    assert.equal(sim.baseBattle.bases.enemy.hp, 3000);
    assert.equal(sim.baseBattle.bases.enemy.alive, true);
    assert.equal(sim.baseBattle.canRespawn('player'), true);
    assert.equal(sim.baseBattle.canRespawn('enemy'), true);
    assert.equal(sim.shells.length, 0);
    assert.equal(sim.simTime, 0);
  });

  it('标准炮命中敌方基地只扣部分伤害（156.44，含攻城穿深加成），未打爆时不触发胜负', () => {
    const map = buildMapByBiome('plains');
    const bp = createDefaultUnitBlueprint('medium-tank', '测试中坦');
    bp.slots = [createSlotAssembly('standard-cannon')];
    const sim = new GameSim({ map, playerBlueprint: bp, enemyBlueprint: lightTestBlueprint() });
    const enemyBase = sim.baseBattle.placements.enemy;
    const center = enemyBase.center;

    sim.enemySim.x = center.x - 60;
    sim.enemySim.y = center.y + 40;
    // 经敌方右侧门洞（局部 u=10.5, v=3.7）正对核心
    sim.playerSim.x = center.x - 10.5;
    sim.playerSim.y = center.y + 3.7;
    const aimAngle = Math.atan2(center.y - sim.playerSim.y, center.x - sim.playerSim.x);
    sim.playerSim.hullAngle = aimAngle;
    for (const t of sim.playerSim.turrets) {
      t.angle = aimAngle;
      t.omega = 0;
    }
    sim.drainEvents();

    const fireInput = idleInput({ mouseAim: { x: center.x, y: center.y }, fireHeld: true });
    let hitBase: Extract<SimEvent, { type: 'hitBase' }> | null = null;
    for (let i = 0; i < 60 && !hitBase; i += 1) {
      sim.step(i === 0 ? fireInput : idleInput({ mouseAim: { x: center.x, y: center.y } }));
      for (const ev of sim.drainEvents()) {
        if (ev.type === 'hitBase') hitBase = ev;
      }
    }
    assert.ok(hitBase, '标准炮炮弹应经城门命中敌方基地');
    assert.equal(hitBase.penetrated, false);
    assert.equal(hitBase.damage > 156 && hitBase.damage < 157, true, `标准炮应造成约 156.44 伤害（实测 ${hitBase.damage}）`);
    assert.equal(hitBase.destroyedNow, false);
    assert.equal(sim.baseBattle.isOver, false);
    assert.equal(sim.baseBattle.winner, null);
    assert.ok(Math.abs(sim.baseBattle.bases.enemy.hp - (3000 - hitBase.damage)) < 1e-6);
  });

  it('城墙可被破坏：重炮 1 发轰塌敌方侧墙一段，第二发经破口命中基地核心；reset 恢复墙体', () => {
    const map = buildMapByBiome('plains');
    const sim = new GameSim({ map, playerBlueprint: heavyTestBlueprint(), enemyBlueprint: lightTestBlueprint() });
    const enemyBase = sim.baseBattle.placements.enemy;
    const center = enemyBase.center;
    // 敌方轻坦移出射界；玩家重炮停在敌方侧墙外 4.4 格、正对侧墙中段（局部 u=-1.4, v=14），先轰墙段中点 (-1.4, 9.6)
    sim.enemySim.x = center.x - 70;
    sim.enemySim.y = center.y + 45;
    sim.playerSim.x = center.x + 1.4;
    sim.playerSim.y = center.y + 14;
    const aimAngle = Math.atan2(center.y - sim.playerSim.y, center.x - sim.playerSim.x);
    sim.playerSim.hullAngle = aimAngle;
    for (const t of sim.playerSim.turrets) {
      t.angle = aimAngle;
      t.omega = 0;
    }
    sim.drainEvents();

    const wallPoint = { x: center.x + 1.4, y: center.y + 9.6 };
    const events: SimEvent[] = [];
    let wallDestroyedAt = -1;
    let hitBase: Extract<SimEvent, { type: 'hitBase' }> | null = null;
    for (let i = 0; i < Math.round(60 * 6.5) && !hitBase; i += 1) {
      const aim = wallDestroyedAt >= 0 ? center : wallPoint;
      sim.step(idleInput({ mouseAim: { x: aim.x, y: aim.y }, fireHeld: true }));
      for (const ev of sim.drainEvents()) {
        events.push(ev);
        if (ev.type === 'wallDestroyed' && ev.wallId.startsWith('base-wall-enemy-')) wallDestroyedAt = sim.simTime;
        if (ev.type === 'hitBase' && ev.target === 'enemy') hitBase = ev;
      }
    }

    const hitWall = events.find(
      (e): e is Extract<SimEvent, { type: 'hitWall' }> => e.type === 'hitWall' && e.wallId !== null && e.wallId.startsWith('base-wall-enemy-'),
    );
    assert.ok(hitWall, '重炮应命中敌方基地侧墙');
    assert.equal(hitWall.damage, 520, '重炮满穿 520 伤害正好打空砖墙 520 HP');
    assert.equal(hitWall.hpAfter, 0);
    assert.equal(hitWall.destroyed, true);
    assert.equal(hitWall.wallName.length > 0, true);
    assert.ok(wallDestroyedAt > 0, '应产生 wallDestroyed 事件');
    assert.equal(sim.map.walls.some((w) => w.id === hitWall.wallId), false, '被毁墙段应从有效地图移除');
    assert.equal(sim.wallStates.get(hitWall.wallId!)!.alive, false);
    assert.ok(hitBase, '破口开放后第二发重炮应命中基地核心');
    assert.equal(hitBase!.destroyedNow, false);
    assert.equal(hitBase!.damage, 520, '炮口距核心约 12.5 格仍在 13 格满伤区内');
    assert.equal(sim.baseBattle.bases.enemy.hp, 3000 - 520);
    // 破口对敌方坦克也开放：被毁墙段中点可通行（清空 0.85 净空）
    assert.equal(isPassableAt(sim.map, wallPoint.x, wallPoint.y, 0.85, 'enemy'), true, '破口应允许坦克通行');

    // reset 恢复墙体与耐久
    sim.reset();
    assert.equal(sim.map.walls.some((w) => w.id === hitWall.wallId), true, 'reset 后墙段应恢复');
    assert.equal(sim.wallStates.get(hitWall.wallId!)!.alive, true);
    assert.equal(sim.wallStates.get(hitWall.wallId!)!.hp, 520);
    assert.equal(sim.baseBattle.bases.enemy.hp, 3000);
  });

  it('标准炮打砖墙：每发 240 伤害，需 3 发摧毁；前两发只掉血不摧毁', () => {
    const map = buildMapByBiome('plains');
    const bp = createDefaultUnitBlueprint('medium-tank', '测试中坦');
    bp.slots = [createSlotAssembly('standard-cannon')];
    const sim = new GameSim({ map, playerBlueprint: bp, enemyBlueprint: lightTestBlueprint() });
    const enemyBase = sim.baseBattle.placements.enemy;
    const center = enemyBase.center;
    sim.enemySim.x = center.x - 70;
    sim.enemySim.y = center.y + 45;
    sim.playerSim.x = center.x;
    sim.playerSim.y = center.y + 14;
    const aimAngle = Math.atan2(center.y - sim.playerSim.y, center.x - sim.playerSim.x);
    sim.playerSim.hullAngle = aimAngle;
    for (const t of sim.playerSim.turrets) {
      t.angle = aimAngle;
      t.omega = 0;
    }
    sim.drainEvents();
    const wallPoint = { x: center.x + 1.4, y: center.y + 9.6 };
    sim.playerSim.x = center.x + 1.4;
    const wallHits: Array<Extract<SimEvent, { type: 'hitWall' }>> = [];
    // 标准炮单发装填 2.2s：3 发需要 4.4s，留出 5s 窗口让第三发落地
    for (let i = 0; i < Math.round(60 * 5.0); i += 1) {
      sim.step(idleInput({ mouseAim: wallPoint, fireHeld: true }));
      for (const ev of sim.drainEvents()) {
        if (ev.type === 'hitWall' && ev.wallId !== null && ev.wallId.startsWith('base-wall-enemy-')) wallHits.push(ev);
      }
    }
    assert.equal(wallHits.length, 3, '标准炮 3 发应打空砖墙 520 HP');
    assert.equal(wallHits[0]!.damage, 240, '标准炮对 DEF 190 砖墙满穿 240 伤害');
    assert.equal(wallHits[0]!.hpAfter, 280);
    assert.equal(wallHits[0]!.destroyed, false);
    assert.equal(wallHits[1]!.destroyed, false);
    assert.equal(wallHits[1]!.hpAfter, 40);
    assert.equal(wallHits[2]!.destroyed, true);
    assert.equal(wallHits[2]!.hpAfter, 0);
  });

  it('炮塔可被破坏：重炮 3 发摧毁门楼塔顶主炮塔（塔墙独立仍在）；被毁后停火且不再被炮弹命中', () => {
    const map = buildMapByBiome('plains');
    const sim = new GameSim({ map, playerBlueprint: heavyTestBlueprint(), enemyBlueprint: lightTestBlueprint() });
    const enemyBase = sim.baseBattle.placements.enemy;
    const center = enemyBase.center;
    const mainTurret = enemyBase.turrets[0]!.position;
    // 敌方轻坦移出射界；玩家重炮停在门楼塔正前方 4 格（局部 u=12, v=0）瞄准主炮塔
    sim.enemySim.x = center.x - 70;
    sim.enemySim.y = center.y + 45;
    sim.playerSim.x = center.x - 12;
    sim.playerSim.y = center.y;
    sim.playerSim.hullAngle = 0;
    for (const t of sim.playerSim.turrets) {
      t.angle = 0;
      t.omega = 0;
    }
    sim.drainEvents();

    const turretHits: Array<Extract<SimEvent, { type: 'hitTurret' }>> = [];
    let destroyedAt = -1;
    for (let i = 0; i < Math.round(60 * 8.5) && destroyedAt < 0; i += 1) {
      sim.step(idleInput({ mouseAim: { x: mainTurret.x, y: mainTurret.y }, fireHeld: true }));
      for (const ev of sim.drainEvents()) {
        if (ev.type === 'hitTurret' && ev.target === 'enemy' && ev.turretIndex === 0) {
          turretHits.push(ev);
          if (ev.destroyedNow) destroyedAt = sim.simTime;
        }
      }
    }
    assert.equal(turretHits.length, 3, '重炮 3 发应摧毁 1200 HP 主炮塔');
    assert.equal(turretHits[0]!.damage, 520);
    assert.equal(turretHits[0]!.hpAfter, 680);
    assert.equal(turretHits[1]!.hpAfter, 160);
    assert.equal(turretHits[2]!.hpAfter, 0);
    assert.equal(turretHits[2]!.destroyedNow, true);
    assert.equal(sim.baseBattle.bases.enemy.turrets[0]!.alive, false);
    assert.equal(sim.baseBattle.bases.enemy.alive, true, '主炮塔被毁不等于基地被毁');
    assert.equal(sim.baseBattle.bases.enemy.hp, 3000, '瞄准炮塔的炮弹不会穿透到核心');
    // 炮塔独立耐久：门楼塔墙体仍完好
    assert.equal(
      sim.map.walls.some((w) => w.shape === 'circle' && w.id.startsWith('base-wall-enemy-')),
      true,
      '门楼塔墙应仍在',
    );

    // 被毁后停火：主炮塔 shotsFired 不再增长
    const shotsAtDestroy = sim.baseBattle.bases.enemy.turrets[0]!.shotsFired;
    const afterEvents: SimEvent[] = [];
    for (let i = 0; i < Math.round(60 * 2); i += 1) {
      sim.step(idleInput());
      afterEvents.push(...sim.drainEvents());
    }
    assert.equal(sim.baseBattle.bases.enemy.turrets[0]!.shotsFired, shotsAtDestroy, '被毁主炮塔不应再开火');
    assert.equal(afterEvents.some((e) => e.type === 'baseShot' && e.owner === 'enemy' && e.turretIndex === 0), false);

    // 再朝原主炮塔中心开一炮（2s 窗口只够击发 1 发）：炮塔已毁不再产生 hitTurret，炮弹命中其下的门楼塔墙
    const wallHits: Array<Extract<SimEvent, { type: 'hitWall' }>> = [];
    const laterTurrets: SimEvent[] = [];
    for (let i = 0; i < Math.round(60 * 2); i += 1) {
      sim.step(idleInput({ mouseAim: { x: mainTurret.x, y: mainTurret.y }, fireHeld: true }));
      for (const ev of sim.drainEvents()) {
        if (ev.type === 'hitWall' && ev.wallId !== null && ev.wallId.startsWith('base-wall-enemy-')) wallHits.push(ev);
        if (ev.type === 'hitTurret' && ev.turretIndex === 0) laterTurrets.push(ev);
      }
    }
    assert.equal(laterTurrets.length, 0, '已毁炮塔不应再被炮弹命中');
    assert.ok(wallHits.length >= 1, '炮弹应改为命中门楼塔墙');
    assert.equal(sim.baseBattle.bases.enemy.hp, 3000, '门楼塔墙挡住这一发炮弹，核心仍未受伤');
  });

  it('基地为复活点：阵亡后延迟在基地停机坪满血重生；基地被毁后不再允许重生', () => {
    const map = buildMapByBiome('plains');
    const sim = new GameSim({
      map,
      playerBlueprint: heavyTestBlueprint(),
      enemyBlueprint: lightTestBlueprint(),
    });
    const spawn = sim.baseBattle.getSpawn('player');

    // 找到一处致命地形（河流），把玩家送进去触发殉爆
    let lethal: { x: number; y: number } | null = null;
    for (let y = 2; y < map.height && !lethal; y += 2) {
      for (let x = 2; x < map.width; x += 2) {
        if (isLethalAtPoint(sim.map, x, y)) {
          lethal = { x, y };
          break;
        }
      }
    }
    assert.ok(lethal, '平原地图应存在致命河流');
    sim.playerSim.x = lethal.x;
    sim.playerSim.y = lethal.y;

    let exploded = false;
    let respawned = false;
    let respawnAt: { x: number; y: number } | null = null;
    for (let i = 0; i < Math.ceil((RESPAWN_DELAY + 1.5) / DT) && !respawned; i += 1) {
      sim.step(idleInput());
      for (const ev of sim.drainEvents()) {
        if (ev.type === 'explode' && ev.owner === 'player') exploded = true;
        if (ev.type === 'respawn' && ev.owner === 'player') {
          respawned = true;
          respawnAt = { x: ev.x, y: ev.y };
        }
      }
    }
    assert.equal(exploded, true, '驶入致命河流应触发核心殉爆');
    assert.equal(respawned, true, '应在延迟后重生');
    assert.ok(respawnAt && Math.hypot(respawnAt.x - spawn.x, respawnAt.y - spawn.y) < 1e-6, '应重生在基地前方停机坪');
    assert.equal(sim.player.life.hp, sim.player.life.maxHp);
    assert.ok(Math.hypot(sim.playerSim.x - spawn.x, sim.playerSim.y - spawn.y) < 1e-6);

    // 基地被毁后不再允许重生
    sim.baseBattle.applyDamage('player', 999999);
    assert.equal(sim.baseBattle.isOver, true);
    assert.equal(sim.baseBattle.canRespawn('player'), false);
    assert.equal(sim.baseBattle.canRespawn('enemy'), false);
  });

  it('城墙体与基地核心在整合层阻挡车体：玩家无法驶入基地核心，会被推出核心外', () => {
    const map = buildMapByBiome('plains');
    const sim = new GameSim({
      map,
      playerBlueprint: heavyTestBlueprint(),
      enemyBlueprint: lightTestBlueprint(),
    });
    const center = sim.baseBattle.placements.player.center;
    // 把玩家放在核心圆心（基地核心是实体障碍）
    sim.playerSim.x = center.x;
    sim.playerSim.y = center.y;
    sim.step(idleInput());
    const d = Math.hypot(sim.playerSim.x - center.x, sim.playerSim.y - center.y);
    assert.ok(d >= 1.5 + 0.78 - 1e-3, `玩家应被推出基地核心（实测中心距 ${d.toFixed(2)} 格）`);
  });
});
