/**
 * 人机对战 · 作战程序测试：
 * - 12 套战术脚本定义完整、ID 唯一；
 * - 团队编队（1v1 / 2v2 / 3v3）生成正确的敌我单位数量与 AI 控制器；
 * - 机器人会主动移动、进入射程后开火并造成真实伤害；
 * - 不同作战程序在相同战场下产生不同的走位倾向；
 * - A* 寻路网格能绕过墙体到达目标。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { GameSim } from '../src/game/sim';
import { createDefaultUnitBlueprint } from '../src/unit';
import type { MapState, MapWall } from '../src/mapModel';
import { T_RIVER } from '../src/mapTerrain';
import { BOT_TACTICS, assignTeamTactics, botDifficultyById, botTacticById, defaultTacticForDifficulty } from '../src/game/bot/tactics';
import { BotPathGrid } from '../src/game/bot/path';

const DT = 1 / 60;
const IDLE = { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 } as const;

function makeArena(width = 64, height = 40, walls: MapWall[] = []): MapState {
  return {
    format: 'continuous',
    version: 3,
    id: `bot-arena-${width}x${height}`,
    name: 'bot arena',
    biome: 'plains',
    width,
    height,
    baseVisionRadius: 24,
    terrains: [],
    walls,
    landmarks: [],
    player: { x: 12, y: height / 2 },
    enemy: { x: width - 12, y: height / 2 },
  } as MapState;
}

function idleInput(enemyFire = true) {
  return {
    dt: DT,
    chassisIntent: IDLE,
    mouseAim: null,
    fireHeld: false,
    enemyFire,
    detectorHeld: false,
  };
}

describe('人机对战 · 作战程序目录', () => {
  it('12 套战术脚本全部登记且字段完整、ID 唯一', () => {
    assert.equal(BOT_TACTICS.length, 12);
    const ids = new Set(BOT_TACTICS.map((tactic) => tactic.id));
    assert.equal(ids.size, BOT_TACTICS.length);
    for (const tactic of BOT_TACTICS) {
      assert.ok(tactic.name.length >= 2, `${tactic.id} 缺少中文名`);
      assert.ok(tactic.description.length >= 10, `${tactic.id} 缺少说明`);
      assert.ok(tactic.engageRangeFactor > 0 && tactic.engageRangeFactor <= 1.2);
      assert.equal(typeof tactic.orbit, 'boolean');
      assert.ok(['nearest', 'lowest-hp'].includes(tactic.targetPriority));
      assert.ok(['advance', 'rush-base', 'defend', 'flank', 'hold-mid'].includes(tactic.movement));
    }
    assert.equal(botTacticById('charge-volley').charge, true);
    assert.equal(botTacticById('star-chaser').starFocus, true);
    assert.equal(botTacticById('defend').movement, 'defend');
  });

  it('4 档难度参数单调：难度越高瞄准容差越小、反应越快', () => {
    const easy = botDifficultyById('easy');
    const normal = botDifficultyById('normal');
    const hard = botDifficultyById('hard');
    const nightmare = botDifficultyById('nightmare');
    assert.ok(easy.aimToleranceRad > normal.aimToleranceRad);
    assert.ok(normal.aimToleranceRad > hard.aimToleranceRad);
    assert.ok(hard.aimToleranceRad > nightmare.aimToleranceRad);
    assert.ok(easy.aimErrorRad > normal.aimErrorRad);
    assert.ok(normal.aimErrorRad > hard.aimErrorRad);
    assert.ok(hard.aimErrorRad > nightmare.aimErrorRad);
    assert.ok(easy.fireRangeFactor < normal.fireRangeFactor);
    assert.ok(normal.fireRangeFactor < hard.fireRangeFactor);
    assert.ok(easy.reactionTime > normal.reactionTime);
    assert.ok(normal.reactionTime > hard.reactionTime);
    assert.ok(hard.reactionTime > nightmare.reactionTime);
    assert.equal(easy.leadTargets, false);
    assert.equal(nightmare.leadTargets, true);
  });

  it('团队战术分配：同队前几个位置尽量不重复，数量与请求一致', () => {
    const enemy = assignTeamTactics('enemy', 3, 2);
    assert.equal(enemy.length, 3);
    assert.equal(new Set(enemy).size, 3);
    assert.equal(assignTeamTactics('player', 2, 0).length, 2);
    assert.equal(assignTeamTactics('enemy', 1, 1, 'easy')[0], 'skirmish');
    assert.equal(assignTeamTactics('enemy', 1, 1, 'normal')[0], 'hunter');
    assert.equal(assignTeamTactics('enemy', 1, 1, 'hard')[0], 'focus-weak');
    assert.equal(assignTeamTactics('enemy', 1, 1, 'nightmare')[0], 'charge-volley');
    assert.equal(defaultTacticForDifficulty('easy'), 'balanced');
    assert.equal(defaultTacticForDifficulty('hard'), 'hunter');
    assert.equal(defaultTacticForDifficulty('nightmare'), 'focus-weak');
  });
});

describe('人机对战 · 团队编队', () => {
  it('3v3 生成玩家 + 2 友方 AI + 3 敌方 AI，全部 AI 均绑定作战程序', () => {
    const sim = new GameSim({
      map: makeArena(),
      playerBlueprint: createDefaultUnitBlueprint('medium-tank'),
      enemyBlueprint: createDefaultUnitBlueprint('medium-tank'),
      team: { enemies: 3, allies: 2, difficulty: 'normal', tacticSeed: 7 },
    });
    assert.equal(sim.units.length, 6);
    assert.equal(sim.aliveUnitsOf('player').length, 3);
    assert.equal(sim.aliveUnitsOf('enemy').length, 3);
    const allyUnits = sim.units.filter((unit) => unit.side === 'player' && !unit.isPlayer);
    const enemyUnits = sim.units.filter((unit) => unit.side === 'enemy');
    assert.equal(allyUnits.length, 2);
    assert.equal(enemyUnits.length, 3);
    for (const unit of [...allyUnits, ...enemyUnits]) {
      assert.ok(unit.bot, `${unit.key} 应绑定 BotController`);
      assert.ok(unit.bot!.tactic.name.length > 0);
    }
    // 出生点互不重叠
    for (let i = 0; i < sim.units.length; i += 1) {
      for (let j = i + 1; j < sim.units.length; j += 1) {
        const a = sim.units[i]!;
        const b = sim.units[j]!;
        assert.ok(Math.hypot(a.spawn.x - b.spawn.x, a.spawn.y - b.spawn.y) > 1.5, `${a.key} 与 ${b.key} 出生点过近`);
      }
    }
  });

  it('3v3 自动编队的所有 AI 都会主动移动（没有完全静止的单位）', () => {
    const sim = new GameSim({
      map: makeArena(80, 44),
      playerBlueprint: createDefaultUnitBlueprint('medium-tank'),
      enemyBlueprint: createDefaultUnitBlueprint('medium-tank'),
      team: { enemies: 3, allies: 2, difficulty: 'normal', tacticSeed: 1 },
    });
    for (let i = 0; i < 60 * 15; i += 1) {
      sim.step(idleInput(false));
      sim.drainEvents();
    }
    for (const unit of sim.units) {
      if (unit.isPlayer || !unit.tank.alive) continue;
      const moved = Math.hypot(unit.sim.x - unit.spawn.x, unit.sim.y - unit.spawn.y);
      assert.ok(moved > 2, `${unit.key}（${unit.bot?.tactic.name}）不应静止不动（位移 ${moved.toFixed(1)}）`);
    }
  });

  it('2v2 生成玩家 + 1 友方 AI + 2 敌方 AI', () => {
    const sim = new GameSim({
      map: makeArena(),
      playerBlueprint: createDefaultUnitBlueprint('medium-tank'),
      enemyBlueprint: createDefaultUnitBlueprint('medium-tank'),
      team: { enemies: 2, difficulty: 'easy', tacticSeed: 3 },
    });
    assert.equal(sim.units.length, 4);
    assert.equal(sim.aliveUnitsOf('player').length, 2);
    assert.equal(sim.aliveUnitsOf('enemy').length, 2);
  });
});

describe('人机对战 · 机器人行为', () => {
  it('1v1 机器人会主动推进、进入射程后开火并造成真实伤害', () => {
    const sim = new GameSim({
      map: makeArena(),
      playerBlueprint: createDefaultUnitBlueprint('medium-tank'),
      enemyBlueprint: createDefaultUnitBlueprint('medium-tank'),
      team: { enemies: 1, allies: 0, difficulty: 'normal', tacticSeed: 1 },
    });
    const startX = sim.enemySim.x;
    let shotByEnemy = 0;
    let playerHit = 0;
    for (let i = 0; i < 60 * 12; i += 1) {
      sim.step(idleInput());
      for (const ev of sim.drainEvents()) {
        if (ev.type === 'shot' && ev.owner === 'enemy') shotByEnemy += 1;
        if (ev.type === 'hitTank' && ev.target === 'player') playerHit += 1;
      }
    }
    assert.ok(Math.abs(sim.enemySim.x - startX) > 5, '机器人应主动离开出生点推进');
    assert.ok(shotByEnemy > 0, '机器人进入射程后应开火');
    assert.ok(playerHit > 0, '机器人炮弹应真实命中玩家');
    assert.ok(sim.player.life.hp < sim.player.life.maxHp || !sim.player.alive, '玩家应被机器人造成伤害');
  });

  it('难度从简单到噩梦：首次命中时间依次提前（瞄准误差 / 反应速度 / 射程使用率生效）', () => {
    const run = (difficulty: 'easy' | 'normal' | 'hard' | 'nightmare') => {
      const sim = new GameSim({
        map: makeArena(),
        playerBlueprint: createDefaultUnitBlueprint('medium-tank'),
        enemyBlueprint: createDefaultUnitBlueprint('medium-tank'),
        team: { enemies: 1, allies: 0, difficulty, enemyTactics: ['balanced'], tacticSeed: 1 },
      });
      let firstHit = -1;
      for (let i = 0; i < 60 * 14 && firstHit < 0; i += 1) {
        sim.step(idleInput());
        for (const ev of sim.drainEvents()) {
          if (ev.type === 'hitTank' && ev.target === 'player') {
            firstHit = i / 60;
            break;
          }
        }
      }
      return firstHit;
    };
    const easy = run('easy');
    const normal = run('normal');
    const hard = run('hard');
    const nightmare = run('nightmare');
    assert.ok(easy > normal, `简单应比普通更晚命中（${easy.toFixed(2)} vs ${normal.toFixed(2)}）`);
    assert.ok(normal > hard, `普通应比困难更晚命中（${normal.toFixed(2)} vs ${hard.toFixed(2)}）`);
    assert.ok(hard > nightmare - 0.6, `噩梦应不晚于困难太多（${hard.toFixed(2)} vs ${nightmare.toFixed(2)}）`);
  });

  it('不同作战程序产生不同走位：守家防守停留在出生点，直冲基地主动推进', () => {
    const build = (tactic: 'defend' | 'rush-base') =>
      new GameSim({
        map: makeArena(80, 44),
        playerBlueprint: createDefaultUnitBlueprint('medium-tank'),
        enemyBlueprint: createDefaultUnitBlueprint('medium-tank'),
        team: { enemies: 1, allies: 0, difficulty: 'normal', enemyTactics: [tactic], tacticSeed: 1 },
      });
    const defender = build('defend');
    const rusher = build('rush-base');
    for (let i = 0; i < 60 * 8; i += 1) {
      defender.step(idleInput(false));
      rusher.step(idleInput(false));
      defender.drainEvents();
      rusher.drainEvents();
    }
    const defenderMoved = Math.abs(defender.enemySim.x - defender.enemyUnit.spawn.x);
    const rusherMoved = Math.abs(rusher.enemySim.x - rusher.enemyUnit.spawn.x);
    assert.ok(defenderMoved < 2, `守家程序不应离开出生点（实测 ${defenderMoved.toFixed(2)}）`);
    assert.ok(rusherMoved > 15, `直冲基地程序应主动推进（实测 ${rusherMoved.toFixed(2)}）`);
  });

  it('星阶抢星战术会在刷星后主动靠近星位', () => {
    const sim = new GameSim({
      map: makeArena(80, 44),
      playerBlueprint: createDefaultUnitBlueprint('medium-tank'),
      enemyBlueprint: createDefaultUnitBlueprint('medium-tank'),
      team: { enemies: 1, allies: 0, difficulty: 'normal', enemyTactics: ['star-chaser'], tacticSeed: 1 },
    });
    // 快进到首星刷新（20s）
    for (let i = 0; i < 60 * 21; i += 1) {
      sim.step(idleInput(false));
      sim.drainEvents();
    }
    const star = sim.stars.activePickups.find((pickup) => pickup.x >= 40);
    assert.ok(star, '敌方半场应已刷新一颗星');
    const before = Math.hypot(sim.enemySim.x - star.x, sim.enemySim.y - star.y);
    for (let i = 0; i < 60 * 3; i += 1) {
      sim.step(idleInput(false));
      sim.drainEvents();
    }
    const after = Math.hypot(sim.enemySim.x - star.x, sim.enemySim.y - star.y);
    assert.ok(after < before, `抢星程序应向星位靠近（${before.toFixed(1)} → ${after.toFixed(1)}）`);
  });
});

describe('人机对战 · 联机远程输入兼容', () => {
  it('enemyControlled 时远程底盘输入驱动敌方车体（不会被本地 AI 覆盖）', () => {
    const sim = new GameSim({
      map: makeArena(),
      playerBlueprint: createDefaultUnitBlueprint('medium-tank'),
      enemyBlueprint: createDefaultUnitBlueprint('medium-tank'),
    });
    const before = sim.enemySim.x;
    for (let i = 0; i < 60; i += 1) {
      sim.step({
        dt: DT,
        chassisIntent: IDLE,
        mouseAim: null,
        fireHeld: false,
        enemyControlled: true,
        enemyChassisIntent: { drive: 1, turn: 0, leftTrack: 1, rightTrack: 1 },
        enemyMouseAim: null,
        enemyFireHeld: false,
        enemyChargeHeld: false,
        enemyDetectorHeld: false,
      });
    }
    assert.ok(Math.abs(sim.enemySim.x - before) > 1, `远程输入应推进敌方车体（${before.toFixed(1)} → ${sim.enemySim.x.toFixed(1)}）`);
  });
});

describe('人机对战 · 河流 / 致命地形避让', () => {
  it('寻路与机器人走位不会把河流当航点，也不会开进河里自杀', () => {
    const river = {
      id: 'test-river',
      terrainId: T_RIVER,
      kind: 'rect' as const,
      x: 30,
      y: 4,
      w: 4,
      h: 32,
      radius: 0,
    };
    const map = { ...makeArena(64, 40), terrains: [river] };
    const grid = new BotPathGrid(map, 'enemy');
    const path = grid.findPath({ x: 12, y: 20 }, { x: 52, y: 20 });
    for (const point of path) {
      const inRiver = point.x >= 30 && point.x <= 34 && point.y >= 4 && point.y <= 36;
      assert.equal(inRiver, false, `寻路不应经过河心：${point.x},${point.y}`);
    }
    const sim = new GameSim({
      map,
      playerBlueprint: createDefaultUnitBlueprint('medium-tank'),
      enemyBlueprint: createDefaultUnitBlueprint('medium-tank'),
      team: { enemies: 1, allies: 0, difficulty: 'normal', enemyTactics: ['balanced'], tacticSeed: 1 },
    });
    let enemyDrowned = false;
    for (let i = 0; i < 60 * 25; i += 1) {
      sim.step(idleInput());
      for (const ev of sim.drainEvents()) {
        if (ev.type === 'lethal' && ev.owner === 'enemy') enemyDrowned = true;
      }
    }
    assert.equal(enemyDrowned, false, '机器人不应驶入河流自杀');
    assert.equal(sim.enemy.alive, true, '机器人应存活');
  });

  it('3v3 自动分配的友方 AI 不会拿到完全驻守的「守家防守」程序', () => {
    for (const difficulty of ['easy', 'normal', 'hard', 'nightmare'] as const) {
      const tactics = assignTeamTactics('player', 2, 0, difficulty);
      assert.equal(tactics.includes('defend'), false, `${difficulty} 自动友军不应分配守家防守`);
    }
  });
});

describe('人机对战 · A* 寻路', () => {
  it('寻路网格找到绕过墙体的路径，直线被完全挡住时仍能到达目标', () => {
    const wall: MapWall = {
      id: 'test-wall',
      wallId: 1,
      shape: 'rect',
      x: 30,
      y: 8,
      w: 2,
      h: 24,
      rotationDeg: 0,
      cornerRadius: 0,
    } as MapWall;
    const map = makeArena(64, 40, [wall]);
    const grid = new BotPathGrid(map, 'player');
    const path = grid.findPath({ x: 12, y: 20 }, { x: 52, y: 20 });
    assert.ok(path.length >= 2);
    for (let i = 1; i < path.length; i += 1) {
      const a = path[i - 1]!;
      const b = path[i]!;
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.5));
      for (let s = 0; s <= steps; s += 1) {
        const x = a.x + ((b.x - a.x) * s) / steps;
        const y = a.y + ((b.y - a.y) * s) / steps;
        const insideWall = x >= 30 && x <= 32 && y >= 8 && y <= 32;
        assert.equal(insideWall, false, '路径不应穿过墙体');
      }
    }
    const last = path[path.length - 1]!;
    assert.ok(Math.hypot(last.x - 52, last.y - 20) < 4, '路径终点应接近目标');
  });
});