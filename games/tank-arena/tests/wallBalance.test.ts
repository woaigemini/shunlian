/**
 * 墙体平衡性自动化测试（全部 7 种墙体可破坏、4 种武器均可造成伤害）
 *
 * 验证目标（武器数值按 balance-lab/REPORT.md 第 9.2 节调整后，墙体 DEF / HP 同步重标定）：
 * 1. 无免疫 / 无不可摧毁墙：7 种墙体均为 destructible，DEF 上限 178 < 262.5（机枪穿深 105 / 0.4 未击穿阈值），
 *    0 距离下机枪 / 轻炮 / 标准炮 / 重炮对每种墙体都能打出 > 0 伤害；
 * 2. shotsToBreak 与真实公式 evaluateKill 完全一致，且全部为有限值；
 * 3. 平衡梯度：
 *    - 机枪：木/冰 4–6 发撕碎，沙袋 64 发（必须换弹），砖墙 83 发、钢/岩/堡垒上百至上千发被有效压制；
 *    - 轻炮：木 1 / 冰 2 / 沙袋 6 / 砖 7 / 钢 13 发，重型目标远慢于标准炮与重炮；
 *    - 标准炮：通用破拆主力，砖 3 发、钢 5 发、岩 42 发、堡垒 50 发，全墙体满穿；
 *    - 重炮：钢墙 2 发（2.7s，比标准炮快一倍以上），岩 20 发、堡垒 24 发；
 *    - 重炮 / 标准炮破拆耗时随等级严格递增：木/冰 0s < 沙袋 < 砖 < 钢 < 岩 < 堡垒；
 * 4. 基地瓮城不选用岩石山体墙 / 堡垒承重墙，基地墙体可在合理代价内（≤ 2 发重炮）破墙入城；
 * 5. 七张地图合计覆盖全部 7 种墙体，且每张地图都不含不可摧毁墙。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  WALL_BASTION,
  WALL_BRICK,
  WALL_ICE,
  WALL_ROCK,
  WALL_SANDBAG,
  WALL_SPECS,
  WALL_STEEL,
  WALL_WOOD,
  getWallSpec,
} from '../src/mapTerrain';
import { countWallBreakdown } from '../src/mapModel';
import { buildMapByBiome, MAP_CATALOG } from '../src/maps';
import { BASE_WALL_PLANS } from '../src/base';
import { WEAPON_CATALOG } from '../src/weapons/catalog';
import { BALLISTICS_RULES, evaluateHit, evaluateKill } from '../src/weapons/formulas';

const WEAPONS = [
  ['machineGun', WEAPON_CATALOG['machine-gun']],
  ['lightCannon', WEAPON_CATALOG['light-cannon']],
  ['standardCannon', WEAPON_CATALOG['standard-cannon']],
  ['heavyCannon', WEAPON_CATALOG['heavy-cannon']],
] as const;

function spec(id: number) {
  const s = getWallSpec(id);
  assert.ok(s, `缺少墙体规格 ${id}`);
  return s;
}

describe('墙体平衡：全部可破坏、无免疫', () => {
  it('7 种墙体全部可破坏，DEF 上限 < 262.5（机枪 0 距离必能破防）', () => {
    assert.equal(WALL_SPECS.length, 7);
    const mg = WEAPON_CATALOG['machine-gun'];
    const defenseCap = mg.penetration / BALLISTICS_RULES.blockRatio;
    assert.equal(defenseCap, 262.5);
    for (const wall of WALL_SPECS) {
      assert.equal(wall.destructible, true, `${wall.name} 必须可破坏`);
      assert.ok(Number.isFinite(wall.defense) && wall.defense > 0, `${wall.name} DEF 必须为有限正数`);
      assert.ok(Number.isFinite(wall.hp) && wall.hp > 0, `${wall.name} HP 必须为有限正数`);
      assert.ok(wall.defense < defenseCap, `${wall.name} DEF ${wall.defense} 应低于 ${defenseCap}`);
    }
  });

  it('0 距离下四种武器对每种墙体都能造成 > 0 伤害（无免疫、无 0 伤害）', () => {
    for (const wall of WALL_SPECS) {
      for (const [, weapon] of WEAPONS) {
        const hit = evaluateHit(weapon, wall.defense, { distance: 0 });
        assert.ok(hit.damage > 0, `${weapon.name} 对 ${wall.name} 应造成伤害（实测 ${hit.damage}）`);
        assert.equal(hit.blocked, false, `${weapon.name} 对 ${wall.name} 不应被未击穿门槛拦下`);
      }
    }
  });

  it('shotsToBreak 与 evaluateKill 完全一致且全部为有限值', () => {
    for (const wall of WALL_SPECS) {
      for (const [key, weapon] of WEAPONS) {
        const kill = evaluateKill(weapon, wall.defense, { distance: 0, targetHp: wall.hp });
        assert.ok(Number.isFinite(wall.shotsToBreak[key]), `${wall.name} 对 ${weapon.name} 破拆发数必须有限`);
        assert.equal(wall.shotsToBreak[key], kill.shots, `${wall.name} 对 ${weapon.name} 破拆发数应与公式一致`);
      }
    }
  });

  it('基础五类工事的破拆发数符合设计定位（木/冰/沙袋/砖/钢）', () => {
    const wood = spec(WALL_WOOD);
    assert.deepEqual(wood.shotsToBreak, { machineGun: 4, lightCannon: 1, standardCannon: 1, heavyCannon: 1 });

    const ice = spec(WALL_ICE);
    assert.deepEqual(ice.shotsToBreak, { machineGun: 6, lightCannon: 2, standardCannon: 1, heavyCannon: 1 });

    const sandbag = spec(WALL_SANDBAG);
    assert.deepEqual(sandbag.shotsToBreak, { machineGun: 64, lightCannon: 6, standardCannon: 2, heavyCannon: 1 });
    assert.ok(sandbag.shotsToBreak.machineGun > WEAPON_CATALOG['machine-gun'].magazineSize, '沙袋应超过一个机枪弹链');

    const brick = spec(WALL_BRICK);
    assert.deepEqual(brick.shotsToBreak, { machineGun: 83, lightCannon: 7, standardCannon: 3, heavyCannon: 1 });
    assert.ok(brick.shotsToBreak.machineGun > WEAPON_CATALOG['machine-gun'].magazineSize, '砖墙应把机枪压制到超过一个弹链（需换弹）');

    const steel = spec(WALL_STEEL);
    assert.deepEqual(steel.shotsToBreak, { machineGun: 158, lightCannon: 13, standardCannon: 5, heavyCannon: 2 });
  });

  it('战略级障碍（岩石山体墙 / 堡垒承重墙）可被凿穿，但需约 1 分钟持续攻城火力', () => {
    const rock = spec(WALL_ROCK);
    assert.deepEqual(rock.shotsToBreak, { machineGun: 1580, lightCannon: 127, standardCannon: 42, heavyCannon: 20 });
    const bastion = spec(WALL_BASTION);
    assert.deepEqual(bastion.shotsToBreak, { machineGun: 1896, lightCannon: 152, standardCannon: 50, heavyCannon: 24 });

    for (const wall of [rock, bastion]) {
      for (const key of ['standard-cannon', 'heavy-cannon'] as const) {
        const kill = evaluateKill(WEAPON_CATALOG[key], wall.defense, { distance: 0, targetHp: wall.hp });
        assert.ok(kill.timeToKill >= 50 && kill.timeToKill <= 115, `${wall.name} 对 ${key} 破拆耗时应约 1 分钟（实测 ${kill.timeToKill}s）`);
      }
    }
  });

  it('破拆梯度：标准炮 / 重炮随墙体等级单调变难（耗时与发数不回落，且自沙袋/钢墙起严格递增）', () => {
    const order = [WALL_WOOD, WALL_ICE, WALL_SANDBAG, WALL_BRICK, WALL_STEEL, WALL_ROCK, WALL_BASTION];
    for (const key of ['standard-cannon', 'heavy-cannon'] as const) {
      const weapon = WEAPON_CATALOG[key];
      const kills = order.map((id) => {
        const wall = spec(id);
        return evaluateKill(weapon, wall.defense, { distance: 0, targetHp: wall.hp });
      });
      const strictFrom = key === 'standard-cannon' ? 2 : 4; // 标准炮自沙袋起、重炮自钢墙起严格变难
      for (let i = 1; i < kills.length; i += 1) {
        const cur = kills[i]!;
        const prev = kills[i - 1]!;
        assert.ok(cur.shots >= prev.shots, `${weapon.name} 对 ${spec(order[i]!).name} 破拆发数不应少于 ${spec(order[i - 1]!).name}`);
        assert.ok(cur.timeToKill >= prev.timeToKill, `${weapon.name} 对 ${spec(order[i]!).name} 破拆耗时不应短于 ${spec(order[i - 1]!).name}`);
        if (i >= strictFrom) {
          assert.ok(cur.shots > prev.shots, `${weapon.name} 自 ${spec(order[strictFrom]!).name} 起破拆发数应严格递增（卡在 ${spec(order[i]!).name}）`);
          assert.ok(cur.timeToKill > prev.timeToKill, `${weapon.name} 自 ${spec(order[strictFrom]!).name} 起破拆耗时应严格递增（卡在 ${spec(order[i]!).name}）`);
        }
      }
    }
  });

  it('武器分工：机枪怕砖/钢、轻炮打不动重型目标、标准炮全穿、重炮拆钢最快', () => {
    const brick = spec(WALL_BRICK);
    const steel = spec(WALL_STEEL);
    const rock = spec(WALL_ROCK);

    // 机枪：木/冰极快，砖墙起效率骤降（对砖/钢单发仅约 6 伤害，需 80–160 发）
    const mg = WEAPON_CATALOG['machine-gun'];
    assert.ok(evaluateHit(mg, brick.defense).damage < 8, '机枪单发对砖墙伤害应明显低于轻炮/标准炮');
    assert.ok(evaluateHit(mg, steel.defense).damage < 8, '机枪单发对钢墙伤害应明显低于轻炮/标准炮');
    assert.ok(brick.shotsToBreak.machineGun > brick.shotsToBreak.lightCannon * 8, '砖墙机枪发数应远超轻炮（约 10 倍）');

    // 轻炮：打砖墙远慢于标准炮；打钢墙远慢于重炮
    assert.ok(brick.shotsToBreak.lightCannon > brick.shotsToBreak.standardCannon * 2);
    assert.ok(steel.shotsToBreak.lightCannon > steel.shotsToBreak.heavyCannon * 5);
    assert.ok(evaluateKill(WEAPON_CATALOG['light-cannon'], rock.defense, { targetHp: rock.hp }).timeToKill > 100);

    // 标准炮：对全部墙体满穿（DEF 上限 178 ≤ 穿深 178）
    const std = WEAPON_CATALOG['standard-cannon'];
    for (const wall of WALL_SPECS) {
      assert.equal(evaluateHit(std, wall.defense, { distance: 0 }).penetrated, true, `标准炮应对 ${wall.name} 满穿`);
    }

    // 重炮：拆钢墙比标准炮更快（2 发 2.7s vs 5 发 7.6s）
    const heavy = WEAPON_CATALOG['heavy-cannon'];
    const heavySteel = evaluateKill(heavy, steel.defense, { targetHp: steel.hp });
    const stdSteel = evaluateKill(std, steel.defense, { targetHp: steel.hp });
    assert.equal(heavySteel.shots, 2);
    assert.equal(stdSteel.shots, 5);
    assert.ok(heavySteel.timeToKill < stdSteel.timeToKill, '重炮拆钢墙应快于标准炮');
  });

  it('基地瓮城只选用前五类工事（不选岩石/堡垒），且都能以 ≤ 2 发重炮破墙入城', () => {
    const heavy = WEAPON_CATALOG['heavy-cannon'];
    const allowed = new Set([WALL_WOOD, WALL_ICE, WALL_SANDBAG, WALL_BRICK, WALL_STEEL]);
    for (const [biome, plan] of Object.entries(BASE_WALL_PLANS)) {
      assert.equal(allowed.has(plan.wallId), true, `${biome} 瓮城不应选用战略级墙体`);
      const wall = spec(plan.wallId);
      assert.equal(wall.destructible, true);
      const kill = evaluateKill(heavy, wall.defense, { distance: 0, targetHp: wall.hp });
      assert.ok(kill.shots <= 2, `${biome} 瓮城应可在 ${kill.shots} 发重炮内破墙`);
    }
    assert.equal(spec(WALL_BRICK).shotsToBreak.heavyCannon, 1);
    assert.equal(spec(WALL_STEEL).shotsToBreak.heavyCannon, 2);
    assert.equal(spec(WALL_ICE).shotsToBreak.standardCannon, 1);
  });

  it('七张地图合计覆盖全部 7 种墙体，且每张地图都不含不可摧毁墙', () => {
    const used = new Set<number>();
    for (const meta of MAP_CATALOG) {
      const map = buildMapByBiome(meta.biome);
      const breakdown = countWallBreakdown(map);
      assert.equal(breakdown.indestructible, 0, `${meta.biome} 不应存在不可摧毁墙`);
      assert.ok(breakdown.destructible >= 25, `${meta.biome} 可摧毁墙数量偏少：${breakdown.destructible}`);
      for (const w of map.walls) {
        used.add(w.wallId);
        assert.equal(spec(w.wallId).destructible, true);
      }
    }
    for (const wall of WALL_SPECS) {
      assert.ok(used.has(wall.id), `七张地图应至少使用一次「${wall.name}」`);
    }
  });
});
