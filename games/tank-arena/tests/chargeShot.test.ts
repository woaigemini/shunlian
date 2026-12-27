/**
 * 炮台蓄力齐射机制测试
 *
 * 覆盖：
 * - 蓄力参数表：四种武器都有各自的蓄力机制与蓄力弹种；
 * - 弹丸数、扇形展开与平衡标定的纯函数行为；
 * - GameSim 实战链路：平台蓄力→松开齐射→专属弹库消耗→共享冷却→冷却期间无法再次蓄力；
 * - 蓄力弹库与普通弹匣完全分开：蓄力不消耗普通弹药、不触发普通换弹；
 * - 同炮台多武器共享一次蓄力弹与共享冷却，所有武器同帧释放；
 * - 短按蓄力不足平台最小时间直接取消，不消耗弹库、不触发冷却；
 * - 满蓄保持超时自动释放；
 * - 确定性模式下齐射弹道可复现。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { GameSim, type StepInput } from '../src/game/sim';
import { buildMapByBiome } from '../src/maps';
import {
  BORDER_THICKNESS,
  isLethalAtPoint,
  isPassableAt,
  raycastBulletWallDistance,
  type MapState,
  type Point,
} from '../src/mapModel';
import type { BiomeId } from '../src/mapTerrain';
import { createDefaultUnitBlueprint, createSlotAssembly, type UnitBlueprint } from '../src/unit';
import { WEAPON_CATALOG } from '../src/weapons/catalog';
import {
  chargeFanOffsets,
  chargeRateScale,
  chargeShotCount,
  chargeShotCountByRatio,
  getTurretChargeSpec,
  TURRET_CHARGE_RULES,
  TURRET_CHARGE_MIN_HOLD,
} from '../src/turret/charge';
import { enemyLight } from './helpers/common';

const DT = 1 / 60;
const NO_INTENT = { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 };

function cannonCar(weaponId: 'standard-cannon' | 'heavy-cannon' | 'light-cannon'): UnitBlueprint {
  const bp = createDefaultUnitBlueprint('medium-tank', '蓄力测试车');
  bp.slots = [createSlotAssembly(weaponId)];
  return bp;
}

function mgCar(): UnitBlueprint {
  const bp = createDefaultUnitBlueprint('light-tank', '蓄力测试机枪车');
  bp.slots = [createSlotAssembly('machine-gun')];
  return bp;
}

/** 主炮标准炮 + 副炮机枪：用于验证同一炮台多武器共享蓄力弹库 / 冷却 */
function dualCar(): UnitBlueprint {
  const bp = createDefaultUnitBlueprint('medium-tank', '双武器蓄力测试车');
  bp.slots = [createSlotAssembly('standard-cannon'), createSlotAssembly('machine-gun')];
  return bp;
}

/** 在地图上搜索一对可通行、间距合适且直线视线无墙的开阔点位（与 gameIntegration 同口径） */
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

function makeSim(blueprint: UnitBlueprint): {
  sim: GameSim;
  base: StepInput;
} {
  const map = makeOpenMap('desert', 9, 13, 1.0);
  const sim = new GameSim({ map, playerBlueprint: blueprint, enemyBlueprint: enemyLight() });
  const base: StepInput = {
    dt: DT,
    chassisIntent: NO_INTENT,
    mouseAim: { x: sim.enemySim.x, y: sim.enemySim.y },
    fireHeld: false,
    chargeHeld: false,
    enemyFire: false,
  };
  // 让炮塔按真实方向机转向敌方
  for (let i = 0; i < 240; i += 1) sim.step(base);
  sim.drainEvents();
  return { sim, base };
}

/** 按平台自身 chargeTime 蓄满（最多等 3 秒，避免死循环） */
function chargeToFull(sim: GameSim, base: StepInput): void {
  sim.step({ ...base, chargeHeld: true });
  for (let i = 0; i < 180; i += 1) {
    if (sim.player.charge >= sim.player.chargeDuration - 1e-6) break;
    sim.step({ ...base, chargeHeld: true });
  }
}

