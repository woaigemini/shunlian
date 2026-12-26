/**
 * 墙体受击 / 摧毁美术与整合版弹道事件联动测试（Node 环境，无 DOM）
 *
 * 验证目标：
 * 1. GameSim 的 hitWall / wallDestroyed 事件携带炮弹入射方向（dirX / dirY）；
 * 2. 标准炮 3 发打穿砖墙的全过程：前两发 hitWall 事件驱动 WallFxController 依次跨越受损档位
 *    （0 完好 → 1 受损 → 2 濒毁），第三发 wallDestroyed 触发残骸贴花与崩塌粒子；
 * 3. 残骸贴花几何与真实墙体一致（中心、走向、长度、厚度）；
 * 4. 火炮击毁后墙体从有效地图移除，但残骸贴花保留在控制器中（破口留痕）。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { GameSim, type StepInput } from '../src/game/sim';
import { createEmptyMap, type MapState, type MapWall } from '../src/mapModel';
import { WALL_BRICK, getWallSpec } from '../src/mapTerrain';
import { createDefaultUnitBlueprint, createSlotAssembly } from '../src/unit';
import { WallFxController } from '../src/mapArt/wallFx';
import { wallDamageLevel } from '../src/mapArt/wallFxModel';

const DT = 1 / 60;
const NO_INTENT = { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 };

function makeWallRange(): { map: MapState; wall: MapWall } {
  const map = createEmptyMap(90, 60, 'plains');
  map.player = { x: 14, y: 30 };
  map.enemy = { x: 76, y: 30 };
  const wall: MapWall = {
    id: 'test-brick',
    wallId: WALL_BRICK,
    shape: 'capsule',
    x1: 24,
    y1: 26,
    x2: 24,
    y2: 34,
    thickness: 1.2,
  };
  map.walls.push(wall);
  return { map, wall };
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

describe('墙体受击 / 摧毁美术 × GameSim 联动', () => {
  it('标准炮 3 发打穿砖墙：事件带入射方向、档位 0→1→2、第三发摧毁并留下残骸贴花', () => {
    const { map, wall } = makeWallRange();
    const bp = createDefaultUnitBlueprint('medium-tank', '测试中坦');
    bp.slots = [createSlotAssembly('standard-cannon')];
    const enemyBp = createDefaultUnitBlueprint('light-tank', '敌方轻坦');
    const sim = new GameSim({ map, playerBlueprint: bp, enemyBlueprint: enemyBp, baseEnabled: false });
    const wallSpec = getWallSpec(WALL_BRICK)!;

    // 把敌方移出弹道，避免干扰
    sim.enemySim.x = 80;
    sim.enemySim.y = 8;
    sim.drainEvents();

    const fx = new WallFxController({ seed: 20261226 });
    const geometries = new Map(sim.map.walls.map((w) => [w.id, w]));
    const aim = { x: 24, y: 30 };
    const hitSequence: Array<{ destroyed: boolean; damage: number; hpAfter: number; dirX: number; dirY: number; tierChanged: boolean; level: number }> = [];
    const destroyedEvents: Array<{ wallId: string; dirX: number; dirY: number }> = [];
    let rubbleRecord: ReturnType<WallFxController['registerDestroyed']> = null;

    for (let i = 0; i < Math.round(60 * 6.5); i += 1) {
      sim.step(idleInput({ mouseAim: aim, fireHeld: true }));
      for (const ev of sim.drainEvents()) {
        if (ev.type === 'hitWall' && ev.wallId === 'test-brick') {
          const state = sim.wallStates.get(ev.wallId);
          assert.ok(state, '应能取到墙体运行时状态');
          let tierChanged = false;
          let level = fx.damageLevelOf(ev.wallId);
          if (!ev.destroyed) {
            const outcome = fx.registerHit({
              wallId: ev.wallId,
              wallType: state!.wallId,
              weaponId: ev.weaponId,
              x: ev.x,
              y: ev.y,
              dirX: ev.dirX,
              dirY: ev.dirY,
              damage: ev.damage,
              hpAfter: ev.hpAfter,
              maxHp: state!.maxHp,
            });
            tierChanged = outcome.tierChanged;
            level = outcome.level;
          }
          hitSequence.push({
            destroyed: ev.destroyed,
            damage: ev.damage,
            hpAfter: ev.hpAfter,
            dirX: ev.dirX,
            dirY: ev.dirY,
            tierChanged,
            level,
          });
        } else if (ev.type === 'wallDestroyed' && ev.wallId === 'test-brick') {
          destroyedEvents.push({ wallId: ev.wallId, dirX: ev.dirX, dirY: ev.dirY });
          const state = sim.wallStates.get(ev.wallId)!;
          rubbleRecord = fx.registerDestroyed({
            wallId: ev.wallId,
            wallType: state.wallId,
            wall: geometries.get(ev.wallId)!,
            x: ev.x,
            y: ev.y,
            dirX: ev.dirX,
            dirY: ev.dirY,
          });
        }
      }
    }

    // ① 三发炮弹全部命中砖墙（240 伤害 / 发，520 HP：280 → 40 → 0）
    assert.equal(hitSequence.length, 3, `标准炮应命中砖墙 3 发（实测 ${hitSequence.length}）`);
    assert.equal(hitSequence[0]!.damage, 240);
    assert.equal(hitSequence[0]!.hpAfter, 280);
    assert.equal(hitSequence[1]!.hpAfter, 40);
    assert.equal(hitSequence[2]!.destroyed, true);
    assert.equal(hitSequence[2]!.hpAfter, 0);

    // ② 受损档位跨阈值：满血打掉 240 后 280/520 落入受损档，打掉 480 后 40/520 落入濒毁档
    assert.equal(hitSequence[0]!.level, 1);
    assert.equal(hitSequence[0]!.tierChanged, true, '第一发后应降为受损贴图档');
    assert.equal(hitSequence[1]!.level, 2);
    assert.equal(hitSequence[1]!.tierChanged, true, '第二发后应降为濒毁贴图档');
    assert.equal(wallDamageLevel(280, wallSpec.hp), 1);
    assert.equal(wallDamageLevel(40, wallSpec.hp), 2);

    // ③ 每一发 hitWall / wallDestroyed 事件都带正确的入射方向（+X 直射，含 ±0.2° 散布）
    const DIR_TOLERANCE = 0.06;
    for (const hit of hitSequence) {
      assert.ok(Math.abs(hit.dirX - 1) < DIR_TOLERANCE, `入射方向 dirX 应约为 1（实测 ${hit.dirX}）`);
      assert.ok(Math.abs(hit.dirY) < DIR_TOLERANCE, `入射方向 dirY 应约为 0（实测 ${hit.dirY}）`);
    }
    assert.equal(destroyedEvents.length, 1);
    assert.ok(Math.abs(destroyedEvents[0]!.dirX - 1) < DIR_TOLERANCE);
    assert.ok(Math.abs(destroyedEvents[0]!.dirY) < DIR_TOLERANCE);

    // ④ 摧毁后：墙体从有效地图移除，但残骸贴花按真实墙体几何永久保留
    assert.equal(sim.map.walls.some((w) => w.id === wall.id), false, '被毁墙段应从有效地图移除');
    assert.ok(rubbleRecord, '应生成残骸贴花');
    assert.equal(rubbleRecord!.key, 'brick');
    assert.equal(rubbleRecord!.shape, 'capsule');
    assert.equal(rubbleRecord!.x, 24);
    assert.equal(rubbleRecord!.y, 30);
    assert.equal(rubbleRecord!.length, 8, '墙段长度 8 格（y 26 → 34）');
    assert.equal(rubbleRecord!.thickness, 1.2);
    assert.ok(Math.abs(rubbleRecord!.angle - Math.PI / 2) < 1e-9, '竖直墙段走向角应为 π/2');
    assert.equal(fx.hasRubble('test-brick'), true);
    assert.equal(fx.hitMarksOfWall('test-brick'), 0, '摧毁后该墙弹痕已清除');
    assert.ok(fx.particleCount > 0, '摧毁后仍有崩塌粒子在播放');
    assert.ok(fx.snapshot().shocks.length >= 1, '应有冲击环');
    assert.ok(fx.snapshot().flashes.length >= 1, '应有闪光');
  });

  it('重炮 1 发直接打毁砖墙：hitWall(destroyed) 与 wallDestroyed 均带方向，残骸几何正确', () => {
    const { map } = makeWallRange();
    const bp = createDefaultUnitBlueprint('heavy-tank', '测试重坦');
    bp.slots = [createSlotAssembly('heavy-cannon')];
    const sim = new GameSim({
      map,
      playerBlueprint: bp,
      enemyBlueprint: createDefaultUnitBlueprint('light-tank', '敌方轻坦'),
      baseEnabled: false,
    });
    sim.enemySim.x = 80;
    sim.enemySim.y = 8;
    sim.drainEvents();

    const fx = new WallFxController({ seed: 7 });
    const geometries = new Map(sim.map.walls.map((w) => [w.id, w]));
    let destroyedHit: { damage: number; destroyed: boolean; dirX: number; dirY: number } | null = null;
    let destroyedEvent: { dirX: number; dirY: number } | null = null;

    for (let i = 0; i < Math.round(60 * 2.4); i += 1) {
      sim.step(idleInput({ mouseAim: { x: 24, y: 30 }, fireHeld: true }));
      for (const ev of sim.drainEvents()) {
        if (ev.type === 'hitWall' && ev.wallId === 'test-brick') {
          destroyedHit = { damage: ev.damage, destroyed: ev.destroyed, dirX: ev.dirX, dirY: ev.dirY };
        } else if (ev.type === 'wallDestroyed' && ev.wallId === 'test-brick') {
          destroyedEvent = { dirX: ev.dirX, dirY: ev.dirY };
          const state = sim.wallStates.get(ev.wallId)!;
          fx.registerDestroyed({
            wallId: ev.wallId,
            wallType: state.wallId,
            wall: geometries.get(ev.wallId)!,
            x: ev.x,
            y: ev.y,
            dirX: ev.dirX,
            dirY: ev.dirY,
            weaponId: 'heavy-cannon',
          });
        }
      }
    }

    assert.ok(destroyedHit, '重炮应命中砖墙');
    assert.equal(destroyedHit!.damage, 520, '重炮满穿 520 伤害正好打空砖墙 520 HP');
    assert.equal(destroyedHit!.destroyed, true);
    // 重炮散布 ±0.45°，方向向量容差取 0.02
    assert.ok(Math.abs(destroyedHit!.dirX - 1) < 0.02 && Math.abs(destroyedHit!.dirY) < 0.02, `重炮入射方向应约为 +X（实测 ${destroyedHit!.dirX}, ${destroyedHit!.dirY}）`);
    assert.ok(destroyedEvent, '应产生 wallDestroyed 事件');
    assert.ok(Math.abs(destroyedEvent!.dirX - 1) < 0.02 && Math.abs(destroyedEvent!.dirY) < 0.02);
    assert.equal(fx.hasRubble('test-brick'), true);
    assert.equal(fx.rubbleCount, 1);
  });
});
