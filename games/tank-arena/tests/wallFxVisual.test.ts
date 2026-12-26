/**
 * 墙体受击 / 摧毁美术自动化测试（全部在 Node 运行，无 DOM / Canvas 依赖）
 *
 * 验证目标：
 * 1. 7 种墙体材质配方齐全、与 WALL_ART_MODELS 名称一致，且弹痕 / 残骸形状语言逐材质可区分；
 * 2. 材质专属碎屑：木刺 / 冰晶 / 沙粒 / 砖屑 / 钢花 / 岩块 / 混凝土屑 + 钢筋火星各自就位；
 * 3. 受击档位 wallDamageLevel 阈值（2/3、1/3）与边界连续；
 * 4. 粒子生成纯函数确定性（同种子一致、无 Math.random）、武器威力缩放（重炮 > 机枪）、
 *    受击碎屑沿炮弹反方向背溅、摧毁粒子数量 > 受击且闪光 / 冲击环随材质等级递增；
 * 5. 墙体几何规整（胶囊 / 圆 / 矩形）与残骸贴花足迹正确；
 * 6. 控制器：受击跨阈值才触发 tierChanged、弹痕按墙限流、摧毁清弹痕并留永久残骸、
 *    粒子按时消散而残骸保留、reset 全清并重置随机序列。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { WALL_ART_MODELS, WALL_ART_ORDER } from '../src/mapArt/mapArtModel';
import {
  WALL_DAMAGE_RATIOS,
  WALL_FX_KEYS,
  WALL_FX_PROFILES,
  WALL_HIT_WEAPON_POWER,
  hashWallSeed,
  spawnWallDestructionFx,
  spawnWallImpactFx,
  wallDamageLevel,
  wallDamageRatio,
  wallFxGeometryOf,
  wallFxProfileOfKey,
  wallFxProfileOfWallType,
} from '../src/mapArt/wallFxModel';
import { WallFxController } from '../src/mapArt/wallFx';
import { WALL_BASTION, WALL_BRICK, WALL_ICE, WALL_ROCK, WALL_SANDBAG, WALL_STEEL, WALL_WOOD } from '../src/mapTerrain';
import type { MapWall } from '../src/mapModel';
import type { WeaponKind } from '../src/weapons/types';

const root = process.cwd();

const KEY_TO_TYPE: Record<string, number> = {
  wood: WALL_WOOD,
  'ice-wall': WALL_ICE,
  sandbag: WALL_SANDBAG,
  brick: WALL_BRICK,
  steel: WALL_STEEL,
  rock: WALL_ROCK,
  bastion: WALL_BASTION,
};

function capsuleWall(x1: number, y1: number, x2: number, y2: number, thickness: number, wallId = WALL_BRICK): MapWall {
  return { id: 'w', wallId, shape: 'capsule', x1, y1, x2, y2, thickness };
}

describe('墙体受击 / 摧毁美术建模（wallFxModel）', () => {
  it('7 种墙体材质配方齐全、与 WALL_ART_MODELS 一一对应且名称一致', () => {
    assert.deepEqual([...WALL_FX_KEYS], [...WALL_ART_ORDER]);
    assert.equal(WALL_FX_KEYS.length, 7);
    for (const key of WALL_FX_KEYS) {
      const profile = WALL_FX_PROFILES[key];
      const art = WALL_ART_MODELS[key];
      assert.ok(profile && art, `缺少材质 ${key}`);
      assert.equal(profile.key, key);
      assert.equal(profile.name, art.name);
      assert.equal(wallFxProfileOfKey(key), profile);
      assert.equal(wallFxProfileOfWallType(KEY_TO_TYPE[key]!), profile);
      assert.equal(art.damageStates.length, 3, `${key} 应具备完好/受损/濒毁 3 档贴图`);
    }
    assert.equal(wallFxProfileOfWallType(0), null);
    assert.equal(wallFxProfileOfKey('unknown-key'), WALL_FX_PROFILES.brick, '未知 key 回退砖石墙');
  });

  it('逐材质弹痕与残骸形状语言互不相同（7 材质 7 种弹痕、7 种残骸碎块）', () => {
    const markKinds = WALL_FX_KEYS.map((k) => WALL_FX_PROFILES[k].hit.markKind);
    const rubbleShapes = WALL_FX_KEYS.map((k) => WALL_FX_PROFILES[k].destroy.rubble.chunkShape);
    assert.equal(new Set(markKinds).size, 7, `弹痕类型应逐材质独立：${markKinds.join(',')}`);
    assert.equal(new Set(rubbleShapes).size, 7, `残骸碎块形状应逐材质独立：${rubbleShapes.join(',')}`);
    assert.deepEqual(markKinds, ['splinter', 'frost', 'sand', 'crater', 'scorch', 'fracture', 'shatter']);
    assert.deepEqual(rubbleShapes, ['plank', 'shard', 'sack', 'brick', 'plate', 'rock', 'slab']);
  });

  it('受击碎屑材质特征正确：木刺 / 冰晶 / 沙粒 / 砖屑 / 钢花 / 岩块 / 混凝土+钢筋火星', () => {
    const hitShapes = (key: string) => WALL_FX_PROFILES[key as keyof typeof WALL_FX_PROFILES].hit.groups.map((g) => g.shape);
    assert.ok(hitShapes('wood').includes('splinter') && hitShapes('wood').includes('dust'));
    assert.ok(hitShapes('ice-wall').includes('shard') && hitShapes('ice-wall').includes('spark'));
    assert.ok(hitShapes('sandbag').includes('granule'));
    assert.ok(hitShapes('brick').includes('chip') && hitShapes('brick').includes('dust'));
    assert.ok(hitShapes('steel').includes('spark') && hitShapes('steel').includes('plate'));
    assert.ok(hitShapes('rock').includes('chunk') && hitShapes('rock').includes('dust'));
    assert.ok(hitShapes('bastion').includes('chip') && hitShapes('bastion').includes('spark'));
    // 钢 / 承重墙残骸留有余烬；木 / 冰 / 沙袋无余烬
    assert.ok(WALL_FX_PROFILES.steel.destroy.rubble.embers > 0);
    assert.ok(WALL_FX_PROFILES.bastion.destroy.rubble.embers > 0);
    assert.equal(WALL_FX_PROFILES.wood.destroy.rubble.embers, 0);
    assert.equal(WALL_FX_PROFILES['ice-wall'].destroy.rubble.embers, 0);
    assert.equal(WALL_FX_PROFILES.sandbag.destroy.rubble.embers, 0);
  });

  it('摧毁规模按材质等级递增：闪光/冲击环半径单调增大，摧毁粒子数 > 受击粒子数', () => {
    const order = WALL_FX_KEYS; // wood → ice → sandbag → brick → steel → rock → bastion
    for (let i = 0; i < order.length; i += 1) {
      const p = WALL_FX_PROFILES[order[i]!];
      assert.ok(p.destroy.flashRadius > p.hit.flashRadius, `${p.name} 摧毁闪光应大于受击闪光`);
      assert.ok(p.destroy.shockRadius > p.hit.flashRadius, `${p.name} 冲击环应覆盖碎屑范围`);
      const hitCount = p.hit.groups.reduce((n, g) => n + g.count, 0);
      const destroyCount = p.destroy.groups.reduce((n, g) => n + g.count, 0);
      assert.ok(destroyCount > hitCount, `${p.name} 摧毁粒子数 (${destroyCount}) 应大于受击 (${hitCount})`);
      if (i > 0) {
        const prev = WALL_FX_PROFILES[order[i - 1]!];
        assert.ok(p.destroy.flashRadius > prev.destroy.flashRadius, `${p.name} 摧毁闪光应大于 ${prev.name}`);
        assert.ok(p.destroy.shockRadius >= prev.destroy.shockRadius, `${p.name} 冲击环不应小于 ${prev.name}`);
        assert.ok(p.destroy.rubble.chunks >= prev.destroy.rubble.chunks, `${p.name} 残骸碎块数不应少于 ${prev.name}`);
      }
      // 所有粒子参数有限且寿命为正
      for (const g of [...p.hit.groups, ...p.destroy.groups]) {
        assert.ok(g.colors.length >= 1 && g.count > 0);
        assert.ok(g.size[0] > 0 && g.size[1] >= g.size[0]);
        assert.ok(g.speed[0] >= 0 && g.speed[1] >= g.speed[0]);
        assert.ok(g.life[0] > 0 && g.life[1] >= g.life[0]);
      }
    }
  });

  it('武器威力映射：机枪 0.55 < 轻炮 0.8 < 标准炮 1.0 < 重炮 1.45', () => {
    assert.equal(WALL_HIT_WEAPON_POWER['machine-gun'], 0.55);
    assert.equal(WALL_HIT_WEAPON_POWER['light-cannon'], 0.8);
    assert.equal(WALL_HIT_WEAPON_POWER['standard-cannon'], 1.0);
    assert.equal(WALL_HIT_WEAPON_POWER['heavy-cannon'], 1.45);
  });

  it('受击档位 wallDamageLevel：HP 比例 >2/3 完好、>1/3 受损、≤1/3 濒毁（含边界与异常值）', () => {
    assert.equal(WALL_DAMAGE_RATIOS.damaged, 2 / 3);
    assert.equal(WALL_DAMAGE_RATIOS.critical, 1 / 3);
    assert.equal(wallDamageLevel(520, 520), 0);
    assert.equal(wallDamageLevel(520 * 0.7, 520), 0);
    assert.equal(wallDamageLevel(520 * (2 / 3) + 0.01, 520), 0);
    assert.equal(wallDamageLevel(520 * (2 / 3), 520), 1, '恰好 2/3 归入受损档');
    assert.equal(wallDamageLevel(520 * 0.5, 520), 1);
    assert.equal(wallDamageLevel(520 * (1 / 3) + 0.01, 520), 1);
    assert.equal(wallDamageLevel(520 * (1 / 3), 520), 2, '恰好 1/3 归入濒毁档');
    assert.equal(wallDamageLevel(1, 520), 2);
    assert.equal(wallDamageLevel(0, 520), 2);
    assert.equal(wallDamageLevel(10, 0), 2, '异常上限按最差档处理');
    assert.equal(wallDamageLevel(Number.NaN, 520), 2);
    // 单调：HP 越低档位不下降
    let prev = 0;
    for (let r = 1; r >= 0; r -= 0.05) {
      const lvl = wallDamageLevel(1000 * r, 1000);
      assert.ok(lvl >= prev, `HP 比例 ${r.toFixed(2)} 档位不应回落`);
      prev = lvl;
    }
    assert.equal(wallDamageRatio(260, 520), 0.5);
    assert.equal(wallDamageRatio(-10, 520), 0);
    assert.equal(wallDamageRatio(999, 520), 1);
  });

  it('墙体几何规整：胶囊 / 圆 / 矩形 → 残骸贴花中心、走向、长度、厚度、足迹正确', () => {
    const cap = wallFxGeometryOf(capsuleWall(10, 4, 16, 8, 1.2));
    const len = Math.hypot(6, 4);
    assert.equal(cap.shape, 'capsule');
    assert.equal(cap.x, 13);
    assert.equal(cap.y, 6);
    assert.ok(Math.abs(cap.length - len) < 1e-9);
    assert.ok(Math.abs(cap.angle - Math.atan2(4, 6)) < 1e-9);
    assert.equal(cap.thickness, 1.2);
    assert.ok(cap.footprint > len / 2 && cap.footprint < len / 2 + 2.5);

    const circle = wallFxGeometryOf({ id: 'c', wallId: WALL_BASTION, shape: 'circle', x: 20, y: 30, radius: 1.8 });
    assert.equal(circle.shape, 'circle');
    assert.equal(circle.x, 20);
    assert.equal(circle.radius, 1.8);
    assert.equal(circle.length, 3.6);
    assert.ok(circle.footprint > 3.0);

    const rect = wallFxGeometryOf({
      id: 'r',
      wallId: WALL_STEEL,
      shape: 'rect',
      x: 10,
      y: 20,
      w: 6,
      h: 1.4,
      rotationDeg: 90,
    });
    assert.equal(rect.shape, 'rect');
    assert.equal(rect.x, 13);
    assert.equal(rect.y, 20.7);
    assert.equal(rect.length, 6);
    assert.equal(rect.thickness, 1.4);
    assert.ok(Math.abs(rect.angle - Math.PI / 2) < 1e-9);

    // 字符串 id → 种子稳定且不同 id 不同种子
    assert.equal(hashWallSeed('wall-a'), hashWallSeed('wall-a'));
    assert.notEqual(hashWallSeed('wall-a'), hashWallSeed('wall-b'));
  });
});

describe('墙体受击 / 摧毁粒子生成（纯函数确定性）', () => {
  it('spawnWallImpactFx 同种子逐字段完全一致、不依赖 Math.random', () => {
    const params = {
      key: 'brick' as const,
      x: 12.5,
      y: 8.2,
      dirX: 1,
      dirY: 0,
      power: 1,
      seed: 424242,
    };
    const a = spawnWallImpactFx(params);
    const b = spawnWallImpactFx(params);
    assert.deepEqual(a, b);
    assert.ok(a.hitMark, '应生成命中点弹痕');
    assert.equal(a.hitMark!.key, 'brick');
    assert.equal(a.hitMark!.kind, 'crater');
    assert.equal(a.flash.x, 12.5);
    assert.equal(a.flash.y, 8.2);
    assert.ok(a.particles.length > 0);
    for (const p of a.particles) {
      for (const v of [p.x, p.y, p.vx, p.vy, p.size, p.aspect, p.life, p.drag]) {
        assert.ok(Number.isFinite(v), '粒子参数必须有限');
      }
      assert.ok(p.life > 0);
      assert.ok(p.size > 0);
    }
    // 弹痕可关闭
    const noMark = spawnWallImpactFx({ ...params, withMark: false });
    assert.equal(noMark.hitMark, null);
  });

  it('武器威力缩放：重炮受击比机枪碎屑更多、闪光与弹痕更大', () => {
    for (const key of WALL_FX_KEYS) {
      const base = { key, x: 5, y: 5, dirX: 1, dirY: 0, seed: 9001 } as const;
      const mg = spawnWallImpactFx({ ...base, power: WALL_HIT_WEAPON_POWER['machine-gun'] });
      const heavy = spawnWallImpactFx({ ...base, power: WALL_HIT_WEAPON_POWER['heavy-cannon'] });
      assert.ok(heavy.flash.radius > mg.flash.radius, `${key} 重炮闪光应大于机枪`);
      assert.ok(heavy.hitMark!.radius > mg.hitMark!.radius, `${key} 重炮弹痕应大于机枪`);
      assert.ok(heavy.particles.length > mg.particles.length, `${key} 重炮碎屑数量应多于机枪`);
    }
  });

  it('受击碎屑沿炮弹来向背溅（入射 +X 时碎屑向 -X 飞散），烟尘全向慢散', () => {
    for (const key of WALL_FX_KEYS) {
      const spawn = spawnWallImpactFx({ key, x: 6, y: 6, dirX: 1, dirY: 0, power: 1, seed: 77 });
      const chips = spawn.particles.filter((p) => p.shape !== 'dust');
      assert.ok(chips.length > 0);
      for (const p of chips) {
        assert.ok(p.vx < 0, `${key} 碎屑应背向炮弹来向飞散（实测 vx=${p.vx}）`);
      }
    }
  });

  it('spawnWallDestructionFx：同种子确定、粒子数等于配方面积、含冲击环与延迟烟尘、寿命覆盖最长粒子', () => {
    const wall = capsuleWall(2, 5, 9, 5, 1.2, WALL_BRICK);
    const geometry = wallFxGeometryOf(wall);
    const params = {
      key: 'brick' as const,
      geometry,
      x: 6,
      y: 5,
      dirX: 1,
      dirY: 0,
      power: 1,
      seed: 31337,
    };
    const a = spawnWallDestructionFx(params);
    const b = spawnWallDestructionFx(params);
    assert.deepEqual(a, b);
    const expectedCount = WALL_FX_PROFILES.brick.destroy.groups.reduce((n, g) => n + g.count, 0);
    assert.equal(a.particles.length, expectedCount, '威力 1.0 时粒子数应等于配方总数');
    assert.ok(a.shock.radius > 0 && a.shock.life > 0);
    assert.ok(a.flash.life > 0 && a.flash.radius > 0);
    assert.ok(a.duration >= a.shock.life && a.duration >= a.flash.life);
    let maxEnd = 0;
    for (const p of a.particles) maxEnd = Math.max(maxEnd, p.life + p.delay);
    assert.ok(a.duration >= maxEnd - 1e-9, '动画总时长应覆盖最晚消散的粒子');
    assert.ok(a.particles.some((p) => p.delay > 0), '砖墙摧毁灭应有延迟烟尘');
    // 圆形 / 矩形几何同样生成有效粒子
    const circle = spawnWallDestructionFx({
      key: 'bastion',
      geometry: wallFxGeometryOf({ id: 'c', wallId: WALL_BASTION, shape: 'circle', x: 10, y: 10, radius: 1.8 }),
      seed: 5,
    });
    assert.ok(circle.particles.length > 0);
    const rect = spawnWallDestructionFx({
      key: 'steel',
      geometry: wallFxGeometryOf({ id: 'r', wallId: WALL_STEEL, shape: 'rect', x: 4, y: 4, w: 5, h: 1.2 }),
      seed: 6,
    });
    assert.ok(rect.particles.length > 0);
  });

  it('wallFxModel.ts / wallFx.ts 不使用 Math.random，保证逐帧视觉与测试可复现', () => {
    for (const file of ['wallFxModel.ts', 'wallFx.ts']) {
      const code = fs.readFileSync(path.join(root, 'src', 'mapArt', file), 'utf8');
      assert.ok(!/Math\.random/.test(code), `${file} 不应使用 Math.random`);
    }
  });
});

describe('墙体受击 / 摧毁特效控制器（WallFxController）', () => {
  const brickWall = capsuleWall(2, 5, 8, 5, 1.2, WALL_BRICK);

  it('受击仅在跨过 2/3、1/3 阈值时触发 tierChanged；弹痕逐次累积并按墙限流', () => {
    const fx = new WallFxController({ seed: 1, maxHitMarksPerWall: 3 });
    const hit = (hpAfter: number, damage = 100) =>
      fx.registerHit({
        wallId: 'w1',
        wallType: WALL_BRICK,
        weaponId: 'standard-cannon',
        x: 5,
        y: 5,
        dirX: 1,
        dirY: 0,
        damage,
        hpAfter,
        maxHp: 520,
      });

    // 520 → 400（0.77 完好）：tierChanged false，但生成碎屑与弹痕
    const r1 = hit(400, 120);
    assert.equal(r1.level, 0);
    assert.equal(r1.previousLevel, 0);
    assert.equal(r1.tierChanged, false);
    assert.ok(r1.particlesSpawned > 0);
    assert.equal(fx.hitMarkCount, 1);
    assert.ok(fx.particleCount > 0);

    // 400 → 300（0.58 受损）：跨阈值
    const r2 = hit(300, 100);
    assert.equal(r2.level, 1);
    assert.equal(r2.previousLevel, 0);
    assert.equal(r2.tierChanged, true);
    assert.equal(fx.damageLevelOf('w1'), 1);
    assert.equal(fx.hitMarkCount, 2);

    // 300 → 200（0.38 仍受损）：不再触发
    const r3 = hit(200, 100);
    assert.equal(r3.level, 1);
    assert.equal(r3.tierChanged, false);

    // 200 → 120（0.23 濒毁）：再次跨阈值
    const r4 = hit(120, 80);
    assert.equal(r4.level, 2);
    assert.equal(r4.previousLevel, 1);
    assert.equal(r4.tierChanged, true);

    // 第 5 发：每墙弹痕上限 3（挤掉最旧，总数保持 3）
    hit(100, 20);
    assert.equal(fx.hitMarkCount, 3);
    assert.equal(fx.hitMarksOfWall('w1'), 3);
  });

  it('0 伤害（被距离衰减拦下）不生成碎屑与弹痕，只留极小的撞击亮斑', () => {
    const fx = new WallFxController({ seed: 2 });
    const res = fx.registerHit({
      wallId: 'w0',
      wallType: WALL_STEEL,
      weaponId: 'machine-gun',
      x: 3,
      y: 3,
      dirX: 1,
      dirY: 0,
      damage: 0,
      hpAfter: 1000,
      maxHp: 1000,
    });
    assert.equal(res.particlesSpawned, 0);
    assert.equal(res.tierChanged, false);
    assert.equal(fx.hitMarkCount, 0);
    assert.equal(fx.particleCount, 0);
    const snap = fx.snapshot();
    assert.equal(snap.flashes.length, 1);
    assert.equal(snap.active, true);
  });

  it('摧毁：清掉该墙全部弹痕与档位，生成崩塌特效并留下永久残骸贴花（含墙体走向几何）', () => {
    const fx = new WallFxController({ seed: 3 });
    for (let i = 0; i < 4; i += 1) {
      fx.registerHit({
        wallId: 'w-brick',
        wallType: WALL_BRICK,
        weaponId: 'light-cannon',
        x: 5,
        y: 5,
        dirX: 1,
        dirY: 0,
        damage: 45,
        hpAfter: 520 - 45 * (i + 1),
        maxHp: 520,
      });
    }
    fx.registerHit({
      wallId: 'w-other',
      wallType: WALL_STEEL,
      weaponId: 'heavy-cannon',
      x: 20,
      y: 20,
      damage: 520,
      hpAfter: 480,
      maxHp: 1000,
    });
    assert.equal(fx.hitMarkCount, 5);

    const before = fx.particleCount;
    const rubble = fx.registerDestroyed({
      wallId: 'w-brick',
      wallType: WALL_BRICK,
      wall: brickWall,
      x: 5,
      y: 5,
      dirX: 1,
      dirY: 0,
      weaponId: 'heavy-cannon',
    });
    assert.ok(rubble, '应生成残骸贴花');
    assert.equal(rubble!.wallId, 'w-brick');
    assert.equal(rubble!.key, 'brick');
    assert.equal(rubble!.shape, 'capsule');
    assert.equal(rubble!.x, 5);
    assert.equal(rubble!.y, 5);
    assert.equal(rubble!.length, 6);
    assert.equal(rubble!.thickness, 1.2);
    assert.ok(fx.hasRubble('w-brick'));
    assert.equal(fx.hasRubble('w-other'), false);
    assert.equal(fx.hitMarksOfWall('w-brick'), 0, '被毁墙的弹痕应被清除');
    assert.equal(fx.hitMarksOfWall('w-other'), 1, '其它墙弹痕不受影响');
    assert.equal(fx.damageLevelOf('w-brick'), 0, '被毁墙档位记录应清除');
    assert.ok(fx.particleCount > before, '摧毁应追加崩塌粒子');
    assert.ok(fx.snapshot().shocks.length >= 1);
    assert.ok(fx.snapshot().flashes.length >= 1);

    // 重复摧毁同一面墙不应重复添加贴花（由调用方保证一次，但控制器按墙 id 覆盖去重）
    const again = fx.registerDestroyed({
      wallId: 'w-brick',
      wallType: WALL_BRICK,
      wall: brickWall,
      x: 5,
      y: 5,
    });
    assert.ok(again);
    assert.equal(fx.snapshot().rubbles.filter((r) => r.wallId === 'w-brick').length, 1, '同一面墙只保留一条残骸贴花');
  });

  it('update 推进：粒子 / 闪光 / 冲击环到期消散，弹痕与残骸贴花永久保留', () => {
    const fx = new WallFxController({ seed: 4 });
    fx.registerHit({
      wallId: 'w1',
      wallType: WALL_WOOD,
      weaponId: 'machine-gun',
      x: 2,
      y: 2,
      damage: 20,
      hpAfter: 55,
      maxHp: 75,
    });
    fx.registerDestroyed({ wallId: 'w1', wallType: WALL_WOOD, wall: capsuleWall(1, 2, 3, 2, 1.0, WALL_WOOD), x: 2, y: 2 });
    assert.ok(fx.snapshot().active);
    assert.ok(fx.particleCount > 0);
    assert.equal(fx.hitMarksOfWall('w1'), 0, '摧毁时旧弹痕已清');
    // 保留另一面墙的弹痕用于验证永久保留
    fx.registerHit({
      wallId: 'w2',
      wallType: WALL_ROCK,
      weaponId: 'standard-cannon',
      x: 10,
      y: 10,
      damage: 240,
      hpAfter: 9360,
      maxHp: 9600,
    });
    assert.equal(fx.hitMarkCount, 1);

    // 以 0.1s 步进推进 8 秒：全部动态粒子消散
    for (let i = 0; i < 80; i += 1) fx.update(0.1);
    const snap = fx.snapshot();
    assert.equal(snap.particles.length, 0);
    assert.equal(snap.flashes.length, 0);
    assert.equal(snap.shocks.length, 0);
    assert.equal(snap.active, false);
    assert.equal(fx.hitMarkCount, 1, '墙面弹痕永久保留');
    assert.equal(fx.rubbleCount, 1, '破口残骸贴花永久保留');
    assert.ok(snap.rubbles[0]!.age > 0, '残骸年龄推进用于余烬渐熄');
    // 负 / 零 dt 不产生负年龄
    fx.update(-1);
    fx.update(0);
    assert.ok(fx.snapshot().rubbles[0]!.age >= 0);
  });

  it('reset 清空全部状态并重置随机序列（同事件序列重放结果一致）', () => {
    const makeRun = () => {
      const fx = new WallFxController({ seed: 20261226 });
      fx.registerHit({
        wallId: 'w',
        wallType: WALL_BRICK,
        weaponId: 'standard-cannon',
        x: 4,
        y: 4,
        dirX: 1,
        dirY: 0,
        damage: 240,
        hpAfter: 280,
        maxHp: 520,
      });
      return fx.snapshot();
    };
    const first = makeRun();
    const fx = new WallFxController({ seed: 20261226 });
    fx.registerHit({ wallId: 'x', wallType: WALL_WOOD, weaponId: 'heavy-cannon', x: 1, y: 1, damage: 520, hpAfter: 0, maxHp: 75 });
    fx.registerDestroyed({ wallId: 'x', wallType: WALL_WOOD, wall: capsuleWall(0, 1, 2, 1, 1, WALL_WOOD), x: 1, y: 1 });
    fx.reset();
    assert.equal(fx.particleCount, 0);
    assert.equal(fx.hitMarkCount, 0);
    assert.equal(fx.rubbleCount, 0);
    fx.registerHit({
      wallId: 'w',
      wallType: WALL_BRICK,
      weaponId: 'standard-cannon',
      x: 4,
      y: 4,
      dirX: 1,
      dirY: 0,
      damage: 240,
      hpAfter: 280,
      maxHp: 520,
    });
    assert.deepEqual(fx.snapshot(), first, 'reset 后同种子应复现完全一致的快照');
  });

  it('残骸贴花数量上限与未知墙体类型安全兜底', () => {
    const fx = new WallFxController({ seed: 5, maxRubbleDecals: 2 });
    for (let i = 0; i < 4; i += 1) {
      fx.registerDestroyed({
        wallId: `w${i}`,
        wallType: WALL_BRICK,
        wall: capsuleWall(i, i, i + 2, i, 1, WALL_BRICK),
        x: i + 1,
        y: i,
      });
    }
    assert.equal(fx.rubbleCount, 2, '超出上限应淘汰最旧的残骸贴花');
    assert.equal(fx.hasRubble('w0'), false);
    assert.equal(fx.hasRubble('w3'), true);

    const unknown = new WallFxController({ seed: 6 });
    const r = unknown.registerHit({
      wallId: 'u',
      wallType: 0,
      weaponId: 'machine-gun' as WeaponKind,
      x: 0,
      y: 0,
      damage: 10,
      hpAfter: 5,
      maxHp: 10,
    });
    assert.equal(r.particlesSpawned, 0);
    assert.equal(unknown.registerDestroyed({ wallId: 'u', wallType: 0, wall: brickWall, x: 0, y: 0 }), null);
  });
});