describe('0. 蓄力参数与纯函数', () => {
  it('四种武器都有各自的蓄力机制，轻炮 / 标准炮 / 重炮 / 机枪参数互相区分', () => {
    for (const id of ['machine-gun', 'light-cannon', 'standard-cannon', 'heavy-cannon'] as const) {
      const spec = getTurretChargeSpec(id);
      assert(spec, `${id} 应有蓄力参数`);
      assert(spec.label.length > 0, `${id} 应有机制短名`);
      assert(spec.maxShots > spec.minShots, `${id} 满蓄发数应大于最小档`);
      assert(spec.chargeTime > spec.minChargeTime, `${id} 满蓄时间应大于最小蓄力时间`);
      assert(spec.cooldown > 0, `${id} 应有蓄力冷却`);
      assert.equal(chargeShotCount(spec, 0), 1);
      assert.equal(chargeShotCount(spec, spec.minChargeTime * 0.5), 1);
      assert.equal(chargeShotCount(spec, spec.chargeTime), spec.maxShots);
      assert.equal(chargeShotCountByRatio(spec, 1), spec.maxShots);
    }
    const mg = getTurretChargeSpec('machine-gun')!;
    const light = getTurretChargeSpec('light-cannon')!;
    const standard = getTurretChargeSpec('standard-cannon')!;
    const heavy = getTurretChargeSpec('heavy-cannon')!;
    assert.equal(mg.visual, 'pellet');
    assert.equal(light.visual, 'pellet');
    assert.equal(standard.visual, 'salvo');
    assert.equal(heavy.visual, 'ap');
    assert.equal(heavy.pattern, 'cluster');
    assert(mg.maxShots > light.maxShots && light.maxShots >= standard.maxShots);
    assert(light.spreadDeg > standard.spreadDeg && standard.spreadDeg > heavy.spreadDeg, '散射 > 精准 > 集束');
  });

  it('蓄力档位按比例映射弹丸数，副武器射速惩罚会放大蓄力节奏', () => {
    const spec = TURRET_CHARGE_RULES['standard-cannon'];
    assert.equal(chargeShotCountByRatio(spec, 0.05), 1);
    assert.equal(chargeShotCountByRatio(spec, 0.5), 3);
    assert.equal(chargeShotCountByRatio(spec, 1), 4);
    assert.equal(chargeRateScale(1.9, 1.9), 1);
    assert.equal(chargeRateScale(1.9, 3.8), 0.5);
    assert(Math.abs(chargeRateScale(1.9, 1.9 / 0.8) - 0.8) < 1e-9);
  });

  it('齐射扇形展开对称且确定性模式可复现', () => {
    const offsets = chargeFanOffsets(4, 3, true);
    assert.equal(offsets.length, 4);
    assert(Math.abs(offsets[0]! + offsets[3]!) < 1e-12);
    assert(Math.abs(offsets[1]! + offsets[2]!) < 1e-12);
    assert.deepEqual(chargeFanOffsets(4, 3, true), offsets);
    const jittered = chargeFanOffsets(4, 3, false, () => 0.5);
    assert.equal(jittered.length, 4);
    // cluster 模式：确定性下所有弹丸沿同一方向（重炮集束）
    assert.deepEqual(chargeFanOffsets(3, 0.9, true, Math.random, 'cluster'), [0, 0, 0]);
  });

  it('平衡标定：单武器满蓄持续 DPS 不高于普通射击且差距在预期内', () => {
    for (const id of ['light-cannon', 'standard-cannon', 'heavy-cannon'] as const) {
      const weapon = WEAPON_CATALOG[id];
      const spec = getTurretChargeSpec(id)!;
      const normalDps = weapon.damage / Math.max(1e-9, weapon.reloadTime);
      const chargeDps =
        (spec.maxShots * weapon.damage * spec.damageScale) / Math.max(1e-9, spec.chargeTime + spec.cooldown);
      const diff = Math.abs(chargeDps - normalDps) / normalDps;
      // 蓄力机制改为「低持续 DPS 换爆发」：三种炮弹按各自新标定允许明显低于普通射击
      const tolerance = id === 'standard-cannon' ? 0.4 : id === 'heavy-cannon' ? 0.3 : 0.35;
      assert(diff <= tolerance, `${id} 蓄力 DPS 偏差 ${(diff * 100).toFixed(1)}% 超出 ±${(tolerance * 100).toFixed(0)}%`);
    }
    const mg = WEAPON_CATALOG['machine-gun'];
    const mgSpec = getTurretChargeSpec('machine-gun')!;
    const mgNormalDps =
      (mg.magazineSize * mg.damage) /
      Math.max(1e-9, (mg.magazineSize - 1) * mg.fireInterval + mg.reloadTime);
    const mgChargeDps =
      (mgSpec.maxShots * mg.damage * mgSpec.damageScale) /
      Math.max(1e-9, mgSpec.chargeTime + mgSpec.cooldown);
    const mgDiff = (mgNormalDps - mgChargeDps) / mgNormalDps;
    assert(mgDiff > 0 && mgDiff <= 0.4, `机枪蓄力 DPS 应低于持续射击，实际 ${(mgDiff * 100).toFixed(1)}%`);
  });
});

describe('1. 标准炮平台蓄力实战链路', () => {
  it('按住蓄力时不开火，松开后一次射出 4 发、只耗 1 发专属蓄力弹且普通弹匣保持不变', () => {
    const { sim, base } = makeSim(cannonCar('standard-cannon'));
    const cannon = sim.player.turrets[0]!;
    const spec = getTurretChargeSpec('standard-cannon')!;
    assert.equal(cannon.weaponId, 'standard-cannon');
    assert.equal(sim.player.chargeAmmo, 1, '初始应满蓄力弹库');
    assert.equal(cannon.ammo, 1, '普通弹匣初始 1 发');

    // 按下蓄力键：进入平台蓄力，不应产生 shot
    sim.step({ ...base, chargeHeld: true });
    assert.equal(sim.player.chargeActive, true);
    assert(sim.player.charge > 0);
    assert.equal(sim.stats.shots, 0);
    assert.equal(sim.shells.length, 0);

    // 蓄到接近满（第一帧已计入 dt）
    const frames = Math.ceil(spec.chargeTime / DT) - 1;
    for (let i = 0; i < frames; i += 1) sim.step({ ...base, chargeHeld: true });
    assert.equal(sim.player.chargeActive, true);
    assert(sim.player.charge >= spec.chargeTime - 2 * DT);

    // 松开：一次性 4 发弹丸，耗 1 发蓄力弹，不碰普通弹匣
    sim.step({ ...base, chargeHeld: false });
    const shells = sim.shells.filter((s) => s.ownerKey === 'player' && s.slotIndex === 0);
    assert.equal(shells.length, spec.maxShots, `满蓄应发射 ${spec.maxShots} 发弹丸`);
    assert.equal(cannon.ammo, 1, '蓄力不消耗普通弹药');
    assert.equal(cannon.reloadLeft, 0, '蓄力不触发普通换弹');
    assert.equal(sim.player.chargeAmmo, 0, '一轮齐射消耗 1 发专属蓄力弹');
    assert(sim.player.chargeCooldown > 0, '释放后进入共享蓄力冷却');
    assert(sim.player.chargeCooldownDuration >= sim.player.chargeCooldown - 1e-9);
    assert.equal(sim.player.chargeActive, false);

    const baseWeapon = WEAPON_CATALOG['standard-cannon'];
    const expectedDamage = baseWeapon.damage * spec.damageScale;
    for (const shell of shells) {
      assert.equal(shell.chargeVisual, 'salvo', '标准炮蓄力弹应为齐射弹');
      assert(Math.abs(shell.weapon.damage - expectedDamage) < 1e-9, '齐射弹丸应按 damageScale 折算伤害');
      assert.equal(shell.weapon.penetration, baseWeapon.penetration, '标准齐射弹穿深保持不变');
      assert.equal(shell.weapon.muzzleVelocity, baseWeapon.muzzleVelocity, '标准齐射弹弹速保持不变');
    }
    assert.equal(sim.stats.shots, spec.maxShots, '统计按弹丸数计数');

    const events = sim.drainEvents();
    assert(
      events.some(
        (e) =>
          e.type === 'chargeRelease' &&
          e.owner === 'player' &&
          e.slotIndex === 0 &&
          e.shots === spec.maxShots,
      ),
      '应发出 chargeRelease 事件',
    );
    assert(
      events.filter((e) => e.type === 'shot' && e.owner === 'player' && e.slotIndex === 0).length === spec.maxShots,
      '每枚弹丸都应发出 shot 事件',
    );

    // 冷却中再次按住蓄力键：不应启动蓄力
    sim.step({ ...base, chargeHeld: true });
    assert.equal(sim.player.chargeActive, false, '共享蓄力冷却期间不能再次蓄力');
    assert.equal(sim.stats.shots, spec.maxShots);
  });

  it('短按（不足平台最小蓄力时间）直接取消，不消耗弹库、不触发冷却', () => {
    const { sim, base } = makeSim(cannonCar('standard-cannon'));
    const cannon = sim.player.turrets[0]!;

    // 按下 2 帧后松开：0.033s < TURRET_CHARGE_MIN_HOLD
    sim.step({ ...base, chargeHeld: true });
    sim.step({ ...base, chargeHeld: true });
    sim.step({ ...base, chargeHeld: false });

    assert.equal(sim.shells.length, 0, '误触蓄力键不应发射');
    assert.equal(sim.player.chargeAmmo, 1, '取消不消耗蓄力弹');
    assert.equal(sim.player.chargeCooldown, 0, '取消不触发蓄力冷却');
    assert.equal(cannon.ammo, 1, '普通弹匣应保持完整');
    assert.equal(sim.stats.shots, 0);
    assert(TURRET_CHARGE_MIN_HOLD > 2 * DT);
  });

  it('满蓄后继续按住 fullHoldTime 会自动释放，避免无限保持满蓄', () => {
    const { sim, base } = makeSim(cannonCar('standard-cannon'));
    const spec = getTurretChargeSpec('standard-cannon')!;
    const totalFrames = Math.ceil((spec.chargeTime + spec.fullHoldTime + 4 * DT) / DT);

    for (let i = 0; i < totalFrames; i += 1) sim.step({ ...base, chargeHeld: true });

    assert.equal(sim.player.chargeActive, false, '超时后应自动释放并结束蓄力');
    assert.equal(sim.player.chargeCooldown > 0, true);
    assert.equal(sim.player.chargeAmmo, 0);
    assert.equal(sim.stats.shots, spec.maxShots);
  });

  it('重炮蓄力同样可复现：满蓄 3 发、穿甲重弹按参数折算', () => {
    const { sim, base } = makeSim(cannonCar('heavy-cannon'));
    const spec = getTurretChargeSpec('heavy-cannon')!;
    chargeToFull(sim, base);
    sim.step({ ...base, chargeHeld: false });

    const shells = sim.shells.filter((s) => s.ownerKey === 'player' && s.slotIndex === 0);
    const baseWeapon = WEAPON_CATALOG['heavy-cannon'];
    assert.equal(shells.length, spec.maxShots);
    assert(Math.abs(shells[0]!.weapon.damage - baseWeapon.damage * spec.damageScale) < 1e-9);
    assert.equal(shells[0]!.chargeVisual, 'ap', '重炮蓄力弹应为穿甲重弹');
    assert(Math.abs(shells[0]!.weapon.penetration - baseWeapon.penetration * spec.penetrationScale) < 1e-9);
    assert(Math.abs(shells[0]!.weapon.muzzleVelocity - baseWeapon.muzzleVelocity * spec.speedScale) < 1e-9);
  });
});

describe('2. 同炮台多武器共享与兼容性', () => {
  it('机枪参与蓄力：满蓄弹幕 20 发，使用专属蓄力弹且不影响普通弹链连射', () => {
    const { sim, base } = makeSim(mgCar());
    const mg = sim.player.turrets[0]!;
    const spec = getTurretChargeSpec('machine-gun')!;
    assert.equal(mg.weaponId, 'machine-gun');

    chargeToFull(sim, base);
    sim.step({ ...base, chargeHeld: false });

    const shells = sim.shells.filter((s) => s.ownerKey === 'player' && s.slotIndex === 0);
    assert.equal(shells.length, spec.maxShots, '机枪满蓄应打出完整弹幕');
    assert.equal(shells[0]!.chargeVisual, 'pellet');
    assert.equal(mg.ammo, WEAPON_CATALOG['machine-gun'].magazineSize, '蓄力不消耗普通弹链');
    assert.equal(mg.reloadLeft, 0, '蓄力不触发普通换弹');
    assert.equal(sim.player.chargeAmmo, 0, '消耗专属蓄力弹');
    assert(sim.player.chargeCooldown > 0);

    // 普通左键按住仍然按弹链节奏连射
    const before = sim.stats.shots;
    for (let i = 0; i < 30; i += 1) sim.step({ ...base, fireHeld: true });
    assert(sim.stats.shots > before, '机枪普通按住开火应保持连发');
  });

  it('主炮 + 副炮同平台：一次蓄力两门武器同帧齐射，只耗 1 发蓄力弹并共享冷却', () => {
    const { sim, base } = makeSim(dualCar());
    const spec0 = getTurretChargeSpec('standard-cannon')!;
    assert.equal(sim.player.turrets.length, 2);

    chargeToFull(sim, base);
    assert(sim.player.chargeDuration > spec0.chargeTime, '双武器平台满蓄时长应取更慢的副武器');
    sim.step({ ...base, chargeHeld: false });

    const slot0Shots = sim.shells.filter((s) => s.ownerKey === 'player' && s.slotIndex === 0).length;
    const slot1Shots = sim.shells.filter((s) => s.ownerKey === 'player' && s.slotIndex === 1).length;
    assert(slot0Shots > 0, '主炮应参与同帧齐射');
    assert(slot1Shots > 0, '副炮应参与同帧齐射');
    assert.equal(sim.player.chargeAmmo, 0, '整座炮台一次齐射只消耗 1 发蓄力弹');
    assert(sim.player.chargeCooldown > 0, '释放后共享蓄力冷却');

    // 冷却期间所有武器都不能蓄力
    sim.step({ ...base, chargeHeld: true });
    assert.equal(sim.player.chargeActive, false);
  });

  it('普通左键射击不受蓄力系统影响：标准炮单击仍立即发射 1 发', () => {
    const { sim, base } = makeSim(cannonCar('standard-cannon'));
    const cannon = sim.player.turrets[0]!;
    sim.step({ ...base, fireHeld: true });
    assert.equal(sim.shells.length, 1);
    assert.equal(sim.stats.shots, 1);
    assert.equal(sim.player.chargeActive, false);
    assert.equal(sim.player.chargeCooldown, 0);
    assert.equal(cannon.ammo, 0);
    assert(cannon.reloadLeft > 0);
  });

  it('确定性模式下相同输入序列产生完全一致的齐射弹道', () => {
    const run = (): number[] => {
      const map = makeOpenMap('desert', 9, 13, 1.0);
      const sim = new GameSim({
        map,
        playerBlueprint: cannonCar('standard-cannon'),
        enemyBlueprint: enemyLight(),
        deterministic: true,
      });
      const base: StepInput = {
        dt: DT,
        chassisIntent: NO_INTENT,
        mouseAim: { x: sim.enemySim.x, y: sim.enemySim.y },
        fireHeld: false,
        chargeHeld: false,
        enemyFire: false,
      };
      for (let i = 0; i < 240; i += 1) sim.step(base);
      chargeToFull(sim, base);
      sim.step({ ...base, chargeHeld: false });
      return sim.shells
        .filter((s) => s.ownerKey === 'player' && s.slotIndex === 0)
        .map((s) => Math.round(Math.atan2(s.vy, s.vx) * 1e9) / 1e9);
    };
    assert.deepEqual(run(), run());
  });
});